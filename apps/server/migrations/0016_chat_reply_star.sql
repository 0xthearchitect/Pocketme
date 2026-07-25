-- Responder e marcar com estrela, ao estilo do WhatsApp.
--
-- reply_to: uma mensagem pode apontar para outra (a citada). Fica na própria
-- mensagem porque a citação é pública — toda a gente vê a quem se respondeu.
ALTER TABLE messages ADD COLUMN reply_to TEXT REFERENCES messages(id);

-- Estrelas: são privadas de cada utilizador (a minha estrela não é a tua),
-- por isso vivem numa tabela à parte e não numa coluna da mensagem, nem
-- viajam nos eventos de realtime — o cliente segue o seu próprio estado.
CREATE TABLE message_stars (
  user_id TEXT NOT NULL REFERENCES users(id),
  message_id TEXT NOT NULL REFERENCES messages(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, message_id)
);
CREATE INDEX idx_message_stars_user ON message_stars(user_id, created_at);
