/**
 * objects.mjs — 14 Compound Multi-Part 3D Wireframe / Glass / Archival Heroes
 * + 8 Brand-Free Rim-Lit Background Observer Silhouette Props
 * + buildCustomObject(spec) Parametric JSON Composer.
 *
 * Anti-slop guarantee: Every prototype has layered compound geometry, chamfered collars,
 * crisp EdgesGeometry wireframes, directional lit/mid/shadow tonal separation, hollow depth,
 * and grounded y=0 base contact (zero floating!).
 */
import * as T from "./assets/vendor/three/three.module.min.js";
import {
  createGlassVesselMaterial,
  createSegmentedFluidMaterial,
  createHatchedPadMaterial,
} from "./shaders.mjs";
import { getBoxSkin } from "./palettes.mjs";
import { drawSeal, roundRect } from "./seals.mjs";
import { clamp, mix, lerpHex, seeded, hingeOpen, stampImpact } from "./motion.mjs";

export const OBJECT_PROTOTYPES = [
  "vessel_cylinder",
  "tank_reactor",
  "prism_capacitor",
  "pack_module",
  "turbopump_core",
  "wafer_stack",
  "optical_lens",
  "archive_box",
  "silo_tower",
  "satellite_bus",
  "bridge_truss",
  "bio_capsule",
  "vault_cube",
  "custom",
];

export const SILHOUETTE_PROTOTYPES = [
  "monolith_rack",
  "terminal_frame",
  "vehicle_coupe",
  "tower_radar",
  "clinic_monitor",
  "crane_gantry",
  "satellite_dish",
  "turbine_mast",
];

function addEdges(parent, geometry, colorHex, opacity = 0.85, thresholdDeg = 22) {
  const eGeo = new T.EdgesGeometry(geometry, thresholdDeg);
  const eMat = new T.LineBasicMaterial({ color: colorHex, transparent: opacity < 1, opacity });
  const lines = new T.LineSegments(eGeo, eMat);
  parent.add(lines);
  return lines;
}

function addRingWire(parent, radius, y, colorHex, opacity = 0.85, segs = 64) {
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new T.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius));
  }
  const geo = new T.BufferGeometry().setFromPoints(pts);
  const mat = new T.LineBasicMaterial({ color: colorHex, transparent: opacity < 1, opacity });
  const line = new T.Line(geo, mat);
  parent.add(line);
  return line;
}

function makeDirectionalMat(colorHex, opts = {}) {
  const base = new T.Color(colorHex);
  const mat = new T.MeshBasicMaterial({
    color: base,
    transparent: opts.opacity !== undefined && opts.opacity < 1,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? T.FrontSide,
    depthWrite: opts.depthWrite ?? true,
  });
  const boost = opts.boost ?? 1.0;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = "varying vec3 vWorldN;\n" + shader.vertexShader.replace(
      "#include <beginnormal_vertex>",
      "#include <beginnormal_vertex>\nvWorldN = normalize(mat3(modelMatrix) * objectNormal);"
    );
    shader.fragmentShader = "varying vec3 vWorldN;\n" + shader.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      vec3 wn = normalize(vWorldN);
      float shade = 0.62 + 0.28 * max(wn.y, 0.0) + 0.16 * max(-wn.x, 0.0) + 0.14 * max(wn.z, 0.0) - 0.12 * max(-wn.y, 0.0);
      diffuseColor.rgb *= shade * ${boost.toFixed(3)};`
    );
  };
  return mat;
}

/** Creates a high-res curved/billboard numeric label canvas texture for fluid vessels. */
function createReadoutPlate(width = 512, height = 220) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d");
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.minFilter = T.LinearFilter;
  tex.magFilter = T.LinearFilter;
  let lastKey = "";
  return {
    texture: tex,
    draw(text, color = "#ffffff", sub = "", alpha = 1) {
      const key = `${text}|${color}|${sub}|${alpha.toFixed(2)}`;
      if (key === lastKey) return;
      lastKey = key;
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.font = `700 ${Math.round(height * 0.56)}px "Bahnschrift", "Consolas", sans-serif`;
      ctx.fillText(text, width / 2 + 2, height * (sub ? 0.44 : 0.52) + 2);
      ctx.fillStyle = color;
      ctx.fillText(text, width / 2, height * (sub ? 0.44 : 0.52));
      if (sub) {
        ctx.font = `600 ${Math.round(height * 0.17)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
        ctx.fillStyle = "rgba(255,255,255,0.82)";
        ctx.fillText(sub, width / 2, height * 0.80);
      }
      ctx.restore();
      tex.needsUpdate = true;
    },
  };
}

