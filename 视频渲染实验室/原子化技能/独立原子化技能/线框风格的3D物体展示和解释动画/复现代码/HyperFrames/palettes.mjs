/**
 * palettes.mjs — Dual-source real measured color systems + Three Constitutions discipline.
 * HARD RULE: All stage backgrounds are PURE SOLID non-gradient hex colors.
 * Each film locks ONE primary palette to preserve color discipline (70/20/10 hierarchy).
 */

export const PALETTES = {
  /** Signature source palette distilled directly from videos 08 + 09 */
  emerald_signal: {
    name: "emerald_signal",
    label: "翡翠信号（双源片基准）",
    bgDark: "#0b0c0e",
    bgGrid: "#121316",
    bgLight: "#cacbc8",
    bgIvory: "#eeeade",
    gridLine: "#2e333c",
    gridMajor: "#464e5c",
    pedestalTop: "#d8d9d6",
    pedestalSide: "#17181c",
    shadowPlate: "#6b6e70",
    halftoneDot: "#7d8083",
    accent: "#07fb8e",       // Live highlighter & telemetry neon mint
    accentMid: "#1fe090",    // Inner cylinder body fill
    accentSoft: "#8cf5cd",   // Meniscus specular edge
    accentInk: "#060907",    // Reversed razor-black ink inside highlighter
    warn: "#f28e42",         // Amber threshold breach (U01 79%)
    warnMid: "#d97a38",
    critical: "#fe5800",     // Vermilion accelerated collapse (U02 42%)
    rimAlert: "#ff2a3c",     // Far-depth silhouette observer indicator dots/bars
    cardBg: "#090a0c",
    cardBackBg: "#121418",
    cardBorder: "#cfd5dc",
    cardRule: "#333942",
    textPrimary: "#f4f6f8",
    textBody: "#d0d6dc",
    textMuted: "#8c949e",
    calloutBg: "#e0e2dd",
    calloutText: "#141618",
    wireLight: "#e0e6ec",
    wireDark: "#24272b",
    headlineMain: "#f7f5f0",
    headlineAccent: "#ff7e26",
    linkGlow: "#52ffb4",
  },

  /** Aerospace / Ocean / Precision Semiconductor */
  cyan_blueprint: {
    name: "cyan_blueprint",
    label: "冰青蓝图（航天/芯片/海洋）",
    bgDark: "#0a0d11",
    bgGrid: "#10141a",
    bgLight: "#c9ced2",
    bgIvory: "#eaece8",
    gridLine: "#293544",
    gridMajor: "#3f5268",
    pedestalTop: "#d7dce0",
    pedestalSide: "#151a22",
    shadowPlate: "#636b73",
    halftoneDot: "#7f878f",
    accent: "#2de2ff",
    accentMid: "#22b8e6",
    accentSoft: "#92f0ff",
    accentInk: "#05090d",
    warn: "#ffad42",
    warnMid: "#d98b29",
    critical: "#ff5c2b",
    rimAlert: "#ff483b",
    cardBg: "#080b0f",
    cardBackBg: "#10151d",
    cardBorder: "#c0cbd6",
    cardRule: "#26313e",
    textPrimary: "#f0f5fa",
    textBody: "#c2cdd8",
    textMuted: "#788796",
    calloutBg: "#d8dfe5",
    calloutText: "#12171e",
    wireLight: "#dce8f2",
    wireDark: "#1f262e",
    headlineMain: "#f1f6fb",
    headlineAccent: "#38e3ff",
    linkGlow: "#5cebff",
  },

  /** Finance / Energy / Metallurgy / Museum Archive */
  amber_precision: {
    name: "amber_precision",
    label: "琥珀精密（能源/工业/金融）",
    bgDark: "#0d0c0a",
    bgGrid: "#151310",
    bgLight: "#cfccc5",
    bgIvory: "#eeeade",
    gridLine: "#2d2923",
    gridMajor: "#433c33",
    pedestalTop: "#dedbd3",
    pedestalSide: "#1b1915",
    shadowPlate: "#706b62",
    halftoneDot: "#8c867c",
    accent: "#ffca3a",
    accentMid: "#e5a922",
    accentSoft: "#ffe38a",
    accentInk: "#0c0a05",
    warn: "#ff7f32",
    warnMid: "#d86420",
    critical: "#f2441d",
    rimAlert: "#ff4626",
    cardBg: "#0b0a08",
    cardBackBg: "#161410",
    cardBorder: "#d2ccc0",
    cardRule: "#353028",
    textPrimary: "#f8f5ee",
    textBody: "#d2ccc0",
    textMuted: "#8d8578",
    calloutBg: "#e2ded5",
    calloutText: "#1a1712",
    wireLight: "#ebe5d8",
    wireDark: "#26231e",
    headlineMain: "#faf6ee",
    headlineAccent: "#ffbe2e",
    linkGlow: "#ffd666",
  },

  /** Biotech / Acoustics / Quantum Optics */
  lime_lab: {
    name: "lime_lab",
    label: "酸橙实验（生科/农林/光学）",
    bgDark: "#0b0d0b",
    bgGrid: "#121512",
    bgLight: "#cbcdc7",
    bgIvory: "#edece3",
    gridLine: "#262c25",
    gridMajor: "#384136",
    pedestalTop: "#d9dcd4",
    pedestalSide: "#171a16",
    shadowPlate: "#696e66",
    halftoneDot: "#858a82",
    accent: "#b8ff3c",
    accentMid: "#94db25",
    accentSoft: "#dcff94",
    accentInk: "#090c04",
    warn: "#f59e3d",
    warnMid: "#d68224",
    critical: "#ff5424",
    rimAlert: "#ff3c2e",
    cardBg: "#090b09",
    cardBackBg: "#121611",
    cardBorder: "#c5cbc0",
    cardRule: "#2b3228",
    textPrimary: "#f3f6f0",
    textBody: "#c8cfc3",
    textMuted: "#7f887a",
    calloutBg: "#dce0d6",
    calloutText: "#141812",
    wireLight: "#e0e6da",
    wireDark: "#21261f",
    headlineMain: "#f5f8f2",
    headlineAccent: "#b8ff3c",
    linkGlow: "#ccff6b",
  },
};

