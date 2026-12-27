import * as THREE from "three";

export const INK_HEX = 0x181818;
export const PAPER_HEX = 0xf2f2ef;

export function clamp(v, min = 0, max = 1) {
  return Math.min(max, Math.max(min, v));
}

export function phase(t, start, dur) {
  if (dur <= 0) return t >= start ? 1 : 0;
  return clamp((t - start) / dur, 0, 1);
}

export function easeOutCubic(x) {
  const t = clamp(x);
  return 1 - Math.pow(1 - t, 3);
}

export function easeInOutCubic(x) {
  const t = clamp(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutBack(x, s = 1.55) {
  const t = clamp(x) - 1;
  return 1 + (s + 1) * t * t * t + s * t * t;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addInkEdges(mesh, threshold = 18, color = INK_HEX) {
  const geo = new THREE.EdgesGeometry(mesh.geometry, threshold);
  const mat = new THREE.LineBasicMaterial({ color });
  const lines = new THREE.LineSegments(geo, mat);
  mesh.add(lines);
  return lines;
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function createRoundedOutlinePlane(w, h, radius = 0.22, strokeColor = "#181818", fillColor = "#ffffff", strokePx = 7) {
  const cw = 512;
  const ch = Math.max(128, Math.round((512 * h) / w));
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  const pad = Math.ceil(strokePx * 1.4);
  const rPx = Math.round((radius / w) * cw);
  roundedRectPath(ctx, pad, pad, cw - pad * 2, ch - pad * 2, rPx);
  if (fillColor) {
    ctx.fillStyle = fillColor;
    ctx.fill();
  }
  ctx.lineWidth = strokePx;
  ctx.strokeStyle = strokeColor;
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

export const STANDEE_THEMES = {
  // === Tier 1: 低饱和 · 柔高明度（分支 / 次要补充 / 辅助承接点，退让不抢戏） ===
  light: {
    tier: "low",
    fill: "#ffffff",
    stroke: "#181818",
    title: "#181818",
    subtitle: "#3a3e45",
    meta: "#7c8087",
    watermark: "rgba(24,24,24,0.055)",
    backHex: 0xf4f4f0,
    baseFill: "#ffffff",
    accentBand: "",
    isDarkText: true,
  },
  low_slate: {
    tier: "low",
    fill: "#e3e8ee",
    stroke: "#2b3038",
    title: "#2b323b",
    subtitle: "#525b66",
    meta: "#78818d",
    watermark: "rgba(43,50,59,0.055)",
    backHex: 0xd5dce4,
    baseFill: "#f5f7fa",
    accentBand: "#97a5b5",
    isDarkText: true,
  },
  low_sage: {
    tier: "low",
    fill: "#dfe9e4",
    stroke: "#26332d",
    title: "#26362f",
    subtitle: "#4a6156",
    meta: "#6f857a",
    watermark: "rgba(38,54,47,0.055)",
    backHex: 0xd1dfd8,
    baseFill: "#f4f8f6",
    accentBand: "#8caf9e",
    isDarkText: true,
  },
  low_sand: {
    tier: "low",
    fill: "#ece8dd",
    stroke: "#333028",
    title: "#363227",
    subtitle: "#5e5848",
    meta: "#857e6d",
    watermark: "rgba(54,50,39,0.055)",
    backHex: 0xdfd9cb,
    baseFill: "#f8f6f0",
    accentBand: "#b3a98f",
    isDarkText: true,
  },

  // === Tier 2: 中饱和 · 稳重中明度（常规叙事主干 / 阶段演进 / 阵营过渡） ===
  cobalt: {
    tier: "medium",
    fill: "#345478",
    stroke: "#181818",
    title: "#ffffff",
    subtitle: "#dde8f5",
    meta: "#a8c0dc",
    watermark: "rgba(255,255,255,0.075)",
    backHex: 0x27405c,
    baseFill: "#ecf2f9",
    accentBand: "#223954",
    isDarkText: false,
  },
  amber: {
    tier: "medium",
    fill: "#ebd16b",
    stroke: "#181818",
    title: "#181818",
    subtitle: "#302c1d",
    meta: "#615836",
    watermark: "rgba(24,24,24,0.07)",
    backHex: 0xd9be57,
    baseFill: "#fffdf2",
    accentBand: "#181818",
    isDarkText: true,
  },
  mint: {
    tier: "medium",
    fill: "#cbeadd",
    stroke: "#181818",
    title: "#112b22",
    subtitle: "#214a3b",
    meta: "#3d6e5c",
    watermark: "rgba(24,24,24,0.06)",
    backHex: 0xb8decb,
    baseFill: "#f2fbf7",
    accentBand: "#2e9e7e",
    isDarkText: true,
  },
  coral: {
    tier: "medium",
    fill: "#fadad0",
    stroke: "#181818",
    title: "#28140f",
    subtitle: "#5c2c21",
    meta: "#8a4638",
    watermark: "rgba(217,70,47,0.075)",
    backHex: 0xedc6ba,
    baseFill: "#fff7f5",
    accentBand: "#d9563e",
    isDarkText: true,
  },

  // === Tier 3: 高饱和 · 强明度反差（本单元绝对重点 / 动画高潮主角 / 核心痛点与逆袭王座！） ===
  emerald: {
    tier: "high",
    fill: "#0ca868",
    stroke: "#111111",
    title: "#ffffff",
    subtitle: "#effef7",
    meta: "#c7fae3",
    watermark: "rgba(255,255,255,0.10)",
    backHex: 0x087d4d,
    baseFill: "#d6f7e8",
    accentBand: "#066e43",
    isDarkText: false,
  },
  high_emerald: {
    tier: "high",
    fill: "#0ca868",
    stroke: "#111111",
    title: "#ffffff",
    subtitle: "#effef7",
    meta: "#c7fae3",
    watermark: "rgba(255,255,255,0.10)",
    backHex: 0x087d4d,
    baseFill: "#d6f7e8",
    accentBand: "#066e43",
    isDarkText: false,
  },
  high_amber: {
    tier: "high",
    fill: "#ffc81e",
    stroke: "#111111",
    title: "#111111",
    subtitle: "#241e06",
    meta: "#57480b",
    watermark: "rgba(17,17,17,0.085)",
    backHex: 0xe5b10e,
    baseFill: "#fff5cc",
    accentBand: "#111111",
    isDarkText: true,
  },
  vermilion: {
    tier: "high",
    fill: "#ed3419",
    stroke: "#111111",
    title: "#ffffff",
    subtitle: "#fff0ed",
    meta: "#ffd4cc",
    watermark: "rgba(255,255,255,0.10)",
    backHex: 0xb5240e,
    baseFill: "#ffe3de",
    accentBand: "#991b08",
    isDarkText: false,
  },
  high_vermilion: {
    tier: "high",
    fill: "#ed3419",
    stroke: "#111111",
    title: "#ffffff",
    subtitle: "#fff0ed",
    meta: "#ffd4cc",
    watermark: "rgba(255,255,255,0.10)",
    backHex: 0xb5240e,
    baseFill: "#ffe3de",
    accentBand: "#991b08",
    isDarkText: false,
  },
  high_cobalt: {
    tier: "high",
    fill: "#1d59c4",
    stroke: "#111111",
    title: "#ffffff",
    subtitle: "#ebf2ff",
    meta: "#bfd5ff",
    watermark: "rgba(255,255,255,0.095)",
    backHex: 0x144091,
    baseFill: "#dde9ff",
    accentBand: "#10357a",
    isDarkText: false,
  },
  dark: {
    tier: "high",
    fill: "#111317",
    stroke: "#0a0b0d",
    title: "#ffffff",
    subtitle: "#eceff4",
    meta: "#ff8c38",
    watermark: "rgba(255,255,255,0.08)",
    backHex: 0x1d2026,
    baseFill: "#fff2e8",
    accentBand: "#ff6a00",
    isDarkText: false,
  },
  high_dark_orange: {
    tier: "high",
    fill: "#111317",
    stroke: "#0a0b0d",
    title: "#ffffff",
    subtitle: "#ffe6d1",
    meta: "#ff8c38",
    watermark: "rgba(255,106,0,0.12)",
    backHex: 0x1d2026,
    baseFill: "#fff0e3",
    accentBand: "#ff6a00",
    isDarkText: false,
  },
};

const HSB_IMPORTANCE_MATRIX = {
  low: { green: "low_sage", blue: "low_slate", amber: "low_sand", red: "low_sand", dark: "low_slate", neutral: "light" },
  medium: { green: "mint", blue: "cobalt", amber: "amber", red: "coral", dark: "cobalt", neutral: "light" },
  high: { green: "high_emerald", blue: "high_cobalt", amber: "high_amber", red: "high_vermilion", orange: "high_dark_orange", dark: "high_dark_orange", neutral: "high_emerald" },
};

export function resolveStandeePalette(cfg) {
  if (cfg.importance && HSB_IMPORTANCE_MATRIX[cfg.importance]) {
    const row = HSB_IMPORTANCE_MATRIX[cfg.importance];
    const mapped = row[cfg.hue || "neutral"] || row.neutral;
    if (!cfg.theme) return STANDEE_THEMES[mapped] || STANDEE_THEMES.light;
  }
  return STANDEE_THEMES[cfg.theme] || STANDEE_THEMES.light;
}

export function createStandeeMesh(cfg) {
  const pal = resolveStandeePalette(cfg);
  const tier = cfg.importance || pal.tier || "medium";
  const isDark = !pal.isDarkText;
  const w = cfg.width || (tier === "high" ? 4.15 : tier === "low" ? 3.1 : 3.6);
  const h = cfg.height || (tier === "high" ? 2.42 : tier === "low" ? 1.82 : 2.15);
  const cw = 1024;
  const ch = Math.round((1024 * h) / w);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");

  const pad = 16;
  const rw = cw - pad * 2;
  const rh = ch - pad * 2;

  ctx.save();
  roundedRectPath(ctx, pad, pad, rw, rh, 34);
  ctx.fillStyle = cfg.fillColor || pal.fill;
  ctx.fill();
  ctx.clip();

  const bandColor = cfg.accentBand !== undefined ? cfg.accentBand : pal.accentBand;
  if (tier === "high") {
    // High-importance focal hero: multi-layer header band + inner precision frame + corner crosshairs
    ctx.fillStyle = bandColor || (isDark ? "rgba(0,0,0,0.32)" : "#181818");
    ctx.fillRect(pad, pad, rw, 84);
  } else if (tier === "medium" && bandColor) {
    ctx.fillStyle = bandColor;
    ctx.fillRect(pad, pad, rw, 22);
  }
  ctx.restore();

  roundedRectPath(ctx, pad, pad, rw, rh, 34);
  ctx.lineWidth = tier === "high" ? 12 : tier === "low" ? 7.5 : 10;
  ctx.strokeStyle = pal.stroke;
  ctx.stroke();

  if (tier === "high") {
    // Nested inner hairline frame + 4 corner registration L-ticks for high visual precision
    const inPad = 34;
    roundedRectPath(ctx, inPad, 108, cw - inPad * 2, ch - 108 - inPad, 18);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.24)" : "rgba(17,17,17,0.18)";
    ctx.stroke();

    const tickLen = 22;
    const corners = [
      [inPad + 12, 122, 1, 1],
      [cw - inPad - 12, 122, -1, 1],
      [inPad + 12, ch - inPad - 12, 1, -1],
      [cw - inPad - 12, ch - inPad - 12, -1, -1],
    ];
    ctx.lineWidth = 4;
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.58)" : "rgba(17,17,17,0.48)";
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + sy * tickLen);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + sx * tickLen, cy);
      ctx.stroke();
    }
  }

  // Subtle watermark only on medium/high nodes (low-importance stays Bauhaus minimal!)
  if (cfg.watermark && tier !== "low") {
    ctx.save();
    ctx.font = '900 116px "TimelineDisplay", "TimelineSans", sans-serif';
    ctx.fillStyle = pal.watermark;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(cfg.watermark, cw / 2, ch * 0.57);
    ctx.restore();
  }

  if (tier === "low") {
    // === 简要概括次要物体：极简三大构成（点 · 线 · 面，低饱和不抢戏） ===
    ctx.fillStyle = pal.accentBand || pal.title;
    ctx.beginPath();
    ctx.arc(74, 86, 13, 0, Math.PI * 2);
    ctx.fill();

    if (cfg.meta) {
      ctx.font = '700 26px "TimelineMono", "TimelineSans", monospace';
      ctx.fillStyle = pal.meta;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(cfg.meta, 102, 86);
    }

    ctx.beginPath();
    ctx.moveTo(60, 128);
    ctx.lineTo(cw - 60, 128);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(40,48,56,0.18)";
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = pal.title;
    ctx.font = '900 68px "TimelineDisplay", "TimelineSans", sans-serif';
    ctx.fillText(cfg.title || "", 60, 166);

    if (cfg.subtitle) {
      ctx.font = '700 42px "TimelineSans", sans-serif';
      ctx.fillStyle = pal.subtitle;
      ctx.fillText(cfg.subtitle, 60, 258);
    }
  } else {
    // === Medium & High Tier ===
    if (cfg.meta) {
      ctx.font = tier === "high" ? '700 24px "TimelineMono", "TimelineSans", monospace' : '700 30px "TimelineMono", "TimelineSans", monospace';
      ctx.fillStyle = tier === "high" ? "#ffffff" : pal.meta;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(cfg.meta, 58, tier === "high" ? 58 : 74);
    }

    if (cfg.badge && cfg.badge.text) {
      const bStyle = cfg.badge.style || "outline";
      ctx.font = '700 27px "TimelineMono", "TimelineSans", monospace';
      const textW = ctx.measureText(cfg.badge.text).width;
      const bw = textW + 44;
      const bh = 48;
      const bx = cw - 52 - bw;
      const by = tier === "high" ? 34 : 50;
      roundedRectPath(ctx, bx, by, bw, bh, 16);
      if (bStyle === "red") {
        ctx.fillStyle = "#ed3419";
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#181818";
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
      } else if (bStyle === "green") {
        ctx.fillStyle = "#0ca868";
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#181818";
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
      } else if (bStyle === "gold") {
        ctx.fillStyle = "#ffc81e";
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#181818";
        ctx.stroke();
        ctx.fillStyle = "#111111";
      } else if (bStyle === "orange") {
        ctx.fillStyle = "#ff6a00";
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#111111";
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
      } else if (bStyle === "white") {
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = "#181818";
        ctx.stroke();
        ctx.fillStyle = "#181818";
      } else if (bStyle === "ink") {
        ctx.fillStyle = "#181818";
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#181818";
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
      } else {
        ctx.fillStyle = isDark ? "rgba(255,255,255,0.16)" : "#ffffff";
        ctx.fill();
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = isDark ? "#ffffff" : "#181818";
        ctx.stroke();
        ctx.fillStyle = isDark ? "#ffffff" : "#181818";
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(cfg.badge.text, bx + bw / 2, by + bh / 2 + 1);
    }

    // Main bold title + extreme Big-vs-Small typography contrast on High-importance hero nodes!
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = pal.title;
    const baseTitlePx = tier === "high" ? 94 : 80;
    const titleSize = (cfg.title || "").length > 12 ? Math.round(baseTitlePx * 0.82) : baseTitlePx;
    ctx.font = `900 ${titleSize}px "TimelineDisplay", "TimelineSans", sans-serif`;
    const titleY = tier === "high" ? 150 : 154;
    ctx.fillText(cfg.title || "", 68, titleY);

    if (cfg.subtitle) {
      ctx.font = tier === "high" ? '800 48px "TimelineSans", sans-serif' : '800 52px "TimelineSans", sans-serif';
      ctx.fillStyle = pal.subtitle;
      ctx.fillText(cfg.subtitle, 68, titleY + titleSize + 22);
    }

    if (tier === "high") {
      // Bottom micro-spec bar (22px fine print contrasting against 94px giant title + 5-bar precision meter)
      const footY = ch - 94;
      ctx.beginPath();
      ctx.moveTo(68, footY - 14);
      ctx.lineTo(cw - 68, footY - 14);
      ctx.lineWidth = 2;
      ctx.strokeStyle = isDark ? "rgba(255,255,255,0.22)" : "rgba(17,17,17,0.18)";
      ctx.stroke();

      ctx.font = '700 22px "TimelineMono", "TimelineSans", monospace';
      ctx.fillStyle = isDark ? "rgba(255,255,255,0.82)" : "rgba(17,17,17,0.72)";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(cfg.specNote || "FOCUS // 核心高权重节点", 68, footY + 14);

      // 5 crisp geometric signal blocks on bottom right
      for (let b = 0; b < 5; b++) {
        const bx = cw - 68 - (5 - b) * 26;
        ctx.fillStyle = isDark ? "#ffc81e" : "#111111";
        ctx.fillRect(bx, footY + 4, 18, 20);
      }
    } else if (cfg.footerTag) {
      ctx.font = '700 26px "TimelineMono", "TimelineSans", sans-serif';
      const fw = ctx.measureText(cfg.footerTag).width + 36;
      const fh = 46;
      const fx = 64;
      const fy = ch - 96;
      roundedRectPath(ctx, fx, fy, fw, fh, 12);
      ctx.fillStyle = isDark ? "#f3d55b" : "#ffffff";
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = "#181818";
      ctx.stroke();
      ctx.fillStyle = "#181818";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(cfg.footerTag, fx + 18, fy + fh / 2 + 1);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const pivot = new THREE.Group();
  const faceMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.FrontSide });
  const backMat = new THREE.MeshBasicMaterial({ color: pal.backHex });
  const sideMat = new THREE.MeshBasicMaterial({ color: 0x181818 });
  const depth = tier === "high" ? 0.092 : tier === "low" ? 0.044 : 0.058;
  const cardGeo = new THREE.BoxGeometry(w, h, depth);
  const cardMesh = new THREE.Mesh(cardGeo, [sideMat, sideMat, sideMat, sideMat, faceMat, backMat]);
  cardMesh.position.set(0, h / 2, 0);
  pivot.add(cardMesh);

  return { pivot, cardMesh, width: w, height: h, tier, baseFill: cfg.baseFill || pal.baseFill, accentHex: pal.accentBand || pal.fill };
}

export function createPlinth(w = 4.6, h = 0.42, d = 2.8) {
  const group = new THREE.Group();
  const topMat = new THREE.MeshLambertMaterial({ color: 0xfbfbfa });
  const sideMat = new THREE.MeshLambertMaterial({ color: 0xdcdcd7 });
  const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
  box.position.y = h / 2;
  addInkEdges(box, 20, INK_HEX);
  group.add(box);
  return group;
}

export function createSteppedPlinth(w = 4.8, h = 0.56, d = 3.0, accentColor = "#0ca868") {
  const group = new THREE.Group();
  const topMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const sideMat = new THREE.MeshLambertMaterial({ color: 0xd6d7d1 });
  const accentMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(accentColor) });

  const h1 = h * 0.48;
  const h2 = h * 0.52;
  const lower = new THREE.Mesh(new THREE.BoxGeometry(w + 0.46, h1, d + 0.42), [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
  lower.position.y = h1 / 2;
  addInkEdges(lower, 20, INK_HEX);
  group.add(lower);

  const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 0.05, d + 0.14), accentMat);
  trim.position.y = h1 + 0.025;
  group.add(trim);

  const upper = new THREE.Mesh(new THREE.BoxGeometry(w, h2, d), [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
  upper.position.y = h1 + 0.05 + h2 / 2;
  addInkEdges(upper, 20, INK_HEX);
  group.add(upper);

  return { group, totalHeight: h1 + 0.05 + h2 };
}

export function createPCTowerModel() {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0x2a2d33 });
  const frameMat = new THREE.MeshLambertMaterial({ color: 0xe6e6e2 });
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x181a1f });
  const fanMat = new THREE.MeshLambertMaterial({ color: 0x3f444d });

  // Outer silver-white trim frame + dark inner chassis
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.18, 2.28, 2.05), bodyMat);
  chassis.position.y = 1.14;
  addInkEdges(chassis, 20, INK_HEX);
  group.add(chassis);

  const frontBezel = new THREE.Mesh(new THREE.BoxGeometry(1.22, 2.30, 0.14), frameMat);
  frontBezel.position.set(0, 1.15, 0.98);
  addInkEdges(frontBezel, 20, INK_HEX);
  group.add(frontBezel);

  const frontMesh = new THREE.Mesh(new THREE.BoxGeometry(0.98, 2.04, 0.06), darkMat);
  frontMesh.position.set(0, 1.15, 1.04);
  addInkEdges(frontMesh, 20, INK_HEX);
  group.add(frontMesh);

  // 3 front cooling fans
  for (let i = 0; i < 3; i++) {
    const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.06, 20), fanMat);
    fan.rotation.x = Math.PI / 2;
    fan.position.set(0, 0.56 + i * 0.62, 1.06);
    addInkEdges(fan, 24, INK_HEX);
    group.add(fan);
  }

  // Top mesh grill
  const topGrill = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.04, 1.55), darkMat);
  topGrill.position.set(0, 2.29, -0.05);
  addInkEdges(topGrill, 20, INK_HEX);
  group.add(topGrill);

  return group;
}

