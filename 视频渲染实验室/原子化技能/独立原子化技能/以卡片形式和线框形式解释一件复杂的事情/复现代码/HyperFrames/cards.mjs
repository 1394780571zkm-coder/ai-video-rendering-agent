import * as T from "./assets/vendor/three/three.module.min.js";
import { drawMicroDiagram } from "./diagrams.mjs";
import { seededRng } from "./motion.mjs";

export const CARD_DEPTH = 0.044;
export const CARD_W = 4.10;
export const CARD_H = 2.75;
export const CARD_R = 0.12;

const SERIF_STACK = '"Noto Serif SC", "Source Han Serif SC", "STSong", "SimSun", Georgia, serif';
const SANS_STACK = '"Noto Sans SC", "Microsoft YaHei", "Segoe UI", sans-serif';
const MONO_STACK = '"Bahnschrift", "Consolas", "Noto Sans SC", monospace';

/**
 * 4 completely ORIGINAL card architecture archetypes (zero 1:1 copying of source card layout!):
 *   - blueprint_dossier : 45-deg industrial chamfered card, vertical 3-tier drafting layout
 *   - editorial_tall    : 3:4 museum/magazine vertical specimen monolith card
 *   - split_glass_index : dual-layer offset dossier card with protruding top index tab
 *   - minimal_monolith  : sharp architectural horizontal card (reversed left-text / right-diagram)
 */
export const CARD_SPECS = Object.freeze({
  blueprint_dossier: Object.freeze({ w: 4.10, h: 2.75, texW: 1180, texH: 792, shape: "chamfer", chamfer: 0.22 }),
  editorial_tall:    Object.freeze({ w: 2.58, h: 3.48, texW: 860,  texH: 1160, shape: "rect", chamfer: 0.05 }),
  split_glass_index: Object.freeze({ w: 3.85, h: 2.68, texW: 1140, texH: 794, shape: "tabbed", chamfer: 0.10 }),
  minimal_monolith:  Object.freeze({ w: 4.25, h: 2.42, texW: 1220, texH: 696, shape: "rect", chamfer: 0.06 }),
});

export function getCardSpec(style) {
  return CARD_SPECS[style] || CARD_SPECS.blueprint_dossier;
}

function chamferPath(ctx, x, y, w, h, ch) {
  ctx.beginPath();
  ctx.moveTo(x + ch, y);
  ctx.lineTo(x + w - ch * 0.45, y);
  ctx.lineTo(x + w, y + ch * 0.45);
  ctx.lineTo(x + w, y + h - ch);
  ctx.lineTo(x + w - ch, y + h);
  ctx.lineTo(x + ch * 0.45, y + h);
  ctx.lineTo(x, y + h - ch * 0.45);
  ctx.lineTo(x, y + ch);
  ctx.closePath();
}

function tabbedPath(ctx, x, y, w, h, tabW, tabH) {
  const s = 18;
  ctx.beginPath();
  ctx.moveTo(x, y + tabH);
  ctx.lineTo(x, y + 6);
  ctx.lineTo(x + 6, y);
  ctx.lineTo(x + tabW - s, y);
  ctx.lineTo(x + tabW, y + tabH);
  ctx.lineTo(x + w - 8, y + tabH);
  ctx.lineTo(x + w, y + tabH + 8);
  ctx.lineTo(x + w, y + h - 8);
  ctx.lineTo(x + w - 8, y + h);
  ctx.lineTo(x + 8, y + h);
  ctx.lineTo(x, y + h - 8);
  ctx.closePath();
}

function crispRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.lineTo(x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.lineTo(x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.lineTo(x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.closePath();
}

function fillUniformGrain(ctx, w, h, color, seed, count = 2000) {
  const rng = seededRng(seed);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    ctx.fillRect(Math.floor(rng() * w), Math.floor(rng() * h), rng() > 0.75 ? 2 : 1, 1);
  }
}

function fitSerifText(ctx, text, maxW, startPx, minPx = 34) {
  const clean = String(text || "").trim();
  for (let px = startPx; px >= minPx; px -= 3) {
    ctx.font = `700 ${px}px ${SERIF_STACK}`;
    if (ctx.measureText(clean).width <= maxW) return { lines: [clean], px };
  }
  const mid = Math.ceil(clean.length / 2);
  const l1 = clean.slice(0, mid), l2 = clean.slice(mid);
  for (let px = Math.min(startPx - 8, 68); px >= Math.max(28, minPx - 6); px -= 3) {
    ctx.font = `700 ${px}px ${SERIF_STACK}`;
    if (Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) <= maxW) return { lines: [l1, l2], px };
  }
  return { lines: [l1, l2], px: Math.max(28, minPx - 6) };
}

