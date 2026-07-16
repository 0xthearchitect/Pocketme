# Roadmap

## Visão geral
O Pocketme evolui em quatro etapas: **MVP → V1 → V2 → V3 Enterprise**. Cada etapa
acrescenta valor mantendo os princípios *offline-first*, *modular* e *IA local*.

## MVP — Núcleo
Inclui o núcleo **Pocketme (open-source)** e os primeiros módulos
**Business (pago)**. Ver [21 — Edições](21_Edicoes.md).

- **Personal (OSS)**: [Workspace Server](04_Workspace_Server.md) (Chat/mensagens,
  Notas/Wiki, Tarefas), [IA local](10_IA.md) + automações pessoais, self-hosting.
- **Business (pago)**: [Business Server](03_Business_Server.md) — POS, Stock,
  Clientes, Faturação.
- [API](08_API.md) REST + [Segurança](14_Seguranca.md) base (auth, RBAC, auditoria).
- Cliente [Desktop](07_Desktop.md).
- [Base de Dados](09_Base_de_Dados.md) relacional + ficheiros.

## V1 — Plataforma PME completa
- Compras, Fornecedores, Inventário, Relatórios.
- Workspace: Tickets, Calendário, Password Vault, Emails.
- Cliente [Mobile](06_Mobile.md).
- [IA](10_IA.md) v1: chat, pesquisa semântica ([RAG](11_RAG.md)), resumos.
- [Cloud](05_Cloud.md): backup + licenciamento.

## V2 — IA avançada e ecossistema
- IA: SQL natural + primeiros [Agentes](12_Agentes.md).
- [Marketplace](13_Marketplace.md) com módulos oficiais.
- Cloud: sincronização multi-instância.

## V3 — Enterprise
- Multi-instância e federação entre filiais.
- Marketplace de terceiros e monetização.
- Agentes agendados, SSO, alta disponibilidade, SLA.

## Requisitos não funcionais transversais
- Cada etapa entregável e utilizável de forma autónoma.
- Retrocompatibilidade da [API](08_API.md).

## Fluxos / Casos de uso / Interface
Ver [18 — Fluxos](18_Fluxos.md) e [17 — UI/UX](17_UI_UX.md).

## Permissões / APIs / Modelo de dados / Segurança
Ver [14 — Segurança](14_Seguranca.md), [08 — API](08_API.md), [09 — Base de Dados](09_Base_de_Dados.md).

## Melhorias futuras
Recolhidas continuamente no [20 — Backlog](20_Backlog.md).

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
