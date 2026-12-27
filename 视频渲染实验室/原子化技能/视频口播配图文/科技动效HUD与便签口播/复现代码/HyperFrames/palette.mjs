/**
 * Skill 1 Curated Color Palettes — Distilled from Video 1 Reference Clusters + Generalized Sister Harmonies
 * Strictly ZERO gradient backgrounds (pure solid surfaces + hairline grid / subtle micro-grain only).
 */

export const PALETTES = {
  // 1. Primary Video-1 Kinetic Dark HUD (随变AI + HappyWan + 32/33 HUD)
  obsidian_volt: {
    id: "obsidian_volt",
    name: "曜石电能（科技动能暗底）",
    bgSolid: "#141518",
    bgMode: "kinetic_marquee",
    marqueeSolid: "#23252C",
    marqueeStroke: "rgba(255,255,255,0.11)",
    cardBg: "#1C1E24",
    cardBgSoft: "rgba(28,30,36,0.86)",
    cardBorder: "rgba(255,255,255,0.11)",
    textPrimary: "#F4F5F8",
    textMuted: "#9BA1AE",
    accent: "#52E568",        // Neon Volt Green (battery / active HUD)
    accent2: "#F5CC45",       // Amber Gold (rank bars / connectors / behind-person hero)
    accent3: "#4FA3FF",       // Sky Cobalt (column 1 / tech tag)
    accent4: "#A86BFF",       // Studio Violet (focus kanban / column 2)
    accentMint: "#46D39A",    // Mint Emerald (column 3 / star badge)
    alert: "#EF4D42",         // Alert Coral Red
    inkDark: "#121316",
    pipBorder: "#52E568",
    isLight: false,
  },

  // 2. Tactile Warm-Paper Sticky Note Studio (工作台手账便签)
  warm_paper_studio: {
    id: "warm_paper_studio",
    name: "暖米手账（手作胶带便签）",
    bgSolid: "#E0DCD2",
    bgMode: "tactile_paper",
    marqueeSolid: "#D2CDC1",
    marqueeStroke: "rgba(24,24,26,0.08)",
    cardBg: "#F8F5EC",
    cardBgSoft: "rgba(248,245,236,0.95)",
    cardBorder: "rgba(24,24,26,0.10)",
    tapeColor: "rgba(224,212,156,0.78)",
    highlighter: "#F4DC64",
    textPrimary: "#18181A",
    textMuted: "#6B675E",
    accent: "#D63A2E",        // Stamp Vermilion
    accent2: "#F4DC64",       // Highlighter Yellow
    accent3: "#2E6BE6",       // Editorial Blue
    accent4: "#1E222B",       // Deep Ink
    accentMint: "#2B9E68",
    alert: "#D63A2E",
    inkDark: "#18181A",
    pipBorder: "#FFFFFF",
    isLight: true,
  },

  // 3. Clean Engineering Light Workflow (Codex 时间轴与键帽流)
  clean_tech_light: {
    id: "clean_tech_light",
    name: "极简浅灰（工作流与多轨时间轴）",
    bgSolid: "#F1F2F4",
    bgMode: "clean_workflow",
    marqueeSolid: "#E2E5EA",
    marqueeStroke: "rgba(24,26,31,0.08)",
    cardBg: "#FFFFFF",
    cardBgSoft: "rgba(255,255,255,0.94)",
    cardBorder: "rgba(24,26,31,0.09)",
    darkPanel: "#1A1E27",
    textPrimary: "#181A1F",
    textMuted: "#6E7482",
    accent: "#F26430",        // Signal Orange
    accent2: "#3B82F6",       // Crisp Blue
    accent3: "#10B981",       // Emerald
    accent4: "#8B5CF6",       // Violet
    accentMint: "#10B981",
    alert: "#E11D48",
    inkDark: "#181A1F",
    pipBorder: "#1E222B",
    isLight: true,
  },

  // 4. Generalized Sister Palette A — Midnight Cobalt & Amber (财经/AI架构/硬科技)
  midnight_cobalt_amber: {
    id: "midnight_cobalt_amber",
    name: "深海钴琥珀（泛化硬核商业/架构）",
    bgSolid: "#10141C",
    bgMode: "kinetic_marquee",
    marqueeSolid: "#1C2332",
    marqueeStroke: "rgba(148,184,255,0.11)",
    cardBg: "#18202E",
    cardBgSoft: "rgba(24,32,46,0.88)",
    cardBorder: "rgba(148,184,255,0.14)",
    textPrimary: "#F2F6FC",
    textMuted: "#92A0B8",
    accent: "#38BDF8",        // Electric Cyan-Blue
    accent2: "#F59E0B",       // Warm Amber
    accent3: "#34D399",       // Jade Mint
    accent4: "#818CF8",       // Indigo
    accentMint: "#34D399",
    alert: "#F43F5E",
    inkDark: "#0E1219",
    pipBorder: "#38BDF8",
    isLight: false,
  },

  // 5. Generalized Sister Palette B — Espresso Lime & Coral (消费品牌/创意/自媒体)
  espresso_lime_coral: {
    id: "espresso_lime_coral",
    name: "浓缩咖青柠（泛化品牌/增长/创作者）",
    bgSolid: "#171412",
    bgMode: "kinetic_marquee",
    marqueeSolid: "#26211E",
    marqueeStroke: "rgba(255,244,230,0.10)",
    cardBg: "#221D1A",
    cardBgSoft: "rgba(34,29,26,0.88)",
    cardBorder: "rgba(255,244,230,0.12)",
    textPrimary: "#FAF6F0",
    textMuted: "#ABA197",
    accent: "#A3E635",        // Acid Lime
    accent2: "#FB923C",       // Tangerine
    accent3: "#38BDF8",       // Sky
    accent4: "#FB7185",       // Coral Rose
    accentMint: "#4ADE80",
    alert: "#F43F5E",
    inkDark: "#141110",
    pipBorder: "#A3E635",
    isLight: false,
  },

  // 6. Editorial Blueprint Light (NYT / Vox / 深度数据推演白底 — 零渐变!)
  editorial_blueprint_light: {
    id: "editorial_blueprint_light",
    name: "策展蓝图（深度数据推演暖白底）",
    bgSolid: "#F4F3EF",
    bgMode: "editorial_blueprint",
    marqueeSolid: "#E6E4DC",
    marqueeStroke: "rgba(22,23,26,0.07)",
    cardBg: "#FFFFFF",
    cardBgSoft: "#FAF9F6",
    cardBorder: "#DDDAD1",
    highlighter: "#F5D64E",
    textPrimary: "#16171A",
    textMuted: "#6B6C72",
    accent: "#235CE8",        // Editorial Cobalt Blue (data / public floor)
    accent2: "#C9362B",       // Editorial Vermilion Red (extreme / warning / key highlight)
    accent3: "#D9822B",       // Warm Ochre Amber
    accent4: "#16171A",       // Inverted Obsidian Card
    accentMint: "#1B8A5A",
    alert: "#C9362B",
    inkDark: "#16171A",
    pipBorder: "#235CE8",
    isLight: true,
  },

  // 7. Editorial Obsidian Telemetry (深度架构/硬件算力/博弈暗底 — 零渐变!)
  obsidian_telemetry_red: {
    id: "obsidian_telemetry_red",
    name: "黑曜遥测（架构总线与博弈暗底）",
    bgSolid: "#101114",
    bgMode: "editorial_obsidian",
    marqueeSolid: "#1B1D23",
    marqueeStroke: "rgba(255,255,255,0.08)",
    cardBg: "#17191E",
    cardBgSoft: "rgba(23,25,30,0.92)",
    cardBorder: "rgba(255,255,255,0.11)",
    textPrimary: "#F2F1EC",
    textMuted: "#8C909C",
    accent: "#D93829",        // Telemetry Crimson
    accent2: "#E8A838",       // Editorial Amber Gold
    accent3: "#3B82F6",       // Precision Cobalt
    accent4: "#F2F1EC",       // Ivory Contrast
    accentMint: "#2EB872",
    alert: "#D93829",
    inkDark: "#101114",
    pipBorder: "#D93829",
    isLight: false,
  },
};

export function getPalette(id) {
  return PALETTES[id] || PALETTES.obsidian_volt;
}
