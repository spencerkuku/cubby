-- Replacing a file's content in large parts: the multipart upload in flight for an item.
-- The item itself stays 'ready' (and keeps serving the old file) until the upload completes.
CREATE TABLE replacements (
  upload_id    TEXT PRIMARY KEY,   -- R2 multipart upload id
  slug         TEXT NOT NULL,      -- the file item being replaced
  filename     TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE INDEX replacements_slug ON replacements (slug);
