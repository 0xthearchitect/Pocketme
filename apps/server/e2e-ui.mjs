// Verificação end-to-end da Fase 3: conduz a SPA real num Chromium headless via CDP.
// Uso: node e2e-ui.mjs <base-url> <cdp-port> <screenshot-dir>
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const [base, cdpPort, shotDir] = process.argv.slice(2);
let msgId = 0;
const pending = new Map();
let ws;

function send(method, params = {}, sessionId) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

async function evaluate(expression, sessionId) {
  const res = await send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (res.exceptionDetails) throw new Error(`evaluate: ${JSON.stringify(res.exceptionDetails)}`);
  return res.result?.value;
}

async function waitFor(expression, sessionId, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(expression, sessionId)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timeout à espera de: ${expression}`);
}

async function screenshot(name, sessionId) {
  const res = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  fs.writeFileSync(path.join(shotDir, name), Buffer.from(res.data, 'base64'));
  console.log(`[shot] ${name}`);
}

// Preenche inputs controlados pelo React (setter nativo + evento input)
const SET_INPUT = `
function setInput(el, value) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}`;

const version = await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then((r) => r.json());
ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.once('open', resolve);
  ws.once('error', reject);
});
ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  }
});

async function openPage(url) {
  const { targetId } = await send('Target.createTarget', { url });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  return sessionId;
}

// ---------- 1. Login com bootstrap do admin pela UI ----------
const page = await openPage(base);
await waitFor(`!!document.querySelector('input[autocomplete="username"]')`, page);
await screenshot('01-login.png', page);

await evaluate(
  `${SET_INPUT}
   setInput(document.querySelector('input[autocomplete="username"]'), 'samu');
   setInput(document.querySelector('input[autocomplete="current-password"]'), 'palavra-passe-1');
   const chk = document.querySelector('input[type="checkbox"]');
   if (!chk.checked) chk.click();
   document.querySelector('button[type="submit"]').click();
   true`,
  page,
);
await waitFor(`!!document.querySelector('.sidebar')`, page);
console.log('[ok] bootstrap admin + login pela UI');
await waitFor(`!!document.querySelector('.status-dot.online')`, page);
console.log('[ok] WebSocket ligado (indicador online)');

// ---------- 2. Seed de catálogo e canal via API (como admin) ----------
const login = await fetch(`${base}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'samu', password: 'palavra-passe-1', device_name: 'e2e' }),
}).then((r) => r.json());
const authHeaders = { 'content-type': 'application/json', authorization: `Bearer ${login.token}` };
const product = await fetch(`${base}/products`, {
  method: 'POST',
  headers: authHeaders,
  body: JSON.stringify({ sku: 'CAFE-1', name: 'Café em grão 1kg', price_cents: 1250, vat_rate: 23 }),
}).then((r) => r.json());
await fetch(`${base}/stock/adjustments`, {
  method: 'POST',
  headers: authHeaders,
  body: JSON.stringify({ product_id: product.id, qty: 10, reason: 'purchase' }),
});
const channel = await fetch(`${base}/chat/channels`, {
  method: 'POST',
  headers: authHeaders,
  body: JSON.stringify({ name: 'geral', topic: 'Canal geral' }),
}).then((r) => r.json());
console.log('[ok] seed: produto + stock + canal');

// ---------- 3. POS: adicionar 2x ao carrinho e finalizar venda ----------
await evaluate(
  `[...document.querySelectorAll('.nav-item')].find((b) => b.textContent.includes('Vendas')).click(); true`,
  page,
);
await waitFor(`!!document.querySelector('.pos-product')`, page);
await evaluate(
  `document.querySelector('.pos-product').click(); document.querySelector('.pos-product').click(); true`,
  page,
);
await waitFor(`document.body.textContent.includes('Finalizar venda')`, page);
await evaluate(
  `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Finalizar venda')).click(); true`,
  page,
);
await waitFor(`!!document.querySelector('.sale-ok')`, page);
const saleText = await evaluate(`document.querySelector('.sale-ok').textContent`, page);
console.log(`[ok] venda pela UI → ${saleText}`);
await screenshot('02-pos-venda.png', page);

// ---------- 4. Chat em tempo real entre duas janelas ----------
await evaluate(
  `[...document.querySelectorAll('.nav-item')].find((b) => b.textContent.trim() === 'Chat').click(); true`,
  page,
);
await waitFor(`[...document.querySelectorAll('.nav-item')].some((b) => b.textContent.includes('geral'))`, page);
await evaluate(
  `[...document.querySelectorAll('.nav-item')].find((b) => b.textContent.includes('geral')).click(); true`,
  page,
);

const page2 = await openPage(base); // mesma sessão localStorage → já autenticada
await waitFor(`!!document.querySelector('.sidebar')`, page2);
await waitFor(`[...document.querySelectorAll('.nav-item')].some((b) => b.textContent.includes('geral'))`, page2);
await evaluate(
  `[...document.querySelectorAll('.nav-item')].find((b) => b.textContent.includes('geral')).click(); true`,
  page2,
);
await evaluate(
  `${SET_INPUT}
   setInput(document.querySelector('.chat-compose input'), 'Olá da janela 2 — em tempo real!');
   document.querySelector('.chat-compose button').click();
   true`,
  page2,
);
await waitFor(
  `document.body.textContent.includes('Olá da janela 2 — em tempo real!')`,
  page,
);
console.log('[ok] mensagem da janela 2 chegou à janela 1 via WebSocket, sem reload');
await screenshot('03-chat-realtime.png', page);

// ---------- 5. Sonda: gating de permissões na UI (cashier) ----------
await fetch(`${base}/users`, {
  method: 'POST',
  headers: authHeaders,
  body: JSON.stringify({ username: 'caixa1', password: 'caixa1-pass-123', role: 'cashier' }),
});
const cashierPage = await openPage(base);
await waitFor(`!!document.querySelector('.sidebar') || !!document.querySelector('input[autocomplete="username"]')`, cashierPage);
await evaluate(`localStorage.removeItem('atlas_token'); location.reload(); true`, cashierPage);
await waitFor(`!!document.querySelector('input[autocomplete="username"]')`, cashierPage);
await evaluate(
  `${SET_INPUT}
   setInput(document.querySelector('input[autocomplete="username"]'), 'caixa1');
   setInput(document.querySelector('input[autocomplete="current-password"]'), 'caixa1-pass-123');
   document.querySelector('button[type="submit"]').click();
   true`,
  cashierPage,
);
await waitFor(`!!document.querySelector('.sidebar')`, cashierPage);
const cashierNav = await evaluate(
  `[...document.querySelectorAll('.sidebar .nav-item')].map((b) => b.textContent.trim()).join('|')`,
  cashierPage,
);
console.log(`[ok] nav do cashier: ${cashierNav}`);
if (cashierNav.includes('Wiki')) throw new Error('cashier não devia ver a Wiki');
if (!cashierNav.includes('Vendas')) throw new Error('cashier devia ver o POS');
await screenshot('04-cashier.png', cashierPage);

console.log('E2E-UI: PASS');
process.exit(0);
