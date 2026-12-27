/**
 * shaders.mjs — 6 Procedural Anti-Aliased GLSL Printmaking/Engraving Materials,
 * World-Light-Locked Halftone Hero Sphere, 45° Architectural Hatched Cast Shadows,
 * and Anti-Aliased Blueprint Drafting Ground Grid.
 */
import * as THREE from "./assets/vendor/three/three.module.min.js";
import { hexToRgbArray } from "./palettes.mjs";

export const MATERIAL_MODES = {
  halftone: 0,
  matte_ink: 1,
  arch_grid: 2,
  engraved_lines: 3,
  radial_etch: 4,
  stipple_stone: 5,
};

const LIGHT_DIR = new THREE.Vector3(-0.62, 0.72, 0.56).normalize();
const HERO_CRESCENT_LIGHT = new THREE.Vector3(-0.76, 0.68, 0.14).normalize();

function rgbVec3(hex) {
  const [r, g, b] = hexToRgbArray(hex);
  return new THREE.Vector3(r, g, b);
}

/**
 * 1. Hero Concept Sphere Material
 * - World-space directional 45° halftone dot-screen shading (stays locked to upper-left key light during 360° Y-spin!)
 * - Curved equirectangular surface typography overlay
 * - Crisp ink rim contour
 */
export function createHeroSphereMaterial(palette, labelTexture = null, opts = {}) {
  const darkBase = palette.isDark ? rgbVec3("#ebebe8") : rgbVec3(palette.ink);
  const lightDot = palette.isDark ? rgbVec3("#18191c") : rgbVec3(palette.bg);
  const textCol = palette.isDark ? rgbVec3("#141517") : rgbVec3("#fafaf7");

  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      uInkColor: { value: darkBase },
      uLightColor: { value: lightDot },
      uTextColor: { value: textCol },
      uLightDir: { value: HERO_CRESCENT_LIGHT.clone() },
      uLabelTex: { value: labelTexture },
      uHasLabel: { value: labelTexture ? 1.0 : 0.0 },
      uDotScale: { value: opts.dotScale ?? 26.0 },
      uOpacity: { value: 1.0 },
      uAccentMix: { value: 0.0 },
      uAccentColor: { value: rgbVec3(palette.accents.vermilion) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 vp = viewMatrix * wp;
        vViewPos = vp.xyz;
        gl_Position = projectionMatrix * vp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uInkColor;
      uniform vec3 uLightColor;
      uniform vec3 uTextColor;
      uniform vec3 uLightDir;
      uniform sampler2D uLabelTex;
      uniform float uHasLabel;
      uniform float uDotScale;
      uniform float uOpacity;
      uniform float uAccentMix;
      uniform vec3 uAccentColor;

      varying vec3 vWorldNormal;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uLightDir);

        // Directional illumination sculpted into an upper-left halftone crescent (~32% arc)
        // leaving ~68% deep velvet ink across the front-center & lower-right for razor-sharp white typography!
        float ndl = dot(N, L);
        float lightBand = smoothstep(0.28, 0.94, ndl);

        // Stable view-aligned 45° rotated halftone dot grid locked to world key light during Y-spin
        vec2 sc = (vViewPos.xy / max(0.8, -vViewPos.z)) * uDotScale * 4.4;
        float ca = 0.70710678;
        vec2 rot = vec2(sc.x * ca - sc.y * ca, sc.x * ca + sc.y * ca);
        vec2 cell = fract(rot) - 0.5;
        float dist = length(cell);
        float fw = max(fwidth(dist), 0.015);

        // Light dots expand cleanly along upper-left crescent, dissolving smoothly into deep ink
        float dotRadius = sqrt(clamp(lightBand * 1.08, 0.0, 0.92)) * 0.54;
        float isLight = 1.0 - smoothstep(dotRadius - fw, dotRadius + fw, dist);
        isLight = mix(isLight, 1.0, smoothstep(0.90, 0.98, ndl));

        vec3 baseCol = mix(uInkColor, uLightColor, isLight * 0.92);

        // Crisp subtle ink rim outline so bright upper-left crescent separates cleanly from warm paper bg
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float rim = 1.0 - smoothstep(0.08, 0.22, ndv);
        baseCol = mix(baseCol, uInkColor, rim * 0.85);

        // Subtle accent pulse on impact/spin if desired
        baseCol = mix(baseCol, uAccentColor, uAccentMix * rim * 0.45);

        // Curved front-hemisphere typography from equirectangular CanvasTexture
        if (uHasLabel > 0.5) {
          vec4 lbl = texture2D(uLabelTex, vUv);
          // Use lbl.rgb as backing + crisp foreground encoded in alpha/luminance
          baseCol = mix(baseCol, lbl.rgb, lbl.a);
        }

        gl_FragColor = vec4(baseCol, uOpacity);
      }
    `,
  });
}

/**
 * 2. Unified 6-Mode Procedural Printmaking / Engraving Shader with Bottom-to-Top Material Sweep!
 * - When uReveal = 0.0 -> Clean opaque paper-white hidden-line technical 3D solid + crisp ink rim contour
 * - As uReveal sweeps 0.0 -> 1.0 -> Horizontal crisp ink scanline ascends from uMinY to uMaxY,
 *   transforming white technical lineart into rich tactile printmaking texture!
 */
export function createPrintMaterial(modeName, palette, opts = {}) {
  const mode = typeof modeName === "number" ? modeName : (MATERIAL_MODES[modeName] ?? 0);
  const inkCol = rgbVec3(palette.ink);
  const paperCol = rgbVec3(palette.surface);
  const lineCol = rgbVec3(palette.line);
  const accentCol = rgbVec3(palette.accents[opts.accent] || palette.ink);

  return new THREE.ShaderMaterial({
    transparent: true,
    polygonOffset: true,
    polygonOffsetFactor: 1.0,
    polygonOffsetUnits: 1.0,
    uniforms: {
      uMode: { value: mode },
      uInkColor: { value: inkCol },
      uPaperColor: { value: paperCol },
      uLineColor: { value: lineCol },
      uAccentColor: { value: accentCol },
      uAccentTint: { value: opts.accentTint ?? 0.0 },
      uLightDir: { value: LIGHT_DIR.clone() },
      uReveal: { value: opts.reveal ?? 1.0 },
      uMinY: { value: opts.minY ?? -0.6 },
      uMaxY: { value: opts.maxY ?? 0.6 },
      uScale: { value: opts.patternScale ?? 1.0 },
      uOpacity: { value: 1.0 },
      uRimStrength: { value: opts.rimStrength ?? 0.92 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vLocalPos;
      varying vec3 vLocalNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vLocalPos = position;
        vLocalNormal = normalize(normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 vp = viewMatrix * wp;
        vViewPos = vp.xyz;
        gl_Position = projectionMatrix * vp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform int uMode;
      uniform vec3 uInkColor;
      uniform vec3 uPaperColor;
      uniform vec3 uLineColor;
      uniform vec3 uAccentColor;
      uniform float uAccentTint;
      uniform vec3 uLightDir;
      uniform float uReveal;
      uniform float uMinY;
      uniform float uMaxY;
      uniform float uScale;
      uniform float uOpacity;
      uniform float uRimStrength;

      varying vec3 vWorldNormal;
      varying vec3 vLocalPos;
      varying vec3 vLocalNormal;
      varying vec3 vWorldPos;
      varying vec3 vViewPos;
      varying vec2 vUv;

      float triplanarGrid(vec3 p, vec3 n, float freq, float thickness) {
        vec3 an = abs(n);
        vec2 uvProj = an.y > 0.72 ? p.xz : (an.x > an.z ? p.zy : p.xy);
        vec2 g = abs(fract(uvProj * freq - 0.5) - 0.5);
        vec2 fw = max(fwidth(uvProj * freq), vec2(0.004));
        vec2 lines = 1.0 - smoothstep(thickness - fw, thickness + fw, g);
        return max(lines.x, lines.y);
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uLightDir);
        float ndl = dot(N, L);
        float shade = clamp(0.54 - 0.52 * ndl, 0.0, 1.0); // 0 = bright key light, 1 = deep shadow
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

        // Crisp ink silhouette rim for smooth curved solids (sphere/cone/cylinder/torus)
        float rim = (1.0 - smoothstep(0.16, 0.30, ndv)) * uRimStrength;

        // Clean technical white lineart state (Stage C before material sweep)
        vec3 cleanCol = mix(uPaperColor, uLineColor, rim * 0.92);

        // Procedural printmaking texture color (Stage D after sweep)
        vec3 texCol = uPaperColor;

        if (uMode == 0) {
          // MODE 0: Halftone Dot-Screen (45° rotated circular dot matrix)
          vec2 sc = (vViewPos.xy / max(0.8, -vViewPos.z)) * (115.0 * uScale);
          float ca = 0.70710678;
          vec2 rot = vec2(sc.x * ca - sc.y * ca, sc.x * ca + sc.y * ca);
          float dist = length(fract(rot) - 0.5);
          float fw = max(fwidth(dist), 0.015);
          float r = sqrt(clamp(shade * 1.18, 0.0, 1.0)) * 0.58;
          float inkDot = 1.0 - smoothstep(r - fw, r + fw, dist);
          texCol = mix(uPaperColor, uInkColor, inkDot);
          texCol = mix(texCol, uInkColor, rim * 0.85);
        } else if (uMode == 1) {
          // MODE 1: Velvet Matte Ink Black with crisp subtle directional grazing sheen & fine rim
          float keyLift = smoothstep(0.42, 0.95, ndl) * 0.14;
          // Delicate stipple highlight on lit edge so dark cone/solid stays sculptural, never dead flat blob
          vec2 st = floor(gl_FragCoord.xy * 0.5);
          float grain = fract(sin(dot(st, vec2(12.9898, 78.233))) * 43758.5453);
          float stipple = step(0.65, grain) * keyLift;
          texCol = mix(uInkColor, uPaperColor, keyLift * 0.45 + stipple * 0.4);
          // Fine grazing rim lift on dark mode
          float edgeSheen = (1.0 - smoothstep(0.08, 0.26, ndv)) * 0.16;
          texCol = mix(texCol, uPaperColor, edgeSheen);
        } else if (uMode == 2) {
          // MODE 2: Architectural Orthogonal UV Grid Lattice (inspired by source wireframe grid cube!)
          float grid = triplanarGrid(vLocalPos, normalize(vLocalNormal), 5.2 * uScale, 0.048);
          float faceTint = smoothstep(0.45, 1.0, shade) * 0.12;
          // Subtle diagonal secondary sub-hatch only on deeply shadowed faces
          float diagVal = abs(fract((vLocalPos.x + vLocalPos.y + vLocalPos.z) * 5.2 * uScale) - 0.5);
          float diagFw = max(fwidth(diagVal), 0.01);
          float subHatch = (1.0 - smoothstep(0.025 - diagFw, 0.025 + diagFw, diagVal)) * smoothstep(0.58, 0.95, shade) * 0.42;
          vec3 surface = mix(uPaperColor, uInkColor, faceTint);
          texCol = mix(surface, uInkColor, clamp(grid * 0.88 + subHatch, 0.0, 1.0));
        } else if (uMode == 3) {
          // MODE 3: Copperplate Horizontal Parallel Engraving Stripes (inspired by source ribbed cylinder!)
          float isTopCap = smoothstep(0.78, 0.92, vLocalNormal.y);
          float stripeCoord = vLocalPos.y * (18.5 * uScale);
          float band = abs(fract(stripeCoord) - 0.5);
          float fw = max(fwidth(stripeCoord), 0.015);
          // Line duty cycle thickens smoothly from fine hairline on lit side to rich black on shadow side
          float halfWidth = mix(0.09, 0.46, smoothstep(0.08, 0.92, shade));
          float inkStripe = 1.0 - smoothstep(halfWidth - fw, halfWidth + fw, band);
          vec3 sideCol = mix(uPaperColor, uInkColor, inkStripe);
          // Clean architectural bright top cap with crisp outer ring
          vec3 topCol = mix(uPaperColor, uLineColor, rim * 0.9);
          texCol = mix(sideCol, topCol, isTopCap);
          texCol = mix(texCol, uInkColor, rim * 0.85);
        } else if (uMode == 4) {
          // MODE 4: Radial / Meridian Etched Metallic Lustre (inspired by source etched torus!)
          float spec = pow(max(dot(reflect(-L, N), V), 0.0), 10.0);
          float stripeU = vUv.x * (36.0 * uScale);
          float stripeV = vUv.y * (18.0 * uScale);
          float b1 = abs(fract(stripeU) - 0.5);
          float fw1 = max(fwidth(stripeU), 0.018);
          // Specular highlight band carves a crisp bright white sheen while core curves etch dense dark grooves
          float darkMask = clamp(shade * 1.15 - spec * 0.72, 0.0, 1.0);
          float hw = mix(0.06, 0.46, darkMask);
          float hatch1 = 1.0 - smoothstep(hw - fw1, hw + fw1, b1);
          // Add secondary cross-dot texture in deep crevices
          float b2 = abs(fract(stripeV) - 0.5);
          float fw2 = max(fwidth(stripeV), 0.018);
          float hatch2 = (1.0 - smoothstep(0.24 - fw2, 0.24 + fw2, b2)) * smoothstep(0.55, 0.92, darkMask);
          float ink = clamp(max(hatch1, hatch2 * 0.85), 0.0, 1.0);
          texCol = mix(uPaperColor, uInkColor, ink);
          texCol = mix(texCol, uInkColor, rim * 0.9);
        } else {
          // MODE 5: Architectural Cross-Hatch & Stipple Stone (6th bonus shader for towers/chips/bridges)
          float f = 9.0 * uScale;
          float d1 = abs(fract((vLocalPos.x + vLocalPos.y * 0.85 + vLocalPos.z) * f) - 0.5);
          float d2 = abs(fract((vLocalPos.x - vLocalPos.y * 0.85 - vLocalPos.z) * f) - 0.5);
          float fw1 = max(fwidth(d1), 0.015);
          float fw2 = max(fwidth(d2), 0.015);
          float h1 = (1.0 - smoothstep(0.06 - fw1, 0.06 + fw1, d1)) * smoothstep(0.22, 0.65, shade);
          float h2 = (1.0 - smoothstep(0.06 - fw2, 0.06 + fw2, d2)) * smoothstep(0.54, 0.92, shade);
          texCol = mix(uPaperColor, uInkColor, clamp(max(h1 * 0.82, h2 * 0.92), 0.0, 1.0));
          texCol = mix(texCol, uInkColor, rim * 0.85);
        }

        // Optional restrained accent tint (<= 15% for editorial differentiation if requested)
        if (uAccentTint > 0.001) {
          texCol = mix(texCol, uAccentColor, uAccentTint);
        }

        // Bottom-to-top procedural material scan sweep (uReveal: 0 -> 1)
        float sweepFront = mix(uMinY - 0.14, uMaxY + 0.14, clamp(uReveal, 0.0, 1.0));
        float revealMask = 1.0 - smoothstep(sweepFront - 0.025, sweepFront + 0.025, vLocalPos.y);
        // Crisp 2px dark ink scan beam during active sweep (0.01 < uReveal < 0.99)
        float activeSweep = step(0.01, uReveal) * step(uReveal, 0.99);
        float scanLine = (1.0 - smoothstep(0.0, 0.042, abs(vLocalPos.y - sweepFront))) * activeSweep;

        vec3 finalCol = mix(cleanCol, texCol, revealMask);
        finalCol = mix(finalCol, uInkColor, scanLine * 0.9);

        gl_FragColor = vec4(finalCol, uOpacity);
      }
    `,
  });
}

