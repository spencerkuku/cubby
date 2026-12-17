import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { derToRaw } from "../src/worker/lib/passkeys";
import type { PasskeyLoginOptions, PasskeyRegistrationOptions } from "../src/shared/types";
import { ORIGIN, call, json, post } from "./helpers";

const UP = 0x01;
const UV = 0x04;
const BE = 0x08;
const BS = 0x10;
const AT = 0x40;

const b64u = (bytes: Uint8Array | ArrayBuffer) => {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const utf8 = (s: string) => new TextEncoder().encode(s);
const sha256 = async (data: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(data)));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** Raw r||s (what Web Crypto produces) to ASN.1 DER (what an authenticator sends). */
function rawToDer(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const int = (bytes: Uint8Array) => {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    const v = bytes[i]! & 0x80 ? concat(new Uint8Array([0]), bytes.subarray(i)) : bytes.subarray(i);
    return concat(new Uint8Array([0x02, v.length]), v);
  };
  const body = concat(int(raw.subarray(0, 32)), int(raw.subarray(32)));
  return concat(new Uint8Array([0x30, body.length]), body);
}

interface Overrides {
  origin?: string;
  rpId?: string;
  flags?: number;
  type?: string;
  counter?: number;
}

/** A software authenticator: holds a key pair and answers WebAuthn ceremonies the way a device would. */
class Authenticator {
  counter = 0;
  private constructor(
    readonly alg: -7 | -257,
    private keys: CryptoKeyPair,
    readonly id: Uint8Array<ArrayBuffer>,
  ) {}

  static async create(alg: -7 | -257 = -7) {
    const keys = (await (alg === -7
      ? crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
      : crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]))) as CryptoKeyPair;
    return new Authenticator(alg, keys, crypto.getRandomValues(new Uint8Array(20)));
  }

  private async authData(rpId: string, flags: number, attested: boolean) {
    const counter = new Uint8Array(4);
    new DataView(counter.buffer).setUint32(0, this.counter);
    const base = concat(await sha256(utf8(rpId)), new Uint8Array([flags]), counter);
    if (!attested) return base;
    // aaguid, credential id length, credential id, then the COSE key (which the server doesn't read).
    return concat(base, new Uint8Array(16), new Uint8Array([0, this.id.length]), this.id, new Uint8Array([0xa0]));
  }

  private clientData(type: string, challenge: string, origin: string) {
    return utf8(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  async register(options: PasskeyRegistrationOptions, o: Overrides = {}, name = "Test phone") {
    const authData = await this.authData(o.rpId ?? options.rp.id, o.flags ?? UP | UV | BE | BS | AT, true);
    return {
      name,
      id: b64u(this.id),
      clientDataJSON: b64u(this.clientData(o.type ?? "webauthn.create", options.challenge, o.origin ?? ORIGIN)),
      authenticatorData: b64u(authData),
      publicKey: b64u((await crypto.subtle.exportKey("spki", this.keys.publicKey)) as ArrayBuffer),
      alg: this.alg,
    };
  }

  async assert(options: PasskeyLoginOptions, o: Overrides = {}) {
    if (o.counter !== undefined) this.counter = o.counter;
    const authData = await this.authData(o.rpId ?? options.rpId, o.flags ?? UP | UV | BE | BS, false);
    const clientData = this.clientData(o.type ?? "webauthn.get", options.challenge, o.origin ?? ORIGIN);
    const signed = concat(authData, await sha256(clientData));
    const sig = new Uint8Array(
      this.alg === -7
        ? await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.keys.privateKey, signed)
        : await crypto.subtle.sign("RSASSA-PKCS1-v1_5", this.keys.privateKey, signed),
    );
    return {
      id: b64u(this.id),
      clientDataJSON: b64u(clientData),
      authenticatorData: b64u(authData),
      signature: b64u(this.alg === -7 ? rawToDer(sig) : sig),
    };
  }
}

