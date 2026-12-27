import * as THREE from "three";

const WIDTH = 1920;
const HEIGHT = 1080;
const DURATION = 12;
const DEG = Math.PI / 180;
const INNER_RADIUS = 1.34;
const OUTER_RADIUS = 3.24;
const DEPTH = 0.48;
const GAP_ANGLE = 1.45 * DEG;
const data = window.PIE_CHART_DATA;

if (!data) throw new Error("PIE_CHART_DATA is missing. Run the production script first.");

const canvas = document.getElementById("pie-canvas");
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  preserveDrawingBuffer: true,
  powerPreference: "high-performance",
});
renderer.setSize(WIDTH, HEIGHT, false);
renderer.setPixelRatio(1);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.13;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(33, WIDTH / HEIGHT, 0.1, 100);
camera.position.set(0, 0.12, 13.5);
camera.lookAt(0, -0.08, 0);

scene.add(new THREE.HemisphereLight(0xdff6ff, 0x062640, 1.7));

const keyLight = new THREE.DirectionalLight(0xffffff, 5.0);
keyLight.position.set(-5.8, 7.2, 10.5);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -7;
keyLight.shadow.camera.right = 7;
keyLight.shadow.camera.top = 7;
keyLight.shadow.camera.bottom = -7;
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 30;
keyLight.shadow.bias = -0.0008;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x5fd4ff, 3.7);
rimLight.position.set(7.5, 1.8, 7.0);
scene.add(rimLight);

const warmLight = new THREE.PointLight(0xffc348, 25, 18, 2);
warmLight.position.set(-2.8, -4.8, 5.5);
scene.add(warmLight);

const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(11.4, 9.4),
  new THREE.ShadowMaterial({ color: 0x001827, opacity: 0.34 }),
);
shadowPlane.position.set(0.05, -0.18, -0.86);
shadowPlane.receiveShadow = true;
scene.add(shadowPlane);

const chartRoot = new THREE.Group();
chartRoot.position.set(0.0, -0.12, 0);
scene.add(chartRoot);

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function phase(time, start, duration) {
  return clamp((time - start) / duration);
}

function easeOutCubic(value) {
  return 1 - (1 - value) ** 3;
}

function smooth(value) {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
}

function mix(a, b, amount) {
  return a + (b - a) * amount;
}

function focusEnvelope(time, start, duration) {
  const attack = Math.min(0.24, duration * 0.28);
  const release = Math.min(0.3, duration * 0.32);
  if (time < start || time > start + duration) return 0;
  if (time < start + attack) return smooth((time - start) / attack);
  if (time > start + duration - release) return 1 - smooth((time - (start + duration - release)) / release);
  return 1;
}

function makeSectorShape(innerRadius, outerRadius, startAngle, endAngle) {
  const shape = new THREE.Shape();
  shape.moveTo(Math.cos(startAngle) * innerRadius, Math.sin(startAngle) * innerRadius);
  shape.lineTo(Math.cos(startAngle) * outerRadius, Math.sin(startAngle) * outerRadius);
  shape.absarc(0, 0, outerRadius, startAngle, endAngle, false);
  shape.lineTo(Math.cos(endAngle) * innerRadius, Math.sin(endAngle) * innerRadius);
  shape.absarc(0, 0, innerRadius, endAngle, startAngle, true);
  shape.closePath();
  return shape;
}

function makeCircleShape(radius) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, radius, 0, Math.PI * 2, false);
  return shape;
}

function createRadialWarp(geometry, recomputeNormals = false) {
  const position = geometry.getAttribute("position");
  const basePosition = Float32Array.from(position.array);
  let previousExtension = Number.NaN;

  return (extension) => {
    if (Math.abs(extension - previousExtension) < 0.0001) return;
    for (let offset = 0; offset < basePosition.length; offset += 3) {
      const x = basePosition[offset];
      const y = basePosition[offset + 1];
      const radius = Math.hypot(x, y);
      const radialProgress = smooth((radius - INNER_RADIUS) / (OUTER_RADIUS - INNER_RADIUS));
      const warpedRadius = radius + extension * radialProgress;
      const ratio = radius > 0.0001 ? warpedRadius / radius : 1;
      position.array[offset] = x * ratio;
      position.array[offset + 1] = y * ratio;
      position.array[offset + 2] = basePosition[offset + 2];
    }
    position.needsUpdate = true;
    if (recomputeNormals) geometry.computeVertexNormals();
    previousExtension = extension;
  };
}

