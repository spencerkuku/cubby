const TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon", svg: "image/svg+xml", heic: "image/heic",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mkv: "video/x-matroska",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", flac: "audio/flac",
  pdf: "application/pdf", zip: "application/zip", gz: "application/gzip", tar: "application/x-tar",
  "7z": "application/x-7z-compressed", rar: "application/vnd.rar",
  txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json", xml: "application/xml",
  html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  apk: "application/vnd.android.package-archive", dmg: "application/x-apple-diskimage", exe: "application/octet-stream",
};

/** Pick a content type: the client's if specific, otherwise guess from the extension. */
export function contentTypeFor(filename: string, given?: string | null): string {
  const clean = given?.split(";")[0]?.trim().toLowerCase();
  // Form types are what tools like `curl --data-binary` send by default, not the file's real type.
  const generic = !clean || clean === "application/octet-stream" || clean === "application/x-www-form-urlencoded" || clean === "multipart/form-data";
  if (clean && !generic && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(clean)) {
    return clean.startsWith("text/") ? `${clean}; charset=utf-8` : clean;
  }
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const guessed = TYPES[ext] ?? "application/octet-stream";
  return guessed.startsWith("text/") ? `${guessed}; charset=utf-8` : guessed;
}

/**
 * Types that are safe to render in the browser. Everything else (HTML, SVG, XML, JS...)
 * is forced to download so an uploaded file can never run script on this origin.
 */
export function isInlineSafe(contentType: string): boolean {
  const t = contentType.split(";")[0]!.trim().toLowerCase();
  return (
    /^image\/(png|jpeg|gif|webp|avif|bmp|x-icon)$/.test(t) ||
    /^video\/(mp4|webm|quicktime|ogg)$/.test(t) ||
    /^audio\/(mpeg|wav|ogg|mp4|flac|webm|aac)$/.test(t) ||
    t === "application/pdf" ||
    t === "text/plain"
  );
}

export const isPdf = (contentType: string) => contentType.split(";")[0]!.trim().toLowerCase() === "application/pdf";

/** Chrome's PDF viewer refuses to load in a sandboxed document, so PDFs get this non-sandbox policy. */
export const PDF_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; object-src 'self'";

/** RFC 6266 / 5987 Content-Disposition with a UTF-8 filename. */
export function contentDisposition(type: "inline" | "attachment", filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 200);
  return clean || "file";
}
