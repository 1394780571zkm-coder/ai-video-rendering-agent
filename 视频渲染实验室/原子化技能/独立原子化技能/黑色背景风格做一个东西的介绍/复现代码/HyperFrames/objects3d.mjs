import * as THREE from "./assets/vendor/three/three.module.min.js";

// 12 Multi-Part Procedural 3D Hardware & Entity Prototypes (Zero brand logos!)
// Each prototype combines:
//   - shellGroup: matte obsidian multi-part exterior + crisp silver-white EdgesGeometry
//   - innerGroup: luminous internal engineering core / circuit / optics / ribs (revealed via X-Ray wipe)
//   - cadCage: protruding dashed CAD bounding cage with corner "+" registration crosshairs

function makeShellMat(pal) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(pal.surfaceElevatedHex),
    roughness: 0.62,
    metalness: 0.28,
    transparent: true,
    opacity: 0.96,
  });
}

function makeDarkAccentMat(pal) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(pal.surfaceHex),
    roughness: 0.45,
    metalness: 0.42,
    transparent: true,
    opacity: 0.96,
  });
}

function makeWireMat(pal, opacity = 0.85) {
  return new THREE.LineBasicMaterial({
    color: new THREE.Color(pal.textPrimaryHex),
    transparent: true,
    opacity,
  });
}

function makeCoreMat(pal, useWarn = false) {
  const c = new THREE.Color(useWarn ? pal.warnHex : pal.accentHex);
  return new THREE.MeshBasicMaterial({
    color: c,
    transparent: true,
    opacity: 0.95,
  });
}

function makeCoreWireMat(pal, useWarn = false) {
  return new THREE.LineBasicMaterial({
    color: new THREE.Color(useWarn ? pal.warnHex : pal.accentHex),
    transparent: true,
    opacity: 0.92,
  });
}

function addPart(group, geo, mat, wireMat, pos = [0, 0, 0], rot = [0, 0, 0]) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(...pos);
  mesh.rotation.set(...rot);
  group.add(mesh);
  if (wireMat) {
    const edges = new THREE.EdgesGeometry(geo, 22);
    const line = new THREE.LineSegments(edges, wireMat);
    line.position.set(...pos);
    line.rotation.set(...rot);
    group.add(line);
  }
  return mesh;
}

function buildCadBoundingCage(w, h, d, pal) {
  const group = new THREE.Group();
  const hw = w / 2 + 0.14;
  const hh = h / 2 + 0.14;
  const hd = d / 2 + 0.12;

  const boxGeo = new THREE.BoxGeometry(hw * 2, hh * 2, hd * 2);
  const edges = new THREE.EdgesGeometry(boxGeo);
  const dashMat = new THREE.LineDashedMaterial({
    color: new THREE.Color(pal.cadDashHex),
    dashSize: 0.11,
    gapSize: 0.08,
    transparent: true,
    opacity: 0.72,
  });
  const cage = new THREE.LineSegments(edges, dashMat);
  cage.computeLineDistances();
  group.add(cage);

  // Corner "+" registration marks and subtle protruding CAD ticks
  const tickPts = [];
  const s = 0.14;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x = sx * hw, y = sy * hh, z = sz * hd;
        tickPts.push(x - sx * s * 0.4, y, z, x + sx * s, y, z);
        tickPts.push(x, y - sy * s * 0.4, z, x, y + sy * s, z);
      }
    }
  }
  const tickGeo = new THREE.BufferGeometry();
  tickGeo.setAttribute("position", new THREE.Float32BufferAttribute(tickPts, 3));
  const tickMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(pal.textPrimaryHex),
    transparent: true,
    opacity: 0.78,
  });
  group.add(new THREE.LineSegments(tickGeo, tickMat));
  return group;
}

