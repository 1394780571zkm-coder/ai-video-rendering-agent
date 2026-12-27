// 10 Brand-Free Multi-Part 3D Hardware Prototypes (5 Screen Devices + 5 Wireframe Units)
// Every prototype features beveled metallic frames, tactile buttons/ports, animated plug-in cable,
// directional face shading, contact shadows, and brand-free technical silkscreen textures.

import * as THREE from "./assets/vendor/three/three.module.min.js";
import { createContactShadowMaterial } from "./shaders.mjs";
import { roundRectPath } from "./hudCanvas.mjs";

const FONT_MONO = '"Consolas", "Cascadia Mono", monospace';
const FONT_ZH = '"Microsoft YaHei", "PingFang SC", sans-serif';

function createRoundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const hw = w * 0.5;
  const hh = h * 0.5;
  const rad = Math.min(r, hw * 0.9, hh * 0.9);
  s.moveTo(-hw + rad, -hh);
  s.lineTo(hw - rad, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + rad);
  s.lineTo(hw, hh - rad);
  s.quadraticCurveTo(hw, hh, hw - rad, hh);
  s.lineTo(-hw + rad, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - rad);
  s.lineTo(-hw, -hh + rad);
  s.quadraticCurveTo(-hw, -hh, -hw + rad, -hh);
  return s;
}

// ============================================================================
// PART A: 5 INTERACTIVE SCREEN DEVICE MOCKUPS (U01 Style & Cross-Domain Variants)
// Types: "smartphone" | "tablet_console" | "handheld_meter" | "server_blade" | "cockpit_display"
// ============================================================================
const DEVICE_SPECS = {
  smartphone:      { w: 2.38, h: 4.86, d: 0.22, r: 0.34, bezel: 0.13, screenW: 512, screenH: 1024, cable: true },
  tablet_console:  { w: 3.65, h: 4.72, d: 0.20, r: 0.28, bezel: 0.16, screenW: 768, screenH: 1024, cable: true },
  handheld_meter:  { w: 2.68, h: 4.68, d: 0.34, r: 0.22, bezel: 0.22, screenW: 512, screenH: 1024, cable: true },
  server_blade:    { w: 3.20, h: 4.95, d: 0.38, r: 0.10, bezel: 0.20, screenW: 640, screenH: 1024, cable: true },
  cockpit_display: { w: 4.40, h: 3.40, d: 0.28, r: 0.18, bezel: 0.18, screenW: 896, screenH: 704,  cable: false },
};

