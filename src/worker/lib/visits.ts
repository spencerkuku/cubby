// The access log (who opened or downloaded what, from which IP) and the defences against
// automated visitors: self-declared crawlers are refused, and an IP that keeps guessing
// links that don't exist is locked out for a while.

import type { Visit, VisitAction, VisitList } from "../../shared/types";
import { HttpError } from "./errors";
import { deviceType } from "./stats";

/**
 * Crawlers that say who they are: search engines, AI training / answer bots, SEO scrapers,
 * site copiers and headless browsers. Link-preview fetchers (Slack, LINE, Discord...) are not
 * here: they only fetch a link someone was sent. Neither are curl, wget or ShareX: scripted
 * downloads are a feature.
 */
const CRAWLER_UA = new RegExp(
  [
    // Search engines
    "googlebot|google-inspectiontool|googleother|storebot-google|bingbot|bingpreview|msnbot|slurp|duckduckbot|baiduspider|yandex|sogou|exabot|seznambot|petalbot|applebot|naverbot|yeti/|qwantbot|mojeekbot|coccocbot",
    // AI crawlers and agents
    "gptbot|chatgpt-user|oai-searchbot|claudebot|claude-web|claude-user|claude-searchbot|anthropic-ai|ccbot|perplexitybot|perplexity-user|google-extended|google-cloudvertexbot|amazonbot|bytespider|meta-externalagent|meta-externalfetcher|facebookbot|cohere-ai|cohere-training|diffbot|imagesiftbot|omgili|timpibot|youbot|ai2bot|mistralai-user|duckassistbot|kangaroo bot|pangubot|webzio|icc-crawler",
    // SEO and data scrapers
    "ahrefsbot|semrushbot|mj12bot|dotbot|dataforseobot|blexbot|serpstatbot|rogerbot|megaindex|barkrowler|zoominfobot|seekport|linkdexbot|awariobot|brandwatch|turnitin",
    // Scraping tools, archivers and headless browsers
    "scrapy|httrack|webcopier|sitesucker|nutch|heritrix|ia_archiver|archive\\.org_bot|wayback|colly|crawler4j|mechanize|phantomjs|headlesschrome|puppeteer|playwright|selenium|zgrab|masscan|nmap|nikto|sqlmap",
  ].join("|"),
  "i",
);

export function isCrawler(ua: string | undefined): boolean {
  return !!ua && CRAWLER_UA.test(ua);
}

export const clientIp = (req: Request) => req.headers.get("cf-connecting-ip") ?? "unknown";

// --- Guessing links ---------------------------------------------------------

const LOCKOUT_SECONDS = 600;
// Lockouts are kept per data center (the Cache API) and per isolate (this map), like the
// rate limiter itself. That is enough to make guessing useless without a write per request.
const locked = new Map<string, number>();
const lockKey = (ip: string) => `https://lockout.invalid/${encodeURIComponent(ip)}`;

/**
 * What a guesser is counted by. One IPv6 customer usually holds a whole /64, so the addresses
 * in it count as one; otherwise rotating the low bits would never reach the limit.
 */
export function networkKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const groups = head ? head.split(":") : [];
  if (ip.includes("::")) {
    const rest = tail ? tail.split(":") : [];
    while (groups.length + rest.length < 8) groups.push("0");
    groups.push(...rest);
  }
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

async function isLocked(ip: string): Promise<boolean> {
  const until = locked.get(ip);
  if (until !== undefined) {
    if (until > Date.now()) return true;
    locked.delete(ip);
  }
  try {
    return (await caches.default.match(lockKey(ip))) !== undefined;
  } catch {
    return false;
  }
}

/**
 * Refuse every link lookup from an IP that is locked out. Hits are refused as well as misses:
 * otherwise "429 or 200" would still tell a guesser which links exist.
 */
export async function assertNotLockedOut(req: Request): Promise<void> {
  if (await isLocked(networkKey(clientIp(req)))) throw new HttpError(429, "Too many attempts. Please wait a few minutes and try again.");
}

