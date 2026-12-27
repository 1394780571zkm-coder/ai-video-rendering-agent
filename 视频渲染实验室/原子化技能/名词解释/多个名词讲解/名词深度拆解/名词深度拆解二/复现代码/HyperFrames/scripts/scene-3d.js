import * as THREE from "three";
import {
  CSS3DObject,
  CSS3DRenderer,
} from "three/addons/renderers/CSS3DRenderer.js";

const root = document.querySelector('[data-composition-id="main"]');
const params = JSON.parse(
  document.getElementById("composition-data").textContent,
);
const width = Number(root.dataset.width);
const height = Number(root.dataset.height);
const duration = Number(root.dataset.duration);
const BACK_WORD_FONT_SIZE_PX = 720;
const BACK_WORD_GLYPH_ADVANCE_EM = 0.78;
const BACK_WORD_LETTER_SPACING_EM = -0.12;
const BACK_WORD_WORLD_SCALE = 0.0027;
const BACK_WORD_OPTICAL_OFFSET_X = 0.14;
const TECHNOLOGY_LABEL_WORLD_SCALE = 0.006;
const TECHNOLOGY_LABEL_VISIBLE_SCALE = 0.96;
const TECHNOLOGY_LABEL_BOX_WIDTH_PX = 488;
const TECHNOLOGY_LABEL_BOX_HEIGHT_PX = 144;

const colors = {
  background: new THREE.Color(params.composition.background),
  surface: new THREE.Color(params.composition.surface),
  accent: new THREE.Color(params.composition.accent),
  foreground: new THREE.Color(params.composition.foreground),
  muted: new THREE.Color(params.composition.muted),
};

function readPath(source, dottedPath) {
  return dottedPath.split(".").reduce((value, key) => value?.[key], source);
}

for (const element of document.querySelectorAll("[data-bind]")) {
  const value = readPath(params, element.dataset.bind);
  if (value !== undefined && value !== null) {
    element.textContent = String(value);
  }
}

const detailGlyphs = Array.from(params.nodes.platform.detail);
const backWordGlyphCount = Math.max(1, detailGlyphs.length);
const backWordLeftCount = Math.ceil(detailGlyphs.length / 2);
const backWordRightCount = detailGlyphs.length - backWordLeftCount;
const backWordLeftElement = document.getElementById("back-word-left");
const backWordRightElement = document.getElementById("back-word-right");
backWordLeftElement.textContent = detailGlyphs
  .slice(0, backWordLeftCount)
  .join("");
backWordRightElement.textContent = detailGlyphs
  .slice(backWordLeftCount)
  .join("");
backWordLeftElement.style.width =
  `${Math.max(1, backWordLeftCount) * BACK_WORD_FONT_SIZE_PX}px`;
backWordRightElement.style.width =
  `${Math.max(1, backWordRightCount) * BACK_WORD_FONT_SIZE_PX}px`;

const backCanvas = document.getElementById("webgl-back");
const frontCanvas = document.getElementById("webgl-front");
const cssLayer = document.getElementById("css3d-layer");

function configureRenderer(renderer) {
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.sortObjects = true;
}

const backRenderer = new THREE.WebGLRenderer({
  canvas: backCanvas,
  alpha: true,
  antialias: true,
  premultipliedAlpha: true,
  preserveDrawingBuffer: true,
});
configureRenderer(backRenderer);
backRenderer.shadowMap.enabled = true;
backRenderer.shadowMap.type = THREE.PCFSoftShadowMap;

const frontRenderer = new THREE.WebGLRenderer({
  canvas: frontCanvas,
  alpha: true,
  antialias: true,
  premultipliedAlpha: true,
  preserveDrawingBuffer: true,
});
configureRenderer(frontRenderer);

const cssRenderer = new CSS3DRenderer();
cssRenderer.setSize(width, height);
cssRenderer.domElement.style.position = "absolute";
cssRenderer.domElement.style.inset = "0";
cssRenderer.domElement.style.pointerEvents = "none";
cssRenderer.domElement.style.overflow = "hidden";
cssLayer.append(cssRenderer.domElement);

const backScene = new THREE.Scene();
const cssScene = new THREE.Scene();
const frontScene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
camera.up.set(0, 1, 0);

const hemisphereLight = new THREE.HemisphereLight(
  colors.foreground,
  new THREE.Color(0x111a18),
  1.85,
);
backScene.add(hemisphereLight);

const keyLight = new THREE.DirectionalLight(colors.foreground, 4.2);
keyLight.position.set(-4.8, -4.2, 10.5);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -12;
keyLight.shadow.camera.right = 12;
keyLight.shadow.camera.top = 12;
keyLight.shadow.camera.bottom = -12;
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 30;
keyLight.shadow.bias = -0.0004;
backScene.add(keyLight);

const rimLight = new THREE.PointLight(colors.accent, 16, 24, 1.6);
rimLight.position.set(0, 0, 6);
backScene.add(rimLight);

const CARD_WIDTH = 2.55;
const CARD_HEIGHT = 1.96;
const CARD_DEPTH = 0.24;
const CARD_CORNER_RADIUS = 0.26;
const CARD_BEVEL_SIZE = 0.045;
const CARD_BEVEL_THICKNESS = 0.035;
const CARD_FACE_SCALE = 0.00285;
const RING_RADIUS = 5.2;
const DOME_RADIUS = 5.58;
const DOME_HEIGHT = 2.7;
const PREMISE_RADIUS = 7.4;
const LABEL_OFFSET = 0.29;
const EPSILON = 0.0001;
const BACK_WORD_GLYPH_WIDTH =
  BACK_WORD_FONT_SIZE_PX * BACK_WORD_WORLD_SCALE;
const BACK_WORD_ADVANCE =
  BACK_WORD_FONT_SIZE_PX *
  (BACK_WORD_GLYPH_ADVANCE_EM + BACK_WORD_LETTER_SPACING_EM) *
  BACK_WORD_WORLD_SCALE;

function backWordGlyphCenterOffset(glyphCount, glyphIndex) {
  if (glyphCount <= 0) {
    return 0;
  }
  return (
    (BACK_WORD_FONT_SIZE_PX / 2 +
      glyphIndex *
        BACK_WORD_FONT_SIZE_PX *
        (BACK_WORD_GLYPH_ADVANCE_EM + BACK_WORD_LETTER_SPACING_EM) -
      (glyphCount * BACK_WORD_FONT_SIZE_PX) / 2) *
    BACK_WORD_WORLD_SCALE
  );
}

