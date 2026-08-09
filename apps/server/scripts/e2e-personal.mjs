// End-to-end verification of the Personal (open-source) core, via Chromium+CDP.
// Usage: node e2e-personal.mjs <base-url> <cdp-port> <screenshot-dir>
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
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (res.exceptionDetails) throw new Error(`evaluate: ${JSON.stringify(res.exceptionDetails)}`);
  return res.result?.value;
}
async function waitFor(expression, sessionId, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(expression, sessionId)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timed out waiting for: ${expression}`);
}
async function screenshot(name, sessionId) {
  const res = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  fs.writeFileSync(path.join(shotDir, name), Buffer.from(res.data, 'base64'));
  console.log(`[shot] ${name}`);
}
const SET_INPUT = `
function setInput(el, value) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}`;

const version = await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then((r) => r.json());
ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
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
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  return sessionId;
}

// 1. admin bootstrap through the UI
const page = await openPage(base);
await waitFor(`!!document.querySelector('input[autocomplete="username"]')`, page);
await evaluate(
  `${SET_INPUT}
   setInput(document.querySelector('input[autocomplete="username"]'), 'samu');
   setInput(document.querySelector('input[autocomplete="current-password"]'), 'e2e-password-1');
   const chk = document.querySelector('input[type="checkbox"]');
   if (chk && !chk.checked) chk.click();
   document.querySelector('button[type="submit"]').click();
   true`,
  page,
);
await waitFor(`!!document.querySelector('.sidebar')`, page);
console.log('[ok] admin bootstrap plus login through the UI');

// 2. personal modules only in the navigation
const nav = await evaluate(
  `[...document.querySelectorAll('.sidebar .nav-item')].map((b) => b.textContent.trim()).join('|')`,
  page,
);
console.log(`[ok] navigation: ${nav}`);
if (/POS|Products|Customers/.test(nav)) throw new Error('the Personal core must not show business modules');
if (!/Chat/.test(nav) || !/Files/.test(nav) || !/Services/.test(nav)) throw new Error('personal modules are missing');

// 3. WebSocket connected + realtime chat between two windows
await waitFor(`!!document.querySelector('.status-dot.online')`, page);
console.log('[ok] WebSocket connected');

const login = await fetch(`${base}/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'samu', password: 'e2e-password-1', device_name: 'e2e' }),
}).then((r) => r.json());
const authHeaders = { 'content-type': 'application/json', authorization: `Bearer ${login.token}` };
await fetch(`${base}/chat/channels`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ name: 'general' }) });

await evaluate(`[...document.querySelectorAll('.nav-item')].find((b) => b.textContent.trim() === 'Chat').click(); true`, page);
await waitFor(`[...document.querySelectorAll('.nav-item')].some((b) => b.textContent.includes('general'))`, page);
await evaluate(`[...document.querySelectorAll('.nav-item')].find((b) => b.textContent.includes('general')).click(); true`, page);

const page2 = await openPage(base);
await waitFor(`!!document.querySelector('.sidebar')`, page2);
await waitFor(`[...document.querySelectorAll('.nav-item')].some((b) => b.textContent.includes('general'))`, page2);
await evaluate(`[...document.querySelectorAll('.nav-item')].find((b) => b.textContent.includes('general')).click(); true`, page2);
await evaluate(
  `${SET_INPUT}
   setInput(document.querySelector('.chat-compose input'), 'Hello in realtime — Personal!');
   document.querySelector('.chat-compose button').click();
   true`,
  page2,
);
await waitFor(`document.body.textContent.includes('Hello in realtime — Personal!')`, page);
console.log('[ok] the message reached the other window over the WebSocket');
await screenshot('40-personal.png', page);

console.log('E2E-PERSONAL: PASS');
process.exit(0);
