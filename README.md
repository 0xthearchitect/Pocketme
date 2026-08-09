# Pocketme

[![CI](https://github.com/0xthearchitect/Pocketme/actions/workflows/ci.yml/badge.svg)](https://github.com/0xthearchitect/Pocketme/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

## Goal
A hybrid, offline-first, modular and extensible operating platform for small and
medium companies.

## Structure
See the remaining documents for the functional and technical specification.

- `apps/server` — the platform (auth, RBAC, audit, events, WebSocket) plus the
  Personal modules (chat, files, services)
- `apps/web` — the UI source (React/Vite); it compiles into the desktop app (the
  main client) and can optionally be served to a normal browser — see
  **Settings → Browser access** (off by default)
- `apps/desktop` — the desktop client (Tauri), which embeds the server as a
  sidecar
- `docs/` — the specification; `docs/adr/` — architecture decisions

## Editions and licence
An **open-core** model across two repositories (see
[ADR-0002](docs/adr/0002-open-core-split.md)):
- **This repo (`pocketme`) is Pocketme** — open-source and free, under the
  [MIT](LICENSE) licence.
- **Pocketwork** (products, stock, sales, invoicing) lives in a private
  `pocketwork` repository, as a proprietary overlay on top of this core.

## Running (Personal)
```bash
npm install
npm run dev                    # the server only, http://127.0.0.1:8080
npm run build:desktop          # the full desktop app (web → sidecar → Tauri)
```

### Docker (dev and tests)
`better-sqlite3` ships native binaries per Node version, and on a host running a
very recent Node there may be no prebuild available. `docker-compose.yml` pins
Node 20 so the server and tests run regardless of the host's version:
```bash
docker compose up server                 # dev server with hot reload
docker compose run --rm server npm test  # the test suite
```
This is only for developing and testing `apps/server`. It doesn't replace the
desktop (Tauri) build, which needs a real OS window and therefore never runs
inside the container.

### The desktop app outside Linux
`npm run dev:desktop` and `npm run build:desktop` run natively on the OS, never
in Docker, since they need a real window. The sidecar binary's name and the
installer format (`nsis`/`msi` on Windows, `deb`/`rpm` on Linux, `dmg`/`app` on
macOS) are resolved automatically from whichever OS runs the build, with no
per-platform steps. Windows has a dedicated guide below, being the case tested
and the one with the most prerequisites; on macOS the equivalent is
`xcode-select --install` (the Xcode Command Line Tools) instead of the Visual
Studio Build Tools — everything else (Node 20, Bun, `rustup`) is the same.

### Connecting from another device on the network (LAN)

The desktop app starts the server as a sidecar on a **fixed port, 8722**,
listening on **every interface** (`0.0.0.0`) — deliberately, so other computers
and devices on the same local network can connect to the same server.

On the device running the server (the "host"):
1. Find the host's LAN IP — it's on the Dashboard's **Network** card (for
   example `wlan0 192.168.1.79`), or via `ip addr` (Linux) / `ipconfig`
   (Windows).

On the device that wants to connect (another computer with the Pocketme app):
2. On the login screen, in the **Server** field, enter
   `http://<host-ip>:8722` (for example `http://192.168.1.79:8722`).
3. Sign in with an account that **already exists** on that server — the button
   reads "Create and sign in" only when the username given doesn't exist yet;
   with an existing username it authenticates instead of creating.

Instead of the IP, the **Server** field accepts a **name** and a hand-typed
address: there's no need to write `http://` or the port — `my-server.local`,
`workshop` or `192.168.1.70` all work (`http://…:8722` is assumed). The addresses
this server is reachable on are listed in **Settings → This server** (the plain
name for Windows, `<name>.local` for Apple, mobile and Linux, and the IP for any
device), each with a **Copy** button. The name is changed there in the **Network
name** field. For *when* each form works, see
[Advanced network configuration](#advanced-network-configuration-name-resolution).

Notes:
- The IP is usually assigned by DHCP and **can change** when the router or the
  host restarts. If it stops connecting one day, check the current IP on the
  Network card. (For a stable address, reserve the IP on the router or use the
  host's hostname.)
- "Server unreachable" or "Failed to fetch" from another device almost always
  means the server isn't reachable on the network: a wrong or changed IP, the
  host switched off, or a **firewall on the host** blocking port 8722. On
  **Windows**, Pocketme's installer already opens the necessary firewall ports
  automatically (see the advanced subsection) — but only if you install through
  the installer (`…-setup.exe`), with UAC, rather than running the loose `.exe`
  from the `target` folder. On **Linux**, check `firewalld` or `ufw` if they're
  active.
- Access is protected by a login (password plus token). Even so, this exposes
  the server to the whole local network — use it on networks you trust.

### Advanced network configuration (name resolution)

The IP always works, but it changes with DHCP and is tedious to dictate.
Pocketme tries to let you connect by **name** — but on a local network **there is
no single name that resolves on every OS without configuration**: each system
speaks its own discovery protocol, and they don't understand each other. So the
server can be found by name on each device, Pocketme answers over **two routes at
once** (both start automatically with the server):

| Route | Covers natively | Name to type |
|---|---|---|
| **mDNS** (`.local`) | macOS, iOS, Android, Linux **with nss-mdns** | `<name>.local` |
| **LLMNR** | Windows (on by default) | `<name>` (plain) |
| — | any device, depending on nothing | the **IP** |

The `<name>` is set in **Settings → This server → Network name** (defaulting to
the machine's hostname). All three copyable addresses are in that same panel.

**Firewall (Windows, automatic).** The server runs as a child process, and the
Windows firewall **silently** blocks inbound traffic to background processes,
without even showing the "Allow access?" prompt. Pocketme's **NSIS installer**
therefore adds the inbound rules for **TCP 8722** (the server), **UDP 5353**
(mDNS) and **UDP 5355** (LLMNR) by itself, and removes them on uninstall.
Requirements: install through the **installer** (`Pocketme_*-setup.exe`),
choosing **"for all users"** (that's what runs elevated and can create the
rules) — opening the loose `.exe` from `target/release` does **not** apply them.
To check or create them by hand, in an administrator `cmd`:
```cmd
netsh advfirewall firewall show rule name="Pocketme Server"
```

**Per client — what each OS needs (or doesn't) to resolve the name:**

- **Windows** — nothing. It resolves the **plain name** (`<name>`) out of the
  box, via LLMNR. Not `.local`, which would need Apple's Bonjour (not
  recommended).
- **macOS / iOS** — nothing. They resolve `<name>.local` (mDNS/Bonjour) out of
  the box.
- **Android** — nothing. Recent versions resolve `<name>.local` (mDNS).
- **Linux (any distribution)** — needs **`nss-mdns`** enabled (see below). It's
  the only client that requires a step, and only once.

**Linux client → resolving `.local` (nss-mdns).** This applies to **every
distribution**, not just Arch; only the package manager changes. Having Avahi
running **isn't enough**: `avahi-resolve -n x.local` works because it talks to
Avahi directly, but ordinary applications — including the Pocketme window —
resolve names through **NSS** (`getaddrinfo`), and NSS only reaches Avahi with
**`nss-mdns`** installed *and* enabled in `/etc/nsswitch.conf`.

1. Install Avahi plus nss-mdns and make sure the daemon is running (pick your
   distribution):

   | Distribution | Install |
   |---|---|
   | Arch / Manjaro | `sudo pacman -S avahi nss-mdns` |
   | Debian / Ubuntu / Mint / Pop!_OS | `sudo apt install avahi-daemon libnss-mdns` |
   | Fedora / RHEL / CentOS | `sudo dnf install avahi nss-mdns` |
   | openSUSE | `sudo zypper install avahi nss-mdns` |
   | Alpine | `sudo apk add avahi nss-mdns` |

   ```bash
   sudo systemctl enable --now avahi-daemon
   ```
   Note: on **Debian and Ubuntu**, `libnss-mdns` usually edits `nsswitch.conf`
   itself during installation — if step 3 already resolves, skip step 2.

2. Edit `/etc/nsswitch.conf` and, on the `hosts:` line, put `mdns4_minimal
   [NOTFOUND=return]` **before** `resolve`/`dns`:
   ```
   hosts: mymachines mdns4_minimal [NOTFOUND=return] resolve [!UNAVAIL=return] files myhostname dns
   ```
3. Check it (this command uses NSS, just as the app does):
   ```bash
   getent hosts <name>.local     # should return the server's IP
   ```
   If `avahi-resolve` returns the IP but `getent hosts` doesn't, it really is
   `nss-mdns` that's missing from step 2.

After this, `<name>.local` connects in the app. **Without** this setup, use the
**IP** on Linux (zero configuration).

**A truly global name (optional, power user).** For *the same* name to resolve
everywhere without touching each client, the route is a **DNS record on the
router** (many routers, or a Pi-hole/dnsmasq, let you map `pocketme` to the
server's IP) — from then on every device resolves that name through the
network's DNS, with no `.local` and no OS dependency. For access *outside* the
local network, that would be a mesh such as Tailscale or WireGuard — beyond the
scope of this section.

## Windows — step by step

Tested on a real installation. Every command is PowerShell, run from the repo
root (`C:\Users\<user>\Pocketme` or equivalent).

**1. Node 20.x — not just any recent version.** `npm install` at the root
installs every workspace's dependencies in one pass, including `apps/server`'s
`better-sqlite3`; on Node 24 and above that fails to install (no prebuild
available) and falls back to compiling through `node-gyp`, which in turn needs
the same C++ toolset as Rust — and in a real test on Windows, `node-gyp` didn't
detect that toolset even after it was installed. Avoid the whole problem by
installing Node 20 separately:
```powershell
# install the version manager (once)
winget install CoreyButler.NVMforWindows
# close and reopen the terminal, then:
nvm install 20
nvm use 20
node -v          # must show 20.x
```

**2. Bun** (compiles the server sidecar):
```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
# close and reopen the terminal, then:
bun --version
```

**3. Rust plus the Visual Studio C++ toolset** (Cargo needs `link.exe` and the
Windows SDK to produce the `.exe`; without it `tauri build` and `tauri dev` fail
with `error: linker link.exe not found`, even with Rust already installed):
```powershell
winget install Rustlang.Rustup
```
Then, by hand (no `winget` flag guarantees the right workload):
1. Open the **"Visual Studio Installer"** (from the Start menu — not "Visual
   Studio Code", which is a different product).
2. On the **"Visual Studio Build Tools 2022"** card, click **"Modify"** (not
   "Launch"). If the card isn't there, first install the
   [Build Tools for Visual Studio](https://visualstudio.microsoft.com/downloads/#build-tools-for-visual-studio-2022).
3. In the **"Workloads"** tab, tick **"Desktop development with C++"**.
4. In the right-hand pane, confirm that **"MSVC v143 - VS 2022 C++ x64/x86 build
   tools (Latest)"** and a **Windows SDK** (10 or 11) are ticked.
5. Click the blue **"Modify"** button (bottom right) — that click is what
   actually downloads and installs (some 4-7 GB); ticking the boxes alone isn't
   enough. Let the progress bar finish without closing it.
6. Close and reopen the terminal. Confirm the component installed:
   ```powershell
   Get-ChildItem "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC"
   ```
   It must list at least one folder with a version number. If it comes back
   empty, step 5 didn't run to completion.

**4. Install the repo's dependencies** (with Node 20 active — `nvm use 20` if
you opened a new terminal):
```powershell
git pull
Remove-Item -Recurse -Force node_modules -ErrorAction SilentlyContinue   # only if you already tried installing under another Node version
npm install
```
If `npm install` fails part-way (typically on `better-sqlite3`), the rest of the
dependency tree is left incomplete — which is why `'tauri' is not recognized as
an internal or external command` may appear afterwards: `node_modules\.bin\tauri.cmd`
was never created. It isn't a problem with Tauri itself. Fixing the cause
(Node 20) and repeating `npm install` resolves it.

**5. Run and build:**
```powershell
npm run dev                    # the server only, http://127.0.0.1:8080

# the desktop app in dev — two separate terminals, since tauri.conf.json
# doesn't start Vite itself (there's no beforeDevCommand):
npm run dev -w @pocketme/web   # terminal 1 — Vite at http://localhost:5173
npm run dev:desktop            # terminal 2 — the Tauri window

npm run build:desktop          # a full release build (web → sidecar → installer)
```
`build:desktop` produces the sidecar at
`apps\desktop\src-tauri\binaries\pocketme-server-x86_64-pc-windows-msvc.exe`
and the installer in `apps\desktop\src-tauri\target\release\bundle\`
(`nsis\` and/or `msi\`, depending on what Tauri finds available). Without a
code-signing certificate the installer will trigger the SmartScreen warning
("Windows protected your PC") — normal for unsigned builds, and not a build
error.

## Principles
- Offline First
- Local First
- API First
- Modular
- Security
- Local AI
