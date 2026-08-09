# Architecture

## Overview
Pocketme follows a modular, layered, *offline-first* and *API-first*
architecture. At the centre is the [API](08_API.md), served by two large
domains — the [Business Server](03_Business_Server.md) and the
[Workspace Server](04_Workspace_Server.md) — which share a
[database](09_Database.md), a local [AI](10_AI.md) engine and a
[security](14_Security.md) layer. Today the only client is the
[Desktop](07_Desktop.md) one (Tauri); [Mobile](06_Mobile.md) and a web client
are on the roadmap (see [16 — Roadmap](16_Roadmap.md)), and all would consume
the same API. The [Cloud](05_Cloud.md) is optional and serves only
synchronisation, backup and licensing.

## Layers
1. **Clients** — Desktop (current); Mobile and Web (roadmap).
2. **API** — a single contract (*API First*), authentication and RBAC.
3. **Domain services** — Business Server, Workspace Server.
4. **AI** — Ollama plus [RAG](11_RAG.md) and [Agents](12_Agents.md).
5. **Data** — a relational database, a vector index and files.
6. **Cloud (optional)** — sync, backup, marketplace, licensing.

## Principles
- **Offline First / Local First** — the local server is the source of truth.
- **API First** — nothing in the UI without a matching endpoint.
- **Modular** — every module can be enabled, disabled and replaced.
- **Eventual synchronisation** — with deterministic conflict resolution.

## Functional requirements
- Packaged as an installable local server.
- Client-server communication over a REST/gRPC API plus realtime.
- Optional two-way synchronisation with the Cloud.

## Non-functional requirements
- Works without internet.
- Low coupling between modules.
- Observability (logs, metrics, audit).

## Use cases
- A single-node installation in a shop.
- Several clients connected to one local Business Server.
- Periodic synchronisation with the Cloud outside working hours.

## Flows
See [18 — Flows](18_Flows.md).

## Permissions
RBAC centralised in the API. See [14 — Security](14_Security.md).

## Related APIs
The full contract is in [08 — API](08_API.md).

## Data model
See [09 — Database](09_Database.md).

## Interface
Client-independent; see [17 — UI/UX](17_UI_UX.md).

## Security
Encryption at rest and in transit, RBAC and auditing. See
[14 — Security](14_Security.md).

## Roadmap
Single-node in the MVP; multi-node and federation in Enterprise. See
[16 — Roadmap](16_Roadmap.md).

## Future improvements
- An event bus between modules.
- Container deployment and orchestration for Enterprise.

## Notes
This document is part of the Pocketme master documentation.
