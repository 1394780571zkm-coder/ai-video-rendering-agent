import {
  coverImageActionFor,
  describeRevisionWorkflow,
  primaryActionFor,
  revisionRequirementMessage
} from "./revisionWorkflow.js";
import {
  generatedImageDataBlob,
  generatedImageDownloadUrl,
  generatedImageFileName,
  generatedImageSource
} from "./imageDelivery.js";
import {
  createStyleTaskRecord,
  styleTaskBadge,
  styleTaskCanGenerateImage,
  styleTaskIsRunning,
  styleTaskKey
} from "./styleTaskRegistry.js";
import { canvasBrief } from "./creativeCanvasModel.js";
import { createCreativeCanvas } from "./creativeCanvas.js";

const embeddedInWorkbench = new URLSearchParams(window.location.search).get("embedded") === "1";
document.documentElement.classList.toggle("embedded-workbench", embeddedInWorkbench);

const deferredWindowPaints = new Map();
function deferWindowPaint(key, paint) {
  if (!window.__workbenchWindowInteracting) return false;
  deferredWindowPaints.set(key, paint);
  return true;
}
window.addEventListener('workbench:window-interaction', () => {
  if (window.__workbenchWindowInteracting) return;
  const paints = [...deferredWindowPaints.values()];
  deferredWindowPaints.clear();
  for (const paint of paints) paint();
});

const LAST_MODE_STORAGE_KEY = "cover-harness:last-mode";
const ONE_CLICK_GENERATE_STORAGE_KEY = "cover-harness:one-click-generate";
const SUPPORTED_MODES = new Set(["real", "nonReal"]);

function readLastMode() {
  try {
    const savedMode = localStorage.getItem(LAST_MODE_STORAGE_KEY);
    return SUPPORTED_MODES.has(savedMode) ? savedMode : "real";
  } catch {
    return "real";
  }
}

function rememberLastMode(mode) {
  if (!SUPPORTED_MODES.has(mode)) return;
  try {
    localStorage.setItem(LAST_MODE_STORAGE_KEY, mode);
  } catch {
    // Local preferences are optional; the interface can still use the current mode.
  }
}

async function readSavedMode() {
  const fallbackMode = readLastMode();
  try {
    const response = await fetch("/api/ui-state", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok || !SUPPORTED_MODES.has(result.mode)) return fallbackMode;
    rememberLastMode(result.mode);
    return result.mode;
  } catch {
    return fallbackMode;
  }
}

async function persistSavedMode(mode) {
  if (!SUPPORTED_MODES.has(mode)) return;
  rememberLastMode(mode);
  const response = await fetch("/api/ui-state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
    keepalive: true
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "界面位置保存失败");
}

function readOneClickGeneratePreference() {
  try {
    const savedValue = localStorage.getItem(ONE_CLICK_GENERATE_STORAGE_KEY);
    if (savedValue === "true") return true;
    if (savedValue === "false") return false;
  } catch {
    // Local preferences are optional; fall back to the saved API configuration.
  }
  return null;
}

function rememberOneClickGeneratePreference(enabled) {
  try {
    localStorage.setItem(ONE_CLICK_GENERATE_STORAGE_KEY, String(Boolean(enabled)));
  } catch {
    // Local preferences are optional; the current session can still use the switch.
  }
}

async function persistOneClickGeneratePreference(enabled) {
  rememberOneClickGeneratePreference(enabled);
  const response = await fetch("/api/config/one-click-generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ oneClickGenerate: Boolean(enabled) }),
    keepalive: true
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "一键生成状态保存失败");
  return Boolean(result.oneClickGenerate);
}

const state = {
  mode: readLastMode(),
  branchSelection: {
    realCategory: "foreground",
    realIntegratedBranch: "normal",
    nonRealCategory: "big-background",
    bigTextBranch: "image-core",
    sentenceBackgroundBranch: "non-contrast"
  },
  files: {
    person: [],
    script: [],
    background: []
  },
  transcriptText: "",
  transcriptDocuments: [],
  catalogByMode: {
    real: null,
    nonReal: null
  },
  catalogLoading: {
    real: false,
    nonReal: false
  },
  catalogError: {
    real: "",
    nonReal: ""
  },
  selectedStyle: null,
  styleTasks: new Map(),
  activeStyleTaskKey: "",
  currentRun: null,
  currentPlan: null,
  planRevision: 0,
  workspaceRevision: 0,
  draftGenerationInProgress: false,
  oneClickGenerationInProgress: false,
  revisionGenerationInProgress: false,
  generationProgress: null,
  oneClickGenerate: readOneClickGeneratePreference() ?? true,
  hasGeneratedImage: false,
  diversity: {
    usedSkillFolderPaths: [],
    plannedStyleKeys: [],
    imageStyleKeys: [],
    imageGenerationCount: 0
  },
  apiConfig: null,
  connectionMode: "codex",
  activeTextProvider: "minimax",
  textProviderDrafts: {},
  revisionPreviewObjectUrl: "",
  doodleImageUrl: "",
  doodleDrawing: false,
  userPersonSourceObjectUrl: "",
  userPersonProfile: null,
  activeDocumentRevision: 0
};

const el = {
  modeTitle: document.querySelector("#modeTitle"),
  modeHint: document.querySelector("#modeHint"),
  titleInput: document.querySelector("#titleInput"),
  contextPreview: document.querySelector("#contextPreview"),
  draftPreview: document.querySelector("#draftPreview"),
  runOutput: document.querySelector("#runOutput"),
  realScope: document.querySelector("#realScope"),
  realCategoryButtons: document.querySelector("#realCategoryButtons"),
  realIntegratedBranches: document.querySelector("#realIntegratedBranches"),
  realScopeMeta: document.querySelector("#realScopeMeta"),
  nonRealControls: document.querySelector("#nonRealControls"),
  categoryButtons: document.querySelector("#categoryButtons"),
  bigTextBranches: document.querySelector("#bigTextBranches"),
  sentenceBackgroundBranches: document.querySelector("#sentenceBackgroundBranches"),
  scopeMeta: document.querySelector("#scopeMeta"),
  stylePickerMeta: document.querySelector("#stylePickerMeta"),
  styleGallery: document.querySelector("#styleGallery"),
  styleHeroImage: document.querySelector("#styleHeroImage"),
  styleHeroEmpty: document.querySelector("#styleHeroEmpty"),
  stylePrevBtn: document.querySelector("#stylePrevBtn"),
  styleNextBtn: document.querySelector("#styleNextBtn"),
  connectionMode: document.querySelector("#connectionMode"),
  apiConnectionFields: document.querySelector("#apiConnectionFields"),
  textConnectionFields: document.querySelector("#textConnectionFields"),
  imageApiField: document.querySelector("#imageApiField"),
  codexConnectionPanel: document.querySelector("#codexConnectionPanel"),
  codexConnectionStatus: document.querySelector("#codexConnectionStatus"),
  codexConnectionBadge: document.querySelector("#codexConnectionBadge"),
  connectCodexBtn: document.querySelector("#connectCodexBtn"),
  textProvider: document.querySelector("#textProvider"),
  textApiKey: document.querySelector("#textApiKey"),
  textModel: document.querySelector("#textModel"),
  imageApiKey: document.querySelector("#imageApiKey"),
  imageSize: document.querySelector("#imageSize"),
  sideRatioStatus: document.querySelector("#sideRatioStatus"),
  imageQuality: document.querySelector("#imageQuality"),
  oneClickGenerate: document.querySelector("#oneClickGenerate"),
  oneClickGenerateState: document.querySelector("#oneClickGenerateState"),
  saveApiConfigBtn: document.querySelector("#saveApiConfigBtn"),
  apiConfigStatus: document.querySelector("#apiConfigStatus"),
  apiSettingsDialog: document.querySelector("#apiSettingsDialog"),
  openSettingsBtn: document.querySelector("#openSettingsBtn"),
  closeSettingsBtn: document.querySelector("#closeSettingsBtn"),
  userPersonDialog: document.querySelector("#userPersonDialog"),
  openUserPersonBtn: document.querySelector("#openUserPersonBtn"),
  closeUserPersonBtn: document.querySelector("#closeUserPersonBtn"),
  userPersonInput: document.querySelector("#userPersonInput"),
  userPersonSourcePreview: document.querySelector("#userPersonSourcePreview"),
  userPersonSavedPanel: document.querySelector("#userPersonSavedPanel"),
  userPersonSavedTitle: document.querySelector("#userPersonSavedTitle"),
  userPersonSavedNote: document.querySelector("#userPersonSavedNote"),
  userPersonSavedPreview: document.querySelector("#userPersonSavedPreview"),
  generateUserPersonBtn: document.querySelector("#generateUserPersonBtn"),
  userPersonStatus: document.querySelector("#userPersonStatus"),
  primaryActions: document.querySelector("#primaryActions"),
  saveBtn: document.querySelector("#saveBtn"),
  generateImageBtn: document.querySelector("#generateImageBtn"),
  imageResultHeading: document.querySelector("#imageResultHeading"),
  imageResult: document.querySelector("#imageResult"),
  revisionInput: document.querySelector("#revisionInput"),
  revisionCount: document.querySelector("#revisionCount"),
  revisionImages: document.querySelector("#revisionImages"),
  revisionImagesPickerLabel: document.querySelector("#revisionImagesPickerLabel"),
  revisionImagePreview: document.querySelector("#revisionImagePreview"),
  doodleDialog: document.querySelector("#doodleDialog"),
  closeDoodleBtn: document.querySelector("#closeDoodleBtn"),
  cancelDoodleBtn: document.querySelector("#cancelDoodleBtn"),
  clearDoodleBtn: document.querySelector("#clearDoodleBtn"),
  importDoodleBtn: document.querySelector("#importDoodleBtn"),
  doodleCanvasWrap: document.querySelector("#doodleCanvasWrap"),
  doodleImage: document.querySelector("#doodleImage"),
  doodleCanvas: document.querySelector("#doodleCanvas"),
  doodleLoading: document.querySelector("#doodleLoading"),
  doodleBrushSize: document.querySelector("#doodleBrushSize")
};

const SAVED_SECRET_PLACEHOLDER = "••••••••••••";
const COVER_RATIO_OPTIONS = {
  "2048x1536": "4:3",
  "2048x1152": "16:9"
};

const BACKGROUND_REQUIRED_STYLE_NAMES = new Set([
  "山城重庆字体融入版"
]);

const STYLE_USAGE_LABELS = new Map([
  ["叉烧包字体融入版", "适合物件用"],
  ["广角透视二_人物关联", "适合人物用"],
  ["广角透视一_非人物件", "适合物件用"],
  ["克里斯汀人物加纯色背景", "通用"],
  ["山城重庆字体融入版", "适合场景用"],
  ["特朗普人物加关联背景", "通用"],
  ["叉烧包文字图片隔离版", "通用"],
  ["天津三绝文字融入背景版", "通用"],
  ["墙面油彩历史金融字", "通用"],
  ["四字方形中心标题版", "通用"],
  ["五字方形中心标题版", "通用"],
  ["初次恋爱", "适合人物用"],
  ["给我等着四个大字", "适合人物用"],
  ["火锅热辣开涮", "通用"],
  ["惊险重生", "适合人物用"],
  ["时间半边前后对比", "适合人物用"],
  ["左文右图暗色彩色文字版", "通用"],
  ["01_图标重复平面构成背景", "通用"],
  ["02_人物符号拼贴构成背景", "适合人物用"],
  ["01_割裂美国奥巴马_人物穿插文字", "通用"],
  ["02_乙肝疫苗_名词穿插标题", "适合物件用"],
  ["01_石家庄真正不死鸟_纯色半透明名词图", "适合场景用"],
  ["01_算力也有公摊_科技HUD窗口", "适合物件用"],
  ["01_陈洪误入高端局_灰底刷漆色块", "适合人物用"],
  ["01_世界杯中国赢麻了_剪纸前景遮挡文字", "通用"],
  ["01_阿里最大变革_品牌背景与人物中景", "通用"],
  ["02_印度制造现状_斜切背景露出", "通用"],
  ["03_越狱真充电_中景物件与高饱和背景", "通用"],
  ["04_充电宝回收电芯_裁切露出背景", "通用"],
  ["01_马斯克算力经济账_左侧人物背景烘托", "通用"],
  ["一马赫究竟有多快", "通用"],
  ["超能力犯罪VS高智商刑警", "适合人物用"],
  ["01_大物件左右摆放筛选", "适合物件用"],
  ["02_小物件双手托举对比", "适合物件用"],
  ["中国VS韩国生活水平大比拼", "通用"],
  ["中国科技产业需要一场胜仗", "通用"],
  ["外交访问唯一目的", "通用"]
]);

const STYLE_USAGE_ORDER = new Map([
  ["适合人物用", 0],
  ["适合场景用", 1],
  ["适合物件用", 2],
  ["通用", 3]
]);

function styleUsageLabel(style) {
  return STYLE_USAGE_LABELS.get(style?.name) || "";
}

function blankWorkspaceFiles() {
  return { person: [], script: [], background: [] };
}

function blankDiversityState() {
  return {
    usedSkillFolderPaths: [],
    plannedStyleKeys: [],
    imageStyleKeys: [],
    imageGenerationCount: 0
  };
}

function activeStyleTask() {
  return state.activeStyleTaskKey ? state.styleTasks.get(state.activeStyleTaskKey) || null : null;
}

function taskForStyle(style, mode = state.mode) {
  const key = styleTaskKey(mode, style);
  return key ? state.styleTasks.get(key) || null : null;
}

function activeTaskMatches(task) {
  return Boolean(task?.key && state.activeStyleTaskKey === task.key);
}

function workspaceHasInput() {
  return Boolean(el.titleInput?.value.trim()
    || state.transcriptText
    || state.files.script.length
    || state.files.background.length
    || state.files.canvas?.notes?.some((note) => note.text.trim()));
}

