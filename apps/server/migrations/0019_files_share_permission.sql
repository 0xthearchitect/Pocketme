-- Creating public share links stops being bundled with files:write and becomes
-- its own capability: files:share.
--
-- Quick-share is the only way to serve a file to someone with *no account*, so
-- it exposes content beyond the server. That isn't the same as "managing my own
-- files" — a member with files:write could otherwise open a file to the outside
-- world unaided. Now only admin and moderator hold it by default; a member can
-- be granted it case by case through the Security section's overrides.
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'files:share');
