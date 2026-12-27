/**
 * Skill 1 Deterministic Frame Painter (world.mjs)
 * Supports dual renderMode:
 *   - "preview"  : W x H standalone render
 *   - "vfx_pack" : W x 2H stacked [RGB top | Mask(R=alpha, G=depth/refraction, B=bloom) bottom]
 */
import { getPalette } from "./palette.mjs";
import { resolveContentStage } from "./layout.mjs";
import { evalSpeakerState } from "./speaker_morph.mjs";
import { drawBackground } from "./bg_engines.mjs";
import { COMPONENT_DISPATCH } from "./kit_hud.mjs";

let _canvas = null;
let _ctx = null;
let _maskCanvas = null;
let _maskCtx = null;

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
  const plan = window.TALK_HUD_PLAN;
  if (!plan) return;
  const { W, H, isPack } = ensureCanvases(plan);
  const u = Math.min(W, H) / 1080;

  // Clear RGB and Mask buffers cleanly
  _ctx.clearRect(0, 0, W, isPack ? H * 2 : H);
  if (isPack) {
    _maskCtx.fillStyle = "rgb(0, 0, 0)";
    _maskCtx.fillRect(0, 0, W, H);
  }

  // Evaluate continuous 12-principles speaker state at time t
  const spState = evalSpeakerState(plan.speakerTrack, t, W, H);
  const seg = spState.activeSeg || {};
  const pal = getPalette(seg.palette || plan.palette);

  // Determine effective stage background mode
  // CRITICAL: Even when curSeg explicitly sets bgMode="live_transparent", keep rendering prevSeg's procedural stage
  // while spState.bgBlend >= 0.02 so procedural -> live_pan_shift / fullscreen_live NEVER flashes black!
  const isLivePure = (seg.mode === "fullscreen_live" || seg.mode === "fullscreen_behind" || seg.mode === "live_pan_shift")
    || seg.bgMode === "live_transparent";
  let bgMode = seg.bgMode;
  let bgPal = pal;
  let bgMarquee = seg.marqueeWords || plan.marqueeWords;
  if (isLivePure && spState.bgBlend >= 0.02 && spState.prevSeg) {
    bgPal = getPalette(spState.prevSeg.palette || plan.palette);
    bgMode = (spState.prevSeg.bgMode && spState.prevSeg.bgMode !== "live_transparent")
      ? spState.prevSeg.bgMode
      : (bgPal.bgMode || "kinetic_marquee");
    bgMarquee = spState.prevSeg.marqueeWords || plan.marqueeWords;
  } else if (!bgMode) {
    bgMode = isLivePure ? "live_transparent" : (pal.bgMode || "kinetic_marquee");
  }

  // 1. Draw pure-surface background (ZERO gradients!)
  const activeBgSeg = (isLivePure && spState.bgBlend >= 0.02 && spState.prevSeg) ? spState.prevSeg : seg;
  drawBackground(_ctx, isPack ? _maskCtx : null, bgMode, bgPal, W, H, t, {
    vfxPack: isPack,
    marqueeWords: bgMarquee,
    figTag: activeBgSeg.figTag || plan.figTag || "",
    sectionTag: activeBgSeg.sectionTag || plan.sectionTag || "",
  });

  // 2. Resolve collision-free content stage box for current beat & aspect ratio
  const stage = resolveContentStage(seg, W, H);

  // 3. Render all active components on timeline
  for (const item of plan.items || []) {
    if (t < item.start || t > item.end) continue;
    const fn = COMPONENT_DISPATCH[item.type];
    if (!fn) continue;
    const itemPal = item.palette ? getPalette(item.palette) : pal;
    const itemStage = item.rect
      ? { x: item.rect[0] * W, y: item.rect[1] * H, w: item.rect[2] * W, h: item.rect[3] * H }
      : stage;
    fn(_ctx, isPack ? _maskCtx : null, item, itemStage, itemPal, t, u);
  }

  // 4. Copy mask canvas into bottom half of vfx_pack output
  if (isPack && _maskCanvas) {
    _ctx.drawImage(_maskCanvas, 0, H);
  }
}

window.__TALK_PAINT = paint;