function saveActiveTaskWorkspace() {
  const task = activeStyleTask();
  if (!task) return null;
  task.style = state.selectedStyle;
  task.mode = state.mode;
  task.branchSelection = { ...state.branchSelection };
  task.title = el.titleInput?.value || "";
  task.files = state.files;
  task.transcriptText = state.transcriptText;
  task.transcriptDocuments = state.transcriptDocuments;
  task.currentRun = state.currentRun;
  task.currentPlan = state.currentPlan;
  task.planRevision = state.planRevision;
  task.workspaceRevision = state.workspaceRevision;
  task.draftGenerationInProgress = state.draftGenerationInProgress;
  task.oneClickGenerationInProgress = state.oneClickGenerationInProgress;
  task.revisionGenerationInProgress = state.revisionGenerationInProgress;
  task.generationProgress = state.generationProgress;
  task.hasGeneratedImage = state.hasGeneratedImage;
  task.diversity = state.diversity;
  task.revisionInstruction = el.revisionInput?.value || task.revisionInstruction || "";
  return task;
}

function syncActiveTaskRuntime(task) {
  if (!activeTaskMatches(task)) return;
  state.currentRun = task.currentRun;
  state.currentPlan = task.currentPlan;
  state.planRevision = task.planRevision;
  state.workspaceRevision = task.workspaceRevision;
  state.draftGenerationInProgress = task.draftGenerationInProgress;
  state.oneClickGenerationInProgress = task.oneClickGenerationInProgress;
  state.revisionGenerationInProgress = task.revisionGenerationInProgress;
  state.generationProgress = task.generationProgress;
  state.hasGeneratedImage = task.hasGeneratedImage;
  state.diversity = task.diversity;
}

function taskRunOutput(task, text) {
  if (!task) return;
  task.runOutputText = String(text || "");
  if (activeTaskMatches(task) && el.runOutput) el.runOutput.textContent = task.runOutputText;
}

function renderImageTaskFeedback(task, message, tone = "running") {
  if (!activeTaskMatches(task) || !el.imageResult) return;
  el.imageResult.innerHTML = `<p class="image-task-feedback image-task-${escapeHtml(tone)}">${escapeHtml(message)}</p>`;
}

function clearVisibleWorkspace({ preserveInputs = false } = {}) {
  if (!preserveInputs) {
    state.files = blankWorkspaceFiles();
    state.transcriptText = "";
    state.transcriptDocuments = [];
  }
  state.currentRun = null;
  state.currentPlan = null;
  state.planRevision = 0;
  state.workspaceRevision += 1;
  state.draftGenerationInProgress = false;
  state.oneClickGenerationInProgress = false;
  state.revisionGenerationInProgress = false;
  state.generationProgress = null;
  state.hasGeneratedImage = false;
  state.diversity = blankDiversityState();
  if (!preserveInputs && el.titleInput) el.titleInput.value = "";
  if (el.revisionInput) el.revisionInput.value = "";
  if (el.revisionImages) el.revisionImages.value = "";
  document.querySelectorAll('.drop-zone input[type="file"]').forEach((input) => {
    input.value = "";
  });
  document.querySelectorAll(".drop-zone").forEach(updateDropList);
  renderMaterialList();
  if (el.draftPreview) el.draftPreview.innerHTML = "";
  if (el.imageResult) el.imageResult.innerHTML = "";
}

function restoreStyleTaskWorkspace(task) {
  state.files = task.files;
  state.transcriptText = task.transcriptText;
  state.transcriptDocuments = task.transcriptDocuments;
  state.currentRun = task.currentRun;
  state.currentPlan = task.currentPlan;
  state.planRevision = task.planRevision;
  state.workspaceRevision = task.workspaceRevision;
  state.draftGenerationInProgress = task.draftGenerationInProgress;
  state.oneClickGenerationInProgress = task.oneClickGenerationInProgress;
  state.revisionGenerationInProgress = task.revisionGenerationInProgress;
  state.generationProgress = task.generationProgress;
  state.hasGeneratedImage = task.hasGeneratedImage;
  state.diversity = task.diversity;
  if (el.titleInput) el.titleInput.value = task.title || "";
  if (el.revisionInput) el.revisionInput.value = task.revisionInstruction || "";
  if (el.revisionImages) el.revisionImages.value = "";
  document.querySelectorAll('.drop-zone input[type="file"]').forEach((input) => {
    input.value = "";
  });
  document.querySelectorAll(".drop-zone").forEach(updateDropList);
  renderMaterialList();
  if (el.draftPreview) el.draftPreview.innerHTML = "";
  if (task.currentPlan && task.packagePreview && !state.oneClickGenerate) {
    renderDraftPreview(task.currentPlan, task.packagePreview);
  }
  if (el.imageResult) el.imageResult.innerHTML = "";
  if (task.imageResult) renderImageResult(task.imageResult, { task, runId: task.currentRun?.id });
  else if (styleTaskIsRunning(task)) {
    renderImageTaskFeedback(task, "这个风格的任务正在后台生成。你可以继续查看其他风格，完成后再切回来查看结果。", "running");
  } else if (task.status === "failed" && task.error) {
    renderImageTaskFeedback(task, task.error, "failed");
  }
  if (el.runOutput) {
    el.runOutput.textContent = task.runOutputText
      || (styleTaskIsRunning(task) ? "这个风格的任务正在后台生成，可以切换到其他风格继续工作。" : "");
  }
  renderRevisionPickerLabels();
  renderPreview();
}

function activateStyleTask(style) {
  saveActiveTaskWorkspace();
  const key = styleTaskKey(state.mode, style);
  let task = state.styleTasks.get(key);
  if (!task) {
    const seedCurrentWorkspace = workspaceHasInput();
    task = createStyleTaskRecord({
      mode: state.mode,
      style,
      branchSelection: state.branchSelection,
      workspace: seedCurrentWorkspace
        ? {
            title: el.titleInput?.value || "",
            files: state.files,
            transcriptText: state.transcriptText,
            transcriptDocuments: state.transcriptDocuments
          }
        : {}
    });
    state.styleTasks.set(key, task);
  }
  state.selectedStyle = style;
  state.activeStyleTaskKey = key;
  restoreStyleTaskWorkspace(task);
  return task;
}

function detachActiveStyleTask() {
  saveActiveTaskWorkspace();
  state.activeStyleTaskKey = "";
  state.selectedStyle = null;
  clearVisibleWorkspace({ preserveInputs: true });
}

function requireActiveStyleTask() {
  if (!state.selectedStyle) throw new Error("请先在当前分支下点击一张风格参考图。");
  return activeStyleTask() || activateStyleTask(state.selectedStyle);
}

function renderTaskInputLock() {
  const locked = styleTaskIsRunning(activeStyleTask());
  creativeEditor.setLocked();
  if (el.titleInput) el.titleInput.disabled = locked;
  document.querySelectorAll('.drop-zone input[type="file"]').forEach((input) => {
    input.disabled = locked;
  });
  if (el.revisionInput) el.revisionInput.disabled = locked;
  if (el.revisionImages) el.revisionImages.disabled = locked;
  const clearButton = document.querySelector("#clearWorkspaceBtn");
  if (clearButton) clearButton.disabled = locked;
}

function selectedStyleRequiresBackgroundReference(task = null) {
  return BACKGROUND_REQUIRED_STYLE_NAMES.has((task?.style || state.selectedStyle)?.name || "");
}

function hasUsableBackgroundReference(task = null) {
  return (task?.files || state.files).background.some((file) => file.status === "stored_local_file" && file.path);
}

function assertRequiredBackgroundReference(task = null) {
  if (!selectedStyleRequiresBackgroundReference(task) || hasUsableBackgroundReference(task)) return;
  const message = "“山城重庆字体融入版”必须使用真实的城市或风景照片。请先在“背景参考素材”栏目上传至少一张真实场景图，再生成规则草稿。";
  window.alert(message);
  document.querySelector('#openCreativeCanvasBtn')?.click();
  throw new Error(message);
}

function normalizeCoverSize(size) {
  if (COVER_RATIO_OPTIONS[size]) return size;
  if (size === "1536x1152" || size === "1536x1024") return "2048x1536";
  return "2048x1536";
}

function coverRatioLabel(size) {
  return COVER_RATIO_OPTIONS[normalizeCoverSize(size)] || "4:3";
}

function savedSecretValue(input, hasSecret) {
  return hasSecret ? SAVED_SECRET_PLACEHOLDER : "";
}

function secretValueForSave(input) {
  const value = input.value.trim();
  return value === SAVED_SECRET_PLACEHOLDER ? "" : value;
}

function bindSecretInput(input) {
  input.addEventListener("focus", () => {
    if (input.value === SAVED_SECRET_PLACEHOLDER) input.select();
  });
}

const modeCopy = {
  real: {
    title: "真人出镜",
    hint: "选择结构分支和参考图后，模型只负责按该风格模板填空。"
  },
  nonReal: {
    title: "非真人出镜",
    hint: "选择结构分支和参考图后，直接锁定对应原子化技能与风格。"
  }
};

const scopeCopy = {
  "big-background": "大字强调加纯净单个背景",
  plain: "朴素封面，一句话在画面右边做介绍",
  "sentence-background": "一句话概括加多个图层叠加图片增加信息量"
};

const branchCopy = {
  "image-core": "图为中心，大字集中在一侧做强调，文字和图片隔离",
  "text-core": "字为中心，大字坐强调小字坐辅助解释，背景场景互相融合特效字体，让文字也有氛围感",
  "image-text-core": "字和图片都是重点"
};

const realCategoryCopy = {
  foreground: "人物在前景",
  integrated: "人物融入背景",
  cartoon: "人物卡通Q版化"
};

const realIntegratedBranchCopy = {
  normal: "正常融入",
  "wide-angle": "广角透视"
};

function fileId(file) {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}-${file.name}`;
}

function fileSummary(file) {
  return {
    id: fileId(file),
    name: file.name,
    size: file.size,
    type: file.type || "unknown",
    status: "recorded"
  };
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const result = String(reader.result || "");
      resolve(result.includes(",") ? result.split(",").pop() : result);
    });
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

async function imageFileRecord(file, kind = "background") {
  const contentBase64 = await readFileAsBase64(file);
  const response = await fetch("/api/upload-material", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: file.name,
      size: file.size,
      type: file.type || "image/png",
      kind,
      contentBase64
    })
  });
  const stored = await response.json();
  if (!response.ok || !stored.ok) {
    return {
      ...fileSummary(file),
      status: "upload_failed",
      error: stored.error || "upload_failed",
      note: ""
    };
  }
  return {
    ...fileSummary(file),
    status: "stored_local_file",
    path: stored.path,
    assetUrl: stored.assetUrl,
    previewUrl: stored.assetUrl,
    note: ""
  };
}

function renderUserPersonProfile(profile = null) {
  state.userPersonProfile = profile?.exists ? profile : null;
  const hasSavedPortrait = Boolean(state.userPersonProfile?.assetUrl);
  const usesBuiltInDefault = Boolean(state.userPersonProfile?.usesBuiltInDefault);
  el.userPersonSavedPanel?.classList.toggle("hidden", !hasSavedPortrait);
  if (el.userPersonSavedTitle) {
    el.userPersonSavedTitle.textContent = usesBuiltInDefault ? "当前使用内置示例女生" : "已保存的高清本人照";
  }
  if (el.userPersonSavedNote) {
    el.userPersonSavedNote.textContent = usesBuiltInDefault
      ? "现在可以直接体验真人出镜；生成本人照后会自动替换。"
      : "之后生成真人出镜封面时会自动使用这张照片。";
  }
  if (hasSavedPortrait && el.userPersonSavedPreview) {
    const separator = state.userPersonProfile.assetUrl.includes("?") ? "&" : "?";
    el.userPersonSavedPreview.src = `${state.userPersonProfile.assetUrl}${separator}v=${encodeURIComponent(state.userPersonProfile.updatedAt || Date.now())}`;
  } else {
    el.userPersonSavedPreview?.removeAttribute("src");
  }
  if (!el.userPersonInput?.files?.length && el.userPersonStatus) {
    el.userPersonStatus.textContent = hasSavedPortrait
      ? usesBuiltInDefault
        ? "当前使用内置示例女生照片，可直接生成；上传并生成本人照后会自动替换。"
        : "高清本人照已经保存。重新上传并生成会替换现有照片。"
      : "当前没有可用身份参考图，请上传一张本人半身照。";
  }
  renderPromptButtonState();
}

async function loadUserPersonProfile() {
  const response = await fetch("/api/user-person", { cache: "no-store" });
  const profile = await response.json();
  if (!response.ok) throw new Error(profile.error || "读取用户本人照片失败");
  renderUserPersonProfile(profile);
  return profile;
}

function renderUserPersonSourceSelection() {
  const file = el.userPersonInput?.files?.[0] || null;
  if (state.userPersonSourceObjectUrl) {
    URL.revokeObjectURL(state.userPersonSourceObjectUrl);
    state.userPersonSourceObjectUrl = "";
  }
  if (!file) {
    el.userPersonSourcePreview?.classList.add("hidden");
    el.userPersonSourcePreview?.removeAttribute("src");
    if (el.generateUserPersonBtn) el.generateUserPersonBtn.disabled = true;
    renderUserPersonProfile(state.userPersonProfile);
    return;
  }
  state.userPersonSourceObjectUrl = URL.createObjectURL(file);
  if (el.userPersonSourcePreview) {
    el.userPersonSourcePreview.src = state.userPersonSourceObjectUrl;
    el.userPersonSourcePreview.classList.remove("hidden");
  }
  if (el.generateUserPersonBtn) el.generateUserPersonBtn.disabled = false;
  if (el.userPersonStatus) el.userPersonStatus.textContent = `已选择：${file.name}。点击“生成高清照片”开始处理。`;
}

async function generateUserPersonPortrait() {
  const file = el.userPersonInput?.files?.[0];
  if (!file) throw new Error("请先上传一张本人半身照。");
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type || "")) {
    throw new Error("仅支持 PNG、JPG、JPEG 或 WEBP 图片。");
  }
  const response = await fetch("/api/user-person/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: file.name,
      size: file.size,
      type: file.type,
      contentBase64: await readFileAsBase64(file)
    })
  });
  const result = await response.json();
  if (!response.ok || result.status !== "user_person_portrait_completed") {
    throw new Error(result.error || result.note || "高清本人照生成失败");
  }
  renderUserPersonProfile(result.profile);
  if (el.userPersonStatus) el.userPersonStatus.textContent = "高清本人照已生成并保存，未来的真人出镜封面会自动使用它。";
  return result;
}

const SCRIPT_FILE_EXTENSIONS = new Set([".txt", ".md"]);

function scriptFileExtension(fileName = "") {
  const normalized = String(fileName).toLowerCase();
  const dotIndex = normalized.lastIndexOf(".");
  return dotIndex >= 0 ? normalized.slice(dotIndex) : "";
}

function isSupportedScriptFile(file) {
  return SCRIPT_FILE_EXTENSIONS.has(scriptFileExtension(file?.name));
}

async function parseScriptFile(file) {
  if (!isSupportedScriptFile(file)) {
    return {
      ...fileSummary(file),
      status: "parse_failed",
      error: "仅支持 TXT 或 MD 纯文本文件"
    };
  }
  const contentBase64 = await readFileAsBase64(file);
  const response = await fetch("/api/parse-document", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: file.name,
      size: file.size,
      type: file.type || "unknown",
      contentBase64
    })
  });
  const parsed = await response.json();

  if (!response.ok || !parsed.ok) {
    return {
      ...fileSummary(file),
      status: "parse_failed",
      error: parsed.error || "parse_failed"
    };
  }

  return {
    ...fileSummary(file),
    status: "parsed",
    parser: parsed.parser,
    extension: parsed.extension,
    charCount: parsed.charCount,
    text: parsed.text
  };
}

function refreshTranscript(task = null) {
  const files = task?.files || state.files;
  const transcriptDocuments = files.script.filter((file) => file.status === "parsed");
  const transcriptText = transcriptDocuments
    .map((file) => `# ${file.name}\n${file.text || ""}`)
    .join("\n\n");
  if (task) {
    task.transcriptDocuments = transcriptDocuments;
    task.transcriptText = transcriptText;
    if (activeTaskMatches(task)) {
      state.transcriptDocuments = transcriptDocuments;
      state.transcriptText = transcriptText;
    }
    return;
  }
  state.transcriptDocuments = transcriptDocuments;
  state.transcriptText = transcriptText;
}

