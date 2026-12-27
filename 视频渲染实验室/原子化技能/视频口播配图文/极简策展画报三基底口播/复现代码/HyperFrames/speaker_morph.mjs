/**
 * Continuous 12-Principles Speaker Morphing Evaluator
 * Smoothly interpolates speaker size, position (along quadratic Bezier Arc!), corner radius (overlapping lag),
 * squash & stretch, cutout blend & white outline width across all beats — ZERO harsh popping!
 */
import { clamp01, lerp, easeInOutQuint, easeInOutCubic, easeOutBack, anticipationEase, bezierArc, squashStretch, laggedEase, microBreathe } from "./motion12.mjs";
import { resolveSpeakerPose } from "./layout.mjs";

export function evalSpeakerState(track, t, W, H) {
  if (!Array.isArray(track) || track.length === 0) {
    return { ...resolveSpeakerPose({ mode: "fullscreen_live" }, W, H), sx: 1, sy: 1, morphing: false, activeSeg: { mode: "fullscreen_live" } };
  }

  // Locate current segment index
  let idx = 0;
  for (let i = 0; i < track.length; i++) {
    if (t >= track[i].start) idx = i;
  }
  const cur = track[idx];
  const prev = idx > 0 ? track[idx - 1] : null;
  const poseB = resolveSpeakerPose(cur, W, H);
  const morphDur = Number(cur.morphSec ?? 0.78);
  const localT = t - cur.start;
  const br = microBreathe(t, idx * 0.9);

  if (!prev || localT >= morphDur || morphDur <= 0.01) {
    // Alive subtle secondary breathing during holds (never dead frozen!)
    const isWindowed = poseB.bgBlend > 0.5 && poseB.opacity > 0.05 && poseB.cutoutMix < 0.5;
    return {
      ...poseB,
      cy: poseB.cy + (isWindowed ? br.floatY * 0.75 : 0),
      sx: 1,
      sy: 1,
      morphing: false,
      activeSeg: cur,
      bgBlend: poseB.bgBlend,
    };
  }

  const poseA = resolveSpeakerPose(prev, W, H);
  const rawP = clamp01(localT / morphDur);

  // Principle 2 (Anticipation) + Principle 6 (Slow In / Slow Out)
  const pPos = clamp01(anticipationEase(rawP, 0.11, 0.032));
  const pSize = easeInOutQuint(rawP);
  // Principle 5 (Overlapping Action): border-radius & shadow lag 7% behind translation
  const pLag = laggedEase(rawP, 0.07, easeInOutQuint);

  // Principle 7 (Arcs): graceful curved Bezier flight between poses
  const bend = (poseA.mode === "fullscreen_live" || poseB.mode === "fullscreen_live") ? 0.06 : 0.18;
  const arc = bezierArc(poseA.cx, poseA.cy, poseB.cx, poseB.cy, pPos, bend);

  // Compute instantaneous velocity via finite difference for Principle 1 (Squash & Stretch)
  const dt = 0.02;
  const pNext = clamp01(anticipationEase(clamp01((localT + dt) / morphDur), 0.11, 0.032));
  const arcNext = bezierArc(poseA.cx, poseA.cy, poseB.cx, poseB.cy, pNext, bend);
  const vx = (arcNext.x - arc.x) / (W * dt);
  const vy = (arcNext.y - arc.y) / (H * dt);
  const sq = (poseA.bgBlend > 0.4 && poseB.bgBlend > 0.4) ? squashStretch(vx, vy, 0.036) : { sx: 1, sy: 1 };

  // Subtle arrival spring micro-pop when settling into a compact dock or cutout
  const settlePop = (poseB.mode === "circle_pip" || poseB.mode === "rect_pip" || poseB.mode === "cutout_outlined")
    ? (1 + Math.sin(clamp01((rawP - 0.72) / 0.28) * Math.PI) * 0.025)
    : 1.0;

  return {
    mode: rawP < 0.5 ? poseA.mode : poseB.mode,
    cx: arc.x,
    cy: arc.y,
    w: lerp(poseA.w, poseB.w, pSize) * settlePop,
    h: lerp(poseA.h, poseB.h, pSize) * settlePop,
    radius: lerp(poseA.radius, poseB.radius, pLag),
    cropZoom: lerp(poseA.cropZoom, poseB.cropZoom, pSize),
    panX: lerp(poseA.panX, poseB.panX, pPos),
    panY: lerp(poseA.panY, poseB.panY, pPos),
    bgBlend: lerp(poseA.bgBlend, poseB.bgBlend, easeInOutCubic(rawP)),
    cutoutMix: lerp(poseA.cutoutMix, poseB.cutoutMix, easeInOutQuint(rawP)),
    outlinePx: lerp(poseA.outlinePx, poseB.outlinePx, pLag),
    shadowAlpha: lerp(poseA.shadowAlpha, poseB.shadowAlpha, pLag),
    borderAlpha: lerp(poseA.borderAlpha, poseB.borderAlpha, pLag),
    opacity: lerp(poseA.opacity, poseB.opacity, easeInOutQuint(rawP)),
    behindMode: lerp(poseA.behindMode, poseB.behindMode, easeInOutQuint(rawP)),
    sx: sq.sx,
    sy: sq.sy,
    morphing: true,
    activeSeg: cur,
    prevSeg: prev,
    morphP: rawP,
  };
}
