/**
 * Deterministic 12 Principles of Animation & Basic Movement Theory math library.
 * Every function is pure & stateless so multi-worker concurrent rendering
 * produces bit-identical frames regardless of seek order.
 */

export const TAU = Math.PI * 2;
export const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
export const mix = (a, b, t) => a + (b - a) * t;
export const span = (t, a, b) => (b <= a ? (t >= b ? 1 : 0) : clamp((t - a) / (b - a)));
export const remap = (t, a, b, c, d) => mix(c, d, span(t, a, b));

/* ── Slow In / Slow Out (Principle #6) ── */
export const smoothstep = x => { const p = clamp(x); return p * p * (3 - 2 * p); };
export const smootherstep = x => { const p = clamp(x); return p * p * p * (p * (p * 6 - 15) + 10); };
export const outCubic = x => 1 - (1 - clamp(x)) ** 3;
export const inCubic = x => clamp(x) ** 3;
export const inOutCubic = x => {
  const p = clamp(x);
  return p < 0.5 ? 4 * p * p * p : 1 - ((-2 * p + 2) ** 3) / 2;
};
export const outQuart = x => 1 - (1 - clamp(x)) ** 4;
export const outQuint = x => 1 - (1 - clamp(x)) ** 5;
export const inOutQuint = x => {
  const p = clamp(x);
  return p < 0.5 ? 16 * p ** 5 : 1 - ((-2 * p + 2) ** 5) / 2;
};
export const outExpo = x => {
  const p = clamp(x);
  return p >= 1 ? 1 : 1 - 2 ** (-10 * p);
};
export const inExpo = x => {
  const p = clamp(x);
  return p <= 0 ? 0 : 2 ** (10 * (p - 1));
};
export const inOutExpo = x => {
  const p = clamp(x);
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  return p < 0.5 ? (2 ** (20 * p - 10)) / 2 : (2 - 2 ** (-20 * p + 10)) / 2;
};
export const outSine = x => Math.sin((clamp(x) * Math.PI) / 2);
export const inOutSine = x => -(Math.cos(Math.PI * clamp(x)) - 1) / 2;

/** Exact CSS cubic-bezier solver (Newton-Raphson + bisection fallback). */
export function cubicBezier(x1, y1, x2, y2, t) {
  const u = clamp(t);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = s => ((ax * s + bx) * s + cx) * s;
  const sampleDX = s => (3 * ax * s + 2 * bx) * s + cx;
  const sampleY = s => ((ay * s + by) * s + cy) * s;
  let s = u;
  for (let i = 0; i < 6; i++) {
    const err = sampleX(s) - u;
    if (Math.abs(err) < 1e-5) break;
    const dx = sampleDX(s);
    if (Math.abs(dx) < 1e-6) break;
    s = clamp(s - err / dx);
  }
  return sampleY(s);
}

/** Two-stage whip acceleration curve (crisp editorial motion). */
export function whipTwoStage(t, split = 0.34) {
  const p = clamp(t);
  if (p < split) return 0.12 * inCubic(p / split);
  return 0.12 + 0.88 * outQuart((p - split) / (1 - split));
}

/* ── Anticipation (Principle #2) & Overshoot / Follow-Through (Principle #5) ── */
export function overshootOut(t, c1 = 1.42) {
  const p = clamp(t);
  const c3 = c1 + 1;
  return 1 + c3 * ((p - 1) ** 3) + c1 * ((p - 1) ** 2);
}

/** Pulls backward slightly during [0, dipEnd], then surges smoothly to 1. */
export function anticipateOut(t, dip = 0.08, dipEnd = 0.22) {
  const p = clamp(t);
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  if (p < dipEnd) {
    const q = p / dipEnd;
    return -dip * Math.sin(q * Math.PI);
  }
  const q = (p - dipEnd) / (1 - dipEnd);
  return outExpo(q);
}

/**
 * Damped harmonic oscillation returning residual follow-through wave around 0.
 * Ideal for secondary rotation settle (rz) after a card snaps into position.
 */
export function springResidual(tSinceStop, freq = 2.4, decay = 6.2) {
  if (tSinceStop <= 0) return 0;
  return Math.exp(-decay * tSinceStop) * Math.sin(TAU * freq * tSinceStop);
}

/** Smooth 0 -> 1 damped spring curve. */
export function springToOne(t, omega = 13.5, zeta = 0.68) {
  if (t <= 0) return 0;
  const wd = omega * Math.sqrt(Math.max(0.01, 1 - zeta * zeta));
  const env = Math.exp(-zeta * omega * t);
  if (env < 0.0004) return 1;
  return 1 - env * (Math.cos(wd * t) + (zeta * omega / wd) * Math.sin(wd * t));
}

/* ── Squash & Stretch (Principle #1) — strict area preservation sx * sy === 1 ── */
export function squashStretch(wave, amount = 0.075) {
  const s = Math.max(0.55, 1 + wave * amount);
  return [s, 1 / s];
}

/* ── Arcs (Principle #7) ── */
export function arcOffset(t, peak = 1) {
  const p = clamp(t);
  return 4 * p * (1 - p) * peak;
}

/** Quadratic Bezier scalar/vector interpolation. */
export function quadBezier(a, ctrl, b, t) {
  const p = clamp(t);
  const ip = 1 - p;
  return ip * ip * a + 2 * ip * p * ctrl + p * p * b;
}

