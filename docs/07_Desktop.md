# Desktop

## Visão geral
O cliente **Desktop** é a interface principal para operação intensiva:
back-office, POS de balcão, gestão de projetos e uso do assistente de
[IA](10_IA.md). Funciona em Windows/macOS/Linux, *offline-first*, ligando-se a
um [Business Server](03_Business_Server.md)/[Workspace Server](04_Workspace_Server.md)
local pela [API](08_API.md). É o único cliente que existe hoje — não há
acesso por browser (ver [21 — Edições](21_Edicoes.md)).

## Implementado (Personal, hoje)
- **Widget "pocket"** — janela sem decorações, redimensionável, que vive na
  bandeja do sistema; sidebar + cartões do módulo aberto, tudo na mesma
  janela (o Wayland não deixa uma app saber/definir a posição de duas
  janelas próprias, por isso não há duas). Ver `apps/desktop`.
- **Sidecar** — a app arranca e embute o próprio [Workspace Server](04_Workspace_Server.md)
  (binário `bun --compile`, porta fixa 8722, BD no diretório de dados da app).
- **Quota de disco** — teto configurável (Settings) de quanto o Pocketme pode
  ocupar da máquina; ao atingi-lo o servidor recusa escrever (mas continua a
  deixar ler e apagar). Ver [09 — Base de Dados](09_Base_de_Dados.md).
- **Notificações nativas do SO** — uma mensagem de chat que chega com a
  janela sem foco dispara uma notificação do sistema
  (`tauri-plugin-notification`).
- Chat, Tarefas, Wiki e gestão de utilizadores, todos em tempo real.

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
MVP (Personal, feito): widget pocket + sidecar + chat/tarefas/wiki em tempo
real + quota de disco + notificações nativas. MVP (Business): back-office +
POS. V1+: IA integrada e periféricos. Ver [16 — Roadmap](16_Roadmap.md).

## Rede: ligar por nome, não por IP
O sidecar escuta em `0.0.0.0:8722` (todas as interfaces), para outros
dispositivos da LAN ligarem ao mesmo servidor. Além do IP, deixa-se encontrar
por um **nome**: responde em **mDNS** (`<nome>.local`, para macOS/iOS/Android/
Linux+Avahi — `core/mdns.ts`) e em **LLMNR** (nome simples, nativo do Windows —
`core/llmnr.ts`) ao mesmo tempo, porque não existe um nome único que resolva em
todos os SOs sem configuração de rede. O nome (default: hostname da máquina)
edita-se em **Definições → This server**, que também mostra os três endereços
copiáveis (nome simples, `.local`, IP). No Windows, o instalador abre as portas
na firewall automaticamente (`firewall.nsh`); no cliente Linux, resolver `.local`
exige `nss-mdns`. Guia passo a passo no **README → "Configuração de rede
avançada"**; detalhe de arquitetura no `CLAUDE.md`.

## Melhorias futuras
- Extensões/plugins locais via [Marketplace](13_Marketplace.md).
- Modo multi-empresa.
- Nome de rede global sem config por-cliente: registo DNS no router, ou mesh
  tipo Tailscale/WireGuard para acesso fora da LAN.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
