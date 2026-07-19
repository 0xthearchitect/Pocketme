-- Secção de Segurança: overrides de acesso por utilizador e limites de uso.
--
-- Duas peças que faltavam ao núcleo, ambas com o mesmo princípio "base por
-- papel → ajuste por utilizador":
--
--   1. user_permissions — o RBAC continua a mandar pelo papel (role_permissions),
--      mas agora dá-se ou tira-se uma capacidade a UMA pessoa sem lhe mudar o
--      papel. loadPermissions() (src/core/auth.ts) resolve papel ∪ grants \ denies;
--      o '*' do admin nunca é afetado por um deny.
--
--   2. limits — teto de uso por chave (quota de disco por utilizador, tamanho de
--      ficheiro, rate/tamanho de mensagem). Guardado por papel OU por utilizador;
--      o efetivo é override_user ?? valor_papel ?? default_no_código (src/core/
--      limits.ts). value NULL / linha ausente = sem limite.

-- Grant/deny de uma permissão a um utilizador concreto. A PK (user_id,
-- permission) impede duas regras contraditórias para a mesma permissão — a
-- última escrita ganha. ON DELETE CASCADE: apagar o utilizador leva as regras.
CREATE TABLE user_permissions (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  effect     TEXT NOT NULL CHECK (effect IN ('grant', 'deny')),
  PRIMARY KEY (user_id, permission)
);
CREATE INDEX idx_user_permissions_user ON user_permissions(user_id);

-- Limite de uso. scope_type diz se scope_id é um role_id ou um user_id; key é a
-- chave do catálogo em src/core/limits.ts (ex.: 'files.quota_bytes'). value em
-- bytes ou contagem conforme a chave; NULL = explicitamente ilimitado.
CREATE TABLE limits (
  scope_type TEXT NOT NULL CHECK (scope_type IN ('role', 'user')),
  scope_id   TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      INTEGER,
  PRIMARY KEY (scope_type, scope_id, key)
);

-- A secção de Segurança gate-ia por security:read (ver) e security:manage
-- (editar acesso/limites/sessões). O admin já tem '*' (0001), por isso só o
-- moderator precisa de linha — ganha a vista em modo leitura (resumo, sessões,
-- auditoria), sem poder alterar nada.
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'security:read');
