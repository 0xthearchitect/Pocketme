-- Plataforma: identidade, RBAC, sessões, auditoria (docs/14_Seguranca.md)

CREATE TABLE roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id),
  permission TEXT NOT NULL,
  PRIMARY KEY (role_id, permission)
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  device_name TEXT NOT NULL DEFAULT 'desconhecido',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- Registo imutável: sem UPDATE/DELETE na aplicação
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  user_id TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  details TEXT,
  ip TEXT
);
CREATE INDEX idx_audit_user ON audit_log(user_id);
CREATE INDEX idx_audit_action ON audit_log(action);

-- Papéis do MVP (docs/03, docs/04)
INSERT INTO roles (id, name) VALUES
  ('role-admin', 'admin'),
  ('role-manager', 'manager'),
  ('role-member', 'member'),
  ('role-cashier', 'cashier');

INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-admin', '*'),

  ('role-manager', 'users:read'),
  ('role-manager', 'audit:read'),
  ('role-manager', 'wiki:read'), ('role-manager', 'wiki:write'),
  ('role-manager', 'tasks:read'), ('role-manager', 'tasks:write'),
  ('role-manager', 'chat:read'), ('role-manager', 'chat:write'),
  ('role-manager', 'products:read'), ('role-manager', 'products:write'),
  ('role-manager', 'customers:read'), ('role-manager', 'customers:write'),
  ('role-manager', 'stock:read'), ('role-manager', 'stock:write'),
  ('role-manager', 'sales:read'), ('role-manager', 'sales:create'),

  ('role-member', 'users:read'),
  ('role-member', 'wiki:read'), ('role-member', 'wiki:write'),
  ('role-member', 'tasks:read'), ('role-member', 'tasks:write'),
  ('role-member', 'chat:read'), ('role-member', 'chat:write'),
  ('role-member', 'products:read'),
  ('role-member', 'customers:read'),
  ('role-member', 'stock:read'),
  ('role-member', 'sales:read'),

  ('role-cashier', 'users:read'),
  ('role-cashier', 'chat:read'), ('role-cashier', 'chat:write'),
  ('role-cashier', 'tasks:read'),
  ('role-cashier', 'products:read'),
  ('role-cashier', 'customers:read'), ('role-cashier', 'customers:write'),
  ('role-cashier', 'stock:read'),
  ('role-cashier', 'sales:read'), ('role-cashier', 'sales:create');
