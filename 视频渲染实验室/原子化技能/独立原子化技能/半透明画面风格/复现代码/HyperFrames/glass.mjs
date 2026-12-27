import * as T from "./assets/vendor/three/three.module.min.js";

/**
 * Real Multi-Pass Optical Frosted Glass Pipeline (WebGL2)
 * - Pass 1: Render background architecture (pure solid matte paper + fwidth() drafting grid
 *           + giant recessed watermark + recessed tracks) into bgRT.
 * - Pass 2: 3-stage separable Kawase/Gaussian blur -> blurTex (true optical frosting!).
 * - Pass 3: Render complete scene (bgScene + mainScene frosted slabs sampling blurTex
 *           in screen space with refraction + specular bevel + crisp 2x HiDPI ink!).
 * Strictly ZERO full-screen gradient / ZERO vignette!
 */
export function createFrostedPipeline(renderer, width, height, palette) {
  const bgRT = new T.WebGLRenderTarget(width, height, {
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
    depthBuffer: true,
  });

  const w2 = Math.max(128, width >> 1);
  const h2 = Math.max(128, height >> 1);
  const w4 = Math.max(64, width >> 2);
  const h4 = Math.max(64, height >> 2);

  const blurA = new T.WebGLRenderTarget(w2, h2, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false });
  const blurB = new T.WebGLRenderTarget(w2, h2, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false });
  const blurC = new T.WebGLRenderTarget(w4, h4, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false });
  const blurD = new T.WebGLRenderTarget(w4, h4, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false });

  const postScene = new T.Scene();
  const postCam = new T.Camera();
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  postScene.add(quad);

  const vs = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
  const blurMat = new T.ShaderMaterial({
    uniforms: {
      tIn: { value: null },
      uStep: { value: new T.Vector2(1 / w2, 0) },
    },
    vertexShader: vs,
    depthTest: false,
    depthWrite: false,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D tIn;
      uniform vec2 uStep;
      void main() {
        vec4 c = texture2D(tIn, vUv) * 0.204164;
        c += (texture2D(tIn, clamp(vUv + uStep * 1.407333, 0.002, 0.998)) +
              texture2D(tIn, clamp(vUv - uStep * 1.407333, 0.002, 0.998))) * 0.304005;
        c += (texture2D(tIn, clamp(vUv + uStep * 3.294215, 0.002, 0.998)) +
              texture2D(tIn, clamp(vUv - uStep * 3.294215, 0.002, 0.998))) * 0.093913;
        gl_FragColor = c;
      }
    `,
  });

  const bgColor = new T.Color(palette.bg);
  const resolution = new T.Vector2(width, height);

  function renderFrosted(bgScene, fgScene, camera) {
    renderer.setClearColor(bgColor, 1);

    // 1. Capture background layer into bgRT
    renderer.setRenderTarget(bgRT);
    renderer.clear(true, true, false);
    renderer.render(bgScene, camera);

    // 2. Separable multi-pass optical frost blur (half-res -> quarter-res -> smooth frost)
    quad.material = blurMat;
    blurMat.uniforms.tIn.value = bgRT.texture;
    blurMat.uniforms.uStep.value.set(1.6 / w2, 0);
    renderer.setRenderTarget(blurA);
    renderer.render(postScene, postCam);

    blurMat.uniforms.tIn.value = blurA.texture;
    blurMat.uniforms.uStep.value.set(0, 1.6 / h2);
    renderer.setRenderTarget(blurB);
    renderer.render(postScene, postCam);

    blurMat.uniforms.tIn.value = blurB.texture;
    blurMat.uniforms.uStep.value.set(2.1 / w4, 0);
    renderer.setRenderTarget(blurC);
    renderer.render(postScene, postCam);

    blurMat.uniforms.tIn.value = blurC.texture;
    blurMat.uniforms.uStep.value.set(0, 2.1 / h4);
    renderer.setRenderTarget(blurD);
    renderer.render(postScene, postCam);

    // 3. Final composite to screen (background sharp + foreground optical frosted slabs!)
    renderer.setRenderTarget(null);
    renderer.clear(true, true, false);
    renderer.render(bgScene, camera);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(fgScene, camera);
    renderer.autoClear = true;
  }

  return {
    blurTex: blurD.texture,
    bgTex: bgRT.texture,
    resolution,
    renderFrosted,
  };
}

/**
 * Pure Solid Non-Gradient Architectural Matte Paper Stage
 * Uses world-space fwidth() anti-aliased hairline drafting grid + micro crosshair ticks
 * + ultra-subtle zero-mean architectural paper fiber grain (4-corner luminance diff < 1.0!).
 */
export function createArchitecturalStage(palette, opts = {}) {
  const size = opts.size ?? 84;
  const gridStep = opts.gridStep ?? 1.25;
  const z = opts.z ?? -2.2;
  const style = opts.gridStyle ?? "architectural_cross"; // "architectural_cross" | "dot_matrix" | "clean_hairline"

  const mat = new T.ShaderMaterial({
    uniforms: {
      uBg: { value: new T.Color(palette.bg) },
      uGrid: { value: new T.Color(palette.gridLine) },
      uTick: { value: new T.Color(palette.gridTick) },
      uStep: { value: gridStep },
      uGridOpacity: { value: opts.gridOpacity ?? (palette.isDark ? 0.55 : 0.62) },
      uMode: { value: style === "dot_matrix" ? 1 : (style === "clean_hairline" ? 2 : 0) },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      varying vec3 vWorld;
      uniform vec3 uBg;
      uniform vec3 uGrid;
      uniform vec3 uTick;
      uniform float uStep;
      uniform float uGridOpacity;
      uniform int uMode;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        vec2 coord = vWorld.xy / uStep;
        vec2 fw = max(fwidth(coord), vec2(0.0008));
        vec2 g = abs(fract(coord - 0.5) - 0.5) / fw;
        float line = 1.0 - min(min(g.x, g.y), 1.0);

        // Major 4x4 drafting lines
        vec2 mCoord = vWorld.xy / (uStep * 4.0);
        vec2 mFw = max(fwidth(mCoord), vec2(0.0008));
        vec2 mg = abs(fract(mCoord - 0.5) - 0.5) / mFw;
        float majorLine = 1.0 - min(min(mg.x, mg.y), 1.0);

        // Precision crosshair ticks at intersections
        vec2 cell = fract(coord + 0.5) - 0.5;
        float tickX = smoothstep(0.08, 0.015, abs(cell.y)) * smoothstep(0.11, 0.04, abs(cell.x));
        float tickY = smoothstep(0.08, 0.015, abs(cell.x)) * smoothstep(0.11, 0.04, abs(cell.y));
        float crossTick = max(tickX, tickY);
        float dotMark = smoothstep(0.045, 0.018, length(cell));

        vec3 col = uBg;
        if (uMode == 0) {
          col = mix(col, uGrid, line * 0.34 * uGridOpacity);
          col = mix(col, uTick, majorLine * 0.42 * uGridOpacity);
          col = mix(col, uTick, crossTick * 0.28 * uGridOpacity);
        } else if (uMode == 1) {
          col = mix(col, uTick, dotMark * 0.65 * uGridOpacity);
          col = mix(col, uGrid, majorLine * 0.26 * uGridOpacity);
        } else {
          col = mix(col, uGrid, line * 0.45 * uGridOpacity);
        }

        // Ultra-subtle zero-mean tactile paper fiber grain (strictly preserves uniform corners!)
        float grain = (hash12(floor(gl_FragCoord.xy)) - 0.5) * 0.007;
        col += vec3(grain);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: true,
  });

  const mesh = new T.Mesh(new T.PlaneGeometry(size, size), mat);
  mesh.position.set(0, 0, z);
  return mesh;
}

/**
 * Giant Recessed Background Watermark Typography (Z = -1.55)
 * Floats cleanly on the architectural stage behind frosted glass panels so real optical
 * refraction and Z-parallax are immediately visible!
 */
export function createGiantWatermark(text, palette, opts = {}) {
  const repeat = opts.repeat ?? false;
  const w = opts.width ?? 16.5;
  const h = opts.height ?? 5.6;
  const c = document.createElement("canvas");
  c.width = 2048;
  c.height = Math.round(2048 * (h / w));
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);

  ctx.fillStyle = opts.color || palette.watermark;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fontFamily = '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';

  if (repeat) {
    const fontSize = Math.round(c.height * 0.44);
    ctx.font = `900 ${fontSize}px ${fontFamily}`;
    const cols = 4;
    const stepX = c.width / cols;
    for (let i = 0; i < cols; i++) {
      ctx.fillText(text, stepX * (i + 0.5), c.height * 0.52);
    }
  } else {
    const len = Math.max(2, [...text].length);
    const fontSize = Math.min(Math.round(c.height * 0.78), Math.round((c.width * 0.88) / (len * 0.92)));
    ctx.font = `900 ${fontSize}px ${fontFamily}`;
    ctx.fillText(text, c.width * 0.5, c.height * 0.52);
  }

  const tex = new T.CanvasTexture(c);
  tex.anisotropy = 4;
  tex.colorSpace = T.SRGBColorSpace;
  tex.needsUpdate = true;

  const mat = new T.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: opts.opacity ?? palette.watermarkAlpha,
    depthWrite: false,
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(w, h), mat);
  mesh.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? -1.55);
  return { mesh, material: mat, texture: tex };
}

/**
 * Custom Optical Frosted Glass ShaderMaterial
 * - Samples screen-space blurred backdrop texture (blurTex) with subtle refraction
 * - Renders crisp SDF rounded corners + top-left specular glass bevel + bottom-right rim
 * - Supports live diagonal specular glass sheen (uSheenPos)
 * - Supports single-shader dual-texture laser scanline wipe (uScanActive, uScanPos, tAlt)
 */
export function createFrostedGlassMaterial(blurTex, contentTex, palette, opts = {}) {
  const aspect = (opts.width ?? 4) / Math.max(0.01, opts.height ?? 2.4);
  const tintCol = new T.Color(opts.tint || palette.glassTint);
  const edgeLight = new T.Color(opts.edgeLight || palette.glassEdgeLight);
  const edgeDark = new T.Color(opts.edgeDark || palette.glassEdgeDark);
  const glowCol = new T.Color(opts.glowColor || palette.accent);
  const scanCol = new T.Color(opts.scanColor || palette.accentGlow);

  const dummyTex = contentTex || new T.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);

  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: opts.depthWrite ?? false,
    side: T.FrontSide,
    uniforms: {
      tBlur: { value: blurTex },
      tContent: { value: contentTex || dummyTex },
      tAlt: { value: opts.altTex || contentTex || dummyTex },
      uRes: { value: opts.resolution || new T.Vector2(1920, 1080) },
      uAspect: { value: aspect },
      uRadius: { value: opts.radius ?? 0.085 },
      uTint: { value: tintCol },
      uTintAlpha: { value: opts.tintAlpha ?? palette.glassAlpha },
      uEdgeLight: { value: edgeLight },
      uEdgeDark: { value: edgeDark },
      uOpacity: { value: opts.opacity ?? 1.0 },
      uFrostStrength: { value: opts.frostStrength ?? 1.0 },
      uRefract: { value: opts.refract ?? 0.008 },
      uSheenPos: { value: opts.sheenPos ?? -1.5 },
      uSheenAmp: { value: opts.sheenAmp ?? (palette.isDark ? 0.14 : 0.24) },
      uGlow: { value: opts.glow ?? 0.0 },
      uGlowColor: { value: glowCol },
      uScanActive: { value: opts.scanActive ?? 0.0 },
      uScanPos: { value: opts.scanPos ?? -0.2 },
      uScanColor: { value: scanCol },
      uContentAlpha: { value: opts.contentAlpha ?? 1.0 },
      uSolidMode: { value: opts.solidMode ?? 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      void main() {
        vUv = uv;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      uniform sampler2D tBlur;
      uniform sampler2D tContent;
      uniform sampler2D tAlt;
      uniform vec2 uRes;
      uniform float uAspect;
      uniform float uRadius;
      uniform vec3 uTint;
      uniform float uTintAlpha;
      uniform vec3 uEdgeLight;
      uniform vec3 uEdgeDark;
      uniform float uOpacity;
      uniform float uFrostStrength;
      uniform float uRefract;
      uniform float uSheenPos;
      uniform float uSheenAmp;
      uniform float uGlow;
      uniform vec3 uGlowColor;
      uniform float uScanActive;
      uniform float uScanPos;
      uniform vec3 uScanColor;
      uniform float uContentAlpha;
      uniform float uSolidMode;

      float sdRoundBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + r;
        return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
      }

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
        vec2 halfSize = vec2(uAspect * 0.5, 0.5);
        float r = min(uRadius, min(halfSize.x, halfSize.y) * 0.96);
        float d = sdRoundBox(p, halfSize - 0.004, r);

        float aa = max(fwidth(d), 0.0025);
        float mask = 1.0 - smoothstep(-aa, aa, d);
        if (mask < 0.004 || uOpacity < 0.004) discard;

        // Screen-space optical frosted backdrop sample with subtle edge refraction
        vec2 sUv = gl_FragCoord.xy / max(uRes, vec2(1.0));
        vec2 edgeDir = normalize(p + vec2(1e-4));
        float edgeBend = smoothstep(-0.14, 0.0, d);
        vec2 refrUv = clamp(sUv + edgeDir * edgeBend * uRefract + vNormalView.xy * 0.006, 0.003, 0.997);
        vec3 bgFrost = texture2D(tBlur, refrUv).rgb;

        // Frosted crystalline micro-grain (tactile acrylic sandblast)
        float frostNoise = (hash12(floor(gl_FragCoord.xy * 0.85)) - 0.5) * 0.018 * uFrostStrength;
        vec3 glassBase = mix(bgFrost, uTint, uTintAlpha) + vec3(frostNoise);
        glassBase = mix(glassBase, uTint, uSolidMode);

        // Diagonal specular sheen glide across frosted glass
        float diag = (vUv.x * 0.78 + vUv.y * 0.45);
        float sheenBand = exp(-pow((diag - uSheenPos) * 7.5, 2.0)) * uSheenAmp;
        glassBase += vec3(sheenBand);

        // Foreground crisp 2x HiDPI content (plus optional laser scan wipe!)
        vec4 cA = texture2D(tContent, vUv);
        vec4 cB = texture2D(tAlt, vUv);
        float scanMask = step(vUv.y, uScanPos);
        vec4 content = mix(cA, mix(cA, cB, scanMask), uScanActive);

        // Luminous laser scan bar right at vUv.y == uScanPos
        float scanDist = abs(vUv.y - uScanPos);
        float scanCore = exp(-pow(scanDist * 72.0, 2.0)) * uScanActive;
        float scanHalo = exp(-pow(scanDist * 14.0, 2.0)) * uScanActive * 0.42;

        // Composite crisp ink over optical glass
        vec3 col = mix(glassBase, content.rgb, content.a * uContentAlpha);
        col += uScanColor * (scanCore * 0.85 + scanHalo * 0.55);

        // Crisp physical top-left specular bevel & bottom-right hairline border
        float borderBand = smoothstep(-0.022, -0.004, d) * (1.0 - smoothstep(-0.004, 0.005, d));
        float topLeftBias = smoothstep(-0.4, 0.55, -p.x / max(0.01, halfSize.x) * 0.55 + p.y / max(0.01, halfSize.y) * 0.85);
        vec3 bevelCol = mix(uEdgeDark, uEdgeLight, topLeftBias);
        col = mix(col, bevelCol, borderBand * 0.88);

        // Inner frosted rim highlight (gives physical glass thickness feel)
        float innerRim = smoothstep(-0.048, -0.014, d) * (1.0 - smoothstep(-0.014, -0.004, d));
        col += uEdgeLight * innerRim * 0.14 * topLeftBias;

        // Optional active focus glow rim
        float glowRim = smoothstep(-0.036, -0.002, d) * uGlow;
        col = mix(col, uGlowColor, clamp(glowRim * 0.92, 0.0, 0.95));

        gl_FragColor = vec4(col, mask * uOpacity);
      }
    `,
  });
}

