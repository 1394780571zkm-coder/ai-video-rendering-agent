// Multi-Chart Dark-Lab Evidence Library (6 Additional Chart Families)
// Unified Visual DNA: Pure Obsidian Backdrop, Translucent Glass Panel, 3-Tier Luminance,
// Dual-Pass Selective Bloom, 12 Principles of Animation, 2.5D Parallax & Split-Screen Paper Ready.
// Chart Types:
//   1. donut_pie         (精密环形图/饼图：刻度外环 + 错峰扫绘 + 弹性炸出切片 + 肘形标注 + 中心计数)
//   2. bar_compare       (精密对比柱图：线框退让柱 + 发光高亮柱 + 水平阈值线 + 跨柱倍差卡尺)
//   3. scatter_regression(二维散点与回归趋势图：象限网格 + 弹性点云 + 发光回归线与置信带 + 异常簇包围盒)
//   4. radar_web         (多维能力雷达图：同心蛛网扩伸 + 银灰基准多边形 + 发光突破多边形 + 顶点雷达靶)
//   5. stacked_area      (堆叠面积结构演化图：层叠流带扫绘 + 主体层聚光 + 起止截面占比对比卡尺)
//   6. funnel_flow       (精密转化漏斗流向图：贝塞尔发光主干流 + 巡游光子 + 向下剥离损耗分支 + 瓶颈锁焦)

import {
  clamp, lerp, invLerp, expoOut, cubicOut, cubicInOut, quintInOut,
  backOut, springPop, staggerProgress, presenceEnvelope, milestoneCounter, mulberry32,
} from "./motion.mjs";
import { roundRectPath, drawProtectedPill, drawGlowDot } from "./kit.mjs";

const FONT_SANS = '"Bahnschrift", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif';
const FONT_MONO = '"Consolas", "Cascadia Mono", "Bahnschrift", monospace';

