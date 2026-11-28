import { Hono } from "hono";
import type { AppEnv } from "./app-env";
import { resolvePrincipal } from "./lib/auth";
import { runCleanup } from "./lib/cleanup";
import { filesHost } from "./lib/config";
import { HttpError } from "./lib/errors";
import { randomString } from "./lib/crypto";
import { PAGE_CSP, landingPage, messagePage, pageText } from "./lib/pages";
import { api } from "./routes/api";
import { langOf, notFoundPage, publicRoutes } from "./routes/public";
import { DEV, scriptSrc, serveViewer } from "./lib/viewer";

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  const status = err instanceof HttpError ? err.status : 500;
  if (status === 500) {
    console.error(JSON.stringify({ msg: "unhandled error", path: c.req.path, error: String(err), stack: err.stack }));
  }
  const message = err instanceof HttpError ? err.message : "Internal error.";
  if (c.req.path.startsWith("/api/")) return c.json({ error: message }, status);
  const nonce = randomString(16);
  c.header("Content-Security-Policy", PAGE_CSP(nonce));
  const lang = langOf(c);
  const s = pageText(lang);
  const page = status === 429 ? messagePage(s.slowTitle, s.slowBody, nonce, lang) : messagePage(s.errorTitle, lang === "en" ? message : `${s.errorTitle} (${status})`, nonce, lang);
  return c.html(page as unknown as string, status);
});

// The files host only serves files: no dashboard, no API.
app.use("*", async (c, next) => {
  const fh = filesHost(c.env);
  if (fh && new URL(c.req.url).hostname.toLowerCase() === fh) {
    const first = c.req.path.split("/")[1] ?? "";
    // /assets stays reachable: the document viewer's scripts load from here.
    if (first === "" || first === "api" || first === "admin" || first === "u") return notFoundPage(c);
  }
  await next();
});

app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));
app.get("/health", (c) => c.json({ ok: true }));

app.use("/api/*", async (c, next) => {
  c.set("principal", await resolvePrincipal(c));
  c.header("Cache-Control", "no-store");
  await next();
});
app.route("/api", api);
app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));

// Dashboard (single-page app) and inbox upload pages.
// Vite's dev server injects inline scripts (HMR / Prefresh), so the strict script policy is production-only.
const appCsp = (requestUrl: string) => [
  "default-src 'self'",
  scriptSrc(requestUrl),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'" + (DEV ? " ws: wss:" : ""),
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

async function serveApp(c: { env: Env; req: { url: string } }) {
  const res = await c.env.ASSETS.fetch(new URL("/", c.req.url));
  const out = new Response(res.body, res); // asset responses have immutable headers
  out.headers.set("Content-Security-Policy", appCsp(c.req.url));
  out.headers.set("X-Frame-Options", "DENY");
  out.headers.set("X-Content-Type-Options", "nosniff");
  out.headers.set("Referrer-Policy", "same-origin");
  out.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  out.headers.set("Cache-Control", "no-cache");
  return out;
}
// Owner preview of any stored file (the viewer fetches it from the authenticated API).
app.get("/admin/view/:slug", (c) => serveViewer(c.env, c.req.url));
app.get("/admin", (c) => serveApp(c));
app.get("/admin/*", (c) => serveApp(c));
app.get("/u/:id", (c) => serveApp(c));
app.get("/assets/*", (c) => c.env.ASSETS.fetch(c.req.raw));
// Module requests made by the Vite dev server (`npm run dev`). In production these paths
// simply aren't in the asset bundle, so they 404.
app.get("/src/*", (c) => c.env.ASSETS.fetch(c.req.raw));
app.get("/node_modules/*", (c) => c.env.ASSETS.fetch(c.req.raw));
app.get("/@*", (c) => c.env.ASSETS.fetch(c.req.raw));
app.get("/favicon.svg", (c) => c.env.ASSETS.fetch(c.req.raw));

app.get("/", (c) => {
  if (c.env.HOME_URL) return c.redirect(c.env.HOME_URL, 302);
  const nonce = randomString(16);
  c.header("Content-Security-Policy", PAGE_CSP(nonce));
  return c.html(landingPage(nonce, langOf(c)) as unknown as string);
});

app.route("/", publicRoutes);
app.notFound((c) => notFoundPage(c));

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runCleanup(env));
  },
} satisfies ExportedHandler<Env>;
