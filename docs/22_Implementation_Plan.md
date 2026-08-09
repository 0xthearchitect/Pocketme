# Implementation Plan

## Overview
The execution plan for the [Roadmap](16_Roadmap.md), going from a
documentation-only repository to working code. The stack is settled in
[ADR-0001](adr/0001-technology-stack.md): Node 20, TypeScript, Fastify and
SQLite, in an npm-workspaces monorepo.

> **Open-core split (2026-07-15):** the product was separated into two
> repositories ([ADR-0002](adr/0002-open-core-split.md)) — this one is
> **Pocketme** (open-source), while **Pocketwork** lives in a private repository
> as an overlay. Development is currently focused on the **Personal** edition.

## Repository structure

```
Pocketme/
├── docs/                  # specification, plus adr/
├── diagrams/
├── apps/
│   ├── server/            # Pocketme Server (Personal; Business via the overlay)
│   ├── desktop/           # Tauri v2 — the main client, embeds the server
│   └── web/               # UI (React/Vite); compiled into Tauri, and
│                          #   optionally served to a browser (opt-in)
└── packages/
    └── shared/            # (not yet present) shared DTOs and types
```

### Server architecture (`apps/server`)

```
src/
├── core/                  # the cross-cutting platform
│   ├── config.ts          # POCKETME_* env (port, edition, DB path)
│   ├── db.ts              # SQLite plus the migration runner (dual driver)
│   ├── auth.ts            # registration, login, sessions, RBAC — roles come
│   │                      #   from the `roles` table, not an enum
│   ├── audit.ts           # an immutable record of sensitive actions
│   ├── events.ts          # the event bus (WebSocket, permission-filtered)
│   ├── presence.ts        # online users, by WebSocket connection
│   ├── storage.ts         # the disk quota (507 above the ceiling; GET/DELETE free)
│   ├── web.ts             # optional browser access (off by default)
│   ├── modules.ts         # module registration plus gating by edition
│   └── routes/            # auth, users, meta, storage, settings, security, ws
├── modules/               # each module is a Fastify plugin with a manifest
│   ├── chat.ts            #   edition: personal — done
│   ├── files.ts           #   edition: personal — done
│   ├── services.ts        #   edition: personal — done
│   ├── products.ts        #   edition: business — in the overlay, gitignored here
│   ├── customers.ts       #   edition: business — in the overlay, gitignored here
│   └── sales.ts           #   edition: business — in the overlay, gitignored here
├── app.ts                 # buildApp(config, { extraModules, extraMigrations })
└── main.ts                # entrypoint
migrations/                # versioned SQL; regenerate the embedded file after
                           #   editing (npm run embed-migrations)
test/                      # vitest with fastify.inject() — no real server
```

## Phases

### Phase 0 — Platform foundations *(done)*
- The monorepo and tooling (strict TypeScript, Vitest).
- SQLite plus versioned migrations; a sync convention on every table
  (`id` UUID, `created_at`, `updated_at`, `deleted_at`).
- Auth: argon2id, opaque hashed tokens, one session per device, and bootstrap of
  the first admin.
- Declarative RBAC per endpoint, with roles coming from the `roles` table rather
  than a fixed enum. The core seeds `admin`, `moderator` and `member`;
  business-flavoured roles were a mistake that had been seeded into the core and
  have since been corrected (see
  [ADR-0002](adr/0002-open-core-split.md)). Per-module permissions separate
  `:read`/`:write` (using) from `:manage` (administering) where it matters.
- Auditing on every sensitive write.
- Generated OpenAPI (`/docs`) and a health check (`/health`).

### Phase 1 — The Personal core (open-source) *(done)*
- **Chat**: channels (creating, retopicking and deleting require `chat:manage`),
  realtime messages with editing and deletion (by the author, or by a moderator),
  grouped by author and day with avatars, and a native OS notification when the
  window isn't focused. No direct messages, only channels.
- **Files**: the storage centre — one tree of files and folders, a Trash by soft
  delete, private folders with per-user and per-role sharing, and public share
  links.
- **Services**: the app centre — installable self-hosted apps running as real
  containers, reached through an authenticated reverse proxy.

Wiki and Tasks were part of an earlier Personal MVP and have since been removed
from the core entirely, along with their tables and permissions.

### Phase 2 — The first Business modules *(in the overlay)*
- **Products**: CRUD with SKU, price and tax.
- **Customers**: CRUD records.
- **Sales/Stock**: a transactional (ACID) sale → lines → an automatic stock
  movement → sequential document numbering. Stock and movement lookups per
  product.
- Gating by edition: business modules load only with a Business edition.

### Phase 3 — Realtime and the desktop client *(done, Personal)*
- ✅ An authenticated WebSocket at `/ws` with an RBAC-filtered event bus.
- ✅ `apps/web`: the UI source (React/Vite) — login and bootstrap, realtime chat,
  files, services, dashboard and user management. It compiles into Tauri, and is
  additionally servable to a browser when the owner enables **Settings → Browser
  access** (off by default). Navigation adapts to the active modules and to the
  user's permissions.
- ✅ `apps/desktop`: the main client — an undecorated "pocket" widget in the
  tray, with a Server field at login to reach any Pocketme Server on the LAN
  (see doc 07). `npm run build:desktop` produces it; the app is a **compiled
  binary**, so changing source doesn't affect a running instance until it's
  rebuilt and reopened.
- ✅ **Sidecar**: the desktop app embeds and starts its own server (a fixed port,
  with the database in the app's data directory) — a single compiled binary with
  the `bun:sqlite` driver and embedded migrations. A watchdog shuts the server
  down if the app dies, even on SIGKILL, and a client-only mode is available.
  Login auto-detects a fresh instance and offers to create the administrator.
- ✅ **Disk quota**: a configurable ceiling on how much of the machine Pocketme
  uses; above it the server refuses `POST/PUT/PATCH` (507) while `GET` and
  `DELETE` stay free, so it never locks the owner out of their own data. The
  dashboard and settings share one measurement.
- ✅ **Native notifications**: a chat message arriving while the window is
  unfocused raises an OS notification.
  Next: distribution bundles once there's a release.

### Phase 4 — Local AI (roadmap V1)
- `/ai/chat` through Ollama; embeddings plus a vector index for RAG with
  permission filtering; summaries. An earlier agent-studio implementation was
  built and abandoned, and was removed from the code.

### Phase 5 — Cloud and sync (V1/V2)
- A change log feeding a sync queue; encrypted backups; licensing with a grace
  period.

## Acceptance criteria for the current iteration
1. `npm test` green: auth, RBAC, auditing, the transactional sale to stock, and
   gating by edition.
2. The server starts with `npm run dev`, and the full flow is demonstrable
   through the API: register an admin → create a product → record a sale → stock
   drops → the audit log records it all.
3. OpenAPI browsable at `/docs`.
4. The `personal` edition refuses business modules; the `business` edition
   activates them.

## Notes
This document is part of the Pocketme master documentation.
