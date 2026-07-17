-- Papéis do núcleo open-source: admin, moderator, member.
--
-- O 0001 semeou também 'manager' e 'cashier', contra a regra que ele próprio
-- enuncia: o core não contém conceitos proprietários. Operador de caixa e
-- gestor de stock são papéis do Business (docs/03_Business_Server.md) — num
-- servidor pessoal não significam nada. A regra estava só meia aplicada: valia
-- para as permissões business, não para os papéis que as recebem.
--
-- Entra 'moderator' no lugar do manager: o mesmo âmbito que ele já tinha no
-- Personal (ler auditoria, ajudar a gerir o workspace) com o nome de quem
-- modera um servidor de comunidade, que é a visão do Personal (docs/21).
--
-- ATENÇÃO ao overlay pocketwork: os papéis que ele usa passam a ser dele. Tem
-- de os criar numa migração sua antes de lhes conceder permissões, e esta
-- migração reatribui quem lá estivesse — coordenar antes de atualizar o
-- submodule numa instância com dados a sério.

INSERT INTO roles (id, name) VALUES ('role-moderator', 'moderator');

-- Tudo o que o member faz, mais moderar: ler a auditoria e gerir os canais.
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'users:read'),
  ('role-moderator', 'audit:read'),
  ('role-moderator', 'wiki:read'), ('role-moderator', 'wiki:write'),
  ('role-moderator', 'tasks:read'), ('role-moderator', 'tasks:write'),
  ('role-moderator', 'chat:read'), ('role-moderator', 'chat:write'),
  ('role-moderator', 'chat:manage');

-- Ninguém pode ficar sem papel (users.role_id é NOT NULL e tem FK), por isso
-- reatribui-se antes de apagar. O manager vira moderator — é o mesmo papel com
-- outro nome, e não perde nada. O cashier vira member: no Personal não havia
-- nada que ele fizesse e o member é o papel base.
UPDATE users SET role_id = 'role-moderator' WHERE role_id = 'role-manager';
UPDATE users SET role_id = 'role-member' WHERE role_id = 'role-cashier';

DELETE FROM role_permissions WHERE role_id IN ('role-manager', 'role-cashier');
DELETE FROM roles WHERE id IN ('role-manager', 'role-cashier');
