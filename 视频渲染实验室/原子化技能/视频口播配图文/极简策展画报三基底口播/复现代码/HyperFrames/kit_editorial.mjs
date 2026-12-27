/**
 * Skill 2 Curatorial Editorial Component Library (kit_editorial.mjs)
 * Covers ALL 9 distilled high-fashion architectural editorial components from Video 2:
 *   1. editorial_hero_frame      (4-corner editorial metadata + Songti/Georgia bilingual thesis caption)
 *   2. category_gallery_grid     (Bilingual top summary + category tabs + 3x3 rounded grid + blur lock modal)
 *   3. myth_strike_vs_pills      (01 header + elevated white card w/ crimson strikethrough + hairline pill + Obsidian vs White A != B pills)
 *   4. iso_3d_layered_planes     (3 perspective-tilted 3D translucent floating planes + animated organic hand-drawn crimson circle loop!)
 *   5. iso_3d_anchor_grid        (Perspective-tilted geometric pixel grid + rising 2x2 museum crimson relief anchor + dark caption pill)
 *   6. didone_numeral_card       (Signature ultra-thin oversized terracotta numeral 80% + bilingual insight + hairline bottom crimson rule)
 *   7. photo_precision_callout   (Thin crimson selection box on visual + geometric leader lines to zoomed detail frame + Before/After grid)
 *   8. essence_shell_crimson_trap(3D Essence vs Shell cards + inward-contracting crimson architectural frame squeezing shell -> full crimson!)
 *   9. sculptural_relief_chapter (Full museum crimson debossed relief square tile "01" + mask-rising ivory headline OR obsidian quote stage!)
 */
import {
  clamp01, lerp, smoothstep, easeOutExpo, easeInOutQuint, easeInOutCubic,
  easeOutBack, staggerP, microBreathe, milestoneCount, itemEnvelope
} from "./motion12.mjs";

export function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function fitText(ctx, text, maxW, basePx, fontTpl, minPx = 12) {
  let px = basePx;
  while (px > minPx) {
    ctx.font = fontTpl(px);
    if (ctx.measureText(text).width <= maxW) break;
    px -= 1.2;
  }
  ctx.font = fontTpl(px);
  return px;
}

function drawElevatedCard(ctx, x, y, w, h, r, pal, u, fillOverride = null) {
  ctx.save();
  // Multi-layered soft architectural gallery shadow (Solid Drawing!)
  ctx.shadowColor = pal.shadowColor || "rgba(18,18,22,0.09)";
  ctx.shadowBlur = 32 * u;
  ctx.shadowOffsetY = 14 * u;
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fillOverride || pal.cardBg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = pal.cardBorder || "rgba(24,24,26,0.07)";
  ctx.lineWidth = 1.2 * u;
  ctx.stroke();
  ctx.restore();
}

// ---- Minimalist Curatorial Top Header Chrome (Topic Monogram + Pulsing Red-Dot Timer Pill!) ----
export function drawEditorialChrome(ctx, pal, W, H, t, u, chrome = {}) {
  if (chrome.hidden) return;
  const isPort = H > W;
  const px = Math.round(W * (isPort ? 0.055 : 0.042));
  const py = Math.round(H * (isPort ? 0.036 : 0.042));

  ctx.save();
  // Top-left geometric monogram / topic series tag (100% brand-clean!)
  const leftText = chrome.brandTag || "FIELD // NOTES";
  ctx.fillStyle = pal.textPrimary;
  ctx.font = `700 ${Math.round(18 * u)}px "Geom", "NotoSansSC", sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(leftText, px, py);

  // Subtle decorative divider bar beside monogram
  const lw = ctx.measureText(leftText).width;
  ctx.fillStyle = pal.accent;
  ctx.fillRect(px + lw + 12 * u, py - 7 * u, 2.2 * u, 14 * u);
  if (chrome.seriesSub) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = `400 ${Math.round(14 * u)}px "Geom", "NotoSansSC", sans-serif`;
    ctx.fillText(chrome.seriesSub, px + lw + 22 * u, py);
  }

  // Top-right minimalist floating pill (`• 00:12` red-dot timer or section tag!)
  const sec = Math.floor(t);
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  const rightText = chrome.rightTag || `${mm}:${ss}`;
  ctx.font = `600 ${Math.round(15 * u)}px "Geom", sans-serif`;
  const rtw = ctx.measureText(rightText).width;
  const pw = rtw + 38 * u;
  const ph = 30 * u;
  const rx = W - px - pw;
  const ry = py - ph * 0.5;

  roundRectPath(ctx, rx, ry, pw, ph, 15 * u);
  ctx.fillStyle = pal.isDark ? "rgba(255,255,255,0.10)" : "#FFFFFF";
  ctx.fill();
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Subtle pulsing crimson indicator dot
  const pulse = 0.55 + 0.45 * Math.sin(t * 3.2);
  ctx.beginPath();
  ctx.arc(rx + 15 * u, py, 3.6 * u, 0, Math.PI * 2);
  ctx.fillStyle = pal.isDark ? "#F5EFE6" : pal.accent;
  ctx.globalAlpha = pulse;
  ctx.fill();
  ctx.globalAlpha = 1.0;

  ctx.fillStyle = pal.textPrimary;
  ctx.textAlign = "right";
  ctx.fillText(rightText, rx + pw - 13 * u, py + 0.5 * u);

  // Optional delicate sub-header line (`— SECTION EN` left, `中文核心议题` right — exact V2B [3]!)
  if (chrome.sectionEn || chrome.sectionZh) {
    const sy = py + 38 * u;
    ctx.fillStyle = pal.textMuted;
    ctx.font = `500 ${Math.round(13 * u)}px "Geom", sans-serif`;
    ctx.textAlign = "left";
    ctx.fillText(`—  ${(chrome.sectionEn || "").toUpperCase()}`, px, sy);
    ctx.fillStyle = pal.textPrimary;
    ctx.font = `500 ${Math.round(16 * u)}px "NotoSerifSC", serif`;
    ctx.textAlign = "right";
    ctx.fillText(chrome.sectionZh || "", W - px, sy);
    ctx.strokeStyle = pal.hairline;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(px, sy + 16 * u); ctx.lineTo(W - px, sy + 16 * u); ctx.stroke();
  }
  ctx.restore();
}

// ---- 1. EDITORIAL HERO OPENING & 4-CORNER METADATA (U01) ----
export function drawEditorialHeroFrame(ctx, item, stage, pal, t, u, W, H, spState) {
  const env = itemEnvelope(t, item.start, item.end, 0.58, 0.30);
  if (!env.visible) return;
  const p = easeOutExpo(env.enter);
  const isPort = H > W;
  const px = Math.round(W * (isPort ? 0.055 : 0.042));

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // 4-Corner editorial framing notes (exact V2A [1] requirement from user canvas!)
  const corners = item.corners || {};
  ctx.font = `500 ${Math.round(14 * u)}px "Geom", "NotoSerifSC", serif`;
  ctx.fillStyle = pal.textMuted;
  if (corners.bl) {
    ctx.textAlign = "left"; ctx.textBaseline = "bottom";
    ctx.fillText(corners.bl, px, H - 32 * u);
  }
  if (corners.br) {
    ctx.textAlign = "right"; ctx.textBaseline = "bottom";
    ctx.fillText(corners.br, W - px, H - 32 * u);
  }

  // Bilingual thematic thesis caption centered gracefully below (or beside on wide 16:9!) the hero portrait window
  const spBottom = spState ? (spState.cy + spState.h * 0.5) : (H * 0.72);
  const zh = item.titleZh || "";
  const en = item.titleEn || "";

  if (isPort) {
    const ty = Math.min(H - 128 * u, spBottom + 36 * u) + (1 - p) * 16 * u;
    ctx.fillStyle = pal.textPrimary;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    fitText(ctx, zh, W * 0.86, 36 * u, s => `600 ${s}px "NotoSerifSC", serif`, 20 * u);
    ctx.fillText(zh, W * 0.5, ty);
    if (en) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `italic 400 ${Math.round(19 * u)}px "Georgia", serif`;
      ctx.fillText(en, W * 0.5, ty + 48 * u);
    }
  } else {
    // Wide 16:9 / 4:3: place crisp bilingual editorial thesis right below the centered hero portrait OR left-aligned wing!
    const spLeft = spState ? (spState.cx - spState.w * 0.5) : W * 0.30;
    const spRight = spState ? (spState.cx + spState.w * 0.5) : W * 0.70;
    // Left wing typographic index + thesis
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = pal.accent;
    ctx.font = `600 ${Math.round(15 * u)}px "Geom", sans-serif`;
    ctx.fillText(item.kicker || "01 // CORE THESIS", px, H * 0.40 + (1 - p) * 12 * u);
    ctx.fillStyle = pal.textPrimary;
    const wingW = Math.max(200 * u, spLeft - px - 32 * u);
    fitText(ctx, zh, wingW, 38 * u, s => `600 ${s}px "NotoSerifSC", serif`, 22 * u);
    ctx.fillText(zh, px, H * 0.48 + (1 - p) * 16 * u);
    if (en) {
      ctx.fillStyle = pal.textMuted;
      fitText(ctx, en, wingW, 18 * u, s => `italic 400 ${s}px "Georgia", serif`, 13 * u);
      ctx.fillText(en, px, H * 0.55 + (1 - p) * 16 * u);
    }
    // Right wing balanced curatorial metadata
    if (item.rightCaption) {
      ctx.textAlign = "right";
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 ${Math.round(16 * u)}px "NotoSerifSC", serif`;
      ctx.fillText(item.rightCaption, W - px, H * 0.48);
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.6 * u;
      ctx.beginPath(); ctx.moveTo(W - px - 90 * u, H * 0.52); ctx.lineTo(W - px, H * 0.52); ctx.stroke();
    }
  }
  ctx.restore();
}

