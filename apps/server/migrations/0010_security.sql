-- Security section: per-user access overrides and usage limits.
--
-- Two pieces the core was missing, both following "role base, adjusted per
-- user":
--
--   1. user_permissions — RBAC is still driven by the role, but a capability can
--      now be granted or denied to one person without changing their role.
--      Resolution is role ∪ grants \ denies; an admin's '*' is never affected by
--      a deny.
--
--   2. limits — a usage ceiling per key (per-user disk quota, file size, message
--      rate and size). Stored per role or per user; the effective value is
--      user override ?? role value ?? default in code. A NULL value or a missing
--      row means no limit.

-- Grant or deny one permission to one user. The primary key prevents two
-- contradictory rules for the same permission — the last write wins. Deleting
-- the user takes the rules with them.
CREATE TABLE user_permissions (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  effect     TEXT NOT NULL CHECK (effect IN ('grant', 'deny')),
  PRIMARY KEY (user_id, permission)
);
CREATE INDEX idx_user_permissions_user ON user_permissions(user_id);

-- A usage limit. scope_type says whether scope_id is a role or a user; key is a
-- catalogue key from src/core/limits.ts. The value is in bytes or a count
-- depending on the key; NULL means explicitly unlimited.
CREATE TABLE limits (
  scope_type TEXT NOT NULL CHECK (scope_type IN ('role', 'user')),
  scope_id   TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      INTEGER,
  PRIMARY KEY (scope_type, scope_id, key)
);

-- The Security section is gated on security:read to view and security:manage to
-- edit. Admin already has '*', so only moderator needs a row: it gets the
-- read-only view without being able to change anything.
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'security:read');