/**
 * Localized Analytical Rounded-Rectangle Elevation Shadow (NO full-screen CSS gradients!)
 * Softness and opacity scale dynamically with the card's Z-height above the paper plane.
 */
export function createSoftShadowMaterial(palette, opts = {}) {
  const aspect = (opts.width ?? 4) / Math.max(0.01, opts.height ?? 2.4);
  const [sr, sg, sb] = palette.shadowColor;
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uAspect: { value: aspect },
      uRadius: { value: opts.radius ?? 0.09 },
      uSoftness: { value: opts.softness ?? 0.22 },
      uOpacity: { value: opts.opacity ?? palette.shadowOpacity },
      uColor: { value: new T.Color(sr / 255, sg / 255, sb / 255) },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uAspect;
      uniform float uRadius;
      uniform float uSoftness;
      uniform float uOpacity;
      uniform vec3 uColor;

      float sdRoundBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + r;
        return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
      }

      void main() {
        vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
        // Inner core box sits inside padded shadow plane so fade reaches 0 cleanly before edges
        vec2 b = vec2(uAspect * 0.36, 0.36);
        float d = sdRoundBox(p, b, min(uRadius, 0.24));
        float sh = 1.0 - smoothstep(-0.04, uSoftness, d);
        sh = sh * sh;
        if (sh * uOpacity < 0.002) discard;
        gl_FragColor = vec4(uColor, sh * uOpacity);
      }
    `,
  });
}

/**
 * Create a rounded-rectangle 3D extruded acrylic side rim geometry so tilted cards
 * show real physical glass thickness!
 */
function buildAcrylicEdgeGeometry(w, h, r, depth) {
  const shape = new T.Shape();
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cr = Math.min(r, hw * 0.45, hh * 0.45);
  shape.moveTo(-hw + cr, -hh);
  shape.lineTo(hw - cr, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  shape.lineTo(hw, hh - cr);
  shape.quadraticCurveTo(hw, hh, hw - cr, hh);
  shape.lineTo(-hw + cr, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  shape.lineTo(-hw, -hh + cr);
  shape.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);

  const geo = new T.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 14,
  });
  geo.translate(0, 0, -depth);
  return geo;
}

/**
 * Full 3D Tactile Frosted Acrylic Slab (Hero Unit of 半透明画面风格!)
 * Includes:
 * 1. Dynamic Z-coupled ground elevation shadow
 * 2. Real extruded physical translucent glass thickness rim
 * 3. Optical frosted glass front face with live Kawase backdrop refraction + crisp HiDPI ink
 * 4. Independent non-mirrored frosted back face
 */
export function createGlassSlab(blurTex, contentTex, palette, opts = {}) {
  const width = opts.width ?? 4.2;
  const height = opts.height ?? 2.6;
  const thickness = opts.thickness ?? 0.055;
  const radius = opts.radius ?? 0.085;
  const group = new T.Group();

  // 1. Volumetric Z-coupled elevation shadow
  const shadowPad = 1.38;
  const shadowMat = createSoftShadowMaterial(palette, {
    width: width * shadowPad,
    height: height * shadowPad,
    radius: radius * 0.85,
    softness: 0.20,
    opacity: opts.shadowOpacity ?? palette.shadowOpacity,
  });
  const shadowMesh = new T.Mesh(new T.PlaneGeometry(width * shadowPad, height * shadowPad), shadowMat);
  shadowMesh.position.set(0.08, -0.14, -thickness - 0.12);
  shadowMesh.renderOrder = 1;
  group.add(shadowMesh);

  // 2. Physical acrylic edge thickness
  const sideGeo = buildAcrylicEdgeGeometry(width * 0.996, height * 0.996, radius * height, thickness);
  const sideMat = new T.MeshBasicMaterial({
    color: new T.Color(opts.sideColor || palette.glassSide),
    transparent: true,
    opacity: (opts.opacity ?? 1.0) * (opts.solidMode ? 0.92 : 0.48),
    depthWrite: false,
  });
  const sideMesh = new T.Mesh(sideGeo, sideMat);
  sideMesh.position.z = -0.002;
  sideMesh.renderOrder = 2;
  group.add(sideMesh);

  // 3. Independent matte frosted back face (prevents reverse mirrored text when orbiting!)
  const backMat = new T.MeshBasicMaterial({
    color: new T.Color(opts.tint || palette.glassNestedTint),
    transparent: true,
    opacity: (opts.opacity ?? 1.0) * 0.72,
    depthWrite: false,
  });
  const backMesh = new T.Mesh(new T.PlaneGeometry(width * 0.99, height * 0.99), backMat);
  backMesh.position.z = -thickness - 0.002;
  backMesh.rotation.y = Math.PI;
  backMesh.renderOrder = 2;
  group.add(backMesh);

  // 4. Hero Optical Frosted Glass Front Face
  const frontMat = createFrostedGlassMaterial(blurTex, contentTex, palette, {
    ...opts,
    width,
    height,
    radius,
  });
  const frontMesh = new T.Mesh(new T.PlaneGeometry(width, height), frontMat);
  frontMesh.position.z = 0.002;
  frontMesh.renderOrder = opts.renderOrder ?? 4;
  group.add(frontMesh);

  const baseShadowOp = opts.shadowOpacity ?? palette.shadowOpacity;

  function setState({ opacity = 1, glow = 0, sheen = -1.5, elevation = 0.3, scanPos = -0.2, scanActive = 0 } = {}) {
    frontMat.uniforms.uOpacity.value = opacity;
    frontMat.uniforms.uGlow.value = glow;
    frontMat.uniforms.uSheenPos.value = sheen;
    frontMat.uniforms.uScanPos.value = scanPos;
    frontMat.uniforms.uScanActive.value = scanActive;
    sideMat.opacity = opacity * (opts.solidMode ? 0.92 : 0.48);
    backMat.opacity = opacity * 0.70;
    // Physically couple shadow softness, offset, and opacity to elevation height!
    const hFactor = Math.max(0.05, elevation);
    shadowMesh.position.set(0.05 + hFactor * 0.14, -(0.07 + hFactor * 0.22), -thickness - Math.min(0.45, 0.08 + hFactor * 0.22));
    shadowMat.uniforms.uSoftness.value = 0.14 + Math.min(0.28, hFactor * 0.16);
    shadowMat.uniforms.uOpacity.value = opacity * baseShadowOp * Math.max(0.45, 1.15 - hFactor * 0.28);
    group.visible = opacity > 0.005;
  }

  return { group, frontMat, shadowMat, sideMat, frontMesh, shadowMesh, setState, width, height };
}
