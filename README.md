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

## Princípios
- Offline First
- Local First
- API First
- Modular
- Segurança
- IA Local
