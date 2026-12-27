// Deterministic Disney 12-Principle Motion Math & 3D Camera Track Engine.
// 100% pure functions of time `t` so multi-worker HyperFrames rendering has zero jitter.

export const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (Math.abs(b - a) < 1e-6 ? 0 : clamp((v - a) / (b - a)));

export function segProgress(t, start, end) {
  return invLerp(start, end, t);
}

// --- Core Easing Curves (Slow In / Slow Out / Overshoot / Anticipation) ---
export const easeLinear = (t) => clamp(t);
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t), 3);
export const easeInCubic = (t) => Math.pow(clamp(t), 3);
export const easeInOutCubic = (t) => {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
export const easeOutExpo = (t) => {
  const x = clamp(t);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
};
export const easeInOutQuint = (t) => {
  const x = clamp(t);
  return x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2;
};
export const easeInOutQuart = (t) => {
  const x = clamp(t);
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
};
export const easeOutQuart = (t) => 1 - Math.pow(1 - clamp(t), 4);
export const easeOutBack = (t, s = 1.65) => {
  const x = clamp(t);
  return 1 + (s + 1) * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2);
};
export const easeInBack = (t, s = 1.35) => {
  const x = clamp(t);
  return (s + 1) * x * x * x - s * x * x;
};

// Disney Anticipation + Overshoot Pop (ideal for pure-white alert card & caliper anchor)
export function springOvershoot(t, zeta = 0.62, omega = 13.5) {
  const x = clamp(t);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const decay = Math.exp(-zeta * omega * x);
  const wd = omega * Math.sqrt(Math.max(0.01, 1 - zeta * zeta));
  const raw = 1 - decay * (Math.cos(wd * x) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * x));
  // Smoothly blend to exact 1.0 near x=1 to avoid terminal jump
  const tail = segProgress(x, 0.86, 1.0);
  return lerp(raw, 1, easeInOutCubic(tail));
}

// Anticipation dip then forward thrust (negative recoil -> smooth surge)
export function anticipationThrust(t, dip = 0.08, dipEnd = 0.16) {
  const x = clamp(t);
  if (x < dipEnd) {
    const u = x / dipEnd;
    return -dip * Math.sin(u * Math.PI);
  }
  const u = (x - dipEnd) / (1 - dipEnd);
  return easeOutCubic(u);
}

const EASE_MAP = {
  linear: easeLinear,
  outCubic: easeOutCubic,
  inCubic: easeInCubic,
  inOutCubic: easeInOutCubic,
  outExpo: easeOutExpo,
  inOutQuint: easeInOutQuint,
  inOutQuart: easeInOutQuart,
  outQuart: easeOutQuart,
  outBack: easeOutBack,
  inBack: easeInBack,
  spring: springOvershoot,
};

export function resolveEase(name) {
  if (typeof name === "function") return name;
  return EASE_MAP[name] || easeInOutCubic;
}

// --- Piecewise Milestone Curve (with deliberate holds for human readability) ---
// points: [{ t: 0, v: 93.1, ease: "inOutCubic" }, { t: 1.5, v: 90.0 }, { t: 1.9, v: 90.0 }, ...]
export function evaluateKeyframes(t, points, fallback = 0) {
  if (!points || points.length === 0) return fallback;
  if (t <= points[0].t) return points[0].v;
  const last = points[points.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (t >= a.t && t <= b.t) {
      const u = invLerp(a.t, b.t, t);
      const fn = resolveEase(b.ease || a.ease || "inOutCubic");
      return lerp(a.v, b.v, fn(u));
    }
  }
  return last.v;
}

// --- Follow-Through & Overlapping Action (cascaded reaction offset) ---
export function cascadeValue(t, points, delaySec = 0.16, fallback = 0) {
  return evaluateKeyframes(Math.max(0, t - delaySec), points, fallback);
}

// --- Micro Camera Breathing (prevents dead static frames during >1s reading holds) ---
export function cameraBreath(t, ampPos = 0.035, ampRoll = 0.0045) {
  return {
    dx: Math.sin(t * 0.92) * ampPos + Math.cos(t * 0.47) * ampPos * 0.45,
    dy: Math.cos(t * 0.76) * ampPos * 0.65,
    dz: Math.sin(t * 0.61 + 1.2) * ampPos * 0.8,
    dRoll: Math.sin(t * 0.58 + 0.5) * ampRoll,
  };
}

