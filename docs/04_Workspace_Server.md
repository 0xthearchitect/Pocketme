# Workspace Server

## Visão geral
O **Workspace Server** é o núcleo de produtividade e colaboração do Pocketme.
Reúne comunicação, conhecimento e gestão de trabalho: chat, wiki, projetos,
tarefas, tickets, emails, calendário, cofre de passwords e documentação. Corre
localmente e expõe tudo pela [API](08_API.md).

## Módulos
- **Chat** — canais e mensagens diretas, em tempo real.
- **Wiki** — base de conhecimento com páginas e ligações.
- **Projetos** — projetos com marcos, membros e progresso.
- **Tarefas** — quadros/kanban, atribuições, prazos.
- **Tickets** — pedidos de suporte com estados e SLAs.
- **Emails** — caixa de correio integrada.
- **Calendário** — eventos, reuniões, disponibilidade.
- **Password Vault** — cofre cifrado de credenciais partilhadas.
- **Documentação** — ficheiros e documentos versionados.

## Requisitos funcionais
- Comunicar em tempo real e offline com sincronização posterior.
- Organizar trabalho em projetos, tarefas e tickets.
- Gerir conhecimento em wiki e documentação pesquisável.
- Guardar credenciais de forma cifrada e partilhada por equipa.

## Requisitos não funcionais
- Baixa latência no chat.
- Pesquisa rápida sobre wiki, docs e mensagens (ver [RAG](11_RAG.md)).
- Cifra forte no Password Vault.
- **Mensagens cifradas ponta-a-ponta (E2EE) e mTLS mesmo em LAN/P2P**, para
  resistir a interceção/MITM na rede local. Ver [14 — Segurança](14_Seguranca.md#comunicação-segura-na-rede-local-anti-mitm).

## Casos de uso
- Equipa abre um projeto, cria tarefas e comunica no chat associado.
- Cliente abre um ticket que gera notificação e SLA.
- Documento da wiki é indexado e respondido pela [IA](10_IA.md).

## Fluxos
Ticket → tarefa → projeto → documentação. Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Papéis: Membro, Gestor de projeto, Agente de suporte, Administrador.
Acesso ao Vault por grupo. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
`/chat`, `/wiki`, `/projects`, `/tasks`, `/tickets`, `/mail`, `/calendar`,
`/vault`, `/docs`. Ver [08 — API](08_API.md).

## Modelo de dados
Entidades: Canal, Mensagem, PáginaWiki, Projeto, Tarefa, Ticket, Email, Evento,
SegredoVault, Documento. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Navegação unificada entre módulos de trabalho. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Vault com cifra dedicada e controlo de acesso granular. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
MVP: Chat + Tarefas + Wiki. V1+: Tickets, Calendário, Vault, Emails.
Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Automação de tarefas por [Agentes](12_Agentes.md).
- Resumo automático de conversas e reuniões.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
