// HiDPI Procedural Canvas2D Painters for Interactive Device Screens, Vertical Odometer HUD,
// Dual-Track Precision Threshold Gauge + Dynamic Range Caliper, and Glitch Scanline Banner.
// Strict compliance: ZERO Canvas gradient calls; razor-sharp typography & geometric purity.

import { clamp, lerp, easeOutCubic, springOvershoot, hash01 } from "./motion.mjs";

const FONT_ZH = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif';
const FONT_NUM = '"Bahnschrift", "DIN Alternate", "Segoe UI", "Consolas", sans-serif';
const FONT_MONO = '"Consolas", "Cascadia Mono", "Courier New", monospace';

export function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

// --- Vertical Mechanical Odometer Digit Wheel ---
// Renders a formatted number (e.g. "403.2" or "128.4") with real vertical rolling digits!
export function drawOdometerNumber(ctx, value, opts) {
  const {
    x, y,
    decimals = 1,
    fontSize = 128,
    color = "#2bff92",
    padDigits = 0,
    align = "left",
    suffix = "",
  } = opts;

  const fixed = Math.max(0, Number(value) || 0);
  const scale = Math.pow(10, decimals);
  const scaledVal = fixed * scale;
  const intScaled = Math.floor(scaledVal);
  const fracPart = scaledVal - intScaled;

  const strCurr = fixed.toFixed(decimals).padStart(padDigits, "0");
  const nextVal = (intScaled + 1) / scale;
  const strNext = nextVal.toFixed(decimals).padStart(padDigits, "0");

  ctx.save();
  ctx.font = `600 ${fontSize}px ${FONT_NUM}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  const charW = fontSize * 0.57;
  const dotW = fontSize * 0.28;
  const chars = strCurr.split("");
  const widths = chars.map((ch) => (ch === "." || ch === "," ? dotW : charW));
  const totalW = widths.reduce((a, b) => a + b, 0);

  let curX = align === "right" ? x - totalW : align === "center" ? x - totalW * 0.5 : x;
  const clipH = fontSize * 1.06;

  // Draw each character; only roll a digit if it actually changes between floor & ceil,
  // or smoothly roll the least significant digit based on continuous fractional velocity.
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const w = widths[i];
    const cx = curX + w * 0.5;
    if (ch === "." || ch === "," || ch === "-") {
      ctx.fillStyle = color;
      ctx.fillText(ch, cx, y);
    } else {
      const nextCh = strNext[i] ?? ch;
      // Smooth carry-over wheel curve near transitions
      const roll = nextCh !== ch ? Math.pow(fracPart, 3.2) : 0;
      ctx.save();
      ctx.beginPath();
      ctx.rect(curX - 4, y - clipH * 0.52, w + 8, clipH * 1.04);
      ctx.clip();
      ctx.fillStyle = color;
      if (roll > 0.002) {
        ctx.globalAlpha = 1 - roll * 0.72;
        ctx.fillText(ch, cx, y - roll * fontSize * 0.92);
        ctx.globalAlpha = 0.28 + roll * 0.72;
        ctx.fillText(nextCh, cx, y + (1 - roll) * fontSize * 0.92);
      } else {
        ctx.fillText(ch, cx, y);
      }
      ctx.restore();
    }
    curX += w;
  }

  if (suffix) {
    ctx.textAlign = "left";
    ctx.font = `600 ${Math.round(fontSize * 0.52)}px ${FONT_NUM}`;
    ctx.fillStyle = color;
    ctx.fillText(suffix, curX + 8, y + fontSize * 0.06);
  }
  ctx.restore();
  return totalW;
}

// ============================================================================
// 1. DEVICE SCREEN PAINTER (512 x 1024 HiDPI Canvas)
// ============================================================================
export function paintDeviceScreen(ctx, W, H, state, palette) {
  ctx.save();
  ctx.clearRect(0, 0, W, H);

  const screenPower = clamp(state.screenPower ?? 1.0);
  // Base OLED surface (pure solid dark teal-black when lit, near-dead black when off)
  ctx.fillStyle = screenPower > 0.05 ? "#06111c" : "#050607";
  ctx.fillRect(0, 0, W, H);

  const mode = state.screenMode || "clock_cycle";
  const pulse = clamp(state.pulseIntensity ?? 0); // 0..1 charging/load blur pulse
  const signalColor = state.breached ? palette.warn : palette.signal;

  if (screenPower > 0.05) {
    ctx.save();
    ctx.globalAlpha = screenPower;

    // Subtle geometric topographic wallpaper curves (pure flat strokes, zero gradients!)
    ctx.save();
    if (pulse > 0.05) {
      ctx.filter = `blur(${(pulse * 9).toFixed(1)}px)`;
    }
    ctx.strokeStyle = "#0e2b3e";
    ctx.lineWidth = 3;
    for (let k = 0; k < 7; k++) {
      ctx.beginPath();
      const rx = W * (0.28 + k * 0.14);
      const ry = H * (0.34 + k * 0.11);
      ctx.ellipse(W * 0.56, H * 0.54, rx, ry, -0.35 + Math.sin(state.time * 0.4 + k) * 0.04, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Fine inner coordinate ticks on device wallpaper
    ctx.strokeStyle = "rgba(120, 185, 220, 0.10)";
    ctx.lineWidth = 1.5;
    for (let gx = 48; gx < W; gx += 64) {
      ctx.beginPath();
      ctx.moveTo(gx, 88);
      ctx.lineTo(gx, H - 88);
      ctx.stroke();
    }

    // Top status bar (neutral industrial iconography — zero brand trademarks)
    ctx.fillStyle = "#dbe4ee";
    ctx.font = `600 22px ${FONT_NUM}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(state.statusLeft || "SYS-01", 40, 44);

    // Signal bars + tiny battery indicator top-right
    for (let b = 0; b < 4; b++) {
      const bh = 8 + b * 4;
      ctx.fillStyle = b < 3 ? "#dbe4ee" : "rgba(219,228,238,0.35)";
      ctx.fillRect(W - 146 + b * 9, 52 - bh, 5, bh);
    }
    // Mini status capsule battery
    roundRectPath(ctx, W - 92, 34, 46, 22, 5);
    ctx.strokeStyle = "rgba(219,228,238,0.75)";
    ctx.lineWidth = 2;
    ctx.stroke();
    const miniFill = clamp((state.miniLevel ?? 0.85)) * 38;
    ctx.fillStyle = pulse > 0.2 ? signalColor : "#dbe4ee";
    roundRectPath(ctx, W - 88, 38, Math.max(4, miniFill), 14, 3);
    ctx.fill();

    // --- Mode A: Lockscreen Clock & Cycle Fast-Forward ---
    if (mode === "clock_cycle") {
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(220, 232, 244, 0.72)";
      ctx.font = `500 25px ${FONT_ZH}`;
      ctx.fillText(state.dateText || "第 014 周期 · 实测记录", W * 0.5, 162);

      ctx.fillStyle = "#f2f6fa";
      ctx.font = `600 116px ${FONT_NUM}`;
      ctx.fillText(state.clockText || "10:17", W * 0.5, 258);

      // Subtle telemetry mini-strip at lower screen
      ctx.fillStyle = "rgba(18, 34, 48, 0.85)";
      roundRectPath(ctx, 42, H - 220, W - 84, 118, 18);
      ctx.fill();
      ctx.strokeStyle = "rgba(140, 190, 220, 0.24)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(210, 225, 238, 0.70)";
      ctx.font = `500 20px ${FONT_ZH}`;
      ctx.fillText(state.screenFooterLabel || "实时负载波动", 68, H - 182);

      // Crisp live sparkline inside screen footer
      ctx.beginPath();
      const pts = 26;
      for (let i = 0; i < pts; i++) {
        const px = 68 + (i / (pts - 1)) * (W - 136);
        const wave = Math.sin(i * 0.65 + state.time * 4.2) * 14 + Math.cos(i * 1.3 - state.time * 2.1) * 7;
        const py = H - 134 + wave * (0.4 + 0.6 * clamp(state.loadFactor ?? 0.6));
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = signalColor;
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // --- Mode B: Industrial Telemetry Waveform Console ---
    if (mode === "waveform_telemetry") {
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(210, 225, 238, 0.72)";
      ctx.font = `600 24px ${FONT_ZH}`;
      ctx.fillText(state.dateText || "主控通道 · 实时频谱", 40, 128);

      ctx.fillStyle = "#f2f6fa";
      ctx.font = `600 72px ${FONT_NUM}`;
      ctx.fillText(state.clockText || "CH-04", 40, 198);

      // Oscilloscope grid box
      const gx = 36, gy = 270, gw = W - 72, gh = 340;
      ctx.fillStyle = "#08141e";
      roundRectPath(ctx, gx, gy, gw, gh, 14);
      ctx.fill();
      ctx.strokeStyle = "rgba(140, 190, 220, 0.25)";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.strokeStyle = "rgba(120, 175, 200, 0.14)";
      ctx.lineWidth = 1;
      for (let r = 1; r < 5; r++) {
        ctx.beginPath();
        ctx.moveTo(gx, gy + (gh * r) / 5);
        ctx.lineTo(gx + gw, gy + (gh * r) / 5);
        ctx.stroke();
      }
      // Dual crisp traces
      const freq = 2.4 + (state.loadFactor ?? 0.5) * 4.5;
      ctx.beginPath();
      for (let i = 0; i <= 80; i++) {
        const u = i / 80;
        const x = gx + 14 + u * (gw - 28);
        const y = gy + gh * 0.52
          + Math.sin(u * Math.PI * freq + state.time * 5.0) * (46 + 44 * (state.loadFactor ?? 0.5))
          + Math.sin(u * Math.PI * 11.0 - state.time * 8.0) * 14;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = signalColor;
      ctx.lineWidth = 4;
      ctx.stroke();

      // Secondary metric tiles
      const tiles = state.screenTiles || [
        { k: "峰值波动", v: "98.4%" },
        { k: "延迟抖动", v: "14.2ms" },
      ];
      tiles.slice(0, 2).forEach((tile, idx) => {
        const tx = 36 + idx * ((W - 88) / 2 + 16);
        const tw = (W - 88) / 2;
        ctx.fillStyle = "#0c1a26";
        roundRectPath(ctx, tx, 650, tw, 150, 14);
        ctx.fill();
        ctx.strokeStyle = "rgba(140, 190, 220, 0.22)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = "rgba(195, 212, 225, 0.72)";
        ctx.font = `500 22px ${FONT_ZH}`;
        ctx.fillText(tile.k, tx + 22, 696);
        ctx.fillStyle = signalColor;
        ctx.font = `600 44px ${FONT_NUM}`;
        ctx.fillText(tile.v, tx + 22, 756);
      });
    }

    // --- Mode C: Cluster Node Matrix Monitor ---
    if (mode === "cluster_matrix") {
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(210, 225, 238, 0.74)";
      ctx.font = `600 24px ${FONT_ZH}`;
      ctx.fillText(state.dateText || "集群节点健康拓扑", 40, 128);
      ctx.fillStyle = "#f2f6fa";
      ctx.font = `600 68px ${FONT_NUM}`;
      ctx.fillText(state.clockText || "NODE 64", 40, 198);

      const cols = 6, rows = 8;
      const cell = 58, gap = 14;
      const startX = (W - (cols * cell + (cols - 1) * gap)) * 0.5;
      const startY = 264;
      const healthyRatio = clamp(state.healthyRatio ?? 0.9);
      const totalCells = cols * rows;
      const activeCount = Math.round(totalCells * healthyRatio);

      for (let i = 0; i < totalCells; i++) {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const cx = startX + c * (cell + gap);
        const cy = startY + r * (cell + gap);
        const alive = i < activeCount;
        const flicker = Math.sin(state.time * 6.0 + i * 1.7) * 0.15 + 0.85;
        roundRectPath(ctx, cx, cy, cell, cell, 8);
        if (alive) {
          ctx.fillStyle = signalColor;
          ctx.globalAlpha = screenPower * (0.24 + 0.58 * flicker);
          ctx.fill();
          ctx.globalAlpha = screenPower;
          ctx.strokeStyle = signalColor;
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          ctx.fillStyle = "#181d22";
          ctx.fill();
          ctx.strokeStyle = state.breached ? palette.warn : "#353e48";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }

    ctx.restore(); // end blur scope

    // --- Overlay: High-Energy Charging / Cycle Pulse Badge (matching Video 28 S01/S03/S05!) ---
    if (pulse > 0.04) {
      ctx.save();
      ctx.fillStyle = `rgba(6, 12, 18, ${(0.52 * pulse).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);

      const s = 0.86 + 0.14 * easeOutCubic(pulse);
      ctx.translate(W * 0.5, H * 0.56);
      ctx.scale(s, s);
      ctx.globalAlpha = pulse;

      // Crisp capsule icon with stepped energy fill
      const bw = 216, bh = 104;
      roundRectPath(ctx, -bw * 0.5, -bh * 0.5, bw, bh, 18);
      ctx.fillStyle = "#101820";
      ctx.fill();
      ctx.strokeStyle = "rgba(235, 245, 255, 0.72)";
      ctx.lineWidth = 4;
      ctx.stroke();

      // Terminal nub
      roundRectPath(ctx, bw * 0.5 + 4, -20, 12, 40, 5);
      ctx.fillStyle = "rgba(235, 245, 255, 0.72)";
      ctx.fill();

      const fillPct = clamp(state.pulseLevel ?? 0.72);
      roundRectPath(ctx, -bw * 0.5 + 10, -bh * 0.5 + 10, Math.max(16, (bw - 20) * fillPct), bh - 20, 11);
      ctx.fillStyle = signalColor;
      ctx.fill();

      // Lightning / pulse chevron inside badge
      ctx.fillStyle = "#f5fff9";
      ctx.beginPath();
      ctx.moveTo(8, -28);
      ctx.lineTo(-18, 4);
      ctx.lineTo(2, 4);
      ctx.lineTo(-8, 28);
      ctx.lineTo(18, -4);
      ctx.lineTo(-2, -4);
      ctx.closePath();
      ctx.fill();

      // Pulse numeric readout below icon
      ctx.fillStyle = "#e8f2f8";
      ctx.font = `600 28px ${FONT_ZH}`;
      ctx.textAlign = "center";
      ctx.fillText(state.pulseLabel || `充能循环 ${Math.round(fillPct * 100)}%`, 0, bh * 0.5 + 44);
      ctx.restore();
    }

    ctx.restore(); // end screenPower alpha
  }

  // --- Overlay: 12-Petal Radial Shutdown Loading Spinner (Video 28 S06!) ---
  const spinAlpha = clamp(state.spinnerAlpha ?? 0);
  if (spinAlpha > 0.01) {
    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    const petals = 12;
    const activeIdx = Math.floor((state.time || 0) * 14) % petals;
    for (let i = 0; i < petals; i++) {
      const ang = (i / petals) * Math.PI * 2;
      const dist = (activeIdx - i + petals) % petals;
      const a = clamp(1 - dist / petals) * spinAlpha;
      ctx.save();
      ctx.rotate(ang);
      ctx.fillStyle = `rgba(235, 242, 248, ${a.toFixed(3)})`;
      roundRectPath(ctx, -4, -44, 8, 20, 4);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  // --- Overlay: High-Contrast Pure-White System Alert Card (Video 28 S07!) ---
  const alertProg = clamp(state.alertProgress ?? 0);
  if (alertProg > 0.005) {
    ctx.save();
    const popScale = lerp(0.84, 1.0, springOvershoot(alertProg, 0.58, 14.0));
    const alpha = easeOutCubic(clamp(alertProg * 2.2));
    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(popScale, popScale);
    ctx.globalAlpha = alpha;

    const cw = W - 64;
    const ch = 356;
    roundRectPath(ctx, -cw * 0.5, -ch * 0.5, cw, ch, 26);
    ctx.fillStyle = palette.alertCardBg;
    ctx.fill();

    // Subtle crisp border
    ctx.strokeStyle = "#d5dce5";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Restrained crimson hardware warning icon at top center
    ctx.save();
    ctx.translate(0, -ch * 0.5 + 62);
    roundRectPath(ctx, -34, -18, 62, 36, 7);
    ctx.strokeStyle = palette.alertBadge;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = palette.alertBadge;
    ctx.fillRect(30, -8, 6, 16);
    // Exclamation mark inside
    ctx.fillRect(-5, -10, 5, 13);
    ctx.fillRect(-5, 6, 5, 5);
    ctx.restore();

    // Bold dark title
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = palette.alertCardText;
    ctx.font = `700 32px ${FONT_ZH}`;
    ctx.fillText(state.alertTitle || "重要系统告警", 0, -ch * 0.5 + 122);

    // Clean body text (max 3 short lines)
    ctx.fillStyle = palette.alertCardSub;
    ctx.font = `500 22px ${FONT_ZH}`;
    const lines = state.alertLines || [
      "检测到核心模块性能显著衰退，",
      "高负载下可能触发保护性宕机。",
      "请立即核验阈值并安排检修。",
    ];
    lines.slice(0, 3).forEach((ln, idx) => {
      ctx.fillText(ln, 0, -ch * 0.5 + 174 + idx * 34);
    });

    // Hairline divider + cobalt action row
    ctx.strokeStyle = "#dfe5ec";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-cw * 0.5 + 24, ch * 0.5 - 66);
    ctx.lineTo(cw * 0.5 - 24, ch * 0.5 - 66);
    ctx.stroke();

    ctx.fillStyle = palette.alertAction;
    ctx.font = `600 23px ${FONT_ZH}`;
    ctx.fillText(state.alertAction || "查看工程诊断详情…", 0, ch * 0.5 - 32);
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// 2. DUAL-LAYER OBLIQUE HUD BOARD PAINTER (1024 x 640 HiDPI Canvas)
// ============================================================================
export function paintObliqueHud(ctx, W, H, state, palette) {
  ctx.save();
  ctx.clearRect(0, 0, W, H);

  const signalColor = state.breached ? palette.warn : palette.signal;
  const x0 = 54;

  // --- Layer 1: Primary Telemetry Metric + Vertical Odometer Wheel ---
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = palette.textPrimary;
  ctx.font = `700 50px ${FONT_ZH}`;
  ctx.fillText(state.metricTitle || "单次续航时间", x0, 96);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `500 25px ${FONT_MONO}`;
  ctx.fillText(state.metricSub || "SINGLE-CYCLE RUNTIME", x0, 134);

  const numW = drawOdometerNumber(ctx, state.primaryValue ?? 420.0, {
    x: x0,
    y: 236,
    decimals: state.primaryDecimals ?? 1,
    fontSize: 138,
    color: signalColor,
  });

  // Capsule unit pill next to odometer number
  const unitText = state.primaryUnit || "分钟";
  const pillX = x0 + numW + 22;
  const pillY = 236;
  ctx.font = `600 26px ${FONT_ZH}`;
  const pillW = Math.max(82, ctx.measureText(unitText).width + 34);
  const pillH = 44;
  roundRectPath(ctx, pillX, pillY - pillH * 0.5 + 14, pillW, pillH, pillH * 0.5);
  ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
  ctx.fill();
  ctx.strokeStyle = "rgba(220, 232, 240, 0.34)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = palette.textMuted;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(unitText, pillX + pillW * 0.5, pillY + 14);

  // Subtle horizontal engineering divider
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x0, 336);
  ctx.lineTo(W - 54, 336);
  ctx.stroke();

  // --- Layer 2: Segmented Health / Progress Bar + Live Percentage ---
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = palette.textPrimary;
  ctx.font = `700 46px ${FONT_ZH}`;
  ctx.fillText(state.barTitle || "系统健康度", x0, 412);

  ctx.fillStyle = palette.textMuted;
  ctx.font = `500 24px ${FONT_MONO}`;
  ctx.fillText(state.barSub || "SYSTEM HEALTH INDEX", x0, 448);

  const barX = x0;
  const barY = 500;
  const barW = W - 108;
  const barH = 44;
  const segCount = state.barSegments || 36;
  const pct = clamp(state.barValue ?? 100, 0, 100);
  const litExact = (pct / 100) * segCount;

  // Outer precision trough frame
  roundRectPath(ctx, barX - 8, barY - 8, barW + 16, barH + 16, 12);
  ctx.fillStyle = "#0b0d0f";
  ctx.fill();
  ctx.strokeStyle = "rgba(220, 232, 240, 0.20)";
  ctx.lineWidth = 2;
  ctx.stroke();

  const gap = 5;
  const segW = (barW - gap * (segCount - 1)) / segCount;

  for (let i = 0; i < segCount; i++) {
    const sx = barX + i * (segW + gap);
    const fillFrac = clamp(litExact - i, 0, 1);
    if (fillFrac > 0.02) {
      // Active lit segment (slight slant parallelogram aesthetic like Video 28!)
      ctx.save();
      ctx.beginPath();
      const skew = 4;
      const effW = segW * (0.25 + 0.75 * fillFrac);
      ctx.moveTo(sx + skew, barY);
      ctx.lineTo(sx + skew + effW, barY);
      ctx.lineTo(sx + effW, barY + barH);
      ctx.lineTo(sx, barY + barH);
      ctx.closePath();
      ctx.fillStyle = signalColor;
      ctx.globalAlpha = 0.78 + 0.22 * fillFrac;
      ctx.fill();
      ctx.restore();
    } else {
      // Dim unlit slot
      ctx.beginPath();
      const skew = 4;
      ctx.moveTo(sx + skew, barY);
      ctx.lineTo(sx + skew + segW, barY);
      ctx.lineTo(sx + segW, barY + barH);
      ctx.lineTo(sx, barY + barH);
      ctx.closePath();
      ctx.fillStyle = palette.signalDim;
      ctx.fill();
    }
  }

  // Percentage readout floating cleanly right above the active bar tail or right-aligned
  const pctText = `${Math.round(pct)}%`;
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = signalColor;
  ctx.font = `700 68px ${FONT_NUM}`;
  const anchorX = state.followTail
    ? clamp(barX + (pct / 100) * barW + 64, barX + 140, barX + barW)
    : barX + barW;
  ctx.fillText(pctText, anchorX, barY - 24);

  // Subtle threshold tick mark on trough if specified
  if (state.threshold != null) {
    const tx = barX + (clamp(state.threshold, 0, 100) / 100) * barW;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tx, barY - 14);
    ctx.lineTo(tx, barY + barH + 14);
    ctx.stroke();
  }

  ctx.restore();
}

// ============================================================================
// 3. PRECISION DUAL-TRACK THRESHOLD GAUGE + DYNAMIC CALIPER (2048 x 540 HiDPI)
// ============================================================================
export function paintPrecisionGauge(ctx, W, H, state, palette) {
  ctx.save();
  ctx.clearRect(0, 0, W, H);

  const padL = 96;
  const padR = 230;
  const barW = W - padL - padR;
  const barY = 178;
  const barH = 54;

  const minVal = state.minVal ?? 0;
  const maxVal = state.maxVal ?? 100;
  const curVal = clamp(state.value ?? 80.0, minVal, maxVal);
  const threshold = state.threshold ?? 80.0;
  const breachBelow = state.breachBelow !== false; // true: < threshold is warning
  const breached = breachBelow ? (curVal < threshold - 0.04) : (curVal > threshold + 0.04);
  const activeCol = breached ? palette.warn : palette.signal;
  const unit = state.unit ?? "%";

  const valToX = (v) => padL + clamp((v - minVal) / Math.max(1e-5, maxVal - minVal)) * barW;

  // Top left bilingual module label
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = palette.textPrimary;
  ctx.font = `700 32px ${FONT_ZH}`;
  ctx.fillText(state.gaugeTitle || "核心寿命标尺", padL, 128);
  const tw = ctx.measureText(state.gaugeTitle || "核心寿命标尺").width;
  ctx.fillStyle = palette.textMuted;
  ctx.font = `500 24px ${FONT_MONO}`;
  ctx.fillText(`  ${state.gaugeSub || "PRECISION TELEMETRY"} ▾`, padL + tw + 8, 128);

  // Threshold vertical guideline & floating tag (appears cleanly when thresholdAlpha > 0)
  const thAlpha = clamp(state.thresholdAlpha ?? 1.0);
  if (thAlpha > 0.01) {
    const thX = valToX(threshold);
    ctx.save();
    ctx.globalAlpha = thAlpha;
    ctx.strokeStyle = "rgba(235, 242, 248, 0.78)";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(thX, barY - 58);
    ctx.lineTo(thX, barY + barH + 54);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = palette.textPrimary;
    ctx.font = `600 26px ${FONT_ZH}`;
    ctx.textAlign = "center";
    ctx.fillText(state.thresholdLabel || `${threshold}${unit} 阈值`, thX, barY - 72);
    ctx.restore();
  }

  // Segmented precision bar (56 fine slots)
  const segCount = state.segCount || 56;
  const ratio = clamp((curVal - minVal) / Math.max(1e-5, maxVal - minVal));
  const litExact = ratio * segCount;
  const gap = 6;
  const segW = (barW - gap * (segCount - 1)) / segCount;

  // Subtle recessed dark housing
  roundRectPath(ctx, padL - 10, barY - 10, barW + 20, barH + 20, 8);
  ctx.fillStyle = "#0b0d0f";
  ctx.fill();
  ctx.strokeStyle = "rgba(220, 232, 240, 0.20)";
  ctx.lineWidth = 2;
  ctx.stroke();

  for (let i = 0; i < segCount; i++) {
    const sx = padL + i * (segW + gap);
    const f = clamp(litExact - i, 0, 1);
    roundRectPath(ctx, sx, barY, segW, barH, 3);
    if (f > 0.04) {
      ctx.fillStyle = activeCol;
      ctx.globalAlpha = 0.75 + 0.25 * f;
      ctx.fill();
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = "#1b2024";
      ctx.fill();
    }
  }

  // Right-side real-time decimal readout (locked decimals = 1, zero width jitter!)
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = activeCol;
  ctx.font = `700 64px ${FONT_NUM}`;
  ctx.fillText(`${curVal.toFixed(1)}${unit}`, padL + barW + 30, barY + barH * 0.5);

  // --- Bottom Precision Ruler Track (0 · 20 · 40 · 60 · 80 · 100) ---
  const rulerY = barY + barH + 34;
  ctx.strokeStyle = "rgba(205, 218, 230, 0.45)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padL, rulerY);
  ctx.lineTo(padL + barW, rulerY);
  ctx.stroke();

  const majorStep = state.majorStep ?? 20;
  const minorStep = majorStep / 4;
  for (let v = minVal; v <= maxVal + 1e-4; v += minorStep) {
    const rx = valToX(v);
    const isMajor = Math.abs((v - minVal) % majorStep) < 0.01 || Math.abs(v - maxVal) < 0.01;
    ctx.strokeStyle = isMajor ? "rgba(225, 234, 242, 0.72)" : "rgba(180, 194, 206, 0.30)";
    ctx.lineWidth = isMajor ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.moveTo(rx, rulerY);
    ctx.lineTo(rx, rulerY + (isMajor ? 18 : 10));
    ctx.stroke();

    if (isMajor) {
      ctx.fillStyle = palette.textMuted;
      ctx.font = `600 24px ${FONT_NUM}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(`${Math.round(v)}`, rx, rulerY + 24);
    }
  }
  ctx.fillStyle = palette.textSubtle;
  ctx.font = `600 22px ${FONT_MONO}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(`[${unit}]`, padL + barW + 24, rulerY);

  // --- Dynamic Expanding Glowing Range Caliper Bracket (Video 28 S15!) ---
  const cal = state.caliper;
  if (cal && cal.progress > 0.005) {
    const p = clamp(cal.progress);
    const startV = cal.startVal ?? 75;
    const endTarget = cal.endVal ?? 90;
    const curEnd = lerp(startV, endTarget, easeOutCubic(p));
    const xA = valToX(startV);
    const xB = valToX(curEnd);
    const cy = rulerY + 94;

    ctx.save();
    // Vertical drop stems from ruler to bracket
    ctx.strokeStyle = palette.signal;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(xA, rulerY + 56);
    ctx.lineTo(xA, cy + 16);
    ctx.moveTo(xB, rulerY + 56);
    ctx.lineTo(xB, cy + 16);
    // Connecting bracket beam
    ctx.moveTo(xA, cy);
    ctx.lineTo(xB, cy);
    ctx.stroke();

    // Glowing endpoint ticks
    ctx.fillStyle = palette.signal;
    ctx.fillRect(xA - 4, cy - 10, 8, 20);
    ctx.fillRect(xB - 4, cy - 10, 8, 20);

    // Live endpoint numbers (tier 1: cy + 20)
    ctx.font = `700 30px ${FONT_NUM}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(`${Math.round(startV)}`, xA, cy + 20);
    if (xB - xA > 42) {
      ctx.fillStyle = palette.signal;
      ctx.fillText(`${Math.round(curEnd)}`, xB, cy + 20);
    }

    // Centered range caption cleanly tiered below endpoint numbers (tier 2: cy + 56, zero overlap!)
    const labelAlpha = clamp((p - 0.52) / 0.38);
    if (labelAlpha > 0.01) {
      ctx.globalAlpha = labelAlpha;
      ctx.fillStyle = palette.textPrimary;
      ctx.font = `600 28px ${FONT_ZH}`;
      ctx.textAlign = "center";
      ctx.fillText(cal.label || "推荐工程区间", (xA + xB) * 0.5, cy + 58);
    }
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// 4. HORIZONTAL SCANLINE GLITCH ENGINEERING BANNER (1536 x 256 HiDPI)
// ============================================================================
export function paintGlitchBanner(ctx, W, H, state, palette) {
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  const env = state.glitchEnv;
  if (!env || env.opacity <= 0.005) {
    ctx.restore();
    return;
  }

  const label = state.prefix || "工程指标:";
  const value = state.valueText || "80%";
  const fullText = `${label} ${value}`;
  const glitch = clamp(env.glitch ?? 0);

  // Offscreen clean text layout onto temp canvas if glitching, or direct crisp draw
  ctx.globalAlpha = clamp(env.opacity);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const cy = H * 0.52;

  const drawText = (ox, oy, alphaScale = 1.0, colOverride = null) => {
    ctx.save();
    ctx.globalAlpha = clamp(env.opacity * alphaScale);
    ctx.font = `700 94px ${FONT_ZH}`;
    const wPrefix = ctx.measureText(label + " ").width;
    ctx.font = `700 102px ${FONT_NUM}`;
    const wVal = ctx.measureText(value).width;
    const total = wPrefix + wVal;
    const sx = W * 0.5 - total * 0.5 + ox;

    ctx.textAlign = "left";
    ctx.font = `700 94px ${FONT_ZH}`;
    ctx.fillStyle = colOverride || palette.textPrimary;
    ctx.fillText(label + " ", sx, cy + oy);

    ctx.font = `700 102px ${FONT_NUM}`;
    ctx.fillStyle = colOverride || palette.signal;
    ctx.fillText(value, sx + wPrefix, cy + oy + 2);
    ctx.restore();
  };

  if (glitch > 0.02) {
    // Multi-slice horizontal scanline shear ghosting (Video 28 S17!)
    const slices = 7;
    const sliceH = H / slices;
    for (let s = 0; s < slices; s++) {
      const rnd = (hash01((env.seed || 1) + s * 13.7) - 0.5) * 2.0;
      const dx = rnd * 145 * glitch;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, s * sliceH, W, sliceH + 1);
      ctx.clip();
      // Echo trail layer
      drawText(dx * 1.45, 0, 0.34, palette.signal);
      drawText(dx, 0, 0.92, null);
      ctx.restore();
    }
    // Crisp horizontal scan hairlines during reveal
    ctx.fillStyle = palette.signal;
    ctx.globalAlpha = 0.55 * glitch;
    for (let k = 0; k < 4; k++) {
      const hy = hash01((env.seed || 2) + k * 29.1) * H;
      ctx.fillRect(W * 0.14, hy, W * 0.72, 2.5);
    }
  } else {
    // Locked sharp engineering inscription with subtle bracket ticks
    drawText(0, 0, 1.0, null);
    ctx.strokeStyle = palette.signal;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.72;
    const bx = W * 0.16;
    const bx2 = W * 0.84;
    ctx.beginPath();
    ctx.moveTo(bx + 24, 48); ctx.lineTo(bx, 48); ctx.lineTo(bx, H - 48); ctx.lineTo(bx + 24, H - 48);
    ctx.moveTo(bx2 - 24, 48); ctx.lineTo(bx2, 48); ctx.lineTo(bx2, H - 48); ctx.lineTo(bx2 - 24, H - 48);
    ctx.stroke();
  }

  ctx.restore();
}