/** Count a request for a link that doesn't exist; too many in a minute locks the IP out. */
export async function noteMiss(env: Env, req: Request): Promise<void> {
  const ip = networkKey(clientIp(req));
  const { success } = await env.LOOKUP_LIMITER.limit({ key: ip });
  if (success) return;
  if (locked.size > 5000) locked.clear();
  locked.set(ip, Date.now() + LOCKOUT_SECONDS * 1000);
  try {
    await caches.default.put(lockKey(ip), new Response("locked", { headers: { "Cache-Control": `public, max-age=${LOCKOUT_SECONDS}` } }));
  } catch {
    // The in-memory lockout still applies.
  }
  console.log(JSON.stringify({ msg: "lookup lockout", ip }));
}

// --- Access log -------------------------------------------------------------

const RETENTION_DAYS = 180;

function referrerOf(req: Request, override?: string): string | null {
  const ref = override ?? req.headers.get("referer");
  if (!ref) return null;
  try {
    const host = new URL(ref).hostname.replace(/^www\./, "");
    return host === new URL(req.url).hostname ? null : host.slice(0, 100);
  } catch {
    return null;
  }
}

export async function logVisit(
  env: Env,
  req: Request,
  slug: string,
  action: VisitAction,
  extra: { filename?: string | null; referrer?: string } = {},
): Promise<void> {
  const cf = req.cf as { country?: string; asOrganization?: string } | undefined;
  const ua = req.headers.get("user-agent");
  try {
    await env.DB.prepare(
      `INSERT INTO visits (slug, at, action, ip, country, network, device, ua, referrer, filename)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    )
      .bind(
        slug,
        Date.now(),
        action,
        clientIp(req),
        cf?.country ?? null,
        cf?.asOrganization?.slice(0, 100) ?? null,
        deviceType(ua ?? undefined),
        ua?.slice(0, 300) ?? null,
        referrerOf(req, extra.referrer),
        extra.filename?.slice(0, 255) ?? null,
      )
      .run();
  } catch (err) {
    console.error(JSON.stringify({ msg: "visit log failed", slug, error: String(err) }));
  }
}

interface VisitRow {
  id: number;
  slug: string;
  at: number;
  action: VisitAction;
  ip: string;
  country: string | null;
  network: string | null;
  device: string | null;
  ua: string | null;
  referrer: string | null;
  filename: string | null;
}

/** Newest first. `q` matches an IP address (prefix), slug or filename. */
export async function listVisits(
  env: Env,
  opts: { slug?: string; q?: string; before?: number; since?: number; limit: number },
): Promise<VisitList> {
  const where = ["id < ?1"];
  const params: (string | number)[] = [opts.before ?? Number.MAX_SAFE_INTEGER];
  if (opts.since) {
    params.push(opts.since);
    where.push(`at >= ?${params.length}`);
  }
  if (opts.slug) {
    params.push(opts.slug);
    where.push(`slug = ?${params.length}`);
  }
  if (opts.q) {
    params.push(`${opts.q.replace(/[%_\\]/g, "\\$&")}%`);
    const n = params.length;
    where.push(`(ip LIKE ?${n} ESCAPE '\\' OR slug LIKE ?${n} ESCAPE '\\' OR filename LIKE ?${n} ESCAPE '\\')`);
  }
  params.push(opts.limit + 1);
  const { results } = await env.DB.prepare(`SELECT * FROM visits WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?${params.length}`)
    .bind(...params)
    .all<VisitRow>();
  const page = results.slice(0, opts.limit);
  const visits: Visit[] = page.map((r) => ({
    id: r.id,
    slug: r.slug,
    at: r.at,
    action: r.action,
    ip: r.ip,
    country: r.country,
    network: r.network,
    device: r.device,
    userAgent: r.ua,
    referrer: r.referrer,
    filename: r.filename,
  }));
  return { visits, next: results.length > opts.limit ? page[page.length - 1]!.id : null };
}

export async function pruneVisits(env: Env, now = Date.now()): Promise<void> {
  await env.DB.prepare("DELETE FROM visits WHERE at < ?1").bind(now - RETENTION_DAYS * 86400_000).run();
}