function shadeColor(color, factor) {
  return color.clone().multiplyScalar(factor);
}

function drawIcon(context, type, strokeColor) {
  const c = context;
  c.clearRect(0, 0, 512, 512);
  c.strokeStyle = strokeColor;
  c.fillStyle = "transparent";
  c.lineWidth = 24;
  c.lineCap = "round";
  c.lineJoin = "round";
  c.shadowColor = "rgba(0, 24, 40, 0.32)";
  c.shadowBlur = 18;
  c.shadowOffsetY = 10;

  if (type === "tower") {
    c.beginPath();
    c.moveTo(256, 72);
    c.lineTo(178, 418);
    c.moveTo(256, 72);
    c.lineTo(334, 418);
    c.moveTo(205, 286);
    c.lineTo(307, 286);
    c.moveTo(191, 344);
    c.lineTo(321, 344);
    c.moveTo(160, 420);
    c.lineTo(352, 420);
    c.moveTo(240, 126);
    c.lineTo(272, 126);
    c.stroke();
  } else if (type === "bridge") {
    c.beginPath();
    c.moveTo(84, 390);
    c.lineTo(428, 390);
    c.moveTo(118, 390);
    c.bezierCurveTo(150, 196, 362, 196, 394, 390);
    c.moveTo(126, 332);
    c.lineTo(386, 332);
    c.moveTo(152, 332);
    c.lineTo(152, 390);
    c.moveTo(360, 332);
    c.lineTo(360, 390);
    c.stroke();
  } else if (type === "waves") {
    [172, 256, 340].forEach((y, index) => {
      c.beginPath();
      c.moveTo(70, y);
      c.bezierCurveTo(142, y - 66, 198, y + 66, 256, y);
      c.bezierCurveTo(318, y - 66, 370, y + 66, 442, y);
      c.stroke();
      if (index === 1) {
        c.beginPath();
        c.arc(256, y, 34, 0, Math.PI * 2);
        c.stroke();
      }
    });
  } else if (type === "skyline") {
    c.beginPath();
    c.moveTo(74, 414);
    c.lineTo(438, 414);
    c.moveTo(112, 414);
    c.lineTo(112, 278);
    c.lineTo(178, 278);
    c.lineTo(178, 414);
    c.moveTo(214, 414);
    c.lineTo(214, 216);
    c.lineTo(276, 216);
    c.lineTo(276, 414);
    c.moveTo(332, 414);
    c.lineTo(332, 192);
    c.moveTo(332, 192);
    c.lineTo(370, 414);
    c.moveTo(304, 300);
    c.lineTo(360, 300);
    c.moveTo(332, 118);
    c.lineTo(332, 192);
    c.stroke();
    c.beginPath();
    c.arc(332, 250, 26, 0, Math.PI * 2);
    c.stroke();
  } else if (type === "pin") {
    c.beginPath();
    c.moveTo(256, 438);
    c.bezierCurveTo(228, 394, 146, 312, 146, 224);
    c.bezierCurveTo(146, 88, 366, 88, 366, 224);
    c.bezierCurveTo(366, 312, 284, 394, 256, 438);
    c.stroke();
    c.beginPath();
    c.arc(256, 220, 54, 0, Math.PI * 2);
    c.stroke();
  } else if (type === "globe") {
    c.beginPath();
    c.arc(256, 256, 176, 0, Math.PI * 2);
    c.moveTo(80, 256);
    c.lineTo(432, 256);
    c.moveTo(108, 164);
    c.bezierCurveTo(184, 208, 328, 208, 404, 164);
    c.moveTo(108, 348);
    c.bezierCurveTo(184, 304, 328, 304, 404, 348);
    c.moveTo(256, 80);
    c.bezierCurveTo(168, 144, 168, 368, 256, 432);
    c.moveTo(256, 80);
    c.bezierCurveTo(344, 144, 344, 368, 256, 432);
    c.stroke();
  } else if (type === "rider") {
    c.lineWidth = 22;
    c.beginPath();
    c.arc(238, 170, 78, Math.PI * 1.08, Math.PI * 1.96);
    c.lineTo(330, 196);
    c.lineTo(286, 212);
    c.stroke();
    c.beginPath();
    c.arc(228, 215, 37, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.moveTo(186, 270);
    c.lineTo(282, 270);
    c.lineTo(340, 354);
    c.moveTo(226, 270);
    c.lineTo(192, 374);
    c.moveTo(286, 284);
    c.lineTo(370, 284);
    c.lineTo(390, 364);
    c.lineTo(310, 364);
    c.moveTo(118, 302);
    c.lineTo(170, 302);
    c.moveTo(96, 350);
    c.lineTo(166, 350);
    c.stroke();
  } else if (type === "population") {
    c.lineWidth = 18;
    c.beginPath();
    c.arc(256, 238, 174, 0, Math.PI * 2);
    c.moveTo(82, 238);
    c.lineTo(430, 238);
    c.moveTo(256, 64);
    c.bezierCurveTo(170, 128, 170, 348, 256, 412);
    c.moveTo(256, 64);
    c.bezierCurveTo(342, 128, 342, 348, 256, 412);
    c.stroke();
    c.beginPath();
    c.arc(256, 176, 34, 0, Math.PI * 2);
    c.arc(166, 220, 26, 0, Math.PI * 2);
    c.arc(346, 220, 26, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.moveTo(190, 330);
    c.bezierCurveTo(202, 270, 310, 270, 322, 330);
    c.moveTo(106, 326);
    c.bezierCurveTo(116, 276, 194, 276, 204, 326);
    c.moveTo(308, 326);
    c.bezierCurveTo(318, 276, 396, 276, 406, 326);
    c.stroke();
  }
}

function createIconTexture(type, color) {
  const iconCanvas = document.createElement("canvas");
  iconCanvas.width = 512;
  iconCanvas.height = 512;
  drawIcon(iconCanvas.getContext("2d"), type, color);
  const texture = new THREE.CanvasTexture(iconCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function createSegment(segment, index, startAngle, endAngle) {
  const group = new THREE.Group();
  const color = new THREE.Color(segment.color);
  const shape = makeSectorShape(INNER_RADIUS, OUTER_RADIUS, startAngle + GAP_ANGLE, endAngle - GAP_ANGLE);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: DEPTH,
    steps: 1,
    curveSegments: 72,
    bevelEnabled: true,
    bevelSegments: 5,
    bevelSize: 0.065,
    bevelThickness: 0.065,
  });
  geometry.translate(0, 0, -DEPTH / 2);
  geometry.computeVertexNormals();

  const capMaterial = new THREE.MeshPhysicalMaterial({
    color,
    roughness: index === 1 ? 0.18 : 0.24,
    metalness: index === 1 ? 0.26 : 0.08,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
    reflectivity: 1,
    emissive: shadeColor(color, 0.22),
    emissiveIntensity: 0,
  });
  const sideMaterial = new THREE.MeshPhysicalMaterial({
    color: shadeColor(color, index === 1 ? 0.33 : 0.5),
    roughness: 0.31,
    metalness: 0.22,
    clearcoat: 0.55,
    clearcoatRoughness: 0.17,
  });
  const mesh = new THREE.Mesh(geometry, [capMaterial, sideMaterial]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  const edgeMaterial = new THREE.LineBasicMaterial({
    color: index === 0 ? 0xfffdf9 : 0xd9f4ff,
    transparent: true,
    opacity: 0.38,
  });
  const edgeGeometry = new THREE.EdgesGeometry(geometry, 26);
  const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
  edges.renderOrder = 4;
  group.add(edges);

  const midpoint = (startAngle + endAngle) / 2;
  const iconColor = index === 0 ? "#9B713B" : "#FFFFFF";
  const iconMaterial = new THREE.MeshBasicMaterial({
    map: createIconTexture(segment.icon, iconColor),
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    opacity: 0,
  });
  const icon = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.78), iconMaterial);
  const iconRadius = mix(INNER_RADIUS, OUTER_RADIUS, 0.58);
  icon.position.set(Math.cos(midpoint) * iconRadius, Math.sin(midpoint) * iconRadius, DEPTH / 2 + 0.13);
  icon.renderOrder = 6;
  group.add(icon);

  chartRoot.add(group);
  return {
    data: segment,
    index,
    group,
    mesh,
    capMaterial,
    sideMaterial,
    edgeMaterial,
    icon,
    iconMaterial,
    midpoint,
    baseIconRadius: iconRadius,
    radialExtension: 0,
    warpMesh: createRadialWarp(geometry, true),
    warpEdges: createRadialWarp(edgeGeometry),
  };
}

let cursor = Math.PI / 2;
const segments = data.segments.map((segment, index) => {
  const angle = (segment.value / 100) * Math.PI * 2;
  const item = createSegment(segment, index, cursor, cursor + angle);
  cursor += angle;
  return item;
});

const coreGroup = new THREE.Group();
coreGroup.position.z = 0.22;
chartRoot.add(coreGroup);

const coreGeometry = new THREE.ExtrudeGeometry(makeCircleShape(INNER_RADIUS - 0.11), {
  depth: 0.52,
  steps: 1,
  curveSegments: 96,
  bevelEnabled: true,
  bevelSegments: 6,
  bevelSize: 0.07,
  bevelThickness: 0.07,
});
coreGeometry.translate(0, 0, -0.26);
const coreMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xfaf8f5,
  roughness: 0.22,
  metalness: 0.05,
  clearcoat: 1,
  clearcoatRoughness: 0.08,
});
const coreSideMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xc8b9a6,
  roughness: 0.34,
  metalness: 0.16,
  clearcoat: 0.5,
});
const coreMesh = new THREE.Mesh(coreGeometry, [coreMaterial, coreSideMaterial]);
coreMesh.castShadow = true;
coreMesh.receiveShadow = true;
coreGroup.add(coreMesh);

