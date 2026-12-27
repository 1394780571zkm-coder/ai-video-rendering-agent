import * as THREE from "./依赖库/three/three.module.min.js";

const 屏幕光色 = [
  0x28d9ff,
  0xff763d,
  0xffba52,
  0x56e7b7,
  0xff6f91,
  0x879cff,
  0xd8ef63,
];

function 缓入缓出(value) {
  const t = Math.max(0, Math.min(1, value));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function 数量规格(count) {
  if (count <= 4) return { width: 5.55, height: 3.24, curve: 0.68, radius: 5.65, cameraZ: 13.2 };
  if (count === 5) return { width: 4.72, height: 2.78, curve: 0.59, radius: 6.02, cameraZ: 13.7 };
  if (count === 6) return { width: 4.08, height: 2.43, curve: 0.52, radius: 6.32, cameraZ: 14.1 };
  return { width: 3.58, height: 2.15, curve: 0.46, radius: 6.58, cameraZ: 14.35 };
}

function 向后凹曲面(width, height, depth, segments = 40) {
  const geometry = new THREE.PlaneGeometry(width, height, segments, 8);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const normalizedX = Math.max(-1, Math.min(1, x / (width / 2)));
    // 中心点向场景后方压入，左右边缘留在前方，形成真正向后凹的屏幕。
    const z = -depth * (1 - normalizedX * normalizedX);
    position.setZ(i, z);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

function 标准点名序列(config) {
  const count = config.media.length;
  const source = config.focusSequence && config.focusSequence.length
    ? config.focusSequence
    : Array.from({ length: count }, (_, index) => ({
        index,
        at: 0.9 + index * Math.max(1.1, (config.duration - 1.8) / Math.max(1, count - 1)),
      }));
  const sorted = source
    .map((item) => ({
      index: Math.max(0, Math.min(count - 1, Math.round(Number(item.index) || 0))),
      at: Math.max(0, Math.min(config.duration, Number(item.at) || 0)),
    }))
    .sort((a, b) => a.at - b.at);

  let cycle = 0;
  let previousIndex = sorted.length ? sorted[0].index : 0;
  return sorted.map((item, sequenceIndex) => {
    if (sequenceIndex > 0 && item.index < previousIndex) cycle += 1;
    const turnIndex = item.index + cycle * count;
    previousIndex = item.index;
    return { ...item, turnIndex };
  });
}

function 当前旋转角(time, sequence, count) {
  if (!sequence.length) return 0;
  const step = (Math.PI * 2) / count;
  let rotation = -sequence[0].turnIndex * step;
  for (let i = 1; i < sequence.length; i += 1) {
    const event = sequence[i];
    const previous = sequence[i - 1];
    const target = -event.turnIndex * step;
    const transitionDuration = Math.min(0.82, Math.max(0.46, (event.at - previous.at) * 0.48));
    const transitionStart = event.at - transitionDuration;
    if (time < transitionStart) return rotation;
    if (time < event.at) {
      return THREE.MathUtils.lerp(rotation, target, 缓入缓出((time - transitionStart) / transitionDuration));
    }
    rotation = target;
  }
  return rotation;
}

function 新建隐藏视频(root, spec) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.setAttribute("muted", "");
  video.setAttribute("playsinline", "");
  video.src = spec.src;
  video.style.position = "absolute";
  video.style.width = "2px";
  video.style.height = "2px";
  video.style.left = "-20px";
  video.style.top = "-20px";
  video.style.opacity = "0";
  video.style.pointerEvents = "none";
  video.pause();
  root.appendChild(video);
  return video;
}

function 新建隐藏图片(root, spec) {
  const image = document.createElement("img");
  image.src = spec.src;
  image.alt = spec.label || "";
  image.decoding = "async";
  image.style.position = "absolute";
  image.style.width = "2px";
  image.style.height = "2px";
  image.style.left = "-20px";
  image.style.top = "-20px";
  image.style.opacity = "0";
  image.style.pointerEvents = "none";
  root.appendChild(image);
  return image;
}

function 添加椭圆光斑(scene, color, x, z, opacity) {
  const glowCanvas = document.createElement("canvas");
  glowCanvas.width = 256;
  glowCanvas.height = 256;
  const context = glowCanvas.getContext("2d");
  const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, "rgba(255,255,255,0.95)");
  gradient.addColorStop(0.34, "rgba(255,255,255,0.42)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);
  const alphaMap = new THREE.CanvasTexture(glowCanvas);
  const material = new THREE.MeshBasicMaterial({
    color,
    alphaMap,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(1.25, 48), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.scale.set(1.65, 0.7, 1);
  mesh.position.set(x, 0.018, z);
  scene.add(mesh);
  mesh.userData.alphaMap = alphaMap;
  return mesh;
}

export function createRingVideoWall({ root, surface, config, registerVideo }) {
  const count = config.media.length;
  const metrics = 数量规格(count);
  const sequence = 标准点名序列(config);
  const canvas = document.createElement("canvas");
  canvas.className = "ring-video-wall-canvas";
  surface.appendChild(canvas);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(1);
  renderer.setSize(config.canvas.width, config.canvas.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111419);
  scene.fog = new THREE.FogExp2(0x111419, 0.025);

  const camera = new THREE.PerspectiveCamera(39, config.canvas.width / config.canvas.height, 0.1, 100);
  camera.position.set(0, 4.35, metrics.cameraZ);
  camera.lookAt(0, 1.9, 0);

  scene.add(new THREE.HemisphereLight(0xaeb9cc, 0x111318, 1.75));
  const keyLight = new THREE.DirectionalLight(0xcbd5e8, 2.5);
  keyLight.position.set(-4.5, 9.5, 10);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.left = -14;
  keyLight.shadow.camera.right = 14;
  keyLight.shadow.camera.top = 12;
  keyLight.shadow.camera.bottom = -12;
  scene.add(keyLight);

  const rimLight = new THREE.PointLight(0x7794b7, 24, 32, 2);
  rimLight.position.set(0, 6.8, -5.2);
  scene.add(rimLight);
  const floorLight = new THREE.PointLight(0xb7c5da, 16, 24, 2);
  floorLight.position.set(0, 5.5, 7.5);
  scene.add(floorLight);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(13.5, 96),
    new THREE.MeshStandardMaterial({
      color: 0x353a42,
      metalness: 0.52,
      roughness: 0.3,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const outerFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ color: 0x181b20, metalness: 0.32, roughness: 0.46 }),
  );
  outerFloor.rotation.x = -Math.PI / 2;
  outerFloor.position.y = -0.012;
  outerFloor.receiveShadow = true;
  scene.add(outerFloor);

  const railMaterial = new THREE.MeshStandardMaterial({
    color: 0x4d535d,
    metalness: 0.92,
    roughness: 0.24,
  });
  const bottomRail = new THREE.Mesh(new THREE.TorusGeometry(metrics.radius + 0.25, 0.045, 16, 160), railMaterial);
  bottomRail.rotation.x = Math.PI / 2;
  bottomRail.position.y = 0.22;
  scene.add(bottomRail);
  const topRail = bottomRail.clone();
  topRail.position.y = metrics.height + 0.62;
  scene.add(topRail);

  const ring = new THREE.Group();
  scene.add(ring);
  const panels = [];
  const disposable = [floor.geometry, floor.material, outerFloor.geometry, outerFloor.material, bottomRail.geometry, railMaterial];

  config.media.forEach((spec, index) => {
    const isImage = spec.type === "image";
    const element = isImage ? 新建隐藏图片(root, spec) : 新建隐藏视频(root, spec);
    registerVideo({
      element,
      type: isImage ? "image" : "video",
      mediaStart: Number(spec.mediaStart || 0),
      activeStart: 0,
      activeEnd: config.duration,
      loop: spec.loop !== false,
    });

    const texture = isImage ? new THREE.Texture(element) : new THREE.VideoTexture(element);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    if (isImage) {
      element.addEventListener("load", () => {
        texture.needsUpdate = true;
      }, { once: true });
    }

    const group = new THREE.Group();
    const frameGeometry = 向后凹曲面(metrics.width + 0.22, metrics.height + 0.22, metrics.curve + 0.08);
    const frameMaterial = new THREE.MeshStandardMaterial({
      color: 0x454b54,
      metalness: 0.92,
      roughness: 0.23,
      side: THREE.DoubleSide,
    });
    const frame = new THREE.Mesh(frameGeometry, frameMaterial);
    frame.position.z = -0.055;
    frame.castShadow = true;
    frame.receiveShadow = true;
    group.add(frame);

    const screenGeometry = 向后凹曲面(metrics.width, metrics.height, metrics.curve);
    const screenMaterial = new THREE.MeshBasicMaterial({
      map: texture,
      color: 0xffffff,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const screen = new THREE.Mesh(screenGeometry, screenMaterial);
    screen.position.z = 0.01;
    group.add(screen);

    const glowColor = 屏幕光色[index % 屏幕光色.length];
    const edgeGlow = new THREE.Mesh(
      向后凹曲面(metrics.width + 0.12, metrics.height + 0.12, metrics.curve + 0.035),
      new THREE.MeshBasicMaterial({
        color: glowColor,
        transparent: true,
        opacity: 0.11,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    edgeGlow.position.z = -0.02;
    group.add(edgeGlow);

    group.position.y = metrics.height / 2 + 0.48;
    ring.add(group);
    const floorGlow = 添加椭圆光斑(scene, glowColor, 0, 0, 0.075);
    panels.push({ group, texture, floorGlow, glowColor, screenMaterial });
    disposable.push(
      frameGeometry,
      frameMaterial,
      screenGeometry,
      screenMaterial,
      edgeGlow.geometry,
      edgeGlow.material,
      floorGlow.geometry,
      floorGlow.material,
      floorGlow.userData.alphaMap,
      texture,
    );
  });

  function renderAt(time) {
    const rotation = 当前旋转角(time, sequence, count);
    const entrance = 0.93 + 0.07 * 缓入缓出(Math.min(1, time / 0.9));
    panels.forEach((panel, index) => {
      const angle = (index / count) * Math.PI * 2 + rotation;
      const x = Math.sin(angle) * metrics.radius;
      const z = Math.cos(angle) * metrics.radius;
      const depthRatio = (Math.cos(angle) + 1) / 2;
      panel.group.position.x = x;
      panel.group.position.z = z;
      panel.group.position.y = metrics.height / 2 + 0.48 + depthRatio * 0.12;
      // 保持所有屏幕朝向观众，但侧面屏保留环绕所需的透视角。
      panel.group.rotation.y = -Math.sin(angle) * 0.72;
      panel.group.rotation.x = -0.025 + depthRatio * 0.025;
      const selectedScale = 0.74 + depthRatio * 0.31;
      panel.group.scale.setScalar(selectedScale * entrance);
      panel.screenMaterial.color.setScalar(0.54 + depthRatio * 0.46);
      panel.texture.needsUpdate = true;

      panel.floorGlow.position.x = x;
      panel.floorGlow.position.z = z + 0.25;
      panel.floorGlow.material.opacity = 0.018 + depthRatio * 0.12;
      panel.floorGlow.scale.set(1.25 + depthRatio * 0.82, 0.58 + depthRatio * 0.28, 1);
    });
    renderer.render(scene, camera);
  }

  renderAt(0);

  return {
    renderAt,
    dispose() {
      disposable.forEach((item) => {
        if (item && typeof item.dispose === "function") item.dispose();
      });
      renderer.dispose();
      canvas.remove();
    },
  };
}
