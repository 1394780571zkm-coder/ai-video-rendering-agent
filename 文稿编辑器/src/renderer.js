'use strict';

const embeddedInWorkbench = new URLSearchParams(window.location.search).get('embedded') === '1';
document.documentElement.classList.toggle('embedded-workbench', embeddedInWorkbench);

const api = window.writerApi;
const AUTOSAVE_DELAY = 350;
const AUTOSAVE_RETRY_DELAYS = [250, 750, 1_500];
const TASK_REFRESH_DELAY = 650;
const EMPTY_SETTINGS = Object.freeze({
  codex: { status: { phase: 'starting', canRun: false, message: '正在连接本机 Codex' }, runtime: {}, models: [], selection: {} },
});

function storedSkillSelections() {
  try {
    const value = JSON.parse(localStorage.getItem('writer.activeSkills') || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

const state = {
  projects: [],
  currentProject: null,
  selectedProjectId: '',
  workbenchProject: null,
  sharedAssets: [],
  sharedAssetsModalMode: 'manage',
  sharedAssetsUploading: false,
  modelSettings: structuredClone(EMPTY_SETTINGS),
  dirty: false,
  saving: false,
  saveTimer: null,
  savePromise: null,
  saveRetryCount: 0,
  lastSavedText: '',
  activeDocumentPublishTimer: null,
  foregroundBusy: false,
  projectSwitching: false,
  projectSwitchSequence: 0,
  importedFile: null,
  sidebarCollapsed: localStorage.getItem('writer.sidebarCollapsed') === 'true',
  sidebarView: ['products', 'outline'].includes(localStorage.getItem('writer.sidebarView')) ? localStorage.getItem('writer.sidebarView') : 'tasks',
  activeSkillByUnit: new Map(Object.entries(storedSkillSelections())),
  expandedProducts: new Set(),
  expandedRefinements: new Set(),
  pendingRefinements: new Set(),
  refinementDrafts: new Map(),
  lastCaretUnitId: '',
  taskRefreshTimer: null,
  taskRefreshInFlight: false,
  taskSnapshotFingerprint: '',
  lastTaskSequenceByUnit: new Map(),
  selectionIntentDraft: null,
  selectionIntentMemory: [],
  selectionTaskBasket: null,
  focusedIntentId: '',
  hoveredIntentIds: [],
  hoveredIntentRange: null,
  selectionIntentSavePromise: null,
  selectionIntentSaving: false,
  selectionIntentPositionFrame: 0,
  selectionIntentObjectUrls: new Set(),
  selectionIntentSkillSearch: '',
  selectionIntentSkillCategory: '全部',
  selectionIntentSkillPreviews: new Map(),
  editorHighlightFrame: 0,
  intentHighlightEntries: [],
  intentPreviewId: '',
  unitCanvas: {
    unitId: '',
    canvasPath: '',
    canvasSha256: '',
    document: null,
    resolvedFiles: {},
    selectedNodeId: '',
    selectedNodeIds: new Set(),
    selectedEdgeId: '',
    editingNodeId: '',
    connectFromNodeId: '',
    connectMode: false,
    dirty: false,
    saving: false,
    zoom: 1,
    originX: 240,
    originY: 220,
    panX: 48,
    panY: 48,
    worldWidth: 6400,
    worldHeight: 4200,
    tool: 'select',
    pointer: null,
    spacePressed: false,
    inputHistoryActive: false,
    history: [],
    future: [],
    atomicSkills: [],
    atomicSkillsLoading: false,
    skillPanelOpen: false,
    skillSearch: '',
    dropWorldPoint: null,
    colorMenuNodeId: '',
    connectFromSide: 'right',
    clipboard: null,
    pasteCount: 0,
    lastPointerWorld: null,
  },
  allowWindowClose: false,
  unsubscribers: [],
};

const ui = {};
let outlineEditor = null;

function byId(id) { return document.getElementById(id); }

function cacheUi() {
  for (const id of [
    'newProjectButton', 'projectSelect', 'openProjectFolderButton', 'deleteProjectButton', 'proofreadButton', 'polishButton', 'importAudioButton', 'codexHeaderState', 'codexHeaderLabel',
    'allProjectsModal', 'allProjectsSearchInput', 'allProjectsCountSummary', 'allProjectsList',
    'sharedAssetsButton', 'sharedAssetsCountBadge', 'sharedAssetsModal', 'sharedAssetsModalTitle', 'sharedAssetsModalDesc',
    'sharedAssetsDropZone', 'sharedAssetsFileInput', 'sharedAssetsModalCount', 'sharedAssetsGrid',
    'selectionIntentMediaRow', 'selectionIntentSharedAssetsButton', 'selectionIntentSharedAssetsCount',
    'toggleUnitPanelButton', 'settingsButton', 'workspace', 'documentTitle', 'documentPath', 'unitCountBadge',
    'backgroundCountBadge', 'editorCanvas', 'editorHighlights', 'editor', 'characterCount', 'autosaveState', 'unitSidebar', 'unitSidebarSummary',
    'unitTaskList', 'toastRegion', 'createProjectModal', 'projectNameInput', 'projectDropZone',
    'projectFileInput', 'projectDropTitle', 'projectDropDetail', 'confirmCreateProjectButton', 'settingsModal',
    'codexConnectionStatus', 'codexConnectionDetail', 'codexModel', 'codexReasoningEffort', 'codexServiceTier',
    'refreshCodexButton', 'loginCodexButton', 'saveSettingsButton',
    'progressModal', 'progressTitle', 'progressMessage', 'progressModalBar', 'minimizeButton', 'maximizeButton', 'closeButton',
    'selectionIntentPopover', 'selectionIntentEyebrow', 'selectionIntentTitle', 'selectionIntentQuote', 'selectionIntentModeGroup',
    'addSelectionToTaskButton', 'viewSelectionTasksButton', 'selectionTaskRanges', 'selectionTaskDock', 'resumeSelectionTaskButton', 'discardSelectionTaskButton',
    'selectionExistingTasks',
    'selectionIntentInstructionLabel', 'selectionIntentInstruction', 'selectionIntentDropZone', 'selectionIntentFileInput',
    'selectionIntentAttachmentList', 'selectionIntentSkillChoice', 'selectionIntentSkillButton', 'selectionIntentSkillSummary',
    'selectionIntentStorageHint', 'selectionIntentExecutionHint', 'selectionIntentSaveButton', 'selectionIntentWebSearchButton',
    'selectionIntentCancelButton', 'selectionIntentConfirmButton', 'intentResultPreview',
    'researchSourcesModal', 'researchSourcesQuote', 'researchSourcesList', 'closeResearchSourcesButton',
    'selectionIntentSkillModal', 'closeSelectionIntentSkillModalButton', 'selectionIntentSkillSearchInput',
    'selectionIntentSkillCatalogSummary', 'selectionIntentSkillCategories', 'selectionIntentSkillGrid',
    'unitCanvasModal', 'unitCanvasTitle', 'unitCanvasSummary', 'closeUnitCanvasButton', 'addCanvasTextNodeButton',
    'addCanvasGroupNodeButton', 'addCanvasLinkNodeButton', 'addCanvasSkillNodeButton', 'canvasSelectToolButton',
    'canvasHandToolButton', 'connectCanvasNodesButton', 'importCanvasImageButton', 'unitCanvasFileInput', 'unitCanvasColorPicker',
    'undoCanvasButton', 'redoCanvasButton', 'fitCanvasButton', 'zoomOutCanvasButton', 'resetCanvasZoomButton', 'zoomInCanvasButton',
    'unitCanvasViewport', 'unitCanvasWorld', 'unitCanvasEdges', 'unitCanvasNodes', 'unitCanvasMarquee', 'unitCanvasDropHint',
    'unitCanvasInspectorEmpty', 'unitCanvasInspector', 'unitCanvasInspectorType', 'unitCanvasTextField', 'unitCanvasNodeTextLabel',
    'unitCanvasNodeText', 'unitCanvasEdgeField', 'unitCanvasEdgeLabel', 'unitCanvasSkillDetails', 'unitCanvasFilePath',
    'deleteCanvasNodeButton', 'unitCanvasSkillPanel', 'closeCanvasSkillPanelButton', 'canvasSkillSearchInput', 'unitCanvasSkillList',
    'unitCanvasSaveState', 'unitCanvasDiffSummary', 'openUnitCanvasFolderButton', 'saveUnitCanvasButton',
  ]) ui[id] = byId(id);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function safeMessage(error, fallback = '操作没有完成，请稍后重试。') {
  return String(error?.message || error?.error || error || fallback).trim() || fallback;
}

function array(value) { return Array.isArray(value) ? value : []; }
function firstText(...values) { for (const value of values) if (typeof value === 'string' && value.trim()) return value.trim(); return ''; }
function normalizeText(value) { return String(value ?? '').replace(/\r\n?/g, '\n'); }
function basename(filePath) { return String(filePath || '').split(/[\\/]/).filter(Boolean).pop() || ''; }

function normalizeSettings(raw = {}) {
  const codex = raw.codex && typeof raw.codex === 'object' ? raw.codex : {};
  return {
    codex: {
      status: { ...EMPTY_SETTINGS.codex.status, ...(codex.status || {}) },
      runtime: { ...(codex.runtime || {}) },
      models: array(codex.models),
      selection: { ...(codex.selection || {}) },
    },
  };
}

function normalizeProject(project) {
  if (!project) return null;
  return {
    ...project,
    id: String(project.id || project.name || ''),
    name: firstText(project.name, project.id, '未命名文稿'),
    text: normalizeText(project.text ?? project.sourceText ?? ''),
    path: firstText(project.path, project.projectRoot),
    sourceFile: firstText(project.sourceFile, project.sourcePath),
  };
}

function normalizeWorkbenchProject(project) {
  if (!project) return null;
  return {
    ...project,
    units: array(project.units).map((unit) => ({
      ...unit,
      id: String(unit.id || ''),
      order: Number(unit.order) || 0,
      revision: Number(unit.revision || unit.writerRevision) || 1,
      preparation: unit.preparation && typeof unit.preparation === 'object' ? unit.preparation : {},
      materialFiles: array(unit.materialFiles),
      outputFiles: array(unit.outputFiles),
      creativeIntents: array(unit.creativeIntents).map((intent) => (
        intent?.mode === 'talking_head' ? { ...intent, mode: 'provided_video' } : intent
      )),
    })).sort((left, right) => left.order - right.order),
  };
}

function statusKey(unit) {
  const value = firstText(unit?.preparation?.status, unit?.writerPreparationStatus, 'draft');
  return value.toLowerCase().replace(/([a-z0-9])([A-Z])/g, '$1_$2').replaceAll('-', '_');
}

function statusView(unit) {
  const status = statusKey(unit);
  if (['ready', 'completed', 'complete', 'rendered'].includes(status)) return { key: 'ready', label: '已准备', tone: 'ready' };
  if (['waiting_materials', 'awaiting_user_material'].includes(status)) return { key: 'waiting_materials', label: '待补素材', tone: 'waiting' };
  if (['awaiting_user_approval'].includes(status)) return { key: 'waiting_materials', label: '待你确认', tone: 'waiting' };
  if (['failed', 'blocked', 'error'].includes(status)) return { key: 'failed', label: '执行未完成', tone: 'error' };
  if (['canceled', 'cancelled'].includes(status)) return { key: 'canceled', label: '已取消', tone: 'idle' };
  if (['prepared'].includes(status)) return { key: 'ready', label: '前置完成', tone: 'ready' };
  if (['pending_analysis', 'draft', 'writing', 'stale'].includes(status)) return {
    key: 'draft',
    label: status === 'stale' ? '待重分析' : status === 'pending_analysis' ? '待分析' : '写作中',
    tone: 'idle',
  };
  if (['queued', 'waiting_codex'].includes(status)) return { key: 'running', label: status === 'waiting_codex' ? '等 Codex' : '排队中', tone: 'running' };
  return { key: 'running', label: '准备中', tone: 'running' };
}

function taskStatusView(task = {}) {
  const status = String(task.status || '').toLowerCase().replaceAll('-', '_');
  if (['completed', 'ready', 'prepared', 'provided'].includes(status)) return { label: status === 'provided' ? '已提供' : '已完成', tone: 'ready' };
  if (['waiting', 'waiting_materials', 'awaiting_user_approval'].includes(status)) return { label: status === 'awaiting_user_approval' ? '待确认' : '等待素材', tone: 'waiting' };
  if (['failed', 'blocked', 'needs_attention'].includes(status)) return { label: '执行失败', tone: 'error' };
  if (['queued', 'draft'].includes(status)) return { label: status === 'queued' ? '排队中' : '待开始', tone: 'idle' };
  return { label: '进行中', tone: 'running' };
}

function localFileUrl(filePath) {
  const value = String(filePath || '').replace(/\\/g, '/');
  return value ? encodeURI(`file:///${value}`) : '';
}

function isImage(file = {}) { return /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(firstText(file.path, file.name)); }

const CREATIVE_INTENT_MODES = Object.freeze({
  visual_idea: { label: '想法与素材', hint: '只记录这段的想法、附件及其用途，供画布和后续执行参考。' },
  provided_video: { label: '使用我的视频', hint: '将实拍、真人出镜或录屏储存到这段选区。' },
  on_camera: { label: '真人出镜', hint: '由你对着镜头演讲；念稿时显示为红字。' },
  image_generation: { label: '生图', hint: '根据选中的原文和你写的需求，在后台生成图片并保存到当前 Unit 画布。' },
  store_material: { label: '想法与素材', hint: '旧版储存记录，打开后按新的“想法与素材”处理。' },
});

function isAnnotationIntentMode(mode) {
  return ['provided_video', 'talking_head', 'on_camera'].includes(mode);
}

const PROVIDED_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.mkv'];
const isProvidedVideoFile = name => PROVIDED_VIDEO_EXTENSIONS.includes(String(name || '').toLowerCase().match(/\.[^.]+$/u)?.[0]);

function acceptsIntentAttachment(mode, attachment) {
  if (mode === 'provided_video') return isProvidedVideoFile(firstText(attachment.name, attachment.file?.name, attachment.relativePath));
  return !isAnnotationIntentMode(mode);
}

function trimSelectionBounds(text, rawStart, rawEnd) {
  const source = String(text || '');
  let start = Math.max(0, Math.min(source.length, Number(rawStart) || 0));
  let end = Math.max(start, Math.min(source.length, Number(rawEnd) || 0));
  while (start < end && /\s/u.test(source[start])) start += 1;
  while (end > start && /\s/u.test(source[end - 1])) end -= 1;
  return { start, end, text: source.slice(start, end) };
}

function unitForSelection(start, end) {
  if (!(Number.isInteger(start) && Number.isInteger(end) && end > start)) return null;
  return (state.workbenchProject?.units || []).find((unit) => {
    const unitStart = Number(unit.sourceSpan?.start);
    const unitEnd = Number(unit.sourceSpan?.end);
    return Number.isInteger(unitStart) && Number.isInteger(unitEnd) && start >= unitStart && end <= unitEnd;
  }) || null;
}

function intentAttachmentType(value = {}) {
  const mediaType = firstText(value.mediaType, value.type, value.file?.type).toLowerCase();
  const name = firstText(value.name, value.file?.name, value.path, value.relativePath).toLowerCase();
  if (mediaType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(name)) return 'image';
  if (mediaType.startsWith('video/') || /\.(mp4|mov|webm|mkv)$/i.test(name)) return 'video';
  if (/\.md$/i.test(name) || mediaType.includes('markdown')) return 'markdown';
  return 'text';
}

function releaseSelectionIntentObjectUrls() {
  const retained = new Set([state.selectionIntentDraft, state.selectionTaskBasket,
    ...state.selectionIntentMemory.map((entry) => entry.draft)]
    .flatMap((draft) => array(draft?.attachments).map((attachment) => attachment.previewUrl)).filter(Boolean));
  for (const url of state.selectionIntentObjectUrls) {
    if (retained.has(url)) continue;
    URL.revokeObjectURL(url);
    state.selectionIntentObjectUrls.delete(url);
  }
}

function rememberSelectionIntentDraft(draft) {
  if (ui.editor.value.slice(draft.start, draft.end) !== draft.selectedText) return;
  draft.instruction = ui.selectionIntentInstruction.value;
  if (draft.selectionTab) draft.instructionsByTab[draft.selectionTab] = draft.instruction;
  if (!Object.values(draft.instructionsByTab).some((value) => String(value || '').trim())
    && !draft.attachments.length && !draft.atomicSkill && draft.mode === 'visual_idea') return;
  const memory = state.selectionIntentMemory;
  const now = Date.now();
  for (let index = memory.length - 1; index >= 0; index -= 1) {
    if (now - memory[index].savedAt > window.selectionDraftMemory.LIFETIME_MS) memory.splice(index, 1);
  }
  const entry = { draft, savedAt: now };
  memory.push(entry);
  if (memory.length > 8) memory.shift();
  releaseSelectionIntentObjectUrls();
  window.setTimeout(() => {
    const index = memory.indexOf(entry);
    if (index >= 0) memory.splice(index, 1);
    releaseSelectionIntentObjectUrls();
  }, window.selectionDraftMemory.LIFETIME_MS + 1);
}

function restoreSelectionIntentDraft(projectId, start, end, text) {
  const memory = state.selectionIntentMemory;
  const index = window.selectionDraftMemory.matchingIndex(memory, { projectId, start, end, text });
  if (index < 0) return null;
  return memory.splice(index, 1)[0].draft;
}

function closeSelectionIntentPopover(options = {}) {
  if (!ui.selectionIntentPopover) return;
  ui.selectionIntentPopover.hidden = true;
  ui.selectionIntentDropZone?.classList.remove('is-dragging');
  if (ui.selectionIntentSkillModal) ui.selectionIntentSkillModal.hidden = true;
  if (options.keepDraft !== true) {
    if (state.selectionTaskBasket === state.selectionIntentDraft) {
      state.selectionIntentDraft = null;
      return;
    }
    if (state.selectionIntentDraft && options.saved !== true) rememberSelectionIntentDraft(state.selectionIntentDraft);
    state.selectionIntentDraft = null;
    releaseSelectionIntentObjectUrls();
    if (ui.selectionIntentFileInput) ui.selectionIntentFileInput.value = '';
  }
}

function selectionIntentExisting(unit, localStart, localEnd, selectedText) {
  const exact = array(unit?.creativeIntents).find((intent) => (
    intent.status !== 'needs_reanchor'
    && Number(intent.start) === localStart
    && Number(intent.end) === localEnd
    && String(intent.sourceText || '') === selectedText
  ));
  return exact || null;
}

function creativeIntentResultProducts(unit, intent) {
  if (intent?.mode === 'store_material') return [];
  const intentId = firstText(intent?.intentId, intent?.id);
  const unitStart = Math.max(0, Number(unit?.sourceSpan?.start) || 0);
  const absoluteStart = unitStart + Number(intent?.start || 0);
  const absoluteEnd = unitStart + Number(intent?.end || 0);
  const matched = [];
  const seen = new Set();
  for (const workspace of skillWorkspacesForUnit(unit)) {
    for (const product of array(workspace.products).filter(isDeliverableProduct)) {
      const tag = product.locationTag && typeof product.locationTag === 'object' ? product.locationTag : {};
      const range = tag.sourceRange || product.sourceRange;
      const rangeStart = Number(range?.start);
      const rangeEnd = Number(range?.end);
      const productIntentId = firstText(tag.intentId, product.intentId);
      const workspaceIntentIds = array(workspace.creativeIntentIds).filter(Boolean);
      const belongsHere = productIntentId
        ? productIntentId === intentId
        : Number.isFinite(rangeStart) && Number.isFinite(rangeEnd)
          ? rangeStart === absoluteStart && rangeEnd === absoluteEnd
          : workspaceIntentIds.length === 1 && workspaceIntentIds[0] === intentId;
      if (!belongsHere) continue;
      const imagePath = normalizeProductType(product.type) === 'image' ? productOutputPath(product).replace(/\\/g, '/').toLowerCase() : '';
      const key = imagePath ? `image:${imagePath}` : `${workspace.skillId}::${product.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matched.push({ key, workspace, product });
    }
  }
  return matched;
}

function creativeIntentWorkItems(unit, intent) {
  const intentId = firstText(intent?.intentId, intent?.id);
  if (!intentId) return [];
  const matching = skillWorkspacesForUnit(unit)
    .flatMap((workspace) => array(workspace.workItems))
    .filter((item) => firstText(item.intentId) === intentId);
  const latestByType = new Map();
  for (const item of matching) latestByType.set(firstText(item.executionType, item.type), item);
  return [...latestByType.values()];
}

function creativeIntentHighlightState(unit, intent, products) {
  if (intent.status === 'needs_reanchor') return 'needs_attention';
  if (isAnnotationIntentMode(intent.mode)) return 'ready';
  const tasks = creativeIntentWorkItems(unit, intent);
  if (tasks.some((item) => ['failed', 'blocked', 'needs_attention'].includes(String(item.status || '').toLowerCase()))) return 'needs_attention';
  if (tasks.some((item) => ['queued', 'running'].includes(String(item.status || '').toLowerCase()))) return 'pending';
  return products.length || ['visual_idea', 'store_material'].includes(intent.mode) ? 'ready' : 'pending';
}

function collectCreativeIntentHighlights() {
  const text = ui.editor?.value || '';
  const entries = [];
  for (const unit of state.workbenchProject?.units || []) {
    const unitStart = Number(unit.sourceSpan?.start);
    if (!Number.isInteger(unitStart)) continue;
    for (const intent of array(unit.creativeIntents)) {
      const start = unitStart + Number(intent.start);
      const end = unitStart + Number(intent.end);
      if (!(Number.isInteger(start) && Number.isInteger(end) && end > start && start >= 0 && end <= text.length)) continue;
      const products = creativeIntentResultProducts(unit, intent);
      if (text.slice(start, end) === intent.sourceText) entries.push({
        intentId: firstText(intent.intentId, intent.id, `${unit.id}-${start}-${end}`),
        unit,
        intent,
        products,
        start,
        end,
        state: creativeIntentHighlightState(unit, intent, products),
      });
      for (const value of array(intent.relatedSelections)) {
        const anchor = window.selectionAnchors.resolve(value, text);
        if (anchor.status !== 'confirmed') continue;
        entries.push({ intentId: intent.intentId, unit, intent, products, state: creativeIntentHighlightState(unit, intent, products), start: anchor.start, end: anchor.end, related: true });
      }
    }
  }
  return entries.sort((left, right) => left.start - right.start || right.end - left.end);
}

function syncEditorHighlightsScroll() {
  if (!ui.editorHighlights || !ui.editor) return;
  ui.editorHighlights.style.width = `${ui.editor.clientWidth}px`;
  ui.editorHighlights.style.height = `${ui.editor.clientHeight}px`;
  ui.editorHighlights.scrollTop = ui.editor.scrollTop;
  ui.editorHighlights.scrollLeft = ui.editor.scrollLeft;
}

function syncEditorSelectionPaint() {
  const { selectionStart, selectionEnd } = ui.editor;
  ui.editorCanvas.classList.toggle('has-editor-selection', selectionStart !== selectionEnd);
  syncEditorHighlightsScroll();
}

function renderEditorHighlights() {
  if (!ui.editorHighlights || !ui.editor) return;
  const text = ui.editor.value;
  const entries = collectCreativeIntentHighlights();
  state.intentHighlightEntries = entries;
  const hasCameraText = entries.some((entry) => entry.intent.mode === 'on_camera' && entry.intent.status === 'confirmed' && text.slice(entry.start, entry.end) === entry.intent.sourceText);
  ui.editor.classList.toggle('camera-colors', hasCameraText);
  ui.editorHighlights.classList.toggle('camera-colors', hasCameraText);
  syncEditorSelectionPaint();
  // Newlines have zero-width inline boxes; decorating them draws phantom vertical bars.
  const lineBoundaries = [...text.matchAll(/\n/g)].flatMap((match) => [match.index, match.index + 1]);
  const boundaries = [...new Set([0, text.length, ...lineBoundaries, ...entries.flatMap((entry) => [entry.start, entry.end])])]
    .filter((value) => value >= 0 && value <= text.length)
    .sort((left, right) => left - right);
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const start = boundaries[index];
    const end = boundaries[index + 1];
    if (end <= start) continue;
    const active = entries
      .filter((entry) => entry.start <= start && entry.end >= end)
      .sort((left, right) => (left.end - left.start) - (right.end - right.start));
    const value = text.slice(start, end);
    if (!active.length || /^\s*$/.test(value)) fragment.append(document.createTextNode(value));
    else {
      const selected = active[0];
      const span = document.createElement('span');
      span.className = 'editor-highlight';
      span.dataset.intentId = selected.intentId;
      span.dataset.intentIds = JSON.stringify([...new Set(active.map((entry) => entry.intentId))]);
      span.dataset.highlightStart = String(start);
      span.dataset.highlightEnd = String(end);
      span.dataset.taskCount = String(new Set(active.map((entry) => entry.intentId)).size);
      span.classList.toggle('is-task-focused', active.some((entry) => entry.intentId === state.focusedIntentId));
      span.classList.toggle('is-task-muted', Boolean(state.focusedIntentId) && !active.some((entry) => entry.intentId === state.focusedIntentId));
      span.dataset.state = selected.state;
      span.dataset.mode = selected.intent.status === 'confirmed' && text.slice(selected.start, selected.end) === selected.intent.sourceText ? selected.intent.mode : '';
      span.textContent = value;
      fragment.append(span);
    }
  }
  // Mirror textarea's trailing line box when text ends with a newline, and ensure
  // #editorHighlights never clamps scrollTop short of #editor at the bottom.
  fragment.append(document.createTextNode('\n\u200b'));
  ui.editorHighlights.replaceChildren(fragment);
  syncEditorHighlightsScroll();
  updateHoveredIntentHighlights(state.hoveredIntentIds, state.hoveredIntentRange);
  if (state.intentPreviewId && !state.intentPreviewId.split('|').some((id) => entries.some((entry) => entry.intentId === id))) hideIntentResultPreview();
}

function updateHoveredIntentHighlights(ids = [], hoveredRange = null) {
  const hoverState = window.intentHighlightHover.classify(state.intentHighlightEntries, ids, hoveredRange);
  state.hoveredIntentIds = hoverState.activeIntentIds;
  state.hoveredIntentRange = hoverState.activeIntentIds.length ? hoveredRange : null;
}

function scheduleEditorHighlights() {
  if (state.editorHighlightFrame) window.cancelAnimationFrame(state.editorHighlightFrame);
  state.editorHighlightFrame = window.requestAnimationFrame(() => {
    state.editorHighlightFrame = 0;
    renderEditorHighlights();
  });
}

function creativeIntentAtPoint(clientX, clientY) {
  for (const span of ui.editorHighlights?.querySelectorAll('.editor-highlight') || []) {
    const hit = [...span.getClientRects()].some((rect) => (
      clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
    ));
    if (hit) {
      const ids = span.dataset.intentIds ? JSON.parse(span.dataset.intentIds) : [span.dataset.intentId];
      const hoveredRange = { start: Number(span.dataset.highlightStart), end: Number(span.dataset.highlightEnd) };
      const matches = ids.map((id) => state.intentHighlightEntries.find((entry) => (
        entry.intentId === id && entry.start < hoveredRange.end && entry.end > hoveredRange.start
      ))).filter(Boolean);
      return matches.length ? { ...matches[0], overlappingEntries: matches, hoveredRange, anchorElement: span } : null;
    }
  }
  return null;
}

function intentPreviewProduct(entry) {
  const { product } = entry;
  const type = normalizeProductType(product.type);
  if (type === 'image') {
    const imagePath = productOutputPath(product);
    return `<article class="intent-result-preview__item"><img class="intent-result-preview__image" src="${escapeHtml(localFileUrl(imagePath))}" alt=""><div class="intent-result-preview__body"><strong>${escapeHtml(firstText(product.title, '生成图片'))}</strong><p>${escapeHtml(firstText(product.usage, product.message, '图片已经生成，可以在右侧继续微调。'))}</p></div></article>`;
  }
  if (type === 'research') {
    const urls = [firstText(product.url), ...array(product.sources).map((source) => firstText(source?.url))]
      .filter((url, index, list) => /^https:\/\//i.test(url) && list.indexOf(url) === index);
    return `<article class="intent-result-preview__item"><div class="intent-result-preview__body"><strong>${escapeHtml(firstText(product.title, '网页搜索结果'))}</strong><p>${escapeHtml(firstText(product.content, product.summary, product.message))}</p><div class="intent-result-preview__links">${urls.slice(0, 5).map((url) => `<button type="button" data-open-url="${escapeHtml(url)}" title="打开来源网页">${escapeHtml(url)}</button>`).join('')}</div></div></article>`;
  }
  return `<article class="intent-result-preview__item"><div class="intent-result-preview__body"><strong>${escapeHtml(firstText(product.title, '文字成品'))}</strong><p>${escapeHtml(firstText(product.content, product.summary, product.message, '文字成品已经写入文件。'))}</p>${productOutputPath(product) ? `<div class="intent-result-preview__links"><button type="button" data-open-path="${escapeHtml(productOutputPath(product))}">打开完整文字成品</button></div>` : ''}</div></article>`;
}

let intentPreviewHideTimer = null;

function cancelIntentPreviewHide() {
  if (intentPreviewHideTimer !== null) window.clearTimeout(intentPreviewHideTimer);
  intentPreviewHideTimer = null;
}

function scheduleIntentPreviewHide() {
  if (ui.intentResultPreview.hidden || intentPreviewHideTimer !== null) return;
  intentPreviewHideTimer = window.setTimeout(hideIntentResultPreview, 700);
}

function hideIntentResultPreview() {
  cancelIntentPreviewHide();
  ui.intentResultPreview.hidden = true;
  state.intentPreviewId = '';
  updateHoveredIntentHighlights();
}

function showIntentResultPreview(entry) {
  if (!entry || !ui.selectionIntentPopover.hidden) return;
  cancelIntentPreviewHide();
  const entries = entry.overlappingEntries || [entry];
  const ids = entries.map((item) => item.intentId);
  const hit = entry.anchorElement || [...ui.editorHighlights.querySelectorAll('.editor-highlight')].find((span) => span.dataset.intentId === entry.intentId);
  if (!hit) return;
  const belongs = (node) => node?.nodeType === Node.ELEMENT_NODE && node.classList.contains('editor-highlight')
    && (node.dataset.intentIds ? JSON.parse(node.dataset.intentIds) : [node.dataset.intentId]).some((id) => ids.includes(id));
  const spans = [hit];
  for (const direction of ['previousSibling', 'nextSibling']) {
    for (let node = hit[direction]; node; node = node[direction]) {
      if (node.nodeType === Node.TEXT_NODE && /^\s*$/.test(node.textContent)) continue;
      if (!belongs(node)) break;
      if (direction === 'previousSibling') spans.unshift(node); else spans.push(node);
    }
  }
  const viewport = ui.editor.getBoundingClientRect();
  const rects = spans.flatMap((span) => [...span.getClientRects()]).filter((rect) => rect.bottom > viewport.top && rect.top < viewport.bottom);
  if (!rects.length) return hideIntentResultPreview();
  const anchor = { left: Math.max(viewport.left, Math.min(...rects.map((rect) => rect.left))), right: Math.min(viewport.right, Math.max(...rects.map((rect) => rect.right))),
    top: Math.max(viewport.top, Math.min(...rects.map((rect) => rect.top))), bottom: Math.min(viewport.bottom, Math.max(...rects.map((rect) => rect.bottom))) };
  updateHoveredIntentHighlights(entries.map((item) => item.intentId), entry.hoveredRange);
  const key = entries.map((item) => item.intentId).sort().join('|');
  if (state.intentPreviewId !== key || ui.intentResultPreview.hidden) {
    const rows = entries.map((item) => {
      const tasks = creativeIntentWorkItems(item.unit, item.intent);
      const intent = item.intent;
      const mode = CREATIVE_INTENT_MODES[intent.mode]?.label || '选区记录';
      const status = item.state === 'needs_attention' ? '待核对' : isAnnotationIntentMode(intent.mode) ? '已标记' : '已记录';
      const selections = [intent.sourceText, ...array(intent.relatedSelections).map(anchor => anchor.sourceText)].filter(Boolean);
      const attachments = array(intent.attachments).map(attachment => {
        const type = intentAttachmentType(attachment);
        const file = firstText(attachment.path, attachment.absolutePath);
        const name = firstText(attachment.name, basename(attachment.relativePath), basename(file), '素材');
        const preview = file && type === 'image' ? `<img src="${escapeHtml(localFileUrl(file))}" alt="">`
          : file && type === 'video' ? `<video src="${escapeHtml(localFileUrl(file))}" controls preload="metadata"></video>` : '';
        return `<div class="intent-hover-attachment">${preview}<strong>${escapeHtml(name)}</strong>${attachment.purpose ? `<p>${escapeHtml(attachment.purpose)}</p>` : ''}</div>`;
      }).join('');
      return `<div class="intent-hover-task"><div class="intent-hover-actions"><button type="button" data-edit-preview-intent="${escapeHtml(item.intentId)}" data-unit-id="${escapeHtml(item.unit.id)}">重新编辑</button><button type="button" data-delete-preview-intent="${escapeHtml(item.intentId)}" data-unit-id="${escapeHtml(item.unit.id)}">删除</button></div><strong>${escapeHtml(mode)}</strong><span>${escapeHtml(status)}</span>
        ${selections.map(text => `<div class="intent-hover-field"><b>选中文字</b><p>${escapeHtml(text)}</p></div>`).join('')}
        ${intent.instruction ? `<div class="intent-hover-field"><b>想法与说明</b><p>${escapeHtml(intent.instruction)}</p></div>` : ''}
        ${attachments ? `<div class="intent-hover-field"><b>保存的素材</b>${attachments}</div>` : ''}
        ${tasks.map(task => `<div class="intent-hover-field"><b>${escapeHtml(firstText(task.title, '任务'))}</b><span>${escapeHtml(workTaskStatus(task).label)}</span></div>`).join('')}
      </div>`;
    });
    ui.intentResultPreview.innerHTML = `<header class="intent-result-preview__head"><strong>这段文字关联 ${rows.length} 条记录</strong></header>${rows.join('')}`;
  }
  ui.intentResultPreview.hidden = false;
  state.intentPreviewId = key;
  const width = Math.min(360, window.innerWidth - 24, Math.max(120, viewport.width - 24));
  const center = Math.max(viewport.left + width / 2 + 12, Math.min(viewport.right - width / 2 - 12, (anchor.left + anchor.right) / 2));
  const above = anchor.top >= window.innerHeight - anchor.bottom;
  const room = above ? anchor.top - 22 : window.innerHeight - anchor.bottom - 22;
  ui.intentResultPreview.style.width = `${width}px`;
  ui.intentResultPreview.style.maxHeight = `${Math.max(48, Math.min(420, room))}px`;
  ui.intentResultPreview.dataset.placement = above ? 'above' : 'below';
  ui.intentResultPreview.style.setProperty('--intent-preview-left', `${center}px`);
  ui.intentResultPreview.style.setProperty('--intent-preview-top', `${above ? anchor.top : anchor.bottom}px`);
}

function selectedTextPreview(value) {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  return normalized.length > 58 ? `${normalized.slice(0, 58)}…` : normalized;
}

function attachmentPreviewUrl(attachment) {
  if (attachment.previewUrl) return attachment.previewUrl;
  if (attachment.file) {
    const url = URL.createObjectURL(attachment.file);
    state.selectionIntentObjectUrls.add(url);
    attachment.previewUrl = url;
    return url;
  }
  return localFileUrl(firstText(attachment.path, attachment.absolutePath));
}

function renderSelectionIntentAttachments() {
  const draft = state.selectionIntentDraft;
  if (!draft || !ui.selectionIntentAttachmentList) return;
  ui.selectionIntentAttachmentList.innerHTML = draft.attachments.map((attachment, index) => {
    if (!acceptsIntentAttachment(draft.mode, attachment)) return '';
    const type = intentAttachmentType(attachment);
    const imageReference = draft.selectionTab === 'image_generation' && type === 'image';
    const previewUrl = ['image', 'video'].includes(type) ? attachmentPreviewUrl(attachment) : '';
    const preview = type === 'image'
      ? `<img src="${escapeHtml(previewUrl)}" alt="">`
      : type === 'video'
        ? `<video src="${escapeHtml(previewUrl)}" muted preload="metadata"></video>`
        : `<span>${type === 'markdown' ? 'MD' : 'TXT'}</span>`;
    const confirmed = attachment.purposeConfirmed === true;
    const editing = attachment.editingPurpose === true || (imageReference && !confirmed);
    return `<article class="selection-intent-attachment ${editing ? 'is-editing' : ''} ${confirmed ? 'is-confirmed' : ''}" data-intent-attachment-index="${index}">
      <div class="selection-intent-attachment__preview">${preview}</div>
      <div class="selection-intent-attachment__body">
        <strong class="selection-intent-attachment__name" title="${escapeHtml(firstText(attachment.name, attachment.file?.name))}">${escapeHtml(firstText(attachment.name, attachment.file?.name, '未命名素材'))}${attachment.isShared ? '<span class="selection-intent-attachment__shared-tag">通用</span>' : ''}</strong>
        <span class="selection-intent-attachment__meta">${type === 'image' ? '图片' : type === 'video' ? '视频' : type === 'markdown' ? 'Markdown' : '文本资料'}${Number(attachment.size || attachment.file?.size) ? ` · ${Math.max(1, Math.round(Number(attachment.size || attachment.file?.size) / 1024))} KB` : ''}${attachment.isShared ? ' · 引用项目通用素材' : ''}</span>
        <span class="selection-intent-attachment__usage-state">${confirmed ? imageReference ? '参考内容已说明' : '用途已记录' : imageReference ? '请说明要参考图片的哪里' : '还可以说明它用来做什么'}</span>
      </div>
      <div class="selection-intent-attachment__actions">
        <button type="button" data-intent-edit-purpose="${index}" aria-label="${confirmed ? '修改用途' : '填写用途'}" title="${confirmed ? '修改用途' : '填写用途'}">✎</button>
        <button type="button" data-intent-remove-attachment="${index}" aria-label="移除素材" title="移除素材">×</button>
      </div>
      <div class="selection-intent-attachment__usage-editor">
        <textarea data-intent-purpose-input="${index}" aria-label="${imageReference ? '说明要参考图片的哪里' : '这个素材的用途'}" placeholder="${imageReference ? '例如：参考人物姿势和光线，不参考背景与文字。' : '例如：作为手机屏幕里显示的消息；或直接替换这段画面。'}">${escapeHtml(attachment.purpose || '')}</textarea>
        <div><button type="button" data-intent-cancel-purpose="${index}">取消</button><button type="button" data-intent-confirm-purpose="${index}">${imageReference ? '确认说明' : '确认用途'}</button></div>
      </div>
    </article>`;
  }).join('');
  for (const input of ui.selectionIntentAttachmentList.querySelectorAll('[data-intent-purpose-input]')) {
    input.addEventListener('input', () => {
      const attachment = state.selectionIntentDraft?.attachments?.[Number(input.dataset.intentPurposeInput)];
      if (attachment) attachment.purpose = input.value;
    });
  }
  for (const button of ui.selectionIntentAttachmentList.querySelectorAll('[data-intent-confirm-purpose]')) {
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      const index = Number(button.dataset.intentConfirmPurpose);
      const attachment = state.selectionIntentDraft?.attachments?.[index];
      if (!attachment) return;
      const input = ui.selectionIntentAttachmentList.querySelector(`[data-intent-purpose-input="${index}"]`);
      attachment.purpose = input?.value.trim() || '';
      attachment.purposeConfirmed = Boolean(attachment.purpose);
      attachment.editingPurpose = false;
      renderSelectionIntentAttachments();
    });
  }
  scheduleSelectionIntentPosition();
}

function atomicSkillTopCategory(skill = {}) {
  return firstText(array(skill.breadcrumbs)[0], firstText(skill.category).split(/\s*\/\s*/)[0], '未分类');
}

function renderSelectionIntentSkillSummary() {
  if (!ui.selectionIntentSkillSummary) return;
  const selected = state.selectionIntentDraft?.atomicSkill;
  if (!selected) {
    ui.selectionIntentSkillSummary.hidden = true;
    ui.selectionIntentSkillSummary.innerHTML = '';
    return;
  }
  ui.selectionIntentSkillSummary.hidden = false;
  ui.selectionIntentSkillSummary.innerHTML = `<div><span>${escapeHtml(firstText(selected.category, '原子化技能'))}</span><strong>${escapeHtml(firstText(selected.title, '已选择原子化技能'))}</strong><small>${escapeHtml(firstText(selected.selectedReferenceName, '未指定参考视频'))}</small></div><button type="button" data-clear-intent-skill aria-label="取消选择原子化技能">×</button>`;
}

function closeSelectionIntentSkillPicker() {
  if (ui.selectionIntentSkillModal) ui.selectionIntentSkillModal.hidden = true;
  scheduleSelectionIntentPosition();
}

function renderSelectionIntentSkillPicker() {
  if (!ui.selectionIntentSkillModal || ui.selectionIntentSkillModal.hidden) return;
  const skills = array(state.unitCanvas.atomicSkills);
  if (state.unitCanvas.atomicSkillsLoading) {
    ui.selectionIntentSkillCatalogSummary.textContent = '正在读取原子化技能文件夹…';
    ui.selectionIntentSkillCategories.innerHTML = '';
    ui.selectionIntentSkillGrid.innerHTML = '<div class="selection-skill-empty">正在建立技能与参考视频索引…</div>';
    return;
  }
  if (state.unitCanvas.atomicSkillError) {
    ui.selectionIntentSkillCatalogSummary.textContent = '技能目录读取失败';
    ui.selectionIntentSkillGrid.innerHTML = `<div class="selection-skill-empty">${escapeHtml(state.unitCanvas.atomicSkillError)}</div>`;
    return;
  }
  const categoryCounts = new Map();
  for (const skill of skills) categoryCounts.set(atomicSkillTopCategory(skill), (categoryCounts.get(atomicSkillTopCategory(skill)) || 0) + 1);
  const categories = [...categoryCounts.keys()].sort((left, right) => left.localeCompare(right, 'zh-CN'));
  if (state.selectionIntentSkillCategory !== '全部' && !categoryCounts.has(state.selectionIntentSkillCategory)) state.selectionIntentSkillCategory = '全部';
  ui.selectionIntentSkillCategories.innerHTML = [
    `<button type="button" class="${state.selectionIntentSkillCategory === '全部' ? 'is-active' : ''}" data-intent-skill-category="全部"><span>全部技能</span><i>${skills.length}</i></button>`,
    ...categories.map((category) => `<button type="button" class="${state.selectionIntentSkillCategory === category ? 'is-active' : ''}" data-intent-skill-category="${escapeHtml(category)}"><span>${escapeHtml(category)}</span><i>${categoryCounts.get(category)}</i></button>`),
  ].join('');
  const query = normalizeText(state.selectionIntentSkillSearch).trim().toLocaleLowerCase('zh-CN');
  const visible = skills.filter((skill) => {
    if (state.selectionIntentSkillCategory !== '全部' && atomicSkillTopCategory(skill) !== state.selectionIntentSkillCategory) return false;
    return !query || `${skill.title}\n${skill.category}\n${skill.description}\n${skill.relativePath}`.toLocaleLowerCase('zh-CN').includes(query);
  });
  const readyCount = visible.filter((skill) => array(skill.references).length).length;
  ui.selectionIntentSkillCatalogSummary.textContent = `${visible.length} 个技能 · ${readyCount} 个有可播放参考`;
  ui.selectionIntentSkillGrid.innerHTML = visible.length ? visible.map((skill) => {
    const references = array(skill.references);
    const storedPreviewId = state.selectionIntentSkillPreviews.get(skill.id);
    const selectedIntentReference = state.selectionIntentDraft?.atomicSkill?.skillId === skill.id
      ? state.selectionIntentDraft.atomicSkill.selectedReferenceId : '';
    const activeReference = references.find((reference) => reference.id === storedPreviewId)
      || references.find((reference) => reference.id === selectedIntentReference)
      || references[0] || null;
    if (activeReference) state.selectionIntentSkillPreviews.set(skill.id, activeReference.id);
    const chosen = state.selectionIntentDraft?.atomicSkill?.skillId === skill.id;
    return `<article class="selection-skill-card ${chosen ? 'is-selected' : ''}" data-intent-skill-id="${escapeHtml(skill.id)}">
      <div class="selection-skill-card__video">${activeReference?.url
        ? `<video controls muted playsinline preload="metadata" src="${escapeHtml(activeReference.url)}" aria-label="${escapeHtml(activeReference.name)}"></video>`
        : '<span>这个技能的参考视频文件夹暂时没有可播放视频</span>'}</div>
      <div class="selection-skill-card__content">
        <span>${escapeHtml(firstText(skill.category, '未分类'))}</span>
        <strong>${escapeHtml(skill.title)}</strong>
        <p>${escapeHtml(firstText(skill.description, '按技能目录内的正式规则与参考效果制作。'))}</p>
        <div class="selection-skill-card__references">${references.length
          ? references.map((reference, index) => `<button type="button" class="${reference.id === activeReference?.id ? 'is-active' : ''}" data-intent-skill-reference="${escapeHtml(reference.id)}" data-skill-id="${escapeHtml(skill.id)}" title="${escapeHtml(reference.name)}">${index + 1}. ${escapeHtml(reference.name)}</button>`).join('')
          : '<small>暂无参考视频</small>'}</div>
      </div>
      <footer><small>${references.length} 个参考视频</small><button class="button button--primary" type="button" data-select-intent-skill="${escapeHtml(skill.id)}">${chosen ? '更新所选参考' : '选择这个技能'}</button></footer>
    </article>`;
  }).join('') : '<div class="selection-skill-empty">这个分类中没有匹配的原子化技能。</div>';
}

async function openSelectionIntentSkillPicker() {
  if (!state.selectionIntentDraft || state.selectionIntentDraft.mode !== 'visual_idea'
    || (state.selectionIntentDraft.view !== 'execution' && state.selectionIntentDraft.selectionTab !== 'image_generation')) return;
  ui.selectionIntentSkillModal.hidden = false;
  ui.selectionIntentSkillSearchInput.value = state.selectionIntentSkillSearch;
  renderSelectionIntentSkillPicker();
  await loadCanvasAtomicSkills();
  renderSelectionIntentSkillPicker();
  window.setTimeout(() => ui.selectionIntentSkillSearchInput.focus(), 0);
}

function setSelectionIntentMode(mode) {
  const draft = state.selectionIntentDraft;
  if (!draft || !CREATIVE_INTENT_MODES[mode]) return;
  if (draft.selectionTab) draft.instructionsByTab[draft.selectionTab] = ui.selectionIntentInstruction.value;
  draft.selectionTab = mode === 'store_material' ? 'visual_idea' : mode;
  draft.mode = draft.selectionTab === 'image_generation' ? 'visual_idea' : draft.selectionTab;
  draft.view = 'record';
  ui.selectionIntentInstruction.value = draft.instructionsByTab[draft.selectionTab] || '';
  for (const button of ui.selectionIntentModeGroup.querySelectorAll('[data-intent-type]')) {
    const active = button.dataset.intentType === draft.selectionTab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', String(active));
  }
  renderSelectionIntentView();
  renderSelectionIntentAttachments();
}

function renderSelectionIntentView() {
  const draft = state.selectionIntentDraft;
  if (!draft) return;
  const mode = draft.mode;
  const annotationOnly = isAnnotationIntentMode(mode);
  const providedVideo = mode === 'provided_video';
  const executionView = mode === 'visual_idea' && ['execution', 'image_generation'].includes(draft.view);
  const imageView = mode === 'visual_idea' && (draft.selectionTab === 'image_generation' || draft.view === 'image_generation');
  ui.selectionIntentPopover.dataset.view = executionView ? 'execution' : 'record';
  ui.selectionIntentEyebrow.textContent = executionView ? 'CODEX APP SERVER' : '选区记录';
  ui.selectionIntentModeGroup.hidden = executionView;
  ui.selectionIntentStorageHint.hidden = annotationOnly || executionView || imageView;
  ui.selectionIntentExecutionHint.hidden = !executionView || imageView;
  if (executionView && !imageView) {
    ui.selectionIntentExecutionHint.querySelector('strong').textContent = '执行窗口';
    ui.selectionIntentExecutionHint.querySelector('span').textContent = '写明需要查找的问题和方向。联网查资料会整理知识导图、逐条来源解释和逐句带依据的回答。';
  }
  ui.selectionIntentInstruction.placeholder = executionView || imageView
    ? imageView
      ? '例如：根据选中原文生成一张横版写实插画，主体在画面右侧，左侧留出字幕空间。'
      : '例如：这句话是否准确？分别查找定义、最新数据、不同观点和权威解释，并回答哪些内容适合写入口播。'
    : mode === 'provided_video'
      ? '可选：例如“后期使用我提供的真人出镜或实拍视频覆盖这段”。'
      : '记录这段未来想怎么做，例如：用表格展示实时数据，图片只参考构图。';
  ui.selectionIntentInstructionLabel.textContent = imageView ? '你的生图需求' : executionView ? '需要查找的问题与方向' : annotationOnly ? '标记说明（可选）' : '你的想法或需要查找的方向';
  const dropLabel = providedVideo ? '拖入视频或点击选择' : imageView ? '拖入参考图片' : '拖入图片、视频或文字资料';
  ui.selectionIntentDropZone.hidden = annotationOnly && !providedVideo;
  if (ui.selectionIntentMediaRow) ui.selectionIntentMediaRow.hidden = ui.selectionIntentDropZone.hidden;
  if (ui.selectionIntentSharedAssetsButton) ui.selectionIntentSharedAssetsButton.hidden = ui.selectionIntentDropZone.hidden;
  renderSharedAssetsIndicators();
  ui.selectionIntentDropZone.setAttribute('aria-label', dropLabel);
  ui.selectionIntentDropZone.querySelector('strong').textContent = dropLabel;
  ui.selectionIntentDropZone.querySelector('p').textContent = providedVideo ? 'MP4、MOV、WEBM、MKV · 确认后随选区保存'
    : imageView ? '可拖入参考图，或在上方按 Ctrl+V 粘贴' : '可拖入或点击选择，也可在上方按 Ctrl+V 粘贴图片';
  ui.selectionIntentFileInput.accept = providedVideo ? PROVIDED_VIDEO_EXTENSIONS.join(',')
    : imageView ? 'image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif' : 'image/*,video/*,.md,.txt,text/markdown,text/plain';
  ui.selectionIntentAttachmentList.hidden = ui.selectionIntentDropZone.hidden;
  ui.selectionIntentSkillChoice.hidden = !executionView || imageView;
  ui.selectionIntentSaveButton.hidden = annotationOnly || executionView || imageView;
  ui.selectionIntentWebSearchButton.hidden = annotationOnly || imageView;
  ui.selectionIntentCancelButton.textContent = executionView ? '返回记录' : '取消';
  ui.selectionIntentSaveButton.textContent = '保存记录';
  ui.selectionIntentConfirmButton.textContent = mode === 'on_camera' ? '确认真人出镜' : annotationOnly ? '确认使用我的视频' : imageView ? '生图' : executionView ? '图片生成' : '打开执行窗口';
  ui.selectionIntentTitle.textContent = imageView ? '生图' : executionView ? '执行窗口' : CREATIVE_INTENT_MODES[mode].label;
  ui.selectionIntentTitle.title = CREATIVE_INTENT_MODES[imageView ? 'image_generation' : mode].hint;
  renderSelectionIntentSkillSummary();
  scheduleSelectionIntentPosition();
}

function openSelectionExecutionWindow() {
  const draft = state.selectionIntentDraft;
  if (!draft || draft.mode !== 'visual_idea') return;
  draft.instruction = ui.selectionIntentInstruction.value.trim();
  draft.view = 'execution';
  renderSelectionIntentView();
  window.setTimeout(() => ui.selectionIntentInstruction.focus(), 0);
}

function returnToSelectionRecord() {
  const draft = state.selectionIntentDraft;
  if (!draft) return;
  draft.instruction = ui.selectionIntentInstruction.value.trim();
  draft.view = 'record';
  renderSelectionIntentView();
}

function mirrorSelectionRect(start, end) {
  const editor = ui.editor;
  const editorRect = editor.getBoundingClientRect();
  const style = window.getComputedStyle(editor);
  const mirror = document.createElement('div');
  const properties = [
    'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'lineHeight', 'letterSpacing',
    'textTransform', 'textAlign', 'textIndent', 'tabSize', 'wordSpacing', 'direction',
  ];
  mirror.style.position = 'fixed';
  mirror.style.visibility = 'hidden';
  mirror.style.pointerEvents = 'none';
  mirror.style.zIndex = '-1000';
  mirror.style.top = `${editorRect.top - editor.scrollTop}px`;
  mirror.style.left = `${editorRect.left - editor.scrollLeft}px`;
  mirror.style.width = `${editorRect.width}px`;
  mirror.style.minHeight = `${editor.scrollHeight}px`;
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.overflowWrap = 'break-word';
  mirror.style.wordBreak = style.wordBreak || 'normal';
  for (const property of properties) mirror.style[property] = style[property];
  mirror.append(document.createTextNode(editor.value.slice(0, start)));
  const marker = document.createElement('span');
  marker.textContent = editor.value.slice(start, end) || '\u200b';
  mirror.append(marker, document.createTextNode(editor.value.slice(end) || '\u200b'));
  document.body.append(mirror);
  const result = marker.getBoundingClientRect();
  mirror.remove();
  return result;
}

function positionSelectionIntentPopover() {
  const draft = state.selectionIntentDraft;
  const popover = ui.selectionIntentPopover;
  if (!draft || !popover || popover.hidden) return;
  if (ui.editor.value.slice(draft.start, draft.end) !== draft.selectedText) return closeSelectionIntentPopover();
  const selectionRect = mirrorSelectionRect(draft.anchorStart ?? draft.start, draft.anchorEnd ?? draft.end);
  const layout = window.selectionPopoverLayout.calculate({
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    selectionRect,
    contentHeight: popover.scrollHeight || 360,
  });
  popover.dataset.placement = layout.placement;
  popover.dataset.clamped = String(layout.clamped);
  popover.style.setProperty('--selection-intent-left', `${layout.center}px`);
  popover.style.setProperty('--selection-intent-top', `${layout.top}px`);
  popover.style.setProperty('--selection-intent-max-height', `${layout.maxHeight}px`);
}

function scheduleSelectionIntentPosition() {
  if (state.selectionIntentPositionFrame) window.cancelAnimationFrame(state.selectionIntentPositionFrame);
  state.selectionIntentPositionFrame = window.requestAnimationFrame(() => {
    state.selectionIntentPositionFrame = 0;
    positionSelectionIntentPopover();
  });
}

async function openSelectionIntentPopover(editIntentId = '') {
  if (!state.currentProject || state.foregroundBusy) return;
  const projectId = state.currentProject.id;
  const selectedStart = Number(ui.editor.selectionStart);
  const selectedEnd = Number(ui.editor.selectionEnd);
  const selectedValue = ui.editor.value.slice(selectedStart, selectedEnd);
  const trimmed = trimSelectionBounds(ui.editor.value, selectedStart, selectedEnd);
  if (trimmed.end <= trimmed.start) return closeSelectionIntentPopover();
  if (state.dirty || state.saving) {
    if (!(await persistDocument())) return;
    if (state.currentProject?.id !== projectId || ui.editor.selectionStart !== selectedStart
      || ui.editor.selectionEnd !== selectedEnd || ui.editor.value.slice(selectedStart, selectedEnd) !== selectedValue) return;
  }
  if (state.selectionTaskBasket && state.selectionTaskBasket.projectId !== state.currentProject.id) return toast('另一个文稿中还有未完成的组合，请先完成或取消该组合。', 'warning');
  hideIntentResultPreview();
  const normalized = trimSelectionBounds(ui.editor.value, selectedStart, selectedEnd);
  const start = normalized.start;
  const end = normalized.end;
  const selectedText = normalized.text;
  if (end <= start || !selectedText.trim()) return closeSelectionIntentPopover();
  let unit = unitForSelection(start, end);
  if (!unit && state.currentProject?.id === projectId) {
    // A boundary can move while a paragraph is being split or joined. Refresh the
    // authoritative spans before deciding that the user's selection crosses Units.
    try {
      const refreshed = await callApi('saveDocument', { projectId, text: ui.editor.value, baseText: state.lastSavedText });
      if (state.currentProject?.id !== projectId || ui.editor.selectionStart !== selectedStart
        || ui.editor.selectionEnd !== selectedEnd || ui.editor.value.slice(selectedStart, selectedEnd) !== selectedValue) return;
      if (refreshed.workbenchProject) state.workbenchProject = normalizeWorkbenchProject(refreshed.workbenchProject);
      unit = unitForSelection(start, end);
    } catch (error) {
      return toast(`单元边界尚未同步：${safeMessage(error)}`, 'warning');
    }
  }
  if (!unit) {
    closeSelectionIntentPopover();
    return toast('一次只能给同一个 Unit 内的连续文字添加想法，请把选区缩小一点。', 'warning');
  }
  syncEditorHighlightsScroll();
  if (state.selectionIntentDraft && !ui.selectionIntentPopover.hidden) closeSelectionIntentPopover();
  const localStart = start - Number(unit.sourceSpan.start);
  const localEnd = end - Number(unit.sourceSpan.start);
  const existing = typeof editIntentId === 'string' && editIntentId ? array(unit.creativeIntents).find((intent) => intent.intentId === editIntentId) : null;
  const existingInstruction = firstText(existing?.instruction, existing?.idea);
  const existingMode = isAnnotationIntentMode(existing?.mode) ? existing.mode : 'visual_idea';
  const remembered = !state.selectionTaskBasket && !existing ? restoreSelectionIntentDraft(projectId, start, end, ui.editor.value) : null;
  const previousTab = remembered?.selectionTab;
  const previousView = remembered?.view;
  state.selectionIntentDraft = remembered || {
    projectId: state.currentProject.id,
    unitId: unit.id,
    unitRevision: unit.revision,
    intentId: firstText(existing?.intentId, existing?.id),
    start,
    end,
    localStart,
    localEnd,
    selectedText,
    mode: existingMode,
    selectionTab: '',
    view: 'record',
    instruction: existingInstruction,
    instructionsByTab: {
      visual_idea: existingMode === 'visual_idea' ? existingInstruction : '',
      image_generation: existingMode === 'visual_idea' ? existingInstruction : '',
      provided_video: existingMode === 'provided_video' ? existingInstruction : '',
      on_camera: existingMode === 'on_camera' ? existingInstruction : '',
    },
    atomicSkill: existing?.atomicSkill ? { ...existing.atomicSkill } : null,
    originalAttachmentIds: array(existing?.attachments).map((attachment) => firstText(attachment.attachmentId, attachment.assetId, attachment.id)).filter(Boolean),
    attachments: array(existing?.attachments).map((attachment) => ({
      ...attachment,
      name: firstText(attachment.name, basename(attachment.path), basename(attachment.relativePath)),
      purpose: firstText(attachment.purpose, attachment.usage),
      purposeConfirmed: attachment.purposeConfirmed === true,
      existing: true,
      editingPurpose: false,
    })),
  };
  const newRange = window.selectionAnchors.capture(ui.editor.value, start, end);
  if (state.selectionTaskBasket?.projectId === state.currentProject.id) {
    state.selectionIntentDraft = state.selectionTaskBasket;
    const ranges = state.selectionIntentDraft.taskRanges;
    if (!ranges.some((range) => range.start === start && range.end === end) && ranges.length < 20) ranges.push(newRange);
  } else {
    state.selectionTaskBasket = null;
    state.selectionIntentDraft.taskRanges = [newRange, ...array(existing?.relatedSelections)];
  }
  Object.assign(state.selectionIntentDraft, { unitId: unit.id, unitRevision: unit.revision,
    start, end, localStart, localEnd, selectedText });
  state.selectionIntentDraft.anchorStart = start;
  state.selectionIntentDraft.anchorEnd = end;
  ui.selectionIntentQuote.textContent = `“${selectedTextPreview(selectedText)}”`;
  if (remembered) state.selectionIntentDraft.selectionTab = '';
  ui.selectionIntentInstruction.value = remembered ? '' : state.selectionIntentDraft.instruction;
  ui.selectionIntentPopover.hidden = false;
  setSelectionIntentMode(previousTab || state.selectionIntentDraft.mode);
  if (remembered && previousView !== 'record') {
    state.selectionIntentDraft.view = previousView;
    renderSelectionIntentView();
  }
  renderSelectionIntentAttachments();
  renderSelectionIntentSkillSummary();
  renderSelectionTaskRanges();
  scheduleSelectionIntentPosition();
}

function renderSelectionTaskRanges() {
  const draft = state.selectionIntentDraft || state.selectionTaskBasket;
  const ranges = array(draft?.taskRanges);
  ui.selectionTaskRanges.innerHTML = ranges.map((range, index) => `<div><span>${index + 1}. ${escapeHtml(selectedTextPreview(range.sourceText))}</span>${ranges.length > 1 ? `<button type="button" data-remove-task-range="${index}" aria-label="移除第 ${index + 1} 段">×</button>` : ''}</div>`).join('');
  ui.selectionTaskDock.hidden = !state.selectionTaskBasket;
  ui.resumeSelectionTaskButton.textContent = `本次任务已选 ${ranges.length} 段文字 · 填写要求并执行`;
  const related = draft ? [...new Map(collectCreativeIntentHighlights().filter((entry) => entry.start < (draft.anchorEnd ?? draft.end) && entry.end > (draft.anchorStart ?? draft.start)).map((entry) => [entry.intentId, entry])).values()] : [];
  ui.viewSelectionTasksButton.hidden = !related.length;
  ui.viewSelectionTasksButton.textContent = `查看已有任务（${related.length}）`;
  ui.selectionExistingTasks.hidden = true;
  ui.selectionExistingTasks.innerHTML = related.map((entry) => `<div><span>${escapeHtml(firstText(entry.intent.instruction, '选区记录'))}</span><button type="button" data-view-intent="${escapeHtml(entry.intentId)}" data-owner-unit="${entry.unit.id}">查看</button><button type="button" data-edit-intent="${escapeHtml(entry.intentId)}" data-owner-unit="${entry.unit.id}">编辑旧任务</button></div>`).join('');
}

function focusCreativeIntent(intentId, unitId, view = 'tasks') {
  state.focusedIntentId = intentId;
  const owner = state.workbenchProject.units.find((unit) => unit.id === unitId);
  if (!owner) return;
  const workspace = skillWorkspacesForUnit(owner).find((entry) => array(entry.creativeIntentIds).includes(intentId));
  if (workspace) state.activeSkillByUnit.set(unitId, workspace.skillId);
  ui.editor.setSelectionRange(Number(owner.sourceSpan.start), Number(owner.sourceSpan.start));
  state.sidebarView = view;
  renderAll();
}

function clearCreativeIntentFocus() {
  if (!state.focusedIntentId) return;
  state.focusedIntentId = '';
  hideIntentResultPreview();
  for (const span of ui.editorHighlights.querySelectorAll('.editor-highlight')) {
    span.classList.remove('is-task-focused', 'is-task-muted');
  }
  renderSidebar();
}

function acceptedIntentFile(file) {
  return /\.(png|jpe?g|webp|gif|bmp|avif|mp4|mov|webm|mkv|md|txt)$/i.test(String(file?.name || ''));
}

const CLIPBOARD_IMAGE_EXTENSIONS = new Map(Object.entries({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
}));

function pasteSelectionIntentImages(event) {
  if (state.selectionIntentDraft?.mode !== 'visual_idea' || state.selectionIntentSaving || !event.clipboardData) return;
  const clipboard = event.clipboardData;
  let images = [...clipboard.files].filter(file => intentAttachmentType(file) === 'image');
  if (!images.length) {
    images = [...clipboard.items].filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile()).filter(Boolean);
  }
  const attachments = images.flatMap(file => {
    const extension = CLIPBOARD_IMAGE_EXTENSIONS.get(file.type);
    if (extension) return [new File([file], `剪贴板图片-${crypto.randomUUID()}.${extension}`, { type: file.type })];
    return !file.type && acceptedIntentFile(file) ? [file] : [];
  });
  if (!attachments.length) return;
  event.preventDefault();
  addSelectionIntentFiles(attachments);
}

function addSelectionIntentFiles(fileList) {
  const draft = state.selectionIntentDraft;
  if (!draft) return;
  const files = [...(fileList || [])].filter(Boolean);
  const imageView = draft.selectionTab === 'image_generation';
  const accepted = (file) => acceptsIntentAttachment(draft.mode, file)
    && acceptedIntentFile(file) && (!imageView || intentAttachmentType(file) === 'image');
  const rejected = files.filter((file) => !accepted(file) || Number(file.size) <= 0);
  if (rejected.length) toast(`已跳过 ${rejected.length} 个不支持或为空的文件。`, 'warning');
  let firstAddedIndex = -1;
  for (const file of files.filter((candidate) => accepted(candidate) && Number(candidate.size) > 0).slice(0, Math.max(0, 20 - draft.attachments.length))) {
    const duplicate = draft.attachments.some((entry) => entry.file === file || (entry.name === file.name && Number(entry.size) === Number(file.size)));
    if (!duplicate) {
      if (firstAddedIndex < 0) firstAddedIndex = draft.attachments.length;
      draft.attachments.push({
      clientId: window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`,
      file,
      name: file.name,
      size: file.size,
      mediaType: file.type || '',
      purpose: '',
      purposeConfirmed: false,
      editingPurpose: imageView,
      existing: false,
      });
    }
  }
  renderSelectionIntentAttachments();
  if (imageView && firstAddedIndex >= 0) {
    window.setTimeout(() => ui.selectionIntentAttachmentList.querySelector(`[data-intent-purpose-input="${firstAddedIndex}"]`)?.focus(), 0);
  }
}

async function selectionIntentPayloadFiles(attachments) {
  const inlineFileLimit = 32 * 1024 * 1024;
  const files = [];
  for (const attachment of attachments) {
    if (attachment.existing || !attachment.file) continue;
    let filePath = '';
    try {
      filePath = typeof api?.pathForDroppedFile === 'function' ? api.pathForDroppedFile(attachment.file) : '';
    } catch {}
    const shared = {
      clientId: attachment.clientId || '',
      purpose: attachment.purpose || '',
      purposeConfirmed: attachment.purposeConfirmed === true,
    };
    if (filePath) {
      files.push({ ...shared, filePath });
      continue;
    }
    if (Number(attachment.file.size) > inlineFileLimit) {
      throw new Error(`网页拖入的“${attachment.name || '附件'}”超过 32MB，请先下载后从资源管理器导入。`);
    }
    const bytes = await attachment.file.arrayBuffer();
    if (!bytes.byteLength) throw new Error(`没有读取到“${attachment.name || '附件'}”的内容。`);
    files.push({
      ...shared,
      fileName: attachment.name || attachment.file.name || '网页附件',
      mediaType: attachment.mediaType || attachment.file.type || '',
      bytes,
    });
  }
  return files;
}

async function confirmSelectionIntent(options = {}) {
  const draft = state.selectionIntentDraft;
  if (!draft || state.selectionIntentSaving) return;
  const execute = options.execute !== false;
  const executionType = execute ? firstText(options.executionType) : '';
  draft.instruction = ui.selectionIntentInstruction.value.trim();
  const ranges = array(draft.taskRanges);
  if (ranges.some((range) => ui.editor.value.slice(range.start, range.end) !== range.sourceText)) return toast('组合中的原文已变化，请取消组合后重新划选。', 'warning');
  if (ranges.length) {
    const primary = ranges[0];
    const owner = unitForSelection(primary.start, primary.end);
    if (!owner) return toast('第一段文字所属单元已变化，请重新划选。', 'warning');
    draft.start = primary.start; draft.end = primary.end; draft.selectedText = primary.sourceText;
    draft.unitId = owner.id; draft.unitRevision = owner.revision;
  }
  if (ranges.length > 1 && isAnnotationIntentMode(draft.mode)) return toast('多段组合用于记录、搜索和生图；视频标记请分别划选保存。', 'warning');
  if (ui.editor.value.slice(draft.start, draft.end) !== draft.selectedText) {
    closeSelectionIntentPopover();
    return toast('这段文字刚刚发生了变化，请重新选中后再确认。', 'warning');
  }
  if (!execute && draft.mode === 'visual_idea' && !draft.instruction && !draft.attachments.length) {
    ui.selectionIntentInstruction.focus();
    return toast('先写一句想法，或者拖入一份素材。', 'warning');
  }
  if (execute && !['web_search', 'image_generation'].includes(executionType)) return toast('请明确选择“网页搜索”或“图片生成”。', 'warning');
  if (execute && executionType === 'web_search' && !draft.instruction) {
    ui.selectionIntentInstruction.focus();
    return toast('请先写明要查找的问题或方向。', 'warning');
  }
  if (execute && executionType === 'image_generation' && !draft.instruction) {
    ui.selectionIntentInstruction.focus();
    return toast('请先输入生图需求。', 'warning');
  }
  if (execute && executionType === 'image_generation') {
    const unexplainedImageIndex = draft.attachments.findIndex((attachment) => (
      intentAttachmentType(attachment) === 'image' && !String(attachment.purpose || '').trim()
    ));
    if (unexplainedImageIndex >= 0) {
      draft.attachments[unexplainedImageIndex].editingPurpose = true;
      renderSelectionIntentAttachments();
      ui.selectionIntentAttachmentList.querySelector(`[data-intent-purpose-input="${unexplainedImageIndex}"]`)?.focus();
      return toast('请先说明参考图片中需要参考的部分。', 'warning');
    }
    for (const attachment of draft.attachments) {
      if (intentAttachmentType(attachment) === 'image') {
        attachment.purpose = attachment.purpose.trim();
        attachment.purposeConfirmed = true;
      }
    }
  }
  const annotationOnly = isAnnotationIntentMode(draft.mode);
  const storageOnly = draft.mode === 'store_material';
  const attachments = draft.attachments.filter(entry => acceptsIntentAttachment(draft.mode, entry));
  let newFiles = [];
  try {
    newFiles = await selectionIntentPayloadFiles(attachments);
  } catch (error) {
    return toast(`附件没有读取成功：${safeMessage(error)}`, 'warning');
  }
  const payload = {
    projectId: draft.projectId,
    text: ui.editor.value,
    unitId: draft.unitId,
    unitRevision: draft.unitRevision,
    intentId: draft.intentId,
    start: draft.start,
    end: draft.end,
    selectedText: draft.selectedText,
    relatedSelections: array(draft.taskRanges).slice(1),
    mode: draft.mode,
    instruction: draft.instruction,
    atomicSkill: draft.mode === 'visual_idea' && draft.selectionTab !== 'image_generation' ? draft.atomicSkill : null,
    execute,
    executionType,
    files: newFiles,
    sharedAssetRefs: attachments
      .filter((entry) => !entry.existing && entry.isShared && entry.sharedRelativePath)
      .map((entry) => ({
        relativePath: entry.sharedRelativePath,
        purpose: entry.purpose || '',
        purposeConfirmed: entry.purposeConfirmed === true,
      })),
    assetUpdates: attachments.filter((entry) => entry.existing).map((entry) => ({
      assetId: firstText(entry.attachmentId, entry.assetId, entry.id),
      purpose: entry.purpose || '',
      purposeConfirmed: entry.purposeConfirmed === true,
    })),
    removedAttachmentIds: array(draft.originalAttachmentIds).filter((attachmentId) => !attachments.some((entry) => (
        firstText(entry.attachmentId, entry.assetId, entry.id) === attachmentId
      ))),
  };
  state.selectionIntentSaving = true;
  ui.selectionIntentConfirmButton.disabled = true;
  ui.selectionIntentSaveButton.disabled = true;
  ui.selectionIntentWebSearchButton.disabled = true;
  ui.selectionIntentConfirmButton.textContent = draft.mode === 'provided_video' && newFiles.length ? '正在保存视频…'
    : annotationOnly ? '正在保存标记…' : execute ? '正在创建任务…' : '正在保存…';
  let timeoutId;
  const request = callApi('confirmSelectionIntent', payload);
  const savePromise = draft.mode === 'provided_video' && newFiles.length ? request : Promise.race([
    request,
    new Promise((_, reject) => { timeoutId = window.setTimeout(() => reject(new Error('保存标记等待超时，请检查任务状态后重试。')), 20000); }),
  ]);
  state.selectionIntentSavePromise = savePromise;
  try {
    const result = await savePromise;
    if (result?.workbenchProject && result.projectId === state.currentProject?.id) {
      state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
    }
    if (execute && result?.executionTask?.workspaceId) {
      state.activeSkillByUnit.set(draft.unitId, result.executionTask.workspaceId);
      persistSkillSelections();
      state.sidebarView = 'tasks';
      localStorage.setItem('writer.sidebarView', 'tasks');
    }
    state.selectionTaskBasket = null;
    ui.selectionTaskDock.hidden = true;
    state.selectionIntentMemory = state.selectionIntentMemory.filter((entry) => (
      entry.draft.projectId !== draft.projectId
      || !window.selectionDraftMemory.overlaps(entry.draft.start, entry.draft.end, draft.start, draft.end)
    ));
    closeSelectionIntentPopover({ saved: true });
    ui.editor.setSelectionRange(draft.start, draft.start);
    renderAll();
    toast(draft.mode === 'on_camera' ? '已标注真人出镜；口播原稿已同步，念稿时这段显示为红字。' : draft.mode === 'provided_video'
      ? attachments.length ? '视频已随选区保存。' : '已标记为使用我的视频。'
        : execute
          ? `${executionType === 'web_search' ? '网页搜索' : '图片生成'}已加入右侧执行列表，Codex 将按选中原文、你的要求和附件用途执行。`
          : '想法、素材及其用途已保存到本 Unit 画布，未启动 Codex。', 'success');
  } catch (error) {
    toast(`创作想法没有保存：${safeMessage(error)}`, 'error');
  } finally {
    window.clearTimeout(timeoutId);
    if (state.selectionIntentSavePromise === savePromise) state.selectionIntentSavePromise = null;
    state.selectionIntentSaving = false;
    ui.selectionIntentConfirmButton.disabled = false;
    ui.selectionIntentSaveButton.disabled = false;
    ui.selectionIntentWebSearchButton.disabled = false;
    renderSelectionIntentView();
  }
}

function currentCaretUnit() {
  const units = state.workbenchProject?.units || [];
  if (!units.length) return null;
  const offset = Number(ui.editor.selectionStart) || 0;
  const exact = units
    .filter((unit) => offset >= Number(unit.sourceSpan?.start || 0) && offset <= Number(unit.sourceSpan?.end || 0))
    .sort((left, right) => Number(right.sourceSpan?.start || 0) - Number(left.sourceSpan?.start || 0))[0];
  if (exact) {
    state.lastCaretUnitId = exact.id;
    return exact;
  }
  const nearest = [...units].sort((left, right) => {
    const distance = (unit) => {
      const start = Number(unit.sourceSpan?.start || 0);
      const end = Number(unit.sourceSpan?.end || start);
      return offset < start ? start - offset : Math.max(0, offset - end);
    };
    return distance(left) - distance(right);
  })[0];
  const remembered = units.find((unit) => unit.id === state.lastCaretUnitId);
  const selected = remembered && Number(remembered.sourceSpan?.end || 0) === offset ? remembered : nearest;
  state.lastCaretUnitId = selected?.id || '';
  return selected || null;
}

function scheduleActiveDocumentPublish(delay = 0, persisted = !state.dirty && !state.saving) {
  if (!embeddedInWorkbench || typeof api?.publishActiveDocument !== 'function') return;
  if (state.activeDocumentPublishTimer) window.clearTimeout(state.activeDocumentPublishTimer);
  state.activeDocumentPublishTimer = window.setTimeout(() => {
    state.activeDocumentPublishTimer = null;
    const project = state.currentProject;
    const sourcePath = firstText(state.workbenchProject?.sourcePath, project?.sourceFile);
    if (!project?.id || !sourcePath) return;
    api.publishActiveDocument({
      projectId: project.id,
      name: project.name,
      sourcePath,
      text: ui.editor.value,
      persisted,
    });
  }, Math.max(0, Number(delay) || 0));
}

function applyPayload(payload = {}, options = {}) {
  const root = payload?.state && typeof payload.state === 'object' ? payload.state : payload;
  if (Array.isArray(root.projects)) state.projects = root.projects.map(normalizeProject);
  if (root.currentProject !== undefined) {
    const previousId = state.currentProject?.id;
    state.currentProject = normalizeProject(root.currentProject);
    if (state.currentProject && !state.projects.some(project => project.id === state.currentProject.id)) {
      state.projects.push(state.currentProject);
    }
    if (state.currentProject) state.selectedProjectId = state.currentProject.id;
    else if (!state.projects.some((project) => project.id === state.selectedProjectId)) state.selectedProjectId = state.projects[0]?.id || '';
    const projectChanged = previousId !== state.currentProject?.id;
    if (state.currentProject && (projectChanged || options.forceEditor || (!state.dirty && options.markClean))) {
      ui.editor.value = state.currentProject.text;
      state.lastSavedText = state.currentProject.text;
      state.dirty = false;
      state.saveRetryCount = 0;
    } else if (!state.currentProject && options.forceEditor) {
      ui.editor.value = '';
      state.lastSavedText = '';
      state.dirty = false;
      state.saveRetryCount = 0;
      state.lastCaretUnitId = '';
    }
  }
  if (root.workbenchProject !== undefined) state.workbenchProject = normalizeWorkbenchProject(root.workbenchProject);
  if (Array.isArray(root.sharedAssets)) state.sharedAssets = root.sharedAssets;
  else if (root.currentProject === null) state.sharedAssets = [];
  if (root.modelSettings) state.modelSettings = normalizeSettings(root.modelSettings);
  renderAll();
  scheduleActiveDocumentPublish();
}

const PROJECT_DROPDOWN_LIMIT = 20;
const MORE_PROJECTS_OPTION_VALUE = '__more_projects__';

function formatProjectTimestamp(isoString) {
  const date = isoString ? new Date(isoString) : null;
  if (!date || Number.isNaN(date.getTime())) return '时间未知';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function activeProjectId() {
  return state.projectSwitching ? state.selectedProjectId : state.currentProject?.id || state.selectedProjectId || '';
}

function dropdownProjects(projects, current) {
  if (projects.length <= PROJECT_DROPDOWN_LIMIT) return projects;
  const recent = projects.slice(0, PROJECT_DROPDOWN_LIMIT);
  if (!current || recent.some((project) => project.id === current)) return recent;
  const active = projects.find((project) => project.id === current);
  return active ? [active, ...projects.slice(0, PROJECT_DROPDOWN_LIMIT - 1)] : recent;
}

function renderAllProjectsModal() {
  if (!ui.allProjectsList) return;
  const current = activeProjectId();
  const query = String(ui.allProjectsSearchInput?.value || '').trim().toLocaleLowerCase('zh-CN');
  const filtered = query
    ? state.projects.filter((project) => String(project.name || '').toLocaleLowerCase('zh-CN').includes(query))
    : state.projects;
  ui.allProjectsCountSummary.textContent = query
    ? `匹配 ${filtered.length} / ${state.projects.length} 篇文稿`
    : `共 ${state.projects.length} 篇文稿`;
  if (!filtered.length) {
    ui.allProjectsList.innerHTML = `<div class="all-projects-empty">${query ? '没有找到匹配的文稿' : '还没有文稿项目'}</div>`;
    return;
  }
  ui.allProjectsList.innerHTML = filtered.map((project, index) => {
    const isCurrent = project.id === current;
    const isInvalid = project.status === 'invalid';
    const badge = isCurrent
      ? '<span class="all-projects-item__badge">当前</span>'
      : isInvalid
        ? '<span class="all-projects-item__badge all-projects-item__badge--invalid">无法读取</span>'
        : '';
    return `
      <button type="button" role="option" aria-selected="${isCurrent ? 'true' : 'false'}" class="all-projects-item${isCurrent ? ' is-current' : ''}${isInvalid ? ' is-invalid' : ''}" data-select-project-id="${escapeHtml(project.id)}">
        <span class="all-projects-item__top">
          <span class="all-projects-item__name" title="${escapeHtml(project.name)}">${escapeHtml(project.name)}</span>
          ${badge}
        </span>
        <span class="all-projects-item__meta">
          <span>#${index + 1}</span>
          <span>更新于 ${escapeHtml(formatProjectTimestamp(project.sourceModifiedAt))}</span>
        </span>
      </button>
    `;
  }).join('');
}

function openAllProjectsModal() {
  if (!ui.allProjectsModal) return;
  if (ui.allProjectsSearchInput) ui.allProjectsSearchInput.value = '';
  renderAllProjectsModal();
  if (ui.allProjectsList) ui.allProjectsList.scrollTop = 0;
  openModal(ui.allProjectsModal);
}

function compatibleSharedAssetsForDraft() {
  const draft = state.selectionIntentDraft;
  const assets = array(state.sharedAssets);
  if (!draft) return assets;
  if (draft.mode === 'provided_video') return assets.filter((asset) => asset.mediaType === 'video');
  if (draft.selectionTab === 'image_generation') return assets.filter((asset) => asset.mediaType === 'image');
  return assets;
}

function renderSharedAssetsIndicators() {
  const count = array(state.sharedAssets).length;
  const hasProject = Boolean(state.currentProject?.id);
  if (ui.sharedAssetsButton) ui.sharedAssetsButton.disabled = !hasProject || state.foregroundBusy || state.projectSwitching;
  if (ui.sharedAssetsCountBadge) {
    ui.sharedAssetsCountBadge.hidden = count === 0;
    ui.sharedAssetsCountBadge.textContent = String(count);
  }
  if (ui.selectionIntentSharedAssetsCount) {
    const usable = compatibleSharedAssetsForDraft().length;
    ui.selectionIntentSharedAssetsCount.textContent = usable ? `${usable} 个可选` : '暂无素材';
  }
  if (ui.sharedAssetsModal && !ui.sharedAssetsModal.hidden) renderSharedAssetsModal();
}

function renderSharedAssetsModal() {
  if (!ui.sharedAssetsGrid) return;
  const pickMode = state.sharedAssetsModalMode === 'pick' && Boolean(state.selectionIntentDraft);
  const assets = pickMode ? compatibleSharedAssetsForDraft() : array(state.sharedAssets);
  const draft = state.selectionIntentDraft;
  const attachedPaths = new Set(
    array(draft?.attachments).map((entry) => firstText(entry.sharedRelativePath, entry.relativePath)).filter(Boolean),
  );
  if (ui.sharedAssetsModalTitle) {
    ui.sharedAssetsModalTitle.textContent = pickMode ? '选择通用素材加入当前选区' : '项目通用素材';
  }
  if (ui.sharedAssetsModalDesc) {
    ui.sharedAssetsModalDesc.textContent = pickMode
      ? '点击任意通用素材即可直接关联到当前划选文字，全篇只储存一份，未来 AI 大模型可直接调用。'
      : '全文都需要的重复素材可以放这里，全篇只储存一份，框选任意文字时可直接引用给 AI 模型调用。';
  }
  if (ui.sharedAssetsModalCount) {
    ui.sharedAssetsModalCount.textContent = state.sharedAssetsUploading
      ? '正在保存通用素材…'
      : pickMode
        ? `当前模式可选 ${assets.length} 个通用素材（全项目共 ${array(state.sharedAssets).length} 个）`
        : `共 ${assets.length} 个通用素材`;
  }
  if (!assets.length) {
    ui.sharedAssetsGrid.innerHTML = `<div class="shared-assets-empty">${pickMode && array(state.sharedAssets).length ? '通用素材库里还没有当前模式可用的素材类型，可以直接在上方拖入添加。' : '还没有放入通用素材。把全文重复使用的图片、视频或资料拖到上方即可。'}</div>`;
    return;
  }
  ui.sharedAssetsGrid.innerHTML = assets.map((asset) => {
    const picked = pickMode && attachedPaths.has(asset.relativePath);
    const previewUrl = asset.previewUrl || localFileUrl(asset.path);
    const preview = asset.mediaType === 'image'
      ? `<img src="${escapeHtml(previewUrl)}" alt="">`
      : asset.mediaType === 'video'
        ? `<video src="${escapeHtml(previewUrl)}" muted preload="metadata"></video>`
        : `<span>${/\.md$/i.test(asset.name) ? 'MD' : 'TXT'}</span>`;
    const typeLabel = asset.mediaType === 'image' ? '图片' : asset.mediaType === 'video' ? '视频' : '文本资料';
    const sizeLabel = `${Math.max(1, Math.round(Number(asset.size || 0) / 1024))} KB`;
    return `
      <article class="shared-asset-card${picked ? ' is-picked' : ''}">
        <div class="shared-asset-card__preview">${preview}</div>
        <div class="shared-asset-card__body">
          <strong class="shared-asset-card__name" title="${escapeHtml(asset.name)}">${escapeHtml(asset.name)}</strong>
          <span class="shared-asset-card__meta">${typeLabel} · ${sizeLabel}</span>
        </div>
        <footer class="shared-asset-card__footer">
          ${pickMode
            ? `<button class="button ${picked ? 'button--quiet' : 'button--primary'}" type="button" data-pick-shared-asset="${escapeHtml(asset.relativePath)}" ${picked ? 'disabled' : ''}>${picked ? '已加入选区' : '加入这段文字'}</button>`
            : '<span class="shared-asset-card__meta">全篇共享</span>'}
          <button class="button button--quiet button--danger" type="button" data-remove-shared-asset="${escapeHtml(asset.relativePath)}">删除</button>
        </footer>
      </article>
    `;
  }).join('');
}

async function openSharedAssetsModal(mode = 'manage') {
  if (!state.currentProject?.id || !ui.sharedAssetsModal) return;
  state.sharedAssetsModalMode = mode === 'pick' ? 'pick' : 'manage';
  renderSharedAssetsModal();
  openModal(ui.sharedAssetsModal);
  try {
    const result = await callApi('listSharedAssets', { projectId: state.currentProject.id });
    if (Array.isArray(result?.sharedAssets)) {
      state.sharedAssets = result.sharedAssets;
      renderSharedAssetsIndicators();
    }
  } catch (error) {
    toast(`读取通用素材失败：${safeMessage(error)}`, 'error');
  }
}

async function uploadSharedAssetFiles(fileList) {
  if (!state.currentProject?.id || state.sharedAssetsUploading) return;
  const incoming = Array.from(fileList || []).filter((file) => acceptedIntentFile(file));
  if (!incoming.length) {
    return toast('请拖入图片（PNG/JPG/WEBP 等）、视频（MP4/MOV/WEBM/MKV）或文本资料（MD/TXT）。', 'warning');
  }
  const inlineLimit = 32 * 1024 * 1024;
  const files = [];
  for (const file of incoming.slice(0, 30)) {
    let filePath = '';
    try {
      filePath = typeof api?.pathForDroppedFile === 'function' ? api.pathForDroppedFile(file) : '';
    } catch {}
    if (filePath) {
      files.push({ filePath });
      continue;
    }
    if (Number(file.size) > inlineLimit) {
      toast(`“${file.name}”超过 32MB，请从本地文件夹直接拖入。`, 'warning');
      continue;
    }
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength) files.push({ fileName: file.name || '通用素材', mediaType: file.type || '', bytes });
  }
  if (!files.length) return;
  state.sharedAssetsUploading = true;
  renderSharedAssetsIndicators();
  try {
    const result = await callApi('addSharedAssets', { projectId: state.currentProject.id, files });
    if (Array.isArray(result?.sharedAssets)) state.sharedAssets = result.sharedAssets;
    const deduped = array(result?.added).filter((entry) => entry.deduplicated).length;
    const newlyAdded = array(result?.added).length - deduped;
    toast(
      newlyAdded > 0
        ? `已加入 ${newlyAdded} 个通用素材${deduped ? `（${deduped} 个重复素材已自动去重）` : ''}。`
        : '该素材已在通用素材库中，未重复储存。',
      'success',
    );
  } catch (error) {
    toast(`添加通用素材失败：${safeMessage(error)}`, 'error');
  } finally {
    state.sharedAssetsUploading = false;
    renderSharedAssetsIndicators();
  }
}

async function deleteSharedAsset(relativePath) {
  if (!state.currentProject?.id || !relativePath) return;
  try {
    const result = await callApi('removeSharedAsset', { projectId: state.currentProject.id, relativePath });
    if (Array.isArray(result?.sharedAssets)) state.sharedAssets = result.sharedAssets;
    toast('已从通用素材库移除。', 'info');
    renderSharedAssetsIndicators();
  } catch (error) {
    toast(`删除通用素材失败：${safeMessage(error)}`, 'error');
  }
}

function attachSharedAssetToDraft(relativePath) {
  const draft = state.selectionIntentDraft;
  if (!draft) return;
  const asset = array(state.sharedAssets).find((entry) => entry.relativePath === relativePath);
  if (!asset) return;
  if (!acceptsIntentAttachment(draft.mode, asset)) {
    return toast('当前模式不支持这种素材类型。', 'warning');
  }
  if (draft.attachments.some((entry) => firstText(entry.sharedRelativePath, entry.relativePath) === asset.relativePath)) {
    closeModal(ui.sharedAssetsModal);
    return toast('该通用素材已在这段文字的素材列表中。', 'info');
  }
  const imageView = draft.selectionTab === 'image_generation';
  const addedIndex = draft.attachments.length;
  draft.attachments.push({
    clientId: `shared-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: asset.name,
    mediaType: asset.mediaType,
    size: asset.size,
    path: asset.path,
    previewUrl: asset.previewUrl,
    relativePath: asset.relativePath,
    sharedRelativePath: asset.relativePath,
    isShared: true,
    existing: false,
    purpose: '',
    purposeConfirmed: false,
    editingPurpose: imageView && asset.mediaType === 'image',
  });
  closeModal(ui.sharedAssetsModal);
  renderSelectionIntentAttachments();
  renderSharedAssetsIndicators();
  toast(`已关联通用素材“${asset.name}”（全篇共享，不重复储存）。`, 'success');
  if (imageView && asset.mediaType === 'image') {
    window.setTimeout(() => ui.selectionIntentAttachmentList.querySelector(`[data-intent-purpose-input="${addedIndex}"]`)?.focus(), 0);
  }
}

function renderProjects() {
  const current = activeProjectId();
  const visible = dropdownProjects(state.projects, current);
  const hasMore = state.projects.length > PROJECT_DROPDOWN_LIMIT;
  ui.projectSelect.innerHTML = visible.length
    ? [
        ...visible.map((project) => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}${project.status === 'invalid' ? '（无法读取）' : ''}</option>`),
        ...(hasMore ? [`<option value="${MORE_PROJECTS_OPTION_VALUE}">更多文稿（共 ${state.projects.length} 篇）…</option>`] : []),
      ].join('')
    : '<option value="">还没有文稿项目</option>';
  ui.projectSelect.value = visible.some((project) => project.id === current) ? current : '';
  ui.projectSelect.disabled = state.foregroundBusy || state.projectSwitching || !state.projects.length;
  ui.openProjectFolderButton.disabled = state.foregroundBusy || !firstText(state.workbenchProject?.projectRoot, state.currentProject?.path);
  ui.deleteProjectButton.disabled = state.foregroundBusy || !current;
  if (ui.allProjectsModal && !ui.allProjectsModal.hidden) renderAllProjectsModal();
}

function renderCodexHeader() {
  const status = state.modelSettings.codex.status;
  const ready = status.canRun === true;
  const error = ['error', 'login_required'].includes(status.phase);
  ui.codexHeaderState.dataset.tone = ready ? 'ready' : error ? 'error' : 'loading';
  ui.codexHeaderLabel.textContent = ready
    ? `Codex 已连接${status.accountLabel ? ` · ${status.accountLabel}` : ''}`
    : status.phase === 'login_required' ? 'Codex 需要登录' : status.phase === 'error' ? 'Codex 连接失败' : 'Codex 正在连接';
}

function renderDocumentHeader() {
  const project = state.currentProject;
  const selectedProject = project || state.projects.find((entry) => entry.id === state.selectedProjectId) || null;
  const units = state.workbenchProject?.units || [];
  const visibleProjectPath = firstText(state.workbenchProject?.sourcePath, project?.sourceFile, selectedProject?.path);
  ui.documentTitle.textContent = selectedProject?.status === 'invalid'
    ? `${selectedProject.name}（无法读取，可删除）`
    : selectedProject?.name || '请选择文稿项目';
  ui.documentPath.textContent = selectedProject?.status === 'invalid' ? firstText(selectedProject.error, visibleProjectPath) : visibleProjectPath;
  ui.documentPath.title = selectedProject?.status === 'invalid' ? `${firstText(selectedProject.error)}\n${visibleProjectPath}` : visibleProjectPath;
  ui.unitCountBadge.textContent = `${units.length} 个 Unit`;
  const active = units.filter((unit) => ['running', 'queued', 'reading_canvas', 'analyzing', 'preparing', 'rendering', 'waiting_codex'].includes(statusKey(unit))).length;
  const waiting = units.filter((unit) => ['waiting_materials', 'awaiting_user_material', 'awaiting_user_approval'].includes(statusKey(unit))).length;
  const ready = units.filter((unit) => unit.preparation?.fullPreparationReady === true).length;
  ui.backgroundCountBadge.textContent = active ? `后台准备中 ${active}` : waiting ? `待补素材 ${waiting}` : ready ? `已准备 ${ready}` : '后台空闲';
  ui.editor.disabled = !project || state.foregroundBusy || state.projectSwitching;
  const text = ui.editor.value;
  ui.characterCount.textContent = `${[...text.replace(/\s/g, '')].length} 字`;
  ui.autosaveState.textContent = state.saving ? '正在自动保存…' : state.dirty ? '等待自动保存…' : project ? '已自动保存' : '等待输入';
}

const WORK_TASK_TYPES = Object.freeze({
  web_search: { label: '网页搜索', icon: '网', description: '查找最新且可靠的网页资料' },
  image_generation: { label: '图片生成', icon: '图', description: '按原子化技能的图片范式准备画面' },
  text_generation: { label: '文本生成', icon: '文', description: '准备报表、文章或长文展示内容' },
  autonomous_execution: { label: '执行窗口', icon: '执', description: '按框选文字、用户要求和附件用途执行已选能力' },
});

function normalizedTaskType(value) {
  const key = String(value || '').trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').replaceAll('-', '_').toLowerCase();
  return ({ websearch: 'web_search', imagegeneration: 'image_generation', textgeneration: 'text_generation', autonomousexecution: 'autonomous_execution' })[key] || key;
}

function workTaskStatus(task = {}) {
  const status = String(task.status || 'queued').trim().replaceAll('-', '_').toLowerCase();
  if (['completed', 'complete', 'ready', 'succeeded', 'success'].includes(status)) return { key: 'completed', label: '已完成', tone: 'ready' };
  if (['failed', 'error', 'blocked', 'needs_attention'].includes(status)) return { key: 'failed', label: '执行失败', tone: 'error' };
  if (['cancelled', 'canceled'].includes(status)) return { key: 'canceled', label: '已取消', tone: 'idle' };
  if (status === 'skipped') return { key: 'skipped', label: '已跳过', tone: 'idle' };
  if (['queued', 'pending', 'waiting', 'draft'].includes(status)) return { key: 'queued', label: '排队中', tone: 'waiting' };
  return { key: 'running', label: '进行中', tone: 'running' };
}

function normalizeProductType(value) {
  const key = normalizedTaskType(value);
  if (['image', 'picture', 'asset', 'image_generation'].includes(key)) return 'image';
  if (['research', 'source', 'sources', 'web_search'].includes(key)) return 'research';
  if (['text', 'article', 'report', 'text_generation'].includes(key)) return 'text';
  return key;
}

function productOutputPath(product = {}) {
  return firstText(product.path, product.outputPath, product.filePath);
}

function hasHttpsResearchSource(product = {}) {
  if (/^https:\/\//i.test(firstText(product.url))) return true;
  return array(product.sources).some((source) => /^https:\/\//i.test(firstText(source?.url)));
}

function isArticleReportProduct(product = {}) {
  return normalizeProductType(product.type) === 'text'
    && String(product.productKind || '').trim().toLowerCase() === 'article_report'
    && Boolean(productOutputPath(product));
}

function isDeliverableProduct(product = {}) {
  const type = normalizeProductType(product.type);
  if (type === 'research') return hasHttpsResearchSource(product);
  if (type === 'image') return Boolean(productOutputPath(product)) && isImage({ path: productOutputPath(product) });
  if (type === 'text') return isArticleReportProduct(product);
  return false;
}

function keepVisibleWorkItem(task, products) {
  if (task.type !== 'text_generation' || workTaskStatus(task).key !== 'completed') return true;
  const productIds = new Set(array(task.productIds).map((id) => String(id || '')).filter(Boolean));
  return products.some((product) => product.type === 'text' && productIds.has(product.id));
}

function normalizeSkillWorkspace(workspace = {}, index = 0) {
  const skillId = firstText(workspace.skillId, workspace.id, `skill-${index + 1}`);
  const products = array(workspace.products).map((product, productIndex) => ({
    ...product,
    id: firstText(product.id, product.productId, product.path, `${skillId}-product-${productIndex + 1}`),
    type: normalizeProductType(product.type),
  })).filter(isDeliverableProduct);
  return {
    ...workspace,
    skillId,
    title: firstText(workspace.title, workspace.skillTitle, workspace.name, `原子化技能 ${index + 1}`),
    workItems: array(workspace.workItems)
      .map((task, taskIndex) => ({ ...task, id: firstText(task.id, `${skillId}-task-${taskIndex + 1}`), type: normalizedTaskType(task.type) }))
      .filter((task) => Boolean(WORK_TASK_TYPES[task.type]))
      .filter((task) => keepVisibleWorkItem(task, products)),
    products,
  };
}

function legacyWorkspaceProducts(preparation) {
  const products = [];
  const research = preparation.research;
  if (research && array(research.sources).some((source) => /^https:\/\//i.test(firstText(source?.url)))) {
    products.push({
      id: 'legacy-research',
      type: 'research',
      title: firstText(research.title, '已核验的网页资料'),
      content: firstText(research.summary, research.content),
      sources: array(research.sources),
      path: firstText(research.outputPath, research.path),
    });
  }
  return products;
}

function skillWorkspacesForUnit(unit) {
  const preparation = unit?.preparation || {};
  const explicit = array(preparation.skillWorkspaces);
  if (explicit.length) return explicit.map(normalizeSkillWorkspace);
  const selectedSkills = array(preparation.selectedSkills);
  const fallbackSkills = selectedSkills.length ? selectedSkills : [{ id: '__unit__', title: '当前段落' }];
  const legacyProducts = legacyWorkspaceProducts(preparation);
  return fallbackSkills.map((skill, index) => normalizeSkillWorkspace({
    skillId: firstText(skill.skillId, skill.id, `skill-${index + 1}`),
    title: firstText(skill.title, skill.skillTitle, `原子化技能 ${index + 1}`),
    skillPath: firstText(skill.skillPath, skill.skillRoot),
    skillRoot: firstText(skill.skillRoot),
    status: skill.status,
    workItems: index === 0 && !explicit.length && !selectedSkills.length && !['draft', 'writing', 'pending_analysis', 'stale', 'canceled', 'cancelled'].includes(statusKey(unit)) ? [{
      id: 'unit-background-preparation',
      type: 'autonomous_execution',
      title: '理解并处理当前段落',
      status: ['failed', 'blocked', 'error', 'waiting_codex'].includes(statusKey(unit)) ? 'failed' : ['ready', 'completed', 'prepared'].includes(statusKey(unit)) ? 'completed' : 'running',
      message: firstText(preparation.message, 'Codex 正在读取文章并建立后续任务。'),
    }] : [],
    products: index === 0 ? legacyProducts : [],
  }, index));
}

function persistSkillSelections() {
  localStorage.setItem('writer.activeSkills', JSON.stringify(Object.fromEntries(state.activeSkillByUnit)));
}

function selectedSkillWorkspace(unit, workspaces) {
  const saved = state.activeSkillByUnit.get(unit.id);
  const selected = workspaces.find((workspace) => workspace.skillId === saved) || workspaces[0] || null;
  if (selected && saved !== selected.skillId) {
    state.activeSkillByUnit.set(unit.id, selected.skillId);
    persistSkillSelections();
  }
  return selected;
}

function renderSkillTabs(unit, workspaces, selected) {
  if (!workspaces.length) return '';
  return `<nav class="skill-tabs" aria-label="当前段落的原子化技能">${workspaces.map((workspace, index) => {
    const active = workspace.skillId === selected?.skillId;
    const running = workspace.workItems.filter((task) => ['queued', 'running'].includes(workTaskStatus(task).key)).length;
    const products = workspace.products.length;
    return `<button class="skill-tab ${active ? 'is-active' : ''}" type="button" role="tab" aria-selected="${active}" data-select-skill="${escapeHtml(workspace.skillId)}" data-unit-id="${escapeHtml(unit.id)}" title="${escapeHtml(workspace.skillPath || workspace.title)}">
      <span>${String(index + 1).padStart(2, '0')}</span>
      <strong>${escapeHtml(workspace.title)}</strong>
      ${running ? `<i title="${running} 项工作进行中">${running}</i>` : products ? `<i data-tone="ready" title="${products} 个成品">${products}</i>` : ''}
    </button>`;
  }).join('')}</nav>`;
}

function taskProgress(task, status) {
  let value = Number(task.progress ?? task.percent);
  if (!Number.isFinite(value)) return status.key === 'completed' ? 100 : null;
  if (value >= 0 && value <= 1) value *= 100;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function renderWorkItem(task, unit, workspace) {
  const baseType = task.type === 'autonomous_execution' && task.executionType === 'web_search'
    ? WORK_TASK_TYPES.web_search
    : task.type === 'autonomous_execution' && task.executionType === 'image_generation'
      ? WORK_TASK_TYPES.image_generation
      : WORK_TASK_TYPES[task.type];
  const status = workTaskStatus(task);
  const progress = taskProgress(task, status);
  const canRetry = ['failed', 'canceled'].includes(status.key) && !task.purgeAfter && task.anchorStatus !== 'needs_reanchor'
    && ((task.type === 'autonomous_execution' && task.intentId) || (task.refinement && task.sourceProductId));
  const imageTask = task.type === 'image_generation' || (task.type === 'autonomous_execution' && task.executionType === 'image_generation');
  return `<article class="work-item" data-task-type="${escapeHtml(task.type)}" data-status="${escapeHtml(status.key)}">
    <div class="work-item__top">
      <span class="work-item__icon">${baseType.icon}</span>
      <span class="work-item__copy">
        <strong>${escapeHtml(firstText(task.title, baseType.label))}</strong>
        <span>${escapeHtml(task.purgeAfter ? '撤回保护中 · 原文移除满一分钟且未还原后清理' : task.anchorStatus === 'needs_reanchor' ? '历史任务 · 原文待重新关联' : firstText(task.message, task.error?.message, baseType.description))}</span>
      </span>
      <span class="work-item__actions">
        ${task.intentId ? `<button class="work-item__focus" type="button" data-focus-intent="${escapeHtml(task.intentId)}" data-owner-unit="${unit.id}">关联文字</button>` : ''}
        <span class="work-item__state" data-tone="${status.tone}">${status.label}</span>
        ${['queued', 'running'].includes(status.key) ? `<button class="work-item__cancel" type="button" data-cancel-task="${escapeHtml(task.id)}" data-unit-id="${escapeHtml(unit.id)}" data-skill-id="${escapeHtml(workspace?.skillId || workspace?.id || '')}" aria-label="取消任务" title="取消任务">×</button>` : ''}
      </span>
    </div>
    ${progress !== null ? `<div class="work-progress" aria-label="进度 ${progress}%"><i style="width:${progress}%"></i></div>` : status.key === 'running' ? '<div class="work-progress is-indeterminate" aria-label="正在处理"><i></i></div>' : ''}
    ${canRetry ? `<div class="work-item__retry"><button class="work-item__focus" type="button" data-retry-task="${escapeHtml(task.id)}" data-unit-id="${escapeHtml(unit.id)}" title="使用当前连接重试此任务">重试</button></div>` : ''}
    ${imageTask && status.key === 'completed' ? renderTaskImageActions(task, unit, workspace) : ''}
  </article>`;
}

function renderTaskImageActions(task, unit, workspace) {
  const productIds = new Set(array(task.productIds));
  const images = array(workspace?.products).filter((product) => product.type === 'image'
    && productIds.has(product.id) && !product.purgeAfter && product.anchorStatus !== 'needs_reanchor');
  return images.map((product) => {
    const key = productKey(unit.id, workspace.skillId, product.id);
    const expanded = state.expandedRefinements.has(key);
    const title = firstText(product.title, '生成图片');
    const label = expanded ? '收起修改' : images.length > 1 ? `修改 ${title}` : '修改';
    return `<div class="work-item__image-edit">
      <div class="work-item__retry"><button class="work-item__focus" type="button" data-toggle-refine="${escapeHtml(product.id)}" data-skill-id="${escapeHtml(workspace.skillId)}" data-unit-id="${escapeHtml(unit.id)}" aria-expanded="${expanded}" title="${escapeHtml(title)}">${escapeHtml(label)}</button></div>
      ${renderImageRefinementPanel(product, unit, workspace)}
    </div>`;
  }).join('');
}

function materialRequirementsForUnit(unit, workspace = null) {
  const materialState = unit?.preparation?.materialRequirements
    || unit?.preparation?.renderResult?.materialState
    || {};
  return array(materialState.requirements).filter((entry) => (
    entry?.active !== false
    && entry?.slotId
    && (!workspace?.groupId || !entry.groupId || entry.groupId === workspace.groupId)
  ));
}

function materialTypeView(type) {
  if (type === 'video') return { label: '真实视频', icon: '视' };
  if (type === 'image') return { label: '真实图片', icon: '图' };
  if (type === 'audio') return { label: '真实音频', icon: '音' };
  if (type === 'data') return { label: '用户数据', icon: '数' };
  return { label: '用户文件', icon: '件' };
}

function renderMaterialRequirement(requirement, unit) {
  const type = materialTypeView(requirement.type);
  const provided = requirement.status === 'provided';
  const pending = requirement.status === 'pending_validation' || (!provided && array(requirement.files).length > 0);
  const status = provided
    ? { key: 'completed', label: '已核验', tone: 'ready' }
    : pending
      ? { key: 'running', label: '核验中', tone: 'running' }
      : { key: 'waiting', label: '等待你拖入', tone: 'waiting' };
  const formats = array(requirement.acceptedFormats).join('、') || '按任务说明';
  const files = array(requirement.files);
  const sourceText = firstText(requirement.sourceText);
  const location = [
    sourceText ? ['原文', `“${sourceText}”`] : null,
    firstText(requirement.usage) ? ['用途', requirement.usage] : null,
    firstText(requirement.timelineHint) ? ['时间', requirement.timelineHint] : null,
  ].filter(Boolean);
  return `<article class="material-request" data-material-type="${escapeHtml(requirement.type || 'document')}" data-status="${status.key}">
    <div class="material-request__top">
      <span class="material-request__icon">${type.icon}</span>
      <div><span>用户指定素材</span><strong>${escapeHtml(firstText(requirement.description, type.label))}</strong></div>
      <span class="work-item__state" data-tone="${status.tone}">${status.label}</span>
    </div>
    <p>${escapeHtml(firstText(requirement.reason, `这一项必须使用用户指定的${type.label}。`))}</p>
    ${location.length ? `<dl class="location-tags">${location.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>` : ''}
    <div class="material-request__requirements"><span>接受 ${escapeHtml(formats)}</span><span>${escapeHtml(firstText(requirement.minimumRequirements, '文件需清晰可用'))}</span></div>
    ${files.length ? `<div class="material-request__files">${files.map((file) => `<span title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>`).join('')}</div>` : ''}
    <div class="material-drop-zone ${provided ? 'is-provided' : pending ? 'is-pending' : ''}" tabindex="0" role="button" data-material-dropzone data-unit-id="${escapeHtml(unit.id)}" data-slot-id="${escapeHtml(requirement.slotId)}" aria-label="为${escapeHtml(firstText(requirement.description, type.label))}拖入文件">
      <strong>${provided ? '已登记到这个 Unit 的正确位置' : pending ? '文件已登记，Codex 正在核验内容' : `把${type.label}拖到这里`}</strong>
      <span>${provided ? '仍可拖入新版本，原文件会保留' : pending ? '核验通过后会自动继续后续任务' : '也可以点击选择文件'}</span>
      <button type="button" data-attach-material="${escapeHtml(requirement.slotId)}" data-unit-id="${escapeHtml(unit.id)}">${provided ? '补充新版本' : '选择文件'}</button>
    </div>
  </article>`;
}

function renderWorkArea(unit, workspace) {
  const visibleTasks = [];
  const latestExecutionIndex = new Map();
  const workItems = array(workspace?.workItems);
  const retriedIds = new Set(workItems.map((task) => task.retryOfTaskId).filter(Boolean));
  for (const task of workItems.filter((entry) => WORK_TASK_TYPES[entry.type] && !retriedIds.has(entry.id))) {
    if (task.type !== 'autonomous_execution' || !firstText(task.intentId)) {
      visibleTasks.push(task);
      continue;
    }
    const key = `${task.intentId}::${firstText(task.executionType, task.type)}`;
    if (latestExecutionIndex.has(key)) visibleTasks[latestExecutionIndex.get(key)] = task;
    else {
      latestExecutionIndex.set(key, visibleTasks.length);
      visibleTasks.push(task);
    }
  }
  const tasks = visibleTasks;
  const materials = materialRequirementsForUnit(unit, workspace);
  const active = tasks.filter((task) => ['queued', 'running'].includes(workTaskStatus(task).key)).length;
  const failed = tasks.filter((task) => workTaskStatus(task).key === 'failed').length;
  const queueItems = [
    ...materials.map((requirement) => renderMaterialRequirement(requirement, unit)),
    ...tasks.map((task) => renderWorkItem(task, unit, workspace)),
  ];
  const waitingMaterials = materials.filter((entry) => entry.status !== 'provided').length;
  return `<section class="sidebar-section work-area" aria-labelledby="workAreaTitle">
    <header class="sidebar-section__heading">
      <div><span class="section-number">任</span><div><h3 id="workAreaTitle">任务窗口</h3><p>Codex 三类任务与用户指定素材</p></div></div>
      <span class="section-count" data-tone="${failed ? 'error' : active || waitingMaterials ? 'running' : 'idle'}">${failed ? `${failed} 项执行失败` : waitingMaterials ? `${waitingMaterials} 项待补素材` : active ? `${active} 项进行中` : '当前无进行项'}</span>
    </header>
    ${queueItems.length ? `<div class="work-queue">${queueItems.join('')}</div>` : ''}
  </section>`;
}

function renderSources(sources) {
  const safeSources = array(sources).filter((source) => /^https:\/\//i.test(String(source?.url || '')));
  if (!safeSources.length) return '';
  return `<div class="product-sources">${safeSources.slice(0, 8).map((source) => `
    <button class="source-link" type="button" data-open-url="${escapeHtml(source.url)}" title="${escapeHtml(source.claim || source.title || source.url)}">${escapeHtml(source.title || source.url)}</button>
  `).join('')}</div>`;
}

function sourceRangeLabel(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  const start = Number(value.start);
  const end = Number(value.end);
  if (Number.isFinite(start) && Number.isFinite(end)) return `文稿字符 ${start}–${end}`;
  return '';
}

function productLocationTags(product) {
  const tag = product.locationTag && typeof product.locationTag === 'object' ? product.locationTag : {};
  return [
    firstText(tag.visualPart, tag.position, tag.slotId, product.visualPart) ? ['位置', firstText(tag.visualPart, tag.position, tag.slotId, product.visualPart)] : null,
    firstText(tag.usage, product.usage) ? ['用途', firstText(tag.usage, product.usage)] : null,
    firstText(tag.timelineHint, tag.time, product.timelineHint) ? ['时间', firstText(tag.timelineHint, tag.time, product.timelineHint)] : null,
    sourceRangeLabel(tag.sourceRange || product.sourceRange) ? ['原文', sourceRangeLabel(tag.sourceRange || product.sourceRange)] : null,
  ].filter(Boolean);
}

function productKey(unitId, skillId, productId) { return `${unitId}::${skillId}::${productId}`; }

function renderProductTags(product) {
  const tags = productLocationTags(product);
  return tags.length ? `<dl class="location-tags">${tags.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>` : '<p class="location-tags__missing">后台正在补充这份成品的使用位置。</p>';
}

function renderImageProduct(product, unit, workspace) {
  const imagePath = firstText(product.path, product.outputPath, product.filePath);
  const key = productKey(unit.id, workspace.skillId, product.id);
  const expanded = state.expandedRefinements.has(key);
  return `<article class="product-card product-card--image" data-product-type="image">
    <button class="product-image" type="button" data-toggle-refine="${escapeHtml(product.id)}" data-skill-id="${escapeHtml(workspace.skillId)}" data-unit-id="${escapeHtml(unit.id)}" aria-expanded="${expanded}" title="点击后用一句话继续微调">
      ${imagePath ? `<img loading="lazy" src="${escapeHtml(localFileUrl(imagePath))}" alt="${escapeHtml(firstText(product.title, '生成图片'))}">` : '<span class="product-image__placeholder">图片正在写入文件夹</span>'}
      <span class="product-image__hint">点击图片继续微调</span>
    </button>
    <div class="product-card__body">
      <div class="product-title-row"><strong>${escapeHtml(firstText(product.title, '生成图片'))}</strong>${product.revision ? `<span>第 ${escapeHtml(product.revision)} 版</span>` : ''}</div>
      ${renderProductTags(product)}
      ${firstText(product.message, product.summary) ? `<p class="product-summary">${escapeHtml(firstText(product.message, product.summary))}</p>` : ''}
      <div class="product-actions">
        ${imagePath ? `<button type="button" data-open-path="${escapeHtml(imagePath)}">打开原图</button>` : ''}
        <button type="button" data-toggle-refine="${escapeHtml(product.id)}" data-skill-id="${escapeHtml(workspace.skillId)}" data-unit-id="${escapeHtml(unit.id)}">${expanded ? '收起微调' : '告诉 AI 怎么修改'}</button>
      </div>
    </div>
    ${renderImageRefinementPanel(product, unit, workspace)}
  </article>`;
}

function renderImageRefinementPanel(product, unit, workspace) {
  const key = productKey(unit.id, workspace.skillId, product.id);
  if (!state.expandedRefinements.has(key)) return '';
  const pending = state.pendingRefinements.has(key);
  return `<div class="refinement-panel">
    <textarea data-refinement-input data-refinement-key="${escapeHtml(key)}" aria-label="图片修改提示词" placeholder="例如：把背景改成夜景，人物移到左边。" ${pending ? 'disabled' : ''}>${escapeHtml(state.refinementDrafts.get(key) || '')}</textarea>
    <div><span>${pending ? '正在提交…' : '原图会保留。'}</span><button type="button" data-submit-refinement="${escapeHtml(product.id)}" data-skill-id="${escapeHtml(workspace.skillId)}" data-unit-id="${escapeHtml(unit.id)}" ${pending ? 'disabled' : ''}>重新生成</button></div>
  </div>`;
}

function linkedResearchButton(entry, sourceMap) {
  const options = array(entry?.sourceUrls).map((url) => sourceMap.get(url)).filter(Boolean);
  if (!options.length) return escapeHtml(entry?.text || '');
  return `<button class="research-linked-text" type="button" data-research-options="${escapeHtml(JSON.stringify(options))}" aria-label="查看这句话的 ${options.length} 个来源">${escapeHtml(entry.text)}</button>`;
}

function renderSelectionResearch(product) {
  const sourceMap = new Map(array(product.sources).map((source) => [source.url, { title: source.title, url: source.url, publisher: source.publisher }]));
  const notes = new Map(array(product.sourceNotes).map((note) => [note.sourceUrl, note.explanation]));
  return `<div class="research-report">
    <section class="research-report__section"><h5>知识思维导图</h5><div class="research-map"><div class="research-map__root">${escapeHtml(firstText(product.selectedText, product.locationTag?.usage, product.usage, '选中文字'))}</div>${array(product.mindMap).map((branch) => `<div class="research-map__branch"><strong>${linkedResearchButton({ text: branch.title, sourceUrls: [...new Set(array(branch.nodes).flatMap((node) => array(node.sourceUrls)))] }, sourceMap)}</strong><ul>${array(branch.nodes).map((node) => `<li>${linkedResearchButton(node, sourceMap)}</li>`).join('')}</ul></div>`).join('')}</div></section>
    <section class="research-report__section"><h5>逐条来源解释</h5><ol class="research-notes">${array(product.sources).map((source) => `<li><button type="button" data-open-url="${escapeHtml(source.url)}">${escapeHtml(source.title)}</button><span>${escapeHtml(firstText(source.publisher, '来源未标注'))}${source.publishedAt ? ` · ${escapeHtml(source.publishedAt)}` : ''}</span><p>${escapeHtml(notes.get(source.url) || source.claim || '')}</p></li>`).join('')}</ol></section>
    <section class="research-report__section"><h5>按查找方向的具体回答</h5>${array(product.answerSections).map((section) => `<div class="research-answer"><h6>${escapeHtml(section.direction)}</h6><p>${array(section.sentences).map((sentence) => linkedResearchButton(sentence, sourceMap)).join('')}</p></div>`).join('')}</section>
    ${array(product.dataTable).length ? `<section class="research-report__section"><h5>收集的数据</h5><div class="research-data-table"><table><thead><tr><th>项目</th><th>结果</th><th>时点</th><th>来源</th></tr></thead><tbody>${product.dataTable.map((row) => `<tr><td>${escapeHtml(row.item)}</td><td>${escapeHtml(row.result)}</td><td>${escapeHtml(row.asOf)}</td><td><button type="button" data-open-url="${escapeHtml(row.sourceUrl)}">查看</button></td></tr>`).join('')}</tbody></table></div></section>` : ''}
  </div>`;
}

function showResearchSources(button) {
  let options;
  try { options = JSON.parse(button.dataset.researchOptions || '[]'); } catch { options = []; }
  options = array(options).filter((source) => /^https:\/\//i.test(source?.url || ''));
  if (!options.length) return;
  ui.researchSourcesQuote.textContent = button.textContent.trim();
  ui.researchSourcesList.innerHTML = options.map((source, index) => `<button type="button" data-open-url="${escapeHtml(source.url)}"><strong>${options.length > 1 ? `来源 ${index + 1} · ` : ''}${escapeHtml(source.title || source.url)}</strong><span>${escapeHtml(source.publisher || new URL(source.url).hostname)}</span><small>${escapeHtml(source.url)}</small></button>`).join('');
  ui.researchSourcesModal.hidden = false;
  ui.closeResearchSourcesButton.focus();
}

function renderResearchProduct(product) {
  const outputPath = firstText(product.path, product.outputPath, product.filePath);
  const directUrl = firstText(product.url);
  return `<article class="product-card" data-product-type="research">
    <div class="product-card__body">
      <div class="product-kind"><span>网</span><strong>网页搜索结果</strong></div>
      <h4>${escapeHtml(firstText(product.title, '已核验的资料'))}</h4>
      ${!array(product.mindMap).length && firstText(product.content, product.summary, product.message) ? `<p class="product-summary">${escapeHtml(firstText(product.content, product.summary, product.message))}</p>` : ''}
      ${renderProductTags(product)}
      ${array(product.mindMap).length ? renderSelectionResearch(product) : renderSources(product.sources)}
      <div class="product-actions">${outputPath ? `<button type="button" data-open-path="${escapeHtml(outputPath)}">打开资料文件</button>` : ''}${/^https:\/\//i.test(directUrl) ? `<button type="button" data-open-url="${escapeHtml(directUrl)}">打开来源网页</button>` : ''}</div>
    </div>
  </article>`;
}

function renderTextProduct(product) {
  const outputPath = productOutputPath(product);
  const documentKind = String(product.documentKind || product.articleReportKind || '').trim().toLowerCase();
  const kindLabel = documentKind === 'report' ? '完整报表成品' : documentKind === 'article' ? '完整文章成品' : '文章 / 报表成品';
  return `<article class="product-card" data-product-type="text">
    <div class="product-card__body">
      <div class="product-kind"><span>文</span><strong>${escapeHtml(kindLabel)}</strong></div>
      <h4>${escapeHtml(firstText(product.title, '为动画准备的完整文章 / 报表'))}</h4>
      ${firstText(product.content, product.summary, product.message) ? `<p class="product-summary product-summary--text">${escapeHtml(firstText(product.content, product.summary, product.message))}</p>` : ''}
      ${renderProductTags(product)}
      ${outputPath ? `<div class="product-actions"><button type="button" data-open-path="${escapeHtml(outputPath)}">打开完整文章 / 报表</button></div>` : ''}
    </div>
  </article>`;
}

function productCollapseKey(product, unit, workspace) {
  return `${state.currentProject?.id || ''}::${productKey(unit.id, workspace.skillId, product.id)}`;
}

function renderProduct(product, unit, workspace, index) {
  const detail = product.type === 'image' ? renderImageProduct(product, unit, workspace)
    : product.type === 'research' ? renderResearchProduct(product)
      : product.type === 'text' ? renderTextProduct(product) : '';
  if (!detail) return '';
  const key = productCollapseKey(product, unit, workspace);
  const expanded = state.expandedProducts.has(key);
  const title = firstText(product.title, product.type === 'image' ? '生成图片' : product.type === 'research' ? '网页搜索结果' : '文字成品');
  const type = product.type === 'image' ? { icon: '图', label: '图片' }
    : product.type === 'research' ? { icon: '网', label: '资料研究' } : { icon: '文', label: '文章 / 报表' };
  const hint = firstText(product.selectedText, product.locationTag?.usage, product.usage,
    product.type === 'research' ? `${array(product.sources).length} 条来源` : product.message, product.summary);
  const detailsId = `product-details-${index}`;
  return `<div class="product-entry" data-product-entry="${escapeHtml(key)}" data-product-kind="${escapeHtml(product.type)}" data-expanded="${expanded}">
    <button class="product-entry__toggle" type="button" data-toggle-product="${escapeHtml(key)}" aria-expanded="${expanded}" aria-controls="${detailsId}" aria-label="${expanded ? '收起' : '展开'}${escapeHtml(title)}的完整结果">
      <span class="product-entry__icon" aria-hidden="true">${type.icon}</span>
      <span class="product-entry__copy"><strong>${escapeHtml(title)}</strong><small>${product.purgeAfter ? '撤回保护中 · 满一分钟未还原后清理 · ' : product.anchorStatus === 'needs_reanchor' ? '历史结果 · 原文待重新关联 · ' : ''}${escapeHtml(type.label)}${hint ? ` · ${escapeHtml(hint)}` : ''}</small></span>
      <span class="product-entry__action" aria-hidden="true">${expanded ? '收起' : '展开'} <i>⌄</i></span>
    </button>
    <div class="product-entry__details" id="${detailsId}" ${expanded ? '' : 'hidden'}>${product.intentId ? `<button class="product-focus-intent" type="button" data-focus-intent="${escapeHtml(product.intentId)}" data-owner-unit="${unit.id}" data-focus-view="products">定位全部关联文字</button>` : ''}${detail}</div>
  </div>`;
}

function toggleProduct(button) {
  const key = button.dataset.toggleProduct;
  const entry = button.closest('[data-product-entry]');
  const details = entry?.querySelector('.product-entry__details');
  if (!key || !entry || !details) return;
  const expanded = !state.expandedProducts.has(key);
  if (expanded) state.expandedProducts.add(key);
  else state.expandedProducts.delete(key);
  entry.dataset.expanded = String(expanded);
  details.hidden = !expanded;
  button.setAttribute('aria-expanded', String(expanded));
  const title = entry.querySelector('.product-entry__copy strong')?.textContent || '结果';
  button.setAttribute('aria-label', `${expanded ? '收起' : '展开'}${title}的完整结果`);
  button.querySelector('.product-entry__action').innerHTML = `${expanded ? '收起' : '展开'} <i>⌄</i>`;
}

function renderProductArea(unit, workspace) {
  const products = array(workspace?.products).filter(isDeliverableProduct);
  return `<section class="sidebar-section product-area" aria-labelledby="productAreaTitle">
    <header class="sidebar-section__heading">
      <div><span class="section-number">成</span><div><h3 id="productAreaTitle">成品窗口</h3><p>给你查看，也给后续动画智能体使用</p></div></div>
      <span class="section-count">${products.length} 个成品</span>
    </header>
    <div class="product-list">${products.length ? products.map((product, index) => renderProduct(product, unit, workspace, index)).join('') : '<div class="section-empty"><span>结果会自动归档</span><strong>还没有可查看的成品</strong><p>任务完成后，图片、网页资料和报表文字都会出现在这里。</p></div>'}</div>
  </section>`;
}

function renderSidebarViewTabs(unit, workspace) {
  const taskCount = array(workspace?.workItems).filter((task) => WORK_TASK_TYPES[task.type]).length + materialRequirementsForUnit(unit, workspace).length;
  const productCount = array(workspace?.products).filter(isDeliverableProduct).length;
  return `<nav class="sidebar-view-tabs" role="tablist" aria-label="任务与成品窗口">
    <button type="button" role="tab" aria-selected="${state.sidebarView === 'tasks'}" class="${state.sidebarView === 'tasks' ? 'is-active' : ''}" data-sidebar-view="tasks"><span>任务</span><i>${taskCount}</i></button>
    <button type="button" role="tab" aria-selected="${state.sidebarView === 'products'}" class="${state.sidebarView === 'products' ? 'is-active' : ''}" data-sidebar-view="products"><span>成品</span><i>${productCount}</i></button>
  </nav>`;
}

function renderCurrentUnit(unit) {
  const preparation = unit.preparation || {};
  const focusedIntent = array(unit.creativeIntents).find((intent) => intent.intentId === state.focusedIntentId);
  const view = statusView(unit);
  const workspaces = skillWorkspacesForUnit(unit);
  const selected = selectedSkillWorkspace(unit, workspaces);
  const title = firstText(unit.title, unit.text?.slice(0, 30), unit.id);
  const skillOpenPath = firstText(selected?.skillRoot, selected?.skillPath);
  const fullPreparationReady = preparation.fullPreparationReady === true;
  const unitBusy = ['queued', 'running', 'reading_canvas', 'analyzing', 'preparing', 'rendering', 'waiting_codex'].includes(statusKey(unit));
  const unitStillWriting = statusKey(unit) === 'draft' && firstText(preparation.phase, 'draft') === 'draft';
  const canvasAvailable = unit.collaborationCanvasExists && unit.collaborationCanvasValid;
  ui.unitSidebarSummary.textContent = `第 ${String(unit.order).padStart(3, '0')} 段 · ${title}`;
  return `<div class="current-unit" data-unit-id="${escapeHtml(unit.id)}" data-status="${escapeHtml(view.key)}">
    <header class="current-unit__summary">
      <span class="current-unit__order">${String(unit.order).padStart(3, '0')}</span>
      <div><strong>${escapeHtml(title)}</strong></div>
      <span class="current-unit__status" data-tone="${escapeHtml(view.tone)}">${escapeHtml(view.label)}</span>
    </header>
    <section class="unit-preparation-action">
      <strong>${unitStillWriting ? '这一段还在写作' : fullPreparationReady ? '渲染前准备已经建立' : '单元确认 · 完整动画准备'}</strong>
      <div class="unit-preparation-action__buttons">
        <button type="button" data-open-unit-canvas="${escapeHtml(unit.id)}" ${unitStillWriting ? 'disabled' : ''}>${unitStillWriting ? '确认边界后打开画布' : `打开共建画布${canvasAvailable ? '' : '（初始化）'}`}</button>
        <button type="button" data-prepare-unit="${escapeHtml(unit.id)}" ${unitBusy || unitStillWriting ? 'disabled' : ''}>${unitStillWriting ? '请先确认 Unit 边界' : unitBusy ? '正在处理' : fullPreparationReady ? '重新分析并准备' : '分析并准备当前单元'}</button>
      </div>
    </section>
    ${renderSkillTabs(unit, workspaces, selected)}
    ${focusedIntent ? `<section class="focused-intent-summary"><div><strong>当前定位的任务</strong><button type="button" data-clear-focused-intent>恢复全部标记</button></div><p>${escapeHtml(focusedIntent.instruction || '选区记录')}</p>${[focusedIntent.sourceText, ...array(focusedIntent.relatedSelections).map((anchor) => anchor.sourceText)].map((text, index) => `<blockquote>${index + 1}. ${escapeHtml(text)}</blockquote>`).join('')}</section>` : ''}
    <div class="current-skill-heading">
      <div><span>当前原子化技能</span><strong>${escapeHtml(selected?.title || '正在选择')}</strong></div>
      ${skillOpenPath ? `<button type="button" data-open-path="${escapeHtml(skillOpenPath)}">查看技能文件</button>` : ''}
    </div>
    ${renderSidebarViewTabs(unit, selected)}
    <div class="sidebar-sections" data-sidebar-window="${escapeHtml(state.sidebarView)}">
      ${state.sidebarView === 'products' ? renderProductArea(unit, selected) : renderWorkArea(unit, selected)}
    </div>
    <footer class="current-unit__footer">
      <div><button type="button" data-open-path="${escapeHtml(unit.unitRoot)}">打开这一段的文件夹</button>${['failed', 'waiting_codex'].includes(statusKey(unit)) ? `<button type="button" data-retry-unit="${escapeHtml(unit.id)}">重试失败任务</button>` : ''}</div>
    </footer>
  </div>`;
}

function renderSidebar() {
  scheduleEditorHighlights();
  document.querySelectorAll('#sidebarMainTabs [data-sidebar-view]').forEach((button) => button.setAttribute('aria-selected', String(button.dataset.sidebarView === state.sidebarView)));
  if (state.sidebarView === 'outline') {
    ui.unitSidebarSummary.textContent = '当前项目的大纲';
    outlineEditor?.renderSidebar(ui.unitTaskList);
    return;
  }
  outlineEditor?.detachSidebar();
  ui.unitTaskList.classList.remove('is-outline-sidebar');
  const units = state.workbenchProject?.units || [];
  const current = currentCaretUnit();
  if (!units.length || !current) {
    ui.unitSidebarSummary.textContent = '光标放在哪一段，这里就显示哪一段的工作。';
    ui.unitTaskList.innerHTML = '<div class="unit-empty"><div class="unit-empty__mark">↵</div><strong>输入文字建立当前 Unit</strong><p>Enter 只确认当前 Unit 的边界，不会启动 Codex。之后由你点击“分析并准备当前单元”，或框选文字提交具体任务。</p></div>';
    return;
  }
  ui.unitTaskList.innerHTML = renderCurrentUnit(current);
}

function renderSidebarState() {
  ui.workspace.classList.toggle('is-sidebar-collapsed', state.sidebarCollapsed);
  const label = state.sidebarCollapsed ? '展开任务面板' : '收起任务面板';
  ui.toggleUnitPanelButton.setAttribute('aria-label', label);
  ui.toggleUnitPanelButton.title = label;
  ui.toggleUnitPanelButton.setAttribute('aria-expanded', String(!state.sidebarCollapsed));
}

let deferredWriterRender = false;
let deferredTaskRefresh = false;
function renderAll() {
  if (document.hidden || window.__workbenchWindowInteracting) {
    deferredWriterRender = true;
    return;
  }
  deferredWriterRender = false;
  renderProjects();
  renderSharedAssetsIndicators();
  renderCodexHeader();
  renderDocumentHeader();
  renderSidebar();
  renderSidebarState();
}

for (const event of ['visibilitychange', 'workbench:window-interaction']) {
  window.addEventListener(event, () => {
    if (deferredWriterRender && !document.hidden && !window.__workbenchWindowInteracting) renderAll();
    if (deferredTaskRefresh && !document.hidden && !window.__workbenchWindowInteracting) scheduleTaskRefresh();
  });
}

function toast(message, tone = 'info') {
  const node = document.createElement('div');
  node.className = 'toast';
  node.dataset.tone = tone;
  node.textContent = message;
  ui.toastRegion.append(node);
  window.setTimeout(() => node.remove(), 4200);
}

function openModal(node) { if (node) { node.hidden = false; window.setTimeout(() => node.querySelector('input, select, button')?.focus(), 0); } }
function closeModal(node) { if (node) node.hidden = true; }

function setForegroundBusy(busy, title = '正在处理', message = '请稍候……') {
  state.foregroundBusy = busy;
  ui.progressTitle.textContent = title;
  ui.progressMessage.textContent = message;
  ui.progressModalBar.style.width = busy ? '8%' : '100%';
  ui.progressModal.hidden = !busy;
  renderProjects();
  renderDocumentHeader();
}

async function foregroundTask(title, message, task) {
  if (state.foregroundBusy) return null;
  setForegroundBusy(true, title, message);
  try { return await task(); }
  catch (error) { toast(safeMessage(error), 'error'); return null; }
  finally { setForegroundBusy(false); }
}

async function callApi(name, payload) {
  if (typeof api?.[name] !== 'function') throw new Error(`当前桌面端缺少接口：${name}`);
  return api[name](payload);
}

function scheduleSave(delay = AUTOSAVE_DELAY) {
  if (state.saveTimer) window.clearTimeout(state.saveTimer);
  state.saveTimer = window.setTimeout(() => { state.saveTimer = null; persistDocument(); }, delay);
}

async function persistDocument() {
  if (!state.currentProject) return true;
  while (state.saving && state.savePromise) await state.savePromise;
  if (!state.currentProject || !state.dirty) return true;
  if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = null; }
  const projectId = state.currentProject.id;
  const text = ui.editor.value;
  state.saving = true;
  renderDocumentHeader();
  const promise = (async () => {
    let retryDelay = null;
    try {
      const result = await callApi('saveDocument', { projectId, text, baseText: state.lastSavedText });
      if (state.currentProject?.id !== projectId) return true;
      state.saveRetryCount = 0;
      state.lastSavedText = text;
      state.dirty = ui.editor.value !== text;
      if (result.workbenchProject) state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
      const savedModifiedAt = result?.currentProject?.sourceModifiedAt || new Date().toISOString();
      if (state.currentProject) state.currentProject.sourceModifiedAt = savedModifiedAt;
      const savedIndex = state.projects.findIndex((project) => project.id === projectId);
      if (savedIndex >= 0) {
        const [savedProject] = state.projects.splice(savedIndex, 1);
        savedProject.sourceModifiedAt = savedModifiedAt;
        state.projects.unshift(savedProject);
      }
      renderAll();
      scheduleActiveDocumentPublish(0, true);
      return true;
    } catch (error) {
      const message = safeMessage(error);
      const transient = /\b(?:ENOENT|EBUSY|EPERM)\b/u.test(message);
      if (transient && state.saveRetryCount < AUTOSAVE_RETRY_DELAYS.length) {
        retryDelay = AUTOSAVE_RETRY_DELAYS[state.saveRetryCount];
        state.saveRetryCount += 1;
      } else {
        toast(`正文自动保存失败：${message}`, 'error');
      }
      return false;
    } finally {
      state.saving = false;
      state.savePromise = null;
      renderDocumentHeader();
      if (state.currentProject?.id === projectId) {
        if (state.dirty && ui.editor.value !== text) {
          state.saveRetryCount = 0;
          scheduleSave();
        } else if (state.dirty && retryDelay !== null) {
          scheduleSave(retryDelay);
        }
      }
    }
  })();
  state.savePromise = promise;
  return promise;
}

async function flushSave() {
  if (outlineEditor && !(await outlineEditor.flush())) return false;
  while (true) {
    if (state.selectionIntentSavePromise) {
      try { await state.selectionIntentSavePromise; }
      catch { return false; }
      continue;
    }
    if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = null; }
    while (state.saving && state.savePromise) await state.savePromise;
    if (!state.dirty) {
      if (!state.selectionIntentSavePromise) return true;
      continue;
    }
    if (!(await persistDocument())) return false;
  }
}

function onEditorInput() {
  clearCreativeIntentFocus();
  if (!state.currentProject) return;
  if (state.selectionIntentDraft && ui.editor.value.slice(state.selectionIntentDraft.start, state.selectionIntentDraft.end) !== state.selectionIntentDraft.selectedText) {
    closeSelectionIntentPopover();
  }
  state.dirty = state.saving || ui.editor.value !== state.lastSavedText;
  state.saveRetryCount = 0;
  renderDocumentHeader();
  renderSidebar();
  scheduleActiveDocumentPublish(120, false);
  scheduleSave((ui.editor.value.match(/\n/g) || []).length !== (state.lastSavedText.match(/\n/g) || []).length ? 0 : AUTOSAVE_DELAY);
}

function completedBlockBefore(text, offset) {
  const prefix = text.slice(0, Math.max(0, offset));
  const boundary = prefix.lastIndexOf('\n\n');
  const start = boundary < 0 ? 0 : boundary + 2;
  return prefix.slice(start).trim();
}

async function submitEnterUnit(text, caretOffset, eventId) {
  const projectId = state.currentProject?.id;
  if (!projectId) return;
  if (state.selectionIntentSavePromise) {
    try { await state.selectionIntentSavePromise; }
    catch { return toast('选区想法尚未保存成功，这个 Unit 还没有提交。', 'warning'); }
  }
  if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = null; }
  while (state.saving && state.savePromise) await state.savePromise;
  if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = null; }
  if (state.currentProject?.id !== projectId) return;
  const latestText = ui.editor.value;
  ui.autosaveState.textContent = '正在确认 Unit 边界…';
  try {
    const result = await callApi('finalizeUnit', { projectId, text: latestText, caretOffset, eventId });
    if (state.currentProject?.id !== projectId) return;
    state.saveRetryCount = 0;
    state.lastSavedText = latestText;
    state.dirty = ui.editor.value !== latestText;
    if (result.workbenchProject) state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
    renderAll();
    scheduleActiveDocumentPublish(0, true);
    if (state.dirty) scheduleSave();
    if (result.finalizedUnitId && !result.duplicate) toast(`${result.finalizedUnitId} 的边界已确认；尚未启动后台分析。`, 'success');
  } catch (error) {
    toast(`Unit 提交失败：${safeMessage(error)}`, 'error');
    state.dirty = true;
    scheduleSave();
  }
}

function onEditorKeydown(event) {
  if (event.isComposing || event.keyCode === 229) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault(); flushSave(); return;
  }
  if ((event.ctrlKey || event.metaKey) && ['b', 'i', 'k'].includes(event.key.toLowerCase())) {
    event.preventDefault();
    applyMarkdownCommand({ b: 'bold', i: 'italic', k: 'link' }[event.key.toLowerCase()]);
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    const start = ui.editor.selectionStart;
    ui.editor.setRangeText('  ', start, ui.editor.selectionEnd, 'end');
    onEditorInput();
    return;
  }
  if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
  const start = ui.editor.selectionStart;
  const end = ui.editor.selectionEnd;
  const before = ui.editor.value;
  const completed = completedBlockBefore(before, start);
  event.preventDefault();
  const insertion = completed ? '\n\n' : '\n';
  ui.editor.setRangeText(insertion, start, end, 'end');
  onEditorInput();
  if (!completed) return;
  const submittedText = ui.editor.value;
  const eventId = `enter-${Date.now()}-${window.crypto?.randomUUID?.() || Math.random().toString(16).slice(2)}`;
  submitEnterUnit(submittedText, start, eventId);
}

function applyMarkdownCommand(command) {
  if (!state.currentProject) return;
  const editor = ui.editor;
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const selection = editor.value.slice(start, end);
  const configs = {
    heading: { before: '## ', after: '', placeholder: '标题' },
    bold: { before: '**', after: '**', placeholder: '重点文字' },
    italic: { before: '*', after: '*', placeholder: '文字' },
    quote: { before: '> ', after: '', placeholder: '引用' },
    list: { before: '- ', after: '', placeholder: '列表项' },
    link: { before: '[', after: '](https://)', placeholder: '链接文字' },
  };
  const config = configs[command];
  if (!config) return;
  const content = selection || config.placeholder;
  editor.setRangeText(`${config.before}${content}${config.after}`, start, end, 'select');
  const selectionStart = start + config.before.length;
  editor.setSelectionRange(selectionStart, selectionStart + content.length);
  editor.focus();
  onEditorInput();
}

async function selectProject(projectId) {
  if (!projectId || projectId === state.currentProject?.id || state.projectSwitching) {
    renderProjects();
    return false;
  }
  const sequence = ++state.projectSwitchSequence;
  if (outlineEditor?.isOpen() && !(await outlineEditor.close())) return false;
  state.projectSwitching = true;
  state.selectedProjectId = projectId;
  renderProjects();
  try {
    if (!(await flushSave())) {
      state.selectedProjectId = state.currentProject?.id || '';
      return false;
    }
    const selected = state.projects.find((project) => project.id === projectId);
    if (selected?.status === 'invalid') {
      state.currentProject = null;
      state.workbenchProject = null;
      state.lastSavedText = '';
      state.dirty = false;
      state.lastCaretUnitId = '';
      ui.editor.value = '';
      return true;
    }
    const result = await callApi('selectProject', { projectId });
    if (sequence === state.projectSwitchSequence && result) {
      applyPayload(result, { forceEditor: true, markClean: true });
      return true;
    }
    return false;
  } catch (error) {
    if (sequence === state.projectSwitchSequence) {
      state.selectedProjectId = state.currentProject?.id || '';
      toast(`文稿切换失败：${safeMessage(error)}`, 'error');
    }
    return false;
  } finally {
    if (sequence === state.projectSwitchSequence) {
      state.projectSwitching = false;
      renderAll();
    }
  }
}

function resetImportedFile() {
  state.importedFile = null;
  ui.projectFileInput.value = '';
  ui.projectDropTitle.textContent = '可选：导入已有 Markdown 或 TXT';
  ui.projectDropDetail.textContent = '导入后会打开编辑器，并为已有段落建立 Unit 文件和共建画布；不会启动后台。';
}

function acceptProjectFile(file) {
  if (!file) return;
  if (!/\.(?:md|markdown|txt)$/i.test(file.name)) return toast('请选择 .md、.markdown 或 .txt 文稿。', 'warning');
  state.importedFile = file;
  ui.projectDropTitle.textContent = file.name;
  ui.projectDropDetail.textContent = `${Math.max(1, Math.round(file.size / 1024))} KB · 创建后只落盘 Unit 文件与画布，等你逐个明确准备。`;
  if (!ui.projectNameInput.value.trim()) ui.projectNameInput.value = file.name.replace(/\.(?:md|markdown|txt)$/i, '');
}

function openCreateProject() {
  resetImportedFile();
  ui.projectNameInput.value = '';
  openModal(ui.createProjectModal);
}

async function createProject() {
  const name = ui.projectNameInput.value.trim();
  if (!name) return toast('请填写项目名称。', 'warning');
  if (!(await flushSave())) return;
  let sourceText = '';
  let sourceFileName = `${name}.md`;
  if (state.importedFile) {
    sourceText = normalizeText(await state.importedFile.text());
    sourceFileName = state.importedFile.name;
  }
  closeModal(ui.createProjectModal);
  const result = await foregroundTask('正在建立文稿项目', sourceText ? '正在保存文稿，并为已有段落建立 Unit 文件与画布……' : '正在建立空白 Markdown 和工作台项目……', () => callApi('createProject', { name, sourceText, sourceFileName }));
  if (!result) return;
  applyPayload(result, { forceEditor: true, markClean: true });
  toast(sourceText ? `项目已创建，${result.initializedUnitCount || 0} 个 Unit 文件与画布已落盘；尚未启动后台。` : '空白项目已创建，可以开始写作。', 'success');
}

async function deleteCurrentProject() {
  const project = state.currentProject || state.projects.find((entry) => entry.id === state.selectedProjectId);
  if (!project?.id || !(await flushSave())) return;
  const result = await foregroundTask(
    '准备删除项目',
    '正在核对文稿、Unit、制作文件、剪辑运行目录与渲染视频……',
    () => callApi('deleteProject', { projectId: project.id }),
  );
  if (!result || result.canceled) return;
  applyPayload(result, { forceEditor: true, markClean: true });
  const name = result.deletedProjectName || project.name;
  const message = result.deletionMode === 'trash_manuscript_clean_production'
    ? `“${name}”的文稿已移入回收站，所有制作文件与渲染视频已彻底清理干净。`
    : `“${name}”及其全部制作文件与渲染视频已彻底删除干净。`;
  toast(message, 'success');
}

function openPolishSetup() {
  if (!state.currentProject?.id) return toast('请先选择一个项目', 'error');
  if (!ui.editor.value.trim()) return toast('文稿内容为空，无法润色', 'error');
  openModal(byId('polishSetupModal'));
}

async function submitPolishSetup(event) {
  event.preventDefault();
  const button = byId('startPolishButton');
  if (button.disabled) return;
  const projectId = state.currentProject?.id;
  const modal = byId('polishSetupModal');
  const referenceText = byId('polishReferenceText').value.trim();
  const referenceTitle = byId('polishReferenceTitle').value.trim();
  const instruction = byId('polishInstruction').value.trim();
  button.disabled = true;
  try {
    const files = [...byId('polishReferenceFiles').files];
    const references = await Promise.all(files.map(async (file) => ({ name: file.name, text: await file.text() })));
    if (referenceText) references.push({ name: referenceTitle || '粘贴的参考文稿', text: referenceText });
    if (references.some(({ text }) => !text.trim())) throw new Error('参考文稿文件为空。');
    if (modal.hidden || state.currentProject?.id !== projectId) return;
    closeModal(modal);
    await reviewDocument('polish', { references, instruction });
  } catch (error) {
    toast(`读取参考文稿失败：${safeMessage(error)}`, 'error');
  } finally {
    button.disabled = false;
  }
}

async function reviewDocument(mode, { references = [], instruction = '' } = {}) {
  const projectId = state.currentProject?.id;
  if (!projectId) {
    toast('请先选择一个项目', 'error');
    return;
  }
  if (ui.proofreadButton.disabled || ui.polishButton.disabled) return;
  const proofreading = mode === 'proofread';
  const label = proofreading ? '校对' : '润色';
  const text = ui.editor.value;
  if (!text.trim()) {
    toast(`文稿内容为空，无法${label}`, 'error');
    return;
  }

  const button = proofreading ? ui.proofreadButton : ui.polishButton;
  ui.proofreadButton.disabled = ui.polishButton.disabled = true;
  button.textContent = `${label}中…`;
  try {
    const payload = proofreading ? { projectId, text } : { projectId, text, references, instruction };
    const { suggestions } = await callApi(proofreading ? 'proofreadText' : 'polishText', payload);
    if (state.currentProject?.id !== projectId) return;
    if (ui.editor.value !== text) {
      toast(`正文已变化，请重新${label}。`, 'warning');
    } else if (!proofreading || suggestions.length) {
      showWritingReviewResults(label, projectId, text, suggestions, { polishing: !proofreading, hasReferences: references.length > 0 });
    } else {
      toast(`${label}完成，未发现需要修改的地方。`, 'success');
    }
  } catch (error) {
    toast(`${label}失败：${safeMessage(error)}`, 'error');
  } finally {
    button.textContent = label;
    ui.proofreadButton.disabled = ui.polishButton.disabled = false;
  }
}

async function importAudioForEditing() {
  if (!state.currentProject?.id) {
    toast('请先选择一个项目', 'error');
    return;
  }

  // 保存当前文稿
  if (!(await flushSave())) {
    toast('文稿保存失败，无法继续', 'error');
    return;
  }

  try {
    const result = await api.switchToEditingWorkbench({ projectId: state.currentProject.id,
      name: state.currentProject.name,
      sourcePath: firstText(state.workbenchProject?.sourcePath, state.currentProject.sourceFile),
      text: ui.editor.value, persisted: true });
    if (!result?.ok) throw new Error(result?.error || '无法打开剪辑工作台');
  } catch (error) { toast(`导入口播失败：${safeMessage(error)}`, 'error'); }
}

function showClipSettingsModal(audioFile) {
  // 创建模态对话框
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="clipSettingsTitle">
      <header class="modal-card__heading">
        <div>
          <p class="eyebrow">无稿剪辑参数设置</p>
          <h2 id="clipSettingsTitle">导入音频 · 剪辑参数确认</h2>
        </div>
        <button class="icon-button clip-settings-close" type="button" aria-label="关闭">×</button>
      </header>
      <div class="modal-body">
        <p class="modal-description">音频文件：${audioFile.name}</p>
        <p class="modal-description">文件大小：${(audioFile.size / 1024 / 1024).toFixed(2)} MB</p>

        <div class="clip-settings-fields">
          <label class="field">
            <span>向前延伸（毫秒）</span>
            <input type="number" id="clipHeadExtend" value="20" min="0" max="500" step="10" />
            <small>在识别到的开始时间之前多保留多少毫秒</small>
          </label>

          <label class="field">
            <span>向后延伸（毫秒）</span>
            <input type="number" id="clipTailExtend" value="20" min="0" max="500" step="10" />
            <small>在识别到的结束时间之后多保留多少毫秒</small>
          </label>
        </div>
      </div>
      <div class="modal-actions">
        <button class="button button--quiet clip-settings-cancel" type="button">取消</button>
        <button class="button button--primary clip-settings-confirm" type="button">确认并开始剪辑</button>
      </div>
    </section>
  `;

  document.body.appendChild(modal);

  // 绑定事件
  const closeBtn = modal.querySelector('.clip-settings-close');
  const cancelBtn = modal.querySelector('.clip-settings-cancel');
  const confirmBtn = modal.querySelector('.clip-settings-confirm');

  const closeModal = () => {
    modal.remove();
  };

  closeBtn.addEventListener('click', closeModal);
  cancelBtn.addEventListener('click', closeModal);

  confirmBtn.addEventListener('click', async () => {
    const headExtend = parseInt(document.getElementById('clipHeadExtend').value) || 20;
    const tailExtend = parseInt(document.getElementById('clipTailExtend').value) || 20;

    modal.remove();

    // 开始处理音频
    await processAudioImport(audioFile, { headExtend, tailExtend });
  });
}

async function processAudioImport(audioFile, clipSettings) {
  try {
    toast('正在准备音频文件...', 'info');

    // 保存配置到sessionStorage，准备跳转到剪辑工作台
    const config = {
      manuscript: {
        id: state.currentProject.id,
        title: state.currentProject.name,
        units: state.currentProject.units || [],
      },
      audioFile: {
        name: audioFile.name,
        size: audioFile.size,
        type: audioFile.type,
      },
      clipSettings: {
        mode: 'extend',
        headExtend: clipSettings.headExtend,
        tailExtend: clipSettings.tailExtend
      },
      startTime: Date.now()
    };

    sessionStorage.setItem('editing-workbench-config', JSON.stringify(config));

    // 读取音频文件为data URL
    const reader = new FileReader();
    reader.onload = (e) => {
      sessionStorage.setItem('editing-workbench-audio-data', e.target.result);

      // 通知主窗口切换到剪辑工作台
      window.writerApi.switchToEditingWorkbench().then(() => {
        toast('已切换到剪辑工作台', 'success');
      }).catch((error) => {
        toast(`切换失败：${safeMessage(error)}`, 'error');
      });
    };

    reader.onerror = () => {
      toast('音频文件读取失败', 'error');
    };

    reader.readAsDataURL(audioFile);

  } catch (error) {
    toast(`处理音频失败：${safeMessage(error)}`, 'error');
  }
}

function renderPolishComparison(container, text, suggestions) {
  let cursor = 0;
  let before = '';
  let after = '';
  suggestions.forEach(({ start, end, original, replacement }, index) => {
    const unchanged = escapeHtml(text.slice(cursor, start));
    const number = index + 1;
    before += `${unchanged}<del data-change="${number}">${escapeHtml(original)}</del>`;
    after += `${unchanged}<ins data-change="${number}">${escapeHtml(replacement)}</ins>`;
    cursor = end;
  });
  const remaining = escapeHtml(text.slice(cursor));
  container.innerHTML = `
    <section><h3>润色前全文</h3><div class="polish-comparison-text">${before}${remaining}</div></section>
    <section><h3>润色后全文</h3><div class="polish-comparison-text">${after}${remaining}</div></section>`;
}

function showWritingReviewResults(label, projectId, text, suggestions, { polishing, hasReferences }) {
  const modal = byId('writingReviewModal');
  const results = byId('writingReviewResults');
  const comparison = byId('polishComparison');
  modal.querySelector('.modal-card').classList.toggle('modal-card--polish', polishing);
  comparison.hidden = !polishing;
  comparison.replaceChildren();
  if (polishing) renderPolishComparison(comparison, text, suggestions);
  byId('writingReviewTitle').textContent = `${label}建议（${suggestions.length}）`;
  results.innerHTML = suggestions.map(({ reason, sources }, index) => `
    <article class="writing-review-result">
      ${polishing ? `<h3>修改 ${index + 1}</h3>` : ''}
      <p>原文　<span class="writing-review-preview"></span></p>
      <p>建议　<span class="writing-review-preview"></span></p>
      <p class="modal-description">${escapeHtml(reason)}</p>
      ${polishing && sources?.length ? `<ul class="polish-sources">${sources.map(({ name, section, quote, inspiration }) => `
        <li><strong>${escapeHtml(name)} · ${escapeHtml(section)}</strong>
          <blockquote>${escapeHtml(quote)}</blockquote>
          <p>借鉴思路　${escapeHtml(inspiration)}</p></li>`).join('')}</ul>` : ''}
      ${polishing && !sources?.length ? `<p class="modal-description">${hasReferences ? '无可核实的参考出处' : '本次未提供参考文稿'}</p>` : ''}
      <button class="button button--quiet" type="button">采纳</button>
    </article>`).join('') || '<p class="modal-description">本次没有润色修改。</p>';

  let currentText = text;
  const positions = suggestions.map(({ start }) => start);
  const rows = [...results.querySelectorAll('.writing-review-result')];
  const contextLength = 12;
  function renderPreview(row, index) {
    const { original, replacement } = suggestions[index];
    const start = positions[index];
    const end = start + original.length;
    const before = Array.from(currentText.slice(0, start)).slice(-contextLength).join('');
    const after = Array.from(currentText.slice(end)).slice(0, contextLength).join('');
    const prefix = `${start > before.length ? '…' : ''}${escapeHtml(before)}`;
    const suffix = `${escapeHtml(after)}${end + after.length < currentText.length ? '…' : ''}`;
    const [originalPreview, replacementPreview] = row.querySelectorAll('.writing-review-preview');
    originalPreview.innerHTML = `${prefix}<del>${escapeHtml(original)}</del>${suffix}`;
    replacementPreview.innerHTML = replacement
      ? `${prefix}<ins>${escapeHtml(replacement)}</ins>${suffix}`
      : `${prefix}${suffix} <span class="modal-description">（删除标出的原文）</span>`;
  }

  rows.forEach((row, index) => {
    renderPreview(row, index);
    const button = row.querySelector('button');
    const { original, replacement } = suggestions[index];
    button.addEventListener('click', () => {
      if (state.currentProject?.id !== projectId || ui.editor.value !== currentText) {
        closeModal(modal);
        toast(`正文已变化，请重新${label}。`, 'warning');
        return;
      }
      const start = positions[index];
      ui.editor.setRangeText(replacement, start, start + original.length, 'end');
      currentText = ui.editor.value;
      const delta = replacement.length - original.length;
      for (let next = index + 1; next < positions.length; next++) positions[next] += delta;
      onEditorInput();
      button.disabled = true;
      button.textContent = '已采纳';
      rows.forEach((otherRow, otherIndex) => {
        if (!otherRow.querySelector('button').disabled) renderPreview(otherRow, otherIndex);
      });
    });
  });
  openModal(modal);
}


function selectedCodexModel() {
  const models = state.modelSettings.codex.models;
  return models.find((model) => model.id === ui.codexModel.value) || models.find((model) => model.isDefault) || models[0] || null;
}

const REASONING_LABELS = Object.freeze({ low: '轻度', medium: '中', high: '高', xhigh: '极高', ultra: '极高（更快消耗使用额度）', max: '最大' });

function renderCodexModelDetails({ reset = false } = {}) {
  const model = selectedCodexModel();
  const selection = state.modelSettings.codex.selection;
  const efforts = array(model?.supportedReasoningEfforts);
  const wantedEffort = reset ? model?.defaultReasoningEffort : selection.reasoningEffort;
  ui.codexReasoningEffort.innerHTML = efforts.length
    ? efforts.map((entry) => `<option value="${escapeHtml(entry.id)}">${escapeHtml(REASONING_LABELS[entry.id] || entry.id)}</option>`).join('')
    : '<option value="">使用模型默认值</option>';
  ui.codexReasoningEffort.value = efforts.some((entry) => entry.id === wantedEffort) ? wantedEffort : model?.defaultReasoningEffort || efforts[0]?.id || '';
  const serverTiers = array(model?.serviceTiers).filter((entry) => entry?.id && String(entry.id).toLowerCase() !== 'standard');
  const tiers = [{ id: 'standard', name: '标准' }, ...serverTiers];
  const wantedTier = reset ? model?.defaultServiceTier || 'standard' : selection.serviceTier || model?.defaultServiceTier || 'standard';
  ui.codexServiceTier.innerHTML = tiers.map((entry) => `<option value="${escapeHtml(entry.id)}">${escapeHtml(entry.name || entry.id)}</option>`).join('');
  ui.codexServiceTier.value = tiers.some((entry) => entry.id === wantedTier) ? wantedTier : 'standard';
}

function renderSettings() {
  const { status, runtime, models, selection } = state.modelSettings.codex;
  ui.codexConnectionStatus.textContent = status.canRun ? '已连接' : status.phase === 'login_required' ? '需要登录' : status.phase === 'error' ? '连接失败' : '连接中';
  ui.codexConnectionStatus.dataset.tone = status.canRun ? 'ready' : 'error';
  ui.codexConnectionDetail.textContent = [status.message, status.version ? `Codex ${status.version}` : '', runtime.serverPid ? `服务 PID ${runtime.serverPid}` : ''].filter(Boolean).join(' · ');
  ui.loginCodexButton.hidden = !['login_required', 'error'].includes(status.phase);
  ui.codexModel.disabled = !status.canRun || !models.length;
  ui.codexReasoningEffort.disabled = ui.codexModel.disabled;
  ui.codexServiceTier.disabled = ui.codexModel.disabled;
  ui.codexModel.innerHTML = models.length ? models.map((model) => `<option value="${escapeHtml(model.id)}">${escapeHtml(model.displayName)}</option>`).join('') : '<option value="">尚未读取到可用模型</option>';
  ui.codexModel.value = models.some((model) => model.id === selection.modelId) ? selection.modelId : models.find((model) => model.isDefault)?.id || models[0]?.id || '';
  renderCodexModelDetails();
}

function openSettings() { renderSettings(); openModal(ui.settingsModal); }

async function refreshCodex() {
  const result = await foregroundTask('正在刷新 Codex', '检查本机 App Server、登录账号和可用模型……', () => callApi('refreshCodex'));
  if (result) { applyPayload(result); renderSettings(); }
}

async function loginCodex() {
  const result = await foregroundTask('正在打开 ChatGPT 登录', '完成登录后返回这里刷新连接。', () => callApi('loginCodex'));
  if (result) { applyPayload(result); renderSettings(); toast('登录页已打开，登录后点击“刷新连接”。', 'success'); }
}

async function saveSettings() {
  const payload = {
    codex: { modelId: ui.codexModel.value, reasoningEffort: ui.codexReasoningEffort.value, serviceTier: ui.codexServiceTier.value },
  };
  closeModal(ui.settingsModal);
  const result = await foregroundTask('正在保存设置', '验证 Codex 模型并安全保存图片配置……', () => callApi('saveSettings', payload));
  if (result) { applyPayload(result); toast('设置已保存。', 'success'); }
}

async function openLocalPath(localPath) {
  if (!localPath) return;
  try { await callApi('openPath', { path: localPath }); }
  catch (error) { toast(safeMessage(error), 'error'); }
}

async function openExternalUrl(url) {
  if (!/^https:\/\//i.test(String(url || ''))) return toast('只允许打开 HTTPS 资料来源。', 'warning');
  try { await callApi('openExternal', { url }); }
  catch (error) { toast(safeMessage(error), 'error'); }
}

function canvasHexId() {
  const occupied = new Set([
    ...array(state.unitCanvas.document?.nodes).map((node) => node.id),
    ...array(state.unitCanvas.document?.edges).map((edge) => edge.id),
  ]);
  do {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    var id = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  } while (occupied.has(id));
  return id;
}

function currentCanvasUnit() {
  return state.workbenchProject?.units.find((unit) => unit.id === state.unitCanvas.unitId) || null;
}

function canvasNode(nodeId) {
  return array(state.unitCanvas.document?.nodes).find((node) => node.id === nodeId) || null;
}

function canvasNodeLabel(node) {
  if (!node) return '';
  if (node.type === 'text') return firstText(node.text, '空白文字窗');
  if (node.type === 'file') return basename(node.file);
  if (node.type === 'link') return firstText(node.url, '网页链接');
  return firstText(node.label, '分组');
}

function canvasFileUrl(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/');
  return normalized ? encodeURI(`file:///${normalized.replace(/^\/+/, '')}`) : '';
}

function markCanvasDirty(message = '尚未保存') {
  state.unitCanvas.dirty = true;
  ui.unitCanvasSaveState.textContent = message;
  ui.unitCanvasDiffSummary.textContent = '保存后会分开解析“内容连线”和“位置颜色”的改动。';
  ui.saveUnitCanvasButton.disabled = false;
}

function canvasWorldPoint(clientX, clientY) {
  const rect = ui.unitCanvasViewport.getBoundingClientRect();
  const zoom = state.unitCanvas.zoom || 1;
  return {
    x: Math.round((clientX - rect.left + ui.unitCanvasViewport.scrollLeft) / zoom - state.unitCanvas.originX),
    y: Math.round((clientY - rect.top + ui.unitCanvasViewport.scrollTop) / zoom - state.unitCanvas.originY),
  };
}

function updateCanvasInspector() {
  const node = canvasNode(state.unitCanvas.selectedNodeId);
  ui.unitCanvasInspectorEmpty.hidden = Boolean(node);
  ui.unitCanvasInspector.hidden = !node;
  if (!node) return;
  const typeLabel = { text: '文字窗', file: '图片文件', link: '网页链接', group: '分组' }[node.type] || node.type;
  ui.unitCanvasInspectorType.textContent = typeLabel;
  ui.unitCanvasTextField.hidden = node.type === 'file';
  ui.unitCanvasNodeText.value = node.type === 'text' ? node.text : node.type === 'link' ? node.url : node.label || '';
  ui.unitCanvasFilePath.hidden = node.type !== 'file';
  ui.unitCanvasFilePath.textContent = node.type === 'file' ? node.file : '';
}

function canvasNodeCenter(node) {
  return {
    x: Number(node.x) + state.unitCanvas.originX + Number(node.width) / 2,
    y: Number(node.y) + state.unitCanvas.originY + Number(node.height) / 2,
  };
}

function renderCanvasEdges() {
  const nodeById = new Map(array(state.unitCanvas.document?.nodes).map((node) => [node.id, node]));
  ui.unitCanvasEdges.innerHTML = array(state.unitCanvas.document?.edges).map((edge) => {
    const from = nodeById.get(edge.fromNode);
    const to = nodeById.get(edge.toNode);
    if (!from || !to) return '';
    const a = canvasNodeCenter(from);
    const b = canvasNodeCenter(to);
    const bend = Math.max(70, Math.abs(b.x - a.x) * .35);
    const path = `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`;
    const label = firstText(edge.label);
    return `<g><path class="unit-canvas-edge" d="${path}"></path>${label ? `<text class="unit-canvas-edge-label" x="${Math.round((a.x + b.x) / 2)}" y="${Math.round((a.y + b.y) / 2) - 8}" text-anchor="middle">${escapeHtml(label)}</text>` : ''}</g>`;
  }).join('');
}

function renderCanvasNodes() {
  ui.unitCanvasNodes.innerHTML = array(state.unitCanvas.document?.nodes).map((node) => {
    const left = Math.round(Number(node.x) + state.unitCanvas.originX);
    const top = Math.round(Number(node.y) + state.unitCanvas.originY);
    const selected = node.id === state.unitCanvas.selectedNodeId ? ' is-selected' : '';
    const source = node.id === state.unitCanvas.connectFromNodeId ? ' is-connect-source' : '';
    const color = node.color === undefined ? '' : String(node.color);
    const style = `left:${left}px;top:${top}px;width:${Math.max(1, Number(node.width))}px;height:${Math.max(1, Number(node.height))}px`;
    let content = `<div class="unit-canvas-node__content">${escapeHtml(canvasNodeLabel(node))}</div>`;
    if (node.type === 'file') {
      const resolved = state.unitCanvas.resolvedFiles[node.id] || '';
      content = `${resolved ? `<img class="unit-canvas-node__image" src="${escapeHtml(canvasFileUrl(resolved))}" alt="${escapeHtml(basename(node.file))}">` : '<div class="unit-canvas-node__content">图片文件待恢复</div>'}<div class="unit-canvas-node__file-name">${escapeHtml(basename(node.file))}</div>`;
    }
    return `<article class="unit-canvas-node${selected}${source}" data-canvas-node-id="${escapeHtml(node.id)}" data-color="${escapeHtml(color)}" style="${style}" title="${escapeHtml(canvasNodeLabel(node).slice(0, 120))}">${content}</article>`;
  }).join('');
}

function renderUnitCanvas() {
  const canvas = state.unitCanvas.document || { nodes: [], edges: [] };
  ui.unitCanvasWorld.style.transform = `scale(${state.unitCanvas.zoom})`;
  ui.resetCanvasZoomButton.textContent = `${Math.round(state.unitCanvas.zoom * 100)}%`;
  ui.connectCanvasNodesButton.classList.toggle('is-active', state.unitCanvas.connectMode);
  ui.connectCanvasNodesButton.setAttribute('aria-pressed', String(state.unitCanvas.connectMode));
  ui.connectCanvasNodesButton.textContent = state.unitCanvas.connectMode
    ? (state.unitCanvas.connectFromNodeId ? '再点一个节点完成连接' : '点第一个节点')
    : '↗ 连接两个节点';
  ui.unitCanvasSummary.textContent = `${state.unitCanvas.unitId} · ${array(canvas.nodes).length} 个节点 · ${array(canvas.edges).length} 条连线`;
  renderCanvasEdges();
  renderCanvasNodes();
  updateCanvasInspector();
}

function selectCanvasNode(nodeId) {
  state.unitCanvas.selectedNodeId = nodeId || '';
  renderCanvasNodes();
  updateCanvasInspector();
}

async function closeUnitCanvas({ force = false } = {}) {
  if (!force && state.unitCanvas.dirty && !window.confirm('画布还没有保存，确定放弃这些改动吗？')) return false;
  ui.unitCanvasModal.hidden = true;
  state.unitCanvas.document = null;
  state.unitCanvas.unitId = '';
  state.unitCanvas.dirty = false;
  state.unitCanvas.drag = null;
  return true;
}

async function openUnitCanvas(unitId) {
  if (!state.currentProject?.id || !unitId) return;
  if (!ui.unitCanvasModal.hidden && state.unitCanvas.unitId !== unitId && !(await closeUnitCanvas())) return;
  try {
    const result = await callApi('getUnitCanvas', { projectId: state.currentProject.id, unitId });
    const nodes = array(result.canvas?.nodes);
    const minX = nodes.length ? Math.min(...nodes.map((node) => Number(node.x) || 0)) : 0;
    const minY = nodes.length ? Math.min(...nodes.map((node) => Number(node.y) || 0)) : 0;
    state.unitCanvas = {
      ...state.unitCanvas,
      unitId,
      canvasPath: result.canvasPath || '',
      canvasSha256: result.canvasSha256 || '',
      document: structuredClone(result.canvas || { nodes: [], edges: [] }),
      resolvedFiles: { ...(result.resolvedFiles || {}) },
      selectedNodeId: '', connectFromNodeId: '', connectMode: false,
      dirty: false, saving: false, zoom: 1,
      originX: Math.max(160, 160 - minX), originY: Math.max(160, 160 - minY), drag: null, dropWorldPoint: null,
    };
    ui.unitCanvasTitle.textContent = `${unitId} · 单元共建画布`;
    ui.unitCanvasSaveState.textContent = '尚未修改';
    ui.unitCanvasDiffSummary.textContent = '保存后会解析节点、连线与排版分别改了什么。';
    ui.saveUnitCanvasButton.disabled = true;
    ui.unitCanvasModal.hidden = false;
    renderUnitCanvas();
    requestAnimationFrame(() => {
      ui.unitCanvasViewport.scrollLeft = 40;
      ui.unitCanvasViewport.scrollTop = 40;
      ui.unitCanvasViewport.focus();
    });
  } catch (error) { toast(safeMessage(error), 'error'); }
}

function addCanvasTextNode() {
  if (!state.unitCanvas.document) return;
  const point = canvasWorldPoint(
    ui.unitCanvasViewport.getBoundingClientRect().left + ui.unitCanvasViewport.clientWidth / 2,
    ui.unitCanvasViewport.getBoundingClientRect().top + ui.unitCanvasViewport.clientHeight / 2,
  );
  const node = { id: canvasHexId(), type: 'text', x: point.x - 160, y: point.y - 100, width: 320, height: 200, color: '3', text: '新的画面想法' };
  state.unitCanvas.document.nodes.push(node);
  state.unitCanvas.selectedNodeId = node.id;
  markCanvasDirty('已新建文字窗');
  renderUnitCanvas();
  ui.unitCanvasNodeText.focus();
  ui.unitCanvasNodeText.select();
}

function deleteSelectedCanvasNode() {
  const nodeId = state.unitCanvas.selectedNodeId;
  if (!nodeId || !state.unitCanvas.document) return;
  state.unitCanvas.document.nodes = state.unitCanvas.document.nodes.filter((node) => node.id !== nodeId);
  state.unitCanvas.document.edges = state.unitCanvas.document.edges.filter((edge) => edge.fromNode !== nodeId && edge.toNode !== nodeId);
  state.unitCanvas.selectedNodeId = '';
  if (state.unitCanvas.connectFromNodeId === nodeId) state.unitCanvas.connectFromNodeId = '';
  markCanvasDirty('已删除节点');
  renderUnitCanvas();
}

function setSelectedCanvasColor(color) {
  const node = canvasNode(state.unitCanvas.selectedNodeId);
  if (!node) return toast('请先选择一个节点。', 'warning');
  if (color) node.color = color;
  else delete node.color;
  markCanvasDirty('已修改节点颜色');
  renderUnitCanvas();
}

function toggleCanvasConnectMode() {
  state.unitCanvas.connectMode = !state.unitCanvas.connectMode;
  state.unitCanvas.connectFromNodeId = '';
  renderUnitCanvas();
}

function connectCanvasNode(nodeId) {
  if (!state.unitCanvas.connectMode) return false;
  if (!state.unitCanvas.connectFromNodeId) {
    state.unitCanvas.connectFromNodeId = nodeId;
    renderUnitCanvas();
    return true;
  }
  const fromNode = state.unitCanvas.connectFromNodeId;
  if (fromNode !== nodeId) {
    state.unitCanvas.document.edges.push({
      id: canvasHexId(), fromNode, fromSide: 'right', fromEnd: 'none', toNode: nodeId, toSide: 'left', toEnd: 'arrow', label: '用户连接',
    });
    markCanvasDirty('已新增节点连线');
  }
  state.unitCanvas.connectMode = false;
  state.unitCanvas.connectFromNodeId = '';
  renderUnitCanvas();
  return true;
}

async function importCanvasImages(filePaths, point = null) {
  if (!filePaths?.length || !state.unitCanvas.document) return;
  try {
    const result = await callApi('importUnitCanvasFiles', { projectId: state.currentProject?.id, unitId: state.unitCanvas.unitId, filePaths });
    const start = point || state.unitCanvas.dropWorldPoint || { x: 80, y: 80 };
    for (const [index, file] of array(result.files).entries()) {
      const node = {
        id: canvasHexId(), type: 'file', x: Math.round(start.x + index * 34), y: Math.round(start.y + index * 34),
        width: 400, height: 300, color: '5', file: file.file,
      };
      state.unitCanvas.document.nodes.push(node);
      state.unitCanvas.resolvedFiles[node.id] = file.path;
      state.unitCanvas.selectedNodeId = node.id;
    }
    if (result.files?.length) {
      markCanvasDirty(`已放入 ${result.files.length} 张图片`);
      renderUnitCanvas();
    }
  } catch (error) { toast(safeMessage(error), 'error'); }
  finally { ui.unitCanvasFileInput.value = ''; state.unitCanvas.dropWorldPoint = null; }
}

async function saveCurrentUnitCanvas() {
  if (!state.unitCanvas.document || state.unitCanvas.saving) return;
  state.unitCanvas.saving = true;
  ui.saveUnitCanvasButton.disabled = true;
  ui.unitCanvasSaveState.textContent = '正在保存并解析改动……';
  try {
    const result = await callApi('saveUnitCanvas', {
      projectId: state.currentProject?.id,
      unitId: state.unitCanvas.unitId,
      expectedCanvasSha256: state.unitCanvas.canvasSha256,
      canvas: state.unitCanvas.document,
    });
    if (result.workbenchProject) state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
    const refreshed = result.canvas || await callApi('getUnitCanvas', { projectId: state.currentProject?.id, unitId: state.unitCanvas.unitId });
    state.unitCanvas.canvasSha256 = refreshed.canvasSha256 || result.canvasSha256 || '';
    state.unitCanvas.document = structuredClone(refreshed.canvas || state.unitCanvas.document);
    state.unitCanvas.resolvedFiles = { ...(refreshed.resolvedFiles || state.unitCanvas.resolvedFiles) };
    state.unitCanvas.dirty = false;
    ui.unitCanvasSaveState.textContent = result.semanticChanged ? '已保存，正在按新内容更新单元' : '已保存';
    ui.unitCanvasDiffSummary.textContent = result.summary || '画布内容没有变化';
    renderUnitCanvas();
    renderSidebar();
    toast(result.semanticChanged ? '画布内容已应用，当前 Unit 已进入更新任务。' : '画布排版已保存，不会重新运行内容分析。', 'success');
  } catch (error) {
    ui.unitCanvasSaveState.textContent = '保存失败';
    ui.saveUnitCanvasButton.disabled = false;
    toast(safeMessage(error), 'error');
  } finally { state.unitCanvas.saving = false; }
}

const CANVAS_SIDES = Object.freeze(['top', 'right', 'bottom', 'left']);
const CANVAS_MIN_ZOOM = .24;
const CANVAS_MAX_ZOOM = 2.4;

function canvasIsOpen() {
  return Boolean(ui.unitCanvasModal && !ui.unitCanvasModal.hidden && state.unitCanvas.document);
}

function canvasSnapshot() {
  return {
    document: structuredClone(state.unitCanvas.document || { nodes: [], edges: [] }),
    resolvedFiles: { ...(state.unitCanvas.resolvedFiles || {}) },
  };
}

function updateCanvasHistoryButtons() {
  if (ui.undoCanvasButton) ui.undoCanvasButton.disabled = !state.unitCanvas.history.length;
  if (ui.redoCanvasButton) ui.redoCanvasButton.disabled = !state.unitCanvas.future.length;
}

function recordCanvasHistory(snapshot = canvasSnapshot()) {
  state.unitCanvas.history.push(snapshot);
  if (state.unitCanvas.history.length > 80) state.unitCanvas.history.shift();
  state.unitCanvas.future = [];
  updateCanvasHistoryButtons();
}

function renderCanvasSkillPanel() {
  if (!ui.unitCanvasSkillPanel) return;
  ui.unitCanvasSkillPanel.hidden = !state.unitCanvas.skillPanelOpen;
  if (!state.unitCanvas.skillPanelOpen) return;
  if (document.activeElement !== ui.canvasSkillSearchInput) ui.canvasSkillSearchInput.value = state.unitCanvas.skillSearch || '';
  if (state.unitCanvas.atomicSkillsLoading) {
    ui.unitCanvasSkillList.innerHTML = '<div class="unit-canvas-skill-list__empty">正在读取原子技能和参考视频…</div>';
    return;
  }
  if (state.unitCanvas.atomicSkillError) {
    ui.unitCanvasSkillList.innerHTML = `<div class="unit-canvas-skill-list__empty">${escapeHtml(state.unitCanvas.atomicSkillError)}</div>`;
    return;
  }
  const query = normalizeText(state.unitCanvas.skillSearch).trim().toLocaleLowerCase('zh-CN');
  const skills = array(state.unitCanvas.atomicSkills).filter((skill) => !query || `${skill.title}\n${skill.category}\n${skill.description}\n${skill.relativePath}`.toLocaleLowerCase('zh-CN').includes(query));
  ui.unitCanvasSkillList.innerHTML = skills.length ? skills.map((skill) => {
    const reference = array(skill.references)[0];
    return `<article class="unit-canvas-skill-card" data-skill-id="${escapeHtml(skill.id)}">
      <div class="unit-canvas-skill-card__preview">${reference?.url ? `<video class="canvas-interactive" controls muted playsinline preload="metadata" src="${escapeHtml(reference.url)}"></video>` : '<span>暂无参考视频</span>'}</div>
      <div class="unit-canvas-skill-card__body"><span>${escapeHtml(skill.category || '未分类')}</span><strong>${escapeHtml(skill.title)}</strong><p>${escapeHtml(skill.description || '按技能内的正式规则、模板与案例制作。')}</p><small>${array(skill.references).length} 个参考视频</small></div>
      <button class="button button--primary" type="button" data-add-skill-component="${escapeHtml(skill.id)}">放入画布</button>
    </article>`;
  }).join('') : '<div class="unit-canvas-skill-list__empty">没有找到匹配的原子化技能。</div>';
}

async function loadCanvasAtomicSkills(refresh = false) {
  if (state.unitCanvas.atomicSkillsLoading) return;
  if (state.unitCanvas.atomicSkills.length && !refresh) return;
  state.unitCanvas.atomicSkillsLoading = true;
  state.unitCanvas.atomicSkillError = '';
  renderCanvasSkillPanel();
  renderSelectionIntentSkillPicker();
  try {
    const result = await callApi('listAtomicSkills', { refresh });
    state.unitCanvas.atomicSkills = array(result.skills).map((skill) => ({
      ...skill,
      id: String(skill.id || ''),
      legacyId: String(skill.legacyId || ''),
      title: firstText(skill.title, skill.manifestName, '未命名技能'),
      description: firstText(skill.description),
      category: firstText(skill.category),
      breadcrumbs: array(skill.breadcrumbs),
      relativePath: firstText(skill.relativePath),
      references: array(skill.references).filter((reference) => reference.id),
    })).sort((left, right) => `${left.category}/${left.title}`.localeCompare(`${right.category}/${right.title}`, 'zh-CN'));
  } catch (error) {
    state.unitCanvas.atomicSkillError = `技能目录暂时不可读取：${safeMessage(error)}`;
  } finally {
    state.unitCanvas.atomicSkillsLoading = false;
    renderCanvasSkillPanel();
    renderSelectionIntentSkillPicker();
    renderCanvasNodes();
    updateCanvasInspector();
  }
}

function primeCanvasInputHistory(key) {
  if (state.unitCanvas.inputHistoryActive === key) return;
  state.unitCanvas.inputHistoryActive = key;
  state.unitCanvas.inputHistorySnapshot = canvasSnapshot();
  state.unitCanvas.inputHistoryRecorded = false;
}

function recordCanvasInputHistory() {
  if (state.unitCanvas.inputHistoryRecorded) return;
  recordCanvasHistory(state.unitCanvas.inputHistorySnapshot || canvasSnapshot());
  state.unitCanvas.inputHistoryRecorded = true;
}

function finishCanvasInputHistory(key = '') {
  if (key && state.unitCanvas.inputHistoryActive !== key) return;
  state.unitCanvas.inputHistoryActive = false;
  state.unitCanvas.inputHistorySnapshot = null;
  state.unitCanvas.inputHistoryRecorded = false;
}

function refreshCanvasNodeFrame(node) {
  const element = ui.unitCanvasNodes.querySelector(`[data-canvas-node-id="${node.id}"]`);
  const frame = element?.querySelector('.unit-canvas-node__frame');
  if (!frame) return;
  frame.innerHTML = canvasNodeBodyMarkup(node);
  element.title = canvasNodeLabel(node).slice(0, 140);
}

function startCanvasNodeEditing(nodeId) {
  const node = canvasNode(nodeId);
  if (!node || node.type === 'file' || canvasSkillData(node)) return false;
  state.unitCanvas.editingNodeId = node.id;
  state.unitCanvas.colorMenuNodeId = '';
  state.unitCanvas.selectedNodeIds = new Set([node.id]);
  state.unitCanvas.selectedNodeId = node.id;
  state.unitCanvas.selectedEdgeId = '';
  renderCanvasNodes();
  updateCanvasInspector();
  window.requestAnimationFrame(() => {
    const editor = ui.unitCanvasNodes.querySelector(`[data-canvas-inline-editor="${node.id}"]`);
    editor?.focus();
    editor?.select();
  });
  return true;
}

function finishCanvasNodeEditing(nodeId = '') {
  if (nodeId && state.unitCanvas.editingNodeId !== nodeId) return;
  const editingNodeId = state.unitCanvas.editingNodeId;
  state.unitCanvas.editingNodeId = '';
  finishCanvasInputHistory(editingNodeId ? `inline:${editingNodeId}` : '');
  if (editingNodeId) renderCanvasNodes();
}

function canvasMoveIdsForSelection() {
  const ids = new Set(state.unitCanvas.selectedNodeIds || []);
  for (const node of canvasSelectedNodes()) {
    if (node.type === 'group') for (const childId of canvasContainedNodeIds(node)) ids.add(childId);
  }
  return ids;
}

function applyCanvasSelectionPreview() {
  const selected = state.unitCanvas.selectedNodeIds || new Set();
  for (const element of ui.unitCanvasNodes.querySelectorAll('[data-canvas-node-id]')) {
    const isSelected = selected.has(element.dataset.canvasNodeId);
    element.classList.toggle('is-selected', isSelected);
    element.classList.toggle('is-primary', isSelected && element.dataset.canvasNodeId === state.unitCanvas.selectedNodeId);
  }
}

function setCanvasConnectTarget(nodeId) {
  for (const element of ui.unitCanvasNodes.querySelectorAll('.is-connect-target')) element.classList.remove('is-connect-target');
  if (!nodeId) return;
  ui.unitCanvasNodes.querySelector(`[data-canvas-node-id="${nodeId}"]`)?.classList.add('is-connect-target');
}

function canvasNodeMinimumSize(node) {
  if (canvasSkillData(node)) return { width: 420, height: 300 };
  if (node.type === 'group') return { width: 200, height: 130 };
  if (node.type === 'file' && canvasFileKind(node, state.unitCanvas.resolvedFiles[node.id]) === 'video') return { width: 240, height: 150 };
  if (node.type === 'file' && canvasFileKind(node, state.unitCanvas.resolvedFiles[node.id]) === 'audio') return { width: 260, height: 110 };
  return { width: 150, height: 80 };
}

function beginCanvasNodeDrag(event, nodeId) {
  const toggle = event.shiftKey || event.ctrlKey || event.metaKey;
  const selected = state.unitCanvas.selectedNodeIds || new Set();
  if (toggle) {
    selectCanvasNode(nodeId, { toggle: true });
    if (!state.unitCanvas.selectedNodeIds.has(nodeId)) return;
  } else if (!selected.has(nodeId)) {
    selectCanvasNode(nodeId);
  } else if (state.unitCanvas.selectedNodeId !== nodeId) {
    state.unitCanvas.selectedNodeId = nodeId;
    renderCanvasNodes();
    updateCanvasInspector();
  }
  const moveIds = canvasMoveIdsForSelection();
  const startNodes = new Map([...moveIds].map((id) => {
    const node = canvasNode(id);
    return [id, { x: Number(node?.x) || 0, y: Number(node?.y) || 0 }];
  }).filter(([, value]) => value));
  state.unitCanvas.pointer = {
    type: 'drag',
    pointerId: event.pointerId,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startNodes,
    snapshot: canvasSnapshot(),
    moved: false,
    historyRecorded: false,
  };
  ui.unitCanvasViewport.classList.add('is-moving-node');
}

function beginCanvasResize(event, nodeId, handle) {
  const node = canvasNode(nodeId);
  if (!node) return;
  if (state.unitCanvas.selectedNodeIds?.size !== 1 || !state.unitCanvas.selectedNodeIds.has(nodeId)) selectCanvasNode(nodeId);
  state.unitCanvas.pointer = {
    type: 'resize',
    pointerId: event.pointerId,
    nodeId,
    handle,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startRect: { x: Number(node.x), y: Number(node.y), width: Number(node.width), height: Number(node.height) },
    snapshot: canvasSnapshot(),
    moved: false,
    historyRecorded: false,
  };
  ui.unitCanvasViewport.classList.add('is-resizing-node');
}

function beginCanvasConnection(event, nodeId, side) {
  const node = canvasNode(nodeId);
  if (!node) return;
  selectCanvasNode(nodeId);
  state.unitCanvas.connectMode = false;
  state.unitCanvas.connectFromNodeId = nodeId;
  state.unitCanvas.connectFromSide = side;
  state.unitCanvas.pointer = {
    type: 'connect',
    pointerId: event.pointerId,
    fromNodeId: nodeId,
    fromSide: side,
    currentWorld: canvasWorldPoint(event.clientX, event.clientY),
    targetNodeId: '',
    toSide: '',
  };
  renderCanvasNodes();
  renderCanvasEdges();
}

function beginCanvasPan(event) {
  state.unitCanvas.pointer = {
    type: 'pan',
    pointerId: event.pointerId,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startPanX: state.unitCanvas.panX,
    startPanY: state.unitCanvas.panY,
  };
  ui.unitCanvasViewport.classList.add('is-panning');
}

function renderCanvasMarquee(pointer) {
  const left = Math.min(pointer.startWorld.x, pointer.currentWorld.x);
  const top = Math.min(pointer.startWorld.y, pointer.currentWorld.y);
  const right = Math.max(pointer.startWorld.x, pointer.currentWorld.x);
  const bottom = Math.max(pointer.startWorld.y, pointer.currentWorld.y);
  ui.unitCanvasMarquee.hidden = false;
  ui.unitCanvasMarquee.style.left = `${left + state.unitCanvas.originX}px`;
  ui.unitCanvasMarquee.style.top = `${top + state.unitCanvas.originY}px`;
  ui.unitCanvasMarquee.style.width = `${Math.max(1, right - left)}px`;
  ui.unitCanvasMarquee.style.height = `${Math.max(1, bottom - top)}px`;
  const selected = new Set(pointer.baseSelection);
  for (const node of array(state.unitCanvas.document?.nodes)) {
    const rect = canvasNodeRect(node);
    if (rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom) selected.add(node.id);
  }
  state.unitCanvas.selectedNodeIds = selected;
  state.unitCanvas.selectedNodeId = [...selected][0] || '';
  state.unitCanvas.selectedEdgeId = '';
  applyCanvasSelectionPreview();
}

function beginCanvasMarquee(event) {
  const additive = event.shiftKey || event.ctrlKey || event.metaKey;
  const baseSelection = additive ? new Set(state.unitCanvas.selectedNodeIds || []) : new Set();
  if (!additive) clearCanvasSelection();
  const startWorld = canvasWorldPoint(event.clientX, event.clientY);
  state.unitCanvas.pointer = {
    type: 'marquee',
    pointerId: event.pointerId,
    startWorld,
    currentWorld: startWorld,
    baseSelection,
  };
  renderCanvasMarquee(state.unitCanvas.pointer);
}

function ensurePointerHistory(pointer, message) {
  if (pointer.historyRecorded) return;
  recordCanvasHistory(pointer.snapshot);
  pointer.historyRecorded = true;
  markCanvasDirty(message);
}

function moveCanvasNodes(pointer, event) {
  const deltaX = (event.clientX - pointer.startClientX) / state.unitCanvas.zoom;
  const deltaY = (event.clientY - pointer.startClientY) / state.unitCanvas.zoom;
  if (!pointer.moved && Math.hypot(deltaX, deltaY) < 2) return;
  pointer.moved = true;
  ensurePointerHistory(pointer, `已移动 ${pointer.startNodes.size} 个节点`);
  for (const [nodeId, start] of pointer.startNodes) {
    const node = canvasNode(nodeId);
    if (!node) continue;
    node.x = Math.round(start.x + deltaX);
    node.y = Math.round(start.y + deltaY);
    updateCanvasNodeElement(node);
  }
  scheduleCanvasEdgeRender();
}

function resizeCanvasNode(pointer, event) {
  const node = canvasNode(pointer.nodeId);
  if (!node) return;
  const deltaX = (event.clientX - pointer.startClientX) / state.unitCanvas.zoom;
  const deltaY = (event.clientY - pointer.startClientY) / state.unitCanvas.zoom;
  if (!pointer.moved && Math.hypot(deltaX, deltaY) < 2) return;
  pointer.moved = true;
  ensurePointerHistory(pointer, '已调整节点尺寸');
  const minimum = canvasNodeMinimumSize(node);
  const start = pointer.startRect;
  let x = start.x;
  let y = start.y;
  let width = start.width;
  let height = start.height;
  if (pointer.handle.includes('e')) width = Math.max(minimum.width, start.width + deltaX);
  if (pointer.handle.includes('s')) height = Math.max(minimum.height, start.height + deltaY);
  if (pointer.handle.includes('w')) {
    width = Math.max(minimum.width, start.width - deltaX);
    x = start.x + start.width - width;
  }
  if (pointer.handle.includes('n')) {
    height = Math.max(minimum.height, start.height - deltaY);
    y = start.y + start.height - height;
  }
  node.x = Math.round(x);
  node.y = Math.round(y);
  node.width = Math.round(width);
  node.height = Math.round(height);
  updateCanvasNodeElement(node);
  scheduleCanvasEdgeRender();
}

function updateCanvasConnection(pointer, event) {
  pointer.currentWorld = canvasWorldPoint(event.clientX, event.clientY);
  const targetElement = canvasNodeElementAtPoint(event.clientX, event.clientY);
  const targetNodeId = targetElement?.dataset.canvasNodeId || '';
  const targetNode = targetNodeId && targetNodeId !== pointer.fromNodeId ? canvasNode(targetNodeId) : null;
  const port = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-canvas-port]');
  pointer.targetNodeId = targetNode?.id || '';
  pointer.toSide = targetNode
    ? (CANVAS_SIDES.includes(port?.dataset.canvasPort) ? port.dataset.canvasPort : canvasNearestSide(targetNode, pointer.currentWorld))
    : '';
  setCanvasConnectTarget(pointer.targetNodeId);
  scheduleCanvasEdgeRender();
}

function handleCanvasPointerMove(event) {
  if (!canvasIsOpen()) return;
  const rect = ui.unitCanvasViewport.getBoundingClientRect();
  if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
    state.unitCanvas.lastPointerWorld = canvasWorldPoint(event.clientX, event.clientY);
  }
  const pointer = state.unitCanvas.pointer;
  if (!pointer || (pointer.pointerId !== undefined && event.pointerId !== pointer.pointerId)) return;
  if (pointer.type === 'pan') {
    state.unitCanvas.panX = pointer.startPanX + event.clientX - pointer.startClientX;
    state.unitCanvas.panY = pointer.startPanY + event.clientY - pointer.startClientY;
    updateCanvasTransform();
  } else if (pointer.type === 'drag') moveCanvasNodes(pointer, event);
  else if (pointer.type === 'resize') resizeCanvasNode(pointer, event);
  else if (pointer.type === 'connect') updateCanvasConnection(pointer, event);
  else if (pointer.type === 'marquee') {
    pointer.currentWorld = canvasWorldPoint(event.clientX, event.clientY);
    renderCanvasMarquee(pointer);
  }
  event.preventDefault();
}

function finishCanvasPointer(event) {
  const pointer = state.unitCanvas.pointer;
  if (!pointer || (pointer.pointerId !== undefined && event.pointerId !== pointer.pointerId)) return;
  state.unitCanvas.pointer = null;
  ui.unitCanvasViewport.classList.remove('is-panning', 'is-moving-node', 'is-resizing-node');
  setCanvasConnectTarget('');
  if (pointer.type === 'connect') {
    state.unitCanvas.connectFromNodeId = '';
    state.unitCanvas.connectFromSide = 'right';
    if (pointer.targetNodeId) createCanvasConnection(pointer.fromNodeId, pointer.fromSide, pointer.targetNodeId, pointer.toSide);
    else renderUnitCanvas();
  } else if (pointer.type === 'marquee') {
    ui.unitCanvasMarquee.hidden = true;
    renderUnitCanvas();
  } else if (pointer.type === 'drag' || pointer.type === 'resize') {
    if (pointer.moved) ensureCanvasWorldContains(pointer.type === 'drag'
      ? [...pointer.startNodes.keys()].map(canvasNode).filter(Boolean)
      : canvasNode(pointer.nodeId));
    renderUnitCanvas();
  }
}

function cancelCanvasPointer() {
  if (!state.unitCanvas.pointer) return false;
  state.unitCanvas.pointer = null;
  ui.unitCanvasViewport.classList.remove('is-panning', 'is-moving-node', 'is-resizing-node');
  ui.unitCanvasMarquee.hidden = true;
  setCanvasConnectTarget('');
  renderUnitCanvas();
  return true;
}

function nudgeCanvasSelection(deltaX, deltaY) {
  const ids = canvasMoveIdsForSelection();
  if (!ids.size) return false;
  recordCanvasHistory();
  const nodes = [];
  for (const nodeId of ids) {
    const node = canvasNode(nodeId);
    if (!node) continue;
    node.x = Math.round(Number(node.x) + deltaX);
    node.y = Math.round(Number(node.y) + deltaY);
    nodes.push(node);
  }
  ensureCanvasWorldContains(nodes);
  markCanvasDirty(`已移动 ${nodes.length} 个节点`);
  renderUnitCanvas();
  return true;
}

function handleCanvasEscape() {
  if (!canvasIsOpen()) return false;
  if (cancelCanvasPointer()) return true;
  if (state.unitCanvas.editingNodeId) {
    finishCanvasNodeEditing();
    return true;
  }
  if (state.unitCanvas.colorMenuNodeId) {
    state.unitCanvas.colorMenuNodeId = '';
    renderCanvasNodes();
    return true;
  }
  if (state.unitCanvas.skillPanelOpen) {
    state.unitCanvas.skillPanelOpen = false;
    renderCanvasSkillPanel();
    return true;
  }
  if (state.unitCanvas.connectMode || state.unitCanvas.connectFromNodeId) {
    state.unitCanvas.connectMode = false;
    state.unitCanvas.connectFromNodeId = '';
    renderUnitCanvas();
    return true;
  }
  if ((state.unitCanvas.selectedNodeIds?.size || 0) || state.unitCanvas.selectedEdgeId) {
    clearCanvasSelection();
    return true;
  }
  return false;
}

function handleCanvasKeydown(event) {
  if (!canvasIsOpen()) return;
  const editable = canvasInputTarget(event.target);
  if (event.key === ' ' && !editable) {
    state.unitCanvas.spacePressed = true;
    updateCanvasTransform();
    event.preventDefault();
    return;
  }
  if (editable) return;
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (command && key === 's') {
    event.preventDefault();
    saveCurrentUnitCanvas();
  } else if (command && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) redoUnitCanvas();
    else undoUnitCanvas();
  } else if (command && key === 'y') {
    event.preventDefault();
    redoUnitCanvas();
  } else if (command && key === 'a') {
    event.preventDefault();
    state.unitCanvas.selectedNodeIds = new Set(array(state.unitCanvas.document?.nodes).map((node) => node.id));
    state.unitCanvas.selectedNodeId = [...state.unitCanvas.selectedNodeIds][0] || '';
    state.unitCanvas.selectedEdgeId = '';
    renderUnitCanvas();
  } else if (command && key === 'd') {
    event.preventDefault();
    duplicateSelectedCanvasNodes();
  } else if (['delete', 'backspace'].includes(key)) {
    event.preventDefault();
    deleteSelectedCanvasNode();
  } else if (event.key === 'Enter' || event.key === 'F2') {
    if (state.unitCanvas.selectedNodeId) {
      event.preventDefault();
      startCanvasNodeEditing(state.unitCanvas.selectedNodeId);
    }
  } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    const amount = event.shiftKey ? 10 : 1;
    const deltas = { ArrowLeft: [-amount, 0], ArrowRight: [amount, 0], ArrowUp: [0, -amount], ArrowDown: [0, amount] };
    if (nudgeCanvasSelection(...deltas[event.key])) event.preventDefault();
  } else if (!command && !event.altKey && key === 'v') setCanvasTool('select');
  else if (!command && !event.altKey && key === 'h') setCanvasTool('hand');
  else if (!command && !event.altKey && key === 't') addCanvasTextNode();
  else if (!command && !event.altKey && key === 'g') addCanvasGroupNode();
  else if (!command && !event.altKey && ['+', '='].includes(event.key)) setCanvasZoom(state.unitCanvas.zoom * 1.12);
  else if (!command && !event.altKey && event.key === '-') setCanvasZoom(state.unitCanvas.zoom / 1.12);
  else if (!command && !event.altKey && event.key === '0') fitUnitCanvas();
}

