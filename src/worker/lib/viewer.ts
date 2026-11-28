// The document viewer page (viewer.html, built by Vite). It renders Word / Excel / PowerPoint /
// text files in the browser; this module only serves it with a locked-down policy.

// Only the Vite dev server (`npm run dev`); tests and builds get the production policy.
export const DEV = import.meta.env?.MODE === "development";

/**
 * Scripts may only come from the built bundle under /assets/, not from anywhere on this
 * origin: uploaded files are served from this origin too (e.g. a `.js` sent as text/javascript),
 * and must never be loadable as script. Vite's dev server needs inline + module paths.
 */
export const scriptSrc = (requestUrl: string) =>
  DEV ? "script-src 'self' 'unsafe-inline'" : `script-src ${new URL(requestUrl).origin}/assets/`;

/**
 * Documents are untrusted input rendered into this page, so nothing they contain may run:
 * only our own bundled scripts execute (no inline script, no eval), and data can only be
 * fetched from this origin. Inline styles are needed for document formatting.
 */
export const viewerCsp = (requestUrl: string) => [
  "default-src 'none'",
  scriptSrc(requestUrl),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'" + (DEV ? " ws: wss:" : ""),
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

export async function serveViewer(env: Env, requestUrl: string): Promise<Response> {
  const res = await env.ASSETS.fetch(new URL("/viewer.html", requestUrl));
  const out = new Response(res.body, res);
  out.headers.set("Content-Type", "text/html; charset=utf-8");
  out.headers.set("Content-Security-Policy", viewerCsp(requestUrl));
  out.headers.set("X-Content-Type-Options", "nosniff");
  out.headers.set("Referrer-Policy", "no-referrer");
  out.headers.set("Cache-Control", "no-store");
  out.headers.set("X-Robots-Tag", "noindex, nofollow");
  return out;
}