function applyActiveDocument(documentContext) {
  const revision = Number(documentContext?.revision || 0);
  const text = String(documentContext?.text || "");
  if (!text.trim() || (revision && revision <= state.activeDocumentRevision)) return false;
  state.activeDocumentRevision = revision || state.activeDocumentRevision + 1;
  const name = String(documentContext.sourceFileName || `${documentContext.name || "当前文稿"}.md`);
  const record = {
    id: `active-document-${documentContext.documentId || state.activeDocumentRevision}`,
    name,
    size: new TextEncoder().encode(text).byteLength,
    type: "text/markdown",
    status: "parsed",
    parser: "desktop-active-document",
    extension: scriptFileExtension(name) || ".md",
    charCount: text.length,
    sourcePath: String(documentContext.sourcePath || ""),
    text,
  };
  const task = activeStyleTask();
  if (task) {
    task.files = { ...task.files, script: [record] };
    state.files = task.files;
    refreshTranscript(task);
    if (!styleTaskIsRunning(task)) invalidatePlan({ task });
  } else {
    state.files = { ...state.files, script: [record] };
    refreshTranscript();
    invalidatePlan({ task: null });
  }
  document.querySelectorAll('.drop-zone[data-kind="script"]').forEach(updateDropList);
  renderPromptButtonState();
  renderPreview();
  if (el.runOutput && !styleTaskIsRunning(task)) {
    el.runOutput.textContent = `已同步当前编辑文稿“${documentContext.name || name}”，可以直接生成封面。`;
  }
  return true;
}

async function syncActiveDocumentFromDesktop() {
  const bridge = window.desktopFiles;
  if (!bridge?.getActiveDocument) return false;
  return applyActiveDocument(await bridge.getActiveDocument());
}

function analyzeTitle(title) {
  const text = title.trim();
  const compact = text.replace(/\s+/g, "");
  const length = Array.from(compact).length;
  let type = "未填写";

  if (length === 0) type = "未填写";
  else if (length <= 2) type = "两字以内短标题";
  else if (length <= 4) type = "四字以内短标题";
  else if (/[，。！？,.!?]/.test(text) || length >= 9) type = "一句话标题";
  else type = "短语标题";

  return {
    text,
    length,
    type,
    skillSelectionUse: "标题长度和表达方式会参与所选模板的变量填写与画面内容判断。"
  };
}

function updateDropList(zone) {
  const kind = zone.dataset.kind;
  const list = zone.querySelector("ul");
  const picker = zone.querySelector(".upload-picker");
  const pickerLabel = picker?.querySelector("span");
  const files = state.files[kind] || [];
  const uploadSucceeded = kind === "script"
    ? files.some((file) => file.status === "parsed")
    : files.some((file) => file.status === "stored_local_file");
  const uploadInProgress = files.some((file) => file.status === "parsing");

  picker?.classList.toggle("upload-success", uploadSucceeded);
  picker?.classList.toggle("upload-processing", uploadInProgress && !uploadSucceeded);
  if (pickerLabel) {
    pickerLabel.textContent = uploadSucceeded
      ? "上传成功"
      : uploadInProgress
        ? "正在解析"
        : "选择文件";
  }

  list.innerHTML = "";
  for (const file of files) {
    const li = document.createElement("li");
    if (kind === "script" && file.status === "parsed") {
      li.textContent = `${file.name} 已解析，${file.charCount || 0} 字`;
    } else if (kind === "script" && file.status === "parse_failed") {
      li.textContent = `${file.name} 解析失败：${file.error || "未知原因"}`;
    } else if (kind === "script" && file.status === "parsing") {
      li.textContent = `${file.name} 正在解析...`;
    } else if (file.status === "upload_failed") {
      li.textContent = `${file.name} 上传失败：${file.error || "未知原因"}`;
    } else {
      li.textContent = file.name;
    }
    list.appendChild(li);
  }
}

function renderMaterialList() {
  creativeEditor.render();
}

function bindDropZones() {
  document.querySelectorAll(".drop-zone").forEach((zone) => {
    const input = zone.querySelector('input[type="file"]');
    const kind = zone.dataset.kind;
    if (!input || !kind) return;

    const addFiles = async (files) => {
      const incoming = Array.from(files);
      if (!incoming.length) return;
      const task = activeStyleTask();
      const workspaceFiles = task?.files || state.files;
      const workspaceIsVisible = () => task ? activeTaskMatches(task) : state.files === workspaceFiles;
      const renderWorkspace = () => {
        if (!workspaceIsVisible()) return;
        if (task) state.files = task.files;
        updateDropList(zone);
        if (kind === "background") renderMaterialList();
        renderPromptButtonState();
        renderPreview();
      };

      if (kind === "script") {
        const incomingFile = incoming[incoming.length - 1];
        if (!isSupportedScriptFile(incomingFile)) {
          workspaceFiles.script = [{
            ...fileSummary(incomingFile),
            status: "parse_failed",
            error: "仅支持 TXT 或 MD 纯文本文件"
          }];
          input.value = "";
          refreshTranscript(task);
          invalidatePlan({ task });
          renderWorkspace();
          return;
        }
        const parsingItem = {
          ...fileSummary(incomingFile),
          status: "parsing"
        };
        workspaceFiles.script = [parsingItem];
        refreshTranscript(task);
        invalidatePlan({ task });
        renderWorkspace();

        const parsed = await parseScriptFile(incomingFile);
        if (workspaceFiles.script[0] !== parsingItem) return;
        workspaceFiles.script = [parsed];
        refreshTranscript(task);
        if (task) task.files = workspaceFiles;
        renderWorkspace();
        return;
      }

      workspaceFiles[kind] = [...workspaceFiles[kind], ...(await Promise.all(incoming.map((file) => imageFileRecord(file, kind))))];
      if (task) task.files = workspaceFiles;
      invalidatePlan({ task });
      renderWorkspace();
    };

    input.addEventListener("change", () => addFiles(input.files));
    zone.addEventListener("dragover", (event) => {
      event.preventDefault();
      zone.classList.add("dragging");
    });
    zone.addEventListener("dragleave", () => zone.classList.remove("dragging"));
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      zone.classList.remove("dragging");
      addFiles(event.dataTransfer.files);
    });
  });
}

function branchSummary() {
  if (state.mode === "real") {
    const category = state.branchSelection.realCategory || "foreground";
    const categoryText = realCategoryCopy[category] || realCategoryCopy.foreground;
    if (category === "integrated") {
      const branchText = realIntegratedBranchCopy[state.branchSelection.realIntegratedBranch] || realIntegratedBranchCopy.normal;
      return `真人出镜：自媒体真人出镜原子化技能 / ${categoryText} / ${branchText}`;
    }
    return `真人出镜：自媒体真人出镜原子化技能 / ${categoryText}`;
  }
  const category = state.branchSelection.nonRealCategory;
  if (category === "sentence-background") {
    const branch = state.branchSelection.sentenceBackgroundBranch === "contrast" ? "左右对抗" : "非对抗";
    return `${scopeCopy[category]} / ${branch}`;
  }
  if (category === "big-background") return `${scopeCopy[category]} / ${branchCopy[state.branchSelection.bigTextBranch]}`;
  return scopeCopy[category];
}

function filePayloadRecord(file) {
  const { contentBase64, dataUrl, previewUrl, text, ...rest } = file;
  return rest;
}

function uniqueStrings(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean))];
}

function styleKeyFromPlan(plan) {
  const skillPath = plan?.selectedSkill?.folderPath || plan?.selectionPlan?.selectedAtomicSkill?.folderPath || "";
  const style = plan?.selectedStyle || {};
  return [skillPath, style.referenceFolderPath || style.folderPath || "", style.name || ""].join("::");
}

function currentPlanMatchesSelectedStyle() {
  if (!state.currentPlan || !state.selectedStyle) return false;
  const planStyle = state.currentPlan.selectedStyle || {};
  const planFolder = normalizedLocalPath(planStyle.referenceFolderPath || planStyle.folderPath);
  const selectedFolder = normalizedLocalPath(state.selectedStyle.referenceFolderPath || state.selectedStyle.folderPath);
  return planStyle.name === state.selectedStyle.name && Boolean(planFolder) && planFolder === selectedFolder;
}

function syncTooltip(copyElement) {
  const target = copyElement?.closest(".tooltip-target");
  if (target) target.dataset.tooltip = copyElement.textContent.trim();
}

function bindFloatingTooltips() {
  const tooltip = document.createElement("div");
  tooltip.className = "floating-tooltip";
  tooltip.setAttribute("role", "tooltip");
  document.body.appendChild(tooltip);

  let activeTarget = null;

  const hideTooltip = () => {
    activeTarget = null;
    tooltip.classList.remove("visible");
  };

  const positionTooltip = (pointerX, pointerY) => {
    const viewportMargin = 10;
    const pointerGap = 10;
    const tooltipRect = tooltip.getBoundingClientRect();
    let left = pointerX + pointerGap;
    let top = pointerY + pointerGap;

    if (left + tooltipRect.width > window.innerWidth - viewportMargin) {
      left = pointerX - tooltipRect.width - pointerGap;
    }
    if (top + tooltipRect.height > window.innerHeight - viewportMargin) {
      top = pointerY - tooltipRect.height - pointerGap;
    }

    left = Math.max(viewportMargin, Math.min(left, window.innerWidth - tooltipRect.width - viewportMargin));
    top = Math.max(viewportMargin, Math.min(top, window.innerHeight - tooltipRect.height - viewportMargin));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  };

  const showTooltip = (target, pointerX, pointerY) => {
    const copy = target?.dataset.tooltip?.trim();
    if (!copy) return;
    activeTarget = target;
    tooltip.textContent = copy;
    tooltip.classList.add("visible");
    positionTooltip(pointerX, pointerY);
  };

  document.addEventListener("pointerover", (event) => {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest(".tooltip-target[data-tooltip]");
    if (!target || target === activeTarget) return;
    showTooltip(target, event.clientX, event.clientY);
  });

  document.addEventListener("pointermove", (event) => {
    if (!activeTarget || !(event.target instanceof Node) || !activeTarget.contains(event.target)) return;
    positionTooltip(event.clientX, event.clientY);
  });

  document.addEventListener("pointerout", (event) => {
    if (!activeTarget) return;
    if (event.relatedTarget instanceof Node && activeTarget.contains(event.relatedTarget)) return;
    hideTooltip();
  });

  document.addEventListener("focusin", (event) => {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest(".tooltip-target[data-tooltip]");
    if (!target) return;
    const rect = target.getBoundingClientRect();
    showTooltip(target, rect.left + rect.width / 2, rect.bottom);
  });

  document.addEventListener("focusout", (event) => {
    if (!activeTarget) return;
    if (event.relatedTarget instanceof Node && activeTarget.contains(event.relatedTarget)) return;
    hideTooltip();
  });

  window.addEventListener("blur", hideTooltip);
  window.addEventListener("resize", hideTooltip);
  document.addEventListener("scroll", hideTooltip, true);
}

function renderRevisionPickerLabels() {
  if (el.revisionImagesPickerLabel) {
    const count = el.revisionImages?.files?.length || 0;
    el.revisionImagesPickerLabel.textContent = count ? `已选 ${count} 个` : "选择文件";
    const uploadItem = el.revisionImagesPickerLabel.closest(".revision-upload-item");
    const status = uploadItem?.querySelector("small");
    if (status) status.textContent = count ? Array.from(el.revisionImages.files).map((file) => file.name).join("、") : "未选择文件";
    if (state.revisionPreviewObjectUrl) {
      URL.revokeObjectURL(state.revisionPreviewObjectUrl);
      state.revisionPreviewObjectUrl = "";
    }
    if (el.revisionImagePreview) {
      const firstImage = el.revisionImages.files?.[0];
      uploadItem?.classList.toggle("has-preview", Boolean(firstImage));
      if (firstImage) {
        state.revisionPreviewObjectUrl = URL.createObjectURL(firstImage);
        el.revisionImagePreview.src = state.revisionPreviewObjectUrl;
        el.revisionImagePreview.classList.remove("hidden");
      } else {
        el.revisionImagePreview.removeAttribute("src");
        el.revisionImagePreview.classList.add("hidden");
      }
    }
  }
  renderRevisionActionState();
  renderPromptButtonState();
}