function updateCanvasInspectorValue() {
  const node = canvasNode(state.unitCanvas.selectedNodeId);
  if (node) {
    recordCanvasInputHistory();
    if (node.type === 'text') node.text = ui.unitCanvasNodeText.value;
    else if (node.type === 'link') node.url = ui.unitCanvasNodeText.value;
    else if (node.type === 'group') node.label = ui.unitCanvasNodeText.value;
    markCanvasDirty('已修改节点内容');
    refreshCanvasNodeFrame(node);
    return;
  }
  const edge = array(state.unitCanvas.document?.edges).find((entry) => entry.id === state.unitCanvas.selectedEdgeId);
  if (!edge) return;
  recordCanvasInputHistory();
  edge.label = ui.unitCanvasEdgeLabel.value;
  markCanvasDirty('已修改连线标签');
  renderCanvasEdges();
}

function bindUnitCanvasEvents() {
  ui.closeUnitCanvasButton.addEventListener('click', () => closeUnitCanvas());
  ui.canvasSelectToolButton.addEventListener('click', () => setCanvasTool('select'));
  ui.canvasHandToolButton.addEventListener('click', () => setCanvasTool('hand'));
  ui.addCanvasTextNodeButton.addEventListener('click', () => addCanvasTextNode());
  ui.addCanvasGroupNodeButton.addEventListener('click', () => addCanvasGroupNode());
  ui.addCanvasLinkNodeButton.addEventListener('click', () => addCanvasLinkNode());
  ui.addCanvasSkillNodeButton.addEventListener('click', () => {
    state.unitCanvas.skillPanelOpen = true;
    renderCanvasSkillPanel();
    loadCanvasAtomicSkills().catch(() => {});
    window.requestAnimationFrame(() => ui.canvasSkillSearchInput.focus());
  });
  ui.closeCanvasSkillPanelButton.addEventListener('click', () => {
    state.unitCanvas.skillPanelOpen = false;
    renderCanvasSkillPanel();
  });
  ui.canvasSkillSearchInput.addEventListener('input', () => {
    state.unitCanvas.skillSearch = ui.canvasSkillSearchInput.value;
    renderCanvasSkillPanel();
  });
  ui.unitCanvasSkillList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-add-skill-component]');
    if (!button) return;
    addCanvasSkillNode(button.dataset.addSkillComponent);
    state.unitCanvas.skillPanelOpen = false;
    renderCanvasSkillPanel();
  });
  ui.connectCanvasNodesButton.addEventListener('click', toggleCanvasConnectMode);
  ui.importCanvasImageButton.addEventListener('click', () => ui.unitCanvasFileInput.click());
  ui.unitCanvasFileInput.addEventListener('change', () => importCanvasImages(droppedFilePaths(ui.unitCanvasFileInput.files)));
  ui.unitCanvasColorPicker.addEventListener('click', (event) => {
    const button = event.target.closest('[data-canvas-color]');
    if (button) setSelectedCanvasColor(button.dataset.canvasColor);
  });
  ui.undoCanvasButton.addEventListener('click', undoUnitCanvas);
  ui.redoCanvasButton.addEventListener('click', redoUnitCanvas);
  ui.fitCanvasButton.addEventListener('click', fitUnitCanvas);
  ui.zoomOutCanvasButton.addEventListener('click', () => setCanvasZoom(state.unitCanvas.zoom / 1.12));
  ui.zoomInCanvasButton.addEventListener('click', () => setCanvasZoom(state.unitCanvas.zoom * 1.12));
  ui.resetCanvasZoomButton.addEventListener('click', () => setCanvasZoom(1));
  ui.deleteCanvasNodeButton.addEventListener('click', deleteSelectedCanvasNode);
  ui.saveUnitCanvasButton.addEventListener('click', saveCurrentUnitCanvas);
  ui.openUnitCanvasFolderButton.addEventListener('click', () => {
    const folder = String(state.unitCanvas.canvasPath || '').replace(/[\\/][^\\/]+$/, '');
    if (folder) openLocalPath(folder);
  });

  ui.unitCanvasNodeText.addEventListener('focus', () => {
    if (state.unitCanvas.selectedNodeId) primeCanvasInputHistory(`inspector-node:${state.unitCanvas.selectedNodeId}`);
  });
  ui.unitCanvasNodeText.addEventListener('input', updateCanvasInspectorValue);
  ui.unitCanvasNodeText.addEventListener('blur', () => finishCanvasInputHistory());
  ui.unitCanvasEdgeLabel.addEventListener('focus', () => {
    if (state.unitCanvas.selectedEdgeId) primeCanvasInputHistory(`inspector-edge:${state.unitCanvas.selectedEdgeId}`);
  });
  ui.unitCanvasEdgeLabel.addEventListener('input', updateCanvasInspectorValue);
  ui.unitCanvasEdgeLabel.addEventListener('blur', () => finishCanvasInputHistory());

  ui.unitCanvasNodes.addEventListener('pointerdown', (event) => {
    const nodeElement = event.target.closest('[data-canvas-node-id]');
    if (!nodeElement || event.button !== 0) return;
    const nodeId = nodeElement.dataset.canvasNodeId;
    const port = event.target.closest('[data-canvas-port]');
    const resize = event.target.closest('[data-canvas-resize]');
    if (port) beginCanvasConnection(event, nodeId, port.dataset.canvasPort);
    else if (resize) beginCanvasResize(event, nodeId, resize.dataset.canvasResize);
    else if (canvasInputTarget(event.target)) return;
    else if (connectCanvasNode(nodeId)) return;
    else beginCanvasNodeDrag(event, nodeId);
    event.preventDefault();
    event.stopPropagation();
  });
  ui.unitCanvasNodes.addEventListener('click', (event) => {
    const nodeElement = event.target.closest('[data-canvas-node-id]');
    const nodeId = nodeElement?.dataset.canvasNodeId || '';
    const action = event.target.closest('[data-canvas-node-action]');
    const color = event.target.closest('[data-canvas-node-color]');
    const reference = event.target.closest('[data-select-skill-reference]');
    const openFile = event.target.closest('[data-canvas-open-file]');
    const openLink = event.target.closest('[data-canvas-open-link]');
    if (color) {
      event.stopPropagation();
      selectCanvasNode(nodeId);
      setSelectedCanvasColor(color.dataset.canvasNodeColor);
    } else if (reference) {
      event.stopPropagation();
      setCanvasSkillReference(nodeId, reference.dataset.selectSkillReference);
    } else if (openFile) {
      event.stopPropagation();
      openLocalPath(openFile.dataset.canvasOpenFile);
    } else if (openLink) {
      event.stopPropagation();
      openExternalUrl(openLink.dataset.canvasOpenLink);
    } else if (action) {
      event.stopPropagation();
      selectCanvasNode(nodeId);
      const command = action.dataset.canvasNodeAction;
      if (command === 'delete') deleteSelectedCanvasNode();
      else if (command === 'duplicate') duplicateSelectedCanvasNodes();
      else if (command === 'edit') startCanvasNodeEditing(nodeId);
      else if (command === 'color') {
        state.unitCanvas.colorMenuNodeId = state.unitCanvas.colorMenuNodeId === nodeId ? '' : nodeId;
        renderCanvasNodes();
      } else if (command === 'connect') {
        state.unitCanvas.connectMode = true;
        state.unitCanvas.connectFromNodeId = nodeId;
        state.unitCanvas.connectFromSide = 'right';
        renderUnitCanvas();
      }
    }
  });
  ui.unitCanvasNodes.addEventListener('dblclick', (event) => {
    if (canvasInputTarget(event.target)) return;
    const nodeId = event.target.closest('[data-canvas-node-id]')?.dataset.canvasNodeId;
    if (nodeId) startCanvasNodeEditing(nodeId);
  });
  ui.unitCanvasNodes.addEventListener('focusin', (event) => {
    const editor = event.target.closest('[data-canvas-inline-editor]');
    if (editor) primeCanvasInputHistory(`inline:${editor.dataset.canvasInlineEditor}`);
  });
  ui.unitCanvasNodes.addEventListener('input', (event) => {
    const editor = event.target.closest('[data-canvas-inline-editor]');
    const node = canvasNode(editor?.dataset.canvasInlineEditor);
    if (!editor || !node) return;
    recordCanvasInputHistory();
    if (node.type === 'text') node.text = editor.value;
    else if (node.type === 'link') node.url = editor.value;
    else if (node.type === 'group') node.label = editor.value;
    if (state.unitCanvas.selectedNodeId === node.id) ui.unitCanvasNodeText.value = editor.value;
    markCanvasDirty('已修改节点内容');
  });
  ui.unitCanvasNodes.addEventListener('keydown', (event) => {
    const editor = event.target.closest('[data-canvas-inline-editor]');
    if (!editor) return;
    if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
      event.preventDefault();
      editor.blur();
    }
  });
  ui.unitCanvasNodes.addEventListener('focusout', (event) => {
    const editor = event.target.closest('[data-canvas-inline-editor]');
    if (!editor) return;
    window.setTimeout(() => {
      if (!ui.unitCanvasNodes.contains(document.activeElement) || !document.activeElement.closest?.(`[data-canvas-inline-editor="${editor.dataset.canvasInlineEditor}"]`)) {
        finishCanvasNodeEditing(editor.dataset.canvasInlineEditor);
      }
    }, 0);
  });
  ui.unitCanvasNodes.addEventListener('dragstart', (event) => event.preventDefault());

  ui.unitCanvasViewport.addEventListener('pointerdown', (event) => {
    if (event.target.closest('[data-canvas-node-id]')) return;
    const edgeHit = event.target.closest('[data-canvas-edge-hit]');
    if (edgeHit && event.button === 0) {
      selectCanvasEdge(edgeHit.dataset.canvasEdgeHit);
      event.preventDefault();
      return;
    }
    if (event.button === 1 || (event.button === 0 && (state.unitCanvas.spacePressed || state.unitCanvas.tool === 'hand'))) {
      beginCanvasPan(event);
      event.preventDefault();
      return;
    }
    if (event.button === 0 && state.unitCanvas.tool === 'select') {
      state.unitCanvas.colorMenuNodeId = '';
      beginCanvasMarquee(event);
      event.preventDefault();
    }
  });
  ui.unitCanvasViewport.addEventListener('dblclick', (event) => {
    if (event.target.closest('[data-canvas-node-id], [data-canvas-edge-hit], .canvas-interactive')) return;
    addCanvasTextNode(canvasWorldPoint(event.clientX, event.clientY), '');
  });
  ui.unitCanvasViewport.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      setCanvasZoom(state.unitCanvas.zoom * Math.exp(-event.deltaY * .0022), event.clientX, event.clientY);
    } else {
      state.unitCanvas.panX -= event.deltaX || (event.shiftKey ? event.deltaY : 0);
      state.unitCanvas.panY -= event.shiftKey ? 0 : event.deltaY;
      updateCanvasTransform();
    }
  }, { passive: false });
  ui.unitCanvasViewport.addEventListener('mousemove', (event) => {
    state.unitCanvas.lastPointerWorld = canvasWorldPoint(event.clientX, event.clientY);
  }, { passive: true });
  ui.unitCanvasViewport.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    ui.unitCanvasViewport.classList.add('is-dragging-file');
  });
  ui.unitCanvasViewport.addEventListener('dragleave', (event) => {
    if (!ui.unitCanvasViewport.contains(event.relatedTarget)) ui.unitCanvasViewport.classList.remove('is-dragging-file');
  });
  ui.unitCanvasViewport.addEventListener('drop', (event) => {
    event.preventDefault();
    ui.unitCanvasViewport.classList.remove('is-dragging-file');
    const filePaths = droppedFilePaths(event.dataTransfer?.files);
    if (!filePaths.length) return toast('没有读取到可放入画布的本地文件。', 'warning');
    importCanvasImages(filePaths, canvasWorldPoint(event.clientX, event.clientY));
  });

  ui.unitCanvasModal.addEventListener('keydown', handleCanvasKeydown);
  window.addEventListener('keyup', (event) => {
    if (event.key !== ' ') return;
    state.unitCanvas.spacePressed = false;
    if (canvasIsOpen()) updateCanvasTransform();
  });
  window.addEventListener('pointermove', handleCanvasPointerMove);
  window.addEventListener('pointerup', finishCanvasPointer);
  window.addEventListener('pointercancel', finishCanvasPointer);
  document.addEventListener('copy', (event) => {
    if (canvasIsOpen() && !canvasInputTarget(document.activeElement)) copyCanvasSelection(event);
  });
  document.addEventListener('cut', (event) => {
    if (canvasIsOpen() && !canvasInputTarget(document.activeElement)) cutCanvasSelection(event);
  });
  document.addEventListener('paste', (event) => {
    if (canvasIsOpen()) pasteCanvasSelection(event).catch((error) => toast(safeMessage(error), 'error'));
  });
}

