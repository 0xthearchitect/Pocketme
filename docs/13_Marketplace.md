# Marketplace

## Overview
The **Marketplace** is Pocketme's extensibility ecosystem: a catalogue of
modules, integrations and agents installed on top of the modular platform.
Distributed through the [Cloud](05_Cloud.md), with the modules themselves
running locally.

## Functional requirements
- A module catalogue with descriptions, versions and requested permissions.
- Installing, updating and removing modules.
- Enabling and disabling per company.
- Publication of third-party modules by partners.

## Non-functional requirements
- Isolated modules with declared permissions.
- Compatibility checked against the platform version.
- Signing and integrity verification of packages.

## Use cases
- A company installs a country-specific tax integration module.
- A partner publishes a specialised AI agent.
- An administrator disables one module without affecting the rest.

## Flows
Discovery → compatibility and permission checks → installation → activation.
See [18 — Flows](18_Flows.md).

## Permissions
Only administrators install; modules declare what they ask for. See
[14 — Security](14_Security.md).

## Related APIs
`/marketplace`, `/modules`. See [08 — API](08_API.md).

## Data model
Module, Version, Installation, RequestedPermissions, Publisher. See
[09 — Database](09_Database.md).

## Interface
A store with search, categories and management of installed modules. See
[17 — UI/UX](17_UI_UX.md).

## Security
Signed packages, a permissions sandbox, and publisher review. See
[14 — Security](14_Security.md).

## Roadmap
V2: the catalogue and installation of official modules. V3 Enterprise:
third-party modules and monetisation. See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- A partner programme with revenue sharing.
- Ratings and reviews for modules.

## Notes
This document is part of the Pocketme master documentation.
