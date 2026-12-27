import { clamp, lerp, invLerp, applyEase, evalOdometerValue, staggerProgress } from "./motion.mjs";
import { hexToRgba } from "./palette.mjs";

const FONT_SANS = "'Microsoft YaHei', 'PingFang SC', 'Segoe UI', sans-serif";
const FONT_MONO = "'Cascadia Mono', 'Consolas', 'JetBrains Mono', monospace";

export function drawPanelChrome(ctx, w, h, pal, reveal = 1, opts = {}) {
  const r = clamp(reveal);
  if (r <= 0.005) return;

  const pad = opts.pad ?? 22;
  const x = pad, y = pad, bw = w - pad * 2, bh = h - pad * 2;
  const noBg = opts.transparentSurface === true;

  if (!noBg) {
    ctx.fillStyle = hexToRgba(pal.surfaceElevatedHex, 0.96 * r);
    ctx.fillRect(x, y, bw, bh);
    // Crisp top architectural accent header hairline
    ctx.fillStyle = hexToRgba(pal.accentHex, 0.65 * r);
    ctx.fillRect(x, y, bw * Math.min(1, r * 1.4) * 0.24, 3.5);
  }

  // Subtle internal micro-dot engineering texture (zero gradients!)
  if (opts.microGrid !== false) {
    ctx.fillStyle = hexToRgba(pal.borderBrightHex, 0.36 * r);
    const step = 36;
    for (let gx = x + step; gx < x + bw - 8; gx += step) {
      for (let gy = y + step; gy < y + bh - 8; gy += step) {
        ctx.fillRect(gx, gy, 1.8, 1.8);
      }
    }
  }

  // Animated hairline perimeter draw (Overlapping Action: top+left -> bottom+right)
  const borderP = applyEase("expoOut", invLerp(0.0, 0.55, r));
  ctx.strokeStyle = hexToRgba(opts.borderColor || pal.borderBrightHex, 0.92 * r);
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(x, y + bh * borderP);
  ctx.lineTo(x, y);
  ctx.lineTo(x + bw * borderP, y);
  if (borderP > 0.3) {
    const p2 = invLerp(0.3, 1.0, borderP);
    ctx.moveTo(x + bw, y);
    ctx.lineTo(x + bw, y + bh * p2);
    ctx.moveTo(x, y + bh);
    ctx.lineTo(x + bw * p2, y + bh);
  }
  ctx.stroke();

  // Architectural "+" corner registration ticks
  const tickLen = 10;
  ctx.strokeStyle = hexToRgba(opts.accentCorners ? pal.accentHex : pal.borderBrightHex, 0.9 * r);
  ctx.lineWidth = 2;
  const corners = [[x, y], [x + bw, y], [x, y + bh], [x + bw, y + bh]];
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx - tickLen, cy);
    ctx.lineTo(cx + tickLen, cy);
    ctx.moveTo(cx, cy - tickLen);
    ctx.lineTo(cx, cy + tickLen);
    ctx.stroke();
  }
}

// Mechanical Vertical Clipped Odometer Drum Renderer (Video 28 Signature!)
export function drawMechanicalDigits(ctx, value, x, y, fontSize, color, decimals = 1, prefix = "", suffix = "") {
  const sign = value < 0 ? "-" : "";
  const absVal = Math.abs(value);
  const formatted = absVal.toFixed(decimals);
  const fullText = prefix + sign + formatted + suffix;

  ctx.save();
  ctx.font = `700 ${fontSize}px ${FONT_MONO}`;
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;

  const charW = fontSize * 0.61;
  const lineH = fontSize * 1.12;
  let curX = x;

  // Compute fractional roll of the least-significant digit for genuine drum-roll feel!
  const scale = Math.pow(10, decimals);
  const scaled = absVal * scale;
  const frac = scaled - Math.floor(scaled);

  for (let i = 0; i < fullText.length; i++) {
    const ch = fullText[i];
    const isDigit = ch >= "0" && ch <= "9";
    const isLastDigit = isDigit && (i === fullText.length - 1 - suffix.length);
    if (isLastDigit && frac > 0.02 && frac < 0.98) {
      // Smooth vertical clipped drum scroll between digit d and (d+1)%10
      const d = parseInt(ch, 10);
      const nextD = (d + 1) % 10;
      const roll = applyEase("cubicInOut", frac);
      ctx.save();
      ctx.beginPath();
      ctx.rect(curX - 2, y - lineH * 0.52, charW + 4, lineH * 1.04);
      ctx.clip();
      ctx.globalAlpha = 1 - roll * 0.55;
      ctx.fillText(String(d), curX, y - roll * lineH * 0.86);
      ctx.globalAlpha = 0.45 + roll * 0.55;
      ctx.fillText(String(nextD), curX, y + (1 - roll) * lineH * 0.86);
      ctx.restore();
    } else {
      ctx.fillText(ch, curX, y);
    }
    curX += (ch === "." || ch === ",") ? charW * 0.54 : charW;
  }
  ctx.restore();
  return curX - x;
}

