# RAG

## Overview
**RAG** (retrieval-augmented generation) is the mechanism that grounds the
[AI](10_AI.md)'s answers in the customer's real data. It indexes content
(documentation, files, tickets, business records) as embeddings and retrieves
the most relevant passages for each question — all locally.

> **Status:** planned, alongside the rest of the [AI](10_AI.md) layer.

## Pipeline
1. **Ingestion** — extract text from documents, files, messages and records.
2. **Chunking** — split into fragments carrying metadata and permissions.
3. **Embeddings** — generate vectors with a local model (Ollama).
4. **Indexing** — store in the vector index ([09 — Database](09_Database.md)).
5. **Retrieval** — similarity search filtered by permissions.
6. **Generation** — the model answers, citing the retrieved sources.

## Functional requirements
- Index several content sources.
- Reindex incrementally as data changes.
- Filter results by the user's permissions.
- Return answers with traceable citations.

## Non-functional requirements
- Entirely local processing (privacy).
- Efficient incremental indexing.
- Low-latency retrieval.

## Trade-off: end-to-end encryption versus indexing content
The [Workspace Server](04_Workspace_Server.md)'s messages are **end-to-end
encrypted** to resist interception on the local network (see
[14 — Security](14_Security.md#secure-communication-on-the-local-network-anti-mitm)).
That means **the local server cannot read the text**, and so cannot index it or
generate embeddings from it. There is a direct tension between the end-to-end
guarantee and the ability to search or reason over messages.

### Options
1. **Client-side indexing (recommended with end-to-end encryption)** — content is
   decrypted on the user's device, where embeddings and the index are generated
   and stored **encrypted**, per user and per device. The server never sees
   plaintext. The cost: the index isn't shared between users, and reindexing
   happens per device.
2. **Server-side indexing (no end-to-end encryption for that content)** — applies
   only to content that isn't end-to-end encrypted (documentation, business
   records), where the server legitimately holds the data. Simpler and
   shareable, but unsuitable for private messages.

### Rule
- **Encrypted content (direct and private messages)** → **client-side indexing
  only**.
- **Non-encrypted content (documentation, business records)** → server-side
  indexing, filtered by [permissions](14_Security.md).
- The encrypted index inherits the messages' protection: encrypted at rest and
  never exposed to another user or to an interceptor.

## Use cases
- Answering "where is the returns policy?" with a citation.
- Contextualising a summary with related documents.

## Flows
Content changes → reindexing → available for search and generation. See
[18 — Flows](18_Flows.md).

## Permissions
ACL filtering before retrieval: a user only "sees" what they may access. See
[14 — Security](14_Security.md).

## Related APIs
`/ai/search`, `/ai/index`. See [08 — API](08_API.md).

## Data model
Fragments, embeddings, source metadata and ACLs. See
[09 — Database](09_Database.md).

## Interface
Results with cited sources in the [AI](10_AI.md) UI. See
[17 — UI/UX](17_UI_UX.md).

## Security
Data isolation by permissions at retrieval time. See
[14 — Security](14_Security.md).

## Roadmap
V1: ingestion and semantic search. V2: incremental reindexing and citations.
See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- Reranking and hybrid (lexical plus vector) retrieval.
- A knowledge graph over the business's entities.
- Embedding models runnable on the client, so encrypted content can be indexed
  without overloading modest devices.

## Notes
This document is part of the Pocketme master documentation.
