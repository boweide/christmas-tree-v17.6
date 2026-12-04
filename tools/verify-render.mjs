// 用无头 Edge(Chromium) 打开本地预览页，收集控制台错误 + 截图，验证页面真的能渲染。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = process.env.URL || 'http://127.0.0.1:8123/';
const OUT = process.env.OUT || 'shot.png';
const PORT = 9333;
const PROFILE = path.resolve('.tmp/edge-profile');

fs.rmSync(PROFILE, { recursive: true, force: true });
fs.mkdirSync(PROFILE, { recursive: true });

const edge = spawn(EDGE, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${PROFILE}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--enable-unsafe-swiftshader',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--window-size=1440,900',
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

let edgeLog = '';
edge.stderr.on('data', (d) => (edgeLog += d.toString()));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitJson(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch (e) { /* not up yet */ }
    await sleep(300);
  }
  throw new Error('devtools not reachable: ' + url);
}

const main = async () => {
  await waitJson(`http://127.0.0.1:${PORT}/json/version`);
  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));

  let id = 0;
  const pending = new Map();
  const logs = [];
  const errors = [];
  const netFail = [];

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled') {
      const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
      logs.push(`[${msg.params.type}] ${text}`);
      if (msg.params.type === 'error') errors.push(text);
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push('EXCEPTION: ' + (d.exception?.description || d.text));
    }
    if (msg.method === 'Log.entryAdded') {
      const e = msg.params.entry;
      logs.push(`[log:${e.level}] ${e.text} ${e.url || ''}`);
      if (e.level === 'error') errors.push(`[network/log] ${e.text} ${e.url || ''}`);
    }
    if (msg.method === 'Network.loadingFailed') {
      netFail.push(`${msg.params.requestId} ${msg.params.errorText} blocked=${msg.params.blockedReason || ''}`);
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Page.navigate', { url: URL_ });
  await sleep(Number(process.env.WAIT || 12000));

  const probe = await send('Runtime.evaluate', {
    expression: `(() => {
      const c = document.querySelector('canvas');
      const gl = c && (c.getContext('webgl2') || c.getContext('webgl'));
      return JSON.stringify({
        title: document.title,
        canvas: c ? [c.width, c.height] : null,
        webgl: !!gl,
        loaderHidden: (() => { const l = document.getElementById('loader'); return l ? getComputedStyle(l).opacity : null; })(),
        threeLoaded: !!(window.THREE || document.querySelector('script[type=importmap]')),
        hint: (document.getElementById('gesture-hint') || {}).textContent,
        camState: window.CAM_STATE || null,
        camMsg: (document.getElementById('cam-msg') || {}).textContent
      });
    })()`,
    returnByValue: true,
  });

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));

  console.log('PROBE ' + probe.result.value);
  console.log('ERRORS ' + JSON.stringify(errors, null, 1));
  console.log('NET_FAIL ' + JSON.stringify(netFail.slice(0, 10), null, 1));
  console.log('LOGS ' + JSON.stringify(logs.slice(0, 40), null, 1));
  ws.close();
  edge.kill();
  if (process.env.DUMP_EDGE) console.log(edgeLog.slice(-2000));
  process.exit(0);
};

main().catch((e) => { console.error('VERIFY_FAILED', e); edge.kill(); process.exit(1); });