async function closeUnitCanvas({ force = false } = {}) {
  if (!force && state.unitCanvas.dirty && !window.confirm('画布还没有保存，确定放弃这些改动吗？')) return false;
  ui.unitCanvasModal.hidden = true;
  ui.unitCanvasNodes.querySelectorAll('video, audio').forEach((media) => media.pause?.());
  if (state.unitCanvas.edgeFrame) window.cancelAnimationFrame(state.unitCanvas.edgeFrame);
  state.unitCanvas.edgeFrame = 0;
  state.unitCanvas.document = null;
  state.unitCanvas.unitId = '';
  state.unitCanvas.dirty = false;
  state.unitCanvas.pointer = null;
  state.unitCanvas.selectedNodeIds = new Set();
  state.unitCanvas.selectedNodeId = '';
  state.unitCanvas.selectedEdgeId = '';
  state.unitCanvas.editingNodeId = '';
  state.unitCanvas.skillPanelOpen = false;
  return true;
}

async function openUnitCanvas(unitId) {
  if (!state.currentProject?.id || !unitId) return;
  if (!ui.unitCanvasModal.hidden && state.unitCanvas.unitId !== unitId && !(await closeUnitCanvas())) return;
  try {
    const result = await callApi('getUnitCanvas', { projectId: state.currentProject.id, unitId });
    const documentValue = structuredClone(result.canvas || { nodes: [], edges: [] });
    configureCanvasWorld(array(documentValue.nodes));
    state.unitCanvas = {
      ...state.unitCanvas,
      unitId,
      canvasPath: result.canvasPath || '',
      canvasSha256: result.canvasSha256 || '',
      document: documentValue,
      resolvedFiles: { ...(result.resolvedFiles || {}) },
      selectedNodeId: '',
      selectedNodeIds: new Set(),
      selectedEdgeId: '',
      editingNodeId: '',
      connectFromNodeId: '',
      connectMode: false,
      dirty: false,
      saving: false,
      zoom: 1,
      panX: 0,
      panY: 0,
      tool: 'select',
      pointer: null,
      history: [],
      future: [],
      skillPanelOpen: false,
      skillSearch: '',
      inputHistoryActive: false,
      dropWorldPoint: null,
      colorMenuNodeId: '',
    };
    ui.unitCanvasTitle.textContent = `${unitId} · 单元共建画布`;
    ui.unitCanvasSaveState.textContent = '尚未修改';
    ui.unitCanvasDiffSummary.textContent = '保存后会解析节点、连线与排版分别改了什么。';
    ui.saveUnitCanvasButton.disabled = true;
    ui.unitCanvasModal.hidden = false;
    renderUnitCanvas();
    window.requestAnimationFrame(() => {
      fitUnitCanvas();
      ui.unitCanvasViewport.focus();
    });
    loadCanvasAtomicSkills().catch(() => {});
  } catch (error) {
    toast(safeMessage(error), 'error');
  }
}

