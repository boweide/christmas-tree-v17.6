// 手机端自检：用 Chromium 设备模拟（触屏 + 移动 UA + DPR），跑布局与交互断言并截图。
// node tools/verify-mobile.mjs              默认 iPhone 12 尺寸 390x844
// node tools/verify-mobile.mjs 430 932      自定义尺寸
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = process.env.URL || 'http://127.0.0.1:8124/';
const W = Number(process.argv[2] || 390);
const H = Number(process.argv[3] || 844);
const TAG = process.env.TAG || `${W}x${H}`;
const PORT = 9335;
const PROFILE = path.resolve(`.tmp/edge-mobile-${TAG}`);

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
  `--window-size=${W},${H}`,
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
    if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 200));
    return r.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 3, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setUserAgentOverride', {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
  });
  await send('Page.navigate', { url: URL_ });
  await sleep(Number(process.env.WAIT || 11000));

  if (process.env.PWA === '1') {
    const man = await send('Page.getAppManifest').catch(() => null);
    const inst = await send('Page.getInstallabilityErrors').catch(() => null);
    const sw = await evalJs(`navigator.serviceWorker.getRegistrations().then(rs => rs.map(r => ({scope: r.scope, active: !!(r.active)})))`);
    console.log('PWA manifest errors:', JSON.stringify(man?.errors || []));
    console.log('PWA installability:', JSON.stringify(inst?.installabilityErrors || []));
    console.log('PWA service worker:', JSON.stringify(sw));
  }

  const probe = await evalJs(`(() => {
    const q = (s) => document.querySelector(s);
    const bar = q('#mobile-bar'), sheet = q('#left-sidebar'), cam = q('#webcam-wrapper'), badge = q('#gesture-badge');
    const box = (el) => el ? el.getBoundingClientRect().toJSON() : null;
    const canvas = q('canvas');
    return {
      isMobile: !!window.IS_MOBILE,
      vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio,
      mobileBarVisible: bar ? getComputedStyle(bar).display !== 'none' : false,
      sheetOpen: window.__sheetOpen,
      sheetBox: box(sheet), camBox: box(cam), barBox: box(badge),
      canvas: canvas ? [canvas.width, canvas.height] : null,
      overflowX: document.documentElement.scrollWidth - innerWidth,
      touchAction: getComputedStyle(canvas.parentElement || canvas).touchAction,
      settingsBtnVisible: !!q('#mb-settings'),
      titleSize: getComputedStyle(q('#display-line1')).fontSize,
      bodyScroll: document.body.scrollHeight - innerHeight,
    };
  })()`);

  const shot1 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`preview/mobile-${TAG}.png`, Buffer.from(shot1.data, 'base64'));

  // 点「设置」打开抽屉
  await evalJs(`document.getElementById('mb-settings').click()`);
  await sleep(1800);
  const afterOpen = await evalJs(`(() => ({
    sheetOpen: window.__sheetOpen,
    transform: getComputedStyle(document.getElementById('left-sidebar')).transform,
    inline: document.getElementById('left-sidebar').style.transform,
    sheetBox: document.getElementById('left-sidebar').getBoundingClientRect().toJSON(),
  }))()`);
  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`preview/mobile-${TAG}-sheet.png`, Buffer.from(shot2.data, 'base64'));

  // 抽屉里能点到手势灵敏度
  const sens = await evalJs(`(() => {
    const b = document.querySelector('#gesture-sens button[data-sens="loose"]');
    if (!b) return { found: false };
    b.click();
    return { found: true, preset: window.__gestureState().preset, active: document.querySelector('#gesture-sens .active')?.dataset.sens };
  })()`);

  // 「手势」按钮：应当真的去申请摄像头（无头环境里会被拒），并把预览框显示出来
  await evalJs(`(() => { if (window.__sheetOpen) document.getElementById('mb-settings').click(); })()`);
  await sleep(600);
  const beforeCam = await evalJs(`({ state: window.CAM_STATE, hidden: document.getElementById('webcam-wrapper').classList.contains('cam-off') })`);
  await evalJs(`document.getElementById('mb-cam').click()`);
  await sleep(2500);
  const afterCam = await evalJs(`({ state: window.CAM_STATE, hidden: document.getElementById('webcam-wrapper').classList.contains('cam-off'), msg: (document.getElementById('cam-msg')||{}).innerText })`);

  const results = [
    ['IS_MOBILE', probe.isMobile, true],
    ['底部工具条可见', probe.mobileBarVisible, true],
    ['初始抽屉收起', probe.sheetOpen, false],
    ['横向无溢出', probe.overflowX <= 0, true],
    ['画布铺满', probe.canvas && probe.canvas[0] > 0, true],
    ['触屏禁用页面滚动', probe.touchAction, 'none'],
    ['点设置后抽屉打开', afterOpen.sheetOpen, true],
    ['抽屉进入视口', afterOpen.inline === 'none' || afterOpen.sheetBox.y < H, true],
    ['抽屉里能切手势档', sens.preset, 'loose'],
    ['手势按钮前：摄像头未启动、预览隐藏', [beforeCam.state, beforeCam.hidden], ['idle', true]],
    ['点「手势」后：真的去申请摄像头', afterCam.state !== 'idle', true],
    ['点「手势」后：预览框显示', afterCam.hidden, false],
    ['无控制台报错', errors.length, 0],
  ];

  console.log(`\n=== ${TAG} (${W}x${H}) ===`);
  console.log(JSON.stringify(probe, null, 1));
  console.log('sheet after open:', JSON.stringify(afterOpen));
  let failed = 0;
  for (const [name, got, want] of results) {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) failed += 1;
    console.log(`  ${ok ? '✔' : '✘'} ${name}  →  ${JSON.stringify(got)}${ok ? '' : '  期望 ' + JSON.stringify(want)}`);
  }
  console.log(`\n${results.length - failed}/${results.length} 通过`);
  ws.close();
  edge.kill();
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error('VERIFY_FAILED', e); edge.kill(); process.exit(1); });