export function createServerFarmModel(cols = 5, rows = 3) {
  const group = new THREE.Group();
  const rackMat = new THREE.MeshLambertMaterial({ color: 0x1f2228 });
  const ledRed = new THREE.MeshBasicMaterial({ color: 0xd9462f });
  const ledGreen = new THREE.MeshBasicMaterial({ color: 0x2e9e7e });

  const spacingX = 1.05;
  const spacingZ = 1.02;
  const racks = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const rack = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.92, 0.72), rackMat);
      box.position.y = 0.96;
      addInkEdges(box, 20, 0x0b0c0e);
      rack.add(box);

      for (let s = 0; s < 5; s++) {
        const slit = new THREE.Mesh(
          new THREE.BoxGeometry(0.58, 0.08, 0.04),
          s === 0 ? ledRed : s === 2 ? ledGreen : new THREE.MeshBasicMaterial({ color: 0x353942 })
        );
        slit.position.set(0, 0.36 + s * 0.32, 0.36);
        rack.add(slit);
      }

      rack.position.set(
        (c - (cols - 1) / 2) * spacingX,
        0,
        (r - (rows - 1) / 2) * spacingZ
      );
      group.add(rack);
      racks.push({ rack, idx: r * cols + c });
    }
  }
  group.userData.racks = racks;
  return group;
}

