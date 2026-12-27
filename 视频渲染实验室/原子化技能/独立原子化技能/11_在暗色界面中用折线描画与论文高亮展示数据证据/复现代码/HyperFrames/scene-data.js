window.EVIDENCE_PLAN = {
  version: "1.0.0",
  width: 1920,
  height: 1080,
  fps: 30,
  aspect: 1920 / 1080,
  duration: 16.0,
  palette: "emerald",
  blueprint: "telemetry_grid",
  meta: {
    title: "多样本演化观测轨迹",
    subtitle: "N = 44 观测样本 · 标准化实验工况",
    citation: ""
  },
  dataset: {
    mode: "knee_decay",
    ensembleCount: 44,
    seed: 11042,
    xMin: 0,
    xMax: 1750,
    yMin: 60,
    yMax: 100,
    xLabel: "观测周期",
    yLabel: "性能指标 (%)"
  },
  paper: null,
  sidebarItems: [],
  beats: [
    { id: "B01", type: "establish", start: 0.0, end: 3.2, duration: 3.2, params: {} },
    { id: "B02", type: "extremes_caliper", start: 3.2, end: 6.2, duration: 3.0, params: { targetY: 80, label: "个体跨度显著" } },
    { id: "B03", type: "consensus_trend", start: 6.2, end: 9.2, duration: 3.0, params: { label: "核心共识趋势" } },
    { id: "B04", type: "slope_compare", start: 9.2, end: 13.0, duration: 3.8, params: { runSpan: 200, phase1Title: "前期：缓慢变化", phase2Title: "后期：加速剧变", delta1: "-2.6%", delta2: "-14%" } },
    { id: "B05", type: "interval_envelope", start: 13.0, end: 16.0, duration: 3.0, params: { boxLabel: "临界分布区间" } }
  ],
  cameraTrack: []
};
