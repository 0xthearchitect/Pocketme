-- Quick Share: links públicos para descarregar um ficheiro/pasta sem login.
--
-- Até aqui toda a leitura no Files passava por RBAC (files:read) — mesmo os
-- <a>/<img> mandam ?token= de uma sessão real. Isto não dava forma de entregar
-- um ficheiro a quem NÃO tem conta no servidor. Um "quick share" é um token que
-- É a capacidade de acesso: quem tem o link descarrega o item apontado, sem
-- autenticação, através de uma rota pública (GET /s/:token/download). O token
-- ignora de propósito a privacidade da pasta (private=1) — o dono criou-o para
-- isso mesmo. Cada link tem prazo (expires_at) escolhido na criação.
--
-- ON DELETE CASCADE em file_id: quando o item é apagado definitivamente
-- (purgeSubtree → DELETE FROM files, com foreign_keys=ON), o link vai atrás.
-- created_by ON DELETE SET NULL: o link sobrevive à saída de quem o criou.
CREATE TABLE file_share_links (
  token      TEXT PRIMARY KEY,
  file_id    TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_file_share_links_file ON file_share_links(file_id);
