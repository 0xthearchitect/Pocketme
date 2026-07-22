# Backlog

## Visão geral
Registo vivo de ideias, requisitos e melhorias ainda não priorizadas. Alimenta o
[16 — Roadmap](16_Roadmap.md). Organizado por componente; cada item deve, quando
priorizado, mover-se para o roadmap com a etapa correspondente.

## Business Server
- Multi-armazém e transferências entre lojas.
- Integração com periféricos (balança, gaveta, leitor).
- Previsão de reposição assistida por [IA](10_IA.md).

## Workspace Server
- Automação de tarefas via [Agentes](12_Agentes.md).
- Resumo automático de reuniões e conversas.
- Integração de email bidirecional.

## IA / RAG / Agentes
- SQL natural com validação avançada.
- Recuperação híbrida e reranking no [RAG](11_RAG.md).
- Biblioteca de agentes no [Marketplace](13_Marketplace.md).

## Cloud
- Sincronização seletiva por módulo.
- Alta disponibilidade multi-região (Enterprise).

## Segurança
- SSO e integração com diretórios.
- Deteção de anomalias por IA.

## UI/UX
- Dashboards personalizáveis.
- Comandos em linguagem natural na interface.

## Plataforma
- Barramento de eventos entre módulos.
- SDKs oficiais e GraphQL.
- Registo de decisões de arquitetura (ADR).

## Services (centro de aplicações)
- **Terraria: configuração personalizável na instalação.** Hoje o servidor arranca
  com defaults fixos semeados em `serverconfig.txt` (mundo médio, dificuldade
  normal, 8 jogadores, sem palavra-passe). Deixar o utilizador escolher no wizard:
  tamanho do mundo, dificuldade (normal/expert/master/journey), máximo de
  jogadores e palavra-passe. Implica estender o wizard genérico (só nome +
  integrações) com campos por-app e passá-los ao `serverconfig.txt` semeado.
- Campos de configuração por-app no wizard, de forma geral (não só Terraria).
- Mais serviços de jogo/TCP (`network: 'game'`): Minecraft, etc.

## Processo
- Itens priorizados passam a [16 — Roadmap](16_Roadmap.md).
- Especificação detalhada no documento do componente respetivo.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
