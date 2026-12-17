-- Access log: one row per visit, download or refused bot, with the visitor's IP address.
-- Rows outlive the item they belong to and are removed by the cleanup job after 180 days.
CREATE TABLE visits (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  slug     TEXT NOT NULL,       -- the link that was opened (a bundle's slug for its files)
  at       INTEGER NOT NULL,    -- unix ms
  action   TEXT NOT NULL,       -- visit | download | blocked
  ip       TEXT NOT NULL,
  country  TEXT,
  network  TEXT,                -- the IP's network operator, e.g. "Chunghwa Telecom"
  device   TEXT,
  ua       TEXT,
  referrer TEXT,
  filename TEXT                 -- what was downloaded
);

CREATE INDEX visits_slug ON visits (slug, id DESC);
CREATE INDEX visits_at ON visits (at);