// ============================================================================
// 1. DONUT / PIE BREAKDOWN CHART (精密环形/饼图)
// ============================================================================
export function renderDonutPieChart({ ctx, bloomCtx, plotRect, spec, beats, palette, time, scaleRef }) {
  const slices = spec.slices || [
    { label: "核心算力开销", value: 58.4, unit: "%" },
    { label: "显存带宽等待", value: 21.6, unit: "%" },
    { label: "跨卡通信同步", value: 12.2, unit: "%" },
    { label: "调度与框架开销", value: 7.8, unit: "%" },
  ];
  const total = Math.max(1e-6, slices.reduce((s, d) => s + Number(d.value || 0), 0));
  const innerRatio = clamp(spec.innerRatio ?? 0.54, 0, 0.78); // 0 = solid pie, 0.54 = precision donut

  const cx = plotRect.x + plotRect.w * 0.5;
  const cy = plotRect.y + plotRect.h * 0.52;
  const outerR = Math.min(plotRect.w * 0.34, plotRect.h * 0.39);
  const innerR = outerR * innerRatio;

  // Compute beat states
  const estBeat = beats.find((b) => b.type === "establish") || { start: 0, end: 2.8 };
  const ringP = expoOut(invLerp(estBeat.start + 0.05, estBeat.start + 0.85, time));
  const sweepP = invLerp(estBeat.start + 0.40, estBeat.start + 2.05, time);

  // Determine which slice is currently spotlighted/exploded
  const sliceFocus = new Array(slices.length).fill(0);
  let activeFocusMax = 0;
  let activeCenterTitle = spec.centerTitle || "结构占比";
  let activeCenterValue = spec.centerValue || "100%";
  let activeCalloutNote = "";
  let focusProgressForCounter = sweepP;

  for (const b of beats) {
    const isLast = b === beats[beats.length - 1];
    const effEnd = isLast ? b.end + 10 : b.end;
    const env = presenceEnvelope(time, b.start, effEnd, 0.32, 0.34);
    if (env <= 0.005) continue;
    const p = b.params || {};
    if (b.type === "slice_focus" || b.type === "explode_slice" || b.type === "paper_evidence" || b.type === "interval_envelope") {
      const idxList = Array.isArray(p.sliceIndices)
        ? p.sliceIndices
        : [p.sliceIndex ?? 0];
      for (const idx of idxList) {
        if (idx >= 0 && idx < slices.length) {
          sliceFocus[idx] = Math.max(sliceFocus[idx], env);
          activeFocusMax = Math.max(activeFocusMax, env);
        }
      }
      if (env > 0.35 && idxList.length === 1 && slices[idxList[0]]) {
        const s = slices[idxList[0]];
        activeCenterTitle = p.centerTitle || s.label;
        const cntVal = milestoneCounter(invLerp(b.start + 0.1, b.start + 1.15, time), 0, s.value);
        activeCenterValue = `${cntVal.toFixed(1)}${s.unit || "%"}`;
        activeCalloutNote = p.note || "";
        focusProgressForCounter = invLerp(b.start, b.start + 1.0, time);
      } else if (env > 0.35 && p.centerValue) {
        activeCenterTitle = p.centerTitle || activeCenterTitle;
        activeCenterValue = p.centerValue;
      }
    }
  }

  ctx.save();

  // Outer precision astronomical/instrument degree dial (360° micro-ticks)
  const dialR = outerR + 18 * scaleRef;
  ctx.globalAlpha = ringP * 0.55;
  ctx.strokeStyle = palette.frameBorder;
  ctx.lineWidth = 1.2 * scaleRef;
  ctx.beginPath();
  ctx.arc(cx, cy, dialR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ringP);
  ctx.stroke();

  const tickCount = 72;
  ctx.strokeStyle = palette.axisLine;
  ctx.beginPath();
  for (let i = 0; i < tickCount; i++) {
    const frac = i / tickCount;
    if (frac > ringP) break;
    const ang = -Math.PI / 2 + frac * Math.PI * 2;
    const isMajor = i % 9 === 0;
    const r0 = dialR + 2 * scaleRef;
    const r1 = dialR + (isMajor ? 10 : 5) * scaleRef;
    ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
    ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
  }
  ctx.stroke();

  // Subtle rotating secondary scanner arc around outer dial (Secondary Action - zero dead frame!)
  const scanAng = -Math.PI / 2 + time * 0.55;
  ctx.globalAlpha = ringP * 0.45;
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 2.0 * scaleRef;
  ctx.beginPath();
  ctx.arc(cx, cy, dialR + 13 * scaleRef, scanAng, scanAng + 0.48);
  ctx.stroke();

  // Draw each slice with staggered angular sweep + radial elastic explode + selective bloom
  let accAngle = -Math.PI / 2;
  const gapAng = 0.022;
  const deferredLabels = [];

  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    const span = (s.value / total) * Math.PI * 2;
    const a0 = accAngle + gapAng * 0.5;
    const a1 = accAngle + span - gapAng * 0.5;
    const midA = (a0 + a1) * 0.5;
    accAngle += span;

    const localSweep = staggerProgress(sweepP, i, slices.length, 0.52);
    if (localSweep <= 0.005) continue;
    const curA1 = lerp(a0, a1, cubicOut(localSweep));

    const focus = sliceFocus[i];
    // Principle 1 & 3 (Elastic Explode + Staging Dim)
    const explodeDist = focus > 0.01 ? backOut(focus, 1.55) * 18 * scaleRef : 0;
    const sx = cx + Math.cos(midA) * explodeDist;
    const sy = cy + Math.sin(midA) * explodeDist;
    const dimAlpha = activeFocusMax > 0.01 ? lerp(1.0, 0.28, activeFocusMax * (1 - focus)) : 1.0;

    const drawSlicePath = (targetCtx, rOut, rIn) => {
      targetCtx.beginPath();
      targetCtx.arc(sx, sy, rOut, a0, curA1);
      if (rIn > 2) {
        targetCtx.arc(sx, sy, rIn, curA1, a0, true);
      } else {
        targetCtx.lineTo(sx, sy);
      }
      targetCtx.closePath();
    };

    // Tiered luminance fill: muted technical slate for context slices vs glowing accent for hero slice!
    const isHero = focus > 0.15 || (activeFocusMax < 0.05 && i === 0);
    const tierAlpha = isHero ? lerp(0.24, 0.34, focus) : (0.14 - Math.min(0.08, i * 0.02)) * dimAlpha;

    ctx.save();
    ctx.globalAlpha = 1;
    drawSlicePath(ctx, outerR, innerR);
    ctx.fillStyle = isHero ? palette.accent : palette.ensembleStroke;
    ctx.globalAlpha = tierAlpha;
    ctx.fill();

    // Precision architectural stroke rim
    ctx.globalAlpha = isHero ? lerp(0.85, 1.0, focus) : 0.42 * dimAlpha;
    ctx.strokeStyle = isHero ? palette.accentBright : palette.ensembleStroke;
    ctx.lineWidth = (isHero ? 2.4 : 1.3) * scaleRef;
    ctx.stroke();

    // Bright outer rim arc on focused slice + Selective Bloom!
    if (isHero) {
      ctx.beginPath();
      ctx.arc(sx, sy, outerR, a0, curA1);
      ctx.strokeStyle = palette.accentBright;
      ctx.lineWidth = 3.8 * scaleRef;
      ctx.stroke();

      if (bloomCtx) {
        bloomCtx.save();
        bloomCtx.globalAlpha = lerp(0.55, 0.92, focus);
        bloomCtx.strokeStyle = palette.accent;
        bloomCtx.lineWidth = 7.5 * scaleRef;
        bloomCtx.beginPath();
        bloomCtx.arc(sx, sy, outerR, a0, curA1);
        bloomCtx.stroke();
        bloomCtx.restore();
      }
    }
    ctx.restore();

    // Collect crisp elbow leader callout for slices once drawn
    if (localSweep > 0.72) {
      const lblAlpha = clamp((localSweep - 0.72) / 0.28) * (focus > 0.1 ? 1.0 : dimAlpha);
      deferredLabels.push({ s, i, sx, sy, midA, focus, lblAlpha, isHero });
    }
  }

  // Center Telemetry HUD Readout (when donut mode innerR > 42px)
  if (innerR > 42 * scaleRef && ringP > 0.35) {
    ctx.save();
    ctx.globalAlpha = expoOut(invLerp(0.35, 0.9, ringP));
    // Inner hairline reticle ring
    ctx.strokeStyle = palette.frameBorder;
    ctx.lineWidth = 1.1 * scaleRef;
    ctx.beginPath();
    ctx.arc(cx, cy, innerR - 12 * scaleRef, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = palette.metaText;
    ctx.font = `600 ${Math.round(16 * scaleRef)}px ${FONT_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(activeCenterTitle, cx, cy - 8 * scaleRef, innerR * 1.65);

    ctx.fillStyle = activeFocusMax > 0.2 ? palette.accentBright : palette.titleText;
    ctx.font = `700 ${Math.round(36 * scaleRef)}px ${FONT_MONO}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(activeCenterValue, cx, cy + 2 * scaleRef, innerR * 1.75);

    if (activeCalloutNote && activeFocusMax > 0.35) {
      ctx.fillStyle = palette.accent;
      ctx.font = `600 ${Math.round(14 * scaleRef)}px ${FONT_SANS}`;
      ctx.fillText(activeCalloutNote, cx, cy + 48 * scaleRef, innerR * 1.6);
    }
    ctx.restore();
  }

  // Draw crisp elbow leader lines + protected pills outside the outer dial
  for (const item of deferredLabels) {
    const { s, sx, sy, midA, focus, lblAlpha, isHero } = item;
    if (lblAlpha < 0.08) continue;
    const cosA = Math.cos(midA);
    const sinA = Math.sin(midA);
    const p0x = sx + cosA * (outerR + 4 * scaleRef);
    const p0y = sy + sinA * (outerR + 4 * scaleRef);
    const p1x = sx + cosA * (outerR + 34 * scaleRef);
    const p1y = sy + sinA * (outerR + 34 * scaleRef);
    const side = cosA >= 0 ? 1 : -1;
    const p2x = p1x + side * (focus > 0.15 ? 42 : 28) * scaleRef;

    ctx.save();
    ctx.globalAlpha = lblAlpha;
    ctx.strokeStyle = isHero ? palette.accent : palette.axisLine;
    ctx.lineWidth = (isHero ? 1.8 : 1.1) * scaleRef;
    ctx.beginPath();
    ctx.moveTo(p0x, p0y);
    ctx.lineTo(p1x, p1y);
    ctx.lineTo(p2x, p1y);
    ctx.stroke();

    drawGlowDot(ctx, isHero ? bloomCtx : null, p0x, p0y, (isHero ? 4.2 : 2.6) * scaleRef,
      isHero ? "#FFFFFF" : palette.ensembleStroke, palette.accent, lblAlpha);

    const text = `${s.label}  ${Number(s.value).toFixed(1)}${s.unit || "%"}`;
    const pillOffset = side * (focus > 0.15 ? 105 : 92) * scaleRef;
    drawProtectedPill(ctx, p2x + pillOffset, p1y, text, palette, {
      alpha: lblAlpha,
      scaleRef,
      fontSize: focus > 0.15 ? 20 : 15,
      bold: focus > 0.15,
      accentText: isHero,
      boundsRect: plotRect,
    });
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// 2. PRECISION COMPARISON BAR CHART (精密对比柱状图)
// ============================================================================
export function renderBarCompareChart({ ctx, bloomCtx, plotRect, spec, beats, palette, time, scaleRef }) {
  const items = spec.bars || [
    { label: "传统架构", value: 24 },
    { label: "优化版 A", value: 38 },
    { label: "优化版 B", value: 52 },
    { label: "新一代方案", value: 91 },
  ];
  const yMin = spec.yMin ?? 0;
  const yMax = spec.yMax ?? Math.ceil(Math.max(...items.map((d) => d.value)) * 1.18);
  const unit = spec.unit || "";
  const yTicks = spec.yTicks || autoTicks(yMin, yMax, 5);
  const { x, y, w, h } = plotRect;
  const toY = (v) => y + h - ((v - yMin) / Math.max(1e-6, yMax - yMin)) * h;

  const estBeat = beats.find((b) => b.type === "establish") || { start: 0, end: 2.6 };
  const axisP = expoOut(invLerp(estBeat.start + 0.05, estBeat.start + 0.75, time));
  const gridA = expoOut(invLerp(estBeat.start + 0.35, estBeat.start + 1.0, time));
  const barsGrowP = invLerp(estBeat.start + 0.45, estBeat.start + 2.0, time);

  // Beat modifiers
  const barFocus = new Array(items.length).fill(0);
  let focusMax = 0;
  let thresholdSpec = null;
  let caliperSpec = null;

  for (const b of beats) {
    const isLast = b === beats[beats.length - 1];
    const effEnd = isLast ? b.end + 10 : b.end;
    const env = presenceEnvelope(time, b.start, effEnd, 0.30, 0.32);
    if (env <= 0.005) continue;
    const p = b.params || {};
    const locP = invLerp(b.start + 0.08, b.start + 1.05, time);

    if (b.type === "bar_focus" || b.type === "paper_evidence" || b.type === "interval_envelope") {
      const idxs = Array.isArray(p.barIndices) ? p.barIndices : [p.barIndex ?? items.length - 1];
      for (const idx of idxs) {
        if (idx >= 0 && idx < items.length) {
          barFocus[idx] = Math.max(barFocus[idx], env);
          focusMax = Math.max(focusMax, env);
        }
      }
    }
    if (b.type === "threshold_line" || (p.thresholdValue !== undefined)) {
      thresholdSpec = {
        value: p.thresholdValue ?? lerp(yMin, yMax, 0.55),
        label: p.thresholdLabel || "关键阈值",
        progress: locP,
        alpha: env,
      };
      // Auto-highlight bars exceeding threshold!
      for (let i = 0; i < items.length; i++) {
        if (items[i].value >= thresholdSpec.value) {
          barFocus[i] = Math.max(barFocus[i], env * 0.9);
          focusMax = Math.max(focusMax, env * 0.9);
        }
      }
    }
    if (b.type === "bar_caliper" || (p.fromIndex !== undefined && p.toIndex !== undefined)) {
      const iA = p.fromIndex ?? 0;
      const iB = p.toIndex ?? items.length - 1;
      barFocus[iA] = Math.max(barFocus[iA], env);
      barFocus[iB] = Math.max(barFocus[iB], env);
      focusMax = Math.max(focusMax, env);
      caliperSpec = {
        fromIndex: iA,
        toIndex: iB,
        label: p.label || "显著落差",
        progress: locP,
        alpha: env,
      };
    }
  }

  ctx.save();
  // Grid & L-Axis
  drawBasicCartesianAxes(ctx, plotRect, {
    axisP, gridA, yMin, yMax, yTicks,
    xLabel: spec.xLabel || "",
    yLabel: spec.yLabel || "指标数值",
    palette, scaleRef,
  });

  // Bars with piano-key elastic spring rise
  const slotW = w / items.length;
  const barW = Math.min(118 * scaleRef, slotW * 0.52);
  const barCenters = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const cx = x + slotW * (i + 0.5);
    const localU = staggerProgress(barsGrowP, i, items.length, 0.58);
    const rise = localU <= 0 ? 0 : Math.max(0, backOut(localU, 1.15));
    const curVal = lerp(yMin, it.value, clamp(rise, 0, 1.06));
    const topY = toY(curVal);
    const bh = Math.max(0, y + h - topY);
    barCenters.push({ cx, topY: toY(it.value), value: it.value });

    const focus = barFocus[i];
    const dim = focusMax > 0.01 ? lerp(1.0, 0.30, focusMax * (1 - focus)) : 1.0;
    const isHero = focus > 0.15;

    if (bh > 1) {
      const bx = cx - barW * 0.5;
      // Architectural translucent fill
      ctx.save();
      ctx.fillStyle = isHero ? palette.accent : palette.ensembleStroke;
      ctx.globalAlpha = isHero ? lerp(0.18, 0.28, focus) : 0.11 * dim;
      roundRectPath(ctx, bx, topY, barW, bh, 4 * scaleRef);
      ctx.fill();

      // Subtle horizontal scan hatch inside hero bar (precision telemetry aesthetic!)
      if (isHero) {
        ctx.save();
        roundRectPath(ctx, bx, topY, barW, bh, 4 * scaleRef);
        ctx.clip();
        ctx.strokeStyle = palette.accent;
        ctx.globalAlpha = 0.16 * focus;
        ctx.lineWidth = 1;
        const scanOff = (time * 24) % 14;
        for (let hy = y + h - scanOff; hy > topY; hy -= 14 * scaleRef) {
          ctx.beginPath();
          ctx.moveTo(bx, hy);
          ctx.lineTo(bx + barW, hy);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Crisp structural outline
      ctx.strokeStyle = isHero ? palette.accentBright : palette.axisLine;
      ctx.globalAlpha = isHero ? 0.95 : 0.58 * dim;
      ctx.lineWidth = (isHero ? 2.2 : 1.3) * scaleRef;
      roundRectPath(ctx, bx, topY, barW, bh, 4 * scaleRef);
      ctx.stroke();

      // Luminous glowing top cap + Selective Bloom!
      if (isHero) {
        ctx.strokeStyle = "#FFFFFF";
        ctx.globalAlpha = 0.92 * focus;
        ctx.lineWidth = 3.2 * scaleRef;
        ctx.beginPath();
        ctx.moveTo(bx + 2, topY + 1);
        ctx.lineTo(bx + barW - 2, topY + 1);
        ctx.stroke();

        if (bloomCtx) {
          bloomCtx.save();
          bloomCtx.globalAlpha = 0.85 * focus;
          bloomCtx.strokeStyle = palette.accent;
          bloomCtx.lineWidth = 7 * scaleRef;
          bloomCtx.beginPath();
          bloomCtx.moveTo(bx, topY);
          bloomCtx.lineTo(bx + barW, topY);
          bloomCtx.stroke();
          bloomCtx.fillStyle = palette.accent;
          bloomCtx.globalAlpha = 0.22 * focus;
          bloomCtx.fillRect(bx, topY, barW, bh);
          bloomCtx.restore();
        }
      }
      ctx.restore();
    }

    // Numeric value above bar (rolling milestone readout!)
    if (localU > 0.25) {
      const dispVal = Number.isInteger(it.value) ? Math.round(lerp(yMin, it.value, clamp(localU))) : lerp(yMin, it.value, clamp(localU)).toFixed(1);
      ctx.save();
      ctx.globalAlpha = clamp((localU - 0.25) / 0.4) * (isHero ? 1.0 : dim);
      ctx.fillStyle = isHero ? palette.accentBright : palette.titleText;
      ctx.font = `700 ${Math.round((isHero ? 22 : 17) * scaleRef)}px ${FONT_MONO}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(`${dispVal}${unit}`, cx, topY - 10 * scaleRef);
      ctx.restore();
    }

    // X-axis category label
    if (gridA > 0.1) {
      ctx.save();
      ctx.globalAlpha = gridA * (isHero ? 1.0 : Math.max(0.45, dim));
      ctx.fillStyle = isHero ? palette.titleText : palette.axisTickText;
      ctx.font = `${isHero ? 700 : 500} ${Math.round(16 * scaleRef)}px ${FONT_SANS}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(it.label, cx, y + h + 14 * scaleRef, slotW * 0.92);
      ctx.restore();
    }
  }

  // Horizontal Threshold Cutoff Line
  if (thresholdSpec && thresholdSpec.progress > 0.01) {
    const ty = toY(thresholdSpec.value);
    const tp = expoOut(thresholdSpec.progress);
    ctx.save();
    ctx.globalAlpha = thresholdSpec.alpha;
    ctx.strokeStyle = palette.accentBright;
    ctx.lineWidth = 2.0 * scaleRef;
    ctx.setLineDash([8 * scaleRef, 5 * scaleRef]);
    ctx.beginPath();
    ctx.moveTo(x, ty);
    ctx.lineTo(x + w * tp, ty);
    ctx.stroke();
    ctx.setLineDash([]);

    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.globalAlpha = thresholdSpec.alpha * 0.55;
      bloomCtx.strokeStyle = palette.accent;
      bloomCtx.lineWidth = 5 * scaleRef;
      bloomCtx.beginPath();
      bloomCtx.moveTo(x, ty);
      bloomCtx.lineTo(x + w * tp, ty);
      bloomCtx.stroke();
      bloomCtx.restore();
    }

    if (tp > 0.35) {
      drawProtectedPill(ctx, x + 122 * scaleRef, ty - 24 * scaleRef, thresholdSpec.label, palette, {
        alpha: thresholdSpec.alpha * expoOut((tp - 0.35) / 0.65),
        scaleRef, fontSize: 18, bold: true, accentText: true, boundsRect: plotRect,
      });
    }
    ctx.restore();
  }

  // Cross-Bar Multiplier / Gap Caliper
  if (caliperSpec && caliperSpec.progress > 0.01) {
    const a = barCenters[caliperSpec.fromIndex];
    const b = barCenters[caliperSpec.toIndex];
    if (a && b) {
      const cp = expoOut(caliperSpec.progress);
      const railY = Math.min(a.topY, b.topY) - 46 * scaleRef;
      const safeRailY = Math.max(y + 24 * scaleRef, railY);
      ctx.save();
      ctx.globalAlpha = caliperSpec.alpha;
      ctx.strokeStyle = palette.accentBright;
      ctx.lineWidth = 2.2 * scaleRef;
      ctx.beginPath();
      ctx.moveTo(a.cx, a.topY - 34 * scaleRef);
      ctx.lineTo(a.cx, safeRailY);
      ctx.lineTo(lerp(a.cx, b.cx, cp), safeRailY);
      if (cp > 0.85) {
        ctx.lineTo(b.cx, b.topY - 34 * scaleRef);
      }
      ctx.stroke();

      drawGlowDot(ctx, bloomCtx, a.cx, safeRailY, 4.2 * scaleRef, "#FFFFFF", palette.accent, caliperSpec.alpha);
      if (cp > 0.85) {
        drawGlowDot(ctx, bloomCtx, b.cx, safeRailY, 4.2 * scaleRef, "#FFFFFF", palette.accent, caliperSpec.alpha);
      }
      if (cp > 0.4) {
        drawProtectedPill(ctx, (a.cx + b.cx) * 0.5, safeRailY, caliperSpec.label, palette, {
          alpha: caliperSpec.alpha * expoOut((cp - 0.4) / 0.6),
          scaleRef, fontSize: 22, bold: true, accentText: true, boundsRect: plotRect,
        });
      }
      ctx.restore();
    }
  }

  ctx.restore();
}

// ============================================================================
// 3. 2D SCATTER & REGRESSION CORRELATION CHART (二维散点回归与簇框图)
// ============================================================================
export function renderScatterRegressionChart({ ctx, bloomCtx, plotRect, spec, beats, palette, time, scaleRef }) {
  const xMin = spec.xMin ?? 0;
  const xMax = spec.xMax ?? 100;
  const yMin = spec.yMin ?? 0;
  const yMax = spec.yMax ?? 100;
  const xTicks = spec.xTicks || autoTicks(xMin, xMax, 6);
  const yTicks = spec.yTicks || autoTicks(yMin, yMax, 5);
  const { x, y, w, h } = plotRect;
  const toX = (dx) => x + ((dx - xMin) / Math.max(1e-6, xMax - xMin)) * w;
  const toY = (dy) => y + h - ((dy - yMin) / Math.max(1e-6, yMax - yMin)) * h;

  // Deterministic scientific scatter cloud + optional outlier cluster
  const rng = mulberry32(spec.seed ?? 7731);
  const count = spec.pointCount ?? 58;
  const slope = spec.slope ?? 0.72;
  const intercept = spec.intercept ?? 14;
  const pts = [];
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count;
    const dx = lerp(xMin + (xMax - xMin) * 0.06, xMax - (xMax - xMin) * 0.06, clamp(u + (rng() - 0.5) * 0.08));
    const trendY = intercept + slope * (dx - xMin) * ((yMax - yMin) / (xMax - xMin));
    const noise = (rng() - 0.5) * (yMax - yMin) * (spec.spread ?? 0.22);
    const dy = clamp(trendY + noise, yMin + 3, yMax - 3);
    pts.push({ x: dx, y: dy, outlier: false });
  }
  // Add a distinct high-leverage outlier cluster (upper-left or upper-right)
  const outCluster = spec.outlierCluster || { cx: lerp(xMin, xMax, 0.78), cy: lerp(yMin, yMax, 0.84), count: 10 };
  const outliers = [];
  for (let i = 0; i < (outCluster.count ?? 10); i++) {
    const ox = clamp(outCluster.cx + (rng() - 0.5) * (xMax - xMin) * 0.16, xMin + 4, xMax - 4);
    const oy = clamp(outCluster.cy + (rng() - 0.5) * (yMax - yMin) * 0.15, yMin + 4, yMax - 4);
    const pt = { x: ox, y: oy, outlier: true };
    outliers.push(pt);
    pts.push(pt);
  }

  const estBeat = beats.find((b) => b.type === "establish") || { start: 0, end: 2.6 };
  const axisP = expoOut(invLerp(estBeat.start + 0.05, estBeat.start + 0.72, time));
  const gridA = expoOut(invLerp(estBeat.start + 0.30, estBeat.start + 0.95, time));
  const popP = invLerp(estBeat.start + 0.45, estBeat.start + 2.1, time);

  let regSpec = null;
  let boxSpec = null;
  for (const b of beats) {
    const isLast = b === beats[beats.length - 1];
    const effEnd = isLast ? b.end + 10 : b.end;
    const env = presenceEnvelope(time, b.start, effEnd, 0.30, 0.32);
    if (env <= 0.005) continue;
    const p = b.params || {};
    const locP = invLerp(b.start + 0.1, b.start + 1.25, time);
    if (b.type === "regression_fit" || b.type === "consensus_trend") {
      regSpec = { progress: locP, alpha: env, label: p.label || "拟合主趋势 R²=0.89" };
    }
    if (b.type === "cluster_box" || b.type === "interval_envelope" || b.type === "paper_evidence") {
      boxSpec = {
        progress: b.type === "paper_evidence" ? 1 : locP,
        alpha: env,
        label: p.boxLabel || p.label || "异常高敏样本簇",
      };
    }
  }

  ctx.save();
  drawBasicCartesianAxes(ctx, plotRect, {
    axisP, gridA, xMin, xMax, yMin, yMax, xTicks, yTicks,
    xLabel: spec.xLabel || "投入强度",
    yLabel: spec.yLabel || "观测响应",
    palette, scaleRef, showXGrid: true,
  });

  // Fitted regression corridor & glowing line
  if (regSpec && regSpec.progress > 0.01) {
    const rp = expoOut(regSpec.progress);
    const x0 = xMin + (xMax - xMin) * 0.04;
    const x1 = lerp(x0, xMax - (xMax - xMin) * 0.04, rp);
    const y0 = clamp(intercept + slope * (x0 - xMin) * ((yMax - yMin) / (xMax - xMin)), yMin, yMax);
    const y1 = clamp(intercept + slope * (x1 - xMin) * ((yMax - yMin) / (xMax - xMin)), yMin, yMax);
    const bandPx = 28 * scaleRef;

    ctx.save();
    ctx.globalAlpha = regSpec.alpha * 0.85;
    ctx.fillStyle = palette.accentBand;
    ctx.beginPath();
    ctx.moveTo(toX(x0), toY(y0) - bandPx);
    ctx.lineTo(toX(x1), toY(y1) - bandPx);
    ctx.lineTo(toX(x1), toY(y1) + bandPx);
    ctx.lineTo(toX(x0), toY(y0) + bandPx);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = palette.accentBright;
    ctx.lineWidth = 3.0 * scaleRef;
    ctx.beginPath();
    ctx.moveTo(toX(x0), toY(y0));
    ctx.lineTo(toX(x1), toY(y1));
    ctx.stroke();

    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.globalAlpha = regSpec.alpha * 0.88;
      bloomCtx.strokeStyle = palette.accent;
      bloomCtx.lineWidth = 6.5 * scaleRef;
      bloomCtx.beginPath();
      bloomCtx.moveTo(toX(x0), toY(y0));
      bloomCtx.lineTo(toX(x1), toY(y1));
      bloomCtx.stroke();
      bloomCtx.restore();
    }

    if (rp > 0.5) {
      drawProtectedPill(ctx, toX(lerp(x0, x1, 0.55)), toY(lerp(y0, y1, 0.55)) - 44 * scaleRef, regSpec.label, palette, {
        alpha: regSpec.alpha * expoOut((rp - 0.5) / 0.5),
        scaleRef, fontSize: 20, bold: true, accentText: true, boundsRect: plotRect,
      });
    }
    ctx.restore();
  }

  // Scatter points elastic pop-in
  const dimBase = boxSpec ? lerp(1.0, 0.32, boxSpec.alpha) : 1.0;
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    const pu = staggerProgress(popP, i, pts.length, 0.72);
    if (pu <= 0.01) continue;
    const sc = backOut(pu, 1.8);
    const px = toX(pt.x);
    const py = toY(pt.y);
    const isLit = pt.outlier && boxSpec && boxSpec.alpha > 0.1;
    const breathe = 0.88 + 0.12 * Math.sin(time * 2.5 + i * 0.7);

    ctx.save();
    ctx.globalAlpha = clamp(pu * 1.4) * (isLit ? 1.0 : dimBase);
    ctx.strokeStyle = isLit ? palette.accentBright : palette.ensembleStroke;
    ctx.lineWidth = (isLit ? 1.9 : 1.3) * scaleRef;
    ctx.beginPath();
    ctx.arc(px, py, (isLit ? 6.8 : 4.8) * scaleRef * sc * breathe, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = isLit ? "#FFFFFF" : palette.accent;
    ctx.beginPath();
    ctx.arc(px, py, (isLit ? 2.8 : 2.0) * scaleRef * sc, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (bloomCtx && isLit) {
      bloomCtx.save();
      bloomCtx.globalAlpha = boxSpec.alpha * 0.72 * breathe;
      bloomCtx.fillStyle = palette.accent;
      bloomCtx.beginPath();
      bloomCtx.arc(px, py, 8 * scaleRef * sc, 0, Math.PI * 2);
      bloomCtx.fill();
      bloomCtx.restore();
    }
  }

  // Outlier Cluster Bounding Envelope + Dual-Axis Projection Brackets
  if (boxSpec && boxSpec.progress > 0.01 && outliers.length > 0) {
    const bp = expoOut(boxSpec.progress);
    const padPx = 18 * scaleRef;
    const minPxX = Math.min(...outliers.map((o) => toX(o.x))) - padPx;
    const maxPxX = Math.max(...outliers.map((o) => toX(o.x))) + padPx;
    const minPxY = Math.min(...outliers.map((o) => toY(o.y))) - padPx;
    const maxPxY = Math.max(...outliers.map((o) => toY(o.y))) + padPx;
    const bw = maxPxX - minPxX;
    const bh = maxPxY - minPxY;

    ctx.save();
    ctx.globalAlpha = boxSpec.alpha * bp;
    ctx.fillStyle = palette.accentBand;
    ctx.fillRect(minPxX, minPxY, bw, bh);
    ctx.strokeStyle = palette.accentBright;
    ctx.lineWidth = 2.0 * scaleRef;
    ctx.strokeRect(minPxX, minPxY, bw, bh);

    // Axis projection highlight bars
    ctx.strokeStyle = palette.accentBright;
    ctx.lineWidth = 3.8 * scaleRef;
    ctx.beginPath();
    ctx.moveTo(x, minPxY); ctx.lineTo(x, maxPxY);
    ctx.moveTo(minPxX, y + h); ctx.lineTo(maxPxX, y + h);
    ctx.stroke();

    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.globalAlpha = boxSpec.alpha * 0.65 * bp;
      bloomCtx.strokeStyle = palette.accent;
      bloomCtx.lineWidth = 5.5 * scaleRef;
      bloomCtx.strokeRect(minPxX, minPxY, bw, bh);
      bloomCtx.restore();
    }

    if (bp > 0.4) {
      drawProtectedPill(ctx, minPxX + bw * 0.5, minPxY - 28 * scaleRef, boxSpec.label, palette, {
        alpha: boxSpec.alpha * expoOut((bp - 0.4) / 0.6),
        scaleRef, fontSize: 20, bold: true, accentText: true, boundsRect: plotRect,
      });
    }
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// 4. MULTI-AXIS RADAR / SPIDER COMPARISON CHART (多维能力雷达图)
// ============================================================================
export function renderRadarWebChart({ ctx, bloomCtx, plotRect, spec, beats, palette, time, scaleRef }) {
  const axes = spec.axes || ["吞吐量", "低延迟", "能效比", "长上下文", "稳定性", "成本控制"];
  const baseline = spec.baseline || [52, 48, 44, 56, 62, 58];
  const hero = spec.hero || [88, 92, 84, 90, 76, 82];
  const N = axes.length;

  const cx = plotRect.x + plotRect.w * 0.5;
  const cy = plotRect.y + plotRect.h * 0.52;
  const maxR = Math.min(plotRect.w * 0.35, plotRect.h * 0.40);

  const estBeat = beats.find((b) => b.type === "establish") || { start: 0, end: 2.5 };
  const webP = expoOut(invLerp(estBeat.start + 0.05, estBeat.start + 0.95, time));
  const baseP = expoOut(invLerp(estBeat.start + 0.65, estBeat.start + 1.85, time));

  let heroP = 0;
  let heroAlpha = 0;
  let focusVertices = [];
  let heroDeltaNote = "";

  for (const b of beats) {
    const isLast = b === beats[beats.length - 1];
    const effEnd = isLast ? b.end + 10 : b.end;
    const env = presenceEnvelope(time, b.start, effEnd, 0.30, 0.32);
    if (env <= 0.005) continue;
    const p = b.params || {};
    if (b.type === "radar_compare" || b.type === "paper_evidence" || b.type === "interval_envelope" || b.type === "inflection_lock") {
      const lp = b.type === "radar_compare" ? invLerp(b.start + 0.1, b.start + 1.35, time) : 1.0;
      heroP = Math.max(heroP, springPop(lp, 2.0, 4.8));
      heroAlpha = Math.max(heroAlpha, env);
      if (Array.isArray(p.focusVertices)) focusVertices = p.focusVertices;
      if (p.deltaNote) heroDeltaNote = p.deltaNote;
    }
  }

  const ptAt = (idx, val0to100) => {
    const ang = -Math.PI / 2 + (idx / N) * Math.PI * 2;
    const r = maxR * (val0to100 / 100);
    return { x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r, ang };
  };

  ctx.save();

  // Concentric polygonal web rings (20%..100%)
  for (let ring = 1; ring <= 5; ring++) {
    const rFrac = (ring / 5) * webP;
    ctx.strokeStyle = ring === 5 ? palette.axisLine : palette.gridLine;
    ctx.lineWidth = (ring === 5 ? 1.5 : 1.0) * scaleRef;
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const p = ptAt(i, rFrac * 100);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.stroke();
  }

  // Radial spoke axes + outer axis titles
  for (let i = 0; i < N; i++) {
    const tip = ptAt(i, 100 * webP);
    ctx.strokeStyle = palette.gridLine;
    ctx.lineWidth = 1.2 * scaleRef;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();

    if (webP > 0.6) {
      const lp = ptAt(i, 117);
      const isHighlightAxis = focusVertices.includes(i);
      ctx.fillStyle = isHighlightAxis ? palette.accentBright : palette.titleText;
      ctx.font = `${isHighlightAxis ? 700 : 600} ${Math.round(18 * scaleRef)}px ${FONT_SANS}`;
      ctx.textAlign = Math.abs(Math.cos(lp.ang)) < 0.2 ? "center" : (Math.cos(lp.ang) > 0 ? "left" : "right");
      ctx.textBaseline = "middle";
      ctx.fillText(axes[i], lp.x, lp.y);
    }
  }

  // Baseline wireframe polygon (retreating slate context)
  if (baseP > 0.01) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const p = ptAt(i, baseline[i] * baseP);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = palette.ensembleStroke;
    ctx.globalAlpha = 0.10;
    ctx.fill();
    ctx.strokeStyle = palette.ensembleStroke;
    ctx.globalAlpha = heroAlpha > 0.2 ? 0.38 : 0.72;
    ctx.lineWidth = 1.8 * scaleRef;
    ctx.setLineDash([6 * scaleRef, 4 * scaleRef]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Hero luminous polygon + Selective Bloom + Breathing Radar Vertices
  if (heroP > 0.01 && heroAlpha > 0.01) {
    const traceHero = (targetCtx) => {
      targetCtx.beginPath();
      for (let i = 0; i < N; i++) {
        const breathe = 1 + 0.012 * Math.sin(time * 2.1 + i * 1.1);
        const p = ptAt(i, hero[i] * clamp(heroP, 0, 1.08) * breathe);
        if (i === 0) targetCtx.moveTo(p.x, p.y);
        else targetCtx.lineTo(p.x, p.y);
      }
      targetCtx.closePath();
    };

    ctx.save();
    ctx.globalAlpha = heroAlpha;
    traceHero(ctx);
    ctx.fillStyle = palette.accentAreaDeep;
    ctx.fill();
    ctx.strokeStyle = palette.accentBright;
    ctx.lineWidth = 2.8 * scaleRef;
    ctx.stroke();
    ctx.restore();

    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.globalAlpha = heroAlpha * 0.85;
      traceHero(bloomCtx);
      bloomCtx.strokeStyle = palette.accent;
      bloomCtx.lineWidth = 6.5 * scaleRef;
      bloomCtx.stroke();
      bloomCtx.restore();
    }

    // Glowing vertices + radar rings on breakout axes
    for (let i = 0; i < N; i++) {
      const p = ptAt(i, hero[i] * clamp(heroP, 0, 1.06));
      const isFocus = focusVertices.includes(i);
      drawGlowDot(ctx, bloomCtx, p.x, p.y, (isFocus ? 5.4 : 3.6) * scaleRef, "#FFFFFF", palette.accent, heroAlpha);
      if (isFocus) {
        const cyc = (time * 0.8 + i * 0.3) % 1.0;
        ctx.save();
        ctx.globalAlpha = heroAlpha * (1 - cyc) * 0.65;
        ctx.strokeStyle = palette.accentBright;
        ctx.lineWidth = 1.6 * scaleRef;
        ctx.beginPath();
        ctx.arc(p.x, p.y, (9 + cyc * 20) * scaleRef, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (heroDeltaNote) {
      drawProtectedPill(ctx, plotRect.x + plotRect.w - 165 * scaleRef, plotRect.y + 18 * scaleRef, heroDeltaNote, palette, {
        alpha: heroAlpha, scaleRef, fontSize: 18, bold: true, accentText: true, boundsRect: plotRect,
      });
    }
  }

  // Clean bottom-left legend pills
  if (baseP > 0.4) {
    const legY = plotRect.y + 18 * scaleRef;
    drawProtectedPill(ctx, plotRect.x + 86 * scaleRef, legY, spec.baselineLabel || "基线方案", palette, {
      alpha: 0.78, scaleRef, fontSize: 15, boundsRect: plotRect,
    });
    if (heroAlpha > 0.2) {
      drawProtectedPill(ctx, plotRect.x + 216 * scaleRef, legY, spec.heroLabel || "新一代方案", palette, {
        alpha: heroAlpha, scaleRef, fontSize: 15, bold: true, accentText: true, boundsRect: plotRect,
      });
    }
  }

  ctx.restore();
}

// ============================================================================
// 5. STACKED AREA COMPOSITION EVOLUTION CHART (堆叠面积结构演化图)
// ============================================================================
export function renderStackedAreaChart({ ctx, bloomCtx, plotRect, spec, beats, palette, time, scaleRef }) {
  const xLabels = spec.xLabels || ["2020", "2021", "2022", "2023", "2024", "2025"];
  const series = spec.series || [
    { label: "传统常规占比", values: [64, 58, 50, 41, 32, 24] },
    { label: "核心跃升结构", values: [14, 19, 27, 38, 49, 58], hero: true },
    { label: "长尾补充部分", values: [22, 23, 23, 21, 19, 18] },
  ];
  const heroIdx = Math.max(0, series.findIndex((s) => s.hero));
  const M = xLabels.length;
  const { x, y, w, h } = plotRect;
  const toX = (i) => x + (i / Math.max(1, M - 1)) * w;
  const toY = (pct) => y + h - (pct / 100) * h;

  // Compute cumulative stacks (normalized to 100%)
  const stacks = [];
  for (let s = 0; s < series.length; s++) {
    const band = [];
    for (let i = 0; i < M; i++) {
      let colSum = 0;
      for (let k = 0; k < series.length; k++) colSum += series[k].values[i];
      let lo = 0;
      for (let k = 0; k < s; k++) lo += (series[k].values[i] / Math.max(1e-6, colSum)) * 100;
      const hi = lo + (series[s].values[i] / Math.max(1e-6, colSum)) * 100;
      band.push({ lo, hi, pct: (series[s].values[i] / Math.max(1e-6, colSum)) * 100 });
    }
    stacks.push(band);
  }

  const estBeat = beats.find((b) => b.type === "establish") || { start: 0, end: 2.6 };
  const axisP = expoOut(invLerp(estBeat.start + 0.05, estBeat.start + 0.72, time));
  const gridA = expoOut(invLerp(estBeat.start + 0.30, estBeat.start + 0.95, time));
  const revealP = expoOut(invLerp(estBeat.start + 0.45, estBeat.start + 2.15, time));

  let focusHero = 0;
  let compareP = 0;
  let focusNote = "";
  for (const b of beats) {
    const isLast = b === beats[beats.length - 1];
    const effEnd = isLast ? b.end + 10 : b.end;
    const env = presenceEnvelope(time, b.start, effEnd, 0.30, 0.32);
    if (env <= 0.005) continue;
    const p = b.params || {};
    if (b.type === "layer_focus" || b.type === "paper_evidence" || b.type === "interval_envelope") {
      focusHero = Math.max(focusHero, env);
      compareP = Math.max(compareP, b.type === "layer_focus" ? invLerp(b.start + 0.15, b.start + 1.2, time) : 1.0);
      if (p.note) focusNote = p.note;
    }
  }

  ctx.save();
  drawBasicCartesianAxes(ctx, plotRect, {
    axisP, gridA, yMin: 0, yMax: 100, yTicks: [0, 25, 50, 75, 100],
    xLabel: spec.xLabel || "时间周期",
    yLabel: spec.yLabel || "结构占比 (%)",
    palette, scaleRef,
  });

  // X tick labels
  if (gridA > 0.1) {
    ctx.fillStyle = palette.axisTickText;
    ctx.font = `500 ${Math.round(15 * scaleRef)}px ${FONT_MONO}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i < M; i++) {
      ctx.fillText(xLabels[i], toX(i), y + h + 12 * scaleRef);
    }
  }

  // Clipped left-to-right flowing ribbon reveal
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y - 4, w * revealP, h + 8);
  ctx.clip();

  for (let s = 0; s < series.length; s++) {
    const isHero = s === heroIdx;
    const band = stacks[s];
    const dim = focusHero > 0.01 ? (isHero ? 1.0 : lerp(1.0, 0.32, focusHero)) : 1.0;

    ctx.beginPath();
    ctx.moveTo(toX(0), toY(band[0].hi));
    for (let i = 1; i < M; i++) ctx.lineTo(toX(i), toY(band[i].hi));
    for (let i = M - 1; i >= 0; i--) ctx.lineTo(toX(i), toY(band[i].lo));
    ctx.closePath();

    ctx.fillStyle = isHero ? palette.accent : palette.ensembleStroke;
    ctx.globalAlpha = isHero ? lerp(0.20, 0.32, focusHero) : (0.11 - s * 0.02) * dim;
    ctx.fill();

    // Top & bottom crisp boundary curves
    ctx.strokeStyle = isHero ? palette.accentBright : palette.axisLine;
    ctx.globalAlpha = isHero ? 0.96 : 0.45 * dim;
    ctx.lineWidth = (isHero ? 2.6 : 1.2) * scaleRef;
    ctx.beginPath();
    for (let i = 0; i < M; i++) {
      const px = toX(i), py = toY(band[i].hi);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();

    if (isHero && bloomCtx) {
      bloomCtx.save();
      bloomCtx.beginPath();
      bloomCtx.rect(x, y - 4, w * revealP, h + 8);
      bloomCtx.clip();
      bloomCtx.globalAlpha = lerp(0.55, 0.90, focusHero);
      bloomCtx.strokeStyle = palette.accent;
      bloomCtx.lineWidth = 6.5 * scaleRef;
      bloomCtx.beginPath();
      for (let i = 0; i < M; i++) {
        const px = toX(i), py = toY(band[i].hi);
        if (i === 0) bloomCtx.moveTo(px, py); else bloomCtx.lineTo(px, py);
      }
      bloomCtx.stroke();
      bloomCtx.restore();
    }
  }
  ctx.restore(); // unclip reveal

  // Start vs End Vertical Share Calipers on Hero Layer!
  if (focusHero > 0.05 && compareP > 0.05) {
    const hb = stacks[heroIdx];
    const cp = expoOut(compareP);
    const drawSliceCaliper = (idx, offsetSide) => {
      const cx = toX(idx);
      const yTop = toY(hb[idx].hi);
      const yBot = toY(hb[idx].lo);
      ctx.save();
      ctx.globalAlpha = focusHero * cp;
      ctx.strokeStyle = palette.accentBright;
      ctx.lineWidth = 2.6 * scaleRef;
      ctx.beginPath();
      ctx.moveTo(cx, yTop);
      ctx.lineTo(cx, yBot);
      ctx.stroke();
      drawGlowDot(ctx, bloomCtx, cx, yTop, 4.2 * scaleRef, "#FFFFFF", palette.accent, focusHero * cp);
      drawGlowDot(ctx, bloomCtx, cx, yBot, 4.2 * scaleRef, "#FFFFFF", palette.accent, focusHero * cp);
      drawProtectedPill(ctx, cx + offsetSide * 66 * scaleRef, (yTop + yBot) * 0.5, `${hb[idx].pct.toFixed(0)}%`, palette, {
        alpha: focusHero * cp, scaleRef, fontSize: 22, bold: true, accentText: true, boundsRect: plotRect,
      });
      ctx.restore();
    };
    drawSliceCaliper(0, 1);
    drawSliceCaliper(M - 1, -1);

    // Inline hero band title
    const midIdx = Math.floor(M * 0.55);
    const midY = (toY(hb[midIdx].hi) + toY(hb[midIdx].lo)) * 0.5;
    drawProtectedPill(ctx, toX(midIdx), midY, focusNote || series[heroIdx].label, palette, {
      alpha: focusHero * cp, scaleRef, fontSize: 21, bold: true, accentText: true, boundsRect: plotRect,
    });
  }

  ctx.restore();
}

// ============================================================================
// 6. PRECISION CONVERSION FUNNEL & LOSS FLOW (精密漏斗流向图)
// ============================================================================
export function renderFunnelFlowChart({ ctx, bloomCtx, plotRect, spec, beats, palette, time, scaleRef }) {
  const stages = spec.stages || [
    { label: "原始输入流量", value: 100, dropNote: "" },
    { label: "有效筛选留存", value: 64, dropNote: "-36% 噪点过滤" },
    { label: "核心链路转化", value: 29, dropNote: "-55% 瓶颈流失" },
    { label: "最终稳定达成", value: 18, dropNote: "-38% 尾端损耗" },
  ];
  const N = stages.length;
  const maxVal = Math.max(1e-6, stages[0].value);
  const { x, y, w, h } = plotRect;

  const estBeat = beats.find((b) => b.type === "establish") || { start: 0, end: 2.8 };
  const flowP = invLerp(estBeat.start + 0.15, estBeat.start + 2.35, time);

  let lockStageIdx = -1;
  let lockEnv = 0;
  let lockLabel = "";
  for (const b of beats) {
    const isLast = b === beats[beats.length - 1];
    const effEnd = isLast ? b.end + 10 : b.end;
    const env = presenceEnvelope(time, b.start, effEnd, 0.30, 0.32);
    if (env <= 0.005) continue;
    const p = b.params || {};
    if (b.type === "bottleneck_lock" || b.type === "inflection_lock" || b.type === "paper_evidence" || b.type === "interval_envelope") {
      lockStageIdx = p.stageIndex ?? 2;
      lockEnv = Math.max(lockEnv, env);
      if (p.label) lockLabel = p.label;
    }
  }

  const nodeW = Math.min(28 * scaleRef, w * 0.045);
  const usableW = w - nodeW;
  const maxBarH = h * 0.56;
  const topAnchorY = y + h * 0.16;
  const nodes = stages.map((st, idx) => {
    const nx = x + (idx / Math.max(1, N - 1)) * usableW;
    const nh = Math.max(22 * scaleRef, (st.value / maxVal) * maxBarH);
    return { ...st, idx, x: nx, y: topAnchorY, w: nodeW, h: nh };
  });

  ctx.save();

  // Draw glowing Bezier main survival ribbons & downward peeling loss branches
  for (let i = 0; i < N - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const segU = staggerProgress(flowP, i, N - 1, 0.42);
    if (segU <= 0.01) continue;
    const ep = expoOut(segU);

    const x0 = a.x + a.w;
    const x1 = b.x;
    const midX = (x0 + x1) * 0.5;
    const isBottleneckSeg = lockEnv > 0.1 && (i + 1 === lockStageIdx);

    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y, (x1 - x0) * ep + 2, h);
    ctx.clip();

    // Survival flow ribbon (top aligned from a.y..a.y+b.h to b.y..b.y+b.h)
    const traceRibbon = (targetCtx) => {
      targetCtx.beginPath();
      targetCtx.moveTo(x0, a.y);
      targetCtx.bezierCurveTo(midX, a.y, midX, b.y, x1, b.y);
      targetCtx.lineTo(x1, b.y + b.h);
      targetCtx.bezierCurveTo(midX, b.y + b.h, midX, a.y + b.h, x0, a.y + b.h);
      targetCtx.closePath();
    };
    traceRibbon(ctx);
    ctx.fillStyle = palette.accent;
    ctx.globalAlpha = isBottleneckSeg ? 0.24 : 0.16;
    ctx.fill();
    ctx.strokeStyle = palette.accentBright;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 2.0 * scaleRef;
    ctx.stroke();

    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.beginPath();
      bloomCtx.rect(x0, y, (x1 - x0) * ep + 2, h);
      bloomCtx.clip();
      bloomCtx.globalAlpha = 0.52;
      bloomCtx.strokeStyle = palette.accent;
      bloomCtx.lineWidth = 5.5 * scaleRef;
      traceRibbon(bloomCtx);
      bloomCtx.stroke();
      bloomCtx.restore();
    }

    // Downward peeling loss branch (for the dropped portion a.h - b.h!)
    const dropH = a.h - b.h;
    if (dropH > 4) {
      const dropStartY = a.y + b.h;
      const dropEndX = lerp(x0, x1, 0.58);
      const dropEndY = topAnchorY + maxBarH + 56 * scaleRef;
      ctx.beginPath();
      ctx.moveTo(x0, dropStartY);
      ctx.bezierCurveTo(lerp(x0, dropEndX, 0.65), dropStartY, dropEndX, lerp(dropStartY, dropEndY, 0.45), dropEndX, dropEndY);
      ctx.lineTo(dropEndX - dropH * 0.42, dropEndY);
      ctx.bezierCurveTo(dropEndX - dropH * 0.42, lerp(dropStartY + dropH, dropEndY, 0.55), lerp(x0, dropEndX, 0.45), dropStartY + dropH, x0, dropStartY + dropH);
      ctx.closePath();
      ctx.fillStyle = isBottleneckSeg ? palette.secondary : palette.ensembleStroke;
      ctx.globalAlpha = isBottleneckSeg ? 0.26 * lockEnv + 0.12 : 0.12;
      ctx.fill();
      ctx.strokeStyle = isBottleneckSeg ? palette.secondaryBright : palette.axisLine;
      ctx.globalAlpha = isBottleneckSeg ? 0.90 : 0.42;
      ctx.lineWidth = (isBottleneckSeg ? 2.0 : 1.1) * scaleRef;
      ctx.stroke();

      if (b.dropNote && ep > 0.6) {
        drawProtectedPill(ctx, dropEndX, dropEndY + 22 * scaleRef, b.dropNote, palette, {
          alpha: clamp((ep - 0.6) / 0.4),
          scaleRef,
          fontSize: isBottleneckSeg ? 18 : 14,
          bold: isBottleneckSeg,
          accentText: isBottleneckSeg,
          boundsRect: plotRect,
        });
      }
    }

    // Secondary Action: Traveling energy photons flowing smoothly inside the active pipe!
    if (ep > 0.75) {
      for (let k = 0; k < 2; k++) {
        const ptU = (time * 0.45 + i * 0.27 + k * 0.5) % 1.0;
        const px = lerp(x0, x1, ptU);
        const py = a.y + b.h * (0.3 + k * 0.4);
        drawGlowDot(ctx, bloomCtx, px, py, 3.0 * scaleRef, "#FFFFFF", palette.accentBright, Math.sin(ptU * Math.PI) * 0.85);
      }
    }

    ctx.restore();
  }

  // Draw stage pillar nodes & numeric readouts
  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    const nu = staggerProgress(flowP, i, N, 0.55);
    if (nu <= 0.01) continue;
    const sc = backOut(nu, 1.3);
    const isLocked = lockEnv > 0.1 && i === lockStageIdx;

    ctx.save();
    ctx.globalAlpha = clamp(nu * 1.4);
    roundRectPath(ctx, n.x, n.y, n.w, n.h * clamp(sc, 0, 1.04), 4 * scaleRef);
    ctx.fillStyle = isLocked ? palette.accentBright : palette.accent;
    ctx.fill();

    if (bloomCtx) {
      bloomCtx.save();
      bloomCtx.globalAlpha = isLocked ? 0.92 : 0.45;
      bloomCtx.fillStyle = palette.accent;
      bloomCtx.fillRect(n.x, n.y, n.w, n.h);
      bloomCtx.restore();
    }

    // Stage title & bold percentage above node
    const anchorX = clamp(n.x + n.w * 0.5, x + 68 * scaleRef, x + w - 68 * scaleRef);
    ctx.fillStyle = palette.accentBright;
    ctx.font = `700 ${Math.round(24 * scaleRef)}px ${FONT_MONO}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(`${n.value}%`, anchorX, n.y - 32 * scaleRef);

    ctx.fillStyle = palette.titleText;
    ctx.font = `600 ${Math.round(16 * scaleRef)}px ${FONT_SANS}`;
    ctx.fillText(n.label, anchorX, n.y - 10 * scaleRef);

    // Bottleneck Radar Pulse Lock!
    if (isLocked) {
      const cyc = (time * 0.78) % 1.0;
      ctx.strokeStyle = palette.accentBright;
      ctx.globalAlpha = lockEnv * (1 - cyc) * 0.75;
      ctx.lineWidth = 2.0 * scaleRef;
      ctx.beginPath();
      ctx.arc(n.x + n.w * 0.5, n.y + n.h * 0.5, (14 + cyc * 32) * scaleRef, 0, Math.PI * 2);
      ctx.stroke();
      if (lockLabel) {
        drawProtectedPill(ctx, anchorX, n.y + n.h + 36 * scaleRef, lockLabel, palette, {
          alpha: lockEnv, scaleRef, fontSize: 20, bold: true, accentText: true, boundsRect: plotRect,
        });
      }
    }
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// SHARED CARTESIAN AXES HELPER FOR BAR / SCATTER / STACKED AREA
// ============================================================================
function drawBasicCartesianAxes(ctx, plotRect, opts) {
  const { axisP, gridA, xMin, xMax, yMin, yMax, xTicks, yTicks, xLabel, yLabel, palette, scaleRef, showXGrid = false } = opts;
  const { x, y, w, h } = plotRect;
  const toY = (v) => y + h - ((v - yMin) / Math.max(1e-6, yMax - yMin)) * h;
  const toX = (v) => x + ((v - xMin) / Math.max(1e-6, xMax - xMin)) * w;

  if (gridA > 0.01) {
    ctx.save();
    ctx.globalAlpha = gridA;
    ctx.strokeStyle = palette.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const yt of yTicks) {
      const py = Math.round(toY(yt)) + 0.5;
      ctx.moveTo(x, py);
      ctx.lineTo(x + w * axisP, py);
    }
    if (showXGrid && xTicks) {
      for (const xt of xTicks) {
        const px = Math.round(toX(xt)) + 0.5;
        ctx.moveTo(px, y + h);
        ctx.lineTo(px, y + h - h * axisP);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // L-Axes
  ctx.save();
  ctx.strokeStyle = palette.axisLine;
  ctx.lineWidth = Math.max(1.2, 1.6 * scaleRef);
  ctx.beginPath();
  ctx.moveTo(x, y + h); ctx.lineTo(x, y + h - h * axisP);
  ctx.moveTo(x, y + h); ctx.lineTo(x + w * axisP, y + h);
  ctx.stroke();

  if (gridA > 0.01) {
    ctx.globalAlpha = gridA;
    ctx.fillStyle = palette.axisTickText;
    ctx.font = `500 ${Math.round(15 * scaleRef)}px ${FONT_MONO}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const yt of yTicks) {
      const py = toY(yt);
      ctx.beginPath();
      ctx.moveTo(x - 6 * scaleRef, py);
      ctx.lineTo(x, py);
      ctx.stroke();
      ctx.fillText(Number.isInteger(yt) ? String(yt) : yt.toFixed(1), x - 12 * scaleRef, py);
    }
    if (xTicks && showXGrid) {
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (const xt of xTicks) {
        const px = toX(xt);
        ctx.beginPath();
        ctx.moveTo(px, y + h);
        ctx.lineTo(px, y + h + 6 * scaleRef);
        ctx.stroke();
        ctx.fillText(Number.isInteger(xt) ? String(xt) : xt.toFixed(1), px, y + h + 12 * scaleRef);
      }
    }
    ctx.fillStyle = palette.axisTickText;
    ctx.font = `600 ${Math.round(17 * scaleRef)}px ${FONT_SANS}`;
    if (xLabel) {
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(xLabel, x + w * 0.5, y + h + 40 * scaleRef);
    }
    if (yLabel) {
      ctx.save();
      ctx.translate(x - 66 * scaleRef, y + h * 0.5);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(yLabel, 0, 0);
      ctx.restore();
    }
  }
  ctx.restore();
}

function autoTicks(lo, hi, count) {
  const arr = [];
  for (let i = 0; i < count; i++) {
    arr.push(Math.round(lerp(lo, hi, i / Math.max(1, count - 1)) * 10) / 10);
  }
  return arr;
}
