import * as T from "./assets/vendor/three/three.module.min.js";
import { shapes } from "./shapes.mjs";
import { companionPosition, dropPose, pairPositions, viewportProfile } from "./layout.mjs";
import { centeredCells, columnProgress, paperFront, paperWave, ringProgress } from "./motion.mjs";

const plan = window.VOXEL_PLAN;
const canvas = document.querySelector(".world");
const label = document.querySelector(".label");
const transition = document.querySelector(".transition");
const renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false });
const viewport = viewportProfile(plan.width, plan.height);
const resolution = Math.min(1, 1280 / Math.max(plan.width, plan.height));
const width = Math.round(plan.width * resolution);
const height = Math.round(plan.height * resolution);
renderer.setSize(width, height, false);
renderer.setPixelRatio(1);
renderer.outputColorSpace = T.SRGBColorSpace;
renderer.toneMapping = T.NoToneMapping;

const palette = {
  ion: { accent: "#27ffbb", energy: "#ffad62", dark: "#258775", cool: "#abc7c9" },
  amber: { accent: "#ffd46e", energy: "#ff834e", dark: "#9e612e", cool: "#c4bca7" },
  glacier: { accent: "#57d9ff", energy: "#ffbb7a", dark: "#3b7da0", cool: "#abc7d6" },
}[plan.palette];
const background = "#101012";
const white = "#fff9ec";
const scene = new T.Scene();
scene.background = new T.Color(background);
scene.fog = new T.FogExp2(background, 0.019);
const camera = new T.PerspectiveCamera(43, viewport.aspect, .13, Math.max(130, 130 * viewport.distanceScale));
const pivot = new T.Object3D();
const cube = new T.BoxGeometry(1, 1, 1);
const plane = new T.PlaneGeometry(1, 1);
const circle = new T.RingGeometry(0.984, 1, 144);
const cubeEdges = new T.EdgesGeometry(cube);
const ownGeometry = new Set([cube, plane, circle, cubeEdges]);
const mix = (a, b, t) => a + (b - a) * t;
const clamp = x => Math.max(0, Math.min(1, x));
const ease = x => { const p = clamp(x); return p * p * (3 - 2 * p); };
const out = x => 1 - (1 - clamp(x)) ** 3;
const span = (u, a, b) => clamp((u - a) / (b - a));
const tau = 2 * Math.PI;
const color = value => new T.Color(value);
const floorLight = { tint: { value: color(white) }, origin: { value: new T.Vector2() }, strength: { value: 0 } };

