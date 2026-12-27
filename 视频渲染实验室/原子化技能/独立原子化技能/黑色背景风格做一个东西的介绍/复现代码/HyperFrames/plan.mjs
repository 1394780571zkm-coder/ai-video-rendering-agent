import { getPalette } from "./palette.mjs";

export function clampEvenDim(v, fallback) {
  const n = Math.round(Number(v) || fallback);
  const clamped = Math.max(128, Math.min(4096, n));
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

export function buildPlan(rawInput = {}) {
  const input = typeof rawInput === "string" ? { text: rawInput } : (rawInput || {});
  const width = clampEvenDim(input.width, 1920);
  const height = clampEvenDim(input.height, 1080);
  const duration = Math.max(2.0, Math.min(180.0, Number(input.duration) || 18.0));
  const palette = getPalette(input.palette || "emerald_obsidian").id;

  // If caller provided custom modules/objects/cameraKeyframes, preserve them cleanly
  if (Array.isArray(input.panels) || Array.isArray(input.entities3d)) {
    return {
      title: input.title || "暗黑工程精密展示",
      width,
      height,
      duration,
      fps: 30,
      palette,
      breatheAmp: input.breatheAmp ?? 0.016,
      cadGuides: Array.isArray(input.cadGuides) ? input.cadGuides : [],
      entities3d: Array.isArray(input.entities3d) ? input.entities3d : [],
      panels: Array.isArray(input.panels) ? input.panels : [],
      cameraKeyframes: Array.isArray(input.cameraKeyframes) ? input.cameraKeyframes : [],
      impacts: Array.isArray(input.impacts) ? input.impacts : [],
      hudPins: Array.isArray(input.hudPins) ? input.hudPins : [],
    };
  }

  // Fallback high-craft default briefing showcase (purely generic hardware telemetry)
  return {
    title: input.title || "精密算力模组工程评测",
    width,
    height,
    duration,
    fps: 30,
    palette,
    breatheAmp: 0.016,
    cadGuides: [
      { from: [-8.5, 2.35, 0], to: [12.5, 2.35, 0], opacity: 0.45 },
      { from: [-8.5, -2.35, 0], to: [12.5, -2.35, 0], opacity: 0.45 },
      { from: [-0.35, -4.5, 0], to: [-0.35, 4.5, 0], opacity: 0.42 },
      { from: [5.6, -4.5, 0], to: [5.6, 4.5, 0], opacity: 0.36 },
    ],
    entities3d: [
      {
        id: "hero_chip",
        type: "chip_die",
        pos: [-2.45, 0.15, 0.25],
        scale: 1.05,
        silkscreen: ["CORE-X9 // 3NM", "NPU 128-TILE", "HBM3E 192GB", "TDP 240W"],
        keyframes: [
          { at: 0, spinY: -0.32, tiltX: 0.22, xray: 0, opacity: 1 },
          { at: 5.5, spinY: 0.24, tiltX: 0.15, xray: 0.0, opacity: 1 },
          { at: 7.4, spinY: 0.52, tiltX: 0.18, xray: 1.0, opacity: 1 },
          { at: 10.5, spinY: 0.85, tiltX: 0.12, xray: 1.0, opacity: 1 },
        ],
      },
    ],
    panels: [
      {
        id: "hud_main",
        kind: "odometer_hud",
        pos: [2.15, 0.2, 0.1],
        size: [4.7, 2.75],
        canvasSize: [1040, 608],
        start: 0.2,
        end: 10.8,
        config: {
          title: "持续推理吞吐",
          subtitle: "Sustained Inference Throughput",
          unit: "TOPS",
          decimals: 1,
          keyframes: [
            { at: 0.5, value: 420.0, hold: 0.7 },
            { at: 3.2, value: 684.5, hold: 0.6, ease: "expoOut" },
            { at: 6.8, value: 892.0, hold: 0.8, ease: "quintInOut" },
          ],
          subGauge: {
            title: "热设计余量",
            subtitle: "Thermal Headroom",
            min: 0,
            max: 100,
            unit: "%",
            warnBelow: 75,
            keyframes: [
              { at: 0.5, value: 94, hold: 0.8 },
              { at: 3.2, value: 86, hold: 0.6 },
              { at: 6.8, value: 81, hold: 0.8 },
            ],
          },
        },
      },
      {
        id: "spec_table",
        kind: "precision_table",
        pos: [9.4, 0.1, 0.1],
        size: [6.4, 3.65],
        canvasSize: [1320, 752],
        start: 8.6,
        end: 18.0,
        config: {
          title: "三代架构实测参数对比",
          subtitle: "BENCHMARK SPEC MATRIX // FP8",
          highlightRow: 3,
          scanStart: 10.6,
          scanDuration: 1.8,
          columns: [
            { label: "评估维度", width: 0.28, align: "left" },
            { label: "前代 Gen-2", width: 0.20, align: "right" },
            { label: "旗舰 Gen-3", width: 0.22, align: "right" },
            { label: "相对增益", width: 0.30, align: "right", bar: true },
          ],
          rows: [
            { cells: ["稀疏算力", "410 TOPS", "892 TOPS", "+117%"], barRatio: 0.92, accent: true },
            { cells: ["显存带宽", "2.4 TB/s", "4.8 TB/s", "+100%"], barRatio: 0.84 },
            { cells: ["首字延迟", "48.2 ms", "19.6 ms", "-59%"], barRatio: 0.76 },
            { cells: ["每瓦能效", "1.71 T/W", "3.72 T/W", "+118%"], barRatio: 0.96, accent: true },
          ],
        },
      },
      {
        id: "verdict_top",
        kind: "verdict_banner",
        pos: [9.4, 2.55, 0.18],
        size: [6.2, 1.05],
        canvasSize: [1280, 220],
        start: 14.2,
        end: 18.0,
        config: {
          prefix: "能效跃升：",
          value: "2.18×",
          subtitle: "ENGINEERING VERDICT // VERIFIED BENCHMARK",
        },
      },
    ],
    cameraKeyframes: [
      { at: 0.0, pos: [-1.4, 0.9, 8.8], target: [-0.1, 0.1, 0], roll: -10.5, fov: 40 },
      { at: 3.4, pos: [1.5, 0.3, 6.2], target: [1.6, 0.2, 0], roll: -6.5, fov: 37, ease: "quintInOut", hold: 0.8 },
      { at: 6.4, pos: [-2.6, 0.55, 5.2], target: [-2.3, 0.15, 0.2], roll: -12.0, fov: 36, ease: "twoStageAccel", hold: 1.2 },
      { at: 10.6, pos: [9.1, 0.4, 7.6], target: [9.4, 0.1, 0], roll: -4.5, fov: 39, ease: "quintInOut", hold: 1.6 },
      { at: 15.2, pos: [9.4, 0.55, 8.6], target: [9.4, 0.55, 0], roll: 0.0, fov: 39, ease: "quintInOut" },
    ],
    impacts: [],
    hudPins: [],
  };
}