const BACK_WORD_CARD_LEFT_X = -CARD_WIDTH / 2;
const BACK_WORD_CARD_RIGHT_X = CARD_WIDTH / 2;
const BACK_WORD_LEFT_INNER_GLYPH_CENTER_X =
  BACK_WORD_CARD_LEFT_X + BACK_WORD_OPTICAL_OFFSET_X;
const BACK_WORD_RIGHT_INNER_GLYPH_CENTER_X =
  BACK_WORD_CARD_RIGHT_X + BACK_WORD_OPTICAL_OFFSET_X;
const BACK_WORD_LEFT_LOCAL_OFFSET_X =
  BACK_WORD_LEFT_INNER_GLYPH_CENTER_X -
  backWordGlyphCenterOffset(
    backWordLeftCount,
    Math.max(0, backWordLeftCount - 1),
  );
const BACK_WORD_RIGHT_LOCAL_OFFSET_X =
  BACK_WORD_RIGHT_INNER_GLYPH_CENTER_X -
  backWordGlyphCenterOffset(backWordRightCount, 0);
const BACK_WORD_LEFT_INNER_OCCLUDED_FRACTION =
  (BACK_WORD_LEFT_INNER_GLYPH_CENTER_X +
    BACK_WORD_GLYPH_WIDTH / 2 -
    BACK_WORD_CARD_LEFT_X) /
  BACK_WORD_GLYPH_WIDTH;
const BACK_WORD_RIGHT_INNER_OCCLUDED_FRACTION =
  (BACK_WORD_CARD_RIGHT_X -
    (BACK_WORD_RIGHT_INNER_GLYPH_CENTER_X -
      BACK_WORD_GLYPH_WIDTH / 2)) /
  BACK_WORD_GLYPH_WIDTH;

const v3 = (x, y, z = 0) => new THREE.Vector3(x, y, z);
const e3 = (x = 0, y = 0, z = 0) => new THREE.Euler(x, y, z, "XYZ");

const cardTargets = {
  user: {
    position: v3(-2.82, 1.95, 0.44),
    rotation: e3(-0.035, 0.085, -0.055),
  },
  rider: {
    position: v3(2.82, 1.95, 0.38),
    rotation: e3(-0.04, -0.09, 0.045),
  },
  platform: {
    position: v3(0, -3.8, 0.58),
    rotation: e3(-0.025, 0.065, -0.075),
  },
  restaurant: {
    position: v3(-4.25, 0.25, 0.55),
    rotation: e3(-0.03, 0.1, -0.08),
  },
  aiDelivery: {
    position: v3(0, 0, 1.08),
    rotation: e3(-0.03, -0.04, 0.02),
  },
};

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function easeOutCubic(value) {
  const p = 1 - clamp01(value);
  return 1 - p * p * p;
}

function easeInCubic(value) {
  const p = clamp01(value);
  return p * p * p;
}

function easeInOutCubic(value) {
  const p = clamp01(value);
  return p < 0.5
    ? 4 * p * p * p
    : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

function segment(time, start, end, ease = clamp01) {
  if (end <= start) {
    return time >= end ? 1 : 0;
  }
  return ease((time - start) / (end - start));
}

function fadeWindow(time, inStart, inEnd, outStart, outEnd) {
  const enter = segment(time, inStart, inEnd, easeOutCubic);
  const exit = 1 - segment(time, outStart, outEnd, easeInCubic);
  return Math.min(enter, exit);
}

function mixNumber(from, to, progress) {
  return from + (to - from) * progress;
}

function mixVector(from, to, progress, target = new THREE.Vector3()) {
  return target.copy(from).lerp(to, progress);
}

function mixEuler(from, to, progress, target = new THREE.Euler()) {
  target.set(
    mixNumber(from.x, to.x, progress),
    mixNumber(from.y, to.y, progress),
    mixNumber(from.z, to.z, progress),
    "XYZ",
  );
  return target;
}

function makeCssObject(element, worldScale) {
  element.style.visibility = "visible";
  element.style.opacity = "0";
  element.setAttribute("data-layout-allow-overlap", "true");
  element.setAttribute("data-layout-allow-overflow", "true");
  const object = new CSS3DObject(element);
  object.scale.setScalar(worldScale);
  object.visible = false;
  cssScene.add(object);
  return {
    element,
    object,
    worldScale,
  };
}

function setCssState(item, {
  position,
  rotation = e3(),
  scale = 1,
  opacity = 1,
}) {
  const visible = opacity > 0.003 && scale > 0.003;
  item.object.visible = visible;
  item.element.style.opacity = String(clamp01(opacity));
  item.object.position.copy(position);
  item.object.rotation.copy(rotation);
  item.object.scale.setScalar(item.worldScale * scale);
}

function drawRoundedRect(path, width, height, radius) {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const safeRadius = Math.min(radius, halfWidth, halfHeight);
  path.moveTo(-halfWidth + safeRadius, -halfHeight);
  path.lineTo(halfWidth - safeRadius, -halfHeight);
  path.quadraticCurveTo(
    halfWidth,
    -halfHeight,
    halfWidth,
    -halfHeight + safeRadius,
  );
  path.lineTo(halfWidth, halfHeight - safeRadius);
  path.quadraticCurveTo(
    halfWidth,
    halfHeight,
    halfWidth - safeRadius,
    halfHeight,
  );
  path.lineTo(-halfWidth + safeRadius, halfHeight);
  path.quadraticCurveTo(
    -halfWidth,
    halfHeight,
    -halfWidth,
    halfHeight - safeRadius,
  );
  path.lineTo(-halfWidth, -halfHeight + safeRadius);
  path.quadraticCurveTo(
    -halfWidth,
    -halfHeight,
    -halfWidth + safeRadius,
    -halfHeight,
  );
  path.closePath();
  return path;
}

function createRoundedRectShape(width, height, radius) {
  return drawRoundedRect(new THREE.Shape(), width, height, radius);
}

function createRoundedCardGeometry() {
  const straightDepth = CARD_DEPTH - CARD_BEVEL_THICKNESS * 2;
  const shape = createRoundedRectShape(
    CARD_WIDTH - CARD_BEVEL_SIZE * 2,
    CARD_HEIGHT - CARD_BEVEL_SIZE * 2,
    CARD_CORNER_RADIUS - CARD_BEVEL_SIZE,
  );
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: straightDepth,
    steps: 1,
    curveSegments: 16,
    bevelEnabled: true,
    bevelSegments: 5,
    bevelSize: CARD_BEVEL_SIZE,
    bevelThickness: CARD_BEVEL_THICKNESS,
  });
  geometry.center();
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

