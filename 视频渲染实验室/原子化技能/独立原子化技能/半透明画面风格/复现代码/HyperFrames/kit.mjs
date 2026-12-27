import * as T from "./assets/vendor/three/three.module.min.js";
import { createGlassSlab, createFrostedGlassMaterial } from "./glass.mjs";
import { roundRectPath } from "./surfaces.mjs";
import { clamp, mix, outBack, outCubic, smoothstep, microBreath } from "./motion.mjs";

const FONT_SANS = '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
const FONT_MONO = '"Consolas", "Bahnschrift", monospace';

/**
 * 1. Expanding Nested Frosted Glass Enclosure (V21 U02!)
 * Opens horizontally from a crisp luminous center slit (openProgress 0 -> 1)
 * to wrap inner workflow cards inside a translucent layered glass tray.
 */
export function createNestedEnclosure(blurTex, palette, opts = {}) {
  const width = opts.width ?? 11.4;
  const height = opts.height ?? 5.6;
  const title = opts.title || "";
  const group = new T.Group();

  // Clean architectural frosted tray interior (subtle hairline corner L-brackets only — zero clash with internal flow lines!)
  const c = document.createElement("canvas");
  c.width = 1600;
  c.height = Math.round(1600 * (height / width));
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);

  ctx.strokeStyle = palette.isDark ? "rgba(255,255,255,0.14)" : "rgba(24,28,31,0.10)";
  ctx.lineWidth = 3;
  const pad = 34, arm = 44;
  const corners = [
    [pad, pad, 1, 1],
    [c.width - pad, pad, -1, 1],
    [pad, c.height - pad, 1, -1],
    [c.width - pad, c.height - pad, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * arm, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * arm);
    ctx.stroke();
  }

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;

  const slab = createGlassSlab(blurTex, tex, palette, {
    width,
    height,
    thickness: 0.045,
    radius: 0.075,
    tint: palette.glassNestedTint,
    tintAlpha: palette.glassNestedAlpha,
    shadowOpacity: palette.shadowOpacity * 0.72,
    renderOrder: 2,
    resolution: opts.resolution,
  });
  group.add(slab.group);

  // Separate crisp architectural title floating ABOVE the glass tray rim (never collides with internal feedback loops!)
  let titleMesh = null;
  let titleMat = null;
  if (title) {
    const tc = document.createElement("canvas");
    tc.width = 1024; tc.height = 160;
    const tctx = tc.getContext("2d");
    tctx.clearRect(0, 0, tc.width, tc.height);
    tctx.font = `800 58px ${FONT_SANS}`;
    tctx.fillStyle = palette.inkPrimary;
    tctx.textAlign = "center";
    tctx.textBaseline = "middle";
    tctx.fillText(title, tc.width * 0.5, tc.height * 0.54);
    const ttex = new T.CanvasTexture(tc);
    ttex.colorSpace = T.SRGBColorSpace;
    ttex.anisotropy = 4;
    titleMat = new T.MeshBasicMaterial({ map: ttex, transparent: true, opacity: 0, depthWrite: false });
    titleMesh = new T.Mesh(new T.PlaneGeometry(5.6, 0.88), titleMat);
    titleMesh.position.set(0, height * 0.5 + 0.50, 0.05);
    titleMesh.renderOrder = 5;
    group.add(titleMesh);
  }

  function update(openProgress, opacity = 1, sheen = -1.5) {
    const sx = Math.max(0.015, openProgress);
    slab.group.scale.set(sx, 1, 1);
    slab.setState({
      opacity: opacity * smoothstep(openProgress * 3.5),
      elevation: 0.16,
      sheen,
    });
    if (titleMat && titleMesh) {
      const tOp = smoothstep((openProgress - 0.35) / 0.55) * opacity;
      titleMat.opacity = tOp;
      titleMesh.position.y = height * 0.5 + 0.42 + (1 - tOp) * -0.18;
    }
  }

  return { group, slab, update };
}

/**
 * 2. 3D Animated Flow Path & Pulse Bead (Windows-ANGLE safe: real 3D Mesh ribbons/cylinders!)
 * Supports dashed architectural routing, smooth path drawing progress (0->1),
 * arrowheads, and continuous traveling energy pulses.
 */
