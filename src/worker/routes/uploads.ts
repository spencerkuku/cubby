// File uploads: single-request PUT for small files, R2 multipart for large ones.
// Both accept either an authenticated caller or an inbox id (x-inbox-id header).

import { Hono, type Context } from "hono";
import type { AppEnv } from "../app-env";
import { PART_SIZE, type StartUploadRequest, type StartUploadResponse, type UploadedPart } from "../../shared/types";
import { rateLimit } from "../lib/auth";
import { maxFileSize } from "../lib/config";
import { HttpError, badRequest, jsonBody } from "../lib/errors";
import { fileKey, getItem, insertItem, purgeItem, resolveOptions, toItem, type ItemRow, type ResolvedOptions } from "../lib/items";
import { contentDisposition, contentTypeFor, sanitizeFilename } from "../lib/mime";

export const uploadRoutes = new Hono<AppEnv>();

interface Uploader {
  inboxId: string | null;
  maxSize: number;
}

/** Who is uploading, and how big a file they may send. */
async function resolveUploader(c: Context<AppEnv>): Promise<Uploader> {
  // An upload-link upload stays one even when the sender happens to be signed in (e.g. the
  // owner testing their own link): it must land private, in the inbox, and use up a slot.
  const inboxId = c.req.header("x-inbox-id");
  if (!inboxId) {
    if (c.get("principal")) return { inboxId: null, maxSize: maxFileSize(c.env) };
    throw new HttpError(401, "Authentication required.");
  }
  await rateLimit(c.env.INBOX_LIMITER, c, `inbox:${inboxId}`);
  const inbox = await c.env.DB.prepare(
    "SELECT max_file_size, max_files, files_received, expires_at FROM inboxes WHERE id = ?1",
  )
    .bind(inboxId)
    .first<{ max_file_size: number | null; max_files: number | null; files_received: number; expires_at: number | null }>();
  if (!inbox || (inbox.expires_at !== null && inbox.expires_at <= Date.now())) {
    throw new HttpError(404, "This upload link doesn't exist or has expired.");
  }
  return { inboxId, maxSize: Math.min(inbox.max_file_size ?? Infinity, maxFileSize(c.env)) };
}

/** Atomically reserve one file slot in an inbox. */
async function claimInboxSlot(env: Env, inboxId: string): Promise<void> {
  const row = await env.DB.prepare(
    `UPDATE inboxes SET files_received = files_received + 1
     WHERE id = ?1 AND (max_files IS NULL OR files_received < max_files) AND (expires_at IS NULL OR expires_at > ?2)
     RETURNING id`,
  )
    .bind(inboxId, Date.now())
    .first();
  if (!row) throw new HttpError(403, "This upload link has reached its file limit.");
}

async function releaseInboxSlot(env: Env, inboxId: string | null): Promise<void> {
  if (!inboxId) return;
  await env.DB.prepare("UPDATE inboxes SET files_received = MAX(files_received - 1, 0) WHERE id = ?1").bind(inboxId).run();
}

function checkSize(size: number, uploader: Uploader): void {
  if (!Number.isInteger(size) || size < 0) throw badRequest("Invalid file size.");
  if (size > uploader.maxSize) throw new HttpError(413, `File is too large (limit ${uploader.maxSize} bytes).`);
}

/** Inbox uploads are always private and ignore owner-only options. */
async function uploadOptions(uploader: Uploader, raw: StartUploadRequest | Record<string, unknown>): Promise<ResolvedOptions> {
  if (uploader.inboxId) {
    return { customSlug: null, note: null, password_hash: null, max_views: null, expires_at: null, is_private: 1 };
  }
  return resolveOptions(raw);
}

/**
 * A file sent with `bundle` joins that bundle, which must still be pending (being uploaded).
 * Its own options are ignored: the bundle's password, expiry and limits apply to all its files.
 */
async function bundleFor(c: Context<AppEnv>, uploader: Uploader, raw: unknown): Promise<string | null> {
  if (raw === undefined || raw === null || raw === "") return null;
  if (uploader.inboxId) throw badRequest("Upload links can't add files to a bundle.");
  const bundle = await getItem(c.env, String(raw));
  if (!bundle || bundle.kind !== "bundle" || bundle.status !== "pending") throw new HttpError(404, "Bundle not found.");
  return bundle.slug;
}