const coreRim = new THREE.Mesh(
  new THREE.TorusGeometry(INNER_RADIUS - 0.13, 0.045, 20, 128),
  new THREE.MeshPhysicalMaterial({ color: 0xd7c6ad, roughness: 0.22, metalness: 0.32, clearcoat: 1 }),
);
coreRim.position.z = 0.34;
coreRim.castShadow = true;
coreGroup.add(coreRim);

const coreIconMaterial = new THREE.MeshBasicMaterial({
  map: createIconTexture(data.coreIcon, "#0C4A74"),
  transparent: true,
  depthWrite: false,
  toneMapped: false,
  opacity: 0,
});
const coreIcon = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.72), coreIconMaterial);
coreIcon.position.set(0, 0.62, 0.39);
coreIcon.renderOrder = 8;
coreGroup.add(coreIcon);

const underRing = new THREE.Mesh(
  new THREE.TorusGeometry(OUTER_RADIUS + 0.08, 0.027, 16, 160),
  new THREE.MeshBasicMaterial({ color: 0x75dcff, transparent: true, opacity: 0.18 }),
);
underRing.position.z = -0.34;
chartRoot.add(underRing);

function updateLeaders() {
  scene.updateMatrixWorld(true);
  segments.forEach((segment) => {
    const anchorRadius = OUTER_RADIUS + segment.radialExtension + 0.06;
    const anchor = new THREE.Vector3(
      Math.cos(segment.midpoint) * anchorRadius,
      Math.sin(segment.midpoint) * anchorRadius,
      DEPTH / 2 + 0.08,
    );
    segment.group.localToWorld(anchor);
    anchor.project(camera);
    const x = (anchor.x * 0.5 + 0.5) * WIDTH;
    const y = (-anchor.y * 0.5 + 0.5) * HEIGHT;
    const isLeft = segment.data.labelSide === "left";
    const endX = isLeft ? 412 : 1496;
    const endY = segment.data.labelY + 40;
    const elbowX = isLeft ? Math.min(x - 72, endX + 64) : Math.max(x + 72, endX - 64);
    const path = document.getElementById(`leader-${segment.data.id}`);
    const terminal = document.getElementById(`terminal-${segment.data.id}`);
    if (path) path.setAttribute("d", `M ${x.toFixed(1)} ${y.toFixed(1)} L ${elbowX.toFixed(1)} ${endY.toFixed(1)} L ${endX} ${endY}`);
    if (terminal) {
      terminal.setAttribute("cx", String(endX));
      terminal.setAttribute("cy", String(endY));
    }
  });
}

