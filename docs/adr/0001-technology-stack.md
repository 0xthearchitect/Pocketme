# ADR-0001 — MVP technology stack

- **Status:** Accepted
- **Date:** 2026-07-14
- **Context:** [19 — Technologies](../19_Technologies.md) defines categories and
  criteria (offline, single-node, low cost, packageable, mature ecosystem) but
  fixes no concrete options. The stack has to be settled to start the MVP
  ([16 — Roadmap](../16_Roadmap.md)).

## Decision

| Category | Choice | Rationale |
|---|---|---|
| Server runtime | **Node.js 20 + TypeScript** | One runtime for the server and future clients; shared types and DTOs; a mature ecosystem; packageable into a single binary later. |
| API framework | **Fastify 5** | Fast, plugin-first (which fits the *modular* principle), native JSON Schema validation, OpenAPI generated via `@fastify/swagger`. |
| Database | **SQLite (better-sqlite3)** | Embeddable, zero administration, ACID, ideal for a single-node *offline-first* deployment; WAL for concurrent reads. A move to PostgreSQL stays possible for Enterprise. |
| Migrations | Own runner (versioned SQL in `migrations/`) | No heavy dependencies; migrations are plain, auditable SQL. |
| Validation | **Zod 3** (plus JSON Schema conversion) | Inferred TypeScript types double as shareable DTOs; one source of truth for validation and OpenAPI. |
| Passwords | **argon2id** (`@node-rs/argon2`) | State of the art; the OWASP recommendation. |
| Tokens | Opaque and random, stored **hashed**, with one session per device | Revocable per session (a requirement of [08 — API](../08_API.md)); no client state beyond the token. |
| Local AI | **Ollama** (HTTP on localhost) | Already settled in [10 — AI](../10_AI.md). Loosely coupled over HTTP. |
| Vector index | Deferred to V1 (`sqlite-vec` as the candidate) | RAG is a V1 item; `sqlite-vec` keeps everything in one file. |
| Tests | **Vitest** + `fastify.inject()` | Fast, TypeScript-native, with no real server in tests. |
| Logging | **pino** | Structured, and integrated into Fastify. |
| Monorepo | **npm workspaces** (`apps/*`, `packages/*`) | No extra tooling, with room for the desktop, web and shared packages to grow. |
| Realtime | Deferred: `@fastify/websocket` once chat needs push | REST first (*API First*); WebSocket is additive. |

## Alternatives considered
- **Go** — an excellent single binary, but it loses type sharing with the web
  and desktop clients and iterates more slowly for a small team. Worth
  reconsidering for the sync daemon in V2.
- **Rust (axum)** — excellent performance and safety; too costly to iterate on
  for the MVP.
- **PostgreSQL** — more capable, but it needs administration and contradicts
  "start up and configure on a single local server" ([01 — Vision](../01_Vision.md)).

## Consequences
- The server is a single Node process serving Business and Workspace as
  **modular Fastify plugins** — each module declares a manifest (name, edition,
  permissions) and can be enabled or disabled by configuration
  ([02 — Architecture](../02_Architecture.md)).
- The Personal/Business boundary ([21 — Editions](../21_Editions.md)) is enforced
  at module registration: `business` modules load only with a Business edition
  and licence.
- Every domain table carries sync metadata (`id` UUID, `created_at`,
  `updated_at`, `deleted_at`) from the MVP onwards, so synchronisation doesn't
  have to be retrofitted in V2.
