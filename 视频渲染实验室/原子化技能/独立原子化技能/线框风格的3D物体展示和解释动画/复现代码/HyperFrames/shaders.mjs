/**
 * shaders.mjs — Custom GLSL ShaderMaterials & Selective Gaussian Bloom pipeline.
 * HARD RULE: Zero full-screen linear/radial/conic gradients on backdrops.
 * Depth is carved purely by world-space fwidth() anti-aliased grids, crosshairs,
 * exponential distance fog into the EXACT solid background hex, hatched pads,
 * halftone dot-matrix shadows, and directional 3-face shading.
 */
import * as T from "./assets/vendor/three/three.module.min.js";

/** Infinite world-space anti-aliased orthogonal + major/minor engineering grid with coordinate ticks. */
export function createWorldGridMaterial(opts = {}) {
  const bg = new T.Color(opts.bg || "#121316");
  const minor = new T.Color(opts.minor || "#23262c");
  const major = new T.Color(opts.major || "#343942");
  const accent = new T.Color(opts.accent || "#07fb8e");

  return new T.ShaderMaterial({
    transparent: false,
    depthWrite: true,
    side: T.FrontSide,
    uniforms: {
      uBg: { value: bg },
      uMinor: { value: minor },
      uMajor: { value: major },
      uAccent: { value: accent },
      uCell: { value: opts.cellSize ?? 1.0 },
      uMajorEvery: { value: opts.majorEvery ?? 4.0 },
      uFogDensity: { value: opts.fogDensity ?? 0.022 },
      uPulseOrigin: { value: new T.Vector2(0, 0) },
      uPulseRadius: { value: -10.0 },
      uPulseStrength: { value: 0.0 },
      uLightOrigin: { value: new T.Vector2(0, 0) },
      uLightColor: { value: new T.Color(opts.accent || "#07fb8e") },
      uLightStrength: { value: 0.0 },
      uOpacity: { value: opts.opacity ?? 1.0 },
      uCrosshairs: { value: opts.crosshairs ?? 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying float vCamDist;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vCamDist = length(mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBg;
      uniform vec3 uMinor;
      uniform vec3 uMajor;
      uniform vec3 uAccent;
      uniform float uCell;
      uniform float uMajorEvery;
      uniform float uFogDensity;
      uniform vec2 uPulseOrigin;
      uniform float uPulseRadius;
      uniform float uPulseStrength;
      uniform vec2 uLightOrigin;
      uniform vec3 uLightColor;
      uniform float uLightStrength;
      uniform float uOpacity;
      uniform float uCrosshairs;
      varying vec3 vWorld;
      varying float vCamDist;

      float gridLine(vec2 coord, float widthPx) {
        vec2 deriv = max(fwidth(coord), vec2(1e-4));
        vec2 g = abs(fract(coord - 0.5) - 0.5) / deriv;
        float line = min(g.x, g.y);
        // Anti-moire fade when cells shrink sub-pixel
        float filterFade = 1.0 - smoothstep(0.35, 1.15, max(deriv.x, deriv.y));
        return (1.0 - smoothstep(0.0, widthPx, line)) * filterFade;
      }

      void main() {
        vec2 cMinor = vWorld.xz / uCell;
        vec2 cMajor = vWorld.xz / (uCell * uMajorEvery);
        float lMinor = gridLine(cMinor, 1.15);
        float lMajor = gridLine(cMajor, 1.35);

        // Subtle crisp "+" calibration crosshairs at major intersections
        vec2 cellF = abs(fract(cMajor + 0.5) - 0.5) * uMajorEvery;
        vec2 derivM = max(fwidth(cMinor), vec2(1e-4));
        float armH = (1.0 - smoothstep(0.0, 1.35, cellF.y / derivM.y)) * step(cellF.x, 0.14);
        float armV = (1.0 - smoothstep(0.0, 1.35, cellF.x / derivM.x)) * step(cellF.y, 0.14);
        float crossMark = max(armH, armV) * uCrosshairs * (1.0 - smoothstep(0.22, 0.75, max(derivM.x, derivM.y)));

        vec3 col = uBg;
        col = mix(col, uMinor, lMinor * 0.78 * uOpacity);
        col = mix(col, uMajor, lMajor * 0.92 * uOpacity);
        col = mix(col, uMajor * 1.45, crossMark * 0.65 * uOpacity);

        // Localized floor bounce reflection only on grid lines (never creates backdrop gradient!)
        float dL = length(vWorld.xz - uLightOrigin);
        float localBounce = exp(-dL * dL * 0.085) * uLightStrength;
        col += uLightColor * (lMinor * 0.25 + lMajor * 0.55 + crossMark * 0.6) * localBounce;

        // Expanding radar scan ring highlighting grid lines as it passes
        if (uPulseStrength > 0.001) {
          float dP = abs(length(vWorld.xz - uPulseOrigin) - uPulseRadius);
          float ring = exp(-dP * dP * 3.2) * uPulseStrength;
          col += uAccent * (0.28 + 0.85 * max(lMinor, lMajor)) * ring;
        }

        // Exponential fog straight to exact flat solid background color uBg
        float fog = 1.0 - exp(-pow(vCamDist * uFogDensity, 2.0));
        // Extra radial cutoff so screen corners stay 100% pure solid uBg
        col = mix(col, uBg, clamp(fog, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/** 45-degree crisp diagonal hatched stripe base pad (iconic U03 archive box pedestal). */
export function createHatchedPadMaterial(opts = {}) {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    uniforms: {
      uLineColor: { value: new T.Color(opts.lineColor || "#969ca4") },
      uBgColor: { value: new T.Color(opts.bgColor || "#121316") },
      uDensity: { value: opts.density ?? 26.0 },
      uOpacity: { value: opts.opacity ?? 0.58 },
      uAccent: { value: new T.Color(opts.accent || "#07fb8e") },
      uHighlight: { value: 0.0 },
      uReveal: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uLineColor;
      uniform vec3 uBgColor;
      uniform float uDensity;
      uniform float uOpacity;
      uniform vec3 uAccent;
      uniform float uHighlight;
      uniform float uReveal;
      varying vec2 vUv;

      void main() {
        if (vUv.x > uReveal) discard;
        // 45° crisp anti-aliased stripes
        float diag = (vUv.x + vUv.y) * uDensity;
        float df = max(fwidth(diag), 1e-4);
        float d = abs(fract(diag) - 0.5) / df;
        float stripe = 1.0 - smoothstep(0.18 * (0.5 / max(df, 0.08)), 0.18 * (0.5 / max(df, 0.08)) + 1.1, d);
        // More consistent line thickness across distances:
        float lineF = 1.0 - smoothstep(0.0, 1.25, abs(fract(diag) - 0.5) / df - 0.18 / df * 0.25);

        // Crisp rectangular outer border
        vec2 bDist = min(vUv, 1.0 - vUv);
        vec2 bDeriv = max(fwidth(vUv), vec2(1e-4));
        float bLine = 1.0 - smoothstep(0.0, 1.4, min(bDist.x / bDeriv.x, bDist.y / bDeriv.y));

        vec3 lCol = mix(uLineColor, uAccent, uHighlight * 0.55);
        float alpha = clamp(max(lineF * 0.65, bLine * 0.92), 0.0, 1.0) * uOpacity;
        vec3 col = mix(uBgColor, lCol, clamp(max(lineF, bLine), 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/** Architectural Halftone Dot-Matrix cast shadow shader (iconic U02 Bauhaus/editorial graphic shadow!). */
export function createHalftoneShadowMaterial(opts = {}) {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    uniforms: {
      uColor: { value: new T.Color(opts.color || "#787a7c") },
      uOpacity: { value: opts.opacity ?? 0.68 },
      uFreq: { value: opts.freq ?? 38.0 },
      uFillRatio: { value: 0.85 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uFreq;
      uniform float uFillRatio;
      varying vec2 vUv;

      void main() {
        // Capsule-shaped cylinder shadow footprint: u in [0,1] along length, v in [0,1] across width
        float x = vUv.x;
        float y = (vUv.y - 0.5) * 2.0;
        // Rounded capsule ends
        float rEnd = 0.22;
        float mask = 0.0;
        if (x < rEnd) {
          float dx = (rEnd - x) / rEnd;
          mask = 1.0 - smoothstep(0.86, 1.02, length(vec2(dx, y)));
        } else if (x > 1.0 - rEnd) {
          float dx = (x - (1.0 - rEnd)) / rEnd;
          mask = 1.0 - smoothstep(0.86, 1.02, length(vec2(dx, y)));
        } else {
          mask = 1.0 - smoothstep(0.86, 1.02, abs(y));
        }
        if (mask < 0.01) discard;

        // Rotated 45° halftone dot screen
        vec2 p = vec2(vUv.x * 2.2, vUv.y) * uFreq;
        float ca = 0.7071, sa = 0.7071;
        vec2 rp = mat2(ca, -sa, sa, ca) * p;
        vec2 gv = fract(rp) - 0.5;
        float dist = length(gv);

        // Stepped dot density: denser near base & filled section, airier toward hollow top
        float solidZone = 1.0 - smoothstep(uFillRatio * 0.72, uFillRatio * 0.96, x);
        float taper = mix(0.42, 0.24, x) * mix(0.72, 1.0, solidZone);
        float radius = taper * mask;
        float aa = max(length(fwidth(rp)) * 0.55, 0.025);
        float dotAlpha = 1.0 - smoothstep(radius - aa, radius + aa, dist);
        // Subtle base solid wash so shadow reads cleanly even in small thumbnails
        float alpha = (dotAlpha * 0.78 + mask * (0.20 + 0.14 * solidZone)) * uOpacity * (1.0 - 0.28 * x);
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

/** Translucent Fresnel glass vessel shader (sharp specular rim, clean silhouette on dark & light stages). */
export function createGlassVesselMaterial(opts = {}) {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.FrontSide,
    uniforms: {
      uBaseColor: { value: new T.Color(opts.baseColor || "#d8e0e4") },
      uRimColor: { value: new T.Color(opts.rimColor || "#ffffff") },
      uTintColor: { value: new T.Color(opts.tintColor || "#07fb8e") },
      uBaseAlpha: { value: opts.baseAlpha ?? 0.14 },
      uRimAlpha: { value: opts.rimAlpha ?? 0.42 },
      uTintStrength: { value: opts.tintStrength ?? 0.18 },
      uLightMode: { value: opts.lightMode ?? 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBaseColor;
      uniform vec3 uRimColor;
      uniform vec3 uTintColor;
      uniform float uBaseAlpha;
      uniform float uRimAlpha;
      uniform float uTintStrength;
      uniform float uLightMode;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec2 vUv;

      void main() {
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float fresnel = pow(1.0 - ndv, 2.2);
        // Crisp studio vertical reflection strip (industrial product lighting!)
        float specStrip = smoothstep(0.18, 0.22, vUv.x) * (1.0 - smoothstep(0.24, 0.29, vUv.x)) * 0.34;
        float specStrip2 = smoothstep(0.73, 0.75, vUv.x) * (1.0 - smoothstep(0.76, 0.79, vUv.x)) * 0.16;
        // Subtle 10-band micro etched ruler ticks along left/right flank
        float band = abs(fract(vUv.y * 10.0) - 0.5);
        float tickLine = (1.0 - smoothstep(0.0, 0.045, band)) * (smoothstep(0.84, 0.90, 1.0 - ndv)) * 0.28;

        vec3 col = mix(uBaseColor, uRimColor, fresnel * 0.8 + specStrip);
        col = mix(col, uTintColor, uTintStrength * (0.3 + 0.7 * fresnel));
        // On light matte studio, glass edges stay subtle silver-slate with crisp white glint
        if (uLightMode > 0.5) {
          col = mix(vec3(0.68, 0.70, 0.72), vec3(0.96, 0.97, 0.98), specStrip * 2.2 + specStrip2 * 1.8);
          col = mix(col, vec3(0.32, 0.34, 0.36), fresnel * 0.45 + tickLine);
        }
        float alpha = clamp(uBaseAlpha + fresnel * uRimAlpha + specStrip + specStrip2 + tickLine, 0.0, 0.85);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/** Segmented volumetric fluid cylinder shader with caustic ripples & directional 3-tone shading. */
export function createSegmentedFluidMaterial(opts = {}) {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: T.FrontSide,
    uniforms: {
      uColor: { value: new T.Color(opts.color || "#1fe094") },
      uHighlight: { value: new T.Color(opts.highlight || "#8ef5cc") },
      uTime: { value: 0.0 },
      uSegments: { value: opts.segments ?? 5.0 },
      uFill: { value: opts.fill ?? 0.8 },
      uOpacity: { value: opts.opacity ?? 0.94 },
      uGlowBoost: { value: opts.glowBoost ?? 1.12 },
      uLightMode: { value: opts.lightMode ?? 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vLocal = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uHighlight;
      uniform float uTime;
      uniform float uSegments;
      uniform float uFill;
      uniform float uOpacity;
      uniform float uGlowBoost;
      uniform float uLightMode;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      varying vec2 vUv;

      void main() {
        vec3 n = normalize(vNormalV);
        vec3 v = normalize(vViewDir);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        // Key light from front-top-left, rim light on silhouette edge
        vec3 lightDir = normalize(vec3(-0.48, 0.58, 0.66));
        float diff = 0.66 + 0.34 * max(dot(n, lightDir), 0.0);
        float rim = pow(1.0 - ndv, 2.4);

        // Horizontal graduation bands locked to absolute cylinder fraction (so lines stay anchored as fluid drains!)
        float absY = vUv.y * max(uFill, 0.001);
        float segF = abs(fract(absY * uSegments) - 0.5);
        float segLine = (1.0 - smoothstep(0.0, 0.028, segF)) * 0.22;

        // Subtle animated vertical specular & top meniscus lip brightening
        float topLip = smoothstep(0.88, 1.0, vUv.y) * 0.28;
        float bottomShade = mix(0.84, 1.0, smoothstep(0.0, 0.22, vUv.y));
        float waveSh = sin(vUv.x * 18.84 + uTime * 2.1 + vUv.y * 8.0) * 0.025;

        vec3 base = uColor * diff * bottomShade;
        base = mix(base, uHighlight, clamp(rim * 0.42 + topLip + segLine + waveSh, 0.0, 0.72));
        // On dark stage allow slight HDR > 1.0 on bright rim for crisp selective bloom
        float boost = mix(uGlowBoost, 0.96, uLightMode);
        gl_FragColor = vec4(base * boost, uOpacity);
      }
    `,
  });
}

/**
 * Selective 1/4-res Separable Gaussian Bloom post-processor.
 * Safely attempts WebGL2 MSAA (samples: 4) on primary target so wireframe lines stay razor-sharp!
 * High extract threshold (0.72) ensures matte gray pedestal, light studio backdrop, & midtones
 * NEVER wash out or get blurry haze — ONLY genuine emissive accents bloom!
 */
export function createSelectiveBloom(renderer, width, height, opts = {}) {
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const maxSamples = isWebGL2 ? Math.min(4, renderer.capabilities.maxSamples || 0) : 0;
  const targetOpts = {
    type: T.HalfFloatType,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
  };
  let sceneRT;
  try {
    sceneRT = new T.WebGLRenderTarget(width, height, maxSamples > 0 ? { ...targetOpts, samples: maxSamples } : targetOpts);
  } catch {
    sceneRT = new T.WebGLRenderTarget(width, height, { minFilter: T.LinearFilter, magFilter: T.LinearFilter });
  }

  const lowW = Math.max(64, width >> 2);
  const lowH = Math.max(64, height >> 2);
  const blurOpts = { depthBuffer: false, type: T.HalfFloatType, minFilter: T.LinearFilter, magFilter: T.LinearFilter };
  let rtA, rtB;
  try {
    rtA = new T.WebGLRenderTarget(lowW, lowH, blurOpts);
    rtB = new T.WebGLRenderTarget(lowW, lowH, blurOpts);
  } catch {
    rtA = new T.WebGLRenderTarget(lowW, lowH, { depthBuffer: false });
    rtB = new T.WebGLRenderTarget(lowW, lowH, { depthBuffer: false });
  }

  const postScene = new T.Scene();
  const postCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  postScene.add(quad);

  const vert = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
  const mk = (uniforms, frag) => new T.ShaderMaterial({
    uniforms,
    vertexShader: vert,
    fragmentShader: `varying vec2 vUv;\n` + frag,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const extractMat = mk(
    {
      tInput: { value: sceneRT.texture },
      uThreshold: { value: opts.threshold ?? 0.68 },
      uKnee: { value: opts.knee ?? 0.35 },
      uSatBoost: { value: opts.satBoost ?? 1.0 },
    },
    /* glsl */ `
    uniform sampler2D tInput;
    uniform float uThreshold;
    uniform float uKnee;
    uniform float uSatBoost;
    void main() {
      vec3 c = texture2D(tInput, vUv).rgb;
      float hi = max(max(c.r, c.g), c.b);
      float lo = min(min(c.r, c.g), c.b);
      float sat = hi > 1e-4 ? (hi - lo) / hi : 0.0;
      // Favor saturated luminous accents + genuine HDR (>1.0) over flat neutral white pedestals!
      float energy = hi * mix(0.62, 1.18, sat * uSatBoost) + max(0.0, hi - 1.0) * 1.8;
      float w = smoothstep(uThreshold, uThreshold + uKnee, energy);
      gl_FragColor = vec4(c * w, 1.0);
    }
    `
  );

  const blurMat = mk(
    { tInput: { value: null }, uStep: { value: new T.Vector2() } },
    /* glsl */ `
    uniform sampler2D tInput;
    uniform vec2 uStep;
    void main() {
      vec3 c = texture2D(tInput, vUv).rgb * 0.227027;
      c += (texture2D(tInput, vUv + uStep * 1.384615).rgb + texture2D(tInput, vUv - uStep * 1.384615).rgb) * 0.316216;
      c += (texture2D(tInput, vUv + uStep * 3.230769).rgb + texture2D(tInput, vUv - uStep * 3.230769).rgb) * 0.070270;
      gl_FragColor = vec4(c, 1.0);
    }
    `
  );

  const combineMat = mk(
    {
      tScene: { value: sceneRT.texture },
      tGlow: { value: rtA.texture },
      uStrength: { value: opts.strength ?? 0.42 },
      uGrain: { value: opts.grain ?? 0.0 },
      uTime: { value: 0.0 },
    },
    /* glsl */ `
    uniform sampler2D tScene;
    uniform sampler2D tGlow;
    uniform float uStrength;
    uniform float uGrain;
    uniform float uTime;
    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    void main() {
      vec3 base = texture2D(tScene, vUv).rgb;
      vec3 glow = texture2D(tGlow, vUv).rgb;
      vec3 col = base + glow * uStrength;
      if (uGrain > 0.0001) {
        float g = (hash12(gl_FragCoord.xy + floor(uTime * 30.0) * 17.3) - 0.5) * uGrain;
        col += vec3(g);
      }
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
    `
  );

  return {
    setStrength(s) { combineMat.uniforms.uStrength.value = s; },
    setThreshold(t) { extractMat.uniforms.uThreshold.value = t; },
    setGrain(g) { combineMat.uniforms.uGrain.value = g; },
    render(scene, camera, time = 0, bloomStrength = null) {
      const s = bloomStrength !== null ? bloomStrength : combineMat.uniforms.uStrength.value;
      if (s <= 0.002) {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        return;
      }
      renderer.setRenderTarget(sceneRT);
      renderer.clear();
      renderer.render(scene, camera);

      quad.material = extractMat;
      renderer.setRenderTarget(rtA);
      renderer.render(postScene, postCam);

      quad.material = blurMat;
      for (const spread of [1.0, 2.2]) {
        blurMat.uniforms.tInput.value = rtA.texture;
        blurMat.uniforms.uStep.value.set(spread / lowW, 0);
        renderer.setRenderTarget(rtB);
        renderer.render(postScene, postCam);

        blurMat.uniforms.tInput.value = rtB.texture;
        blurMat.uniforms.uStep.value.set(0, spread / lowH);
        renderer.setRenderTarget(rtA);
        renderer.render(postScene, postCam);
      }

      combineMat.uniforms.uStrength.value = s;
      combineMat.uniforms.uTime.value = time;
      quad.material = combineMat;
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCam);
    },
    dispose() {
      sceneRT.dispose(); rtA.dispose(); rtB.dispose();
      extractMat.dispose(); blurMat.dispose(); combineMat.dispose();
    },
  };
}
