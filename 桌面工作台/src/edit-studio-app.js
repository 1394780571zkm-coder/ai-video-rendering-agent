// 剪辑工作台 · 页面外壳、项目接入、选择/撤销/保存、快捷键。
// 新项目在工作台完成口播导入和审核后，以逐字对齐进入完整剪辑时间线。
(() => {
  "use strict";
  const Studio = window.Studio;
  const C = Studio;
  const S = Studio.S;
  const V = Studio.view;
  const A = (Studio.app = Studio.app || {});
  const studioApi = window.desktopApi?.studio;

  let root = null;
  let refs = null;
  let built = false;
  let saveTimer = 0;
  let saving = Promise.resolve();
  let syncTimer = 0;
  let unitsTimer = 0;
  let loadingProjectId = "";
  let openSequence = 0;
  let loadedProject = null;
  let positioningDocument = null;
  let opening = null;
  let releaseMediaTimer = 0;
  let refreshLoadSequence = 0;
  const borrowed = [];
  const rasterCache = new Map();
  const toastOnce = new Set();

  const g = (name) => (typeof window[name] === "function" ? window[name] : null);
  const appState = () => (typeof state !== "undefined" ? state : null); // eslint-disable-line no-undef
  let standaloneProject = null;
  let importingProjectId = '';
  const project = () => {
    if (standaloneProject) return standaloneProject;
    const context = appState()?.activeDocument;
    if (context?.writerProjectId) return appState().projects.find(entry => entry.id === context.workbenchProjectId) || null;
    return typeof currentProject === "function" ? currentProject() : null; // eslint-disable-line no-undef
  };
  A.followWriter = () => { standaloneProject = null; };
  A.startStandalone = async () => {
    if (!refs || !refs.modal.hidden) return;
    V.pause();
    const modal = refs.modal;
    modal.innerHTML = `<form class="st-dialog" role="dialog" aria-modal="true" aria-labelledby="stNarrationImportTitle">
      <header><h2 id="stNarrationImportTitle">导入无文稿口播</h2><button type="button" data-close aria-label="关闭">×</button></header>
      <div class="st-dialog-body">
        <label class="st-field-row"><span>口播标题</span><input id="stNarrationName" maxlength="80" required placeholder="给这次口播取一个名字" /></label>
        <label class="st-note" data-resume-row hidden><input type="checkbox" data-resume /> 继续上次导入的口播：<span data-resume-name></span></label>
        <p class="st-note">将以此标题在文稿写作助手中创建空白文稿，并关联这次口播。之后可在文稿列表中切换，继续对应的剪辑进度。</p>
        <p class="st-warn" data-error role="alert" hidden></p>
      </div>
      <footer><button type="button" data-close>取消</button><button type="submit" id="stSubmitNarration" class="st-primary">导入口播内容</button></footer>
    </form>`;
    modal.hidden = false;
    const form = modal.querySelector('form');
    const input = modal.querySelector('#stNarrationName');
    const feedback = modal.querySelector('[data-error]');
    const submit = form.querySelector('[type="submit"]');
    const resume = form.querySelector('[data-resume]');
    let running = false;
    let created = null;
    const close = () => {
      if (running) return;
      modal.hidden = true;
      modal.innerHTML = '';
    };
    modal.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', close));
    form.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (running) return;
      if (!input.value.trim()) { input.value = ''; input.reportValidity(); return; }
      running = true;
      feedback.hidden = true;
      submit.disabled = true;
      input.disabled = true;
      resume.disabled = true;
      form.querySelectorAll('[data-close]').forEach(button => { button.disabled = true; });
      submit.textContent = created ? '正在打开口播项目…' : '正在创建关联文稿…';
      try {
        await A.saveNow();
        if (!created) {
          const result = await studioApi?.narration?.create?.({ name: input.value.trim(), resumeStandalone: resume.checked });
          if (!result?.ok) throw new Error(result?.error || '创建口播文稿失败，请重试。');
          created = result.value;
        }
        standaloneProject = null;
        await g('refreshProjects')?.(created.projectId, '', { preserveSearch: true, locate: false });
        const current = appState()?.projects.find(entry => entry.id === created.projectId);
        if (!current) throw new Error('口播文稿已创建，项目列表暂未刷新，请重试。');
        await g('selectSharedDocumentForProject')?.(current);
        if (created.resumed) {
          await A.syncProject(true);
          A.toast('上次口播已关联到这篇文稿，可继续剪辑。');
        } else await A.beginNarrationImport();
        running = false;
        close();
      } catch (error) {
        feedback.textContent = error.message;
        feedback.hidden = false;
      } finally {
        running = false;
        submit.disabled = false;
        input.disabled = Boolean(created);
        resume.disabled = Boolean(created);
        form.querySelectorAll('[data-close]').forEach(button => { button.disabled = false; });
        submit.textContent = created ? (created.resumed ? '继续剪辑' : '继续导入口播内容')
          : (resume.checked ? '命名并继续剪辑' : '导入口播内容');
      }
    });
    input.focus();
    // Reading this summary never starts the ASR service or changes the legacy import.
    studioApi?.narration?.['pending-standalone']?.().then(result => {
      if (!result?.ok || !result.value || running || created || !form.isConnected) return;
      form.querySelector('[data-resume-row]').hidden = false;
      form.querySelector('[data-resume-name]').textContent = result.value.sourceName || '未命名口播';
      resume.checked = true;
      resume.addEventListener('change', () => { submit.textContent = resume.checked ? '命名并继续剪辑' : '导入口播内容'; });
      submit.textContent = '命名并继续剪辑';
    }).catch(() => {});
  };
  A.beginNarrationImport = async () => {
    await A.saveNow();
    const current = project();
    if (!current) return;
    importingProjectId = current.id;
    closeDocument();
    showLock({ kind: 'unaligned', project: current, importImmediately: true });
  };
  const rendererUnit = (unitId) => project()?.units?.find((unit) => unit.id === unitId) || null;

  A.sceneProject = project;
  A.refreshSceneProject = () => g("refreshProjectsPreservingSelection")?.();
  A.toast = (message) => {
    if (typeof showToast === "function") showToast(message, 2600); // eslint-disable-line no-undef
  };

  // ---------- 外壳 ----------

  const TEMPLATE = `
  <div class="st-shell">
    <header class="st-topbar">
      <div class="st-brand"><strong>剪辑工作台</strong><span id="stProjectName">未选择项目</span><em id="stSaveState"></em><em id="stNarrationTimingState" hidden title="已打开上次的口播时间线，逐字时间戳齐全后会同步文稿分段。">分段待对齐</em></div>
      <div class="st-top-center" id="stTopDuration">00:00:00:00</div>
      <div class="st-top-actions">
        <button type="button" class="st-ghost st-auto-transcribe-btn" id="stAutoTranscribeToggle" aria-pressed="false" title="当前默认开启剪辑自动转译：应用黄条剪辑后会自动转成文本、校对错字并进入文稿回写。点击可关闭自动转译。">关闭剪辑自动转译</button>
        <button type="button" class="st-ghost" id="stReviewNarrationBtn" hidden>返回原片 · 调整黄条</button>
        <div class="st-quality" role="group" aria-label="预览模式">
          <button type="button" data-preview-mode="performance" title="视频使用代理，单元动画播放使用低分辨率预览；导出仍使用原片画质">性能优先</button>
          <button type="button" data-preview-mode="quality" title="直接播放原片，画质最好但占用更多解码资源">画质优先</button>
        </div>
        <button type="button" class="st-ghost" id="stShortcutsBtn">快捷键</button>
        <button type="button" class="st-export" id="stExportBtn"><span>⇪</span>导出</button>
      </div>
    </header>
    <section class="st-lock" id="stLock" hidden></section>
    <div class="st-main" id="stMain">
      <section class="st-panel st-left">
        <nav class="st-left-tabs" id="stLeftTabs">
          <button type="button" data-left-tab="preview"><i>▤</i>输出预览</button>
          <button type="button" data-left-tab="resources"><i>❖</i>资源</button>
          <button type="button" data-left-tab="canvas"><i>⌘</i>指导画布</button>
        </nav>
        <div class="st-left-body">
          <div class="st-pane st-resource-pane" data-left-pane="resources" id="stResourcePane"></div>
          <div class="st-pane st-borrow-pane" data-left-pane="preview" id="stPreviewSlot"></div>
          <div class="st-pane st-canvas-pane" data-left-pane="canvas">
            <div class="st-canvas-bar"><span>每个单元的编号和原文是入口，把画面想法、参考素材连到对应原文；智能助手渲染该单元时会沿连线读取。</span><button type="button" id="stCanvasPopupBtn" title="以弹窗形式放大展示指导画布">⤢ 弹窗展示画布</button></div>
            <div class="st-canvas-host" id="stCanvasHost"><p class="st-empty">正在打开指导画布…</p></div>
          </div>
        </div>
      </section>
      <section class="st-panel st-player">
        <header class="st-player-head"><strong>播放器</strong><span id="stPlayerUnit"></span><button type="button" class="st-proxy" id="stProxyState" disabled></button></header>
        <div class="st-player-viewport" id="stPlayerViewport">
          <div class="st-stage" id="stStage"><div class="st-stage-empty" id="stStageEmpty">此处无画面</div></div>
          <div class="st-preparing" id="stPreparing" role="status" hidden>
            <strong id="stPreparingTitle"></strong>
            <progress id="stPreparingProgress" max="100" aria-label="口播预览加载进度"></progress>
            <span id="stPreparingDetail"></span>
            <button type="button" id="stRetryPreview" hidden>重新准备</button>
          </div>
          <div class="st-guide st-guide-v" id="stGuideV" hidden></div>
          <div class="st-guide st-guide-h" id="stGuideH" hidden></div>
          <div class="st-selbox" id="stSelBox" hidden>
            <i data-sel-handle="scale" class="nw"></i><i data-sel-handle="scale" class="ne"></i><i data-sel-handle="scale" class="sw"></i><i data-sel-handle="scale" class="se"></i>
            <b data-sel-handle="rotate" title="拖动旋转"></b>
          </div>
        </div>
        <div class="st-caption" id="stCaption"></div>
        <footer class="st-transport">
          <div class="st-time"><b id="stTimeNow">00:00:00:00</b><span>/</span><span id="stTimeTotal">00:00:00:00</span><button type="button" id="stAnnotate" aria-pressed="false">✎ 批注</button></div>
          <div class="st-transport-buttons">
            <button type="button" data-transport="start" title="跳到开头（Home）">⏮</button>
            <button type="button" data-transport="prev" title="上一帧（←）">◀︎</button>
            <button type="button" data-transport="play" class="st-play" id="stPlayBtn" title="播放 / 暂停（空格）">▶</button>
            <button type="button" data-transport="next" title="下一帧（→）">▶︎</button>
            <button type="button" data-transport="end" title="跳到结尾（End）">⏭</button>
          </div>
          <div class="st-transport-right">
            <label class="st-toggle" title="在播放器下方逐字高亮正在念的字"><input type="checkbox" id="stCaptionToggle" checked />逐字</label>
            <select id="stRatioSelect" title="画面比例"></select>
            <button type="button" id="stFullscreenBtn" title="全屏预览（Ctrl+Shift+F）">⛶</button>
          </div>
        </footer>
        <div id="stAnnotationTools" class="st-annotation-tools" hidden></div>
      </section>
      <section class="st-panel st-right">
        <nav class="st-right-tabs" id="stRightTabs">
          <button type="button" data-right-tab="narration" id="stNarrationTab" hidden>口播校对</button>
          <button type="button" data-right-tab="scene">单元动画</button>
          <button type="button" data-right-tab="chat">智能助手</button>
          <button type="button" data-right-tab="params">参数</button>
        </nav>
        <div class="st-right-body">
          <div class="st-pane st-narration-dock" data-right-pane="narration" id="stNarrationPanel" hidden></div>
          <div class="st-pane st-inspector" data-right-pane="params" id="stInspector"></div>
          <div class="st-pane unit-scene-pane" data-right-pane="scene" id="stUnitScene" hidden></div>
          <div class="st-pane st-borrow-pane st-chat-slot" data-right-pane="chat" id="stChatSlot"></div>
        </div>
      </section>
    </div>
    <div class="st-splitter" id="stSplitter" title="拖动调整时间线高度"></div>
    <section class="st-timeline" id="stTimeline">
      <div class="st-tl-toolbar" id="stToolbar">
        <div class="st-tool-group">
          <button type="button" data-tool="select" title="选择（A）">⬉</button>
          <button type="button" data-tool="split" title="分割模式（B）">✂</button>
          <span class="st-sep"></span>
          <button type="button" data-cmd="undo" title="撤销（Ctrl+Z）">↶</button>
          <button type="button" data-cmd="redo" title="恢复（Ctrl+Shift+Z）">↷</button>
          <span class="st-sep"></span>
          <button type="button" data-cmd="split" title="分割（Ctrl+B）">⫼</button>
          <button type="button" data-cmd="trimLeft" title="向左裁剪（Q）">⇤</button>
          <button type="button" data-cmd="trimRight" title="向右裁剪（W）">⇥</button>
          <button type="button" data-cmd="delete" title="删除（Delete）">🗑</button>
          <span class="st-sep"></span>
          <button type="button" data-cmd="speed" title="变速">⏩</button>
          <button type="button" data-cmd="captions" title="按逐字时间生成字幕">字幕</button>
          <span class="st-sep" id="stTrimSuggestSep" hidden></span>
          <button type="button" data-cmd="confirmTrimSuggestions" id="stConfirmTrimBtn" title="应用剪辑建议" hidden>✓ 应用剪辑</button>
          <button type="button" data-cmd="cancelTrimSuggestions" id="stCancelTrimBtn" title="取消剪辑建议" hidden>✗ 取消</button>
          <button type="button" data-cmd="addTrimCut" id="stAddTrimCutBtn" title="在播放头前后各 1 秒添加黄条，拖动两端可调整删除范围" hidden>+ 添加黄条</button>
          <label id="stSkipCutsLabel" hidden>
            <input type="checkbox" id="stSkipCutsCheckbox" checked>
            <span>播放时跳过</span>
          </label>
        </div>
        <div class="st-tool-group st-tool-right">
          <button type="button" data-toggle="snapping" title="自动吸附（N）">吸附</button>
          <button type="button" data-toggle="linkage" title="联动：口播主轨变化时，上方元素跟着所在的字一起移动（\`）">联动</button>
          <button type="button" data-toggle="previewAxis" title="预览轴：鼠标悬停即预览该位置画面（S）">预览轴</button>
          <button type="button" id="stFlyBricksToggle" aria-label="飞砖动画" title="切换制作进度飞砖动画">关闭飞砖</button>
          <span class="st-sep"></span>
          <button type="button" data-cmd="zoomOut" title="缩小（Ctrl+-）">－</button>
          <input type="range" id="stZoom" min="0" max="1000" value="400" aria-label="时间线缩放" />
          <button type="button" data-cmd="zoomIn" title="放大（Ctrl+=）">＋</button>
          <button type="button" data-cmd="fit" title="缩放到合适（Shift+Z）">适应</button>
        </div>
      </div>
      <div class="st-tl-body" id="stTlBody">
        <div class="st-ruler-row"><div class="st-ruler-corner" id="stRulerCorner">轨道</div><canvas id="stRuler"></canvas></div>
        <div class="st-tl-tracks">
          <div class="st-tl-headers" id="stHeaders"></div>
          <div class="st-tl-viewport" id="stViewport">
            <canvas id="stCanvas"></canvas>
            <div class="st-tl-scroller" id="stScroller"><div class="st-tl-content" id="stContent"></div></div>
            <div class="st-line st-snapline" id="stSnapLine" hidden></div>
            <div class="st-line st-hoverline" id="stHoverLine" hidden></div>
            <div class="st-line st-razor" id="stRazor" hidden></div>
            <div class="st-line st-insert" id="stInsertMark" hidden></div>
          </div>
        </div>
        <div class="st-playhead" id="stPlayhead"><i></i></div>
      </div>
    </section>
    <div class="st-menu" id="stMenu" hidden></div>
    <div class="st-modal-layer" id="stModal" hidden></div>
  </div>
  <div class="st-opening" id="stOpening" hidden>
    <section role="dialog" aria-labelledby="stOpeningTitle" aria-describedby="stOpeningDetail" tabindex="-1">
      <h2 id="stOpeningTitle">正在准备剪辑工作台</h2>
      <p id="stOpeningStep" role="status"></p>
      <progress id="stOpeningBar" max="100" aria-label="当前步骤进度"></progress>
      <p id="stOpeningDetail"></p>
      <button id="stOpeningRetry" type="button" hidden>重新加载</button>
    </section>
  </div>`;

  function build() {
    if (built) return;
    root = document.getElementById("studioWorkspace");
    if (!root) throw new Error("缺少剪辑工作台容器。");
    root.innerHTML = TEMPLATE;
    const $ = (id) => root.querySelector(`#${id}`);
    refs = {
      shell: root.querySelector(".st-shell"), opening: $("stOpening"), step: $("stOpeningStep"),
      bar: $("stOpeningBar"), detail: $("stOpeningDetail"), retry: $("stOpeningRetry"),
      viewport: $("stViewport"), scroller: $("stScroller"), content: $("stContent"), canvas: $("stCanvas"), ruler: $("stRuler"),
      headers: $("stHeaders"), playhead: $("stPlayhead"), snapLine: $("stSnapLine"), hoverLine: $("stHoverLine"), razor: $("stRazor"),
      insertMark: $("stInsertMark"), playerViewport: $("stPlayerViewport"), stage: $("stStage"), stageEmpty: $("stStageEmpty"),
      selBox: $("stSelBox"), guideV: $("stGuideV"), guideH: $("stGuideH"), caption: $("stCaption"),
      lock: $("stLock"), main: $("stMain"), timeline: $("stTimeline"), inspector: $("stInspector"), menu: $("stMenu"), modal: $("stModal"),
    };
    A.refs = refs;
    A.root = root;
    V.mount(refs);
    bindShell();
    built = true;
  }

  function bindShell() {
    refs.retry.addEventListener("click", () => {
      if (!opening) return;
      if (!S.doc) {
        loadingProjectId = "";
        void A.syncProject(true, project()?.id);
        return;
      }
      const failed = !root.querySelector("#stProxyState").disabled;
      beginOpening();
      if (failed) root.querySelector("#stProxyState").click();
      else {
        resetMediaQueue();
        S.media.clear();
        V.stopAllMedia();
        ensureTimelineMedia();
        refreshLayout();
      }
    });
    root.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (button && !button.closest("input,textarea,select")) requestAnimationFrame(() => button.blur());
      if (!event.target.closest("#stMenu")) hideMenu();
    });
    root.querySelector("#stLeftTabs").addEventListener("click", (event) => {
      const button = event.target.closest("[data-left-tab]");
      if (button) A.setLeftTab(button.dataset.leftTab);
    });
    root.querySelector("#stRightTabs").addEventListener("click", (event) => {
      const button = event.target.closest("[data-right-tab]");
      if (button) A.setRightTab(button.dataset.rightTab);
    });
    root.querySelector(".st-quality").addEventListener("click", (event) => {
      const button = event.target.closest("[data-preview-mode]");
      if (button) A.setPreviewMode(button.dataset.previewMode);
    });
    root.querySelector("#stExportBtn").addEventListener("click", () => A.openExport?.());
    const autoTranscribeToggle = root.querySelector("#stAutoTranscribeToggle");
    if (Studio.narration?.bindAutoTranscribeToggle) Studio.narration.bindAutoTranscribeToggle(autoTranscribeToggle);
    else if (autoTranscribeToggle) autoTranscribeToggle.hidden = true;
    root.querySelector("#stReviewNarrationBtn").addEventListener("click", () => Studio.narration?.reviewOriginal?.());
    root.querySelector("#stShortcutsBtn").addEventListener("click", () => A.openShortcuts?.());
    root.querySelector(".st-transport-buttons").addEventListener("click", (event) => {
      const button = event.target.closest("[data-transport]");
      if (!button || !S.doc) return;
      const action = button.dataset.transport;
      if (action === "play") V.togglePlay();
      if (action === "start") V.seek(0);
      if (action === "end") V.seek(C.timelineDuration(S.doc));
      if (action === "prev") stepFrame(-1);
      if (action === "next") stepFrame(1);
    });
    root.querySelector("#stCaptionToggle").addEventListener("change", (event) => {
      if (!S.doc) return;
      S.doc.settings.captions = event.target.checked;
      refs.caption.hidden = !event.target.checked;
      V.layoutStage();
      scheduleSave();
    });
    const ratioSelect = root.querySelector("#stRatioSelect");
    ratioSelect.innerHTML = Object.keys(C.RATIOS).map((ratio) => `<option value="${ratio}">${ratio}</option>`).join("");
    ratioSelect.add(new Option("自定义尺寸…","custom"));
    ratioSelect.addEventListener("change", () => {
      if (ratioSelect.value!=="custom") return A.setRatio(ratioSelect.value);
      syncRatio();
      const doc=S.doc;
      if(!doc) return;
      const dialog=document.createElement("dialog");
      dialog.className="st-size-dialog";
      dialog.innerHTML=`<form method="dialog">
        <strong>自定义画幅</strong>
        <div><label>宽度（像素）<input name="width" type="number" min="128" max="4096" step="2" required></label>
        <label>高度（像素）<input name="height" type="number" min="128" max="4096" step="2" required></label></div>
        <p>宽高均支持 128 到 4096 之间的偶数。</p>
        <footer><button type="button" class="st-ghost">取消</button><button class="st-export" type="submit">应用画幅</button></footer>
      </form>`;
      const form=dialog.querySelector("form");
      for (const k of ["width","height"]) form.elements[k].value=doc.canvas[k];
      form.querySelector('button[type="button"]').onclick=()=>dialog.close();
      form.onsubmit=e=>{
        e.preventDefault();
        const w=form.elements.width.valueAsNumber,h=form.elements.height.valueAsNumber;
        dialog.close();
        if(S.doc===doc) applySize(w,h);
      };
      dialog.onclose=()=>dialog.remove();
      document.body.append(dialog);
      dialog.showModal();
    });
    root.querySelector("#stFullscreenBtn").addEventListener("click", toggleFullscreen);
    const flyBricksToggle = root.querySelector("#stFlyBricksToggle");
    if (Studio.sceneBricks) Studio.sceneBricks.bindToggle(flyBricksToggle);
    else flyBricksToggle.hidden = true;
    root.querySelector("#stToolbar").addEventListener("click", (event) => {
      const tool = event.target.closest("[data-tool]");
      if (tool) return A.setTool(tool.dataset.tool);
      const toggle = event.target.closest("[data-toggle]");
      if (toggle) return A.toggleSetting(toggle.dataset.toggle);
      const cmd = event.target.closest("[data-cmd]");
      if (cmd) A.run(cmd.dataset.cmd);
    });
    // 监听"播放时跳过"复选框
    root.querySelector("#stSkipCutsCheckbox")?.addEventListener("change", (event) => {
      if (S.doc?.narrationTrimSuggestions) {
        S.doc.narrationTrimSuggestions.skipCuts = event.target.checked;
        Studio.narration?.saveTrimSuggestions?.(S.doc.narrationTrimSuggestions);
      }
    });
    const zoom = root.querySelector("#stZoom");
    zoom.addEventListener("input", () => {
      const { min, max } = V.zoomRange();
      V.setZoom(min * Math.pow(max / min, Number(zoom.value) / 1000));
    });
    const splitter = root.querySelector("#stSplitter");
    splitter.addEventListener("pointerdown", (event) => {
      if (!S.doc) return;
      event.preventDefault();
      splitter.setPointerCapture(event.pointerId);
      const startY = event.clientY;
      const startHeight = refs.timeline.getBoundingClientRect().height;
      const move = (moveEvent) => {
        const total = root.getBoundingClientRect().height;
        S.doc.settings.timelineHeight = Math.round(C.clamp(startHeight - (moveEvent.clientY - startY), 190, total - 300));
        applyLayoutSize();
      };
      const up = () => {
        splitter.removeEventListener("pointermove", move);
        splitter.removeEventListener("pointerup", up);
        scheduleSave();
      };
      splitter.addEventListener("pointermove", move);
      splitter.addEventListener("pointerup", up);
    });
    refs.menu.addEventListener("click", (event) => {
      const item = event.target.closest("[data-menu]");
      if (!item) return;
      hideMenu();
      if (item.dataset.menu === "resetUnit") {
        resetStudioUnit(item.dataset.clipId).catch(error => A.toast(error.message));
        return;
      }
      if (item.dataset.menu === "rewindUnit") {
        rewindStudioUnit(item.dataset.clipId).catch(error => A.toast(error.message));
        return;
      }
      A.run(item.dataset.menu);
    });
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("fullscreenchange", () => setTimeout(() => V.layoutStage(), 60));
    studioApi?.onProxyProgress?.((payload) => {
      for (const source of Object.values(S.doc?.sources || {})) {
        if (source.path !== payload.path) continue;
        const info = mediaInfo(source.id);
        if (info.proxy && info.proxy.status !== "ready") info.proxy.percent = payload.percent;
      }
      if (S.active) renderProxyState();
    });
    root.querySelector("#stRetryPreview").addEventListener("click", () => root.querySelector("#stProxyState").click());
    root.querySelector('#stProxyState').addEventListener('click', () => {
      if (!S.doc) return;
      const used = new Set(C.allClips(S.doc).map(({ clip }) => clip.sourceId));
      for (const [id, info] of S.media) {
        if (!used.has(id)) continue;
        if (info.error || info.timelineError) {
          S.media.set(id, {
            proxy: info.proxy?.status === "ready" ? info.proxy : undefined,
            rebuildProxy: info.rebuildProxy,
            rebuildSheets: info.rebuildSheets,
          });
          A.ensureMedia(id);
        } else if (info.proxy?.status === "failed") {
          delete info.proxy;
          A.requestProxy(id);
        }
      }
      renderProxyState();
      V.requestFrame();
    });
  }

  function applyLayoutSize() {
    if (!root || !S.doc) return;
    root.style.setProperty("--st-timeline-height", `${S.doc.settings.timelineHeight || 340}px`);
    V.layoutStage();
    V.scheduleDraw();
  }

  function toggleFullscreen() {
    const viewport = refs.playerViewport.parentElement;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else viewport.requestFullscreen?.().catch(() => {});
  }

  // ---------- 借用口播时间线工作台的组件 ----------

  function borrow(selector, slot) {
    const element = document.querySelector(selector);
    if (!element || !slot || borrowed.some((entry) => entry.element === element)) return;
    const placeholder = document.createComment(`studio-borrow ${selector}`);
    element.before(placeholder);
    slot.append(element);
    element.classList.add("st-borrowed");
    borrowed.push({ element, placeholder });
  }

  function giveBack() {
    while (borrowed.length) {
      const { element, placeholder } = borrowed.pop();
      element.classList.remove("st-borrowed");
      if (placeholder.isConnected) placeholder.replaceWith(element);
    }
  }

  // ---------- 激活 / 退出 ----------

  function finishOpening() {
    if (!opening) return;
    clearTimeout(opening.timer);
    opening = null;
    refs.opening.hidden = true;
    refs.shell.inert = false;
    refs.shell.removeAttribute("aria-busy");
  }

  function beginOpening() {
    finishOpening();
    opening = {};
    refs.shell.inert = true;
    refs.shell.setAttribute("aria-busy", "true");
    refs.opening.hidden = false;
    refs.opening.firstElementChild.focus({ preventScroll: true });
    updateOpening();
  }

  function updateOpening() {
    if (!opening || !S.active) return;
    const session = opening;
    const wait = !S.doc ? { title: "正在读取剪辑工程" } : timelineWait(true);
    if (!wait) {
      if (session.painting) return;
      session.painting = true;
      V.renderTimeline();
      // Let the filmstrip, waveforms and the positioned video frame paint first.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (opening !== session || !S.active) return;
        session.painting = false;
        if (S.doc && !timelineWait(true)) {
          finishOpening();
          renderProxyState();
        }
        else updateOpening();
      }));
      return;
    }
    const step = wait.title + (wait.percent != null ? " · " + wait.percent + "%" : "");
    const detail = wait.error || wait.detail || "准备完成后将自动进入，期间可以切换到其他工作区。";
    if (session.step === step && session.detail === detail) return;
    refs.step.textContent = session.step = step;
    refs.detail.textContent = session.detail = detail;
    refs.bar.hidden = !!wait.error;
    if (wait.percent == null) refs.bar.removeAttribute("value");
    else refs.bar.value = wait.percent;
    refs.retry.hidden = !wait.error;
    clearTimeout(session.timer);
    if (!wait.error) session.timer = setTimeout(() => {
      refs.detail.textContent = "准备时间较长，可以继续等待或重新加载。";
      refs.retry.hidden = false;
    }, 30000);
  }

  A.setActive = (active) => {
    if (active) {
      const returning = !S.active;
      try { build(); } catch (error) { A.toast(error.message); return; }
      S.active = true;
      clearTimeout(releaseMediaTimer);
      scheduleMediaWork();
      root.hidden = false;
      borrow(".left-preview", root.querySelector("#stPreviewSlot"));
      borrow(".codex-chat-panel", root.querySelector("#stChatSlot"));
      A.onStudioEnter?.();
      if (!S.leftTab) A.focusUnitSkills?.();
      else A.setLeftTab(S.leftTab, { silent: true });
      A.setRightTab(S.rightTab && S.rightTab !== "params" ? S.rightTab : A.preferredRightTabForUnit(A.currentUnitId()));
      if (returning && S.doc && (!S.roughJobId || S.narrationStage === "rough" || S.narrationStage === "cut")
          && S.doc.projectId === project()?.id && timelineWait(true)) beginOpening();
      if (S.doc && !S.roughJobId && loadedProject === project() && S.doc.projectId === project()?.id && !lockReason()) {
        // Reuse the open timeline on tab switches. File changes schedule syncProject.
        refreshLayout();
      } else A.syncProject(true);
      return;
    }
    if (!S.active) return;
    S.active = false;
    finishOpening();
    clearTimeout(syncTimer);
    clearTimeout(unitsTimer);
    releaseMediaTimer = setTimeout(() => {
      if (!S.active) V.stopAllMedia();
    }, 15000);
    window.studioReview?.leave();
    Studio.sceneEditor?.leave();
    V.pause();
    Studio.narration?.leave();
    flushSave();
    A.onStudioLeave?.();
    giveBack();
    hideMenu();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (root) root.hidden = true;
  };

  A.onProjectsRendered = () => {
    if (!S.active) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => A.syncProject(false), 350);
  };

  A.onUnitsRendered = () => {
    if (!S.active || !S.doc) return;
    clearTimeout(unitsTimer);
    unitsTimer = setTimeout(() => {
      V.renderTimeline();
      A.renderSkillHead?.();
      A.onCanvasUnitChanged?.();
      renderPlayerHead();
      if (!S.selection.size) A.renderInspector?.();
    }, 250);
  };

  function lockReason(completedProjectId) {
    const current = project();
    if (!current) return { kind: "empty" };
    if (importingProjectId === current.id) return { kind: 'unaligned', project: current };
    const completedOpen = S.doc?.projectId === current.id && !S.roughJobId && S.load?.completedMedia;
    if (current.writerIntegration?.narrationImportId || completedProjectId === current.id || completedOpen) return null;
    const units = Array.isArray(current.units) ? current.units : [];
    const aligned = units.filter((unit) => unit.narrationMediaAlignment);
    if (!units.length || aligned.length < units.length) return { kind: "unaligned", project: current, aligned: aligned.length, total: units.length };
    return null;
  }

  function showLock(reason) {
    if (reason.kind === "loading") beginOpening();
    else finishOpening();
    root.querySelector("#stNarrationTimingState").hidden = true;
    refs.lock.hidden = false;
    refs.main.hidden = true;
    refs.timeline.hidden = true;
    root.querySelector("#stSplitter").hidden = true;
    root.classList.add("is-locked");
    root.querySelector("#stProjectName").textContent = reason.project?.name || "未选择项目";
    if (reason.kind === "unaligned" && (reason.project.standalone || reason.project.writerIntegration?.writerProjectId) && Studio.narration) {
      const mount = reason.importImmediately ? Studio.narration.startImport : Studio.narration.mount;
      mount(refs.lock, reason.project, async () => {
        importingProjectId = '';
        await g("refreshProjectsPreservingSelection")?.();
        await A.syncProject(true, reason.project.id);
      });
      return;
    }
    Studio.narration?.leave();
    if (reason.kind === "loading") {
      refs.lock.replaceChildren();
      return;
    }
    if (reason.kind === "error") {
      refs.lock.innerHTML = `<div class="st-lock-card"><div class="st-lock-icon">!</div><h2>剪辑工作台暂时无法打开</h2><p>${C.escape(reason.message)}</p><div class="st-lock-actions"><button type="button" data-lock-action="retry" class="primary">重新读取</button></div></div>`;
    } else if (reason.kind === "empty") {
      refs.lock.innerHTML = '<div class="st-lock-card"><h2>导入口播素材</h2><p>先为口播命名并创建关联文稿，再导入音频或视频。可在写作助手的文稿列表中切换和继续剪辑。</p><div class="st-lock-actions"><button type="button" data-lock-action="standalone" class="primary">导入口播内容</button><button type="button" data-lock-action="projects">选择已有文稿</button></div></div>';
    } else {
      refs.lock.innerHTML = `<div class="st-lock-card">
        <div class="st-lock-icon">锁</div>
        <h2>请先在写作助手准备文稿</h2>
        <p>在写作助手创建并保存口播文稿，录制完成后到对应的项目导入口播原片。</p>
        <div class="st-lock-actions"><button type="button" data-lock-action="writer" class="primary">打开文稿写作助手</button><button type="button" data-lock-action="retry">重新检查</button></div>
      </div>`;
    }
    for (const button of refs.lock.querySelectorAll("[data-lock-action]")) {
      button.addEventListener("click", () => {
        const action = button.dataset.lockAction;
        if (action === "standalone") void A.startStandalone();
        else if (action === "writer") g("setWorkspaceMode")?.("writer");
        else if (action === "projects") g("setWorkspaceMode")?.("projects");
        else {
          const refresh = g("refreshProjectsPreservingSelection");
          Promise.resolve(refresh?.()).finally(() => A.syncProject(true, reason.kind === "error" ? reason.project.id : undefined));
        }
      });
    }
  }

  function hideLock(keepNarration = false) {
    if (!keepNarration) Studio.narration?.leave();
    refs.lock.hidden = true;
    refs.main.hidden = false;
    refs.timeline.hidden = false;
    root.querySelector("#stSplitter").hidden = false;
    root.classList.remove("is-locked");
  }

  A.syncProject = async (force, completedProjectId) => {
    if (!S.active || !built) return;
    clearTimeout(syncTimer);
    const reason = lockReason(completedProjectId);
    if (reason) {
      if (S.roughJobId && S.doc?.projectId === reason.project?.id) {
        hideLock(true);
        Studio.narration.mount(refs.lock, reason.project, async () => {
          importingProjectId = '';
          await g("refreshProjectsPreservingSelection")?.();
          await A.syncProject(true, reason.project.id);
        });
        return;
      }
      if (S.doc) closeDocument();
      showLock(reason);
      return;
    }
    const current = project();
    if (S.doc && S.doc.projectId === current.id && !S.roughJobId) {
      hideLock();
      if (force) refreshLayout();
      await refreshLoad(current.id).catch(() => {});
      return;
    }
    if (loadingProjectId === current.id) {
      if (!opening) beginOpening();
      return;
    }
    closeDocument();
    showLock({ kind: "loading", project: current });
    loadingProjectId = current.id;
    const sequence = ++openSequence;
    try {
      await openDocument(current.id, sequence);
      if (sequence !== openSequence) return;
      if (S.doc?.projectId === current.id && S.active) hideLock();
      if (S.doc?.projectId === current.id) refreshLayout();
    } catch (error) {
      if (sequence === openSequence && project()?.id === current.id && S.active) showLock({ kind: "error", project: current, message: error.message });
    } finally {
      if (sequence === openSequence) loadingProjectId = "";
    }
  };

  function refreshLayout() {
    applyLayoutSize();
    refreshAssetsPreview();
    V.renderTimeline();
    V.layoutStage();
    V.renderFrame();
    renderAllPanels();
  }

  function closeDocument() {
    finishOpening();
    if (!S.doc) return;
    window.studioReview?.leave();
    Studio.sceneEditor?.leave();
    resetMediaQueue();
    flushSave();
    V.stopAllMedia();
    S.roughJobId = "";
    S.narrationStage = "";
    S.narrationSourcePath = "";
    S.narrationBusy = "";
    root.querySelector("#stNarrationTab").hidden = true;
    root.querySelector("#stNarrationPanel").hidden = true;
    if (S.rightTab === "narration") A.setRightTab(A.preferredRightTabForUnit(A.currentUnitId()));
    S.doc = null;
    S.load = null;
    loadedProject = null;
    positioningDocument = null;
    S.selection.clear();
    S.primaryId = "";
    S.media.clear();
    rasterCache.clear();
  }

  // 粗剪先用完整原片建立临时时间线；逐字校对完成后再打开正式工程。
  A.openNarrationRough = (projectId, draft, cuts, skipCuts) => {
    if (!built || !S.active || project()?.id !== projectId || !draft.sourcePath || !(draft.durationMs > 0)) return false;
    const cut = draft.phase === "cut";
    if (S.roughJobId !== draft.jobId || S.doc?.projectId !== projectId || S.narrationSourcePath !== draft.sourcePath
        || (S.narrationStage === "cut") !== cut) {
      closeDocument();
      const current = project();
      S.load = {
        projectId, projectName: current.name, projectRoot: current.projectRoot,
        studioRoot: `${current.projectRoot}/剪辑工作台`,
        units: [{ unitId: current.units?.length === 1 ? current.units[0].id : "narration-review", order: 1,
          title: draft.sourceName || "口播原片", provisional: current.units?.length !== 1, aligned: true,
          textMatches: true,
          mediaPath: draft.sourcePath, mediaType: draft.hasVideo ? "video" : "audio",
          startMs: 0, endMs: draft.durationMs, characters: [], outputs: [] }],
      };
      S.doc = C.createDocument(S.load);
      // Restore the final timeline before scheduling any media work.
      const snapshot = cut ? draft.editDocument : draft.roughDocument;
      if (snapshot) {
        const saved = C.normalizeDocument(snapshot, S.load);
        if (saved?.narration?.signature === C.narrationSignature(S.load)) S.doc = saved;
      }
      S.roughJobId = draft.jobId;
      S.narrationStage = cut ? "cut" : "rough";
      root.querySelector("#stNarrationTab").hidden = true;
      root.querySelector("#stNarrationPanel").hidden = true;
      if (S.rightTab === "narration") A.setRightTab(A.preferredRightTabForUnit(A.currentUnitId()));
      S.narrationSourcePath = draft.sourcePath;
      S.charIndex = C.buildCharacterIndex(S.load);
      S.history = C.createHistory();
      S.time = 0;
      S.selectedTrimCut = -1;
      beginOpening();
      ensureTimelineMedia();
    }
    if (cut) {
      delete S.doc.narrationTrimSuggestions;
    } else if (!S.doc.narrationTrimSuggestions || JSON.stringify(cuts) !== JSON.stringify(C.roughSourceCuts(S.doc, draft.durationMs))) {
      S.doc.narrationTrimSuggestions = {
        phase: "editing", cuts: C.mainTrack(S.doc).clips.flatMap((clip) => cuts.flatMap((cut) => {
          const start = Math.max(cut.startMs, clip.in);
          const end = Math.min(cut.endMs, clip.out);
          return end > start ? [{ startMs: clip.start + (start - clip.in) / clip.speed,
            endMs: clip.start + (end - clip.in) / clip.speed }] : [];
        })).sort((a, b) => a.startMs - b.startMs), sourcePath: draft.sourcePath, skipCuts,
      };
      C.bindTrimSuggestions(S.doc);
    }
    if (!cut) S.doc.narrationTrimSuggestions.skipCuts = skipCuts;
    S.revision += 1;
    hideLock(true);
    root.querySelector("#stProjectName").textContent = project().name;
    syncSettingsUi();
    refreshLayout();
    requestAnimationFrame(() => { if (S.roughJobId === draft.jobId) V.zoomToFit(); });
    return true;
  };

  A.openNarrationCut = (projectId, draft) => {
    const media = draft.media;
    if (!media?.mediaPath || !(media.durationMs > 0)) return null;
    const changed = S.narrationSourcePath !== media.mediaPath || S.doc?.projectId !== projectId;
    const stageChanged = S.narrationStage !== draft.phase;
    if (!A.openNarrationRough(projectId, { ...draft, sourcePath: media.mediaPath,
      durationMs: media.durationMs, hasVideo: media.hasVideo }, [], false)) return null;
    root.querySelector("#stNarrationTab").hidden = false;
    if (changed || stageChanged) A.setRightTab("narration");
    refreshLayout();
    return root.querySelector("#stNarrationPanel");
  };

  A.openNarrationReview = () => {
    root.querySelector("#stNarrationTab").hidden = false;
    A.setRightTab("narration");
    Studio.narration?.refreshTrimControls?.();
    return root.querySelector("#stNarrationPanel");
  };

  A.openNarrationPreparation = (projectId, draft) => {
    if (!built || !S.active || project()?.id !== projectId) return null;
    if (draft.phase === 'idle') return null;
    if (S.narrationStage !== draft.phase || S.doc?.projectId !== projectId) {
      closeDocument();
      const current = project();
      S.load = { projectId, projectName: current.name, projectRoot: current.projectRoot,
        studioRoot: `${current.projectRoot}/剪辑工作台`, units: [] };
      S.doc = C.createDocument(S.load);
      S.charIndex = C.buildCharacterIndex(S.load);
      S.history = C.createHistory();
      S.roughJobId = draft.jobId || "preparation";
      S.narrationStage = draft.phase;
      S.time = 0;
      S.revision += 1;
      syncSettingsUi();
    }
    S.analysisProgress = draft.progress || 0;
    hideLock(true);
    root.querySelector("#stNarrationTab").hidden = false;
    A.setRightTab("narration");
    refreshLayout();
    return root.querySelector("#stNarrationPanel");
  };

  A.showNarrationWorkflow = (projectId) => {
    if (!built || project()?.id !== projectId || !S.roughJobId) return;
    closeDocument();
    refs.lock.hidden = false;
    refs.main.hidden = true;
    refs.timeline.hidden = true;
    root.querySelector("#stSplitter").hidden = true;
    root.classList.add("is-locked");
  };

  async function call(method, request) {
    if (method === "narrationSave") {
      const result = await studioApi?.narration?.['save-document']?.(request);
      if (!result?.ok) throw new Error(result?.error || "口播剪辑工程保存失败。");
      return result.value;
    }
    if (!studioApi?.[method]) throw new Error("剪辑工作台接口未加载，请重启工作台。");
    const result = await studioApi[method](request);
    if (!result?.ok) throw new Error(result?.error || "操作失败");
    return result.value;
  }
  A.call = call;

  async function openDocument(projectId, sequence) {
    const readingProject = project();
    const load = await call("load", { projectId });
    if (sequence !== openSequence || project()?.id !== projectId || !S.active) return;
    const ready = load.units.length > 0 && load.units.every(unit => unit.aligned);
    let doc = C.normalizeDocument(load.saved, load);
    const fresh = !doc;
    let changed = false;
    const media = load.completedMedia;
    const failedTimeline = doc?.narration?.contentSignature === C.narrationContentSignature({ units: [] });
    if (media && (!ready || failedTimeline)) {
      const draft = C.normalizeDocument(media.document, load);
      if (!doc || (failedTimeline && !C.mainTrack(doc).clips.length)) {
        const seed = draft || C.createDocument({ ...load, units: [{
          unitId: '', order: 1, title: media.name || '口播', aligned: true, mediaPath: media.path,
          mediaType: media.hasVideo ? 'video' : 'audio', startMs: 0, endMs: media.durationMs, characters: [],
        }] });
        if (doc) {
          Object.assign(doc.sources, seed.sources);
          C.mainTrack(doc).clips = C.mainTrack(seed).clips;
        } else {
          doc = seed;
        }
        changed = true;
      }
    }
    if (!ready) {
      if (!media) throw new Error('找不到已导入的口播素材。请恢复项目中的口播文件后重新读取。');
      doc.narration = { ...doc.narration, pendingAlignment: true };
    } else if (!doc) {
      doc = C.createDocument(load);
    } else if (changed || narrationChanged(doc, load)) {
      if (changed) doc.narration = { ...doc.narration, pendingAlignment: true };
      C.rebuildNarration(doc, load);
      changed = true;
    }
    loadedProject = readingProject;
    S.load = load;
    S.charIndex = C.buildCharacterIndex(load);
    S.doc = doc;
    positioningDocument = doc;
    root.querySelector("#stNarrationTimingState").hidden = ready;
    S.history = C.createHistory();
    S.selection.clear();
    S.primaryId = "";
    S.time = 0;
    S.revision += 1;
    const placed = reconcileOutputs() || false;
    const presenterChanged = C.syncPresenterSelections(doc, load);
    ensureTimelineMedia();
    root.querySelector("#stProjectName").textContent = load.projectName;
    syncSettingsUi();
    visitedUnitRightTabs.clear();
    A.focusUnitSkills?.();
    const initialUnitId = A.currentUnitId() || load.units[0]?.unitId || "";
    if (initialUnitId) visitedUnitRightTabs.add(initialUnitId);
    A.setRightTab(A.preferredRightTabForUnit(initialUnitId));
    if (fresh || changed || placed || presenterChanged) scheduleSave(50);
    const pxPerMs = doc.settings.pxPerMs;
    requestAnimationFrame(() => {
      if (S.doc !== doc) return;
      if (fresh || !pxPerMs) V.zoomToFit();
      const firstAnimation = C.allClips(doc).find(entry => entry.clip.role === 'unit-animation' && entry.clip.unitId === A.currentUnitId());
      V.seek(firstAnimation ? firstAnimation.clip.start + Math.min(1250, C.clipDuration(firstAnimation.clip) / 2) : 0);
      positioningDocument = null;
      renderProxyState();
    });
  }

  function narrationChanged(doc, load) {
    return doc.narration?.pendingAlignment || doc.narration?.signature !== C.narrationSignature(load) ||
      (doc.narration?.contentSignature && doc.narration.contentSignature !== C.narrationContentSignature(load));
  }

  async function refreshLoad(projectId) {
    const sequence = ++refreshLoadSequence;
    const doc = S.doc;
    const readingProject = project();
    const load = await call("load", { projectId });
    if (sequence !== refreshLoadSequence || S.doc !== doc || !S.active || project()?.id !== projectId) return;
    const ready = load.units.length > 0 && load.units.every(unit => unit.aligned);
    root.querySelector("#stNarrationTimingState").hidden = ready;
    if (!ready) return;
    const previousLoad = S.load;
    loadedProject = readingProject;
    S.load = load;
    S.charIndex = C.buildCharacterIndex(load);
    let changed = false;
    if (narrationChanged(S.doc, load)) {
      C.rebuildNarration(S.doc, load, previousLoad);
      A.toast("检测到新的口播对齐，主轨已重新切分。");
      changed = true;
      S.history = C.createHistory(S.history.limit);
      S.selection = new Set([...S.selection].filter(id => C.findClip(doc, id)));
      if (!S.selection.has(S.primaryId)) S.primaryId = "";
      ensureTimelineMedia();
      updateToolbar();
    }
    if (reconcileOutputs()) changed = true;
    if (C.syncPresenterSelections(S.doc, load)) changed = true;
    S.revision += 1;
    if (changed) scheduleSave();
    V.renderTimeline();
    V.renderFrame();
  }

  // 单元渲染完成后，把成片按该单元的口播位置放到「单元动画」轨，卡点与口播一致。
  function latestUnitVideo(unitId, loadUnit) {
    const accepted = loadUnit?.outputs?.[0];
    if (accepted?.path) return accepted;
    try {
      const unit = rendererUnit(unitId);
      const jobs = typeof unitProductionJobs === "function" ? unitProductionJobs(unit) : []; // eslint-disable-line no-undef
      const videos = jobs.flatMap((job) => {
        const status = job.status || job.state?.status;
        if (!["awaiting_user_review", "completed"].includes(status)) return [];
        const verified = job.verifiedCandidateVideoPath || job.reviewGate?.candidateVideoPath || job.state?.reviewGate?.candidateVideoPath;
        if (!verified) return [];
        const files = typeof atomicArtifactFiles === "function" ? atomicArtifactFiles(job, "outputs") : []; // eslint-disable-line no-undef
        return files.filter((file) => file.path === verified && Number(file.size) > 0 && C.mediaKind(file.path) === "video");
      }).sort((a, b) => String(b.modifiedAt || "").localeCompare(String(a.modifiedAt || "")));
      return videos[0] || null;
    } catch {
      return null;
    }
  }

  function reconcileOutputs() {
    const doc = S.doc;
    if (!doc || !S.load) return false;
    const spans = C.unitSpans(doc);
    const track = C.animationTrack(doc);
    let changed = false;
    const missing = new Set(S.load.missingGeneratedPaths || []);
    if (missing.size) {
      for (const lane of doc.tracks) lane.clips = lane.clips.filter(clip => {
        if (clip.role !== "unit-animation" || !missing.has(doc.sources[clip.sourceId]?.path)) return true;
        S.selection.delete(clip.id);
        if (S.primaryId === clip.id) S.primaryId = "";
        changed = true;
        return false;
      });
      doc.placedOutputs = doc.placedOutputs.filter(file => !missing.has(file));
      for (const source of Object.values(doc.sources)) if (missing.has(source.path) && !C.allClips(doc).some(entry => entry.clip.sourceId === source.id)) {
        delete doc.sources[source.id]; S.media.delete(source.id); changed = true;
      }
    }
    for (const unit of S.load.units) {
      const span = spans.get(unit.unitId);
      const video = latestUnitVideo(unit.unitId, unit);
      const file = video?.path;
      if (!span || !file) continue;
      const verifiedVersion = `${video.modifiedAt || ""}|${video.size || ""}`;
      if (doc.placedOutputs.includes(file)) {
        const source = Object.values(doc.sources).find((entry) => entry.path === file && entry.origin === "unit-output");
        const info = source && mediaInfo(source.id);
        if (info && info.verifiedVersion !== verifiedVersion) {
          if (info.error || ["failed", "pending"].includes(info.proxy?.status)) {
            S.media.set(source.id, { verifiedVersion });
            A.ensureMedia(source.id);
          } else {
            info.verifiedVersion = verifiedVersion;
          }
        }
        continue;
      }
      doc.placedOutputs.push(file);
      const source = C.ensureSource(doc, file, { origin: "unit-output", unitId: unit.unitId });
      const existing = C.allClips(doc).find((entry) => entry.clip.role === "unit-animation" && entry.clip.unitId === unit.unitId);
      if (existing) {
        existing.clip.speed = 1;
        existing.clip.sourceId = source.id;
        existing.clip.name = source.name;
        existing.clip.in = 0;
        existing.clip.out = source.durationMs || span.end - span.start;
        existing.clip.autoLength = true;
        A.toast(`单元 ${String(unit.order).padStart(2, "0")} 有新的渲染结果，已替换到单元动画轨。`);
      } else {
        const clip = C.mediaClip(source, span.start, { durationMs: source.durationMs || span.end - span.start, role: "unit-animation", unitId: unit.unitId });
        clip.kind = "video";
        clip.autoLength = true;
        clip.name = `${source.name}`;
        C.placeOnTrack(doc, clip, track);
      }
      A.ensureMedia(source.id);
      mediaInfo(source.id).verifiedVersion = verifiedVersion;
      changed = true;
    }
    C.pruneEmptyTracks(doc);
    return changed;
  }

  // ---------- 媒体信息：探测、波形、缩略图、代理 ----------

  function mediaInfo(sourceId) {
    let info = S.media.get(sourceId);
    if (!info) { info = {}; S.media.set(sourceId, info); }
    return info;
  }
  A.mediaInfo = mediaInfo;

  // Two reads/timeline tasks and one proxy encode at most. Keep queued jobs
  // local so a tab change can stop dispatch without cancelling an export.
  const mediaQueue = [];
  let reads = 0, encodes = 0, workScheduled = false, mediaPaint = false;
  let mediaGeneration = 0;
  function resetMediaQueue() {
    mediaQueue.length = 0;
    mediaGeneration++;
    reads = encodes = 0;
  }
  function scheduleMediaWork() {
    if (workScheduled || !S.active || document.hidden || !mediaQueue.length || (reads >= 2 && encodes)) return;
    workScheduled = true;
    queueMicrotask(() => { workScheduled = false; pumpMedia(); });
  }
  function pumpMedia() {
    if (!S.active || !S.doc || document.hidden) return;
    const distances = new Map();
    let droppedProxy = false;
    for (const { clip } of C.allClips(S.doc)) {
      if (!clip.sourceId) continue;
      const distance = Math.max(0, clip.start - S.time, S.time - C.clipEnd(clip));
      distances.set(clip.sourceId, Math.min(distances.get(clip.sourceId) ?? Infinity, distance));
    }
    for (let i = mediaQueue.length - 1; i >= 0; i--) {
      const task = mediaQueue[i];
      if (task.doc !== S.doc || S.media.get(task.id) !== task.info || !distances.has(task.id)) {
        mediaQueue.splice(i, 1);
        task.info.started = false;
        if (task.kind === "proxy") { delete task.info.proxy; droppedProxy = true; }
        continue;
      }
      if (task.kind === "proxy" && S.doc.settings.previewMode !== "performance" && !task.info.decodeFailed && task.info.probe?.browserPlayable !== false) {
        mediaQueue.splice(i, 1);
        delete task.info.proxy;
        droppedProxy = true;
        continue;
      }
      task.distance = distances.get(task.id);
    }
    if (droppedProxy) renderProxyState();
    mediaQueue.sort((a,b) => a.distance - b.distance || a.rank - b.rank);
    for (let i = 0; i < mediaQueue.length;) {
      const task = mediaQueue[i];
      // Once the proxy is complete both timeline scans can read the small
      // file in parallel, without competing for reads of the UHD source.
      if ((task.kind === "wave" || task.kind === "thumbs") && task.info.proxy
          && task.info.proxy.status !== "ready" && needsProxy(task.info)) { i++; continue; }
      if (task.fast ? reads >= 2 : encodes >= 1) { i++; continue; }
      mediaQueue.splice(i, 1);
      if (task.fast) reads++; else encodes++;
      const generation = mediaGeneration;
      task.run().finally(() => {
        if (generation !== mediaGeneration) return;
        if (task.fast) reads--; else encodes--;
        scheduleMediaWork();
      });
      if (reads >= 2 && encodes) break;
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (S.active) V.pause(); }
    else if (S.active) { scheduleMediaWork(); V.requestFrame(); }
  });

  function enqueueMedia(kind, id, run, fast = false) {
    if (kind === "wave" || kind === "thumbs") fast = true;
    const rank = { proxy: 0, probe: 1, wave: 2, thumbs: 3 }[kind];
    mediaQueue.push({ kind, rank, id, doc: S.doc, info: mediaInfo(id), run, fast });
    scheduleMediaWork();
  }
  function scheduleMediaPaint() {
    if (mediaPaint || !S.active) return;
    mediaPaint = true;
    requestAnimationFrame(() => {
      mediaPaint = false;
      if (!S.active || !S.doc) return;
      if (!opening) V.renderTimeline();
      V.requestFrame();
      renderProxyState();
      if (S.selection.size) A.renderInspector?.();
    });
  }
  function ensureTimelineMedia() {
    for (const id of new Set(C.allClips(S.doc).map(({clip}) => clip.sourceId))) {
      if (id) A.ensureMedia(id);
    }
  }

  A.ensureMedia = (sourceId) => {
    const doc = S.doc;
    const source = doc?.sources[sourceId];
    if (!source) return;
    const info = mediaInfo(sourceId);
    if (info.started) return;
    info.started = true;
    if (source.kind === "video" && doc.settings.previewMode === "performance") A.requestProxy(sourceId, true);
    const projectId = doc.projectId;
    // A saved cut already has metadata for its generated video. The proxy,
    // waveform and thumbnail services still stat the file and validate cache keys.
    const reuseCut = S.narrationStage === "cut" && source.origin === "narration"
      && source.path === S.narrationSourcePath && source.kind === "video"
      && source.durationMs > 0 && source.durationMs === S.load.units[0]?.endMs
      && source.width > 0 && source.height > 0 && typeof source.hasAudio === "boolean"
      && typeof source.browserPlayable === "boolean" && source.videoCodec;
    const readProbe = () => reuseCut ? Promise.resolve({ ...source }) : call("probe", { path: source.path });
    enqueueMedia("probe", sourceId, () => readProbe().then(async (probe) => {
      if (probe.kind === "image") await V.prepareImage(source.path);
      if (S.doc !== doc || S.media.get(sourceId) !== info) return;
      info.probe = probe;
      Object.assign(source, { kind: probe.kind || source.kind, durationMs: probe.durationMs || source.durationMs, width: probe.width, height: probe.height, hasAudio: probe.hasAudio, videoCodec: probe.videoCodec, browserPlayable: probe.browserPlayable });
      if (probe.durationMs) {
        for (const { clip } of C.allClips(doc)) {
          if (clip.sourceId !== sourceId) continue;
          if (clip.autoLength && clip.role === "unit-animation") { clip.out = probe.durationMs; scheduleSave(); }
          else if (clip.out > probe.durationMs + 1 && (clip.autoLength || clip.out - probe.durationMs < 1500)) clip.out = Math.max(clip.in + C.MIN_CLIP_MS, probe.durationMs);
          delete clip.autoLength;
        }
        S.revision += 1;
      }
      if (probe.kind === "video" && !probe.browserPlayable && doc.settings.previewMode === "quality") {
        noteOnce(`codec-${sourceId}`, `「${source.name}」是 ${String(probe.videoCodec || "").toUpperCase()} 编码，画质优先模式下若无法解码会自动改用代理预览。`);
      }
      if (probe.kind === "video" && (doc.settings.previewMode === "performance" || !probe.browserPlayable)) A.requestProxy(sourceId);
      const current = () => S.doc === doc && S.media.get(sourceId) === info;
      const finish = () => {
        if (!current() || !S.active) return;
        V.scheduleDraw();
        // The filmstrip and waveform should be painted before Play is enabled.
        requestAnimationFrame(() => { if (current() && S.active) renderProxyState(); });
      };
      const fail = error => { if (current()) info.timelineError = error.message; };
      if (probe.hasAudio && probe.kind !== "image") {
        enqueueMedia("wave", sourceId, () => call("waveform", { projectId, path: source.path }).then((wave) => {
          if (!current()) return;
          if (!wave?.peaks) throw new Error("音频波形为空");
          const binary = atob(wave.peaks);
          const peaks = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1) peaks[index] = binary.charCodeAt(index);
          info.wave = { bucketMs: wave.bucketMs, peaks };
        }).catch(fail).finally(finish));
      }
      if (probe.kind === "video") {
        enqueueMedia("thumbs", sourceId, () => call("thumbnails", { projectId, path: source.path, rebuild: !!info.rebuildSheets }).then((thumbs) => {
          if (!current()) return;
          return V.prepareSheets(thumbs).then(() => {
            if (current()) { info.thumbs = thumbs; info.rebuildSheets = false; }
          }, error => {
            if (current()) info.rebuildSheets = true;
            throw error;
          });
        }).catch(fail).finally(finish));
      }
      scheduleMediaPaint();
    }).catch((error) => {
      if (S.doc !== doc || S.media.get(sourceId) !== info) return;
      if (!S.roughJobId && source.kind === "video") info.timelineError = error.message;
      else info.error = error.message;
      if (S.active) renderProxyState();
      noteOnce(`probe-${sourceId}`, `无法读取素材「${source.name}」：${error.message}`);
    }), true);
  };

  A.requestProxy = (sourceId, onTimeline = false) => {
    const doc = S.doc;
    const source = doc?.sources[sourceId];
    if (!source || source.kind !== "video") return;
    const info = mediaInfo(sourceId);
    if (info.proxy) return;
    if (!onTimeline && !C.allClips(doc).some(({ clip }) => clip.sourceId === sourceId)) return;
    const current = () => S.doc === doc && S.media.get(sourceId) === info;
    const pending = info.proxy = { status: "pending", percent: 0 };
    // Give the cached proxy first choice, then let the decoder try the original.
    if (!S.roughJobId && !opening) setTimeout(() => {
      if (!current() || info.proxy !== pending) return;
      pending.allowOriginal = true;
      if (S.active) V.requestFrame();
    }, 400);
    const request = { projectId: doc.projectId, path: source.path, rebuild: !!info.rebuildProxy };
    const ready = result => {
      if (!current()) return;
      if (!result?.path) throw new Error("预览文件未生成，请重试。");
      info.rebuildProxy = false;
      info.proxy = { status: "ready", path: result.path, percent: 100 };
      if (S.active) { renderProxyState(); V.requestFrame(); }
    };
    const failed = error => {
      if (!current()) return;
      info.proxy = { status: "failed", error: error.message };
      if (S.active) {
        renderProxyState();
        V.requestFrame();
        noteOnce(`proxy-${sourceId}`, `预览代理生成失败：${error.message}`);
      }
    };
    if (request.rebuild) {
      enqueueMedia("proxy", sourceId, () => call("proxy", request).then(ready).catch(failed));
      return;
    }
    // A cache hit must never wait behind a long transcode.
    enqueueMedia("proxy", sourceId, () => call("proxy", { ...request, cacheOnly: true }).then(result => {
      if (!current() || !info.proxy) return;
      if (result?.path) return ready(result);
      enqueueMedia("proxy", sourceId, () => call("proxy", request).then(ready).catch(failed));
    }).catch(failed), true);
  };

  A.onMediaError = (sourceId, url) => {
    const source = S.doc?.sources[sourceId];
    if (!source) return;
    const info = mediaInfo(sourceId);
    const original = C.fileUrl(source.path);
    if (url === original && source.kind === "video" && !info.decodeFailed) {
      info.decodeFailed = true;
      A.requestProxy(sourceId);
      renderProxyState();
      noteOnce(`decode-${sourceId}`, `「${source.name}」无法在预览中直接解码，已自动改用 540p 代理预览；导出仍使用原片。`);
      V.requestFrame();
    } else if (info.proxy?.path && url === C.fileUrl(info.proxy.path)) {
      info.proxy = { status: "failed", error: "预览文件无法解码" };
      info.rebuildProxy = true;
      renderProxyState();
    } else if (source.kind === "audio") {
      info.error = "音频无法解码，请检查原片";
      renderProxyState();
    }
  };

  function noteOnce(key, message) {
    if (toastOnce.has(key)) return;
    toastOnce.add(key);
    A.toast(message);
  }

  function needsProxy(info) {
    return S.doc.settings.previewMode === "performance" || info?.decodeFailed || info?.probe?.browserPlayable === false;
  }
  A.needsProxy = needsProxy;
  A.canUseOriginal = (source, info) => !S.roughJobId && !info?.decodeFailed &&
    (info?.probe?.browserPlayable ?? source.browserPlayable) !== false &&
    (info?.proxy?.allowOriginal || info?.proxy?.status === "failed");

  // Play, keyboard and transcript playback share one check. Only sources
  // used by visible tracks count, never unused files in the media library.
  function playbackWait() {
    if (!S.doc) return null;
    if (opening) return timelineWait(true) || { title: "正在绘制时间线" };
    if (S.narrationBusy === "import") return { title: "正在导入口播素材" };
    if (S.narrationStage === "analyzing") return { title: "正在分析口播", percent: S.analysisProgress };
    // The import/review workflow needs a complete timeline. In the editor
    // only the decoders at the playhead are required for playback.
    if (!S.roughJobId && C.mainTrack(S.doc).clips.some(clip => S.doc.sources[clip.sourceId]?.kind === "video")) {
      if (positioningDocument === S.doc) return { title: "正在定位时间线" };
      for (const { source } of V.playbackLayers()) {
        if (!source) continue;
        const info = S.media.get(source.id);
        const proxy = info?.proxy;
        if (info?.error) return { title: "口播预览准备失败", error: source.name + " · " + info.error };
        if (source.kind !== "video" || !needsProxy(info) || A.canUseOriginal(source, info)) continue;
        if (proxy?.status === "failed") return { title: "口播预览准备失败", error: source.name + " · " + proxy.error };
        if (proxy?.status !== "ready") return { title: "正在生成流畅预览", percent: proxy?.percent || 0 };
      }
      return !S.playing && !V.playersReady() ? { title: "正在载入播放器" } : null;
    }
    return timelineWait(false);
  }

  function timelineWait(entering) {
    const ids = new Set();
    for (const track of S.doc.tracks) {
      if (!track.hidden) for (const clip of track.clips) if (clip.sourceId) ids.add(clip.sourceId);
    }
    const progress = [];
    let probing = false, waveform = false, thumbnails = false;
    for (const id of ids) {
      const source = S.doc.sources[id];
      if (!source) continue;
      const info = S.media.get(id);
      const proxy = source.kind === "video" && needsProxy(info);
      const error = info?.error || info?.timelineError || (proxy && info?.proxy?.status === "failed" && info.proxy.error);
      if (error) return { title: "口播预览准备失败", error: source.name + " · " + error };
      if (source.kind === "image" && !entering) continue;
      if (!info?.probe) probing = true;
      if (proxy) progress.push(info?.proxy?.status === "ready" ? 100 : Math.min(99, info?.proxy?.percent || 0));
      if (info?.probe?.hasAudio && !info.wave) waveform = true;
      if (source.kind === "video" && !info?.thumbs) thumbnails = true;
    }
    if (probing) return { title: "正在读取口播素材" };
    if (progress.some(value => value < 100)) {
      return { title: "正在生成流畅预览", percent: Math.floor(progress.reduce((a, b) => a + b, 0) / progress.length) };
    }
    if (waveform || thumbnails) {
      const detail = [waveform && "音频波形", thumbnails && "视频缩略图"].filter(Boolean).join(" · ");
      return { title: "正在加载时间线", detail };
    }
    if (positioningDocument === S.doc) return { title: "正在定位时间线" };
    if (!S.playing && !V.playersReady(entering)) return { title: "正在载入播放器" };
    return null;
  }
  A.playbackWait = playbackWait;

  function renderPlaybackWait() {
    const wait = playbackWait();
    if (wait && S.playing) V.pause();
    const panel = root.querySelector("#stPreparing");
    const button = root.querySelector("#stPlayBtn");
    panel.hidden = !wait;
    button.disabled = !!wait;
    button.title = wait?.title || "播放 / 暂停（空格）";
    if (!wait) return;
    const bar = root.querySelector("#stPreparingProgress");
    bar.hidden = !!wait.error;
    if (wait.percent != null) bar.value = wait.percent;
    else bar.removeAttribute("value");
    root.querySelector("#stPreparingTitle").textContent = wait.title + (wait.percent != null ? " · " + wait.percent + "%" : "");
    root.querySelector("#stPreparingDetail").textContent = wait.error || wait.detail || "时间线就绪后即可播放";
    root.querySelector("#stRetryPreview").hidden = !wait.error;
  }

  function renderProxyState() {
    if (!built || !S.doc) return;
    updateOpening();
    renderPlaybackWait();
    const element = root.querySelector("#stProxyState");
    const pending = [];
    const failed = [];
    const entries = C.allClips(S.doc);
    const used = new Set(entries.map(({ clip }) => clip.sourceId));
    for (const [id, info] of S.media) {
      if (!S.doc.sources[id] || !used.has(id)) continue;
      if (info.error || info.timelineError) failed.push(info.error || info.timelineError);
      if (!info.proxy) continue;
      if (S.doc.settings.previewMode !== "performance" && !info.decodeFailed && info.probe?.browserPlayable !== false) continue;
      if (info.proxy.status === "pending") {
        const percent = info.proxy.percent || 0;
        pending.push(percent);
      }
      if (info.proxy.status === "failed") failed.push(`${S.doc.sources[id].name} · ${info.proxy.error}`);
    }
    element.disabled = !failed.length;
    element.title = failed.join("\n");
    if (S.narrationStage === "analyzing") {
      element.textContent = "正在准备口播";
      element.className = "st-proxy busy";
    } else if (pending.length && !failed.length) {
      element.textContent = `正在准备预览 · ${pending.length} 个 · ${Math.floor(pending.reduce((a, b) => a + b, 0) / pending.length)}%`;
      element.className = "st-proxy busy";
    } else if (failed.length) {
      element.textContent = '重试失败的预览';
      element.className = 'st-proxy busy';
    } else if (S.doc.settings.previewMode === "performance") {
      element.textContent = "性能优先 · 代理预览";
      element.className = "st-proxy ok";
    } else {
      element.textContent = "画质优先 · 原片预览";
      element.className = "st-proxy quality";
    }
  }
  A.renderProxyState = renderProxyState;

  // ---------- 选择 ----------

  A.select = (ids, primary) => {
    if (ids.length) S.selectedTrimCut = -1;
    S.selection = S.doc ? C.expandSelection(S.doc, ids.filter(Boolean)) : new Set();
    S.primaryId = primary && S.selection.has(primary) ? primary : [...S.selection].at(-1) || "";
    A.onSelectionChanged();
  };

  const visitedUnitRightTabs = new Set();
  A.preferredRightTabForUnit = (unitId) => {
    if (!unitId) return "chat";
    if (Studio.sceneEditor?.hasUnitAnimation?.(unitId) || Studio.sceneEditor?.target?.(unitId)) return "scene";
    const hasAnimClip = Boolean(S.doc?.tracks?.some((t) => t.type === "animation" && t.clips.some((c) => c.unitId === unitId && c.role === "unit-animation")));
    return hasAnimClip ? "scene" : "chat";
  };

  A.onSelectionChanged = () => {
    V.refreshClipClasses();
    V.updateSelectionBox();
    if (S.selection.size && !S.roughJobId) {
      const primary = C.findClip(S.doc, S.primaryId);
      if (primary?.clip?.unitId && (primary.track.type === "main" || primary.track.type === "animation")) {
        const unitId = primary.clip.unitId;
        const tab = A.preferredRightTabForUnit(unitId);
        visitedUnitRightTabs.add(unitId);
        if (S.rightTab !== tab) A.setRightTab(tab);
      }
    }
    A.renderInspector?.();
  };

  A.currentUnitId = () => appState()?.unitId || (typeof currentUnit === "function" ? currentUnit()?.id : ""); // eslint-disable-line no-undef

  // focusSkills：切到「输出预览 · 技能阅览」，为这个单元挑技能。
  A.selectUnit = (unitId, { focusSkills = false, silent = false } = {}) => {
    const appStateValue = appState();
    const unitChanged = Boolean(unitId && appStateValue && appStateValue.unitId !== unitId);
    const firstVisit = Boolean(unitId && !visitedUnitRightTabs.has(unitId));
    if (unitChanged) {
      const select = g("selectUnit");
      if (select) select(unitId, false);
      else appStateValue.unitId = unitId;
    }
    if (focusSkills || !silent) {
      A.focusUnitSkills?.();
      if (focusSkills) {
        const span = S.doc && C.unitSpans(S.doc).get(unitId);
        if (span && (S.time < span.start || S.time >= span.end)) V.seek(span.start);
      }
    }
    if (unitId && !S.roughJobId && (!silent || firstVisit || unitChanged)) {
      visitedUnitRightTabs.add(unitId);
      const preferredTab = A.preferredRightTabForUnit(unitId);
      if (!silent || firstVisit || S.rightTab === "params") {
        if (S.rightTab !== preferredTab) A.setRightTab(preferredTab);
      }
    }
    A.renderSkillHead?.();
    A.onCanvasUnitChanged?.();
    renderPlayerHead();
    V.renderTimeline();
  };

  A.unitStatus = (unitId) => {
    const unit = rendererUnit(unitId);
    try {
      if (unit && typeof unitRenderView === "function") { // eslint-disable-line no-undef
        const view = unitRenderView(unit); // eslint-disable-line no-undef
        const label = view.key === "running" && view.progress ? `${view.label} ${view.progress}%` : view.label;
        return { key: view.key, label };
      }
    } catch {}
    return { key: "ready", label: "待制作" };
  };

  function renderPlayerHead() {
    if (!built || !S.load) return;
    const unitId = A.currentUnitId();
    const unit = S.load.units.find((entry) => entry.unitId === unitId);
    root.querySelector("#stPlayerUnit").innerHTML = unit ? `<b>${String(unit.order).padStart(2, "0")}</b>${C.escape(unit.title || "")}` : "";
  }
  A.renderPlayerHead = renderPlayerHead;

  // ---------- 标签页 ----------

  A.setLeftTab = (tab, { silent = false } = {}) => {
    if (!root.querySelector(`[data-left-tab="${tab}"]`)) tab = "preview";
    S.leftTab = tab;
    for (const button of root.querySelectorAll("[data-left-tab]")) button.classList.toggle("active", button.dataset.leftTab === tab);
    for (const pane of root.querySelectorAll("[data-left-pane]")) pane.hidden = pane.dataset.leftPane !== tab;
    // 画布需要更大的面积：切到指导画布时左栏加宽。
    const wide = tab === "canvas";
    if (refs.main.classList.contains("st-wide-left") !== wide) {
      refs.main.classList.toggle("st-wide-left", wide);
      requestAnimationFrame(() => V.layoutStage());
    }
    if (tab !== "preview") A.pauseSkillVideos?.();
    if (tab === "resources" || tab === "text") A.loadLibrary?.();
    if (tab === "resources") A.renderResourcePane?.();
    if (tab === "text") A.renderTextPane?.();
    if (tab === "preview") A.onPreviewShown?.();
    if (tab === "canvas") A.showCanvasPane?.();
    void silent;
  };

  A.setRightTab = (tab) => {
    S.rightTab = tab;
    for (const button of root.querySelectorAll("[data-right-tab]")) button.classList.toggle("active", button.dataset.rightTab === tab);
    for (const pane of root.querySelectorAll("[data-right-pane]")) pane.hidden = pane.dataset.rightPane !== tab;
    if (tab === "scene") Studio.sceneEditor?.sync(true);
    if (tab === "chat") requestAnimationFrame(() => { const messages = document.querySelector("#chatMessages"); if (messages) messages.scrollTop = messages.scrollHeight; });
  };

  function renderAllPanels() {
    renderPlayerHead();
    renderProxyState();
    if (S.leftTab === "resources") A.renderResourcePane?.();
    if (S.leftTab === "text") A.renderTextPane?.();
    A.renderSkillHead?.();
    A.renderInspector?.();
    updateToolbar();
    updateTimeDisplay();
  }
  A.renderAllPanels = renderAllPanels;

  // ---------- 设置 ----------

  function syncSettingsUi() {
    if (!S.doc) return;
    for (const button of root.querySelectorAll("[data-preview-mode]")) button.classList.toggle("active", button.dataset.previewMode === S.doc.settings.previewMode);
    root.querySelector("#stCaptionToggle").checked = S.doc.settings.captions !== false;
    refs.caption.hidden = S.doc.settings.captions === false;
    syncRatio();
    updateToolbar();
    A.onZoomChanged(S.doc.settings.pxPerMs);
  }

  A.setPreviewMode = (mode) => {
    if (!S.doc || !["performance", "quality"].includes(mode)) return;
    V.pause();
    S.doc.settings.previewMode = mode;
    if (mode === "performance") {
      for (const id of new Set(C.allClips(S.doc).map(({clip}) => clip.sourceId))) A.requestProxy(id, true);
    }
    scheduleMediaWork();
    syncSettingsUi();
    renderProxyState();
    V.requestFrame();
    scheduleSave();
    A.toast(mode === "performance" ? "性能优先：使用视频代理和低分辨率动画预览，导出仍按原片画质。" : "画质优先：直接播放原片；若原片编码无法解码会自动退回代理。");
  };

  function presetFor(w,h) {
    return Object.keys(C.RATIOS).find(k=>C.RATIOS[k][0]===w && C.RATIOS[k][1]===h);
  }
  function syncRatio() {
    if (!S.doc) return;
    const select=root.querySelector("#stRatioSelect");
    const {width,height}=S.doc.canvas;
    const preset=presetFor(width,height);
    select.querySelector('[value="custom"]').textContent=preset?"自定义尺寸…":"修改自定义尺寸…";
    select.querySelector('[value="current"]')?.remove();
    if (!preset) select.add(new Option(width+"×"+height,"current"),0);
    select.value=preset || "current";
  }
  function applySize(width,height) {
    const gcd=(a,b)=>b?gcd(b,a%b):a;
    const d=gcd(width,height);
    const ratio=presetFor(width,height) || (width/d)+":"+(height/d);
    A.commit("修改画面比例", () => { S.doc.canvas = { ...S.doc.canvas, width, height, ratio }; });
    V.layoutStage();
  }
  A.setRatio=ratio=>{
    if(S.doc && Object.hasOwn(C.RATIOS,ratio)) applySize(...C.RATIOS[ratio]);
  };

  A.toggleSetting = (key) => {
    if (!S.doc) return;
    S.doc.settings[key] = !S.doc.settings[key];
    if (key === "previewAxis" && !S.doc.settings.previewAxis) { S.hoverTime = null; refs.hoverLine.hidden = true; V.renderFrame(); }
    updateToolbar();
    scheduleSave();
    const names = { snapping: "自动吸附", linkage: "联动", previewAxis: "预览轴" };
    A.toast(`${names[key]}已${S.doc.settings[key] ? "开启" : "关闭"}`);
  };

  A.setTool = (tool) => {
    S.tool = tool === "split" ? "split" : "select";
    root.classList.toggle("tool-split", S.tool === "split");
    if (S.tool !== "split") refs.razor.hidden = true;
    updateToolbar();
  };

  function updateToolbar() {
    if (!built || !S.doc) return;
    root.querySelector("#stReviewNarrationBtn").hidden = !S.roughJobId || !['cut', 'proofread', 'mapping'].includes(S.narrationStage);
    for (const button of root.querySelectorAll("[data-toggle]")) button.classList.toggle("active", Boolean(S.doc.settings[button.dataset.toggle]));
    for (const button of root.querySelectorAll("[data-tool]")) button.classList.toggle("active", button.dataset.tool === S.tool);
    root.querySelector('[data-cmd="undo"]').disabled = !S.history.undo.length;
    root.querySelector('[data-cmd="redo"]').disabled = !S.history.redo.length;
    // 剪辑建议按钮显示控制
    const isEditing = S.doc.narrationTrimSuggestions?.phase === "editing";
    root.querySelector("#stTrimSuggestSep").hidden = !isEditing;
    root.querySelector("#stConfirmTrimBtn").hidden = !isEditing;
    root.querySelector("#stCancelTrimBtn").hidden = !isEditing;
    root.querySelector("#stAddTrimCutBtn").hidden = !isEditing;
    root.querySelector("#stSkipCutsLabel").hidden = !isEditing;

    // 更新跳过复选框状态
    if (isEditing) {
      const checkbox = root.querySelector("#stSkipCutsCheckbox");
      if (checkbox) {
        checkbox.checked = S.doc.narrationTrimSuggestions.skipCuts !== false;
      }
    }
  }
  A.updateToolbar = updateToolbar;

  A.updateTrimCut = (edge, value) => {
    if (S.narrationBusy) return;
    const suggestions = S.doc?.narrationTrimSuggestions;
    const cut = suggestions?.cuts[S.selectedTrimCut];
    if (!cut || !Number.isFinite(Number(value))) return;
    const bounds = C.trimCutBounds(S.doc, S.selectedTrimCut);
    A.commit("调整黄条区域", () => {
      cut[edge] = edge === "startMs"
        ? C.clamp(Math.round(Number(value)), Math.max(bounds.min, cut.startMs - bounds.available), cut.endMs - 1)
        : C.clamp(Math.round(Number(value)), cut.startMs + 1, Math.min(bounds.max, cut.endMs + bounds.available));
      C.bindTrimSuggestions(S.doc);
    });
  };

  A.restoreTrimCut = () => {
    if (S.narrationBusy) return;
    const suggestions = S.doc?.narrationTrimSuggestions;
    if (!suggestions?.cuts[S.selectedTrimCut]) return;
    A.commit("恢复黄条区域", () => {
      suggestions.cuts.splice(S.selectedTrimCut, 1);
      S.selectedTrimCut = -1;
    });
  };

  A.onZoomChanged = (value) => {
    if (!built) return;
    const { min, max } = V.zoomRange();
    root.querySelector("#stZoom").value = String(Math.round(Math.log(value / min) / Math.log(max / min) * 1000));
    scheduleSave(1500);
  };

  // ---------- 修改、撤销、保存 ----------

  function refreshAssetsPreview() {
    if (S.active && S.leftTab === "preview" && appState()?.previewMode === "assets") A.onPreviewShown?.();
  }

  function afterChange() {
    if (S.load && !S.roughJobId) C.syncPresenterSelections(S.doc, S.load);
    S.revision += 1;
    syncRatio();
    S.time = C.clamp(S.time, 0, C.timelineDuration(S.doc));
    const alive = new Set(C.allClips(S.doc).map((entry) => entry.clip.id));
    S.selection = C.expandSelection(S.doc, [...S.selection].filter((id) => alive.has(id)));
    if (!S.selection.has(S.primaryId)) S.primaryId = [...S.selection].at(-1) || "";
    ensureTimelineMedia();
    renderProxyState();
    refreshAssetsPreview();
    V.invalidateCaption();
    V.renderTimeline();
    V.renderFrame();
    A.renderInspector?.();
    updateToolbar();
    updateTimeDisplay();
    if (S.roughJobId && S.narrationStage === 'rough') Studio.narration?.saveTrimSuggestions?.(S.doc.narrationTrimSuggestions);
    scheduleSave();
  }
  A.afterChange = afterChange;

  A.commit = (label, mutate) => {
    if (!S.doc || S.narrationBusy) return;
    V.pause();
    const before = C.snapshot(S.doc);
    mutate();
    const after = C.snapshot(S.doc);
    if (before === after) { V.renderTimeline(); return; }
    S.history.undo.push({ label, snapshot: before });
    if (S.history.undo.length > S.history.limit) S.history.undo.shift();
    S.history.redo = [];
    afterChange();
  };

  A.commitGesture = (before, label) => {
    if (!S.doc) return;
    if (before !== C.snapshot(S.doc)) {
      S.history.undo.push({ label, snapshot: before });
      if (S.history.undo.length > S.history.limit) S.history.undo.shift();
      S.history.redo = [];
    }
    afterChange();
  };

  function undo() {
    const entry = S.history.undo.pop();
    if (!entry) return;
    S.history.redo.push({ label: entry.label, snapshot: C.snapshot(S.doc) });
    C.restore(S.doc, entry.snapshot);
    afterChange();
    V.layoutStage();
    A.toast(`已撤销：${entry.label}`);
  }

  function redo() {
    const entry = S.history.redo.pop();
    if (!entry) return;
    S.history.undo.push({ label: entry.label, snapshot: C.snapshot(S.doc) });
    C.restore(S.doc, entry.snapshot);
    afterChange();
    V.layoutStage();
    A.toast(`已恢复：${entry.label}`);
  }

  function scheduleSave(delay = 900) {
    if (!S.doc || (S.roughJobId && !['cut', 'proofread', 'mapping'].includes(S.narrationStage))) return;
    S.dirty = true;
    setSaveState("未保存");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = 0; save(); }, delay);
  }
  A.scheduleSave = scheduleSave;

  function flushSave({ requireSaved = false } = {}) {
    const doc = S.doc;
    if (saveTimer || (requireSaved && S.dirty)) { clearTimeout(saveTimer); saveTimer = 0; save(); }
    if (!requireSaved) return saving;
    return saving.then(failure => {
      if (failure?.doc === doc) throw failure.error;
    });
  }
  A.flushSave = flushSave;

  function save() {
    const doc = S.doc;
    const load = S.load;
    if (!doc || !load || (S.roughJobId && !['cut', 'proofread', 'mapping'].includes(S.narrationStage))) return saving;
    doc.updatedAt = new Date().toISOString();
    const timeline = C.buildTimelineExport(doc, load, V.mapped(), { resourceLibrary: A.resourceLibraryInfo?.() || null });
    const payload = { projectId: doc.projectId, document: JSON.parse(JSON.stringify(doc)), timeline,
      sourcePath: S.narrationSourcePath || "" };
    setSaveState("保存中…");
    const narrationDraft = Boolean(S.roughJobId);
    saving = saving.then(() => narrationDraft ? call("narrationSave", payload) : call("save", payload)).then((result) => {
      S.dirty = false;
      if (S.doc === doc) setSaveState(`已自动保存 ${new Date(result.savedAt).toLocaleTimeString("zh-CN", { hour12: false })}`);
    }).catch((error) => {
      setSaveState("保存失败");
      noteOnce(`save-${error.message}`, `剪辑工程保存失败：${error.message}`);
      return { doc, error };
    });
    return saving;
  }
  A.saveNow = () => { clearTimeout(saveTimer); saveTimer = 0; return save(); };

  function setSaveState(text) {
    if (built) root.querySelector("#stSaveState").textContent = text;
  }

  // ---------- 时间显示 ----------

  function updateTimeDisplay() {
    if (!built || !S.doc) return;
    const fps = S.doc.canvas.fps;
    root.querySelector("#stTimeNow").textContent = C.formatTimecode(S.time, fps);
    const total = C.formatTimecode(C.timelineDuration(S.doc), fps);
    root.querySelector("#stTimeTotal").textContent = total;
    root.querySelector("#stTopDuration").textContent = `时长 ${total}`;
  }

  let lastDisplayedSecond = -1;
  A.onFrame = (time) => {
    if (!built || !S.doc) return;
    Studio.sceneEditor?.frame(time);
    window.studioReview?.frame(time);
    const frame = Math.floor(time / (1000 / S.doc.canvas.fps));
    if (frame !== lastDisplayedSecond) {
      lastDisplayedSecond = frame;
      root.querySelector("#stTimeNow").textContent = C.formatTimecode(time, S.doc.canvas.fps);
    }
  };

  A.onTimeChanged = () => {
    updateTimeDisplay();
    if (!S.playing && !window.unitSkillPicker?.isOpen()) {
      const list = V.mapped();
      void list;
      const unitSpan = [...C.unitSpans(S.doc).entries()].find(([, span]) => S.time >= span.start && S.time < span.end);
      if (unitSpan && unitSpan[0] !== A.currentUnitId() && !S.selection.size) {
        // 播放头进入另一个单元时，智能助手与输出预览的上下文跟着切换。
        A.selectUnit(unitSpan[0], { silent: true });
      }
    }
  };

  A.onPlayState = (playing) => {
    if (playing) window.studioReview?.leave();
    if (!built) return;
    const button = root.querySelector("#stPlayBtn");
    button.textContent = playing ? "❚❚" : "▶";
    button.classList.toggle("playing", playing);
    if (!playing) A.onTimeChanged(S.time);
  };

  A.onTransformLive = () => A.syncInspectorValues?.();

  function stepFrame(direction) {
    if (!S.doc) return;
    if (S.playing) V.pause();
    const frame = 1000 / S.doc.canvas.fps;
    V.seek(Math.round(S.time / frame) * frame + direction * frame);
  }

  // ---------- 剪辑命令 ----------

  function targetClipsAtPlayhead() {
    const time = S.time;
    const selected = [...S.selection].map((id) => C.findClip(S.doc, id)).filter((entry) => entry && time > entry.clip.start && time < C.clipEnd(entry.clip));
    if (selected.length) return selected;
    const main = C.mainTrack(S.doc).clips.find((clip) => time > clip.start && time < C.clipEnd(clip));
    return main ? [{ track: C.mainTrack(S.doc), clip: main }] : [];
  }

  function playheadUnitSpan() {
    for (const [unitId, span] of C.unitSpans(S.doc)) if (S.time >= span.start && S.time < span.end) return { unitId, ...span };
    return null;
  }

  function selectedEntries() {
    return [...S.selection].map((id) => C.findClip(S.doc, id)).filter(Boolean);
  }

  const canDelete = ({ track }) => !track.locked && !track.presenterSelections;
  const canSeparate = ({ track }) => C.isMaterialTrack(track) && !track.locked && !track.independent;

  function deleteSelection(ripple = false) {
    const entries = selectedEntries();
    if (!entries.length) return A.toast("请先选中要删除的片段");
    const ids = entries.filter(canDelete).map(({ clip }) => clip.id);
    if (!ids.length) {
      return A.toast(entries.every(({ track }) => track.presenterSelections)
        ? "真人出镜片段由文稿标注生成，可在文稿中移除对应标注"
        : "轨道已锁定，解锁后可删除片段");
    }
    A.commit(ripple ? "波纹删除" : "删除", () => C.deleteClips(S.doc, ids, { ripple, linkage: S.doc.settings.linkage }));
  }

  const commands = {
    undo, redo,
    combine: () => {
      if (!C.combinableClips(S.doc, S.selection).length) return;
      A.commit("组合", () => {
        S.selection = new Set(C.combineClips(S.doc, S.selection));
        S.primaryId = [...S.selection][0];
      });
    },
    ungroup: () => {
      const group = A.selectedGroup();
      if (!group || C.mainTrack(S.doc).locked) return;
      A.commit("解除组合", () => { for (const clip of group) delete clip.groupId; });
    },
    split: () => {
      const targets = targetClipsAtPlayhead().filter((entry) => !entry.track.locked);
      if (!targets.length) return A.toast("播放头下没有可分割的片段");
      A.commit("分割", () => {
        const splitIds = [];
        for (const entry of targets) {
          const right = C.splitClip(S.doc, entry.clip.id, S.time);
          if (right) splitIds.push(right.id);
        }
        if (splitIds.length) {
          S.selection = new Set(splitIds);
          S.primaryId = splitIds[0];
          S.selectedTrimCut = -1;
        }
      });
    },
    trimLeft: () => {
      const targets = targetClipsAtPlayhead().filter((entry) => !entry.track.locked);
      if (!targets.length) return A.toast("播放头下没有可裁剪的片段");
      let newTime = S.time;
      A.commit("向左裁剪", () => {
        for (const entry of targets) {
          const startBefore = entry.clip.start;
          C.trimAt(S.doc, entry.clip.id, S.time, "left", S.doc.settings.linkage);
          if (entry.track.type === "main") newTime = startBefore;
        }
      });
      V.seek(newTime);
    },
    trimRight: () => {
      const targets = targetClipsAtPlayhead().filter((entry) => !entry.track.locked);
      if (!targets.length) return A.toast("播放头下没有可裁剪的片段");
      A.commit("向右裁剪", () => { for (const entry of targets) C.trimAt(S.doc, entry.clip.id, S.time, "right", S.doc.settings.linkage); });
    },
    delete: () => deleteSelection(),
    rippleDelete: () => deleteSelection(true),
    independentTracks: () => A.commit("移到独立轨道", () => C.moveToIndependentTracks(S.doc, S.selection)),
    materialTrackUp: () => A.commit("上移素材轨道", () => C.moveMaterialTrack(S.doc, C.findClip(S.doc, S.primaryId)?.track, -1)),
    materialTrackDown: () => A.commit("下移素材轨道", () => C.moveMaterialTrack(S.doc, C.findClip(S.doc, S.primaryId)?.track, 1)),
    copy: () => {
      const entries = [...S.selection].map((id) => C.findClip(S.doc, id)).filter(Boolean)
        .sort((a, b) => a.clip.start - b.clip.start);
      if (!entries.length) return;
      const first = Math.min(...entries.map((entry) => entry.clip.start));
      S.clipboard = entries.map((entry) => ({ trackType: entry.track.type, trackId: entry.track.id, clip: C.clone(entry.clip), offset: entry.clip.start - first }));
      A.toast(`已复制 ${entries.length} 个片段`);
    },
    cut: () => { commands.copy(); commands.delete(); },
    paste: () => {
      if (!S.clipboard?.length) return;
      const pasted = [];
      A.commit("粘贴", () => {
        const mainClips = [];
        const overlays = [];
        const groups = new Map();
        for (const item of S.clipboard) {
          const clip = { ...C.clone(item.clip), id: C.uid(item.trackType === "main" ? "n" : "c"), start: S.time + item.offset };
          if (item.trackType === "main") {
            if (clip.groupId) {
              if (!groups.has(clip.groupId)) groups.set(clip.groupId, C.uid("g"));
              clip.groupId = groups.get(clip.groupId);
            }
            mainClips.push(clip);
          } else {
            if (clip.role === "unit-animation" || clip.role === "presenter-selection") clip.role = "overlay";
            overlays.push({ clip, trackId: item.trackId });
          }
          pasted.push(clip.id);
        }
        if (mainClips.length) C.mutateMain(S.doc, (track) => {
          const next = C.clipBlocks(track).find((block) => S.time < C.clipEnd(block.at(-1)));
          track.clips.splice(next ? track.clips.indexOf(next[0]) : track.clips.length, 0, ...mainClips);
        }, { linkage: S.doc.settings.linkage });
        for (const { clip, trackId } of overlays) {
          C.placeOnTrack(S.doc, clip, S.doc.tracks.find((track) => track.id === trackId) || null);
        }
      });
      A.select(pasted);
    },
    selectAll: () => A.select(C.allClips(S.doc).map((entry) => entry.clip.id)),
    speed: () => {
      if (!S.selection.size) return A.toast("先选中一个视频或音频片段，再在右侧「参数」里调整变速");
      A.setRightTab("params");
      A.focusInspectorSection?.("speed");
    },
    captions: () => (A.openCaptionModal ? A.openCaptionModal() : A.generateCaptions?.()),
    zoomIn: () => V.zoomBy(1.4),
    zoomOut: () => V.zoomBy(1 / 1.4),
    fit: () => V.zoomToFit(),
    nudgeLeft: () => nudge(-1),
    nudgeRight: () => nudge(1),
    nudgeLeftLarge: () => nudge(-10),
    nudgeRightLarge: () => nudge(10),
    prevEdit: () => {
      const points = C.editPoints(S.doc);
      const previous = [...points].reverse().find((point) => point < S.time - 1);
      V.seek(previous ?? 0);
    },
    nextEdit: () => {
      const points = C.editPoints(S.doc);
      const next = points.find((point) => point > S.time + 1);
      if (next !== undefined) V.seek(next);
    },
    unitTemplate: () => {
      const span = playheadUnitSpan();
      if (span) A.selectUnit(span.unitId, { focusSkills: true });
    },
    export: () => A.openExport?.(),
    save: () => A.saveNow().then(() => A.toast("剪辑工程与逐字时间线已保存")),
    confirmTrimSuggestions: () => {
      if (!S.doc?.narrationTrimSuggestions || S.doc.narrationTrimSuggestions.phase !== "editing") return;
      Studio.narration?.applyTrimSuggestions?.(S.doc.narrationTrimSuggestions);
    },
    cancelTrimSuggestions: () => {
      if (!S.doc?.narrationTrimSuggestions) return;
      Studio.narration?.cancelTrimSuggestions?.();
    },
    addTrimCut: () => {
      if (S.narrationBusy) return;
      if (!S.doc?.narrationTrimSuggestions || S.doc.narrationTrimSuggestions.phase !== "editing") return;
      const cuts = S.doc.narrationTrimSuggestions.cuts;
      const time = Math.round(S.time);
      const duration = Math.floor(C.mainTrack(S.doc).clips.reduce((end, clip) => Math.max(end, C.clipEnd(clip)), 0));
      if (time < 0 || time > duration) return A.toast('请先将播放头移到口播片段上。');
      V.pause();
      const existing = cuts.findIndex(cut => time >= cut.startMs && time < cut.endMs);
      if (existing >= 0) {
        S.selection.clear(); S.primaryId = '';
        S.selectedTrimCut = existing;
        V.renderTimeline(); A.openNarrationReview(); A.renderInspector?.();
        return;
      }
      const index = cuts.findIndex(cut => cut.startMs >= time);
      const slot = index < 0 ? cuts.length : index;
      const available = Math.floor(duration - cuts.reduce((sum, cut) => sum + cut.endMs - cut.startMs, 0) - 100);
      if (available <= 0) return A.toast('此处没有可新增的剪辑空间。');
      let startMs = Math.max(0, cuts[slot - 1]?.endMs ?? 0, time - 1000);
      let endMs = Math.min(duration, cuts[slot]?.startMs ?? duration, time + 1000);
      // 默认以播放头为中心；空间不足时缩短，并至少保留 100 毫秒口播。
      if (endMs - startMs > available) {
        const right = Math.min(endMs - time, Math.ceil(available / 2));
        const left = Math.min(time - startMs, available - right);
        startMs = time - left;
        endMs = Math.min(endMs, time + available - left);
      }
      if (endMs <= startMs) return A.toast('此处没有可新增的剪辑空间。');
      A.commit("添加黄条区域", () => {
        cuts.splice(slot, 0, { startMs, endMs });
        C.bindTrimSuggestions(S.doc);
        S.selection.clear(); S.primaryId = '';
        S.selectedTrimCut = slot;
      });
      A.openNarrationReview(); A.renderInspector?.();
    },
  };

  function nudge(frames) {
    const entries = [...S.selection].map((id) => C.findClip(S.doc, id)).filter((entry) => entry && entry.track.type !== "main" && !entry.track.locked);
    if (!entries.length) return stepFrame(frames > 0 ? 1 : -1);
    const delta = frames * (1000 / S.doc.canvas.fps);
    A.commit("微移片段", () => {
      for (const entry of entries) entry.clip.start = Math.max(0, entry.clip.start + delta);
      C.resolveOverlaps(S.doc);
    });
  }

  A.run = (name) => {
    if (!S.doc) return;
    const command = commands[name];
    if (command) command();
  };

  // ---------- 添加素材 ----------

  A.addMediaAt = (media, time, track = null, newTrack = false) => {
    if (!S.doc || S.narrationBusy || !media?.path) return;
    const kind = media.kind || C.mediaKind(media.path);
    if (!kind) return A.toast("不支持的素材类型");
    const source = C.ensureSource(S.doc, media.path, { kind, name: media.name || C.baseName(media.path), durationMs: media.durationMs, width: media.width, height: media.height, hasAudio: media.hasAudio, unitId: media.unitId });
    const clip = C.mediaClip(source, Math.max(0, time), { durationMs: kind === "image" ? 4000 : source.durationMs || 5000, unitId: media.unitId || "" });
    if (!source.durationMs && kind !== "image") clip.autoLength = true;
    A.commit("添加素材", () => {
      const target = (kind === "audio" ? track?.type === "audio" : C.isMaterialTrack(track)) ? track : null;
      if (newTrack) C.createClipTrack(S.doc, clip);
      else C.placeOnTrack(S.doc, clip, target);
      if (["import", "library"].includes(media.origin) && !S.doc.imports.includes(media.path)) S.doc.imports.push(media.path);
    });
    A.select([clip.id], clip.id);
  };

  A.addFilesAt = async (files, time, track, newTrack = false) => {
    const doc = S.doc;
    let cursor = time;
    for (const file of files) {
      const path = studioApi?.getPathForFile?.(file);
      if (!path || !C.mediaKind(path)) continue;
      try {
        const probe = await call("probe", { path });
        if (S.doc !== doc || !S.active) return;
        A.addMediaAt({ ...probe, origin: "import" }, cursor, track, newTrack);
        cursor += probe.kind === "image" ? 4000 : probe.durationMs || 4000;
      } catch (error) {
        A.toast(`无法导入 ${file.name}：${error.message}`);
      }
    }
  };

  // ---------- 特殊片尾原子化技能（独立在片尾末尾添加并实时显示制作中） ----------

  let outroProgressBound = false;
  function ensureOutroProgressListener() {
    if (outroProgressBound || typeof studioApi?.onOutroProgress !== "function") return;
    outroProgressBound = true;
    studioApi.onOutroProgress((payload) => {
      if (!payload || !S.doc || payload.projectId !== S.projectId) return;
      const track = C.mainTrack(S.doc);
      const clip = track.clips.find((c) => c.id === payload.clipId || (c.role === "outro" && c.pendingOutro));
      if (!clip) return;
      clip.outroPercent = Number(payload.percent || 0);
      clip.outroStatus = String(payload.message || "片尾制作中…");
      V.renderTimeline?.();
    });
  }

  A.generateOutroTail = async (skill) => {
    if (!S.doc || !S.projectId) return A.toast("请先打开一个项目进入剪辑台");
    if (S.narrationBusy) return A.toast("口播流程正在处理中，请稍候再添加片尾");
    if (S.outroBusy) return A.toast("片尾谢幕动画正在制作中，请稍候…");
    ensureOutroProgressListener();

    const doc = S.doc;
    const projectId = S.projectId;
    const main = C.mainTrack(doc);
    // 移除旧的片尾片段（如果之前生成过）
    main.clips = main.clips.filter((c) => c.role !== "outro");
    const tailStart = main.clips.reduce((end, c) => Math.max(end, C.clipEnd(c)), 0);

    const placeholderId = C.uid("outro");
    const placeholder = {
      id: placeholderId,
      type: "media",
      role: "outro",
      kind: "video",
      unitId: "",
      sourceId: "",
      name: skill?.title || "片尾谢幕动画",
      start: tailStart,
      in: 0,
      out: 10380,
      speed: 1,
      transform: C.defaultTransform(),
      color: C.defaultColor(),
      volume: 1,
      muted: false,
      pendingOutro: true,
      outroPercent: 0,
      outroStatus: "正在总结全篇与溯源素材…",
    };

    S.outroBusy = true;
    main.clips.push(placeholder);
    A.select([placeholderId], placeholderId);
    V.renderTimeline?.();
    V.seek?.(Math.max(0, tailStart - 500));
    A.toast("已在时间线片尾添加制作中占位，正在总结全篇并生成谢幕动画…");

    try {
      const result = await call("generateOutro", {
        projectId,
        skillId: skill?.id || "",
        clipId: placeholderId,
      });
      if (S.doc !== doc || S.projectId !== projectId) return;
      const source = C.ensureSource(doc, result.outputPath, {
        kind: "video",
        name: skill?.title || "片尾谢幕动画",
        durationMs: result.probe?.durationMs || 10380,
        width: result.probe?.width || 1920,
        height: result.probe?.height || 1080,
        hasAudio: result.probe?.hasAudio !== false,
      });
      const currentMain = C.mainTrack(doc);
      const target = currentMain.clips.find((c) => c.id === placeholderId);
      if (target) {
        target.sourceId = source.id;
        target.out = Math.max(1000, result.probe?.durationMs || 10380);
        target.pendingOutro = false;
        target.outroPercent = 100;
        target.outroStatus = "";
      }
      V.renderTimeline?.();
      V.renderPreview?.();
      await A.saveNow?.();
      A.toast("片尾谢幕动画已生成并添加到时间线末尾");
    } catch (error) {
      if (S.doc === doc) {
        const currentMain = C.mainTrack(doc);
        currentMain.clips = currentMain.clips.filter((c) => c.id !== placeholderId);
        V.renderTimeline?.();
      }
      A.toast(`片尾生成失败：${error?.message || error}`);
    } finally {
      S.outroBusy = false;
    }
  };

  A.onClipDoubleClick = (clipId) => {
    const found = C.findClip(S.doc, clipId);
    if (!found) return;
    if (found.clip.unitId) A.selectUnit(found.clip.unitId, { focusSkills: true });
    if (found.clip.type === "text") { A.setRightTab("params"); A.focusInspectorSection?.("text"); }
  };

  // ---------- 文字渲染（预览与导出共用） ----------

  A.textRaster = (clip, scale = 1) => {
    const text = clip.text || {};
    const key = JSON.stringify([text, scale]);
    let entry = rasterCache.get(key);
    if (entry) return entry;
    const fontSize = Math.max(8, Number(text.fontSize) || 72);
    const fontReady = A.fontReady ? A.fontReady(text) : true;
    const family = fontReady && text.fontFamily && text.fontFamily !== C.DEFAULT_FONT.family ? `"${text.fontFamily}", ` : "";
    const weight = text.bold ? 700 : Number(text.fontWeight) || 400;
    const font = `${weight} ${fontSize * scale}px ${family}"Microsoft YaHei", "PingFang SC", sans-serif`;
    const mainLines = String(text.content || " ").split(/\r?\n/);
    const showSub = Boolean(text.bilingual && String(text.subContent || "").trim());
    const subSize = Math.max(10, Number(text.subFontSize) || Math.round(fontSize * 0.5));
    const subFont = `italic 400 ${subSize * scale}px Georgia, "Times New Roman", "Microsoft YaHei", serif`;
    const subLines = showSub ? String(text.subContent || "").split(/\r?\n/) : [];

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    const stroke = Math.max(0, Number(text.strokeWidth) || 0);
    const shadowBlur = Math.max(0, Number(text.shadowBlur) || 0);
    const shadowOffY = Number(text.shadowOffsetY) || 0;
    const accentW = text.accentBar ? Math.max(4, Math.round(fontSize * 0.14)) * scale : 0;
    const padX = (stroke + Math.max(shadowBlur * 0.5, text.background ? fontSize * 0.42 : 10)) * scale + (accentW ? accentW + 12 * scale : 0);
    const padY = (stroke + Math.max(shadowBlur * 0.5 + Math.abs(shadowOffY), text.background ? fontSize * 0.28 : 8)) * scale;
    const lineHeight = fontSize * 1.32 * scale;
    const subLineHeight = subSize * 1.35 * scale;
    const subGap = showSub ? Math.max(4, fontSize * 0.12) * scale : 0;

    context.font = font;
    const mainWidths = mainLines.map((line) => context.measureText(line || " ").width);
    context.font = subFont;
    const subWidths = subLines.map((line) => context.measureText(line || " ").width);

    const maxTextW = Math.max(...mainWidths, ...(subWidths.length ? subWidths : [0]), fontSize * scale);
    const width = Math.ceil(maxTextW + padX * 2);
    const height = Math.ceil(mainLines.length * lineHeight + (showSub ? subGap + subLines.length * subLineHeight : 0) + padY * 2);
    canvas.width = width;
    canvas.height = height;
    context.textBaseline = "middle";
    context.lineJoin = "round";

    if (text.background) {
      context.fillStyle = text.background;
      const radius = fontSize * 0.22 * scale;
      context.beginPath();
      context.roundRect(0, 0, width, height, radius);
      context.fill();
    }
    if (accentW) {
      context.fillStyle = text.accentBar;
      context.fillRect(10 * scale, padY * 0.65, accentW, height - padY * 1.3);
    }

    const drawLines = (arr, widths, fnt, lh, yStart, fillColor, strokeScale) => {
      context.font = fnt;
      arr.forEach((line, index) => {
        const lw = widths[index];
        const x = text.align === "left" ? padX : text.align === "right" ? width - padX - lw : (width - lw) / 2;
        const y = yStart + lh * (index + 0.5);
        if (shadowBlur && text.shadowColor) {
          context.shadowColor = text.shadowColor;
          context.shadowBlur = shadowBlur * scale;
          context.shadowOffsetY = shadowOffY * scale;
        } else {
          context.shadowColor = "transparent";
          context.shadowBlur = 0;
          context.shadowOffsetY = 0;
        }
        if (stroke) {
          context.strokeStyle = text.strokeColor || "#000";
          context.lineWidth = stroke * 2 * strokeScale * scale;
          context.strokeText(line, x, y);
        }
        context.fillStyle = fillColor;
        context.fillText(line, x, y);
      });
    };

    drawLines(mainLines, mainWidths, font, lineHeight, padY, text.color || "#fff", 1);
    if (showSub) {
      const subY = padY + mainLines.length * lineHeight + subGap;
      drawLines(subLines, subWidths, subFont, subLineHeight, subY, text.subColor || "#dcd8ce", 0.65);
    }

    entry = { url: canvas.toDataURL("image/png"), width: width / scale, height: height / scale, pixelWidth: width, pixelHeight: height };
    if (!fontReady) return entry;
    rasterCache.set(key, entry);
    if (rasterCache.size > 240) rasterCache.delete(rasterCache.keys().next().value);
    return entry;
  };

  // ---------- 右键菜单 ----------

  A.selectedGroup = () => {
    if (!S.doc || S.selection.size < 2) return null;
    return C.clipBlocks(C.mainTrack(S.doc)).find((block) => block.length === S.selection.size
      && block.every((clip) => S.selection.has(clip.id))) || null;
  };

  async function resetStudioUnit(clipId) {
    const doc = S.doc;
    const hit = C.findClip(doc, clipId);
    const unit = S.load?.units.find(row => row.unitId === hit?.clip.unitId);
    if (!unit || hit.track !== C.mainTrack(doc) || S.roughJobId || S.narrationBusy) return;
    const id = unit.unitId;
    await A.saveNow();
    if (!await call("resetUnit", {projectId:doc.projectId, unitId:id})) return;
    g("forgetUnitChat")?.(doc.projectId, id);
    if (S.doc !== doc) {
      await g("refreshProjectsPreservingSelection")?.();
      return;
    }
    refreshLoadSequence += 1;
    const generatedPaths = new Set((unit.outputs || []).map(file => file.path));
    unit.outputs = [];
    const main = C.mainTrack(doc);
    const slots = main.clips.filter(clip => clip.unitId === id);
    const ownedByTime = item => slots.some(clip => item.start >= clip.start && C.clipEnd(item) <= C.clipEnd(clip));
    for (const track of doc.tracks) {
      if (track !== main) track.clips = track.clips.filter(clip => clip.unitId ? clip.unitId !== id : !ownedByTime(clip));
    }
    const remainingSources = new Set(C.allClips(doc).map(({ clip }) => clip.sourceId));
    for (const source of Object.values(doc.sources)) {
      if (source.origin !== "unit-output" || source.unitId !== id) continue;
      generatedPaths.add(source.path);
      if (remainingSources.has(source.id)) continue;
      delete doc.sources[source.id];
      S.media.delete(source.id);
    }
    doc.placedOutputs = doc.placedOutputs.filter(file => !generatedPaths.has(file));
    const first = main.clips.indexOf(slots[0]);
    const replacement = C.narrationClip(doc, unit);
    C.mutateMain(doc, track => {
      const clips = track.clips;
      clips.splice(first, 1, replacement);
      for (let i = clips.length - 1; i >= 0; i--) if (slots.includes(clips[i])) clips.splice(i, 1);
    });
    S.history.undo.length = S.history.redo.length = 0;
    afterChange();
    await A.saveNow();
    await g("refreshProjectsPreservingSelection")?.();
    A.toast(`${id.toUpperCase()} 已初始化`);
  }

  async function rewindStudioUnit(clipId) {
    const doc = S.doc;
    const hit = C.findClip(doc, clipId);
    if (!hit || hit.track !== C.mainTrack(doc) || S.roughJobId || hit.clip.role !== "narration") return;
    const currentProject = project();
    const unit = currentProject?.units?.find(entry => entry.id === hit.clip.unitId);
    const job = unit && g("currentUnitRenderJob")?.(unit, currentProject);
    if (!job?.exists) return A.toast("此单元还没有可回退的制作任务。");
    const result = await call("rewindUnit", {
      projectId: doc.projectId, unitId: unit.id, renderJobId: job.renderJobId, taskInstanceId: job.taskInstanceId,
    });
    if (!result) return;
    await g("refreshProjectsPreservingSelection")?.();
    if (S.doc?.projectId === doc.projectId && C.findClip(S.doc, S.primaryId)?.clip.unitId === unit.id) {
      A.setRightTab(["code", "scene-review"].includes(result.target) ? "scene" : "chat");
    }
    A.toast(result.message);
  }

  A.openContextMenu = (x, y, clipId) => {
    if (!S.doc) return;
    const has = Boolean(clipId);
    const track = C.findClip(S.doc, clipId)?.track;
    const entries = has ? selectedEntries() : [];
    const canMoveUp = C.adjacentMaterialTrack(S.doc, track, -1);
    const canMoveDown = C.adjacentMaterialTrack(S.doc, track, 1);
    const canCombine = C.combinableClips(S.doc, S.selection).length > 0;
    const canUngroup = A.selectedGroup() && !C.mainTrack(S.doc).locked;
    const isUnitNarration = track === C.mainTrack(S.doc) && !S.roughJobId
      && C.findClip(S.doc, clipId)?.clip.role === "narration";
    refs.menu.innerHTML = `
      <button type="button" data-menu="split" ${has ? "" : "disabled"}>分割 <kbd>Ctrl+B</kbd></button>
      <button type="button" data-menu="trimLeft">向左裁剪 <kbd>Q</kbd></button>
      <button type="button" data-menu="trimRight">向右裁剪 <kbd>W</kbd></button>
      ${canCombine ? '<button type="button" data-menu="combine">组合</button>' : ""}
      ${canUngroup ? '<button type="button" data-menu="ungroup">解除组合</button>' : ""}
      <hr />
      <button type="button" data-menu="copy" ${has ? "" : "disabled"}>复制 <kbd>Ctrl+C</kbd></button>
      <button type="button" data-menu="cut" ${has ? "" : "disabled"}>剪切 <kbd>Ctrl+X</kbd></button>
      <button type="button" data-menu="paste" ${S.clipboard?.length ? "" : "disabled"}>粘贴 <kbd>Ctrl+V</kbd></button>
      <hr />
      <button type="button" data-menu="speed" ${has ? "" : "disabled"}>变速…</button>
      ${isUnitNarration ? `<button type="button" data-menu="rewindUnit" data-clip-id="${C.escape(clipId)}">回到制作步骤…</button>
        <button type="button" class="danger" data-menu="resetUnit" data-clip-id="${C.escape(clipId)}">初始化此单元…</button>` : ""}
      <button type="button" data-menu="unitTemplate">去技能阅览为当前单元挑技能</button>
      ${C.isMaterialTrack(track) ? `<hr />
        <button type="button" data-menu="independentTracks" ${entries.some(canSeparate) ? "" : "disabled"}>移到独立轨道</button>
        <button type="button" data-menu="materialTrackUp" ${canMoveUp ? "" : "disabled"}>上移素材轨道 <kbd>前景</kbd></button>
        <button type="button" data-menu="materialTrackDown" ${canMoveDown ? "" : "disabled"}>下移素材轨道 <kbd>背景</kbd></button>` : ""}
      <hr />
      <button type="button" data-menu="delete" class="danger" ${entries.some(canDelete) ? "" : "disabled"}>删除 <kbd>Delete</kbd></button>`;
    refs.menu.hidden = false;
    const rect = root.getBoundingClientRect();
    const menuRect = refs.menu.getBoundingClientRect();
    refs.menu.style.left = `${Math.min(x - rect.left, rect.width - menuRect.width - 8)}px`;
    refs.menu.style.top = `${Math.min(y - rect.top, rect.height - menuRect.height - 8)}px`;
  };

  function hideMenu() {
    if (refs?.menu) refs.menu.hidden = true;
  }

  // ---------- 快捷键（与剪映一致：Ctrl+B 分割、Q/W 裁剪、N 吸附、S 预览轴…） ----------

  function modalOpen() {
    if (!refs.modal.hidden) return true;
    const blockers = ["#guidanceCanvasModalLayer", "#unitSkillPickerLayer", "#settingsModalLayer", "#uploadModalLayer", "#narrationImportModal"];
    if (blockers.some((selector) => { const element = document.querySelector(selector); return element && !element.hidden; })) return true;
    return Boolean(document.querySelector("dialog[open]"));
  }

  function onKeyDown(event) {
    if (S.active && opening) return;
    if (!S.active || !S.doc || !refs || root.hidden || !refs.lock.hidden) return;
    if (event.target?.closest?.("#unitMaterialDialog")) return;
    if (event.key === "Escape" && !refs.menu.hidden) { hideMenu(); return; }
    if (modalOpen()) return;
    if (Studio.sceneEditor?.historyShortcut(event)) return;
    const target = event.target;
    const typing = target?.closest?.("input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable='true']");
    if (typing) {
      if (event.key === "Escape") target.blur();
      return;
    }
    if (target?.matches?.('.scene-slider input[type=range]') && (event.key.startsWith('Arrow') || ['Home', 'End', 'PageUp', 'PageDown'].includes(event.key))) return;
    if (target?.closest?.(".codex-chat-panel")) return;
    // 嵌入的指导画布有自己的快捷键（空格平移、Delete 删除节点…），焦点在画布里时不触发剪辑快捷键。
    if (target?.closest?.(".guidance-canvas-dialog")) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const handled = () => { event.preventDefault(); event.stopPropagation(); };
    if (key === " " || event.code === "Space") { handled(); V.togglePlay(); return; }
    if (mod && !event.shiftKey && key === "z") { handled(); undo(); return; }
    if ((mod && event.shiftKey && key === "z") || (mod && key === "y")) { handled(); redo(); return; }
    if (mod && (key === "b" || event.code === "KeyB")) { handled(); commands.split(); return; }
    if (mod && key === "c") { handled(); commands.copy(); return; }
    if (mod && key === "x") { handled(); commands.cut(); return; }
    if (mod && key === "v") { handled(); commands.paste(); return; }
    if (mod && key === "a") { handled(); commands.selectAll(); return; }
    if (mod && key === "s") { handled(); commands.save(); return; }
    if (mod && key === "e") { handled(); A.openExport?.(); return; }
    if (mod && event.shiftKey && key === "f") { handled(); toggleFullscreen(); return; }
    if (mod && (key === "=" || key === "+")) { handled(); V.zoomBy(1.4); return; }
    if (mod && (key === "-" || key === "_")) { handled(); V.zoomBy(1 / 1.4); return; }
    if (mod && key === "0") { handled(); V.zoomToFit(); return; }
    if (mod && (key === "Delete" || key === "Backspace")) { handled(); commands.rippleDelete(); return; }
    if (mod) return;
    if (key === "Delete" || key === "Backspace") { handled(); commands.delete(); return; }
    if (key === "ArrowLeft") { handled(); if (event.shiftKey) nudge(-1); else stepFrame(-1); return; }
    if (key === "ArrowRight") { handled(); if (event.shiftKey) nudge(1); else stepFrame(1); return; }
    if (key === "ArrowUp") { handled(); commands.prevEdit(); return; }
    if (key === "ArrowDown") { handled(); commands.nextEdit(); return; }
    if (key === "Home") { handled(); V.seek(0); return; }
    if (key === "End") { handled(); V.seek(C.timelineDuration(S.doc)); return; }
    if (key === "Escape") { handled(); if (S.tool === "split") A.setTool("select"); else A.select([]); return; }
    if (event.shiftKey && key === "z") { handled(); V.zoomToFit(); return; }
    if (event.altKey || event.shiftKey) return;
    const single = {
      q: commands.trimLeft, w: commands.trimRight, n: () => A.toggleSetting("snapping"), "`": () => A.toggleSetting("linkage"),
      s: () => A.toggleSetting("previewAxis"), a: () => A.setTool("select"), b: () => A.setTool("split"), "\\": () => V.zoomToFit(),
    }[key];
    if (single) { handled(); single(); }
  }

  window.editStudio = {
    setActive: (active) => A.setActive(active),
    onProjectsRendered: () => A.onProjectsRendered(),
    onUnitsRendered: () => A.onUnitsRendered(),
    onUnitProductionUpdated: () => {
      if (S.active && S.doc) { Studio.sceneEditor?.sync(); V.renderTimeline(); }
      if (!S.active || !S.doc || S.doc.projectId !== project()?.id || !reconcileOutputs()) return;
      S.revision += 1;
      scheduleSave();
      V.renderTimeline();
      V.requestFrame();
    },
    onPreviewMode: (mode, unit) => A.onPreviewMode?.(mode, unit) || false,
    importedMedia: () => S.active && S.doc && S.doc.projectId === project()?.id ? C.importedMedia(S.doc) : [],
    canvasInline: () => Boolean(A.canvasInline?.()),
    canvasKeysBlocked: (event) => Boolean(A.canvasKeysBlocked?.(event)),
    onCanvasClosed: () => A.onCanvasClosed?.(),
  };
})();