function addCanvasNode(node, message, options = {}) {
  if (!state.unitCanvas.document) return null;
  recordCanvasHistory();
  ensureCanvasWorldContains(node);
  if (options.behind || (node.type === 'group' && !canvasSkillData(node))) state.unitCanvas.document.nodes.unshift(node);
  else state.unitCanvas.document.nodes.push(node);
  state.unitCanvas.selectedNodeIds = new Set([node.id]);
  state.unitCanvas.selectedNodeId = node.id;
  state.unitCanvas.selectedEdgeId = '';
  markCanvasDirty(message);
  renderUnitCanvas();
  return node;
}

function addCanvasTextNode(point = canvasViewportCenterPoint(), text = '新的画面想法') {
  const node = addCanvasNode({
    id: canvasHexId(), type: 'text', x: Math.round(point.x - 170), y: Math.round(point.y - 100),
    width: 340, height: 200, color: '3', text,
  }, '已新建文字节点');
  if (!node) return;
  state.unitCanvas.editingNodeId = node.id;
  renderCanvasNodes();
  window.requestAnimationFrame(() => ui.unitCanvasNodes.querySelector(`[data-canvas-inline-editor="${node.id}"]`)?.focus());
}

function addCanvasGroupNode(point = canvasViewportCenterPoint()) {
  addCanvasNode({
    id: canvasHexId(), type: 'group', x: Math.round(point.x - 280), y: Math.round(point.y - 190),
    width: 560, height: 380, color: '5', label: '新分组',
  }, '已新建分组', { behind: true });
}