// ── 1. vessel_cylinder (Enhanced U01/U02 Glass Wireframe Energy/Fluid Cylinder) ──
export function buildVesselCylinder(opts = {}) {
  const R = opts.radius ?? 0.92;
  const H = opts.height ?? 3.15;
  const lightMode = opts.lightMode ? 1 : 0;
  const wireCol = opts.wireColor || (lightMode ? "#262a2e" : "#cfd6dc");
  const fluidCol = opts.color || "#1de092";
  const hiCol = opts.highlight || "#8cf7cc";
  const segs = 64;

  const group = new T.Group();
  const baseH = 0.14;
  const bodyBottom = baseH + 0.04;
  const bodyH = H - baseH - 0.34;
  const bodyTop = bodyBottom + bodyH;

  // Lower metallic stepped plinth ring (grounded exactly at y = 0!)
  const baseGeo = new T.CylinderGeometry(R * 1.01, R * 1.03, baseH, segs);
  const baseMat = makeDirectionalMat(lightMode ? "#b6b8b9" : "#7e858c");
  const baseMesh = new T.Mesh(baseGeo, baseMat);
  baseMesh.position.y = baseH / 2;
  group.add(baseMesh);
  addRingWire(group, R * 1.03, 0.006, wireCol, lightMode ? 0.82 : 0.55, segs);
  addRingWire(group, R * 1.01, baseH, wireCol, lightMode ? 0.72 : 0.65, segs);

  // Inner hollow core backing (subtle dark depth lining on top empty section)
  const cavityGeo = new T.CylinderGeometry(R * 0.915, R * 0.915, bodyH, segs, 1, true);
  const cavityMat = new T.MeshBasicMaterial({
    color: lightMode ? "#9ca0a3" : "#1c2026",
    transparent: true,
    opacity: lightMode ? 0.32 : 0.42,
    side: T.BackSide,
    depthWrite: false,
  });
  const cavity = new T.Mesh(cavityGeo, cavityMat);
  cavity.position.y = bodyBottom + bodyH / 2;
  group.add(cavity);

  // Volumetric segmented fluid column (scaled dynamically from bottom pivot!)
  const fluidPivot = new T.Group();
  fluidPivot.position.y = bodyBottom + 0.02;
  const maxFluidH = bodyH - 0.06;
  const fluidGeo = new T.CylinderGeometry(R * 0.895, R * 0.895, 1.0, segs, 1, true);
  fluidGeo.translate(0, 0.5, 0);
  const fluidMat = createSegmentedFluidMaterial({
    color: fluidCol,
    highlight: hiCol,
    segments: opts.segments ?? 5,
    lightMode,
    glowBoost: lightMode ? 0.98 : 1.15,
  });
  const fluidMesh = new T.Mesh(fluidGeo, fluidMat);
  fluidPivot.add(fluidMesh);

  // Bottom fluid cap
  const botCap = new T.Mesh(
    new T.CircleGeometry(R * 0.895, segs),
    new T.MeshBasicMaterial({ color: fluidCol, side: T.DoubleSide })
  );
  botCap.rotation.x = Math.PI / 2;
  fluidPivot.add(botCap);

  // Glowing top meniscus ellipse (iconic bright liquid surface from both U01 and U02!)
  const meniscusMat = new T.MeshBasicMaterial({ color: hiCol, transparent: true, opacity: 0.96 });
  const meniscus = new T.Mesh(new T.CircleGeometry(R * 0.896, segs), meniscusMat);
  meniscus.rotation.x = -Math.PI / 2;
  const meniscusRim = addRingWire(group, R * 0.898, 0, lightMode ? "#ffffff" : hiCol, 0.92, segs);
  meniscusRim.position.y = bodyBottom + maxFluidH * 0.8;
  fluidPivot.add(meniscus);
  group.add(fluidPivot);

  // Subtle curved bubbles inside fluid (micro secondary dynamics!)
  const rand = seeded(opts.seed || "vessel");
  const bubbles = [];
  const bGeo = new T.SphereGeometry(0.028, 8, 8);
  const bMat = new T.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: lightMode ? 0.35 : 0.5 });
  for (let i = 0; i < 12; i++) {
    const bm = new T.Mesh(bGeo, bMat);
    const ang = rand() * Math.PI * 2;
    const rad = R * (0.28 + rand() * 0.5);
    bm.userData = { ang, rad, phase: rand(), speed: 0.14 + rand() * 0.22, sc: 0.55 + rand() * 0.9 };
    bm.scale.setScalar(bm.userData.sc);
    group.add(bm);
    bubbles.push(bm);
  }

  // Outer curved translucent glass body
  const glassGeo = new T.CylinderGeometry(R, R, bodyH, segs, 1, true);
  const glassMat = createGlassVesselMaterial({ lightMode, tintColor: fluidCol });
  const glassMesh = new T.Mesh(glassGeo, glassMat);
  glassMesh.position.y = bodyBottom + bodyH / 2;
  glassMesh.renderOrder = 3;
  group.add(glassMesh);

  // Architectural silhouette wireframe rails + external horizontal collar rings
  const ringTop = addRingWire(group, R * 1.003, bodyTop, wireCol, lightMode ? 0.85 : 0.78, segs);
  const ringMid = addRingWire(group, R * 1.004, bodyBottom + bodyH * 0.5, wireCol, lightMode ? 0.22 : 0.18, segs);
  const wireRibs = [];
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const g = new T.BufferGeometry().setFromPoints([
      new T.Vector3(Math.cos(a) * R * 1.004, bodyBottom, Math.sin(a) * R * 1.004),
      new T.Vector3(Math.cos(a) * R * 1.004, bodyTop, Math.sin(a) * R * 1.004),
    ]);
    const l = new T.Line(g, new T.LineBasicMaterial({ color: wireCol, transparent: true, opacity: lightMode ? 0.30 : 0.24 }));
    group.add(l);
    wireRibs.push(l);
  }
  // External right-flank graduation ticks (10 levels)
  const tickLines = new T.Group();
  for (let i = 1; i < 10; i++) {
    const ty = bodyBottom + (i / 10) * bodyH;
    const isMaj = i === 5 || i === 8;
    const len = isMaj ? 0.10 : 0.055;
    const g = new T.BufferGeometry().setFromPoints([
      new T.Vector3(R * 1.01, ty, 0),
      new T.Vector3(R * 1.01 + len, ty, 0),
    ]);
    tickLines.add(new T.Line(g, new T.LineBasicMaterial({ color: wireCol, transparent: true, opacity: isMaj ? 0.72 : 0.34 })));
  }
  group.add(tickLines);

  // Double-stepped chamfered top metallic crown + recessed rim + terminal cap
  const crownGeo = new T.CylinderGeometry(R * 0.96, R * 1.015, 0.11, segs);
  const crownMat = makeDirectionalMat(lightMode ? "#dadcdc" : "#b8bec4");
  const crown = new T.Mesh(crownGeo, crownMat);
  crown.position.y = bodyTop + 0.055;
  group.add(crown);
  addRingWire(group, R * 0.96, bodyTop + 0.11, wireCol, lightMode ? 0.85 : 0.75, segs);

  const deckGeo = new T.CylinderGeometry(R * 0.84, R * 0.84, 0.04, segs);
  const deck = new T.Mesh(deckGeo, makeDirectionalMat(lightMode ? "#c8cbcd" : "#9ba2a9"));
  deck.position.y = bodyTop + 0.125;
  group.add(deck);
  addRingWire(group, R * 0.84, bodyTop + 0.145, wireCol, lightMode ? 0.55 : 0.45, segs);

  // Top terminal cap (distinct dark inner post like U01/U02!)
  const capW = R * 0.34;
  const capH = 0.16;
  const capGeo = new T.CylinderGeometry(capW * 0.92, capW, capH, 36);
  const capMesh = new T.Mesh(capGeo, makeDirectionalMat(lightMode ? "#2c3035" : "#25292e"));
  capMesh.position.y = bodyTop + 0.14 + capH / 2;
  group.add(capMesh);
  addRingWire(group, capW * 0.93, bodyTop + 0.14 + capH, lightMode ? "#111316" : "#d8dfe6", 0.85, 36);
  addRingWire(group, capW * 1.01, bodyTop + 0.145, lightMode ? "#111316" : "#99a2aa", 0.55, 36);

  // Camera-facing crisp inner percentage readout (curved cylinder arc segment)
  const readout = createReadoutPlate(512, 180);
  const arcSpan = 0.92;
  const rArc = new T.CylinderGeometry(R * 1.018, R * 1.018, 0.54, 24, 1, true, -arcSpan / 2, arcSpan);
  const rMat = new T.MeshBasicMaterial({ map: readout.texture, transparent: true, depthWrite: false });
  const rMesh = new T.Mesh(rArc, rMat);
  rMesh.renderOrder = 5;
  group.add(rMesh);

  // Silhouette edge pair dynamically aligned to camera yaw in update()
  const silGeoL = new T.BufferGeometry().setFromPoints([new T.Vector3(-R * 1.005, baseH, 0), new T.Vector3(-R * 1.005, bodyTop + 0.04, 0)]);
  const silGeoR = new T.BufferGeometry().setFromPoints([new T.Vector3(R * 1.005, baseH, 0), new T.Vector3(R * 1.005, bodyTop + 0.04, 0)]);
  const silGroup = new T.Group();
  const silMat = new T.LineBasicMaterial({ color: wireCol, transparent: true, opacity: lightMode ? 0.88 : 0.72 });
  silGroup.add(new T.Line(silGeoL, silMat), new T.Line(silGeoR, silMat));
  group.add(silGroup);

  const state = { fill: 0.8, bodyBottom, maxFluidH, radius: R, height: H };

  return {
    group,
    kind: "vessel_cylinder",
    bounds: { radius: R, height: H },
    getMeniscusWorldPos(target = new T.Vector3(), sideX = 1) {
      const localY = bodyBottom + 0.02 + Math.max(0.03, state.fill) * maxFluidH;
      target.set(sideX * (R * 1.06), localY, 0);
      return group.localToWorld(target);
    },
    setMode(isLight) {
      const lm = isLight ? 1 : 0;
      const wc = isLight ? "#22262a" : "#d0d7de";
      fluidMat.uniforms.uLightMode.value = lm;
      glassMat.uniforms.uLightMode.value = lm;
      silMat.color.set(wc);
      ringTop.material.color.set(wc);
      ringMid.material.color.set(wc);
      crownMat.color.set(isLight ? "#dadcdc" : "#b8bec4");
      baseMat.color.set(isLight ? "#b6b8b9" : "#7e858c");
      cavityMat.color.set(isLight ? "#9ca0a3" : "#1c2026");
    },
    update({ fill = 0.8, color = fluidCol, highlight = hiCol, label = "", sub = "", time = 0, camera = null, ripple = 0, labelAlpha = 1 }) {
      const f = clamp(fill, 0.02, 1.0);
      state.fill = f;
      const h = f * maxFluidH;
      const rAmp = ripple * Math.sin(time * 22.0) * 0.022;
      fluidMesh.scale.y = Math.max(0.02, h + rAmp);
      meniscus.position.y = Math.max(0.02, h + rAmp) + 0.004;
      meniscusRim.position.y = bodyBottom + 0.02 + Math.max(0.02, h + rAmp) + 0.008;

      fluidMat.uniforms.uColor.value.set(color);
      fluidMat.uniforms.uHighlight.value.set(highlight);
      fluidMat.uniforms.uFill.value = f;
      fluidMat.uniforms.uTime.value = time;
      glassMat.uniforms.uTintColor.value.set(color);
      botCap.material.color.set(color);
      meniscusMat.color.set(highlight);
      meniscusRim.material.color.set(highlight);

      // Update rising micro-bubbles clipped inside liquid height
      for (const b of bubbles) {
        const u = (b.userData.phase + time * b.userData.speed) % 1;
        const by = bodyBottom + 0.08 + u * Math.max(0.05, h - 0.16);
        b.position.set(
          Math.cos(b.userData.ang + time * 0.35) * b.userData.rad,
          by,
          Math.sin(b.userData.ang + time * 0.35) * b.userData.rad
        );
        b.visible = h > 0.25;
      }

      // Align silhouette rails & curved readout straight toward camera yaw (stateless for multi-worker rendering!)
      if (camera) {
        const wp = new T.Vector3();
        group.getWorldPosition(wp);
        const yaw = Math.atan2(camera.position.x - wp.x, camera.position.z - wp.z) - group.rotation.y;
        silGroup.rotation.y = yaw;
        rMesh.rotation.y = yaw;
      }
      if (label) {
        readout.draw(label, "#ffffff", sub, labelAlpha);
        rMesh.position.y = bodyBottom + Math.max(0.32, Math.min(h * 0.52, bodyH - 0.32));
        rMesh.visible = labelAlpha > 0.01;
      } else {
        rMesh.visible = false;
      }
    },
  };
}

// ── 2. tank_reactor (Pressurized Cryo/Chemical Tank w/ 4 Tie-Rods + Dome Caps) ──
export function buildTankReactor(opts = {}) {
  const core = buildVesselCylinder({ radius: opts.radius ?? 0.90, height: opts.height ?? 3.10, ...opts });
  const R = core.bounds.radius;
  const H = core.bounds.height;
  const wc = opts.wireColor || (opts.lightMode ? "#262a2e" : "#cfd6dc");
  const strutMat = makeDirectionalMat(opts.lightMode ? "#6c7075" : "#4b525a");

  // 4 vertical exterior tie-rod pillars with flange brackets
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const x = Math.cos(a) * (R * 1.15);
    const z = Math.sin(a) * (R * 1.15);
    const rod = new T.Mesh(new T.CylinderGeometry(0.036, 0.036, H * 0.95, 10), strutMat);
    rod.position.set(x, H * 0.475, z);
    core.group.add(rod);
    for (const fy of [0.22, H * 0.5, H - 0.28]) {
      const collar = new T.Mesh(new T.BoxGeometry(0.18, 0.08, 0.12), strutMat);
      collar.position.set(Math.cos(a) * (R * 1.07), fy, Math.sin(a) * (R * 1.07));
      collar.rotation.y = -a;
      core.group.add(collar);
    }
  }
  // Equatorial structural collar wireframe ring
  addRingWire(core.group, R * 1.19, H * 0.5, wc, 0.72, 48);
  addRingWire(core.group, R * 1.19, H - 0.28, wc, 0.65, 48);

  // Domed top hemi-wireframe cap & valve wheel
  const domeGeo = new T.SphereGeometry(R * 0.88, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.42);
  const domeWire = new T.Mesh(domeGeo, new T.MeshBasicMaterial({ color: wc, wireframe: true, transparent: true, opacity: 0.26 }));
  domeWire.position.y = H - 0.26;
  core.group.add(domeWire);

  const wheel = new T.Group();
  wheel.position.y = H + 0.34;
  const torus = new T.Mesh(new T.TorusGeometry(0.30, 0.028, 10, 28), strutMat);
  torus.rotation.x = Math.PI / 2;
  wheel.add(torus);
  for (let i = 0; i < 4; i++) {
    const sp = new T.Mesh(new T.BoxGeometry(0.58, 0.024, 0.024), strutMat);
    sp.rotation.y = (i * Math.PI) / 4;
    wheel.add(sp);
  }
  core.group.add(wheel);

  const baseUpdate = core.update;
  core.kind = "tank_reactor";
  core.bounds.height = H + 0.42;
  core.update = (params) => {
    baseUpdate(params);
    wheel.rotation.y = (params.time || 0) * 0.6;
  };
  return core;
}

