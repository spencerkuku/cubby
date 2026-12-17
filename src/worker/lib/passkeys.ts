import type { Context } from "hono";
import type { AppEnv } from "../app-env";
import {
  APP_NAME,
  type Passkey,
  type PasskeyAssertion,
  type PasskeyLoginOptions,
  type PasskeyRegistration,
  type PasskeyRegistrationOptions,
} from "../../shared/types";
import { isMissingTable } from "./auth";
import { HttpError, badRequest } from "./errors";

// Passkeys (WebAuthn) verified with Web Crypto only: no dependency, nothing to configure.
//
// The relying party ID is the hostname of the request, so a deployment needs no setting for it;
// a passkey works on the hostname it was registered on and nowhere else. Attestation is not
// requested (it would only say which brand of authenticator was used), which lets the browser
// hand us the public key directly instead of us decoding CBOR.

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const MAX_PASSKEYS = 20;

const ES256 = -7;
const RS256 = -257;

// Authenticator data flags.
const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const BACKED_UP = 0x10;
const HAS_CREDENTIAL = 0x40;

/** Every passkey belongs to the one admin, so re-registering on a device replaces its old entry. */
const USER_ID = "Y3ViYnktYWRtaW4"; // base64url("cubby-admin")

interface PasskeyRow {
  id: string;
  rp_id: string;
  name: string;
  public_key: string;
  alg: number;
  sign_count: number;
  synced: number;
  created_at: number;
  last_used_at: number | null;
}

const toPasskey = (r: PasskeyRow): Passkey => ({
  id: r.id,
  name: r.name,
  rpId: r.rp_id,
  synced: r.synced === 1,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

const failed = () => new HttpError(401, "Passkey verification failed.");

// --- Encoding ---------------------------------------------------------------

export function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decode a base64url field of a request body, refusing anything malformed or oversized. */
function bytesField(value: unknown, name: string, maxBytes: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || !value || value.length > Math.ceil((maxBytes * 4) / 3) || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw badRequest(`${name} must be a base64url string.`);
  }
  try {
    const bin = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    throw badRequest(`${name} must be a base64url string.`);
  }
}

const sha256 = async (data: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest("SHA-256", data));

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

// --- Relying party ----------------------------------------------------------

export const rpIdOf = (c: Context<AppEnv>) => new URL(c.req.url).hostname;
const originOf = (c: Context<AppEnv>) => new URL(c.req.url).origin;

// --- Challenges -------------------------------------------------------------

type ChallengeKind = "register" | "login";

async function newChallenge(env: Env, kind: ChallengeKind): Promise<string> {
  const challenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at <= ?1").bind(now),
    env.DB.prepare("INSERT INTO auth_challenges (challenge, kind, expires_at) VALUES (?1, ?2, ?3)").bind(challenge, kind, now + CHALLENGE_TTL_MS),
  ]);
  return challenge;
}

/** A challenge is accepted once: the row is deleted in the same statement that checks it. */
async function consumeChallenge(env: Env, challenge: string, kind: ChallengeKind): Promise<boolean> {
  const row = await env.DB.prepare("DELETE FROM auth_challenges WHERE challenge = ?1 AND kind = ?2 AND expires_at > ?3 RETURNING challenge")
    .bind(challenge, kind, Date.now())
    .first();
  return row !== null;
}

// --- Parsing and checks -----------------------------------------------------

/** Check what the browser says it signed: the ceremony type, our one-time challenge and our origin. */
async function checkClientData(c: Context<AppEnv>, raw: Uint8Array, type: "webauthn.create" | "webauthn.get", kind: ChallengeKind): Promise<void> {
  let data: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(raw));
    if (data === null || typeof data !== "object") throw new Error("not an object");
  } catch {
    throw badRequest("clientDataJSON is not valid JSON.");
  }
  if (data.type !== type || typeof data.challenge !== "string") throw failed();
  // Used up whatever happens next, so a captured response can never be sent a second time.
  if (!(await consumeChallenge(c.env, data.challenge, kind))) throw new HttpError(401, "This passkey request has expired. Try again.");
  if (data.origin !== originOf(c) || data.crossOrigin === true) throw failed();
}

interface AuthData {
  flags: number;
  signCount: number;
  credentialId: Uint8Array | null;
}

