# Modelo Comercial

## Visão geral
O Atlas segue um modelo **open-core**: um **núcleo open-source e gratuito**
(**Atlas Personal**) e uma **edição comercial paga** (**Atlas Business**) que
acrescenta a suíte de gestão de negócio e serviços. Ver detalhe das edições em
[21 — Edições](21_Edicoes.md).

O objetivo é dar adoção sem atrito no uso pessoal/comunidade e receita
sustentável nas PMEs, sempre com propriedade dos dados e *offline-first*.

## Edições
- **Atlas Personal (Open-Source, grátis)** — self-hosting, mensagens
  (Discord/WhatsApp-like), [IA local](10_IA.md) e automações pessoais. Sem custo
  e sem [Cloud](05_Cloud.md) obrigatória.
- **Atlas Business (Paga)** — inclui o Personal e acrescenta o
  [Business Server](03_Business_Server.md) (POS, stock, faturação, etc.), Cloud
  opcional e suporte.

## Linhas de receita (Business)
- **Licença Business** — por instância/empresa, com módulos comerciais.
- **Módulos adicionais** — ativação de módulos premium.
- **Cloud opcional** — backup, sync e federação por subscrição.
- **Marketplace** — módulos de terceiros com partilha de receita.
- **Suporte e serviços** — implementação, formação, SLA.

## O que se mantém gratuito
- Núcleo open-source (Personal): comunicação, notas/wiki, IA local e automações.
- Self-hosting sem limites artificiais de utilizadores para uso pessoal.
- Suporte da comunidade.

## Edições vs Roadmap
- **MVP** — núcleo (Personal OSS) + primeiros módulos Business.
- **V1** — Business completo para PME.
- **V2** — IA avançada + Marketplace.
- **V3 Enterprise** — multi-instância, federação, SLA.

Ver [16 — Roadmap](16_Roadmap.md).

## Requisitos funcionais
- Personal funciona 100% sem licença nem Cloud.
- Licenciamento Business por edição e por módulo.
- Período de graça para operação offline.
- Upgrade Personal → Business sem migração de dados.

## Requisitos não funcionais
- Licenciamento que respeite o *offline-first*.
- Fronteira clara e auditável entre gratuito e pago.
- Preços transparentes e previsíveis.

## Casos de uso
- Utilizador aloja o Atlas Personal gratuito para chat + notas + IA.
- Loja compra o Business e adiciona faturação avançada.
- Empresa multi-filial subscreve sync na Cloud.

## Fluxos
Aquisição Business → ativação de licença → validação periódica com graça offline.
Upgrade desde Personal. Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Gestão comercial restrita a administradores. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
`/license`, `/billing`, `/marketplace`. Módulos Business protegidos por licença.
Ver [08 — API](08_API.md).

## Modelo de dados
Licença, Edição, Módulo, Subscrição, Faturação. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Painel de licenças e subscrições (Business). Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Validação de licença resistente a adulteração; dados de faturação protegidos.
Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Freemium/edições intermédias.
- Programa de parceiros/revendedores e módulos da comunidade.

## Notas
Este documento faz parte da documentação mestre do Projeto Atlas.