export function createGPUStackModel(count = 4) {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0x262930 });
  const fanMat = new THREE.MeshLambertMaterial({ color: 0x454a54 });

  for (let i = 0; i < count; i++) {
    const gpu = new THREE.Group();
    const card = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.34, 0.76), bodyMat);
    card.position.y = 0.17;
    addInkEdges(card, 20, INK_HEX);
    gpu.add(card);

    for (const fx of [-0.42, 0.42]) {
      const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 18), fanMat);
      fan.position.set(fx, 0.35, 0);
      addInkEdges(fan, 24, INK_HEX);
      gpu.add(fan);
    }

    gpu.position.set((i % 2) * 0.9 - 0.45, Math.floor(i / 2) * 0.42, (i % 2) * 0.7 - 0.35);
    group.add(gpu);
  }
  return group;
}

export function createBlackBoxLockModel() {
  const group = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0x1a1c20 });

  // Top face canvas with crisp white padlock icon
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#1a1c20";
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 22;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Shackle
  ctx.beginPath();
  ctx.arc(256, 200, 62, Math.PI, 0, false);
  ctx.lineTo(318, 250);
  ctx.moveTo(194, 200);
  ctx.lineTo(194, 250);
  ctx.stroke();
  // Lock body
  roundedRectPath(ctx, 148, 244, 216, 166, 24);
  ctx.stroke();
  // Keyhole
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(256, 314, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(248, 322, 16, 40);

  const topTex = new THREE.CanvasTexture(c);
  topTex.colorSpace = THREE.SRGBColorSpace;
  const topMat = new THREE.MeshBasicMaterial({ map: topTex });

  const cube = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.9, 1.9), [mat, mat, topMat, mat, mat, mat]);
  cube.position.y = 0.95;
  addInkEdges(cube, 20, 0x050505);
  group.add(cube);
  return group;
}