/** 4 archival 3D container skins (brand-free procedural material color sets). */
export const BOX_SKINS = {
  /** Real measured kraft cardboard tones from source video 09 (lifted for 3-face clarity) */
  kraft: {
    lit: "#bd9667",
    mid: "#9e7a4e",
    shadow: "#7c5d39",
    inner: "#3b2b18",
    edge: "#2a1d10",
    flute: "#664a2c",
    ink: "#1a130b",
    hatch: "#a4aab2",
  },
  /** Brushed dark anodized aluminum flight case */
  slate_metal: {
    lit: "#6a7585",
    mid: "#4c5563",
    shadow: "#343b45",
    inner: "#14181e",
    edge: "#a5b2c2",
    flute: "#2a303a",
    ink: "#f2f6fa",
    hatch: "#7e8a9a",
  },
  /** Warm museum archival linen box */
  ivory_museum: {
    lit: "#d8d1c2",
    mid: "#bfb7a6",
    shadow: "#9e9685",
    inner: "#4c473e",
    edge: "#3c372f",
    flute: "#8a8272",
    ink: "#1e1b16",
    hatch: "#8e887b",
  },
  /** Deep CAD blueprint technical crate */
  blueprint_wire: {
    lit: "#1e2e40",
    mid: "#162332",
    shadow: "#0f1924",
    inner: "#080d14",
    edge: "#59cfff",
    flute: "#27435e",
    ink: "#d4f2ff",
    hatch: "#3b6c8c",
  },
};

export function getPalette(name) {
  return PALETTES[name] || PALETTES.emerald_signal;
}

export function getBoxSkin(name) {
  return BOX_SKINS[name] || BOX_SKINS.kraft;
}
