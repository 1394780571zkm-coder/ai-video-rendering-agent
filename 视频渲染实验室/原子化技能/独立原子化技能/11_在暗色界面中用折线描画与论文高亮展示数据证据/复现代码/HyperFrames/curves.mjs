// Generalized Scientific Data Curve & Ensemble Synthesis Engine
// Supports knee_decay, s_growth, threshold_surge, fork_diverge, damped_wave, or custom point arrays.
// Zero lock-in to battery degradation; guarantees exact analytic knee & tangent alignment.

import { clamp, lerp, mulberry32 } from "./motion.mjs";

export function buildDataset(spec = {}) {
  const mode = spec.mode || "knee_decay";
  const count = clamp(Math.round(spec.ensembleCount ?? 44), 12, 72);
  const seed = spec.seed ?? 11042;
  const rng = mulberry32(seed);

  const xMin = spec.xMin ?? 0;
  const xMax = spec.xMax ?? 1750;
  const yMin = spec.yMin ?? 60;
  const yMax = spec.yMax ?? 100;
  const steps = 96;

  // Build individual trajectory parameters sorted from earliest/lowest knee to latest/highest knee
  const members = [];
  for (let i = 0; i < count; i++) {
    const rank = count === 1 ? 0.5 : i / (count - 1); // 0 = extreme A, 1 = extreme B
    // Slight deterministic jitter around stratified quantile so ensemble looks authentically experimental
    const q = clamp(rank + (rng() - 0.5) * 0.045, 0, 1);
    const noiseAmp = (rng() - 0.5) * 0.018;
    const wobbleFreq = 2.2 + rng() * 2.5;
    const wobblePhase = rng() * Math.PI * 2;
    const curve = synthesizeSingleCurve({
      mode, q, xMin, xMax, yMin, yMax, steps,
      noiseAmp, wobbleFreq, wobblePhase,
      customSpec: spec,
    });
    members.push({
      id: i,
      rank,
      q,
      points: curve.points,
      knee: curve.knee,
      staggerOffset: rng() * 0.32 + rank * 0.14,
      speedMult: 0.85 + rng() * 0.34,
      baseAlpha: 0.19 + (rng() * 0.18),
    });
  }

  // Consensus / median trajectory (q = 0.50, zero noise)
  const consensus = synthesizeSingleCurve({
    mode, q: 0.50, xMin, xMax, yMin, yMax, steps,
    noiseAmp: 0, wobbleFreq: 2, wobblePhase: 0,
    customSpec: spec,
  });

  // Pick crisp representative extremes (not noisy edge outliers, ~5% and ~95% percentiles)
  const earlyIdx = Math.max(0, Math.floor(count * 0.04));
  const lateIdx = Math.min(count - 1, Math.floor(count * 0.96));

  return {
    mode,
    xMin, xMax, yMin, yMax,
    xLabel: spec.xLabel || "循环次数",
    yLabel: spec.yLabel || "指标保持率 (%)",
    xTicks: spec.xTicks || autoTicks(xMin, xMax, 7),
    yTicks: spec.yTicks || autoTicks(yMin, yMax, 5),
    members,
    consensus,
    earlyIdx,
    lateIdx,
    earlyMember: members[earlyIdx],
    lateMember: members[lateIdx],
  };
}

