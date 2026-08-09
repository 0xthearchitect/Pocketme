# Editions — Personal (open-source) vs Business

## Overview
Pocketme ships in **two editions** over the same modular, *offline-first* base:

- **Pocketme** — **open-source and free**, for personal and community use.
  Centred on self-hosting, communication and automation with local AI.
- **Pocketwork** — the **paid edition**, with the commercial management suite
  ([Business Server](03_Business_Server.md): POS, stock, invoicing and so on).

Both share the same [architecture](02_Architecture.md), [API](08_API.md),
[local AI](10_AI.md) layer and [security](14_Security.md). The paid edition adds
modules; it doesn't replace the core.

## Implementation — two repositories
The separation is **physical**, across two repositories (see
[ADR-0002](adr/0002-open-core-split.md)):
- **`pocketme`** (public, open-source) = **Personal**: the platform, the personal
  modules and the desktop client. Browser access exists as an opt-in setting.
- **`pocketwork`** (private, proprietary) = an overlay that pulls `pocketme` in
  as a submodule and injects the business modules through the core's extension
  points (`buildApp({ extraModules, extraMigrations })` on the server,
  `registerModule` on the web). Proprietary code never enters the public repo.

## Pocketme (open-source)
Free and self-hostable. Focused on communication and personal productivity with
local AI.

### Features
- **Self-hosting** — the user hosts their own instance and owns their data.
- **A community server** — servers, channels, voice and text.
- **Messaging** — direct and group conversations, offline-first, **end-to-end
  encrypted** to resist interception on the local network (see
  [14 — Security](14_Security.md#secure-communication-on-the-local-network-anti-mitm)).
- **Local AI** — models running locally through Ollama, with no cloud.
- **Automations with local AI** for small tasks, such as:
  - Notes (capturing, organising and summarising).
  - Sending messages (drafting and sending automatically).
  - Reminders and small personal flows.

### Shared base used
- The [Workspace Server](04_Workspace_Server.md) (chat, files, services).
- [AI](10_AI.md), [RAG](11_RAG.md) and [Agents](12_Agents.md) for the
  automations.
- Local [security](14_Security.md) (encryption, accounts).

### Licence
Open-source under [MIT](../LICENSE). No cost, and no dependence on the
[Cloud](05_Cloud.md).

## Pocketwork (paid)
The commercial edition for small companies. It includes everything Personal
offers and adds business management.

### Additional features
- The [Business Server](03_Business_Server.md): POS, Stock, Inventory,
  Customers, Purchasing, Suppliers, Invoicing, Reports.
- Optional [Cloud](05_Cloud.md): backup, multi-instance sync, licensing.
- A [Marketplace](13_Marketplace.md) of modules, plus support and SLAs.

### Licence
Commercial, per instance or company. See
[15 — Business Model](15_Business_Model.md).

## Comparison

| Capability | Personal (open-source) | Business (paid) |
|---|---|---|
| Self-hosting | ✅ | ✅ |
| Messaging | ✅ | ✅ |
| Local AI plus personal automations | ✅ | ✅ |
| POS / Stock / Invoicing | ❌ | ✅ |
| Purchasing / Suppliers / Reports | ❌ | ✅ |
| Cloud (backup/sync) | ❌ | ✅ (optional) |
| Marketplace / SLA support | Community | ✅ |

## Functional requirements
- Personal and Business share the core; Business activates the commercial
  modules by licence.
- Personal works fully without the Cloud or a licence.
- An upgrade path from Personal to Business without migrating data.

## Non-functional requirements
- An auditable open-source core.
- A clear separation between free and paid modules
  ([Modular](02_Architecture.md)).

## Use cases
- An individual self-hosts Pocketme for chat, notes and AI automations.
- A community runs the self-hosted server.
- A small company adopts Pocketwork to sell and invoice, keeping the same
  communication base.

## Flows
Upgrade: a Personal instance → Business licence activation → commercial modules
available. See [18 — Flows](18_Flows.md).

## Permissions
The same RBAC in both editions. See [14 — Security](14_Security.md).

## Related APIs
The same [API](08_API.md); Business modules are licence-protected.

## Data model
A common core, with commercial entities only in the Business edition. See
[09 — Database](09_Database.md).

## Interface
The UI adapts to the edition and its active modules. See
[17 — UI/UX](17_UI_UX.md).

## Security
A self-hosted Personal instance keeps full data sovereignty. See
[14 — Security](14_Security.md).

## Roadmap
Personal is part of the core from the MVP onwards; Business monetises the
commercial modules. See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- Community contributions to the open-source core.
- Community modules in the [Marketplace](13_Marketplace.md).

## Notes
This document is part of the Pocketme master documentation.
