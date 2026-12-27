const $ = (selector) => document.querySelector(selector);
const APP_BASE = "/teleprompter";
const apiPath = (path) => `${APP_BASE}${path}`;
const {
  PROGRESS_CONTRACT_VERSION,
  deriveVoiceProgressView,
  shouldDisableVoiceStart,
} = globalThis.TeleprompterVoiceProgress;

const DEFAULT_SETTINGS = Object.freeze({
  speed: 42,
  font_size: 54,
  line_height: 1.65,
  line_chars: 10,
  overlay_scale: 1,
  focus_position: 0.5,
  mirror: false,
  text_color: "#ffffff",
  background_color: "#071019",
  transparent: true,
  constant_playing: false,
  constant_reset_token: 0,
  mode: "voice",
  match_characters: 4,
  use_gpu: true,
  microphone_name: "",
  article_source: null,
});

const state = {
  dirty: false,
  loading: false,
  revision: 0,
  autoSaveTimer: null,
  savePromise: null,
  mode: "voice",
  playing: false,
  animationFrame: null,
  previousFrameTime: null,
  lastLineUpdate: 0,
  currentLine: 0,
  recognizedLine: -1,
  lastMatchEventId: 0,
  lastPositionEventId: 0,
  cues: [],
  overlayRunning: false,
  activationSequence: 0,
  voiceRunning: false,
  voiceStarting: false,
  voiceStartTime: 0,
  voiceStopping: false,
  serverStarting: false,
  voiceAvailable: null,
  engineInstalled: null,
  modelState: "idle",
  microphoneAvailable: null,
  voicePolling: false,
  voiceStatusFailures: 0,
  voiceRecoveryInFlight: false,
  voiceTimer: null,
  manualBrowsing: false,
  settings: { ...DEFAULT_SETTINGS },
  serviceDisconnected: false,
  healthWatchFailures: 0,
  healthWatchInFlight: false,
  progressContractReady: null,
  activeDocumentRevision: 0,
  activeDocumentApplySequence: 0,
  linkedDraftRefreshInFlight: false,
};

let recognitionScroller = null;
let activeDocumentSourceTask = Promise.resolve();

const refs = {
  text: $("#teleprompterText"),
  viewport: $("#teleprompterViewport"),
  content: $("#teleprompterContent"),
};