// =========================================================================
// MODULE 1: ODOMETER HUD (Video 28 U03 Generalized)
// =========================================================================
export function drawOdometerHud(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const reveal = applyEase("expoOut", invLerp(start, start + 0.65, time));
  if (reveal <= 0.01) return;

  drawPanelChrome(ctx, w, h, pal, reveal, { accentCorners: true, transparentSurface: cfg.transparentSurface });

  const pad = 54;
  const titleP = staggerProgress(time, start, 0.45, 0, 0.08, "expoOut");
  const numP = staggerProgress(time, start, 0.55, 1, 0.10, "expoOut");
  const subP = staggerProgress(time, start, 0.55, 2, 0.12, "expoOut");

  // Main bilingual header
  ctx.save();
  ctx.globalAlpha = titleP;
  ctx.fillStyle = pal.textPrimaryHex;
  ctx.font = `700 42px ${FONT_SANS}`;
  ctx.fillText(cfg.title || "核心实时指标", pad, 96);

  ctx.fillStyle = pal.textSecondaryHex;
  ctx.font = `500 20px ${FONT_MONO}`;
  ctx.fillText((cfg.subtitle || "REAL-TIME TELEMETRY READOUT").toUpperCase(), pad, 130);
  ctx.restore();

  // Main rolling odometer
  const { value } = evalOdometerValue(cfg.keyframes || [{ at: start, value: 100 }], time);
  const warnBelow = cfg.warnBelow;
  const warnAbove = cfg.warnAbove;
  const isWarn = (warnBelow !== undefined && value < warnBelow) || (warnAbove !== undefined && value > warnAbove);
  const activeHex = isWarn ? pal.warnHex : pal.accentHex;

  ctx.save();
  ctx.globalAlpha = numP;
  const digitsW = drawMechanicalDigits(
    ctx,
    value,
    pad,
    244,
    126,
    activeHex,
    cfg.decimals ?? 1,
    cfg.prefix || "",
    ""
  );

  // Pill unit badge
  if (cfg.unit) {
    const ux = pad + digitsW + 16;
    const uy = 252;
    ctx.font = `600 26px ${FONT_SANS}`;
    const tw = ctx.measureText(cfg.unit).width;
    ctx.strokeStyle = hexToRgba(activeHex, 0.72);
    ctx.lineWidth = 2;
    ctx.strokeRect(ux, uy - 22, tw + 26, 40);
    ctx.fillStyle = hexToRgba(activeHex, 0.14);
    ctx.fillRect(ux, uy - 22, tw + 26, 40);
    ctx.fillStyle = activeHex;
    ctx.fillText(cfg.unit, ux + 13, uy + 7);
  }
  ctx.restore();

  // Optional secondary sub-gauge inside the same HUD card (like Video 28's paired Health bar)
  if (cfg.subGauge) {
    const sg = cfg.subGauge;
    const sv = evalOdometerValue(sg.keyframes || [{ at: start, value: 85 }], time).value;
    const sMin = sg.min ?? 0, sMax = sg.max ?? 100;
    const ratio = clamp((sv - sMin) / Math.max(1e-4, sMax - sMin));
    const sWarn = (sg.warnBelow !== undefined && sv < sg.warnBelow) || (sg.warnAbove !== undefined && sv > sg.warnAbove);
    const sHex = sWarn ? pal.warnHex : pal.accentHex;

    ctx.save();
    ctx.globalAlpha = subP;
    ctx.fillStyle = pal.textPrimaryHex;
    ctx.font = `700 32px ${FONT_SANS}`;
    ctx.fillText(sg.title || "系统状态", pad, 368);

    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `500 18px ${FONT_MONO}`;
    ctx.fillText((sg.subtitle || "STATUS INDEX").toUpperCase(), pad, 396);

    // Value label right-aligned above bar
    ctx.fillStyle = sHex;
    ctx.font = `700 34px ${FONT_MONO}`;
    const valStr = `${sv.toFixed(sg.decimals ?? 0)}${sg.unit || "%"}`;
    const vtw = ctx.measureText(valStr).width;
    ctx.fillText(valStr, w - pad - vtw, 392);

    // Slanted parallelogram segmented LED strip (Video 28 U03 iconic detail!)
    const segs = sg.segments ?? 42;
    const barX = pad, barY = 420, barW = w - pad * 2, barH = 26;
    const gap = 5;
    const segW = (barW - gap * (segs - 1)) / segs;
    const litCount = Math.round(ratio * segs);
    const skew = 7;

    for (let i = 0; i < segs; i++) {
      const sx = barX + i * (segW + gap);
      ctx.beginPath();
      ctx.moveTo(sx + skew, barY);
      ctx.lineTo(sx + segW + skew, barY);
      ctx.lineTo(sx + segW, barY + barH);
      ctx.lineTo(sx, barY + barH);
      ctx.closePath();
      if (i < litCount) {
        ctx.fillStyle = sHex;
        ctx.fill();
      } else {
        ctx.fillStyle = hexToRgba(pal.borderHex, 0.45);
        ctx.fill();
      }
    }

    // Precision baseline underline
    ctx.strokeStyle = pal.borderBrightHex;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(barX, barY + barH + 10);
    ctx.lineTo(barX + barW, barY + barH + 10);
    ctx.stroke();
    ctx.restore();
  }
}