function addCanvasLinkNode(point = canvasViewportCenterPoint()) {
  const node = addCanvasNode({
    id: canvasHexId(), type: 'link', x: Math.round(point.x - 180), y: Math.round(point.y - 90),
    width: 360, height: 180, color: '2', url: 'https://',
  }, '已新建网页链接');
  if (node) window.requestAnimationFrame(() => { ui.unitCanvasNodeText.focus(); ui.unitCanvasNodeText.select(); });
}

function addCanvasSkillNode(skillId) {
  const skill = canvasCatalogSkill(skillId);
  if (!skill) return toast('没有找到这个原子化技能。', 'warning');
  const point = canvasViewportCenterPoint();
  const references = array(skill.references).map((reference) => ({
    id: reference.id,
    name: reference.name,
    relativePath: reference.relativePath,
    source: reference.source,
    approval: reference.approval,
    approvalLabel: reference.approvalLabel,
    default: reference.default === true,
  }));
  addCanvasNode({
    id: canvasHexId(),
    type: 'group',
    x: Math.round(point.x - 360),
    y: Math.round(point.y - 260),
    width: 720,
    height: references.length > 1 ? 540 : 460,
    color: '6',
    label: skill.title,
    customData: {
      componentType: 'atomic-skill',
      skillId: skill.id,
      skillTitle: skill.title,
      skillCategory: skill.category,
      skillDescription: skill.description,
      skillPath: skill.relativePath,
      selectedReferenceId: firstText(references.find((reference) => reference.default)?.id, references[0]?.id),
      references,
    },
  }, `已放入原子技能：${skill.title}`);
}