// ---- 2. CATEGORIZED BILINGUAL GALLERY GRID + FOCUS MODAL (U02) ----
export function drawCategoryGalleryGrid(ctx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.52, 0.28);
  if (!env.visible) return;
  const isPort = stage.h > stage.w * 0.92;

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Bilingual top summary headline
  const headY = stage.y + 8 * u;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = pal.textPrimary;
  fitText(ctx, item.titleZh || "全局架构拆解", stage.w * 0.90, (isPort ? 40 : 42) * u, s => `600 ${s}px "NotoSerifSC", serif`, 22 * u);
  ctx.fillText(item.titleZh || "全局架构拆解", stage.x + stage.w * 0.5, headY);
  if (item.titleEn) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = `400 ${Math.round(17 * u)}px "Georgia", serif`;
    ctx.fillText(item.titleEn, stage.x + stage.w * 0.5, headY + 50 * u);
  }

  // Categorized pill tabs (流程 / 细节 / 标准)
  const tabs = item.tabs || [{ zh: "流程", en: "Workflow" }, { zh: "细节", en: "Details" }, { zh: "边界", en: "Criteria" }];
  const actTab = Number(item.activeTab ?? 0);
  const tabY = headY + 86 * u;
  const tabW = Math.min(148 * u, (stage.w - 40 * u) / tabs.length);
  const tabGap = 14 * u;
  const totalTabW = tabs.length * tabW + (tabs.length - 1) * tabGap;
  const tabStartX = stage.x + (stage.w - totalTabW) * 0.5;

  tabs.forEach((tb, i) => {
    const tp = easeOutBack(staggerP(env.localT, i, 0.07, 0.36), 1.12);
    const tx = tabStartX + i * (tabW + tabGap);
    const isAct = i === actTab;
    ctx.save();
    ctx.globalAlpha = env.alpha * (isAct ? 1.0 : 0.55) * clamp01(tp);
    if (isAct) drawElevatedCard(ctx, tx, tabY, tabW, 50 * u, 14 * u, pal, u);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = pal.textPrimary;
    ctx.font = `600 ${Math.round(18 * u)}px "NotoSerifSC", serif`;
    ctx.fillText(tb.zh || tb, tx + tabW * 0.5, tabY + 6 * u);
    ctx.fillStyle = pal.textMuted;
    ctx.font = `400 ${Math.round(12 * u)}px "Geom", sans-serif`;
    ctx.fillText(tb.en || "", tx + tabW * 0.5, tabY + 30 * u);
    ctx.restore();
  });

  // 3x3 (or 3x2 on wide) architectural module cards with selective dimming when modal rises!
  const modalAt = Number(item.modalAt ?? 99);
  const modalP = easeOutBack(clamp01((env.localT - modalAt) / 0.42), 1.2);
  const cols = 3;
  const rows = isPort ? 3 : 2;
  const gridTop = tabY + 68 * u;
  const maxGridH = Math.max(200 * u, stage.y + stage.h - gridTop - 28 * u);
  const gridW = Math.min(stage.w * 0.92, isPort ? stage.w * 0.92 : maxGridH * 1.55);
  const gridH = isPort ? Math.min(maxGridH, gridW * 1.02) : maxGridH;
  const gx0 = stage.x + (stage.w - gridW) * 0.5;
  const gy0 = gridTop + (maxGridH - gridH) * 0.35;
  const gap = 14 * u;
  const cw = (gridW - gap * (cols - 1)) / cols;
  const ch = (gridH - gap * (rows - 1)) / rows;
  const cells = item.cells || [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const cp = easeOutBack(staggerP(env.localT, r + c, 0.06, 0.36), 1.1);
      if (cp <= 0.01) continue;
      const x = gx0 + c * (cw + gap);
      const y = gy0 + r * (ch + gap);
      const cell = cells[idx] || { code: `0${idx + 1}`, label: `模块 ${idx + 1}`, accent: idx === 4 };
      ctx.save();
      ctx.globalAlpha = env.alpha * clamp01(cp) * lerp(1.0, 0.36, clamp01(modalP));
      drawElevatedCard(ctx, x, y, cw, ch, 16 * u, pal, u, cell.accent ? pal.accent : pal.cardBg);
      ctx.fillStyle = cell.accent ? "#F5EFE6" : pal.textMuted;
      ctx.font = `600 ${Math.round(13 * u)}px "Geom", sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(cell.code || `0${idx + 1}`, x + 16 * u, y + 14 * u);
      ctx.fillStyle = cell.accent ? "#F5EFE6" : pal.textPrimary;
      fitText(ctx, cell.label || "", cw - 32 * u, 21 * u, s => `600 ${s}px "NotoSerifSC", serif`, 13 * u);
      ctx.textBaseline = "bottom";
      ctx.fillText(cell.label || "", x + 16 * u, y + ch - 16 * u);
      // Clean minimalist geometric emblem inside each tile
      ctx.strokeStyle = cell.accent ? "rgba(245,239,230,0.42)" : pal.hairline;
      ctx.lineWidth = 1.4 * u;
      ctx.beginPath();
      ctx.arc(x + cw - 28 * u, y + 26 * u, 10 * u, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Optional centered frosted constraint/focus modal pill popping over blurred grid (exact V2A [2] 8fps!)
  if (item.modalZh && modalP > 0.02) {
    const mw = Math.min(gridW * 0.72, 390 * u);
    const mh = 86 * u;
    const mx = gx0 + (gridW - mw) * 0.5;
    const my = gy0 + (gridH - mh) * 0.5;
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(modalP);
    ctx.translate(mx + mw * 0.5, my + mh * 0.5);
    ctx.scale(0.86 + 0.14 * modalP, 0.86 + 0.14 * modalP);
    drawElevatedCard(ctx, -mw * 0.5, -mh * 0.5, mw, mh, 18 * u, pal, u, "#FFFFFF");
    ctx.fillStyle = pal.textPrimary;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${Math.round(23 * u)}px "NotoSerifSC", serif`;
    ctx.fillText(item.modalZh, 0, -10 * u);
    if (item.modalEn) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `400 ${Math.round(13 * u)}px "Georgia", serif`;
      ctx.fillText(item.modalEn, 0, 18 * u);
    }
    ctx.restore();
  }
  ctx.restore();
}

