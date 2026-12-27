/**
 * plan.mjs — Schema normalizer for declarative JSON plans and custom scene-module runs.
 */

export const DEFAULT_PLAN = {
  title: "概念升维演进",
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 15.0,
  palette: "editorial_paper",
  hub: {
    label: "核心\n系统",
    sigils: ["confused_spiral", "check_ok", "score_100"],
  },
  commandCard: {
    enabled: true,
    prompt: "编排五维立体结构与精准落位",
    modeTag: "构型",
    statusText: "Computing...",
  },
  satellites: [
    { type: "matte_cone", material: "matte_ink", label: "边界约束" },
    { type: "lattice_cube", material: "arch_grid", label: "拓扑网格" },
    { type: "halftone_sphere", material: "halftone", label: "核心权重" },
    { type: "ribbed_cylinder", material: "engraved_lines", label: "稳态管道" },
    { type: "etched_torus", material: "radial_etch", label: "反馈闭环" },
  ],
};

function clampEven(n, fallback) {
  const v = Math.round(Number(n) || fallback);
  const clamped = Math.max(128, Math.min(4096, v));
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

export function buildPlan(input = {}) {
  const raw = typeof input === "string" ? { text: input } : { ...(input || {}) };
  return {
    ...DEFAULT_PLAN,
    ...raw,
    width: clampEven(raw.width, DEFAULT_PLAN.width),
    height: clampEven(raw.height, DEFAULT_PLAN.height),
    fps: Math.max(24, Math.min(60, Number(raw.fps) || DEFAULT_PLAN.fps)),
    duration: Math.max(4, Math.min(180, Number(raw.duration) || DEFAULT_PLAN.duration)),
    palette: raw.palette || DEFAULT_PLAN.palette,
    hub: { ...DEFAULT_PLAN.hub, ...(raw.hub || {}) },
    commandCard: { ...DEFAULT_PLAN.commandCard, ...(raw.commandCard || {}) },
    satellites: Array.isArray(raw.satellites) && raw.satellites.length ? raw.satellites : DEFAULT_PLAN.satellites,
  };
}
