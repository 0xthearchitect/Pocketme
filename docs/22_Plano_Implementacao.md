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
│   ├── server/            # Pocketme Server (Business + Workspace como módulos)
│   ├── desktop/           # (MVP tardio) Tauri/Electron sobre a app web
│   └── web/               # (MVP tardio) UI web
└── packages/
    └── shared/            # (quando necessário) DTOs/tipos partilhados
```

### Arquitetura do servidor (`apps/server`)

```
src/
├── core/                  # plataforma transversal
│   ├── config.ts          # env POCKETME_* (porta, edição, caminho da BD)
│   ├── db.ts              # SQLite + runner de migrações
│   ├── auth/              # registo, login, sessões por dispositivo
│   ├── rbac.ts            # papéis, permissões, guard por endpoint
│   ├── audit.ts           # registo imutável de ações sensíveis
│   └── modules.ts         # registo de módulos + gating por edição
├── modules/               # cada módulo = plugin Fastify com manifesto
│   ├── wiki/              #   edição: personal
│   ├── tasks/             #   edição: personal
│   ├── chat/              #   edição: personal
│   ├── products/          #   edição: business
│   ├── customers/         #   edição: business
│   └── sales/             #   edição: business (vendas + stock + faturação)
├── app.ts                 # build da app (usado por testes e main)
└── main.ts                # entrypoint
migrations/                # SQL versionado
test/                      # vitest
```

## Fases

### Fase 0 — Fundações da plataforma *(esta iteração)*
- Monorepo, tooling (TypeScript estrito, Vitest).
- SQLite + migrações versionadas; convenção de sync em todas as tabelas
  (`id` UUID, `created_at`, `updated_at`, `deleted_at`).
- Auth: argon2id, tokens opacos hashed, sessões por dispositivo, bootstrap do
  primeiro admin.
- RBAC declarativo por endpoint; papéis do MVP: `admin`, `manager`, `member`,
  `cashier`.
- Auditoria em todas as operações de escrita sensíveis.
- OpenAPI gerado (`/docs`), health check (`/health`).

### Fase 1 — Núcleo Personal (OSS) *(esta iteração)*
- **Wiki**: páginas CRUD com slug, soft-delete.
- **Tarefas**: CRUD com estados (todo/doing/done), atribuição, prazo.
- **Chat**: canais + mensagens por REST (polling); WebSocket na Fase 3.

### Fase 2 — Primeiros módulos Business *(esta iteração)*
- **Produtos**: CRUD com SKU, preço, IVA.
- **Clientes**: ficha CRUD.
- **Vendas/Stock**: venda transacional (ACID) → linhas → movimento de stock
  automático → numeração sequencial de documento. Consulta de stock por
  produto e movimentos.
- Gating por edição: módulos business só carregam com `POCKETME_EDITION=business`.

### Fase 3 — Tempo real e clientes *(WebSocket + Web feitos)*
- ✅ WebSocket autenticado em `/ws` com barramento de eventos filtrado por RBAC
  (`chat.message`, `task.created`, `task.updated`).
- ✅ `apps/web`: SPA React (Vite) servida pelo próprio servidor — login/bootstrap,
  chat em tempo real, kanban de tarefas, wiki, POS, produtos/stock, clientes;
  navegação adapta-se aos módulos ativos e às permissões do utilizador.
- ✅ `apps/desktop`: shell Tauri v2 sobre a mesma app web — campo "Servidor"
  no login (o cliente liga a qualquer Pocketme Server local/LAN, como especifica
  o doc 07), WebSocket e módulos a funcionar. `npm run build:desktop`.
- ✅ **Sidecar**: a app desktop embute e arranca o próprio servidor (porta
  8722, BD no diretório de dados da app) — binário único `bun --compile`
  com driver `bun:sqlite` e migrações embebidas. Watchdog no servidor
  desliga-o se a app morrer (mesmo com SIGKILL); `POCKETME_NO_SIDECAR=1` para
  modo só-cliente. Login auto-deteta instância nova (`/health.initialized`)
  e propõe criar o administrador.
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
