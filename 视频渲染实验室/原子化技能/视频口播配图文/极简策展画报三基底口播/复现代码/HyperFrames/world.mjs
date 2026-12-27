/**
 * Skill 2 Deterministic Frame Painter (world.mjs)
 * Smooth pure-surface RGB transitions across Gallery Porcelain / Obsidian Studio / Museum Crimson (ZERO gradients!)
 * Supports dual renderMode ("preview" WxH and "vfx_pack" Wx2H).
 */
import { getEditorialPalette } from "./palette.mjs";
import { resolveContentStage } from "./layout.mjs";
import { evalSpeakerState } from "./speaker_morph.mjs";
import { clamp01, easeInOutQuint, lerp } from "./motion12.mjs";
import { drawEditorialChrome, EDITORIAL_DISPATCH } from "./kit_editorial.mjs";

let _canvas = null;
let _ctx = null;
let _maskCanvas = null;
let _maskCtx = null;

function hexToRgb(hex) {
  const s = String(hex || "#F2F2F0").replace("#", "");
  return [parseInt(s.slice(0, 2), 16) || 242, parseInt(s.slice(2, 4), 16) || 242, parseInt(s.slice(4, 6), 16) || 240];
}

function lerpHex(hexA, hexB, p) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = Math.round(lerp(a[0], b[0], p));
  const g = Math.round(lerp(a[1], b[1], p));
  const bl = Math.round(lerp(a[2], b[2], p));
  return `rgb(${r},${g},${bl})`;
}

function ensureCanvases(plan) {
  const W = plan.width;
  const H = plan.height;
  const isPack = plan.renderMode === "vfx_pack";
  if (!_canvas) {
    _canvas = document.getElementById("stage");
    _canvas.width = W;
    _canvas.height = isPack ? H * 2 : H;
    _ctx = _canvas.getContext("2d", { alpha: true });
  }
  if (isPack && !_maskCanvas) {
    _maskCanvas = document.createElement("canvas");
    _maskCanvas.width = W;
    _maskCanvas.height = H;
    _maskCtx = _maskCanvas.getContext("2d", { alpha: false });
  }
  return { W, H, isPack };
}

export function paint(t) {
  const plan = window.EDITORIAL_PLAN;
  if (!plan) return;
  const { W, H, isPack } = ensureCanvases(plan);
  const u = Math.min(W, H) / 1080;
  const isPort = H > W;

  _ctx.clearRect(0, 0, W, isPack ? H * 2 : H);
  if (isPack) {
    _maskCtx.fillStyle = "rgb(255, 0, 0)";
    _maskCtx.fillRect(0, 0, W, H);
  }

  const spState = evalSpeakerState(plan.speakerTrack, t, W, H);
  const curSeg = spState.activeSeg || {};
  const prevSeg = spState.prevSeg || null;
  const palCur = getEditorialPalette(curSeg.palette || plan.palette);
  const palPrev = prevSeg ? getEditorialPalette(prevSeg.palette || plan.palette) : palCur;

  // Smooth pure solid-color surface transition between Porcelain / Obsidian / Crimson (ZERO gradients!)
  const bgTransitionP = spState.morphing ? easeInOutQuint(clamp01(spState.morphP / 0.72)) : 1.0;
  const bgColor = (spState.morphing && palPrev.bgSolid !== palCur.bgSolid)
    ? lerpHex(palPrev.bgSolid, palCur.bgSolid, bgTransitionP)
    : palCur.bgSolid;

  _ctx.fillStyle = bgColor;
  _ctx.fillRect(0, 0, W, H);

  // Subtle architectural corner grid hairlines (pure flat matte craft, zero gradient!)
  _ctx.save();
  _ctx.strokeStyle = palCur.isDark ? "rgba(255,255,255,0.035)" : "rgba(24,24,26,0.032)";
  _ctx.lineWidth = 1;
  const marginX = Math.round(W * (isPort ? 0.055 : 0.042));
  _ctx.beginPath();
  _ctx.moveTo(marginX, 0); _ctx.lineTo(marginX, H);
  _ctx.moveTo(W - marginX, 0); _ctx.lineTo(W - marginX, H);
  _ctx.stroke();
  _ctx.restore();

  // Top Editorial Header Chrome
  const chrome = { ...(plan.chrome || {}), ...(curSeg.chrome || {}) };
  drawEditorialChrome(_ctx, palCur, W, H, t, u, chrome);

  // Compute collision-free content stage below editorial header chrome
  const rawStage = resolveContentStage(curSeg, W, H);
  const chromeTop = (chrome.sectionEn || chrome.sectionZh) ? Math.round((isPort ? 128 : 112) * u) : Math.round((isPort ? 86 : 78) * u);
  const adjY = Math.max(rawStage.y, chromeTop);
  const adjH = Math.max(180 * u, rawStage.y + rawStage.h - adjY);
  const stage = { x: rawStage.x, y: adjY, w: rawStage.w, h: adjH };

  for (const item of plan.items || []) {
    if (t < item.start || t > item.end) continue;
    const fn = EDITORIAL_DISPATCH[item.type];
    if (!fn) continue;
    const itemPal = item.palette ? getEditorialPalette(item.palette) : palCur;
    const itemStage = item.rect
      ? { x: item.rect[0] * W, y: item.rect[1] * H, w: item.rect[2] * W, h: item.rect[3] * H }
      : stage;
    fn(_ctx, item, itemStage, itemPal, t, u, W, H, spState);
  }

  if (isPack && _maskCanvas) {
    _ctx.drawImage(_maskCanvas, 0, H);
  }
}

window.__EDITORIAL_PAINT = paint;
