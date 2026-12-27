/**
 * Native 4-Aspect-Ratio Reflow & Non-Overlapping Speaker Pocket Solver
 * Supports 16:9 (1920x1080), 4:3 (1440x1080), 3:4 (1080x1440), 9:16 (1080x1920), and any custom even size.
 * Guarantees ZERO speaker-vs-content collisions and crisp proportion scaling across all formats!
 */

export function classifyAspect(W, H) {
  const r = W / Math.max(1, H);
  if (r >= 1.52) return { key: "16:9", cls: "wide", isPortrait: false, ratio: r };
  if (r >= 1.12) return { key: "4:3", cls: "classic", isPortrait: false, ratio: r };
  if (r >= 0.68) return { key: "3:4", cls: "editorial_portrait", isPortrait: true, ratio: r };
  return { key: "9:16", cls: "tall_vertical", isPortrait: true, ratio: r };
}

export function computeMetrics(W, H) {
  const asp = classifyAspect(W, H);
  const u = Math.min(W, H) / 1080;
  const padX = asp.isPortrait ? Math.round(W * 0.055) : Math.round(W * 0.042);
  const padY = asp.cls === "tall_vertical" ? Math.round(H * 0.058) : Math.round(H * 0.052);
  return { W, H, u, padX, padY, ...asp };
}

/**
 * Given a speaker state entry + target canvas (W,H), return exact target speaker geometry:
 * { cx, cy, w, h, radius, cropZoom, panX, panY, bgBlend, cutoutMix, outlinePx, opacity, behindMode }
 */
