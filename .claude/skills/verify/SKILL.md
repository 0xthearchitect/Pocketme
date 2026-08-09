---
name: verify
description: Verify the Pocketme Server end to end — start the real server and drive the API with curl.
---

# Verifying the Pocketme Server

Surface: the HTTP API (`apps/server`), plus the UI when it's worth driving a
real browser.

## Starting

```bash
cd apps/server
POCKETME_EDITION=business POCKETME_PORT=8091 POCKETME_DB=/tmp/pocketme-e2e.db npx tsx src/main.ts &
curl -s http://127.0.0.1:8091/health   # {"status":"ok","edition":"business",...}
```

Useful env vars: `POCKETME_EDITION=personal|business`, `POCKETME_PORT`,
`POCKETME_DB` (accepts `:memory:`), `POCKETME_RATE_LIMIT=off` (for repeated
login probes), `POCKETME_DOCKER=on` (real containers for the Services module).

## Canonical flow

1. `POST /auth/register` `{username,password}` — only works with 0 users
   (admin bootstrap).
2. `POST /auth/login` → `{token}`; use `Authorization: Bearer <token>`.
3. Business edition: `POST /products` → `POST /stock/adjustments` (qty +N) →
   `POST /sales` `{lines:[{product_id,qty}]}`.
4. Check: `GET /stock` went down, `GET /audit` has `sale.create`, and the
   document number is sequential.
5. Personal: `POST /chat/channels` plus messages, `POST /files/upload`,
   `POST /services`.

## UI (apps/web)

The SPA is served at `/` **only when browser access is enabled** (it's off by
default): `PUT /settings/web {"enabled":true}` with an admin token, after
`npm run build -w @pocketme/web`. A full GUI check needs no new dependencies —
the system Chromium over CDP:

```bash
chromium --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/chrome-prof about:blank &
cd apps/server && node e2e-personal.mjs http://127.0.0.1:8091 9333 /tmp/shots
```

`apps/server/e2e-personal.mjs` drives: admin bootstrap through the UI → the
online WS indicator → personal-only modules in the navigation → realtime chat
between two windows. It ends with `E2E-PERSONAL: PASS`.

⚠️ A `pkill -f` inside a compound command that contains the pattern kills the
shell itself (exit 144 with no output) — use `pkill -f '[t]sx src/main'` in a
separate call.

## Gotchas

- The `personal` edition answers 404 on the business routes (`/products`,
  `/sales`) — that's the expected gating, not a bug.
- Login rate limit: 30/min, then 429; disable it with `POCKETME_RATE_LIMIT=off`.
- Sessions live in the DB, so a token survives a server restart. That's correct.
- OpenAPI is browsable at `/docs`, with JSON at `/docs/json`.
- The Services module only uses real Docker with `POCKETME_DOCKER=on` *and* a
  responding daemon; otherwise it runs a modelled control plane with no
  containers.
