-- Pastas privadas no módulo Files.
--
-- Até aqui o Files era um drive partilhado: qualquer utilizador com files:read
-- via TODA a árvore; o owner_id só governava quem podia modificar, nunca quem
-- via. Isto acrescenta uma marca de privacidade por item e uma lista de
-- partilhas por utilizador/papel. Uma pasta privada (e toda a sua subárvore) só
-- é visível ao dono, a quem lhe foi partilhada, e a quem tem files:manage/* —
-- para os restantes nem sequer aparece (listagem, pesquisa, vistas, eventos).
-- A lógica de visibilidade vive em core/file-visibility.ts.

ALTER TABLE files ADD COLUMN private INTEGER NOT NULL DEFAULT 0
  CHECK (private IN (0, 1));
CREATE INDEX idx_files_private ON files(private) WHERE private = 1;

-- Concessões de acesso a um item privado: cada linha concede a UM utilizador OU
-- a UM papel (exatamente um dos dois preenchido — o CHECK garante-o). ON DELETE
-- CASCADE porque não guarda bytes no disco: quando o ficheiro/pasta é apagado
-- definitivamente (DELETE FROM files, com foreign_keys=ON), as partilhas vão
-- atrás; o mesmo para um utilizador/papel removido.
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
