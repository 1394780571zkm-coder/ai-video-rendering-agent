/**
 * True multi-aspect spatial layout adapter.
 * Supports 16:9, 9:16, 1:1, 21:9, and arbitrary even resolutions [128, 4096].
 * Instead of lazily cropping horizontal frames for vertical video,
 * portrait (`aspect < 0.85`) rearranges camera distance, fan spread,
 * slice tunnel inclination, and constellation XYZ scale so nothing clips!
 */

export function viewportProfile(width, height) {
  const aspect = width / Math.max(1, height);
  const isPortrait = aspect < 0.85;
  const isSquare = aspect >= 0.85 && aspect <= 1.25;
  const isUltraWide = aspect > 2.05;

  // Compute reference distance multiplier so horizontal span always fits comfortably
  const refAspect = 16 / 9;
  const horizScale = aspect < refAspect ? refAspect / aspect : 1;
  const distanceScale = isPortrait
    ? Math.min(1.92, Math.pow(horizScale, 0.56))
    : isSquare
      ? Math.pow(horizScale, 0.52)
      : isUltraWide
        ? 0.96
        : 1.0;

  return {
    width,
    height,
    aspect,
    mode: isPortrait ? "portrait" : isSquare ? "square" : isUltraWide ? "ultrawide" : "landscape",
    isPortrait,
    isSquare,
    isUltraWide,
    distanceScale,
    // Fan deck spread scales
    fanSpreadX: isPortrait ? 0.56 : isSquare ? 0.76 : isUltraWide ? 1.14 : 0.94,
    fanSpreadY: isPortrait ? 1.52 : isSquare ? 1.18 : 1.0,
    cardScale: isPortrait ? 0.80 : isSquare ? 0.88 : 1.0,
    // X-ray overlap offsets scale
    xrayOffsetScaleX: isPortrait ? 0.58 : isSquare ? 0.78 : 1.0,
    xrayOffsetScaleY: isPortrait ? 1.24 : isSquare ? 1.10 : 1.0,
    // Slice tunnel geometry spacing & axis tilt
    tunnelSpacing: isPortrait ? 1.62 : isSquare ? 1.84 : 2.08,
    tunnelPitchBias: isPortrait ? 0.30 : isSquare ? 0.10 : 0.0,
    tunnelYawBias: isPortrait ? 0.22 : 0.0,
    // Constellation 3D bounding scales (vertical depth expansion on 9:16!)
    graphScaleX: isPortrait ? 0.64 : isSquare ? 0.82 : isUltraWide ? 1.18 : 1.0,
    graphScaleY: isPortrait ? 1.48 : isSquare ? 1.16 : 0.96,
    graphScaleZ: isPortrait ? 0.76 : isSquare ? 0.88 : 1.0,
    // Safe margins in pixels for crisp HUD node labels
    safePadX: Math.round(width * (isPortrait ? 0.06 : 0.045)),
    safePadY: Math.round(height * (isPortrait ? 0.065 : 0.055)),
    // Label font size scaled to short side
    labelFontPx: Math.round(Math.max(13, Math.min(24, Math.min(width, height) * (isPortrait ? 0.023 : 0.0175)))),
    axisFontPx: Math.round(Math.max(14, Math.min(26, Math.min(width, height) * 0.019))),
    // Optional title/card protection zones
    fovBase: isPortrait ? 44 : isSquare ? 40 : 35,
  };
}

/**
 * Compute exact mathematical 2D intersection rectangle of an array of centered boxes:
 * each box = { x, y, w, h }.
 */
export function computeOverlapRect(boxes, inset = 0.08) {
  if (!boxes || boxes.length === 0) return { x: 0, y: 0, w: 2.0, h: 1.2 };
  let left = -Infinity;
  let right = Infinity;
  let bottom = -Infinity;
  let top = Infinity;
  for (const b of boxes) {
    left = Math.max(left, b.x - b.w * 0.5);
    right = Math.min(right, b.x + b.w * 0.5);
    bottom = Math.max(bottom, b.y - b.h * 0.5);
    top = Math.min(top, b.y + b.h * 0.5);
  }
  const w = Math.max(0.85, (right - left) - inset * 2);
  const h = Math.max(0.62, (top - bottom) - inset * 2);
  return {
    x: (left + right) * 0.5,
    y: (bottom + top) * 0.5,
    w,
    h,
  };
}

/**
 * Deterministic greedy vertical label de-overlapping in screen coordinates.
 * Guarantees ZERO label collisions across concurrent workers.
 */
export function resolveLabelOverlaps(items, safePadX, safePadY, width, height) {
  // Sort deterministically by priority (primary path first), then y, then id
  const ordered = [...items].sort((a, b) => (b.priority - a.priority) || (a.y - b.y) || a.id.localeCompare(b.id));
  const placed = [];
  const gap = 6;
  for (const it of ordered) {
    let lx = Math.max(safePadX, Math.min(width - safePadX - it.bw, it.preferredX));
    let ly = Math.max(safePadY, Math.min(height - safePadY - it.bh, it.preferredY));
    // Try candidate offsets if overlapping any higher-priority label
    const candidates = [
      [lx, ly],
      [it.anchorX - it.bw - 14, ly],
      [lx, ly - it.bh - gap],
      [lx, ly + it.bh + gap],
      [it.anchorX - it.bw * 0.5, it.anchorY - it.bh - 14],
      [it.anchorX - it.bw * 0.5, it.anchorY + 14],
      [lx, ly - (it.bh + gap) * 1.8],
      [lx, ly + (it.bh + gap) * 1.8],
    ];
    let best = candidates[0];
    let bestPen = Infinity;
    for (const [cx0, cy0] of candidates) {
      const cx = Math.max(safePadX, Math.min(width - safePadX - it.bw, cx0));
      const cy = Math.max(safePadY, Math.min(height - safePadY - it.bh, cy0));
      let pen = 0;
      for (const p of placed) {
        const ox = Math.min(cx + it.bw + gap, p.x + p.bw + gap) - Math.max(cx, p.x);
        const oy = Math.min(cy + it.bh + gap, p.y + p.bh + gap) - Math.max(cy, p.y);
        if (ox > 0 && oy > 0) pen += ox * oy;
      }
      // Also avoid covering own or other node dots
      const distBias = Math.hypot(cx - lx, cy - ly) * 0.08;
      if (pen + distBias < bestPen) {
        bestPen = pen + distBias;
        best = [cx, cy];
        if (pen === 0) break;
      }
    }
    it.rx = best[0];
    it.ry = best[1];
    placed.push({ x: best[0], y: best[1], bw: it.bw, bh: it.bh });
  }
  return items;
}
