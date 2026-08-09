-- Removes the local agents module from the Personal core.
--
-- The module was abandoned and left the code entirely, along with its own
-- migrations. Unlike 0009, those migrations were never committed: on a fresh DB
-- none of this exists and this migration is a no-op, hence the IF EXISTS. It
-- earns its keep on databases that had already applied them.
--
-- Forward-only, as always: applied history is never edited.

DROP INDEX IF EXISTS idx_ai_messages_conversation;
DROP INDEX IF EXISTS idx_ai_conversations_agent;
DROP INDEX IF EXISTS idx_ai_conversations_user;
DROP INDEX IF EXISTS idx_ai_agents_name;
-- Children first, because of the foreign keys.
DROP TABLE IF EXISTS ai_messages;
DROP TABLE IF EXISTS ai_conversations;
DROP TABLE IF EXISTS ai_agents;

DELETE FROM role_permissions
WHERE permission IN ('ai:read', 'ai:write', 'ai:manage', 'ai:web');

-- Permissions granted to individual users, if any.
DELETE FROM user_permissions
WHERE permission IN ('ai:read', 'ai:write', 'ai:manage', 'ai:web');

-- Finally the marks of the removed migrations: with no matching file, these
-- rows were only leftovers naming something that no longer exists. Deleting them
-- replays nothing, since the files are gone everywhere.
DELETE FROM schema_migrations WHERE version IN ('0020_ai', '0021_ai_web');