const anon = (path: string, body: unknown = {}) => post(path, body, null);
const regOptions = () => json<PasskeyRegistrationOptions>(post("/api/passkeys/options", {}));
const loginOptions = () => json<PasskeyLoginOptions>(anon("/api/passkeys/login/options"));
const cookieOf = (res: Response) => res.headers.get("set-cookie")!.split(";")[0]!;
const withCookie = (path: string, cookie: string, init: RequestInit = {}) =>
  call(path, { ...init, token: null, headers: { cookie, "x-requested-with": "fetch", ...(init.headers as Record<string, string>) } });

/** Register a fresh authenticator through the API. */
async function enrol(alg: -7 | -257 = -7, o: Overrides = {}) {
  const device = await Authenticator.create(alg);
  const res = await post("/api/passkeys", await device.register(await regOptions(), o));
  return { device, res };
}

describe("passkeys", () => {
  it("registers a passkey and signs in with it", async () => {
    const { device, res } = await enrol();
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ id: b64u(device.id), name: "Test phone", rpId: "drop.example.com", synced: true, lastUsedAt: null });
    expect((await json(call("/api/config", { token: null }))).passkeys).toBe(true);

    const login = await anon("/api/passkeys/login", await device.assert(await loginOptions()));
    expect(login.status).toBe(200);
    expect(await login.json()).toEqual({ authenticated: true, via: "session", scope: "admin" });
    expect(login.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(login.headers.get("set-cookie")).toMatch(/SameSite=Strict/i);

    // The session it hands out is a full admin session.
    const cookie = cookieOf(login);
    expect((await withCookie("/api/items", cookie)).status).toBe(200);
    expect((await withCookie("/api/keys", cookie)).status).toBe(200);

    const listed = await json(call("/api/passkeys"));
    expect(listed.find((p: { id: string }) => p.id === b64u(device.id)).lastUsedAt).toBeGreaterThan(0);
    // The public key never leaves the server.
    expect(JSON.stringify(listed)).not.toContain("publicKey");
  });

  it("works with RSA passkeys too (older Windows Hello)", async () => {
    const { device, res } = await enrol(-257);
    expect(res.status).toBe(201);
    expect((await anon("/api/passkeys/login", await device.assert(await loginOptions()))).status).toBe(200);
  });

  it("asks for a discoverable, user-verified credential and lists none for sign-in", async () => {
    const { device } = await enrol();
    const reg = await regOptions();
    expect(reg.rp.id).toBe("drop.example.com");
    expect(reg.authenticatorSelection).toEqual({ residentKey: "required", requireResidentKey: true, userVerification: "required" });
    expect(reg.attestation).toBe("none");
    expect(reg.excludeCredentials.map((c) => c.id)).toContain(b64u(device.id));
    const login = await loginOptions();
    expect(login).toMatchObject({ rpId: "drop.example.com", userVerification: "required" });
    expect(login).not.toHaveProperty("allowCredentials");
  });

  it("accepts each challenge once", async () => {
    const { device } = await enrol();
    const assertion = await device.assert(await loginOptions());
    expect((await anon("/api/passkeys/login", assertion)).status).toBe(200);
    expect((await anon("/api/passkeys/login", assertion)).status).toBe(401);

    // A failed attempt uses the challenge up as well.
    const options = await loginOptions();
    expect((await anon("/api/passkeys/login", await device.assert(options, { origin: "https://evil.example" }))).status).toBe(401);
    expect((await anon("/api/passkeys/login", await device.assert(options))).status).toBe(401);
  });

  it("refuses expired and made-up challenges, and challenges meant for the other ceremony", async () => {
    const { device } = await enrol();

    const expired = await loginOptions();
    await env.DB.prepare("UPDATE auth_challenges SET expires_at = ?1 WHERE challenge = ?2").bind(Date.now() - 1, expired.challenge).run();
    expect((await anon("/api/passkeys/login", await device.assert(expired))).status).toBe(401);

    const invented = { ...(await loginOptions()), challenge: b64u(crypto.getRandomValues(new Uint8Array(32))) };
    expect((await anon("/api/passkeys/login", await device.assert(invented))).status).toBe(401);

    // A registration challenge can't be used to sign in, nor the other way round.
    const reg = await regOptions();
    expect((await anon("/api/passkeys/login", await device.assert({ ...(await loginOptions()), challenge: reg.challenge }))).status).toBe(401);
    const other = await Authenticator.create();
    const viaLogin = await other.register({ ...(await regOptions()), challenge: (await loginOptions()).challenge });
    expect((await post("/api/passkeys", viaLogin)).status).toBe(401);
  });

  it("refuses a response made for another origin, site or ceremony", async () => {
    const { device } = await enrol();
    const attempt = async (o: Overrides) => (await anon("/api/passkeys/login", await device.assert(await loginOptions(), o))).status;
    expect(await attempt({ origin: "https://drop.example.com.evil.example" })).toBe(401);
    expect(await attempt({ origin: "http://drop.example.com" })).toBe(401);
    expect(await attempt({ rpId: "evil.example" })).toBe(401);
    expect(await attempt({ type: "webauthn.create" })).toBe(401);
    // The same device still signs in when nothing is wrong.
    expect(await attempt({})).toBe(200);
  });

  it("requires user verification (biometrics or PIN), not just a tap", async () => {
    const { device } = await enrol();
    const attempt = async (flags: number) => (await anon("/api/passkeys/login", await device.assert(await loginOptions(), { flags }))).status;
    expect(await attempt(UP)).toBe(401);
    expect(await attempt(UV)).toBe(401);
    expect(await attempt(UP | UV)).toBe(200);

    const unverified = await Authenticator.create();
    expect((await post("/api/passkeys", await unverified.register(await regOptions(), { flags: UP | AT }))).status).toBe(401);
  });

  it("refuses a bad signature and a signature from another key", async () => {
    const { device } = await enrol();
    const good = await device.assert(await loginOptions());
    const flipped = good.signature.slice(0, -2) + (good.signature.endsWith("AA") ? "BB" : "AA");
    expect((await anon("/api/passkeys/login", { ...good, signature: flipped })).status).toBe(401);

    // Another authenticator claiming the registered credential's id.
    const thief = await Authenticator.create();
    const forged = await thief.assert(await loginOptions());
    expect((await anon("/api/passkeys/login", { ...forged, id: b64u(device.id) })).status).toBe(401);
    // An authenticator that was never registered.
    expect((await anon("/api/passkeys/login", await thief.assert(await loginOptions()))).status).toBe(401);
  });

  it("refuses a signature counter that goes backwards (cloned authenticator)", async () => {
    const { device } = await enrol();
    const attempt = async (counter: number) => (await anon("/api/passkeys/login", await device.assert(await loginOptions(), { counter }))).status;
    expect(await attempt(5)).toBe(200);
    expect(await attempt(6)).toBe(200);
    expect(await attempt(6)).toBe(401);
    expect(await attempt(2)).toBe(401);
    expect(await attempt(7)).toBe(200);
  });

  it("stops working as soon as the passkey is removed", async () => {
    const { device } = await enrol();
    expect((await anon("/api/passkeys/login", await device.assert(await loginOptions()))).status).toBe(200);
    expect((await call(`/api/passkeys/${b64u(device.id)}`, { method: "DELETE" })).status).toBe(204);
    expect((await anon("/api/passkeys/login", await device.assert(await loginOptions()))).status).toBe(401);
  });

  it("can't be registered twice", async () => {
    const { device } = await enrol();
    expect((await post("/api/passkeys", await device.register(await regOptions()))).status).toBe(409);
    expect((await json(call("/api/passkeys"))).filter((p: { id: string }) => p.id === b64u(device.id))).toHaveLength(1);
  });

  it("refuses a registration whose credential id or key doesn't match what was sent", async () => {
    const device = await Authenticator.create();
    const body = await device.register(await regOptions());
    expect((await post("/api/passkeys", { ...body, id: b64u(crypto.getRandomValues(new Uint8Array(20))) })).status).toBe(401);
    const again = await device.register(await regOptions());
    expect((await post("/api/passkeys", { ...again, publicKey: b64u(new Uint8Array(91)) })).status).toBe(400);
    const third = await device.register(await regOptions());
    expect((await post("/api/passkeys", { ...third, alg: -8 })).status).toBe(400);
    expect((await post("/api/passkeys", { name: "x" })).status).toBe(400);
  });

  it("only works on the address it was registered on", async () => {
    const { device } = await enrol();
    const other = "https://other.example.net";
    const fetchOther = (path: string, body?: unknown) =>
      exports.default.fetch(
        new Request(`${other}${path}`, {
          method: body ? "POST" : "GET",
          body: body ? JSON.stringify(body) : undefined,
          headers: { "content-type": "application/json", "cf-connecting-ip": crypto.randomUUID() },
        }),
      );
    // Nothing is registered there, so no sign-in is offered and no challenge is stored.
    expect((await json(fetchOther("/api/config"))).passkeys).toBe(false);
    expect((await fetchOther("/api/passkeys/login/options", {})).status).toBe(404);

    // Even with a valid challenge, a response made for that address is refused there…
    const challenge = (await loginOptions()).challenge;
    const forOther = await device.assert({ challenge, rpId: "other.example.net", userVerification: "required", timeout: 0 }, { origin: other });
    expect((await fetchOther("/api/passkeys/login", forOther)).status).toBe(401);
    // …and here.
    const again = await device.assert({ ...(await loginOptions()), rpId: "other.example.net" }, { origin: other });
    expect((await anon("/api/passkeys/login", again)).status).toBe(401);
  });

  it("lets only the admin manage passkeys", async () => {
    const full = (await json(post("/api/keys", { name: "f", scope: "full" }))).token as string;
    const routes: [string, string][] = [
      ["GET", "/api/passkeys"],
      ["POST", "/api/passkeys/options"],
      ["POST", "/api/passkeys"],
      ["DELETE", "/api/passkeys/x"],
      ["POST", "/api/session/revoke-all"],
    ];
    for (const [method, path] of routes) {
      const body = method === "GET" || method === "DELETE" ? undefined : "{}";
      expect((await call(path, { method, token: full, body })).status, `${method} ${path} (full key)`).toBe(403);
      expect((await call(path, { method, token: null, body })).status, `${method} ${path} (anonymous)`).toBe(401);
    }
    // A full-scope key can't smuggle a passkey in through a registration challenge either.
    const device = await Authenticator.create();
    expect((await post("/api/passkeys", await device.register(await regOptions()), full)).status).toBe(403);
  });

  it("is left out of backups", async () => {
    const { device } = await enrol();
    const backup = await (await call("/api/export")).text();
    expect(backup).not.toContain(b64u(device.id));
    expect(backup).not.toContain("passkey");
  });

  it("parses DER signatures strictly", () => {
    const raw = crypto.getRandomValues(new Uint8Array(64));
    raw[0] = 0x80; // forces a leading zero byte in the DER encoding
    raw[32] = 0x00; // forces a shortened integer
    expect(derToRaw(rawToDer(raw))).toEqual(raw);
    const der = rawToDer(raw);
    expect(derToRaw(der.subarray(0, der.length - 1))).toBeNull();
    expect(derToRaw(concat(der, new Uint8Array([0])))).toBeNull();
    expect(derToRaw(new Uint8Array(70))).toBeNull();
    expect(derToRaw(new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x03, 0x01, 0x01]))).toBeNull();
    expect(derToRaw(new Uint8Array([0x30, 0x06, 0x02, 0x00, 0x02, 0x02, 0x01, 0x01]))).toBeNull();
  });
});

