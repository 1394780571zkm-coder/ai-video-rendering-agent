// Master Three.js WebGL2 Renderer for 28_暗色斜视角监测看板.
// Supports BOTH declarative JSON plans (device_hud / wireframe_gauge / hybrid)
// AND bespoke continuous 3D L2 scenes via `mountMonitorScene(setupFn)`.

import * as THREE from "./assets/vendor/three/three.module.min.js";
import { resolvePalette } from "./palettes.mjs";
import { buildPlan } from "./plan.mjs";
import {
  clamp, lerp, segProgress, easeOutCubic, easeInOutCubic, easeOutExpo, easeInOutQuint,
  evaluateKeyframes, evaluateInvertGlitch, evaluateBannerGlitch, evaluateCameraTrack,
} from "./motion.mjs";
import { createPostPipeline } from "./shaders.mjs";
import {
  paintDeviceScreen, paintObliqueHud, paintPrecisionGauge, paintGlitchBanner,
} from "./hudCanvas.mjs";
import { buildDeviceMockup, buildWireframeUnit } from "./hardware.mjs";
import {
  createEngineeringDesk, createStudioLighting, createDashedAlignmentRig,
  createAmbientDust, createHudPlane, applyCameraPose,
} from "./kit.mjs";

export function mountMonitorScene(setupFn) {
  const comp = document.getElementById("composition");
  const canvas = document.querySelector("canvas.world");
  const rawPlan = window.MONITOR_PLAN || {};
  const plan = buildPlan({
    ...rawPlan,
    width: rawPlan.width || Number(comp?.dataset.width) || 1920,
    height: rawPlan.height || Number(comp?.dataset.height) || 1080,
    duration: rawPlan.duration || Number(comp?.dataset.duration) || 15.0,
  });

  const width = plan.width;
  const height = plan.height;
  const aspect = width / height;
  const palette = resolvePalette(plan.palette);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.setClearColor(palette.bgNum, 1);
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(palette.bgNum);
  scene.fog = new THREE.FogExp2(palette.bgNum, 0.022);

  const camera = new THREE.PerspectiveCamera(36, aspect, 0.1, 100);
  const desk = createEngineeringDesk(scene, palette);
  const lights = createStudioLighting(scene, palette);
  const dust = createAmbientDust(palette, 44);
  scene.add(dust.points);
  const post = createPostPipeline(renderer, width, height);

  const userPaint = setupFn({
    THREE, scene, camera, renderer, desk, lights, dust, post, plan, palette, width, height, aspect,
  });

  return function paint(time) {
    const t = clamp(Number(time) || 0, 0, plan.duration);
    desk.material.uniforms.uTime.value = t;
    dust.update(t);
    const frameOpts = userPaint(t) || {};
    post.render(scene, camera, frameOpts);
  };
}

// Default camera tracks tailored to each declarative mode
function defaultDeviceHudTrack(dur) {
  const s = (f) => dur * f;
  return [
    { at: 0.0,     pos: [0.3, 8.6, 5.8],  target: [0.4, 0.15, 0.1],  rollDeg: -10.5, fov: 36, ease: "outExpo" },
    { at: s(0.14), pos: [-1.7, 4.9, 2.7], target: [-1.85, 0.25, -0.75], rollDeg: -9.5, fov: 34, ease: "inOutQuint", arcLift: 0.3 },
    { at: s(0.32), pos: [1.55, 5.2, 3.1], target: [1.55, 0.15, 0.05], rollDeg: -10.0, fov: 34, ease: "inOutQuint", arcLift: 0.25 },
    { at: s(0.48), pos: [0.15, 8.2, 5.4], target: [0.2, 0.15, 0.2],  rollDeg: -9.0,  fov: 36, ease: "inOutQuint", arcLift: 0.4 },
    { at: s(0.64), pos: [-1.15, 5.4, 3.5],target: [-1.35, 0.22, 0.0],rollDeg: -11.8, fov: 34, ease: "inOutQuart", arcLift: 0.18 },
    { at: s(0.76), pos: [2.42, 2.95, 2.38],target: [2.35, 0.08, 1.10],rollDeg: -12.4, fov: 28, ease: "inOutQuint", arcLift: 0.35 },
    { at: s(0.92), pos: [2.34, 2.86, 2.26],target: [2.35, 0.08, 1.10],rollDeg: -12.2, fov: 28, ease: "linear", breath: 0.015 },
    { at: dur,     pos: [0.4, 8.8, 5.9],  target: [0.3, 0.15, 0.0],  rollDeg: -4.0,  fov: 37, ease: "inOutQuint", arcLift: 0.3 },
  ];
}