export function createCylinderModel(fillRatio = 0.65) {
  const group = new THREE.Group();
  const glassMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
  });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 2.6, 28, 1, true), glassMat);
  body.position.y = 1.3;
  group.add(body);

  // Top & bottom crisp black rings
  for (const ry of [0.02, 2.6]) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.68, 0.025, 8, 36),
      new THREE.MeshBasicMaterial({ color: INK_HEX })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = ry;
    group.add(ring);
  }

  // Measurement tick marks
  for (let i = 1; i <= 9; i++) {
    const isMajor = i % 3 === 0;
    const tick = new THREE.Mesh(
      new THREE.BoxGeometry(isMajor ? 0.34 : 0.18, 0.028, 0.02),
      new THREE.MeshBasicMaterial({ color: INK_HEX })
    );
    tick.position.set(-0.22, i * 0.25, 0.69);
    group.add(tick);
  }

  // Inner fill bar
  const fillH = Math.max(0.1, 2.35 * clamp(fillRatio, 0.05, 1));
  const liquid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.61, 0.61, fillH, 24),
    new THREE.MeshLambertMaterial({ color: 0x2e9e7e, transparent: true, opacity: 0.72 })
  );
  liquid.position.y = fillH / 2 + 0.03;
  group.add(liquid);
  return group;
}

export function createUnitBlocksModel(count = 6) {
  const group = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0x1e2026 });
  for (let i = 0; i < count; i++) {
    const bx = (i - (count - 1) / 2) * 0.78;
    const block = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.58, 0.58), mat);
    block.position.set(bx, 0.29, 0);
    addInkEdges(block, 20, 0xffffff);
    group.add(block);
  }
  return group;
}

export function createWireframeMountainModel(height = 3.2, radius = 1.65, label = "") {
  const group = new THREE.Group();
  const geo = new THREE.ConeGeometry(radius, height, 6, 3);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xf7f7f4 }));
  mesh.position.y = height / 2;
  const wire = new THREE.LineSegments(
    new THREE.WireframeGeometry(geo),
    new THREE.LineBasicMaterial({ color: INK_HEX })
  );
  mesh.add(wire);
  group.add(mesh);
  group.userData.mountainMesh = mesh;

  if (label) {
    const lbl = createGroundTextPlane(label, { width: 2.8, height: 0.7, fontSize: 64, color: "#181818" });
    lbl.position.set(0, 0.02, radius + 0.55);
    group.add(lbl);
  }
  return group;
}

export function createRocketModel() {
  const group = new THREE.Group();
  const whiteMat = new THREE.MeshLambertMaterial({ color: 0xf5f5f2 });
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x22252b });
  const redMat = new THREE.MeshLambertMaterial({ color: 0xd9462f });

  const pad = createPlinth(2.2, 0.28, 2.2);
  group.add(pad);

  const stage1 = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.30, 1.5, 16), whiteMat);
  stage1.position.set(0.22, 1.03, 0);
  addInkEdges(stage1, 24, INK_HEX);
  group.add(stage1);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.265, 0.265, 0.32, 16), darkMat);
  band.position.set(0.22, 1.48, 0);
  group.add(band);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.72, 16), whiteMat);
  nose.position.set(0.22, 2.14, 0);
  addInkEdges(nose, 24, INK_HEX);
  group.add(nose);

  // Red launch gantry tower
  const tower = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.2, 0.45), redMat);
  tower.position.set(-0.48, 1.38, 0);
  const wire = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.BoxGeometry(0.46, 2.2, 0.46, 1, 5, 1)),
    new THREE.LineBasicMaterial({ color: INK_HEX })
  );
  tower.add(wire);
  group.add(tower);
  return group;
}

