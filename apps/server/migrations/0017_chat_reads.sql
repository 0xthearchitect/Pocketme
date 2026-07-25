-- Não-lidas por canal: guarda até quando cada utilizador já leu cada canal.
-- O contador de não-lidas é derivado (mensagens depois desta marca, de outros),
-- não uma coluna — assim nunca fica dessincronizado do que há mesmo por ler.
CREATE TABLE channel_reads (
  user_id TEXT NOT NULL REFERENCES users(id),
  channel_id TEXT NOT NULL REFERENCES channels(id),
  last_read_at TEXT NOT NULL,
  PRIMARY KEY (user_id, channel_id)
);
