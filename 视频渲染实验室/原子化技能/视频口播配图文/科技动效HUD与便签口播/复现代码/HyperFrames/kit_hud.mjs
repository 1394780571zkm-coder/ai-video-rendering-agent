/**
 * Skill 1 High-Craft Motion Graphics Component Library (kit_hud.mjs)
 * Covers ALL 20 distilled component families from Video 1's 5 reference clusters (including Editorial Data/Telemetry):
 *   1. kinetic_checklist_gauge   (Checklist + segmented neon battery/growth gauge + overflow alert)
 *   2. hub_spoke_mindmap         (Center anchor + glowing pill connectors + animated branch cards)
 *   3. tiered_gold_bars          (Stacked gold/accent ranking bars + circular index pills + metrics)
 *   4. hero_metric_matrix        (Giant dynamic counter + 3 colored top-border headers + synced card grid + frame wrap)
 *   5. focus_zoom_kanban         (Vertical Kanban list with virtual camera pan/zoom + active purple/accent highlight)
 *   6. three_col_capability      (3-col capability matrix + colored bottom ribbons + spotlight focus)
 *   7. sticky_note_board         (Warm-paper taped tilted sticky notes + highlighter sweep + analog clock + red stamp)
 *   8. live_floating_notes       (Taped sticky notes + 01/02/03 stepped badges + red strikethrough over live speaker)
 *   9. token_waveform_timeline   (Keycap word-by-word pulse + audio waveform + multi-track timeline + before/after)
 *  10. live_glass_hud_deck       (Semi-transparent wireframe/glass HUD cards + glowing badge + top roadmap over live video)
 *  11. refracting_pixel_hud      (True GPU-refracted pixel glass HUD [G=0.92] + pixel font title + tech specs)
 *  12. behind_person_hero        (Massive behind-person typography + handwritten arrow OR behind-person file tree [G=0.10])
 *  13. video_loupe_callout       (Circular magnifier zoom loupe + leader line + detail card + motion-tracking reticle)
 *  14. editorial_chapter_overlay (Live upper-left serif chapter badge w/ vermilion/amber highlight line, glyph-exact mask!)
 *  15. distribution_morph_chart  (28-bar histogram smoothly morphing Bell -> Red I-Spike -> Cobalt Floor + right schematic!)
 *  16. telemetry_input_bus       (4 numbered dark input nodes + orthogonal circuit bus -> crimson live-ticking telemetry terminal!)
 *  17. waffle_100_matrix         (10x10 100-square cascading proportional grid synced frame-for-frame with KPI breakdown cards!)
 *  18. document_highlight_ring   (Left animated circular progress ring + alert bar | Right report page w/ yellow highlighter sweeps!)
 *  19. three_step_contrast_cards (3-step flow arrow cards with inverted Obsidian Black center pivot spotlight!)
 *  20. physics_balance_beam      (Geometric fulcrum + smoothly tilting physics balance beam swinging -13° -> +13° -> 0°!)
 *
 * Dual-buffer architecture:
 *   - ctx     : visual RGB canvas
 *   - maskCtx : vfx_pack bottom-half mask (R=alpha, G=depth/refraction code, B=selective bloom)
 *               G codes: 0.10 (26)=behind normal, 0.38 (97)=behind frosted glass,
 *                        0.72 (184)=front normal HUD, 0.92 (235)=front refracting pixel glass
 */
import {
  clamp01, lerp, smoothstep, easeOutExpo, easeInOutQuint, easeInOutCubic,
  easeOutBack, springSettle, staggerP, microBreathe, milestoneCount, itemEnvelope, bezierArc
} from "./motion12.mjs";

// ---- Shared Canvas Drawing Primitives ----
export function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function paintMaskRect(maskCtx, x, y, w, h, r, alpha01, gCode = 184, bBloom = 0) {
  if (!maskCtx || alpha01 <= 0.005) return;
  maskCtx.save();
  roundRectPath(maskCtx, x, y, w, h, r);
  maskCtx.fillStyle = `rgb(${Math.round(clamp01(alpha01) * 255)}, ${gCode}, ${Math.round(clamp01(bBloom) * 255)})`;
  maskCtx.fill();
  maskCtx.restore();
}

function fitText(ctx, text, maxW, basePx, fontTpl, minPx = 12) {
  let px = basePx;
  while (px > minPx) {
    ctx.font = fontTpl(px);
    if (ctx.measureText(text).width <= maxW) break;
    px -= 1.5;
  }
  ctx.font = fontTpl(px);
  return px;
}

function drawCheckCircle(ctx, cx, cy, r, fill, stroke, checkCol, p = 1) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r * Math.max(0.01, p), 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(1.2, r * 0.14);
    ctx.stroke();
  }
  if (p > 0.35) {
    const cp = clamp01((p - 0.35) / 0.65);
    ctx.strokeStyle = checkCol;
    ctx.lineWidth = Math.max(1.8, r * 0.22);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.36, cy + r * 0.02);
    ctx.lineTo(lerp(cx - r * 0.36, cx - r * 0.08, Math.min(1, cp * 2)), lerp(cy + r * 0.02, cy + r * 0.30, Math.min(1, cp * 2)));
    if (cp > 0.5) {
      const cp2 = (cp - 0.5) * 2;
      ctx.lineTo(lerp(cx - r * 0.08, cx + r * 0.38, cp2), lerp(cy + r * 0.30, cy - r * 0.28, cp2));
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawVectorIcon(ctx, icon, cx, cy, s, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.8, s * 0.11);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const r = s * 0.42;
  if (icon === "chart" || icon === "bar") {
    ctx.fillRect(cx - r * 0.85, cy + r * 0.1, r * 0.42, r * 0.75);
    ctx.fillRect(cx - r * 0.2, cy - r * 0.35, r * 0.42, r * 1.2);
    ctx.fillRect(cx + r * 0.45, cy - r * 0.75, r * 0.42, r * 1.6);
  } else if (icon === "spark" || icon === "ai") {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.quadraticCurveTo(cx + r * 0.15, cy - r * 0.15, cx + r, cy);
    ctx.quadraticCurveTo(cx + r * 0.15, cy + r * 0.15, cx, cy + r);
    ctx.quadraticCurveTo(cx - r * 0.15, cy + r * 0.15, cx - r, cy);
    ctx.quadraticCurveTo(cx - r * 0.15, cy - r * 0.15, cx, cy - r);
    ctx.fill();
  } else if (icon === "cpu" || icon === "chip") {
    roundRectPath(ctx, cx - r * 0.62, cy - r * 0.62, r * 1.24, r * 1.24, r * 0.22);
    ctx.stroke();
    ctx.fillRect(cx - r * 0.26, cy - r * 0.26, r * 0.52, r * 0.52);
    for (let i = -1; i <= 1; i += 2) {
      ctx.beginPath();
      ctx.moveTo(cx + i * r * 0.3, cy - r); ctx.lineTo(cx + i * r * 0.3, cy - r * 0.62);
      ctx.moveTo(cx + i * r * 0.3, cy + r * 0.62); ctx.lineTo(cx + i * r * 0.3, cy + r);
      ctx.moveTo(cx - r, cy + i * r * 0.3); ctx.lineTo(cx - r * 0.62, cy + i * r * 0.3);
      ctx.moveTo(cx + r * 0.62, cy + i * r * 0.3); ctx.lineTo(cx + r, cy + i * r * 0.3);
      ctx.stroke();
    }
  } else if (icon === "bolt") {
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.15, cy - r);
    ctx.lineTo(cx - r * 0.55, cy + r * 0.08);
    ctx.lineTo(cx + r * 0.02, cy + r * 0.08);
    ctx.lineTo(cx - r * 0.18, cy + r);
    ctx.lineTo(cx + r * 0.58, cy - r * 0.08);
    ctx.lineTo(cx - r * 0.02, cy - r * 0.08);
    ctx.closePath();
    ctx.fill();
  } else if (icon === "video" || icon === "play") {
    roundRectPath(ctx, cx - r * 0.9, cy - r * 0.65, r * 1.8, r * 1.3, r * 0.25);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.22, cy - r * 0.32);
    ctx.lineTo(cx + r * 0.42, cy);
    ctx.lineTo(cx - r * 0.22, cy + r * 0.32);
    ctx.closePath();
    ctx.fill();
  } else if (icon === "image") {
    roundRectPath(ctx, cx - r * 0.85, cy - r * 0.72, r * 1.7, r * 1.44, r * 0.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - r * 0.3, cy - r * 0.22, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.68, cy + r * 0.48);
    ctx.lineTo(cx - r * 0.1, cy - r * 0.05);
    ctx.lineTo(cx + r * 0.24, cy + r * 0.26);
    ctx.lineTo(cx + r * 0.52, cy + r * 0.02);
    ctx.lineTo(cx + r * 0.72, cy + r * 0.48);
    ctx.stroke();
  } else if (icon === "doc" || icon === "text") {
    roundRectPath(ctx, cx - r * 0.72, cy - r * 0.86, r * 1.44, r * 1.72, r * 0.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.38, cy - r * 0.32); ctx.lineTo(cx + r * 0.38, cy - r * 0.32);
    ctx.moveTo(cx - r * 0.38, cy); ctx.lineTo(cx + r * 0.38, cy);
    ctx.moveTo(cx - r * 0.38, cy + r * 0.32); ctx.lineTo(cx + r * 0.14, cy + r * 0.32);
    ctx.stroke();
  } else {
    // Store/Cube node
    roundRectPath(ctx, cx - r * 0.72, cy - r * 0.72, r * 1.44, r * 1.44, r * 0.32);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---- 1. KINETIC CHECKLIST + SEGMENTED NEON BATTERY GAUGE (U01) ----
export function drawKineticChecklistGauge(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.52, 0.26);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const br = microBreathe(t, 0.5);

  const cardW = isPort ? stage.w * 0.94 : stage.w * 0.45;
  const cardH = isPort ? stage.h * 0.46 : Math.min(stage.h * 0.72, 470 * u);
  const cardX = isPort ? stage.x + (stage.w - cardW) * 0.5 : stage.x + stage.w * 0.03;
  const cardY = isPort ? stage.y + stage.h * 0.04 : stage.y + (stage.h - cardH) * 0.5;

  const pCard = easeOutBack(clamp01(env.localT / 0.46), 1.2);
  ctx.save();
  ctx.globalAlpha = env.alpha;
  ctx.translate(cardX + cardW * 0.5, cardY + cardH * 0.5 + br.floatY * 0.6);
  ctx.scale(0.88 + 0.12 * pCard, 0.88 + 0.12 * pCard);
  ctx.translate(-(cardX + cardW * 0.5), -(cardY + cardH * 0.5));

  // Dark rounded macOS-style panel
  ctx.shadowColor = "rgba(0,0,0,0.48)";
  ctx.shadowBlur = 32 * u;
  ctx.shadowOffsetY = 14 * u;
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 22 * u);
  ctx.fillStyle = pal.cardBg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = pal.cardBorder;
  ctx.lineWidth = 1.5 * u;
  ctx.stroke();

  // Traffic dots + header title
  const dotY = cardY + 26 * u;
  const dotColors = ["#FF5F56", "#FFBD2E", "#27C93F"];
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(cardX + (26 + i * 18) * u, dotY, 5.2 * u, 0, Math.PI * 2);
    ctx.fillStyle = dotColors[i];
    ctx.fill();
  }
  ctx.fillStyle = pal.textMuted;
  ctx.font = `600 ${Math.round(20 * u)}px "NotoSansSC", sans-serif`;
  ctx.textBaseline = "middle";
  ctx.fillText(item.listTitle || "任务清单", cardX + 88 * u, dotY);

  // Staggered checklist rows (Principle 5: Overlapping Action!)
  const rows = item.rows || [];
  const listTop = cardY + 62 * u;
  const rowGap = 14 * u;
  const rowH = Math.min(72 * u, (cardH - 84 * u - rowGap * Math.max(0, rows.length - 1)) / Math.max(1, rows.length));
  rows.forEach((row, idx) => {
    const rp = easeOutBack(staggerP(env.localT, idx + 1, 0.085, 0.36), 1.15);
    if (rp <= 0.01) return;
    const rx = cardX + 20 * u;
    const ry = listTop + idx * (rowH + rowGap) + (1 - clamp01(rp)) * 18 * u;
    const rw = cardW - 40 * u;
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(rp);
    roundRectPath(ctx, rx, ry, rw, rowH, 13 * u);
    ctx.fillStyle = row.highlight ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.045)";
    ctx.fill();
    ctx.strokeStyle = row.highlight ? pal.accent2 : "rgba(255,255,255,0.07)";
    ctx.lineWidth = 1.2 * u;
    ctx.stroke();

    // Small tag icon
    drawVectorIcon(ctx, row.icon || "doc", rx + 26 * u, ry + rowH * 0.5, 22 * u, row.highlight ? pal.accent2 : pal.accent3);

    // Row title + subtitle
    ctx.fillStyle = pal.textPrimary;
    fitText(ctx, row.title || "", rw * 0.45, 22 * u, px => `700 ${px}px "NotoSansSC", sans-serif`, 14 * u);
    ctx.fillText(row.title || "", rx + 52 * u, ry + rowH * 0.5);
    if (row.sub) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 ${Math.round(18 * u)}px "NotoSansSC", sans-serif`;
      ctx.fillText(row.sub, rx + rw * 0.50, ry + rowH * 0.5);
    }
    // Animated checkmark or coin icon on right
    const cp = staggerP(env.localT, idx + 2, 0.09, 0.32);
    if (row.coin) {
      drawCheckCircle(ctx, rx + rw - 28 * u, ry + rowH * 0.5, 14 * u, pal.accent2, null, pal.inkDark, cp);
    } else {
      drawCheckCircle(ctx, rx + rw - 28 * u, ry + rowH * 0.5, 14 * u, "rgba(255,255,255,0.12)", "rgba(255,255,255,0.28)", pal.accent, cp);
    }
    ctx.restore();
  });
  ctx.restore();

  // Right / Bottom: Segmented Neon-Green Battery / Growth Gauge (supports >100% overflow!)
  const gX = isPort ? stage.x + stage.w * 0.06 : cardX + cardW + stage.w * 0.06;
  const gW = isPort ? stage.w * 0.88 : stage.w * 0.41;
  const gH = Math.round((isPort ? 104 : 112) * u);
  const gY = isPort ? cardY + cardH + 68 * u : cardY + cardH * 0.38;
  const gPop = easeOutBack(clamp01((env.localT - 0.18) / 0.44), 1.3);

  ctx.save();
  ctx.globalAlpha = env.alpha * clamp01(gPop);
  ctx.translate(gX + gW * 0.5, gY + gH * 0.5 - br.floatY * 0.5);
  ctx.scale(0.9 + 0.1 * gPop, 0.9 + 0.1 * gPop);
  ctx.translate(-(gX + gW * 0.5), -(gY + gH * 0.5));

  // Label above battery
  ctx.fillStyle = pal.textPrimary;
  ctx.font = `700 ${Math.round(28 * u)}px "NotoSansSC", sans-serif`;
  ctx.textBaseline = "bottom";
  ctx.fillText(item.gaugeTitle || "① 核心指标", gX, gY - 16 * u);

  // Battery shell (rounded thick white/light outline + terminal nub on right)
  const shellW = gW * 0.72;
  roundRectPath(ctx, gX, gY, shellW, gH, 16 * u);
  ctx.fillStyle = "rgba(18,20,25,0.92)";
  ctx.fill();
  ctx.lineWidth = 4.5 * u;
  ctx.strokeStyle = "#E9ECF2";
  ctx.stroke();

  // Battery positive terminal cap
  roundRectPath(ctx, gX + shellW + 4 * u, gY + gH * 0.30, 12 * u, gH * 0.40, 5 * u);
  ctx.fillStyle = "#E9ECF2";
  ctx.fill();

  // Segmented energy cells (can overflow past 100% for Principle 10 Exaggeration!)
  const targetPct = Number(item.gaugePercent ?? 60);
  const curPct = milestoneCount(clamp01((env.localT - 0.32) / 0.95), Number(item.gaugeStart ?? 0), targetPct);
  const baseCells = 5;
  const activeCells = (curPct / 100) * baseCells;
  const padIn = 10 * u;
  const cellGap = 7 * u;
  const cellW = (shellW - padIn * 2 - cellGap * (baseCells - 1)) / baseCells;
  const cellH = gH - padIn * 2;
  const totalDraw = Math.ceil(Math.min(activeCells, 8));

  for (let c = 0; c < totalDraw; c++) {
    const fillFrac = clamp01(activeCells - c);
    if (fillFrac <= 0.01) continue;
    const cx = gX + padIn + c * (cellW + cellGap);
    const cy = gY + padIn;
    const col = curPct < 25 ? pal.alert : curPct < 55 ? pal.accent2 : pal.accent;
    roundRectPath(ctx, cx, cy + cellH * (1 - fillFrac) * 0.15, cellW, cellH * (0.85 + 0.15 * fillFrac), 6 * u);
    ctx.fillStyle = col;
    ctx.fill();
    if (maskCtx) {
      paintMaskRect(maskCtx, cx, cy, cellW, cellH, 6 * u, env.alpha, 184, 0.72);
    }
  }

  // Rolling percentage number on right of battery
  ctx.fillStyle = targetPct >= 100 ? pal.accent : pal.textPrimary;
  ctx.font = `900 ${Math.round(44 * u)}px "Geom", "NotoSansSC", sans-serif`;
  ctx.textBaseline = "middle";
  ctx.fillText(`${Math.round(curPct)}%`, gX + shellW + 26 * u, gY + gH * 0.52);

  // Alert / Status pill below gauge
  if (item.alertLabel) {
    const ap = easeOutBack(clamp01((env.localT - 0.85) / 0.36), 1.35);
    if (ap > 0.02) {
      const py = gY + gH + 22 * u;
      ctx.font = `700 ${Math.round(22 * u)}px "NotoSansSC", sans-serif`;
      const tw = ctx.measureText(item.alertLabel).width + 44 * u;
      roundRectPath(ctx, gX, py, tw, 44 * u, 22 * u);
      ctx.fillStyle = item.alertTone === "positive" ? "rgba(82,229,104,0.16)" : "rgba(239,77,66,0.18)";
      ctx.fill();
      ctx.strokeStyle = item.alertTone === "positive" ? pal.accent : pal.alert;
      ctx.lineWidth = 1.6 * u;
      ctx.stroke();
      ctx.fillStyle = item.alertTone === "positive" ? pal.accent : "#FF8A80";
      ctx.fillText(item.alertLabel, gX + 22 * u, py + 23 * u);
    }
  }
  ctx.restore();
}

// ---- 2. HUB-AND-SPOKE MINDMAP WITH GLOWING CONNECTORS (U01) ----
export function drawHubSpokeMindmap(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.48, 0.25);
  if (!env.visible) return;
  const br = microBreathe(t, 1.2);
  const isPort = stage.h > stage.w * 1.05;
  const branches = item.branches || [];
  const n = Math.max(1, branches.length);

  const hubW = Math.round((isPort ? 164 : 186) * u);
  const hubH = Math.round((isPort ? 164 : 186) * u);
  const hubX = isPort ? stage.x + stage.w * 0.5 - hubW * 0.5 : stage.x + stage.w * 0.18;
  const hubY = isPort ? stage.y + stage.h * 0.10 : stage.y + (stage.h - hubH) * 0.5;

  const pHub = easeOutBack(clamp01(env.localT / 0.44), 1.35);

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Draw branches & glowing connector pills FIRST so they emerge cleanly from hub
  branches.forEach((b, idx) => {
    const bp = staggerP(env.localT, idx + 1, 0.11, 0.46);
    if (bp <= 0.01) return;
    const lineP = easeOutExpo(clamp01(bp / 0.65));
    const cardPop = easeOutBack(clamp01((bp - 0.22) / 0.78), 1.25);

    let bx, by, bw, bh;
    if (isPort) {
      bw = Math.min(stage.w * 0.29, 250 * u);
      bh = 128 * u;
      const totalW = n * bw + (n - 1) * 18 * u;
      bx = stage.x + (stage.w - totalW) * 0.5 + idx * (bw + 18 * u);
      by = hubY + hubH + 150 * u + (idx % 2 === 1 ? 18 * u : 0);
    } else {
      bw = Math.min(stage.w * 0.30, 340 * u);
      bh = 92 * u;
      const gapY = 26 * u;
      const totalH = n * bh + (n - 1) * gapY;
      bx = stage.x + stage.w * 0.60;
      by = stage.y + (stage.h - totalH) * 0.5 + idx * (bh + gapY);
    }

    // Curved connection path
    const x0 = isPort ? hubX + hubW * 0.5 : hubX + hubW;
    const y0 = isPort ? hubY + hubH : hubY + hubH * 0.5;
    const x1 = isPort ? bx + bw * 0.5 : bx;
    const y1 = isPort ? by : by + bh * 0.5;
    const mx = lerp(x0, x1, 0.5);
    const my = lerp(y0, y1, 0.5);

    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 2.4 * u;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    const steps = 20;
    for (let s = 1; s <= steps; s++) {
      const f = (s / steps) * lineP;
      const omt = 1 - f;
      const cpx = isPort ? x0 : mx;
      const cpy = isPort ? my : y0;
      const px = omt * omt * x0 + 2 * omt * f * cpx + f * f * x1;
      const py = omt * omt * y0 + 2 * omt * f * cpy + f * f * y1;
      ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Glowing yellow/accent connector pill midway
    if (b.linkLabel && lineP > 0.45) {
      const lp = easeOutBack(clamp01((lineP - 0.45) / 0.55), 1.3);
      ctx.font = `700 ${Math.round(17 * u)}px "NotoSansSC", sans-serif`;
      const lw = ctx.measureText(b.linkLabel).width + 26 * u;
      const lh = 32 * u;
      const px = lerp(x0, x1, 0.48) - lw * 0.5;
      const py = lerp(y0, y1, 0.48) - lh * 0.5;
      ctx.save();
      ctx.translate(px + lw * 0.5, py + lh * 0.5);
      ctx.scale(lp, lp);
      roundRectPath(ctx, -lw * 0.5, -lh * 0.5, lw, lh, 16 * u);
      ctx.fillStyle = pal.accent2;
      ctx.fill();
      ctx.fillStyle = pal.inkDark;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(b.linkLabel, 0, 1 * u);
      ctx.restore();
      if (maskCtx) paintMaskRect(maskCtx, px, py, lw, lh, 16 * u, env.alpha * lp, 184, 0.55);
    }

    // Satellite branch card
    if (cardPop > 0.02) {
      ctx.save();
      ctx.globalAlpha = env.alpha * clamp01(cardPop);
      ctx.translate(bx + bw * 0.5, by + bh * 0.5 + Math.sin(t * 1.7 + idx) * 2.5 * u);
      ctx.scale(0.86 + 0.14 * cardPop, 0.86 + 0.14 * cardPop);
      roundRectPath(ctx, -bw * 0.5, -bh * 0.5, bw, bh, 18 * u);
      ctx.fillStyle = pal.cardBg;
      ctx.fill();
      ctx.strokeStyle = pal.cardBorder;
      ctx.lineWidth = 1.5 * u;
      ctx.stroke();
      drawVectorIcon(ctx, b.icon || "spark", isPort ? 0 : -bw * 0.32, isPort ? -bh * 0.18 : 0, 34 * u, pal.accent3);
      ctx.fillStyle = pal.textPrimary;
      ctx.textAlign = isPort ? "center" : "left";
      ctx.textBaseline = "middle";
      fitText(ctx, b.title || "", isPort ? bw * 0.86 : bw * 0.58, 25 * u, px => `700 ${px}px "NotoSansSC", sans-serif`, 15 * u);
      ctx.fillText(b.title || "", isPort ? 0 : -bw * 0.14, isPort ? bh * 0.22 : (b.sub ? -10 * u : 0));
      if (b.sub && !isPort) {
        ctx.fillStyle = pal.textMuted;
        ctx.font = `500 ${Math.round(16 * u)}px "NotoSansSC", sans-serif`;
        ctx.fillText(b.sub, -bw * 0.14, 18 * u);
      }
      ctx.restore();
    }
    ctx.restore();
  });

  // Center Hub Card (high contrast crisp white/light card like Video 1 [3]!)
  ctx.save();
  ctx.translate(hubX + hubW * 0.5, hubY + hubH * 0.5 + br.floatY * 0.5);
  ctx.scale(0.82 + 0.18 * pHub, 0.82 + 0.18 * pHub);
  ctx.shadowColor = "rgba(0,0,0,0.52)";
  ctx.shadowBlur = 36 * u;
  ctx.shadowOffsetY = 14 * u;
  roundRectPath(ctx, -hubW * 0.5, -hubH * 0.5, hubW, hubH, 32 * u);
  ctx.fillStyle = "#FAFBF9";
  ctx.fill();
  ctx.shadowColor = "transparent";
  drawVectorIcon(ctx, item.hubIcon || "spark", 0, -18 * u, 68 * u, pal.inkDark);
  ctx.fillStyle = pal.inkDark;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  fitText(ctx, item.hubTitle || "核心载体", hubW * 0.84, 24 * u, px => `800 ${px}px "NotoSansSC", sans-serif`, 15 * u);
  ctx.fillText(item.hubTitle || "核心载体", 0, hubH * 0.28);
  ctx.restore();
  ctx.restore();
}

// ---- 3. TIERED GOLD RANKING BARS (U01) ----
export function drawTieredGoldBars(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.45, 0.26);
  if (!env.visible) return;
  const tiers = item.tiers || [];
  const n = Math.max(1, tiers.length);
  const isPort = stage.h > stage.w * 1.05;

  const panelW = isPort ? stage.w * 0.94 : stage.w * 0.72;
  const startX = stage.x + (stage.w - panelW) * (isPort ? 0.5 : 0.68);
  const barH = Math.round((isPort ? 78 : 88) * u);
  const gap = Math.round(18 * u);
  const totalH = n * barH + (n - 1) * gap;
  const startY = stage.y + (stage.h - totalH) * 0.54;

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Optional red/gold tilted top callout tag (like "名额有限·按排名")
  if (item.headerBadge) {
    const bp = easeOutBack(clamp01(env.localT / 0.36), 1.4);
    ctx.save();
    ctx.translate(startX + panelW * 0.5, startY - 46 * u);
    ctx.rotate(-0.045);
    ctx.scale(bp, bp);
    ctx.font = `800 ${Math.round(24 * u)}px "NotoSansSC", sans-serif`;
    const bw = ctx.measureText(item.headerBadge).width + 44 * u;
    roundRectPath(ctx, -bw * 0.5, -24 * u, bw, 48 * u, 10 * u);
    ctx.fillStyle = pal.alert;
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(item.headerBadge, 0, 1 * u);
    ctx.restore();
  }

  tiers.forEach((tier, idx) => {
    const revIdx = n - 1 - idx; // bottom-up kinetic cascade!
    const tp = easeOutBack(staggerP(env.localT, revIdx, 0.095, 0.44), 1.18);
    if (tp <= 0.01) return;
    const widthFactor = 0.80 + (idx / Math.max(1, n - 1)) * 0.20;
    const bw = panelW * widthFactor * clamp01(tp * 0.95 + 0.05);
    const bx = startX + (panelW - bw) * 0.0;
    const by = startY + idx * (barH + gap);

    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(tp);
    ctx.shadowColor = "rgba(0,0,0,0.38)";
    ctx.shadowBlur = 22 * u;
    ctx.shadowOffsetY = 8 * u;
    roundRectPath(ctx, bx, by, bw, barH, 16 * u);
    ctx.fillStyle = tier.color || pal.accent2;
    ctx.fill();
    ctx.shadowColor = "transparent";

    // Dark circular index badge on left
    const cr = 20 * u;
    ctx.beginPath();
    ctx.arc(bx + 36 * u, by + barH * 0.5, cr, 0, Math.PI * 2);
    ctx.fillStyle = pal.inkDark;
    ctx.fill();
    ctx.fillStyle = tier.color || pal.accent2;
    ctx.font = `900 ${Math.round(22 * u)}px "Geom", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(tier.rank ?? (n - idx)), bx + 36 * u, by + barH * 0.52);

    // Condition label
    ctx.fillStyle = pal.inkDark;
    ctx.textAlign = "left";
    fitText(ctx, tier.label || "", bw * 0.52, 24 * u, px => `700 ${px}px "NotoSansSC", sans-serif`, 14 * u);
    ctx.fillText(tier.label || "", bx + 70 * u, by + barH * 0.52);

    // Big bold metric value on right
    ctx.textAlign = "right";
    fitText(ctx, tier.metric || "", bw * 0.34, 34 * u, px => `900 ${px}px "Geom", "NotoSansSC", sans-serif`, 18 * u);
    ctx.fillText(tier.metric || "", bx + bw - 26 * u, by + barH * 0.52);
    ctx.restore();
    if (maskCtx) paintMaskRect(maskCtx, bx, by, bw, barH, 16 * u, env.alpha * tp, 184, 0.25);
  });
  ctx.restore();
}

