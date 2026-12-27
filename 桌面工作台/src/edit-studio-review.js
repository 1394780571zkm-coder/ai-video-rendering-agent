function createStudioReview(embedded) {
  const { S, app, view } = embedded || Studio;
  const contextKey = () => embedded ? embedded.key() : currentChatKey();
  const labelTime = ms => embedded ? embedded.label(ms) : timeLabel(ms / 1000);
  const { palette, timeLabel, annotatedImage, store } = window.videoReview;
  const drafts = new Map();
  const picks = new Map();
  const $ = (id) => document.getElementById(embedded ? 'create-' + id : id);
  const keyOf = ({ projectId, unitId, renderJobId, taskInstanceId }) =>
    [projectId, unitId, renderJobId, taskInstanceId].filter(Boolean).join('/');
  const draftKey = (key) => `studio/${key}`;
  let session;
  let displayedTime = 0;
  let lastContext = '';
  let opening = false;

  function button(text, action) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = text;
    el.onclick = action;
    return el;
  }

  function load(key) {
    if (!drafts.has(key)) {
      drafts.set(key, store('readonly', draftKey(key)).catch(() => null)
        .then((draft) => ({ draft: draft || { frames: [], groups: {} }, writing: Promise.resolve() })));
    }
    return drafts.get(key);
  }

  function save(entry, key) {
    const snapshot = structuredClone(entry.draft);
    entry.writing = entry.writing.catch(() => {}).then(() => store('readwrite', draftKey(key), snapshot));
    entry.writing.catch(() => app.toast('批注暂时只保存在当前窗口，草稿写入失败。'));
  }

  function targetAtPlayhead() {
    if (embedded) return embedded.atPlayhead();
    const project = app.sceneProject();
    if (!project || project.id !== S.doc?.projectId || S.roughJobId) return null;
    const scene = Studio.sceneEditor.atPlayhead();
    const unitSpans = Studio.unitSpans(S.doc);
    const unitId = scene.span?.id || [...unitSpans].find(([, span]) => displayedTime >= span.start && displayedTime < span.end)?.[0];
    const unit = project.units.find((item) => item.id === unitId);
    if (!unit) return null;
    const target = scene.target?.unitId === unitId ? scene.target : unitProductionTarget(project, unit);
    return { target, time: displayedTime, local: Math.max(0, scene.span ? scene.seconds : (displayedTime - unitSpans.get(unitId).start) / 1000) };
  }

  function focusTarget(target) {
    if (embedded) return;
    const project = app.sceneProject();
    const unit = project?.units.find((item) => item.id === target.unitId);
    if (!unit || project.id !== target.projectId) return;
    if (target.renderJobId) state.selectedRenderJobByUnit.set(unitRenderJobSelectionKey(project, unit), target.renderJobId);
    if (currentUnit()?.id !== unit.id) app.selectUnit(unit.id);
    else renderCodexChat();
  }

  function select(target, ctx, timelineTime) {
    const key = keyOf(target);
    if (ctx.selected) {
      const layers = ctx.data.scene.filter((layer) => ctx.groupName
        ? UnitScenePlayer.groupName(layer, ctx.data.scene, ctx.seconds) === ctx.groupName
        : ctx.group.includes(layer.id));
      picks.set(key, {
        name: ctx.groupName || (layers.length > 1 ? '多选组件' : layers[0]?.name || ctx.selected),
        ids: [...new Set([ctx.selected, ...layers.map((layer) => layer.id)])],
        unitTime: ctx.seconds,
        time: timelineTime,
      });
      if (timelineTime !== null) focusTarget(target);
    } else {
      picks.delete(key);
    }
    renderContext();
  }

  const frameSize = () => embedded?.size?.();
  const frameId = shot => shot.time + "/" + (shot.size || "");
  const frameLabel = shot => labelTime(shot.time) + (shot.size ? " · "+shot.size : "");
  function nearest(draft, time) {
    return draft.frames.find((frame) => Math.abs(frame.time - time) < 1 && (!embedded || (frame.size || embedded.originalSize?.(time)) === frameSize()));
  }

  function draw() {
    if (!session) return;
    const { ink, entry, time, stroke } = session;
    const frame = nearest(entry.draft, time);
    const strokes = [...(frame?.strokes || []), ...(stroke ? [stroke.line] : [])];
    const size = ink.getBoundingClientRect();
    ink.setAttribute('viewBox', `0 0 ${size.width || 1} ${size.height || 1}`);
    ink.replaceChildren(...strokes.map((line) => {
      const path = document.createElementNS(ink.namespaceURI, 'polyline');
      path.setAttribute('points', line.points.map(([x, y]) => `${x * size.width},${y * size.height}`).join(' '));
      path.setAttribute('stroke', line.color);
      path.setAttribute('stroke-width', line.width * size.width / 1000);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      return path;
    }));
  }

  function controls() {
    const { tools, entry, key } = session;
    const colorButtons = palette.map((color) => {
      const swatch = button('', () => { session.color = color; updatePalette(); });
      swatch.className = 'st-annotation-color';
      swatch.style.background = color;
      swatch.setAttribute('aria-label', `笔颜色 ${color}`);
      return swatch;
    });
    function updatePalette() {
      colorButtons.forEach((swatch, index) => swatch.setAttribute('aria-pressed', String(session.color === palette[index])));
    }
    const width = document.createElement('label');
    width.className = 'scene-slider';
    width.innerHTML = '<span>笔粗细<output>6</output></span><input type="range" min="2" max="20" value="6" step="1">';
    const range = width.querySelector('input');
    Studio.updateSceneSlider(range, session.width);
    range.setAttribute('aria-label', '笔粗细');
    range.oninput = () => {
      session.width = range.valueAsNumber;
      Studio.updateSceneSlider(range);
    };
    const undo = button('撤销本帧', () => {
      const frame = nearest(entry.draft, session.time);
      if (!frame || session.stroke) return;
      frame.strokes.pop();
      if (!frame.strokes.length) entry.draft.frames = entry.draft.frames.filter((item) => item !== frame);
      save(entry, key);
      draw();
      renderContext();
    });
    const chat = button('到助手填写修改要求', () => {
      focusTarget(session.target);
      app.setRightTab('chat');
      renderContext();
    });
    tools.replaceChildren(...colorButtons, width, undo, chat);
    updatePalette();
  }

  async function capture(current, time) {
    const { ink, stage } = current;
    if (embedded) return stage.querySelector('canvas.unit-scene-canvas').toDataURL('image/png');
    await Studio.sceneEditor.atPlayhead().pending;
    const videos = [...stage.querySelectorAll('video')].filter((video) => video.getClientRects().length);
    if (videos.some((video) => video.seeking || video.readyState < 2)) {
      const deadline = performance.now() + 600;
      while (videos.some((video) => video.seeking || video.readyState < 2) && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (videos.some((video) => video.seeking || video.readyState < 2)) throw new Error('视频帧正在加载，请稍后重试。');
    }
    if (session !== current || current.time !== time || S.playing) throw new Error('播放位置已变化，请在当前帧重画。');
    const r = ink.getBoundingClientRect();
    const x = Math.ceil(r.left);
    const y = Math.ceil(r.top);
    return window.desktopApi.captureStudioFrame({ x, y, width: Math.floor(r.right) - x, height: Math.floor(r.bottom) - y });
  }

  function drawing(current) {
    const { ink, entry, key } = current;
    const point = (event) => {
      const r = ink.getBoundingClientRect();
      const clamp = (value) => Math.max(0, Math.min(1, value));
      return [clamp((event.clientX - r.left) / r.width), clamp((event.clientY - r.top) / r.height)];
    };
    ink.onpointerdown = (event) => {
      if (event.button !== 0 || current.stroke || S.playing) return;
      event.preventDefault();
      event.stopPropagation();
      const existing = nearest(entry.draft, current.time);
      if (!existing && entry.draft.frames.length >= 12) {
        app.toast('每次最多可提交 12 个批注帧。');
        return;
      }
      if (existing?.strokes.length >= 200) return;
      const start = point(event);
      const pending = current.stroke = {
        id: event.pointerId, size: frameSize(), time: current.time, unitTime: current.unitTime, existing,
        line: { color: current.color, width: current.width, points: [start] },
      };
      current.stage.classList.add('st-capturing-annotation');
      pending.image = existing ? Promise.resolve(existing.image) : capture(current, pending.time);
      pending.image.catch(() => {}).finally(() => current.stage.classList.remove('st-capturing-annotation'));
      ink.setPointerCapture(event.pointerId);
      draw();
    };
    ink.onpointermove = (event) => {
      const stroke = current.stroke;
      if (!stroke || stroke.id !== event.pointerId || stroke.finished || stroke.line.points.length >= 5000) return;
      stroke.line.points.push(point(event));
      draw();
    };
    ink.onpointerup = async (event) => {
      const stroke = current.stroke;
      if (!stroke || stroke.id !== event.pointerId || stroke.finished) return;
      stroke.finished = true;
      if (stroke.line.points.length < 5000) stroke.line.points.push(point(event));
      try {
        const image = await stroke.image;
        const frame = stroke.existing || { time: stroke.time, unitTime: stroke.unitTime, ...(stroke.size && {size:stroke.size}), image, strokes: [] };
        frame.strokes.push(stroke.line);
        if (!stroke.existing) entry.draft.frames.push(frame);
        save(entry, key);
        renderContext();
      } catch (error) {
        app.toast(`批注截图失败。${error.message}`);
      } finally {
        current.stroke = null;
        draw();
      }
    };
    ink.onpointercancel = ink.onlostpointercapture = () => {
      if (current.stroke?.finished) return;
      current.stroke = null;
      draw();
    };
  }

  function leave() {
    if (!session) return;
    const { stage, tools, ink, toggle, observer } = session;
    observer.disconnect();
    stage.classList.remove('st-annotating', 'st-capturing-annotation');
    ink.remove();
    tools.hidden = true;
    toggle.setAttribute('aria-pressed', 'false');
    session = null;
  }

  async function toggleMode() {
    if (session) return leave();
    if (opening) return;
    const stage = $('stStage');
    view.pause();
    view.seek(S.time);
    view.renderFrame();
    const at = targetAtPlayhead();
    if (!at || !stage || (!$('stStageEmpty')?.hidden && !stage.querySelector('.unit-scene-canvas:not([hidden])'))) {
      app.toast('请先将播放头移到有画面的单元。');
      return;
    }
    const key = keyOf(at.target);
    opening = true;
    try {
      const entry = await load(key);
      if (!S.active || S.playing || displayedTime !== at.time || !stage.isConnected || key !== keyOf(targetAtPlayhead()?.target || {})) return;
      const ink = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      ink.classList.add('st-annotation-ink');
      const tools = $('stAnnotationTools');
      const toggle = $('stAnnotate');
      const observer = new ResizeObserver(draw);
      session = { key, entry, ink, stage, tools, observer, toggle, target: at.target, time: at.time, unitTime: at.local, color: palette[0], width: 6 };
      focusTarget(at.target);
      stage.classList.add('st-annotating');
      stage.append(ink);
      observer.observe(stage);
      tools.hidden = false;
      toggle.setAttribute('aria-pressed', 'true');
      controls();
      drawing(session);
      draw();
    } finally {
      opening = false;
    }
  }

  function frame(time) {
    displayedTime = time;
    const toggle = $('stAnnotate');
    if (toggle) toggle.onclick = toggleMode;
    if (!session || S.playing || session.time === time) return;
    const at = targetAtPlayhead();
    if (!at || keyOf(at.target) !== session.key) return leave();
    session.time = time;
    session.unitTime = at.local;
    draw();
  }

  function renderContext() {
    const root = $('studioReviewContext');
    if (!root) return;
    const key = contextKey();
    if (lastContext !== key) {
      root.replaceChildren();
      root.hidden = true;
      lastContext = key;
    }
    if (!picks.has(key) && !key.includes('/')) return;
    load(key).then(({ draft }) => {
      if (contextKey() !== key) return;
      embedded?.markers(draft.frames);
      const pick = picks.get(key);
      const colors = [...new Set(draft.frames.flatMap((item) => item.strokes.map((line) => line.color)))];
      const version = JSON.stringify([key, pick, draft.frames.map(shot => [frameId(shot), shot.strokes.length]), colors]);
      if (root.dataset.version === version && root.childElementCount) return;
      root.dataset.version = version;
      root.hidden = !pick && !draft.frames.length;
      root.replaceChildren();
      if (pick) {
        const chip = button(`已选组件 · ${embedded ? labelTime(pick.time) + " · " : ""}${pick.name} ×`, () => { picks.delete(key); renderContext(); });
        chip.className = 'st-context-chip';
        chip.title = '从对话移除此组件';
        root.append(chip);
      }
      if (!colors.length) return;
      const list = document.createElement('div');
      list.className = 'st-context-batch';
      const count = document.createElement('small');
      count.textContent = `已标记 ${draft.frames.length} 帧 · 同色共用一条修改要求`;
      list.append(count);
      const entry = drafts.get(key);
      for (const color of colors) {
        const label = document.createElement('label');
        const swatch = document.createElement('i');
        swatch.style.color = color;
        swatch.textContent = '●';
        const input = document.createElement('textarea');
        input.rows = 1;
        input.maxLength = 1200;
        input.placeholder = '这个颜色标记的地方要怎么改？';
        input.setAttribute('aria-label', `批注要求 ${color}`);
        input.value = draft.groups[color] || '';
        input.oninput = () => { draft.groups[color] = input.value; entry.then((value) => save(value, key)); };
        label.append(swatch, input);
        list.append(label);
      }
      for (const shot of [...draft.frames].sort((a, b) => a.time - b.time)) {
        const row = document.createElement('div');
        row.className = 'st-context-frame';
        const jump = button(`↪ ${frameLabel(shot)}`, () => { if (S.active) embedded?.jump ? embedded.jump(shot) : view.seek(shot.time); });
        const preview = document.createElement('img');
        preview.alt = '';
        preview.src = shot.image;
        jump.prepend(preview);
        row.append(jump, button('删除', () => {
          draft.frames = draft.frames.filter((item) => item !== shot);
          entry.then((value) => save(value, key));
          renderContext();
          draw();
        }));
        list.append(row);
      }
      root.append(list);
    });
  }

  async function prepare(key, userImages, precedingFiles = 0) {
    const selected = picks.get(key);
    const entry = await load(key);
    const draft = structuredClone(entry.draft);
    const frames = draft.frames.sort((a, b) => a.time - b.time);
    const colors = [...new Set(frames.flatMap((shot) => shot.strokes.map((line) => line.color)))];
    if (colors.some((color) => !draft.groups[color]?.trim())) throw new Error('请在智能助手上下文中为每种批注颜色填写修改要求。');
    if (frames.length + userImages.length > 12) throw new Error('批注截图与手动附图合计最多 12 张。');
    const text = [];
    if (selected) {
      text.push(`所选画面组件：${selected.name}；场景图层 ID：${selected.ids.join('、')}；单元时间 ${selected.unitTime.toFixed(3)} 秒${selected.time === null ? '' : `，项目时间 ${labelTime(selected.time)}`}。按组件整体理解这次修改。`);
    }
    if (frames.length) {
      text.push('以下同色批注跨时间点共用一条修改要求，不同颜色是独立问题。');
      for (const color of colors) text.push(`${color}：${draft.groups[color].trim()}`);
      frames.forEach((shot, i) => text.push(`图片 ${precedingFiles + userImages.length + i + 1}：项目时间 ${frameLabel(shot)}，单元时间 ${shot.unitTime.toFixed(3)} 秒，颜色 ${[...new Set(shot.strokes.map((line) => line.color))].join('、')}。`));
    }
    // Keep only one full-size annotation canvas in flight at a time.
    const images = [];
    for (const shot of frames) images.push(await annotatedImage({ ...shot, time: shot.time / 1000 }));
    return {
      context: text.join('\n'), attachments: [...userImages, ...images],
      commit() {
        if (!frames.length) return;
        const sent = new Map(frames.map((shot) => [frameId(shot), shot]));
        entry.draft.frames = entry.draft.frames.filter((shot) => {
          const prior = sent.get(frameId(shot));
          return !prior || JSON.stringify(prior.strokes) !== JSON.stringify(shot.strokes)
            || shot.strokes.some((line) => entry.draft.groups[line.color] !== draft.groups[line.color]);
        });
        save(entry, key);
        renderContext();
        draw();
      },
    };
  }

  async function clearCreation(ids) {
    const owned=key=>ids.some(id=>key.startsWith("creation/"+id+"-"));
    for(const key of picks.keys()) if(owned(key)) picks.delete(key);
    for(const [key,pending] of drafts) if(owned(key)){
      drafts.delete(key);
      const entry=await pending;
      await entry.writing.catch(()=>{});
    }
    await window.videoReview.clearCreationReviews(ids);
  }
  return { frame, leave, select, renderContext, prepare, clearCreation, get drawing() { return Boolean(session?.stroke); } };
}
window.studioReview = createStudioReview();
