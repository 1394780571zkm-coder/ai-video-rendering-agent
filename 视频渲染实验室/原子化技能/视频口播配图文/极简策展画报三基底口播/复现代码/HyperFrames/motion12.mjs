/**
 * Disney 12 Principles of Animation — Deterministic Pure-Function Physics Engine
 * Every motion curve is stateless f(t) -> value so parallel HyperFrames workers render 0-jitter frames.
 */

export function clamp01(x) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(t) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

// Principle 6: Slow In and Slow Out
export function easeOutExpo(t) {
  const x = clamp01(t);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

export function easeInOutQuint(t) {
  const x = clamp01(t);
  return x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2;
}

export function easeInOutCubic(t) {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

// Principle 10: Exaggeration & Elastic Overshoot
export function easeOutBack(t, overshoot = 1.45) {
  const x = clamp01(t);
  const u = x - 1;
  return 1 + (overshoot + 1) * u * u * u + overshoot * u * u;
}

export function springSettle(t, omega = 12.5, zeta = 0.68) {
  const x = clamp01(t);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const decay = Math.exp(-zeta * omega * x);
  const w = omega * Math.sqrt(Math.max(0.01, 1 - zeta * zeta));
  const raw = 1 - decay * (Math.cos(w * x) + (zeta * omega / w) * Math.sin(w * x));
  const endDecay = Math.exp(-zeta * omega);
  const endVal = 1 - endDecay * (Math.cos(w) + (zeta * omega / w) * Math.sin(w));
  return raw / Math.max(0.001, endVal);
}

// Principle 2: Anticipation (brief counter-dip before main launch)
export function anticipationEase(t, antFrac = 0.14, dipAmp = 0.065) {
  const x = clamp01(t);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x < antFrac) {
    const u = x / antFrac;
    return -Math.sin(u * Math.PI) * dipAmp;
  }
  const u = (x - antFrac) / (1 - antFrac);
  return easeInOutQuint(u);
}

// Principle 7: Arcs (quadratic Bezier curved travel path, never stiff straight diagonal)
export function bezierArc(x0, y0, x1, y1, p, bend = 0.16) {
  const t = clamp01(p);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return { x: lerp(x0, x1, p), y: lerp(y0, y1, p) };
  // Perpendicular arc control point biased gently upward for natural lift
  let nx = -dy / dist;
  let ny = dx / dist;
  if (ny > 0) { nx = -nx; ny = -ny; }
  const lift = Math.min(dist * bend, 160);
  const cx = (x0 + x1) * 0.5 + nx * lift;
  const cy = (y0 + y1) * 0.5 + ny * lift;
  const omt = 1 - t;
  return {
    x: omt * omt * x0 + 2 * omt * t * cx + t * t * x1,
    y: omt * omt * y0 + 2 * omt * t * cy + t * t * y1,
  };
}

// Principle 1: Squash & Stretch (volume-preserving sx * sy === 1)
export function squashStretch(vx, vy, maxAmp = 0.042) {
  const speed = Math.hypot(vx, vy);
  if (speed < 0.001) return { sx: 1, sy: 1 };
  const s = Math.min(maxAmp, speed * 0.032);
  const horizDom = (Math.abs(vx) - Math.abs(vy)) / (Math.abs(vx) + Math.abs(vy) + 1e-5);
  const sx = 1 + horizDom * s;
  const sy = 1 / sx;
  return { sx, sy };
}

// Principle 5: Follow Through & Overlapping Action
export function staggerP(localT, idx, gap = 0.068, dur = 0.42) {
  return clamp01((localT - idx * gap) / Math.max(0.05, dur));
}

export function laggedEase(rawP, lag = 0.08, fn = easeInOutQuint) {
  if (rawP <= 0) return 0;
  if (rawP >= 1) return 1;
  return fn(clamp01((rawP - lag) / (1 - lag)));
}

// Principle 8: Secondary Action (alive breathing on >1s reading holds; zero dead frames)
export function microBreathe(t, phase = 0) {
  return {
    floatY: Math.sin(t * 1.85 + phase) * 3.2,
    floatX: Math.cos(t * 1.15 + phase * 1.3) * 1.6,
    pulse: 0.5 + 0.5 * Math.sin(t * 2.6 + phase),
    tilt: Math.sin(t * 1.2 + phase) * 0.35,
  };
}

// Principle 9: Timing — Logarithmic / decelerating counter with milestone micro-pauses
export function milestoneCount(p, startVal, endVal) {
  const x = clamp01(p);
  if (x >= 1) return endVal;
  // Crisp fast acceleration then readable deceleration with brief reading pause near 82%
  const curved = x < 0.78
    ? easeOutExpo(x / 0.78) * 0.90
    : 0.90 + easeInOutCubic((x - 0.78) / 0.22) * 0.10;
  return lerp(startVal, endVal, curved);
}

// Entry + Exit envelope with crisp anticipation pop & clean release
export function itemEnvelope(t, start, end, enterDur = 0.48, exitDur = 0.28) {
  if (t < start || t > end) return { visible: false, enter: 0, exit: 0, alpha: 0, localT: 0 };
  const localT = t - start;
  const remain = end - t;
  const enter = clamp01(localT / Math.max(0.05, enterDur));
  const exit = remain < exitDur ? clamp01(remain / Math.max(0.05, exitDur)) : 1;
  return {
    visible: true,
    enter,
    exit,
    pop: easeOutBack(enter, 1.28) * (0.88 + 0.12 * easeInOutCubic(exit)),
    alpha: smoothstep(clamp01(localT / Math.min(0.18, enterDur * 0.45))) * easeInOutCubic(exit),
    localT,
    remain,
  };
}
