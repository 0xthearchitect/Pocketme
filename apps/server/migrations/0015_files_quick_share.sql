-- Quick Share: public links to download a file or folder without signing in.
--
-- Until now every read in Files went through RBAC — even <a> and <img> tags send
-- a real session's token — which left no way to hand a file to someone with no
-- account. A quick share is a token that *is* the access: whoever holds the link
-- downloads the item, unauthenticated, through a public route. The token
-- deliberately ignores the folder's privacy flag, since the owner created it for
-- exactly that. Each link expires at a time chosen on creation.
--
-- Cascading on file_id means the link follows the item when it's purged;
-- created_by is set to NULL instead, so the link outlives its creator's account.
CREATE TABLE file_share_links (
  token      TEXT PRIMARY KEY,
  file_id    TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_file_share_links_file ON file_share_links(file_id);
