import { Hono, type Context } from "hono";
import type { AppEnv } from "../app-env";
import {
  APP_NAME,
  PASTE_MAX,
  type ApiKey,
  type CreateInboxRequest,
  type CreateLinkRequest,
  type CreateOptions,
  type CreatePasteRequest,
  type CreatedApiKey,
  type ExportFile,
  type ImportResult,
  type Inbox,
  type ItemList,
  type PublicInbox,
  type Session,
  type UpdateItemRequest,
} from "../../shared/types";
import { adminToken, clearSession, createSession, generateApiKey, rateLimit, requireAuth } from "../lib/auth";
import { bases, filesHost, maxFileSize, publicConfig } from "../lib/config";
import { randomString, safeEqual, sha256Hex } from "../lib/crypto";
import { HttpError, badRequest, jsonBody as parseJson } from "../lib/errors";
import {
  bundleFiles,
  getItem,
  insertItem,
  parseExpiresAt,
  parseExpiresIn,
  parseMaxViews,
  parseNote,
  parsePassword,
  pasteKey,
  purgeItem,
  requireItem,
  resolveOptions,
  toItem,
  type ItemRow,
} from "../lib/items";
import { PDF_CSP, contentDisposition, contentTypeFor, isPdf, sanitizeFilename } from "../lib/mime";
import { isValidSlug, normalizeSlug } from "../lib/slug";
import { getStats } from "../lib/stats";
import { listVisits } from "../lib/visits";
import { hasPasskeys, rpIdOf } from "../lib/passkeys";
import { passkeyRoutes } from "./passkeys";
import { replaceRoutes } from "./replace";
import { uploadRoutes } from "./uploads";

export const api = new Hono<AppEnv>();

const jsonBody = <T>(c: Context<AppEnv>) => parseJson<T>(c.req);

// --- Public ---------------------------------------------------------------

api.get("/config", async (c) => c.json(publicConfig(c.env, c.req.url, await hasPasskeys(c.env, rpIdOf(c)))));

api.get("/session", (c) => {
  const p = c.get("principal");
  const res: Session = !p || p.type === "inbox"
    ? { authenticated: false, via: null, scope: null }
    : p.type === "admin"
      ? { authenticated: true, via: p.via, scope: "admin" }
      : { authenticated: true, via: "api-key", scope: p.scope };
  return c.json(res);
});

api.post("/session", async (c) => {
  await rateLimit(c.env.AUTH_LIMITER, c, "login");
  const { token } = await jsonBody<{ token?: string }>(c);
  if (typeof token !== "string" || !token || !(await safeEqual(token, adminToken(c.env)))) throw new HttpError(401, "Wrong admin token.");
  await createSession(c);
  return c.json({ authenticated: true, via: "session", scope: "admin" } satisfies Session);
});

api.delete("/session", (c) => {
  clearSession(c);
  return c.body(null, 204);
});

api.get("/inbox/:id", async (c) => {
  const row = await c.env.DB.prepare("SELECT * FROM inboxes WHERE id = ?1").bind(c.req.param("id")).first<InboxRow>();
  if (!row || (row.expires_at !== null && row.expires_at <= Date.now())) {
    throw new HttpError(404, "This upload link doesn't exist or has expired.");
  }
  const res: PublicInbox = {
    id: row.id,
    name: row.name,
    note: row.note,
    remainingFiles: row.max_files === null ? null : Math.max(row.max_files - row.files_received, 0),
    maxFileSize: Math.min(row.max_file_size ?? Infinity, maxFileSize(c.env)),
    expiresAt: row.expires_at,
  };
  return c.json(res);
});

// Passkey sign-in and management, and "sign out everywhere".
api.route("/", passkeyRoutes);

// Uploads handle their own auth (API caller or inbox).
api.route("/", uploadRoutes);

// --- Create (upload scope) ------------------------------------------------

