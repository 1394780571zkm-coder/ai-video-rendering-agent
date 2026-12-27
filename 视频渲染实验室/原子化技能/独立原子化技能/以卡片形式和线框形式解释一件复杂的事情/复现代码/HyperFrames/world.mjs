import * as T from "./assets/vendor/three/three.module.min.js";
import { getPalette } from "./palette.mjs";
import { viewportProfile } from "./layout.mjs";
import {
  clamp, mix, span, smoothstep, smootherstep, outCubic, inOutCubic,
  sampleCameraKeyframes, dampedImpulse, microBreath,
} from "./motion.mjs";
import {
  createFloorGrid, createAmbientMotes, createCardTunnelRig,
  createConstellationRig, paintHudOverlay,
} from "./kit.mjs";

/**
 * Create dual-tier HalfFloat separable Gaussian selective bloom pipeline.
 * - Strictly extracts ONLY Tier-3 luminous elements (scanlight, sparks, path core, flares).
 * - Leaves solid obsidian background 100% uniform (ZERO vignette, ZERO gradient!).
 * - Adds deterministic zero-mean film micro-grain for cinema-grade matte feel.
 */
export function buildSelectiveBloom(renderer, width, height, bgHex) {
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const maxSamples = isWebGL2 ? Math.min(4, renderer.capabilities.maxSamples || 0) : 0;
  let mainRT;
  try {
    mainRT = new T.WebGLRenderTarget(width, height, {
      type: T.HalfFloatType,
      samples: maxSamples,
      depthBuffer: true,
    });
  } catch {
    mainRT = new T.WebGLRenderTarget(width, height, {
      type: T.HalfFloatType,
      depthBuffer: true,
    });
  }

  const w2 = Math.max(64, width >> 1);
  const h2 = Math.max(64, height >> 1);
  const w4 = Math.max(32, width >> 2);
  const h4 = Math.max(32, height >> 2);
  const tightA = new T.WebGLRenderTarget(w2, h2, { depthBuffer: false, type: T.HalfFloatType });
  const tightB = tightA.clone();
  const wideA = new T.WebGLRenderTarget(w4, h4, { depthBuffer: false, type: T.HalfFloatType });
  const wideB = wideA.clone();

  const postScene = new T.Scene();
  const postCamera = new T.Camera();
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  postScene.add(quad);

  const vs = `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`;
  const mkShader = (uniforms, fs) => new T.ShaderMaterial({
    uniforms,
    vertexShader: vs,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fragmentShader: "varying vec2 vUv;\n" + fs,
  });

  const extractTight = mkShader({ tIn: { value: mainRT.texture } }, `
    uniform sampler2D tIn;
    void main() {
      vec3 c = texture2D(tIn, vUv).rgb;
      float p = max(max(c.r, c.g), c.b);
      float w = smoothstep(0.50, 1.05, p);
      gl_FragColor = vec4(c * w, 1.0);
    }
  `);

  const extractWide = mkShader({ tIn: { value: tightA.texture } }, `
    uniform sampler2D tIn;
    void main() {
      vec3 c = texture2D(tIn, vUv).rgb;
      float p = max(max(c.r, c.g), c.b);
      float w = smoothstep(0.32, 0.95, p);
      gl_FragColor = vec4(c * w, 1.0);
    }
  `);

  const blur = mkShader({ tIn: { value: null }, uStep: { value: new T.Vector2() } }, `
    uniform sampler2D tIn;
    uniform vec2 uStep;
    void main() {
      vec3 c = texture2D(tIn, vUv).rgb * 0.227027;
      c += (texture2D(tIn, vUv + uStep * 1.384615).rgb + texture2D(tIn, vUv - uStep * 1.384615).rgb) * 0.316216;
      c += (texture2D(tIn, vUv + uStep * 3.230769).rgb + texture2D(tIn, vUv - uStep * 3.230769).rgb) * 0.070270;
      gl_FragColor = vec4(c, 1.0);
    }
  `);

  const bgCol = new T.Color(bgHex);
  const combine = mkShader({
    tIn: { value: mainRT.texture },
    tTight: { value: tightA.texture },
    tWide: { value: wideA.texture },
    uTightStr: { value: 0.56 },
    uWideStr: { value: 0.48 },
    uTime: { value: 0.0 },
    uBg: { value: bgCol },
  }, `
    uniform sampler2D tIn;
    uniform sampler2D tTight;
    uniform sampler2D tWide;
    uniform float uTightStr;
    uniform float uWideStr;
    uniform float uTime;
    uniform vec3 uBg;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec3 base = texture2D(tIn, vUv).rgb;
      vec3 gTight = texture2D(tTight, vUv).rgb;
      vec3 gWide = texture2D(tWide, vUv).rgb;
      // Gentle soft-knee highlight compression so incandescent cores stay crisp without clipping ugly cyan/yellow
      vec3 col = base + gTight * uTightStr + gWide * uWideStr;
      col = col / (1.0 + max(col - vec3(0.92), vec3(0.0)) * 0.55);
      // Static ultra-fine zero-mean blue-like dither strictly on illuminated pixels (avoids H.264 noise bloat & preserves exact solid uBg corners!)
      float n = (hash12(gl_FragCoord.xy) - 0.5) * 0.0028;
      float litMask = smoothstep(0.015, 0.14, max(max(abs(col.r - uBg.r), abs(col.g - uBg.g)), abs(col.b - uBg.b)));
      col += n * litMask;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      #include <colorspace_fragment>
    }
  `);

  const passTo = (mat, target) => {
    quad.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(postScene, postCamera);
  };

  return {
    render(scene, camera, time, bloomScale = 1.0) {
      renderer.setRenderTarget(mainRT);
      renderer.clear();
      renderer.render(scene, camera);

      passTo(extractTight, tightA);
      // Tight bloom (2 horizontal/vertical passes)
      for (let i = 0; i < 2; i++) {
        blur.uniforms.tIn.value = tightA.texture;
        blur.uniforms.uStep.value.set((1.1 + i * 0.4) / w2, 0);
        passTo(blur, tightB);
        blur.uniforms.tIn.value = tightB.texture;
        blur.uniforms.uStep.value.set(0, (1.1 + i * 0.4) / h2);
        passTo(blur, tightA);
      }
      // Wide bloom (3 separable passes for creamy volumetric amber halo)
      passTo(extractWide, wideA);
      for (let i = 0; i < 3; i++) {
        blur.uniforms.tIn.value = wideA.texture;
        blur.uniforms.uStep.value.set((1.4 + i * 0.8) / w4, 0);
        passTo(blur, wideB);
        blur.uniforms.tIn.value = wideB.texture;
        blur.uniforms.uStep.value.set(0, (1.4 + i * 0.8) / h4);
        passTo(blur, wideA);
      }

      combine.uniforms.uTightStr.value = 0.56 * bloomScale;
      combine.uniforms.uWideStr.value = 0.46 * bloomScale;
      combine.uniforms.uTime.value = time;
      passTo(combine, null);
    },
  };
}

