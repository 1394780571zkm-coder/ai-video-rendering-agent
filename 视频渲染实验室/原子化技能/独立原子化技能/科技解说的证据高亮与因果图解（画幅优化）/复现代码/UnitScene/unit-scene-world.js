(() => {
  const clamp = (n) => Math.max(0, Math.min(1, n));
  const mix = (a, b, t) => a + (b - a) * t;
  const out = (p) => 1 - (1 - clamp(p)) ** 3;
  const smooth = (p) => p < .5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (v) => {
    const length = Math.hypot(...v) || 1;
    return v.map(n => n / length);
  };

  function cameraAt(world, time, width, height, controls) {
    const frames = world.camera;
    const next = frames.findIndex(frame => frame.at > time);
    const a = frames[next < 0 ? frames.length - 1 : Math.max(0, next - 1)];
    const b = frames[next < 0 ? frames.length - 1 : next];
    const p = a === b ? 0 : clamp((time - a.at) / (b.at - a.at));
    const t = b.ease === "linear" ? p : smooth(p);
    const position = a.pos.map((x, i) => mix(x, b.pos[i], t));
    const travel = Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
    position[1] += Math.sin(t * Math.PI) * (b.arcLift === false ? 0
      : travel > 18 ? Math.min(7.5, (travel - 14) * .35) : Number(b.arcLift || 0));
    const look = a.look.map((x, i) => mix(x, b.look[i], t));
    const rig = UnitSceneTransform.model({ ...controls, worldScale: 1 / (controls.worldScale ?? 1) }, look);
    const cameraPosition = rig.at(sub(position, look));
    const forward = unit(sub(rig.center, cameraPosition));
    const right = unit(cross(forward, rig.basis[1][1]));
    const up = cross(right, forward);
    const focal = height / (2 * Math.tan(mix(a.fov || 34, b.fov || 34, t) * Math.PI / 360));
    function view(point) {
      const d = sub(point, cameraPosition);
      return [dot(d, right), dot(d, up), dot(d, forward)];
    }
    function screen([x, y, z]) {
      return [width / 2 + focal * x / z, height / 2 - focal * y / z];
    }
    return { view, screen };
  }

  function rounded(w, h, r, centerX = 0, centerY = 0) {
    const points = [];
    for (const [corner, sx, sy] of [[0, 1, 1], [1, -1, 1], [2, -1, -1], [3, 1, -1]]) {
      for (let i = 0; i <= 5; i++) {
        const angle = (corner + i / 5) * Math.PI / 2;
        points.push([centerX + sx * (w / 2 - r) + r * Math.cos(angle), centerY + sy * (h / 2 - r) + r * Math.sin(angle), 0]);
      }
    }
    return points;
  }
  function makeStandee(model, text) {
    const { width: w, height: h, plinth, zOffset } = model;
    const ground = ([x, y]) => [x, .015, y];
    const base = rounded(w + .24, h * .96 - .1, .24).map(ground);
    const shadow = rounded(w + .57, h + .22, .24).map(([x, y]) => [x + .10, .009, y - .13]);
    const dot = Array.from({ length: 20 }, (_, i) => [.11 * Math.cos(i * Math.PI / 10), .018, .11 * Math.sin(i * Math.PI / 10) - zOffset]);
    const stem = [[-.0225, .016, 1.15], [.0225, .016, 1.15], [.0225, .016, -zOffset], [-.0225, .016, -zOffset]];
    const x = (w + .5) / 2, z = (h * .96 + .3) / 2, y = .42;
    const faces = [
      [[[-x, 0, z], [x, 0, z], [x, y, z], [-x, y, z]], "#c7c7c0"],
      [[[-x, 0, -z], [-x, 0, z], [-x, y, z], [-x, y, -z]], "#d0d0c8"],
      [[[x, 0, z], [x, 0, -z], [x, y, -z], [x, y, z]], "#babbb3"],
      [[[-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]], "#f8f8f7"],
    ];
    const ch = Math.round(1024 * h / w);
    const face = rounded(w * .96, h * (1 - 32 / ch), w * 34 / 1024);
    const fromPixel = (x, y) => [(x - 512) * w / 1024, (ch / 2 - y) * h / ch, 0];
    const tags = text.filter(layer => layer.worldText.tag != null).map(layer => {
      const x = 64 + 158 * layer.worldText.tag, y = 306;
      return { layer, points: [[x, y], [x + 132, y], [x + 132, y + 64], [x, y + 64]].map(p => fromPixel(...p)) };
    });
    return { base, shadow, dot, stem, faces: plinth ? faces : [], face, fromPixel, tags };
  }

  function create(meta, layers) {
    const world = meta.world3d;
    const { width, height } = meta;
    const cameraLayer = layers.find(layer => layer.type === "camera");
    const models = layers.filter(layer => layer.type === "model3d").map(layer => {
      const text = layers.filter(item => item.worldText?.model === layer.id);
      return { layer, text, shape: makeStandee(layer.model, text) };
    });
    const buffer = document.createElement("canvas");
    buffer.width = Math.ceil(width / 2);
    buffer.height = Math.ceil(height / 2);
    const surface = buffer.getContext("2d");

    function render(main, time, edits, inspect) {
      const camera = cameraAt(world, time, width, height, { ...cameraLayer, ...edits[cameraLayer?.id] });
      const { track } = world;
      const blur = Math.max(0, ...world.overlays.map(([start, end]) => Math.min(out((time - start) / .32), out((end - time) / .24))));
      const fade = 1 - smooth(clamp((time - world.fade[0]) / (world.fade[1] - world.fade[0])));
      const ctx = blur > .01 ? surface : main;
      ctx.save();
      if (ctx === surface) {
        ctx.resetTransform();
        ctx.clearRect(0, 0, buffer.width, buffer.height);
        ctx.scale(buffer.width / width, buffer.height / height);
      }
      ctx.globalAlpha = fade;
      ctx.lineJoin = "round";
      const near = .4;
      function project(points, closed) {
        const input = points.map(camera.view);
        const clipped = [];
        let a = closed ? input.at(-1) : input[0];
        for (const b of input) {
          if ((a[2] >= near) !== (b[2] >= near)) {
            const t = (near - a[2]) / (b[2] - a[2]);
            clipped.push(a.map((v, i) => mix(v, b[i], t)));
          }
          if (b[2] >= near) clipped.push(b);
          a = b;
        }
        return clipped.map(camera.screen);
      }
      function trace(points, closed) {
        if (points.length < (closed ? 3 : 2)) return false;
        ctx.moveTo(...points[0]);
        for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
        if (closed) ctx.closePath();
        return true;
      }
      function shape(points, fill, stroke, weight) {
        const screen = project(points, true);
        ctx.beginPath();
        if (trace(screen, true)) {
          ctx.fillStyle = fill;
          ctx.fill();
          if (stroke) {
            ctx.strokeStyle = stroke;
            ctx.lineWidth = weight;
            ctx.stroke();
          }
        }
        return screen;
      }
      ctx.beginPath();
      for (let i = -120; i <= 120; i++) {
        trace(project([[i, .004, -120], [i, .004, 120]], false), false);
        trace(project([[-120, .004, i], [120, .004, i]], false), false);
      }
      ctx.lineWidth = .62;
      ctx.strokeStyle = "#e2e2dd";
      ctx.stroke();
      const stops = track.drawStops;
      const end = stops.findIndex(([at]) => at > time);
      const last = stops.at(-1)[1];
      const railEnd = end < 1 ? (end === -1 ? last : stops[0][1])
        : mix(stops[end - 1][1], stops[end][1], out((time - stops[end - 1][0]) / (stops[end][0] - stops[end - 1][0])));
      const rail = (x0, x1, w, y) => [[x0, y, track.z - w], [x1, y, track.z - w], [x1, y, track.z + w], [x0, y, track.z + w]];
      shape(rail(track.startX, railEnd, .03, .012), "#2e9e7e");
      for (const tick of track.ticks) if (tick.x <= railEnd) shape(rail(tick.x - .0275, tick.x + .0275, .21, .014), "#181818");

      const items = [];
      const stages = models.map(model => {
        const rawValue = { ...model.layer, ...edits[model.layer.id] };
        const p = UnitScenePlayer.pose(rawValue, time);
        const value = p.hasWorldKey ? {
          ...rawValue,
          worldX: p.worldX,
          worldY: p.worldY,
          worldZ: p.worldZ,
          worldRotateX: p.worldRotateX,
          worldRotateY: p.worldRotateY,
          worldRotateZ: p.worldRotateZ,
          worldScale: p.worldScale,
        } : rawValue;
        const origin = [model.layer.model.x, 0, track.z + model.layer.model.zOffset];
        const transform = UnitSceneTransform.model(value, origin);
        return { ...model, value, rawValue, origin, transform, depth: camera.view(transform.center)[2] };
      }).sort((a, b) => b.depth - a.depth);
      for (const { layer, text, shape: parts, value, origin, transform } of stages) {
        const model = layer.model;
        const started = model.at + (value.start || 0);
        if (time < Math.max(0, started - .15) || time >= (value.end ?? meta.duration)) continue;
        const { at, center, basis } = transform;
        const base = Math.max(.001, out((time - Math.max(0, started - .15)) / .25));
        const scaleBase = ([x, y, z]) => at([x * base, y, z * base]);
        shape(parts.shadow.map(scaleBase), "#9b9c9333");
        if (model.zOffset < -1.25) {
          shape(parts.dot.map(at), "#181818");
          shape(parts.stem.map(at), "#181818");
        }
        const box = parts.faces.length
          ? parts.faces.flatMap(([points, color]) => shape(points.map(at), color, "#272724", 1))
          : shape(parts.base.map(scaleBase), "#fff", "#181818", 4);
        const p = clamp((time - started) / .42) - 1;
        const angle = Math.PI / 2 * (2.55 * p ** 3 + 1.55 * p ** 2);
        const faceAt = ([x, y]) => at([x, .02 + (model.plinth ? .42 : 0) + Math.cos(angle) * y, model.height * .48 - .15 + Math.sin(angle) * y]);
        const textItems = [];
        if (time > started + .004) {
          box.push(...shape(parts.face.map(faceAt), "#fff", "#181818", 5));
          for (const { layer: child, points } of parts.tags) {
            const label = { ...child, ...edits[child.id] };
            if (time >= (label.start || 0) && time < (label.end ?? meta.duration))
              shape(points.map(faceAt), child.worldText.tag ? "#cdeade" : "#f2f2ef", "#181818", 2);
          }
          const plane = (u, v) => camera.view(faceAt(parts.fromPixel(u, v)));
          const [otl, otr, obl] = [plane(16, 16), plane(1008, 16), plane(16, 128)].map(camera.screen);
          const front = (otr[0] - otl[0]) * (obl[1] - otl[1]) - (otr[1] - otl[1]) * (obl[0] - otl[0]) > 0;
          if (front) for (const child of text) {
            const label = { ...child, ...edits[child.id] };
            if (time < (label.start || 0) || time >= (label.end ?? meta.duration) || !label.text) continue;
            const { u, v } = label.worldText;
            const points = [plane(u, v), plane(u + 100, v), plane(u, v + 100)];
            if (points.some(point => point[2] < near)) continue;
            const [a, b, c] = points.map(camera.screen);
            ctx.save();
            ctx.transform((b[0] - a[0]) / 100, (b[1] - a[1]) / 100, (c[0] - a[0]) / 100, (c[1] - a[1]) / 100, ...a);
            const textPlane = inspect && (ctx === main ? ctx.getTransform() : main.getTransform().multiply(
              new DOMMatrix([(b[0] - a[0]) / 100, (b[1] - a[1]) / 100, (c[0] - a[0]) / 100, (c[1] - a[1]) / 100, ...a])));
            const p = UnitScenePlayer.pose(label, time);
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rotation * Math.PI / 180);
            ctx.scale(p.scale, p.scale);
            ctx.globalAlpha *= p.opacity;
            ctx.fillStyle = label.color || "#111";
            const size = label.fontSize || 56;
            ctx.font = `${label.weight || 400} ${size}px ${label.font || "sans-serif"}`;
            ctx.textBaseline = "top";
            const lines = label.text.split("\n");
            const step = label.lineHeight || size;
            lines.forEach((line, i) => ctx.fillText(line, 0, i * step));
            if (inspect && p.opacity) {
              const matrix = textPlane.translate(p.x, p.y).rotate(p.rotation).scale(p.scale);
              const width = Math.max(1, ...lines.map(line => ctx.measureText(line).width));
              textItems.push({ layer: label, bounds: [0, 0, width, lines.length * step], matrix,
                layerPlaneMatrix: textPlane, opacity: fade * p.opacity });
            }
            ctx.restore();
          }
        }
        if (inspect && box.length) {
          const left = Math.max(0, Math.min(...box.map(p => p[0])));
          const top = Math.max(0, Math.min(...box.map(p => p[1])));
          const right = Math.min(width, Math.max(...box.map(p => p[0])));
          const bottom = Math.min(height, Math.max(...box.map(p => p[1])));
          if (right > left && bottom > top) {
            const screen = main.getTransform();
            const matrix = screen.translate(left, top);
            const point = position => {
              const view = camera.view(position);
              if (view[2] < near) return null;
              const p = screen.transformPoint(new DOMPoint(...camera.screen(view)));
              return [p.x, p.y];
            };
            const o = point(center);
            const gizmo = o ? {
              origin: o,
              worldCenter: center,
              worldOrigin: origin,
              projectWorld: point,
              basis: basis.map(vectors => vectors.map(vector => {
                const tip = point(center.map((n, i) => n + vector[i]));
                return tip ? sub(tip, o) : [0, 0];
              })),
            } : null;
            items.push({ layer: value, bounds: [0, 0, right - left, bottom - top], matrix, opacity: fade, gizmo });
          }
        }
        if (textItems.length) items.push(...textItems);
      }
      ctx.restore();
      if (ctx === surface) {
        main.save();
        main.filter = `blur(${blur * 5.2}px) brightness(${1 - blur * .04})`;
        main.drawImage(buffer, 0, 0, width, height);
        main.restore();
      }
      return items;
    }
    return render;
  }
  globalThis.UnitSceneWorld = { create };
})();
