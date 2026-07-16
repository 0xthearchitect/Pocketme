# Mobile

## Visão geral
O cliente **Mobile** dá acesso ao Pocketme em smartphone/tablet, com ênfase em
operações de campo e consulta rápida. É *offline-first*: guarda dados
localmente e sincroniza com o servidor quando há ligação. Consome a mesma
[API](08_API.md) dos restantes clientes.

## Requisitos funcionais
- POS móvel e consulta de stock/clientes.
- Chat, tarefas e tickets em mobilidade.
- Notificações push de eventos relevantes.
- Leitura de código de barras/QR pela câmara.

## Requisitos não funcionais
- Operação offline com fila de sincronização.
- Consumo eficiente de bateria e dados.
- Arranque rápido e UI adaptada a toque.

## Casos de uso
- Vendedor em feira regista vendas offline.
- Técnico atualiza um ticket no local do cliente.
- Gestor consulta relatórios a partir do telemóvel.

## Fluxos
Ação offline → armazenamento local → sync ao recuperar rede.
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Herdadas do RBAC central; sessão por dispositivo. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
Mesma [API](08_API.md); endpoints de sync e push.

## Modelo de dados
Réplica local parcial + fila de operações pendentes. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Navegação simples, gestos, modo offline visível. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Armazenamento cifrado no dispositivo; bloqueio por PIN/biometria.
Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
V1: consulta + chat/tarefas. V2: POS móvel + scanner. Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Modo quiosque para POS dedicado.
- IA local no dispositivo para consultas rápidas.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
