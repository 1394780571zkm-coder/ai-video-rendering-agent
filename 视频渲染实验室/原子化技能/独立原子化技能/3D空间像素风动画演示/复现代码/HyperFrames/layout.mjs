export function viewportProfile(width, height) {
  const aspect = width / height;
  const shortSide = Math.min(width, height);
  const narrow = aspect < .84;
  return {
    aspect, narrow, shortSide,
    distanceScale: Math.max(1, .88 / aspect, 1 + (1.28 - aspect) * .26),
    pair: narrow ? "depth" : "across",
    fieldWidthScale: Math.min(2.2, 1 + Math.max(0, aspect - 16 / 9) * 1.8),
  };
}

export function pairPositions(layout, yaw) {
  if (layout === "across") {
    return [[-2.5 * Math.cos(yaw), 0, 2.5 * Math.sin(yaw)], [2.5 * Math.cos(yaw), 0, -2.5 * Math.sin(yaw)]];
  }
  // In portrait: near/lower first, far/higher second. These are world coordinates.
  const forwardX = Math.sin(yaw);
  const forwardZ = Math.cos(yaw);
  return [[1.9 * forwardX - 1.2 * forwardZ, 0, 1.9 * forwardZ + 1.2 * forwardX],
    [-2.24 * forwardX + 1.24 * forwardZ, 1.62, -2.24 * forwardZ - 1.24 * forwardX]];
}

export function companionPosition(index, narrow) {
  const side = index === 0 ? 1 : -1;
  return narrow ? [side * .91, 0, 2.80 - index * .66] : [side * (3.1 + .13 * index), 0, -.58 + index * 1.26];
}

export function dropPose(u, start, height) {
  const phase = Math.max(0, (u - start) / .23);
  if (phase < .56) return { y: height * (1 - (phase / .56) ** 2), flatten: 0,
    tilt: -.57 * (1 - phase / .56), visible: phase > 0 };
  const elapsed = phase - .56;
  const bounce = elapsed < .35 ? Math.sin(Math.PI * elapsed / .35) * Math.exp(-elapsed * 6) : 0;
  const weight = 1 - Math.min(elapsed / .21, 1);
  return { y: height * .12 * bounce, flatten: .9 * weight * weight, tilt: .37 * bounce, visible: true };
}