export function createFlameSprite() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 320;
  const ctx = c.getContext("2d");

  // Outer cel-shaded vermilion flame
  ctx.beginPath();
  ctx.moveTo(128, 22);
  ctx.bezierCurveTo(175, 95, 228, 138, 214, 214);
  ctx.bezierCurveTo(202, 276, 166, 298, 128, 298);
  ctx.bezierCurveTo(90, 298, 54, 276, 42, 214);
  ctx.bezierCurveTo(28, 138, 82, 95, 128, 22);
  ctx.closePath();
  ctx.fillStyle = "#e0482b";
  ctx.fill();
  ctx.lineWidth = 14;
  ctx.strokeStyle = "#181818";
  ctx.stroke();

  // Inner bright yellow core
  ctx.beginPath();
  ctx.moveTo(128, 118);
  ctx.bezierCurveTo(156, 165, 178, 196, 170, 238);
  ctx.bezierCurveTo(164, 272, 148, 286, 128, 286);
  ctx.bezierCurveTo(108, 286, 92, 272, 86, 238);
  ctx.bezierCurveTo(78, 196, 100, 165, 128, 118);
  ctx.closePath();
  ctx.fillStyle = "#f4cb42";
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(1.25, 1.56, 1);
  return sp;
}

export function createExplosionRig(seed = 101) {
  const rand = mulberry32(seed);
  const group = new THREE.Group();
  const spheres = [];
  const shards = [];

  // 18 cel-shaded spheres with crisp black outline halo
  for (let i = 0; i < 18; i++) {
    const isYellow = i % 3 === 0;
    const radius = 0.34 + rand() * 0.56;
    const holder = new THREE.Group();
    const coreMat = new THREE.MeshBasicMaterial({ color: isYellow ? 0xf2c23c : 0xd9462f });
    const core = new THREE.Mesh(new THREE.SphereGeometry(radius, 18, 14), coreMat);
    const outline = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.09, 18, 14),
      new THREE.MeshBasicMaterial({ color: INK_HEX, side: THREE.BackSide })
    );
    holder.add(core);
    holder.add(outline);
    group.add(holder);

    const angle = rand() * Math.PI * 2;
    const dist = 0.5 + rand() * 2.5;
    spheres.push({
      holder,
      coreMat,
      isYellow,
      vx: Math.cos(angle) * dist,
      vy: 1.4 + rand() * 2.6,
      vz: Math.sin(angle) * dist,
      delay: rand() * 0.08,
    });
  }

  // 18 dark tumbling 3D hardware shards
  const shardMat = new THREE.MeshLambertMaterial({ color: 0x22252b, side: THREE.DoubleSide });
  for (let i = 0; i < 18; i++) {
    const sw = 0.25 + rand() * 0.72;
    const sh = 0.22 + rand() * 0.65;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, 0.06), shardMat);
    addInkEdges(mesh, 20, 0x0b0b0b);
    group.add(mesh);

    const angle = (i / 18) * Math.PI * 2 + (rand() - 0.5) * 0.4;
    const speed = 2.8 + rand() * 4.4;
    shards.push({
      mesh,
      vx: Math.cos(angle) * speed,
      vy: 2.2 + rand() * 3.8,
      vz: Math.sin(angle) * speed,
      rx: (rand() - 0.5) * 9,
      ry: (rand() - 0.5) * 9,
      rz: (rand() - 0.5) * 9,
    });
  }

  // Dual expanding ground shockwave rings (red inner + grey outer)
  const ringRed = new THREE.Mesh(
    new THREE.RingGeometry(0.92, 1.0, 48),
    new THREE.MeshBasicMaterial({ color: 0xe05d4b, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
  );
  ringRed.rotation.x = -Math.PI / 2;
  ringRed.position.y = 0.04;
  group.add(ringRed);

  const ringGrey = new THREE.Mesh(
    new THREE.RingGeometry(0.96, 1.0, 48),
    new THREE.MeshBasicMaterial({ color: 0x6f7276, transparent: true, opacity: 0.65, side: THREE.DoubleSide })
  );
  ringGrey.rotation.x = -Math.PI / 2;
  ringGrey.position.y = 0.035;
  group.add(ringGrey);

  const cRed = new THREE.Color(0xd9462f);
  const cYel = new THREE.Color(0xf2c23c);
  const cSmokeDark = new THREE.Color(0x6d3c2e);
  const cSmokeWarm = new THREE.Color(0x8c7b3b);

  function update(p) {
    if (p <= 0 || p >= 1) {
      group.visible = false;
      return;
    }
    group.visible = true;

    const ringScale = 0.8 + easeOutCubic(clamp(p / 0.72)) * 5.2;
    ringRed.scale.setScalar(ringScale * 0.85);
    ringRed.material.opacity = clamp(1 - p / 0.75) * 0.85;
    ringGrey.scale.setScalar(ringScale * 1.15);
    ringGrey.material.opacity = clamp(1 - p / 0.82) * 0.65;

    for (const s of spheres) {
      const lp = clamp((p - s.delay) / (1 - s.delay));
      if (lp <= 0) {
        s.holder.visible = false;
        continue;
      }
      s.holder.visible = true;
      const move = easeOutCubic(clamp(lp / 0.65));
      s.holder.position.set(s.vx * move, 0.7 + s.vy * move + lp * 0.8, s.vz * move);
      const pop = lp < 0.2 ? easeOutBack(lp / 0.2, 1.1) : lp > 0.72 ? clamp(1 - (lp - 0.72) / 0.28) : 1;
      s.holder.scale.setScalar(Math.max(0.001, pop));
      const smokeMix = clamp((lp - 0.35) / 0.45);
      s.coreMat.color.copy(s.isYellow ? cYel : cRed).lerp(s.isYellow ? cSmokeWarm : cSmokeDark, smokeMix);
    }

    for (const sh of shards) {
      sh.mesh.position.set(
        sh.vx * p,
        Math.max(0.06, 0.9 + sh.vy * p - 4.4 * p * p),
        sh.vz * p
      );
      sh.mesh.rotation.set(sh.rx * p, sh.ry * p, sh.rz * p);
      const fade = p > 0.72 ? clamp(1 - (p - 0.72) / 0.28) : 1;
      sh.mesh.scale.setScalar(Math.max(0.001, fade));
    }
  }

  group.visible = false;
  return { group, update };
}

export function createDataMatrixRig(cfg) {
  const cols = cfg.cols || 16;
  const rows = cfg.rows || 5;
  const tileSize = cfg.tileSize || 0.42;
  const gap = 0.08;
  const rand = mulberry32(cfg.seed || 77);
  const group = new THREE.Group();

  // Outer tray frame
  const totalW = cols * (tileSize + gap) + 0.28;
  const totalD = rows * (tileSize + gap) + 0.28;
  const tray = createRoundedOutlinePlane(totalW, totalD, 0.18, "#8c8e92", "#f8f8f5", 5);
  tray.position.y = 0.012;
  group.add(tray);

  // Create 4 crisp minimal icon textures for tiles
  const iconTextures = [0, 1, 2, 3].map((kind) => {
    const c = document.createElement("canvas");
    c.width = 96;
    c.height = 96;
    const ctx = c.getContext("2d");
    roundedRectPath(ctx, 8, 8, 80, 80, 14);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#5a5d63";
    ctx.stroke();
    ctx.strokeStyle = "#35383e";
    ctx.lineWidth = 4.5;
    if (kind === 0) {
      ctx.beginPath();
      ctx.arc(48, 48, 17, 0, Math.PI * 2);
      ctx.stroke();
    } else if (kind === 1) {
      ctx.beginPath();
      ctx.moveTo(48, 28);
      ctx.lineTo(68, 64);
      ctx.lineTo(28, 64);
      ctx.closePath();
      ctx.stroke();
    } else if (kind === 2) {
      ctx.strokeRect(31, 31, 34, 34);
    } else {
      ctx.beginPath();
      ctx.moveTo(32, 32);
      ctx.lineTo(64, 64);
      ctx.moveTo(64, 32);
      ctx.lineTo(32, 64);
      ctx.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });

  const tileGeo = new THREE.PlaneGeometry(tileSize, tileSize);
  const tiles = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const mat = new THREE.MeshBasicMaterial({
        map: iconTextures[(r * cols + c) % 4],
        transparent: true,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(tileGeo, mat);
      const bx = (c - (cols - 1) / 2) * (tileSize + gap);
      const bz = (r - (rows - 1) / 2) * (tileSize + gap);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(bx, 0.02, bz);
      group.add(mesh);

      tiles.push({
        mesh,
        bx,
        bz,
        trigger: rand() * 0.65,
        arcH: 1.1 + rand() * 1.4,
        spin: (rand() - 0.5) * 6,
      });
    }
  }

  function update(absorbProgress, targetLocalPos) {
    const tx = targetLocalPos ? targetLocalPos.x : 0;
    const ty = targetLocalPos ? targetLocalPos.y : 1.1;
    const tz = targetLocalPos ? targetLocalPos.z : 2.8;
    for (const tile of tiles) {
      const lp = clamp((absorbProgress - tile.trigger) / 0.35);
      if (lp <= 0) {
        tile.mesh.visible = true;
        tile.mesh.position.set(tile.bx, 0.02, tile.bz);
        tile.mesh.rotation.set(-Math.PI / 2, 0, 0);
        tile.mesh.scale.setScalar(1);
      } else if (lp >= 1) {
        tile.mesh.visible = false;
      } else {
        tile.mesh.visible = true;
        const e = easeInOutCubic(lp);
        const px = tile.bx + (tx - tile.bx) * e;
        const pz = tile.bz + (tz - tile.bz) * e;
        const py = 0.02 + (ty - 0.02) * e + Math.sin(lp * Math.PI) * tile.arcH;
        tile.mesh.position.set(px, py, pz);
        tile.mesh.rotation.set(-Math.PI / 2 * (1 - e), tile.spin * lp, tile.spin * 0.5 * lp);
        tile.mesh.scale.setScalar(1 - lp * 0.72);
      }
    }
  }

  return { group, update };
}

export function createGroundTextPlane(text, opts = {}) {
  const width = opts.width || 4.8;
  const height = opts.height || 1.3;
  const cw = 1024;
  const ch = Math.round((1024 * height) / width);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");

  function draw(currentText) {
    ctx.clearRect(0, 0, cw, ch);
    if (opts.topLabel) {
      ctx.font = '700 34px "TimelineSans", sans-serif';
      ctx.fillStyle = "#5c6066";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(opts.topLabel, cw / 2, 12);
    }
    const fSize = opts.fontSize || 110;
    ctx.font = `900 ${fSize}px "TimelineDisplay", "TimelineMono", monospace`;
    ctx.fillStyle = opts.color || "#161616";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(currentText, cw / 2, opts.topLabel ? ch * 0.50 : opts.unitPill ? ch * 0.36 : ch * 0.5);

    if (opts.unitPill) {
      ctx.font = '700 32px "TimelineMono", "TimelineSans", sans-serif';
      const pw = ctx.measureText(opts.unitPill).width + 44;
      const ph = 52;
      const px = (cw - pw) / 2;
      const py = ch - 68;
      roundedRectPath(ctx, px, py, pw, ph, 12);
      ctx.fillStyle = opts.unitColor || "#d9462f";
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#181818";
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(opts.unitPill, cw / 2, py + ph / 2 + 1);
    }
  }

  draw(text);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.userData.setText = (next) => {
    if (mesh.userData._last === next) return;
    mesh.userData._last = next;
    draw(next);
    tex.needsUpdate = true;
  };
  return mesh;
}

export function createMiniBranchQueue(cfg) {
  const group = new THREE.Group();
  const rows = cfg.rows || [];
  rows.forEach((row, rIdx) => {
    const z = -rIdx * 1.15;
    const items = row.items || [];
    const totalW = items.length * 1.15;

    // Row label on left
    if (row.label) {
      const lbl = createGroundTextPlane(row.label, {
        width: 1.6,
        height: 0.55,
        fontSize: 54,
        color: row.color || "#2e9e7e",
      });
      lbl.position.set(-totalW / 2 - 1.0, 0.02, z);
      group.add(lbl);
    }

    // Horizontal rail line
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-totalW / 2 - 0.1, 0.015, z),
      new THREE.Vector3(totalW / 2 + 0.2, 0.015, z),
    ]);
    group.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: INK_HEX })));

    items.forEach((txt, iIdx) => {
      const chip = createStandeeMesh({
        width: 0.92,
        height: 0.54,
        title: txt,
        theme: "light",
      });
      chip.pivot.position.set(-totalW / 2 + 0.55 + iIdx * 1.12, 0.02, z);
      group.add(chip.pivot);
    });
  });
  return group;
}

