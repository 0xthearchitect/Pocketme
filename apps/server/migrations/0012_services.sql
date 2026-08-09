-- Services: Pocketme's app centre, an app store for the server. The user
-- installs apps; Pocketme handles the infrastructure.
--
-- This table holds the installed INSTANCES, not the store catalogue: the
-- catalogue of official apps is a constant in code, like an app store whose
-- line-up ships with the app rather than being managed in a database. A row
-- here means "the user installed this app under this name" — the slug points at
-- the catalogue entry and the rest is that instance's state.

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,                         -- catalogue entry
  name TEXT NOT NULL,                         -- instance name, chosen at install
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'stopped', 'installing', 'updating', 'error')),
  version TEXT NOT NULL,                       -- installed version
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  -- Integrations and wizard options as JSON: which Pocketme modules this
  -- instance wires up. Stored opaquely because the set grows per app and isn't
  -- worth a column each.
  config TEXT NOT NULL DEFAULT '{}',
  installed_by TEXT REFERENCES users(id),      -- NULL = seeded by the system
  installed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_services_slug ON services(slug);
CREATE INDEX idx_services_favorite ON services(favorite) WHERE favorite = 1;
-- A catalogue app can be installed more than once, but each instance has a
-- unique name — that's what distinguishes them in the sidebar and store.
CREATE UNIQUE INDEX idx_services_name ON services(name);

-- Same tiering as chat and files; admin already has '*'. Installing or removing
-- apps is administering the server, so only managers get it: moderator gets all
-- three, member only read — browsing the store and seeing what's installed —
-- because installing an app gives it a door into everyone's server.
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'services:read'),
  ('role-moderator', 'services:write'),
  ('role-moderator', 'services:manage'),
  ('role-member', 'services:read');

-- The seeded instance is created in the next migration rather than here, so a
-- fresh DB and an already-migrated one converge on the same state without
-- editing history that has already been applied.