// =========================================================================
// MODULE 2: SEGMENTED GAUGE + BIMODAL THRESHOLD + DYNAMIC VERNIER CALIPER
// (Video 28 U04 Signature Generalized)
// =========================================================================
export function drawSegmentedGauge(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const reveal = applyEase("expoOut", invLerp(start, start + 0.55, time));
  if (reveal <= 0.01) return;

  if (!cfg.frameless) {
    drawPanelChrome(ctx, w, h, pal, reveal, { microGrid: false, transparentSurface: cfg.transparentSurface });
  }

  const padX = 56;
  const minV = cfg.min ?? 0;
  const maxV = cfg.max ?? 100;
  const threshold = cfg.threshold;
  const { value } = evalOdometerValue(cfg.keyframes || [{ at: start, value: 80 }], time);
  const ratio = clamp((value - minV) / Math.max(1e-4, maxV - minV));

  // Bimodal Threshold Color Shift (e.g. Emerald >= 80, Warning Orange < 80)
  const warnDir = cfg.warnDir || "below";
  const isWarn = threshold !== undefined && (warnDir === "below" ? value < threshold : value > threshold);
  const activeHex = isWarn ? pal.warnHex : pal.accentHex;

  // Top header row: small left label + crisp glowing right numeric readout
  ctx.save();
  ctx.globalAlpha = reveal;
  ctx.fillStyle = pal.textSecondaryHex;
  ctx.font = `600 22px ${FONT_SANS}`;
  ctx.fillText(cfg.title || "工程标尺", padX, 74);
  if (cfg.subtitle) {
    const tw = ctx.measureText(cfg.title || "工程标尺").width;
    ctx.fillStyle = pal.textMutedHex;
    ctx.font = `500 18px ${FONT_MONO}`;
    ctx.fillText(`  //  ${cfg.subtitle.toUpperCase()}`, padX + tw, 74);
  }

  // Right-aligned live numeric readout
  const numStr = `${value.toFixed(cfg.decimals ?? 1)}${cfg.unit || "%"}`;
  ctx.fillStyle = activeHex;
  ctx.font = `700 54px ${FONT_MONO}`;
  const nw = ctx.measureText(numStr).width;
  ctx.fillText(numStr, w - padX - nw, 80);

  // Precision segmented LED bar
  const segs = cfg.segments ?? 60;
  const barX = padX, barY = 122, barW = w - padX * 2, barH = 44;
  const gap = 4.5;
  const segW = (barW - gap * (segs - 1)) / segs;
  const litExact = ratio * segs;

  for (let i = 0; i < segs; i++) {
    const sx = barX + i * (segW + gap);
    const barAppear = staggerProgress(time, start, 0.35, i, 0.005, "expoOut");
    const hCur = barH * barAppear;
    const isLit = i < Math.floor(litExact);
    const isEdge = i === Math.floor(litExact);
    if (isLit) {
      ctx.fillStyle = activeHex;
      ctx.fillRect(sx, barY + (barH - hCur), segW, hCur);
    } else if (isEdge && litExact - Math.floor(litExact) > 0.15) {
      ctx.fillStyle = hexToRgba(activeHex, 0.55);
      ctx.fillRect(sx, barY + (barH - hCur), segW, hCur);
    } else {
      ctx.fillStyle = hexToRgba(pal.borderHex, 0.42);
      ctx.fillRect(sx, barY + (barH - hCur), segW, hCur);
    }
  }

  // Major graduation ticks & labels beneath bar
  const axisY = barY + barH + 14;
  ctx.strokeStyle = pal.borderBrightHex;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(barX, axisY);
  ctx.lineTo(barX + barW, axisY);
  ctx.stroke();

  const ticks = cfg.ticks || [minV, minV + (maxV - minV) * 0.2, minV + (maxV - minV) * 0.4, minV + (maxV - minV) * 0.6, minV + (maxV - minV) * 0.8, maxV];
  ctx.font = `500 18px ${FONT_MONO}`;
  ctx.fillStyle = pal.textSecondaryHex;
  for (const tk of ticks) {
    const u = clamp((tk - minV) / Math.max(1e-4, maxV - minV));
    const tx = barX + u * barW;
    ctx.beginPath();
    ctx.moveTo(tx, axisY);
    ctx.lineTo(tx, axisY + 10);
    ctx.stroke();
    const s = String(Math.round(tk));
    const sw = ctx.measureText(s).width;
    ctx.fillText(s, tx - sw / 2, axisY + 30);
  }

  // Threshold hairline marker above bar (e.g. "80% 阈值")
  if (threshold !== undefined) {
    const tu = clamp((threshold - minV) / Math.max(1e-4, maxV - minV));
    const tx = barX + tu * barW;
    ctx.strokeStyle = hexToRgba(pal.textPrimaryHex, 0.85);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tx, barY - 22);
    ctx.lineTo(tx, barY + barH + 12);
    ctx.stroke();

    ctx.fillStyle = pal.textPrimaryHex;
    ctx.font = `600 20px ${FONT_SANS}`;
    const tlbl = cfg.thresholdLabel || `${threshold}${cfg.unit || "%"} 阈值`;
    const tlw = ctx.measureText(tlbl).width;
    ctx.fillText(tlbl, clamp(tx - tlw / 2, padX, w - padX - tlw), barY - 30);
  }

  // Animated Vernier Caliper Range Bracket (Video 28 U04 iconic range expansion!)
  if (cfg.caliper && time >= (cfg.caliper.start ?? 0)) {
    const cal = cfg.caliper;
    const cp = applyEase("quintInOut", invLerp(cal.start, cal.start + (cal.duration ?? 1.4), time));
    const curHi = lerp(cal.from, cal.to, cp);
    const x1 = barX + clamp((cal.from - minV) / (maxV - minV)) * barW;
    const x2 = barX + clamp((curHi - minV) / (maxV - minV)) * barW;
    const cy = axisY + 56;

    ctx.strokeStyle = pal.textPrimaryHex;
    ctx.lineWidth = 2.4;
    // Left vertical jaw
    ctx.beginPath();
    ctx.moveTo(x1, axisY + 2);
    ctx.lineTo(x1, cy + 12);
    // Right moving jaw
    ctx.moveTo(x2, axisY + 2);
    ctx.lineTo(x2, cy + 12);
    // Horizontal caliper bridge
    ctx.moveTo(x1, cy);
    ctx.lineTo(x2, cy);
    ctx.stroke();

    // End tick caps
    ctx.fillStyle = pal.accentHex;
    ctx.fillRect(x1 - 3, cy - 3, 6, 6);
    ctx.fillRect(x2 - 3, cy - 3, 6, 6);

    // Live scanning endpoint readouts
    ctx.font = `700 22px ${FONT_MONO}`;
    ctx.fillStyle = pal.textPrimaryHex;
    const s1 = String(Math.round(cal.from));
    const s2 = String(Math.round(curHi));
    ctx.fillText(s1, x1 - ctx.measureText(s1).width / 2, cy + 36);
    if (x2 - x1 > 28) {
      ctx.fillText(s2, x2 - ctx.measureText(s2).width / 2, cy + 36);
    }

    // Center range label fades in once caliper opens
    if (cal.label && cp > 0.35) {
      const lp = invLerp(0.35, 0.85, cp);
      ctx.globalAlpha = reveal * lp;
      ctx.fillStyle = pal.accentHex;
      ctx.font = `600 22px ${FONT_SANS}`;
      const lw = ctx.measureText(cal.label).width;
      ctx.fillText(cal.label, (x1 + x2) / 2 - lw / 2, cy + 36);
    }
  }
  ctx.restore();
}

