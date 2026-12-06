// node tools/test-gestures.mjs
import assert from 'node:assert/strict';
import { GestureEngine, measure, synthHand, PRESETS, MIN_PALM, twoHandHeart } from '../gestures.js';

let pass = 0;
const ok = (name, fn) => {
  try {
    fn();
    pass += 1;
    console.log('  ✔', name);
  } catch (e) {
    console.error('  ✘', name, '\n    ', e.message);
    process.exitCode = 1;
  }
};

const feed = (engine, lm, n, t0 = 0, step = 33) => {
  const out = [];
  for (let i = 0; i < n; i++) out.push(engine.update(lm, t0 + i * step, 1));
  return out;
};

// 常见姿势
const OPEN = synthHand({ fingers: [1.9, 1.9, 1.85, 1.7], thumbToIndex: 1.2, thumbToMiddle: 1.5 });
const FIST = synthHand({ fingers: [1.05, 1.05, 1.05, 1.0], thumbToIndex: 0.18, thumbToMiddle: 0.30 });
const PINCH_INDEX = synthHand({ fingers: [1.85, 1.9, 1.85, 1.7], thumbToIndex: 0.22, thumbToMiddle: 1.25 });
const PINCH_3 = synthHand({ fingers: [1.75, 1.8, 1.8, 1.65], thumbToIndex: 0.28, thumbToMiddle: 0.32 });
const RELAX = synthHand({ fingers: [1.45, 1.5, 1.45, 1.4], thumbToIndex: 0.9, thumbToMiddle: 1.2 });

console.log('\n[1] measure：比值与尺度无关');
ok('手掌长度、各指比值对得上', () => {
  const m = measure(synthHand({ fingers: [2.0, 2.0, 2.0, 2.0], palm: 0.12 }), 1);
  assert.ok(Math.abs(m.palm - 0.12) < 1e-6, 'palm=' + m.palm);
  m.fingers.forEach((f, i) => assert.ok(Math.abs(f - 2.0) < 0.06, `finger[${i}]=${f}`));   // 小指有水平偏移，会略大于 2.0
  assert.ok(m.pinchIndex > 0.5 && m.pinchMiddle > 0.5);
});
ok('手大手小、离远离开，比值一致', () => {
  const near = measure(synthHand({ fingers: [1.8, 1.8, 1.8, 1.8], palm: 0.24 }), 1);
  const far = measure(synthHand({ fingers: [1.8, 1.8, 1.8, 1.8], palm: 0.06 }), 1);
  near.fingers.forEach((f, i) => assert.ok(Math.abs(f - far.fingers[i]) < 0.02));
});
ok('宽高比不影响判定', () => {
  const a = measure(OPEN, 1);
  const b = measure(OPEN, 16 / 9);
  assert.ok(Math.abs(a.open - b.open) < 0.15, `${a.open} vs ${b.open}`);
});

console.log('\n[2] 三态识别（含「握拳 vs 捏合」的误判修复）');
ok('五指握拳（拇指蹭到食指）→ FIST，不是 PINCH', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, FIST, 10);
  assert.equal(e.gesture, 'FIST');
  assert.equal(outs.filter((o) => o.action === 'grab').length, 0, '握拳不能触发抓图');
  assert.equal(outs.filter((o) => o.action === 'tree').length, 1);
});
ok('拇指+食指捏（其余伸开）→ PINCH', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, PINCH_INDEX, 10);
  assert.equal(e.gesture, 'PINCH');
  assert.equal(outs.filter((o) => o.action === 'grab').length, 1);
});
ok('拇指+食指+中指三指捏 → 也是 PINCH', () => {
  const e = new GestureEngine('normal');
  feed(e, PINCH_3, 10);
  assert.equal(e.gesture, 'PINCH');
});

ok('比心（拇指食指贴一起 + 其余蜷起）→ HEART', () => {
  const e = new GestureEngine('normal');
  const hand = synthHand({ fingers: [1.45, 1.1, 1.08, 1.05], thumbToIndex: 0.2, thumbToMiddle: 1.3 });
  const outs = feed(e, hand, 10);
  assert.equal(e.gesture, 'HEART');
  assert.equal(outs.filter((o) => o.action === 'heart').length, 1);
});
ok('点赞（四指蜷起 + 拇指竖起）→ THUMB', () => {
  const e = new GestureEngine('normal');
  const hand = synthHand({ fingers: [1.05, 1.05, 1.05, 1.0], thumbUp: 1.15, thumbSide: -0.25 });
  feed(e, hand, 10);
  assert.equal(e.gesture, 'THUMB');
});
ok('普通握拳不会误判成比心/点赞', () => {
  const e = new GestureEngine('normal');
  feed(e, FIST, 10);
  assert.equal(e.gesture, 'FIST');
});