// ---- 4. HERO METRIC + 3-COL HIGHLIGHT HEADER + SYNCED CARD MATRIX (U02) ----
export function drawHeroMetricMatrix(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.42, 0.24);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const pad = 26 * u;

  // Browser enclosure expands around matrix cleanly at t > 1.6s (exact U02 8fps discovery!)
  const wrapP = easeOutExpo(clamp01((env.localT - Number(item.wrapAt ?? 1.55)) / 0.36));
  const bx = stage.x + 10 * u;
  const by = stage.y + (isPort ? stage.h * 0.04 : stage.h * 0.10);
  const bw = stage.w - 20 * u;
  const bh = Math.min(stage.h * (isPort ? 0.88 : 0.80), 620 * u);

  ctx.save();
  ctx.globalAlpha = env.alpha;

  if (wrapP > 0.02) {
    ctx.save();
    ctx.globalAlpha = env.alpha * wrapP;
    roundRectPath(ctx, bx, by, bw, bh, 22 * u);
    ctx.fillStyle = "rgba(18,20,26,0.90)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1.6 * u;
    ctx.stroke();
    // Top window header bar
    roundRectPath(ctx, bx, by, bw, 42 * u, 22 * u);
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fill();
    ctx.fillStyle = pal.textMuted;
    ctx.font = `600 ${Math.round(16 * u)}px "NotoSansSC", sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillText(item.windowTitle || "PLATFORM // HUB", bx + 24 * u, by + 21 * u);
    ctx.restore();
  }

  const innerX = bx + pad;
  const innerY = by + 56 * u;
  const innerW = bw - pad * 2;

  // Giant dynamic rolling counter synced frame-for-frame with cards below!
  const startNum = Number(item.countStart ?? 3);
  const endNum = Number(item.countEnd ?? 16);
  const countP = clamp01((env.localT - 0.25) / 0.92);
  const curNum = Math.round(milestoneCount(countP, startNum, endNum));

  ctx.fillStyle = pal.textPrimary;
  ctx.font = `900 ${Math.round((isPort ? 78 : 88) * u)}px "Geom", "NanoHeavy", sans-serif`;
  ctx.textBaseline = "alphabetic";
  const numStr = String(curNum);
  ctx.fillText(numStr, innerX, innerY + 66 * u);
  const numW = ctx.measureText(numStr).width;

  ctx.fillStyle = pal.textPrimary;
  ctx.font = `700 ${Math.round((isPort ? 28 : 34) * u)}px "NotoSansSC", sans-serif`;
  ctx.fillText(item.countSuffix || "个核心能力模块", innerX + numW + 14 * u, innerY + 62 * u);

  // 3 colored left-border featured headers
  const headers = item.featured || [];
  const hColors = [pal.accent3, pal.accentMint, pal.accent4];
  const hY = innerY + 92 * u;
  const hCols = isPort ? Math.min(2, headers.length) : Math.max(1, headers.length);
  const hGap = 16 * u;
  const hW = (innerW - hGap * (hCols - 1)) / hCols;
  const hH = 74 * u;

  headers.slice(0, hCols).forEach((hd, i) => {
    const hp = easeOutBack(staggerP(env.localT, i, 0.08, 0.36), 1.2);
    if (hp <= 0.01) return;
    const hx = innerX + i * (hW + hGap);
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(hp);
    roundRectPath(ctx, hx, hY, hW, hH, 12 * u);
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fill();
    // Colored left accent stripe
    roundRectPath(ctx, hx, hY + 10 * u, 4.5 * u, hH - 20 * u, 3 * u);
    ctx.fillStyle = hd.color || hColors[i % hColors.length];
    ctx.fill();
    ctx.fillStyle = pal.textPrimary;
    fitText(ctx, hd.title || "", hW - 28 * u, 21 * u, px => `700 ${px}px "Geom", "NotoSansSC", sans-serif`, 13 * u);
    ctx.textBaseline = "top";
    ctx.fillText(hd.title || "", hx + 18 * u, hY + 14 * u);
    ctx.fillStyle = hd.color || hColors[i % hColors.length];
    ctx.font = `600 ${Math.round(15 * u)}px "NotoSansSC", sans-serif`;
    ctx.fillText(hd.sub || "", hx + 18 * u, hY + 44 * u);
    ctx.restore();
    if (maskCtx) paintMaskRect(maskCtx, hx, hY, 6 * u, hH, 3 * u, env.alpha * hp, 184, 0.6);
  });

  // Synced mini-module card grid below (exact count = endNum - startNum!)
  const extraCount = Math.max(0, endNum - startNum);
  const visibleExtras = Math.max(0, curNum - startNum);
  const cols = isPort ? 3 : 5;
  const gGap = 12 * u;
  const gCellW = (innerW - gGap * (cols - 1)) / cols;
  const gCellH = 48 * u;
  const gridY = hY + hH + 22 * u;

  for (let i = 0; i < extraCount; i++) {
    if (i >= visibleExtras) continue;
    const r = Math.floor(i / cols);
    const c = i % cols;
    const gx = innerX + c * (gCellW + gGap);
    const gy = gridY + r * (gCellH + gGap);
    if (gy + gCellH > by + bh - 16 * u) break;
    const cp = easeOutBack(clamp01((env.localT - 0.25 - (i / Math.max(1, extraCount)) * 0.78) / 0.24), 1.3);
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(cp) * 0.90;
    ctx.translate(gx + gCellW * 0.5, gy + gCellH * 0.5);
    ctx.scale(0.8 + 0.2 * cp, 0.8 + 0.2 * cp);
    roundRectPath(ctx, -gCellW * 0.5, -gCellH * 0.5, gCellW, gCellH, 10 * u);
    ctx.fillStyle = "#20232C";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1.2 * u;
    ctx.stroke();
    // Minimal icon bar + pill line
    ctx.fillStyle = "rgba(255,255,255,0.28)";
    roundRectPath(ctx, -gCellW * 0.42, -9 * u, 18 * u, 18 * u, 5 * u);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.18)";
    roundRectPath(ctx, -gCellW * 0.42 + 26 * u, -4 * u, gCellW * 0.48, 8 * u, 4 * u);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

// ---- 5. FOCUS-ZOOM KANBAN LIST (U02 — camera pans & zooms onto highlighted row!) ----
export function drawFocusZoomKanban(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.46, 0.26);
  if (!env.visible) return;
  const rows = item.rows || [];
  const activeIdx = Number(item.activeIndex ?? Math.max(0, rows.length - 1));
  const zoomP = easeInOutQuint(clamp01((env.localT - 0.45) / 0.72));
  const scale = lerp(1.0, Number(item.zoomScale ?? 1.14), zoomP);

  const bw = Math.min(stage.w * 0.90, 860 * u);
  const rowH = Math.round(104 * u);
  const gap = 14 * u;
  const bh = rows.length * rowH + (rows.length - 1) * gap + 48 * u;
  const bx = stage.x + (stage.w - bw) * 0.44;
  const by = stage.y + (stage.h - bh) * 0.5;
  const focusY = by + 24 * u + activeIdx * (rowH + gap) + rowH * 0.5;
  const targetPanY = lerp(0, (stage.y + stage.h * 0.52 - focusY) * 0.65, zoomP);

  ctx.save();
  ctx.globalAlpha = env.alpha;
  ctx.translate(stage.x + stage.w * 0.5, stage.y + stage.h * 0.5);
  ctx.scale(scale, scale);
  ctx.translate(-(stage.x + stage.w * 0.5), -(stage.y + stage.h * 0.5) + targetPanY);

  roundRectPath(ctx, bx, by, bw, bh, 24 * u);
  ctx.fillStyle = pal.cardBg;
  ctx.fill();
  ctx.strokeStyle = pal.cardBorder;
  ctx.lineWidth = 1.6 * u;
  ctx.stroke();

  rows.forEach((row, idx) => {
    const isAct = idx === activeIdx;
    const rx = bx + 24 * u;
    const ry = by + 24 * u + idx * (rowH + gap);
    const rw = bw - 48 * u;
    const dim = isAct ? 1.0 : lerp(0.85, 0.34, zoomP);
    ctx.save();
    ctx.globalAlpha = env.alpha * dim;
    roundRectPath(ctx, rx, ry, rw, rowH, 16 * u);
    ctx.fillStyle = isAct ? "rgba(168,107,255,0.12)" : "rgba(255,255,255,0.035)";
    ctx.fill();
    ctx.strokeStyle = isAct ? (item.focusColor || pal.accent4) : "rgba(255,255,255,0.07)";
    ctx.lineWidth = isAct ? 2.6 * u : 1.2 * u;
    ctx.stroke();

    drawVectorIcon(ctx, row.icon || "bar", rx + 36 * u, ry + rowH * 0.5, 30 * u, isAct ? (item.focusColor || pal.accent4) : pal.textMuted);

    ctx.fillStyle = pal.textPrimary;
    ctx.textBaseline = "top";
    fitText(ctx, row.title || "", rw * 0.62, 26 * u, px => `700 ${px}px "Geom", "NotoSansSC", sans-serif`, 16 * u);
    ctx.fillText(row.title || "", rx + 76 * u, ry + 20 * u);

    if (row.badge) {
      const tw = ctx.measureText(row.title || "").width;
      const bgx = rx + 88 * u + tw;
      ctx.font = `700 ${Math.round(14 * u)}px "NotoSansSC", sans-serif`;
      const bgw = ctx.measureText(row.badge).width + 18 * u;
      roundRectPath(ctx, bgx, ry + 22 * u, bgw, 26 * u, 6 * u);
      ctx.fillStyle = isAct ? "rgba(82,229,104,0.22)" : "rgba(255,255,255,0.10)";
      ctx.fill();
      ctx.fillStyle = isAct ? pal.accent : pal.textMuted;
      ctx.fillText(row.badge, bgx + 9 * u, ry + 27 * u);
    }

    ctx.fillStyle = pal.textMuted;
    ctx.font = `400 ${Math.round(17 * u)}px "NotoSansSC", sans-serif`;
    ctx.fillText(row.desc || "", rx + 76 * u, ry + 58 * u);

    if (isAct && zoomP > 0.35) {
      drawCheckCircle(ctx, rx + rw - 38 * u, ry + rowH * 0.5, 16 * u, "rgba(255,255,255,0.10)", "#FFFFFF", "#FFFFFF", clamp01((zoomP - 0.35) / 0.5));
      if (maskCtx) paintMaskRect(maskCtx, rx, ry, rw, rowH, 16 * u, env.alpha * zoomP, 184, 0.55);
    }
    ctx.restore();
  });
  ctx.restore();
}

// ---- 6. 3-COLUMN CAPABILITY MATRIX (U02) ----
export function drawThreeColCapability(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.50, 0.25);
  if (!env.visible) return;
  const cols = item.columns || [];
  const n = Math.max(1, cols.length);
  const isPort = stage.h > stage.w * 1.05;
  const activeCol = item.activeIndex ?? 0;
  const spotP = easeInOutCubic(clamp01((env.localT - 0.55) / 0.45));
  const defaultCols = [pal.accent3, pal.accent4, pal.accentMint];

  ctx.save();
  ctx.globalAlpha = env.alpha;

  if (isPort) {
    // Portrait reflow: stacked sleek horizontal capability cards!
    const gap = 16 * u;
    const ch = Math.min(185 * u, (stage.h - gap * (n - 1) - 24 * u) / n);
    const cw = stage.w * 0.94;
    const startX = stage.x + (stage.w - cw) * 0.5;
    const startY = stage.y + (stage.h - (n * ch + (n - 1) * gap)) * 0.5;
    cols.forEach((col, i) => {
      const cp = easeOutBack(staggerP(env.localT, i, 0.10, 0.42), 1.18);
      if (cp <= 0.01) return;
      const cy = startY + i * (ch + gap);
      const dim = (activeCol < 0 || i === activeCol) ? 1.0 : lerp(0.9, 0.42, spotP);
      const ac = col.color || defaultCols[i % defaultCols.length];
      ctx.save();
      ctx.globalAlpha = env.alpha * dim * clamp01(cp);
      roundRectPath(ctx, startX, cy, cw, ch, 20 * u);
      ctx.fillStyle = pal.cardBg;
      ctx.fill();
      ctx.strokeStyle = i === activeCol ? ac : pal.cardBorder;
      ctx.lineWidth = i === activeCol ? 2.6 * u : 1.4 * u;
      ctx.stroke();
      // Left ribbon stripe
      roundRectPath(ctx, startX, cy, 14 * u, ch, 20 * u);
      ctx.fillStyle = ac;
      ctx.fill();
      ctx.fillStyle = pal.textPrimary;
      ctx.font = `900 ${Math.round(36 * u)}px "NotoSansSC", sans-serif`;
      ctx.textBaseline = "top";
      ctx.fillText(col.title || "", startX + 34 * u, cy + 22 * u);
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 ${Math.round(18 * u)}px "NotoSansSC", sans-serif`;
      ctx.fillText(col.sub || "", startX + 34 * u, cy + 72 * u);
      // Tag pill on top-right
      if (col.tag) {
        ctx.font = `700 ${Math.round(16 * u)}px "NotoSansSC", sans-serif`;
        const tw = ctx.measureText(col.tag).width + 26 * u;
        roundRectPath(ctx, startX + cw - tw - 22 * u, cy + 24 * u, tw, 34 * u, 17 * u);
        ctx.fillStyle = "#F4F5F8";
        ctx.fill();
        ctx.fillStyle = pal.inkDark;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(col.tag, startX + cw - tw * 0.5 - 22 * u, cy + 41 * u);
      }
      // Bottom badge bar
      roundRectPath(ctx, startX + 34 * u, cy + ch - 48 * u, cw - 58 * u, 32 * u, 10 * u);
      ctx.fillStyle = ac;
      ctx.fill();
      ctx.fillStyle = pal.inkDark;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `800 ${Math.round(17 * u)}px "Geom", "NotoSansSC", sans-serif`;
      ctx.fillText(col.footer || "", startX + 48 * u, cy + ch - 32 * u);
      ctx.restore();
    });
  } else {
    const gap = 22 * u;
    const cw = (stage.w - gap * (n - 1)) / n;
    const ch = Math.min(stage.h * 0.74, 520 * u);
    const startY = stage.y + (stage.h - ch) * 0.44;
    cols.forEach((col, i) => {
      const cp = easeOutBack(staggerP(env.localT, i, 0.10, 0.45), 1.2);
      if (cp <= 0.01) return;
      const cx = stage.x + i * (cw + gap);
      const dim = (activeCol < 0 || i === activeCol) ? 1.0 : lerp(0.92, 0.40, spotP);
      const ac = col.color || defaultCols[i % defaultCols.length];

      ctx.save();
      ctx.globalAlpha = env.alpha * dim * clamp01(cp);
      ctx.translate(cx + cw * 0.5, startY + ch * 0.5 + (1 - clamp01(cp)) * 28 * u);
      ctx.scale(i === activeCol ? lerp(1.0, 1.03, spotP) : 1.0, i === activeCol ? lerp(1.0, 1.03, spotP) : 1.0);
      roundRectPath(ctx, -cw * 0.5, -ch * 0.5, cw, ch, 22 * u);
      ctx.fillStyle = pal.cardBg;
      ctx.fill();
      ctx.strokeStyle = i === activeCol ? ac : pal.cardBorder;
      ctx.lineWidth = i === activeCol ? 2.6 * u : 1.4 * u;
      ctx.stroke();

      // Header title + pill tag
      ctx.fillStyle = pal.textPrimary;
      ctx.font = `900 ${Math.round(38 * u)}px "NotoSansSC", sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(col.title || "", -cw * 0.5 + 24 * u, -ch * 0.5 + 24 * u);
      if (col.tag) {
        ctx.font = `700 ${Math.round(17 * u)}px "NotoSansSC", sans-serif`;
        const tw = ctx.measureText(col.tag).width + 26 * u;
        roundRectPath(ctx, cw * 0.5 - tw - 22 * u, -ch * 0.5 + 28 * u, tw, 34 * u, 17 * u);
        ctx.fillStyle = "#F4F5F8";
        ctx.fill();
        ctx.fillStyle = pal.inkDark;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(col.tag, cw * 0.5 - tw * 0.5 - 22 * u, -ch * 0.5 + 45 * u);
      }
      ctx.fillStyle = pal.textMuted;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `500 ${Math.round(18 * u)}px "NotoSansSC", sans-serif`;
      ctx.fillText(col.sub || "", -cw * 0.5 + 24 * u, -ch * 0.5 + 78 * u);

      // Visual showcase box inside column
      const vx = -cw * 0.5 + 22 * u;
      const vy = -ch * 0.5 + 122 * u;
      const vw = cw - 44 * u;
      const vh = ch - 196 * u;
      roundRectPath(ctx, vx, vy, vw, vh, 14 * u);
      ctx.fillStyle = "rgba(255,255,255,0.04)";
      ctx.fill();
      ctx.strokeStyle = ac;
      ctx.lineWidth = 2.0 * u;
      ctx.stroke();

      // Procedural rich mini visualization inside showcase frame
      drawVectorIcon(ctx, col.icon || "video", 0, vy + vh * 0.46, 76 * u, ac);
      if (col.metricBadge) {
        ctx.fillStyle = pal.textPrimary;
        ctx.textAlign = "center";
        ctx.font = `800 ${Math.round(22 * u)}px "Geom", "NotoSansSC", sans-serif`;
        ctx.fillText(col.metricBadge, 0, vy + vh * 0.78);
      }

      // Colored bottom title ribbon (exact U02 signature!)
      roundRectPath(ctx, vx, vy + vh + 10 * u, vw, 44 * u, 10 * u);
      ctx.fillStyle = ac;
      ctx.fill();
      ctx.fillStyle = pal.inkDark;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `800 ${Math.round(20 * u)}px "Geom", "NotoSansSC", sans-serif`;
      ctx.fillText(col.footer || "", vx + 16 * u, vy + vh + 32 * u);
      ctx.restore();
      if (maskCtx && i === activeCol) paintMaskRect(maskCtx, cx, startY, cw, ch, 22 * u, env.alpha * cp, 184, 0.35);
    });
  }
  ctx.restore();
}

// ---- 7. TACTILE STICKY-NOTE PAPER BOARD (U03 — taped notes + highlighter + analog clock + stamp) ----
export function drawStickyNoteBoard(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.48, 0.25);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const notes = item.notes || [];
  const paper = pal.cardBg || "#F8F5EC";
  const tape = pal.tapeColor || "rgba(224,212,156,0.82)";
  const hiCol = pal.highlighter || "#F4DC64";
  const ink = pal.inkDark || "#18181A";

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Left / Top column: Taped slightly tilted sticky notes!
  const noteW = isPort ? stage.w * 0.86 : stage.w * 0.40;
  const noteH = Math.round((isPort ? 76 : 86) * u);
  const gapY = Math.round(22 * u);
  const startX = isPort ? stage.x + (stage.w - noteW) * 0.5 : stage.x + stage.w * 0.05;
  const startY = isPort ? stage.y + stage.h * 0.05 : stage.y + stage.h * 0.14;

  notes.forEach((nt, i) => {
    const np = easeOutBack(staggerP(env.localT, i, 0.12, 0.40), 1.22);
    if (np <= 0.01) return;
    const ny = startY + i * (noteH + gapY);
    const tilt = ((i % 2 === 0 ? -1 : 1) * 0.022);
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(np);
    ctx.translate(startX + noteW * 0.5, ny + noteH * 0.5);
    ctx.rotate(tilt);
    ctx.scale(1.08 - 0.08 * clamp01(np), 1.08 - 0.08 * clamp01(np)); // "slap down onto desk" tactile feel!
    ctx.shadowColor = "rgba(24,24,26,0.16)";
    ctx.shadowBlur = 18 * u;
    ctx.shadowOffsetY = 8 * u;
    ctx.fillStyle = paper;
    ctx.fillRect(-noteW * 0.5, -noteH * 0.5, noteW, noteH);
    ctx.shadowColor = "transparent";

    // Translucent masking tape at top-center
    ctx.save();
    ctx.rotate(-tilt * 1.4);
    ctx.fillStyle = tape;
    ctx.fillRect(-36 * u, -noteH * 0.5 - 10 * u, 72 * u, 22 * u);
    ctx.restore();

    // Index badge + text
    ctx.fillStyle = "#D63A2E";
    ctx.font = `700 ${Math.round(18 * u)}px "Geom", sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(String(i + 1).padStart(2, "0"), -noteW * 0.5 + 22 * u, 2 * u);

    ctx.fillStyle = ink;
    fitText(ctx, nt.text || nt, noteW - 88 * u, 30 * u, px => `800 ${px}px "NotoSansSC", sans-serif`, 16 * u);
    ctx.fillText(nt.text || nt, -noteW * 0.5 + 62 * u, 2 * u);
    ctx.restore();
  });

  // Right / Middle: Spinning Analog Clock / Stopwatch Card OR Arrow Flow Diagram
  if (item.clockLabel || item.showClock) {
    const cp = easeOutBack(clamp01((env.localT - 0.28) / 0.45), 1.2);
    const cr = Math.round((isPort ? 78 : 112) * u);
    const cx = isPort ? stage.x + stage.w * 0.5 : stage.x + stage.w * 0.72;
    const cy = isPort ? startY + notes.length * (noteH + gapY) + cr + 24 * u : stage.y + stage.h * 0.38;

    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(cp);
    ctx.translate(cx, cy);
    ctx.scale(0.84 + 0.16 * cp, 0.84 + 0.16 * cp);
    ctx.beginPath();
    ctx.arc(0, 0, cr, 0, Math.PI * 2);
    ctx.fillStyle = "#FAF8F2";
    ctx.fill();
    ctx.lineWidth = 3.2 * u;
    ctx.strokeStyle = ink;
    ctx.stroke();

    // 12 tick marks
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * cr * 0.84, Math.sin(a) * cr * 0.84);
      ctx.lineTo(Math.cos(a) * cr * 0.94, Math.sin(a) * cr * 0.94);
      ctx.lineWidth = (k % 3 === 0 ? 3 : 1.5) * u;
      ctx.stroke();
    }
    // Animated hands (fast spin then settle — Principle 6 Slow In/Out!)
    const spin = easeOutExpo(clamp01((env.localT - 0.35) / 1.45));
    const minAngle = -Math.PI * 0.5 + spin * Math.PI * 4.0;
    const hrAngle = -Math.PI * 0.5 + spin * Math.PI * 0.65;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4.5 * u;
    ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(hrAngle) * cr * 0.52, Math.sin(hrAngle) * cr * 0.52); ctx.stroke();
    ctx.lineWidth = 3.0 * u;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(minAngle) * cr * 0.76, Math.sin(minAngle) * cr * 0.76); ctx.stroke();
    ctx.strokeStyle = "#D63A2E";
    ctx.lineWidth = 2.0 * u;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(minAngle * 1.4) * cr * 0.82, Math.sin(minAngle * 1.4) * cr * 0.82); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 5.5 * u, 0, Math.PI * 2); ctx.fillStyle = ink; ctx.fill();

    // Digital readout below clock
    if (item.clockLabel) {
      ctx.fillStyle = ink;
      ctx.font = `900 ${Math.round(32 * u)}px "Geom", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(item.clockLabel, 0, cr + 16 * u);
    }
    ctx.restore();
  }

  // Bottom Hero Summary Note with animated yellow highlighter sweep!
  if (item.conclusion) {
    const bp = easeOutBack(clamp01((env.localT - 0.55) / 0.42), 1.18);
    const hiP = easeOutExpo(clamp01((env.localT - 0.78) / 0.42));
    const cw = isPort ? stage.w * 0.88 : stage.w * 0.52;
    const ch = 84 * u;
    const cx = stage.x + (stage.w - cw) * (isPort ? 0.5 : 0.42);
    const cy = stage.y + stage.h - ch - 26 * u;

    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(bp);
    ctx.shadowColor = "rgba(24,24,26,0.14)";
    ctx.shadowBlur = 18 * u;
    ctx.shadowOffsetY = 6 * u;
    ctx.fillStyle = paper;
    ctx.fillRect(cx, cy, cw, ch);
    ctx.shadowColor = "transparent";

    // Highlighter yellow brush sweep behind text!
    ctx.font = `800 ${Math.round(34 * u)}px "NotoSansSC", sans-serif`;
    const tw = Math.min(cw - 48 * u, ctx.measureText(item.conclusion).width);
    const tx = cx + (cw - tw) * 0.5;
    ctx.fillStyle = hiCol;
    ctx.fillRect(tx - 8 * u, cy + ch * 0.48, (tw + 16 * u) * hiP, 26 * u);

    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitText(ctx, item.conclusion, cw - 40 * u, 34 * u, px => `800 ${px}px "NotoSansSC", sans-serif`, 18 * u);
    ctx.fillText(item.conclusion, cx + cw * 0.5, cy + ch * 0.52);
    ctx.restore();
  }

  // Optional Crimson Rubber Stamp Slam (Principle 10 Exaggeration + Squash!)
  if (item.stampText) {
    const sp = clamp01((env.localT - 0.95) / 0.28);
    if (sp > 0.01) {
      const sScale = lerp(1.55, 1.0, easeOutBack(sp, 1.1));
      const sx = stage.x + stage.w * (isPort ? 0.76 : 0.82);
      const sy = stage.y + stage.h * (isPort ? 0.16 : 0.20);
      ctx.save();
      ctx.globalAlpha = env.alpha * smoothstep(sp);
      ctx.translate(sx, sy);
      ctx.rotate(0.14);
      ctx.scale(sScale, sScale);
      ctx.font = `900 ${Math.round(24 * u)}px "NotoSansSC", sans-serif`;
      const sw = ctx.measureText(item.stampText).width + 32 * u;
      roundRectPath(ctx, -sw * 0.5, -26 * u, sw, 52 * u, 8 * u);
      ctx.fillStyle = "rgba(214,58,46,0.12)";
      ctx.fill();
      ctx.lineWidth = 3.2 * u;
      ctx.strokeStyle = "#D63A2E";
      ctx.stroke();
      ctx.fillStyle = "#D63A2E";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(item.stampText, 0, 1 * u);
      ctx.restore();
    }
  }
  ctx.restore();
}

// ---- 8. LIVE FLOATING STICKY NOTES + STEPPED BADGES OVER TALKING HEAD (U03) ----
export function drawLiveFloatingNotes(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.42, 0.24);
  if (!env.visible) return;
  const side = item.side || "left";
  const isPort = stage.h > stage.w * 1.05;
  const x0 = isPort ? stage.x + 12 * u : (side === "right" ? stage.x + stage.w * 0.56 : stage.x + 16 * u);
  const maxW = isPort ? stage.w * 0.86 : stage.w * 0.40;
  let curY = stage.y + (isPort ? 28 * u : stage.h * 0.14);
  const paper = "#F7F4EB";
  const ink = "#18181A";
  const tape = "rgba(224,212,156,0.85)";
  const gFront = 184; // Floats crisply IN FRONT of live speaker!

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Card 1: Headline note with highlighter sweep
  if (item.headline) {
    const p1 = easeOutBack(clamp01(env.localT / 0.38), 1.25);
    const hiP = easeOutExpo(clamp01((env.localT - 0.28) / 0.36));
    const nw = maxW;
    const nh = 74 * u;
    ctx.save();
    ctx.translate(x0 + nw * 0.5, curY + nh * 0.5);
    ctx.rotate(-0.018);
    ctx.scale(0.86 + 0.14 * p1, 0.86 + 0.14 * p1);
    ctx.shadowColor = "rgba(0,0,0,0.34)";
    ctx.shadowBlur = 24 * u;
    ctx.shadowOffsetY = 10 * u;
    ctx.fillStyle = paper;
    ctx.fillRect(-nw * 0.5, -nh * 0.5, nw, nh);
    ctx.shadowColor = "transparent";
    // Tape
    ctx.fillStyle = tape;
    ctx.fillRect(-30 * u, -nh * 0.5 - 8 * u, 60 * u, 18 * u);
    // Yellow highlight strip on right half of text
    ctx.fillStyle = "#F4DC64";
    ctx.fillRect(0, -14 * u, (nw * 0.44) * hiP, 30 * u);
    ctx.fillStyle = ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    fitText(ctx, item.headline, nw - 36 * u, 30 * u, px => `900 ${px}px "NotoSansSC", sans-serif`, 16 * u);
    ctx.fillText(item.headline, -nw * 0.5 + 20 * u, 2 * u);
    ctx.restore();
    paintMaskRect(maskCtx, x0 - 6 * u, curY - 10 * u, nw + 12 * u, nh + 18 * u, 4 * u, env.alpha * p1, gFront, 0);
    curY += nh + 24 * u;
  }

  // Row 2: Stepped 01 / 02 / 03 blocks (active tile highlighted crimson/white!)
  if (item.steps && item.steps.length) {
    const sz = 66 * u;
    const gap = 14 * u;
    const act = Number(item.activeStep ?? 0);
    item.steps.forEach((st, i) => {
      const sp = easeOutBack(staggerP(env.localT, i + 1, 0.08, 0.34), 1.3);
      if (sp <= 0.01) return;
      const sx = x0 + i * (sz + gap);
      ctx.save();
      ctx.globalAlpha = env.alpha * (i === act ? 1.0 : 0.65) * clamp01(sp);
      ctx.translate(sx + sz * 0.5, curY + sz * 0.5);
      ctx.scale(sp, sp);
      roundRectPath(ctx, -sz * 0.5, -sz * 0.5, sz, sz, 10 * u);
      ctx.fillStyle = i === act ? "#FFFFFF" : "rgba(255,255,255,0.72)";
      ctx.fill();
      if (i === act) {
        roundRectPath(ctx, -sz * 0.5, -sz * 0.5, sz, 18 * u, 8 * u);
        ctx.fillStyle = "#D63A2E";
        ctx.fill();
      }
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 ${Math.round(28 * u)}px "Geom", sans-serif`;
      ctx.fillText(st, 0, 7 * u);
      ctx.restore();
      paintMaskRect(maskCtx, sx, curY, sz, sz, 10 * u, env.alpha * sp, gFront, 0);
    });
    curY += sz + 24 * u;
  }

  // Card 3: Detail note with optional animated crimson strikethrough
  if (item.subNote) {
    const p3 = easeOutBack(clamp01((env.localT - 0.36) / 0.38), 1.2);
    const nw = maxW * 0.88;
    const nh = 96 * u;
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(p3);
    ctx.translate(x0 + nw * 0.5, curY + nh * 0.5);
    ctx.rotate(0.014);
    ctx.shadowColor = "rgba(0,0,0,0.32)";
    ctx.shadowBlur = 22 * u;
    ctx.shadowOffsetY = 8 * u;
    ctx.fillStyle = paper;
    ctx.fillRect(-nw * 0.5, -nh * 0.5, nw, nh);
    ctx.shadowColor = "transparent";
    ctx.fillStyle = "#6B675E";
    ctx.font = `600 ${Math.round(16 * u)}px "NotoSansSC", sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(item.subLabel || "核心改进", -nw * 0.5 + 20 * u, -nh * 0.5 + 14 * u);
    ctx.fillStyle = ink;
    fitText(ctx, item.subNote, nw - 36 * u, 28 * u, px => `900 ${px}px "NotoSansSC", sans-serif`, 16 * u);
    ctx.fillText(item.subNote, -nw * 0.5 + 20 * u, -nh * 0.5 + 46 * u);

    if (item.strike) {
      const strikeP = easeOutExpo(clamp01((env.localT - 0.88) / 0.34));
      ctx.strokeStyle = "#D63A2E";
      ctx.lineWidth = 4.2 * u;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-nw * 0.5 + 16 * u, 16 * u);
      ctx.lineTo(-nw * 0.5 + 16 * u + (nw - 36 * u) * strikeP, 12 * u);
      ctx.stroke();
    }
    ctx.restore();
    paintMaskRect(maskCtx, x0 - 6 * u, curY - 6 * u, nw + 12 * u, nh + 12 * u, 4 * u, env.alpha * p3, gFront, 0);
  }
  ctx.restore();
}

// ---- 9. TOKEN KEYCAP + AUDIO WAVEFORM + MULTI-TRACK TIMELINE (U04) ----
export function drawTokenWaveformTimeline(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.45, 0.25);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const ink = pal.inkDark || "#181A1F";
  const accent = pal.accent || "#F26430";
  const tokens = Array.from(String(item.tokens || "每个字都有精准时间"));

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Top-left step header with clean breathing room
  const topPad = 24 * u;
  ctx.fillStyle = accent;
  ctx.font = `800 ${Math.round(18 * u)}px "Geom", "NotoSansSC", sans-serif`;
  ctx.textBaseline = "top";
  ctx.fillText(item.stepTag || "02 // TIMELINE ENGINE", stage.x + 8 * u, stage.y + topPad);

  ctx.fillStyle = ink;
  fitText(ctx, item.headline || "逐字对齐时间轴", stage.w * 0.85, (isPort ? 44 : 50) * u, px => `900 ${px}px "NotoSansSC", sans-serif`, 24 * u);
  ctx.fillText(item.headline || "逐字对齐时间轴", stage.x + 8 * u, stage.y + topPad + 32 * u);

  // Keycap token blocks with active pulsing highlight
  const keySize = Math.round((isPort ? 52 : 58) * u);
  const keyGap = 10 * u;
  const perRow = Math.max(4, Math.floor((stage.w * (isPort ? 0.96 : 0.62)) / (keySize + keyGap)));
  const activeIdx = Math.floor((env.localT * 4.2) % Math.max(1, tokens.length));
  const keyStartY = stage.y + topPad + (isPort ? 110 : 122) * u;

  tokens.forEach((ch, i) => {
    const kp = easeOutBack(staggerP(env.localT, i, 0.032, 0.26), 1.3);
    if (kp <= 0.01) return;
    const r = Math.floor(i / perRow);
    const c = i % perRow;
    const kx = stage.x + 8 * u + c * (keySize + keyGap);
    const ky = keyStartY + r * (keySize + keyGap);
    const isAct = i === activeIdx;
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(kp);
    ctx.translate(kx + keySize * 0.5, ky + keySize * 0.5 + (isAct ? -5 * u : 0));
    ctx.scale(isAct ? 1.09 : 1.0, isAct ? 1.09 : 1.0);
    roundRectPath(ctx, -keySize * 0.5, -keySize * 0.5, keySize, keySize, 12 * u);
    ctx.fillStyle = isAct ? accent : "#1E222B";
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `800 ${Math.round(keySize * 0.46)}px "NotoSansSC", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ch, 0, 2 * u);
    ctx.restore();
  });

  // Live animated audio waveform card on right (or middle on portrait)
  const waveW = isPort ? stage.w * 0.94 : stage.w * 0.32;
  const waveH = 112 * u;
  const waveX = isPort ? stage.x + (stage.w - waveW) * 0.5 : stage.x + stage.w - waveW;
  const waveY = isPort ? keyStartY + (Math.ceil(tokens.length / perRow) * (keySize + keyGap)) + 20 * u : keyStartY + 12 * u;
  roundRectPath(ctx, waveX, waveY, waveW, waveH, 18 * u);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.strokeStyle = "rgba(24,26,31,0.10)";
  ctx.lineWidth = 1.4 * u;
  ctx.stroke();

  const bars = 28;
  const barStep = (waveW - 44 * u) / bars;
  for (let b = 0; b < bars; b++) {
    const phase = b * 0.45 + t * 6.0;
    const bh = (0.18 + 0.72 * Math.abs(Math.sin(phase) * Math.cos(b * 0.22 + t * 2.2))) * (waveH * 0.62);
    const bx = waveX + 22 * u + b * barStep;
    const isNear = Math.abs(b / bars - (activeIdx / Math.max(1, tokens.length))) < 0.12;
    ctx.fillStyle = isNear ? accent : "#9AA1AE";
    roundRectPath(ctx, bx, waveY + (waveH - bh) * 0.5, Math.max(3 * u, barStep * 0.52), bh, 3 * u);
    ctx.fill();
  }

  // Dark multi-track NLE timeline bar below (reserves bottom-right corner pocket on landscape for speaker PiP!)
  const tlW = isPort ? stage.w * 0.96 : stage.w * 0.80;
  const tlH = Math.round((isPort ? 186 : 196) * u);
  const tlX = isPort ? stage.x + (stage.w - tlW) * 0.5 : stage.x + 8 * u;
  const tlY = stage.y + stage.h - tlH - 12 * u;
  roundRectPath(ctx, tlX, tlY, tlW, tlH, 18 * u);
  ctx.fillStyle = "#161A23";
  ctx.fill();

  const tracks = item.tracks || [
    { label: "视频", color: "#3B82F6", clips: [[0.04, 0.34, "A-ROLL"], [0.40, 0.88, "B-ROLL 动效"]] },
    { label: "图文", color: accent, clips: [[0.14, 0.46, "核心看板"], [0.54, 0.92, "对比结论"]] },
    { label: "人物", color: "#10B981", clips: [[0.04, 0.94, "丝滑变形追踪轨"]] },
  ];
  const trH = (tlH - 42 * u) / tracks.length;
  tracks.forEach((tr, ti) => {
    const ty = tlY + 26 * u + ti * trH;
    ctx.fillStyle = "#8C95A6";
    ctx.font = `600 ${Math.round(15 * u)}px "NotoSansSC", sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(tr.label, tlX + 18 * u, ty + trH * 0.44);
    const trackX = tlX + 76 * u;
    const trackW = tlW - 96 * u;
    (tr.clips || []).forEach(([c0, c1, cl], ci) => {
      const cp = easeOutBack(staggerP(env.localT, ti * 2 + ci + 2, 0.08, 0.38), 1.15);
      if (cp <= 0.01) return;
      const cx = trackX + c0 * trackW;
      const cw = (c1 - c0) * trackW * clamp01(cp);
      roundRectPath(ctx, cx, ty + 6 * u, cw, trH - 14 * u, 8 * u);
      ctx.fillStyle = tr.color;
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.font = `700 ${Math.round(15 * u)}px "NotoSansSC", sans-serif`;
      ctx.fillText(cl, cx + 12 * u, ty + trH * 0.44);
    });
  });

  // Animated playhead scanning smoothly across timeline
  const phX = tlX + 76 * u + clamp01(env.localT / Math.max(1, item.end - item.start)) * (tlW - 96 * u);
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 2.4 * u;
  ctx.beginPath(); ctx.moveTo(phX, tlY + 12 * u); ctx.lineTo(phX, tlY + tlH - 10 * u); ctx.stroke();
  ctx.restore();
}

// ---- 10. LIVE FULLSCREEN TRANSLUCENT HUD DECK & ROADMAP (U01 + U05) ----
export function drawLiveGlassHudDeck(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.45, 0.26);
  if (!env.visible) return;
  const br = microBreathe(t, 0.4);
  const gGlass = 235; // Foreground frosted refracting glass!
  const gFront = 184;

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Optional top-left numbered roadmap HUD (like U01 [2]: ① 接单 / ② 短剧 / ③ 角色IP + mini bar)
  if (item.roadmap && item.roadmap.length) {
    const rx = stage.x + 14 * u;
    const ry = stage.y + 14 * u;
    const rw = Math.min(stage.w * 0.44, 340 * u);
    const rh = item.roadmap.length * 50 * u + 28 * u;
    roundRectPath(ctx, rx, ry, rw, rh, 16 * u);
    ctx.fillStyle = "rgba(18,22,28,0.68)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 1.4 * u;
    ctx.stroke();
    paintMaskRect(maskCtx, rx, ry, rw, rh, 16 * u, env.alpha * 0.92, gGlass, 0);

    item.roadmap.forEach((step, i) => {
      const sp = easeOutBack(staggerP(env.localT, i, 0.09, 0.36), 1.15);
      const isAct = i === Number(item.activeStep ?? item.roadmap.length - 1);
      const sy = ry + 16 * u + i * 50 * u;
      ctx.save();
      ctx.globalAlpha = env.alpha * (isAct ? 1.0 : 0.52) * clamp01(sp);
      if (isAct) {
        roundRectPath(ctx, rx + 12 * u, sy - 4 * u, rw - 24 * u, 42 * u, 10 * u);
        ctx.fillStyle = "rgba(82,229,104,0.16)";
        ctx.fill();
        ctx.strokeStyle = pal.accent;
        ctx.lineWidth = 1.4 * u;
        ctx.stroke();
      }
      ctx.fillStyle = isAct ? pal.accent : pal.textPrimary;
      ctx.font = `800 ${Math.round(20 * u)}px "NotoSansSC", sans-serif`;
      ctx.textBaseline = "middle";
      ctx.fillText(`0${i + 1}  ${step.title || step}`, rx + 26 * u, sy + 17 * u);
      ctx.restore();
    });
  }

  // Lower-chest / floating 3 wireframe translucent HUD cards (exact U05 [1] style!)
  if (item.cards && item.cards.length) {
    const n = item.cards.length;
    const isPort = stage.h > stage.w * 1.05;
    const gap = 18 * u;
    const cw = Math.min((stage.w - gap * (n - 1) - 36 * u) / n, 240 * u);
    const ch = Math.round((isPort ? 120 : 132) * u);
    const totalW = n * cw + (n - 1) * gap;
    const startX = stage.x + (stage.w - totalW) * 0.5;
    const cy = stage.y + stage.h - ch - (isPort ? 36 : 44) * u;

    item.cards.forEach((c, i) => {
      const cp = easeOutBack(staggerP(env.localT, i, 0.10, 0.38), 1.25);
      if (cp <= 0.01) return;
      const cx = startX + i * (cw + gap);
      const isAct = i === Number(item.activeCard ?? 0);
      ctx.save();
      ctx.globalAlpha = env.alpha * clamp01(cp);
      ctx.translate(cx + cw * 0.5, cy + ch * 0.5 + br.floatY * (i % 2 ? 0.5 : -0.5));
      ctx.scale(0.88 + 0.12 * cp, 0.88 + 0.12 * cp);

      roundRectPath(ctx, -cw * 0.5, -ch * 0.5, cw, ch, 16 * u);
      ctx.fillStyle = isAct ? "rgba(18,26,24,0.72)" : "rgba(18,20,26,0.58)";
      ctx.fill();
      ctx.setLineDash([6 * u, 4 * u]);
      ctx.strokeStyle = isAct ? pal.accent : "rgba(255,255,255,0.28)";
      ctx.lineWidth = isAct ? 2.2 * u : 1.4 * u;
      ctx.stroke();
      ctx.setLineDash([]);

      drawVectorIcon(ctx, c.icon || "doc", 0, -14 * u, 38 * u, isAct ? pal.accent : "#E4E8F0");
      ctx.fillStyle = pal.textPrimary;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `700 ${Math.round(18 * u)}px "NotoSansSC", sans-serif`;
      ctx.fillText(c.label || "", 0, ch * 0.28);

      // Glowing neon top pill badge on active card!
      if (isAct && c.badge) {
        ctx.font = `800 ${Math.round(16 * u)}px "NotoSansSC", sans-serif`;
        const bw = ctx.measureText(c.badge).width + 24 * u;
        roundRectPath(ctx, -bw * 0.5, -ch * 0.5 - 38 * u, bw, 30 * u, 15 * u);
        ctx.fillStyle = pal.accent;
        ctx.fill();
        ctx.fillStyle = pal.inkDark;
        ctx.fillText(c.badge, 0, -ch * 0.5 - 22 * u);
      }
      ctx.restore();
      paintMaskRect(maskCtx, cx, cy, cw, ch, 16 * u, env.alpha * cp, gGlass, isAct ? 0.45 : 0);
    });
  }
  ctx.restore();
}

// ---- 11. REFRACTING PIXEL-STYLE OPTICAL GLASS HUD OVER LIVE VIDEO (U05 [3] `REA`!) ----
export function drawRefractingPixelHud(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.48, 0.26);
  if (!env.visible) return;
  const br = microBreathe(t, 1.8);
  const isPort = stage.h > stage.w * 1.05;
  const side = item.side || "left";

  const w = Math.round((isPort ? stage.w * 0.48 : Math.min(stage.w * 0.36, 440 * u)));
  const h = Math.round((isPort ? 186 : 240) * u);
  const x = isPort ? (side === "left" ? stage.x + 14 * u : stage.x + stage.w - w - 14 * u) : (side === "right" ? stage.x + stage.w - w - 24 * u : stage.x + 24 * u);
  const y = isPort ? stage.y + 16 * u : stage.y + stage.h * 0.20;
  const pop = easeOutBack(clamp01(env.localT / 0.46), 1.3);

  ctx.save();
  ctx.globalAlpha = env.alpha * clamp01(pop);
  ctx.translate(x + w * 0.5, y + h * 0.5 + br.floatY * 0.8);
  ctx.scale(0.84 + 0.16 * pop, 0.84 + 0.16 * pop);

  // Translucent frosted lens panel (GPU compositor applies real pixel-grid optical distortion where G=235!)
  roundRectPath(ctx, -w * 0.5, -h * 0.5, w, h, 20 * u);
  ctx.fillStyle = "rgba(18, 24, 34, 0.44)";
  ctx.fill();
  // Crisp glass specular rim
  ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
  ctx.lineWidth = 2.0 * u;
  ctx.stroke();

  // Subtle pixel corner brackets (retro pixel HUD craft!)
  const bs = 14 * u;
  ctx.fillStyle = pal.accent3;
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
    ctx.fillRect(sx * (w * 0.5 - 12 * u) - bs * 0.3, sy * (h * 0.5 - 12 * u) - bs * 0.3, bs * 0.6, bs * 0.6);
  });

  // Chunky Pixel-Art Hero Title (Kobata / ConcisePixel!)
  ctx.fillStyle = "#E8F6FF";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  fitText(ctx, item.pixelTitle || "CORE", w * 0.84, 62 * u, px => `700 ${px}px "Kobata", "ConcisePixel", "Geom", sans-serif`, 28 * u);
  ctx.fillText(item.pixelTitle || "CORE", 0, -28 * u);

  // Subtitle + pixel micro-specs
  ctx.fillStyle = pal.accent3;
  ctx.font = `700 ${Math.round(18 * u)}px "ConcisePixel", "Geom", "NotoSansSC", sans-serif`;
  ctx.fillText(item.subtitle || "SYSTEM // MODULE", 0, 24 * u);

  if (item.specLine) {
    ctx.fillStyle = "rgba(232,246,255,0.82)";
    ctx.font = `500 ${Math.round(15 * u)}px "ConcisePixel", "NotoSansSC", sans-serif`;
    ctx.fillText(item.specLine, 0, 58 * u);
  }
  ctx.restore();

  // Signal GPU compositor: R=alpha, G=235 (foreground pixel-lens refraction!), B=90 (subtle rim glow)
  paintMaskRect(maskCtx, x, y, w, h, 20 * u, env.alpha * clamp01(pop), 235, 0.35);
}

// ---- 12. BEHIND-PERSON HERO TYPOGRAPHY OR TRANSLUCENT FILE DIRECTORY (U02 + U05 — G=26 behind person!) ----
export function drawBehindPersonHero(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.48, 0.28);
  if (!env.visible) return;
  const gBehind = 26; // Strictly BEHIND RVM-matted speaker!

  ctx.save();
  ctx.globalAlpha = env.alpha;

  if (item.variant === "directory_tree") {
    // Fullscreen translucent file tree / data table behind speaker with glowing highlight badge (exact U05 [4]!)
    const padX = stage.x;
    const padY = stage.y;
    const rows = item.files || [
      ["src/engine", "core pipeline", "2h ago"],
      ["src/layout", "4-aspect solver", "1h ago"],
      ["src/motion12", "12-principles physics", "35m ago"],
      ["scripts/matte", "RVM ResNet50 GPU", "18m ago"],
      ["scripts/qa", "zero-gradient gate", "5m ago"],
    ];
    roundRectPath(ctx, padX, padY, stage.w, stage.h * 0.88, 18 * u);
    ctx.fillStyle = "rgba(18,22,30,0.72)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1.4 * u;
    ctx.stroke();
    paintMaskRect(maskCtx, padX, padY, stage.w, stage.h * 0.88, 18 * u, env.alpha * 0.78, gBehind, 0);

    const rh = Math.min(72 * u, (stage.h * 0.78) / Math.max(1, rows.length));
    rows.forEach((r, i) => {
      const rp = staggerP(env.localT, i, 0.06, 0.32);
      const ry = padY + 34 * u + i * rh;
      ctx.save();
      ctx.globalAlpha = env.alpha * clamp01(rp) * 0.82;
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.beginPath(); ctx.moveTo(padX + 24 * u, ry + rh - 6 * u); ctx.lineTo(padX + stage.w - 24 * u, ry + rh - 6 * u); ctx.stroke();
      ctx.fillStyle = "#DCE4F2";
      ctx.font = `600 ${Math.round(20 * u)}px "Geom", "NotoSansSC", sans-serif`;
      ctx.textBaseline = "middle";
      ctx.fillText(`▸  ${r[0]}`, padX + 34 * u, ry + rh * 0.46);
      ctx.fillStyle = "#8C98AD";
      ctx.fillText(r[1] || "", padX + stage.w * 0.42, ry + rh * 0.46);
      ctx.textAlign = "right";
      ctx.fillText(r[2] || "", padX + stage.w - 34 * u, ry + rh * 0.46);
      ctx.restore();
    });

    // Bright green stat highlight pill on open side (like "272.8k stars"!)
    if (item.statPill) {
      const sp = easeOutBack(clamp01((env.localT - 0.45) / 0.38), 1.35);
      if (sp > 0.01) {
        ctx.save();
        ctx.globalAlpha = env.alpha * clamp01(sp);
        ctx.font = `900 ${Math.round(24 * u)}px "Geom", "NotoSansSC", sans-serif`;
        const pw = ctx.measureText(item.statPill).width + 36 * u;
        const px = stage.x + stage.w - pw - 36 * u;
        const py = stage.y + stage.h * 0.34;
        ctx.translate(px + pw * 0.5, py + 24 * u);
        ctx.scale(0.84 + 0.16 * sp, 0.84 + 0.16 * sp);
        roundRectPath(ctx, -pw * 0.5, -24 * u, pw, 48 * u, 12 * u);
        ctx.fillStyle = pal.accent;
        ctx.fill();
        ctx.fillStyle = pal.inkDark;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(item.statPill, 0, 0);
        ctx.restore();
        paintMaskRect(maskCtx, px, py, pw, 48 * u, 12 * u, env.alpha * clamp01(sp), 184, 0.72);
      }
    }
  } else {
    // Massive bold behind-person headline + optional handwritten arrow annotation (GLYPH-EXACT mask, ZERO black box!)
    const riseP = easeOutExpo(clamp01(env.localT / 0.46));
    const align = item.align || "center";
    const tx = align === "left" ? stage.x + 28 * u : align === "right" ? stage.x + stage.w - 28 * u : stage.x + stage.w * 0.5;
    const ty = stage.y + stage.h * (item.yRatio ?? 0.32) + (1 - riseP) * 48 * u;

    const title = item.title || "集大成者";
    ctx.textAlign = align;
    ctx.textBaseline = "top";
    const maxPx = (stage.h > stage.w ? 132 : 168) * u;
    const px = fitText(ctx, title, stage.w * 0.92, maxPx, p => `900 ${p}px "NotoSerifSC", "NanoHeavy", "NotoSansSC", sans-serif`, 54 * u);
    const tw = ctx.measureText(title).width;
    const mx = align === "center" ? tx - tw * 0.5 : align === "right" ? tx - tw : tx;

    if (item.eyebrow) {
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = align;
      ctx.textBaseline = "bottom";
      ctx.font = `800 ${Math.round(34 * u)}px "NotoSansSC", sans-serif`;
      ctx.fillText(item.eyebrow, tx, ty - 18 * u);
      if (maskCtx) {
        maskCtx.save();
        maskCtx.fillStyle = `rgb(${Math.round(env.alpha * 255)}, ${gBehind}, 40)`;
        maskCtx.textAlign = align;
        maskCtx.textBaseline = "bottom";
        maskCtx.font = ctx.font;
        maskCtx.fillText(item.eyebrow, tx, ty - 18 * u);
        maskCtx.restore();
      }
    }

    ctx.textAlign = align;
    ctx.textBaseline = "top";
    ctx.font = `900 ${px}px "NotoSerifSC", "NanoHeavy", "NotoSansSC", sans-serif`;
    ctx.shadowColor = "rgba(0,0,0,0.48)";
    ctx.shadowBlur = 22 * u;
    ctx.fillStyle = item.color || pal.accent2;
    ctx.fillText(title, tx, ty);
    ctx.shadowColor = "transparent";

    // Draw EXACT text glyphs into maskCtx (G=26 behind person!) so real room shows cleanly around every stroke!
    if (maskCtx) {
      maskCtx.save();
      maskCtx.fillStyle = `rgb(${Math.round(env.alpha * 255)}, ${gBehind}, 64)`;
      maskCtx.textAlign = align;
      maskCtx.textBaseline = "top";
      maskCtx.font = ctx.font;
      maskCtx.fillText(title, tx, ty);
      maskCtx.restore();
    }

    // Handwritten NaniFont accent note + curved arrow cleanly positioned to upper-right of title (zero eyebrow collision!)
    if (item.handNote) {
      const hp = easeOutBack(clamp01((env.localT - 0.36) / 0.38), 1.3);
      ctx.save();
      ctx.globalAlpha = env.alpha * clamp01(hp);
      const hx = mx + tw * 0.82;
      const hy = ty - 62 * u;
      ctx.fillStyle = pal.accent;
      ctx.font = `700 ${Math.round(42 * u)}px "NaniFont", "SmileySans", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(item.handNote, hx, hy);
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 3.6 * u;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(hx - 12 * u, hy + 4 * u);
      ctx.quadraticCurveTo(hx - 24 * u, hy + 30 * u, hx - 4 * u, hy + 48 * u);
      ctx.stroke();
      ctx.restore();
      if (maskCtx) {
        maskCtx.save();
        maskCtx.fillStyle = `rgb(${Math.round(env.alpha * clamp01(hp) * 255)}, ${gBehind}, 110)`;
        maskCtx.strokeStyle = maskCtx.fillStyle;
        maskCtx.lineWidth = 5.0 * u;
        maskCtx.font = `700 ${Math.round(42 * u)}px "NaniFont", "SmileySans", sans-serif`;
        maskCtx.textAlign = "center";
        maskCtx.textBaseline = "bottom";
        maskCtx.fillText(item.handNote, hx, hy);
        maskCtx.beginPath();
        maskCtx.moveTo(hx - 12 * u, hy + 4 * u);
        maskCtx.quadraticCurveTo(hx - 24 * u, hy + 30 * u, hx - 4 * u, hy + 48 * u);
        maskCtx.stroke();
        maskCtx.restore();
      }
    }
  }
  ctx.restore();
}

