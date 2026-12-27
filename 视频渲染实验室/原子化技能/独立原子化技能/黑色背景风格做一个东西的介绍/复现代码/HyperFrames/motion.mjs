// 12 Principles of Animation + Fundamental Motion Theory + 3D Spline Camera Choreography

export function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function invLerp(a, b, v) {
  if (Math.abs(b - a) < 1e-6) return v >= b ? 1 : 0;
  return clamp((v - a) / (b - a), 0, 1);
}

export function smoothstep(a, b, v) {
  const t = invLerp(a, b, v);
  return t * t * (3 - 2 * t);
}

// --- Physics & 12-Principles Easing Curves ---
export const EASE = Object.freeze({
  linear: t => clamp(t),
  cubicOut: t => 1 - Math.pow(1 - clamp(t), 3),
  cubicIn: t => Math.pow(clamp(t), 3),
  cubicInOut: t => {
    const x = clamp(t);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  },
  quintInOut: t => {
    const x = clamp(t);
    return x < 0.5 ? 16 * Math.pow(x, 5) : 1 - Math.pow(-2 * x + 2, 5) / 2;
  },
  expoOut: t => {
    const x = clamp(t);
    return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
  },
  expoInOut: t => {
    const x = clamp(t);
    if (x === 0 || x === 1) return x;
    return x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2;
  },
  // Principle 5: Follow-through / subtle mechanical overshoot
  backOut: (t, s = 1.35) => {
    const x = clamp(t) - 1;
    return 1 + (s + 1) * x * x * x + s * x * x;
  },
  // Principle 2: Anticipation dip before forward launch
  anticipation: (t, dip = 0.08) => {
    const x = clamp(t);
    if (x < 0.18) {
      const u = x / 0.18;
      return -dip * Math.sin(u * Math.PI);
    }
    const u = (x - 0.18) / 0.82;
    return EASE.expoOut(u);
  },
  // Two-stage acceleration (slow start -> brisk surge -> soft cushion)
  twoStageAccel: t => {
    const x = clamp(t);
    return x < 0.35
      ? 0.14 * Math.pow(x / 0.35, 2.2)
      : 0.14 + 0.86 * (1 - Math.pow(1 - (x - 0.35) / 0.65, 3.4));
  },
  // Subtle damped micro-bounce for vernier caliper / HUD lock-in
  elasticMicro: t => {
    const x = clamp(t);
    if (x <= 0 || x >= 1) return x;
    return 1 - Math.pow(2, -9 * x) * Math.cos(x * Math.PI * 3.0);
  },
});

export function applyEase(name, t) {
  const fn = EASE[name] || EASE.quintInOut;
  return fn(clamp(t));
}

// Principle 9: Timing & Staggered Architectural Assembly (Overlap)
export function staggerProgress(time, start, duration, index, step, ease = "expoOut") {
  const local = invLerp(start + index * step, start + index * step + duration, time);
  return applyEase(ease, local);
}

// Principle 6 + Milestone Reading Hold: Piecewise Odometer Value Evaluator
// keyframes: [{ at: 0, value: 420.0, hold: 0.35, ease: "expoOut" }, ...]
export function evalOdometerValue(keyframes, time) {
  if (!Array.isArray(keyframes) || keyframes.length === 0) return { value: 0, velocity: 0 };
  if (keyframes.length === 1 || time <= keyframes[0].at) {
    return { value: keyframes[0].value, velocity: 0 };
  }
  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    const holdEnd = a.at + (a.hold || 0);
    if (time <= holdEnd) {
      return { value: a.value, velocity: 0 };
    }
    if (time <= b.at) {
      const span = Math.max(1e-4, b.at - holdEnd);
      const u = clamp((time - holdEnd) / span);
      const e = applyEase(b.ease || "cubicInOut", u);
      const val = lerp(a.value, b.value, e);
      // Approximate derivative for drum roll blur/offset cue
      const dt = 0.004;
      const e2 = applyEase(b.ease || "cubicInOut", clamp(u + dt));
      const vel = ((e2 - e) / dt) * (b.value - a.value) / span;
      return { value: val, velocity: vel };
    }
  }
  const last = keyframes[keyframes.length - 1];
  return { value: last.value, velocity: 0 };
}