// =========================================================================
// MODULE 3: MULTI-CURVE ANALYTICS LAB (Video 11 U01 & U02 Generalized)
// Supports: L-axis draw, N ghost trajectories, master curve, horizontal span bridge,
// two-stage right-triangle slope callouts, knee halo + crosshair, tangent decomposition,
// scatter knee cloud + bounding box + dual-axis range bars!
// =========================================================================
export function drawMultiCurveLab(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const reveal = applyEase("expoOut", invLerp(start, start + 0.6, time));
  if (reveal <= 0.01) return;

  drawPanelChrome(ctx, w, h, pal, reveal, { accentCorners: false });

  const ml = 110, mr = 64, mt = 96, mb = 88;
  const pw = w - ml - mr;
  const ph = h - mt - mb;
  const xMin = cfg.xMin ?? 0, xMax = cfg.xMax ?? 100;
  const yMin = cfg.yMin ?? 0, yMax = cfg.yMax ?? 100;
  const toX = vx => ml + ((vx - xMin) / Math.max(1e-4, xMax - xMin)) * pw;
  const toY = vy => mt + ph - ((vy - yMin) / Math.max(1e-4, yMax - yMin)) * ph;

  // Title & right metadata subtitle
  const headP = applyEase("cubicOut", invLerp(start + 0.35, start + 0.95, time));
  ctx.save();
  ctx.globalAlpha = headP;
  ctx.fillStyle = pal.textPrimaryHex;
  ctx.font = `700 34px ${FONT_SANS}`;
  ctx.fillText(cfg.title || "多样本性能演进曲线", ml, 64);
  if (cfg.meta) {
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `500 18px ${FONT_MONO}`;
    const mw = ctx.measureText(cfg.meta).width;
    ctx.fillText(cfg.meta, w - mr - mw, 62);
  }
  ctx.restore();

  // Subtle horizontal guide lines
  const yTicks = cfg.yTicks || [yMin, lerp(yMin, yMax, 0.25), lerp(yMin, yMax, 0.5), lerp(yMin, yMax, 0.75), yMax];
  const xTicks = cfg.xTicks || [xMin, lerp(xMin, xMax, 0.25), lerp(xMin, xMax, 0.5), lerp(xMin, xMax, 0.75), xMax];

  const axisP = applyEase("expoOut", invLerp(start, start + 0.75, time));
  ctx.save();
  ctx.strokeStyle = hexToRgba(pal.gridMajorHex, 0.65 * axisP);
  ctx.lineWidth = 1;
  for (const yt of yTicks) {
    const py = toY(yt);
    ctx.beginPath();
    ctx.moveTo(ml, py);
    ctx.lineTo(ml + pw * axisP, py);
    ctx.stroke();
  }

  // L-shaped coordinate axes animated from origin
  ctx.strokeStyle = pal.borderBrightHex;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(ml, mt + ph);
  ctx.lineTo(ml, mt + ph * (1 - axisP));
  ctx.moveTo(ml, mt + ph);
  ctx.lineTo(ml + pw * axisP, mt + ph);
  ctx.stroke();

  // Axis ticks & labels
  ctx.fillStyle = pal.textSecondaryHex;
  ctx.font = `500 17px ${FONT_MONO}`;
  ctx.globalAlpha = axisP;
  for (const yt of yTicks) {
    const s = String(Math.round(yt));
    ctx.fillText(s, ml - 16 - ctx.measureText(s).width, toY(yt) + 6);
  }
  for (const xt of xTicks) {
    const s = String(Math.round(xt));
    ctx.fillText(s, toX(xt) - ctx.measureText(s).width / 2, mt + ph + 30);
  }
  if (cfg.xLabel) {
    ctx.font = `600 19px ${FONT_SANS}`;
    const lw = ctx.measureText(cfg.xLabel).width;
    ctx.fillText(cfg.xLabel, ml + pw / 2 - lw / 2, h - 28);
  }
  if (cfg.yLabel) {
    ctx.save();
    ctx.translate(42, mt + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `600 19px ${FONT_SANS}`;
    const lw = ctx.measureText(cfg.yLabel).width;
    ctx.fillText(cfg.yLabel, -lw / 2, 0);
    ctx.restore();
  }
  ctx.restore();

  // Helper to draw a polyline partially up to progress `prog` (0..1)
  function strokeCurve(pts, prog, strokeStyle, lineWidth) {
    if (!pts || pts.length < 2 || prog <= 0.001) return;
    const totalSegs = pts.length - 1;
    const exact = clamp(prog) * totalSegs;
    const full = Math.floor(exact);
    const rem = exact - full;
    ctx.save();
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(toX(pts[0][0]), toY(pts[0][1]));
    for (let i = 1; i <= full && i < pts.length; i++) {
      ctx.lineTo(toX(pts[i][0]), toY(pts[i][1]));
    }
    if (full < totalSegs && rem > 0.001) {
      const a = pts[full], b = pts[full + 1];
      ctx.lineTo(toX(lerp(a[0], b[0], rem)), toY(lerp(a[1], b[1], rem)));
    }
    ctx.stroke();
    ctx.restore();
  }

  // Optional vertical zone shading bands (e.g. Early Slow vs Late Accelerated)
  for (const band of (cfg.bands || [])) {
    if (time < band.start) continue;
    const bp = applyEase("cubicOut", invLerp(band.start, band.start + 0.5, time));
    const fadeOut = band.end ? 1 - invLerp(band.end - 0.3, band.end, time) : 1;
    const alpha = bp * fadeOut;
    if (alpha <= 0.01) continue;
    const bx1 = toX(band.x0), bx2 = toX(band.x1);
    ctx.save();
    ctx.fillStyle = hexToRgba(band.warn ? pal.warnHex : pal.accentHex, 0.08 * alpha);
    ctx.fillRect(bx1, mt, bx2 - bx1, ph);
    ctx.strokeStyle = hexToRgba(band.warn ? pal.warnHex : pal.accentHex, 0.35 * alpha);
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(bx1, mt);
    ctx.lineTo(bx1, mt + ph);
    ctx.stroke();
    ctx.setLineDash([]);
    if (band.label) {
      ctx.fillStyle = hexToRgba(band.warn ? pal.warnHex : pal.accentHex, 0.92 * alpha);
      ctx.font = `600 20px ${FONT_SANS}`;
      ctx.fillText(band.label, bx1 + 12, mt + 28);
    }
    ctx.restore();
  }

  // 1. Staggered ghost ensemble trajectories
  const ghostCurves = cfg.ghostCurves || [];
  const masterStart = cfg.masterStart ?? (start + 2.6);
  const ghostDim = lerp(0.55, 0.22, smoothstepLocal(masterStart - 0.3, masterStart + 0.35, time));
  for (let i = 0; i < ghostCurves.length; i++) {
    const gp = staggerProgress(time, start + 0.35, 1.35, i, 0.032, "cubicOut");
    strokeCurve(ghostCurves[i], gp, hexToRgba(pal.ghostLineHex, ghostDim), 1.4);
  }

  // 2. Highlighted Master Trajectory (glowing accent)
  if (cfg.masterCurve && time >= masterStart) {
    const mp = applyEase("quintInOut", invLerp(masterStart, masterStart + (cfg.masterDuration ?? 1.4), time));
    // Soft double-pass outer halo directly on canvas + WebGL selective bloom!
    strokeCurve(cfg.masterCurve, mp, hexToRgba(pal.accentHex, 0.28), 8);
    strokeCurve(cfg.masterCurve, mp, pal.accentHex, 3.4);
  }

  // 3. Optional Secondary Comparison Curve (e.g. Warning/Competitor or Extreme)
  if (cfg.compareCurve && time >= (cfg.compareStart ?? masterStart + 0.4)) {
    const cp = applyEase("quintInOut", invLerp(cfg.compareStart ?? masterStart + 0.4, (cfg.compareStart ?? masterStart + 0.4) + 1.2, time));
    const col = cfg.compareWarn ? pal.warnHex : pal.secondaryAccentHex;
    strokeCurve(cfg.compareCurve, cp, hexToRgba(col, 0.24), 7);
    strokeCurve(cfg.compareCurve, cp, col, 2.8);
  }

  // 4. Right-Triangle Slope Delta Callouts (Video 11 U01 Signature: Δx / Δy!)
  for (const sl of (cfg.slopeTriangles || [])) {
    if (time < sl.start) continue;
    const sp = applyEase("expoOut", invLerp(sl.start, sl.start + 0.75, time));
    const fadeOut = sl.end ? 1 - invLerp(sl.end - 0.25, sl.end, time) : 1;
    const alpha = sp * fadeOut;
    if (alpha <= 0.01) continue;

    const x1 = toX(sl.p0[0]), y1 = toY(sl.p0[1]);
    const x2 = toX(sl.p1[0]), y2 = toY(sl.p1[1]);
    const col = sl.warn ? pal.warnHex : pal.accentHex;
    const cornerX = x2, cornerY = y1;

    ctx.save();
    ctx.globalAlpha = alpha;
    // Translucent right triangle fill
    ctx.fillStyle = hexToRgba(col, 0.14);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(lerp(x1, cornerX, sp), cornerY);
    ctx.lineTo(lerp(x1, cornerX, sp), lerp(cornerY, y2, sp));
    ctx.closePath();
    ctx.fill();

    // Crisp horizontal + vertical legs
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(lerp(x1, cornerX, sp), cornerY);
    ctx.lineTo(lerp(x1, cornerX, sp), lerp(cornerY, y2, sp));
    ctx.stroke();

    // Δx label above horizontal leg, Δy label beside vertical leg
    ctx.font = `600 18px ${FONT_MONO}`;
    ctx.fillStyle = pal.textPrimaryHex;
    if (sl.dxLabel) {
      const dw = ctx.measureText(sl.dxLabel).width;
      ctx.fillText(sl.dxLabel, (x1 + cornerX) / 2 - dw / 2, cornerY - 10);
    }
    if (sl.dyLabel) {
      ctx.fillStyle = col;
      ctx.font = `700 24px ${FONT_MONO}`;
      ctx.fillText(sl.dyLabel, cornerX + 12, (cornerY + y2) / 2 + 8);
    }
    ctx.restore();
  }

  // 5. Knee / Inflection Point Concentric Halo + Dual-Axis Projection Crosshair
  for (const kn of (cfg.knees || [])) {
    if (time < kn.start) continue;
    const autoEnd = kn.end ?? (cfg.kneeBox ? cfg.kneeBox.start + 0.15 : 9999);
    const fadeOut = autoEnd < 9000 ? 1 - invLerp(autoEnd - 0.25, autoEnd, time) : 1;
    if (fadeOut <= 0.01) continue;
    const kp = applyEase("backOut", invLerp(kn.start, kn.start + 0.55, time)) * fadeOut;
    const kx = toX(kn.x), ky = toY(kn.y);
    const col = kn.warn ? pal.warnHex : pal.accentHex;
    const pulse = 1 + 0.12 * Math.sin(time * 4.5);

    ctx.save();
    // Crosshair projection to both axes
    if (kn.crosshair !== false) {
      ctx.strokeStyle = hexToRgba(col, 0.55 * kp);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(kx, ky);
      ctx.lineTo(kx, mt + ph);
      ctx.moveTo(kx, ky);
      ctx.lineTo(ml, ky);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Concentric rings
    ctx.strokeStyle = hexToRgba(col, 0.42 * kp);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(kx, ky, 18 * kp * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(kx, ky, 9 * kp, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(kx, ky, 4 * kp, 0, Math.PI * 2);
    ctx.fill();

    if (kn.label) {
      ctx.fillStyle = hexToRgba(pal.surfaceHex, 0.92 * kp);
      ctx.font = `700 22px ${FONT_SANS}`;
      const lw = ctx.measureText(kn.label).width;
      const lx = clamp(kx + 18, ml + 8, w - mr - lw - 24);
      const ly = clamp(ky - 36, mt + 10, mt + ph - 36);
      ctx.fillRect(lx - 8, ly - 22, lw + 16, 32);
      ctx.strokeStyle = hexToRgba(col, 0.78 * kp);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(lx - 8, ly - 22, lw + 16, 32);
      ctx.fillStyle = col;
      ctx.fillText(kn.label, lx, ly + 2);
    }
    ctx.restore();
  }

  // 6. Scatter Cloud + Bounding Box + Dual-Axis Glowing Range Bars (Video 11 U02 Finale!)
  if (cfg.kneeBox && time >= cfg.kneeBox.start) {
    const kb = cfg.kneeBox;
    const bp = applyEase("expoOut", invLerp(kb.start, kb.start + 0.85, time));
    const bx1 = toX(kb.x0), bx2 = toX(kb.x1);
    const by1 = toY(kb.y1), by2 = toY(kb.y0);

    ctx.save();
    // Staggered scatter dots inside box
    for (let i = 0; i < (kb.dots || []).length; i++) {
      const dp = staggerProgress(time, kb.start - 0.5, 0.35, i, 0.04, "backOut");
      if (dp <= 0.01) continue;
      const [dx, dy] = kb.dots[i];
      const px = toX(dx), py = toY(dy);
      ctx.strokeStyle = hexToRgba(pal.accentHex, 0.85 * dp);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(px, py, 6.5 * dp, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = pal.accentHex;
      ctx.beginPath();
      ctx.arc(px, py, 2.8 * dp, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bounding rectangle
    ctx.strokeStyle = hexToRgba(pal.accentHex, 0.9 * bp);
    ctx.lineWidth = 2;
    ctx.fillStyle = hexToRgba(pal.accentHex, 0.07 * bp);
    ctx.fillRect(bx1, by1, (bx2 - bx1) * bp, (by2 - by1) * bp);
    ctx.strokeRect(bx1, by1, (bx2 - bx1) * bp, (by2 - by1) * bp);

    // Dual-axis synchronized glowing range bars!
    ctx.fillStyle = pal.accentHex;
    ctx.fillRect(bx1, mt + ph - 3, (bx2 - bx1) * bp, 6);
    ctx.fillRect(ml - 3, by1, 6, (by2 - by1) * bp);

    if (kb.label) {
      ctx.font = `700 22px ${FONT_SANS}`;
      ctx.fillStyle = pal.accentHex;
      ctx.fillText(kb.label, bx2 - ctx.measureText(kb.label).width, by1 - 12);
    }
    ctx.restore();
  }
}

function smoothstepLocal(a, b, v) {
  const t = invLerp(a, b, v);
  return t * t * (3 - 2 * t);
}

// =========================================================================
// MODULE 4: EVIDENCE DOCUMENT / WHITEPAPER HIGHLIGHT CARD
// (Video 11 U02 Signature: Dimmed authentic document + fluorescent sweep + bilingual/takeaway flip!)
// =========================================================================
export function drawEvidencePaper(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const reveal = applyEase("expoOut", invLerp(start, start + 0.6, time));
  if (reveal <= 0.01) return;

  drawPanelChrome(ctx, w, h, pal, reveal, { microGrid: false, accentCorners: true });

  const pad = 54;
  ctx.save();
  ctx.globalAlpha = reveal;

  // Document header badge & paper title
  ctx.fillStyle = pal.accentHex;
  ctx.font = `700 17px ${FONT_MONO}`;
  ctx.fillText((cfg.docType || "TECHNICAL SPECIFICATION // SOURCE EXCERPT").toUpperCase(), pad, 70);

  ctx.fillStyle = pal.textPrimaryHex;
  ctx.font = `700 32px ${FONT_SANS}`;
  const titleLines = wrapText(ctx, cfg.title || "权威评测与工程标准摘录", w - pad * 2);
  let cy = 114;
  for (const tl of titleLines.slice(0, 2)) {
    ctx.fillText(tl, pad, cy);
    cy += 42;
  }

  // Author / citation micro-line + hairline divider
  ctx.fillStyle = pal.textSecondaryHex;
  ctx.font = `500 17px ${FONT_MONO}`;
  ctx.fillText(cfg.citation || "Standard Ref · Verified Engineering Dataset", pad, cy + 4);
  cy += 24;

  ctx.strokeStyle = pal.borderHex;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad, cy);
  ctx.lineTo(w - pad, cy);
  ctx.stroke();
  cy += 38;

  // Dimmed authentic context paragraphs + fluorescent highlighted evidence lines
  const paragraphs = cfg.paragraphs || [
    { text: "Under standardized thermal and load conditions across all production batches, measured variance remains strictly bounded within engineering tolerance.", highlight: false },
    { text: "Identical architecture units tested under matched workloads still exhibit measurable structural divergence.", highlight: true, translated: "同批次标准工况实测仍呈现显著个体离散" },
    { text: "Therefore system-level margins must be anchored to deterministic quantile intervals rather than single-point nominal averages.", highlight: false },
  ];

  let hlIdx = 0;
  for (const p of paragraphs) {
    if (!p.highlight) {
      ctx.fillStyle = hexToRgba(pal.textSecondaryHex, 0.42);
      ctx.font = `400 22px ${FONT_SANS}`;
      const lines = wrapText(ctx, p.text, w - pad * 2);
      for (const ln of lines) {
        if (cy > h - 52) break;
        ctx.fillText(ln, pad, cy);
        cy += 34;
      }
      cy += 14;
    } else {
      const hlStart = (p.highlightAt ?? (start + 0.8 + hlIdx * 1.1));
      const sweepP = applyEase("expoOut", invLerp(hlStart, hlStart + 0.75, time));
      const flipP = applyEase("quintInOut", invLerp(hlStart + 0.95, hlStart + 1.45, time));
      hlIdx++;

      const showTranslated = Boolean(p.translated) && flipP > 0.5;
      const activeText = showTranslated ? p.translated : p.text;
      ctx.font = `700 24px ${FONT_SANS}`;
      const lines = wrapText(ctx, activeText, w - pad * 2 - 20);

      for (let li = 0; li < lines.length; li++) {
        if (cy > h - 52) break;
        const ln = lines[li];
        const tw = ctx.measureText(ln).width;
        const lineSweep = clamp(sweepP * lines.length - li);
        const boxW = (tw + 20) * lineSweep;

        // Fluorescent highlighter pill sweeps left -> right!
        if (boxW > 2) {
          const flipScaleY = p.translated ? Math.abs(Math.cos(flipP * Math.PI)) : 1;
          ctx.save();
          ctx.translate(pad, cy - 8);
          ctx.scale(1, Math.max(0.08, flipScaleY));
          ctx.fillStyle = p.warn ? pal.warnHex : pal.accentHex;
          ctx.fillRect(-6, -22, boxW, 36);
          ctx.fillStyle = pal.inkOnAccentHex;
          if (lineSweep > 0.35) {
            ctx.fillText(ln, 4, 5);
          }
          ctx.restore();
        } else {
          ctx.fillStyle = hexToRgba(pal.textPrimaryHex, 0.72);
          ctx.fillText(ln, pad + 4, cy);
        }
        cy += 42;
      }
      cy += 14;
    }
  }
  ctx.restore();
}

// =========================================================================
// MODULE 5: HOLLOW-STROKE + GLOWING-SOLID VERDICT BANNER (Video 28 U04 Finale!)
// =========================================================================
export function drawVerdictBanner(ctx, w, h, time, pal, cfg = {}) {
  ctx.clearRect(0, 0, w, h);
  const start = cfg.start ?? 0;
  const p = applyEase("expoOut", invLerp(start, start + 0.75, time));
  if (p <= 0.01) return;

  const prefix = cfg.prefix || "工程定案：";
  const value = cfg.value || "80.0%";
  const isWarn = Boolean(cfg.warn);
  const accent = isWarn ? pal.warnHex : pal.accentHex;

  ctx.save();
  ctx.globalAlpha = p;

  // Mechanical center-out shutter clip
  ctx.beginPath();
  ctx.rect(w * (0.5 - 0.5 * p), 0, w * p, h);
  ctx.clip();

  const fontSize = cfg.fontSize || 76;
  ctx.font = `900 ${fontSize}px ${FONT_SANS}`;
  const w1 = ctx.measureText(prefix).width;
  ctx.font = `900 ${fontSize}px ${FONT_MONO}`;
  const w2 = ctx.measureText(value).width;
  const totalW = w1 + w2 + 12;
  const sx = (w - totalW) / 2;
  const cy = h * 0.54;

  // Hollow architectural stroke prefix (Video 28 U04 signature!)
  ctx.font = `900 ${fontSize}px ${FONT_SANS}`;
  ctx.strokeStyle = hexToRgba(pal.textPrimaryHex, 0.86);
  ctx.lineWidth = 2.4;
  ctx.strokeText(prefix, sx, cy);

  // Solid luminous core metric
  ctx.font = `900 ${fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = accent;
  ctx.fillText(value, sx + w1 + 12, cy);

  // Crisp flanking hairlines
  const lineW = Math.max(24, (sx - 44) * p);
  ctx.strokeStyle = hexToRgba(accent, 0.65);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sx - 20 - lineW, cy - 22);
  ctx.lineTo(sx - 20, cy - 22);
  ctx.moveTo(sx + totalW + 20, cy - 22);
  ctx.lineTo(sx + totalW + 20 + lineW, cy - 22);
  ctx.stroke();

  if (cfg.subtitle) {
    ctx.fillStyle = pal.textSecondaryHex;
    ctx.font = `500 20px ${FONT_MONO}`;
    const sw = ctx.measureText(cfg.subtitle).width;
    ctx.fillText(cfg.subtitle, (w - sw) / 2, cy + 44);
  }
  ctx.restore();
}

function wrapText(ctx, text, maxW) {
  const out = [];
  let line = "";
  for (const ch of String(text || "")) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxW && line.length > 0) {
      out.push(line);
      line = ch === " " ? "" : ch;
    } else {
      line = test;
    }
  }
  if (line) out.push(line);
  return out;
}
