/* The player owns its captured task identity; changing the workbench selection
   cannot retarget a draft or an in-flight submission. */
(() => {
  chatMedia.bind('chatInput', () => currentChatKey());
  chatMedia.bind('atomicChatInput', () => `atomic:${state.atomicJobId}`);
  const palette = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4'];
  let active = null;
  const database = new Promise((resolve, reject) => {
    const request = indexedDB.open('video-review-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  database.catch(() => {});
  async function clearCreationReviews(ids) {
    const db = await database;
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('drafts','readwrite');
      const table=tx.objectStore('drafts');
      for (const id of ids) {
        const prefix='studio/creation/'+id+'-';
        table.delete(IDBKeyRange.bound(prefix,prefix+'\uffff'));
      }
      tx.oncomplete=resolve;
      tx.onabort=tx.onerror=()=>reject(tx.error);
    });
  }
  async function store(mode, key, value) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('drafts', mode), table = tx.objectStore('drafts');
      const request = mode === 'readonly' ? table.get(key) : table.put(value, key);
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('批注草稿保存失败'));
    });
  }
  const timeLabel = (seconds) => `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toFixed(3).padStart(6, '0')}`;
  function save(session) {
    const snapshot = structuredClone(session.draft);
    session.saveChain = session.saveChain.catch(() => {}).then(() => store('readwrite', session.key, snapshot));
    session.saveChain.catch(() => { if (session === active) session.hint.textContent = '草稿保存失败，请保持窗口打开并提交批注。'; });
    return session.saveChain;
  }
  function getFrame(session) {
    return session.draft.frames.find((frame) => Math.abs(frame.time - session.video.currentTime) < .015);
  }
  function render(session) {
    if (session !== active) return;
    const { video, ink, draft } = session;
    ink.replaceChildren();
    session.labels.replaceChildren();
    session.surface.classList.toggle('review-playing', !video.paused || video.seeking);
    session.play.textContent = video.paused ? '播放' : '暂停并批注';
    session.clock.textContent = `${timeLabel(video.currentTime)} / ${timeLabel(Number.isFinite(video.duration) ? video.duration : 0)}`;
    session.seek.max = String(Number.isFinite(video.duration) ? video.duration : 0);
    session.seek.value = String(video.currentTime);
    if (video.paused && !video.seeking) {
      const frame = getFrame(session);
      for (const [index, stroke] of (frame?.strokes || []).entries()) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        line.setAttribute('points', stroke.points.map(([x, y]) => `${x * 1000},${y * 1000}`).join(' '));
        line.setAttribute('stroke', stroke.color); line.setAttribute('fill', 'none'); line.setAttribute('stroke-width', '3');
        line.setAttribute('vector-effect', 'non-scaling-stroke'); line.setAttribute('stroke-linecap', 'round'); line.setAttribute('stroke-linejoin', 'round');
        ink.append(line);
        if (session.drawing === stroke) continue;
        const [x, y] = stroke.points.at(-1);
        const button = document.createElement('button'); button.type = 'button'; button.className = 'review-note-anchor';
        button.textContent = `✎ ${index + 1}`; button.title = '编辑此颜色的共同修改要求';
        button.style.left = `${Math.min(.91, x) * 100}%`; button.style.top = `${Math.min(.9, y) * 100}%`; button.style.backgroundColor = stroke.color;
        button.onclick = () => { session.color = stroke.color; renderGroups(session); session.groupInputs.get(stroke.color)?.focus(); };
        session.labels.append(button);
      }
    }
    session.frames.replaceChildren();
    draft.frames.filter((frame) => frame.strokes.length).sort((a, b) => a.time - b.time).forEach((frame) => {
      const row = document.createElement('div');
      const jump = document.createElement('button'); jump.type = 'button'; jump.textContent = `${timeLabel(frame.time)} · ${frame.strokes.length} 处`;
      jump.onclick = () => { video.pause(); video.currentTime = frame.time; };
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '删除'; remove.title = '删除这一帧的批注';
      remove.onclick = () => { draft.frames = draft.frames.filter((item) => item !== frame); save(session); render(session); renderGroups(session); };
      row.append(jump, remove); session.frames.append(row);
    });
  }
  function renderGroups(session) {
    session.groupInputs = new Map(); session.groups.replaceChildren(); session.colors.replaceChildren();
    for (const color of palette) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'review-color';
      button.style.backgroundColor = color; button.setAttribute('aria-label', `使用${color}圈选`); button.setAttribute('aria-pressed', String(color === session.color));
      button.onclick = () => { session.color = color; renderGroups(session); }; session.colors.append(button);
    }
    const used = new Set(session.draft.frames.flatMap((frame) => frame.strokes.map((stroke) => stroke.color)));
    for (const color of used) {
      const label = document.createElement('label'); label.style.borderColor = color;
      const title = document.createElement('span'); title.textContent = `${palette.indexOf(color) + 1}号问题 · 所有同色区域共用`; title.style.color = color;
      const input = document.createElement('textarea'); input.maxLength = 2000; input.rows = 3; input.placeholder = '说明这个颜色圈出的区域需要怎样修改…';
      input.value = session.draft.groups[color] || ''; input.oninput = () => { session.draft.groups[color] = input.value; save(session); };
      label.append(title, input); session.groups.append(label); session.groupInputs.set(color, input);
    }
  }
  function capture(video) {
    if (video.readyState < 2 || !video.videoWidth) throw new Error('视频画面尚未加载，请等画面出现后再圈选。');
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1440 / video.videoWidth, 1000 / video.videoHeight);
    canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  }
  async function annotatedImage(frame) {
    const img = new Image(); img.src = frame.image; await img.decode();
    const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);
    ctx.lineWidth = Math.max(3, img.width / 400); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    frame.strokes.forEach((stroke, index) => {
      ctx.lineWidth = stroke.width ? stroke.width * img.width / 1000 : Math.max(3, img.width / 400);
      ctx.strokeStyle = stroke.color; ctx.beginPath(); stroke.points.forEach(([x, y], i) => i ? ctx.lineTo(x * img.width, y * img.height) : ctx.moveTo(x * img.width, y * img.height)); ctx.stroke();
      const [x, y] = stroke.points.at(-1); ctx.fillStyle = stroke.color; ctx.fillRect(Math.min(img.width - 34, x * img.width), Math.min(img.height - 26, y * img.height), 34, 26);
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 18px sans-serif'; ctx.fillText(String(index + 1), Math.min(img.width - 28, x * img.width + 6), Math.min(img.height - 6, y * img.height + 20));
    });
    // Avoid synchronous PNG compression while the user is navigating the player.
    const dataUrl = await new Promise((resolve, reject) => {
      canvas.toBlob(blob => {
        if (!blob) return reject(new Error('批注图片生成失败，请重试。'));
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('批注图片读取失败，请重试。'));
        reader.readAsDataURL(blob);
      }, 'image/png');
    });
    return { name: `批注帧 ${timeLabel(frame.time)}.png`, dataUrl };
  }
  async function submit(session) {
    if (session.submitting || session.drawing) return;
    const frames = structuredClone(session.draft.frames.filter((frame) => frame.strokes.length).sort((a, b) => a.time - b.time));
    const colors = [...new Set(frames.flatMap((frame) => frame.strokes.map((stroke) => stroke.color)))];
    if (!frames.length) { session.hint.textContent = '请先暂停视频并圈选一处需要修改的区域。'; return; }
    if (frames.length > 12) { session.hint.textContent = '一次最多提交 12 个批注帧，请分批提交。'; return; }
    const missing = colors.find((color) => !session.draft.groups[color]?.trim());
    if (missing) { session.hint.textContent = '每种颜色都需要填写修改要求；同色只需填写一次。'; session.groupInputs.get(missing)?.focus(); return; }
    session.submitting = true; session.submit.disabled = true; session.video.pause(); session.surface.classList.add('review-submitting');
    session.layer.querySelectorAll('.review-layout button,.review-layout input,.review-layout textarea').forEach((input) => input.disabled = true);
    const videoReview = { videoPath: session.file.path, videoSize: session.file.size || 0, videoModifiedAt: session.file.modifiedAt || '', groups: colors.map((color) => ({ color, text: session.draft.groups[color].trim() })), frames: frames.map(({ time, strokes }) => ({ time, strokes })) };
    const message = `请按视频批注修改这个视频。\n${session.file.name || session.file.path}\n${colors.map((color) => `${color}：${session.draft.groups[color].trim()}`).join('\n')}\n批注时间：${frames.map((frame) => timeLabel(frame.time)).join('、')}`;
    try {
      const attachments = await Promise.all(frames.map(annotatedImage));
      session.hint.textContent = '正在保存截图与批注，并提交到此视频的原制作对话…';
      const result = session.target.atomic
        ? await api.sendAtomicJobChat({ jobId: session.target.jobId, message, attachments, videoReview, intent: 'user_revision' })
        : await api.sendCodexChat({ ...session.target.request, message, attachments, videoReview, ...session.target.config });
      if (result?.ok === false) throw new Error(result.error || '批注提交失败');
      session.target.conversation.messages.push({ role: 'user', content: message, attachments, time: chatClock() }, { role: 'assistant', content: result.content || '批注已提交到原制作对话。', time: chatClock() });
      session.draft = { frames: [], groups: {} }; await save(session);
      session.hint.textContent = '已提交，智能助手会根据每一帧和同色分组处理修改。';
      render(session); renderGroups(session); renderCodexChat();
      if (session.target.atomic) await loadAtomicJobs(true).catch(() => {}); else await refreshProjectsPreservingSelection().catch(() => {});
      showToast('视频批注已提交到原制作对话');
    } catch (error) { session.hint.textContent = `提交未完成：${error.message}。批注草稿已保留，可以重试。`; }
    finally { session.submitting = false; session.submit.disabled = false; session.surface.classList.remove('review-submitting'); session.layer.querySelectorAll('.review-layout button,.review-layout input,.review-layout textarea').forEach((input) => input.disabled = false); }
  }
  async function open(file, target) {
    if (active) return;
    const layer = document.createElement('div'); layer.className = 'video-review-layer';
    layer.innerHTML = `<section class="video-review-dialog" role="dialog" aria-modal="true" aria-labelledby="videoReviewTitle"><header><div><strong id="videoReviewTitle">视频画面批注</strong><small></small></div><button type="button" class="review-close" aria-label="关闭批注窗口">关闭</button></header><div class="review-layout"><main><div class="review-surface"><video preload="auto" playsinline></video><svg class="review-ink" viewBox="0 0 1000 1000" preserveAspectRatio="none"></svg><div class="review-labels"></div></div><div class="review-controls"><button type="button" class="review-play">播放</button><button type="button" class="review-back">−0.04秒</button><button type="button" class="review-forward">＋0.04秒</button><input class="review-seek" type="range" min="0" step="0.001" value="0" aria-label="视频时间"><span class="review-clock"></span></div><div class="review-toolbar"><div class="review-colors"></div><button type="button" class="review-undo">撤销这一帧最后一笔</button></div><p>暂停后在画面圈选，点击笔迹旁的 ✎ 填写要求。同色是同一问题，有不同问题请换一种颜色。播放时隐藏笔迹。</p><div class="review-frames"></div></main><aside><h3>修改问题</h3><div class="review-groups"></div><p class="review-hint" role="status">批注草稿自动保存。可在多个时间点圈选，最后一起提交。</p><button type="button" class="review-submit">提交全部批注给智能助手</button></aside></div></section>`;
    document.body.append(layer);
    const query = (selector) => layer.querySelector(selector);
    const session = { file, target, layer, key: JSON.stringify([target.identity, file.path, file.size || 0, file.modifiedAt || '']), draft: { frames: [], groups: {} }, color: palette[0], saveChain: Promise.resolve(), submitting: false, drawing: null,
      video: query('video'), surface: query('.review-surface'), ink: query('.review-ink'), labels: query('.review-labels'), groups: query('.review-groups'), colors: query('.review-colors'), frames: query('.review-frames'), hint: query('.review-hint'), play: query('.review-play'), clock: query('.review-clock'), seek: query('.review-seek'), submit: query('.review-submit') };
    active = session;
    query('header small').textContent = file.name || file.relativePath || '当前视频';
    const close = async () => {
      if (session.submitting) { session.hint.textContent = '批注正在提交，请等提交结果。'; return; }
      session.video.pause();
      try { await save(session); } catch { session.hint.textContent = '草稿保存失败，请先提交批注后再关闭。'; return; }
      session.video.removeAttribute('src'); session.video.load(); layer.remove(); active = null;
      document.removeEventListener('keydown', keyboard);
    };
    const keyboard = (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
      else if (event.code === 'Space' && !/INPUT|TEXTAREA|BUTTON/.test(document.activeElement.tagName)) { event.preventDefault(); session.play.click(); }
      else if (event.key === 'Tab') { const focusable = [...layer.querySelectorAll('button,input,textarea')].filter((item) => !item.disabled); const first = focusable[0], last = focusable.at(-1); if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } }
    };
    document.addEventListener('keydown', keyboard);
    query('.review-close').onclick = close;
    session.play.onclick = () => { if (session.submitting) return; if (session.video.paused) session.video.play().catch((error) => session.hint.textContent = error.message); else session.video.pause(); render(session); };
    query('.review-back').onclick = () => { session.video.pause(); session.video.currentTime = Math.max(0, session.video.currentTime - .04); };
    query('.review-forward').onclick = () => { session.video.pause(); session.video.currentTime = Math.min(session.video.duration || 0, session.video.currentTime + .04); };
    session.seek.oninput = () => { session.video.pause(); session.video.currentTime = Number(session.seek.value); };
    query('.review-undo').onclick = () => { const frame = getFrame(session); if (frame) { frame.strokes.pop(); save(session); render(session); renderGroups(session); } };
    session.submit.onclick = () => submit(session);
    for (const event of ['play', 'pause', 'timeupdate', 'seeking', 'seeked', 'loadeddata']) session.video.addEventListener(event, () => render(session));
    session.video.addEventListener('loadedmetadata', () => { session.surface.style.aspectRatio = `${session.video.videoWidth} / ${session.video.videoHeight}`; session.surface.style.setProperty('--video-ratio', session.video.videoWidth / session.video.videoHeight); render(session); });
    session.video.addEventListener('error', () => { session.hint.textContent = '视频加载失败，请检查输出文件是否仍存在，或关闭后重新打开。'; });
    const point = (event) => { const rect = session.ink.getBoundingClientRect(); return [Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))]; };
    session.ink.onpointerdown = (event) => {
      if (event.button !== 0 || !session.video.paused || session.video.seeking || session.submitting || session.drawing) return;
      try {
        let frame = getFrame(session);
        if (!frame) { if (session.draft.frames.filter((item) => item.strokes.length).length >= 12) throw new Error('一次最多批注 12 帧，请先提交。'); frame = { time: session.video.currentTime, strokes: [], image: capture(session.video) }; session.draft.frames.push(frame); }
        if (frame.strokes.length >= 200) throw new Error('这一帧的笔迹已达上限。');
        session.drawing = { color: session.color, points: [point(event)] }; frame.strokes.push(session.drawing); session.ink.setPointerCapture(event.pointerId); event.preventDefault(); render(session);
      } catch (error) { session.hint.textContent = error.message; }
    };
    session.ink.onpointermove = (event) => { if (!session.drawing || session.drawing.points.length >= 5000) return; session.drawing.points.push(point(event)); render(session); };
    const finish = () => { if (!session.drawing) return; if (session.drawing.points.length < 2) session.drawing.points.push([...session.drawing.points[0]]); session.drawing = null; save(session); render(session); renderGroups(session); };
    session.ink.onpointerup = finish; session.ink.onpointercancel = finish; session.ink.onlostpointercapture = finish;
    try { const saved = await store('readonly', session.key); if (saved?.frames && saved?.groups) session.draft = saved; } catch { session.hint.textContent = '无法读取本地草稿，关闭窗口前请先提交。'; }
    if (active !== session) return;
    session.video.src = file.previewUrl || atomicPathToPreviewUrl(file.path);
    render(session); renderGroups(session); query('.review-close').focus();
  }
  window.videoReview = { clearCreationReviews, open, palette, timeLabel, annotatedImage, store, get active() { return active; }, submit: () => active && submit(active) };
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-review-video]'); if (!button) return;
    const file = { path: button.dataset.reviewVideo, previewUrl: button.dataset.reviewUrl, name: button.dataset.reviewName, size: Number(button.dataset.reviewSize || 0), modifiedAt: button.dataset.reviewModified || '' };
    const atomic = Boolean(button.closest('#atomicWorkspaceMain, #atomicArtifactPreview'));
    const job = atomic ? currentAtomicJob() : unitProductionJobs(currentUnit()).find((item) => button.dataset.reviewJob ? item.renderJobId === button.dataset.reviewJob : atomicArtifactFiles(item, 'outputs').some((output) => output.path === file.path)) || currentUnitRenderJob();
    const request = { projectId: currentProject()?.id || '', unitId: currentUnit()?.id || '', renderJobId: job?.renderJobId || '', taskInstanceId: job?.taskInstanceId || '' };
    const identity = atomic ? `atomic:${state.atomicJobId}` : `${request.projectId}/${request.unitId}${request.renderJobId ? `/${request.renderJobId}/${request.taskInstanceId}` : ''}`;
    const target = { atomic, jobId: state.atomicJobId, request, identity, config: { ...state.runConfig }, conversation: atomic ? atomicConversation(state.atomicJobId) : currentChatConversation(identity) };
    button.closest('.preview-media')?.querySelector('video')?.pause();
    open(file, target).catch((error) => showToast(error.message));
  });
})();