// ---- 13. CIRCULAR ZOOM LOUPE + MOTION-TRACKING CALLOUT (U02 [3] & U05 [7]) ----
export function drawVideoLoupeCallout(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.42, 0.24);
  if (!env.visible) return;
  const p = clamp01(env.localT / Math.max(0.2, item.end - item.start));

  // Optional animated motion-tracking target trajectory [x0,y0] -> [x1,y1]
  const p0 = item.trackStart || [0.36, 0.48];
  const p1 = item.trackEnd || p0;
  const arc = bezierArc(stage.x + p0[0] * stage.w, stage.y + p0[1] * stage.h,
                        stage.x + p1[0] * stage.w, stage.y + p1[1] * stage.h, easeInOutCubic(p), 0.08);
  const pop = easeOutBack(clamp01(env.localT / 0.36), 1.3);
  const r = Number(item.radius ?? 68) * u * pop;

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Target tracking circle badge (dark translucent fill + crisp white rim + ruler ticks like U05 [7]!)
  ctx.beginPath();
  ctx.arc(arc.x, arc.y, r, 0, Math.PI * 2);
  ctx.fillStyle = item.darkBadge ? "rgba(18,20,24,0.82)" : "rgba(255,255,255,0.08)";
  ctx.fill();
  ctx.lineWidth = 2.6 * u;
  ctx.strokeStyle = item.color || "#FFFFFF";
  ctx.stroke();

  // Crosshair ruler ticks around circle
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 1.6 * u;
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI * 0.5;
    ctx.beginPath();
    ctx.moveTo(arc.x + Math.cos(a) * (r + 5 * u), arc.y + Math.sin(a) * (r + 5 * u));
    ctx.lineTo(arc.x + Math.cos(a) * (r + 16 * u), arc.y + Math.sin(a) * (r + 16 * u));
    ctx.stroke();
  }

  if (item.badgeText) {
    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitText(ctx, item.badgeText, r * 1.68, 34 * u, px => `800 ${px}px "NotoSansSC", sans-serif`, 16 * u);
    ctx.fillText(item.badgeText, arc.x, arc.y);
  }

  // Leader line + side detail box if provided (auto-fits width cleanly with zero overflow!)
  if (item.detailTitle) {
    ctx.font = `700 ${Math.round(18 * u)}px "NotoSansSC", sans-serif`;
    const textW = ctx.measureText(item.detailTitle).width;
    const dw = Math.min(340 * u, Math.max(200 * u, textW + 38 * u));
    const dh = 66 * u;
    const placeLeft = arc.x > stage.x + stage.w * 0.55;
    const dx = placeLeft ? (arc.x - r - 36 * u - dw) : (arc.x + r + 36 * u);
    const dy = arc.y - dh * 0.5;
    const lx0 = arc.x + (placeLeft ? -r : r);
    const lx1 = placeLeft ? (dx + dw) : dx;

    ctx.strokeStyle = item.color || pal.accent3;
    ctx.lineWidth = 2.4 * u;
    ctx.beginPath();
    ctx.moveTo(lx0, arc.y);
    ctx.lineTo(lx1, dy + dh * 0.5);
    ctx.stroke();

    if (maskCtx) {
      maskCtx.save();
      maskCtx.strokeStyle = `rgb(${Math.round(env.alpha * 255)}, 184, 60)`;
      maskCtx.lineWidth = 4.0 * u;
      maskCtx.beginPath();
      maskCtx.moveTo(lx0, arc.y);
      maskCtx.lineTo(lx1, dy + dh * 0.5);
      maskCtx.stroke();
      maskCtx.restore();
    }

    roundRectPath(ctx, dx, dy, dw, dh, 12 * u);
    ctx.fillStyle = "rgba(18,22,28,0.88)";
    ctx.fill();
    ctx.strokeStyle = item.color || pal.accent3;
    ctx.lineWidth = 1.6 * u;
    ctx.stroke();
    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    fitText(ctx, item.detailTitle, dw - 32 * u, 18 * u, px => `700 ${px}px "NotoSansSC", sans-serif`, 13 * u);
    ctx.fillText(item.detailTitle, dx + 16 * u, dy + dh * 0.5);
    paintMaskRect(maskCtx, dx, dy, dw, dh, 12 * u, env.alpha, 184, 0.25);
  }
  paintMaskRect(maskCtx, arc.x - r - 18 * u, arc.y - r - 18 * u, (r + 18 * u) * 2, (r + 18 * u) * 2, r + 18 * u, env.alpha, 184, 0.2);
  ctx.restore();
}

