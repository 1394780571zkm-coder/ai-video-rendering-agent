/**
 * world.mjs — Core Three.js (WebGL2) + HiDPI 2D HUD + Selective Bloom engine
 * for 线框风格的3D物体展示和解释动画.
 *
 * Exports:
 *   - mountAuthoredScene(builder): clean contract for custom --scene-module continuous 3D worlds
 *   - paint(time): deterministic stateless frame renderer for declarative JSON plans
 *   - Re-exports key building blocks so scene modules stay concise and clean.
 */
import * as T from "./assets/vendor/three/three.module.min.js";
import { getPalette, getBoxSkin, PALETTES, BOX_SKINS } from "./palettes.mjs";
import { viewportProfile, projectWorld, defaultCalloutAnchors } from "./layout.mjs";
import { createWorldGridMaterial, createSelectiveBloom } from "./shaders.mjs";
import { buildObject, buildSilhouetteProp } from "./objects.mjs";
import { createDocumentCard } from "./docCard.mjs";
import {
  createShowcasePedestal,
  createGiantHeadline3D,
  createLightStudioBase,
  createAmbientMotes,
  drawLeaderCallout,
  drawTrackingCaliper,
  drawArchivalFrameBorder,
  drawCrossCardLinks,
  drawCornerReticles,
  drawTrimPolyline,
} from "./kit.mjs";
import * as M from "./motion.mjs";

export {
  T, M, getPalette, getBoxSkin, PALETTES, BOX_SKINS,
  viewportProfile, projectWorld, defaultCalloutAnchors,
  createWorldGridMaterial, buildObject, buildSilhouetteProp,
  createDocumentCard, createShowcasePedestal, createGiantHeadline3D,
  createLightStudioBase, createAmbientMotes,
  drawLeaderCallout, drawTrackingCaliper, drawArchivalFrameBorder,
  drawCrossCardLinks, drawCornerReticles, drawTrimPolyline,
};

/**
 * Initialize WebGL2 Three.js + HiDPI 2D HUD + Shutter overlay and mount an authored scene.
 * builder(env) must return a pure stateless function `renderFrame(time)`.
 */
