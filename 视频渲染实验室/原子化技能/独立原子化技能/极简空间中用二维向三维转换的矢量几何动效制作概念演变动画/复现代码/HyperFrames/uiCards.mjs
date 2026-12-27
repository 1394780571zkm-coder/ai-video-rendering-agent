/**
 * uiCards.mjs — HiDPI 2D Editorial Overlay & Tactile Vector Modules.
 * Strictly ZERO CSS/Canvas gradients (solid paper fills, crisp architectural hairlines, flat paper-layer offset shadows).
 */
import * as THREE from "./assets/vendor/three/three.module.min.js";

const FONT_STACK = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Helvetica Neue", sans-serif';
const MONO_STACK = '"Consolas", "JetBrains Mono", "SFMono-Regular", monospace';

export function projectToScreen(worldVec3, camera, width, height) {
  const v = worldVec3.clone().project(camera);
  return {
    x: (v.x * 0.5 + 0.5) * width,
    y: (-v.y * 0.5 + 0.5) * height,
    z: v.z,
    visible: v.z >= -1 && v.z <= 1,
  };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/**
 * 1. Tactile Paper-White Interactive Command / Prompt Card (inspired by S04!)
 * Features:
 *   - Smooth rise/exit progress
 *   - Typewriter string + blinking vertical caret
 *   - Minimalist mode pill tag (e.g., "构建", "仿真", "调度")
 *   - Submit button micro-press + icon morph (Arrow Up -> Stop Square)
 *   - Sliding bottom status drawer pill (e.g., "Thinking..." / "Compiling..." / "Evaluating...")
 *   - Zero gradients (uses crisp solid paper layers & hairline strokes!)
 */
export function drawCommandCard(ctx, width, height, palette, opts = {}) {
  const alpha = opts.alpha ?? 1;
  if (alpha <= 0.01) return;

  const isPortrait = height > width;
  const cardW = isPortrait ? width * 0.84 : Math.min(width * 0.48, 860);
  const cardH = isPortrait ? Math.max(185, height * 0.14) : Math.max(152, height * 0.165);
  const slideY = opts.slideY ?? 0; // pixels offset (+ moves down offscreen)
  const cx = opts.cx ?? width * 0.5;
  const cy = (opts.cy ?? (isPortrait ? height * 0.77 : height * 0.77)) + slideY;
  const x = cx - cardW * 0.5;
  const y = cy - cardH * 0.5;
  const r = Math.round(cardH * 0.14);

  ctx.save();
  ctx.globalAlpha = alpha;

  // Drawer behind card (slides down smoothly after submit)
  const drawerOpen = Math.max(0, Math.min(1, opts.drawerOpen ?? 0));
  if (drawerOpen > 0.01) {
    const drawerH = Math.round(cardH * 0.42);
    const drawerY = y + cardH - r + drawerOpen * (drawerH * 0.78);
    // Solid subtle backing sheet
    ctx.fillStyle = palette.isDark ? "#23252a" : "#e3e3de";
    ctx.strokeStyle = palette.cardBorder;
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, x + 6, y + cardH * 0.45, cardW - 12, drawerY - (y + cardH * 0.45) + drawerH * 0.65, r);
    ctx.fill();
    ctx.stroke();

    // Status pill ("Thinking..." / custom status text)
    const statusText = opts.statusText || "Thinking...";
    const pillW = Math.max(150, statusText.length * 14 + 48);
    const pillH = Math.round(cardH * 0.24);
    const pillX = cx - pillW * 0.5;
    const pillY = drawerY + (drawerH * 0.45 - pillH) * 0.5;
    ctx.fillStyle = palette.cardBg;
    ctx.strokeStyle = palette.cardBorder;
    ctx.lineWidth = 1.2;
    roundRectPath(ctx, pillX, pillY, pillW, pillH, pillH * 0.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = palette.lineMuted;
    ctx.font = `600 ${Math.round(pillH * 0.48)}px ${FONT_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(statusText, cx, pillY + pillH * 0.51);
  }

  // Crisp non-gradient architectural offset plate shadow (2-step solid offset!)
  ctx.fillStyle = palette.isDark ? "rgba(0,0,0,0.45)" : "rgba(22,22,23,0.06)";
  roundRectPath(ctx, x + 4, y + 8, cardW, cardH, r);
  ctx.fill();

  // Main paper-white card plate
  ctx.fillStyle = palette.cardBg;
  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 1.8;
  roundRectPath(ctx, x, y, cardW, cardH, r);
  ctx.fill();
  ctx.stroke();

  const padX = Math.round(cardW * 0.042);
  const padY = Math.round(cardH * 0.14);

  // Top-left micro edit icon & top-right expand diagonal arrows
  const ic = Math.round(cardH * 0.12);
  ctx.strokeStyle = palette.lineMuted;
  ctx.lineWidth = 1.6;
  roundRectPath(ctx, x + padX, y + padY, ic, ic, 3);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + padX + ic * 0.35, y + padY + ic * 0.65);
  ctx.lineTo(x + padX + ic * 0.85, y + padY + ic * 0.15);
  ctx.stroke();

  // Top-right micro diagonal icon
  const rx = x + cardW - padX - ic * 0.5;
  const ry = y + padY + ic * 0.5;
  ctx.beginPath();
  ctx.moveTo(rx - 5, ry + 5);
  ctx.lineTo(rx + 5, ry - 5);
  ctx.stroke();

  // Typewriter prompt text
  const fullText = String(opts.text || "");
  const charCount = Math.floor(fullText.length * Math.max(0, Math.min(1, opts.typeProgress ?? 1)));
  const shown = fullText.slice(0, charCount);
  const fontSize = Math.round(Math.min(cardH * 0.19, cardW * 0.036));
  ctx.font = `600 ${fontSize}px ${FONT_STACK}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const textY = y + cardH * 0.51;
  if (shown.length > 0) {
    ctx.fillStyle = palette.ink;
    ctx.fillText(shown, x + padX, textY);
  } else if (opts.placeholder) {
    ctx.fillStyle = palette.lineMuted;
    ctx.fillText(opts.placeholder, x + padX, textY);
  }

  // Blinking vertical caret
  if (opts.showCaret) {
    const textW = ctx.measureText(shown).width;
    ctx.fillStyle = palette.ink;
    ctx.fillRect(x + padX + textW + 2, textY - fontSize * 0.55, 2.2, fontSize * 1.1);
  }

  // Bottom bar: left micro controls + mode pill + right submit button
  const botY = y + cardH - padY - cardH * 0.11;
  const btnR = Math.round(cardH * 0.125);

  // '+' circle & globe circle
  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(x + padX + btnR * 0.85, botY, btnR * 0.85, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = palette.lineMuted;
  ctx.font = `500 ${Math.round(btnR * 1.25)}px ${FONT_STACK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("+", x + padX + btnR * 0.85, botY + 0.5);

  // Mode capsule tag (e.g. "构建" / "推演" / "调度")
  const tagText = opts.modeTag || "推演";
  const tagW = Math.max(76, tagText.length * 22 + 34);
  const tagH = btnR * 1.7;
  const tagX = x + padX + btnR * 2.35;
  ctx.fillStyle = palette.isDark ? "#2c2f36" : "#ededeb";
  ctx.strokeStyle = palette.cardBorder;
  roundRectPath(ctx, tagX, botY - tagH * 0.5, tagW, tagH, tagH * 0.5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = palette.inkSoft;
  ctx.font = `600 ${Math.round(tagH * 0.48)}px ${FONT_STACK}`;
  ctx.fillText(tagText, tagX + tagW * 0.5, botY + 0.5);

  // Right circular submit button (Arrow Up -> Stop Square with click press scale!)
  const subX = x + cardW - padX - btnR;
  const pressScale = opts.submitPress ? 0.86 : 1.0;
  ctx.save();
  ctx.translate(subX, botY);
  ctx.scale(pressScale, pressScale);
  ctx.fillStyle = palette.ink;
  ctx.beginPath();
  ctx.arc(0, 0, btnR * 1.05, 0, Math.PI * 2);
  ctx.fill();

  const iconColor = palette.isDark ? "#141517" : "#ffffff";
  if (opts.submitted) {
    // Crisp stop square
    const sq = btnR * 0.72;
    ctx.fillStyle = iconColor;
    roundRectPath(ctx, -sq * 0.5, -sq * 0.5, sq, sq, 2.5);
    ctx.fill();
  } else {
    // Crisp upward submit arrow
    ctx.strokeStyle = iconColor;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(0, btnR * 0.42);
    ctx.lineTo(0, -btnR * 0.42);
    ctx.moveTo(-btnR * 0.34, -btnR * 0.08);
    ctx.lineTo(0, -btnR * 0.42);
    ctx.lineTo(btnR * 0.34, -btnR * 0.08);
    ctx.stroke();
  }
  ctx.restore();

  ctx.restore();
}

/**
 * 2. Architectural Trim-Path Elbow Callout Pointer
 * Ultra-crisp short high-entropy label (<= 8 chars) with solid paper backing pill so it never clashes with hatching or dark solids.
 */
export function drawCalloutPointer(ctx, anchorX, anchorY, palette, opts = {}) {
  const p = Math.max(0, Math.min(1, opts.progress ?? 1));
  if (p <= 0.01) return;

  const dx = opts.dx ?? 72;
  const dy = opts.dy ?? -48;
  const dir = dx >= 0 ? 1 : -1;
  const elbowX = anchorX + dx;
  const elbowY = anchorY + dy;
  const tailLen = opts.tailLen ?? 88;
  const endX = elbowX + dir * tailLen;

  const lineP = Math.min(1, p / 0.55);
  const textP = Math.max(0, (p - 0.38) / 0.62);

  ctx.save();
  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Anchor hollow precision node
  ctx.fillStyle = palette.bg;
  ctx.beginPath();
  ctx.arc(anchorX, anchorY, 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Trim-path two-segment elbow line
  const seg1Len = Math.hypot(dx, dy);
  const totalLen = seg1Len + tailLen;
  const drawLen = totalLen * lineP;
  ctx.beginPath();
  ctx.moveTo(anchorX, anchorY);
  if (drawLen <= seg1Len) {
    const f = drawLen / Math.max(1, seg1Len);
    ctx.lineTo(anchorX + dx * f, anchorY + dy * f);
  } else {
    ctx.lineTo(elbowX, elbowY);
    const f2 = (drawLen - seg1Len) / Math.max(1, tailLen);
    ctx.lineTo(elbowX + dir * tailLen * f2, elbowY);
  }
  ctx.stroke();

  if (textP > 0.01 && opts.label) {
    ctx.globalAlpha = textP;
    const label = String(opts.label);
    const sub = opts.sub ? String(opts.sub) : "";
    const fontSize = opts.fontSize ?? 21;
    ctx.font = `700 ${fontSize}px ${FONT_STACK}`;
    const tw = ctx.measureText(label).width;
    const pillPadX = 12;
    const pillW = Math.max(tw + pillPadX * 2, tailLen * 0.9);
    const pillH = sub ? fontSize * 2.2 : fontSize * 1.55;
    const px = dir > 0 ? elbowX + 6 : elbowX - pillW - 6;
    const py = elbowY - pillH - 6;

    // Solid archival paper backing pill (anti-overlap legibility!)
    ctx.fillStyle = palette.cardBg;
    ctx.strokeStyle = palette.cardBorder;
    ctx.lineWidth = 1.3;
    roundRectPath(ctx, px, py, pillW, pillH, 6);
    ctx.fill();
    ctx.stroke();

    // Accent micro-bar on left edge
    if (opts.accent && palette.accents[opts.accent]) {
      ctx.fillStyle = palette.accents[opts.accent];
      ctx.fillRect(px + 1.5, py + 5, 3.5, pillH - 10);
    }

    ctx.fillStyle = palette.ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, px + pillPadX + (opts.accent ? 4 : 0), sub ? py + fontSize * 0.72 : py + pillH * 0.52);

    if (sub) {
      ctx.fillStyle = palette.lineMuted;
      ctx.font = `600 ${Math.round(fontSize * 0.62)}px ${MONO_STACK}`;
      ctx.fillText(sub, px + pillPadX + (opts.accent ? 4 : 0), py + pillH - fontSize * 0.56);
    }
  }
  ctx.restore();
}

/**
 * 3. Architectural Dimension Axis Bar (e.g. measuring 2D -> 3D spatial calibration)
 */
export function drawDimensionAxis(ctx, x1, y1, x2, y2, label, palette, alpha = 1) {
  if (alpha <= 0.01) return;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 12) return;
  const nx = -dy / len;
  const ny = dx / len;
  const tick = 7;

  ctx.save();
  ctx.globalAlpha = alpha * 0.8;
  ctx.strokeStyle = palette.lineMuted;
  ctx.lineWidth = 1.3;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.setLineDash([]);

  // End perpendicular ticks
  ctx.beginPath();
  ctx.moveTo(x1 - nx * tick, y1 - ny * tick);
  ctx.lineTo(x1 + nx * tick, y1 + ny * tick);
  ctx.moveTo(x2 - nx * tick, y2 - ny * tick);
  ctx.lineTo(x2 + nx * tick, y2 + ny * tick);
  ctx.stroke();

  if (label) {
    const mx = (x1 + x2) * 0.5;
    const my = (y1 + y2) * 0.5;
    ctx.font = `600 15px ${MONO_STACK}`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = palette.bg;
    ctx.fillRect(mx - tw * 0.5 - 6, my - 10, tw + 12, 20);
    ctx.fillStyle = palette.inkSoft;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, mx, my);
  }
  ctx.restore();
}

/**
 * 4. Editorial High-Entropy Short Title / Phase Kicker (2-8 chars only, strictly anti-PPT!)
 */
export function drawEditorialKicker(ctx, width, height, palette, opts = {}) {
  const alpha = opts.alpha ?? 1;
  if (alpha <= 0.01 || !opts.title) return;

  const isPortrait = height > width;
  const fontSize = opts.fontSize ?? Math.round(Math.min(width, height) * (isPortrait ? 0.052 : 0.044));
  const x = opts.x ?? width * 0.5;
  const y = opts.y ?? (isPortrait ? height * 0.11 : height * 0.11);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = opts.align ?? "center";
  ctx.textBaseline = "middle";

  if (opts.kicker) {
    ctx.font = `700 ${Math.round(fontSize * 0.36)}px ${MONO_STACK}`;
    ctx.fillStyle = opts.accent ? (palette.accents[opts.accent] || palette.lineMuted) : palette.lineMuted;
    ctx.fillText(opts.kicker, x, y - fontSize * 0.96);
  }

  ctx.font = `900 ${fontSize}px ${FONT_STACK}`;
  ctx.fillStyle = palette.ink;
  ctx.fillText(opts.title, x, y);

  // Subtle architectural rule underline
  const tw = ctx.measureText(opts.title).width;
  const lineW = Math.min(tw * 0.42, 120) * (opts.ruleProgress ?? 1);
  if (lineW > 2) {
    ctx.strokeStyle = opts.accent ? (palette.accents[opts.accent] || palette.ink) : palette.ink;
    ctx.lineWidth = 2.4;
    const lx = (opts.align === "left") ? x : (opts.align === "right" ? x - lineW : x - lineW * 0.5);
    ctx.beginPath();
    ctx.moveTo(lx, y + fontSize * 0.68);
    ctx.lineTo(lx + lineW, y + fontSize * 0.68);
    ctx.stroke();
  }
  ctx.restore();
}