export function createOrgGroup(cfg) {
  const group = new THREE.Group();
  const w = cfg.width || 6.4;
  const d = cfg.depth || 3.4;
  const frame = createRoundedOutlinePlane(w, d, 0.28, "#181818", "#fbfbfa", 7);
  frame.position.y = 0.014;
  group.add(frame);

  // Main org standee on left side of the enclosure
  const standee = createStandeeMesh({
    width: 2.6,
    height: 1.55,
    theme: cfg.theme || "light",
    meta: cfg.meta || "",
    title: cfg.title || "",
    subtitle: cfg.subtitle || "",
    badge: cfg.badge,
  });
  standee.pivot.position.set(-w / 2 + 1.65, 0.02, 0.2);
  group.add(standee.pivot);
  group.userData.standeePivot = standee.pivot;

  // Partner / member flat pill plaques on right side
  const members = cfg.members || [];
  members.forEach((m, i) => {
    const plaque = createGroundTextPlane(m, {
      width: 2.3,
      height: 0.62,
      fontSize: 54,
      color: "#181818",
    });
    const bg = createRoundedOutlinePlane(2.45, 0.76, 0.16, "#181818", "#ffffff", 5);
    const px = 0.95;
    const pz = (i - (members.length - 1) / 2) * 0.96;
    bg.position.set(px, 0.017, pz);
    plaque.position.set(px, 0.021, pz);
    group.add(bg);
    group.add(plaque);
  });
  return group;
}

export function createHighlightZone(cfg) {
  const group = new THREE.Group();
  const w = cfg.width || 4.8;
  const d = cfg.depth || 3.2;
  const color = cfg.color || "#2e9e7e";
  const ring = createRoundedOutlinePlane(w, d, 0.28, color, null, 11);
  ring.position.y = 0.022;
  group.add(ring);

  if (cfg.tag) {
    const tagBg = createRoundedOutlinePlane(2.4, 0.62, 0.14, "#181818", "#f3d55b", 6);
    tagBg.position.set(-w / 2 + 1.35, 0.026, -d / 2 - 0.12);
    const tagTxt = createGroundTextPlane(cfg.tag, {
      width: 2.2,
      height: 0.56,
      fontSize: 52,
      color: "#181818",
    });
    tagTxt.position.set(-w / 2 + 1.35, 0.030, -d / 2 - 0.12);
    group.add(tagBg);
    group.add(tagTxt);
  }
  return group;
}

