# Cloud

## Overview
**Cloud Services** are Pocketme's **optional** layer. Because the platform is
*offline-first* and *local-first*, the Cloud is never the source of truth: it
serves only synchronisation between devices and branches, remote backup,
[Marketplace](13_Marketplace.md) distribution, licensing and updates.

## Responsibilities
- **Synchronisation** — eventual replication between local instances.
- **Backup** — encrypted copies held off-site.
- **Licensing** — validating licences and active modules.
- **Marketplace** — the module catalogue and its delivery.
- **Updates** — distributing new versions.

## Functional requirements
- Synchronise changes with deterministic conflict resolution.
- Take and restore encrypted backups.
- Validate licences even across offline windows, through a grace period.

## Non-functional requirements
- Zero dependence on the Cloud for daily operation.
- Data encrypted in transit and at rest.
- Tolerance of long periods without a connection.

## Use cases
- A shop synchronises the day's sales with head office at night.
- An instance is restored from a Cloud backup.
- A Marketplace module is installed.

## Flows
Local change → sync queue → Cloud → other instances. See
[18 — Flows](18_Flows.md).

## Permissions
Tenant administration and licence management. See
[14 — Security](14_Security.md).

## Related APIs
`/sync`, `/backup`, `/license`, `/marketplace`, `/updates`. See
[08 — API](08_API.md).

## Data model
Synchronisation records, backup snapshots, licences, the module catalogue. See
[09 — Database](09_Database.md).

## Interface
An administration panel for the account or tenant. See
[17 — UI/UX](17_UI_UX.md).

## Security
End-to-end encrypted backups; isolation per tenant. See
[14 — Security](14_Security.md).

## Roadmap
V1: backup and licensing. V2: multi-instance sync. V3: Enterprise federation.
See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- Selective synchronisation per module.
- Multi-region high availability for Enterprise.

## Notes
This document is part of the Pocketme master documentation.