function setCanvasSkillReference(nodeId, referenceId) {
  const node = canvasNode(nodeId);
  const skill = canvasSkillData(node);
  if (!node || !skill || !skill.references.some((reference) => reference.id === referenceId)) return;
  if (node.customData.selectedReferenceId === referenceId) return;
  recordCanvasHistory();
  node.customData.selectedReferenceId = referenceId;
  markCanvasDirty('已选择技能参考视频');
  renderCanvasNodes();
  updateCanvasInspector();
}

function restoreCanvasSnapshot(snapshot, message) {
  if (!snapshot) return;
  state.unitCanvas.document = structuredClone(snapshot.document || { nodes: [], edges: [] });
  state.unitCanvas.resolvedFiles = { ...(snapshot.resolvedFiles || {}) };
  const validIds = new Set(array(state.unitCanvas.document.nodes).map((node) => node.id));
  state.unitCanvas.selectedNodeIds = new Set([...state.unitCanvas.selectedNodeIds].filter((id) => validIds.has(id)));
  state.unitCanvas.selectedNodeId = [...state.unitCanvas.selectedNodeIds][0] || '';
  if (!array(state.unitCanvas.document.edges).some((edge) => edge.id === state.unitCanvas.selectedEdgeId)) {
    state.unitCanvas.selectedEdgeId = '';
  }
  markCanvasDirty(message);
  renderUnitCanvas();
}

function undoUnitCanvas() {
  if (!state.unitCanvas.history.length) return;
  const previous = state.unitCanvas.history.pop();
  state.unitCanvas.future.push(canvasSnapshot());
  restoreCanvasSnapshot(previous, '已撤销上一步');
  updateCanvasHistoryButtons();
}

function redoUnitCanvas() {
  if (!state.unitCanvas.future.length) return;
  const next = state.unitCanvas.future.pop();
  state.unitCanvas.history.push(canvasSnapshot());
  restoreCanvasSnapshot(next, '已重做上一步');
  updateCanvasHistoryButtons();
}

function markCanvasDirty(message = '尚未保存') {
  state.unitCanvas.dirty = true;
  ui.unitCanvasSaveState.textContent = message;
  ui.unitCanvasDiffSummary.textContent = '保存后会分开解析“内容连线”和“位置颜色”的改动。';
  ui.saveUnitCanvasButton.disabled = false;
}

function canvasWorldPoint(clientX, clientY) {
  const rect = ui.unitCanvasViewport.getBoundingClientRect();
  const zoom = state.unitCanvas.zoom || 1;
  return {
    x: Math.round((clientX - rect.left - state.unitCanvas.panX) / zoom - state.unitCanvas.originX),
    y: Math.round((clientY - rect.top - state.unitCanvas.panY) / zoom - state.unitCanvas.originY),
  };
}

function canvasScreenPoint(x, y) {
  return {
    x: state.unitCanvas.panX + (state.unitCanvas.originX + Number(x || 0)) * state.unitCanvas.zoom,
    y: state.unitCanvas.panY + (state.unitCanvas.originY + Number(y || 0)) * state.unitCanvas.zoom,
  };
}

function canvasViewportCenterPoint() {
  const rect = ui.unitCanvasViewport.getBoundingClientRect();
  return canvasWorldPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
}

function canvasNodeRect(node) {
  return {
    left: Number(node.x) || 0,
    top: Number(node.y) || 0,
    right: (Number(node.x) || 0) + Math.max(1, Number(node.width) || 1),
    bottom: (Number(node.y) || 0) + Math.max(1, Number(node.height) || 1),
  };
}

function canvasNodeCenter(node) {
  const rect = canvasNodeRect(node);
  return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
}

function canvasAnchor(node, side) {
  const rect = canvasNodeRect(node);
  const resolvedSide = CANVAS_SIDES.includes(side) ? side : 'right';
  const point = resolvedSide === 'top' ? { x: (rect.left + rect.right) / 2, y: rect.top }
    : resolvedSide === 'bottom' ? { x: (rect.left + rect.right) / 2, y: rect.bottom }
      : resolvedSide === 'left' ? { x: rect.left, y: (rect.top + rect.bottom) / 2 }
        : { x: rect.right, y: (rect.top + rect.bottom) / 2 };
  return { x: point.x + state.unitCanvas.originX, y: point.y + state.unitCanvas.originY };
}

function canvasNearestSide(node, worldPoint) {
  const rect = canvasNodeRect(node);
  const distances = [
    ['top', Math.abs(worldPoint.y - rect.top)],
    ['right', Math.abs(worldPoint.x - rect.right)],
    ['bottom', Math.abs(worldPoint.y - rect.bottom)],
    ['left', Math.abs(worldPoint.x - rect.left)],
  ];
  distances.sort((left, right) => left[1] - right[1]);
  return distances[0][0];
}

function inferredCanvasSides(fromNode, toNode) {
  const from = canvasNodeCenter(fromNode);
  const to = canvasNodeCenter(toNode);
  const horizontal = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
  if (horizontal) return to.x >= from.x ? ['right', 'left'] : ['left', 'right'];
  return to.y >= from.y ? ['bottom', 'top'] : ['top', 'bottom'];
}

function canvasEdgeCurve(from, fromSide, to, toSide) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const bend = Math.max(52, Math.min(240, distance * .42));
  const direction = {
    top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0],
  };
  const a = direction[fromSide] || direction.right;
  const b = direction[toSide] || direction.left;
  const c1 = { x: from.x + a[0] * bend, y: from.y + a[1] * bend };
  const c2 = { x: to.x + b[0] * bend, y: to.y + b[1] * bend };
  return `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`;
}

function configureCanvasWorld(nodes = []) {
  const minX = nodes.length ? Math.min(...nodes.map((node) => Number(node.x) || 0)) : 0;
  const minY = nodes.length ? Math.min(...nodes.map((node) => Number(node.y) || 0)) : 0;
  const maxX = nodes.length ? Math.max(...nodes.map((node) => Number(node.x || 0) + Number(node.width || 0))) : 1200;
  const maxY = nodes.length ? Math.max(...nodes.map((node) => Number(node.y || 0) + Number(node.height || 0))) : 800;
  state.unitCanvas.originX = Math.max(1200, 900 - minX);
  state.unitCanvas.originY = Math.max(900, 700 - minY);
  state.unitCanvas.worldWidth = Math.max(6400, Math.ceil(state.unitCanvas.originX + maxX + 1400));
  state.unitCanvas.worldHeight = Math.max(4200, Math.ceil(state.unitCanvas.originY + maxY + 1200));
}

function ensureCanvasWorldContains(node) {
  state.unitCanvas.worldWidth = Math.max(state.unitCanvas.worldWidth, Math.ceil(state.unitCanvas.originX + Number(node.x) + Number(node.width) + 1000));
  state.unitCanvas.worldHeight = Math.max(state.unitCanvas.worldHeight, Math.ceil(state.unitCanvas.originY + Number(node.y) + Number(node.height) + 900));
}

function updateCanvasTransform() {
  if (!ui.unitCanvasWorld) return;
  ui.unitCanvasWorld.style.width = `${state.unitCanvas.worldWidth}px`;
  ui.unitCanvasWorld.style.height = `${state.unitCanvas.worldHeight}px`;
  ui.unitCanvasWorld.style.transform = `translate(${state.unitCanvas.panX}px, ${state.unitCanvas.panY}px) scale(${state.unitCanvas.zoom})`;
  ui.unitCanvasViewport.style.setProperty('--canvas-grid-size', `${24 * state.unitCanvas.zoom}px`);
  ui.unitCanvasViewport.style.setProperty('--canvas-grid-x', `${state.unitCanvas.panX + state.unitCanvas.originX * state.unitCanvas.zoom}px`);
  ui.unitCanvasViewport.style.setProperty('--canvas-grid-y', `${state.unitCanvas.panY + state.unitCanvas.originY * state.unitCanvas.zoom}px`);
  ui.resetCanvasZoomButton.textContent = `${Math.round(state.unitCanvas.zoom * 100)}%`;
  ui.canvasSelectToolButton.classList.toggle('is-active', state.unitCanvas.tool === 'select');
  ui.canvasHandToolButton.classList.toggle('is-active', state.unitCanvas.tool === 'hand');
  ui.canvasSelectToolButton.setAttribute('aria-pressed', String(state.unitCanvas.tool === 'select'));
  ui.canvasHandToolButton.setAttribute('aria-pressed', String(state.unitCanvas.tool === 'hand'));
  ui.unitCanvasViewport.dataset.tool = state.unitCanvas.spacePressed ? 'hand' : state.unitCanvas.tool;
}

function setCanvasZoom(nextZoom, clientX = null, clientY = null) {
  const next = Math.max(CANVAS_MIN_ZOOM, Math.min(CANVAS_MAX_ZOOM, Number(nextZoom) || 1));
  const rect = ui.unitCanvasViewport.getBoundingClientRect();
  const anchorX = Number.isFinite(clientX) ? clientX - rect.left : rect.width / 2;
  const anchorY = Number.isFinite(clientY) ? clientY - rect.top : rect.height / 2;
  const worldX = (anchorX - state.unitCanvas.panX) / state.unitCanvas.zoom;
  const worldY = (anchorY - state.unitCanvas.panY) / state.unitCanvas.zoom;
  state.unitCanvas.zoom = next;
  state.unitCanvas.panX = anchorX - worldX * next;
  state.unitCanvas.panY = anchorY - worldY * next;
  updateCanvasTransform();
}

function fitUnitCanvas() {
  const nodes = array(state.unitCanvas.document?.nodes);
  const rect = ui.unitCanvasViewport.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  if (!nodes.length) {
    state.unitCanvas.zoom = 1;
    state.unitCanvas.panX = rect.width / 2 - state.unitCanvas.originX;
    state.unitCanvas.panY = rect.height / 2 - state.unitCanvas.originY;
    return updateCanvasTransform();
  }
  const minX = Math.min(...nodes.map((node) => Number(node.x) || 0));
  const minY = Math.min(...nodes.map((node) => Number(node.y) || 0));
  const maxX = Math.max(...nodes.map((node) => Number(node.x || 0) + Number(node.width || 0)));
  const maxY = Math.max(...nodes.map((node) => Number(node.y || 0) + Number(node.height || 0)));
  const padding = 72;
  const contentWidth = Math.max(1, maxX - minX);
  const contentHeight = Math.max(1, maxY - minY);
  const zoom = Math.max(CANVAS_MIN_ZOOM, Math.min(1.35, (rect.width - padding * 2) / contentWidth, (rect.height - padding * 2) / contentHeight));
  state.unitCanvas.zoom = zoom;
  state.unitCanvas.panX = (rect.width - contentWidth * zoom) / 2 - (state.unitCanvas.originX + minX) * zoom;
  state.unitCanvas.panY = (rect.height - contentHeight * zoom) / 2 - (state.unitCanvas.originY + minY) * zoom;
  updateCanvasTransform();
}

function setCanvasTool(tool) {
  state.unitCanvas.tool = tool === 'hand' ? 'hand' : 'select';
  state.unitCanvas.connectMode = false;
  state.unitCanvas.connectFromNodeId = '';
  updateCanvasTransform();
  renderCanvasNodes();
  renderCanvasEdges();
}

function canvasSelectedNodes() {
  const selected = state.unitCanvas.selectedNodeIds || new Set();
  return array(state.unitCanvas.document?.nodes).filter((node) => selected.has(node.id));
}

function selectCanvasNode(nodeId, options = {}) {
  const selected = new Set(state.unitCanvas.selectedNodeIds || []);
  if (!nodeId) selected.clear();
  else if (options.toggle) {
    if (selected.has(nodeId)) selected.delete(nodeId);
    else selected.add(nodeId);
  } else if (options.add) selected.add(nodeId);
  else {
    selected.clear();
    selected.add(nodeId);
  }
  state.unitCanvas.selectedNodeIds = selected;
  state.unitCanvas.selectedNodeId = selected.has(nodeId) ? nodeId : [...selected][0] || '';
  state.unitCanvas.selectedEdgeId = '';
  renderCanvasNodes();
  renderCanvasEdges();
  updateCanvasInspector();
}

function selectCanvasEdge(edgeId) {
  state.unitCanvas.selectedNodeIds = new Set();
  state.unitCanvas.selectedNodeId = '';
  state.unitCanvas.selectedEdgeId = edgeId || '';
  renderCanvasNodes();
  renderCanvasEdges();
  updateCanvasInspector();
}

function clearCanvasSelection() {
  state.unitCanvas.selectedNodeIds = new Set();
  state.unitCanvas.selectedNodeId = '';
  state.unitCanvas.selectedEdgeId = '';
  state.unitCanvas.editingNodeId = '';
  renderCanvasNodes();
  renderCanvasEdges();
  updateCanvasInspector();
}