// =========================================================================
// NEWLY DISTILLED EDITORIAL DATA / TELEMETRY / PHYSICS SUITE (14 - 20)
// Distilled from Editorial Infographics + Documentary HUD Talking-Head Style
// Strictly ZERO gradients, native 4-aspect reflow, Disney 12 Principles physics!
// =========================================================================

// ---- 14. EDITORIAL CHAPTER OVERLAY OVER LIVE FULLSCREEN (Glyph-Exact Mask, Zero Box!) ----
export function drawEditorialChapterOverlay(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.48, 0.28);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const x0 = stage.x + (isPort ? 16 * u : 24 * u);
  const y0 = stage.y + (isPort ? 20 * u : 34 * u);
  const maxW = isPort ? stage.w * 0.88 : Math.min(stage.w * 0.38, 560 * u);
  const gFront = 184;
  const p1 = easeOutExpo(clamp01(env.localT / 0.44));
  const p2 = easeOutExpo(clamp01((env.localT - 0.14) / 0.46));
  const lineP = easeOutExpo(clamp01((env.localT - 0.08) / 0.42));

  // Optional subtle crisp dark backing pill if requested for bright rooms (default: ultra-clean glyph-exact floating serif!)
  const padBg = item.backdrop !== false;
  const panelW = maxW + 32 * u;
  const panelH = (item.subtitle ? 186 : 148) * u;
  if (padBg) {
    ctx.save();
    ctx.globalAlpha = env.alpha * 0.68 * p1;
    roundRectPath(ctx, x0 - 16 * u, y0 - 14 * u, panelW, panelH, 12 * u);
    ctx.fillStyle = "#121316";
    ctx.fill();
    ctx.fillStyle = item.highlightColor || "#D93829";
    ctx.fillRect(x0 - 16 * u, y0 - 14 * u, 4 * u, panelH);
    ctx.restore();
    paintMaskRect(maskCtx, x0 - 16 * u, y0 - 14 * u, panelW, panelH, 12 * u, env.alpha * 0.78 * p1, gFront, 0);
  }

  ctx.save();
  ctx.globalAlpha = env.alpha;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  // Eyebrow tracked uppercase (`CHAPTER 01 · ...`)
  const eye = String(item.eyebrow || "CHAPTER 01 // FIELD REPORT").toUpperCase();
  ctx.fillStyle = "rgba(244,243,238,0.82)";
  ctx.font = `600 ${Math.round(15 * u)}px "Geom", "NotoSansSC", sans-serif`;
  ctx.fillText(eye, x0, y0 + (1 - p1) * 10 * u);

  // Delicate horizontal rule
  const ruleY = y0 + 26 * u;
  ctx.strokeStyle = "rgba(244,243,238,0.34)";
  ctx.lineWidth = 1.4 * u;
  ctx.beginPath();
  ctx.moveTo(x0, ruleY);
  ctx.lineTo(x0 + maxW * 0.72 * lineP, ruleY);
  ctx.stroke();

  // Headline Line 1 (pure crisp ivory serif)
  const l1 = item.line1 || "底层规律正在重构";
  const l2 = item.line2 || "绝大多数人尚未察觉";
  const hlColor = item.highlightColor || "#E04A3A";
  const hPx1 = fitText(ctx, l1, maxW, (isPort ? 38 : 42) * u, px => `700 ${px}px "NotoSerifSC", "NotoSansSC", serif`, 22 * u);
  ctx.fillStyle = "#F5F4EF";
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 12 * u;
  ctx.fillText(l1, x0, ruleY + 14 * u + (1 - p1) * 14 * u);

  // Headline Line 2 (signature Editorial Vermilion / Amber accent!)
  const hPx2 = fitText(ctx, l2, maxW, (isPort ? 38 : 42) * u, px => `700 ${px}px "NotoSerifSC", "NotoSansSC", serif`, 22 * u);
  ctx.fillStyle = hlColor;
  ctx.fillText(l2, x0, ruleY + 14 * u + hPx1 * 1.24 + (1 - p2) * 16 * u);
  ctx.shadowColor = "transparent";

  if (item.subtitle) {
    ctx.globalAlpha = env.alpha * p2;
    ctx.fillStyle = "rgba(244,243,238,0.74)";
    fitText(ctx, item.subtitle, maxW, 17 * u, px => `500 ${px}px "NotoSansSC", sans-serif`, 12 * u);
    ctx.fillText(item.subtitle, x0, ruleY + 14 * u + hPx1 * 1.24 + hPx2 * 1.28);
  }

  if (!padBg && maskCtx) {
    // Glyph-exact foreground mask when floating directly without card backing
    maskCtx.save();
    maskCtx.fillStyle = `rgb(${Math.round(env.alpha * 255)}, ${gFront}, 24)`;
    maskCtx.textAlign = "left";
    maskCtx.textBaseline = "top";
    maskCtx.font = `600 ${Math.round(15 * u)}px "Geom", "NotoSansSC", sans-serif`;
    maskCtx.fillText(eye, x0, y0 + (1 - p1) * 10 * u);
    maskCtx.font = `700 ${hPx1}px "NotoSerifSC", "NotoSansSC", serif`;
    maskCtx.fillText(l1, x0, ruleY + 14 * u + (1 - p1) * 14 * u);
    maskCtx.font = `700 ${hPx2}px "NotoSerifSC", "NotoSansSC", serif`;
    maskCtx.fillText(l2, x0, ruleY + 14 * u + hPx1 * 1.24 + (1 - p2) * 16 * u);
    maskCtx.restore();
  }
  ctx.restore();
}

