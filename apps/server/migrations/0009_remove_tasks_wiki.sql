-- Removes the Tasks and Wiki modules from the Personal core.
--
-- They became unnecessary and leave entirely: routes and views were deleted from
-- the code, and here go the tables and permissions the earlier migrations
-- seeded. Forward-only — applied history isn't edited, so this serves both fresh
-- databases (0002 creates, this drops) and existing ones.

DROP INDEX IF EXISTS idx_tasks_status;
DROP INDEX IF EXISTS idx_tasks_assignee;
DROP TABLE IF EXISTS tasks;
DROP TABLE IF EXISTS wiki_pages;

DELETE FROM role_permissions
WHERE permission IN ('tasks:read', 'tasks:write', 'wiki:read', 'wiki:write');
