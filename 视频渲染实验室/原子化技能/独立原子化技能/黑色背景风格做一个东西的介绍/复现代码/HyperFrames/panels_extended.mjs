import { clamp, lerp, invLerp, applyEase, staggerProgress } from "./motion.mjs";
import { hexToRgba } from "./palette.mjs";
import { drawPanelChrome, drawMechanicalDigits } from "./panels_core.mjs";

const FONT_SANS = "'Microsoft YaHei', 'PingFang SC', 'Segoe UI', sans-serif";
const FONT_MONO = "'Cascadia Mono', 'Consolas', 'JetBrains Mono', monospace";

// =========================================================================
// MODULE 6: PRECISION ENGINEERING DATA TABLE (NEW GENERALIZED!)
// Supports: staggered hairline rows, inline micro-sparkbars, active scanning laser
// highlight, spotlight winning/anomalous row, tabular alignment, delta pills
// =========================================================================
export function drawPrecisionTable(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const reveal = applyEase("expoOut", invLerp(start, start + 0.6, time));
  if (reveal <= 0.01) return;

  drawPanelChrome(ctx, w, h, pal, reveal, { accentCorners: true });

  const padX = 52;
  const headerY = 74;
  ctx.save();
  ctx.globalAlpha = reveal;
  ctx.fillStyle = pal.textPrimaryHex;
  ctx.font = `700 34px ${FONT_SANS}`;
  ctx.fillText(cfg.title || "核心规格参数对比矩阵", padX, headerY);

  if (cfg.subtitle) {
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `500 18px ${FONT_MONO}`;
    const sw = ctx.measureText(cfg.subtitle).width;
    ctx.fillText(cfg.subtitle.toUpperCase(), w - padX - sw, headerY - 2);
  }

  const columns = cfg.columns || [
    { label: "规格项", width: 0.28, align: "left" },
    { label: "基准代", width: 0.20, align: "right" },
    { label: "新架构", width: 0.22, align: "right" },
    { label: "提升幅度", width: 0.30, align: "right", bar: true },
  ];
  const rows = cfg.rows || [];
  const tableW = w - padX * 2;
  const colXs = [];
  let accX = padX;
  for (const col of columns) {
    colXs.push({ x: accX, w: tableW * col.width, col });
    accX += tableW * col.width;
  }

  const topY = 122;
  const rowH = Math.min(116, Math.floor((h - topY - 48) / Math.max(1, rows.length + 0.85)));

  // Column headers
  ctx.fillStyle = hexToRgba(pal.borderHex, 0.55);
  ctx.fillRect(padX, topY, tableW, rowH * 0.72);
  ctx.strokeStyle = pal.borderBrightHex;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(padX, topY + rowH * 0.72);
  ctx.lineTo(padX + tableW, topY + rowH * 0.72);
  ctx.stroke();

  ctx.font = `700 24px ${FONT_SANS}`;
  ctx.fillStyle = pal.textPrimaryHex;
  for (const cx of colXs) {
    const lbl = cx.col.label;
    const tw = ctx.measureText(lbl).width;
    const tx = cx.col.align === "right" ? cx.x + cx.w - tw - 16 : cx.x + 16;
    ctx.fillText(lbl, tx, topY + rowH * 0.46);
  }

  // Optional animated scan-beam sweeping across rows before locking on highlightRow
  const scanStart = cfg.scanStart ?? (start + 1.0);
  const scanDur = cfg.scanDuration ?? 1.4;
  const hlRow = cfg.highlightRow ?? -1;
  const scanT = invLerp(scanStart, scanStart + scanDur, time);
  const scanRowFloat = scanT > 0 && scanT < 1 ? scanT * Math.max(1, rows.length - 1) : -10;
  const lockP = hlRow >= 0 ? applyEase("expoOut", invLerp(scanStart + scanDur * 0.65, scanStart + scanDur + 0.3, time)) : 0;

  let ry = topY + rowH * 0.78;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rp = staggerProgress(time, start + 0.25, 0.45, i, 0.08, "expoOut");
    if (rp <= 0.01) { ry += rowH; continue; }

    const isLocked = i === hlRow && lockP > 0.02;
    const scanGlow = Math.max(0, 1 - Math.abs(scanRowFloat - i) * 1.45);
    const isWarnRow = Boolean(row.warn);
    const rowAccent = isWarnRow ? pal.warnHex : pal.accentHex;

    ctx.save();
    ctx.globalAlpha = reveal * rp;

    // Row background (crisp zebra or unmistakable spotlight glow)
    if (isLocked) {
      ctx.fillStyle = hexToRgba(rowAccent, 0.22 * lockP);
      ctx.fillRect(padX, ry + 3, tableW, rowH - 6);
      ctx.strokeStyle = hexToRgba(rowAccent, 0.92 * lockP);
      ctx.lineWidth = 2.2;
      ctx.strokeRect(padX, ry + 3, tableW, rowH - 6);
      ctx.fillStyle = rowAccent;
      ctx.fillRect(padX, ry + 3, 8, rowH - 6);
    } else if (scanGlow > 0.05) {
      ctx.fillStyle = hexToRgba(pal.accentHex, 0.16 * scanGlow);
      ctx.fillRect(padX, ry + 3, tableW, rowH - 6);
    } else if (i % 2 === 1) {
      ctx.fillStyle = hexToRgba(pal.borderHex, 0.22);
      ctx.fillRect(padX, ry + 3, tableW, rowH - 6);
    }

    // Animated bottom hairline rule
    ctx.strokeStyle = isLocked ? hexToRgba(rowAccent, 0.85 * lockP) : hexToRgba(pal.borderBrightHex, 0.55);
    ctx.lineWidth = isLocked ? 2.2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(padX, ry + rowH);
    ctx.lineTo(padX + tableW * rp, ry + rowH);
    ctx.stroke();

    // Cell values & bold segmented LED inline micro-sparkbars
    const cells = row.cells || [];
    for (let c = 0; c < colXs.length; c++) {
      const cx = colXs[c];
      const val = cells[c] ?? "";
      const isNum = typeof val === "number" || /^[\+\-]?[\d.,]+/.test(String(val));
      const barRatio = cx.col.bar ? clamp(row.barRatio ?? 0.65) : 0;

      if (cx.col.bar && barRatio > 0) {
        const bwMax = cx.w * 0.46;
        const bx = cx.x + 14;
        const by = ry + rowH * 0.5 - 10;
        const bh = 20;
        const fillP = applyEase("expoOut", invLerp(start + 0.35 + i * 0.09, start + 1.05 + i * 0.09, time));
        const segs = 14;
        const sg = 3;
        const sw = (bwMax - sg * (segs - 1)) / segs;
        const lit = Math.round(segs * barRatio * fillP);
        for (let k = 0; k < segs; k++) {
          ctx.fillStyle = k < lit
            ? (isLocked || row.accent ? rowAccent : pal.accentSoftHex)
            : hexToRgba(pal.borderBrightHex, 0.32);
          ctx.fillRect(bx + k * (sw + sg), by, sw, bh);
        }
      }

      ctx.font = isNum
        ? `${isLocked ? 700 : 600} 28px ${FONT_MONO}`
        : `${c === 0 || isLocked ? 700 : 600} 26px ${FONT_SANS}`;
      ctx.fillStyle = (isLocked && c >= colXs.length - 2)
        ? rowAccent
        : (c === 0 ? pal.textPrimaryHex : (c === colXs.length - 1 ? pal.accentSoftHex : pal.textPrimaryHex));
      if (isLocked && c === 0) ctx.fillStyle = pal.textPrimaryHex;

      const txt = String(val);
      const tw = ctx.measureText(txt).width;
      const tx = cx.col.align === "right" ? cx.x + cx.w - tw - 16 : cx.x + 16;
      ctx.fillText(txt, tx, ry + rowH * 0.58);
    }
    ctx.restore();
    ry += rowH;
  }
  ctx.restore();
}

