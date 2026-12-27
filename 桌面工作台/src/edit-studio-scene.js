// Separate instances keep draft playback, selection and history isolated from narration.
function createSceneEditor(embedded) {
  const { S, app, view } = embedded || Studio;
  const api = window.desktopApi;
  const esc = Studio.escape;
  const waiting = "awaiting_scene_review";
  const livePollInterval = 100;
  const timelinePollInterval = 650;
  const workingStatuses = new Set([
    "queued", "starting", "preparing", "running", "production_running",
    "preflight_running", "revision_running", "verifying_media",
  ]);
  const timelineTasks = new Map();
  const scenePreviews = new Map();
  const previewCacheLimit = 8;
  let preloadQueue = [],
    preloading = false;
  const byId = (id) => document.getElementById(id);
  let active,
    currentSpan,
    dialog,
    spans = [],
    preloadTargets = [],
    clock = 0,
    lastUnit;

  function target(id, project = app.sceneProject(), includeRendering = false) {
    const unit = project?.units?.find((u) => u.id === id);
    if (!unit) return null;
    const available = (j) =>
      j.exists &&
      j.state?.keyframeReview?.approvedAt &&
      (j.state.sceneReview?.entry
        ? includeRendering && workingStatuses.has(j.status)
        : j.status === waiting || j.phase === "scene_authoring" || workingStatuses.has(j.status));
    const preferred = currentUnitRenderJob(unit, project);
    const job = available(preferred || {}) ? preferred : unitProductionJobs(unit).find(available);
    return job ? sceneTarget(project, unit, job) : null;
  }
  function sceneTarget(project, unit, job, reviewId = job.state?.keyframeReview?.id) {
    return {
      ...unitProductionTarget(project, unit, job),
      reviewId,
      sceneStamp: job.state?.sceneReview?.hash || '',
      sceneVersion: job.status === waiting ? job.state?.sceneReview?.version : undefined,
      revising: Boolean(job.state?.sceneRevision),
      working: workingStatuses.has(job.status),
      rendering: Boolean(job.state?.sceneReview?.entry),
    };
  }
  function sceneIdentity({ sceneStamp, sceneVersion, revising, working, rendering, ...identity }) {
    return identity;
  }
  function sceneKey(identity) {
    return "unit-scene:" + JSON.stringify(identity);
  }
  function getPreview(key, sceneStamp, sceneVersion) {
    const cached = scenePreviews.get(key);
    if (!cached) return;
    if ((sceneStamp && cached.stamp !== sceneStamp) || sceneVersion > cached.version) {
      scenePreviews.delete(key);
      return;
    }
    scenePreviews.delete(key);
    scenePreviews.set(key, cached);
    return cached;
  }
  function layoutFor(data, identity) {
    if (!data.editorialCanvas || embedded) return;
    return () => S.doc?.projectId===identity.projectId && !S.roughJobId
      ? S.doc.canvas : data.editorialCanvas;
  }
  function rememberPreview(t, read, warmSeconds) {
    const identity = sceneIdentity(t);
    const key = sceneKey(identity);
    const preview = { stamp: t.sceneStamp, version: t.sceneVersion };
    preview.loading = (async () => {
      const data = await read();
      if (!data.ok) throw Error(data.error);
      if (data.status !== waiting) return data;
      preview.stamp = data.hash || preview.stamp;
      preview.version = data.version;
      const canvas = document.createElement("canvas");
      canvas.className = "unit-scene-canvas";
      canvas.hidden = true;
      preview.canvas = canvas;
      preview.draw = await UnitScenePlayer.create(canvas, data.scene, data.assets, (...args) => preview.inspect?.(...args), { preview: true, previews: data.previews, editorialCanvas:layoutFor(data,identity) });
      preview.data = data;
      if (warmSeconds !== undefined)
        await preview.draw(Math.min(data.scene[0].duration, Math.max(0, warmSeconds)), data.edits, false)?.catch(() => {});
      return data;
    })().finally(() => {
      if (!preview.data && scenePreviews.get(key) === preview) scenePreviews.delete(key);
    });
    scenePreviews.set(key, preview);
    if (scenePreviews.size > previewCacheLimit) {
      for (const oldKey of scenePreviews.keys()) {
        if (oldKey === active?.key || oldKey === key) continue;
        scenePreviews.delete(oldKey);
        break;
      }
    }
    return preview;
  }
  async function preloadScenes() {
    if (preloading) return;
    preloading = true;
    try {
      while (preloadQueue.length) {
        const span = preloadQueue.shift();
        const t = target(span.id);
        if (t?.sceneVersion === undefined || t.revising) continue;
        const identity = sceneIdentity(t);
        if (getPreview(sceneKey(identity), t.sceneStamp, t.sceneVersion)) continue;
        const preview = rememberPreview(t, () => api.readUnitScene(identity), span.offset / 1000);
        await preview.loading.catch(() => {});
      }
    } finally {
      preloading = false;
    }
  }
  function timelineTime() {
    return !S.playing && S.doc.settings.previewAxis ? S.hoverTime ?? S.time : S.time;
  }
  function preloadNear(time) {
    const distance = (span) => Math.max(span.start - time, time - span.end, 0);
    preloadQueue = [...preloadTargets].sort((a, b) => distance(a) - distance(b)).slice(0, 4);
    void preloadScenes();
  }
  function stop() {
    if (!active) return;
    clearTimeout(active.timer);
    cancelAnimationFrame(active.codeScrollFrame);
    active.codeFlash?.cancel();
    delete active.panel.dataset.authoring;
    active.bricks.dispose();
    active.direct?.remove();
    if (active.preview) active.preview.inspect = null;
    active.canvas.remove();
    active = null;
  }
  function empty() {
    const panel = byId("stUnitScene");
    if (!panel) return;
    const project = app.sceneProject();
    const unit = project?.units?.find(unit => unit.id === currentSpan?.id);
    const job = unit && currentUnitRenderJob(unit, project);
    if (canReopen(job)) {
      panel.innerHTML = '<p class="st-note">这个单元已生成成片，可以重新打开分层场景。</p><button type="button">继续编辑动画元素</button>';
      panel.querySelector('button').onclick = () => reopen(project, unit, job);
    } else panel.innerHTML = '<p class="st-note">确认当前单元的关键帧后，这里会显示场景代码和元素参数。</p>';
  }
  function canReopen(job) {
    return Boolean(job?.state?.sceneReview?.entry && ['awaiting_user_review', 'needs_review', 'completed'].includes(job.status));
  }
  function hasUnitAnimation(id, project = app.sceneProject()) {
    if (!id) return false;
    if (target(id, project, true)) return true;
    const unit = project?.units?.find((u) => u.id === id);
    const job = unit && currentUnitRenderJob(unit, project);
    return canReopen(job);
  }
  async function reopen(project, unit, job) {
    try {
      const result = await api.studio.rewindUnit({...unitProductionTarget(project, unit, job), target:'scene-review'});
      if (!result.ok) throw Error(result.error);
      if (!result.value) return;
      await refreshProjectsPreservingSelection();
      const updated = app.sceneProject();
      const member = updated?.units?.find(item => item.id === unit.id);
      const current = member && unitProductionJobs(member).find(item => item.taskInstanceId === job.taskInstanceId && item.renderJobId === job.renderJobId);
      if (updated?.id === project.id && current?.status === waiting) open(updated, member, current);
    } catch (error) { app.toast(error.message); }
  }
  function codeView(ctx, code) {
    if (typeof code !== "string" || code === ctx.code) return;
    ctx.code = code;
    const pre = ctx.panel.querySelector("pre");
    const formatted = code
      .trimEnd()
      .split(/\r?\n/)
      .map((line) => {
        try {
          return JSON.stringify(JSON.parse(line), null, 2);
        } catch {
          return line;
        }
      })
      .join("\n");
    const tail = formatted.slice(-16000);
    if (pre.textContent === tail) return;
    cancelAnimationFrame(ctx.codeScrollFrame);
    const previousText = pre.textContent;
    const previousTop = pre.scrollTop;
    pre.textContent = tail;
    if (ctx.panel.dataset.authoring === "true" && tail && !ctx.panel.hidden &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      ctx.codeFlash?.cancel();
      ctx.codeFlash = pre.animate(
        [{ borderLeftColor: "#e0fffa" }, { borderLeftColor: "#28b8b8" }],
        { duration: 230 },
      );
    }
    const end = Math.max(0, pre.scrollHeight - pre.clientHeight);
    if (!end || !pre.clientHeight || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      pre.scrollTop = end;
      return;
    }
    // A rotating tail replaces old lines. Start near the fresh end instead of replaying the whole tail.
    const start = tail.startsWith(previousText) && previousText
      ? Math.max(end - pre.clientHeight * 2, previousTop)
      : Math.max(0, end - pre.clientHeight);
    const began = performance.now();
    pre.scrollTop = start;
    const step = (now) => {
      const progress = Math.min(1, (now - began) / 95);
      pre.scrollTop = start + (end - start) * progress;
      if (progress < 1) ctx.codeScrollFrame = requestAnimationFrame(step);
    };
    ctx.codeScrollFrame = requestAnimationFrame(step);
  }
  const fields = {
    gridSpacing: ["网格间距", 48],
    gridWidth: ["网格线宽", 1],
    hue: ["色相（度）", 0],
    z: ["前后层级", 0],
    feather: ["羽化（像素）", 0],
    groupX: ["组水平位置", 0],
    groupY: ["组垂直位置", 0],
    groupScale: ["组缩放", 1],
    groupWidth: ["整组宽度倍率", 1],
    worldX: ["X 位置（左右）", 0],
    worldY: ["Y 位置（高度）", 0],
    worldZ: ["Z 位置（前后）", 0],
    worldRotateX: ["X 旋转", 0], worldRotateY: ["Y 旋转", 0], worldRotateZ: ["Z 旋转", 0],
    worldPivotX: ["X 枢轴", 0], worldPivotY: ["Y 枢轴", 0], worldPivotZ: ["Z 枢轴", 0],
    worldScale: ["整体缩放（XYZ）", 1],
    worldScaleX: ["X 宽度倍率", 1],
    worldScaleY: ["Y 高度倍率", 1],
    worldScaleZ: ["Z 深度倍率", 1],
    x: ["水平位置", 0],
    y: ["垂直位置", 0],
    scale: ["缩放倍率", 1],
    rotation: ["旋转角度", 0],
    speed: ["移动速度", 1],
    opacity: ["不透明度", 1],
    start: ["出现（秒）", 0],
    end: ["结束（秒）", 0],
    fontSize: ["字号", 56],
    width: ["宽度", 0],
    height: ["高度", 0],
  };
  const limits = {
    gridSpacing: [16, 180, 1], gridWidth: [.5, 3, .1],
    x: [-960, 960, .01], y: [-540, 540, .01], groupX: [-960, 960, .01], groupY: [-540, 540, .01],
    scale: [.05, 5, .001], groupScale: [.05, 5, .001], groupWidth: [.1, 4, .001],
    worldX: [-10, 10, .01], worldY: [-5, 8, .01], worldZ: [-10, 10, .01],
    worldScale: [.05, 5, .001], worldScaleX: [.1, 4, .001], worldScaleY: [.1, 4, .001], worldScaleZ: [.1, 4, .001],
    z: [-100, 100, 1], rotation: [-360, 360, .1], speed: [.05, 4, .001], opacity: [0, 1, .001],
    hue: [-180, 180, .1], feather: [0, 100, .1], fontSize: [1, 256, .1],
    width: [1, 1920, .1], height: [1, 1080, .1],
  };
  function slider(key, attr, value) {
    const actual = Number(value ?? fields[key][1]);
    const [lo, hi, step] = limits[key];
    const min = Math.min(lo, actual);
    const max = Math.max(hi, actual);
    return `<label class="scene-slider"><span>${fields[key][0]}<output>${actual}</output></span><input type="range" aria-label="${fields[key][0]}" min="${min}" max="${max}" step="${step}" ${attr}="${key}" value="${actual}"></label>`;
  }
  Studio.updateSceneSlider = (input, value = input.valueAsNumber) => {
    if (value < Number(input.min)) input.min = Math.floor(value);
    if (value > Number(input.max)) input.max = Math.ceil(value);
    if (input.valueAsNumber !== value) input.value = value;
    input.previousElementSibling.querySelector('output').textContent = value;
    input.style.setProperty('--scene-fill', `${100 * (value - Number(input.min)) / (Number(input.max) - Number(input.min))}%`);
    input.setAttribute('aria-valuetext', String(value));
  };
  function groupLayers(ctx) {
    if (!ctx.groupName) return ctx.data.scene.filter(layer => layer.id === ctx.selected);
    return ctx.data.scene.slice(1).filter((layer) => UnitScenePlayer.groupName(layer, ctx.data.scene, ctx.seconds) === ctx.groupName);
  }
  function textField(ctx, layer) {
    const block = UnitScenePlayer.textBlocks(ctx.data.scene).get(layer.id) || [layer];
    const first = block[0], flow = UnitScenePlayer.textFlow(block, ctx.edits);
    const source = block[flow[0]?.source] || first;
    return {
      layerId: first.id, controlId: "", multiline: true,
      label: block.length > 1 ? first.group || block.title || first.name || "文字" : first.name || first.id,
      text: flow.map(g => g.char).join(""),
      color: (flow[0]?.color ?? ctx.edits[source.id]?.color ?? source.color ?? "#ffffff").slice(0,7),
    };
  }
  function editText(ctx, layer, field, value) {
    const block = UnitScenePlayer.textBlocks(ctx.data.scene).get(layer.id) || [layer];
    const first = block[0], edit = ctx.edits[first.id] ||= {};
    const tint = color => value + (color || "").slice(7);
    if (block.length > 1 || edit.textFlow || first.textFlow) {
      let flow = UnitScenePlayer.textFlow(block, ctx.edits);
      if (!flow.length && field === "text") {
        flow = block.map((l,source) => ({char:l.text,source}));
      }
      edit.textFlow = field === "text" ? UnitScenePlayer.replaceText(flow, value) : flow.map(g => {
        const source = block[g.source] || first;
        return { ...g, color: tint(g.color ?? ctx.edits[source.id]?.color ?? source.color) };
      });
      if (field === "text") ctx.direct.clearGlyphs();
    } else edit[field] = field === "color" ? tint(edit.color ?? first.color) : value;
  }
  function groupAppearance(ctx) {
    const textRows = [];
    const colorRows = [];
    for (const layer of groupLayers(ctx)) {
      const edits = ctx.edits[layer.id] || {};
      const name = layer.name || layer.id;
      if (layer.type === 'text') {
        const block = UnitScenePlayer.textBlocks(ctx.data.scene).get(layer.id);
        if (block && block[0] !== layer) continue;
        const item = textField(ctx, layer);
        textRows.push(`<div class="scene-text-row" data-element="${esc(layer.id)}">
          <label>${esc(item.label)}<textarea rows="1" maxlength="50000" data-member-field="text">\n${esc(item.text)}</textarea></label>
          <input type="color" data-member-field="color" aria-label="${esc(item.label)}字体颜色" value="${esc(item.color)}">
        </div>`);
      } else if (['rect', 'path'].includes(layer.type)) {
        colorRows.push(`<label class="scene-color-row" data-element="${esc(layer.id)}">${esc(name)}<input type="color" data-member-field="color" value="${esc((edits.color ?? layer.color ?? '#ffffff').slice(0, 7))}"></label>`);
      }
      for (const control of layer.imageControls || []) {
        const value = edits.imageEdits?.[control.id] ?? layer.imageEdits?.[control.id] ?? {};
        const title = esc(control.name);
        const row = `data-element="${esc(layer.id)}" data-image-control="${esc(control.id)}"`;
        const input = `<input type="color" data-member-field="color" ${control.text === undefined ? '' : `aria-label="${title}字体颜色"`} value="${esc(value.color ?? control.color)}">`;
        if (control.text === undefined) {
          colorRows.push(`<label class="scene-color-row" ${row}>${title}${input}</label>`);
        } else {
          textRows.push(`<div class="scene-text-row" ${row}>
            <label>${title}<input type="text" maxlength="50000" data-member-field="text" value="${esc(value.text ?? control.text)}"></label>${input}
          </div>`);
        }
      }
    }
    return [['text', '文字与字体颜色', textRows], ['colors', '界面颜色', colorRows]]
      .filter(([, , rows]) => rows.length)
      .map(([id, label, rows]) => `<details class="scene-appearance" data-appearance="${id}">
        <summary>${label}</summary><div>${rows.join('')}</div></details>`).join('');
  }
  const spatialModes = { move: "移动", rotate: "旋转", scale: "缩放", pivot: "枢轴" };
  function spatialControls(ctx, anchor, value) {
    const mode = ctx.spatialMode || "move";
    const camera = anchor.type === "camera";
    const native = anchor.type === "model3d" || camera;
    const pivot = ctx.direct.spatialPivot();
    const prefix = { move: "world", rotate: "worldRotate", scale: "worldScale", pivot: "worldPivot" }[mode];
    const axes = camera && mode === "scale" ? [] : !native && (mode === "pivot" || mode === "scale") ? ["X", "Y"] : UnitSceneTransform.axes;
    const number = (key, axis, current) => `<label class="scene-axis-field" data-axis="${axis}">
      <span>${axis || (camera ? "推拉" : "等比")}</span><input type="number" step="any" ${mode === "scale" ? 'min="0.01" max="100"' : 'min="-100000" max="100000"'}
        aria-label="${esc(fields[key][0])}" data-group-field="${key}" value="${Number(current.toFixed(4))}"></label>`;
    return `<section class="scene-spatial">
      <div class="scene-spatial-tools" role="group" aria-label="三轴变换">${Object.entries(spatialModes).filter(([key]) => !camera || key !== "pivot").map(([key, name]) =>
        `<button type="button" data-spatial-mode="${key}" aria-pressed="${mode === key}">${camera && key === "rotate" ? "环绕" : camera && key === "scale" ? "推拉" : name}</button>`).join("")}</div>
      <label class="scene-axis-space">拖动坐标系<select data-axis-space>
        <option value="world" ${ctx.spatialSpace !== "local" ? "selected" : ""}>世界</option>
        <option value="local" ${ctx.spatialSpace === "local" ? "selected" : ""}>局部</option></select></label>
      <div class="scene-axis-values">${axes.map((axis, i) => {
        const key = prefix + axis;
        return number(key, axis, value[key] ?? (mode === "pivot" ? pivot[i] : fields[key][1]));
      }).join("")}${mode === "scale" ? number("worldScale", "", value.worldScale ?? 1) : ""}</div>
      ${mode === "rotate" ? `<div class="scene-quick-row">
        <button type="button" data-quick-rot="-90" title="绕 Y 轴向左转 90°">Y -90°</button>
        <button type="button" data-quick-rot="-15" title="绕 Y 轴向左微转 15°">Y -15°</button>
        <button type="button" data-quick-rot="0" title="重置三维旋转角度">旋转归零</button>
        <button type="button" data-quick-rot="15" title="绕 Y 轴向右微转 15°">Y +15°</button>
        <button type="button" data-quick-rot="90" title="绕 Y 轴向右转 90°">Y +90°</button>
      </div>` : ""}
      ${!camera ? `<div class="scene-quick-row">
        <button type="button" data-spatial-key-add title="在当前播放秒添加可拖动的三维路径关键点">＋ 在当前秒添加可拖动路径点</button>
      </div>` : ""}
      ${native ? '<p class="st-note">可直接拖动画面物体沿地面 XZ 移动（按住 Alt 沿垂直 XY 移动），或拖坐标轴 / 黄色路径节点</p>' : '<p class="st-note">分层平面 · 可直接拖动组件、坐标轴或黄色路径节点</p>'}
    </section>`;
  }
  function form(ctx) {
    const container = ctx.panel.querySelector('[data-fields]');
    const expanded = container.firstElementChild?.dataset.element === ctx.selected
      ? [...container.querySelectorAll('[data-appearance][open]')].map((section) => section.dataset.appearance) : [];
    container.replaceChildren();
    if (!ctx.selected) {
      container.innerHTML = '<p class="st-note">在画面中点选组件，或从列表选择。</p>';
      return;
    }
    const layer = ctx.data.scene.find((item) => item.id === ctx.selected);
    const heading = document.createElement('details');
    heading.className = 'scene-component';
    heading.dataset.element = ctx.selected;
    heading.open = true;
    const summary = document.createElement('summary');
    summary.textContent = ctx.groupName || layer?.name || ctx.selected;
    const body = document.createElement('div');
    if (ctx.glyphSelection?.length) {
      const selected = ctx.direct.selectedGlyphs();
      const label = selected.map(g => g.char).join("");
      summary.textContent = label ? `选中文字「${label.slice(0,30)}」 · ${selected.length} 字` : "所选文字当前未出现";
      body.innerHTML = `<div class="scene-glyph-tools">
        <label>颜色 <input type="color" data-glyph-color value="${esc((selected[0]?.color || "#ffffff").slice(0,7))}"></label>
        <button type="button" data-glyph-size="0.9">缩小</button><button type="button" data-glyph-size="1.1">放大</button>
        <button type="button" data-glyph-back>选回整组</button>
      </div><p class="st-note">拖动选区移动文字，拖动四角等比缩放。</p>`;
    } else if (ctx.direct.isIcon()) {
      const value = {...layer,...ctx.edits[layer.id]};
      body.innerHTML = (ctx.groupName ? ["groupX","groupY"] : ["x","y"])
        .map(key => slider(key, ctx.groupName ? "data-group-field" : "data-field", value[key])).join("");
    } else if (ctx.selectionIds?.length > 1) {
      summary.textContent = `已选 ${ctx.selectionIds.length} 个对象`;
      if (ctx.spatialMode === 'pivot') ctx.spatialMode = 'move';
      body.innerHTML = `<div class="scene-spatial-tools">${['move', 'rotate', 'scale'].map(key =>
        `<button type="button" data-spatial-mode="${key}" aria-pressed="${(ctx.spatialMode || 'move') === key}">${spatialModes[key]}</button>`).join('')}</div><p class="st-note">拖动画面上的坐标轴，一起调整选中的对象。</p>`;
    } else if (ctx.groupName) {
      const anchor = UnitScenePlayer.groupAnchor(ctx.groupName, ctx.data.scene);
      const value = { ...anchor, ...ctx.edits[anchor.id] };
      const spatial = UnitScenePlayer.spatialGroup(ctx.groupName, ctx.data.scene);
      body.innerHTML = (spatial ? spatialControls(ctx, anchor, value)
        : ["groupX", "groupY", "groupScale", "groupWidth"]
          .map(key => slider(key, "data-group-field", value[key])).join("")) + groupAppearance(ctx);
      for (const section of body.querySelectorAll('[data-appearance]')) {
        section.open = expanded.includes(section.dataset.appearance);
      }
    } else if (layer) {
      const spatial = ctx.direct.spatialValue();
      if (spatial) {
        if (layer.type === 'camera' && ctx.spatialMode === 'pivot') ctx.spatialMode = 'move';
        body.innerHTML = spatialControls(ctx, layer, spatial.value);
      }
      if (!spatial || !['model3d', 'camera'].includes(layer.type)) {
        const appearance = document.createElement('div');
        memberForm(ctx, layer, appearance);
        body.append(appearance);
        if (layer.imageControls?.length) body.insertAdjacentHTML('beforeend', groupAppearance(ctx));
      }
    }
    for (const input of body.querySelectorAll('input[type=range]')) {
      Studio.updateSceneSlider(input, Number(input.getAttribute('value')));
    }
    heading.append(summary, body);
    container.append(heading);
  }
  function memberForm(ctx, layer, group) {
    const value = { ...layer, ...ctx.edits[layer.id] };
    if (layer.type === "text") {
      const item = textField(ctx, layer);
      value.text = item.text;
      value.color = item.color;
    }
    const motion = Studio.sceneHasMotion(value, ctx.seconds || 0);
    const shadow = Studio.sceneIsShadow(layer);
    const names = shadow ? ["scale", "feather"] : ["x", "y", "scale"];
    if (layer.gridSpacing) names.unshift("gridSpacing","gridWidth");
    if (!shadow && layer.type !== "camera") names.push("z", "opacity");
    if (layer.type === "camera" || layer.worldText || layer.rotation || motion) names.push("rotation");
    if (motion) names.push("speed");
    if (layer.type === "text") names.push("fontSize");
    if (layer.type === "image" && !shadow) names.push("hue");
    if (!shadow && (layer.type === "rect" || layer.width)) names.push("width");
    if (!shadow && (layer.type === "rect" || layer.height)) names.push("height");
    const text =
      layer.type === "text"
        ? `<label class="scene-text">文字内容<textarea data-field="text">${esc(value.text)}</textarea></label>`
        : "";
    const keys = value.keys || [];
    const movement = `<div class="scene-motion"><label>运动关键点<select data-key-select><option value="-1">基础参数</option>${keys.map((k, i) => `<option value="${i}">${k.t.toFixed(2)} 秒</option>`).join("")}</select></label><button type="button" data-key-add>在播放头设点</button></div>`;
    const key = ctx.keyLayer === layer.id && keys[ctx.keyIndex];
    group.innerHTML =
      (motion ? movement : "") +
      (key
        ? ["x", "y", "scale", "rotation", "opacity"]
            .map((keyName) => slider(keyName, 'data-key-field', key[keyName]))
            .join("")
        : text +
          (["text", "rect", "path"].includes(layer.type) && !shadow
            ? `<label>颜色<input type="color" data-field="color" value="${esc((value.color || "#ffffff").slice(0, 7))}"></label>`
            : "") +
          names
            .map((name) => slider(name, 'data-field', value[name]))
            .join(""));
    const select = group.querySelector("[data-key-select]");
    if (!select) return;
    select.value = key ? ctx.keyIndex : -1;
    select.onchange = () => {
      ctx.keyLayer = layer.id;
      ctx.keyIndex = Number(select.value);
      form(ctx);
    };
    group.querySelector("[data-key-add]").onclick = () => {
      const t = Math.max(0, Number(((clock - (value.start || 0)) * (value.speed || 1)).toFixed(3)));
      const next = structuredClone(keys);
      if (!next.some((k) => k.t === t)) {
        const { x, y, scale, rotation, opacity } = UnitScenePlayer.pose({ keys }, t);
        next.push({ t, x, y, scale, rotation, opacity });
        next.sort((a, b) => a.t - b.t);
      }
      (ctx.edits[layer.id] ||= {}).keys = next;
      ctx.keyLayer = layer.id;
      ctx.keyIndex = next.findIndex((k) => k.t === t);
      changed(ctx);
      form(ctx);
    };
  }
  function persist(ctx) {
    embedded?.changed(ctx.edits);
    try {
      localStorage.setItem(
        ctx.key,
        JSON.stringify({ version: ctx.version, edits: ctx.edits, steps: ctx.steps, cursor: ctx.cursor }),
      );
    } catch {
      note(ctx, "本地历史存储空间不足，本次编辑仍可撤销。");
    }
  }
  function historyUI(ctx) {
    const picker = ctx.panel.querySelector("[data-history]");
    picker.replaceChildren(
      new Option("0 · 原始画面", 0),
      ...ctx.steps.map((s, i) => new Option(i + 1 + " · " + s.label, i + 1)),
    );
    picker.value = ctx.cursor;
    ctx.panel.querySelector("[data-undo]").disabled = !ctx.cursor;
    ctx.panel.querySelector("[data-redo]").disabled = ctx.cursor === ctx.steps.length;
  }
  function changed(ctx, label) {
    if(ctx.scrubbing) { paint(ctx); return; }
    const delta = [];
    for (const id of new Set([...Object.keys(ctx.previous), ...Object.keys(ctx.edits)])) {
      const before = ctx.previous[id] || {},
        after = ctx.edits[id] || {};
      for (const k of new Set([...Object.keys(before), ...Object.keys(after)]))
        if (JSON.stringify(before[k]) !== JSON.stringify(after[k]))
          delta.push([id, k, before[k] ?? null, structuredClone(after[k] ?? null)]);
    }
    if (!delta.length) return;
    const ids = new Set(delta.map((d) => d[0]));
    const name =
      ids.size === 1 ? ctx.data.scene.find((l) => ids.has(l.id))?.name || delta[0][0] : ids.size + " 个元素";
    ctx.steps.splice(ctx.cursor, Infinity, {
      label:
        label ||
        name +
          " · " +
          [
            ...new Set(
              delta.map((d) => fields[d[1]]?.[0] || { keys: "关键点", text: "文字", textFlow:"文字排版", movePath:"运动轨迹", groupPath:"组运动轨迹", worldPath:"空间轨迹", color: "颜色" }[d[1]] || d[1]),
            ),
          ].join("、"),
      delta,
    });
    ctx.cursor++;
    ctx.previous = structuredClone(ctx.edits);
    paint(ctx);
    historyUI(ctx);
    note(ctx, "已预览修改 · 可保存参数");
    persist(ctx);
  }
  function applyDelta(edits, step, forward, ids) {
    for (const [id, k, before, after] of step.delta) {
      if (ids && !ids.includes(id)) continue;
      const v = forward ? after : before;
      if (v !== null) (edits[id] ||= {})[k] = structuredClone(v);
      else if (edits[id]) {
        delete edits[id][k];
        if (!Object.keys(edits[id]).length) delete edits[id];
      }
    }
  }
  function restore(ctx, to, ids) {
    if (ctx.busy || !Number.isInteger(to) || to < 0 || to > ctx.steps.length) return;
    let i = ctx.cursor;
    while (i !== to) {
      const forward = i < to;
      applyDelta(ctx.edits, ctx.steps[forward ? i++ : --i], forward, ids);
    }
    if (ids) changed(ctx, "恢复所选元素");
    else {
      ctx.cursor = to;
      ctx.previous = structuredClone(ctx.edits);
      paint(ctx);
      persist(ctx);
      historyUI(ctx);
    }
    ctx.keyIndex = -1;
    const input = document.activeElement;
    const row = input?.closest("[data-live-element]");
    if (row && ctx.panel.contains(row)) {
      const layer = ctx.data.scene.find(l => l.id === row.dataset.liveElement);
      if (layer?.type === "text" && !row.dataset.liveControl) {
        const item = textField(ctx,layer);
        for (const control of row.querySelectorAll("[data-live-field]")) {
          control.value = item[control.dataset.liveField];
        }
      }
    }
    form(ctx);
  }
  function mode(ctx, code) {
    if (code) codeView(ctx, embedded
      ? ctx.data.scene.map(l => JSON.stringify({ ...l, ...ctx.edits[l.id] })).join("\n")
      : ctx.preview?.data.code);
    const pre = ctx.panel.querySelector("pre");
    pre.hidden = !code;
    if (code) pre.scrollTop = pre.scrollHeight;
    ctx.panel.querySelector("[data-controls]").hidden = code;
    ctx.panel.querySelector("[data-toggle]").textContent = code ? "元素参数" : "场景代码";
  }
  function isLayerVisibleAtSecond(layer, scene, edits, sec) {
    if (!layer || layer.type === "camera" || layer.role === "background" || Studio.sceneIsShadow(layer)) return false;
    const duration = scene[0]?.duration ?? Infinity;
    const merged = { ...layer, ...edits[layer.id] };
    if (layer.type === "model3d") {
      const started = (layer.model?.at || 0) + (merged.start || 0);
      return sec >= Math.max(0, started - 0.15) && sec < (merged.end ?? duration);
    }
    if (layer.worldText) {
      const host = scene.find((item) => item.type === "model3d" && item.id === layer.worldText.model);
      if (host) {
        const hostMerged = { ...host, ...edits[host.id] };
        const hostStart = (host.model?.at || 0) + (hostMerged.start || 0);
        if (sec <= hostStart + 0.004 || sec >= (hostMerged.end ?? duration)) return false;
      }
      return sec >= (merged.start || 0) && sec < (merged.end ?? duration);
    }
    if (sec < (merged.start || 0) || sec >= (merged.end ?? duration)) return false;
    return UnitScenePlayer.pose(merged, sec).opacity > 0.005;
  }
  function renderLiveSecond(ctx, force = false) {
    const host = ctx.panel?.querySelector("[data-live-second]");
    if (!host || !ctx.data?.scene) return;
    if (!force && host.contains(document.activeElement) && document.activeElement.matches("input,textarea")) return;
    const scene = ctx.data.scene;
    const sec = Math.min(scene[0].duration, Math.max(0, clock || 0));
    const visibleLayers = scene.slice(1).filter((layer) => isLayerVisibleAtSecond(layer, scene, ctx.edits || {}, sec));
    const groups = new Map();
    const seenText = new Set();
    const blocks = UnitScenePlayer.textBlocks(scene);
    for (const layer of visibleLayers) {
      const gName = UnitScenePlayer.groupName(layer, scene, sec);
      const bucketKey = gName ? `group:${gName}` : `layer:${layer.id}`;
      if (!groups.has(bucketKey)) {
        const anchor = gName ? UnitScenePlayer.groupAnchor(gName, scene) : layer;
        groups.set(bucketKey, {
          key: bucketKey,
          groupName: gName,
          title: gName || layer.name || layer.id,
          pickId: ctx.pickLayers ? layer.id : (anchor?.id || layer.id),
          layers: [],
          texts: [],
        });
      }
      const bucket = groups.get(bucketKey);
      bucket.layers.push(layer);
      const edit = ctx.edits?.[layer.id] || {};
      if (layer.type === "text") {
        const id = blocks.get(layer.id)?.[0].id || layer.id;
        if (!seenText.has(id)) bucket.texts.push(textField(ctx,layer));
        seenText.add(id);
      }
      for (const control of layer.imageControls || []) {
        if (control.text === undefined) continue;
        const cVal = edit.imageEdits?.[control.id] ?? layer.imageEdits?.[control.id] ?? {};
        bucket.texts.push({
          layerId: layer.id,
          controlId: control.id,
          label: control.name || control.id,
          text: cVal.text ?? control.text ?? "",
          color: (cVal.color ?? control.color ?? "#ffffff").slice(0, 7),
          multiline: false,
        });
      }
    }
    const entries = [...groups.values()];
    const totalTexts = entries.reduce((sum, entry) => sum + entry.texts.length, 0);
    const sig = JSON.stringify([
      sec.toFixed(2),
      ctx.selected,
      ctx.pickLayers,
      entries.map((e) => [e.pickId, e.title, e.texts.map((t) => [t.layerId, t.controlId, t.text, t.color])]),
    ]);
    const timeTag = host.querySelector("[data-live-time]");
    if (timeTag) timeTag.textContent = `${sec.toFixed(2)}s · ${entries.length} 组内容 / ${totalTexts} 处文字`;
    if (!force && ctx.liveSecondSig === sig) return;
    ctx.liveSecondSig = sig;
    const body = host.querySelector("[data-live-body]");
    if (!body) return;
    if (!entries.length) {
      body.innerHTML = '<p class="st-note">当前这一秒画面中没有可编辑的组件或文字。</p>';
      return;
    }
    const chipsHtml = `<div class="scene-live-chips" aria-label="当前秒可见组件组">${entries.map((entry) => {
      const selected = ctx.selected === entry.pickId || (entry.groupName && ctx.groupName === entry.groupName);
      return `<button type="button" class="scene-live-chip${selected ? " is-selected" : ""}" data-live-pick="${esc(entry.pickId)}" title="点击选中并拖动/旋转该组">${esc(entry.title)}</button>`;
    }).join("")}</div>`;
    const textGroups = entries.filter((entry) => entry.texts.length > 0);
    const textsHtml = textGroups.length
      ? textGroups.map((entry) => `<div class="scene-live-group">
          <div class="scene-live-group-head">
            <strong>${esc(entry.title)}</strong>
            <button type="button" data-live-pick="${esc(entry.pickId)}">定位组件组</button>
          </div>
          ${entry.texts.map((item) => `<div class="scene-live-text-row" data-live-element="${esc(item.layerId)}" ${item.controlId ? `data-live-control="${esc(item.controlId)}"` : ""}>
            <label>${esc(item.label)}${item.multiline
              ? `<textarea rows="${Math.min(4,Math.max(item.text.split("\n").length, Math.ceil(item.text.length/23)))}" maxlength="50000" data-live-field="text">\n${esc(item.text)}</textarea>`
              : `<input type="text" maxlength="50000" data-live-field="text" value="${esc(item.text)}">`}</label>
            <input type="color" data-live-field="color" aria-label="${esc(item.label)}颜色" value="${esc(item.color)}">
          </div>`).join("")}
        </div>`).join("")
      : '<p class="st-note">当前这一秒画面中没有文字图层；点击上方标签可直接选中当前秒的组件组。</p>';
    body.innerHTML = chipsHtml + textsHtml;
  }
  function paint(ctx) {
    ctx.seconds = clock;
    ctx.frameSize = S.doc?.canvas?.width+"x"+S.doc?.canvas?.height;
    const playing = S.playing && !dialog;
    ctx.inspectFrame = !playing;
    const performance = playing && S.doc.settings.previewMode === "performance";
    ctx.performancePreview = performance;
    if (playing) ctx.direct?.hide();
    const pending = ctx.pending = ctx.draw?.(Math.min(ctx.data.scene[0].duration, Math.max(0, clock)), ctx.edits, !playing, playing, performance);
    if (!playing) renderLiveSecond(ctx);
    pending?.catch((error) => {
      if (active === ctx && ctx.pending === pending) {
        ctx.seconds = undefined;
        note(ctx, `图片读取失败 · ${error.message}`);
      }
    });
  }
  function note(ctx, text) {
    const status = ctx.panel.querySelector("[role=status]");
    if (status.textContent !== text) status.textContent = text;
  }
  function animationHidden() {
    return !dialog && Boolean(S.doc?.tracks.find((track) => track.type === "animation")?.hidden);
  }
  function migrateSceneEdits(scene, edits) {
    const mapped = {};
    for (const layer of scene.slice(1)) {
      const values = edits?.[layer.id];
      if (!values) continue;
      if (layer.type !== "model3d") {
        mapped[layer.id] = values;
        continue;
      }
      const { groupX, groupY, groupScale, groupWidth } = values;
      mapped[layer.id] = Object.fromEntries(Object.entries({
        worldX: groupX == null ? undefined : groupX / 150,
        worldY: groupY == null ? undefined : -groupY / 150,
        worldScale: groupScale,
        worldScaleX: groupWidth,
      }).filter(([, value]) => Number.isFinite(value)));
    }
    return mapped;
  }
  async function refreshLivePreview(ctx) {
    if (ctx.previewing || !ctx.code || !ctx.codeHash || ctx.previewHash === ctx.codeHash) return;
    ctx.previewing = true;
    ctx.previewHash = ctx.codeHash;
    try {
      const data = await api.readUnitScene(ctx.target);
      if (active !== ctx || ctx.finishing || !data.preview) return;
      const draw = await UnitScenePlayer.create(ctx.canvas, data.preview.scene, data.preview.assets, undefined, { preview: true, editorialCanvas:layoutFor(data.preview,ctx.target) });
      if (active !== ctx || ctx.finishing) return;
      ctx.data = data.preview;
      ctx.draw = draw;
      ctx.canvas.hidden = false;
      paint(ctx);
    } catch {
      // Keep the previous frame while a scene record or an image is being written.
    } finally {
      ctx.previewing = false;
    }
  }
  function ready(ctx, preview) {
    const { data, canvas, draw } = preview;
    canvas.hidden = true;
    canvas.style.zIndex = ctx.canvas.style.zIndex;
    ctx.canvas.replaceWith(canvas);
    ctx.canvas = canvas;
    ctx.preview = preview;
    ctx.glyphSelection = null;
    ctx.pickLayers ??= false;
    ctx.panel.querySelector('[data-scene-pick-layers]').setAttribute('aria-pressed', String(ctx.pickLayers));
    ctx.direct = Studio.sceneSelection(
      ctx,
      () => form(ctx),
      () => changed(ctx),
      () => paint(ctx),
      () => {
        if (!dialog && S.rightTab !== "scene") app.setRightTab("scene");
        (embedded?.review || window.studioReview)?.select(ctx.target, ctx, dialog ? null : (S.hoverTime ?? S.time));
        ctx.panel.querySelector(".scene-component")?.scrollIntoView({ block: "nearest" });
      },
    );
    preview.inspect = (...args) => {
      if (active !== ctx) return;
      canvas.hidden = animationHidden();
      if (args[0]) ctx.direct.frame(...args);
      else ctx.direct.hide();
    };
    ctx.data = data;
    ctx.draw = draw;
    ctx.edits = structuredClone(data.edits || {});
    ctx.savedEdits = JSON.stringify(ctx.edits);
    ctx.version = data.version;
    ctx.steps = [];
    ctx.cursor = 0;
    ctx.previous = {};
    const local = localStorage.getItem(ctx.key);
    if (local) {
      try {
        const draft = JSON.parse(local);
        if (draft.version === data.version) {
          ctx.edits = draft.edits;
          if (Array.isArray(draft.steps)) {
            ctx.steps = draft.steps;
            ctx.cursor = draft.cursor;
            ctx.previous = structuredClone(ctx.edits);
          }
        } else if (draft.version === data.scene[0].world3d?.fromVersion) {
          ctx.edits = migrateSceneEdits(data.scene, draft.edits);
        }
      } catch {}
    }
    changed(ctx, "已有调整");
    historyUI(ctx);
    if (ctx.seconds !== clock) paint(ctx);
    if (dialog) {
      const range = dialog.querySelector("[type=range]");
      range.max = data.scene[0].duration;
      range.disabled = false;
    }
    ctx.bricks.complete();
    note(ctx, "点选画面组件即可展开参数，并加入智能助手上下文。");
    ctx.panel.querySelector("[data-toggle]").hidden = false;
    mode(ctx, false);
  }
  async function poll(ctx) {
    if (active !== ctx) return;
    try {
      const read = () => api.readUnitScene({ ...ctx.target, codeHash: ctx.codeHash, codeOnly: true });
      const reusable = !ctx.working && !ctx.revising;
      let preview = reusable ? getPreview(ctx.key, ctx.sceneStamp, ctx.sceneVersion) : undefined;
      if (!preview && reusable && ctx.sceneVersion !== undefined)
        preview = rememberPreview({ ...ctx.target, sceneStamp: ctx.sceneStamp, sceneVersion: ctx.sceneVersion }, read);
      const data = preview?.data ?? await (preview?.loading || read());
      if (active !== ctx) return;
      if (!data.ok) throw Error(data.error);
      if (data.codeHash) ctx.codeHash = data.codeHash;
      const previousKind = ctx.codeKind;
      if (typeof data.code === "string") ctx.codeKind = data.codeKind || "scene";
      const changed = typeof data.code === "string" && (data.code !== ctx.code || ctx.codeKind !== previousKind);
      const authoring = data.status === "production_running" && data.phase === "scene_authoring";
      if (data.status === waiting) {
        ctx.panel.dataset.authoring = "false";
        ctx.finishing = true;
        for (const task of timelineTasks.values()) {
          if (task.target.reviewId !== ctx.target.reviewId || task.finished) continue;
          task.finished = true;
          clearTimeout(task.timer);
          task.bricks.complete();
        }
        if (!preview) {
          preview = rememberPreview(ctx.target, () => data);
          await preview.loading;
        }
        if (active === ctx) ready(ctx, preview);
        return;
      }
      ctx.panel.dataset.authoring = String(authoring);
      codeView(ctx, data.code);
      if (authoring) {
        if (ctx.lastActivityAt !== data.lastActivityAt) {
          ctx.lastActivityAt = data.lastActivityAt;
          const activityTime = Date.parse(data.lastActivityAt);
          ctx.lastActivityLabel = Number.isFinite(activityTime)
            ? ` · 最近活动 ${new Date(activityTime).toLocaleTimeString("zh-CN", { hour12: false })}` : "";
        }
        const progress = ctx.codeKind === "preparation"
          ? "尚未写入场景代码 · 下方是场景导出脚本"
          : ctx.code ? `已写入场景代码 · ${ctx.code.length.toLocaleString("zh-CN")} 字符`
            : "尚未写入场景代码";
        const activity = data.stage === "codex_command_execution" ? " · 后台执行命令"
          : data.stage === "codex_file_change" ? " · 后台写入文件" : "";
        note(ctx, progress + activity + (ctx.lastActivityLabel || ""));
      } else {
        note(ctx, data.message || "正在准备场景代码…");
      }
      if (
        ![
          "queued",
          "starting",
          "preparing",
          "running",
          "production_running",
          "preflight_running",
          "revision_running",
        ].includes(data.status)
      ) {
        ctx.bricks.pause();
        return;
      }
      if (changed || ctx.retryBricks) ctx.bricks.progress(ctx.codeKind === "scene" ? ctx.code : "");
      ctx.retryBricks = false;
      if (authoring && ctx.codeKind === "scene") void refreshLivePreview(ctx);
      ctx.timer = setTimeout(() => poll(ctx), authoring ? livePollInterval : 550);
    } catch (error) {
      if (active === ctx) {
        ctx.panel.dataset.authoring = "false";
        ctx.bricks.pause();
        ctx.retryBricks = true;
        note(ctx, error.message);
        ctx.panel.querySelector("[data-retry]").hidden = false;
      }
    }
  }
  function savedScene(ctx, version, edits) {
    ctx.version = version;
    ctx.savedEdits = JSON.stringify(edits);
    if (ctx.preview) {
      ctx.preview.version = version;
      ctx.preview.data.version = version;
      ctx.preview.data.edits = structuredClone(edits);
    }
    if (active?.preview && active !== ctx && active.preview === ctx.preview) {
      active.version = version;
      active.savedEdits = ctx.savedEdits;
      persist(active);
    } else {
      persist(ctx);
    }
  }
  async function submit(ctx, render) {
    if (ctx.busy || !ctx.data) return;
    const invalid = ctx.panel.querySelector("input:invalid");
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    ctx.busy = true;
    ctx.panel.querySelector("fieldset").disabled = true;
    try {
      const edits = structuredClone(ctx.edits);
      const result = await api.controlUnitProduction({
        ...ctx.target,
        version: ctx.version,
        edits,
        ...(render && ctx.data.editorialCanvas ? {editorialCanvas:layoutFor(ctx.data,ctx.target)()} : {}),
        action: render ? "render_scene" : "save_scene",
      });
      if (!result.ok) throw Error(result.error);
      if (!render) {
        savedScene(ctx, result.version, edits);
        if (active === ctx) note(ctx, "参数已保存到制作任务");
      } else {
        scenePreviews.delete(ctx.key);
        localStorage.removeItem(ctx.key);
        if (active?.key === ctx.key) {
          stop();
          if (dialog) dialog.close();
          empty();
          if (S.active) app.setRightTab("chat");
        }
        app.toast("已按当前参数提交最终渲染");
        await refreshProjectsPreservingSelection();
      }
    } catch (error) {
      if (active === ctx) note(ctx, error.message);
    } finally {
      ctx.busy = false;
      if (active === ctx) ctx.panel.querySelector("fieldset").disabled = false;
    }
  }
  async function saveForRevision(key) {
    const ctx = active;
    if (!ctx?.steps || !ctx.edits) return undefined;
    const { projectId, unitId, renderJobId, taskInstanceId } = ctx.target;
    if ([projectId, unitId, renderJobId, taskInstanceId].filter(Boolean).join('/') !== key) return undefined;
    if (ctx.busy || ctx.scrubbing) throw new Error('请先完成当前场景参数调整。');
    if (JSON.stringify(ctx.edits) === ctx.savedEdits) return ctx.version;
    ctx.busy = true;
    try {
      const edits = structuredClone(ctx.edits);
      const result = await api.controlUnitProduction({ ...ctx.target, version: ctx.version, edits, action: 'save_scene' });
      if (!result.ok) throw new Error(result.error);
      savedScene(ctx, result.version, edits);
      return ctx.version;
    } finally {
      ctx.busy = false;
    }
  }
  function mount(t, panel, stage) {
    const { sceneStamp = '', sceneVersion, revising = false, working } = t;
    const identity = sceneIdentity(t);
    const key = sceneKey(identity);
    if (revising) scenePreviews.delete(key);
    if (active?.key === key && active.panel === panel && active.sceneStamp === sceneStamp && active.revising === revising
      && !(sceneVersion > (active.version ?? active.sceneVersion))) return;
    stop();
    const canvas = document.createElement("canvas");
    canvas.className = "unit-scene-canvas";
    canvas.hidden = true;
    stage.append(canvas);
    const ctx = (active = { key, target: identity, sceneStamp, sceneVersion, revising, working, panel, canvas, code: "" });
    panel.innerHTML = `<header><strong>单元动画 <small>${esc(t.unitId.toUpperCase())}</small></strong><button data-toggle hidden>场景代码</button></header><p role="status">正在读取场景…</p><button data-retry hidden>重新读取</button><pre aria-label="实时场景代码"></pre><fieldset data-controls hidden><label>画面组件<select></select></label><div data-fields></div><div class="scene-history"><button data-undo>撤销</button><button data-redo>重做</button><details><summary>历史记录</summary><select data-history aria-label="历史版本"></select><button data-jump>回到此步</button><button data-one>仅恢复所选到此步</button><button data-reset>恢复整个单元初始状态</button></details></div><footer><button data-save>保存参数</button><button data-render>最终渲染</button></footer></fieldset>`;
    panel.querySelector("[data-toggle]").onclick = () => {
      mode(ctx, panel.querySelector("pre").hidden);
    };
    panel.querySelector("[data-retry]").onclick = (e) => {
      e.target.hidden = true;
      poll(ctx);
    };
    panel.querySelector('select').onchange = (e) => ctx.direct.pick(e.target.value);
    const pickMode = document.createElement('div');
    pickMode.className = 'scene-pick-mode';
    pickMode.innerHTML = `<button type="button" data-scene-pick-layers aria-pressed="false">逐层点选</button><small>单击选组 · 双击选细节 · Shift 拖动框选 · Ctrl 加减选</small>`;
    panel.querySelector('[data-fields]').before(pickMode);
    pickMode.firstElementChild.onclick = () => ctx.direct.setPickLayers(!ctx.pickLayers);
    const motionMode = document.createElement("label");
    motionMode.className = "scene-move-mode";
    motionMode.innerHTML = `拖动位置<select data-move-mode>
      <option value="auto">自动 · 固定物体整段移动，运动物体改轨迹</option>
      <option value="all">整段平移 · 保留原路径</option>
      <option value="path">调整轨迹 · 经过当前播放头位置</option></select>`;
    motionMode.querySelector("select").onchange = event => {
      ctx.moveMode = event.target.value;
      ctx.direct?.refreshMotionPath();
    };
    pickMode.after(motionMode);
    const liveSecond = document.createElement('details');
    liveSecond.className = 'scene-live-second';
    liveSecond.dataset.liveSecond = 'true';
    liveSecond.open = true;
    liveSecond.innerHTML = `<summary><span>当前秒内容与文字</span><small data-live-time>0.00s</small></summary><div class="scene-live-body" data-live-body></div>`;
    panel.querySelector('[data-fields]').before(liveSecond);
    liveSecond.onclick = (event) => {
      const pickBtn = event.target.closest('[data-live-pick]');
      if (!pickBtn) return;
      event.preventDefault();
      ctx.direct?.pickGroup(pickBtn.dataset.livePick);
      renderLiveSecond(ctx, true);
    };
    liveSecond.oncompositionend = event => liveSecond.oninput(event);
    liveSecond.oninput = (event) => {
      if (event.isComposing) return;
      const row = event.target.closest('[data-live-element]');
      const field = event.target.dataset.liveField;
      if (!row || !field || !event.target.validity.valid) return;
      const id = row.dataset.liveElement;
      const layer = ctx.data.scene.find((item) => item.id === id);
      if (!layer) return;
      if (row.dataset.liveControl) {
        const control = layer.imageControls?.find((item) => item.id === row.dataset.liveControl);
        if (!control) return;
        const edit = (ctx.edits[id] ||= {});
        edit.imageEdits ||= structuredClone(layer.imageEdits || {});
        (edit.imageEdits[control.id] ||= {})[field] = event.target.value;
        changed(ctx, `${control.name} · ${field === 'text' ? '文字' : '颜色'}`);
      } else {
        editText(ctx, layer, field, event.target.value);
        changed(ctx, `${layer.name || id} · ${field === 'text' ? '文字' : '颜色'}`);
      }
      if (ctx.selected) form(ctx);
    };
    const controls = panel.querySelector('[data-fields]');
    controls.onclick = (event) => {
      if (event.target.hasAttribute("data-glyph-back")) return ctx.direct.clearGlyphs();
      if (event.target.dataset.glyphSize) return ctx.direct.scaleGlyphs(Number(event.target.dataset.glyphSize));
      const quickRot = event.target.closest("[data-quick-rot]");
      if (quickRot) {
        const deg = Number(quickRot.dataset.quickRot);
        const spatial = ctx.direct?.spatialValue?.();
        if (spatial) {
          if (deg === 0) {
            for (const axis of ["worldRotateX", "worldRotateY", "worldRotateZ"]) ctx.direct.setGroupField(axis, 0);
          } else {
            ctx.direct.setGroupField("worldRotateY", Number(((spatial.value.worldRotateY || 0) + deg).toFixed(2)));
          }
          form(ctx);
          ctx.direct.refreshGizmo();
        }
        return;
      }
      if (event.target.closest("[data-spatial-key-add]")) {
        const anchor = ctx.groupName
          ? UnitScenePlayer.groupAnchor(ctx.groupName, ctx.data.scene)
          : ctx.data.scene.find((item) => item.id === ctx.selected);
        if (anchor && anchor.type !== "camera") {
          const merged = { ...anchor, ...ctx.edits[anchor.id] };
          const t = Math.max(0, Number(((clock - (merged.start || 0)) * (merged.speed || 1)).toFixed(3)));
          const next = structuredClone(merged.keys || []);
          const p = UnitScenePlayer.pose(merged, clock);
          const wx = Number((p.worldX - (merged.worldX || 0)).toFixed(4));
          const wy = Number((p.worldY - (merged.worldY || 0)).toFixed(4));
          const wz = Number((p.worldZ - (merged.worldZ || 0)).toFixed(4));
          if (!next.length && t > 0) next.push({ t: 0, worldX: 0, worldY: 0, worldZ: 0, ease: "smooth" });
          const existingIdx = next.findIndex((k) => Math.abs(k.t - t) < 0.005);
          if (existingIdx >= 0) Object.assign(next[existingIdx], { worldX: wx, worldY: wy, worldZ: wz });
          else {
            next.push({ t, worldX: wx, worldY: wy, worldZ: wz, ease: "smooth" });
            next.sort((a, b) => a.t - b.t);
          }
          (ctx.edits[anchor.id] ||= {}).keys = next;
          ctx.keyLayer = anchor.id;
          ctx.keyIndex = next.findIndex((k) => Math.abs(k.t - t) < 0.005);
          changed(ctx, `${anchor.group || anchor.name || anchor.id} · 添加三维路径点`);
          form(ctx);
        }
        return;
      }
      const mode = event.target.closest("[data-spatial-mode]")?.dataset.spatialMode;
      if (!mode) return;
      ctx.spatialMode = mode;
      form(ctx);
      ctx.direct.refreshGizmo();
    };
    controls.onchange = (event) => {
      if (!event.target.matches("[data-axis-space]")) return;
      ctx.spatialSpace = event.target.value;
      ctx.direct.refreshGizmo();
    };
    controls.onpointerdown = (event) => {
      const input = event.target;
      if (input.type !== 'range' || event.button !== 0 || ctx.scrubbing) return;
      ctx.scrubbing = true;
      const finish = (end) => {
        if (end.pointerId !== event.pointerId) return;
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        ctx.scrubbing = false;
        changed(ctx);
      };
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    };
    controls.oncompositionend = event => controls.oninput(event);
    controls.oninput = (e) => {
      if (e.isComposing) return;
      if (e.target.hasAttribute("data-glyph-color")) return ctx.direct.tintGlyphs(e.target.value);
      if (e.target.type === 'range') Studio.updateSceneSlider(e.target);
      if (e.target.dataset.groupField) {
        const key = e.target.dataset.groupField,
          v = e.target.valueAsNumber;
        if (Number.isFinite(v) && e.target.validity.valid) ctx.direct.setGroupField(key, v);
        return;
      }
      const row = e.target.closest("[data-element]");
      const id = row?.dataset.element;
      if (!id) return;
      const memberField = e.target.dataset.memberField;
      if (row.dataset.imageControl && memberField) {
        if (!e.target.validity.valid) return;
        const layer = ctx.data.scene.find((item) => item.id === id);
        const control = layer.imageControls.find((item) => item.id === row.dataset.imageControl);
        const edit = (ctx.edits[id] ||= {});
        edit.imageEdits ||= structuredClone(layer.imageEdits || {});
        (edit.imageEdits[control.id] ||= {})[memberField] = e.target.value;
        changed(ctx, `${control.name} · ${memberField === 'text' ? '文字' : '颜色'}`);
        return;
      }
      const keyField = e.target.dataset.keyField;
      if (keyField) {
        const v = e.target.valueAsNumber;
        if (
          !Number.isFinite(v) ||
          (keyField === "scale" && v <= 0) ||
          (keyField === "opacity" && (v < 0 || v > 1))
        )
          return;
        const edits = (ctx.edits[id] ||= {});
        edits.keys ||= structuredClone(ctx.data.scene.find((l) => l.id === id).keys);
        edits.keys = edits.keys.map((k, i) => (i === ctx.keyIndex ? { ...k, [keyField]: v } : k));
        changed(ctx);
        return;
      }
      const n = memberField || e.target.dataset.field;
      if (
        !n ||
        !e.target.validity.valid ||
        (!["text", "color"].includes(n) && !Number.isFinite(e.target.valueAsNumber))
      )
        return;
      const layer = ctx.data.scene.find(l => l.id === id);
      if (layer.type === "text" && ["text","color"].includes(n)) {
        editText(ctx, layer, n, e.target.value);
        changed(ctx);
        return;
      }
      (ctx.edits[id] ||= {})[n] =
        n === "color"
          ? e.target.value +
            ((ctx.edits[id]?.color ?? ctx.data.scene.find((l) => l.id === id)?.color) || "").slice(7)
          : n === "text"
            ? e.target.value
            : e.target.valueAsNumber;
      changed(ctx);
    };
    const index = () => Number(panel.querySelector("[data-history]").value);
    panel.querySelector("[data-undo]").onclick = () => restore(ctx, ctx.cursor - 1);
    panel.querySelector("[data-redo]").onclick = () => restore(ctx, ctx.cursor + 1);
    panel.querySelector("[data-jump]").onclick = () => restore(ctx, index());
    panel.querySelector("[data-one]").onclick = () =>
      restore(
        ctx,
        index(),
        ctx.groupName
          ? [...groupLayers(ctx).map((layer) => layer.id), UnitScenePlayer.groupAnchor(ctx.groupName, ctx.data.scene).id]
          : ctx.group || [ctx.selected],
      );
    panel.querySelector("[data-reset]").onclick = () => {
      ctx.edits = {};
      changed(ctx, "恢复整个单元初始状态");
      form(ctx);
    };
    if (embedded) {
      panel.querySelector("[data-save]").onclick = embedded.save;
      panel.querySelector("[data-render]").hidden = true;
      ctx.bricks = { complete() {}, dispose() {} };
      return ctx;
    }
    panel.querySelector("[data-save]").onclick = () => submit(ctx, false);
    panel.querySelector("[data-render]").onclick = () => submit(ctx, true);
    ctx.bricks = Studio.sceneBricks.attach({ ...ctx, canFly: () => ctx.codeKind === "scene" });
    poll(ctx);
  }
  function frame(time) {
    if (dialog || !S.active || !S.doc || S.roughJobId) return;
    const span = spans.find((s) => time >= s.start && time < s.end);
    currentSpan = span;
    const id = span?.id;
    clock = span ? (span.offset + (time - span.start) * span.speed) / 1000 : 0;
    if (id !== lastUnit) {
      lastUnit = id;
      const t = target(id);
      if (t) {
        const entering = active?.target.reviewId !== t.reviewId;
        mount(t, byId("stUnitScene"), byId("stStage"));
        if (entering && !S.playing && S.rightTab !== "scene") app.setRightTab("scene");
      } else {
        stop();
        empty();
      }
      preloadNear(time);
    }
    if (active?.draw) {
      if (animationHidden()) {
        active.canvas.hidden = true;
        active.seconds = undefined;
        active.direct?.hide();
      } else {
        if (!active.preview) active.canvas.hidden = false;
        const inspect = !S.playing;
        const performance = !inspect && S.doc.settings.previewMode === "performance";
        const fps = performance ? 24 : 30;
        const seek = !inspect
          ? Math.floor(clock * fps) !== Math.floor(active.seconds * fps)
          : active.seconds !== clock;
        const resized = active.data?.editorialCanvas && active.frameSize !== S.doc.canvas.width+"x"+S.doc.canvas.height;
        if (resized || seek || active.inspectFrame !== inspect || active.performancePreview !== performance) paint(active);
      }
    }
  }
  function sync(followCode = false) {
    if (dialog || !S.active || !S.doc) return;
    lastUnit = null;
    frame(timelineTime());
    if (!active) empty();
    else if (followCode) {
      const pre = active.panel.querySelector("pre");
      if (pre && !pre.hidden && S.rightTab === "scene") pre.scrollTop = pre.scrollHeight;
    }
  }
  function syncTimelineTasks(targets) {
    for (const [key, task] of timelineTasks) {
      if (targets.has(key)) continue;
      clearTimeout(task.timer);
      task.bricks.dispose();
      timelineTasks.delete(key);
    }
    for (const [key, target] of targets) {
      if (timelineTasks.has(key)) continue;
      const task = { target, code: "", rendering: target.rendering };
      task.bricks = Studio.sceneBricks.attach({
        target,
        canFly: () => S.active && (target.rendering || active?.target.reviewId !== target.reviewId ||
          active.panel.hidden || active.panel.querySelector("pre").hidden),
      });
      timelineTasks.set(key, task);
      task.bricks.progress(task.code, task.rendering ? "render" : "");
      const pollTimeline = async () => {
        try {
          const data = document.hidden ? null : await api.readUnitScene({
            ...target, codeHash: task.codeHash, codeOnly: true, progressOnly: true,
          });
          if (task.finished || timelineTasks.get(key) !== task) return;
          if (data?.ok) {
            if (!workingStatuses.has(data.status)) {
              task.finished = true;
              if (data.status === waiting) task.bricks.complete();
              else {
                const label = data.status === "awaiting_user_review" ? "待验收"
                  : data.status === "completed" ? "已完成" : "等待继续";
                task.bricks.pause(label);
              }
              Promise.resolve(app.refreshSceneProject?.()).catch(() => {});
              return;
            }
            const rendering = Boolean(data.rendering);
            const changed = data.codeHash && data.codeHash !== task.codeHash;
            if (changed || task.rendering !== rendering) {
              task.codeHash = data.codeHash;
              if (typeof data.code === "string") task.code = data.codeKind === "preparation" ? "" : data.code;
              task.rendering = rendering;
              task.bricks.progress(task.code, rendering ? "render" : "");
            }
          }
        } catch {
          // Keep the last reported production state while the next read retries.
        }
        if (!task.finished && timelineTasks.get(key) === task) task.timer = setTimeout(pollTimeline, timelinePollInterval);
      };
      void pollTimeline();
    }
  }
  function markers(content, row, x) {
    const clips = S.doc.tracks
      .filter((t) => t.type === "animation")
      .flatMap((t) => t.clips)
      .filter((c) => c.unitId && c.role === "unit-animation");
    const placed = new Set(clips.map((c) => c.unitId));
    spans = clips.map((c) => ({
      id: c.unitId,
      key: c.id,
      start: c.start,
      end: Studio.clipEnd(c),
      offset: c.in,
      speed: c.speed,
    }));
    for (const [id, span] of Studio.unitSpans(S.doc)) {
      if (!placed.has(id)) spans.push({ id, key: id, ...span, offset: 0, speed: 1 });
    }
    const existing = new Map(
      [...content.querySelectorAll("[data-scene-marker]")].map((el) => [el.dataset.sceneKey, el]),
    );
    const tasks = new Map();
    preloadTargets = [];
    const stagedPreviews = new Set();
    const project = app.sceneProject();
    if (row && !S.roughJobId && !row.track.hidden)
      for (const span of spans) {
        const t = target(span.id, project, true);
        if (!t) continue;
        if (t.working || t.rendering || t.revising) {
          scenePreviews.delete(sceneKey(sceneIdentity(t)));
        } else if (t.sceneVersion !== undefined && !stagedPreviews.has(span.id)) {
          stagedPreviews.add(span.id);
          preloadTargets.push(span);
        }
        if (t.working) tasks.set(JSON.stringify([t.projectId, t.unitId, t.taskInstanceId, t.reviewId, t.rendering]), t);
        let el = existing.get(span.key);
        existing.delete(span.key);
        if (!el) {
          el = document.createElement("button");
          el.className = "unit-scene-marker";
          el.dataset.sceneMarker = span.id;
          el.dataset.sceneKey = span.key;
          el.textContent = `${span.id.toUpperCase()} · 单元动画`;
          el.onpointerdown = (e) => e.stopPropagation();
          el.onclick = () => {
            view.pause();
            view.seek(Number(el.dataset.start));
            app.selectUnit(el.dataset.sceneMarker, { focusSkills: true });
            app.setRightTab(hasUnitAnimation(el.dataset.sceneMarker) ? "scene" : "chat");
          };
          content.append(el);
        }
        el.dataset.start = span.start;
        el.dataset.end = span.end;
        el.style.cssText = `left:${x(span.start)}px;top:${row.top + 3}px;width:${Math.max(4, x(span.end) - x(span.start) - 2)}px;height:${row.height - 6}px`;
        const unit = project?.units?.find((u) => u.id === span.id);
        const complete = unitProductionJobs(unit).some(
          (j) => j.status === waiting && j.state?.keyframeReview?.id === t.reviewId,
        );
        Studio.sceneBricks.setup(
          el,
          t.reviewId,
          Math.max(4, x(span.end) - x(span.start) - 2),
          row.height - 6,
          complete,
        );
      }
    for (const el of existing.values()) el.remove();
    syncTimelineTasks(tasks);
    preloadNear(timelineTime());
  }
  function open(project, unit, job, reviewId = job?.state?.keyframeReview?.id) {
    if (!reviewId || !job) return;
    const t = sceneTarget(project, unit, job, reviewId);
    if (
      S.active &&
      !S.roughJobId &&
      S.doc?.projectId === project.id &&
      !byId("stMain")?.hidden &&
      Studio.unitSpans(S.doc).has(unit.id)
    ) {
      view.pause();
      app.selectUnit(unit.id, { focusSkills: true });
      app.setRightTab("scene");
      mount(t, byId("stUnitScene"), byId("stStage"));
      return;
    }
    if (dialog?.open) dialog.close();
    const dlg = document.createElement("dialog");
    dialog = dlg;
    dlg.className = "unit-scene-dialog";
    dlg.innerHTML =
      '<div><button aria-label="关闭" data-close>关闭</button><div class="scene-standalone-stage"></div><label>单元时间 <input type="range" min="0" max="1" value="0" step="0.01" disabled></label></div><section class="unit-scene-pane"></section>';
    document.body.append(dlg);
    dlg.querySelector("[data-close]").onclick = () => dlg.close();
    dlg.onclose = () => {
      if (dialog === dlg) {
        stop();
        dialog = null;
        lastUnit = null;
      }
      dlg.remove();
    };
    dlg.querySelector("[type=range]").oninput = (e) => {
      clock = e.target.valueAsNumber;
      if (active) paint(active);
    };
    clock = 0;
    const wall = document.createElement("div");
    wall.className = "unit-scene-marker scene-dialog-wall";
    wall.dataset.sceneMarker = unit.id;
    dlg.querySelector(".scene-standalone-stage").after(wall);
    dlg.showModal();
    Studio.sceneBricks.setup(wall, reviewId, wall.clientWidth, wall.clientHeight, job.status === waiting);
    mount(t, dlg.querySelector("section"), dlg.querySelector(".scene-standalone-stage"));
  }
  function historyShortcut(event) {
    const ctx = active;
    if (
      !ctx?.steps ||
      ctx.panel.hidden ||
      ctx.panel.querySelector("[data-controls]").hidden ||
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.isComposing ||
      event.key.toLowerCase() !== "z"
    )
      return false;
    if (dialog ? !dialog.open : !S.active || S.rightTab !== "scene" || document.querySelector("dialog[open]"))
      return false;
    if (!ctx.panel.contains(event.target) && event.target?.closest?.("input,textarea,[contenteditable=true]"))
      return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    restore(ctx, ctx.cursor + (event.shiftKey ? 1 : -1));
    return true;
  }
  window.addEventListener("keydown", historyShortcut, true);
  if (embedded) return {
    async show(target, panel, stage, data, seconds) {
      stop();
      clock = seconds;
      const ctx = mount(target, panel, stage);
      const preview = rememberPreview(target, () => ({ ...data, ok:true, status:waiting, assets:{},
        code:data.scene.map(l => JSON.stringify(l)).join("\n") }));
      await preview.loading;
      if (active !== ctx) return;
      ready(ctx, preview);
      embedded.changed(ctx.edits);
    },
    seek(seconds) {
      clock = seconds;
      if (active?.draw) paint(active);
    },
    trim(id, start, end) {
      if (!active?.direct) return;
      Object.assign(active.edits[id] ||= {}, { start, end });
      changed(active, "调整轨道时段");
      form(active);
    },
    pick(id, add) {
      if (!active?.direct) return;
      const scene = active.data.scene;
      const layer = scene.find(l => l.id === id);
      const group = !active.pickLayers && layer && UnitScenePlayer.groupName(layer, scene, clock);
      active.direct.pick(group ? UnitScenePlayer.groupAnchor(group, scene).id : id, add);
    },
    stop,
    reset() {
      stop();
      scenePreviews.clear();
      clock = 0;
    },
  };
  return {
    canReopen,
    hasUnitAnimation,
    reopen,
    historyShortcut,
    saveForRevision,
    resize() {
      if (active?.data?.editorialCanvas && active.draw && !dialog) paint(active);
    },
    atPlayhead: () => ({ span: currentSpan, target: active?.target, version: active?.version, seconds: clock, pending: active?.pending }),
    target,
    open,
    frame,
    sync,
    markers,
    leave() {
      syncTimelineTasks(new Map());
      preloadTargets = [];
      preloadQueue = [];
      scenePreviews.clear();
      if (!dialog) {
        stop();
        lastUnit = null;
        spans = [];
        currentSpan = null;
      }
    },
  };
}
Studio.sceneEditor = createSceneEditor();
