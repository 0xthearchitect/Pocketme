# Plano de Implementação

## Visão geral
Plano de execução do [Roadmap](16_Roadmap.md), partindo do repositório
só-documentação para código a funcionar. Stack fixada na
[ADR-0001](adr/0001-stack-tecnologica.md): Node 20 + TypeScript + Fastify +
SQLite, monorepo npm workspaces.

> **Divisão open-core (2026-07-15):** o produto foi separado em duas repos
> ([ADR-0002](adr/0002-divisao-open-core.md)) — este repo é o **Pocketme**
> (OSS); o **Pocketwork** vive na repo privada `pocketwork` como overlay.
> O foco de desenvolvimento atual é a edição **Personal**.

## Estrutura do repositório

```
Projeto-Pocketme/
├── docs/                  # especificação (existente) + adr/
├── diagrams/
├── apps/
│   ├── server/            # Pocketme Server (Personal; Business via overlay)
│   ├── desktop/           # Tauri v2 — único cliente hoje, embute o servidor
│   └── web/               # UI (React/Vite); só compila para dentro do Tauri,
│                          #   nunca servida a um browser
└── packages/
    └── shared/            # (ainda não existe) DTOs/tipos partilhados
```

### Arquitetura do servidor (`apps/server`)

```
src/
├── core/                  # plataforma transversal
│   ├── config.ts          # env POCKETME_* (porta, edição, caminho da BD)
│   ├── db.ts              # SQLite + runner de migrações (dual driver, ver 19)
│   ├── auth.ts            # registo, login, sessões, RBAC — papéis vêm da
│   │                      #   tabela `roles`, não de um enum (ver ADR-0002)
│   ├── audit.ts           # registo imutável de ações sensíveis
│   ├── events.ts          # EventBus (WebSocket, filtrado por permissão)
│   ├── presence.ts        # utilizadores online, por ligação WebSocket
│   ├── storage.ts         # quota de disco (507 acima do teto; GET/DELETE livres)
│   ├── modules.ts         # registo de módulos + gating por edição
│   └── routes/            # auth, users, meta (system/health), storage, ws
├── modules/               # cada módulo = plugin Fastify com manifesto
│   ├── wiki.ts            #   edição: personal — feito
│   ├── tasks.ts           #   edição: personal — feito
│   ├── chat.ts            #   edição: personal — feito (canais, mensagens,
│   │                      #     moderação, tempo real)
│   ├── products.ts        #   edição: business — no overlay, gitignored aqui
│   ├── customers.ts       #   edição: business — no overlay, gitignored aqui
│   └── sales.ts           #   edição: business — no overlay, gitignored aqui
├── app.ts                 # buildApp(config, { extraModules, extraMigrations })
└── main.ts                # entrypoint
migrations/                # SQL versionado; regenerar migrations-embedded.ts
                            #   após editar (npm run embed-migrations)
test/                      # vitest, fastify.inject() — sem servidor real
```

## Fases

### Fase 0 — Fundações da plataforma *(esta iteração)*
- Monorepo, tooling (TypeScript estrito, Vitest).
- SQLite + migrações versionadas; convenção de sync em todas as tabelas
  (`id` UUID, `created_at`, `updated_at`, `deleted_at`).
- Auth: argon2id, tokens opacos hashed, sessões por dispositivo, bootstrap do
  primeiro admin.
- RBAC declarativo por endpoint; papéis vêm da tabela `roles`, não de um enum
  fixo. Núcleo: `admin`, `moderator`, `member` — `manager`/`cashier` eram um
  erro (conceitos do Business que tinham ficado semeados no core; corrigido,
  ver [ADR-0002](adr/0002-divisao-open-core.md)). Permissões por módulo
  distinguem `:read`/`:write` (usar) de `:manage` (administrar) onde faz
  sentido — ex.: `chat:manage` para criar/apagar canais e moderar.
- Auditoria em todas as operações de escrita sensíveis.
- OpenAPI gerado (`/docs`), health check (`/health`).

