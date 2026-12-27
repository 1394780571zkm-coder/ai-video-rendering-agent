/**
 * layout.mjs — True Multi-Aspect-Ratio Spatial Adaptation (16:9, 9:16, 1:1, 21:9, custom 128..4096 even).
 * Never crops horizontal scenes for portrait; genuinely re-layouts orbital coordinates & camera distances.
 */

export function classifyAspect(width, height) {
  const ratio = width / Math.max(1, height);
  if (ratio < 0.78) return "portrait";
  if (ratio < 1.28) return "square";
  if (ratio > 2.05) return "ultrawide";
  return "landscape";
}

/**
 * Compute balanced, asymmetric golden-ratio-inspired 3D ring coordinates for N satellite entities around (0,0,0),
 * adapted cleanly to the target aspect ratio so nothing ever clips screen edges or collides with the central hub.
 */
export function computeSatelliteLayout(count, width, height) {
  const mode = classifyAspect(width, height);
  const n = Math.max(1, count);
  const coords = [];

  // Default 5-entity signature architectural ring (visually balanced asymmetric constellation)
  if (n === 5) {
    if (mode === "portrait") {
      // Portrait 9:16: expand along depth Z (top/bottom in 3/4 view) and pull X tighter!
      return [
        { target: [-1.45, 0, -2.55], hover: [-2.15, 0.85, -3.15], calloutDir: [-1, -1] },
        { target: [1.52, 0, -2.25], hover: [2.25, 0.92, -2.95], calloutDir: [1, -1] },
        { target: [-1.68, 0, 1.35], hover: [-2.45, 0.72, 1.85], calloutDir: [-1, 1] },
        { target: [1.62, 0, 1.25], hover: [2.35, 0.78, 1.75], calloutDir: [1, 1] },
        { target: [0.15, 0, 2.85], hover: [-0.55, 0.65, 3.45], calloutDir: [1, 1] },
      ];
    }
    if (mode === "square") {
      return [
        { target: [-1.95, 0, -1.95], hover: [-2.75, 0.88, -2.45], calloutDir: [-1, -1] },
        { target: [2.05, 0, -1.78], hover: [2.85, 0.95, -2.35], calloutDir: [1, -1] },
        { target: [-2.45, 0, 0.72], hover: [-3.25, 0.76, 1.15], calloutDir: [-1, 1] },
        { target: [2.42, 0, 0.68], hover: [3.22, 0.82, 1.12], calloutDir: [1, 1] },
        { target: [0.35, 0, 2.28], hover: [-0.45, 0.68, 2.88], calloutDir: [1, 1] },
      ];
    }
    // Landscape 16:9 & Ultrawide: spacious horizontal architectural constellation
    const xMult = mode === "ultrawide" ? 1.24 : 1.0;
    return [
      { target: [-1.85 * xMult, 0, -1.75], hover: [-2.75 * xMult, 0.92, -2.25], calloutDir: [-1, -1] }, // back-left
      { target: [2.05 * xMult, 0, -1.62], hover: [2.95 * xMult, 1.02, -2.18], calloutDir: [1, -1] },   // back-right
      { target: [-2.85 * xMult, 0, 0.62], hover: [-3.75 * xMult, 0.78, 1.05], calloutDir: [-1, 1] },   // front-left
      { target: [2.78 * xMult, 0, 0.56], hover: [3.68 * xMult, 0.84, 1.02], calloutDir: [1, 1] },      // front-right
      { target: [0.42 * xMult, 0, 2.15], hover: [-0.48 * xMult, 0.68, 2.75], calloutDir: [1, 1] },     // front-bottom
    ];
  }

  // General N-entity ring distribution
  const rx = mode === "portrait" ? 1.75 : mode === "square" ? 2.35 : mode === "ultrawide" ? 3.45 : 2.85;
  const rz = mode === "portrait" ? 2.75 : mode === "square" ? 2.15 : 1.95;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI * 0.78 + (i / n) * Math.PI * 2;
    const tx = Math.cos(a) * rx;
    const tz = Math.sin(a) * rz;
    coords.push({
      target: [tx, 0, tz],
      hover: [tx * 1.32, 0.75 + (i % 3) * 0.14, tz * 1.25],
      calloutDir: [tx >= 0 ? 1 : -1, tz >= 0 ? 1 : -1],
    });
  }
  return coords;
}

export function cameraDistanceFactor(width, height) {
  const mode = classifyAspect(width, height);
  if (mode === "portrait") return 1.48;
  if (mode === "square") return 1.18;
  if (mode === "ultrawide") return 0.92;
  return 1.0;
}
