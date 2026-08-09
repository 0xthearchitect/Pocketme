-- Files: Pocketme's storage centre.
--
-- One table for both files and folders, as a tree by parent_id rather than
-- materialised paths, so listing a folder is always "WHERE parent_id = ?"
-- regardless of kind. Trash follows the same soft-delete convention as the rest
-- of the core instead of being a real folder — Recent, Favorites, Large Files
-- and Trash are views computed by the reader, not rows.

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES files(id),      -- NULL = root
  kind TEXT NOT NULL CHECK (kind IN ('file', 'folder')),
  name TEXT NOT NULL,
  mime TEXT,                                 -- NULL for folders
  size INTEGER NOT NULL DEFAULT 0,           -- bytes; 0 for folders
  disk_name TEXT,                            -- blob name on disk, NULL for folders
  owner_id TEXT REFERENCES users(id),        -- NULL = seeded by the system
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
);

CREATE INDEX idx_files_parent ON files(parent_id);
CREATE INDEX idx_files_owner ON files(owner_id);
CREATE INDEX idx_files_name ON files(name);
CREATE INDEX idx_files_favorite ON files(favorite) WHERE favorite = 1;
-- No name collisions within a folder, but only among live rows: Trash may hold
-- duplicates, and restore is what resolves the conflict.
CREATE UNIQUE INDEX idx_files_parent_name_live ON files(parent_id, name) WHERE deleted_at IS NULL;

-- The only real folder the core seeds: Downloads has its own destination in
-- Quick Access. owner_id is NULL because this migration runs before any user
-- exists, so only files:manage can touch it.
INSERT INTO files (id, parent_id, kind, name, owner_id) VALUES
  ('files-root-downloads', NULL, 'folder', 'Downloads', NULL);

-- Same tiering as chat: admin already has '*'; moderator gets all three, member
-- gets read and write.
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'files:read'),
  ('role-moderator', 'files:write'),
  ('role-moderator', 'files:manage'),
  ('role-member', 'files:read'),
  ('role-member', 'files:write');