function assertTarget(c: Context<AppEnv>, raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 4096) throw badRequest("url must be a string up to 4096 characters.");
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw badRequest("url is not a valid URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw badRequest("Only http and https URLs can be shortened.");
  const host = url.hostname.toLowerCase();
  const self = new URL(c.req.url).hostname.toLowerCase();
  if (host === self || host === filesHost(c.env)) throw badRequest("Links can't point back to this shortener.");
  return url.toString();
}

api.post("/links", requireAuth("upload"), async (c) => {
  const body = await jsonBody<CreateLinkRequest>(c);
  const target = assertTarget(c, body.url);
  const opts = await resolveOptions(body);
  const row = await insertItem(c.env, opts.customSlug, {
    kind: "link",
    status: "ready",
    target,
    upload_id: null,
    filename: null,
    content_type: null,
    size: null,
    language: null,
    note: opts.note,
    password_hash: opts.password_hash,
    max_views: opts.max_views,
    is_private: opts.is_private,
    inbox_id: null,
    expires_at: opts.expires_at,
  });
  return c.json(toItem(row, c.env, c.req.url), 201);
});

api.post("/pastes", requireAuth("upload"), async (c) => {
  const body = await jsonBody<CreatePasteRequest>(c);
  if (typeof body.content !== "string" || body.content.length === 0) throw badRequest("content is required.");
  const bytes = new TextEncoder().encode(body.content);
  if (bytes.byteLength > PASTE_MAX) throw new HttpError(413, `Pastes can be at most ${PASTE_MAX} bytes.`);
  const language = body.language ? String(body.language).slice(0, 30) : null;
  const title = body.title ? String(body.title).slice(0, 200) : null;
  const opts = await resolveOptions(body);

  const row = await insertItem(c.env, opts.customSlug, {
    kind: "paste",
    status: "pending",
    target: null,
    upload_id: null,
    filename: title,
    content_type: "text/plain; charset=utf-8",
    size: bytes.byteLength,
    language,
    note: opts.note,
    password_hash: opts.password_hash,
    max_views: opts.max_views,
    is_private: opts.is_private,
    inbox_id: null,
    expires_at: opts.expires_at,
    r2Key: pasteKey,
  });
  await c.env.BUCKET.put(row.r2_key!, bytes, { httpMetadata: { contentType: "text/plain; charset=utf-8" } });
  await c.env.DB.prepare("UPDATE items SET status = 'ready' WHERE slug = ?1").bind(row.slug).run();
  return c.json(toItem({ ...row, status: "ready" }, c.env, c.req.url), 201);
});

// A bundle: create it (pending), upload each file with `bundle=<slug>`, then complete it.
api.post("/bundles", requireAuth("upload"), async (c) => {
  const opts = await resolveOptions(await jsonBody<CreateOptions>(c));
  const row = await insertItem(c.env, opts.customSlug, {
    kind: "bundle",
    status: "pending",
    target: null,
    upload_id: null,
    filename: null,
    content_type: null,
    size: 0,
    language: null,
    note: opts.note,
    password_hash: opts.password_hash,
    max_views: opts.max_views,
    is_private: opts.is_private,
    inbox_id: null,
    expires_at: opts.expires_at,
  });
  return c.json({ ...toItem(row, c.env, c.req.url), fileCount: 0 }, 201);
});

api.post("/bundles/:slug/complete", requireAuth("upload"), async (c) => {
  const row = await getItem(c.env, c.req.param("slug"));
  if (!row || row.kind !== "bundle" || row.status !== "pending") throw new HttpError(404, "Bundle not found.");
  const all = await bundleFiles(c.env, row.slug, false);
  // Uploads that never finished (cancelled or failed) are dropped.
  for (const file of all) if (file.status !== "ready") await purgeItem(c.env, file);
  const files = all.filter((f) => f.status === "ready");
  if (files.length === 0) {
    await purgeItem(c.env, row);
    throw badRequest("No files were uploaded to this bundle.");
  }
  const size = files.reduce((sum, f) => sum + (f.size ?? 0), 0);
  const now = Date.now();
  await c.env.DB.prepare("UPDATE items SET status = 'ready', size = ?2, updated_at = ?3 WHERE slug = ?1").bind(row.slug, size, now).run();
  const item = toItem({ ...row, status: "ready", size, updated_at: now }, c.env, c.req.url);
  return c.json({ ...item, fileCount: files.length, files: files.map((f) => toItem(f, c.env, c.req.url)) });
});

