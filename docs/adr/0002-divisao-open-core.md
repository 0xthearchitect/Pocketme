# ADR-0002 — Divisão open-core em duas repos

- **Estado:** Aceite
- **Data:** 2026-07-15
- **Contexto:** O Pocketme segue um modelo **open-core** ([15 — Modelo Comercial](../15_Modelo_Comercial.md),
  [21 — Edições](../21_Edicoes.md)): o núcleo (**Pocketme**) é
  open-source e gratuito; a gestão de negócio (**Pocketwork**: produtos,
  stock, clientes, vendas/faturação) é paga. Até aqui todo o código vivia num
  só monorepo com os módulos misturados — o código proprietário seria
  distribuído junto com o OSS. É preciso separar fisicamente.

## Decisão

Duas repositórios:
- **`pocketme`** (este repo) — **público, open-source**: plataforma (auth, RBAC,
  auditoria, DB, eventos, WebSocket) + módulos Personal (chat, tarefas, wiki) +
  cliente desktop (Tauri). Sem acesso por browser — `apps/web` é só a
  fonte da UI que o Tauri embebe, nunca é servida por HTTP. É a edição
  Personal, autossuficiente.
- **`pocketwork`** — **privado, proprietário**: overlay que traz o `pocketme`
  como **git submodule** (`core/`) e acrescenta os módulos business.

### Mecanismo (injeção de dependências + overlay)
O core expõe pontos de extensão; o overlay injeta, sem o core conhecer código
proprietário:
- **Servidor**: `buildApp(config, { extraModules, extraMigrations })` em
  `apps/server/src/app.ts`. O core regista `CORE_MODULES` (personal); o overlay
  passa os módulos business e a migração `0003_business.sql`.
- **Web**: registry em `apps/web/src/registry.ts` (`registerModule`/`getModules`);
  o core regista os módulos personal em `modules-personal.tsx`, o overlay os
  business em `modules-business.tsx`.
- **Overlay físico**: o `.gitignore` do core exclui os caminhos dos ficheiros
  business (`apps/server/src/modules/{products,customers,sales}.ts`, etc.); o
  build do overlay copia-os para dentro do tree do core (invisíveis ao git do
  core) e compõe a edição Business com os entrypoints `main.business.ts` /
  `main-business.tsx`.
- **Permissões**: o seed de papéis no core (`0001_core.sql`) só concede
  permissões personal; as business (`products:*`, `sales:*`, …) são concedidas
  pela migração `0003_business.sql` do overlay.

## Alternativas consideradas
- **Monorepo com pasta `ee/` marcada** (estilo GitLab): um só repo, código
  proprietário presente mas licenciado à parte. Rejeitado — o utilizador quis
  o proprietário fora do repo público.
- **Packages npm** (`@pocketme/core` + `@pocketme/business`): fronteira por imports,
  mas ainda num só repo. Menos separação legal do que duas repos.

## Consequências
- O repo público nunca contém código business.
- Trabalhar na Personal faz-se inteiramente neste repo (foco atual).
- O overlay fixa o core num commit (submodule); avançar o core implica
  atualizar o ponteiro do submodule no `pocketwork`.
- Um clone fresco do overlay corre `npm install` no submodule (deps do
  workspace); o `bun --compile` do sidecar business usaria migrações embebidas
  (`extraMigrations`) em vez da pasta.
- **Licença OSS do core: a definir** (decisão pendente). Até lá, o core é
  "todos os direitos reservados" por omissão legal; o overlay é explicitamente
  proprietário (ver o seu `LICENSE`).