// ---- 15. 3-STATE MORPHING DISTRIBUTION HISTOGRAM + RIGHT SCHEMATIC (Bell -> Red I-Spike -> Cobalt Floor!) ----
export function drawDistributionMorphChart(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.44, 0.25);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const dur = Math.max(0.8, item.end - item.start);
  const normT = clamp01(env.localT / dur);

  // Smooth 3-state interpolation: 0 (bell) -> 1 (red spike) -> 2 (cobalt floor)
  const t1 = easeInOutQuint(clamp01((normT - 0.24) / 0.22));
  const t2 = easeInOutQuint(clamp01((normT - 0.62) / 0.22));
  const activePhaseIdx = normT < 0.34 ? 0 : (normT < 0.72 ? 1 : 2);
  const phases = item.phases || [
    { title: "传统态：正态橄榄分布", sub: "中间层稳定承托系统主结构", rightTitle: "均衡态分布" },
    { title: "极端态：尖峰断层分化", sub: "尾部极速拉升，中段承压塌陷", rightTitle: "极端「I型分化」" },
    { title: "重构态：底座抬升平衡", sub: "通过系统机制重新分配冗余势能", rightTitle: "底座抬升 · 动态稳态" },
  ];
  const curPhase = phases[Math.min(activePhaseIdx, phases.length - 1)] || phases[0];

  // Reserve bottom clearance for circular speaker PiP cleanly!
  const safeTop = stage.y + 38 * u;
  const safeH = isPort ? (stage.h - 46 * u) : Math.min(stage.h - 190 * u, 680 * u);
  const leftW = isPort ? stage.w : stage.w * 0.61;
  const rightX = isPort ? stage.x : (stage.x + leftW + 34 * u);
  const rightW = isPort ? stage.w : (stage.w - leftW - 34 * u);
  const chartY = safeTop + 88 * u;
  const chartH = isPort ? (safeH * 0.40) : (safeH - 130 * u);

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Dynamic phase title + subtitle (top-left)
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = pal.textPrimary;
  fitText(ctx, curPhase.title || "", leftW, (isPort ? 30 : 34) * u, px => `700 ${px}px "NotoSerifSC", "NotoSansSC", serif`, 18 * u);
  ctx.fillText(curPhase.title || "", stage.x, safeTop);
  ctx.fillStyle = pal.textMuted;
  fitText(ctx, curPhase.sub || "", leftW, 17 * u, px => `500 ${px}px "NotoSansSC", sans-serif`, 12 * u);
  ctx.fillText(curPhase.sub || "", stage.x, safeTop + 44 * u);

  // 28 morphing vertical bars (smooth interpolation across Bell -> I-Spike -> Cobalt Floor!)
  const nBars = 28;
  const barGap = Math.max(4 * u, (leftW * 0.16) / nBars);
  const barW = (leftW - barGap * (nBars - 1)) / nBars;
  const baseY = chartY + chartH;

  // Crisp baseline axis
  ctx.strokeStyle = pal.isLight ? "rgba(22,23,26,0.22)" : "rgba(255,255,255,0.22)";
  ctx.lineWidth = 1.6 * u;
  ctx.beginPath(); ctx.moveTo(stage.x, baseY); ctx.lineTo(stage.x + leftW, baseY); ctx.stroke();

  const colDark = [34, 36, 42];
  const colRed = [201, 54, 43];
  const colBlue = [35, 92, 232];
  const colGhost = [214, 212, 204];

  for (let i = 0; i < nBars; i++) {
    const f = i / (nBars - 1);
    const enterP = easeOutExpo(staggerP(env.localT, i, 0.012, 0.30));
    const isTopSpike = i >= nBars - 2;
    const isGapZone = i >= Math.floor(nBars * 0.62) && i < nBars - 2;

    // Shape 0: Gaussian bell curve
    const hBell = 0.14 + 0.74 * Math.exp(-Math.pow((f - 0.44) / 0.26, 2));
    // Shape 1: Extreme I-shaped spike (middle drops, gap hollows, rightmost 2 shoot to 0.96!)
    const hSpike = isTopSpike ? (0.94 + (i - (nBars - 2)) * 0.04) : (isGapZone ? 0.045 : (0.14 + 0.05 * Math.sin(i * 1.7)));
    // Shape 2: Balanced elevated Cobalt Blue floor
    const hFloor = isTopSpike ? 0.68 : (0.34 + 0.08 * Math.sin(f * Math.PI * 1.8) + f * 0.10);

    const h01 = lerp(hBell, hSpike, t1);
    const hNorm = lerp(h01, hFloor, t2) * enterP;
    const bh = Math.max(4 * u, hNorm * (chartH - 12 * u));
    const bx = stage.x + i * (barW + barGap);
    const by = baseY - bh;

    let c0 = colDark;
    let c1 = isTopSpike ? colRed : (isGapZone ? colGhost : colDark);
    let r = lerp(c0[0], c1[0], t1);
    let g = lerp(c0[1], c1[1], t1);
    let b = lerp(c0[2], c1[2], t1);
    r = Math.round(lerp(r, colBlue[0], t2));
    g = Math.round(lerp(g, colBlue[1], t2));
    b = Math.round(lerp(b, colBlue[2], t2));

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(bx, by, barW, bh);
  }

  // Axis edge micro-labels
  ctx.fillStyle = pal.textMuted;
  ctx.font = `500 ${Math.round(13 * u)}px "NotoSansSC", sans-serif`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText(item.axisLeft || "多数基础群体", stage.x, baseY + 10 * u);
  ctx.textAlign = "right";
  ctx.fillText(item.axisRight || "头部极少数", stage.x + leftW, baseY + 10 * u);

  // Vertical hairline divider between chart and right schematic (landscape)
  const diagTop = isPort ? (baseY + 46 * u) : safeTop;
  const diagH = isPort ? Math.max(200 * u, safeTop + safeH - diagTop) : safeH;
  if (!isPort) {
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.2 * u;
    ctx.beginPath();
    ctx.moveTo(rightX - 18 * u, safeTop + 6 * u);
    ctx.lineTo(rightX - 18 * u, baseY + 12 * u);
    ctx.stroke();
  }

  // Right Structural Schematic (Top node + chasm divider OR blue equilibrium bridge + Bottom pillar)
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = t2 > 0.5 ? "#235CE8" : "#C9362B";
  fitText(ctx, curPhase.rightTitle || "", rightW, 22 * u, px => `700 ${px}px "NotoSerifSC", "NotoSansSC", serif`, 14 * u);
  ctx.fillText(curPhase.rightTitle || "", rightX, diagTop);

  const nodeX = rightX + 34 * u;
  const topNodeY = diagTop + 78 * u;
  const botNodeY = diagTop + Math.min(diagH - 110 * u, 260 * u);
  const nodeColor = t2 > 0.5 ? "#235CE8" : "#C9362B";

  // Blue bridge connector rising cleanly in Phase 2!
  if (t2 > 0.05) {
    ctx.save();
    ctx.globalAlpha = env.alpha * t2;
    ctx.strokeStyle = "#235CE8";
    ctx.lineWidth = 2.6 * u;
    ctx.beginPath();
    ctx.moveTo(nodeX, topNodeY + 20 * u);
    ctx.lineTo(nodeX, botNodeY);
    ctx.stroke();
    // Bridge highlight pill
    const pillTxt = item.bridgeLabel || "公共平衡机制";
    ctx.font = `700 ${Math.round(15 * u)}px "NotoSansSC", sans-serif`;
    const pw = Math.min(rightW - 76 * u, ctx.measureText(pillTxt).width + 26 * u);
    const py = (topNodeY + botNodeY) * 0.5 - 15 * u;
    roundRectPath(ctx, nodeX + 30 * u, py, pw, 32 * u, 6 * u);
    ctx.fillStyle = "#235CE8";
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.fillText(pillTxt, nodeX + 42 * u, py + 16 * u);
    ctx.restore();
  }

  // Dashed crimson chasm divider in Phase 1!
  const chasmA = t1 * (1 - t2);
  if (chasmA > 0.05) {
    const midY = (topNodeY + botNodeY) * 0.5;
    ctx.save();
    ctx.globalAlpha = env.alpha * chasmA;
    ctx.setLineDash([6 * u, 5 * u]);
    ctx.strokeStyle = "#C9362B";
    ctx.lineWidth = 1.6 * u;
    ctx.beginPath(); ctx.moveTo(rightX, midY); ctx.lineTo(rightX + rightW * 0.92, midY); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#C9362B";
    ctx.font = `700 ${Math.round(14 * u)}px "NotoSansSC", sans-serif`;
    ctx.textBaseline = "bottom";
    ctx.fillText(item.chasmLabel || "结构断层", rightX + 68 * u, midY - 6 * u);
    ctx.restore();
  }

  // Top floating circle node
  ctx.beginPath();
  ctx.arc(nodeX, topNodeY, 18 * u, 0, Math.PI * 2);
  ctx.fillStyle = nodeColor;
  ctx.fill();
  ctx.fillStyle = pal.textPrimary;
  ctx.textBaseline = "top";
  ctx.font = `700 ${Math.round(18 * u)}px "NotoSansSC", sans-serif`;
  ctx.fillText(item.topNodeTitle || "头部极少数节点", nodeX + 32 * u, topNodeY - 14 * u);
  ctx.fillStyle = pal.textMuted;
  ctx.font = `500 ${Math.round(13 * u)}px "NotoSansSC", sans-serif`;
  ctx.fillText(item.topNodeSub || "高杠杆超额势能集中区", nodeX + 32 * u, topNodeY + 12 * u);

  // Bottom dark pillar node
  roundRectPath(ctx, nodeX - 14 * u, botNodeY, 28 * u, 92 * u, 4 * u);
  ctx.fillStyle = t2 > 0.5 ? "#235CE8" : "#18191D";
  ctx.fill();
  ctx.fillStyle = pal.textPrimary;
  ctx.font = `700 ${Math.round(18 * u)}px "NotoSansSC", sans-serif`;
  ctx.fillText(item.botNodeTitle || "绝大多数主体", nodeX + 32 * u, botNodeY + 20 * u);
  ctx.fillStyle = pal.textMuted;
  ctx.font = `500 ${Math.round(13 * u)}px "NotoSansSC", sans-serif`;
  ctx.fillText(item.botNodeSub || "常规线性承压区间", nodeX + 32 * u, botNodeY + 48 * u);
  ctx.restore();
}

