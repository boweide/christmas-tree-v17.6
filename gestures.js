/* 手势判定：把 MediaPipe 的 21 个手部关键点，稳定地映射成「张开 / 握拳 / 捏合」三态。
 *
 * 三态定义（v17.6.9 重写）：
 *   握拳  FIST  —— 五指都收起来（四个指尖都贴近掌心），拇指也扣进去；
 *                  即使拇指蹭到食指，也仍然算握拳，不再误判成捏合。
 *   捏合  PINCH —— 拇指和食指（或中指）捏在一起，其余手指基本是伸开的（2~3 指捏）。
 *   张开  OPEN  —— 至少三个手指伸开，且没有捏合。
 *
 * 所有距离都除以「手掌长度（腕→中指根）」，因此手大手小、离远离开都不影响；
 * 再叠 EMA 平滑 + 连续帧确认 + 动作冷却，避免手一抖就乱跳。
 *
 * 纯函数 + 无依赖，方便 node 里直接单测。
 */

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const INDEX_MCP = 5;
const MIDDLE_MCP = 9;
const MIDDLE_TIP = 12;
const RING_TIP = 16;
const PINKY_TIP = 20;

const FINGERS = [INDEX_TIP, MIDDLE_TIP, RING_TIP, PINKY_TIP];

/* 手掌在画面里太小时（离太远 / 分辨率太低），关键点抖动会盖过真实差异，直接不判定 */
export const MIN_PALM = 0.045;

export const PRESETS = {
  stable: {
    label: '稳定',
    holdFrames: 5, releaseFrames: 5,
    reachCooldownMs: 1500, modeCooldownMs: 600,
    pinchEnter: 0.42, pinchExit: 0.68,
    openEnter: 1.68, openExit: 1.46,
    fistEnter: 1.24, fistExit: 1.40,
    thumbUpEnter: 0.95, thumbUpExit: 0.70, heartThumbBelow: 0.70, heartIndexMin: 1.20,
    smooth: 0.35,
  },
  normal: {
    label: '标准',
    holdFrames: 3, releaseFrames: 3,
    reachCooldownMs: 1100, modeCooldownMs: 180,
    pinchEnter: 0.50, pinchExit: 0.78,
    openEnter: 1.62, openExit: 1.44,
    fistEnter: 1.30, fistExit: 1.46,
    thumbUpEnter: 0.85, thumbUpExit: 0.60, heartThumbBelow: 0.80, heartIndexMin: 1.25,
    smooth: 0.55,
  },
  loose: {
    label: '灵敏',
    holdFrames: 2, releaseFrames: 2,
    reachCooldownMs: 800, modeCooldownMs: 120,
    pinchEnter: 0.58, pinchExit: 0.85,
    openEnter: 1.55, openExit: 1.40,
    fistEnter: 1.36, fistExit: 1.52,
    thumbUpEnter: 0.75, thumbUpExit: 0.50, heartThumbBelow: 0.90, heartIndexMin: 1.18,
    smooth: 0.65,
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

  // 每个手指「指尖离腕 / 手掌长度」：伸开约 1.7~2.2，收起来约 1.0~1.2
  const fingers = FINGERS.map((tip) => d(tip, WRIST) / palm);
  const pinchIndex = d(THUMB_TIP, INDEX_TIP) / palm;
  const pinchMiddle = d(THUMB_TIP, MIDDLE_TIP) / palm;
  const open = fingers.reduce((s, v) => s + v, 0) / fingers.length;
  // 拇指：离腕多远、指尖比掌心高多少（图像里 y 越小越高）——用来区分「点赞」和「握拳/比心」
  const thumbRatio = d(THUMB_TIP, WRIST) / palm;
  const thumbAbove = (lm[MIDDLE_MCP].y - lm[THUMB_TIP].y) / palm;

  return {
    palm,
    fingers,
    pinchIndex,
    pinchMiddle,
    pinch: Math.min(pinchIndex, pinchMiddle),   // 兼容旧界面：取更近的那个
    thumbRatio,
    thumbAbove,
    open,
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
    if (this.sm) {
      this.sm = {
        fingers: this.sm.fingers.map((v, i) => v + (m.fingers[i] - v) * a),
        pinchIndex: this.sm.pinchIndex + (m.pinchIndex - this.sm.pinchIndex) * a,
        pinchMiddle: this.sm.pinchMiddle + (m.pinchMiddle - this.sm.pinchMiddle) * a,
        thumbAbove: this.sm.thumbAbove + (m.thumbAbove - this.sm.thumbAbove) * a,
        cx: this.sm.cx + (m.cx - this.sm.cx) * a,
        cy: this.sm.cy + (m.cy - this.sm.cy) * a,
      };
    } else {
      this.sm = {
        fingers: m.fingers.slice(),
        pinchIndex: m.pinchIndex,
        pinchMiddle: m.pinchMiddle,
        thumbAbove: m.thumbAbove,
        cx: m.cx,
        cy: m.cy,
      };
    }
    const sm = this.sm;
    const g = this.gesture;

    // 收起来的指数（握拳用）与伸开的指数（张开用），阈值带滞回
    const foldT = g === 'FIST' || g === 'THUMB' || g === 'HEART' ? this.cfg.fistExit : this.cfg.fistEnter;
    const extT = g === 'OPEN' ? this.cfg.openExit : this.cfg.openEnter;
    const folded = sm.fingers.filter((v) => v < foldT).length;
    const extended = sm.fingers.filter((v) => v > extT).length;
    const pinchNear = Math.min(sm.pinchIndex, sm.pinchMiddle);
    const pinching = pinchNear < (g === 'PINCH' || g === 'HEART' ? this.cfg.pinchExit : this.cfg.pinchEnter);
    const thumbUpT = g === 'THUMB' ? this.cfg.thumbUpExit : this.cfg.thumbUpEnter;
    const thumbUp = sm.thumbAbove > thumbUpT;

    // 判定优先级：比心 → 点赞 → 握拳 → 捏合 → 张开
    // 比心：拇指和食指指尖贴在一起，同时另外两三根手指是蜷起来的（区别于「两指捏」其余手指伸开）
    // 点赞：四指蜷起，拇指竖起（指尖明显高于掌心），且没有和食指捏在一起
    let raw = 'NONE';
    if (folded >= 2 && pinching && sm.fingers[0] > this.cfg.heartIndexMin && sm.thumbAbove < this.cfg.heartThumbBelow) raw = 'HEART';
    else if (folded >= 3 && thumbUp && !pinching) raw = 'THUMB';
    else if (folded >= 3) raw = 'FIST';
    else if (pinching && folded <= 1) raw = 'PINCH';
    else if (extended >= 3) raw = 'OPEN';

    this.metrics = {
      ...sm,
      palm: m.palm,
      open: sm.fingers.reduce((s, v) => s + v, 0) / sm.fingers.length,
      pinch: pinchNear,
      folded,
      extended,
      thumbUp,
    };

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
      } else if (raw === 'HEART') {
        if (now - this.lastModeAt >= this.cfg.modeCooldownMs) {
          action = 'heart';
          this.lastModeAt = now;
        }
      } else if (raw === 'THUMB') {
        if (now - this.lastModeAt >= this.cfg.modeCooldownMs) {
          action = 'thumb';
          this.lastModeAt = now;
        }
      }
    }

    return { gesture: this.gesture, action, metrics: this.metrics, hand: true, tooFar: false, streak: this.streak };
  }
}

