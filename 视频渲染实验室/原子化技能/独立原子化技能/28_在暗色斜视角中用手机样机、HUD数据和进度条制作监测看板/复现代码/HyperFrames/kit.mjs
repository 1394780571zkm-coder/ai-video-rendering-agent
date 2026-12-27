// High-Level Reusable 3D Spatial Dressing & Engineering Rig Components.
// Designed for both declarative plans (world.mjs) and bespoke L2 --scene-module scripts.

import * as THREE from "./assets/vendor/three/three.module.min.js";
import { createEngineeringGridMaterial } from "./shaders.mjs";
import { hash01 } from "./motion.mjs";

export function createEngineeringDesk(scene, palette) {
  const gridMat = createEngineeringGridMaterial(palette);
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(72, 72), gridMat);
  desk.rotation.x = -Math.PI / 2;
  desk.position.y = 0;
  scene.add(desk);
  return { desk, material: gridMat };
}

export function createStudioLighting(scene, palette) {
  const amb = new THREE.AmbientLight(0xdce6f0, 0.72);
  scene.add(amb);

  const key = new THREE.DirectionalLight(0xffffff, 1.55);
  key.position.set(5.5, 11.0, 4.5);
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x88b4d8, 0.85);
  rim.position.set(-7.5, 5.2, -6.0);
  scene.add(rim);

  const accent = new THREE.PointLight(palette.signalNum, 0.85, 16, 1.8);
  accent.position.set(2.4, 2.2, 1.2);
  scene.add(accent);

  return { amb, key, rim, accent };
}

// Crisp engineering dashed alignment guidelines on the oblique desk plane (Video 28 hallmark!)
export function createDashedAlignmentRig(palette, lines = []) {
  const group = new THREE.Group();
  const mat = new THREE.LineDashedMaterial({
    color: palette.guideDashNum,
    dashSize: 0.16,
    gapSize: 0.12,
    transparent: true,
    opacity: 0.34,
  });

  for (const seg of lines) {
    const pts = seg.map(([x, z]) => new THREE.Vector3(x, 0.016, z));
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    group.add(line);
  }

  // Subtle registration crosshairs (+) at key corners
  const crossMat = new THREE.LineBasicMaterial({
    color: palette.guideDashNum,
    transparent: true,
    opacity: 0.42,
  });
  const crossPts = [];
  const anchors = [[-4.8, -3.2], [4.8, -3.2], [-4.8, 3.2], [4.8, 3.2], [0, -3.2], [0, 3.2]];
  for (const [cx, cz] of anchors) {
    crossPts.push(
      new THREE.Vector3(cx - 0.14, 0.018, cz), new THREE.Vector3(cx + 0.14, 0.018, cz),
      new THREE.Vector3(cx, 0.018, cz - 0.14), new THREE.Vector3(cx, 0.018, cz + 0.14)
    );
  }
  const crossGeo = new THREE.BufferGeometry().setFromPoints(crossPts);
  group.add(new THREE.LineSegments(crossGeo, crossMat));

  return { group, material: mat, crossMaterial: crossMat };
}

// Low-interference ambient telemetry dust (prevents dead frames during >1s holds)
export function createAmbientDust(palette, count = 42) {
  const positions = new Float32Array(count * 3);
  const basePos = [];
  for (let i = 0; i < count; i++) {
    const x = (hash01(i * 3.1 + 1) - 0.5) * 16;
    const y = 0.25 + hash01(i * 5.7 + 2) * 3.4;
    const z = (hash01(i * 7.3 + 3) - 0.5) * 11;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    basePos.push([x, y, z, hash01(i * 11.3 + 4) * Math.PI * 2]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: palette.wirePrimaryNum,
    size: 0.042,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);

  function update(time) {
    const arr = geo.attributes.position.array;
    for (let i = 0; i < count; i++) {
      const [bx, by, bz, ph] = basePos[i];
      arr[i * 3] = bx + Math.sin(time * 0.38 + ph) * 0.18;
      arr[i * 3 + 1] = by + Math.cos(time * 0.45 + ph * 1.3) * 0.12;
      arr[i * 3 + 2] = bz + Math.sin(time * 0.31 + ph * 0.7) * 0.16;
    }
    geo.attributes.position.needsUpdate = true;
  }

  return { points, update, material: mat };
}

// Floating HiDPI 3D Canvas Plane (lies parallel to desk plane with crisp anisotropy)
export function createHudPlane(worldW, worldH, canvasW, canvasH, elevY = 0.06) {
  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  texture.colorSpace = THREE.SRGBColorSpace;

  const geo = new THREE.PlaneGeometry(worldW, worldH);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = elevY;

  return {
    mesh,
    canvas,
    ctx,
    texture,
    material: mat,
    markDirty() { texture.needsUpdate = true; },
  };
}

// Apply 3D camera position, target, FOV, and oblique roll cleanly without stateful accumulation
export function applyCameraPose(camera, pose) {
  camera.fov = pose.fov ?? 36;
  camera.updateProjectionMatrix();
  camera.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);

  // Compute rolled up vector deterministically around forward view axis
  const forward = new THREE.Vector3(
    pose.target[0] - pose.pos[0],
    pose.target[1] - pose.pos[1],
    pose.target[2] - pose.pos[2]
  ).normalize();
  const baseUp = Math.abs(forward.y) > 0.98
    ? new THREE.Vector3(0, 0, -1)
    : new THREE.Vector3(0, 1, 0);
  const rolledUp = baseUp.clone().applyAxisAngle(forward, pose.rollRad || 0).normalize();
  camera.up.copy(rolledUp);
  camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
}
