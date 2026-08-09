-- Reconciles the Services catalogue. Forward-only, like the rest of the core:
-- instead of editing the already-applied 0012, this brings any database to the
-- same final state.
--
-- Removes the instances 0012 seeded back when the catalogue was larger; their
-- slugs no longer exist in the catalogue and they would be left orphaned.
--
-- Seeds nothing: the store opens empty, like a real app store. Installing is the
-- user's choice.
DELETE FROM services WHERE id IN ('svc-seed-immich', 'svc-seed-jellyfin', 'svc-seed-vaultwarden');
