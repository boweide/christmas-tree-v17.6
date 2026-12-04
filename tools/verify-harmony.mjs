// 鸿蒙 / 微信环境自检：用真实 UA 伪装成华为鸿蒙 7.0 与微信内置浏览器，验证识别与降级路径。
// node tools/verify-harmony.mjs
//   UA=harmony  → 华为浏览器（ArkWeb）
//   UA=wechat   → 微信内置浏览器
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = process.env.URL || 'http://127.0.0.1:8124/';
const MODE = process.env.UA || 'harmony';

const UAS = {
  harmony:
    'Mozilla/5.0 (Phone; OpenHarmony 6.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 ArkWeb/4.1.7.1 Mobile HuaweiBrowser/6.0.0.300',
  wechat:
    'Mozilla/5.0 (Linux; Android 12; HarmonyOS; ALN-AL00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.47.2560',
};

const PORT = 9337;
const PROFILE = path.resolve(`.tmp/edge-${MODE}`);
fs.rmSync(PROFILE, { recursive: true, force: true });
fs.mkdirSync(PROFILE, { recursive: true });

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
  '--window-size=390,844', 'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const main = async () => {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch (e) {}
    await sleep(300);
  }
  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));

  let id = 0; const pending = new Map(); const errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push((m.params.args || []).map((a) => a.value).join(' '));
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params })); });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 200));
    return r.result.value;
  };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setUserAgentOverride', { userAgent: UAS[MODE], platform: 'Linux armv81' });
  await send('Page.navigate', { url: URL_ });
  await sleep(11000);

  const probe = await ev(`(() => {
    const q = (s) => document.querySelector(s);
    return {
      mobile: !!window.IS_MOBILE,
      env: window.__ENV,
      envText: (q('#env-check') || {}).innerText,
      hasWxTip: !!q('#wx-tip'),
      mobileBar: q('#mobile-bar') ? getComputedStyle(q('#mobile-bar')).display !== 'none' : false,
      webgl: !!(q('canvas') && q('canvas').getContext('webgl2')),
      camState: window.CAM_STATE,
    };
  })()`);

  // 点「手势」：鸿蒙应走正常权限流程，微信应弹提示且不申请摄像头
  await ev(`document.getElementById('mb-cam').click()`);
  await sleep(1800);
  const afterTap = await ev(`({ camState: window.CAM_STATE, wxPulse: !!document.querySelector('#wx-tip.pulse'), hidden: document.getElementById('webcam-wrapper').classList.contains('cam-off') })`);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`preview/${MODE}-390x844.png`, Buffer.from(shot.data, 'base64'));

  const isWechat = MODE === 'wechat';
  const results = [
    ['识别为手机', probe.mobile, true],
    ['识别鸿蒙 UA', !!(probe.env && probe.env.harmony), true],
    ['识别微信内置浏览器', !!(probe.env && probe.env.wechat), isWechat],
    ['环境自检已渲染（含 WebGL2）', /WebGL2/.test(probe.envText || ''), true],
    ['内核标注正确', /ArkWeb/.test(probe.envText || ''), true],
    ['WebGL2 可用', probe.webgl, true],
    ['底部工具条可见', probe.mobileBar, true],
    ['微信提示条', probe.hasWxTip, isWechat],
    ['点「手势」后摄像头状态', isWechat ? afterTap.camState === 'idle' : afterTap.camState !== 'idle', true],
    ['微信内不误开摄像头并高亮提示', isWechat ? (afterTap.wxPulse || afterTap.hidden) : true, true],
    ['无控制台报错', errors.length, 0],
  ];

  console.log(`\n=== ${MODE} ===`);
  console.log('env:', JSON.stringify(probe.env && { harmony: probe.env.harmony, wechat: probe.env.wechat }));
  console.log('env-check:', JSON.stringify(probe.envText));
  console.log('after tap:', JSON.stringify(afterTap));
  let failed = 0;
  for (const [name, got, want] of results) {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) failed += 1;
    console.log(`  ${ok ? '✔' : '✘'} ${name}  →  ${JSON.stringify(got)}${ok ? '' : '  期望 ' + JSON.stringify(want)}`);
  }
  console.log(`\n${results.length - failed}/${results.length} 通过`);
  ws.close(); edge.kill();
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error('VERIFY_FAILED', e); edge.kill(); process.exit(1); });