const CARD_BODY_GEOMETRY = createRoundedCardGeometry();
const CARD_FRONT_GEOMETRY = new THREE.ShapeGeometry(
  createRoundedRectShape(
    CARD_WIDTH - 0.13,
    CARD_HEIGHT - 0.13,
    CARD_CORNER_RADIUS - 0.055,
  ),
  16,
);

const backWordLeft = makeCssObject(
  backWordLeftElement,
  BACK_WORD_WORLD_SCALE,
);
const backWordRight = makeCssObject(
  backWordRightElement,
  BACK_WORD_WORLD_SCALE,
);
const premiseTitle = makeCssObject(
  document.getElementById("premise-title"),
  0.0057,
);
const premiseItems = [1, 2, 3].map((index) =>
  makeCssObject(document.getElementById(`premise-${index}`), 0.0038),
);
const technologyItems = [1, 2, 3].map((index) =>
  makeCssObject(
    document.getElementById(`technology-${index}`),
    TECHNOLOGY_LABEL_WORLD_SCALE,
  ),
);
const finalTransformation = makeCssObject(
  document.getElementById("final-transformation"),
  0.0038,
);

function createCardModel(key, elementId) {
  const bodyMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xffffff),
    emissive: new THREE.Color(0x202020),
    emissiveIntensity: 0.28,
    roughness: 0.18,
    metalness: 0.18,
    clearcoat: 0.88,
    clearcoatRoughness: 0.12,
    transparent: true,
    opacity: 1,
  });
  const sideMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xf8f9f8),
    emissive: new THREE.Color(0x141414),
    emissiveIntensity: 0.22,
    roughness: 0.22,
    metalness: 0.32,
    clearcoat: 0.72,
    clearcoatRoughness: 0.15,
    transparent: true,
    opacity: 1,
  });
  const frontMaterial = new THREE.MeshPhysicalMaterial({
    color: colors.surface,
    roughness: 0.44,
    metalness: 0.1,
    clearcoat: 0.3,
    clearcoatRoughness: 0.24,
    transparent: true,
    opacity: 1,
  });
  const body = new THREE.Mesh(
    CARD_BODY_GEOMETRY,
    [bodyMaterial, sideMaterial],
  );
  body.castShadow = true;
  body.receiveShadow = true;

  const front = new THREE.Mesh(
    CARD_FRONT_GEOMETRY,
    frontMaterial,
  );
  front.position.z = CARD_DEPTH / 2 + 0.002;
  front.castShadow = true;

  const bodyGroup = new THREE.Group();
  bodyGroup.add(body, front);
  backScene.add(bodyGroup);

  const face = makeCssObject(
    document.getElementById(elementId),
    CARD_FACE_SCALE,
  );

  return {
    key,
    bodyGroup,
    bodyMaterial,
    sideMaterial,
    frontMaterial,
    face,
    target: cardTargets[key],
  };
}

const cards = {
  user: createCardModel("user", "card-user"),
  rider: createCardModel("rider", "card-rider"),
  platform: createCardModel("platform", "card-platform"),
  restaurant: createCardModel("restaurant", "card-restaurant"),
  aiDelivery: createCardModel("aiDelivery", "card-ai-delivery"),
};

function setCardState(
  card,
  {
    position,
    rotation,
    scale = 1,
    depthScale = 1,
    opacity = 1,
  },
) {
  const visible = opacity > 0.003 && scale > 0.003;
  card.bodyGroup.visible = visible;
  card.bodyGroup.position.copy(position);
  card.bodyGroup.rotation.copy(rotation);
  card.bodyGroup.scale.set(scale, scale, scale * Math.max(0.03, depthScale));
  card.bodyMaterial.opacity = clamp01(opacity);
  card.sideMaterial.opacity = clamp01(opacity);
  card.frontMaterial.opacity = clamp01(opacity);

  const normal = v3(0, 0, 1)
    .applyEuler(rotation)
    .multiplyScalar(
      (CARD_DEPTH / 2) * scale * Math.max(0.03, depthScale) + 0.006,
    );
  setCssState(card.face, {
    position: position.clone().add(normal),
    rotation,
    scale,
    opacity,
  });
}

function createArrow(id, start, end, labelId) {
  const direction = end.clone().sub(start);
  const length = direction.length();
  const unitDirection = direction.clone().normalize();
  const bodyMaterial = new THREE.MeshBasicMaterial({
    color: colors.foreground,
    transparent: true,
    opacity: 1,
  });
  const coneMaterial = bodyMaterial.clone();

  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.018, 1, 12),
    bodyMaterial,
  );
  shaft.geometry.translate(0, 0.5, 0);

  const head = new THREE.Mesh(
    new THREE.ConeGeometry(0.11, 0.28, 18),
    coneMaterial,
  );
  head.position.y = 1;

  const group = new THREE.Group();
  group.name = id;
  group.position.copy(start);
  group.quaternion.setFromUnitVectors(v3(0, 1, 0), unitDirection);
  group.add(shaft, head);
  shaft.scale.y = 0.001;
  head.position.y = 0.001;
  backScene.add(group);

  const planarDirection = v3(unitDirection.x, unitDirection.y, 0).normalize();
  const normal = v3(-planarDirection.y, planarDirection.x, 0);
  if (normal.y < 0) {
    normal.negate();
  }
  const labelPosition = start
    .clone()
    .add(unitDirection.clone().multiplyScalar(length * 0.5))
    .add(normal.multiplyScalar(LABEL_OFFSET))
    .add(v3(0, 0, 0.24));
  let labelAngle = Math.atan2(unitDirection.y, unitDirection.x);
  if (labelAngle > Math.PI / 2) {
    labelAngle -= Math.PI;
  }
  if (labelAngle < -Math.PI / 2) {
    labelAngle += Math.PI;
  }

  return {
    group,
    shaft,
    head,
    bodyMaterial,
    coneMaterial,
    length,
    label: makeCssObject(document.getElementById(labelId), 0.00345),
    labelPosition,
    labelRotation: e3(0, 0, labelAngle),
  };
}

