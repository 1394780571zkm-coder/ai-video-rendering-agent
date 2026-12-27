/**
 * Skill 1 Plan Normalizer — Builds deterministic, 4-aspect-ready timeline & speaker morph plans.
 */
import { getPalette } from "./palette.mjs";
import { classifyAspect } from "./layout.mjs";

export function buildPlan(rawInput = {}) {
  const width = Math.max(128, Math.min(4096, Math.round((Number(rawInput.width) || 1920) / 2) * 2));
  const height = Math.max(128, Math.min(4096, Math.round((Number(rawInput.height) || 1080) / 2) * 2));
  const fps = Number(rawInput.fps) || 30;
  const duration = Math.max(2.0, Number(rawInput.duration) || 18.0);
  const palette = getPalette(rawInput.palette || "obsidian_volt").id;
  const asp = classifyAspect(width, height);

  // Normalize speakerTrack (continuous density-driven speaker morph states!)
  let speakerTrack = Array.isArray(rawInput.speakerTrack) && rawInput.speakerTrack.length
    ? rawInput.speakerTrack.map((seg, i) => ({
        start: Number(seg.start ?? 0),
        end: Number(seg.end ?? duration),
        mode: seg.mode || "fullscreen_live",
        dock: seg.dock || seg.corner || (asp.isPortrait ? "bc" : "br"),
        morphSec: Number(seg.morphSec ?? 0.78),
        contentDensity: Number(seg.contentDensity ?? 0.5),
        bgMode: seg.bgMode || null,
        palette: seg.palette || null,
        marqueeWords: seg.marqueeWords || null,
        shiftTo: seg.shiftTo || null,
        shiftAmount: seg.shiftAmount,
        scale: seg.scale,
        radiusRatio: seg.radiusRatio,
        widthRatio: seg.widthRatio,
        heightRatio: seg.heightRatio,
        outlinePx: seg.outlinePx,
        borderHex: seg.borderHex || null,
        sectionTag: seg.sectionTag || null,
        figTag: seg.figTag || null,
        behind: seg.behind,
        _idx: i,
      }))
    : [{ start: 0, end: duration, mode: "circle_pip", dock: "br", morphSec: 0.78, contentDensity: 0.65 }];

  speakerTrack.sort((a, b) => a.start - b.start);

  const items = Array.isArray(rawInput.items)
    ? rawInput.items.map((it, i) => ({
        ...it,
        start: Number(it.start ?? 0),
        end: Number(it.end ?? duration),
        _idx: i,
      }))
    : [];

  return {
    skill: "科技动效HUD与便签口播",
    version: "1.0.0",
    title: rawInput.title || "",
    width,
    height,
    aspectKey: asp.key,
    aspectClass: asp.cls,
    fps,
    duration,
    palette,
    renderMode: rawInput.renderMode || "preview",
    marqueeWords: rawInput.marqueeWords || ["SYSTEM", "CRAFT"],
    personBounds: rawInput.personBounds || null,
    embeddedMedia: Array.isArray(rawInput.embeddedMedia) ? rawInput.embeddedMedia : [],
    cameraKeyframes: Array.isArray(rawInput.cameraKeyframes) ? rawInput.cameraKeyframes : [],
    speakerTrack,
    items,
  };
}
