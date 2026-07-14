// Capturas extra do redesign: rail colapsado com tooltip + paleta de pesquisa.
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const [base, cdpPort, shotDir] = process.argv.slice(2);
let msgId = 0;
const pending = new Map();

const version = await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then((r) => r.json());
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  }
});
const send = (method, params = {}, sessionId) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
};
const evaluate = async (expression, s) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s);
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result?.value;
};
const waitFor = async (expr, s, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await evaluate(expr, s)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timeout: ${expr}`);
};
const shot = async (name, s) => {
  const r = await send('Page.captureScreenshot', { format: 'png' }, s);
  fs.writeFileSync(path.join(shotDir, name), Buffer.from(r.data, 'base64'));
  console.log(`[shot] ${name}`);
};
const mouse = (type, x, y, s, extra = {}) =>
  send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra }, s);

const { targetId } = await send('Target.createTarget', { url: base });
const { sessionId: page } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, page);
await send('Runtime.enable', {}, page);
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, page);
await waitFor(`!!document.querySelector('.sidebar')`, page);

// centro de um elemento
const center = async (selector, s) =>
  evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`, s);

// 1. colapsar e pairar sobre "Vendas (POS)" para o tooltip
const collapse = await center('.collapse-btn', page);
await mouse('mousePressed', collapse.x, collapse.y, page);
await mouse('mouseReleased', collapse.x, collapse.y, page);
await new Promise((r) => setTimeout(r, 400));
const pos = await center('.nav-item[data-tip="Vendas (POS)"]', page);
await mouse('mouseMoved', pos.x, pos.y, page);
await new Promise((r) => setTimeout(r, 400));
await shot('30-rail-tooltip.png', page);

// 2. abrir a paleta e pesquisar
const search = await center('.search-trigger', page);
await mouse('mousePressed', search.x, search.y, page);
await mouse('mouseReleased', search.x, search.y, page);
await waitFor(`!!document.querySelector('.palette input')`, page);
await send('Input.insertText', { text: 'caf' }, page);
await new Promise((r) => setTimeout(r, 500));
await shot('31-paleta.png', page);

console.log('EXTRA-SHOTS: OK');
process.exit(0);