function currentRevisionWorkflow() {
  return describeRevisionWorkflow({
    hasCurrentRun: Boolean(state.currentRun),
    hasGeneratedImage: state.hasGeneratedImage,
    instruction: el.revisionInput?.value || "",
    imageCount: el.revisionImages?.files?.length || 0
  });
}

function renderRevisionActionState() {
  if (el.revisionCount) el.revisionCount.textContent = `${el.revisionInput?.value.length || 0}/500`;
}

function hasParsedScriptDocument() {
  return state.transcriptDocuments.some((document) => document.status === "parsed");
}

function applyOneClickGenerateMode(enabled, { clearDraft = true } = {}) {
  state.oneClickGenerate = Boolean(enabled);
  document.body.classList.toggle("one-click-generation-enabled", state.oneClickGenerate);
  if (el.oneClickGenerate) el.oneClickGenerate.checked = state.oneClickGenerate;
  if (el.oneClickGenerateState) el.oneClickGenerateState.textContent = state.oneClickGenerate ? "已开启" : "已关闭";
  if (state.oneClickGenerate && clearDraft && el.draftPreview) el.draftPreview.innerHTML = "";
  renderPromptButtonState();
}

function renderPromptButtonState() {
  if (!el.saveBtn) return;
  const oneClickMode = Boolean(state.oneClickGenerate);
  const revisionWorkflow = currentRevisionWorkflow();
  const revisionMode = revisionWorkflow.ready;
  const incompleteRevision = revisionWorkflow.incomplete;
  const incompleteRevisionMessage = revisionRequirementMessage(revisionWorkflow);
  const actionInProgress = state.draftGenerationInProgress
    || state.oneClickGenerationInProgress
    || state.revisionGenerationInProgress
    || styleTaskIsRunning(activeStyleTask());
  const importingReferences = Boolean(state.files.canvasImporting);
  const canRegenerate = currentPlanMatchesSelectedStyle();
  const hasScriptDocument = hasParsedScriptDocument();
  const hasRequiredUserPerson = state.mode !== "real" || Boolean(state.userPersonProfile?.exists);
  const canGeneratePrompt = Boolean(state.selectedStyle) && hasScriptDocument && hasRequiredUserPerson && !actionInProgress && !importingReferences;
  const canGenerateImage = !importingReferences && styleTaskCanGenerateImage(activeStyleTask(), {
    selectedStyleMatches: canRegenerate,
    hasRequiredUserPerson
  });
  el.primaryActions?.classList.toggle("one-click-mode", oneClickMode);
  el.generateImageBtn?.classList.toggle("hidden", oneClickMode);
  el.saveBtn.disabled = importingReferences || incompleteRevision || (oneClickMode && revisionMode ? actionInProgress : !canGeneratePrompt);
  el.saveBtn.title = actionInProgress
    ? state.revisionGenerationInProgress
      ? "正在根据本次修改生成封面图片"
      : oneClickMode ? "正在生成封面图片" : "请等待提示词生成完成"
    : incompleteRevision
      ? incompleteRevisionMessage
    : !state.selectedStyle
      ? "请先选择风格参考"
      : !hasScriptDocument
        ? state.files.script.some((file) => file.status === "parsing")
          ? "请等待文稿文件解析完成"
          : "请先导入文稿文件"
        : !hasRequiredUserPerson
          ? "真人出镜必须先在左侧“本人照片”中生成高清本人照"
        : oneClickMode
          ? revisionMode
            ? "发送上一轮成图、本轮修改参考图和提示词继续修改"
            : "一次完成提示词生成和封面图片生成"
          : canRegenerate
          ? "使用当前风格和文稿重新生成提示词"
          : "使用当前风格和文稿生成提示词";
  if (el.generateImageBtn) {
    el.generateImageBtn.disabled = importingReferences || oneClickMode || incompleteRevision || (revisionMode ? actionInProgress : !canGenerateImage);
    el.generateImageBtn.textContent = state.revisionGenerationInProgress
      ? "正在修改封面..."
      : state.connectionMode === "codex" ? "Codex 生成封面" : "封面图片生成";
    el.generateImageBtn.title = incompleteRevision
      ? incompleteRevisionMessage
      : revisionMode
      ? "发送上一轮成图、本轮修改参考图和提示词继续修改"
      : !hasRequiredUserPerson
      ? "真人出镜必须先在左侧“本人照片”中生成高清本人照"
      : canGenerateImage
      ? "使用当前提示词生成封面图片"
      : actionInProgress
        ? "请等待规则草稿生成完成"
        : "请先选择风格并生成规则草稿";
  }
  renderRevisionActionState();
  if (actionInProgress) {
    el.saveBtn.classList.add("is-generating");
    const progressLabel = state.generationProgress?.status === "running"
      ? `${state.generationProgress.buttonLabel || "封面生成中"}${state.generationProgress.elapsedSeconds > 0 ? ` · ${formatProgressElapsed(state.generationProgress.elapsedSeconds)}` : ""}`
      : "";
    const workingLabel = progressLabel || (state.revisionGenerationInProgress
      ? "正在修改封面图片"
      : state.oneClickGenerationInProgress
      ? "正在生成封面图片"
      : canRegenerate ? "正在重新生成提示词" : "正在生成提示词");
    el.saveBtn.setAttribute("aria-label", workingLabel);
    el.saveBtn.innerHTML = `
      <span class="prompt-button-content">
        <span class="prompt-button-dots" aria-hidden="true">
          <span></span><span></span><span></span><span></span>
        </span>
        <span class="prompt-button-working">${escapeHtml(progressLabel || (state.revisionGenerationInProgress ? "修改生成中" : state.oneClickGenerationInProgress ? "封面生成中" : canRegenerate ? "重新生成中" : "生成中"))}</span>
      </span>`;
    renderTaskInputLock();
    return;
  }
  el.saveBtn.classList.remove("is-generating");
  if (oneClickMode) {
    el.saveBtn.setAttribute("aria-label", "封面图片生成");
    el.saveBtn.textContent = "封面图片生成";
  } else {
    const promptButtonLabel = canRegenerate ? "Codex 重新生成提示词" : "Codex 生成提示词";
    el.saveBtn.setAttribute("aria-label", promptButtonLabel);
    el.saveBtn.textContent = promptButtonLabel;
  }
  renderTaskInputLock();
}