/** Check the authenticator data is for this site and that the user was verified (biometrics or PIN). */
async function checkAuthData(c: Context<AppEnv>, raw: Uint8Array): Promise<AuthData> {
  if (raw.length < 37) throw badRequest("authenticatorData is too short.");
  const rpIdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rpIdOf(c))));
  if (!equalBytes(raw.subarray(0, 32), rpIdHash)) throw failed();
  const flags = raw[32]!;
  if (!(flags & USER_PRESENT) || !(flags & USER_VERIFIED)) throw failed();
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let credentialId: Uint8Array | null = null;
  if (flags & HAS_CREDENTIAL) {
    // aaguid (16 bytes), then the credential id length (2 bytes) and the id itself.
    if (raw.length < 55) throw badRequest("authenticatorData is too short.");
    const length = view.getUint16(53);
    if (length === 0 || raw.length < 55 + length) throw badRequest("authenticatorData is too short.");
    credentialId = raw.subarray(55, 55 + length);
  }
  return { flags, signCount: view.getUint32(33), credentialId };
}

async function importPublicKey(alg: number, spki: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  try {
    if (alg === ES256) return await crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    if (alg === RS256) return await crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  } catch {
    // Falls through to the error below.
  }
  throw badRequest("This passkey uses a public key type that isn't supported.");
}

/**
 * WebAuthn sends an ECDSA signature as ASN.1 DER (SEQUENCE of two INTEGERs); Web Crypto wants
 * the two numbers as 32 bytes each. Returns null when the input isn't a well-formed P-256 signature.
 */
export function derToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (der.length < 8 || der.length > 72 || der[0] !== 0x30 || der[1] !== der.length - 2) return null;
  const out = new Uint8Array(64);
  let pos = 2;
  for (let i = 0; i < 2; i++) {
    if (pos + 2 > der.length || der[pos] !== 0x02) return null;
    const length = der[pos + 1]!;
    let start = pos + 2;
    const end = start + length;
    if (length === 0 || end > der.length) return null;
    while (end - start > 32 && der[start] === 0) start++;
    if (end - start > 32) return null;
    out.set(der.subarray(start, end), i * 32 + 32 - (end - start));
    pos = end;
  }
  return pos === der.length ? out : null;
}

async function verifyAssertionSignature(row: PasskeyRow, authData: Uint8Array, clientData: Uint8Array<ArrayBuffer>, signature: Uint8Array<ArrayBuffer>): Promise<boolean> {
  const key = await importPublicKey(row.alg, bytesField(row.public_key, "publicKey", 2048));
  // The authenticator signs its data followed by the hash of the client data.
  const hash = await sha256(clientData);
  const signed = new Uint8Array(authData.length + hash.length);
  signed.set(authData);
  signed.set(hash, authData.length);
  if (row.alg === ES256) {
    const raw = derToRaw(signature);
    return raw !== null && crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, raw, signed);
  }
  return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signed);
}

// --- Registration (signed-in admin only) ------------------------------------

export async function hasPasskeys(env: Env, rpId: string): Promise<boolean> {
  try {
    return (await env.DB.prepare("SELECT 1 FROM passkeys WHERE rp_id = ?1 LIMIT 1").bind(rpId).first()) !== null;
  } catch (err) {
    // The dashboard asks this on every load; it must still open if the migration hasn't run yet.
    if (!isMissingTable(err)) throw err;
    return false;
  }
}

export async function listPasskeys(env: Env): Promise<Passkey[]> {
  const { results } = await env.DB.prepare("SELECT * FROM passkeys ORDER BY created_at DESC").all<PasskeyRow>();
  return results.map(toPasskey);
}

export async function registrationOptions(c: Context<AppEnv>): Promise<PasskeyRegistrationOptions> {
  const rpId = rpIdOf(c);
  const { results } = await c.env.DB.prepare("SELECT id FROM passkeys WHERE rp_id = ?1").bind(rpId).all<{ id: string }>();
  return {
    challenge: await newChallenge(c.env, "register"),
    rp: { id: rpId, name: APP_NAME },
    user: { id: USER_ID, name: rpId, displayName: `${APP_NAME} admin` },
    pubKeyCredParams: [
      { type: "public-key", alg: ES256 },
      { type: "public-key", alg: RS256 },
    ],
    // Stops the same authenticator from being added twice.
    excludeCredentials: results.map((r) => ({ type: "public-key", id: r.id })),
    // Discoverable, so signing in needs no username; user verification, because the passkey is the only factor.
    authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
    attestation: "none",
    timeout: CHALLENGE_TTL_MS,
  };
}