export function createGalleryWall(cfg) {
  const group = new THREE.Group();
  const cols = cfg.cols || 4;
  const rows = cfg.rows || 2;
  const cardW = cfg.cardW || 1.25;
  const cardH = cfg.cardH || 0.9;
  const gap = 0.16;
  const palette = ["#d8e6df", "#f3e3d3", "#dce3ef", "#efe7c8", "#e8d8d8", "#d7e7ea"];
  const labels = cfg.items || [];
  const cards = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const cw = 320;
      const ch = 230;
      const cv = document.createElement("canvas");
      cv.width = cw;
      cv.height = ch;
      const ctx = cv.getContext("2d");
      roundedRectPath(ctx, 8, 8, cw - 16, ch - 16, 18);
      ctx.fillStyle = palette[idx % palette.length];
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.strokeStyle = "#181818";
      ctx.stroke();

      ctx.fillStyle = "#181818";
      ctx.font = '800 32px "TimelineSans", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(labels[idx] || `#${String(idx + 1).padStart(2, "0")}`, cw / 2, ch / 2);

      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(cardW, cardH),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide })
      );
      mesh.rotation.x = -Math.PI / 2;
      const x = (c - (cols - 1) / 2) * (cardW + gap);
      const z = (r - (rows - 1) / 2) * (cardH + gap);
      mesh.position.set(x, 0.02, z);
      group.add(mesh);
      cards.push({ mesh, idx });
    }
  }
  group.userData.cards = cards;
  return group;
}

export function createConnectorLine(fromPos, toPos, opts = {}) {
  const group = new THREE.Group();
  const color = new THREE.Color(opts.color || "#181818");
  const dx = toPos.x - fromPos.x;
  const dz = toPos.z - fromPos.z;
  const dist = Math.hypot(dx, dz);
  const angle = Math.atan2(dz, dx);

  const lineGeo = new THREE.PlaneGeometry(Math.max(0.1, dist), 0.055);
  lineGeo.translate(dist / 2, 0, 0);
  const line = new THREE.Mesh(lineGeo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
  line.rotation.x = -Math.PI / 2;
  line.rotation.z = -angle;
  line.position.set(fromPos.x, 0.024, fromPos.z);
  group.add(line);

  // Arrowhead at destination
  const head = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.34, 3),
    new THREE.MeshBasicMaterial({ color })
  );
  head.rotation.z = -Math.PI / 2;
  head.rotation.y = -angle;
  head.position.set(toPos.x, 0.03, toPos.z);
  group.add(head);

  // Optional animated flow packets along connector (ink-outlined high-contrast capsules)
  const packets = [];
  if (opts.flowDots) {
    const pktCount = opts.packetCount || 4;
    const pCol = new THREE.Color(opts.packetColor || "#2e9e7e");
    for (let i = 0; i < pktCount; i++) {
      const pkt = new THREE.Group();
      const outer = new THREE.Mesh(
        new THREE.CircleGeometry(0.165, 20),
        new THREE.MeshBasicMaterial({ color: INK_HEX, side: THREE.DoubleSide })
      );
      outer.rotation.x = -Math.PI / 2;
      const inner = new THREE.Mesh(
        new THREE.CircleGeometry(0.115, 20),
        new THREE.MeshBasicMaterial({ color: pCol, side: THREE.DoubleSide })
      );
      inner.rotation.x = -Math.PI / 2;
      inner.position.y = 0.002;
      pkt.add(outer);
      pkt.add(inner);
      pkt.position.y = 0.036;
      pkt.visible = false;
      group.add(pkt);
      packets.push(pkt);
    }
  }

  // Optional 3D parabolic energy arc + flying orb + target resonance ripple (立牌与立牌强关联跃迁动画)
  let arcCurve = null;
  let arcMesh = null;
  let arcOutline = null;
  let arcOrb = null;
  let relayRing = null;
  if (opts.energyArc) {
    const startY = Number(opts.arcStartY ?? 1.05);
    const endY = Number(opts.arcEndY ?? 1.05);
    const peakY = Number(opts.arcPeakY ?? Math.max(2.25, 1.35 + dist * 0.16));
    arcCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(fromPos.x, startY, fromPos.z),
      new THREE.Vector3((fromPos.x + toPos.x) / 2, peakY, (fromPos.z + toPos.z) / 2),
      new THREE.Vector3(toPos.x, endY, toPos.z)
    );
    const segs = 48;
    const arcGeo = new THREE.TubeGeometry(arcCurve, segs, 0.042, 8, false);
    const arcColor = new THREE.Color(opts.arcColor || opts.color || "#2e9e7e");
    arcMesh = new THREE.Mesh(arcGeo, new THREE.MeshBasicMaterial({ color: arcColor }));
    const outGeo = new THREE.TubeGeometry(arcCurve, segs, 0.062, 8, false);
    arcOutline = new THREE.Mesh(outGeo, new THREE.MeshBasicMaterial({ color: INK_HEX, side: THREE.BackSide }));
    group.add(arcOutline);
    group.add(arcMesh);
    arcMesh.userData.totalIndices = arcGeo.index ? arcGeo.index.count : segs * 8 * 6;

    // Cel-shaded flying orb along the 3D arc
    arcOrb = new THREE.Group();
    const orbCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.17, 16, 12),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(opts.orbColor || "#f5da67") })
    );
    const orbHalo = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 16, 12),
      new THREE.MeshBasicMaterial({ color: INK_HEX, side: THREE.BackSide })
    );
    arcOrb.add(orbCore);
    arcOrb.add(orbHalo);
    arcOrb.visible = false;
    group.add(arcOrb);
  }

  if (opts.relayImpact !== false && (opts.energyArc || opts.flowDots || opts.relayImpact)) {
    relayRing = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 0.96, 48),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(opts.color || "#2e9e7e"),
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    relayRing.rotation.x = -Math.PI / 2;
    relayRing.position.set(toPos.x, 0.028, toPos.z);
    relayRing.visible = false;
    group.add(relayRing);
  }

  group.userData.line = line;
  group.userData.head = head;
  group.userData.packets = packets;
  group.userData.arcCurve = arcCurve;
  group.userData.arcMesh = arcMesh;
  group.userData.arcOutline = arcOutline;
  group.userData.arcOrb = arcOrb;
  group.userData.relayRing = relayRing;
  group.userData.fromPos = fromPos;
  group.userData.toPos = toPos;
  return group;
}

