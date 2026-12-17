import { fileKey, purgeItem, type ItemRow } from "./items";
import { pruneVisits } from "./visits";

const BATCH = 200;
const PENDING_TTL_MS = 24 * 3600 * 1000;
const STATS_RETENTION_DAYS = 180;

/** Hourly cron: remove expired / used-up items, abandoned uploads, expired inboxes and old stats. */
export async function runCleanup(env: Env, now = Date.now()): Promise<{ items: number; pending: number }> {
  const { results: dead } = await env.DB.prepare(
    `SELECT slug, r2_key, upload_id, status FROM items
     WHERE status = 'ready' AND ((expires_at IS NOT NULL AND expires_at <= ?1)
       -- A used-up bundle is given an expiry instead, so its last visitor can still download it.
       OR (max_views IS NOT NULL AND views >= max_views AND (kind != 'bundle' OR expires_at IS NULL)))
     LIMIT ?2`,
  )
    .bind(now, BATCH)
    .all<Pick<ItemRow, "slug" | "r2_key" | "upload_id" | "status">>();

  const { results: stale } = await env.DB.prepare(
    "SELECT slug, r2_key, upload_id, status, inbox_id FROM items WHERE status = 'pending' AND created_at <= ?1 LIMIT ?2",
  )
    .bind(now - PENDING_TTL_MS, BATCH)
    .all<Pick<ItemRow, "slug" | "r2_key" | "upload_id" | "status" | "inbox_id">>();

  for (const row of [...dead, ...stale]) {
    try {
      await purgeItem(env, row);
      // An abandoned upload through an upload link gives its file slot back.
      if (row.status === "pending" && "inbox_id" in row && row.inbox_id) {
        await env.DB.prepare("UPDATE inboxes SET files_received = MAX(files_received - 1, 0) WHERE id = ?1").bind(row.inbox_id).run();
      }
    } catch (err) {
      console.error(JSON.stringify({ msg: "cleanup failed", slug: row.slug, error: String(err) }));
    }
  }

  // Replacement uploads that were never finished. The file they were replacing is untouched.
  const { results: staleReplacements } = await env.DB.prepare(
    "DELETE FROM replacements WHERE created_at <= ?1 RETURNING slug, upload_id",
  )
    .bind(now - PENDING_TTL_MS)
    .all<{ slug: string; upload_id: string }>();
  for (const r of staleReplacements) {
    try {
      await env.BUCKET.resumeMultipartUpload(fileKey(r.slug), r.upload_id).abort();
    } catch {
      // Already completed or aborted.
    }
  }

  const cutoff = new Date(now - STATS_RETENTION_DAYS * 86400_000).toISOString().slice(0, 10);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM inboxes WHERE expires_at IS NOT NULL AND expires_at <= ?1").bind(now),
    env.DB.prepare("DELETE FROM stats WHERE day < ?1").bind(cutoff),
    env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at <= ?1").bind(now),
  ]);

  try {
    await pruneVisits(env, now);
  } catch (err) {
    console.error(JSON.stringify({ msg: "visit log cleanup failed", error: String(err) }));
  }

  const summary = { items: dead.length, pending: stale.length };
  console.log(JSON.stringify({ msg: "cleanup", ...summary }));
  return summary;
}
