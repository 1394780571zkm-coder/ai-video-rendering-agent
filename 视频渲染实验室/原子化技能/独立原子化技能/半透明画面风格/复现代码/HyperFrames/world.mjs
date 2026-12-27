import * as T from "./assets/vendor/three/three.module.min.js";
import { getPalette } from "./palette.mjs";
import { viewportProfile } from "./layout.mjs";
import {
  clamp, mix, span, smoothstep, smootherstep, outCubic, outQuart, outExpo,
  inOutCubic, inOutQuart, outBack, anticipateOut, squashStretch,
  springResidual, whipTwoStage, bezierArc2D, dampedImpulse, microBreath,
  sampleCameraKeyframes,
} from "./motion.mjs";
import {
  createFrostedPipeline, createArchitecturalStage, createGiantWatermark,
  createGlassSlab,
} from "./glass.mjs";
import {
  buildCodeWindowTexture, buildCoreTileTexture, buildPillTexture,
  buildWorkflowCardTexture, buildKanbanColumnTexture, buildSpecSheetTexture,
  buildMedallionTexture, buildBrowserFrameTexture, buildPadlockTexture,
  buildKeyTexture, buildPrototypeConsoleTexture, buildDirectLinkCrestTexture,
} from "./surfaces.mjs";
import {
  createNestedEnclosure, createFlowConnector, createRecessedTrack,
  createSpotlightVeil, createAmbientMotes, paintHudOverlay,
} from "./kit.mjs";

/**
 * Shared reusable engine bootstrap for both built-in L2 modes and custom --scene-module scripts!
 */
