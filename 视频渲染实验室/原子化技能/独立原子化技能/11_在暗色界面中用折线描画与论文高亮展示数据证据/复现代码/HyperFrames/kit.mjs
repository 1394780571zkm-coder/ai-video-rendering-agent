// Complete Modular Visual Components Library (U01 + U02 + Generalized Cross-Domain Kit)
// Enforces 三大构成美学 (Plane/Color/3D) + 12 Principles of Animation + Selective Bloom Separation.
// Zero CSS/canvas backdrop gradients. 100% deterministic pure rendering from (time, state).

import {
  clamp, lerp, invLerp, expoOut, cubicOut, cubicInOut, quintInOut,
  backOut, springPop, staggerProgress, mulberry32,
} from "./motion.mjs";
import { evalCurveAtX, evalCurveAtY, tangentExtrapolation } from "./curves.mjs";

const FONT_SANS = '"Bahnschrift", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif';
const FONT_MONO = '"Consolas", "Cascadia Mono", "Bahnschrift", monospace';
const FONT_SERIF = '"Georgia", "Times New Roman", "Songti SC", serif';

// --- Rounded Rect Path Helper ---
export function roundRectPath(ctx, x, y, w, h, r = 8) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// --- Data Coordinate <-> Pixel Coordinate Mapper ---
export function createChartMapper(rect, dataset) {
  const { x, y, w, h } = rect;
  const toPxX = (dx) => x + ((dx - dataset.xMin) / Math.max(1e-9, dataset.xMax - dataset.xMin)) * w;
  const toPxY = (dy) => y + h - ((dy - dataset.yMin) / Math.max(1e-9, dataset.yMax - dataset.yMin)) * h;
  return { rect, toPxX, toPxY };
}

