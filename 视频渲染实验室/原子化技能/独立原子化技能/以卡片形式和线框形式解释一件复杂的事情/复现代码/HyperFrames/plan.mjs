import { PALETTES } from "./palette.mjs";
import { DIAGRAM_TYPES } from "./diagrams.mjs";

const VALID_CARD_STYLES = new Set([
  "blueprint_dossier",
  "editorial_tall",
  "split_glass_index",
  "minimal_monolith",
]);

const VALID_MODES = new Set([
  "full_pipeline",         // Fan -> X-Ray -> Slice Tunnel -> Cross-Links -> Collapse Morph -> 3D Constellation -> Path
  "cards_and_tunnel",      // Only card fan + X-ray overlap + 3D slice tunnel + cross-links
  "tunnel_only",           // Direct 3D exploded architectural slices + scanlight + piercing links
  "constellation_only",    // Direct 3D axes + node locators + web + primary path
  "constellation_to_cards",// Reverse L2 narrative: global 3D graph -> collapse/zoom -> unfold 3D slice cards!
]);

const DEFAULT_TIMING = Object.freeze({
  fanIn: [0.00, 0.105],
  scanCards: [0.100, 0.185],
  toXray: [0.175, 0.245],
  snapCopper: [0.245, 0.305],
  resolid: [0.300, 0.335],
  explode: [0.320, 0.405],
  scanBeam: [0.405, 0.505],
  crossLink: [0.515, 0.615],
  collapse: [0.618, 0.680],
  axesBurst: [0.662, 0.728],
  nodesIn: [0.715, 0.810],
  webIn: [0.805, 0.892],
  pathIn: [0.885, 0.962],
  hold: [0.955, 1.000],
});

function evenDim(val, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(128, Math.min(4096, Math.round(n)));
  return clamped % 2 === 0 ? clamped : clamped + (clamped < 4096 ? 1 : -1);
}

/** Auto-generate structured demo plan strictly from raw Chinese text if user passes --text. */
function planFromPlainText(rawText) {
  const clean = String(rawText || "复杂系统推演").trim();
  const chunks = clean
    .split(/[，。；、！？\n]+/)
    .map(s => s.trim())
    .filter(Boolean);
  const pickLabel = (i, fallback) => {
    const src = chunks[i % Math.max(1, chunks.length)] || fallback;
    return src.length <= 6 ? src : src.slice(0, 6);
  };
  const cards = Array.from({ length: 10 }, (_, i) => ({
    eyebrow: "关键维度",
    eyebrowEn: "DIMENSION",
    code: String(i + 1).padStart(2, "0"),
    title: pickLabel(i, `要素${i + 1}`),
    subtitle: "",
    diagram: DIAGRAM_TYPES[i % DIAGRAM_TYPES.length],
    inTunnel: i >= 4,
  }));
  const nodes = Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * Math.PI * 2;
    const r = i % 2 === 0 ? 3.1 : 1.9;
    return {
      id: `n${i}`,
      label: pickLabel(i, `节点${i + 1}`),
      pos: [
        Number((Math.cos(a) * r).toFixed(2)),
        Number((((i % 3) - 1) * 1.15).toFixed(2)),
        Number((Math.sin(a) * r).toFixed(2)),
      ],
      major: i === 0 || i === 4 || i === 8,
    };
  });
  const edges = [
    ["n0","n1"],["n1","n2"],["n2","n3"],["n3","n4"],["n4","n5"],
    ["n5","n6"],["n6","n7"],["n7","n8"],["n8","n9"],["n9","n0"],
    ["n0","n3"],["n2","n6"],["n1","n7"],["n4","n8"],["n3","n9"],
  ];
  return {
    title: pickLabel(0, "关系推演"),
    palette: "amber_copper",
    mode: "full_pipeline",
    duration: 18.0,
    cards,
    sliceCount: 6,
    intersection: { label: "核心交集", sublabel: "SHARED CORE" },
    graph: {
      gridStyle: "cartesian",
      axisLabels: { x: "X", y: "Z", z: "Y" },
      nodes,
      edges,
      primaryPath: ["n0", "n3", "n4", "n8"],
    },
  };
}