function buildTechnicalLabelPlane(lines, w, h, pal) {
  const cw = 640, ch = Math.max(200, Math.round(640 * (h / w)));
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, cw, ch);

  // Crisp subtle technical silkscreen markings on matte casing (100% generic/non-branded)
  ctx.strokeStyle = pal.borderBrightHex;
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, cw - 36, ch - 36);

  // Corner brackets
  ctx.fillStyle = pal.accentHex;
  ctx.fillRect(28, 28, 8, 8);
  ctx.fillRect(cw - 36, ch - 36, 8, 8);

  // Spec micro-lines
  ctx.fillStyle = pal.textPrimaryHex;
  ctx.font = "700 28px 'Segoe UI', 'Microsoft YaHei', sans-serif";
  ctx.fillText(lines[0] || "SPEC-CORE // REV.04", 46, 74);

  ctx.fillStyle = pal.textSecondaryHex;
  ctx.font = "500 18px 'Consolas', 'Cascadia Mono', monospace";
  (lines.slice(1, 5)).forEach((ln, idx) => {
    ctx.fillText(ln, 46, 114 + idx * 28);
  });

  // Mini schematic barcode strip at bottom right
  const bx = cw - 200, by = ch - 56;
  ctx.fillStyle = pal.textSecondaryHex;
  for (let i = 0; i < 22; i++) {
    const bw = (i * 7 + 3) % 4 === 0 ? 5 : 2;
    ctx.fillRect(bx + i * 7, by, bw, 22);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.85, depthWrite: false });
  return new THREE.Mesh(new THREE.PlaneGeometry(w * 0.86, h * 0.84), mat);
}

export const OBJECT_PROTOTYPES = Object.freeze([
  "chip_die",
  "battery_cell",
  "turbine_core",
  "lens_optics",
  "server_rack",
  "ev_chassis",
  "satellite_bus",
  "smart_terminal",
  "drone_frame",
  "medical_capsule",
  "audio_driver",
  "modular_core",
]);

