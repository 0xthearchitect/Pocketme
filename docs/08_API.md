# API

## Overview
The **API** is Pocketme's central contract. Under the *API First* principle,
every feature is exposed through an API first and only then consumed by a
client — today the [Desktop](07_Desktop.md) one, with [Mobile](06_Mobile.md) and
a web client on the roadmap. It concentrates authentication, authorisation
(RBAC), validation and versioning.

## Style and protocols
- REST/JSON as the base; gRPC optional for high-throughput integrations.
- A realtime channel (WebSocket) for chat and notifications.
- Webhooks for domain events.

## Functional requirements
- Expose the Business and Workspace domains.
- Token authentication with one session per device.
- RBAC authorisation per endpoint.
- Synchronisation endpoints for offline operation.

## Non-functional requirements
- A versioned, backwards-compatible contract.
- Generated OpenAPI documentation.
- Idempotent sync operations.

## Use cases
- A client authenticates and receives a token.
- A mobile app sends a batch of offline operations through `/sync`.
- A Marketplace module registers webhooks.

## Flows
Request → auth → RBAC → validation → domain service → response. See
[18 — Flows](18_Flows.md).

## Permissions
Each endpoint declares the roles it allows. See [14 — Security](14_Security.md).

## Related APIs
It groups every module's endpoints (see [03](03_Business_Server.md),
[04](04_Workspace_Server.md), [05](05_Cloud.md), [10](10_AI.md)).

## Data model
Request and response DTOs decoupled from the internal schema. See
[09 — Database](09_Database.md).

## Interface
OpenAPI documentation plus a test console. See [17 — UI/UX](17_UI_UX.md).

## Security
Tokens, rate limiting, strict validation, auditing. See
[14 — Security](14_Security.md).

## Roadmap
MVP: the REST core plus auth. V1 onwards: WebSocket, webhooks, gRPC. See
[16 — Roadmap](16_Roadmap.md).

## Future improvements
- Official SDKs for clients and modules.
- GraphQL as an aggregated query layer.

## Notes
This document is part of the Pocketme master documentation.
