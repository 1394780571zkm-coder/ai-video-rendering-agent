/**
 * 12 Principles of Animation & Basic Motion Theory Physics Library
 * 100% pure deterministic functions of time t — safe for multi-worker concurrent frame rendering!
 */

export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const mix = (a, b, u) => a + (b - a) * u;
export const span = (t, t0, t1) => clamp((t - t0) / Math.max(1e-6, t1 - t0), 0, 1);

export const smoothstep = (u) => {
  const x = clamp(u);
  return x * x * (3 - 2 * x);
};

export const smootherstep = (u) => {
  const x = clamp(u);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

export const outCubic = (u) => 1 - Math.pow(1 - clamp(u), 3);
export const inCubic = (u) => Math.pow(clamp(u), 3);
export const inOutCubic = (u) => {
  const x = clamp(u);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
export const outQuart = (u) => 1 - Math.pow(1 - clamp(u), 4);
export const inOutQuart = (u) => {
  const x = clamp(u);
  return x < 0.5 ? 8 * Math.pow(x, 4) : 1 - Math.pow(-2 * x + 2, 4) / 2;
};
export const outQuint = (u) => 1 - Math.pow(1 - clamp(u), 5);
export const outExpo = (u) => {
  const x = clamp(u);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
};
export const inOutExpo = (u) => {
  const x = clamp(u);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2;
};

/** Principle: Overshoot & Follow-Through (Elastic Back Ease) */
export function outBack(u, overshoot = 1.45) {
  const x = clamp(u);
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
}

/** Principle: Anticipation -> Explosive Launch -> Velvet Settle */
export function anticipateOut(u, pull = 0.14, split = 0.22) {
  const x = clamp(u);
  if (x < split) {
    const p = x / split;
    return -pull * Math.sin(p * Math.PI);
  }
  const q = (x - split) / (1 - split);
  return mix(0, 1, outBack(q, 1.15));
}

/** Principle: Squash & Stretch (strict area preservation sx * sy === 1) */
export function squashStretch(pulse, amp = 0.10) {
  const sx = Math.exp(pulse * amp);
  return { sx, sy: 1 / sx };
}

/** Principle: Follow-Through & Overlapping Damped Spring Residual */
export function springResidual(dt, amp = 1.0, decay = 6.2, freq = 15.0) {
  if (dt <= 0) return 0;
  return amp * Math.exp(-decay * dt) * Math.sin(freq * dt);
}

/** Principle: Two-Stage Whip-Pan Acceleration + Silky Braking */
export function whipTwoStage(u) {
  const x = clamp(u);
  if (x < 0.35) {
    const p = x / 0.35;
    return 0.42 * p * p * p;
  }
  const q = (x - 0.35) / 0.65;
  return 0.42 + 0.58 * outQuart(q);
}

/** Principle: Magnetic Detent (micro-hesitation around milestone stops) */
export function magneticDetent(u, stops = [], radius = 0.055, strength = 0.48) {
  let y = clamp(u);
  for (const s of stops) {
    const d = y - s;
    const w = Math.exp(-(d * d) / (2 * radius * radius));
    y -= d * w * strength;
  }
  return clamp(y);
}

/** Principle: Arc Motion (Quadratic Bezier 2D & 3D) */
export function bezierArc2D(p0, p1, p2, u) {
  const t = clamp(u);
  const mt = 1 - t;
  return [
    mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
    mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
  ];
}

export function bezierArc3D(p0, p1, p2, u) {
  const t = clamp(u);
  const mt = 1 - t;
  return [
    mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
    mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
    mt * mt * p0[2] + 2 * mt * t * p1[2] + t * t * p2[2],
  ];
}

/** Principle: Physical Impact Micro-Impulse */
export function dampedImpulse(t, tHit, amp = 0.045, decay = 9.0, freq = 26.0) {
  const dt = t - tHit;
  if (dt <= 0 || dt > 1.2) return 0;
  return amp * Math.exp(-decay * dt) * Math.sin(freq * dt);
}

/** Principle: Secondary Micro-Motion (Anti-Dead-Frame Living Breath) */
export function microBreath(t, phase = 0, amp = 0.025, speed = 1.35) {
  return Math.sin(t * speed + phase) * amp + Math.cos(t * speed * 0.61 + phase * 1.7) * amp * 0.42;
}

/**
 * Smooth Catmull-Rom + Smootherstep 3D Camera Choreography Sampler
 * Keyframe format: { t, pos: [x,y,z], look: [x,y,z], fov?: 34, roll?: 0 }
 */
function catmullRomScalar(p0, p1, p2, p3, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * u +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * u3
  );
}

export function sampleCameraKeyframes(kfs, t) {
  if (!kfs || kfs.length === 0) {
    return { pos: [0, 0, 12], look: [0, 0, 0], fov: 34, roll: 0 };
  }
  if (t <= kfs[0].t || kfs.length === 1) {
    const k = kfs[0];
    return { pos: [...k.pos], look: [...k.look], fov: k.fov ?? 34, roll: k.roll ?? 0 };
  }
  const last = kfs[kfs.length - 1];
  if (t >= last.t) {
    return { pos: [...last.pos], look: [...last.look], fov: last.fov ?? 34, roll: last.roll ?? 0 };
  }

  let idx = 0;
  for (let i = 0; i < kfs.length - 1; i++) {
    if (t >= kfs[i].t && t <= kfs[i + 1].t) {
      idx = i;
      break;
    }
  }
  const k0 = kfs[Math.max(0, idx - 1)];
  const k1 = kfs[idx];
  const k2 = kfs[idx + 1];
  const k3 = kfs[Math.min(kfs.length - 1, idx + 2)];
  const rawU = span(t, k1.t, k2.t);
  const easeFn = k2.ease === "whip" ? whipTwoStage : (k2.ease === "expo" ? inOutExpo : smootherstep);
  const u = easeFn(rawU);

  // Blend 70% Catmull-Rom arc + 30% direct lerp to eliminate overshoot wobble while preserving lush curves
  const cr = (a, b, c, d) => mix(mix(b, c, u), catmullRomScalar(a, b, c, d, u), k2.linear ? 0 : 0.65);

  const pos = [0, 1, 2].map((j) => cr(k0.pos[j], k1.pos[j], k2.pos[j], k3.pos[j]));
  const look = [0, 1, 2].map((j) => cr(k0.look[j], k1.look[j], k2.look[j], k3.look[j]));
  const fov = mix(k1.fov ?? 34, k2.fov ?? 34, u);
  // Automatic subtle banking roll during fast lateral moves + authored roll
  const dx = k2.pos[0] - k1.pos[0];
  const autoBank = Math.sin(rawU * Math.PI) * clamp(-dx * 0.0042, -0.045, 0.045);
  const roll = mix(k1.roll ?? 0, k2.roll ?? 0, u) + (k2.noBank ? 0 : autoBank);
  return { pos, look, fov, roll };
}