// =========================================================================
// MODULE 7: MULTI-AXIS CAPABILITY RADAR MATRIX (NEW GENERALIZED!)
// Supports: concentric polygonal dark web, dual-series overshoot expansion,
// glowing vertex pins, live callout labels
// =========================================================================
export function drawRadarMatrix(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const reveal = applyEase("expoOut", invLerp(start, start + 0.55, time));
  if (reveal <= 0.01) return;

  drawPanelChrome(ctx, w, h, pal, reveal, { accentCorners: true });

  const pad = 48;
  ctx.save();
  ctx.globalAlpha = reveal;
  ctx.fillStyle = pal.textPrimaryHex;
  ctx.font = `700 32px ${FONT_SANS}`;
  ctx.fillText(cfg.title || "多维能力指标雷达", pad, 68);
  if (cfg.subtitle) {
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `500 17px ${FONT_MONO}`;
    ctx.fillText(cfg.subtitle.toUpperCase(), pad, 96);
  }

  const axes = cfg.axes || ["算力", "能效", "带宽", "延迟", "散热", "成本"];
  const n = axes.length;
  const cx = w * 0.5;
  const cy = h * 0.56;
  const radius = Math.min(w, h) * 0.34;

  // Concentric spider rings
  const webP = applyEase("expoOut", invLerp(start + 0.1, start + 0.75, time));
  for (let ring = 1; ring <= 4; ring++) {
    const r = (radius * ring / 4) * webP;
    ctx.strokeStyle = ring === 4 ? pal.borderBrightHex : hexToRgba(pal.borderBrightHex, 0.48);
    ctx.lineWidth = ring === 4 ? 2.2 : 1.3;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }

  // Radial spokes + bold axis titles
  ctx.font = `700 26px ${FONT_SANS}`;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    const ex = cx + Math.cos(a) * radius * webP;
    const ey = cy + Math.sin(a) * radius * webP;
    ctx.strokeStyle = hexToRgba(pal.borderBrightHex, 0.55);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    const lx = cx + Math.cos(a) * (radius + 44);
    const ly = cy + Math.sin(a) * (radius + 36);
    const lbl = axes[i];
    const lw = ctx.measureText(lbl).width;
    ctx.fillStyle = pal.textPrimaryHex;
    ctx.fillText(lbl, lx - lw / 2, ly + 8);
  }

  // Draw series polygons (e.g. Baseline ghost + Target glowing accent)
  const seriesList = cfg.series || [
    { name: "基准方案", values: [0.62, 0.55, 0.68, 0.58, 0.60, 0.64], color: pal.ghostLineHex, delay: 0.45 },
    { name: "目标架构", values: [0.94, 0.89, 0.92, 0.86, 0.82, 0.90], color: pal.accentHex, delay: 0.95, primary: true },
  ];

  // Top-right compact legend
  let legX = w - pad;
  ctx.font = `600 18px ${FONT_SANS}`;
  for (let s = seriesList.length - 1; s >= 0; s--) {
    const ser = seriesList[s];
    const col = ser.warn ? pal.warnHex : (ser.primary ? pal.accentHex : (ser.color || pal.secondaryAccentHex));
    const lw = ctx.measureText(ser.name).width;
    legX -= lw;
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.fillText(ser.name, legX, 66);
    legX -= 22;
    ctx.fillStyle = col;
    ctx.fillRect(legX, 54, 14, 14);
    legX -= 24;
  }

  for (const ser of seriesList) {
    const col = ser.warn ? pal.warnHex : (ser.primary ? pal.accentHex : (ser.color || pal.secondaryAccentHex));
    const sp = applyEase("backOut", invLerp(start + (ser.delay ?? 0.5), start + (ser.delay ?? 0.5) + 0.85, time));
    if (sp <= 0.01) continue;

    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      const v = clamp(ser.values[i] ?? 0.5) * sp;
      pts.push([cx + Math.cos(a) * radius * v, cy + Math.sin(a) * radius * v, ser.values[i] ?? 0.5]);
    }

    ctx.fillStyle = hexToRgba(col, ser.primary ? 0.19 : 0.10);
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = col;
    ctx.lineWidth = ser.primary ? 3 : 2;
    if (!ser.primary) ctx.setLineDash([7, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Vertex glowing pins + numeric scores on primary series
    if (ser.primary) {
      ctx.font = `700 17px ${FONT_MONO}`;
      for (let i = 0; i < pts.length; i++) {
        const [px, py, rawV] = pts[i];
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(px, py, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(col, 0.45);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, 10 + 1.5 * Math.sin(time * 4 + i), 0, Math.PI * 2);
        ctx.stroke();
        const sc = `${Math.round(rawV * 100)}`;
        ctx.fillStyle = pal.textPrimaryHex;
        ctx.fillText(sc, px + 10, py - 8);
      }
    }
  }
  ctx.restore();
}