/* ------------------------------------------------------------------ */
/* 单测用：按「手掌长度、各指展开程度、拇指与指尖距离」造一只合成手    */
/* ------------------------------------------------------------------ */

/**
 * @param {{
 *   palm?:number, cx?:number, cy?:number,
 *   fingers?:number[],            // 四个手指（食/中/无名/小指）的展开比，1.0≈收拢，2.0≈伸直
 *   thumbToIndex?:number,         // 拇指尖到食指尖的距离 / 手掌长度
 *   thumbToMiddle?:number,        // 拇指尖到中指尖的距离 / 手掌长度
 * }} opt
 */
export function synthHand(opt = {}) {
  const {
    palm = 0.12,
    cx = 0.5,
    cy = 0.5,
    fingers = [1.9, 1.9, 1.85, 1.7],
    thumbToIndex = 1.0,
    thumbToMiddle = 1.4,
    thumbUp = null,      // 给了这个值就按「拇指竖起」摆放（点赞用）
    thumbSide = -0.2,
  } = opt;

  const lm = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  const wrist = { x: cx, y: cy + palm * 0.5 };
  const mcp = { x: cx, y: cy - palm * 0.5 };
  lm[WRIST] = { ...wrist };
  lm[MIDDLE_MCP] = { ...mcp };

  const offsets = [-0.18, 0, 0.18, 0.34]; // 食/中/无名/小指的水平偏移（×palm）
  FINGERS.forEach((tip, i) => {
    const r = fingers[i];
    lm[tip] = { x: wrist.x + offsets[i] * palm, y: wrist.y - r * palm, z: 0 };
  });

  if (thumbUp != null) {
    // 拇指指尖在掌心上方 thumbUp 个手掌长度处
    lm[THUMB_TIP] = { x: mcp.x + thumbSide * palm, y: mcp.y - thumbUp * palm, z: 0 };
    return lm;
  }

  // 拇指尖：贴着更近的那个指尖放（模拟拇指+食指 / 拇指+中指 捏）
  const anchor = thumbToIndex <= thumbToMiddle ? lm[INDEX_TIP] : lm[MIDDLE_TIP];
  const dist = Math.min(thumbToIndex, thumbToMiddle);
  lm[THUMB_TIP] = {
    x: anchor.x + (dist * palm) / Math.SQRT2,
    y: anchor.y + (dist * palm) / Math.SQRT2,
    z: 0,
  };
  return lm;
}

/**
 * 双手比心：两只手都把食指伸出来，指尖（拇指/食指）靠在一起拼成一颗心。
 * 单看一只手和「捏合」很像，所以只有在检测到两只手时才判定。
 * @param {Array<Array>} hands MediaPipe 返回的 landmarks 数组（最多 2 只）
 */
export function twoHandHeart(hands, aspect = 4 / 3) {
  if (!Array.isArray(hands) || hands.length < 2) return false;
  const [a, b] = hands;
  if (!a || !b || a.length < 21 || b.length < 21) return false;

  const dx = (p, q) => (p.x - q.x) * aspect;
  const dy = (p, q) => p.y - q.y;
  const d = (p, q) => Math.hypot(dx(p, q), dy(p, q));

  const palmA = d(a[0], a[9]) || 1e-6;
  const palmB = d(b[0], b[9]) || 1e-6;
  const palm = (palmA + palmB) / 2;

  // 两手拇指尖/食指尖两两之间的最小距离
  let best = Infinity;
  for (const i of [4, 8]) for (const j of [4, 8]) best = Math.min(best, d(a[i], b[j]));
  const tipGap = best / palm;

  // 两只手都得把食指伸出来，并且两手中心别离太远（避免两只拳头随便靠近就触发）
  const idxA = d(a[8], a[0]) / palmA;
  const idxB = d(b[8], b[0]) / palmB;
  const centerGap = d(a[9], b[9]) / palm;

  return tipGap < 0.75 && idxA > 1.15 && idxB > 1.15 && centerGap < 4.5;
}
