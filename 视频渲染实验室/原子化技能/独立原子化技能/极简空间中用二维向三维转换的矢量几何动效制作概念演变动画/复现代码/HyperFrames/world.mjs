/**
 * world.mjs — Default Declarative 2D-to-3D Vector Concept Evolution Renderer.
 * Demonstrates the full 4-Act Evolution Pipeline:
 *   Act 1 (Establish & Leap): Pure paper space + Halftone Core Hub + Squash-Stretch Jump + Sigil Flip
 *   Act 2 (Command & 360° Spin): Tactile Command Card typewriter + Submit click + World-Light-Locked 360° Y-Spin
 *   Act 3 (Crane Pull-Back & Bounding Cages): Telephoto 2D -> 38° Architectural 3D + Staggered Dashed 3D Cages
 *   Act 4 (Shape -> Position -> Materiality): Dashed Cage -> White Technical Solid -> Ground Crosshair Arc Snap -> Bottom-to-Top 5-Shader Printmaking Sweep + 45° Hatched Cast Shadows
 */
import * as THREE from "./assets/vendor/three/three.module.min.js";
import { createMinimalStage, createRadialConnectors, createFloorCompass } from "./kit.mjs";
import { createHeroHub, createConceptEntity } from "./objects.mjs";
import { computeSatelliteLayout, cameraDistanceFactor } from "./layout.mjs";
import {
  invLerp,
  lerp,
  easeOutCubic,
  easeInOutQuart,
  easeInOutCubic,
  easeOutBack,
  elasticPop,
  squashStretchJump,
  parabolicArc3D,
  staggerWindow,
  whipSpinAngle,
  microFloat,
  evaluateCameraRig,
} from "./motion.mjs";
import { drawCommandCard, drawCalloutPointer, projectToScreen } from "./uiCards.mjs";

const plan = window.CONCEPT_PLAN || {};
const dur = Number(plan.duration) || 15.0;
const stage = createMinimalStage(plan);
const { scene, palette, width, height } = stage;
const distK = cameraDistanceFactor(width, height);

// 1. Hero Concept Hub
const hub = createHeroHub(palette, {
  radius: 1.02,
  label: plan.hub?.label || "概念\n演变",
  sigil: plan.hub?.sigils?.[0] || "confused_spiral",
  orbitRing: Boolean(plan.hub?.orbitRing),
});
scene.add(hub.root);

// 2. Satellite Entities
const satDefs = Array.isArray(plan.satellites) ? plan.satellites : [];
const satLayout = computeSatelliteLayout(satDefs.length, width, height);
const satellites = satDefs.map((def, idx) => {
  const ent = createConceptEntity(def.type || "lattice_cube", palette, {
    material: def.material,
    scale: def.scale ?? 0.92,
    customSpec: def.customSpec,
  });
  scene.add(ent.root);
  return { ent, def, layout: satLayout[idx] };
});

// 3. Spatial Floor Compass & Radial Connectors
const compass = createFloorCompass(palette, width < height ? 2.45 : 3.25);
scene.add(compass.group);
const connectors = createRadialConnectors(
  palette,
  satLayout.map((l) => l.target)
);
scene.add(connectors.group);

// Normalized timeline milestones scaled cleanly to plan.duration
const T = (frac) => frac * dur;

const camKeyframes = [
  { t: T(0.0), pos: [0, 1.35, 8.6 * distK], target: [0, 1.0, 0], fov: 22 },
  { t: T(0.32), pos: [0.18, 1.42, 8.2 * distK], target: [0, 1.02, 0], fov: 22 },
  { t: T(0.38), pos: [0.0, 1.32, 8.9 * distK], target: [0, 0.42, 0], fov: 23, ease: easeInOutQuart },
  { t: T(0.56), pos: [-0.22, 1.48, 8.85 * distK], target: [0, 0.48, 0], fov: 23 },
  // Grand 2D -> 3D Architectural Crane Pull-Back & Elevation!
  { t: T(0.64), pos: [0.85, 6.2 * distK, 9.6 * distK], target: [0.08, 0.52, 0.15], fov: 33, arcLift: 0.7, ease: easeInOutQuart },
  { t: T(0.84), pos: [-0.75, 6.5 * distK, 9.4 * distK], target: [0.04, 0.46, 0.12], fov: 34, ease: easeInOutCubic },
  { t: T(1.0), pos: [0.55, 6.1 * distK, 9.1 * distK], target: [0.02, 0.48, 0.08], fov: 33, ease: easeInOutCubic },
];