function defaultWireframeGaugeTrack(dur) {
  const s = (f) => dur * f;
  return [
    { at: 0.0,     pos: [-0.4, 7.6, 5.2], target: [0.0, 0.15, 0.35], rollDeg: -12.0, fov: 35, ease: "outExpo" },
    { at: s(0.42), pos: [0.1, 7.2, 4.9],  target: [0.1, 0.15, 0.42], rollDeg: -11.5, fov: 35, ease: "inOutCubic", arcLift: 0.15 },
    { at: s(0.54), pos: [1.75, 4.45, 3.45],target: [1.72, 0.10, 1.62],rollDeg: -10.8, fov: 33, ease: "inOutQuint", arcLift: 0.35 },
    { at: s(0.75), pos: [1.80, 4.38, 3.38],target: [1.76, 0.10, 1.62],rollDeg: -10.8, fov: 33, ease: "linear", breath: 0.016 },
    { at: s(0.86), pos: [0.0, 8.2, 5.25], target: [0.0, 0.18, 0.20], rollDeg: 0.0,   fov: 35, ease: "inOutQuint", arcLift: 0.55 },
    { at: dur,     pos: [0.0, 7.85, 5.0], target: [0.0, 0.18, 0.20], rollDeg: 0.0,   fov: 35, ease: "linear", breath: 0.014 },
  ];
}

