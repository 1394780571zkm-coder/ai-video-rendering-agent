// 剪辑工作台 · 时间线与播放器视图。
// 片段用 DOM 承载交互，胶片缩略图、波形、逐字轨与刻度用单张画布按可视区绘制，
// 播放时以口播媒体自身的时钟驱动成片时间，避免音画漂移。
// 拖拽阈值、光标锚点缩放、剃刀吸附阈值的做法改写自 FreeCut（MIT License）。
(() => {
  "use strict";
  const Studio = (window.Studio = window.Studio || {});
  const C = Studio;
  const HEADER_W = 132;
  const PAD = 14;
  const DRAG_THRESHOLD = 3;
  const SNAP_PX = 9;
  const RAZOR_SNAP_PX = 10;
  const MIN_PX_PER_MS = 0.0015;
  const MAX_PX_PER_MS = 0.6;

  const S = (Studio.S = Studio.S || {
    active: false, load: null, doc: null, charIndex: new Map(), mapped: [], mappedRevision: -1, revision: 0,
    time: 0, playing: false, selection: new Set(), primaryId: "", tool: "select", clipboard: null,
    history: C.createHistory(), media: new Map(), hoverTime: null, gesture: null, selectedTrimCut: -1,
  });

  const V = (Studio.view = {});
  let refs = null;
  let rows = [];
  const clipEls = new Map();
  const unitBoundaryEls = new Map();
  const images = new Map();
  let drawQueued = false;
  let frameQueued = false;
  let rafId = 0;
  let lastTick = 0;
  let lastCaptionIndex = -2;

  const pxPerMs = () => S.doc?.settings?.pxPerMs || 0.08;
  const contentX = (time) => PAD + time * pxPerMs();
  const timeAtContentX = (x) => Math.max(0, (x - PAD) / pxPerMs());
  const fps = () => S.doc?.canvas?.fps || 30;
  const frameMs = () => 1000 / fps();
  const duration = () => (S.doc ? C.timelineDuration(S.doc) : 1000);

  function image(url) {
    if (!url) return null;
    let entry = images.get(url);
    if (!entry) {
      const element = new Image();
      element.decoding = "async";
      entry = { element, ready: false };
      element.onload = () => { entry.ready = true; V.scheduleDraw(); };
      element.src = url;
      images.set(url, entry);
    }
    return entry.ready ? entry.element : null;
  }

  V.prepareSheets = async thumbs => {
    if (!thumbs?.sheets?.length) throw new Error("未生成时间线缩略图");
    await Promise.all(thumbs.sheets.map(V.prepareImage));
  };

  V.prepareImage = async file => {
    const url = C.fileUrl(file);
    if (image(url)) return;
    const entry = images.get(url);
    try {
      await entry.element.decode();
      entry.ready = true;
    } catch {
      images.delete(url);
      throw new Error("无法读取时间线图片或缩略图");
    }
  };

  function mapped() {
    if (S.mappedRevision !== S.revision) {
      S.mapped = C.mapCharacters(S.doc, S.charIndex);
      S.mappedRevision = S.revision;
    }
    return S.mapped;
  }
  V.mapped = mapped;

  // ---------- 布局 ----------

  function layoutRows() {
    rows = [];
    let top = 6;
    const tracks = [...S.doc.tracks];
    if (!S.roughJobId && !tracks.some(t => t.type === "animation") &&
        [...C.unitSpans(S.doc).keys()].some(id => Studio.sceneEditor?.target(id))) {
      const index = tracks.findIndex(t => t.type === "main");
      tracks.splice(index, 0, {id: "scene-draft-lane", type: "animation", locked: true, draft: true, clips: []});
    }
    for (const track of tracks) {
      const meta = C.TRACK_META[track.type] || C.TRACK_META.video;
      rows.push({ key: track.id, type: track.type, track, top, height: meta.height });
      top += meta.height;
    }
    return top + 46;
  }

  function rowForTrack(trackId) {
    return rows.find((row) => row.track?.id === trackId);
  }

  function rowAtY(y) {
    return rows.find((row) => y >= row.top && y < row.top + row.height) || null;
  }

  V.mount = (elements) => {
    refs = elements;
    bindTimeline();
    bindPlayer();
    new ResizeObserver(() => { V.scheduleDraw(); V.layoutStage(); }).observe(refs.viewport);
    new ResizeObserver(() => V.layoutStage()).observe(refs.playerViewport);
  };

  V.renderTimeline = () => {
    if (!refs || !S.doc || !S.active) return;
    const height = layoutRows();
    const width = Math.max(refs.viewport.clientWidth, contentX(duration()) + 420);
    refs.content.style.width = `${width}px`;
    refs.content.style.height = `${height}px`;
    renderHeaders(height);
    renderClips();
    V.updatePlayhead();
    V.scheduleDraw();
  };

  function renderHeaders(height) {
    const html = rows.map((row) => {
      const track = row.track;
      const meta = C.TRACK_META[track.type];
      let label = track.type === "main" ? "口播主轨" : track.name || meta.label;
      if (C.isMaterialTrack(track) && label === meta.label) {
        const kind = track.clips[0]?.kind;
        if (kind && track.clips.every((clip) => clip.kind === kind)) label += kind === "image" ? "·图片" : "·视频";
      }
      if (track.draft) return `<div class="st-th st-th-animation" data-top="${row.top}" data-height="${row.height}"><span>单元动画</span></div>`;
      const title = track.independent ? `${label}（独立轨道）` : label;
      const canMute = ["main", "video", "animation", "audio"].includes(track.type);
      return `<div class="st-th st-th-${track.type}${track.hidden ? " is-hidden" : ""}${track.locked ? " is-locked" : ""}" data-top="${row.top}" data-height="${row.height}" data-track-header="${track.id}">
        <span title="${C.escape(title)}">${C.escape(label)}</span>
        <div>
          <button type="button" data-track-action="lock" class="${track.locked ? "on" : ""}" title="${track.locked ? "解锁轨道" : "锁定轨道"}">${track.locked ? "🔒" : "🔓"}</button>
          ${track.type === "audio" ? "" : `<button type="button" data-track-action="hide" class="${track.hidden ? "on" : ""}" title="${track.hidden ? "显示轨道" : "隐藏轨道"}">${track.hidden ? "◌" : "◉"}</button>`}
          ${canMute ? `<button type="button" data-track-action="mute" class="${track.muted ? "on" : ""}" title="${track.muted ? "取消静音" : "轨道静音"}">${track.muted ? "🔇" : "🔊"}</button>` : ""}
        </div>
      </div>`;
    }).join("");
    if (refs.headers.__html !== html) {
      refs.headers.innerHTML = `<div class="st-th-inner">${html}</div>`;
      refs.headers.__html = html;
      // 页面 CSP 不接受标记里的 style 属性，几何尺寸通过 CSSOM 设置。
      for (const element of refs.headers.querySelectorAll("[data-top]")) element.style.cssText = `top:${element.dataset.top}px;height:${element.dataset.height}px`;
    }
    refs.headers.firstElementChild.style.height = `${height}px`;
    refs.headers.scrollTop = refs.scroller.scrollTop;
  }

  function clipLabel(clip, track, block) {
    const speed = clip.speed !== 1 && clip.type === "media" && clip.kind !== "image" ? `<em>${clip.speed.toFixed(2).replace(/\.?0+$/, "")}x</em>` : "";
    const muted = clip.type === "media" && clip.kind !== "image" && (clip.muted || clip.volume === 0) ? "<em>静音</em>" : "";
    if (clip.role === "outro") {
      const duration = C.clipEnd(block.at(-1)) - clip.start;
      if (clip.pendingOutro) {
        return `<b>尾</b><span>${C.escape(clip.outroStatus || "片尾制作中…")}</span><em class="outro-pending">制作中</em><small>${C.formatShort(duration)}</small>`;
      }
      return `<b>尾</b><span>片尾谢幕 · ${C.escape(clip.name)}</span>${speed}${muted}<small>${C.formatShort(duration)}</small>`;
    }
    if (track.type === "main") {
      const unit = S.load?.units.find((entry) => entry.unitId === clip.unitId);
      const warn = unit && !unit.textMatches ? '<em class="warn" title="这个单元的文稿在对齐后被修改过">文稿已改</em>' : "";
      const order = unit ? String(unit.order).padStart(2, "0") : "··";
      const grouped = block.length > 1;
      const duration = C.clipEnd(block.at(-1)) - clip.start;
      return `<b>${order}</b><span>${grouped ? "组合 · " : ""}${C.escape(unit?.title || clip.name)}</span>${grouped ? "" : speed + muted}${warn}<small>${C.formatShort(duration)}</small>`;
    }
    if (clip.role === "unit-animation") {
      const unit = S.load?.units.find((entry) => entry.unitId === clip.unitId);
      return `<b>${unit ? String(unit.order).padStart(2, "0") : "动"}</b><span>单元动画 · ${C.escape(clip.name)}</span>${speed}${muted}`;
    }
    if (clip.type === "text") return `<b>T</b><span>${C.escape(clip.text?.content || clip.name)}</span>${clip.text?.fontName && clip.text.fontId !== C.DEFAULT_FONT.id ? `<small>${C.escape(clip.text.fontName)}</small>` : ""}`;
    const icon = clip.kind === "image" ? "图" : clip.kind === "audio" ? "♪" : "▶";
    return `<b>${icon}</b><span>${C.escape(clip.name)}</span>${speed}${muted}`;
  }

  function renderClips() {
    const seen = new Set();
    const k = pxPerMs();
    for (const row of rows) {
      if (!row.track) continue;
      const track = row.track;
      for (const block of C.clipBlocks(track)) {
        const clip = block[0];
        seen.add(clip.id);
        let el = clipEls.get(clip.id);
        if (!el) {
          el = document.createElement("div");
          el.dataset.clipId = clip.id;
          el.innerHTML = '<i class="st-h l"></i><div class="st-clip-label"></div><i class="st-h r"></i>';
          clipEls.set(clip.id, el);
          refs.content.append(el);
        }
        const kind = clip.type === "media" ? (clip.kind || "video") : clip.type;
        const outroClass = clip.role === "outro" ? (clip.pendingOutro ? " st-clip-outro st-clip-outro-pending" : " st-clip-outro") : "";
        const className = `st-clip st-clip-${track.type} st-kind-${kind}${outroClass}${S.selection.has(clip.id) ? " selected" : ""}${track.locked ? " locked" : ""}${track.hidden ? " hidden-track" : ""}`;
        if (el.className !== className) el.className = className;
        const left = contentX(clip.start);
        const width = Math.max(3, (C.clipEnd(block.at(-1)) - clip.start) * k);
        const style = `left:${left.toFixed(1)}px;top:${row.top + 3}px;width:${width.toFixed(1)}px;height:${row.height - 6}px`;
        if (el.__style !== style) { el.style.cssText = style; el.__style = style; }
        const label = clipLabel(clip, track, block);
        if (el.__label !== label) { el.children[1].innerHTML = label; el.__label = label; }
      }
    }
    for (const [key, el] of clipEls) {
      if (!seen.has(key)) { el.remove(); clipEls.delete(key); }
    }
    Studio.sceneEditor?.markers(refs.content, rows.find(row => row.track?.type === "animation"), contentX);
    renderUnitBoundaries();
    // 渲染口播剪辑建议标记
    renderTrimSuggestionMarkers();
  }

  function renderUnitBoundaries() {
    const seen = new Set();
    if (!S.roughJobId) {
      let previousUnit = '';
      for (const clip of C.mainTrack(S.doc).clips) {
        if (clip.role !== 'narration' || !clip.unitId) continue;
        if (previousUnit && previousUnit !== clip.unitId) {
          seen.add(clip.id);
          let marker = unitBoundaryEls.get(clip.id);
          if (!marker) {
            marker = document.createElement('div');
            marker.className = 'st-line st-unit-boundary';
            marker.setAttribute('aria-hidden', 'true');
            refs.content.append(marker);
            unitBoundaryEls.set(clip.id, marker);
          }
          marker.style.left = `${contentX(clip.start)}px`;
        }
        previousUnit = clip.unitId;
      }
    }
    for (const [id, marker] of unitBoundaryEls) {
      if (!seen.has(id)) { marker.remove(); unitBoundaryEls.delete(id); }
    }
  }

  const trimMarkerEls = new Map();

  function renderTrimSuggestionMarkers() {
    Studio.narration?.refreshTrimControls?.();
    if (!S.doc?.narrationTrimSuggestions || S.doc.narrationTrimSuggestions.phase !== "editing") {
      // 清理所有标记
      for (const el of trimMarkerEls.values()) el.remove();
      trimMarkerEls.clear();
      return;
    }
    const mainRow = rows.find((row) => row.type === "main");
    if (!mainRow) return;
    const k = pxPerMs();
    const seen = new Set();
    for (const [index, cut] of S.doc.narrationTrimSuggestions.cuts.entries()) {
      const key = `trim-${index}`;
      seen.add(key);
      let el = trimMarkerEls.get(key);
      if (!el) {
        el = document.createElement("div");
        el.dataset.cutIndex = index;
        el.innerHTML = '<i class="st-trim-handle left" data-edge="startMs"></i><div class="st-trim-label"></div><i class="st-trim-handle right" data-edge="endMs"></i>';
        trimMarkerEls.set(key, el);
        refs.content.append(el);
      }
      const left = contentX(cut.startMs);
      const width = Math.max(10, (cut.endMs - cut.startMs) * k);
      const style = `left:${left.toFixed(1)}px;top:${mainRow.top + 3}px;width:${width.toFixed(1)}px;height:${mainRow.height - 6}px`;
      const className = `st-trim-marker${S.selectedTrimCut === index ? " selected" : ""}`;
      if (el.__style !== style) { el.style.cssText = style; el.__style = style; }
      if (el.className !== className) el.className = className;
      const durationMs = cut.endMs - cut.startMs;
      const label = `${(durationMs / 1000).toFixed(2)}s`;
      if (el.__label !== label) { el.children[1].textContent = label; el.__label = label; }
    }
    for (const [key, el] of trimMarkerEls) {
      if (!seen.has(key)) { el.remove(); trimMarkerEls.delete(key); }
    }
  }

  V.refreshClipClasses = () => {
    for (const [key, el] of clipEls) {
      if (!el.dataset.clipId) continue;
      el.classList.toggle("selected", S.selection.has(key));
    }
  };

  // ---------- 画布：胶片、波形、逐字、刻度 ----------

  V.scheduleDraw = () => {
    if (drawQueued || !refs) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; drawCanvas(); drawRuler(); });
  };

  function fitCanvas(canvas, width, height) {
    const ratio = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(width * ratio));
    const h = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    const context = canvas.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    return context;
  }

  function drawCanvas() {
    if (!refs || !S.doc || !S.active) return;
    const width = refs.viewport.clientWidth;
    const height = refs.viewport.clientHeight;
    const g = fitCanvas(refs.canvas, width, height);
    g.clearRect(0, 0, width, height);
    const scrollX = refs.scroller.scrollLeft;
    const scrollY = refs.scroller.scrollTop;
    const k = pxPerMs();
    const t0 = timeAtContentX(scrollX);
    const t1 = timeAtContentX(scrollX + width);
    for (const row of rows) {
      const y = row.top - scrollY;
      if (y > height || y + row.height < 0) continue;
      g.fillStyle = row.type === "main" ? "#1b1d1f" : "#171819";
      g.fillRect(0, y + 1, width, row.height - 2);
      if (S.dropRow === row.key) {
        g.fillStyle = "rgba(255,91,32,0.14)";
        g.fillRect(0, y + 1, width, row.height - 2);
      }
      if (!row.track.clips.length && row.type === "audio") {
        g.fillStyle = "#5d6166";
        g.font = '11px "Microsoft YaHei", sans-serif';
        g.textAlign = "left";
        g.textBaseline = "middle";
        g.fillText("把音乐、音效拖到这里", 14, y + row.height / 2);
      }
      for (const clip of row.track.clips) {
        const start = clip.start;
        const end = C.clipEnd(clip);
        if (end < t0 || start > t1) continue;
        const x = contentX(start) - scrollX;
        const w = Math.max(1, (end - start) * k);
        const top = y + 3;
        const h = row.height - 6;
        g.save();
        g.beginPath();
        g.rect(Math.max(0, x), top, Math.min(width, x + w) - Math.max(0, x), h);
        g.clip();
        drawClipContent(g, clip, row, x, top, w, h, width);
        g.restore();
      }
    }
    // 单元分界线：让叠加元素对准口播单元。
    const spans = C.unitSpans(S.doc);
    g.strokeStyle = "rgba(255,148,25,0.32)";
    g.setLineDash([3, 4]);
    g.beginPath();
    for (const span of S.roughJobId ? spans.values() : []) {
      for (const boundary of [span.start, span.end]) {
        const x = Math.round(contentX(boundary) - scrollX) + 0.5;
        if (x < 0 || x > width) continue;
        g.moveTo(x, 0);
        g.lineTo(x, height);
      }
    }
    g.stroke();
    g.setLineDash([]);
    // 口播剪辑建议：在口播主轨绘制删除区间覆盖层
    drawTrimSuggestions(g, scrollX, scrollY, width, height);
    g.font = 'bold 11px "Microsoft YaHei", sans-serif';
    g.textBaseline = 'top';
    for (const [unitId, span] of S.roughJobId ? spans : []) {
      const unit = S.load?.units.find(entry => entry.unitId === unitId);
      const title = unit?.provisional ? '口播整体 · 待分单元' : `单元 ${String(unit?.order || 1).padStart(2, '0')}`;
      for (const [time, label, isEnd] of [[span.start, `${title} 开始`, false], [span.end, `${title} 结束`, true]]) {
        const x = contentX(time) - scrollX;
        if (x < 0 || x > width) continue;
        const labelWidth = g.measureText(label).width + 12;
        const left = Math.max(0, Math.min(width - labelWidth, isEnd ? x - labelWidth - 3 : x + 3));
        g.fillStyle = '#513a16';
        g.fillRect(left, 2, labelWidth, 20);
        g.fillStyle = '#ffd38a';
        g.fillText(label, left + 6, 5);
      }
    }
  }

  function drawTrimSuggestions(g, scrollX, scrollY, width, height) {
    if (!S.doc?.narrationTrimSuggestions || S.doc.narrationTrimSuggestions.phase !== "editing") return;
    const mainRow = rows.find((row) => row.type === "main");
    if (!mainRow) return;
    const y = mainRow.top - scrollY;
    if (y > height || y + mainRow.height < 0) return;
    const h = mainRow.height - 6;
    const top = y + 3;
    const k = pxPerMs();
    // 绘制删除区间（黄色半透明覆盖层）
    for (const cut of S.doc.narrationTrimSuggestions.cuts) {
      const x = contentX(cut.startMs) - scrollX;
      const w = (cut.endMs - cut.startMs) * k;
      if (x + w < 0 || x > width) continue;
      // 填充半透明黄色
      g.fillStyle = "rgba(255, 200, 0, 0.35)";
      g.fillRect(Math.max(0, x), top, Math.min(width, x + w) - Math.max(0, x), h);
      // 绘制边框
      g.strokeStyle = "rgba(255, 200, 0, 0.9)";
      g.lineWidth = 2;
      g.strokeRect(Math.max(0, x), top, Math.min(width, x + w) - Math.max(0, x), h);
    }
  }

  function drawClipContent(g, clip, row, x, top, w, h, viewWidth) {
    const source = clip.sourceId ? S.doc.sources[clip.sourceId] : null;
    const info = source ? S.media.get(source.id) : null;
    const visual = source && (source.kind === "video" || source.kind === "image") && row.type !== "audio";
    const audible = source && source.kind !== "image" && source.hasAudio !== false;
    const filmHeight = row.type === "main" ? Math.round(h * 0.6) : visual ? h : 0;
    if (visual && filmHeight > 8) {
      const tileH = filmHeight;
      const tileW = Math.max(8, Math.round(tileH * 16 / 9));
      const firstTile = Math.max(0, Math.floor((0 - x) / tileW));
      const lastTile = Math.ceil((Math.min(viewWidth, x + w) - x) / tileW);
      const k = pxPerMs();
      if (source.kind === "image") {
        const element = image(C.fileUrl(source.path));
        if (element) for (let tile = firstTile; tile < lastTile; tile += 1) drawCover(g, element, 0, 0, element.naturalWidth, element.naturalHeight, x + tile * tileW, top, tileW, tileH);
      } else if (info?.thumbs?.sheets?.length) {
        const thumbs = info.thumbs;
        const perSheet = thumbs.columns * thumbs.rows;
        for (let tile = firstTile; tile < lastTile; tile += 1) {
          const sourceMs = clip.in + (tile * tileW / k) * clip.speed;
          const index = Math.min(thumbs.count - 1, Math.max(0, Math.floor(sourceMs / thumbs.intervalMs)));
          const sheet = image(C.fileUrl(thumbs.sheets[Math.floor(index / perSheet)]));
          if (!sheet) continue;
          const cell = index % perSheet;
          g.drawImage(sheet, (cell % thumbs.columns) * thumbs.width, Math.floor(cell / thumbs.columns) * thumbs.height, thumbs.width, thumbs.height, x + tile * tileW, top, tileW, tileH);
        }
      }
      if (row.type !== "main") {
        g.fillStyle = "rgba(0,0,0,0.25)";
        g.fillRect(x, top, w, h);
      }
    }
    if (audible && info?.wave?.peaks?.length && (row.type === "main" || row.type === "audio")) {
      const waveTop = row.type === "main" ? top + filmHeight : top;
      const waveH = row.type === "main" ? h - filmHeight : h;
      const peaks = info.wave.peaks;
      const bucket = info.wave.bucketMs;
      const k = pxPerMs();
      const msPerPx = clip.speed / k;
      const from = Math.max(0, Math.floor(-x));
      const to = Math.min(Math.ceil(w), Math.ceil(viewWidth - x));
      g.fillStyle = row.type === "main" ? "rgba(97, 226, 200, 0.85)" : "rgba(125, 214, 140, 0.85)";
      const middle = waveTop + waveH / 2;
      const factor = clip.muted ? 0.15 : Math.min(1.6, clip.volume || 0);
      for (let px = from; px < to; px += 1) {
        const startMs = clip.in + px * msPerPx;
        const a = Math.floor(startMs / bucket);
        const b = Math.max(a + 1, Math.floor((startMs + msPerPx) / bucket));
        let peak = 0;
        for (let index = a; index < b && index < peaks.length; index += 1) if (peaks[index] > peak) peak = peaks[index];
        const amplitude = Math.max(0.5, (peak / 255) * (waveH / 2 - 1) * factor);
        g.fillRect(x + px, middle - amplitude, 1, amplitude * 2);
      }
    }
  }

  function drawCover(g, element, sx, sy, sw, sh, dx, dy, dw, dh) {
    const scale = Math.max(dw / sw, dh / sh);
    const cw = dw / scale;
    const ch = dh / scale;
    g.drawImage(element, sx + (sw - cw) / 2, sy + (sh - ch) / 2, cw, ch, dx, dy, dw, dh);
  }

  function rulerStep() {
    const k = pxPerMs();
    const f = frameMs();
    const candidates = [f, 2 * f, 5 * f, 10 * f, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000, 1200000];
    return candidates.find((step) => step * k >= 84) || candidates.at(-1);
  }

  function rulerLabel(ms, step) {
    const totalSeconds = Math.floor(ms / 1000 + 1e-6);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const base = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    if (step >= 1000) return base;
    const frame = Math.round((ms % 1000) / frameMs());
    return frame ? `${frame}f` : base;
  }

  function drawRuler() {
    if (!refs || !S.doc) return;
    const width = refs.ruler.parentElement.clientWidth - HEADER_W;
    const height = 26;
    const g = fitCanvas(refs.ruler, width, height);
    g.clearRect(0, 0, width, height);
    g.fillStyle = "#121314";
    g.fillRect(0, 0, width, height);
    const scrollX = refs.scroller.scrollLeft;
    const k = pxPerMs();
    const step = rulerStep();
    const minor = step / (step < 1000 ? (step / frameMs() >= 5 ? 5 : step / frameMs()) : 5);
    const startTime = Math.max(0, Math.floor(timeAtContentX(scrollX) / minor) * minor);
    const endTime = timeAtContentX(scrollX + width);
    g.strokeStyle = "#4a4d50";
    g.fillStyle = "#8d9196";
    g.font = '10px Consolas, "Microsoft YaHei", monospace';
    g.textBaseline = "top";
    g.beginPath();
    for (let time = startTime; time <= endTime + minor; time += minor) {
      const x = Math.round(contentX(time) - scrollX) + 0.5;
      const isMajor = Math.abs((time / step) - Math.round(time / step)) < 1e-6;
      g.moveTo(x, isMajor ? 9 : 18);
      g.lineTo(x, height);
      if (isMajor) g.fillText(rulerLabel(time, step), x + 4, 4);
    }
    g.stroke();
    if (S.hoverTime !== null && S.doc.settings.previewAxis) {
      const x = contentX(S.hoverTime) - scrollX;
      g.fillStyle = "rgba(255,255,255,0.7)";
      g.fillRect(x - 0.5, 0, 1, height);
    }
    void k;
  }

  V.updatePlayhead = () => {
    if (!refs || !S.doc) return;
    const x = contentX(S.time) - refs.scroller.scrollLeft;
    const visible = x >= -2 && x <= refs.viewport.clientWidth + 2;
    refs.playhead.style.transform = `translateX(${(HEADER_W + x).toFixed(1)}px)`;
    refs.playhead.hidden = !visible;
  };

  function followPlayhead() {
    const width = refs.viewport.clientWidth;
    const x = contentX(S.time) - refs.scroller.scrollLeft;
    if (x > width - 40) refs.scroller.scrollLeft += width * 0.75;
    else if (x < 0) refs.scroller.scrollLeft = Math.max(0, contentX(S.time) - 60);
  }

  // ---------- 缩放（光标锚点，改写自 FreeCut zoom-anchor） ----------

  V.setZoom = (next, anchorScreenX = null) => {
    if (!S.doc) return;
    const current = pxPerMs();
    const value = C.clamp(next, MIN_PX_PER_MS, MAX_PX_PER_MS);
    const anchorX = anchorScreenX ?? Math.max(0, Math.min(refs.viewport.clientWidth, contentX(S.time) - refs.scroller.scrollLeft));
    const anchorTime = timeAtContentX(refs.scroller.scrollLeft + anchorX);
    S.doc.settings.pxPerMs = value;
    V.renderTimeline();
    refs.scroller.scrollLeft = Math.max(0, PAD + anchorTime * value - anchorX);
    Studio.app?.onZoomChanged?.(value);
    void current;
  };
  V.zoomBy = (factor, anchorScreenX) => V.setZoom(pxPerMs() * factor, anchorScreenX);
  V.zoomToFit = () => {
    const width = Math.max(200, refs.viewport.clientWidth - PAD - 50);
    V.setZoom(width / duration(), 0);
    refs.scroller.scrollLeft = 0;
  };
  V.zoomRange = () => ({ min: MIN_PX_PER_MS, max: MAX_PX_PER_MS });

  // ---------- 时间线交互 ----------

  function pointerContent(event) {
    const rect = refs.scroller.getBoundingClientRect();
    return { x: event.clientX - rect.left + refs.scroller.scrollLeft, y: event.clientY - rect.top + refs.scroller.scrollTop, screenX: event.clientX - rect.left };
  }

  function snapThresholdMs(px = SNAP_PX) {
    return px / pxPerMs();
  }

  function charSnap(time, threshold) {
    const list = mapped();
    if (!list.length || pxPerMs() < 0.03) return null;
    const index = C.lowerBound(list, time, "t0");
    let best = null;
    for (const row of [list[index - 1], list[index]]) {
      if (!row) continue;
      const distance = Math.abs(row.t0 - time);
      if (distance <= threshold && (!best || distance < best.distance)) best = { value: row.t0, distance, char: row.char };
    }
    return best;
  }

  function snapTime(time, edges, extraTimes = []) {
    if (!S.doc.settings.snapping) return { time, snapped: null };
    const threshold = snapThresholdMs();
    let best = C.nearestSnap(edges, time, threshold);
    const char = charSnap(time, threshold * 0.7);
    if (char && (!best || char.distance < best.distance)) best = char;
    for (const value of extraTimes) {
      const distance = Math.abs(value - time);
      if (distance <= threshold && (!best || distance < best.distance)) best = { value, distance };
    }
    return best ? { time: best.value, snapped: best.value } : { time, snapped: null };
  }

  function showSnapLine(time) {
    if (time === null || time === undefined) { refs.snapLine.hidden = true; return; }
    refs.snapLine.hidden = false;
    refs.snapLine.style.transform = `translateX(${(contentX(time) - refs.scroller.scrollLeft).toFixed(1)}px)`;
  }

  function bindTimeline() {
    refs.scroller.addEventListener("scroll", () => {
      refs.headers.scrollTop = refs.scroller.scrollTop;
      V.updatePlayhead();
      V.scheduleDraw();
    }, { passive: true });

    refs.scroller.addEventListener("wheel", (event) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = refs.scroller.getBoundingClientRect();
        V.zoomBy(event.deltaY < 0 ? 1.18 : 1 / 1.18, event.clientX - rect.left);
        return;
      }
      const verticalOverflow = refs.scroller.scrollHeight > refs.scroller.clientHeight + 4;
      if (event.shiftKey || !verticalOverflow) {
        event.preventDefault();
        refs.scroller.scrollLeft += event.deltaY || event.deltaX;
      }
    }, { passive: false });

    refs.ruler.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || S.narrationBusy) return;
      event.preventDefault();
      if (document.activeElement?.closest?.('input, textarea, select')) document.activeElement.blur();
      refs.ruler.setPointerCapture(event.pointerId);
      const seekAt = (clientX) => {
        const rect = refs.ruler.getBoundingClientRect();
        V.seek(timeAtContentX(clientX - rect.left + refs.scroller.scrollLeft));
      };
      seekAt(event.clientX);
      const move = (moveEvent) => seekAt(moveEvent.clientX);
      const up = () => { refs.ruler.removeEventListener("pointermove", move); refs.ruler.removeEventListener("pointerup", up); refs.ruler.removeEventListener("pointercancel", up); };
      refs.ruler.addEventListener("pointermove", move);
      refs.ruler.addEventListener("pointerup", up);
      refs.ruler.addEventListener("pointercancel", up);
    });

    refs.headers.addEventListener("click", (event) => {
      const button = event.target.closest("[data-track-action]");
      const header = event.target.closest("[data-track-header]");
      if (!button || !header) return;
      const track = S.doc.tracks.find((entry) => entry.id === header.dataset.trackHeader);
      if (!track) return;
      const action = button.dataset.trackAction;
      Studio.app.commit(action === "lock" ? "锁定轨道" : action === "hide" ? "隐藏轨道" : "轨道静音", () => {
        if (action === "lock") track.locked = !track.locked;
        if (action === "hide") track.hidden = !track.hidden;
        if (action === "mute") track.muted = !track.muted;
      });
    });

    refs.scroller.addEventListener("pointerdown", onTimelinePointerDown);
    refs.scroller.addEventListener("pointermove", onTimelineHover);
    refs.scroller.addEventListener("pointerleave", () => {
      refs.razor.hidden = true;
      if (S.hoverTime !== null) { S.hoverTime = null; V.renderFrame(); V.scheduleDraw(); refs.hoverLine.hidden = true; }
    });
    refs.scroller.addEventListener("dblclick", (event) => {
      const el = event.target.closest("[data-clip-id]");
      if (el) Studio.app.onClipDoubleClick?.(el.dataset.clipId);
    });
    refs.scroller.addEventListener("contextmenu", (event) => {
      const el = event.target.closest("[data-clip-id]");
      event.preventDefault();
      if (el) {
        if (document.activeElement?.closest?.("input, textarea, select")) document.activeElement.blur();
        const id = el.dataset.clipId;
        Studio.app.select(S.selection.has(id) ? [...S.selection] : [id], id);
      }
      Studio.app.openContextMenu?.(event.clientX, event.clientY, el ? el.dataset.clipId : "");
    });

    const DROP_TYPES = ["text/x-studio-media", "text/x-studio-font", "Files"];
    const setDropRow = (key) => {
      if (S.dropRow === key) return;
      S.dropRow = key;
      V.scheduleDraw();
    };
    const dropTarget = (row, kind) => {
      if (kind === "font") return row?.type === "text" ? row : null;
      const track = row?.track;
      const expectedType = kind === "audio" ? "audio" : "video";
      if (track?.type === expectedType && !track.locked && C.trackAccepts(track, { kind })) return row;
      const lane = C.laneFor(S.doc, kind);
      return lane ? rowForTrack(lane.id) : rows.find((entry) => entry.type === "main");
    };
    const dragKind = (event) => {
      const types = [...event.dataTransfer.types];
      if (types.includes("text/x-studio-font")) return "font";
      const hinted = types.find((type) => type.startsWith("text/x-studio-kind-"));
      if (hinted) return hinted.slice("text/x-studio-kind-".length);
      const mime = [...event.dataTransfer.items].find((item) => item.kind === "file")?.type;
      return mime?.split("/")[0] || "video";
    };
    refs.scroller.addEventListener("dragover", (event) => {
      if (!S.doc || ![...event.dataTransfer.types].some((type) => DROP_TYPES.includes(type))) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      const point = pointerContent(event);
      const { time } = snapTime(timeAtContentX(point.x), C.snapEdges(S.doc, new Set(), S.time));
      showSnapLine(time);
      const target = dropTarget(rowAtY(point.y), dragKind(event));
      setDropRow(target?.key || null);
    });
    refs.scroller.addEventListener("dragleave", (event) => {
      if (refs.scroller.contains(event.relatedTarget)) return;
      showSnapLine(null);
      setDropRow(null);
    });
    refs.scroller.addEventListener("drop", async (event) => {
      if (!S.doc || ![...event.dataTransfer.types].some((type) => DROP_TYPES.includes(type))) return;
      event.preventDefault();
      showSnapLine(null);
      setDropRow(null);
      const point = pointerContent(event);
      const { time } = snapTime(timeAtContentX(point.x), C.snapEdges(S.doc, new Set(), S.time));
      const track = rowAtY(point.y)?.track || null;
      const newTrack = point.y < (rows[0]?.top ?? 0);
      const font = event.dataTransfer.getData("text/x-studio-font");
      if (font) {
        try { Studio.app.addText?.({ font: JSON.parse(font), time }); } catch {}
        return;
      }
      const payload = event.dataTransfer.getData("text/x-studio-media");
      if (payload) {
        const doc = S.doc;
        try {
          const media = JSON.parse(payload);
          const probe = await Studio.app.call("probe", { path: media.path });
          if (S.doc === doc && S.active) Studio.app.addMediaAt({ ...media, ...probe, name: media.name || probe.name }, time, track, newTrack);
        } catch (error) {
          if (S.doc === doc && S.active) Studio.app.toast(`无法导入素材：${error.message}`);
        }
        return;
      }
      const files = [...(event.dataTransfer.files || [])];
      if (files.length) Studio.app.addFilesAt(files, time, track, newTrack);
    });
  }

  function onTimelineHover(event) {
    if (S.gesture) return;
    const point = pointerContent(event);
    const time = timeAtContentX(point.x);
    if (S.tool === "split") {
      const el = event.target.closest("[data-clip-id]");
      if (el) {
        const result = razorTime(time);
        refs.razor.hidden = false;
        refs.razor.style.transform = `translateX(${(contentX(result) - refs.scroller.scrollLeft).toFixed(1)}px)`;
      } else refs.razor.hidden = true;
    }
    if (S.doc.settings.previewAxis && !S.playing) {
      S.hoverTime = time;
      refs.hoverLine.hidden = false;
      refs.hoverLine.style.transform = `translateX(${(contentX(time) - refs.scroller.scrollLeft).toFixed(1)}px)`;
      V.requestFrame();
      V.scheduleDraw();
    }
  }

  // 剃刀位置：贴近播放头或片段首尾时吸附（FreeCut razor-snap 的阈值规则）。
  function razorTime(time) {
    const threshold = RAZOR_SNAP_PX / pxPerMs();
    if (Math.abs(time - S.time) <= threshold) return S.time;
    if (!S.doc.settings.snapping) return time;
    const best = C.nearestSnap(C.snapEdges(S.doc), time, threshold);
    return best ? best.value : time;
  }

  function onTimelinePointerDown(event) {
    if (event.button !== 0 || !S.doc) return;
    if (S.narrationBusy) return;
    V.pause();
    if (document.activeElement?.closest?.('input, textarea, select')) document.activeElement.blur();
    const point = pointerContent(event);
    const time = timeAtContentX(point.x);
    // 检查是否点击剪辑建议标记
    const trimHandle = event.target.closest(".st-trim-handle");
    const trimMarker = event.target.closest(".st-trim-marker");
    if (trimMarker && S.doc?.narrationTrimSuggestions?.phase === "editing") {
      if (S.narrationBusy) return;
      const cutIndex = Number(trimMarker.dataset.cutIndex);
      V.seek(time);
      if (S.tool === "split") {
        Studio.app.run("split");
        return;
      }
      S.selectedTrimCut = cutIndex;
      S.selection.clear();
      Studio.app.openNarrationReview();
      Studio.app.renderInspector?.();
      renderTrimSuggestionMarkers();
      if (trimHandle) {
        const edge = trimHandle.dataset.edge;
        beginTrimSuggestionDrag(event, cutIndex, edge);
      } else {
        beginTrimSuggestionMove(event, cutIndex, time);
      }
      return;
    }
    const clipEl = event.target.closest("[data-clip-id]");
    if (!clipEl) {
      beginMarquee(event, point, time);
      return;
    }
    const clipId = clipEl.dataset.clipId;
    S.selectedTrimCut = -1;
    const found = C.findClip(S.doc, clipId);
    if (!found) return;
    const block = C.clipBlocks(found.track).find((entry) => entry[0] === found.clip);
    if (S.tool === "split") {
      if (found.track.locked) return Studio.app.toast("轨道已锁定");
      const cut = razorTime(time);
      const target = block.find((clip) => cut > clip.start && cut < C.clipEnd(clip));
      if (!target) return;
      Studio.app.commit("分割", () => {
        const right = C.splitClip(S.doc, target.id, cut);
        if (right) {
          S.selection = new Set([right.id]);
          S.primaryId = right.id;
        }
      });
      return;
    }
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    if (!additive && !event.target.closest(".st-h")) V.seek(time);
    if (additive) {
      const next = new Set(S.selection);
      if (next.has(clipId)) for (const clip of block) next.delete(clip.id);
      else next.add(clipId);
      Studio.app.select([...next], clipId);
    } else if (!S.selection.has(clipId)) {
      Studio.app.select([clipId], clipId);
    } else {
      S.primaryId = clipId;
      Studio.app.onSelectionChanged();
    }
    if (found.clip.unitId) {
      const isUnitClip = found.track.type === "main" || found.track.type === "animation";
      Studio.app.selectUnit(found.clip.unitId, { focusSkills: isUnitClip, silent: !isUnitClip });
    }
    if (found.track.locked) return;
    const handle = event.target.closest(".st-h");
    refs.scroller.setPointerCapture(event.pointerId);
    if (handle) {
      const side = handle.classList.contains("l") ? "left" : "right";
      beginTrim(event, { track: found.track, clip: side === "left" ? block[0] : block.at(-1) }, side);
    }
    else if (found.track.type === "main") beginReorder(event, found);
    else beginMove(event, found);
  }

  function beginMarquee(event, start, time) {
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const initial = additive ? new Set(S.selection) : new Set();
    if (!additive && S.selection.size) Studio.app.select([]);
    try { refs.scroller.setPointerCapture(event.pointerId); } catch {}
    let box = refs.content.querySelector(".st-marquee");
    if (!box) {
      box = document.createElement("div");
      box.className = "st-marquee";
      box.hidden = true;
      refs.content.append(box);
    }
    const gesture = { started: false };
    let lastKey = "";
    attachGesture(event, gesture, (moveEvent) => {
      const point = pointerContent(moveEvent);
      if (!gesture.started && Math.abs(point.x - start.x) <= DRAG_THRESHOLD && Math.abs(point.y - start.y) <= DRAG_THRESHOLD) return;
      gesture.started = true;
      const viewport = refs.scroller.getBoundingClientRect();
      if (moveEvent.clientX > viewport.right - 24) refs.scroller.scrollLeft += 18;
      else if (moveEvent.clientX < viewport.left + 24) refs.scroller.scrollLeft -= 18;
      const x0 = Math.min(start.x, point.x);
      const x1 = Math.max(start.x, point.x);
      const y0 = Math.min(start.y, point.y);
      const y1 = Math.max(start.y, point.y);
      box.hidden = false;
      box.style.cssText = `left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${y1 - y0}px`;
      const t0 = timeAtContentX(x0);
      const t1 = timeAtContentX(x1);
      let hit = new Set(initial);
      for (const row of rows) {
        if (!row.track || row.top + row.height <= y0 || row.top >= y1) continue;
        for (const clip of row.track.clips) if (clip.start < t1 && C.clipEnd(clip) > t0) hit.add(clip.id);
      }
      hit = C.expandSelection(S.doc, hit);
      const key = [...hit].sort().join(",");
      if (key !== lastKey) {
        lastKey = key;
        S.selection = hit;
        S.primaryId = [...hit].at(-1) || "";
        V.refreshClipClasses();
      }
    }, () => {
      box.hidden = true;
      if (!gesture.started) {
        if (!additive) V.seek(time);
        return;
      }
      Studio.app.select([...S.selection], S.primaryId);
    });
  }

  function attachGesture(event, gesture, onMove, onEnd) {
    S.gesture = gesture;
    const move = (moveEvent) => onMove(moveEvent);
    const finish = (endEvent) => {
      refs.scroller.removeEventListener("pointermove", move);
      refs.scroller.removeEventListener("pointerup", finish);
      refs.scroller.removeEventListener("pointercancel", finish);
      S.gesture = null;
      showSnapLine(null);
      refs.insertMark.hidden = true;
      onEnd(endEvent);
    };
    refs.scroller.addEventListener("pointermove", move);
    refs.scroller.addEventListener("pointerup", finish);
    refs.scroller.addEventListener("pointercancel", finish);
  }

  function beginMove(event, found) {
    const start = pointerContent(event);
    const movable = [...S.selection].map((id) => C.findClip(S.doc, id)).filter((entry) => entry && entry.track.type !== "main" && !entry.track.locked);
    if (!movable.length) return;
    const snapshot = C.snapshot(S.doc);
    const originals = new Map(movable.map((entry) => [entry.clip.id, entry.clip.start]));
    const exclude = new Set(movable.map((entry) => entry.clip.id));
    const edges = C.snapEdges(S.doc, exclude, S.time);
    const primary = found.clip;
    const gesture = { started: false, targetTrack: found.track, newTrack: false };
    attachGesture(event, gesture, (moveEvent) => {
      const point = pointerContent(moveEvent);
      if (!gesture.started && Math.abs(point.x - start.x) <= DRAG_THRESHOLD && Math.abs(point.y - start.y) <= DRAG_THRESHOLD) return;
      gesture.started = true;
      let delta = (point.x - start.x) / pxPerMs();
      const primaryStart = originals.get(primary.id) + delta;
      const primaryEnd = primaryStart + C.clipDuration(primary);
      let snapped = null;
      if (S.doc.settings.snapping && !moveEvent.altKey) {
        const a = snapTime(primaryStart, edges);
        const b = snapTime(primaryEnd, edges);
        const da = a.snapped === null ? Infinity : Math.abs(a.time - primaryStart);
        const db = b.snapped === null ? Infinity : Math.abs(b.time - primaryEnd);
        if (da <= db && da !== Infinity) { delta += a.time - primaryStart; snapped = a.time; }
        else if (db !== Infinity) { delta += b.time - primaryEnd; snapped = b.time; }
      }
      const minOriginal = Math.min(...originals.values());
      delta = Math.max(delta, -minOriginal);
      for (const entry of movable) entry.clip.start = originals.get(entry.clip.id) + delta;
      showSnapLine(snapped);
      if (movable.length === 1) {
        const row = rowAtY(point.y);
        gesture.newTrack = point.y < (rows[0]?.top ?? 0) + 2;
        const target = row?.track;
        const compatible = target && (!C.isMaterialTrack(found.track) || C.isMaterialTrack(target));
        gesture.targetTrack = compatible && C.trackAccepts(target, primary) && !target.locked ? target : found.track;
        const targetRow = gesture.newTrack ? { top: (rows[0]?.top ?? 6) - 30, height: 30 } : rowForTrack(gesture.targetTrack.id);
        renderClips();
        const el = clipEls.get(primary.id);
        if (el && targetRow) el.style.top = `${targetRow.top + 3}px`;
      } else renderClips();
      V.scheduleDraw();
      V.requestFrame();
    }, () => {
      if (!gesture.started) return;
      if (movable.length === 1 && (gesture.newTrack || gesture.targetTrack !== found.track)) {
        found.track.clips = found.track.clips.filter((clip) => clip !== primary);
        if (gesture.newTrack) {
          C.createClipTrack(S.doc, primary, found.track.type, { independent: found.track.independent });
        } else C.placeOnTrack(S.doc, primary, gesture.targetTrack);
      }
      C.resolveOverlaps(S.doc);
      Studio.app.commitGesture(snapshot, "移动片段");
    });
  }

  function beginReorder(event, found) {
    const start = pointerContent(event);
    const main = C.mainTrack(S.doc);
    const blocks = C.clipBlocks(main);
    const moving = blocks.find((block) => block[0] === found.clip);
    const gesture = { started: false, index: -1 };
    attachGesture(event, gesture, (moveEvent) => {
      const point = pointerContent(moveEvent);
      if (!gesture.started && Math.abs(point.x - start.x) <= DRAG_THRESHOLD * 2) return;
      gesture.started = true;
      const time = timeAtContentX(point.x);
      let index = main.clips.length;
      for (const block of blocks) {
        if (time < (block[0].start + C.clipEnd(block.at(-1))) / 2) {
          index = main.clips.indexOf(block[0]);
          break;
        }
      }
      gesture.index = index;
      const boundary = index < main.clips.length ? main.clips[index].start : C.clipEnd(main.clips.at(-1));
      refs.insertMark.hidden = false;
      refs.insertMark.style.transform = `translateX(${(contentX(boundary) - refs.scroller.scrollLeft).toFixed(1)}px)`;
      const el = clipEls.get(found.clip.id);
      if (el) el.style.transform = `translate(${(point.x - start.x).toFixed(1)}px, -4px)`;
    }, () => {
      const el = clipEls.get(found.clip.id);
      if (el) el.style.transform = "";
      if (!gesture.started || gesture.index < 0) return;
      const from = main.clips.indexOf(found.clip);
      if (gesture.index === from || gesture.index === from + moving.length) { V.renderTimeline(); return; }
      Studio.app.commit("调整口播片段顺序", () => C.moveMainClip(S.doc, found.clip.id, gesture.index, S.doc.settings.linkage));
    });
  }

  function beginTrim(event, found, side) {
    const start = pointerContent(event);
    const { clip, track } = found;
    const snapshot = C.snapshot(S.doc);
    const trimSuggestions = C.clone(S.doc.narrationTrimSuggestions || null);
    const original = { start: clip.start, in: clip.in, out: clip.out };
    const isMain = track.type === "main";
    const anchors = isMain && S.doc.settings.linkage ? C.captureAnchors(S.doc) : [];
    const source = clip.sourceId ? S.doc.sources[clip.sourceId] : null;
    const bounded = clip.type === "media" && clip.kind !== "image";
    const sourceLimit = bounded && source?.durationMs ? source.durationMs : Infinity;
    const edges = C.snapEdges(S.doc, new Set([clip.id]), S.time);
    const gesture = { started: false };
    attachGesture(event, gesture, (moveEvent) => {
      const point = pointerContent(moveEvent);
      if (!gesture.started && Math.abs(point.x - start.x) <= 1) return;
      gesture.started = true;
      let delta = (point.x - start.x) / pxPerMs();
      let snapped = null;
      if (side === "left") {
        const target = original.start + delta;
        if (!isMain && !moveEvent.altKey) {
          const result = snapTime(target, edges);
          if (result.snapped !== null) { delta = result.time - original.start; snapped = result.time; }
        }
        const minDelta = bounded ? -original.in / clip.speed : -original.start;
        const maxDelta = (original.out - original.in) / clip.speed - C.MIN_CLIP_MS;
        delta = C.clamp(delta, isMain ? -original.in / clip.speed : Math.max(minDelta, -original.start), maxDelta);
        if (isMain) {
          clip.in = original.in + delta * clip.speed;
        } else if (bounded) {
          clip.start = original.start + delta;
          clip.in = original.in + delta * clip.speed;
        } else {
          clip.start = original.start + delta;
          clip.out = original.out - delta;
        }
      } else {
        const originalEnd = original.start + (original.out - original.in) / clip.speed;
        const target = originalEnd + delta;
        if (!moveEvent.altKey) {
          const result = snapTime(target, edges);
          if (result.snapped !== null) { delta = result.time - originalEnd; snapped = result.time; }
        }
        const minDelta = -((original.out - original.in) / clip.speed - C.MIN_CLIP_MS);
        const maxDelta = (sourceLimit - original.out) / clip.speed;
        delta = C.clamp(delta, minDelta, maxDelta);
        clip.out = original.out + delta * clip.speed;
      }
      if (isMain) {
        S.doc.narrationTrimSuggestions = C.clone(trimSuggestions);
        C.packMain(S.doc);
        if (anchors.length) C.applyAnchors(S.doc, anchors);
      }
      showSnapLine(snapped);
      S.revision += 1;
      renderClips();
      V.scheduleDraw();
      V.requestFrame();
    }, () => {
      if (!gesture.started) return;
      C.resolveOverlaps(S.doc);
      Studio.app.commitGesture(snapshot, side === "left" ? "裁剪片段开头" : "裁剪片段结尾");
    });
  }

  function beginTrimSuggestionDrag(event, cutIndex, edge) {
    const snapshot = C.snapshot(S.doc);
    const start = pointerContent(event);
    const cut = S.doc.narrationTrimSuggestions.cuts[cutIndex];
    const original = { startMs: cut.startMs, endMs: cut.endMs };
    const bounds = C.trimCutBounds(S.doc, cutIndex);
    const gesture = { started: false };
    refs.scroller.setPointerCapture(event.pointerId);
    attachGesture(event, gesture, (moveEvent) => {
      const point = pointerContent(moveEvent);
      if (!gesture.started && Math.abs(point.x - start.x) <= 1) return;
      gesture.started = true;
      const delta = (point.x - start.x) / pxPerMs();
      if (edge === "startMs") {
        let newStart = Math.round(original.startMs + delta);
        newStart = C.clamp(newStart, Math.max(bounds.min, original.startMs - bounds.available), original.endMs - 1);
        cut.startMs = newStart;
      } else {
        let newEnd = Math.round(original.endMs + delta);
        newEnd = C.clamp(newEnd, original.startMs + 1, Math.min(bounds.max, original.endMs + bounds.available));
        cut.endMs = newEnd;
      }
      S.revision += 1;
      renderClips();
      V.scheduleDraw();
    }, () => {
      if (!gesture.started) return;
      C.bindTrimSuggestions(S.doc);
      Studio.app.commitGesture(snapshot, "调整黄条区域");
    });
  }

  function beginTrimSuggestionMove(event, cutIndex, startTime) {
    const snapshot = C.snapshot(S.doc);
    const start = pointerContent(event);
    const cut = S.doc.narrationTrimSuggestions.cuts[cutIndex];
    const original = { startMs: cut.startMs, endMs: cut.endMs };
    const duration = original.endMs - original.startMs;
    const bounds = C.trimCutBounds(S.doc, cutIndex);
    const gesture = { started: false };
    refs.scroller.setPointerCapture(event.pointerId);
    attachGesture(event, gesture, (moveEvent) => {
      const point = pointerContent(moveEvent);
      if (!gesture.started && Math.abs(point.x - start.x) <= 1) return;
      gesture.started = true;
      const delta = (point.x - start.x) / pxPerMs();
      let newStart = Math.round(original.startMs + delta);
      newStart = C.clamp(newStart, bounds.min, bounds.max - duration);
      cut.startMs = newStart;
      cut.endMs = newStart + duration;
      S.revision += 1;
      renderClips();
      V.scheduleDraw();
    }, () => {
      if (!gesture.started) return;
      C.bindTrimSuggestions(S.doc);
      Studio.app.commitGesture(snapshot, "移动黄条区域");
    });
  }

  // ---------- 播放器 ----------

  const pool = [];
  const stillLayers = new Map();
  let stageScale = 1;
  let stageOffset = { x: 0, y: 0 };

  V.layoutStage = () => {
    if (!refs || !S.doc) return;
    const box = refs.playerViewport;
    const cw = S.doc.canvas.width;
    const ch = S.doc.canvas.height;
    const scale = Math.min((box.clientWidth - 24) / cw, (box.clientHeight - 24) / ch);
    stageScale = Math.max(0.05, scale);
    stageOffset = { x: (box.clientWidth - cw * stageScale) / 2, y: (box.clientHeight - ch * stageScale) / 2 };
    const changed = refs.stage.style.width !== `${cw}px` || refs.stage.style.height !== `${ch}px`;
    refs.stage.style.width = `${cw}px`;
    refs.stage.style.height = `${ch}px`;
    refs.stage.style.transform = `translate(${stageOffset.x.toFixed(1)}px, ${stageOffset.y.toFixed(1)}px) scale(${stageScale.toFixed(5)})`;
    if (changed) Studio.sceneEditor?.resize?.();
    V.updateSelectionBox();
  };

  function activeLayers(time) {
    const visuals = [];
    const audibles = [];
    const tracks = S.doc.tracks;
    for (let index = tracks.length - 1; index >= 0; index -= 1) {
      const track = tracks[index];
      if (track.hidden) continue;
      for (const clip of track.clips) {
        if (time < clip.start || time >= C.clipEnd(clip)) continue;
        const source = clip.sourceId ? S.doc.sources[clip.sourceId] : null;
        const kind = clip.type === "text" ? "text" : source?.kind || clip.kind;
        const playable = kind === "video" || kind === "audio";
        if (playable) audibles.push({ clip, track, source, kind });
        if (track.type !== "audio" && (kind === "video" || kind === "image" || kind === "text")) {
          visuals.push({ clip, track, source, kind, extraFilter: "" });
        }
      }
    }
    return { visuals, audibles };
  }

  function mediaUrl(source) {
    if (!source) return "";
    const info = S.media.get(source.id);
    if (info?.error) return "";
    if (source.kind !== "video") return C.fileUrl(source.path);
    const wantProxy = Studio.app.needsProxy(info);
    if (wantProxy) {
      if (Studio.app.canUseOriginal(source, info)) return C.fileUrl(source.path);
      // Don't replace a running decoder mid-sentence when the proxy arrives.
      if (S.playing && !info?.decodeFailed && pool.some(entry => entry.sourceId === source.id &&
          !entry.el.paused && entry.url === C.fileUrl(source.path))) return C.fileUrl(source.path);
      if (info?.proxy?.status === "ready") return C.fileUrl(info.proxy.path);
      if (!info?.proxy) Studio.app?.requestProxy?.(source.id);
      return "";
    }
    return C.fileUrl(source.path);
  }
  V.mediaUrl = mediaUrl;

  V.playbackLayers = () => {
    const time = S.hoverTime !== null && !S.playing && S.doc.settings.previewAxis ? S.hoverTime : S.time;
    return activeLayers(time).audibles;
  };
  V.playersReady = (positioned = false) => {
    return V.playbackLayers().every(({ source, clip }) => {
      if (!source) return true;
      const url = mediaUrl(source);
      return !!url && pool.some(entry => entry.sourceId === source.id && entry.url === url && entry.playable &&
        (!positioned || (entry.clipId === clip.id && !entry.el.seeking && entry.pending === null && entry.el.readyState >= 3)));
    });
  };

  function acquire(entryClip, source, used) {
    let entry = pool.find((item) => !used.has(item) && item.clipId === entryClip.id);
    entry ||= pool.find((item) => !used.has(item) && item.sourceId === source.id);
    entry ||= pool.find((item) => !used.has(item) && !item.clipId && item.tag === (source.kind === "audio" ? "AUDIO" : "VIDEO"));
    if (!entry) {
      const el = document.createElement(source.kind === "audio" ? "audio" : "video");
      el.preload = "auto";
      el.playsInline = true;
      el.disablePictureInPicture = true;
      const wrapper = document.createElement("div");
      wrapper.className = "st-layer";
      wrapper.append(el);
      entry = { el, wrapper, tag: el.tagName, sourceId: "", clipId: "", url: "", pending: null, style: "" };
      el.addEventListener("canplay", () => {
        if (!entry.url || el.readyState < 3 || (entry.playable && refs.opening.hidden)) return;
        entry.playable = true;
        if (S.active) Studio.app?.renderProxyState?.();
      });
      el.addEventListener("seeked", () => {
        if (entry.pending !== null && Math.abs(el.currentTime - entry.pending) > 0.02) {
          const target = entry.pending;
          entry.pending = null;
          el.currentTime = target;
        } else {
          entry.pending = null;
          if (S.active && !refs.opening.hidden) Studio.app.renderProxyState();
        }
      });
      el.addEventListener("loadedmetadata", () => {
        if (entry.pending !== null) { el.currentTime = entry.pending; entry.pending = null; }
        V.updateSelectionBox();
        V.requestFrame();
      });
      el.addEventListener("error", () => {
        if (!entry.sourceId || !el.getAttribute("src") || !el.error) return;
        entry.playable = false;
        entry.url = "";
        Studio.app?.onMediaError?.(entry.sourceId, el.getAttribute("src"));
      });
      pool.push(entry);
    }
    if (entry.sourceId !== source.id) entry.clipId = "";
    entry.sourceId = source.id;
    used.add(entry);
    return entry;
  }

  function seekEntry(entry, seconds) {
    const el = entry.el;
    if (el.readyState < 1) { entry.pending = seconds; return; }
    if (el.seeking) { entry.pending = seconds; return; }
    el.currentTime = seconds;
  }

  function layerGeometry(clip, source, kind) {
    const canvas = S.doc.canvas;
    let width;
    let height;
    let fit = "contain";
    if (kind === "text") {
      const raster = Studio.app.textRaster(clip, 1);
      width = raster.width;
      height = raster.height;
      fit = "none";
    } else {
      const info = S.media.get(source?.id);
      const el = pool.find((entry) => entry.clipId === clip.id)?.el;
      width = el?.videoWidth || info?.probe?.width || source?.width || stillLayers.get(clip.id)?.img?.naturalWidth || canvas.width;
      height = el?.videoHeight || info?.probe?.height || source?.height || stillLayers.get(clip.id)?.img?.naturalHeight || canvas.height;
    }
    const size = C.fitSize(width, height, canvas, fit);
    const t = clip.transform || C.defaultTransform();
    const w = size.width * t.scale;
    const h = size.height * t.scale;
    return { w, h, left: (canvas.width - w) / 2 + t.x, top: (canvas.height - h) / 2 + t.y, rotation: t.rotation || 0, opacity: t.opacity ?? 1 };
  }
  V.layerGeometry = layerGeometry;

  function styleLayer(target, geometry, filter, zIndex) {
    const style = `left:${geometry.left.toFixed(2)}px;top:${geometry.top.toFixed(2)}px;width:${geometry.w.toFixed(2)}px;height:${geometry.h.toFixed(2)}px;transform:rotate(${geometry.rotation}deg);opacity:${geometry.opacity};filter:${filter || "none"};z-index:${zIndex};display:block`;
    if (target.__style !== style) { target.style.cssText = style; target.__style = style; }
  }

  V.requestFrame = () => {
    if (frameQueued || S.playing || !S.active) return;
    frameQueued = true;
    requestAnimationFrame(() => { frameQueued = false; V.renderFrame(); });
  };

  V.renderFrame = () => {
    if (!refs || !S.doc || !S.active) return;
    const time = S.hoverTime !== null && !S.playing && S.doc.settings.previewAxis ? S.hoverTime : S.time;
    const { visuals, audibles } = activeLayers(time);
    const used = new Set();
    const assigned = new Map();
    S.master = null;
    for (const item of audibles) {
      if (!item.source) continue;
      const url = mediaUrl(item.source);
      if (!url) {
        if (S.playing && item.track.type === "main") return V.pause();
        continue;
      }
      const entry = acquire(item.clip, item.source, used);
      entry.clipId = item.clip.id;
      assigned.set(item.clip.id, entry);
      const el = entry.el;
      if (entry.url !== url) {
        entry.playable = false;
        entry.pending = null;
        entry.url = url;
        el.src = url;
        entry.style = "";
      }
      const expected = (item.clip.in + (time - item.clip.start) * item.clip.speed) / 1000;
      const muted = item.clip.muted || item.track.muted || S.hoverTime !== null;
      el.muted = muted;
      el.volume = C.clamp(item.clip.volume ?? 1, 0, 1);
      if (S.playing) {
        if (Math.abs(el.playbackRate - item.clip.speed) > 0.001) el.playbackRate = item.clip.speed;
        if (el.paused) {
          if (Math.abs(el.currentTime - expected) > frameMs() / 2000) seekEntry(entry, expected);
          el.play().catch(error => {
            if (error.name === "AbortError" || !S.playing || entry.url !== url || item.track.type !== "main") return;
            V.pause();
            Studio.app.toast("播放失败：" + error.message);
          });
        } else if (S.forceMediaSeek || (!el.seeking && Math.abs(el.currentTime - expected) > (item.track.type === "main" ? 0.35 : 0.2))) {
          seekEntry(entry, expected);
        }
        if (item.track.type === "main" && !S.master && item.source.hasAudio !== false) S.master = { entry, clip: item.clip };
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - expected) > frameMs() / 2000) seekEntry(entry, expected);
      }
    }
    for (const entry of pool) {
      if (used.has(entry)) continue;
      if (!entry.el.paused) entry.el.pause();
      entry.clipId = "";
      if (entry.wrapper.isConnected && entry.wrapper.style.display !== "none") { entry.wrapper.style.display = "none"; entry.wrapper.__style = ""; }
    }
    const shownStill = new Set();
    visuals.forEach((layer, order) => {
      const geometry = layerGeometry(layer.clip, layer.source, layer.kind);
      const depth = order + 1 + (C.TRACK_META[layer.track.type].rank < C.TRACK_META.animation.rank ? 1 : 0);
      const filter = `${C.colorCss(layer.clip.color)} ${layer.extraFilter}`.trim();
      if (layer.kind === "video") {
        const entry = assigned.get(layer.clip.id);
        if (!entry) return;
        if (entry.wrapper.parentElement !== refs.stage) refs.stage.append(entry.wrapper);
        styleLayer(entry.wrapper, geometry, filter, depth);
        return;
      }
      let still = stillLayers.get(layer.clip.id);
      if (!still) {
        const img = document.createElement("img");
        img.draggable = false;
        img.onload = () => V.requestFrame();
        const wrapper = document.createElement("div");
        wrapper.className = "st-layer";
        wrapper.append(img);
        still = { wrapper, img, url: "" };
        stillLayers.set(layer.clip.id, still);
      }
      const url = layer.kind === "text" ? Studio.app.textRaster(layer.clip, 1).url : C.fileUrl(layer.source?.path);
      if (still.url !== url) { still.img.src = url; still.url = url; }
      if (still.wrapper.parentElement !== refs.stage) refs.stage.append(still.wrapper);
      styleLayer(still.wrapper, geometry, filter, depth);
      shownStill.add(layer.clip.id);
    });
    for (const [clipId, still] of stillLayers) {
      if (shownStill.has(clipId)) continue;
      if (!C.findClip(S.doc, clipId)) { still.wrapper.remove(); stillLayers.delete(clipId); continue; }
      if (still.wrapper.style.display !== "none") { still.wrapper.style.display = "none"; still.wrapper.__style = ""; }
    }
    refs.stageEmpty.hidden = visuals.some(layer => layer.kind !== "video" || assigned.has(layer.clip.id));
    if (!refs.stageEmpty.hidden) {
      const message = !visuals.length ? "此处无画面" : visuals.some(layer => S.media.get(layer.source?.id)?.proxy?.status === "failed")
        ? "预览失败，请点击上方重试" : "正在准备当前片段预览…";
      if (refs.stageEmpty.textContent !== message) refs.stageEmpty.textContent = message;
    }
    V.updateSelectionBox();
    updateCaption(time);
    S.forceMediaSeek = false;
    if (!S.playing && (!S.roughJobId || !refs.playerViewport.querySelector("#stPreparing")?.hidden)) Studio.app?.renderProxyState?.();
    Studio.app?.onFrame?.(time);
    const draftCanvas = refs.stage.querySelector('.unit-scene-canvas');
    if (draftCanvas) draftCanvas.style.zIndex = 1 + visuals.filter(l => C.TRACK_META[l.track.type].rank >= C.TRACK_META.animation.rank).length;
  };

  V.currentCharIndex = () => {
    const list = mapped();
    const index = C.lowerBound(list, S.time + 0.5, "t0") - 1;
    return index >= 0 && list[index] && S.time <= list[index].t1 + 80 ? index : -1;
  };

  function updateCaption(time) {
    if (!refs.caption) return;
    const list = mapped();
    let index = C.lowerBound(list, time + 0.5, "t0") - 1;
    if (index < 0 && list.length) index = 0;
    if (index === lastCaptionIndex && !S.captionDirty) return;
    lastCaptionIndex = index;
    S.captionDirty = false;
    const current = list[index];
    if (!current) { refs.caption.innerHTML = '<span class="st-caption-empty">播放到口播位置时，这里会逐字高亮当前念到的字</span>'; return; }
    const activeNow = time >= current.t0 && time <= current.t1 + 80;
    const from = Math.max(0, index - 14);
    const to = Math.min(list.length, index + 18);
    let html = "";
    for (let i = from; i < to; i += 1) {
      const row = list[i];
      if (row.unitId !== current.unitId) continue;
      html += `<span class="${i === index && activeNow ? "now" : i < index ? "past" : ""}" data-char-time="${row.t0}">${C.escape(row.char)}</span>`;
    }
    refs.caption.innerHTML = `<b>单元 ${String(current.order).padStart(2, "0")}</b><div>${html}</div><small>${activeNow ? `「${C.escape(current.char)}」 ${C.formatTimecode(current.t0, fps())}` : "停顿"}</small>`;
  }

  // ---------- 播放控制 ----------

  V.seek = (time, { keepHover = false } = {}) => {
    if (!S.doc) return;
    V.pause();
    S.time = C.clamp(time, 0, duration());
    if (!keepHover) S.hoverTime = null;
    // 跳转到可视范围之外（点字、上/下一个剪辑点、Home/End）时，让时间线跟过去。
    const x = contentX(S.time) - refs.scroller.scrollLeft;
    if (x < 0 || x > refs.viewport.clientWidth - 20) refs.scroller.scrollLeft = Math.max(0, contentX(S.time) - refs.viewport.clientWidth * 0.35);
    V.updatePlayhead();
    if (S.playing) { lastTick = performance.now(); }
    S.forceMediaSeek = true;
    V.requestFrame();
    if (S.playing) V.renderFrame();
    V.scheduleDraw();
    Studio.app?.onTimeChanged?.(S.time);
  };

  V.play = () => {
    if (!S.doc || S.playing) return;
    if (Studio.app.playbackWait()) {
      Studio.app.renderProxyState();
      V.requestFrame();
      return;
    }
    if (S.time >= duration() - frameMs()) S.time = 0;
    if (S.doc.narrationTrimSuggestions?.phase === 'editing' && S.doc.narrationTrimSuggestions.skipCuts !== false) {
      S.time = C.skipTrimTime(S.time, S.doc.narrationTrimSuggestions.cuts);
      S.forceMediaSeek = true;
    }
    S.playing = true;
    S.hoverTime = null;
    refs.hoverLine.hidden = true;
    lastTick = performance.now();
    Studio.app?.onPlayState?.(true);
    V.renderFrame();
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  };

  V.pause = () => {
    if (!S.playing) return;
    S.playing = false;
    cancelAnimationFrame(rafId);
    for (const entry of pool) if (!entry.el.paused) entry.el.pause();
    if (S.time > 0) S.time = Math.round(S.time / frameMs()) * frameMs();
    V.renderFrame();
    V.updatePlayhead();
    V.scheduleDraw();
    Studio.app?.onPlayState?.(false);
    Studio.app?.onTimeChanged?.(S.time);
  };

  V.togglePlay = () => (S.playing ? V.pause() : V.play());

  function tick(now) {
    if (!S.playing) return;
    let time = S.time + (now - lastTick);
    const master = S.master;
    if (master && !master.entry.el.ended &&
        (master.entry.el.seeking || master.entry.pending !== null || master.entry.el.readyState < 2)) {
      // Do not let the wall clock run ahead and trigger repeated corrective seeks.
      time = S.time;
    } else if (master && !master.entry.el.paused && master.entry.el.readyState >= 2) {
      const derived = master.clip.start + (master.entry.el.currentTime * 1000 - master.clip.in) / master.clip.speed;
      if (Math.abs(derived - S.time) < 1000) time = Math.max(S.time, derived);
    }
    lastTick = now;

    // 检查是否需要跳过剪辑建议区域
    if (S.doc?.narrationTrimSuggestions?.phase === 'editing' && S.doc.narrationTrimSuggestions.skipCuts !== false) {
      const next = C.skipTrimTime(time, S.doc.narrationTrimSuggestions.cuts || []);
      if (next !== time) S.forceMediaSeek = true;
      time = next;
    }

    const end = duration();
    if (time >= end) {
      S.time = end;
      V.pause();
      return;
    }
    S.time = time;
    V.renderFrame();
    V.updatePlayhead();
    followPlayhead();
    rafId = requestAnimationFrame(tick);
  }

  V.stopAllMedia = () => {
    V.pause();
    for (const entry of pool) {
      entry.el.pause();
      entry.el.removeAttribute("src");
      try { entry.el.load(); } catch {}
      entry.url = "";
      entry.clipId = "";
      entry.wrapper.remove();
    }
    pool.length = 0;
    for (const still of stillLayers.values()) still.wrapper.remove();
    stillLayers.clear();
  };

  // ---------- 播放器内直接选择、拖动、缩放、旋转 ----------

  function stagePoint(event) {
    const rect = refs.playerViewport.getBoundingClientRect();
    return { x: (event.clientX - rect.left - stageOffset.x) / stageScale, y: (event.clientY - rect.top - stageOffset.y) / stageScale };
  }

  function hitTest(point) {
    const { visuals } = activeLayers(S.time);
    for (let index = visuals.length - 1; index >= 0; index -= 1) {
      const layer = visuals[index];
      if (layer.track.locked) continue;
      const g = layerGeometry(layer.clip, layer.source, layer.kind);
      const cx = g.left + g.w / 2;
      const cy = g.top + g.h / 2;
      const angle = -g.rotation * Math.PI / 180;
      const dx = point.x - cx;
      const dy = point.y - cy;
      const rx = dx * Math.cos(angle) - dy * Math.sin(angle);
      const ry = dx * Math.sin(angle) + dy * Math.cos(angle);
      if (Math.abs(rx) <= g.w / 2 && Math.abs(ry) <= g.h / 2) return layer;
    }
    return null;
  }

  V.updateSelectionBox = () => {
    if (!refs?.selBox || !S.doc) return;
    const found = S.primaryId ? C.findClip(S.doc, S.primaryId) : null;
    const time = S.time;
    const ok = found && found.clip.type !== "adjust" && found.track.type !== "audio" && !found.track.hidden && time >= found.clip.start && time < C.clipEnd(found.clip);
    const source = found?.clip.sourceId ? S.doc.sources[found.clip.sourceId] : null;
    const kind = found?.clip.type === "text" ? "text" : source?.kind;
    if (!ok || kind === "audio") { refs.selBox.hidden = true; return; }
    const g = layerGeometry(found.clip, source, kind);
    refs.selBox.hidden = false;
    refs.selBox.style.left = `${(stageOffset.x + g.left * stageScale).toFixed(1)}px`;
    refs.selBox.style.top = `${(stageOffset.y + g.top * stageScale).toFixed(1)}px`;
    refs.selBox.style.width = `${(g.w * stageScale).toFixed(1)}px`;
    refs.selBox.style.height = `${(g.h * stageScale).toFixed(1)}px`;
    refs.selBox.style.transform = `rotate(${g.rotation}deg)`;
    refs.selBox.classList.toggle("locked", found.track.locked);
  };

  function bindPlayer() {
    refs.playerViewport.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !S.doc) return;
      const handle = event.target.closest("[data-sel-handle]");
      const inBox = event.target.closest("#stSelBox");
      let found = S.primaryId ? C.findClip(S.doc, S.primaryId) : null;
      if (!handle && !inBox) {
        const hit = hitTest(stagePoint(event));
        if (!hit) { if (event.target === refs.playerViewport || event.target.closest("#stStage")) Studio.app.select([]); return; }
        Studio.app.select([hit.clip.id], hit.clip.id);
        if (hit.clip.unitId) Studio.app.selectUnit(hit.clip.unitId, { silent: true });
        found = C.findClip(S.doc, hit.clip.id);
      }
      if (!found || found.track.locked) return;
      event.preventDefault();
      refs.playerViewport.setPointerCapture(event.pointerId);
      const clip = found.clip;
      const snapshot = C.snapshot(S.doc);
      const origin = { ...clip.transform };
      const start = stagePoint(event);
      const source = clip.sourceId ? S.doc.sources[clip.sourceId] : null;
      const g = layerGeometry(clip, source, clip.type === "text" ? "text" : source?.kind);
      const center = { x: g.left + g.w / 2, y: g.top + g.h / 2 };
      const mode = handle ? handle.dataset.selHandle : "move";
      const startDistance = Math.hypot(start.x - center.x, start.y - center.y) || 1;
      const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
      let changed = false;
      const move = (moveEvent) => {
        const point = stagePoint(moveEvent);
        changed = true;
        if (mode === "move") {
          let x = origin.x + (point.x - start.x);
          let y = origin.y + (point.y - start.y);
          const snap = 10 / stageScale;
          let guideV = false;
          let guideH = false;
          if (!moveEvent.altKey) {
            if (Math.abs(x) < snap) { x = 0; guideV = true; }
            if (Math.abs(y) < snap) { y = 0; guideH = true; }
          }
          clip.transform.x = Math.round(x);
          clip.transform.y = Math.round(y);
          refs.guideV.hidden = !guideV;
          refs.guideH.hidden = !guideH;
        } else if (mode === "rotate") {
          let degrees = origin.rotation + (Math.atan2(point.y - center.y, point.x - center.x) - startAngle) * 180 / Math.PI;
          degrees = ((degrees + 540) % 360) - 180;
          for (const snapAngle of [-180, -90, 0, 90, 180]) if (Math.abs(degrees - snapAngle) < 3 && !moveEvent.altKey) degrees = snapAngle;
          clip.transform.rotation = Math.round(degrees * 10) / 10;
        } else {
          const distance = Math.hypot(point.x - center.x, point.y - center.y);
          clip.transform.scale = C.clamp(Math.round(origin.scale * (distance / startDistance) * 1000) / 1000, 0.02, 20);
        }
        V.renderFrame();
        Studio.app.onTransformLive?.(clip);
      };
      const up = () => {
        refs.playerViewport.removeEventListener("pointermove", move);
        refs.playerViewport.removeEventListener("pointerup", up);
        refs.playerViewport.removeEventListener("pointercancel", up);
        refs.guideV.hidden = true;
        refs.guideH.hidden = true;
        if (changed) Studio.app.commitGesture(snapshot, mode === "move" ? "移动画面元素" : mode === "rotate" ? "旋转画面元素" : "缩放画面元素");
      };
      refs.playerViewport.addEventListener("pointermove", move);
      refs.playerViewport.addEventListener("pointerup", up);
      refs.playerViewport.addEventListener("pointercancel", up);
    });
    refs.caption?.addEventListener("click", (event) => {
      const char = event.target.closest("[data-char-time]");
      if (char) V.seek(Number(char.dataset.charTime));
    });
  }

  V.invalidateCaption = () => { S.captionDirty = true; };
  V.headerWidth = HEADER_W;
})();