export function mountAuthoredScene(builder) {
  const plan = window.WIREFRAME_PLAN || { width: 1920, height: 1080, duration: 12, palette: "emerald_signal" };
  const worldCanvas = document.querySelector("canvas.world");
  const hudCanvas = document.querySelector("canvas.hud");
  const shutterEl = document.querySelector(".shutter");
  const stageEl = document.querySelector("#stage");

  const width = Math.round(plan.width || 1920);
  const height = Math.round(plan.height || 1080);
  const vp = viewportProfile(width, height);
  const palette = getPalette(plan.palette);

  // Full native resolution WebGL2 renderer (razor-sharp wireframes!)
  const renderer = new T.WebGLRenderer({
    canvas: worldCanvas,
    antialias: true,
    alpha: false,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.NoToneMapping;
  renderer.autoClear = true;

  // Native full-resolution 2D vector HUD canvas
  hudCanvas.width = width;
  hudCanvas.height = height;
  const hud = hudCanvas.getContext("2d");

  const scene = new T.Scene();
  scene.background = new T.Color(palette.bgDark);
  const camera = new T.PerspectiveCamera(36 + vp.fovAdjust, vp.aspect, 0.1, 220);

  const bloom = createSelectiveBloom(renderer, width, height, {
    strength: plan.bloomStrength ?? 0.36,
    threshold: 0.72,
    knee: 0.32,
    grain: plan.grain ?? 0.0,
  });

  const setBackdrop = (hex) => {
    scene.background.set(hex);
    if (stageEl) stageEl.style.background = hex;
  };
  const setShutter = (opacity, color = "#ffffff") => {
    if (!shutterEl) return;
    shutterEl.style.background = color;
    shutterEl.style.opacity = String(M.clamp(opacity));
  };
  const setCameraFromRig = (rig, breathAmp = 0.0, time = 0) => {
    const yawRad = (rig.yaw ?? 0) * M.DEG;
    const dist = (rig.dist ?? 10) * vp.distanceScale;
    const h = rig.height ?? 4;
    const tgt = rig.target || [0, 1.2, 0];
    const br = breathAmp > 0 ? M.cameraBreath(time, breathAmp) : { dx: 0, dy: 0, dz: 0, dRoll: 0 };
    camera.fov = (rig.fov ?? 36) + vp.fovAdjust;
    camera.updateProjectionMatrix();
    camera.position.set(
      tgt[0] + Math.sin(yawRad) * dist + br.dx,
      tgt[1] + h + br.dy,
      tgt[2] + Math.cos(yawRad) * dist + br.dz
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(tgt[0], tgt[1], tgt[2]);
    if (rig.roll || br.dRoll) {
      camera.rotateZ((rig.roll || 0) * M.DEG + br.dRoll);
    }
    camera.updateMatrixWorld(true);
  };

  const env = {
    T, M, plan, vp, palette, width, height,
    scene, camera, renderer, hud, bloom,
    setBackdrop, setShutter, setCameraFromRig,
    project: (pt) => projectWorld(pt, camera, width, height),
  };

  const onFrame = builder(env);

  function renderAt(time) {
    const t = M.clamp(Number(time) || 0, 0, plan.duration || 60);
    hud.clearRect(0, 0, width, height);
    setShutter(0);
    const res = onFrame(t);
    const bStr = res && res.bloom !== undefined ? res.bloom : (plan.bloomStrength ?? 0.36);
    if (!res || res.skipDefaultRender !== true) {
      bloom.render(scene, camera, t, bStr);
    }
    if (res && typeof res.afterRender === "function") {
      res.afterRender();
    }
  }

  return renderAt;
}

// ── Built-in Declarative Multi-Shot Compiler (handles all 6 shot modes!) ─────
function buildShotRunner(shot, env) {
  const { palette, vp, scene, camera, hud, setBackdrop, setShutter, setCameraFromRig, project } = env;
  const root = new T.Group();
  root.visible = false;
  scene.add(root);
  const dur = Math.max(1, shot.duration || 8);

  if (shot.mode === "pedestal_threshold") {
    // 3D hard-edge diagonal bright floor slab that sweeps away to unveil dark stage (true 3D behind hero!)
    const lightFloor = new T.Mesh(
      new T.PlaneGeometry(75, 75),
      new T.MeshBasicMaterial({ color: palette.bgLight })
    );
    lightFloor.rotation.x = -Math.PI / 2;
    lightFloor.rotation.z = Math.PI / 4;
    lightFloor.position.set(0, -0.04, 0);
    root.add(lightFloor);

    const gridMat = createWorldGridMaterial({
      bg: palette.bgDark, minor: "#191c21", major: "#262b33", accent: palette.accent, cellSize: 1.4, fogDensity: 0.032, opacity: 0.65,
    });
    const gridFloor = new T.Mesh(new T.PlaneGeometry(90, 90), gridMat);
    gridFloor.rotation.x = -Math.PI / 2;
    gridFloor.position.y = -3.2;
    root.add(gridFloor);

    const pedestal = createShowcasePedestal({
      radius: 2.85, height: 3.4, sideColor: palette.pedestalSide, rimColor: palette.rimAlert,
    });
    root.add(pedestal.group);

    const hero = buildObject(shot.object || "vessel_cylinder", {
      radius: 0.78, height: 2.65, color: palette.accentMid, highlight: palette.accentSoft,
    });
    hero.group.position.set(0, 0, -0.18);
    root.add(hero.group);

    // 3 Brand-free far-depth silhouette props forming dramatic semi-circle
    const silKinds = shot.silhouettes || ["terminal_frame", "monolith_rack", "vehicle_coupe"];
    const silPositions = [
      { pos: [-5.4, -2.5, -5.0], ry: 0.34, sc: 1.05 },
      { pos: [-0.2, -2.1, -6.8], ry: 0.0, sc: 1.08 },
      { pos: [5.3, -2.6, -4.8], ry: -0.36, sc: 1.02 },
    ];
    const sils = silKinds.slice(0, 3).map((k, i) => {
      const sp = buildSilhouetteProp(k, { rimColor: palette.rimAlert });
      sp.group.position.set(...silPositions[i].pos);
      sp.group.rotation.y = silPositions[i].ry;
      sp.group.scale.setScalar(silPositions[i].sc);
      root.add(sp.group);
      return sp;
    });

    // Depth-occluded giant 3D serif headline standing BEHIND the hero cylinder!
    const headline = createGiantHeadline3D({ worldW: vp.isPortrait ? 10.6 : 13.8 });
    headline.setText(
      shot.headlineLeft || "为什么是",
      shot.headlineAccent ?? "80%",
      palette.headlineMain,
      palette.headlineAccent
    );
    headline.mesh.position.set(0, 2.35, -2.45);
    root.add(headline.mesh);

    const motes = createAmbientMotes(54, { spread: [14, 7, 12], opacity: 0.25 });
    root.add(motes.points);

    const fStart = shot.startFill ?? 0.87;
    const fThresh = shot.thresholdFill ?? 0.80;
    const fBreach = shot.breachFill ?? 0.79;
    const calloutTexts = shot.callouts || ["建议检测状态", "建议更换核心", "建议切换备用"];

    return {
      root,
      paint(lt, gt) {
        const u = lt / dur;
        // Phase timing (normalized to shot duration)
        const sweepP = M.easeInOutCubic(M.span(u, 0.03, 0.16));
        const darkReady = M.smoothstep(M.span(u, 0.08, 0.22));
        const floorNumP = M.easeOutBack(M.span(u, 0.22, 0.29), 1.2);
        const breachP = M.easeInOutCubic(M.span(u, 0.40, 0.47));
        const calloutEnter = M.span(u, 0.54, 0.68);
        const calloutExit = M.span(u, 0.74, 0.81);
        const headP = M.easeOutQuart(M.span(u, 0.82, 0.88));
        const strobe = M.strobePulse(u, 0.805, 0.022);

        setBackdrop(sweepP > 0.05 ? palette.bgDark : palette.bgLight);
        // Move bright diagonal floor diagonally out toward bottom-right
        lightFloor.visible = sweepP < 0.995;
        lightFloor.position.set(sweepP * 52, -0.04, sweepP * 52);

        // Pedestal grows beneath hero cleanly as dark sweep clears
        const pedScale = M.mix(0.32, 1.0, M.easeOutQuart(M.span(u, 0.05, 0.18)));
        const isBreached = breachP > 0.45;
        const fluidCol = M.lerpHex(palette.accentMid, palette.warn, breachP);
        const fluidHi = M.lerpHex(palette.accentSoft, "#ffd1a3", breachP);
        const bounceCol = M.lerpHex(palette.accent, palette.warn, breachP);

        pedestal.update({
          scale: sweepP > 0.03 ? pedScale : 0,
          topColor: palette.pedestalTop,
          numeral: isBreached ? (shot.floorAfter || `${Math.round(fBreach * 100)}%`) : (shot.floorBefore || `${Math.round(fThresh * 100)}%`),
          numeralColor: "#404348",
          numeralAlpha: M.clamp(floorNumP),
          numeralScale: M.mix(0.86, 1.0, M.clamp(floorNumP)),
          bounceColor: bounceCol,
          bounceStrength: M.mix(0.18, 0.42, darkReady) * (0.9 + 0.1 * Math.sin(gt * 3.2)),
          rimColor: palette.rimAlert,
          rimOpacity: M.mix(0.0, isBreached ? 0.78 : 0.42, darkReady) * strobe,
          subTag: shot.floorSub || "",
        });

        // Camera rich cinema crane + subtle yaw orbit + intimate push on breach + heroic slight lift on headline
        const rig = M.evalCameraTrack(u, [
          { at: 0.00, yaw: -14, height: 3.1, dist: 7.4, target: [0, 1.25, 0], fov: 35 },
          { at: 0.18, yaw: -8, height: 4.9, dist: 9.8, target: [0, 0.95, 0.1], fov: 36, ease: "inOutCubic" },
          { at: 0.45, yaw: 4, height: 4.4, dist: 8.6, target: [0, 1.05, 0.05], fov: 35, ease: "inOutCubic" },
          { at: 0.68, yaw: 9, height: 4.7, dist: 9.5, target: [0, 1.0, 0.0], fov: 36, ease: "inOutCubic" },
          { at: 0.86, yaw: 2, height: 3.35, dist: 8.8, target: [0, 1.38, -0.2], fov: 37, ease: "outQuart" },
          { at: 1.00, yaw: -2, height: 3.15, dist: 8.2, target: [0, 1.42, -0.2], fov: 36, ease: "linear" },
        ]);
        setCameraFromRig(rig, 0.85, gt);

        // Silhouettes rise softly with pulsing red indicator lamps
        const silAlpha = M.easeOutCubic(M.span(u, 0.16, 0.30)) * (1 - headP * 0.72) * strobe;
        sils.forEach((sp, i) => {
          const pulse = 0.86 + 0.14 * Math.sin(gt * (isBreached ? 5.2 : 2.0) + i * 1.4);
          sp.setIntensity(silAlpha * pulse * (isBreached ? 1.25 : 0.88));
          sp.group.position.y = silPositions[i].pos[1] + (1 - M.easeOutCubic(M.span(u, 0.14 + i * 0.03, 0.28 + i * 0.03))) * -1.4;
        });

        // Hero liquid fill with Anticipation micro-dip right before breach + meniscus ripple!
        const initFill = M.mix(fStart, fThresh, M.easeOutCubic(M.span(u, 0.04, 0.25)));
        const dip = u > 0.37 && u < 0.41 ? -0.015 * Math.sin(M.span(u, 0.37, 0.41) * Math.PI) : 0;
        const curFill = M.mix(initFill, fBreach, breachP) + dip;
        const ripple = Math.exp(-Math.max(0, (u - 0.42) * 18)) * (u >= 0.41 ? 1 : 0);
        hero.setMode?.(sweepP < 0.35);
        hero.update({
          fill: curFill,
          color: fluidCol,
          highlight: fluidHi,
          label: `${Math.round(curFill * 100)}%`,
          time: gt,
          camera,
          ripple,
        });

        // Depth-occluded giant 3D serif headline rising strictly behind the hero!
        headline.mesh.visible = headP > 0.01;
        headline.mesh.position.y = M.mix(1.25, 2.38, headP);
        headline.mesh.material.opacity = headP * strobe;
        headline.mesh.lookAt(camera.position.x * 0.25, headline.mesh.position.y + 0.15, camera.position.z);

        motes.update(gt, bounceCol, darkReady * 0.28);

        // 2D HUD overlays: tracking mini caliper + staggered 3-direction callout cards!
        const menW = hero.getMeniscusWorldPos ? hero.getMeniscusWorldPos(new T.Vector3(), 1) : new T.Vector3(0.9, 1.8, 0);
        const menPx = project(menW);
        drawTrackingCaliper(hud, vp, {
          tipPx: [menPx.x, menPx.y],
          title: shot.caliperTitle || "最大容量",
          line1: shot.caliperSub || "循环 500 次",
          lightStage: true,
          scale: 0.72,
          alpha: (1 - headP * 0.25) * M.clamp(M.span(u, 0.0, 0.05) + 0.8),
        });

        const anchors = defaultCalloutAnchors(vp, calloutTexts.length);
        const worldTargets = [
          [-3.2, 0.6, -2.5],
          [0.0, 2.4, -3.6],
          [3.2, 0.8, -2.4],
        ];
        // Staggered enter (left→top→right), reversed staggered retract (right→top→left!)
        const exitOrder = [2, 1, 0];
        for (let i = 0; i < calloutTexts.length; i++) {
          const eIn = M.clamp((calloutEnter - i * 0.18) / 0.55);
          const ei = exitOrder[i % exitOrder.length];
          const eOut = M.clamp((calloutExit - ei * 0.22) / 0.45);
          const p = eIn * (1 - eOut);
          if (p > 0.01) {
            const tp = project(worldTargets[i % worldTargets.length]);
            drawLeaderCallout(hud, vp, {
              text: calloutTexts[i],
              anchorPx: anchors[i],
              targetPx: [tp.x, tp.y],
              progress: p,
              bg: palette.calloutBg,
              fg: palette.calloutText,
              accent: palette.warn,
            });
          }
        }
        return { bloom: M.mix(0.05, 0.36, darkReady) };
      },
    };
  }

  if (shot.mode === "studio_decay") {
    const base = createLightStudioBase({
      plateRadius: 1.88,
      plateColor: palette.shadowPlate,
      shadowColor: palette.halftoneDot,
      shadowLen: 4.8,
      shadowW: 1.72,
    });
    root.add(base.group);

    const hero = buildObject(shot.object || "vessel_cylinder", {
      radius: 0.96, height: 3.35, lightMode: true,
      color: palette.accentMid, highlight: palette.accentSoft, segments: 6,
    });
    root.add(hero.group);

    const fStart = shot.startFill ?? 0.98;
    const fEnd = shot.endFill ?? 0.42;
    const cStart = shot.startCycle ?? 94;
    const cEnd = shot.endCycle ?? 1200;
    const rStart = shot.startRate ?? 0.4;
    const rEnd = shot.endRate ?? 15.7;
    const evalFill = (tNorm) => {
      const k = M.snowballCurve(M.span(tNorm, 0.06, 0.82), shot.power ?? 3.35, 0.06);
      return M.mix(fStart, fEnd, k);
    };

    return {
      root,
      paint(lt, gt) {
        const u = lt / dur;
        setBackdrop(shot.bgColor || palette.bgLight);

        const rig = M.evalCameraTrack(u, [
          { at: 0.00, yaw: -8, height: 3.8, dist: 9.2, target: [0.15, 1.55, 0], fov: 33 },
          { at: 0.55, yaw: 2, height: 3.5, dist: 8.6, target: [0.22, 1.50, 0], fov: 33, ease: "inOutCubic" },
          { at: 0.84, yaw: 6, height: 3.25, dist: 8.1, target: [0.25, 1.38, 0], fov: 32, ease: "outQuart" },
          { at: 1.00, yaw: 8, height: 3.3, dist: 8.2, target: [0.25, 1.38, 0], fov: 32, ease: "linear" },
        ]);
        setCameraFromRig(rig, 0.45, gt);

        const f = evalFill(u);
        const decayU = M.clamp((fStart - f) / Math.max(0.01, fStart - fEnd));
        // Authentic U02 color trajectory: vivid emerald -> brief olive knee (64%) -> vivid vermilion (#fe5800)!
        let col, hi;
        if (decayU < 0.45) {
          col = M.lerpHex("#08df88", "#27c979", decayU / 0.45);
          hi = M.lerpHex("#7ef7c2", "#8de6b0", decayU / 0.45);
        } else if (decayU < 0.68) {
          const k = (decayU - 0.45) / 0.23;
          col = M.lerpHex("#27c979", "#89a344", k);
          hi = M.lerpHex("#8de6b0", "#c2cc7a", k);
        } else {
          const k = M.clamp((decayU - 0.68) / 0.22);
          col = M.lerpHex("#89a344", palette.critical, k);
          hi = M.lerpHex("#c2cc7a", "#ff9a52", k);
        }

        // Bottom damping ripple when fluid snaps to terminal hold at u = 0.82
        const ripple = u > 0.80 ? Math.exp(-(u - 0.80) * 16) * 0.9 : 0;
        hero.update({
          fill: f,
          color: col,
          highlight: hi,
          label: `${Math.round(f * 100)}%`,
          time: gt,
          camera,
          ripple,
        });
        base.update(f, true);

        // Tracking caliper with 0.045s inertial spring drag (Principle 4: Follow-Through!)
        const fLag = M.evaluateWithLag(evalFill, u, 0.012, 0.14);
        const tipW = new T.Vector3(hero.bounds.radius * 1.07, 0.22 + fLag * (hero.bounds.height - 0.56), 0);
        const tipPx = project(hero.group.localToWorld(tipW));
        const cyc = Math.round(M.mix(cStart, cEnd, M.snowballCurve(M.span(u, 0.06, 0.82), 1.75, 0.28)));
        const rate = M.mix(rStart, rEnd, M.snowballCurve(M.span(u, 0.18, 0.82), 2.5, 0.12));
        drawTrackingCaliper(hud, vp, {
          tipPx: [tipPx.x, tipPx.y],
          title: shot.caliperTitle || "最大容量",
          line1: `${shot.cycleLabel || "循环"} ${cyc} ${shot.cycleUnit || "次"}`,
          rateLine: u > 0.18 ? `${shot.ratePrefix || "每 100 次"} -${rate.toFixed(1)}%` : "",
          rateColor: M.lerpHex("#b84b1e", "#e83e0c", decayU),
          lightStage: true,
          scale: 1.05,
        });
        return { bloom: 0.0 }; // Clean editorial matte studio — zero bloom wash!
      },
    };
  }

  if (shot.mode === "archive_convoy") {
    const gridMat = createWorldGridMaterial({
      bg: palette.bgGrid, minor: palette.gridLine, major: palette.gridMajor, accent: palette.accent, cellSize: 1.15, fogDensity: 0.020,
    });
    const grid = new T.Mesh(new T.PlaneGeometry(140, 140), gridMat);
    grid.rotation.x = -Math.PI / 2;
    root.add(grid);

    const boxSpecs = shot.boxes || [
      { title: "ARCHIVE-A", caption: "2018年 · 第一代标准", skin: "kraft", icon: "hex_core" },
    ];
    const spacingX = 7.4, spacingZ = -4.2;
    const boxes = boxSpecs.map((bs, i) => {
      const b = buildArchiveBox({
        title: bs.title,
        subtitle: bs.subtitle || "",
        caption: bs.caption || "",
        skin: bs.skin || "kraft",
        icon: bs.icon || "hex_core",
        badges: bs.badges || [],
        accent: palette.accent,
        bgColor: palette.bgGrid,
      });
      b.group.position.set(i * spacingX, 0, i * spacingZ);
      root.add(b.group);
      return { obj: b, spec: bs, card: bs.card ? createDocumentCard(bs.card, palette, { worldW: 5.8 }) : null };
    });
    boxes.forEach((b) => { if (b.card) { b.card.group.visible = false; root.add(b.card.group); } });
    const motes = createAmbientMotes(48, { spread: [28, 7, 24], opacity: 0.22 });
    root.add(motes.points);

    const n = boxes.length;
    const segDur = dur / n;

    return {
      root,
      paint(lt, gt) {
        setBackdrop(palette.bgGrid);
        const bi = Math.min(n - 1, Math.floor(lt / segDur));
        const su = (lt - bi * segDur) / segDur;
        const cur = boxes[bi];
        const bx = bi * spacingX, bz = bi * spacingZ;

        // Smooth glide from previous box on segment start
        const prevX = Math.max(0, bi - 1) * spacingX;
        const prevZ = Math.max(0, bi - 1) * spacingZ;
        const glide = bi === 0 ? 1 : M.easeInOutCubic(M.span(su, 0.0, 0.20));
        const fx = M.mix(prevX, bx, glide);
        const fz = M.mix(prevZ, bz, glide);

        const openP = M.span(su, bi === 0 ? 0.12 : 0.34, bi === 0 ? 0.28 : 0.48);
        const extractP = M.span(su, bi === 0 ? 0.30 : 0.50, bi === 0 ? 0.56 : 0.72);
        const isReading = extractP > 0.01 && cur.card;

        const camDist = M.mix(11.4, 8.6, M.easeOutCubic(M.span(su, 0.0, 0.16)));
        const rig = {
          yaw: M.mix(-30, -24, glide) * (1 - M.easeInOutCubic(M.span(extractP, 0.45, 1.0))),
          height: M.mix(M.mix(5.2, 4.1, M.easeOutCubic(M.span(su, 0.0, 0.18))), 1.5, M.easeInOutCubic(extractP)),
          dist: M.mix(camDist, 10.2, M.easeInOutCubic(M.span(extractP, 0.45, 1.0))),
          target: [fx, 1.15 + M.easeInOutCubic(extractP) * 4.05, fz],
          fov: 34,
        };
        setCameraFromRig(rig, 0.5, gt);

        boxes.forEach((entry, idx) => {
          const past = idx < bi;
          const active = idx === bi;
          const bgs = entry.spec.badges || [];
          const badgeProgress = bgs.map((_, k) =>
            past ? 1 : active ? M.span(su, 0.15 + k * 0.045, 0.22 + k * 0.045) : 0
          );
          entry.obj.update({
            open: past ? 1 : active ? openP : 0,
            padHighlight: active ? 0.75 : 0.0,
            badgeProgress: bgs.length ? badgeProgress : null,
            hideSlot0: active && extractP > 0.02,
          });
          if (entry.card && !active) entry.card.group.visible = false;
        });

        if (isReading) {
          // 3-phase cubic Bézier arc extraction → straight camera-facing crisp reading plane!
          const slotW = cur.obj.getCardSlotWorldPos(0, 0, new T.Vector3());
          const camFwd = new T.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
          const readPos = camera.position.clone().addScaledVector(camFwd, vp.isPortrait ? 10.6 : 5.85);
          const p0 = [slotW.x, slotW.y, slotW.z];
          const p1 = [slotW.x, slotW.y + 3.6, slotW.z];
          const p2 = [M.mix(slotW.x, readPos.x, 0.65), readPos.y + 0.4, M.mix(slotW.z, readPos.z, 0.65)];
          const p3 = [readPos.x, readPos.y, readPos.z];
          const pos = M.cubicBezier3(p0, p1, p2, p3, M.easeInOutCubic(extractP));
          cur.card.group.position.set(...pos);

          const startQuat = new T.Quaternion().setFromEuler(new T.Euler(-0.04, 0, 0));
          const endQuat = camera.quaternion.clone();
          cur.card.group.quaternion.copy(startQuat).slerp(endQuat, M.easeInOutCubic(M.span(extractP, 0.35, 1.0)));
          const sc = M.mix(0.37, vp.isPortrait ? 0.66 : 0.81, M.easeInOutCubic(M.span(extractP, 0.28, 1.0)));
          cur.card.group.scale.setScalar(sc);

          const scrollP = M.easeInOutCubic(M.span(su, bi === 0 ? 0.58 : 0.73, bi === 0 ? 0.70 : 0.82));
          const hlIds = cur.spec.highlightIds || ["h1", "h2", "h3"];
          const highlights = {};
          hlIds.forEach((hid, k) => {
            highlights[hid] = M.easeOutCubic(M.span(su, (bi === 0 ? 0.71 : 0.83) + k * 0.045, (bi === 0 ? 0.77 : 0.88) + k * 0.045));
          });
          cur.card.draw({
            scrollY: scrollP * (cur.spec.scrollTarget ?? 220),
            highlights,
            time: gt,
            opacity: 1,
          });
        }
        motes.update(gt, palette.accent, 0.18);
        return { bloom: 0.28 };
      },
    };
  }

  // Fallback general 3D compound wireframe hero showcase_orbit
  const gridMat = createWorldGridMaterial({
    bg: palette.bgGrid, minor: palette.gridLine, major: palette.gridMajor, accent: palette.accent, cellSize: 1.2, fogDensity: 0.024,
  });
  const grid = new T.Mesh(new T.PlaneGeometry(100, 100), gridMat);
  grid.rotation.x = -Math.PI / 2;
  root.add(grid);

  const hero = buildObject(shot.object || "wafer_stack", { color: palette.accent, ...shot.objectOpts });
  root.add(hero.group);
  const motes = createAmbientMotes(56, { spread: [16, 7, 16], opacity: 0.24 });
  root.add(motes.points);

  return {
    root,
    paint(lt, gt) {
      const u = lt / dur;
      setBackdrop(palette.bgGrid);
      const rig = {
        yaw: M.mix(-38, 42, M.easeInOutCubic(u)),
        height: M.mix(3.6, 2.7, M.smoothstep(u)),
        dist: M.mix(9.4, 7.6, M.easeOutCubic(u)),
        target: [0, (hero.bounds?.height || 2.4) * 0.48, 0],
        fov: 35,
      };
      setCameraFromRig(rig, 0.55, gt);
      hero.update({
        fill: M.mix(shot.startFill ?? 0.5, shot.endFill ?? 0.92, M.easeInOutCubic(u)),
        explode: M.mix(0.15, 0.72, M.easeInOutCubic(M.span(u, 0.12, 0.65))),
        color: palette.accent,
        time: gt,
        camera,
      });
      gridMat.uniforms.uPulseRadius.value = (gt * 2.6) % 12;
      gridMat.uniforms.uPulseStrength.value = 0.35 * (1 - ((gt * 2.6) % 12) / 12);
      motes.update(gt, palette.accent, 0.24);
      drawCornerReticles(hud, vp);
      return { bloom: 0.36 };
    },
  };
}

let _defaultPaint = null;
export function paint(time) {
  if (!_defaultPaint) {
    _defaultPaint = mountAuthoredScene((env) => {
      const shots = env.plan.shots || [];
      let acc = 0;
      const entries = shots.map((s) => {
        const start = acc;
        acc += s.duration || 6;
        return { start, end: acc, runner: buildShotRunner(s, env) };
      });
      return (t) => {
        let active = entries[entries.length - 1];
        for (const e of entries) {
          if (t >= e.start && t <= e.end) { active = e; break; }
        }
        for (const e of entries) e.runner.root.visible = e === active;
        if (!active) return { bloom: 0 };
        return active.runner.paint(Math.max(0, t - active.start), t);
      };
    });
  }
  return _defaultPaint(time);
}
