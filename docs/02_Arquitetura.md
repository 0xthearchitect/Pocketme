# Arquitetura

## Visão geral
O Pocketme segue uma arquitetura modular em camadas, *offline-first* e *API-first*.
No centro está a [API](08_API.md), servida por dois grandes domínios — o
[Business Server](03_Business_Server.md) e o
[Workspace Server](04_Workspace_Server.md) — que partilham
[base de dados](09_Base_de_Dados.md), motor de [IA](10_IA.md) local e camada de
[segurança](14_Seguranca.md). Hoje o único cliente é o [Desktop](07_Desktop.md)
(Tauri) — [Mobile](06_Mobile.md) e um cliente Web ficam no roadmap (ver
[16 — Roadmap](16_Roadmap.md)); todos consumiriam a mesma API. A
[Cloud](05_Cloud.md) é opcional e serve apenas sincronização, backup e
licenciamento.

## Camadas
1. **Clientes** — Desktop (atual); Mobile e Web (roadmap).
2. **API** — contrato único (*API First*), autenticação e RBAC.
3. **Serviços de domínio** — Business Server, Workspace Server.
4. **IA** — Ollama + [RAG](11_RAG.md) + [Agentes](12_Agentes.md).
5. **Dados** — base de dados relacional + índice vetorial + ficheiros.
6. **Cloud (opcional)** — sync, backup, marketplace, licenciamento.

## Princípios
- **Offline First / Local First** — o servidor local é a fonte de verdade.
- **API First** — nada na UI sem endpoint correspondente.
- **Modular** — cada módulo é ativável/desativável e substituível.
- **Sincronização eventual** — resolução de conflitos determinística.

## Requisitos funcionais
- Empacotamento num servidor local instalável.
- Comunicação cliente-servidor por API REST/gRPC + tempo real.
- Sincronização bidirecional opcional com a Cloud.

## Requisitos não funcionais
- Funcionamento sem internet.
- Baixo acoplamento entre módulos.
- Observabilidade (logs, métricas, auditoria).

## Casos de uso
- Instalação single-node numa loja.
- Múltiplos clientes ligados a um Business Server local.
- Sincronização periódica com a Cloud fora de horas.

## Fluxos
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
RBAC centralizado na API. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
Contrato completo em [08 — API](08_API.md).

## Modelo de dados
Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Independente do cliente; ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Cifra em repouso e em trânsito, RBAC e auditoria. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
Single-node no MVP; multi-node e federação no Enterprise. Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Barramento de eventos entre módulos.
- Deploy em contentores e orquestração para Enterprise.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
