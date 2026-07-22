# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Pocketme — the **open-source core** of a larger "Pocketme / Pocketwork" open-core product. This repo is the **Personal edition**: platform (auth, RBAC, audit, events, WebSocket) + Chat/Files modules + a **desktop app** (Tauri). A private repo `pocketwork` overlays paid Business modules (POS, stock, invoicing) on top of this repo via a submodule — it is never present here, and this repo must never import or reference business code (see ADR-0002).

Tasks and Wiki were removed by design (2026-07-17): the modules, views, registry entries, search-palette entries, CSS, and their `tasks:*`/`wiki:*` permissions are gone entirely, and migration `0009_remove_tasks_wiki.sql` drops the `tasks`/`wiki_pages` tables on upgrade (forward-only — it doesn't edit `0002_workspace.sql`, which still *creates* those tables for the migration history to replay correctly on a fresh DB). Don't resurrect them from old docs or muscle memory.

**Desktop-only, on purpose.** There is no browser-facing client. `apps/web` is React/Vite source that compiles into the Tauri webview's UI — it is never served over HTTP to a normal browser. If you see references to a "browser shell" or `BrowserShell` in old docs, that mode was removed; don't reintroduce it without being asked.

## Git conventions

**Never mention Claude, Anthropic, or any AI assistant in a commit or push.** Commit messages must not contain a `Co-Authored-By: Claude …` (or any AI/Anthropic) trailer, a `🤖 Generated with …` line, or any other reference attributing the work to an AI. This overrides any default "add a Co-Authored-By" behavior — do not add one, ever, on this repo. The same applies to branch names, tags, and PR titles/descriptions: keep them free of AI/assistant references. Author and committer are always the human user.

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

## Docker for dev/tests (host Node version workarounds)

`better-sqlite3` (used by `apps/server` under Node — the compiled desktop sidecar uses `bun:sqlite` instead, see below) ships prebuilt native bindings per Node ABI version. A host on a very recent Node (24.x at time of writing) can have no prebuild available and fail to `npm install`/compile. `Dockerfile.dev` + `docker-compose.yml` at the repo root pin `node:20-bookworm-slim` (matches this repo's proven-working version and its `"engines": ">=20"`) so `npm run dev`/`npm test` work regardless of the host's installed Node version or OS:

```bash
docker compose up server                          # dev server, hot reload via tsx watch, http://127.0.0.1:8080
docker compose run --rm server npm test            # full server test suite
docker compose down                                 # stop + remove the container
```

This is a **dev/test convenience only** — it does not touch the desktop app (Tauri can't meaningfully run inside this container) and isn't a deployment target; production is still the compiled Tauri binary described below. `node_modules` live in named volumes per workspace, not bind-mounted from the host, so native bindings built for the container's Linux/glibc are never overwritten by whatever the host produced. `POCKETME_HOST=0.0.0.0` is set in `docker-compose.yml` because the server defaults to binding `127.0.0.1` (`apps/server/src/core/config.ts`), which inside a container is unreachable from the host even with the port published.

**Docker Compose's "bake" build path can spuriously fail `COPY <file> <file> ...` on Windows** ("not found" for a file that exists in the build context). `Dockerfile.dev` copies the whole repo (`COPY . .`) before `npm ci` rather than copying manifests individually first for layer-cache — a deliberate trade against a real bug hit on Windows, not an oversight; don't "optimize" it back to selective `COPY`s without checking that still works cross-platform.

### The Tauri desktop app never runs inside this Docker container

It's a headless Linux server image — Tauri needs a real OS window, which doesn't exist in a container (and Docker Desktop on Windows runs Linux containers via WSL2 regardless, so a Windows GUI binary couldn't run in it even if it wanted to). `npm run dev:desktop` / `npm run build:desktop` must run **natively on the host**, outside Docker, with a real Rust toolchain installed.

### Building the desktop app on Windows (or any non-Linux host)

`apps/server/scripts/build-sidecar.mjs` (invoked by `build:sidecar`) determines the sidecar's output filename from `rustc -vV`'s `host:` line, not a hardcoded OS — Tauri's `externalBin` sidecar resolution requires the binary to be named `pocketme-server-<exact-rust-target-triple>[.exe]`, and using the same triple Rust itself reports keeps it correct on whatever host builds it (Linux/Windows/macOS) without OS branching in `package.json`. The Rust-triple → Bun cross-compile-target mapping lives in `BUN_TARGET_BY_RUST_TRIPLE` in that script; a target triple missing from the map throws with a clear message telling you to add it, rather than silently producing a wrongly-named binary Tauri won't find.

To get the desktop app running on Windows, on top of the above you need, natively on Windows (none of this happens in Docker):
- Rust via `rustup` + the MSVC "Desktop development with C++" workload (Tauri's hard Windows prerequisite — Cargo needs `link.exe`/the Windows SDK to produce a `.exe` at all, independent of anything below).
- Bun on `PATH` (for `build:sidecar`).
- **Node 20.x, not whatever recent version is already on the machine.** The Node-version/`better-sqlite3` problem the Docker setup above works around for `apps/server` dev is *not* avoided just because you're here for the desktop app: `npm install` at the repo root is a single npm-workspaces install that builds every workspace's deps in one pass, `apps/server`'s `better-sqlite3` included, before `tauri dev` (in `apps/desktop`) can even be resolved. On Node 24 this fails installing `better-sqlite3` (`prebuild-install warn install No prebuilt binaries found`) and falls through to compiling it via `node-gyp`, which then needs the same MSVC C++ toolset as Rust to succeed — confirmed on a real Windows machine, `node-gyp` failing to detect an already-installed "Desktop development with C++" workload (`find VS ... missing any VC++ toolset`) even after installing it, an unresolved node-gyp/VS-detection issue on that box. Installing Node 20 via [nvm-windows](https://github.com/coreybutler/nvm-windows) (`nvm install 20 && nvm use 20`) sidesteps it entirely — Node 20 has a `better-sqlite3` prebuild for `win32-x64`, so `node-gyp` is never invoked for it. If `npm install` was already attempted and failed on Node 24, delete `node_modules` before retrying under Node 20 — a failed install can leave a partial `node_modules` (missing workspace bin shims like `node_modules/.bin/tauri.cmd`, which is what "'tauri' is not recognized" actually means — it's collateral damage from the aborted install, not a Tauri-specific problem).
- Since `tauri.conf.json` has no `beforeDevCommand`, `tauri dev` does **not** start the Vite dev server for you — run `npm run dev -w @pocketme/web` (port 5173) in a separate terminal first, or `tauri dev` will show a blank/failed-to-load window.

`tauri.conf.json`'s `bundle.targets` is `"all"` (not a hardcoded `["deb", "rpm"]`) so `tauri build` picks the installer format(s) appropriate to whatever OS actually runs the build (nsis/msi on Windows, deb/rpm on Linux, dmg/app on macOS) instead of only ever producing Linux packages.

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

### `better-sqlite3` vs `bun:sqlite`: `.get()` with no match returns `undefined` in one, `null` in the other

A query with no matching row — `db.prepare(sql).get(...)` — returns `undefined` under `better-sqlite3` (Node, what every test runs against) but `null` under `bun:sqlite` (the compiled sidecar binary). Code written as `result !== undefined` to mean "a row was found" is **always true** under `bun:sqlite`, since `null !== undefined`. This is silent and untested by `vitest` (Node-only) — it only shows up against the real compiled binary. Confirmed root cause of a real bug: `files.ts`'s `nameTaken`/`parentExists` made every create/rename/restore in the Files module report a false "already exists" 409 in the actual desktop app, and the identical pattern in `core/auth.ts`'s `roleExists` meant role-name validation silently accepted anything. Always write `result != null` (loose, catches both) when checking whether a `.get()` found a row — never `!== undefined` alone. `if (!row)` / `row ? … : …` / `row?.field` are unaffected (both `null` and `undefined` are falsy), so this only bites explicit `undefined` comparisons.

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

### Files: the storage center

`apps/server/src/modules/files.ts` (migration `0008_files.sql`) is where real, user-visible files live on disk (`apps/server/data/files/<uuid>`, named metadata in the `files` table). It is the one place in the core that owns "a byte a user can see, download, or manage" as a first-class concept.

Anything that starts writing arbitrary user-facing bytes to disk elsewhere — a future avatar-as-real-file change, exports, attachments on another module, anything under a "Media"/"Photos"/"Projects" umbrella — should check first whether it belongs as a folder/row inside Files rather than inventing its own storage location. `core/storage.ts`'s quota tracker already walks the entire data directory recursively (`dataSize()` in `core/system.ts`), so anything written outside `data/files/` is invisible to the Files app's own "used/limit/file count" accounting even though it still counts against the quota — a second, uncoordinated place users have to think about their disk.

**Upload: streaming to disk, no fixed size cap (only disk quota limits).** `POST /files/upload` (and `/files/services/:id/upload`) stream the multipart body straight to disk via `@fastify/multipart` + `part.file.pipe(createWriteStream)` — the file is never held whole in memory, so there's no per-file RAM ceiling and thus no fixed byte cap; only the global disk quota (`core/storage.ts`, 507) and the optional per-user `files.max_file_bytes`/`files.quota_bytes` (Security section) limit a upload. **Enforced during the stream:** `req.file({ limits: { fileSize: cap } })` where `cap = min(max_file_bytes ?? ∞, quota − used)`; on overflow busboy truncates (`throwFileSizeLimit: false`) and sets `part.file.truncated`, so the handler unlinks the partial and returns 413 (per-file cap) or 507 (quota) by which bound was binding. **`fileSize` must always be passed explicitly** — omitting it makes `@fastify/multipart` fall back to Fastify's global `bodyLimit` (1 MB) and silently truncate everything larger (confirmed footgun); the code passes `Infinity` when unlimited. The frontend appends `parent_id`/`path` *before* `file` (FilesView.tsx) so the field is parsed before the stream is consumed — keep that order.

*History:* this used to buffer the whole file (`parseAs:'buffer'` + `Request.formData()`) with a 512 MB cap, because `@fastify/multipart`/busboy streaming once froze the compiled `bun --compile` sidecar (100% CPU, `kill -9`) — a Bun `node:http`-compat body-reading bug. That bug is **gone as of Bun 1.3.14**, so streaming (the correct approach) came back. Re-verified 2026-07-22 on the real compiled sidecar (built via `build-sidecar.mjs`, driven with curl): 1 GB upload → 201 in ~1.9 s with RSS bounded to ~270 MB (not 1 GB → genuinely streaming, not buffering); per-file-cap → clean 413 with the partial unlinked; server responsive throughout; 107/107 Node tests + typecheck green. Not driven through the Tauri GUI wrapper (needs a window), but it only *spawns* this exact binary. **Watch out (not yet handled):** with no upload cap, a single file can now exceed 4 GiB, and `core/zip.ts` (folder-download zips) has no Zip64 — a folder containing a >4 GiB file, or whose total tops 4 GiB, won't zip correctly.

**Folder sizes are computed, not stored.** A folder row's `size` isn't a column — `withFolderSizes()`/`folderSizes()` in `files.ts` compute it per-listing with a recursive CTE (`WITH RECURSIVE`) that walks the whole subtree under each folder and sums file sizes, so a folder's size includes nested subfolders' contents, not just direct children. Every listing endpoint that can return folders (`GET /files`, `?view=favorites`/`trash`, `/files/search`) runs rows through this before responding. An empty folder gets `size: 0`, which `FilesView.tsx` renders as `—` (`item.kind === 'file' || item.size > 0` gates the `formatBytes()` call, both in the table and the properties panel).

**Row action menus close on outside click.** `FilesView.tsx`'s per-row `⋮` menu (`menuFor` state) closes via a `document`-level `pointerdown` listener added only while a menu is open, checking `event.target.closest('.files-menu, .files-row-actions')` to distinguish "click landed on the menu or its trigger" from "click landed anywhere else." It's scoped to a `useEffect` keyed on `menuFor` so the listener only exists while there's something to close, and the trigger button's own `.files-row-actions` gets excluded so re-clicking it (or clicking a *different* row's trigger while one menu is open) doesn't fight with the toggle logic already in the button's `onClick`. Copy this pattern for any future dropdown/context menu — there isn't a shared component for it yet, each menu currently owns its own open/close state.

**OS notifications on upload/download.** `POST /files/upload` publishes `files.file.created` with an `owner_id` field (added specifically so the frontend can skip notifying the uploader about their own upload); `GET /files/:id/download` publishes `files.file.downloaded` (`{ id, name, owner_id, downloaded_by, downloaded_by_name }`) — download had no event at all before this, since streaming a response never needed one until notifications did. See the "OS notifications" section below for how the frontend turns these into native popups.

### Services: the app center

`apps/server/src/modules/services.ts` (migrations `0012`–`0014`) is a store of installable self-hosted apps that run as **real Docker containers** — `SERVICE_CATALOG` (in code, not the DB — the DB `services` table only holds installed *instances*) ships Forgejo, Jellyfin, Terraria. Docker is only live when `POCKETME_DOCKER=on` **and** the daemon answers (`useDocker`); otherwise the module runs a **modeled control plane** (status in the DB, no container) — that's what tests and plain `npm run dev` exercise. `provision()` does `removeContainer` (container only, never the volume) + `pullImage` + `runContainer`, reused by install/update/repair; the named volume (`pocketme_<slug>_data`) survives, so data is kept. `docker.ts` is the CLI driver; `service-proxy.ts` is the auth'd reverse proxy.

**Web apps vs game/TCP apps — the `network` field.** Most catalog apps are **web apps** (`network: 'web'`, the default): loopback-bound container reached only through the authenticated reverse-proxy at `/services/:id/app/*` (HTTP, and WS upgrades since the Jellyfin socket) — the "Open" button. `service-proxy.ts` speaks `http://`/`ws://` only; it cannot carry a raw-TCP protocol. **Terraria is the first `network: 'game'` service** — a raw-TCP game server (port 7777), *not* HTTP. A game service therefore: (a) ships `integrations: ['dashboard', 'public-access']` with **no `reverse-proxy`** (the proxy is useless for it); `public-access` (bind `0.0.0.0` instead of loopback) is what actually exposes the port on the LAN and is **required** for anyone to connect. (b) In the UI (`ServicesView.tsx`), when `svc.network === 'game'` the HTTP "Open" buttons are suppressed and a **Connection address** card shows a copyable `host:port` (`serviceConnectAddress()` in `api.ts` — same host-resolution as `serviceDirectUrl` but scheme-stripped) for the player to paste into the game (Terraria → Multiplayer → Join via IP); the Reverse-Proxy toggle is hidden. The host port comes from `findFreePort(docker.port)` at install — it lands on 7777 when free, else drifts up, and the UI shows whatever it got. If you add another non-HTTP service (another game, a database server), reuse `network: 'game'` and this same host:port presentation rather than trying to route it through the proxy.

**Per-app config seeding into the volume.** Some apps can't be configured by env var and need a file seeded into their Docker named volume *before* first boot — done with `runInVolume()` (a throwaway alpine with the volume mounted), gated on `row.slug` inside `provision()`. Two cases today: `seedJellyfinBaseUrl()` (writes `network.xml` `<BaseUrl>` so Jellyfin works under the proxy sub-path — best-effort, a failure only breaks the sub-path) and `seedTerrariaConfig()` (writes a complete `serverconfig.txt` into `/config` — the `ryshe/terraria` image's `bootstrap.sh` always runs `TerrariaServer -config /config/serverconfig.txt`, and without a complete config the server drops into an interactive stdin prompt and never serves; config **and** world both live in that one `/config` volume via `worldpath`/`world`). Unlike Jellyfin's, Terraria's seed is load-bearing — a failure is allowed to reject and mark the instance `error`. Both seeds are idempotent (write only if absent) so manual edits and the created world survive re-provisions.

**Terraria config is fixed defaults for now — TODO make it configurable.** `seedTerrariaConfig()` bakes a medium world, normal difficulty, 8 players, no password. The install wizard (`InstallWizard` in `ServicesView.tsx`) is deliberately **generic** — name + integration checkboxes, no per-app fields. Making Terraria's world size / difficulty / max-players / password user-settable means extending the wizard with per-app custom fields (a real architecture change) and threading them into the seeded `serverconfig.txt`. Tracked in `docs/16_Roadmap.md`. Don't confuse "add a field to the catalog entry" (easy) with "let the user set it at install time" (needs wizard plumbing).

### Frontend module registry

`apps/web/src/registry.ts` (`registerModule`/`getModules`) decouples the shell from module views. `modules-personal.tsx` registers the core modules (`dashboard`, `chat`, `files`, `users`) with `order < 100`; a business overlay would register its own in `modules-business.tsx` with `order >= 100` (not present in this OSS repo). A `NavEntry`'s `render(focusId)` signature has **no** `me`/session prop — views that need the current user fetch `GET /auth/me` themselves (see `ChatView.tsx`, `UsersView.tsx`), don't thread it through the registry contract, since an overlay may depend on that exact shape.

### The desktop widget window is resized imperatively, not laid out around

`PocketShell.tsx` is a frameless window that *is* the sidebar, and grows to the right when a module pane or a "shell pane" (search/profile/settings) opens. It does this by calling `getWindowSize()`/`setWindowSize()` (`src/desktop/tauri.ts`, no-ops outside Tauri) directly — the content area (`.desk-pane`) is plain `flex: 1` with no width state of its own, so it reflows the instant the OS window resizes. Any view that needs extra width for a sub-panel should follow the same pattern (see `ChatView.tsx`'s channel-info drawer and `FilesView.tsx`'s properties panel, which grow/shrink the real window by a fixed delta on open/close — `INFO_PANEL_DELTA`/`PROPS_PANEL_DELTA`) rather than overlaying content on top of itself — that was tried once for the chat info panel and had to be reverted, twice.

**A sub-panel's transient resize must never get persisted as the module's width.** `PocketShell.tsx`'s `onResize` listens on `window.resize` and writes the current width to `localStorage` (`pocketme_pane_size_<key>`) so each module reopens at the size you last left it. But `getWindowSize()`/`setWindowSize()` calls from a sub-panel (properties, channel-info) fire that same `resize` event — with no way to distinguish "the user dragged the `.desk-grip` handle" from "a view grew the window by itself for a panel that's about to close again." Without a guard, the panel's inflated width gets written as the module's baseline, so the module reopens permanently stretched with a dead empty strip where the panel used to be (this actually happened to Files' properties panel in production). The fix — a `draggingRef` in `PocketShell.tsx`, set `true` only in `onPointerDown` on `.desk-grip`, cleared on `pointerup`/window `blur` — gates persistence to real user drags only. If you add another view that grows the window imperatively, you get this for free; you only need to touch `draggingRef` if you add a *new* way to resize the window (e.g. a keyboard shortcut). There's also a one-time migration, `resetStalePanes()` (guarded by the `pocketme_pane_reset_v1` localStorage key), that wipes any `pocketme_pane_size_*` entries corrupted by this bug before the fix shipped — bump the key (`_v2`, …) if a future bug needs the same one-time wipe.

The login screen has the same failure mode from a different angle: `tauri-plugin-window-state` (`apps/desktop/src-tauri/src/lib.rs`) persists window size/position across app restarts at the OS level, independent of the localStorage logic above. If the app was last closed with a module pane open (window stretched wide), the *next* launch restores that width before any session exists — and the login screen, which has no `PocketShell` to reset it, would render stretched into that leftover space. `App.tsx` fixes this by explicitly calling `setWindowSize({ width: 360, height: 600 })` (matching `tauri.conf.json`'s default) whenever there's no session.

### OS notifications

`apps/web/src/desktop/tauri.ts` wraps `@tauri-apps/plugin-notification` (already a dependency in `Cargo.toml`, already granted in `capabilities/default.json` — nothing to add on the Rust side for a new notification): `requestNotificationPermission()` is called once, unconditionally, right after login in `useAtlasSession.ts` (no-op outside Tauri, and `notify()` itself silently no-ops if permission was never granted — never throws). All actual notification triggering lives in one place: the `realtime.on(...)` subscription inside `useAtlasSession.ts`, which pattern-matches on `event.type` from the WebSocket. Three cases exist today (`chat.message`, `files.file.created`, `files.file.downloaded`) and any new module wanting OS notifications should add a branch there rather than inventing a separate subscription — it's the single place that already has `me`, `focus.view`, and `document.hasFocus()` in scope for gating.

The gating condition differs by *why* the event matters, and isn't copy-paste boilerplate:
- **`chat.message`** — skip if the chat module is the focused view **and** the OS window itself has focus (`document.hasFocus()`), and skip your own messages. Rationale: if you're actively looking at the conversation, a popup is redundant *and* the in-app unread badge already covers "module open but window not focused."
- **`files.file.created`** — same "already looking" gate (`focus.view === 'files' && document.hasFocus()`), skip your own uploads. Rationale: a new upload shows up live in the file list you're looking at, same as chat messages appearing in the thread.
- **`files.file.downloaded`** fires two independent notifications off the same event, gated on different fields of it — not one branch with an either/or condition:
  - to the **owner** (`file.owner_id === me?.id && file.downloaded_by !== me?.id`) — **no** "already looking" gate, same rationale as before: nothing in the Files UI shows a download happened, no download-count column, no visual change to react to, so being on the Files view tells the owner nothing.
  - to the **downloader** (`file.downloaded_by === me?.id`) — a "Download concluído" completion notification, independent of who owns the file. This exists because a folder download is zipped server-side first (`GET /files/:id/download` on a folder id, see `core/zip.ts` + `files.ts`), which can take a moment for a large folder, and there was previously no signal at all that it had finished. The event fires once the zip is built (or, for a plain file, right as streaming starts) — not once the bytes have actually finished crossing the wire to the client, so on a slow connection the notification can arrive slightly before the download visibly completes; that imprecision was accepted rather than plumbing a response-`finish` hook through for it.

Before wiring a new notification, ask "does the UI already show this live to someone looking at the right view?" — if yes, gate like chat/upload; if no, gate like download.

### Open-core boundary (`.gitignore`)

The exact files an overlay injects are enumerated in `.gitignore` (`apps/server/src/modules/{products,customers,sales}.ts`, `apps/server/migrations/0003_business.sql`, `apps/web/src/views/{ProductsView,CustomersView,PosView}.tsx`, `apps/web/src/modules-business.tsx`, `apps/web/src/main-business.tsx`, etc.) so a local Business build never accidentally gets committed to this public repo.

## Testing conventions

`apps/server/test/helpers.ts`: `makeApp(edition?, dbPath?)` builds an app (defaults to edition `'personal'`, DB `:memory:`); pass a real file path when a test needs to measure actual disk usage (see `storage.test.ts`, `system.test.ts`'s quota-aware test). `bootstrapAdmin(app)` registers+logs in the first user (becomes `admin`). `createUserAs(app, adminToken, username, role)` creates+logs in a user with a given role. `auth(token)` returns the header object. Tests use `app.inject()`, never a real listening server.
