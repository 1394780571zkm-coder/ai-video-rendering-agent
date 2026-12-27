/**
 * kit.mjs — High-level reusable 3D + 2D HUD choreography primitives
 * distilled from videos 08 + 09 and elevated with Three Constitutions aesthetics
 * + Disney 12 Animation Principles:
 *  - Circular bright matte architectural pedestal w/ coplanar projected numeral & rim glow
 *  - Hard-edge 45° diagonal dark/light stage curtain sweep (ZERO gradient!)
 *  - Depth-occluded giant 3D serif headline standing BEHIND the 3D hero vessel
 *  - Light matte studio contact disc + halftone dot-matrix shadow
 *  - Ambient drifting micro-dust motes (zero dead hold frames!)
 *  - Crisp 2D projected HUD helpers: Trim-Path stepped leader callout cards,
 *    tracking fluid-level caliper triangle w/ inertial lag, archival shutter frame,
 *    and cross-card glowing polyline evidence linkage web w/ traveling pulse beads!
 */
import * as T from "./assets/vendor/three/three.module.min.js";
import { createHalftoneShadowMaterial } from "./shaders.mjs";
import { roundRect } from "./seals.mjs";
import { clamp, mix, lerpHex, seeded, easeOutBack, easeOutCubic } from "./motion.mjs";
import { projectWorld, clampRectToSafe } from "./layout.mjs";

