import { Hono, type Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../app-env";
import { cookieSecret, rateLimit } from "../lib/auth";
import { filesHost } from "../lib/config";
import { randomString, sign, verifyPassword, verifySignature } from "../lib/crypto";
import { bundleFiles, consumeView, getItem, isExhausted, isExpired, isFileLike, purgeItem, type ItemRow } from "../lib/items";
import { PDF_CSP, contentDisposition, isInlineSafe, isPdf } from "../lib/mime";
import { BUNDLE_CSP, PAGE_CSP, PASTE_CSP, botPage, bundlePage, messagePage, pageText, passwordPage, pastePage, pickLang } from "../lib/pages";
import { SLUG_PATTERN, normalizeSlug, slugPath } from "../lib/slug";
import { isPreviewBot, recordVisit } from "../lib/stats";
import { serveViewer } from "../lib/viewer";
import { assertNotLockedOut, isCrawler, logVisit, noteMiss } from "../lib/visits";
import { previewableKind } from "../../shared/preview";

export const publicRoutes = new Hono<AppEnv>();

const UNLOCK_COOKIE = "cubby_unlock";
const UNLOCK_TTL_SECONDS = 12 * 3600;
/**
 * A view-limited bundle counts one view per page load. The page hands the visitor a grant
 * (a signed cookie) to download its files for this long, even if that view was the last one.
 */
const GRANT_COOKIE = "cubby_grant";
const GRANT_TTL_SECONDS = 3600;

function page(c: Context<AppEnv>, status: number, render: (nonce: string) => unknown, formAnywhere = false) {
  const nonce = randomString(16);
  c.header("Content-Security-Policy", PAGE_CSP(nonce, formAnywhere));
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  return c.html(render(nonce) as string, status as 200);
}

// Nothing here is meant for search engines or scrapers. Crawlers that identify themselves are
// refused outright (and logged when they asked for a real link); everything is marked noindex.
publicRoutes.use("*", async (c, next) => {
  if (isCrawler(c.req.header("user-agent"))) {
    const slug = normalizeSlug(decodeSegment(c.req.path.split("/")[1] ?? ""));
    if (SLUG_PATTERN.test(slug)) {
      c.executionCtx.waitUntil(
        getItem(c.env, slug).then((row) => (row && !row.bundle_slug ? logVisit(c.env, c.req.raw, row.slug, "blocked") : undefined)),
      );
    }
    c.header("X-Robots-Tag", "noindex, nofollow, noarchive");
    const s = pageText(langOf(c));
    return page(c, 403, (n) => messagePage(s.botTitle, s.botBody, n, langOf(c)));
  }
  await next();
  try {
    c.res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  } catch {
    // Immutable headers (a response passed through from elsewhere).
  }
});

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return "";
  }
}

export const langOf = (c: Context<AppEnv>) => pickLang(c.req.header("cookie"), c.req.header("accept-language"));

const notFound = (c: Context<AppEnv>) => {
  const lang = langOf(c);
  const s = pageText(lang);
  return page(c, 404, (n) => messagePage(s.notFoundTitle, s.notFoundBody, n, lang));
};
const gone = (c: Context<AppEnv>) => {
  const lang = langOf(c);
  const s = pageText(lang);
  return page(c, 410, (n) => messagePage(s.goneTitle, s.goneBody, n, lang));
};

async function unlockSignature(env: Env, row: ItemRow, exp: number) {
  // Including the password hash means changing the password revokes existing unlocks.
  return sign(cookieSecret(env), `unlock:${row.slug}:${exp}:${row.password_hash}`);
}

async function isUnlocked(c: Context<AppEnv>, row: ItemRow): Promise<boolean> {
  const value = getCookie(c, UNLOCK_COOKIE);
  if (!value) return false;
  const [expStr, sig] = value.split(".");
  const exp = Number(expStr);
  if (!sig || !Number.isFinite(exp) || exp < Date.now()) return false;
  return verifySignature(cookieSecret(c.env), `unlock:${row.slug}:${exp}:${row.password_hash}`, sig);
}

async function grantSignature(env: Env, slug: string, exp: number) {
  return sign(cookieSecret(env), `grant:${slug}:${exp}`);
}

async function hasGrant(c: Context<AppEnv>, slug: string): Promise<boolean> {
  const value = getCookie(c, GRANT_COOKIE);
  if (!value) return false;
  const [expStr, sig] = value.split(".");
  const exp = Number(expStr);
  if (!sig || !Number.isFinite(exp) || exp < Date.now()) return false;
  return verifySignature(cookieSecret(c.env), `grant:${slug}:${exp}`, sig);
}