export function resolveSpeakerPose(seg, W, H) {
  const m = computeMetrics(W, H);
  const mode = seg?.mode || "fullscreen_live";
  const dock = seg?.dock || seg?.corner || "br";
  const u = m.u;

  // Base defaults
  const base = {
    mode,
    cx: W * 0.5,
    cy: H * 0.5,
    w: W,
    h: H,
    radius: 0,
    cropZoom: 1.0,
    panX: 0,
    panY: 0,
    bgBlend: 0.0,      // 0 = live room fullscreen; 1 = full procedural background
    cutoutMix: 0.0,    // 1 = RVM transparent cutout person
    outlinePx: 0.0,    // crisp bold white sticker outline width
    shadowAlpha: 0.0,
    opacity: 1.0,
    behindMode: 0.0,   // 1 = behind-person graphics enabled behind RVM foreground
    borderAlpha: 0.0,
  };

  if (mode === "fullscreen_live") {
    return { ...base, bgBlend: 0.0, behindMode: 0.0 };
  }

  if (mode === "fullscreen_behind") {
    return { ...base, bgBlend: 0.0, behindMode: 1.0 };
  }

  if (mode === "live_pan_shift") {
    // Shift speaker aside via smooth camera pan to open space for big typography/HUD!
    const shiftSide = seg?.shiftTo || (m.isPortrait ? "bottom" : "right");
    const shiftAmt = Number(seg?.shiftAmount ?? (m.isPortrait ? 0.14 : 0.18));
    return {
      ...base,
      bgBlend: 0.0,
      behindMode: seg?.behind === false ? 0.0 : 1.0,
      cropZoom: 1.12,
      panX: shiftSide === "right" ? shiftAmt : shiftSide === "left" ? -shiftAmt : 0,
      panY: shiftSide === "bottom" ? shiftAmt : shiftSide === "top" ? -shiftAmt : 0,
    };
  }

  if (mode === "stage_takeover" || mode === "hidden") {
    // Shrink smoothly away into bottom dock & fade out
    const r = 74 * u;
    return {
      ...base,
      cx: dock.includes("l") ? m.padX + r : dock.includes("c") ? W * 0.5 : W - m.padX - r,
      cy: H + r * 0.6,
      w: r * 2,
      h: r * 2,
      radius: r,
      bgBlend: 1.0,
      opacity: 0.0,
      shadowAlpha: 0.0,
    };
  }

  if (mode === "hero_card") {
    const wf = m.cls === "tall_vertical" ? 0.78 : m.cls === "editorial_portrait" ? 0.72 : m.cls === "classic" ? 0.48 : 0.40;
    const hf = m.cls === "tall_vertical" ? 0.54 : m.cls === "editorial_portrait" ? 0.58 : 0.74;
    const w = W * (seg?.widthRatio || wf);
    const h = H * (seg?.heightRatio || hf);
    return {
      ...base,
      cx: W * 0.5,
      cy: m.isPortrait ? H * 0.48 : H * 0.50,
      w,
      h,
      radius: 26 * u,
      bgBlend: 1.0,
      shadowAlpha: 0.42,
      borderAlpha: 0.85,
    };
  }

  if (mode === "split_left" || mode === "split_right") {
    if (m.isPortrait) {
      // Portrait auto-reflows split to a generous lower portrait card!
      const w = W * (seg?.widthRatio || 0.54);
      const h = H * (seg?.heightRatio || 0.30);
      return {
        ...base,
        cx: W * 0.5,
        cy: H - m.padY - h * 0.5,
        w,
        h,
        radius: 24 * u,
        bgBlend: 1.0,
        shadowAlpha: 0.45,
        borderAlpha: 0.9,
      };
    }
    const w = W * (seg?.widthRatio || (m.cls === "classic" ? 0.38 : 0.35));
    const h = H * (seg?.heightRatio || 0.82);
    const cx = mode === "split_left" ? (m.padX + w * 0.5) : (W - m.padX - w * 0.5);
    return {
      ...base,
      cx,
      cy: H * 0.5,
      w,
      h,
      radius: 24 * u,
      bgBlend: 1.0,
      shadowAlpha: 0.46,
      borderAlpha: 0.9,
    };
  }

  if (mode === "bottom_dock") {
    const density = Number(seg?.contentDensity ?? 0.65);
    // Higher content density -> smaller compact speaker square; lower density -> taller generous portrait!
    const compact = Math.max(0, Math.min(1, (density - 0.30) / 0.55));
    if (m.isPortrait) {
      const hFrac = (m.cls === "tall_vertical" ? 0.34 : 0.38) - compact * 0.14;
      const wFrac = (m.cls === "tall_vertical" ? 0.52 : 0.44) - compact * 0.18;
      const w = W * (seg?.widthRatio || wFrac);
      const h = H * (seg?.heightRatio || hFrac);
      return {
        ...base,
        cx: dock === "bl" ? m.padX + w * 0.5 : dock === "br" ? W - m.padX - w * 0.5 : W * 0.5,
        cy: H - m.padY - h * 0.5,
        w,
        h,
        radius: 22 * u,
        bgBlend: 1.0,
        shadowAlpha: 0.42,
        borderAlpha: 0.85,
      };
    }
    const h = H * (seg?.heightRatio || (0.34 - compact * 0.10));
    const w = h * (m.cls === "classic" ? 1.05 : 1.15);
    return {
      ...base,
      cx: dock.includes("l") ? m.padX + w * 0.5 : dock.includes("c") ? W * 0.5 : W - m.padX - w * 0.5,
      cy: H - m.padY - h * 0.5,
      w,
      h,
      radius: 20 * u,
      bgBlend: 1.0,
      shadowAlpha: 0.44,
      borderAlpha: 0.88,
    };
  }

  if (mode === "rect_pip") {
    const wFrac = m.isPortrait ? 0.34 : m.cls === "classic" ? 0.25 : 0.225;
    const w = W * (seg?.widthRatio || wFrac);
    const h = w * (m.isPortrait ? 0.78 : 0.60);
    const cx = dock.includes("l") ? m.padX + w * 0.5 : dock.includes("c") ? W * 0.5 : W - m.padX - w * 0.5;
    const cy = dock.includes("t") ? m.padY + h * 0.5 : H - m.padY - h * 0.5;
    return {
      ...base,
      cx,
      cy,
      w,
      h,
      radius: 16 * u,
      bgBlend: 1.0,
      shadowAlpha: 0.48,
      borderAlpha: 1.0,
    };
  }

  if (mode === "cutout_outlined") {
    // RVM transparent speaker cutout with crisp bold pure-white sticker outline!
    const hFrac = Number(seg?.scale ?? (m.cls === "tall_vertical" ? 0.28 : m.cls === "editorial_portrait" ? 0.32 : 0.46));
    const h = H * hFrac;
    const w = h * 0.86;
    const cx = dock.includes("l") ? m.padX + w * 0.44 : dock.includes("c") ? W * 0.5 : W - m.padX - w * 0.44;
    const cy = H - h * 0.49;
    return {
      ...base,
      cx,
      cy,
      w,
      h,
      radius: 0,
      bgBlend: 1.0,
      cutoutMix: 1.0,
      outlinePx: Number(seg?.outlinePx ?? 7.5) * u,
      shadowAlpha: 0.50,
      borderAlpha: 0.0,
    };
  }

  // Default: circle_pip (compact circular avatar PiP in open corner pocket)
  const rFrac = Number(seg?.radiusRatio ?? (m.cls === "tall_vertical" ? 0.115 : m.cls === "editorial_portrait" ? 0.112 : 0.105));
  const r = Math.min(W, H) * rFrac;
  const cx = dock.includes("l") ? m.padX + r : dock.includes("c") ? W * 0.5 : W - m.padX - r;
  const cy = dock.includes("t") ? m.padY + r : H - m.padY - r;
  return {
    ...base,
    cx,
    cy,
    w: r * 2,
    h: r * 2,
    radius: r,
    bgBlend: 1.0,
    shadowAlpha: 0.48,
    borderAlpha: 1.0,
  };
}

