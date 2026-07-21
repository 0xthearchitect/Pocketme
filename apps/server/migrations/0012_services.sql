-- Services: o centro de aplicações do Pocketme — uma "App Store" para o
-- servidor. O utilizador instala aplicações; o Pocketme trata da infraestrutura.
--
-- Esta tabela guarda as INSTÂNCIAS instaladas (o estado de controlo), não o
-- catálogo da loja: o catálogo de apps oficiais é uma constante em código
-- (src/modules/services.ts, SERVICE_CATALOG), como uma App Store cujo alinhavo
-- de apps é publicado com a app, não gerido em base de dados. Uma linha aqui é
-- "o utilizador instalou esta app com este nome" — o slug aponta para a entrada
-- do catálogo, o resto é o estado dessa instância.
--
-- NÃO há Docker por baixo (ainda): o estado do runtime (running/stopped) vive
-- nesta tabela e as métricas (CPU/RAM/uptime) são modeladas a partir do id +
-- installed_at. Uma futura camada de orquestração liga-se a estas mesmas rotas
-- sem mudar o esquema — troca a fonte do estado, não a forma.

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,                         -- entrada do catálogo (ex.: 'immich')
  name TEXT NOT NULL,                         -- nome da instância, escolhido na instalação
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'stopped', 'installing', 'updating', 'error')),
  version TEXT NOT NULL,                       -- versão instalada
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  -- Integrações e opções do wizard, como JSON: quais dos módulos do Pocketme
  -- (Files, AI, Backups, Dashboard, Search, …) esta instância liga. Guardado
  -- opaco porque o conjunto cresce por app e não vale uma coluna cada.
  config TEXT NOT NULL DEFAULT '{}',
  installed_by TEXT REFERENCES users(id),      -- NULL = semeado pelo sistema
  installed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_services_slug ON services(slug);
CREATE INDEX idx_services_favorite ON services(favorite) WHERE favorite = 1;
-- Uma app do catálogo pode ser instalada mais que uma vez, mas cada instância
-- tem nome único (é o que a distingue na sidebar/loja).
CREATE UNIQUE INDEX idx_services_name ON services(name);

-- Mesma tiering do chat/files: o admin já tem '*' (0001). Instalar/remover apps
-- é administrar o servidor, por isso só quem gere: o moderator ganha as três,
-- o member fica com ler (percorrer a loja e ver o que está instalado) mas não
-- instala — instalar uma app é dar-lhe uma porta no servidor de toda a gente.
INSERT INTO role_permissions (role_id, permission) VALUES
  ('role-moderator', 'services:read'),
  ('role-moderator', 'services:write'),
  ('role-moderator', 'services:manage'),
  ('role-member', 'services:read');

-- A instância semeada (uma app a correr para a loja não abrir vazia) é semeada
-- na migração seguinte (0013), não aqui: enquanto o catálogo era grande, isto
-- semeava Immich/Jellyfin/Vaultwarden; ao reduzir para só Forgejo, a 0013 limpa
-- esses e semeia um Forgejo — assim tanto uma BD nova como uma já migrada
-- convergem para o mesmo estado sem editar histórico já aplicado.