// =========================================================================
// MODULE 8: PRECISION SEGMENTED BAR / WATERFALL CHART (NEW GENERALIZED!)
// Honest left-to-right & bottom-to-top scale + segmented LED bars + delta bracket
// =========================================================================
export function drawBarWaterfall(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const reveal = applyEase("expoOut", invLerp(start, start + 0.55, time));
  if (reveal <= 0.01) return;

  drawPanelChrome(ctx, w, h, pal, reveal, { accentCorners: true });

  const ml = 92, mr = 54, mt = 104, mb = 96;
  const pw = w - ml - mr;
  const ph = h - mt - mb;
  const items = cfg.items || [];
  const maxVal = cfg.maxValue ?? Math.max(1, ...items.map(d => d.value)) * 1.15;

  ctx.save();
  ctx.globalAlpha = reveal;
  ctx.fillStyle = pal.textPrimaryHex;
  ctx.font = `700 34px ${FONT_SANS}`;
  ctx.fillText(cfg.title || "定量性能对比柱图", ml, 66);
  if (cfg.unit) {
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `500 18px ${FONT_MONO}`;
    const uw = ctx.measureText(`UNIT: ${cfg.unit}`).width;
    ctx.fillText(`UNIT: ${cfg.unit}`, w - mr - uw, 64);
  }

  // Horizontal reference grid lines
  const steps = 4;
  ctx.font = `500 17px ${FONT_MONO}`;
  for (let s = 0; s <= steps; s++) {
    const val = (maxVal * s) / steps;
    const py = mt + ph - (s / steps) * ph;
    ctx.strokeStyle = s === 0 ? pal.borderBrightHex : hexToRgba(pal.gridMajorHex, 0.72);
    ctx.lineWidth = s === 0 ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(ml, py);
    ctx.lineTo(ml + pw, py);
    ctx.stroke();
    const lbl = String(Math.round(val));
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.fillText(lbl, ml - 14 - ctx.measureText(lbl).width, py + 6);
  }

  const slotW = pw / Math.max(1, items.length);
  const barW = Math.min(92, slotW * 0.56);
  const barTops = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const p = staggerProgress(time, start + 0.28, 0.85, i, 0.14, "expoOut");
    const cx = ml + slotW * (i + 0.5);
    const bx = cx - barW / 2;
    const fullH = (clamp(it.value / maxVal) * ph);
    const curH = fullH * p;
    const by = mt + ph - curH;
    const col = it.warn ? pal.warnHex : (it.highlight ? pal.accentHex : pal.textSecondaryHex);

    barTops.push({ cx, by: mt + ph - fullH, value: it.value, col });

    // Segmented LED slice texture inside each bar (Signature precision DNA!)
    const sliceH = 7;
    const sliceGap = 3.5;
    const numSlices = Math.max(1, Math.floor(curH / (sliceH + sliceGap)));
    for (let k = 0; k < numSlices; k++) {
      const sy = mt + ph - (k + 1) * (sliceH + sliceGap) + sliceGap;
      ctx.fillStyle = it.highlight || it.warn ? col : hexToRgba(col, 0.65);
      ctx.fillRect(bx, sy, barW, sliceH);
    }

    // Crisp cap bar at top
    if (curH > 4) {
      ctx.fillStyle = it.highlight || it.warn ? pal.textPrimaryHex : col;
      ctx.fillRect(bx, by, barW, 3);
    }

    // Live odometer readout floating above bar
    const dispVal = it.value * p;
    ctx.font = `700 24px ${FONT_MONO}`;
    ctx.fillStyle = it.highlight || it.warn ? col : pal.textPrimaryHex;
    const vs = `${dispVal.toFixed(cfg.decimals ?? 1)}${it.suffix || ""}`;
    ctx.fillText(vs, cx - ctx.measureText(vs).width / 2, by - 14);

    // X-axis label
    ctx.font = `600 20px ${FONT_SANS}`;
    ctx.fillStyle = it.highlight ? pal.textPrimaryHex : pal.textSecondaryHex;
    ctx.fillText(it.label, cx - ctx.measureText(it.label).width / 2, mt + ph + 34);
    if (it.sublabel) {
      ctx.font = `500 15px ${FONT_MONO}`;
      ctx.fillStyle = pal.textMutedHex;
      ctx.fillText(it.sublabel, cx - ctx.measureText(it.sublabel).width / 2, mt + ph + 58);
    }
  }

  // Optional comparison delta bracket between two bars (e.g. bar 0 vs bar 3: "+148%")
  if (cfg.deltaBracket && barTops.length >= 2) {
    const db = cfg.deltaBracket;
    const dp = applyEase("expoOut", invLerp(db.start ?? (start + 1.4), (db.start ?? (start + 1.4)) + 0.65, time));
    const a = barTops[db.from ?? 0];
    const b = barTops[db.to ?? (barTops.length - 1)];
    if (a && b && dp > 0.02) {
      const topY = Math.min(a.by, b.by) - 44;
      ctx.strokeStyle = pal.accentHex;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.cx, a.by - 28);
      ctx.lineTo(a.cx, topY);
      ctx.lineTo(lerp(a.cx, b.cx, dp), topY);
      if (dp > 0.85) {
        ctx.moveTo(b.cx, topY);
        ctx.lineTo(b.cx, b.by - 28);
      }
      ctx.stroke();

      if (db.label && dp > 0.4) {
        ctx.font = `700 22px ${FONT_MONO}`;
        const lw = ctx.measureText(db.label).width;
        const mx = (a.cx + b.cx) / 2;
        ctx.fillStyle = pal.surfaceHex;
        ctx.fillRect(mx - lw / 2 - 10, topY - 16, lw + 20, 30);
        ctx.strokeStyle = pal.accentHex;
        ctx.strokeRect(mx - lw / 2 - 10, topY - 16, lw + 20, 30);
        ctx.fillStyle = pal.accentHex;
        ctx.fillText(db.label, mx - lw / 2, topY + 6);
      }
    }
  }
  ctx.restore();
}

