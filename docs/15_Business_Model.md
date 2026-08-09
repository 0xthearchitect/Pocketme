# Business Model

## Overview
Pocketme follows an **open-core** model: a **free, open-source core**
(**Pocketme**) and a **paid commercial edition** (**Pocketwork**) that adds the
business management suite and services. The editions are detailed in
[21 — Editions](21_Editions.md).

The goal is frictionless adoption for personal and community use, and
sustainable revenue from small companies — always with data ownership and
*offline-first* operation.

## Editions
- **Pocketme (open-source, free)** — self-hosting, messaging,
  [local AI](10_AI.md) and personal automations. No cost and no mandatory
  [Cloud](05_Cloud.md).
- **Pocketwork (paid)** — includes Personal and adds the
  [Business Server](03_Business_Server.md) (POS, stock, invoicing and so on),
  optional Cloud and support.

## Revenue lines (Business)
- **A Business licence** — per instance or company, with the commercial modules.
- **Additional modules** — activating premium modules.
- **Optional Cloud** — backup, sync and federation by subscription.
- **Marketplace** — third-party modules with revenue sharing.
- **Support and services** — implementation, training, SLAs.

## What stays free
- The open-source core: communication, notes, local AI and automations.
- Self-hosting with no artificial user limits for personal use.
- Community support.

## Editions against the roadmap
- **MVP** — the open-source core plus the first Business modules.
- **V1** — a complete Business offering for small companies.
- **V2** — advanced AI plus the Marketplace.
- **V3 Enterprise** — multi-instance, federation, SLAs.

See [16 — Roadmap](16_Roadmap.md).

## Functional requirements
- Personal works fully without a licence or the Cloud.
- Business licensing per edition and per module.
- A grace period for offline operation.
- Upgrading Personal → Business without migrating data.

## Non-functional requirements
- Licensing that respects *offline-first*.
- A clear, auditable boundary between free and paid.
- Transparent, predictable pricing.

## Use cases
- A user self-hosts the free Pocketme for chat, notes and AI.
- A shop buys Business and adds advanced invoicing.
- A multi-branch company subscribes to Cloud sync.

## Flows
Business purchase → licence activation → periodic validation with an offline
grace period. Upgrading from Personal. See [18 — Flows](18_Flows.md).

## Permissions
Commercial management restricted to administrators. See
[14 — Security](14_Security.md).

## Related APIs
`/license`, `/billing`, `/marketplace`. Business modules are licence-protected.
See [08 — API](08_API.md).

## Data model
Licence, Edition, Module, Subscription, Billing. See
[09 — Database](09_Database.md).

## Interface
A licence and subscription panel (Business). See [17 — UI/UX](17_UI_UX.md).

## Security
Tamper-resistant licence validation; billing data protected. See
[14 — Security](14_Security.md).

## Roadmap
See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- Freemium or intermediate editions.
- A partner and reseller programme, plus community modules.

## Notes
This document is part of the Pocketme master documentation.
