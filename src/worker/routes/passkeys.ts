import { Hono } from "hono";
import type { AppEnv } from "../app-env";
import type { PasskeyAssertion, PasskeyRegistration, Session } from "../../shared/types";
import { createSession, rateLimit, requireAuth, revokeAllSessions } from "../lib/auth";
import { jsonBody } from "../lib/errors";
import { listPasskeys, loginOptions, registerPasskey, registrationOptions, verifyLogin } from "../lib/passkeys";

export const passkeyRoutes = new Hono<AppEnv>();

// --- Sign in with a passkey (public, rate-limited) ---------------------------

passkeyRoutes.post("/passkeys/login/options", async (c) => {
  await rateLimit(c.env.AUTH_LIMITER, c, "passkey-options");
  return c.json(await loginOptions(c));
});

passkeyRoutes.post("/passkeys/login", async (c) => {
  await rateLimit(c.env.AUTH_LIMITER, c, "passkey-login");
  await verifyLogin(c, await jsonBody<PasskeyAssertion>(c.req));
  await createSession(c);
  return c.json({ authenticated: true, via: "session", scope: "admin" } satisfies Session);
});

// --- Manage passkeys ---------------------------------------------------------
// Admin only: an API key that could add a passkey would be able to make itself admin.

passkeyRoutes.get("/passkeys", requireAuth("admin"), async (c) => c.json(await listPasskeys(c.env)));

passkeyRoutes.post("/passkeys/options", requireAuth("admin"), async (c) => c.json(await registrationOptions(c)));

passkeyRoutes.post("/passkeys", requireAuth("admin"), async (c) => {
  return c.json(await registerPasskey(c, await jsonBody<PasskeyRegistration>(c.req)), 201);
});

passkeyRoutes.delete("/passkeys/:id", requireAuth("admin"), async (c) => {
  await c.env.DB.prepare("DELETE FROM passkeys WHERE id = ?1").bind(c.req.param("id")).run();
  return c.body(null, 204);
});

// --- Sign out everywhere -----------------------------------------------------

/** Ends every dashboard session. The browser that asked gets a fresh one, so it stays signed in. */
passkeyRoutes.post("/session/revoke-all", requireAuth("admin"), async (c) => {
  await revokeAllSessions(c.env);
  const p = c.get("principal");
  if (p?.type === "admin" && p.via === "session") await createSession(c);
  return c.body(null, 204);
});
