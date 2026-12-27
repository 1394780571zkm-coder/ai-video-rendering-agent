/**
 * motion.mjs — Deterministic Disney 12 Principles of Animation & Camera Cinematography math.
 * 100% stateless pure functions of time `t`, guaranteeing rock-solid parallel frame rendering.
 */

export const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (b === a ? 0 : clamp((v - a) / (b - a), 0, 1));
export const smoothstep = (a, b, v) => {
  const x = invLerp(a, b, v);
  return x * x * (3 - 2 * x);
};
export const smootherstep = (a, b, v) => {
  const x = invLerp(a, b, v);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

// Standard Easing Suite (Principle #6 Slow In & Slow Out)
export const easeInQuad = (t) => { const x = clamp(t); return x * x; };
export const easeOutQuad = (t) => { const x = clamp(t); return 1 - (1 - x) * (1 - x); };
export const easeInOutQuad = (t) => { const x = clamp(t); return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; };
export const easeOutCubic = (t) => { const x = clamp(t); return 1 - Math.pow(1 - x, 3); };
export const easeInCubic = (t) => { const x = clamp(t); return x * x * x; };
export const easeInOutCubic = (t) => { const x = clamp(t); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
export const easeOutQuart = (t) => { const x = clamp(t); return 1 - Math.pow(1 - x, 4); };
export const easeInOutQuart = (t) => { const x = clamp(t); return x < 0.5 ? 8 * Math.pow(x, 4) : 1 - Math.pow(-2 * x + 2, 4) / 2; };
export const easeOutQuint = (t) => { const x = clamp(t); return 1 - Math.pow(1 - x, 5); };
export const easeInOutQuint = (t) => { const x = clamp(t); return x < 0.5 ? 16 * Math.pow(x, 5) : 1 - Math.pow(-2 * x + 2, 5) / 2; };
export const easeOutExpo = (t) => { const x = clamp(t); return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x); };
export const easeInOutExpo = (t) => {
  const x = clamp(t);
  if (x === 0 || x === 1) return x;
  return x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2;
};

// Principle #2 Anticipation & #5 Overshoot
export function easeOutBack(t, s = 1.70158) {
  const x = clamp(t) - 1;
  return 1 + (s + 1) * x * x * x + s * x * x;
}
export function easeInBack(t, s = 1.55) {
  const x = clamp(t);
  return (s + 1) * x * x * x - s * x * x;
}
export function springOut(t, freq = 10.5, damp = 6.2) {
  const x = clamp(t);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return 1 - Math.exp(-damp * x) * Math.cos(freq * x);
}

// Elastic pop with subtle overshoot (ideal for badge flips & wireframe cage emergence)
export function elasticPop(t, overshoot = 1.12) {
  const x = clamp(t);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x < 0.62) {
    return easeOutCubic(x / 0.62) * overshoot;
  }
  const u = (x - 0.62) / 0.38;
  return lerp(overshoot, 1.0, easeInOutQuad(u));
}

// Principle #1 Squash & Stretch + #2 Anticipation + #5 Follow-Through Jump
// Returns full physical deformation & ground-shadow detachment response.
export function squashStretchJump(p, height = 0.72, squashAmt = 0.11) {
  const x = clamp(p);
  if (x <= 0 || x >= 1) {
    return { y: 0, sx: 1, sy: 1, sz: 1, shadowScale: 1, shadowAlpha: 1, impact: 0 };
  }
  // Phase 1: Anticipation crouch (0.00 -> 0.18)
  if (x < 0.18) {
    const u = Math.sin((x / 0.18) * Math.PI * 0.5);
    const sy = 1 - squashAmt * u;
    const sxz = 1 / Math.sqrt(sy);
    return { y: -0.04 * u, sx: sxz, sy, sz: sxz, shadowScale: 1 + 0.05 * u, shadowAlpha: 1, impact: 0 };
  }
  // Phase 2: Parabolic airborne flight (0.18 -> 0.72)
  if (x < 0.72) {
    const u = (x - 0.18) / 0.54;
    const arc = 4 * u * (1 - u); // 0 -> 1 -> 0
    const vel = Math.abs(1 - 2 * u); // fast at launch & landing, slow at apex
    const stretch = 1 + squashAmt * 0.9 * vel;
    const sxz = 1 / Math.sqrt(stretch);
    return {
      y: height * arc,
      sx: sxz,
      sy: stretch,
      sz: sxz,
      shadowScale: lerp(1.0, 0.76, arc),
      shadowAlpha: lerp(1.0, 0.58, arc),
      impact: 0,
    };
  }
  // Phase 3: Contact impact squash & damped elastic settle (0.72 -> 1.00)
  const u = (x - 0.72) / 0.28;
  const decay = Math.exp(-5.0 * u);
  const wave = Math.sin(u * Math.PI * 2.2) * decay;
  const sy = 1 - squashAmt * 1.15 * Math.max(0, Math.sin(Math.min(1, u * 2.4) * Math.PI)) + 0.03 * wave;
  const sxz = 1 / Math.sqrt(Math.max(0.75, sy));
  const impact = clamp(1 - Math.abs(u - 0.08) * 9, 0, 1);
  return {
    y: 0,
    sx: sxz,
    sy,
    sz: sxz,
    shadowScale: 1 + (sxz - 1) * 0.7,
    shadowAlpha: 1,
    impact,
  };
}