function formatProgressElapsed(elapsedSeconds) {
  const seconds = Math.max(0, Math.floor(Number(elapsedSeconds) || 0));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes}:${String(remainder).padStart(2, "0")}` : `${remainder}秒`;
}

function resetDiversityHistory(target = state) {
  target.diversity = blankDiversityState();
}

function rememberPlanDiversity(plan, target = state) {
  const skillPath = plan?.selectedSkill?.folderPath;
  const styleKey = plan?.diversity?.selectedStyleKey || styleKeyFromPlan(plan);
  if (skillPath) target.diversity.usedSkillFolderPaths = uniqueStrings([...target.diversity.usedSkillFolderPaths, skillPath]);
  if (styleKey.replaceAll(":", "")) target.diversity.plannedStyleKeys = uniqueStrings([...target.diversity.plannedStyleKeys, styleKey]);
  target.diversity.imageStyleKeys = [];
  target.diversity.imageGenerationCount = 0;
}

function rememberImageDiversity(plan, target = state) {
  const styleKey = plan?.diversity?.selectedStyleKey || styleKeyFromPlan(plan);
  if (styleKey.replaceAll(":", "")) target.diversity.imageStyleKeys = uniqueStrings([...target.diversity.imageStyleKeys, styleKey]);
  target.diversity.imageGenerationCount += 1;
}

function currentPayload(task = null) {
  const title = String(task?.title ?? el.titleInput.value).trim();
  const coverSize = normalizeCoverSize(el.imageSize.value);
  const selectedStyle = task?.style || state.selectedStyle;
  const mode = task?.mode || state.mode;
  const branchSelection = task?.branchSelection || state.branchSelection;
  const files = task?.files || state.files;
  const transcriptDocuments = task?.transcriptDocuments || state.transcriptDocuments;
  const diversity = task?.diversity || state.diversity;
  return {
    mode,
    selectedStyle: selectedStyle
      ? {
          id: selectedStyle.id,
          name: selectedStyle.name,
          folderPath: selectedStyle.folderPath,
          referenceFolderPath: selectedStyle.referenceFolderPath || selectedStyle.folderPath,
          imagePath: selectedStyle.imagePath,
          assetUrl: selectedStyle.assetUrl,
          selectionSource: "user_clicked_reference_image",
          skill: selectedStyle.skill
        }
      : null,
    branchSelection: mode === "real"
      ? {
          lockedSkill: "自媒体真人出镜原子化技能",
          realCategory: branchSelection.realCategory,
          realIntegratedBranch: branchSelection.realIntegratedBranch
        }
      : branchSelection,
    coverCanvas: {
      aspectRatio: coverRatioLabel(coverSize),
      imageSize: coverSize,
      rule: "封面比例来自用户界面选择；参考风格提示词不写死比例，但最终生图上下文必须按该比例构图。"
    },
    title,
    creativeBrief: canvasBrief(files, title),
    titleAnalysis: analyzeTitle(title),
    transcriptText: task?.transcriptText ?? state.transcriptText,
    transcriptDocuments: transcriptDocuments.map(({ text, ...document }) => document),
    materialReferenceUse: "每张参考素材都带有单独 note。模型应主动识别人、物体或场景，按说明判断是否需要自行分离主体或保留背景，不要求用户准备 PNG 蒙版。",
    diversity: {
      intent: task?.currentPlan ? "regenerate_same_style" : currentPlanMatchesSelectedStyle() ? "regenerate_same_style" : "new_plan",
      excludeSkillFolderPaths: diversity.usedSkillFolderPaths,
      excludeStyleKeys: diversity.plannedStyleKeys,
      previousRunId: task?.currentRun?.id || state.currentRun?.id || ""
    },
    files: {
      person: files.person.map(filePayloadRecord),
      script: files.script.map(filePayloadRecord),
      background: files.background.map(filePayloadRecord),
      canvas: structuredClone(files.canvas || { notes: [] })
    }
  };
}

function renderMode() {
  el.modeTitle.textContent = modeCopy[state.mode].title;
  el.modeHint.textContent = modeCopy[state.mode].hint;
  syncTooltip(el.modeHint);
  el.realScope.classList.toggle("hidden", state.mode !== "real");
  el.nonRealControls.classList.toggle("hidden", state.mode !== "nonReal");
  el.openUserPersonBtn?.classList.toggle("hidden", state.mode !== "real");
  if (state.mode !== "real" && el.userPersonDialog?.open) el.userPersonDialog.close();
  document.querySelectorAll(".mode-card").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === state.mode);
  });
  renderScopeControls();
}

function normalizedLocalPath(value) {
  return String(value || "").replaceAll("\\", "/");
}

function styleMatchesCurrentBranch(style) {
  const skillPath = normalizedLocalPath(style.skill?.folderPath);
  const folderPath = normalizedLocalPath(style.folderPath || style.referenceFolderPath);
  const categoryPath = Array.isArray(style.categoryPath) ? style.categoryPath : [];

  if (state.mode === "real") {
    const category = state.branchSelection.realCategory || "foreground";
    if (category === "cartoon") return categoryPath[0] === "人物卡通q版化";
    if (category === "integrated") {
      const branch = state.branchSelection.realIntegratedBranch === "wide-angle" ? "广角透视" : "正常融入";
      return categoryPath[0] === "人物融入背景" && categoryPath[1] === branch;
    }
    return categoryPath[0] === "人物在前景";
  }

  const category = state.branchSelection.nonRealCategory;
  if (category === "plain") return skillPath.includes("/非自媒体真人出镜/朴素封面");
  if (category === "sentence-background") {
    const insideSentenceBackground = skillPath.includes("/非自媒体真人出镜/一句话概括加多个图层叠加图片增加信息量/");
    const isContrastSkill = skillPath.endsWith("/左右两张图的对抗原子化技能");
    return insideSentenceBackground && (state.branchSelection.sentenceBackgroundBranch === "contrast" ? isContrastSkill : !isContrastSkill);
  }
  const branchFolder = branchCopy[state.branchSelection.bigTextBranch] || branchCopy["image-core"];
  const isInsideReferenceFolder = folderPath.split("/").includes("参考图");
  return skillPath.includes(`/非自媒体真人出镜/大字强调加纯净单个背景/${branchFolder}/`) && isInsideReferenceFolder;
}

function visibleStyles() {
  const styles = (state.catalogByMode[state.mode]?.styles || []).filter(styleMatchesCurrentBranch);
  if (!styles.length || !styles.every((style) => styleUsageLabel(style))) return styles;
  return styles
    .map((style, originalIndex) => ({ style, originalIndex }))
    .sort((left, right) => {
      const groupDifference = (STYLE_USAGE_ORDER.get(styleUsageLabel(left.style)) ?? 99)
        - (STYLE_USAGE_ORDER.get(styleUsageLabel(right.style)) ?? 99);
      return groupDifference || left.originalIndex - right.originalIndex;
    })
    .map(({ style }) => style);
}

function galleryRenderOrder(styles, columnsPerPage = 5, rowsPerPage = 2) {
  const pageSize = columnsPerPage * rowsPerPage;
  const ordered = [];
  for (let pageStart = 0; pageStart < styles.length; pageStart += pageSize) {
    const page = styles.slice(pageStart, pageStart + pageSize);
    for (let column = 0; column < columnsPerPage; column += 1) {
      for (let row = 0; row < rowsPerPage; row += 1) {
        const style = page[(row * columnsPerPage) + column];
        if (style) ordered.push(style);
      }
    }
  }
  return ordered;
}

function renderStyleHero(styles, { loading = false, error = "" } = {}) {
  if (!el.styleHeroImage || !el.styleHeroEmpty) return;
  const previewStyle = state.selectedStyle || styles[0] || null;
  const emptyLabel = el.styleHeroEmpty.querySelector("strong");

  if (!previewStyle) {
    el.styleHeroImage.classList.add("hidden");
    el.styleHeroImage.removeAttribute("src");
    el.styleHeroEmpty.classList.remove("hidden");
    if (emptyLabel) emptyLabel.textContent = loading ? "正在读取风格模板" : error || "当前分支暂无风格模板";
    return;
  }

  el.styleHeroImage.src = previewStyle.assetUrl;
  el.styleHeroImage.alt = `${previewStyle.name} 风格模板预览`;
  el.styleHeroImage.classList.remove("hidden");
  el.styleHeroEmpty.classList.add("hidden");
}

function renderStyleGallery() {
  if (!el.styleGallery) return;
  const imageOnlyCards = state.mode === "real";
  el.styleGallery.classList.toggle("real-style-gallery", imageOnlyCards);
  const previousScrollLeft = el.styleGallery.scrollLeft;
  const loading = state.catalogLoading[state.mode];
  const error = state.catalogError[state.mode];
  const styles = visibleStyles();

  if (loading) {
    el.stylePickerMeta.textContent = "正在读取当前分支的参考图...";
    el.styleGallery.innerHTML = '<p class="style-gallery-empty">正在加载风格参考图。</p>';
  } else if (error) {
    el.stylePickerMeta.textContent = "风格目录读取失败";
    el.styleGallery.innerHTML = `<p class="style-gallery-empty">${escapeHtml(error)}</p>`;
  } else if (!styles.length) {
    el.stylePickerMeta.textContent = "当前分支没有找到参考图";
    el.styleGallery.innerHTML = '<p class="style-gallery-empty">请检查该分支的参考图文件夹。</p>';
  } else {
    const storedTasks = [...state.styleTasks.values()].filter((task) => styleTaskBadge(task)).length;
    const runningTasks = [...state.styleTasks.values()].filter(styleTaskIsRunning).length;
    el.stylePickerMeta.textContent = `当前分支共 ${styles.length} 个风格，点击图片直接锁定。${storedTasks ? ` 已储存 ${storedTasks} 个任务${runningTasks ? `，其中 ${runningTasks} 个生成中` : ""}。` : ""}`;
    el.styleGallery.innerHTML = galleryRenderOrder(styles).map((style) => {
      const selected = state.selectedStyle?.id === style.id;
      const usageLabel = styleUsageLabel(style);
      const task = taskForStyle(style);
      const badge = styleTaskBadge(task);
      return `
        <button class="style-card${selected ? " selected" : ""}${badge ? ` has-task task-${badge.tone}` : ""}" type="button" data-style-id="${escapeHtml(style.id)}" aria-pressed="${selected}">
          <span class="style-image-wrap">
            <img src="${escapeHtml(style.assetUrl)}" alt="${escapeHtml(style.name)}" decoding="async">
            ${badge ? `<span class="style-task-badge style-task-${badge.tone}">${escapeHtml(badge.label)}</span>` : ""}
            <span class="style-selected-mark" aria-hidden="true">✓</span>
          </span>
          ${imageOnlyCards ? "" : `<span class="style-name">${escapeHtml(usageLabel || style.name)}</span>`}
          ${imageOnlyCards || usageLabel ? "" : `<span class="style-skill-name">${escapeHtml(style.skill?.name || "")}</span>`}
        </button>`;
    }).join("");
    el.styleGallery.querySelectorAll(".style-card").forEach((button) => {
      button.addEventListener("click", () => {
        const style = styles.find((item) => item.id === button.dataset.styleId);
        if (!style) return;
        if (state.selectedStyle?.id === style.id) return;
        activateStyleTask(style);
        renderStyleGallery();
      });
    });
    el.styleGallery.scrollLeft = previousScrollLeft;
  }

  syncTooltip(el.stylePickerMeta);
  renderStyleHero(styles, { loading, error });

  renderPromptButtonState();
}

async function loadStyleCatalog(mode = state.mode) {
  if (state.catalogByMode[mode] || state.catalogLoading[mode]) {
    renderStyleGallery();
    return;
  }
  state.catalogLoading[mode] = true;
  state.catalogError[mode] = "";
  renderStyleGallery();
  try {
    const response = await fetch(`/api/catalog?mode=${encodeURIComponent(mode)}`);
    const catalog = await response.json();
    if (!response.ok) throw new Error(catalog.error || "无法读取风格目录");
    state.catalogByMode[mode] = catalog;
  } catch (error) {
    state.catalogError[mode] = error.message || String(error);
  } finally {
    state.catalogLoading[mode] = false;
    renderStyleGallery();
  }
}

function resetSelectedStyle() {
  detachActiveStyleTask();
  renderStyleGallery();
  renderPreview();
  renderPromptButtonState();
}

function renderScopeControls() {
  const realCategory = state.branchSelection.realCategory || "foreground";
  el.realCategoryButtons.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("active", button.dataset.realCategory === realCategory);
  });
  el.realIntegratedBranches.classList.toggle("hidden", state.mode !== "real" || realCategory !== "integrated");
  el.realIntegratedBranches.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("active", button.dataset.realIntegratedBranch === state.branchSelection.realIntegratedBranch);
  });
  el.realScopeMeta.textContent = `当前会锁定到：${branchSummary()}`;
  syncTooltip(el.realScopeMeta);

  const category = state.branchSelection.nonRealCategory;
  el.categoryButtons.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("active", button.dataset.category === category);
  });
  el.bigTextBranches.classList.toggle("hidden", state.mode !== "nonReal" || category !== "big-background");
  el.bigTextBranches.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("active", button.dataset.branch === state.branchSelection.bigTextBranch);
  });
  el.sentenceBackgroundBranches.classList.toggle("hidden", state.mode !== "nonReal" || category !== "sentence-background");
  el.sentenceBackgroundBranches.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("active", button.dataset.sentenceBranch === state.branchSelection.sentenceBackgroundBranch);
  });
  el.scopeMeta.textContent = `当前会锁定到：${branchSummary()}`;
  syncTooltip(el.scopeMeta);
  renderStyleGallery();
  renderPreview();
}

function renderPreview() {
  creativeEditor.refreshSummary();
  el.contextPreview.textContent = JSON.stringify({
    ...currentPayload(),
    summary: {
      selectedScope: branchSummary(),
      selectedStyle: state.selectedStyle
        ? {
            name: state.selectedStyle.name,
            skill: state.selectedStyle.skill?.name,
            referenceImage: state.selectedStyle.imagePath
          }
        : null,
      personImageSource: state.mode === "real" ? "skill_folder_person_images" : "not_used",
      scriptDocumentCount: state.transcriptDocuments.length,
      backgroundMaterialCount: state.files.background.length,
      coverAspectRatio: coverRatioLabel(normalizeCoverSize(el.imageSize.value)),
      imageSizeForImage2: normalizeCoverSize(el.imageSize.value)
    }
  }, null, 2);
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("copy_failed");
}

const TEXT_PROVIDER_DEFAULTS = {
  minimax: {
    baseUrl: "https://api.minimaxi.com/v1",
    models: [{ value: "MiniMax-M3", label: "MiniMax-M3" }]
  },
  jiekou: {
    baseUrl: "https://api.highwayapi.ai/openai/v1",
    models: [{ value: "gpt-5.5", label: "GPT-5.5" }]
  },
  deepseek: {
    baseUrl: "https://api.deepseek.com",
    models: [
      { value: "deepseek-v4-flash", label: "DeepSeek V4 Flash" },
      { value: "deepseek-v4-pro", label: "DeepSeek V4 Pro" }
    ]
  }
};

function renderTextModelOptions(provider, preferredModel = "") {
  const defaults = TEXT_PROVIDER_DEFAULTS[provider] || TEXT_PROVIDER_DEFAULTS.minimax;
  el.textModel.innerHTML = defaults.models
    .map((model) => `<option value="${model.value}">${model.label}</option>`)
    .join("");
  if (defaults.models.some((model) => model.value === preferredModel)) el.textModel.value = preferredModel;
}

function applyProviderDefaults() {
  const provider = el.textProvider.value;
  renderTextModelOptions(provider, el.textModel.value);
}

function applyConnectionMode(mode) {
  const connectionMode = "codex";
  state.connectionMode = connectionMode;
  if (el.imageResultHeading) el.imageResultHeading.textContent = "Codex 生图";
  if (el.connectionMode) el.connectionMode.value = connectionMode;
  el.apiConnectionFields?.classList.add("hidden");
  el.codexConnectionPanel?.classList.remove("hidden");
  if (el.textProvider) el.textProvider.disabled = true;
}

function renderCodexAppServerStatus(status = {}) {
  const connected = Boolean(status.canRun);
  el.codexConnectionPanel?.classList.toggle("ready", connected);
  el.connectCodexBtn?.classList.toggle("hidden", connected);
  if (el.codexConnectionBadge) el.codexConnectionBadge.textContent = connected ? "已连接" : "未连接";
  if (el.codexConnectionStatus) {
    const detail = [status.message, status.accountLabel, status.version ? `App Server ${status.version}` : ""]
      .filter(Boolean)
      .join(" · ");
    el.codexConnectionStatus.textContent = detail || (connected ? "Codex App Server 已连接，可以执行封面任务。" : "Codex App Server 尚未连接。");
  }
}

async function refreshCodexAppServerStatus(refresh = false) {
  try {
    const response = await fetch(`/api/codex/status${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "连接状态读取失败");
    const status = result.codexAppServer || result;
    renderCodexAppServerStatus(status);
    return status;
  } catch (error) {
    renderCodexAppServerStatus({ canRun: false, message: error.message || String(error) });
    return null;
  }
}

function connectionStatusText(config, { saved = false } = {}) {
  const oneClick = state.oneClickGenerate ? "已开启" : "已关闭";
  return `${saved ? "已保存：" : ""}图片质量固定 high；一键生成${oneClick}。默认封面比例可在左侧直接切换。`;
}

function rememberTextProviderDraft(provider = state.activeTextProvider) {
  if (!provider) return;
  state.textProviderDrafts[provider] = {
    apiKey: el.textApiKey.value,
    model: el.textModel.value
  };
}

function textProviderDraftFromConfig(provider, config = state.apiConfig) {
  const defaults = TEXT_PROVIDER_DEFAULTS[provider] || TEXT_PROVIDER_DEFAULTS.minimax;
  const saved = config?.textProviderProfiles?.[provider] || {};
  return {
    apiKey: saved.hasApiKey ? SAVED_SECRET_PLACEHOLDER : "",
    model: saved.model || defaults.models[0].value
  };
}

function showTextProvider(provider) {
  const draft = state.textProviderDrafts[provider] || textProviderDraftFromConfig(provider);
  state.textProviderDrafts[provider] = draft;
  state.activeTextProvider = provider;
  renderTextModelOptions(provider, draft.model);
  el.textApiKey.value = draft.apiKey;
  el.textApiKey.placeholder = provider === "deepseek"
    ? "DeepSeek 中国官方 API Key"
    : provider === "jiekou"
      ? "接口AI文本模型 API Key"
      : "MiniMax 官方 API Key";
}

async function loadApiConfig() {
  const response = await fetch("/api/config");
  const config = await response.json();
  state.apiConfig = config;
  applyConnectionMode("codex");
  renderCodexAppServerStatus(config.codexAppServer || {});
  el.imageSize.value = normalizeCoverSize(config.imageSize || "2048x1536");
  if (el.sideRatioStatus) el.sideRatioStatus.textContent = `当前 ${coverRatioLabel(el.imageSize.value)} · 自动保存`;
  el.imageQuality.value = "high";
  const localOneClickPreference = readOneClickGeneratePreference();
  const oneClickGenerate = localOneClickPreference ?? Boolean(config.oneClickGenerate);
  applyOneClickGenerateMode(oneClickGenerate, { clearDraft: false });
  rememberOneClickGeneratePreference(oneClickGenerate);
  el.apiConfigStatus.textContent = connectionStatusText(config);
}

async function saveApiConfig() {
  el.apiConfigStatus.textContent = "正在保存封面设置...";
  const response = await fetch("/api/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      imageSize: normalizeCoverSize(el.imageSize.value),
      imageQuality: "high",
      oneClickGenerate: Boolean(el.oneClickGenerate?.checked)
    })
  });
  const config = await response.json();
  if (!response.ok) throw new Error(config.error || "API 配置保存失败");
  state.apiConfig = config;
  applyConnectionMode("codex");
  renderCodexAppServerStatus(config.codexAppServer || {});
  const savedSize = normalizeCoverSize(config.imageSize);
  el.imageSize.value = savedSize;
  if (el.sideRatioStatus) el.sideRatioStatus.textContent = `当前 ${coverRatioLabel(savedSize)} · 自动保存`;
  el.imageQuality.value = "high";
  applyOneClickGenerateMode(Boolean(config.oneClickGenerate));
  rememberOneClickGeneratePreference(config.oneClickGenerate);
  el.apiConfigStatus.textContent = connectionStatusText(config, { saved: true });
}

let generationSettingsSaveQueue = Promise.resolve();
let generationSettingsSaveRevision = 0;

function autoSaveGenerationSettings() {
  const imageSize = normalizeCoverSize(el.imageSize.value);
  const imageQuality = "high";
  const revision = ++generationSettingsSaveRevision;
  el.apiConfigStatus.textContent = "正在自动保存封面比例...";
  if (el.sideRatioStatus) el.sideRatioStatus.textContent = "正在保存…";
  generationSettingsSaveQueue = generationSettingsSaveQueue.then(async () => {
    const response = await fetch("/api/config/generation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageSize, imageQuality })
    });
    const config = await response.json();
    if (!response.ok) throw new Error(config.error || "生成设置自动保存失败");
    state.apiConfig = { ...(state.apiConfig || {}), ...config };
    if (
      generationSettingsSaveRevision === revision &&
      normalizeCoverSize(el.imageSize.value) === imageSize
    ) {
      el.apiConfigStatus.textContent = `封面比例 ${coverRatioLabel(imageSize)} 已自动保存；图片质量固定 high。`;
      if (el.sideRatioStatus) el.sideRatioStatus.textContent = `当前 ${coverRatioLabel(imageSize)} · 已保存`;
    }
  }).catch((error) => {
    if (generationSettingsSaveRevision === revision) {
      el.apiConfigStatus.textContent = `封面比例自动保存失败：${error.message || error}`;
      if (el.sideRatioStatus) el.sideRatioStatus.textContent = "保存失败，请重试";
    }
  });
  return generationSettingsSaveQueue;
}