function seeded(text) {
  let state = 2166136261;
  for (const char of text) state = Math.imul(state ^ char.codePointAt(0), 16777619);
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function matrix(mesh, index, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
  pivot.position.set(x, y, z);
  pivot.scale.set(w, h, d);
  pivot.rotation.set(rx, ry, rz);
  pivot.updateMatrix();
  mesh.setMatrixAt(index, pivot.matrix);
}

function instanced(group, geometry, count, shaded = true) {
  const material = new T.MeshBasicMaterial({ side: geometry === plane ? T.DoubleSide : T.FrontSide });
  if (shaded && geometry === cube) {
    material.onBeforeCompile = shader => {
      shader.vertexShader = "varying vec3 localSide;\n" + shader.vertexShader.replace("#include <begin_vertex>",
        "#include <begin_vertex>\nlocalSide = normal;");
      shader.fragmentShader = "varying vec3 localSide;\n" + shader.fragmentShader.replace("#include <color_fragment>",
        "#include <color_fragment>\ndiffuseColor.rgb *= 0.57 + 0.23 * abs(localSide.z) + 0.38 * max(localSide.y, 0.0) + 0.05 * max(localSide.x, 0.0);");
    };
  }
  const mesh = new T.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  group.add(mesh);
  return mesh;
}

function buildBloom() {
  const image = new T.WebGLRenderTarget(width, height, { type: T.HalfFloatType });
  const lowWidth = width >> 2;
  const lowHeight = height >> 2;
  const softA = new T.WebGLRenderTarget(lowWidth, lowHeight, { depthBuffer: false, type: T.HalfFloatType });
  const softB = softA.clone();
  const postScene = new T.Scene();
  const postCamera = new T.Camera();
  const pass = new T.Mesh(new T.PlaneGeometry(2, 2));
  pass.frustumCulled = false;
  postScene.add(pass);
  const vertexShader = `
    varying vec2 st;
    void main() { st = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `;
  const shader = (uniforms, fragment) => new T.ShaderMaterial({
    uniforms, vertexShader, depthTest: false, depthWrite: false, toneMapped: false,
    fragmentShader: "varying vec2 st;\n" + fragment,
  });
  const extract = shader({ inputImage: { value: image.texture } }, `
    uniform sampler2D inputImage;
    void main() {
      vec3 c = texture2D(inputImage, st).rgb;
      float peak = max(max(c.r,c.g),c.b);
      gl_FragColor = vec4(c * smoothstep(.19,.95,peak), 1.0);
    }
  `);
  const blur = shader({ inputImage: { value: null }, stepSize: { value: new T.Vector2() } }, `
    uniform sampler2D inputImage;
    uniform vec2 stepSize;
    void main() {
      vec3 c = texture2D(inputImage, st).rgb * .227027;
      c += (texture2D(inputImage, st+stepSize*1.384615).rgb + texture2D(inputImage, st-stepSize*1.384615).rgb) * .316216;
      c += (texture2D(inputImage, st+stepSize*3.230769).rgb + texture2D(inputImage, st-stepSize*3.230769).rgb) * .070270;
      gl_FragColor = vec4(c, 1.0);
    }
  `);
  const combine = shader({ inputImage: { value: image.texture }, glow: { value: softA.texture } }, `
    uniform sampler2D inputImage;
    uniform sampler2D glow;
    void main() {
      vec3 c = texture2D(inputImage, st).rgb;
      vec3 b = texture2D(glow, st).rgb;
      gl_FragColor = vec4(c + b * .61, 1.0);
      #include <colorspace_fragment>
    }
  `);
  const renderPass = (material, target) => {
    pass.material = material;
    renderer.setRenderTarget(target);
    renderer.render(postScene, postCamera);
  };
  return () => {
    renderer.setRenderTarget(image);
    renderer.render(scene, camera);
    renderPass(extract, softA);
    blur.uniforms.inputImage.value = softA.texture;
    blur.uniforms.stepSize.value.set(1.65 / lowWidth, 0);
    renderPass(blur, softB);
    blur.uniforms.inputImage.value = softB.texture;
    blur.uniforms.stepSize.value.set(0, 1.65 / lowHeight);
    renderPass(blur, softA);
    renderPass(combine, null);
  };
}
const renderWorld = buildBloom();

function makeGrid() {
  const material = new T.ShaderMaterial({
    uniforms: { base: { value: color(background) }, gridColor: { value: color("#57565c") }, ...floorLight },
    vertexShader: `
      varying vec3 world;
      void main() {
        world = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 base;
      uniform vec3 gridColor;
      uniform vec3 tint;
      uniform vec2 origin;
      uniform float strength;
      varying vec3 world;
      void main() {
        vec2 grid = world.xz / .60;
        vec2 footprint = max(fwidth(grid), vec2(.0001));
        vec2 offset = abs(fract(grid + .5) - .5);
        vec2 lines = 1.0 - smoothstep(vec2(.012), vec2(.012) + footprint * .92, offset);
        lines *= 1.0 - smoothstep(vec2(.12), vec2(.54), footprint);
        float distanceFade = exp(-pow(distance(world, cameraPosition) * .045, 2.0));
        float line = max(lines.x, lines.y) * distanceFade;
        float pool = strength * exp(-pow(length(world.xz - origin) * .30, 2.0));
        vec3 c = mix(base, gridColor, line) + tint * pool * (.026 + line * .11);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const floor = new T.Mesh(new T.PlaneGeometry(114, 114), material);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
}
makeGrid();

function surfaceRing(group, tint, radius, y) {
  const mesh = new T.Mesh(circle, new T.MeshBasicMaterial({
    color: tint, side: T.DoubleSide, transparent: true, depthWrite: false,
  }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.scale.setScalar(radius);
  group.add(mesh);
  return mesh;
}

function ringTicks(group, random, tint, radius = 3.3) {
  const count = 216;
  const angleStart = -2.16;
  const sector = tau / count;
  const mesh = instanced(group, cube, count, false);
  const heights = Array.from({ length: count }, (_, i) => i % 18 === 0 ? .20 : .115 + random() * .026);
  const base = color(tint).multiplyScalar(.52);
  const highlight = color(tint).multiplyScalar(2.05);
  const tone = new T.Color();
  mesh.setColorAt(0, base);
  const rimGeometry = new T.RingGeometry(.970, 1, count, 1, angleStart);
  const rim = new T.Mesh(rimGeometry, new T.MeshBasicMaterial({ color: color(tint).multiplyScalar(.49), side: T.DoubleSide }));
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = .047;
  rim.scale.setScalar(radius + .045);
  group.add(rim);
  const sweep = new T.Mesh(new T.RingGeometry(.977, 1, count, 1, angleStart),
    new T.MeshBasicMaterial({ color: highlight, side: T.DoubleSide, transparent: true, depthWrite: false }));
  sweep.rotation.x = -Math.PI / 2;
  sweep.position.y = .054;
  sweep.scale.setScalar(radius + .048);
  group.add(sweep);
  return (u, alreadyGrown = false, damage = 0) => {
    const opened = alreadyGrown ? 1 : ringProgress(u);
    const head = opened * count;
    mesh.count = Math.ceil(head);
    const length = Math.floor(head);
    rimGeometry.setDrawRange(0, length * 6);
    // The geometry itself is an arc during reveal. Ground outside the leading point is empty.
    const tail = Math.max(0, length - 19);
    sweep.geometry.setDrawRange(tail * 6, (length - tail) * 6);
    const energized = alreadyGrown ? 0 : 1 - ease(span(u, .34, .48));
    sweep.material.opacity = energized * .95;
    rim.material.color.copy(base).multiplyScalar(1 - damage * .6);
    for (let i = 0; i < mesh.count; i++) {
      const a = angleStart + (i + .5) * sector;
      const fill = opened === 1 ? 1 : ease((head - i) / 3.0);
      tone.copy(base).lerp(highlight, energized * (1 - clamp((head - i) / 23)) ** 1.6);
      mesh.setColorAt(i, tone);
      const h = heights[i] * fill * (1 - damage * .46);
      matrix(mesh, i, Math.cos(a) * radius, h / 2, -Math.sin(a) * radius,
        .086, Math.max(.001, h), radius * sector * .70, 0, a);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  };
}

function stackModel(model) {
  if (typeof model !== "string") return model.layers;
  const front = shapes[model];
  const core = front.map(row => row.replace(/[23]/g, "1"));
  return [front, core, front];
}

function voxel(group, model, random, options = {}) {
  const layers = stackModel(model);
  const rows = layers[0].length;
  const columns = layers[0][0].length;
  const unit = (options.size || 3.35) / Math.max(rows, columns * 0.78, layers.length);
  const cells = [];
  for (const [z, layer] of layers.entries()) {
    for (const [y, row] of layer.entries()) {
      for (const [x, value] of [...row].entries()) {
        if (value === ".") continue;
        const angle = random() * tau;
        const radius = 0.6 + random() * 2.9;
        cells.push({
          x: (x - (columns - 1) / 2) * unit, y: (rows - y - 0.5) * unit,
          z: (z - (layers.length - 1) / 2) * unit, tone: Number(value) - 1,
          dx: Math.cos(angle) * radius, dz: Math.sin(angle) * radius, dy: 0.6 + random() * 3.8,
          phase: random(), spin: random() * 5 - 2.5,
        });
      }
    }
  }
  const minY = Math.min(...cells.map(cell => cell.y)) - unit / 2;
  const centerY = (Math.max(...cells.map(cell => cell.y)) + minY + unit / 2) / 2;
  const body = instanced(group, cube, cells.length);
  const tones = (options.tones || [white, palette.accent, palette.dark]).map(color);
  cells.forEach((cell, index) => body.setColorAt(index, tones[cell.tone].clone().multiplyScalar(0.86 + cell.phase * 0.37)));
  const hot = color(palette.energy);
  const neutral = color("#ffffff");
  const place = ({ gather = 1, blast = 0, flash = 0, x = 0, y = 0, z = 0, rotation = 0, tilt = 0,
    scale = 1, flatten = 0, rising = false, fromGround = false }) => {
    body.visible = scale > 0.01;
    if (!body.visible) return;
    body.position.set(x, y - minY * scale, z);
    body.rotation.set(0, rotation, tilt);
    body.scale.set(scale * (1 + .08 * flatten), scale * (1 - .18 * flatten), scale * (1 + .08 * flatten));
    body.material.color.copy(neutral).lerp(hot, flash * .58).multiplyScalar(1 + flash * .42);
    for (const [index, cell] of cells.entries()) {
      const cloud = 1 - out((gather - cell.phase * .20 - (cell.y - minY) / (centerY * 2) * .28) / .52);
      const travel = out(blast);
      const fall = Math.max(.04 + minY, cell.y + cell.dy * travel - 10.0 * blast ** 2);
      const visibility = rising ? out((gather - (cell.y - minY) / (centerY * 2) * .55) / .29) : 1;
      const size = Math.max(.001, unit * (1 - cloud * .73 - blast * .31) * visibility);
      const drift = rising ? .28 : 1.0;
      const cloudY = fromGround ? minY + .08 + Math.sin(gather * Math.PI) * cell.dy * .55 : centerY + cell.dy * .62;
      matrix(body, index, cell.x + cell.dx * (cloud * drift + travel * 1.4),
        mix(fall, cloudY, cloud), cell.z + cell.dz * (cloud * drift + travel * 1.4),
        size, size, size, cell.spin * (cloud + travel), cell.spin * travel);
    }
    body.instanceMatrix.needsUpdate = true;
  };
  return place;
}

function energyStage(group, tint, size = 1.48) {
  const glass = color(tint).multiplyScalar(.095);
  const platform = new T.Mesh(cube, new T.MeshBasicMaterial({ color: glass }));
  const wire = new T.LineSegments(cubeEdges, new T.LineBasicMaterial({ color: color(tint).multiplyScalar(1.65) }));
  const edges = instanced(group, cube, 12, false);
  edges.instanceColor = new T.InstancedBufferAttribute(new Float32Array(36), 3);
  for (let i = 0; i < 12; i++) edges.setColorAt(i, color(tint).multiplyScalar(1.3));
  group.add(platform, wire);
  const ring = surfaceRing(group, tint, size, .051);
  const echo = surfaceRing(group, tint, size, .053);
  return ({ form = 1, pulse = 1, landing = 1, top = 0, squash = 0, lift = 0 } = {}) => {
    const s = Math.max(.001, size * out(form));
    const h = s * (1 - squash * .16);
    const base = top + lift;
    platform.scale.set(s, h, s);
    wire.scale.copy(platform.scale).multiplyScalar(1.008);
    platform.position.set(0, base + h / 2, 0);
    wire.position.copy(platform.position);
    const thick = 0.032 * s;
    let index = 0;
    for (const a of [-1, 1]) {
      for (const b of [-1, 1]) {
        matrix(edges, index++, 0, base + h * (a + 1) / 2, b * s / 2, s, thick, thick);
        matrix(edges, index++, a * s / 2, base + h / 2, b * s / 2, thick, h, thick);
        matrix(edges, index++, a * s / 2, base + h * (b + 1) / 2, 0, thick, thick, s);
      }
    }
    edges.instanceMatrix.needsUpdate = true;
    ring.scale.setScalar(size * .78 + 3.1 * out(pulse));
    ring.material.opacity = out(span(pulse, 0, .10)) * (1 - pulse) ** 1.4 * .92;
    echo.scale.setScalar(size * .78 + 2.8 * out(landing));
    echo.material.opacity = out(span(landing, 0, .10)) * (1 - landing) ** 1.6 * .87;
    floorLight.tint.value.set(tint);
    floorLight.strength.value = form * Math.exp(-lift * .7)
      * (top > .1 ? Math.max(0, 1 - top * .10) : .80 + (1 - landing) * .45);
    return h;
  };
}

function supportPlanes(group, random) {
  const count = 89;
  const mesh = instanced(group, cube, count);
  const chips = Array.from({ length: count }, (_, i) => {
    const rod = i < 25;
    mesh.setColorAt(i, color(i % 11 === 0 ? "#e3e4dd" : "#a3a7ad").multiplyScalar(.55 + random() * .50));
    return { a: random() * tau, distance: 1.65 + random() * 4.15, rod,
      size: rod ? .13 + random() * .13 : .035 + random() * .095, phase: random(), spin: random() * tau };
  });
  return (u, grown = false, blast = 0, settle = 0) => {
    for (const [i, chip] of chips.entries()) {
      const a = chip.a + u * (.28 + chip.phase * .35) + blast * .8;
      const entry = ease(span(u, .065 + chip.phase * .27, .13 + chip.phase * .36));
      const size = Math.max(.001, chip.size * (grown ? 1 : entry) * (1 - settle * .93));
      const lift = (chip.rod ? .20 : .08) + Math.sin(a * 2 + chip.spin) ** 2 * chip.phase * (chip.rod ? .56 : .94)
        + Math.sin(Math.PI * blast) * (chip.rod ? 1.6 : 2.8) * chip.phase;
      const y = mix(lift, .03, settle);
      const r = chip.distance + blast * (1 + chip.phase * 2.1);
      matrix(mesh, i, Math.cos(a) * r, y, Math.sin(a) * r, size, size * (chip.rod ? 3.1 : 1.15), size * .61,
        Math.sin(a + chip.spin) * .9 + blast * 6, a + chip.spin, .18 + Math.sin(a * 3) * .5);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
}

function fallingTiles(group, random) {
  const tiles = instanced(group, cube, 15);
  const entries = Array.from({ length: tiles.count }, (_, index) => {
    tiles.setColorAt(index, color(white).multiplyScalar(.72 + random() * .36));
    return { delay: random() * .24, x: 2.1 + random() * 1.45, z: -.9 - random() * 1.25, side: .12 + random() * .10 };
  });
  return u => {
    for (const [i, tile] of entries.entries()) {
      const step = span(u, .32 + tile.delay, .69 + tile.delay * .65);
      const size = tile.side * out(span(step, 0, .13)) * (1 - ease(span(step, .76, 1)));
      matrix(tiles, i, tile.x, mix(5.2, .17, step ** 2), tile.z, size, size * .17, size, step * 7 + i, 0, step * 4);
    }
    tiles.instanceMatrix.needsUpdate = true;
  };
}

function shock(group, random, tint) {
  const sparks = instanced(group, cube, 264);
  const particles = Array.from({ length: sparks.count }, (_, i) => {
    const a = random() * tau;
    const radius = 1 + random() ** 0.72 * 6;
    sparks.setColorAt(i, color(i % 5 === 0 ? white : tint).multiplyScalar(.88 + random() * 1.45));
    return { x: Math.cos(a) * radius, z: Math.sin(a) * radius, up: 0.5 + random() * 5.1, s: 0.035 + random() * 0.13 };
  });
  const pulse = surfaceRing(group, tint, 1, .055);
  const pulse2 = surfaceRing(group, tint, 1, .058);
  return p => {
    sparks.visible = p > 0 && p < 1;
    pulse.visible = sparks.visible;
    pulse2.visible = sparks.visible;
    if (!sparks.visible) return;
    pulse.scale.setScalar(.35 + 10.7 * out(p));
    pulse.material.opacity = (1 - p) ** 2 * 1.00;
    pulse2.scale.setScalar(.32 + 6.7 * out(p));
    pulse2.material.opacity = (1 - p) ** 3 * .4;
    for (const [i, spark] of particles.entries()) {
      const t = out(p);
      const s = spark.s * (1 - p * .84);
      matrix(sparks, i, spark.x * t, Math.max(.03, .75 + spark.up * t - 5.8 * p * p),
        spark.z * t, s, s, s, p * 9 + spark.x, spark.z + p * 6);
    }
    sparks.instanceMatrix.needsUpdate = true;
  };
}

function flightTrail(group, random, tint) {
  const mesh = instanced(group, cube, 86);
  const noise = Array.from({ length: mesh.count }, (_, i) => {
    mesh.setColorAt(i, color(i % 6 === 0 ? white : tint).multiplyScalar(1.3 - i / mesh.count * .94));
    return [random() - .5, random() - .5, random() - .5];
  });
  return (at, path, fade = 1) => {
    mesh.visible = fade > .005;
    if (!mesh.visible) return;
    for (const [i, jitter] of noise.entries()) {
      const trail = i / noise.length;
      const p = Math.max(0, at - trail * .33);
      const [x, y, z] = path(p);
      const s = p < at ? (.036 + (1 - trail) * .116) * fade : .001;
      matrix(mesh, i, x + jitter[0] * trail, y + jitter[1] * trail, z + jitter[2] * trail,
        s * 1.38, s, s, i * .33, i * .6 + at * 3);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
}

function dataField(group, random, tint, surface, exactCount) {
  const records = [];
  if (exactCount) {
    const spacing = Math.min(1.26, 32 / Math.ceil(Math.sqrt(exactCount)));
    const size = spacing * (surface === "tiles" ? .78 : .31);
    for (const [cellX, z] of centeredCells(exactCount, spacing)) {
      const x = cellX * viewport.fieldWidthScale;
      records.push({ x, z, width: size, depth: size, order: Math.hypot(x, z), tone: random() });
    }
  } else {
    for (let column = -11; column <= 11; column++) {
      for (let row = -34; row <= 34; row++) {
        const x = column * 2.15;
        const z = row * .67;
        if (Math.abs(x) < 1.24 && Math.abs(z) < 1.32) continue;
        const order = Math.hypot(x * .78, z);
        if (surface !== "records") {
          const mark = surface === "tiles" ? .53 : .15;
          for (const offset of [-.62, 0, .62]) records.push({ x: x + offset, z, width: mark, depth: mark, order, tone: random() });
          continue;
        }
        for (let bar = 0; bar < 4; bar++) {
          const offset = bar % 2 ? -.49 : .06;
          const w = .16 + random() * (bar % 2 === 0 ? .70 : .44);
          records.push({ x: x + offset + w / 2, z: z + (bar > 1 ? .28 : .045),
            width: w, depth: .037 + random() * .049, order, tone: random() });
        }
      }
    }
  }
  records.sort((a, b) => a.order - b.order);
  const mesh = instanced(group, plane, records.length, false);
  const erase = { value: -1 };
  const scanAt = { value: -25 };
  const scanTint = { value: color(tint) };
  mesh.material.onBeforeCompile = shader => {
    shader.uniforms.erase = erase;
    shader.uniforms.scanAt = scanAt;
    shader.uniforms.scanTint = scanTint;
    shader.vertexShader = "varying vec2 tileCenter;\n" + shader.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\ntileCenter = instanceMatrix[3].xz;");
    shader.fragmentShader = "varying vec2 tileCenter; uniform float erase; uniform float scanAt; uniform vec3 scanTint;\n"
      + shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
        if (length(tileCenter) < erase) discard;
        float scan = 1.0 - smoothstep(.15, 1.7, abs(tileCenter.y - scanAt));
        diffuseColor.rgb = mix(diffuseColor.rgb, scanTint, scan * .77);`);
  };
  const tones = records.map(row => color(row.tone < .14 ? tint : row.tone < .25 ? palette.energy : "#e4e2dd")
    .multiplyScalar(.48 + random() * .50));
  for (const [i, row] of records.entries()) {
    mesh.setColorAt(i, tones[i]);
    matrix(mesh, i, row.x, .033, row.z, row.width, row.depth, 1, -Math.PI / 2);
  }
  const maximum = records.at(-1).order + .001;
  return (u, eraseRadius = -1) => {
    // A narrow field first appears underfoot, then the outer lanes catch up during the camera pullback.
    const threshold = out(span(u, .01, .52)) * maximum;
    const index = records.findIndex(record => record.order > threshold);
    mesh.count = index < 0 ? records.length : index;
    erase.value = eraseRadius;
    scanAt.value = u < .52 || u >= .87 ? -99
      : mix(exactCount ? 4.8 : 9, exactCount ? -5.6 : -22, span(u, .52, .87));
  };
}

function paperGeometry() {
  const sheet = document.createElement("canvas");
  sheet.width = 128;
  sheet.height = 160;
  const ctx = sheet.getContext("2d");
  ctx.fillStyle = "#f8f5e9";
  ctx.fillRect(0, 0, 128, 160);
  ctx.fillStyle = "#79837f";
  ctx.fillRect(12, 15, 52, 4);
  ctx.fillStyle = "#a3a6a0";
  for (let i = 0; i < 15; i++) ctx.fillRect(12, 30 + i * 7, [100, 71, 89, 96, 63][i % 5], 2);
  const texture = new T.CanvasTexture(sheet);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}
const paper = paperGeometry();

function paperColumns(group, random) {
  const layout = [[0, 0, 15.4, 0], [-3.8, .25, 3.35, .055], [3.4, -.65, 5.45, .075],
    [-6.1, -4.2, 6.45, .11], [6.15, -3.8, 4.55, .105], [-8.9, 2.7, 5.75, .13],
    [8.4, 2.3, 8.4, .13], [.8, -8.3, 2.85, .17]];
  const density = 19;
  const count = layout.reduce((sum, [, , h]) => sum + Math.round(h * density), 0);
  const layers = instanced(group, cube, count);
  const coordinates = [];
  for (let x = -8; x <= 8; x++) {
    for (let z = -8; z <= 8; z++) {
      const cx = x * 1.19;
      const cz = z * 1.30;
      if (Math.hypot(cx, cz) < 1.5 || Math.hypot(cx, cz) > 12.8) continue;
      coordinates.push([cx, cz]);
    }
  }
  const papers = instanced(group, plane, coordinates.length, false);
  papers.material.map = paper;
  papers.material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>",
      "#include <map_fragment>\ndiffuseColor.rgb *= gl_FrontFacing ? .81 : .56;");
  };
  const burst = surfaceRing(group, color(white).multiplyScalar(2.5), .1, .075);
  const notes = coordinates.map(([x, z], i) => {
    const radius = Math.hypot(x, z);
    const index = i % 5 < 2 ? 0 : 1 + (i % (layout.length - 1));
    return { x, z, radius, index, delay: random(), lift: .56 + random() * 1.18, spin: random() * 9 - 4.5 };
  });
  let toneIndex = 0;
  layout.forEach(([, , h]) => {
    for (let l = 0; l < Math.round(h * density); l++) {
      layers.setColorAt(toneIndex++, color(l % 7 === 0 ? "#c6cbc3" : "#eee9db").multiplyScalar(.87 + random() * .19));
    }
  });
  return u => {
    const heights = layout.map(([, , max, lag]) => max * columnProgress(u, lag));
    const wave = paperWave(u);
    const front = paperFront(u);
    burst.scale.setScalar(Math.max(.001, front));
    burst.material.opacity = out(span(wave, 0, .075)) * (1 - ease(span(wave, .68, 1))) * .95;
    let index = 0;
    for (const [column, [x, z, max]] of layout.entries()) {
      for (let l = 0; l < Math.round(max * density); l++) {
        const base = l / density;
        const lifted = Math.max(.001, Math.min(1 / density, heights[column] - base));
        const s = base < heights[column] ? (column === 0 ? 1.34 : .98) : .001;
        matrix(layers, index++, x, base + lifted / 2, z, s, lifted, s * .81, 0, Math.sin(l * .71) * .022);
      }
    }
    for (const [i, note] of notes.entries()) {
      const lifted = ease(span(u, .094 + note.radius * .012 + note.delay * .08, .26 + note.delay * .12));
      const collect = span(u, .28 + note.delay * .26, .61 + note.delay * .33);
      const pull = collect ** 1.7;
      const [x, z] = layout[note.index];
      const height = heights[note.index];
      const loft = lifted * (1 - pull) * (1.1 + note.radius * .21) * note.lift;
      const gatherHeight = height * lifted * Math.min(1.07, pull * 1.88);
      const angle = lifted * (.55 + pull * 1.15) * note.spin;
      const dx = note.x - x;
      const dz = note.z - z;
      const radiusFade = 1 - pull;
      const px = x + (dx * Math.cos(angle) - dz * Math.sin(angle)) * radiusFade;
      const pz = z + (dx * Math.sin(angle) + dz * Math.cos(angle)) * radiusFade;
      const arrived = 1 - ease(span(collect, .88, 1));
      const visible = ease((front - note.radius) / .55);
      const size = mix(1.03, .87, pull) * arrived * visible;
      matrix(papers, i, px, .065 + loft + gatherHeight, pz, Math.max(.001, size), Math.max(.001, size * 1.23), 1,
        -Math.PI / 2 + lifted * Math.sin(angle + 1) * 1.74 * arrived, angle * .75, angle * .91);
    }
    layers.instanceMatrix.needsUpdate = true;
    papers.instanceMatrix.needsUpdate = true;
    return heights[0];
  };
}