function renderAt(rawTime) {
  const time = clamp(Number.isFinite(rawTime) ? rawTime : 0, 0, DURATION);
  const rootEntry = easeOutCubic(phase(time, 0.5, 1.55));
  chartRoot.visible = rootEntry > 0.002;
  shadowPlane.visible = rootEntry > 0.002;
  chartRoot.rotation.x = mix(-0.34, -0.12, rootEntry);
  chartRoot.rotation.y = mix(0.28, 0.105, rootEntry) + Math.sin(Math.max(0, time - 2.5) * 0.34) * 0.012;
  chartRoot.rotation.z = mix(-0.18, -0.045, rootEntry);
  chartRoot.position.y = -0.12 + Math.sin(Math.max(0, time - 2.8) * 0.42) * 0.025;
  underRing.material.opacity = 0.18 * rootEntry;

  segments.forEach((segment, index) => {
    const entryStart = 0.62 + index * 0.075;
    const entry = easeOutCubic(phase(time, entryStart, 1.26));
    const focus = focusEnvelope(time, segment.data.focusAt, segment.data.focusDuration);
    const scatterAngle = segment.midpoint + (index - 2) * 0.17;
    const scatterRadius = 2.8 + index * 0.24;
    const scatterX = Math.cos(scatterAngle) * scatterRadius;
    const scatterY = Math.sin(scatterAngle) * scatterRadius;
    const radialExtension = 0.62 * focus;
    const scale = 0.18 + 0.82 * entry;

    segment.radialExtension = radialExtension;
    segment.warpMesh(radialExtension);
    segment.warpEdges(radialExtension);

    segment.group.visible = entry > 0.001;
    segment.group.position.set(
      scatterX * (1 - entry),
      scatterY * (1 - entry),
      (2.8 + index * 0.34) * (1 - entry),
    );
    segment.group.scale.setScalar(scale);
    segment.group.rotation.x = Math.sin(index * 1.7 + 0.4) * 0.72 * (1 - entry);
    segment.group.rotation.y = Math.cos(index * 1.2 + 0.8) * 0.74 * (1 - entry);
    segment.group.rotation.z = (index % 2 === 0 ? 0.52 : -0.48) * (1 - entry);
    segment.capMaterial.emissiveIntensity = focus * 0.22;
    segment.edgeMaterial.opacity = (0.3 + focus * 0.48) * entry;
    segment.iconMaterial.opacity = clamp(entry * 1.28);
    const iconRadius = segment.baseIconRadius + radialExtension * 0.58;
    segment.icon.position.set(
      Math.cos(segment.midpoint) * iconRadius,
      Math.sin(segment.midpoint) * iconRadius,
      DEPTH / 2 + 0.13,
    );
    const iconScale = 0.72 + entry * 0.28 + focus * 0.05;
    segment.icon.scale.setScalar(iconScale);
  });

  const coreEntry = easeOutCubic(phase(time, 1.42, 0.84));
  coreGroup.visible = coreEntry > 0.001;
  coreGroup.scale.setScalar(0.62 + coreEntry * 0.38);
  coreGroup.position.z = 0.22 + (1 - coreEntry) * 2.1;
  coreGroup.rotation.z = (1 - coreEntry) * -0.32;
  coreIconMaterial.opacity = coreEntry;
  coreRim.material.opacity = coreEntry;

  keyLight.position.x = -5.8 + Math.sin(time * 0.22) * 0.36;
  rimLight.intensity = 3.55 + Math.sin(time * 0.48) * 0.22;
  updateLeaders();
  renderer.render(scene, camera);
}

window.__renderPrecisionPieAt = renderAt;
window.__hfThreeReady = true;
window.addEventListener("hf-seek", (event) => {
  const eventTime = Number(event.detail?.time ?? event.detail ?? 0);
  renderAt(Number.isFinite(eventTime) ? eventTime : 0);
});
renderAt(window.__hfThreeTime || 0);