// ── 1. Circular Architectural Pedestal w/ Coplanar Projected Numeral (U01!) ──
export function createShowcasePedestal(opts = {}) {
  const R = opts.radius ?? 2.95;
  const H = opts.height ?? 4.2;
  const group = new T.Group();

  // Deep dark matte cylindrical pillar
  const pillarGeo = new T.CylinderGeometry(R, R * 1.005, H, 80, 1, true);
  const pillarMat = new T.MeshBasicMaterial({ color: opts.sideColor || "#111216" });
  const pillar = new T.Mesh(pillarGeo, pillarMat);
  pillar.position.y = -H / 2;
  group.add(pillar);

  // Subtle vertical glowing rim edge ring right below bright top cap
  const rimRingGeo = new T.TorusGeometry(R * 1.002, 0.022, 10, 96);
  const rimMat = new T.MeshBasicMaterial({ color: opts.rimColor || "#ff2a3c", transparent: true, opacity: 0.55 });
  const rimRing = new T.Mesh(rimRingGeo, rimMat);
  rimRing.rotation.x = Math.PI / 2;
  rimRing.position.y = -0.015;
  group.add(rimRing);

  // Precision concentric micro-ring engraved near perimeter of top plate
  const tc = document.createElement("canvas");
  tc.width = 1024;
  tc.height = 1024;
  const ctx = tc.getContext("2d");
  const tex = new T.CanvasTexture(tc);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 8;
  let lastKey = "";

  const drawTop = ({
    topColor = "#d6d7d4",
    numeral = "",
    numeralColor = "#42454a",
    numeralAlpha = 1,
    numeralScale = 1,
    bounceColor = "#07fb8e",
    bounceStrength = 0.16,
    contactShadowAlpha = 0.28,
    subTag = "",
  }) => {
    const key = `${topColor}|${numeral}|${numeralColor}|${numeralAlpha.toFixed(2)}|${numeralScale.toFixed(2)}|${bounceColor}|${bounceStrength.toFixed(2)}|${subTag}`;
    if (key === lastKey) return;
    lastKey = key;

    ctx.clearRect(0, 0, 1024, 1024);
    ctx.save();
    ctx.beginPath();
    ctx.arc(512, 512, 508, 0, Math.PI * 2);
    ctx.clip();

    // Pure matte top surface
    ctx.fillStyle = topColor;
    ctx.fillRect(0, 0, 1024, 1024);

    // Subtle concentric engraved engineering reticle lines (precision craft!)
    ctx.strokeStyle = "rgba(30,33,38,0.11)";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(512, 512, 468, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([8, 12]);
    ctx.beginPath(); ctx.arc(512, 512, 420, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    // 12 perimeter degree ticks
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(512 + Math.cos(a) * 468, 512 + Math.sin(a) * 468);
      ctx.lineTo(512 + Math.cos(a) * 488, 512 + Math.sin(a) * 488);
      ctx.stroke();
    }

    // Cast angled halftone-style soft shadow directly behind/right of center object
    ctx.save();
    ctx.translate(512, 470);
    ctx.rotate(0.45);
    ctx.fillStyle = `rgba(24,26,30,${(contactShadowAlpha * 0.45).toFixed(3)})`;
    roundRect(ctx, 0, -96, 330, 192, 96);
    ctx.fill();
    ctx.restore();

    // Tight localized ambient bounce tint right around center object base (solid ring + soft fill, NOT backdrop!)
    if (bounceStrength > 0.005) {
      ctx.save();
      ctx.globalAlpha = clamp(bounceStrength * 0.36, 0, 0.35);
      ctx.fillStyle = bounceColor;
      ctx.beginPath(); ctx.arc(512, 470, 195, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = clamp(bounceStrength * 0.55, 0, 0.5);
      ctx.strokeStyle = bounceColor;
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(512, 470, 162, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    // Tight grounded contact ring right under cylinder footprint
    ctx.fillStyle = `rgba(18,20,24,${contactShadowAlpha.toFixed(3)})`;
    ctx.beginPath(); ctx.arc(512, 470, 148, 0, Math.PI * 2); ctx.fill();

    // Huge perspective-coplanar flat numeral projected onto front half of pedestal!
    if (numeral && numeralAlpha > 0.01) {
      ctx.save();
      ctx.translate(512, 745);
      ctx.scale(numeralScale, numeralScale);
      ctx.globalAlpha = clamp(numeralAlpha);
      ctx.fillStyle = numeralColor;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const fs = numeral.length <= 4 ? 196 : numeral.length <= 6 ? 148 : 114;
      ctx.font = `700 ${fs}px "Bahnschrift", "Noto Sans SC", "Consolas", sans-serif`;
      ctx.fillText(numeral, 0, 0);
      if (subTag) {
        ctx.font = `600 32px "Noto Sans SC", "Bahnschrift", sans-serif`;
        ctx.globalAlpha = clamp(numeralAlpha * 0.65);
        ctx.fillText(subTag, 0, 108);
      }
      ctx.restore();
    }

    ctx.restore();
    tex.needsUpdate = true;
  };

  const topDisc = new T.Mesh(
    new T.CircleGeometry(R, 80),
    new T.MeshBasicMaterial({ map: tex })
  );
  topDisc.rotation.x = -Math.PI / 2;
  topDisc.position.y = 0.002;
  group.add(topDisc);

  drawTop({});

  return {
    group,
    radius: R,
    update(params = {}) {
      const sc = params.scale ?? 1;
      group.scale.set(sc, 1, sc);
      group.visible = sc > 0.01 && (params.visible !== false);
      if (params.rimColor) rimMat.color.set(params.rimColor);
      if (params.rimOpacity !== undefined) rimMat.opacity = clamp(params.rimOpacity);
      drawTop(params);
    },
  };
}

// ── 2. Depth-Occluded Giant 3D Serif Headline Behind Hero Object (U01 S04!) ──
export function createGiantHeadline3D(opts = {}) {
  const c = document.createElement("canvas");
  c.width = 2048;
  c.height = 512;
  const ctx = c.getContext("2d");
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 8;

  const worldW = opts.worldW ?? 13.5;
  const worldH = worldW * (512 / 2048);
  const mat = new T.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    alphaTest: 0.02,
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(worldW, worldH), mat);
  let lastKey = "";

  function setText(leftText, accentText = "", leftColor = "#f5f3ee", accentColor = "#f08230") {
    const key = `${leftText}|${accentText}|${leftColor}|${accentColor}`;
    if (key === lastKey) return;
    lastKey = key;
    ctx.clearRect(0, 0, 2048, 512);
    const totalLen = leftText.length + accentText.length;
    const fs = totalLen <= 6 ? 310 : totalLen <= 9 ? 245 : 196;
    const fontCjk = `800 ${fs}px "Noto Serif SC", "STSong", "SimSun", serif`;
    const fontNum = `800 ${Math.round(fs * 1.05)}px "Bahnschrift", "Noto Serif SC", Georgia, serif`;
    ctx.textBaseline = "middle";
    ctx.font = fontCjk;
    const wL = ctx.measureText(leftText).width;
    ctx.font = fontNum;
    const wR = ctx.measureText(accentText).width;
    const gap = accentText ? 16 : 0;
    const sx = (2048 - (wL + gap + wR)) / 2;

    // Subtle crisp edge glow behind giant editorial typography (no hazy mud)
    ctx.textAlign = "left";
    ctx.font = fontCjk;
    ctx.fillStyle = leftColor;
    ctx.shadowColor = "rgba(255,250,240,0.35)";
    ctx.shadowBlur = 18;
    ctx.fillText(leftText, sx, 266);

    if (accentText) {
      ctx.font = fontNum;
      ctx.fillStyle = accentColor;
      ctx.shadowColor = accentColor;
      ctx.shadowBlur = 22;
      ctx.fillText(accentText, sx + wL + gap, 268);
    }
    ctx.shadowBlur = 0;
    tex.needsUpdate = true;
  }

  return { mesh, setText };
}

// ── 3. Light Studio Contact Disc + Halftone Dot-Matrix Cast Shadow (U02!) ────
export function createLightStudioBase(opts = {}) {
  const R = opts.plateRadius ?? 1.88;
  const group = new T.Group();

  const plate = new T.Mesh(
    new T.CircleGeometry(R, 72),
    new T.MeshBasicMaterial({ color: opts.plateColor || "#6e7173", depthWrite: true })
  );
  plate.rotation.x = -Math.PI / 2;
  plate.position.y = 0.004;
  group.add(plate);

  // Subtle architectural outer hairline ring around disc
  const rPts = [];
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    rPts.push(new T.Vector3(Math.cos(a) * (R * 1.16), 0.005, Math.sin(a) * (R * 1.16)));
  }
  const outerRing = new T.Line(
    new T.BufferGeometry().setFromPoints(rPts),
    new T.LineBasicMaterial({ color: "#4e5256", transparent: true, opacity: 0.25 })
  );
  group.add(outerRing);

  // Angled Halftone Dot-Matrix cast shadow extending left-back!
  const htMat = createHalftoneShadowMaterial({
    color: opts.shadowColor || "#747678",
    opacity: 0.72,
    freq: 34,
  });
  const shadowLen = opts.shadowLen ?? 4.6;
  const shadowW = opts.shadowW ?? 1.78;
  const shadowGeo = new T.PlaneGeometry(shadowLen, shadowW);
  shadowGeo.translate(shadowLen * 0.42, 0, 0);
  const shadowMesh = new T.Mesh(shadowGeo, htMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.rotation.z = Math.PI + (opts.shadowAngle ?? -0.34); // Cast leftward-back
  shadowMesh.position.y = 0.002;
  group.add(shadowMesh);

  return {
    group,
    update(fillRatio = 0.85, visible = true) {
      group.visible = visible;
      htMat.uniforms.uFillRatio.value = clamp(fillRatio, 0.05, 1.0);
    },
  };
}

// ── 4. Ambient Drifting Micro-Dust Motes (Secondary Action / Zero Dead Frames) ─
export function createAmbientMotes(count = 64, opts = {}) {
  const rand = seeded(opts.seed || "motes");
  const spread = opts.spread || [16, 8, 16];
  const basePos = new Float32Array(count * 3);
  const phases = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    basePos[i * 3 + 0] = (rand() - 0.5) * spread[0];
    basePos[i * 3 + 1] = 0.35 + rand() * spread[1];
    basePos[i * 3 + 2] = (rand() - 0.5) * spread[2];
    phases[i * 3 + 0] = rand() * Math.PI * 2;
    phases[i * 3 + 1] = 0.22 + rand() * 0.45;
    phases[i * 3 + 2] = 0.12 + rand() * 0.26;
  }
  const geo = new T.BufferGeometry();
  const posAttr = new T.BufferAttribute(new Float32Array(basePos), 3);
  geo.setAttribute("position", posAttr);
  const mat = new T.PointsMaterial({
    color: opts.color || "#cfd8e0",
    size: opts.size ?? 0.055,
    transparent: true,
    opacity: opts.opacity ?? 0.28,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const points = new T.Points(geo, mat);
  return {
    points,
    update(time, colorHex = null, opacity = null) {
      if (colorHex) mat.color.set(colorHex);
      if (opacity !== null) mat.opacity = clamp(opacity);
      const arr = posAttr.array;
      for (let i = 0; i < count; i++) {
        const ph = phases[i * 3 + 0];
        const sp = phases[i * 3 + 1];
        const amp = phases[i * 3 + 2];
        arr[i * 3 + 0] = basePos[i * 3 + 0] + Math.sin(time * sp + ph) * amp;
        arr[i * 3 + 1] = basePos[i * 3 + 1] + ((time * sp * 0.28 + ph) % 1.4 - 0.7) * 0.35;
        arr[i * 3 + 2] = basePos[i * 3 + 2] + Math.cos(time * sp * 0.8 + ph) * amp;
      }
      posAttr.needsUpdate = true;
    },
  };
}

// ── 5. 2D HUD Crisp Vector Primitives (Rendered on Native HiDPI <canvas class="hud">) ──

/** Draws a hard-edged 45° diagonal solid curtain wipe (ZERO gradients! From U01 S01!). */
export function drawDiagonalCurtain(ctx, W, H, progress, color = "#cacbc8") {
  const p = clamp(progress);
  if (p <= 0.001) return;
  if (p >= 0.999) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
    return;
  }
  // Sweeps from top-left toward bottom-right uncovering dark stage (when p goes 1 -> 0)
  const diag = W + H;
  const cut = (1 - p) * diag;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(W, H);
  ctx.lineTo(Math.max(0, cut - H), H);
  ctx.lineTo(W, Math.max(0, cut - W));
  if (cut < W) {
    ctx.lineTo(cut, 0);
    ctx.lineTo(W, 0);
  }
  if (cut < H) {
    ctx.lineTo(0, H);
    ctx.lineTo(0, cut);
  }
  ctx.closePath();
  // Simpler exact polygon for x + y >= cut:
  ctx.beginPath();
  ctx.moveTo(cut, 0);
  ctx.lineTo(W + H, 0);
  ctx.lineTo(W + H, H);
  ctx.lineTo(cut - H, H);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Draw a Trim-Path polyline from array of [x, y] points with optional traveling energy pulse bead. */
export function drawTrimPolyline(ctx, pts, progress, opts = {}) {
  const p = clamp(progress);
  if (p <= 0.002 || pts.length < 2) return null;
  const segLens = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    segLens.push(l);
    total += l;
  }
  if (total < 1e-4) return pts[0];
  const target = total * p;
  let acc = 0;
  let head = pts[0];

  ctx.save();
  ctx.strokeStyle = opts.color || "#d8dfe6";
  ctx.lineWidth = opts.width || 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (opts.dash) ctx.setLineDash(opts.dash);
  if (opts.glow) {
    ctx.shadowColor = opts.glow;
    ctx.shadowBlur = opts.glowBlur ?? 12;
  }
  ctx.globalAlpha = opts.alpha ?? 1;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < segLens.length; i++) {
    const l = segLens[i];
    if (acc + l <= target) {
      ctx.lineTo(pts[i + 1][0], pts[i + 1][1]);
      head = pts[i + 1];
      acc += l;
    } else {
      const k = (target - acc) / Math.max(1e-5, l);
      head = [mix(pts[i][0], pts[i + 1][0], k), mix(pts[i][1], pts[i + 1][1], k)];
      ctx.lineTo(head[0], head[1]);
      break;
    }
  }
  ctx.stroke();

  // Optional traveling pulse bead along finished line (Secondary micro-dynamic!)
  if (opts.pulseU !== undefined && p >= 0.99) {
    const pu = ((opts.pulseU % 1) + 1) % 1;
    const ptDist = total * pu;
    let pa = 0;
    for (let i = 0; i < segLens.length; i++) {
      if (pa + segLens[i] >= ptDist) {
        const k = (ptDist - pa) / Math.max(1e-5, segLens[i]);
        const bx = mix(pts[i][0], pts[i + 1][0], k);
        const by = mix(pts[i][1], pts[i + 1][1], k);
        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = opts.glow || opts.color || "#07fb8e";
        ctx.shadowBlur = 14;
        ctx.beginPath(); ctx.arc(bx, by, (opts.width || 2) * 1.9, 0, Math.PI * 2); ctx.fill();
        break;
      }
      pa += segLens[i];
    }
  }
  ctx.restore();
  return head;
}

/**
 * Draw a crisp U01-style rounded callout card with Trim-Path stepped leader line
 * linking to a 3D world point (auto-clamped to safe zone!).
 */
export function drawLeaderCallout(ctx, vp, opts) {
  const {
    text = "",
    sub = "",
    anchorPx = [300, 300],   // card center [x, y]
    targetPx = null,         // optional [x, y] target on 3D object/silhouette
    progress = 1,            // 0..1 enter (with line-first + card pop overshoot!)
    bg = "#dcded9",
    fg = "#16181a",
    lineColor = "rgba(220,224,228,0.78)",
    accent = "#07fb8e",
    dark = false,
    showDot = true,
  } = opts;
  const p = clamp(progress);
  if (p <= 0.005) return;
  const sc = vp.hudScale;
  const fs = Math.round(30 * sc);
  const subFs = Math.round(18 * sc);
  ctx.save();
  ctx.font = `700 ${fs}px "Noto Sans SC", "Microsoft YaHei", "Bahnschrift", sans-serif`;
  const tw = ctx.measureText(text).width;
  let sw = 0;
  if (sub) {
    ctx.font = `600 ${subFs}px "Bahnschrift", "Noto Sans SC", sans-serif`;
    sw = ctx.measureText(sub).width;
  }
  const padX = Math.round(32 * sc);
  const padY = Math.round((sub ? 18 : 16) * sc);
  const cw = Math.max(tw, sw) + padX * 2;
  const ch = (sub ? fs + subFs + 10 * sc : fs) + padY * 2;

  const clamped = clampRectToSafe(anchorPx[0] - cw / 2, anchorPx[1] - ch / 2, cw, ch, vp);
  const cx = clamped.x + cw / 2;
  const cy = clamped.y + ch / 2;

  // Phase 1 (0..0.55): Trim-Path stepped leader line extends from target to card edge
  const lineP = clamp(p / 0.55);
  if (targetPx) {
    const midX = mix(targetPx[0], cx, 0.52);
    const pts = [targetPx, [midX, targetPx[1]], [midX, cy], [cx, cy]];
    drawTrimPolyline(ctx, pts, easeOutCubic(lineP), {
      color: lineColor,
      width: Math.max(1.4, 1.8 * sc),
      alpha: clamp(p * 1.6),
    });
    if (showDot) {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(targetPx[0], targetPx[1], 4.2 * sc * easeOutCubic(lineP), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Phase 2 (0.28..1.0): Callout card pops in with subtle elastic back-overshoot!
  const cardP = clamp((p - 0.26) / 0.74);
  if (cardP > 0.01) {
    const pop = mix(0.84, 1.0, easeOutBack(cardP, 1.35));
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pop, pop);
    ctx.globalAlpha = clamp(cardP * 1.9);

    // Subtle crisp drop edge (offset rectangle, zero muddy glow!)
    ctx.fillStyle = dark ? "rgba(0,0,0,0.45)" : "rgba(0,0,0,0.28)";
    roundRect(ctx, -cw / 2 + 2 * sc, -ch / 2 + 4 * sc, cw, ch, 8 * sc);
    ctx.fill();

    ctx.fillStyle = dark ? "#10141a" : bg;
    roundRect(ctx, -cw / 2, -ch / 2, cw, ch, 8 * sc);
    ctx.fill();
    ctx.strokeStyle = dark ? accent : "rgba(255,255,255,0.78)";
    ctx.lineWidth = Math.max(1.4, (dark ? 2.0 : 1.5) * sc);
    ctx.stroke();
    // Crisp left accent indicator bar (editorial industrial polish!)
    ctx.fillStyle = accent;
    roundRect(ctx, -cw / 2 + 5 * sc, -ch / 2 + 9 * sc, 5 * sc, ch - 18 * sc, 2.5 * sc);
    ctx.fill();

    ctx.fillStyle = dark ? "#f2f5f8" : fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${fs}px "Noto Sans SC", "Microsoft YaHei", "Bahnschrift", sans-serif`;
    ctx.fillText(text, 0, sub ? -subFs * 0.56 : 1 * sc);
    if (sub) {
      ctx.fillStyle = dark ? "#9aa4b0" : "rgba(22,24,26,0.72)";
      ctx.font = `600 ${subFs}px "Bahnschrift", "Noto Sans SC", sans-serif`;
      ctx.fillText(sub, 0, fs * 0.56);
    }
    ctx.restore();
  }
  ctx.restore();
}

/**
 * Draw the signature U01/U02 fluid-level tracking caliper marker:
 *   ◀ 最大电量
 *     充电循环 763 次
 *     每 100 次 -5.8%   (optional red/orange first-derivative slope line!)
 */
export function drawTrackingCaliper(ctx, vp, opts) {
  const {
    tipPx,
    title = "",
    line1 = "",
    rateLine = "",
    rateColor = "#e84a18",
    lightStage = true,
    side = "right", // "right" | "left"
    alpha = 1,
    scale = 1,
  } = opts;
  if (!tipPx || alpha <= 0.01) return;
  const sc = vp.hudScale * scale;
  const dir = side === "left" ? -1 : 1;
  const tx = tipPx[0] + dir * 16 * sc;
  const ty = tipPx[1];
  const inkMain = lightStage ? "#16191d" : "#eef2f6";
  const inkSub = lightStage ? "#343940" : "#aeb6c0";
  const triSize = 11 * sc;

  ctx.save();
  ctx.globalAlpha = clamp(alpha);

  // Subtle dark isolation pill only when on dark stage with busy background
  if (opts.backdrop) {
    ctx.fillStyle = "rgba(10,12,15,0.62)";
    roundRect(ctx, dir > 0 ? tx - 8 * sc : tx - 220 * sc, ty - 24 * sc, 228 * sc, (rateLine ? 88 : 62) * sc, 6 * sc);
    ctx.fill();
  }

  // Crisp filled triangle pointer ◀
  ctx.fillStyle = inkMain;
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(tx + dir * triSize * 1.45, ty - triSize * 0.82);
  ctx.lineTo(tx + dir * triSize * 1.45, ty + triSize * 0.82);
  ctx.closePath();
  ctx.fill();

  // Thin guide tick from meniscus right to pointer tip
  ctx.strokeStyle = lightStage ? "rgba(22,25,29,0.45)" : "rgba(230,236,242,0.45)";
  ctx.lineWidth = Math.max(1.2, 1.6 * sc);
  ctx.beginPath();
  ctx.moveTo(tipPx[0] - dir * 4 * sc, ty);
  ctx.lineTo(tx - dir * 2 * sc, ty);
  ctx.stroke();

  const textX = tx + dir * (triSize * 1.45 + 10 * sc);
  ctx.textAlign = dir > 0 ? "left" : "right";
  ctx.textBaseline = "middle";
  ctx.fillStyle = inkMain;
  ctx.font = `700 ${Math.round(25 * sc)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  ctx.fillText(title, textX, ty + 1 * sc);

  if (line1) {
    ctx.fillStyle = inkSub;
    ctx.font = `600 ${Math.round(18 * sc)}px "Bahnschrift", "Noto Sans SC", sans-serif`;
    ctx.fillText(line1, textX, ty + 27 * sc);
  }
  if (rateLine) {
    ctx.fillStyle = rateColor;
    ctx.font = `700 ${Math.round(18 * sc)}px "Bahnschrift", "Consolas", "Noto Sans SC", sans-serif`;
    ctx.fillText(rateLine, textX, ty + 51 * sc);
  }
  ctx.restore();
}

/** Draw the signature U03 S10 white archival shutter frame border on the triptych evidence board. */
export function drawArchivalFrameBorder(ctx, W, H, opacity = 1, insetPx = 22) {
  const a = clamp(opacity);
  if (a <= 0.005) return;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.strokeStyle = "#f2f3f0";
  ctx.lineWidth = insetPx * 2;
  ctx.strokeRect(0, 0, W, H);
  // Crisp inner hairline inside white frame
  ctx.strokeStyle = "rgba(180,188,196,0.35)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(insetPx + 12, insetPx + 12, W - (insetPx + 12) * 2, H - (insetPx + 12) * 2);
  ctx.restore();
}

/**
 * Draw cross-card luminous evidence linkage polylines connecting live 3D chip anchors!
 * links: [{ from: [card, chipId], to: [card, chipId], progress: 0..1, bend?: 0.5, dashed?: false }]
 */
export function drawCrossCardLinks(ctx, camera, vp, links, opts = {}) {
  const { color = "#56ffb4", glow = "#07fb8e", time = 0 } = opts;
  const sc = vp.hudScale;
  const tmpA = new T.Vector3();
  const tmpB = new T.Vector3();

  for (let i = 0; i < links.length; i++) {
    const lk = links[i];
    const prog = clamp(lk.progress ?? 0);
    if (prog <= 0.005) continue;
    // Auto-select outer chip pill perimeter edges so lines & diamonds NEVER cross chip glyphs!
    const caW = lk.from[0].getChipWorldPos(lk.from[1], tmpA, "center");
    const cbW = lk.to[0].getChipWorldPos(lk.to[1], tmpB, "center");
    if (!caW || !cbW) continue;
    const pca = projectWorld(caW, camera, vp.width, vp.height);
    const pcb = projectWorld(cbW, camera, vp.width, vp.height);
    const ddx = pcb.x - pca.x;
    const ddy = pcb.y - pca.y;
    let sideA = lk.fromSide, sideB = lk.toSide;
    if (!sideA || !sideB) {
      if (Math.abs(ddx) >= Math.abs(ddy) * 0.72) {
        sideA = ddx >= 0 ? "right" : "left";
        sideB = ddx >= 0 ? "left" : "right";
      } else {
        sideA = ddy >= 0 ? "bottom" : "top";
        sideB = ddy >= 0 ? "top" : "bottom";
      }
    }
    const wa = lk.from[0].getChipWorldPos(lk.from[1], tmpA, sideA);
    const wb = lk.to[0].getChipWorldPos(lk.to[1], tmpB, sideB);
    const pa = projectWorld(wa, camera, vp.width, vp.height);
    const pb = projectWorld(wb, camera, vp.width, vp.height);
    if (!pa.visible || !pb.visible) continue;

    // Clean editorial 3-segment stepped elbow polyline (point-line-plane precision!)
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    let pts;
    if (lk.straight || Math.abs(dy) < 18 * sc) {
      pts = [[pa.x, pa.y], [pb.x, pb.y]];
    } else {
      const k = lk.bend ?? 0.5;
      const mx = pa.x + dx * k;
      pts = [[pa.x, pa.y], [mx, pa.y + dy * 0.14], [mx, pb.y - dy * 0.14], [pb.x, pb.y]];
    }

    drawTrimPolyline(ctx, pts, prog, {
      color,
      glow,
      glowBlur: 14 * sc,
      width: Math.max(1.8, 2.4 * sc),
      dash: lk.dashed ? [9 * sc, 6 * sc] : null,
      pulseU: lk.pulse === false ? undefined : (time * 0.62 - i * 0.22),
      alpha: lk.alpha ?? 0.96,
    });

    // Tiny luminous anchor diamonds at connected chip endpoints
    const drawDiamond = (x, y, s) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = glow;
      ctx.shadowBlur = 10 * sc;
      ctx.fillRect(-s, -s, s * 2, s * 2);
      ctx.restore();
    };
    drawDiamond(pa.x, pa.y, 4.2 * sc * Math.min(1, prog * 4));
    if (prog > 0.95) drawDiamond(pb.x, pb.y, 4.2 * sc * clamp((prog - 0.95) / 0.05));
  }
}

/** Optional minimal editorial corner registration ticks (NEVER debug text or DEMO tags!). */
export function drawCornerReticles(ctx, vp, color = "rgba(210,218,226,0.22)", len = 18) {
  const s = vp.hudScale;
  const L = len * s;
  const mx = vp.marginX * 0.58;
  const my = vp.marginY * 0.58;
  const W = vp.width, H = vp.height;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, 1.3 * s);
  ctx.beginPath();
  // TL
  ctx.moveTo(mx, my + L); ctx.lineTo(mx, my); ctx.lineTo(mx + L, my);
  // TR
  ctx.moveTo(W - mx - L, my); ctx.lineTo(W - mx, my); ctx.lineTo(W - mx, my + L);
  // BL
  ctx.moveTo(mx, H - my - L); ctx.lineTo(mx, H - my); ctx.lineTo(mx + L, H - my);
  // BR
  ctx.moveTo(W - mx - L, H - my); ctx.lineTo(W - mx, H - my); ctx.lineTo(W - mx, H - my - L);
  ctx.stroke();
  ctx.restore();
}
