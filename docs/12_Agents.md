# Agents

## Overview
**Agents** are multi-step AI automations that carry out tasks across the
platform, using tools ([API](08_API.md) endpoints) and the [RAG](11_RAG.md)
knowledge base. They run locally, under supervision, and within the permissions
of whoever triggers them.

> **Status:** planned, alongside the rest of the [AI](10_AI.md) layer.

## Functional requirements
- Define agents with a goal, tools and limits.
- Chain steps together (plan → act → observe).
- Call tools and endpoints in a controlled way.
- Record every action for auditing and reversal.

## Non-functional requirements
- Deterministic, observable execution.
- Cost and time limits per run.
- A sandbox: agents never exceed the user's permissions.

## Use cases
- "Create tasks from this ticket and notify whoever owns it."
- "Generate a weekly sales summary and publish it."
- "Alert me when stock of X drops below its minimum."

## Flows
Goal → plan → tool calls → verification → an auditable result. See
[18 — Flows](18_Flows.md).

## Permissions
An agent inherits and never exceeds the user's RBAC. See
[14 — Security](14_Security.md).

## Related APIs
`/ai/agents`, plus whichever endpoints are used as tools. See
[08 — API](08_API.md).

## Data model
The agent definition, its runs, steps and tool records. See
[09 — Database](09_Database.md).

## Interface
An agent console with history and action approval. See
[17 — UI/UX](17_UI_UX.md).

## Security
Human approval for sensitive actions; full auditing. See
[14 — Security](14_Security.md).

## Roadmap
V2: assisted agents with approval. V3 Enterprise: scheduled agents. See
[16 — Roadmap](16_Roadmap.md).

## Future improvements
- An agent library in the [Marketplace](13_Marketplace.md).
- Agents triggered by events and schedules.

## Notes
This document is part of the Pocketme master documentation.