function canvasContainedNodeIds(group) {
  if (!group || group.type !== 'group' || group.customData?.componentType === 'atomic-skill') return [];
  const bounds = canvasNodeRect(group);
  return array(state.unitCanvas.document?.nodes).filter((node) => {
    if (node.id === group.id || node.type === 'group') return false;
    const center = canvasNodeCenter(node);
    return center.x >= bounds.left && center.x <= bounds.right && center.y >= bounds.top && center.y <= bounds.bottom;
  }).map((node) => node.id);
}

function updateCanvasNodeElement(node) {
  const element = ui.unitCanvasNodes.querySelector(`[data-canvas-node-id="${node.id}"]`);
  if (!element) return;
  element.style.left = `${Math.round(Number(node.x) + state.unitCanvas.originX)}px`;
  element.style.top = `${Math.round(Number(node.y) + state.unitCanvas.originY)}px`;
  element.style.width = `${Math.max(1, Number(node.width))}px`;
  element.style.height = `${Math.max(1, Number(node.height))}px`;
}

function scheduleCanvasEdgeRender() {
  if (state.unitCanvas.edgeFrame) return;
  state.unitCanvas.edgeFrame = window.requestAnimationFrame(() => {
    state.unitCanvas.edgeFrame = 0;
    renderCanvasEdges();
  });
}

function canvasFileKind(node, resolvedPath = '') {
  const value = firstText(resolvedPath, node?.file).toLowerCase();
  if (/\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(value)) return 'image';
  if (/\.(mp4|mov|webm|mkv|m4v)$/i.test(value)) return 'video';
  if (/\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(value)) return 'audio';
  if (/\.pdf$/i.test(value)) return 'pdf';
  if (/\.(md|txt|json|csv)$/i.test(value)) return 'text';
  return 'file';
}

function canvasTextMarkup(value) {
  return normalizeText(value).split('\n').map((line) => {
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) return `<strong class="unit-canvas-node__heading" data-level="${heading[1].length}">${escapeHtml(heading[2])}</strong>`;
    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    if (bullet) return `<span class="unit-canvas-node__bullet">${escapeHtml(bullet[1])}</span>`;
    return `<span>${escapeHtml(line) || '&nbsp;'}</span>`;
  }).join('');
}

function canvasCatalogSkill(skillId) {
  return array(state.unitCanvas.atomicSkills).find((skill) => skill.id === skillId || skill.legacyId === skillId) || null;
}

function canvasSkillData(node) {
  if (node?.customData?.componentType !== 'atomic-skill') return null;
  const stored = node.customData;
  const catalog = canvasCatalogSkill(stored.skillId);
  const references = array(catalog?.references).length ? catalog.references : array(stored.references);
  return {
    skillId: firstText(catalog?.id, stored.skillId),
    title: firstText(catalog?.title, stored.skillTitle, node.label, '原子化技能'),
    category: firstText(catalog?.category, stored.skillCategory),
    description: firstText(catalog?.description, stored.skillDescription, '按这个技能的规则和参考效果制作当前画面。'),
    skillPath: firstText(catalog?.relativePath, stored.skillPath),
    selectedReferenceId: firstText(stored.selectedReferenceId, references.find((entry) => entry.default)?.id, references[0]?.id),
    references,
  };
}

function canvasSkillNodeMarkup(node) {
  const skill = canvasSkillData(node);
  if (!skill) return '';
  const references = skill.references;
  const referenceMarkup = references.length ? references.map((reference, index) => {
    const selected = reference.id === skill.selectedReferenceId;
    const url = firstText(reference.url);
    return `<article class="unit-canvas-skill-reference ${selected ? 'is-selected' : ''}" data-reference-id="${escapeHtml(reference.id)}">
      <div class="unit-canvas-skill-reference__media">${url ? `<video class="canvas-interactive" controls muted playsinline preload="metadata" src="${escapeHtml(url)}" aria-label="${escapeHtml(reference.name || `参考视频 ${index + 1}`)}"></video>` : '<span>参考视频路径正在恢复</span>'}</div>
      <div class="unit-canvas-skill-reference__footer"><span title="${escapeHtml(reference.name)}">${escapeHtml(reference.name || `参考视频 ${index + 1}`)}</span><button class="canvas-interactive" type="button" data-select-skill-reference="${escapeHtml(reference.id)}">${selected ? '当前参考' : '设为参考'}</button></div>
    </article>`;
  }).join('') : '<div class="unit-canvas-skill-node__empty">这个技能当前没有登记可播放的参考视频。</div>';
  return `<div class="unit-canvas-skill-node">
    <header class="unit-canvas-skill-node__header"><div><span>${escapeHtml(skill.category || '原子化技能')}</span><strong>${escapeHtml(skill.title)}</strong></div><i>${references.length} 个参考</i></header>
    <p>${escapeHtml(skill.description)}</p>
    <div class="unit-canvas-skill-node__references">${referenceMarkup}</div>
  </div>`;
}

function canvasFileNodeMarkup(node) {
  const resolved = state.unitCanvas.resolvedFiles[node.id] || '';
  const url = resolved ? canvasFileUrl(resolved) : '';
  const name = basename(node.file) || '文件';
  const kind = canvasFileKind(node, resolved);
  if (kind === 'image') return `${url ? `<img class="unit-canvas-node__image unit-canvas-node__media" src="${escapeHtml(url)}" alt="${escapeHtml(name)}">` : '<div class="unit-canvas-node__missing">图片文件待恢复</div>'}<div class="unit-canvas-node__file-name">${escapeHtml(name)}</div>`;
  if (kind === 'video') return `${url ? `<video class="unit-canvas-node__media canvas-interactive" src="${escapeHtml(url)}" controls playsinline preload="metadata"></video>` : '<div class="unit-canvas-node__missing">视频文件待恢复</div>'}<div class="unit-canvas-node__file-name">${escapeHtml(name)}</div>`;
  if (kind === 'audio') return `<div class="unit-canvas-node__document"><span>音频</span><strong>${escapeHtml(name)}</strong>${url ? `<audio class="canvas-interactive" src="${escapeHtml(url)}" controls preload="metadata"></audio>` : ''}</div>`;
  return `<div class="unit-canvas-node__document"><span>${kind === 'pdf' ? 'PDF' : kind === 'text' ? '资料' : '文件'}</span><strong>${escapeHtml(name)}</strong>${resolved ? `<button class="canvas-interactive" type="button" data-canvas-open-file="${escapeHtml(resolved)}">打开文件</button>` : '<small>文件路径待恢复</small>'}</div>`;
}

function canvasNodeBodyMarkup(node) {
  const skill = canvasSkillData(node);
  if (skill) return canvasSkillNodeMarkup(node);
  if (node.type === 'file') return canvasFileNodeMarkup(node);
  if (state.unitCanvas.editingNodeId === node.id) {
    const value = node.type === 'link' ? node.url : node.type === 'group' ? node.label : node.text;
    return `<textarea class="unit-canvas-inline-editor canvas-interactive" data-canvas-inline-editor="${escapeHtml(node.id)}" data-canvas-inline-field="${escapeHtml(node.type)}">${escapeHtml(value || '')}</textarea>`;
  }
  if (node.type === 'link') return `<div class="unit-canvas-node__link"><span>网页链接</span><strong>${escapeHtml(firstText(node.url, 'https://'))}</strong><button class="canvas-interactive" type="button" data-canvas-open-link="${escapeHtml(node.url || '')}">打开链接</button></div>`;
  if (node.type === 'group') return `<div class="unit-canvas-group-label">${escapeHtml(firstText(node.label, '分组'))}</div>`;
  return `<div class="unit-canvas-node__content">${canvasTextMarkup(node.text || '')}</div>`;
}

function canvasNodeToolbarMarkup(node, selected, primary, singleSelection) {
  if (!selected || !primary || !singleSelection) return '';
  const editable = node.type !== 'file' && !canvasSkillData(node);
  const colorOpen = state.unitCanvas.colorMenuNodeId === node.id;
  return `<div class="unit-canvas-node__toolbar canvas-interactive" role="toolbar" aria-label="节点操作">
    <button type="button" data-canvas-node-action="delete" title="删除" aria-label="删除">⌫</button>
    <button type="button" data-canvas-node-action="duplicate" title="创建副本" aria-label="创建副本">⧉</button>
    <button type="button" data-canvas-node-action="color" title="设置颜色" aria-label="设置颜色">◉</button>
    <button type="button" data-canvas-node-action="connect" title="从节点拉出连线" aria-label="连接节点">⌁</button>
    ${editable ? '<button type="button" data-canvas-node-action="edit" title="编辑内容" aria-label="编辑内容">✎</button>' : ''}
    ${colorOpen ? `<div class="unit-canvas-node__palette">${['1', '2', '3', '4', '5', '6', ''].map((color) => `<button type="button" data-canvas-node-color="${color}" data-color="${color}" aria-label="${color ? `颜色 ${color}` : '清除颜色'}"></button>`).join('')}</div>` : ''}
  </div>`;
}

function canvasNodeControlsMarkup() {
  const ports = CANVAS_SIDES.map((side) => `<button type="button" class="unit-canvas-port" data-canvas-port="${side}" aria-label="从${side}侧连接"></button>`).join('');
  const directions = { nw: '左上角', n: '上边缘', ne: '右上角', e: '右边缘', se: '右下角', s: '下边缘', sw: '左下角', w: '左边缘' };
  const handles = Object.entries(directions).map(([handle, label]) => `<button type="button" class="unit-canvas-resize-handle" data-canvas-resize="${handle}" aria-label="拖动${label}调整节点大小" title="拖动${label}调整大小"></button>`).join('');
  return `${ports}${handles}`;
}

function renderCanvasNodes() {
  const selectedIds = state.unitCanvas.selectedNodeIds || new Set();
  const singleSelection = selectedIds.size === 1;
  const nodes = array(state.unitCanvas.document?.nodes);
  const ordered = [...nodes].sort((left, right) => {
    const leftGroup = left.type === 'group' && !canvasSkillData(left) ? 0 : 1;
    const rightGroup = right.type === 'group' && !canvasSkillData(right) ? 0 : 1;
    if (leftGroup !== rightGroup) return leftGroup - rightGroup;
    return nodes.indexOf(left) - nodes.indexOf(right);
  });
  ui.unitCanvasNodes.innerHTML = ordered.map((node, index) => {
    const left = Math.round(Number(node.x) + state.unitCanvas.originX);
    const top = Math.round(Number(node.y) + state.unitCanvas.originY);
    const selected = selectedIds.has(node.id);
    const primary = node.id === state.unitCanvas.selectedNodeId;
    const source = node.id === state.unitCanvas.connectFromNodeId;
    const connectTarget = state.unitCanvas.pointer?.type === 'connect' && state.unitCanvas.pointer.targetNodeId === node.id;
    const skill = Boolean(canvasSkillData(node));
    const color = node.color === undefined ? '' : String(node.color);
    const classes = ['unit-canvas-node', `is-${node.type}`, selected ? 'is-selected' : '', primary ? 'is-primary' : '', source ? 'is-connect-source' : '', connectTarget ? 'is-connect-target' : '', skill ? 'is-skill-component' : ''].filter(Boolean).join(' ');
    const style = `left:${left}px;top:${top}px;width:${Math.max(1, Number(node.width))}px;height:${Math.max(1, Number(node.height))}px;--canvas-node-z:${index + 2}`;
    return `<article class="${classes}" data-canvas-node-id="${escapeHtml(node.id)}" data-node-type="${escapeHtml(node.type)}" data-color="${escapeHtml(color)}" tabindex="0" style="${style}" title="${escapeHtml(canvasNodeLabel(node).slice(0, 140))}">
      ${canvasNodeToolbarMarkup(node, selected, primary, singleSelection)}
      <div class="unit-canvas-node__frame">${canvasNodeBodyMarkup(node)}</div>
      ${canvasNodeControlsMarkup()}
    </article>`;
  }).join('');
}

function renderCanvasEdges() {
  const nodes = new Map(array(state.unitCanvas.document?.nodes).map((node) => [node.id, node]));
  const edgeMarkup = array(state.unitCanvas.document?.edges).map((edge) => {
    const fromNode = nodes.get(edge.fromNode);
    const toNode = nodes.get(edge.toNode);
    if (!fromNode || !toNode) return '';
    const inferred = inferredCanvasSides(fromNode, toNode);
    const fromSide = CANVAS_SIDES.includes(edge.fromSide) ? edge.fromSide : inferred[0];
    const toSide = CANVAS_SIDES.includes(edge.toSide) ? edge.toSide : inferred[1];
    const from = canvasAnchor(fromNode, fromSide);
    const to = canvasAnchor(toNode, toSide);
    const path = canvasEdgeCurve(from, fromSide, to, toSide);
    const selected = edge.id === state.unitCanvas.selectedEdgeId;
    const label = firstText(edge.label);
    const labelX = Math.round((from.x + to.x) / 2);
    const labelY = Math.round((from.y + to.y) / 2 - 9);
    const marker = edge.toEnd === 'none' ? '' : ` marker-end="url(#${selected ? 'canvas-arrow-selected' : 'canvas-arrow'})"`;
    return `<g class="unit-canvas-edge-group ${selected ? 'is-selected' : ''}" data-canvas-edge-id="${escapeHtml(edge.id)}" data-color="${escapeHtml(edge.color || '')}">
      <path class="unit-canvas-edge" d="${path}"${marker}></path>
      <path class="unit-canvas-edge__hit" d="${path}" data-canvas-edge-hit="${escapeHtml(edge.id)}"></path>
      ${label ? `<text class="unit-canvas-edge-label" x="${labelX}" y="${labelY}" text-anchor="middle">${escapeHtml(label)}</text>` : ''}
    </g>`;
  }).join('');
  let temporary = '';
  const pointer = state.unitCanvas.pointer;
  if (pointer?.type === 'connect' && pointer.currentWorld) {
    const fromNode = canvasNode(pointer.fromNodeId);
    if (fromNode) {
      const from = canvasAnchor(fromNode, pointer.fromSide);
      const to = { x: pointer.currentWorld.x + state.unitCanvas.originX, y: pointer.currentWorld.y + state.unitCanvas.originY };
      temporary = `<path class="unit-canvas-edge is-temporary" d="${canvasEdgeCurve(from, pointer.fromSide, to, canvasNearestSide(fromNode, pointer.currentWorld))}"></path>`;
    }
  }
  ui.unitCanvasEdges.setAttribute('viewBox', `0 0 ${state.unitCanvas.worldWidth} ${state.unitCanvas.worldHeight}`);
  ui.unitCanvasEdges.innerHTML = `<defs>
    <marker id="canvas-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"></path></marker>
    <marker id="canvas-arrow-selected" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"></path></marker>
  </defs>${edgeMarkup}${temporary}`;
}

function updateCanvasInspector() {
  const edge = array(state.unitCanvas.document?.edges).find((entry) => entry.id === state.unitCanvas.selectedEdgeId) || null;
  const nodes = canvasSelectedNodes();
  const node = nodes.length === 1 ? nodes[0] : null;
  const hasSelection = Boolean(edge || nodes.length);
  ui.unitCanvasInspectorEmpty.hidden = hasSelection;
  ui.unitCanvasInspector.hidden = !hasSelection;
  if (!hasSelection) return;
  ui.unitCanvasTextField.hidden = true;
  ui.unitCanvasEdgeField.hidden = true;
  ui.unitCanvasSkillDetails.hidden = true;
  ui.unitCanvasFilePath.hidden = true;
  ui.deleteCanvasNodeButton.textContent = edge ? '删除选中连线' : nodes.length > 1 ? `删除 ${nodes.length} 个节点` : '删除选中内容';
  if (edge) {
    ui.unitCanvasInspectorType.textContent = '连线';
    ui.unitCanvasEdgeField.hidden = false;
    ui.unitCanvasEdgeLabel.value = edge.label || '';
    return;
  }
  if (nodes.length > 1) {
    ui.unitCanvasInspectorType.textContent = `已选择 ${nodes.length} 个节点`;
    return;
  }
  const skill = canvasSkillData(node);
  const kind = node.type === 'file' ? canvasFileKind(node, state.unitCanvas.resolvedFiles[node.id]) : node.type;
  const labels = { text: '文字节点', image: '图片节点', video: '视频节点', audio: '音频节点', pdf: 'PDF 资料', file: '文件节点', link: '网页链接', group: '分组' };
  ui.unitCanvasInspectorType.textContent = skill ? '原子化技能组件' : labels[kind] || node.type;
  if (skill) {
    ui.unitCanvasSkillDetails.hidden = false;
    const selected = skill.references.find((reference) => reference.id === skill.selectedReferenceId);
    ui.unitCanvasSkillDetails.innerHTML = `<strong>${escapeHtml(skill.title)}</strong><p>${escapeHtml(skill.description)}</p><dl><div><dt>分类</dt><dd>${escapeHtml(skill.category || '未分类')}</dd></div><div><dt>技能路径</dt><dd>${escapeHtml(skill.skillPath)}</dd></div><div><dt>当前参考</dt><dd>${escapeHtml(selected?.name || '未选择')}</dd></div></dl>`;
    return;
  }
  if (node.type === 'file') {
    ui.unitCanvasFilePath.hidden = false;
    ui.unitCanvasFilePath.textContent = node.file;
    return;
  }
  ui.unitCanvasTextField.hidden = false;
  ui.unitCanvasNodeTextLabel.textContent = node.type === 'link' ? '网页地址' : node.type === 'group' ? '分组名称' : '节点文字';
  ui.unitCanvasNodeText.value = node.type === 'text' ? node.text : node.type === 'link' ? node.url : node.label || '';
}

function renderUnitCanvas() {
  const canvas = state.unitCanvas.document || { nodes: [], edges: [] };
  if (!(state.unitCanvas.selectedNodeIds instanceof Set)) state.unitCanvas.selectedNodeIds = new Set();
  updateCanvasTransform();
  ui.connectCanvasNodesButton.classList.toggle('is-active', state.unitCanvas.connectMode);
  ui.connectCanvasNodesButton.setAttribute('aria-pressed', String(state.unitCanvas.connectMode));
  ui.connectCanvasNodesButton.textContent = state.unitCanvas.connectMode
    ? (state.unitCanvas.connectFromNodeId ? '选择目标节点' : '选择起始节点')
    : '⌁ 连线';
  ui.unitCanvasSummary.textContent = `${state.unitCanvas.unitId} · ${array(canvas.nodes).length} 个节点 · ${array(canvas.edges).length} 条连线`;
  renderCanvasEdges();
  renderCanvasNodes();
  updateCanvasInspector();
  renderCanvasSkillPanel();
  updateCanvasHistoryButtons();
}

const CANVAS_CLIPBOARD_MIME = 'application/x-writer-unit-canvas';

function canvasInputTarget(target) {
  return Boolean(target?.closest?.('input, textarea, select, button, video, audio, [contenteditable="true"], .canvas-interactive'));
}

function canvasNodeElementAtPoint(clientX, clientY) {
  const element = document.elementFromPoint(clientX, clientY);
  return element?.closest?.('[data-canvas-node-id]') || null;
}

function canvasSelectionBounds(nodes = canvasSelectedNodes()) {
  if (!nodes.length) return null;
  return {
    left: Math.min(...nodes.map((node) => Number(node.x) || 0)),
    top: Math.min(...nodes.map((node) => Number(node.y) || 0)),
    right: Math.max(...nodes.map((node) => Number(node.x || 0) + Number(node.width || 0))),
    bottom: Math.max(...nodes.map((node) => Number(node.y || 0) + Number(node.height || 0))),
  };
}

function ensureCanvasWorldContains(nodeOrNodes) {
  const nodes = (Array.isArray(nodeOrNodes) ? nodeOrNodes : [nodeOrNodes]).filter(Boolean);
  if (!nodes.length) return;
  const minX = Math.min(...nodes.map((node) => Number(node.x) || 0));
  const minY = Math.min(...nodes.map((node) => Number(node.y) || 0));
  const maxX = Math.max(...nodes.map((node) => Number(node.x || 0) + Number(node.width || 0)));
  const maxY = Math.max(...nodes.map((node) => Number(node.y || 0) + Number(node.height || 0)));
  const physicalMinX = state.unitCanvas.originX + minX;
  const physicalMinY = state.unitCanvas.originY + minY;
  if (physicalMinX < 520) {
    const shift = Math.ceil(520 - physicalMinX);
    state.unitCanvas.originX += shift;
    state.unitCanvas.worldWidth += shift;
    state.unitCanvas.panX -= shift * state.unitCanvas.zoom;
  }
  if (physicalMinY < 420) {
    const shift = Math.ceil(420 - physicalMinY);
    state.unitCanvas.originY += shift;
    state.unitCanvas.worldHeight += shift;
    state.unitCanvas.panY -= shift * state.unitCanvas.zoom;
  }
  state.unitCanvas.worldWidth = Math.max(state.unitCanvas.worldWidth, Math.ceil(state.unitCanvas.originX + maxX + 1200));
  state.unitCanvas.worldHeight = Math.max(state.unitCanvas.worldHeight, Math.ceil(state.unitCanvas.originY + maxY + 1000));
}

function canvasSelectionPayload() {
  const nodes = canvasSelectedNodes();
  if (!nodes.length) return null;
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = array(state.unitCanvas.document?.edges).filter((edge) => nodeIds.has(edge.fromNode) && nodeIds.has(edge.toNode));
  const resolvedFiles = {};
  for (const node of nodes) {
    if (state.unitCanvas.resolvedFiles[node.id]) resolvedFiles[node.id] = state.unitCanvas.resolvedFiles[node.id];
  }
  return {
    type: 'writer-unit-canvas-selection',
    version: 1,
    nodes: structuredClone(nodes),
    edges: structuredClone(edges),
    resolvedFiles,
  };
}

function canvasClipboardText(payload) {
  return array(payload?.nodes).map((node) => (
    node.type === 'text' ? node.text
      : node.type === 'link' ? node.url
        : node.type === 'file' ? node.file
          : node.label
  )).filter(Boolean).join('\n\n');
}

function copyCanvasSelection(event = null) {
  const payload = canvasSelectionPayload();
  if (!payload) return false;
  state.unitCanvas.clipboard = payload;
  state.unitCanvas.pasteCount = 0;
  if (event?.clipboardData) {
    event.clipboardData.setData(CANVAS_CLIPBOARD_MIME, JSON.stringify(payload));
    event.clipboardData.setData('text/plain', canvasClipboardText(payload));
    event.preventDefault();
  } else if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(canvasClipboardText(payload)).catch(() => {});
  }
  return true;
}

function deleteSelectedCanvasNode() {
  if (!state.unitCanvas.document) return;
  const nodeIds = new Set(state.unitCanvas.selectedNodeIds || []);
  const edgeId = state.unitCanvas.selectedEdgeId;
  if (!nodeIds.size && !edgeId) return toast('请先选择要删除的节点或连线。', 'warning');
  recordCanvasHistory();
  if (nodeIds.size) {
    state.unitCanvas.document.nodes = state.unitCanvas.document.nodes.filter((node) => !nodeIds.has(node.id));
    state.unitCanvas.document.edges = state.unitCanvas.document.edges.filter((edge) => !nodeIds.has(edge.fromNode) && !nodeIds.has(edge.toNode));
    for (const nodeId of nodeIds) delete state.unitCanvas.resolvedFiles[nodeId];
  } else {
    state.unitCanvas.document.edges = state.unitCanvas.document.edges.filter((edge) => edge.id !== edgeId);
  }
  state.unitCanvas.selectedNodeIds = new Set();
  state.unitCanvas.selectedNodeId = '';
  state.unitCanvas.selectedEdgeId = '';
  state.unitCanvas.editingNodeId = '';
  if (nodeIds.has(state.unitCanvas.connectFromNodeId)) state.unitCanvas.connectFromNodeId = '';
  markCanvasDirty(nodeIds.size ? `已删除 ${nodeIds.size} 个节点` : '已删除连线');
  renderUnitCanvas();
}

function cutCanvasSelection(event = null) {
  if (!copyCanvasSelection(event)) return false;
  deleteSelectedCanvasNode();
  return true;
}

function pasteCanvasPayload(payload, point = canvasViewportCenterPoint()) {
  if (!state.unitCanvas.document || payload?.type !== 'writer-unit-canvas-selection') return false;
  const sourceNodes = array(payload.nodes).filter((node) => ['text', 'file', 'link', 'group'].includes(node?.type));
  if (!sourceNodes.length) return false;
  const bounds = canvasSelectionBounds(sourceNodes);
  if (!bounds) return false;
  const centerX = (bounds.left + bounds.right) / 2;
  const centerY = (bounds.top + bounds.bottom) / 2;
  state.unitCanvas.pasteCount = (state.unitCanvas.pasteCount || 0) + 1;
  const cascade = Math.min(160, state.unitCanvas.pasteCount * 24);
  const offsetX = Number(point.x) - centerX + cascade;
  const offsetY = Number(point.y) - centerY + cascade;
  const idMap = new Map();
  const nodes = sourceNodes.map((source) => {
    const node = structuredClone(source);
    idMap.set(source.id, canvasHexId());
    node.id = idMap.get(source.id);
    node.x = Math.round((Number(source.x) || 0) + offsetX);
    node.y = Math.round((Number(source.y) || 0) + offsetY);
    node.width = Math.max(1, Math.round(Number(source.width) || 320));
    node.height = Math.max(1, Math.round(Number(source.height) || 180));
    return node;
  });
  const edges = array(payload.edges).filter((edge) => idMap.has(edge.fromNode) && idMap.has(edge.toNode)).map((source) => ({
    ...structuredClone(source),
    id: canvasHexId(),
    fromNode: idMap.get(source.fromNode),
    toNode: idMap.get(source.toNode),
  }));
  recordCanvasHistory();
  state.unitCanvas.document.nodes.push(...nodes);
  state.unitCanvas.document.edges.push(...edges);
  for (const source of sourceNodes) {
    const resolved = payload.resolvedFiles?.[source.id];
    if (resolved) state.unitCanvas.resolvedFiles[idMap.get(source.id)] = resolved;
  }
  ensureCanvasWorldContains(nodes);
  state.unitCanvas.selectedNodeIds = new Set(nodes.map((node) => node.id));
  state.unitCanvas.selectedNodeId = nodes[0].id;
  state.unitCanvas.selectedEdgeId = '';
  markCanvasDirty(`已粘贴 ${nodes.length} 个节点`);
  renderUnitCanvas();
  return true;
}

function duplicateSelectedCanvasNodes() {
  const payload = canvasSelectionPayload();
  const bounds = canvasSelectionBounds();
  if (!payload || !bounds) return toast('请先选择要创建副本的节点。', 'warning');
  state.unitCanvas.pasteCount = 0;
  pasteCanvasPayload(payload, {
    x: (bounds.left + bounds.right) / 2 + 32,
    y: (bounds.top + bounds.bottom) / 2 + 32,
  });
}

function setSelectedCanvasColor(color) {
  const nodes = canvasSelectedNodes();
  const edge = array(state.unitCanvas.document?.edges).find((entry) => entry.id === state.unitCanvas.selectedEdgeId);
  if (!nodes.length && !edge) return toast('请先选择一个节点或连线。', 'warning');
  recordCanvasHistory();
  for (const node of nodes) {
    if (color) node.color = color;
    else delete node.color;
  }
  if (edge) {
    if (color) edge.color = color;
    else delete edge.color;
  }
  state.unitCanvas.colorMenuNodeId = '';
  markCanvasDirty(edge ? '已修改连线颜色' : `已修改 ${nodes.length} 个节点的颜色`);
  renderUnitCanvas();
}

function createCanvasConnection(fromNodeId, fromSide, toNodeId, toSide) {
  if (!state.unitCanvas.document || !fromNodeId || !toNodeId || fromNodeId === toNodeId) return null;
  const fromNode = canvasNode(fromNodeId);
  const toNode = canvasNode(toNodeId);
  if (!fromNode || !toNode) return null;
  const inferred = inferredCanvasSides(fromNode, toNode);
  const resolvedFromSide = CANVAS_SIDES.includes(fromSide) ? fromSide : inferred[0];
  const resolvedToSide = CANVAS_SIDES.includes(toSide) ? toSide : inferred[1];
  const duplicate = state.unitCanvas.document.edges.find((edge) => (
    edge.fromNode === fromNodeId && edge.toNode === toNodeId
    && (edge.fromSide || inferred[0]) === resolvedFromSide
    && (edge.toSide || inferred[1]) === resolvedToSide
  ));
  if (duplicate) {
    selectCanvasEdge(duplicate.id);
    return duplicate;
  }
  recordCanvasHistory();
  const edge = {
    id: canvasHexId(),
    fromNode: fromNodeId,
    fromSide: resolvedFromSide,
    fromEnd: 'none',
    toNode: toNodeId,
    toSide: resolvedToSide,
    toEnd: 'arrow',
  };
  state.unitCanvas.document.edges.push(edge);
  state.unitCanvas.selectedNodeIds = new Set();
  state.unitCanvas.selectedNodeId = '';
  state.unitCanvas.selectedEdgeId = edge.id;
  markCanvasDirty('已新增节点连线');
  renderUnitCanvas();
  return edge;
}

function toggleCanvasConnectMode() {
  state.unitCanvas.connectMode = !state.unitCanvas.connectMode;
  state.unitCanvas.connectFromNodeId = '';
  state.unitCanvas.connectFromSide = 'right';
  state.unitCanvas.pointer = null;
  if (state.unitCanvas.connectMode) state.unitCanvas.tool = 'select';
  renderUnitCanvas();
}

function connectCanvasNode(nodeId, side = '') {
  if (!state.unitCanvas.connectMode) return false;
  if (!state.unitCanvas.connectFromNodeId) {
    state.unitCanvas.connectFromNodeId = nodeId;
    state.unitCanvas.connectFromSide = CANVAS_SIDES.includes(side) ? side : 'right';
    selectCanvasNode(nodeId);
    renderUnitCanvas();
    return true;
  }
  const fromNodeId = state.unitCanvas.connectFromNodeId;
  const fromSide = state.unitCanvas.connectFromSide;
  if (fromNodeId !== nodeId) createCanvasConnection(fromNodeId, fromSide, nodeId, side);
  state.unitCanvas.connectMode = false;
  state.unitCanvas.connectFromNodeId = '';
  state.unitCanvas.connectFromSide = 'right';
  renderUnitCanvas();
  return true;
}

function canvasFileNodeSize(file = {}) {
  if (file.mediaType === 'video') return { width: 480, height: 300 };
  if (file.mediaType === 'audio') return { width: 380, height: 150 };
  if (file.mediaType === 'image') return { width: 420, height: 320 };
  return { width: 380, height: 220 };
}

function insertCanvasImportedFiles(files, point, message) {
  const entries = array(files);
  if (!entries.length || !state.unitCanvas.document) return [];
  const start = point || state.unitCanvas.dropWorldPoint || canvasViewportCenterPoint();
  recordCanvasHistory();
  const nodes = entries.map((file, index) => {
    const size = canvasFileNodeSize(file);
    const column = index % 3;
    const row = Math.floor(index / 3);
    const node = {
      id: canvasHexId(),
      type: 'file',
      x: Math.round(start.x + column * 460),
      y: Math.round(start.y + row * 350),
      width: size.width,
      height: size.height,
      color: file.mediaType === 'video' ? '6' : file.mediaType === 'audio' ? '2' : '5',
      file: file.file,
    };
    state.unitCanvas.resolvedFiles[node.id] = file.path;
    return node;
  });
  state.unitCanvas.document.nodes.push(...nodes);
  ensureCanvasWorldContains(nodes);
  state.unitCanvas.selectedNodeIds = new Set(nodes.map((node) => node.id));
  state.unitCanvas.selectedNodeId = nodes[0].id;
  state.unitCanvas.selectedEdgeId = '';
  markCanvasDirty(message || `已放入 ${nodes.length} 个文件`);
  renderUnitCanvas();
  return nodes;
}

async function importCanvasImages(filePaths, point = null) {
  if (!filePaths?.length || !state.unitCanvas.document) return;
  try {
    const result = await callApi('importUnitCanvasFiles', {
      projectId: state.currentProject?.id,
      unitId: state.unitCanvas.unitId,
      filePaths,
    });
    insertCanvasImportedFiles(result.files, point, `已放入 ${array(result.files).length} 个媒体或资料文件`);
  } catch (error) {
    toast(safeMessage(error), 'error');
  } finally {
    ui.unitCanvasFileInput.value = '';
    state.unitCanvas.dropWorldPoint = null;
  }
}

async function importCanvasClipboardImage(point = null) {
  if (!state.unitCanvas.document) return false;
  try {
    const result = await callApi('saveClipboardImage', {
      projectId: state.currentProject?.id,
      unitId: state.unitCanvas.unitId,
    });
    if (!array(result.files).length) return false;
    insertCanvasImportedFiles(result.files, point, '已粘贴剪贴板图片');
    return true;
  } catch (error) {
    toast(safeMessage(error), 'error');
    return false;
  }
}

function parseCanvasClipboard(event) {
  const custom = event?.clipboardData?.getData(CANVAS_CLIPBOARD_MIME);
  if (custom) {
    try { return JSON.parse(custom); } catch {}
  }
  return null;
}

async function pasteCanvasSelection(event = null) {
  if (!canvasIsOpen() || canvasInputTarget(document.activeElement)) return false;
  const point = state.unitCanvas.lastPointerWorld || canvasViewportCenterPoint();
  const payload = parseCanvasClipboard(event);
  if (payload) {
    event?.preventDefault();
    return pasteCanvasPayload(payload, point);
  }
  const files = [...(event?.clipboardData?.files || [])];
  const filePaths = droppedFilePaths(files);
  if (filePaths.length) {
    event?.preventDefault();
    await importCanvasImages(filePaths, point);
    return true;
  }
  const hasImage = [...(event?.clipboardData?.items || [])].some((item) => item.type?.startsWith('image/'));
  if (hasImage) {
    event?.preventDefault();
    return importCanvasClipboardImage(point);
  }
  const text = event?.clipboardData?.getData('text/plain') || '';
  if (text.trim()) {
    event?.preventDefault();
    addCanvasTextNode(point, text);
    return true;
  }
  if (state.unitCanvas.clipboard) {
    event?.preventDefault();
    return pasteCanvasPayload(state.unitCanvas.clipboard, point);
  }
  return false;
}

async function saveCurrentUnitCanvas() {
  if (!state.unitCanvas.document || state.unitCanvas.saving) return;
  state.unitCanvas.saving = true;
  ui.saveUnitCanvasButton.disabled = true;
  ui.unitCanvasSaveState.textContent = '正在保存并解析改动…';
  try {
    const result = await callApi('saveUnitCanvas', {
      projectId: state.currentProject?.id,
      unitId: state.unitCanvas.unitId,
      expectedCanvasSha256: state.unitCanvas.canvasSha256,
      canvas: state.unitCanvas.document,
    });
    if (result.workbenchProject) state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
    const refreshed = result.canvasState || result.canvas || await callApi('getUnitCanvas', {
      projectId: state.currentProject?.id,
      unitId: state.unitCanvas.unitId,
    });
    state.unitCanvas.canvasSha256 = refreshed.canvasSha256 || result.canvasSha256 || '';
    state.unitCanvas.document = structuredClone(refreshed.canvas || state.unitCanvas.document);
    state.unitCanvas.resolvedFiles = { ...(refreshed.resolvedFiles || state.unitCanvas.resolvedFiles) };
    state.unitCanvas.dirty = false;
    ui.unitCanvasSaveState.textContent = result.semanticChanged
      ? (result.reanalysisQueued ? '已保存，已按新内容进入更新队列' : '已保存，内容改动已登记')
      : '已保存';
    ui.unitCanvasDiffSummary.textContent = result.summary || '画布内容没有变化';
    renderUnitCanvas();
    renderSidebar();
    toast(result.semanticChanged
      ? (result.reanalysisQueued ? '画布内容已应用，当前 Unit 已进入更新任务。' : '画布内容已保存并纳入当前 Unit 的后续分析。')
      : '画布排版已保存，不会重新运行内容分析。', 'success');
  } catch (error) {
    ui.unitCanvasSaveState.textContent = '保存失败';
    ui.saveUnitCanvasButton.disabled = false;
    toast(safeMessage(error), 'error');
  } finally {
    state.unitCanvas.saving = false;
  }
}

async function prepareCurrentUnit(unitId) {
  if (!state.currentProject?.id || !unitId) return;
  try {
    const result = await callApi('prepareUnit', { projectId: state.currentProject.id, unitId });
    if (result.workbenchProject) state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
    renderAll();
    toast(`${unitId} 已开始分析与准备，只到渲染前文件完整为止。`, 'success');
  } catch (error) { toast(safeMessage(error), 'error'); }
}

async function retryUnit(unitId, taskId = '') {
  try {
    const projectId = state.currentProject?.id;
    const result = await callApi('retryUnitTask', { projectId, unitId, taskId });
    if (state.currentProject?.id !== projectId) return;
    if (result.workbenchProject) state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
    renderSidebar();
    if (result.queued) toast(taskId ? '已用当前连接重新提交这条任务。' : `${unitId} 已重新进入后台队列。`, 'success');
  } catch (error) { toast(safeMessage(error), 'error'); }
}

async function cancelRunningTask(unitId, taskId, skillId = '') {
  if (!state.currentProject?.id || !unitId || !taskId) return;
  try {
    const result = await callApi('cancelUnitTask', { projectId: state.currentProject.id, unitId, taskId, skillId });
    if (result.workbenchProject && result.projectId === state.currentProject.id) {
      state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
    }
    renderAll();
    toast('任务已取消，Codex 执行已中断；其他文章的任务继续运行。', 'success');
  } catch (error) { toast(`任务取消失败：${safeMessage(error)}`, 'error'); }
}

async function attachMaterial(unitId, slotId, filePaths = []) {
  try {
    const result = await callApi('attachUnitMaterial', { projectId: state.currentProject?.id, unitId, slotId, filePaths });
    if (result.canceled) return;
    if (result.workbenchProject) state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
    renderSidebar();
    toast(`素材已放入 ${unitId}，后台将继续检查和制作。`, 'success');
  } catch (error) { toast(safeMessage(error), 'error'); }
}

function setSidebarView(view) {
  if (!['tasks', 'products', 'outline'].includes(view)) return;
  state.sidebarView = view;
  localStorage.setItem('writer.sidebarView', view);
  renderSidebar();
}