const revealEnd = [-.45, .83, 8.15, 1.72, 0];
const aftermath = [.47, 1.65, 6.95, 1.48, -2.35];
const landingEnd = [-.58, 2.5, 7.7, 1.60, 0];
const fieldEnd = [-.48, 12.85, 21.0, .50, 0];
const countedFieldEnd = [-.48, 9.5, 14.8, .60, 0];
const routes = {
  orbit: [[.49, 3.6, 10.8, 1.63, 0], revealEnd],
  eye: [[.38, 1.58, 8.8, 1.42], [-.13, 1.73, 8.05, 1.51]],
  whip: [[.12, 2.35, 9.1, 1.62], [-.46, 2.18, 9.1, 1.52]],
  wide: [[.29, 3.64, 8.6, 1.28], fieldEnd],
  low: [[.57, 4.7, 12.7, 2.33], [-.39, 1.05, 11.7, 4.21]],
  push: [[.53, 2.82, 8.8, 1.53], [.05, 1.83, 6.5, 1.49]],
  follow: [[.54, 2.15, 8.9, 1.50, -2.65], landingEnd],
};

function blendPose(a, b, p) {
  return Array.from({ length: 5 }, (_, index) => mix(a[index] ?? 0, b[index] ?? 0, p));
}

function authoredCamera(path, u) {
  const right = Math.max(1, path.findIndex(point => point.at >= u));
  const [a, b] = [path[right - 1], path[right]];
  const t = span(u, a.at, b.at);
  const progress = { smooth: ease, linear: p => p, in: p => p * p, out }[b.ease](t);
  const pose = key => [key.yaw * Math.PI / 180, key.height, key.distance, key.target[1], key.target[0]];
  return [...blendPose(pose(a), pose(b), progress), mix(a.target[2], b.target[2], progress)];
}

