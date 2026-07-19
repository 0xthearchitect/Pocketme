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

### App desktop fora de Linux
`npm run dev:desktop` / `npm run build:desktop` correm nativamente no SO
(nunca em Docker — precisam de uma janela real). O nome do binário do
sidecar e o formato do instalador (`nsis`/`msi` no Windows, `deb`/`rpm` no
Linux, `dmg`/`app` no macOS) são resolvidos automaticamente a partir do SO
onde o build corre, sem passos extra por plataforma. Windows tem um guia
dedicado abaixo por ser o caso testado e mais cheio de pré-requisitos; em
macOS o equivalente é `xcode-select --install` (Xcode Command Line Tools)
em vez do Visual Studio Build Tools — o resto (Node 20, Bun, `rustup`) é
igual.

### Ligar a partir de outro dispositivo na rede (LAN)

A app desktop arranca o servidor como sidecar numa **porta fixa, 8722**, à
escuta em **todas as interfaces** (`0.0.0.0`) — de propósito, para que
outros PCs/dispositivos da mesma rede local possam ligar ao mesmo servidor.

No dispositivo que corre o servidor (o "host"):
1. Descobre o IP do host na LAN — está no cartão **Network** do Dashboard
   (ex. `wlan0 192.168.1.79`), ou via `ip addr` (Linux) / `ipconfig`
   (Windows).

No dispositivo que se quer ligar (outro PC com a app Pocketme):
2. No ecrã de login, no campo **Server**, põe `http://<ip-do-host>:8722`
   (ex. `http://192.168.1.79:8722`).
3. Faz login com uma conta que **já exista** nesse servidor — o botão diz
   "Create and sign in" apenas quando o username indicado ainda não existe;
   com um username existente, autentica em vez de criar.

Notas:
- O IP costuma ser atribuído por DHCP e **pode mudar** ao reiniciar o
  router ou o host. Se um dia deixar de ligar, confirma o IP atual no
  cartão Network. (Para um endereço estável, reserva o IP no router ou usa
  o hostname do host.)
- "Server unreachable" / "Failed to fetch" a partir de outro dispositivo
  significa quase sempre que o servidor não está alcançável na rede: IP
  errado/mudou, host desligado, ou uma **firewall no host** a bloquear a
  porta 8722 (o Pocketme em si já escuta em `0.0.0.0`, mas a firewall do SO
  é uma camada à parte — no Windows, autoriza a app na Firewall do Windows
  Defender; no Linux, `firewalld`/`ufw` se estiverem ativos).
- O acesso é protegido por login (password + token). Ainda assim, isto
  expõe o servidor a toda a rede local — usa-o em redes de confiança.

## Windows — passo a passo

Testado numa instalação real. Todos os comandos são PowerShell, correndo
na raiz do repo (`C:\Users\<utilizador>\Pocketme` ou equivalente).

**1. Node 20.x — não uma versão recente qualquer.** `npm install` na raiz
instala as dependências de todos os workspaces numa só vez, incluindo o
`better-sqlite3` do `apps/server`; em Node 24+ isso falha a instalar (sem
prebuild disponível) e cai para compilar via `node-gyp`, que por sua vez
precisa do mesmo toolset C++ do Rust — e num teste real em Windows o
`node-gyp` não detetou esse toolset mesmo depois de instalado. Evita o
problema todo instalando Node 20 à parte:
```powershell
# instala o gestor de versões (uma vez só)
winget install CoreyButler.NVMforWindows
# fecha e reabre o terminal, depois:
nvm install 20
nvm use 20
node -v          # tem de mostrar 20.x
```

**2. Bun** (compila o sidecar do servidor):
```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
# fecha e reabre o terminal, depois:
bun --version
```

**3. Rust + o toolset C++ do Visual Studio** (o Cargo precisa do
`link.exe`/Windows SDK para gerar o `.exe` — sem isto o `tauri build`/`tauri
dev` falha com `error: linker link.exe not found`, mesmo com o Rust já
instalado):
```powershell
winget install Rustlang.Rustup
```
Depois, à mão (não há flag de `winget` que garanta o workload certo):
1. Abre o **"Visual Studio Installer"** (menu Iniciar — não é o "Visual
   Studio Code", são produtos diferentes).
2. No cartão **"Visual Studio Build Tools 2022"**, clica **"Modificar"**
   (não "Iniciar"). Se o cartão não existir, instala primeiro os
   [Build Tools for Visual Studio](https://visualstudio.microsoft.com/pt/downloads/#build-tools-for-visual-studio-2022).
3. Separador **"Cargas de trabalho"** → marca **"Desenvolvimento para
   ambiente de trabalho com C++"**.
4. No painel da direita, confirma que ficam marcados: **"MSVC v143 - VS
   2022 C++ x64/x86 build tools (Latest)"** e um **Windows SDK** (10 ou 11).
5. Clica no botão azul **"Modificar"** (canto inferior direito) — é este
   clique que efetivamente descarrega/instala (uns 4-7 GB); só marcar as
   caixas não basta. Deixa a barra de progresso chegar ao fim sem fechar.
6. Fecha e reabre o terminal. Confirma que o componente ficou instalado:
   ```powershell
   Get-ChildItem "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC"
   ```
   Tem de listar pelo menos uma pasta com número de versão lá dentro — se
   vier vazio, o passo 5 não chegou a correr até ao fim.

**4. Instalar as dependências do repo** (com Node 20 já ativo — `nvm use
20` se abriste um terminal novo):
```powershell
git pull
Remove-Item -Recurse -Force node_modules -ErrorAction SilentlyContinue   # só se já tentaste instalar noutra versão de Node antes
npm install
```
Se `npm install` falhar a meio (nomeadamente no `better-sqlite3`), o resto
da árvore de dependências fica incompleto — é por isso que depois pode
aparecer `'tauri' is not recognized as an internal or external command`:
o `node_modules\.bin\tauri.cmd` nunca chegou a ser criado, não é um
problema do Tauri em si. Corrigir a causa (Node 20) e repetir o `npm
install` resolve.

**5. Correr / compilar:**
```powershell
npm run dev                    # só o servidor, http://127.0.0.1:8080

# app desktop em dev — dois terminais separados, o tauri.conf.json não
# arranca o Vite sozinho (sem beforeDevCommand):
npm run dev -w @pocketme/web   # terminal 1 — Vite em http://localhost:5173
npm run dev:desktop            # terminal 2 — janela Tauri

npm run build:desktop          # build de release completo (web → sidecar → instalador)
```
`build:desktop` produz o sidecar em
`apps\desktop\src-tauri\binaries\pocketme-server-x86_64-pc-windows-msvc.exe`
e o instalador em `apps\desktop\src-tauri\target\release\bundle\`
(`nsis\` e/ou `msi\`, conforme o que o Tauri detetar disponível). Sem
certificado de assinatura de código, o instalador vai disparar o aviso do
SmartScreen ("Windows protegeu o seu PC") — normal para builds sem
assinatura, não é um erro de build.

## Princípios
- Offline First
- Local First
- API First
- Modular
- Segurança
- IA Local
