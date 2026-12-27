import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export const PHONE_MODEL_VERSION = "1.0.0";
export const PHONE_MODEL_SIZE = Object.freeze({ width: 4.18, height: 8.22, depth: 0.82 });

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function roundedPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fillRounded(ctx, x, y, width, height, radius, fill) {
  roundedPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawStatusBar(ctx, ink = "rgba(255,255,255,0.94)") {
  ctx.fillStyle = ink;
  ctx.font = '700 25px "Noto Sans SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = "left";
  ctx.fillText("10:30", 42, 53);
  for (let i = 0; i < 4; i += 1) ctx.fillRect(430 + i * 9, 42 - i * 4, 5, 8 + i * 4);
  ctx.beginPath();
  ctx.arc(478, 43, 10, Math.PI * 1.12, Math.PI * 1.88);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 4;
  ctx.stroke();
  fillRounded(ctx, 500, 34, 24, 13, 4, ink);
}

function drawBag(ctx, x, y) {
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeRect(x - 24, y - 18, 48, 50);
  ctx.beginPath();
  ctx.arc(x, y - 18, 15, Math.PI, 0);
  ctx.stroke();
}

function drawPlane(ctx, x, y) {
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(x - 29, y + 6);
  ctx.lineTo(x + 31, y - 23);
  ctx.lineTo(x + 13, y + 27);
  ctx.lineTo(x + 2, y + 9);
  ctx.lineTo(x - 17, y + 18);
  ctx.closePath();
  ctx.fill();
}

function drawBed(ctx, x, y) {
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - 30, y - 24);
  ctx.lineTo(x - 30, y + 28);
  ctx.moveTo(x - 30, y + 10);
  ctx.lineTo(x + 31, y + 10);
  ctx.lineTo(x + 31, y + 28);
  ctx.moveTo(x - 17, y - 5);
  ctx.lineTo(x + 15, y - 5);
  ctx.quadraticCurveTo(x + 27, y - 5, x + 27, y + 10);
  ctx.stroke();
}