function formatClock(totalMinutes) {
  const m = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export const paint = mountMonitorScene(({ scene, camera, desk, lights, plan, palette, aspect }) => {
  const isPortrait = aspect < 0.85;
  const mode = plan.mode || "device_hud";

  // --- Stage Group A: Device Mockup + Oblique Dual-Layer HUD (U01 DNA) ---
  const groupA = new THREE.Group();
  const device = buildDeviceMockup(plan.device.type, palette);
  const hudPlane = createHudPlane(4.95, 3.10, 1024, 640, 0.08);
  if (isPortrait) {
    device.group.position.set(0, 0, -1.75);
    hudPlane.mesh.position.set(0, 0.08, 2.35);
  } else {
    device.group.position.set(-2.05, 0, 0.05);
    hudPlane.mesh.position.set(2.15, 0.08, 0.18);
  }
  const guidesA = createDashedAlignmentRig(palette, isPortrait ? [
    [[-2.4, -4.4], [2.4, -4.4], [2.4, 4.2], [-2.4, 4.2], [-2.4, -4.4]],
    [[-3.6, 0.85], [3.6, 0.85]],
  ] : [
    [[-4.1, -2.65], [4.95, -2.65]],
    [[-4.1, 2.75], [4.95, 2.75]],
    [[-0.48, -3.5], [-0.48, 3.6]],
    [[-3.55, -3.5], [-3.55, 3.6]],
  ]);
  groupA.add(guidesA.group, device.group, hudPlane.mesh);
  scene.add(groupA);

  // --- Stage Group B: 3D Wireframe Hardware + Dual-Track Precision Gauge + Glitch Banner (U02 DNA) ---
  const groupB = new THREE.Group();
  const wireUnit = buildWireframeUnit(plan.wireframe.type, palette, {
    leftTag: plan.wireframe.leftTag,
    serial: plan.wireframe.serial,
    specLinesA: plan.wireframe.specLinesA,
    specLinesB: plan.wireframe.specLinesB,
  });
  wireUnit.group.position.set(0, 0, -0.35);
  const gaugePlane = createHudPlane(7.20, 1.90, 2048, 540, 0.06);
  gaugePlane.mesh.position.set(0.35, 0.06, 1.65);
  const bannerPlane = createHudPlane(5.20, 0.88, 1536, 256, 0.12);
  bannerPlane.mesh.position.set(0, 0.12, -2.18);

  const guidesB = createDashedAlignmentRig(palette, [
    [[-5.2, -1.85], [5.2, -1.85]],
    [[-5.2, 2.55], [5.2, 2.55]],
    [[-3.6, -2.9], [-3.6, 3.2]],
    [[3.6, -2.9], [3.6, 3.2]],
  ]);
  groupB.add(guidesB.group, wireUnit.group, gaugePlane.mesh, bannerPlane.mesh);
  scene.add(groupB);

  const track = plan.cameraTrack || (
    mode === "wireframe_gauge"
      ? defaultWireframeGaugeTrack(plan.duration)
      : defaultDeviceHudTrack(plan.duration)
  );

  return function renderFrame(t) {
    const showA = mode === "device_hud" || (mode === "hybrid" && t < plan.splitAt);
    const showB = mode === "wireframe_gauge" || (mode === "hybrid" && t >= plan.splitAt);
    groupA.visible = showA;
    groupB.visible = showB;

    let glitch = { active: false, mode: "none", jitterX: 0, jitterY: 0 };

    if (showA) {
      const localT = t;
      const primaryVal = evaluateKeyframes(localT, plan.hud.primaryKeys, 420.0);
      const barVal = evaluateKeyframes(localT, plan.hud.barKeys, 100);

      // Pulse state from configured charge/load cycles
      let pulseIntensity = 0;
      let pulseLevel = 0.5;
      let pulseLabel = "";
      for (const p of plan.device.pulses) {
        if (localT >= p.start && localT <= p.end) {
          const u = segProgress(localT, p.start, p.end);
          const env = Math.sin(clamp(u) * Math.PI);
          pulseIntensity = Math.max(pulseIntensity, Math.pow(env, 0.55));
          pulseLevel = lerp(p.from, p.to, easeInOutCubic(u));
          pulseLabel = `${p.label} ${Math.round(pulseLevel * 100)}%`;
        }
      }

      // Cable plug-in slide
      const [c0, c1] = plan.device.cablePlugWindow || [5.2, 7.6];
      const cableProg = localT < c0 ? 0 : localT < c0 + 0.55 ? easeOutExpo(segProgress(localT, c0, c0 + 0.55))
        : localT > c1 ? 1 - easeOutCubic(segProgress(localT, c1, c1 + 0.45)) : 1;
      device.setCablePlug(cableProg, palette.signalNum);

      // Shutdown spinner & dead-black screen sequence
      const [sh0, sh1] = plan.device.shutdownWindow || [99, 100];
      let screenPower = 1.0;
      let spinnerAlpha = 0.0;
      if (localT >= sh0) {
        screenPower = 1.0 - easeOutCubic(segProgress(localT, sh0, sh0 + 0.25));
        if (localT < sh1) {
          spinnerAlpha = Math.sin(segProgress(localT, sh0 + 0.1, sh1) * Math.PI);
        }
      }
      const alertProg = localT >= plan.device.alertStart
        ? segProgress(localT, plan.device.alertStart, plan.device.alertStart + 0.52)
        : 0;

      // Fast-forward clock before shutdown
      const clockFrac = clamp(localT / Math.max(1, sh0));
      const clockMin = plan.device.clockBaseMinutes + clockFrac * plan.device.clockSpanMinutes;

      paintDeviceScreen(device.ctx, device.canvas.width, device.canvas.height, {
        time: localT,
        screenMode: plan.device.screenMode,
        screenPower,
        pulseIntensity,
        pulseLevel,
        pulseLabel,
        spinnerAlpha,
        alertProgress: alertProg,
        alertTitle: plan.device.alertTitle,
        alertLines: plan.device.alertLines,
        alertAction: plan.device.alertAction,
        statusLeft: plan.device.statusLeft,
        dateText: plan.device.dateText,
        clockText: formatClock(clockMin),
        screenFooterLabel: plan.device.screenFooterLabel,
        miniLevel: barVal / 100,
        loadFactor: 0.45 + 0.55 * pulseIntensity,
        healthyRatio: barVal / 100,
        breached: false,
      }, palette);
      device.markDirty();

      paintObliqueHud(hudPlane.ctx, hudPlane.canvas.width, hudPlane.canvas.height, {
        metricTitle: plan.hud.metricTitle,
        metricSub: plan.hud.metricSub,
        primaryValue: primaryVal,
        primaryUnit: plan.hud.primaryUnit,
        primaryDecimals: plan.hud.primaryDecimals,
        barTitle: plan.hud.barTitle,
        barSub: plan.hud.barSub,
        barSegments: plan.hud.barSegments,
        barValue: barVal,
        threshold: plan.hud.threshold,
        followTail: true,
        breached: false,
      }, palette);
      hudPlane.markDirty();

      glitch = evaluateInvertGlitch(localT, plan.hud.invertGlitchAt);
      desk.material.uniforms.uAccentColor.value.set(palette.signal);
      desk.material.uniforms.uPulseCenter.value.set(2.0, 0.3);
      desk.material.uniforms.uPulseStrength.value = 0.65 + 0.35 * pulseIntensity;
      lights.accent.color.setHex(palette.signalNum);
    }

    if (showB) {
      const localT = mode === "hybrid" ? Math.max(0, t - plan.splitAt) : t;
      const gVal = evaluateKeyframes(localT, plan.wireframe.valueKeys, 80.0);
      const breached = plan.wireframe.breachBelow
        ? (gVal < plan.wireframe.threshold - 0.04)
        : (gVal > plan.wireframe.threshold + 0.04);

      const cal = plan.wireframe.caliper;
      const calProg = segProgress(localT, cal.startAt, cal.endAt);

      paintPrecisionGauge(gaugePlane.ctx, gaugePlane.canvas.width, gaugePlane.canvas.height, {
        gaugeTitle: plan.wireframe.gaugeTitle,
        gaugeSub: plan.wireframe.gaugeSub,
        minVal: plan.wireframe.minVal,
        maxVal: plan.wireframe.maxVal,
        majorStep: plan.wireframe.majorStep,
        unit: plan.wireframe.unit,
        value: gVal,
        threshold: plan.wireframe.threshold,
        breachBelow: plan.wireframe.breachBelow,
        thresholdLabel: plan.wireframe.thresholdLabel,
        thresholdAlpha: easeOutCubic(segProgress(localT, 0.25, 0.9)),
        caliper: {
          progress: calProg,
          startVal: cal.startVal,
          endVal: cal.endVal,
          label: cal.label,
        },
      }, palette);
      gaugePlane.markDirty();

      const bEnv = evaluateBannerGlitch(localT, plan.wireframe.banner.startAt, 0.44);
      paintGlitchBanner(bannerPlane.ctx, bannerPlane.canvas.width, bannerPlane.canvas.height, {
        glitchEnv: bEnv,
        prefix: plan.wireframe.banner.prefix,
        valueText: plan.wireframe.banner.valueText,
      }, palette);
      bannerPlane.markDirty();

      // Deploy engineering dashed frame around hardware when leveling out for final conclusion
      wireUnit.setGuideFrameOpacity(easeOutCubic(segProgress(localT, plan.wireframe.banner.startAt - 0.4, plan.wireframe.banner.startAt + 0.3)) * 0.62);

      const curCol = breached ? palette.warn : palette.signal;
      const curHex = breached ? palette.warnNum : palette.signalNum;
      desk.material.uniforms.uAccentColor.value.set(curCol);
      desk.material.uniforms.uPulseCenter.value.set(0.2, 1.2);
      desk.material.uniforms.uPulseStrength.value = breached ? 0.92 : 0.72;
      lights.accent.color.setHex(curHex);
    }

    const pose = evaluateCameraTrack(t, track, aspect);
    applyCameraPose(camera, pose);

    return { glitch, bloomStrength: 0.76 };
  };
});
