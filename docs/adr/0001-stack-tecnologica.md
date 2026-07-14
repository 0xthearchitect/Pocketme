# ADR-0001 — Stack tecnológica do MVP

- **Estado:** Aceite
- **Data:** 2026-07-14
- **Contexto:** [19 — Tecnologias](../19_Tecnologias.md) define categorias e
  critérios (offline, single-node, baixo custo, empacotável, ecossistema
  maduro) mas não fixa opções concretas. É preciso fixar a stack para arrancar
  o MVP ([16 — Roadmap](../16_Roadmap.md)).

## Decisão

| Categoria | Escolha | Justificação |
|---|---|---|
| Runtime servidor | **Node.js 20 + TypeScript** | Um único runtime para servidor e futuros clientes (Web/Desktop via Tauri/Electron); partilha de tipos e DTOs; ecossistema maduro; empacotável em binário único (`node --experimental-sea` / bun) mais tarde. |
| Framework API | **Fastify 5** | Rápido, plugin-first (alinha com o princípio *modular*), validação por JSON Schema nativa, OpenAPI gerado via `@fastify/swagger`. |
| Base de dados | **SQLite (better-sqlite3)** | Embebível, zero administração, ACID, ideal para single-node *offline-first* numa PME; WAL para leituras concorrentes. Migração para PostgreSQL possível no Enterprise. |
| Migrações | Runner próprio (SQL versionado em `migrations/`) | Sem dependências pesadas; migrações são SQL puro, auditáveis. |
| Validação | **Zod 3** (+ conversão para JSON Schema) | Tipos TypeScript inferidos = DTOs partilháveis; uma única fonte de verdade para validação e OpenAPI. |
| Passwords | **argon2id** (`@node-rs/argon2`) | Estado da arte; recomendação OWASP. |
| Tokens | Opacos, aleatórios, guardados **hashed** (SHA-256) com sessão por dispositivo | Revogáveis por sessão (requisito de [08 — API](../08_API.md)); sem estado no cliente além do token. |
| IA local | **Ollama** (HTTP `localhost:11434`) | Já definido em [10 — IA](../10_IA.md). Acoplamento fraco por HTTP. |
| Índice vetorial | Adiado para V1 (`sqlite-vec` como candidato) | RAG é V1 no roadmap; `sqlite-vec` mantém tudo num só ficheiro. |
| Testes | **Vitest** + `fastify.inject()` | Rápido, TypeScript nativo, sem servidor real nos testes. |
| Logging | **pino** | Estruturado, integrado no Fastify. |
| Monorepo | **npm workspaces** (`apps/*`, `packages/*`) | Sem ferramenta extra; espaço para `apps/desktop`, `apps/web`, `packages/shared` crescerem. |
| Tempo real | Adiado: `@fastify/websocket` quando o chat precisar de push | REST primeiro (*API First*); WebSocket é aditivo. |

## Alternativas consideradas
- **Go** — binário único excelente, mas perde a partilha de tipos com os
  clientes Web/Desktop e tem menor velocidade de iteração para uma equipa
  pequena. Reconsiderável para o daemon de sync no V2.
- **Rust (axum)** — desempenho e segurança excelentes; custo de iteração
  demasiado alto para o MVP.
- **PostgreSQL** — mais capaz, mas exige administração e contraria "arranque e
  configuração num único servidor local" ([01 — Visão](../01_Visao.md)).

## Consequências
- O servidor é um processo Node único que serve Business + Workspace como
  **plugins Fastify modulares** — cada módulo declara manifesto (nome, edição,
  permissões), ativável/desativável por configuração ([02 — Arquitetura](../02_Arquitetura.md)).
- A fronteira Personal/Business ([21 — Edições](../21_Edicoes.md)) é aplicada
  no registo de módulos: módulos `business` só carregam com edição/licença
  Business.
- Todas as tabelas de domínio transportam metadados de sync
  (`id` UUID, `created_at`, `updated_at`, `deleted_at`) desde o MVP, para não
  ter de retrofitar a sincronização no V2.
