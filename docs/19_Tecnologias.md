# Tecnologias

## Visão geral
Este documento regista as escolhas tecnológicas do Pocketme e a sua justificação,
alinhadas aos princípios *offline-first*, *local-first*, *API-first*, modular e
de IA local. As opções concretas são fixadas por decisão de arquitetura; abaixo
ficam as categorias e critérios.

## Categorias
- **Servidores (Business/Workspace)** — runtime único e instalável localmente.
- **[API](08_API.md)** — REST/JSON + tempo real (WebSocket); gRPC opcional.
- **[Base de Dados](09_Base_de_Dados.md)** — relacional embebível + índice vetorial + ficheiros.
- **[IA](10_IA.md)** — Ollama para modelos locais; [RAG](11_RAG.md) sobre o índice vetorial.
- **Clientes** — [Desktop](07_Desktop.md) multiplataforma (atual, Tauri);
  [Mobile](06_Mobile.md) e Web ficam no roadmap.
- **Sincronização** — mecanismo de replicação eventual com resolução de conflitos.
- **[Segurança](14_Seguranca.md)** — TLS, cifra em repouso, RBAC, auditoria.

## Critérios de seleção
- Funciona offline e num único servidor.
- Baixo custo operacional para PME.
- Empacotável e atualizável facilmente.
- Ecossistema maduro e extensível (modular).

## Requisitos funcionais
- Empacotamento como instalador único.
- Suporte a atualizações automáticas.

## Requisitos não funcionais
- Portabilidade entre Windows/macOS/Linux (Desktop e servidor).
- Consumo de recursos adequado a hardware de PME.

## Casos de uso / Fluxos
Suporta todos os fluxos de [18 — Fluxos](18_Fluxos.md).

## Permissões / APIs / Modelo de dados
Ver [14 — Segurança](14_Seguranca.md), [08 — API](08_API.md), [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Design system partilhado. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Cadeia tecnológica com cifra e atualização segura. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
Decisões de stack revistas a cada etapa. Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Contentores e orquestração para Enterprise.
- Registo formal de decisões de arquitetura (ADR).

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
