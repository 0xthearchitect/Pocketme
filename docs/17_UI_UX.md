# UI/UX

## Overview
Pocketme's experience should feel like one platform despite being modular. It
prioritises operational clarity (a fast POS, a dense back office), consistency
across clients — today only the [Desktop](07_Desktop.md) one, with the same
visual language extending to [Mobile](06_Mobile.md) and a web client when they
exist — and an offline state that is always visible and trustworthy.

## Design principles
- **Consistency** — the same visual language across every module and client.
- **Visible offline state** — the user always knows the sync status.
- **Efficiency** — shortcuts, and few clicks for frequent tasks.
- **Accessibility** — contrast, keyboard use, adaptable sizes.
- **Embedded AI** — the assistant available in each module's context.

## Functional requirements
- Unified navigation between active modules.
- An offline and synchronisation status indicator.
- Light and dark themes.

## Non-functional requirements
- A responsive, performant UI.
- Adapted to touch (Mobile) and to density (Desktop).

## Use cases
- An operator completes a sale in a few taps at the POS.
- A user moves between chat and files without losing context.

## Flows
Navigation patterns and error/offline states. See [18 — Flows](18_Flows.md).

## Permissions
The UI adapts to RBAC, showing only what's permitted. See
[14 — Security](14_Security.md).

## Related APIs
It consumes the [API](08_API.md); no business logic lives in the client.

## Data model
N/A (a presentation layer). Local state for offline use. See
[09 — Database](09_Database.md).

## Interface
A shared design system (components, tokens, icons).

## Security
It never exposes data outside scope; the session and lock are visible. See
[14 — Security](14_Security.md).

## Roadmap
MVP: the design system plus Desktop. V1: Mobile plus themes. See
[16 — Roadmap](16_Roadmap.md).

## Future improvements
- Per-user dashboard customisation.
- Natural-language commands in the UI.

## Notes
This document is part of the Pocketme master documentation.