function renderProgress(progress, task = activeStyleTask()) {
  if (task) task.progress = progress;
  if (deferWindowPaint(task || 'progress', () => renderProgress(progress, task))) return;
  const events = progress?.events || [];
  if (!events.length) {
    taskRunOutput(task, "已经创建任务，正在等待模型链路启动...");
    if (!task && el.runOutput) el.runOutput.textContent = "已经创建任务，正在等待模型链路启动...";
    return;
  }

  const latestGenerationEvent = [...events].reverse().find((event) => event.round === "image" || event.round === "revision");
  if (latestGenerationEvent) {
    const generationProgress = {
      status: latestGenerationEvent.status || "running",
      buttonLabel: latestGenerationEvent.buttonLabel || "封面生成中",
      elapsedSeconds: Number(latestGenerationEvent.elapsedSeconds || 0)
    };
    if (task) task.generationProgress = generationProgress;
    if (!task || activeTaskMatches(task)) {
      state.generationProgress = generationProgress;
      renderPromptButtonState();
    }
  }
  const rendered = events.map((event) => {
    const lines = [
      `[${event.at || ""}] ${event.message || event.name || ""}`,
      event.model ? `模型：${event.model}` : "",
      event.requestSummary ? `请求摘要：${JSON.stringify(event.requestSummary, null, 2)}` : "",
      event.output ? `模型返回：${JSON.stringify(event.output, null, 2)}` : "",
      event.usage ? `用量：${JSON.stringify(event.usage, null, 2)}` : "",
      event.response ? `错误返回：${JSON.stringify(event.response, null, 2)}` : ""
    ].filter(Boolean);
    return lines.join("\n");
  }).join("\n\n------------------------------\n\n");
  if (task) task.runOutputText = rendered;
  if ((!task || activeTaskMatches(task)) && el.runOutput.textContent !== rendered) el.runOutput.textContent = rendered;
}

function startProgressPolling(runId, { rounds = [], startedAt = 0, task = activeStyleTask() } = {}) {
  let stopped = false;
  const trackedRounds = new Set(rounds);
  const poll = async () => {
    if (stopped) return;
    try {
      const response = await fetch(`/api/runs/${runId}/progress`);
      if (response.ok) {
        const progress = await response.json();
        renderProgress(progress, task);
        if (trackedRounds.size) {
          const relevantEvents = (progress.events || []).filter((event) => {
            const eventTime = Date.parse(event.at || "") || 0;
            return trackedRounds.has(event.round) && eventTime >= startedAt - 1000;
          });
          const latestEvent = relevantEvents[relevantEvents.length - 1];
          if (latestEvent?.status === "completed" || latestEvent?.status === "failed") stopped = true;
        } else if (progress.status === "completed" || progress.status === "failed") {
          stopped = true;
        }
      }
    } catch (error) {
      taskRunOutput(task, `读取后台交互日志失败：${error.message}`);
      if (!task && el.runOutput) el.runOutput.textContent = `读取后台交互日志失败：${error.message}`;
    }
    if (!stopped) window.setTimeout(poll, 1200);
  };
  poll();
  return () => {
    stopped = true;
  };
}

async function runButtonTask(button, workingText, action) {
  const previousText = button.textContent;
  const ownerTask = activeStyleTask();
  const generationButton = button === el.saveBtn || button === el.generateImageBtn;
  button.disabled = true;
  if (workingText) button.textContent = workingText;
  try {
    await action();
  } catch (error) {
    const message = `操作失败：${error.message || error}`;
    if (generationButton && ownerTask) {
      ownerTask.status = "failed";
      ownerTask.error = error.message || String(error);
      taskRunOutput(ownerTask, message);
      renderImageTaskFeedback(ownerTask, error.message || String(error), "failed");
      renderStyleGallery();
    } else if (el.runOutput) {
      el.runOutput.textContent = message;
    }
  } finally {
    if (button === el.saveBtn) {
      renderPromptButtonState();
    } else {
      button.textContent = previousText;
      if (button === el.generateImageBtn) {
        renderPromptButtonState();
      } else {
        button.disabled = false;
      }
    }
  }
}

function resetRevisionWorkflow({ clearInputs = true, task = activeStyleTask() } = {}) {
  if (task) {
    task.hasGeneratedImage = false;
    task.revisionGenerationInProgress = false;
    task.revisionInstruction = "";
    if (activeTaskMatches(task)) syncActiveTaskRuntime(task);
  } else {
    state.hasGeneratedImage = false;
    state.revisionGenerationInProgress = false;
  }
  const visible = !task || activeTaskMatches(task);
  if (visible) {
    state.doodleImageUrl = "";
    state.doodleDrawing = false;
  }
  if (clearInputs && visible) {
    if (el.revisionInput) el.revisionInput.value = "";
    if (el.revisionImages) el.revisionImages.value = "";
  }
  if (visible) {
    closeDoodleEditor();
    renderRevisionPickerLabels();
  }
}

function invalidatePlan({ resetDiversity = true, preserveDraft = false, task = activeStyleTask() } = {}) {
  if (task) {
    task.planRevision += 1;
    task.currentRun = null;
    task.currentPlan = null;
    task.packagePreview = null;
    task.imageResult = null;
    task.progress = null;
    task.generationProgress = null;
    task.status = "idle";
    task.phase = "idle";
    task.error = "";
    task.runOutputText = "";
    resetRevisionWorkflow({ task });
    if (resetDiversity) resetDiversityHistory(task);
    if (!activeTaskMatches(task)) return;
    syncActiveTaskRuntime(task);
  } else {
    state.planRevision += 1;
    state.currentRun = null;
    state.currentPlan = null;
    resetRevisionWorkflow({ task: null });
    if (resetDiversity) resetDiversityHistory();
  }
  if (!preserveDraft && el.draftPreview) el.draftPreview.innerHTML = "";
  if (el.imageResult) el.imageResult.innerHTML = "";
  renderPromptButtonState();
}

function clearCurrentWorkspace() {
  const task = activeStyleTask();
  if (styleTaskIsRunning(task)) {
    window.alert("这个风格的任务正在生成。可以切换到其他风格继续工作，当前任务完成后再清空它。");
    return;
  }
  state.files = blankWorkspaceFiles();
  state.transcriptText = "";
  state.transcriptDocuments = [];
  state.planRevision += 1;
  state.workspaceRevision += 1;
  state.currentRun = null;
  state.currentPlan = null;
  resetRevisionWorkflow({ task });
  resetDiversityHistory();

  if (el.titleInput) el.titleInput.value = "";
  document.querySelectorAll('.drop-zone input[type="file"]').forEach((input) => {
    input.value = "";
  });
  document.querySelectorAll(".drop-zone").forEach(updateDropList);

  renderMaterialList();
  if (el.draftPreview) el.draftPreview.innerHTML = "";
  if (el.imageResult) el.imageResult.innerHTML = "";
  if (el.runOutput) el.runOutput.textContent = "已清空本次输入和结果，可以开始下一篇文稿。";
  if (task) {
    task.files = state.files;
    task.transcriptText = "";
    task.transcriptDocuments = [];
    task.title = "";
    task.currentRun = null;
    task.currentPlan = null;
    task.packagePreview = null;
    task.imageResult = null;
    task.progress = null;
    task.planRevision = state.planRevision;
    task.workspaceRevision = state.workspaceRevision;
    task.diversity = state.diversity;
    task.hasGeneratedImage = false;
    task.status = "idle";
    task.phase = "idle";
    task.error = "";
    task.runOutputText = el.runOutput?.textContent || "";
  }
  renderStyleGallery();
  renderPromptButtonState();
  renderPreview();
}

function installClearButton() {
  if (document.querySelector("#clearWorkspaceBtn")) return;
  const button = document.createElement("button");
  button.id = "clearWorkspaceBtn";
  button.className = "ghost danger-lite side-clear-button";
  button.type = "button";
  button.textContent = "清空";
  button.addEventListener("click", clearCurrentWorkspace);

  const target = document.querySelector("#clearButtonSlot");
  if (target) target.appendChild(button);
}

function renderDraftPreview(plan, packagePreview) {
  if (!el.draftPreview) return;
  const prompt = packagePreview?.finalPrompt || "";
  const finalPrompt = plan.finalPromptResult?.generatedImagePrompt || packagePreview?.imageModelPayload?.finalPromptResult?.generatedImagePrompt || null;
  const promptText = finalPrompt
    ? finalPrompt.positivePrompt || ""
    : prompt;
  const copyText = promptText || "暂未生成最终提示词。";

  el.draftPreview.innerHTML = `
    <div class="draft-group final-prompt-only">
      <div class="draft-heading-row">
        <strong>最终提示词</strong>
        <button class="copy-prompt-button" type="button">一键复制</button>
      </div>
      <div class="draft-prompt">${escapeHtml(copyText)}</div>
    </div>
  `;

  const copyButton = el.draftPreview.querySelector(".copy-prompt-button");
  copyButton?.addEventListener("click", async () => {
    try {
      await copyTextToClipboard(copyText);
      copyButton.textContent = "已复制";
      copyButton.classList.add("copied");
      window.setTimeout(() => {
        if (!copyButton.isConnected) return;
        copyButton.textContent = "一键复制";
        copyButton.classList.remove("copied");
      }, 1600);
    } catch {
      copyButton.textContent = "复制失败";
    }
  });
}

async function saveRun({ displayDraft = true, task = requireActiveStyleTask() } = {}) {
  if (!task?.style) throw new Error("请先在当前分支下点击一张风格参考图。");
  if (!task.transcriptDocuments.some((document) => document.status === "parsed")) {
    throw new Error("请先导入并等待文稿文件解析完成。");
  }
  assertRequiredBackgroundReference(task);
  if (activeTaskMatches(task)) {
    task.title = el.titleInput?.value || task.title || "";
    task.revisionInstruction = el.revisionInput?.value || "";
  }
  if (!displayDraft && activeTaskMatches(task) && el.draftPreview) el.draftPreview.innerHTML = "";
  const requestPlanRevision = task.planRevision;
  const requestWorkspaceRevision = task.workspaceRevision;
  const payload = currentPayload(task);
  taskRunOutput(task, "正在保存这次界面输入...");
  task.imageResult = null;
  task.hasGeneratedImage = false;
  if (activeTaskMatches(task) && el.imageResult) el.imageResult.innerHTML = "";

  const response = await fetch("/api/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const run = await response.json();
  if (!response.ok) throw new Error(run.error || "任务创建失败");
  task.currentRun = run;
  task.currentPlan = null;
  syncActiveTaskRuntime(task);
  const stopPolling = startProgressPolling(run.id, { task });
  taskRunOutput(task, "任务已创建，正在生成规则草稿...");
  let planResponse;
  let plan;
  try {
    planResponse = await fetch(run.nextInterfaces.plan, { method: "POST" });
    plan = await planResponse.json();
  } finally {
    stopPolling();
  }
  if (!planResponse.ok) {
    const progressResponse = await fetch(`/api/runs/${run.id}/progress`);
    const progress = progressResponse.ok ? await progressResponse.json() : null;
    if (progress?.events?.length) renderProgress(progress, task);
    task.status = "failed";
    task.error = plan?.error || "规则草稿生成失败";
    if (displayDraft && activeTaskMatches(task) && task.workspaceRevision === requestWorkspaceRevision && el.draftPreview) {
      const failedEvent = [...(progress?.events || [])].reverse().find((event) => event.status === "failed");
      el.draftPreview.innerHTML = `<div class="draft-group"><strong>规则草稿未生成</strong><p>${escapeHtml(failedEvent?.message || plan?.error || "模型链路未能返回可用的最终提示词。")} </p><p>请查看下方交互日志中的失败阶段；本次不会调用 Codex 生图。</p></div>`;
    }
    renderStyleGallery();
    throw new Error(plan?.error || "规则草稿生成失败");
  }
  const matchesCurrentInputs = task.planRevision === requestPlanRevision
    && task.workspaceRevision === requestWorkspaceRevision;
  if (matchesCurrentInputs) {
    task.currentRun = run;
    task.currentPlan = plan;
    resetRevisionWorkflow({ task });
    rememberPlanDiversity(plan, task);
    syncActiveTaskRuntime(task);
  }
  const previewResponse = await fetch(`/api/runs/${run.id}/package-preview`);
  const packagePreview = previewResponse.ok ? await previewResponse.json() : null;
  task.packagePreview = packagePreview;
  task.status = "ready";
  task.phase = "prompt";
  task.error = "";
  if (displayDraft && activeTaskMatches(task) && task.workspaceRevision === requestWorkspaceRevision) {
    renderDraftPreview(plan, packagePreview);
  }
  const progressResponse = await fetch(`/api/runs/${run.id}/progress`);
  const progress = progressResponse.ok ? await progressResponse.json() : null;
  if (task.workspaceRevision === requestWorkspaceRevision && progress?.events?.length) renderProgress(progress, task);
  renderStyleGallery();
  return { run, plan, packagePreview };
}

async function generatePromptDraft({ displayDraft = !state.oneClickGenerate, task = requireActiveStyleTask() } = {}) {
  if (task.draftGenerationInProgress || task.oneClickGenerationInProgress || task.revisionGenerationInProgress) {
    throw new Error("这个风格已有任务正在生成，请先切换到其他风格继续工作。");
  }
  task.draftGenerationInProgress = true;
  task.status = "running";
  task.phase = "prompt";
  task.error = "";
  syncActiveTaskRuntime(task);
  renderStyleGallery();
  if (activeTaskMatches(task)) renderPromptButtonState();
  try {
    return await saveRun({ displayDraft, task });
  } finally {
    task.draftGenerationInProgress = false;
    if (task.status === "running") task.status = task.currentPlan ? "ready" : "failed";
    syncActiveTaskRuntime(task);
    renderStyleGallery();
    if (activeTaskMatches(task)) renderPromptButtonState();
  }
}

async function ensureRunReady(task = requireActiveStyleTask()) {
  if (!task.currentRun || !task.currentPlan) {
    await generatePromptDraft({ displayDraft: !state.oneClickGenerate, task });
  }
  return task.currentRun;
}

async function refreshPackagePreview(runId) {
  const previewResponse = await fetch(`/api/runs/${runId}/package-preview`);
  return previewResponse.ok ? await previewResponse.json() : null;
}

function doodleImageSource(url) {
  return generatedImageSource(url, state.currentRun?.id);
}

function clearDoodleCanvas() {
  const context = el.doodleCanvas?.getContext("2d");
  if (!context || !el.doodleCanvas) return;
  context.clearRect(0, 0, el.doodleCanvas.width, el.doodleCanvas.height);
}

function closeDoodleEditor() {
  state.doodleDrawing = false;
  if (el.doodleDialog?.open) el.doodleDialog.close();
}

function prepareDoodleCanvas() {
  const width = el.doodleImage?.naturalWidth || 0;
  const height = el.doodleImage?.naturalHeight || 0;
  if (!width || !height || !el.doodleCanvas) return false;
  el.doodleCanvas.width = width;
  el.doodleCanvas.height = height;
  if (el.doodleCanvasWrap) el.doodleCanvasWrap.style.aspectRatio = `${width} / ${height}`;
  clearDoodleCanvas();
  el.doodleLoading?.classList.add("hidden");
  if (el.importDoodleBtn) el.importDoodleBtn.disabled = false;
  return true;
}

function openDoodleEditor(url) {
  if (!url || !el.doodleDialog || !el.doodleImage) return;
  state.doodleImageUrl = String(url);
  state.doodleDrawing = false;
  if (el.importDoodleBtn) el.importDoodleBtn.disabled = true;
  if (el.doodleLoading) {
    el.doodleLoading.textContent = "正在载入图片...";
    el.doodleLoading.classList.remove("hidden");
  }
  if (!el.doodleDialog.open) el.doodleDialog.showModal();
  el.doodleImage.onload = () => {
    if (!prepareDoodleCanvas() && el.doodleLoading) {
      el.doodleLoading.textContent = "图片尺寸读取失败，请关闭后重试。";
    }
  };
  el.doodleImage.onerror = () => {
    if (el.doodleLoading) el.doodleLoading.textContent = "图片载入失败，请关闭后重试。";
    if (el.importDoodleBtn) el.importDoodleBtn.disabled = true;
  };
  el.doodleImage.removeAttribute("src");
  el.doodleImage.src = doodleImageSource(url);
}

function doodleCanvasPoint(event) {
  const rect = el.doodleCanvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * el.doodleCanvas.width,
    y: ((event.clientY - rect.top) / rect.height) * el.doodleCanvas.height
  };
}

