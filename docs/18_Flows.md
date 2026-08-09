# Flows

## Overview
This document gathers the end-to-end flows crossing several Pocketme
components. All assume *offline-first* operation: the action happens locally and
synchronises afterwards.

## Flow — a sale (POS)
1. The operator selects items at the [POS](03_Business_Server.md).
2. Payment is recorded, creating a Sale in an ACID transaction.
3. Stock drops automatically through a StockMovement.
4. An [invoicing](03_Business_Server.md) document is issued.
5. If offline, it joins the sync queue for the [Cloud](05_Cloud.md).

## Flow — support
1. A customer or user opens a [ticket](04_Workspace_Server.md).
2. The system applies an SLA and notifies whoever owns it.
3. The agent creates associated [tasks](04_Workspace_Server.md).
4. The resolution is written up in the documentation.

## Flow — asking the AI
1. The user asks in the [AI](10_AI.md) chat.
2. [RAG](11_RAG.md) retrieves context filtered by permissions.
3. The Ollama model generates an answer with citations.
4. The action is recorded for auditing.

## Flow — synchronisation
1. A local change enters the change log.
2. The sync queue sends it to the [Cloud](05_Cloud.md).
3. Conflicts are resolved deterministically.
4. Other instances receive the update.

## Flow — authorisation (cross-cutting)
Request → authentication → RBAC → action → audit. See
[14 — Security](14_Security.md).

## Functional requirements
- Every flow works offline and is idempotent on synchronisation.

## Non-functional requirements
- Traceability and reversibility of sensitive actions.

## Use cases / Permissions / APIs / Data model / Interface / Security
See the documents of the components involved, and [08 — API](08_API.md).

## Roadmap
Flows evolve along with the [16 — Roadmap](16_Roadmap.md).

## Future improvements
- BPMN and sequence diagrams in [../diagrams](../diagrams/README.md).

## Notes
This document is part of the Pocketme master documentation.
