-- Per-account lockout: stops the password brute force that the per-IP rate
-- limit misses when an attacker rotates addresses. Failed logins were already
-- audited; now they're acted on.
--
--   failed_login_count — consecutive failures since the last successful login.
--   locked_until       — ISO timestamp; while it's in the future, login is
--                        refused without even checking the password.
--
-- A successful login clears both, and an admin password reset also unlocks,
-- giving a way out to anyone locked out without waiting for the backoff.
ALTER TABLE users ADD COLUMN failed_login_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until TEXT;