// --- Manage (full scope) --------------------------------------------------

type ListRow = ItemRow & { file_count?: number };

function listItem(row: ListRow, c: Context<AppEnv>) {
  const item = toItem(row, c.env, c.req.url);
  return row.kind === "bundle" ? { ...item, fileCount: row.file_count ?? 0 } : item;
}

api.get("/items", requireAuth("full"), async (c) => {
  const kind = c.req.query("kind");
  const q = c.req.query("q")?.trim();
  const before = Number(c.req.query("before")) || Number.MAX_SAFE_INTEGER;
  const limit = Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), 200);

  // A bundle's files are listed as part of the bundle, not on their own.
  const where = ["created_at < ?1", "bundle_slug IS NULL"];
  const params: (string | number)[] = [before];
  if (kind === "file") where.push("kind IN ('file', 'bundle')");
  else if (kind === "link" || kind === "paste" || kind === "bundle") {
    params.push(kind);
    where.push(`kind = ?${params.length}`);
  }
  if (c.req.query("inbox") === "1") where.push("inbox_id IS NOT NULL");
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, "\\$&")}%`);
    const n = params.length;
    // A bundle also matches by the names of its files.
    where.push(
      `(slug LIKE ?${n} ESCAPE '\\' OR target LIKE ?${n} ESCAPE '\\' OR filename LIKE ?${n} ESCAPE '\\' OR note LIKE ?${n} ESCAPE '\\'` +
        ` OR EXISTS (SELECT 1 FROM items f WHERE f.bundle_slug = items.slug AND f.filename LIKE ?${n} ESCAPE '\\'))`,
    );
  }
  params.push(limit + 1);
  const { results } = await c.env.DB.prepare(
    `SELECT *, (SELECT COUNT(*) FROM items f WHERE f.bundle_slug = items.slug AND f.status = 'ready') AS file_count
     FROM items WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ?${params.length}`,
  )
    .bind(...params)
    .all<ListRow>();

  const page = results.slice(0, limit);
  const res: ItemList = {
    items: page.map((r) => listItem(r, c)),
    next: results.length > limit ? page[page.length - 1]!.created_at : null,
  };
  return c.json(res);
});

api.get("/items/:slug", requireAuth("full"), async (c) => {
  const row = await requireItem(c.env, c.req.param("slug"));
  const item = toItem(row, c.env, c.req.url);
  if (row.kind !== "bundle") return c.json(item);
  const files = await bundleFiles(c.env, row.slug);
  return c.json({ ...item, fileCount: files.length, files: files.map((f) => toItem(f, c.env, c.req.url)) });
});

api.patch("/items/:slug", requireAuth("full"), async (c) => {
  const row = await requireItem(c.env, c.req.param("slug"));
  if (row.bundle_slug) throw badRequest("Files in a bundle use the bundle's settings; edit the bundle instead.");
  const body = await jsonBody<UpdateItemRequest>(c);
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  const set = (col: string, value: string | number | null) => {
    params.push(value);
    sets.push(`${col} = ?${params.length}`);
  };

  if (body.target !== undefined) {
    if (row.kind !== "link") throw badRequest("Only links have a target.");
    set("target", assertTarget(c, body.target));
  }
  if (body.note !== undefined) set("note", parseNote(body.note));
  if (body.password !== undefined) set("password_hash", await parsePassword(body.password));
  if (body.maxViews !== undefined) set("max_views", parseMaxViews(body.maxViews));
  if (body.expiresAt !== undefined) set("expires_at", body.expiresAt === null ? null : parseExpiresAt(body.expiresAt));
  if (body.private !== undefined) set("is_private", body.private ? 1 : 0);
  if (sets.length === 0) return c.json(toItem(row, c.env, c.req.url));

  set("updated_at", Date.now());
  params.push(row.slug);
  const updated = await c.env.DB.prepare(`UPDATE items SET ${sets.join(", ")} WHERE slug = ?${params.length} RETURNING *`)
    .bind(...params)
    .first<ItemRow>();
  return c.json(listItem({ ...updated!, file_count: row.kind === "bundle" ? (await bundleFiles(c.env, row.slug)).length : undefined }, c));
});

api.delete("/items/:slug", requireAuth("full"), async (c) => {
  await purgeItem(c.env, await requireItem(c.env, c.req.param("slug")));
  return c.body(null, 204);
});

// Replace a file's content in place (single PUT or multipart); see routes/replace.ts.
api.route("/", replaceRoutes);

api.get("/items/:slug/stats", requireAuth("full"), async (c) => {
  const row = await requireItem(c.env, c.req.param("slug"));
  const days = Math.min(Math.max(Number(c.req.query("days")) || 30, 1), 180);
  return c.json(await getStats(c.env, row.slug, days));
});

// The access log: every visit, download and refused crawler with its IP address, newest first.
// `slug` narrows it to one link; `q` matches an IP address, slug or filename from its start;
// `since` (unix ms) leaves out entries of an earlier item that had the same slug.
api.get("/visits", requireAuth("full"), async (c) => {
  const slug = c.req.query("slug");
  return c.json(
    await listVisits(c.env, {
      slug: slug ? normalizeSlug(slug) : undefined,
      q: c.req.query("q")?.trim() || undefined,
      before: Number(c.req.query("before")) || undefined,
      since: Number(c.req.query("since")) || undefined,
      limit: Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), 200),
    }),
  );
});

/** Owner download: works for private and password-protected items and never counts a view. */
api.get("/items/:slug/content", requireAuth("full"), async (c) => {
  const row = await requireItem(c.env, c.req.param("slug"));
  if (!row.r2_key || row.status !== "ready") throw new HttpError(404, "This item has no stored content.");
  const obj = await c.env.BUCKET.get(row.r2_key);
  if (!obj) throw new HttpError(404, "Stored object is missing.");
  const contentType = row.content_type ?? "application/octet-stream";
  // `?inline` lets the dashboard show a PDF in the browser's viewer. Only PDFs: anything else
  // (HTML, SVG...) would run on the dashboard's origin, so it is always a sandboxed download.
  const inline = c.req.query("inline") !== undefined && isPdf(contentType);
  return new Response(obj.body, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(obj.size),
      "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", row.filename ?? `${row.slug}.txt`),
      "Content-Security-Policy": inline ? PDF_CSP : "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});

// --- API keys (admin only) ------------------------------------------------

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  scope: "upload" | "full";
  created_at: number;
  last_used_at: number | null;
}

const toApiKey = (r: ApiKeyRow): ApiKey => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  scope: r.scope,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

api.get("/keys", requireAuth("admin"), async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, name, prefix, scope, created_at, last_used_at FROM api_keys ORDER BY created_at DESC",
  ).all<ApiKeyRow>();
  return c.json(results.map(toApiKey));
});

api.post("/keys", requireAuth("admin"), async (c) => {
  const body = await jsonBody<{ name?: string; scope?: string }>(c);
  const name = String(body.name ?? "").trim().slice(0, 80);
  if (!name) throw badRequest("name is required.");
  const scope = body.scope === "full" ? "full" : "upload";
  const token = generateApiKey();
  const row: ApiKeyRow = { id: randomString(12), name, prefix: token.slice(0, 10), scope, created_at: Date.now(), last_used_at: null };
  await c.env.DB.prepare("INSERT INTO api_keys (id, name, token_hash, prefix, scope, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(row.id, row.name, await sha256Hex(token), row.prefix, row.scope, row.created_at)
    .run();
  const res: CreatedApiKey = { ...toApiKey(row), token };
  return c.json(res, 201);
});

api.delete("/keys/:id", requireAuth("admin"), async (c) => {
  await c.env.DB.prepare("DELETE FROM api_keys WHERE id = ?1").bind(c.req.param("id")).run();
  return c.body(null, 204);
});

// --- Inboxes (file requests) ----------------------------------------------

interface InboxRow {
  id: string;
  name: string;
  note: string | null;
  max_files: number | null;
  max_file_size: number | null;
  files_received: number;
  expires_at: number | null;
  created_at: number;
}

const toInbox = (r: InboxRow, c: Context<AppEnv>): Inbox => ({
  id: r.id,
  url: `${bases(c.env, c.req.url).publicBase}/u/${r.id}`,
  name: r.name,
  note: r.note,
  maxFiles: r.max_files,
  maxFileSize: r.max_file_size,
  filesReceived: r.files_received,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
});

api.get("/inboxes", requireAuth("full"), async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM inboxes ORDER BY created_at DESC").all<InboxRow>();
  return c.json(results.map((r) => toInbox(r, c)));
});

api.post("/inboxes", requireAuth("full"), async (c) => {
  const body = await jsonBody<CreateInboxRequest>(c);
  const name = String(body.name ?? "").trim().slice(0, 100);
  if (!name) throw badRequest("name is required.");
  const positiveOrNull = (v: unknown, field: string) => {
    if (v === undefined || v === null || v === "" || v === 0) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw badRequest(`${field} must be a positive whole number.`);
    return n;
  };
  const row: InboxRow = {
    // Long and random: the id is the only thing protecting the upload page.
    id: randomString(22),
    name,
    note: parseNote(body.note),
    max_files: positiveOrNull(body.maxFiles, "maxFiles"),
    max_file_size: positiveOrNull(body.maxFileSize, "maxFileSize"),
    files_received: 0,
    expires_at: parseExpiresIn(body.expiresIn),
    created_at: Date.now(),
  };
  await c.env.DB.prepare(
    "INSERT INTO inboxes (id, name, note, max_files, max_file_size, files_received, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)",
  )
    .bind(row.id, row.name, row.note, row.max_files, row.max_file_size, row.expires_at, row.created_at)
    .run();
  return c.json(toInbox(row, c), 201);
});

api.delete("/inboxes/:id", requireAuth("full"), async (c) => {
  // Files already received are kept; only the upload link is removed.
  await c.env.DB.prepare("DELETE FROM inboxes WHERE id = ?1").bind(c.req.param("id")).run();
  return c.body(null, 204);
});

// --- Export / import ------------------------------------------------------

api.get("/export", requireAuth("admin"), async (c) => {
  // A bundle comes before its files even when they share a timestamp: import needs it first.
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM items WHERE status = 'ready' ORDER BY created_at, bundle_slug IS NOT NULL",
  ).all<ItemRow>();
  const items: ExportFile["items"] = [];
  for (const row of results) {
    const entry: ExportFile["items"][number] = { ...toItem(row, c.env, c.req.url), passwordHash: row.password_hash, bundleSlug: row.bundle_slug };
    if (row.kind === "paste" && row.r2_key) {
      const obj = await c.env.BUCKET.get(row.r2_key);
      if (obj) entry.content = await obj.text();
    }
    items.push(entry);
  }
  const file: ExportFile = { app: APP_NAME, version: 1, exportedAt: Date.now(), items };
  return c.json(file, 200, { "Content-Disposition": `attachment; filename="${APP_NAME}-export-${new Date().toISOString().slice(0, 10)}.json"` });
});

api.post("/import", requireAuth("admin"), async (c) => {
  const file = await jsonBody<ExportFile>(c);
  if (file.version !== 1 || !Array.isArray(file.items)) throw badRequest("Not a valid export file.");
  const result: ImportResult = { imported: 0, skipped: [] };
  const now = Date.now();

  for (const it of file.items) {
    const slug = normalizeSlug(String(it?.slug ?? ""));
    const skip = (reason: string) => result.skipped.push({ slug, reason });
    if (!it || typeof it !== "object" || !isValidSlug(slug)) { skip("invalid slug"); continue; }
    if (it.expiresAt && it.expiresAt <= now) { skip("expired"); continue; }

    // Run the same validation as the create endpoints; a backup file is untrusted input.
    let target: string | null = null;
    // A bundle's file is only ever restored inside its bundle (never as a standalone, unprotected file).
    let bundleSlug: string | null = null;
    if (it.bundleSlug !== undefined && it.bundleSlug !== null) {
      const parent = it.kind === "file" ? await getItem(c.env, String(it.bundleSlug)) : null;
      if (!parent || parent.kind !== "bundle") { skip("its bundle is missing"); continue; }
      bundleSlug = parent.slug;
    }
    let fields: { note: string | null; maxViews: number | null; expiresAt: number | null };
    try {
      fields = {
        note: parseNote(it.note),
        maxViews: parseMaxViews(it.maxViews),
        expiresAt: it.expiresAt ? parseExpiresAt(it.expiresAt, now) : null,
      };
    } catch (err) {
      skip(err instanceof HttpError ? err.message : "invalid fields");
      continue;
    }
    if (it.kind === "file") {
      // Files live in R2; only re-link them if the object is still in this bucket.
      if (!(await c.env.BUCKET.head(`files/${slug}`))) { skip("file content is not in this bucket"); continue; }
    } else if (it.kind === "link") {
      try { target = assertTarget(c, it.target); } catch { skip("invalid target"); continue; }
    } else if (it.kind === "paste") {
      if (typeof it.content !== "string" || !it.content) { skip("missing paste content"); continue; }
      if (new TextEncoder().encode(it.content).byteLength > PASTE_MAX) { skip("paste is too large"); continue; }
    } else if (it.kind !== "bundle") { skip("unknown kind"); continue; }

    let passwordHash: string | null = null;
    if (it.passwordHash !== undefined && it.passwordHash !== null) {
      // Never import a protected item unprotected: an unreadable hash skips the item.
      if (typeof it.passwordHash !== "string" || !/^pbkdf2\$\d+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/.test(it.passwordHash)) {
        skip("invalid password hash");
        continue;
      }
      passwordHash = it.passwordHash;
    }
    const r2Key = it.kind === "file" ? `files/${slug}` : it.kind === "paste" ? pasteKey(slug) : null;
    const filename = typeof it.filename === "string" && it.filename ? sanitizeFilename(it.filename) : null;
    const contentType =
      it.kind === "paste" ? "text/plain; charset=utf-8" : it.kind === "file" ? contentTypeFor(filename ?? slug, typeof it.contentType === "string" ? it.contentType : null) : null;
    const language = typeof it.language === "string" && /^[a-z0-9+#-]{1,30}$/i.test(it.language) ? it.language : null;
    const size = it.kind === "paste" ? new TextEncoder().encode(it.content!).byteLength : Number.isInteger(it.size) && it.size! >= 0 ? it.size! : null;
    const views = Number.isInteger(it.views) && it.views >= 0 ? it.views : 0;
    const createdAt = Number.isInteger(it.createdAt) && it.createdAt > 0 && it.createdAt <= now ? it.createdAt : now;
    const res = await c.env.DB.prepare(
      `INSERT INTO items (slug, kind, status, target, r2_key, filename, content_type, size, language, note, password_hash,
         max_views, views, is_private, expires_at, created_at, updated_at, bundle_slug)
       VALUES (?1, ?2, 'ready', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
       ON CONFLICT (slug) DO NOTHING`,
    )
      .bind(
        slug, it.kind, target, r2Key, filename, contentType, size, language, fields.note, passwordHash, fields.maxViews, views,
        it.isPrivate === true ? 1 : 0, fields.expiresAt, createdAt, now, bundleSlug,
      )
      .run();
    if (res.meta.changes !== 1) { skip("slug already exists"); continue; }
    if (it.kind === "paste") {
      await c.env.BUCKET.put(r2Key!, it.content!, { httpMetadata: { contentType: "text/plain; charset=utf-8" } });
    }
    result.imported++;
  }
  return c.json(result);
});
