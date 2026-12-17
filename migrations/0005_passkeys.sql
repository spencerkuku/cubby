-- Passkeys (WebAuthn) for signing in to the dashboard without the admin token.
CREATE TABLE passkeys (
  id           TEXT PRIMARY KEY,            -- credential id (base64url)
  rp_id        TEXT NOT NULL,               -- hostname it was registered on; a passkey only works there
  name         TEXT NOT NULL,
  public_key   TEXT NOT NULL,               -- SubjectPublicKeyInfo (base64url)
  alg          INTEGER NOT NULL,            -- COSE algorithm: -7 (ES256) or -257 (RS256)
  sign_count   INTEGER NOT NULL DEFAULT 0,
  synced       INTEGER NOT NULL DEFAULT 0,  -- 1 when the authenticator reports the passkey as backed up
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE INDEX passkeys_rp ON passkeys (rp_id);

-- One-time challenges for passkey ceremonies. Each is deleted when used and expires after a few minutes.
CREATE TABLE auth_challenges (
  challenge  TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,                 -- 'register' | 'login'
  expires_at INTEGER NOT NULL
);

-- Small key/value store. 'session_epoch' is raised by "Sign out everywhere" to invalidate older sessions.
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
