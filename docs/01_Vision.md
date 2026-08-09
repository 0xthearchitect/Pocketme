# Vision

## Overview
**Pocketme** is a hybrid operating platform — a "business operating system" —
bringing business management (POS, stock, invoicing) and work management (chat,
projects, wiki) together in one modular, *offline-first* product with local AI.
It targets small and medium companies that want to replace a scattered set of
SaaS tools with an integrated solution running on their own infrastructure.

## Problem
Small companies depend on multiple disconnected tools: a POS, a light ERP, a
CRM, productivity tools, cloud AI. That produces data silos, high recurring
costs, dependence on an internet connection, and sensitive data exposed to third
parties.

## Value proposition
- One platform instead of ten subscriptions.
- Works without internet (*Offline First* / *Local First*).
- AI that runs locally, without sharing data with anyone.
- Modular: each customer enables only what they need.
- Extensible through a **Marketplace** of modules.
- **Open-core**: a free, open-source personal core; the business side is paid.

## Two editions
Pocketme serves two audiences from the same base (see
[21 — Editions](21_Editions.md)):
- **Pocketme** — **open-source and free**. Self-hosting, messaging,
  [local AI](10_AI.md) and personal automations (notes, sending messages,
  reminders).
- **Pocketwork** — **paid**. Adds the commercial management suite
  ([Business Server](03_Business_Server.md): POS, stock, invoicing and so on).

## Functional requirements
- Full business management through the [Business Server](03_Business_Server.md).
- Work management and collaboration through the
  [Workspace Server](04_Workspace_Server.md).
- Optional synchronisation with [Cloud](05_Cloud.md).
- A local [AI](10_AI.md) assistant for chat, search and automation.

## Non-functional requirements
- Full operation without an internet connection.
- Start-up and configuration on a single local server.
- Scales from one user to dozens per instance.
- Privacy and data sovereignty by default.

## Use cases
- A retail shop needing POS, stock and invoicing offline.
- A services team needing projects, tickets and a wiki.
- A company wanting AI over its own data without exposing it.

## Audience
- **Personal (open-source)**: individuals and communities wanting self-hosted
  communication and automation with local AI.
- **Business (paid)**: small and medium companies, initially in retail, services
  and offices.

## Flows
See [18 — Flows](18_Flows.md) for the end-to-end flows.

## Permissions
N/A (a strategy document). The model lives in [14 — Security](14_Security.md).

## Related APIs
Every capability is exposed through the [API](08_API.md) (*API First*).

## Data model
N/A. See [09 — Database](09_Database.md).

## Interface
Experience principles in [17 — UI/UX](17_UI_UX.md).

## Security
Privacy and local AI are pillars of the vision. See
[14 — Security](14_Security.md).

## Roadmap
MVP → V1 → V2 → V3 Enterprise. Detail in [16 — Roadmap](16_Roadmap.md).

## Future improvements
- Federation between instances across multiple branches.
- A marketplace with third-party modules.

## Notes
This document is part of the Pocketme master documentation.
