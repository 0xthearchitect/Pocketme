# Technologies

## Overview
This document records Pocketme's technology choices and their rationale, aligned
with the *offline-first*, *local-first*, *API-first*, modular and local-AI
principles. Concrete options are settled by architecture decision records; the
categories and criteria are below.

## Categories
- **Servers (Business/Workspace)** — a single runtime, installable locally.
- **[API](08_API.md)** — REST/JSON plus realtime (WebSocket); gRPC optional.
- **[Database](09_Database.md)** — an embeddable relational store, a vector index
  and files.
- **[AI](10_AI.md)** — Ollama for local models; [RAG](11_RAG.md) over the vector
  index.
- **Clients** — a cross-platform [Desktop](07_Desktop.md) client (current,
  Tauri); [Mobile](06_Mobile.md) and Web are on the roadmap.
- **Synchronisation** — eventual replication with conflict resolution.
- **[Security](14_Security.md)** — TLS, encryption at rest, RBAC, auditing.

## Selection criteria
- Works offline and on a single server.
- Low operating cost for a small company.
- Easy to package and update.
- A mature, extensible (modular) ecosystem.

## Functional requirements
- Packaged as a single installer.
- Support for automatic updates.

## Non-functional requirements
- Portability across Windows, macOS and Linux (both desktop and server).
- Resource usage suited to a small company's hardware.

## Use cases / Flows
Supports every flow in [18 — Flows](18_Flows.md).

## Permissions / APIs / Data model
See [14 — Security](14_Security.md), [08 — API](08_API.md) and
[09 — Database](09_Database.md).

## Interface
A shared design system. See [17 — UI/UX](17_UI_UX.md).

## Security
A technology chain with encryption and secure updates. See
[14 — Security](14_Security.md).

## Roadmap
Stack decisions are revisited at each stage. See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- Containers and orchestration for Enterprise.
- A formal record of architecture decisions (ADR).

## Notes
This document is part of the Pocketme master documentation.
