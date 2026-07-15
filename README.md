# Projeto Atlas

## Objetivo
Construir uma plataforma operacional híbrida, offline-first, modular e extensível para PMEs.

## Estrutura
Ver os restantes documentos para a especificação funcional e técnica.

- `apps/server` — plataforma + módulos Personal (chat, tarefas, wiki)
- `apps/web` — cliente web (SPA)
- `apps/desktop` — cliente desktop (Tauri) que embute o servidor
- `docs/` — especificação; `docs/adr/` — decisões de arquitetura

## Edições e licença
Modelo **open-core** em duas repositórios (ver
[ADR-0002](docs/adr/0002-divisao-open-core.md)):
- **Este repo (`atlas`) é o Atlas Personal** — open-source e gratuito.
- **Atlas Business** (produtos, stock, vendas, faturação) vive numa repo
  privada `atlas-business`, como overlay proprietário sobre este core.

> **Licença open-source: a definir.** Até ser fixada, aplica-se o default
> legal (todos os direitos reservados). Ver [15 — Modelo Comercial](docs/15_Modelo_Comercial.md).

## Correr (Personal)
```bash
npm install
npm run build -w @atlas/web   # constrói a SPA
npm run dev                    # servidor em http://127.0.0.1:8080
```

## Princípios
- Offline First
- Local First
- API First
- Modular
- Segurança
- IA Local