export function buildDeviceMockup(type = "smartphone", palette) {
  const spec = DEVICE_SPECS[type] || DEVICE_SPECS.smartphone;
  const group = new THREE.Group();

  // 1. Contact shadow flush on desk y=0.004
  const shadowGeo = new THREE.PlaneGeometry(spec.w * 1.24, spec.h * 1.18);
  const shadowMesh = new THREE.Mesh(shadowGeo, createContactShadowMaterial());
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.005;
  group.add(shadowMesh);

  // 2. Extruded Titanium / Anodized Metallic Chassis lying flat on XZ plane
  const bodyShape = createRoundedRectShape(spec.w, spec.h, spec.r);
  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: spec.d,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.032,
    bevelSegments: 4,
    curveSegments: 24,
  });
  bodyGeo.rotateX(-Math.PI / 2);

  const metalMat = new THREE.MeshStandardMaterial({
    color: palette.bezelMetalNum,
    metalness: 0.78,
    roughness: 0.32,
  });
  const bodyMesh = new THREE.Mesh(bodyGeo, metalMat);
  bodyMesh.position.y = 0.04;
  group.add(bodyMesh);

  // 3. Recessed Obsidian Front Glass Plate (clear step above metal rim)
  const glassShape = createRoundedRectShape(spec.w - 0.07, spec.h - 0.07, Math.max(0.05, spec.r - 0.04));
  const glassGeo = new THREE.ShapeGeometry(glassShape, 24);
  glassGeo.rotateX(-Math.PI / 2);
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x090b0d,
    metalness: 0.25,
    roughness: 0.14,
  });
  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  glassMesh.position.y = spec.d + 0.078;
  group.add(glassMesh);

  // 4. Fine metallic chamfer highlight rim around front bezel (catches studio key light!)
  const rimPts = bodyShape.getPoints(48);
  const rimGeo = new THREE.BufferGeometry().setFromPoints(
    rimPts.map((p) => new THREE.Vector3(p.x, spec.d + 0.082, -p.y))
  );
  const rimMat = new THREE.LineBasicMaterial({ color: palette.bezelHighlight, transparent: true, opacity: 0.55 });
  group.add(new THREE.LineLoop(rimGeo, rimMat));

  // 5. Tactile Hardware Details: Side Power & Volume Buttons + Acoustic Earpiece Slit / Sensor Island
  const btnMat = new THREE.MeshStandardMaterial({ color: palette.bezelHighlight, metalness: 0.85, roughness: 0.26 });
  // Right power key
  const pwrBtn = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.44), btnMat);
  pwrBtn.position.set(spec.w * 0.5 + 0.03, 0.04 + spec.d * 0.52, -spec.h * 0.16);
  group.add(pwrBtn);
  // Left dual volume keys
  [-0.22, -0.08].forEach((fz) => {
    const vBtn = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.085, 0.30), btnMat);
    vBtn.position.set(-spec.w * 0.5 - 0.03, 0.04 + spec.d * 0.52, spec.h * fz);
    group.add(vBtn);
  });

  // Top speaker slit & neutral sensor pill
  const topZ = -spec.h * 0.5 + spec.bezel * 0.72;
  const slit = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.014, 0.045),
    new THREE.MeshBasicMaterial({ color: 0x1c2026 })
  );
  slit.position.set(0, spec.d + 0.088, topZ);
  group.add(slit);

  // Industrial corner fasteners for rugged / server / meter variants
  if (type === "handheld_meter" || type === "server_blade" || type === "cockpit_display") {
    const screwGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.02, 12);
    const screwMat = new THREE.MeshStandardMaterial({ color: 0x8a94a0, metalness: 0.9, roughness: 0.25 });
    const sx = spec.w * 0.5 - 0.14;
    const sz = spec.h * 0.5 - 0.14;
    [[-sx, -sz], [sx, -sz], [-sx, sz], [sx, sz]].forEach(([x, z]) => {
      const m = new THREE.Mesh(screwGeo, screwMat);
      m.position.set(x, spec.d + 0.086, z);
      group.add(m);
    });
  }

  // 6. High-Resolution Dynamic OLED Screen Mesh
  const canvas = document.createElement("canvas");
  canvas.width = spec.screenW;
  canvas.height = spec.screenH;
  const ctx = canvas.getContext("2d");
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;

  const sw = spec.w - spec.bezel * 2;
  const sh = spec.h - spec.bezel * 2;
  const scrGeo = new THREE.PlaneGeometry(sw, sh);
  scrGeo.rotateX(-Math.PI / 2);
  const scrMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  const scrMesh = new THREE.Mesh(scrGeo, scrMat);
  scrMesh.position.y = spec.d + 0.084;
  group.add(scrMesh);

  // 7. Animated Plug-in Telemetry/Power Cable Assembly at Bottom Port (Video 28 S05!)
  const cableGroup = new THREE.Group();
  const plugBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.14, 0.44),
    new THREE.MeshStandardMaterial({ color: 0xd0d6de, metalness: 0.25, roughness: 0.35 })
  );
  plugBody.position.set(0, 0.04 + spec.d * 0.48, 0.22);
  cableGroup.add(plugBody);

  const strainRelief = new THREE.Mesh(
    new THREE.CylinderGeometry(0.062, 0.075, 0.24, 14),
    new THREE.MeshStandardMaterial({ color: 0xbac2cc, metalness: 0.2, roughness: 0.45 })
  );
  strainRelief.rotation.x = Math.PI / 2;
  strainRelief.position.set(0, 0.04 + spec.d * 0.48, 0.54);
  cableGroup.add(strainRelief);

  const cord = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.042, 2.2, 12),
    new THREE.MeshStandardMaterial({ color: 0xc8cfd8, metalness: 0.15, roughness: 0.55 })
  );
  cord.rotation.x = Math.PI / 2;
  cord.position.set(0, 0.04 + spec.d * 0.48, 1.72);
  cableGroup.add(cord);

  // Tiny status LED on plug connector
  const plugLedMat = new THREE.MeshBasicMaterial({ color: palette.signalNum });
  const plugLed = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 0.035), plugLedMat);
  plugLed.position.set(0, 0.04 + spec.d * 0.48 + 0.075, 0.18);
  cableGroup.add(plugLed);

  cableGroup.position.set(0, 0, spec.h * 0.5 + 0.02);
  cableGroup.visible = spec.cable;
  group.add(cableGroup);

  function setCablePlug(progress, activeColorNum = palette.signalNum) {
    if (!spec.cable) return;
    const p = Math.max(0, Math.min(1, progress));
    cableGroup.visible = p > 0.01;
    // Slides upward smoothly into bottom port from outside
    cableGroup.position.z = spec.h * 0.5 + 0.01 + (1 - p) * 1.45;
    plugLedMat.color.setHex(activeColorNum);
    plugLed.visible = p > 0.92;
  }

  return {
    group,
    spec,
    canvas,
    ctx,
    texture: tex,
    setCablePlug,
    markDirty() { tex.needsUpdate = true; },
  };
}

