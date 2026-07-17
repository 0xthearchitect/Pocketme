# API

## Visão geral
A **API** é o contrato central do Pocketme. Pelo princípio *API First*, toda a
funcionalidade é exposta primeiro por API e só depois consumida pelo cliente —
hoje só o [Desktop](07_Desktop.md); [Mobile](06_Mobile.md) e um cliente Web
ficam no roadmap. Concentra autenticação, autorização (RBAC), validação e
versionamento.

## Estilo e protocolos
- REST/JSON como base; gRPC opcional para integrações de alto débito.
- Canal de tempo real (WebSocket) para chat e notificações.
- Webhooks para eventos de domínio.

## Requisitos funcionais
- Expor os domínios Business e Workspace.
- Autenticação por token e sessões por dispositivo.
- Autorização RBAC por endpoint.
- Endpoints de sincronização para operação offline.

## Requisitos não funcionais
- Contrato versionado e retrocompatível.
- Documentação OpenAPI gerada.
- Idempotência nas operações de sync.

## Casos de uso
- Cliente autentica e obtém token.
- App móvel envia lote de operações offline via `/sync`.
- Módulo do Marketplace regista webhooks.

## Fluxos
Pedido → auth → RBAC → validação → serviço de domínio → resposta.
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Cada endpoint declara os papéis autorizados. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
Agrupa os endpoints de todos os módulos (ver [03](03_Business_Server.md),
[04](04_Workspace_Server.md), [05](05_Cloud.md), [10](10_IA.md)).

## Modelo de dados
DTOs de entrada/saída desacoplados do esquema interno. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Documentação OpenAPI + consola de testes. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Tokens, rate limiting, validação estrita, auditoria. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
MVP: núcleo REST + auth. V1+: WebSocket, webhooks, gRPC. Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- SDKs oficiais para clientes e módulos.
- GraphQL como camada de consulta agregada.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