async function api(url, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  const response = await fetch(url, { ...options, headers });
  if (!response.ok) {
    let message = `请求失败（${response.status}）`;
    try {
      const payload = await response.json();
      message = payload.detail || payload.error || message;
    } catch (_) {
      // 使用上面的状态提示。
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return null;
  return response.json();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function toast(message, duration = 3200) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.remove("hidden");
  clearTimeout(element._timer);
  element._timer = setTimeout(() => element.classList.add("hidden"), duration);
}

function clampNumber(value, minimum, maximum, fallback) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.max(minimum, Math.min(maximum, number))
    : fallback;
}

function normalizeSource(source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const path = String(source.path || "").trim();
  if (!path) return null;
  const fallbackName = path.split(/[\\/]/).filter(Boolean).pop() || "提词原文";
  return {
    ...source,
    path,
    name: String(source.name || fallbackName),
    encoding: String(source.encoding || "utf-8"),
    role: source.role === "copy" ? "copy" : (source.role === "body" ? "body" : "original"),
    original_path: String(source.original_path || "").trim(),
    original_name: String(source.original_name || "").trim(),
  };
}

function normalizeSettings(incoming = {}) {
  const source = incoming && typeof incoming === "object" && !Array.isArray(incoming)
    ? incoming
    : {};
  const merged = { ...DEFAULT_SETTINGS, ...source };
  return {
    ...merged,
    speed: clampNumber(merged.speed, 10, 120, DEFAULT_SETTINGS.speed),
    font_size: clampNumber(merged.font_size, 28, 96, DEFAULT_SETTINGS.font_size),
    line_height: clampNumber(merged.line_height, 1.2, 2.4, DEFAULT_SETTINGS.line_height),
    line_chars: Math.round(clampNumber(merged.line_chars, 6, 30, DEFAULT_SETTINGS.line_chars)),
    overlay_scale: clampNumber(merged.overlay_scale, 0.6, 1.8, DEFAULT_SETTINGS.overlay_scale),
    focus_position: clampNumber(merged.focus_position, 0.2, 0.8, DEFAULT_SETTINGS.focus_position),
    mirror: Boolean(merged.mirror),
    text_color: DEFAULT_SETTINGS.text_color,
    background_color: DEFAULT_SETTINGS.background_color,
    transparent: true,
    constant_playing: Boolean(merged.constant_playing),
    constant_reset_token: Math.max(0, Math.round(Number(merged.constant_reset_token) || 0)),
    mode: merged.mode === "constant" ? "constant" : "voice",
    match_characters: Math.round(
      clampNumber(merged.match_characters, 1, 10, DEFAULT_SETTINGS.match_characters),
    ),
    use_gpu: Boolean(merged.use_gpu),
    microphone_name: String(merged.microphone_name || ""),
    article_source: normalizeSource(merged.article_source),
  };
}

function setSaveState(message, kind = "saved") {
  const element = $("#teleprompterSaveState");
  if (!element) return;
  element.textContent = message;
  for (const name of ["saved", "dirty", "saving", "warning"]) {
    element.classList.toggle(name, name === kind);
  }
}

function renderSourcePath() {
  const element = $("#teleprompterSourcePath");
  const source = normalizeSource(state.settings.article_source);
  state.settings.article_source = source;
  if (!element) return;
  if (!source) {
    element.textContent = "尚未打开外部原文；当前内容保存在本机草稿中。";
    element.title = "";
    element.classList.remove("linked");
    return;
  }
  const originalPath = source.original_path || source.path;
  if (source.role === "copy" || source.role === "body") {
    element.textContent =
      `原文保留：${originalPath}\n当前编辑${source.role === "copy" ? "副本" : "正文"}：${source.path}`;
  } else {
    element.textContent =
      `已打开原文：${originalPath}\n首次修改时会在同目录建立“副本”，原文不会被覆盖。`;
  }
  element.title = element.textContent;
  element.classList.add("linked");
}

function buildPromptCues(text, maxChars = DEFAULT_SETTINGS.line_chars) {
  const safeMaxChars = Math.round(clampNumber(maxChars, 6, 30, DEFAULT_SETTINGS.line_chars));
  const characters = Array.from(String(text || "")).filter((character) => !/\s/u.test(character));
  const countsTowardLimit = (character) => !/^\p{P}$/u.test(character);
  const result = [];
  let current = [];
  let contentCount = 0;
  let index = 0;
  while (index < characters.length) {
    const character = characters[index];
    current.push(character);
    if (countsTowardLimit(character)) contentCount += 1;
    index += 1;
    if (contentCount < safeMaxChars) continue;
    while (index < characters.length && !countsTowardLimit(characters[index])) {
      current.push(characters[index]);
      index += 1;
    }
    result.push(current.join(""));
    current = [];
    contentCount = 0;
  }
  if (current.length && contentCount > 0) result.push(current.join(""));
  return result;
}

function renderContent() {
  let cursor = 0;
  let offset = 0;
  const annotations = state.settings.reading_annotations || {};
  const ranges = annotations.onCameraRanges || [];
  const characters = [];
  for (const character of refs.text.value) {
    if (!/\s/u.test(character)) characters.push({ character, red: ranges.some((range) => range.start <= offset && offset + character.length <= range.end) });
    offset += character.length;
  }
  const cueHtml = (cue) => {
    const fragment = characters.slice(cursor, cursor + Array.from(cue).length);
    cursor += Array.from(cue).length;
    if (fragment.map((item) => item.character).join('') !== cue) return escapeHtml(cue);
    return fragment.map((item) => item.red ? `<span class="on-camera">${escapeHtml(item.character)}</span>` : escapeHtml(item.character)).join('');
  };
  if (!state.cues.length) {
    refs.content.innerHTML =
      '<p class="teleprompter-placeholder">在左侧输入文稿，这里会立即显示提词画面。</p>';
  } else {
    refs.content.innerHTML = state.cues.map((cue, index) => `
      <p class="prompt-cue ${index === state.currentLine ? "current" : ""} ${index === state.recognizedLine ? "recognized" : ""}"
        data-prompt-line="${index}">${cueHtml(cue)}</p>
    `).join("");
  }
  $("#teleprompterTextCount").textContent =
    `${Array.from(refs.text.value).length} 字 · ${state.cues.length} 行`;
  applyDisplay();
  updateVoiceLineDisplay();
}

function setText(text, { markDirty = false } = {}) {
  const normalized = String(text ?? "").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const changed = refs.text.value !== normalized;
  if (markDirty) state.settings.reading_annotations = {};
  if (refs.text.value !== normalized) refs.text.value = normalized;
  state.cues = buildPromptCues(normalized, state.settings.line_chars);
  state.currentLine = Math.min(state.currentLine, Math.max(0, state.cues.length - 1));
  if (state.recognizedLine >= state.cues.length) state.recognizedLine = -1;
  renderContent();
  if (changed && markDirty) markDirtyState();
}

function applySettingsToControls() {
  $("#teleprompterSpeed").value = state.settings.speed;
  $("#teleprompterFontSize").value = state.settings.font_size;
  $("#teleprompterLineHeight").value = state.settings.line_height;
  $("#teleprompterLineChars").value = state.settings.line_chars;
  $("#teleprompterOverlayScale").value = state.settings.overlay_scale;
  $("#teleprompterFocusPosition").value = Math.round(state.settings.focus_position * 100);
  $("#teleprompterMirror").checked = state.settings.mirror;
  $("#teleprompterThreshold").value = state.settings.match_characters;
  $("#teleprompterUseGpu").checked = state.settings.use_gpu;
  updateSettingLabels();
  renderSourcePath();
  applyDisplay();
}

function updateSettingsFromControls({ markDirty = true } = {}) {
  const selectedDevice = $("#teleprompterMicrophone").selectedOptions[0];
  const previousLineChars = state.settings.line_chars;
  const previousFocus = state.settings.focus_position;
  const previousTrackingConfiguration = [
    state.settings.line_chars,
    state.settings.font_size,
    state.settings.line_height,
    state.settings.overlay_scale,
    state.settings.focus_position,
    state.settings.match_characters,
  ].join("|");
  state.settings = normalizeSettings({
    ...state.settings,
    speed: $("#teleprompterSpeed").value,
    font_size: $("#teleprompterFontSize").value,
    line_height: $("#teleprompterLineHeight").value,
    line_chars: $("#teleprompterLineChars").value,
    overlay_scale: $("#teleprompterOverlayScale").value,
    focus_position: Number($("#teleprompterFocusPosition").value) / 100,
    mirror: $("#teleprompterMirror").checked,
    text_color: DEFAULT_SETTINGS.text_color,
    background_color: DEFAULT_SETTINGS.background_color,
    transparent: true,
    mode: state.mode,
    match_characters: $("#teleprompterThreshold").value,
    use_gpu: $("#teleprompterUseGpu").checked,
    microphone_name: selectedDevice?.dataset.name || state.settings.microphone_name,
  });
  const trackingConfiguration = [
    state.settings.line_chars,
    state.settings.font_size,
    state.settings.line_height,
    state.settings.overlay_scale,
    state.settings.focus_position,
    state.settings.match_characters,
  ].join("|");
  if ((state.voiceRunning || state.voiceStarting) && trackingConfiguration !== previousTrackingConfiguration) {
    stopVoiceAfterScriptChange("匹配或显示设置已更新，请重新开始语音跟随");
  }
  updateSettingLabels();
  if (state.settings.line_chars !== previousLineChars) {
    state.cues = buildPromptCues(refs.text.value, state.settings.line_chars);
    state.currentLine = Math.min(state.currentLine, Math.max(0, state.cues.length - 1));
    renderContent();
  }
  applyDisplay();
  if (state.settings.focus_position !== previousFocus) {
    updateCurrentLine(state.currentLine, { center: true, smooth: false });
  }
  if (markDirty) markDirtyState(140);
}

function updateSettingLabels() {
  $("#teleprompterSpeedValue").textContent = `${Math.round(state.settings.speed)} 像素/秒`;
  $("#teleprompterFontSizeValue").textContent = `${Math.round(state.settings.font_size)}`;
  $("#teleprompterLineHeightValue").textContent = `${state.settings.line_height.toFixed(2)} 倍`;
  $("#teleprompterLineCharsValue").textContent = `${state.settings.line_chars} 字`;
  const overlayWidth = Math.round(920 * state.settings.overlay_scale);
  const overlayHeight = Math.round(720 * state.settings.overlay_scale);
  $("#teleprompterOverlayScaleValue").textContent =
    `${Math.round(state.settings.overlay_scale * 100)}%（${overlayWidth} × ${overlayHeight}）`;
  const focusPercent = Math.round(state.settings.focus_position * 100);
  const focusLabel = focusPercent < 45 ? "偏上" : (focusPercent > 55 ? "偏下" : "居中");
  $("#teleprompterFocusPositionValue").textContent = `${focusLabel}（${focusPercent}%）`;
  const matchCharacters = state.settings.match_characters;
  $("#teleprompterThresholdValue").textContent =
    `匹配到 ${matchCharacters} 个字就锁定`;
}

function applyDisplay() {
  refs.viewport.style.backgroundColor = state.settings.transparent
    ? "transparent"
    : state.settings.background_color;
  refs.viewport.classList.toggle("transparent", state.settings.transparent);
  refs.content.style.color = state.settings.text_color;
  refs.content.style.fontSize = `${state.settings.font_size}px`;
  refs.content.style.lineHeight = String(state.settings.line_height);
  refs.content.style.transform = state.settings.mirror ? "scaleX(-1)" : "";
  refs.viewport.style.setProperty(
    "--focus-position",
    `${Math.round(state.settings.focus_position * 100)}%`,
  );
  updateFocusLayout();
}

function updateFocusLayout() {
  const height = Math.max(1, refs.viewport.clientHeight);
  refs.content.style.paddingTop = `${Math.max(40, height * state.settings.focus_position)}px`;
  refs.content.style.paddingBottom = `${Math.max(160, height * (1 - state.settings.focus_position))}px`;
}

function markDirtyState(delay = 500) {
  if (state.loading) return;
  state.dirty = true;
  state.revision += 1;
  setSaveState(
    state.settings.article_source ? "修改将保存到安全副本" : "本机草稿有未保存修改",
    "dirty",
  );
  if (state.autoSaveTimer != null) clearTimeout(state.autoSaveTimer);
  state.autoSaveTimer = window.setTimeout(() => {
    state.autoSaveTimer = null;
    saveDraft({ silent: true });
  }, delay);
}

async function saveDraft({ silent = false } = {}) {
  if (state.autoSaveTimer != null) {
    clearTimeout(state.autoSaveTimer);
    state.autoSaveTimer = null;
  }
  if (state.savePromise) {
    const previousSucceeded = await state.savePromise;
    if (!previousSucceeded) return false;
    if (state.dirty) return saveDraft({ silent });
    if (!silent) toast("提词文稿已经保存");
    return true;
  }
  updateSettingsFromControls({ markDirty: false });
  const scriptText = refs.text.value;
  const settings = { ...state.settings };
  const saveRevision = state.revision;
  const operation = (async () => {
    setSaveState(silent ? "正在自动保存" : "正在保存", "saving");
    try {
      const saved = await api(apiPath("/api/teleprompter/draft"), {
        method: "PUT",
        body: JSON.stringify({ script_text: scriptText, settings }),
      });
      if (state.revision === saveRevision) {
        state.settings = normalizeSettings(saved?.settings || settings);
        state.dirty = false;
        renderSourcePath();
        const linkedSource = normalizeSource(state.settings.article_source);
        setSaveState(
          linkedSource
            ? (silent ? "编辑副本已自动保存" : "编辑副本已保存")
            : (silent ? "本机草稿已自动保存" : "本机草稿已保存"),
          "saved",
        );
        if (!silent) {
          toast(linkedSource ? "编辑副本已保存，原文未改动" : "本机提词草稿已保存");
        }
      } else {
        setSaveState("有新的修改等待自动保存", "dirty");
        markDirtyState();
      }
      return true;
    } catch (error) {
      setSaveState("自动保存失败，请继续输入后重试", "warning");
      if (!silent) toast(`提词文稿保存失败：${error.message}`, 5000);
      return false;
    }
  })();
  state.savePromise = operation;
  const succeeded = await operation;
  if (state.savePromise === operation) state.savePromise = null;
  if (succeeded && state.dirty && !silent) return saveDraft({ silent });
  return succeeded && !state.dirty;
}

async function loadDraft() {
  state.loading = true;
  setSaveState("正在读取文稿", "saving");
  try {
    const payload = await api(apiPath("/api/teleprompter/draft"));
    state.settings = normalizeSettings(payload?.settings);
    state.mode = state.settings.mode;
    setText(payload?.script_text || "");
    applySettingsToControls();
    applyMode(state.mode, { markDirty: false });
    state.dirty = false;
    state.revision = 0;
    const loadedSource = normalizeSource(state.settings.article_source);
    setSaveState(
      loadedSource
        ? (loadedSource.role === "original" ? "已打开原文，尚未改动" : "编辑副本已保存")
        : "本机草稿已保存",
      "saved",
    );
  } catch (error) {
    setSaveState("草稿读取失败", "warning");
    toast(`无法读取提词草稿：${error.message}`, 5000);
  } finally {
    state.loading = false;
  }
}

async function refreshLinkedDraft() {
  const source = normalizeSource(state.settings.article_source);
  if (state.linkedDraftRefreshInFlight || state.loading || state.dirty || state.savePromise
      || state.voiceRunning || state.voiceStarting || state.playing || source?.role !== "original"
      || !/[\\/]口播原稿[\\/]/u.test(source.path)) return;
  state.linkedDraftRefreshInFlight = true;
  try {
    const draft = await api(apiPath("/api/teleprompter/draft"));
    if (state.dirty || state.savePromise || state.voiceRunning || state.voiceStarting || state.playing
        || normalizeSource(state.settings.article_source)?.path !== source.path) return;
    const text = String(draft?.script_text || "");
    const annotations = draft?.settings?.reading_annotations || {};
    if (text === refs.text.value
        && JSON.stringify(annotations) === JSON.stringify(state.settings.reading_annotations || {})) return;
    if (text !== refs.text.value) {
      state.currentLine = 0;
      state.recognizedLine = -1;
    }
    state.settings = normalizeSettings(draft.settings);
    setText(text);
    applySettingsToControls();
    state.revision += 1;
    setSaveState(`已同步写作助手文稿：${source.name}`, "saved");
  } catch (_) {
    // The existing connection monitor reports service outages.
  } finally {
    state.linkedDraftRefreshInFlight = false;
  }
}

async function applyActiveDocument(documentContext, { silent = false } = {}) {
  const revision = Number(documentContext?.revision || 0);
  const sourcePath = String(documentContext?.sourcePath || "").trim();
  const scriptText = String(documentContext?.text || "");
  if (!sourcePath || (revision && revision <= state.activeDocumentRevision)) return false;
  const applySequence = ++state.activeDocumentApplySequence;
  state.activeDocumentRevision = revision || state.activeDocumentRevision + 1;
  const previousSource = normalizeSource(state.settings.article_source);
  state.settings.article_source = {
    path: sourcePath,
    name: String(documentContext?.name || sourcePath.split(/[\\/]/).filter(Boolean).pop() || "当前文稿"),
  };
  if (previousSource?.path !== sourcePath) state.settings.reading_annotations = {};
  setText(scriptText);
  applySettingsToControls();
  applyMode(state.mode, { markDirty: false });
  state.dirty = false;
  state.revision += 1;
  const documentName = documentContext.name || state.settings.article_source.name;
  setSaveState(`已同步当前文稿：${documentName}`, "saved");
  if (state.voiceRunning || state.voiceStarting) await stopVoiceFollow();
  if (applySequence !== state.activeDocumentApplySequence) return false;
  let payload = null;
  let sourceError = null;
  try {
    activeDocumentSourceTask = activeDocumentSourceTask.catch(() => {}).then(() => {
      if (applySequence !== state.activeDocumentApplySequence) return null;
      return api(apiPath("/api/teleprompter/source/select"), {
        method: "POST",
        body: JSON.stringify({ selected_path: sourcePath }),
      });
    });
    payload = await activeDocumentSourceTask;
  } catch (error) {
    sourceError = error;
  }
  if (applySequence !== state.activeDocumentApplySequence) return false;
  const draft = payload?.draft || payload;
  if (draft?.settings) {
    state.settings = normalizeSettings(draft.settings);
    setText(scriptText);
    applySettingsToControls();
  }
  if (sourceError) {
    setSaveState(`文稿已同步：${documentName}（原文标注暂不可用）`, "warning");
    if (!silent) toast(`当前文稿已同步，但原文标注加载失败：${sourceError.message}`, 5000);
  } else {
    setSaveState(`已同步当前文稿：${documentName}`, "saved");
    if (!silent) toast("当前编辑文稿已同步，可以直接开始语音跟随", 3600);
  }
  return true;
}

async function syncActiveDocumentFromHost(options = {}) {
  const native = window.pywebview?.api;
  if (!native?.get_active_document) return false;
  return applyActiveDocument(await native.get_active_document(), options);
}

async function selectSource() {
  const button = $("#selectSource");
  const source = normalizeSource(state.settings.article_source);
  button.disabled = true;
  try {
    const native = window.pywebview?.api;
    const selectedPath = native?.pick_script_file ? await native.pick_script_file() : '';
    if (native?.pick_script_file && !selectedPath) return;
    const payload = await api(apiPath("/api/teleprompter/source/select"), {
      method: "POST",
      body: JSON.stringify({
        initial_path: source?.original_path || source?.path || "",
        selected_path: selectedPath,
      }),
    });
    if (payload?.cancelled) return;
    if (state.voiceRunning || state.voiceStarting) await stopVoiceFollow();
    const draft = payload?.draft || payload;
    state.settings = normalizeSettings(draft?.settings || {
      ...state.settings,
      article_source: payload?.source,
    });
    state.mode = state.settings.mode;
    setText(draft?.script_text ?? payload?.script_text ?? "");
    applySettingsToControls();
    applyMode(state.mode, { markDirty: false });
    state.dirty = true;
    state.revision += 1;
    await saveDraft({ silent: true });
    setSaveState("已打开原文，尚未改动", "saved");
    toast("原文已打开；点击开始语音跟随后显示透明提词窗", 4200);
  } catch (error) {
    toast(`无法打开提词原文：${error.message}`, 5000);
  } finally {
    button.disabled = false;
  }
}

function applyMode(mode, { markDirty = true } = {}) {
  const nextMode = mode === "constant" ? "constant" : "voice";
  if (nextMode === "voice") {
    stopConstantPrompt({ persist: false });
  } else if (state.voiceRunning || state.voiceStarting) {
    stopVoiceFollow();
  }
  if (nextMode === "constant") {
    recognitionScroller?.cancel();
    highlightRecognizedLine(state.currentLine);
  }
  state.mode = nextMode;
  state.settings.mode = nextMode;
  $("#voiceModeButton").classList.toggle("active", nextMode === "voice");
  $("#constantModeButton").classList.toggle("active", nextMode === "constant");
  $("#constantPlaybackActions").classList.toggle("hidden", nextMode !== "constant");
  state.playing = nextMode === "constant" && Boolean(state.settings.constant_playing);
  $("#teleprompterPlayPause").textContent = state.playing ? "暂停滚动" : "开始滚动";
  if (nextMode === "voice" && !state.voiceRunning) {
    $("#teleprompterPlaybackState").textContent = "等待语音跟随";
  } else if (!state.playing) {
    $("#teleprompterPlaybackState").textContent = "匀速模式已暂停";
  }
  if (markDirty) markDirtyState();
}

function clearRecognizedHighlight() {
  state.recognizedLine = -1;
  refs.content.querySelectorAll(".prompt-cue").forEach((element) => {
    element.classList.remove("recognized");
  });
}

function updateCurrentLine(
  index,
  { center = false, smooth = true, clearRecognition = false } = {},
) {
  const maximum = Math.max(0, state.cues.length - 1);
  const safeIndex = Math.max(0, Math.min(maximum, Math.round(Number(index) || 0)));
  if (clearRecognition) clearRecognizedHighlight();
  state.currentLine = safeIndex;
  refs.content.querySelectorAll(".prompt-cue").forEach((element, cueIndex) => {
    element.classList.toggle("current", cueIndex === safeIndex);
  });
  if (center) {
    const target = refs.content.querySelector(`[data-prompt-line="${safeIndex}"]`);
    if (target) {
      const top = target.offsetTop
        - refs.viewport.clientHeight * state.settings.focus_position
        + target.offsetHeight / 2;
      refs.viewport.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
    }
  }
  updateVoiceLineDisplay();
}

function promptTargetScrollTop(index) {
  const target = refs.content.querySelector(`[data-prompt-line="${index}"]`);
  if (!target) return refs.viewport.scrollTop;
  const desired = target.offsetTop
    - refs.viewport.clientHeight * state.settings.focus_position
    + target.offsetHeight / 2;
  const maximum = Math.max(0, refs.viewport.scrollHeight - refs.viewport.clientHeight);
  return Math.max(0, Math.min(maximum, desired));
}

function highlightRecognizedLine(index) {
  const maximum = Math.max(0, state.cues.length - 1);
  const safeIndex = Math.max(0, Math.min(maximum, Math.round(Number(index) || 0)));
  state.recognizedLine = safeIndex;
  refs.content.querySelectorAll(".prompt-cue").forEach((element, cueIndex) => {
    element.classList.toggle("current", cueIndex === state.currentLine);
    element.classList.toggle("recognized", cueIndex === safeIndex);
  });
  updateVoiceLineDisplay();
}

function updateCurrentLineFromScroll() {
  const cues = [...refs.content.querySelectorAll(".prompt-cue")];
  if (!cues.length) return;
  const center = refs.viewport.scrollTop + refs.viewport.clientHeight * state.settings.focus_position;
  let bestIndex = 0;
  let bestDistance = Infinity;
  cues.forEach((cue, index) => {
    const distance = Math.abs(cue.offsetTop + cue.offsetHeight / 2 - center);
    if (distance < bestDistance) {
      bestIndex = index;
      bestDistance = distance;
    }
  });
  if (bestIndex !== state.currentLine) updateCurrentLine(bestIndex);
  if (state.mode === "constant") highlightRecognizedLine(bestIndex);
}

function resumeAutoFollow() {
  state.manualBrowsing = false;
}

function beginManualBrowsing() {
  if (state.playing) stopConstantPrompt();
  state.manualBrowsing = true;
  $("#teleprompterPlaybackState").textContent =
    state.voiceRunning ? "正在手动浏览（语音识别仍在运行）" : "正在手动浏览";
}

async function startConstantPrompt() {
  if (!state.cues.length) {
    toast("请先输入提词内容");
    refs.text.focus();
    return;
  }
  resumeAutoFollow();
  applyMode("constant");
  state.playing = true;
  state.settings.constant_playing = true;
  $("#teleprompterPlayPause").textContent = "暂停滚动";
  $("#teleprompterPlaybackState").textContent = "透明提词窗正在匀速滚动";
  markDirtyState(0);
  await saveDraft({ silent: true });
}

function stopConstantPrompt({ persist = false } = {}) {
  state.playing = false;
  state.settings.constant_playing = false;
  $("#teleprompterPlayPause").textContent = "开始滚动";
  if (state.mode === "constant") $("#teleprompterPlaybackState").textContent = "匀速模式已暂停";
  if (persist) {
    markDirtyState(0);
    saveDraft({ silent: true });
  }
}

function toggleConstantPrompt() {
  if (state.playing) stopConstantPrompt({ persist: true });
  else startConstantPrompt();
}

function resetPromptPosition() {
  stopConstantPrompt({ persist: false });
  resumeAutoFollow();
  updateCurrentLine(0);
  highlightRecognizedLine(0);
  refs.viewport.scrollTo({ top: 0, behavior: "smooth" });
  state.settings.constant_reset_token = Date.now();
  $("#teleprompterPlaybackState").textContent = "已回到开头";
  markDirtyState(0);
  saveDraft({ silent: true });
}

async function stopVoiceAfterScriptChange(
  message = "文稿已更新，请重新开始语音跟随",
) {
  await stopVoiceFollow({ silent: true });
  $("#teleprompterPlaybackState").textContent = message;
  $("#voiceFollowMessage").textContent = message;
}

function selectedMicrophone() {
  const option = $("#teleprompterMicrophone").selectedOptions[0];
  return option?.dataset.id ? {
    id: option.dataset.id || option.value,
    index: option.dataset.index === "" ? null : Number(option.dataset.index),
    name: option.dataset.name || option.textContent,
  } : { id: "", index: null, name: "" };
}

let voiceControlsReady = false;
let microphoneRefreshInFlight = false;
let microphoneListKey = "";
let modelPreloadRequested = false;

function preloadVoiceModel() {
  if (!voiceControlsReady || !workspaceVisible || state.mode !== "voice"
      || modelPreloadRequested) return;
  modelPreloadRequested = true;
  api(apiPath("/api/teleprompter/follow/preload"), {
    method: "POST",
    body: JSON.stringify({ use_gpu: state.settings.use_gpu }),
  }).then(() => fetchVoiceStatus(true)).catch(() => {
    modelPreloadRequested = false;
  });
}

function detectMicrophoneChanges() {
  if (voiceControlsReady && workspaceVisible && !document.hidden && state.mode === "voice"
      && !state.voiceRunning && !state.voiceStarting) {
    void loadVoiceDevices({ quiet: true });
  }
}

async function loadVoiceDevices({ quiet = false } = {}) {
  if (microphoneRefreshInFlight) return;
  microphoneRefreshInFlight = true;
  const select = $("#teleprompterMicrophone");
  if (!quiet) $("#voiceServiceState").textContent = "正在读取麦克风";
  try {
    const payload = await api(apiPath("/api/teleprompter/devices"), { cache: "no-store" });
    const rawDevices = Array.isArray(payload) ? payload : (payload?.devices || []);
    const devices = rawDevices.map((device, index) => ({
      id: String(device.id ?? device.index ?? index),
      index: device.index ?? index,
      name: String(device.name || `麦克风 ${index + 1}`),
    }));
    state.voiceAvailable = true;
    state.microphoneAvailable = devices.length > 0;
    const listKey = JSON.stringify([devices, payload?.default_index]);
    if (quiet && listKey === microphoneListKey) return;
    microphoneListKey = listKey;
    if (!devices.length) {
      select.innerHTML = '<option value="">没有检测到麦克风</option>';
      $("#voiceServiceState").textContent = "没有检测到麦克风";
      updateVoiceButtons();
      return;
    }
    select.innerHTML = devices.map((device) => `
      <option value="${escapeHtml(device.id)}" data-id="${escapeHtml(device.id)}"
        data-index="${escapeHtml(device.index)}" data-name="${escapeHtml(device.name)}">
        ${escapeHtml(device.name)}
      </option>
    `).join("");
    select.value = devices.find((device) => device.name === state.settings.microphone_name)?.id
      ?? devices.find((device) => device.index === payload?.default_index)?.id
      ?? devices[0].id;
    updateVoiceButtons();
    fetchVoiceStatus(true);
  } catch (error) {
    if (quiet) return;
    microphoneListKey = "";
    state.voiceAvailable = false;
    state.microphoneAvailable = false;
    select.innerHTML = '<option value="">语音跟随服务暂不可用</option>';
    $("#voiceServiceState").textContent = "语音跟随服务暂不可用";
    $("#voiceFollowMessage").textContent = "可以先使用匀速滚动。";
    updateVoiceButtons();
  } finally {
    microphoneRefreshInFlight = false;
  }
}

async function startVoiceFollow() {
  if (state.voiceStarting || state.voiceRunning || state.voiceStopping) return;
  const activationSequence = ++state.activationSequence;
  const scriptText = refs.text.value.trim();
  if (!scriptText) {
    toast("请先输入提词内容");
    refs.text.focus();
    return;
  }
  const microphone = selectedMicrophone();
  if (state.voiceAvailable === false || !microphone.name) {
    toast("请先选择可用的录制麦克风");
    return;
  }
  state.voiceStarting = true;
  state.voiceStartTime = performance.now();
  resumeAutoFollow();
  applyMode("voice");
  state.lastMatchEventId = 0;
  state.lastPositionEventId = 0;
  recognitionScroller?.cancel();
  clearRecognizedHighlight();
  updateVoiceButtons();
  $("#voiceFollowMessage").textContent = "正在确认语音模型和麦克风；显示“正在聆听”后再开始朗读";
  // Keep status visible while a cold model is loading.  This also leaves the
  // Stop button usable if the user changes their mind during a long first run.
  startVoiceStatusPolling();
  try {
    const payload = await api(apiPath("/api/teleprompter/follow/start"), {
      method: "POST",
      body: JSON.stringify({
        script_text: scriptText,
        device_id: microphone.id,
        device_index: microphone.index,
        device_name: microphone.name,
        use_gpu: $("#teleprompterUseGpu").checked,
        match_characters: Number($("#teleprompterThreshold").value),
        start_index: state.currentLine,
        line_chars: state.settings.line_chars,
        font_size: state.settings.font_size,
        line_height: state.settings.line_height,
        overlay_scale: state.settings.overlay_scale,
        focus_position: state.settings.focus_position,
      }),
    });
    if (activationSequence !== state.activationSequence) {
      await stopVoiceFollow({ silent: true });
      return;
    }
    if (!payload.running) throw new Error(payload.error || "麦克风未能开始监听，请重试");
    updateVoiceStatus(payload);
    const overlayOpened = await openNativeOverlay({ recover: true, silent: true });
    if (activationSequence !== state.activationSequence) {
      await stopVoiceFollow({ silent: true });
      return;
    }
    if (!overlayOpened) {
      await stopVoiceFollow({ silent: true });
      $("#voiceFollowMessage").textContent = "透明提词窗未能打开，语音跟随已安全停止";
      $("#teleprompterPlaybackState").textContent = "语音跟随未开始";
      return;
    }
    startVoiceStatusPolling();
  } catch (error) {
    if (activationSequence !== state.activationSequence) return;
    state.voiceRunning = false;
    $("#voiceFollowMessage").textContent = `无法启动：${error.message}`;
    toast(`语音跟随无法启动：${error.message}`, 5000);
  } finally {
    state.voiceStarting = false;
    state.serverStarting = false;
    updateVoiceButtons();
  }
}

async function stopVoiceFollow({ silent = false } = {}) {
  state.activationSequence += 1;
  state.voiceStopping = true;
  updateVoiceButtons();
  const requests = [
    api(apiPath("/api/teleprompter/overlay/close"), {
      method: "POST",
      body: JSON.stringify({}),
    }),
  ];
  if (state.voiceAvailable !== false) {
    requests.push(api(apiPath("/api/teleprompter/follow/stop"), {
      method: "POST",
      body: JSON.stringify({}),
    }));
  }
  const results = await Promise.allSettled(requests);
  state.voiceStopping = false;
  state.serverStarting = false;
  const failure = results.find((result) => result.status === "rejected");
  state.voiceRunning = false;
  updateNativeOverlayStatus(false);
  updateVoiceButtons();
  $("#voiceFollowMessage").textContent = "语音跟随已停止，可以从当前行继续。";
  if (state.mode === "voice") $("#teleprompterPlaybackState").textContent = "语音跟随已停止";
  void fetchVoiceStatus(true);
  if (failure && !silent) {
    toast(`停止语音跟随时出现问题：${failure.reason?.message || "请重试"}`, 4000);
  }
}

async function seekVoiceFollow(direction) {
  resumeAutoFollow();
  const nextIndex = Math.max(
    0,
    Math.min(Math.max(0, state.cues.length - 1), state.currentLine + direction),
  );
  recognitionScroller?.cancel();
  updateCurrentLine(nextIndex, { center: true, clearRecognition: true });
  if (!state.voiceRunning) return;
  try {
    const payload = await api(apiPath("/api/teleprompter/follow/seek"), {
      method: "POST",
      body: JSON.stringify({ index: nextIndex }),
    });
    updateVoiceStatus(payload);
  } catch (error) {
    toast(`语音跟随位置没有同步：${error.message}`, 3500);
  }
}

let workspaceVisible = !window.frameElement?.classList.contains("hidden");
let healthTimer = null;
let linkedDraftTimer = null;

function startVoiceStatusPolling() {
  if (!workspaceVisible || document.hidden || state.voiceTimer != null) return;
  const pollVoice = async () => {
    const timer = state.voiceTimer;
    await fetchVoiceStatus(true);
    if (state.voiceTimer !== timer) return;
    state.voiceTimer = window.setTimeout(pollVoice, state.voiceRunning ? 250 : (state.voiceStarting ? 500 : 2000));
  };
  state.voiceTimer = window.setTimeout(pollVoice, 0);
}

function refreshPolling() {
  clearTimeout(state.voiceTimer);
  state.voiceTimer = null;
  clearInterval(healthTimer);
  clearInterval(linkedDraftTimer);
  if (!workspaceVisible || document.hidden) return;
  startVoiceStatusPolling();
  detectMicrophoneChanges();
  preloadVoiceModel();
  healthTimer = window.setInterval(watchLocalService, 3000);
  linkedDraftTimer = window.setInterval(refreshLinkedDraft, 2000);
}

function setWorkspaceVisible(visible) {
  if (visible === workspaceVisible) return;
  workspaceVisible = visible;
  if (!visible) {
    modelPreloadRequested = false;
    recognitionScroller?.cancel();
  }
  refreshPolling();
}

async function fetchVoiceStatus(silent = false) {
  if (!workspaceVisible || document.hidden || state.voicePolling || state.voiceAvailable === false) return;
  state.voicePolling = true;
  try {
    const payload = await api(apiPath("/api/teleprompter/follow/status"));
    state.voiceAvailable = true;
    state.voiceStatusFailures = 0;
    updateVoiceStatus(payload);
  } catch (error) {
    state.voiceStatusFailures += 1;
    if (state.voiceStatusFailures >= 2) {
      state.voiceAvailable = false;
      state.progressContractReady = null;
      state.voiceRunning = false;
      updateVoiceButtons();
    }
    if (!silent) toast(`无法读取语音跟随状态：${error.message}`);
  } finally {
    state.voicePolling = false;
  }
}

function updateVoiceStatus(payload) {
  const data = payload || {};
  state.voiceRunning = Boolean(data.running);
  state.serverStarting = Boolean(data.starting);
  const progressView = deriveVoiceProgressView(data);
  state.progressContractReady = progressView.contractReady;
  $("#voiceRecognizedText").textContent = progressView.recognizedText;
  $("#voiceLineProgress").textContent = progressView.headline;
  $("#voiceLineAlignment").textContent = progressView.alignment;
  if (progressView.tooltip) $("#voiceLineAlignment").title = progressView.tooltip;
  else $("#voiceLineAlignment").removeAttribute("title");
  const lineIndex = Number(data.recognized_index);
  const targetIndex = Number(data.current_index);
  const matchedCharacters = Number(data.matched_characters);
  const matchEventId = Number(data.match_event_id);
  const positionEventId = Number(data.position_event_id);
  if (
    state.voiceRunning
    && !state.manualBrowsing
    && Number.isFinite(positionEventId)
    && positionEventId > 0
    && positionEventId !== state.lastPositionEventId
    && Number.isFinite(targetIndex)
    && state.cues.length
  ) {
    state.lastPositionEventId = positionEventId;
    updateCurrentLine(targetIndex, { center: false });
    highlightRecognizedLine(targetIndex);
  }
  if (
    state.voiceRunning
    && !state.manualBrowsing
    && Number.isFinite(lineIndex)
    && Number.isFinite(matchEventId)
    && matchEventId > 0
    && matchEventId !== state.lastMatchEventId
    && matchedCharacters >= state.settings.match_characters
    && state.cues.length
  ) {
    state.lastMatchEventId = matchEventId;
    const safeTarget = Number.isFinite(targetIndex) ? targetIndex : lineIndex;
    updateCurrentLine(safeTarget, { center: false });
    highlightRecognizedLine(lineIndex);
  }
  const level = normalizeVoiceLevel(data.level ?? data.audio_level ?? data.volume);
  renderVoiceSpectrum(data.spectrum || data.bars, level);
  if (data.model_preload_state === "idle" && !state.voiceStarting && !state.voiceRunning) {
    modelPreloadRequested = false;
  }
  if (data.message) $("#voiceFollowMessage").textContent = String(data.message);
  if (data.error) $("#voiceFollowMessage").textContent = `语音跟随异常：${data.error}`;
  if (progressView.message) $("#voiceFollowMessage").textContent = progressView.message;
  updateNativeOverlayStatus(Boolean(data.overlay_running));
  const preloadState = String(data.model_preload_state || "idle");
  state.modelState = data.model_ready ? "ready" : preloadState;
  renderEngineStatus();
  const device = data.model_device === "cpu" ? "CPU" : (data.model_device === "cuda" ? "GPU" : "");
  const deviceLabel = device ? "（" + device + "）" : "";
  if (state.voiceRunning) {
    $("#voiceServiceState").textContent = "正在聆听" + deviceLabel;
    if (data.gpu_status) $("#voiceFollowMessage").textContent += " · " + data.gpu_status;
  } else if (state.voiceStarting && !state.voiceStopping && !data.error) {
    const elapsed = Math.floor((performance.now() - state.voiceStartTime) / 1000);
    $("#voiceServiceState").textContent = (data.model_ready ? "正在连接麦克风" : "正在准备语音模型") + " · " + elapsed + " 秒";
    if (!data.model_ready) {
      const stage = data.starting ? data.message : "正在准备语音模型…";
      $("#voiceFollowMessage").textContent = stage + " 就绪后自动开始，无需再次点击。";
    }
  } else if (data.model_ready || preloadState === "ready") {
    $("#voiceServiceState").textContent = "本地语音模型已就绪" + deviceLabel;
  } else if (preloadState === "loading") {
    $("#voiceServiceState").textContent = "正在后台预热语音模型";
  } else if (preloadState === "error") {
    $("#voiceServiceState").textContent = "预热未完成，开始时自动重试";
    if (data.model_preload_error) $("#voiceFollowMessage").textContent = data.model_preload_error;
  } else {
    $("#voiceServiceState").textContent = state.microphoneAvailable === false
      ? "没有检测到麦克风" : "本地语音服务可用";
  }
  if (!state.manualBrowsing) {
    $("#teleprompterPlaybackState").textContent = state.voiceRunning
      ? "正在语音跟随"
      : (state.mode === "voice" ? "等待语音跟随" : $("#teleprompterPlaybackState").textContent);
  }
  updateVoiceButtons();
  updateVoiceLineDisplay(data.total_lines);
}

function updateVoiceButtons() {
  const starting = state.voiceStarting || state.serverStarting;
  $("#startVoiceFollow").disabled = shouldDisableVoiceStart({
    voiceAvailable: state.voiceAvailable,
    contractReady: state.progressContractReady,
    microphoneAvailable: state.microphoneAvailable,
    voiceRunning: state.voiceRunning || starting || state.voiceStopping,
  });
  $("#stopVoiceFollow").disabled = state.voiceStopping || (!state.voiceRunning && !starting);
  $("#startVoiceFollow").textContent = starting && !state.voiceRunning ? "正在启动…" : "开始语音跟随";
}

function normalizeVoiceLevel(value) {
  let level = Number(value);
  if (!Number.isFinite(level)) return 0;
  if (level > 1) level /= 100;
  return Math.max(0, Math.min(1, level));
}

function renderVoiceSpectrum(values, level = 0) {
  const container = $("#voiceSpectrum");
  if (!container.children.length) {
    container.innerHTML = Array.from({ length: 28 }, () => "<i></i>").join("");
  }
  const source = Array.isArray(values) ? values.map(normalizeVoiceLevel) : [];
  [...container.children].forEach((bar, index) => {
    const value = source[index % Math.max(1, source.length)]
      ?? level * (0.42 + 0.58 * Math.abs(Math.sin(index * 0.73)));
    bar.style.height = `${Math.max(5, Math.round(value * 100))}%`;
  });
  $("#voiceLevelText").textContent = level > 0.62
    ? "声音清楚"
    : (level > 0.16 ? "正在收到声音" : "等待声音");
}

function updateVoiceLineDisplay(totalOverride) {
  const total = Number(totalOverride) || state.cues.length;
  const current = total ? Math.min(total, state.currentLine + 1) : 0;
  $("#voiceCurrentLine").textContent = `第 ${current} 行 / 共 ${total} 行`;
}

function updateNativeOverlayStatus(running, message = "") {
  state.overlayRunning = Boolean(running);
  const element = $("#nativeOverlayState");
  if (!element) return;
  element.classList.toggle("running", state.overlayRunning);
  element.textContent = message || (running ? "透明置顶窗已打开" : "点击开始语音跟随后显示透明置顶窗");
}

async function openNativeOverlay({ recover = false, silent = false } = {}) {
  if (!refs.text.value.trim()) {
    toast("请先输入提词内容");
    refs.text.focus();
    return false;
  }
  if (state.dirty && !(await saveDraft())) return false;
  try {
    const endpoint = recover || state.overlayRunning
      ? apiPath("/api/teleprompter/overlay/recover")
      : apiPath("/api/teleprompter/overlay/open");
    const payload = await api(endpoint, {
      method: "POST",
      body: JSON.stringify({}),
    });
    updateNativeOverlayStatus(
      Boolean(payload?.overlay_running),
      payload?.message || "",
    );
    if (!silent) toast(payload?.message || "透明提词窗已打开");
    return state.overlayRunning;
  } catch (error) {
    toast(`透明提词窗启动失败：${error.message}`, 5000);
    return false;
  }
}

function renderEngineStatus() {
  if (state.engineInstalled === null) return;
  const ready = state.modelState === "ready";
  $("#engineDot").className = ready && state.progressContractReady ? "ok" : "warn";
  $("#engineStatus").textContent = !state.progressContractReady
    ? "旧后台仍在运行，请完全退出后重新打开"
    : ready ? "本地语音模型已就绪"
    : state.modelState === "loading" ? "正在加载语音模型"
    : state.modelState === "error" ? "语音模型加载失败"
    : state.engineInstalled ? "语音组件已安装" : "本地语音组件不完整，匀速滚动仍可使用";
}

async function checkHealth() {
  try {
    const health = await api(apiPath("/api/health"));
    state.progressContractReady = (
      Number(health.progress_contract_version) === PROGRESS_CONTRACT_VERSION
    );
    state.engineInstalled = health.ok;
    renderEngineStatus();
    updateVoiceButtons();
  } catch (_) {
    state.progressContractReady = null;
    updateVoiceButtons();
    $("#engineDot").className = "warn";
    $("#engineStatus").textContent = "独立提示词念稿器服务连接异常";
  }
}

async function recoverVoiceState() {
  if (state.voiceRecoveryInFlight) return;
  state.voiceRecoveryInFlight = true;
  state.voiceAvailable = null;
  state.microphoneAvailable = null;
  state.progressContractReady = null;
  state.voiceStatusFailures = 0;
  state.voiceRunning = false;
  updateVoiceButtons();
  try {
    await checkHealth();
    await loadVoiceDevices();
    await fetchVoiceStatus(true);
  } finally {
    state.voiceRecoveryInFlight = false;
    updateVoiceButtons();
  }
}

function setServiceDisconnected(disconnected) {
  state.serviceDisconnected = disconnected;
  $("#serviceConnectionNotice").classList.toggle("hidden", !disconnected);
}

async function watchLocalService({ manualRetry = false } = {}) {
  if (state.healthWatchInFlight) return;
  state.healthWatchInFlight = true;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 2800);
  try {
    const response = await fetch(apiPath("/api/ping"), {
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status !== 204) throw new Error("提词器未响应");
    const wasDisconnected = state.serviceDisconnected;
    const missedResponse = state.healthWatchFailures > 0;
    state.healthWatchFailures = 0;
    if (wasDisconnected) {
      modelPreloadRequested = false;
      setServiceDisconnected(false);
      toast("独立提示词念稿器已经恢复连接");
    }
    if (missedResponse && state.dirty && !state.savePromise && state.autoSaveTimer == null) {
      void saveDraft({ silent: true });
    }
    if (wasDisconnected || state.voiceStatusFailures >= 2) {
      void recoverVoiceState();
    }
    detectMicrophoneChanges();
    preloadVoiceModel();
  } catch (_) {
    state.healthWatchFailures += 1;
    if (state.healthWatchFailures === 3) setServiceDisconnected(true);
    if ((manualRetry || state.healthWatchFailures >= 2) && !state.dirty
        && window.pywebview?.api?.reconnect_service) {
      void window.pywebview.api.reconnect_service().catch(() => {});
    }
  } finally {
    clearTimeout(timeout);
    state.healthWatchInFlight = false;
  }
}

refs.text.addEventListener("input", () => {
  if (state.voiceRunning || state.voiceStarting) stopVoiceAfterScriptChange();
  recognitionScroller?.cancel();
  clearRecognizedHighlight();
  setText(refs.text.value, { markDirty: true });
});

$("#selectSource").addEventListener("click", selectSource);
$("#saveNow").addEventListener("click", () => saveDraft());
$("#voiceModeButton").addEventListener("click", () => {
  applyMode("voice");
  detectMicrophoneChanges();
  preloadVoiceModel();
});
$("#constantModeButton").addEventListener("click", () => applyMode("constant"));
$("#teleprompterPlayPause").addEventListener("click", toggleConstantPrompt);
$("#teleprompterReset").addEventListener("click", resetPromptPosition);
$("#refreshMicrophones").addEventListener("click", () => loadVoiceDevices());
navigator.mediaDevices?.addEventListener("devicechange", detectMicrophoneChanges);
$("#startVoiceFollow").addEventListener("click", startVoiceFollow);
$("#stopVoiceFollow").addEventListener("click", stopVoiceFollow);
$("#previousPromptLine").addEventListener("click", () => seekVoiceFollow(-1));
$("#nextPromptLine").addEventListener("click", () => seekVoiceFollow(1));

[
  "#teleprompterSpeed",
  "#teleprompterFontSize",
  "#teleprompterLineHeight",
  "#teleprompterLineChars",
  "#teleprompterOverlayScale",
  "#teleprompterFocusPosition",
  "#teleprompterMirror",
  "#teleprompterThreshold",
  "#teleprompterUseGpu",
].forEach((selector) => {
  $(selector).addEventListener("input", () => updateSettingsFromControls());
});

$("#teleprompterMicrophone").addEventListener("change", () => {
  updateSettingsFromControls();
});

refs.viewport.addEventListener("scroll", () => {
  if (state.manualBrowsing || (!state.playing && !state.voiceRunning)) {
    updateCurrentLineFromScroll();
  }
});
refs.viewport.addEventListener("wheel", beginManualBrowsing, { passive: true });
refs.viewport.addEventListener("pointerdown", beginManualBrowsing);

window.addEventListener("resize", updateFocusLayout);
window.addEventListener("message", (event) => {
  if (
    event.origin !== window.location.origin
    || event.data?.type !== "selfmedia:teleprompter-deactivated"
  ) return;
  state.activationSequence += 1;
  state.voiceRunning = false;
  updateNativeOverlayStatus(false);
  updateVoiceButtons();
  $("#voiceFollowMessage").textContent = "已切换到剪辑，语音跟随和提词弹幕均已关闭。";
  $("#teleprompterPlaybackState").textContent = "等待语音跟随";
});
window.addEventListener("beforeunload", (event) => {
  if (!state.dirty) return;
  event.preventDefault();
  event.returnValue = "";
});

document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    saveDraft();
  }
});

