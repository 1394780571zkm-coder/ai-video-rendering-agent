import * as THREE from "three";
import { createExplodablePhoneModel } from "./model/explodable-phone-model.js";

const WIDTH = 1920;
const HEIGHT = 1080;
const DURATION = 8;
const canvas = document.querySelector("#phone-model-canvas");

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: "high-performance",
});
renderer.setSize(WIDTH, HEIGHT, false);
renderer.setPixelRatio(1);
renderer.setClearColor(0xeeeade, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xeeeade);

const camera = new THREE.PerspectiveCamera(30, WIDTH / HEIGHT, 0.1, 100);
camera.position.set(0, 0.55, 18.2);
camera.lookAt(0, 0, 0);

scene.add(new THREE.HemisphereLight(0xffffff, 0x87939b, 2.2));
const keyLight = new THREE.DirectionalLight(0xffffff, 4.2);
keyLight.position.set(-6, 8, 10);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -10;
keyLight.shadow.camera.right = 10;
keyLight.shadow.camera.top = 8;
keyLight.shadow.camera.bottom = -8;
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 35;
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x65cce0, 2.1);
rimLight.position.set(7, 2, 7);
scene.add(rimLight);
const warmLight = new THREE.PointLight(0xffb84d, 18, 25, 2);
warmLight.position.set(-5, -1, 6);
scene.add(warmLight);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(18, 12),
  new THREE.ShadowMaterial({ color: 0x26323a, opacity: 0.13 }),
);
ground.rotation.x = -Math.PI / 2;
ground.position.set(0, -4.55, 0);
ground.receiveShadow = true;
scene.add(ground);

const phone = createExplodablePhoneModel({ renderer, initialScreen: "home" });
scene.add(phone.root);

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function phase(time, start, duration) {
  return clamp((time - start) / duration);
}

function smooth(value) {
  const x = clamp(value);
  return x * x * (3 - 2 * x);
}

function easeOutBack(value) {
  const x = clamp(value) - 1;
  return 1 + 2.70158 * x * x * x + 1.70158 * x * x;
}

function renderAt(rawTime) {
  const time = clamp(Number.isFinite(rawTime) ? rawTime : 0, 0, DURATION);
  const entrance = easeOutBack(phase(time, 0.08, 1.2));
  const pose = smooth(phase(time, 1.35, 1.8));
  const explode = smooth(phase(time, 2.1, 2.8));
  phone.root.scale.setScalar(0.78 + entrance * 0.22);
  phone.root.position.y = Math.sin(time * 1.05) * 0.025;
  phone.setReferencePose(pose);
  phone.setExplode(explode);
  renderer.render(scene, camera);
}

let currentTime = 0;
window.__renderPhoneModelAt = renderAt;
window.__hfThreeReady = true;
window.addEventListener("hf-seek", (event) => {
  const nextTime = Number(event.detail?.time ?? event.detail ?? 0);
  currentTime = Number.isFinite(nextTime) ? nextTime : 0;
  renderAt(currentTime);
});
document.fonts.ready.then(() => renderAt(currentTime));
renderAt(0);
