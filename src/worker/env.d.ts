// Vite replaces import.meta.env at build time; under vitest it is defined too (MODE "test").
interface ImportMeta {
  readonly env?: { readonly DEV?: boolean; readonly MODE?: string };
}

// Optional settings each deployment sets in the Cloudflare dashboard (see README → Configuration).
// They are not in wrangler.jsonc, so `wrangler types` doesn't know about them.
interface Env {
  /** Where "/" redirects. Empty: a small landing page. */
  HOME_URL?: string;
  /** Separate hostname that serves uploaded files, e.g. "f.example.com". */
  FILES_HOST?: string;
  /** Largest file accepted, in bytes. Default 5 GiB. */
  MAX_FILE_SIZE?: string;
  /** Length of random slugs. Default 6. */
  SLUG_LENGTH?: string;
}
