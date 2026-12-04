/* 手势判定：把 MediaPipe 的 21 个手部关键点，稳定地映射成「张开 / 握拳 / 捏合」三态。
 *
 * 原版用的是拇指-食指、腕-中指的绝对像素距离（0.05 / 0.2 / 0.4），
 * 这些阈值会随「手离摄像头多远、手掌多大、画面长宽比」整体漂移：
 *   - 离远一点，所有距离都变小 → 张开永远判不到；
 *   - 离近一点，所有距离都变大 → 一直误触发。
 * 这里全部改成「除以手掌长度（腕→中指根）」的比值，几何尺寸被约掉，
 * 再叠上 EMA 平滑 + 连续帧确认 + 动作冷却，才不会一抖就乱跳。
 *
 * 纯函数 + 无依赖，方便 node 里直接单测。
 */

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const MIDDLE_TIP = 12;
const RING_TIP = 16;
const PINKY_TIP = 20;

/* 手掌在画面里太小时（离太远 / 分辨率太低），关键点抖动会盖过真实差异，直接不判定 */
export const MIN_PALM = 0.045;

export const PRESETS = {
  stable: {
    label: '稳定',
    holdFrames: 7, releaseFrames: 7,
    reachCooldownMs: 1500, modeCooldownMs: 450,
    pinchEnter: 0.38, pinchExit: 0.62,
    openEnter: 1.68, openExit: 1.46,
    fistEnter: 1.14, fistExit: 1.34,
    smooth: 0.3,
  },
  normal: {
    label: '标准',
    holdFrames: 5, releaseFrames: 4,
    reachCooldownMs: 1100, modeCooldownMs: 300,
    pinchEnter: 0.42, pinchExit: 0.66,
    openEnter: 1.62, openExit: 1.42,
    fistEnter: 1.19, fistExit: 1.38,
    smooth: 0.42,
  },
  loose: {
    label: '灵敏',
    holdFrames: 3, releaseFrames: 3,
    reachCooldownMs: 700, modeCooldownMs: 200,
    pinchEnter: 0.5, pinchExit: 0.72,
    openEnter: 1.5, openExit: 1.32,
    fistEnter: 1.27, fistExit: 1.45,
    smooth: 0.55,
  },
};

export const DEFAULT_PRESET = 'normal';

/** 把关键点换算成与尺度无关的几个比值 */
export function measure(lm, aspect = 4 / 3) {
  if (!Array.isArray(lm) || lm.length < 21) return null;
  const dx = (a, b) => (lm[a].x - lm[b].x) * aspect;
  const dy = (a, b) => lm[a].y - lm[b].y;
  const d = (a, b) => Math.hypot(dx(a, b), dy(a, b));
  const palm = d(WRIST, MIDDLE_MCP);
  if (!(palm > 1e-6)) return null;
  const pinch = d(THUMB_TIP, INDEX_TIP) / palm;
  const open =
    (d(INDEX_TIP, WRIST) + d(MIDDLE_TIP, WRIST) + d(RING_TIP, WRIST) + d(PINKY_TIP, WRIST)) / (4 * palm);
  return {
    palm,
    pinch,
    open,
    // 手掌中心（归一化到 [-1,1]），留给「手左右摆动转树」用
    cx: (lm[MIDDLE_MCP].x - 0.5) * 2,
    cy: (lm[MIDDLE_MCP].y - 0.5) * 2,
  };
}

export class GestureEngine {
  constructor(preset = DEFAULT_PRESET) {
    this.setPreset(preset);
    this.reset();
  }

  setPreset(name) {
    this.presetName = Object.prototype.hasOwnProperty.call(PRESETS, name) ? name : DEFAULT_PRESET;
    this.cfg = PRESETS[this.presetName];
    this.reset();
  }

  reset() {
    this.gesture = 'NONE';
    this.candidate = 'NONE';
    this.streak = 0;
    this.sm = null;
    this.metrics = null;
    this.hand = false;
    this.tooFar = false;
    this.lastGrabAt = -1e9;
    this.lastModeAt = -1e9;
  }

