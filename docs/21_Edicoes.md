# Edições — Pessoal (Open-Source) vs Business

## Visão geral
O Pocketme distribui-se em **duas edições** sobre a mesma base modular e
*offline-first*:

- **Pocketme** — **open-source e gratuita**, para uso pessoal e de
  comunidades. Centrada em self-hosting, comunicação e automação com IA local.
- **Pocketwork** — **edição paga**, com a suíte de gestão comercial
  ([Business Server](03_Business_Server.md): POS, stock, faturação, etc.).

Ambas partilham a mesma [arquitetura](02_Arquitetura.md), [API](08_API.md),
camada de [IA local](10_IA.md) e [segurança](14_Seguranca.md). A edição paga
acrescenta módulos, não substitui o núcleo.

## Implementação — duas repositórios
A separação é **física**, em duas repos (ver [ADR-0002](adr/0002-divisao-open-core.md)):
- **`pocketme`** (público, OSS) = **Personal**: plataforma + chat/tarefas/wiki +
  cliente desktop (o único cliente atual — sem acesso por browser).
- **`pocketwork`** (privado, proprietário) = overlay que traz o `pocketme`
  como submodule e injeta os módulos business via os pontos de extensão do core
  (`buildApp({ extraModules, extraMigrations })` no servidor; `registerModule`
  na web). O código proprietário nunca entra no repo público.

## Pocketme (Open-Source)
Gratuita e auto-hospedável. Foco em comunicação e produtividade pessoal com IA
local.

### Funcionalidades
- **Self-hosting** — o utilizador aloja a própria instância, dono dos seus dados.
- **Servidor de comunidade tipo Discord** — servidores, canais, voz/texto.
- **Mensagens tipo WhatsApp** — conversas diretas e de grupo, offline-first,
  **cifradas ponta-a-ponta** para resistir a MITM na rede local (ver
  [14 — Segurança](14_Seguranca.md#comunicação-segura-na-rede-local-anti-mitm)).
- **IAs locais** — modelos a correr localmente via Ollama, sem cloud.
- **Automações com IA local** para pequenas tarefas, por exemplo:
  - Anotações (capturar, organizar e resumir notas).
  - Envio de mensagens (redigir/enviar automaticamente).
  - Lembretes e pequenos fluxos pessoais.

### Base partilhada usada
- [Workspace Server](04_Workspace_Server.md) (chat, notas/wiki, documentação).
- [IA](10_IA.md) + [RAG](11_RAG.md) + [Agentes](12_Agentes.md) para as automações.
- [Segurança](14_Seguranca.md) local (cifra, contas).

### Licença
Open-source (licença a definir). Sem custo, sem dependência de [Cloud](05_Cloud.md).

## Pocketwork (Paga)
Edição comercial para PMEs. Inclui tudo o que o Personal oferece e acrescenta a
gestão de negócio.

### Funcionalidades adicionais
- [Business Server](03_Business_Server.md): POS, Stock, Inventário, Clientes,
  Compras, Fornecedores, Faturação, Relatórios.
- [Cloud](05_Cloud.md) opcional: backup, sync multi-instância, licenciamento.
- [Marketplace](13_Marketplace.md) de módulos e suporte/SLA.

### Licença
Comercial, por instância/empresa. Ver [15 — Modelo Comercial](15_Modelo_Comercial.md).

## Comparação

| Capacidade | Personal (OSS) | Business (Paga) |
|---|---|---|
| Self-hosting | ✅ | ✅ |
| Mensagens (Discord/WhatsApp-like) | ✅ | ✅ |
| IA local + automações pessoais | ✅ | ✅ |
| POS / Stock / Faturação | ❌ | ✅ |
| Compras / Fornecedores / Relatórios | ❌ | ✅ |
| Cloud (backup/sync) | ❌ | ✅ (opcional) |
| Marketplace / Suporte SLA | Comunidade | ✅ |

## Requisitos funcionais
- Personal e Business partilham núcleo; Business ativa módulos comerciais por licença.
- Personal funciona 100% sem Cloud nem licença.
- Caminho de upgrade de Personal para Business sem migração de dados.

## Requisitos não funcionais
- Núcleo open-source auditável.
- Isolamento claro entre módulos gratuitos e pagos ([Modular](02_Arquitetura.md)).

## Casos de uso
- Utilizador individual aloja o Pocketme para chat + notas + automações com IA.
- Comunidade usa o servidor tipo Discord auto-hospedado.
- PME adota o Pocketwork para vender e faturar, mantendo a comunicação da mesma base.

## Fluxos
Upgrade: instância Personal → ativação de licença Business → módulos comerciais
disponíveis. Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Mesmo RBAC nas duas edições. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
Mesma [API](08_API.md); módulos Business protegidos por licença.

## Modelo de dados
Núcleo comum; entidades comerciais só na edição Business. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
UI adapta-se à edição/módulos ativos. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Personal auto-hospedado mantém soberania total dos dados. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
Personal (OSS) faz parte do núcleo desde o MVP; Business monetiza módulos
comerciais. Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Contribuições da comunidade ao núcleo open-source.
- Módulos da comunidade no [Marketplace](13_Marketplace.md).

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
