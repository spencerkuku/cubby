import type { Item, StartUploadResponse, UploadOptions, UploadedPart } from "../shared/types";
import { ApiError, request } from "./api";

export interface UploadTarget {
  /** Set when uploading through a public inbox link instead of as the owner. */
  inboxId?: string;
  /** Set to put the file in place of an existing one (same link); the upload options are ignored. */
  replace?: string;
  singleUploadMax: number;
}

type Progress = (loaded: number, total: number) => void;

/** PUT with progress events (fetch can't report upload progress). */
function put(url: string, data: Blob, headers: Record<string, string>, onProgress: (loaded: number) => void, signal?: AbortSignal) {
  return new Promise<unknown>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.withCredentials = true;
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(xhr.responseText);
      } catch {
        /* empty */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(parsed);
      else reject(new ApiError(xhr.status, (parsed as { error?: string } | null)?.error ?? `Upload failed (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new ApiError(0, "Network error during upload."));
    xhr.onabort = () => reject(new ApiError(0, "Upload cancelled."));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(data);
  });
}

function optionsQuery(opts: UploadOptions): string {
  const qs = new URLSearchParams();
  if (opts.bundle) qs.set("bundle", opts.bundle);
  if (opts.slug) qs.set("slug", opts.slug);
  if (opts.note) qs.set("note", opts.note);
  if (opts.maxViews) qs.set("maxViews", String(opts.maxViews));
  if (opts.expiresAt) qs.set("expiresAt", String(opts.expiresAt));
  if (opts.private) qs.set("private", "1");
  return qs.toString();
}

/**
 * Upload a file. Small files go in one request; large ones are split into parts and
 * sent three at a time, which also gets past the per-request body size limit.
 */
export async function uploadFile(
  file: File,
  opts: UploadOptions,
  target: UploadTarget,
  onProgress: Progress,
  signal?: AbortSignal,
): Promise<Item | { ok: true }> {
  const baseHeaders: Record<string, string> = { "x-requested-with": "fetch" };
  if (target.inboxId) baseHeaders["x-inbox-id"] = target.inboxId;
  const replaceBase = target.replace ? `/items/${encodeURIComponent(target.replace)}/file` : null;

  if (file.size <= target.singleUploadMax) {
    const headers: Record<string, string> = { ...baseHeaders, "content-type": file.type || "application/octet-stream" };
    if (opts.password) headers["x-password"] = encodeURIComponent(opts.password);
    const q = optionsQuery(opts);
    const url = replaceBase ? `/api${replaceBase}/${encodeURIComponent(file.name)}` : `/api/files/${encodeURIComponent(file.name)}${q ? `?${q}` : ""}`;
    return (await put(url, file, headers, (n) => onProgress(n, file.size), signal)) as Item;
  }

  const start = await request<StartUploadResponse>(replaceBase ? `${replaceBase}/uploads` : "/uploads", {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify({ ...opts, filename: file.name, contentType: file.type, size: file.size }),
  });
  // A new upload is addressed by the slug it was given; a replacement by the file it replaces.
  const upload = replaceBase ? `${replaceBase}/uploads` : `/uploads/${start.slug}`;
  const abortUpload = () =>
    request(`${upload}?uploadId=${encodeURIComponent(start.uploadId)}`, { method: "DELETE", headers: baseHeaders }).catch(() => {});

  const loaded = new Array<number>(start.partCount).fill(0);
  const report = () => onProgress(loaded.reduce((a, b) => a + b, 0), file.size);
  const parts: UploadedPart[] = [];
  let next = 1;

  async function worker() {
    while (next <= start.partCount) {
      const n = next++;
      const blob = file.slice((n - 1) * start.partSize, Math.min(n * start.partSize, file.size));
      for (let attempt = 1; ; attempt++) {
        try {
          const part = (await put(
            `/api${upload}/${n}?uploadId=${encodeURIComponent(start.uploadId)}`,
            blob,
            baseHeaders,
            (b) => {
              loaded[n - 1] = b;
              report();
            },
            signal,
          )) as UploadedPart;
          parts.push(part);
          break;
        } catch (err) {
          if (signal?.aborted || attempt >= 3 || (err instanceof ApiError && err.status >= 400 && err.status < 500)) throw err;
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
    }
  }

  try {
    await Promise.all([worker(), worker(), worker()]);
    return await request<Item>(`${upload}/complete`, {
      method: "POST",
      headers: baseHeaders,
      body: JSON.stringify({ uploadId: start.uploadId, parts }),
    });
  } catch (err) {
    await abortUpload();
    throw err;
  }
}