// ---- 16. 4-NODE ARCHITECTURAL CIRCUIT BUS -> LIVE TICKING TELEMETRY TERMINAL ----
export function drawTelemetryInputBus(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.46, 0.25);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const nodes = item.nodes || [
    { num: "01", title: "底层能源", sub: "持续稳定基底供电", icon: "bolt" },
    { num: "02", title: "算力集群", sub: "高密并行处理节点", icon: "cpu" },
    { num: "03", title: "数据管道", sub: "毫秒级低延迟回传", icon: "chart" },
    { num: "04", title: "散热循环", sub: "全天候工业级温控", icon: "spark" },
  ];
  const accent = item.accentColor || pal.accent || "#D93829";
  const safeTop = stage.y + 44 * u;
  const safeH = isPort ? (stage.h - 60 * u) : Math.min(stage.h - 190 * u, 650 * u);

  ctx.save();
  ctx.globalAlpha = env.alpha;

  const nW = isPort ? (stage.w * 0.94) : Math.min(stage.w * 0.34, 480 * u);
  const nGap = 16 * u;
  const nH = isPort ? 76 * u : Math.min(106 * u, (safeH - nGap * (nodes.length - 1)) / nodes.length);
  const startX = isPort ? (stage.x + (stage.w - nW) * 0.5) : (stage.x + 12 * u);
  const totalNodesH = nodes.length * nH + (nodes.length - 1) * nGap;
  const startY = isPort ? safeTop : (safeTop + (safeH - totalNodesH) * 0.5);

  const termX = isPort ? startX : (startX + nW + Math.max(96 * u, stage.w * 0.09));
  const termW = isPort ? nW : Math.min(stage.w - (termX - stage.x) - 12 * u, 660 * u);
  const termH = isPort ? 270 * u : Math.min(340 * u, totalNodesH * 0.78);
  const termY = isPort ? (startY + totalNodesH + 46 * u) : (startY + (totalNodesH - termH) * 0.5);
  const busMidX = startX + nW + (termX - (startX + nW)) * 0.52;
  const termMidY = termY + termH * 0.5;

  // Draw 4 numbered left nodes + orthogonal circuit bus traces converging into right terminal!
  nodes.forEach((nd, i) => {
    const np = easeOutBack(staggerP(env.localT, i, 0.11, 0.38), 1.15);
    if (np <= 0.01) return;
    const ny = startY + i * (nH + nGap);
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(np);
    ctx.translate(startX + nW * 0.5 - (1 - clamp01(np)) * 22 * u, ny + nH * 0.5);
    roundRectPath(ctx, -nW * 0.5, -nH * 0.5, nW, nH, 8 * u);
    ctx.fillStyle = pal.cardBg || "#17191E";
    ctx.fill();
    ctx.strokeStyle = pal.cardBorder || "rgba(255,255,255,0.10)";
    ctx.lineWidth = 1.3 * u;
    ctx.stroke();

    // Small crisp crimson icon + index number + bold title + muted sub
    drawVectorIcon(ctx, nd.icon || "cpu", -nW * 0.5 + 32 * u, -8 * u, 24 * u, accent);
    ctx.fillStyle = accent;
    ctx.font = `700 ${Math.round(16 * u)}px "Geom", sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(nd.num || String(i + 1).padStart(2, "0"), -nW * 0.5 + 56 * u, -12 * u);

    ctx.fillStyle = pal.textPrimary;
    fitText(ctx, nd.title || "", nW - 110 * u, 24 * u, px => `700 ${px}px "NotoSansSC", sans-serif`, 15 * u);
    ctx.fillText(nd.title || "", -nW * 0.5 + 90 * u, -12 * u);

    ctx.fillStyle = pal.textMuted;
    fitText(ctx, nd.sub || "", nW - 76 * u, 14 * u, px => `500 ${px}px "NotoSansSC", sans-serif`, 11 * u);
    ctx.fillText(nd.sub || "", -nW * 0.5 + 56 * u, 18 * u);
    ctx.restore();

    // Orthogonal bus line from node -> central trunk -> terminal (landscape!)
    if (!isPort) {
      const bp = easeOutExpo(staggerP(env.localT - 0.16, i, 0.10, 0.36));
      if (bp > 0.01) {
        const yFrom = ny + nH * 0.5;
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1.5 * u;
        ctx.beginPath();
        ctx.moveTo(startX + nW, yFrom);
        ctx.lineTo(lerp(startX + nW, busMidX, clamp01(bp * 2)), yFrom);
        if (bp > 0.5) {
          ctx.lineTo(busMidX, lerp(yFrom, termMidY, (bp - 0.5) * 2));
        }
        ctx.stroke();
        ctx.restore();
      }
    }
  });

  // Main trunk into terminal with animated traveling crimson signal pulse!
  const termP = easeOutBack(clamp01((env.localT - 0.48) / 0.44), 1.15);
  if (!isPort && termP > 0.05) {
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.2 * u;
    ctx.beginPath();
    ctx.moveTo(busMidX, termMidY);
    ctx.lineTo(lerp(busMidX, termX, clamp01(termP)), termMidY);
    ctx.stroke();
    // Traveling signal dot
    const pulseX = lerp(busMidX, termX, (t * 1.4) % 1.0);
    ctx.beginPath();
    ctx.arc(pulseX, termMidY, 4.5 * u, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.restore();
  }

  // Right Crimson-Top-Border Live Ticking Telemetry Terminal Card!
  if (termP > 0.01) {
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(termP);
    ctx.translate(termX + termW * 0.5, termY + termH * 0.5);
    ctx.scale(0.94 + 0.06 * clamp01(termP), 0.94 + 0.06 * clamp01(termP));

    roundRectPath(ctx, -termW * 0.5, -termH * 0.5, termW, termH, 10 * u);
    ctx.fillStyle = "#16181D";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1.5 * u;
    ctx.stroke();

    // Signature crisp 4px Crimson Top Accent Bar!
    ctx.fillStyle = accent;
    ctx.fillRect(-termW * 0.5 + 1, -termH * 0.5, termW - 2, 4.5 * u);

    // Tracked uppercase eyebrow
    ctx.fillStyle = accent;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = `700 ${Math.round(14 * u)}px "Geom", sans-serif`;
    ctx.fillText(String(item.terminalEyebrow || "REAL-TIME TELEMETRY").toUpperCase(), 0, -termH * 0.5 + 34 * u);

    // Bold Serif Hero Output Statement
    ctx.fillStyle = "#F5F4EF";
    fitText(ctx, item.terminalTitle || "24 小时批量输出", termW - 60 * u, (isPort ? 34 : 42) * u, px => `700 ${px}px "NotoSerifSC", "NotoSansSC", serif`, 20 * u);
    ctx.fillText(item.terminalTitle || "24 小时批量输出", 0, -termH * 0.5 + 72 * u);

    // Inset Live Fast-Ticking Monospace Telemetry Counter Box!
    const mW = termW - 68 * u;
    const mH = 56 * u;
    const mY = 8 * u;
    roundRectPath(ctx, -mW * 0.5, mY, mW, mH, 6 * u);
    ctx.fillStyle = "#0C0D10";
    ctx.fill();
    ctx.strokeStyle = "rgba(217,56,41,0.38)";
    ctx.lineWidth = 1.2 * u;
    ctx.stroke();

    const baseVal = Number(item.meterBase ?? 12450000);
    const rate = Number(item.meterRate ?? 528340);
    const liveVal = Math.floor(baseVal + env.localT * rate);
    const formatted = liveVal.toLocaleString("en-US");
    const meterText = `${item.meterPrefix || "METER:"}  ${formatted}  ${item.meterUnit || "UNITS / MIN"}`;
    ctx.fillStyle = "#F2F1EC";
    ctx.textBaseline = "middle";
    fitText(ctx, meterText, mW - 28 * u, 22 * u, px => `700 ${px}px "Geom", "NotoSansSC", monospace`, 13 * u);
    ctx.fillText(meterText, 0, mY + mH * 0.5);

    if (item.terminalSub) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 ${Math.round(15 * u)}px "NotoSansSC", sans-serif`;
      ctx.fillText(item.terminalSub, 0, mY + mH + 34 * u);
    }
    ctx.restore();
    if (maskCtx) paintMaskRect(maskCtx, termX, termY, termW, 10 * u, 4 * u, env.alpha * termP, 184, 0.55);
  }
  ctx.restore();
}

