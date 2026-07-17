-- Files: o centro de armazenamento do Pocketme (docs/xx — a rever).
--
-- Uma só tabela para ficheiros e pastas (árvore por parent_id, não caminho
-- materializado): listar uma pasta é sempre "WHERE parent_id = ?", sem
-- distinguir kind. O Trash segue a mesma convenção de soft-delete do resto do
-- core (deleted_at) em vez de uma pasta a sério — Recent/Favorites/Large/
-- Trash são vistas computadas por quem lê, não linhas na tabela.

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES files(id),      -- NULL = raiz
  kind TEXT NOT NULL CHECK (kind IN ('file', 'folder')),
  name TEXT NOT NULL,
  mime TEXT,                                 -- NULL para pastas
  size INTEGER NOT NULL DEFAULT 0,           -- bytes; 0 para pastas
  disk_name TEXT,                            -- nome do blob em data/files/, NULL para pastas
  owner_id TEXT REFERENCES users(id),        -- NULL = semeado pelo sistema
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
);

CREATE INDEX idx_files_parent ON files(parent_id);
CREATE INDEX idx_files_owner ON files(owner_id);
CREATE INDEX idx_files_name ON files(name);
CREATE INDEX idx_files_favorite ON files(favorite) WHERE favorite = 1;
-- Sem colisão de nomes dentro da mesma pasta, só entre linhas vivas: o Trash
-- pode ter duplicados, é o restore que resolve o conflito (409).
CREATE UNIQUE INDEX idx_files_parent_name_live ON files(parent_id, name) WHERE deleted_at IS NULL;

-- A única pasta a sério semeada pelo core: Downloads tem um destino próprio no
-- Quick Access. Recent/Favorites/Large Files/Trash são vistas, não pastas.
-- owner_id fica NULL porque a migração corre antes de existir qualquer
-- utilizador — só quem tem files:manage lhe mexe (ver src/modules/files.ts).
INSERT INTO files (id, parent_id, kind, name, owner_id) VALUES
  ('files-root-downloads', NULL, 'folder', 'Downloads', NULL);

-- Mesma tiering do chat: admin já tem '*' (0001); moderator ganha as três,
-- member fica com ler+escrever.
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'files:read'),
  ('role-moderator', 'files:write'),
  ('role-moderator', 'files:manage'),
  ('role-member', 'files:read'),
  ('role-member', 'files:write');