function cameraAt(shot, u, from, to, previous) {
  const [a, b] = routes[shot.camera];
  let pose = blendPose(a, b, ease(u));
  if (shot.action === "impact" && shot.camera === "whip") {
    const incoming = from === "same-target" ? revealEnd : a;
    const before = [-.18, 2.70, 10.5, 1.72, 1.45];
    const after = [.15, 2.77, 8.12, 1.46, -.52];
    const afterPhase = span(u, .53, 1);
    pose = u < .30 ? blendPose(incoming, before, ease(span(u, 0, .30)))
      : u < .53 ? blendPose(before, after, ease(span(u, .30, .53)))
        : blendPose(after, to === "new-actor" ? aftermath : b, mix(ease(afterPhase), afterPhase, .58));
    if (to === "new-actor") pose[0] += .17 * Math.sin(Math.PI * afterPhase);
    const contact = Math.max(0, u - .324);
    pose[1] += Math.sin(contact * 124) * Math.exp(-contact * 27) * .19;
  } else if (shot.action === "fly" && shot.camera === "follow") {
    pose = blendPose(from === "new-actor" ? aftermath : a, landingEnd, ease(u));
    pose[3] += Math.sin(Math.PI * span(u, .28, .64)) * .58;
  } else if (shot.action === "field" && shot.camera === "wide") {
    const drawBack = span(u, 0, .82);
    const travel = mix(ease(drawBack), drawBack, .26);
    pose = blendPose(from === "same-stage" ? landingEnd : a, shot.count ? countedFieldEnd : fieldEnd, travel);
    pose[0] += .245 * Math.sin(Math.PI * u) * u;
    if (to !== "paper-wall") pose[0] += .13 * u;
  } else if (shot.action === "stack" && shot.camera === "low") {
    const incoming = from === "paper-wall" ? (previous.count ? countedFieldEnd : fieldEnd) : [a[0], 6.0, 12.8, 1.5, 0];
    const paperClose = [-.43, 2.6, 8.9, 1.34, 0];
    const towerWide = [.06, .66, 21.2, 8.1, 0];
    const towerTip = [.34, .61, 13.1, 11.8, 0];
    pose = u < .30 ? blendPose(incoming, paperClose, ease(span(u, 0, .30)))
      : u < .68 ? blendPose(paperClose, towerWide, ease(span(u, .30, .68)))
        : blendPose(towerWide, towerTip, ease(span(u, .79, 1)));
    // Track the real top during the rapid increase. The camera may lag slightly but the subject stays in frame.
    pose[3] = Math.max(pose[3], .50 + columnProgress(u) * 8.34);
  }
  if (shot.cameraPath) pose = authoredCamera(shot.cameraPath, u);
  const layout = shot.layout === "auto" || !shot.layout ? viewport.pair : shot.layout;
  let [yaw, height, distance, targetY, targetX, targetZ = 0] = pose;
  if (!shot.cameraPath && ["compare", "connect"].includes(shot.action) && layout === "depth") {
    height = Math.max(height, 6.4);
    targetY = 1.76;
    targetX = 0;
  }
  if (!shot.cameraPath && shot.action === "compare") distance = Math.max(9.2, distance);
  if (!shot.cameraPath) distance *= viewport.distanceScale;
  camera.position.set(Math.sin(yaw) * distance, height, Math.cos(yaw) * distance);
  camera.lookAt(targetX, targetY, targetZ);
  return { layout, axis: shot.cameraPath ? shot.cameraPath[0].yaw * Math.PI / 180 : a[0] };
}

