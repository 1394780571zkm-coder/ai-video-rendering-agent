import * as T from "./assets/vendor/three/three.module.min.js";
import {
  CARD_W, CARD_H, CARD_DEPTH,
  createCardGeoPool, createKnowledgeCard, buildIntersectionPlateTexture,
} from "./cards.mjs";
import {
  clamp, mix, span, smoothstep, smootherstep, outCubic, inCubic, inOutCubic,
  outQuart, outExpo, inOutQuint, overshootOut, springResidual, squashStretch,
  arcOffset, magneticDetent, microBreath, seededRng, TAU,
} from "./motion.mjs";
import { computeOverlapRect, resolveLabelOverlaps } from "./layout.mjs";

const _up = new T.Vector3(0, 1, 0);
const _dir = new T.Vector3();
const _mid = new T.Vector3();
const _quat = new T.Quaternion();
const _cylGeo = new T.CylinderGeometry(1, 1, 1, 6, 1, false);

/** Orient & position a unit cylinder segment cleanly between 3D points A and B. */
export function placeTube(mesh, a, b, radius) {
  _dir.subVectors(b, a);
  const len = _dir.length();
  if (len < 1e-5 || radius <= 1e-5) {
    mesh.visible = false;
    return;
  }
  mesh.visible = true;
  _mid.addVectors(a, b).multiplyScalar(0.5);
  mesh.position.copy(_mid);
  _dir.divideScalar(len);
  _quat.setFromUnitVectors(_up, _dir);
  mesh.quaternion.copy(_quat);
  mesh.scale.set(radius, len, radius);
}

