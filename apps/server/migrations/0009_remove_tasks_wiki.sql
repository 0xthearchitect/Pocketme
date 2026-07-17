-- Remoção dos módulos Tasks e Wiki do núcleo Personal.
--
-- Passaram a ser desnecessários e saem por inteiro: rotas e vistas foram
-- apagadas do código, e aqui saem as tabelas e as permissões que 0001/0002/0007
-- semearam. Migração forward-only — não se edita o histórico já aplicado; esta
-- serve tanto BDs novas (0002 cria, isto apaga) como as que já existiam.

DROP INDEX IF EXISTS idx_tasks_status;
DROP INDEX IF EXISTS idx_tasks_assignee;
DROP TABLE IF EXISTS tasks;
DROP TABLE IF EXISTS wiki_pages;

DELETE FROM role_permissions
WHERE permission IN ('tasks:read', 'tasks:write', 'wiki:read', 'wiki:write');