// ---- 3. MYTH STRIKETHROUGH CARD + HAIRLINE DIVIDER + OBSIDIAN/WHITE DUAL PILLS (U02) ----
export function drawMythStrikeVsPills(ctx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.52, 0.28);
  if (!env.visible) return;
  const cx = stage.x + stage.w * 0.5;
  const blockH = 445 * u;
  let curY = stage.y + Math.max(10 * u, (stage.h - blockH) * 0.42);

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Tiny chapter number + bilingual editorial heading
  if (item.numLabel) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = `500 ${Math.round(16 * u)}px "Georgia", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(item.numLabel, cx, curY);
    curY += 26 * u;
  }
  ctx.fillStyle = pal.textPrimary;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  fitText(ctx, item.titleZh || "核心判断标准", stage.w * 0.90, 38 * u, s => `600 ${s}px "NotoSerifSC", serif`, 22 * u);
  ctx.fillText(item.titleZh || "核心判断标准", cx, curY);
  curY += 48 * u;
  if (item.titleEn) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = `400 ${Math.round(16 * u)}px "Georgia", serif`;
    ctx.fillText(item.titleEn, cx, curY);
    curY += 38 * u;
  }

  // Elevated Pure-White Myth Card with Animated Crimson Strikethrough!
  const pCard = easeOutBack(clamp01((env.localT - 0.14) / 0.44), 1.12);
  const cw = Math.min(stage.w * 0.84, 560 * u);
  const ch = 128 * u;
  ctx.save();
  ctx.globalAlpha = env.alpha * clamp01(pCard);
  ctx.translate(cx, curY + ch * 0.5 + (1 - clamp01(pCard)) * 16 * u);
  drawElevatedCard(ctx, -cw * 0.5, -ch * 0.5, cw, ch, 24 * u, pal, u);

  ctx.fillStyle = pal.textPrimary;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  fitText(ctx, item.mythZh || "一步到位", cw * 0.80, 38 * u, s => `600 ${s}px "NotoSerifSC", serif`, 22 * u);
  const mw = ctx.measureText(item.mythZh || "一步到位").width;
  ctx.fillText(item.mythZh || "一步到位", 0, -10 * u);

  if (item.mythEn) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = `400 ${Math.round(14 * u)}px "Georgia", serif`;
    ctx.fillText(item.mythEn, 0, 26 * u);
  }

  // Animated crimson horizontal strikethrough!
  const stP = easeOutExpo(clamp01((env.localT - 0.52) / 0.42));
  if (stP > 0.01) {
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2.6 * u;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-mw * 0.58, -10 * u);
    ctx.lineTo(-mw * 0.58 + mw * 1.16 * stP, -10 * u);
    ctx.stroke();
  }
  ctx.restore();
  curY += ch + 26 * u;

  // Reality micro-note + horizontal hairline divider with centered pill (`商用分水岭`)
  if (item.dividerZh) {
    const dp = smoothstep(clamp01((env.localT - 0.78) / 0.34));
    ctx.save();
    ctx.globalAlpha = env.alpha * dp;
    const ruleW = Math.min(stage.w * 0.82, 540 * u);
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.2 * u;
    ctx.beginPath();
    ctx.moveTo(cx - ruleW * 0.5, curY + 24 * u);
    ctx.lineTo(cx + ruleW * 0.5, curY + 24 * u);
    ctx.stroke();

    const pw = 210 * u;
    const ph = 48 * u;
    drawElevatedCard(ctx, cx - pw * 0.5, curY, pw, ph, 24 * u, pal, u);
    ctx.fillStyle = pal.accent;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${Math.round(18 * u)}px "NotoSerifSC", serif`;
    ctx.fillText(item.dividerZh, cx, curY + 17 * u);
    if (item.dividerEn) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `400 ${Math.round(11 * u)}px "Georgia", serif`;
      ctx.fillText(item.dividerEn, cx, curY + 35 * u);
    }
    ctx.restore();
    curY += 74 * u;
  }

  // Dual Obsidian Black vs Porcelain White Contrast Pills (`认知问题 ≠ 技术问题` — exact V2A [3]!)
  const leftP = easeOutExpo(clamp01((env.localT - 1.05) / 0.42));
  const rightP = easeOutExpo(clamp01((env.localT - 1.18) / 0.42));
  const pillW = Math.min((stage.w * 0.86 - 52 * u) * 0.5, 250 * u);
  const pillH = 74 * u;
  const gapMid = 52 * u;

  // Left Obsidian Solid Pill
  if (leftP > 0.01) {
    const lx = cx - gapMid * 0.5 - pillW;
    const ly = curY + (1 - leftP) * 18 * u;
    ctx.save();
    ctx.globalAlpha = env.alpha * leftP;
    drawElevatedCard(ctx, lx, ly, pillW, pillH, pillH * 0.5, pal, u, pal.pillDarkBg);
    ctx.fillStyle = pal.pillDarkText;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitText(ctx, item.leftZh || "本质问题", pillW * 0.80, 24 * u, s => `600 ${s}px "NotoSerifSC", serif`, 15 * u);
    ctx.fillText(item.leftZh || "本质问题", lx + pillW * 0.5, ly + pillH * 0.38);
    if (item.leftEn) {
      ctx.fillStyle = "rgba(245,245,242,0.68)";
      ctx.font = `400 ${Math.round(12 * u)}px "Georgia", serif`;
      ctx.fillText(item.leftEn, lx + pillW * 0.5, ly + pillH * 0.72);
    }
    ctx.restore();
  }

  // Center operator (`≠` / `→` / `×`)
  if (leftP > 0.4) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = `600 ${Math.round(24 * u)}px "Georgia", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(item.operator || "≠", cx, curY + pillH * 0.5);
  }

  // Right Porcelain Soft Elevated Pill
  if (rightP > 0.01) {
    const rx = cx + gapMid * 0.5;
    const ry = curY + (1 - rightP) * 18 * u;
    ctx.save();
    ctx.globalAlpha = env.alpha * rightP;
    drawElevatedCard(ctx, rx, ry, pillW, pillH, pillH * 0.5, pal, u, pal.pillLightBg);
    ctx.fillStyle = pal.pillLightText;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitText(ctx, item.rightZh || "表层工具", pillW * 0.80, 24 * u, s => `600 ${s}px "NotoSerifSC", serif`, 15 * u);
    ctx.fillText(item.rightZh || "表层工具", rx + pillW * 0.5, ry + pillH * 0.38);
    if (item.rightEn) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `400 ${Math.round(12 * u)}px "Georgia", serif`;
      ctx.fillText(item.rightEn, rx + pillW * 0.5, ry + pillH * 0.72);
    }
    ctx.restore();
  }
  ctx.restore();
}

// ---- 4. 2.5D/3D ISOMETRIC FLOATING PLANES + ORGANIC HAND-DRAWN CRIMSON LOOP (U03) ----
export function drawIso3dLayeredPlanes(ctx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.54, 0.28);
  if (!env.visible) return;
  const cx = stage.x + stage.w * 0.5;
  const layers = item.layers || [
    { zh: "底层输出", en: "Final Render" },
    { zh: "结构映射", en: "Structural Mapping" },
    { zh: "核心意图", en: "Core Intent" },
  ];
  const br = microBreathe(t, 0.7);

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Bilingual Title above 3D stack
  const headY = stage.y + 12 * u;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = pal.textPrimary;
  fitText(ctx, item.titleZh || "三层运行机制", stage.w * 0.86, 36 * u, s => `600 ${s}px "NotoSerifSC", serif`, 20 * u);
  ctx.fillText(item.titleZh || "三层运行机制", cx, headY);
  if (item.titleEn) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = `400 ${Math.round(16 * u)}px "Georgia", serif`;
    ctx.fillText(item.titleEn, cx, headY + 46 * u);
  }

  // Isometric stacked floating translucent planes (true 2.5D architectural transform!)
  const stackCenterY = stage.y + stage.h * 0.58;
  const planeW = Math.min(stage.w * 0.64, 460 * u);
  const planeH = planeW * 0.34;
  const zGap = Math.round(Math.min(92 * u, Math.max(76 * u, stage.h * 0.165)));

  layers.forEach((lay, i) => {
    // Bottom layer enters first, then lifts upward cleanly
    const lp = easeOutExpo(staggerP(env.localT, i, 0.14, 0.52));
    if (lp <= 0.01) return;
    const ly = stackCenterY + (1 - i) * zGap - (1 - lp) * 24 * u + br.floatY * (0.4 + i * 0.25);

    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(lp);
    ctx.translate(cx, ly);
    // Isometric perspective tilt (skew + rotate + vertical compression = true architectural axonometric look!)
    ctx.transform(1.0, -0.15, 0.36, 0.56, 0, 0);

    ctx.shadowColor = "rgba(18,18,24,0.12)";
    ctx.shadowBlur = 22 * u;
    ctx.shadowOffsetX = 4 * u;
    ctx.shadowOffsetY = 14 * u;
    roundRectPath(ctx, -planeW * 0.5, -planeH * 0.5, planeW, planeH, 18 * u);
    ctx.fillStyle = pal.isDark ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.95)";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.strokeStyle = i === layers.length - 1 ? pal.accent : pal.hairline;
    ctx.lineWidth = (i === layers.length - 1 ? 2.2 : 1.4) * u;
    ctx.stroke();

    // Label positioned cleanly on lower-front half for lower planes so ALL 3 layers stay 100% legible!
    const textShiftY = i < layers.length - 1 ? 14 * u : -4 * u;
    ctx.fillStyle = pal.textPrimary;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${Math.round(28 * u)}px "NotoSerifSC", serif`;
    ctx.fillText(lay.zh || "", 0, textShiftY - 8 * u);
    if (lay.en) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `400 ${Math.round(15 * u)}px "Georgia", serif`;
      ctx.fillText(lay.en, 0, textShiftY + 22 * u);
    }
    ctx.restore();
  });

  // Signature Organic Hand-Drawn Red Marker Loop encircling the 3D stack (exact V2A [4]!)
  const loopP = easeOutExpo(clamp01((env.localT - 0.85) / 0.65));
  if (loopP > 0.01) {
    const rx = Math.min(stage.w * 0.44, 320 * u);
    const ry = Math.min(stage.h * 0.40, 210 * u);
    const lcy = stackCenterY - 12 * u;
    ctx.save();
    ctx.strokeStyle = pal.markerRed || "#D92B24";
    ctx.lineWidth = 4.2 * u;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    const totalPts = 64;
    const drawPts = Math.max(2, Math.floor(totalPts * loopP));
    for (let k = 0; k <= drawPts; k++) {
      // Slightly over-closed organic hand-drawn loop (-0.25pi -> +1.85pi)
      const frac = k / totalPts;
      const ang = -Math.PI * 0.72 + frac * Math.PI * 2.12;
      const wobble = 1.0 + 0.045 * Math.sin(ang * 3.0 + 0.7) + 0.025 * Math.cos(ang * 2.0);
      const px = cx + Math.cos(ang) * rx * wobble;
      const py = lcy + Math.sin(ang) * ry * (wobble - frac * 0.05);
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

// ---- 5. 3D PERSPECTIVE TILTED GRID + RISING 2x2 CRIMSON ANCHOR BLOCKS (U03 — V2A [6]!) ----
export function drawIso3dAnchorGrid(ctx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.50, 0.28);
  if (!env.visible) return;
  const cx = stage.x + stage.w * 0.5;

  ctx.save();
  ctx.globalAlpha = env.alpha;

  const headY = stage.y + 10 * u;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = pal.textPrimary;
  fitText(ctx, item.titleZh || "底层运行逻辑", stage.w * 0.88, 36 * u, s => `600 ${s}px "NotoSerifSC", serif`, 20 * u);
  ctx.fillText(item.titleZh || "底层运行逻辑", cx, headY);
  if (item.titleEn) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = `400 ${Math.round(16 * u)}px "Georgia", serif`;
    ctx.fillText(item.titleEn, cx, headY + 46 * u);
  }

  // Perspective tilted precision grid
  const cols = 14, rows = 8;
  const cell = Math.min((stage.w * 0.74) / cols, (stage.h * 0.42) / rows, 34 * u);
  const gridW = cols * cell;
  const gridH = rows * cell;
  const gcy = stage.y + stage.h * 0.52;
  const riseP = easeOutBack(clamp01((env.localT - 0.45) / 0.55), 1.35);

  ctx.save();
  ctx.translate(cx, gcy);
  ctx.transform(1.0, -0.11, 0.26, 0.72, 0, 0);

  const aCol = Number(item.anchorCol ?? 8);
  const aRow = Number(item.anchorRow ?? 3);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const isAnchor = (c >= aCol && c < aCol + 2 && r >= aRow && r < aRow + 2);
      const x = -gridW * 0.5 + c * cell;
      const y = -gridH * 0.5 + r * cell;
      if (!isAnchor) {
        ctx.fillStyle = pal.isDark ? "rgba(255,255,255,0.06)" : "#E5E4E0";
        ctx.fillRect(x + 1.5, y + 1.5, cell - 3, cell - 3);
      }
    }
  }
  // Draw raised 3D crimson anchor blocks on top so they pop with extruded elevation!
  const lift = 14 * u * clamp01(riseP);
  for (let r = aRow; r < aRow + 2; r++) {
    for (let c = aCol; c < aCol + 2; c++) {
      const x = -gridW * 0.5 + c * cell;
      const y = -gridH * 0.5 + r * cell;
      // Cast shadow on grid plane
      ctx.fillStyle = "rgba(80,8,5,0.28)";
      ctx.fillRect(x + 5 * u, y + 7 * u, cell - 3, cell - 3);
      // Raised deep crimson top face
      ctx.fillStyle = pal.accent;
      ctx.fillRect(x + 1.5 - lift * 0.25, y + 1.5 - lift, cell - 3, cell - 3);
    }
  }
  ctx.restore();

  // Floating Obsidian Conclusion Pill directly below 3D grid
  if (item.pillZh) {
    const pp = easeOutExpo(clamp01((env.localT - 0.72) / 0.42));
    const pw = Math.min(stage.w * 0.78, 420 * u);
    const ph = 54 * u;
    const py = gcy + gridH * 0.46 + 18 * u + (1 - pp) * 14 * u;
    ctx.save();
    ctx.globalAlpha = env.alpha * pp;
    drawElevatedCard(ctx, cx - pw * 0.5, py, pw, ph, ph * 0.5, pal, u, pal.pillDarkBg);
    ctx.fillStyle = pal.pillDarkText;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${Math.round(20 * u)}px "NotoSerifSC", serif`;
    ctx.fillText(item.pillZh, cx, py + ph * (item.pillEn ? 0.36 : 0.5));
    if (item.pillEn) {
      ctx.fillStyle = "rgba(245,245,242,0.65)";
      ctx.font = `400 ${Math.round(11 * u)}px "Georgia", serif`;
      ctx.fillText(item.pillEn, cx, py + ph * 0.72);
    }
    ctx.restore();
  }
  ctx.restore();
}

// ---- 6. SIGNATURE ULTRA-THIN OVERSIZED DIDONE NUMERAL CARD (U04 — V2A [5] "80%") ----
export function drawDidoneNumeralCard(ctx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.54, 0.28);
  if (!env.visible) return;
  const cx = stage.x + stage.w * 0.5;
  const cw = Math.min(stage.w * 0.92, 740 * u);
  const ch = Math.round(288 * u);
  const x = cx - cw * 0.5;
  const y = stage.y + (stage.h - ch) * 0.46;

  const pCard = easeOutExpo(clamp01(env.localT / 0.48));
  const numVal = milestoneCount(clamp01((env.localT - 0.16) / 0.72), 0, Number(item.value ?? 80));
  const suffix = item.suffix ?? "%";
  const lineP = easeOutExpo(clamp01((env.localT - 0.32) / 0.52));

  ctx.save();
  ctx.globalAlpha = env.alpha * pCard;
  ctx.translate(cx, y + ch * 0.5 + (1 - pCard) * 18 * u);
  drawElevatedCard(ctx, -cw * 0.5, -ch * 0.5, cw, ch, 26 * u, pal, u);

  // Ultra-thin oversized terracotta/crimson editorial numeral on left (auto-scales for 3-4 chars / decimals!)
  const dec = Number(item.decimals ?? 0);
  const numStr = dec > 0 ? numVal.toFixed(dec) : String(Math.round(numVal));
  const numPx = numStr.length >= 4 ? 124 * u : (numStr.length === 3 ? 142 * u : 164 * u);
  const sufPx = numStr.length >= 4 ? 66 * u : 86 * u;
  ctx.fillStyle = pal.accent;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `300 ${Math.round(numPx)}px "NotoSerifSC", "Georgia", serif`;
  ctx.fillText(numStr, -cw * 0.44, -10 * u);
  const nw = ctx.measureText(numStr).width;
  ctx.font = `300 ${Math.round(sufPx)}px "NotoSerifSC", "Georgia", serif`;
  ctx.fillText(suffix, -cw * 0.44 + nw + 4 * u, 12 * u);
  const sw = ctx.measureText(suffix).width;

  // Right bilingual insight copy
  const rx = -cw * 0.44 + nw + sw + 28 * u;
  const rw = Math.max(160 * u, cw * 0.45 - rx);
  ctx.fillStyle = pal.textPrimary;
  ctx.textBaseline = "top";
  const lines = Array.isArray(item.insightZh) ? item.insightZh : [item.insightZh || "关键失真根源", "都出自这里"];
  lines.forEach((ln, i) => {
    fitText(ctx, ln, rw, 32 * u, s => `600 ${s}px "NotoSerifSC", serif`, 18 * u);
    ctx.fillText(ln, rx, -74 * u + i * 44 * u);
  });
  if (item.insightEn) {
    ctx.fillStyle = pal.textMuted;
    fitText(ctx, item.insightEn, rw, 17 * u, s => `400 ${s}px "Georgia", serif`, 12 * u);
    ctx.fillText(item.insightEn, rx, 26 * u);
  }

  // Razor-thin crimson horizontal anchor rule at bottom of card!
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 2.0 * u;
  ctx.beginPath();
  ctx.moveTo(-cw * 0.44, ch * 0.5 - 32 * u);
  ctx.lineTo(-cw * 0.44 + (cw * 0.88) * lineP, ch * 0.5 - 32 * u);
  ctx.stroke();
  ctx.restore();
}

// ---- 7. ARCHITECTURAL PHOTO PRECISION BOX-SELECT & ZOOM CALLOUT (U04 — V2B [1]!) ----
export function drawPhotoPrecisionCallout(ctx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.50, 0.28);
  if (!env.visible) return;
  const pad = 16 * u;
  const topH = stage.h * 0.48;
  const botH = stage.h * 0.38;
  const leftW = stage.w * 0.32;
  const rightW = stage.w - leftW - 36 * u;

  const xL = stage.x + pad;
  const yT = stage.y + 8 * u;
  const xR = xL + leftW + 24 * u;

  const boxP = easeOutExpo(clamp01((env.localT - 0.18) / 0.42));
  const zoomP = easeOutBack(clamp01((env.localT - 0.42) / 0.45), 1.12);

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Source architectural frame (left) with geometric wireframe blueprint motif
  drawElevatedCard(ctx, xL, yT, leftW, topH, 16 * u, pal, u, pal.cardSoft);
  // Subtle blueprint detail inside source frame
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 1.2 * u;
  for (let k = 1; k <= 4; k++) {
    ctx.beginPath();
    ctx.moveTo(xL + 16 * u, yT + (topH / 5) * k);
    ctx.lineTo(xL + leftW - 16 * u, yT + (topH / 5) * k);
    ctx.stroke();
  }
  ctx.fillStyle = pal.textMuted;
  ctx.font = `500 ${Math.round(14 * u)}px "Geom", sans-serif`;
  ctx.textAlign = "left"; ctx.textBaseline = "top";
  ctx.fillText(item.sourceTag || "ORIGINAL", xL + 14 * u, yT + 14 * u);

  // Precision crimson selection box on source frame!
  const sx = xL + leftW * 0.24;
  const sy = yT + topH * 0.36;
  const sw = leftW * 0.56 * boxP;
  const sh = topH * 0.28 * boxP;
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 2.0 * u;
  ctx.strokeRect(sx, sy, sw, sh);

  // Geometric callout leader lines connecting selection box -> zoomed detail frame!
  if (zoomP > 0.02) {
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(zoomP);
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.4 * u;
    ctx.beginPath();
    ctx.moveTo(sx + sw, sy); ctx.lineTo(xR, yT + 14 * u);
    ctx.moveTo(sx + sw, sy + sh); ctx.lineTo(xR, yT + topH - 14 * u);
    ctx.stroke();

    // Enlarged detail frame (right)
    drawElevatedCard(ctx, xR, yT, rightW, topH, 18 * u, pal, u, pal.cardBg);
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.6 * u;
    roundRectPath(ctx, xR + 14 * u, yT + 14 * u, rightW - 28 * u, topH - 28 * u, 10 * u);
    ctx.stroke();
    ctx.fillStyle = pal.textPrimary;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    fitText(ctx, item.zoomTitleZh || "局部纹理放大校准", rightW * 0.80, 26 * u, s => `600 ${s}px "NotoSerifSC", serif`, 16 * u);
    ctx.fillText(item.zoomTitleZh || "局部纹理放大校准", xR + rightW * 0.5, yT + topH * 0.44);
    ctx.fillStyle = pal.accent;
    ctx.font = `500 ${Math.round(14 * u)}px "Georgia", serif`;
    ctx.fillText(item.zoomTagEn || "Before // Macro Inspection", xR + rightW * 0.5, yT + topH * 0.62);
    ctx.restore();
  }

  // Bottom Before / After dual comparison panels
  const botY = yT + topH + 34 * u;
  const halfW = (stage.w - pad * 2 - 20 * u) * 0.5;
  const pairs = [
    { zh: item.afterZh || "重构后", en: item.afterEn || "After", hl: true },
    { zh: item.refZh || "基准对照", en: item.refEn || "Reference", hl: false },
  ];
  pairs.forEach((pr, i) => {
    const bp = easeOutBack(staggerP(env.localT, i + 3, 0.14, 0.42), 1.1);
    if (bp <= 0.01) return;
    const bx = xL + i * (halfW + 20 * u);
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(bp);
    drawElevatedCard(ctx, bx, botY, halfW, botH - 36 * u, 16 * u, pal, u, pr.hl ? pal.cardBg : pal.cardSoft);
    ctx.fillStyle = pr.hl ? pal.accent : pal.textMuted;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = `600 ${Math.round(22 * u)}px "NotoSerifSC", serif`;
    ctx.fillText(pr.zh, bx + halfW * 0.5, botY + (botH - 36 * u) * 0.44);
    ctx.fillStyle = pal.textMuted;
    ctx.font = `400 ${Math.round(13 * u)}px "Georgia", serif`;
    ctx.fillText(pr.en, bx + halfW * 0.5, botY + (botH - 36 * u) * 0.66);
    ctx.restore();
  });
  ctx.restore();
}

// ---- 8. ESSENCE vs SHELL + INWARD CRIMSON ARCHITECTURAL TRAP (U05 — V2B [3][4] 8fps!) ----
export function drawEssenceShellCrimsonTrap(ctx, item, stage, pal, t, u) {
  const env = itemEnvelope(t, item.start, item.end, 0.52, 0.25);
  if (!env.visible) return;
  const cx = stage.x + stage.w * 0.5;
  const trapAt = Number(item.trapAt ?? 1.85);
  const trapP = easeInOutQuint(clamp01((env.localT - trapAt) / 0.78));
  const cardW = Math.min((stage.w * 0.88 - 28 * u) * 0.5, 290 * u);
  const cardH = Math.min(stage.h * 0.66, 360 * u);
  const cy = stage.y + stage.h * 0.48;

  ctx.save();
  ctx.globalAlpha = env.alpha;

  // Stage A: Two 3D layered contrast cards (Left: Essence stays -> fades; Right: Shell 99%)
  const leftFade = 1.0 - smoothstep(clamp01((env.localT - trapAt + 0.35) / 0.45));
  if (leftFade > 0.02) {
    const lx = cx - 14 * u - cardW;
    ctx.save();
    ctx.globalAlpha = env.alpha * leftFade;
    drawElevatedCard(ctx, lx, cy - cardH * 0.5, cardW, cardH, 20 * u, pal, u, "#1B1819");
    ctx.fillStyle = pal.accent;
    roundRectPath(ctx, lx + 28 * u, cy - 60 * u, cardW - 56 * u, 96 * u, 14 * u);
    ctx.fill();
    ctx.fillStyle = "#F5EFE6";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = `700 ${Math.round(28 * u)}px "NotoSerifSC", serif`;
    ctx.fillText(item.leftLabel || "本质内核", lx + cardW * 0.5, cy - 12 * u);
    ctx.fillStyle = "rgba(245,239,230,0.65)";
    ctx.font = `400 ${Math.round(13 * u)}px "Geom", sans-serif`;
    ctx.fillText("ORIGINAL // CORE", lx + cardW * 0.5, cy - cardH * 0.5 + 28 * u);
    ctx.restore();
  }

  // Right Shell Card smoothly glides to center and gets SQUEEZED by inward crimson frame!
  const shellX = lerp(cx + 14 * u + cardW * 0.5, cx, trapP);
  const shellScale = lerp(1.0, 0.56, trapP);

  // Inward-contracting Museum Crimson Architectural Enclosure (exact V2C 8fps #10 -> #16!)
  if (trapP > 0.02) {
    const boxW = Math.min(stage.w * 0.96, 860 * u);
    const boxH = Math.min(stage.h * 0.90, 740 * u);
    const bx = cx - boxW * 0.5;
    const by = cy - boxH * 0.5;
    ctx.save();
    ctx.globalAlpha = env.alpha * smoothstep(clamp01(trapP * 2.2));
    roundRectPath(ctx, bx, by, boxW, boxH, 24 * u);
    ctx.fillStyle = "#780C07";
    ctx.fill();
    // White inner cavity shrinking inward!
    const holeW = lerp(boxW - 14 * u, cardW * 0.58, trapP);
    const holeH = lerp(boxH - 14 * u, cardH * 0.58, trapP);
    roundRectPath(ctx, cx - holeW * 0.5, cy - 28 * u - holeH * 0.5, holeW, holeH, 12 * u);
    ctx.fillStyle = "#FAF9F7";
    ctx.fill();

    // Crimson caption emerging cleanly below trapped white card
    if (trapP > 0.55) {
      const cp = smoothstep(clamp01((trapP - 0.55) / 0.45));
      ctx.globalAlpha = env.alpha * cp;
      ctx.fillStyle = "rgba(245,239,230,0.72)";
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      ctx.font = `600 ${Math.round(14 * u)}px "Geom", sans-serif`;
      ctx.fillText((item.trapEn || "SELF-LIMITATION").toUpperCase(), cx, cy + holeH * 0.5 + 8 * u);
      ctx.fillStyle = "#F5EFE6";
      ctx.font = `700 ${Math.round(34 * u)}px "NotoSerifSC", serif`;
      ctx.fillText(item.trapZh || "自我限制", cx, cy + holeH * 0.5 + 32 * u);
    }
    ctx.restore();
  }

  // Shell card content rendered cleanly inside moving/shrinking center
  ctx.save();
  ctx.translate(shellX, lerp(cy, cy - 28 * u, trapP));
  ctx.scale(shellScale, shellScale);
  drawElevatedCard(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, 20 * u, pal, u, "#FFFFFF");
  // Bold geometric motif + crimson circle badge ("99%")
  ctx.fillStyle = "#1B1B1E";
  roundRectPath(ctx, -cardW * 0.24, -cardH * 0.16, cardW * 0.48, cardH * 0.44, 48 * u);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cardW * 0.18, -cardH * 0.18, 22 * u, 0, Math.PI * 2);
  ctx.fillStyle = "#A32119";
  ctx.fill();
  // Floating badge pill
  roundRectPath(ctx, -cardW * 0.34, -18 * u, cardW * 0.68, 44 * u, 8 * u);
  ctx.fillStyle = "#18181A";
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(22 * u)}px "NotoSerifSC", serif`;
  ctx.fillText(item.rightLabel || "表层外壳", 0, 4 * u);
  // Crimson percentage stamp
  roundRectPath(ctx, 18 * u, cardH * 0.16, 86 * u, 42 * u, 10 * u);
  ctx.fillStyle = "#8C1D18";
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `800 ${Math.round(20 * u)}px "Geom", sans-serif`;
  ctx.fillText(item.shellStat || "99%", 61 * u, cardH * 0.16 + 21 * u);
  ctx.restore();
  ctx.restore();
}

