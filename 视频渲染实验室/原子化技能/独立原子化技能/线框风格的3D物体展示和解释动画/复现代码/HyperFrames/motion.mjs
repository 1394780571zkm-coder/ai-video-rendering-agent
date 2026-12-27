/**
 * motion.mjs — Disney 12 Animation Principles + Fundamental Motion Theory
 * Pure stateless deterministic math functions (safe for multi-worker concurrent frame rendering).
 */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
export const mix = (a, b, t) => a + (b - a) * t;
export const invMix = (a, b, v) => (Math.abs(b - a) < 1e-8 ? 0 : (v - a) / (b - a));
export const span = (t, t0, t1) => clamp(invMix(t0, t1, t));
export const smoothstep = (x) => {
  const p = clamp(x);
  return p * p * (3 - 2 * p);
};
export const smootherstep = (x) => {
  const p = clamp(x);
  return p * p * p * (p * (p * 6 - 15) + 10);
};

// ── Principle 5: Slow-In & Slow-Out ──────────────────────────────────────────
export const easeInCubic = (x) => clamp(x) ** 3;
export const easeOutCubic = (x) => 1 - (1 - clamp(x)) ** 3;
export const easeInOutCubic = (x) => {
  const p = clamp(x);
  return p < 0.5 ? 4 * p * p * p : 1 - ((-2 * p + 2) ** 3) / 2;
};
export const easeOutQuart = (x) => 1 - (1 - clamp(x)) ** 4;
export const easeInQuart = (x) => clamp(x) ** 4;
export const easeInOutQuart = (x) => {
  const p = clamp(x);
  return p < 0.5 ? 8 * p ** 4 : 1 - ((-2 * p + 2) ** 4) / 2;
};
export const easeOutQuint = (x) => 1 - (1 - clamp(x)) ** 5;
export const easeInOutQuint = (x) => {
  const p = clamp(x);
  return p < 0.5 ? 16 * p ** 5 : 1 - ((-2 * p + 2) ** 5) / 2;
};
export const easeOutExpo = (x) => {
  const p = clamp(x);
  return p >= 1 ? 1 : 1 - 2 ** (-10 * p);
};
export const easeInOutExpo = (x) => {
  const p = clamp(x);
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  return p < 0.5 ? (2 ** (20 * p - 10)) / 2 : (2 - 2 ** (-20 * p + 10)) / 2;
};

// ── Principle 4: Follow-Through & Overshoot (Back / Damped Spring) ───────────
export function easeOutBack(x, s = 1.45) {
  const p = clamp(x) - 1;
  return 1 + (s + 1) * p * p * p + s * p * p;
}

export function easeInBack(x, s = 1.35) {
  const p = clamp(x);
  return (s + 1) * p * p * p - s * p * p;
}

/** Physically damped harmonic spring response (0 -> 1 with controllable bounce). */
export function springOut(x, freq = 2.6, damp = 6.2) {
  const p = clamp(x);
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const decay = Math.exp(-damp * p);
  const raw = 1 - decay * (Math.cos(TAU * freq * p) + (damp / (TAU * freq)) * Math.sin(TAU * freq * p));
  // Blend cleanly to 1.0 over last 8% to guarantee exact resting state
  return mix(raw, 1, smoothstep((p - 0.88) / 0.12));
}

/** Articulated hinge curve (e.g., 4-flap cardboard box lid opening with light elastic settle). */
export function hingeOpen(u, overshootDeg = 6, maxDeg = 124) {
  const p = clamp(u);
  if (p <= 0) return 0;
  if (p >= 1) return maxDeg * DEG;
  const base = easeOutQuart(p);
  const settle = Math.sin(Math.PI * clamp((p - 0.55) / 0.45)) * overshootDeg * Math.exp(-3.2 * Math.max(0, p - 0.55));
  return (base * maxDeg + settle) * DEG;
}

// ── Principle 1: Squash & Stretch (Volume-Preserving!) ───────────────────────
/**
 * Returns { sx, sy, sz } keeping sx * sy * sz ≈ 1.
 * Negative phase = impact squash (wider & shorter), positive = stretch (taller & narrower).
 */
