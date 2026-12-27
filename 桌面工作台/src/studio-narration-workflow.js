(() => {
  'use strict';
  const studio = window.Studio;
  const api = window.desktopApi?.studio;
  const esc = studio.escape;
  const compare = window.NarrationComparison;
  let mounted = null;
  const sessions = new Map();
  const AUTO_TRANSCRIBE_KEY = 'workbench.narrationAutoTranscribe';
  const autoTranscribeListeners = new Set();
  function readAutoTranscribe() {
    try {
      return localStorage.getItem(AUTO_TRANSCRIBE_KEY) !== 'off';
    } catch {
      return true;
    }
  }
  let autoTranscribeEnabled = readAutoTranscribe();
  function isAutoTranscribeEnabled() {
    return autoTranscribeEnabled;
  }
  function roughHintText() {
    return isAutoTranscribeEnabled()
      ? '开启「播放时跳过」，在主播放器试听剪后效果；确认后点击「应用剪辑」，再继续校对口播和匹配原稿资料。'
      : '已关闭剪辑自动转译：确认后点击「应用剪辑」只会剪掉黄条区域，不会自动转成文本、校对或导入文稿创作助手。';
  }
  function syncRoughAutoTranscribeHint(session) {
    const hint = session?.element?.querySelector('[data-auto-transcribe-hint]');
    if (hint) hint.textContent = roughHintText();
  }
  function setAutoTranscribeEnabled(enabled) {
    const next = Boolean(enabled);
    if (autoTranscribeEnabled === next) return next;
    autoTranscribeEnabled = next;
    try {
      localStorage.setItem(AUTO_TRANSCRIBE_KEY, next ? 'on' : 'off');
    } catch {}
    for (const listener of autoTranscribeListeners) listener(next);
    if (mounted?.draft?.phase === 'rough') syncRoughAutoTranscribeHint(mounted);
    return next;
  }
  function bindAutoTranscribeToggle(button) {
    if (!button) return;
    const renderToggle = () => {
      const enabled = isAutoTranscribeEnabled();
      button.textContent = enabled ? '关闭剪辑自动转译' : '已关闭剪辑自动转译';
      button.classList.toggle('is-off', !enabled);
      button.setAttribute('aria-pressed', String(!enabled));
      button.title = enabled
        ? '当前默认开启剪辑自动转译：应用黄条剪辑后会自动转成文本、校对错字并进入文稿回写。点击可关闭自动转译。'
        : '已关闭剪辑自动转译：应用黄条剪辑后只保留剪后成片，不会自动转成文本、校对或导入文稿创作助手。再次点击恢复自动转译。';
    };
    button.addEventListener('click', () => {
      const next = setAutoTranscribeEnabled(!isAutoTranscribeEnabled());
      studio.app?.toast?.(next
        ? '已恢复剪辑自动转译：应用黄条剪辑后将自动转译并校对文本。'
        : '已关闭剪辑自动转译：应用黄条剪辑后将不再自动转译成文本。');
    });
    autoTranscribeListeners.add(renderToggle);
    renderToggle();
  }
  api?.onNarrationProgress?.(({ projectId, message }) => {
    const session = sessions.get(projectId);
    if (!session?.busy) return;
    session.activity = message;
    report(session);
  });
  const busyLabels = {
    import: '正在导入口播原片…', retry: '正在继续分析…', cancel: '正在停止分析…',
    'confirm-cut': '正在拼接口播成片…', 'edit-cuts': '正在恢复原片剪点…', proofread: '正在用 FunASR 识别剪后口播，再由 Codex 校对…',
    map: '正在匹配原稿想法、资料和图片…', apply: '正在写回口播稿并建立单元时间线…',
  };
  const msLabel = (ms) => {
    const total = Math.max(0, Math.floor(ms || 0));
    const minutes = Math.floor(total / 60_000);
    const seconds = Math.floor(total / 1000) % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(total % 1000).padStart(3, '0')}`;
  };
  const action = (id, title, primary = false, disabled = false) =>
    `<button type="button" data-action="${id}" ${primary ? 'class="is-primary"' : ''} ${disabled ? 'disabled' : ''}>${esc(title)}</button>`;

  async function request(session, method, payload = {}) {
    const result = await api?.narration?.[method]?.({ projectId: session.id, ...payload });
    if (!result?.ok) throw new Error(result?.error || '剪辑工作台口播接口未加载，请重启工作台。');
    return result.value;
  }

  function detachMedia(session) {
    session.media?.pause();
    session.media = null;
    cancelAnimationFrame(session.frame);
  }

  function leave() {
    if (!mounted) return;
    clearTimeout(mounted.timer);
    detachMedia(mounted);
    mounted = null;
  }

  function mount(element, project, onComplete) {
    if (mounted?.id === project.id) return;
    leave();
    const session = sessions.get(project.id) || { id: project.id, selectedCut: -1, activeAnchor: '', skipCuts: true };
    Object.assign(session, { element, lockElement: element, name: project.name, onComplete });
    mounted = session;
    sessions.set(session.id, session);
    if (session.busy && session.draft) render(session);
    else {
      element.innerHTML = '<div class="st-lock-card"><h2>正在读取口播流程…</h2></div>';
      session.ready = poll(session, true);
    }
  }

  // The media worker shares in-flight jobs and caches with the rough timeline.
  async function warmNarration(session, draft) {
    const request = { projectId: session.id, path: draft.previewPath };
    const analyzing = () => session.draft.jobId === draft.jobId && session.draft.phase === "analyzing";
    const probe = await studio.app.call("probe", { path: request.path });
    if (!analyzing()) return;
    if (probe.kind === "video") await studio.app.call("proxy", request);
    if (!analyzing()) return;
    await Promise.all([
      probe.hasAudio && studio.app.call("waveform", request),
      probe.kind === "video" && studio.app.call("thumbnails", request),
    ]);
  }

  function adopt(session, draft) {
    const phaseChanged = session.draft?.phase !== draft.phase;
    session.draft = draft;
    if (draft.phase === "analyzing" && draft.previewPath && session.warmJob !== draft.jobId) {
      session.warmJob = draft.jobId;
      // A failed speculative request is retried by the normal timeline loader.
      void warmNarration(session, draft).catch(() => {});
    }
    if (phaseChanged) session.reviewBack = false;
    if (draft.phase === 'rough') {
      session.cuts = draft.cuts.map((cut) => ({ ...cut }));
      if (session.selectedCut >= session.cuts.length) session.selectedCut = -1;
      session.reviewRough = false;
    }
    if (draft.phase === 'proofread' || draft.phase === 'mapping') {
      session.texts = { ...draft.texts };
      session.destinations = { ...draft.destinations };
      for (const item of draft.items || []) if (item.sourceUnitIndex === null) session.destinations[item.id] ||= 'new';
    }
    if (draft.phase === 'mapping') {
      if (phaseChanged) session.mappingUndo = [];
      session.ranges = { ...draft.ranges };
      const first = anchorRows(draft.source).find((row) => !session.ranges[row.id]);
      session.activeAnchor = first?.id || '';
    }
  }

  async function poll(session, refresh = false) {
    if (mounted !== session || session.busy) return;
    try {
      await session.pendingSave;
      const draft = await request(session, 'status');
      if (mounted !== session || session.busy) return;
      const recovered = session.pollError;
      if (recovered) {
        session.error = '';
        session.pollError = false;
      }
      if (refresh || recovered || !session.draft || draft.phase !== session.draft.phase || draft.progress !== session.draft.progress) {
        adopt(session, draft);
        render(session);
      }
      if (draft.phase === 'analyzing') session.timer = setTimeout(() => poll(session), 1200);
      if ((draft.phase === 'proofread' || (draft.phase === 'mapping' && !draft.comparison)) && !draft.standalone) {
        await perform(session, 'map', { texts: session.texts, destinations: session.destinations });
        return;
      }
      if (draft.phase === 'complete') await session.onComplete();
    } catch (error) {
      if (mounted === session) {
        session.error = error.message;
        session.pollError = true;
        session.draft ||= { phase: 'idle' };
        render(session);
        if (session.draft.phase === 'analyzing') session.timer = setTimeout(() => poll(session), 3000);
      }
    }
  }

  function report(session) {
    if (mounted !== session) return;
    const feedback = session.element.querySelector('[data-feedback]');
    if (!feedback) return;
    feedback.textContent = session.busy ? session.activity || busyLabels[session.busy] : session.error || '';
    feedback.classList.toggle('has-error', !session.busy && Boolean(session.error));
    feedback.hidden = !feedback.textContent;
    session.element.querySelector('[data-content]')?.toggleAttribute('inert', Boolean(session.busy));
  }

  async function perform(session, name, payload) {
    if (session.busy) return;
    clearTimeout(session.timer);
    const media = session.media;
    media?.pause();
    session.busy = name;
    if (studio.S.doc?.projectId === session.id) studio.S.narrationBusy = name;
    if (name === 'import') {
      studio.view.pause();
      studio.app.renderProxyState();
    }
    session.activity = '';
    session.error = '';
    const panel = session.element.querySelector('[data-content]');
    if (panel) panel.inert = true;
    report(session);
    try {
      await session.pendingSave;
      const draft = await request(session, name, payload);
      if (draft) {
        adopt(session, draft);
        session.reviewBack = false;
      }
    } catch (error) {
      session.error = error.message;
    } finally {
      session.busy = '';
      if (studio.S.doc?.projectId === session.id) studio.S.narrationBusy = '';
      if (name === 'import') studio.app.renderProxyState();
    }
    if (mounted !== session) return;
    if (session.error || !session.draft) {
      if (studio.S.roughJobId) {
        session.reviewRough = true;
        render(session);
        return;
      }
      if (panel) panel.inert = false;
      report(session);
      return;
    }
    render(session);
    if (name === 'confirm-cut' && session.draft.phase === 'cut') {
      if (isAutoTranscribeEnabled()) {
        await perform(session, 'proofread', {});
      } else {
        studio.app?.toast?.('黄条区域已剪辑完成；已关闭剪辑自动转译，未进行口播转译。');
      }
      return;
    }
    if (name === 'proofread' && session.draft.phase === 'proofread' && !session.draft.standalone) {
      await perform(session, 'map', { texts: session.texts, destinations: session.destinations });
      return;
    }
    if (session.draft.phase === 'analyzing') void poll(session);
    if (session.draft.phase === 'complete') {
      await session.onComplete();
    }
  }

  function persist(session, method, payload) {
    session.pendingSave = Promise.resolve(session.pendingSave).then(() => request(session, method, payload)).catch((error) => {
      session.error = error.message;
      report(session);
    });
  }

  function mediaMarkup(hasVideo) {
    const tag = hasVideo ? 'video' : 'audio';
    return `<${tag} class="st-nr-media" data-media controls preload="metadata" ${hasVideo ? 'playsinline' : ''}></${tag}>`;
  }

  // 只同步粗剪控件，避免重建口播流程和主时间线。
  function refreshTrimControls(force = false) {
    const session = mounted;
    if (!session || session.draft?.phase !== 'rough' || studio.S.doc?.projectId !== session.id) return;
    const controls = session.element.querySelector('[data-trim-controls]');
    if (!controls) return;
    const cuts = studio.S.doc.narrationTrimSuggestions?.cuts || [];
    const cut = cuts[studio.S.selectedTrimCut];
    session.element.querySelector('[data-trim-count]').textContent = String(cuts.length);
    controls.querySelector('[data-trim-selection]').textContent = cut ? `第 ${studio.S.selectedTrimCut + 1} 个黄条` : '';
    controls.querySelector('[data-trim-edges]').hidden = !cut;
    controls.querySelector('[data-trim-hint]').hidden = Boolean(cut);
    for (const input of controls.querySelectorAll('[data-trim-edge]')) {
      if (!force && document.activeElement === input) continue;
      const value = cut ? String(cut[input.dataset.trimEdge]) : '';
      if (input.value !== value) input.value = value;
    }
  }

  function render(session) {
    if (mounted !== session) return;
    detachMedia(session);
    const { draft } = session;
    const roughOpened = draft.phase === 'rough' && notifyMainStudio(session);
    const dock = roughOpened ? studio.app.openNarrationReview()
      : ['cut'].includes(draft.phase)
      ? studio.app?.openNarrationCut?.(session.id, draft)
      : ['idle', 'analyzing', 'failed'].includes(draft.phase)
        ? studio.app?.openNarrationPreparation?.(session.id, draft) : null;
    session.element = dock || session.lockElement;
    const element = session.element;
    if (!dock) studio.app?.showNarrationWorkflow?.(session.id);
    const phase = session.reviewBack ? 'proofread' : draft.phase;
    const headings = {
      idle: '导入口播素材', analyzing: '正在寻找建议剪点', failed: '口播分析暂未完成',
      rough: '在主剪辑台检查建议剪点', cut: '口播已剪好', proofread: '查看完整口播稿', mapping: draft.standalone ? '为口播文稿命名' : '文稿置换 · 全文对照', complete: '口播稿已写回',
    };
    let body = '';
    if (phase === 'idle') {
      body = `<p>当前文章还没有关联口播素材。导入后识别口误与停顿，确认剪辑后自动校对，并由你审核文稿和资料的对应关系。</p>
        <div class="st-nr-actions">${draft.standalone ? action('import', '导入没有文稿的口播视频或音频', true)
          : action('import', `导入《${session.name}》的口播视频或音频`, true) + action('standalone', '导入没有文稿的口播视频或音频')}</div>
        <small>分析完成后，直接在主时间线调整黄色区间、试听并应用剪辑。</small>`;
    }
    if (phase === 'analyzing') {
      body = `<p>本地 FunASR 识别口播，现有语义和声学规则在原片上标记建议剪点。</p>
        <progress max="100" value="${Number(draft.progress) || 0}"></progress>
        <div class="st-nr-actions">${action('cancel', '停止分析')}</div>`;
    }
    if (phase === 'failed') {
      body = `<p>${esc(draft.error || '分析已停止。')}</p>
        <div class="st-nr-actions">${draft.canRetry ? action('retry', '重试分析', true) : ''}${action('import', '重新选择原片', !draft.canRetry)}</div>`;
    }
    if (phase === 'rough') {
      body = `<p>已在口播主轨标记 <strong data-trim-count>${session.cuts?.length || 0}</strong> 个黄色删除区间。</p>
        <div class="st-nr-trim-controls" data-trim-controls>
          <div class="st-nr-actions">${action('add-trim', '+ 添加黄条', true)}</div>
          <p>在要删除的位置停下播放头，点击「添加黄条」创建前后各 1 秒的区域；拖动黄条两端可调整范围。</p>
          <p data-trim-hint>点击时间线上的黄条，可在这里调整起止时间或恢复区域。</p>
          <div class="st-nr-trim-edges" data-trim-edges hidden>
            <strong data-trim-selection></strong>
            <label>删除起点（毫秒）<input type="number" data-trim-edge="startMs" step="1" /></label>
            <label>删除终点（毫秒）<input type="number" data-trim-edge="endMs" step="1" /></label>
            <div class="st-nr-actions">${action('restore-trim', '恢复黄条区域', true)}</div>
          </div>
        </div>
        <p data-auto-transcribe-hint>${roughHintText()}</p>
        <div class="st-nr-actions">
          ${action('confirm-cut', '应用剪辑', true)}
          ${action('import', '换一份原片')}
        </div>`;
    }
    if (phase === 'cut') {
      body = `${dock ? '' : mediaMarkup(draft.media.hasVideo)}<p>在主播放器试听剪后的口播。需要校对文字时，点击下方按钮；校对期间可继续查看时间线。</p>
        <div class="st-nr-actions">${action('proofread', '识别并校对口播', true)}${action('edit-cuts', '返回调整剪点')}${action('import', '换一份原片')}</div>`;
    }
    if (phase === 'proofread') body = proofreadMarkup(session, Boolean(dock));
    if (phase === 'mapping') body = mappingMarkup(session);
    if (phase === 'mapping' && draft.standalone) body = `<p>请确认剪后口播内容并为新文稿命名。保存后，内容将加入你的文稿写作助手。</p>
      <div class="st-nr-proof-well"><p style="white-space:pre-wrap">${esc(draft.groups.map(group => group.text).join('\n\n'))}</p></div>
      <label>文稿名称 <input data-manuscript-name maxlength="100" value="${esc(session.manuscriptName || draft.sourceName?.replace(/\.[^.]+$/u, '') || '')}"></label>
      <div class="st-nr-actions">${action('apply', '创建文稿并加入写作助手', true)}${action('back', '返回校对')}</div>`;
    if (phase === 'complete') body = '<p>正在打开完整剪辑时间线…</p>';
    const wide = ['rough', 'cut', 'proofread', 'mapping'].includes(phase);
    element.innerHTML = `<div class="st-nr-panel ${wide ? 'is-wide' : ''} ${['proofread', 'mapping'].includes(phase) ? 'is-matching' : ''} ${phase === 'proofread' || (phase === 'mapping' && !draft.standalone) ? 'is-document-review' : ''}" ${['proofread', 'mapping'].includes(phase) ? 'role="dialog" aria-label="口播文稿审核"' : ''}>
      <header class="st-nr-header"><div>
        <span class="st-nr-kicker">${phase === 'rough' || phase === 'analyzing' ? '口播粗剪'
          : phase === 'proofread' || phase === 'cut' ? '口播校对' : phase === 'mapping' ? draft.standalone ? '创建新文稿' : '选区资料迁移' : '剪辑准备'}</span>
        <h2>${headings[phase]}</h2>
      </div>${draft.sourceName && phase !== 'idle' ? `<span class="st-nr-filename">${esc(draft.sourceName)}</span>` : ''}</header>
      <div class="st-nr-content" data-content>${body}</div>
      <p data-feedback class="st-nr-feedback" role="status" hidden></p>
    </div>`;
    element.onclick = (event) => click(session, event);
    element.oninput = (event) => input(session, event);
    element.onchange = (event) => change(session, event);
    if (phase === 'rough') refreshTrimControls();
    element.onpointerover = (event) => {
      const sentence = event.target.closest('[data-sentence]');
      if (!sentence || session.busy || window.getSelection()?.type === 'Range' || event.buttons) return;
      if (sentence.contains(event.relatedTarget)) return;
      highlightSentence(session, sentence.dataset.sentence, true);
    };
    if (!dock && (phase === 'cut' || phase === 'proofread')) bindMedia(session, draft.media.mediaPath, false);
    if (phase === 'mapping' && !draft.standalone) {
      const actual = element.querySelector('[data-spoken]');
      actual.addEventListener('mouseup', () => captureSelection(session, actual));
      actual.addEventListener('keyup', () => captureSelection(session, actual));
    }
    if (session.busy) element.querySelector('[data-content]').inert = true;
    report(session);
  }

  function bindMedia(session, sourcePath, rough) {
    const media = session.element.querySelector('[data-media]');
    session.media = media;
    media.src = studio.fileUrl(sourcePath);
    if (rough) {
      const scrubbing = session.element.querySelector('[data-scrub]');
      media.addEventListener('loadedmetadata', () => {
        if (session.playhead) media.currentTime = Math.min(media.duration, session.playhead / 1000);
      });
      for (const event of ['timeupdate', 'seeked', 'playing', 'play', 'pause']) {
        media.addEventListener(event, () => {
          if (session.media !== media) return;
          skipDeletedRange(session, media);
          syncClock(session);
          if (event === 'play') trackPlayback(session);
        });
      }
      scrubbing.addEventListener('input', () => seek(session, Number(scrubbing.value)));
    }
    media.addEventListener('error', async () => {
      if (session.media !== media || !rough || !session.draft.hasVideo || media.dataset.proxy) {
        if (session.media === media) {
          session.error = '当前媒体无法预览，请检查文件是否可读。';
          report(session);
        }
        return;
      }
      media.dataset.proxy = 'true';
      session.error = '正在为原片生成可播放的预览缓存…';
      report(session);
      try {
        const proxy = await api.proxy({ projectId: session.id, path: sourcePath });
        if (!proxy?.ok) throw new Error(proxy?.error || '无法为此格式生成预览。');
        if (session.media !== media) return;
        media.src = studio.fileUrl(proxy.value.path);
        session.error = '';
      } catch (error) {
        session.error = error.message;
      }
      report(session);
    });
  }

  function seek(session, ms) {
    if (!session.media || !Number.isFinite(session.media.duration)) return;
    session.media.currentTime = Math.min(session.media.duration, Math.max(0, ms / 1000));
    syncClock(session);
  }

  function syncClock(session) {
    const cursor = session.element.querySelector('[data-playhead]');
    if (!cursor || !session.media) return;
    const ms = Math.round(session.media.currentTime * 1000);
    session.playhead = ms;
    const duration = session.draft.durationMs;
    cursor.style.left = `${Math.min(100, ms / duration * 100)}%`;
    session.element.querySelector('[data-clock]').textContent = `${msLabel(ms)} / ${msLabel(duration)}`;
    session.element.querySelector('[data-scrub]').value = ms;
  }

  function trackPlayback(session) {
    cancelAnimationFrame(session.frame);
    const media = session.media;
    const frame = () => {
      if (session.media !== media || !media || media.paused || media.ended) return;
      skipDeletedRange(session, media);
      syncClock(session);
      session.frame = requestAnimationFrame(frame);
    };
    frame();
  }

  function skipDeletedRange(session, media) {
    if (!session.skipCuts || media.paused || media.seeking || media.ended) return;
    const at = media.currentTime * 1000;
    const index = session.cuts.findIndex((cut) => at >= cut.startMs && at < cut.endMs);
    if (index < 0) return;
    let end = session.cuts[index].endMs;
    for (let i = index + 1; session.cuts[i]?.startMs === end; i++) end = session.cuts[i].endMs;
    seek(session, end);
  }

  function drawCuts(session) {
    const duration = session.draft.durationMs;
    const current = session.cuts[session.selectedCut];
    const marks = session.element.querySelector('[data-cut-marks]');
    marks.innerHTML = session.cuts.map((cut, index) =>
      `<button type="button" class="st-nr-cut ${index === session.selectedCut ? 'is-selected' : ''}"
        data-cut="${index}" aria-label="删除区间 ${msLabel(cut.startMs)} 到 ${msLabel(cut.endMs)}"></button>`).join('');
    [...marks.children].forEach((button, index) => {
      const { startMs, endMs } = session.cuts[index];
      button.style.left = `${startMs / duration * 100}%`;
      button.style.width = `${(endMs - startMs) / duration * 100}%`;
    });
    const edge = (name, title) => `<label class="st-nr-edge"><span>${title}</span>
      <button type="button" data-nudge="${name}" data-delta="-1" aria-label="${title}向左一毫秒">−1</button>
      <input type="number" step="1" data-edge="${name}" value="${current[name]}" aria-label="${title}（毫秒）"><small>ms</small>
      <button type="button" data-nudge="${name}" data-delta="1" aria-label="${title}向右一毫秒">+1</button></label>`;
    session.element.querySelector('[data-cut-editor]').innerHTML = `
      <div class="st-nr-cut-picker">
        <label>删除区间 <select data-pick-cut aria-label="选择删除区间"><option value="-1">请选择（${session.cuts.length} 个）</option>
          ${session.cuts.map((cut, index) => `<option value="${index}" ${index === session.selectedCut ? 'selected' : ''}>${msLabel(cut.startMs)} – ${msLabel(cut.endMs)}</option>`).join('')}
        </select></label>
        ${action('add-cut', '在播放位置添加黄区')}${current ? action('remove-cut', '恢复这段') : ''}
      </div>
      ${current ? `<div class="st-nr-edges">${edge('startMs', '起点')}${edge('endMs', '终点')}</div>` : ''}`;
    syncClock(session);
  }

  function selectCut(session, index) {
    session.selectedCut = index;
    if (index >= 0) seek(session, Math.max(0, session.cuts[index].startMs - 800));
    drawCuts(session);
  }

  function updateCuts(session) {
    session.error = '';
    drawCuts(session);
    report(session);
    persist(session, 'save-cuts', { cuts: session.cuts.map((cut) => ({ ...cut })) });
  }

  function updateEdge(session, edge, value) {
    const index = session.selectedCut;
    const { startMs, endMs } = session.cuts[index];
    const before = session.cuts[index - 1]?.endMs ?? 0;
    const after = session.cuts[index + 1]?.startMs ?? session.draft.durationMs;
    const remaining = session.draft.durationMs - session.cuts.reduce((sum, cut) => sum + cut.endMs - cut.startMs, 0);
    const available = Math.max(0, remaining - 100);
    const minimum = edge === 'startMs' ? Math.max(before, startMs - available) : startMs + 1;
    const maximum = edge === 'startMs' ? endMs - 1 : Math.min(after, endMs + available);
    if (Number.isFinite(value)) session.cuts[index][edge] = Math.max(minimum, Math.min(maximum, Math.round(value)));
    updateCuts(session);
  }

  function addCut(session) {
    const ms = session.playhead || 0;
    const cuts = session.cuts;
    const previous = cuts.findIndex((cut) => cut.startMs <= ms && cut.endMs > ms);
    if (previous !== -1) return selectCut(session, previous);
    const next = cuts.findIndex((cut) => cut.startMs >= ms);
    const index = next < 0 ? cuts.length : next;
    const before = cuts[index - 1]?.endMs ?? 0;
    const after = cuts[index]?.startMs ?? session.draft.durationMs;
    const startMs = Math.max(before, Math.min(ms, after - 1));
    const remaining = session.draft.durationMs - cuts.reduce((sum, cut) => sum + cut.endMs - cut.startMs, 0);
    const endMs = Math.min(after, startMs + 500, startMs + remaining - 100);
    if (endMs <= startMs) {
      session.error = '此处没有可新增的剪辑空间。';
      report(session);
      return;
    }
    cuts.splice(index, 0, { startMs, endMs });
    session.selectedCut = index;
    updateCuts(session);
  }

  function previewGroups(session) {
    const text = (session.draft.items || []).map(item => session.texts[item.id] ?? item.text).join('');
    return [{ text, start: 0, end: text.length }];
  }

  function proofreadMarkup(session) {
    const groups = previewGroups(session);
    return `<p>右侧是剪辑后实际说出的完整文章，将替换左侧原稿。识别切块已拼接，不再按时间片展示残句。下一步查看完整句子的对应关系，并确认原有资料的承载位置。</p>
      ${mediaMarkup(false)}${documentComparison(session, groups, null, false)}
      <div class="st-nr-actions">${action('map', session.draft.standalone ? '确认文字并为文稿命名' : '查看句子对应与资料承接', true)}${action('proofread', '重新识别校对')}${action('edit-cuts', '返回调整剪点')}</div>`;
  }

  function anchorRows(source) {
    return source.units.flatMap((unit) => (unit.intents || []).flatMap((intent) =>
      [intent, ...(intent.relatedSelections || [])].map((anchor, slot) => ({
        ...anchor, id: `${unit.id}/${intent.intentId}/${slot}`, unit, intent, slot,
      }))));
  }

  function highlighted(text, ranges) {
    const points = new Set([0, text.length]);
    for (const range of ranges) {
      if (range.start < 0 || range.end > text.length || range.end <= range.start) continue;
      points.add(range.start);
      points.add(range.end);
    }
    const edges = [...points].sort((a, b) => a - b);
    return edges.slice(1).map((end, index) => {
      const start = edges[index];
      const covering = ranges.filter((range) => range.start <= start && range.end >= end);
      const content = esc(text.slice(start, end));
      if (!covering.length) return content;
      const anchor = covering.find(range => range.active && range.id) || covering.find(range => range.id);
      return `<mark ${anchor ? `data-anchor="${esc(anchor.id)}"` : ''} class="${covering.some((range) => range.missing) ? 'is-unmatched' : ''} ${covering.some((range) => range.active) ? 'is-current' : ''} ${covering.every(range => range.discarded) ? 'is-discarded' : ''}">${content}</mark>`;
    }).join('');
  }

  function attachmentMarkup(attachment) {
    const name = esc(attachment.name || attachment.purpose || '资料附件');
    const preview = attachment.previewUrl && attachment.path && /\.(?:png|jpe?g|webp|gif|bmp|avif)$/iu.test(attachment.path)
      ? `<img loading="lazy" src="${esc(attachment.previewUrl)}" alt="${name}">` : '';
    const content = `${preview}${name}${attachment.purpose ? ` · ${esc(attachment.purpose)}` : ''}`;
    return attachment.path
      ? `<button type="button" class="st-nr-attachment" data-open-file="${esc(attachment.path)}">${content}</button>`
      : `<span class="st-nr-attachment">${content}</span>`;
  }

  function productMarkup(product) {
    return `<details class="st-nr-product"><summary>${esc(product.name)}</summary>
      ${product.summary ? `<p>${esc(product.summary)}</p>` : ''}
      ${product.sources.map((source) => `<p><strong>${esc(source.title)}</strong> ${esc(source.note)}</p>`).join('')}
      ${product.path ? `<button type="button" data-open-file="${esc(product.path)}">打开完整资料</button>` : ''}
    </details>`;
  }

  function documentComparison(session, groups, savedComparison, interactive = true) {
    const source = session.draft.source;
    const comparison = savedComparison || compare.comparison(source, groups);
    const anchors = anchorRows(source);
    const blocks = compare.originalBlocks(source);
    const rows = anchors.map(row => ({ ...row, globalStart: row.slot ? row.start : blocks.find(unit => unit.id === row.unit.id).start + row.start,
      globalEnd: row.slot ? row.end : blocks.find(unit => unit.id === row.unit.id).start + row.end }));
    session.anchorLocations = rows;
    session.comparison = comparison;
    const ranges = session.ranges || {};
    function paragraph(block, blockIndex, side) {
      const sentences = comparison[side].filter(row => row.blockIndex === blockIndex);
      const marks = side === 'original' ? rows.map(row => ({ start: row.globalStart, end: row.globalEnd, id: row.id,
        missing: !ranges[row.id], discarded: ranges[row.id]?.discard, active: session.activeAnchor === row.id }))
        : Object.entries(ranges).flatMap(([id, value]) => compare.rangesOf(value).map(range => ({ ...range, active: id === session.activeAnchor })));
      let cursor = block.start;
      const body = sentences.map(sentence => {
        const prefix = esc(block.text.slice(cursor - block.start, sentence.start - block.start));
        cursor = sentence.end;
        const pair = comparison.pairs.find(pair => (side === 'original' ? pair.originalIds : pair.spokenIds).includes(sentence.id));
        const original = pair ? pair.originalIds.map(id => comparison.original.find(row => row.id === id)?.text || '').join('') : '';
        const spoken = pair ? pair.spokenIds.map(id => comparison.spoken.find(row => row.id === id)?.text || '').join('') : '';
        const title = !interactive || !savedComparison ? '完整句子' : pair ? (original === spoken ? '原稿与口播一致' : '与另一侧高亮句子对应替换') : side === 'original' ? '口播中未找到对应句子' : '口播新增内容';
        const localMarks = marks.filter(row => row.start < sentence.end && row.end > sentence.start).map(row => ({ ...row,
          start: Math.max(row.start, sentence.start) - sentence.start, end: Math.min(row.end, sentence.end) - sentence.start }));
        return prefix + `<span class="st-nr-sentence ${savedComparison && (!pair || original !== spoken) ? 'is-changed' : ''}" data-sentence="${sentence.id}" data-side="${side}" title="${esc(title)}">${highlighted(sentence.text, interactive ? localMarks : [])}</span>`;
      }).join('') + esc(block.text.slice(cursor - block.start));
      return `<article class="st-nr-document-unit"><small>${side === 'original' ? '原单元' : '口播单元'} ${blockIndex + 1}</small><p ${side === 'original' ? 'data-original-start' : 'data-spoken-start'}="${block.start}">${body}</p></article>`;
    }
    return `<div class="st-nr-docs st-nr-papers">
      <section class="st-nr-document" aria-label="完整原稿"><h3>原稿 · ${esc(session.name)}</h3><div data-original>${blocks.map((block, i) => paragraph(block, i, 'original')).join('')}</div></section>
      <section class="st-nr-document" aria-label="完整剪后口播稿"><h3>剪后口播稿 · 将替换原稿</h3><div data-spoken tabindex="0">${groups.map((block, i) => paragraph(block, i, 'spoken')).join('')}</div></section>
    </div>`;
  }

  function mappingMarkup(session) {
    const { draft, ranges, activeAnchor } = session;
    const anchors = anchorRows(draft.source);
    const missing = anchors.filter(row => !ranges[row.id]).length;
    const active = anchors.find(row => row.id === activeAnchor);
    const docs = documentComparison(session, draft.groups, draft.comparison);
    const details = active ? `<strong>当前资料：${esc(active.intent.instruction || '已保存的选区资料')}</strong>
      <div class="st-nr-materials">${[...(active.intent.attachments || []).map(attachmentMarkup), ...(active.intent.products || []).map(productMarkup)].join('')}</div>
      <p>${ranges[activeAnchor]?.discard ? '已选择不保留。可撤销，或在右侧重新划选承载文字。' : !ranges[activeAnchor] ? '这处资料尚未承接。请在右侧划选文字来承载它，或者选择不保留。' : '右侧带橙色边框的深黄色区域承载当前资料。划选已承载的文字会移除；划选未承载的文字会加入，可划选中间部分。清空范围后仍需重新绑定或明确选择不保留。'}</p>
      ${action('discard', '不保留此处资料')}` : '<p>点击左侧带资料的文字或下方资料标签，再到右侧划选承载范围。</p>';
    return `<p>右侧完整口播稿将替换原稿。移动到任一句子，左右对应的完整句子会同时点亮；新增或漏念的句子单独点亮。红框表示尚未承接的原稿资料。</p>
      ${!draft.comparison ? `<p>这份旧审核尚未生成完整句子关系。${action('map', '生成完整句子对应', true)}</p>` : ''}
      ${docs}
      <aside class="st-nr-review-tools"><div class="st-nr-anchor-tabs">${anchors.map((row, index) =>
        `<button type="button" data-anchor="${esc(row.id)}" class="${!ranges[row.id] ? 'is-unmatched' : ''} ${row.id === activeAnchor ? 'is-current' : ''}">资料 ${index + 1}${ranges[row.id]?.discard ? ' · 不保留' : !ranges[row.id] ? ' · 待承接' : ' · 已承接'}</button>`).join('')}</div>
        ${details}<p data-selection-feedback role="status">${esc(session.selectionFeedback || '')}</p></aside>
      <div class="st-nr-actions">${action('undo-mapping', '撤销上次承接调整', false, !session.mappingUndo?.length)}
        ${action('apply', `确认替换原稿${missing ? `（还有 ${missing} 处资料待处理）` : ''}`, true, missing > 0 || !draft.comparison)}${action('proofread', '重新识别校对')}${action('edit-cuts', '返回调整剪点')}</div>`;
  }

  function highlightSentence(session, id, scroll = false) {
    const pair = session.comparison?.pairs.find(pair => [...pair.originalIds, ...pair.spokenIds].includes(id));
    const ids = new Set(pair ? [...pair.originalIds, ...pair.spokenIds] : [id]);
    const side = session.comparison.original.some(row => row.id === id) ? 'original' : 'spoken';
    let scrolled = false;
    for (const element of session.element.querySelectorAll('[data-sentence]')) {
      element.classList.toggle('is-linked', ids.has(element.dataset.sentence));
      if (scroll && !scrolled && ids.has(element.dataset.sentence) && element.dataset.side !== side) {
        element.scrollIntoView({ block: 'nearest' }); scrolled = true;
      }
    }
  }

  function setMapping(session, value) {
    session.mappingUndo ||= [];
    session.mappingUndo.push(structuredClone(session.ranges));
    if (session.mappingUndo.length > 40) session.mappingUndo.shift();
    if (value) session.ranges[session.activeAnchor] = value;
    else delete session.ranges[session.activeAnchor];
    persist(session, 'save-mappings', { ranges: structuredClone(session.ranges) });
    redrawMapping(session);
  }

  function captureSelection(session, container) {
    if (session.busy || mounted !== session) return;
    const selection = window.getSelection();
    session.pendingRange = null;
    if (selection?.rangeCount && !selection.isCollapsed && session.activeAnchor) {
      const range = selection.getRangeAt(0);
      const offset = (node, index) => {
        const parent = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('[data-spoken-start]');
        if (!parent || !container.contains(parent)) return null;
        const prefix = document.createRange();
        prefix.selectNodeContents(parent);
        prefix.setEnd(node, index);
        return Number(parent.dataset.spokenStart) + prefix.toString().length;
      };
      const start = offset(range.startContainer, range.startOffset);
      const end = offset(range.endContainer, range.endOffset);
      if (start !== null && end !== null && end > start && /[\p{L}\p{N}\p{S}\p{M}]/u.test(selection.toString())) {
        session.pendingRange = { start, end, method: 'manual' };
      }
    }
    if (session.pendingRange) {
      const value = compare.toggleRange(session.ranges[session.activeAnchor], session.pendingRange);
      if (compare.rangesOf(value).length > 20) {
        session.error = '一份资料最多承接 20 段文字，请缩小选区。'; report(session); return;
      }
      session.selectionFeedback = '已更新承载范围；可用「撤销上次承接调整」恢复。';
      window.getSelection()?.removeAllRanges();
      session.pendingRange = null;
      setMapping(session, value);
    }
  }

  function redrawMapping(session) {
    const original = session.element.querySelector('[data-original]').scrollTop;
    const spoken = session.element.querySelector('[data-spoken]').scrollTop;
    render(session);
    session.element.querySelector('[data-original]').scrollTop = original;
    session.element.querySelector('[data-spoken]').scrollTop = spoken;
  }

  function click(session, event) {
    if (mounted !== session || session.busy) return;
    const button = event.target.closest('button, [data-anchor]');
    const target = button?.dataset;
    const sentence = event.target.closest('[data-sentence]');
    if (sentence && !target?.anchor && sentence.dataset.side === 'original') {
      const row = session.comparison.original.find(row => row.id === sentence.dataset.sentence);
      const anchor = session.anchorLocations.find(anchor => anchor.globalStart < row.end && anchor.globalEnd > row.start);
      session.activeAnchor = anchor?.id || '';
      redrawMapping(session);
      highlightSentence(session, row.id, true);
      return;
    }
    if (target?.action === 'standalone') return void studio.app.startStandalone();
    if (target?.action === 'add-trim') return studio.app.run('addTrimCut');
    if (target?.action === 'restore-trim') return studio.app.restoreTrimCut();
    if (target?.action === 'open-timeline') {
      session.reviewRough = false;
      session.error = '';
      return render(session);
    }
    if (target?.openFile) {
      window.desktopApi.openPath(target.openFile).then((error) => {
        if (error) { session.error = error; report(session); }
      }).catch((error) => { session.error = error.message; report(session); });
      return;
    }
    if (target?.cut !== undefined) return selectCut(session, Number(target.cut));
    if (target?.reviewSeek !== undefined && session.media) {
      session.media.currentTime = Number(target.reviewSeek) / 1000;
      session.media.play().catch((error) => { session.error = error.message; report(session); });
      return;
    }
    if (target?.reviewSeek !== undefined) {
      studio.view.seek(Number(target.reviewSeek));
      studio.view.play();
      return;
    }
    if (target?.nudge) return updateEdge(session, target.nudge, session.cuts[session.selectedCut][target.nudge] + Number(target.delta));
    if (target?.anchor) {
      session.activeAnchor = target.anchor;
      session.pendingRange = null;
      redrawMapping(session);
      const location = session.anchorLocations.find(row => row.id === target.anchor);
      const sentence = session.comparison.original.find(row => row.start < location.globalEnd && row.end > location.globalStart);
      if (sentence) highlightSentence(session, sentence.id, true);
      session.element.querySelector('[data-spoken] mark.is-current')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (target?.action === 'add-cut') return addCut(session);
    if (target?.action === 'remove-cut') {
      session.cuts.splice(session.selectedCut, 1);
      session.selectedCut = -1;
      return updateCuts(session);
    }
    if (target?.action === 'back') {
      session.reviewBack = true;
      session.error = '';
      return render(session);
    }
    if (target?.action === 'bind') {
      if (!session.pendingRange || !session.activeAnchor) return;
      session.ranges[session.activeAnchor] = session.pendingRange;
      session.pendingRange = null;
      session.error = '';
      persist(session, 'save-mappings', { ranges: { ...session.ranges } });
      redrawMapping(session);
      return;
    }
    if (target?.action === 'discard' && session.activeAnchor) {
      session.selectionFeedback = '这处资料不再挂载到新文稿；原稿与审核记录会备份。';
      setMapping(session, { discard: true });
      return;
    }
    if (target?.action === 'undo-mapping' && session.mappingUndo?.length) {
      session.ranges = session.mappingUndo.pop();
      session.selectionFeedback = '已撤销上次承接调整。';
      persist(session, 'save-mappings', { ranges: structuredClone(session.ranges) });
      redrawMapping(session);
      return;
    }
    if (target?.action) {
      const key = target.action;
      const payload = key === 'confirm-cut' ? { cuts: session.cuts }
        : key === 'map' ? { texts: session.texts, destinations: session.destinations }
        : key === 'apply' ? { ranges: session.ranges, name: session.element.querySelector('[data-manuscript-name]')?.value } : {};
      void perform(session, key, payload);
      return;
    }
    const track = event.target.closest('[data-track]');
    if (track) {
      const box = track.getBoundingClientRect();
      seek(session, (event.clientX - box.left) / box.width * session.draft.durationMs);
    }
  }

  function input(session, { target }) {
    if (target.matches('[data-manuscript-name]')) session.manuscriptName = target.value;
    if (target.dataset.text) session.texts[target.dataset.text] = target.value;
  }

  function change(session, { target }) {
    if (target.matches('[data-trim-edge]')) {
      if (mounted !== session || session.busy) return;
      studio.app.updateTrimCut(target.dataset.trimEdge, target.value);
      refreshTrimControls(true);
      return;
    }
    if (target.matches('[data-skip]')) session.skipCuts = target.checked;
    if (target.matches('[data-pick-cut]')) selectCut(session, Number(target.value));
    if (target.dataset.edge) updateEdge(session, target.dataset.edge, target.value === '' ? NaN : Number(target.value));
    if (target.dataset.destination) session.destinations[target.dataset.destination] = target.value;
  }

  // 将剪辑建议数据传递给主剪辑台
  function notifyMainStudio(session) {
    return studio.app?.openNarrationRough?.(session.id, session.draft, session.cuts, session.skipCuts) || false;
  }

  // 保存剪辑建议的修改
  function saveTrimSuggestions(suggestions) {
    if (!mounted || mounted.busy || mounted.draft?.phase !== 'rough') return;
    const doc = studio.S.doc;
    if (!suggestions || doc?.projectId !== mounted.id) return;
    studio.bindTrimSuggestions(doc);
    const roughDocument = JSON.parse(JSON.stringify(doc));
    mounted.cuts = studio.roughSourceCuts(doc, mounted.draft.durationMs);
    mounted.draft.roughDocument = roughDocument;
    mounted.skipCuts = suggestions.skipCuts !== false;
    persist(mounted, 'save-cuts', { cuts: mounted.cuts.map(cut => ({ ...cut })), roughDocument });
  }

  // 应用剪辑建议
  async function applyTrimSuggestions(suggestions) {
    if (!mounted || mounted.busy || mounted.draft?.phase !== 'rough') return;
    studio.view.pause();
    saveTrimSuggestions(suggestions);
    await perform(mounted, 'confirm-cut', { cuts: mounted.cuts });
  }

  // 取消剪辑建议
  function cancelTrimSuggestions() {
    if (!mounted || mounted.busy || mounted.draft?.phase !== 'rough') return;
    studio.view.pause();
    studio.app.openNarrationReview();
  }

  studio.narration = { mount, leave, refreshTrimControls, saveTrimSuggestions, applyTrimSuggestions, cancelTrimSuggestions,
    isAutoTranscribeEnabled, setAutoTranscribeEnabled, bindAutoTranscribeToggle,
    startImport: (element, project, onComplete) => {
      leave();
      const session = { id: project.id, name: project.name, element, lockElement: element, onComplete,
        selectedCut: -1, activeAnchor: '', skipCuts: true, draft: { phase: 'idle', standalone: Boolean(project.standalone) } };
      mounted = session;
      sessions.set(session.id, session);
      render(session);
      void perform(session, 'import', {}).then(() => {
        if (session.draft.phase === 'idle') return poll(session, true);
      });
    },
    importIfIdle: async () => { const session = mounted; if (!session) return; await session.ready;
      if (mounted === session && session.draft?.phase === 'idle') await perform(session, 'import', {}); },
    reviewOriginal: async () => {
      if (!mounted || mounted.busy) return;
      studio.view.pause();
      await studio.app.saveNow();
      await perform(mounted, 'edit-cuts', {});
    },
    importMedia: async () => { const session = mounted; if (!session) return; await session.ready;
      if (mounted === session) await perform(session, 'import', {}); } };
})();