export async function registerPasskey(c: Context<AppEnv>, body: PasskeyRegistration): Promise<Passkey> {
  const name = String(body.name ?? "").trim().slice(0, 60);
  if (!name) throw badRequest("name is required.");
  const id = toBase64Url(bytesField(body.id, "id", 1023));
  const clientData = bytesField(body.clientDataJSON, "clientDataJSON", 4096);
  const authDataRaw = bytesField(body.authenticatorData, "authenticatorData", 4096);
  const publicKey = bytesField(body.publicKey, "publicKey", 2048);
  const alg = Number(body.alg);

  await checkClientData(c, clientData, "webauthn.create", "register");
  const authData = await checkAuthData(c, authDataRaw);
  if (!authData.credentialId || toBase64Url(authData.credentialId) !== id) throw failed();
  await importPublicKey(alg, publicKey);

  const count = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM passkeys").first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_PASSKEYS) throw new HttpError(409, `You can have at most ${MAX_PASSKEYS} passkeys. Remove one first.`);

  const row: PasskeyRow = {
    id,
    rp_id: rpIdOf(c),
    name,
    public_key: toBase64Url(publicKey),
    alg,
    sign_count: authData.signCount,
    synced: authData.flags & BACKED_UP ? 1 : 0,
    created_at: Date.now(),
    last_used_at: null,
  };
  const { meta } = await c.env.DB.prepare(
    `INSERT INTO passkeys (id, rp_id, name, public_key, alg, sign_count, synced, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (id) DO NOTHING`,
  )
    .bind(row.id, row.rp_id, row.name, row.public_key, row.alg, row.sign_count, row.synced, row.created_at)
    .run();
  if (!meta.changes) throw new HttpError(409, "This passkey is already registered.");
  return toPasskey(row);
}

// --- Sign-in (public) -------------------------------------------------------

export async function loginOptions(c: Context<AppEnv>): Promise<PasskeyLoginOptions> {
  const rpId = rpIdOf(c);
  // Nothing to sign in with: don't store challenges for anonymous callers.
  if (!(await hasPasskeys(c.env, rpId))) throw new HttpError(404, "No passkey is set up for this address.");
  // No credential list: the authenticator offers the passkeys it holds for this site, and
  // anonymous callers learn nothing about which ones exist.
  return { challenge: await newChallenge(c.env, "login"), rpId, userVerification: "required", timeout: CHALLENGE_TTL_MS };
}

/** Verify a sign-in response. Resolves when it is valid; throws 401 otherwise. */
export async function verifyLogin(c: Context<AppEnv>, body: PasskeyAssertion): Promise<void> {
  const id = toBase64Url(bytesField(body.id, "id", 1023));
  const clientData = bytesField(body.clientDataJSON, "clientDataJSON", 4096);
  const authDataRaw = bytesField(body.authenticatorData, "authenticatorData", 4096);
  const signature = bytesField(body.signature, "signature", 1024);

  await checkClientData(c, clientData, "webauthn.get", "login");
  const row = await c.env.DB.prepare("SELECT * FROM passkeys WHERE id = ?1 AND rp_id = ?2").bind(id, rpIdOf(c)).first<PasskeyRow>();
  if (!row) throw new HttpError(401, "This passkey isn't registered here. It may have been removed.");
  const authData = await checkAuthData(c, authDataRaw);
  if (!(await verifyAssertionSignature(row, authDataRaw, clientData, signature))) throw failed();
  // Authenticators that count their uses must always count upwards; a repeat means a cloned key.
  // (Synced passkeys always report 0, which is allowed.)
  if ((authData.signCount > 0 || row.sign_count > 0) && authData.signCount <= row.sign_count) throw failed();

  await c.env.DB.prepare("UPDATE passkeys SET sign_count = ?1, synced = ?2, last_used_at = ?3 WHERE id = ?4")
    .bind(authData.signCount, authData.flags & BACKED_UP ? 1 : 0, Date.now(), row.id)
    .run();
}