const impactPath = u => [mix(9.2, .25, u), 1.59 + (1 - u) * 2.2, mix(-2.75, .12, u)];
const glidePath = u => [mix(-5.8, 0, u), .12 + Math.sin(Math.PI * u) * 2.45, mix(1.6, 0, u)];
const wakePath = u => [mix(-5.8, -.18, u), .12 + Math.sin(Math.PI * u) * 2.8, mix(-1.3, .12, u)];
const streamPath = u => [mix(-2.45, 2.45, u), .45 + Math.sin(Math.PI * u) * .78, .37];

function buildShot(shot, from, to, previous, next) {
  const { action } = shot;
  const group = new T.Group();
  const random = seeded(shot.source);
  scene.add(group);
  const enabled = (name, fallback) => shot.effects === undefined ? fallback : shot.effects.includes(name);
  const stage = enabled("stage", shot.stage || ["field", "fly", "focus"].includes(action) || from === "paper-wall")
    ? energyStage(group, palette.accent) : null;
  const ringRandom = seeded(from === "same-target" ? previous.source : shot.source);
  const ticks = enabled("ring", !["stack", "field", "fly"].includes(action)) ? ringTicks(group, ringRandom, "#e6e7e7") : null;
  const support = enabled("particles", ["reveal", "focus", "impact", "fly", "transform", "grow"].includes(action))
    ? supportPlanes(group, ringRandom) : null;
  const flakes = enabled("particles", true) && shot.secondary && action === "reveal" ? fallingTiles(group, random) : null;
  const hero = voxel(group, shot.subject, random, { size: action === "stack" && !from ? 1.60 : stage ? 1.98 : 3.48,
    tones: ["field", "fly", "stack"].includes(action) ? [palette.energy, white, palette.dark]
      : action === "impact" || to === "same-target" ? [white, "#ccd9d9", "#77888b"] : undefined });
  const alternate = shot.secondary || { impact: "beacon", compare: shot.subject,
    connect: "beacon", grow: shot.subject, transform: "graph" }[action];
  const other = alternate ? voxel(group, alternate, random, { size: action === "impact" ? 1.0 : 2.55,
    tones: [palette.energy, palette.accent, "#a95230"] }) : null;
  const companions = (shot.companions || []).map((item, index) => ({
    ...item, place: voxel(group, item.model, random, { size: index ? 1.03 : 1.54,
      tones: index ? [palette.cool, palette.dark, palette.accent] : [palette.energy, palette.dark, white] }),
  }));
  const outcome = shot.result && action === "impact" ? voxel(group, shot.result, random, { size: 1.98,
    tones: [palette.energy, white, palette.dark] }) : null;
  const marker = from === "same-target" && previous.secondary ? voxel(group, previous.secondary, random, { size: 2.55,
    tones: [palette.energy, palette.accent, "#a95230"] }) : null;
  const trail = enabled("trail", ["impact", "fly", "connect"].includes(action)) ? flightTrail(group, random,
    action === "impact" ? palette.energy : action === "fly" && from === "new-actor" ? white : palette.accent) : null;
  const pulse = enabled("pulse", action === "impact") ? shock(group, random, palette.energy) : null;
  const fieldSource = from === "paper-wall" ? previous : to === "same-stage" ? next : action === "field" ? shot : null;
  // A matched transition shares the same floor positions, density, and seeded material choices.
  const field = fieldSource ? dataField(group, seeded(fieldSource.source + " field"), palette.accent,
    fieldSource.surface, fieldSource.count) : null;
  const columns = action === "stack" ? paperColumns(group, random) : null;
  return {
    group,
    paint(u) {
      const view = cameraAt(shot, u, from, to, previous);
      const directedPair = viewport.narrow || (shot.layout && shot.layout !== "auto");
      floorLight.strength.value = 0;
      floorLight.origin.value.set(0, 0);
      const blast = action === "impact" ? span(u, .322, .73) : 0;
      ticks?.(u, from === "same-target", blast);
      if (action === "fly" && from === "new-actor") support?.(.95, true, .68, 1);
      else support?.(u, from === "same-target", blast, action === "impact" ? ease(span(u, .45, .93)) : 0);
      flakes?.(u);
      const entry = span(u, .02, .46);
      const gather = p => shot.entry === "present" ? 1 : out(p);
      const beat = .05 * Math.sin(u * tau * 1.4);
      const turn = Math.sin(u * Math.PI) * .18 - .12;
      switch (action) {
        case "impact": {
          // Unit 01 builds speed toward contact. Flash, fragments, and the expanding floor wave follow it.
          const approach = span(u, .003, .324) ** 1.88;
          const [x, y, z] = impactPath(approach);
          const flash = out(span(u, .288, .323)) * (1 - ease(span(u, .34, .53)));
          hero({ gather: from === "same-target" ? 1 : out(entry * 2.8), y: .22, rotation: turn, blast, flash,
            scale: 1 - .995 * ease(span(u, .66, .97)) });
          marker?.({ x: 2.8 + blast * 1.4, y: .18, z: -.58, rotation: -.30, blast: blast * .55,
            scale: .52 * (1 - ease(span(u, .48, .86))) });
          other?.({ x, y, z, tilt: -.42 + approach, scale: out(span(u, .002, .07)) * (1 - out(span(u, .317, .385))) });
          trail?.(approach, impactPath, out(span(u, .005, .11)) * (1 - out(span(u, .324, .46))));
          pulse?.(span(u, .324, .67));
          const reform = span(u, .53, .83);
          const offset = to === "new-actor" ? -2.45 : 0;
          outcome?.({ gather: reform, x: offset, y: .13, rotation: -.12, scale: out(span(u, .52, .72)) * .90,
            flash: (1 - ease(span(reform, .52, 1))) * .95, fromGround: true });
          floorLight.tint.value.set(palette.energy);
          floorLight.origin.value.set(mix(x, offset, ease(span(u, .33, .76))), 0);
          floorLight.strength.value = flash * 2.4 + out(span(u, .08, .29)) * (1 - ease(span(u, .33, .53))) * .85 + out(reform) * .58;
          break;
        }
        case "fly": {
          const linked = from === "new-actor";
          const p = linked ? span(u, .24, .57) : ease(span(u, .10, .83));
          const [x, y, z] = linked ? [mix(-2.45, 0, ease(p)), .13 + 2.22 * 4 * p * (1 - p), 0] : glidePath(p);
          const landing = linked ? .57 : .83;
          const compression = Math.sin(Math.PI * span(u, landing - .015, landing + .13));
          const stageFall = span(u, .045, .15);
          const dropCompression = .58 * Math.sin(Math.PI * span(u, .145, .26));
          const floor = stage?.({ form: linked ? span(u, .03, .061) : span(u, .03, .18),
            lift: linked ? 5.9 * (1 - stageFall ** 2) : 0,
            pulse: span(u, .15, .48), landing: span(u, landing, .99), squash: Math.max(compression, dropCompression) }) || 0;
          if (linked && u < .10) {
            floorLight.tint.value.set(palette.energy);
            floorLight.origin.value.set(-2.45, 0);
            floorLight.strength.value = .58 * (1 - ease(span(u, 0, .10)));
          }
          const arrival = linked ? ease(span(p, .29, 1)) : ease(span(p, .66, 1));
          const crouch = linked ? Math.sin(Math.PI * span(u, .09, .25)) : 0;
          const rebound = Math.sin(Math.PI * span(u, landing + .06, Math.min(1, landing + .21))) * .18;
          hero({ x, y: y + floor * arrival + rebound, z, rotation: -.12,
            tilt: Math.sin(Math.PI * p) * -.26, flatten: Math.max(crouch, compression),
            gather: linked ? 1 : out(span(u, .02, .22)), scale: mix(linked ? .90 : 1, .82, arrival) });
          other?.({ x: 3.12, y: .17, z: -1.54, scale: .53 * out(entry), rotation: .18 });
          if (linked) trail?.(out(span(u, .585, .86)), wakePath, out(span(u, .585, .666)) * (1 - ease(span(u, .81, .99))));
          else trail?.(p, glidePath, out(span(u, .12, .29)) * (1 - ease(span(u, .82, 1))));
          field?.(span(u, .82, 1) * .045);
          break;
        }
        case "connect": {
          const [[x1, y1, z1], [x2, y2, z2]] = directedPair ? pairPositions(view.layout, view.axis)
            : [[-2.6, 0, 0], [2.6, 0, 0]];
          hero({ x: x1, y: y1 + .25, z: z1, rotation: -.22, gather: gather(entry) });
          other?.({ x: x2, y: y2 + .24, z: z2, rotation: .28, gather: gather(span(u, .08, .39)) });
          // A depth composition leaves the signal above the near silhouette and brings it to the far side.
          const depth = directedPair && view.layout === "depth";
          const path = directedPair ? p => [mix(x1, x2, p),
            mix(y1 + (depth ? 2.70 : .72), y2 + (depth ? 1.28 : .72), p) + Math.sin(Math.PI * p) * .67,
            mix(z1, z2, p)] : streamPath;
          trail?.(span((u * 2.05) % 1, .05, .94), path, out(span(u, .20, .49)));
          break;
        }
        case "field": {
          const floor = stage?.({ form: from ? 1 : span(u, .02, .23), pulse: from ? 1 : span(u, .15, .51) }) || 0;
          field(from ? .045 + .955 * u : u);
          hero({ gather: from ? 1 : gather(entry * 1.8), y: floor + .13 + beat, rotation: turn, scale: .82 });
          break;
        }
        case "stack": {
          // The surface lifts first. The rising column drives the subject and stage, preserving contact.
          const height = columns(u);
          field?.(1, u < .025 ? -1 : paperFront(u) + 21 * ease(span(u, .20, .67)));
          const base = stage?.({ top: height }) || 0;
          hero({ y: height + base + .13, rotation: turn, scale: from ? .82 : .79 * out(span(u, .07, .36)) });
          break;
        }
        case "compare": {
          const [[x1, y1, z1], [x2, y2, z2]] = directedPair ? pairPositions(view.layout, view.axis)
            : [[-2.5, 0, 0], [2.55, 0, 0]];
          hero({ x: x1, y: y1 + .16, z: z1, rotation: -.11, gather: gather(entry) });
          other?.({ x: x2, y: y2 + .18, z: z2, rotation: .15, gather: gather(span(u, .08, .53)) });
          break;
        }
        case "grow":
        case "transform": {
          const change = ease(span(u, .31, .77));
          hero({ y: .15 + change * .29, rotation: turn - change * .8, gather: out(entry * 1.8),
            blast: action === "transform" ? change * .58 : 0, scale: 1 - change });
          other?.({ y: .18, rotation: change * .62 - .37, gather: change,
            scale: action === "grow" ? change * 1.52 : out(change) * 1.2 });
          break;
        }
        default: {
          const floor = stage?.({ form: span(u, .03, .30), pulse: span(u, .15, .71) }) || 0;
          const rising = action === "reveal" && shot.entry !== "present";
          hero({ y: floor + .22 + beat, rotation: turn, gather: rising ? span(u, 0, .14) : gather(entry), rising, scale: 1 });
          companions.forEach(({ at, entrance, place }, i) => {
            const [x, base, z] = companionPosition(i, viewport.narrow);
            const drop = entrance === "drop" ? dropPose(u, at, viewport.narrow ? 2.9 : 4.4) : null;
            place({ x, y: base + .04 + (drop?.y || 0), z, tilt: drop?.tilt, flatten: drop?.flatten,
              gather: entrance === "gather" ? out(span(u, at, at + .19)) : 1,
              scale: (drop?.visible || (!drop && u >= at)) ? out(span(u, at, at + .047)) : 0, rotation: i ? .27 : -.23 });
          });
          if (other) {
            const drop = span(u, .39, .49);
            other({ x: 2.8, y: .18 + (1 - drop ** 2) * 4.8, z: -.58, rotation: -.30 + (1 - drop) * 4,
              tilt: Math.sin(drop * Math.PI * 2) * .27, scale: .52 * out(span(u, .38, .44)) });
          }
        }
      }
    },
  };
}

