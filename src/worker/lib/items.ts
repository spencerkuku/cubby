import type { CreateOptions, Item, ItemKind } from "../../shared/types";
import { bases } from "./config";
import { hashPassword } from "./crypto";
import { HttpError, badRequest } from "./errors";
import { assertCustomSlug, normalizeSlug, randomSlug, slugPath } from "./slug";

export interface ItemRow {
  slug: string;
  kind: ItemKind;
  status: "ready" | "pending";
  target: string | null;
  r2_key: string | null;
  upload_id: string | null;
  filename: string | null;
  content_type: string | null;
  size: number | null;
  language: string | null;
  note: string | null;
  password_hash: string | null;
  max_views: number | null;
  views: number;
  is_private: number;
  inbox_id: string | null;
  expires_at: number | null;
  created_at: number;
  updated_at: number;
  /** Set on a file that belongs to a bundle; it is only reachable under the bundle's link. */
  bundle_slug: string | null;
}

/** Files and bundles are served from the files host (when one is set). */
export const isFileLike = (kind: ItemKind) => kind === "file" || kind === "bundle";

export function toItem(row: ItemRow, env: Env, requestUrl: string): Item {
  const { publicBase, filesBase } = bases(env, requestUrl);
  const base = isFileLike(row.kind) ? filesBase : publicBase;
  const path = row.bundle_slug ? `${slugPath(row.bundle_slug)}${slugPath(row.slug)}` : slugPath(row.slug);
  return {
    slug: row.slug,
    kind: row.kind,
    status: row.status,
    url: `${base}${path}`,
    target: row.target,
    filename: row.filename,
    contentType: row.content_type,
    size: row.size,
    language: row.language,
    note: row.note,
    hasPassword: row.password_hash !== null,
    maxViews: row.max_views,
    views: row.views,
    isPrivate: row.is_private === 1,
    inboxId: row.inbox_id,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function isExpired(row: Pick<ItemRow, "expires_at">, now = Date.now()): boolean {
  return row.expires_at !== null && row.expires_at <= now;
}

export function isExhausted(row: Pick<ItemRow, "max_views" | "views">): boolean {
  return row.max_views !== null && row.views >= row.max_views;
}

/** Options validated and normalised into column values. */
export interface ResolvedOptions {
  customSlug: string | null;
  note: string | null;
  password_hash: string | null;
  max_views: number | null;
  expires_at: number | null;
  is_private: number;
}

const MAX_NOTE = 500;
const MAX_PASSWORD = 256;
const MAX_EXPIRY_MS = 10 * 365 * 24 * 3600 * 1000;

export function parseMaxViews(value: unknown): number | null {
  if (value === undefined || value === null || value === "" || value === 0) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw badRequest("maxViews must be a whole number between 1 and 1000000.");
  return n;
}

export function parseExpiresAt(value: unknown, now = Date.now()): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= now) throw badRequest("expiresAt must be a future Unix timestamp in milliseconds.");
  if (n - now > MAX_EXPIRY_MS) throw badRequest("Expiry can be at most 10 years away.");
  return Math.floor(n);
}

export function parseExpiresIn(value: unknown, now = Date.now()): number | null {
  if (value === undefined || value === null || value === "" || value === 0) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw badRequest("expiresIn must be a positive number of seconds.");
  return parseExpiresAt(now + n * 1000, now);
}

export function parseNote(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw badRequest("note must be a string.");
  if (value.length > MAX_NOTE) throw badRequest(`note can be at most ${MAX_NOTE} characters.`);
  return value;
}

export async function parsePassword(value: unknown): Promise<string | null> {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw badRequest("password must be a string.");
  if (value.length > MAX_PASSWORD) throw badRequest("password is too long.");
  return hashPassword(value);
}

export async function resolveOptions(opts: CreateOptions): Promise<ResolvedOptions> {
  const expires_at =
    opts.expiresAt !== undefined && opts.expiresAt !== null ? parseExpiresAt(opts.expiresAt) : parseExpiresIn(opts.expiresIn);
  return {
    customSlug: opts.slug ? assertCustomSlug(String(opts.slug)) : null,
    note: parseNote(opts.note),
    password_hash: await parsePassword(opts.password),
    max_views: parseMaxViews(opts.maxViews),
    expires_at,
    is_private: opts.private === true || String(opts.private) === "1" || String(opts.private) === "true" ? 1 : 0,
  };
}

export type NewItem = Omit<ItemRow, "slug" | "views" | "created_at" | "updated_at" | "r2_key" | "bundle_slug"> & {
  /** Builds the R2 key from the final slug. */
  r2Key?: (slug: string) => string;
  bundle_slug?: string | null;
};

/**
 * Insert an item. A custom slug that already exists is a 409; random slugs are retried
 * on the (unlikely) collision.
 */