export function buildEntity3D(type, pal, spec = {}) {
  const root = new THREE.Group();
  const shellGroup = new THREE.Group();
  const innerGroup = new THREE.Group();
  const shellMat = makeShellMat(pal);
  const darkMat = makeDarkAccentMat(pal);
  const wireMat = makeWireMat(pal, 0.88);
  const coreMat = makeCoreMat(pal, false);
  const coreWire = makeCoreWireMat(pal, false);
  const secCoreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(pal.secondaryAccentHex), transparent: true, opacity: 0.82 });

  let bounds = [2.6, 1.4, 0.55];
  const labelLines = spec.silkscreen || ["UNIT MODULE", "PRECISION CAD // 01", "NOMINAL SPEC", "CALIBRATED"];

  switch (type) {
    case "chip_die": {
      bounds = [2.5, 2.5, 0.42];
      // Multi-layer substrate PCB + beveled IHS heat spreader + perimeter pins
      addPart(shellGroup, new THREE.BoxGeometry(2.5, 2.5, 0.14), darkMat, wireMat, [0, 0, -0.08]);
      addPart(shellGroup, new THREE.BoxGeometry(1.75, 1.75, 0.22), shellMat, wireMat, [0, 0, 0.08]);
      addPart(shellGroup, new THREE.BoxGeometry(1.18, 1.18, 0.06), darkMat, wireMat, [0, 0, 0.20]);
      // Edge SMD capacitor array
      for (let i = -3; i <= 3; i++) {
        addPart(shellGroup, new THREE.BoxGeometry(0.11, 0.06, 0.08), darkMat, wireMat, [i * 0.28, 1.06, 0.03]);
        addPart(shellGroup, new THREE.BoxGeometry(0.11, 0.06, 0.08), darkMat, wireMat, [i * 0.28, -1.06, 0.03]);
        addPart(shellGroup, new THREE.BoxGeometry(0.06, 0.11, 0.08), darkMat, wireMat, [1.06, i * 0.28, 0.03]);
        addPart(shellGroup, new THREE.BoxGeometry(0.06, 0.11, 0.08), darkMat, wireMat, [-1.06, i * 0.28, 0.03]);
      }
      // Internal luminous silicon core array (4x4 compute tiles + HBM stacks)
      for (let gx = -1; gx <= 1; gx++) {
        for (let gy = -1; gy <= 1; gy++) {
          const isCenter = gx === 0 && gy === 0;
          addPart(innerGroup, new THREE.BoxGeometry(0.32, 0.32, 0.07), isCenter ? coreMat : secCoreMat, coreWire, [gx * 0.42, gy * 0.42, 0.06]);
        }
      }
      // HBM side bars
      addPart(innerGroup, new THREE.BoxGeometry(0.18, 1.25, 0.07), coreMat, coreWire, [-0.82, 0, 0.06]);
      addPart(innerGroup, new THREE.BoxGeometry(0.18, 1.25, 0.07), coreMat, coreWire, [0.82, 0, 0.06]);
      const lbl = buildTechnicalLabelPlane(labelLines, 1.55, 1.55, pal);
      lbl.position.set(0, 0, 0.245);
      shellGroup.add(lbl);
      break;
    }

    case "battery_cell": {
      bounds = [3.4, 1.35, 0.36];
      addPart(shellGroup, new THREE.BoxGeometry(3.35, 1.32, 0.30), shellMat, wireMat, [0, 0, 0]);
      // Terminal tabs & safety valve recess
      addPart(shellGroup, new THREE.BoxGeometry(0.16, 0.32, 0.14), darkMat, wireMat, [-1.74, 0.32, 0]);
      addPart(shellGroup, new THREE.BoxGeometry(0.16, 0.32, 0.14), darkMat, wireMat, [-1.74, -0.32, 0]);
      addPart(shellGroup, new THREE.BoxGeometry(0.12, 0.84, 0.32), darkMat, wireMat, [1.62, 0, 0]);
      // Internal stacked anode/cathode energy ribbons
      for (let i = 0; i < 9; i++) {
        const x = -1.25 + i * 0.31;
        addPart(innerGroup, new THREE.BoxGeometry(0.16, 0.96, 0.12), i % 3 === 0 ? coreMat : secCoreMat, coreWire, [x, 0, 0.02]);
      }
      const lbl = buildTechnicalLabelPlane(labelLines, 3.1, 1.15, pal);
      lbl.position.set(0, 0, 0.165);
      shellGroup.add(lbl);
      break;
    }

    case "lens_optics": {
      bounds = [2.4, 2.4, 2.2];
      // Stepped multi-barrel optical lens + focus ring ribs
      addPart(shellGroup, new THREE.CylinderGeometry(1.12, 1.16, 0.65, 32), shellMat, wireMat, [0, 0, 0.65], [Math.PI / 2, 0, 0]);
      addPart(shellGroup, new THREE.CylinderGeometry(0.98, 1.04, 0.85, 32), darkMat, wireMat, [0, 0, -0.08], [Math.PI / 2, 0, 0]);
      addPart(shellGroup, new THREE.CylinderGeometry(0.84, 0.88, 0.45, 28), shellMat, wireMat, [0, 0, -0.72], [Math.PI / 2, 0, 0]);
      // Knurled grip rings
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        addPart(shellGroup, new THREE.BoxGeometry(0.06, 0.06, 0.55), darkMat, wireMat, [Math.cos(a) * 1.14, Math.sin(a) * 1.14, 0.65]);
      }
      // Internal luminous optical glass lens elements & aperture ring
      addPart(innerGroup, new THREE.TorusGeometry(0.82, 0.035, 12, 36), coreMat, null, [0, 0, 0.72]);
      addPart(innerGroup, new THREE.TorusGeometry(0.66, 0.03, 12, 36), secCoreMat, null, [0, 0, 0.15]);
      addPart(innerGroup, new THREE.TorusGeometry(0.52, 0.03, 12, 36), coreMat, null, [0, 0, -0.45]);
      break;
    }

    case "server_rack": {
      bounds = [2.1, 2.9, 1.15];
      addPart(shellGroup, new THREE.BoxGeometry(2.05, 2.85, 1.1), shellMat, wireMat, [0, 0, 0]);
      // 6 U-blade trays with front handle bars
      for (let i = 0; i < 6; i++) {
        const y = -1.05 + i * 0.42;
        addPart(shellGroup, new THREE.BoxGeometry(1.86, 0.30, 0.12), darkMat, wireMat, [0, y, 0.55]);
        addPart(innerGroup, new THREE.BoxGeometry(1.55, 0.07, 0.08), i === 2 || i === 4 ? coreMat : secCoreMat, coreWire, [0, y, 0.62]);
      }
      // Internal vertical backplane bus
      addPart(innerGroup, new THREE.BoxGeometry(0.14, 2.4, 0.7), coreMat, coreWire, [0, 0, -0.05]);
      break;
    }

    case "turbine_core": {
      bounds = [2.8, 2.2, 2.2];
      addPart(shellGroup, new THREE.CylinderGeometry(0.95, 1.05, 2.5, 24), shellMat, wireMat, [0, 0, 0], [0, 0, Math.PI / 2]);
      addPart(shellGroup, new THREE.CylinderGeometry(0.62, 0.92, 0.55, 24), darkMat, wireMat, [1.45, 0, 0], [0, 0, Math.PI / 2]);
      // Internal stator rings & central luminous shaft + blades
      addPart(innerGroup, new THREE.CylinderGeometry(0.16, 0.16, 2.6, 16), coreMat, coreWire, [0, 0, 0], [0, 0, Math.PI / 2]);
      for (let s = -0.8; s <= 0.81; s += 0.4) {
        addPart(innerGroup, new THREE.TorusGeometry(0.76, 0.025, 10, 28), coreMat, null, [s, 0, 0], [0, Math.PI / 2, 0]);
      }
      break;
    }

    case "ev_chassis": {
      bounds = [3.6, 0.9, 1.9];
      // Skateboard battery pack + dual drive axles + wheels
      addPart(shellGroup, new THREE.BoxGeometry(2.5, 0.24, 1.45), shellMat, wireMat, [0, 0, 0]);
      addPart(shellGroup, new THREE.BoxGeometry(0.55, 0.34, 0.85), darkMat, wireMat, [-1.35, 0.08, 0]);
      addPart(shellGroup, new THREE.BoxGeometry(0.55, 0.34, 0.85), darkMat, wireMat, [1.35, 0.08, 0]);
      for (const wx of [-1.35, 1.35]) {
        for (const wz of [-0.88, 0.88]) {
          addPart(shellGroup, new THREE.CylinderGeometry(0.38, 0.38, 0.24, 20), darkMat, wireMat, [wx, -0.02, wz], [Math.PI / 2, 0, 0]);
        }
      }
      // Glowing modular battery pack array + high-voltage bus
      for (let i = -2; i <= 2; i++) {
        addPart(innerGroup, new THREE.BoxGeometry(0.36, 0.16, 1.15), coreMat, coreWire, [i * 0.45, 0.04, 0]);
      }
      addPart(innerGroup, new THREE.BoxGeometry(2.7, 0.06, 0.08), secCoreMat, null, [0, 0.18, 0]);
      break;
    }

    case "satellite_bus": {
      bounds = [3.8, 1.8, 1.4];
      addPart(shellGroup, new THREE.BoxGeometry(1.15, 1.25, 1.15), shellMat, wireMat, [0, 0, 0]);
      addPart(shellGroup, new THREE.CylinderGeometry(0.45, 0.18, 0.32, 20), darkMat, wireMat, [0, 0.82, 0]);
      // Dual articulated solar wings
      addPart(shellGroup, new THREE.BoxGeometry(1.25, 0.72, 0.04), darkMat, wireMat, [-1.32, 0, 0]);
      addPart(shellGroup, new THREE.BoxGeometry(1.25, 0.72, 0.04), darkMat, wireMat, [1.32, 0, 0]);
      addPart(innerGroup, new THREE.OctahedronGeometry(0.42, 0), coreMat, coreWire, [0, 0, 0]);
      addPart(innerGroup, new THREE.BoxGeometry(1.12, 0.56, 0.06), secCoreMat, coreWire, [-1.32, 0, 0]);
      addPart(innerGroup, new THREE.BoxGeometry(1.12, 0.56, 0.06), secCoreMat, coreWire, [1.32, 0, 0]);
      break;
    }

    case "drone_frame": {
      bounds = [3.0, 0.9, 3.0];
      addPart(shellGroup, new THREE.BoxGeometry(0.95, 0.36, 1.25), shellMat, wireMat, [0, 0, 0]);
      const armAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
      for (const a of armAngles) {
        const cx = Math.cos(a) * 1.15, cz = Math.sin(a) * 1.15;
        addPart(shellGroup, new THREE.BoxGeometry(1.2, 0.08, 0.12), darkMat, wireMat, [cx * 0.55, 0.05, cz * 0.55], [0, -a, 0]);
        addPart(shellGroup, new THREE.CylinderGeometry(0.14, 0.16, 0.22, 16), shellMat, wireMat, [cx, 0.12, cz]);
        addPart(innerGroup, new THREE.TorusGeometry(0.46, 0.02, 8, 28), coreMat, null, [cx, 0.25, cz], [Math.PI / 2, 0, 0]);
      }
      addPart(innerGroup, new THREE.BoxGeometry(0.55, 0.18, 0.78), coreMat, coreWire, [0, 0.02, 0]);
      break;
    }

    case "smart_terminal": {
      bounds = [1.55, 2.95, 0.24];
      addPart(shellGroup, new THREE.BoxGeometry(1.52, 2.92, 0.18), shellMat, wireMat, [0, 0, 0]);
      addPart(shellGroup, new THREE.BoxGeometry(1.38, 2.74, 0.04), darkMat, wireMat, [0, 0, 0.10]);
      // Side hardware buttons (generic, zero brand marks)
      addPart(shellGroup, new THREE.BoxGeometry(0.05, 0.34, 0.08), darkMat, wireMat, [0.78, 0.42, 0]);
      addPart(shellGroup, new THREE.BoxGeometry(0.05, 0.26, 0.08), darkMat, wireMat, [-0.78, 0.58, 0]);
      // Internal battery + SoC logic board + induction coil
      addPart(innerGroup, new THREE.BoxGeometry(0.92, 1.38, 0.08), coreMat, coreWire, [-0.14, -0.22, 0.02]);
      addPart(innerGroup, new THREE.BoxGeometry(0.32, 1.02, 0.08), secCoreMat, coreWire, [0.46, 0.45, 0.02]);
      addPart(innerGroup, new THREE.TorusGeometry(0.36, 0.025, 10, 28), coreMat, null, [0, 0.18, 0.06]);
      const lbl = buildTechnicalLabelPlane(labelLines, 1.34, 2.68, pal);
      lbl.position.set(0, 0, 0.135);
      shellGroup.add(lbl);
      break;
    }

    case "medical_capsule": {
      bounds = [2.9, 1.25, 1.25];
      addPart(shellGroup, new THREE.CapsuleGeometry(0.56, 1.55, 10, 24), shellMat, wireMat, [0, 0, 0], [0, 0, Math.PI / 2]);
      addPart(innerGroup, new THREE.CylinderGeometry(0.30, 0.30, 1.35, 20), coreMat, coreWire, [0, 0, 0], [0, 0, Math.PI / 2]);
      addPart(innerGroup, new THREE.TorusGeometry(0.45, 0.025, 10, 28), secCoreMat, null, [-0.45, 0, 0], [0, Math.PI / 2, 0]);
      addPart(innerGroup, new THREE.TorusGeometry(0.45, 0.025, 10, 28), secCoreMat, null, [0.45, 0, 0], [0, Math.PI / 2, 0]);
      break;
    }

    case "audio_driver": {
      bounds = [2.4, 2.4, 1.35];
      addPart(shellGroup, new THREE.CylinderGeometry(1.12, 0.72, 0.72, 32, 1, true), shellMat, wireMat, [0, 0, 0.18], [Math.PI / 2, 0, 0]);
      addPart(shellGroup, new THREE.CylinderGeometry(0.54, 0.54, 0.52, 24), darkMat, wireMat, [0, 0, -0.36], [Math.PI / 2, 0, 0]);
      addPart(innerGroup, new THREE.TorusGeometry(0.95, 0.04, 12, 36), coreMat, null, [0, 0, 0.48]);
      addPart(innerGroup, new THREE.TorusGeometry(0.42, 0.035, 12, 32), secCoreMat, null, [0, 0, 0.05]);
      addPart(innerGroup, new THREE.SphereGeometry(0.28, 20, 14), coreMat, coreWire, [0, 0, 0.22]);
      break;
    }

    default: {
      // modular_core: universal precision industrial hardware block
      bounds = [2.8, 1.75, 0.82];
      addPart(shellGroup, new THREE.BoxGeometry(2.75, 1.72, 0.76), shellMat, wireMat, [0, 0, 0]);
      // Side heat-sink cooling fins
      for (let i = -4; i <= 4; i++) {
        addPart(shellGroup, new THREE.BoxGeometry(0.06, 1.48, 0.84), darkMat, wireMat, [i * 0.28, 0, 0]);
      }
      addPart(innerGroup, new THREE.BoxGeometry(1.85, 1.02, 0.34), coreMat, coreWire, [0, 0, 0]);
      addPart(innerGroup, new THREE.TorusGeometry(0.48, 0.03, 10, 28), secCoreMat, null, [0, 0, 0.26]);
      const lbl = buildTechnicalLabelPlane(labelLines, 2.45, 1.45, pal);
      lbl.position.set(0, 0, 0.40);
      shellGroup.add(lbl);
      break;
    }
  }

  // Razor-thin Diagonal X-Ray Laser Cutaway Beam (strictly sweeps within object width and vanishes cleanly before edge!)
  const laserH = Math.min(Math.max(bounds[1] * 1.05, 1.2), 2.55);
  const laserGeo = new THREE.BoxGeometry(0.028, laserH, 0.06);
  const laserMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(pal.accentHex),
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const laserBeam = new THREE.Mesh(laserGeo, laserMat);
  laserBeam.position.z = bounds[2] * 0.52;
  laserBeam.rotation.z = -0.38;
  laserBeam.visible = false;

  const cadCage = buildCadBoundingCage(bounds[0], bounds[1], bounds[2], pal);

  root.add(shellGroup);
  root.add(innerGroup);
  root.add(cadCage);
  root.add(laserBeam);

  // State updater for deterministic frame-accurate rendering
  function updateState({ xray = 0, warn = false, spinY = 0, tiltX = 0, scale = 1, opacity = 1, pulse = 0 } = {}) {
    root.scale.setScalar(Math.max(0.0001, scale));
    root.visible = opacity > 0.01 && scale > 0.01;
    if (!root.visible) return;

    root.rotation.y = spinY;
    root.rotation.x = tiltX;

    const targetColor = new THREE.Color(warn ? pal.warnHex : pal.accentHex);
    coreMat.color.copy(targetColor);
    coreWire.color.copy(targetColor);
    laserMat.color.copy(targetColor);

    // X-Ray reveal: shell becomes sleek translucent architectural wireframe, inner core blooms brightly!
    const shellOp = opacity * (0.95 - xray * 0.72);
    shellMat.opacity = shellOp;
    darkMat.opacity = shellOp;
    wireMat.opacity = opacity * (0.78 + xray * 0.22);

    const innerOp = opacity * (0.28 + xray * 0.72) * (0.92 + 0.08 * Math.sin(pulse * 3.2));
    coreMat.opacity = innerOp;
    coreWire.opacity = innerOp;
    secCoreMat.opacity = innerOp * 0.85;

    // Laser scan glint ONLY sweeps strictly within the object's horizontal bounds
    // and MUST decay completely to opacity=0 & visible=false BEFORE reaching the edge (xray >= 0.85)!
    const scanStart = 0.05;
    const scanEnd = 0.85;
    if (xray > scanStart && xray < scanEnd && opacity > 0.02) {
      const u = (xray - scanStart) / (scanEnd - scanStart); // 0..1 across object body
      const halfSpan = bounds[0] * 0.46; // stay strictly inside object silhouette
      const bell = Math.pow(Math.sin(u * Math.PI), 1.6); // crisp smooth vanish at both edges
      laserBeam.visible = bell > 0.01;
      laserBeam.position.x = -halfSpan + u * halfSpan * 2;
      laserBeam.scale.set(1, 0.35 + 0.65 * Math.sin(u * Math.PI), 1);
      laserMat.opacity = bell * 0.92 * opacity;
    } else {
      laserBeam.visible = false;
      laserMat.opacity = 0;
    }

    cadCage.traverse(obj => {
      if (obj.material) obj.material.opacity = opacity * 0.72;
    });
  }

  updateState({ xray: 0, opacity: 1 });
  return { root, bounds, updateState };
}