/**
 * Look up a slug and apply every visibility rule. Returns a response if the item can't be shown.
 * `bundleFile`: the request is for a file inside a bundle, which a used-up bundle still serves
 * to visitors holding a grant (checked by the caller).
 */
async function loadVisible(c: Context<AppEnv>, slug: string, bundleFile = false): Promise<ItemRow | Response> {
  // Not a possible slug (favicon.ico and other browser noise): no lookup, and not a guess.
  if (!SLUG_PATTERN.test(normalizeSlug(slug))) return notFound(c);
  await assertNotLockedOut(c.req.raw);
  const row = await getItem(c.env, slug);
  // A bundle's files have no link of their own: only /<bundle>/<file>, behind the bundle's rules.
  if (!row || row.status !== "ready" || row.is_private || row.bundle_slug) {
    await noteMiss(c.env, c.req.raw);
    return notFound(c);
  }
  if (row.kind === "bundle" && !isExpired(row) && isExhausted(row)) {
    // Kept until its grant period runs out (it then expires); the cron job removes it.
    if (!bundleFile) return gone(c);
  } else if (isExpired(row) || isExhausted(row)) {
    c.executionCtx.waitUntil(purgeItem(c.env, row));
    return gone(c);
  }

  // With a dedicated files host, files are only served there and nothing else is.
  const fh = filesHost(c.env);
  if (fh) {
    const host = new URL(c.req.url).hostname.toLowerCase();
    if (isFileLike(row.kind) && host !== fh) {
      const to = new URL(c.req.url);
      to.hostname = fh;
      to.port = "";
      return c.redirect(to.toString(), 302);
    }
    if (!isFileLike(row.kind) && host === fh) return notFound(c);
  }
  return row;
}

publicRoutes.post("/:slug/unlock", async (c) => {
  const slug = normalizeSlug(c.req.param("slug"));
  const row = await loadVisible(c, slug);
  if (row instanceof Response) return row;
  if (!row.password_hash) return c.redirect(slugPath(slug), 303);

  await rateLimit(c.env.AUTH_LIMITER, c, `unlock:${slug}`);
  const form = await c.req.parseBody();
  const password = typeof form.password === "string" ? form.password : "";
  if (!(await verifyPassword(password, row.password_hash))) {
    return page(c, 401, (n) => passwordPage(slug, true, n, langOf(c)), true);
  }
  const exp = Date.now() + UNLOCK_TTL_SECONDS * 1000;
  setCookie(c, UNLOCK_COOKIE, `${exp}.${await unlockSignature(c.env, row, exp)}`, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: slugPath(slug),
    maxAge: UNLOCK_TTL_SECONDS,
  });
  return c.redirect(slugPath(slug), 303);
});

async function handleVisit(c: Context<AppEnv>) {
  const slug = normalizeSlug(c.req.param("slug")!);
  const rest = c.req.param("rest");
  const loaded = await loadVisible(c, slug, Boolean(rest));
  if (loaded instanceof Response) return loaded;
  let row = loaded;

  if (row.kind === "bundle") {
    if (row.password_hash && !(await isUnlocked(c, row))) {
      return page(c, 200, (n) => passwordPage(slug, false, n, langOf(c)), true);
    }
    return rest ? serveBundleFile(c, row, rest) : serveBundlePage(c, row);
  }

  if (row.kind === "link" && rest) return notFound(c);
  if (row.kind === "paste" && rest && rest !== "raw") return notFound(c);

  if (row.password_hash && !(await isUnlocked(c, row))) {
    return page(c, 200, (n) => passwordPage(slug, false, n, langOf(c)), true);
  }

  const limited = row.max_views !== null;
  // View-limited items never hand out content without counting a view: link-preview bots
  // and HEAD requests get a placeholder instead.
  if (limited && (c.req.method !== "GET" || isPreviewBot(c.req.header("user-agent")))) {
    return page(c, 200, (n) => botPage(n, langOf(c)));
  }

  // Documents opened in a browser get the viewer page. The page itself shows no content and
  // doesn't count a view; it fetches `?raw`, which does. Scripts (curl, ShareX) get the file.
  if (row.kind === "file" && !rest && wantsViewer(c) && previewableKind(row.filename, row.content_type, row.size)) {
    return serveViewer(c.env, c.req.url);
  }

  // Every GET of a limited item counts (it is always sent whole). For unlimited items,
  // HEAD requests and resumed downloads (Range not starting at 0) don't count as a visit.
  const range = c.req.header("range");
  const counts = c.req.method === "GET" && (limited || !range || /^bytes=0-/.test(range));

  if (counts) {
    if (limited) {
      const updated = await consumeView(c.env, slug);
      if (!updated) return gone(c);
      row = updated;
    } else {
      c.executionCtx.waitUntil(consumeView(c.env, slug));
    }
    // The document viewer fetches `?raw` itself and passes on the page's original referrer.
    const viaViewer = c.req.query("raw") !== undefined ? c.req.header("x-viewer-referrer") : undefined;
    c.executionCtx.waitUntil(recordVisit(c.env, c.req.raw, slug, viaViewer || undefined));
    c.executionCtx.waitUntil(
      logVisit(c.env, c.req.raw, slug, row.kind === "file" ? "download" : "visit", {
        filename: row.kind === "file" ? row.filename : null,
        referrer: viaViewer || undefined,
      }),
    );
  }
  // This view used up the last one: delete after responding.
  const lastView = counts && isExhausted(row);
  const privateCache = limited || row.password_hash !== null || row.expires_at !== null;

  if (row.kind === "link") {
    if (lastView) c.executionCtx.waitUntil(purgeItem(c.env, row));
    c.header("Cache-Control", "private, max-age=0");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");
    return c.redirect(row.target!, 302);
  }

  if (row.kind === "paste") return servePaste(c, row, rest === "raw", lastView);
  return serveFile(c, row, lastView, privateCache);
}

