import { HttpError } from "./errors";
import { randomString } from "./crypto";

/** Paths the Worker owns; they can never be used as slugs. */
export const RESERVED_SLUGS = new Set([
  "api",
  "admin",
  "u",
  "assets",
  "static",
  "src",
  "node_modules",
  "favicon.ico",
  "favicon.svg",
  "robots.txt",
  ".well-known",
  "login",
  "logout",
  "health",
]);

/**
 * Letters and digits in any script (so 中文 works), plus combining marks, '-' and '_'.
 * Spaces, punctuation, symbols, emoji and invisible format characters are excluded.
 * Length is counted in code points.
 */
export const SLUG_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_-]{0,63}$/u;

/** One canonical form so "é" typed two different ways is the same slug. */
export const normalizeSlug = (slug: string) => slug.normalize("NFC");

/** Path segment for a slug: percent-encoded, so URLs work in curl, ShareX and QR codes. */
export const slugPath = (slug: string) => `/${encodeURIComponent(slug)}`;

export function isValidSlug(slug: string): boolean {
  const s = normalizeSlug(slug);
  return SLUG_PATTERN.test(s) && !RESERVED_SLUGS.has(s.toLowerCase());
}

export function assertCustomSlug(raw: string): string {
  const slug = normalizeSlug(raw.trim());
  if (!SLUG_PATTERN.test(slug)) {
    throw new HttpError(400, "Slug must be 1-64 characters: letters (any language), digits, '-' or '_' (not starting with '-' or '_').");
  }
  if (RESERVED_SLUGS.has(slug.toLowerCase())) throw new HttpError(400, `"${slug}" is reserved.`);
  return slug;
}

export function randomSlug(env: Env): string {
  const n = Number(env.SLUG_LENGTH);
  return randomString(Number.isInteger(n) && n >= 4 && n <= 32 ? n : 6);
}
