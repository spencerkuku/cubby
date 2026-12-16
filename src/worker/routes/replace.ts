// Replace the content of an existing file, keeping its link, settings, views and stats.
// The new bytes are written over the same R2 key, which R2 swaps atomically: the old file
// keeps being served until the new one is fully stored, and a failed upload changes nothing.

import { Hono, type Context } from "hono";
import type { AppEnv } from "../app-env";
import { PART_SIZE, type StartUploadResponse, type UploadedPart } from "../../shared/types";
import { requireAuth } from "../lib/auth";
import { maxFileSize } from "../lib/config";
import { HttpError, badRequest, jsonBody } from "../lib/errors";
import { requireItem, toItem, type ItemRow } from "../lib/items";
import { contentTypeFor, sanitizeFilename } from "../lib/mime";
import { decodeHeader, httpMetadata } from "./uploads";

export const replaceRoutes = new Hono<AppEnv>();

interface ReplacementRow {
  upload_id: string;
  slug: string;
  filename: string;
  content_type: string;
  size: number;
  created_at: number;
}

/** Only a finished file can be replaced (on its own or inside a bundle). */
async function replaceable(c: Context<AppEnv>): Promise<ItemRow & { r2_key: string }> {
  const row = await requireItem(c.env, c.req.param("slug")!);
  if (row.kind !== "file") throw badRequest("Only files can be replaced.");
  if (row.status !== "ready" || !row.r2_key) throw new HttpError(409, "This file is still uploading.");
  return row as ItemRow & { r2_key: string };
}

function checkSize(c: Context<AppEnv>, size: number): void {
  if (!Number.isInteger(size) || size < 0) throw badRequest("Invalid file size.");
  const max = maxFileSize(c.env);
  if (size > max) throw new HttpError(413, `File is too large (limit ${max} bytes).`);
}

/** Point the item at its new content. Everything else about it stays as it was. */
async function applyReplacement(c: Context<AppEnv>, row: ItemRow, file: { filename: string; contentType: string; size: number }) {
  const now = Date.now();
  const updated = await c.env.DB.prepare(
    "UPDATE items SET filename = ?2, content_type = ?3, size = ?4, updated_at = ?5 WHERE slug = ?1 RETURNING *",
  )
    .bind(row.slug, file.filename, file.contentType, file.size, now)
    .first<ItemRow>();
  if (!updated) {
    // Deleted while its replacement was uploading: don't leave the new bytes behind.
    if (row.r2_key) await c.env.BUCKET.delete(row.r2_key);
    throw new HttpError(404, "Item not found.");
  }
  if (row.bundle_slug) {
    await c.env.DB.prepare(
      `UPDATE items SET updated_at = ?2,
         size = (SELECT COALESCE(SUM(f.size), 0) FROM items f WHERE f.bundle_slug = ?1 AND f.status = 'ready')
       WHERE slug = ?1`,
    )
      .bind(row.bundle_slug, now)
      .run();
  }
  return c.json(toItem(updated, c.env, c.req.url));
}

// --- Single request --------------------------------------------------------
// curl -T fixed.pdf -H "Authorization: Bearer $KEY" https://host/api/items/<slug>/file/fixed.pdf

async function singleReplace(c: Context<AppEnv>, nameFromPath?: string) {
  const row = await replaceable(c);
  const lengthHeader = c.req.header("content-length");
  if (!lengthHeader) throw new HttpError(411, "Content-Length is required. Use multipart upload for streamed bodies.");
  const size = Number(lengthHeader);
  checkSize(c, size);
  if (!c.req.raw.body) throw badRequest("Request body is empty.");

  // Without a name the file keeps the one it had.
  const filename = sanitizeFilename(nameFromPath ?? decodeHeader(c.req.header("x-filename")) ?? c.req.query("filename") ?? row.filename ?? "file");
  const contentType = contentTypeFor(filename, c.req.header("content-type"));
  await c.env.BUCKET.put(row.r2_key, c.req.raw.body, { httpMetadata: httpMetadata(filename, contentType) });
  return applyReplacement(c, row, { filename, contentType, size });
}

replaceRoutes.put("/items/:slug/file/:name", requireAuth("full"), (c) => singleReplace(c, c.req.param("name")));
replaceRoutes.put("/items/:slug/file", requireAuth("full"), (c) => singleReplace(c));