const BUNDLE_FILE_OPTIONS: ResolvedOptions = { customSlug: null, note: null, password_hash: null, max_views: null, expires_at: null, is_private: 0 };

export function httpMetadata(filename: string, contentType: string): R2HTTPMetadata {
  return { contentType, contentDisposition: contentDisposition("attachment", filename) };
}

export function decodeHeader(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// --- Single request upload -------------------------------------------------
// curl -T photo.jpg -H "Authorization: Bearer $KEY" https://host/api/files/photo.jpg
// ShareX-style: POST /api/upload with binary body and an X-Filename header.

async function singleUpload(c: Context<AppEnv>, nameFromPath?: string) {
  const uploader = await resolveUploader(c);
  const lengthHeader = c.req.header("content-length");
  if (!lengthHeader) throw new HttpError(411, "Content-Length is required. Use multipart upload for streamed bodies.");
  const size = Number(lengthHeader);
  checkSize(size, uploader);
  if (!c.req.raw.body) throw badRequest("Request body is empty.");

  const q = c.req.query();
  const filename = sanitizeFilename(nameFromPath ?? decodeHeader(c.req.header("x-filename")) ?? q.filename ?? "file");
  const contentType = contentTypeFor(filename, c.req.header("content-type"));
  const bundleSlug = await bundleFor(c, uploader, q.bundle);
  const opts = bundleSlug ? BUNDLE_FILE_OPTIONS : await uploadOptions(uploader, {
    slug: q.slug,
    note: q.note,
    maxViews: q.maxViews,
    expiresIn: q.expiresIn,
    expiresAt: q.expiresAt,
    private: q.private,
    // Passwords travel in a header so they don't end up in access logs.
    password: decodeHeader(c.req.header("x-password")),
  } as Record<string, unknown>);

  if (uploader.inboxId) await claimInboxSlot(c.env, uploader.inboxId);
  let row: ItemRow;
  try {
    row = await insertItem(c.env, opts.customSlug, {
      kind: "file",
      status: "pending",
      target: null,
      upload_id: null,
      filename,
      content_type: contentType,
      size,
      language: null,
      note: opts.note,
      password_hash: opts.password_hash,
      max_views: opts.max_views,
      is_private: opts.is_private,
      inbox_id: uploader.inboxId,
      expires_at: opts.expires_at,
      r2Key: fileKey,
      bundle_slug: bundleSlug,
    });
  } catch (err) {
    await releaseInboxSlot(c.env, uploader.inboxId);
    throw err;
  }

  try {
    // The request body has a known length (Content-Length), so R2 can stream it without buffering.
    await c.env.BUCKET.put(row.r2_key!, c.req.raw.body, { httpMetadata: httpMetadata(filename, contentType) });
  } catch (err) {
    await purgeItem(c.env, row);
    await releaseInboxSlot(c.env, uploader.inboxId);
    throw err;
  }
  row.status = "ready";
  row.updated_at = Date.now();
  await c.env.DB.prepare("UPDATE items SET status = 'ready', updated_at = ?2 WHERE slug = ?1").bind(row.slug, row.updated_at).run();

  const item = toItem(row, c.env, c.req.url);
  if (uploader.inboxId) return c.json({ ok: true, filename, size }, 201);
  return c.json(item, 201);
}

uploadRoutes.put("/files/:name", (c) => singleUpload(c, c.req.param("name")));
uploadRoutes.put("/files", (c) => singleUpload(c));
uploadRoutes.post("/upload", (c) => singleUpload(c));

// --- Multipart upload ------------------------------------------------------

uploadRoutes.post("/uploads", async (c) => {
  const uploader = await resolveUploader(c);
  const body = await jsonBody<StartUploadRequest>(c.req);
  const size = Number(body.size);
  checkSize(size, uploader);
  if (size === 0) throw badRequest("Use a single request for empty files.");
  const partCount = Math.ceil(size / PART_SIZE);
  if (partCount > 10_000) throw new HttpError(413, "File is too large.");

  const filename = sanitizeFilename(String(body.filename ?? "file"));
  const contentType = contentTypeFor(filename, body.contentType);
  const bundleSlug = await bundleFor(c, uploader, body.bundle);
  const opts = bundleSlug ? BUNDLE_FILE_OPTIONS : await uploadOptions(uploader, body);

  if (uploader.inboxId) await claimInboxSlot(c.env, uploader.inboxId);
  let row: ItemRow;
  try {
    row = await insertItem(c.env, opts.customSlug, {
      kind: "file",
      status: "pending",
      target: null,
      upload_id: null,
      filename,
      content_type: contentType,
      size,
      language: null,
      note: opts.note,
      password_hash: opts.password_hash,
      max_views: opts.max_views,
      is_private: opts.is_private,
      inbox_id: uploader.inboxId,
      expires_at: opts.expires_at,
      r2Key: fileKey,
      bundle_slug: bundleSlug,
    });
  } catch (err) {
    await releaseInboxSlot(c.env, uploader.inboxId);
    throw err;
  }

  const upload = await c.env.BUCKET.createMultipartUpload(row.r2_key!, { httpMetadata: httpMetadata(filename, contentType) });
  await c.env.DB.prepare("UPDATE items SET upload_id = ?2 WHERE slug = ?1").bind(row.slug, upload.uploadId).run();

  const res: StartUploadResponse = { slug: row.slug, uploadId: upload.uploadId, partSize: PART_SIZE, partCount };
  return c.json(res, 201);
});

/** Load a pending upload and check the caller owns it (uploadId acts as a capability too). */
async function pendingUpload(c: Context<AppEnv>, uploadId: string | undefined): Promise<{ row: ItemRow; uploader: Uploader }> {
  const uploader = await resolveUploader(c);
  const row = await getItem(c.env, c.req.param("slug")!);
  if (!row || row.status !== "pending" || !row.upload_id || row.upload_id !== uploadId) {
    throw new HttpError(404, "Upload not found.");
  }
  if (uploader.inboxId !== row.inbox_id) throw new HttpError(404, "Upload not found.");
  return { row, uploader };
}

uploadRoutes.put("/uploads/:slug/:part", async (c) => {
  const { row } = await pendingUpload(c, c.req.query("uploadId"));
  const partNumber = Number(c.req.param("part"));
  const partCount = Math.ceil(row.size! / PART_SIZE);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > partCount) throw badRequest("Invalid part number.");

  const expected = partNumber < partCount ? PART_SIZE : row.size! - PART_SIZE * (partCount - 1);
  const length = Number(c.req.header("content-length"));
  if (length !== expected) throw badRequest(`Part ${partNumber} must be exactly ${expected} bytes.`);
  if (!c.req.raw.body) throw badRequest("Request body is empty.");

  const part = await c.env.BUCKET.resumeMultipartUpload(row.r2_key!, row.upload_id!).uploadPart(partNumber, c.req.raw.body);
  const res: UploadedPart = { partNumber: part.partNumber, etag: part.etag };
  return c.json(res);
});

