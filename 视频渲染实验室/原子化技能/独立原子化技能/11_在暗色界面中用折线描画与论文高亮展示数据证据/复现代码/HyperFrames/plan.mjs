// Declarative Beat Plan Compiler & Multi-Aspect Layout Resolver
// Supports 128-4096 even pixel dimensions (16:9, 9:16, 1:1, 21:9, custom).

import { buildDefaultCameraTrack } from "./camera.mjs";

function evenClamp(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const clamped = Math.max(128, Math.min(4096, Math.round(n)));
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

export function buildPlan(rawInput = {}) {
  const input = typeof rawInput === "string" ? { text: rawInput } : (rawInput || {});
  const width = evenClamp(input.width, 1920);
  const height = evenClamp(input.height, 1080);
  const fps = 30;
  const aspect = width / height;

  const palette = input.palette || "emerald";
  const blueprint = input.blueprint || "telemetry_grid";
  const chartType = input.chartType || "line_ensemble";
  const chartSpec = input.chartSpec || {};
  const meta = {
    title: input.meta?.title || input.title || "多样本演化观测轨迹",
    subtitle: input.meta?.subtitle || input.subtitle || "N = 44 观测样本 · 标准化实验工况",
    citation: input.meta?.citation || input.citation || "",
  };

  const dataset = {
    mode: "knee_decay",
    ensembleCount: 44,
    seed: 11042,
    xMin: 0,
    xMax: 1750,
    yMin: 60,
    yMax: 100,
    xLabel: "观测周期",
    yLabel: "性能指标 (%)",
    ...(input.dataset || {}),
  };

  const paper = input.paper || null;
  const sidebarItems = Array.isArray(input.sidebarItems) ? input.sidebarItems : [];

  // Normalize beats with explicit start/end timestamps
  let rawBeats = Array.isArray(input.beats) && input.beats.length > 0
    ? input.beats
    : buildFallbackBeats(input.text || "");

  let cursor = 0;
  const beats = rawBeats.map((b, idx) => {
    const rawDur = b.duration ?? ((b.end ?? 0) - (b.start ?? 0));
    const dur = Math.max(0.8, Number(rawDur || 2.8));
    const start = b.start !== undefined ? Number(b.start) : cursor;
    const end = b.end !== undefined ? Number(b.end) : Number((start + dur).toFixed(3));
    cursor = end;
    return {
      id: b.id || `B${String(idx + 1).padStart(2, "0")}`,
      type: b.type || "establish",
      start,
      end,
      duration: Number((end - start).toFixed(3)),
      source: b.source || "",
      camera: b.camera || null,
      params: b.params || {},
    };
  });

  const computedDur = beats.length > 0 ? Math.max(...beats.map((b) => b.end)) : 12.0;
  const duration = Number((Number(input.duration) > 0 ? Number(input.duration) : computedDur).toFixed(3));

  const cameraTrack = Array.isArray(input.cameraTrack) && input.cameraTrack.length > 0
    ? input.cameraTrack
    : buildDefaultCameraTrack(beats, aspect);

  return {
    version: "1.0.0",
    width,
    height,
    fps,
    aspect,
    duration,
    palette,
    blueprint,
    chartType,
    chartSpec,
    meta,
    dataset,
    paper,
    sidebarItems,
    beats,
    cameraTrack,
    // Keep shots alias for produce.mjs summary compatibility
    shots: beats.map((b) => ({
      label: b.id,
      action: b.type,
      camera: typeof b.camera === "string" ? b.camera : "auto",
      start: b.start,
      end: b.end,
    })),
  };
}

function buildFallbackBeats(text) {
  return [
    { id: "B01", type: "establish", start: 0.0, end: 3.2, source: text.slice(0, 30) },
    { id: "B02", type: "extremes_caliper", start: 3.2, end: 6.2, params: { targetY: 80, label: "个体跨度显著" } },
    { id: "B03", type: "consensus_trend", start: 6.2, end: 9.2, params: { label: "核心共识趋势" } },
    { id: "B04", type: "slope_compare", start: 9.2, end: 13.0, params: { runSpan: 200, label1: "前期平稳", label2: "后期剧变" } },
    { id: "B05", type: "interval_envelope", start: 13.0, end: 16.5, params: { boxLabel: "临界分布区间" } },
  ];
}

// Compute responsive frame rectangles for chart + optional split paper across any aspect ratio!
export function computeLayoutGeometry(W, H, splitT = 0) {
  const aspect = W / H;
  const isVertical = aspect < 0.88;
  const isSquare = aspect >= 0.88 && aspect <= 1.18;
  const scaleRef = Math.min(W / 1920, H / 1080) * (isVertical ? 1.48 : isSquare ? 1.16 : 1.0);

  const marginX = Math.round(W * (isVertical ? 0.052 : 0.048));
  const marginY = Math.round(H * (isVertical ? 0.048 : 0.058));
  const fullW = W - marginX * 2;
  const fullH = H - marginY * 2;

  let chartFrame;
  let paperFrame;
  let sidebarRect;

  if (isVertical) {
    // 9:16 vertical: Chart gracefully compresses to top half, Evidence Paper glides in from bottom!
    const gap = Math.round(H * 0.022);
    const chartH = Math.round(fullH * (1 - 0.50 * splitT));
    const paperH = Math.round(fullH * 0.46);
    chartFrame = { x: marginX, y: marginY, w: fullW, h: chartH };
    const paperY = Math.round((H + 40) * (1 - splitT) + (marginY + chartH + gap) * splitT);
    paperFrame = { x: marginX, y: paperY, w: fullW, h: paperH };
    sidebarRect = null;
  } else if (isSquare) {
    // 1:1 square: Top chart (51%) + bottom paper (45%) during split
    const gap = Math.round(H * 0.024);
    const chartH = Math.round(fullH * (1 - 0.48 * splitT));
    const paperH = Math.round(fullH * 0.45);
    chartFrame = { x: marginX, y: marginY, w: fullW, h: chartH };
    const paperY = Math.round((H + 40) * (1 - splitT) + (marginY + chartH + gap) * splitT);
    paperFrame = { x: marginX, y: paperY, w: fullW, h: paperH };
    sidebarRect = null;
  } else {
    // 16:9 & ultra-wide: Classic cinema lateral split (Chart glides left 50%, Paper slides in right 47.5%!)
    const gap = Math.round(W * 0.024);
    const targetChartW = Math.round(fullW * 0.50);
    const targetPaperW = Math.round(fullW - targetChartW - gap);
    chartFrame = { x: marginX, y: marginY, w: Math.round(fullW + (targetChartW - fullW) * splitT), h: fullH };
    const paperX = Math.round((W + 60) * (1 - splitT) + (marginX + targetChartW + gap) * splitT);
    paperFrame = { x: paperX, y: marginY, w: targetPaperW, h: fullH };
    // Slim sidebar tucked transiently between chart & paper during glide
    const sbW = Math.round(142 * scaleRef);
    const sbX = Math.round(chartFrame.x + chartFrame.w + 14 * scaleRef);
    sidebarRect = { x: sbX, y: marginY + 64 * scaleRef, w: sbW, h: fullH - 128 * scaleRef };
  }

  // Interior coordinate plot rect inside chartFrame (matched to bold cinema typography)
  const padL = Math.round(104 * scaleRef);
  const padR = Math.round(44 * scaleRef);
  const padT = Math.round(84 * scaleRef);
  const padB = Math.round(82 * scaleRef);

  const plotRect = {
    x: chartFrame.x + padL,
    y: chartFrame.y + padT,
    w: Math.max(120, chartFrame.w - padL - padR),
    h: Math.max(100, chartFrame.h - padT - padB),
  };

  return {
    scaleRef,
    isVertical,
    isSquare,
    chartFrame,
    plotRect,
    paperFrame,
    sidebarRect,
  };
}
