/**
 * palettes.mjs — 4 curated solid-color editorial ink & drafting palettes.
 * Strictly ZERO background gradients (hard rule: 原子化技能正式成片硬规则.md).
 * 98.5% monochrome tonal harmony + <1.5% high-entropy semantic micro-accents.
 */

export const PALETTES = {
  editorial_paper: {
    id: "editorial_paper",
    label: "暖白版画纸感（源片基准）",
    isDark: false,
    bg: "#ebebe8",
    surface: "#f8f8f5",
    ink: "#161617",
    inkSoft: "#2d2d30",
    line: "#38383b",
    lineMuted: "#7a7a7e",
    hatch: "#4d4d52",
    gridSubtle: "#d4d4cf",
    cardBg: "#f9f9f6",
    cardBorder: "#d5d5d0",
    cardShadow: "rgba(22, 22, 23, 0.08)",
    badgeBg: "#1b1b1d",
    accents: {
      amber: "#ebbf38",
      emerald: "#43ad5b",
      vermilion: "#d93b2e",
      cobalt: "#2b60ad",
      ink: "#161617",
    },
  },
  drafting_cream: {
    id: "drafting_cream",
    label: "米白蓝图制图（米白基准 #eeeade）",
    isDark: false,
    bg: "#eeeade",
    surface: "#faf8f2",
    ink: "#182334",
    inkSoft: "#2d3d54",
    line: "#31435c",
    lineMuted: "#748396",
    hatch: "#4b5e78",
    gridSubtle: "#d9d4c5",
    cardBg: "#fbf9f3",
    cardBorder: "#d6d0c0",
    cardShadow: "rgba(24, 35, 52, 0.08)",
    badgeBg: "#182334",
    accents: {
      amber: "#d99a26",
      emerald: "#2c8f72",
      vermilion: "#cf4134",
      cobalt: "#265ea8",
      ink: "#182334",
    },
  },
  bauhaus_stone: {
    id: "bauhaus_stone",
    label: "包豪斯石膏建筑纸",
    isDark: false,
    bg: "#e6e4dd",
    surface: "#f5f4ef",
    ink: "#141413",
    inkSoft: "#2b2a28",
    line: "#343330",
    lineMuted: "#75736d",
    hatch: "#4a4843",
    gridSubtle: "#cfcdc4",
    cardBg: "#f6f5f0",
    cardBorder: "#ccc9bf",
    cardShadow: "rgba(20, 20, 19, 0.09)",
    badgeBg: "#141413",
    accents: {
      amber: "#d99b1e",
      emerald: "#2e8b57",
      vermilion: "#d63626",
      cobalt: "#1f4e8c",
      ink: "#141413",
    },
  },
  atelier_noir: {
    id: "atelier_noir",
    label: "深炭粉笔蚀刻（纯暗底对比）",
    isDark: true,
    bg: "#141517",
    surface: "#1f2125",
    ink: "#ebebe8",
    inkSoft: "#c7c8c4",
    line: "#d4d5d0",
    lineMuted: "#7c7f86",
    hatch: "#8c9098",
    gridSubtle: "#25272c",
    cardBg: "#1d1f23",
    cardBorder: "#35383f",
    cardShadow: "rgba(0, 0, 0, 0.35)",
    badgeBg: "#ebebe8",
    accents: {
      amber: "#f0b840",
      emerald: "#63cc80",
      vermilion: "#ef5447",
      cobalt: "#5da9eb",
      ink: "#ebebe8",
    },
  },
};

export function resolvePalette(name) {
  return PALETTES[name] || PALETTES.editorial_paper;
}

export function hexToRgbArray(hex) {
  const clean = String(hex || "#161617").replace("#", "");
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