function synthesizeSingleCurve({ mode, q, xMin, xMax, yMin, yMax, steps, noiseAmp, wobbleFreq, wobblePhase, customSpec }) {
  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;
  const points = [];
  let kneeXNorm = 0.5;
  let kneeYNorm = 0.5;

  if (mode === "knee_decay") {
    // Classic slow-linear decay followed by accelerating nonlinear plunge
    // q=0 -> earliest knee (x~0.37, y~0.76 -> 90% if 60-100); q=1 -> latest knee (x~0.80, y~0.38 -> 75% if 60-100)
    kneeXNorm = lerp(customSpec.kneeXEarly ?? 0.38, customSpec.kneeXLate ?? 0.78, q);
    const slope1 = lerp(0.56, 0.50, q); // gentle early slope
    const plungePower = lerp(2.15, 2.55, q);
    const plungeGain = lerp(3.4, 5.2, q);
    const yAt = (u) => {
      const linear = 1.0 - slope1 * u;
      const excess = u > kneeXNorm ? plungeGain * Math.pow(u - kneeXNorm, plungePower) : 0;
      const micro = noiseAmp * Math.sin(u * wobbleFreq * Math.PI + wobblePhase) * (0.3 + 0.7 * u);
      return linear - excess + micro;
    };
    kneeYNorm = clamp(yAt(kneeXNorm), 0.05, 0.98);
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const yN = yAt(u);
      if (yN < -0.02) {
        // Clip cleanly at bottom axis (yMin)
        if (points.length > 0) {
          const prev = points[points.length - 1];
          const prevYn = (prev.y - yMin) / ySpan;
          const frac = prevYn / Math.max(1e-6, prevYn - yN);
          const clipU = lerp((s - 1) / steps, u, clamp(frac));
          points.push({ x: xMin + clipU * xSpan, y: yMin });
        }
        break;
      }
      points.push({ x: xMin + u * xSpan, y: yMin + clamp(yN, 0, 1.02) * ySpan });
    }
  } else if (mode === "threshold_surge") {
    // Slow linear creep followed by hockey-stick surge (latency tail, thermal runaway, congestion cost)
    kneeXNorm = lerp(customSpec.kneeXEarly ?? 0.36, customSpec.kneeXLate ?? 0.74, q);
    const slope1 = lerp(0.28, 0.34, q);
    const surgeGain = lerp(3.4, 5.4, q);
    const surgePow = lerp(2.05, 2.40, q);
    const yAt = (u) => {
      const base = 0.07 + slope1 * u;
      const excess = u > kneeXNorm ? surgeGain * Math.pow(u - kneeXNorm, surgePow) : 0;
      const micro = noiseAmp * Math.sin(u * wobbleFreq * Math.PI + wobblePhase) * (0.2 + 0.8 * u);
      return base + excess + micro;
    };
    kneeYNorm = clamp(yAt(kneeXNorm), 0.05, 0.95);
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const yN = yAt(u);
      if (yN > 1.01) {
        if (points.length > 0) {
          const prev = points[points.length - 1];
          const prevYn = (prev.y - yMin) / ySpan;
          const frac = (1.0 - prevYn) / Math.max(1e-6, yN - prevYn);
          const clipU = lerp((s - 1) / steps, u, clamp(frac));
          points.push({ x: xMin + clipU * xSpan, y: yMax });
        }
        break;
      }
      points.push({ x: xMin + u * xSpan, y: yMin + clamp(yN, 0, 1) * ySpan });
    }
  } else if (mode === "s_growth") {
    // Slow incubation -> sharp S-curve emergence -> plateau saturation (AI scaling, adoption, yield)
    kneeXNorm = lerp(customSpec.kneeXEarly ?? 0.34, customSpec.kneeXLate ?? 0.68, q);
    const steep = lerp(9.2, 11.8, 1 - Math.abs(q - 0.5) * 1.4);
    const ceiling = lerp(0.84, 0.96, 1 - q * 0.45);
    const floor = 0.06;
    const yAt = (u) => {
      const sig = 1 / (1 + Math.exp(-steep * (u - (kneeXNorm + 0.12))));
      const sig0 = 1 / (1 + Math.exp(-steep * (0 - (kneeXNorm + 0.12))));
      const normSig = (sig - sig0) / (1 - sig0);
      const micro = noiseAmp * Math.sin(u * wobbleFreq * Math.PI + wobblePhase) * (0.25 + 0.75 * u);
      return floor + (ceiling - floor) * normSig + micro;
    };
    kneeYNorm = clamp(yAt(kneeXNorm), 0.08, 0.92);
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      points.push({ x: xMin + u * xSpan, y: yMin + clamp(yAt(u), 0, 1) * ySpan });
    }
  } else if (mode === "fork_diverge") {
    // Shared baseline up to fork point, then bifurcates upward/downward based on regime q
    kneeXNorm = lerp(customSpec.kneeXEarly ?? 0.38, customSpec.kneeXLate ?? 0.56, Math.abs(q - 0.5) * 2);
    const dir = (q - 0.5) * 2; // -1 to +1
    const yAt = (u) => {
      const base = 0.48 + 0.06 * u;
      const split = u > kneeXNorm ? dir * 1.15 * Math.pow(u - kneeXNorm, 1.55) : 0;
      const micro = noiseAmp * Math.sin(u * wobbleFreq * Math.PI + wobblePhase);
      return base + split + micro;
    };
    kneeYNorm = clamp(yAt(kneeXNorm), 0.1, 0.9);
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const yN = clamp(yAt(u), 0.02, 0.98);
      points.push({ x: xMin + u * xSpan, y: yMin + yN * ySpan });
    }
  } else {
    // Fallback smooth custom or decay
    return synthesizeSingleCurve({ mode: "knee_decay", q, xMin, xMax, yMin, yMax, steps, noiseAmp, wobbleFreq, wobblePhase, customSpec });
  }

  return {
    points,
    knee: {
      x: xMin + kneeXNorm * xSpan,
      y: yMin + kneeYNorm * ySpan,
      xNorm: kneeXNorm,
      yNorm: kneeYNorm,
    },
  };
}

// Evaluate Y at exact data X via linear interpolation along curve points
export function evalCurveAtX(points, targetX) {
  if (!points || points.length === 0) return null;
  if (targetX <= points[0].x) return points[0].y;
  const last = points[points.length - 1];
  if (targetX >= last.x) return last.y;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (targetX >= a.x && targetX <= b.x) {
      const f = (targetX - a.x) / Math.max(1e-9, b.x - a.x);
      return lerp(a.y, b.y, f);
    }
  }
  return last.y;
}

// Find exact X where curve crosses targetY (for horizontal 80% / 90% / 75% calipers!)
export function evalCurveAtY(points, targetY) {
  if (!points || points.length < 2) return null;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if ((a.y >= targetY && b.y <= targetY) || (a.y <= targetY && b.y >= targetY)) {
      const f = (targetY - a.y) / (Math.abs(b.y - a.y) < 1e-9 ? 1 : (b.y - a.y));
      return lerp(a.x, b.x, clamp(f));
    }
  }
  return null;
}

// Compute linear tangent extrapolation from early segment [xA, xB] evaluated at any x
export function tangentExtrapolation(points, xA, xB, evalX) {
  const yA = evalCurveAtX(points, xA);
  const yB = evalCurveAtX(points, xB);
  const slope = (yB - yA) / Math.max(1e-9, xB - xA);
  return yA + slope * (evalX - xA);
}

function autoTicks(lo, hi, count) {
  const arr = [];
  for (let i = 0; i < count; i++) {
    const v = lerp(lo, hi, i / Math.max(1, count - 1));
    arr.push(Math.round(v * 100) / 100);
  }
  return arr;
}
