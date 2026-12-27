import * as THREE from "./assets/vendor/three/three.module.min.js";
import { getPalette, hexToRgba } from "./palette.mjs";
import { clamp, lerp, invLerp, applyEase, evaluateCameraRig, evalImpactFlash } from "./motion.mjs";
import { createStudio } from "./stage.mjs";
import { buildEntity3D } from "./objects3d.mjs";
import {
  drawOdometerHud,
  drawSegmentedGauge,
  drawMultiCurveLab,
  drawEvidencePaper,
  drawVerdictBanner,
} from "./panels_core.mjs";
import {
  drawPrecisionTable,
  drawRadarMatrix,
  drawBarWaterfall,
  drawRingTelemetry,
  drawSpecMatrixGrid,
} from "./panels_extended.mjs";

const PANEL_DRAWERS = Object.freeze({
  odometer_hud: drawOdometerHud,
  segmented_gauge: drawSegmentedGauge,
  multi_curve_lab: drawMultiCurveLab,
  evidence_paper: drawEvidencePaper,
  verdict_banner: drawVerdictBanner,
  precision_table: drawPrecisionTable,
  radar_matrix: drawRadarMatrix,
  bar_waterfall: drawBarWaterfall,
  ring_telemetry: drawRingTelemetry,
  spec_matrix_grid: drawSpecMatrixGrid,
});

// Helper to interpolate entity3d keyframes deterministically
function evalEntityTrack(keyframes, time) {
  if (!Array.isArray(keyframes) || keyframes.length === 0) {
    return { spinY: 0, tiltX: 0.18, xray: 0, scale: 1, opacity: 1, warn: false, posOffset: [0, 0, 0] };
  }
  if (time <= keyframes[0].at) return normalizeEntFrame(keyframes[0]);
  const last = keyframes[keyframes.length - 1];
  if (time >= last.at) return normalizeEntFrame(last);
  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = normalizeEntFrame(keyframes[i]);
    const b = normalizeEntFrame(keyframes[i + 1]);
    if (time >= a.at && time <= b.at) {
      const u = applyEase(b.ease || "quintInOut", invLerp(a.at, b.at, time));
      return {
        spinY: lerp(a.spinY, b.spinY, u),
        tiltX: lerp(a.tiltX, b.tiltX, u),
        xray: lerp(a.xray, b.xray, u),
        scale: lerp(a.scale, b.scale, u),
        opacity: lerp(a.opacity, b.opacity, u),
        warn: u > 0.5 ? b.warn : a.warn,
        posOffset: [
          lerp(a.posOffset[0], b.posOffset[0], u),
          lerp(a.posOffset[1], b.posOffset[1], u),
          lerp(a.posOffset[2], b.posOffset[2], u),
        ],
      };
    }
  }
  return normalizeEntFrame(last);
}

function normalizeEntFrame(k) {
  return {
    at: k.at ?? 0,
    ease: k.ease || "quintInOut",
    spinY: k.spinY ?? 0,
    tiltX: k.tiltX ?? 0.18,
    xray: k.xray ?? 0,
    scale: k.scale ?? 1,
    opacity: k.opacity ?? 1,
    warn: Boolean(k.warn),
    posOffset: Array.isArray(k.posOffset) ? k.posOffset : [0, 0, 0],
  };
}

// Create a spatialized 2xHiDPI animated canvas plane inside Three.js
export function createSpatialPanel(spec, pal) {
  const [cw, ch] = spec.canvasSize || [1120, 640];
  const [pw, ph] = spec.size || [5.2, 3.0];
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;

  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 1,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), mat);
  mesh.position.set(...(spec.pos || [0, 0, 0]));
  if (spec.rot) mesh.rotation.set(...spec.rot);

  const drawer = PANEL_DRAWERS[spec.kind] || drawOdometerHud;
  const start = spec.start ?? 0;
  const end = spec.end ?? 9999;

  function update(time, totalDuration = 9999) {
    const fadeIn = applyEase("expoOut", invLerp(start, start + 0.45, time));
    // Never fade out panels that persist to the end of the composition!
    const staysUntilEnd = end >= totalDuration - 0.05;
    const fadeOut = (!staysUntilEnd && end < 9000) ? 1 - applyEase("cubicIn", invLerp(end - 0.35, end, time)) : 1;
    const alpha = clamp(fadeIn * fadeOut);
    mesh.visible = alpha > 0.005;
    if (!mesh.visible) return;

    // Subtle organic entrance slide + micro-float life
    const basePos = spec.pos || [0, 0, 0];
    const slideY = (1 - fadeIn) * -0.22;
    const floatY = Math.sin(time * 1.15 + basePos[0] * 0.7) * 0.018;
    mesh.position.set(basePos[0], basePos[1] + slideY + floatY, basePos[2]);
    mat.opacity = alpha;

    drawer(ctx, cw, ch, time, pal, { ...(spec.config || {}), start });
    texture.needsUpdate = true;
  }

  return { mesh, canvas, ctx, texture, update };
}

