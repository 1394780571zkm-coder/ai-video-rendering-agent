/**
 * plan.mjs — Schema validator & defaults builder for 线框风格的3D物体展示和解释动画.
 * Supports 6 declarative shot modes:
 *   1. pedestal_threshold  (U01: hard-edge light→dark sweep, bright pedestal, silhouette props, threshold flip, 3 callouts, depth-occluded giant serif headline)
 *   2. studio_decay        (U02: bright matte light-gray studio, halftone dot-matrix cast shadow, exponential snowball curve, tracking caliper w/ slope rate)
 *   3. archive_convoy      (U03 A/B: 3D world grid, diagonal queue of articulated 4-flap archive boxes, badge stamp impacts, 3D→2D arc card extraction, highlight)
 *   4. doc_card_sim        (U03 C: horizontal push-wipe card, highlight sweep, sticky header scrolling straight into live L-Bar 3D wireframe simulation + Vernier ruler)
 *   5. triptych_link       (U03 D: archival shutter white flash, 3-card tilted evidence board, spotlight dim-mask, cross-card glowing polyline web)
 *   6. showcase_orbit      (General 3D compound wireframe hero inspection w/ exploded layers & radial leader callouts)
 */
import { PALETTES } from "./palettes.mjs";

export const SHOT_MODES = [
  "pedestal_threshold",
  "studio_decay",
  "archive_convoy",
  "doc_card_sim",
  "triptych_link",
  "showcase_orbit",
];

function evenDim(val, fallback) {
  const n = Math.round(Number(val) || fallback);
  const clamped = Math.max(128, Math.min(4096, n));
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

export function buildPlan(rawInput = {}) {
  const input = typeof rawInput === "string" ? { text: rawInput } : { ...rawInput };
  const width = evenDim(input.width, 1920);
  const height = evenDim(input.height, 1080);
  const fps = 30;
  const palette = PALETTES[input.palette] ? input.palette : "emerald_signal";
  const shots = Array.isArray(input.shots) && input.shots.length > 0
    ? input.shots.map((s, i) => ({
        id: s.id || `shot_${i + 1}`,
        mode: SHOT_MODES.includes(s.mode) ? s.mode : "showcase_orbit",
        duration: Math.max(1.0, Number(s.duration) || 6.0),
        source: s.source || "",
        ...s,
      }))
    : null;

  const computedDur = shots
    ? shots.reduce((acc, s) => acc + s.duration, 0)
    : Number(input.duration) || 12.0;

  return {
    title: input.title || "wireframe-3d-showcase",
    width,
    height,
    fps,
    duration: Number(Math.max(1.0, Number(input.duration) || computedDur).toFixed(3)),
    palette,
    bloomStrength: input.bloomStrength !== undefined ? Number(input.bloomStrength) : 0.38,
    grain: input.grain !== undefined ? Number(input.grain) : 0.0,
    text: input.text || "",
    shots: shots || [
      {
        id: "default_showcase",
        mode: "pedestal_threshold",
        duration: Number(input.duration) || 12.0,
        object: "tank_reactor",
        startFill: 0.86,
        thresholdFill: 0.80,
        breachFill: 0.79,
        floorBefore: "80%",
        floorAfter: "79%",
        caliperTitle: "有效储量",
        caliperSub: "运行 480 周期",
        silhouettes: ["tower_radar", "monolith_rack", "crane_gantry"],
        callouts: ["启动备压检查", "建议检修更换", "切换备用回路"],
        headlineLeft: "为何止步",
        headlineAccent: "80%",
      },
    ],
    meta: input.meta || {},
  };
}
