// Dual-Pass Selective Bloom 2.5D Renderer & Continuous Beat Timeline Orchestrator
// Exports: paint(time) for declarative JSON plans, and mountAuthoredScene(setup) for --scene-module custom scenes.

import { getPalette } from "./palettes.mjs";
import { buildDataset, evalCurveAtX } from "./curves.mjs";
import {
  clamp, lerp, invLerp, expoOut, cubicOut, cubicInOut, quintInOut, presenceEnvelope,
} from "./motion.mjs";
import { evaluateCameraTrack, applyCameraLayerTransform } from "./camera.mjs";
import { computeLayoutGeometry } from "./plan.mjs";
import {
  createChartMapper,
  drawDeepBackdropSchematic,
  drawInstrumentFrame,
  drawAxesAndGrid,
  drawEnsembleCurves,
  drawHighlightCurve,
  drawSpanCaliper,
  drawSlopeTriangle,
  drawPhaseDivider,
  drawInflectionTarget,
  drawMechanismWedges,
  drawScatterEnvelope,
  drawEvidencePaperCard,
  drawMechanismSidebar,
  drawProtectedPill,
} from "./kit.mjs";
import {
  renderDonutPieChart,
  renderBarCompareChart,
  renderScatterRegressionChart,
  renderRadarWebChart,
  renderStackedAreaChart,
  renderFunnelFlowChart,
} from "./charts.mjs";

let cachedState = null;

function initCanvasRuntime(plan) {
  const canvas = document.querySelector("canvas.world");
  if (!canvas) throw new Error("Missing <canvas class='world'>");
  const W = plan.width;
  const H = plan.height;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext("2d", { alpha: false });

  // Offscreen selective bloom canvas (full coord space) + 1/3-res blur canvas
  const bloomCanvas = document.createElement("canvas");
  bloomCanvas.width = W;
  bloomCanvas.height = H;
  const bloomCtx = bloomCanvas.getContext("2d");

  const blurW = Math.max(64, Math.round(W / 3));
  const blurH = Math.max(64, Math.round(H / 3));
  const blurCanvas = document.createElement("canvas");
  blurCanvas.width = blurW;
  blurCanvas.height = blurH;
  const blurCtx = blurCanvas.getContext("2d");

  return { canvas, ctx, bloomCanvas, bloomCtx, blurCanvas, blurCtx, W, H };
}

// Composite real selective bloom pass cleanly over main canvas (0px offset, never blurs crisp typography!)
export function compositeSelectiveBloom(rt, intensity = 0.82, blurPx = 7) {
  const { ctx, bloomCanvas, blurCanvas, blurCtx, W, H } = rt;
  blurCtx.clearRect(0, 0, blurCanvas.width, blurCanvas.height);
  blurCtx.save();
  blurCtx.filter = `blur(${blurPx}px)`;
  blurCtx.drawImage(bloomCanvas, 0, 0, blurCanvas.width, blurCanvas.height);
  blurCtx.restore();

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.globalAlpha = intensity;
  ctx.drawImage(blurCanvas, 0, 0, W, H);
  // Subtle tight core glow pass for extra luminance pop
  ctx.globalAlpha = intensity * 0.35;
  ctx.drawImage(bloomCanvas, 0, 0, W, H);
  ctx.restore();
}

// Helper for custom --scene-module scripts to plug directly into the dual-pass 2.5D bloom renderer
export function mountAuthoredScene(renderFn) {
  const plan = window.EVIDENCE_PLAN || {};
  const rt = initCanvasRuntime(plan);
  const palette = getPalette(plan.palette);
  const dataset = buildDataset(plan.dataset);
  return function paintAuthored(time) {
    const t = clamp(Number(time) || 0, 0, plan.duration || 30);
    rt.ctx.setTransform(1, 0, 0, 1, 0, 0);
    rt.ctx.fillStyle = palette.backdrop;
    rt.ctx.fillRect(0, 0, rt.W, rt.H);
    rt.bloomCtx.setTransform(1, 0, 0, 1, 0, 0);
    rt.bloomCtx.clearRect(0, 0, rt.W, rt.H);
    renderFn({ rt, ctx: rt.ctx, bloomCtx: rt.bloomCtx, W: rt.W, H: rt.H, plan, palette, dataset, time: t });
  };
}