// =========================================================================
// MODULE 9: MULTI-CONCENTRIC RING TELEMETRY DIAL (NEW GENERALIZED!)
// =========================================================================
export function drawRingTelemetry(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const reveal = applyEase("expoOut", invLerp(start, start + 0.55, time));
  if (reveal <= 0.01) return;

  drawPanelChrome(ctx, w, h, pal, reveal, { accentCorners: true });

  const pad = 48;
  ctx.save();
  ctx.globalAlpha = reveal;
  ctx.fillStyle = pal.textPrimaryHex;
  ctx.font = `700 32px ${FONT_SANS}`;
  ctx.fillText(cfg.title || "环形效能分布仪", pad, 68);
  if (cfg.subtitle) {
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `500 17px ${FONT_MONO}`;
    ctx.fillText(cfg.subtitle.toUpperCase(), pad, 96);
  }

  const rings = cfg.rings || [
    { label: "计算效率", value: 92, color: pal.accentHex },
    { label: "缓存命中", value: 78, color: pal.secondaryAccentHex },
    { label: "热余量", value: 64, color: pal.warnHex },
  ];

  const cx = w * 0.38;
  const cy = h * 0.56;
  const outerR = Math.min(w, h) * 0.32;

  // Graduated outer mechanical bezel ticks (60 precision ticks)
  for (let i = 0; i < 60; i++) {
    const a = -Math.PI / 2 + (i / 60) * Math.PI * 2;
    const isMajor = i % 5 === 0;
    const r0 = outerR + 12;
    const r1 = outerR + (isMajor ? 24 : 18);
    ctx.strokeStyle = isMajor ? pal.borderBrightHex : hexToRgba(pal.borderHex, 0.65);
    ctx.lineWidth = isMajor ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Concentric progress rings with glowing comet heads
  const ringGap = 28;
  const ringThick = 15;
  for (let i = 0; i < rings.length; i++) {
    const rg = rings[i];
    const r = outerR - i * ringGap;
    const p = staggerProgress(time, start + 0.25, 1.15, i, 0.18, "expoOut");
    const col = rg.warn ? pal.warnHex : (i === 0 ? pal.accentHex : (i === 1 ? pal.secondaryAccentHex : pal.warnHex));

    // Track
    ctx.strokeStyle = hexToRgba(pal.borderHex, 0.45);
    ctx.lineWidth = ringThick;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Active arc
    const sweep = clamp(rg.value / 100) * Math.PI * 2 * p;
    const a0 = -Math.PI / 2;
    const a1 = a0 + sweep;
    ctx.strokeStyle = col;
    ctx.lineWidth = ringThick;
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.stroke();

    // Bright comet tip dot
    if (sweep > 0.05) {
      ctx.fillStyle = pal.textPrimaryHex;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Center mechanical readout
  const heroVal = (rings[0]?.value ?? 90) * applyEase("expoOut", invLerp(start + 0.25, start + 1.4, time));
  const txtW = drawMechanicalDigits(ctx, heroVal, cx - 64, cy - 4, 52, pal.accentHex, 1, "", "%");
  ctx.fillStyle = pal.textSecondaryHex;
  ctx.font = `600 18px ${FONT_SANS}`;
  const cLbl = cfg.centerLabel || rings[0]?.label || "综合效率";
  ctx.fillText(cLbl, cx - ctx.measureText(cLbl).width / 2, cy + 36);

  // Right structured spec breakdown list
  const lx = w * 0.67;
  let ly = h * 0.34;
  for (let i = 0; i < rings.length; i++) {
    const rg = rings[i];
    const p = staggerProgress(time, start + 0.35, 0.85, i, 0.16, "expoOut");
    const col = rg.warn ? pal.warnHex : (i === 0 ? pal.accentHex : (i === 1 ? pal.secondaryAccentHex : pal.warnHex));
    ctx.globalAlpha = reveal * p;
    ctx.fillStyle = col;
    ctx.fillRect(lx, ly - 16, 6, 46);
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `600 20px ${FONT_SANS}`;
    ctx.fillText(rg.label, lx + 18, ly + 2);
    ctx.fillStyle = pal.textPrimaryHex;
    ctx.font = `700 32px ${FONT_MONO}`;
    ctx.fillText(`${(rg.value * p).toFixed(1)}%`, lx + 18, ly + 34);
    ly += 96;
  }
  ctx.restore();
}

// =========================================================================
// MODULE 10: ASYMMETRIC SWISS BENTO KPI MATRIX (NEW GENERALIZED!)
// Mixes rolling KPIs, live mini-sparklines, mini LED bars & status dots
// =========================================================================
export function drawSpecMatrixGrid(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const reveal = applyEase("expoOut", invLerp(start, start + 0.55, time));
  if (reveal <= 0.01) return;

  drawPanelChrome(ctx, w, h, pal, reveal, { accentCorners: true });

  const pad = 44;
  ctx.save();
  ctx.globalAlpha = reveal;
  ctx.fillStyle = pal.textPrimaryHex;
  ctx.font = `700 32px ${FONT_SANS}`;
  ctx.fillText(cfg.title || "核心工程参数矩阵", pad, 66);
  if (cfg.subtitle) {
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `500 17px ${FONT_MONO}`;
    const sw = ctx.measureText(cfg.subtitle).width;
    ctx.fillText(cfg.subtitle.toUpperCase(), w - pad - sw, 64);
  }

  const cards = cfg.cards || [];
  const cols = cfg.cols || 2;
  const rows = Math.ceil(cards.length / cols);
  const gap = 18;
  const gridX = pad, gridY = 96;
  const gridW = w - pad * 2, gridH = h - gridY - 40;
  const cellW = (gridW - gap * (cols - 1)) / cols;
  const cellH = (gridH - gap * (rows - 1)) / Math.max(1, rows);

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const r = Math.floor(i / cols);
    const colIdx = i % cols;
    const x = gridX + colIdx * (cellW + gap);
    const y = gridY + r * (cellH + gap);
    const p = staggerProgress(time, start + 0.2, 0.55, i, 0.11, "expoOut");
    if (p <= 0.01) continue;

    const col = c.warn ? pal.warnHex : (c.accent ? pal.accentHex : pal.textPrimaryHex);
    ctx.save();
    ctx.globalAlpha = reveal * p;

    // Cell surface + hairline border
    ctx.fillStyle = hexToRgba(pal.surfaceElevatedHex, 0.86);
    ctx.fillRect(x, y, cellW, cellH);
    ctx.strokeStyle = c.accent || c.warn ? hexToRgba(col, 0.65) : pal.borderHex;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(x, y, cellW, cellH);

    // Status LED dot top-right
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x + cellW - 22, y + 24, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Label
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `600 20px ${FONT_SANS}`;
    ctx.fillText(c.label || "", x + 22, y + 34);

    // Animated KPI number
    const numVal = (c.value ?? 0) * p;
    ctx.fillStyle = col;
    ctx.font = `700 46px ${FONT_MONO}`;
    const vText = `${c.prefix || ""}${numVal.toFixed(c.decimals ?? 1)}${c.unit || ""}`;
    ctx.fillText(vText, x + 22, y + 92);

    // Optional mini-sparkline or mini-segmented strip at bottom of cell
    const botY = y + cellH - 36;
    if (Array.isArray(c.spark) && c.spark.length >= 2) {
      const spW = cellW - 44;
      const spH = 26;
      const mn = Math.min(...c.spark), mx = Math.max(...c.spark);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      const count = Math.max(2, Math.round(c.spark.length * p));
      for (let k = 0; k < count; k++) {
        const sx = x + 22 + (k / (c.spark.length - 1)) * spW;
        const sy = botY + spH - ((c.spark[k] - mn) / Math.max(1e-4, mx - mn)) * spH;
        if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    } else if (c.ratio !== undefined) {
      const segs = 20;
      const bw = cellW - 44;
      const sg = 3;
      const sw = (bw - sg * (segs - 1)) / segs;
      const lit = Math.round(clamp(c.ratio) * segs * p);
      for (let k = 0; k < segs; k++) {
        ctx.fillStyle = k < lit ? col : hexToRgba(pal.borderHex, 0.45);
        ctx.fillRect(x + 22 + k * (sw + sg), botY + 10, sw, 12);
      }
    } else if (c.note) {
      ctx.fillStyle = pal.textMutedHex;
      ctx.font = `500 17px ${FONT_SANS}`;
      ctx.fillText(c.note, x + 22, botY + 20);
    }
    ctx.restore();
  }
  ctx.restore();
}