uploadRoutes.post("/uploads/:slug/complete", async (c) => {
  const body = await jsonBody<{ uploadId: string; parts: UploadedPart[] }>(c.req);
  const { row, uploader } = await pendingUpload(c, body.uploadId);
  if (!Array.isArray(body.parts) || body.parts.length !== Math.ceil(row.size! / PART_SIZE)) {
    throw badRequest("All parts must be uploaded before completing.");
  }
  const parts = body.parts
    .map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) }))
    .sort((a, b) => a.partNumber - b.partNumber);

  let obj: R2Object;
  try {
    obj = await c.env.BUCKET.resumeMultipartUpload(row.r2_key!, row.upload_id!).complete(parts);
  } catch (err) {
    throw new HttpError(400, `Could not complete upload: ${String(err)}`);
  }
  if (obj.size !== row.size) {
    await purgeItem(c.env, { ...row, status: "ready" });
    await releaseInboxSlot(c.env, uploader.inboxId);
    throw badRequest("Uploaded size does not match the declared size.");
  }
  const now = Date.now();
  await c.env.DB.prepare("UPDATE items SET status = 'ready', upload_id = NULL, updated_at = ?2 WHERE slug = ?1")
    .bind(row.slug, now)
    .run();
  if (uploader.inboxId) return c.json({ ok: true, filename: row.filename, size: row.size });
  return c.json(toItem({ ...row, status: "ready", upload_id: null, updated_at: now }, c.env, c.req.url));
});

uploadRoutes.delete("/uploads/:slug", async (c) => {
  const { row, uploader } = await pendingUpload(c, c.req.query("uploadId"));
  await purgeItem(c.env, row);
  await releaseInboxSlot(c.env, uploader.inboxId);
  return c.body(null, 204);
});