ok('张开五指 → OPEN，只发一次 scatter', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, OPEN, 10);
  assert.equal(e.gesture, 'OPEN');
  assert.equal(outs.filter((o) => o.action === 'scatter').length, 1);
});
ok('半握手（不上不下）→ NONE，不乱触发', () => {
  const e = new GestureEngine('normal');
  feed(e, RELAX, 12);
  assert.equal(e.gesture, 'NONE');
});


ok('双手比心：两手食指伸出、指尖贴在一起 → true', () => {
  const a = synthHand({ cx: 0.47, fingers: [1.5, 1.5, 1.5, 1.5] });
  const b = synthHand({ cx: 0.51, fingers: [1.5, 1.5, 1.5, 1.5] });
  assert.equal(twoHandHeart([a, b], 1), true);
});
ok('两只手离很远 → false', () => {
  const a = synthHand({ cx: 0.3, fingers: [1.5, 1.5, 1.5, 1.5] });
  const b = synthHand({ cx: 0.7, fingers: [1.5, 1.5, 1.5, 1.5] });
  assert.equal(twoHandHeart([a, b], 1), false);
});
ok('只有一只手 → false', () => {
  const a = synthHand({ fingers: [1.5, 1.5, 1.5, 1.5] });
  assert.equal(twoHandHeart([a], 1), false);
});

console.log('\n[3] 响应速度');
ok('标准档 4 帧内出判定（≈130ms）', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, OPEN, 6);
  const idx = outs.findIndex((o) => o.action === 'scatter');
  assert.ok(idx >= 0 && idx <= 3, 'first action at frame ' + idx);
});
ok('稳定档更慢、灵敏档更快', () => {
  const first = (p) => {
    const e = new GestureEngine(p);
    const outs = feed(e, OPEN, 10);
    return outs.findIndex((o) => o.action === 'scatter');
  };
  const s = first('stable');
  const l = first('loose');
  assert.ok(l < s, `loose=${l} stable=${s}`);
});
ok('握住不放只抓一次图', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, PINCH_INDEX, 40);
  assert.equal(outs.filter((o) => o.action === 'grab').length, 1);
});
ok('松开再捏，冷却过后能再抓', () => {
  const e = new GestureEngine('normal');
  let grabs = 0;
  let t = 0;
  const run = (lm, n) => { for (let i = 0; i < n; i++) { if (e.update(lm, t, 1).action === 'grab') grabs += 1; t += 33; } };
  run(PINCH_INDEX, 10);
  run(OPEN, 10);
  t += 1500;
  run(PINCH_INDEX, 10);
  assert.equal(grabs, 2);
});

console.log('\n[4] 防误触');
ok('单帧尖峰不触发', () => {
  const e = new GestureEngine('normal');
  const outs = [];
  for (let i = 0; i < 30; i++) outs.push(e.update(i === 12 ? OPEN : RELAX, i * 33, 1));
  assert.equal(outs.filter((o) => o.action).length, 0);
});
ok('握拳→张开快速切换只各触发一次', () => {
  const e = new GestureEngine('normal');
  let t = 0;
  const outs = [];
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 8; i++) outs.push(e.update(FIST, t, 1)), (t += 33);
    for (let i = 0; i < 8; i++) outs.push(e.update(OPEN, t, 1)), (t += 33);
  }
  assert.ok(outs.filter((o) => o.action === 'tree').length <= 3);
  assert.ok(outs.filter((o) => o.action === 'scatter').length <= 3);
});
ok('手太远不判定', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, synthHand({ palm: MIN_PALM * 0.6, fingers: [1.95, 1.95, 1.9, 1.8] }), 10);
  assert.ok(outs.every((o) => o.tooFar && !o.action));
});
ok('手离开画面 → lost', () => {
  const e = new GestureEngine('normal');
  feed(e, OPEN, 8);
  assert.equal(e.update(null, 999, 1).action, 'lost');
});
ok('预设名非法回落 normal', () => {
  const e = new GestureEngine('nope');
  assert.equal(e.presetName, 'normal');
  assert.deepEqual(e.cfg, PRESETS.normal);
});

console.log(`\n${pass} 项通过${process.exitCode ? '，有失败' : ''}\n`);
