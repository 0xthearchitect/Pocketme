# Security

## Overview
Security is a cross-cutting pillar of Pocketme. It rests on encryption by
default, role-based access control (RBAC), auditing of every sensitive
operation, and the *local-first* principle that keeps data on the customer's own
infrastructure — including the [AI](10_AI.md).

## Security domains
- **Authentication** — identities, one session per device, optional MFA.
- **Authorisation** — granular RBAC per module and endpoint.
- **Encryption** — in transit (TLS) and at rest, with sensitive fields
  encrypted.
- **Local-network communication** — end-to-end encryption and mTLS against
  interception (see the section below).
- **Password Vault** — a dedicated vault with stronger encryption.
- **Auditing** — an immutable record of relevant actions.
- **Isolation** — separation per company or tenant, and by permissions in
  [RAG](11_RAG.md).

## Secure communication on the local network (anti-MITM)
The [Workspace Server](04_Workspace_Server.md)'s message sharing can happen over
a **LAN or peer-to-peer**. The threat model assumes a **hostile local network**:
an attacker on the same segment can spoof ARP, DNS or mDNS, redirect traffic and
attempt a **man-in-the-middle**. **The network layer is never trusted**; trust is
always **cryptographic**.

### Principles
- **Trust the key, not the address** — each device and user has a public-key
  identity, and peers are authenticated by key, never by IP, hostname or mDNS
  record.
- **End-to-end encryption** — messages are encrypted for the recipient, so
  neither the local server nor an intermediary on the network can read them.
- **No implicit trust in discovery** — LAN discovery only says *where* a peer is;
  the connection is established only after key authentication.

### Mechanisms
- **TLS mandatory on the LAN too**, with **mTLS** (mutual authentication)
  between devices — no plaintext traffic on the grounds that "it's only a local
  network".
- **End-to-end encryption** with an authenticated handshake and **forward
  secrecy** (a Noise-style authenticated key exchange, with a per-message
  ratchet).
- **Key pinning / verified trust-on-first-use** — followed by verification, with
  a strong alert if a known peer's key changes, which may indicate a
  man-in-the-middle.
- **Out-of-band verification** — safety numbers, a fingerprint or a **QR code**
  so the user can confirm a contact in person.
- **Integrity and anti-replay** — authenticated messages (AEAD) with nonces and
  sequence numbers, preventing tampering and replay.
- **Anomaly detection** — a key change, a cipher downgrade or an unexpected
  certificate raises a warning and an [audit](#auditing) record.

### What this prevents
- Interception or reading of messages by a man-in-the-middle on the LAN →
  blocked by end-to-end encryption plus mTLS.
- Impersonating a peer through spoofing → fails key authentication.
- Tampering or replay in transit → detected by AEAD plus anti-replay.

## Functional requirements
- Management of users, roles and permissions.
- A searchable audit log.
- End-to-end encrypted backups ([Cloud](05_Cloud.md)).
- End-to-end encryption plus mTLS for message sharing over a LAN or
  peer-to-peer.
- Out-of-band identity verification (fingerprint or QR) between contacts.

## Non-functional requirements
- Secure by default, with no extra configuration.
- Compliance with data privacy regulation.
- The principle of least privilege.

## Use cases
- Granting a user only the POS module.
- Investigating who changed a tax document.
- The AI answering without exposing data outside the user's scope.

## Flows
Request → authentication → RBAC → action → audit record. See
[18 — Flows](18_Flows.md).

## Permissions
A central RBAC model applied by the [API](08_API.md) across every module.

## Related APIs
`/auth`, `/users`, `/roles`, `/audit`, `/vault`. See [08 — API](08_API.md).

## Data model
User, Role, Permission, Session, AuditRecord, VaultSecret. See
[09 — Database](09_Database.md).

## Auditing
Every sensitive action is written to an append-only log with its author, time,
entity and details, and is never updated or deleted by the application.

## Interface
Administration of users, roles and the audit log. See
[17 — UI/UX](17_UI_UX.md).

## Security
This document sets the policy; it applies to every component.

## Roadmap
MVP: auth, RBAC, a base audit log and TLS/mTLS on the LAN. V1: end-to-end
encrypted messages with forward secrecy and contact verification. V1 onwards:
MFA, the Vault and encrypted backups. See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- SSO and integration with corporate directories.
- AI-assisted anomaly detection.

## Notes
This document is part of the Pocketme master documentation.