export function createFlowConnector(points, palette, opts = {}) {
  const group = new T.Group();
  const radius = opts.radius ?? 0.022;
  const dashed = opts.dashed ?? true;
  const color = new T.Color(opts.color || (opts.accent ? palette.accent : palette.inkSecondary));
  const glowColor = new T.Color(opts.glowColor || palette.accentGlow);

  // Build polyline cumulative lengths
  const pts = points.map((p) => new T.Vector3(p[0], p[1], p[2] ?? -0.05));
  const segLens = [];
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = pts[i].distanceTo(pts[i + 1]);
    segLens.push(d);
    totalLen += d;
  }

  function samplePoint(sNorm) {
    const target = clamp(sNorm, 0, 1) * totalLen;
    let acc = 0;
    for (let i = 0; i < segLens.length; i++) {
      if (acc + segLens[i] >= target || i === segLens.length - 1) {
        const u = segLens[i] > 1e-5 ? (target - acc) / segLens[i] : 0;
        const p = new T.Vector3().lerpVectors(pts[i], pts[i + 1], clamp(u));
        const dir = new T.Vector3().subVectors(pts[i + 1], pts[i]).normalize();
        return { p, dir };
      }
      acc += segLens[i];
    }
    return { p: pts[0].clone(), dir: new T.Vector3(1, 0, 0) };
  }

  // Create dash capsules along polyline
  const dashCount = dashed ? Math.max(4, Math.floor(totalLen / (opts.dashStep ?? 0.24))) : Math.max(8, Math.floor(totalLen / 0.14));
  const dashLen = dashed ? (opts.dashLen ?? 0.12) : (totalLen / dashCount) * 1.08;
  const dashGeo = new T.PlaneGeometry(dashLen, radius * 2.2);
  const dashMeshes = [];

  for (let i = 0; i < dashCount; i++) {
    const mat = new T.MeshBasicMaterial({
      color: color.clone(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const m = new T.Mesh(dashGeo, mat);
    m.renderOrder = 3;
    group.add(m);
    dashMeshes.push({ mesh: m, mat, baseU: (i + 0.5) / dashCount });
  }

  // Crisp arrowhead triangle at end
  const arrowShape = new T.Shape();
  const aw = radius * 5.2;
  arrowShape.moveTo(aw * 1.2, 0);
  arrowShape.lineTo(-aw * 0.7, aw * 0.78);
  arrowShape.lineTo(-aw * 0.7, -aw * 0.78);
  arrowShape.closePath();
  const arrowMat = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false });
  const arrowMesh = new T.Mesh(new T.ShapeGeometry(arrowShape), arrowMat);
  arrowMesh.renderOrder = 4;
  group.add(arrowMesh);

  // Traveling luminous pulse bead
  const beadMat = new T.MeshBasicMaterial({ color: glowColor, transparent: true, opacity: 0, depthWrite: false });
  const beadMesh = new T.Mesh(new T.CircleGeometry(radius * 2.9, 18), beadMat);
  beadMesh.renderOrder = 5;
  group.add(beadMesh);

  function update(drawProgress, time, opacity = 1, activeHighlight = 0) {
    const dp = clamp(drawProgress, 0, 1);
    const flowOffset = dashed ? ((time * (opts.flowSpeed ?? 0.35)) % (1 / dashCount)) : 0;
    const baseOp = (opts.baseOpacity ?? (opts.accent ? 0.88 : 0.45)) * opacity;

    dashMeshes.forEach((d) => {
      const u = d.baseU + (dashed ? flowOffset : 0);
      if (u > dp || dp < 0.01) {
        d.mesh.visible = false;
        return;
      }
      d.mesh.visible = true;
      const { p, dir } = samplePoint(u);
      d.mesh.position.copy(p);
      d.mesh.rotation.z = Math.atan2(dir.y, dir.x);
      d.mat.color.copy(color).lerp(glowColor, activeHighlight * 0.65);
      d.mat.opacity = baseOp * (0.75 + activeHighlight * 0.25);
    });

    if (opts.arrow !== false && dp > 0.08) {
      const { p, dir } = samplePoint(dp);
      arrowMesh.visible = true;
      arrowMesh.position.copy(p);
      arrowMesh.rotation.z = Math.atan2(dir.y, dir.x);
      arrowMat.color.copy(color).lerp(glowColor, activeHighlight * 0.65);
      arrowMat.opacity = Math.min(1, baseOp * 1.25);
    } else {
      arrowMesh.visible = false;
    }

    if (dp > 0.4 && opacity > 0.05) {
      const pulseU = (time * (opts.pulseSpeed ?? 0.55) + (opts.pulsePhase ?? 0)) % 1.0;
      if (pulseU <= dp) {
        const { p } = samplePoint(pulseU);
        beadMesh.visible = true;
        beadMesh.position.set(p.x, p.y, p.z + 0.02);
        const s = 0.85 + activeHighlight * 0.55;
        beadMesh.scale.set(s, s, 1);
        beadMat.opacity = opacity * (0.55 + activeHighlight * 0.45) * Math.sin(clamp(pulseU / dp) * Math.PI);
      } else {
        beadMesh.visible = false;
      }
    } else {
      beadMesh.visible = false;
    }
  }

  return { group, update, samplePoint };
}