  /**
   * @param {Array|null} lm 21 个关键点，null 表示这一帧没检测到手
   * @param {number} now 毫秒时间戳
   * @param {number} aspect 画面宽高比（关键点 x/y 是分别按宽高归一化的，先拉回等比再算距离）
   * @returns {{gesture:string, action:string|null, metrics:object|null, hand:boolean, tooFar:boolean, streak:number}}
   *   action: 'grab' | 'scatter' | 'tree' | 'lost' | null
   */
  update(lm, now = 0, aspect = 4 / 3) {
    if (!lm) {
      const lost = this.gesture !== 'NONE';
      this.gesture = 'NONE';
      this.candidate = 'NONE';
      this.streak = 0;
      this.sm = null;
      this.metrics = null;
      this.hand = false;
      this.tooFar = false;
      return { gesture: 'NONE', action: lost ? 'lost' : null, metrics: null, hand: false, tooFar: false, streak: 0 };
    }

    const m = measure(lm, aspect);
    this.hand = true;
    if (!m) {
      return { gesture: this.gesture, action: null, metrics: null, hand: true, tooFar: false, streak: this.streak };
    }

    this.tooFar = m.palm < MIN_PALM;
    if (this.tooFar) {
      this.metrics = m;
      return { gesture: this.gesture, action: null, metrics: m, hand: true, tooFar: true, streak: this.streak };
    }

    const a = this.cfg.smooth;
    this.sm = this.sm
      ? {
          pinch: this.sm.pinch + (m.pinch - this.sm.pinch) * a,
          open: this.sm.open + (m.open - this.sm.open) * a,
          cx: this.sm.cx + (m.cx - this.sm.cx) * a,
          cy: this.sm.cy + (m.cy - this.sm.cy) * a,
        }
      : { pinch: m.pinch, open: m.open, cx: m.cx, cy: m.cy };
    this.metrics = { ...this.sm, palm: m.palm };   // 带上手掌尺寸，方便界面上显示/排查

    const g = this.gesture;
    const pinching = this.sm.pinch < (g === 'PINCH' ? this.cfg.pinchExit : this.cfg.pinchEnter);
    const opened = this.sm.open > (g === 'OPEN' ? this.cfg.openExit : this.cfg.openEnter);
    const fisted = this.sm.open < (g === 'FIST' ? this.cfg.fistExit : this.cfg.fistEnter);
    const raw = pinching ? 'PINCH' : opened ? 'OPEN' : fisted ? 'FIST' : 'NONE';

    if (raw === this.candidate) this.streak += 1;
    else {
      this.candidate = raw;
      this.streak = 1;
    }

    const need = raw === 'NONE' ? this.cfg.releaseFrames : this.cfg.holdFrames;
    let action = null;
    if (this.streak >= need && raw !== this.gesture) {
      this.gesture = raw;
      if (raw === 'PINCH') {
        if (now - this.lastGrabAt >= this.cfg.reachCooldownMs) {
          action = 'grab';
          this.lastGrabAt = now;
        }
      } else if (raw === 'OPEN') {
        if (now - this.lastModeAt >= this.cfg.modeCooldownMs) {
          action = 'scatter';
          this.lastModeAt = now;
        }
      } else if (raw === 'FIST') {
        if (now - this.lastModeAt >= this.cfg.modeCooldownMs) {
          action = 'tree';
          this.lastModeAt = now;
        }
      }
    }

    return { gesture: this.gesture, action, metrics: this.metrics, hand: true, tooFar: false, streak: this.streak };
  }
}

/* ------------------------------------------------------------------ */
/* 单测用：按「手掌长度、手指展开程度」造一只合成手，验证判定与防抖    */
/* ------------------------------------------------------------------ */

/**
 * 造 21 个关键点中的关键几个（其余用占位值，测量只用到其中 6 个点）
 * @param {{openRatio?:number, pinchRatio?:number, palm?:number, cx?:number, cy?:number, jitter?:()=>number}} opt
 */
export function synthHand(opt = {}) {
  const {
    openRatio = 1.9,
    pinchRatio = 1.0,
    palm = 0.12,
    cx = 0.5,
    cy = 0.5,
    jitter = () => 0,
  } = opt;

  const lm = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  const wrist = { x: cx, y: cy + palm * 0.5 };
  const mcp = { x: cx, y: cy - palm * 0.5 };
  lm[WRIST] = { ...wrist };
  lm[MIDDLE_MCP] = { ...mcp };

  // 四指的指尖都落在「离腕 openRatio * palm」的位置，于是 measure().open ≈ openRatio
  const offsets = [
    [INDEX_TIP, -0.3],
    [MIDDLE_TIP, 0],
    [RING_TIP, 0.3],
    [PINKY_TIP, 0.55],
  ];
  for (const [idx, off] of offsets) {
    lm[idx] = {
      x: wrist.x + off * palm,
      y: wrist.y - openRatio * palm,
      z: 0,
    };
  }
  // 拇指尖：与食指尖的距离 = pinchRatio * palm
  lm[THUMB_TIP] = {
    x: lm[INDEX_TIP].x + (pinchRatio * palm) / Math.SQRT2 + jitter(),
    y: lm[INDEX_TIP].y + (pinchRatio * palm) / Math.SQRT2 + jitter(),
    z: 0,
  };
  return lm;
}