/** The bundle's page: lists its files. Each load counts one view. */
async function serveBundlePage(c: Context<AppEnv>, row: ItemRow) {
  const limited = row.max_views !== null;
  if (limited && (c.req.method !== "GET" || isPreviewBot(c.req.header("user-agent")))) {
    return page(c, 200, (n) => botPage(n, langOf(c)));
  }
  let lastView = false;
  if (c.req.method === "GET") {
    if (limited) {
      const updated = await consumeView(c.env, row.slug);
      if (!updated) return gone(c);
      lastView = isExhausted(updated);
      if (lastView) {
        // Leave the files up long enough for this visitor to download them, then let it expire.
        const until = Date.now() + GRANT_TTL_SECONDS * 1000;
        await c.env.DB.prepare("UPDATE items SET expires_at = MIN(COALESCE(expires_at, ?2), ?2) WHERE slug = ?1").bind(row.slug, until).run();
      }
      const exp = Date.now() + GRANT_TTL_SECONDS * 1000;
      setCookie(c, GRANT_COOKIE, `${exp}.${await grantSignature(c.env, row.slug, exp)}`, {
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
        path: slugPath(row.slug),
        maxAge: GRANT_TTL_SECONDS,
      });
    } else {
      c.executionCtx.waitUntil(consumeView(c.env, row.slug));
    }
    c.executionCtx.waitUntil(recordVisit(c.env, c.req.raw, row.slug));
    c.executionCtx.waitUntil(logVisit(c.env, c.req.raw, row.slug, "visit"));
  }
  const files = await bundleFiles(c.env, row.slug);
  const nonce = randomString(16);
  c.header("Content-Security-Policy", BUNDLE_CSP(nonce));
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  const list = files.map((f) => ({ slug: f.slug, filename: f.filename || f.slug, size: f.size ?? 0 }));
  return c.html(bundlePage({ slug: row.slug, files: list, nonce, lastView, lang: langOf(c) }) as unknown as string);
}

/** A file inside a bundle: /<bundle>/<file>[/anything]. Downloads don't count extra views. */
async function serveBundleFile(c: Context<AppEnv>, bundle: ItemRow, rest: string) {
  const [fileSlug, ...more] = rest.split("/");
  const file = fileSlug ? await getItem(c.env, fileSlug) : null;
  if (!file || file.bundle_slug !== bundle.slug || file.status !== "ready") {
    await noteMiss(c.env, c.req.raw);
    return notFound(c);
  }

  // A view-limited bundle's files are only for visitors who opened its page (and used a view).
  if (bundle.max_views !== null && !(await hasGrant(c, bundle.slug))) {
    if (isExhausted(bundle)) return gone(c);
    return c.redirect(slugPath(bundle.slug), 303);
  }
  if (more.length === 0 && wantsViewer(c) && previewableKind(file.filename, file.content_type, file.size)) {
    return serveViewer(c.env, c.req.url);
  }
  // Each download is logged under the bundle's link (resumed ranges are the same download).
  const range = c.req.header("range");
  if (c.req.method === "GET" && (!range || /^bytes=0-/.test(range))) {
    const viaViewer = c.req.query("raw") !== undefined ? c.req.header("x-viewer-referrer") : undefined;
    c.executionCtx.waitUntil(logVisit(c.env, c.req.raw, bundle.slug, "download", { filename: file.filename, referrer: viaViewer || undefined }));
  }
  const privateCache = bundle.max_views !== null || bundle.password_hash !== null || bundle.expires_at !== null;
  return serveFile(c, file, false, privateCache);
}

