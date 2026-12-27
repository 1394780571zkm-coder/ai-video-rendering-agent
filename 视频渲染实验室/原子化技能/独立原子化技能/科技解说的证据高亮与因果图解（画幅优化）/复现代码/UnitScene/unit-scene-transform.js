(() => {
  const axes = ["X", "Y", "Z"];
  const radians = Math.PI / 180;
  const position = (value) => axes.map(axis => value["world" + axis] ?? 0);
  const pivot = (value) => axes.map(axis => value["worldPivot" + axis] ?? 0);
  const scale = (value) => axes.map(axis => (value.worldScale ?? 1) * (value["worldScale" + axis] ?? 1));
  const dot = (row, v) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2];
  const apply = (matrix, vector) => matrix.map(row => dot(row, vector));
  const columns = (matrix) => axes.map((_, i) => matrix.map(row => row[i]));
  function rotation(value) {
    const [x, y, z] = axes.map(axis => (value["worldRotate" + axis] ?? 0) * radians);
    const [a, b, c] = [Math.cos(x), Math.cos(y), Math.cos(z)];
    const [d, e, f] = [Math.sin(x), Math.sin(y), Math.sin(z)];
    return [
      [c * b, c * e * d - f * a, c * e * a + f * d],
      [f * b, f * e * d + c * a, f * e * a - c * d],
      [-e, b * d, b * a],
    ];
  }
  const identity = rotation({});
  const rotateVector = (vector, axis, degrees) => apply(rotation({ ["worldRotate" + axis]: degrees }), vector);
  function rotate(value, axis, delta, local) {
    const current = rotation(value);
    const change = rotation({ ["worldRotate" + axis]: delta });
    const [left, right] = local ? [current, change] : [change, current];
    const vectors = columns(right);
    const m = left.map(row => vectors.map(vector => dot(row, vector)));
    const y = Math.asin(Math.max(-1, Math.min(1, -m[2][0])));
    const regular = Math.abs(Math.cos(y)) > 1e-6;
    const x = regular ? Math.atan2(m[2][1], m[2][2]) : 0;
    const z = regular ? Math.atan2(m[1][0], m[0][0]) : Math.atan2(-m[0][1], m[1][1]);
    return { worldRotateX: x / radians, worldRotateY: y / radians, worldRotateZ: z / radians };
  }
  function model(value, origin) {
    const p = pivot(value), t = position(value), s = scale(value), r = rotation(value);
    const center = origin.map((n, i) => n + t[i] + p[i]);
    return {
      center,
      at: point => apply(r, point.map((n, i) => (n - p[i]) * s[i])).map((n, i) => center[i] + n),
      basis: [columns(identity), columns(r)],
    };
  }
  function plane(value, width, height) {
    const t = position(value), s = scale(value), r = rotation(value);
    const x = value.worldPivotX ?? width / 2, y = value.worldPivotY ?? -height / 2;
    const focal = Math.max(width, height);
    const depth = focal / Math.max(focal * .12, focal - t[2]);
    return {
      x: x + t[0],
      y: -y - t[1],
      matrix: [r[0][0] * s[0] * depth, -r[1][0] * s[0] * depth,
        -r[0][1] * s[1] * depth, r[1][1] * s[1] * depth],
      pivotX: x,
      pivotY: -y,
      basis: [columns(identity), columns(r)].map(vectors => vectors.map(([vx, vy]) => [vx, -vy])),
    };
  }
  globalThis.UnitSceneTransform = { axes, columns, rotation, rotate, rotateVector, model, plane };
})();