/**
 * 3. Sunken Recessed Translucent Conveyor Track (V21 U01 vertical/horizontal filter slot!)
 */
export function createRecessedTrack(palette, opts = {}) {
  const w = opts.width ?? 1.45;
  const h = opts.height ?? 11.5;
  const c = document.createElement("canvas");
  c.width = 256; c.height = 1024;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, 256, 1024);

  // Subtle recessed inner trench tint (flat uniform inner fill + crisp etched side grooves)
  ctx.fillStyle = palette.isDark ? "rgba(255,255,255,0.05)" : "rgba(24,28,31,0.065)";
  roundRectPath(ctx, 18, 8, 220, 1008, 26);
  ctx.fill();

  // Inner grooved rails
  ctx.strokeStyle = palette.isDark ? "rgba(255,255,255,0.12)" : "rgba(24,28,31,0.14)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(22, 24); ctx.lineTo(22, 1000);
  ctx.moveTo(234, 24); ctx.lineTo(234, 1000);
  ctx.stroke();

  // Subtle directional chevron ticks along slot center
  ctx.strokeStyle = palette.isDark ? "rgba(36,230,144,0.22)" : "rgba(24,28,31,0.12)";
  ctx.lineWidth = 4;
  for (let y = 96; y < 940; y += 92) {
    ctx.beginPath();
    ctx.moveTo(106, y - 10); ctx.lineTo(128, y + 10); ctx.lineTo(150, y - 10);
    ctx.stroke();
  }

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  const mat = new T.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false });
  const mesh = new T.Mesh(new T.PlaneGeometry(w, h), mat);
  mesh.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? -0.85);
  return { mesh, material: mat };
}

/**
 * 4. Semi-Transparent Charcoal Spotlight Dimming Veil with Real Circular Cutouts (V26 U08/U10!)
 * Renders crisp spotlight apertures over interactive targets with pulsing accent halo rings.
 */
