# Cloud

## Visão geral
Os **Cloud Services** são a camada **opcional** do Pocketme. Como a plataforma é
*offline-first* e *local-first*, a Cloud nunca é fonte de verdade: serve apenas
sincronização entre dispositivos/filiais, backup remoto, distribuição do
[Marketplace](13_Marketplace.md), licenciamento e atualizações.

## Responsabilidades
- **Sincronização** — replicação eventual entre instâncias locais.
- **Backup** — cópias cifradas fora do local.
- **Licenciamento** — validação de licenças e módulos ativos.
- **Marketplace** — catálogo e entrega de módulos.
- **Atualizações** — distribuição de novas versões.

## Requisitos funcionais
- Sincronizar alterações com resolução de conflitos determinística.
- Realizar e restaurar backups cifrados.
- Validar licenças mesmo com janelas offline (período de graça).

## Requisitos não funcionais
- Zero dependência da Cloud para operação diária.
- Dados cifrados em trânsito e em repouso.
- Tolerância a longos períodos sem ligação.

## Casos de uso
- Loja sincroniza vendas do dia com a sede à noite.
- Restauro de uma instância a partir de backup na Cloud.
- Instalação de um módulo do Marketplace.

## Fluxos
Alteração local → fila de sync → Cloud → outras instâncias.
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Administração de tenant e gestão de licenças. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
`/sync`, `/backup`, `/license`, `/marketplace`, `/updates`. Ver [08 — API](08_API.md).

## Modelo de dados
Registos de sincronização, snapshots de backup, licenças, catálogo de módulos.
Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Painel de administração da conta/tenant. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Cifra ponta-a-ponta dos backups; isolamento por tenant. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
V1: backup + licenciamento. V2: sync multi-instância. V3: federação Enterprise.
Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Sincronização seletiva por módulo.
- Alta disponibilidade multi-região para Enterprise.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
