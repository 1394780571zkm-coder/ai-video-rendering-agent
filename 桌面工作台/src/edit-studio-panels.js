// 剪辑工作台 · 文字片段、右侧参数面板、导出与说明弹窗。
(() => {
  "use strict";
  const Studio = window.Studio;
  const C = Studio;
  const S = Studio.S;
  const V = Studio.view;
  const A = Studio.app;
  const esc = C.escape;
  const pad2 = (value) => String(value).padStart(2, "0");
  let liveSnapshot = null;

  const project = () => (typeof currentProject === "function" ? currentProject() : null); // eslint-disable-line no-undef
  const rendererUnit = (unitId) => project()?.units?.find((unit) => unit.id === unitId) || null;
  const pane = (id) => A.root?.querySelector(`#${id}`);

  // ---------- 文本 ----------
  // 字体浏览在 edit-studio-library.js；这里只负责把文字片段放上时间线。

  A.addText = ({ font = null, time = null, content = "" } = {}) => {
    if (!S.doc) return;
    const chosen = font || A.defaultTextFont?.() || C.DEFAULT_FONT;
    const clip = C.textClip(time ?? S.time, "default", { font: chosen, content: content || "输入文字" });
    A.commit("添加文本", () => C.placeOnTrack(S.doc, clip, null));
    A.select([clip.id], clip.id);
    A.focusInspectorSection("text");
  };

  function applyEffectToText(text, effectId) {
    const preset = (C.CAPTION_EFFECTS || []).find((item) => item.id === effectId);
    if (!preset || !text) return;
    Object.assign(text, {
      effectPreset: preset.id,
      color: preset.color,
      subColor: preset.subColor,
      strokeColor: preset.strokeColor,
      strokeWidth: preset.strokeWidth,
      bold: preset.bold,
      background: preset.background,
      shadowBlur: preset.shadowBlur,
      shadowColor: preset.shadowColor,
      shadowOffsetY: preset.shadowOffsetY,
      accentBar: preset.accentBar,
    });
  }

  A.generateCaptions = (scope = "all", options = null) => {
    if (!S.doc || !S.load) return;
    const unitId = A.currentUnitId();
    const opts = options || {};
    const bilingual = Boolean(opts.bilingual);
    const font = opts.font || A.defaultTextFont?.() || C.DEFAULT_FONT;

    // 优先使用项目内已精校的中英双语时间轴（全部范围且开启双语时），否则按逐字时间断句并匹配双语
    let phrases = [];
    const srtCues = Array.isArray(S.load.bilingualCues) ? S.load.bilingualCues : [];
    const spanMap = C.unitSpans(S.doc);
    const unitSpan = spanMap.get(unitId);

    if (bilingual && srtCues.length) {
      phrases = srtCues
        .filter((cue) => scope !== "unit" || !unitSpan || (cue.end > unitSpan.start && cue.start < unitSpan.end))
        .map((cue) => ({
          unitId: scope === "unit" ? unitId : "",
          start: cue.start,
          end: Math.max(cue.start + 300, cue.end),
          text: cue.zh,
          subText: cue.en,
        }));
    } else {
      phrases = C.captionPhrases(S.load, V.mapped());
      if (scope === "unit") phrases = phrases.filter((phrase) => phrase.unitId === unitId);
      if (bilingual && srtCues.length) {
        phrases = phrases.map((phrase) => {
          const mid = (phrase.start + phrase.end) / 2;
          const match = srtCues.find((c) => mid >= c.start - 200 && mid <= c.end + 200);
          return { ...phrase, subText: match?.en || "" };
        });
      }
    }
    if (!phrases.length) return A.toast("没有可生成字幕的逐字时间（该单元可能已被剪掉）");

    A.commit("生成字幕轨", () => {
      const replaceExisting = opts.replaceExisting !== false;
      if (replaceExisting) {
        S.doc.tracks = S.doc.tracks.filter((t) => !(t.type === "text" && t.name === "字幕"));
      }
      const track = C.makeTrack("text", "字幕");
      for (const phrase of phrases) {
        const clip = C.textClip(phrase.start, "subtitle", {
          content: phrase.text,
          subContent: bilingual ? (phrase.subText || "") : "",
          bilingual,
          durationMs: Math.max(300, phrase.end - phrase.start),
          font,
          fontSize: opts.fontSize,
          subFontSize: opts.subFontSize,
          color: opts.color,
          subColor: opts.subColor,
          strokeColor: opts.strokeColor,
          strokeWidth: opts.strokeWidth,
          bold: opts.bold,
          background: opts.background,
          shadowBlur: opts.shadowBlur,
          shadowColor: opts.shadowColor,
          shadowOffsetY: opts.shadowOffsetY,
          accentBar: opts.accentBar,
          effectPreset: opts.effectPreset,
          x: opts.x ?? 0,
          y: opts.y ?? 420,
        });
        clip.unitId = phrase.unitId || "";
        clip.role = "caption";
        track.clips.push(clip);
      }
      S.doc.tracks.unshift(track);
      C.sortTracks(S.doc);
      C.resolveOverlaps(S.doc);
    });
    A.toast(`已生成 ${phrases.length} 条${bilingual ? "中英双语" : ""}字幕到独立「字幕」轨（可单选或框选批量调整）`);
  };

  // ---------- 字幕添加弹窗（本地字体阅览 + 效果模板「欢迎来到我的频道」+ 中英双语 + 位置/颜色） ----------

  const CAPTION_SAMPLE_ZH = "欢迎来到我的频道";
  const CAPTION_SAMPLE_EN = "Welcome to my channel";

  A.openCaptionModal = async (defaultScope = "all") => {
    if (!S.doc || !S.load) return A.toast("请先打开剪辑项目");
    await A.loadLibrary?.();
    const fontList = A.fontItems ? A.fontItems() : [{ ...C.DEFAULT_FONT, system: true, cssFamily: C.DEFAULT_FONT.family, ref: { ...C.DEFAULT_FONT } }];
    const effects = C.CAPTION_EFFECTS || [];
    const defaultEffect = effects[0] || {
      id: "editorial_outline", color: "#f8f6f0", subColor: "#dcd8ce", strokeColor: "#121418",
      strokeWidth: 4, bold: true, background: "", shadowBlur: 10, shadowColor: "rgba(0,0,0,0.65)", shadowOffsetY: 3, accentBar: "",
    };
    const canvas = S.doc.canvas || { width: 1920, height: 1080 };
    const cfg = {
      scope: defaultScope,
      fontId: fontList[0]?.id || C.DEFAULT_FONT.id,
      font: fontList[0]?.ref || { ...C.DEFAULT_FONT },
      effectPreset: defaultEffect.id,
      bilingual: Boolean(S.load.bilingualCues?.length),
      fontSize: 52,
      subFontSize: 26,
      color: defaultEffect.color,
      subColor: defaultEffect.subColor,
      strokeColor: defaultEffect.strokeColor,
      strokeWidth: defaultEffect.strokeWidth,
      bold: defaultEffect.bold,
      background: defaultEffect.background,
      shadowBlur: defaultEffect.shadowBlur,
      shadowColor: defaultEffect.shadowColor,
      shadowOffsetY: defaultEffect.shadowOffsetY,
      accentBar: defaultEffect.accentBar,
      x: 0,
      y: Math.round(canvas.height * 0.39),
      replaceExisting: true,
      query: "",
    };

    const backdrop = document.createElement("div");
    backdrop.className = "st-modal-backdrop st-cap-modal-backdrop";
    backdrop.innerHTML = `<div class="st-modal st-cap-modal">
      <header>
        <div><strong>添加字幕轨 · 字体与样式配置</strong><span class="st-cap-sub">预览模板：「${CAPTION_SAMPLE_ZH}」· 生成后可在时间线单独或框选批量调整</span></div>
        <button type="button" data-close>✕</button>
      </header>
      <div class="st-cap-preview-stage">
        <div class="st-cap-preview-frame" data-preview-frame>
          <span class="st-cap-safe-tag">16:9 实时效果阅览</span>
          <img data-preview-img alt="字幕实时预览" />
        </div>
      </div>
      <div class="st-cap-body">
        <div class="st-cap-col-fonts">
          <div class="st-cap-col-head">
            <strong>1. 选择本地字体</strong>
            <input type="search" data-font-search placeholder="搜索工具包字体…" />
          </div>
          <div class="st-cap-font-grid" data-font-grid></div>
        </div>
        <div class="st-cap-col-opts">
          <div class="st-cap-col-head"><strong>2. 字体效果模板（点击即刻应用）</strong></div>
          <div class="st-cap-effects" data-effects-grid>
            ${effects.map((ef) => `<button type="button" class="st-cap-effect-card${ef.id === cfg.effectPreset ? " active" : ""}" data-effect-id="${esc(ef.id)}">
              <div class="st-cap-effect-sample" data-effect-thumb="${esc(ef.id)}">${CAPTION_SAMPLE_ZH}</div>
              <span><b>${esc(ef.name)}</b><em>${esc(ef.desc)}</em></span>
            </button>`).join("")}
          </div>
          <div class="st-cap-col-head" style="margin-top:10px"><strong>3. 双语、位置与颜色调节</strong></div>
          <div class="st-cap-controls">
            <label class="st-field"><span>生成范围</span>
              <select data-cap-field="scope">
                <option value="all" ${cfg.scope === "all" ? "selected" : ""}>全片所有单元</option>
                <option value="unit" ${cfg.scope === "unit" ? "selected" : ""}>仅当前单元</option>
              </select>
            </label>
            <label class="st-field st-cap-check-row">
              <input type="checkbox" data-cap-check="bilingual" ${cfg.bilingual ? "checked" : ""} />
              <span>启用中英双语字幕${S.load.bilingualCues?.length ? `（已检测到 ${S.load.bilingualCues.length} 条精校双语）` : "（双语模式）"}</span>
            </label>
            <label class="st-field st-cap-check-row">
              <input type="checkbox" data-cap-check="replaceExisting" checked />
              <span>替换现有「字幕」轨（取消勾选则新建一条字幕轨）</span>
            </label>
            <label class="st-field"><span>中文字号</span><input type="range" data-cap-num="fontSize" min="20" max="140" value="${cfg.fontSize}" /><input type="number" data-cap-num="fontSize" min="20" max="140" value="${cfg.fontSize}" /><i>px</i></label>
            <label class="st-field"><span>英文字号</span><input type="range" data-cap-num="subFontSize" min="12" max="80" value="${cfg.subFontSize}" /><input type="number" data-cap-num="subFontSize" min="12" max="80" value="${cfg.subFontSize}" /><i>px</i></label>
            <label class="st-field"><span>上下位置 Y</span><input type="range" data-cap-num="y" min="${-Math.round(canvas.height / 2)}" max="${Math.round(canvas.height / 2)}" value="${cfg.y}" /><input type="number" data-cap-num="y" value="${cfg.y}" /><i>px</i></label>
            <label class="st-field"><span>左右位置 X</span><input type="range" data-cap-num="x" min="${-Math.round(canvas.width / 2)}" max="${Math.round(canvas.width / 2)}" value="${cfg.x}" /><input type="number" data-cap-num="x" value="${cfg.x}" /><i>px</i></label>
            <label class="st-field"><span>描边粗细</span><input type="range" data-cap-num="strokeWidth" min="0" max="20" value="${cfg.strokeWidth}" /><input type="number" data-cap-num="strokeWidth" min="0" max="20" value="${cfg.strokeWidth}" /><i>px</i></label>
            <label class="st-field st-cap-colors">
              <span>中文颜色</span><input type="color" data-cap-color="color" value="${esc(cfg.color)}" />
              <span>英文颜色</span><input type="color" data-cap-color="subColor" value="${esc(cfg.subColor)}" />
              <span>描边颜色</span><input type="color" data-cap-color="strokeColor" value="${esc(cfg.strokeColor)}" />
            </label>
          </div>
        </div>
      </div>
      <footer>
        <button type="button" data-close>取消</button>
        <button type="button" class="st-primary" data-confirm-captions>确定并添加到「字幕」轨</button>
      </footer>
    </div>`;

    const fontGrid = backdrop.querySelector("[data-font-grid]");
    const previewImg = backdrop.querySelector("[data-preview-img]");
    const previewFrame = backdrop.querySelector("[data-preview-frame]");

    function renderFontGrid() {
      const q = cfg.query.trim().toLowerCase();
      const filtered = fontList.filter((item) => !q || String(item.name || "").toLowerCase().includes(q));
      fontGrid.innerHTML = filtered.map((item) => {
        const fam = item.system ? '"Microsoft YaHei", sans-serif' : `"${item.cssFamily}", "Microsoft YaHei", sans-serif`;
        return `<button type="button" class="st-cap-font-card${item.id === cfg.fontId ? " active" : ""}" data-font-pick="${esc(item.id)}">
          <div class="st-cap-font-preview" style="font-family:${esc(fam)};font-weight:${item.defaultWeight || 500}">${CAPTION_SAMPLE_ZH}</div>
          <div class="st-cap-font-name"><strong>${esc(item.name)}</strong>${item.system ? "<em>系统</em>" : "<em>本地</em>"}</div>
        </button>`;
      }).join("") || '<p class="st-empty">未找到匹配字体</p>';
      filtered.slice(0, 24).forEach((item) => { if (!item.system) A.ensureFontLoaded?.(item.id).then(updatePreview); });
    }

    function updateEffectThumbs() {
      const fam = cfg.font?.family && cfg.font.family !== C.DEFAULT_FONT.family ? `"${cfg.font.family}", "Microsoft YaHei", sans-serif` : '"Microsoft YaHei", sans-serif';
      for (const el of backdrop.querySelectorAll("[data-effect-thumb]")) {
        const ef = effects.find((item) => item.id === el.dataset.effectThumb);
        if (!ef) continue;
        el.style.fontFamily = fam;
        el.style.color = ef.color;
        el.style.background = ef.background || "transparent";
        el.style.borderLeft = ef.accentBar ? `4px solid ${ef.accentBar}` : "none";
        el.style.textShadow = ef.strokeWidth ? `0 0 ${ef.strokeWidth}px ${ef.strokeColor}, 0 2px 6px rgba(0,0,0,0.75)` : (ef.shadowBlur ? `0 2px ${ef.shadowBlur}px ${ef.shadowColor}` : "none");
      }
    }

    function updatePreview() {
      const mockClip = C.textClip(0, "subtitle", {
        content: CAPTION_SAMPLE_ZH,
        subContent: cfg.bilingual ? CAPTION_SAMPLE_EN : "",
        bilingual: cfg.bilingual,
        font: cfg.font,
        fontSize: cfg.fontSize,
        subFontSize: cfg.subFontSize,
        color: cfg.color,
        subColor: cfg.subColor,
        strokeColor: cfg.strokeColor,
        strokeWidth: cfg.strokeWidth,
        bold: cfg.bold,
        background: cfg.background,
        shadowBlur: cfg.shadowBlur,
        shadowColor: cfg.shadowColor,
        shadowOffsetY: cfg.shadowOffsetY,
        accentBar: cfg.accentBar,
        effectPreset: cfg.effectPreset,
        x: cfg.x,
        y: cfg.y,
      });
      const raster = A.textRaster(mockClip, 1);
      previewImg.src = raster.url;
      const fw = previewFrame.clientWidth || 640;
      const fh = previewFrame.clientHeight || 360;
      const k = fw / canvas.width;
      previewImg.style.width = `${Math.round(raster.width * k)}px`;
      previewImg.style.height = `${Math.round(raster.height * k)}px`;
      previewImg.style.left = `${Math.round(fw / 2 + cfg.x * k)}px`;
      previewImg.style.top = `${Math.round(fh / 2 + cfg.y * k)}px`;
    }

    backdrop.addEventListener("click", async (event) => {
      if (event.target === backdrop || event.target.closest("[data-close]")) { backdrop.remove(); return; }
      const pick = event.target.closest("[data-font-pick]");
      if (pick) {
        const item = fontList.find((f) => f.id === pick.dataset.fontPick);
        if (item) {
          cfg.fontId = item.id;
          cfg.font = item.ref;
          fontGrid.querySelectorAll(".st-cap-font-card").forEach((el) => el.classList.toggle("active", el.dataset.fontPick === item.id));
          await A.ensureFontLoaded?.(item.id);
          updateEffectThumbs();
          updatePreview();
        }
        return;
      }
      const efBtn = event.target.closest("[data-effect-id]");
      if (efBtn) {
        const ef = effects.find((item) => item.id === efBtn.dataset.effectId);
        if (ef) {
          Object.assign(cfg, {
            effectPreset: ef.id, color: ef.color, subColor: ef.subColor, strokeColor: ef.strokeColor,
            strokeWidth: ef.strokeWidth, bold: ef.bold, background: ef.background,
            shadowBlur: ef.shadowBlur, shadowColor: ef.shadowColor, shadowOffsetY: ef.shadowOffsetY, accentBar: ef.accentBar,
          });
          backdrop.querySelectorAll(".st-cap-effect-card").forEach((el) => el.classList.toggle("active", el.dataset.effectId === ef.id));
          backdrop.querySelector('[data-cap-color="color"]').value = cfg.color;
          backdrop.querySelector('[data-cap-color="subColor"]').value = cfg.subColor;
          backdrop.querySelector('[data-cap-color="strokeColor"]').value = cfg.strokeColor;
          backdrop.querySelectorAll('[data-cap-num="strokeWidth"]').forEach((el) => { el.value = cfg.strokeWidth; });
          updatePreview();
        }
        return;
      }
      if (event.target.closest("[data-confirm-captions]")) {
        await A.ensureFontLoaded?.(cfg.fontId);
        backdrop.remove();
        A.generateCaptions(cfg.scope, cfg);
      }
    });

    backdrop.addEventListener("input", (event) => {
      const target = event.target;
      if (target.matches("[data-font-search]")) { cfg.query = target.value; renderFontGrid(); return; }
      if (target.matches("[data-cap-num]")) {
        const key = target.dataset.capNum;
        const val = Number(target.value);
        if (!Number.isFinite(val)) return;
        cfg[key] = val;
        backdrop.querySelectorAll(`[data-cap-num="${key}"]`).forEach((el) => { if (el !== target) el.value = val; });
        updatePreview();
        return;
      }
      if (target.matches("[data-cap-color]")) {
        cfg[target.dataset.capColor] = target.value;
        updatePreview();
      }
    });

    backdrop.addEventListener("change", (event) => {
      const target = event.target;
      if (target.matches("[data-cap-field='scope']")) { cfg.scope = target.value; return; }
      if (target.matches("[data-cap-check]")) {
        cfg[target.dataset.capCheck] = target.checked;
        updatePreview();
      }
    });

    document.body.append(backdrop);
    renderFontGrid();
    updateEffectThumbs();
    requestAnimationFrame(updatePreview);
  };

  // ---------- 参数面板 ----------

  const slider = (label, field, value, min, max, step = 1, unit = "") => `
    <label class="st-field" data-field-row="${field}"><span>${label}</span>
      <input type="range" data-field="${field}" min="${min}" max="${max}" step="${step}" value="${value}" />
      <input type="number" data-field="${field}" min="${min}" max="${max}" step="${step}" value="${Number(value.toFixed ? value.toFixed(step < 1 ? 2 : 0) : value)}" /><i>${unit}</i>
    </label>`;

  function speedToSlider(speed) { return Math.round(Math.log(speed) / Math.log(10) * 100); }
  function sliderToSpeed(value) { return Math.round(Math.pow(10, value / 100) * 100) / 100; }

  function section(id, title, body, open = true) {
    return `<details class="st-section" data-section="${id}" ${open ? "open" : ""}><summary>${title}</summary><div class="st-section-body">${body}</div></details>`;
  }

  function draftInspector() {
    const doc = S.doc;
    const load = S.load;
    const mapped = V.mapped();
    const removed = load.units.reduce((sum, unit) => sum + unit.characters.length, 0) - mapped.length;
    const mismatched = load.units.filter((unit) => !unit.textMatches);
    return `<div class="st-inspector-title"><strong>草稿参数</strong><span>未选中片段时显示</span></div>
      <dl class="st-draft">
        <dt>草稿名称</dt><dd>${esc(load.projectName)}</dd>
        <dt>保存位置</dt><dd class="path">${esc(load.studioRoot)}</dd>
        <dt>比例</dt><dd>${esc(doc.canvas.ratio || "16:9")}（${doc.canvas.width}×${doc.canvas.height}）</dd>
        <dt>帧率</dt><dd><select data-doc-field="fps">${[24, 25, 30, 50, 60].map((fps) => `<option value="${fps}" ${doc.canvas.fps === fps ? "selected" : ""}>${fps}.00 帧/秒</option>`).join("")}</select></dd>
        <dt>预览模式</dt><dd>${doc.settings.previewMode === "performance" ? "性能优先（代理）" : "画质优先（原片）"}</dd>
        <dt>成片时长</dt><dd>${C.formatTimecode(C.timelineDuration(doc), doc.canvas.fps)}</dd>
        <dt>口播单元</dt><dd>${load.units.length} 个</dd>
        <dt>逐字卡点</dt><dd>${mapped.length} 字${removed > 0 ? ` · 已剪掉 ${removed} 字` : ""}</dd>
      </dl>
      ${mismatched.length ? `<p class="st-warn">${mismatched.map((unit) => pad2(unit.order)).join("、")} 单元的文稿在对齐后被修改过，逐字卡点仍按导入时的口播。需要时请在「作」页重新导入口播对齐。</p>` : ""}
      <p class="st-note">每次修改都会自动保存剪辑工程，并同步写出 <code>剪辑工作台/时间线.json</code>：其中记录每个字、每张图、每段视频在成片中的毫秒时间，智能助手制作时直接读取卡点，不需要你逐字核对。</p>
      <div class="st-inline-actions"><button type="button" data-inspector-action="openFolder">打开剪辑工程文件夹</button><button type="button" data-inspector-action="revealTimeline">定位时间线文件</button></div>`;
  }

  function unitSection(clip) {
    const unit = S.load.units.find((entry) => entry.unitId === clip.unitId);
    if (!unit) return "";
    const span = C.unitSpans(S.doc).get(unit.unitId);
    const status = A.unitStatus(unit.unitId);
    return section("unit", `单元 ${pad2(unit.order)}`, `
      <p class="st-unit-text">${esc(unit.alignedText || unit.narration)}</p>
      <dl class="st-draft compact">
        <dt>成片位置</dt><dd>${span ? `${C.formatTimecode(span.start, S.doc.canvas.fps)} – ${C.formatTimecode(span.end, S.doc.canvas.fps)}` : "—"}</dd>
        <dt>动画状态</dt><dd>${esc(status.label)}</dd>
      </dl>
      ${unit.textMatches ? "" : '<p class="st-warn">文稿在口播对齐后被修改过，逐字卡点仍按导入时的口播。</p>'}`);
  }

  function clipInspector(found) {
    const { clip, track } = found;
    const source = clip.sourceId ? S.doc.sources[clip.sourceId] : null;
    const kind = clip.type === "text" ? "text" : source?.kind || clip.kind;
    const t = clip.transform;
    const visual = ["video", "image", "text"].includes(kind) && track.type !== "audio";
    const timed = kind === "video" || kind === "audio";
    const fps = S.doc.canvas.fps;
    const kindLabel = { video: "视频", image: "图片", audio: "音频", text: "文本" }[kind] || "片段";
    let html = `<div class="st-inspector-title"><strong>${esc(clip.type === "text" ? clip.text?.content || "文本" : clip.name)}</strong><span>${track.type === "main" ? "口播主轨" : track.name} · ${kindLabel}${track.locked ? " · 已锁定" : ""}</span></div>
      <dl class="st-draft compact"><dt>成片时间</dt><dd>${C.formatTimecode(clip.start, fps)} → ${C.formatTimecode(C.clipEnd(clip), fps)}</dd><dt>时长</dt><dd>${(C.clipDuration(clip) / 1000).toFixed(2)} 秒</dd>${timed ? `<dt>源素材</dt><dd>${C.formatTimecode(clip.in, fps)} → ${C.formatTimecode(clip.out, fps)}</dd>` : ""}</dl>`;
    if (clip.unitId) html += unitSection(clip);
    if (kind === "text") {
      const text = clip.text;
      const effects = C.CAPTION_EFFECTS || [];
      html += section("text", "字幕 / 文本", `
        <textarea data-text-field="content" rows="2" placeholder="中文字幕内容">${esc(text.content)}</textarea>
        <label class="st-field"><span>中英双语</span><input type="checkbox" data-text-check="bilingual" ${text.bilingual ? "checked" : ""} /></label>
        ${text.bilingual ? `<textarea data-text-field="subContent" rows="2" placeholder="英文副字幕内容">${esc(text.subContent || "")}</textarea>` : ""}
        <label class="st-field st-font-field"><span>字体</span><select data-text-font>${(A.fontOptions?.() || [C.DEFAULT_FONT]).map((font) => `<option value="${esc(font.id)}" ${(text.fontId || C.DEFAULT_FONT.id) === font.id ? "selected" : ""}>${esc(font.name)}</option>`).join("")}</select></label>
        <label class="st-field st-font-field"><span>效果模板</span><select data-text-effect><option value="">自定义</option>${effects.map((ef) => `<option value="${esc(ef.id)}" ${text.effectPreset === ef.id ? "selected" : ""}>${esc(ef.name)}</option>`).join("")}</select></label>
        ${slider("字号", "text.fontSize", text.fontSize, 12, 300)}
        ${text.bilingual ? slider("英文字号", "text.subFontSize", text.subFontSize || Math.round(text.fontSize * 0.5), 10, 160) : ""}
        <label class="st-field"><span>颜色</span><input type="color" data-text-field="color" value="${esc(text.color)}" />${text.bilingual ? `<span>英文色</span><input type="color" data-text-field="subColor" value="${esc(text.subColor || "#dcd8ce")}" />` : ""}<span>描边</span><input type="color" data-text-field="strokeColor" value="${esc(text.strokeColor)}" /></label>
        ${slider("描边粗细", "text.strokeWidth", text.strokeWidth, 0, 30)}
        <label class="st-field"><span>样式</span><button type="button" data-text-toggle="bold" class="${text.bold ? "active" : ""}">加粗</button><button type="button" data-text-toggle="background" class="${text.background ? "active" : ""}">底色</button>${text.background ? `<input type="color" data-text-field="background" value="${esc(/^#/.test(text.background) ? text.background : "#000000")}" />` : ""}</label>`);
    }
    if (visual) {
      html += section("color", "调色", [["亮度", "brightness"], ["对比度", "contrast"], ["饱和度", "saturation"], ["色相", "hue"]].map(([label, field]) => slider(label, `color.${field}`, clip.color[field] || 0, -100, 100)).join(""), false);
      if (clip.role === "unit-animation") html += '<div class="st-inline-actions"><button type="button" data-inspector-action="editComposition">编辑动画内部元素</button><button type="button" data-inspector-action="applyComposition">重新渲染并替换片段</button></div>';
      html += section("transform", "画面", `
        ${slider("缩放", "transform.scale", Math.round(t.scale * 100), 1, 500, 1, "%")}
        ${slider("位置 X", "transform.x", Math.round(t.x), -S.doc.canvas.width, S.doc.canvas.width)}
        ${slider("位置 Y", "transform.y", Math.round(t.y), -S.doc.canvas.height, S.doc.canvas.height)}
        ${slider("旋转", "transform.rotation", Math.round(t.rotation), -180, 180, 1, "°")}
        ${slider("不透明度", "transform.opacity", Math.round(t.opacity * 100), 0, 100, 1, "%")}
        <div class="st-inline-actions"><button type="button" data-inspector-action="center">居中</button><button type="button" data-inspector-action="fill">铺满画面</button><button type="button" data-inspector-action="resetTransform">重置</button></div>
        <p class="st-hint">也可以直接在播放器里拖动元素、拖四角缩放、拖顶部圆点旋转；靠近中线会自动吸附，按住 Alt 关闭吸附。</p>`);
    }
    if (timed) {
      html += section("speed", "变速", `
        <label class="st-field"><span>倍速</span><input type="range" data-speed-slider min="-100" max="100" step="1" value="${speedToSlider(clip.speed)}" /><input type="number" data-field="speed" min="0.1" max="10" step="0.05" value="${clip.speed}" /><i>x</i></label>
        <div class="st-chip-row">${[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((value) => `<button type="button" data-speed="${value}" class="${Math.abs(clip.speed - value) < 0.001 ? "active" : ""}">${value}x</button>`).join("")}</div>
        <p class="st-hint">${track.type === "main" ? "口播主轨变速后，后面的片段自动前移/后移；开启联动时，上方元素会跟着它们所在的字一起移动。" : "变速会改变片段在成片里的时长。"}</p>`);
      html += section("audio", "音频", `
        ${slider("音量", "volume", Math.round((clip.volume ?? 1) * 100), 0, 100, 1, "%")}
        <label class="st-field"><span>静音</span><input type="checkbox" data-clip-flag="muted" ${clip.muted ? "checked" : ""} /></label>`, clip.role !== "unit-animation");
    }
    html += `<div class="st-inline-actions st-danger-row"><button type="button" data-inspector-action="split">在播放头分割</button><button type="button" class="danger" data-inspector-action="delete">删除</button></div>`;
    return html;
  }

  A.renderInspector = () => {
    const root = A.refs?.inspector;
    if (!root || !S.doc || !S.load) return;
    if (root.contains(document.activeElement) && document.activeElement.matches("input,textarea") && liveSnapshot) return;
    const openSections = new Map([...root.querySelectorAll("details[data-section]")].map((element) => [element.dataset.section, element.open]));
    let html;
    if (!S.selection.size) html = draftInspector();
    else if (S.selection.size > 1) {
      const group = A.selectedGroup();
      const canCombine = C.combinableClips(S.doc, S.selection).length > 0;
      const action = group && !C.mainTrack(S.doc).locked
        ? '<button type="button" data-inspector-action="ungroup">解除组合</button>'
        : canCombine ? '<button type="button" data-inspector-action="combine">组合</button>' : "";
      const selectedTexts = [...S.selection].map((id) => C.findClip(S.doc, id)).filter((entry) => entry?.clip.type === "text" && !entry.track.locked);
      html = `<div class="st-inspector-title"><strong>${group ? "组合" : "已选中"} ${S.selection.size} 个片段</strong><span>${selectedTexts.length ? `包含 ${selectedTexts.length} 条字幕/文字，可直接批量调节` : (group ? "拖动可调整整个组合的顺序" : "")}</span></div>`;
      if (selectedTexts.length) {
        const sample = selectedTexts[0].clip;
        const text = sample.text;
        const t = sample.transform;
        const effects = C.CAPTION_EFFECTS || [];
        html += section("batchText", `批量调整 ${selectedTexts.length} 条字幕`, `
          <label class="st-field st-font-field"><span>批量换字体</span><select data-batch-font>${(A.fontOptions?.() || [C.DEFAULT_FONT]).map((font) => `<option value="${esc(font.id)}" ${(text.fontId || C.DEFAULT_FONT.id) === font.id ? "selected" : ""}>${esc(font.name)}</option>`).join("")}</select></label>
          <label class="st-field st-font-field"><span>批量换效果</span><select data-batch-effect><option value="">保持各自效果</option>${effects.map((ef) => `<option value="${esc(ef.id)}" ${text.effectPreset === ef.id ? "selected" : ""}>${esc(ef.name)}</option>`).join("")}</select></label>
          <label class="st-field"><span>中英双语</span><input type="checkbox" data-batch-check="bilingual" ${text.bilingual ? "checked" : ""} /></label>
          ${slider("中文字号", "batch.text.fontSize", text.fontSize, 12, 300)}
          ${slider("英文字号", "batch.text.subFontSize", text.subFontSize || Math.round(text.fontSize * 0.5), 10, 160)}
          <label class="st-field"><span>颜色</span><input type="color" data-batch-text="color" value="${esc(text.color)}" /><span>英文色</span><input type="color" data-batch-text="subColor" value="${esc(text.subColor || "#dcd8ce")}" /><span>描边</span><input type="color" data-batch-text="strokeColor" value="${esc(text.strokeColor)}" /></label>
          ${slider("描边粗细", "batch.text.strokeWidth", text.strokeWidth, 0, 30)}
          <label class="st-field"><span>样式</span><button type="button" data-batch-toggle="bold" class="${text.bold ? "active" : ""}">加粗</button><button type="button" data-batch-toggle="background" class="${text.background ? "active" : ""}">底色</button></label>`);
        html += section("batchTransform", `批量位置与缩放（${selectedTexts.length} 条）`, `
          ${slider("缩放", "batch.transform.scale", Math.round(t.scale * 100), 1, 500, 1, "%")}
          ${slider("位置 X", "batch.transform.x", Math.round(t.x), -S.doc.canvas.width, S.doc.canvas.width)}
          ${slider("位置 Y", "batch.transform.y", Math.round(t.y), -S.doc.canvas.height, S.doc.canvas.height)}
          ${slider("不透明度", "batch.transform.opacity", Math.round(t.opacity * 100), 0, 100, 1, "%")}`);
      }
      html += `<div class="st-inline-actions">${action}<button type="button" class="danger" data-inspector-action="delete">${group ? "删除组合" : "全部删除"}</button></div>`;
    }
    else {
      const found = C.findClip(S.doc, S.primaryId || [...S.selection][0]);
      html = found ? clipInspector(found) : draftInspector();
    }
    root.innerHTML = html;
    for (const element of root.querySelectorAll("details[data-section]")) if (openSections.has(element.dataset.section)) element.open = openSections.get(element.dataset.section);
  };

  A.syncInspectorValues = () => {
    const root = A.refs?.inspector;
    const found = S.primaryId ? C.findClip(S.doc, S.primaryId) : null;
    if (!root || !found) return;
    const t = found.clip.transform;
    const values = { "transform.scale": Math.round(t.scale * 100), "transform.x": Math.round(t.x), "transform.y": Math.round(t.y), "transform.rotation": Math.round(t.rotation), "transform.opacity": Math.round(t.opacity * 100) };
    for (const [field, value] of Object.entries(values)) for (const input of root.querySelectorAll(`[data-field="${field}"]`)) if (document.activeElement !== input) input.value = value;
  };

  A.focusInspectorSection = (id) => {
    requestAnimationFrame(() => {
      const element = A.refs?.inspector.querySelector(`details[data-section="${id}"]`);
      if (!element) return;
      element.open = true;
      element.scrollIntoView({ block: "nearest", behavior: "smooth" });
      element.querySelector("textarea, input")?.focus();
    });
  };

  function primary() {
    return S.primaryId ? C.findClip(S.doc, S.primaryId) : null;
  }

  function beginLive() {
    if (!liveSnapshot) liveSnapshot = C.snapshot(S.doc);
  }

  function endLive(label) {
    if (!liveSnapshot) return;
    const before = liveSnapshot;
    liveSnapshot = null;
    A.commitGesture(before, label);
  }

  function applyField(clip, field, raw) {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    if (field === "transform.scale") clip.transform.scale = C.clamp(value / 100, 0.01, 20);
    else if (field === "transform.opacity") clip.transform.opacity = C.clamp(value / 100, 0, 1);
    else if (field === "transform.x" || field === "transform.y" || field === "transform.rotation") clip.transform[field.split(".")[1]] = value;
    else if (field.startsWith("text.")) clip.text[field.split(".")[1]] = Math.max(0, value);
    else if (field.startsWith("color.")) clip.color[field.split(".")[1]] = C.clamp(value, -100, 100);
    else if (field === "volume") clip.volume = C.clamp(value / 100, 0, 1);
    else if (field === "speed") C.setClipSpeed(S.doc, clip.id, value, S.doc.settings.linkage);
  }

  function selectedEditableTexts() {
    return [...S.selection].map((id) => C.findClip(S.doc, id)).filter((entry) => entry?.clip.type === "text" && !entry.track.locked);
  }

  function bindInspector() {
    const root = A.refs?.inspector;
    if (!root || root.__bound) return;
    root.__bound = true;
    root.addEventListener("input", (event) => {
      const found = primary();
      const target = event.target;
      if (target.matches("[data-field]") && target.dataset.field.startsWith("batch.")) {
        const list = selectedEditableTexts();
        if (!list.length) return;
        beginLive();
        const subField = target.dataset.field.slice(6);
        for (const { clip } of list) applyField(clip, subField, target.value);
        for (const twin of root.querySelectorAll(`[data-field="${target.dataset.field}"]`)) if (twin !== target) twin.value = target.value;
        V.renderFrame();
        return;
      }
      if (target.matches("[data-batch-text]")) {
        const list = selectedEditableTexts();
        if (!list.length) return;
        beginLive();
        for (const { clip } of list) clip.text[target.dataset.batchText] = target.value;
        V.renderFrame();
        return;
      }
      if (target.matches("[data-field]") && found) {
        beginLive();
        applyField(found.clip, target.dataset.field, target.value);
        for (const twin of root.querySelectorAll(`[data-field="${target.dataset.field}"]`)) if (twin !== target) twin.value = target.value;
        if (target.dataset.field === "speed") { S.revision += 1; V.renderTimeline(); }
        if (target.dataset.field.startsWith("text.")) V.renderTimeline();
        V.renderFrame();
      } else if (target.matches("[data-speed-slider]") && found) {
        beginLive();
        const speed = sliderToSpeed(Number(target.value));
        C.setClipSpeed(S.doc, found.clip.id, speed, S.doc.settings.linkage);
        root.querySelector('input[data-field="speed"]').value = speed;
        S.revision += 1;
        V.renderTimeline();
        V.renderFrame();
      } else if (target.matches("[data-text-field]") && found) {
        beginLive();
        found.clip.text[target.dataset.textField] = target.value;
        if (target.dataset.textField === "content") found.clip.name = target.value.split(/\r?\n/)[0] || "文本";
        V.renderTimeline();
        V.renderFrame();
      }
    });
    root.addEventListener("change", (event) => {
      const target = event.target;
      if (target.matches("[data-doc-field='fps']")) {
        A.commit("修改帧率", () => { S.doc.canvas.fps = Number(target.value) || 30; });
        return;
      }
      if (target.matches("[data-batch-font]")) {
        const list = selectedEditableTexts();
        if (list.length) A.applyFontToClips?.(list.map((e) => e.clip.id), target.value);
        return;
      }
      if (target.matches("[data-batch-effect]")) {
        const list = selectedEditableTexts();
        if (list.length && target.value) A.commit("批量套用字幕效果", () => { for (const { clip } of list) applyEffectToText(clip.text, target.value); });
        return;
      }
      if (target.matches("[data-batch-check]")) {
        const list = selectedEditableTexts();
        if (list.length) A.commit("批量切换双语", () => { for (const { clip } of list) clip.text[target.dataset.batchCheck] = target.checked; });
        return;
      }
      if (target.matches("[data-text-font]")) {
        const found = primary();
        if (found) A.applyFontToClips?.([found.clip.id], target.value);
        return;
      }
      if (target.matches("[data-text-effect]")) {
        const found = primary();
        if (found && target.value) A.commit("套用字幕效果", () => applyEffectToText(found.clip.text, target.value));
        return;
      }
      if (target.matches("[data-text-check]")) {
        const found = primary();
        if (found) A.commit("切换双语字幕", () => { found.clip.text[target.dataset.textCheck] = target.checked; });
        return;
      }
      if (target.matches("[data-clip-flag]")) {
        const found = primary();
        if (found) A.commit("静音", () => { found.clip[target.dataset.clipFlag] = target.checked; });
        return;
      }
      if (target.matches("[data-field], [data-speed-slider], [data-text-field], [data-batch-text]")) endLive("调整参数");
    });
    root.addEventListener("focusout", (event) => {
      if (event.target.matches("textarea[data-text-field]")) endLive("修改文字");
    });
    root.addEventListener("click", (event) => {
      const found = primary();
      const batchToggle = event.target.closest("[data-batch-toggle]");
      if (batchToggle) {
        const list = selectedEditableTexts();
        if (!list.length) return;
        A.commit("批量文字样式", () => {
          const mode = batchToggle.dataset.batchToggle;
          const nextOn = mode === "bold" ? !list[0].clip.text.bold : !list[0].clip.text.background;
          for (const { clip } of list) {
            if (mode === "bold") clip.text.bold = nextOn;
            else clip.text.background = nextOn ? "rgba(14,16,22,0.76)" : "";
          }
        });
        return;
      }
      const speed = event.target.closest("[data-speed]");
      if (speed && found) { A.commit("变速", () => C.setClipSpeed(S.doc, found.clip.id, Number(speed.dataset.speed), S.doc.settings.linkage)); return; }
      const toggle = event.target.closest("[data-text-toggle]");
      if (toggle && found) {
        A.commit("文字样式", () => {
          if (toggle.dataset.textToggle === "bold") found.clip.text.bold = !found.clip.text.bold;
          else found.clip.text.background = found.clip.text.background ? "" : "rgba(14,16,22,0.76)";
        });
        return;
      }
      const action = event.target.closest("[data-inspector-action]")?.dataset.inspectorAction;
      if (!action) return;
      if (action === "openFolder") { if (typeof api !== "undefined") api.openPath(S.load.studioRoot); return; } // eslint-disable-line no-undef
      if (action === "revealTimeline") { A.call("reveal", { path: S.load.timelinePath }).catch(() => A.toast("时间线文件将在第一次保存后生成")); return; }
      if (action === "delete") { A.run("delete"); return; }
      if (action === "split") { A.run("split"); return; }
      if (action === "combine" || action === "ungroup") { A.run(action); return; }
      if (!found) return;
      if (action === "center") A.commit("居中", () => { found.clip.transform.x = 0; found.clip.transform.y = 0; });
      if (action === "resetTransform") A.commit("重置画面", () => { found.clip.transform = C.defaultTransform(); });
      if (action === "editComposition" || action === "applyComposition") {
        const doc = S.doc, clip = found.clip, source = doc.sources[clip.sourceId];
        const original = source.compositionOriginal || source.path;
        A.toast(action === "editComposition" ? "正在打开元素编辑器…" : "正在将源工程重新渲染为视频…");
        A.call("composition", { projectId: doc.projectId, unitId: clip.unitId, original, render: action === "applyComposition" }).then(file => {
          if (!file || doc !== S.doc || C.findClip(doc, clip.id)?.clip !== clip) return;
          A.commit("应用动画元素修改", () => { clip.sourceId = C.ensureSource(doc, file, { origin: "unit-output", unitId: clip.unitId, compositionOriginal: original }).id; });
          A.ensureMedia(clip.sourceId);
        }).catch(error => A.toast(error.message));
      }
      if (action === "fill") {
        const source = found.clip.sourceId ? S.doc.sources[found.clip.sourceId] : null;
        const size = C.fitSize(source?.width, source?.height, S.doc.canvas);
        const cover = Math.max(S.doc.canvas.width / size.width, S.doc.canvas.height / size.height);
        A.commit("铺满画面", () => { found.clip.transform = { ...found.clip.transform, x: 0, y: 0, rotation: 0, scale: Math.round(cover * 1000) / 1000 }; });
      }
    });
  }

  // ---------- 导出 ----------

  function exportSizes() {
    const { width, height } = S.doc.canvas;
    const landscape = width >= height;
    return [720, 1080, 1440, 2160].map((short) => {
      const long = Math.round(short * (landscape ? width / height : height / width) / 2) * 2;
      return { label: `${short === 1440 ? "2K" : short === 2160 ? "4K" : `${short}P`}`, width: landscape ? long : short, height: landscape ? short : long };
    });
  }

  function buildPlan(size, quality) {
    const doc = S.doc;
    const k = size.width / doc.canvas.width;
    const layers = [];
    for (let index = doc.tracks.length - 1; index >= 0; index -= 1) {
      const track = doc.tracks[index];
      if (track.hidden) continue;
      const clips = [...track.clips].sort((a, b) => a.start - b.start);
      const merged = [];
      for (const clip of clips) {
        const previous = merged.at(-1);
        if (track.type === "main" && previous && previous.sourceId === clip.sourceId && Math.abs(previous.out - clip.in) < 1
          && previous.speed === clip.speed && previous.muted === clip.muted && previous.volume === clip.volume
          && JSON.stringify(previous.transform) === JSON.stringify(clip.transform) && JSON.stringify(previous.color) === JSON.stringify(clip.color)
          && Math.abs(C.clipEnd(previous) - clip.start) < 1) {
          previous.out = clip.out;
        } else merged.push({ ...C.clone(clip) });
      }
      for (const clip of merged) {
        const startMs = clip.start;
        const endMs = C.clipEnd(clip);
        const transform = { ...clip.transform, x: clip.transform.x * k, y: clip.transform.y * k };
        if (clip.type === "text") {
          const raster = A.textRaster(clip, k);
          layers.push({ type: "text", png: raster.url, sourceWidth: raster.pixelWidth, sourceHeight: raster.pixelHeight, fit: "none", startMs, endMs, transform, color: clip.color, visible: true });
          continue;
        }
        const source = doc.sources[clip.sourceId];
        if (!source) continue;
        const kind = source.kind || C.mediaKind(source.path);
        layers.push({
          type: "media", path: source.path, inMs: clip.in, speed: kind === "image" ? 1 : clip.speed, startMs, endMs,
          sourceWidth: source.width || doc.canvas.width, sourceHeight: source.height || doc.canvas.height, fit: "contain",
          transform, color: clip.color, volume: clip.volume ?? 1, hasAudio: source.hasAudio !== false && kind !== "image",
          audible: !clip.muted && !track.muted && (clip.volume ?? 1) > 0,
          visible: track.type !== "audio" && kind !== "audio",
        });
      }
    }
    return { canvas: { width: size.width, height: size.height, fps: doc.canvas.fps }, durationMs: C.timelineDuration(doc), quality, layers };
  }

  A.buildExportPlan = buildPlan;
  A.exportSizes = exportSizes;

  A.openExport = () => {
    if (!S.doc) return;
    V.pause();
    const modal = A.refs.modal;
    const projectId = S.doc.projectId;
    const sizes = exportSizes();
    const defaultIndex = sizes.findIndex((size) => size.height === Math.min(S.doc.canvas.height, S.doc.canvas.width) || size.width === Math.min(S.doc.canvas.width, S.doc.canvas.height));
    modal.hidden = false;
    modal.innerHTML = `<section class="st-dialog" role="dialog" aria-modal="true" aria-labelledby="stExportTitle">
      <header><h2 id="stExportTitle">导出成片</h2><button type="button" data-close>×</button></header>
      <div class="st-dialog-body">
        <label class="st-field-row"><span>作品名称</span><input id="stExportName" value="${esc(S.load.projectName)}" maxlength="80" /></label>
        <label class="st-field-row"><span>导出位置</span><input id="stExportPath" placeholder="默认：项目/剪辑工作台/导出" readonly /><button type="button" data-choose-path>更改</button></label>
        <label class="st-field-row"><span>分辨率</span><select id="stExportSize">${sizes.map((size, index) => `<option value="${index}" ${index === (defaultIndex >= 0 ? defaultIndex : 1) ? "selected" : ""}>${size.label}（${size.width}×${size.height}）</option>`).join("")}</select></label>
        <label class="st-field-row"><span>码率质量</span><select id="stExportQuality"><option value="standard">推荐</option><option value="high">更高画质（更慢）</option><option value="fast">更快导出</option></select></label>
        <label class="st-field-row"><span>帧率</span><select id="stExportFps">${[24, 25, 30, 50, 60].map((fps) => `<option value="${fps}" ${fps === S.doc.canvas.fps ? "selected" : ""}>${fps} fps</option>`).join("")}</select></label>
        <p class="st-note">导出始终使用原片与原始成片，不使用预览代理；格式 MP4（H.264 + AAC）。时长 ${C.formatTimecode(C.timelineDuration(S.doc), S.doc.canvas.fps)}。</p>
        <div class="st-export-progress" id="stExportProgress" hidden><div><span id="stExportBar"></span></div><small id="stExportText">准备中…</small></div>
      </div>
      <footer><button type="button" data-close>取消</button><button type="button" class="st-primary" data-start>导出</button></footer>
    </section>`;
    let outputPath = "";
    let running = false;
    let unsubscribe = null;
    const dialogElement = modal.querySelector('.st-dialog');
    const startButton = modal.querySelector('[data-start]');
    startButton.disabled = true;
    const pathReady = A.call('getExportPath', { projectId, name: S.load.projectName }).then((file) => {
      if (!modal.hidden && modal.querySelector('.st-dialog') === dialogElement) {
        outputPath = file;
        updateOutputName();
      }
    }).catch((error) => A.toast(error.message)).finally(() => { startButton.disabled = false; });
    function updateOutputName() {
      if (!outputPath || running) return;
      const name = modal.querySelector('#stExportName').value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').slice(0, 80) || '成片';
      outputPath = outputPath.replace(/[^\\/]+$/, `${name}.mp4`);
      modal.querySelector('#stExportPath').value = outputPath;
    }
    modal.querySelector('#stExportName').addEventListener('input', updateOutputName);
    const close = () => {
      if (running) return A.call("cancelExport").catch(() => {});
      unsubscribe?.();
      modal.hidden = true;
      modal.innerHTML = "";
    };
    modal.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", close));
    modal.querySelector("[data-choose-path]").addEventListener("click", async () => {
      try {
        await pathReady;
        const chosen = await A.call("chooseExportPath", { projectId, name: modal.querySelector("#stExportName").value });
        if (chosen && modal.querySelector('.st-dialog') === dialogElement && !modal.hidden) {
          outputPath = chosen;
          modal.querySelector("#stExportPath").value = chosen;
        }
      } catch (error) { A.toast(error.message); }
    });
    modal.querySelector("[data-start]").addEventListener("click", async (event) => {
      if (running) return;
      const button = event.currentTarget;
      running = true;
      button.disabled = true;
      const size = sizes[Number(modal.querySelector("#stExportSize").value)] || sizes[1];
      const quality = modal.querySelector("#stExportQuality").value;
      const fps = Number(modal.querySelector("#stExportFps").value) || S.doc.canvas.fps;
      modal.querySelectorAll('.st-dialog-body input, .st-dialog-body select, [data-choose-path]').forEach(control => { control.disabled = true; });
      // 文字图层用资源库字体栅格化，先等字体文件加载完成。
      modal.querySelector("[data-close]").textContent = "×";
      modal.querySelector("footer [data-close]").textContent = "取消导出";
      const progress = modal.querySelector("#stExportProgress");
      progress.hidden = false;
      unsubscribe = window.desktopApi.studio.onExportProgress((payload) => {
        modal.querySelector("#stExportBar").style.width = `${payload.percent}%`;
        modal.querySelector("#stExportText").textContent = `${payload.mode || '正在合成'} ${payload.percent}%${payload.speed ? ` · ${payload.speed.toFixed(2)}x 速度` : ""} · 已用 ${Math.round((payload.elapsedMs || 0) / 1000)} 秒`;
      });
      try {
        await pathReady;
        await A.loadFontsForClips?.(C.allClips(S.doc).map((entry) => entry.clip));
        const plan = buildPlan(size, quality);
        plan.canvas.fps = fps;
        modal.querySelectorAll('.st-dialog-body input, .st-dialog-body select, [data-choose-path]').forEach(control => { control.disabled = true; });
        await A.saveNow();
        const result = await A.call("exportVideo", { projectId, name: modal.querySelector("#stExportName").value, outputPath, plan });
        running = false;
        unsubscribe?.();
        outputPath = result.path;
        modal.querySelector("#stExportPath").value = result.path;
        modal.querySelector("#stExportText").innerHTML = `导出完成：<code>${esc(result.path)}</code>`;
        modal.querySelector("footer").innerHTML = '<button type="button" data-close>关闭</button><button type="button" class="st-primary" data-reveal>打开所在文件夹</button>';
        modal.querySelector("[data-close]").addEventListener("click", close);
        modal.querySelector("[data-reveal]").addEventListener("click", () => A.call("reveal", { path: result.path }).catch(() => {}));
        A.toast("成片导出完成");
      } catch (error) {
        running = false;
        unsubscribe?.();
        button.disabled = false;
        modal.querySelectorAll('.st-dialog-body input, .st-dialog-body select, [data-choose-path]').forEach(control => { control.disabled = false; });
        modal.querySelector("footer [data-close]").textContent = "关闭";
        modal.querySelector("#stExportText").textContent = `导出失败：${error.message}`;
      }
    });
  };

  // ---------- 快捷键与开源声明 ----------

  const SHORTCUTS = [
    ["播放 / 暂停", "空格"], ["分割", "Ctrl + B"], ["向左裁剪（删除播放头左侧）", "Q"], ["向右裁剪（删除播放头右侧）", "W"],
    ["删除", "Delete / Backspace"], ["波纹删除（后面片段前移）", "Ctrl + Delete"], ["撤销", "Ctrl + Z"], ["恢复", "Ctrl + Shift + Z / Ctrl + Y"],
    ["复制 / 剪切 / 粘贴", "Ctrl + C / X / V"], ["全选", "Ctrl + A"], ["选择模式 / 分割模式", "A / B"], ["自动吸附开关", "N"],
    ["联动开关", "`"], ["预览轴开关", "S"], ["上一帧 / 下一帧", "← / →"], ["微移选中片段 1 帧", "Shift + ← / →"],
    ["上一个 / 下一个剪辑点", "↑ / ↓"], ["跳到开头 / 结尾", "Home / End"], ["时间线放大 / 缩小", "Ctrl + = / Ctrl + -（或 Ctrl + 滚轮）"],
    ["缩放到合适", "Shift + Z"], ["框选多个片段", "在轨道空白处按住左键拖动（Ctrl / Shift 追加）"], ["添加文本（默认微软雅黑）", "T"], ["全屏预览", "Ctrl + Shift + F"], ["保存", "Ctrl + S"], ["导出", "Ctrl + E"],
    ["拖动时临时关闭吸附", "按住 Alt"],
  ];

  function openInfo(title, body) {
    const modal = A.refs.modal;
    modal.hidden = false;
    modal.innerHTML = `<section class="st-dialog wide" role="dialog" aria-modal="true"><header><h2>${title}</h2><button type="button" data-close>×</button></header><div class="st-dialog-body">${body}</div></section>`;
    modal.querySelector("[data-close]").addEventListener("click", () => { modal.hidden = true; modal.innerHTML = ""; });
    modal.addEventListener("mousedown", (event) => { if (event.target === modal) { modal.hidden = true; modal.innerHTML = ""; } }, { once: true });
  }

  A.openShortcuts = () => openInfo("剪辑快捷键（与剪映一致）", `<table class="st-shortcuts">${SHORTCUTS.map(([label, keys]) => `<tr><td>${label}</td><td><kbd>${keys}</kbd></td></tr>`).join("")}</table>`);

  A.openLicenses = () => {
    const folder = decodeURIComponent(new URL("third-party/", location.href).pathname).replace(/^\/([A-Za-z]:)/, "$1").replaceAll("/", "\\");
    openInfo("开源声明", `
      <p>剪辑工作台参考并改写了以下开源项目，授权原文随软件分发于 <code>${esc(folder)}</code>。</p>
      <article class="st-license"><h3>FreeCut · MIT License</h3><p>Copyright (c) 2025 FreeCut · <code>https://github.com/walterlow/freecut</code></p>
      <p>改写内容：时间线吸附目标模型（片段首尾 / 播放头与像素阈值）、以光标为锚点的缩放滚动换算、拖拽阈值、微移与波纹删除快捷键语义。</p>
      <pre>Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.</pre></article>
      <article class="st-license"><h3>Elah · Apache License 2.0</h3><p>Copyright 2026 Elah Labs Private Limited · <code>https://github.com/elahlabs/elah</code></p>
      <p>参考内容：“同一份可编辑工程文档既供人工剪辑、也供 AI 读取”的设计，用于 <code>剪辑工作台/时间线.json</code>。未包含 Elah 的源代码、图标或字体。完整 LICENSE 与 NOTICE 见上述目录中的 Elah-LICENSE.txt、Elah-NOTICE.txt。</p></article>
      <div class="st-inline-actions"><button type="button" data-open-licenses>打开授权文件夹</button></div>`);
    A.refs.modal.querySelector("[data-open-licenses]").addEventListener("click", () => { if (typeof api !== "undefined") api.openPath(folder); }); // eslint-disable-line no-undef
  };

  const originalRender = A.renderInspector;
  A.renderInspector = () => { bindInspector(); originalRender(); };
})();
