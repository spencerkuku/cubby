import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv, Principal } from "../app-env";
import { safeEqual, sha256Hex, sign, verifySignature, randomString } from "./crypto";
import { HttpError } from "./errors";

export const SESSION_COOKIE = "cubby_session";
const SESSION_TTL_SECONDS = 30 * 24 * 3600;
/** A session in use is re-issued once it is this old, so a device you keep using stays signed in. */
const SESSION_RENEW_AFTER_MS = 24 * 3600 * 1000;
export const API_KEY_PREFIX = "cubby_";

/** Every state-changing request that authenticates with the session cookie must send this header. */
export const CSRF_HEADER = "x-requested-with";

export function adminToken(env: Env): string {
  const token = env.ADMIN_TOKEN;
  // Refuse the placeholder from .dev.vars.example so a copy-pasted config can't be logged into.
  if (!token || token.length < 16 || token.startsWith("change-me")) {
    throw new HttpError(500, "ADMIN_TOKEN is not configured (or shorter than 16 characters). Set it with `wrangler secret put ADMIN_TOKEN`.");
  }
  return token;
}

/** Signing secret for cookies. Rotating ADMIN_TOKEN invalidates every session and unlock cookie. */
export const cookieSecret = (env: Env) => `cookie:${adminToken(env)}`;

/**
 * Raised by "Sign out everywhere". A session is signed together with the value current when it
 * was issued, so raising it invalidates every older session at once.
 */
export async function sessionEpoch(env: Env): Promise<number> {
  let row: { value: string } | null;
  try {
    row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'session_epoch'").first<{ value: string }>();
  } catch (err) {
    // Code deployed before its migration ran: nothing can have been revoked yet, and signing in must keep working.
    if (!isMissingTable(err)) throw err;
    row = null;
  }
  const n = Number(row?.value ?? 0);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** True for D1's error when a table from a migration that hasn't been applied yet is queried. */
export const isMissingTable = (err: unknown) => /no such table/i.test(String((err as Error)?.message ?? err));

export async function revokeAllSessions(env: Env): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO settings (key, value) VALUES ('session_epoch', '1')
     ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)`,
  ).run();
}

// Epoch 0 keeps the original message, so sessions issued before this existed stay valid.
const sessionMessage = (exp: number, epoch: number) => (epoch ? `session:${exp}:${epoch}` : `session:${exp}`);

export async function createSession(c: Context<AppEnv>, epoch?: number): Promise<void> {
  const exp = Date.now() + SESSION_TTL_SECONDS * 1000;
  const sig = await sign(cookieSecret(c.env), sessionMessage(exp, epoch ?? (await sessionEpoch(c.env))));
  setCookie(c, SESSION_COOKIE, `${exp}.${sig}`, {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSession(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
}

/** The session's expiry and epoch if the cookie is valid, otherwise null. */
async function readSession(env: Env, value: string | undefined): Promise<{ exp: number; epoch: number } | null> {
  if (!value) return null;
  const [expStr, sig] = value.split(".");
  const exp = Number(expStr);
  if (!sig || !Number.isFinite(exp) || exp < Date.now()) return null;
  const epoch = await sessionEpoch(env);
  return (await verifySignature(cookieSecret(env), sessionMessage(exp, epoch), sig)) ? { exp, epoch } : null;
}

export function generateApiKey(): string {
  return `${API_KEY_PREFIX}${randomString(40)}`;
}

/** Work out who is calling: admin token, API key, session cookie or nobody. */
export async function resolvePrincipal(c: Context<AppEnv>): Promise<Principal | null> {
  const header = c.req.header("authorization");
  const bearer = header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (bearer) {
    if (bearer.startsWith(API_KEY_PREFIX)) {
      const row = await c.env.DB.prepare("SELECT id, scope, last_used_at FROM api_keys WHERE token_hash = ?1")
        .bind(await sha256Hex(bearer))
        .first<{ id: string; scope: "upload" | "full"; last_used_at: number | null }>();
      if (!row) {
        // Keys carry 238 random bits, so this only throttles noisy clients.
        await rateLimit(c.env.BEARER_LIMITER, c, "bad-key");
        throw new HttpError(401, "Invalid API key.");
      }
      // Record usage at most once a minute to save writes.
      if (!row.last_used_at || Date.now() - row.last_used_at > 60_000) {
        c.executionCtx.waitUntil(
          c.env.DB.prepare("UPDATE api_keys SET last_used_at = ?1 WHERE id = ?2").bind(Date.now(), row.id).run(),
        );
      }
      return { type: "key", id: row.id, scope: row.scope };
    }
    // Every admin-token attempt counts (not just failures), so guessing can't be sped up
    // and a correct guess past the limit is refused too. Automation should use API keys.
    await rateLimit(c.env.BEARER_LIMITER, c, "admin-bearer");
    if (await safeEqual(bearer, adminToken(c.env))) return { type: "admin", via: "admin-token" };
    throw new HttpError(401, "Invalid token.");
  }

  const session = await readSession(c.env, getCookie(c, SESSION_COOKIE));
  if (session) {
    const method = c.req.method;
    if (method !== "GET" && method !== "HEAD" && !c.req.header(CSRF_HEADER)) {
      throw new HttpError(403, `Missing ${CSRF_HEADER} header.`);
    }
    // Only on reads, so signing out (a DELETE) never races with a fresh cookie.
    if (method === "GET" && session.exp - Date.now() < SESSION_TTL_SECONDS * 1000 - SESSION_RENEW_AFTER_MS) {
      await createSession(c, session.epoch);
    }
    return { type: "admin", via: "session" };
  }
  return null;
}

export type Level = "upload" | "full" | "admin";

function allows(p: Principal, level: Level): boolean {
  if (p.type === "admin") return true;
  if (p.type === "key") return level === "upload" || (level === "full" && p.scope === "full");
  return false;
}

/** Require an authenticated caller with at least `level` access. */
export function requireAuth(level: Level): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const p = c.get("principal");
    if (!p) throw new HttpError(401, "Authentication required.");
    if (!allows(p, level)) throw new HttpError(403, "This API key is not allowed to do that.");
    await next();
  };
}

/** Rate-limit by client IP (plus an optional extra key). Throws 429 when exceeded. */
export async function rateLimit(limiter: RateLimit, c: Context<AppEnv>, extra = ""): Promise<void> {
  const ip = c.req.header("cf-connecting-ip") ?? "unknown";
  const { success } = await limiter.limit({ key: `${ip}:${extra}` });
  if (!success) throw new HttpError(429, "Too many attempts. Please wait a minute and try again.");
}
