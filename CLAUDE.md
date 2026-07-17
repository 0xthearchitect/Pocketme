# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Pocketme — the **open-source core** of a larger "Pocketme / Pocketwork" open-core product. This repo is the **Personal edition**: platform (auth, RBAC, audit, events, WebSocket) + Chat/Tasks/Wiki modules + a **desktop app** (Tauri). A private repo `pocketwork` overlays paid Business modules (POS, stock, invoicing) on top of this repo via a submodule — it is never present here, and this repo must never import or reference business code (see ADR-0002).

**Desktop-only, on purpose.** There is no browser-facing client. `apps/web` is React/Vite source that compiles into the Tauri webview's UI — it is never served over HTTP to a normal browser. If you see references to a "browser shell" or `BrowserShell` in old docs, that mode was removed; don't reintroduce it without being asked.

## Commands

```bash
npm install                        # install everything (npm workspaces)
npm run dev                        # server only, tsx watch, http://127.0.0.1:8080
npm test                           # full server test suite (alias for -w @pocketme/server)
npm run typecheck -w @pocketme/server
npm run build -w @pocketme/web     # typecheck + vite build → apps/web/dist

npm run build:desktop              # web build → sidecar (bun --compile) → tauri build (release)
npm run dev:desktop                # tauri dev (hot reload, needs a Rust toolchain)
```

Single test file (no vitest.config exists; the default glob just needs a matching path):
```bash
npx vitest run test/chat.test.ts   # from repo root, or `cd apps/server && npx vitest run test/chat.test.ts`
```