export function squashStretch(u, amp = 0.14, bounces = 1.5) {
  const p = clamp(u);
  if (p <= 0 || p >= 1) return { sx: 1, sy: 1, sz: 1 };
  const wave = -Math.sin(p * Math.PI * bounces * 2) * Math.exp(-5.0 * p) * amp;
  const sy = Math.max(0.65, 1 + wave);
  const inv = 1 / Math.sqrt(sy);
  return { sx: inv, sy, sz: inv };
}

/** Emblem / seal stamp impact: starts enlarged (1.38x), compresses on surface (0.93x), settles (1.0x). */
export function stampImpact(u) {
  const p = clamp(u);
  if (p <= 0) return { scale: 0, alpha: 0, flash: 0, recoil: 0 };
  if (p < 0.36) {
    const k = easeInQuart(p / 0.36);
    return { scale: mix(1.48, 0.91, k), alpha: clamp(k * 1.6), flash: 0, recoil: 0 };
  }
  const r = (p - 0.36) / 0.64;
  const settle = 1 - 0.09 * Math.exp(-6.5 * r) * Math.cos(r * Math.PI * 2.4);
  const flash = Math.exp(-9.0 * r);
  const recoil = Math.sin(r * Math.PI * 1.8) * Math.exp(-5.5 * r);
  return { scale: settle, alpha: 1, flash, recoil };
}

// ── Principle 2: Anticipation ────────────────────────────────────────────────
/** Slight dip backward before launching forward (dip > 0 pulls below 0 briefly). */
export function anticipateOut(u, dip = 0.08, split = 0.22) {
  const p = clamp(u);
  if (p < split) {
    const k = p / split;
    return -dip * Math.sin(k * Math.PI);
  }
  return easeOutCubic((p - split) / (1 - split));
}

// ── Principle 8: Timing & Spacing (Snowball Acceleration & Milestone Dwell) ──
/** Exponential "snowball" curve: holds calm at start, crashes dramatically after knee. */
export function snowballCurve(u, power = 3.3, kneeBlend = 0.14) {
  const p = clamp(u);
  return mix(p, p ** power, 1 - kneeBlend) * (1 - 0) / 1;
}

/**
 * Multi-stage value ramp with explicit dwell pauses at milestones.
 * stops: [{ t, v, ease? }] sorted by ascending t.
 */
export function milestoneRamp(t, stops) {
  if (!stops || stops.length === 0) return 0;
  if (t <= stops[0].t) return stops[0].v;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t <= b.t) {
      const u = invMix(a.t, b.t, t);
      const fn = EASINGS[b.ease || "inOutCubic"] || easeInOutCubic;
      return mix(a.v, b.v, fn(u));
    }
  }
  return stops[stops.length - 1].v;
}

/** Stateless inertial drag approximation: evaluates fn(t) with tiny delayed spring lag. */
export function evaluateWithLag(fn, t, lagSec = 0.045, overshoot = 0.16) {
  const now = fn(t);
  const prev = fn(Math.max(0, t - lagSec));
  const prev2 = fn(Math.max(0, t - lagSec * 2.1));
  const vel = now - prev;
  const accel = (now - prev) - (prev - prev2);
  return prev + vel * (0.42) - accel * overshoot;
}

// ── Principle 6: Arcs (Cubic Bézier 3D & Catmull-Rom Spline) ─────────────────
export function cubicBezier3(p0, p1, p2, p3, u) {
  const t = clamp(u);
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
    a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2],
  ];
}

export function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

