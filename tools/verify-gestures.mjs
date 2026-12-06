// 端到端验证手势判定：无头浏览器里直接喂合成关键点，检查页面状态是否真的按手势切换。
// node tools/verify-gestures.mjs   （需要 https/http 环境，本地用 tools/serve.mjs）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = process.env.URL || 'http://127.0.0.1:8124/';
const PORT = 9334;
const PROFILE = path.resolve('.tmp/edge-gesture');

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
  '--window-size=1280,800',
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitJson(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch (e) {}
    await sleep(300);
  }
  throw new Error('devtools not reachable');
}

const PAGE_HELPERS = `
window.__mkHand = (openRatio, pinchRatio, palm = 0.12, cx = 0.5, cy = 0.5, fingers = null) => {
  const lm = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  const wrist = { x: cx, y: cy + palm / 2 };
  const mcp = { x: cx, y: cy - palm / 2 };
  lm[0] = wrist; lm[9] = mcp;
  [[8, 0], [12, 0], [16, 0], [20, 0]].forEach(([i], k) => { const r = fingers ? fingers[k] : openRatio; lm[i] = { x: wrist.x, y: wrist.y - r * palm, z: 0 }; });
  lm[4] = { x: lm[8].x, y: lm[8].y + pinchRatio * palm, z: 0 };
  return lm;
};
window.__runFrames = (lm, n, step = 33) => {
  let t = window.__t0 || (window.__t0 = performance.now());
  for (let i = 0; i < n; i++) { window.__gestureFeed(lm, t); t += step; }
  window.__t0 = t;
  return window.__gestureState();
};
`;

const main = async () => {
  await waitJson(`http://127.0.0.1:${PORT}/json/version`);
  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));

  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push((msg.params.args || []).map((a) => a.value).join(' '));
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: URL_ });
  await sleep(9000);

  await evalJs(PAGE_HELPERS);

  const results = [];
  const check = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got, want });
    console.log(`  ${ok ? '✔' : '✘'} ${name}  →  ${JSON.stringify(got)}${ok ? '' : '  期望 ' + JSON.stringify(want)}`);
  };

  console.log('\n[1] 张开手 → 散开');
  check('mode', await evalJs(`(() => { __gestureReset('normal'); const s = __runFrames(__mkHand(1.9, 1.0), 12); return [s.gesture, s.mode]; })()`), ['OPEN', 'SCATTER']);

  console.log('\n[2] 握拳 → 聚合');
  check('mode', await evalJs(`(() => { __gestureReset('normal'); __runFrames(__mkHand(1.9, 1.0), 8); const s = __runFrames(__mkHand(1.05, 1.0), 12); return [s.gesture, s.mode]; })()`), ['FIST', 'TREE']);

  console.log('\n[3] 捏合 → 抓图（无照片时回落散开）');
  check('gesture', await evalJs(`(() => { __gestureReset('normal'); __runFrames(__mkHand(1.3, 1.0), 6); const s = __runFrames(__mkHand(1.8, 0.15), 12); return s.gesture; })()`), 'PINCH');

  console.log('\n[4] 手太远不动作');
  check('tooFar/gesture', await evalJs(`(() => { __gestureReset('normal'); const s = __runFrames(__mkHand(1.95, 1.0, 0.02), 12); return [s.tooFar, s.gesture]; })()`), [true, 'NONE']);

  console.log('\n[5] 手离开 → 回到 NONE');
  check('gesture', await evalJs(`(() => { __gestureReset('normal'); __runFrames(__mkHand(1.9, 1.0), 8); __gestureFeed(null, (window.__t0 = (window.__t0 || 0) + 500)); return __gestureState().gesture; })()`), 'NONE');

  console.log('\n[6] 灵敏度按钮切换 + 持久化');
  check('preset', await evalJs(`(() => { document.querySelector('#gesture-sens button[data-sens="loose"]').click(); return [__gestureState().preset, localStorage.getItem('xmas_gesture_preset_v176'), document.querySelector('#gesture-sens .active').dataset.sens]; })()`), ['loose', 'loose', 'loose']);

  console.log('\n[7] 徽标显示当前手势');
  check('badge', await evalJs(`(() => { __gestureReset('normal'); __runFrames(__mkHand(1.9, 1.0), 12); const b = document.getElementById('gesture-badge'); return [b.innerText.includes('张开'), b.dataset.g]; })()`), [true, 'OPEN']);

  console.log('\n[8] 比心 → 切爱心形态');
  check(
    'shape',
    await evalJs(
      "(() => { __gestureReset('normal'); __runFrames(__mkHand(0, 0.2, 0.12, 0.5, 0.5, [1.45, 1.1, 1.08, 1.05]), 10); const b = document.querySelector('#shape-row .active'); return [b ? b.dataset.shape : null]; })()"
    ),
    ['HEART']
  );

  console.log('\n[9] 双手比心 → 爱心形态');
  check(
    'dual-shape',
    await evalJs(
      "(() => { __gestureReset('normal'); const a = __mkHand(0, 1.0, 0.12, 0.47, 0.5, [1.5, 1.5, 1.5, 1.5]); const b = __mkHand(0, 1.0, 0.12, 0.51, 0.5, [1.5, 1.5, 1.5, 1.5]); window.__t0 = 0; for (let i = 0; i < 8; i++) __gestureFeed([a, b], (window.__t0 += 33)); const el = document.querySelector('#shape-row .active'); return [el ? el.dataset.shape : null]; })()"
    ),
    ['HEART']
  );

  console.log('\n控制台错误：', errors.length ? errors : '无');
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} 通过`);
  ws.close();
  edge.kill();
  process.exit(failed || errors.length ? 1 : 0);
};

main().catch((e) => { console.error('VERIFY_FAILED', e); edge.kill(); process.exit(1); });