export function buildPlan(rawInput) {
  const input = (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput))
    ? (rawInput.cards || rawInput.graph ? rawInput : { ...planFromPlainText(rawInput.text), ...rawInput })
    : planFromPlainText(String(rawInput || ""));

  const width = evenDim(input.width, 1920);
  const height = evenDim(input.height, 1080);
  const duration = Math.max(4.0, Math.min(120.0, Number(input.duration) || 18.0));
  const palette = PALETTES[input.palette] ? input.palette : "amber_copper";
  const mode = VALID_MODES.has(input.mode) ? input.mode : "full_pipeline";
  const cardStyle = VALID_CARD_STYLES.has(input.cardStyle) ? input.cardStyle : "blueprint_dossier";

  const cards = Array.isArray(input.cards) && input.cards.length > 0
    ? input.cards.map((c, i) => ({
        eyebrow: String(c.eyebrow || "核心领域").slice(0, 12),
        eyebrowEn: String(c.eyebrowEn || "DOMAIN").slice(0, 28),
        code: String(c.code || String(i + 1).padStart(2, "0")).slice(0, 8),
        title: String(c.title || `要素${i + 1}`).slice(0, 12),
        subtitle: c.subtitle ? String(c.subtitle).slice(0, 26) : "",
        metric: c.metric ? String(c.metric).slice(0, 20) : "",
        diagram: c.diagram || DIAGRAM_TYPES[i % DIAGRAM_TYPES.length],
        diagramTag: c.diagramTag ? String(c.diagramTag).slice(0, 18) : "",
        customPrimitives: Array.isArray(c.customPrimitives) ? c.customPrimitives : undefined,
        inTunnel: Boolean(c.inTunnel),
      }))
    : planFromPlainText(input.text || "").cards;

  const sliceCount = Math.max(2, Math.min(8, Math.min(cards.length, Number(input.sliceCount) || 6)));
  const intersection = {
    label: String(input.intersection?.label || "共有区域").slice(0, 10),
    sublabel: String(input.intersection?.sublabel || "").slice(0, 22),
  };

  const rawG = input.graph || planFromPlainText(input.text || "").graph;
  const nodes = (rawG.nodes || []).map((n, i) => ({
    id: String(n.id || `n${i}`),
    label: String(n.label || `节点${i + 1}`).slice(0, 10),
    pos: [Number(n.pos?.[0] ?? 0), Number(n.pos?.[1] ?? 0), Number(n.pos?.[2] ?? 0)],
    major: Boolean(n.major),
    tag: n.tag ? String(n.tag).slice(0, 12) : "",
  }));

  return {
    title: String(input.title || "关系推演"),
    sourceText: input.sourceText || input.text || "",
    width,
    height,
    fps: 30,
    duration,
    palette,
    mode,
    cardStyle,
    renderScale: Math.max(0.5, Math.min(1.0, Number(input.renderScale) || 1.0)),
    scanPasses: Math.max(1, Math.min(3, Math.round(Number(input.scanPasses) || 1))),
    cards,
    sliceCount,
    intersection,
    crossLinks: Array.isArray(input.crossLinks) ? input.crossLinks : [],
    graph: {
      gridStyle: rawG.gridStyle === "radial" ? "radial" : "cartesian",
      axisLabels: rawG.axisLabels || { x: "X", y: "Z", z: "Y" },
      nodes,
      edges: Array.isArray(rawG.edges) ? rawG.edges : [],
      primaryPath: Array.isArray(rawG.primaryPath) ? rawG.primaryPath : [],
      secondaryPath: Array.isArray(rawG.secondaryPath) ? rawG.secondaryPath : [],
    },
    timing: { ...DEFAULT_TIMING, ...(input.timing || {}) },
    cameraStyle: input.cameraStyle || "cinematic_default",
    cameraKeyframes: Array.isArray(input.cameraKeyframes) ? input.cameraKeyframes : null,
  };
}