### Fase 1 — Núcleo Personal (OSS) *(esta iteração)*
- **Wiki**: páginas CRUD com slug, soft-delete.
- **Tarefas**: CRUD com estados (todo/doing/done), atribuição, prazo.
- **Chat**: canais (criar/tópico/apagar exigem `chat:manage`), mensagens em
  tempo real com edição e apagar (autor, ou `chat:manage` a moderar),
  agrupadas por autor/dia com avatar, notificação nativa do SO quando a
  janela não está em foco. Sem mensagens diretas — só canais.

### Fase 2 — Primeiros módulos Business *(esta iteração)*
- **Produtos**: CRUD com SKU, preço, IVA.
- **Clientes**: ficha CRUD.
- **Vendas/Stock**: venda transacional (ACID) → linhas → movimento de stock
  automático → numeração sequencial de documento. Consulta de stock por
  produto e movimentos.
- Gating por edição: módulos business só carregam com `POCKETME_EDITION=business`.

### Fase 3 — Tempo real e cliente desktop *(feito, Personal)*
- ✅ WebSocket autenticado em `/ws` com barramento de eventos filtrado por RBAC
  (`chat.message` e variantes, `task.created`, `task.updated`,
  `presence.changed`, `chat.channel.*`).
- ✅ `apps/web`: fonte da UI (React/Vite) — login/bootstrap, chat em tempo
  real, kanban de tarefas, wiki, dashboard, gestão de utilizadores. Compila
  só para dentro do Tauri; **não há mais SPA servida por HTTP nem acesso por
  browser** — essa via foi removida de propósito (o servidor deixou de servir
  estáticos, `BrowserShell` foi apagado). Navegação adapta-se aos módulos
  ativos e às permissões do utilizador.
- ✅ `apps/desktop`: o único cliente — widget "pocket" sem decorações na
  bandeja, campo "Servidor" no login para ligar a qualquer Pocketme Server
  local/LAN (doc 07), WebSocket e módulos a funcionar. `npm run build:desktop`
  (a app é um **binário compilado**: mudar código-fonte não afeta uma
  instância já a correr, é preciso recompilar e reabrir).
- ✅ **Sidecar**: a app desktop embute e arranca o próprio servidor (porta
  8722, BD no diretório de dados da app) — binário único `bun --compile`
  com driver `bun:sqlite` e migrações embebidas. Watchdog no servidor
  desliga-o se a app morrer (mesmo com SIGKILL); `POCKETME_NO_SIDECAR=1` para
  modo só-cliente. Login auto-deteta instância nova (`/health.initialized`)
  e propõe criar o administrador.
- ✅ **Quota de disco**: teto configurável (Settings) de quanto o Pocketme
  ocupa da máquina; acima do teto o servidor recusa `POST/PUT/PATCH` (507),
  mas `GET`/`DELETE` continuam livres — nunca tranca o dono fora dos próprios
  dados. Dashboard e Settings partilham a mesma medição.
- ✅ **Notificações nativas** (`tauri-plugin-notification`): mensagem de chat
  que chega com a janela sem foco dispara notificação do SO.
  Próximo: bundles de distribuição (deb/rpm/AppImage/msi) quando houver release.

### Fase 4 — IA local (V1 do roadmap)
- `/ai/chat` via Ollama; embeddings + `sqlite-vec` para RAG com filtragem por
  permissões; resumos.

### Fase 5 — Cloud e sync (V1/V2)
- Log de alterações → fila de sync; backups cifrados; licenciamento com
  período de graça.

## Critérios de aceitação da iteração atual
1. `npm test` verde: auth, RBAC, auditoria, venda→stock transacional,
   gating de edição.
2. Servidor arranca com `npm run dev`; fluxo completo demonstrável via API:
   registar admin → criar produto → registar venda → stock desce → auditoria
   regista tudo.
3. OpenAPI navegável em `/docs`.
4. Edição `personal` recusa módulos business; edição `business` ativa-os.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