export function paint(t) {
  const camState = evaluateCameraRig(camKeyframes, t, 0.85);

  // --- Act 1: Establish & Squash-Stretch Leap (0.00 -> 0.36) ---
  const introPop = lerp(0.86, 1.0, elasticPop(invLerp(T(0.0), T(0.06), t), 1.06));
  const jumpP = invLerp(T(0.22), T(0.31), t);
  const jump = squashStretchJump(jumpP, 0.78, 0.12);

  // --- Act 2: Command Card + 360° Whip Spin (0.35 -> 0.58) ---
  const cardIn = easeOutCubic(invLerp(T(0.35), T(0.40), t));
  const cardOut = easeInOutCubic(invLerp(T(0.54), T(0.58), t));
  const cardVis = cardIn * (1 - cardOut);
  const typeP = invLerp(T(0.40), T(0.48), t);
  const submitted = t >= T(0.49);
  const submitPress = t >= T(0.485) && t <= T(0.502);
  const drawerOpen = easeOutCubic(invLerp(T(0.492), T(0.518), t));

  const spinP = invLerp(T(0.50), T(0.555), t);
  const spinY = whipSpinAngle(spinP, 1);

  // Sigil progression across the 3 states
  const sigils = plan.hub?.sigils || ["confused_spiral", "check_ok", "score_100"];
  let activeSigil = sigils[0];
  let badgePop = 1.0;
  if (t >= T(0.285)) {
    activeSigil = sigils[1] || "check_ok";
    badgePop = lerp(0.5, 1.0, elasticPop(invLerp(T(0.285), T(0.32), t), 1.22));
  }
  if (t >= T(0.525)) {
    activeSigil = sigils[2] || "score_100";
    badgePop = lerp(0.6, 1.0, elasticPop(invLerp(T(0.525), T(0.555), t), 1.18));
  }

  // Subtle hub lift while card is visible + gentle microFloat
  const arenaTransition = easeInOutQuart(invLerp(T(0.57), T(0.65), t));
  const hubScale = introPop * lerp(1.0, 0.86, arenaTransition);
  const idleBob = microFloat(t, 0.4, 0.032, 1.8) * (1 - Math.min(1, jumpP * 4));

  stage.setGridOpacity(arenaTransition * 0.28);
  compass.setState(arenaTransition * 0.85, lerp(0.65, 1.0, arenaTransition), t * 0.04);

  // Apply temporary camera so hub badge billboards accurately
  stage.camera.position.set(...camState.pos);
  stage.camera.fov = camState.fov;
  stage.camera.lookAt(...camState.target);
  stage.camera.updateProjectionMatrix();
  stage.camera.updateMatrixWorld(true);

  hub.setState({
    x: 0,
    y: 0,
    z: 0,
    jumpY: jump.y + idleBob,
    sx: jump.sx,
    sy: jump.sy,
    sz: jump.sz,
    spinY,
    scale: hubScale,
    sigil: activeSigil,
    badgeScale: badgePop,
    shadowScale: jump.shadowScale,
    shadowAlpha: 0.66 * jump.shadowAlpha,
    shadowExpand: easeOutCubic(invLerp(T(0.0), T(0.08), t)),
    camera: stage.camera,
  });

  // --- Act 3 & Act 4: Satellites Evolution (0.59 -> 1.00) ---
  satellites.forEach(({ ent, layout }, idx) => {
    // Stage B: Dashed 3D wireframe bounding cages pop in staggered (0.59 -> 0.72)
    const cagePopP = staggerWindow(t, T(0.59), T(0.065), idx, T(0.018));
    const morphP = staggerWindow(t, T(0.73), T(0.05), idx, T(0.012));
    const cageAlpha = easeOutCubic(cagePopP) * (1 - easeInOutCubic(morphP));
    const cageScale = elasticPop(cagePopP, 1.12) * lerp(1.0, 0.78, easeInOutCubic(morphP));

    // Stage C1: Clean white hidden-line 3D solids emerge (0.73 -> 0.80)
    const solidAlpha = easeOutCubic(morphP);
    const solidScale = lerp(0.72, 1.0, easeOutBack(morphP, 1.4));

    // Stage C2: Ground target pads appear & floating objects arc magnetically onto crosshairs (0.79 -> 0.88)
    const padIn = easeOutCubic(staggerWindow(t, T(0.77), T(0.045), idx, T(0.009)));
    const snapP = staggerWindow(t, T(0.80), T(0.065), idx, T(0.011));
    const hoverRel = [
      layout.hover[0] - layout.target[0],
      layout.hover[1] - layout.target[1],
      layout.hover[2] - layout.target[2],
    ];
    const arcPos = parabolicArc3D(hoverRel, [0, 0, 0], snapP, 0.65, idx % 2 === 0 ? 0.35 : -0.35);
    const hoverFloatY = (1 - easeInOutCubic(snapP)) * Math.sin(t * 2.1 + idx * 1.4) * 0.12;
    const lockPulse = invLerp(T(0.855) + idx * T(0.011), T(0.895) + idx * T(0.011), t);

    // Stage D: Bottom-to-Top Printmaking Material Sweep + 45° Hatched Cast Shadow Expansion (0.87 -> 0.96)
    const matSweepP = easeInOutCubic(staggerWindow(t, T(0.87), T(0.065), idx, T(0.012)));

    // Gentle living rotational poise
    const hoverSpinY = (1 - easeInOutCubic(snapP)) * (t * 0.45 + idx * 0.8);
    const settledSpinY = easeInOutCubic(snapP) * Math.sin(t * 0.55 + idx) * 0.08;

    ent.setStage({
      targetPos: layout.target,
      bodyOffset: [arcPos[0], arcPos[1] + hoverFloatY, arcPos[2]],
      bodyRot: [0, hoverSpinY + settledSpinY, 0],
      cageScale,
      cageAlpha,
      cageRot: [Math.sin(t * 0.9 + idx) * 0.14, t * 0.42 + idx * 0.7, Math.cos(t * 0.8 + idx) * 0.1],
      solidScale,
      solidAlpha,
      reveal: matSweepP,
      padAlpha: padIn * lerp(1.0, 0.55, matSweepP),
      padLockPulse: lockPulse,
      shadowExpand: matSweepP,
      shadowAlpha: 0.62 * matSweepP,
    });

    connectors.setSpoke(idx, easeOutCubic(snapP), 0.38 * easeOutCubic(snapP));
  });

  // Render WebGL2 world + HiDPI 2D editorial HUD
  stage.renderFrame(camState, (ctx, { width: w, height: h, camera }) => {
    // Interactive Command Card in Act 2
    if (plan.commandCard?.enabled !== false && cardVis > 0.01) {
      drawCommandCard(ctx, w, h, palette, {
        alpha: cardVis,
        slideY: (1 - cardIn) * 140 + cardOut * 160,
        text: plan.commandCard?.prompt || "",
        placeholder: "描述目标概念与规则...",
        modeTag: plan.commandCard?.modeTag || "构型",
        statusText: plan.commandCard?.statusText || "Thinking...",
        typeProgress: typeP,
        showCaret: typeP > 0 && typeP < 1 && Math.floor(t * 5) % 2 === 0,
        submitted,
        submitPress,
        drawerOpen,
      });
    }

    // Minimalist elbow callout pointers appear cleanly during final settled confirmation (0.93 -> 1.00)
    if (t >= T(0.92)) {
      satellites.forEach(({ ent, def, layout }, idx) => {
        if (!def.label) return;
        const cp = easeOutCubic(staggerWindow(t, T(0.92), T(0.045), idx, T(0.008)));
        const topWorld = new THREE.Vector3(
          layout.target[0],
          ent.bounds.size.y + 0.18,
          layout.target[2]
        );
        const pt = projectToScreen(topWorld, camera, w, h);
        if (!pt.visible) return;
        drawCalloutPointer(ctx, pt.x, pt.y, palette, {
          progress: cp,
          dx: layout.calloutDir[0] * (w < h ? 46 : 64),
          dy: layout.calloutDir[1] * (w < h ? 28 : 34),
          tailLen: w < h ? 64 : 84,
          label: def.label,
          fontSize: w < h ? 18 : 20,
        });
      });
    }
  });
}