function droppedFilePaths(fileList) {
  return [...(fileList || [])].map((file) => {
    try { return typeof api?.pathForDroppedFile === 'function' ? api.pathForDroppedFile(file) : file.path || ''; }
    catch { return file.path || ''; }
  }).filter(Boolean);
}

function scheduleTaskRefresh() {
  if (state.taskRefreshTimer) window.clearTimeout(state.taskRefreshTimer);
  state.taskRefreshTimer = window.setTimeout(refreshUnitTasks, TASK_REFRESH_DELAY);
}

async function refreshUnitTasks() {
  state.taskRefreshTimer = null;
  if (window.__workbenchWindowInteracting || document.hidden || state.projectSwitching) {
    deferredTaskRefresh = true;
    return;
  }
  if (state.taskRefreshInFlight || !state.currentProject) return;
  deferredTaskRefresh = false;
  state.taskRefreshInFlight = true;
  try {
    const result = await callApi('listUnitTasks', { projectId: state.currentProject.id });
    if (result.workbenchProject && result.projectId === state.currentProject.id) {
      const fingerprint = `${result.projectId}:${JSON.stringify(result.workbenchProject)}`;
      if (fingerprint === state.taskSnapshotFingerprint) return;
      state.taskSnapshotFingerprint = fingerprint;
      state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
      renderAll();
    }
  } catch {}
  finally { state.taskRefreshInFlight = false; }
}

function onUnitTaskEvent(update = {}) {
  const sequence = Number(update.sequence);
  const sequenceKey = `${firstText(update.writerProjectId, update.projectId, 'unknown-project')}:${firstText(update.unitId, 'unknown-unit')}`;
  const previousSequence = state.lastTaskSequenceByUnit.get(sequenceKey) || 0;
  if (Number.isFinite(sequence) && sequence > 0) {
    if (sequence <= previousSequence) return;
    state.lastTaskSequenceByUnit.set(sequenceKey, sequence);
  }
  if (update.writerProjectId !== state.currentProject?.id) return;
  if (update.type === 'units_purged') {
    refreshUnitTasks();
    return;
  }
  const unit = state.workbenchProject?.units.find((entry) => entry.id === update.unitId);
  if (unit && Number(unit.revision) === Number(update.unitRevision)) unit.preparation = { ...unit.preparation, ...(update.state || update) };
  renderAll();
  scheduleTaskRefresh();
}

function onProgress(event = {}) {
  const message = firstText(event.message, event.detail, event.label);
  if (message) ui.progressMessage.textContent = message;
  const percent = Number(event.percent ?? event.progress);
  if (Number.isFinite(percent)) ui.progressModalBar.style.width = `${Math.max(2, Math.min(100, percent))}%`;
}

function setActiveSkill(unitId, skillId) {
  if (!unitId || !skillId) return;
  state.activeSkillByUnit.set(unitId, skillId);
  persistSkillSelections();
  renderSidebar();
}

function toggleImageRefinement(unitId, skillId, productId) {
  const key = productKey(unitId, skillId, productId);
  if (state.expandedRefinements.has(key)) state.expandedRefinements.delete(key);
  else state.expandedRefinements.add(key);
  renderSidebar();
  if (state.expandedRefinements.has(key)) window.setTimeout(() => {
    [...ui.unitTaskList.querySelectorAll('[data-refinement-input]')].find((input) => input.dataset.refinementKey === key)?.focus();
  }, 0);
}

async function submitImageRefinement(button) {
  const projectId = state.currentProject?.id;
  const unitId = button.dataset.unitId;
  const skillId = button.dataset.skillId;
  const productId = button.dataset.submitRefinement;
  const instruction = button.closest('.refinement-panel')?.querySelector('[data-refinement-input]')?.value.trim() || '';
  if (!instruction) return toast('请先用一句话告诉 AI 想修改哪里。', 'warning');
  const key = productKey(unitId, skillId, productId);
  if (state.pendingRefinements.has(key)) return;
  state.pendingRefinements.add(key);
  renderSidebar();
  try {
    const result = await callApi('refineImageProduct', { projectId, unitId, skillId, productId, instruction });
    if (result?.workbenchProject && result.projectId === state.currentProject?.id) state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
    state.refinementDrafts.delete(key);
    state.expandedRefinements.delete(key);
    toast(firstText(result?.message, '图片微调任务已排队；你可以继续写作。'), 'success');
    scheduleTaskRefresh();
  } catch (error) {
    toast(`图片微调没有提交：${safeMessage(error)}`, 'error');
  } finally {
    state.pendingRefinements.delete(key);
    renderSidebar();
  }
}

function bindEvents() {
  ui.newProjectButton.addEventListener('click', openCreateProject);
  ui.projectSelect.addEventListener('change', () => {
    const selectedValue = ui.projectSelect.value;
    if (selectedValue === MORE_PROJECTS_OPTION_VALUE) {
      const current = activeProjectId();
      ui.projectSelect.value = state.projects.some((project) => project.id === current) ? current : '';
      openAllProjectsModal();
      return;
    }
    selectProject(selectedValue);
  });
  ui.allProjectsSearchInput?.addEventListener('input', renderAllProjectsModal);
  ui.allProjectsList?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-select-project-id]');
    if (!button) return;
    const projectId = button.dataset.selectProjectId;
    closeModal(ui.allProjectsModal);
    if (projectId && projectId !== activeProjectId()) selectProject(projectId);
  });
  ui.allProjectsModal?.addEventListener('click', (event) => {
    if (event.target === ui.allProjectsModal) closeModal(ui.allProjectsModal);
  });
  ui.sharedAssetsButton?.addEventListener('click', () => openSharedAssetsModal('manage'));
  for (const eventName of ['dragenter', 'dragover']) {
    ui.sharedAssetsButton?.addEventListener(eventName, (event) => {
      event.preventDefault();
      if (!ui.sharedAssetsButton.disabled) ui.sharedAssetsButton.classList.add('is-dragging');
    });
  }
  ui.sharedAssetsButton?.addEventListener('dragleave', (event) => {
    if (!ui.sharedAssetsButton.contains(event.relatedTarget)) ui.sharedAssetsButton.classList.remove('is-dragging');
  });
  ui.sharedAssetsButton?.addEventListener('drop', (event) => {
    event.preventDefault();
    ui.sharedAssetsButton.classList.remove('is-dragging');
    if (ui.sharedAssetsButton.disabled) return;
    uploadSharedAssetFiles(event.dataTransfer?.files);
  });
  ui.selectionIntentSharedAssetsButton?.addEventListener('click', (event) => {
    event.stopPropagation();
    openSharedAssetsModal('pick');
  });
  ui.sharedAssetsDropZone?.addEventListener('click', (event) => {
    if (event.target !== ui.sharedAssetsFileInput) ui.sharedAssetsFileInput?.click();
  });
  ui.sharedAssetsDropZone?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); ui.sharedAssetsFileInput?.click(); }
  });
  ui.sharedAssetsFileInput?.addEventListener('change', () => {
    if (ui.sharedAssetsFileInput.files?.length) uploadSharedAssetFiles(ui.sharedAssetsFileInput.files);
    ui.sharedAssetsFileInput.value = '';
  });
  for (const eventName of ['dragenter', 'dragover']) {
    ui.sharedAssetsDropZone?.addEventListener(eventName, (event) => {
      event.preventDefault();
      ui.sharedAssetsDropZone.classList.add('is-dragging');
    });
  }
  ui.sharedAssetsDropZone?.addEventListener('dragleave', (event) => {
    if (!ui.sharedAssetsDropZone.contains(event.relatedTarget)) ui.sharedAssetsDropZone.classList.remove('is-dragging');
  });
  ui.sharedAssetsDropZone?.addEventListener('drop', (event) => {
    event.preventDefault();
    ui.sharedAssetsDropZone.classList.remove('is-dragging');
    uploadSharedAssetFiles(event.dataTransfer?.files);
  });
  ui.sharedAssetsGrid?.addEventListener('click', (event) => {
    const pickBtn = event.target.closest('[data-pick-shared-asset]');
    if (pickBtn) {
      attachSharedAssetToDraft(pickBtn.dataset.pickSharedAsset);
      return;
    }
    const removeBtn = event.target.closest('[data-remove-shared-asset]');
    if (removeBtn) {
      deleteSharedAsset(removeBtn.dataset.removeSharedAsset);
    }
  });
  ui.openProjectFolderButton.addEventListener('click', () => openLocalPath(firstText(state.workbenchProject?.projectRoot, state.currentProject?.path)));
  ui.deleteProjectButton.addEventListener('click', deleteCurrentProject);
  ui.proofreadButton.addEventListener('click', () => reviewDocument('proofread'));
  ui.polishButton.addEventListener('click', openPolishSetup);
  byId('polishSetupForm').addEventListener('submit', submitPolishSetup);
  ui.importAudioButton.addEventListener('click', importAudioForEditing);
  ui.settingsButton.addEventListener('click', openSettings);
  ui.toggleUnitPanelButton.addEventListener('click', () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    localStorage.setItem('writer.sidebarCollapsed', String(state.sidebarCollapsed));
    renderSidebarState();
  });
  ui.editor.addEventListener('input', onEditorInput);
  ui.editor.addEventListener('keydown', onEditorKeydown);
  // Native selection paints its own text, so only one layer can paint glyphs.
  ui.editor.addEventListener('selectionchange', syncEditorSelectionPaint);
  ui.editorCanvas.addEventListener('pointerdown', clearCreativeIntentFocus);
  ui.editor.addEventListener('beforeinput', clearCreativeIntentFocus);
  ui.editor.addEventListener('click', () => {
    clearCreativeIntentFocus();
    renderSidebar();
    if (ui.editor.selectionStart === ui.editor.selectionEnd) closeSelectionIntentPopover();
  });
  ui.editor.addEventListener('pointerup', () => window.requestAnimationFrame(openSelectionIntentPopover));
  ui.editor.addEventListener('keyup', (event) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) renderSidebar();
    if (event.shiftKey || ui.editor.selectionStart !== ui.editor.selectionEnd) window.requestAnimationFrame(openSelectionIntentPopover);
  });
  ui.editor.addEventListener('scroll', () => {
    syncEditorHighlightsScroll();
    scheduleSelectionIntentPosition();
    hideIntentResultPreview();
  }, { passive: true });
  ui.editor.addEventListener('mousemove', (event) => {
    if (state.selectionIntentDraft || ui.editor.selectionStart !== ui.editor.selectionEnd) return hideIntentResultPreview();
    const entry = creativeIntentAtPoint(event.clientX, event.clientY);
    if (entry) showIntentResultPreview(entry);
    else scheduleIntentPreviewHide();
  });
  ui.editor.addEventListener('mouseleave', (event) => {
    if (!ui.intentResultPreview.contains(event.relatedTarget)) scheduleIntentPreviewHide();
  });
  ui.intentResultPreview.addEventListener('mouseenter', cancelIntentPreviewHide);
  ui.intentResultPreview.addEventListener('mouseleave', scheduleIntentPreviewHide);
  ui.intentResultPreview.addEventListener('click', (event) => {
    const edit = event.target.closest('[data-edit-preview-intent]');
    const remove = event.target.closest('[data-delete-preview-intent]');
    if (edit) {
      event.stopPropagation();
      const unit = state.workbenchProject.units.find(entry => entry.id === edit.dataset.unitId);
      const intent = unit?.creativeIntents.find(entry => entry.intentId === edit.dataset.editPreviewIntent);
      if (!intent) return;
      ui.editor.setSelectionRange(Number(unit.sourceSpan.start) + intent.start, Number(unit.sourceSpan.start) + intent.end);
      void openSelectionIntentPopover(intent.intentId);
      return;
    }
    if (remove) {
      const projectId = state.currentProject?.id;
      const unitId = remove.dataset.unitId;
      const intentId = remove.dataset.deletePreviewIntent;
      remove.disabled = true;
      void (async () => {
        try {
          if (!(await flushSave())) return;
          const result = await callApi('deleteSelectionIntent', { projectId, unitId, intentId });
          if (state.currentProject?.id !== projectId) return;
          state.workbenchProject = normalizeWorkbenchProject(result.workbenchProject);
          hideIntentResultPreview();
          renderAll();
          scheduleEditorHighlights();
          scheduleActiveDocumentPublish(0, true);
        } catch (error) {
          toast(`删除记录失败：${safeMessage(error)}`, 'error');
        } finally { remove.disabled = false; }
      })();
      return;
    }
    const openPathButton = event.target.closest('[data-open-path]');
    if (openPathButton) return openLocalPath(openPathButton.dataset.openPath);
    const openUrlButton = event.target.closest('[data-open-url]');
    if (openUrlButton) return openExternalUrl(openUrlButton.dataset.openUrl);
  });
  window.addEventListener('resize', () => {
    scheduleSelectionIntentPosition();
    scheduleEditorHighlights();
    hideIntentResultPreview();
  }, { passive: true });

  ui.selectionIntentModeGroup.addEventListener('click', (event) => {
    const button = event.target.closest('[data-intent-type]');
    if (button) setSelectionIntentMode(button.dataset.intentType);
  });
  ui.addSelectionToTaskButton.addEventListener('click', () => {
    const draft = state.selectionIntentDraft;
    if (!draft) return;
    draft.instruction = ui.selectionIntentInstruction.value;
    state.selectionTaskBasket = draft;
    renderSelectionTaskRanges();
    closeSelectionIntentPopover({ keepDraft: true });
    ui.editor.focus(); ui.editor.setSelectionRange(draft.anchorEnd ?? draft.end, draft.anchorEnd ?? draft.end);
  });
  ui.resumeSelectionTaskButton.addEventListener('click', () => {
    if (state.selectionTaskBasket?.projectId !== state.currentProject?.id) return toast('请回到组合所属文稿，或取消组合后重新划选。', 'warning');
    state.selectionIntentDraft = state.selectionTaskBasket;
    ui.selectionIntentPopover.hidden = false;
    ui.selectionIntentInstruction.value = state.selectionIntentDraft.instruction;
    renderSelectionTaskRanges(); renderSelectionIntentView(); scheduleSelectionIntentPosition();
  });
  ui.discardSelectionTaskButton.addEventListener('click', () => {
    state.selectionTaskBasket = null; closeSelectionIntentPopover(); releaseSelectionIntentObjectUrls(); renderSelectionTaskRanges();
  });
  ui.selectionTaskRanges.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-task-range]');
    if (!button || !state.selectionIntentDraft) return;
    state.selectionIntentDraft.taskRanges.splice(Number(button.dataset.removeTaskRange), 1);
    renderSelectionTaskRanges();
  });
  ui.viewSelectionTasksButton.addEventListener('click', () => { ui.selectionExistingTasks.hidden = !ui.selectionExistingTasks.hidden; });
  ui.selectionExistingTasks.addEventListener('click', (event) => {
    const button = event.target.closest('[data-view-intent], [data-edit-intent]');
    if (!button) return;
    if (button.dataset.editIntent) {
      if (state.selectionTaskBasket) return toast('请先完成或取消当前组合，再编辑旧任务。', 'warning');
      const owner = state.workbenchProject.units.find((unit) => unit.id === button.dataset.ownerUnit);
      const intent = owner.creativeIntents.find((entry) => entry.intentId === button.dataset.editIntent);
      ui.editor.setSelectionRange(Number(owner.sourceSpan.start) + intent.start, Number(owner.sourceSpan.start) + intent.end);
      openSelectionIntentPopover(intent.intentId);
    } else { closeSelectionIntentPopover(); focusCreativeIntent(button.dataset.viewIntent, button.dataset.ownerUnit); }
  });
  ui.selectionIntentInstruction.addEventListener('input', () => {
    if (state.selectionIntentDraft) {
      state.selectionIntentDraft.instruction = ui.selectionIntentInstruction.value;
      state.selectionIntentDraft.instructionsByTab[state.selectionIntentDraft.selectionTab] = ui.selectionIntentInstruction.value;
    }
  });
  ui.selectionIntentInstruction.addEventListener('paste', pasteSelectionIntentImages);
  ui.selectionIntentSkillButton.addEventListener('click', () => openSelectionIntentSkillPicker().catch((error) => toast(safeMessage(error), 'error')));
  ui.selectionIntentSkillSummary.addEventListener('click', (event) => {
    if (!event.target.closest('[data-clear-intent-skill]') || !state.selectionIntentDraft) return;
    state.selectionIntentDraft.atomicSkill = null;
    renderSelectionIntentSkillSummary();
  });
  ui.closeSelectionIntentSkillModalButton.addEventListener('click', closeSelectionIntentSkillPicker);
  ui.selectionIntentSkillSearchInput.addEventListener('input', () => {
    state.selectionIntentSkillSearch = ui.selectionIntentSkillSearchInput.value;
    renderSelectionIntentSkillPicker();
  });
  ui.selectionIntentSkillCategories.addEventListener('click', (event) => {
    const button = event.target.closest('[data-intent-skill-category]');
    if (!button) return;
    state.selectionIntentSkillCategory = button.dataset.intentSkillCategory;
    renderSelectionIntentSkillPicker();
  });
  ui.selectionIntentSkillGrid.addEventListener('click', (event) => {
    const referenceButton = event.target.closest('[data-intent-skill-reference]');
    if (referenceButton) {
      state.selectionIntentSkillPreviews.set(referenceButton.dataset.skillId, referenceButton.dataset.intentSkillReference);
      renderSelectionIntentSkillPicker();
      return;
    }
    const selectButton = event.target.closest('[data-select-intent-skill]');
    if (!selectButton || !state.selectionIntentDraft) return;
    const skill = canvasCatalogSkill(selectButton.dataset.selectIntentSkill);
    if (!skill) return toast('这个原子化技能已经不在目录中。', 'warning');
    const references = array(skill.references);
    const referenceId = state.selectionIntentSkillPreviews.get(skill.id);
    const reference = references.find((entry) => entry.id === referenceId) || references[0] || null;
    state.selectionIntentDraft.atomicSkill = {
      skillId: skill.id,
      title: skill.title,
      category: skill.category,
      relativePath: skill.relativePath,
      selectedReferenceId: reference?.id || '',
      selectedReferenceName: reference?.name || '',
      selectedReferenceRelativePath: reference?.relativePath || '',
    };
    renderSelectionIntentSkillSummary();
    closeSelectionIntentSkillPicker();
    toast(`已选择原子化技能：${skill.title}`, 'success');
  });
  ui.selectionIntentDropZone.addEventListener('click', (event) => {
    if (event.target !== ui.selectionIntentFileInput) ui.selectionIntentFileInput.click();
  });
  ui.selectionIntentDropZone.addEventListener('keydown', (event) => {
    if (['Enter', ' '].includes(event.key)) { event.preventDefault(); ui.selectionIntentFileInput.click(); }
  });
  for (const eventName of ['dragenter', 'dragover']) ui.selectionIntentDropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    ui.selectionIntentDropZone.classList.add('is-dragging');
  });
  ui.selectionIntentDropZone.addEventListener('dragleave', (event) => {
    if (!ui.selectionIntentDropZone.contains(event.relatedTarget)) ui.selectionIntentDropZone.classList.remove('is-dragging');
  });
  ui.selectionIntentDropZone.addEventListener('drop', (event) => {
    event.preventDefault();
    event.stopPropagation();
    ui.selectionIntentDropZone.classList.remove('is-dragging');
    addSelectionIntentFiles(event.dataTransfer?.files);
  });
  ui.selectionIntentFileInput.addEventListener('change', () => {
    addSelectionIntentFiles(ui.selectionIntentFileInput.files);
    ui.selectionIntentFileInput.value = '';
  });
  ui.selectionIntentAttachmentList.addEventListener('click', (event) => {
    const edit = event.target.closest('[data-intent-edit-purpose]');
    const remove = event.target.closest('[data-intent-remove-attachment]');
    const cancel = event.target.closest('[data-intent-cancel-purpose]');
    const draft = state.selectionIntentDraft;
    if (!draft) return;
    if (edit) {
      const index = Number(edit.dataset.intentEditPurpose);
      draft.attachments[index].editingPurpose = true;
      renderSelectionIntentAttachments();
      window.setTimeout(() => ui.selectionIntentAttachmentList.querySelector(`[data-intent-purpose-input="${index}"]`)?.focus(), 0);
    } else if (remove) {
      const index = Number(remove.dataset.intentRemoveAttachment);
      const [removed] = draft.attachments.splice(index, 1);
      if (removed?.previewUrl && state.selectionIntentObjectUrls.has(removed.previewUrl)) {
        URL.revokeObjectURL(removed.previewUrl);
        state.selectionIntentObjectUrls.delete(removed.previewUrl);
      }
      renderSelectionIntentAttachments();
    } else if (cancel) {
      const index = Number(cancel.dataset.intentCancelPurpose);
      draft.attachments[index].editingPurpose = false;
      renderSelectionIntentAttachments();
    }
  });
  ui.selectionIntentCancelButton.addEventListener('click', () => {
    if (['execution', 'image_generation'].includes(state.selectionIntentDraft?.view)) return returnToSelectionRecord();
    closeSelectionIntentPopover();
  });
  ui.selectionIntentSaveButton.addEventListener('click', () => confirmSelectionIntent({ execute: false }));
  ui.selectionIntentWebSearchButton.addEventListener('click', () => confirmSelectionIntent({ execute: true, executionType: 'web_search' }));
  ui.selectionIntentConfirmButton.addEventListener('click', () => {
    const draft = state.selectionIntentDraft;
    if (!draft) return;
    if (isAnnotationIntentMode(draft.mode)) return confirmSelectionIntent({ execute: false });
    if (draft.selectionTab === 'image_generation' || draft.view === 'image_generation') return confirmSelectionIntent({ execute: true, executionType: 'image_generation' });
    if (draft.view !== 'execution') return openSelectionExecutionWindow();
    return confirmSelectionIntent({ execute: true, executionType: 'image_generation' });
  });
  document.querySelector('.markdown-toolbar').addEventListener('click', (event) => {
    const button = event.target.closest('[data-md-command]');
    if (button) applyMarkdownCommand(button.dataset.mdCommand);
  });

  ui.projectDropZone.addEventListener('click', () => ui.projectFileInput.click());
  ui.projectDropZone.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); ui.projectFileInput.click(); } });
  ui.projectFileInput.addEventListener('change', () => acceptProjectFile(ui.projectFileInput.files?.[0]));
  for (const eventName of ['dragenter', 'dragover']) ui.projectDropZone.addEventListener(eventName, (event) => { event.preventDefault(); ui.projectDropZone.classList.add('is-dragging'); });
  for (const eventName of ['dragleave', 'drop']) ui.projectDropZone.addEventListener(eventName, (event) => { event.preventDefault(); ui.projectDropZone.classList.remove('is-dragging'); });
  ui.projectDropZone.addEventListener('drop', (event) => acceptProjectFile(event.dataTransfer?.files?.[0]));
  ui.confirmCreateProjectButton.addEventListener('click', createProject);

  ui.refreshCodexButton.addEventListener('click', refreshCodex);
  ui.loginCodexButton.addEventListener('click', loginCodex);
  ui.codexModel.addEventListener('change', () => renderCodexModelDetails({ reset: true }));
  ui.saveSettingsButton.addEventListener('click', saveSettings);

  ui.unitTaskList.addEventListener('click', async (event) => {
    if (event.target.closest('[data-clear-focused-intent]')) { state.focusedIntentId = ''; return renderSidebar(); }
    const focusButton = event.target.closest('[data-focus-intent]');
    if (focusButton) return focusCreativeIntent(focusButton.dataset.focusIntent, focusButton.dataset.ownerUnit, focusButton.dataset.focusView || 'tasks');
    const productToggle = event.target.closest('[data-toggle-product]');
    if (productToggle) return toggleProduct(productToggle);
    const linkedText = event.target.closest('[data-research-options]');
    if (linkedText) return showResearchSources(linkedText);
    const viewButton = event.target.closest('[data-sidebar-view]');
    if (viewButton) return setSidebarView(viewButton.dataset.sidebarView);
    const prepareButton = event.target.closest('[data-prepare-unit]');
    if (prepareButton) return prepareCurrentUnit(prepareButton.dataset.prepareUnit);
    const canvasButton = event.target.closest('[data-open-unit-canvas]');
    if (canvasButton) return openUnitCanvas(canvasButton.dataset.openUnitCanvas);
    const openPathButton = event.target.closest('[data-open-path]');
    if (openPathButton) return openLocalPath(openPathButton.dataset.openPath);
    const openUrlButton = event.target.closest('[data-open-url]');
    if (openUrlButton) return openExternalUrl(openUrlButton.dataset.openUrl);
    const skillButton = event.target.closest('[data-select-skill]');
    if (skillButton) return setActiveSkill(skillButton.dataset.unitId, skillButton.dataset.selectSkill);
    const refineButton = event.target.closest('[data-toggle-refine]');
    if (refineButton) return toggleImageRefinement(refineButton.dataset.unitId, refineButton.dataset.skillId, refineButton.dataset.toggleRefine);
    const submitRefinementButton = event.target.closest('[data-submit-refinement]');
    if (submitRefinementButton) return submitImageRefinement(submitRefinementButton);
    const retryButton = event.target.closest('[data-retry-unit]');
    if (retryButton) return retryUnit(retryButton.dataset.retryUnit);
    const retryTaskButton = event.target.closest('[data-retry-task]');
    if (retryTaskButton) {
      retryTaskButton.disabled = true;
      try {
        await retryUnit(retryTaskButton.dataset.unitId, retryTaskButton.dataset.retryTask);
      } finally {
        retryTaskButton.disabled = false;
      }
      return;
    }
    const cancelTaskButton = event.target.closest('[data-cancel-task]');
    if (cancelTaskButton) return cancelRunningTask(cancelTaskButton.dataset.unitId, cancelTaskButton.dataset.cancelTask, cancelTaskButton.dataset.skillId);
    const materialButton = event.target.closest('[data-attach-material]');
    if (materialButton) return attachMaterial(materialButton.dataset.unitId, materialButton.dataset.attachMaterial);
  });
  ui.closeResearchSourcesButton.addEventListener('click', () => closeModal(ui.researchSourcesModal));
  ui.researchSourcesList.addEventListener('click', (event) => {
    const link = event.target.closest('[data-open-url]');
    if (link) openExternalUrl(link.dataset.openUrl);
  });
  ui.unitTaskList.addEventListener('dragover', (event) => {
    const zone = event.target.closest('[data-material-dropzone]');
    if (!zone) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    zone.classList.add('is-dragging');
  });
  ui.unitTaskList.addEventListener('dragleave', (event) => {
    const zone = event.target.closest('[data-material-dropzone]');
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('is-dragging');
  });
  ui.unitTaskList.addEventListener('drop', (event) => {
    const zone = event.target.closest('[data-material-dropzone]');
    if (!zone) return;
    event.preventDefault();
    zone.classList.remove('is-dragging');
    const filePaths = droppedFilePaths(event.dataTransfer?.files);
    if (!filePaths.length) return toast('没有读取到可登记的本地文件。', 'warning');
    attachMaterial(zone.dataset.unitId, zone.dataset.slotId, filePaths);
  });
  ui.unitTaskList.addEventListener('input', (event) => {
    const input = event.target.closest('[data-refinement-input]');
    if (input?.dataset.refinementKey) state.refinementDrafts.set(input.dataset.refinementKey, input.value);
  });
  ui.unitTaskList.addEventListener('keydown', (event) => {
    const zone = event.target.closest('[data-material-dropzone]');
    if (zone && event.target === zone && ['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      attachMaterial(zone.dataset.unitId, zone.dataset.slotId);
      return;
    }
    const input = event.target.closest('[data-refinement-input]');
    if (!input || event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const submitButton = input.closest('.refinement-panel')?.querySelector('[data-submit-refinement]');
    if (submitButton) submitImageRefinement(submitButton);
  });

  bindUnitCanvasEvents();

  document.addEventListener('click', (event) => {
    const closeButton = event.target.closest('[data-close-modal]');
    if (closeButton) closeModal(byId(closeButton.dataset.closeModal));
    if (event.target === ui.selectionIntentSkillModal) {
      closeSelectionIntentSkillPicker();
      return;
    }
    if (event.target === ui.unitCanvasModal) closeUnitCanvas();
    else if (event.target.classList.contains('modal-backdrop') && event.target !== ui.progressModal) closeModal(event.target);
    const clickPath = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const clickedInsideIntentSkillModal = clickPath.includes(ui.selectionIntentSkillModal) || ui.selectionIntentSkillModal.contains(event.target);
    const clickedInsideSharedAssetsModal = clickPath.includes(ui.sharedAssetsModal) || ui.sharedAssetsModal.contains(event.target);
    const clickedInsideIntentPopover = clickPath.includes(ui.selectionIntentPopover) || ui.selectionIntentPopover.contains(event.target) || ui.selectionTaskDock.contains(event.target) || clickedInsideIntentSkillModal || clickedInsideSharedAssetsModal;
    if (!ui.selectionIntentPopover.hidden && !clickedInsideIntentPopover && event.target !== ui.editor) {
      closeSelectionIntentPopover();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!ui.sharedAssetsModal.hidden) {
        closeModal(ui.sharedAssetsModal);
        event.preventDefault();
        return;
      }
      if (!ui.selectionIntentSkillModal.hidden) {
        closeSelectionIntentSkillPicker();
        event.preventDefault();
        return;
      }
      closeSelectionIntentPopover();
      if (!ui.unitCanvasModal.hidden) {
        if (handleCanvasEscape()) {
          event.preventDefault();
          return;
        }
        closeUnitCanvas();
        return;
      }
      document.querySelectorAll('.modal-backdrop:not([hidden])').forEach((modal) => { if (modal !== ui.progressModal && modal !== ui.unitCanvasModal) closeModal(modal); });
    }
  });

  ui.minimizeButton.addEventListener('click', () => callApi('minimize').catch(() => {}));
  ui.maximizeButton.addEventListener('click', () => callApi('toggleMaximize').catch(() => {}));
  ui.closeButton.addEventListener('click', async () => {
    if (!ui.unitCanvasModal.hidden && state.unitCanvas.dirty && !(await closeUnitCanvas())) return;
    if (!(await flushSave())) return;
    state.allowWindowClose = true;
    callApi('close').catch((error) => { state.allowWindowClose = false; toast(safeMessage(error), 'error'); });
  });

  if (typeof api.onProgress === 'function') state.unsubscribers.push(api.onProgress(onProgress));
  if (typeof api.onCodexStatus === 'function') state.unsubscribers.push(api.onCodexStatus((update = {}) => {
    state.modelSettings.codex.status = { ...state.modelSettings.codex.status, ...(update.status || {}) };
    state.modelSettings.codex.runtime = { ...state.modelSettings.codex.runtime, ...(update.runtime || {}) };
    if (Array.isArray(update.models)) {
      state.modelSettings.codex.models = update.models;
      const currentId = state.modelSettings.codex.selection?.modelId || '';
      if (currentId && !update.models.some((model) => model.id === currentId)) {
        const fallback = update.models.find((model) => model.isDefault) || update.models[0];
        state.modelSettings.codex.selection = {
          modelId: fallback?.id || '',
          reasoningEffort: fallback?.defaultReasoningEffort || '',
          serviceTier: '',
        };
      }
    }
    renderCodexHeader();
    if (!ui.settingsModal.hidden) renderSettings();
  }));
  if (typeof api.onUnitTaskEvent === 'function') state.unsubscribers.push(api.onUnitTaskEvent(onUnitTaskEvent));
  if (typeof api.onOpenUnitCanvas === 'function') state.unsubscribers.push(api.onOpenUnitCanvas(async (payload = {}) => {
    const projectId = firstText(payload.projectId);
    const unitId = firstText(payload.unitId);
    if (!projectId || !unitId) return;
    try {
      if (state.currentProject?.id !== projectId) {
        await selectProject(projectId);
        if (state.currentProject?.id !== projectId) return;
      }
      await openUnitCanvas(unitId);
    } catch (error) {
      toast(safeMessage(error), 'error');
    }
  }));
  if (typeof api.onSelectProjectFromHost === 'function') state.unsubscribers.push(api.onSelectProjectFromHost(async (payload = {}) => {
    const projectId = firstText(payload.projectId);
    if (!projectId) return;
    try {
      if (state.currentProject?.id !== projectId) await selectProject(projectId);
      else scheduleActiveDocumentPublish();
    } catch (error) {
      toast(`同步项目选择失败：${safeMessage(error)}`, 'error');
    }
  }));
  if (typeof api.onNarrationApplied === 'function') state.unsubscribers.push(api.onNarrationApplied((payload) => {
    if (payload?.currentProject?.id !== state.currentProject?.id) return;
    if (state.dirty || state.saving) {
      toast('剪辑工作台已写回口播稿。当前编辑仍保留在窗口里，请先复制需要保留的修改。', 'warning');
      return;
    }
    applyPayload(payload, { forceEditor: true, markClean: true });
  }));
  if (typeof api.onProjectDeletedFromHost === 'function') state.unsubscribers.push(api.onProjectDeletedFromHost((payload) => {
    if (!payload?.projects) return;
    applyPayload(payload, { forceEditor: true, markClean: true });
  }));

  window.addEventListener('beforeunload', (event) => {
    if (!state.allowWindowClose && (state.dirty || state.saving || state.selectionIntentSaving || state.unitCanvas.dirty || state.unitCanvas.saving || outlineEditor?.hasPending())) { event.preventDefault(); event.returnValue = ''; return; }
    for (const unsubscribe of state.unsubscribers) if (typeof unsubscribe === 'function') unsubscribe();
    if (state.saveTimer) window.clearTimeout(state.saveTimer);
    if (state.taskRefreshTimer) window.clearTimeout(state.taskRefreshTimer);
    if (state.activeDocumentPublishTimer) window.clearTimeout(state.activeDocumentPublishTimer);
    if (state.selectionIntentPositionFrame) window.cancelAnimationFrame(state.selectionIntentPositionFrame);
    releaseSelectionIntentObjectUrls();
  });

  window.setInterval(() => {
    const active = state.workbenchProject?.units.some((unit) => ['running', 'queued', 'rendering', 'waiting_codex'].includes(statusKey(unit)));
    if (!document.hidden && active && !state.dirty && !state.saving) refreshUnitTasks();
  }, 3000);
  window.setInterval(() => {
    if (!document.hidden && state.currentProject && !state.dirty && !state.saving) refreshUnitTasks();
  }, 10000);
  window.addEventListener('focus', () => {
    if (state.currentProject && !state.dirty && !state.saving) refreshUnitTasks();
  });
}

function initializeWriterPaneDivider() {
  const divider = byId('writerPaneDivider');
  const sidebar = byId('unitSidebar');
  let requestedWidth = Number(localStorage.getItem('writer.sidebarWidth')) || 420;
  let drag = null;
  let layoutFrame = 0;
  function scheduleLayout() {
    if (layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => { layoutFrame = 0; layout(); });
  }
  function layout(width = requestedWidth) {
    const rect = ui.workspace.getBoundingClientRect();
    const max = Math.max(280, rect.width - 356);
    const actual = Math.max(280, Math.min(max, width));
    ui.workspace.style.setProperty('--writer-sidebar-width', `${actual}px`);
    const sidebarRect = sidebar.getBoundingClientRect();
    divider.style.left = `${sidebarRect.left - rect.left - 12}px`;
    divider.setAttribute('aria-valuenow', String(Math.round(actual)));
    divider.setAttribute('aria-valuemin', '280'); divider.setAttribute('aria-valuemax', String(Math.floor(max)));
  }
  divider.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, width: sidebar.getBoundingClientRect().width };
    divider.setPointerCapture(event.pointerId); ui.workspace.classList.add('is-resizing'); event.preventDefault();
  });
  document.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    requestedWidth = Math.max(280, Math.min(ui.workspace.clientWidth - 356, drag.width + drag.x - event.clientX)); scheduleLayout();
  });
  const finish = event => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null; ui.workspace.classList.remove('is-resizing'); localStorage.setItem('writer.sidebarWidth', String(requestedWidth));
    if (divider.hasPointerCapture(event.pointerId)) divider.releasePointerCapture(event.pointerId);
  };
  document.addEventListener('pointerup', finish); document.addEventListener('pointercancel', finish);
  divider.addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowRight','Home'].includes(event.key)) return;
    event.preventDefault(); requestedWidth = event.key === 'Home' ? 420 : requestedWidth + (event.key === 'ArrowLeft' ? 32 : -32);
    layout(); localStorage.setItem('writer.sidebarWidth',String(requestedWidth));
  });
  new ResizeObserver(scheduleLayout).observe(ui.workspace);
  new ResizeObserver(scheduleLayout).observe(sidebar);
  layout();
}

async function bootstrap() {
  cacheUi();
  initializeWriterPaneDivider();
  outlineEditor = window.createOutlineEditor({
    getProject: () => state.currentProject,
    notify: toast,
    showSidebar: () => { state.sidebarCollapsed = false; setSidebarView('outline'); renderSidebarState(); },
    isSidebarVisible: () => state.sidebarView === 'outline',
    insertText: (text) => {
      if (!state.currentProject) return;
      const prefix = ui.editor.value && !ui.editor.value.endsWith('\n\n') ? '\n\n' : '';
      ui.editor.setRangeText(`${prefix}${text}`, ui.editor.value.length, ui.editor.value.length, 'end');
      ui.editor.focus();
      onEditorInput();
      toast('大纲已追加到正文，可以按顺序展开创作。', 'success');
    },
  });
  bindEvents();
  if (typeof api.onAppendOutline === 'function') state.unsubscribers.push(api.onAppendOutline(({ projectId, text }) => {
    if (state.currentProject?.id !== projectId) return toast('请先切换到该大纲对应的文章，再追加到正文。', 'warning');
    const prefix = ui.editor.value && !ui.editor.value.endsWith('\n\n') ? '\n\n' : '';
    ui.editor.setRangeText(`${prefix}${text}`, ui.editor.value.length, ui.editor.value.length, 'end');
    onEditorInput();
    toast('大纲已追加到正文。', 'success');
  }));
  byId('sidebarMainTabs').addEventListener('click', (event) => {
    const button = event.target.closest('[data-sidebar-view]');
    if (button) setSidebarView(button.dataset.sidebarView);
  });
  renderAll();
  const result = await foregroundTask('正在打开文档写作助手', '正在读取文稿和单元…', () => callApi('bootstrap'));
  if (result) applyPayload(result, { forceEditor: true, markClean: true });
}

bootstrap();
