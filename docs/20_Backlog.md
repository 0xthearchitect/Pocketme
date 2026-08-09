# Backlog

## Overview
A living record of ideas, requirements and improvements not yet prioritised. It
feeds the [16 — Roadmap](16_Roadmap.md). Organised by component; when an item is
prioritised it should move to the roadmap under the matching stage.

## Business Server
- Multi-warehouse operation and transfers between shops.
- Integration with peripherals (scales, cash drawer, scanner).
- Replenishment forecasting assisted by [AI](10_AI.md).

## Workspace Server
- Task automation through [Agents](12_Agents.md).
- Automatic summaries of meetings and conversations.
- Two-way email integration.

## AI / RAG / Agents
- Natural SQL with advanced validation.
- Hybrid retrieval and reranking in [RAG](11_RAG.md).
- An agent library in the [Marketplace](13_Marketplace.md).

## Cloud
- Selective synchronisation per module.
- Multi-region high availability (Enterprise).

## Security
- SSO and directory integration.
- AI-assisted anomaly detection.

## UI/UX
- Customisable dashboards.
- Natural-language commands in the interface.

## Platform
- An event bus between modules.
- Official SDKs and GraphQL.
- A record of architecture decisions (ADR).

## Services (the app centre)
- Per-app configuration fields in the install wizard, in a general way. The
  first case (a game server's world settings) is already implemented, with its
  own wizard step and a settings panel in the Game Station; the generic
  mechanism is what remains.
- More game and raw-TCP services (`network: 'game'`).

## Process
- Prioritised items move to the [16 — Roadmap](16_Roadmap.md).
- Detailed specification lives in the respective component's document.

## Notes
This document is part of the Pocketme master documentation.