// ---- 17. 10x10 WAFFLE 100-CELL PROPORTIONAL MATRIX + SYNCED ROLLING KPI CARDS ----
export function drawWaffle100Matrix(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.44, 0.25);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const safeTop = stage.y + 42 * u;
  const safeH = isPort ? (stage.h - 56 * u) : Math.min(stage.h - 190 * u, 650 * u);

  // Normalize segments totaling <= 100 cells
  const segs = item.segments || [
    { count: 72, color: "#235CE8", label: "主集群 72%" },
    { count: 10, color: "#C9362B", label: "第二极 10%" },
    { count: 5, color: "#D9822B", label: "欧洲 5%" },
    { count: 13, color: "#E6E4DC", label: "其余 13%" },
  ];
  const cellColors = [];
  for (const sg of segs) {
    for (let k = 0; k < Number(sg.count || 0) && cellColors.length < 100; k++) {
      cellColors.push(sg.color || "#235CE8");
    }
  }
  while (cellColors.length < 100) cellColors.push("#E6E4DC");

  const primaryTarget = Number(item.primaryTarget ?? (Number(segs[0]?.count || 0) + Number(segs[1]?.count || 0)));
  const fillDur = Math.max(0.6, Number(item.fillSec ?? 1.25));
  const fillP = easeOutExpo(clamp01((env.localT - 0.14) / fillDur));
  const filledCount = Math.round(fillP * primaryTarget);

  const boxSize = isPort ? Math.min(stage.w * 0.86, safeH * 0.52) : Math.min(safeH * 0.94, stage.w * 0.42, 570 * u);
  const boxX = isPort ? (stage.x + (stage.w - boxSize) * 0.5) : (stage.x + stage.w * 0.06);
  const boxY = isPort ? safeTop : (safeTop + (safeH - boxSize) * 0.5);

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Crisp bordered pure-white architectural frame around 10x10 waffle grid
  ctx.shadowColor = "rgba(22,23,26,0.08)";
  ctx.shadowBlur = 24 * u;
  ctx.shadowOffsetY = 8 * u;
  roundRectPath(ctx, boxX, boxY, boxSize, boxSize, 10 * u);
  ctx.fillStyle = pal.cardBg || "#FFFFFF";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = pal.cardBorder || "#DDDAD1";
  ctx.lineWidth = 1.4 * u;
  ctx.stroke();

  const pad = 18 * u;
  const gap = 4.5 * u;
  const cellS = (boxSize - pad * 2 - gap * 9) / 10;
  const emptyCol = pal.isLight ? "#ECEAE2" : "rgba(255,255,255,0.08)";

  for (let i = 0; i < 100; i++) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const cx = boxX + pad + c * (cellS + gap);
    const cy = boxY + pad + r * (cellS + gap);
    // Show primary cascading cells live; after primary finishes, cascade remaining minority segments too!
    let activeColor = emptyCol;
    if (i < filledCount) {
      activeColor = cellColors[i];
    } else if (i >= primaryTarget && env.localT > fillDur + 0.35) {
      const remP = clamp01((env.localT - (fillDur + 0.35)) / 0.45);
      const remLim = primaryTarget + Math.round(remP * (100 - primaryTarget));
      if (i < remLim) activeColor = cellColors[i];
    }
    ctx.fillStyle = activeColor;
    ctx.fillRect(cx, cy, cellS, cellS);
  }

  // Right-hand synchronized KPI Breakdown Cards!
  const kpiX = isPort ? boxX : (boxX + boxSize + 44 * u);
  const kpiW = isPort ? boxSize : Math.min(stage.w - (kpiX - stage.x) - 24 * u, 640 * u);
  let kpiY = isPort ? (boxY + boxSize + 24 * u) : (boxY + 12 * u);

  // Card 1: Primary Synced Rolling KPI (e.g. `82%`)
  const k1H = isPort ? 148 * u : 196 * u;
  roundRectPath(ctx, kpiX, kpiY, kpiW, k1H, 10 * u);
  ctx.fillStyle = pal.cardBg || "#FFFFFF";
  ctx.fill();
  ctx.strokeStyle = pal.cardBorder || "#DDDAD1";
  ctx.lineWidth = 1.4 * u;
  ctx.stroke();
  // Crisp Cobalt left bar
  ctx.fillStyle = segs[0]?.color || "#235CE8";
  ctx.fillRect(kpiX, kpiY + 18 * u, 4.5 * u, k1H - 36 * u);

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = segs[0]?.color || "#235CE8";
  ctx.font = `800 ${Math.round((isPort ? 52 : 66) * u)}px "Geom", sans-serif`;
  ctx.fillText(`${filledCount}%`, kpiX + 28 * u, kpiY + 20 * u);

  ctx.fillStyle = pal.textPrimary;
  fitText(ctx, item.primaryTitle || "头部主体占据绝大多数份额", kpiW - 56 * u, (isPort ? 22 : 26) * u, px => `700 ${px}px "NotoSerifSC", "NotoSansSC", serif`, 15 * u);
  ctx.fillText(item.primaryTitle || "头部主体占据绝大多数份额", kpiX + 28 * u, kpiY + (isPort ? 86 : 104) * u);

  if (item.primarySub) {
    ctx.fillStyle = pal.textMuted;
    fitText(ctx, item.primarySub, kpiW - 56 * u, 16 * u, px => `500 ${px}px "NotoSansSC", sans-serif`, 12 * u);
    ctx.fillText(item.primarySub, kpiX + 28 * u, kpiY + (isPort ? 116 : 144) * u);
  }

  // Card 2: Secondary Contrast Alert Card (e.g. `< 18%` in Vermilion Red!)
  const secP = easeOutExpo(clamp01((env.localT - (fillDur + 0.25)) / 0.42));
  if (secP > 0.02 && item.secondaryValue) {
    const k2Y = kpiY + k1H + 22 * u + (1 - secP) * 16 * u;
    const k2H = isPort ? 148 * u : 196 * u;
    ctx.save();
    ctx.globalAlpha = env.alpha * secP;
    roundRectPath(ctx, kpiX, k2Y, kpiW, k2H, 10 * u);
    ctx.fillStyle = pal.cardBg || "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = "rgba(201,54,43,0.34)";
    ctx.lineWidth = 1.5 * u;
    ctx.stroke();
    ctx.fillStyle = "#C9362B";
    ctx.fillRect(kpiX, k2Y + 18 * u, 4.5 * u, k2H - 36 * u);

    ctx.fillStyle = "#C9362B";
    ctx.font = `800 ${Math.round((isPort ? 48 : 58) * u)}px "Geom", sans-serif`;
    ctx.fillText(String(item.secondaryValue), kpiX + 28 * u, k2Y + 20 * u);

    ctx.fillStyle = pal.textPrimary;
    fitText(ctx, item.secondaryTitle || "", kpiW - 56 * u, (isPort ? 21 : 25) * u, px => `700 ${px}px "NotoSerifSC", "NotoSansSC", serif`, 15 * u);
    ctx.fillText(item.secondaryTitle || "", kpiX + 28 * u, k2Y + (isPort ? 82 : 98) * u);

    // Inline colored legend dots
    let lx = kpiX + 28 * u;
    const ly = k2Y + (isPort ? 116 : 144) * u;
    ctx.font = `600 ${Math.round(14 * u)}px "NotoSansSC", sans-serif`;
    for (const sg of segs) {
      if (!sg.label) continue;
      ctx.fillStyle = sg.color || "#999";
      ctx.fillRect(lx, ly + 3 * u, 11 * u, 11 * u);
      ctx.fillStyle = pal.textMuted;
      ctx.fillText(sg.label, lx + 16 * u, ly);
      lx += ctx.measureText(sg.label).width + 32 * u;
      if (lx > kpiX + kpiW - 60 * u) break;
    }
    ctx.restore();
  }
  ctx.restore();
}