// Render razor-sharp 1:1 native screen-space HUD callout pins projected from 3D world anchors
function drawHudPins(hudCtx, camera, width, height, pins, time, pal) {
  if (!Array.isArray(pins) || pins.length === 0) return;
  const v = new THREE.Vector3();
  for (const pin of pins) {
    const start = pin.start ?? 0;
    const end = pin.end ?? 9999;
    const pIn = applyEase("expoOut", invLerp(start, start + 0.4, time));
    const pOut = end < 9000 ? 1 - invLerp(end - 0.3, end, time) : 1;
    const alpha = clamp(pIn * pOut);
    if (alpha <= 0.02) continue;

    v.set(...pin.anchor);
    v.project(camera);
    if (v.z > 1) continue;
    const sx = (v.x * 0.5 + 0.5) * width;
    const sy = (-v.y * 0.5 + 0.5) * height;
    const ox = pin.offset ? pin.offset[0] : 84;
    const oy = pin.offset ? pin.offset[1] : -56;
    const ex = clamp(sx + ox, 80, width - 220);
    const ey = clamp(sy + oy, 56, height - 56);
    const col = pin.warn ? pal.warnHex : pal.accentHex;

    hudCtx.save();
    hudCtx.globalAlpha = alpha;
    // Anchor node ring
    hudCtx.fillStyle = col;
    hudCtx.beginPath();
    hudCtx.arc(sx, sy, 4.5, 0, Math.PI * 2);
    hudCtx.fill();
    hudCtx.strokeStyle = hexToRgba(col, 0.55);
    hudCtx.lineWidth = 2;
    hudCtx.beginPath();
    hudCtx.arc(sx, sy, 9.5 + Math.sin(time * 4) * 1.5, 0, Math.PI * 2);
    hudCtx.stroke();

    // Orthogonal elbow leader line
    const midX = sx + (ex - sx) * 0.45;
    hudCtx.strokeStyle = hexToRgba(col, 0.85);
    hudCtx.lineWidth = 1.8;
    hudCtx.beginPath();
    hudCtx.moveTo(sx, sy);
    hudCtx.lineTo(lerp(sx, midX, pIn), lerp(sy, ey, pIn));
    hudCtx.lineTo(lerp(sx, ex, pIn), ey);
    hudCtx.stroke();

    // Dark matte pill box for razor-sharp readability over any background
    hudCtx.font = "700 24px 'Microsoft YaHei', 'Segoe UI', sans-serif";
    const label = pin.label || "";
    const tw = hudCtx.measureText(label).width;
    const bx = ex > sx ? ex : ex - tw - 28;
    hudCtx.fillStyle = hexToRgba(pal.surfaceElevatedHex, 0.96);
    hudCtx.fillRect(bx, ey - 22, tw + 28, 42);
    hudCtx.strokeStyle = col;
    hudCtx.lineWidth = 2.0;
    hudCtx.strokeRect(bx, ey - 22, tw + 28, 42);
    hudCtx.fillStyle = pal.textPrimaryHex;
    hudCtx.fillText(label, bx + 14, ey + 7);
    hudCtx.restore();
  }
}

// Mount default declarative scene OR allow --scene-module to author custom worlds
export function mountAuthoredScene(builderFn) {
  const plan = window.DARK_TELEMETRY_PLAN;
  const pal = getPalette(plan.palette);
  const worldCanvas = document.querySelector("canvas.world");
  const hudCanvas = document.querySelector("canvas.hud");
  document.documentElement.style.background = pal.bgHex;
  document.body.style.background = pal.bgHex;
  const compEl = document.getElementById("composition");
  const stageEl = document.getElementById("stage");
  if (compEl) compEl.style.background = pal.bgHex;
  if (stageEl) stageEl.style.background = pal.bgHex;

  const studio = createStudio(worldCanvas, hudCanvas, plan.width, plan.height, pal);
  const paintFn = builderFn({
    THREE,
    plan,
    pal,
    studio,
    buildEntity3D,
    createSpatialPanel,
    evaluateCameraRig,
    evalImpactFlash,
    drawHudPins,
    PANEL_DRAWERS,
  });
  return paintFn;
}

// Default declarative scene runner
let cachedPaint = null;
export function paint(time) {
  if (!cachedPaint) {
    cachedPaint = mountAuthoredScene(({ plan, pal, studio, buildEntity3D: make3D, createSpatialPanel: makePanel }) => {
      studio.setCadGuides(plan.cadGuides || []);

      const entities = (plan.entities3d || []).map(spec => {
        const obj = make3D(spec.type || "modular_core", pal, spec);
        obj.root.position.set(...(spec.pos || [0, 0, 0]));
        studio.scene.add(obj.root);
        return { spec, obj };
      });

      const panels = (plan.panels || []).map(spec => {
        const p = makePanel(spec, pal);
        studio.scene.add(p.mesh);
        return p;
      });

      const aspect = plan.width / plan.height;
      return t => {
        for (const { spec, obj } of entities) {
          const st = evalEntityTrack(spec.keyframes, t);
          const basePos = spec.pos || [0, 0, 0];
          const hoverY = Math.sin(t * 1.25 + basePos[0]) * 0.032;
          obj.root.position.set(
            basePos[0] + st.posOffset[0],
            basePos[1] + st.posOffset[1] + hoverY,
            basePos[2] + st.posOffset[2]
          );
          obj.updateState({
            xray: st.xray,
            warn: st.warn,
            spinY: st.spinY + Math.sin(t * 0.45) * 0.04,
            tiltX: st.tiltX,
            scale: (spec.scale ?? 1) * st.scale,
            opacity: st.opacity,
            pulse: t,
          });
        }

        for (const p of panels) {
          p.update(t, plan.duration);
        }

        const cam = evaluateCameraRig(plan.cameraKeyframes, t, {
          breatheAmp: plan.breatheAmp ?? 0.016,
          aspect,
        });
        const impact = evalImpactFlash(plan.impacts, t);
        studio.renderFrame(t, cam, impact, (hudCtx, camera, w, h) => {
          drawHudPins(hudCtx, camera, w, h, plan.hudPins, t, pal);
        });
      };
    });
  }
  cachedPaint(time);
}