export function createSpotlightVeil(palette, opts = {}) {
  const width = opts.width ?? 10.0;
  const height = opts.height ?? 6.0;
  const maxSpots = 5;
  const spotData = Array.from({ length: maxSpots }, () => new T.Vector4(0.5, 0.5, 0.0, 0.0));

  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uVeilColor: { value: new T.Color(palette.veilColor) },
      uAccent: { value: new T.Color(palette.accent) },
      uOpacity: { value: 0.0 },
      uAspect: { value: width / height },
      uSpots: { value: spotData },
      uTime: { value: 0.0 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      varying vec2 vUv;
      uniform vec3 uVeilColor;
      uniform vec3 uAccent;
      uniform float uOpacity;
      uniform float uAspect;
      uniform vec4 uSpots[5]; // xy = uv, z = radius, w = active(0..1)
      uniform float uTime;

      void main() {
        if (uOpacity < 0.004) discard;
        float hole = 0.0;
        float ring = 0.0;
        for (int i = 0; i < 5; i++) {
          vec4 sp = uSpots[i];
          if (sp.w < 0.01) continue;
          vec2 d = (vUv - sp.xy) * vec2(uAspect, 1.0);
          float dist = length(d);
          float r = sp.z;
          float h = (1.0 - smoothstep(r * 0.84, r * 1.04, dist)) * sp.w;
          hole = max(hole, h);
          // Crisp pulsing accent ring around aperture!
          float pulseR = r * (1.03 + 0.08 * sin(uTime * 4.2 + float(i) * 1.1));
          float ringLine = exp(-pow((dist - pulseR) * 48.0, 2.0)) * sp.w;
          ring = max(ring, ringLine);
        }
        float alpha = uOpacity * (1.0 - hole * 0.96);
        vec3 col = mix(uVeilColor, uAccent, clamp(ring * 1.35, 0.0, 1.0));
        float outA = max(alpha, ring * 0.92 * min(1.0, uOpacity * 2.2));
        if (outA < 0.004) discard;
        gl_FragColor = vec4(col, outA);
      }
    `,
  });

  const mesh = new T.Mesh(new T.PlaneGeometry(width, height), mat);
  mesh.renderOrder = 8;
  return { mesh, material: mat, spotData };
}

/**
 * 5. Delicate Floating Glass Dust Motes (Anti-Dead-Frame Secondary Micro-Motion!)
 */
export function createAmbientMotes(palette, count = 48) {
  const positions = new Float32Array(count * 3);
  const seeds = [];
  for (let i = 0; i < count; i++) {
    const x = (((i * 73.13) % 100) / 100 - 0.5) * 20;
    const y = (((i * 41.79) % 100) / 100 - 0.5) * 11.5;
    const z = -1.2 + (((i * 19.37) % 100) / 100) * 2.6;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    seeds.push({ x, y, z, ph: i * 1.37, sp: 0.55 + (i % 5) * 0.14 });
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.BufferAttribute(positions, 3));
  const mat = new T.PointsMaterial({
    color: new T.Color(palette.isDark ? palette.accentGlow : palette.gridTick),
    size: palette.isDark ? 0.055 : 0.065,
    transparent: true,
    opacity: palette.isDark ? 0.36 : 0.42,
    depthWrite: false,
  });
  const points = new T.Points(geo, mat);
  points.renderOrder = 1;

  function update(t) {
    const arr = geo.attributes.position.array;
    for (let i = 0; i < count; i++) {
      const s = seeds[i];
      arr[i * 3] = s.x + Math.sin(t * s.sp + s.ph) * 0.14;
      arr[i * 3 + 1] = s.y + Math.cos(t * s.sp * 0.8 + s.ph) * 0.12;
      arr[i * 3 + 2] = s.z;
    }
    geo.attributes.position.needsUpdate = true;
  }

  return { points, update };
}

/**
 * 6. Native 1:1 Crisp 2D HUD Overlay Renderer
 * Immune to WebGL blur! Renders:
 * - Obsidian Numbered Callout Pins ("1".."5") with anti-overlap
 * - Floating Obsidian Tooltip Capsules with pointer arrow (V26 U10)
 * - Bezier-Arc Animated Vector Mouse Pointer with click ripple (V26 U10)
 * - Floating Mini Status Badges & Flow Labels (e.g. "进一步追问")
 */
export function paintHudOverlay(hudCanvas, items, camera, width, height, palette) {
  if (!hudCanvas) return;
  if (hudCanvas.width !== width || hudCanvas.height !== height) {
    hudCanvas.width = width;
    hudCanvas.height = height;
  }
  const ctx = hudCanvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);
  if (!items || items.length === 0) return;

  const sc = Math.min(width, height) / 1080;
  const project = (worldPos) => {
    const v = new T.Vector3(worldPos[0], worldPos[1], worldPos[2] ?? 0).project(camera);
    return {
      x: (v.x * 0.5 + 0.5) * width,
      y: (-v.y * 0.5 + 0.5) * height,
      visible: v.z < 1.0 && v.z > -1.0,
    };
  };

  const placedBoxes = [];
  const resolveBox = (x, y, w, h) => {
    let bx = clamp(x, 24 * sc, width - w - 24 * sc);
    let by = clamp(y, 24 * sc, height - h - 24 * sc);
    for (let iter = 0; iter < 6; iter++) {
      let hit = false;
      for (const b of placedBoxes) {
        if (bx < b.x + b.w + 6 && bx + w + 6 > b.x && by < b.y + b.h + 6 && by + h + 6 > b.y) {
          by = b.y - h - 10 * sc;
          if (by < 24 * sc) by = b.y + b.h + 10 * sc;
          hit = true;
        }
      }
      if (!hit) break;
    }
    placedBoxes.push({ x: bx, y: by, w, h });
    return { x: bx, y: by };
  };

  for (const it of items) {
    if (!it || (it.opacity ?? 1) < 0.01) continue;
    const p = it.screen ? { x: it.screen[0] * width, y: it.screen[1] * height, visible: true } : project(it.world);
    if (!p.visible) continue;

    ctx.save();
    ctx.globalAlpha = clamp(it.opacity ?? 1, 0, 1);

    if (it.type === "pin") {
      // Obsidian numbered square-round callout badge (V26 U08/U10!)
      const sz = Math.round(44 * sc * (it.scale ?? 1));
      const { x, y } = resolveBox(p.x - sz * 0.5, p.y - sz * 0.5, sz, sz);
      ctx.shadowColor = "rgba(0,0,0,0.22)";
      ctx.shadowBlur = 14 * sc;
      ctx.shadowOffsetY = 6 * sc;
      ctx.fillStyle = palette.obsidian;
      roundRectPath(ctx, x, y, sz, sz, 12 * sc);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 2.5 * sc;
      roundRectPath(ctx, x, y, sz, sz, 12 * sc);
      ctx.stroke();

      ctx.font = `800 ${Math.round(24 * sc)}px ${FONT_MONO}`;
      ctx.fillStyle = palette.obsidianText;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(it.text), x + sz * 0.5, y + sz * 0.52);
    } else if (it.type === "tooltip") {
      // High-contrast Obsidian Tooltip Pill with pointer caret (V26 U10!)
      const fz = Math.round(23 * sc);
      ctx.font = `700 ${fz}px ${FONT_SANS}`;
      const tw = ctx.measureText(it.text).width + 38 * sc;
      const th = 48 * sc;
      const popScale = it.scale ?? 1;
      const { x, y } = resolveBox(p.x - tw * 0.5, p.y - th - 18 * sc, tw, th);

      ctx.translate(x + tw * 0.5, y + th);
      ctx.scale(popScale, popScale);
      ctx.translate(-(x + tw * 0.5), -(y + th));

      ctx.shadowColor = "rgba(0,0,0,0.20)";
      ctx.shadowBlur = 18 * sc;
      ctx.shadowOffsetY = 8 * sc;
      ctx.fillStyle = palette.obsidian;
      roundRectPath(ctx, x, y, tw, th, 14 * sc);
      ctx.fill();
      ctx.shadowColor = "transparent";

      // Little downward caret arrow
      ctx.beginPath();
      ctx.moveTo(x + tw * 0.5 - 9 * sc, y + th - 1);
      ctx.lineTo(x + tw * 0.5 + 9 * sc, y + th - 1);
      ctx.lineTo(x + tw * 0.5, y + th + 10 * sc);
      ctx.closePath();
      ctx.fill();

      // Subtle accent left dot
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(x + 18 * sc, y + th * 0.5, 4.5 * sc, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = palette.obsidianText;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(it.text, x + 30 * sc, y + th * 0.52);
    } else if (it.type === "badge") {
      // Crisp floating frosted or accent status pill (e.g. "进一步追问" / "OPEN" / "VERIFIED")
      const fz = Math.round((it.fontSize || 22) * sc);
      ctx.font = `700 ${fz}px ${FONT_SANS}`;
      const tw = ctx.measureText(it.text).width + 34 * sc;
      const th = (it.fontSize ? it.fontSize + 18 : 42) * sc;
      const { x, y } = resolveBox(p.x - tw * 0.5, p.y - th * 0.5, tw, th);

      ctx.fillStyle = it.accent
        ? palette.accent
        : (palette.isDark ? "rgba(24,32,36,0.92)" : "rgba(252,252,250,0.92)");
      roundRectPath(ctx, x, y, tw, th, th * 0.5);
      ctx.fill();

      ctx.strokeStyle = it.accent ? palette.accentGlow : (palette.isDark ? "rgba(255,255,255,0.18)" : "rgba(24,28,31,0.14)");
      ctx.lineWidth = 2 * sc;
      roundRectPath(ctx, x, y, tw, th, th * 0.5);
      ctx.stroke();

      ctx.fillStyle = it.accent ? "#081710" : palette.inkPrimary;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(it.text, x + tw * 0.5, y + th * 0.52);
    } else if (it.type === "cursor") {
      // Human-like Vector Pointer with click squash & emerald pulse ring!
      const clickPulse = it.clickPulse ?? 0;
      if (clickPulse > 0.01) {
        const rr = (12 + (1 - clickPulse) * 44) * sc;
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 3.5 * sc * clickPulse;
        ctx.beginPath();
        ctx.arc(p.x, p.y, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
      const cScale = (1 - clickPulse * 0.14) * sc * 1.15;
      ctx.translate(p.x, p.y);
      ctx.rotate(it.tilt ?? -0.08);
      ctx.scale(cScale, cScale);
      ctx.shadowColor = "rgba(0,0,0,0.28)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 34);
      ctx.lineTo(9, 25);
      ctx.lineTo(16, 39);
      ctx.lineTo(22, 36);
      ctx.lineTo(15, 22);
      ctx.lineTo(27, 22);
      ctx.closePath();
      ctx.fillStyle = palette.obsidian;
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    }

    ctx.restore();
  }
}