/** Evaluate smooth multi-keyframe camera spline (supports yaw, pitch/height, dist, target[3], fov, roll). */
export function evalCameraTrack(t, keys) {
  if (!keys || keys.length === 0) {
    return { yaw: 28, height: 4.5, dist: 10.5, target: [0, 1.2, 0], fov: 36, roll: 0 };
  }
  if (keys.length === 1 || t <= keys[0].at) return cloneKey(keys[0]);
  const last = keys[keys.length - 1];
  if (t >= last.at) return cloneKey(last);

  let idx = 0;
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i].at && t <= keys[i + 1].at) {
      idx = i;
      break;
    }
  }
  const k1 = keys[idx];
  const k2 = keys[idx + 1];
  const k0 = keys[Math.max(0, idx - 1)];
  const k3 = keys[Math.min(keys.length - 1, idx + 2)];
  const rawU = invMix(k1.at, k2.at, t);
  const easeFn = EASINGS[k2.ease || "inOutCubic"] || easeInOutCubic;
  const u = easeFn(rawU);

  const useSpline = k2.spline !== false && keys.length >= 3;
  const interp = (f, def) => {
    const v1 = k1[f] ?? def;
    const v2 = k2[f] ?? def;
    if (!useSpline) return mix(v1, v2, u);
    const v0 = k0[f] ?? v1;
    const v3 = k3[f] ?? v2;
    return catmullRom(v0, v1, v2, v3, u);
  };
  const tgt = [0, 1, 2].map((ax) => {
    const v1 = (k1.target || [0, 0, 0])[ax];
    const v2 = (k2.target || [0, 0, 0])[ax];
    if (!useSpline) return mix(v1, v2, u);
    const v0 = (k0.target || k1.target || [0, 0, 0])[ax];
    const v3 = (k3.target || k2.target || [0, 0, 0])[ax];
    return catmullRom(v0, v1, v2, v3, u);
  });
  return {
    yaw: interp("yaw", 0),
    height: interp("height", 4),
    dist: interp("dist", 10),
    fov: interp("fov", 36),
    roll: interp("roll", 0),
    target: tgt,
  };
}

function cloneKey(k) {
  return {
    yaw: k.yaw ?? 0,
    height: k.height ?? 4,
    dist: k.dist ?? 10,
    fov: k.fov ?? 36,
    roll: k.roll ?? 0,
    target: [...(k.target || [0, 0, 0])],
  };
}

// ── Principle 7: Secondary Micro-Dynamics (Zero Dead Frames!) ────────────────
/** Restraint organic camera micro-breathing for hold frames (>1s). */
export function cameraBreath(t, amp = 1.0) {
  return {
    dx: Math.sin(t * 0.71 + 0.4) * 0.022 * amp + Math.sin(t * 1.43) * 0.008 * amp,
    dy: Math.cos(t * 0.59 + 1.1) * 0.018 * amp,
    dz: Math.sin(t * 0.47 + 2.3) * 0.016 * amp,
    dRoll: Math.sin(t * 0.53) * 0.0018 * amp,
  };
}

/** Brief 3-frame fluorescent strobe pulse right before a dramatic headline drop (from U01 S04). */
export function strobePulse(t, start, dur = 0.22) {
  if (t < start || t > start + dur) return 1.0;
  const u = (t - start) / dur;
  const f = Math.floor(u * 6);
  return f % 2 === 0 ? 0.28 : 1.0;
}

/** Deterministic FNV-1a + xorshift32 PRNG (identical output across concurrent render workers). */
export function seeded(seedStr) {
  let state = 2166136261;
  const str = String(seedStr);
  for (let i = 0; i < str.length; i++) {
    state = Math.imul(state ^ str.charCodeAt(i), 16777619);
  }
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

/** Staggered progress for item i of n within [t0, t1]. */
export function staggerSpan(t, t0, stepSec, itemDur, idx) {
  const s = t0 + idx * stepSec;
  return span(t, s, s + itemDur);
}

/** Multi-stop linear RGB hex interpolation. */
export function lerpHex(hexA, hexB, u) {
  const p = clamp(u);
  const a = parseInt(hexA.replace("#", ""), 16);
  const b = parseInt(hexB.replace("#", ""), 16);
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  const r = Math.round(mix(ar, br, p));
  const g = Math.round(mix(ag, bg, p));
  const bl = Math.round(mix(ab, bb, p));
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${bl.toString(16).padStart(2, "0")}`;
}

export const EASINGS = {
  linear: (x) => clamp(x),
  smooth: smoothstep,
  smoother: smootherstep,
  inCubic: easeInCubic,
  outCubic: easeOutCubic,
  inOutCubic: easeInOutCubic,
  inQuart: easeInQuart,
  outQuart: easeOutQuart,
  inOutQuart: easeInOutQuart,
  outQuint: easeOutQuint,
  inOutQuint: easeInOutQuint,
  outExpo: easeOutExpo,
  inOutExpo: easeInOutExpo,
  outBack: (x) => easeOutBack(x, 1.45),
  inBack: (x) => easeInBack(x, 1.35),
  spring: (x) => springOut(x, 2.4, 6.2),
  snowball: (x) => snowballCurve(x, 3.2, 0.12),
};
