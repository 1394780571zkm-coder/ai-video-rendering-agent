// 剪辑工作台 · 左侧「资源」库、「文本」字体浏览、嵌入式指导画布、输出预览里的技能阅览。
// 资源库与字体由主进程 resource-library-main.cjs 扫描；标签会写进 资源库/资源索引.json 供智能助手按标签挑素材。
(() => {
  "use strict";
  const Studio = window.Studio;
  const C = Studio;
  const S = Studio.S;
  const V = Studio.view;
  const A = Studio.app;
  const esc = C.escape;
  const libraryApi = window.desktopApi?.studio?.library;
  const SAMPLE = "输入文字";
  const CATEGORY_LABELS = { all: "全部", music: "音乐", sfx: "音效", image: "图片", video: "视频", font: "字体" };
  const SUGGESTED_TAGS = ["搞笑", "温暖", "治愈", "激昂", "热血", "悲伤", "紧张", "悬疑", "轻松", "大气", "科技感", "复古", "可爱", "艺术字", "片头", "转场", "结尾"];
  const RENDER_LIMIT = 240;

  const lib = { data: null, loading: null, error: "", category: "all", tag: "", query: "", editing: "", limit: RENDER_LIMIT };
  const fileFaces = new Map();
  let previewAudio = null;
  let previewAudioId = "";

  const appState = () => (typeof state !== "undefined" ? state : null); // eslint-disable-line no-undef
  const pane = (id) => A.root?.querySelector(`#${id}`);
  const global = (name) => (typeof window[name] === "function" ? window[name] : null);

  async function callLibrary(method, request) {
    if (!libraryApi?.[method]) throw new Error("资源库接口未加载，请重启工作台。");
    const result = await libraryApi[method](request);
    if (!result?.ok) throw new Error(result?.error || "资源库操作失败");
    return result.value;
  }

  function setLibrary(value) {
    lib.data = value;
    lib.retryAt = Date.now() + 30000;
    lib.error = "";
    renderLibraryPanes();
  }

  A.loadLibrary = (force = false) => {
    if (lib.loading) return lib.loading;
    if (!force && Date.now() < lib.retryAt) return Promise.resolve(lib.data);
    lib.loading = callLibrary("list").then((value) => { setLibrary(value); return value; }).catch((error) => {
      lib.error = error.message;
      lib.retryAt = Date.now() + 5000;
      renderLibraryPanes();
      return null;
    }).finally(() => { lib.loading = null; });
    return lib.loading;
  };

  A.resourceLibraryInfo = () => {
    const location = lib.data || appState()?.libraryLocation;
    return location ? { root: location.root, indexPath: location.indexPath, 说明: "用户打过标签的音乐、音效、图片、视频与字体；按 tags / note 挑选，使用前复制到任务目录。" } : null;
  };

  function renderLibraryPanes() {
    if (!S.active) return;
    if (S.leftTab === "resources") A.renderResourcePane();
    if (S.leftTab === "text") A.renderTextPane();
    if (S.selection.size) A.renderInspector?.();
  }

  // ---------- 字体 ----------

  const fonts = () => (lib.data?.items || []).filter((item) => item.category === "font");
  const fontById = (id) => fonts().find((item) => item.id === id) || null;
  const fontRef = (item) => (item.system ? { ...C.DEFAULT_FONT } : { id: item.id, name: item.name, family: item.cssFamily, weight: item.defaultWeight || 400 });

  A.fontOptions = () => {
    const list = fonts();
    return list.length ? list.map((item) => ({ id: item.id, name: item.name })) : [C.DEFAULT_FONT];
  };
  A.fontItems = () => {
    const list = fonts();
    return list.length ? list.map((item) => ({ ...item, ref: fontRef(item) })) : [{ ...C.DEFAULT_FONT, system: true, cssFamily: C.DEFAULT_FONT.family, defaultWeight: 400, ref: { ...C.DEFAULT_FONT } }];
  };
  A.ensureFontLoaded = async (fontId) => {
    if (!lib.data) await A.loadLibrary();
    const item = fontById(fontId);
    if (!item || item.system) return true;
    return loadFace(item, fileFor(item));
  };
  A.defaultTextFont = () => ({ ...C.DEFAULT_FONT });

  function fileFor(item, weight = item.defaultWeight || 400, italic = false) {
    const files = item.files || [];
    const pool = files.filter((file) => (file.style === "italic") === italic).length ? files.filter((file) => (file.style === "italic") === italic) : files;
    return pool.reduce((best, file) => (!best || Math.abs(file.weight - weight) < Math.abs(best.weight - weight) ? file : best), null);
  }

  function loadFace(item, file) {
    if (!file) return Promise.resolve(false);
    let entry = fileFaces.get(file.path);
    if (entry) return entry.promise;
    entry = { ready: false };
    const face = new FontFace(item.cssFamily, `url("${C.fileUrl(file.path)}")`, { weight: String(file.weight || 400), style: file.style || "normal", display: "swap" });
    entry.promise = face.load().then((loaded) => {
      document.fonts.add(loaded);
      entry.ready = true;
      V.requestFrame?.();
      return true;
    }).catch(() => false);
    fileFaces.set(file.path, entry);
    return entry.promise;
  }

  function textFontFile(text) {
    const item = fontById(text?.fontId);
    if (!item || item.system || !item.files?.length) return null;
    return { item, file: fileFor(item, text.bold ? 700 : Number(text.fontWeight) || item.defaultWeight || 400) };
  }

  // 预览与导出共用：字体还没就绪就返回 false，并在后台开始加载。
  A.fontReady = (text) => {
    if (!text?.fontId || text.fontId === C.DEFAULT_FONT.id) return true;
    if (!lib.data) { A.loadLibrary(); return false; }
    const target = textFontFile(text);
    if (!target) return true;
    const entry = fileFaces.get(target.file.path);
    if (entry?.ready) return true;
    loadFace(target.item, target.file);
    return false;
  };

  A.loadFontsForClips = async (clips) => {
    const texts = clips.filter((clip) => clip.type === "text" && clip.text?.fontId && clip.text.fontId !== C.DEFAULT_FONT.id);
    if (!texts.length) return;
    await A.loadLibrary();
    await Promise.all(texts.map((clip) => {
      const target = textFontFile(clip.text);
      return target ? loadFace(target.item, target.file) : true;
    }));
  };

  A.applyFontToClips = (ids, fontId) => {
    const item = fontById(fontId);
    const font = item ? fontRef(item) : { ...C.DEFAULT_FONT };
    const targets = ids.map((id) => C.findClip(S.doc, id)).filter((entry) => entry?.clip.type === "text" && !entry.track.locked);
    if (!targets.length) return false;
    A.commit("更换字体", () => {
      for (const { clip } of targets) Object.assign(clip.text, { fontId: font.id, fontName: font.name, fontFamily: font.family, fontWeight: font.weight || 0 });
    });
    if (item) loadFace(item, fileFor(item));
    A.toast(`已把 ${targets.length} 段文字换成「${font.name}」`);
    return true;
  };

  function selectedTextIds() {
    return [...S.selection].filter((id) => C.findClip(S.doc, id)?.clip.type === "text");
  }

  function fontFamilyCss(item) {
    return item.system ? `"Microsoft YaHei", sans-serif` : `"${item.cssFamily}", "Microsoft YaHei", sans-serif`;
  }

  function applySampleFonts(root) {
    for (const element of root.querySelectorAll("[data-font-sample]")) {
      const item = fontById(element.dataset.fontSample);
      if (!item) continue;
      element.style.fontFamily = fontFamilyCss(item);
      element.style.fontWeight = String(item.system ? 400 : item.defaultWeight || 400);
      if (fileFor(item)?.style === "italic") element.style.fontStyle = "italic";
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const item = fontById(entry.target.dataset.fontSample);
        if (item && !item.system) loadFace(item, fileFor(item));
        observer.unobserve(entry.target);
      }
    }, { root, rootMargin: "160px" });
    root.querySelectorAll("[data-font-sample]").forEach((element) => observer.observe(element));
  }

  A.renderTextPane = () => {
    const root = pane("stTextPane");
    if (!root || !S.active) return;
    if (!lib.data) {
      root.innerHTML = `<p class="st-empty">${lib.error ? `字体读取失败：${esc(lib.error)}` : "正在读取工具包里的字体…"}</p>`;
      root.__html = "";
      A.loadLibrary();
      return;
    }
    const selected = selectedTextIds();
    const currentFont = selected.length ? C.findClip(S.doc, selected.at(-1))?.clip.text?.fontId || C.DEFAULT_FONT.id : "";
    const list = fonts();
    const html = `<div class="st-pane-head">
        <strong class="st-pane-title">字体</strong>
        <span>${selected.length ? `已选中 ${selected.length} 段文字：点击字体即可替换。` : "点击字体在播放头添加一段文字，也可以拖到时间线上；默认使用微软雅黑。"}字体来自 <code>工具包/字体</code>，打上标签后智能助手也会按标签挑选。</span>
        <div class="st-inline-actions"><button type="button" data-font-action="captions" title="按逐字时间为当前单元生成字幕">生成当前单元字幕</button><button type="button" data-font-action="captionsAll">生成全部字幕</button></div>
      </div>
      <div class="st-font-list">${list.map((item) => fontRow(item, item.id === currentFont)).join("")}</div>`;
    if (root.__html === html) return;
    root.__html = html;
    root.innerHTML = html;
    applySampleFonts(root);
    bindTagEditors(root);
  };

  function tagChips(item, { editable = true } = {}) {
    const chips = (item.tags || []).map((tag) => `<span class="st-tag">${esc(tag)}</span>`).join("");
    return `<div class="st-tags">${chips}${editable ? `<button type="button" class="st-tag-edit" data-tag-edit="${esc(item.id)}" title="给它打标签，智能助手会按标签挑选">${item.tags?.length ? "✎" : "＋ 标签"}</button>` : ""}</div>`;
  }

  function tagEditor(item) {
    if (lib.editing !== item.id) return "";
    const current = new Set(item.tags || []);
    const known = [...new Set([...(lib.data?.tags || []).map((row) => row.tag), ...SUGGESTED_TAGS])].slice(0, 36);
    return `<div class="st-tag-editor" data-tag-editor="${esc(item.id)}">
      <input type="text" data-tag-input value="${esc([...current].join("，"))}" placeholder="用逗号分隔，例如：搞笑，轻松，片头" maxlength="300" />
      <div class="st-tag-suggest">${known.map((tag) => `<button type="button" data-tag-toggle="${esc(tag)}" class="${current.has(tag) ? "on" : ""}">${esc(tag)}</button>`).join("")}</div>
      <textarea data-tag-note rows="2" maxlength="400" placeholder="备注（可选）：适合什么情绪、什么画面">${esc(item.note || "")}</textarea>
      <div class="st-inline-actions"><button type="button" class="st-primary" data-tag-save>保存标签</button><button type="button" data-tag-cancel>取消</button></div>
    </div>`;
  }

  function fontRow(item, active) {
    const traits = (item.traits || []).slice(0, 4).map((trait) => `<em>${esc(trait)}</em>`).join("");
    const payload = esc(JSON.stringify(fontRef(item)));
    return `<article class="st-font-row${active ? " active" : ""}" draggable="true" data-font-item="${esc(item.id)}" data-font-payload="${payload}">
      <div class="st-font-sample" data-font-sample="${esc(item.id)}">${SAMPLE}</div>
      <div class="st-font-meta"><strong>${esc(item.name)}</strong>${item.system ? '<b class="st-badge">默认</b>' : ""}${traits}</div>
      ${tagChips(item)}
      ${tagEditor(item)}
    </article>`;
  }

  // ---------- 资源库 ----------

  function filteredItems() {
    const query = lib.query.trim().toLowerCase();
    return (lib.data?.items || []).filter((item) => {
      if (lib.category !== "all" && item.category !== lib.category) return false;
      if (lib.category === "all" && item.category === "font" && !item.tags?.length && !query && !lib.tag) return false;
      if (lib.tag && !(item.tags || []).includes(lib.tag)) return false;
      if (!query) return true;
      return [item.name, item.note, ...(item.tags || []), ...(item.traits || [])].some((value) => String(value || "").toLowerCase().includes(query));
    });
  }

  function mediaPayload(item) {
    return esc(JSON.stringify({ path: item.path, kind: item.category === "music" || item.category === "sfx" ? "audio" : item.category, name: item.name, origin: "library" }));
  }

  function resourceCard(item) {
    const isFont = item.category === "font";
    const kind = isFont ? "font" : item.category === "music" || item.category === "sfx" ? "audio" : item.category;
    const url = item.path ? C.fileUrl(item.path) : "";
    const thumb = isFont
      ? `<div class="st-res-font" data-font-sample="${esc(item.id)}">${SAMPLE}</div>`
      : kind === "image"
        ? `<img loading="lazy" src="${esc(url)}" alt="" />`
        : kind === "video"
          ? `<video muted preload="none" data-lazy-src="${esc(url)}#t=0.5"></video>`
          : `<button type="button" class="st-res-play${previewAudioId === item.id ? " playing" : ""}" data-audio-preview="${esc(item.id)}" title="试听">${previewAudioId === item.id ? "❚❚" : "▶"}</button><span class="st-res-wave">♪</span>`;
    const drag = isFont ? `data-font-payload="${esc(JSON.stringify(fontRef(item)))}"` : `data-media="${mediaPayload(item)}" data-media-kind="${kind}"`;
    return `<article class="st-res-card st-res-${kind}${lib.editing === item.id ? " editing" : ""}" draggable="true" ${drag} data-res-id="${esc(item.id)}" title="${esc(item.path || item.name)}">
      <div class="st-res-thumb">${thumb}<em>${esc(CATEGORY_LABELS[item.category] || "")}</em></div>
      <div class="st-res-name"><strong>${esc(item.name)}</strong><span>
        <button type="button" data-res-add="${esc(item.id)}" title="${isFont ? "用这个字体在播放头添加文字" : "添加到播放头位置"}">＋</button>
        ${item.path ? `<button type="button" data-res-reveal="${esc(item.id)}" title="在文件夹中显示">⌕</button><button type="button" data-res-remove="${esc(item.id)}" title="从资源库移到回收站">×</button>` : ""}
      </span></div>
      ${tagChips(item)}
      ${tagEditor(item)}
    </article>`;
  }

  A.renderResourcePane = () => {
    const root = pane("stResourcePane");
    if (!root || !S.active) return;
    if (!lib.data) {
      root.innerHTML = `<p class="st-empty">${lib.error ? `资源库读取失败：${esc(lib.error)}` : "正在读取资源库…"}</p>`;
      root.__html = "";
      A.loadLibrary();
      return;
    }
    const items = lib.data.items;
    const counts = Object.fromEntries(Object.keys(CATEGORY_LABELS).map((key) => [key, key === "all" ? items.filter((item) => item.category !== "font").length : items.filter((item) => item.category === key).length]));
    const visible = filteredItems();
    const shown = visible.slice(0, lib.limit);
    const tags = lib.data.tags || [];
    const importable = !["all", "font"].includes(lib.category);
    const emptyText = lib.tag || lib.query ? "没有符合筛选条件的资源。" : lib.category === "font"
      ? "工具包/字体 里还没有字体。"
      : `还没有${lib.category === "all" ? "资源" : CATEGORY_LABELS[lib.category]}。点「＋ 导入」或把文件拖到这里，素材会复制进资源库，之后每个项目都能用。`;
    const html = `<div class="st-res-head">
        <nav class="st-res-cats">${Object.entries(CATEGORY_LABELS).map(([key, label]) => `<button type="button" data-res-cat="${key}" class="${lib.category === key ? "active" : ""}">${label}<small>${counts[key]}</small></button>`).join("")}</nav>
        <div class="st-res-tools">
          <input type="search" data-res-query value="${esc(lib.query)}" placeholder="搜索名称、标签或备注" />
          <button type="button" class="st-primary" data-res-import title="${importable ? `导入到「${CATEGORY_LABELS[lib.category]}」` : "按文件类型自动归类到音乐 / 图片 / 视频"}">＋ 导入</button>
          <button type="button" data-res-open title="打开资源库文件夹">文件夹</button>
        </div>
        ${lib.category === "font" ? `<div class="st-inline-actions"><button type="button" data-font-action="captions">生成当前单元字幕</button><button type="button" data-font-action="captionsAll">生成全部字幕</button></div>` : ""}
        ${tags.length ? `<div class="st-res-tagbar"><button type="button" data-res-tag="" class="${lib.tag ? "" : "on"}">全部标签</button>${tags.slice(0, 40).map((row) => `<button type="button" data-res-tag="${esc(row.tag)}" class="${lib.tag === row.tag ? "on" : ""}">${esc(row.tag)}<small>${row.count}</small></button>`).join("")}</div>` : ""}
      </div>
      <div class="st-res-body" data-res-drop>
        ${shown.length ? `<div class="st-res-grid">${shown.map(resourceCard).join("")}</div>` : `<p class="st-empty">${emptyText}</p>`}
        ${visible.length > shown.length ? `<button type="button" class="st-res-more" data-res-more>再显示 ${Math.min(RENDER_LIMIT, visible.length - shown.length)} 个（共 ${visible.length} 个）</button>` : ""}
        <p class="st-res-foot">资源库位置：<code>${esc(lib.data.root)}</code>。打过标签的音乐、图片、视频与字体会写进 <code>资源索引.json</code>，智能助手制作视频时按情绪、风格等标签挑选。</p>
      </div>`;
    if (root.__html === html) return;
    const scrollTop = root.querySelector(".st-res-body")?.scrollTop || 0;
    const focused = document.activeElement?.matches?.("[data-res-query]") ? document.activeElement.selectionStart : null;
    root.__html = html;
    root.innerHTML = html;
    const body = root.querySelector(".st-res-body");
    if (body) body.scrollTop = scrollTop;
    if (focused !== null) {
      const input = root.querySelector("[data-res-query]");
      input.focus();
      input.setSelectionRange(focused, focused);
    }
    applySampleFonts(root);
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.src = entry.target.dataset.lazySrc;
        observer.unobserve(entry.target);
      }
    }, { root: body, rootMargin: "120px" });
    root.querySelectorAll("video[data-lazy-src]").forEach((video) => observer.observe(video));
    bindTagEditors(root);
  };

  function itemById(id) {
    return (lib.data?.items || []).find((item) => item.id === id) || null;
  }

  async function addResourceAt(item, time = S.time) {
    if (!item || !S.doc) return;
    if (item.category === "font") { A.addText({ font: fontRef(item), time }); return; }
    try {
      const probe = await A.call("probe", { path: item.path });
      A.addMediaAt({ ...probe, name: item.name, origin: "library" }, time, null);
    } catch (error) {
      A.toast(`无法读取「${item.name}」：${error.message}`);
    }
  }

  function toggleAudioPreview(item) {
    if (!item?.path) return;
    if (!previewAudio) {
      previewAudio = new Audio();
      previewAudio.addEventListener("ended", () => { previewAudioId = ""; A.renderResourcePane(); });
    }
    if (previewAudioId === item.id) {
      previewAudio.pause();
      previewAudioId = "";
    } else {
      V.pause?.();
      previewAudio.src = C.fileUrl(item.path);
      previewAudio.play().catch(() => A.toast("这段音频无法试听"));
      previewAudioId = item.id;
    }
    A.renderResourcePane();
  }

  function stopAudioPreview() {
    if (previewAudio) previewAudio.pause();
    previewAudioId = "";
  }

  async function importIntoLibrary(paths) {
    try {
      const category = ["all", "font"].includes(lib.category) ? "" : lib.category;
      const result = await callLibrary("importFiles", { paths, category });
      for (const row of result.failed || []) A.toast(`未导入 ${row.name}：${row.error}`);
      setLibrary(result.library);
      if (result.imported?.length) A.toast(`已把 ${result.imported.length} 个文件存进资源库，记得给它们打上标签`);
    } catch (error) {
      A.toast(error.message);
    }
  }

  function bindResourcePane() {
    const root = pane("stResourcePane");
    if (!root || root.__bound) return;
    root.__bound = true;
    root.addEventListener("click", (event) => {
      const target = event.target;
      const fontAction = target.closest("[data-font-action]")?.dataset.fontAction;
      if (fontAction === "captions") { (A.openCaptionModal ? A.openCaptionModal("unit") : A.generateCaptions("unit")); return; }
      if (fontAction === "captionsAll") { (A.openCaptionModal ? A.openCaptionModal("all") : A.generateCaptions("all")); return; }
      const cat = target.closest("[data-res-cat]");
      if (cat) { lib.category = cat.dataset.resCat; lib.limit = RENDER_LIMIT; lib.editing = ""; A.renderResourcePane(); return; }
      const tag = target.closest("[data-res-tag]");
      if (tag) { lib.tag = lib.tag === tag.dataset.resTag ? "" : tag.dataset.resTag; lib.limit = RENDER_LIMIT; A.renderResourcePane(); return; }
      if (target.closest("[data-res-import]")) { importIntoLibrary([]); return; }
      if (target.closest("[data-res-open]")) { callLibrary("reveal", {}).catch((error) => A.toast(error.message)); return; }
      if (target.closest("[data-res-more]")) { lib.limit += RENDER_LIMIT; A.renderResourcePane(); return; }
      const add = target.closest("[data-res-add]");
      if (add) { addResourceAt(itemById(add.dataset.resAdd)); return; }
      const reveal = target.closest("[data-res-reveal]");
      if (reveal) { callLibrary("reveal", { path: itemById(reveal.dataset.resReveal)?.path }).catch((error) => A.toast(error.message)); return; }
      const remove = target.closest("[data-res-remove]");
      if (remove) {
        const item = itemById(remove.dataset.resRemove);
        if (!item || !window.confirm(`把「${item.name}」从资源库移到回收站吗？已经放进时间线的片段不受影响。`)) return;
        callLibrary("remove", { id: item.id }).then(setLibrary).catch((error) => A.toast(error.message));
        return;
      }
      const play = target.closest("[data-audio-preview]");
      if (play) toggleAudioPreview(itemById(play.dataset.audioPreview));
    });
    root.addEventListener("input", (event) => {
      if (!event.target.matches("[data-res-query]")) return;
      lib.query = event.target.value;
      lib.limit = RENDER_LIMIT;
      clearTimeout(root.__queryTimer);
      root.__queryTimer = setTimeout(() => A.renderResourcePane(), 160);
    });
    root.addEventListener("dblclick", (event) => {
      const card = event.target.closest("[data-res-id]");
      if (card && !event.target.closest("button, .st-tag-editor")) addResourceAt(itemById(card.dataset.resId));
    });
    root.addEventListener("dragover", (event) => {
      if (![...event.dataTransfer.types].includes("Files")) return;
      event.preventDefault();
      root.classList.add("drop-target");
    });
    root.addEventListener("dragleave", (event) => { if (!root.contains(event.relatedTarget)) root.classList.remove("drop-target"); });
    root.addEventListener("drop", (event) => {
      if (![...event.dataTransfer.types].includes("Files")) return;
      event.preventDefault();
      root.classList.remove("drop-target");
      const paths = [...event.dataTransfer.files].map((file) => window.desktopApi?.studio?.getPathForFile?.(file)).filter(Boolean);
      if (paths.length) importIntoLibrary(paths);
    });
  }

  function bindTextPane() {
    const root = pane("stTextPane");
    if (!root || root.__bound) return;
    root.__bound = true;
    root.addEventListener("click", (event) => {
      const action = event.target.closest("[data-font-action]")?.dataset.fontAction;
      if (action === "captions") { (A.openCaptionModal ? A.openCaptionModal("unit") : A.generateCaptions("unit")); return; }
      if (action === "captionsAll") { (A.openCaptionModal ? A.openCaptionModal("all") : A.generateCaptions("all")); return; }
      if (event.target.closest(".st-tags, .st-tag-editor")) return;
      const row = event.target.closest("[data-font-item]");
      if (!row) return;
      const item = fontById(row.dataset.fontItem);
      if (!item) return;
      const selected = selectedTextIds();
      if (selected.length) A.applyFontToClips(selected, item.id);
      else A.addText({ font: fontRef(item) });
    });
  }

  // 标签编辑器：资源卡片与字体行共用。
  function bindTagEditors(root) {
    for (const button of root.querySelectorAll("[data-tag-edit]")) {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        lib.editing = lib.editing === button.dataset.tagEdit ? "" : button.dataset.tagEdit;
        renderLibraryPanes();
        requestAnimationFrame(() => pane(S.leftTab === "text" ? "stTextPane" : "stResourcePane")?.querySelector("[data-tag-input]")?.focus());
      });
    }
    const editor = root.querySelector("[data-tag-editor]");
    if (!editor) return;
    const input = editor.querySelector("[data-tag-input]");
    const parse = () => input.value.split(/[,，、;；\s]+/).map((tag) => tag.trim()).filter(Boolean);
    editor.addEventListener("click", (event) => event.stopPropagation());
    for (const button of editor.querySelectorAll("[data-tag-toggle]")) {
      button.addEventListener("click", () => {
        const tags = parse();
        const tag = button.dataset.tagToggle;
        const next = tags.includes(tag) ? tags.filter((entry) => entry !== tag) : [...tags, tag];
        input.value = next.join("，");
        button.classList.toggle("on", next.includes(tag));
      });
    }
    const save = async () => {
      try {
        const value = await callLibrary("tag", { id: editor.dataset.tagEditor, tags: parse(), note: editor.querySelector("[data-tag-note]").value });
        lib.editing = "";
        setLibrary(value);
        A.toast("标签已保存，智能助手挑素材时会用到");
      } catch (error) {
        A.toast(error.message);
      }
    };
    editor.querySelector("[data-tag-save]").addEventListener("click", save);
    editor.querySelector("[data-tag-cancel]").addEventListener("click", () => { lib.editing = ""; renderLibraryPanes(); });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); save(); }
      if (event.key === "Escape") { event.preventDefault(); lib.editing = ""; renderLibraryPanes(); }
    });
  }

  // 资源卡片、字体行、输出预览里的素材 → 拖到时间线。
  document.addEventListener("dragstart", (event) => {
    if (!S.active) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !A.root?.contains(target)) return;
    const font = target.closest("[data-font-payload]");
    if (font) {
      event.dataTransfer.setData("text/x-studio-font", font.dataset.fontPayload);
      event.dataTransfer.effectAllowed = "copy";
      return;
    }
    const media = target.closest("[data-media]");
    if (media) {
      event.dataTransfer.setData("text/x-studio-media", media.dataset.media);
      event.dataTransfer.setData(`text/x-studio-kind-${media.dataset.mediaKind || "video"}`, "1");
      event.dataTransfer.effectAllowed = "copy";
      return;
    }
    const preview = target.closest("#stPreviewSlot [data-drag-path]");
    if (preview) {
      const path = preview.dataset.dragPath;
      const kind = C.mediaKind(path);
      if (!kind) { event.preventDefault(); A.toast("只有图片、视频和音频可以拖到时间线"); return; }
      event.dataTransfer.setData("text/x-studio-media", JSON.stringify({ path, kind, name: C.baseName(path), unitId: A.currentUnitId(), origin: "unit-material" }));
      event.dataTransfer.setData(`text/x-studio-kind-${kind}`, "1");
      event.dataTransfer.effectAllowed = "copy";
    }
  }, true);

  // ---------- 输出预览 · 技能阅览 ----------
  // 面板里只列出当前单元已选的技能（置顶）；挑选更多技能时打开与口播时间线工作台相同的原子技能视频库弹窗。

  let skillHost = null;

  function previewBody() {
    return document.querySelector("#previewBody");
  }

  function ensureSkillHost() {
    const preview = document.querySelector("#stPreviewSlot .left-preview");
    if (!preview) return null;
    if (!skillHost) {
      skillHost = document.createElement("section");
      skillHost.className = "st-skill-host";
      skillHost.hidden = true;
      skillHost.innerHTML = `<header class="st-template-head" id="stTemplateHead"></header>
        <div class="st-skill-chosen" id="stSkillChosen"></div>
        <footer class="st-template-foot">
          <div class="st-unit-run-config">
            <label>制作模型<select id="stUnitModel"></select></label>
            <label>推理档位<select id="stUnitEffort"></select></label>
          </div>
          <div id="stTemplateFoot"></div>
        </footer>`;
      skillHost.addEventListener("click", (event) => {
        if (event.target.closest("[data-open-skill-library]")) openSkillLibrary();
      });
      skillHost.querySelector("#stUnitModel").addEventListener("change", event => global("applyRunConfigChange")?.("modelId", event.target.value));
      skillHost.querySelector("#stUnitEffort").addEventListener("change", event => global("applyRunConfigChange")?.("reasoningEffort", event.target.value));
    }
    if (skillHost.parentElement !== preview) {
      preview.append(skillHost);
      global("renderRunConfig")?.();
    }
    return skillHost;
  }

  A.onPreviewMode = (mode) => {
    if (!S.active || !document.querySelector("#stPreviewSlot .left-preview")) return false;
    const host = ensureSkillHost();
    const body = previewBody();
    if (!host || !body) return false;
    const skills = mode === "skills";
    host.hidden = !skills;
    body.hidden = skills;
    if (skills) {
      A.renderSkillHead();
      return true;
    }
    pauseChosenVideos();
    return false;
  };

  function openSkillLibrary() {
    const picker = window.unitSkillPicker;
    if (!picker?.hasSkills?.()) { A.toast("正在读取原子技能视频库，请稍候再试"); return; }
    if (!picker.canOpen?.()) { A.toast("这个单元正在制作或准备中，暂时不能更换技能"); return; }
    V.pause?.();
    pauseChosenVideos();
    picker.open({ immediate: true });
  }

  function pauseChosenVideos() {
    for (const video of skillHost?.querySelectorAll("video") || []) { try { video.pause(); } catch {} }
  }
  A.pauseSkillVideos = pauseChosenVideos;

  function renderChosenSkills() {
    const root = skillHost?.querySelector("#stSkillChosen");
    if (!root) return;
    const skills = window.unitSkillPicker?.selectedSkills?.() || [];
    const html = (skills.length
      ? `<div class="st-skill-chosen-head"><strong>已选技能</strong><span>${skills.length} 个 · 第一个负责主导</span></div>
        <div class="st-skill-chosen-list">${skills.map((skill, index) => `<article class="st-skill-chosen-card">
          <div class="st-skill-chosen-video">${skill.videoUrl ? `<video controls muted playsinline preload="metadata" src="${esc(skill.videoUrl)}"></video>` : "<span>暂无参考视频</span>"}</div>
          <div class="st-skill-chosen-copy"><small>${index === 0 ? "主导 · " : ""}${esc(skill.breadcrumb)}</small><strong>${esc(skill.title)}</strong>${skill.referenceName ? `<p>${esc(skill.referenceName)}</p>` : ""}</div>
        </article>`).join("")}</div>`
      : '<div class="st-skill-chosen-empty"><strong>自由生成</strong><p>根据单元文稿、已保存的理解和素材设计画面。</p></div>')
      + `<button type="button" class="st-skill-open" data-open-skill-library>${skills.length ? "更换 / 挑选更多技能" : "＋ 打开原子技能视频库"}</button>`;
    if (root.__html === html) return;
    root.__html = html;
    root.innerHTML = html;
  }

  A.focusUnitSkills = () => {
    const app = appState();
    if (app) app.previewMode = "skills";
    A.setLeftTab("preview");
    const render = global("renderPreview");
    if (render && typeof currentUnit === "function") render(currentUnit()); // eslint-disable-line no-undef
  };

  A.onPreviewShown = () => {
    const render = global("renderPreview");
    if (render && typeof currentUnit === "function") render(currentUnit()); // eslint-disable-line no-undef
  };

  A.renderSkillHead = () => {
    const head = skillHost?.querySelector("#stTemplateHead");
    const foot = skillHost?.querySelector("#stTemplateFoot");
    if (!head || !S.load) return;
    const unitId = A.currentUnitId();
    const unit = S.load.units.find((entry) => entry.unitId === unitId);
    const span = S.doc ? C.unitSpans(S.doc).get(unitId) : null;
    const status = A.unitStatus(unitId);
    for (const select of skillHost.querySelectorAll(".st-unit-run-config select")) {
      select.disabled = !select.value || status.key === "running";
    }
    const html = unit
      ? `<div><span>当前单元</span><strong><b>${String(unit.order).padStart(2, "0")}</b>${esc(unit.title)}</strong><small>${span ? `成片 ${C.formatTimecode(span.start, S.doc.canvas.fps)} – ${C.formatTimecode(span.end, S.doc.canvas.fps)}` : "这个单元已从主轨剪掉"}</small></div><em class="state-${esc(status.key)}">${esc(status.label)}</em>`
      : "<div><span>技能阅览</span><strong>点击时间线上的口播片段选择单元</strong></div>";
    if (head.__html !== html) { head.innerHTML = html; head.__html = html; }
    renderChosenSkills();
    const stopButton = document.querySelector("#stopUnitRenderBtn");
    const runButton = stopButton && !stopButton.hidden ? stopButton : document.querySelector("#runUnitRenderBtn");
    const resetButton = document.querySelector("#resetUnitRenderBtn");
    const statusText = document.querySelector("#unitRenderStatus")?.textContent || "";
    const footHtml = `<p>${esc(statusText)}</p>
      <div class="st-render-actions"><button type="button" class="st-primary" data-run-unit-render ${!runButton || runButton.disabled ? "disabled" : ""}>${esc(runButton?.textContent || "分析并制作动画")}</button>${resetButton && !resetButton.hidden ? `<button type="button" data-reset-unit-render ${resetButton.disabled ? "disabled" : ""}>重置渲染</button>` : ""}</div>`;
    if (foot.__html !== footHtml) {
      foot.innerHTML = footHtml;
      foot.__html = footHtml;
      foot.querySelector("[data-reset-unit-render]")?.addEventListener("click", () => resetButton.click());
      foot.querySelector("[data-run-unit-render]")?.addEventListener("click", () => {
        if (runButton && !runButton.hidden && !runButton.disabled) runButton.click();
        setTimeout(() => A.renderSkillHead(), 400);
      });
    }
  };

  function releaseSkillHost() {
    pauseChosenVideos();
    window.unitSkillPicker?.close?.();
    skillHost?.remove();
    const body = previewBody();
    if (body) body.hidden = false;
  }

  // ---------- 嵌入式指导画布 ----------

  const dock = { placeholder: null, docked: false, reopenTimer: 0 };
  const canvasDialog = () => document.querySelector(".guidance-canvas-dialog");
  const canvasLayer = () => document.querySelector("#guidanceCanvasModalLayer");
  const canvasState = () => (typeof guidanceCanvasState === "function" ? guidanceCanvasState() : null); // eslint-disable-line no-undef

  function dockCanvas() {
    const dialog = canvasDialog();
    const host = pane("stCanvasHost");
    if (!dialog || !host || dock.docked) return Boolean(dock.docked);
    if (!dock.placeholder) {
      dock.placeholder = document.createComment("studio-canvas");
      dialog.before(dock.placeholder);
    }
    host.querySelector(".st-empty")?.remove();
    host.append(dialog);
    dialog.classList.add("st-inline-canvas");
    dock.docked = true;
    canvasLayer().hidden = true;
    return true;
  }

  function undockCanvas() {
    if (!dock.docked) return;
    const dialog = canvasDialog();
    dialog?.classList.remove("st-inline-canvas");
    if (dock.placeholder?.isConnected) dock.placeholder.replaceWith(dialog);
    dock.placeholder = null;
    dock.docked = false;
  }

  function openCanvas() {
    const open = global("openProjectGuidanceCanvas");
    if (open) open();
  }

  A.canvasInline = () => S.active && dock.docked;

  A.canvasKeysBlocked = (event) => {
    if (!A.canvasInline()) return false;
    const dialog = canvasDialog();
    if (!dialog) return false;
    return !(dialog.contains(event.target) || dialog.contains(document.activeElement));
  };

  A.showCanvasPane = () => {
    if (!S.active || !dockCanvas()) return;
    const current = canvasState();
    const projectId = typeof currentProject === "function" ? currentProject()?.id : ""; // eslint-disable-line no-undef
    if (!current?.open || current.projectId !== projectId || (current.unitId !== A.currentUnitId() && !current.dirty)) openCanvas();
    else requestAnimationFrame(() => global("renderGuidanceCanvas")?.());
  };

  A.onCanvasUnitChanged = () => {
    if (!A.canvasInline() || S.leftTab !== "canvas" || S.playing) return;
    clearTimeout(dock.reopenTimer);
    dock.reopenTimer = setTimeout(() => {
      const current = canvasState();
      if (A.canvasInline() && S.leftTab === "canvas" && !S.playing && current?.open && !current.dirty && !current.saving && current.unitId !== A.currentUnitId()) openCanvas();
    }, 500);
  };

  A.onCanvasClosed = () => {
    if (S.active && S.leftTab === "canvas") requestAnimationFrame(() => A.showCanvasPane());
  };

  function popupCanvas() {
    const current = canvasState();
    undockCanvas();
    if (!current?.open) { openCanvas(); return; }
    canvasLayer().hidden = false;
    requestAnimationFrame(() => global("renderGuidanceCanvas")?.());
  }

  async function releaseCanvas() {
    const wasDocked = dock.docked;
    undockCanvas();
    if (!wasDocked) return;
    const current = canvasState();
    if (!current?.open) return;
    if (current.dirty && !current.saving && !current.loading) await global("saveGuidanceCanvas")?.();
    if (canvasState()?.dirty) {
      canvasLayer().hidden = false;
      A.toast("指导画布还有未保存的改动，已改为弹窗显示，请保存或关闭");
      return;
    }
    global("releaseProjectGuidanceCanvas")?.();
  }

  // ---------- 进入 / 离开剪辑工作台 ----------

  A.onStudioEnter = () => {
    bindResourcePane();
    bindTextPane();
    A.root.querySelector("#stCanvasPopupBtn").onclick = popupCanvas;
    ensureSkillHost();
    const app = appState();
    if (app?.previewMode === "skills") A.onPreviewMode("skills");
    if (["resources", "text"].includes(S.leftTab)) A.loadLibrary();
  };

  A.onStudioLeave = () => {
    stopAudioPreview();
    releaseCanvas();
    releaseSkillHost();
  };

  const baseSelectionChanged = A.onSelectionChanged;
  A.onSelectionChanged = () => {
    baseSelectionChanged();
    if (S.leftTab === "text") A.renderTextPane();
  };
})();
