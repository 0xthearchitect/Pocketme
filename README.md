# Projeto Pocketme

## Objetivo
Construir uma plataforma operacional híbrida, offline-first, modular e extensível para PMEs.

## Estrutura
Ver os restantes documentos para a especificação funcional e técnica.

- `apps/server` — plataforma + módulos Personal (chat, tarefas, wiki, ficheiros)
- `apps/web` — código-fonte da UI (React/Vite); compila para dentro da app
  desktop, nunca é servido a um browser
- `apps/desktop` — cliente desktop (Tauri), o único cliente atual — embute o
  servidor como sidecar
- `docs/` — especificação; `docs/adr/` — decisões de arquitetura

## Edições e licença
Modelo **open-core** em duas repositórios (ver
[ADR-0002](docs/adr/0002-divisao-open-core.md)):
- **Este repo (`pocketme`) é o Pocketme** — open-source e gratuito.
- **Pocketwork** (produtos, stock, vendas, faturação) vive numa repo
  privada `pocketwork`, como overlay proprietário sobre este core.

> **Licença open-source: a definir.** Até ser fixada, aplica-se o default
> legal (todos os direitos reservados). Ver [15 — Modelo Comercial](docs/15_Modelo_Comercial.md).

## Correr (Personal)
```bash
npm install
npm run dev                    # só o servidor, http://127.0.0.1:8080
npm run build:desktop          # app desktop completa (web → sidecar → Tauri)
```

### Docker (dev/testes)
`better-sqlite3` tem binários nativos por versão de Node; num host com uma
versão muito recente (ex. Node 24.x) pode não haver prebuild disponível.
`docker-compose.yml` fixa Node 20 para correr o servidor/testes sem
depender da versão instalada no host:
```bash
docker compose up server                 # dev server com hot reload
docker compose run --rm server npm test  # suite de testes
```
Só serve para dev/testes do `apps/server` — não substitui o build da app
desktop (Tauri), que precisa de uma janela real do SO e por isso nunca
corre dentro do container.

### App desktop no Windows/macOS
`npm run dev:desktop` / `npm run build:desktop` correm nativamente no SO
(nunca em Docker). É preciso ter instalados:
- **Rust** via `rustup` (no Windows, com o workload "Desktop development
  with C++" — pré-requisito do Tauri, o Cargo precisa do `link.exe`/Windows
  SDK para gerar o `.exe`).
- **Bun** no `PATH` (usado para compilar o sidecar).
- **Node 20.x** — e não uma versão recente qualquer. `npm install` na raiz
  instala as dependências de todos os workspaces numa só vez, incluindo o
  `better-sqlite3` do `apps/server`; em Node 24 isso falha a instalar (sem
  prebuild para essa versão) e cai para compilar via `node-gyp`, que por
  sua vez precisa do mesmo toolset C++ do Rust — e num teste real em
  Windows o `node-gyp` não detetou o workload mesmo já instalado. A saída
  mais simples é instalar Node 20 à parte com o
  [nvm-windows](https://github.com/coreybutler/nvm-windows)
  (`nvm install 20 && nvm use 20`) — o `better-sqlite3` tem prebuild para
  Node 20 em `win32-x64`, por isso o `node-gyp` nem chega a ser invocado.
  Se já tiveste um `npm install` falhado em Node 24, apaga o `node_modules`
  antes de repetir em Node 20 — uma instalação falhada a meio deixa para
  trás um `node_modules` incompleto (é por isso que `tauri` pode aparecer
  como "not recognized": o `node_modules\.bin\tauri.cmd` nunca chegou a
  ser criado, não é um problema do Tauri em si).

O nome do binário do sidecar e o formato do instalador (`nsis`/`msi` no
Windows, `deb`/`rpm` no Linux, `dmg`/`app` no macOS) são resolvidos
automaticamente a partir do SO onde o build corre — não há passos extra
por plataforma. Como o `tauri.conf.json` não tem `beforeDevCommand`,
`npm run dev -w @pocketme/web` (Vite, porta 5173) tem de correr num
terminal à parte antes/durante o `npm run dev:desktop`. Ver `CLAUDE.md`
para mais detalhe.

## Princípios
- Offline First
- Local First
- API First
- Modular
- Segurança
- IA Local