// ============================================================================
// PART B: 5 BRAND-FREE WIREFRAME PRECISION HARDWARE UNITS (U02 Style!)
// Types: "battery_cell" | "compute_chip" | "satellite_bus" | "turbine_core" | "vault_module"
// ============================================================================
const WIREFRAME_SPECS = {
  battery_cell:  { w: 6.20, d: 2.15, h: 0.34, code: "CELL-HV80",  subtitle: "HIGH-DENSITY LITHIUM CELL" },
  compute_chip:  { w: 5.40, d: 2.50, h: 0.36, code: "NPU-X900",   subtitle: "SILICON THERMAL PACKAGE" },
  satellite_bus: { w: 6.00, d: 2.25, h: 0.46, code: "ORB-TH42",   subtitle: "ORBITAL THERMAL BUS UNIT" },
  turbine_core:  { w: 6.40, d: 2.20, h: 0.44, code: "TRB-BL12",   subtitle: "TURBINE FATIGUE MONITOR" },
  vault_module:  { w: 5.80, d: 2.30, h: 0.38, code: "SEC-HSM8",   subtitle: "RISK CONTROL RESERVE UNIT" },
};

function paintBrandFreeSilkscreen(spec, customLabels, palette) {
  const c = document.createElement("canvas");
  c.width = 1600;
  c.height = 560;
  const ctx = c.getContext("2d");

  ctx.fillStyle = "#111316";
  ctx.fillRect(0, 0, c.width, c.height);

  // Inner technical border frame
  ctx.strokeStyle = "rgba(224, 234, 244, 0.34)";
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, c.width - 48, c.height - 48);

  // Corner registration ticks
  ctx.strokeStyle = "rgba(235, 242, 248, 0.72)";
  ctx.lineWidth = 4;
  const m = 24, arm = 28;
  [[m, m, 1, 1], [c.width - m, m, -1, 1], [m, c.height - m, 1, -1], [c.width - m, c.height - m, -1, -1]].forEach(([x, y, dx, dy]) => {
    ctx.beginPath();
    ctx.moveTo(x + dx * arm, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * arm);
    ctx.stroke();
  });

  // Left vertical spec tag (like "Li-ion" position in Video 28, fully generalized!)
  ctx.save();
  ctx.translate(92, c.height * 0.5);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(235, 242, 248, 0.88)";
  ctx.font = `700 32px ${FONT_MONO}`;
  ctx.fillText(customLabels?.leftTag || spec.code, 0, 0);
  ctx.restore();

  // Subtle vertical dividers creating 5 crisp industrial silkscreen columns
  ctx.strokeStyle = "rgba(210, 224, 236, 0.16)";
  ctx.lineWidth = 2;
  [160, 480, 880, 1280].forEach((x) => {
    ctx.beginPath();
    ctx.moveTo(x, 58);
    ctx.lineTo(x, c.height - 58);
    ctx.stroke();
  });

  // Column 2: Neutral geometric certification emblems (ZERO commercial brand logos!)
  const drawNeutralIcon = (cx, cy, kind) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = "rgba(232, 240, 248, 0.82)";
    ctx.fillStyle = "rgba(232, 240, 248, 0.82)";
    ctx.lineWidth = 3.5;
    if (kind === "iso_hex") {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 6;
        const px = Math.cos(a) * 34, py = Math.sin(a) * 34;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.font = `700 18px ${FONT_MONO}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("ISO", 0, 1);
    } else if (kind === "caution") {
      ctx.beginPath();
      ctx.moveTo(0, -32); ctx.lineTo(34, 26); ctx.lineTo(-34, 26); ctx.closePath();
      ctx.stroke();
      ctx.fillRect(-3, -12, 6, 18);
      ctx.fillRect(-3, 11, 6, 6);
    } else if (kind === "recycle_ring") {
      ctx.beginPath();
      ctx.arc(0, 0, 30, 0.3, Math.PI * 1.85);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.stroke();
    } else if (kind === "spec_box") {
      ctx.strokeRect(-32, -24, 64, 48);
      ctx.beginPath();
      ctx.moveTo(-32, 0); ctx.lineTo(32, 0);
      ctx.moveTo(0, -24); ctx.lineTo(0, 24);
      ctx.stroke();
    }
    ctx.restore();
  };
  drawNeutralIcon(255, 190, "iso_hex");
  drawNeutralIcon(385, 190, "recycle_ring");
  drawNeutralIcon(255, 360, "spec_box");
  drawNeutralIcon(385, 360, "caution");

  // Column 3 & 4: Precision vertical-rotated industrial telemetry specification lines
  const specsLeft = customLabels?.specLinesA || [
    spec.subtitle,
    "RATED SPEC · NOMINAL 3.85V",
    "THERMAL WINDOW -10C / +45C",
    "CONTINUOUS TELEMETRY ACTIVE",
    "CALIBRATION GRADE CLASS-A",
  ];
  const specsRight = customLabels?.specLinesB || [
    "ENGINEERING TOLERANCE BAND",
    "CHECKPOINT CYCLE VERIFIED",
    "SAFETY MARGIN PROTOCOL V4",
    "DO NOT EXCEED RATED THRESHOLD",
    "NEUTRAL HARDWARE MODULE",
  ];

  ctx.fillStyle = "rgba(224, 234, 244, 0.78)";
  ctx.font = `500 20px ${FONT_MONO}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  specsLeft.slice(0, 5).forEach((ln, i) => {
    ctx.fillText(ln, 514, 134 + i * 74);
  });
  specsRight.slice(0, 5).forEach((ln, i) => {
    ctx.fillText(ln, 912, 134 + i * 74);
  });

  // Column 5: Precision geometric matrix QR/barcode + module mark (100% neutral!)
  const bx = 1330, by = 112;
  ctx.fillStyle = "rgba(235, 242, 248, 0.85)";
  const bars = [6, 3, 9, 4, 2, 8, 5, 3, 10, 4, 6, 2, 7, 5, 3, 8, 4, 6];
  let curX = bx;
  for (let i = 0; i < bars.length; i++) {
    if (i % 2 === 0) ctx.fillRect(curX, by, bars[i], 145);
    curX += bars[i] + 4;
  }
  ctx.font = `600 22px ${FONT_MONO}`;
  ctx.fillText(customLabels?.serial || "SN-8042-ENG", bx, by + 185);

  // Neutral geometric precision reticle emblem at lower right
  ctx.save();
  ctx.translate(1424, 412);
  ctx.strokeStyle = palette.wirePrimary;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-58, 0); ctx.lineTo(-22, 0);
  ctx.moveTo(22, 0); ctx.lineTo(58, 0);
  ctx.moveTo(0, -58); ctx.lineTo(0, -22);
  ctx.moveTo(0, 22); ctx.lineTo(0, 58);
  ctx.stroke();
  ctx.fillStyle = palette.signal;
  ctx.beginPath();
  ctx.arc(0, 0, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildWireframeUnit(type = "battery_cell", palette, customLabels = null) {
  const spec = WIREFRAME_SPECS[type] || WIREFRAME_SPECS.battery_cell;
  const group = new THREE.Group();

  // 1. Contact shadow flush on desk
  const shMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(spec.w * 1.15, spec.d * 1.32),
    createContactShadowMaterial()
  );
  shMesh.rotation.x = -Math.PI / 2;
  shMesh.position.y = 0.005;
  group.add(shMesh);

  // 2. Dark matte solid anodized core with directional face shading
  const coreGeo = new THREE.BoxGeometry(spec.w, spec.h, spec.d);
  const coreMat = new THREE.MeshStandardMaterial({
    color: palette.chassisDarkNum,
    metalness: 0.42,
    roughness: 0.62,
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.position.y = spec.h * 0.5 + 0.02;
  group.add(coreMesh);

  // 3. Dual-Layer Precision White Wireframe Contour (outer crisp edge + slightly inset inner chamfer edge!)
  const outerEdges = new THREE.EdgesGeometry(coreGeo);
  const wireMatPrimary = new THREE.LineBasicMaterial({
    color: palette.wirePrimaryNum,
    transparent: true,
    opacity: 0.92,
  });
  const outerWire = new THREE.LineSegments(outerEdges, wireMatPrimary);
  outerWire.position.copy(coreMesh.position);
  group.add(outerWire);

  const innerGeo = new THREE.BoxGeometry(spec.w - 0.14, spec.h + 0.012, spec.d - 0.14);
  const innerWire = new THREE.LineSegments(
    new THREE.EdgesGeometry(innerGeo),
    new THREE.LineBasicMaterial({ color: palette.wireSecondaryNum, transparent: true, opacity: 0.65 })
  );
  innerWire.position.copy(coreMesh.position);
  group.add(innerWire);

  // 4. Multi-part structural ribs / terminal tabs on left & right ends (distinguishes prototype silhouettes!)
  const tabMat = new THREE.MeshStandardMaterial({ color: palette.bezelMetalNum, metalness: 0.72, roughness: 0.35 });
  const tabWireMat = new THREE.LineBasicMaterial({ color: palette.wireSecondaryNum, transparent: true, opacity: 0.85 });
  [-1, 1].forEach((side) => {
    const tabGeo = new THREE.BoxGeometry(0.18, spec.h * 0.55, spec.d * 0.36);
    const tab = new THREE.Mesh(tabGeo, tabMat);
    tab.position.set(side * (spec.w * 0.5 + 0.09), spec.h * 0.38 + 0.02, 0);
    group.add(tab);
    const tw = new THREE.LineSegments(new THREE.EdgesGeometry(tabGeo), tabWireMat);
    tw.position.copy(tab.position);
    group.add(tw);
  });

  // 5. High-resolution neutral industrial silkscreen plate on top surface
  const silkTex = paintBrandFreeSilkscreen(spec, customLabels, palette);
  const silkPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(spec.w - 0.18, spec.d - 0.18),
    new THREE.MeshBasicMaterial({ map: silkTex, toneMapped: false })
  );
  silkPlane.rotation.x = -Math.PI / 2;
  silkPlane.position.y = spec.h + 0.026;
  group.add(silkPlane);

  // 6. Deployable Engineering Dashed Bounding Frame (Video 28 S17!)
  const bx = spec.w * 0.5 + 0.32;
  const bz = spec.d * 0.5 + 0.28;
  const dashPts = [
    new THREE.Vector3(-bx, 0.02, -bz),
    new THREE.Vector3(bx, 0.02, -bz),
    new THREE.Vector3(bx, 0.02, bz),
    new THREE.Vector3(-bx, 0.02, bz),
    new THREE.Vector3(-bx, 0.02, -bz),
  ];
  const dashGeo = new THREE.BufferGeometry().setFromPoints(dashPts);
  const dashMat = new THREE.LineDashedMaterial({
    color: palette.guideDashNum,
    dashSize: 0.18,
    gapSize: 0.12,
    transparent: true,
    opacity: 0.0,
  });
  const dashFrame = new THREE.Line(dashGeo, dashMat);
  dashFrame.computeLineDistances();
  group.add(dashFrame);

  return {
    group,
    spec,
    setGuideFrameOpacity(op) {
      dashMat.opacity = Math.max(0, Math.min(0.68, op));
    },
  };
}
