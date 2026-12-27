const clamp = value => Math.max(0, Math.min(1, value));
export const progress = (time, start, end) => clamp((time - start) / (end - start));

export function ringProgress(u) {
  const phase = progress(u, .085, .34);
  return phase * phase * (2.6 - 1.6 * phase);
}

export const paperIgnition = .025;
export const paperWaveDuration = .17;
export const paperWaveRadius = 13;
export const paperWave = u => progress(u, paperIgnition, paperIgnition + paperWaveDuration);
export const paperFront = u => paperWaveRadius * (1 - (1 - paperWave(u)) ** 1.65);

export function columnProgress(u, lag = 0) {
  const p = progress(u, .35 + lag, .58 + lag);
  const peak = .74;
  // The join has the same velocity on both sides. Most height arrives during the late rush.
  return p < peak ? p * p / peak : 1 - (1 - p) ** 2 / (1 - peak);
}

export function centeredCells(count, spacing) {
  const cells = [];
  // Collect equal-distance groups of four so complete groups balance in every quadrant.
  const quarter = [];
  const edge = Math.ceil(Math.sqrt(count / 4)) + 2;
  for (let x = 1; x <= edge; x++) {
    for (let z = 1; z <= edge; z++) {
      if (x === 1 && z === 1) continue;
      quarter.push([x, z]);
    }
  }
  quarter.sort(([ax, az], [bx, bz]) => Math.max(ax, az) - Math.max(bx, bz)
    || ax * ax + az * az - bx * bx - bz * bz || ax - bx);
  for (const [x, z] of quarter) {
    const a = (x - .5) * spacing;
    const b = (z - .5) * spacing;
    for (const cell of [[a, b], [-a, -b], [-a, b], [a, -b]]) {
      if (cells.length === count) return cells;
      cells.push(cell);
    }
  }
  return cells;
}