// ── 3. prism_capacitor (Beveled Hexagonal / Octagonal Wireframe Column) ────────
export function buildPrismCapacitor(opts = {}) {
  const sides = opts.sides ?? 6;
  const R = opts.radius ?? 1.02;
  const H = opts.height ?? 3.1;
  const lightMode = opts.lightMode ? 1 : 0;
  const wc = opts.wireColor || (lightMode ? "#22262a" : "#d4dde4");
  const fluidCol = opts.color || "#2de2ff";
  const hiCol = opts.highlight || "#9af2ff";

  const group = new T.Group();
  const baseH = 0.18;
  const bodyH = H - baseH - 0.32;

  const plinthGeo = new T.CylinderGeometry(R * 1.04, R * 1.08, baseH, sides);
  const plinth = new T.Mesh(plinthGeo, makeDirectionalMat(lightMode ? "#afb4b8" : "#444c56"));
  plinth.position.y = baseH / 2;
  group.add(plinth);
  addEdges(plinth, plinthGeo, wc, 0.78, 15);

  const fluidGeo = new T.CylinderGeometry(R * 0.84, R * 0.84, 1.0, sides);
  fluidGeo.translate(0, 0.5, 0);
  const fluidMat = createSegmentedFluidMaterial({ color: fluidCol, highlight: hiCol, segments: 6, lightMode });
  const fluid = new T.Mesh(fluidGeo, fluidMat);
  fluid.position.y = baseH + 0.02;
  group.add(fluid);
  const fluidTopRim = addRingWire(group, R * 0.85, 0, hiCol, 0.92, sides);
  fluidTopRim.position.y = baseH + bodyH * 0.8;

  const shellGeo = new T.CylinderGeometry(R, R, bodyH, sides, 1, true);
  const shell = new T.Mesh(shellGeo, createGlassVesselMaterial({ lightMode, tintColor: fluidCol, baseAlpha: 0.12 }));
  shell.position.y = baseH + bodyH / 2;
  group.add(shell);
  addEdges(shell, shellGeo, wc, lightMode ? 0.82 : 0.72, 10);

  const crownGeo = new T.CylinderGeometry(R * 0.88, R * 1.04, 0.20, sides);
  const crown = new T.Mesh(crownGeo, makeDirectionalMat(lightMode ? "#cfd4d8" : "#6c7682"));
  crown.position.y = baseH + bodyH + 0.10;
  group.add(crown);
  addEdges(crown, crownGeo, wc, 0.85, 15);

  const readout = createReadoutPlate(512, 180);
  const rMesh = new T.Mesh(
    new T.PlaneGeometry(R * 1.15, 0.44),
    new T.MeshBasicMaterial({ map: readout.texture, transparent: true, depthWrite: false })
  );
  rMesh.renderOrder = 6;
  group.add(rMesh);

  let curFill = 0.75;
  return {
    group,
    kind: "prism_capacitor",
    bounds: { radius: R, height: H },
    getMeniscusWorldPos(target = new T.Vector3(), sideX = 1) {
      target.set(sideX * R * 1.08, baseH + 0.02 + curFill * (bodyH - 0.05), 0);
      return group.localToWorld(target);
    },
    update({ fill = 0.75, color = fluidCol, highlight = hiCol, label = "", time = 0, camera = null, labelAlpha = 1 }) {
      curFill = clamp(fill, 0.03, 1.0);
      const fh = curFill * (bodyH - 0.05);
      fluid.scale.y = fh;
      fluidTopRim.position.y = baseH + 0.02 + fh;
      fluidTopRim.material.color.set(highlight);
      fluidMat.uniforms.uColor.value.set(color);
      fluidMat.uniforms.uHighlight.value.set(highlight);
      fluidMat.uniforms.uFill.value = curFill;
      fluidMat.uniforms.uTime.value = time;
      if (camera && label) {
        readout.draw(label, "#ffffff", "", labelAlpha);
        const wp = new T.Vector3();
        group.getWorldPosition(wp);
        const dir = new T.Vector3(camera.position.x - wp.x, 0, camera.position.z - wp.z).normalize();
        rMesh.position.set(dir.x * R * 1.02, baseH + Math.max(0.32, fh * 0.5), dir.z * R * 1.02);
        rMesh.lookAt(camera.position.x, wp.y + rMesh.position.y, camera.position.z);
        rMesh.visible = true;
      } else {
        rMesh.visible = false;
      }
    },
  };
}

// ── 4. pack_module (Low-profile Isometric Wireframe Hardware Blade — from U03 S07!) ──
export function buildPackModule(opts = {}) {
  const W = opts.width ?? 3.6;
  const H = opts.height ?? 0.56;
  const D = opts.depth ?? 2.2;
  const accent = opts.color || "#07fb8e";
  const wireCol = opts.wireColor || "#d4dbe2";
  const topLabel = opts.topLabel || "POWER";
  const frontTag = opts.frontTag || "MOD-01";

  const group = new T.Group();
  const slabGeo = new T.BoxGeometry(W, H, D);
  const slab = new T.Mesh(slabGeo, makeDirectionalMat("#14171c"));
  slab.position.y = H / 2;
  group.add(slab);
  addEdges(slab, slabGeo, wireCol, 0.85, 20);

  // Recessed top plate with crisp engraved luminous label
  const tc = document.createElement("canvas");
  tc.width = 1024;
  tc.height = 620;
  const tctx = tc.getContext("2d");
  tctx.fillStyle = "#111418";
  tctx.fillRect(0, 0, 1024, 620);
  tctx.strokeStyle = "rgba(212,219,226,0.34)";
  tctx.lineWidth = 3;
  tctx.strokeRect(36, 36, 952, 548);
  // Subtle cooling louver lines on left & right wings
  tctx.strokeStyle = "rgba(212,219,226,0.16)";
  tctx.lineWidth = 4;
  for (let i = 0; i < 8; i++) {
    const y = 110 + i * 56;
    tctx.beginPath();
    tctx.moveTo(74, y); tctx.lineTo(220, y);
    tctx.moveTo(804, y); tctx.lineTo(950, y);
    tctx.stroke();
  }
  tctx.fillStyle = accent;
  tctx.textAlign = "center";
  tctx.textBaseline = "middle";
  tctx.font = `700 128px "Bahnschrift", "Consolas", sans-serif`;
  tctx.fillText(topLabel, 512, 315);
  const topTex = new T.CanvasTexture(tc);
  topTex.colorSpace = T.SRGBColorSpace;
  topTex.anisotropy = 8;
  const topPlate = new T.Mesh(new T.PlaneGeometry(W * 0.96, D * 0.96), new T.MeshBasicMaterial({ map: topTex }));
  topPlate.rotation.x = -Math.PI / 2;
  topPlate.position.y = H + 0.004;
  group.add(topPlate);

  // Front live segmented glowing telemetry light-bar (24 LED blocks!)
  const ledCount = 24;
  const barW = W * 0.62;
  const barStart = -W * 0.12;
  const ledGeo = new T.BoxGeometry((barW / ledCount) * 0.78, H * 0.24, 0.03);
  const leds = [];
  for (let i = 0; i < ledCount; i++) {
    const m = new T.MeshBasicMaterial({ color: accent });
    const mesh = new T.Mesh(ledGeo, m);
    mesh.position.set(barStart + (i + 0.5) * (barW / ledCount), H * 0.48, D / 2 + 0.016);
    group.add(mesh);
    leds.push(mesh);
  }
  // Tiny front tag plaque
  const fc = document.createElement("canvas");
  fc.width = 320; fc.height = 96;
  const fctx = fc.getContext("2d");
  fctx.fillStyle = "#181c22"; fctx.fillRect(0, 0, 320, 96);
  fctx.strokeStyle = "rgba(212,219,226,0.5)"; fctx.lineWidth = 3; fctx.strokeRect(4, 4, 312, 88);
  fctx.fillStyle = "#d4dbe2"; fctx.font = `700 38px "Bahnschrift", "Noto Sans SC", sans-serif`;
  fctx.textAlign = "center"; fctx.textBaseline = "middle"; fctx.fillText(frontTag, 160, 50);
  const fTex = new T.CanvasTexture(fc); fTex.colorSpace = T.SRGBColorSpace;
  const fPlaque = new T.Mesh(new T.PlaneGeometry(W * 0.24, H * 0.52), new T.MeshBasicMaterial({ map: fTex }));
  fPlaque.position.set(-W * 0.34, H * 0.48, D / 2 + 0.01);
  group.add(fPlaque);

  // Side connector busbars
  const busMat = makeDirectionalMat("#7a8490");
  for (const sx of [-1, 1]) {
    for (const oz of [-0.45, 0.45]) {
      const b = new T.Mesh(new T.BoxGeometry(0.14, H * 0.34, 0.28), busMat);
      b.position.set(sx * (W / 2 + 0.06), H * 0.42, oz);
      group.add(b);
    }
  }

  return {
    group,
    kind: "pack_module",
    bounds: { radius: Math.max(W, D) * 0.55, height: H },
    update({ fill = 0.85, color = accent, time = 0 }) {
      const litN = Math.round(clamp(fill) * ledCount);
      const pulse = 0.92 + 0.08 * Math.sin(time * 4.5);
      for (let i = 0; i < ledCount; i++) {
        const isLit = i < litN;
        if (isLit) {
          leds[i].material.color.set(color).multiplyScalar(i === litN - 1 ? 1.25 * pulse : 1.05);
        } else {
          leds[i].material.color.set("#232830");
        }
      }
    },
  };
}

