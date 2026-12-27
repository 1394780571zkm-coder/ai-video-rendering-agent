/**
 * Skill 2 Plan Normalizer — Curatorial 3-Canvas Editorial Talking-Head Engine
 */
import { getEditorialPalette } from "./palette.mjs";
import { classifyAspect } from "./layout.mjs";

export function buildPlan(rawInput = {}) {
  const width = Math.max(128, Math.min(4096, Math.round((Number(rawInput.width) || 1080) / 2) * 2));
  const height = Math.max(128, Math.min(4096, Math.round((Number(rawInput.height) || 1920) / 2) * 2));
  const fps = Number(rawInput.fps) || 30;
  const duration = Math.max(2.0, Number(rawInput.duration) || 18.0);
  const palette = getEditorialPalette(rawInput.palette || "gallery_porcelain").id;
  const asp = classifyAspect(width, height);

  let speakerTrack = Array.isArray(rawInput.speakerTrack) && rawInput.speakerTrack.length
    ? rawInput.speakerTrack.map((seg, i) => ({
        start: Number(seg.start ?? 0),
        end: Number(seg.end ?? duration),
        mode: seg.mode || "hero_card",
        dock: seg.dock || seg.corner || (asp.isPortrait ? "bc" : "br"),
        morphSec: Number(seg.morphSec ?? 0.80),
        contentDensity: Number(seg.contentDensity ?? 0.55),
        palette: seg.palette || null,
        chrome: seg.chrome || null,
        widthRatio: seg.widthRatio,
        heightRatio: seg.heightRatio,
        scale: seg.scale,
        outlinePx: seg.outlinePx,
        borderHex: seg.borderHex || null,
        _idx: i,
      }))
    : [{ start: 0, end: duration, mode: "hero_card", dock: "bc", morphSec: 0.80, contentDensity: 0.30 }];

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
    skill: "极简策展画报三基底口播",
    version: "1.0.0",
    title: rawInput.title || "",
    width,
    height,
    aspectKey: asp.key,
    aspectClass: asp.cls,
    fps,
    duration,
    palette,
    chrome: rawInput.chrome || { brandTag: "FIELD // NOTES", seriesSub: "EDITORIAL" },
    renderMode: rawInput.renderMode || "preview",
    personBounds: rawInput.personBounds || null,
    speakerTrack,
    items,
  };
}