// Video 28 Signature: 2-frame high-contrast inversion / wireframe punctuation beat
// triggers: [{ at: 15.12, duration: 0.14 }]
export function evalImpactFlash(triggers, time) {
  if (!Array.isArray(triggers)) return { mode: "none", intensity: 0 };
  for (const tr of triggers) {
    const dt = time - tr.at;
    const dur = tr.duration || 0.14;
    if (dt >= 0 && dt < dur) {
      const frac = dt / dur;
      if (frac < 0.45) return { mode: "invert", intensity: 1.0 - frac * 0.3 };
      return { mode: "wireframe", intensity: 1.0 - (frac - 0.45) * 1.4 };
    }
  }
  return { mode: "none", intensity: 0 };
}

// Catmull-Rom 3D vector spline interpolation for organic Arc Camera Motion (Principle 7)
function catmullRom1D(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

function interpVec3(keys, idx, u, field, useSpline = true) {
  const k1 = keys[idx][field];
  const k2 = keys[idx + 1][field];
  if (!useSpline || keys.length < 3) {
    return [lerp(k1[0], k2[0], u), lerp(k1[1], k2[1], u), lerp(k1[2], k2[2], u)];
  }
  const k0 = keys[Math.max(0, idx - 1)][field];
  const k3 = keys[Math.min(keys.length - 1, idx + 2)][field];
  return [
    catmullRom1D(k0[0], k1[0], k2[0], k3[0], u),
    catmullRom1D(k0[1], k1[1], k2[1], k3[1], u),
    catmullRom1D(k0[2], k1[2], k2[2], k3[2], u),
  ];
}

// Evaluate rich 3D camera rig with spline arcs, Dutch roll, FOV breathing, and subtle gimbal life
export function evaluateCameraRig(keyframes, time, options = {}) {
  const breatheAmp = options.breatheAmp ?? 0.018;
  const aspect = options.aspect ?? (16 / 9);
  const portraitBoost = aspect < 0.9 ? (1.0 / Math.max(0.5, aspect)) * 0.72 : 1.0;

  if (!Array.isArray(keyframes) || keyframes.length === 0) {
    return {
      pos: [0, 0.3, 8.8 * portraitBoost],
      target: [0, 0, 0],
      rollDeg: -8,
      fov: 40,
    };
  }
  if (keyframes.length === 1 || time <= keyframes[0].at) {
    const k = keyframes[0];
    return addCameraLife({
      pos: [...k.pos],
      target: [...k.target],
      rollDeg: k.roll ?? 0,
      fov: k.fov ?? 40,
    }, time, breatheAmp, portraitBoost);
  }
  const last = keyframes[keyframes.length - 1];
  if (time >= last.at) {
    return addCameraLife({
      pos: [...last.pos],
      target: [...last.target],
      rollDeg: last.roll ?? 0,
      fov: last.fov ?? 40,
    }, time, breatheAmp, portraitBoost);
  }

  let idx = 0;
  for (let i = 0; i < keyframes.length - 1; i++) {
    if (time >= keyframes[i].at && time <= keyframes[i + 1].at) {
      idx = i;
      break;
    }
  }
  const a = keyframes[idx];
  const b = keyframes[idx + 1];
  const holdEnd = a.at + (a.hold || 0);
  let u = 0;
  if (time > holdEnd) {
    const span = Math.max(1e-4, b.at - holdEnd);
    u = applyEase(b.ease || "quintInOut", clamp((time - holdEnd) / span));
  }

  const useSpline = b.spline !== false;
  const pos = interpVec3(keyframes, idx, u, "pos", useSpline);
  const target = interpVec3(keyframes, idx, u, "target", useSpline);
  const rollDeg = lerp(a.roll ?? 0, b.roll ?? 0, u);
  const fov = lerp(a.fov ?? 40, b.fov ?? 40, u);

  return addCameraLife({ pos, target, rollDeg, fov }, time, breatheAmp, portraitBoost);
}

function addCameraLife(cam, time, amp, portraitBoost) {
  // Subtle organic cinema-crane micro-breathing so holds (>1s) never freeze into dead stills
  const dx = Math.sin(time * 0.78) * amp * 1.4;
  const dy = Math.cos(time * 0.62 + 0.7) * amp;
  const dRoll = Math.sin(time * 0.55) * (amp * 6.5);
  // Adjust distance along view ray for vertical/square framing without cropping
  const vx = cam.pos[0] - cam.target[0];
  const vy = cam.pos[1] - cam.target[1];
  const vz = cam.pos[2] - cam.target[2];
  return {
    pos: [
      cam.target[0] + vx * portraitBoost + dx,
      cam.target[1] + vy * portraitBoost + dy,
      cam.target[2] + vz * portraitBoost,
    ],
    target: [cam.target[0] + dx * 0.25, cam.target[1] + dy * 0.25, cam.target[2]],
    rollDeg: cam.rollDeg + dRoll,
    fov: cam.fov,
  };
}

// Named camera archetype builders for easy scene authoring
export function buildCameraArchetype(type, center = [0, 0, 0], dur = 4.0, t0 = 0) {
  const [cx, cy, cz] = center;
  switch (type) {
    case "oblique_establish":
      return [
        { at: t0, pos: [cx - 1.6, cy + 1.1, cz + 9.2], target: [cx, cy, cz], roll: -12, fov: 40 },
        { at: t0 + dur, pos: [cx - 0.5, cy + 0.5, cz + 8.0], target: [cx, cy, cz], roll: -8.5, fov: 39, ease: "quintInOut" },
      ];
    case "dolly_dive_macro":
      return [
        { at: t0, pos: [cx - 0.6, cy + 0.6, cz + 7.6], target: [cx, cy, cz], roll: -9, fov: 40 },
        { at: t0 + dur * 0.55, pos: [cx + 0.35, cy - 0.15, cz + 3.8], target: [cx + 0.25, cy - 0.2, cz], roll: -13.5, fov: 34, ease: "twoStageAccel" },
        { at: t0 + dur, pos: [cx + 0.55, cy - 0.18, cz + 3.55], target: [cx + 0.4, cy - 0.2, cz], roll: -12.5, fov: 33, ease: "cubicOut" },
      ];
    case "lateral_board_pan":
      return [
        { at: t0, pos: [cx, cy, cz + 7.8], target: [cx, cy, cz], roll: 0, fov: 39 },
        { at: t0 + dur * 0.38, pos: [cx + 5.6, cy, cz + 7.4], target: [cx + 5.6, cy, cz], roll: -2.2, fov: 38, ease: "quintInOut", hold: dur * 0.28 },
        { at: t0 + dur, pos: [cx, cy, cz + 7.8], target: [cx, cy, cz], roll: 0, fov: 39, ease: "quintInOut" },
      ];
    case "orbital_inspection":
      return [
        { at: t0, pos: [cx - 4.2, cy + 2.4, cz + 7.2], target: [cx, cy, cz], roll: -7, fov: 39 },
        { at: t0 + dur * 0.5, pos: [cx + 0.6, cy + 1.5, cz + 8.2], target: [cx, cy, cz], roll: -4, fov: 38, ease: "quintInOut" },
        { at: t0 + dur, pos: [cx + 4.4, cy + 2.0, cz + 6.8], target: [cx, cy, cz], roll: 5, fov: 39, ease: "quintInOut" },
      ];
    case "dutch_tension_push":
      return [
        { at: t0, pos: [cx, cy + 0.2, cz + 7.8], target: [cx, cy, cz], roll: -6, fov: 40 },
        { at: t0 + dur, pos: [cx - 0.4, cy - 0.1, cz + 4.5], target: [cx - 0.2, cy, cz], roll: -15.5, fov: 35, ease: "twoStageAccel" },
      ];
    case "grand_level_pullback":
      return [
        { at: t0, pos: [cx + 0.4, cy - 0.2, cz + 4.2], target: [cx + 0.2, cy - 0.15, cz], roll: -13.5, fov: 35 },
        { at: t0 + dur, pos: [cx, cy + 0.15, cz + 8.8], target: [cx, cy + 0.08, cz], roll: 0, fov: 39, ease: "quintInOut" },
      ];
    default:
      return [
        { at: t0, pos: [cx, cy + 0.3, cz + 8.4], target: [cx, cy, cz], roll: -6, fov: 40 },
        { at: t0 + dur, pos: [cx, cy + 0.1, cz + 8.0], target: [cx, cy, cz], roll: 0, fov: 39, ease: "quintInOut" },
      ];
  }
}