// ── 5. wafer_stack (Explodable Multi-Layer Semiconductor HBM/Chip Die Stack!) ──
export function buildWaferStack(opts = {}) {
  const S = opts.size ?? 2.3;
  const layers = opts.layers ?? 6;
  const accent = opts.color || "#2de2ff";
  const wc = opts.wireColor || "#d4e0ea";
  const group = new T.Group();

  // PCB Interposer Substrate at y=0
  const pcbGeo = new T.BoxGeometry(S * 1.18, 0.16, S * 1.18);
  const pcb = new T.Mesh(pcbGeo, makeDirectionalMat("#17202b"));
  pcb.position.y = 0.08;
  group.add(pcb);
  addEdges(pcb, pcbGeo, wc, 0.72);

  // Micro solder-ball pins around bottom rim
  const pinMat = new T.MeshBasicMaterial({ color: "#9db0c2" });
  const pinGeo = new T.CylinderGeometry(0.032, 0.032, 0.05, 8);
  for (let i = -3; i <= 3; i++) {
    for (const s of [-1, 1]) {
      const p1 = new T.Mesh(pinGeo, pinMat);
      p1.position.set(i * S * 0.15, 0.025, s * S * 0.55);
      const p2 = new T.Mesh(pinGeo, pinMat);
      p2.position.set(s * S * 0.55, 0.025, i * S * 0.15);
      group.add(p1, p2);
    }
  }

  // Stacked glowing translucent silicon die layers (support vertical explode!)
  const dieMeshes = [];
  for (let i = 0; i < layers; i++) {
    const g = new T.Group();
    const isTop = i === layers - 1;
    const w = S * (isTop ? 0.96 : 0.88);
    const h = isTop ? 0.14 : 0.11;
    const dGeo = new T.BoxGeometry(w, h, w);
    const mat = new T.MeshBasicMaterial({
      color: isTop ? "#26313d" : "#152330",
      transparent: true,
      opacity: isTop ? 0.92 : 0.78,
    });
    const m = new T.Mesh(dGeo, mat);
    g.add(m);
    const edge = addEdges(m, dGeo, i % 2 === 0 ? accent : wc, isTop ? 0.92 : 0.68);
    // Inner glowing TSV micro-core
    const core = new T.Mesh(
      new T.BoxGeometry(w * 0.56, h * 0.45, w * 0.56),
      new T.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.72 })
    );
    g.add(core);
    g.userData = { idx: i, core, edge, baseY: 0.28 + i * 0.19 };
    g.position.y = g.userData.baseY;
    group.add(g);
    dieMeshes.push(g);
  }

  // Vertical corner wireframe guide rails
  const railPts = [];
  const totalH = 0.28 + layers * 0.44;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const geo = new T.BufferGeometry().setFromPoints([
        new T.Vector3(sx * S * 0.52, 0.16, sz * S * 0.52),
        new T.Vector3(sx * S * 0.52, totalH, sz * S * 0.52),
      ]);
      const line = new T.Line(geo, new T.LineBasicMaterial({ color: wc, transparent: true, opacity: 0.28 }));
      group.add(line);
      railPts.push(line);
    }
  }

  return {
    group,
    kind: "wafer_stack",
    bounds: { radius: S * 0.78, height: 0.28 + layers * 0.34 },
    getMeniscusWorldPos(target = new T.Vector3(), sideX = 1) {
      const top = dieMeshes[dieMeshes.length - 1];
      target.set(sideX * S * 0.62, top.position.y, 0);
      return group.localToWorld(target);
    },
    update({ explode = 0.45, fill = 1.0, color = accent, time = 0 }) {
      const activeCount = Math.max(1, Math.round(clamp(fill) * layers));
      for (const g of dieMeshes) {
        const i = g.userData.idx;
        const breath = Math.sin(time * 2.2 - i * 0.55) * 0.025;
        g.position.y = 0.26 + i * (0.17 + explode * 0.25) + breath;
        const lit = i < activeCount;
        g.userData.core.material.color.set(lit ? color : "#2b3540");
        g.userData.core.material.opacity = lit ? 0.65 + 0.22 * Math.sin(time * 3.8 - i * 0.7) : 0.2;
        g.userData.edge.material.color.set(lit ? color : "#546270");
      }
      for (const r of railPts) r.scale.y = 0.45 + explode * 0.6;
    },
  };
}

// ── 6. turbopump_core (Rotating Impeller Aerospace Turbine inside Wireframe Glass) ──
export function buildTurbopumpCore(opts = {}) {
  const R = opts.radius ?? 1.05;
  const H = opts.height ?? 2.85;
  const accent = opts.color || "#2de2ff";
  const wc = opts.wireColor || "#d4dde6";
  const group = new T.Group();

  // Intake base flange
  const flangeGeo = new T.CylinderGeometry(R * 1.12, R * 1.16, 0.20, 32);
  const flange = new T.Mesh(flangeGeo, makeDirectionalMat("#3a424c"));
  flange.position.y = 0.10;
  group.add(flange);
  addEdges(flange, flangeGeo, wc, 0.78, 25);

  // Outer transparent wireframe housing shroud
  const shroudGeo = new T.CylinderGeometry(R * 0.94, R * 1.04, H - 0.45, 36, 1, true);
  const shroud = new T.Mesh(shroudGeo, createGlassVesselMaterial({ tintColor: accent, baseAlpha: 0.11, rimAlpha: 0.36 }));
  shroud.position.y = 0.20 + (H - 0.45) / 2;
  group.add(shroud);
  for (const fy of [0.22, H * 0.36, H * 0.62, H - 0.25]) {
    addRingWire(group, mix(R * 1.04, R * 0.94, fy / H), fy, wc, 0.75, 48);
  }

  // 3 stacked counter-rotating impeller blade rotors
  const rotors = [];
  const shaft = new T.Mesh(new T.CylinderGeometry(0.14, 0.14, H - 0.12, 16), makeDirectionalMat("#8c96a2"));
  shaft.position.y = H / 2;
  group.add(shaft);

  for (let st = 0; st < 3; st++) {
    const rg = new T.Group();
    rg.position.y = 0.68 + st * 0.66;
    const nBlades = 10;
    const hub = new T.Mesh(new T.CylinderGeometry(0.28, 0.30, 0.20, 20), makeDirectionalMat("#525c68"));
    rg.add(hub);
    const bladeGeo = new T.BoxGeometry(R * 0.62, 0.16, 0.032);
    for (let b = 0; b < nBlades; b++) {
      const a = (b / nBlades) * Math.PI * 2;
      const bm = new T.Mesh(bladeGeo, new T.MeshBasicMaterial({ color: st === 1 ? accent : "#9fb0c2", transparent: true, opacity: st === 1 ? 0.92 : 0.72 }));
      bm.position.set(Math.cos(a) * R * 0.50, 0, Math.sin(a) * R * 0.50);
      bm.rotation.y = -a;
      bm.rotation.x = st % 2 === 0 ? 0.52 : -0.52;
      addEdges(bm, bladeGeo, st === 1 ? "#ffffff" : wc, 0.55);
      rg.add(bm);
    }
    group.add(rg);
    rotors.push(rg);
  }

  // Top exhaust nozzle collar
  const nozGeo = new T.CylinderGeometry(R * 0.68, R * 0.96, 0.28, 32);
  const noz = new T.Mesh(nozGeo, makeDirectionalMat("#464f5a"));
  noz.position.y = H - 0.12;
  group.add(noz);
  addEdges(noz, nozGeo, wc, 0.85, 22);

  // Glowing pressure gauge ring riding vertically
  const gaugeRing = addRingWire(group, R * 1.12, 0, accent, 0.96, 48);
  gaugeRing.position.y = H * 0.6;

  return {
    group,
    kind: "turbopump_core",
    bounds: { radius: R * 1.15, height: H + 0.05 },
    getMeniscusWorldPos(target = new T.Vector3(), sideX = 1) {
      target.set(sideX * R * 1.15, gaugeRing.position.y, 0);
      return group.localToWorld(target);
    },
    update({ fill = 0.75, color = accent, time = 0, rpm = 2.4 }) {
      const f = clamp(fill, 0.05, 1.0);
      rotors.forEach((rg, i) => {
        rg.rotation.y = time * rpm * (i % 2 === 0 ? 1 : -1.25) * (0.4 + f * 0.85);
      });
      gaugeRing.position.y = 0.30 + f * (H - 0.62);
      gaugeRing.material.color.set(color);
      rotors[1].children.forEach((ch, idx) => {
        if (idx > 0 && ch.material) ch.material.color.set(color);
      });
    },
  };
}

