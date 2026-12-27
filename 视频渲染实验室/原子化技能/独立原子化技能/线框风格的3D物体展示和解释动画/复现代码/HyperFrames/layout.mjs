/**
 * layout.mjs — Multi-aspect responsive layout & 3D-to-2D screen projection solver.
 * Supports 16:9, 9:16, 1:1, ultra-wide, and any even dimensions 128–4096px.
 * Portrait (aspect < 0.84) adapts distance, callout placement, and triptych stacking
 * rather than crudely cropping a landscape render!
 */
import * as T from "./assets/vendor/three/three.module.min.js";

const _tmpV = new T.Vector3();

export function viewportProfile(width, height) {
  const aspect = width / height;
  const isPortrait = aspect < 0.84;
  const isSquare = aspect >= 0.84 && aspect <= 1.18;
  const isUltraWide = aspect > 2.05;
  const distanceScale = isPortrait
    ? 1.52 / Math.max(0.46, aspect) * 0.56 + 0.62
    : isSquare
      ? 1.22
      : isUltraWide
        ? 0.92
        : 1.0;
  const fovAdjust = isPortrait ? 4.5 : isSquare ? 2.0 : isUltraWide ? -3.0 : 0;
  const minDim = Math.min(width, height);
  const hudScale = minDim / 1080;
  const marginX = Math.round(width * (isPortrait ? 0.06 : 0.055));
  const marginY = Math.round(height * (isPortrait ? 0.055 : 0.06));

  return {
    width,
    height,
    aspect,
    mode: isPortrait ? "portrait" : isSquare ? "square" : isUltraWide ? "ultrawide" : "landscape",
    isPortrait,
    isSquare,
    isUltraWide,
    distanceScale,
    fovAdjust,
    hudScale,
    marginX,
    marginY,
    /** Ideal full-screen document card dimensions in pixels */
    cardFramePx: isPortrait
      ? { w: width * 0.90, h: width * 0.90 * 0.72 }
      : isSquare
        ? { w: width * 0.84, h: width * 0.84 * 0.66 }
        : { w: Math.min(width * 0.76, height * 0.76 * 1.54), h: Math.min(height * 0.76, width * 0.76 / 1.54) },
  };
}

/** Project a 3D world point (Vector3 or [x,y,z]) to 2D canvas pixel coordinates. */
export function projectWorld(pt, camera, width, height) {
  if (Array.isArray(pt)) _tmpV.set(pt[0], pt[1], pt[2]);
  else _tmpV.copy(pt);
  _tmpV.project(camera);
  return {
    x: (_tmpV.x * 0.5 + 0.5) * width,
    y: (-_tmpV.y * 0.5 + 0.5) * height,
    z: _tmpV.z,
    visible: _tmpV.z >= -1 && _tmpV.z <= 1,
  };
}

/** Compute default callout screen anchor positions outside the central protected zone. */
export function defaultCalloutAnchors(vp, count = 3) {
  const { width: W, height: H, isPortrait } = vp;
  if (isPortrait) {
    if (count === 2) return [[W * 0.50, H * 0.16], [W * 0.50, H * 0.82]];
    return [
      [W * 0.50, H * 0.14],
      [W * 0.25, H * 0.25],
      [W * 0.75, H * 0.25],
      [W * 0.50, H * 0.84],
    ].slice(0, count);
  }
  if (count === 1) return [[W * 0.79, H * 0.36]];
  if (count === 2) return [[W * 0.17, H * 0.48], [W * 0.83, H * 0.42]];
  if (count === 3) {
    // Classic U01 isosceles triangle enclosure around hero pedestal
    return [
      [W * 0.165, H * 0.585],
      [W * 0.500, H * 0.148],
      [W * 0.835, H * 0.445],
    ];
  }
  return [
    [W * 0.165, H * 0.32],
    [W * 0.835, H * 0.32],
    [W * 0.165, H * 0.67],
    [W * 0.835, H * 0.67],
  ].slice(0, count);
}

/** Clamp a floating label rect strictly within frame safe margins. */
export function clampRectToSafe(x, y, w, h, vp) {
  const minX = vp.marginX * 0.55;
  const maxX = vp.width - vp.marginX * 0.55 - w;
  const minY = vp.marginY * 0.55;
  const maxY = vp.height - vp.marginY * 0.55 - h;
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}