function drawSimpleMark(ctx, x, y, type) {
  ctx.strokeStyle = "#ffffff";
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (type === "pin") {
    ctx.beginPath();
    ctx.arc(x, y - 6, 22, Math.PI * 0.12, Math.PI * 0.88, true);
    ctx.lineTo(x, y + 31);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y - 6, 6, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === "chat") {
    roundedPath(ctx, x - 30, y - 23, 60, 45, 15);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 10, y + 21);
    ctx.lineTo(x - 20, y + 33);
    ctx.stroke();
  } else if (type === "calendar") {
    ctx.strokeRect(x - 28, y - 25, 56, 54);
    ctx.beginPath();
    ctx.moveTo(x - 28, y - 8);
    ctx.lineTo(x + 28, y - 8);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(x - 27, y + 19);
    ctx.bezierCurveTo(x - 6, y - 32, x + 5, y + 32, x + 29, y - 19);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x - 27, y + 19, 6, 0, Math.PI * 2);
    ctx.arc(x + 29, y - 19, 6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function makeScreenTexture(mode, anisotropy) {
  const source = document.createElement("canvas");
  source.width = 560;
  source.height = 1120;
  const ctx = source.getContext("2d");

  if (mode === "payment") {
    ctx.fillStyle = "#f7f9fb";
    ctx.fillRect(0, 0, 560, 1120);
    drawStatusBar(ctx, "#172129");
    ctx.textAlign = "center";
    ctx.fillStyle = "#172129";
    ctx.font = '800 38px "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText("确认支付", 280, 132);
    fillRounded(ctx, 36, 175, 488, 300, 32, "#ffffff");
    ctx.textAlign = "left";
    ctx.fillStyle = "#79838c";
    ctx.font = '550 24px "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText("订单金额", 72, 230);
    ctx.textAlign = "center";
    ctx.fillStyle = "#11181e";
    ctx.font = '850 64px "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText("¥128.00", 280, 330);
    ctx.fillStyle = "#8a949c";
    ctx.font = '550 22px "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText("示例订单", 280, 408);
    fillRounded(ctx, 45, 962, 470, 92, 28, "#1677ff");
    ctx.fillStyle = "#ffffff";
    ctx.font = '800 34px "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText("立即支付", 280, 1020);
  } else {
    ctx.fillStyle = "#4b9fc3";
    ctx.fillRect(0, 0, 560, 1120);
    drawStatusBar(ctx);
    const apps = [
      ["#f4ad20", "点外卖", "bag"], ["#239ae8", "订机票", "plane"], ["#63b86b", "订酒店", "bed"],
      ["#8b5fc8", "叫用车", "route"], ["#20a8a0", "买车票", "route"], ["#ee7b69", "找门店", "pin"],
      ["#195882", "问客服", "chat"], ["#4c8bdd", "看日程", "calendar"], ["#243342", "查进度", "route"],
    ];
    apps.forEach(([color, label, type], index) => {
      const col = index % 3;
      const row = Math.floor(index / 3);
      const x = 114 + col * 166;
      const y = 210 + row * 238;
      fillRounded(ctx, x - 54, y - 54, 108, 108, 25, color);
      if (type === "bag") drawBag(ctx, x, y);
      else if (type === "plane") drawPlane(ctx, x, y);
      else if (type === "bed") drawBed(ctx, x, y);
      else drawSimpleMark(ctx, x, y, type);
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.font = '600 25px "Noto Sans SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(label, x, y + 93);
    });
  }

  const texture = new THREE.CanvasTexture(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

export function createExplodablePhoneModel({ renderer = null, initialScreen = "home" } = {}) {
  const anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
  const root = new THREE.Group();
  root.name = "reusable-phone-root";
  const chassis = new THREE.Group();
  chassis.name = "phone-chassis-and-internals";
  const display = new THREE.Group();
  display.name = "phone-display-assembly";
  root.add(chassis, display);

  const graphite = new THREE.MeshPhysicalMaterial({ color: 0x151b20, roughness: 0.34, metalness: 0.76, clearcoat: 0.25, clearcoatRoughness: 0.28 });
  const darkMetal = new THREE.MeshPhysicalMaterial({ color: 0x242b31, roughness: 0.45, metalness: 0.68 });
  const edgeMetal = new THREE.MeshPhysicalMaterial({ color: 0x3b444b, roughness: 0.28, metalness: 0.9, clearcoat: 0.35 });
  const cavityMaterial = new THREE.MeshStandardMaterial({ color: 0x101419, roughness: 0.64, metalness: 0.28 });
  const batteryMaterial = new THREE.MeshPhysicalMaterial({ color: 0x25282c, roughness: 0.72, metalness: 0.2, clearcoat: 0.08 });
  const boardMaterial = new THREE.MeshStandardMaterial({ color: 0x1f2723, roughness: 0.64, metalness: 0.42 });
  const chipMaterial = new THREE.MeshStandardMaterial({ color: 0x080b0e, roughness: 0.4, metalness: 0.58 });
  const copperMaterial = new THREE.MeshStandardMaterial({ color: 0xc88d43, roughness: 0.38, metalness: 0.82 });
  const screwMaterial = new THREE.MeshStandardMaterial({ color: 0xa8adb1, roughness: 0.28, metalness: 0.92 });
  const lensMaterial = new THREE.MeshPhysicalMaterial({ color: 0x0b1117, roughness: 0.1, metalness: 0.68, clearcoat: 1, clearcoatRoughness: 0.05 });

  function roundedMesh(width, height, depth, radius, material, name) {
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(width, height, depth, 6, radius), material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  function boxMesh(width, height, depth, material, name) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  function addScrew(x, y, z) {
    const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.045, 18), screwMaterial);
    screw.rotation.x = Math.PI / 2;
    screw.position.set(x, y, z);
    screw.castShadow = true;
    chassis.add(screw);
  }

  const outerBody = roundedMesh(4.18, 8.22, 0.68, 0.34, graphite, "volumetric-mid-frame");
  outerBody.position.z = -0.12;
  chassis.add(outerBody);
  const innerLip = roundedMesh(3.92, 7.96, 0.19, 0.28, edgeMetal, "raised-inner-lip");
  innerLip.position.z = 0.22;
  chassis.add(innerLip);
  const cavity = roundedMesh(3.65, 7.68, 0.15, 0.23, cavityMaterial, "internal-cavity");
  cavity.position.z = 0.315;
  chassis.add(cavity);

  [[-2.13, 1.38, 0.13, 0.92], [-2.13, 0.34, 0.13, 0.72], [2.13, 0.86, 0.13, 1.08]].forEach(([x, y, w, h], index) => {
    const control = roundedMesh(w, h, 0.25, 0.055, edgeMetal, ["volume-up", "volume-down", "power-button"][index]);
    control.position.set(x, y, -0.05);
    chassis.add(control);
  });

  const rearIsland = roundedMesh(1.42, 1.45, 0.16, 0.23, darkMetal, "rear-camera-island");
  rearIsland.position.set(-1.05, 2.92, -0.55);
  chassis.add(rearIsland);
  [[-1.36, 3.22], [-0.73, 3.22], [-1.36, 2.59]].forEach(([x, y], index) => {
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.14, 48), lensMaterial);
    lens.name = `rear-lens-${index + 1}`;
    lens.rotation.x = Math.PI / 2;
    lens.position.set(x, y, -0.68);
    lens.castShadow = true;
    chassis.add(lens);
  });

  const battery = roundedMesh(2.78, 4.18, 0.19, 0.18, batteryMaterial, "battery-pack");
  battery.position.set(0.08, -0.65, 0.43);
  chassis.add(battery);
  const batteryEdge = roundedMesh(2.52, 3.9, 0.03, 0.14, new THREE.MeshBasicMaterial({ color: 0x3c4146 }), "battery-edge");
  batteryEdge.position.set(0.08, -0.65, 0.54);
  chassis.add(batteryEdge);
  const mainBoard = roundedMesh(3.14, 1.4, 0.23, 0.16, boardMaterial, "main-logic-board");
  mainBoard.position.set(0.03, 2.63, 0.43);
  chassis.add(mainBoard);
  const lowerBoard = roundedMesh(3.08, 0.83, 0.2, 0.14, boardMaterial, "lower-io-board");
  lowerBoard.position.set(0.02, -3.22, 0.43);
  chassis.add(lowerBoard);

  [[1.05, -3.2, 1.02, 0.47, chipMaterial, "speaker-module"], [-1.06, -3.2, 0.9, 0.47, darkMetal, "haptic-module"]].forEach(([x, y, w, h, material, name]) => {
    const module = roundedMesh(w, h, 0.24, 0.1, material, name);
    module.position.set(x, y, 0.57);
    chassis.add(module);
  });

  [[-1.05, 2.72, 0.75, 0.46], [-0.18, 2.72, 0.62, 0.46], [0.66, 2.72, 0.72, 0.46], [1.38, 2.72, 0.42, 0.46], [-1.12, 2.2, 0.62, 0.3], [-0.35, 2.18, 0.54, 0.32]].forEach(([x, y, w, h], index) => {
    const chip = roundedMesh(w, h, 0.11, 0.05, chipMaterial, `logic-chip-${index + 1}`);
    chip.position.set(x, y, 0.54);
    chassis.add(chip);
  });

  [[-1.43, 3.35], [-0.78, 3.35], [-1.43, 2.72]].forEach(([x, y], index) => {
    const module = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.17, 36), lensMaterial);
    module.name = `internal-camera-${index + 1}`;
    module.rotation.x = Math.PI / 2;
    module.position.set(x, y, 0.6);
    module.castShadow = true;
    chassis.add(module);
  });

  [[0.24, 3.25, 1.5, -0.78, "central-flex-cable"], [1.22, 0.2, 0.99, 0.88, "upper-flex-bridge"], [0.2, 1.35, -1.42, -2.42, "lower-flex-cable"]].forEach(([w, h, x, y, name]) => {
    const cable = boxMesh(w, h, 0.055, copperMaterial, name);
    cable.position.set(x, y, 0.6);
    chassis.add(cable);
  });
  [[-1.68, 3.55], [1.68, 3.55], [-1.68, -3.55], [1.68, -3.55], [-1.68, 1.15], [1.68, 1.15], [-1.68, -1.2], [1.68, -1.2]].forEach(([x, y]) => addScrew(x, y, 0.63));

  const displayBacking = roundedMesh(4.04, 8.08, 0.22, 0.34, graphite, "display-backing");
  displayBacking.position.z = 0.56;
  display.add(displayBacking);
  const glassMaterial = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.08, transmission: 0.03, clearcoat: 1, clearcoatRoughness: 0.04 });
  const glass = roundedMesh(3.82, 7.86, 0.085, 0.3, glassMaterial, "front-glass");
  glass.position.z = 0.705;
  display.add(glass);

  const homeTexture = makeScreenTexture("home", anisotropy);
  const paymentTexture = makeScreenTexture("payment", anisotropy);
  const screenMaterials = {
    home: new THREE.MeshBasicMaterial({ map: homeTexture, transparent: true, opacity: 0, toneMapped: false, depthWrite: false }),
    payment: new THREE.MeshBasicMaterial({ map: paymentTexture, transparent: true, opacity: 0, toneMapped: false, depthWrite: false }),
    custom: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, toneMapped: false, depthWrite: false }),
  };
  const screens = {};
  Object.entries(screenMaterials).forEach(([name, material], index) => {
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(3.65, 7.56), material);
    screen.name = `${name}-screen`;
    screen.position.z = 0.755 + index * 0.003;
    screen.renderOrder = 6 + index;
    display.add(screen);
    screens[name] = screen;
  });

  const topSpeaker = roundedMesh(0.62, 0.075, 0.035, 0.025, chipMaterial, "front-speaker");
  topSpeaker.position.set(0, 3.62, 0.79);
  topSpeaker.renderOrder = 10;
  display.add(topSpeaker);
  const frontCamera = new THREE.Mesh(new THREE.CircleGeometry(0.055, 24), new THREE.MeshBasicMaterial({ color: 0x111820 }));
  frontCamera.position.set(0.45, 3.62, 0.81);
  frontCamera.renderOrder = 10;
  display.add(frontCamera);

  function setScreen(screenOrTexture = "home") {
    Object.values(screens).forEach((screen) => {
      screen.material.opacity = 0;
      screen.visible = false;
    });
    if (typeof screenOrTexture === "string") {
      const selected = screens[screenOrTexture] || screens.home;
      selected.material.opacity = 1;
      selected.visible = true;
      return selected;
    }
    screenMaterials.custom.map = screenOrTexture;
    screenMaterials.custom.needsUpdate = true;
    screens.custom.material.opacity = 1;
    screens.custom.visible = true;
    return screens.custom;
  }

  function setExplode(progress, distance = 2.92) {
    const p = clamp(progress);
    chassis.position.set(-distance * p, 0.02 * p, 0);
    display.position.set(distance * p, 0, 0.2 * p);
  }

  function setReferencePose(progress) {
    const p = clamp(progress);
    root.rotation.set(-0.35 * p, 0.32 * p, -0.022 + 0.117 * p);
    chassis.rotation.set(-0.05 * p, 0.18 * p, 0.07 * p);
    display.rotation.set(-0.05 * p, 0.18 * p, -0.02 * p);
  }

  function dispose() {
    root.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.filter(Boolean).forEach((material) => {
        if (material.map && material.map !== screenMaterials.custom.map) material.map.dispose();
        material.dispose();
      });
    });
  }

  setScreen(initialScreen);
  setExplode(0);
  setReferencePose(0);

  return {
    root,
    chassis,
    display,
    screens,
    setScreen,
    setExplode,
    setReferencePose,
    dispose,
  };
}
