# Visão

## Visão geral
O **Atlas** é uma plataforma operacional híbrida — um "Sistema Operativo
Empresarial" — que reúne a gestão de negócio (POS, stock, faturação) e a gestão
de trabalho (chat, projetos, wiki) num único produto modular, *offline-first* e
com IA local. Destina-se a PMEs que querem substituir um conjunto disperso de
ferramentas SaaS por uma solução integrada que corre na sua própria
infraestrutura.

## Problema
As PMEs dependem de múltiplas ferramentas desligadas entre si (POS, ERP leve,
CRM, ferramentas de produtividade, IA na cloud). Isto gera silos de dados,
custos recorrentes elevados, dependência de ligação à internet e exposição de
dados sensíveis a terceiros.

## Proposta de valor
- Uma plataforma única em vez de dez subscrições.
- Funciona sem internet (*Offline First* / *Local First*).
- IA que corre localmente, sem partilhar dados com terceiros.
- Modular: cada cliente ativa apenas o que precisa.
- Extensível através de um **Marketplace** de módulos.
- **Open-core**: núcleo pessoal gratuito e open-source; negócio pago.

## Duas edições
O Atlas serve dois públicos com a mesma base (ver [21 — Edições](21_Edicoes.md)):
- **Atlas Personal** — **open-source e gratuita**. Self-hosting, mensagens
  (tipo Discord/WhatsApp), [IA local](10_IA.md) e automações pessoais (anotações,
  envio de mensagens, lembretes).
- **Atlas Business** — **paga**. Acrescenta a suíte de gestão comercial
  ([Business Server](03_Business_Server.md): POS, stock, faturação, etc.).

## Requisitos funcionais
- Gestão de negócio completa via [Business Server](03_Business_Server.md).
- Gestão de trabalho e colaboração via [Workspace Server](04_Workspace_Server.md).
- Sincronização opcional com [Cloud](05_Cloud.md).
- Assistente de [IA](10_IA.md) local para chat, pesquisa e automação.

## Requisitos não funcionais
- Operação total sem ligação à internet.
- Arranque e configuração num único servidor local.
- Escalável de 1 utilizador a dezenas por instância.
- Privacidade e soberania dos dados por omissão.

## Casos de uso
- Loja de retalho que precisa de POS + stock + faturação offline.
- Equipa de serviços que precisa de projetos, tickets e wiki.
- Empresa que quer IA sobre os seus próprios dados sem os expor.

## Público-alvo
- **Personal (OSS)**: utilizadores individuais e comunidades que querem
  comunicação e automação com IA local, auto-hospedadas.
- **Business (paga)**: pequenas e médias empresas, com foco inicial em retalho,
  serviços e escritórios.

## Fluxos
Ver [18 — Fluxos](18_Fluxos.md) para os fluxos de ponta a ponta.

## Permissões
N/A (documento estratégico). Modelo em [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
Todas as capacidades são expostas pela [API](08_API.md) (*API First*).

## Modelo de dados
N/A. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Princípios de experiência em [17 — UI/UX](17_UI_UX.md).

## Segurança
Privacidade e IA local são pilares da visão. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
MVP → V1 → V2 → V3 Enterprise. Detalhe em [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Federação entre instâncias de múltiplas filiais.
- Marketplace com módulos de terceiros.

## Notas
Este documento faz parte da documentação mestre do Projeto Atlas.
