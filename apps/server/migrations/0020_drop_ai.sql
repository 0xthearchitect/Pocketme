-- Remoção do módulo de agentes locais do núcleo Personal.
--
-- O módulo foi abandonado e saiu por inteiro do código (rotas, ferramentas,
-- vista e as suas próprias migrações). Ao contrário do 0009, as migrações que
-- criaram estas tabelas nunca chegaram a ser commitadas: numa BD nova nada disto
-- existe e esta migração é um no-op (daí os IF EXISTS). Serve as BDs que já as
-- tinham aplicado antes da remoção — é lá que ela faz trabalho.
--
-- Forward-only, como sempre: não se edita histórico já aplicado.

DROP INDEX IF EXISTS idx_ai_messages_conversation;
DROP INDEX IF EXISTS idx_ai_conversations_agent;
DROP INDEX IF EXISTS idx_ai_conversations_user;
DROP INDEX IF EXISTS idx_ai_agents_name;
-- Ordem: as filhas primeiro, por causa das chaves estrangeiras.
DROP TABLE IF EXISTS ai_messages;
DROP TABLE IF EXISTS ai_conversations;
DROP TABLE IF EXISTS ai_agents;

DELETE FROM role_permissions
WHERE permission IN ('ai:read', 'ai:write', 'ai:manage', 'ai:web');

-- Permissões concedidas a utilizadores individuais, se as houver.
DELETE FROM user_permissions
WHERE permission IN ('ai:read', 'ai:write', 'ai:manage', 'ai:web');

-- Por fim, as marcas das migrações removidas: sem ficheiro que lhes corresponda,
-- estas linhas eram só um resto (o runner ignora-as, mas ficam a nomear o que já
-- não existe). Apagá-las não faz o histórico "replayar" nada — os ficheiros não
-- existem em lado nenhum.
DELETE FROM schema_migrations WHERE version IN ('0020_ai', '0021_ai_web');
