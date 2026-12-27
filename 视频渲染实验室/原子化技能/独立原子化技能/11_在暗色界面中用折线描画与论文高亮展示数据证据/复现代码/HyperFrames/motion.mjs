// 12 Principles of Animation & Basic Motion Theory Primitives
// 100% deterministic pure math (concurrent multi-worker safe, zero mutable state).

export function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function invLerp(a, b, v) {
  if (Math.abs(b - a) < 1e-9) return 0;
  return clamp((v - a) / (b - a), 0, 1);
}

export function smoothstep(edge0, edge1, x) {
  const t = invLerp(edge0, edge1, x);
  return t * t * (3 - 2 * t);
}

// --- Principle 6: Slow In & Slow Out ---
export function cubicOut(t) {
  const u = clamp(t);
  return 1 - Math.pow(1 - u, 3);
}

export function cubicInOut(t) {
  const u = clamp(t);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function quartOut(t) {
  const u = clamp(t);
  return 1 - Math.pow(1 - u, 4);
}

export function quintInOut(t) {
  const u = clamp(t);
  return u < 0.5 ? 16 * Math.pow(u, 5) : 1 - Math.pow(-2 * u + 2, 5) / 2;
}

export function expoOut(t) {
  const u = clamp(t);
  return u >= 1 ? 1 : 1 - Math.pow(2, -10 * u);
}

export function expoInOut(t) {
  const u = clamp(t);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return u < 0.5 ? Math.pow(2, 20 * u - 10) / 2 : (2 - Math.pow(2, -20 * u + 10)) / 2;
}

export function sineInOut(t) {
  const u = clamp(t);
  return -(Math.cos(Math.PI * u) - 1) / 2;
}

// --- Principle 1 & 10: Squash/Stretch & Elastic Overshoot ---
export function backOut(t, overshoot = 1.65) {
  const u = clamp(t);
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + overshoot * Math.pow(u - 1, 2);
}

export function springPop(t, freq = 2.4, decay = 5.2) {
  const u = clamp(t);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return 1 - Math.exp(-decay * u) * Math.cos(Math.PI * 2 * freq * u);
}

// --- Principle 2: Anticipation (micro pullback before acceleration) ---
export function anticipateOut(t, pullback = 0.085) {
  const u = clamp(t);
  if (u < 0.18) {
    const p = u / 0.18;
    return -pullback * Math.sin(p * Math.PI);
  }
  const p = (u - 0.18) / 0.82;
  return expoOut(p);
}

// --- Principle 5: Follow-Through & Overlapping Action (stagger cascade) ---
export function staggerProgress(u, index, total, overlap = 0.55) {
  if (total <= 1) return clamp(u);
  const itemDur = 1 - overlap;
  const start = (index / (total - 1)) * overlap;
  return clamp((u - start) / Math.max(0.08, itemDur));
}

// --- Principle 7: Arcs (quadratic Bezier motion path) ---
export function quadBezier(p0, p1, p2, t) {
  const u = clamp(t);
  const inv = 1 - u;
  return {
    x: inv * inv * p0.x + 2 * inv * u * p1.x + u * u * p2.x,
    y: inv * inv * p0.y + 2 * inv * u * p1.y + u * u * p2.y,
  };
}

// --- Principle 9: Timing (Envelope with fast entrance, calm reading hold, clean exit) ---
export function presenceEnvelope(time, start, end, fadeIn = 0.35, fadeOut = 0.30) {
  if (time <= start) return 0;
  if (end !== null && end !== undefined && time >= end) return 0;
  const enter = expoOut(invLerp(start, start + fadeIn, time));
  if (end === null || end === undefined) return enter;
  const exit = 1 - cubicInOut(invLerp(end - fadeOut, end, time));
  return clamp(Math.min(enter, exit));
}

// --- Milestone / Logarithmic Counter with brief readability pauses ---
export function milestoneCounter(u, startVal, endVal, pauseAt = 0.55) {
  const t = clamp(u);
  // Subtle micro-plateau near pauseAt so the eye can catch the accelerating number
  const plateau = 0.09;
  let shaped;
  if (t < pauseAt - plateau) {
    shaped = cubicOut(t / (pauseAt - plateau)) * 0.52;
  } else if (t < pauseAt + plateau) {
    const p = (t - (pauseAt - plateau)) / (2 * plateau);
    shaped = 0.52 + p * 0.04;
  } else {
    const p = (t - (pauseAt + plateau)) / (1 - (pauseAt + plateau));
    shaped = 0.56 + expoOut(p) * 0.44;
  }
  return lerp(startVal, endVal, shaped);
}

// --- Deterministic Seeded PRNG (Mulberry32) ---
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const EASINGS = {
  linear: (t) => clamp(t),
  cubicOut,
  cubicInOut,
  quartOut,
  quintInOut,
  expoOut,
  expoInOut,
  sineInOut,
  backOut,
  springPop,
  anticipateOut,
};

export function resolveEase(name = "quintInOut") {
  return EASINGS[name] || quintInOut;
}