// ---- 18. LEFT CIRCULAR PROGRESS RING GAUGE + RIGHT HIGHLIGHTED REPORT DOCUMENT ----
export function drawDocumentHighlightRing(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.46, 0.25);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const safeTop = stage.y + 42 * u;
  const safeH = isPort ? (stage.h - 56 * u) : Math.min(stage.h - 190 * u, 650 * u);

  const leftW = isPort ? stage.w : Math.min(stage.w * 0.34, 480 * u);
  const rightX = isPort ? stage.x : (stage.x + leftW + 34 * u);
  const rightW = isPort ? stage.w : (stage.w - leftW - 34 * u);

  const startVal = Number(item.ringStart ?? 40);
  const endVal = Number(item.ringPercent ?? 80);
  const ringP = easeInOutQuint(clamp01((env.localT - 0.16) / 0.95));
  const curVal = Math.round(lerp(startVal, endVal, ringP));
  const ringColor = item.ringColor || "#C9362B";

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Left Circular Progress Ring Card
  const cardH = isPort ? 260 * u : Math.min(safeH * 0.92, 560 * u);
  const cardY = isPort ? safeTop : (safeTop + (safeH - cardH) * 0.5);
  roundRectPath(ctx, stage.x, cardY, leftW, cardH, 12 * u);
  ctx.fillStyle = pal.cardBg || "#FFFFFF";
  ctx.fill();
  ctx.strokeStyle = pal.cardBorder || "#DDDAD1";
  ctx.lineWidth = 1.4 * u;
  ctx.stroke();

  const r = Math.round((isPort ? 58 : 82) * u);
  const rcx = stage.x + (isPort ? (r + 36 * u) : (leftW * 0.5));
  const rcy = cardY + (isPort ? (cardH * 0.42) : (r + 54 * u));

  // Track ring
  ctx.beginPath();
  ctx.arc(rcx, rcy, r, 0, Math.PI * 2);
  ctx.strokeStyle = pal.isLight ? "#E6E4DC" : "rgba(255,255,255,0.12)";
  ctx.lineWidth = 12 * u;
  ctx.stroke();

  // Animated Crimson Arc Sweep!
  ctx.beginPath();
  ctx.arc(rcx, rcy, r, -Math.PI * 0.5, -Math.PI * 0.5 + (curVal / 100) * Math.PI * 2);
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 12 * u;
  ctx.lineCap = "round";
  ctx.stroke();

  ctx.fillStyle = pal.textPrimary;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.round((isPort ? 34 : 44) * u)}px "Geom", sans-serif`;
  ctx.fillText(`${curVal}%`, rcx, rcy + 2 * u);

  // Caption & Red Alert Detail below ring
  const capX = isPort ? (rcx + r + 32 * u) : (stage.x + leftW * 0.5);
  const capAlign = isPort ? "left" : "center";
  const capW = isPort ? (leftW - (r * 2 + 88 * u)) : (leftW - 48 * u);
  ctx.textAlign = capAlign;
  ctx.textBaseline = "top";
  ctx.fillStyle = pal.textPrimary;
  fitText(ctx, item.ringTitle || "核心效率指标占比", capW, 24 * u, px => `700 ${px}px "NotoSerifSC", "NotoSansSC", serif`, 15 * u);
  ctx.fillText(item.ringTitle || "核心效率指标占比", capX, isPort ? (cardY + 34 * u) : (rcy + r + 34 * u));

  if (item.ringCallout) {
    const cp = easeOutExpo(clamp01((env.localT - 0.72) / 0.36));
    ctx.save();
    ctx.globalAlpha = env.alpha * cp;
    ctx.fillStyle = ringColor;
    fitText(ctx, item.ringCallout, capW, 18 * u, px => `700 ${px}px "NotoSansSC", sans-serif`, 13 * u);
    ctx.fillText(item.ringCallout, capX, isPort ? (cardY + 74 * u) : (rcy + r + 78 * u));
    if (item.ringSub) {
      ctx.fillStyle = pal.textMuted;
      fitText(ctx, item.ringSub, capW, 15 * u, px => `500 ${px}px "NotoSansSC", sans-serif`, 11 * u);
      ctx.fillText(item.ringSub, capX, isPort ? (cardY + 104 * u) : (rcy + r + 112 * u));
    }
    ctx.restore();
  }

  // Dark Solid Alert Banner at bottom of left card
  if (item.alertBanner) {
    const bp = easeOutBack(clamp01((env.localT - 0.95) / 0.36), 1.12);
    const bh = 52 * u;
    const by = cardY + cardH - bh - 20 * u;
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(bp);
    roundRectPath(ctx, stage.x + 20 * u, by, leftW - 40 * u, bh, 8 * u);
    ctx.fillStyle = "#16171A";
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitText(ctx, item.alertBanner, leftW - 64 * u, 18 * u, px => `700 ${px}px "NotoSansSC", sans-serif`, 12 * u);
    ctx.fillText(item.alertBanner, stage.x + leftW * 0.5, by + bh * 0.5);
    ctx.restore();
  }

  // Right Realistic Editorial Report / Paper Sheet with Animated Yellow Fluorescent Marker Sweeps!
  const docY = isPort ? (cardY + cardH + 20 * u) : cardY;
  const docH = isPort ? Math.max(240 * u, safeTop + safeH - docY) : cardH;
  ctx.shadowColor = "rgba(22,23,26,0.10)";
  ctx.shadowBlur = 28 * u;
  ctx.shadowOffsetY = 10 * u;
  roundRectPath(ctx, rightX, docY, rightW, docH, 8 * u);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "#DDDAD1";
  ctx.lineWidth = 1.4 * u;
  ctx.stroke();

  // Top document header strip
  const dPad = 34 * u;
  ctx.fillStyle = "#6B6C72";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `600 ${Math.round(13 * u)}px "Geom", sans-serif`;
  ctx.fillText(String(item.docTag || "RESEARCH BRIEF // FIELD DATA").toUpperCase(), rightX + dPad, docY + 26 * u);

  ctx.fillStyle = "#16171A";
  fitText(ctx, item.docTitle || "关键实证报告原文节选", rightW - dPad * 2, (isPort ? 22 : 26) * u, px => `700 ${px}px "NotoSerifSC", serif`, 15 * u);
  ctx.fillText(item.docTitle || "关键实证报告原文节选", rightX + dPad, docY + 52 * u);

  ctx.strokeStyle = "#E5E3DC";
  ctx.lineWidth = 1.2 * u;
  ctx.beginPath();
  ctx.moveTo(rightX + dPad, docY + 96 * u);
  ctx.lineTo(rightX + rightW - dPad, docY + 96 * u);
  ctx.stroke();

  // Structured paragraph lines + animated yellow highlighter sweep on marked lines!
  const docLines = item.docLines || [
    { text: "系统在常规稳态下维持低基线负荷运行，边际冗余充足。" },
    { text: "当峰值调度机制全面接入后，超过 76% 的瞬时尖峰负荷被平滑削减。", highlight: true },
    { text: "相比重资产扩建冗余机组，分布式协同响应周期缩短至秒级。" },
    { text: "核心结论：以动态节奏替代线性硬扛，是跨系统跃迁的关键分水岭。", highlight: true },
  ];
  let curLY = docY + 124 * u;
  const lineStep = Math.min(82 * u, (docH - 156 * u) / Math.max(1, docLines.length));
  let hlOrder = 0;

  docLines.forEach((ln) => {
    const txt = typeof ln === "string" ? ln : (ln.text || "");
    const isHl = typeof ln === "object" && !!ln.highlight;
    const fontPx = Math.round((isPort ? 16 : 19) * u);
    ctx.font = `${isHl ? 700 : 400} ${fontPx}px "NotoSerifSC", "NotoSansSC", serif`;
    const tw = Math.min(rightW - dPad * 2, ctx.measureText(txt).width);

    if (isHl) {
      const hp = easeOutExpo(clamp01((env.localT - (0.55 + hlOrder * 0.34)) / 0.42));
      hlOrder++;
      if (hp > 0.01) {
        ctx.fillStyle = pal.highlighter || "#F5D64E";
        ctx.fillRect(rightX + dPad - 6 * u, curLY - 3 * u, (tw + 12 * u) * hp, fontPx * 1.45);
      }
    }
    ctx.fillStyle = isHl ? "#121316" : "#4E5056";
    fitText(ctx, txt, rightW - dPad * 2, fontPx, px => `${isHl ? 700 : 400} ${px}px "NotoSerifSC", "NotoSansSC", serif`, 12 * u);
    ctx.fillText(txt, rightX + dPad, curLY);
    curLY += lineStep;
  });
  ctx.restore();
}

// ---- 19. 3-STEP HORIZONTAL FLOW CARDS WITH INVERTED OBSIDIAN BLACK CENTER SPOTLIGHT ----
export function drawThreeStepContrastCards(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.48, 0.25);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 1.05;
  const safeTop = stage.y + 42 * u;
  const safeH = isPort ? (stage.h - 56 * u) : Math.min(stage.h - 190 * u, 640 * u);
  const cards = item.cards || [
    { step: "01 // ORIGIN", title: "旧范式起点", bullets: ["线性投入", "人工串联", "瓶颈显性"], tone: "light", accent: "#235CE8" },
    { step: "02 // PIVOT", title: "关键转折杠杆", bullets: ["黑曜反白聚焦", "核心变量改写"], tone: "obsidian", accent: "#E8A838" },
    { step: "03 // OUTCOME", title: "新格局定型", bullets: ["结构跃迁", "边际成本归零", "规则重构"], tone: "light", accent: "#C9362B" },
  ];

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Centered Editorial Thesis Title + Subtitle
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = pal.textPrimary;
  fitText(ctx, item.title || "三阶段结构演进路径", stage.w * 0.90, (isPort ? 34 : 42) * u, px => `700 ${px}px "NotoSerifSC", serif`, 20 * u);
  ctx.fillText(item.title || "三阶段结构演进路径", stage.x + stage.w * 0.5, safeTop);
  if (item.subtitle) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = `500 ${Math.round(17 * u)}px "NotoSansSC", sans-serif`;
    ctx.fillText(item.subtitle, stage.x + stage.w * 0.5, safeTop + 56 * u);
  }

  const n = Math.max(1, cards.length);
  const areaTop = safeTop + 114 * u;
  const areaH = Math.max(240 * u, safeTop + safeH - areaTop);

  if (isPort) {
    const gap = 36 * u;
    const ch = Math.min(180 * u, (areaH - gap * (n - 1)) / n);
    const cw = stage.w * 0.92;
    const sx = stage.x + (stage.w - cw) * 0.5;
    cards.forEach((c, i) => {
      const cp = easeOutBack(staggerP(env.localT, i, 0.14, 0.42), 1.15);
      if (cp <= 0.01) return;
      const cy = areaTop + i * (ch + gap);
      const isInv = c.tone === "obsidian";
      ctx.save();
      ctx.globalAlpha = env.alpha * clamp01(cp);
      roundRectPath(ctx, sx, cy, cw, ch, 10 * u);
      ctx.fillStyle = isInv ? "#141518" : "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = isInv ? "#141518" : "#DDDAD1";
      ctx.lineWidth = 1.4 * u;
      ctx.stroke();
      ctx.fillStyle = c.accent || "#235CE8";
      ctx.fillRect(sx, cy, cw, 4 * u);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `700 ${Math.round(13 * u)}px "Geom", sans-serif`;
      ctx.fillText(c.step || `0${i + 1}`, sx + 24 * u, cy + 20 * u);
      ctx.fillStyle = isInv ? "#FFFFFF" : "#16171A";
      fitText(ctx, c.title || "", cw - 48 * u, 26 * u, px => `700 ${px}px "NotoSerifSC", serif`, 16 * u);
      ctx.fillText(c.title || "", sx + 24 * u, cy + 44 * u);
      const bl = (c.bullets || []).join("  ·  ");
      ctx.fillStyle = isInv ? "rgba(255,255,255,0.72)" : "#6B6C72";
      fitText(ctx, bl, cw - 48 * u, 16 * u, px => `500 ${px}px "NotoSansSC", sans-serif`, 12 * u);
      ctx.fillText(bl, sx + 24 * u, cy + 90 * u);
      ctx.restore();
    });
  } else {
    const arrowGap = 62 * u;
    const cw = Math.min((stage.w - arrowGap * (n - 1) - 40 * u) / n, 420 * u);
    const ch = Math.min(areaH * 0.84, 340 * u);
    const totalW = n * cw + (n - 1) * arrowGap;
    const startX = stage.x + (stage.w - totalW) * 0.5;
    const startY = areaTop + (areaH - ch) * 0.36;

    cards.forEach((c, i) => {
      const cp = easeOutBack(staggerP(env.localT, i, 0.16, 0.44), 1.16);
      if (cp <= 0.01) return;
      const cx = startX + i * (cw + arrowGap);
      const isInv = c.tone === "obsidian";

      ctx.save();
      ctx.globalAlpha = env.alpha * clamp01(cp);
      ctx.translate(cx + cw * 0.5, startY + ch * 0.5 + (1 - clamp01(cp)) * 20 * u);
      ctx.shadowColor = isInv ? "rgba(16,17,20,0.28)" : "rgba(22,23,26,0.08)";
      ctx.shadowBlur = isInv ? 30 * u : 20 * u;
      ctx.shadowOffsetY = 12 * u;
      roundRectPath(ctx, -cw * 0.5, -ch * 0.5, cw, ch, 10 * u);
      ctx.fillStyle = isInv ? "#141518" : "#FFFFFF";
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = isInv ? "#2A2D35" : "#DDDAD1";
      ctx.lineWidth = 1.4 * u;
      ctx.stroke();

      // Top colored editorial stripe
      ctx.fillStyle = c.accent || (isInv ? "#E8A838" : "#235CE8");
      ctx.fillRect(-cw * 0.5, -ch * 0.5, cw, 5 * u);

      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = c.accent || (isInv ? "#E8A838" : "#235CE8");
      ctx.font = `700 ${Math.round(13 * u)}px "Geom", sans-serif`;
      ctx.fillText(String(c.step || `0${i + 1}`).toUpperCase(), -cw * 0.5 + 28 * u, -ch * 0.5 + 28 * u);

      ctx.fillStyle = isInv ? "#F5F4EF" : "#16171A";
      fitText(ctx, c.title || "", cw - 56 * u, 30 * u, px => `700 ${px}px "NotoSerifSC", serif`, 18 * u);
      ctx.fillText(c.title || "", -cw * 0.5 + 28 * u, -ch * 0.5 + 60 * u);

      // Divider rule inside card
      ctx.strokeStyle = isInv ? "rgba(255,255,255,0.14)" : "#ECEAE2";
      ctx.lineWidth = 1.2 * u;
      ctx.beginPath();
      ctx.moveTo(-cw * 0.5 + 28 * u, -ch * 0.5 + 114 * u);
      ctx.lineTo(cw * 0.5 - 28 * u, -ch * 0.5 + 114 * u);
      ctx.stroke();

      // Bullet points
      (c.bullets || []).forEach((bt, bi) => {
        ctx.fillStyle = isInv ? "rgba(245,244,239,0.82)" : "#4B4D54";
        fitText(ctx, `·  ${bt}`, cw - 56 * u, 18 * u, px => `500 ${px}px "NotoSansSC", sans-serif`, 13 * u);
        ctx.fillText(`·  ${bt}`, -cw * 0.5 + 28 * u, -ch * 0.5 + 138 * u + bi * 40 * u);
      });
      ctx.restore();

      // Crisp directional arrow `→` connecting Card i -> Card i+1
      if (i < n - 1) {
        const ap = easeOutExpo(staggerP(env.localT - 0.10, i, 0.16, 0.32));
        if (ap > 0.02) {
          const ax0 = cx + cw + 12 * u;
          const ax1 = cx + cw + arrowGap - 12 * u;
          const ay = startY + ch * 0.5;
          const curX = lerp(ax0, ax1, ap);
          ctx.save();
          ctx.strokeStyle = "#8C8E96";
          ctx.lineWidth = 2.0 * u;
          ctx.beginPath();
          ctx.moveTo(ax0, ay); ctx.lineTo(curX, ay);
          if (ap > 0.7) {
            ctx.moveTo(curX - 9 * u, ay - 7 * u); ctx.lineTo(curX, ay); ctx.lineTo(curX - 9 * u, ay + 7 * u);
          }
          ctx.stroke();
          ctx.restore();
        }
      }
    });
  }
  ctx.restore();
}

// ---- 20. PHYSICS TILTING BALANCE BEAM / SEESAW DILEMMA (-13° -> +13° -> 0°!) ----
export function drawPhysicsBalanceBeam(ctx, maskCtx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.46, 0.25);
  if (!env.visible) return;
  const dur = Math.max(1.2, item.end - item.start);
  const normT = clamp01(env.localT / dur);
  const isPort = stage.h > stage.w * 1.05;
  const accent = item.accentColor || pal.accent || "#D93829";

  // Smooth physical tilting pendulum profile: 0° -> -12.5° (left heavy) -> +12.5° (right heavy) -> 0° (balanced!)
  let angleDeg = 0;
  if (normT < 0.14) {
    angleDeg = 0;
  } else if (normT < 0.44) {
    angleDeg = -12.5 * easeInOutQuint(clamp01((normT - 0.14) / 0.20));
  } else if (normT < 0.78) {
    const swing = easeInOutQuint(clamp01((normT - 0.44) / 0.24));
    angleDeg = lerp(-12.5, 12.5, swing);
  } else {
    angleDeg = lerp(12.5, 0, easeInOutQuint(clamp01((normT - 0.78) / 0.18)));
  }

  const safeTop = stage.y + 44 * u;
  const safeH = isPort ? (stage.h - 60 * u) : Math.min(stage.h - 190 * u, 650 * u);
  const cx = stage.x + stage.w * 0.5;
  const pivotY = safeTop + safeH * 0.58;

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Top Editorial Dilemma Title
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = pal.textPrimary;
  fitText(ctx, item.title || "核心博弈：毫厘必争的动态平衡", stage.w * 0.88, (isPort ? 32 : 40) * u, px => `700 ${px}px "NotoSerifSC", serif`, 20 * u);
  ctx.fillText(item.title || "核心博弈：毫厘必争的动态平衡", cx, safeTop);

  // Faint degree calibration arc + live readout directly above pivot
  const arcR = 72 * u;
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.lineWidth = 1.2 * u;
  ctx.beginPath();
  ctx.arc(cx, pivotY, arcR, -Math.PI * 0.68, -Math.PI * 0.32);
  ctx.stroke();

  ctx.fillStyle = Math.abs(angleDeg) > 3 ? accent : "rgba(242,241,236,0.65)";
  ctx.font = `700 ${Math.round(14 * u)}px "Geom", sans-serif`;
  ctx.textBaseline = "bottom";
  const sign = angleDeg > 0.3 ? "+" : "";
  ctx.fillText(`${sign}${angleDeg.toFixed(1)}°`, cx, pivotY - arcR - 8 * u);

  // Geometric Architectural Triangle Fulcrum + Horizontal Base Line
  const fulcH = 74 * u;
  const fulcW = 54 * u;
  ctx.strokeStyle = "rgba(242,241,236,0.52)";
  ctx.lineWidth = 1.8 * u;
  ctx.beginPath();
  ctx.moveTo(cx, pivotY);
  ctx.lineTo(cx - fulcW * 0.5, pivotY + fulcH);
  ctx.lineTo(cx + fulcW * 0.5, pivotY + fulcH);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 120 * u, pivotY + fulcH);
  ctx.lineTo(cx + 120 * u, pivotY + fulcH);
  ctx.stroke();

  // Tilting Balance Beam + Two Crimson-Framed Weight Cards!
  const beamW = Math.min(stage.w * 0.80, 940 * u);
  const boxW = Math.min(beamW * 0.40, 340 * u);
  const boxH = 110 * u;
  const rad = (angleDeg * Math.PI) / 180;

  ctx.save();
  ctx.translate(cx, pivotY);
  ctx.rotate(rad);

  // Beam bar
  ctx.strokeStyle = "#F2F1EC";
  ctx.lineWidth = 3.2 * u;
  ctx.beginPath();
  ctx.moveTo(-beamW * 0.5, 0);
  ctx.lineTo(beamW * 0.5, 0);
  ctx.stroke();

  // Pivot pin
  ctx.beginPath();
  ctx.arc(0, 0, 6.5 * u, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();

  const pans = [
    { side: -1, active: angleDeg < -3, title: item.leftTitle || "左侧过紧", sub: item.leftSub || "扼杀系统活力与突破" },
    { side: 1, active: angleDeg > 3, title: item.rightTitle || "右侧过松", sub: item.rightSub || "失控滑向垄断与失衡" },
  ];
  pans.forEach((pan) => {
    const px = pan.side * (beamW * 0.5 - boxW * 0.52);
    const py = -boxH - 8 * u;
    roundRectPath(ctx, px - boxW * 0.5, py, boxW, boxH, 8 * u);
    ctx.fillStyle = pan.active ? "rgba(217,56,41,0.16)" : "#17191E";
    ctx.fill();
    ctx.strokeStyle = pan.active ? accent : "rgba(217,56,41,0.45)";
    ctx.lineWidth = (pan.active ? 2.4 : 1.3) * u;
    ctx.stroke();

    ctx.fillStyle = pan.active ? "#FF6B5B" : "#E05A4E";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitText(ctx, pan.title, boxW - 28 * u, 26 * u, s => `700 ${s}px "NotoSerifSC", "NotoSansSC", serif`, 16 * u);
    ctx.fillText(pan.title, px, py + boxH * 0.36);

    ctx.fillStyle = "rgba(242,241,236,0.78)";
    fitText(ctx, pan.sub, boxW - 28 * u, 15 * u, s => `500 ${s}px "NotoSansSC", sans-serif`, 11 * u);
    ctx.fillText(pan.sub, px, py + boxH * 0.70);
  });
  ctx.restore();

  // Conclusion rising smoothly underneath the fulcrum when equilibrium returns!
  if (item.conclusion) {
    const cp = easeOutExpo(clamp01((normT - 0.76) / 0.16));
    if (cp > 0.02) {
      ctx.save();
      ctx.globalAlpha = env.alpha * cp;
      ctx.fillStyle = "#F5F4EF";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      fitText(ctx, item.conclusion, stage.w * 0.84, 24 * u, px => `600 ${px}px "NotoSerifSC", serif`, 15 * u);
      ctx.fillText(item.conclusion, cx, pivotY + fulcH + 34 * u + (1 - cp) * 14 * u);
      ctx.restore();
    }
  }
  ctx.restore();
}

export const COMPONENT_DISPATCH = {
  kinetic_checklist_gauge: drawKineticChecklistGauge,
  hub_spoke_mindmap: drawHubSpokeMindmap,
  tiered_gold_bars: drawTieredGoldBars,
  hero_metric_matrix: drawHeroMetricMatrix,
  focus_zoom_kanban: drawFocusZoomKanban,
  three_col_capability: drawThreeColCapability,
  sticky_note_board: drawStickyNoteBoard,
  live_floating_notes: drawLiveFloatingNotes,
  token_waveform_timeline: drawTokenWaveformTimeline,
  live_glass_hud_deck: drawLiveGlassHudDeck,
  refracting_pixel_hud: drawRefractingPixelHud,
  behind_person_hero: drawBehindPersonHero,
  video_loupe_callout: drawVideoLoupeCallout,
  editorial_chapter_overlay: drawEditorialChapterOverlay,
  distribution_morph_chart: drawDistributionMorphChart,
  telemetry_input_bus: drawTelemetryInputBus,
  waffle_100_matrix: drawWaffle100Matrix,
  document_highlight_ring: drawDocumentHighlightRing,
  three_step_contrast_cards: drawThreeStepContrastCards,
  physics_balance_beam: drawPhysicsBalanceBeam,
};