let active = null;
let activeIndex = -1;

function continuousBoundary(index) {
  if (index <= 0 || index >= plan.shots.length) return "";
  const before = plan.shots[index - 1];
  const after = plan.shots[index];
  if (after.transition === "fade" || after.transition === "cut" || before.cameraPath || after.cameraPath) return "";
  if (after.transition !== "match" && (before.effects !== undefined || after.effects !== undefined)) return "";
  const sameSubject = JSON.stringify(before.subject) === JSON.stringify(after.subject);
  if (sameSubject && before.action === "reveal" && before.camera === "orbit" && after.action === "impact" && after.camera === "whip") return "same-target";
  if (before.action === "impact" && before.camera === "whip" && after.action === "fly" && after.camera === "follow"
    && JSON.stringify(before.result) === JSON.stringify(after.subject)) return "new-actor";
  if (sameSubject && before.action === "fly" && before.camera === "follow" && after.action === "field" && after.camera === "wide") return "same-stage";
  if (sameSubject && before.action === "field" && before.camera === "wide" && after.action === "stack" && after.camera === "low") return "paper-wall";
  return "";
}

const boundaries = plan.shots.map((_, index) => continuousBoundary(index));

// An authored continuous scene uses the same world, clock, floor and lighting as the built-in shots.
export function mountAuthoredScene(create) {
  label.style.setProperty("--label-size", Math.round(viewport.shortSide * .033) + "px");
  label.style.setProperty("--label-align", viewport.narrow ? "center" : "left");
  label.style.setProperty("--accent", palette.accent);
  const draw = create({ T, plan, viewport, scene, camera, cube, matrix, instanced, floorLight,
    caption(text, opacity) {
      if (label.textContent !== text) label.textContent = text;
      label.style.opacity = String(opacity);
    },
  });
  return time => {
    draw(time);
    renderWorld();
  };
}