function makeTexture(canvas, maxAniso) {
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso || 4);
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/* ── ARCHETYPE 1: 45-degree Chamfered 3-Tier Architectural Blueprint Dossier ── */
function drawBlueprintDossier(card, pal, idx, xrayOnly = false) {
  const { texW: W, texH: H } = CARD_SPECS.blueprint_dossier;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  const ch = 58;

  ctx.save();
  chamferPath(ctx, 10, 10, W - 20, H - 20, ch);
  ctx.fillStyle = xrayOnly ? pal.wireFill : pal.cardBg;
  ctx.fill();
  ctx.clip();

  if (!xrayOnly) {
    fillUniformGrain(ctx, W, H, pal.cardGrain, `bp-${idx}-${card.title}`, 2200);
    // Left vertical architectural status rail bar
    ctx.fillStyle = pal.eyebrow;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(10, 128, 12, H - 200);
    ctx.globalAlpha = 1;

    // Fine drafting grid strictly inside middle diagram band
    const midY = 128, midH = 412;
    ctx.strokeStyle = pal.cardBorderDim;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 1.1;
    for (let gx = 48; gx < W - 40; gx += 42) {
      ctx.beginPath(); ctx.moveTo(gx, midY); ctx.lineTo(gx, midY + midH); ctx.stroke();
    }
    for (let gy = midY; gy <= midY + midH; gy += 42) {
      ctx.beginPath(); ctx.moveTo(48, gy); ctx.lineTo(W - 44, gy); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 1) TOP HEADER BAND: index code + eyebrow + right metric badge
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(48, midY); ctx.lineTo(W - 44, midY); ctx.stroke();

    const code = card.code || String(idx + 1).padStart(2, "0");
    ctx.fillStyle = pal.copperFill;
    ctx.fillRect(58, 44, 62, 54);
    ctx.fillStyle = pal.pillText;
    ctx.font = `700 28px ${MONO_STACK}`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(code, 89, 72);

    ctx.fillStyle = pal.eyebrow;
    ctx.font = `700 27px ${SANS_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(card.eyebrow || "核心环节", 142, 42);
    ctx.fillStyle = pal.eyebrowEn;
    ctx.font = `600 16px ${MONO_STACK}`;
    ctx.fillText((card.eyebrowEn || "MODULE").toUpperCase(), 142, 78);

    if (card.metric) {
      ctx.font = `600 20px ${MONO_STACK}`;
      const mw = ctx.measureText(card.metric).width + 32;
      ctx.strokeStyle = pal.cardBorder;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(W - 56 - mw, 50, mw, 40);
      ctx.fillStyle = pal.subtitle;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(card.metric, W - 56 - mw * 0.5, 71);
    }

    // 2) MIDDLE HERO DIAGRAM BAND (wide centered precision schematic!)
    drawMicroDiagram(ctx, card.diagram || "step_ladder", {
      x: 112, y: midY + 26, w: W - 224, h: midH - 52,
    }, pal, { diagramTag: card.diagramTag || "", customPrimitives: card.customPrimitives });

    // Subtle side vernier scale ticks on left & right margins of diagram
    ctx.strokeStyle = pal.cardBorder;
    ctx.globalAlpha = 0.55;
    for (let i = 0; i <= 12; i++) {
      const ty = midY + 34 + (i / 12) * (midH - 68);
      const len = i % 3 === 0 ? 18 : 8;
      ctx.beginPath();
      ctx.moveTo(48, ty); ctx.lineTo(48 + len, ty);
      ctx.moveTo(W - 44, ty); ctx.lineTo(W - 44 - len, ty);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 3) BOTTOM TITLE FOOTER BAND (strong anchor Serif headline + right subtitle)
    const botY = midY + midH;
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(48, botY); ctx.lineTo(W - 44, botY); ctx.stroke();

    // Subtle dark footer strip tint (solid, non-gradient!)
    ctx.fillStyle = pal.cardBgDim;
    ctx.fillRect(22, botY + 1, W - 44, H - botY - 12);

    const fitted = fitSerifText(ctx, card.title, W - 380, 92, 46);
    ctx.fillStyle = pal.title;
    ctx.font = `700 ${fitted.px}px ${SERIF_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(fitted.lines.join(""), 60, botY + 104);

    if (card.subtitle) {
      ctx.fillStyle = pal.subtitle;
      ctx.font = `600 24px ${MONO_STACK}`;
      ctx.textAlign = "right"; ctx.textBaseline = "middle";
      ctx.fillText(card.subtitle, W - 82, botY + 106);
      // Tiny glowing accent pip next to subtitle
      ctx.fillStyle = pal.diagramAccent;
      ctx.fillRect(W - 64, botY + 99, 10, 14);
    }

    // Bottom horizontal barcode-style cadence rule
    ctx.fillStyle = pal.cardBorder;
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 18; i++) {
      const bw = (i * 7 + idx) % 3 === 0 ? 14 : 6;
      ctx.fillRect(60 + i * 22, H - 46, bw, 5);
    }
    ctx.globalAlpha = 1;
  } else {
    // Wireframe X-Ray state: precision dashed drafting outline + header tag + cross diagonals
    ctx.strokeStyle = pal.wireDotSoft;
    ctx.globalAlpha = 0.25;
    ctx.setLineDash([6, 10]);
    ctx.beginPath();
    ctx.moveTo(48, 128); ctx.lineTo(W - 44, 128);
    ctx.moveTo(48, 540); ctx.lineTo(W - 44, 540);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = pal.eyebrow;
    ctx.font = `700 26px ${MONO_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(`${card.code || String(idx + 1).padStart(2, "0")} // ${card.eyebrow || ""}`, 56, 48);
    // Faint schematic blueprint trace
    ctx.globalAlpha = 0.35;
    drawMicroDiagram(ctx, card.diagram || "step_ladder", {
      x: 150, y: 170, w: W - 300, h: 330,
    }, pal, {});
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // Outer chamfered border
  ctx.save();
  if (xrayOnly) ctx.setLineDash([10, 8]);
  chamferPath(ctx, 11, 11, W - 22, H - 22, ch);
  ctx.strokeStyle = xrayOnly ? pal.wireDot : pal.cardBorder;
  ctx.lineWidth = xrayOnly ? 3.6 : 3.4;
  ctx.stroke();
  // Diagonal chamfer highlight cap (top-left & bottom-right)
  if (!xrayOnly) {
    ctx.strokeStyle = pal.diagramAccent;
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(11, 11 + ch); ctx.lineTo(11 + ch, 11);
    ctx.moveTo(W - 11 - ch, H - 11); ctx.lineTo(W - 11, H - 11 - ch);
    ctx.stroke();
  }
  ctx.restore();
  return c;
}

/* ── ARCHETYPE 2: 3:4 Museum / Magazine Vertical Specimen Card (`editorial_tall`) ── */
function drawEditorialTall(card, pal, idx, xrayOnly = false) {
  const { texW: W, texH: H } = CARD_SPECS.editorial_tall;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");

  ctx.save();
  crispRectPath(ctx, 10, 10, W - 20, H - 20, 14);
  ctx.fillStyle = xrayOnly ? pal.wireFill : pal.cardBg;
  ctx.fill();
  ctx.clip();

  if (!xrayOnly) {
    fillUniformGrain(ctx, W, H, pal.cardGrain, `tall-${idx}-${card.title}`, 2200);
    // Top accent hairline bar
    ctx.fillStyle = pal.diagramAccent;
    ctx.fillRect(46, 46, W - 92, 5);

    // Oversized editorial Swiss numeral top-left + eyebrow top-right
    const code = card.code || String(idx + 1).padStart(2, "0");
    ctx.fillStyle = pal.eyebrow;
    ctx.font = `700 84px ${MONO_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(code, 46, 68);

    ctx.textAlign = "right";
    ctx.fillStyle = pal.subtitle;
    ctx.font = `700 28px ${SANS_STACK}`;
    ctx.fillText(card.eyebrow || "标本单元", W - 48, 76);
    ctx.fillStyle = pal.eyebrowEn;
    ctx.font = `600 17px ${MONO_STACK}`;
    ctx.fillText((card.eyebrowEn || "SPECIMEN").toUpperCase(), W - 48, 116);

    // Subtle divider + generous central specimen gallery window
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(46, 178); ctx.lineTo(W - 46, 178); ctx.stroke();

    // Inner recessed exhibition frame for the diagram
    const winX = 56, winY = 224, winW = W - 112, winH = 510;
    ctx.fillStyle = pal.cardBgDim;
    ctx.fillRect(winX, winY, winW, winH);
    ctx.strokeStyle = pal.cardBorderDim;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(winX, winY, winW, winH);

    // Faint crosshair dot matrix inside specimen window
    ctx.fillStyle = pal.cardBorder;
    ctx.globalAlpha = 0.28;
    for (let gx = winX + 36; gx < winX + winW - 20; gx += 46) {
      for (let gy = winY + 36; gy < winY + winH - 20; gy += 46) {
        ctx.fillRect(gx, gy, 2, 2);
      }
    }
    ctx.globalAlpha = 1;

    drawMicroDiagram(ctx, card.diagram || "antibody_lock", {
      x: winX + 32, y: winY + 42, w: winW - 64, h: winH - 84,
    }, pal, { diagramTag: card.diagramTag || "", customPrimitives: card.customPrimitives });

    // Lower typography block (high-contrast centered/left magazine title)
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(46, 782); ctx.lineTo(W - 46, 782); ctx.stroke();

    const fitted = fitSerifText(ctx, card.title, W - 96, 86, 44);
    ctx.fillStyle = pal.title;
    ctx.font = `700 ${fitted.px}px ${SERIF_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    if (fitted.lines.length === 1) {
      ctx.fillText(fitted.lines[0], 48, 882);
    } else {
      ctx.fillText(fitted.lines[0], 48, 856);
      ctx.fillText(fitted.lines[1], 48, 934);
    }

    if (card.subtitle) {
      ctx.fillStyle = pal.subtitle;
      ctx.font = `600 25px ${MONO_STACK}`;
      ctx.fillText(card.subtitle, 50, 998);
    }

    // Bottom precision caliper bar & metric tag
    const fy = H - 86;
    ctx.strokeStyle = pal.cardBorderDim;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(46, fy); ctx.lineTo(W - 46, fy); ctx.stroke();
    for (let i = 0; i <= 10; i++) {
      const tx = 46 + (i / 10) * (W - 92);
      ctx.strokeStyle = i % 5 === 0 ? pal.diagramAccent : pal.cardBorder;
      ctx.beginPath(); ctx.moveTo(tx, fy); ctx.lineTo(tx, fy + (i % 5 === 0 ? 14 : 7)); ctx.stroke();
    }
    if (card.metric) {
      ctx.fillStyle = pal.eyebrow;
      ctx.font = `700 20px ${MONO_STACK}`;
      ctx.textAlign = "right"; ctx.textBaseline = "bottom";
      ctx.fillText(card.metric, W - 48, fy - 12);
    }
  } else {
    ctx.strokeStyle = pal.wireDotSoft;
    ctx.globalAlpha = 0.45;
    ctx.setLineDash([6, 8]);
    ctx.strokeRect(56, 224, W - 112, 510);
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = pal.eyebrow;
    ctx.font = `700 54px ${MONO_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(card.code || String(idx + 1).padStart(2, "0"), 48, 66);
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  ctx.save();
  if (xrayOnly) ctx.setLineDash([9, 8]);
  crispRectPath(ctx, 11, 11, W - 22, H - 22, 14);
  ctx.strokeStyle = xrayOnly ? pal.wireDot : pal.cardBorder;
  ctx.lineWidth = 3.2;
  ctx.stroke();
  ctx.restore();
  return c;
}

/* ── ARCHETYPE 3: Dual-Layer Offset Index-Tab Folder Card (`split_glass_index`) ── */
function drawSplitGlassIndex(card, pal, idx, xrayOnly = false) {
  const { texW: W, texH: H } = CARD_SPECS.split_glass_index;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  const tabW = 390, tabH = 68;

  // Back offset wireframe echo plate (dual-layer graphic depth!)
  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = pal.cardBorder;
  ctx.globalAlpha = xrayOnly ? 0.55 : 0.48;
  ctx.lineWidth = 2.0;
  ctx.strokeRect(30, tabH + 28, W - 42, H - tabH - 40);
  ctx.restore();

  ctx.save();
  tabbedPath(ctx, 10, 10, W - 36, H - 28, tabW, tabH);
  ctx.fillStyle = xrayOnly ? pal.wireFill : pal.cardBg;
  ctx.fill();
  ctx.clip();

  if (!xrayOnly) {
    fillUniformGrain(ctx, W, H, pal.cardGrain, `tab-${idx}-${card.title}`, 2000);
    // Solid accent highlight strictly inside the protruding Index Tab!
    ctx.fillStyle = pal.copperFill;
    ctx.fillRect(10, 10, tabW, tabH);
    // Subtle 45-deg hatch inside the tab
    ctx.strokeStyle = pal.copperHatch;
    ctx.globalAlpha = 0.35; ctx.lineWidth = 2;
    for (let k = -tabH; k < tabW + tabH; k += 12) {
      ctx.beginPath(); ctx.moveTo(10 + k, 10); ctx.lineTo(10 + k - tabH, 10 + tabH); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    const code = card.code || String(idx + 1).padStart(2, "0");
    ctx.fillStyle = pal.pillText;
    ctx.font = `700 25px ${MONO_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(`${code} · ${card.eyebrow || "工序"}`, 36, 10 + tabH * 0.52);

    // Top-right English tag inside card body
    ctx.fillStyle = pal.eyebrowEn;
    ctx.font = `600 18px ${MONO_STACK}`;
    ctx.textAlign = "right"; ctx.textBaseline = "top";
    ctx.fillText((card.eyebrowEn || "PROCESS").toUpperCase(), W - 68, tabH + 40);

    // TOP-ALIGNED BOLD SERIF HEADLINE (completely different hierarchy from source!)
    const fitted = fitSerifText(ctx, card.title, W - 140, 94, 46);
    ctx.fillStyle = pal.title;
    ctx.font = `700 ${fitted.px}px ${SERIF_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(fitted.lines.join(""), 54, tabH + 46);

    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(54, tabH + 172); ctx.lineTo(W - 68, tabH + 172); ctx.stroke();

    // LOWER SPLIT: Left key specs column (38%) | Right precision vector diagram (62%)
    const lowY = tabH + 206;
    const lowH = H - lowY - 62;
    // Left data column
    ctx.fillStyle = pal.eyebrow;
    ctx.font = `600 17px ${MONO_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText("PARAMETER", 54, lowY + 12);
    ctx.fillStyle = pal.diagram;
    ctx.font = `700 32px ${MONO_STACK}`;
    ctx.fillText(card.subtitle || "—", 54, lowY + 42);

    if (card.metric) {
      ctx.fillStyle = pal.eyebrow;
      ctx.font = `600 17px ${MONO_STACK}`;
      ctx.fillText("BENCHMARK", 54, lowY + 126);
      ctx.fillStyle = pal.title;
      ctx.font = `700 38px ${MONO_STACK}`;
      ctx.fillText(card.metric, 54, lowY + 156);
    }

    // Mini tactile segmented gauge bar
    for (let b = 0; b < 12; b++) {
      const lit = b < 6 + (idx % 5);
      ctx.fillStyle = lit ? pal.diagramAccent : pal.cardBorderDim;
      ctx.globalAlpha = lit ? 0.85 : 0.45;
      ctx.fillRect(54 + b * 24, lowY + lowH - 54, 16, 26);
    }
    ctx.globalAlpha = 1;

    // Vertical dashed divider
    ctx.save(); ctx.setLineDash([4, 6]);
    ctx.strokeStyle = pal.cardBorder; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(418, lowY); ctx.lineTo(418, lowY + lowH); ctx.stroke();
    ctx.restore();

    // Right precision diagram box
    drawMicroDiagram(ctx, card.diagram || "roast_curve", {
      x: 454, y: lowY - 6, w: W - 524, h: lowH + 6,
    }, pal, { diagramTag: card.diagramTag || "", customPrimitives: card.customPrimitives });
  } else {
    // Tabletop pre-flip X-Ray blueprint sketch!
    ctx.fillStyle = pal.eyebrow;
    ctx.globalAlpha = 0.85;
    ctx.font = `700 24px ${MONO_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(`${card.code || String(idx + 1).padStart(2, "0")} · ${card.eyebrow || ""}`, 34, 10 + tabH * 0.52);

    ctx.strokeStyle = pal.wireDotSoft;
    ctx.globalAlpha = 0.45; ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 7]);
    ctx.beginPath();
    ctx.moveTo(54, tabH + 172); ctx.lineTo(W - 68, tabH + 172);
    ctx.moveTo(10, 10 + tabH); ctx.lineTo(10 + tabW, 10 + tabH);
    ctx.stroke();
    ctx.setLineDash([]);

    const fitted = fitSerifText(ctx, card.title, W - 160, 72, 38);
    ctx.fillStyle = pal.wireDot;
    ctx.globalAlpha = 0.72;
    ctx.font = `700 ${fitted.px}px ${SERIF_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(fitted.lines.join(""), 54, tabH + 54);

    ctx.globalAlpha = 0.50;
    drawMicroDiagram(ctx, card.diagram || "roast_curve", {
      x: 454, y: tabH + 200, w: W - 524, h: H - tabH - 262,
    }, pal, {});
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  ctx.save();
  if (xrayOnly) ctx.setLineDash([9, 7]);
  tabbedPath(ctx, 11, 11, W - 38, H - 30, tabW, tabH);
  ctx.strokeStyle = xrayOnly ? pal.wireDot : pal.cardBorder;
  ctx.lineWidth = 3.2;
  ctx.stroke();
  ctx.restore();
  return c;
}

/* ── ARCHETYPE 4: Reversed Sharp Minimal Monolith (`minimal_monolith`, left-text / right-diagram) ── */
function drawMinimalMonolith(card, pal, idx, xrayOnly = false) {
  const { texW: W, texH: H } = CARD_SPECS.minimal_monolith;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");

  ctx.save();
  crispRectPath(ctx, 10, 10, W - 20, H - 20, 8);
  ctx.fillStyle = xrayOnly ? pal.wireFill : pal.cardBg;
  ctx.fill();
  ctx.clip();

  if (!xrayOnly) {
    fillUniformGrain(ctx, W, H, pal.cardGrain, `mono-${idx}-${card.title}`, 1800);
    // Reversed golden ratio: LEFT 60% title & specs, RIGHT 40% wide vector diagram
    const splitX = Math.round(W * 0.58);
    ctx.fillStyle = pal.cardBgDim;
    ctx.fillRect(splitX, 10, W - splitX - 10, H - 20);
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(splitX, 46); ctx.lineTo(splitX, H - 46); ctx.stroke();

    const code = card.code || String(idx + 1).padStart(2, "0");
    ctx.fillStyle = pal.eyebrow;
    ctx.font = `700 22px ${MONO_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(`[${code}]  ${card.eyebrow || "模块"}  /  ${(card.eyebrowEn || "NODE").toUpperCase()}`, 56, 56);

    const fitted = fitSerifText(ctx, card.title, splitX - 106, 98, 44);
    ctx.fillStyle = pal.title;
    ctx.font = `700 ${fitted.px}px ${SERIF_STACK}`;
    ctx.textBaseline = "middle";
    ctx.fillText(fitted.lines.join(""), 56, H * 0.48);

    if (card.subtitle) {
      ctx.fillStyle = pal.subtitle;
      ctx.font = `600 26px ${MONO_STACK}`;
      ctx.fillText(card.subtitle, 58, H * 0.67);
    }

    // Bottom accent rule
    ctx.fillStyle = pal.diagramAccent;
    ctx.fillRect(56, H - 72, 160, 4);
    ctx.fillStyle = pal.cardBorderDim;
    ctx.fillRect(226, H - 72, splitX - 278, 4);

    drawMicroDiagram(ctx, card.diagram || "circuit_bus", {
      x: splitX + 36, y: 84, w: W - splitX - 88, h: H - 168,
    }, pal, { diagramTag: card.diagramTag || "", customPrimitives: card.customPrimitives });
  } else {
    ctx.fillStyle = pal.eyebrow;
    ctx.font = `700 24px ${MONO_STACK}`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(`[${card.code || String(idx + 1).padStart(2, "0")}] ${card.eyebrow || ""}`, 56, 56);
  }
  ctx.restore();

  ctx.save();
  if (xrayOnly) ctx.setLineDash([8, 8]);
  crispRectPath(ctx, 11, 11, W - 22, H - 22, 8);
  ctx.strokeStyle = xrayOnly ? pal.wireDot : pal.cardBorder;
  ctx.lineWidth = 3.0;
  ctx.stroke();
  ctx.restore();
  return c;
}

function buildFrontCanvas(style, card, pal, idx, xrayOnly) {
  switch (style) {
    case "editorial_tall": return drawEditorialTall(card, pal, idx, xrayOnly);
    case "split_glass_index": return drawSplitGlassIndex(card, pal, idx, xrayOnly);
    case "minimal_monolith": return drawMinimalMonolith(card, pal, idx, xrayOnly);
    case "blueprint_dossier":
    default: return drawBlueprintDossier(card, pal, idx, xrayOnly);
  }
}

/** Independent darkened matte reverse face (zero mirrored backwards text!). */
function buildBackCanvas(style, card, pal, idx) {
  const spec = getCardSpec(style);
  const { texW: W, texH: H } = spec;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.save();
  if (style === "blueprint_dossier") chamferPath(ctx, 10, 10, W - 20, H - 20, 58);
  else if (style === "split_glass_index") tabbedPath(ctx, 10, 10, W - 36, H - 28, 390, 68);
  else crispRectPath(ctx, 10, 10, W - 20, H - 20, 12);
  ctx.fillStyle = pal.cardBgBack;
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = pal.cardBorderDim;
  ctx.globalAlpha = 0.25; ctx.lineWidth = 1.3;
  for (let k = -H; k < W + H; k += 32) {
    ctx.beginPath(); ctx.moveTo(k, 0); ctx.lineTo(k - H, H); ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  if (style === "blueprint_dossier") chamferPath(ctx, 11, 11, W - 22, H - 22, 58);
  else if (style === "split_glass_index") tabbedPath(ctx, 11, 11, W - 38, H - 30, 390, 68);
  else crispRectPath(ctx, 11, 11, W - 22, H - 22, 12);
  ctx.strokeStyle = pal.cardBorderDim;
  ctx.lineWidth = 2.6;
  ctx.stroke();

  const cx = W * 0.5, cy = H * 0.5;
  ctx.strokeStyle = pal.eyebrowEn;
  ctx.globalAlpha = 0.40; ctx.lineWidth = 2.2;
  ctx.strokeRect(cx - 46, cy - 46, 92, 92);
  ctx.fillStyle = pal.eyebrowEn;
  ctx.font = `700 28px ${MONO_STACK}`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(card.code || String(idx + 1).padStart(2, "0"), cx, cy);
  ctx.restore();
  return c;
}

/**
 * Create a single dual-sided 3D Architectural Knowledge Card with:
 *   - Original card archetype (`blueprint_dossier` / `editorial_tall` / `split_glass_index` / `minimal_monolith`)
 *   - Single-shader seamless Solid <-> X-Ray Blueprint Wireframe morph (ZERO Z-fighting!)
 *   - Built-in laser scan-bar sweep (`uLaserY`, `uLaserStr`) across the card surface!
 *   - Live 4-edge glowing rim & central shaft aperture excitation (`uHoleActive`, `uHoleFlare`)!
 *   - Independent darkened non-mirrored back face & real subtle 3D chassis thickness!
 */
export function createArchCard(cardData, idx, style, pal, maxAniso) {
  const spec = getCardSpec(style);
  const { w, h } = spec;
  const solidTex = makeTexture(buildFrontCanvas(style, cardData, pal, idx, false), maxAniso);
  const xrayTex = makeTexture(buildFrontCanvas(style, cardData, pal, idx, true), maxAniso);
  const backTex = makeTexture(buildBackCanvas(style, cardData, pal, idx), maxAniso);

  const uniforms = {
    tSolid: { value: solidTex },
    tXray: { value: xrayTex },
    uXray: { value: 0.0 },
    uOpacity: { value: 1.0 },
    uDim: { value: 1.0 },
    uSolidAlpha: { value: 1.0 },
    uRimHot: { value: 0.0 },
    uHotColor: { value: new T.Color(pal.cardBorderHot) },
    uScanCore: { value: new T.Color(pal.scanCore) },
    uSparkColor: { value: new T.Color(pal.sparkHead) },
    uLaserPos: { value: -1.0 },     // normalized 0..1 sweeping vertical laser beam across card face!
    uLaserStr: { value: 0.0 },
    uHoleActive: { value: 0.0 },
    uHoleRect: { value: new T.Vector4(0.32, 0.30, 0.68, 0.70) },
    uHoleFlare: { value: 0.0 },
  };

  const frontMat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: true,
    side: T.FrontSide,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewW;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D tSolid;
      uniform sampler2D tXray;
      uniform float uXray;
      uniform float uOpacity;
      uniform float uDim;
      uniform float uSolidAlpha;
      uniform float uRimHot;
      uniform vec3 uHotColor;
      uniform vec3 uScanCore;
      uniform vec3 uSparkColor;
      uniform float uLaserPos;
      uniform float uLaserStr;
      uniform float uHoleActive;
      uniform vec4 uHoleRect;
      uniform float uHoleFlare;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewW;

      void main() {
        vec4 s = texture2D(tSolid, vUv);
        vec4 x = texture2D(tXray, vUv);
        float ndv = clamp(abs(dot(vNormalW, vViewW)), 0.0, 1.0);
        float fres = pow(1.0 - ndv, 2.3) * 0.19;
        vec3 solidCol = s.rgb * uDim + uHotColor * fres * (0.28 + 1.15 * uRimHot) * s.a;

        // Crisp glowing outer perimeter excitation when active/selected/scanned
        vec2 edgeD = min(vUv, 1.0 - vUv);
        float borderBand = 1.0 - smoothstep(0.005, 0.025, min(edgeD.x, edgeD.y));
        solidCol += mix(uHotColor, uScanCore, 0.45) * borderBand * uRimHot * 1.15 * s.a;

        // Vertical CT laser-bar scanner sweeping smoothly over the card face!
        if (uLaserStr > 0.005) {
          float dy = abs(vUv.y - uLaserPos);
          float bar = exp(-dy * dy * 4200.0);
          float halo = exp(-dy * 26.0) * 0.28;
          solidCol += (uSparkColor * bar * 1.85 + uHotColor * halo) * uLaserStr * s.a;
        }

        vec3 col = mix(solidCol, x.rgb * mix(0.84, 1.12, uDim), uXray);
        float alpha = mix(s.a * uSolidAlpha, x.a, uXray);

        // Central vertical shaft aperture + 4-edge intersection blaze on stacked floor slices
        if (uHoleActive > 0.01) {
          float dx = max(uHoleRect.x - vUv.x, vUv.x - uHoleRect.z);
          float dy = max(uHoleRect.y - vUv.y, vUv.y - uHoleRect.w);
          float inside = step(dx, 0.0) * step(dy, 0.0);
          float rd = max(dx, dy);
          float innerEdge = 1.0 - smoothstep(0.0, 0.015, abs(rd));
          float innerGlow = 1.0 - smoothstep(0.0, 0.055, abs(rd));
          alpha *= mix(1.0, 0.40, inside * uHoleActive * (1.0 - uXray));
          float dotP = step(0.45, fract((vUv.x * 40.0 + vUv.y * 28.0)));
          col += uHotColor * innerEdge * (0.45 * dotP + 0.38) * uHoleActive;
          col += mix(uHotColor, uScanCore, innerEdge) * (innerEdge * 2.1 + innerGlow * 0.8) * uHoleFlare * uHoleActive;
          alpha = max(alpha, clamp((innerEdge * 0.9 + innerGlow * 0.42) * uHoleFlare * uHoleActive, 0.0, 1.0));
        }

        alpha *= uOpacity;
        if (alpha < 0.012) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const planeGeo = new T.PlaneGeometry(w, h);
  const frontMesh = new T.Mesh(planeGeo, frontMat);
  frontMesh.position.z = CARD_DEPTH * 0.5;

  const backMat = new T.MeshBasicMaterial({ map: backTex, transparent: true, opacity: 1.0, side: T.FrontSide });
  const backMesh = new T.Mesh(planeGeo, backMat);
  backMesh.position.z = -CARD_DEPTH * 0.5;
  backMesh.rotation.y = Math.PI;

  // Slim physical inner chassis outline (subtle beveled edge thickness when rotated in 3D!)
  const rimPts = [
    new T.Vector3(-w * 0.495, -h * 0.495, 0),
    new T.Vector3(w * 0.495, -h * 0.495, 0),
    new T.Vector3(w * 0.495, h * 0.495, 0),
    new T.Vector3(-w * 0.495, h * 0.495, 0),
    new T.Vector3(-w * 0.495, -h * 0.495, 0),
  ];
  const rimMat = new T.LineBasicMaterial({ color: new T.Color(pal.cardBorderHot), transparent: true, opacity: 0.0 });
  const rimLine = new T.Line(new T.BufferGeometry().setFromPoints(rimPts), rimMat);

  const sideMat = new T.MeshBasicMaterial({ color: new T.Color(pal.cardSide), transparent: true, opacity: 0.92 });
  const sideGeo = new T.BoxGeometry(w * 0.96, h * 0.96, CARD_DEPTH * 0.82);
  const sideMesh = new T.Mesh(sideGeo, sideMat);
  if (style === "split_glass_index" || style === "blueprint_dossier") {
    sideMesh.scale.set(0.92, 0.86, 1.0);
  }

  // Crisp glowing 4-corner lock-on caliper brackets (`L` marks popping subtly around focused card!)
  const calMat = new T.LineBasicMaterial({
    color: new T.Color(pal.sparkHead), transparent: true, opacity: 0, blending: T.AdditiveBlending,
  });
  const hw = w * 0.5 + 0.09, hh = h * 0.5 + 0.09, cl = Math.min(w, h) * 0.11;
  const calGeo = new T.BufferGeometry().setFromPoints([
    new T.Vector3(-hw, hh - cl, 0), new T.Vector3(-hw, hh, 0), new T.Vector3(-hw, hh, 0), new T.Vector3(-hw + cl, hh, 0),
    new T.Vector3(hw - cl, hh, 0), new T.Vector3(hw, hh, 0), new T.Vector3(hw, hh, 0), new T.Vector3(hw, hh - cl, 0),
    new T.Vector3(-hw, -hh + cl, 0), new T.Vector3(-hw, -hh, 0), new T.Vector3(-hw, -hh, 0), new T.Vector3(-hw + cl, -hh, 0),
    new T.Vector3(hw - cl, -hh, 0), new T.Vector3(hw, -hh, 0), new T.Vector3(hw, -hh, 0), new T.Vector3(hw, -hh + cl, 0),
  ]);
  const calipers = new T.LineSegments(calGeo, calMat);
  calipers.position.z = CARD_DEPTH * 0.5 + 0.015;

  const group = new T.Group();
  group.add(sideMesh, backMesh, frontMesh, rimLine, calipers);

  return {
    group,
    spec,
    data: cardData,
    setState({
      opacity = 1,
      dim = 1,
      xray = 0,
      solidAlpha = 1,
      rimHot = 0,
      laserPos = -1,
      laserStr = 0,
      caliperOp = 0,
      caliperScale = 1,
      holeActive = 0,
      holeFlare = 0,
      holeRect = null,
      renderOrder = 10,
      depthWrite = true,
    }) {
      group.visible = opacity > 0.008;
      if (!group.visible) return;
      uniforms.uOpacity.value = opacity;
      uniforms.uDim.value = dim;
      uniforms.uXray.value = xray;
      uniforms.uSolidAlpha.value = solidAlpha;
      uniforms.uRimHot.value = rimHot;
      uniforms.uLaserPos.value = laserPos;
      uniforms.uLaserStr.value = laserStr;
      uniforms.uHoleActive.value = holeActive;
      uniforms.uHoleFlare.value = holeFlare;
      if (holeRect) uniforms.uHoleRect.value.set(holeRect[0], holeRect[1], holeRect[2], holeRect[3]);
      frontMat.depthWrite = depthWrite && xray < 0.25 && solidAlpha > 0.92 && opacity > 0.94 && holeActive < 0.08;

      const backVis = (1 - xray) * opacity * solidAlpha;
      backMesh.visible = backVis > 0.04;
      backMat.opacity = backVis;
      backMat.depthWrite = frontMat.depthWrite;
      sideMesh.visible = backVis > 0.25 && style !== "split_glass_index";
      sideMat.opacity = backVis * 0.78;

      rimLine.visible = rimHot > 0.05 && style !== "blueprint_dossier" && style !== "split_glass_index";
      rimMat.opacity = rimHot * opacity * 0.65;

      calipers.visible = caliperOp > 0.01;
      calMat.opacity = caliperOp * opacity;
      calipers.scale.setScalar(caliperScale);

      frontMesh.renderOrder = renderOrder;
      backMesh.renderOrder = renderOrder - 0.1;
      calipers.renderOrder = renderOrder + 0.3;
    },
  };
}

/**
 * 45-degree engraved shared-core plate (used on Vertical Tower top cap,
 * Tabletop Shared Pedestal, or Octahedron Core badge — zero gradient!).
 */
export function buildEngravedCoreTexture(label, pal, maxAniso, sublabel = "") {
  const w = 960, h = 640;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");

  ctx.fillStyle = pal.copperFill;
  ctx.fillRect(0, 0, w, h);

  // Precision 45-degree engraving diagonal micro-hatch
  ctx.save();
  ctx.strokeStyle = pal.copperHatch;
  ctx.lineWidth = 2.6;
  ctx.globalAlpha = 0.44;
  for (let k = -h; k < w + h; k += 11) {
    ctx.beginPath(); ctx.moveTo(k, 0); ctx.lineTo(k - h, h); ctx.stroke();
  }
  fillUniformGrain(ctx, w, h, "rgba(255, 244, 230, 0.08)", `core-${label}`, 1600);
  ctx.restore();

  // Architectural double frame + cross axes
  ctx.strokeStyle = pal.copperRim; ctx.lineWidth = 5;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.strokeStyle = "rgba(11, 9, 8, 0.45)"; ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, w - 40, h - 40);
  ctx.beginPath();
  ctx.moveTo(46, h * 0.5); ctx.lineTo(w - 46, h * 0.5);
  ctx.moveTo(w * 0.5, 46); ctx.lineTo(w * 0.5, h - 46);
  ctx.stroke();

  // Centered crisp dark chamfered badge
  const clean = String(label || "核心锚点").trim();
  const fpx = clean.length <= 4 ? 58 : clean.length <= 6 ? 48 : 38;
  ctx.font = `700 ${fpx}px ${SANS_STACK}`;
  const tw = ctx.measureText(clean).width;
  const pw = Math.min(w - 90, tw + 96);
  const ph = sublabel ? 132 : 98;
  const px = (w - pw) * 0.5, py = (h - ph) * 0.5;

  chamferPath(ctx, px, py, pw, ph, 18);
  ctx.fillStyle = pal.pillBg;
  ctx.fill();
  ctx.strokeStyle = pal.pillBorder;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = pal.pillText;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(clean, w * 0.5, sublabel ? h * 0.5 - 16 : h * 0.5 + 2);
  if (sublabel) {
    ctx.fillStyle = pal.copperRim;
    ctx.font = `600 21px ${MONO_STACK}`;
    ctx.fillText(sublabel.toUpperCase(), w * 0.5, h * 0.5 + 36);
  }
  return makeTexture(c, maxAniso);
}

/* ── Backwards-compatible helpers wired to the new original card architectures ── */
export function buildIntersectionPlateTexture(label, pal, maxAniso, sublabel = "") {
  return buildEngravedCoreTexture(label, pal, maxAniso, sublabel);
}

export function createCardGeoPool(style = "blueprint_dossier") {
  return { style, spec: getCardSpec(style) };
}

/**
 * Compatibility wrapper around `createArchCard` supporting `cardStyle`:
 *   blueprint_dossier (default) | editorial_tall | split_glass_index | minimal_monolith
 */
export function createKnowledgeCard(cardData, idx, pal, geoPool, maxAniso, xrayMode = "frame") {
  const style = cardData.cardStyle || geoPool?.style || "blueprint_dossier";
  const arch = createArchCard(cardData, idx, style, pal, maxAniso);
  return {
    group: arch.group,
    spec: arch.spec,
    data: cardData,
    xrayMode,
    setState(opts = {}) {
      const runnerOp = opts.runnerOpacity || 0;
      arch.setState({
        opacity: opts.opacity ?? 1,
        dim: opts.dim ?? 1,
        xray: opts.xray ?? 0,
        solidAlpha: opts.solidAlpha ?? 1,
        rimHot: Math.max(opts.scanFlare || 0, runnerOp * 0.9),
        laserPos: runnerOp > 0.02 ? (opts.runnerHead ?? 0.5) : -1,
        laserStr: runnerOp,
        caliperOp: runnerOp > 0.05 ? Math.min(1, runnerOp * 1.15) : 0,
        caliperScale: runnerOp > 0.05 ? 1.0 + (1 - Math.min(1, opts.runnerReveal ?? 1)) * 0.08 : 1.0,
        holeActive: opts.holeActive ?? 0,
        holeFlare: opts.holeFlare ?? 0,
        holeRect: opts.holeRect ?? null,
        renderOrder: opts.renderOrder ?? 10,
        depthWrite: opts.depthWrite ?? true,
      });
    },
  };
}
