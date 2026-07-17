-- Definições do servidor, em chave/valor.
--
-- Chave/valor e não uma coluna por definição: são poucas, esparsas e cada uma
-- nasce sozinha — uma tabela larga obrigaria a uma migração por definição nova.
-- O valor é TEXT e quem lê é que sabe interpretá-lo (ver core/storage.ts).

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
