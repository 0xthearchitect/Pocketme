# Workspace Server

## Overview
The **Workspace Server** is Pocketme's productivity and collaboration core. It
brings together communication, knowledge and work management: chat, files,
projects, tickets, email, calendar, a password vault and documentation. It runs
locally and exposes everything through the [API](08_API.md).

## Modules
Done (Personal MVP):
- **Chat** — channels (creating, deleting and retopicking are moderator
  actions), realtime messages with editing and deletion (by the author, or by
  moderation), grouped by author and day, avatars, and a native OS notification
  when the window isn't focused. No direct messages yet, only channels.
- **Files** — the storage centre: a single tree of files and folders, a Trash by
  soft delete, private folders with per-user and per-role sharing, and public
  share links.
- **Services** — the app centre: installable self-hosted apps running as real
  containers, reached through an authenticated reverse proxy.

Removed by design: Wiki and Tasks were part of an earlier Personal MVP and were
taken out of the core entirely, along with their permissions and tables.

To do (V1 roadmap onwards):
- **Projects** — projects with milestones, members and progress.
- **Tickets** — support requests with states and SLAs.
- **Email** — an integrated mailbox.
- **Calendar** — events, meetings, availability.
- **Password Vault** — an encrypted vault of shared credentials.
- **Documentation** — versioned files and documents.

## Functional requirements
- Communicate in realtime and offline, synchronising afterwards.
- Organise work into projects, tasks and tickets.
- Manage knowledge in searchable documentation.
- Store credentials encrypted and shared across a team.

## Non-functional requirements
- Low latency in chat.
- Fast search over documents and messages (see [RAG](11_RAG.md)).
- Strong encryption in the Password Vault.
- **End-to-end encrypted messages and mTLS even on a LAN or peer-to-peer**, to
  resist interception on the local network. See
  [14 — Security](14_Security.md#secure-communication-on-the-local-network-anti-mitm).

## Use cases
- A team opens a project, creates tasks and talks in the associated chat.
- A customer opens a ticket, generating a notification and an SLA.
- A document is indexed and answered over by the [AI](10_AI.md).

## Flows
Ticket → task → project → documentation. See [18 — Flows](18_Flows.md).

## Permissions
Core roles (done): `admin`, `moderator`, `member`. Business-flavoured roles
belong to the Business edition and don't live here (see
[ADR-0002](adr/0002-open-core-split.md)). Per module, permissions separate using
from administering: `chat:read` and `chat:write` (speaking) versus `chat:manage`
(creating and deleting channels, editing the topic, moderating other people's
messages) — `admin` passes everything. Projects and Tickets will bring their own
roles when they exist, as will the Vault. See [14 — Security](14_Security.md).

## Related APIs
`/chat`, `/files`, `/services`, `/projects`, `/tasks`, `/tickets`, `/mail`,
`/calendar`, `/vault`, `/docs`. See [08 — API](08_API.md).

## Data model
Entities: Channel, Message, File, Service, Project, Task, Ticket, Email, Event,
VaultSecret, Document. See [09 — Database](09_Database.md).

## Interface
Unified navigation across the work modules. See [17 — UI/UX](17_UI_UX.md).

## Security
A vault with dedicated encryption and granular access control. See
[14 — Security](14_Security.md).

## Roadmap
MVP: Chat, Files and Services. V1 onwards: Tickets, Calendar, Vault, Email.
See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- Task automation through [Agents](12_Agents.md).
- Automatic summaries of conversations and meetings.

## Notes
This document is part of the Pocketme master documentation.
