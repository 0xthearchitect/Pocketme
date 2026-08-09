-- Server settings, as key/value.
--
-- Key/value rather than a column per setting: they're few, sparse and appear one
-- at a time, and a wide table would need a migration for each new one. The value
-- is TEXT and the reader knows how to interpret it.

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