/**
 * 3. Projected 45° Architectural Parallel-Line Hatched Ground Shadow
 * - Crisp fwidth() anti-aliased parallel lines + razor-clean perimeter contour
 * - Directional uExpand sweep (0 -> 1) along cast direction
 * - Strictly ZERO blur or radial gradient!
 */
export function createHatchedShadowMaterial(palette, opts = {}) {
  const hatchCol = rgbVec3(palette.hatch);
  const borderCol = rgbVec3(palette.line);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uHatchColor: { value: hatchCol },
      uBorderColor: { value: borderCol },
      uDensity: { value: opts.density ?? 12.5 },
      uExpand: { value: opts.expand ?? 1.0 },
      uAlpha: { value: opts.alpha ?? 0.68 },
      uAngle: { value: opts.angle ?? 0.42 }, // ~24°-45° architectural hatch angle
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uHatchColor;
      uniform vec3 uBorderColor;
      uniform float uDensity;
      uniform float uExpand;
      uniform float uAlpha;
      uniform float uAngle;

      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        // Directional sweep clip along vUv.x (0 = base under object, 1 = far shadow tip)
        if (vUv.x > uExpand) discard;

        // World-space locked parallel hatching lines so all shadows across the entire 3D stage share unified angle & pitch!
        float c = cos(uAngle);
        float s = sin(uAngle);
        float coord = (vWorldPos.x * c + vWorldPos.z * s) * uDensity;
        float dist = abs(fract(coord) - 0.5);
        float fw = max(fwidth(coord), 0.015);
        float lineMask = 1.0 - smoothstep(0.065 - fw, 0.065 + fw, dist);

        // Crisp outer contour rim driven by vUv.y (0 = center, 1 = silhouette boundary)
        float edgeFw = max(fwidth(vUv.y), 0.012);
        float borderMask = smoothstep(1.0 - 0.055 - edgeFw, 1.0 - 0.02, vUv.y);

        float alpha = clamp(max(lineMask * 0.62, borderMask * 0.85), 0.0, 1.0) * uAlpha;
        if (alpha < 0.01) discard;
        vec3 col = mix(uHatchColor, uBorderColor, borderMask);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * 4. Anti-Aliased Architectural Blueprint Ground Grid (Ultra-Low Contrast Spatial Reference)
 * Prevents floating-in-void syndrome while strictly obeying solid-paper minimalist purity.
 */
export function createGroundGridMaterial(palette, opts = {}) {
  const gridCol = rgbVec3(palette.gridSubtle);
  const axisCol = rgbVec3(palette.lineMuted);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uGridColor: { value: gridCol },
      uAxisColor: { value: axisCol },
      uOpacity: { value: opts.opacity ?? 0.35 },
      uCellSize: { value: opts.cellSize ?? 1.2 },
      uRadius: { value: opts.radius ?? 14.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uGridColor;
      uniform vec3 uAxisColor;
      uniform float uOpacity;
      uniform float uCellSize;
      uniform float uRadius;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz / uCellSize;
        vec2 grid = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(0.001));
        float line = 1.0 - min(min(grid.x, grid.y), 1.0);

        // Micro crosshair '+' at grid intersections for architectural drafting precision
        vec2 cp = abs(fract(p + 0.5) - 0.5);
        float crossX = step(cp.x, 0.055) * (1.0 - smoothstep(0.0, 1.1, abs(fract(p.y + 0.5) - 0.5) / max(fwidth(p.y), 0.001)));
        float crossY = step(cp.y, 0.055) * (1.0 - smoothstep(0.0, 1.1, abs(fract(p.x + 0.5) - 0.5) / max(fwidth(p.x), 0.001)));
        float crossMark = max(crossX, crossY);

        // Soft spatial cutoff radius (note: geometric line fade, NOT a backdrop gradient!)
        float r = length(vWorldPos.xz);
        float mask = 1.0 - smoothstep(uRadius * 0.45, uRadius, r);

        float alpha = clamp(line * 0.32 + crossMark * 0.55, 0.0, 1.0) * mask * uOpacity;
        if (alpha < 0.004) discard;
        vec3 col = mix(uGridColor, uAxisColor, crossMark * 0.65);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Helper: Build a crisp HiDPI equirectangular label CanvasTexture for the Hero Concept Sphere.
 */
export function makeSphereLabelTexture(lines, palette) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const list = Array.isArray(lines) ? lines : String(lines || "").split("\n").filter(Boolean);
  if (!list.length) return null;

  // Front hemisphere of Three.js SphereGeometry sits around U = 0.25 (or 0.75 depending on rotation)
  // We place text centered at U = 0.50 (x = 512) and rotate sphere.rotation.y = -Math.PI/2 by default
  const cx = 512;
  const cy = 264;
  const maxChars = Math.max(...list.map((s) => s.length));
  // Equirectangular map has 2:1 aspect; scale horizontal slightly & keep clean generous margin inside front face
  const fontSize = list.length === 1 ? (maxChars <= 3 ? 74 : 58) : (maxChars <= 2 ? 68 : maxChars <= 4 ? 54 : 46);
  const lineHeight = fontSize * 1.18;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 ${fontSize}px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif`;

  const totalH = (list.length - 1) * lineHeight;
  list.forEach((line, idx) => {
    const y = cy - totalH * 0.5 + idx * lineHeight;
    // Crisp dark micro-outline (drawn in dark ink RGB!) + razor-clean pure white fill so it NEVER blobs!
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(4, fontSize * 0.075);
    ctx.strokeStyle = palette.isDark ? "#ebebe8" : "#161617";
    ctx.strokeText(line, cx, y);
    ctx.fillStyle = palette.isDark ? "#141517" : "#fafaf7";
    ctx.fillText(line, cx, y);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
