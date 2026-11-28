import type { ItemStats } from "../../shared/types";

/** Bots and link-preview fetchers (Slack, Discord, iMessage...). */
const BOT_UA =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|discord|slack|skype|vkshare|pinterest|bitlybot|linkedin|quora|redditbot|outbrain|mastodon|bluesky|headless/i;

/** Link-preview bots must not use up a view on view-limited items (curl and wget are real users). */
export function isPreviewBot(ua: string | undefined): boolean {
  return !!ua && BOT_UA.test(ua);
}

export function deviceType(ua: string | undefined): string {
  if (!ua) return "unknown";
  if (BOT_UA.test(ua)) return "bot";
  if (/curl|wget|httpie|python-requests|go-http-client|node-fetch|axios|okhttp/i.test(ua)) return "cli";
  if (/ipad|tablet|kindle|silk|playbook/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) return "tablet";
  if (/mobi|iphone|ipod|android|windows phone/i.test(ua)) return "mobile";
  return "desktop";
}

function referrerHost(ref: string | undefined, selfHost: string): string {
  if (!ref) return "(direct)";
  try {
    const host = new URL(ref).hostname.replace(/^www\./, "");
    return host === selfHost ? "(direct)" : host.slice(0, 100);
  } catch {
    return "(unknown)";
  }
}

/** Record one visit into the daily aggregate table (4 row upserts). */
export async function recordVisit(env: Env, req: Request, slug: string, referrer?: string): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const cf = req.cf as { country?: string } | undefined;
  const dims: [string, string][] = [
    ["total", ""],
    ["country", cf?.country ?? "XX"],
    ["referrer", referrerHost(referrer ?? req.headers.get("referer") ?? undefined, new URL(req.url).hostname)],
    ["device", deviceType(req.headers.get("user-agent") ?? undefined)],
  ];
  const stmt = env.DB.prepare(
    `INSERT INTO stats (slug, day, dim, value, count) VALUES (?1, ?2, ?3, ?4, 1)
     ON CONFLICT (slug, day, dim, value) DO UPDATE SET count = count + 1`,
  );
  try {
    await env.DB.batch(dims.map(([dim, value]) => stmt.bind(slug, day, dim, value)));
  } catch (err) {
    console.error(JSON.stringify({ msg: "stats write failed", slug, error: String(err) }));
  }
}

export async function getStats(env: Env, slug: string, days: number): Promise<ItemStats> {
  const since = new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT dim, value, day, SUM(count) AS count FROM stats
     WHERE slug = ?1 AND day >= ?2 GROUP BY dim, value, CASE WHEN dim = 'total' THEN day END`,
  )
    .bind(slug, since)
    .all<{ dim: string; value: string; day: string; count: number }>();

  const top = (dim: string) =>
    results
      .filter((r) => r.dim === dim)
      .map((r) => ({ value: r.value, count: r.count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

  const byDay = new Map(results.filter((r) => r.dim === "total").map((r) => [r.day, r.count]));
  const daily: { day: string; count: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
    daily.push({ day, count: byDay.get(day) ?? 0 });
  }
  return {
    total: daily.reduce((s, d) => s + d.count, 0),
    daily,
    countries: top("country"),
    referrers: top("referrer"),
    devices: top("device"),
  };
}