/**
 * Build rich, narrative-motivated C1 cinematic camera spline keyframes
 * tailored to `plan.mode`, `plan.cameraStyle`, and `viewportProfile`.
 */
function buildCameraRig(plan, vp) {
  if (plan.cameraKeyframes && plan.cameraKeyframes.length >= 2) {
    return plan.cameraKeyframes;
  }
  const D = plan.duration;
  const ds = vp.distanceScale;
  const fov0 = vp.fovBase;
  const dramatic = plan.cameraStyle === "dramatic_orbit";
  const macro = plan.cameraStyle === "intimate_macro";
  const zoomMul = macro ? 0.88 : dramatic ? 0.96 : 1.0;
  const T0 = plan.timing;

  if (plan.mode === "constellation_only") {
    return [
      { t: 0.00 * D, pos: [10.6 * ds, 5.2 * ds, 11.2 * ds], target: [0, 0, 0], fov: fov0 + 2, roll: 0 },
      { t: 0.25 * D, pos: [8.8 * ds, 4.4 * ds, 9.6 * ds], target: [0, 0.05, 0], fov: fov0, roll: -0.012, ease: "editorial" },
      { t: 0.55 * D, pos: [5.4 * ds, 5.8 * ds, 11.4 * ds], target: [0.1, 0.1, 0], fov: fov0 - 1, roll: 0.014, ease: "inOutSine" },
      { t: 0.82 * D, pos: [9.4 * ds, 4.0 * ds, 8.6 * ds], target: [0, 0, 0], fov: fov0 - 2, roll: -0.008, ease: "inOutCubic" },
      { t: 1.00 * D, pos: [10.4 * ds, 4.7 * ds, 9.8 * ds], target: [0, 0, 0], fov: fov0, roll: 0, ease: "outSine" },
    ];
  }

  if (plan.mode === "tunnel_only") {
    return [
      { t: 0.00 * D, pos: [9.8 * ds, 4.5 * ds, 10.6 * ds], target: [0, -0.05, 0.8], fov: fov0, roll: -0.015 },
      { t: 0.35 * D, pos: [8.0 * ds, 3.0 * ds, 9.2 * ds], target: [0.1, -0.05, 1.4], fov: fov0 - 2, roll: 0.018, ease: "editorial" },
      { t: 0.70 * D, pos: [8.6 * ds, 3.6 * ds, 6.2 * ds], target: [0.15, 0.0, -1.6], fov: fov0 - 3, roll: -0.018, ease: "inOutCubic" },
      { t: 1.00 * D, pos: [10.4 * ds, 4.6 * ds, 9.6 * ds], target: [0, 0, 0], fov: fov0, roll: 0, ease: "outSine" },
    ];
  }

  if (plan.mode === "cards_and_tunnel") {
    return [
      { t: 0.00 * D, pos: [0.0, -0.85, 11.4 * ds * zoomMul], target: [0, -0.25, 0], fov: fov0 + 2, roll: 0 },
      { t: 0.22 * D, pos: [0.35, 0.15, 12.6 * ds * zoomMul], target: [0, 0.08, 0], fov: fov0, roll: 0.008, ease: "outCubic" },
      { t: 0.34 * D, pos: [1.35 * vp.fanSpreadX, -0.10, 10.4 * ds * zoomMul], target: [0.65 * vp.fanSpreadX, -0.15, 0.1], fov: fov0 - 3, roll: -0.015, ease: "editorial" },
      { t: 0.48 * D, pos: [0.0, 0.12, 10.6 * ds * zoomMul], target: [0.05, 0.0, 0], fov: fov0 - 1, roll: 0, ease: "dramatic" },
      { t: 0.64 * D, pos: [8.4 * ds, 3.6 * ds, 9.4 * ds], target: [0.1, -0.05, 0.6], fov: fov0, roll: -0.020, ease: "inOutQuint" },
      { t: 0.84 * D, pos: [8.8 * ds, 3.1 * ds, 6.6 * ds], target: [0.1, 0.0, -1.2], fov: fov0 - 2.5, roll: 0.016, ease: "inOutSine" },
      { t: 1.00 * D, pos: [10.2 * ds, 4.4 * ds, 9.4 * ds], target: [0, 0, 0], fov: fov0, roll: 0, ease: "outSine" },
    ];
  }

  if (plan.mode === "constellation_to_cards") {
    return [
      { t: 0.00 * D, pos: [11.2 * ds, 5.2 * ds, 11.6 * ds], target: [0, 0, 0], fov: fov0 + 2, roll: 0 },
      { t: 0.28 * D, pos: [7.8 * ds, 4.6 * ds, 11.0 * ds], target: [0.1, 0.1, 0], fov: fov0, roll: -0.014, ease: "inOutSine" },
      { t: 0.46 * D, pos: [9.4 * ds, 3.8 * ds, 9.2 * ds], target: [0, 0, 0], fov: fov0 - 3, roll: 0.01, ease: "editorial" },
      { t: 0.56 * D, pos: [8.4 * ds, 3.4 * ds, 8.6 * ds], target: [0, 0, 0], fov: fov0 - 4, roll: 0, ease: "dramatic" },
      { t: 0.72 * D, pos: [8.6 * ds, 3.5 * ds, 9.8 * ds], target: [0.1, -0.05, 1.0], fov: fov0 - 1, roll: -0.020, ease: "inOutQuint" },
      { t: 0.90 * D, pos: [9.0 * ds, 3.0 * ds, 6.4 * ds], target: [0.1, 0.0, -1.4], fov: fov0 - 2.5, roll: 0.018, ease: "inOutSine" },
      { t: 1.00 * D, pos: [10.2 * ds, 4.2 * ds, 9.2 * ds], target: [0, 0, 0], fov: fov0, roll: 0, ease: "outSine" },
    ];
  }

  // Default flagship `full_pipeline`: rich dynamic choreography with generous safe margins across ALL 3 units!
  const pBoost = vp.isPortrait ? 1.02 : 1.0;
  return [
    // U01-S01: low slight upward angle gently pulling back as card waves slap upward
    { t: T0.fanIn[0] * D, pos: [0.0, -0.85, 11.4 * ds * zoomMul], target: [0, -0.28, 0], fov: fov0 + 2, roll: 0.0 },
    { t: T0.fanIn[1] * D, pos: [-0.20, 0.18, 12.8 * ds * zoomMul], target: [0, 0.08, 0], fov: fov0, roll: 0.008, ease: "outCubic" },
    // U01-S01/S02: active focus dolly-in & pan toward right-front hero card, keeping BOTH perimeter frames 100% inside safe margins!
    { t: mix(T0.scanCards[0], T0.scanCards[1], 0.45) * D, pos: [1.05 * vp.fanSpreadX, -0.10, 12.1 * ds * zoomMul], target: [0.45 * vp.fanSpreadX, -0.16, 0.1], fov: fov0 - 1.6, roll: -0.015, ease: "editorial" },
    { t: T0.scanCards[1] * D, pos: [-0.75 * vp.fanSpreadX, -0.04, 12.2 * ds * zoomMul], target: [-0.30 * vp.fanSpreadX, -0.08, 0.1], fov: fov0 - 1.4, roll: 0.012, ease: "inOutSine" },
    // U01-S02 -> U02-S03: square up sharply onto concentric X-Ray dotted wireframe overlap stack
    { t: T0.toXray[1] * D, pos: [0.15, 0.12, 10.8 * ds * zoomMul], target: [0.22, 0.02, 0], fov: fov0 - 1.0, roll: 0.0, ease: "dramatic" },
    // Punch slightly tighter right as burnt-copper intersection plate snaps in!
    { t: T0.snapCopper[1] * D, pos: [0.18, 0.08, 10.1 * ds * zoomMul], target: [0.20, 0.0, 0], fov: fov0 - 2.0, roll: 0.0, ease: "outQuart" },
    // U02-S03: Iconic spiral arc orbit into (+X, +Y, +Z) isometric view — generous framing for ALL slices + front copper plate!
    { t: T0.explode[1] * D, pos: [10.8 * ds * pBoost, (4.35 + vp.tunnelPitchBias * 4.2) * ds, 12.0 * ds * pBoost], target: [0.12, -0.06, 0.35], fov: fov0 + 1.0, roll: -0.018, ease: "inOutQuint" },
    // U02-S04: Smooth dolly-track following the blazing volumetric scanlight while keeping slice 0 inside left margin!
    { t: mix(T0.scanBeam[0], T0.scanBeam[1], 0.52) * D, pos: [10.4 * ds * pBoost, 3.75 * ds, 10.8 * ds * pBoost], target: [0.14, -0.04, -0.10], fov: fov0 - 0.5, roll: dramatic ? 0.022 : 0.011, ease: "inOutSine" },
    { t: T0.scanBeam[1] * D, pos: [11.2 * ds * pBoost, 4.10 * ds, 9.8 * ds * pBoost], target: [0.15, 0.0, -0.45], fov: fov0 - 0.2, roll: -0.012, ease: "inOutSine" },
    // U02-S05: Elevate & swing subtly to expose hidden non-adjacent piercing filaments across gaps!
    { t: T0.crossLink[1] * D, pos: [11.8 * ds * pBoost, 5.15 * ds, 10.9 * ds * pBoost], target: [0.05, -0.04, 0.0], fov: fov0 + 1.0, roll: 0.009, ease: "inOutCubic" },
    // U03-S06: Tighten gently on Y-collapse bar, then crane pull-back as XYZ axes explode open!
    { t: mix(T0.collapse[0], T0.collapse[1], 0.78) * D, pos: [9.8 * ds, 3.85 * ds, 9.8 * ds], target: [0, 0, 0], fov: fov0 - 1.5, roll: 0.0, ease: "dramatic" },
    { t: T0.axesBurst[1] * D, pos: [11.2 * ds, 5.45 * ds, 11.4 * ds], target: [0, 0.05, 0], fov: fov0 + 2.2, roll: -0.012, ease: "editorial" },
    // U03-S07..S08: Continuous smooth helical orbit as orthogonal locators pin 3D nodes across octants!
    { t: T0.nodesIn[1] * D, pos: [8.4 * ds, 4.65 * ds, 12.2 * ds], target: [0.0, 0.05, 0], fov: fov0 + 0.8, roll: 0.010, ease: "inOutSine" },
    // U03-S09: Counter-arc sweep with elevated angle showcasing full 3D parallax of secondary web
    { t: T0.webIn[1] * D, pos: [5.8 * ds, 5.50 * ds, 11.8 * ds], target: [0.1, 0.05, 0], fov: fov0 - 0.5, roll: -0.012, ease: "inOutSine" },
    // U03-S10: Decisive glide & gentle push-in locking the refined blazing primary discovery path!
    { t: T0.pathIn[1] * D, pos: [9.4 * ds, 4.35 * ds, 10.4 * ds], target: [0.0, 0.02, 0], fov: fov0 - 1.2, roll: 0.004, ease: "editorial" },
    // Finale breathing drift (never freezes dead!)
    { t: 1.00 * D, pos: [10.2 * ds, 4.65 * ds, 9.8 * ds], target: [0.0, 0.04, 0], fov: fov0 - 0.5, roll: 0.0, ease: "outSine" },
  ];
}