export function createEngineContext(plan) {
  const palette = getPalette(plan.palette);
  const vp = viewportProfile(plan.width, plan.height);

  const worldCanvas = document.querySelector("canvas.world");
  const hudCanvas = document.querySelector("canvas.hud");

  const renderer = new T.WebGLRenderer({
    canvas: worldCanvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(plan.width, plan.height, false);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.NoToneMapping;

  const camera = new T.PerspectiveCamera(34, vp.aspect, 0.1, 140);
  camera.position.set(0, 0, 14 * vp.distanceScale);
  camera.lookAt(0, 0, 0);

  const bgScene = new T.Scene();
  const fgScene = new T.Scene();

  const pipeline = createFrostedPipeline(renderer, plan.width, plan.height, palette);
  const stage = createArchitecturalStage(palette, {
    gridStyle: plan.gridStyle,
    z: -2.2,
  });
  bgScene.add(stage);

  const motes = createAmbientMotes(palette, 52);
  bgScene.add(motes.points);

  function applyCamera(camState, t) {
    const ds = vp.distanceScale;
    const breathX = microBreath(t, 0.4, 0.035, 0.72);
    const breathY = microBreath(t, 1.9, 0.028, 0.65);
    camera.fov = camState.fov ?? 34;
    camera.updateProjectionMatrix();
    camera.position.set(
      camState.pos[0] + breathX,
      camState.pos[1] + breathY,
      camState.pos[2] * ds
    );
    camera.lookAt(camState.look[0], camState.look[1], camState.look[2]);
    if (camState.roll) {
      camera.rotateZ(camState.roll);
    }
    camera.updateMatrixWorld(true);
  }

  function renderFrame(t, hudItems = []) {
    motes.update(t);
    pipeline.renderFrosted(bgScene, fgScene, camera);
    paintHudOverlay(hudCanvas, hudItems, camera, plan.width, plan.height, palette);
  }

  return {
    T, plan, palette, vp, renderer, camera, bgScene, fgScene,
    pipeline, stage, motes, hudCanvas, applyCamera, renderFrame,
  };
}

/* ============================================================================
 * MODE 1: FROSTED WORKFLOW (V21 U02 — Multilayer Frosted Canvas + 3D Camera Tour)
 * ============================================================================ */
function buildFrostedWorkflowMode(ctx) {
  const { plan, palette, vp, bgScene, fgScene, pipeline } = ctx;
  const wf = plan.workflow;
  const dur = plan.duration;
  const isP = vp.isPortrait;

  // Giant recessed watermark behind the glass workflow
  const wm = createGiantWatermark(plan.watermark || "闭环推演", palette, {
    width: isP ? 11.5 : 18.0,
    height: isP ? 4.2 : 6.0,
    y: isP ? 5.6 : 0.2,
    z: -1.65,
  });
  bgScene.add(wm.mesh);

  // Node positions: landscape = 4-column horizontal architecture + sub-node under #2;
  // portrait = true 2x2 vertical staggered architectural arrangement (NO cropping!)
  const nodePos = isP
    ? [[-2.05, 3.05, 0.1], [2.05, 1.35, 0.1], [-2.05, -1.65, 0.1], [2.05, -3.35, 0.1]]
    : [[-4.85, 0.55, 0.12], [-1.62, 0.55, 0.12], [1.62, 0.55, 0.12], [4.85, 0.55, 0.12]];
  const subPos = isP ? [2.05, -0.55, 0.08] : [-1.62, -2.05, 0.08];

  const cardW = isP ? 3.25 : 2.86;
  const cardH = isP ? 1.98 : 1.80;

  // Nested expanding outer frosted glass container (cleanly wraps cards + internal feedback loop; title floats ABOVE top rim!)
  const encW = isP ? 8.1 : 13.8;
  const encH = isP ? 10.2 : 6.10;
  const encY = isP ? -0.15 : -0.15;
  const enclosure = createNestedEnclosure(pipeline.blurTex, palette, {
    width: encW,
    height: encH,
    title: wf.containerTitle,
    resolution: pipeline.resolution,
  });
  enclosure.group.position.set(0, encY, -0.45);
  fgScene.add(enclosure.group);

  // Build 4 main frosted workflow slabs + 1 adapter sub-node
  const nodes = wf.nodes.slice(0, 4).map((nd, i) => {
    const tex = buildWorkflowCardTexture(palette, nd);
    const slab = createGlassSlab(pipeline.blurTex, tex, palette, {
      width: cardW,
      height: cardH,
      thickness: 0.06,
      radius: 0.095,
      resolution: pipeline.resolution,
      renderOrder: 5,
    });
    fgScene.add(slab.group);
    return { slab, base: nodePos[i], data: nd };
  });

  const subTex = buildWorkflowCardTexture(palette, wf.subNode);
  const subSlab = createGlassSlab(pipeline.blurTex, subTex, palette, {
    width: cardW * 0.92,
    height: cardH * 0.84,
    thickness: 0.05,
    radius: 0.095,
    resolution: pipeline.resolution,
    renderOrder: 5,
  });
  fgScene.add(subSlab.group);

  // Animated 3D flow connectors
  const connectors = [];
  if (!isP) {
    connectors.push(createFlowConnector([[-3.42, 0.55, 0.04], [-3.04, 0.55, 0.04]], palette, { accent: true }));
    connectors.push(createFlowConnector([[-0.18, 0.55, 0.04], [0.20, 0.55, 0.04]], palette, { accent: true }));
    connectors.push(createFlowConnector([[3.04, 0.55, 0.04], [3.42, 0.55, 0.04]], palette, { accent: true }));
    // Bidirectional vertical link to sub-adapter under node #2
    connectors.push(createFlowConnector([[-1.62, -0.35, 0.04], [-1.62, -1.28, 0.04]], palette, { accent: false, flowSpeed: 0.5 }));
    // Overhead feedback loop from node #4 -> node #2 ("进一步核验回溯"!)
    connectors.push(createFlowConnector(
      [[4.85, 1.46, 0.06], [4.85, 2.08, 0.06], [-1.62, 2.08, 0.06], [-1.62, 1.48, 0.06]],
      palette,
      { accent: true, flowSpeed: 0.45, pulseSpeed: 0.62 }
    ));
  } else {
    connectors.push(createFlowConnector([[-0.38, 2.55, 0.04], [0.42, 1.85, 0.04]], palette, { accent: true }));
    connectors.push(createFlowConnector([[0.42, 0.95, 0.04], [-0.42, -0.95, 0.04]], palette, { accent: true }));
    connectors.push(createFlowConnector([[-0.38, -2.15, 0.04], [0.42, -2.85, 0.04]], palette, { accent: true }));
    connectors.push(createFlowConnector([[2.05, 0.34, 0.04], [2.05, -0.05, 0.04]], palette, { accent: false }));
    connectors.push(createFlowConnector(
      [[3.75, -3.35, 0.06], [4.25, -3.35, 0.06], [4.25, 1.35, 0.06], [3.75, 1.35, 0.06]],
      palette,
      { accent: true, flowSpeed: 0.48 }
    ));
  }
  connectors.forEach((c) => fgScene.add(c.group));

  // Rich cinematic 3D camera choreography (establishing 3/4 -> push-in node1 -> track node2+sub -> track node3 -> track node4 -> whip-pan feedback loop -> crane pull-back!)
  const camKfs = isP
    ? [
        { t: 0.00 * dur, pos: [2.2, 2.8, 12.8], look: [0, 0.2, 0], fov: 36, roll: -0.02 },
        { t: 0.16 * dur, pos: [0.0, 0.2, 12.2], look: [0, -0.1, 0], fov: 35, roll: 0 },
        { t: 0.28 * dur, pos: [-1.8, 3.3, 6.2], look: [-2.0, 3.0, 0.1], fov: 32 },
        { t: 0.44 * dur, pos: [2.2, 0.6, 6.6], look: [2.05, 0.5, 0.1], fov: 32 },
        { t: 0.58 * dur, pos: [-2.1, -1.5, 6.2], look: [-2.05, -1.65, 0.1], fov: 32 },
        { t: 0.72 * dur, pos: [2.1, -3.2, 6.2], look: [2.05, -3.35, 0.1], fov: 32 },
        { t: 0.84 * dur, pos: [3.2, 1.1, 7.6], look: [1.8, 0.9, 0.1], fov: 34, ease: "whip" },
        { t: 1.00 * dur, pos: [-0.8, 1.4, 12.6], look: [0, -0.1, 0], fov: 35, roll: 0.01 },
      ]
    : [
        { t: 0.00 * dur, pos: [3.4, 2.6, 17.5], look: [0, 0.0, 0], fov: 35, roll: -0.025 },
        { t: 0.17 * dur, pos: [0.0, 0.3, 16.4], look: [0, -0.2, 0], fov: 34, roll: 0 },
        { t: 0.28 * dur, pos: [-4.6, 0.85, 7.6], look: [-4.85, 0.55, 0.12], fov: 31 },
        { t: 0.42 * dur, pos: [-1.45, -0.35, 9.2], look: [-1.62, -0.55, 0.1], fov: 32 },
        { t: 0.56 * dur, pos: [1.62, 0.78, 7.6], look: [1.62, 0.55, 0.12], fov: 31 },
        { t: 0.70 * dur, pos: [4.75, 0.78, 7.6], look: [4.85, 0.55, 0.12], fov: 31 },
        { t: 0.80 * dur, pos: [1.6, 2.35, 8.8], look: [1.6, 1.65, 0.1], fov: 33, ease: "whip" },
        { t: 0.88 * dur, pos: [-1.55, 0.85, 8.4], look: [-1.62, 0.55, 0.12], fov: 32, ease: "whip" },
        { t: 1.00 * dur, pos: [-2.2, 2.1, 16.8], look: [0, -0.15, 0], fov: 34, roll: 0.015 },
      ];

  return function update(t) {
    const u = t / dur;
    ctx.applyCamera(sampleCameraKeyframes(camKfs, t), t);

    // Subtle background watermark parallax drift (already visible on first establishing frame!)
    wm.mesh.position.x = -ctx.camera.position.x * 0.12;
    wm.material.opacity = palette.watermarkAlpha * mix(0.75, 1.0, smoothstep(span(u, 0.0, 0.07)));

    // Expanding nested glass tray (opens from center vertical slit!)
    const encOpen = outExpo(span(u, 0.04, 0.15));
    enclosure.update(encOpen, 1.0, ((t * 0.32) % 3.2) - 0.8);

    // Determine which node is currently focused by camera tour
    const activeFocus = [
      smoothstep(span(u, 0.22, 0.27)) * (1 - smoothstep(span(u, 0.34, 0.38))),
      smoothstep(span(u, 0.36, 0.41)) * (1 - smoothstep(span(u, 0.49, 0.53))) +
        smoothstep(span(u, 0.84, 0.88)) * (1 - smoothstep(span(u, 0.94, 0.98))),
      smoothstep(span(u, 0.50, 0.55)) * (1 - smoothstep(span(u, 0.62, 0.66))),
      smoothstep(span(u, 0.64, 0.69)) * (1 - smoothstep(span(u, 0.75, 0.79))),
    ];

    // Update 4 hero workflow cards with 3D tilted arc entrance + follow-through settle + active Z-lift!
    nodes.forEach((n, i) => {
      const enterU = span(u, -0.02 + i * 0.020, 0.08 + i * 0.020);
      const ePos = outBack(enterU, 1.15);
      const tiltDir = i % 2 === 0 ? 1 : -1;
      const focus = clamp(activeFocus[i]);
      const breath = microBreath(t, i * 1.4, 0.032, 1.25);

      const x = n.base[0] + (1 - ePos) * tiltDir * 0.65;
      const y = n.base[1] + (1 - ePos) * -0.95 + breath;
      const z = n.base[2] + (1 - enterU) * 0.85 + focus * 0.28;
      n.slab.group.position.set(x, y, z);

      // Follow-through residual rotational wobble on settle!
      const dtSettle = t - (0.11 + i * 0.022) * dur;
      const residualRot = springResidual(dtSettle, 0.045 * tiltDir, 6.0, 14.0);
      n.slab.group.rotation.set(
        (1 - outCubic(enterU)) * 0.26,
        (1 - outCubic(enterU)) * -0.22 * tiltDir,
        (1 - outCubic(enterU)) * 0.18 * tiltDir + residualRot
      );

      const sheen = ((t * 0.48 + i * 0.55) % 2.8) - 0.6;
      n.slab.setState({
        opacity: smoothstep(enterU * 2.2),
        glow: focus * 0.92,
        sheen,
        elevation: 0.26 + focus * 0.42,
      });
    });

    // Sub-node adapter entrance & active lift with node #2
    const subEnter = span(u, 0.06, 0.15);
    const subE = outBack(subEnter, 1.1);
    const subFocus = clamp(activeFocus[1]);
    subSlab.group.position.set(
      subPos[0],
      subPos[1] - (1 - subE) * 0.85 + microBreath(t, 4.2, 0.025, 1.1),
      subPos[2] + subFocus * 0.22
    );
    subSlab.group.rotation.set((1 - outCubic(subEnter)) * 0.22, 0, (1 - outCubic(subEnter)) * -0.10);
    subSlab.setState({
      opacity: smoothstep(subEnter * 2.2),
      glow: subFocus * 0.78,
      sheen: ((t * 0.42 + 1.1) % 2.8) - 0.6,
      elevation: 0.22 + subFocus * 0.35,
    });

    // Animated connectors
    const connDraw = outCubic(span(u, 0.14, 0.22));
    const loopDraw = outCubic(span(u, 0.16, 0.24));
    const loopHighlight = smoothstep(span(u, 0.75, 0.79)) * (1 - smoothstep(span(u, 0.88, 0.93)));
    connectors.forEach((c, idx) => {
      const isLoop = idx === connectors.length - 1;
      const hi = isLoop ? loopHighlight : (idx < 3 ? activeFocus[idx] * 0.85 : subFocus * 0.85);
      c.update(isLoop ? loopDraw : connDraw, t, 1.0, hi);
    });

    // Floating crisp HUD badge for feedback loop (neatly centered ON the overhead loop, well below floating containerTitle!)
    const hudItems = [];
    if (loopDraw > 0.65) {
      hudItems.push({
        type: "badge",
        world: isP ? [4.25, -1.0, 0.18] : [1.62, 2.12, 0.18],
        text: wf.feedbackLabel,
        accent: loopHighlight > 0.25,
        opacity: smoothstep(span(loopDraw, 0.65, 1.0)),
      });
    }

    ctx.renderFrame(t, hudItems);
  };
}

/* ============================================================================
 * MODE 2: PEEL AND DECODE (V21 U01 — Core Compression -> Pill Peel -> Track Gate -> Laser Scan)
 * ============================================================================ */
function buildPeelAndDecodeMode(ctx) {
  const { plan, palette, vp, bgScene, fgScene, pipeline } = ctx;
  const P = plan.peel;
  const dur = plan.duration;

  // Dual giant background watermarks (State 1 -> State 2 flip on laser scan!)
  const wm1 = createGiantWatermark(plan.watermark || "封装", palette, { width: 17.5, height: 6.2, z: -1.6 });
  const wm2 = createGiantWatermark(plan.watermarkAlt || "解 析", palette, { width: 18.5, height: 5.8, z: -1.6, repeat: true });
  bgScene.add(wm1.mesh);
  bgScene.add(wm2.mesh);

  // Recessed vertical filter conveyor track
  const track = createRecessedTrack(palette, { width: 1.55, height: 12.0, z: -0.85 });
  bgScene.add(track.mesh);

  // 1. Dark Core Tile with emerald peel corner
  const coreTex = buildCoreTileTexture(palette, {
    dark: true,
    peelCorner: true,
    codeTag: P.coreCode,
    title: P.coreTitle,
  });
  const coreSlab = createGlassSlab(pipeline.blurTex, coreTex, palette, {
    width: 2.85,
    height: 2.85,
    thickness: 0.085,
    radius: 0.14,
    solidMode: 0.86,
    tint: palette.obsidian,
    sideColor: palette.obsidianGlass,
    resolution: pipeline.resolution,
    renderOrder: 5,
  });
  fgScene.add(coreSlab.group);

  // 2. Three Frosted Translucent Peeled Pills
  const pills = P.peeledPills.slice(0, 3).map((pl, idx) => {
    const tex = buildPillTexture(palette, { text: pl.text, icon: pl.icon, fontSize: 52 });
    const slab = createGlassSlab(pipeline.blurTex, tex, palette, {
      width: 2.05,
      height: 0.86,
      thickness: 0.045,
      radius: 0.42,
      resolution: pipeline.resolution,
      renderOrder: 6 + idx,
    });
    fgScene.add(slab.group);
    return slab;
  });

  // 3. Raised Translucent Acrylic Shell Tile ("壳")
  const shellTex = buildCoreTileTexture(palette, {
    dark: false,
    title: P.shellTitle,
    badge: P.shellBadge,
  });
  const shellSlab = createGlassSlab(pipeline.blurTex, shellTex, palette, {
    width: 2.65,
    height: 2.65,
    thickness: 0.09,
    radius: 0.14,
    resolution: pipeline.resolution,
    renderOrder: 6,
  });
  fgScene.add(shellSlab.group);

  // 4. Central Recessed Filter Gate Tile ("解析网关")
  const gateTex = buildCoreTileTexture(palette, {
    dark: false,
    codeTag: "FILTER GATE",
    title: P.gateTitle,
  });
  const gateSlab = createGlassSlab(pipeline.blurTex, gateTex, palette, {
    width: 2.35,
    height: 2.35,
    thickness: 0.075,
    radius: 0.13,
    resolution: pipeline.resolution,
    renderOrder: 7,
  });
  fgScene.add(gateSlab.group);

  // 5. Dual-Texture Laser Scan Decode Frosted Window (Single shader -> ZERO Z-fighting!)
  const rawTex = buildCodeWindowTexture(palette, {
    tag: P.windowTag,
    statusText: "ENCRYPTED / RAW",
    lines: P.rawLines,
    scrambled: true,
    darkWindow: palette.isDark,
  });
  const cleanTex = buildCodeWindowTexture(palette, {
    tag: P.windowTag,
    statusText: "DECODED / VERIFIED",
    lines: P.cleanLines,
    scrambled: false,
    darkWindow: palette.isDark,
  });
  const decodeSlab = createGlassSlab(pipeline.blurTex, rawTex, palette, {
    altTex: cleanTex,
    width: vp.isPortrait ? 5.8 : 7.8,
    height: vp.isPortrait ? 3.7 : 4.6,
    thickness: 0.07,
    radius: 0.065,
    resolution: pipeline.resolution,
    renderOrder: 8,
  });
  fgScene.add(decodeSlab.group);

  // Cinematic 3D camera choreography with oblique establishing angle -> close peel -> vertical track chase -> laser scan macro -> pull-back
  const camKfs = [
    { t: 0.00 * dur, pos: [2.8, 1.9, 11.4], look: [0, 0, 0], fov: 35, roll: -0.02 },
    { t: 0.22 * dur, pos: [0.6, 0.5, 9.6], look: [0.2, 0.2, 0], fov: 33 },
    { t: 0.44 * dur, pos: [-1.8, 0.9, 10.6], look: [0, 0, 0], fov: 34 },
    { t: 0.60 * dur, pos: [0.0, -0.4, 10.2], look: [0, 0, 0], fov: 34, ease: "whip" },
    { t: 0.78 * dur, pos: [1.5, 0.7, 9.4], look: [0, 0, 0], fov: 32 },
    { t: 1.00 * dur, pos: [-1.4, 1.1, 11.2], look: [0, 0, 0], fov: 34, roll: 0.015 },
  ];

  return function update(t) {
    const u = t / dur;
    ctx.applyCamera(sampleCameraKeyframes(camKfs, t), t);

    // Watermark state transition synced to laser scanline (visible immediately at t=0!)
    const scanU = smoothstep(span(u, 0.72, 0.90));
    wm1.material.opacity = palette.watermarkAlpha * mix(0.72, 1.0, smoothstep(span(u, 0.0, 0.09))) * (1 - scanU);
    wm2.material.opacity = palette.watermarkAlpha * scanU;
    wm1.mesh.position.x = -ctx.camera.position.x * 0.15;
    wm2.mesh.position.x = -ctx.camera.position.x * 0.15;

    // Phase A (0.00–0.34): Core tile elastic pop-in -> squash/stretch settle -> 3 frosted pills peel off on curved arcs!
    const coreIn = outBack(span(u, -0.02, 0.10), 1.35);
    const coreOut = 1 - smoothstep(span(u, 0.30, 0.37));
    const corePulse = Math.sin(span(u, 0.06, 0.16) * Math.PI) * 0.8;
    const sqCore = squashStretch(corePulse, 0.08);
    coreSlab.group.position.set(0, microBreath(t, 0.2, 0.04, 1.4), 0.15);
    coreSlab.group.scale.set(coreIn * sqCore.sx * (0.85 + 0.15 * coreOut), coreIn * sqCore.sy * (0.85 + 0.15 * coreOut), 1);
    coreSlab.group.rotation.set(0, (1 - coreIn) * -0.45, Math.sin(t * 0.8) * 0.015);
    coreSlab.setState({ opacity: coreOut * smoothstep(coreIn * 2.5), elevation: 0.45, sheen: ((t * 0.5) % 2.6) - 0.6 });

    // Peeled translucent pills floating along curved Bezier arcs!
    const pillTargets = [
      [[0.9, 0.8], [1.9, 1.8], [2.4, 2.7]],
      [[1.0, 0.4], [2.4, 1.0], [3.3, 1.7]],
      [[0.6, 1.0], [1.1, 2.3], [1.5, 3.4]],
    ];
    pills.forEach((pl, i) => {
      const pu = span(u, 0.12 + i * 0.045, 0.31 + i * 0.035);
      const [px, py] = bezierArc2D(pillTargets[i][0], pillTargets[i][1], pillTargets[i][2], outCubic(pu));
      const op = smoothstep(span(pu, 0, 0.18)) * (1 - smoothstep(span(pu, 0.72, 1.0)));
      pl.group.position.set(px, py, 0.45 + i * 0.12);
      pl.group.rotation.set(0, 0, mix(-0.14, 0.12 * (i - 1), pu));
      const sc = mix(0.62, 1.0, outBack(span(pu, 0, 0.35), 1.2));
      pl.group.scale.set(sc, sc, 1);
      pl.setState({ opacity: op, elevation: 0.55 + pu * 0.45, sheen: pu * 1.8 - 0.3 });
    });

    // Phase B (0.34–0.62): Translucent Acrylic Shell ("壳") materializes -> vertical recessed track opens -> anticipation lift -> plunges down into Filter Gate!
    const shellIn = outBack(span(u, 0.34, 0.43), 1.3);
    const trackOp = smoothstep(span(u, 0.42, 0.49)) * (1 - smoothstep(span(u, 0.63, 0.70)));
    track.material.opacity = trackOp;

    const dropRaw = span(u, 0.49, 0.60);
    // Anticipation windup upward (+0.9) before plunging cleanly down into central gate!
    const shellY = dropRaw <= 0
      ? microBreath(t, 1.1, 0.04, 1.5)
      : mix(0, -4.8, anticipateOut(dropRaw, 0.24, 0.28));
    const shellFade = 1 - smoothstep(span(u, 0.57, 0.61));
    shellSlab.group.position.set(0, shellY, 0.22);
    shellSlab.group.scale.set(shellIn, shellIn, 1);
    shellSlab.group.rotation.set((1 - shellIn) * 0.28, 0, 0);
    shellSlab.setState({
      opacity: smoothstep(span(u, 0.34, 0.40)) * shellFade,
      elevation: 0.48,
      glow: smoothstep(span(u, 0.44, 0.50)) * 0.55,
      sheen: ((t * 0.6) % 2.4) - 0.5,
    });

    // Filter Gate tile appears on track, absorbs shell with squash impact, then expands into full Decode Window!
    const gateIn = outBack(span(u, 0.55, 0.61), 1.25);
    const gateMorphOut = 1 - smoothstep(span(u, 0.63, 0.68));
    const hitShock = dampedImpulse(t, 0.59 * dur, 0.14, 10, 26);
    const sqGate = squashStretch(hitShock, 1.0);
    gateSlab.group.position.set(0, 0, 0.26);
    gateSlab.group.scale.set(gateIn * sqGate.sx, gateIn * sqGate.sy, 1);
    gateSlab.setState({
      opacity: smoothstep(span(u, 0.54, 0.58)) * gateMorphOut,
      elevation: 0.38,
      glow: Math.abs(hitShock) * 4.5,
      sheen: ((t * 0.8) % 2.4) - 0.5,
    });

    // Phase C (0.63–1.00): Decode Window horizontally unfolds from gate -> Luminous Mint Laser Scanline sweeps bottom->top stripping noise into clean structure!
    const winExpand = outExpo(span(u, 0.63, 0.71));
    const winOp = smoothstep(span(u, 0.63, 0.67));
    const scanActive = smoothstep(span(u, 0.71, 0.73)) * (1 - smoothstep(span(u, 0.91, 0.95)));
    const scanPos = mix(-0.08, 1.08, inOutCubic(span(u, 0.72, 0.90)));
    const finalCleanLock = u >= 0.90 ? 1.0 : 0.0;

    decodeSlab.group.position.set(0, microBreath(t, 2.5, 0.03, 1.15), 0.28);
    decodeSlab.group.scale.set(mix(0.32, 1.0, winExpand), mix(0.55, 1.0, outBack(span(u, 0.63, 0.71), 0.85)), 1);
    decodeSlab.group.rotation.set(0, Math.sin(t * 0.45) * 0.025, 0);
    decodeSlab.setState({
      opacity: winOp,
      elevation: 0.42,
      glow: scanActive * 0.65,
      sheen: ((t * 0.38) % 3.0) - 0.8,
      scanActive: Math.max(scanActive, finalCleanLock),
      scanPos: finalCleanLock > 0.5 ? 1.25 : scanPos,
    });

    ctx.renderFrame(t, []);
  };
}

/* ============================================================================
 * MODE 3: KANBAN AND SHEETS (V21 U03 + V24 U07 — 3-Col Kanban -> Rising Title -> 3D Fanned Docs -> Dark Terminal)
 * ============================================================================ */
function buildKanbanAndSheetsMode(ctx) {
  const { plan, palette, vp, bgScene, fgScene, pipeline } = ctx;
  const K = plan.kanban;
  const dur = plan.duration;
  const isP = vp.isPortrait;

  // Giant background headline rising from behind frosted Kanban columns (portrait width strictly constrained inside safe margins!)
  const headlineWm = createGiantWatermark(K.headline, palette, {
    width: isP ? 7.35 : 15.6,
    height: isP ? 2.05 : 4.0,
    y: isP ? 4.55 : 2.25,
    z: -1.45,
    color: palette.isDark ? "#28363E" : "#3E464C",
    opacity: 0.88,
  });
  bgScene.add(headlineWm.mesh);

  // 3 Frosted Kanban Columns
  const colW = isP ? 3.1 : 3.25;
  const colH = isP ? 4.1 : 4.35;
  const colXs = isP ? [-1.8, 1.8, 0.0] : [-3.75, 0.0, 3.75];
  const colYs = isP ? [1.75, 1.75, -2.55] : [-0.35, -0.35, -0.35];

  const kanbanCols = K.columns.slice(0, 3).map((col, idx) => {
    const tex = buildKanbanColumnTexture(palette, col);
    const slab = createGlassSlab(pipeline.blurTex, tex, palette, {
      width: colW,
      height: colH,
      thickness: 0.065,
      radius: 0.075,
      resolution: pipeline.resolution,
      renderOrder: 4 + idx,
    });
    fgScene.add(slab.group);
    return { slab, bx: colXs[idx], by: colYs[idx] };
  });

  // 5 High-Density 3D Fanned Specification Document Pages flying in to overwhelm the Kanban!
  const sheetSpecs = [
    { x: -2.4, y: -0.35, rz: 0.14, z: 0.55 },
    { x: 2.35, y: -0.20, rz: -0.13, z: 0.72 },
    { x: -1.15, y: -0.45, rz: 0.07, z: 0.90 },
    { x: 1.20, y: -0.30, rz: -0.06, z: 1.08 },
    { x: 0.0, y: -0.15, rz: 0.015, z: 1.26 },
  ];
  const sheets = K.sheets.slice(0, 5).map((sh, i) => {
    const tex = buildSpecSheetTexture(palette, sh);
    const slab = createGlassSlab(pipeline.blurTex, tex, palette, {
      width: isP ? 3.8 : 4.2,
      height: isP ? 4.8 : 5.3,
      thickness: 0.032,
      radius: 0.04,
      tintAlpha: 0.84,
      resolution: pipeline.resolution,
      renderOrder: 10 + i,
    });
    fgScene.add(slab.group);
    return { slab, spec: sheetSpecs[i] };
  });

  // High-contrast Floating Dark Frosted Terminal Window (V24 U07 finale!)
  const termTex = buildCodeWindowTexture(palette, {
    tag: K.terminalTag,
    statusText: "SYSTEM CONVERGENCE · DIFF STREAM",
    lines: K.terminalLines,
    darkWindow: true,
  });
  const termSlab = createGlassSlab(pipeline.blurTex, termTex, palette, {
    width: isP ? 5.8 : 7.8,
    height: isP ? 3.6 : 4.65,
    thickness: 0.085,
    radius: 0.065,
    solidMode: 0.88,
    tint: palette.obsidianGlass,
    sideColor: palette.obsidian,
    shadowOpacity: 0.30,
    resolution: pipeline.resolution,
    renderOrder: 18,
  });
  fgScene.add(termSlab.group);

  const camKfs = isP
    ? [
        { t: 0.00 * dur, pos: [2.4, 2.2, 13.5], look: [0, 0, 0], fov: 35, roll: -0.02 },
        { t: 0.32 * dur, pos: [0.0, 0.4, 12.6], look: [0, 0.1, 0], fov: 34 },
        { t: 0.65 * dur, pos: [-1.4, 0.2, 11.4], look: [0, -0.2, 0.8], fov: 33 },
        { t: 0.80 * dur, pos: [1.6, 0.8, 10.4], look: [0, 0, 1.5], fov: 32, ease: "whip" },
        { t: 1.00 * dur, pos: [0.0, 0.2, 9.2], look: [0, 0, 1.5], fov: 31 },
      ]
    : [
        { t: 0.00 * dur, pos: [3.2, 1.8, 14.5], look: [0, 0, 0], fov: 35, roll: -0.022 },
        { t: 0.30 * dur, pos: [0.0, 0.45, 13.2], look: [0, 0.15, 0], fov: 34 },
        { t: 0.62 * dur, pos: [-2.2, 0.65, 12.2], look: [0, -0.1, 0.9], fov: 33 },
        { t: 0.78 * dur, pos: [1.8, 0.8, 11.2], look: [0, 0, 1.6], fov: 32, ease: "whip" },
        { t: 1.00 * dur, pos: [-0.4, 0.35, 9.6], look: [0, 0, 1.6], fov: 31, roll: 0.012 },
      ];

  return function update(t) {
    const u = t / dur;
    ctx.applyCamera(sampleCameraKeyframes(camKfs, t), t);

    // Phase A (0.00–0.40): 3 Kanban columns spring up + Giant title rises smoothly from behind the frosted glass!
    const termIn = span(u, 0.73, 0.84);
    const bgRecede = 1 - smoothstep(termIn) * 0.75;

    const titleRise = outQuart(span(u, 0.14, 0.32));
    const targetWmY = isP ? 4.4 : 2.35;
    headlineWm.mesh.position.set(-ctx.camera.position.x * 0.10, mix(targetWmY - 2.6, targetWmY, titleRise), -1.45);
    headlineWm.material.opacity = 0.85 * titleRise * (1 - smoothstep(span(u, 0.68, 0.78)));

    kanbanCols.forEach((kc, i) => {
      const cu = span(u, -0.02 + i * 0.040, 0.12 + i * 0.040);
      const ce = outBack(cu, 1.15);
      const breath = microBreath(t, i * 1.5, 0.03, 1.2);
      kc.slab.group.position.set(kc.bx, kc.by - (1 - ce) * 2.1 + breath, 0.05);
      kc.slab.group.rotation.set((1 - outCubic(cu)) * 0.25, (1 - outCubic(cu)) * (i - 1) * -0.18, 0);
      kc.slab.setState({
        opacity: smoothstep(cu * 2.4) * bgRecede,
        elevation: 0.32,
        sheen: ((t * 0.45 + i * 0.6) % 2.8) - 0.6,
      });
    });

    // Phase B (0.38–0.74): 5 High-Density Spec Sheets cascade in from below at alternating 3D angles!
    sheets.forEach((sh, i) => {
      const su = span(u, 0.38 + i * 0.052, 0.50 + i * 0.052);
      const se = outBack(su, 1.05);
      const sp = sh.spec;
      const sideFrom = i % 2 === 0 ? -1.4 : 1.4;
      const pushOut = smoothstep(termIn);
      sh.slab.group.position.set(
        mix(sp.x + sideFrom, sp.x, se) + pushOut * sideFrom * 2.2,
        mix(-7.2, sp.y, se) - pushOut * 1.6 + microBreath(t, i * 1.1, 0.022, 1.05),
        sp.z - pushOut * 0.4
      );
      sh.slab.group.rotation.set(
        (1 - outCubic(su)) * 0.35,
        (1 - outCubic(su)) * sideFrom * 0.14,
        mix(sp.rz * 2.2, sp.rz, outCubic(su))
      );
      sh.slab.setState({
        opacity: smoothstep(su * 2.5) * (1 - pushOut * 0.85),
        elevation: 0.38 + i * 0.08,
        sheen: ((t * 0.35 + i * 0.4) % 3.0) - 0.6,
      });
    });

    // Phase C (0.73–1.00): High-contrast Dark Frosted Terminal Window glides forward over light paper!
    const te = outBack(termIn, 1.08);
    termSlab.group.position.set(0, mix(-2.8, 0.0, te) + microBreath(t, 3.3, 0.025, 1.0), 1.65);
    termSlab.group.rotation.set((1 - outCubic(termIn)) * 0.24, Math.sin(t * 0.5) * 0.025, 0);
    termSlab.setState({
      opacity: smoothstep(termIn * 2.2),
      elevation: 0.62,
      glow: smoothstep(span(u, 0.82, 0.90)) * 0.35,
      sheen: ((t * 0.36) % 3.0) - 0.7,
    });

    ctx.renderFrame(t, []);
  };
}

/* ============================================================================
 * MODE 4: CAPSULE AND GATE (V24 U04 + U05 — Browser Capsule + Medallion Push -> Padlock -> Diamond Graph)
 * ============================================================================ */
function buildCapsuleAndGateMode(ctx) {
  const { plan, palette, vp, bgScene, fgScene, pipeline } = ctx;
  const C = plan.capsule;
  const dur = plan.duration;
  const isP = vp.isPortrait;

  const wm = createGiantWatermark(plan.watermark || "开放验证", palette, {
    width: isP ? 11.2 : 17.5,
    height: isP ? 4.0 : 5.8,
    z: -1.65,
  });
  bgScene.add(wm.mesh);

  // 1. Frosted Browser Capsule that expands vertically into a full translucent viewport!
  const browserTex = buildBrowserFrameTexture(palette, { url: C.url, footerNote: C.footerNote });
  const browserSlab = createGlassSlab(pipeline.blurTex, browserTex, palette, {
    width: isP ? 6.0 : 8.6,
    height: isP ? 4.2 : 4.55,
    thickness: 0.065,
    radius: 0.08,
    resolution: pipeline.resolution,
    renderOrder: 3,
  });
  fgScene.add(browserSlab.group);

  // 2. Five Circular Medallion Icons (elastic push-out expansion!)
  const medallions = C.medallions.slice(0, 5).map((m, i) => {
    const tex = buildMedallionTexture(palette, {
      icon: m.icon,
      label: m.label,
      dark: i % 2 === 0,
      active: i === 2,
    });
    const mat = new T.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false });
    const mesh = new T.Mesh(new T.PlaneGeometry(1.52, 1.52), mat);
    mesh.renderOrder = 6 + i;
    fgScene.add(mesh);
    return { mesh, mat, data: m };
  });

  // 3. Multi-Keyhole Physical Padlock + 2 Animated Metallic Keys (V24 U05!)
  const lockGroup = new T.Group();
  const lockTex = buildPadlockTexture(palette, { title: C.lockTitle, keyLabels: C.keyLabels, unlockedCount: 2 });
  const lockMat = new T.MeshBasicMaterial({ map: lockTex, transparent: true, opacity: 0, depthWrite: false });
  const lockMesh = new T.Mesh(new T.PlaneGeometry(3.7, 4.35), lockMat);
  lockMesh.renderOrder = 8;
  lockGroup.add(lockMesh);

  const keyTex = buildKeyTexture(palette);
  const keys = [0, 1].map((ki) => {
    const km = new T.MeshBasicMaterial({ map: keyTex, transparent: true, opacity: 0, depthWrite: false });
    const mesh = new T.Mesh(new T.PlaneGeometry(1.68, 0.72), km);
    mesh.renderOrder = 9 + ki;
    lockGroup.add(mesh);
    return { mesh, mat: km };
  });
  fgScene.add(lockGroup);

  // 4. Diamond Branching Conditional Decision Network (1 -> 4 -> 1)
  const netGroup = new T.Group();
  const topTex = buildPillTexture(palette, { text: C.diamondTop, dark: true, fontSize: 44 });
  const topNode = createGlassSlab(pipeline.blurTex, topTex, palette, {
    width: 2.8, height: 0.96, thickness: 0.05, radius: 0.25, solidMode: 0.85, tint: palette.obsidian,
    resolution: pipeline.resolution, renderOrder: 6,
  });
  topNode.group.position.set(0, 2.25, 0.1);
  netGroup.add(topNode.group);

  const botTex = buildPillTexture(palette, { text: C.diamondBottom, topAccentBar: true, fontSize: 44 });
  const botNode = createGlassSlab(pipeline.blurTex, botTex, palette, {
    width: 3.1, height: 1.05, thickness: 0.055, radius: 0.24, resolution: pipeline.resolution, renderOrder: 6,
  });
  botNode.group.position.set(0, -2.25, 0.1);
  netGroup.add(botNode.group);

  const midXs = isP ? [-2.25, -0.75, 0.75, 2.25] : [-3.75, -1.25, 1.25, 3.75];
  const midNodes = C.diamondMid.slice(0, 4).map((label, i) => {
    const tex = buildPillTexture(palette, { text: label, fontSize: 42 });
    const slab = createGlassSlab(pipeline.blurTex, tex, palette, {
      width: isP ? 1.42 : 2.15, height: 0.88, thickness: 0.045, radius: 0.20,
      resolution: pipeline.resolution, renderOrder: 6,
    });
    slab.group.position.set(midXs[i], 0, 0.12);
    netGroup.add(slab.group);
    return slab;
  });

  const diamondBeams = [];
  midXs.forEach((mx, i) => {
    const bTop = createFlowConnector([[0, 1.72, 0.02], [mx, 0.48, 0.02]], palette, {
      accent: true, dashed: false, radius: 0.02, arrow: false, pulsePhase: i * 0.18,
    });
    const bBot = createFlowConnector([[mx, -0.48, 0.02], [0, -1.70, 0.02]], palette, {
      accent: true, dashed: false, radius: 0.02, arrow: true, pulsePhase: i * 0.18 + 0.35,
    });
    netGroup.add(bTop.group);
    netGroup.add(bBot.group);
    diamondBeams.push(bTop, bBot);
  });
  fgScene.add(netGroup);

  const camKfs = [
    { t: 0.00 * dur, pos: [2.4, 1.6, 12.6], look: [0, 0, 0], fov: 34, roll: -0.018 },
    { t: 0.36 * dur, pos: [0.0, 0.2, 11.4], look: [0, 0, 0], fov: 33 },
    { t: 0.56 * dur, pos: [-2.1, 0.6, 10.6], look: [0, 0, 0], fov: 33, ease: "whip" },
    { t: 0.78 * dur, pos: [1.8, 0.9, 11.8], look: [0, 0, 0], fov: 34, ease: "whip" },
    { t: 1.00 * dur, pos: [0.0, 0.4, 12.4], look: [0, 0, 0], fov: 34, roll: 0.01 },
  ];

  return function update(t) {
    const u = t / dur;
    ctx.applyCamera(sampleCameraKeyframes(camKfs, t), t);
    wm.mesh.position.x = -ctx.camera.position.x * 0.14;

    const hudItems = [];

    // Phase A (0.00–0.44): Browser Capsule -> Elastic Medallion Spring Push -> Viewport Expand + Accent Badges!
    const capFadeOut = 1 - smoothstep(span(u, 0.40, 0.46));
    const capIn = outBack(span(u, -0.02, 0.07), 1.1);
    const vpExpand = outExpo(span(u, 0.28, 0.38));
    browserSlab.group.position.set(0, mix(0.35, 0.0, vpExpand) + microBreath(t, 0.4, 0.025, 1.1), -0.05);
    // Morph cleanly from sleek horizontal capsule bar (scaleY = 0.28) into full frosted viewport (scaleY = 1.0)!
    browserSlab.group.scale.set(capIn, capIn * mix(0.28, 1.0, vpExpand), 1);
    browserSlab.setState({ opacity: smoothstep(u * 18) * capFadeOut, elevation: 0.38, sheen: ((t * 0.42) % 2.8) - 0.6 });

    const spreadFactor = mix(0.85, isP ? 1.15 : 1.56, outCubic(span(u, 0.25, 0.36)));
    let visibleCount = 0;
    medallions.forEach((_, i) => {
      if (u >= 0.05 + i * 0.042) visibleCount = i + 1;
    });
    medallions.forEach((m, i) => {
      const mu = span(u, 0.05 + i * 0.042, 0.11 + i * 0.042);
      const pop = outBack(mu, 1.65);
      const centerIdx = (visibleCount - 1) * 0.5;
      const targetX = (i - centerIdx) * spreadFactor;
      const mY = mix(0.35, 0.08, vpExpand) + microBreath(t, i * 1.3, 0.03, 1.35);
      m.mesh.position.set(targetX, mY, 0.24 + i * 0.02);
      m.mesh.scale.set(pop, pop, 1);
      m.mat.opacity = smoothstep(mu * 3) * capFadeOut;

      const badgeU = span(u, 0.30 + i * 0.018, 0.35 + i * 0.018);
      if (badgeU > 0.02 && capFadeOut > 0.05) {
        hudItems.push({
          type: "badge",
          world: [targetX + 0.42, mY - 0.58, 0.35],
          text: m.data.badge || "OPEN",
          accent: true,
          fontSize: 17,
          opacity: smoothstep(badgeU) * capFadeOut,
        });
      }
    });

    // Phase B (0.44–0.72): Physical Multi-Keyhole Padlock + Animated Key Insert & Rotate!
    const lockIn = outBack(span(u, 0.44, 0.51), 1.2);
    const lockOut = 1 - smoothstep(span(u, 0.68, 0.74));
    const lockOp = smoothstep(span(u, 0.44, 0.48)) * lockOut;
    const hit1 = dampedImpulse(t, 0.57 * dur, 0.06, 9, 24);
    const hit2 = dampedImpulse(t, 0.63 * dur, 0.06, 9, 24);
    lockGroup.visible = lockOp > 0.005;
    lockGroup.position.set(0, microBreath(t, 2.0, 0.03, 1.2) + hit1 + hit2, 0.25);
    lockGroup.scale.set(lockIn, lockIn, 1);
    lockGroup.rotation.set(0, Math.sin(t * 0.6) * 0.04, (hit1 + hit2) * 0.6);
    lockMat.opacity = lockOp;

    keys.forEach((k, ki) => {
      const ku = span(u, 0.52 + ki * 0.06, 0.60 + ki * 0.06);
      const ke = anticipateOut(ku, 0.14, 0.20);
      const targetX = ki === 0 ? -1.15 : -0.38;
      k.mesh.position.set(mix(-3.8, targetX, ke), -0.35 - ki * 0.04, 0.22 + ki * 0.06);
      k.mesh.rotation.z = smoothstep(span(ku, 0.65, 1.0)) * 0.35;
      k.mat.opacity = smoothstep(ku * 3) * lockOut;
    });

    // Phase C (0.72–1.00): 1 -> 4 -> 1 Diamond Decision Network with Luminous Converging Pulses!
    const netIn = span(u, 0.72, 0.80);
    const netOp = smoothstep(netIn);
    netGroup.visible = netOp > 0.005;
    topNode.group.scale.setScalar(outBack(span(u, 0.72, 0.79), 1.2));
    topNode.setState({ opacity: netOp, elevation: 0.4, glow: 0.45 });

    midNodes.forEach((mn, i) => {
      const mu = span(u, 0.76 + i * 0.022, 0.83 + i * 0.022);
      const sc = outBack(mu, 1.25);
      mn.group.scale.set(sc, sc, 1);
      mn.group.position.y = microBreath(t, i * 1.1, 0.03, 1.3);
      mn.setState({
        opacity: smoothstep(mu * 2.5),
        elevation: 0.36,
        glow: smoothstep(span(u, 0.85, 0.91)) * 0.72,
        sheen: ((t * 0.5 + i * 0.4) % 2.6) - 0.5,
      });
    });

    const botU = span(u, 0.85, 0.92);
    const botSc = outBack(botU, 1.35);
    botNode.group.scale.set(botSc, botSc, 1);
    botNode.setState({ opacity: smoothstep(botU * 2.5), elevation: 0.45, glow: smoothstep(span(u, 0.89, 0.95)) * 0.95 });

    const beamTopDraw = outCubic(span(u, 0.75, 0.82));
    const beamBotDraw = outCubic(span(u, 0.82, 0.89));
    diamondBeams.forEach((b, idx) => {
      const isTop = idx % 2 === 0;
      b.update(isTop ? beamTopDraw : beamBotDraw, t, netOp, smoothstep(span(u, 0.88, 0.95)));
    });

    ctx.renderFrame(t, hudItems);
  };
}