export async function insertItem(env: Env, customSlug: string | null, item: NewItem): Promise<ItemRow> {
  const now = Date.now();
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = customSlug ?? randomSlug(env);
    const row: ItemRow = {
      slug,
      kind: item.kind,
      status: item.status,
      target: item.target,
      r2_key: item.r2Key ? item.r2Key(slug) : null,
      upload_id: item.upload_id,
      filename: item.filename,
      content_type: item.content_type,
      size: item.size,
      language: item.language,
      note: item.note,
      password_hash: item.password_hash,
      max_views: item.max_views,
      views: 0,
      is_private: item.is_private,
      inbox_id: item.inbox_id,
      expires_at: item.expires_at,
      created_at: now,
      updated_at: now,
      bundle_slug: item.bundle_slug ?? null,
    };
    const result = await env.DB.prepare(
      `INSERT INTO items (slug, kind, status, target, r2_key, upload_id, filename, content_type, size, language, note,
         password_hash, max_views, views, is_private, inbox_id, expires_at, created_at, updated_at, bundle_slug)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
       ON CONFLICT (slug) DO NOTHING`,
    )
      .bind(
        row.slug,
        row.kind,
        row.status,
        row.target,
        row.r2_key,
        row.upload_id,
        row.filename,
        row.content_type,
        row.size,
        row.language,
        row.note,
        row.password_hash,
        row.max_views,
        row.views,
        row.is_private,
        row.inbox_id,
        row.expires_at,
        row.created_at,
        row.updated_at,
        row.bundle_slug,
      )
      .run();
    if (result.meta.changes === 1) return row;
    if (customSlug) throw new HttpError(409, `The slug "${customSlug}" is already taken.`);
  }
  throw new HttpError(500, "Could not allocate a unique slug. Try a longer SLUG_LENGTH.");
}

export async function getItem(env: Env, slug: string): Promise<ItemRow | null> {
  return env.DB.prepare("SELECT * FROM items WHERE slug = ?1").bind(normalizeSlug(slug)).first<ItemRow>();
}

export async function requireItem(env: Env, slug: string): Promise<ItemRow> {
  const row = await getItem(env, slug);
  if (!row) throw new HttpError(404, "Item not found.");
  return row;
}

/**
 * Atomically count one view. Returns the updated row, or null if the item is gone or has
 * reached its view limit (so two concurrent requests can't both use the last view).
 */
export async function consumeView(env: Env, slug: string): Promise<ItemRow | null> {
  return env.DB.prepare(
    `UPDATE items SET views = views + 1
     WHERE slug = ?1 AND status = 'ready' AND (max_views IS NULL OR views < max_views)
       AND (expires_at IS NULL OR expires_at > ?2)
     RETURNING *`,
  )
    .bind(normalizeSlug(slug), Date.now())
    .first<ItemRow>();
}

type PurgeRow = Pick<ItemRow, "slug" | "r2_key" | "upload_id" | "status">;

/** Delete an item, its stored object and its stats. A bundle takes its files with it. */
export async function purgeItem(env: Env, row: PurgeRow): Promise<void> {
  const { results: files } = await env.DB.prepare("SELECT slug, r2_key, upload_id, status FROM items WHERE bundle_slug = ?1")
    .bind(row.slug)
    .all<PurgeRow>();
  for (const file of files) await purgeOne(env, file);
  await purgeOne(env, row);
}

/** Abort the unfinished replacement uploads of a file (see routes/replace.ts). */
export async function abortReplacements(env: Env, slug: string, r2Key: string): Promise<void> {
  const { results } = await env.DB.prepare("DELETE FROM replacements WHERE slug = ?1 RETURNING upload_id").bind(slug).all<{ upload_id: string }>();
  for (const { upload_id } of results) {
    try {
      await env.BUCKET.resumeMultipartUpload(r2Key, upload_id).abort();
    } catch {
      // Already completed or aborted.
    }
  }
}

async function purgeOne(env: Env, row: PurgeRow): Promise<void> {
  if (row.r2_key) await abortReplacements(env, row.slug, row.r2_key);
  if (row.status === "pending" && row.upload_id && row.r2_key) {
    try {
      await env.BUCKET.resumeMultipartUpload(row.r2_key, row.upload_id).abort();
    } catch {
      // Already completed or aborted.
    }
  }
  if (row.r2_key) await env.BUCKET.delete(row.r2_key);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM items WHERE slug = ?1").bind(row.slug),
    env.DB.prepare("DELETE FROM stats WHERE slug = ?1").bind(row.slug),
  ]);
}

/** The files of a bundle, oldest first. */
export async function bundleFiles(env: Env, bundleSlug: string, readyOnly = true): Promise<ItemRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM items WHERE bundle_slug = ?1 ${readyOnly ? "AND status = 'ready'" : ""} ORDER BY created_at, filename`,
  )
    .bind(bundleSlug)
    .all<ItemRow>();
  return results;
}

export const fileKey = (slug: string) => `files/${slug}`;
export const pasteKey = (slug: string) => `pastes/${slug}`;
