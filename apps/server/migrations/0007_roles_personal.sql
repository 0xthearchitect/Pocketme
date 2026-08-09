-- Open-source core roles: admin, moderator, member.
--
-- 0001 also seeded business-flavoured roles, against the rule it states itself:
-- the core holds no proprietary concepts. Those roles mean nothing on a personal
-- server, so 'moderator' takes their place — the same scope they had here, under
-- the name that fits someone moderating a community server.
--
-- Note for the overlay: the roles it uses now belong to it. It must create them
-- in its own migration before granting them permissions, and this migration
-- reassigns anyone who was on the old ones.

INSERT INTO roles (id, name) VALUES ('role-moderator', 'moderator');

-- Everything a member does, plus moderating: reading the audit log and managing
-- channels.
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'users:read'),
  ('role-moderator', 'audit:read'),
  ('role-moderator', 'wiki:read'), ('role-moderator', 'wiki:write'),
  ('role-moderator', 'tasks:read'), ('role-moderator', 'tasks:write'),
  ('role-moderator', 'chat:read'), ('role-moderator', 'chat:write'),
  ('role-moderator', 'chat:manage');

-- Nobody may be left without a role (role_id is NOT NULL with a foreign key),
-- so users are reassigned before the old roles are deleted.
UPDATE users SET role_id = 'role-moderator' WHERE role_id = 'role-manager';
UPDATE users SET role_id = 'role-member' WHERE role_id = 'role-cashier';

DELETE FROM role_permissions WHERE role_id IN ('role-manager', 'role-cashier');
DELETE FROM roles WHERE id IN ('role-manager', 'role-cashier');
