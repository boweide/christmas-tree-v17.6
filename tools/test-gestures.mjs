// node tools/test-gestures.mjs
import assert from 'node:assert/strict';
import { GestureEngine, measure, synthHand, PRESETS, MIN_PALM } from '../gestures.js';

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

console.log('\n[1] measure：比值与尺度无关');
ok('张开手 open≈1.9 / pinch≈1.0', () => {
  const m = measure(synthHand({ openRatio: 1.9, pinchRatio: 1.0, palm: 0.12 }), 1);
  assert.ok(Math.abs(m.open - 1.9) < 0.08, 'open=' + m.open);
  assert.ok(Math.abs(m.pinch - 1.0) < 0.02, 'pinch=' + m.pinch);
  assert.ok(Math.abs(m.palm - 0.12) < 1e-6, 'palm=' + m.palm);
});
ok('手大手小、离远离近，比值一致', () => {
  const near = measure(synthHand({ openRatio: 1.8, palm: 0.24 }), 1);
  const far = measure(synthHand({ openRatio: 1.8, palm: 0.06 }), 1);
  assert.ok(Math.abs(near.open - far.open) < 0.02, `${near.open} vs ${far.open}`);
  assert.ok(Math.abs(near.pinch - far.pinch) < 1e-6);
});
ok('宽高比 16:9 下比值仍然稳定', () => {
  const a = measure(synthHand({ openRatio: 1.9, palm: 0.12 }), 1);
  const b = measure(synthHand({ openRatio: 1.9, palm: 0.12 }), 16 / 9);
  assert.ok(Math.abs(a.open - b.open) < 0.12, `${a.open} vs ${b.open}`);
});

console.log('\n[2] 三态识别');
ok('张开手 → OPEN，且只发一次 scatter', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, synthHand({ openRatio: 1.9 }), 12);
  assert.equal(e.gesture, 'OPEN');
  assert.equal(outs.filter((o) => o.action === 'scatter').length, 1);
});
ok('握拳 → FIST，且只发一次 tree', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, synthHand({ openRatio: 1.05 }), 12);
  assert.equal(e.gesture, 'FIST');
  assert.equal(outs.filter((o) => o.action === 'tree').length, 1);
});
ok('捏合 → PINCH，且冷却期内不重复抓图', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, synthHand({ openRatio: 1.8, pinchRatio: 0.15 }), 30, 0, 33); // ≈1s
  assert.equal(e.gesture, 'PINCH');
  assert.equal(outs.filter((o) => o.action === 'grab').length, 1, '1 秒内只抓一次');
});
ok('松开再捏，冷却过后才允许第二次抓图', () => {
  const e = new GestureEngine('normal');
  const pinch = synthHand({ openRatio: 1.8, pinchRatio: 0.15 });
  const relax = synthHand({ openRatio: 1.3, pinchRatio: 1.0 });
  let grabs = 0;
  let t = 0;
  const run = (lm, n) => {
    for (let i = 0; i < n; i++) {
      if (e.update(lm, t, 1).action === 'grab') grabs += 1;
      t += 33;
    }
  };
  run(pinch, 10); // 第一次抓
  run(relax, 10); // 松手
  run(pinch, 10); // 立刻再捏：冷却中，不应抓
  assert.equal(grabs, 1, '冷却内不该重复，实际 ' + grabs);
  run(relax, 10);
  t += 1500; // 等过冷却
  run(pinch, 10);
  assert.equal(grabs, 2, '冷却过后应能再抓，实际 ' + grabs);
});

console.log('\n[3] 防误触');
ok('单帧尖峰不触发', () => {
  const e = new GestureEngine('normal');
  const relax = synthHand({ openRatio: 1.3 });
  const spike = synthHand({ openRatio: 2.0 });
  const outs = [];
  for (let i = 0; i < 30; i++) outs.push(e.update(i === 10 ? spike : relax, i * 33, 1));
  assert.equal(e.gesture, 'NONE', 'gesture=' + e.gesture);
  assert.equal(outs.filter((o) => o.action).length, 0);
});
ok('已进入 OPEN 后来回抖 → 靠滞回+冷却压住，不刷动作', () => {
  const e = new GestureEngine('normal');
  const open = synthHand({ openRatio: 1.95 });
  const half = synthHand({ openRatio: 1.33 });
  feed(e, open, 10, 0, 33);
  assert.equal(e.gesture, 'OPEN');
  let actions = 0;
  let t = 400;
  for (let i = 0; i < 90; i++) {
    const out = e.update(i % 3 === 0 ? open : half, t, 1);
    if (out.action) actions += 1;
    t += 33;
  }
  assert.equal(actions, 0, '横跳期间不该再刷动作，实际 ' + actions);
});
ok('手太远（手掌<MIN_PALM）→ 不判定、不动作', () => {
  const e = new GestureEngine('normal');
  const outs = feed(e, synthHand({ openRatio: 1.95, palm: MIN_PALM * 0.6 }), 10);
  assert.ok(outs.every((o) => o.tooFar === true && !o.action));
  assert.equal(e.gesture, 'NONE');
});
ok('手离开画面 → action=lost', () => {
  const e = new GestureEngine('normal');
  feed(e, synthHand({ openRatio: 1.9 }), 8);
  const out = e.update(null, 999, 1);
  assert.equal(out.action, 'lost');
});

console.log('\n[4] 三档灵敏度');
ok('稳定档需要更多帧才触发', () => {
  const lm = synthHand({ openRatio: 1.7 });
  const s = new GestureEngine('stable');
  const n = new GestureEngine('normal');
  const firstActionAt = (e) => {
    for (let i = 0; i < 20; i++) if (e.update(lm, i * 33, 1).action) return i;
    return -1;
  };
  const a = firstActionAt(s);
  const b = firstActionAt(n);
  assert.ok(a > b, `stable=${a} normal=${b}`);
});
ok('灵敏档能判到临界张开', () => {
  const e = new GestureEngine('loose');
  feed(e, synthHand({ openRatio: 1.55 }), 10);
  assert.equal(e.gesture, 'OPEN');
});
ok('预设名非法时回落到 normal', () => {
  const e = new GestureEngine('nope');
  assert.equal(e.presetName, 'normal');
  assert.deepEqual(e.cfg, PRESETS.normal);
});

console.log(`\n${pass} 项通过${process.exitCode ? '，有失败' : ''}\n`);
