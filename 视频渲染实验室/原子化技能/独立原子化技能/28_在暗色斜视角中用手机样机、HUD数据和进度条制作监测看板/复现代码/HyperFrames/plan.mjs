// Declarative Plan Normalizer & Multi-Aspect Layout Resolver for Oblique HUD Monitor Engine.

function clampEven(v, fallback) {
  const n = Math.round(Number(v) || fallback);
  const clamped = Math.max(128, Math.min(4096, n));
  return clamped % 2 === 0 ? clamped : clamped + 1;
}

export function buildPlan(raw = {}) {
  const input = typeof raw === "string" ? { text: raw } : (raw || {});
  const width = clampEven(input.width, 1920);
  const height = clampEven(input.height, 1080);
  const duration = Math.max(3.0, Math.min(180.0, Number(input.duration) || 16.0));
  const palette = input.palette || "emerald_telemetry";
  const mode = input.mode || "hybrid"; // "device_hud" | "wireframe_gauge" | "hybrid"

  const device = {
    type: input.device?.type || "smartphone",
    screenMode: input.device?.screenMode || "clock_cycle",
    statusLeft: input.device?.statusLeft || "MON-01",
    dateText: input.device?.dateText || "第 014 周期 · 实时监测",
    screenFooterLabel: input.device?.screenFooterLabel || "负载波形采样",
    clockBaseMinutes: input.device?.clockBaseMinutes ?? 597, // 09:57
    clockSpanMinutes: input.device?.clockSpanMinutes ?? 840,
    pulses: input.device?.pulses || [
      { start: 0.3, end: 1.5, label: "满载循环", from: 0.42, to: 0.94 },
      { start: 3.1, end: 4.2, label: "二次循环", from: 0.58, to: 0.96 },
      { start: 5.5, end: 6.7, label: "高压循环", from: 0.44, to: 0.92 },
    ],
    cablePlugWindow: input.device?.cablePlugWindow || [5.2, 7.6],
    shutdownWindow: input.device?.shutdownWindow || [7.7, 9.0],
    alertStart: input.device?.alertStart ?? 8.9,
    alertTitle: input.device?.alertTitle || "重要性能告警",
    alertLines: input.device?.alertLines || [
      "检测到核心模块性能显著衰减，",
      "高负载阶段存在突发性停机风险。",
      "请核验安全阈值并规划维护窗口。",
    ],
    alertAction: input.device?.alertAction || "查看工程诊断详情…",
  };

  const hud = {
    metricTitle: input.hud?.metricTitle || "有效运行余量",
    metricSub: input.hud?.metricSub || "EFFECTIVE RUNTIME",
    primaryUnit: input.hud?.primaryUnit || "分钟",
    primaryDecimals: input.hud?.primaryDecimals ?? 1,
    barTitle: input.hud?.barTitle || "核心健康度",
    barSub: input.hud?.barSub || "CORE HEALTH INDEX",
    barSegments: input.hud?.barSegments || 36,
    threshold: input.hud?.threshold ?? 80,
    primaryKeys: input.hud?.primaryKeys || [
      { t: 0.0, v: 420.0 },
      { t: 2.2, v: 412.4, ease: "inOutCubic" },
      { t: 3.8, v: 394.8, ease: "inOutQuart" },
      { t: 4.9, v: 394.8 },
      { t: 6.2, v: 365.4, ease: "inOutQuart" },
      { t: 7.4, v: 336.0, ease: "inOutCubic" },
      { t: duration, v: 336.0 },
    ],
    barKeys: input.hud?.barKeys || [
      { t: 0.0, v: 100 },
      { t: 3.5, v: 94, ease: "inOutCubic" },
      { t: 4.8, v: 94 },
      { t: 6.0, v: 87, ease: "inOutCubic" },
      { t: 7.2, v: 80, ease: "inOutCubic" },
      { t: 10.6, v: 80 },
      { t: 10.85, v: 79, ease: "outExpo" },
      { t: duration, v: 79 },
    ],
    invertGlitchAt: input.hud?.invertGlitchAt ?? 10.75,
  };

  const wireframe = {
    type: input.wireframe?.type || "battery_cell",
    leftTag: input.wireframe?.leftTag || "UNIT-HV",
    serial: input.wireframe?.serial || "SN-8042-ENG",
    specLinesA: input.wireframe?.specLinesA || null,
    specLinesB: input.wireframe?.specLinesB || null,
    gaugeTitle: input.wireframe?.gaugeTitle || "精密健康标尺",
    gaugeSub: input.wireframe?.gaugeSub || "PRECISION THRESHOLD GAUGE",
    minVal: input.wireframe?.minVal ?? 0,
    maxVal: input.wireframe?.maxVal ?? 100,
    majorStep: input.wireframe?.majorStep ?? 20,
    unit: input.wireframe?.unit || "%",
    threshold: input.wireframe?.threshold ?? 80,
    breachBelow: input.wireframe?.breachBelow !== false,
    thresholdLabel: input.wireframe?.thresholdLabel || "80% 阈值",
    valueKeys: input.wireframe?.valueKeys || [
      { t: 0.0, v: 93.2 },
      { t: 1.5, v: 90.0, ease: "inOutCubic" },
      { t: 2.0, v: 90.0 },
      { t: 3.7, v: 75.0, ease: "inOutQuart" },
      { t: 4.4, v: 75.0 },
      { t: 6.4, v: 80.0, ease: "inOutQuint" },
      { t: duration, v: 80.0 },
    ],
    caliper: {
      startAt: input.wireframe?.caliper?.startAt ?? 7.4,
      endAt: input.wireframe?.caliper?.endAt ?? 9.1,
      startVal: input.wireframe?.caliper?.startVal ?? 75,
      endVal: input.wireframe?.caliper?.endVal ?? 90,
      label: input.wireframe?.caliper?.label || "推荐工程区间",
    },
    banner: {
      startAt: input.wireframe?.banner?.startAt ?? 12.2,
      prefix: input.wireframe?.banner?.prefix || "工程指标:",
      valueText: input.wireframe?.banner?.valueText || "80%",
    },
  };

  return {
    title: input.title || "暗色斜视角监测看板",
    text: input.text || "",
    width,
    height,
    duration,
    palette,
    mode,
    splitAt: input.splitAt ?? (mode === "hybrid" ? duration * 0.52 : duration),
    device,
    hud,
    wireframe,
    cameraTrack: input.cameraTrack || null,
    shots: input.shots || [],
  };
}
