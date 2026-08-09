# Database

## Overview
Pocketme's data layer combines three stores: a **relational database** (the
transactional source of truth), a **vector index** (for [RAG](11_RAG.md) and
semantic search) and **file storage** (documents and attachments). All operation
is *local-first*; the [Cloud](05_Cloud.md) only replicates.

## Functional requirements
- Persist business and work entities.
- Support ACID transactions across sales and stock.
- Keep synchronisation metadata per record.
- Index content for semantic search.

## Non-functional requirements
- Referential and transactional integrity.
- Versioned migrations.
- Read performance for reports and the POS.

## Main entities
- **Business**: Product, Stock, Movement, Sale, Invoice, Customer, Supplier,
  Purchase.
- **Work**: Channel, Message, File, Service, Project, Task, Ticket, Document,
  Event, VaultSecret.
- **Platform**: User, Role, Permission, Audit, SyncRecord, Licence, Setting (a
  key/value pair — the disk ceiling, for instance, see
  [07 — Desktop](07_Desktop.md)).

## Use cases
- A transactional write of a sale plus its stock movement.
- A vector query answering an [AI](10_AI.md) question.
- Resolving a conflict during synchronisation.

## Flows
Local write → change log → sync → vector index updated. See
[18 — Flows](18_Flows.md).

## Permissions
Access is mediated by the [API](08_API.md); clients never reach the database
directly. See [14 — Security](14_Security.md).

## Related APIs
Every operation goes through the [API](08_API.md).

## Data model
A normalised relational schema plus vector collections associated by origin.

## Interface
N/A (an internal layer). Administration tools handle migrations and backups.

## Security
Encryption at rest, sensitive fields encrypted, auditing. See
[14 — Security](14_Security.md).

## Roadmap
MVP: the relational schema and files. V1 onwards: the vector index and sync
metadata. See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- Partitioning per company or tenant.
- Automatic retention and archiving of old data.

## Notes
This document is part of the Pocketme master documentation.