// --- Multipart -------------------------------------------------------------

replaceRoutes.post("/items/:slug/file/uploads", requireAuth("full"), async (c) => {
  const row = await replaceable(c);
  const body = await jsonBody<{ filename?: string; contentType?: string; size: number }>(c.req);
  const size = Number(body.size);
  checkSize(c, size);
  if (size === 0) throw badRequest("Use a single request for empty files.");
  const partCount = Math.ceil(size / PART_SIZE);
  if (partCount > 10_000) throw new HttpError(413, "File is too large.");

  const filename = sanitizeFilename(String(body.filename ?? row.filename ?? "file"));
  const contentType = contentTypeFor(filename, body.contentType);
  const upload = await c.env.BUCKET.createMultipartUpload(row.r2_key, { httpMetadata: httpMetadata(filename, contentType) });
  await c.env.DB.prepare(
    "INSERT INTO replacements (upload_id, slug, filename, content_type, size, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
  )
    .bind(upload.uploadId, row.slug, filename, contentType, size, Date.now())
    .run();

  const res: StartUploadResponse = { slug: row.slug, uploadId: upload.uploadId, partSize: PART_SIZE, partCount };
  return c.json(res, 201);
});

async function pendingReplacement(c: Context<AppEnv>, uploadId: string | undefined): Promise<{ row: ItemRow & { r2_key: string }; rep: ReplacementRow }> {
  const row = await replaceable(c);
  const rep = uploadId
    ? await c.env.DB.prepare("SELECT * FROM replacements WHERE upload_id = ?1 AND slug = ?2").bind(uploadId, row.slug).first<ReplacementRow>()
    : null;
  if (!rep) throw new HttpError(404, "Upload not found.");
  return { row, rep };
}

replaceRoutes.put("/items/:slug/file/uploads/:part", requireAuth("full"), async (c) => {
  const { row, rep } = await pendingReplacement(c, c.req.query("uploadId"));
  const partNumber = Number(c.req.param("part"));
  const partCount = Math.ceil(rep.size / PART_SIZE);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > partCount) throw badRequest("Invalid part number.");

  const expected = partNumber < partCount ? PART_SIZE : rep.size - PART_SIZE * (partCount - 1);
  const length = Number(c.req.header("content-length"));
  if (length !== expected) throw badRequest(`Part ${partNumber} must be exactly ${expected} bytes.`);
  if (!c.req.raw.body) throw badRequest("Request body is empty.");

  const part = await c.env.BUCKET.resumeMultipartUpload(row.r2_key, rep.upload_id).uploadPart(partNumber, c.req.raw.body);
  const res: UploadedPart = { partNumber: part.partNumber, etag: part.etag };
  return c.json(res);
});

replaceRoutes.post("/items/:slug/file/uploads/complete", requireAuth("full"), async (c) => {
  const body = await jsonBody<{ uploadId: string; parts: UploadedPart[] }>(c.req);
  const { row, rep } = await pendingReplacement(c, body.uploadId);
  if (!Array.isArray(body.parts) || body.parts.length !== Math.ceil(rep.size / PART_SIZE)) {
    throw badRequest("All parts must be uploaded before completing.");
  }
  const parts = body.parts
    .map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) }))
    .sort((a, b) => a.partNumber - b.partNumber);

  let obj: R2Object;
  try {
    obj = await c.env.BUCKET.resumeMultipartUpload(row.r2_key, rep.upload_id).complete(parts);
  } catch (err) {
    throw new HttpError(400, `Could not complete upload: ${String(err)}`);
  }
  await c.env.DB.prepare("DELETE FROM replacements WHERE upload_id = ?1").bind(rep.upload_id).run();
  // The object is already swapped in, so its real size is what gets recorded.
  return applyReplacement(c, row, { filename: rep.filename, contentType: rep.content_type, size: obj.size });
});

replaceRoutes.delete("/items/:slug/file/uploads", requireAuth("full"), async (c) => {
  const { row, rep } = await pendingReplacement(c, c.req.query("uploadId"));
  await c.env.DB.prepare("DELETE FROM replacements WHERE upload_id = ?1").bind(rep.upload_id).run();
  try {
    await c.env.BUCKET.resumeMultipartUpload(row.r2_key, rep.upload_id).abort();
  } catch {
    // Already completed or aborted.
  }
  return c.body(null, 204);
});
