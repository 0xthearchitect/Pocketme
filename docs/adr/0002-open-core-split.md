# ADR-0002 — Open-core split across two repositories

- **Status:** Accepted
- **Date:** 2026-07-15
- **Context:** Pocketme follows an **open-core** model
  ([15 — Business Model](../15_Business_Model.md),
  [21 — Editions](../21_Editions.md)): the core (**Pocketme**) is open-source and
  free, while business management (**Pocketwork**: products, stock, customers,
  sales and invoicing) is paid. Until now all the code lived in one monorepo
  with the modules mixed together, which would ship proprietary code alongside
  the open-source one. They have to be physically separated.

## Decision

Two repositories:
- **`pocketme`** (this repo) — **public, open-source**: the platform (auth,
  RBAC, audit, DB, events, WebSocket) plus the Personal modules and the desktop
  client (Tauri). `apps/web` is the source of the UI that Tauri embeds; it is
  served over HTTP only when the owner opts in (Settings → Browser access). This
  is the Personal edition, and it stands on its own.
- **`pocketwork`** — **private, proprietary**: an overlay that pulls `pocketme`
  in as a **git submodule** and adds the business modules.

### Mechanism (dependency injection plus an overlay)
The core exposes extension points and the overlay injects into them, without the
core knowing any proprietary code:
- **Server**: `buildApp(config, { extraModules, extraMigrations })` in
  `apps/server/src/app.ts`. The core registers its own modules; the overlay
  passes the business ones and their migration.
- **Web**: the registry in `apps/web/src/registry.ts`. The core registers the
  personal modules in `modules-personal.tsx`, the overlay the business ones in
  `modules-business.tsx`.
- **Physical overlay**: the core's `.gitignore` excludes the business file
  paths; the overlay's build copies them into the core's tree, invisible to the
  core's git, and composes the Business edition through its own entrypoints.
- **Permissions**: the core's role seed grants personal permissions only; the
  business ones are granted by the overlay's own migration.

## Alternatives considered
- **A monorepo with a marked `ee/` folder** (the GitLab style): one repository,
  with proprietary code present but licensed separately. Rejected — the owner
  wanted the proprietary code out of the public repository.
- **npm packages** (`@pocketme/core` plus `@pocketme/business`): a boundary drawn
  by imports, but still one repository. Less legal separation than two repos.

## Consequences
- The public repository never contains business code.
- Work on Personal happens entirely in this repository.
- The overlay pins the core at a commit through the submodule, so moving the
  core forward means updating that pointer.
- A fresh clone of the overlay runs `npm install` in the submodule for the
  workspace dependencies, and the compiled business sidecar would use embedded
  migrations rather than the folder.
- The core is licensed under [MIT](../../LICENSE); the overlay is explicitly
  proprietary (see its own `LICENSE`).
