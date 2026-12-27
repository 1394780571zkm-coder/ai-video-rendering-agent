// 2.5D Projective Camera & Rich Cinematography Rig (立体构成与电影级运镜)
// Evaluates smooth spline camera state (pan X/Y, dolly zoom, 3D yaw/pitch/roll, organic breathing)
// and computes exact 4-plane Z-depth parallax transforms.

import { clamp, lerp, invLerp, resolveEase } from "./motion.mjs";

export const DEFAULT_CAMERA = Object.freeze({
  x: 0,        // normalized horizontal pan (-0.4 to +0.4 of width)
  y: 0,        // normalized vertical pan
  zoom: 1.0,   // dolly zoom (0.85 to 1.85)
  yaw: 0,      // degrees (-9 to +9), gives subtle 2.5D horizontal foreshortening & parallax
  pitch: 0,    // degrees (-6 to +6), gives subtle 2.5D vertical perspective
  roll: 0,     // degrees (-2 to +2), subtle banking during lateral camera moves
  driftAmp: 1, // multiplier for organic secondary breathing motion
});

export function evaluateCameraTrack(track, time) {
  if (!Array.isArray(track) || track.length === 0) {
    return applyOrganicDrift({ ...DEFAULT_CAMERA }, time);
  }
  if (time <= track[0].at) {
    return applyOrganicDrift({ ...DEFAULT_CAMERA, ...track[0] }, time);
  }
  const last = track[track.length - 1];
  if (time >= last.at) {
    return applyOrganicDrift({ ...DEFAULT_CAMERA, ...last }, time);
  }
  for (let i = 0; i < track.length - 1; i++) {
    const a = track[i];
    const b = track[i + 1];
    if (time >= a.at && time <= b.at) {
      const rawU = invLerp(a.at, b.at, time);
      const ease = resolveEase(b.ease || "quintInOut");
      const u = ease(rawU);
      // Principle 7 (Arcs): add gentle curved vertical arc & subtle banking roll during wide pans
      const dx = (b.x ?? 0) - (a.x ?? 0);
      const dy = (b.y ?? 0) - (a.y ?? 0);
      const panDist = Math.hypot(dx, dy);
      const arcLift = panDist > 0.06 ? -Math.sin(Math.PI * rawU) * Math.min(0.014, panDist * 0.045) : 0;
      const bankRoll = Math.abs(dx) > 0.08 ? -Math.sign(dx) * Math.sin(Math.PI * rawU) * Math.min(0.95, Math.abs(dx) * 3.2) : 0;

      const state = {
        x: lerp(a.x ?? 0, b.x ?? 0, u),
        y: lerp(a.y ?? 0, b.y ?? 0, u) + arcLift,
        zoom: lerp(a.zoom ?? 1, b.zoom ?? 1, u),
        yaw: lerp(a.yaw ?? 0, b.yaw ?? 0, u),
        pitch: lerp(a.pitch ?? 0, b.pitch ?? 0, u),
        roll: lerp(a.roll ?? 0, b.roll ?? 0, u) + bankRoll,
        driftAmp: lerp(a.driftAmp ?? 1, b.driftAmp ?? 1, u),
      };
      return applyOrganicDrift(state, time);
    }
  }
  return applyOrganicDrift({ ...DEFAULT_CAMERA }, time);
}

// Principle 8 (Secondary Action): subtle continuous harmonic breathing so held shots never freeze dead
function applyOrganicDrift(cam, time) {
  const amp = cam.driftAmp ?? 1;
  if (amp <= 0) return cam;
  const breathX = Math.sin(time * 0.55) * 0.0022 * amp;
  const breathY = Math.cos(time * 0.42 + 0.7) * 0.0018 * amp;
  const breathZoom = Math.sin(time * 0.36 + 1.4) * 0.0045 * amp;
  const breathYaw = Math.sin(time * 0.48 + 0.3) * 0.42 * amp;
  const breathPitch = Math.cos(time * 0.39 + 1.1) * 0.28 * amp;
  return {
    ...cam,
    x: cam.x + breathX,
    y: cam.y + breathY,
    zoom: cam.zoom + breathZoom,
    yaw: cam.yaw + breathYaw,
    pitch: cam.pitch + breathPitch,
  };
}

// Apply 2.5D camera transform to a Canvas2D context for a specific Z-depth plane.
// zDepth: negative = behind chart (e.g. -200 deep blueprint), 0 = chart plane, positive = foreground (+36 callouts)
export function applyCameraLayerTransform(ctx, W, H, cam, zDepth = 0) {
  const focal = Math.max(W, H) * 1.15;
  // Parallax scale & shift based on Z depth
  const depthScale = focal / Math.max(180, focal - zDepth);
  const parallaxFactor = zDepth / focal;

  const yawRad = (cam.yaw * Math.PI) / 180;
  const pitchRad = (cam.pitch * Math.PI) / 180;
  const rollRad = (cam.roll * Math.PI) / 180;

  // Parallax shift from pan + subtle perspective shift from yaw/pitch
  const pxShiftX = (-cam.x * W) * (1 + parallaxFactor * 1.65) + Math.sin(yawRad) * zDepth * 1.25;
  const pxShiftY = (-cam.y * H) * (1 + parallaxFactor * 1.65) - Math.sin(pitchRad) * zDepth * 1.25;

  // Gentle 2.5D foreshortening & shear to sell sculptural plane depth without destroying text legibility
  const cosYaw = clamp(Math.cos(yawRad * 0.85), 0.92, 1.0);
  const cosPitch = clamp(Math.cos(pitchRad * 0.85), 0.94, 1.0);
  const skewY = Math.sin(yawRad) * 0.042;
  const skewX = -Math.sin(pitchRad) * 0.032;

  ctx.translate(W * 0.5, H * 0.5);
  ctx.rotate(rollRad);
  ctx.scale(cam.zoom * depthScale, cam.zoom * depthScale);
  ctx.transform(cosYaw, skewY, skewX, cosPitch, 0, 0);
  ctx.translate(pxShiftX - W * 0.5, pxShiftY - H * 0.5);
}