// ---- 9. SCULPTURAL MUSEUM CRIMSON RELIEF CHAPTER OR OBSIDIAN QUOTE STAGE (U05 — V2B [2][5]!) ----
export function drawSculpturalReliefChapter(ctx, item, stage, pal, t, u, W, H) {
  const env = itemEnvelope(t, item.start, item.end, 0.55, 0.28);
  if (!env.visible) return;
  const cx = W * 0.5;
  const cy = H * 0.48;
  const br = microBreathe(t, 0.3);

  ctx.save();
  ctx.globalAlpha = env.alpha;

  if (item.variant === "obsidian_quote") {
    // Pure Obsidian Aphorism Stage (V2B 8fps #01-#11: quiet serif lines + single crimson climax line!)
    const lines = item.lines || ["表象之下，皆有结构", "决定上限的从来不是工具", "而是底层判断力。"];
    const lh = 72 * u;
    const startY = cy - (lines.length * lh) * 0.5;
    if (item.kicker) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 ${Math.round(16 * u)}px "Geom", sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(item.kicker.toUpperCase(), cx, startY - 46 * u);
    }
    lines.forEach((ln, i) => {
      const lp = easeOutExpo(staggerP(env.localT, i, 0.18, 0.50));
      const isLast = i === lines.length - 1;
      ctx.save();
      ctx.globalAlpha = env.alpha * lp;
      ctx.fillStyle = isLast ? pal.accent : pal.textPrimary;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      fitText(ctx, ln, W * 0.84, (isLast ? 48 : 42) * u, s => `600 ${s}px "NotoSerifSC", serif`, 22 * u);
      ctx.fillText(ln, cx, startY + i * lh + (1 - lp) * 14 * u);
      ctx.restore();
    });
    if (item.citation) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `400 ${Math.round(18 * u)}px "NotoSerifSC", serif`;
      ctx.textAlign = "right";
      ctx.fillText(`——  ${item.citation}`, cx + Math.min(W * 0.38, 420 * u), startY + lines.length * lh + 32 * u);
    }
    ctx.restore();
    return;
  }

  // Museum Crimson Sculptural Debossed Relief Tile ("01" + Mask-Rising Ivory Headline "先抽离" — exact V2C 8fps!)
  const tileS = Math.round(Math.min(W, H) * 0.31);
  const tileY = cy - tileS * 0.66 + br.floatY * 0.4;
  const tileP = easeOutExpo(clamp01(env.localT / 0.55));

  // Eyebrow step code above relief tile
  ctx.fillStyle = "rgba(245,239,230,0.78)";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.font = `600 ${Math.round(18 * u)}px "Geom", sans-serif`;
  ctx.fillText((item.stepCode || "STEP 01 // DECONSTRUCT").toUpperCase(), cx, tileY - 26 * u);

  // Monochrome Architectural Relief Square Tile (top-left warm light rim + bottom-right deep shadow!)
  ctx.save();
  ctx.globalAlpha = env.alpha * tileP;
  ctx.translate(cx, tileY + tileS * 0.5);
  ctx.scale(0.92 + 0.08 * tileP, 0.92 + 0.08 * tileP);
  // Outer bottom-right deep crimson relief shadow
  ctx.shadowColor = pal.reliefShadow || "#420402";
  ctx.shadowBlur = 32 * u;
  ctx.shadowOffsetX = 12 * u;
  ctx.shadowOffsetY = 18 * u;
  roundRectPath(ctx, -tileS * 0.5, -tileS * 0.5, tileS, tileS, 28 * u);
  ctx.fillStyle = pal.cardBg || "#6D0A06";
  ctx.fill();
  ctx.shadowColor = "transparent";

  // Top-left sculptural highlight rim
  ctx.strokeStyle = pal.reliefLight || "#9A221B";
  ctx.lineWidth = 2.2 * u;
  roundRectPath(ctx, -tileS * 0.5 + 1, -tileS * 0.5 + 1, tileS - 2, tileS - 2, 27 * u);
  ctx.stroke();

  // Carved debossed numeral "01" inside tile (crisp sculptural dual offset bevel!)
  const numStr = String(item.stepNum || "01");
  ctx.font = `900 ${Math.round(tileS * 0.54)}px "Geom", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#B42B22";
  ctx.fillText(numStr, 3 * u, 4 * u);
  ctx.fillStyle = "#360301";
  ctx.fillText(numStr, -3 * u, -3 * u);
  ctx.fillStyle = pal.cardBg || "#6D0A06";
  ctx.fillText(numStr, 0, 0);
  ctx.restore();

  // Vertical Mask-Reveal Rising Ivory Songti Headline (exact V2C #20 -> #22!)
  const riseP = easeOutExpo(clamp01((env.localT - 0.28) / 0.44));
  const titleY = tileY + tileS + 48 * u;
  const titlePx = Math.round(80 * u);
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - W * 0.45, titleY - 6 * u, W * 0.90, titlePx * 1.32);
  ctx.clip();
  ctx.fillStyle = pal.textPrimary;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  fitText(ctx, item.titleZh || "先抽离", W * 0.84, titlePx, s => `700 ${s}px "NotoSerifSC", serif`, 32 * u);
  ctx.fillText(item.titleZh || "先抽离", cx, titleY + (1 - riseP) * (titlePx * 1.15));
  ctx.restore();

  // Subtitle line + dark pill tag below
  if (item.subtitleZh) {
    const sp = smoothstep(clamp01((env.localT - 0.48) / 0.36));
    ctx.save();
    ctx.globalAlpha = env.alpha * sp;
    ctx.fillStyle = "rgba(245,239,230,0.78)";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = `400 ${Math.round(22 * u)}px "NotoSerifSC", serif`;
    ctx.fillText(item.subtitleZh, cx, titleY + titlePx + 22 * u);
    ctx.restore();
  }
  if (item.pillZh) {
    const pp = easeOutBack(clamp01((env.localT - 0.62) / 0.38), 1.15);
    const py = titleY + titlePx + 74 * u;
    ctx.font = `600 ${Math.round(18 * u)}px "NotoSerifSC", serif`;
    const pw = ctx.measureText(item.pillZh).width + 52 * u;
    const ph = 48 * u;
    ctx.save();
    ctx.globalAlpha = env.alpha * clamp01(pp);
    roundRectPath(ctx, cx - pw * 0.5, py, pw, ph, 12 * u);
    ctx.fillStyle = pal.pillDarkBg || "#2A0605";
    ctx.fill();
    ctx.fillStyle = pal.textPrimary;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(item.pillZh, cx, py + ph * 0.5);
    ctx.restore();
  }
  ctx.restore();
}

export const EDITORIAL_DISPATCH = {
  editorial_hero_frame: drawEditorialHeroFrame,
  category_gallery_grid: drawCategoryGalleryGrid,
  myth_strike_vs_pills: drawMythStrikeVsPills,
  iso_3d_layered_planes: drawIso3dLayeredPlanes,
  iso_3d_anchor_grid: drawIso3dAnchorGrid,
  didone_numeral_card: drawDidoneNumeralCard,
  photo_precision_callout: drawPhotoPrecisionCallout,
  essence_shell_crimson_trap: drawEssenceShellCrimsonTrap,
  sculptural_relief_chapter: drawSculpturalReliefChapter,
};
