# Documentation — Pocketme

Functional and technical specification for **Pocketme**: a business operating
system for small and medium companies — hybrid, *offline-first*, modular, with
local AI.

## Cross-cutting principles
- **Offline First** — works without a connection; syncs when it can.
- **Local First** — data lives on the customer's own infrastructure first.
- **API First** — every feature is exposed through an API before a UI.
- **Modular** — components that plug in and can be replaced.
- **Security** — encryption, RBAC and auditing by default.
- **Local AI** — Ollama plus RAG, without sending data to third parties.
- **Open-core** — the personal core is open-source and free; the business side
  is paid.

## Editions
- **Pocketme** — open-source and free: self-hosting, messaging, local AI and
  personal automations.
- **Pocketwork** — paid: the commercial management suite, Cloud and support.

See [21 — Editions](21_Editions.md).

## Index

### Foundations
- [01 — Vision](01_Vision.md)
- [02 — Architecture](02_Architecture.md)

### Main components
- [03 — Business Server](03_Business_Server.md)
- [04 — Workspace Server](04_Workspace_Server.md)
- [05 — Cloud](05_Cloud.md)

### Clients
- [06 — Mobile](06_Mobile.md)
- [07 — Desktop](07_Desktop.md)

### Technical platform
- [08 — API](08_API.md)
- [09 — Database](09_Database.md)

### Artificial intelligence
- [10 — AI](10_AI.md)
- [11 — RAG](11_RAG.md)
- [12 — Agents](12_Agents.md)

### Ecosystem
- [13 — Marketplace](13_Marketplace.md)
- [14 — Security](14_Security.md)
- [15 — Business Model](15_Business_Model.md)
- [21 — Editions (Personal / Business)](21_Editions.md)

### Planning and delivery
- [16 — Roadmap](16_Roadmap.md)
- [17 — UI/UX](17_UI_UX.md)
- [18 — Flows](18_Flows.md)
- [19 — Technologies](19_Technologies.md)
- [20 — Backlog](20_Backlog.md)
- [22 — Implementation Plan](22_Implementation_Plan.md)

### Setup
- [23 — Installation and Networking](23_Installation.md)

### Architecture decisions (ADR)
- [ADR-0001 — Technology stack](adr/0001-technology-stack.md)
- [ADR-0002 — Open-core split (2 repos)](adr/0002-open-core-split.md)

## Document convention
Every document follows the same skeleton: Overview, Functional requirements,
Non-functional requirements, Use cases, Flows, Permissions, Related APIs, Data
model, Interface, Security, Roadmap and Future improvements. Not every section
applies to every component; those that don't are marked *N/A*.

See also the [diagrams](../diagrams/README.md).
