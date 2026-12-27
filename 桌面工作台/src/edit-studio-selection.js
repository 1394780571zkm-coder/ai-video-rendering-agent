(() => {
  const pickAlpha = 0.06;
  const types = { camera: "镜头", image: "图片", rect: "色块", path: "矢量", text: "文字", model3d: "三维物体" };
  const point = (m, x, y) => m.transformPoint({ x, y });
  Studio.sceneIsShadow = (l) =>
    l.type !== "model3d" && (l.role === "shadow" ||
    /(?:^|[_-])shadow(?:$|[_-])/i.test(l.id) ||
    /^(阴影|投影)$|(?:阴影|投影)层$/.test(l.name || ""));
    const motionCache = new WeakMap();
  function hasMotion(layer, seconds) {
    const t = Math.max(0, seconds - (layer.start || 0)) * (layer.speed ?? 1);
    if (layer.frames?.length > 1 && t * (layer.fps || 30) < layer.frames.length - 1) return true;
    const keys = layer.keys;
    if (!keys?.length) return false;
    if (!motionCache.has(keys)) {
      const prev = {
        x: 0, y: 0, scale: 1, rotation: 0, opacity: 1,
        worldX: 0, worldY: 0, worldZ: 0, worldRotateX: 0, worldRotateY: 0, worldRotateZ: 0, worldScale: 1,
      };
      let end = 0;
      for (const k of keys)
        for (const prop of Object.keys(prev)) {
          if (k[prop] == null) continue;
          if (k[prop] !== prev[prop]) end = k.t;
          prev[prop] = k[prop];
        }
      motionCache.set(keys, end);
    }
    return t < motionCache.get(keys) || keys.length > 1;
  }
  Studio.sceneHasMotion = hasMotion;
  function sceneSelection(ctx, form, changed, paint, picked) {
    const { canvas, panel } = ctx;
    const groupName = (l) => UnitScenePlayer.groupName(l, ctx.data.scene, ctx.seconds);
    const root = document.createElement("div");
    root.className = "scene-direct";
    const box = document.createElement('div');
    box.className = 'scene-pick-box';
    box.hidden = true;
    root.append(box);
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
      const handle = document.createElement('i');
      handle.dataset.corner = corner;
      box.append(handle);
    }
    const svgNS = "http://www.w3.org/2000/svg";
    const pathOverlay = document.createElementNS(svgNS, "svg");
    pathOverlay.classList.add("scene-motion-overlay");
    pathOverlay.setAttribute("aria-hidden", "true");
    pathOverlay.setAttribute("hidden", "");
    root.append(pathOverlay);
    const gizmo = document.createElementNS(svgNS, "svg");
    gizmo.classList.add("scene-gizmo");
    gizmo.setAttribute("aria-hidden", "true");
    gizmo.setAttribute("hidden", "");
    gizmo.innerHTML = UnitSceneTransform.axes.map(axis => `<g data-gizmo-axis="${axis}">
      <path class="scene-axis-hit"></path><path class="scene-axis-mark"></path>
      <circle r="9"></circle><text text-anchor="middle" dominant-baseline="central">${axis}</text>
    </g>`).join("");
    root.append(gizmo);
    canvas.after(root);
    const selectField = panel.querySelector('select');
    const components = new Map();
    const masks = new WeakMap(),
      paths = new Map();
    let items = [],
      camera,
      cameraLayer,
      drag,
      displayedGizmo,
      listKey,
      ratio,
      ox,
      oy;
    function pathBounds(d) {
      if (!paths.has(d)) {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        const path = document.createElementNS(svg.namespaceURI, "path");
        path.setAttribute("d", d);
        svg.style.cssText = "position:absolute;width:0;height:0;visibility:hidden";
        svg.append(path);
        document.body.append(svg);
        const { x, y, width, height } = path.getBBox();
        svg.remove();
        paths.set(d, [x, y, width, height]);
      }
      return paths.get(d);
    }
    function mask(image) {
      if (!masks.has(image)) {
        const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
        const w = Math.max(1, Math.ceil(image.naturalWidth * scale)),
          h = Math.max(1, Math.ceil(image.naturalHeight * scale));
        const c = new OffscreenCanvas(w, h).getContext("2d");
        c.drawImage(image, 0, 0, w, h);
        const bytes = c.getImageData(0, 0, w, h).data;
        let peak = 0;
        let left = w,
          top = h,
          right = 0,
          bottom = 0;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const a = bytes[4 * (y * w + x) + 3];
            peak = Math.max(peak, a);
            if (a >= 255 * pickAlpha) {
              left = Math.min(left, x);
              right = Math.max(right, x + 1);
              top = Math.min(top, y);
              bottom = Math.max(bottom, y + 1);
            }
          }
        }
        masks.set(image, {
          peak: peak / 255,
          crop: right > left ? [left / w, top / h, right / w, bottom / h] : [0, 0, 1, 1],
          sample: (u, v) => bytes[4 * (Math.floor(v * h) * w + Math.floor(u * w)) + 3] / 255,
        });
      }
      return masks.get(image);
    }
    function alpha(item, x, y) {
      const p = point(item.inverse, x, y),
        [l, t, w, h] = item.bounds;
      const u = (p.x - l) / w,
        v = (p.y - t) / h;
      if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return 0;
      if (item.path && !hitContext.isPointInPath(item.path, p.x, p.y)) return 0;
      return item.opacity * (item.sample ? item.sample(u, v) : 1);
    }
    const hitContext = new OffscreenCanvas(1, 1).getContext("2d");
    const glyphKey = g => g.id + ":" + g.index;
    const members = () => ctx.glyphSelection
      ? items.filter(i => i.glyph && ctx.glyphSelection.includes(glyphKey(i.glyph)))
      : items.filter(i => ctx.group?.includes(i.layer.id));
    function selectGlyphs(hits) {
      const ids = [...new Set(hits.map(item => componentId(item.layer)))];
      ctx.glyphSelection = hits.map(item => glyphKey(item.glyph));
      select(ids, true);
    }
    function clearGlyphs() {
      if (!ctx.glyphSelection) return;
      ctx.glyphSelection = null;
      select(ctx.selectionIds, true);
    }
    // All offsets are relative to the untouched text baseline, including on repeated pointer moves.
    function glyphSnapshot() {
      const flows = new Map();
      const blocks = UnitScenePlayer.textBlocks(ctx.data.scene);
      return members().map(({glyph, matrix}) => {
        const {id, index} = glyph;
        if (!flows.has(id)) flows.set(id, UnitScenePlayer.textFlow(blocks.get(id), ctx.edits));
        return { glyph, style: flows.get(id)[index], flow: flows.get(id), origin: point(matrix,0,0) };
      });
    }
    function transformGlyphs(snapshot, anchor, factor, dx = 0, dy = 0, color) {
      const changes = new Map();
      for (const {glyph, style, flow, origin} of snapshot) {
        if (!style) continue;
        const {id,index} = glyph;
        if (!changes.has(id)) changes.set(id, flow.slice());
        const next = changes.get(id)[index] = {...style};
        if (color) next.color = color + glyph.color.slice(7);
        else {
          const inv = glyph.parent.inverse();
          const x = dx + (origin.x-anchor.x)*(factor-1);
          const y = dy + (origin.y-anchor.y)*(factor-1);
          next.x = (style.x||0) + inv.a*x + inv.c*y;
          next.y = (style.y||0) + inv.b*x + inv.d*y;
          next.scale = (style.scale ?? 1)*factor;
        }
      }
      for (const [id, flow] of changes) (ctx.edits[id] ||= {}).textFlow = flow;
    }
    function bounds(group) {
      return {
        left: Math.min(...group.map((i) => i.left)),
        right: Math.max(...group.map((i) => i.right)),
        top: Math.min(...group.map((i) => i.top)),
        bottom: Math.max(...group.map((i) => i.bottom)),
      };
    }
    const marquee = document.createElement("div");
    marquee.className = "scene-marquee";
    marquee.hidden = true;
    root.append(marquee);
    let detailLayers = false;
    // A compact icon stays a single target even if it was exported as several paths.
    function atomic(layer) {
      const name = groupName(layer);
      if (layer.type === "text") return false;
      if (layer.atomicUI) return true;
      if (!name) return false;
      const group = items.filter(i => groupName(i.layer) === name);
      if (group.some(i => i.layer.atomicUI)) return true;
      if (!group.length || group.some(i => i.glyph || i.layer.type === "model3d")) return false;
      const r = bounds(group);
      return Math.max(r.right-r.left,r.bottom-r.top) <= Math.min(canvas.width,canvas.height)*.1;
    }
    function isIcon() {
      const layer = components.get(ctx.selected)?.layer;
      return Boolean(layer && ctx.selectionIds?.length === 1 && atomic(layer));
    }
    const split = layer => (ctx.pickLayers || detailLayers) && !atomic(layer);
    const componentId = (layer) => !split(layer) && groupName(layer)
      ? UnitScenePlayer.groupAnchor(groupName(layer), ctx.data.scene).id : layer.id;
    const selectedComponents = () => (ctx.selectionIds || []).map(id => components.get(id)).filter(Boolean);
    const layerMembers = (component) => items.filter(item => component.ids.includes(item.layer.id));
    function spatialAnchor() {
      if (isIcon() || ctx.selectionIds?.length !== 1) return null;
      const component = components.get(ctx.selected);
      const layer = component?.layer;
      if (!layer) return null;
      if (component.name) return UnitScenePlayer.spatialGroup(component.name, ctx.data.scene);
      if (layer.type === "model3d" || (layer.type === "camera" && ctx.data.scene[0].world3d)) return layer;
      return UnitScenePlayer.isSpatialScene(ctx.data.scene) && !layer.worldText && layer.type !== "camera" ? layer : null;
    }
    const storesOnLayer = (component) => !component.name && !["model3d", "camera"].includes(component.layer.type);
    const editingMatrix = (component) => storesOnLayer(component) ? layerMembers(component)[0]?.layerPlaneMatrix || camera : layerMembers(component)[0]?.layoutMatrix || camera;
    function spatialPivot(component = components.get(ctx.selected)) {
      const anchor = component?.layer;
      if (!anchor || ["model3d", "camera"].includes(anchor.type)) return [0, 0, 0];
      const group = layerMembers(component);
      const matrix = editingMatrix(component);
      if (!matrix || !group.length) return [canvas.width / 2, -canvas.height / 2, 0];
      const rect = bounds(group);
      const p = point(matrix.inverse(), (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
      return [p.x, -p.y, 0];
    }
    function valuesFor(component) {
      const anchor = component.layer;
      const merged = { ...anchor, ...ctx.edits[anchor.id] };
      const value = storesOnLayer(component) ? { ...merged.layerTransform } : merged;
      if (anchor.type !== "model3d" && anchor.type !== "camera") {
        const [x, y] = spatialPivot(component);
        value.worldPivotX ??= x;
        value.worldPivotY ??= y;
      }
      return value;
    }
    function batchMembers() {
      const selected = selectedComponents();
      const nativeIds = new Set(selected.filter(({ layer }) => layer.type === "model3d").map(({ layer }) => layer.id));
      const targets = new Map();
      for (const component of selected) {
        const { layer, name } = component;
        if (layer.type === "camera") continue;
        if (name && !UnitScenePlayer.spatialGroup(name, ctx.data.scene)) {
          for (const member of ctx.data.scene.filter(layer => component.ids.includes(layer.id))) {
            if (!member.worldText) targets.set(member.id, { layer: member, name: "", ids: [member.id] });
          }
        } else if (!nativeIds.has(layer.worldText?.model)) targets.set(layer.id, component);
      }
      return [...targets.values()].map(component => {
        const group = layerMembers(component);
        const native = group.find(item => item.gizmo)?.gizmo;
        const text = component.layer.worldText ? group[0] : null;
        return { component, value: valuesFor(component), matrix: editingMatrix(component), native, text };
      }).filter(entry => !(entry.component.layer.worldText && !entry.text) && !(entry.component.layer.type === 'model3d' && !entry.native));
    }
    function batchGeometry(batch, group) {
      const rect = bounds(group);
      const origin = [(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2];
      const native = batch.filter(item => item.native);
      if (native.length === batch.length) {
        const mean = array => array[0].map((_, i) => array.reduce((sum, value) => sum + value[i], 0) / array.length);
        const worldCenter = mean(native.map(item => item.native.worldCenter));
        const directions = UnitSceneTransform.axes.map((_, i) => mean(native.map(item => item.native.basis[0][i])));
        return { origin, basis: [directions, directions], worldCenter };
      }
      const directions = [[camera?.a ?? 1, camera?.b ?? 0], [-(camera?.c ?? 0), -(camera?.d ?? 1)], [0, 0]];
      return { origin, basis: [directions, directions] };
    }
    function refreshGizmo() {
      if (ctx.glyphSelection) {
        displayedGizmo = null;
        gizmo.setAttribute("hidden", "");
        box.classList.remove("is-spatial");
        return;
      }
      const batch = ctx.selectionIds?.length > 1 ? batchMembers() : [];
      const component = components.get(ctx.selected);
      const anchor = spatialAnchor();
      const group = members();
      const mode = (batch.length && ctx.spatialMode === "pivot" ? "move" : ctx.spatialMode) || "move";
      const isCamera = anchor?.type === "camera";
      const native = anchor?.type === "model3d" || isCamera;
      const local = !batch.length && (mode === "scale" || (mode !== "pivot" && ctx.spatialSpace === "local"));
      const value = anchor && valuesFor(component);
      let geometry = batch.length && group.length ? batchGeometry(batch, group) : group.find(item => item.gizmo)?.gizmo;
      if (isCamera) {
        const unit = canvas.width / 18;
        const directions = [[unit, 0], [0, -unit], [-unit * .7, unit * .7]];
        geometry = { origin: [canvas.width / 2, canvas.height / 2], basis: [directions, directions] };
      }
      if (!native && anchor && group.length && camera) {
        const plane = UnitSceneTransform.plane(value, canvas.width, canvas.height);
        const matrix = editingMatrix(component);
        const p = point(matrix, plane.x, plane.y);
        geometry = { origin: [p.x, p.y], basis: plane.basis.map(axes =>
          axes.map(([x, y]) => [matrix.a * x + matrix.c * y, matrix.b * x + matrix.d * y])) };
      }
      displayedGizmo = null;
      gizmo.toggleAttribute("hidden", !geometry || (!anchor && !batch.length));
      box.classList.toggle("is-spatial", Boolean(anchor || batch.length));
      if (!geometry || (!anchor && !batch.length)) return;
      const [x, y] = geometry.origin.map((n, i) => (i ? oy : ox) + ratio * n);
      const fallback = [[1, 0], [0, -1], [-.67, .74]];
      const basis = geometry.basis[Number(local)].map((v, i) => {
        const length = Math.hypot(...v);
        return length > .03 ? v : fallback[i].map(n => n * (native || geometry.worldCenter ? 80 : 1));
      });
      displayedGizmo = { component, anchor, value, geometry, basis, mode, local, native, batch };
      [...gizmo.children].forEach((handle, i) => {
        const show = isCamera && mode === "scale" ? i === 2 :
          native || (batch.length && batch.some(item => item.component.layer.type === "model3d")) ||
          i !== 2 || (mode !== "pivot" && mode !== "scale");
        handle.toggleAttribute("hidden", !show);
        const length = Math.hypot(...basis[i]);
        const [dx, dy] = basis[i].map(n => n / length * 58);
        const ring = [[-36, -28, 44, 23], [-23, 38, 36, -38], [42, 30, -43, -30]][i];
        const [sx, sy, ex, ey] = ring;
        const angle = [36, -48, 0][i];
        const path = mode === "rotate"
          ? `M ${x + sx} ${y + sy} A 50 ${i === 2 ? 50 : 31} ${angle} 0 1 ${x + ex} ${y + ey}`
          : `M ${x} ${y} L ${x + dx} ${y + dy}`;
        for (const line of handle.querySelectorAll("path")) line.setAttribute("d", path);
        const px = x + (mode === "rotate" ? ex : dx), py = y + (mode === "rotate" ? ey : dy);
        handle.querySelector("circle").setAttribute("transform", `translate(${px} ${py})`);
        handle.querySelector("text").setAttribute("transform", `translate(${px} ${py})`);
      });
    }
    function drawCorrection(layer, component, field) {
      const path = layer[field], group = members(), rect = bounds(group);
      const matrix = group[0].layoutMatrix || camera;
      const center = point(matrix.inverse(), (rect.left+rect.right)/2, (rect.top+rect.bottom)/2);
      const now = UnitScenePlayer.pose(layer,ctx.seconds);
      const offset = UnitScenePlayer.pathOffset(layer.groupPath,ctx.seconds);
      const gizmo = group.find(i => i.gizmo)?.gizmo;
      const project = time => {
        const sec = field === "groupPath" ? time : (layer.start||0)+time/(layer.speed||1);
        const p = UnitScenePlayer.pose(layer,sec);
        if (field === "worldPath") {
          if (gizmo?.projectWorld) {
            const pos = gizmo.projectWorld(gizmo.worldOrigin.map((v,i) => {
              const axis = UnitSceneTransform.axes[i];
              return v+p["world"+axis]+(layer["worldPivot"+axis]||0);
            }));
            return pos && { x:pos[0], y:pos[1] };
          }
          return point(matrix,center.x+p.worldX-now.worldX,center.y-p.worldY+now.worldY);
        }
        const d = UnitScenePlayer.pathOffset(layer.groupPath,sec);
        return point(matrix,center.x+(p.x-now.x)*(layer.groupScale??1)*(layer.groupWidth??1)+d.x-offset.x,
          center.y+(p.y-now.y)*(layer.groupScale??1)+d.y-offset.y);
      };
      const coords = p => [ox+ratio*p.x,oy+ratio*p.y].map(n=>n.toFixed(1)).join(" ");
      const times = new Set(path.map(p=>p.t));
      for (let i=1;i<64;i++) times.add(path[0].t + (path.at(-1).t-path[0].t)*i/64);
      const points = [...times].sort((a,b)=>a-b).map(project).filter(Boolean);
      if (!points.length) return;
      pathOverlay.removeAttribute("hidden");
      const line = document.createElementNS(svgNS,"path");
      line.setAttribute("class","scene-path-line");
      line.setAttribute("d","M "+points.map(coords).join(" L "));
      pathOverlay.append(line);
      path.forEach((key,i) => {
        const pos = project(key.t);
        if (!pos) return;
        const g = document.createElementNS(svgNS,"g");
        g.setAttribute("class","scene-path-node");
        g.dataset.pathKeyIndex = String(i);
        g.dataset.pathField = field;
        g.dataset.pathKind = field !== "worldPath" ? "flat2d" : gizmo ? "world3d" : "plane3d";
        g.setAttribute("transform","translate("+coords(pos)+")");
        const circle = document.createElementNS(svgNS,"circle");
        circle.setAttribute("r","5");
        g.append(circle);
        pathOverlay.append(g);
      });
    }
    function refreshMotionPath() {
      pathOverlay.replaceChildren();
      if (ctx.moveMode === "all" || ctx.glyphSelection || !ratio || ctx.selectionIds?.length !== 1) {
        pathOverlay.setAttribute("hidden", "");
        return;
      }
      const component = components.get(ctx.selected);
      const anchorLayer = component?.layer;
      if (!anchorLayer || anchorLayer.type === "camera") {
        pathOverlay.setAttribute("hidden", "");
        return;
      }
      const merged = { ...anchorLayer, ...ctx.edits[anchorLayer.id] };
      const correction = ["worldPath","groupPath","movePath"].find(field => merged[field]?.length);
      if (correction && members().length) {
        drawCorrection(merged, component, correction);
        return;
      }
      const keys = merged.keys;
      if (!Array.isArray(keys) || keys.length < 2 || keys.length > 16 ||
          (!UnitScenePlayer.motionRange(merged) && !UnitScenePlayer.motionRange(merged,true))) {
        pathOverlay.setAttribute("hidden", "");
        return;
      }
      const group = members();
      const nativeGizmo = group.find(item => item.gizmo)?.gizmo;
      const spatial = spatialAnchor();
      const value = spatial ? valuesFor(component) : merged;
      const waypoints = [];
      if (nativeGizmo?.projectWorld && nativeGizmo.worldOrigin) {
        const baseX = merged.worldX || 0, baseY = merged.worldY || 0, baseZ = merged.worldZ || 0;
        const pivX = merged.worldPivotX || 0, pivY = merged.worldPivotY || 0, pivZ = merged.worldPivotZ || 0;
        keys.forEach((k, idx) => {
          const wp = nativeGizmo.projectWorld([
            nativeGizmo.worldOrigin[0] + baseX + (k.worldX ?? 0) + pivX,
            nativeGizmo.worldOrigin[1] + baseY + (k.worldY ?? 0) + pivY,
            nativeGizmo.worldOrigin[2] + baseZ + (k.worldZ ?? 0) + pivZ,
          ]);
          if (wp) waypoints.push({ idx, k, sx: ox + ratio * wp[0], sy: oy + ratio * wp[1], kind: "world3d" });
        });
      } else if (spatial && camera && keys.some(k => k.worldX != null || k.worldY != null || k.worldZ != null)) {
        const matrix = editingMatrix(component);
        keys.forEach((k, idx) => {
          const pl = UnitSceneTransform.plane({
            ...value,
            worldX: (value.worldX || 0) + (k.worldX ?? 0),
            worldY: (value.worldY || 0) + (k.worldY ?? 0),
            worldZ: (value.worldZ || 0) + (k.worldZ ?? 0),
          }, canvas.width, canvas.height);
          const p = point(matrix, pl.x, pl.y);
          waypoints.push({ idx, k, sx: ox + ratio * p.x, sy: oy + ratio * p.y, kind: "plane3d" });
        });
      } else if (group.length && camera) {
        const rect = bounds(group);
        const curPose = UnitScenePlayer.pose(merged, ctx.seconds || 0);
        const centerCanvas = [(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2];
        const groupCamera = group[0].layoutMatrix || camera;
        const invCam = groupCamera.inverse();
        const curLocal = point(invCam, centerCanvas[0], centerCanvas[1]);
        const baseLocalX = curLocal.x - (curPose.x - (merged.x || 0));
        const baseLocalY = curLocal.y - (curPose.y - (merged.y || 0));
        keys.forEach((k, idx) => {
          const sample = UnitScenePlayer.pose({...merged,start:0,speed:1},k.t);
          const offset = UnitScenePlayer.pathOffset(merged.groupPath,(merged.start||0)+k.t/(merged.speed||1));
          const current = UnitScenePlayer.pathOffset(merged.groupPath,ctx.seconds);
          const p = point(groupCamera, baseLocalX + sample.x-(merged.x||0) + offset.x-current.x,
            baseLocalY + sample.y-(merged.y||0) + offset.y-current.y);
          waypoints.push({ idx, k, sx: ox + ratio * p.x, sy: oy + ratio * p.y, kind: "flat2d" });
        });
      }
      if (waypoints.length < 2) {
        pathOverlay.setAttribute("hidden", "");
        return;
      }
      pathOverlay.removeAttribute("hidden");
      const line = document.createElementNS(svgNS, "path");
      line.setAttribute("class", "scene-path-line");
      line.setAttribute("d", waypoints.map((w, i) => `${i ? "L" : "M"} ${w.sx.toFixed(1)} ${w.sy.toFixed(1)}`).join(" "));
      pathOverlay.append(line);
      for (const wp of waypoints) {
        const g = document.createElementNS(svgNS, "g");
        g.setAttribute("class", "scene-path-node" + (ctx.keyLayer === anchorLayer.id && ctx.keyIndex === wp.idx ? " is-active" : ""));
        g.dataset.pathKeyIndex = String(wp.idx);
        g.dataset.pathKind = wp.kind;
        g.setAttribute("transform", `translate(${wp.sx.toFixed(1)} ${wp.sy.toFixed(1)})`);
        const c = document.createElementNS(svgNS, "circle");
        c.setAttribute("r", "8");
        const t = document.createElementNS(svgNS, "text");
        t.setAttribute("text-anchor", "middle");
        t.setAttribute("dominant-baseline", "central");
        t.textContent = String(wp.idx + 1);
        g.append(c, t);
        pathOverlay.append(g);
      }
    }
    function layout() {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      ratio = Math.min(r.width / canvas.width, r.height / canvas.height);
      ox = (r.width - ratio * canvas.width) / 2;
      oy = (r.height - ratio * canvas.height) / 2;
      root.style.width = r.width + "px";
      root.style.height = r.height + "px";
      root.style.transform = "scale(" + canvas.clientWidth / r.width + "," + canvas.clientHeight / r.height + ")";
      const group = members();
      for (const corner of box.children) corner.hidden = isIcon();
      box.dataset.selection = ctx.groupName || ctx.selected || "";
      const item = group.length && { ...bounds(group), layer: group[0].layer };
      box.hidden = !item;
      refreshGizmo();
      refreshMotionPath();
      if (!item) return;
      const l = ox + ratio * item.left,
        t = oy + ratio * item.top;
      Object.assign(box.style, {
        left: l + "px",
        top: t + "px",
        width: ratio * (item.right - item.left) + "px",
        height: ratio * (item.bottom - item.top) + "px",
      });
    }
    function select(ids, notify = false) {
      const next = ids.filter(id => components.has(id));
      const same = (ctx.selectionIds || []).join() === next.join();
      ctx.selectionIds = next;
      ctx.selected = next[0] || "";
      ctx.groupName = next.length === 1 ? components.get(next[0]).name : "";
      ctx.group = [...new Set(next.flatMap(id => components.get(id).ids))];
      selectField.value = next.length === 1 ? ctx.selected : "";
      if (notify || !same) {
        if (!same) ctx.keyIndex = -1;
        form();
      }
      layout();
      if (notify) picked();
    }
    function pick(id, add = false) {
      ctx.glyphSelection = null;
      const selected = ctx.selectionIds || [];
      select(!id ? [] : !add ? [id] :
        selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id], true);
    }
    function setPickLayers(on) {
      ctx.glyphSelection = null;
      detailLayers = false;
      ctx.pickLayers = Boolean(on);
      const toggle = panel.querySelector("[data-scene-pick-layers]");
      toggle?.setAttribute("aria-pressed", String(ctx.pickLayers));
      rebuildComponents(true);
      select([], true);
    }
    function rebuildComponents(force = false) {
      const key = JSON.stringify([ctx.pickLayers, items.map(item => [item.layer.id, componentId(item.layer)]), cameraLayer?.id]);
      if (!force && (key === listKey || ctx.scrubbing || drag)) return;
      listKey = key;
      components.clear();
      for (const layer of ctx.data.scene.slice(1)) {
        if (layer.type === "camera") continue;
        const name = split(layer) ? "" : groupName(layer);
        if (!ctx.pickLayers && !name && layer.role === "background" && !layer.gridSpacing) continue;
        const id = componentId(layer);
        if (!components.has(id)) {
          const anchor = name ? UnitScenePlayer.groupAnchor(name, ctx.data.scene) : layer;
          components.set(id, { layer: anchor, name, label: name || layer.name || types[layer.type], ids: [] });
        }
        components.get(id).ids.push(layer.id);
      }
      if (cameraLayer) components.set(cameraLayer.id, { layer: cameraLayer, name: "", label: "镜头", ids: [cameraLayer.id] });
      const visible = new Set(items.map(item => componentId(item.layer)));
      selectField.replaceChildren(new Option("点选当前画面组件", ""), ...Array.from(components, ([id, component]) => {
        const name = visible.has(id) || component.layer.type === "camera" ? component.label : component.label + "（当前未出现）";
        return new Option(name, id);
      }));
      select(ctx.selectionIds || []);
    }
    function frame(raw, matrix, cam) {
      camera = matrix;
      cameraLayer = cam;
      root.hidden = canvas.hidden;
      const visible = [];
      const base = ctx.data.scene.find((l) => ["image", "text", "rect", "path"].includes(l.type));
      for (const item of raw) {
        if (item.layer.type === "path") {
          item.bounds = pathBounds(item.layer.d);
          item.path = new Path2D(item.layer.d);
        }
        if (!item.bounds) continue;
        const [x, y, w, h] = item.bounds;
        let l = x,
          t = y,
          r = x + w,
          b = y + h;
        if (item.image) {
          item.mask = mask(item.image);
          if (!item.mask.peak) continue;
          item.sample = item.mask.sample;
          const [u, v, uu, vv] = item.mask.crop;
          if (uu <= u || vv <= v) continue;
          l = x + w * u;
          t = y + h * v;
          r = x + w * uu;
          b = y + h * vv;
        }
        const corners = [
          [l, t],
          [r, t],
          [r, b],
          [l, b],
        ].map(([a, b]) => point(item.matrix, a, b));
        item.left = Math.max(0, Math.min(...corners.map((p) => p.x)));
        item.top = Math.max(0, Math.min(...corners.map((p) => p.y)));
        item.right = Math.min(canvas.width, Math.max(...corners.map((p) => p.x)));
        item.bottom = Math.min(canvas.height, Math.max(...corners.map((p) => p.y)));
        if (item.right <= item.left || item.bottom <= item.top) continue;
        item.inverse = item.matrix.inverse();

        if (!item.image && item.layer.color?.length === 9)
          item.opacity *= parseInt(item.layer.color.slice(7), 16) / 255;
        // Keep subtle effects and full-frame backplates accessible through the inspector.
        const backdrop =
          (item.image || item.layer.type === "rect") &&
          item.left === 0 &&
          item.top === 0 &&
          item.right === canvas.width &&
          item.bottom === canvas.height;
        const baseBackdrop =
          base?.id === item.layer.id &&
          (item.image || base.type === "rect") &&
          (base.x || 0) <= 0 &&
          (base.y || 0) <= 0 &&
          (base.x || 0) + (base.width ?? item.image?.naturalWidth) >= canvas.width &&
          (base.y || 0) + (base.height ?? item.image?.naturalHeight) >= canvas.height;
        item.directPick = item.layer.role !== "background" &&
          ((!baseBackdrop && !backdrop) || Boolean(groupName(item.layer))) &&
          item.opacity * (item.mask?.peak ?? 1) >= pickAlpha;
        visible.push(item);
      }
      items = visible;
      rebuildComponents();
      layout();
    }
    function where(e) {
      const r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left - ox) / ratio, y: (e.clientY - r.top - oy) / ratio };
    }
    function isDecorativeDivider(item) {
      if (ctx.pickLayers) return false;
      const l = item.layer;
      if (groupName(l) || !["rect", "path"].includes(l.type)) return false;
      const w = item.right - item.left, h = item.bottom - item.top;
      if (Math.min(w, h) > 6 || Math.max(w, h) < 24) return false;
      return items.some(other => other !== item && Boolean(groupName(other.layer)) &&
        item.left >= other.left - 4 && item.right <= other.right + 4 &&
        item.top >= other.top - 4 && item.bottom <= other.bottom + 4);
    }
    function hit(p) {
      const underPointer = item => item.directPick && !isDecorativeDivider(item) && alpha(item, p.x, p.y) >= pickAlpha;
      return items.findLast(item => underPointer(item) && (ctx.pickLayers || !Studio.sceneIsShadow(item.layer))) ||
        items.findLast(underPointer) || items.findLast(item =>
          item.directPick && !isDecorativeDivider(item) && p.x >= item.left - 3 && p.x <= item.right + 3 &&
          p.y >= item.top - 3 && p.y <= item.bottom + 3 &&
          Math.min(item.right - item.left, item.bottom - item.top) <= 12);
    }
    root.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    root.ondblclick = e => {
      e.stopPropagation();
      if (ctx.busy || e.button !== 0 || e.target.closest("[data-corner],[data-path-key-index]")) return;
      const item = hit(where(e));
      if (!item) return;
      if (item.glyph) return selectGlyphs([item]);
      if (!ctx.pickLayers && !atomic(item.layer)) {
        detailLayers = true;
        rebuildComponents(true);
      }
      pick(componentId(item.layer));
    };
    root.onpointerdown = (e) => {
      e.stopPropagation();
      if (![0, 2].includes(e.button) || ctx.busy) return;
      const p = where(e),
        corner = e.target.dataset.corner;
      const pathNode = e.target.closest("[data-path-key-index]");
      if (pathNode && e.button === 0 && !e.shiftKey && ctx.selected) {
        const component = components.get(ctx.selected);
        const anchorLayer = component?.layer;
        if (anchorLayer) {
          if (Studio.S.playing) Studio.view.pause();
          const keyIdx = Number(pathNode.dataset.pathKeyIndex);
          const field = pathNode.dataset.pathField || "keys";
          const keys = ctx.edits[anchorLayer.id]?.[field] || anchorLayer[field];
          if (!keys?.[keyIdx]) return;
          if (field === "keys") {
            ctx.keyLayer = anchorLayer.id;
            ctx.keyIndex = keyIdx;
            form();
          }
          drag = {
            pathWaypoint: true,
            keyIdx,
            pathKind: pathNode.dataset.pathKind,
            anchorLayer,
            component,
            field, keys, startKey: keys[keyIdx],
            gizmoBasis: displayedGizmo?.basis,
            p,
            id: e.pointerId,
          };
          root.setPointerCapture(e.pointerId);
          e.preventDefault();
          return;
        }
      }
      const axis = e.target.closest("[data-gizmo-axis]")?.dataset.gizmoAxis;
      if (axis && e.button === 0 && !e.shiftKey && displayedGizmo) {
        if (Studio.S.playing) Studio.view.pause();
        drag = { ...displayedGizmo, startValue: displayedGizmo.value ? structuredClone(displayedGizmo.value) : null, axis, p, id: e.pointerId };
        root.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      const item = corner
        ? members()[0]
        : hit(p);
      if (Studio.S.playing) Studio.view.pause();
      if (e.button === 2 || e.shiftKey || !item) {
        ctx.glyphSelection = null;
        drag = { marquee: true, p, ids: e.ctrlKey ? [...(ctx.selectionIds || [])] : [], id: e.pointerId };
        if (!e.ctrlKey) select([], true);
        root.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      if (ctx.glyphSelection && (corner || (item.glyph && ctx.glyphSelection.includes(glyphKey(item.glyph))))) {
        const r = bounds(members());
        drag = { p, corner, glyphs: glyphSnapshot(), id: e.pointerId,
          anchor: { x: corner?.endsWith("w") ? r.right : r.left, y: corner?.startsWith("n") ? r.bottom : r.top } };
        root.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      if (!corner) {
        if (detailLayers && !e.ctrlKey && !ctx.group?.includes(item.layer.id)) {
          detailLayers = false;
          rebuildComponents(true);
        }
        if (e.altKey && !ctx.pickLayers) setPickLayers(true);
        const id = componentId(item.layer);
        if (!e.ctrlKey && ctx.selectionIds?.length > 1 && ctx.selectionIds.includes(id) && displayedGizmo?.batch.length) {
          drag = { ...displayedGizmo, body: true, p, id: e.pointerId };
          root.setPointerCapture(e.pointerId);
          e.preventDefault();
          return;
        }
        pick(id, e.ctrlKey);
        if (e.ctrlKey) return;
      }
      if (spatialAnchor()) {
        if (!corner && displayedGizmo && displayedGizmo.anchor?.type !== "camera") {
          drag = {
            ...displayedGizmo,
            spatialBody: true,
            startValue: structuredClone(displayedGizmo.value || {}),
            p,
            id: e.pointerId,
          };
          root.setPointerCapture(e.pointerId);
          e.preventDefault();
        }
        return;
      }
      const group = members();
      if (!group.length) return;
      const rect = bounds(group);
      const anchor = {
        x: corner?.endsWith("w") ? rect.right : rect.left,
        y: corner?.startsWith("n") ? rect.bottom : rect.top,
      };
      const anchorLayer = ctx.groupName && UnitScenePlayer.groupAnchor(ctx.groupName, ctx.data.scene);
      const family = anchorLayer && [{ ...anchorLayer, ...ctx.edits[anchorLayer.id] }];
      drag = { p, corner, inv: (group[0].layoutMatrix || camera).inverse(), anchor, group, family, id: e.pointerId };
      root.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    // Freeze the original curve on pointer-down. Every move supplies the
    // total displacement from that same origin, never a per-event increment.
    function moveOnPath(component, delta, spatial = false) {
      if (!component || ctx.moveMode === "all" || !drag) return false;
      const { layer, name } = component;
      const plans = drag.plans ||= new Map();
      if (!plans.has(layer.id)) {
        const base = { ...layer, ...ctx.edits[layer.id] };
        const world = spatial && !storesOnLayer(component) &&
          (base.type === "model3d" || base.worldPath || UnitScenePlayer.motionRange(base,true));
        const grouped = !world && Boolean(name);
        const field = world ? "worldPath" : grouped ? "groupPath" : "movePath";
        const path = base[field];
        const duration = ctx.data.scene[0].duration;
        const toScene = t => (base.start || 0) + t/(base.speed || 1);
        const toLocal = t => Math.max(0,t-(base.start||0))*(base.speed || 1);
        const manual = ctx.moveMode === "path";
        let range = UnitScenePlayer.motionRange(base,Boolean(world));
        if (grouped && range) range = range.map(toScene);
        if (grouped && !range) {
          // A stationary wrapper may contain a moving subject.
          for (const id of component.ids) {
            const child = ctx.data.scene.find(l => l.id === id);
            const value = {...child,...ctx.edits[id]};
            const span = UnitScenePlayer.motionRange(value);
            if (!span) continue;
            range = span.map(t => (value.start||0)+t/(value.speed||1));
            break;
          }
        }
        const time = grouped ? ctx.seconds : toLocal(ctx.seconds);
        const limit = grouped ? duration : toLocal(base.end ?? duration);
        if (path?.length) range = [path[0].t,path.at(-1).t];
        else if (manual) range = [grouped ? (base.start||0) : 0, limit];
        if (range) range[1] = Math.min(limit,range[1]);
        plans.set(layer.id, range && range[1]>range[0] && time >= range[0] && time <= range[1]
          ? { field, path, range, time, world, grouped, base } : null);
      }
      const plan = plans.get(layer.id);
      if (!plan) return false;
      const {field,path,range,time,world,grouped,base} = plan;
      if (spatial && !world) {
        delta = {x:delta.x, y:-delta.y};
        if (!grouped) {
          delta.x /= (base.groupScale ?? 1)*(base.groupWidth ?? 1);
          delta.y /= base.groupScale ?? 1;
        }
      }
      (ctx.edits[layer.id] ||= {})[field] = UnitScenePlayer.bendPath(path,...range,time,delta);
      return true;
    }
    function applyBatch(gesture, mode, delta, angle, factor) {
      const { axis, batch, geometry } = gesture;
      const axes = UnitSceneTransform.axes;
      const index = axes.indexOf(axis);
      const shift = (offset) => {
        if (mode === "move") return axes.map((_, i) => i === index ? delta : 0);
        const next = mode === "rotate" ? UnitSceneTransform.rotateVector(offset, axis, angle)
          : offset.map((value, i) => i === index ? value * factor : value);
        return next.map((value, i) => value - offset[i]);
      };
      const nativeCenters = batch.flatMap(({ native }) => native ? [native.worldCenter] : []);
      const nativeCenter = nativeCenters.length && axes.map((_, i) =>
        nativeCenters.reduce((sum, center) => sum + center[i], 0) / nativeCenters.length);
      for (const { component, value, matrix, native, text } of batch) {
        const { layer } = component;
        if (text) {
          const plane = text.layerPlaneMatrix || matrix;
          if (!plane) continue;
          const inverse = plane.inverse();
          const origin = point(inverse, ...geometry.origin);
          const x = text.layer.x ?? 0, y = text.layer.y ?? 0;
          const [dx, dy] = shift([x - origin.x, origin.y - y, 0]);
          const edits = (ctx.edits[layer.id] ||= {});
          if (mode !== "move" || index !== 2) Object.assign(edits, { x: x + dx, y: y - dy });
          if (mode === "rotate" && axis === "Z") edits.rotation = (text.layer.rotation ?? 0) + angle;
          if (mode === "scale" && index < 2) edits.scale = (text.layer.scale ?? 1) * factor;
          continue;
        }
        if (native) {
          const offset = native.worldCenter.map((value, i) => value - nativeCenter[i]);
          const translation = shift(offset);
          if (mode === "move" && !geometry.worldCenter) {
            const unit = Math.hypot(...native.basis[0][index]);
            translation[index] /= Math.max(1, unit);
          }
          const changes = Object.fromEntries(axes.map((axis, i) =>
            ["world" + axis, (value["world" + axis] ?? 0) + translation[i]]));
          if (mode === "rotate") Object.assign(changes, UnitSceneTransform.rotate(value, axis, angle, false));
          if (mode === "scale") changes["worldScale" + axis] = Math.min(100, Math.max(.01, (value["worldScale" + axis] ?? 1) * factor));
          spatialEdit(component, value, changes, false, false);
          continue;
        }
        if (!matrix) continue;
        const midpoint = point(matrix.inverse(), ...geometry.origin);
        const offset = [(value.worldPivotX ?? 0) + (value.worldX ?? 0) - midpoint.x,
          (value.worldPivotY ?? 0) + (value.worldY ?? 0) + midpoint.y, 0];
        const translation = shift(offset);
        const changes = Object.fromEntries(axes.map((axis, i) =>
          ["world" + axis, (value["world" + axis] ?? 0) + translation[i]]));
        if (mode === "rotate") Object.assign(changes, UnitSceneTransform.rotate(value, axis, angle, false));
        if (mode === "scale" && index < 2) changes["worldScale" + axis] = Math.min(100, Math.max(.01, (value["worldScale" + axis] ?? 1) * factor));
        spatialEdit(component, value, changes, false, false);
      }
    }
    root.onpointermove = (e) => {
      if (!drag || drag.id !== e.pointerId || ctx.busy) return;
      const { p, corner, inv, anchor } = drag,
        at = where(e);
      const dx = at.x - p.x,
        dy = at.y - p.y;
      if (drag.pathWaypoint) {
        const edits = (ctx.edits[drag.anchorLayer.id] ||= {});
        const targetKey = {...drag.startKey};
        const list = edits[drag.field] = drag.keys.slice();
        list[drag.keyIdx] = targetKey;
        const prop = name => drag.field === "keys" ? "world"+name : name.toLowerCase();
        const wx = prop("X"), wy = prop("Y");
        if (drag.pathKind === "world3d" && drag.gizmoBasis) {
          const [axX, axY] = drag.gizmoBasis[0];
          const [azX, azY] = e.altKey ? drag.gizmoBasis[1] : drag.gizmoBasis[2];
          const det = axX * azY - axY * azX;
          if (Math.abs(det) > 0.001) {
            targetKey[wx] = Number(((drag.startKey[wx] ?? 0) + (azY * dx - azX * dy) / det).toFixed(4));
            const secondProp = e.altKey ? wy : prop("Z");
            targetKey[secondProp] = Number(((drag.startKey[secondProp] ?? 0) + (axX * dy - axY * dx) / det).toFixed(4));
          }
        } else if (drag.pathKind === "plane3d") {
          const invM = editingMatrix(drag.component)?.inverse();
          if (invM && Number.isFinite(invM.a)) {
            targetKey[wx] = Number(((drag.startKey[wx] ?? 0) + invM.a * dx + invM.c * dy).toFixed(3));
            targetKey[wy] = Number(((drag.startKey[wy] ?? 0) - (invM.b * dx + invM.d * dy)).toFixed(3));
          }
        } else if (camera) {
          const invC = (layerMembers(drag.component)[0]?.layoutMatrix || camera).inverse();
          targetKey.x = Number(((drag.startKey.x ?? 0) + invC.a * dx + invC.c * dy).toFixed(2));
          targetKey.y = Number(((drag.startKey.y ?? 0) + invC.b * dx + invC.d * dy).toFixed(2));
        }
        paint();
        return;
      }
      if (drag.spatialBody) {
        if (!drag.moved && Math.hypot(dx, dy) * ratio < 2) return;
        drag.moved = true;
        const base = drag.startValue;
        if (drag.native && drag.anchor?.type === "model3d" && drag.basis) {
          // Ground XZ plane by default in 3D scenes; hold Alt for vertical XY plane.
          const [axX, axY] = drag.basis[0];
          const [secX, secY] = e.altKey ? drag.basis[1] : drag.basis[2];
          const secondAxis = e.altKey ? "worldY" : "worldZ";
          const det = axX * secY - axY * secX;
          if (Math.abs(det) > 0.001) {
            spatialEdit(drag.component, base, {
              worldX: (base.worldX ?? 0) + (secY * dx - secX * dy) / det,
              [secondAxis]: (base[secondAxis] ?? 0) + (axX * dy - axY * dx) / det,
            }, false);
          }
        } else {
          const invM = editingMatrix(drag.component)?.inverse();
          if (invM && Number.isFinite(invM.a)) {
            spatialEdit(drag.component, base, {
              worldX: (base.worldX ?? 0) + invM.a * dx + invM.c * dy,
              worldY: (base.worldY ?? 0) - (invM.b * dx + invM.d * dy),
            }, false);
          }
        }
        paint();
        return;
      }
      if (drag.body) {
        if (Math.hypot(dx, dy) * ratio < 2) return;
        for (const { component, value, matrix, native, text } of drag.batch) {
          if (native) {
            const [[a,b],[c,d]] = native.basis[0];
            const det = a*d - b*c;
            if (Math.abs(det) > .001) spatialEdit(component, value, {
              worldX: (value.worldX ?? 0) + (d*dx-c*dy)/det,
              worldY: (value.worldY ?? 0) + (a*dy-b*dx)/det,
            }, false, false);
          } else {
            const inv = (text?.layerPlaneMatrix || matrix)?.inverse();
            if (!inv || !Number.isFinite(inv.a)) continue;
            const x = inv.a*dx + inv.c*dy, y = inv.b*dx + inv.d*dy;
            if (text) Object.assign(ctx.edits[component.layer.id] ||= {}, { x: (text.layer.x ?? 0) + x, y: (text.layer.y ?? 0) + y });
            else spatialEdit(component, value, { worldX: (value.worldX ?? 0) + x, worldY: (value.worldY ?? 0) - y }, false, false);
          }
        }
        paint();
        return;
      }
      if (drag.axis) {
        const i = UnitSceneTransform.axes.indexOf(drag.axis);
        const [vx, vy] = drag.basis[i];
        const magnitude = Math.hypot(vx, vy);
        const vectorDelta = (dx * vx + dy * vy) / (magnitude * magnitude);
        const snap = (value, step) => e.shiftKey ? Math.round(value / step) * step : value;
        const { component, anchor, value, mode, local } = drag;
        if (drag.batch.length) {
          const [x, y] = drag.geometry.origin;
          const radians = Math.atan2(at.y - y, at.x - x) - Math.atan2(p.y - y, p.x - x);
          const angle = snap(Math.atan2(Math.sin(radians), Math.cos(radians)) * 180 / Math.PI, 15);
          const factor = Math.max(.05, snap(Math.exp((dx * vx + dy * vy) / magnitude * ratio / 75), .1));
          const delta = snap(vectorDelta, drag.geometry.worldCenter ? .25 : 10);
          applyBatch(drag, mode, delta, angle, factor);
          paint();
          return;
        }
        let changes;
        const baseVal = drag.startValue || value;
        if (mode === "rotate") {
          const [x, y] = drag.geometry.origin;
          let degrees;
          if (drag.axis === "Y") {
            degrees = dx * ratio * 0.75;
          } else if (drag.axis === "X") {
            degrees = -dy * ratio * 0.75;
          } else {
            const angle = Math.atan2(at.y - y, at.x - x) - Math.atan2(p.y - y, p.x - x);
            degrees = Math.atan2(Math.sin(angle), Math.cos(angle)) * 180 / Math.PI;
          }
          changes = UnitSceneTransform.rotate(baseVal, drag.axis, snap(degrees, 15), local);
        } else if (mode === "scale") {
          const key = anchor.type === "camera" ? "worldScale" : "worldScale" + drag.axis;
          const factor = Math.exp((dx * vx + dy * vy) / magnitude * ratio / 75);
          changes = { [key]: Math.min(100, Math.max(.01, snap((baseVal[key] ?? 1) * factor, .1))) };
        } else {
          const prefix = mode === "pivot" ? "worldPivot" : "world";
          const delta = snap(vectorDelta, drag.native ? .25 : 10);
          const direction = local ? UnitSceneTransform.columns(UnitSceneTransform.rotation(baseVal))[i] :
            UnitSceneTransform.axes.map((_, index) => Number(index === i));
          changes = Object.fromEntries(UnitSceneTransform.axes.map((axis, index) =>
            [prefix + axis, (baseVal[prefix + axis] ?? 0) + delta * direction[index]]));
        }
        spatialEdit(component, baseVal, changes, mode === "pivot");
        paint();
        return;
      }
      if (drag.marquee) {
        drag.at = at;
        marquee.hidden = false;
        Object.assign(marquee.style, {
          left: ox + ratio * Math.min(at.x, p.x) + "px",
          top: oy + ratio * Math.min(at.y, p.y) + "px",
          width: Math.abs(dx) * ratio + "px",
          height: Math.abs(dy) * ratio + "px",
        });
        return;
      }
      const ax = p.x - anchor.x,
        ay = p.y - anchor.y;
      const factor = corner ? Math.max(0.02, 1 + (ax * dx + ay * dy) / Math.max(1, ax * ax + ay * ay)) : 1;
      if (drag.glyphs) {
        if (Math.hypot(dx,dy)*ratio < 2 && !drag.moved) return;
        drag.moved = true;
        transformGlyphs(drag.glyphs, anchor, factor, corner ? 0 : dx, corner ? 0 : dy);
        paint();
        return;
      }
      if(drag.clickWindow && Math.hypot(dx,dy)*ratio<3) return;
      drag.clickWindow=null;
      if (!corner && !drag.moved && Math.hypot(dx,dy)*ratio < 2) return;
      drag.moved = true;
      if (drag.family) {
        if (!corner && moveOnPath(components.get(ctx.selected), {x: inv.a*dx+inv.c*dy, y: inv.b*dx+inv.d*dy})) {
          paint();
          return;
        }
        const pivot = point(inv, anchor.x, anchor.y);
        for (const l of drag.family) {
          const change = (ctx.edits[l.id] ||= {});
          change.groupX = corner
            ? pivot.x + ((l.groupX || 0) - pivot.x) * factor
            : (l.groupX || 0) + inv.a * dx + inv.c * dy;
          change.groupY = corner
            ? pivot.y + ((l.groupY || 0) - pivot.y) * factor
            : (l.groupY || 0) + inv.b * dx + inv.d * dy;
          if (corner) change.groupScale = (l.groupScale ?? 1) * factor;
          for (const [key, value] of Object.entries(change)) {
            const slider = panel.querySelector(`[data-group-field="${key}"]`);
            if (slider) Studio.updateSceneSlider(slider, Number(value.toFixed(4)));
          }
        }
        paint();
        return;
      }
      const movedLayers = new Set();
      for (const item of drag.group) {
        if (movedLayers.has(item.layer.id)) continue;
        movedLayers.add(item.layer.id);
        const inverse = (item.layoutMatrix || camera).inverse();
        const origin = point(item.glyph?.parent || item.matrix, 0, 0);
        const x = corner ? (origin.x - anchor.x) * (factor - 1) : dx,
          y = corner ? (origin.y - anchor.y) * (factor - 1) : dy;
        const values = {
          x: (item.layer.x ?? 0) + (inverse.a * x + inverse.c * y) / ((item.layer.groupScale ?? 1)*(item.layer.groupWidth ?? 1)),
          y: (item.layer.y ?? 0) + (inverse.b * x + inverse.d * y) / (item.layer.groupScale ?? 1),
        };
        if (corner) values.scale = (item.layer.scale ?? 1) * factor;
        if (!corner && moveOnPath(components.get(item.layer.id), {
          x:values.x-(item.layer.x||0),y:values.y-(item.layer.y||0)
        })) continue;
        Object.assign((ctx.edits[item.layer.id] ||= {}), values);
        if (ctx.selectionIds?.length === 1)
          for (const [k, v] of Object.entries(values)) {
            const field = panel.querySelector(`[data-field="${k}"]`);
            if (field) Studio.updateSceneSlider(field, Number(v.toFixed(4)));
          }
      }
      paint();
    };
    root.onpointerup = root.onlostpointercapture = () => {
      if (!drag) return;
      const finished = drag;
      drag = null;
      if (detailLayers && !ctx.pickLayers && !finished.marquee && !finished.corner &&
          !finished.axis && !finished.pathWaypoint && !finished.moved && !finished.body && !finished.glyphs) {
        detailLayers = false;
        const layer = components.get(ctx.selected)?.layer;
        rebuildComponents(true);
        if (layer) pick(componentId(layer));
        return;
      }
      if (finished.glyphs && !finished.moved && !finished.corner) return clearGlyphs();
      if (finished.marquee) {
        marquee.hidden = true;
        const { p, at } = finished;
        if (at && Math.hypot(p.x - at.x, p.y - at.y) * ratio >= 4) {
          const crossing = items.filter(item => item.directPick &&
            (ctx.pickLayers || !Studio.sceneIsShadow(item.layer)) &&
            item.right >= Math.min(p.x, at.x) && item.left <= Math.max(p.x, at.x) &&
            item.bottom >= Math.min(p.y, at.y) && item.top <= Math.max(p.y, at.y));
          const glyphs = crossing.filter(i => i.glyph &&
            (i.left+i.right)/2 >= Math.min(p.x,at.x) && (i.left+i.right)/2 <= Math.max(p.x,at.x) &&
            (i.top+i.bottom)/2 >= Math.min(p.y,at.y) && (i.top+i.bottom)/2 <= Math.max(p.y,at.y));
          if (!finished.ids.length && crossing.some(i => i.glyph)) {
            if (detailLayers) {
              detailLayers = false;
              rebuildComponents(true);
            }
            return selectGlyphs(glyphs.length ? glyphs : crossing.filter(i => i.glyph));
          }
          if (!ctx.pickLayers && !finished.ids.length) {
            detailLayers = true;
            rebuildComponents(true);
          }
          select([...new Set([...finished.ids, ...crossing.map(item => componentId(item.layer))])], true);
        }
      } else changed();
    };
    root.onclick = (e) => e.stopPropagation();
    const observer = new ResizeObserver(layout);
    observer.observe(canvas);
    const viewport = canvas.closest(".st-player-viewport");
    if (viewport) observer.observe(viewport);
    function spatialEdit(component, baseline, changes, movePivot, updateFields = true) {
      const anchor = component.layer;
      if (drag && !movePivot && (drag.spatialBody || drag.body || drag.mode === "move") &&
          moveOnPath(component, {
            x: (changes.worldX ?? baseline.worldX ?? 0) - (baseline.worldX ?? 0),
            y: (changes.worldY ?? baseline.worldY ?? 0) - (baseline.worldY ?? 0),
            z: (changes.worldZ ?? baseline.worldZ ?? 0) - (baseline.worldZ ?? 0),
          },true)) return;
      const record = (ctx.edits[anchor.id] ||= {});
      const edits = storesOnLayer(component) ? (record.layerTransform ||= { ...anchor.layerTransform }) : record;
      if (anchor.type !== "model3d" && anchor.type !== "camera") {
        edits.worldPivotX = baseline.worldPivotX;
        edits.worldPivotY = baseline.worldPivotY;
      }
      if (movePivot) {
        const after = { ...baseline, ...changes };
        if (anchor.type === "model3d") {
          const transform = value => UnitSceneTransform.model(value, [0, 0, 0]).at([0, 0, 0]);
          const from = transform(baseline), to = transform(after);
          UnitSceneTransform.axes.forEach((axis, index) => {
            changes["world" + axis] = (baseline["world" + axis] ?? 0) + from[index] - to[index];
          });
        } else {
          const offset = value => {
            const p = UnitSceneTransform.plane(value, canvas.width, canvas.height);
            const [a, b, c, d] = p.matrix;
            return [p.x - a * p.pivotX - c * p.pivotY, p.y - b * p.pivotX - d * p.pivotY];
          };
          const from = offset(baseline), to = offset(after);
          changes.worldX = (baseline.worldX ?? 0) + from[0] - to[0];
          changes.worldY = (baseline.worldY ?? 0) - from[1] + to[1];
        }
      }
      Object.assign(edits, changes);
      if (!updateFields) return;
      for (const [key, value] of Object.entries(changes)) {
        const field = panel.querySelector(`[data-group-field="${key}"]`);
        if (field) field.value = Number(value.toFixed(4));
      }
    }
    return {
      frame,
      pick,
      setPickLayers,
      refreshMotionPath,
      pickGroup(id) {
        const layer = ctx.data.scene.find(l => l.id === id);
        if (!layer) return;
        if (ctx.pickLayers || detailLayers) setPickLayers(false);
        pick(componentId(layer));
      },
      isIcon,
      clearGlyphs,
      selectedGlyphs: () => members().map(i => i.glyph),
      tintGlyphs(color) {
        transformGlyphs(glyphSnapshot(), null, 1, 0, 0, color);
        changed();
      },
      scaleGlyphs(factor) {
        const r = bounds(members());
        transformGlyphs(glyphSnapshot(), { x:(r.left+r.right)/2, y:(r.top+r.bottom)/2 }, factor);
        changed();
      },
      spatialValue() {
        const anchor = spatialAnchor();
        return anchor && { anchor, value: valuesFor(components.get(ctx.selected)) };
      },
      refreshGizmo,
      spatialPivot,
      setGroupField(key, value) {
        if (ctx.busy) return;
        const spatial = spatialAnchor();
        if (key.startsWith("world") && spatial) {
          const component = components.get(ctx.selected);
          spatialEdit(component, valuesFor(component), { [key]: value }, key.startsWith("worldPivot"), false);
          changed();
          return;
        }
        if (!ctx.groupName) return;
        const anchor = UnitScenePlayer.groupAnchor(ctx.groupName, ctx.data.scene);
        const edits = (ctx.edits[anchor.id] ||= {});
        if (key === "groupScale" || key === "groupWidth") {
          const rect = bounds(members());
          const pivot = point((members()[0]?.layoutMatrix || camera).inverse(), (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
          const ratio = value / (edits[key] ?? anchor[key] ?? 1);
          edits.groupX = pivot.x + ((edits.groupX ?? anchor.groupX ?? 0) - pivot.x) * ratio;
          if (key === "groupScale") edits.groupY = pivot.y + ((edits.groupY ?? anchor.groupY ?? 0) - pivot.y) * ratio;
          for (const k of ["groupX", "groupY"]) Studio.updateSceneSlider(panel.querySelector(`[data-group-field="${k}"]`), Number((edits[k] ?? 0).toFixed(4)));
        }
        edits[key] = value;
        changed();
      },
      hide() {
        root.hidden = true;
      },
      remove() {
        observer.disconnect();
        root.remove();
      },
    };
  }
  Studio.sceneSelection = sceneSelection;
})();
