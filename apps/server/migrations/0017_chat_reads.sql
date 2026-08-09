-- Per-channel unread state: stores how far each user has read each channel. The
-- unread count is derived from it (messages after this mark, from others) rather
-- than stored, so it can never drift from what's actually unread.
CREATE TABLE channel_reads (
  user_id TEXT NOT NULL REFERENCES users(id),
  channel_id TEXT NOT NULL REFERENCES channels(id),
  last_read_at TEXT NOT NULL,
  PRIMARY KEY (user_id, channel_id)
);