/**
 * Shared factory exported for custom `--scene-module` authors!
 */
export function createWorldContext(plan) {
  const pal = getPalette(plan.palette);
  const vp = viewportProfile(plan.width, plan.height);
  const webglCanvas = document.querySelector(".world");
  const hudCanvas = document.querySelector(".hud");

  const rw = Math.round(plan.width * (plan.renderScale || 1.0));
  const rh = Math.round(plan.height * (plan.renderScale || 1.0));
  const renderer = new T.WebGLRenderer({
    canvas: webglCanvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.setSize(rw, rh, false);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.NoToneMapping;
  renderer.setClearColor(new T.Color(pal.bg), 1.0);
  renderer.autoClear = false;

  hudCanvas.width = plan.width;
  hudCanvas.height = plan.height;
  const hudCtx = hudCanvas.getContext("2d");

  const scene = new T.Scene();
  scene.background = new T.Color(pal.bg);
  scene.fog = new T.FogExp2(pal.bg, pal.fogDensity);

  const camera = new T.PerspectiveCamera(vp.fovBase, vp.aspect, 0.15, Math.max(120, 90 * vp.distanceScale));
  const bloom = buildSelectiveBloom(renderer, rw, rh, pal.bg);
  const maxAniso = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4;

  const floorGrid = createFloorGrid(pal);
  scene.add(floorGrid.mesh);
  const motes = createAmbientMotes(95, pal, `motes-${plan.title}`);
  motes.mat.uniforms.uPixelScale.value = Math.max(0.8, Math.min(2.0, rh / 1080));
  scene.add(motes.pts);

  return { T, plan, pal, vp, renderer, scene, camera, bloom, hudCtx, maxAniso, floorGrid, motes };
}

/**
 * Helper for custom `--scene-module` scripts:
 *   export const paint = mountAuthoredScene(ctx => time => { ... });
 */
export function mountAuthoredScene(setupFn) {
  const plan = window.CARD_WIRE_PLAN;
  const ctx = createWorldContext(plan);
  const userPaint = setupFn(ctx);
  return function paint(rawTime) {
    const t = clamp(Number(rawTime) || 0, 0, plan.duration);
    ctx.motes.mat.uniforms.uTime.value = t;
    const res = userPaint(t) || {};
    ctx.camera.updateMatrixWorld(true);
    ctx.bloom.render(ctx.scene, ctx.camera, t, res.bloomScale ?? 1.0);
    paintHudOverlay(ctx.hudCtx, ctx.vp, ctx.pal, res.labelItems || [], res.axisLabels || []);
  };
}

// ── Default Declarative Engine Mount ──
export function createDefaultPainter(plan) {
  const ctx = createWorldContext(plan);
  const { pal, vp, scene, camera, bloom, hudCtx, maxAniso, floorGrid, motes } = ctx;

  const cardRig = createCardTunnelRig(plan, pal, vp, maxAniso);
  const graphRig = createConstellationRig(plan, pal, vp);
  scene.add(cardRig.root);
  scene.add(graphRig.root);

  const camKeys = buildCameraRig(plan, vp);
  const D = plan.duration;
  const T0 = plan.timing;

  return function paint(rawTime) {
    const time = clamp(Number(rawTime) || 0, 0, D);
    const u = D > 0 ? time / D : 0;

    // 1) Camera spline + subtle organic breathing + tactile physical impact micro-shake!
    const cam = sampleCameraKeyframes(camKeys, time);
    let shakeY = 0;
    let shakeX = 0;
    if (plan.mode === "full_pipeline") {
      shakeY += dampedImpulse(time - T0.snapCopper[0] * D, 0.042, 22, 11);
      shakeY += dampedImpulse(time - mix(T0.collapse[0], T0.collapse[1], 0.72) * D, 0.055, 24, 10);
      shakeX += dampedImpulse(time - T0.axesBurst[0] * D, 0.036, 18, 9);
    }
    const bx = microBreath(time, 3.1, 0.065, 6.4);
    const by = microBreath(time, 7.7, 0.048, 5.2);

    camera.fov = cam.fov;
    camera.position.set(cam.pos[0] + bx + shakeX, cam.pos[1] + by + shakeY, cam.pos[2]);
    camera.lookAt(cam.target[0], cam.target[1], cam.target[2]);
    if (Math.abs(cam.roll) > 1e-4) camera.rotateZ(cam.roll);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    // 2) Ambient architectural dust motes
    motes.mat.uniforms.uTime.value = time;

    // 3) Evaluate drivers per mode
    let cardState = { floorPulse: [0, 0, 0] };
    let graphState = { labelItems: [], axisLabels: [] };
    let bloomScale = 1.0;

    if (plan.mode === "full_pipeline") {
      const fanU = span(u, T0.fanIn[0], T0.fanIn[1]);
      const scanCardU = span(u, T0.scanCards[0], T0.scanCards[1]);
      const toXrayU = span(u, T0.toXray[0], T0.toXray[1]);
      const snapCopperU = span(u, T0.snapCopper[0], T0.snapCopper[1]);
      const resolidU = span(u, T0.resolid[0], T0.resolid[1]);
      const explodeU = span(u, T0.explode[0], T0.explode[1]);
      const scanBeamU = span(u, T0.scanBeam[0], T0.scanBeam[1]);
      const crossLinkU = span(u, T0.crossLink[0], T0.crossLink[1]);
      const collapseU = span(u, T0.collapse[0], T0.collapse[1]);

      const cardVisible = u < T0.collapse[1] + 0.015;
      const cardFade = 1 - smoothstep(span(u, T0.collapse[1] - 0.012, T0.collapse[1] + 0.008));
      cardState = cardRig.update(time, {
        visible: cardVisible,
        fanU, scanCardU, toXrayU, snapCopperU, resolidU, explodeU,
        scanBeamU, scanPasses: plan.scanPasses, crossLinkU, collapseU,
        globalOpacity: cardFade,
      });

      const axesU = span(u, T0.axesBurst[0], T0.axesBurst[1]);
      const nodesU = span(u, T0.nodesIn[0], T0.nodesIn[1]);
      const webU = span(u, T0.webIn[0], T0.webIn[1]);
      const pathU = span(u, T0.pathIn[0], T0.pathIn[1]);
      const holdU = span(u, T0.hold[0], T0.hold[1]);
      const gVisible = u >= T0.axesBurst[0] - 0.005;
      graphState = graphRig.update(time, {
        visible: gVisible,
        axesU, nodesU, webU, pathU, holdU,
        globalOpacity: smoothstep(span(u, T0.axesBurst[0], T0.axesBurst[0] + 0.018)),
      }, camera);

      // Subtle floor perspective grid visible across all 3D stages (quiet during pure 2D X-ray)
      const floorBase = mix(0.28, 0.56, smoothstep(explodeU)) * mix(1.0, 0.45, smoothstep(axesU));
      floorGrid.mat.uniforms.uOpacity.value = mix(floorBase, 0.16, smoothstep(toXrayU) * (1 - smoothstep(explodeU)));
      bloomScale = scanBeamU > 0.01 && scanBeamU < 0.99 ? 1.15 : pathU > 0.05 ? 0.68 : u >= T0.axesBurst[0] ? 0.72 : 0.92;

    } else if (plan.mode === "cards_and_tunnel") {
      cardState = cardRig.update(time, {
        visible: true,
        fanU: span(u, 0.00, 0.22),
        scanCardU: span(u, 0.20, 0.34),
        toXrayU: span(u, 0.32, 0.44),
        snapCopperU: span(u, 0.43, 0.53),
        resolidU: span(u, 0.52, 0.57),
        explodeU: span(u, 0.55, 0.68),
        scanBeamU: span(u, 0.68, 0.84),
        scanPasses: plan.scanPasses,
        crossLinkU: span(u, 0.84, 0.98),
        collapseU: 0,
        globalOpacity: 1,
      });
      graphRig.root.visible = false;
      floorGrid.mat.uniforms.uOpacity.value = mix(0.28, 0.54, smoothstep(span(u, 0.55, 0.68)));

    } else if (plan.mode === "tunnel_only") {
      cardState = cardRig.update(time, {
        visible: true,
        fanU: 1, scanCardU: 0, toXrayU: 1, snapCopperU: span(u, 0.0, 0.10),
        resolidU: 1, explodeU: span(u, 0.04, 0.24),
        scanBeamU: span(u, 0.25, 0.62), scanPasses: plan.scanPasses,
        crossLinkU: span(u, 0.63, 0.96), collapseU: 0, globalOpacity: 1,
      });
      graphRig.root.visible = false;
      floorGrid.mat.uniforms.uOpacity.value = 0.56;

    } else if (plan.mode === "constellation_only") {
      cardRig.root.visible = false;
      graphState = graphRig.update(time, {
        visible: true,
        axesU: span(u, 0.00, 0.18),
        nodesU: span(u, 0.15, 0.44),
        webU: span(u, 0.42, 0.68),
        pathU: span(u, 0.66, 0.88),
        holdU: span(u, 0.86, 1.00),
        globalOpacity: 1,
      }, camera);
      floorGrid.mat.uniforms.uOpacity.value = 0.30;

    } else if (plan.mode === "constellation_to_cards") {
      // L2 Reverse Narrative: Global 3D network -> path found -> condense onto axis -> unfold 3D slice cards!
      const gOut = smoothstep(span(u, 0.48, 0.55));
      graphState = graphRig.update(time, {
        visible: u < 0.56,
        axesU: span(u, 0.00, 0.11),
        nodesU: span(u, 0.09, 0.24),
        webU: span(u, 0.23, 0.36),
        pathU: span(u, 0.35, 0.47),
        holdU: span(u, 0.46, 0.50),
        globalOpacity: 1 - gOut,
      }, camera);
      const unfold = 1 - span(u, 0.51, 0.60);
      cardState = cardRig.update(time, {
        visible: u >= 0.50,
        fanU: 1, scanCardU: 0, toXrayU: 1, snapCopperU: 1, resolidU: 1,
        explodeU: span(u, 0.54, 0.66),
        scanBeamU: span(u, 0.66, 0.82),
        scanPasses: plan.scanPasses,
        crossLinkU: span(u, 0.82, 0.96),
        collapseU: unfold,
        globalOpacity: smoothstep(span(u, 0.50, 0.54)),
      });
      floorGrid.mat.uniforms.uOpacity.value = mix(0.30, 0.55, gOut);
      bloomScale = 1.08;
    }

    // 4) Update subtle localized floor bounce pulse directly beneath active 3D geometry
    floorGrid.mat.uniforms.uPulsePos.value.set(cardState.floorPulse[0], cardState.floorPulse[1]);
    floorGrid.mat.uniforms.uPulseStrength.value = cardState.floorPulse[2];

    // 5) Render WebGL2 scene + Dual-Tier Selective Bloom
    bloom.render(scene, camera, time, bloomScale);

    // 6) Render razor-sharp 1:1 native screen-space node & axis labels (0 bloom blur, 0 overlaps!)
    paintHudOverlay(hudCtx, vp, pal, graphState.labelItems, graphState.axisLabels);
  };
}

// Auto-export default `paint` when loaded directly by `index.html`
export const paint = (typeof window !== "undefined" && window.CARD_WIRE_PLAN)
  ? createDefaultPainter(window.CARD_WIRE_PLAN)
  : () => {};
