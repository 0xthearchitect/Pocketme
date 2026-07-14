---
name: verify
description: Verificar o Atlas Server end-to-end — arrancar o servidor real e conduzir a API com curl.
---

# Verificar o Atlas Server

Superfície: API HTTP (`apps/server`). Não há UI ainda.

## Arrancar

```bash
cd apps/server
ATLAS_EDITION=business ATLAS_PORT=8091 ATLAS_DB=/tmp/atlas-e2e.db npx tsx src/main.ts &
curl -s http://127.0.0.1:8091/health   # {"status":"ok","edition":"business",...}
```

Env úteis: `ATLAS_EDITION=personal|business`, `ATLAS_PORT`, `ATLAS_DB` (aceita
`:memory:`), `ATLAS_RATE_LIMIT=off` (para sondas repetidas de login).

## Fluxo canónico

1. `POST /auth/register` `{username,password}` — só funciona com 0 utilizadores (bootstrap admin).
2. `POST /auth/login` → `{token}`; usar `Authorization: Bearer <token>`.
3. `POST /products` → `POST /stock/adjustments` (qty +N) → `POST /sales` `{lines:[{product_id,qty}]}`.
4. Confirmar: `GET /stock` desceu; `GET /audit` tem `sale.create`; número `FT <ano>/<seq>`.
5. Workspace: `POST /wiki`, `POST /chat/channels`, mensagens.

## UI (apps/web)

A SPA é servida pelo servidor em `/` (precisa de `npm run build -w @atlas/web`
primeiro). Verificação GUI completa sem dependências novas — Chromium do
sistema via CDP:

```bash
chromium --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/chrome-prof about:blank &
cd apps/server && node e2e-ui.mjs http://127.0.0.1:8093 9333 /tmp/shots
```

O guião `apps/server/e2e-ui.mjs` conduz: bootstrap admin pela UI → indicador
WS online → venda no POS → chat em tempo real entre 2 janelas → gating RBAC
do cashier. Termina com `E2E-UI: PASS`.

⚠️ `pkill -f` num comando composto que contenha o padrão mata o próprio shell
(exit 144 sem output) — usar `pkill -f '[t]sx src/main'` em chamada separada.

## Gotchas

- Edição `personal` responde 404 nas rotas business (`/products`, `/sales`) — é o gating esperado, não um bug.
- Rate limit do login: 30/min → 429 depois disso; desligar com `ATLAS_RATE_LIMIT=off`.
- Sessões vivem na BD: o token sobrevive a restart do servidor (comportamento correto).
- OpenAPI navegável em `/docs`, JSON em `/docs/json`.
