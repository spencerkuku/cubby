import { exports } from "cloudflare:workers";

export const ADMIN = "test-admin-token-0123456789";
export const ORIGIN = "https://drop.example.com";

export function call(path: string, init: RequestInit & { token?: string | null } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = init.token === undefined ? ADMIN : init.token;
  if (token) headers.set("authorization", `Bearer ${token}`);
  // Each call gets its own client IP so per-IP rate limits don't leak between tests.
  if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", `198.51.100.${Math.floor(Math.random() * 254) + 1}:${crypto.randomUUID()}`);
  if (init.body && typeof init.body === "string" && !headers.has("content-type")) headers.set("content-type", "application/json");
  return exports.default.fetch(new Request(`${ORIGIN}${path}`, { ...init, headers, redirect: "manual" }));
}

export async function json<T = any>(res: Response | Promise<Response>): Promise<T> {
  return (await res).json() as Promise<T>;
}

export const post = (path: string, body: unknown, token?: string | null) =>
  call(path, { method: "POST", body: JSON.stringify(body), token });

/** Upload bytes with a single PUT. */
export function upload(name: string, data: string | Uint8Array, opts: { query?: string; type?: string; token?: string | null; headers?: Record<string, string> } = {}) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return call(`/api/files/${encodeURIComponent(name)}${opts.query ? `?${opts.query}` : ""}`, {
    method: "PUT",
    body: bytes,
    token: opts.token,
    headers: { "content-type": opts.type ?? "application/octet-stream", "content-length": String(bytes.byteLength), ...opts.headers },
  });
}

/** Wait for background (waitUntil) work to land. */
export async function eventually<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 40): Promise<T> {
  let v = await fn();
  for (let i = 0; i < tries && !ok(v); i++) {
    await new Promise((r) => setTimeout(r, 25));
    v = await fn();
  }
  return v;
}
