-- Private folders in the Files module.
--
-- Until now Files was a shared drive: anyone with files:read saw the whole
-- tree, and owner_id governed only who could modify, never who could see. This
-- adds a per-item privacy flag and a list of shares by user or role. A private
-- folder, and its whole subtree, is visible only to its owner, to those it's
-- shared with, and to files:manage — for everyone else it doesn't appear at all,
-- in listings, search, views or events.

ALTER TABLE files ADD COLUMN private INTEGER NOT NULL DEFAULT 0
  CHECK (private IN (0, 1));
CREATE INDEX idx_files_private ON files(private) WHERE private = 1;

-- Access grants for a private item: each row grants to one user *or* one role,
-- exactly one of the two, enforced by the CHECK. Everything cascades, since no
-- bytes are stored here: purging the item, or removing the user or role, takes
-- the shares with it.
CREATE TABLE file_shares (
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  role_id TEXT REFERENCES roles(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((user_id IS NOT NULL) <> (role_id IS NOT NULL))
);

CREATE UNIQUE INDEX idx_file_shares_user ON file_shares(file_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX idx_file_shares_role ON file_shares(file_id, role_id) WHERE role_id IS NOT NULL;
CREATE INDEX idx_file_shares_file ON file_shares(file_id);