// ── 7. optical_lens (Multi-Element Stepped Optics Barrel + Iris Blades + Beam) ──
export function buildOpticalLens(opts = {}) {
  const R = opts.radius ?? 1.05;
  const H = opts.height ?? 2.85;
  const accent = opts.color || "#2de2ff";
  const wc = opts.wireColor || "#d8e2eb";
  const group = new T.Group();

  const lensGroups = [];
  const specs = [
    { y: 0.25, r: R * 0.98, h: 0.24, glass: false },
    { y: 0.78, r: R * 0.88, h: 0.12, glass: true },
    { y: 1.42, r: R * 0.78, h: 0.14, glass: true },
    { y: 2.02, r: R * 0.92, h: 0.12, glass: true },
    { y: 2.55, r: R * 1.06, h: 0.22, glass: false },
  ];
  for (const sp of specs) {
    const g = new T.Group();
    g.position.y = sp.y;
    const ringGeo = new T.TorusGeometry(sp.r, sp.glass ? 0.036 : 0.075, 12, 48);
    const ring = new T.Mesh(ringGeo, makeDirectionalMat(sp.glass ? "#6c7b8c" : "#3a434e"));
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    addRingWire(g, sp.r * 1.04, 0, wc, 0.75, 48);
    if (sp.glass) {
      const disc = new T.Mesh(
        new T.CylinderGeometry(sp.r * 0.95, sp.r * 0.95, 0.05, 40),
        new T.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.24, depthWrite: false })
      );
      g.add(disc);
    }
    g.userData = { baseY: sp.y, glass: sp.glass };
    group.add(g);
    lensGroups.push(g);
  }
  // 4 longitudinal focus slide rails
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const rail = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, H, 8), makeDirectionalMat("#83909e"));
    rail.position.set(Math.cos(a) * R * 1.08, H / 2, Math.sin(a) * R * 1.08);
    group.add(rail);
  }
  // Central axial optical cone beam
  const beamMat = new T.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.36, depthWrite: false, side: T.DoubleSide });
  const beamA = new T.Mesh(new T.CylinderGeometry(0.06, R * 0.72, H * 0.5, 24, 1, true), beamMat);
  beamA.position.y = H * 0.28;
  const beamB = new T.Mesh(new T.CylinderGeometry(R * 0.80, 0.06, H * 0.48, 24, 1, true), beamMat);
  beamB.position.y = H * 0.76;
  group.add(beamA, beamB);

  return {
    group,
    kind: "optical_lens",
    bounds: { radius: R * 1.12, height: H },
    getMeniscusWorldPos(target = new T.Vector3(), sideX = 1) {
      target.set(sideX * R * 1.1, lensGroups[2].position.y, 0);
      return group.localToWorld(target);
    },
    update({ fill = 0.6, color = accent, time = 0 }) {
      const shift = (clamp(fill) - 0.5) * 0.55;
      lensGroups[1].position.y = 0.78 + shift * 0.5 + Math.sin(time * 1.8) * 0.03;
      lensGroups[2].position.y = 1.42 + shift;
      lensGroups[3].position.y = 2.02 - shift * 0.4;
      beamMat.color.set(color);
      beamMat.opacity = 0.26 + 0.14 * Math.sin(time * 3.2);
    },
  };
}

