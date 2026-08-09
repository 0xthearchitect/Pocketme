-- The Services store opens empty, with nothing pre-installed. An earlier version
-- of 0013 seeded a running instance; on a database that applied it, that
-- instance is still there. This removes it, so a fresh database and a migrated
-- one both converge on "no instances".
--
-- Forward-only, like the rest of the core.
DELETE FROM services WHERE id = 'svc-seed-forgejo';