function beginDoodleStroke(event) {
  if (!el.doodleCanvas?.width || event.button !== 0) return;
  event.preventDefault();
  state.doodleDrawing = true;
  el.doodleCanvas.setPointerCapture?.(event.pointerId);
  const context = el.doodleCanvas.getContext("2d");
  const point = doodleCanvasPoint(event);
  context.beginPath();
  context.moveTo(point.x, point.y);
  context.lineTo(point.x + 0.01, point.y + 0.01);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = "#ff3b1f";
  context.lineWidth = Number(el.doodleBrushSize?.value || 18);
  context.stroke();
}

function continueDoodleStroke(event) {
  if (!state.doodleDrawing) return;
  event.preventDefault();
  const context = el.doodleCanvas.getContext("2d");
  const point = doodleCanvasPoint(event);
  context.lineTo(point.x, point.y);
  context.stroke();
}

function endDoodleStroke(event) {
  if (!state.doodleDrawing) return;
  state.doodleDrawing = false;
  el.doodleCanvas.releasePointerCapture?.(event.pointerId);
  el.doodleCanvas.getContext("2d")?.closePath();
}

function canvasPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("涂鸦图片合成失败"));
    }, "image/png");
  });
}

async function importDoodleAsRevisionImage() {
  if (!el.doodleImage?.naturalWidth || !el.doodleCanvas?.width) return;
  const output = document.createElement("canvas");
  output.width = el.doodleCanvas.width;
  output.height = el.doodleCanvas.height;
  const context = output.getContext("2d");
  context.drawImage(el.doodleImage, 0, 0, output.width, output.height);
  context.drawImage(el.doodleCanvas, 0, 0, output.width, output.height);
  const blob = await canvasPngBlob(output);
  const file = new File([blob], `涂鸦修改参考图-${Date.now()}.png`, { type: "image/png" });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  el.revisionImages.files = transfer.files;
  el.revisionImages.dispatchEvent(new Event("change", { bubbles: true }));
  closeDoodleEditor();
  el.revisionInput?.focus();
}

async function saveGeneratedImage(source, index, button, runId = state.currentRun?.id) {
  const localSource = generatedImageSource(source, runId);
  if (!localSource) throw new Error("生成图片地址无效，无法保存。 ");
  const originalLabel = button?.textContent || "下载";
  if (button) {
    button.disabled = true;
    button.textContent = "保存中…";
  }
  try {
    let response = null;
    let blob = generatedImageDataBlob(localSource);
    if (!blob) {
      response = await fetch(localSource, { cache: "no-store" });
      if (!response.ok) {
        let detail = "";
        try {
          detail = (await response.json())?.error || "";
        } catch {
          detail = "";
        }
        throw new Error(detail || `读取生成图片失败（${response.status}）`);
      }
      blob = await response.blob();
    }
    if (!blob.size) throw new Error("生成图片内容为空。 ");
    if (blob.size > 32 * 1024 * 1024) throw new Error("生成图片超过 32MB，无法保存。 ");
    const suggestedName = generatedImageFileName(index, blob.type || response?.headers.get("content-type"));

    if (window.desktopFiles?.saveImage) {
      const saved = await window.desktopFiles.saveImage({
        bytes: await blob.arrayBuffer(),
        suggestedName
      });
      if (saved?.saved) {
        if (button) button.textContent = "已保存";
        if (el.runOutput) el.runOutput.textContent = `图片已保存到：${saved.filePath}`;
        setTimeout(() => {
          if (button?.isConnected) button.textContent = originalLabel;
        }, 1800);
      } else if (button) {
        button.textContent = originalLabel;
      }
      return;
    }

    const fallback = document.createElement("a");
    const temporaryUrl = localSource.toLowerCase().startsWith("data:")
      ? URL.createObjectURL(blob)
      : "";
    fallback.href = temporaryUrl || generatedImageDownloadUrl(source, runId, index);
    fallback.download = suggestedName;
    fallback.hidden = true;
    document.body.appendChild(fallback);
    fallback.click();
    fallback.remove();
    if (temporaryUrl) setTimeout(() => URL.revokeObjectURL(temporaryUrl), 0);
    if (button) button.textContent = originalLabel;
  } finally {
    if (button) button.disabled = false;
  }
}

function renderImageResult(result, { task = activeStyleTask(), runId = task?.currentRun?.id || state.currentRun?.id } = {}) {
  if (el.imageResultHeading) el.imageResultHeading.textContent = "Codex 生图";
  const images = result?.result?.images || result?.images || [];
  if (!images.length) {
    el.imageResult.innerHTML = `<p>${escapeHtml(result?.note || "暂未返回图片。")}</p>`;
    return;
  }

  if (task) task.hasGeneratedImage = true;
  if (!task || activeTaskMatches(task)) state.hasGeneratedImage = true;

  el.imageResult.innerHTML = images.map((url, index) => {
    const displaySource = generatedImageSource(url, runId);
    return `
    <div class="image-card">
      <img src="${escapeHtml(displaySource)}" alt="生成图片 ${index + 1}">
      <div class="image-actions">
        <button class="download-image-button" type="button" data-download-index="${index}">下载</button>
        <button class="doodle-image-button" type="button" data-doodle-index="${index}">修改</button>
      </div>
    </div>
  `;
  }).join("");
  el.imageResult.querySelectorAll("[data-download-index]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await saveGeneratedImage(images[Number(button.dataset.downloadIndex)], Number(button.dataset.downloadIndex), button, runId);
      } catch (error) {
        button.textContent = "重试下载";
        if (el.runOutput) el.runOutput.textContent = `图片保存失败：${error.message || error}`;
      }
    });
  });
  el.imageResult.querySelectorAll("[data-doodle-index]").forEach((button) => {
    button.addEventListener("click", () => openDoodleEditor(images[Number(button.dataset.doodleIndex)]));
  });
  renderPromptButtonState();
}

async function generateImage({ displayDraft = !state.oneClickGenerate, task = requireActiveStyleTask() } = {}) {
  const startedAt = Date.now();
  task.status = "running";
  task.phase = "image";
  task.error = "";
  task.generationProgress = { status: "running", buttonLabel: "Codex 正在接收图片任务", elapsedSeconds: 0 };
  syncActiveTaskRuntime(task);
  renderImageTaskFeedback(task, "已提交 Codex 图片任务，正在读取最终提示词和参考素材。你现在可以切换到其他风格继续生成。", "running");
  renderStyleGallery();
  if (activeTaskMatches(task)) renderPromptButtonState();
  const run = await ensureRunReady(task);
  if (task.diversity.imageGenerationCount > 0 && task.currentPlan?.diversity?.allowAutomaticStyleReroll !== false) {
    taskRunOutput(task, "正在保持当前原子化技能，并切换到另一个参考风格...");
    const rerollResponse = await fetch(run.nextInterfaces.rerollStyle || `/api/runs/${run.id}/reroll-style`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        excludeStyleKeys: task.diversity.imageStyleKeys,
        diversity: {
          excludeStyleKeys: task.diversity.imageStyleKeys
        }
      })
    });
    const rerolledPlan = await rerollResponse.json();
    if (rerollResponse.ok && rerolledPlan?.selectedStyle) {
      task.currentPlan = rerolledPlan;
      syncActiveTaskRuntime(task);
      const packagePreview = await refreshPackagePreview(run.id);
      task.packagePreview = packagePreview;
      if (displayDraft && activeTaskMatches(task)) renderDraftPreview(rerolledPlan, packagePreview);
      const progressResponse = await fetch(`/api/runs/${run.id}/progress`);
      const progress = progressResponse.ok ? await progressResponse.json() : null;
      if (progress?.events?.length) renderProgress(progress, task);
    } else if (!rerollResponse.ok) {
      throw new Error(rerolledPlan.error || rerolledPlan.note || "换参考风格失败");
    }
  }
  taskRunOutput(task, "正在交给 Codex App Server：它会理解最终提示词和参考图，并生成封面图片；首次图片任务通常需要几分钟。");
  task.generationProgress = { status: "running", buttonLabel: "正在提交图片任务", elapsedSeconds: 0 };
  syncActiveTaskRuntime(task);
  renderStyleGallery();
  if (activeTaskMatches(task)) renderPromptButtonState();
  const responsePromise = fetch(run.nextInterfaces.image, { method: "POST" });
  const stopProgressPolling = startProgressPolling(run.id, { rounds: ["image"], startedAt, task });
  let response;
  let result;
  try {
    response = await responsePromise;
    result = await response.json();
  } finally {
    stopProgressPolling();
  }
  if (result.status !== "image_api_completed" && result.status !== "api_not_configured") {
    task.status = "failed";
    task.error = result.error || result.note || "图片生成失败";
    renderStyleGallery();
    throw new Error(result.error || result.note || "Codex 图片生成失败");
  }
  taskRunOutput(task, JSON.stringify(result, null, 2));
  task.generationProgress = { status: "completed", buttonLabel: "封面图片已完成", elapsedSeconds: Math.floor((Date.now() - startedAt) / 1000) };
  task.imageResult = result;
  task.status = "completed";
  task.phase = "completed";
  task.error = "";
  syncActiveTaskRuntime(task);
  if (activeTaskMatches(task)) renderImageResult(result, { task, runId: run.id });
  const images = result?.result?.images || result?.images || [];
  if (images.length) rememberImageDiversity(task.currentPlan, task);
  renderStyleGallery();
  return result;
}

async function generateOneClickImage(task = requireActiveStyleTask()) {
  if (styleTaskIsRunning(task)) {
    throw new Error("这个风格已有任务正在生成，请先切换到其他风格继续工作。");
  }
  task.oneClickGenerationInProgress = true;
  task.status = "running";
  task.phase = "prompt";
  task.error = "";
  syncActiveTaskRuntime(task);
  if (activeTaskMatches(task)) {
    if (el.draftPreview) el.draftPreview.innerHTML = "";
    if (el.imageResult) el.imageResult.innerHTML = "";
    renderPromptButtonState();
  }
  renderStyleGallery();
  try {
    const generated = await saveRun({ displayDraft: false, task });
    if (!task.currentRun || task.currentRun.id !== generated.run.id) {
      throw new Error("生成过程中输入发生了变化，请确认当前内容后重新点击一键生成。");
    }
    return await generateImage({ displayDraft: false, task });
  } catch (error) {
    task.status = "failed";
    task.error = error.message || String(error);
    if (activeTaskMatches(task) && el.imageResult) {
      el.imageResult.innerHTML = `<p class="one-click-error">一键生成失败：${escapeHtml(error.message || error)}</p>`;
    }
    throw error;
  } finally {
    task.oneClickGenerationInProgress = false;
    task.generationProgress = task.status === "completed" ? task.generationProgress : null;
    syncActiveTaskRuntime(task);
    if (activeTaskMatches(task)) {
      if (el.draftPreview) el.draftPreview.innerHTML = "";
      renderPromptButtonState();
    }
    renderStyleGallery();
  }
}

async function filesToPayload(fileList) {
  return Promise.all(Array.from(fileList || []).map(async (file) => ({
    name: file.name,
    size: file.size,
    type: file.type || "image/png",
    contentBase64: await readFileAsBase64(file)
  })));
}