// Principle #7 Arcs: Curved 3D trajectory with parabolic lift, lateral sweep & magnetic snap settle
export function parabolicArc3D(from, to, p, arcHeight = 0.95, lateralOffset = 0.0) {
  const x = clamp(p);
  // Subtle anticipation kickback (0..0.08) then smooth S-curve travel (0.08..0.88) then micro-settle
  const travel = easeInOutCubic(x);
  const arc = Math.sin(travel * Math.PI);
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const len = Math.hypot(dx, dz) || 1;
  const perpX = -dz / len;
  const perpZ = dx / len;

  // Damped magnetic settle micro-bounce at arrival
  const bounce = x > 0.86 ? Math.sin(((x - 0.86) / 0.14) * Math.PI) * 0.045 : 0;
  return [
    lerp(from[0], to[0], travel) + perpX * lateralOffset * arc,
    lerp(from[1], to[1], travel) + arcHeight * arc + bounce,
    lerp(from[2], to[2], travel) + perpZ * lateralOffset * arc,
  ];
}

// Principle #5 Overlapping Action: Staggered window helper
export function staggerWindow(t, start, dur, index, step = 0.11) {
  return invLerp(start + index * step, start + index * step + dur, t);
}

// Two-stage spin (e.g. 360° whip spin with slow-in, crisp whip, slow-out)
export function whipSpinAngle(p, turns = 1) {
  const x = clamp(p);
  return easeInOutQuart(x) * Math.PI * 2 * turns;
}

// Subtle living breathing motion (prevents dead static holds > 1s)
export function microFloat(t, phase = 0, amp = 0.045, speed = 1.65) {
  return Math.sin(t * speed + phase) * amp;
}

/**
 * Multi-keyframe Cinematic Camera Rig.
 * Smoothly interpolates position, target, FOV (telephoto 2D feel -> wide 3D architectural feel),
 * roll banking, and subtle organic breathing drift.
 *
 * Each keyframe: { t, pos: [x,y,z], target: [x,y,z], fov, roll?, ease? }
 */
export function evaluateCameraRig(keyframes, t, breathAmp = 1.0) {
  if (!keyframes || keyframes.length === 0) {
    return { pos: [0, 3.2, 8.8], target: [0, 0.8, 0], fov: 26, roll: 0 };
  }
  if (t <= keyframes[0].t) {
    return addCameraBreath(keyframes[0], t, breathAmp);
  }
  const last = keyframes[keyframes.length - 1];
  if (t >= last.t) {
    return addCameraBreath(last, t, breathAmp);
  }
  let a = keyframes[0];
  let b = last;
  for (let i = 0; i < keyframes.length - 1; i++) {
    if (t >= keyframes[i].t && t <= keyframes[i + 1].t) {
      a = keyframes[i];
      b = keyframes[i + 1];
      break;
    }
  }
  const raw = invLerp(a.t, b.t, t);
  const easeFn = b.ease || easeInOutQuart;
  const k = easeFn(raw);
  // Subtle orbital arc lift if requested
  const arcY = (b.arcLift || 0) * Math.sin(k * Math.PI);
  const arcX = (b.arcSwing || 0) * Math.sin(k * Math.PI);
  const state = {
    pos: [
      lerp(a.pos[0], b.pos[0], k) + arcX,
      lerp(a.pos[1], b.pos[1], k) + arcY,
      lerp(a.pos[2], b.pos[2], k),
    ],
    target: [
      lerp(a.target[0], b.target[0], k),
      lerp(a.target[1], b.target[1], k),
      lerp(a.target[2], b.target[2], k),
    ],
    fov: lerp(a.fov ?? 28, b.fov ?? 28, k),
    roll: lerp(a.roll ?? 0, b.roll ?? 0, k),
  };
  return addCameraBreath(state, t, breathAmp);
}

function addCameraBreath(cam, t, amp) {
  if (!amp) return cam;
  return {
    pos: [
      cam.pos[0] + Math.sin(t * 0.55) * 0.055 * amp,
      cam.pos[1] + Math.cos(t * 0.42) * 0.038 * amp,
      cam.pos[2] + Math.sin(t * 0.36 + 1.2) * 0.04 * amp,
    ],
    target: [
      cam.target[0] + Math.sin(t * 0.48 + 0.7) * 0.015 * amp,
      cam.target[1] + Math.cos(t * 0.52) * 0.012 * amp,
      cam.target[2],
    ],
    fov: cam.fov ?? 28,
    roll: (cam.roll ?? 0) + Math.sin(t * 0.38) * 0.0025 * amp,
  };
}