function setArrowState(arrow, progress, opacity = 1) {
  const visible = opacity > 0.003 && progress > 0.003;
  arrow.group.visible = visible;
  const renderedLength = arrow.length * Math.max(progress, 0.001);
  arrow.shaft.scale.y = renderedLength;
  arrow.head.position.y = renderedLength;
  arrow.bodyMaterial.opacity = clamp01(opacity);
  arrow.coneMaterial.opacity = clamp01(opacity);
  setCssState(arrow.label, {
    position: arrow.labelPosition,
    rotation: arrow.labelRotation,
    scale: 1,
    opacity: visible ? opacity * segment(progress, 0.45, 0.82) : 0,
  });
}

const arrows = {
  delivery: createArrow(
    "arrow-delivery",
    v3(1.48, 1.95, 0.13),
    v3(-1.48, 1.95, 0.13),
    "label-delivery",
  ),
  fee: createArrow(
    "arrow-fee",
    v3(-2.04, 0.99, 0.12),
    v3(-0.58, -2.68, 0.12),
    "label-fee",
  ),
  income: createArrow(
    "arrow-income",
    v3(0.58, -2.68, 0.12),
    v3(2.04, 0.99, 0.12),
    "label-income",
  ),
};

const finalArrow = createArrow(
  "arrow-final",
  v3(-0.82, 0.35, 0.42),
  v3(0.82, 0.35, 0.42),
  "final-relation-label",
);
const finalRelationLabel = finalArrow.label;
finalArrow.labelPosition.set(0, 0.72, 0.62);
finalArrow.labelRotation.set(0, 0, 0);