async function reviseImage(task = requireActiveStyleTask()) {
  const instruction = el.revisionInput.value.trim();
  const revisionFiles = Array.from(el.revisionImages.files || []);
  task.revisionInstruction = instruction;
  task.revisionGenerationInProgress = true;
  task.status = "running";
  task.phase = "revision";
  task.error = "";
  task.generationProgress = { status: "running", buttonLabel: "正在提交修改任务", elapsedSeconds: 0 };
  syncActiveTaskRuntime(task);
  renderStyleGallery();
  if (activeTaskMatches(task)) renderPromptButtonState();
  try {
    const run = await ensureRunReady(task);
    taskRunOutput(task, "正在把上一轮成图、本轮修改参考图和要求交给 Codex App Server。");
    const images = await filesToPayload(revisionFiles);
    const hasDoodleImage = revisionFiles.some((file) => file.name.startsWith("涂鸦修改参考图-"));
    const startedAt = Date.now();
    const responsePromise = fetch(run.nextInterfaces.revise, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction,
        images,
        maskNote: hasDoodleImage
          ? "修改参考图中的红色圈线和笔迹是用户的修改标注，只用于指出要调整的位置，不属于最终画面内容，生成结果中必须去除这些红色笔迹。"
          : ""
      })
    });
    const stopProgressPolling = startProgressPolling(run.id, { rounds: ["revision"], startedAt, task });
    let response;
    try {
      response = await responsePromise;
    } finally {
      stopProgressPolling();
    }
    const result = await response.json();
    if (result.status !== "revision_api_completed" && result.status !== "api_not_configured") {
      task.status = "failed";
      task.error = result.error || result.note || "二次修改失败";
      throw new Error(result.error || result.note || "二次修改失败");
    }
    taskRunOutput(task, JSON.stringify(result, null, 2));
    task.imageResult = result;
    task.hasGeneratedImage = Boolean((result?.result?.images || result?.images || []).length);
    task.status = "completed";
    task.phase = "completed";
    task.error = "";
    syncActiveTaskRuntime(task);
    if (activeTaskMatches(task)) renderImageResult(result, { task, runId: run.id });
    if (result.status === "revision_api_completed") {
      task.revisionInstruction = "";
      if (activeTaskMatches(task)) {
        el.revisionInput.value = "";
        el.revisionImages.value = "";
        renderRevisionPickerLabels();
      }
    }
    return result;
  } finally {
    task.revisionGenerationInProgress = false;
    if (task.status === "running") task.status = task.imageResult ? "completed" : "failed";
    task.generationProgress = task.status === "completed" ? task.generationProgress : null;
    syncActiveTaskRuntime(task);
    renderStyleGallery();
    if (activeTaskMatches(task)) renderPromptButtonState();
  }
}

async function runCoverImageAction(task = requireActiveStyleTask()) {
  const workflow = currentRevisionWorkflow();
  const action = coverImageActionFor(workflow);
  if (action === "revision") return reviseImage(task);
  if (action === "revision-incomplete") throw new Error(revisionRequirementMessage(workflow));
  return generateImage({ task });
}

async function runPrimaryAction(task = requireActiveStyleTask()) {
  const workflow = currentRevisionWorkflow();
  const action = primaryActionFor({ oneClickGenerate: state.oneClickGenerate, workflow });
  if (action === "revision") return reviseImage(task);
  if (action === "revision-incomplete") throw new Error(revisionRequirementMessage(workflow));
  return action === "one-click-generation"
    ? generateOneClickImage(task)
    : generatePromptDraft({ task });
}

function bindWindowControls() {
  document.querySelectorAll("[data-window-action]").forEach((button) => {
    button.addEventListener("click", async () => {
      const action = button.dataset.windowAction;
      const desktopWindow = window.desktopWindow;
      if (desktopWindow?.[action]) {
        await desktopWindow[action]();
        return;
      }
      if (action === "maximize") {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen?.();
      } else if (action === "close") {
        window.close();
      }
    });
  });
}

function bindGalleryNavigation() {
  const scrollGallery = (direction) => {
    if (!el.styleGallery) return;
    el.styleGallery.scrollBy({
      left: direction * Math.max(320, el.styleGallery.clientWidth),
      behavior: "smooth"
    });
  };
  el.stylePrevBtn?.addEventListener("click", () => scrollGallery(-1));
  el.styleNextBtn?.addEventListener("click", () => scrollGallery(1));
}

document.querySelectorAll(".mode-card").forEach((button) => {
  button.addEventListener("click", async () => {
    const nextMode = button.dataset.mode;
    if (!SUPPORTED_MODES.has(nextMode)) return;
    resetSelectedStyle();
    state.mode = nextMode;
    renderMode();
    try {
      await persistSavedMode(nextMode);
    } catch (error) {
      console.warn("界面位置未能写入记录文件，当前会话仍保留选择。", error);
    }
    await loadStyleCatalog(state.mode);
  });
});

el.categoryButtons.querySelectorAll("button").forEach((button) => {
  button.addEventListener("click", () => {
    resetSelectedStyle();
    state.branchSelection.nonRealCategory = button.dataset.category;
    renderScopeControls();
  });
});

el.realCategoryButtons.querySelectorAll("button").forEach((button) => {
  button.addEventListener("click", () => {
    resetSelectedStyle();
    state.branchSelection.realCategory = button.dataset.realCategory;
    renderScopeControls();
  });
});

el.realIntegratedBranches.querySelectorAll("button").forEach((button) => {
  button.addEventListener("click", () => {
    resetSelectedStyle();
    state.branchSelection.realIntegratedBranch = button.dataset.realIntegratedBranch;
    renderScopeControls();
  });
});

el.bigTextBranches.querySelectorAll("button").forEach((button) => {
  button.addEventListener("click", () => {
    resetSelectedStyle();
    state.branchSelection.bigTextBranch = button.dataset.branch;
    renderScopeControls();
  });
});

el.sentenceBackgroundBranches.querySelectorAll("button").forEach((button) => {
  button.addEventListener("click", () => {
    resetSelectedStyle();
    state.branchSelection.sentenceBackgroundBranch = button.dataset.sentenceBranch;
    renderScopeControls();
  });
});

const creativeEditor = createCreativeCanvas({
  getFiles: () => state.files,
  titleInput: el.titleInput,
  getStyle: () => state.selectedStyle,
  isLocked: () => styleTaskIsRunning(activeStyleTask()),
  onChange: () => { invalidatePlan(); saveActiveTaskWorkspace(); renderPreview(); },
  onLayoutChange: () => { saveActiveTaskWorkspace(); renderPreview(); },
  importImages: async (images, position) => {
    const task = activeStyleTask();
    const workspaceFiles = task?.files || state.files;
    const workspaceRevision = task?.workspaceRevision ?? state.workspaceRevision;
    workspaceFiles.canvasImporting = true;
    renderPromptButtonState();
    let records;
    try { records = await Promise.all(images.map((image) => imageFileRecord(image))); }
    finally { workspaceFiles.canvasImporting = false; renderPromptButtonState(); }
    // An upload belongs to the workspace where it started, even if the user switches styles.
    if ((task?.workspaceRevision ?? state.workspaceRevision) !== workspaceRevision) return;
    const failures = records.filter((file) => file.status !== "stored_local_file");
    const stored = records.filter((file) => file.status === "stored_local_file");
    stored.forEach((file, index) => {
      const x = position?.x ?? 440;
      const y = (position?.y ?? 48 + workspaceFiles.background.length * 310) + index * 310;
      file.canvas = { image: { x, y }, note: { x: x + 340, y }, noteVisible: false };
    });
    workspaceFiles.background.push(...stored);
    if (stored.length) invalidatePlan({ task });
    if (failures.length) window.alert(failures.map((file) => `${file.name}：${file.error}`).join("\n"));
    if (task ? activeTaskMatches(task) : state.files === workspaceFiles) {
      saveActiveTaskWorkspace(); renderPreview();
    }
  }
});

el.titleInput.addEventListener("input", () => {
  invalidatePlan();
  saveActiveTaskWorkspace();
  renderPreview();
});
el.imageSize.addEventListener("change", () => {
  invalidatePlan();
  renderPreview();
  autoSaveGenerationSettings();
});
el.imageQuality.addEventListener("change", autoSaveGenerationSettings);
installClearButton();
el.connectionMode?.addEventListener("change", () => applyConnectionMode("codex"));
el.textProvider.addEventListener("change", () => {
  rememberTextProviderDraft(state.activeTextProvider);
  showTextProvider(el.textProvider.value);
  const hasSavedKey = Boolean(state.apiConfig?.textProviderProfiles?.[el.textProvider.value]?.hasApiKey);
  el.apiConfigStatus.textContent = `${el.textProvider.options[el.textProvider.selectedIndex].text}：${hasSavedKey ? "API Key 已永久保存" : "API Key 尚未保存"}。`;
});
bindSecretInput(el.textApiKey);
bindSecretInput(el.imageApiKey);
el.oneClickGenerate?.addEventListener("change", async () => {
  const enabled = Boolean(el.oneClickGenerate.checked);
  applyOneClickGenerateMode(enabled);
  el.apiConfigStatus.textContent = `正在保存一键生成的${enabled ? "开启" : "关闭"}状态...`;
  try {
    const savedState = await persistOneClickGeneratePreference(enabled);
    if (state.oneClickGenerate === enabled && savedState === enabled) {
      el.apiConfigStatus.textContent = `一键生成已${enabled ? "开启" : "关闭"}并保存，下次打开将保持这个状态。`;
    }
  } catch (error) {
    if (state.oneClickGenerate === enabled) {
      el.apiConfigStatus.textContent = `一键生成当前已${enabled ? "开启" : "关闭"}，但长期保存失败：${error.message || error}`;
    }
  }
});
window.addEventListener("pagehide", () => {
  if (state.userPersonSourceObjectUrl) URL.revokeObjectURL(state.userPersonSourceObjectUrl);
  rememberLastMode(state.mode);
  if (navigator.sendBeacon) {
    const uiStateBody = new Blob(
      [JSON.stringify({ mode: state.mode })],
      { type: "application/json" }
    );
    navigator.sendBeacon("/api/ui-state", uiStateBody);
  }
  rememberOneClickGeneratePreference(state.oneClickGenerate);
  if (!navigator.sendBeacon) return;
  const body = new Blob(
    [JSON.stringify({ oneClickGenerate: state.oneClickGenerate })],
    { type: "application/json" }
  );
  navigator.sendBeacon("/api/config/one-click-generate", body);
});
el.saveApiConfigBtn.addEventListener("click", () => runButtonTask(el.saveApiConfigBtn, "正在保存...", saveApiConfig));
el.openSettingsBtn.addEventListener("click", () => {
  el.apiSettingsDialog.showModal();
  refreshCodexAppServerStatus(true);
});
el.connectCodexBtn?.addEventListener("click", async () => {
  const previousText = el.connectCodexBtn.textContent;
  el.connectCodexBtn.disabled = true;
  el.connectCodexBtn.textContent = "正在打开登录…";
  try {
    const response = await fetch("/api/codex/login", { method: "POST" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "无法启动 Codex 登录");
    renderCodexAppServerStatus(result.status || {});
  } catch (error) {
    renderCodexAppServerStatus({ canRun: false, message: error.message || String(error) });
  } finally {
    el.connectCodexBtn.disabled = false;
    el.connectCodexBtn.textContent = previousText;
  }
});
el.closeSettingsBtn.addEventListener("click", () => el.apiSettingsDialog.close());
el.apiSettingsDialog.addEventListener("click", (event) => {
  if (event.target === el.apiSettingsDialog) el.apiSettingsDialog.close();
});
el.openUserPersonBtn?.addEventListener("click", async () => {
  el.userPersonDialog?.showModal();
  try {
    await loadUserPersonProfile();
  } catch (error) {
    if (el.userPersonStatus) el.userPersonStatus.textContent = `读取失败：${error.message || error}`;
  }
});
el.closeUserPersonBtn?.addEventListener("click", () => el.userPersonDialog?.close());
el.userPersonDialog?.addEventListener("click", (event) => {
  if (event.target === el.userPersonDialog) el.userPersonDialog.close();
});
el.userPersonInput?.addEventListener("change", renderUserPersonSourceSelection);
el.generateUserPersonBtn?.addEventListener("click", async () => {
  const button = el.generateUserPersonBtn;
  const previousText = button.textContent;
  button.disabled = true;
  button.textContent = "正在生成高清照片...";
  if (el.userPersonStatus) {
    el.userPersonStatus.textContent = "正在交给 Codex App Server 生成高清本人照片，请稍候。";
  }
  try {
    await generateUserPersonPortrait();
  } catch (error) {
    if (el.userPersonStatus) el.userPersonStatus.textContent = `生成失败：${error.message || error}`;
  } finally {
    button.textContent = previousText;
    button.disabled = !el.userPersonInput?.files?.length;
  }
});
el.saveBtn.addEventListener("click", () => runButtonTask(
  el.saveBtn,
  "",
  runPrimaryAction
));
el.generateImageBtn.addEventListener("click", () => runButtonTask(el.generateImageBtn, "正在生成封面...", runCoverImageAction));
el.revisionInput.addEventListener("input", () => {
  renderRevisionActionState();
  renderPromptButtonState();
});
el.revisionImages.addEventListener("change", renderRevisionPickerLabels);
el.closeDoodleBtn?.addEventListener("click", closeDoodleEditor);
el.cancelDoodleBtn?.addEventListener("click", closeDoodleEditor);
el.clearDoodleBtn?.addEventListener("click", clearDoodleCanvas);
el.importDoodleBtn?.addEventListener("click", () => runButtonTask(el.importDoodleBtn, "正在导入...", importDoodleAsRevisionImage));
el.doodleCanvas?.addEventListener("pointerdown", beginDoodleStroke);
el.doodleCanvas?.addEventListener("pointermove", continueDoodleStroke);
el.doodleCanvas?.addEventListener("pointerup", endDoodleStroke);
el.doodleCanvas?.addEventListener("pointercancel", endDoodleStroke);
el.doodleCanvas?.addEventListener("lostpointercapture", () => {
  state.doodleDrawing = false;
});
el.doodleDialog?.addEventListener("click", (event) => {
  if (event.target === el.doodleDialog) closeDoodleEditor();
});

bindWindowControls();
bindGalleryNavigation();
bindFloatingTooltips();
bindDropZones();
window.desktopFiles?.onActiveDocumentChanged?.((documentContext) => {
  try {
    applyActiveDocument(documentContext);
  } catch (error) {
    console.error("同步当前编辑文稿失败", error);
  }
});

async function initializeApp() {
  renderRevisionPickerLabels();
  renderMaterialList();
  applyOneClickGenerateMode(state.oneClickGenerate, { clearDraft: false });
  state.mode = await readSavedMode();
  renderMode();
  await Promise.all([
    loadStyleCatalog(state.mode),
    loadApiConfig(),
    loadUserPersonProfile()
  ]);
  await syncActiveDocumentFromDesktop();
}

initializeApp().catch((error) => {
  console.error("界面初始化失败", error);
  renderMode();
});