export function createPersonStandeeMesh(cfg, onTextureUpdate) {
  const isDark = cfg.theme === "dark";
  const w = cfg.width || 3.4;
  const h = cfg.height || 2.35;
  const cw = 1024;
  const ch = Math.round((1024 * h) / w);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  function drawCard(avatarImg) {
    ctx.clearRect(0, 0, cw, ch);
    const pad = 16;
    roundedRectPath(ctx, pad, pad, cw - pad * 2, ch - pad * 2, 34);
    ctx.fillStyle = isDark ? "#161616" : "#ffffff";
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = "#181818";
    ctx.stroke();

    // Left circular avatar badge
    const cx = 190;
    const cy = ch / 2;
    const rad = 116;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fillStyle = isDark ? "#282c34" : "#f2f2ef";
    ctx.fill();
    ctx.clip();

    if (avatarImg && avatarImg.naturalWidth > 0) {
      const iw = avatarImg.naturalWidth;
      const ih = avatarImg.naturalHeight;
      const side = Math.min(iw, ih);
      const sx = (iw - side) / 2;
      const sy = (ih - side) / 2;
      ctx.drawImage(avatarImg, sx, sy, side, side, cx - rad, cy - rad, rad * 2, rad * 2);
    } else {
      ctx.fillStyle = isDark ? "#e5e7eb" : "#22252b";
      ctx.beginPath();
      ctx.arc(cx, cy - 26, 36, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy + 88, 66, Math.PI * 1.15, Math.PI * 1.85, false);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.lineWidth = 8;
    ctx.strokeStyle = isDark ? "#ffffff" : "#181818";
    ctx.stroke();

    // Right side: meta, bold name, role pill, optional tagline
    const tx = 344;
    if (cfg.meta) {
      ctx.font = '700 28px "TimelineMono", "TimelineSans", monospace';
      ctx.fillStyle = isDark ? "#a2a4a8" : "#787a7e";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(cfg.meta, tx, 82);
    }

    ctx.font = '900 76px "TimelineDisplay", "TimelineSans", sans-serif';
    ctx.fillStyle = isDark ? "#ffffff" : "#111111";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(cfg.name || cfg.title || "", tx, 146);

    if (cfg.role) {
      ctx.font = '700 30px "TimelineSans", sans-serif';
      const rw = ctx.measureText(cfg.role).width + 40;
      const rh = 52;
      roundedRectPath(ctx, tx, 260, rw, rh, 12);
      ctx.fillStyle = cfg.roleColor || (isDark ? "#f3d55b" : "#181818");
      ctx.fill();
      ctx.fillStyle = isDark ? "#161616" : "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(cfg.role, tx + 20, 260 + rh / 2 + 1);
    }

    if (cfg.quote) {
      ctx.font = '700 30px "TimelineSans", sans-serif';
      ctx.fillStyle = isDark ? "#cfd2d8" : "#4e5258";
      ctx.textBaseline = "top";
      ctx.fillText(cfg.quote, tx, 344);
    }
    tex.needsUpdate = true;
  }

  drawCard(null);
  if (cfg.avatarSrc) {
    const img = new Image();
    img.onload = () => {
      drawCard(img);
      if (onTextureUpdate) onTextureUpdate();
    };
    img.src = cfg.avatarSrc;
  }

  const pivot = new THREE.Group();
  const faceMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.FrontSide });
  const backMat = new THREE.MeshBasicMaterial({ color: isDark ? 0x222428 : 0xf4f4f0 });
  const sideMat = new THREE.MeshBasicMaterial({ color: INK_HEX });
  const cardMesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.055), [sideMat, sideMat, sideMat, sideMat, faceMat, backMat]);
  cardMesh.position.set(0, h / 2, 0);
  pivot.add(cardMesh);
  return { pivot, cardMesh, width: w, height: h };
}

export function createCutoutStandee(cfg, onTextureUpdate) {
  const group = new THREE.Group();
  const w = cfg.width || 2.85;
  const h = cfg.height || 2.85;
  const plinthH = cfg.plinthH || 0.28;
  const plW = cfg.plinthW || Math.max(2.2, w * 0.88);
  const plD = cfg.plinthD || Math.max(1.75, w * 0.66);

  let actualPlinthH = plinthH;
  if (cfg.steppedPlinth || cfg.importance === "high") {
    const stepped = createSteppedPlinth(plW, Math.max(0.36, plinthH * 1.28), plD, cfg.accentColor || "#0ca868");
    group.add(stepped.group);
    actualPlinthH = stepped.totalHeight;
  } else {
    const pl = createPlinth(plW, plinthH, plD);
    group.add(pl);
  }

  // Grounded contact shadow ellipse on plinth top so 3D silhouette seats tightly onto plinth
  const shadowCv = document.createElement("canvas");
  shadowCv.width = 256;
  shadowCv.height = 256;
  const sctx = shadowCv.getContext("2d");
  sctx.fillStyle = "rgba(24, 24, 24, 0.14)";
  sctx.beginPath();
  sctx.ellipse(128, 134, 96, 62, -0.2, 0, Math.PI * 2);
  sctx.fill();
  const shadowTex = new THREE.CanvasTexture(shadowCv);
  shadowTex.colorSpace = THREE.SRGBColorSpace;
  const shadowPad = new THREE.Mesh(
    new THREE.PlaneGeometry(plW * 0.84, plD * 0.82),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
  );
  shadowPad.rotation.x = -Math.PI / 2;
  shadowPad.position.set(0, actualPlinthH + 0.005, 0.05);
  group.add(shadowPad);

  let mat;

  if (cfg.src) {
    const tex = new THREE.TextureLoader().load(cfg.src, () => {
      if (onTextureUpdate) onTextureUpdate();
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.04,
      side: THREE.DoubleSide,
    });
  } else {
    const cw = 512;
    const ch = 512;
    const cv = document.createElement("canvas");
    cv.width = cw;
    cv.height = ch;
    const ctx = cv.getContext("2d");
    roundedRectPath(ctx, 36, 64, cw - 72, ch - 70, 36);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = "#181818";
    ctx.stroke();

    ctx.strokeStyle = "#181818";
    ctx.lineWidth = 9;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(256, 136);
    ctx.lineTo(366, 196);
    ctx.lineTo(366, 322);
    ctx.lineTo(256, 382);
    ctx.lineTo(146, 322);
    ctx.lineTo(146, 196);
    ctx.closePath();
    ctx.fillStyle = "#f2f2ef";
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(146, 196);
    ctx.lineTo(256, 256);
    ctx.lineTo(366, 196);
    ctx.moveTo(256, 256);
    ctx.lineTo(256, 382);
    ctx.stroke();

    ctx.font = '800 36px "TimelineSans", sans-serif';
    ctx.fillStyle = "#2e9e7e";
    ctx.textAlign = "center";
    ctx.fillText(cfg.slotTag || "定制实体", 256, 456);

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide });
  }

  // Seat near front edge of compact plinth (z = +plD * 0.42) so silhouette overlaps ~85% of plinth top!
  const stand = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  const standZ = Number(cfg.standZ ?? plD * 0.42);
  stand.position.set(0, actualPlinthH + 0.005 + h / 2, standZ);
  group.add(stand);

  if (cfg.groundLabel) {
    const lbl = createGroundTextPlane(cfg.groundLabel, { width: 3.6, height: 0.68, fontSize: 56, color: "#181818" });
    lbl.position.set(0, 0.02, plD / 2 + 0.42);
    group.add(lbl);
  }
  return { group, stand };
}

export function createChapterMarker(cfg) {
  const group = new THREE.Group();
  const plane = createGroundTextPlane(cfg.text || "Vol.2", {
    width: cfg.width || 5.2,
    height: cfg.height || 1.4,
    fontSize: cfg.fontSize || 126,
    color: cfg.color || "#c2c4be",
  });
  plane.position.y = 0.015;
  group.add(plane);
  return group;
}