function createHatchGeometry(radius, spacing, angleRadians) {
  const direction = v3(Math.cos(angleRadians), Math.sin(angleRadians), 0);
  const normal = v3(-direction.y, direction.x, 0);
  const vertices = [];
  for (let offset = -radius; offset <= radius; offset += spacing) {
    const halfLength = Math.sqrt(
      Math.max(0, radius * radius - offset * offset),
    );
    const center = normal.clone().multiplyScalar(offset);
    const from = center
      .clone()
      .add(direction.clone().multiplyScalar(-halfLength));
    const to = center
      .clone()
      .add(direction.clone().multiplyScalar(halfLength));
    vertices.push(from.x, from.y, -0.12, to.x, to.y, -0.12);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  return geometry;
}

const enclosureBackGroup = new THREE.Group();
backScene.add(enclosureBackGroup);

const floorMaterial = new THREE.MeshStandardMaterial({
  color: new THREE.Color(0x303637),
  roughness: 0.86,
  metalness: 0,
  transparent: true,
  opacity: 0,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const floorDisk = new THREE.Mesh(
  new THREE.CircleGeometry(RING_RADIUS - 0.08, 128),
  floorMaterial,
);
floorDisk.position.z = -0.145;
floorDisk.receiveShadow = true;
enclosureBackGroup.add(floorDisk);

const hatchMaterial = new THREE.LineBasicMaterial({
  color: colors.muted,
  transparent: true,
  opacity: 0,
});
const hatchLines = new THREE.LineSegments(
  createHatchGeometry(RING_RADIUS - 0.16, 0.18, THREE.MathUtils.degToRad(17)),
  hatchMaterial,
);
enclosureBackGroup.add(hatchLines);

const ringMaterial = new THREE.MeshStandardMaterial({
  color: colors.accent,
  emissive: colors.accent,
  emissiveIntensity: 3.1,
  roughness: 0.18,
  metalness: 0.18,
  transparent: true,
  opacity: 0,
});
const ringGeometry = new THREE.TorusGeometry(RING_RADIUS, 0.055, 16, 160);
const ring = new THREE.Mesh(ringGeometry, ringMaterial);
ring.rotation.z = THREE.MathUtils.degToRad(33);
enclosureBackGroup.add(ring);

const ringHaloMaterial = new THREE.MeshBasicMaterial({
  color: colors.accent,
  transparent: true,
  opacity: 0,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const ringHalo = new THREE.Mesh(
  new THREE.TorusGeometry(RING_RADIUS, 0.16, 12, 160),
  ringHaloMaterial,
);
ringHalo.rotation.z = ring.rotation.z;
enclosureBackGroup.add(ringHalo);

function createDomeGeometry(radius, heightValue, radialSegments, heightSegments) {
  const positions = [];
  const indices = [];
  for (let row = 0; row <= heightSegments; row += 1) {
    const phi = (row / heightSegments) * (Math.PI / 2);
    const ringRadius = radius * Math.sin(phi);
    const z = -0.13 + heightValue * Math.cos(phi);
    for (let column = 0; column <= radialSegments; column += 1) {
      const theta = (column / radialSegments) * Math.PI * 2;
      positions.push(
        ringRadius * Math.cos(theta),
        ringRadius * Math.sin(theta),
        z,
      );
    }
  }
  const stride = radialSegments + 1;
  for (let row = 0; row < heightSegments; row += 1) {
    for (let column = 0; column < radialSegments; column += 1) {
      const a = row * stride + column;
      const b = a + stride;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const domeUniforms = {
  uOpacity: { value: 0 },
  uAccent: { value: colors.accent.clone() },
};
const domeMaterial = new THREE.ShaderMaterial({
  uniforms: domeUniforms,
  vertexShader: `
    varying vec3 vNormalView;
    varying vec3 vViewDirection;
    void main() {
      vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
      vNormalView = normalize(normalMatrix * normal);
      vViewDirection = normalize(-viewPosition.xyz);
      gl_Position = projectionMatrix * viewPosition;
    }
  `,
  fragmentShader: `
    uniform float uOpacity;
    uniform vec3 uAccent;
    varying vec3 vNormalView;
    varying vec3 vViewDirection;
    void main() {
      float fresnel = pow(1.0 - abs(dot(normalize(vNormalView), normalize(vViewDirection))), 2.25);
      vec3 whiteGlass = vec3(0.93, 0.98, 0.98);
      vec3 color = mix(whiteGlass, uAccent, fresnel * 0.34);
      float alpha = uOpacity * (0.13 + fresnel * 0.87);
      gl_FragColor = vec4(color, alpha);
    }
  `,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  blending: THREE.NormalBlending,
});
const dome = new THREE.Mesh(
  createDomeGeometry(DOME_RADIUS, DOME_HEIGHT, 128, 36),
  domeMaterial,
);
frontScene.add(dome);

const glassWashMaterial = new THREE.MeshBasicMaterial({
  color: colors.foreground,
  transparent: true,
  opacity: 0,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const glassWash = new THREE.Mesh(
  new THREE.CircleGeometry(DOME_RADIUS, 128),
  glassWashMaterial,
);
glassWash.position.z = -0.13;
frontScene.add(glassWash);

const frontRingMaterial = new THREE.MeshBasicMaterial({
  color: colors.accent,
  transparent: true,
  opacity: 0,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const frontRingGlow = new THREE.Mesh(
  new THREE.TorusGeometry(RING_RADIUS, 0.24, 16, 160),
  frontRingMaterial,
);
frontRingGlow.rotation.z = ring.rotation.z;
frontScene.add(frontRingGlow);

const premiseAnglesDeg = [150, -90, 30];
const premisePositions = premiseAnglesDeg.map((degrees) => {
  const radians = THREE.MathUtils.degToRad(degrees);
  return v3(
    PREMISE_RADIUS * Math.cos(radians),
    PREMISE_RADIUS * Math.sin(radians),
    0.18,
  );
});
const premiseRotations = [
  e3(0, 0, -0.07),
  e3(0, 0, 0.035),
  e3(0, 0, -0.055),
];

const technologyPositions = [
  v3(-3.1, -0.38, 0.92),
  v3(3.1, -0.38, 0.92),
  v3(0, -2.24, 0.94),
];
const technologyRotations = [
  e3(0, 0, -0.06),
  e3(0, 0, 0.05),
  e3(0, 0, -0.02),
];

function makePose(position, target) {
  return {
    position: position.clone(),
    target: target.clone(),
  };
}

const cameraPoses = {
  userFocus: makePose(v3(-2.45, -0.8, 6.7), v3(-2.35, 1.5, 0.2)),
  frontOverview: makePose(v3(0, -3.6, 18.5), v3(0, 0, 0.24)),
  tiltedOverview: makePose(v3(0, -12.5, 14.3), v3(0, 0, 0.24)),
  premiseOne: makePose(v3(-4.05, -4.25, 8.65), v3(-4.05, 2.35, 0.18)),
  premiseTwo: makePose(v3(0, -11.2, 8.7), v3(0, -4.65, 0.18)),
  premiseThree: makePose(v3(4.05, -4.25, 8.65), v3(4.05, 2.35, 0.18)),
  aiFocus: makePose(v3(0, -7.15, 8.9), v3(0, -0.1, 0.72)),
  final: makePose(v3(0, -3.65, 10.2), v3(0, 0.05, 0.36)),
};

function interpolatePose(from, to, progress) {
  return {
    position: mixVector(from.position, to.position, progress),
    target: mixVector(from.target, to.target, progress),
  };
}

function cameraPoseAt(time) {
  if (time < 2.7) {
    return interpolatePose(
      cameraPoses.userFocus,
      cameraPoses.frontOverview,
      segment(time, 0.7, 2.7, easeInOutCubic),
    );
  }
  if (time < 7.35) {
    return cameraPoses.frontOverview;
  }
  if (time < 8.7) {
    return interpolatePose(
      cameraPoses.frontOverview,
      cameraPoses.tiltedOverview,
      segment(time, 7.35, 8.7, easeInOutCubic),
    );
  }
  if (time < 10.9) {
    return cameraPoses.tiltedOverview;
  }
  if (time < 11.8) {
    return interpolatePose(
      cameraPoses.tiltedOverview,
      cameraPoses.premiseOne,
      segment(time, 10.9, 11.8, easeInOutCubic),
    );
  }
  if (time < 14.75) {
    return cameraPoses.premiseOne;
  }
  if (time < 15.7) {
    return interpolatePose(
      cameraPoses.premiseOne,
      cameraPoses.premiseTwo,
      segment(time, 14.75, 15.7, easeInOutCubic),
    );
  }
  if (time < 19.0) {
    return cameraPoses.premiseTwo;
  }
  if (time < 20.0) {
    return interpolatePose(
      cameraPoses.premiseTwo,
      cameraPoses.premiseThree,
      segment(time, 19.0, 20.0, easeInOutCubic),
    );
  }
  if (time < 23.45) {
    return cameraPoses.premiseThree;
  }
  if (time < 24.65) {
    return interpolatePose(
      cameraPoses.premiseThree,
      cameraPoses.tiltedOverview,
      segment(time, 23.45, 24.65, easeInOutCubic),
    );
  }
  if (time < 31.6) {
    return cameraPoses.tiltedOverview;
  }
  if (time < 33.5) {
    return interpolatePose(
      cameraPoses.tiltedOverview,
      cameraPoses.aiFocus,
      segment(time, 31.6, 33.5, easeInOutCubic),
    );
  }
  if (time < 34.4) {
    return interpolatePose(
      cameraPoses.aiFocus,
      cameraPoses.final,
      segment(time, 33.5, 34.4, easeInOutCubic),
    );
  }
  return cameraPoses.final;
}

function coreCardState(time, key, entryStart, entryEnd) {
  const card = cards[key];
  const entry = segment(time, entryStart, entryEnd, easeOutCubic);
  const target = card.target;
  const direction = key === "user" ? -1 : key === "rider" ? 1 : 0;
  const entryPosition = target.position
    .clone()
    .add(v3(direction * 0.8, key === "platform" ? -1.35 : 0.45, -1.7));
  const entryRotation = e3(
    target.rotation.x + 0.62,
    target.rotation.y + direction * 0.68,
    target.rotation.z + direction * 0.2,
  );
  const position = mixVector(entryPosition, target.position, entry);
  const rotation = mixEuler(entryRotation, target.rotation, entry);

  const topDepthReveal = segment(time, 1.45, 2.6, easeInOutCubic);
  const platformDepthReveal = segment(
    time,
    params.timings.platformIn + 0.12,
    params.timings.platformIn + 0.95,
    easeInOutCubic,
  );
  const depthScale =
    key === "platform" ? platformDepthReveal : topDepthReveal;
  const settle = 1 + Math.sin(time * 0.72 + direction) * 0.007;

  return {
    position,
    rotation,
    scale: mixNumber(0.72, settle, entry),
    depthScale,
    opacity: entry,
  };
}

function renderAt(rawTime) {
  const time = Math.max(0, Math.min(duration, Number(rawTime) || 0));
  const timing = params.timings;
  const finalProgress = segment(
    time,
    timing.finalRelationIn,
    timing.finalRelationIn + 0.9,
    easeInOutCubic,
  );
  const breakProgress = segment(
    time,
    timing.oldModelBreak,
    timing.finalRelationIn,
    easeInCubic,
  );

  const cardStates = {
    user: coreCardState(time, "user", timing.userIn, timing.userIn + 0.72),
    rider: coreCardState(time, "rider", timing.riderIn, timing.riderIn + 0.72),
    platform: coreCardState(
      time,
      "platform",
      timing.platformIn,
      timing.platformIn + 0.82,
    ),
  };

  if (time >= timing.oldModelBreak) {
    const scatterTargets = {
      user: v3(-6.4, 4.8, -1.7),
      rider: v3(-3.4, -0.1, 0.1),
      platform: v3(4.6, -4.1, -1.2),
    };
    for (const key of ["user", "rider", "platform"]) {
      const state = cardStates[key];
      state.position = mixVector(
        state.position,
        scatterTargets[key],
        breakProgress,
      );
      state.rotation = mixEuler(
        state.rotation,
        e3(
          state.rotation.x + 0.7,
          state.rotation.y + (key === "rider" ? -0.9 : 0.95),
          state.rotation.z + (key === "platform" ? 0.8 : -0.7),
        ),
        breakProgress,
      );
      state.scale = mixNumber(state.scale, key === "rider" ? 0.62 : 0.35, breakProgress);
      state.opacity = mixNumber(state.opacity, key === "rider" ? 1 : 0.08, breakProgress);
    }
  }

  if (finalProgress > 0) {
    const riderFinal = {
      position: v3(-2.4, 0.35, 0.68),
      rotation: e3(-0.04, 0.12, -0.035),
      scale: 1.03,
      depthScale: 1,
      opacity: 1,
    };
    const riderState = cardStates.rider;
    riderState.position = mixVector(
      riderState.position,
      riderFinal.position,
      finalProgress,
    );
    riderState.rotation = mixEuler(
      riderState.rotation,
      riderFinal.rotation,
      finalProgress,
    );
    riderState.scale = mixNumber(
      riderState.scale,
      riderFinal.scale,
      finalProgress,
    );
    riderState.opacity = mixNumber(
      riderState.opacity,
      riderFinal.opacity,
      finalProgress,
    );
  }

  for (const key of ["user", "rider", "platform"]) {
    setCardState(cards[key], cardStates[key]);
  }

  const restaurantOpacity = fadeWindow(time, 11.7, 12.25, 14.25, 14.75);
  setCardState(cards.restaurant, {
    position: cardTargets.restaurant.position,
    rotation: cardTargets.restaurant.rotation,
    scale: 0.44,
    depthScale: 1,
    opacity: restaurantOpacity,
  });

  const aiEntry = segment(time, timing.aiIn, timing.aiIn + 1.35, easeOutCubic);
  const aiEntryPosition = v3(0, -4.4, 4.5);
  const aiEntryRotation = e3(0.65, 0.9, -0.28);
  let aiState = {
    position: mixVector(
      aiEntryPosition,
      cardTargets.aiDelivery.position,
      aiEntry,
    ),
    rotation: mixEuler(
      aiEntryRotation,
      cardTargets.aiDelivery.rotation,
      aiEntry,
    ),
    scale: mixNumber(0.14, 0.9, aiEntry),
    depthScale: segment(time, timing.aiIn + 0.25, timing.aiIn + 1.1, easeOutCubic),
    opacity: aiEntry,
  };
  if (finalProgress > 0) {
    const aiFinal = {
      position: v3(2.4, 0.35, 0.72),
      rotation: e3(-0.045, -0.12, 0.035),
      scale: 1.03,
    };
    aiState = {
      ...aiState,
      position: mixVector(aiState.position, aiFinal.position, finalProgress),
      rotation: mixEuler(aiState.rotation, aiFinal.rotation, finalProgress),
      scale: mixNumber(aiState.scale, aiFinal.scale, finalProgress),
      opacity: Math.max(aiState.opacity, finalProgress),
    };
  }
  setCardState(cards.aiDelivery, aiState);

  const relationFade =
    1 -
    segment(
      time,
      timing.oldModelBreak - 0.35,
      timing.oldModelBreak + 0.25,
      easeInCubic,
    );
  setArrowState(
    arrows.delivery,
    segment(time, timing.deliveryIn, timing.deliveryIn + 0.65, easeOutCubic),
    relationFade,
  );
  setArrowState(
    arrows.fee,
    segment(time, timing.feeIn, timing.feeIn + 0.72, easeOutCubic),
    relationFade,
  );
  setArrowState(
    arrows.income,
    segment(time, timing.incomeIn, timing.incomeIn + 0.72, easeOutCubic),
    relationFade,
  );

  const backWordOpacity = fadeWindow(
    time,
    timing.detailIn,
    timing.detailIn + 0.38,
    timing.enclosureStart + 0.05,
    timing.enclosureStart + 0.58,
  );
  const backWordScale = mixNumber(
    0.76,
    1,
    segment(time, timing.detailIn, timing.detailIn + 0.55, easeOutCubic),
  );
  [
    [backWordLeft, BACK_WORD_LEFT_LOCAL_OFFSET_X],
    [backWordRight, BACK_WORD_RIGHT_LOCAL_OFFSET_X],
  ].forEach(([item, localOffsetX]) => {
    const backWordOffset = v3(localOffsetX, 0, 0).applyEuler(
      cardStates.platform.rotation,
    );
    const backWordPosition = cardStates.platform.position
      .clone()
      .add(backWordOffset);
    backWordPosition.z = 0.16;
    setCssState(item, {
      position: backWordPosition,
      rotation: cardStates.platform.rotation,
      scale: backWordScale,
      opacity: backWordOpacity * 0.55,
    });
  });

  const ringProgress = segment(
    time,
    timing.enclosureStart,
    timing.enclosureStart + 0.9,
    easeInOutCubic,
  );
  const enclosureHold =
    1 -
    segment(
      time,
      timing.oldModelBreak - 0.5,
      timing.oldModelBreak + 0.4,
      easeInCubic,
    );
  const ringOpacity = ringProgress * enclosureHold;
  const ringDrawCount = Math.max(
    0,
    Math.floor(ringGeometry.index.count * ringProgress),
  );
  ringGeometry.setDrawRange(0, ringDrawCount);
  ringMaterial.opacity = ringOpacity;
  ringHaloMaterial.opacity =
    segment(ringProgress, 0.72, 1, easeOutCubic) *
    enclosureHold *
    (0.18 + 0.04 * Math.sin(time * 2.2));
  floorMaterial.opacity =
    segment(time, timing.enclosureStart + 0.12, timing.enclosureEnd - 0.75, easeOutCubic) *
    0.38 *
    enclosureHold;
  hatchMaterial.opacity =
    segment(time, timing.enclosureStart + 0.22, timing.enclosureEnd - 0.55, easeOutCubic) *
    0.24 *
    enclosureHold;

  const domeProgress = segment(
    time,
    timing.enclosureStart + 0.9,
    timing.enclosureEnd,
    easeInOutCubic,
  );
  const glowPeak = Math.exp(-Math.pow((time - 8.05) / 0.38, 2));
  dome.scale.set(1, 1, mixNumber(0.16, 1, domeProgress));
  domeUniforms.uOpacity.value =
    domeProgress * enclosureHold * (0.18 + glowPeak * 0.2);
  glassWashMaterial.opacity =
    domeProgress * enclosureHold * (0.045 + glowPeak * 0.08);
  frontRingMaterial.opacity =
    segment(ringProgress, 0.72, 1, easeOutCubic) *
    enclosureHold *
    (0.14 + domeProgress * 0.11 + glowPeak * 0.14);
  rimLight.intensity = ringOpacity * (10 + glowPeak * 20);

  const premiseTitleOpacity = fadeWindow(
    time,
    timing.premiseTitleIn,
    timing.premiseTitleIn + 0.42,
    timing.premiseTitleOut - 0.35,
    timing.premiseTitleOut,
  );
  setCssState(premiseTitle, {
    position: v3(0, 0.1, 1.44),
    rotation: e3(-0.02, 0, -0.02),
    scale: mixNumber(
      0.78,
      1,
      segment(time, timing.premiseTitleIn, timing.premiseTitleIn + 0.55, easeOutCubic),
    ),
    opacity: premiseTitleOpacity,
  });

  const premiseWindows = [
    [timing.premiseOneIn, timing.premiseOneIn + 0.58, 14.3, 14.75],
    [timing.premiseTwoIn, timing.premiseTwoIn + 0.58, 18.55, 19.0],
    [timing.premiseThreeIn, timing.premiseThreeIn + 0.58, 23.45, 24.15],
  ];
  premiseItems.forEach((item, index) => {
    const [inStart, inEnd, outStart, outEnd] = premiseWindows[index];
    const opacity = fadeWindow(time, inStart, inEnd, outStart, outEnd);
    setCssState(item, {
      position: premisePositions[index],
      rotation: premiseRotations[index],
      scale: mixNumber(0.72, 1, segment(time, inStart, inEnd, easeOutCubic)),
      opacity,
    });
  });

  const technologyWindows = [
    [timing.technologyOneIn, timing.technologyOneIn + 0.35, timing.technologyTwoIn + 0.15],
    [timing.technologyTwoIn, timing.technologyTwoIn + 0.35, timing.technologyThreeIn + 0.15],
    [timing.technologyThreeIn, timing.technologyThreeIn + 0.35, timing.premisesReplace],
  ];
  technologyItems.forEach((item, index) => {
    const changed = time >= timing.premisesReplace;
    item.element.textContent = changed
      ? params.premises[index].replacement
      : params.disruption.technologies[index];
    const [inStart, inEnd, individualOut] = technologyWindows[index];
    const individualOpacity = fadeWindow(
      time,
      inStart,
      inEnd,
      individualOut - 0.2,
      individualOut,
    );
    setCssState(item, {
      position: technologyPositions[index],
      rotation: technologyRotations[index],
      scale: changed ? 0.9 : TECHNOLOGY_LABEL_VISIBLE_SCALE,
      opacity: changed ? 0 : individualOpacity,
    });
  });

  setArrowState(finalArrow, finalProgress, finalProgress);
  setCssState(finalTransformation, {
    position: v3(0, -2.18, 0.56),
    rotation: e3(0, 0, 0),
    scale: mixNumber(0.86, 1, segment(time, timing.finalTextIn, timing.finalTextIn + 0.62, easeOutCubic)),
    opacity: segment(time, timing.finalTextIn, timing.finalTextIn + 0.42, easeOutCubic),
  });

  const pose = cameraPoseAt(time);
  camera.position.copy(pose.position);
  camera.lookAt(pose.target);

  backRenderer.render(backScene, camera);
  cssRenderer.render(cssScene, camera);
  frontRenderer.render(frontScene, camera);
}

function angularIntervals(values) {
  const normalized = values
    .map((value) => ((value % 360) + 360) % 360)
    .sort((a, b) => a - b);
  return normalized.map((value, index) => {
    const next = normalized[(index + 1) % normalized.length];
    return (next - value + 360) % 360;
  });
}

const coreCardCornerRadii = Object.fromEntries(
  ["user", "rider", "platform"].map((key) => {
    const point = cardTargets[key].position;
    return [
      key,
      Math.hypot(
        Math.abs(point.x) + CARD_WIDTH / 2,
        Math.abs(point.y) + CARD_HEIGHT / 2,
      ),
    ];
  }),
);
const coreCardRingMargins = Object.fromEntries(
  Object.entries(coreCardCornerRadii).map(([key, radius]) => [
    key,
    RING_RADIUS - radius,
  ]),
);
const maxCoreCornerRadius = Math.max(...Object.values(coreCardCornerRadii));
const premiseIntervals = angularIntervals(premiseAnglesDeg);
const proof = {
  runtime: "three-0.181.2+CSS3DRenderer",
  cardDepth:
    CARD_BODY_GEOMETRY.boundingBox.max.z -
    CARD_BODY_GEOMETRY.boundingBox.min.z,
  cardCornerRadius: CARD_CORNER_RADIUS,
  cardBevelSegments: 5,
  maxCoreCornerRadius,
  ringRadius: RING_RADIUS,
  ringSafetyMargin: RING_RADIUS - maxCoreCornerRadius,
  coreCardRingMargins,
  domeRadius: DOME_RADIUS,
  premiseRadius: PREMISE_RADIUS,
  premiseAngularIntervals: premiseIntervals,
  relationLabelNormalOffset: LABEL_OFFSET,
  backWordZ: 0.16,
  backWordAdvance: BACK_WORD_ADVANCE,
  backWordGlyphCount,
  backWordLeftCount,
  backWordRightCount,
  backWordSplitIsBalanced:
    backWordLeftCount === backWordRightCount ||
    backWordLeftCount === backWordRightCount + 1,
  backWordOpticalOffsetX: BACK_WORD_OPTICAL_OFFSET_X,
  backWordLeftInnerOccludedFraction:
    BACK_WORD_LEFT_INNER_OCCLUDED_FRACTION,
  backWordRightInnerOccludedFraction:
    BACK_WORD_RIGHT_INNER_OCCLUDED_FRACTION,
  technologyLabelWorldWidth:
    TECHNOLOGY_LABEL_BOX_WIDTH_PX *
    TECHNOLOGY_LABEL_WORLD_SCALE *
    TECHNOLOGY_LABEL_VISIBLE_SCALE,
  technologyLabelWorldHeight:
    TECHNOLOGY_LABEL_BOX_HEIGHT_PX *
    TECHNOLOGY_LABEL_WORLD_SCALE *
    TECHNOLOGY_LABEL_VISIBLE_SCALE,
  platformFaceZ:
    cardTargets.platform.position.z + CARD_DEPTH / 2 + 0.006,
};

const proofFailures = [];
if (!(proof.cardDepth > 0.18)) {
  proofFailures.push("Card thickness is not a visible 3D depth.");
}
if (Math.abs(proof.cardDepth - CARD_DEPTH) > EPSILON) {
  proofFailures.push("Rounded card geometry changed the locked card thickness.");
}
if (!(proof.cardCornerRadius >= 0.24 && proof.cardBevelSegments >= 4)) {
  proofFailures.push("Card corners are not visibly rounded with a smooth bevel.");
}
if (
  !Object.values(proof.coreCardRingMargins).every(
    (margin) => margin > 0.12 && margin < 0.34,
  )
) {
  proofFailures.push(
    "Every core card must sit tightly inside the ring without crossing it.",
  );
}
if (!(proof.ringSafetyMargin > 0.12)) {
  proofFailures.push("The ring does not enclose all three core cards.");
}
if (!(proof.domeRadius > proof.ringRadius)) {
  proofFailures.push("The glass dome does not wrap outside the cyan ring.");
}
if (!(proof.premiseRadius > proof.ringRadius + CARD_WIDTH / 2)) {
  proofFailures.push("Premise words are not outside the ring.");
}
if (!premiseIntervals.every((value) => Math.abs(value - 120) < EPSILON)) {
  proofFailures.push("Premise nodes are not spaced at 120-degree intervals.");
}
if (!(proof.relationLabelNormalOffset > 0.22)) {
  proofFailures.push("Relation labels do not clear their underline arrows.");
}
if (!(proof.backWordZ < proof.platformFaceZ)) {
  proofFailures.push("The short explanation is not behind the noun card.");
}
if (!proof.backWordSplitIsBalanced) {
  proofFailures.push(
    "The explanation glyphs are not balanced around the noun card.",
  );
}
if (!(proof.backWordLeftCount >= proof.backWordRightCount)) {
  proofFailures.push(
    "Odd-length explanation text must place the extra glyph on the left.",
  );
}
if (
  !(
    proof.backWordLeftInnerOccludedFraction >= 0.54 &&
    proof.backWordLeftInnerOccludedFraction <= 0.6 &&
    proof.backWordRightInnerOccludedFraction >= 0.4 &&
    proof.backWordRightInnerOccludedFraction <= 0.46 &&
    Math.abs(
      proof.backWordLeftInnerOccludedFraction +
        proof.backWordRightInnerOccludedFraction -
        1,
    ) <= EPSILON
  )
) {
  proofFailures.push(
    "The two inner explanation glyphs are not optically corrected for balanced half occlusion.",
  );
}
if (
  !(
    proof.technologyLabelWorldWidth >= 2.8 &&
    proof.technologyLabelWorldHeight >= 0.8
  )
) {
  proofFailures.push(
    "The sequential technology labels are too small to read in the overview.",
  );
}
if (proofFailures.length > 0) {
  throw new Error(`[3d-scene-proof]\n${proofFailures.join("\n")}`);
}

window.__nounDeepDive3DProof = proof;
const proofElement = document.getElementById("scene-proof");
proofElement.dataset.cardDepth = String(proof.cardDepth);
proofElement.dataset.cardCornerRadius = String(proof.cardCornerRadius);
proofElement.dataset.ringSafetyMargin = String(proof.ringSafetyMargin);
proofElement.dataset.coreCardRingMargins = Object.values(
  proof.coreCardRingMargins,
).join(",");
proofElement.dataset.domeRadius = String(proof.domeRadius);
proofElement.dataset.premiseIntervals =
  proof.premiseAngularIntervals.join(",");

const timeDriver = { value: 0 };
const timeline = window.__timelines.main;
timeline.fromTo(
  timeDriver,
  { value: 0 },
  {
    value: duration,
    duration,
    ease: "none",
    immediateRender: false,
    onUpdate: () => renderAt(timeDriver.value),
  },
  0,
);

window.addEventListener("hf-seek", (event) => {
  renderAt(event.detail.time);
});

window.__renderNounDeepDive3DAt = renderAt;
renderAt(0);
