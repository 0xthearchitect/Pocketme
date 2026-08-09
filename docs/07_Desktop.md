# Desktop

## Overview
The **Desktop** client is the main interface for intensive work: the back
office, a counter POS, project management and using the [AI](10_AI.md)
assistant. It runs on Windows, macOS and Linux, *offline-first*, connecting to a
local [Business Server](03_Business_Server.md) or
[Workspace Server](04_Workspace_Server.md) through the [API](08_API.md). It is
the primary client; browser access exists as an opt-in (see
[21 — Editions](21_Editions.md)).

## Implemented (Personal, today)
- **The "pocket" widget** — an undecorated, resizable window living in the
  system tray; the sidebar and the open module's cards share one window (Wayland
  doesn't let an app know or set the position of two windows of its own, so
  there aren't two). See `apps/desktop`.
- **Sidecar** — the app starts and embeds its own
  [Workspace Server](04_Workspace_Server.md) (a compiled binary on a fixed port,
  with the database in the app's data directory).
- **Disk quota** — a configurable ceiling on how much of the machine Pocketme
  may take; on reaching it the server refuses writes while still allowing reads
  and deletions. See [09 — Database](09_Database.md).
- **Native OS notifications** — a chat message arriving while the window is
  unfocused raises a system notification.
- **Browser access (opt-in)** — the same UI can be served over HTTP so it opens
  in a normal browser, off by default. See [21 — Editions](21_Editions.md).
- Chat, Files, Services and user management, all in realtime.

## Functional requirements
- Full access to every active module.
- A counter POS with peripherals (printer, drawer, scanner).
- Offline work with automatic synchronisation.
- An integrated AI assistant.

## Non-functional requirements
- Stable performance with large volumes of data.
- Integration with local hardware.
- Automatic updates.

## Use cases
- An operator uses the POS connected to a fiscal printer.
- A manager reviews reports and runs projects.
- A user asks the AI about their own data.

## Flows
Desktop client ↔ local server ↔ (optionally) the [Cloud](05_Cloud.md). See
[18 — Flows](18_Flows.md).

## Permissions
Central RBAC, with several profiles per workstation. See
[14 — Security](14_Security.md).

## Related APIs
The same [API](08_API.md), plus discovery of the local server on the network.

## Data model
A local cache plus synchronisation with the server. See
[09 — Database](09_Database.md).

## Interface
Dense and productive, with keyboard shortcuts. See [17 — UI/UX](17_UI_UX.md).

## Security
An authenticated session; cached data encrypted. See
[14 — Security](14_Security.md).

## Roadmap
MVP (Personal, done): the pocket widget, the sidecar, realtime chat, files and
services, the disk quota and native notifications. MVP (Business): back office
and POS. V1 onwards: integrated AI and peripherals. See
[16 — Roadmap](16_Roadmap.md).

## Networking: connecting by name, not by IP
The sidecar listens on every interface so other devices on the LAN can reach the
same server. Besides the IP, it lets itself be found by **name**: it answers over
**mDNS** (`<name>.local`, for macOS, iOS, Android and Linux with Avahi) and over
**LLMNR** (the plain name, native to Windows) at the same time, because no single
name resolves on every OS without network configuration. The name (defaulting to
the machine's hostname) is edited in **Settings → This server**, which also shows
the three copyable addresses. On Windows the installer opens the firewall ports
automatically; on a Linux client, resolving `.local` requires `nss-mdns`. There's
a step-by-step guide in [23 — Installation and Networking](23_Installation.md).

## Future improvements
- Local extensions and plugins through the [Marketplace](13_Marketplace.md).
- A multi-company mode.
- A global network name with no per-client setup: a DNS record on the router, or
  a mesh such as Tailscale or WireGuard for access beyond the LAN.

## Notes
This document is part of the Pocketme master documentation.