// Build automatic rich cinematography keyframes from a sequence of declarative beats
export function buildDefaultCameraTrack(beats, aspect = 16 / 9) {
  const isVertical = aspect < 0.88;
  const track = [{ at: 0, x: 0, y: 0.008, zoom: 0.955, yaw: -1.8, pitch: 1.8, roll: 0, ease: "expoOut" }];

  for (const beat of beats) {
    const start = beat.start;
    const mid = start + (beat.end - start) * 0.42;
    const preset = beat.camera || inferCameraPreset(beat.type);

    if (preset === "establish") {
      track.push({ at: start + 0.70, x: 0, y: 0, zoom: 0.995, yaw: 0, pitch: 0.5, roll: 0, ease: "expoOut" });
    } else if (preset === "dolly_extremes") {
      track.push({ at: start + 0.55, x: 0.012, y: 0.004, zoom: 1.032, yaw: 2.4, pitch: 1.0, roll: 0, ease: "quintInOut" });
    } else if (preset === "trend_sweep") {
      track.push({ at: start + 0.52, x: 0, y: -0.003, zoom: 1.008, yaw: -1.8, pitch: 0.6, roll: 0, ease: "quintInOut" });
    } else if (preset === "slope_inspect") {
      track.push({ at: start + 0.50, x: -0.022, y: -0.014, zoom: 1.045, yaw: -3.2, pitch: 1.4, roll: 0, ease: "quintInOut" });
      track.push({ at: mid + 0.55, x: 0.024, y: 0.014, zoom: 1.052, yaw: 3.4, pitch: -0.9, roll: 0, ease: "quintInOut" });
    } else if (preset === "inflection_focus") {
      const fx = beat.focusX ?? 0.016;
      const fy = beat.focusY ?? 0.006;
      track.push({ at: start + 0.55, x: fx, y: fy, zoom: 1.055, yaw: 2.8, pitch: 1.5, roll: 0, ease: "quintInOut" });
    } else if (preset === "mechanism_reveal") {
      track.push({ at: start + 0.52, x: 0.01, y: 0, zoom: 1.022, yaw: -2.0, pitch: 0.8, roll: 0, ease: "quintInOut" });
    } else if (preset === "extreme_early") {
      track.push({ at: start + 0.50, x: -0.018, y: -0.01, zoom: 1.038, yaw: -2.6, pitch: 1.1, roll: 0, ease: "quintInOut" });
    } else if (preset === "extreme_late") {
      track.push({ at: start + 0.50, x: 0.022, y: 0.01, zoom: 1.042, yaw: 3.0, pitch: -0.7, roll: 0, ease: "quintInOut" });
    } else if (preset === "split_paper") {
      if (isVertical) {
        track.push({ at: start + 0.65, x: 0, y: 0.006, zoom: 0.995, yaw: 0, pitch: -2.2, roll: 0, ease: "quintInOut" });
      } else {
        track.push({ at: start + 0.72, x: 0.008, y: 0, zoom: 1.005, yaw: -3.8, pitch: 0.8, roll: 0, ease: "quintInOut" });
      }
    } else if (preset === "return_scatter") {
      track.push({ at: start + 0.72, x: 0, y: 0, zoom: 1.012, yaw: 1.8, pitch: 0.6, roll: 0, ease: "quintInOut" });
    } else if (preset === "envelope_finale") {
      track.push({ at: start + 0.65, x: 0, y: 0, zoom: 0.99, yaw: 0, pitch: 0.4, roll: 0, ease: "expoOut" });
    } else if (preset && typeof preset === "object") {
      track.push({ at: start + (preset.lead ?? 0.55), ...preset });
    }
  }
  return track.sort((a, b) => a.at - b.at);
}

function inferCameraPreset(beatType) {
  switch (beatType) {
    case "establish": return "establish";
    case "extremes_caliper":
    case "bar_caliper": return "dolly_extremes";
    case "consensus_trend":
    case "regression_fit":
    case "layer_focus": return "trend_sweep";
    case "slope_compare": return "slope_inspect";
    case "inflection_lock":
    case "slice_focus":
    case "explode_slice":
    case "bar_focus":
    case "threshold_line":
    case "radar_compare":
    case "bottleneck_lock": return "inflection_focus";
    case "mechanism_wedges": return "mechanism_reveal";
    case "extreme_band_a": return "extreme_early";
    case "extreme_band_b": return "extreme_late";
    case "paper_evidence": return "split_paper";
    case "scatter_cloud": return "return_scatter";
    case "interval_envelope":
    case "cluster_box": return "envelope_finale";
    default: return "establish";
  }
}
