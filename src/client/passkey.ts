import type { Passkey } from "../shared/types";
import { api } from "./api";
import { t } from "./i18n";

// Browser side of passkey sign-in. Binary values travel as base64url; see src/worker/lib/passkeys.ts.

export const passkeysSupported = () => typeof window.PublicKeyCredential === "function" && !!navigator.credentials;

function toBase64Url(buf: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Turn the browser's errors into something a person can act on. */
function explain(err: unknown): Error {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "AbortError") return new Error(t.passkeyCancelled);
  if (name === "InvalidStateError") return new Error(t.passkeyExists);
  if (name === "NotSupportedError" || name === "SecurityError") return new Error(t.passkeyUnsupported);
  return err instanceof Error ? err : new Error(String(err));
}

/** A starting name for a new passkey, from what the browser says it runs on. */
export function suggestedPasskeyName(): string {
  const ua = navigator.userAgent;
  const device = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [device, browser].filter(Boolean).join(" · ");
}

/** Create a passkey on this device (or one the browser offers) and register it. Needs an admin session. */
export async function addPasskey(name: string): Promise<Passkey> {
  if (!passkeysSupported()) throw new Error(t.passkeyUnsupported);
  const o = await api.passkeyOptions();
  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        challenge: fromBase64Url(o.challenge),
        rp: o.rp,
        user: { ...o.user, id: fromBase64Url(o.user.id) },
        pubKeyCredParams: o.pubKeyCredParams,
        excludeCredentials: o.excludeCredentials.map((c) => ({ type: c.type, id: fromBase64Url(c.id) })),
        authenticatorSelection: o.authenticatorSelection,
        attestation: o.attestation,
        timeout: o.timeout,
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw explain(err);
  }
  if (!credential) throw new Error(t.passkeyCancelled);
  const response = credential.response as AuthenticatorAttestationResponse;
  const publicKey = typeof response.getPublicKey === "function" ? response.getPublicKey() : null;
  if (!publicKey || typeof response.getAuthenticatorData !== "function") throw new Error(t.passkeyUnsupported);
  return api.createPasskey({
    name,
    id: toBase64Url(credential.rawId),
    clientDataJSON: toBase64Url(response.clientDataJSON),
    authenticatorData: toBase64Url(response.getAuthenticatorData()),
    publicKey: toBase64Url(publicKey),
    alg: response.getPublicKeyAlgorithm(),
  });
}

/** Sign in with a passkey. Resolves once the session cookie is set. */
export async function signInWithPasskey(): Promise<void> {
  if (!passkeysSupported()) throw new Error(t.passkeyUnsupported);
  const o = await api.passkeyLoginOptions();
  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.get({
      publicKey: { challenge: fromBase64Url(o.challenge), rpId: o.rpId, userVerification: o.userVerification, timeout: o.timeout },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw explain(err);
  }
  if (!credential) throw new Error(t.passkeyCancelled);
  const response = credential.response as AuthenticatorAssertionResponse;
  await api.passkeyLogin({
    id: toBase64Url(credential.rawId),
    clientDataJSON: toBase64Url(response.clientDataJSON),
    authenticatorData: toBase64Url(response.authenticatorData),
    signature: toBase64Url(response.signature),
  });
}