publicRoutes.get("/:slug", handleVisit);
publicRoutes.get("/:slug/:rest{.+}", handleVisit);

/** A top-level browser navigation that didn't ask for the raw bytes. */
function wantsViewer(c: Context<AppEnv>): boolean {
  if (c.req.method !== "GET") return false;
  if (c.req.query("raw") !== undefined || c.req.query("download") !== undefined) return false;
  const dest = c.req.header("sec-fetch-dest");
  if (dest) return dest === "document" || dest === "iframe";
  return (c.req.header("accept") ?? "").includes("text/html");
}

async function servePaste(c: Context<AppEnv>, row: ItemRow, rawView: boolean, lastView: boolean) {
  const obj = await c.env.BUCKET.get(row.r2_key!);
  if (!obj) return notFound(c);
  const content = await obj.text(); // pastes are capped at PASTE_MAX, safe to buffer
  if (lastView) c.executionCtx.waitUntil(purgeItem(c.env, row));

  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "private, no-store");
  if (rawView) {
    c.header("Content-Security-Policy", "default-src 'none'; sandbox");
    return c.text(content, 200, { "Content-Type": "text/plain; charset=utf-8" });
  }
  const nonce = randomString(16);
  c.header("Content-Security-Policy", PASTE_CSP(nonce));
  return c.html(
    pastePage({ slug: row.slug, title: row.filename || row.slug, content, language: row.language, nonce, burned: lastView, lang: langOf(c) }) as unknown as string,
  );
}

async function serveFile(c: Context<AppEnv>, row: ItemRow, lastView: boolean, privateCache: boolean) {
  const req = c.req.raw;
  // View-limited files are always sent whole so a single "view" can't be split into ranges.
  const allowPartial = row.max_views === null;
  const obj = await c.env.BUCKET.get(row.r2_key!, allowPartial ? { range: req.headers, onlyIf: req.headers } : {});
  if (!obj) return notFound(c);

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("ETag", obj.httpEtag);
  headers.set("Last-Modified", obj.uploaded.toUTCString());
  if (allowPartial) headers.set("Accept-Ranges", "bytes");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  headers.set("Cache-Control", privateCache ? "private, no-store" : "public, max-age=3600");

  const contentType = row.content_type || "application/octet-stream";
  const filename = row.filename || row.slug;
  const forceDownload = c.req.query("download") !== undefined;
  const inline = !forceDownload && isInlineSafe(contentType);
  headers.set("Content-Type", contentType);
  headers.set("Content-Disposition", contentDisposition(inline ? "inline" : "attachment", filename));
  // Sandboxed so even a mislabelled file can't run script with this origin.
  // Chrome's PDF viewer refuses to load in a sandboxed document, so PDFs get a non-sandbox CSP.
  headers.set(
    "Content-Security-Policy",
    isPdf(contentType)
      ? PDF_CSP
      : "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  );

  if (!("body" in obj)) {
    // A conditional header failed: If-None-Match / If-Modified-Since → 304, others → 412.
    const notModified = req.headers.has("if-none-match") || req.headers.has("if-modified-since");
    return new Response(null, { status: notModified ? 304 : 412, headers });
  }

  let status = 200;
  let length = obj.size;
  if (allowPartial && obj.range && req.headers.has("range")) {
    const r = obj.range as { offset?: number; length?: number; suffix?: number };
    let start: number;
    let end: number;
    if (r.suffix !== undefined) {
      start = Math.max(0, obj.size - r.suffix);
      end = obj.size - 1;
    } else {
      start = r.offset ?? 0;
      end = r.length !== undefined ? start + r.length - 1 : obj.size - 1;
    }
    status = 206;
    length = end - start + 1;
    headers.set("Content-Range", `bytes ${start}-${end}/${obj.size}`);
  }
  headers.set("Content-Length", String(length));

  if (c.req.method === "HEAD") return new Response(null, { status, headers });

  // Lets the document viewer tell the visitor to save the file now.
  if (lastView) headers.set("X-Last-View", "1");

  if (lastView) {
    // Delete only once the whole body has been streamed to the client.
    const { readable, writable } = new FixedLengthStream(obj.size);
    c.executionCtx.waitUntil(
      obj.body
        .pipeTo(writable)
        .catch(() => {})
        .finally(() => purgeItem(c.env, row)),
    );
    return new Response(readable, { status, headers });
  }
  return new Response(obj.body, { status, headers });
}

export { notFound as notFoundPage };