There is no linter configured. `apps/server/tsconfig.json` runs with `strict` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` — array/object index access needs a real narrow, not a cast.

## Rebuilding the desktop app after a change — do this every time

A running `apps/desktop/src-tauri/target/release/pocketme-desktop` is a **frozen snapshot**: `tauri build` bakes both the compiled server sidecar (`bun --compile`) and the built `apps/web/dist` into the binary at build time. Editing source files, even running `npm run build -w @pocketme/web` on its own, does **nothing** to an already-running instance.

Whenever you change `apps/server/src/**`, `apps/web/src/**`, or anything under `apps/desktop/src-tauri/**` (Rust, `Cargo.toml`, `capabilities/*.json`, `tauri.conf.json`):

```bash
pkill -f "target/release/pocketme-desktop|target/release/pocketme-server"   # stop the old instance(s) — check both, killing one can leave the other
npm run build:desktop
apps/desktop/src-tauri/target/release/pocketme-desktop &                     # relaunch
```

If you added/changed a Rust dependency (`Cargo.toml`) or a capability permission (`capabilities/default.json`), `build:desktop` recompiles Rust too (~20s incremental, longer the first time a new crate is fetched) — that's expected, not a hang.

If you only changed a server migration or route, you still need the full `build:desktop` — the sidecar binary embeds migrations via a generated file (see below), it doesn't read `migrations/*.sql` off disk.

Prefer verifying end-to-end against a real running server (curl, or the `/verify` skill) over trusting `vitest` alone for anything that can't be exercised by `fastify.inject()` — window resizing, native OS notifications, the compiled sidecar binary, and the release-build embedding above are all invisible to the test suite.

## Architecture

### Three apps, one core

- **`apps/server`** — Fastify 5 + SQLite (`better-sqlite3` in Node, `bun:sqlite` in the compiled sidecar — `better-sqlite3` doesn't work under `bun --compile`). `buildApp(config, { db?, extraModules?, extraMigrations? })` in `src/app.ts` is the single entry point, used by both `main.ts` and every test. The `extraModules`/`extraMigrations` params are the overlay's only way in — the Business modules get injected there without this repo ever importing them.
- **`apps/web`** — the UI source. Built once as a static bundle and either (a) loaded via `devUrl: http://localhost:5173` during `tauri dev`, or (b) embedded into the release binary by `tauri build` (`frontendDist: ../../web/dist`). Never fetched over the network by the compiled app.
- **`apps/desktop`** — Tauri v2 shell. `src-tauri/src/lib.rs` spawns the compiled server as a sidecar child process on a fixed port (8722), in the app's own data dir, and manages a tray icon + a frameless "pocket" window that hides instead of closing.

### RBAC: the roles table is the source of truth, not an enum

`apps/server/src/core/auth.ts` has **no hardcoded role list**. `listRoles(db)` / `roleExists(db, name)` query the `roles` table directly, and `POST /users` / `PATCH /users/:id` validate against it. The core seeds exactly `admin`, `moderator`, `member` (`migrations/0001_core.sql` + `0007_roles_personal.sql`). **Never add a business-flavored role (`cashier`, `manager`, `stock-manager`, …) to a core migration** — those belong in the overlay's own migration, which must create the role before granting it permissions (the overlay was previously seeding permissions for roles the core never created — don't repeat that).

Frontend mirrors this: `GET /roles` is the only source for the role list (`UsersView.tsx`), not a local constant.

### Permission naming: `:read` / `:write` / `:manage`

Where a module distinguishes "use it" from "administer it," the convention is a third permission tier, not an ad-hoc ownership check. Chat is the reference: `chat:read` (see), `chat:write` (send/edit *your own* messages), `chat:manage` (create/rename/delete channels, moderate *other people's* messages). `admin`'s `'*'` satisfies every check (`hasPermission`/`can()` both special-case it). When adding a new destructive or structural action to an existing module, check whether it needs `:manage` rather than reusing `:write` — a member being able to delete a channel because they can post messages in it was a real bug here.

### Migrations

Plain `.sql` files in `apps/server/migrations/`, applied in filename order, tracked in `schema_migrations`. After adding or editing one, run `npm run embed-migrations -w @pocketme/server` (or just `build:desktop`, which does it as a step) to regenerate `src/core/migrations-embedded.ts` — the compiled sidecar binary has no filesystem access to the `migrations/` folder and falls back to this generated file.

### Realtime + presence

`core/events.ts` is an `EventEmitter`-backed bus; every event carries `{ type, permission, data }` and `core/routes/ws.ts` filters delivery per-connection by the requesting user's RBAC permissions. `core/presence.ts` tracks online users by WebSocket connection count (not by session) and publishes `presence.changed`. The web client's equivalents are `src/ws.ts` (`Realtime`, auto-reconnect with backoff) and `src/usePresence.ts` (hook, GET `/presence` + live updates) — reuse `usePresence()` rather than re-deriving online state from a REST payload.

### Storage quota

`core/storage.ts` decorates the app with a `storage` tracker and a global `preHandler` hook: once usage crosses the configured limit (`settings` key/value table, `storage.limit_bytes`), `POST/PUT/PATCH` return `507` — except `/auth/*` and `/storage/*`, so a locked-out admin can still log in and raise the limit. `GET` and `DELETE` are never blocked, on purpose (you need to be able to read and free space while over quota).

### Frontend module registry

`apps/web/src/registry.ts` (`registerModule`/`getModules`) decouples the shell from module views. `modules-personal.tsx` registers the core modules (`dashboard`, `chat`, `tasks`, `wiki`, `users`) with `order < 100`; a business overlay would register its own in `modules-business.tsx` with `order >= 100` (not present in this OSS repo). A `NavEntry`'s `render(focusId)` signature has **no** `me`/session prop — views that need the current user fetch `GET /auth/me` themselves (see `ChatView.tsx`, `UsersView.tsx`), don't thread it through the registry contract, since an overlay may depend on that exact shape.

### The desktop widget window is resized imperatively, not laid out around

`PocketShell.tsx` is a frameless window that *is* the sidebar, and grows to the right when a module pane or a "shell pane" (search/profile/settings) opens. It does this by calling `getWindowSize()`/`setWindowSize()` (`src/desktop/tauri.ts`, no-ops outside Tauri) directly — the content area (`.desk-pane`) is plain `flex: 1` with no width state of its own, so it reflows the instant the OS window resizes. Any view that needs extra width for a sub-panel should follow the same pattern (see `ChatView.tsx`'s channel-info drawer, which grows/shrinks the real window by a fixed delta on open/close) rather than overlaying content on top of itself — that was tried once for the chat info panel and had to be reverted, twice.

### Open-core boundary (`.gitignore`)

The exact files an overlay injects are enumerated in `.gitignore` (`apps/server/src/modules/{products,customers,sales}.ts`, `apps/server/migrations/0003_business.sql`, `apps/web/src/views/{ProductsView,CustomersView,PosView}.tsx`, `apps/web/src/modules-business.tsx`, `apps/web/src/main-business.tsx`, etc.) so a local Business build never accidentally gets committed to this public repo.

## Testing conventions

`apps/server/test/helpers.ts`: `makeApp(edition?, dbPath?)` builds an app (defaults to edition `'personal'`, DB `:memory:`); pass a real file path when a test needs to measure actual disk usage (see `storage.test.ts`, `system.test.ts`'s quota-aware test). `bootstrapAdmin(app)` registers+logs in the first user (becomes `admin`). `createUserAs(app, adminToken, username, role)` creates+logs in a user with a given role. `auth(token)` returns the header object. Tests use `app.inject()`, never a real listening server.
