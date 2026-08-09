-- Replies and stars.
--
-- reply_to: a message can point at another. It lives on the message itself
-- because a quote is public — everyone sees who was replied to.
ALTER TABLE messages ADD COLUMN reply_to TEXT REFERENCES messages(id);

-- Stars are private to each user, so they live in their own table rather than a
-- column on the message, and never travel in realtime events — each client
-- tracks its own.
CREATE TABLE message_stars (
  user_id TEXT NOT NULL REFERENCES users(id),
  message_id TEXT NOT NULL REFERENCES messages(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, message_id)
);
CREATE INDEX idx_message_stars_user ON message_stars(user_id, created_at);
