# Roadmap

## Overview
Pocketme evolves in four stages: **MVP → V1 → V2 → V3 Enterprise**. Each stage
adds value while keeping the *offline-first*, *modular* and *local AI*
principles.

## MVP — the core
Covers the **Pocketme (open-source)** core and the first **Business (paid)**
modules. See [21 — Editions](21_Editions.md).

- **Personal (open-source)**: the [Workspace Server](04_Workspace_Server.md)
  (chat and messaging, files, services), self-hosting.
- **Business (paid)**: the [Business Server](03_Business_Server.md) — POS,
  stock, customers, invoicing.
- A REST [API](08_API.md) plus base [security](14_Security.md) (auth, RBAC,
  auditing).
- The [Desktop](07_Desktop.md) client.
- A relational [database](09_Database.md) plus files.

## V1 — a complete platform for small companies
- Purchasing, Suppliers, Inventory, Reports.
- Workspace: Tickets, Calendar, Password Vault, Email.
- The [Mobile](06_Mobile.md) client.
- [AI](10_AI.md) v1: chat, semantic search ([RAG](11_RAG.md)), summaries.
- [Cloud](05_Cloud.md): backup and licensing.

## V2 — advanced AI and the ecosystem
- AI: natural SQL plus the first [Agents](12_Agents.md).
- A [Marketplace](13_Marketplace.md) with official modules.
- Cloud: multi-instance synchronisation.

## V3 — Enterprise
- Multi-instance operation and federation between branches.
- A third-party Marketplace and monetisation.
- Scheduled agents, SSO, high availability, SLAs.

## Cross-cutting non-functional requirements
- Every stage is deliverable and usable on its own.
- Backwards compatibility of the [API](08_API.md).

## Flows / Use cases / Interface
See [18 — Flows](18_Flows.md) and [17 — UI/UX](17_UI_UX.md).

## Permissions / APIs / Data model / Security
See [14 — Security](14_Security.md), [08 — API](08_API.md) and
[09 — Database](09_Database.md).

## Future improvements
Collected continuously in the [20 — Backlog](20_Backlog.md).

## Notes
This document is part of the Pocketme master documentation.