// --- 1. Deep Z-Plane Architectural Grid + Domain Blueprint Schematic (Z = -220) ---
// Provides genuine spatial grounding & 3D parallax WITHOUT any backdrop gradient!
export function drawDeepBackdropSchematic(ctx, W, H, palette, time, style = "telemetry_grid", intensity = 1.0) {
  if (intensity <= 0.005) return;
  ctx.save();

  // Subtle architectural vector micro-grid (never gradients)
  const step = Math.round(Math.min(W, H) / 14);
  ctx.strokeStyle = palette.microGrid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let gx = -step * 2; gx <= W + step * 2; gx += step) {
    ctx.moveTo(gx + 0.5, -step * 2);
    ctx.lineTo(gx + 0.5, H + step * 2);
  }
  for (let gy = -step * 2; gy <= H + step * 2; gy += step) {
    ctx.moveTo(-step * 2, gy + 0.5);
    ctx.lineTo(W + step * 2, gy + 0.5);
  }
  ctx.stroke();

  // Subtle intersection registration crosshairs (+)
  ctx.strokeStyle = "rgba(216, 228, 240, 0.055)";
  ctx.beginPath();
  for (let gx = step; gx < W; gx += step * 2) {
    for (let gy = step; gy < H; gy += step * 2) {
      ctx.moveTo(gx - 4, gy + 0.5);
      ctx.lineTo(gx + 5, gy + 0.5);
      ctx.moveTo(gx + 0.5, gy - 4);
      ctx.lineTo(gx + 0.5, gy + 5);
    }
  }
  ctx.stroke();

  // Domain-specific low-contrast blueprint silhouette (shows subtly through translucent glass panel with 3D parallax!)
  ctx.globalAlpha = 0.145 * intensity;
  ctx.strokeStyle = palette.ensembleStroke;
  ctx.fillStyle = palette.ensembleStroke;
  const cx = W * 0.5;
  const cy = H * 0.5;
  const R = Math.min(W, H) * 0.32;

  if (style === "wafer_die" || style === "cell_blueprint") {
    // Precision hardware die / multi-layer module wireframe
    const bw = R * 1.45;
    const bh = R * 1.08;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(cx - bw * 0.5, cy - bh * 0.5, bw, bh);
    ctx.strokeRect(cx - bw * 0.36, cy - bh * 0.36, bw * 0.72, bh * 0.72);
    // Internal bus grid cells
    const cols = 6, rows = 4;
    const cw = (bw * 0.62) / cols;
    const ch = (bh * 0.62) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const bx = cx - bw * 0.31 + c * cw + 4;
        const by = cy - bh * 0.31 + r * ch + 4;
        ctx.strokeRect(bx, by, cw - 8, ch - 8);
      }
    }
    // Pin traces along perimeter
    for (let i = -5; i <= 5; i++) {
      const px = cx + i * (bw / 13);
      ctx.beginPath();
      ctx.moveTo(px, cy - bh * 0.5);
      ctx.lineTo(px, cy - bh * 0.5 - 18);
      ctx.moveTo(px, cy + bh * 0.5);
      ctx.lineTo(px, cy + bh * 0.5 + 18);
      ctx.stroke();
    }
  } else if (style === "orbital_rings") {
    // Concentric precision radar / aerospace coordinate rings
    ctx.lineWidth = 1.2;
    for (let k = 1; k <= 4; k++) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * (0.35 + k * 0.24), 0, Math.PI * 2);
      ctx.stroke();
    }
    const rot = time * 0.06;
    for (let a = 0; a < 8; a++) {
      const ang = rot + (a * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * R * 0.3, cy + Math.sin(ang) * R * 0.3);
      ctx.lineTo(cx + Math.cos(ang) * R * 1.38, cy + Math.sin(ang) * R * 1.38);
      ctx.stroke();
    }
  } else if (style === "network_mesh") {
    // Distributed cluster / neural topology blueprint
    const rng = mulberry32(8821);
    const pts = [];
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + time * 0.015;
      const rad = R * (0.55 + rng() * 0.72);
      pts.push({ x: cx + Math.cos(ang) * rad * 1.35, y: cy + Math.sin(ang) * rad * 0.82 });
    }
    ctx.lineWidth = 1;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
        if (d < R * 0.85) {
          ctx.beginPath();
          ctx.moveTo(pts[i].x, pts[i].y);
          ctx.lineTo(pts[j].x, pts[j].y);
          ctx.stroke();
        }
      }
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (style === "molecule_lattice") {
    // Hexagonal clinical / materials lattice
    const hexR = R * 0.28;
    const dx = hexR * 1.732;
    const dy = hexR * 1.5;
    ctx.lineWidth = 1.2;
    for (let row = -2; row <= 2; row++) {
      for (let col = -3; col <= 3; col++) {
        const hx = cx + col * dx + (row % 2 ? dx * 0.5 : 0);
        const hy = cy + row * dy;
        ctx.beginPath();
        for (let v = 0; v < 6; v++) {
          const ang = (v * Math.PI) / 3 + Math.PI / 6;
          const vx = hx + Math.cos(ang) * hexR * 0.92;
          const vy = hy + Math.sin(ang) * hexR * 0.92;
          if (v === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
  }

  // Subtle floating coordinate dust particles (Principle 8: Secondary Action, zero dead frames)
  const dustRng = mulberry32(4219);
  ctx.globalAlpha = 0.14 * intensity;
  ctx.fillStyle = palette.accent;
  for (let i = 0; i < 22; i++) {
    const baseX = dustRng() * W;
    const baseY = dustRng() * H;
    const speedX = (dustRng() - 0.5) * 8;
    const speedY = -3 - dustRng() * 7;
    const px = ((baseX + time * speedX) % W + W) % W;
    const py = ((baseY + time * speedY) % H + H) % H;
    const sz = 1.2 + dustRng() * 1.8;
    const twinkle = 0.45 + 0.55 * Math.sin(time * (1.2 + dustRng() * 1.8) + i);
    ctx.globalAlpha = 0.11 * twinkle * intensity;
    ctx.fillRect(px, py, sz, sz);
  }

  ctx.restore();
}

// --- 2. Precision Laboratory Instrument Frame ---
export function drawInstrumentFrame(ctx, frameRect, palette, meta = {}, alpha = 1.0, scaleRef = 1.0) {
  if (alpha <= 0.005) return;
  const { x, y, w, h } = frameRect;
  ctx.save();
  ctx.globalAlpha = alpha;

  // Solid matte dark panel interior (no gradient!)
  roundRectPath(ctx, x, y, w, h, 10 * scaleRef);
  ctx.fillStyle = palette.panelBg;
  ctx.fill();

  // Crisp 1px instrument border
  ctx.strokeStyle = palette.frameBorder;
  ctx.lineWidth = Math.max(1, 1.2 * scaleRef);
  ctx.stroke();

  // Top specular micro-edge (adds tactile 3D glass/metal bevel thickness)
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + 14 * scaleRef, y + 0.5);
  ctx.lineTo(x + w - 14 * scaleRef, y + 0.5);
  ctx.stroke();

  // Precision corner L-reticles
  const arm = 12 * scaleRef;
  ctx.strokeStyle = palette.accentMuted;
  ctx.lineWidth = Math.max(1.2, 1.5 * scaleRef);
  ctx.beginPath();
  // TL
  ctx.moveTo(x, y + arm); ctx.lineTo(x, y); ctx.lineTo(x + arm, y);
  // TR
  ctx.moveTo(x + w - arm, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + arm);
  // BL
  ctx.moveTo(x, y + h - arm); ctx.lineTo(x, y + h); ctx.lineTo(x + arm, y + h);
  // BR
  ctx.moveTo(x + w - arm, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - arm);
  ctx.stroke();

  // Header typography (Plane Composition: bold cinema 4-level hierarchy)
  const padX = 32 * scaleRef;
  const headerY = y + 40 * scaleRef;
  if (meta.title) {
    ctx.fillStyle = palette.titleText;
    ctx.font = `700 ${Math.round(28 * scaleRef)}px ${FONT_SANS}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    // Truncate cleanly if chart is narrowed during horizontal split
    const maxTitleW = w > 760 * scaleRef ? w * 0.56 : w - padX * 2;
    ctx.fillText(meta.title, x + padX, headerY, maxTitleW);
  }
  if (meta.subtitle && w > 760 * scaleRef) {
    ctx.fillStyle = palette.metaText;
    ctx.font = `500 ${Math.round(16 * scaleRef)}px ${FONT_MONO}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(meta.subtitle, x + w - padX, headerY, w * 0.38);
  }
  if (meta.citation) {
    ctx.fillStyle = palette.metaText;
    ctx.globalAlpha = alpha * 0.78;
    ctx.font = `400 ${Math.round(13 * scaleRef)}px ${FONT_MONO}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText(meta.citation, x + w - padX, y + h - 12 * scaleRef);
  }

  ctx.restore();
}

// --- 3. Animated L-Axes, Precision Ticks, Interior Grid & Dual-Axis Projection Highlights ---
export function drawAxesAndGrid(ctx, bloomCtx, mapper, dataset, palette, opts = {}) {
  const {
    axisProgress = 1,
    gridAlpha = 1,
    scaleRef = 1,
    highlightXRange = null, // [x0, x1] in data units
    highlightYRange = null, // [y0, y1] in data units
    highlightProgress = 0,
    time = 0,
  } = opts;
  const { x, y, w, h } = mapper.rect;
  const p = expoOut(clamp(axisProgress));

  ctx.save();

  // Interior subtle coordinate grid
  if (gridAlpha > 0.01) {
    ctx.globalAlpha = gridAlpha;
    ctx.strokeStyle = palette.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const yt of dataset.yTicks) {
      const py = Math.round(mapper.toPxY(yt)) + 0.5;
      ctx.moveTo(x, py);
      ctx.lineTo(x + w * p, py);
    }
    for (const xt of dataset.xTicks) {
      const px = Math.round(mapper.toPxX(xt)) + 0.5;
      ctx.moveTo(px, y + h);
      ctx.lineTo(px, y + h - h * p);
    }
    ctx.stroke();
  }

  // Animated L-Axes extending smoothly from origin (x, y+h)
  ctx.globalAlpha = 1;
  ctx.strokeStyle = palette.axisLine;
  ctx.lineWidth = Math.max(1.2, 1.6 * scaleRef);
  ctx.beginPath();
  // Y-axis upward
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + h - h * p);
  // X-axis rightward
  ctx.moveTo(x, y + h);
  ctx.lineTo(x + w * p, y + h);
  ctx.stroke();

  // Ticks and axis numeric labels
  if (gridAlpha > 0.01) {
    ctx.globalAlpha = gridAlpha;
    ctx.fillStyle = palette.axisTickText;
    ctx.font = `500 ${Math.round(15 * scaleRef)}px ${FONT_MONO}`;
    const tickLen = 6 * scaleRef;

    // Y ticks
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const yt of dataset.yTicks) {
      const py = mapper.toPxY(yt);
      ctx.beginPath();
      ctx.moveTo(x - tickLen, py);
      ctx.lineTo(x, py);
      ctx.stroke();
      ctx.fillText(formatTick(yt), x - tickLen - 8 * scaleRef, py);
    }

    // X ticks
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const xt of dataset.xTicks) {
      const px = mapper.toPxX(xt);
      ctx.beginPath();
      ctx.moveTo(px, y + h);
      ctx.lineTo(px, y + h + tickLen);
      ctx.stroke();
      ctx.fillText(formatTick(xt), px, y + h + tickLen + 7 * scaleRef);
    }

    // Axis titles
    ctx.fillStyle = palette.axisTickText;
    ctx.font = `600 ${Math.round(17 * scaleRef)}px ${FONT_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(dataset.xLabel, x + w * 0.5, y + h + 34 * scaleRef);

    ctx.save();
    ctx.translate(x - 66 * scaleRef, y + h * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(dataset.yLabel, 0, 0);
    ctx.restore();
  }

  // Dual-Axis Projection Highlight Bars (U02-S10: 75%-90% Y-axis & X-axis luminous segment!)
  if (highlightProgress > 0.01) {
    const hp = expoOut(clamp(highlightProgress));
    const drawProj = (targetCtx, lineW, col) => {
      targetCtx.save();
      targetCtx.strokeStyle = col;
      targetCtx.lineWidth = lineW;
      targetCtx.lineCap = "round";
      if (highlightYRange) {
        const py0 = mapper.toPxY(highlightYRange[0]);
        const py1 = mapper.toPxY(highlightYRange[1]);
        const midY = (py0 + py1) * 0.5;
        targetCtx.beginPath();
        targetCtx.moveTo(x, lerp(midY, py0, hp));
        targetCtx.lineTo(x, lerp(midY, py1, hp));
        targetCtx.stroke();
      }
      if (highlightXRange) {
        const px0 = mapper.toPxX(highlightXRange[0]);
        const px1 = mapper.toPxX(highlightXRange[1]);
        const midX = (px0 + px1) * 0.5;
        targetCtx.beginPath();
        targetCtx.moveTo(lerp(midX, px0, hp), y + h);
        targetCtx.lineTo(lerp(midX, px1, hp), y + h);
        targetCtx.stroke();
      }
      targetCtx.restore();
    };
    drawProj(ctx, 3.6 * scaleRef, palette.accentBright);
    if (bloomCtx) drawProj(bloomCtx, 6.5 * scaleRef, palette.accent);

    // Micro-scanner pulse traveling along the highlighted Y-axis bracket (Secondary Action)
    if (highlightYRange && hp > 0.8) {
      const scanT = (Math.sin(time * 2.6) + 1) * 0.5;
      const sy = lerp(mapper.toPxY(highlightYRange[0]), mapper.toPxY(highlightYRange[1]), scanT);
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(x, sy, 3.0 * scaleRef, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

// --- 4. Ensemble Multi-Trajectory Fanning Curves ---
export function drawEnsembleCurves(ctx, mapper, dataset, palette, opts = {}) {
  const {
    drawProgress = 1.0,
    dimFactor = 1.0,     // 1.0 = full ensemble prominence, 0.28 = spotlight dimmed
    scaleRef = 1.0,
    excludeIndices = [],
  } = opts;
  if (drawProgress <= 0.002 || dimFactor <= 0.01) return;

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = palette.ensembleStroke;
  ctx.lineWidth = Math.max(0.85, 1.05 * scaleRef);

  const excl = new Set(excludeIndices);
  for (let i = 0; i < dataset.members.length; i++) {
    if (excl.has(i)) continue;
    const m = dataset.members[i];
    // Staggered organic wave reveal (Principle 5: Overlapping Action)
    const localU = clamp((drawProgress - m.staggerOffset * 0.45) / (0.55 / m.speedMult));
    if (localU <= 0.002) continue;
    const eased = cubicOut(localU);
    ctx.globalAlpha = m.baseAlpha * dimFactor;
    strokePartialPolyline(ctx, m.points, mapper, eased);
  }
  ctx.restore();
}

// --- 5. Luminous Highlight / Trend Curve + Selective Bloom + Traveling Data Photon ---
export function drawHighlightCurve(ctx, bloomCtx, mapper, points, palette, opts = {}) {
  const {
    progress = 1.0,
    alpha = 1.0,
    lineWidth = 2.8,
    color = null,
    bloomColor = null,
    scaleRef = 1.0,
    showHeadSpark = true,
    showPulse = true,
    time = 0,
  } = opts;
  if (progress <= 0.002 || alpha <= 0.005 || !points || points.length < 2) return;

  const col = color || palette.accent;
  const bCol = bloomColor || palette.accentBright;
  const eased = cubicOut(clamp(progress));

  // Main crisp pass
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = col;
  ctx.lineWidth = lineWidth * scaleRef;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const head = strokePartialPolyline(ctx, points, mapper, eased);

  // Inner bright specular core along the curve for unmistakable luminance hierarchy
  ctx.strokeStyle = bCol;
  ctx.globalAlpha = alpha * 0.55;
  ctx.lineWidth = Math.max(1.0, lineWidth * 0.42 * scaleRef);
  strokePartialPolyline(ctx, points, mapper, eased);
  ctx.restore();

  // Selective Bloom pass (0px misalignment!)
  if (bloomCtx) {
    bloomCtx.save();
    bloomCtx.globalAlpha = alpha * 0.92;
    bloomCtx.strokeStyle = col;
    bloomCtx.lineWidth = (lineWidth * 2.2) * scaleRef;
    bloomCtx.lineJoin = "round";
    bloomCtx.lineCap = "round";
    strokePartialPolyline(bloomCtx, points, mapper, eased);
    bloomCtx.restore();
  }

  // Drawing head spark while actively tracing
  if (showHeadSpark && head && eased > 0.02 && eased < 0.995) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(head.px, head.py, 3.8 * scaleRef, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.globalAlpha = alpha;
      bloomCtx.fillStyle = bCol;
      bloomCtx.beginPath();
      bloomCtx.arc(head.px, head.py, 9.5 * scaleRef, 0, Math.PI * 2);
      bloomCtx.fill();
      bloomCtx.restore();
    }
  }

  // Secondary Action: Traveling energy photon gently sweeping finished curve so held frames stay alive
  if (showPulse && eased >= 0.98 && alpha > 0.45) {
    const pulseU = (time * 0.28) % 1.0;
    const pt = samplePolylineAtU(points, pulseU);
    const px = mapper.toPxX(pt.x);
    const py = mapper.toPxY(pt.y);
    const edgeFade = Math.sin(pulseU * Math.PI);
    ctx.save();
    ctx.globalAlpha = alpha * edgeFade * 0.85;
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(px, py, 2.8 * scaleRef, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.globalAlpha = alpha * edgeFade * 0.9;
      bloomCtx.fillStyle = bCol;
      bloomCtx.beginPath();
      bloomCtx.arc(px, py, 8.5 * scaleRef, 0, Math.PI * 2);
      bloomCtx.fill();
      bloomCtx.restore();
    }
  }
}

// --- 6. Horizontal Span Caliper (U01-S03: 80% guide + double-ended spread measurement) ---
export function drawSpanCaliper(ctx, bloomCtx, mapper, curveA, curveB, targetY, palette, opts = {}) {
  const {
    progress = 1.0,
    alpha = 1.0,
    label = "",
    yTickLabel = "",
    scaleRef = 1.0,
  } = opts;
  if (progress <= 0.01 || alpha <= 0.01) return;

  const xA = evalCurveAtY(curveA.points, targetY);
  const xB = evalCurveAtY(curveB.points, targetY);
  if (xA === null || xB === null) return;

  const p = expoOut(clamp(progress));
  const py = mapper.toPxY(targetY);
  const px0 = mapper.rect.x;
  const pxA = mapper.toPxX(Math.min(xA, xB));
  const pxB = mapper.toPxX(Math.max(xA, xB));

  ctx.save();
  ctx.globalAlpha = alpha;

  // Guide line shooting from Y-axis to curve A
  ctx.strokeStyle = palette.accentMuted;
  ctx.lineWidth = 1.2 * scaleRef;
  ctx.setLineDash([5 * scaleRef, 4 * scaleRef]);
  ctx.beginPath();
  ctx.moveTo(px0, py);
  ctx.lineTo(lerp(px0, pxA, clamp(p * 1.6)), py);
  ctx.stroke();
  ctx.setLineDash([]);

  // Y-axis micro pill
  if (yTickLabel && p > 0.15) {
    ctx.fillStyle = palette.accentBright;
    ctx.font = `700 ${Math.round(16 * scaleRef)}px ${FONT_MONO}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(yTickLabel, px0 + 10 * scaleRef, py - 6 * scaleRef);
  }

  // Span caliper bar between curve A & curve B
  const spanP = expoOut(clamp((progress - 0.22) / 0.78));
  if (spanP > 0.01) {
    const endX = lerp(pxA, pxB, spanP);
    ctx.strokeStyle = palette.accentBright;
    ctx.lineWidth = 2.4 * scaleRef;
    ctx.beginPath();
    ctx.moveTo(pxA, py);
    ctx.lineTo(endX, py);
    ctx.stroke();

    // End tick caps
    const capH = 9 * scaleRef;
    ctx.beginPath();
    ctx.moveTo(pxA, py - capH); ctx.lineTo(pxA, py + capH);
    if (spanP > 0.85) {
      ctx.moveTo(pxB, py - capH); ctx.lineTo(pxB, py + capH);
    }
    ctx.stroke();

    // Glowing lock dots
    drawGlowDot(ctx, bloomCtx, pxA, py, 5.0 * scaleRef, palette.accentBright, palette.accent, alpha);
    if (spanP > 0.85) {
      drawGlowDot(ctx, bloomCtx, pxB, py, 5.0 * scaleRef, palette.accentBright, palette.accent, alpha);
    }

    // Dark-backed protected callout pill
    if (label && spanP > 0.45) {
      const lblA = alpha * expoOut(clamp((spanP - 0.45) / 0.55));
      drawProtectedPill(ctx, (pxA + pxB) * 0.5, py + 32 * scaleRef, label, palette, {
        alpha: lblA,
        scaleRef,
        fontSize: 22,
        bold: true,
        accentText: true,
        boundsRect: mapper.rect,
      });
    }
  }
  ctx.restore();
}

// --- 7. Honest-Scale Slope Delta Triangle (U01-S06 vs S08: -2.6% vs -14%) ---
export function drawSlopeTriangle(ctx, bloomCtx, mapper, points, xStart, xEnd, palette, opts = {}) {
  const {
    progress = 1.0,
    alpha = 1.0,
    runLabel = "",
    deltaLabel = "",
    emphasize = false,
    scaleRef = 1.0,
  } = opts;
  if (progress <= 0.01 || alpha <= 0.01) return;

  const yStart = evalCurveAtX(points, xStart);
  const yEnd = evalCurveAtX(points, xEnd);
  if (yStart === null || yEnd === null) return;

  const px1 = mapper.toPxX(xStart);
  const py1 = mapper.toPxY(yStart);
  const px2 = mapper.toPxX(xEnd);
  const py2 = mapper.toPxY(yEnd);

  // Two-stage draw: horizontal run first (0..0.45), then dramatic vertical drop/rise (0.42..1.0)
  const runP = expoOut(clamp(progress / 0.48));
  const dropP = expoOut(clamp((progress - 0.38) / 0.62));

  ctx.save();
  ctx.globalAlpha = alpha;

  // Subtle translucent triangle fill once drop finishes
  if (dropP > 0.1) {
    ctx.fillStyle = emphasize ? palette.accentAreaDeep : palette.accentArea;
    ctx.globalAlpha = alpha * dropP * 0.7;
    ctx.beginPath();
    ctx.moveTo(px1, py1);
    ctx.lineTo(px2, py1);
    ctx.lineTo(px2, lerp(py1, py2, dropP));
    ctx.closePath();
    ctx.fill();
  }

  // Horizontal run leg
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = palette.axisTickText;
  ctx.lineWidth = 1.4 * scaleRef;
  ctx.setLineDash([4 * scaleRef, 3 * scaleRef]);
  ctx.beginPath();
  ctx.moveTo(px1, py1);
  ctx.lineTo(lerp(px1, px2, runP), py1);
  ctx.stroke();
  ctx.setLineDash([]);

  // Run label above horizontal bar
  if (runLabel && runP > 0.35) {
    ctx.fillStyle = palette.axisTickText;
    ctx.font = `600 ${Math.round(15 * scaleRef)}px ${FONT_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(runLabel, (px1 + px2) * 0.5, py1 - 9 * scaleRef);
  }

  // Vertical rise/drop leg (highlighted in glowing accent!)
  if (dropP > 0.01) {
    const curY = lerp(py1, py2, dropP);
    const legW = (emphasize ? 3.8 : 2.6) * scaleRef;
    ctx.strokeStyle = emphasize ? palette.accentBright : palette.accent;
    ctx.lineWidth = legW;
    ctx.beginPath();
    ctx.moveTo(px2, py1);
    ctx.lineTo(px2, curY);
    ctx.stroke();

    if (bloomCtx && emphasize) {
      bloomCtx.save();
      bloomCtx.globalAlpha = alpha * 0.9;
      bloomCtx.strokeStyle = palette.accent;
      bloomCtx.lineWidth = 7 * scaleRef;
      bloomCtx.beginPath();
      bloomCtx.moveTo(px2, py1);
      bloomCtx.lineTo(px2, curY);
      bloomCtx.stroke();
      bloomCtx.restore();
    }

    // Right-angle corner mark
    const sq = Math.min(10 * scaleRef, Math.abs(py2 - py1) * 0.45, Math.abs(px2 - px1) * 0.3);
    if (sq > 2.5) {
      const sgnY = Math.sign(py2 - py1) || 1;
      ctx.strokeStyle = palette.axisTickText;
      ctx.lineWidth = 1.2 * scaleRef;
      ctx.beginPath();
      ctx.moveTo(px2 - sq, py1);
      ctx.lineTo(px2 - sq, py1 + sq * sgnY);
      ctx.lineTo(px2, py1 + sq * sgnY);
      ctx.stroke();
    }

    // Delta readout cleanly offset to the right (protected dark backing)
    if (deltaLabel && dropP > 0.45) {
      const lblA = alpha * expoOut(clamp((dropP - 0.45) / 0.55));
      const midY = (py1 + py2) * 0.5;
      drawProtectedPill(ctx, px2 + (emphasize ? 78 : 62) * scaleRef, midY, deltaLabel, palette, {
        alpha: lblA,
        scaleRef,
        fontSize: emphasize ? 28 : 20,
        bold: true,
        accentText: true,
        boundsRect: mapper.rect,
      });
    }
  }
  ctx.restore();
}

// --- 8. Phase Vertical Divider + Regime Header Badges + Optional Shaded Band ---
export function drawPhaseDivider(ctx, bloomCtx, mapper, splitX, palette, opts = {}) {
  const {
    progress = 1.0,
    alpha = 1.0,
    leftTitle = "",
    rightTitle = "",
    shadeRight = false,
    shadeLeft = false,
    bandLabel = "",
    scaleRef = 1.0,
  } = opts;
  if (progress <= 0.01 || alpha <= 0.01) return;

  const px = mapper.toPxX(splitX);
  const { x, y, w, h } = mapper.rect;
  const p = expoOut(clamp(progress));

  ctx.save();
  ctx.globalAlpha = alpha;

  // Optional shaded acceleration/risk band
  if (shadeRight) {
    const bw = Math.max(0, (x + w - px) * p);
    ctx.fillStyle = palette.accentBand;
    ctx.fillRect(px, y, bw, h);
    if (bandLabel && p > 0.4) {
      ctx.fillStyle = palette.accentBright;
      ctx.font = `700 ${Math.round(18 * scaleRef)}px ${FONT_SANS}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(bandLabel, Math.min(px + 18 * scaleRef, x + w - 135 * scaleRef), y + 18 * scaleRef);
    }
  } else if (shadeLeft) {
    const bw = Math.max(0, (px - x) * p);
    ctx.fillStyle = palette.accentBand;
    ctx.fillRect(px - bw, y, bw, h);
  }

  // Vertical glowing dashed divider shooting top-to-bottom
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 1.8 * scaleRef;
  ctx.setLineDash([7 * scaleRef, 5 * scaleRef]);
  ctx.beginPath();
  ctx.moveTo(px, y);
  ctx.lineTo(px, y + h * p);
  ctx.stroke();
  ctx.setLineDash([]);

  if (bloomCtx) {
    bloomCtx.save();
    bloomCtx.globalAlpha = alpha * 0.48;
    bloomCtx.strokeStyle = palette.accent;
    bloomCtx.lineWidth = 4.0 * scaleRef;
    bloomCtx.beginPath();
    bloomCtx.moveTo(px, y);
    bloomCtx.lineTo(px, y + h * p);
    bloomCtx.stroke();
    bloomCtx.restore();
  }

  // Phase headers (cleanly inset below top plot border so camera tilt never clips)
  if (leftTitle) {
    drawProtectedPill(ctx, x + 128 * scaleRef, y + 32 * scaleRef, leftTitle, palette, {
      alpha: alpha * clamp(p * 1.4),
      scaleRef,
      fontSize: 18,
      bold: true,
      boundsRect: mapper.rect,
    });
  }
  if (rightTitle) {
    drawProtectedPill(ctx, Math.min(px + 128 * scaleRef, x + w - 128 * scaleRef), y + 32 * scaleRef, rightTitle, palette, {
      alpha: alpha * clamp(p * 1.4),
      scaleRef,
      fontSize: 18,
      bold: true,
      accentText: true,
      boundsRect: mapper.rect,
    });
  }

  ctx.restore();
}

// --- 9. Inflection Point Target Lock + Breathing Radar Rings + Kinetic Probe Dots ---
export function drawInflectionTarget(ctx, bloomCtx, mapper, dataX, dataY, palette, opts = {}) {
  const {
    progress = 1.0,
    alpha = 1.0,
    label = "",
    guideToY = false,
    guideToX = false,
    probePoints = null, // optional array of {x,y} along curve
    probeProgress = 0,
    time = 0,
    scaleRef = 1.0,
  } = opts;
  if (progress <= 0.01 || alpha <= 0.01) return;

  const px = mapper.toPxX(dataX);
  const py = mapper.toPxY(dataY);
  const pop = springPop(clamp(progress), 2.2, 5.2);

  ctx.save();
  ctx.globalAlpha = alpha;

  // Optional axis guide crosshairs shooting to Y and X axes
  const gP = expoOut(clamp(progress));
  if (guideToY) {
    ctx.strokeStyle = palette.accentMuted;
    ctx.lineWidth = 1.2 * scaleRef;
    ctx.setLineDash([4 * scaleRef, 4 * scaleRef]);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(lerp(px, mapper.rect.x, gP), py);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (guideToX) {
    ctx.strokeStyle = palette.accentMuted;
    ctx.lineWidth = 1.2 * scaleRef;
    ctx.setLineDash([4 * scaleRef, 4 * scaleRef]);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, lerp(py, mapper.rect.y + mapper.rect.h, gP));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Breathing expanding radar rings (Secondary Action)
  for (let rIdx = 0; rIdx < 2; rIdx++) {
    const cycle = (time * 0.72 + rIdx * 0.5) % 1.0;
    const ringR = (8 + cycle * 24) * scaleRef * clamp(pop, 0, 1.3);
    const ringA = (1 - cycle) * 0.55 * alpha;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.4 * scaleRef;
    ctx.globalAlpha = ringA;
    ctx.beginPath();
    ctx.arc(px, py, ringR, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Outer crisp ring + luminous core dot
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = palette.accentBright;
  ctx.lineWidth = 2.0 * scaleRef;
  ctx.beginPath();
  ctx.arc(px, py, 9.5 * scaleRef * Math.max(0.1, pop), 0, Math.PI * 2);
  ctx.stroke();

  drawGlowDot(ctx, bloomCtx, px, py, 4.6 * scaleRef * Math.max(0.1, pop), "#FFFFFF", palette.accentBright, alpha);

  // Optional sequential kinetic probe dots along the bend (U01-S09)
  if (probePoints && probeProgress > 0.01) {
    for (let i = 0; i < probePoints.length; i++) {
      const pu = staggerProgress(probeProgress, i, probePoints.length, 0.65);
      if (pu <= 0.01) continue;
      const sc = backOut(pu, 1.8);
      const qx = mapper.toPxX(probePoints[i].x);
      const qy = mapper.toPxY(probePoints[i].y);
      ctx.globalAlpha = alpha * clamp(pu * 1.3) * 0.85;
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.3 * scaleRef;
      ctx.beginPath();
      ctx.arc(qx, qy, 4.4 * scaleRef * sc, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = palette.accentBright;
      ctx.beginPath();
      ctx.arc(qx, qy, 1.7 * scaleRef * sc, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Crisp protected callout label offset cleanly away from curve
  if (label && progress > 0.25) {
    const lblA = alpha * expoOut(clamp((progress - 0.25) / 0.55));
    const dirX = px > mapper.rect.x + mapper.rect.w * 0.65 ? -108 : 96;
    const dirY = py < mapper.rect.y + mapper.rect.h * 0.30 ? 44 : -42;
    drawProtectedPill(ctx, px + dirX * scaleRef, py + dirY * scaleRef, label, palette, {
      alpha: lblA,
      scaleRef,
      fontSize: 22,
      bold: true,
      accentText: true,
      boundsRect: mapper.rect,
    });
  }

  ctx.restore();
}

// --- 10. Linear Baseline + Nonlinear Residual Wedge Decomposition (U01-S10: 损耗① & 损耗②) ---
export function drawMechanismWedges(ctx, bloomCtx, mapper, dataset, points, palette, opts = {}) {
  const {
    progress1 = 0, // Area 1 (linear baseline area)
    progress2 = 0, // Area 2 (tangent extrapolation + nonlinear excess wedge)
    alpha = 1.0,
    label1 = "基础机制 ①",
    label2 = "叠加加速 ②",
    kneeX = null,
    scaleRef = 1.0,
  } = opts;
  if ((progress1 <= 0.01 && progress2 <= 0.01) || alpha <= 0.01 || points.length < 4) return;

  const isDecay = dataset.mode === "knee_decay";
  const x0 = points[0].x;
  const xLast = points[points.length - 1].x;
  const kX = kneeX ?? lerp(x0, xLast, 0.55);
  const tanXA = lerp(x0, kX, 0.15);
  const tanXB = lerp(x0, kX, 0.72);
  const refY = isDecay ? dataset.yMax : dataset.yMin;

  ctx.save();

  // Area 1: Linear Baseline Sweep (between refY ceiling/floor and extrapolated linear trend)
  if (progress1 > 0.01) {
    const p1 = expoOut(clamp(progress1));
    const maxX1 = lerp(x0, xLast, p1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = palette.accentArea;
    ctx.beginPath();
    ctx.moveTo(mapper.toPxX(x0), mapper.toPxY(refY));
    ctx.lineTo(mapper.toPxX(maxX1), mapper.toPxY(refY));
    const tanEndY = clamp(tangentExtrapolation(points, tanXA, tanXB, maxX1), dataset.yMin, dataset.yMax);
    ctx.lineTo(mapper.toPxX(maxX1), mapper.toPxY(tanEndY));
    ctx.lineTo(mapper.toPxX(x0), mapper.toPxY(points[0].y));
    ctx.closePath();
    ctx.fill();

    if (label1 && p1 > 0.45) {
      const midX = lerp(x0, kX, 0.62);
      const tanMidY = tangentExtrapolation(points, tanXA, tanXB, midX);
      const labelY = lerp(refY, tanMidY, 0.46);
      drawProtectedPill(ctx, mapper.toPxX(midX), mapper.toPxY(labelY), label1, palette, {
        alpha: alpha * expoOut(clamp((p1 - 0.45) / 0.55)),
        scaleRef,
        fontSize: 20,
        bold: true,
        boundsRect: mapper.rect,
      });
    }
  }

  // Area 2: Tangent Extrapolation Dashed Line + Nonlinear Residual Wedge (between linear line & actual curve!)
  if (progress2 > 0.01) {
    const p2 = expoOut(clamp(progress2));
    const maxX2 = lerp(kX, xLast, p2);
    const tanEndY = clamp(tangentExtrapolation(points, tanXA, tanXB, maxX2), dataset.yMin, dataset.yMax);

    // Dotted linear baseline projection line
    ctx.globalAlpha = alpha * 0.85;
    ctx.strokeStyle = palette.accentBright;
    ctx.lineWidth = 1.4 * scaleRef;
    ctx.setLineDash([5 * scaleRef, 4 * scaleRef]);
    ctx.beginPath();
    ctx.moveTo(mapper.toPxX(kX), mapper.toPxY(evalCurveAtX(points, kX)));
    ctx.lineTo(mapper.toPxX(maxX2), mapper.toPxY(tanEndY));
    ctx.stroke();
    ctx.setLineDash([]);

    // Nonlinear excess wedge polygon
    ctx.fillStyle = palette.accentAreaDeep;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(mapper.toPxX(kX), mapper.toPxY(evalCurveAtX(points, kX)));
    ctx.lineTo(mapper.toPxX(maxX2), mapper.toPxY(tanEndY));
    // Trace back along actual curve from maxX2 to kX
    const segPts = points.filter((pt) => pt.x >= kX && pt.x <= maxX2);
    ctx.lineTo(mapper.toPxX(maxX2), mapper.toPxY(evalCurveAtX(points, maxX2)));
    for (let i = segPts.length - 1; i >= 0; i--) {
      ctx.lineTo(mapper.toPxX(segPts[i].x), mapper.toPxY(segPts[i].y));
    }
    ctx.closePath();
    ctx.fill();

    // Subtle glowing edge on wedge
    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.globalAlpha = alpha * 0.35;
      bloomCtx.fillStyle = palette.accent;
      bloomCtx.beginPath();
      bloomCtx.moveTo(mapper.toPxX(kX), mapper.toPxY(evalCurveAtX(points, kX)));
      bloomCtx.lineTo(mapper.toPxX(maxX2), mapper.toPxY(tanEndY));
      ctx.lineTo(mapper.toPxX(maxX2), mapper.toPxY(evalCurveAtX(points, maxX2)));
      bloomCtx.lineTo(mapper.toPxX(maxX2), mapper.toPxY(evalCurveAtX(points, maxX2)));
      bloomCtx.closePath();
      bloomCtx.fill();
      bloomCtx.restore();
    }

    if (label2 && p2 > 0.5) {
      const lx = lerp(kX, xLast, 0.62);
      const yTan = clamp(tangentExtrapolation(points, tanXA, tanXB, lx), dataset.yMin, dataset.yMax);
      const yAct = evalCurveAtX(points, lx);
      drawProtectedPill(ctx, mapper.toPxX(lx) + 34 * scaleRef, mapper.toPxY((yTan + yAct) * 0.5), label2, palette, {
        alpha: alpha * expoOut(clamp((p2 - 0.5) / 0.5)),
        scaleRef,
        fontSize: 21,
        bold: true,
        accentText: true,
        boundsRect: mapper.rect,
      });
    }
  }

  ctx.restore();
}

// --- 11. Scatter Cloud Pop-in + Point-to-Interval 2D Bounding Envelope (U02-S09 & S10) ---
export function drawScatterEnvelope(ctx, bloomCtx, mapper, dataset, palette, opts = {}) {
  const {
    scatterProgress = 0,
    boxProgress = 0,
    alpha = 1.0,
    boxLabel = "分布区间",
    time = 0,
    scaleRef = 1.0,
  } = opts;
  if ((scatterProgress <= 0.01 && boxProgress <= 0.01) || alpha <= 0.01) return;

  // Subsample ~24–28 crisp knees cleanly distributed across members
  const total = dataset.members.length;
  const stride = Math.max(1, Math.floor(total / 26));
  const knees = [];
  for (let i = 0; i < total; i += stride) {
    knees.push(dataset.members[i].knee);
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const k of knees) {
    if (k.x < minX) minX = k.x;
    if (k.x > maxX) maxX = k.x;
    if (k.y < minY) minY = k.y;
    if (k.y > maxY) maxY = k.y;
  }

  ctx.save();

  // Bounding Box Envelope (drawn around scatter cloud!)
  if (boxProgress > 0.01) {
    const bp = expoOut(clamp(boxProgress));
    const padPx = 14 * scaleRef;
    const bx = mapper.toPxX(minX) - padPx;
    const by = mapper.toPxY(maxY) - padPx;
    const bw = (mapper.toPxX(maxX) - mapper.toPxX(minX)) + padPx * 2;
    const bh = (mapper.toPxY(minY) - mapper.toPxY(maxY)) + padPx * 2;

    // Translucent tinted zone
    ctx.globalAlpha = alpha * bp;
    ctx.fillStyle = palette.accentBand;
    ctx.fillRect(bx, by, bw, bh);

    // Progressive perimeter trace clockwise
    const perim = 2 * (bw + bh);
    const drawLen = perim * bp;
    const tracePerimeter = (targetCtx, lineW, col) => {
      targetCtx.save();
      targetCtx.strokeStyle = col;
      targetCtx.lineWidth = lineW;
      targetCtx.beginPath();
      let rem = drawLen;
      targetCtx.moveTo(bx, by);
      const segs = [
        [bx + bw, by, bw],
        [bx + bw, by + bh, bh],
        [bx, by + bh, bw],
        [bx, by, bh],
      ];
      let cx = bx, cy = by;
      for (const [nx, ny, len] of segs) {
        if (rem <= 0) break;
        const frac = clamp(rem / Math.max(1e-6, len));
        targetCtx.lineTo(lerp(cx, nx, frac), lerp(cy, ny, frac));
        rem -= len;
        cx = nx; cy = ny;
      }
      targetCtx.stroke();
      targetCtx.restore();
    };

    tracePerimeter(ctx, 1.8 * scaleRef, palette.accentBright);
    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.globalAlpha = alpha * 0.6 * bp;
      tracePerimeter(bloomCtx, 4.5 * scaleRef, palette.accent);
      bloomCtx.restore();
    }

    // Subtle projection drop-guides from box corners to X and Y axes
    ctx.globalAlpha = alpha * bp * 0.45;
    ctx.strokeStyle = palette.accentMuted;
    ctx.lineWidth = 1.0 * scaleRef;
    ctx.setLineDash([4 * scaleRef, 4 * scaleRef]);
    ctx.beginPath();
    // Left projections to Y-axis
    ctx.moveTo(bx, by); ctx.lineTo(mapper.rect.x, by);
    ctx.moveTo(bx, by + bh); ctx.lineTo(mapper.rect.x, by + bh);
    // Bottom projections to X-axis
    ctx.moveTo(bx, by + bh); ctx.lineTo(bx, mapper.rect.y + mapper.rect.h);
    ctx.moveTo(bx + bw, by + bh); ctx.lineTo(bx + bw, mapper.rect.y + mapper.rect.h);
    ctx.stroke();
    ctx.setLineDash([]);

    if (boxLabel && bp > 0.45) {
      const lblA = alpha * expoOut(clamp((bp - 0.45) / 0.55));
      const anchorX = bx + bw * 0.5;
      const placeAbove = by - mapper.rect.y > 54 * scaleRef;
      const lblY = placeAbove ? by - 30 * scaleRef : by + bh + 30 * scaleRef;
      // Crisp micro leader tick connecting pill to bounding box edge (ZERO overlap with scatter dots!)
      ctx.globalAlpha = lblA * 0.85;
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.5 * scaleRef;
      ctx.beginPath();
      ctx.moveTo(anchorX, placeAbove ? by : by + bh);
      ctx.lineTo(anchorX, placeAbove ? by - 12 * scaleRef : by + bh + 12 * scaleRef);
      ctx.stroke();

      drawProtectedPill(ctx, anchorX, lblY, boxLabel, palette, {
        alpha: lblA,
        scaleRef,
        fontSize: 22,
        bold: true,
        accentText: true,
        boundsRect: mapper.rect,
      });
    }
  }

  // Diagonal Staggered Elastic Scatter Nodes (U02-S09)
  if (scatterProgress > 0.01) {
    for (let i = 0; i < knees.length; i++) {
      const ku = staggerProgress(scatterProgress, i, knees.length, 0.72);
      if (ku <= 0.01) continue;
      const sc = backOut(ku, 1.9);
      const kx = mapper.toPxX(knees[i].x);
      const ky = mapper.toPxY(knees[i].y);
      const breathe = 0.85 + 0.15 * Math.sin(time * 2.4 + i * 0.55);

      ctx.globalAlpha = alpha * clamp(ku * 1.5);
      // Outer ring
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.7 * scaleRef;
      ctx.beginPath();
      ctx.arc(kx, ky, 6.4 * scaleRef * sc * breathe, 0, Math.PI * 2);
      ctx.stroke();
      // Core dot
      ctx.fillStyle = palette.accentBright;
      ctx.beginPath();
      ctx.arc(kx, ky, 2.7 * scaleRef * sc, 0, Math.PI * 2);
      ctx.fill();

      if (bloomCtx) {
        bloomCtx.save();
        bloomCtx.globalAlpha = alpha * clamp(ku * 1.2) * 0.68 * breathe;
        bloomCtx.fillStyle = palette.accent;
        bloomCtx.beginPath();
        bloomCtx.arc(kx, ky, 7.2 * scaleRef * sc, 0, Math.PI * 2);
        bloomCtx.fill();
        bloomCtx.restore();
      }
    }
  }

  ctx.restore();
  return { xRange: [minX, maxX], yRange: [minY, maxY] };
}

// --- 12. Dark Academic / Documentary Evidence Paper Card with Neon Highlighter Sweep (U02-S06 & S07) ---
export function drawEvidencePaperCard(ctx, bloomCtx, cardRect, paper, palette, opts = {}) {
  const {
    enterProgress = 1.0,
    spotlightDim = 0.0,        // 0..1: dims non-cited paragraphs to focus on evidence
    highlightProgresses = [],  // array of 0..1 for each highlight item
    pillMorphProgresses = [],  // array of 0..1 morphing English/raw quote into crisp Chinese pill!
    time = 0,
    scaleRef = 1.0,
  } = opts;

  if (enterProgress <= 0.005 || !paper) return;
  const { x, y, w, h } = cardRect;
  const alpha = expoOut(clamp(enterProgress * 1.35));

  ctx.save();
  ctx.globalAlpha = alpha;

  // Physical 2.5D card depth shadow plate (solid dark offset plate, zero fuzzy gradient)
  roundRectPath(ctx, x + 8 * scaleRef, y + 10 * scaleRef, w, h, 10 * scaleRef);
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fill();

  // Matte obsidian-slate paper sheet body
  roundRectPath(ctx, x, y, w, h, 10 * scaleRef);
  ctx.fillStyle = palette.paperBg;
  ctx.fill();
  ctx.strokeStyle = palette.paperRim;
  ctx.lineWidth = 1.4 * scaleRef;
  ctx.stroke();

  // Top bevel specular highlight (3D materiality)
  ctx.strokeStyle = palette.paperTopSpec;
  ctx.lineWidth = 1.2 * scaleRef;
  ctx.beginPath();
  ctx.moveTo(x + 16 * scaleRef, y + 0.8);
  ctx.lineTo(x + w - 16 * scaleRef, y + 0.8);
  ctx.stroke();

  // Clip interior typography safely inside paper card margins
  ctx.save();
  roundRectPath(ctx, x + 2, y + 2, w - 4, h - 4, 8 * scaleRef);
  ctx.clip();

  const padX = Math.round(36 * scaleRef);
  const innerW = w - padX * 2;
  const compact = h < 560 * scaleRef;
  let curY = y + Math.round((compact ? 26 : 36) * scaleRef);

  // Venue / Source tag pill with luminous left dot
  if (paper.venue) {
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(x + padX + 4 * scaleRef, curY + 7 * scaleRef, 3.5 * scaleRef, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `700 ${Math.round((compact ? 13 : 15) * scaleRef)}px ${FONT_MONO}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(paper.venue.toUpperCase(), x + padX + 16 * scaleRef, curY);
    curY += Math.round((compact ? 24 : 30) * scaleRef);
  }

  // Paper Headline (bold academic editorial scale)
  const titleSize = Math.round(Math.min(compact ? 24 : 30, Math.max(18, w / 26)) * scaleRef);
  ctx.fillStyle = palette.paperTitle;
  ctx.font = `700 ${titleSize}px ${FONT_SANS}`;
  const titleLines = wrapText(ctx, paper.title || "", innerW);
  for (const line of titleLines) {
    ctx.fillText(line, x + padX, curY);
    curY += Math.round(titleSize * 1.32);
  }

  // Authors metadata
  if (paper.authors) {
    curY += Math.round(6 * scaleRef);
    ctx.fillStyle = palette.paperAuthor;
    ctx.font = `400 ${Math.round((compact ? 14 : 16) * scaleRef)}px ${FONT_SERIF}`;
    ctx.fillText(paper.authors, x + padX, curY);
    curY += Math.round((compact ? 22 : 28) * scaleRef);
  }

  // Crisp academic divider rule + section eyebrow
  curY += Math.round(6 * scaleRef);
  ctx.strokeStyle = palette.paperRim;
  ctx.lineWidth = 1.2 * scaleRef;
  ctx.beginPath();
  ctx.moveTo(x + padX, curY);
  ctx.lineTo(x + w - padX, curY);
  ctx.stroke();
  curY += Math.round((compact ? 14 : 20) * scaleRef);

  ctx.fillStyle = palette.metaText;
  ctx.font = `600 ${Math.round((compact ? 11.5 : 13) * scaleRef)}px ${FONT_MONO}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("EXCERPT · CONTROLLED EMPIRICAL CONDITIONS", x + padX, curY);
  curY += Math.round((compact ? 22 : 28) * scaleRef);

  // Paragraphs with Spotlight Dimming + Vertical Accent Quote Rail + Kinetic Neon Highlighter Brush Sweep!
  const bodySize = Math.round(Math.min(compact ? 18 : 21.5, Math.max(15, w / 36)) * scaleRef);
  const lineH = Math.round(bodySize * 1.70);
  const paragraphs = paper.paragraphs || [];
  const highlights = paper.highlights || []; // [{ paragraphIndex, phrase, pillLabel }]

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const paraText = paragraphs[pIdx];
    const paraHighlights = highlights
      .map((hl, hIdx) => ({ ...hl, hIdx }))
      .filter((hl) => hl.paragraphIndex === pIdx);
    const isTargetPara = paraHighlights.length > 0;

    // Non-target paragraphs dim dramatically when spotlightDim rises
    const dimAlpha = isTargetPara ? 1.0 : lerp(0.76, 0.22, clamp(spotlightDim));
    ctx.font = `400 ${bodySize}px ${FONT_SERIF}`;

    const paraStartY = curY;
    const atomicPhrases = paraHighlights.map((hl) => hl.phrase).filter(Boolean);
    const lines = wrapText(ctx, paraText, innerW, atomicPhrases);
    for (const line of lines) {
      if (curY + lineH > y + h - 42 * scaleRef) break;

      // Draw base text line (dimmed for non-highlighted surrounding text when spotlight active)
      ctx.fillStyle = isTargetPara && spotlightDim > 0.2 ? palette.paperDim : palette.paperBody;
      ctx.globalAlpha = alpha * (isTargetPara ? lerp(0.90, 0.40, clamp(spotlightDim)) : dimAlpha);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(line, x + padX, curY);

      // Check if any highlight phrase lies on this line!
      for (const hl of paraHighlights) {
        const matchIdx = line.indexOf(hl.phrase);
        if (matchIdx === -1) continue;

        const hlP = expoOut(clamp(highlightProgresses[hl.hIdx] ?? 0));
        const morphP = cubicInOut(clamp(pillMorphProgresses[hl.hIdx] ?? 0));
        if (hlP <= 0.01) continue;

        const prefixW = ctx.measureText(line.slice(0, matchIdx)).width;
        const phraseW = ctx.measureText(hl.phrase).width;
        const padH = 7 * scaleRef;
        const padV = 4 * scaleRef;
        const hx = x + padX + prefixW - padH;
        const hy = curY - padV;
        const fullW = phraseW + padH * 2;
        const barW = fullW * hlP;
        const barH = bodySize + padV * 2 + 2 * scaleRef;

        // Neon highlighter sweep bar (chisel-tip angled leading edge!)
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = palette.pillBg;
        const slant = hlP < 0.98 ? 6 * scaleRef : 0;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(hx + barW + slant, hy);
        ctx.lineTo(hx + barW, hy + barH);
        ctx.lineTo(hx, hy + barH);
        ctx.closePath();
        ctx.fill();

        // Write neon highlighter bar to Selective Bloom Buffer!
        if (bloomCtx) {
          bloomCtx.save();
          bloomCtx.globalAlpha = alpha * 0.72;
          bloomCtx.fillStyle = palette.accent;
          bloomCtx.fillRect(hx, hy, barW, barH);
          bloomCtx.restore();
        }

        // Clipped dark obsidian ink text inside highlighted bar (zero contrast failure!)
        ctx.save();
        ctx.beginPath();
        ctx.rect(hx, hy, barW, barH);
        ctx.clip();

        if (hl.pillLabel && morphP > 0.02) {
          // Cross-morph smoothly from original English phrase to crisp Chinese core pill!
          if (morphP < 0.5) {
            ctx.globalAlpha = alpha * (1 - morphP * 2);
            ctx.fillStyle = palette.pillInk;
            ctx.font = `600 ${bodySize}px ${FONT_SERIF}`;
            ctx.fillText(hl.phrase, x + padX + prefixW, curY);
          } else {
            ctx.globalAlpha = alpha * ((morphP - 0.5) * 2);
            ctx.fillStyle = palette.pillInk;
            ctx.font = `700 ${Math.round(bodySize * 0.94)}px ${FONT_SANS}`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(hl.pillLabel, hx + fullW * 0.5, hy + barH * 0.52);
          }
        } else {
          ctx.fillStyle = palette.pillInk;
          ctx.font = `600 ${bodySize}px ${FONT_SERIF}`;
          ctx.fillText(hl.phrase, x + padX + prefixW, curY);
        }
        ctx.restore();
        ctx.restore();
      }

      curY += lineH;
    }

    // Glowing left quote accent rail on the active evidence paragraph!
    if (isTargetPara && spotlightDim > 0.05 && curY > paraStartY) {
      ctx.save();
      ctx.globalAlpha = alpha * spotlightDim * 0.92;
      ctx.fillStyle = palette.accent;
      ctx.fillRect(x + padX - 14 * scaleRef, paraStartY - 2 * scaleRef, 3.2 * scaleRef, curY - paraStartY - 6 * scaleRef);
      ctx.restore();
      if (bloomCtx) {
        bloomCtx.save();
        bloomCtx.globalAlpha = alpha * spotlightDim * 0.55;
        bloomCtx.fillStyle = palette.accent;
        bloomCtx.fillRect(x + padX - 15 * scaleRef, paraStartY - 2 * scaleRef, 5 * scaleRef, curY - paraStartY - 6 * scaleRef);
        bloomCtx.restore();
      }
    }

    curY += Math.round((compact ? 14 : 20) * scaleRef);
  }

  // Bottom academic document footer rule & subtle live scan bar
  const footerY = y + h - 30 * scaleRef;
  ctx.globalAlpha = alpha * 0.45;
  ctx.strokeStyle = palette.paperRim;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + padX, footerY);
  ctx.lineTo(x + w - padX, footerY);
  ctx.stroke();

  const scanX = x + padX + ((time * 52) % Math.max(40, innerW - 48 * scaleRef));
  ctx.globalAlpha = alpha * 0.45;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(scanX, footerY - 1 * scaleRef, 48 * scaleRef, 2.2 * scaleRef);

  ctx.restore(); // unclip
  ctx.restore();
}

// --- 13. Optional Mechanism Context Sidebar (U02-S06 spatial bridge strip) ---
export function drawMechanismSidebar(ctx, rect, items, palette, alpha = 1.0, scaleRef = 1.0) {
  if (alpha <= 0.01 || !items || items.length === 0) return;
  const { x, y, w, h } = rect;
  ctx.save();
  ctx.globalAlpha = alpha;
  const itemH = Math.min(44 * scaleRef, (h - 24 * scaleRef) / items.length);
  const gap = 8 * scaleRef;
  const totalH = items.length * itemH + (items.length - 1) * gap;
  let cy = y + (h - totalH) * 0.5;

  for (const label of items) {
    roundRectPath(ctx, x, cy, w, itemH, 5 * scaleRef);
    ctx.fillStyle = palette.panelBg;
    ctx.fill();
    ctx.strokeStyle = palette.frameBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = palette.metaText;
    ctx.font = `500 ${Math.round(12.5 * scaleRef)}px ${FONT_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + w * 0.5, cy + itemH * 0.5);
    cy += itemH + gap;
  }
  ctx.restore();
}

// --- 14. Protected Dark-Backed Callout Pill (Anti-clipping & Zero Overlap Contrast Guarantee) ---
export function drawProtectedPill(ctx, cx, cy, text, palette, opts = {}) {
  const {
    alpha = 1.0,
    scaleRef = 1.0,
    fontSize = 14,
    bold = false,
    accentText = false,
    boundsRect = null,
  } = opts;
  if (alpha <= 0.01 || !text) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  const fs = Math.round(fontSize * scaleRef);
  ctx.font = `${bold ? 700 : 500} ${fs}px ${FONT_SANS}`;
  const tw = ctx.measureText(text).width;
  const padX = 16 * scaleRef;
  const padY = 8 * scaleRef;
  const bw = tw + padX * 2;
  const bh = fs + padY * 2;

  let bx = cx - bw * 0.5;
  let by = cy - bh * 0.5;
  if (boundsRect) {
    bx = clamp(bx, boundsRect.x + 10 * scaleRef, boundsRect.x + boundsRect.w - bw - 10 * scaleRef);
    by = clamp(by, boundsRect.y + 10 * scaleRef, boundsRect.y + boundsRect.h - bh - 10 * scaleRef);
  }

  roundRectPath(ctx, bx, by, bw, bh, 6 * scaleRef);
  ctx.fillStyle = palette.badgeBg;
  ctx.fill();
  ctx.strokeStyle = accentText ? palette.accent : palette.frameBorder;
  ctx.lineWidth = Math.max(1.2, 1.5 * scaleRef);
  ctx.stroke();

  ctx.fillStyle = accentText ? palette.accentBright : palette.titleText;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, bx + bw * 0.5, by + bh * 0.53);
  ctx.restore();
}

// --- Helper: Glowing Dot with Bloom ---
export function drawGlowDot(ctx, bloomCtx, x, y, r, coreColor, bloomColor, alpha = 1.0) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = coreColor;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (bloomCtx) {
    bloomCtx.save();
    bloomCtx.globalAlpha = alpha * 0.9;
    bloomCtx.fillStyle = bloomColor;
    bloomCtx.beginPath();
    bloomCtx.arc(x, y, r * 2.4, 0, Math.PI * 2);
    bloomCtx.fill();
    bloomCtx.restore();
  }
}

// --- Helper: Partial Polyline Stroke by Normalized Progress [0..1] ---
function strokePartialPolyline(ctx, points, mapper, u) {
  if (!points || points.length < 2 || u <= 0) return null;
  const maxIdx = u * (points.length - 1);
  const whole = Math.floor(maxIdx);
  const frac = maxIdx - whole;

  ctx.beginPath();
  let lastPx = mapper.toPxX(points[0].x);
  let lastPy = mapper.toPxY(points[0].y);
  ctx.moveTo(lastPx, lastPy);

  const limit = Math.min(whole, points.length - 1);
  for (let i = 1; i <= limit; i++) {
    lastPx = mapper.toPxX(points[i].x);
    lastPy = mapper.toPxY(points[i].y);
    ctx.lineTo(lastPx, lastPy);
  }
  if (whole < points.length - 1 && frac > 1e-4) {
    const a = points[whole];
    const b = points[whole + 1];
    lastPx = mapper.toPxX(lerp(a.x, b.x, frac));
    lastPy = mapper.toPxY(lerp(a.y, b.y, frac));
    ctx.lineTo(lastPx, lastPy);
  }
  ctx.stroke();
  return { px: lastPx, py: lastPy };
}

function samplePolylineAtU(points, u) {
  const idx = clamp(u) * (points.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(points.length - 1, lo + 1);
  const f = idx - lo;
  return {
    x: lerp(points[lo].x, points[hi].x, f),
    y: lerp(points[lo].y, points[hi].y, f),
  };
}

function formatTick(v) {
  if (Math.abs(v) >= 1000 && Number.isInteger(v)) return String(v);
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(1);
}

// Smart mixed English + CJK word wrapper that keeps highlight phrases atomic (never split across lines!)
function wrapText(ctx, text, maxWidth, atomicPhrases = []) {
  if (!text) return [];
  // Protect each atomic phrase with a unique placeholder token during tokenization
  let work = text;
  const map = [];
  for (let i = 0; i < atomicPhrases.length; i++) {
    const ph = atomicPhrases[i];
    if (!ph || !work.includes(ph)) continue;
    const key = `@@PH${i}@@`;
    work = work.replace(ph, key);
    map.push([key, ph]);
  }
  const rawTokens = work.match(/@@PH\d+@@|[A-Za-z0-9.,;:'"()\-—/]+|\s+|[^\sA-Za-z0-9]/g) || [work];
  const tokens = rawTokens.map((t) => {
    for (const [k, ph] of map) {
      if (t === k) return ph;
    }
    return t;
  });
  const lines = [];
  let line = "";
  for (const tok of tokens) {
    const test = line + tok;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line.trimEnd());
      line = tok.trimStart();
    } else {
      line = test;
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}
