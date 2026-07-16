# Desktop

## Visão geral
O cliente **Desktop** é a interface principal para operação intensiva:
back-office, POS de balcão, gestão de projetos e uso do assistente de
[IA](10_IA.md). Funciona em Windows/macOS/Linux, *offline-first*, ligando-se a
um [Business Server](03_Business_Server.md)/[Workspace Server](04_Workspace_Server.md)
local pela [API](08_API.md).

## Requisitos funcionais
- Acesso completo a todos os módulos ativos.
- POS de balcão com periféricos (impressora, gaveta, leitor).
- Trabalho offline com sincronização automática.
- Assistente de IA integrado.

## Requisitos não funcionais
- Desempenho estável com grandes volumes de dados.
- Integração com hardware local.
- Atualizações automáticas.

## Casos de uso
- Operador usa o POS ligado a impressora fiscal.
- Gestor analisa relatórios e gere projetos.
- Utilizador pergunta à IA sobre os seus dados.

## Fluxos
Cliente Desktop ↔ servidor local ↔ (opcional) [Cloud](05_Cloud.md).
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
RBAC central; múltiplos perfis por posto. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
Mesma [API](08_API.md); descoberta do servidor local na rede.

## Modelo de dados
Cache local + sincronização com o servidor. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Densa e produtiva, atalhos de teclado, multi-janela. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Sessão autenticada; dados em cache cifrados. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
MVP: back-office + POS. V1+: IA integrada e periféricos. Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Extensões/plugins locais via [Marketplace](13_Marketplace.md).
- Modo multi-empresa.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