$("#retryServiceConnection").addEventListener("click", () => watchLocalService({ manualRetry: true }));

recognitionScroller = window.PromptMotion.createRecognitionScroller({
  requestFrame: (callback) => window.requestAnimationFrame(callback),
  cancelFrame: (frameId) => window.cancelAnimationFrame(frameId),
  readPosition: () => refs.viewport.scrollTop,
  writePosition: (position) => {
    refs.viewport.scrollTop = position;
  },
  getTargetPosition: promptTargetScrollTop,
  highlight: highlightRecognizedLine,
  duration: 1000,
});

renderVoiceSpectrum([], 0);
voiceControlsReady = true;
preloadVoiceModel();
void loadVoiceDevices();
loadDraft().then(() => {
  voiceControlsReady = true;
  preloadVoiceModel();
  void loadVoiceDevices({ quiet: true });
  window.pywebview?.onActiveDocumentChanged?.((documentContext) => {
    applyActiveDocument(documentContext).catch((error) => toast(`同步当前文稿失败：${error.message}`, 5000));
  });
  return syncActiveDocumentFromHost({ silent: true });
});
window.pywebview?.onWorkspaceVisibilityChanged?.(setWorkspaceVisible);
window.addEventListener("message", (event) => {
  if (event.source === window.parent && event.origin === location.origin && event.data?.type === "selfmedia:visibility") {
    setWorkspaceVisible(event.data.visible === true);
  }
});
document.addEventListener("visibilitychange", refreshPolling);
refreshPolling();
checkHealth();