/* ============================================================================
 * MODE 5: SPOTLIGHT AND BYPASS (V26 U08 + U09 + U10 — Prototype Spotlight -> Cursor Tooltips -> 3-Node Direct Bypass)
 * ============================================================================ */
function buildSpotlightAndBypassMode(ctx) {
  const { plan, palette, vp, bgScene, fgScene, pipeline } = ctx;
  const S = plan.spotlight;
  const dur = plan.duration;
  const isP = vp.isPortrait;

  const wm = createGiantWatermark(plan.watermark || "极简直连", palette, {
    width: isP ? 11.2 : 18.0,
    height: isP ? 4.2 : 6.0,
    z: -1.65,
  });
  bgScene.add(wm.mesh);

  // 1. Wide Frosted Interactive Prototype Console
  const cW = isP ? 6.0 : 8.4;
  const cH = isP ? 3.45 : 4.7;
  const consoleTex = buildPrototypeConsoleTexture(palette, {
    title: S.consoleTitle,
    badge: S.consoleBadge,
    placeholder: S.placeholder,
    subItems: S.subItems,
    actionText: S.actionText,
    secondaryAction: S.secondaryAction,
  });
  const consoleSlab = createGlassSlab(pipeline.blurTex, consoleTex, palette, {
    width: cW,
    height: cH,
    thickness: 0.068,
    radius: 0.075,
    resolution: pipeline.resolution,
    renderOrder: 4,
  });
  fgScene.add(consoleSlab.group);

  // 2. Charcoal Spotlight Dimming Veil mounted just in front of Console (V26 U08/U10!)
  const veil = createSpotlightVeil(palette, { width: cW * 0.99, height: cH * 0.99 });
  veil.mesh.position.z = 0.04;
  consoleSlab.group.add(veil.mesh);

  // 3. Three-Node Frosted De-Intermediation Bridge (V26 U09: A -- Middle -- B -> Middle Peels -> A [Crest] B!)
  const bridgeGroup = new T.Group();
  const bCardW = isP ? 2.0 : 2.45;
  const bCardH = isP ? 1.55 : 1.75;
  const bSpread = isP ? 2.15 : 3.45;
  const bridgeCards = S.bridgeNodes.slice(0, 3).map((bn, i) => {
    const tex = buildWorkflowCardTexture(palette, {
      index: `0${i + 1}`,
      tag: bn.tag,
      icon: bn.icon,
      title: bn.title,
      subtitle: i === 1 ? "冗余中转环节" : "核心直连节点",
    });
    const slab = createGlassSlab(pipeline.blurTex, tex, palette, {
      width: bCardW,
      height: bCardH,
      thickness: 0.06,
      radius: 0.11,
      resolution: pipeline.resolution,
      renderOrder: 6 + i,
    });
    bridgeGroup.add(slab.group);
    return slab;
  });

  const bridgeBeam = createFlowConnector([[-bSpread, 0, 0.0], [bSpread, 0, 0.0]], palette, {
    accent: true, dashed: false, radius: 0.028, arrow: false,
  });
  bridgeGroup.add(bridgeBeam.group);

  const crestTex = buildDirectLinkCrestTexture(palette);
  const crestMat = new T.MeshBasicMaterial({ map: crestTex, transparent: true, opacity: 0, depthWrite: false });
  const crestMesh = new T.Mesh(new T.PlaneGeometry(1.45, 1.45), crestMat);
  crestMesh.position.set(0, 0, 0.25);
  crestMesh.renderOrder = 10;
  bridgeGroup.add(crestMesh);
  fgScene.add(bridgeGroup);

  const camKfs = [
    { t: 0.00 * dur, pos: [2.2, 1.6, 12.2], look: [0, 0, 0], fov: 34, roll: -0.018 },
    { t: 0.24 * dur, pos: [0.0, 0.2, 10.6], look: [0, 0, 0], fov: 33 },
    { t: 0.44 * dur, pos: [-0.8, -0.4, 9.2], look: [0.2, -0.5, 0], fov: 32 },
    { t: 0.62 * dur, pos: [1.6, 1.0, 11.6], look: [0, 0, 0], fov: 34, ease: "whip" },
    { t: 0.85 * dur, pos: [0.0, 0.3, 10.0], look: [0, 0, 0], fov: 33 },
    { t: 1.00 * dur, pos: [-1.2, 0.8, 10.8], look: [0, 0, 0], fov: 33, roll: 0.012 },
  ];

  // UV spots on console corresponding to interactive regions
  const spotUVs = [
    [0.10, 0.22, 0.075],
    [0.36, 0.48, 0.085],
    [0.64, 0.48, 0.085],
    [0.70, 0.22, 0.085],
    [0.88, 0.22, 0.085],
  ];

  return function update(t) {
    const u = t / dur;
    ctx.applyCamera(sampleCameraKeyframes(camKfs, t), t);
    wm.mesh.position.x = -ctx.camera.position.x * 0.14;
    const hudItems = [];

    // Phase A (0.00–0.58): Translucent Console -> Charcoal Spotlight Veil + Pins 1..5 -> Bezier Cursor Hovering & Popping Obsidian Tooltips!
    const conIn = outBack(span(u, -0.02, 0.08), 1.15);
    const conOut = 1 - smoothstep(span(u, 0.54, 0.61));
    consoleSlab.group.position.set(0, microBreath(t, 0.6, 0.028, 1.1) - (1 - conOut) * 1.4, 0.12);
    consoleSlab.group.scale.set(conIn, conIn, 1);
    consoleSlab.group.rotation.set((1 - outCubic(span(u, 0.0, 0.10))) * 0.22, 0, 0);
    consoleSlab.setState({
      opacity: smoothstep(u * 16) * conOut,
      elevation: 0.42,
      sheen: ((t * 0.44) % 2.8) - 0.6,
    });

    // Spotlight dimming veil (0.12–0.32) with sequential numbered pins 1..5
    const veilOp = smoothstep(span(u, 0.12, 0.17)) * (1 - smoothstep(span(u, 0.29, 0.34))) * palette.veilAlpha * conOut;
    veil.material.uniforms.uOpacity.value = veilOp;
    veil.material.uniforms.uTime.value = t;
    spotUVs.forEach((sp, i) => {
      const spOn = smoothstep(span(u, 0.14 + i * 0.025, 0.18 + i * 0.025)) * (1 - smoothstep(span(u, 0.29, 0.34)));
      veil.spotData[i].set(sp[0], sp[1], sp[2], spOn);
      if (spOn > 0.04 && conOut > 0.1) {
        const wx = (sp[0] - 0.5) * cW;
        const wy = (sp[1] - 0.5) * cH + 0.48;
        hudItems.push({
          type: "pin",
          world: [wx, wy, 0.25],
          text: String(i + 1),
          scale: outBack(spOn, 1.3),
          opacity: spOn * conOut,
        });
      }
    });

    // Interactive Bezier Cursor + Obsidian Tooltip Callouts (0.33–0.55)
    if (u >= 0.32 && u <= 0.57 && conOut > 0.05) {
      const tips = S.tooltips.slice(0, 3);
      const pts = [
        [-cW * 0.36, -cH * 0.18],
        [(tips[0].uv[0] - 0.5) * cW, (tips[0].uv[1] - 0.5) * cH],
        [(tips[1].uv[0] - 0.5) * cW, (tips[1].uv[1] - 0.5) * cH],
        [(tips[2].uv[0] - 0.5) * cW, (tips[2].uv[1] - 0.5) * cH],
      ];
      let cx = pts[0][0], cy = pts[0][1], clickPulse = 0;
      const seg1 = span(u, 0.32, 0.38);
      const seg2 = span(u, 0.40, 0.46);
      const seg3 = span(u, 0.47, 0.53);
      if (u < 0.40) {
        [cx, cy] = bezierArc2D(pts[0], [(pts[0][0] + pts[1][0]) * 0.5, pts[1][1] + 0.8], pts[1], inOutCubic(seg1));
        clickPulse = Math.max(0, 1 - Math.abs(u - 0.385) / 0.025);
      } else if (u < 0.47) {
        [cx, cy] = bezierArc2D(pts[1], [(pts[1][0] + pts[2][0]) * 0.5, pts[2][1] + 0.9], pts[2], inOutCubic(seg2));
        clickPulse = Math.max(0, 1 - Math.abs(u - 0.462) / 0.025);
      } else {
        [cx, cy] = bezierArc2D(pts[2], [(pts[2][0] + pts[3][0]) * 0.5, pts[3][1] + 0.6], pts[3], inOutCubic(seg3));
        clickPulse = Math.max(0, 1 - Math.abs(u - 0.532) / 0.025);
      }

      // Pop obsidian tooltips sequentially as cursor arrives!
      const tipWindows = [[0.36, 0.56], [0.44, 0.56], [0.51, 0.56]];
      tips.forEach((tp, ti) => {
        const popU = span(u, tipWindows[ti][0], tipWindows[ti][0] + 0.032);
        if (popU > 0.01) {
          hudItems.push({
            type: "tooltip",
            world: [pts[ti + 1][0], pts[ti + 1][1] + 0.34, 0.25],
            text: tp.text,
            scale: outBack(popU, 1.45),
            opacity: smoothstep(popU * 2.5) * conOut,
          });
        }
      });

      hudItems.push({
        type: "cursor",
        world: [cx, cy, 0.35],
        clickPulse,
        tilt: -0.08 + Math.sin(t * 2.5) * 0.03,
        opacity: smoothstep(span(u, 0.32, 0.35)) * conOut,
      });
    }

    // Phase B (0.58–1.00): 3-Node Frosted Bridge -> Middle Node Ghosts & Peels Upward -> Outer Nodes Converge onto Geometric Direct-Link Crest!
    const brIn = span(u, 0.58, 0.67);
    const brOp = smoothstep(brIn);
    bridgeGroup.visible = brOp > 0.005;

    const midPeel = smoothstep(span(u, 0.74, 0.83));
    const converge = inOutQuart(span(u, 0.81, 0.90));
    const outerX = mix(bSpread, bCardW * 0.92, converge);

    bridgeCards.forEach((bc, i) => {
      const cu = span(u, 0.58 + i * 0.028, 0.66 + i * 0.028);
      const ce = outBack(cu, 1.25);
      const breath = microBreath(t, i * 1.4, 0.028, 1.2);
      if (i === 1) {
        // Middle node ghosts, lifts, tilts and peels away cleanly!
        bc.group.position.set(0, mix(0, 1.85, midPeel) + breath, mix(0.12, 0.85, midPeel));
        bc.group.rotation.set(midPeel * -0.25, 0, mix(0.06 * (1 - ce), -0.18, midPeel));
        bc.group.scale.setScalar(ce * mix(1.0, 0.84, midPeel));
        bc.setState({ opacity: smoothstep(cu * 2.5) * (1 - midPeel), elevation: 0.35 + midPeel * 0.6 });
      } else {
        const dir = i === 0 ? -1 : 1;
        const hitClose = dampedImpulse(t, 0.90 * dur, 0.05, 8, 22);
        bc.group.position.set(dir * outerX + dir * hitClose, breath, 0.14);
        bc.group.rotation.set(0, 0, (1 - outCubic(cu)) * dir * -0.12);
        bc.group.scale.setScalar(ce);
        bc.setState({
          opacity: smoothstep(cu * 2.5),
          elevation: 0.42,
          glow: smoothstep(span(u, 0.88, 0.94)) * 0.78,
          sheen: ((t * 0.45 + i) % 2.6) - 0.5,
        });
      }
    });

    const beamScaleX = outerX / bSpread;
    bridgeBeam.group.scale.set(beamScaleX, 1, 1);
    bridgeBeam.update(outCubic(span(u, 0.65, 0.73)), t, brOp, converge);

    const crestU = span(u, 0.87, 0.93);
    const crestSc = outBack(crestU, 1.55);
    crestMesh.scale.set(crestSc, crestSc, 1);
    crestMesh.rotation.z = (1 - outCubic(crestU)) * -0.6;
    crestMat.opacity = smoothstep(crestU * 2.5);

    if (crestU > 0.35) {
      hudItems.push({
        type: "badge",
        world: [0, -1.25, 0.30],
        text: S.directBadge,
        accent: true,
        fontSize: 23,
        opacity: smoothstep(span(crestU, 0.35, 1.0)),
      });
    }

    ctx.renderFrame(t, hudItems);
  };
}

/* ============================================================================
 * MASTER ENTRY: paint(time)
 * ============================================================================ */
let _updater = null;

function ensureInitialized() {
  if (_updater) return _updater;
  const plan = window.TRANSLUCENT_STYLE_PLAN;
  const ctx = createEngineContext(plan);
  switch (plan.mode) {
    case "peel_and_decode":
      _updater = buildPeelAndDecodeMode(ctx);
      break;
    case "kanban_and_sheets":
      _updater = buildKanbanAndSheetsMode(ctx);
      break;
    case "capsule_and_gate":
      _updater = buildCapsuleAndGateMode(ctx);
      break;
    case "spotlight_and_bypass":
      _updater = buildSpotlightAndBypassMode(ctx);
      break;
    case "frosted_workflow":
    default:
      _updater = buildFrostedWorkflowMode(ctx);
      break;
  }
  return _updater;
}

export function paint(time) {
  const fn = ensureInitialized();
  fn(time);
}
