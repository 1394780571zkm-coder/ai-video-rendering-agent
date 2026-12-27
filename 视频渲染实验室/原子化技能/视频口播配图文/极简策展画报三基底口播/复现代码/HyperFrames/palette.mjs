/**
 * Skill 2 Curated Architectural Editorial Palettes — 3 Signature Canvases + 3 Generalized Sister Harmonies
 * STRICTLY ZERO gradient backgrounds (pure flat museum surfaces + sculptural shadow relief only).
 */

export const EDITORIAL_PALETTES = {
  // 1. Canvas A — Gallery Porcelain White (Video 2 primary)
  gallery_porcelain: {
    id: "gallery_porcelain",
    name: "策展瓷白（美术馆高定主基底）",
    bgSolid: "#F2F2F0",
    cardBg: "#FFFFFF",
    cardSoft: "#F7F7F5",
    cardBorder: "rgba(24,24,26,0.07)",
    shadowColor: "rgba(18,18,22,0.09)",
    textPrimary: "#18181A",
    textMuted: "#76767B",
    accent: "#8C1D18",         // Lacquer Museum Crimson
    markerRed: "#D92B24",      // Hand-drawn organic marker red
    pillDarkBg: "#1D1D20",
    pillDarkText: "#F5F5F2",
    pillLightBg: "#FFFFFF",
    pillLightText: "#232326",
    hairline: "#D6D4CF",
    isDark: false,
    pipBorder: "#FFFFFF",
  },

  // 2. Canvas B — Deep Obsidian Studio (Video 2 dark aphorism / high-contrast comparison)
  obsidian_studio: {
    id: "obsidian_studio",
    name: "黑曜石剧场（金句与深色高对比基底）",
    bgSolid: "#121316",
    cardBg: "#1B1C21",
    cardSoft: "#22232A",
    cardBorder: "rgba(255,255,255,0.10)",
    shadowColor: "rgba(0,0,0,0.52)",
    textPrimary: "#F4F3EF",
    textMuted: "#8F929C",
    accent: "#C83228",         // Spotlight Crimson
    markerRed: "#E03B30",
    pillDarkBg: "#26272E",
    pillDarkText: "#F5F5F2",
    pillLightBg: "#F4F3EF",
    pillLightText: "#141518",
    hairline: "rgba(255,255,255,0.14)",
    isDark: true,
    pipBorder: "#FFFFFF",
  },

  // 3. Canvas C — Sculptural Museum Crimson (Video 2 dramatic chapter relief takeover)
  museum_crimson: {
    id: "museum_crimson",
    name: "博物馆深红（浮雕章节与情绪峰值基底）",
    bgSolid: "#780C07",
    cardBg: "#6D0A06",
    cardSoft: "#83140E",
    reliefLight: "#98221B",
    reliefShadow: "#4A0503",
    cardBorder: "rgba(255,235,225,0.12)",
    shadowColor: "rgba(42,3,2,0.55)",
    textPrimary: "#F5EFE6",
    textMuted: "#CFA7A0",
    accent: "#F5EFE6",
    markerRed: "#F5EFE6",
    pillDarkBg: "#2A0605",
    pillDarkText: "#F5EFE6",
    pillLightBg: "#F5EFE6",
    pillLightText: "#6E0B07",
    hairline: "rgba(245,239,230,0.22)",
    isDark: true,
    pipBorder: "#F5EFE6",
  },

  // 4. Generalized Sister Palette A — Sage Mineral (建筑/健康/可持续/生活方式)
  sage_mineral: {
    id: "sage_mineral",
    name: "矿石鼠尾草（泛化建筑/人文/生活方式）",
    bgSolid: "#EEF0EC",
    cardBg: "#FFFFFF",
    cardSoft: "#F5F7F4",
    cardBorder: "rgba(28,36,32,0.08)",
    shadowColor: "rgba(24,34,29,0.09)",
    textPrimary: "#1C2420",
    textMuted: "#6C7771",
    accent: "#2B5B4B",
    markerRed: "#C24E36",
    pillDarkBg: "#1C2420",
    pillDarkText: "#F4F6F3",
    pillLightBg: "#FFFFFF",
    pillLightText: "#1C2420",
    hairline: "#CFD5CE",
    isDark: false,
    pipBorder: "#FFFFFF",
  },

  // 5. Generalized Sister Palette B — Deep Navy Ivory (宏观金融/商业战略/法务)
  deep_navy_ivory: {
    id: "deep_navy_ivory",
    name: "深海藏蓝象牙（泛化商业战略/宏观金融）",
    bgSolid: "#111827",
    cardBg: "#1A2336",
    cardSoft: "#212D44",
    reliefLight: "#2B3A57",
    reliefShadow: "#090E18",
    cardBorder: "rgba(243,239,230,0.12)",
    shadowColor: "rgba(5,9,18,0.52)",
    textPrimary: "#F3EFE6",
    textMuted: "#9BA7BC",
    accent: "#C59B56",
    markerRed: "#E05A47",
    pillDarkBg: "#0A101C",
    pillDarkText: "#F3EFE6",
    pillLightBg: "#F3EFE6",
    pillLightText: "#111827",
    hairline: "rgba(243,239,230,0.18)",
    isDark: true,
    pipBorder: "#F3EFE6",
  },

  // 6. Generalized Sister Palette C — Warm Sand Linen (美学设计/品牌策展/文化)
  warm_sand_linen: {
    id: "warm_sand_linen",
    name: "暖砂亚麻（泛化美学/设计/消费品牌）",
    bgSolid: "#EFECE4",
    cardBg: "#FAF8F3",
    cardSoft: "#F4F1E9",
    cardBorder: "rgba(33,29,27,0.08)",
    shadowColor: "rgba(33,29,27,0.09)",
    textPrimary: "#211D1B",
    textMuted: "#787069",
    accent: "#9C3A24",
    markerRed: "#C43E24",
    pillDarkBg: "#211D1B",
    pillDarkText: "#FAF8F3",
    pillLightBg: "#FAF8F3",
    pillLightText: "#211D1B",
    hairline: "#D7D1C5",
    isDark: false,
    pipBorder: "#FAF8F3",
  },
};

export function getEditorialPalette(id) {
  return EDITORIAL_PALETTES[id] || EDITORIAL_PALETTES.gallery_porcelain;
}
