-- Several files uploaded together share one link: a 'bundle' item whose files point to it
-- with bundle_slug. SQLite can't change a CHECK constraint in place, so the table is rebuilt.
CREATE TABLE items_new (
  slug          TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('link', 'file', 'paste', 'bundle')),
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
  updated_at    INTEGER NOT NULL,
  bundle_slug   TEXT               -- set on files that belong to a bundle
);

INSERT INTO items_new (slug, kind, status, target, r2_key, upload_id, filename, content_type, size, language, note,
  password_hash, max_views, views, is_private, inbox_id, expires_at, created_at, updated_at)
SELECT slug, kind, status, target, r2_key, upload_id, filename, content_type, size, language, note,
  password_hash, max_views, views, is_private, inbox_id, expires_at, created_at, updated_at
FROM items;

DROP TABLE items;
ALTER TABLE items_new RENAME TO items;

CREATE INDEX items_created ON items (created_at DESC);
CREATE INDEX items_expires ON items (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX items_inbox ON items (inbox_id) WHERE inbox_id IS NOT NULL;
CREATE INDEX items_bundle ON items (bundle_slug) WHERE bundle_slug IS NOT NULL;
