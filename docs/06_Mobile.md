# Mobile

## Overview
The **Mobile** client gives access to Pocketme on a phone or tablet, with an
emphasis on field operations and quick lookups. It is *offline-first*: it stores
data locally and synchronises with the server when a connection is available. It
consumes the same [API](08_API.md) as every other client.

## Functional requirements
- A mobile POS, plus stock and customer lookups.
- Chat, tasks and tickets on the move.
- Push notifications for relevant events.
- Barcode and QR scanning through the camera.

## Non-functional requirements
- Offline operation with a synchronisation queue.
- Efficient use of battery and data.
- Fast start-up and a touch-adapted UI.

## Use cases
- A seller at a market records sales offline.
- A technician updates a ticket at the customer's site.
- A manager checks reports from their phone.

## Flows
Offline action → local storage → sync once the network returns. See
[18 — Flows](18_Flows.md).

## Permissions
Inherited from central RBAC, with one session per device. See
[14 — Security](14_Security.md).

## Related APIs
The same [API](08_API.md), plus the sync and push endpoints.

## Data model
A partial local replica and a queue of pending operations. See
[09 — Database](09_Database.md).

## Interface
Simple navigation, gestures, and a visible offline mode. See
[17 — UI/UX](17_UI_UX.md).

## Security
Encrypted storage on the device; PIN or biometric lock. See
[14 — Security](14_Security.md).

## Roadmap
V1: lookups plus chat and tasks. V2: mobile POS and scanner. See
[16 — Roadmap](16_Roadmap.md).

## Future improvements
- A kiosk mode for a dedicated POS.
- On-device local AI for quick questions.

## Notes
This document is part of the Pocketme master documentation.