// Default Declarative Beat Renderer
export function paint(time) {
  const plan = window.EVIDENCE_PLAN;
  if (!plan) return;
  if (!cachedState || cachedState.planRef !== plan) {
    cachedState = {
      planRef: plan,
      rt: initCanvasRuntime(plan),
      palette: getPalette(plan.palette),
      dataset: buildDataset(plan.dataset),
    };
  }
  const { rt, palette, dataset } = cachedState;
  const { ctx, bloomCtx, W, H } = rt;
  const t = clamp(Number(time) || 0, 0, plan.duration);

  // 0. Pure Solid Non-Gradient Obsidian Backdrop (#0B0D10 — 100% hard-rule compliant!)
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = palette.backdrop;
  ctx.fillRect(0, 0, W, H);
  bloomCtx.setTransform(1, 0, 0, 1, 0, 0);
  bloomCtx.clearRect(0, 0, W, H);

  // Evaluate 2.5D camera spline state
  const cam = evaluateCameraTrack(plan.cameraTrack, t);

  // Inspect active beats to compute split-screen paper pan (smooth quintInOut), spotlight dimming, and axis projection
  const beats = plan.beats || [];
  let splitT = 0;
  let paperBeat = null;
  for (const b of beats) {
    if (b.type === "paper_evidence") {
      const enter = quintInOut(invLerp(b.start, b.start + 0.72, t));
      const exit = 1 - quintInOut(invLerp(b.end - 0.68, b.end, t));
      const v = clamp(Math.min(enter, exit));
      if (v > splitT) {
        splitT = v;
        paperBeat = b;
      }
    }
  }

  const layout = computeLayoutGeometry(W, H, splitT);
  const mapper = createChartMapper(layout.plotRect, dataset);
  const scaleRef = layout.scaleRef;

  // Compute establish progress (axes + ensemble reveal from very first establish beat or t=0)
  const estBeat = beats.find((b) => b.type === "establish") || { start: 0, end: 2.5 };
  const axisProgress = invLerp(estBeat.start + 0.08, estBeat.start + 0.85, t);
  const gridAlpha = expoOut(invLerp(estBeat.start + 0.45, estBeat.start + 1.15, t));
  const frameAlpha = expoOut(invLerp(estBeat.start, estBeat.start + 0.50, t));
  const ensembleProgress = invLerp(estBeat.start + 0.55, estBeat.start + 2.15, t);

  // Determine ensemble spotlight dimming whenever a focal curve/scatter beat is active
  let dimTarget = 1.0;
  for (const b of beats) {
    if (["extremes_caliper", "consensus_trend", "slope_compare", "inflection_lock", "mechanism_wedges", "extreme_band_a", "extreme_band_b", "paper_evidence"].includes(b.type)) {
      const env = presenceEnvelope(t, b.start, b.end, 0.32, 0.32);
      if (env > 0.01) {
        dimTarget = Math.min(dimTarget, lerp(1.0, 0.30, env));
      }
    } else if (["scatter_cloud", "interval_envelope"].includes(b.type)) {
      const env = presenceEnvelope(t, b.start, b.end, 0.35, 0.30);
      if (env > 0.01) {
        dimTarget = Math.min(dimTarget, lerp(1.0, 0.44, env));
      }
    }
  }

  // Check if interval_envelope beat requests dual-axis highlight ranges
  let axisHighlightX = null;
  let axisHighlightY = null;
  let axisHighlightP = 0;
  for (const b of beats) {
    if (b.type === "interval_envelope") {
      const env = presenceEnvelope(t, b.start + 0.4, b.end + 10, 0.7, 0.01);
      if (env > 0.01) {
        const knees = dataset.members.map((m) => m.knee);
        axisHighlightX = b.params?.xRange || [Math.min(...knees.map((k) => k.x)), Math.max(...knees.map((k) => k.x))];
        axisHighlightY = b.params?.yRange || [Math.min(...knees.map((k) => k.y)), Math.max(...knees.map((k) => k.y))];
        axisHighlightP = Math.max(axisHighlightP, invLerp(b.start + 0.45, b.start + 1.35, t));
      }
    }
  }

  // =========================================================================
  // LAYER 1 (Z = -220): Deep Context Architectural Grid & Blueprint Schematic
  // =========================================================================
  ctx.save();
  applyCameraLayerTransform(ctx, W, H, cam, -220);
  drawDeepBackdropSchematic(ctx, W, H, palette, t, plan.blueprint, frameAlpha);
  ctx.restore();

  // =========================================================================
  // LAYER 2 (Z = 0): Primary Scientific Chart Stage (All 7 Chart Families!)
  // =========================================================================
  ctx.save();
  bloomCtx.save();
  applyCameraLayerTransform(ctx, W, H, cam, 0);
  applyCameraLayerTransform(bloomCtx, W, H, cam, 0);

  drawInstrumentFrame(ctx, layout.chartFrame, palette, plan.meta, frameAlpha, scaleRef);

  const floatingAnnotations = [];
  const chartType = plan.chartType || "line_ensemble";

  if (chartType !== "line_ensemble") {
    const chartArgs = {
      ctx,
      bloomCtx,
      plotRect: layout.plotRect,
      spec: plan.chartSpec || {},
      beats,
      palette,
      time: t,
      scaleRef,
    };
    if (chartType === "donut_pie") renderDonutPieChart(chartArgs);
    else if (chartType === "bar_compare") renderBarCompareChart(chartArgs);
    else if (chartType === "scatter_regression") renderScatterRegressionChart(chartArgs);
    else if (chartType === "radar_web") renderRadarWebChart(chartArgs);
    else if (chartType === "stacked_area") renderStackedAreaChart(chartArgs);
    else if (chartType === "funnel_flow") renderFunnelFlowChart(chartArgs);
  } else {
  drawAxesAndGrid(ctx, bloomCtx, mapper, dataset, palette, {
    axisProgress,
    gridAlpha,
    scaleRef,
    highlightXRange: axisHighlightX,
    highlightYRange: axisHighlightY,
    highlightProgress: axisHighlightP,
    time: t,
  });

  drawEnsembleCurves(ctx, mapper, dataset, palette, {
    drawProgress: ensembleProgress,
    dimFactor: dimTarget,
    scaleRef,
  });

  // Render active data-evidence beats on Z=0 plane
  for (const b of beats) {
    const isLastBeat = b === beats[beats.length - 1];
    const effectiveEnd = isLastBeat ? b.end + 10 : b.end;
    const env = presenceEnvelope(t, b.start, effectiveEnd, 0.30, 0.34);
    if (env <= 0.004) continue;
    const localT = t - b.start;
    const dur = Math.max(0.5, b.end - b.start);
    const p = b.params || {};

    if (b.type === "extremes_caliper") {
      const traceP = invLerp(0.05, Math.min(1.0, dur * 0.42), localT);
      drawHighlightCurve(ctx, bloomCtx, mapper, dataset.earlyMember.points, palette, {
        progress: traceP, alpha: env, lineWidth: 2.5, scaleRef, time: t,
      });
      drawHighlightCurve(ctx, bloomCtx, mapper, dataset.lateMember.points, palette, {
        progress: traceP, alpha: env, lineWidth: 2.5, scaleRef, time: t,
      });
      const calP = invLerp(Math.min(0.75, dur * 0.34), Math.min(1.75, dur * 0.72), localT);
      const targetY = p.targetY ?? lerp(dataset.yMin, dataset.yMax, 0.5);
      floatingAnnotations.push(() => {
        drawSpanCaliper(ctx, bloomCtx, mapper, dataset.earlyMember, dataset.lateMember, targetY, palette, {
          progress: calP,
          alpha: env,
          label: p.label || "显著个体跨度",
          yTickLabel: p.yTickLabel || `${targetY}`,
          scaleRef,
        });
      });
    }

    if (b.type === "consensus_trend") {
      const traceP = invLerp(0.08, Math.min(1.15, dur * 0.48), localT);
      drawHighlightCurve(ctx, bloomCtx, mapper, dataset.consensus.points, palette, {
        progress: traceP, alpha: env, lineWidth: 3.2, scaleRef, time: t,
      });
      if (p.label) {
        const lblA = env * expoOut(invLerp(0.55, 1.05, localT));
        const midX = lerp(dataset.xMin, dataset.xMax, 0.42);
        const midY = evalCurveAtX(dataset.consensus.points, midX);
        floatingAnnotations.push(() => {
          drawProtectedPill(ctx, mapper.toPxX(midX), mapper.toPxY(midY) - 46 * scaleRef, p.label, palette, {
            alpha: lblA, scaleRef, fontSize: 22, bold: true, accentText: true, boundsRect: layout.plotRect,
          });
        });
      }
    }

    if (b.type === "slope_compare") {
      // Keep consensus trend glowing underneath!
      drawHighlightCurve(ctx, bloomCtx, mapper, dataset.consensus.points, palette, {
        progress: 1.0, alpha: env, lineWidth: 3.0, scaleRef, time: t, showHeadSpark: false,
      });
      const kneeX = p.splitX ?? dataset.consensus.knee.x;
      const runSpan = p.runSpan ?? (dataset.xMax - dataset.xMin) * 0.13;
      const x1Start = p.x1Start ?? lerp(dataset.xMin, kneeX, 0.34);
      const x2Start = p.x2Start ?? lerp(kneeX, dataset.xMax, 0.24);

      const pTri1 = invLerp(0.15, dur * 0.36, localT);
      const pDiv = invLerp(dur * 0.38, dur * 0.56, localT);
      const pTri2 = invLerp(dur * 0.48, dur * 0.82, localT);

      drawPhaseDivider(ctx, bloomCtx, mapper, kneeX, palette, {
        progress: pDiv,
        alpha: env,
        leftTitle: p.phase1Title || "前期：缓慢变化",
        rightTitle: p.phase2Title || "后期：加速剧变",
        scaleRef,
      });

      floatingAnnotations.push(() => {
        drawSlopeTriangle(ctx, bloomCtx, mapper, dataset.consensus.points, x1Start, x1Start + runSpan, palette, {
          progress: pTri1,
          alpha: env,
          runLabel: p.runLabel || `${Math.round(runSpan)} 步长`,
          deltaLabel: p.delta1 || "-2.6%",
          emphasize: false,
          scaleRef,
        });
        drawSlopeTriangle(ctx, bloomCtx, mapper, dataset.consensus.points, x2Start, x2Start + runSpan, palette, {
          progress: pTri2,
          alpha: env,
          runLabel: p.runLabel || `${Math.round(runSpan)} 步长`,
          deltaLabel: p.delta2 || "-14%",
          emphasize: true,
          scaleRef,
        });
      });
    }

    if (b.type === "inflection_lock") {
      drawHighlightCurve(ctx, bloomCtx, mapper, dataset.consensus.points, palette, {
        progress: 1.0, alpha: env, lineWidth: 3.1, scaleRef, time: t, showHeadSpark: false,
      });
      const knee = dataset.consensus.knee;
      const lockP = invLerp(0.12, Math.min(0.95, dur * 0.42), localT);
      const probeP = invLerp(Math.min(0.85, dur * 0.40), Math.min(2.1, dur * 0.85), localT);
      // Sample 9 probe dots straddling the knee
      const probePts = [];
      const xRange = (dataset.xMax - dataset.xMin) * 0.19;
      for (let k = -4; k <= 4; k++) {
        if (k === 0) continue;
        const px = clamp(knee.x + (k / 4) * xRange, dataset.xMin, dataset.xMax);
        probePts.push({ x: px, y: evalCurveAtX(dataset.consensus.points, px) });
      }

      drawPhaseDivider(ctx, bloomCtx, mapper, knee.x, palette, {
        progress: clamp(lockP * 1.4), alpha: env * 0.55, scaleRef,
      });

      floatingAnnotations.push(() => {
        drawInflectionTarget(ctx, bloomCtx, mapper, knee.x, knee.y, palette, {
          progress: lockP,
          alpha: env,
          label: p.label || "关键拐点",
          guideToX: true,
          guideToY: true,
          probePoints: p.showProbes === false ? null : probePts,
          probeProgress: probeP,
          time: t,
          scaleRef,
        });
      });
    }

    if (b.type === "mechanism_wedges") {
      const p1 = invLerp(0.10, dur * 0.45, localT);
      const p2 = invLerp(dur * 0.42, dur * 0.82, localT);
      drawMechanismWedges(ctx, bloomCtx, mapper, dataset, dataset.consensus.points, palette, {
        progress1: p1,
        progress2: p2,
        alpha: env,
        label1: p.label1 || "基础损耗 ①",
        label2: p.label2 || "叠加加速 ②",
        kneeX: dataset.consensus.knee.x,
        scaleRef,
      });
      drawHighlightCurve(ctx, bloomCtx, mapper, dataset.consensus.points, palette, {
        progress: 1.0, alpha: env, lineWidth: 3.1, scaleRef, time: t, showHeadSpark: false,
      });
      floatingAnnotations.push(() => {
        drawInflectionTarget(ctx, bloomCtx, mapper, dataset.consensus.knee.x, dataset.consensus.knee.y, palette, {
          progress: 1.0, alpha: env, label: p.kneeLabel || "", time: t, scaleRef,
        });
      });
    }

    if (b.type === "extreme_band_a" || b.type === "extreme_band_b") {
      const member = b.type === "extreme_band_a" ? dataset.earlyMember : dataset.lateMember;
      const traceP = invLerp(0.06, Math.min(0.95, dur * 0.36), localT);
      const lockP = invLerp(Math.min(0.75, dur * 0.30), Math.min(1.5, dur * 0.58), localT);
      const bandP = invLerp(Math.min(0.95, dur * 0.38), Math.min(1.85, dur * 0.70), localT);

      drawPhaseDivider(ctx, bloomCtx, mapper, member.knee.x, palette, {
        progress: bandP,
        alpha: env,
        shadeRight: p.shadeSide !== "left",
        shadeLeft: p.shadeSide === "left",
        bandLabel: p.bandLabel || "加速剧变区间",
        scaleRef,
      });
      drawHighlightCurve(ctx, bloomCtx, mapper, member.points, palette, {
        progress: traceP, alpha: env, lineWidth: 2.9, scaleRef, time: t,
      });
      floatingAnnotations.push(() => {
        drawInflectionTarget(ctx, bloomCtx, mapper, member.knee.x, member.knee.y, palette, {
          progress: lockP,
          alpha: env,
          label: p.label || "",
          guideToY: true,
          guideToX: false,
          time: t,
          scaleRef,
        });
      });
    }

    if (b.type === "paper_evidence") {
      // Keep the most recent extreme or consensus curve calmly illuminated on the left chart during paper citation!
      const refCurve = p.curveRef === "early"
        ? dataset.earlyMember
        : p.curveRef === "consensus"
          ? { points: dataset.consensus.points, knee: dataset.consensus.knee }
          : dataset.lateMember;
      drawPhaseDivider(ctx, bloomCtx, mapper, refCurve.knee.x, palette, {
        progress: 1.0, alpha: env * 0.8, shadeRight: true, bandLabel: p.bandLabel || "", scaleRef,
      });
      drawHighlightCurve(ctx, bloomCtx, mapper, refCurve.points, palette, {
        progress: 1.0, alpha: env, lineWidth: 2.8, scaleRef, time: t, showHeadSpark: false,
      });
      floatingAnnotations.push(() => {
        drawInflectionTarget(ctx, bloomCtx, mapper, refCurve.knee.x, refCurve.knee.y, palette, {
          progress: 1.0, alpha: env, guideToY: true, time: t, scaleRef,
        });
      });
    }

    if (b.type === "scatter_cloud") {
      const scP = invLerp(0.05, dur * 0.82, localT);
      drawScatterEnvelope(ctx, bloomCtx, mapper, dataset, palette, {
        scatterProgress: scP,
        boxProgress: 0,
        alpha: env,
        time: t,
        scaleRef,
      });
    }

    if (b.type === "interval_envelope") {
      const scP = invLerp(-0.6, 0.35, localT); // Already visible if following scatter_cloud, or swiftly pops in!
      const boxP = invLerp(0.20, Math.min(1.45, dur * 0.45), localT);
      drawScatterEnvelope(ctx, bloomCtx, mapper, dataset, palette, {
        scatterProgress: clamp(scP),
        boxProgress: boxP,
        alpha: env,
        boxLabel: p.boxLabel || "临界分布区间",
        time: t,
        scaleRef,
      });
    }
  }
  } // end else line_ensemble

  // Optional slim mechanism sidebar glimpsed transiently during horizontal camera slide
  if (splitT > 0.08 && splitT < 0.75 && layout.sidebarRect && plan.sidebarItems.length > 0) {
    const sbAlpha = Math.sin(clamp((splitT - 0.08) / 0.67) * Math.PI) * 0.72;
    drawMechanismSidebar(ctx, layout.sidebarRect, plan.sidebarItems, palette, sbAlpha, scaleRef);
  }

  ctx.restore();
  bloomCtx.restore();

  // =========================================================================
  // LAYER 3 (Z = +26): Tactile Dark Academic Paper / Evidence Document Card
  // =========================================================================
  if (splitT > 0.005 && paperBeat && plan.paper) {
    const pLocalT = t - paperBeat.start;
    const pDur = Math.max(1.0, paperBeat.end - paperBeat.start);
    const hlList = plan.paper.highlights || [];
    const spotDim = quintInOut(invLerp(0.62, 1.15, pLocalT));

    const hlProgresses = [];
    const pillMorphs = [];
    const hlWindowStart = 0.85;
    const hlWindowEnd = Math.max(hlWindowStart + 1.0, pDur - 0.95);
    const slotDur = (hlWindowEnd - hlWindowStart) / Math.max(1, hlList.length);

    for (let i = 0; i < hlList.length; i++) {
      const hStart = hlWindowStart + i * slotDur;
      const sweepEnd = hStart + Math.min(0.68, slotDur * 0.52);
      const morphStart = sweepEnd + 0.14;
      const morphEnd = morphStart + Math.min(0.45, slotDur * 0.32);
      hlProgresses.push(invLerp(hStart, sweepEnd, pLocalT));
      pillMorphs.push(hlList[i].pillLabel ? invLerp(morphStart, morphEnd, pLocalT) : 0);
    }

    ctx.save();
    bloomCtx.save();
    applyCameraLayerTransform(ctx, W, H, cam, 26);
    applyCameraLayerTransform(bloomCtx, W, H, cam, 26);
    drawEvidencePaperCard(ctx, bloomCtx, layout.paperFrame, plan.paper, palette, {
      enterProgress: splitT,
      spotlightDim: spotDim,
      highlightProgresses: hlProgresses,
      pillMorphProgresses: pillMorphs,
      time: t,
      scaleRef,
    });
    ctx.restore();
    bloomCtx.restore();
  }

  // =========================================================================
  // LAYER 3B (Z = +36): Floating Calipers, Slope Triangles & Radar Targets (with Bloom!)
  // =========================================================================
  if (floatingAnnotations.length > 0) {
    ctx.save();
    bloomCtx.save();
    applyCameraLayerTransform(ctx, W, H, cam, 0);
    applyCameraLayerTransform(bloomCtx, W, H, cam, 0);
    for (const fn of floatingAnnotations) fn();
    ctx.restore();
    bloomCtx.restore();
  }

  // =========================================================================
  // SELECTIVE BLOOM COMPOSITE PASS (True Optical Glow, 0px Misalignment!)
  // =========================================================================
  compositeSelectiveBloom(rt, 0.84, Math.max(5, Math.round(7.5 * scaleRef)));
}