export function paint(time) {
  const index = plan.shots.findIndex(shot => time < shot.end);
  const current = index < 0 ? plan.shots.length - 1 : index;
  const shot = plan.shots[current];
  if (activeIndex !== current) {
    if (active) {
      scene.remove(active.group);
      active.group.traverse(object => {
        if (object.isInstancedMesh) object.dispose();
        if (object.geometry && !ownGeometry.has(object.geometry)) object.geometry.dispose();
        object.material?.dispose();
      });
    }
    active = buildShot(shot, boundaries[current], boundaries[current + 1], plan.shots[current - 1], plan.shots[current + 1]);
    activeIndex = current;
    label.textContent = shot.label;
    const fontBase = Math.min(plan.width, viewport.shortSide * 1.5);
    label.style.setProperty("--label-size", `${Math.round(fontBase * (shot.label.length > 15 ? .026 : .038))}px`);
    label.style.setProperty("--label-align", viewport.narrow ? "center" : "left");
    label.style.setProperty("--accent", palette.accent);
  }
  const d = shot.end - shot.start;
  const u = clamp((time - shot.start) / d);
  const fade = Math.min(d * .12, .145);
  const incoming = current && shot.transition !== "cut" && !boundaries[current] ? 1 - ease((time - shot.start) / fade) : 0;
  const outgoing = current < plan.shots.length - 1 && plan.shots[current + 1].transition !== "cut" && !boundaries[current + 1]
    ? ease(1 - (shot.end - time) / fade) : 0;
  transition.style.opacity = String(Math.max(incoming, outgoing));
  label.style.opacity = String(shot.label ? out(span(u, .16, .34)) : 0);
  active.paint(u);
  renderWorld();
}

