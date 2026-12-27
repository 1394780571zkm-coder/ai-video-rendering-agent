/**
 * True Multi-Aspect 3D Spatial Layout Engine (128–4096 even pixels)
 * Recomputes real 3D camera distance, horizontal/vertical layout ratios, and HUD safe margins
 * instead of naive center-cropping!
 */
export function viewportProfile(width, height) {
  const aspect = width / Math.max(1, height);
  const isPortrait = aspect < 0.85;
  const isSquare = aspect >= 0.85 && aspect <= 1.2;
  const isUltrawide = aspect > 2.05;

  const refAspect = 16 / 9;
  const distanceScale = isPortrait
    ? Math.min(2.05, Math.pow(refAspect / aspect, 0.56))
    : isSquare
      ? Math.pow(refAspect / aspect, 0.45)
      : isUltrawide
        ? Math.max(0.84, Math.pow(refAspect / aspect, 0.28))
        : 1.0;

  return {
    width,
    height,
    aspect,
    isPortrait,
    isSquare,
    isUltrawide,
    distanceScale,
    // Layout spread factors for true spatial rearrangement
    spreadX: isPortrait ? 0.54 : isSquare ? 0.78 : isUltrawide ? 1.18 : 1.0,
    spreadY: isPortrait ? 1.42 : isSquare ? 1.12 : 1.0,
    cardScale: isPortrait ? 0.86 : isSquare ? 0.94 : 1.0,
    safeMarginX: isPortrait ? 0.065 : 0.045,
    safeMarginY: isPortrait ? 0.065 : 0.055,
    hudScale: Math.min(width, height) / 1080,
  };
}
