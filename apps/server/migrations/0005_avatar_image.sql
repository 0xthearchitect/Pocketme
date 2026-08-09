-- Avatar photo, alongside the colour from 0004, which with the initials becomes
-- the fallback for anyone who doesn't pick one.
--
-- The data URI is stored as TEXT rather than a file on disk or a BLOB because
-- the client resizes the image before sending: what arrives is always small,
-- needs no image library on the server, and travels in the same JSON as the rest
-- of the profile — no binary endpoint and no loose files for backups to track.
ALTER TABLE users ADD COLUMN avatar_image TEXT;