/** Build a dotted luminous 3D cylinder/line segment shader mesh (visible regardless of ANGLE lineWidth=1!). */
export function createDottedBeam(colorHex, dashes = 38, additive = true) {
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? T.AdditiveBlending : T.NormalBlending,
    uniforms: {
      uColor: { value: new T.Color(colorHex) },
      uOpacity: { value: 1.0 },
      uDashes: { value: dashes },
      uPhase: { value: 0.0 },
      uReveal: { value: 1.0 },
      uHot: { value: 0.0 },
    },
    vertexShader: `
      varying float vAlong;
      void main() {
        vAlong = position.y + 0.5;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uDashes;
      uniform float uPhase;
      uniform float uReveal;
      uniform float uHot;
      varying float vAlong;
      void main() {
        if (vAlong > uReveal || uOpacity <= 0.004) discard;
        float cell = fract((vAlong - uPhase) * uDashes);
        float dash = smoothstep(0.08, 0.18, cell) * (1.0 - smoothstep(0.62, 0.72, cell));
        float tip = exp(-max(0.0, uReveal - vAlong) * 28.0) * uHot;
        float a = clamp((dash * 0.92 + tip) * uOpacity, 0.0, 1.0);
        if (a < 0.008) discard;
        vec3 col = uColor * (1.0 + uHot * 0.55) + vec3(1.0) * tip * 0.95;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const mesh = new T.Mesh(_cylGeo, mat);
  mesh.frustumCulled = false;
  return { mesh, mat };
}

/**
 * World-space anti-aliased `fwidth()` architectural floor grid with faint intersection crosshairs.
 * Strictly fades smoothly into solid `palette.bg` with ZERO screen-space gradient leaks!
 */
export function createFloorGrid(pal) {
  const geo = new T.PlaneGeometry(88, 88);
  geo.rotateX(-Math.PI / 2);
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uMinor: { value: new T.Color(pal.gridLine) },
      uMajor: { value: new T.Color(pal.gridMajor) },
      uOpacity: { value: 0.55 },
      uPulsePos: { value: new T.Vector2(0, 0) },
      uPulseColor: { value: new T.Color(pal.scanGlow) },
      uPulseStrength: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uMinor;
      uniform vec3 uMajor;
      uniform float uOpacity;
      uniform vec2 uPulsePos;
      uniform vec3 uPulseColor;
      uniform float uPulseStrength;
      varying vec3 vWorld;

      float gridLine(vec2 p, float stepSize, float widthPx) {
        vec2 coord = p / stepSize;
        vec2 g = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), vec2(0.0005));
        float line = min(g.x, g.y);
        return 1.0 - min(line / widthPx, 1.0);
      }

      float crossTicks(vec2 p, float stepSize) {
        vec2 c = (fract(p / stepSize + 0.5) - 0.5) * stepSize;
        vec2 fw = max(fwidth(p), vec2(0.002));
        float hx = (1.0 - smoothstep(fw.y * 0.7, fw.y * 1.4, abs(c.y))) * step(abs(c.x), 0.11);
        float hy = (1.0 - smoothstep(fw.x * 0.7, fw.x * 1.4, abs(c.x))) * step(abs(c.y), 0.11);
        return max(hx, hy);
      }

      void main() {
        float dist = length(vWorld.xz);
        float fade = 1.0 - smoothstep(8.5, 22.0, dist);
        if (fade <= 0.002 || uOpacity <= 0.002) discard;
        float minor = gridLine(vWorld.xz, 1.2, 0.95) * 0.34;
        float major = gridLine(vWorld.xz, 4.8, 1.25) * 0.68;
        float ticks = crossTicks(vWorld.xz, 4.8) * 0.75;
        // Tight localized floor reflection ONLY directly beneath real 3D focal geometry
        float pd = length(vWorld.xz - uPulsePos);
        float localGlow = exp(-pd * pd * 0.14) * uPulseStrength;
        vec3 col = mix(uMinor, uMajor, clamp(major + ticks, 0.0, 1.0));
        col += uPulseColor * localGlow * (0.45 + 0.85 * clamp(minor + major + ticks, 0.0, 1.0));
        float a = clamp((minor + major + ticks * 0.6) * fade * uOpacity + localGlow * 0.07 * fade, 0.0, 0.9);
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.position.y = -3.65;
  mesh.renderOrder = -10;
  return { mesh, mat };
}

/** Subtle 3D stratified architectural floating dust motes (anti-dead-frame secondary motion). */
export function createAmbientMotes(count, pal, seed = "motes") {
  const rng = seededRng(seed);
  const base = [];
  const colors = [];
  const seeds = [];
  const sizes = [];
  const cA = new T.Color(pal.moteA);
  const cB = new T.Color(pal.moteB);
  for (let i = 0; i < count; i++) {
    const x = (rng() - 0.5) * 18.0;
    const y = (rng() - 0.5) * 9.5;
    const z = (rng() - 0.5) * 14.0;
    base.push(x, y, z);
    const col = rng() > 0.42 ? cA : cB;
    colors.push(col.r, col.g, col.b);
    seeds.push(rng() * 100);
    sizes.push(1.8 + rng() * 2.8);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(base, 3));
  geo.setAttribute("aBase", new T.Float32BufferAttribute(base, 3));
  geo.setAttribute("aColor", new T.Float32BufferAttribute(colors, 3));
  geo.setAttribute("aSeed", new T.Float32BufferAttribute(seeds, 1));
  geo.setAttribute("aSize", new T.Float32BufferAttribute(sizes, 1));

  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.42 },
      uPixelScale: { value: 1.0 },
    },
    vertexShader: `
      attribute vec3 aBase;
      attribute vec3 aColor;
      attribute float aSeed;
      attribute float aSize;
      uniform float uTime;
      uniform float uPixelScale;
      varying vec3 vCol;
      varying float vTwinkle;
      void main() {
        vec3 p = aBase;
        p.x += sin(uTime * 0.28 + aSeed) * 0.34;
        p.y += cos(uTime * 0.22 + aSeed * 1.37) * 0.28 + sin(uTime * 0.11 + aSeed) * 0.14;
        p.z += sin(uTime * 0.19 + aSeed * 0.71) * 0.32;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(aSize * uPixelScale * (11.0 / max(2.5, -mv.z)), 1.2, 6.5);
        vCol = aColor;
        vTwinkle = 0.45 + 0.55 * sin(uTime * 1.35 + aSeed * 3.1);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vCol;
      varying float vTwinkle;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = length(d) * 2.0;
        float soft = pow(max(0.0, 1.0 - r), 2.2);
        float a = soft * vTwinkle * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vCol * 1.15, a);
      }
    `,
  });
  const pts = new T.Points(geo, mat);
  pts.frustumCulled = false;
  return { pts, mat };
}

/** Create a soft crisp glowing circular spark/halo sprite texture. */
export function makeGlowDiscTexture(innerHex, outerHex) {
  const s = 128;
  const c = document.createElement("canvas");
  c.width = s; c.height = s;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(s/2, s/2, 0, s/2, s/2, s/2);
  g.addColorStop(0.0, "#ffffff");
  g.addColorStop(0.18, innerHex);
  g.addColorStop(0.45, outerHex + "99");
  g.addColorStop(0.75, outerHex + "22");
  g.addColorStop(1.0, outerHex + "00");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * COMPONENT A: 3D Knowledge Card Deck -> X-Ray Overlap -> Slice Tunnel Rig
 * ═══════════════════════════════════════════════════════════════════════════
 * Handles acts:
 *   - fan_retrieve   (staggered parabolic card rise + pixel-dot perimeter scan)
 *   - xray_intersect (zero-hard-cut un-tilt -> X-Ray dotted overlap -> copper hatch snap)
 *   - slice_tunnel   (accordion 3D explosion + dotted volumetric prism + scanlight sweep)
 *   - cross_connect  (multi-height non-adjacent piercing filaments + intersection rings)
 *   - morph_axes     (anticipation swell -> Y-axis bar collapse right onto X-axis vector)
 */
export function createCardTunnelRig(plan, pal, vp, maxAniso) {
  const root = new T.Group();
  const geoPool = createCardGeoPool(plan.cardStyle || "blueprint_dossier");
  const rng = seededRng(`cards-${plan.title}`);

  const allCardsData = plan.cards; // typically 10–12 cards
  const sliceCount = Math.min(allCardsData.length, plan.sliceCount || 6);
  // Last `sliceCount` cards (or explicitly flagged `inTunnel: true`) become the 3D tunnel slices
  const sliceIndices = [];
  allCardsData.forEach((c, i) => { if (c.inTunnel) sliceIndices.push(i); });
  while (sliceIndices.length < sliceCount) {
    const cand = allCardsData.length - 1 - sliceIndices.length;
    if (cand >= 0 && !sliceIndices.includes(cand)) sliceIndices.unshift(cand);
    else break;
  }
  const finalSliceIdx = sliceIndices.slice(0, sliceCount);
  const sliceSlotByCard = new Map();
  finalSliceIdx.forEach((ci, slot) => sliceSlotByCard.set(ci, slot));

  // Precompute Fan Deck staggered poses (12 principles: wave arcs + subtle organic angles)
  const fanPoses = allCardsData.map((_, i) => {
    const total = allCardsData.length;
    const wave = Math.floor(i / 2);
    const side = i % 2 === 0 ? -1 : 1;
    const totalWaves = Math.max(1, Math.ceil(total / 2));
    const depthFrac = 1 - wave / Math.max(1, totalWaves - 1); // 1 = furthest back, 0 = front hero pair
    const isFrontPair = i >= total - 2;
    const xBase = isFrontPair
      ? side * 2.15 * vp.fanSpreadX
      : side * (1.25 + (wave % 3) * 0.58 + (rng() - 0.5) * 0.45) * vp.fanSpreadX;
    const yBase = isFrontPair
      ? -0.34 + (side === 1 ? 0.08 : -0.06)
      : (-0.12 + depthFrac * 1.48 + (rng() - 0.5) * 0.22) * vp.fanSpreadY * 0.72;
    const zBase = -depthFrac * 1.45 + (i % 2) * 0.09;
    const rzBase = isFrontPair
      ? (side === -1 ? -0.105 : 0.088)
      : side * (0.06 + rng() * 0.14) * (wave % 2 === 0 ? -1 : 1);
    const ryBase = side * -0.04;
    return {
      wave,
      enterDelay: (i / Math.max(1, total - 1)) * 0.56,
      x: xBase,
      y: yBase,
      z: zBase,
      rx: 0,
      ry: ryBase,
      rz: rzBase,
      dim: isFrontPair ? 1.0 : mix(0.82, 0.56, depthFrac),
    };
  });

  // Precompute X-Ray staggered overlap matrix for the selected `sliceCount` cards
  const xrayOffsets = [];
  for (let s = 0; s < sliceCount; s++) {
    // Deliberate crisp architectural diagonal step + one clean far-right peeking frame (zero text collision!)
    let ox, oy;
    if (s === 0) { ox = -0.10; oy = -0.04; }         // front hero card
    else if (s === 1) { ox = 1.24; oy = 0.02; }      // peeking right title card with generous clearance
    else {
      const k = s - 1;
      ox = (-0.30 * k - 0.12) + (k % 2 === 0 ? 0.07 : -0.03);
      oy = (0.19 * k - 0.10);
    }
    xrayOffsets.push({
      x: ox * vp.xrayOffsetScaleX,
      y: oy * vp.xrayOffsetScaleY,
      z: (sliceCount - 1 - s) * 0.075,
      w: CARD_W,
      h: CARD_H,
    });
  }
  const overlap = computeOverlapRect(xrayOffsets, 0.06);
  // Ensure clean harmonious copper block proportion strictly inside slot 0
  overlap.w = Math.max(overlap.w, 2.32 * vp.xrayOffsetScaleX);
  overlap.h = Math.max(overlap.h, 1.56);
  overlap.x = xrayOffsets[0].x - 0.05 * vp.xrayOffsetScaleX;
  // Shift aperture slightly left inside the tunnel slice so card titles on right remain 100% readable!
  const tunnelLocalX = -CARD_W * 0.255;
  const tunnelLocalY = -0.04;
  const tunnelW = Math.min(1.56, Math.max(1.22, overlap.w * 0.56));
  const tunnelH = Math.min(1.38, Math.max(1.06, overlap.h * 0.72));
  const holeUV = [
    (tunnelLocalX - tunnelW * 0.5) / CARD_W + 0.5,
    (tunnelLocalY - tunnelH * 0.5) / CARD_H + 0.5,
    (tunnelLocalX + tunnelW * 0.5) / CARD_W + 0.5,
    (tunnelLocalY + tunnelH * 0.5) / CARD_H + 0.5,
  ];

  // Instantiate cards
  const cardObjs = allCardsData.map((c, i) => {
    const slot = sliceSlotByCard.has(i) ? sliceSlotByCard.get(i) : -1;
    const xMode = slot === 0 ? "hero" : slot === 1 ? "peek_right" : "frame";
    const obj = createKnowledgeCard(c, i, pal, geoPool, maxAniso, xMode);
    root.add(obj.group);
    return { obj, idx: i, slot, fan: fanPoses[i] };
  });

  // ── 45-degree engraved copper Intersection Plate + 3D Extruded Tunnel Corridor ──
  const plateTex = buildIntersectionPlateTexture(
    plan.intersection?.label || "共有区域",
    pal,
    maxAniso,
    plan.intersection?.sublabel || ""
  );
  const plateMat = new T.MeshBasicMaterial({
    map: plateTex,
    transparent: true,
    opacity: 0,
    side: T.DoubleSide,
    depthWrite: false,
  });
  const plateMesh = new T.Mesh(new T.PlaneGeometry(1, 1), plateMat);
  plateMesh.renderOrder = 32;
  root.add(plateMesh);

  // Locking corner caliper brackets around the intersection plate during snap-in
  const caliperGroup = new T.Group();
  const caliperMat = new T.MeshBasicMaterial({
    color: new T.Color(pal.scanCore),
    transparent: true,
    opacity: 0,
    blending: T.AdditiveBlending,
    depthWrite: false,
  });
  const calipers = [];
  for (let i = 0; i < 8; i++) {
    const m = new T.Mesh(_cylGeo, caliperMat);
    caliperGroup.add(m);
    calipers.push(m);
  }
  root.add(caliperGroup);

  // Volumetric low-opacity copper corridor glass walls (4 sides: top, bottom, left, right)
  const wallGroup = new T.Group();
  const wallMat = new T.MeshBasicMaterial({
    color: new T.Color(pal.copperWall),
    transparent: true,
    opacity: 0,
    side: T.DoubleSide,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const wallTop = new T.Mesh(new T.PlaneGeometry(1, 1), wallMat);
  wallTop.rotation.x = Math.PI / 2;
  const wallBot = new T.Mesh(new T.PlaneGeometry(1, 1), wallMat);
  wallBot.rotation.x = Math.PI / 2;
  const wallLeft = new T.Mesh(new T.PlaneGeometry(1, 1), wallMat);
  wallLeft.rotation.y = Math.PI / 2;
  const wallRight = new T.Mesh(new T.PlaneGeometry(1, 1), wallMat);
  wallRight.rotation.y = Math.PI / 2;
  wallGroup.add(wallTop, wallBot, wallLeft, wallRight);
  root.add(wallGroup);

  // 4 longitudinal dotted corridor rails + 4 front & 4 back cap dotted edges
  const corridorRails = Array.from({ length: 4 }, () => createDottedBeam(pal.copperRim, 66, true));
  const backCapEdges = Array.from({ length: 4 }, () => createDottedBeam(pal.copperRim, 16, true));
  corridorRails.forEach(r => { r.mesh.renderOrder = 25; root.add(r.mesh); });
  backCapEdges.forEach(r => { r.mesh.renderOrder = 25; root.add(r.mesh); });

  // ── Volumetric Amber Scanlight Prism (rectangular blazing frame + trailing volumetric fog + sparks) ──
  const scanGroup = new T.Group();
  const scanFrameMat = new T.MeshBasicMaterial({
    color: new T.Color(pal.scanCore),
    transparent: true,
    opacity: 0,
    blending: T.AdditiveBlending,
    depthWrite: false,
  });
  const scanHaloMat = new T.MeshBasicMaterial({
    color: new T.Color(pal.scanGlow),
    transparent: true,
    opacity: 0,
    blending: T.AdditiveBlending,
    depthWrite: false,
  });
  const scanEdgesCore = Array.from({ length: 4 }, () => new T.Mesh(_cylGeo, scanFrameMat));
  const scanEdgesGlow = Array.from({ length: 4 }, () => new T.Mesh(_cylGeo, scanHaloMat));
  scanEdgesCore.forEach(m => { m.renderOrder = 40; scanGroup.add(m); });
  scanEdgesGlow.forEach(m => { m.renderOrder = 39; scanGroup.add(m); });

  // Soft volumetric trailing prism shader along local -Z..+Z
  const volMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    uniforms: {
      uColor: { value: new T.Color(pal.scanGlow) },
      uCore: { value: new T.Color(pal.scanCore) },
      uOpacity: { value: 0 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uCore;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float trail = pow(clamp(1.0 - abs(vUv.x - 0.5) * 2.0, 0.0, 1.0), 1.85);
        float edgeHot = 0.45 + 0.55 * pow(abs(vUv.y - 0.5) * 2.0, 2.2);
        vec3 col = mix(uColor, uCore, pow(trail, 3.0) * 0.7);
        float a = trail * edgeHot * uOpacity * 0.42;
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const volTop = new T.Mesh(new T.PlaneGeometry(1.45, 1), volMat);
  volTop.rotation.set(Math.PI / 2, 0, Math.PI / 2);
  const volBot = new T.Mesh(new T.PlaneGeometry(1.45, 1), volMat);
  volBot.rotation.set(Math.PI / 2, 0, Math.PI / 2);
  const volL = new T.Mesh(new T.PlaneGeometry(1.45, 1), volMat);
  volL.rotation.y = Math.PI / 2;
  const volR = new T.Mesh(new T.PlaneGeometry(1.45, 1), volMat);
  volR.rotation.y = Math.PI / 2;
  const volSlicePlane = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.MeshBasicMaterial({
      color: new T.Color(pal.scanGlow),
      transparent: true, opacity: 0, side: T.DoubleSide,
      blending: T.AdditiveBlending, depthWrite: false,
    })
  );
  scanGroup.add(volTop, volBot, volL, volR, volSlicePlane);

  // Sparkling dust particles hovering strictly inside the tunnel, lit up dynamically by scanZ!
  const sparkCount = 48;
  const spBase = [];
  const spSeed = [];
  for (let i = 0; i < sparkCount; i++) {
    spBase.push((rng() - 0.5) * 0.90, (rng() - 0.5) * 0.88, rng());
    spSeed.push(rng() * 50);
  }
  const spGeo = new T.BufferGeometry();
  spGeo.setAttribute("position", new T.Float32BufferAttribute(spBase, 3));
  const spMat = new T.PointsMaterial({
    color: new T.Color(pal.scanCore),
    size: 0.09,
    transparent: true,
    opacity: 0,
    blending: T.AdditiveBlending,
    depthWrite: false,
  });
  const tunnelSparks = new T.Points(spGeo, spMat);
  tunnelSparks.renderOrder = 41;
  root.add(tunnelSparks);
  root.add(scanGroup);

  // ── Cross-Slice Non-Adjacent Piercing Filaments (U02-S05!) ──
  const defaultLinks = [
    { from: 0, to: Math.min(2, sliceCount - 1), yOff: 0.24, xOff: -0.22, delay: 0.00 },
    { from: Math.min(2, sliceCount - 1), to: sliceCount - 1, yOff: 0.24, xOff: 0.16, delay: 0.14 },
    { from: 0, to: Math.min(3, sliceCount - 1), yOff: -0.26, xOff: 0.18, delay: 0.22 },
    { from: sliceCount - 1, to: 1, yOff: 0.02, xOff: -0.06, delay: 0.34 },
    { from: 1, to: Math.max(0, sliceCount - 2), yOff: -0.14, xOff: -0.28, delay: 0.46 },
    { from: Math.max(0, sliceCount - 2), to: 0, yOff: 0.14, xOff: 0.28, delay: 0.56 },
  ];
  const linksCfg = (plan.crossLinks && plan.crossLinks.length > 0) ? plan.crossLinks : defaultLinks;
  const sparkTex = makeGlowDiscTexture(pal.filamentCore, pal.filamentTrail);
  const ringGeo = new T.RingGeometry(0.052, 0.080, 28);

  const filaments = linksCfg.map(lk => {
    const lineMat = new T.MeshBasicMaterial({
      color: new T.Color(pal.filamentTrail),
      transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false,
    });
    const headMat = new T.MeshBasicMaterial({
      color: new T.Color(pal.filamentCore),
      transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false,
    });
    const lineMesh = new T.Mesh(_cylGeo, lineMat);
    const headMesh = new T.Mesh(_cylGeo, headMat);
    const spSprite = new T.Sprite(new T.SpriteMaterial({
      map: sparkTex, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false,
    }));
    const ringA = new T.Mesh(ringGeo, new T.MeshBasicMaterial({
      color: new T.Color(pal.filamentCore), transparent: true, opacity: 0, side: T.DoubleSide,
      blending: T.AdditiveBlending, depthWrite: false,
    }));
    const ringB = new T.Mesh(ringGeo, new T.MeshBasicMaterial({
      color: new T.Color(pal.filamentCore), transparent: true, opacity: 0, side: T.DoubleSide,
      blending: T.AdditiveBlending, depthWrite: false,
    }));
    lineMesh.renderOrder = 36;
    headMesh.renderOrder = 38;
    spSprite.renderOrder = 42;
    ringA.renderOrder = 37;
    ringB.renderOrder = 37;
    root.add(lineMesh, headMesh, spSprite, ringA, ringB);
    return { cfg: lk, lineMesh, lineMat, headMesh, headMat, spSprite, ringA, ringB };
  });

  // Glowing bar-collapse beam shown strictly at the peak of Y-compression before axis burst
  const collapseBar = createDottedBeam(pal.axisLine, 84, true);
  collapseBar.mesh.renderOrder = 48;
  root.add(collapseBar.mesh);

  const vA = new T.Vector3();
  const vB = new T.Vector3();
  const vC = new T.Vector3();
  const vD = new T.Vector3();

  /**
   * Update entire card-to-tunnel-to-bar rig deterministically from normalized act drivers.
   * Returns `{ floorPulse: [x, z, strength] }` so the floor grid reacts physically!
   */
  function update(time, drv) {
    const {
      visible = true,
      fanU = 0,         // 0..1 fan cards rising in
      scanCardU = 0,    // 0..1 perimeter dot runner scanning selected cards
      toXrayU = 0,      // 0..1 solid fan -> X-ray stacked overlap frames
      snapCopperU = 0,  // 0..1 engraved copper intersection plate snaps in
      resolidU = 0,     // 0..1 cards recover matte obsidian fill before 3D explosion
      explodeU = 0,     // 0..1 2D overlap -> 3D exploded accordion slice tunnel
      scanBeamU = 0,    // 0..1 volumetric amber scanlight sweeps front->back
      scanPasses = 1,
      crossLinkU = 0,   // 0..1 non-adjacent piercing filaments shoot across slices
      collapseU = 0,    // 0..1 Y-axis compression -> razor-thin dotted bar
      globalOpacity = 1,
      tunnelRotationY = 0,
    } = drv;

    root.visible = visible && globalOpacity > 0.005;
    if (!root.visible) return { floorPulse: [0, 0, 0] };

    const spacing = vp.tunnelSpacing;
    const totalDepth = Math.max(0.01, (sliceCount - 1) * spacing);
    const frontCapOffset = 0.86 * outCubic(explodeU);

    // ── Collapse anticipation swell -> volume-preserving Y-axis compression ──
    let groupScaleY = 1.0;
    let groupScaleZ = 1.0;
    let groupScaleX = vp.cardScale;
    let barAlpha = 0.0;
    if (collapseU > 0) {
      if (collapseU < 0.16) {
        // Principle #2: Anticipation vertical swell before snapping flat!
        const q = Math.sin((collapseU / 0.16) * Math.PI);
        groupScaleY = 1.0 + q * 0.085;
        groupScaleZ = 1.0 - q * 0.03;
      } else {
        const q = inOutQuint(span(collapseU, 0.16, 0.78));
        groupScaleY = mix(1.0, 0.012, q);
        groupScaleZ = mix(1.0, 1.16, q);
        groupScaleX = vp.cardScale * mix(1.0, 0.10, smootherstep(span(collapseU, 0.35, 0.82)));
      }
      barAlpha = smoothstep(span(collapseU, 0.56, 0.78)) * (1 - smoothstep(span(collapseU, 0.88, 1.0)));
    }
    const contentFade = 1 - smoothstep(span(collapseU, 0.68, 0.84));
    root.scale.set(groupScaleX, groupScaleY * vp.cardScale, groupScaleZ * vp.cardScale);
    root.rotation.set(0, tunnelRotationY, 0);

    // ── Slice Z coordinates (centered around z=0 so camera orbit stays balanced) ──
    const sliceZ = [];
    for (let s = 0; s < sliceCount; s++) {
      // Staggered overlapping action during accordion explosion!
      const stag = sliceCount > 1 ? (s / (sliceCount - 1)) * 0.28 : 0;
      const su = overshootOut(span(explodeU, stag * 0.65, Math.min(1, 0.78 + stag * 0.65)), 0.72);
      const targetZ = (0.5 - (sliceCount > 1 ? s / (sliceCount - 1) : 0)) * totalDepth;
      const startZ = xrayOffsets[s].z;
      sliceZ.push(mix(startZ, targetZ, su));
    }

    // ── Volumetric scanlight position with magnetic detent at every slice! ──
    let scanActive = false;
    let scanZ = sliceZ[0] + frontCapOffset;
    let scanAlpha = 0;
    if (scanBeamU > 0.001 && scanBeamU < 0.999 && explodeU > 0.5) {
      scanActive = true;
      const zStart = sliceZ[0] + frontCapOffset * 0.92;
      const zEnd = sliceZ[sliceCount - 1] - 0.18;
      const stops = sliceZ.map(z => clamp((zStart - z) / Math.max(0.01, zStart - zEnd)));
      let passU = scanBeamU * scanPasses;
      const passIdx = Math.floor(passU);
      let frac = passU - passIdx;
      if (passIdx % 2 === 1) frac = 1 - frac;
      const warped = magneticDetent(frac, stops, 0.048, 0.56);
      scanZ = mix(zStart, zEnd, warped);
      const envIn = smoothstep(span(scanBeamU, 0.0, 0.07));
      const envOut = 1 - smoothstep(span(scanBeamU, 0.90, 1.0));
      scanAlpha = envIn * envOut * contentFade * globalOpacity;
    }

    // ── Update every card ──
    const toXrayEase = inOutQuint(toXrayU);
    const expEase = inOutCubic(explodeU);
    const frontCardCount = allCardsData.length;
    const focusOrder = [frontCardCount - 1, frontCardCount - 2, frontCardCount - 3, frontCardCount - 4];

    for (const item of cardObjs) {
      const { obj, idx, slot, fan } = item;
      const isSlice = slot >= 0;

      // 1) Parabolic wave entrance (Principle #7 Arcs + #5 Follow-Through rz spring!)
      const enterLocal = span(fanU, fan.enterDelay, fan.enterDelay + 0.40);
      const rise = outQuart(enterLocal);
      const afterStop = Math.max(0, enterLocal - 0.72) * 3.0;
      const rzFollow = springResidual(afterStop, 2.2, 5.5) * 0.045 * (idx % 2 === 0 ? 1 : -1);
      const breathY = microBreath(time, idx * 1.7, 0.032, 4.4);
      const breathRz = microBreath(time, idx * 2.3 + 5, 0.006, 5.6);

      // Recede earlier cards subtly as newer cards slap in front
      const pushUp = fanU > fan.enterDelay + 0.35
        ? smoothstep(span(fanU, fan.enterDelay + 0.35, 1.0)) * (1 - idx / Math.max(1, frontCardCount - 1)) * 0.22
        : 0;

      let px = fan.x + (1 - rise) * (idx % 2 === 0 ? -0.45 : 0.45);
      let py = mix(-4.85, fan.y + pushUp, rise) + arcOffset(enterLocal, 0.26) + breathY;
      let pz = fan.z - (1 - rise) * 0.45;
      let rx = fan.rx + (1 - rise) * 0.26;
      let ry = fan.ry;
      let rz = fan.rz + (1 - rise) * (idx % 2 === 0 ? -0.18 : 0.18) + rzFollow + breathRz;

      // 2) Perimeter dot-runner scan lock-on (with micro anticipation dip -> forward Z pop!)
      let runnerOp = 0;
      let runnerHead = 0;
      let runnerRev = 1;
      const fRank = focusOrder.indexOf(idx);
      if (scanCardU > 0 && fRank >= 0) {
        const startS = fRank * 0.16;
        const lu = span(scanCardU, startS, Math.min(1, startS + 0.62));
        if (lu > 0) {
          runnerOp = smoothstep(span(lu, 0, 0.14)) * (1 - smoothstep(span(toXrayU, 0.05, 0.42)));
          runnerHead = (lu * 1.65 + fRank * 0.27) % 1;
          runnerRev = outCubic(span(lu, 0, 0.48));
          // Principle #2 Anticipation dip before locking forward
          const pop = lu < 0.15
            ? -0.06 * Math.sin((lu / 0.15) * Math.PI)
            : 0.24 * outCubic(span(lu, 0.15, 0.45)) * (1 - toXrayEase);
          pz += pop * (fRank < 2 ? 1.0 : 0.55);
          rz *= mix(1, 0.85, smoothstep(span(lu, 0.1, 0.4)) * (1 - toXrayEase));
        }
      }

      let opacity = smoothstep(span(enterLocal, 0, 0.14)) * contentFade * globalOpacity;
      let dim = mix(fan.dim, 1.0, runnerOp * 0.85);
      let xray = 0;
      let solidAlpha = 1.0;
      let shadow = isSlice ? 0.55 * (1 - expEase) : 0.45;
      let scanFlare = 0;
      let holeActive = 0;
      let holeFlare = 0;

      // 3) Zero-hard-cut Fan -> X-Ray overlap transition
      if (toXrayU > 0) {
        if (!isSlice) {
          // Non-selected fan cards disperse outward and fade cleanly away
          const disp = inCubic(span(toXrayU, 0, 0.62));
          px += Math.sign(fan.x || 1) * disp * 1.4;
          py -= disp * 1.9;
          pz -= disp * 1.6;
          opacity *= (1 - disp);
        } else {
          const xo = xrayOffsets[slot];
          const stagX = (slot / Math.max(1, sliceCount - 1)) * 0.16;
          const lu = inOutQuint(span(toXrayU, stagX * 0.5, 0.86 + stagX * 0.14));
          px = mix(px, xo.x, lu);
          py = mix(py, xo.y, lu) + arcOffset(lu, 0.16 * (slot % 2 === 0 ? 1 : -1));
          pz = mix(pz, xo.z, lu);
          rx = mix(rx, 0, lu);
          ry = mix(ry, 0, lu);
          rz = mix(rz, 0, lu);
          const xrayPeel = smoothstep(span(toXrayU, 0.24, 0.72));
          xray = xrayPeel * (1 - smoothstep(resolidU));
          dim = mix(dim, slot === 0 ? 1.0 : 0.88, lu);
          // 4) Accordion 3D slice explosion
          if (explodeU > 0) {
            px = mix(px, 0, expEase);
            py = mix(py, 0, expEase) + microBreath(time, slot * 1.9 + 11, 0.024, 3.8) * expEase;
            pz = sliceZ[slot];
            // Re-solidified obsidian slices become slightly translucent inside the glass aperture
            solidAlpha = mix(1.0, 0.92, expEase);
            dim = mix(dim, mix(1.0, 0.84, slot / Math.max(1, sliceCount - 1)), expEase);
            holeActive = smoothstep(span(explodeU, 0.15, 0.75));
          }
        }
      }

      // 5) Real physical scanlight intersection excitation!
      if (isSlice && scanActive) {
        const dz = Math.abs(sliceZ[slot] - scanZ);
        const hit = Math.exp(-(dz * dz) / 0.22);
        scanFlare = hit * scanAlpha;
        holeFlare = Math.pow(hit, 0.72) * 1.35 * scanAlpha;
        // Subtle tactile micro-tremor along Y as energy frame cuts through slice
        py += Math.sin(dz * 28.0) * hit * 0.018 * scanAlpha;
        dim = Math.min(1.28, dim + hit * 0.34 * scanAlpha);
      }

      const suppressCenter = (isSlice && slot === 0)
        ? smoothstep(span(snapCopperU, 0.0, 0.24)) * (1 - smoothstep(span(explodeU, 0.04, 0.34)))
        : (isSlice && slot === 1)
          ? Math.sin(clamp(resolidU) * Math.PI) * (1 - smoothstep(span(explodeU, 0.05, 0.30))) * 0.72
          : 0;

      obj.group.position.set(px, py, pz);
      obj.group.rotation.set(rx, ry, rz);
      obj.setState({
        opacity,
        dim,
        xray,
        solidAlpha,
        shadow,
        runnerOpacity: runnerOp,
        runnerHead,
        runnerReveal: runnerRev,
        scanFlare,
        holeActive,
        holeFlare,
        holeRect: holeUV,
        suppressCenter,
        renderOrder: isSlice ? (20 - slot) : idx * 0.5,
      });
    }

    // ── Engraved Copper Intersection Plate & Extruded 3D Corridor ──
    const plateIn = snapCopperU > 0 ? smoothstep(span(snapCopperU, 0, 0.28)) : 0;
    const plateWave = snapCopperU > 0 ? springResidual(Math.max(0, snapCopperU - 0.14) * 2.2, 2.8, 7.0) : 0;
    const [sqX, sqY] = squashStretch(plateWave, 0.09);

    const curPlateX = mix(overlap.x, tunnelLocalX, expEase);
    const curPlateY = mix(overlap.y, tunnelLocalY, expEase);
    const curPlateW = mix(overlap.w, tunnelW, expEase);
    const curPlateH = mix(overlap.h, tunnelH, expEase);
    const frontZ = sliceZ[0] + CARD_DEPTH * 0.5 + 0.03 + frontCapOffset;
    const backZ = sliceZ[sliceCount - 1] - 0.05;

    plateMesh.visible = plateIn > 0.005 && contentFade > 0.01;
    plateMat.opacity = plateIn * contentFade * globalOpacity * mix(1.0, 0.96, expEase);
    plateMesh.position.set(curPlateX, curPlateY, frontZ);
    plateMesh.scale.set(
      curPlateW * mix(0.88, 1.0, outExpo(span(snapCopperU, 0, 0.35))) * sqX,
      curPlateH * mix(0.88, 1.0, outExpo(span(snapCopperU, 0, 0.35))) * sqY,
      1
    );

    // Corner locking caliper brackets briefly flash & grip during copper snap!
    const calOp = smoothstep(span(snapCopperU, 0, 0.18)) * (1 - smoothstep(span(snapCopperU, 0.55, 0.98))) * (1 - expEase);
    caliperGroup.visible = calOp > 0.01;
    if (caliperGroup.visible) {
      caliperMat.opacity = calOp * 0.95 * globalOpacity;
      const spread = mix(0.32, 0.03, outExpo(span(snapCopperU, 0, 0.45)));
      const hw = curPlateW * 0.5 + spread;
      const hh = curPlateH * 0.5 + spread;
      const cl = 0.24;
      const cz = frontZ + 0.025;
      const segs = [
        [[-hw, hh], [-hw + cl, hh]], [[-hw, hh], [-hw, hh - cl]],
        [[hw, hh], [hw - cl, hh]], [[hw, hh], [hw, hh - cl]],
        [[-hw, -hh], [-hw + cl, -hh]], [[-hw, -hh], [-hw, -hh + cl]],
        [[hw, -hh], [hw - cl, -hh]], [[hw, -hh], [hw, -hh + cl]],
      ];
      segs.forEach(([p0, p1], k) => {
        placeTube(calipers[k], vA.set(curPlateX + p0[0], curPlateY + p0[1], cz), vB.set(curPlateX + p1[0], curPlateY + p1[1], cz), 0.016);
      });
    }

    // 3D Tunnel walls & 4 longitudinal dotted rails
    const tunOp = smoothstep(span(explodeU, 0.08, 0.52)) * contentFade * globalOpacity;
    const tunLen = Math.max(0.01, frontZ - backZ);
    const tunMidZ = (frontZ + backZ) * 0.5;
    wallGroup.visible = tunOp > 0.005;
    if (wallGroup.visible) {
      wallMat.opacity = tunOp * (0.11 + scanAlpha * 0.045);
      wallTop.position.set(curPlateX, curPlateY + curPlateH * 0.5, tunMidZ);
      wallTop.scale.set(curPlateW, tunLen, 1);
      wallBot.position.set(curPlateX, curPlateY - curPlateH * 0.5, tunMidZ);
      wallBot.scale.set(curPlateW, tunLen, 1);
      wallLeft.position.set(curPlateX - curPlateW * 0.5, curPlateY, tunMidZ);
      wallLeft.scale.set(tunLen, curPlateH, 1);
      wallRight.position.set(curPlateX + curPlateW * 0.5, curPlateY, tunMidZ);
      wallRight.scale.set(tunLen, curPlateH, 1);
    }

    const hw = curPlateW * 0.5, hh = curPlateH * 0.5;
    const corners = [[-hw, hh], [hw, hh], [hw, -hh], [-hw, -hh]];
    for (let i = 0; i < 4; i++) {
      const [cx, cy] = corners[i];
      const rail = corridorRails[i];
      rail.mat.uniforms.uOpacity.value = tunOp * (0.72 + scanAlpha * 0.22);
      rail.mat.uniforms.uPhase.value = time * 0.08;
      rail.mat.uniforms.uHot.value = scanAlpha * 0.5;
      placeTube(rail.mesh, vA.set(curPlateX + cx, curPlateY + cy, frontZ), vB.set(curPlateX + cx, curPlateY + cy, backZ), 0.014);

      const [nx, ny] = corners[(i + 1) % 4];
      const cap = backCapEdges[i];
      cap.mat.uniforms.uOpacity.value = tunOp * 0.55;
      placeTube(cap.mesh, vA.set(curPlateX + cx, curPlateY + cy, backZ), vB.set(curPlateX + nx, curPlateY + ny, backZ), 0.012);
    }

    // ── Volumetric Scanlight Prism ──
    scanGroup.visible = scanActive && scanAlpha > 0.008;
    if (scanGroup.visible) {
      scanFrameMat.opacity = scanAlpha * 0.98;
      scanHaloMat.opacity = scanAlpha * 0.55;
      volMat.uniforms.uOpacity.value = scanAlpha;
      volSlicePlane.material.opacity = scanAlpha * 0.16;
      scanGroup.position.set(curPlateX, curPlateY, scanZ);
      for (let i = 0; i < 4; i++) {
        const [x0, y0] = corners[i];
        const [x1, y1] = corners[(i + 1) % 4];
        placeTube(scanEdgesCore[i], vA.set(x0, y0, 0), vB.set(x1, y1, 0), 0.028);
        placeTube(scanEdgesGlow[i], vA.set(x0, y0, 0), vB.set(x1, y1, 0), 0.072);
      }
      volTop.position.set(0, hh, 0); volTop.scale.set(1, curPlateW, 1);
      volBot.position.set(0, -hh, 0); volBot.scale.set(1, curPlateW, 1);
      volL.position.set(-hw, 0, 0); volL.scale.set(1, curPlateH, 1);
      volR.position.set(hw, 0, 0); volR.scale.set(1, curPlateH, 1);
      volSlicePlane.scale.set(curPlateW, curPlateH, 1);
    }

    // Tunnel internal floating spark motes illuminated by scan beam or cross-links
    const spOp = Math.max(scanAlpha * 0.85, smoothstep(span(crossLinkU, 0, 0.2)) * 0.35 * contentFade) * tunOp;
    tunnelSparks.visible = spOp > 0.01;
    if (tunnelSparks.visible) {
      spMat.opacity = spOp;
      const arr = spGeo.attributes.position.array;
      for (let i = 0; i < sparkCount; i++) {
        const bx = spBase[i * 3], by = spBase[i * 3 + 1], bz = spBase[i * 3 + 2];
        const sd = spSeed[i];
        const wz = scanActive
          ? clamp(scanZ + (bz - 0.5) * 3.0, backZ, frontZ)
          : mix(backZ, frontZ, (bz + time * 0.04) % 1);
        arr[i * 3] = curPlateX + bx * curPlateW * 0.88 + Math.sin(time * 1.4 + sd) * 0.06;
        arr[i * 3 + 1] = curPlateY + by * curPlateH * 0.88 + Math.cos(time * 1.1 + sd) * 0.06;
        arr[i * 3 + 2] = wz;
      }
      spGeo.attributes.position.needsUpdate = true;
    }

    // ── Non-Adjacent Piercing Cross-Slice Filaments (wait cleanly for scanlight glow budget!) ──
    for (let i = 0; i < filaments.length; i++) {
      const f = filaments[i];
      const { from, to, yOff = 0, xOff = 0, delay = 0 } = f.cfg;
      const sA = clamp(from, 0, sliceCount - 1);
      const sB = clamp(to, 0, sliceCount - 1);
      const lu = span(crossLinkU, delay, Math.min(1, delay + 0.42));
      const vis = lu > 0.005 && contentFade > 0.02 && explodeU > 0.5;
      f.lineMesh.visible = vis;
      f.headMesh.visible = vis;
      f.spSprite.visible = vis;
      f.ringA.visible = vis;
      f.ringB.visible = vis;
      if (!vis) continue;

      const prog = outCubic(lu);
      const pAx = curPlateX + xOff * curPlateW * 0.72;
      const pAy = curPlateY + yOff * curPlateH * 0.72;
      const pBx = curPlateX + (xOff * -0.55) * curPlateW * 0.72;
      const pBy = curPlateY + (yOff + (i % 2 === 0 ? -0.16 : 0.16)) * curPlateH * 0.58;
      vA.set(pAx, pAy, sliceZ[sA]);
      vB.set(pBx, pBy, sliceZ[sB]);
      vC.lerpVectors(vA, vB, prog);
      vD.lerpVectors(vA, vB, Math.max(0, prog - 0.22));

      const fadeAll = contentFade * globalOpacity;
      // After reaching target, settle to crisp thin persistent luminous filament!
      const arrived = span(lu, 0.80, 1.0);
      f.lineMat.opacity = mix(0.92, 0.72, arrived) * fadeAll;
      placeTube(f.lineMesh, vA, vC, 0.015);

      // Comet hot needle tip + cycling subtle pulse after landing
      const headOp = (1 - smoothstep(arrived)) * 0.98 * fadeAll;
      if (headOp > 0.01) {
        f.headMat.opacity = headOp;
        placeTube(f.headMesh, vD, vC, 0.026);
        f.spSprite.position.copy(vC);
        f.spSprite.scale.setScalar(0.38);
        f.spSprite.material.opacity = headOp;
      } else {
        // Gentle persistent traveling micro-spark so holding never dies!
        const pulseU = (time * 0.62 + i * 0.29) % 1;
        vC.lerpVectors(vA, vB, pulseU);
        vD.lerpVectors(vA, vB, Math.max(0, pulseU - 0.16));
        const pEnv = Math.sin(pulseU * Math.PI) * 0.82 * fadeAll;
        f.headMat.opacity = pEnv;
        placeTube(f.headMesh, vD, vC, 0.021);
        f.spSprite.position.copy(vC);
        f.spSprite.scale.setScalar(0.28);
        f.spSprite.material.opacity = pEnv;
      }

      // Pierced slice glowing micro-rings at endpoints
      const rA = smoothstep(span(lu, 0, 0.18));
      f.ringA.position.copy(vA);
      f.ringA.position.z += 0.035;
      f.ringA.scale.setScalar(mix(0.5, 1.35, rA));
      f.ringA.material.opacity = mix(0.98, 0.62, arrived) * rA * fadeAll;

      const rB = smoothstep(span(lu, 0.84, 1.0));
      f.ringB.visible = rB > 0.01;
      f.ringB.position.copy(vB);
      f.ringB.position.z += 0.035;
      f.ringB.scale.setScalar(mix(2.1, 1.25, outCubic(rB)));
      f.ringB.material.opacity = rB * (0.68 + 0.30 * (1 - rB)) * fadeAll;
    }

    // ── Razor-thin Glowing Dotted Collapse Bar (bridges smoothly into Constellation X-Axis!) ──
    collapseBar.mesh.visible = barAlpha > 0.005;
    if (collapseBar.mesh.visible) {
      // Counteract parent's Y collapse so the luminous dot bar stays razor-crisp!
      const invY = 1 / Math.max(0.012, groupScaleY);
      const invX = 1 / Math.max(0.10, groupScaleX / vp.cardScale);
      collapseBar.mat.uniforms.uOpacity.value = barAlpha * globalOpacity;
      collapseBar.mat.uniforms.uHot.value = 0.85;
      placeTube(collapseBar.mesh, vA.set(0, 0, frontZ + 0.35), vB.set(0, 0, backZ - 0.35), 0.022);
      collapseBar.mesh.scale.x *= invX;
      collapseBar.mesh.scale.z *= Math.min(4.0, invY * 0.05);
    }

    // Localized floor grid bounce pulse under scanlight beam
    const pulseZ = scanActive ? scanZ * vp.cardScale : 0;
    const pulseStr = scanActive ? scanAlpha * 0.85 : tunOp * 0.25;
    return { floorPulse: [0, pulseZ, pulseStr] };
  }

  return { root, update, sliceCount, totalDepth: (sliceCount - 1) * vp.tunnelSpacing };
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * COMPONENT B: 3D Cartesian / Radial Constellation Graph Rig
 * ═══════════════════════════════════════════════════════════════════════════
 * Handles acts:
 *   - morph_axes    (X/Y/Z dotted axes burst from origin + 6x6 grid OR radial polar rings)
 *   - scatter_nodes (3-segment orthogonal L-path coordinate locators + drop-stems + ripples)
 *   - weave_network (bright comet-needle shots settling into Tier-2 recessed web filaments)
 *   - trace_path    (non-path dim down + unique blazing primary path + cycling comet pulses)
 *   - HUD overlay   (1:1 native-resolution anti-overlap crisp screen-space labels!)
 */
export function createConstellationRig(plan, pal, vp) {
  const root = new T.Group();
  const gCfg = plan.graph;
  const style = gCfg.gridStyle || "cartesian"; // "cartesian" | "radial"
  const sx = vp.graphScaleX, sy = vp.graphScaleY, sz = vp.graphScaleZ;
  const axLen = 5.4;
  const axisXLen = axLen * sx;
  const axisYLen = 3.55 * sy;
  const axisZLen = axLen * sz;

  // ── 3 Dotted Principal Axes (X, Y-up, Z) + sleek cone arrowheads ──
  const axisXPos = createDottedBeam(pal.axisLine, 46, true);
  const axisXNeg = createDottedBeam(pal.axisLine, 46, true);
  const axisYPos = createDottedBeam(pal.axisLine, 34, true);
  const axisYNeg = createDottedBeam(pal.axisLine, 34, true);
  const axisZPos = createDottedBeam(pal.axisLine, 46, true);
  const axisZNeg = createDottedBeam(pal.axisLine, 46, true);
  const allAxes = [axisXPos, axisXNeg, axisYPos, axisYNeg, axisZPos, axisZNeg];
  allAxes.forEach(a => { a.mesh.renderOrder = 10; root.add(a.mesh); });

  const coneGeo = new T.ConeGeometry(0.055, 0.18, 8);
  const coneMat = new T.MeshBasicMaterial({ color: new T.Color(pal.axisLine), transparent: true, opacity: 0 });
  const tipX = new T.Mesh(coneGeo, coneMat); tipX.rotation.z = -Math.PI / 2;
  const tipY = new T.Mesh(coneGeo, coneMat);
  const tipZ = new T.Mesh(coneGeo, coneMat); tipZ.rotation.x = Math.PI / 2;
  root.add(tipX, tipY, tipZ);

  // Origin flash burst sprite
  const glowTex = makeGlowDiscTexture(pal.nodeCore, pal.nodeHalo);
  const pathGlowTex = makeGlowDiscTexture(pal.pathCore, pal.pathGlow);
  const originFlash = new T.Sprite(new T.SpriteMaterial({
    map: pathGlowTex, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false,
  }));
  originFlash.renderOrder = 50;
  root.add(originFlash);

  // ── Reference Plane Wireframe Grid (6x6 Cartesian OR Concentric Polar Rings!) ──
  const refGridLines = [];
  const gridHalfX = 3.9 * sx;
  const gridHalfZ = 3.9 * sz;
  if (style === "radial") {
    // 4 concentric architectural dashed circles + 12 radial spokes
    for (let rIdx = 1; rIdx <= 4; rIdx++) {
      const rr = (rIdx / 4) * Math.min(gridHalfX, gridHalfZ) * 1.08;
      const pts = [];
      const segs = 96;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * TAU;
        pts.push(new T.Vector3(Math.cos(a) * rr, 0, Math.sin(a) * rr));
      }
      const geo = new T.BufferGeometry().setFromPoints(pts);
      const mat = new T.LineBasicMaterial({
        color: new T.Color(rIdx === 4 ? pal.gridInner : pal.gridMajor),
        transparent: true, opacity: 0,
      });
      const line = new T.Line(geo, mat);
      root.add(line);
      refGridLines.push({ line, mat, ringFrac: rIdx / 4 });
    }
    for (let s = 0; s < 12; s++) {
      const a = (s / 12) * TAU;
      const rr = Math.min(gridHalfX, gridHalfZ) * 1.08;
      const geo = new T.BufferGeometry().setFromPoints([
        new T.Vector3(0, 0, 0),
        new T.Vector3(Math.cos(a) * rr, 0, Math.sin(a) * rr),
      ]);
      const mat = new T.LineBasicMaterial({ color: new T.Color(pal.gridMajor), transparent: true, opacity: 0 });
      const line = new T.Line(geo, mat);
      root.add(line);
      refGridLines.push({ line, mat, ringFrac: 0.25 + (s % 3) * 0.2 });
    }
  } else {
    const divs = 6;
    for (let i = -divs / 2; i <= divs / 2; i++) {
      if (i === 0) continue;
      const frac = i / (divs / 2);
      const distF = Math.abs(frac);
      const col = Math.abs(i) === divs / 2 ? pal.gridInner : pal.gridMajor;
      const gx = new T.BufferGeometry().setFromPoints([
        new T.Vector3(-gridHalfX, 0, frac * gridHalfZ),
        new T.Vector3(gridHalfX, 0, frac * gridHalfZ),
      ]);
      const gz = new T.BufferGeometry().setFromPoints([
        new T.Vector3(frac * gridHalfX, 0, -gridHalfZ),
        new T.Vector3(frac * gridHalfX, 0, gridHalfZ),
      ]);
      const mx = new T.LineBasicMaterial({ color: new T.Color(col), transparent: true, opacity: 0 });
      const mz = new T.LineBasicMaterial({ color: new T.Color(col), transparent: true, opacity: 0 });
      const lx = new T.Line(gx, mx);
      const lz = new T.Line(gz, mz);
      root.add(lx, lz);
      refGridLines.push({ line: lx, mat: mx, ringFrac: distF });
      refGridLines.push({ line: lz, mat: mz, ringFrac: distF });
    }
  }

  // ── 3D Nodes + Orthogonal L-Path Coordinate Locators + Vertical Drop-Stems + Floor Crosshairs ──
  const sphereGeo = new T.SphereGeometry(1, 14, 14);
  const rippleGeo = new T.RingGeometry(0.94, 1.0, 48);
  const pathSet = new Set(gCfg.primaryPath || []);
  const altPathSet = new Set(gCfg.secondaryPath || []);
  const nodesMap = new Map();

  const nodeObjs = gCfg.nodes.map((nd, i) => {
    const pos = new T.Vector3(nd.pos[0] * sx, nd.pos[1] * sy, nd.pos[2] * sz);
    const floorPos = new T.Vector3(pos.x, 0, pos.z);
    const isHero = pathSet.has(nd.id);
    const isAlt = altPathSet.has(nd.id);

    // Core incandescent sphere + soft radial halo sprite + expanding arrival ripple ring
    const coreMat = new T.MeshBasicMaterial({
      color: new T.Color(pal.nodeCore), transparent: true, opacity: 0,
    });
    const core = new T.Mesh(sphereGeo, coreMat);
    core.renderOrder = 32;
    const halo = new T.Sprite(new T.SpriteMaterial({
      map: isHero ? pathGlowTex : glowTex,
      transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false,
    }));
    halo.renderOrder = 30;
    const rippleMat = new T.MeshBasicMaterial({
      color: new T.Color(isHero ? pal.pathGlow : pal.nodeHalo),
      transparent: true, opacity: 0, side: T.DoubleSide, blending: T.AdditiveBlending, depthWrite: false,
    });
    const ripple = new T.Mesh(rippleGeo, rippleMat);
    ripple.renderOrder = 29;

    // Subtle vertical drop-stem to XZ reference plane + micro crosshair foot anchor (+)
    const stem = createDottedBeam(pal.dropStem, Math.max(8, Math.round(Math.abs(pos.y) * 9)), false);
    stem.mesh.renderOrder = 6;
    const chMat = new T.LineBasicMaterial({ color: new T.Color(pal.dropStem), transparent: true, opacity: 0 });
    const chGeo = new T.BufferGeometry().setFromPoints([
      new T.Vector3(pos.x - 0.11, 0.005, pos.z), new T.Vector3(pos.x + 0.11, 0.005, pos.z),
      new T.Vector3(pos.x, 0.005, pos.z - 0.11), new T.Vector3(pos.x, 0.005, pos.z + 0.11),
    ]);
    const crosshair = new T.LineSegments(chGeo, chMat);
    crosshair.renderOrder = 6;

    // 3-segment orthogonal L-path coordinate locator cursor (signature detail from Video 07 U03!)
    const locMat = new T.MeshBasicMaterial({
      color: new T.Color(pal.locator), transparent: true, opacity: 0,
      blending: T.AdditiveBlending, depthWrite: false,
    });
    const locSegs = [new T.Mesh(_cylGeo, locMat), new T.Mesh(_cylGeo, locMat), new T.Mesh(_cylGeo, locMat)];
    locSegs.forEach(m => { m.renderOrder = 35; root.add(m); });

    root.add(stem.mesh, crosshair, ripple, halo, core);

    // Non-linear arrival schedule: first 3 nodes deliberate & calm, remaining accelerate;
    // capped <= 0.78 so every node's birth ripple completes cleanly before nodesU hits 1.0!
    const total = Math.max(1, gCfg.nodes.length);
    const arrivalFrac = i < 3
      ? i * 0.125
      : 0.32 + ((i - 3) / Math.max(1, total - 3)) * 0.46;

    const entry = {
      data: nd, idx: i, pos, floorPos, isHero, isAlt, arrivalFrac,
      core, coreMat, halo, ripple, rippleMat, stem, crosshair, chMat, locSegs, locMat,
      hitBoost: 0,
      pathLit: 0,
      visAlpha: 0,
    };
    nodesMap.set(nd.id, entry);
    return entry;
  });

  // ── Secondary Structural Web Edges (shoot bright comet -> settle dim Tier-2 filament!) ──
  const webObjs = (gCfg.edges || []).map((e, i) => {
    const a = nodesMap.get(e[0]);
    const b = nodesMap.get(e[1]);
    if (!a || !b) return null;
    const lineGeo = new T.BufferGeometry().setFromPoints([a.pos.clone(), a.pos.clone()]);
    const lineMat = new T.LineBasicMaterial({
      color: new T.Color(pal.webEdge), transparent: true, opacity: 0, depthWrite: false,
    });
    const line = new T.Line(lineGeo, lineMat);
    line.renderOrder = 14;
    const headMat = new T.MeshBasicMaterial({
      color: new T.Color(pal.locator), transparent: true, opacity: 0,
      blending: T.AdditiveBlending, depthWrite: false,
    });
    const head = new T.Mesh(_cylGeo, headMat);
    head.renderOrder = 28;
    root.add(line, head);
    return { a, b, idx: i, line, lineGeo, lineMat, head, headMat };
  }).filter(Boolean);

  // ── Primary Hero Reasoning Path (real 3D glowing tube + traveling relay comet pulses!) ──
  function buildPathSegs(ids, coreHex, glowHex, isAlt = false) {
    const segs = [];
    for (let i = 0; i < (ids?.length || 0) - 1; i++) {
      const a = nodesMap.get(ids[i]);
      const b = nodesMap.get(ids[i + 1]);
      if (!a || !b) continue;
      const coreMat = new T.MeshBasicMaterial({
        color: new T.Color(coreHex), transparent: true, opacity: 0,
        blending: T.AdditiveBlending, depthWrite: false,
      });
      const glowMat = new T.MeshBasicMaterial({
        color: new T.Color(glowHex), transparent: true, opacity: 0,
        blending: T.AdditiveBlending, depthWrite: false,
      });
      const pulseMat = new T.MeshBasicMaterial({
        color: new T.Color("#ffffff"), transparent: true, opacity: 0,
        blending: T.AdditiveBlending, depthWrite: false,
      });
      const coreMesh = new T.Mesh(_cylGeo, coreMat);
      const glowMesh = new T.Mesh(_cylGeo, glowMat);
      const pulseMesh = new T.Mesh(_cylGeo, pulseMat);
      const spark = new T.Sprite(new T.SpriteMaterial({
        map: pathGlowTex, transparent: true, opacity: 0,
        blending: T.AdditiveBlending, depthWrite: false,
      }));
      coreMesh.renderOrder = isAlt ? 24 : 33;
      glowMesh.renderOrder = isAlt ? 23 : 32;
      pulseMesh.renderOrder = 39;
      spark.renderOrder = 44;
      root.add(glowMesh, coreMesh, pulseMesh, spark);
      segs.push({ a, b, idx: i, coreMesh, coreMat, glowMesh, glowMat, pulseMesh, pulseMat, spark, isAlt });
    }
    return segs;
  }
  const primarySegs = buildPathSegs(gCfg.primaryPath || [], pal.pathCore, pal.pathGlow, false);
  const secondarySegs = buildPathSegs(gCfg.secondaryPath || [], pal.altPath, pal.altPath, true);

  const p0 = new T.Vector3(), p1 = new T.Vector3(), p2 = new T.Vector3(), p3 = new T.Vector3();
  const tmpProj = new T.Vector3();

  function update(time, drv, camera) {
    const {
      visible = true,
      axesU = 0,       // 0..1 XYZ burst & reference grid unfurl
      nodesU = 0,      // 0..1 orthogonal L-path locators -> nodes materialize
      webU = 0,        // 0..1 comet needles weave secondary web
      pathU = 0,       // 0..1 hero primary path ignites hop-by-hop + non-path dims
      holdU = 0,       // 0..1 final breathing hold with looping relay pulse
      globalOpacity = 1,
    } = drv;

    root.visible = visible && globalOpacity > 0.005;
    if (!root.visible) return { labelItems: [], axisLabels: [] };

    // 1) Bursting Dotted Axes X / Y / Z
    const xExt = outExpo(span(axesU, 0.0, 0.36));
    const yzExt = outExpo(span(axesU, 0.06, 0.56));
    const axOp = smoothstep(span(axesU, 0.0, 0.14)) * globalOpacity * mix(0.86, 0.58, smoothstep(pathU));

    const setAx = (beam, endVec, ext) => {
      beam.mat.uniforms.uOpacity.value = axOp;
      beam.mat.uniforms.uHot.value = (1 - ext) * 0.9;
      beam.mat.uniforms.uPhase.value = time * 0.025;
      placeTube(beam.mesh, p0.set(0, 0, 0), p1.copy(endVec).multiplyScalar(Math.max(0.001, ext)), 0.014);
    };
    setAx(axisXPos, p2.set(axisXLen, 0, 0), xExt);
    setAx(axisXNeg, p2.set(-axisXLen, 0, 0), xExt);
    setAx(axisYPos, p2.set(0, axisYLen, 0), yzExt);
    setAx(axisYNeg, p2.set(0, -axisYLen, 0), yzExt);
    setAx(axisZPos, p2.set(0, 0, axisZLen), yzExt);
    setAx(axisZNeg, p2.set(0, 0, -axisZLen), yzExt);

    coneMat.opacity = smoothstep(span(axesU, 0.30, 0.58)) * axOp;
    tipX.visible = coneMat.opacity > 0.01; tipX.position.set(axisXLen * xExt, 0, 0);
    tipY.visible = coneMat.opacity > 0.01; tipY.position.set(0, axisYLen * yzExt, 0);
    tipZ.visible = coneMat.opacity > 0.01; tipZ.position.set(0, 0, axisZLen * yzExt);

    // Origin crisp burst flash right when Y/Z snap out
    const flashEnv = Math.sin(span(axesU, 0.02, 0.32) * Math.PI);
    originFlash.visible = flashEnv > 0.01;
    originFlash.material.opacity = flashEnv * 0.95 * globalOpacity;
    originFlash.scale.setScalar(mix(0.3, 1.85, outExpo(span(axesU, 0.02, 0.32))));

    // Reference wireframe plane grid unfurls outward radially
    const gridDim = mix(0.62, 0.34, smoothstep(pathU));
    for (const gl of refGridLines) {
      const lu = smoothstep(span(axesU, 0.18 + gl.ringFrac * 0.28, 0.58 + gl.ringFrac * 0.34));
      gl.mat.opacity = lu * gridDim * globalOpacity;
      gl.line.visible = gl.mat.opacity > 0.004;
    }

    // Reset per-frame node boost accumulators (strictly stateless!)
    for (const nd of nodeObjs) { nd.hitBoost = 0; nd.pathLit = 0; }

    // 2) Secondary Structural Web Edges (Comet Shot -> Recessed Crisp Tier-2 Filament!)
    const totalWeb = Math.max(1, webObjs.length);
    const webDimFactor = mix(1.0, 0.52, smoothstep(span(pathU, 0.05, 0.72)));
    for (const w of webObjs) {
      const startW = (w.idx / totalWeb) * 0.72;
      const lu = span(webU, startW, Math.min(1, startW + 0.32));
      if (lu <= 0.004) {
        w.line.visible = false;
        w.head.visible = false;
        continue;
      }
      const prog = outQuart(lu);
      const posArr = w.lineGeo.attributes.position.array;
      p1.lerpVectors(w.a.pos, w.b.pos, prog);
      posArr[0] = w.a.pos.x; posArr[1] = w.a.pos.y; posArr[2] = w.a.pos.z;
      posArr[3] = p1.x; posArr[4] = p1.y; posArr[5] = p1.z;
      w.lineGeo.attributes.position.needsUpdate = true;

      const settled = smoothstep(span(lu, 0.75, 1.0));
      w.line.visible = true;
      w.lineMat.opacity = mix(0.84, 0.56, settled) * webDimFactor * globalOpacity;

      // Bright flying white comet needle head while streaking!
      const tailProg = Math.max(0, prog - 0.22);
      p0.lerpVectors(w.a.pos, w.b.pos, tailProg);
      const hOp = (1 - settled) * 0.94 * globalOpacity;
      w.headMat.opacity = hOp;
      if (hOp > 0.01) placeTube(w.head, p0, p1, 0.015);
      else w.head.visible = false;

      // Flash target node right on impact!
      if (lu > 0.78 && lu < 1.0) {
        w.b.hitBoost = Math.max(w.b.hitBoost, Math.sin(span(lu, 0.78, 1.0) * Math.PI) * 0.65);
      }
    }

    // 3) Primary Hero Reasoning Path (refined hairline brilliance + traveling relay comet!)
    const updatePath = (segs, pU, isAlt) => {
      const n = segs.length;
      if (n === 0 || pU <= 0.002) {
        segs.forEach(s => { s.coreMesh.visible = s.glowMesh.visible = s.pulseMesh.visible = s.spark.visible = false; });
        return;
      }
      // Looping relay comet index once path completes (keeps hold frames vividly alive!)
      const loopPos = ((time * (isAlt ? 0.52 : 0.72)) % (n + 0.6));
      for (let i = 0; i < n; i++) {
        const s = segs[i];
        const segStart = (i / n) * 0.86;
        const segEnd = ((i + 1) / n) * 0.86 + 0.08;
        const lu = span(pU, segStart, Math.min(1, segEnd));
        if (lu <= 0.004) {
          s.coreMesh.visible = s.glowMesh.visible = s.pulseMesh.visible = s.spark.visible = false;
          continue;
        }
        const prog = outCubic(lu);
        p1.lerpVectors(s.a.pos, s.b.pos, prog);
        const coreR = isAlt ? 0.012 : 0.0165;
        const glowR = isAlt ? 0.026 : 0.036;
        const opMul = (isAlt ? 0.76 : 0.94) * globalOpacity;
        s.coreMat.opacity = 0.92 * opMul;
        s.glowMat.opacity = 0.24 * opMul;
        placeTube(s.coreMesh, s.a.pos, p1, coreR);
        placeTube(s.glowMesh, s.a.pos, p1, glowR);

        // Light up start & reached end nodes
        s.a.pathLit = Math.max(s.a.pathLit, isAlt ? 0.58 : 1.0);
        if (prog > 0.88) {
          s.b.pathLit = Math.max(s.b.pathLit, smoothstep(span(prog, 0.88, 1.0)) * (isAlt ? 0.58 : 1.0));
        }

        // Comet spark head during initial draw OR looping relay pulse in hold phase
        if (lu < 0.98) {
          p0.lerpVectors(s.a.pos, s.b.pos, Math.max(0, prog - 0.26));
          s.pulseMat.opacity = 0.96 * opMul;
          placeTube(s.pulseMesh, p0, p1, coreR * 1.45);
          s.spark.visible = true;
          s.spark.position.copy(p1);
          s.spark.scale.setScalar(isAlt ? 0.28 : 0.40);
          s.spark.material.opacity = 0.92 * opMul;
        } else if (holdU > 0 || pU > 0.88) {
          const localP = loopPos - i;
          if (localP >= 0 && localP <= 1.25) {
            const headP = clamp(localP);
            const tailP = clamp(localP - 0.30);
            p0.lerpVectors(s.a.pos, s.b.pos, tailP);
            p1.lerpVectors(s.a.pos, s.b.pos, headP);
            const env = Math.sin(clamp(localP / 1.25) * Math.PI);
            s.pulseMat.opacity = env * 0.92 * opMul;
            placeTube(s.pulseMesh, p0, p1, coreR * 1.42);
            s.spark.visible = env > 0.05;
            s.spark.position.copy(p1);
            s.spark.scale.setScalar(0.28 * env + 0.12);
            s.spark.material.opacity = env * 0.82 * opMul;
          } else {
            s.pulseMesh.visible = false;
            s.spark.visible = false;
          }
        } else {
          s.pulseMesh.visible = false;
          s.spark.visible = false;
        }
      }
    };
    updatePath(primarySegs, pathU, false);
    if (secondarySegs.length > 0) updatePath(secondarySegs, span(pathU, 0.18, 1.0), true);

    // 4) Nodes + Orthogonal L-Path Coordinate Locators + Drop-Stems
    const labelItems = [];
    for (const nd of nodeObjs) {
      // Locator starts running 0.18 before node materializes!
      const locU = span(nodesU, Math.max(0, nd.arrivalFrac - 0.13), nd.arrivalFrac + 0.06);
      const bornU = span(nodesU, nd.arrivalFrac, nd.arrivalFrac + 0.12);

      // 3-segment orthogonal locator polyline: (x*0.25, 0, 0) -> (x, 0, 0) -> (x, 0, z) -> (x, y, z)
      if (locU > 0.005 && locU < 0.995) {
        const w0 = p0.set(nd.pos.x * 0.18, 0, 0);
        const w1 = p1.set(nd.pos.x, 0, 0);
        const w2 = p2.set(nd.pos.x, 0, nd.pos.z);
        const w3 = p3.copy(nd.pos);
        const pts = [w0, w1, w2, w3];
        const headS = outCubic(span(locU, 0, 0.72)) * 3.0;
        const tailS = inCubic(span(locU, 0.34, 1.0)) * 3.0;
        nd.locMat.opacity = Math.sin(locU * Math.PI) * 0.92 * globalOpacity;
        for (let seg = 0; seg < 3; seg++) {
          const aF = clamp(tailS - seg);
          const bF = clamp(headS - seg);
          if (bF > aF + 0.01) {
            const sa = new T.Vector3().lerpVectors(pts[seg], pts[seg + 1], aF);
            const sb = new T.Vector3().lerpVectors(pts[seg], pts[seg + 1], bF);
            placeTube(nd.locSegs[seg], sa, sb, 0.013);
          } else {
            nd.locSegs[seg].visible = false;
          }
        }
      } else {
        nd.locSegs.forEach(m => { m.visible = false; });
      }

      if (bornU <= 0.004) {
        nd.core.visible = nd.halo.visible = nd.ripple.visible = nd.stem.mesh.visible = nd.crosshair.visible = false;
        nd.visAlpha = 0;
        continue;
      }

      const dimByPath = pathU > 0.05 && !nd.isHero && !nd.isAlt
        ? mix(1.0, 0.50, smoothstep(span(pathU, 0.08, 0.65)))
        : 1.0;
      const breath = 1.0 + microBreath(time, nd.idx * 2.1, 0.065, 3.2);
      const pop = overshootOut(bornU, 1.75);
      const heroBoost = nd.pathLit * 0.30 + nd.hitBoost * 0.28;
      const baseR = (nd.data.major ? 0.062 : 0.048) * pop * (1 + heroBoost * 0.32);

      nd.core.visible = true;
      nd.core.position.copy(nd.pos);
      nd.core.scale.setScalar(baseR);
      nd.coreMat.opacity = clamp(bornU * 1.4) * mix(0.68, 1.0, dimByPath) * globalOpacity;

      nd.halo.visible = true;
      nd.halo.position.copy(nd.pos);
      nd.halo.scale.setScalar((nd.data.major ? 0.42 : 0.31) * pop * breath * (1 + heroBoost * 0.48));
      nd.halo.material.opacity = clamp(bornU) * (0.56 + heroBoost * 0.30) * dimByPath * globalOpacity;

      // Birth ripple OR refined hairline primary-path halo ring (camera-facing billboard, stateless!)
      const ripEnd = Math.min(0.995, nd.arrivalFrac + 0.20);
      const ripU = span(nodesU, nd.arrivalFrac, ripEnd);
      const ripVis = (ripU > 0.01 && ripU < 0.99) || nd.pathLit > 0.15;
      nd.ripple.visible = ripVis;
      if (ripVis) {
        nd.ripple.position.copy(nd.pos);
        nd.ripple.quaternion.copy(camera.quaternion);
        if (ripU < 0.99) {
          nd.ripple.scale.setScalar(mix(0.07, 0.36, outCubic(ripU)));
          nd.rippleMat.opacity = (1 - ripU) * (1 - ripU) * 0.78 * globalOpacity;
        } else {
          const ringBreath = 0.15 + 0.028 * Math.sin(time * 2.6 + nd.idx);
          nd.ripple.scale.setScalar(ringBreath * (nd.data.major ? 1.18 : 1.0));
          nd.rippleMat.opacity = nd.pathLit * 0.46 * globalOpacity;
        }
      }

      // Subtle vertical drop-stem to XZ reference plane + foot anchor crosshair (+)
      const stemVis = Math.abs(nd.pos.y) > 0.18;
      nd.stem.mesh.visible = stemVis;
      if (stemVis) {
        nd.stem.mat.uniforms.uOpacity.value = clamp(bornU) * (nd.pathLit > 0.2 ? 0.34 : 0.19) * dimByPath * globalOpacity;
        placeTube(nd.stem.mesh, nd.floorPos, nd.pos, 0.0085);
      }
      nd.crosshair.visible = stemVis;
      nd.chMat.opacity = clamp(bornU) * (nd.pathLit > 0.2 ? 0.46 : 0.26) * dimByPath * globalOpacity;

      // Project crisp screen-space coordinate for HUD 2D Canvas label overlay
      nd.visAlpha = smoothstep(span(bornU, 0.15, 0.95)) * globalOpacity;
      if (nd.visAlpha > 0.02) {
        tmpProj.copy(nd.pos).applyMatrix4(root.matrixWorld).project(camera);
        if (tmpProj.z > -1 && tmpProj.z < 1) {
          const screenX = (tmpProj.x * 0.5 + 0.5) * vp.width;
          const screenY = (-tmpProj.y * 0.5 + 0.5) * vp.height;
          labelItems.push({
            id: nd.data.id,
            text: nd.data.label,
            tag: nd.data.tag || "",
            anchorX: screenX,
            anchorY: screenY,
            zDepth: tmpProj.z,
            alpha: nd.visAlpha * mix(0.46, 1.0, dimByPath),
            isHot: nd.pathLit > 0.25 || nd.data.major,
            isPath: nd.pathLit > 0.25,
            isAlt: nd.isAlt && pathU > 0.3,
            priority: (nd.pathLit > 0.25 ? 20 : 0) + (nd.data.major ? 10 : 0),
          });
        }
      }
    }

    // Project axis endpoint labels (X / Y / Z or custom semantic dimensions!)
    const axLblAlpha = smoothstep(span(axesU, 0.35, 0.68)) * axOp;
    const axNames = gCfg.axisLabels || { x: "X", y: "Z", z: "Y" };
    const axisLabels = [];
    if (axLblAlpha > 0.02) {
      const defs = [
        { text: axNames.x || "X", p: new T.Vector3(axisXLen + 0.34, 0, 0) },
        { text: axNames.y || "Z", p: new T.Vector3(0, axisYLen + 0.28, 0) },
        { text: axNames.z || "Y", p: new T.Vector3(0, 0, axisZLen + 0.34) },
      ];
      for (const d of defs) {
        tmpProj.copy(d.p).applyMatrix4(root.matrixWorld).project(camera);
        if (tmpProj.z > -1 && tmpProj.z < 1) {
          axisLabels.push({
            text: d.text,
            x: (tmpProj.x * 0.5 + 0.5) * vp.width,
            y: (-tmpProj.y * 0.5 + 0.5) * vp.height,
            alpha: axLblAlpha,
          });
        }
      }
    }

    return { labelItems, axisLabels };
  }

  return { root, update };
}

/**
 * Draw razor-sharp 1:1 native-resolution node labels & axis endpoint tags on the HUD 2D canvas.
 * Immune to WebGL bloom blur, zero overlapping collisions, subtle dark backing pill so graph edges
 * NEVER slash across Chinese characters!
 */
export function paintHudOverlay(ctx, vp, pal, labelItems, axisLabels) {
  ctx.clearRect(0, 0, vp.width, vp.height);
  if ((!labelItems || labelItems.length === 0) && (!axisLabels || axisLabels.length === 0)) return;

  ctx.save();
  // Axis labels
  if (axisLabels && axisLabels.length > 0) {
    ctx.font = `600 ${vp.axisFontPx}px "Bahnschrift", "Consolas", "Noto Sans SC", monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const a of axisLabels) {
      const ax = clamp(a.x, vp.safePadX, vp.width - vp.safePadX);
      const ay = clamp(a.y, vp.safePadY, vp.height - vp.safePadY);
      ctx.globalAlpha = a.alpha * 0.90;
      ctx.fillStyle = pal.axisLabel;
      ctx.fillText(a.text, ax, ay);
    }
  }

  // Node labels with greedy deterministic anti-overlap
  if (labelItems && labelItems.length > 0) {
    const fpx = vp.labelFontPx;
    const padX = Math.round(fpx * 0.52);
    const padY = Math.round(fpx * 0.28);
    const prepared = labelItems.map(it => {
      const px = it.isPath ? Math.round(fpx * 1.08) : fpx;
      ctx.font = `${it.isPath ? 700 : 500} ${px}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
      const tw = ctx.measureText(it.text).width;
      const bw = tw + padX * 2;
      const bh = px + padY * 2;
      const goLeft = it.anchorX > vp.width * 0.72;
      return {
        ...it,
        px,
        bw,
        bh,
        y: it.anchorY,
        preferredX: goLeft ? it.anchorX - bw - 14 : it.anchorX + 14,
        preferredY: it.anchorY - bh * 0.5,
      };
    });
    resolveLabelOverlaps(prepared, vp.safePadX, vp.safePadY, vp.width, vp.height);

    for (const it of prepared) {
      ctx.globalAlpha = clamp(it.alpha);
      // Subtle connector tick if label shifted away from node dot
      const cx = it.rx + it.bw * 0.5;
      const cy = it.ry + it.bh * 0.5;
      const edgeX = it.anchorX < cx ? it.rx : it.rx + it.bw;
      const dist = Math.hypot(edgeX - it.anchorX, cy - it.anchorY);
      if (dist > 18) {
        ctx.strokeStyle = it.isPath ? pal.pathGlow : pal.axisTick;
        ctx.lineWidth = 1.1;
        ctx.globalAlpha = clamp(it.alpha) * 0.45;
        ctx.beginPath();
        ctx.moveTo(it.anchorX, it.anchorY);
        ctx.lineTo(edgeX, cy);
        ctx.stroke();
        ctx.globalAlpha = clamp(it.alpha);
      }

      // Crisp dark backing pill isolating letters from crossing filaments
      const r = 6;
      ctx.beginPath();
      ctx.moveTo(it.rx + r, it.ry);
      ctx.arcTo(it.rx + it.bw, it.ry, it.rx + it.bw, it.ry + it.bh, r);
      ctx.arcTo(it.rx + it.bw, it.ry + it.bh, it.rx, it.ry + it.bh, r);
      ctx.arcTo(it.rx, it.ry + it.bh, it.rx, it.ry, r);
      ctx.arcTo(it.rx, it.ry, it.rx + it.bw, it.ry, r);
      ctx.closePath();
      ctx.fillStyle = pal.labelPill;
      ctx.fill();

      if (it.isPath || it.isAlt) {
        ctx.strokeStyle = it.isPath ? pal.pathGlow : pal.altPath;
        ctx.lineWidth = it.isPath ? 1.4 : 1.1;
        ctx.stroke();
      } else {
        ctx.strokeStyle = pal.labelBorder;
        ctx.lineWidth = 0.85;
        ctx.stroke();
      }

      ctx.font = `${it.isPath ? 700 : 500} ${it.px}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
      ctx.fillStyle = it.isPath ? pal.pathCore : (it.isAlt ? pal.altPath : pal.labelText);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(it.text, it.rx + padX, it.ry + it.bh * 0.5 + 0.5);
    }
  }
  ctx.restore();
}