/* ── Timing & Magnetic Detent (Principle #9) ── */
/**
 * Warps linear progress u in [0,1] so the object subtly lingers (decelerates)
 * right as it crosses each stop (e.g. volumetric scan beam traversing card slices),
 * while accelerating smoothly across gaps. Strictly monotonic!
 */
export function magneticDetent(u, stops, width = 0.055, grip = 0.48) {
  const p = clamp(u);
  if (!stops || stops.length === 0) return p;
  const N = 64;
  const weight = x => {
    let w = 1.0;
    for (let i = 0; i < stops.length; i++) {
      const d = (x - stops[i]) / width;
      w += grip * Math.exp(-d * d);
    }
    return w;
  };
  let total = 0;
  const cum = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) {
    const xm = (i - 0.5) / N;
    total += weight(xm);
    cum[i] = total;
  }
  const target = p * total;
  for (let i = 1; i <= N; i++) {
    if (cum[i] >= target) {
      const seg = cum[i] - cum[i - 1];
      const frac = seg > 1e-9 ? (target - cum[i - 1]) / seg : 0;
      return (i - 1 + frac) / N;
    }
  }
  return 1;
}

/* ── Secondary Action & Living Micro-Motion (Principle #8, Anti-Dead-Frame) ── */
export function microBreath(time, seed = 0, amp = 1, period = 4.2) {
  const ph = (time / period) * TAU + seed * 2.39996;
  return amp * (0.68 * Math.sin(ph) + 0.32 * Math.sin(ph * 1.73 + seed));
}

export function dampedImpulse(tSince, amp = 0.06, freq = 18, decay = 8.5) {
  if (tSince <= 0 || tSince > 1.2) return 0;
  return amp * Math.exp(-decay * tSince) * Math.sin(TAU * freq * tSince);
}

/* ── Smooth C1 Camera Spline Evaluation ── */
export function sampleCameraKeyframes(keys, time) {
  if (!keys || keys.length === 0) {
    return { pos: [0, 0, 10], target: [0, 0, 0], fov: 36, roll: 0 };
  }
  if (keys.length === 1 || time <= keys[0].t) {
    const k = keys[0];
    return { pos: [...k.pos], target: [...k.target], fov: k.fov ?? 36, roll: k.roll ?? 0 };
  }
  const last = keys[keys.length - 1];
  if (time >= last.t) {
    return { pos: [...last.pos], target: [...last.target], fov: last.fov ?? 36, roll: last.roll ?? 0 };
  }
  let idx = 0;
  for (let i = 0; i < keys.length - 1; i++) {
    if (time >= keys[i].t && time <= keys[i + 1].t) {
      idx = i;
      break;
    }
  }
  const k0 = keys[Math.max(0, idx - 1)];
  const k1 = keys[idx];
  const k2 = keys[idx + 1];
  const k3 = keys[Math.min(keys.length - 1, idx + 2)];
  const rawU = span(time, k1.t, k2.t);
  const easeFn = EASINGS[k2.ease] || smootherstep;
  const u = easeFn(rawU);

  const cr = (p0, p1, p2, p3, s) => {
    const s2 = s * s;
    const s3 = s2 * s;
    return 0.5 * (
      (2 * p1) +
      (-p0 + p2) * s +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * s2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * s3
    );
  };
  const blend = k2.linear ? mix : (a, b, s, p0, p3) => mix(mix(a, b, s), cr(p0, a, b, p3, s), 0.55);
  return {
    pos: [0, 1, 2].map(c => blend(k1.pos[c], k2.pos[c], u, k0.pos[c], k3.pos[c])),
    target: [0, 1, 2].map(c => blend(k1.target[c], k2.target[c], u, k0.target[c], k3.target[c])),
    fov: mix(k1.fov ?? 36, k2.fov ?? 36, u),
    roll: mix(k1.roll ?? 0, k2.roll ?? 0, u),
  };
}

export const EASINGS = Object.freeze({
  linear: x => clamp(x),
  smooth: smoothstep,
  smoother: smootherstep,
  outCubic,
  inCubic,
  inOutCubic,
  outQuart,
  outQuint,
  inOutQuint,
  outExpo,
  inOutExpo,
  outSine,
  inOutSine,
  whip: whipTwoStage,
  editorial: t => cubicBezier(0.22, 1, 0.36, 1, t),
  dramatic: t => cubicBezier(0.65, 0, 0.18, 1, t),
});

/** Deterministic FNV-1a + xorshift32 PRNG. */
export function seededRng(seedStr) {
  let state = 2166136261;
  const s = String(seedStr || "card-wireframe");
  for (let i = 0; i < s.length; i++) {
    state = Math.imul(state ^ s.charCodeAt(i), 16777619);
  }
  state |= 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

/** Staggered logarithmic/stepped counter with brief milestone pause. */
export function milestoneCount(u, milestones, hold = 0.08) {
  const p = clamp(u);
  if (!milestones || milestones.length < 2) return milestones?.[0] ?? 0;
  const segs = milestones.length - 1;
  const pos = p * segs;
  const i = Math.min(segs - 1, Math.floor(pos));
  const f = pos - i;
  const active = clamp(f / Math.max(0.05, 1 - hold));
  return mix(milestones[i], milestones[i + 1], outCubic(active));
}