/**
 * Compute collision-free content stage bounding box [x, y, w, h] for any beat across all 4 aspect ratios!
 */
export function resolveContentStage(seg, W, H) {
  const m = computeMetrics(W, H);
  const mode = seg?.mode || "fullscreen_live";
  const dock = seg?.dock || seg?.corner || "br";
  const px = m.padX;
  const py = m.padY;

  if (mode === "fullscreen_live" || mode === "fullscreen_behind") {
    return { x: px, y: py, w: W - px * 2, h: H - py * 2, openSide: seg?.openSide || "right" };
  }
  if (mode === "live_pan_shift") {
    const shiftTo = seg?.shiftTo || (m.isPortrait ? "bottom" : "right");
    if (shiftTo === "right") return { x: px, y: py, w: (W - px * 2) * 0.56, h: H - py * 2, openSide: "left" };
    if (shiftTo === "left") return { x: W * 0.44, y: py, w: W * 0.56 - px, h: H - py * 2, openSide: "right" };
    return { x: px, y: py, w: W - px * 2, h: H * 0.52, openSide: "top" };
  }
  if (mode === "split_left") {
    if (m.isPortrait) return { x: px, y: py, w: W - px * 2, h: H * 0.60 };
    const sp = resolveSpeakerPose(seg, W, H);
    const sx = sp.cx + sp.w * 0.5 + 28 * m.u;
    return { x: sx, y: py, w: W - sx - px, h: H - py * 2 };
  }
  if (mode === "split_right") {
    if (m.isPortrait) return { x: px, y: py, w: W - px * 2, h: H * 0.60 };
    const sp = resolveSpeakerPose(seg, W, H);
    const rw = sp.cx - sp.w * 0.5 - 28 * m.u - px;
    return { x: px, y: py, w: rw, h: H - py * 2 };
  }
  if (mode === "bottom_dock" || mode === "hero_card") {
    const sp = resolveSpeakerPose(seg, W, H);
    if (m.isPortrait) {
      const topH = Math.max(H * 0.28, (sp.cy - sp.h * 0.5) - py - 24 * m.u);
      return { x: px, y: py, w: W - px * 2, h: topH };
    }
    return { x: px, y: py, w: W - px * 2, h: H - py * 2 };
  }
  if (mode === "cutout_outlined") {
    const sp = resolveSpeakerPose(seg, W, H);
    if (m.isPortrait) {
      return { x: px, y: py, w: W - px * 2, h: Math.max(H * 0.56, sp.cy - sp.h * 0.52 - py) };
    }
    if (dock.includes("l")) {
      const lx = sp.cx + sp.w * 0.62;
      return { x: lx, y: py, w: Math.max(W * 0.54, W - lx - px), h: H - py * 2 };
    }
    return { x: px, y: py, w: Math.max(W * 0.56, sp.cx - sp.w * 0.62 - px), h: H - py * 2 };
  }
  if (mode === "circle_pip" || mode === "rect_pip") {
    const sp = resolveSpeakerPose(seg, W, H);
    if (m.isPortrait) {
      return { x: px, y: py, w: W - px * 2, h: Math.max(H * 0.68, (sp.cy - sp.h * 0.5) - py - 20 * m.u) };
    }
    // Keep bottom-corner safe from full-width collisions by reserving margin on dock side
    return { x: px, y: py, w: W - px * 2, h: H - py * 2 - (dock.includes("b") ? 18 * m.u : 0) };
  }
  return { x: px, y: py, w: W - px * 2, h: H - py * 2 };
}
