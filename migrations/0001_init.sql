-- Links, files and pastes share one slug namespace.
CREATE TABLE items (
  slug          TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('link', 'file', 'paste')),
  status        TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'pending')),
  target        TEXT,              -- link destination
  r2_key        TEXT,              -- file / paste object key
  upload_id     TEXT,              -- R2 multipart upload id while pending
  filename      TEXT,
  content_type  TEXT,
  size          INTEGER,
  language      TEXT,              -- paste syntax highlighting
  note          TEXT,
  password_hash TEXT,
  max_views     INTEGER,
  views         INTEGER NOT NULL DEFAULT 0,
  is_private    INTEGER NOT NULL DEFAULT 0,
  inbox_id      TEXT,
  expires_at    INTEGER,           -- unix ms
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX items_created ON items (created_at DESC);
CREATE INDEX items_expires ON items (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX items_inbox ON items (inbox_id) WHERE inbox_id IS NOT NULL;

CREATE TABLE api_keys (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,  -- SHA-256 hex of the full key
  prefix       TEXT NOT NULL,         -- first characters, shown in the UI
  scope        TEXT NOT NULL CHECK (scope IN ('upload', 'full')),
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);

-- "File request" links that let other people upload files to you.
CREATE TABLE inboxes (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  note           TEXT,
  max_files      INTEGER,
  max_file_size  INTEGER,
  files_received INTEGER NOT NULL DEFAULT 0,
  expires_at     INTEGER,
  created_at     INTEGER NOT NULL
);

-- Aggregated daily stats: one row per (slug, day, dimension, value).
CREATE TABLE stats (
  slug  TEXT NOT NULL,
  day   TEXT NOT NULL,                -- YYYY-MM-DD (UTC)
  dim   TEXT NOT NULL,                -- total | country | referrer | device
  value TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, day, dim, value)
) WITHOUT ROWID;
CREATE INDEX stats_day ON stats (day);