// --- 2-Frame High-Impact Negative Invert Flash + Wireframe Glitch Envelope ---
// triggerTime: exact moment of threshold crossing (e.g. 80% -> 79%)
export function evaluateInvertGlitch(t, triggerTime) {
  if (triggerTime == null) return { active: false, mode: "none", jitterX: 0, jitterY: 0 };
  const dt = t - triggerTime;
  if (dt < 0 || dt > 0.24) return { active: false, mode: "none", jitterX: 0, jitterY: 0 };
  if (dt < 0.085) {
    // Frame 1-2: crisp inverted white negative flash with slight chromatic/double-ghost offset
    return { active: true, mode: "invert_white", jitterX: 0.016, jitterY: -0.008, intensity: 1.0 };
  }
  if (dt < 0.165) {
    // Frame 3-4: dark wireframe ghost silhouette echo
    return { active: true, mode: "dark_ghost", jitterX: -0.012, jitterY: 0.006, intensity: 0.85 };
  }
  // Frame 5-6: fast calm settling tremor
  const decay = 1 - (dt - 0.165) / 0.075;
  return { active: true, mode: "settle", jitterX: 0.004 * decay, jitterY: 0, intensity: 0.35 * decay };
}

// --- Horizontal Scanline Glitch Reveal Envelope (for final Engineering Standard Banner) ---
export function evaluateBannerGlitch(t, startTime, settleDur = 0.42) {
  if (startTime == null || t < startTime) return { opacity: 0, glitch: 0, progress: 0 };
  const p = clamp((t - startTime) / settleDur);
  if (p >= 1) return { opacity: 1, glitch: 0, progress: 1 };
  const glitch = Math.pow(1 - p, 1.45);
  // Deterministic pseudo-flicker for crispy high-tech lock-in
  const step = Math.floor(p * 11);
  const flicker = step % 3 === 1 ? 0.58 : 1.0;
  return {
    opacity: clamp(easeOutCubic(p * 1.4)) * flicker,
    glitch,
    progress: p,
    seed: step * 17.31 + 3.1,
  };
}

// --- Curved 3D Camera Director with Oblique Pitch/Yaw/Roll & Arc Interpolation ---
// Each keyframe: { at, pos:[x,y,z], target:[x,y,z], rollDeg, fov, ease, arcLift }
export function evaluateCameraTrack(t, track, aspect = 16 / 9) {
  if (!track || track.length === 0) {
    return { pos: [0, 6.2, 5.2], target: [0, 0, 0], rollRad: -10 * Math.PI / 180, fov: 38 };
  }
  // Multi-aspect smart pullback factor so 9:16 vertical or 1:1 square never clips horizontally
  const aspectPull = aspect < 1.0 ? lerp(1.62, 1.18, clamp((aspect - 0.5625) / 0.4375))
    : aspect < 1.45 ? lerp(1.18, 1.0, clamp((aspect - 1.0) / 0.45))
    : 1.0;

  let kfA = track[0];
  let kfB = track[0];
  let u = 0;

  if (t <= track[0].at) {
    kfA = kfB = track[0];
    u = 0;
  } else if (t >= track[track.length - 1].at) {
    kfA = kfB = track[track.length - 1];
    u = 1;
  } else {
    for (let i = 0; i < track.length - 1; i++) {
      if (t >= track[i].at && t <= track[i + 1].at) {
        kfA = track[i];
        kfB = track[i + 1];
        const raw = invLerp(kfA.at, kfB.at, t);
        u = resolveEase(kfB.ease || "inOutQuint")(raw);
        break;
      }
    }
  }

  // Disney Arcs principle: subtle parabolic arc elevation & lateral swing between camera keyframes
  const arcBell = Math.sin(u * Math.PI);
  const arcLift = (kfB.arcLift ?? 0.22) * arcBell;
  const arcSide = (kfB.arcSide ?? 0.0) * arcBell;

  const tx = lerp(kfA.target[0], kfB.target[0], u);
  const ty = lerp(kfA.target[1], kfB.target[1], u);
  const tz = lerp(kfA.target[2], kfB.target[2], u);

  // Pull camera away from target proportionally for portrait/square framing
  const basePx = lerp(kfA.pos[0], kfB.pos[0], u) + arcSide;
  const basePy = lerp(kfA.pos[1], kfB.pos[1], u) + arcLift;
  const basePz = lerp(kfA.pos[2], kfB.pos[2], u);

  const breathAmp = kfB.breath ?? 0.032;
  const br = cameraBreath(t, breathAmp, 0.0032);

  const px = tx + (basePx - tx) * aspectPull + br.dx;
  const py = ty + (basePy - ty) * aspectPull + br.dy;
  const pz = tz + (basePz - tz) * aspectPull + br.dz;

  const rollDeg = lerp(kfA.rollDeg ?? -10, kfB.rollDeg ?? -10, u);
  const fov = lerp(kfA.fov ?? 36, kfB.fov ?? 36, u);

  return {
    pos: [px, py, pz],
    target: [tx, ty, tz],
    rollRad: (rollDeg * Math.PI) / 180 + br.dRoll,
    fov,
  };
}

// Deterministic pseudo-random helper (0..1)
export function hash01(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}