describe("before the migration has been applied", () => {
  it("still lets the admin sign in and open the dashboard", async () => {
    const tables = await env.DB.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name IN ('passkeys', 'settings')").all<{ name: string; sql: string }>();
    expect(tables.results).toHaveLength(2);
    const epoch = await env.DB.prepare("SELECT value FROM settings WHERE key = 'session_epoch'").first<{ value: string }>();
    await env.DB.batch([env.DB.prepare("DROP TABLE passkeys"), env.DB.prepare("DROP TABLE settings")]);
    try {
      expect((await json(call("/api/config", { token: null }))).passkeys).toBe(false);
      const login = await post("/api/session", { token: "test-admin-token-0123456789" }, null);
      expect(login.status).toBe(200);
      expect((await withCookie("/api/items", cookieOf(login))).status).toBe(200);
    } finally {
      await env.DB.batch(tables.results.map((t) => env.DB.prepare(t.sql)));
      await env.DB.prepare("CREATE INDEX IF NOT EXISTS passkeys_rp ON passkeys (rp_id)").run();
      if (epoch) await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('session_epoch', ?1)").bind(epoch.value).run();
    }
  });
});

describe("sessions", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const signIn = async () => cookieOf(await post("/api/session", { token: "test-admin-token-0123456789" }, null));

  it("signs out every other browser, keeping the one that asked", async () => {
    const mine = await signIn();
    const other = await signIn();
    const { device } = await enrol();
    const viaPasskey = cookieOf(await anon("/api/passkeys/login", await device.assert(await loginOptions())));
    for (const cookie of [mine, other, viaPasskey]) expect((await withCookie("/api/items", cookie)).status).toBe(200);

    const res = await withCookie("/api/session/revoke-all", mine, { method: "POST" });
    expect(res.status).toBe(204);
    const renewed = cookieOf(res);

    expect((await withCookie("/api/items", renewed)).status).toBe(200);
    for (const cookie of [mine, other, viaPasskey]) expect((await withCookie("/api/items", cookie)).status).toBe(401);
    // Signing in again still works, with the token or the passkey.
    expect((await withCookie("/api/items", await signIn())).status).toBe(200);
    expect((await anon("/api/passkeys/login", await device.assert(await loginOptions()))).status).toBe(200);
    // The admin token and API keys aren't sessions, so they are unaffected.
    expect((await call("/api/items")).status).toBe(200);
  });

  it("keeps sessions issued before this version valid after an update", async () => {
    // The cookie format every existing deployment has in its browsers: HMAC over `session:<exp>`.
    const exp = Date.now() + 86400_000;
    const key = await crypto.subtle.importKey("raw", utf8("cookie:test-admin-token-0123456789"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const legacy = `cubby_session=${exp}.${b64u(await crypto.subtle.sign("HMAC", key, utf8(`session:${exp}`)))}`;

    const epoch = await env.DB.prepare("SELECT value FROM settings WHERE key = 'session_epoch'").first<{ value: string }>();
    await env.DB.prepare("DELETE FROM settings WHERE key = 'session_epoch'").run();
    try {
      expect((await withCookie("/api/items", legacy)).status).toBe(200);
      // "Sign out everywhere" ends those too.
      expect((await call("/api/session/revoke-all", { method: "POST" })).status).toBe(204);
      expect((await withCookie("/api/items", legacy)).status).toBe(401);
    } finally {
      if (epoch) await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('session_epoch', ?1)").bind(String(Number(epoch.value) + 1)).run();
    }
  });

  it("needs the CSRF header to sign out everywhere", async () => {
    const cookie = await signIn();
    const res = await call("/api/session/revoke-all", { method: "POST", token: null, headers: { cookie } });
    expect(res.status).toBe(403);
    expect((await withCookie("/api/items", cookie)).status).toBe(200);
  });

  it("keeps a session alive while it is in use, and lets an unused one expire", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const cookie = await signIn();

    // Fresh session: nothing is re-issued.
    expect((await withCookie("/api/items", cookie)).headers.get("set-cookie")).toBeNull();

    // Used two days later: a new 30-day cookie comes back, but never on a write.
    vi.setSystemTime(start + 2 * 86400_000);
    expect((await withCookie("/api/keys", cookie, { method: "POST", body: "{}" })).headers.get("set-cookie")).toBeNull();
    const used = await withCookie("/api/items", cookie);
    const renewed = cookieOf(used);
    expect(renewed).not.toBe(cookie);
    expect((await withCookie("/api/session", cookie, { method: "DELETE" })).headers.get("set-cookie")).not.toMatch(/cubby_session=\d/);

    // The original would have expired on day 30; the renewed one is still good on day 31.
    vi.setSystemTime(start + 31 * 86400_000);
    expect((await withCookie("/api/items", cookie)).status).toBe(401);
    expect((await withCookie("/api/items", renewed)).status).toBe(200);

    // Left alone for more than 30 days, it expires.
    vi.setSystemTime(start + 70 * 86400_000);
    expect((await withCookie("/api/items", renewed)).status).toBe(401);
  });
});