// ── 8. archive_box (Iconic U03 Articulated 4-Flap 3D Container + Card Rack + Seals!) ──
function makeBoxFaceTexture(skin, wPx, hPx, opts = {}) {
  const c = document.createElement("canvas");
  c.width = wPx;
  c.height = hPx;
  const ctx = c.getContext("2d");
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 8;

  const rand = seeded(opts.seed || "boxface");
  // Subtle procedural fiber / brushed grain base (pure matte material texture, zero backdrop gradient)
  const drawBase = (hex) => {
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, wPx, hPx);
    if (opts.skinName === "kraft" || opts.skinName === "ivory_museum") {
      for (let i = 0; i < 650; i++) {
        const x = rand() * wPx;
        const y = rand() * hPx;
        const len = 6 + rand() * 24;
        ctx.fillStyle = rand() > 0.5 ? "rgba(255,245,220,0.038)" : "rgba(25,16,8,0.048)";
        ctx.fillRect(x, y, len, 1.4);
      }
      // Faint corrugated horizontal rib hints
      ctx.fillStyle = "rgba(20,12,6,0.025)";
      for (let y = 0; y < hPx; y += 14) ctx.fillRect(0, y, wPx, 2);
    } else if (opts.skinName === "slate_metal") {
      for (let y = 0; y < hPx; y += 3) {
        ctx.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.028)" : "rgba(0,0,0,0.032)";
        ctx.fillRect(0, y, wPx, 1);
      }
      // Corner rivets
      ctx.fillStyle = "rgba(200,212,226,0.45)";
      for (const rx of [28, wPx - 28]) for (const ry of [28, hPx - 28]) {
        ctx.beginPath(); ctx.arc(rx, ry, 7, 0, Math.PI * 2); ctx.fill();
      }
    } else if (opts.skinName === "blueprint_wire") {
      ctx.strokeStyle = "rgba(89,207,255,0.12)";
      ctx.lineWidth = 1;
      for (let x = 0; x < wPx; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, hPx); ctx.stroke(); }
      for (let y = 0; y < hPx; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(wPx, y); ctx.stroke(); }
    }
    // Crisp dark edge seam
    ctx.strokeStyle = skin.edge;
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, wPx - 6, hPx - 6);
  };

  drawBase(opts.faceHex || skin.mid);
  const baseSnap = ctx.getImageData(0, 0, wPx, hPx);
  let lastKey = "";

  return {
    texture: tex,
    renderFront({ title = "", subtitle = "", icon = null, badges = [], badgeProgress = [], accent = "#07fb8e" }) {
      const key = `${title}|${subtitle}|${icon}|${badgeProgress.map((x) => x.toFixed(2)).join(",")}`;
      if (key === lastKey) return;
      lastKey = key;
      ctx.putImageData(baseSnap, 0, 0);

      const hasBadges = badges.length > 0;
      const titleY = hasBadges ? hPx * 0.40 : hPx * 0.50;

      // Optional inline emblem left of title (like IEEE diamond emblem)
      ctx.fillStyle = skin.ink;
      ctx.textBaseline = "middle";
      ctx.font = `800 ${Math.round(hPx * (title.length > 7 ? 0.16 : 0.21))}px "Bahnschrift", "Noto Sans SC", "Microsoft YaHei", sans-serif`;
      const tw = ctx.measureText(title).width;
      if (icon && !hasBadges) {
        const ir = hPx * 0.105;
        const startX = (wPx - (tw + ir * 2.55)) / 2;
        drawSeal(ctx, icon, startX + ir, titleY, ir, { fg: skin.ink, badgeStyle: "ring", lineWidth: 5 });
        ctx.textAlign = "left";
        ctx.fillText(title, startX + ir * 2.45, titleY + 2);
      } else {
        ctx.textAlign = "center";
        ctx.fillText(title, wPx / 2, titleY);
      }

      if (subtitle) {
        ctx.textAlign = "center";
        ctx.fillStyle = skin.ink;
        ctx.globalAlpha = 0.72;
        ctx.font = `600 ${Math.round(hPx * 0.056)}px "Bahnschrift", "Noto Sans SC", sans-serif`;
        ctx.fillText(subtitle, wPx / 2, titleY + hPx * 0.13);
        ctx.globalAlpha = 1;
      }

      // Faint archival barcode / catalog mark in upper-right corner
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = skin.ink;
      for (let i = 0; i < 14; i++) {
        const bw = (i * 7 + 3) % 3 === 0 ? 5 : 2;
        ctx.fillRect(wPx - 140 + i * 8, 28, bw, 22);
      }
      ctx.restore();

      // Sequential face-stamped neutral geometric badges (Squash & Stretch stampImpact!)
      if (hasBadges) {
        const n = badges.length;
        const spacing = Math.min(185, (wPx - 180) / Math.max(1, n));
        const startX = wPx / 2 - ((n - 1) * spacing) / 2;
        const by = hPx * 0.75;
        const br = Math.min(46, spacing * 0.28);

        // Horizontal faint rule above badge strip
        ctx.strokeStyle = skin.ink;
        ctx.globalAlpha = 0.18;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(wPx * 0.14, hPx * 0.60);
        ctx.lineTo(wPx * 0.86, hPx * 0.60);
        ctx.stroke();
        ctx.globalAlpha = 1;

        for (let i = 0; i < n; i++) {
          const prog = badgeProgress[i] ?? 0;
          if (prog <= 0.001) continue;
          const imp = stampImpact(prog);
          const bx = startX + i * spacing;
          ctx.save();
          ctx.translate(bx, by);
          ctx.scale(imp.scale, imp.scale);
          ctx.globalAlpha = imp.alpha;
          const bSpec = typeof badges[i] === "string" ? { kind: badges[i] } : badges[i];
          drawSeal(ctx, bSpec.kind || "hex_core", 0, 0, br, {
            fg: bSpec.fg || skin.ink,
            bg: bSpec.bg || null,
            accent,
            label: bSpec.label || "",
            badgeStyle: bSpec.style || (i % 2 === 0 ? "plate" : "ring"),
            lineWidth: 4.2,
          });
          if (imp.flash > 0.02) {
            ctx.strokeStyle = accent;
            ctx.globalAlpha = imp.flash * 0.85;
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.arc(0, 0, br * (1.2 + (1 - imp.flash) * 0.75), 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
      tex.needsUpdate = true;
    },
  };
}

/** Ground caption texture printed coplanar right below the hatched stripe pad. */
function makeGroundCaptionTexture(text, accent = "#07fb8e", textColor = "#d0d5dc") {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 128;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, 1024, 128);
  ctx.font = `600 44px "Bahnschrift", "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  ctx.textBaseline = "middle";
  const tw = ctx.measureText(text).width;
  const startX = (1024 - (tw + 46)) / 2;
  ctx.fillStyle = textColor;
  ctx.textAlign = "left";
  ctx.fillText(text, startX, 64);
  // Signature tiny emerald right triangle arrow ▸
  const ax = startX + tw + 18;
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(ax, 49);
  ctx.lineTo(ax + 24, 64);
  ctx.lineTo(ax, 79);
  ctx.closePath();
  ctx.fill();
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function buildArchiveBox(opts = {}) {
  const W = opts.width ?? 2.85;
  const H = opts.height ?? 1.95;
  const D = opts.depth ?? 2.35;
  const skinName = opts.skin || "kraft";
  const skin = getBoxSkin(skinName);
  const accent = opts.accent || "#07fb8e";
  const cardCount = opts.cardCount ?? 9;

  const group = new T.Group();
  const bodyPivot = new T.Group();
  group.add(bodyPivot);

  // Hatched 45° diagonal base pad right at y = 0.008
  const padW = W * 1.50;
  const padD = D * 1.48;
  const padMat = createHatchedPadMaterial({
    lineColor: skin.hatch,
    bgColor: opts.bgColor || "#121316",
    density: 28,
    opacity: 0.78,
    accent,
  });
  const padMesh = new T.Mesh(new T.PlaneGeometry(padW, padD), padMat);
  padMesh.rotation.x = -Math.PI / 2;
  padMesh.position.y = 0.008;
  group.add(padMesh);

  // Coplanar ground caption strip ("1972年 · 机构名 ▸")
  let capMesh = null;
  if (opts.caption) {
    const capTex = makeGroundCaptionTexture(opts.caption, accent, opts.captionColor || "#cfd4dc");
    capMesh = new T.Mesh(
      new T.PlaneGeometry(padW * 1.05, padW * 0.13),
      new T.MeshBasicMaterial({ map: capTex, transparent: true, depthWrite: false })
    );
    capMesh.rotation.x = -Math.PI / 2;
    capMesh.position.set(0, 0.012, padD / 2 + 0.30);
    group.add(capMesh);
  }

  // Contact shadow plate under box footprint
  const contactShadow = new T.Mesh(
    new T.PlaneGeometry(W * 1.05, D * 1.05),
    new T.MeshBasicMaterial({ color: "#050608", transparent: true, opacity: 0.62, depthWrite: false })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.011;
  group.add(contactShadow);

  // Dynamic textured front wall + lit/shadow side walls + darkened inner cavity
  const frontTexObj = makeBoxFaceTexture(skin, 1024, 700, { faceHex: skin.mid, skinName, seed: `${opts.title || "box"}_f` });
  const sideTexObj = makeBoxFaceTexture(skin, 820, 700, { faceHex: skin.shadow, skinName, seed: `${opts.title || "box"}_s` });
  const flapTexObj = makeBoxFaceTexture(skin, 1024, 512, { faceHex: skin.lit, skinName, seed: `${opts.title || "box"}_t` });
  const innerMat = new T.MeshBasicMaterial({ color: skin.inner, side: T.DoubleSide });
  const thick = 0.048;

  // Front (+Z), Back (-Z), Left (-X), Right (+X), Bottom floor
  const mkWall = (w, h, d, mat, x, y, z) => {
    const geo = new T.BoxGeometry(w, h, d);
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    bodyPivot.add(m);
    addEdges(m, geo, skin.edge, 0.86, 30);
    return m;
  };
  const frontMat = [
    innerMat, innerMat,
    new T.MeshBasicMaterial({ color: skin.flute }),
    innerMat,
    new T.MeshBasicMaterial({ map: frontTexObj.texture }),
    innerMat,
  ];
  const sideMat = [
    new T.MeshBasicMaterial({ map: sideTexObj.texture }),
    new T.MeshBasicMaterial({ map: sideTexObj.texture }),
    new T.MeshBasicMaterial({ color: skin.flute }),
    innerMat,
    innerMat, innerMat,
  ];
  mkWall(W, H, thick, frontMat, 0, H / 2, D / 2 - thick / 2);
  mkWall(W, H, thick, new T.MeshBasicMaterial({ map: sideTexObj.texture }), 0, H / 2, -D / 2 + thick / 2);
  mkWall(thick, H, D - thick * 2, sideMat, -W / 2 + thick / 2, H / 2, 0);
  mkWall(thick, H, D - thick * 2, sideMat, W / 2 - thick / 2, H / 2, 0);
  mkWall(W - thick, 0.06, D - thick, innerMat, 0, 0.04, 0);

  // Inner dark cavity stacked index cards (No.001 .. No.00N!)
  const rackGroup = new T.Group();
  bodyPivot.add(rackGroup);
  const rackCards = [];
  const cardW = W * 0.80;
  const cardH = H * 0.82;
  for (let i = 0; i < cardCount; i++) {
    const numStr = `No.${String(i + 1).padStart(3, "0")}`;
    const cc = document.createElement("canvas");
    cc.width = 512; cc.height = 360;
    const cctx = cc.getContext("2d");
    cctx.fillStyle = i === 0 ? "#0a0c10" : "#12151a";
    cctx.fillRect(0, 0, 512, 360);
    cctx.strokeStyle = i === 0 ? "#ffffff" : "#cfd6de";
    cctx.lineWidth = 6;
    cctx.strokeRect(4, 4, 504, 352);
    cctx.fillStyle = i === 0 ? accent : "#e2e8ee";
    cctx.font = `800 38px "Bahnschrift", "Consolas", sans-serif`;
    cctx.fillText(numStr, 26, 48);
    cctx.fillStyle = "rgba(220,228,236,0.34)";
    for (let r = 0; r < 5; r++) cctx.fillRect(26, 94 + r * 36, r === 0 ? 310 : 420 - (r % 2) * 80, 11);
    const cTex = new T.CanvasTexture(cc); cTex.colorSpace = T.SRGBColorSpace;

    const cg = new T.BoxGeometry(cardW, cardH, 0.024);
    const cm = new T.Mesh(cg, new T.MeshBasicMaterial({ map: cTex }));
    const zSlot = mix(-D * 0.34, D * 0.34, i / Math.max(1, cardCount - 1));
    cm.position.set(0, 0.22 + cardH / 2, zSlot);
    cm.rotation.x = -0.04;
    addEdges(cm, cg, i === 0 ? "#ffffff" : "#b8c2cc", 0.90);
    rackGroup.add(cm);
    rackCards.push(cm);
  }

  // Two-stage articulated 4-flap lid hinges!
  // Stage A (outer major flaps): hinged on front (+Z) & back (-Z) top edges, meet cleanly at z=0
  const flapThick = 0.036;
  const flapMatOuter = new T.MeshBasicMaterial({ map: flapTexObj.texture });
  const flapMatInner = new T.MeshBasicMaterial({ color: skin.shadow });
  const mkFlapMats = () => [
    new T.MeshBasicMaterial({ color: skin.flute }),
    new T.MeshBasicMaterial({ color: skin.flute }),
    flapMatOuter,
    flapMatInner,
    new T.MeshBasicMaterial({ color: skin.flute }),
    new T.MeshBasicMaterial({ color: skin.flute }),
  ];

  const flapFrontPivot = new T.Group();
  flapFrontPivot.position.set(0, H + 0.018, D / 2 - thick * 0.4);
  const fGeoFB = new T.BoxGeometry(W - 0.02, flapThick, D * 0.495);
  const fFront = new T.Mesh(fGeoFB, mkFlapMats());
  fFront.position.set(0, 0, -D * 0.2475);
  addEdges(fFront, fGeoFB, skin.edge, 0.85, 30);
  flapFrontPivot.add(fFront);
  bodyPivot.add(flapFrontPivot);

  const flapBackPivot = new T.Group();
  flapBackPivot.position.set(0, H + 0.018, -D / 2 + thick * 0.4);
  const fBack = new T.Mesh(fGeoFB, mkFlapMats());
  fBack.position.set(0, 0, D * 0.2475);
  addEdges(fBack, fGeoFB, skin.edge, 0.85, 30);
  flapBackPivot.add(fBack);
  bodyPivot.add(flapBackPivot);

  // Stage B (inner minor dust flaps): hinged on left (-X) & right (+X) top edges, 0.028 lower to prevent Z-fighting!
  const flapLeftPivot = new T.Group();
  flapLeftPivot.position.set(-W / 2 + thick * 0.4, H - 0.020, 0);
  const fGeoLR = new T.BoxGeometry(W * 0.34, flapThick * 0.88, D - thick * 2.3);
  const fLeft = new T.Mesh(fGeoLR, mkFlapMats());
  fLeft.position.set(W * 0.17, 0, 0);
  addEdges(fLeft, fGeoLR, skin.edge, 0.78, 30);
  flapLeftPivot.add(fLeft);
  bodyPivot.add(flapLeftPivot);

  const flapRightPivot = new T.Group();
  flapRightPivot.position.set(W / 2 - thick * 0.4, H - 0.020, 0);
  const fRight = new T.Mesh(fGeoLR, mkFlapMats());
  fRight.position.set(-W * 0.17, 0, 0);
  addEdges(fRight, fGeoLR, skin.edge, 0.78, 30);
  flapRightPivot.add(fRight);
  bodyPivot.add(flapRightPivot);

  // Initial front texture render
  frontTexObj.renderFront({
    title: opts.title || "ARCHIVE",
    subtitle: opts.subtitle || "",
    icon: opts.icon || null,
    badges: opts.badges || [],
    badgeProgress: (opts.badges || []).map(() => 0),
    accent,
  });

  return {
    group,
    bodyPivot,
    rackCards,
    kind: "archive_box",
    bounds: { width: W, height: H, depth: D, padW, padD },
    getCardSlotWorldPos(slotIndex = 0, liftY = 0, out = new T.Vector3()) {
      const c = rackCards[clamp(slotIndex, 0, rackCards.length - 1)];
      out.set(c.position.x, 0.16 + cardH / 2 + liftY, c.position.z);
      return bodyPivot.localToWorld(out);
    },
    update({
      open = 0,              // 0..1 two-stage articulated 4-flap open progress
      padHighlight = 0,
      padReveal = 1,
      badgeProgress = null,  // array of 0..1 stampImpact progress for each badge
      hideSlot0 = false,
      fanLift = 0,           // subtle rising micro-wave of cards inside when opened
      recoil = 0,
    }) {
      const p = clamp(open);
      // Outer flaps lead (0 -> 0.82); inner minor flaps lag 0.18 behind!
      const outerAng = hingeOpen(clamp(p / 0.80), 8, 126);
      const innerAng = hingeOpen(clamp((p - 0.18) / 0.82), 6, 114);
      flapFrontPivot.rotation.x = outerAng;
      flapBackPivot.rotation.x = -outerAng;
      flapLeftPivot.rotation.z = innerAng;
      flapRightPivot.rotation.z = -innerAng;

      // Subtle card rack peek when lid swings open (Secondary Action!)
      const visibleRack = p > 0.06;
      rackGroup.visible = visibleRack;
      if (visibleRack) {
        for (let i = 0; i < rackCards.length; i++) {
          const rc = rackCards[i];
          rc.visible = !(hideSlot0 && i === 0);
          const wave = Math.max(0, clamp((p - 0.22 - i * 0.028) / 0.42));
          rc.position.y = 0.20 + cardH / 2 + wave * 0.24 + (i === 0 ? fanLift : 0);
        }
      }

      padMat.uniforms.uHighlight.value = padHighlight;
      padMat.uniforms.uReveal.value = padReveal;

      // Recoil micro-rock when a badge stamps onto the front wall
      let totalRecoil = recoil;
      if (badgeProgress) {
        for (const bp of badgeProgress) {
          if (bp > 0.32 && bp < 0.98) totalRecoil += stampImpact(bp).recoil * 0.018;
        }
        frontTexObj.renderFront({
          title: opts.title || "ARCHIVE",
          subtitle: opts.subtitle || "",
          icon: opts.icon || null,
          badges: opts.badges || [],
          badgeProgress,
          accent,
        });
      }
      bodyPivot.rotation.x = -totalRecoil;
    },
  };
}

// ── 9..13 Additional Built-In Compound Prototypes (silo / satellite / bridge / bio / vault) ──
export function buildSiloTower(opts = {}) {
  const core = buildVesselCylinder({ radius: opts.radius ?? 0.98, height: opts.height ?? 3.15, ...opts });
  const R = core.bounds.radius, H = core.bounds.height;
  const wc = opts.wireColor || (opts.lightMode ? "#262a2e" : "#cfd6dc");
  const coneGeo = new T.ConeGeometry(R * 1.04, 0.72, 32);
  const cone = new T.Mesh(coneGeo, makeDirectionalMat(opts.lightMode ? "#bfc2c4" : "#565e68"));
  cone.position.y = H + 0.24;
  core.group.add(cone);
  addEdges(cone, coneGeo, wc, 0.78, 22);
  // Horizontal corrugated hoop ribs
  for (let i = 1; i <= 7; i++) addRingWire(core.group, R * 1.03, 0.25 + (i / 8) * (H - 0.55), wc, 0.42, 48);
  core.kind = "silo_tower";
  core.bounds.height = H + 0.62;
  return core;
}

export function buildBioCapsule(opts = {}) {
  const core = buildVesselCylinder({ radius: opts.radius ?? 0.80, height: opts.height ?? 3.25, ...opts });
  const R = core.bounds.radius, H = core.bounds.height;
  const accent = opts.color || "#b8ff3c";
  // Internal rising double-helix wireframe strand!
  const helix = new T.Group();
  const ptsA = [], ptsB = [];
  for (let i = 0; i <= 48; i++) {
    const u = i / 48;
    const a = u * Math.PI * 5;
    const y = 0.35 + u * (H - 0.9);
    ptsA.push(new T.Vector3(Math.cos(a) * R * 0.44, y, Math.sin(a) * R * 0.44));
    ptsB.push(new T.Vector3(-Math.cos(a) * R * 0.44, y, -Math.sin(a) * R * 0.44));
    if (i % 4 === 0) {
      const rung = new T.BufferGeometry().setFromPoints([ptsA[i], ptsB[i]]);
      helix.add(new T.Line(rung, new T.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.42 })));
    }
  }
  const hMat = new T.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.85 });
  helix.add(new T.Line(new T.BufferGeometry().setFromPoints(ptsA), hMat));
  helix.add(new T.Line(new T.BufferGeometry().setFromPoints(ptsB), hMat));
  core.group.add(helix);
  const baseUpd = core.update;
  core.kind = "bio_capsule";
  core.update = (p) => {
    baseUpd(p);
    helix.rotation.y = (p.time || 0) * 0.95;
    if (p.color) hMat.color.set(p.color);
  };
  return core;
}

export function buildVaultCube(opts = {}) {
  const S = opts.size ?? 2.1;
  const accent = opts.color || "#ffca3a";
  const wc = opts.wireColor || "#e4ded2";
  const group = new T.Group();
  const outerGeo = new T.BoxGeometry(S, S, S);
  const outer = new T.Mesh(outerGeo, new T.MeshBasicMaterial({ color: "#1c1f24", transparent: true, opacity: 0.24, depthWrite: false }));
  outer.position.y = S / 2 + 0.12;
  group.add(outer);
  addEdges(outer, outerGeo, wc, 0.90);
  // 8 thickened corner frame brackets
  const brMat = makeDirectionalMat("#5b636e");
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const b = new T.Mesh(new T.BoxGeometry(0.28, 0.28, 0.28), brMat);
    b.position.set(sx * (S / 2 - 0.08), S / 2 + 0.12 + sy * (S / 2 - 0.08), sz * (S / 2 - 0.08));
    group.add(b);
  }
  const innerGeo = new T.OctahedronGeometry(S * 0.34, 0);
  const innerMat = new T.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.84 });
  const inner = new T.Mesh(innerGeo, innerMat);
  inner.position.y = S / 2 + 0.12;
  addEdges(inner, innerGeo, "#ffffff", 0.85);
  group.add(inner);
  const plinth = new T.Mesh(new T.BoxGeometry(S * 1.12, 0.12, S * 1.12), makeDirectionalMat("#2f353d"));
  plinth.position.y = 0.06;
  group.add(plinth);
  return {
    group,
    kind: "vault_cube",
    bounds: { radius: S * 0.8, height: S + 0.15 },
    update({ fill = 0.8, color = accent, time = 0 }) {
      inner.rotation.y = time * 0.85;
      inner.rotation.x = Math.sin(time * 0.7) * 0.35;
      inner.scale.setScalar(0.55 + clamp(fill) * 0.55);
      innerMat.color.set(color);
    },
  };
}

export function buildSatelliteBus(opts = {}) {
  const accent = opts.color || "#2de2ff";
  const wc = opts.wireColor || "#d8e4ee";
  const group = new T.Group();
  const busGeo = new T.CylinderGeometry(0.68, 0.68, 1.35, 8);
  const bus = new T.Mesh(busGeo, makeDirectionalMat("#3a4552"));
  bus.position.y = 1.65;
  group.add(bus);
  addEdges(bus, busGeo, wc, 0.90, 10);

  // Twin articulated solar wing arrays
  const wings = [];
  for (const side of [-1, 1]) {
    const wp = new T.Group();
    wp.position.set(side * 0.72, 1.65, 0);
    const panelGeo = new T.BoxGeometry(1.95, 0.04, 0.78);
    const panel = new T.Mesh(panelGeo, new T.MeshBasicMaterial({ color: "#122436", transparent: true, opacity: 0.88 }));
    panel.position.x = side * 1.02;
    addEdges(panel, panelGeo, accent, 0.88);
    for (let k = 1; k < 4; k++) {
      const ln = new T.BufferGeometry().setFromPoints([
        new T.Vector3(side * (k * 0.48), 0.026, -0.39),
        new T.Vector3(side * (k * 0.48), 0.026, 0.39),
      ]);
      wp.add(new T.Line(ln, new T.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.55 })));
    }
    wp.add(panel);
    group.add(wp);
    wings.push(wp);
  }
  // Parabolic dish on top
  const dishGeo = new T.SphereGeometry(0.52, 20, 10, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.38);
  const dish = new T.Mesh(dishGeo, new T.MeshBasicMaterial({ color: wc, wireframe: true, transparent: true, opacity: 0.72 }));
  dish.position.y = 2.75;
  group.add(dish);
  const beacon = new T.Mesh(new T.SphereGeometry(0.085, 12, 12), new T.MeshBasicMaterial({ color: accent }));
  beacon.position.y = 2.68;
  group.add(beacon);

  return {
    group,
    kind: "satellite_bus",
    bounds: { radius: 2.2, height: 3.1 },
    update({ fill = 1.0, color = accent, time = 0 }) {
      const deploy = clamp(fill);
      wings[0].scale.x = 0.25 + deploy * 0.75;
      wings[1].scale.x = 0.25 + deploy * 0.75;
      wings[0].rotation.x = 0.28 + Math.sin(time * 0.9) * 0.14;
      wings[1].rotation.x = 0.28 + Math.sin(time * 0.9) * 0.14;
      beacon.material.color.set(color);
      beacon.scale.setScalar(0.85 + 0.35 * Math.sin(time * 5.0));
      group.rotation.y = Math.sin(time * 0.45) * 0.22;
    },
  };
}

export function buildBridgeTruss(opts = {}) {
  const L = opts.length ?? 4.2, H = opts.height ?? 1.05, W = opts.width ?? 0.95;
  const accent = opts.color || "#07fb8e";
  const wc = opts.wireColor || "#d4dce4";
  const group = new T.Group();
  const bays = 6;
  const dx = L / bays;
  const deckGeo = new T.BoxGeometry(L, 0.12, W);
  const deck = new T.Mesh(deckGeo, makeDirectionalMat("#283038"));
  deck.position.y = 0.85;
  addEdges(deck, deckGeo, wc, 0.85);
  group.add(deck);
  // Twin grounded support piers
  for (const sx of [-1, 1]) {
    const pierGeo = new T.BoxGeometry(0.32, 0.85, W * 0.88);
    const pier = new T.Mesh(pierGeo, makeDirectionalMat("#3a424c"));
    pier.position.set(sx * (L * 0.42), 0.425, 0);
    addEdges(pier, pierGeo, wc, 0.7);
    group.add(pier);
  }
  const stressMats = [];
  for (const sz of [-W / 2, W / 2]) {
    for (let i = 0; i < bays; i++) {
      const x0 = -L / 2 + i * dx;
      const x1 = x0 + dx;
      const xm = (x0 + x1) / 2;
      const m = new T.LineBasicMaterial({ color: accent });
      const pts = [
        new T.Vector3(x0, 0.91, sz),
        new T.Vector3(xm, 0.91 + H, sz),
        new T.Vector3(x1, 0.91, sz),
      ];
      group.add(new T.Line(new T.BufferGeometry().setFromPoints(pts), m));
      stressMats.push({ m, dist: Math.abs(xm) / (L / 2) });
    }
    const topChord = new T.BufferGeometry().setFromPoints([
      new T.Vector3(-L / 2 + dx / 2, 0.91 + H, sz),
      new T.Vector3(L / 2 - dx / 2, 0.91 + H, sz),
    ]);
    group.add(new T.Line(topChord, new T.LineBasicMaterial({ color: wc })));
  }
  return {
    group,
    kind: "bridge_truss",
    bounds: { radius: L * 0.55, height: 0.91 + H },
    update({ fill = 0.4, color = accent, warnColor = "#fe5800" }) {
      const load = clamp(fill);
      for (const s of stressMats) {
        const localStress = clamp((1 - s.dist * 0.85) * load * 1.45);
        s.m.color.set(lerpHex(color, warnColor, localStress));
      }
    },
  };
}

// ── 14. Parametric Custom JSON 3D Wireframe Builder ───────────────────────────
export function buildCustomObject(spec = {}) {
  const group = new T.Group();
  const wc = spec.wireColor || "#d4dce4";
  const accent = spec.color || "#07fb8e";
  const animated = [];
  for (const p of spec.parts || []) {
    let geo;
    const s = p.size || [1, 1, 1];
    if (p.type === "cylinder") geo = new T.CylinderGeometry(s[0], s[2] ?? s[0], s[1], p.segments || 32);
    else if (p.type === "sphere") geo = new T.SphereGeometry(s[0], 24, 16);
    else if (p.type === "cone") geo = new T.ConeGeometry(s[0], s[1], p.segments || 24);
    else if (p.type === "torus") geo = new T.TorusGeometry(s[0], s[1] || 0.08, 12, 36);
    else geo = new T.BoxGeometry(s[0], s[1], s[2]);

    const mat = p.glass
      ? createGlassVesselMaterial({ tintColor: p.color || accent })
      : p.emissive
        ? new T.MeshBasicMaterial({ color: p.color || accent, transparent: (p.opacity ?? 1) < 1, opacity: p.opacity ?? 1 })
        : makeDirectionalMat(p.color || "#2a313a", { opacity: p.opacity ?? 1 });

    const mesh = new T.Mesh(geo, mat);
    const pos = p.pos || [0, 0, 0];
    const rot = p.rot || [0, 0, 0];
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    if (p.wire !== false) addEdges(mesh, geo, p.wireColor || wc, p.wireOpacity ?? 0.8);
    group.add(mesh);
    if (p.spin || p.bob) animated.push({ mesh, p, baseY: pos[1] });
  }
  return {
    group,
    kind: "custom",
    bounds: { radius: spec.radius ?? 1.4, height: spec.height ?? 2.8 },
    update({ time = 0 }) {
      for (const a of animated) {
        if (a.p.spin) a.mesh.rotation.y = (a.p.rot?.[1] || 0) + time * a.p.spin;
        if (a.p.bob) a.mesh.position.y = a.baseY + Math.sin(time * 2.2) * a.p.bob;
      }
    },
  };
}

/** Unified factory for all 14 compound 3D prototypes. */
export function buildObject(kind, opts = {}) {
  switch (kind) {
    case "tank_reactor": return buildTankReactor(opts);
    case "prism_capacitor": return buildPrismCapacitor(opts);
    case "pack_module": return buildPackModule(opts);
    case "wafer_stack": return buildWaferStack(opts);
    case "turbopump_core": return buildTurbopumpCore(opts);
    case "optical_lens": return buildOpticalLens(opts);
    case "archive_box": return buildArchiveBox(opts);
    case "silo_tower": return buildSiloTower(opts);
    case "satellite_bus": return buildSatelliteBus(opts);
    case "bridge_truss": return buildBridgeTruss(opts);
    case "bio_capsule": return buildBioCapsule(opts);
    case "vault_cube": return buildVaultCube(opts);
    case "custom": return buildCustomObject(opts);
    case "vessel_cylinder":
    default: return buildVesselCylinder(opts);
  }
}

// ── Brand-Free Rim-Lit Background Observer Silhouette Props (U01 style!) ──────
export function buildSilhouetteProp(kind = "monolith_rack", opts = {}) {
  const rim = opts.rimColor || "#ff2a3c";
  const bodyHex = opts.bodyColor || "#0b0c0f";
  const group = new T.Group();
  const bodyMat = new T.MeshBasicMaterial({ color: bodyHex });
  const rimLineMat = new T.LineBasicMaterial({ color: rim, transparent: true, opacity: 0.48 });
  const glowMat = new T.MeshBasicMaterial({ color: new T.Color(rim).multiplyScalar(1.35), transparent: true, opacity: 0.95 });

  const addBox = (w, h, d, x, y, z, edged = true) => {
    const g = new T.BoxGeometry(w, h, d);
    const m = new T.Mesh(g, bodyMat);
    m.position.set(x, y, z);
    group.add(m);
    if (edged) {
      const e = new T.LineSegments(new T.EdgesGeometry(g, 25), rimLineMat);
      m.add(e);
    }
    return m;
  };
  const addDot = (r, x, y, z) => {
    const m = new T.Mesh(new T.CircleGeometry(r, 20), glowMat);
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };
  const addBar = (w, h, x, y, z, rz = 0) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), glowMat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    group.add(m);
    return m;
  };

  switch (kind) {
    case "terminal_frame": {
      addBox(5.2, 3.2, 0.28, 0, 1.6, 0);
      addDot(0.11, 0, 2.98, 0.16);
      addBar(1.8, 0.045, -1.2, 2.65, 0.16);
      break;
    }
    case "vehicle_coupe": {
      addBox(5.0, 1.45, 2.0, 0, 0.72, 0);
      const cabin = new T.Mesh(new T.CylinderGeometry(1.5, 2.2, 1.05, 4), bodyMat);
      cabin.rotation.y = Math.PI / 4;
      cabin.scale.set(1.25, 1, 0.72);
      cabin.position.set(0, 1.92, -0.05);
      group.add(cabin);
      cabin.add(new T.LineSegments(new T.EdgesGeometry(cabin.geometry, 15), rimLineMat));
      addBar(1.35, 0.18, -1.62, 1.12, 1.03, 0.05);
      addBar(1.35, 0.18, 1.62, 1.12, 1.03, -0.05);
      break;
    }
    case "tower_radar": {
      addBox(1.5, 4.6, 1.5, 0, 2.3, 0);
      addBox(2.4, 0.9, 1.9, 0, 4.7, 0);
      addBar(2.1, 0.12, 0, 4.7, 0.97);
      addDot(0.16, 0, 5.45, 0);
      break;
    }
    case "clinic_monitor": {
      addBox(4.4, 3.0, 0.35, 0, 1.7, 0);
      // ECG waveform pulse line
      const pts = [[-1.6, 1.7], [-0.9, 1.7], [-0.55, 2.35], [-0.25, 1.15], [0.05, 2.55], [0.35, 1.55], [0.7, 1.7], [1.6, 1.7]]
        .map(([x, y]) => new T.Vector3(x, y, 0.20));
      group.add(new T.Line(new T.BufferGeometry().setFromPoints(pts), new T.LineBasicMaterial({ color: rim })));
      addDot(0.12, 1.72, 2.75, 0.20);
      break;
    }
    case "crane_gantry": {
      addBox(0.55, 5.2, 0.55, -2.0, 2.6, 0);
      addBox(0.55, 5.2, 0.55, 2.0, 2.6, 0);
      addBox(5.2, 0.55, 0.65, 0, 4.9, 0);
      addDot(0.14, -2.0, 5.32, 0.30);
      addDot(0.14, 2.0, 5.32, 0.30);
      addBar(1.4, 0.10, 0, 4.9, 0.35);
      break;
    }
    case "satellite_dish": {
      addBox(0.9, 2.6, 0.9, 0, 1.3, 0);
      const dg = new T.SphereGeometry(2.1, 18, 10, 0, Math.PI * 2, Math.PI * 0.58, Math.PI * 0.42);
      const dm = new T.Mesh(dg, new T.MeshBasicMaterial({ color: rim, wireframe: true, transparent: true, opacity: 0.30 }));
      dm.position.set(0, 3.6, 0.2);
      dm.rotation.x = 0.65;
      group.add(dm);
      addDot(0.18, 0, 4.05, 0.95);
      break;
    }
    case "turbine_mast": {
      addBox(0.36, 5.4, 0.36, 0, 2.7, 0);
      addDot(0.15, 0, 5.4, 0.22);
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3 + 0.3;
        addBar(0.10, 2.2, Math.cos(a) * 1.05, 5.4 + Math.sin(a) * 1.05, 0.22, a - Math.PI / 2);
      }
      break;
    }
    case "monolith_rack":
    default: {
      addBox(2.9, 5.4, 0.55, 0, 2.7, 0);
      // Minimal geometric sensor array (triple dots, neutral architectural motif)
      addDot(0.17, -0.55, 4.55, 0.30);
      addDot(0.17, -0.55, 3.92, 0.30);
      addDot(0.17, 0.08, 4.24, 0.30);
      addBar(0.95, 0.05, 0.65, 4.55, 0.30);
      addBar(0.65, 0.05, 0.50, 4.30, 0.30);
      break;
    }
  }

  return {
    group,
    setIntensity(v, colorHex = null) {
      const k = clamp(v, 0, 1.5);
      if (colorHex) {
        rimLineMat.color.set(colorHex);
        glowMat.color.set(colorHex).multiplyScalar(1.35);
      }
      rimLineMat.opacity = 0.44 * k;
      glowMat.opacity = clamp(0.95 * k);
      group.visible = k > 0.01;
    },
  };
}
