/**
 * kit.mjs — Reusable Minimalist 2D->3D Stage, Radial Connectors, Coordinate Compass & Helpers.
 * Guarantees crisp HiDPI WebGL2 + 2D Canvas synchronization and zero background gradients.
 */
import * as THREE from "./assets/vendor/three/three.module.min.js";
import { resolvePalette } from "./palettes.mjs";
import { createGroundGridMaterial } from "./shaders.mjs";

export function createMinimalStage(plan) {
  const width = Number(plan.width) || 1920;
  const height = Number(plan.height) || 1080;
  const palette = resolvePalette(plan.palette);

  const stageEl = document.getElementById("stage");
  if (stageEl) stageEl.style.background = palette.bg;
  document.documentElement.style.background = palette.bg;
  document.body.style.background = palette.bg;

  const worldCanvas = document.querySelector("canvas.world");
  const hudCanvas = document.querySelector("canvas.hud");

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  hudCanvas.width = Math.round(width * dpr);
  hudCanvas.height = Math.round(height * dpr);
  const hudCtx = hudCanvas.getContext("2d");

  const renderer = new THREE.WebGLRenderer({
    canvas: worldCanvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(dpr);
  renderer.setSize(width, height, false);
  renderer.setClearColor(new THREE.Color(palette.bg), 1.0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(palette.bg);

  const camera = new THREE.PerspectiveCamera(28, width / height, 0.1, 140);
  camera.position.set(0, 3.0, 9.5);
  camera.lookAt(0, 0.9, 0);

  // Subtle anti-aliased architectural drafting ground grid (zero moiré, strictly pure-paper backdrop)
  const gridGeo = new THREE.PlaneGeometry(42, 42);
  gridGeo.rotateX(-Math.PI / 2);
  const gridMat = createGroundGridMaterial(palette, { opacity: 0.0, cellSize: 1.35, radius: 13.5 });
  const gridMesh = new THREE.Mesh(gridGeo, gridMat);
  gridMesh.position.y = 0.0;
  scene.add(gridMesh);

  function applyCamera(camState) {
    camera.fov = camState.fov ?? 28;
    camera.position.set(camState.pos[0], camState.pos[1], camState.pos[2]);
    camera.up.set(Math.sin(camState.roll || 0), Math.cos(camState.roll || 0), 0);
    camera.lookAt(camState.target[0], camState.target[1], camState.target[2]);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  function renderFrame(camState, drawHud) {
    applyCamera(camState);
    renderer.render(scene, camera);

    hudCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hudCtx.clearRect(0, 0, width, height);
    if (typeof drawHud === "function") {
      drawHud(hudCtx, { width, height, camera, palette });
    }
  }

  return {
    width,
    height,
    palette,
    renderer,
    scene,
    camera,
    hudCtx,
    gridMat,
    setGridOpacity(alpha) {
      gridMat.uniforms.uOpacity.value = Math.max(0, Math.min(1, alpha));
      gridMesh.visible = alpha > 0.005;
    },
    renderFrame,
  };
}

/**
 * Dashed radial ground connectors radiating from hub origin (0, 0.002, 0) to satellite ground targets.
 * Supports smooth Trim-Path progress [0..1] per spoke!
 */
export function createRadialConnectors(palette, targets) {
  const group = new THREE.Group();
  const spokes = [];

  for (const tgt of targets) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array([0, 0.002, 0, tgt[0], 0.002, tgt[2]]);
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.LineDashedMaterial({
      color: new THREE.Color(palette.lineMuted),
      dashSize: 0.16,
      gapSize: 0.12,
      transparent: true,
      opacity: 0.0,
    });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    group.add(line);
    spokes.push({ line, geo, mat, target: tgt });
  }

  return {
    group,
    setSpoke(idx, progress, alpha = 0.65, origin = [0, 0, 0]) {
      const s = spokes[idx];
      if (!s) return;
      const p = Math.max(0, Math.min(1, progress));
      const arr = s.geo.attributes.position.array;
      arr[0] = origin[0];
      arr[1] = 0.002;
      arr[2] = origin[2];
      arr[3] = origin[0] + (s.target[0] - origin[0]) * p;
      arr[4] = 0.002;
      arr[5] = origin[2] + (s.target[2] - origin[2]) * p;
      s.geo.attributes.position.needsUpdate = true;
      s.line.computeLineDistances();
      s.mat.opacity = alpha * (p > 0.01 ? 1 : 0);
      s.line.visible = p > 0.01 && alpha > 0.01;
    },
  };
}

/**
 * Minimalist 2D-to-3D Spatial Floor Compass Ring (concentric fine hairline circle + 4 cardinal ticks).
 * Subtly reinforces spatial grounding when transitioning from 2D flat portrait to 3D isometric arena.
 */
export function createFloorCompass(palette, radius = 2.65) {
  const group = new THREE.Group();
  const segs = 96;
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(Math.cos(a0) * radius, 0.001, Math.sin(a0) * radius),
      new THREE.Vector3(Math.cos(a1) * radius, 0.001, Math.sin(a1) * radius)
    );
  }
  const ringGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const ringMat = new THREE.LineDashedMaterial({
    color: new THREE.Color(palette.lineMuted),
    dashSize: 0.22,
    gapSize: 0.16,
    transparent: true,
    opacity: 0.0,
  });
  const ring = new THREE.LineSegments(ringGeo, ringMat);
  ring.computeLineDistances();
  group.add(ring);

  // Cardinal ticks
  const tickPts = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    tickPts.push(
      new THREE.Vector3(ca * (radius - 0.16), 0.0012, sa * (radius - 0.16)),
      new THREE.Vector3(ca * (radius + 0.16), 0.0012, sa * (radius + 0.16))
    );
  }
  const tickGeo = new THREE.BufferGeometry().setFromPoints(tickPts);
  const tickMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(palette.line),
    transparent: true,
    opacity: 0.0,
  });
  group.add(new THREE.LineSegments(tickGeo, tickMat));

  return {
    group,
    setState(alpha, scale = 1, rotY = 0) {
      const a = Math.max(0, Math.min(1, alpha));
      group.visible = a > 0.005;
      group.scale.setScalar(Math.max(0.01, scale));
      group.rotation.y = rotY;
      ringMat.opacity = a * 0.42;
      tickMat.opacity = a * 0.58;
    },
  };
}
