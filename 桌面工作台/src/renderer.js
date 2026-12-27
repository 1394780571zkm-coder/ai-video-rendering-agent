const api = window.desktopApi;

const savedRunConfig = (() => {
  try {
    return JSON.parse(localStorage.getItem("codex-run-config") || "{}");
  } catch {
    return {};
  }
})();

const savedModelCatalog = (() => {
  try {
    const cached = JSON.parse(localStorage.getItem("codex-model-catalog") || "null");
    const age = Date.now() - Number(cached?.savedAt || 0);
    if (!Array.isArray(cached?.models) || !cached.models.length || age < 0 || age > 7 * 24 * 60 * 60_000) return null;
    cached.models = cached.models.filter((model) => String(model?.id || model?.model || "").trim());
    if (!cached.models.length) return null;
    return cached;
  } catch {
    return null;
  }
})();

const state = {
  workspaceMode: "studio",
  source: "snapshot",
  workspaceRoot: null,
  projects: [],
  projectSnapshotFingerprint: "",
  projectId: "",
  activeDocument: null,
  unitId: "",
  previewMode: "skills",
  search: "",
  codexStatus: {
    phase: "starting",
    canRun: false,
    accountLabel: "",
    message: "正在启动智能助手……",
    version: "",
  },
  codexModels: savedModelCatalog?.models || [],
  codexModelsSource: savedModelCatalog ? "cache" : "none",
  runConfig: {
    modelId: savedRunConfig.modelId || "",
    reasoningEffort: savedRunConfig.reasoningEffort || "",
    serviceTier: savedRunConfig.serviceTier || "",
  },
  selectedNarration: null,
  selectedProjectCanvas: null,
  projectNameEdited: false,
  uploadBusy: false,
  unitPreparationRuns: new Map(),
  renderBusyUnitKeys: new Set(),
  selectedRenderJobByUnit: new Map(),
  unitProductionBusy: new Set(),
  unitSkillSelectionPending: new Map(),
  unitAnimationPlanRuns: new Map(),
  projectRefreshSequence: 0,
  unitAcceptingRenderJobs: new Set(),
  materialImportBusy: new Set(),
  materialPickerSlotId: "",
  guidanceCanvas: {
    open: false,
    loading: false,
    saving: false,
    importing: false,
    dirty: false,
    projectId: "",
    unitId: "",
    writerLinked: false,
    canvasPath: "",
    canvasSha256: "",
    canvas: { nodes: [], edges: [] },
    previewUrls: {},
    selectedNodeId: "",
    selectedEdgeId: "",
    connectFromNodeId: "",
    tool: "select",
    spacePressed: false,
    panX: 0,
    panY: 0,
    zoom: 1,
    history: [],
    future: [],
    message: "",
  },
  runMonitor: {
    runId: "",
    active: false,
    status: "idle",
    events: [],
  },
  monitorExpanded: true,
  settingsReturnToUpload: false,
  chatByProject: new Map(),
  chatDrafts: new Map(),
  chatScrollByKey: new Map(),
  renderedChatHtml: "",
  displayedChatKey: "",
  chatOperations: new Map(),
  get chatOperation() { return this.chatOperations.get(chatScope()); },
  get chatBusy() { return Boolean(this.chatOperation); },
  renderStarts: new Map(),
  atomicSkills: [],
  atomicJobs: [],
  atomicSkillId: "",
  atomicJobId: "",
  atomicSourceFile: null,
  atomicSourceLoading: false,
  atomicUserMaterials: [],
  atomicArtifactMode: "assets",
  atomicLoadingSkills: false,
  atomicLoadingJobs: false,
  atomicJobsLoadError: "",
  atomicCreating: false,
  atomicDraftSubmission: null,
  atomicSupplement: null,
  atomicSupplementDrafts: new Map(),
  atomicAcceptingJobs: new Set(),
  atomicDeletingJobs: new Set(),
  atomicStoppingJobs: new Set(),
  atomicResuming: false,
  atomicChatBusy: false,
  atomicChatByJob: new Map(),
  atomicChatAccessByJob: new Map(),
  atomicChatAccessLoading: new Set(),
  atomicTerminalNoticeByJob: new Map(),
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const pendingMediaRegionRenders = new Map();
let pendingMediaRegionFlushTimer = null;
let externalProjectRefreshTimer = null;
let externalProjectRefreshPending = false;
let externalProjectRefreshInFlight = false;
let lastExternalProjectChangeSequence = 0;
let lastUserInputAt = 0;
let userInputCompositionActive = false;
const EXTERNAL_PROJECT_REFRESH_DEBOUNCE_MS = 500;
const EXTERNAL_PROJECT_REFRESH_RETRY_MS = 800;

function mediaRegionSignature(scope, values = []) {
  return JSON.stringify([scope, ...values]);
}

function currentFullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function mediaPlaybackKey(video) {
  const source = String(video?.dataset?.mediaKey || video?.getAttribute("src") || video?.currentSrc || video?.src || "");
  try {
    const url = new URL(source);
    if (url.protocol === "file:") url.searchParams.delete("v");
    return url.href;
  } catch { return source; }
}

function captureMediaPlayback(root) {
  const occurrences = new Map();
  return [...root.querySelectorAll("video")].map((video) => {
    const source = mediaPlaybackKey(video);
    const occurrence = occurrences.get(source) || 0;
    occurrences.set(source, occurrence + 1);
    return {
      source,
      occurrence,
      currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      wasPlaying: !video.paused && !video.ended,
      muted: video.muted,
      volume: video.volume,
      playbackRate: video.playbackRate,
    };
  });
}

function restoreMediaPlayback(root, states) {
  if (!states.length) return;
  const videosBySource = new Map();
  for (const video of root.querySelectorAll("video")) {
    const source = mediaPlaybackKey(video);
    if (!videosBySource.has(source)) videosBySource.set(source, []);
    videosBySource.get(source).push(video);
  }
  for (const state of states) {
    const video = videosBySource.get(state.source)?.[state.occurrence];
    if (!video) continue;
    video.muted = state.muted;
    video.volume = state.volume;
    video.playbackRate = state.playbackRate;
    const resume = () => {
      try {
        if (state.currentTime > 0 && Number.isFinite(video.duration)) {
          video.currentTime = Math.min(state.currentTime, Math.max(0, video.duration - 0.01));
        }
      } catch {}
      if (state.wasPlaying) video.play().catch(() => {});
    };
    if (video.readyState >= 1) resume();
    else video.addEventListener("loadedmetadata", resume, { once: true });
  }
}

function commitMediaRegionRender(root, pending) {
  const playback = pending.playback || captureMediaPlayback(root);
  root.innerHTML = pending.markup;
  root.dataset.mediaRenderKey = pending.key;
  pending.bind?.();
  restoreMediaPlayback(root, playback);
}

function flushPendingMediaRegionRenders() {
  if (!pendingMediaRegionRenders.size) {
    if (pendingMediaRegionFlushTimer !== null) {
      window.clearTimeout(pendingMediaRegionFlushTimer);
      pendingMediaRegionFlushTimer = null;
    }
    return;
  }
  if (currentFullscreenElement()) {
    if (pendingMediaRegionFlushTimer === null) {
      pendingMediaRegionFlushTimer = window.setTimeout(() => {
        pendingMediaRegionFlushTimer = null;
        flushPendingMediaRegionRenders();
      }, 50);
    }
    return;
  }
  if (pendingMediaRegionFlushTimer !== null) {
    window.clearTimeout(pendingMediaRegionFlushTimer);
    pendingMediaRegionFlushTimer = null;
  }
  for (const [root, pending] of pendingMediaRegionRenders) {
    pendingMediaRegionRenders.delete(root);
    if (!root.isConnected || root.dataset.mediaRenderKey === pending.key) continue;
    commitMediaRegionRender(root, pending);
  }
}

function renderStableMediaRegion(root, key, markup, bind) {
  if (!root) return false;
  const renderKey = String(key || "");
  if (root.dataset.mediaRenderKey === renderKey) {
    pendingMediaRegionRenders.delete(root);
    return false;
  }

  const fullscreenElement = currentFullscreenElement();
  if (fullscreenElement && root.contains(fullscreenElement)) {
    const deferredPlayback = pendingMediaRegionRenders.get(root)?.playback || captureMediaPlayback(root);
    pendingMediaRegionRenders.set(root, { key: renderKey, markup, bind, playback: deferredPlayback });
    return false;
  }

  pendingMediaRegionRenders.delete(root);
  commitMediaRegionRender(root, { key: renderKey, markup, bind });
  return true;
}

document.addEventListener("fullscreenchange", flushPendingMediaRegionRenders);
document.addEventListener("webkitfullscreenchange", flushPendingMediaRegionRenders);
document.addEventListener("input", () => { lastUserInputAt = Date.now(); }, true);
document.addEventListener("compositionstart", () => {
  userInputCompositionActive = true;
  lastUserInputAt = Date.now();
}, true);
document.addEventListener("compositionend", () => {
  userInputCompositionActive = false;
  lastUserInputAt = Date.now();
  if (externalProjectRefreshPending) scheduleExternalProjectRefresh(EXTERNAL_PROJECT_REFRESH_RETRY_MS);
}, true);

function padUnit(order) {
  return String(order).padStart(2, "0");
}

function currentProject() {
  return state.projects.find((project) => project.id === state.projectId) ?? state.projects[0];
}

async function selectSharedDocumentForProject(project = currentProject()) {
  if (!project?.id) return null;
  const result = await api.selectActiveDocument({ workbenchProjectId: project.id });
  if (!result?.ok) throw new Error(result?.error || "无法同步当前项目文稿。");
  state.activeDocument = result.context || null;
  return state.activeDocument;
}

function currentUnit() {
  const project = currentProject();
  return project?.units.find((unit) => unit.id === state.unitId) ?? project?.units[0];
}

function unitUiTaskKey(projectId, unitId) {
  return `${String(projectId || "").trim()}/${String(unitId || "").trim()}`;
}

function preparationRun(projectId, unitId) {
  return state.unitPreparationRuns.get(unitUiTaskKey(projectId, unitId)) || null;
}

function unitPreparationIsBusy(projectId, unitId) {
  return preparationRun(projectId, unitId)?.status === "running";
}

function anyUnitPreparationIsBusy() {
  return [...state.unitPreparationRuns.values()].some((run) => run.status === "running");
}

function createUnitOperationId(kind, projectId, unitId) {
  const suffix = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${String(kind || "unit").replace(/[^a-z0-9_-]/gi, "_")}-${String(projectId || "project").replace(/[^a-z0-9_-]/gi, "_").slice(0, 24)}-${String(unitId || "unit").replace(/[^a-z0-9_-]/gi, "_")}-${suffix}`.slice(0, 128);
}

function beginUnitPreparationRun(projectId, unitId, kind, message) {
  const operationId = createUnitOperationId(kind, projectId, unitId);
  state.unitPreparationRuns.set(unitUiTaskKey(projectId, unitId), {
    projectId,
    unitId,
    operationId,
    kind,
    status: "running",
    stage: "starting",
    message,
    error: "",
  });
  return operationId;
}

function updateUnitPreparationRun({ projectId, unitId, operationId, stage = "", message = "" } = {}) {
  const key = unitUiTaskKey(projectId, unitId);
  const run = state.unitPreparationRuns.get(key);
  if (!run || run.status !== "running" || !operationId || run.operationId !== operationId) return false;
  state.unitPreparationRuns.set(key, {
    ...run,
    stage: String(stage || run.stage || "running"),
    message: String(message || run.message || ""),
  });
  return true;
}

function finishUnitPreparationRun(projectId, unitId, operationId, { error = "" } = {}) {
  const key = unitUiTaskKey(projectId, unitId);
  const run = state.unitPreparationRuns.get(key);
  if (!run || run.operationId !== operationId) return false;
  state.unitPreparationRuns.delete(key);
  return true;
}

function restoreUnitMutationRuns(snapshot = {}) {
  const leases = Array.isArray(snapshot?.leases) ? snapshot.leases : [];
  const preparationKinds = new Set(["analysis", "project_preparation", "material_recheck"]);
  const activeKeys = new Set();
  for (const lease of leases) {
    const projectId = String(lease?.projectId || "").trim();
    const unitId = String(lease?.unitId || "").trim();
    const operationId = String(lease?.operationId || "").trim();
    if (!projectId || !unitId || !operationId || !preparationKinds.has(String(lease?.kind || ""))) continue;
    const key = unitUiTaskKey(projectId, unitId);
    activeKeys.add(key);
    const existing = state.unitPreparationRuns.get(key);
    if (existing?.operationId === operationId && existing.status === "running") continue;
    state.unitPreparationRuns.set(key, {
      projectId,
      unitId,
      operationId,
      kind: String(lease?.kind || "preparation"),
      status: "running",
      stage: "restored",
      message: "这个单元的任务仍在后台运行，正在恢复实时状态……",
      error: "",
    });
  }
  for (const [key, run] of state.unitPreparationRuns) {
    if (run?.stage === "restored" && !activeKeys.has(key)) state.unitPreparationRuns.delete(key);
  }
}

async function syncUnitMutationRuns() {
  const snapshot = await api.getUnitMutationStatus();
  const previous = state.unitPreparationRuns.size;
  restoreUnitMutationRuns(snapshot);
  if (previous || state.unitPreparationRuns.size) renderUnitPreparationState();
  return snapshot;
}

function renderUnitPreparationState() {
  if (deferWindowPaint('preparation', renderUnitPreparationState)) return;
  renderUnitsAndCurrent();
  renderCodexStatus();
}

function unitRenderIsBusy(projectId, unitId) {
  return state.renderBusyUnitKeys.has(unitUiTaskKey(projectId, unitId));
}

function setUnitRenderBusy(projectId, unitId, busy) {
  const key = unitUiTaskKey(projectId, unitId);
  if (busy) state.renderBusyUnitKeys.add(key);
  else state.renderBusyUnitKeys.delete(key);
}

function unitProductionJobs(unit) {
  const jobs = unit?.production?.jobs ?? unit?.renderJobs;
  return Array.isArray(jobs) ? jobs : [];
}

function unitRenderJobSelectionKey(project = currentProject(), unit = currentUnit()) {
  return project?.id && unit?.id ? `${project.id}/${unit.id}` : "";
}

function currentUnitRenderJob(unit = currentUnit(), project = currentProject()) {
  const jobs = unitProductionJobs(unit);
  if (!jobs.length) return null;
  const key = unitRenderJobSelectionKey(project, unit);
  const selectedId = key ? state.selectedRenderJobByUnit.get(key) : "";
  const selected = jobs.find((job) => String(job.renderJobId || job.id || "") === selectedId);
  if (selected) return selected;
  const preferred = jobs.find((job) => atomicJobStatus(job) === "awaiting_keyframe_review")
    || jobs.find((job) => ["awaiting_user_review", "revision_queued", "revision_running"].includes(normalizedRenderStatus(job.status || job.state?.status)))
    || jobs.find((job) => ["running", "production_running", "preflight_running", "queued", "starting"].includes(normalizedRenderStatus(job.status || job.state?.status)))
    || jobs[0];
  if (key && preferred) state.selectedRenderJobByUnit.set(key, String(preferred.renderJobId || preferred.id || ""));
  return preferred || null;
}

// 同一单元共用写入锁，消息仍按具体任务与实例路由。
function chatScope(project = currentProject(), unit = currentUnit()) {
  return unitUiTaskKey(project?.id, unit?.id);
}

function currentChatKey(project = currentProject(), unit = currentUnit()) {
  const projectId = project?.id;
  const unitId = unit?.id;
  const renderJob = currentUnitRenderJob(unit, project);
  const renderJobId = renderJob?.renderJobId || "";
  const taskInstanceId = renderJob?.taskInstanceId || "";
  return projectId && unitId
    ? `${projectId}/${unitId}${renderJobId ? `/${renderJobId}${taskInstanceId ? `/${taskInstanceId}` : ""}` : ""}`
    : projectId || "__workspace__";
}

function currentChatConversation(key = currentChatKey()) {
  const job = key === currentChatKey() ? currentUnitRenderJob() : null;
  const previous = state.chatByProject.get(key);
  const generation = job?.createdAt || "";
  if (!previous || (generation && previous.generation !== generation)) {
    state.chatByProject.set(key, { messages: [], threadId: "", turnId: "", modelDisplayName: "", generation });
  }
  const conversation = state.chatByProject.get(key);
  if (job) {
    conversation.threadId = String(job.threadId || job.codexThreadId || job.state?.codexThreadId || conversation.threadId || "");
    const existing = new Set(conversation.messages.map((item) => [item.role, item.content, item.turnId || "", item.createdAt || ""].join("\u001f")));
    for (const row of Array.isArray(job.chatMessages) ? job.chatMessages : []) {
      const content = String(row?.content || "").trim();
      const role = row?.role === "user" ? "user" : "assistant";
      if (!content) continue;
      const createdAt = String(row?.createdAt || "");
      const turnId = String(row?.turnId || "");
      const fingerprint = [role, content, turnId, createdAt].join("\u001f");
      if (existing.has(fingerprint)) continue;
      let optimistic = null;
      for (let index = conversation.messages.length - 1; index >= 0; index -= 1) {
        const candidate = conversation.messages[index];
        if (candidate.role === role
            && candidate.content === content
            && !candidate.createdAt
            && !candidate.turnId) {
          optimistic = candidate;
          break;
        }
      }
      if (optimistic) {
        optimistic.id = row.id;
        optimistic.createdAt = createdAt;
        optimistic.turnId = turnId;
        optimistic.time = createdAt ? chatClock(createdAt) : optimistic.time;
        optimistic.modelId = String(row?.modelId || optimistic.modelId || "");
        optimistic.attachments = row.attachments || optimistic.attachments || [];
        existing.add([role, content, turnId, createdAt].join("\u001f"));
        continue;
      }
      existing.add(fingerprint);
      conversation.messages.push({
        id: row.id,
        role,
        content,
        attachments: row.attachments || [],
        time: createdAt ? chatClock(createdAt) : chatClock(),
        createdAt,
        turnId,
        modelId: String(row?.modelId || ""),
      });
    }
  }
  return conversation;
}

function forgetUnitChat(projectId, unitId) {
  const prefix = `${projectId}/${unitId}`;
  const belongsToUnit = key => key === prefix || key.startsWith(`${prefix}/`);
  for (const store of [state.chatByProject, state.chatDrafts, state.chatScrollByKey]) {
    for (const key of store.keys()) if (belongsToUnit(key)) store.delete(key);
  }
  if (belongsToUnit(state.displayedChatKey || "")) {
    chatMedia.clear(state.displayedChatKey);
    state.displayedChatKey = "";
    const input = $("#chatInput");
    if (input) input.value = "";
  }
}

function chatClock(value = Date.now()) {
  return new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

const CHAT_WORKER_RECEIPT_KEYS = [
  "status",
  "outputPaths",
  "blockingCode",
  "missingMaterials",
  "entryPath",
  "frames",
  "compatible",
  "hardBlockers",
  "passed",
  "issues",
];

function extractChatJsonObjects(source) {
  const results = [];
  const tryParse = (slice) => {
    const trimmed = String(slice || "").trim();
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(source);
  if (direct) return [direct];
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRegex.exec(source)) !== null) {
    const parsed = tryParse(match[1]);
    if (parsed) results.push(parsed);
  }
  if (results.length) return results;
  let inString = false;
  let escaped = false;
  let depth = 0;
  let start = -1;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const parsed = tryParse(source.slice(start, i + 1));
        if (parsed) results.push(parsed);
        start = -1;
      }
    }
  }
  return results;
}

function sanitizeChatDisplayContent(role, value) {
  const raw = String(value || "");
  if (role !== "assistant" || !raw.includes("{")) return raw;
  const candidates = extractChatJsonObjects(raw);
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const obj = candidates[i];
    if (typeof obj.reply === "string" && obj.reply.trim()
        && ("plan" in obj || "needsClarification" in obj || Object.keys(obj).every((k) => ["reply", "plan", "needsClarification"].includes(k)))) {
      return obj.reply.trim();
    }
    if (typeof obj.summary === "string" && obj.summary.trim()
        && CHAT_WORKER_RECEIPT_KEYS.some((key) => key in obj)) {
      return obj.summary.trim();
    }
  }
  return raw;
}

function chatText(value, role = "") {
  return escapeHtml(sanitizeChatDisplayContent(role, value)).replaceAll("\n", "<br>");
}

function setChatConfigPopover(open) {
  const popover = $("#chatRunConfigPopover");
  const button = $("#chatRunConfigBtn");
  if (!popover || !button) return;
  const visible = Boolean(open);
  if (!visible) closeCodexSelectMenus();
  popover.hidden = !visible;
  button.setAttribute("aria-expanded", String(visible));
}

function renderCodexChat() {
  if (deferWindowPaint('chat', renderCodexChat)) return;
  const messagesRoot = $("#chatMessages");
  if (!messagesRoot) return;
  const project = currentProject();
  const unit = currentUnit();
  const renderJob = currentUnitRenderJob(unit, project);
  const chatKey = currentChatKey();
  const input = $("#chatInput");
  const chatChanged = state.displayedChatKey !== chatKey;
  const scrollPosition = {
    top: messagesRoot.scrollTop,
    followLatest: messagesRoot.scrollHeight - messagesRoot.clientHeight - messagesRoot.scrollTop <= 24,
  };
  if (state.displayedChatKey) state.chatScrollByKey.set(state.displayedChatKey, scrollPosition);
  const nextScrollPosition = chatChanged ? state.chatScrollByKey.get(chatKey) : scrollPosition;
  if (chatChanged) {
    if (state.displayedChatKey) state.chatDrafts.set(state.displayedChatKey, input.value);
    input.value = state.chatDrafts.get(chatKey) || "";
    state.displayedChatKey = chatKey;
  }
  const conversation = currentChatConversation();
  const active = state.chatOperation?.key === chatKey ? state.chatOperation : null;
  const pending = conversation.pending || [];
  const renderThreadId = String(renderJob?.threadId || renderJob?.codexThreadId || renderJob?.state?.codexThreadId || unit?.renderThreadId || unit?.renderState?.codexThreadId || unit?.renderState?.threadId || "");
  const visibleThreadId = renderThreadId || conversation.threadId;
  const editableUnitMode = unitRenderChatIsEditable(unit);
  const materialChat = renderJob && atomicJobStatus(renderJob) === "waiting_materials";
  const plan = unit?.animationPlan;
  const planPending = Boolean(plan && (plan.stale || plan.status !== "confirmed"));
  const keyframeReview = renderJob && atomicJobStatus(renderJob) === "awaiting_keyframe_review"
    ? renderJob.keyframeReview || renderJob.state?.keyframeReview : null;
  const keyframeApprovalBusy = state.unitProductionBusy.has(`${project?.id}/${unit?.id}`)
    || state.chatBusy || renderJob?.worker?.alive || renderJob?.worker?.ownedProcessAlive;
  const starting = state.renderStarts.get(unitRenderJobSelectionKey(project, unit));
  const renderJobWaiting = Boolean(starting || isRunningUnitJob(renderJob));
  const lockedTaskConfig = Boolean(renderJob?.exists);
  const connected = Boolean(state.codexStatus.canRun);
  const planRun = state.unitAnimationPlanRuns.get(`${project?.id}/${unit?.id}`);
  const upstreamUnavailable = planRun?.upstreamUnavailable;
  const badge = $("#chatConnectionBadge");
  badge.textContent = active?.stopping ? "正在停止" : pending.length ? `待发送 ${pending.length} 条` : active ? (planRun?.retrying ? "正在重试" : "回复中") : upstreamUnavailable ? "API 暂时不可用" : connected ? "本地已连接" : codexPhaseTitle(state.codexStatus);
  badge.className = `chat-connection-badge ${active ? "busy" : connected && !upstreamUnavailable ? "ready" : "error"}`;
  $("#chatProjectName").textContent = project && unit
    ? `${project.name} · 第 ${Number(unit.order || 0) || 1} 单元`
    : project ? `${project.name}项目` : "整个工作台";
  $("#chatThreadInfo").textContent = visibleThreadId
    ? `制作对话 ${shortRuntimeId(visibleThreadId)}`
    : "尚未开始制作";
  $("#chatThreadInfo").title = "";
  $("#chatContextMode").textContent = materialChat
    ? "可发送图片，或说明要复用哪个单元的素材或效果。到「先补齐素材」确认后继续制作。"
    : editableUnitMode
    ? (renderJob
      ? `当前独立任务：${renderJob.title || renderJob.primarySkillTitle || renderJob.renderJobId}；消息会进入原制作对话并生成下一版。`
      : "当前单元可编辑：消息会进入已有动画制作上下文。")
    : renderJobWaiting
      ? "可以继续补充要求，当前任务可修改时会按顺序发送。"
      : "当前单元为只读状态，智能助手可以查看内容。";

  const planMessages = plan?.messages || (plan ? [{ id: plan.id, role: 'assistant', content: plan.content, createdAt: plan.createdAt }] : []);
  const clarificationMessage = plan?.needsClarification
    ? [...planMessages].reverse().find((item) => item.role === 'assistant')
    : null;
  const planActionMessage = plan && !plan.needsClarification
    ? [...planMessages].reverse().find((item) => item.role === 'assistant')
    : null;
  const planStatusLabel = plan?.status === 'confirmed'
    ? (renderJob && atomicStatusView(renderJob).active ? '方案已确认，正在制作' : '方案已确认')
    : '';
  const visibleMessages = [...planMessages];
  for (const item of conversation.messages) {
    if (!visibleMessages.some((row) => item.id ? row.id === item.id : row.role === item.role && row.content === item.content && !item.turnId)) visibleMessages.push(item);
  }
  for (const entry of pending) visibleMessages.push({ ...entry, role: "user", time: "待发送" });
  const renderedMessages = visibleMessages.map((item) => `
    <article class="chat-message ${item.role}"${item.turnId ? ` data-turn-id="${escapeHtml(item.turnId)}"` : ""}${item.modelId ? ` data-model-id="${escapeHtml(item.modelId)}"` : ""}>
      <div class="chat-message-meta">
        <strong>${item.role === "user" ? "你" : item.role === "error" ? (item.upstreamUnavailable ? "API 服务错误" : "连接错误") : item.role === "config" ? "运行选项" : "智能助手"}</strong>
        <span>${escapeHtml(item.time)}${item.turnId ? ` · 处理轮次 ${escapeHtml(shortRuntimeId(item.turnId))}` : ""}</span>
      </div>
      <div class="chat-bubble">${chatText(item.content, item.role)}${chatMedia.markup(item.attachments)}${item === clarificationMessage ? '<div class="chat-clarification-hint">在对话框里直接输入你的回答</div>' : ''}${item === planActionMessage && planPending ? `<div id="animationPlanMessage" class="chat-plan-actions"><button type="button" class="primary-button" id="confirmAnimationPlanBtn" ${plan.stale || state.chatBusy ? "disabled" : ""}>确认方案并预览关键帧</button><button type="button" class="secondary-button" id="refreshAnimationPlanBtn" ${state.chatBusy ? "disabled" : ""}>重新理解画布</button></div>` : ''}${item === planActionMessage && planStatusLabel ? `<div id="animationPlanMessage" class="chat-plan-status">${planStatusLabel}</div>` : ''}</div>
    </article>`).join("");
  let messagesHtml = renderedMessages || `
    <div class="chat-empty">
      <span>智</span>
      <strong>这里是智能助手的真实对话。</strong>
      <p>${editableUnitMode ? (renderJob ? "当前任务已有独立制作对话，可以继续调整视频。" : "这个单元已有动画制作对话，可以继续调整当前动画。") : "你可以询问当前单元、项目内容或工作台状态；尚未制作动画时保持只读。"}</p>
    </div>`;
  if (plan) {
    if (planPending) $("#chatContextMode").textContent = plan.needsClarification
      ? "智能助手正在等待你的回答；直接在下方对话框输入即可。"
      : "先确认助手对原文和画布的理解。确认后会渲染关键帧供你查看。";
  }
  if (renderJob && (atomicJobStatus(renderJob) === "awaiting_scene_review" || renderJob.phase === "scene_authoring")) {
    messagesHtml += `<button type="button" class="primary-button" id="openUnitSceneBtn">打开单元动画编辑器</button>`;
  } else if (window.Studio?.sceneEditor?.canReopen(renderJob)) {
    messagesHtml += `<button type="button" class="primary-button" id="reopenUnitSceneBtn">继续编辑动画元素</button>`;
  }
  if (keyframeReview?.frames?.length) {
    $("#chatContextMode").textContent = "请检查关键帧。可以直接发送修改意见，或确认后进入单元动画编辑。";
    messagesHtml += `<section class="chat-bubble keyframe-review" id="unitKeyframeReview" aria-label="关键帧预览">
      ${keyframeReview.frames.map((frame) => `<figure>
        <button type="button" data-open-keyframe="${escapeHtml(frame.path)}" aria-label="打开 ${Number(frame.seconds)} 秒关键帧">
          <img src="${escapeHtml(atomicMediaPreviewUrl(frame))}" alt="${escapeHtml(frame.description)}" />
        </button>
        <figcaption>${Number(frame.seconds).toFixed(2)} 秒 · ${escapeHtml(frame.description)}</figcaption>
      </figure>`).join("")}
      <div class="chat-plan-actions">
        <button type="button" class="primary-button" id="approveUnitKeyframesBtn" ${keyframeApprovalBusy || planPending || !connected ? "disabled" : ""}>确认关键帧并生成可编辑动画</button>
      </div>
    </section>`;
  }
  if (active) {
    messagesHtml += `
      <article class="chat-message assistant thinking">
        <div class="chat-message-meta"><strong>智能助手</strong><span>正在处理</span></div>
        <div class="chat-bubble"><i></i><i></i><i></i></div>
      </article>`;
  }
  const messagesChanged = messagesHtml !== state.renderedChatHtml;
  if (messagesChanged) {
    messagesRoot.innerHTML = messagesHtml;
    state.renderedChatHtml = messagesHtml;
    $("#confirmAnimationPlanBtn")?.addEventListener("click", () => confirmAnimationPlan());
    $("#refreshAnimationPlanBtn")?.addEventListener("click", () => proposeUnitAnimation());
    $("#openUnitSceneBtn")?.addEventListener("click", () => window.Studio.sceneEditor.open(project,unit,renderJob));
    $("#reopenUnitSceneBtn")?.addEventListener("click", () => window.Studio.sceneEditor.reopen(project,unit,renderJob));
    $("#approveUnitKeyframesBtn")?.addEventListener("click", () => controlUnitProduction("approve_keyframes", {
      ...unitProductionTarget(project, unit, renderJob), reviewId: keyframeReview.id,
    }));
    messagesRoot.querySelectorAll("[data-open-keyframe]").forEach((button) => {
      button.addEventListener("click", () => api.openPath(button.dataset.openKeyframe));
    });
  }

  input.disabled = false;
  const worker = starting || (isRunningUnitJob(renderJob) ? renderJob : null);
  const stop = $("#chatStopBtn");
  stop.hidden = !active && !worker && !pending.length;
  stop.disabled = Boolean(active?.stopping || starting?.stopping || state.unitProductionBusy.has(`${project?.id}/${unit?.id}`) || atomicJobStatus(worker || {}) === "stopping");
  stop.textContent = stop.disabled ? "停止中…" : active ? "停止" : worker ? "停止制作" : "撤回排队";
  $("#chatSendBtn").disabled = !connected;
  $("#chatSendBtn").textContent = active || renderJobWaiting || pending.length ? "追加" : "发送";
  if (pending.length && !state.chatBusy && connected && !renderJobWaiting) {
    setTimeout(() => drainChatQueue(chatKey), 0);
  }
  $("#chatRunConfigBtn").disabled = state.chatBusy || lockedTaskConfig;
  $("#chatRunConfigBtn").setAttribute("aria-disabled", String(state.chatBusy || lockedTaskConfig));
  $("#chatRunConfigBtn").title = lockedTaskConfig ? "独立任务启动后沿用原制作对话与运行配置" : "选择模型与推理档位";
  [$("#chatModelSelect"), $("#chatReasoningEffortSelect"), $("#chatServiceTierSelect")]
    .filter(Boolean)
    .forEach((select) => { select.disabled = !connected || state.chatBusy || lockedTaskConfig || !state.codexModels.length; });
  syncRunConfigSelects();
  $("#chatHint").textContent = "";
  chatMedia.render('chatInput');
  window.studioReview?.renderContext();
  // Status polling must not interrupt reading. Apply synchronously so a queued
  // animation frame cannot pull the user down after they start scrolling up.
  if (messagesChanged || chatChanged) {
    messagesRoot.scrollTop = !nextScrollPosition || nextScrollPosition.followLatest
      ? messagesRoot.scrollHeight : nextScrollPosition.top;
  }
}

async function sendCodexChat() {
  const input = $("#chatInput");
  if (window.studioReview?.drawing) return;
  if (!state.codexStatus.canRun) {
    showToast("请先连接智能助手并完成登录");
    return;
  }
  const key = currentChatKey();
  const userImages = chatMedia.get(key);
  const typedMessage = input.value.trim();
  let review;
  try {
    review = await window.studioReview?.prepare(key, userImages);
  } catch (error) {
    showToast(error.message);
    return;
  }
  if (currentChatKey() !== key || input.value.trim() !== typedMessage || chatMedia.get(key).length !== userImages.length) return;
  const attachments = review?.attachments || userImages;
  const message = typedMessage || (attachments.length ? '请根据附图和批注修改画面。' : '');
  if (!message) return;
  const modelMessage = [message, review?.context].filter(Boolean).join('\n\n');
  if (modelMessage.length > 12000) {
    showToast('修改要求与批注说明合计不能超过 12,000 字符。');
    return;
  }
  const conversation = currentChatConversation(key);
  (conversation.pending ||= []).push({ id: crypto.randomUUID(), content: message, modelMessage, attachments, userImages, typedMessage, review });
  input.value = "";
  state.chatDrafts.delete(key);
  chatMedia.clear(key);
  input.focus();
  return drainChatQueue(key);
}

function restoreChatDraft(key, entries) {
  if (!entries.length) return;
  const input = state.displayedChatKey === key ? $("#chatInput") : null;
  const draft = input ? input.value : state.chatDrafts.get(key);
  const text = [...entries.map((entry) => entry.typedMessage), draft].filter(Boolean).join("\n");
  state.chatDrafts.set(key, text);
  if (input) input.value = text;
  chatMedia.restore(key, entries.flatMap((entry) => entry.userImages));
}

// Steer text into the current turn when possible. Images, cross-unit references
// and messages that miss the turn boundary need the full next-turn preparation.
async function steerPendingChat(operation, conversation) {
  if (!operation.sent || operation.job || operation.steering || operation.stopping) return;
  while (conversation.pending?.length && state.chatOperations.get(operation.scope) === operation && !operation.stopping) {
    const entry = conversation.pending[0];
    if (entry.deferred || entry.attachments.length || /单元|\bu\d+/i.test(entry.modelMessage)) break;
    entry.deferred = true;
    operation.steering = api.appendAssistantMessage({
      operationId: operation.operationId, messageId: entry.id, message: entry.modelMessage,
    }).catch(() => null);
    const result = await operation.steering;
    operation.steering = null;
    if (!result?.ok || conversation.pending[0] !== entry) break;
    conversation.pending.shift();
    (operation.additions ||= []).push(entry);
    conversation.messages.push({ id: entry.id, role: "user", content: entry.content, time: chatClock() });
    entry.review?.commit();
    renderCodexChat();
  }
}

async function drainChatQueue(chatKey) {
  if (currentChatKey() !== chatKey || !state.codexStatus.canRun) return;
  const conversation = currentChatConversation(chatKey);
  if (!conversation.pending?.length) return;
  const unit = currentUnit();
  const selectedRenderJob = currentUnitRenderJob();
  if (state.chatBusy || state.renderStarts.has(unitRenderJobSelectionKey()) || isRunningUnitJob(selectedRenderJob)) {
    renderCodexChat();
    if (state.chatOperation?.key === chatKey) await steerPendingChat(state.chatOperation, conversation);
    return;
  }
  const editable = unitRenderChatIsEditable(unit);
  const planning = unit && unitUsesAnimationPlan(unit) && (
    !unit.animationPlan || unit.animationPlan.stale || unit.animationPlan.status !== "confirmed"
    || (!editable && (!selectedRenderJob?.exists || atomicJobStatus(selectedRenderJob) === "stopped"))
  );
  if (!planning && selectedRenderJob && !editable) {
    restoreChatDraft(chatKey, conversation.pending.splice(0));
    showToast("当前任务暂不能修改，已将消息放回输入框。");
    renderCodexChat();
    return;
  }
  const entry = conversation.pending.shift();
  const { content: message, attachments, modelMessage, review } = entry;
  const messageId = entry.id;
  conversation.messages.push({ id: messageId, role: "user", content: message, attachments, time: chatClock() });
  if (planning) {
    const succeeded = await proposeUnitAnimation(modelMessage, unit.id, { attachments, messageId });
    if (succeeded) review?.commit();
    else {
      conversation.messages = conversation.messages.filter((item) => item.id !== messageId);
      restoreChatDraft(chatKey, [entry, ...conversation.pending.splice(0)]);
    }
    renderCodexChat();
    return;
  }
  const activeProjectId = currentProject()?.id || "";
  const activeUnitId = currentUnit()?.id || "";
  const activeRenderJobId = selectedRenderJob?.renderJobId || "";
  setChatConfigPopover(false);
  const operation = { scope: chatScope(), key: chatKey, operationId: crypto.randomUUID(), job: selectedRenderJob };
  state.chatOperations.set(operation.scope, operation);
  renderCodexChat();
  try {
    const editingScene = selectedRenderJob && atomicJobStatus(selectedRenderJob) === "awaiting_scene_review";
    const sceneVersion = editingScene ? await window.Studio.sceneEditor.saveForRevision(chatKey) : undefined;
    if (operation.stopping) throw new Error("已停止提交");
    operation.sent = true;
    const result = await api.sendCodexChat({
      operationId: operation.operationId,
      message: modelMessage,
      attachments,
      ...(editingScene ? {
        sceneRevision: {
          reviewId: selectedRenderJob.state?.keyframeReview?.id,
          version: sceneVersion ?? selectedRenderJob.state?.sceneReview?.version,
        },
      } : {}),
      projectId: activeProjectId,
      unitId: activeUnitId,
      renderJobId: activeRenderJobId,
      taskInstanceId: selectedRenderJob?.taskInstanceId || "",
      modelId: state.runConfig.modelId,
      reasoningEffort: state.runConfig.reasoningEffort,
      serviceTier: state.runConfig.serviceTier,
    });
    await operation.steering;
    if (!result.ok) {
      operation.stopped = result.stopped;
      throw new Error(result.error);
    }
    operation.submitted = result.queued;
    review?.commit();
    conversation.threadId = result.threadId || conversation.threadId;
    conversation.turnId = result.turnId || "";
    conversation.modelDisplayName = result.modelDisplayName || result.modelId || "Codex";
    conversation.messages.push({ role: "assistant", content: result.content, time: chatClock(), turnId: result.turnId, modelId: result.modelId });
    if (result.projectChanged && activeProjectId && activeUnitId) {
      try {
        await refreshProjectsPreservingSelection();
      } catch (refreshError) {
        conversation.messages.push({ role: "error", content: `修改已执行，但界面刷新失败：${refreshError.message}`, time: chatClock() });
      }
      if (result.renderVerificationError) {
        conversation.messages.push({ role: "error", content: `修改后的本地复核异常：${result.renderVerificationError}`, time: chatClock() });
        showToast("修改已执行，但本地复核异常");
      } else if (result.renderVerification?.ok) {
        conversation.messages.push({ role: "config", content: "修改后的视频已通过本地探测、完整解码与代表帧复核。", time: chatClock() });
        showToast("修改已完成并通过本地复核");
      } else if (result.renderVerification) {
        const reason = result.renderVerification.blockers?.[0]?.message || "修改后的输出没有通过本地复核";
        conversation.messages.push({ role: "error", content: reason, time: chatClock() });
        showToast("修改已执行，但输出未通过本地复核");
      }
    }
  } catch (error) {
    const unsent = [entry, ...(operation.additions || []), ...conversation.pending.splice(0)];
    restoreChatDraft(chatKey, unsent);
    const ids = new Set(unsent.map((item) => item.id));
    conversation.messages = conversation.messages.filter((item) => !ids.has(item.id));
    if (!operation.stopped) conversation.messages.push({ role: "error", content: error.message || "智能助手对话失败", time: chatClock() });
  } finally {
    if (operation.stopping && selectedRenderJob && operation.submitted) {
      await controlUnitProduction("stop", { projectId: activeProjectId, unitId: activeUnitId,
        renderJobId: activeRenderJobId, taskInstanceId: selectedRenderJob.taskInstanceId });
    }
    state.chatOperations.delete(operation.scope);
    renderCodexChat();
  }
}

const ATOMIC_ACTIVE_STATUSES = new Set([
  "accepted", "submitted", "queued", "starting", "preparing", "analyzing", "analysis", "planning",
  "generating", "production", "rendering", "validating", "running", "in_progress", "working", "resuming",
  "preflight_running", "production_running", "verifying_media", "verifying_visual", "repair_running",
  "revision_running", "recovering", "stopping",
]);
const ATOMIC_COMPLETED_STATUSES = new Set(["completed", "complete", "succeeded", "success", "done", "rendered"]);
const ATOMIC_FAILED_STATUSES = new Set(["failed", "failure", "error"]);
const ATOMIC_BLOCKED_STATUSES = new Set(["blocked", "prerequisite_missing", "incompatible", "waiting_materials", "waiting_for_materials", "waiting_quota", "waiting_user_input"]);
const ATOMIC_RECOVERABLE_STATUSES = new Set(["recoverable", "interrupted", "paused", "stale", "abandoned", "needs_review"]);
const ATOMIC_USER_REVIEW_STATUSES = new Set(["awaiting_user_review", "waiting_user_review", "user_review"]);

function atomicFirstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function atomicJobIdentifier(job = {}) {
  return atomicFirstString(job.jobId, job.id, job.taskId, job.projectId);
}

function atomicJobTitle(job = {}) {
  return atomicFirstString(job.title, job.name, job.projectName, job.sourceName, atomicJobIdentifier(job), "未命名任务");
}

function atomicJobThread(job = {}) {
  return atomicFirstString(job.threadId, job.codexThreadId, job.renderThreadId, job.state?.threadId);
}

function atomicJobStatus(job = {}) {
  return normalizedRenderStatus(job.status || job.state?.status || job.phase || "draft");
}

function atomicStatusView(job = {}) {
  const status = atomicJobStatus(job);
  if (status === "awaiting_scene_review") return { key: "review", label: "待调整单元动画", active: false, resumable: false };
  if (status === "awaiting_keyframe_review") return { key: "review", label: "待确认关键帧", active: false, resumable: false };
  if (status === 'waiting_user_input') return { key: 'waiting', label: '等待你回答', active: false, resumable: false };
  if (status === "stopped") return { key: "recoverable", label: "已停止", active: false, resumable: true };
  if (ATOMIC_USER_REVIEW_STATUSES.has(status)) return { key: "review", label: "待你验收", active: false, resumable: false };
  if (ATOMIC_COMPLETED_STATUSES.has(status)) return { key: "completed", label: "已完成", active: false, resumable: false };
  if (status === "needs_review") return { key: "recoverable", label: "待复核", active: false, resumable: true };
  if (ATOMIC_FAILED_STATUSES.has(status)) return { key: "failed", label: "失败", active: false, resumable: true };
  if (ATOMIC_RECOVERABLE_STATUSES.has(status)) return { key: "recoverable", label: status === "needs_review" ? "待复核" : "可继续", active: false, resumable: true };
  if (ATOMIC_BLOCKED_STATUSES.has(status)) {
    const waiting = /waiting|material/.test(status);
    const label = status === "waiting_quota" ? "待额度" : waiting ? "待素材" : "已阻塞";
    return { key: waiting ? "waiting" : "blocked", label, active: false, resumable: waiting };
  }
  if (ATOMIC_ACTIVE_STATUSES.has(status)) return { key: status === "queued" ? "queued" : "running", label: status === "queued" ? "排队中" : "制作中", active: true, resumable: false };
  return { key: "idle", label: status === "draft" ? "草稿" : "待开始", active: false, resumable: Boolean(atomicJobIdentifier(job)) };
}

function atomicPhaseLabel(value) {
  const key = normalizedRenderStatus(value);
  const labels = {
    queued: "等待启动",
    task_queue: "等待前序任务",
    preparing: "准备制作环境",
    preflight: "检查文稿与技能",
    preflight_running: "检查文稿与技能",
    production: "自主制作与渲染",
    production_running: "自主制作与渲染",
    revision: "按要求修改新版",
    revision_running: "按要求修改新版",
    repair: "自动返修",
    repair_running: "自动返修",
    verification: "本地验收",
    verifying_media: "完整解码与抽帧",
    verifying_visual: "代表帧视觉复核",
    recovering: "恢复原任务现场",
    continuing_first_candidate: "继续完成首个结果",
    stopping: "正在停止制作",
    user_stopped: "你已停止制作",
    external_wait: "等待智能助手额度",
    waiting_quota: "等待智能助手额度",
    waiting_materials: "等待必要素材",
    waiting_user_input: "等待你回答",
    keyframe_preview: "渲染关键帧预览",
    awaiting_scene_review: "等待你调整单元动画",
    awaiting_keyframe_review: "等待你确认关键帧",
    keyframes_approved: "关键帧已确认",
    user_review: "等待你查看成片",
    awaiting_user_review: "等待你查看成片",
    completed: "全部验收通过",
    failed: "暂未通过",
  };
  return labels[key] || String(value || "—");
}

function normalizeAtomicSkill(raw = {}, index = 0) {
  const references = Array.isArray(raw.referenceVideos) ? raw.referenceVideos : [];
  const firstReference = references.find((entry) => entry?.playable !== false && (entry?.url || entry?.path)) || references[0] || {};
  return {
    ...raw,
    id: atomicFirstString(raw.id, raw.manifestName, raw.relativePath, raw.root, `skill-${index + 1}`),
    title: atomicFirstString(raw.title, raw.name, raw.manifestName, raw.relativePath, `原子技能 ${index + 1}`),
    description: atomicFirstString(raw.description, raw.summary),
    category: atomicFirstString(raw.category, String(raw.relativePath || "").split(/[\\/]/)[0], "其他"),
    root: atomicFirstString(raw.root, raw.skillRoot),
    referenceVideoPath: atomicFirstString(raw.referenceVideoPath, firstReference.path),
    referenceVideoUrl: atomicFirstString(raw.referenceVideoUrl, firstReference.url, firstReference.previewUrl),
    referenceVideos: references,
  };
}

function normalizeAtomicJob(raw = {}) {
  const source = raw?.job && typeof raw.job === "object" ? raw.job : raw?.snapshot && typeof raw.snapshot === "object" ? raw.snapshot : raw;
  return {
    ...source,
    jobId: atomicJobIdentifier(source),
    title: atomicJobTitle(source),
    status: atomicJobStatus(source),
  };
}

function currentAtomicSkill() {
  return state.atomicSkills.find((skill) => skill.id === state.atomicSkillId) || state.atomicSkills[0] || null;
}

function currentAtomicJob() {
  return state.atomicJobs.find((job) => atomicJobIdentifier(job) === state.atomicJobId) || state.atomicJobs[0] || null;
}

function atomicConversation(jobId = state.atomicJobId) {
  const key = jobId || "__none__";
  if (!state.atomicChatByJob.has(key)) state.atomicChatByJob.set(key, { messages: [], revision: "" });
  return state.atomicChatByJob.get(key);
}

function atomicChatContentKey(message = {}) {
  return `content:${atomicFirstString(message.role, "assistant")}\u001f${atomicFirstString(message.content, message.text)}\u001f${atomicFirstString(message.turnId)}`;
}

function atomicChatMessageKey(message = {}) {
  const id = atomicFirstString(message.id, message.messageId, message.eventId);
  return id ? `id:${id}` : atomicChatContentKey(message);
}

function hydrateAtomicConversation(job = {}) {
  const jobId = atomicJobIdentifier(job);
  const rows = Array.isArray(job.chatMessages) ? job.chatMessages : [];
  if (!jobId || !rows.length) return;
  const conversation = atomicConversation(jobId);
  const merged = new Map(conversation.messages.map((message) => [atomicChatMessageKey(message), message]));
  for (const row of rows) {
    const createdAt = atomicFirstString(row.createdAt, row.updatedAt, row.time);
    const message = {
      ...row,
      id: atomicFirstString(row.id, row.messageId, row.eventId),
      role: atomicFirstString(row.role, "assistant"),
      content: atomicFirstString(row.content, row.text),
      createdAt,
      time: createdAt ? chatClock(createdAt) : atomicFirstString(row.time),
      turnId: atomicFirstString(row.turnId),
    };
    if (!message.content) continue;
    const key = atomicChatMessageKey(message);
    const pendingKey = atomicChatContentKey(message);
    const pendingMessage = key !== pendingKey ? merged.get(pendingKey) : null;
    if (pendingMessage) merged.delete(pendingKey);
    merged.set(key, { ...(merged.get(key) || pendingMessage || {}), ...message });
  }
  conversation.messages = [...merged.values()].sort((a, b) => {
    const left = Date.parse(a.createdAt || "");
    const right = Date.parse(b.createdAt || "");
    if (!Number.isFinite(left) || !Number.isFinite(right)) return 0;
    return left - right;
  });
  conversation.revision = atomicFirstString(job.chatRevision, job.revision, conversation.revision);
}

function mergeAtomicJob(raw) {
  const next = normalizeAtomicJob(raw);
  if (!next.jobId) return null;
  const index = state.atomicJobs.findIndex((job) => atomicJobIdentifier(job) === next.jobId);
  if (index >= 0) {
    const previous = state.atomicJobs[index];
    if (Date.parse(previous.updatedAt || "") > Date.parse(next.updatedAt || "")) return previous;
    state.atomicJobs[index] = { ...previous, ...next };
  }
  else state.atomicJobs.unshift(next);
  state.atomicJobs.sort((a, b) => atomicFirstString(b.updatedAt, b.createdAt).localeCompare(atomicFirstString(a.updatedAt, a.createdAt)));
  if (!state.atomicJobId) state.atomicJobId = next.jobId;
  const merged = state.atomicJobs.find((job) => atomicJobIdentifier(job) === next.jobId) || next;
  const access = state.atomicChatAccessByJob.get(next.jobId);
  if (access && access.fingerprint !== atomicChatAccessFingerprint(merged)) state.atomicChatAccessByJob.delete(next.jobId);
  hydrateAtomicConversation(merged);
  return merged;
}

function atomicPathToPreviewUrl(value) {
  const candidate = String(value || "").trim();
  if (!candidate) return "";
  if (/^(?:file|https?|data|blob):/i.test(candidate)) return candidate;
  if (/^[a-z]:[\\/]/i.test(candidate)) {
    return `file:///${candidate.replaceAll("\\", "/").split("/").map((part, index) => index === 0 ? part : encodeURIComponent(part)).join("/")}`;
  }
  return "";
}

function atomicMediaPreviewUrl(file) {
  const raw = atomicFirstString(file?.previewUrl, file?.url, atomicPathToPreviewUrl(file?.path));
  const version = atomicFirstString(file?.modifiedAt, file?.updatedAt, String(file?.mtimeMs || ""));
  if (!raw || !version || !/^file:/i.test(raw)) return raw;
  try {
    const url = new URL(raw);
    url.searchParams.set("v", `${version}:${Number(file?.size || 0)}`);
    return url.href;
  } catch { return raw; }
}

function atomicReferenceVideo(skill = currentAtomicSkill()) {
  if (!skill) return null;
  const references = Array.isArray(skill.referenceVideos) ? skill.referenceVideos : [];
  const first = references.find((entry) => entry?.playable !== false && (entry?.url || entry?.path)) || references[0] || null;
  if (first) {
    return {
      path: atomicFirstString(first.path, skill.referenceVideoPath),
      url: atomicFirstString(first.url, first.previewUrl, skill.referenceVideoUrl),
      size: Number(first.size || skill.referenceVideoSize || 0),
      source: atomicFirstString(first.source, first.approval),
      approval: atomicFirstString(first.approval, first.source),
      approvalLabel: atomicFirstString(first.approvalLabel),
      muted: first.muted !== false,
    };
  }
  if (!skill.referenceVideoPath && !skill.referenceVideoUrl) return null;
  return { path: skill.referenceVideoPath, url: skill.referenceVideoUrl, size: Number(skill.referenceVideoSize || 0), source: "", approval: "", approvalLabel: "", muted: true };
}

function atomicReferenceStateLabel(reference) {
  if (!reference) return "暂无视频";
  const accepted = new Set(["formal", "validated", "current_accepted", "current-accepted", "visual_and_technical_pass", "visual-and-technical-pass", "accepted", "approved"]);
  return atomicFirstString(reference.approvalLabel, accepted.has(normalizedRenderStatus(reference.approval)) ? "已验收参考" : "本地预览");
}

function renderAtomicSkillOptions() {
  const select = $("#atomicSkillSelect");
  if (!select) return;
  const previous = state.atomicSkillId;
  const grouped = new Map();
  for (const skill of state.atomicSkills) {
    if (!grouped.has(skill.category)) grouped.set(skill.category, []);
    grouped.get(skill.category).push(skill);
  }
  select.innerHTML = state.atomicSkills.length
    ? [...grouped.entries()].map(([category, skills]) => `<optgroup label="${escapeHtml(category)}">${skills.map((skill) => `<option value="${escapeHtml(skill.id)}">${escapeHtml(skill.title)}</option>`).join("")}</optgroup>`).join("")
    : '<option value="">没有发现可用原子技能</option>';
  state.atomicSkillId = state.atomicSkills.some((skill) => skill.id === previous) ? previous : state.atomicSkills[0]?.id || "";
  select.value = state.atomicSkillId;
}

function atomicFileActions(path, openLabel = "打开文件", reviewButton = "") {
  if (!path) return "";
  const filePath = escapeHtml(path);
  return `<div class="atomic-file-actions">
    ${reviewButton}
    <button type="button" data-open-atomic-path="${filePath}">${escapeHtml(openLabel)}</button>
    <button type="button" data-reveal-atomic-path="${filePath}" title="在资源管理器中选中此文件">打开所在文件夹</button>
  </div>`;
}

function bindAtomicFileActions(root) {
  for (const button of root.querySelectorAll("[data-open-atomic-path]")) {
    button.addEventListener("click", () => api.openPath(button.dataset.openAtomicPath));
  }
  for (const button of root.querySelectorAll("[data-reveal-atomic-path]")) {
    button.addEventListener("click", async () => {
      try {
        const result = await api.showItemInFolder(button.dataset.revealAtomicPath);
        if (!result?.ok) showToast(result?.error || "无法打开文件所在的文件夹");
      } catch (error) {
        showToast(error.message || "无法打开文件所在的文件夹");
      }
    });
  }
}

function renderAtomicReference() {
  const skill = currentAtomicSkill();
  const reference = atomicReferenceVideo(skill);
  const root = $("#atomicReferencePreview");
  if (!root) return;
  $("#atomicReferenceState").textContent = skill ? atomicReferenceStateLabel(reference) : "尚未选择";
  if (!skill) {
    renderStableMediaRegion(
      root,
      mediaRegionSignature("atomic-reference", ["none"]),
      '<div class="preview-empty-copy"><div class="preview-empty-icon">REF</div><strong>选择原子技能后查看效果</strong><p>这里播放技能自己的正式参考视频，不是本次任务输出。</p></div>',
    );
    return;
  }
  if (!reference) {
    renderStableMediaRegion(
      root,
      mediaRegionSignature("atomic-reference", [skill.id, "missing", skill.title]),
      `<div class="preview-empty-copy"><div class="preview-empty-icon">REF</div><strong>${escapeHtml(skill.title)}</strong><p>技能已经可选，但参考视频尚未准备完成。</p></div>`,
    );
    return;
  }
  const url = atomicFirstString(reference.url, atomicPathToPreviewUrl(reference.path));
  const markup = `${url ? `<video controls muted preload="metadata" playsinline src="${escapeHtml(url)}" aria-label="${escapeHtml(skill.title)}参考视频"></video>` : ""}
    <div class="atomic-reference-copy"><strong title="${escapeHtml(reference.path || skill.title)}">${escapeHtml(skill.title)}</strong>${atomicFileActions(reference.path, "打开参考视频")}</div>`;
  renderStableMediaRegion(
    root,
    mediaRegionSignature("atomic-reference", [skill.id, url, reference.path, reference.size, skill.title, skill.description]),
    markup,
    () => bindAtomicFileActions(root),
  );
}

function renderAtomicJobList() {
  const root = $("#atomicJobList");
  if (!root) return;
  $("#atomicJobListStatus").textContent = state.atomicLoadingJobs ? "正在刷新" : state.atomicJobsLoadError ? "读取失败 · 自动重试" : "本地实时读取";
  $("#atomicJobListStatus").title = state.atomicJobsLoadError;
  if (!state.atomicJobs.length) {
    root.innerHTML = '<div class="no-projects">还没有独立制作任务<br><small>在中间粘贴文字并选择技能开始</small></div>';
    return;
  }
  root.innerHTML = state.atomicJobs.map((job) => {
    const id = atomicJobIdentifier(job);
    const view = atomicStatusView(job);
    const signal = atomicFirstString(job.lastSignalAt, job.worker?.heartbeatAt, job.updatedAt);
    const deleting = state.atomicDeletingJobs.has(id);
    const queued = atomicJobStatus(job) === "queued";
    const deleteDisabled = (view.active && !queued) || deleting;
    const deleteTitle = view.active && !queued ? "制作运行期间不能删除" : deleting ? "正在移到回收站" : `删除“${atomicJobTitle(job)}”`;
    return `<article class="atomic-job-card ${id === state.atomicJobId ? "active" : ""}">
      <button class="atomic-job-select" type="button" data-atomic-job-id="${escapeHtml(id)}">
        <div class="atomic-job-card-top"><strong>${escapeHtml(atomicJobTitle(job))}</strong><span class="atomic-job-state state-${view.key}">${view.label}</span></div>
        <div class="atomic-job-card-time">${escapeHtml(signal ? relativeSignalTime(signal) : "尚无信号")}</div>
      </button>
      <button class="atomic-job-delete" type="button" data-delete-atomic-job-id="${escapeHtml(id)}" title="${escapeHtml(deleteTitle)}" aria-label="${escapeHtml(deleteTitle)}" ${deleteDisabled ? "disabled" : ""}>${deleting ? "…" : "删除"}</button>
    </article>`;
  }).join("");
  [...root.querySelectorAll('[data-atomic-job-id]')].forEach((button) => button.addEventListener("click", () => {
    state.atomicJobId = button.dataset.atomicJobId;
    state.atomicArtifactMode = atomicArtifactFiles(currentAtomicJob(), "outputs").length ? "outputs" : "assets";
    renderAtomicWorkspace();
    revealAtomicResult();
    refreshAtomicChatAccess(currentAtomicJob()).catch(() => {});
  }));
  [...root.querySelectorAll('[data-delete-atomic-job-id]')].forEach((button) => button.addEventListener("click", () => {
    trashAtomicJob(button.dataset.deleteAtomicJobId);
  }));
}

function atomicElapsed(job = {}) {
  const startedAt = atomicFirstString(job.startedAt, job.runStartedAt, job.createdAt);
  if (!startedAt) return "—";
  const view = atomicStatusView(job);
  return formatElapsed(startedAt, view.active ? "" : atomicFirstString(job.completedAt, job.finishedAt, job.updatedAt));
}

function atomicProgress(job = {}) {
  const raw = job.progress ?? job.state?.progress ?? 0;
  return renderProgressValue(raw && typeof raw === "object" && "progress" in raw ? raw : { progress: raw });
}

function renderAtomicCurrentJob() {
  const job = currentAtomicJob();
  const card = $("#atomicCurrentJobCard");
  if (!card) return;
  const openButton = $("#openAtomicJobFolderBtn");
  const stopButton = $("#stopAtomicJobBtn");
  const resumeButton = $("#resumeAtomicJobBtn");
  const acceptButton = $("#acceptAtomicJobBtn");
  const supplementButton = $("#supplementAtomicMaterialsBtn");
  const supplement = state.atomicSupplementDrafts.get(atomicJobIdentifier(job || {})) || null;
  if (state.atomicSupplement !== supplement) {
    state.atomicSupplement = supplement;
    renderAtomicSupplement();
  }
  $("#atomicMaterialSupplement").hidden = !supplement || supplement.jobId !== atomicJobIdentifier(job || {});
  const jobStatus = atomicJobStatus(job || {});
  const waitingForMaterials = jobStatus === "waiting_materials";
  supplementButton.hidden = !job || !["waiting_materials", "needs_review", "stopped"].includes(jobStatus)
    || (!waitingForMaterials && Boolean(job.reviewGate?.candidateVideoPath || job.state?.reviewGate?.candidateVideoPath || job.completion?.acceptedVideo?.path));
  supplementButton.disabled = Boolean(supplement?.busy || job?.worker?.alive);
  if (!job) {
    card.className = "atomic-current-job-card state-idle";
    $("#atomicCurrentJobBadge").className = "atomic-job-state state-idle";
    $("#atomicCurrentJobBadge").textContent = "未选择";
    $("#atomicCurrentJobTitle").textContent = "选择左侧任务查看真实制作状态";
    ["#atomicCurrentPhase", "#atomicCurrentElapsed", "#atomicCurrentSignal", "#atomicCurrentThread"].forEach((selector) => { $(selector).textContent = "—"; });
    openButton.hidden = true;
    stopButton.hidden = true;
    resumeButton.hidden = true;
    acceptButton.hidden = true;
    $("#atomicCurrentProgress").hidden = true;
    return;
  }
  const view = atomicStatusView(job);
  const threadId = atomicJobThread(job);
  const signal = atomicFirstString(job.lastSignalAt, job.worker?.heartbeatAt, job.updatedAt);
  const progressValue = atomicProgress(job);
  card.className = `atomic-current-job-card state-${view.key}`;
  $("#atomicCurrentJobBadge").className = `atomic-job-state state-${view.key}`;
  $("#atomicCurrentJobBadge").textContent = view.label;
  $("#atomicCurrentJobTitle").textContent = atomicJobTitle(job);
  $("#atomicCurrentPhase").textContent = atomicPhaseLabel(atomicFirstString(job.phase, job.stage, job.status, "—"));
  $("#atomicCurrentElapsed").textContent = atomicElapsed(job);
  $("#atomicCurrentSignal").textContent = signal ? relativeSignalTime(signal) : "尚无信号";
  $("#atomicCurrentThread").textContent = threadId ? "可以继续对话" : "尚未开始制作";
  $("#atomicCurrentThread").title = "";
  openButton.hidden = !atomicFirstString(job.jobRoot, job.projectRoot, job.root);
  const jobId = atomicJobIdentifier(job);
  const stopping = state.atomicStoppingJobs.has(jobId) || atomicJobStatus(job) === "stopping";
  stopButton.hidden = !(view.active || job.worker?.alive === true);
  stopButton.disabled = stopping;
  stopButton.textContent = stopping ? "正在停止…" : "停止制作";
  const accepting = state.atomicAcceptingJobs.has(jobId);
  const reviewGate = job.reviewGate || job.state?.reviewGate || {};
  const candidates = atomicArtifactFiles(job, "outputs");
  const reviewMode = view.key === "review";
  const reviewCandidateMissing = reviewMode && candidates.length === 0;
  resumeButton.hidden = (!view.resumable && !reviewCandidateMissing) || waitingForMaterials;
  resumeButton.disabled = state.atomicResuming || state.atomicCreating || view.active || Boolean(supplement?.busy);
  resumeButton.textContent = state.atomicResuming
    ? "正在恢复…"
    : reviewCandidateMissing
      ? "恢复当前版本"
      : view.key === "failed" ? "继续修复并完成" : "继续完成";
  const hasQueuedRevisions = Boolean(Array.isArray(job.revisionQueue) && job.revisionQueue.length);
  const canAccept = reviewMode
    && reviewGate.contractViolation !== true
    && candidates.length === 1
    && !job.worker?.alive
    && !hasQueuedRevisions;
  acceptButton.hidden = !reviewMode;
  acceptButton.disabled = !canAccept || accepting || state.atomicChatBusy || state.atomicStoppingJobs.has(jobId);
  acceptButton.textContent = accepting ? "正在确认…" : "确认验收完成";
  acceptButton.title = accepting
    ? "正在把当前候选视频正式标记为已完成"
    : reviewGate.contractViolation === true
      ? "当前候选输出数量异常，不能确认验收"
      : candidates.length !== 1
        ? "需要唯一、可播放的当前候选视频才能确认验收"
        : job.worker?.alive
          ? "制作仍在运行，请等待本轮结束"
          : hasQueuedRevisions
            ? "还有待处理修改，请完成新版后再验收"
            : `确认“${atomicJobTitle(job)}”当前候选视频验收完成`;
  const progress = $("#atomicCurrentProgress");
  progress.hidden = !view.active || progressValue <= 0;
  progress.setAttribute("aria-valuenow", String(progressValue));
  $("#atomicCurrentProgressBar").style.width = `${progressValue}%`;
}

function atomicFileRecord(value) {
  if (typeof value === "string") return atomicFileRecord({ path: value });
  if (!value || typeof value !== "object") return null;
  const filePath = atomicFirstString(value.path, value.fullPath, value.outputPath, value.videoPath, value.imagePath, value.assetPath, value.file);
  const url = atomicFirstString(value.previewUrl, value.url, atomicPathToPreviewUrl(filePath));
  const name = atomicFirstString(value.name, value.filename, value.relativePath, filePath.split(/[\\/]/).pop());
  if (!filePath && !url) return null;
  return { ...value, path: filePath, previewUrl: url, name, relativePath: atomicFirstString(value.relativePath, name), size: Number(value.size || 0) };
}

function collectAtomicFileRecords(values) {
  const result = [];
  const seen = new Set();
  const visit = (value, depth = 0) => {
    if (depth > 5 || value === null || value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((entry) => visit(entry, depth + 1));
      return;
    }
    const record = atomicFileRecord(value);
    if (record) {
      const key = atomicFirstString(record.path, record.previewUrl).toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        result.push(record);
      }
      return;
    }
    if (typeof value === "object") Object.values(value).forEach((entry) => visit(entry, depth + 1));
  };
  visit(values);
  return result;
}

function atomicFilePathKey(value) {
  return atomicFirstString(value?.path, value?.fullPath, value?.previewUrl, value)
    .replaceAll("/", "\\")
    .toLowerCase();
}

function atomicFileIsHistorical(file) {
  return /(?:^|[\\/])历史版本(?:[\\/]|$)/.test(atomicFirstString(file?.relativePath, file?.path, file?.name));
}

function atomicArtifactFiles(job, mode) {
  if (!job) return [];
  if (mode === "outputs") {
    const records = collectAtomicFileRecords([
      job.outputs,
      job.outputPaths,
      job.finalVideoPath,
      job.outputVideoPath,
      job.output?.videos,
      job.output?.video,
      job.output?.videoPath,
      job.output?.finalVideo,
      job.output?.finalVideoPath,
      job.output?.files,
      job.result?.outputs,
      job.result?.video,
      job.result?.videoPath,
      job.verification?.videos,
      job.completion?.acceptedVideo,
    ]).filter((file) => /\.(?:mp4|webm|mov|m4v)$/i.test(atomicFirstString(file.name, file.path)) && !atomicFileIsHistorical(file));
    const reviewGate = job.reviewGate || job.state?.reviewGate || {};
    if (reviewGate.contractViolation) {
      const violationKeys = new Set((Array.isArray(reviewGate.candidateVideoPaths) ? reviewGate.candidateVideoPaths : [])
        .map((filePath) => atomicFilePathKey(filePath))
        .filter(Boolean));
      return records.filter((file) => violationKeys.has(atomicFilePathKey(file)));
    }
    const candidatePath = atomicFirstString(reviewGate.candidateVideoPath, job.completion?.acceptedVideo?.path);
    if (candidatePath) {
      const candidateKey = atomicFilePathKey(candidatePath);
      const candidate = records.find((file) => atomicFilePathKey(file) === candidateKey);
      return candidate ? [candidate] : [];
    }
    return [...records]
      .sort((left, right) => atomicFirstString(right.modifiedAt).localeCompare(atomicFirstString(left.modifiedAt)) || Number(right.size || 0) - Number(left.size || 0))
      .slice(0, 1);
  }
  return collectAtomicFileRecords([
    job.assets,
    job.materials,
    job.generatedAssets,
    job.output?.assets,
    job.output?.materials,
    job.output?.images,
    job.output?.frames,
    job.output?.representativeFrames,
    job.verification?.frames,
  ]);
}

function revealAtomicResult() {
  if (state.workspaceMode !== "atomic" || currentFullscreenElement()) return;
  requestAnimationFrame(() => $(".atomic-artifacts-card")?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
}

function presentAtomicResult(job = currentAtomicJob()) {
  if (!job || job.jobId !== state.atomicJobId || state.workspaceMode !== "atomic") return;
  const view = atomicStatusView(job);
  if (!["completed", "review"].includes(view.key)) return;
  const files = atomicArtifactFiles(job, "outputs");
  if (!files.length) return;
  const noticeKey = JSON.stringify([view.key, job.revision, files.map((file) => [file.path, file.modifiedAt, file.size])]);
  if (state.atomicTerminalNoticeByJob.get(job.jobId) === noticeKey) return;
  state.atomicTerminalNoticeByJob.set(job.jobId, noticeKey);
  state.atomicArtifactMode = "outputs";
  renderAtomicArtifacts();
  // A finishing background task must not move the editor while the user writes a new draft.
  if (!$(".atomic-compose-card")?.contains(document.activeElement)) revealAtomicResult();
  const reviewGate = job.reviewGate || job.state?.reviewGate || {};
  showToast(view.key === "completed" ? "独立任务已完成，最终视频已显示"
    : reviewGate.contractViolation ? "检测到多个候选视频，请查看结果和检查说明"
      : "视频已生成并显示；查看后可确认验收，或在右侧提出修改");
}

function atomicUserMaterialNote(job, file) {
  const fileKey = atomicFilePathKey(file);
  const entry = (Array.isArray(job?.userMaterials) ? job.userMaterials : []).find((item) => {
    if (atomicFilePathKey(item) === fileKey) return true;
    return atomicFirstString(item.storedName).toLowerCase() === atomicFirstString(file?.name).toLowerCase();
  });
  return atomicFirstString(entry?.note);
}

function atomicCurrentPlayableVideos(job) {
  return atomicArtifactFiles(job, "outputs").filter((file) => {
    const label = atomicFirstString(file.relativePath, file.path, file.name);
    return Number(file.size || 0) > 0 && !/(?:^|[\\/])历史版本(?:[\\/]|$)/.test(label);
  });
}

function atomicChatAccessFingerprint(job) {
  if (!job) return "";
  const videos = atomicCurrentPlayableVideos(job)
    .map((file) => `${atomicFirstString(file.path, file.name)}:${Number(file.size || 0)}:${atomicFirstString(file.modifiedAt)}`)
    .sort()
    .join("|");
  return [
    atomicJobIdentifier(job),
    atomicJobThread(job),
    atomicJobStatus(job),
    job.worker?.alive === false ? "worker-stopped" : job.worker?.alive === true ? "worker-active" : "worker-unknown",
    Number(job.worker?.pid || 0),
    videos,
  ].join("\u001f");
}

function atomicChatLocalCandidate(job) {
  return Boolean(
    job
      && atomicJobThread(job)
      && (atomicCurrentPlayableVideos(job).length || atomicJobStatus(job) === 'waiting_user_input')
      && !state.atomicCreating
      && !state.atomicResuming,
  );
}

function atomicChatCanQueue(access) {
  return Boolean(access && ["worker_active", "worker_starting", "turn_active"].includes(access.code));
}

function currentAtomicChatAccess(job) {
  if (!job) return null;
  const access = state.atomicChatAccessByJob.get(atomicJobIdentifier(job));
  return access?.fingerprint === atomicChatAccessFingerprint(job) ? access : null;
}

async function refreshAtomicChatAccess(job = currentAtomicJob(), { force = false } = {}) {
  if (!job || !atomicChatLocalCandidate(job) || !state.codexStatus.canRun) return null;
  const jobId = atomicJobIdentifier(job);
  const fingerprint = atomicChatAccessFingerprint(job);
  const existing = currentAtomicChatAccess(job);
  if (!force && existing) return existing;
  if (state.atomicChatAccessLoading.has(jobId)) return existing;
  state.atomicChatAccessLoading.add(jobId);
  renderAtomicChat();
  try {
    const result = await api.inspectAtomicJobChatAccess({ jobId, threadId: atomicJobThread(job) });
    const latest = state.atomicJobs.find((entry) => atomicJobIdentifier(entry) === jobId);
    if (latest && atomicChatAccessFingerprint(latest) === fingerprint) {
      state.atomicChatAccessByJob.set(jobId, {
        ...(result || {}),
        allowed: result?.ok !== false && result?.allowed === true,
        fingerprint,
        checkedAtMs: Date.now(),
      });
    }
    return state.atomicChatAccessByJob.get(jobId) || null;
  } catch (error) {
    const latest = state.atomicJobs.find((entry) => atomicJobIdentifier(entry) === jobId);
    if (latest && atomicChatAccessFingerprint(latest) === fingerprint) {
      state.atomicChatAccessByJob.set(jobId, {
        allowed: false,
        code: "access_check_failed",
        message: error.message || "暂时无法确认原制作对话是否空闲。",
        fingerprint,
        checkedAtMs: Date.now(),
      });
    }
    return state.atomicChatAccessByJob.get(jobId) || null;
  } finally {
    state.atomicChatAccessLoading.delete(jobId);
    renderAtomicChat();
  }
}

function renderAtomicArtifacts() {
  const job = currentAtomicJob();
  const assetsMode = state.atomicArtifactMode === "assets";
  $("#atomicAssetsTab").classList.toggle("active", assetsMode);
  $("#atomicOutputsTab").classList.toggle("active", !assetsMode);
  $("#atomicAssetsTab").textContent = `制作素材 ${atomicArtifactFiles(job, "assets").length}`;
  $("#atomicOutputsTab").textContent = `输出视频 ${atomicArtifactFiles(job, "outputs").length}`;
  const root = $("#atomicArtifactPreview");
  if (!root) return;
  const deletingJobId = job ? atomicJobIdentifier(job) : "";
  if (deletingJobId && state.atomicDeletingJobs.has(deletingJobId)) {
    renderStableMediaRegion(
      root,
      mediaRegionSignature("atomic-artifacts", [deletingJobId, "moving-to-recycle-bin"]),
      '<div class="preview-empty-copy"><div class="preview-empty-icon">DEL</div><strong>正在移到 Windows 回收站</strong><p>已暂停并释放当前任务的视频预览，请稍候。</p></div>',
    );
    return;
  }
  const files = atomicArtifactFiles(job, state.atomicArtifactMode);
  if (!job) {
    renderStableMediaRegion(
      root,
      mediaRegionSignature("atomic-artifacts", [state.atomicArtifactMode, "none"]),
      '<div class="preview-empty-copy"><div class="preview-empty-icon">OUT</div><strong>尚未选择制作任务</strong><p>真实生成的素材、代表帧和最终视频会从任务文件夹读取并显示。</p></div>',
    );
    return;
  }
  if (!files.length) {
    const message = atomicFirstString(job.message, "智能助手继续制作时，这里会从项目文件夹自动刷新。");
    renderStableMediaRegion(
      root,
      mediaRegionSignature("atomic-artifacts", [state.atomicArtifactMode, atomicJobIdentifier(job), "empty", message]),
      `<div class="preview-empty-copy"><div class="preview-empty-icon">${assetsMode ? "材" : "出"}</div><strong>${assetsMode ? "当前任务还没有可显示的素材" : "最终视频尚未通过验收"}</strong><p>${escapeHtml(message)}</p></div>`,
    );
    return;
  }
  const markup = `<div class="preview-file-list">${files.map((file) => {
    const kind = previewKind(file);
    const url = atomicMediaPreviewUrl(file);
    const label = atomicFirstString(file.relativePath, file.name, file.path, "未命名文件");
    const userNote = assetsMode ? atomicUserMaterialNote(job, file) : "";
    const noteMarkup = userNote ? `<p class="preview-media-note"><b>用户备注</b>${escapeHtml(userNote)}</p>` : "";
    const fileLabel = escapeHtml(label);
    const isVideo = kind === "video" && url;
    const reviewButton = isVideo && !assetsMode && file.path
      ? `<button type="button" data-review-video="${escapeHtml(file.path)}" data-review-url="${escapeHtml(url)}" data-review-name="${fileLabel}" data-review-size="${Number(file.size || 0)}" data-review-modified="${escapeHtml(file.modifiedAt || "")}">打开并批注</button>`
      : "";
    const media = isVideo
      ? `<video controls preload="metadata" playsinline data-media-key="${escapeHtml(atomicFirstString(file.path, file.previewUrl))}" src="${escapeHtml(url)}" aria-label="视频预览：${fileLabel}"></video>`
      : kind === "image" && url ? `<img loading="lazy" src="${escapeHtml(url)}" alt="图片预览：${fileLabel}" />` : "";
    const mediaClass = isVideo ? " preview-media-video" : media ? " preview-media-image" : "";
    return `<article class="preview-media${mediaClass}">${media}
      <div class="atomic-file-info"><strong title="${fileLabel}">${fileLabel}</strong>${noteMarkup}${atomicFileActions(file.path, "打开文件", reviewButton)}</div>
    </article>`;
  }).join("")}</div>`;
  const fileKeys = files.map((file) => {
    const kind = previewKind(file);
    return [
      kind,
      atomicFirstString(file.previewUrl, atomicPathToPreviewUrl(file.path)),
      file.path,
      atomicFirstString(file.relativePath, file.name),
      Number(file.size || 0),
      assetsMode ? atomicUserMaterialNote(job, file) : "",
      atomicFirstString(file.modifiedAt, file.updatedAt, String(file.mtimeMs || "")),
    ];
  });
  renderStableMediaRegion(
    root,
    mediaRegionSignature("atomic-artifacts", [state.atomicArtifactMode, atomicJobIdentifier(job), fileKeys]),
    markup,
    () => bindAtomicFileActions(root),
  );
}

function renderAtomicRuntime() {
  const job = currentAtomicJob();
  const root = $("#atomicRuntimeDetails");
  if (!root) return;
  if (!job) {
    $("#atomicRuntimeSummary").textContent = "选择任务后显示真实运行信息";
    root.innerHTML = '<div><span>任务</span><strong>—</strong><small>尚未选择</small></div><div><span>智能助手</span><strong>—</strong><small>制作对话尚未建立</small></div><div><span>后台制作器</span><strong>—</strong><small>等待启动</small></div><div><span>本地验收</span><strong>—</strong><small>等待最终视频</small></div>';
    return;
  }
  const view = atomicStatusView(job);
  const workerAlive = job.worker?.alive === true;
  const threadId = atomicJobThread(job);
  const turnId = atomicFirstString(job.currentTurnId, job.turnId, job.lastTurnId);
  const outputFiles = atomicArtifactFiles(job, "outputs");
  const queuedRevisions = Array.isArray(job.revisionQueue) ? job.revisionQueue.length : 0;
  $("#atomicRuntimeSummary").textContent = `${view.label} · ${atomicElapsed(job)} · ${atomicPhaseLabel(atomicFirstString(job.phase, job.stage, job.status))}`;
  root.innerHTML = `
    <div><span>任务</span><strong>${escapeHtml(view.label)}</strong><small>${escapeHtml(queuedRevisions ? `${queuedRevisions} 条修改已保存在历史队列` : atomicJobTitle(job))}</small></div>
    <div><span>智能助手</span><strong>${threadId ? "制作对话已建立" : "尚未建立"}</strong><small>${turnId ? "正在记录处理轮次" : "等待开始处理"}</small></div>
    <div><span>后台制作器</span><strong>${workerAlive ? "在线" : view.active ? "等待心跳" : "未运行"}</strong><small>${escapeHtml(job.worker?.pid ? `进程号 ${job.worker.pid} · ${relativeSignalTime(job.worker.heartbeatAt)}` : "没有活动的后台制作器")}</small></div>
    <div><span>本地验收</span><strong>${view.key === "completed" ? "通过" : view.key === "review" ? "待你决定" : view.key === "failed" ? "未通过" : "等待"}</strong><small>${escapeHtml(outputFiles.length ? (view.key === "review" ? "候选视频已暂停，等待你查看" : `${outputFiles.length} 个可播放视频`) : atomicFirstString(job.verification?.errors?.[0], job.message, "等待最终视频"))}</small></div>`;
}

function renderAtomicChat() {
  chatMedia.render('atomicChatInput');
  const root = $("#atomicChatMessages");
  if (!root) return;
  const job = currentAtomicJob();
  const threadId = job ? atomicJobThread(job) : "";
  const view = atomicStatusView(job || {});
  const connected = Boolean(state.codexStatus.canRun);
  const jobId = job ? atomicJobIdentifier(job) : "";
  const localCandidate = atomicChatLocalCandidate(job);
  const access = currentAtomicChatAccess(job);
  const checkingAccess = Boolean(localCandidate && (!access || state.atomicChatAccessLoading.has(jobId)));
  const accepting = state.atomicAcceptingJobs.has(jobId);
  const editable = Boolean(connected && localCandidate && access?.allowed && !state.atomicChatBusy && !accepting);
  const queueable = Boolean(connected && localCandidate && atomicChatCanQueue(access) && !state.atomicChatBusy && !accepting);
  const canSubmit = editable || queueable;
  const workerActive = job?.worker?.alive === true;
  if (connected && localCandidate && !access && !state.atomicChatAccessLoading.has(jobId)) {
    queueMicrotask(() => refreshAtomicChatAccess(job).catch(() => {}));
  }
  const conversation = atomicConversation(job ? atomicJobIdentifier(job) : "__none__");
  const badge = $("#atomicChatConnectionBadge");
  badge.textContent = state.atomicChatBusy
    ? "发送中"
    : accepting
      ? "确认验收"
    : !connected
      ? codexPhaseTitle(state.codexStatus)
      : checkingAccess
        ? "确认制作对话"
        : canSubmit
          ? queueable ? "可排队" : "可修改"
          : "已连接";
  badge.className = `chat-connection-badge ${state.atomicChatBusy ? "busy" : connected ? "ready" : "error"}`;
  $("#atomicChatJobName").textContent = job ? atomicJobTitle(job) : "尚未选择任务";
  $("#atomicChatThreadInfo").textContent = threadId ? "制作对话已建立" : "尚未开始制作";
  $("#atomicChatThreadInfo").title = "";
  $("#atomicChatContextMode").textContent = workerActive
    ? "智能助手正在自主制作；现在提交的新要求会先保存到同一任务历史，当前轮结束后自动继续。"
    : accepting
      ? "正在把当前候选视频正式标记为验收完成。"
    : checkingAccess
      ? "成片已存在，正在确认原制作对话没有仍在运行的处理轮次。"
    : editable
      ? "自由对话模式：你的原话会直接进入制作视频时的同一个上下文，不使用关键词脚本判断。"
      : access?.message || "任务建立制作对话并产生可播放成片后，这里会自动切换为同任务修改模式。";
  root.innerHTML = conversation.messages.length ? conversation.messages.map((item) => `<article class="chat-message ${item.role}"><div class="chat-message-meta"><strong>${item.role === "user" ? "你" : item.role === "error" ? "任务错误" : item.role === "config" ? "任务状态" : "智能助手"}</strong><span>${escapeHtml(item.time || "")}${item.turnId ? " · 已记录处理轮次" : ""}</span></div><div class="chat-bubble">${chatText(item.content, item.role)}${chatMedia.markup(item.attachments)}</div></article>`).join("") : `<div class="chat-empty"><span>智</span><strong>${workerActive ? "智能助手正在制作当前视频。" : checkingAccess ? "正在确认原制作上下文。" : editable ? "可以继续修改这个视频。" : "先选择并启动一个独立任务。"}</strong><p>${workerActive ? "新修改会先进入同一任务历史队列，当前轮结束后自动接续。" : access?.message || "这里不会建立新的陌生上下文，修改始终回到当前任务的制作对话。"}</p></div>`;
  if (state.atomicChatBusy) root.insertAdjacentHTML("beforeend", '<article class="chat-message assistant thinking"><div class="chat-message-meta"><strong>智能助手</strong><span>正在处理同一任务</span></div><div class="chat-bubble"><i></i><i></i><i></i></div></article>');
  $("#atomicChatInput").disabled = !connected || !canSubmit || state.atomicChatBusy;
  $("#atomicChatSendBtn").disabled = !connected || !canSubmit || state.atomicChatBusy;
  $("#atomicChatSendBtn").textContent = state.atomicChatBusy ? "正在提交…" : queueable ? "保存到同任务队列" : "发送并生成下一版";
  $("#atomicChatHint").textContent = !connected
    ? "请先完成智能助手连接"
    : workerActive
      ? "现在提交会保存到历史队列，不会打断当前制作轮"
      : checkingAccess
        ? "正在确认原制作对话是否空闲"
        : editable
          ? "回车发送并生成下一版 · 换行请按上档键和回车键"
          : access?.message || (view.active ? "当前视频仍在自主制作" : "等待可播放成片与原制作对话");
  requestAnimationFrame(() => { root.scrollTop = root.scrollHeight; });
}

function renderAtomicHeader() {
  const running = state.atomicJobs.filter((job) => atomicStatusView(job).active).length;
  $("#atomicSkillCount").textContent = state.atomicSkills.length || "0";
  $("#atomicJobCount").textContent = state.atomicJobs.length || "0";
  $("#atomicRunningCount").textContent = running;
}

function renderAtomicWorkspace() {
  if (state.workspaceMode !== "atomic") return;
  if (deferWindowPaint('atomic', renderAtomicWorkspace)) return;
  renderAtomicHeader();
  renderAtomicUserMaterials();
  renderAtomicJobList();
  renderAtomicReference();
  renderAtomicCurrentJob();
  renderAtomicArtifacts();
  renderAtomicRuntime();
  renderAtomicChat();
  const draftLocked = state.atomicCreating || state.atomicSourceLoading;
  ["#atomicJobTitleInput", "#atomicSkillSelect", "#atomicSourceText", "#chooseAtomicSourceBtn", "#clearAtomicDraftBtn"].forEach((selector) => { $(selector).disabled = draftLocked; });
  $("#createAtomicJobBtn").disabled = draftLocked || state.atomicResuming || !state.codexStatus.canRun || !state.atomicSkills.length;
  $("#createAtomicJobBtn").textContent = state.atomicCreating ? "正在建立自主任务…" : "交给智能助手自主制作";
}

let projectsReady = false;
let studioNeedsRender = false;
function setWorkspaceMode(mode) {
  const previous = state.workspaceMode;
  if (previous === mode && (mode === "atomic" || (mode === "studio" && window.Studio?.S.active))) return;
  if (previous !== mode && ["studio", "atomic"].includes(previous)) {
    const leaving = previous === "atomic" ? "#atomicWorkspaceContent" : "#studioWorkspace";
    for (const media of document.querySelectorAll(leaving + " :is(video,audio)")) {
      if (!media.paused) media.pause();
    }
  }
  state.workspaceMode = ["atomic", "writer", "cover", "read", "studio", "creation"].includes(mode) ? mode : "studio";
  const atomic = state.workspaceMode === "atomic";
  const writer = state.workspaceMode === "writer";
  if (writer) window.Studio?.app?.followWriter?.();
  const cover = state.workspaceMode === "cover";
  const read = state.workspaceMode === "read";
  const studio = state.workspaceMode === "studio";
  if (!studio && previous === "studio") window.editStudio?.setActive(false);
  $("#studioWorkspace").hidden = !studio;
  const creating = state.workspaceMode === "creation";
  $("#creationWorkspace").hidden = !creating;
  $("#creationWorkspaceBtn").classList.toggle("active", creating);
  if (creating || previous === "creation") window.creationWorkspace?.activate(creating);
  ["#projectWorkspaceHeader", "#projectWorkspaceContent", "#projectWorkspaceTimeline"].forEach((selector) => { $(selector).hidden = atomic || writer || cover || read || studio || creating; });
  ["#atomicWorkspaceHeader", "#atomicWorkspaceContent", "#atomicWorkspaceTimeline"].forEach((selector) => { $(selector).hidden = !atomic; });
  $("#studioWorkspaceBtn").classList.toggle("active", studio);
  $("#atomicWorkspaceBtn").classList.toggle("active", atomic);
  $("#writerWorkspaceBtn").classList.toggle("active", writer);
  $("#coverWorkspaceBtn").classList.toggle("active", cover);
  $("#readWorkspaceBtn").classList.toggle("active", read);
  $("#addNarrationBtn").hidden = atomic || writer || cover || read || studio || creating;
  $("#settingsBtn").hidden = writer || cover || read || studio;
  const title = creating ? "创 · 吸收原子技能" : studio ? "剪辑工作台" : read ? "提示词念稿器" : cover ? "封面创作" : writer ? "文档写作助手" : atomic ? "单篇原子技能复刻" : "口播时间线工作台";
  document.title = title;
  $("#titlebar").classList.toggle("cover-mode", cover);
  $("#titlebar").classList.toggle("studio-mode", studio || creating);
  $("#titlebarName").lastChild.textContent = ` ${title}`;
  if (writer || previous === "writer") api.setWriterWorkspaceVisible(writer).catch((error) => showToast(`写作工作区切换失败：${error.message}`));
  if (cover || previous === "cover") api.setCoverWorkspaceVisible(cover).catch((error) => showToast(`封面工作区切换失败：${error.message}`));
  if (read || previous === "read") api.setSelfMediaWorkspaceMode(read ? "read" : "").catch((error) => showToast(`口播工作区切换失败：${error.message}`));
  if ((cover || read) && !state.activeDocument) {
    selectSharedDocumentForProject().catch((error) => showToast(`同步当前文稿失败：${error.message}`));
  }
  const preparing = $("#embeddedPreparing");
  preparing.hidden = !writer && !cover && !read;
  if (!preparing.hidden) {
    preparing.textContent = "正在打开" + title + "…";
    return;
  }
  if (creating) return;
  if (atomic) {
    renderAtomicWorkspace();
    presentAtomicResult();
    Promise.all([state.atomicSkills.length ? null : loadAtomicSkills(), loadAtomicJobs()]).catch((error) => showToast(`独立工作区读取失败：${error.message}`));
  } else {
    if (!projectsReady) return;
    if (studioNeedsRender) renderAll();
    if (studio) window.editStudio?.setActive(true);
    if (externalProjectRefreshPending) scheduleExternalProjectRefresh(0);
  }
}

let atomicSkillsRead;
async function loadAtomicSkills(refresh = false) {
  // A publication can finish while the startup catalog is still being read.
  if (refresh && atomicSkillsRead) await atomicSkillsRead.catch(() => {});
  if (!atomicSkillsRead) {
    atomicSkillsRead = readAtomicSkills(refresh).finally(() => { atomicSkillsRead = null; });
  }
  return atomicSkillsRead;
}

async function readAtomicSkills(refresh) {
  state.atomicLoadingSkills = true;
  renderAtomicHeader();
  try {
    const result = await api.listAtomicSkills({ refresh, ensureReferenceVideos: true });
    if (result?.ok === false) throw new Error(result.error || "无法读取原子技能");
    const rows = Array.isArray(result) ? result : Array.isArray(result?.skills) ? result.skills : Array.isArray(result?.catalog?.skills) ? result.catalog.skills : [];
    state.atomicSkills = rows.map(normalizeAtomicSkill).sort((a, b) => `${a.category}/${a.title}`.localeCompare(`${b.category}/${b.title}`, "zh-CN"));
    renderAtomicSkillOptions();
    renderAtomicWorkspace();
    renderUnitProduction();
    window.unitSkillPicker?.sync();
    return state.atomicSkills;
  } finally {
    state.atomicLoadingSkills = false;
    renderAtomicWorkspace();
    if (currentProject()?.loadingDetails || (refresh && currentProject())) {
      await refreshProjectsPreservingSelection();
      pollUnitProduction().catch(() => {});
    }
  }
}

let atomicJobsLoadPromise = null;
let atomicJobsReloadRequested = false;

function loadAtomicJobs(refresh = false, requestJobs = (request) => api.listAtomicJobs(request)) {
  if (atomicJobsLoadPromise) {
    if (refresh) atomicJobsReloadRequested = true;
    return atomicJobsLoadPromise;
  }
  state.atomicLoadingJobs = true;
  renderAtomicJobList();
  atomicJobsLoadPromise = (async () => {
    // Coalesce overlapping reads, including one forced follow-up for changes arriving during a read.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      atomicJobsReloadRequested = false;
      const before = new Map(state.atomicJobs.map((job) => [job.jobId, job]));
      const result = await requestJobs({ refresh: refresh || attempt > 0 });
      if (result?.ok === false) throw new Error(result.error || "无法读取独立任务");
      const rows = Array.isArray(result) ? result : Array.isArray(result?.jobs) ? result.jobs : null;
      if (!rows) throw new Error("任务列表响应不完整，正在保留上次结果并重试");
      const latest = new Map(state.atomicJobs.map((job) => [job.jobId, job]));
      const merged = new Map();
      for (const raw of rows) {
        const incoming = normalizeAtomicJob(raw);
        if (!incoming.jobId) continue;
        const current = latest.get(incoming.jobId);
        if (!current && before.has(incoming.jobId)) continue;
        const changedDuringRead = current && current !== before.get(incoming.jobId);
        const newer = current && Date.parse(current.updatedAt || "") > Date.parse(incoming.updatedAt || "");
        merged.set(incoming.jobId, changedDuringRead || newer ? current : incoming);
      }
      for (const [id, current] of latest) {
        if (current !== before.get(id) && !merged.has(id)) merged.set(id, current);
      }
      state.atomicJobs = [...merged.values()];
      state.atomicJobsLoadError = "";
      state.atomicJobs.forEach(hydrateAtomicConversation);
      state.atomicJobs.sort((a, b) => atomicFirstString(b.updatedAt, b.createdAt).localeCompare(atomicFirstString(a.updatedAt, a.createdAt)));
      if (!state.atomicJobs.some((job) => job.jobId === state.atomicJobId)) state.atomicJobId = state.atomicJobs[0]?.jobId || "";
      renderAtomicWorkspace();
      presentAtomicResult();
      if (!atomicJobsReloadRequested) break;
    }
    return state.atomicJobs;
  })().catch((error) => {
    state.atomicJobsLoadError = error.message || "读取任务失败";
    throw error;
  }).finally(() => {
    atomicJobsLoadPromise = null;
    state.atomicLoadingJobs = false;
    renderAtomicJobList();
  });
  return atomicJobsLoadPromise;
}

async function acceptAtomicSourceFile(file) {
  if (!file) return;
  if (state.atomicCreating || state.atomicSourceLoading) throw new Error("正在读取文稿或提交任务，请稍候。");
  if (!/\.(?:md|txt)$/i.test(file.name || "")) throw new Error("只支持常用文稿或纯文本文件。");
  if (Number(file.size || 0) > 5 * 1024 * 1024) throw new Error("文稿不能超过 5 MB。");
  const sourcePath = api.getDroppedFilePath(file);
  state.atomicSourceLoading = true;
  renderAtomicWorkspace();
  try {
    const inspected = await api.readAtomicNarration(sourcePath);
    if (inspected?.ok !== true || typeof inspected.file?.text !== "string") throw new Error(inspected?.error || "读取文稿失败，请重试。");
    const text = inspected.file.text;
    if (!text.trim()) throw new Error("文稿文件为空，请选择有正文的文稿。");
    state.atomicSourceFile = { name: file.name, path: sourcePath, size: file.size };
    $("#atomicSourceText").value = text;
    $("#atomicSourceFileLabel").textContent = `${file.name} · ${formatSize(file.size)}`;
    if (!$("#atomicJobTitleInput").value.trim()) $("#atomicJobTitleInput").value = file.name.replace(/\.(?:md|txt)$/i, "");
  } finally {
    state.atomicSourceLoading = false;
    renderAtomicWorkspace();
  }
}

const ATOMIC_USER_MEDIA_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "mp4", "mov", "webm", "m4v"]);
const ATOMIC_USER_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp"]);

function atomicUserMediaExtension(file) {
  return String(file?.name || "").split(".").at(-1)?.toLowerCase() || "";
}

function renderAtomicUserMaterials() {
  const root = $("#atomicUserMaterialsList");
  if (!root) return;
  const rows = state.atomicUserMaterials;
  $("#atomicUserMaterialsTitle").textContent = rows.length ? `已添加 ${rows.length} 个用户素材` : "上传用户指定素材并逐项备注";
  $("#chooseAtomicUserMaterialsBtn").disabled = state.atomicCreating || rows.length >= 30;
  const currentIds = new Set(rows.map((entry) => entry.id));
  for (const card of root.querySelectorAll("[data-atomic-user-material]")) {
    if (!currentIds.has(card.dataset.atomicUserMaterial)) card.remove();
  }
  if (!rows.length) {
    if (!root.querySelector(".atomic-user-materials-empty")) {
      root.innerHTML = '<div class="atomic-user-materials-empty" aria-label="尚未添加素材"></div>';
    }
    return;
  }
  root.querySelector(".atomic-user-materials-empty")?.remove();
  for (const entry of rows) {
    let card = root.querySelector(`[data-atomic-user-material="${entry.id}"]`);
    let created = false;
    if (!card) {
      const wrapper = document.createElement("div");
      const media = entry.kind === "image"
        ? `<img src="${escapeHtml(entry.previewUrl)}" alt="用户上传图片：${escapeHtml(entry.name)}" />`
        : `<video controls preload="metadata" playsinline src="${escapeHtml(entry.previewUrl)}" aria-label="用户上传视频：${escapeHtml(entry.name)}"></video>`;
      wrapper.innerHTML = `<article class="atomic-user-material-card" data-atomic-user-material="${escapeHtml(entry.id)}">
        <div class="atomic-user-material-preview">${media}<span>${entry.kind === "image" ? "图片" : "视频"}</span></div>
        <div class="atomic-user-material-copy"><div><strong title="${escapeHtml(entry.name)}">${escapeHtml(entry.name)}</strong><small>${formatSize(entry.size)}</small></div><textarea rows="2" maxlength="2000" data-atomic-user-material-note="${escapeHtml(entry.id)}" placeholder="必填：这是什么？对应文稿哪里？应该如何使用？"></textarea></div>
        <button type="button" data-remove-atomic-user-material="${escapeHtml(entry.id)}">移除</button>
      </article>`;
      card = wrapper.firstElementChild;
      created = true;
    }
    card.classList.toggle("invalid", Boolean(entry.invalid));
    const note = card.querySelector("[data-atomic-user-material-note]");
    if (note && note.value !== entry.note) note.value = entry.note;
    if (note) note.disabled = state.atomicCreating;
    const remove = card.querySelector("[data-remove-atomic-user-material]");
    if (remove) remove.disabled = state.atomicCreating;
    // Moving an existing card detaches focus from its textarea in Chromium.
    // Existing rows are already ordered; only insert cards created this pass.
    if (created) root.appendChild(card);
  }
}

async function acceptAtomicUserMaterials(files) {
  if (state.atomicCreating) throw new Error("任务正在创建，请等待完成后再调整素材。");
  const incoming = [...(files || [])];
  if (!incoming.length) return;
  const existingPaths = new Set(state.atomicUserMaterials.map((entry) => entry.sourcePath.toLowerCase()));
  const additions = [];
  for (const file of incoming) {
    const extension = atomicUserMediaExtension(file);
    if (!ATOMIC_USER_MEDIA_EXTENSIONS.has(extension)) throw new Error(`不支持这个素材格式：${file.name}`);
    const sourcePath = api.getDroppedFilePath(file);
    if (!sourcePath) throw new Error(`只能上传真实的本地图片或视频：${file.name}`);
    const pathKey = sourcePath.toLowerCase();
    if (existingPaths.has(pathKey)) continue;
    const kind = ATOMIC_USER_IMAGE_EXTENSIONS.has(extension) ? "image" : "video";
    const sizeLimit = kind === "image" ? 100 * 1024 * 1024 : 8 * 1024 * 1024 * 1024;
    if (!(Number(file.size) > 0) || Number(file.size) > sizeLimit) throw new Error(`${kind === "image" ? "图片" : "视频"}文件大小无效：${file.name}`);
    existingPaths.add(pathKey);
    additions.push({
      id: crypto.randomUUID?.() || `atomic-media-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: file.name,
      size: file.size,
      type: file.type,
      kind,
      sourcePath,
      previewUrl: URL.createObjectURL(file),
      note: "",
      invalid: false,
    });
  }
  if (state.atomicUserMaterials.length + additions.length > 30) {
    additions.forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
    throw new Error("一次任务最多添加 30 个图片或视频素材。");
  }
  state.atomicUserMaterials.push(...additions);
  renderAtomicUserMaterials();
}

function removeAtomicUserMaterial(id) {
  const index = state.atomicUserMaterials.findIndex((entry) => entry.id === id);
  if (index < 0) return;
  const [entry] = state.atomicUserMaterials.splice(index, 1);
  URL.revokeObjectURL(entry.previewUrl);
  renderAtomicUserMaterials();
}

function clearAtomicUserMaterials() {
  state.atomicUserMaterials.forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
  state.atomicUserMaterials = [];
  $("#atomicUserMaterialsInput").value = "";
  renderAtomicUserMaterials();
}

function clearAtomicDraft() {
  state.atomicDraftSubmission = null;
  state.atomicSourceFile = null;
  clearAtomicUserMaterials();
  $("#atomicSourceText").value = "";
  $("#atomicJobTitleInput").value = "";
  $("#atomicSourceFileLabel").textContent = "尚未导入文件";
  $("#atomicSourceFileInput").value = "";
  $("#atomicCreateStatus").textContent = "";
  $("#atomicCreateStatus").className = "atomic-create-status";
}

function openNewAtomicJobComposer() {
  const panel = $(".atomic-center-panel");
  if (panel) panel.scrollTo({ top: 0, behavior: "smooth" });
  window.setTimeout(() => {
    const target = $("#atomicSourceText").value.trim() ? $("#atomicJobTitleInput") : $("#atomicSourceText");
    target?.focus();
  }, 180);
}

function releaseMediaElement(media) {
  try { media.pause(); } catch {}
  for (const source of media.querySelectorAll("source")) source.removeAttribute("src");
  media.removeAttribute("src");
  try { media.load(); } catch {}
}

async function releaseAtomicJobMediaForTrash(jobId) {
  if (state.atomicJobId !== jobId) return { released: 0 };
  const root = $("#atomicArtifactPreview");
  if (!root) return { released: 0 };
  const fullscreenElement = currentFullscreenElement();
  if (fullscreenElement && root.contains(fullscreenElement)) {
    try { await document.exitFullscreen(); } catch {}
  }
  pendingMediaRegionRenders.delete(root);
  const mediaElements = [...root.querySelectorAll("video, audio")];
  mediaElements.forEach(releaseMediaElement);
  renderAtomicArtifacts();
  await new Promise((resolve) => window.requestAnimationFrame(() => window.setTimeout(resolve, 0)));
  return { released: mediaElements.length };
}

async function trashAtomicJob(jobId, requestTrash = (request) => api.trashAtomicJob(request)) {
  const job = state.atomicJobs.find((entry) => atomicJobIdentifier(entry) === jobId);
  if (!job || state.atomicDeletingJobs.has(jobId)) return;
  if (atomicStatusView(job).active && atomicJobStatus(job) !== "queued") return showToast("制作运行期间不能删除，请等待当前工作结束");
  state.atomicDeletingJobs.add(jobId);
  renderAtomicJobList();
  try {
    await releaseAtomicJobMediaForTrash(jobId);
    const result = await requestTrash({ jobId });
    if (result?.ok === false) throw new Error(result.error || "无法删除制作任务");
    if (result?.canceled) return;
    state.atomicJobs = state.atomicJobs.filter((entry) => atomicJobIdentifier(entry) !== jobId);
    state.atomicChatByJob.delete(jobId);
    state.atomicChatAccessByJob.delete(jobId);
    state.atomicChatAccessLoading.delete(jobId);
    state.atomicTerminalNoticeByJob.delete(jobId);
    state.atomicSupplementDrafts.delete(jobId);
    if (state.atomicJobId === jobId) state.atomicJobId = state.atomicJobs[0]?.jobId || "";
    showToast(`已将“${atomicJobTitle(job)}”移到 Windows 回收站`);
    await loadAtomicJobs(true);
  } catch (error) {
    showToast(`删除失败：${error.message}`, 6000);
  } finally {
    state.atomicDeletingJobs.delete(jobId);
    renderAtomicWorkspace();
  }
}

async function createAtomicJob({ requestCreate = (request) => api.createAtomicJob(request), refreshJobs = () => loadAtomicJobs(true) } = {}) {
  if (state.atomicCreating || state.atomicSourceLoading) return;
  const skill = currentAtomicSkill();
  const sourceText = $("#atomicSourceText").value.trim();
  if (!skill) return showToast("请先选择原子技能");
  if (!sourceText) return showToast("请粘贴文字或导入文稿文件");
  if (!state.codexStatus.canRun) return showToast("请先完成智能助手连接");
  const missingMaterialNote = state.atomicUserMaterials.find((entry) => !entry.note.trim());
  if (missingMaterialNote) {
    missingMaterialNote.invalid = true;
    renderAtomicUserMaterials();
    $(`[data-atomic-user-material-note="${missingMaterialNote.id}"]`)?.focus();
    return showToast(`请先说明素材“${missingMaterialNote.name}”是什么以及如何使用`);
  }
  state.atomicCreating = true;
  $("#atomicCreateStatus").className = "atomic-create-status";
  $("#atomicCreateStatus").textContent = "正在建立独立项目和专属制作对话…";
  renderAtomicWorkspace();
  try {
    const title = $("#atomicJobTitleInput").value.trim() || state.atomicSourceFile?.name?.replace(/\.(?:md|txt)$/i, "") || firstSentence(sourceText).slice(0, 50) || "独立原子技能任务";
    const request = {
      title,
      name: title,
      sourceText,
      text: sourceText,
      narration: sourceText,
      sourcePath: state.atomicSourceFile?.path || "",
      sourceName: state.atomicSourceFile?.name || "粘贴文稿.md",
      source: { text: sourceText, path: state.atomicSourceFile?.path || "", name: state.atomicSourceFile?.name || "粘贴文稿.md" },
      skillId: skill.id,
      selectedSkillId: skill.id,
      skillRoot: skill.root,
      selectedSkillRoot: skill.root,
      modelId: state.runConfig.modelId,
      reasoningEffort: state.runConfig.reasoningEffort,
      serviceTier: state.runConfig.serviceTier,
      userMaterials: state.atomicUserMaterials.map((entry) => ({
        sourcePath: entry.sourcePath,
        name: entry.name,
        size: entry.size,
        kind: entry.kind,
        note: entry.note.trim(),
      })),
    };
    const signature = JSON.stringify(request);
    if (state.atomicDraftSubmission?.signature !== signature) {
      state.atomicDraftSubmission = { signature, requestId: crypto.randomUUID() };
    }
    request.requestId = state.atomicDraftSubmission.requestId;
    const result = await requestCreate(request);
    if (result?.ok === false) throw new Error(result.error || "无法启动独立任务");
    const job = mergeAtomicJob(result?.job || result?.snapshot || result);
    if (!job) throw new Error("任务回执不完整，请重试；已保存的任务将自动复用。");
    if (job) state.atomicJobId = job.jobId;
    clearAtomicDraft();
    state.atomicArtifactMode = "assets";
    $("#atomicCreateStatus").textContent = result?.accepted === false ? "项目已经建立，但尚未进入自主制作。" : "任务已交给智能助手；可以切换页面，制作会在后台继续。";
    showToast(result?.queued ? "任务已保存，正在排队制作" : result?.reused ? "已返回同一个制作任务" : "独立原子技能任务已启动");
    await refreshJobs().catch(() => {});
  } catch (error) {
    $("#atomicCreateStatus").className = "atomic-create-status error";
    $("#atomicCreateStatus").textContent = `启动失败：${error.message}`;
    showToast(`任务启动失败：${error.message}`);
  } finally {
    state.atomicCreating = false;
    renderAtomicWorkspace();
  }
}

async function resumeAtomicJob() {
  const job = currentAtomicJob();
  if (!job || state.atomicResuming) return;
  state.atomicResuming = true;
  renderAtomicWorkspace();
  try {
    const result = await api.resumeAtomicJob({
      jobId: atomicJobIdentifier(job),
      threadId: atomicJobThread(job),
      modelId: state.runConfig.modelId,
      reasoningEffort: state.runConfig.reasoningEffort,
      serviceTier: state.runConfig.serviceTier,
    });
    if (result?.ok === false) throw new Error(result.error || "无法继续任务");
    mergeAtomicJob(result?.job || result?.snapshot || result);
    showToast(result?.queued ? "原任务历史已恢复到自动接管队列" : "智能助手已继续处理当前任务");
    await loadAtomicJobs(true).catch(() => {});
  } catch (error) {
    showToast(`继续任务失败：${error.message}`);
  } finally {
    state.atomicResuming = false;
    renderAtomicWorkspace();
  }
}

function renderAtomicSupplement() {
  const draft = state.atomicSupplement;
  const panel = $("#atomicMaterialSupplement");
  panel.hidden = !draft || draft.jobId !== state.atomicJobId;
  if (!draft) return;
  $("#atomicSupplementRows").innerHTML = draft.items.map((entry, index) => `<div class="atomic-supplement-entry"><label>${escapeHtml(entry.name || entry.sourcePath.split(/[\\/]/).pop())}<textarea rows="2" maxlength="2000" data-atomic-supplement-note="${index}" ${draft.busy ? "disabled" : ""} placeholder="对应哪个对象、出现位置和使用方式">${escapeHtml(entry.note || "")}</textarea></label><button type="button" data-remove-atomic-supplement="${index}" ${draft.busy ? "disabled" : ""}>移除</button></div>`).join("");
  for (const id of ["#addAtomicSupplementBtn", "#saveAtomicSupplementBtn", "#cancelAtomicSupplementBtn"]) $(id).disabled = draft.busy;
  $("#saveAtomicSupplementBtn").textContent = draft.busy ? "正在保存…" : "保存并继续";
  $("#atomicSupplementError").textContent = draft.error || "";
}

function openAtomicSupplement() {
  const job = currentAtomicJob();
  if (!job) return;
  let draft = state.atomicSupplementDrafts.get(job.jobId);
  if (!draft) {
    draft = { jobId: job.jobId, busy: false, error: "", items: (job.userMaterials || []).map((entry) => ({
      sourcePath: entry.path, name: entry.originalName || entry.name || entry.storedName, size: entry.size, note: entry.note || "",
    })) };
    state.atomicSupplementDrafts.set(job.jobId, draft);
  }
  state.atomicSupplement = draft;
  renderAtomicSupplement();
  $("#atomicMaterialSupplement").scrollIntoView({ block: "nearest", behavior: "smooth" });
}

async function saveAtomicSupplement({ requestSave = (request) => api.updateAtomicJobMaterials(request) } = {}) {
  const draft = state.atomicSupplement;
  if (!draft || draft.busy || draft.jobId !== state.atomicJobId) return;
  if (!draft.items.length || draft.items.some((entry) => !entry.note.trim())) {
    draft.error = "请为每个素材填写对应对象和使用方式。";
    renderAtomicSupplement(); return;
  }
  draft.busy = true; draft.error = "";
  renderAtomicSupplement(); renderAtomicCurrentJob();
  try {
    const signature = JSON.stringify(draft.items);
    if (draft.submission?.signature !== signature) draft.submission = { signature, requestId: crypto.randomUUID() };
    const result = await requestSave({ jobId: draft.jobId, userMaterials: draft.items, requestId: draft.submission.requestId });
    if (result?.ok !== true) throw new Error(result?.error || "保存素材失败。");
    const saved = result.job || result.snapshot;
    if (!saved || atomicJobIdentifier(saved) !== draft.jobId) throw new Error("素材回执不完整，请重试；已保存的内容将自动复用。");
    mergeAtomicJob(saved);
    if (state.atomicSupplementDrafts.get(draft.jobId) === draft) state.atomicSupplementDrafts.delete(draft.jobId);
    if (state.atomicSupplement === draft) state.atomicSupplement = null;
    if (state.atomicJobId === draft.jobId) {
      state.atomicArtifactMode = "assets";
      $("#atomicMaterialSupplement").hidden = true;
    }
    showToast(`“${atomicJobTitle(saved)}”的素材和说明已保存，将继续当前版本`);
  } catch (error) { draft.error = error.message; }
  finally { draft.busy = false; renderAtomicSupplement(); renderAtomicWorkspace(); }
}

async function acceptAtomicJob(jobId = state.atomicJobId, {
  confirmAcceptance = (message) => window.confirm(message),
  requestAcceptance = (request) => api.acceptAtomicJob(request),
} = {}) {
  const job = state.atomicJobs.find((entry) => atomicJobIdentifier(entry) === jobId);
  if (!job || !jobId || state.atomicAcceptingJobs.has(jobId)) return { ok: false, ignored: true };
  const reviewGate = job.reviewGate || job.state?.reviewGate || {};
  const candidates = atomicArtifactFiles(job, "outputs");
  const queuedRevisions = Array.isArray(job.revisionQueue) ? job.revisionQueue.length : 0;
  let unavailableReason = "";
  if (atomicStatusView(job).key !== "review") unavailableReason = "只有“待你验收”的任务才能确认完成";
  else if (reviewGate.contractViolation === true) unavailableReason = "当前候选输出数量异常，不能确认验收完成";
  else if (candidates.length !== 1) unavailableReason = "当前没有唯一、可播放的候选视频，不能确认验收完成";
  else if (job.worker?.alive) unavailableReason = "制作仍在运行，请等待本轮结束后再验收";
  else if (queuedRevisions) unavailableReason = "还有待处理修改，请完成新版后再验收";
  if (unavailableReason) {
    showToast(unavailableReason, 6000);
    return { ok: false, error: unavailableReason };
  }
  const confirmed = await confirmAcceptance(
    `确定把“${atomicJobTitle(job)}”标记为验收完成吗？\n\n候选成片和全部任务历史都会保留，不会删除文件，也不会自动生成下一版。以后仍可在右侧提出修改。`,
  );
  if (!confirmed) return { ok: true, canceled: true };

  state.atomicAcceptingJobs.add(jobId);
  renderAtomicWorkspace();
  try {
    const result = await requestAcceptance({ jobId, candidateVideoPath: candidates[0].path });
    if (result?.ok === false) throw new Error(result.error || "无法确认验收完成");
    if (result?.job || result?.snapshot) mergeAtomicJob(result.job || result.snapshot);
    else await loadAtomicJobs(true);
    state.atomicArtifactMode = "outputs";
    showToast("已确认验收完成；候选成片和全部任务历史均已保留");
    return result || { ok: true, accepted: true };
  } catch (error) {
    showToast(`验收失败：${error.message}`, 6000);
    return { ok: false, error: error.message };
  } finally {
    state.atomicAcceptingJobs.delete(jobId);
    renderAtomicWorkspace();
  }
}

async function stopAtomicJob() {
  const job = currentAtomicJob();
  if (!job) return;
  const jobId = atomicJobIdentifier(job);
  if (!jobId || state.atomicStoppingJobs.has(jobId)) return;
  state.atomicStoppingJobs.add(jobId);
  renderAtomicWorkspace();
  try {
    const result = await api.stopAtomicJob({ jobId, threadId: atomicJobThread(job) });
    if (result?.ok === false) throw new Error(result.error || "无法停止制作任务");
    if (result?.job || result?.snapshot) mergeAtomicJob(result.job || result.snapshot);
    showToast("已停止制作；任务现场和同一智能助手上下文均已保留");
    await loadAtomicJobs(true).catch(() => {});
  } catch (error) {
    showToast(`停止失败：${error.message}`);
  } finally {
    state.atomicStoppingJobs.delete(jobId);
    renderAtomicWorkspace();
  }
}

async function sendAtomicJobChat() {
  const job = currentAtomicJob();
  const input = $("#atomicChatInput");
  const mediaKey = `atomic:${state.atomicJobId}`;
  const attachments = chatMedia.get(mediaKey);
  const message = input.value.trim() || (attachments.length ? '请参考附图理解我的要求。' : '');
  if (!job || !message || state.atomicChatBusy) return;
  const access = currentAtomicChatAccess(job);
  if (!atomicChatLocalCandidate(job) || (!access?.allowed && !atomicChatCanQueue(access))) {
    showToast(access?.message || "当前视频的后台制作或处理轮次尚未完全结束。");
    refreshAtomicChatAccess(job, { force: true }).catch(() => {});
    return;
  }
  const jobId = atomicJobIdentifier(job);
  const conversation = atomicConversation(jobId);
  conversation.messages.push({ role: "user", content: message, attachments, time: chatClock() });
  input.value = "";
  state.atomicChatBusy = true;
  renderAtomicChat();
  try {
    const result = await api.sendAtomicJobChat({
      jobId,
      threadId: atomicJobThread(job),
      message,
      attachments,
      intent: "user_revision",
      modelId: state.runConfig.modelId,
      reasoningEffort: state.runConfig.reasoningEffort,
      serviceTier: state.runConfig.serviceTier,
    });
    if (result?.ok === false) throw new Error(result.error || "修改任务提交失败");
    chatMedia.clear(mediaKey);
    if (result?.job || result?.snapshot) mergeAtomicJob(result.job || result.snapshot);
    conversation.revision = atomicFirstString(result?.revision, conversation.revision);
    conversation.messages.push({
      role: result?.content ? "assistant" : "config",
      content: result?.content || "修改要求已进入当前视频原有的制作对话；完成并通过本地复核后，输出会自动刷新。",
      time: chatClock(),
      turnId: atomicFirstString(result?.turnId),
    });
    await loadAtomicJobs(true).catch(() => {});
  } catch (error) {
    conversation.messages.push({ role: "error", content: error.message || "修改任务提交失败", time: chatClock() });
  } finally {
    state.atomicChatBusy = false;
    renderAtomicWorkspace();
    input.focus();
  }
}

function preciseTime(value) {
  if (!value) return "00:00.0";
  const text = String(value);
  return /\.\d$/.test(text) ? text : `${text}.0`;
}

function formatSize(bytes) {
  const value = Number.isFinite(Number(bytes)) ? Number(bytes) : 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function formatElapsed(startedAt, completedAt = "") {
  const started = Date.parse(startedAt || "");
  if (!Number.isFinite(started)) return "00:00";
  const ended = Date.parse(completedAt || "");
  const totalSeconds = Math.max(0, Math.floor(((Number.isFinite(ended) ? ended : Date.now()) - started) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function relativeSignalTime(value) {
  const at = Date.parse(value || "");
  if (!Number.isFinite(at)) return "尚未收到";
  const seconds = Math.max(0, Math.floor((Date.now() - at) / 1000));
  if (seconds < 5) return "刚刚";
  if (seconds < 60) return `${seconds} 秒前`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分前`;
  return `${Math.floor(minutes / 60)} 小时前`;
}

function shortRuntimeId(value) {
  const text = String(value || "");
  if (!text) return "等待建立";
  return text.length > 26 ? `${text.slice(0, 12)}…${text.slice(-9)}` : text;
}

function eventClock(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "--:--:--" : date.toLocaleTimeString("zh-CN", { hour12: false });
}

function renderSegmentationMonitor() {
  if (deferWindowPaint('monitor', renderSegmentationMonitor)) return;
  const monitor = state.runMonitor || {};
  const root = $("#segmentationMonitor");
  root.hidden = !monitor.runId;
  if (!monitor.runId) return;

  const lastAt = Date.parse(monitor.lastSignalAt || "");
  const quietMs = Number.isFinite(lastAt) ? Date.now() - lastAt : Infinity;
  const isQuiet = monitor.active && monitor.processAlive && quietMs > 90_000;
  const statusLabels = {
    starting: "正在建立任务",
    preparing: "正在读取文稿与规则",
    running: "智能助手正在处理",
    repairing: "首稿未过门禁，正在修正",
    writing: "结果通过，正在写入项目",
    validating: "正在完成本地门禁",
    completed: "拆分任务已完成",
    failed: "拆分任务失败",
  };
  $("#segmentationMonitorTitle").textContent = statusLabels[monitor.status] || "智能助手实时运行监视器";
  $("#monitorStatusMessage").textContent = monitor.message || "正在等待本机服务响应";
  $("#monitorElapsed").textContent = formatElapsed(monitor.startedAt, monitor.completedAt);
  $("#monitorLastSignal").textContent = relativeSignalTime(monitor.lastSignalAt);
  $("#monitorEventCount").textContent = Number(monitor.eventCount || 0).toLocaleString("zh-CN");
  $("#monitorProcess").textContent = monitor.processAlive ? "本机服务在线" : "本机服务不在线";
  $("#monitorThreadId").textContent = monitor.threadId ? "已建立" : "等待建立";
  $("#monitorThreadId").title = "";
  $("#monitorTurnId").textContent = monitor.turnId ? "处理中" : "等待建立";
  $("#monitorTurnId").title = "";

  const signal = $("#monitorSignal");
  signal.className = "monitor-signal";
  if (monitor.status === "completed") signal.classList.add("completed");
  else if (monitor.status === "failed" || !monitor.processAlive) signal.classList.add("dead");
  else if (isQuiet) signal.classList.add("quiet");

  if (monitor.status === "completed") {
    $("#monitorChannelHint").textContent = `任务完整结束；共收到 ${monitor.eventCount || 0} 个真实事件，日志已落盘。`;
  } else if (monitor.status === "failed") {
    $("#monitorChannelHint").textContent = "任务已失败；请打开监视日志查看最后一个真实事件和错误。";
  } else if (!monitor.processAlive) {
    $("#monitorChannelHint").textContent = "智能助手的本机服务已经离线，这一轮不应继续等待。";
  } else if (isQuiet) {
    $("#monitorChannelHint").textContent = `进程仍在线，当前处理仍在等待完成；${relativeSignalTime(monitor.lastSignalAt)}没有新通知。深度推理阶段可能暂时安静。`;
  } else {
    $("#monitorChannelHint").textContent = `本机服务运行正常；正在处理 ${monitor.activeTurnCount || 0} 项，等待响应 ${monitor.pendingRequestCount || 0} 项。`;
  }

  $("#openMonitorLogBtn").disabled = !monitor.logPath;
  $("#toggleMonitorEventsBtn").textContent = state.monitorExpanded ? "收起事件" : "展开事件";
  const eventList = $("#monitorEventList");
  eventList.hidden = !state.monitorExpanded;
  const events = [...(monitor.events || [])].reverse().slice(0, 24);
  eventList.innerHTML = events.length ? events.map((event) => `
    <li>
      <time>${escapeHtml(eventClock(event.at))}</time>
      <div class="monitor-event-copy">
        <strong>${escapeHtml(event.message)}</strong>
        <small>真实运行事件</small>
      </div>
    </li>
  `).join("") : '<li><time>--:--:--</time><div class="monitor-event-copy"><strong>等待第一个真实事件</strong><small>本机服务事件流</small></div></li>';
}

async function loadSegmentationMonitor() {
  state.runMonitor = await api.getSegmentationMonitor();
  renderSegmentationMonitor();
  return state.runMonitor;
}

const reasoningEffortLabels = {
  none: "无",
  minimal: "最小",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "Max",
  ultra: "Ultra",
};

function visibleReasoningEfforts(model) {
  return model?.supportedReasoningEfforts || [];
}

function reasoningEffortOptionLabel(entry) {
  return reasoningEffortLabels[entry.id] || entry.id;
}

function shortModelName(model) {
  const rawName = String(model?.id || model?.model || model?.displayName || "").trim();
  const normalized = rawName.toLowerCase().replaceAll(" ", "-");
  const match = normalized.match(/^gpt-(\d+(?:\.\d+)*)(?:-(.+))?$/);
  if (match) {
    const suffix = String(match[2] || "")
      .split("-")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
    return `GPT-${match[1]}${suffix ? ` ${suffix}` : ""}`;
  }
  return String(model?.displayName || rawName || "Codex").trim();
}

const codexSelectTitles = {
  modelSelect: "选择模型",
  chatModelSelect: "选择模型",
  unitRenderModelSelect: "选择模型",
  reasoningEffortSelect: "推理档位",
  chatReasoningEffortSelect: "推理档位",
  unitRenderReasoningEffortSelect: "推理强度",
  serviceTierSelect: "速度",
  chatServiceTierSelect: "速度",
};

function closeCodexSelectMenus(exceptRoot = null) {
  $$(".codex-select-control.is-open").forEach((root) => {
    if (root === exceptRoot) return;
    root.classList.remove("is-open");
    root.querySelector(".codex-select-trigger")?.setAttribute("aria-expanded", "false");
  });
}

function codexSelectOptionMarkup(option, selectedValue) {
  const selected = option.value === selectedValue;
  return `
    <button class="codex-select-option${selected ? " is-selected" : ""}" type="button"
      role="option" aria-selected="${selected}" data-codex-select-value="${escapeHtml(option.value)}"${option.disabled ? " disabled" : ""}>
      <span>${escapeHtml(option.textContent)}</span>
      <svg class="codex-select-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.1 6.4 11.2 12.9 4.8" /></svg>
    </button>`;
}

function syncCodexSelect(select) {
  if (!select) return;
  let root = select.nextElementSibling;
  if (!root?.classList.contains("codex-select-control")) {
    root = document.createElement("div");
    root.className = "codex-select-control";
    root.innerHTML = `
      <button class="codex-select-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
        <span></span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </button>
      <section class="codex-select-menu" role="listbox">
        <div class="codex-select-menu-title"></div>
        <div class="codex-select-options"></div>
      </section>`;
    select.insertAdjacentElement("afterend", root);
    select.classList.add("codex-native-select");
    const trigger = root.querySelector(".codex-select-trigger");
    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (trigger.disabled) return;
      const opening = !root.classList.contains("is-open");
      closeCodexSelectMenus(opening ? root : null);
      root.classList.toggle("is-open", opening);
      trigger.setAttribute("aria-expanded", String(opening));
      if (opening) root.querySelector(".codex-select-option.is-selected, .codex-select-option")?.focus({ preventScroll: true });
    });
    root.querySelector(".codex-select-options").addEventListener("click", (event) => {
      const optionButton = event.target.closest("[data-codex-select-value]");
      if (!optionButton || optionButton.disabled) return;
      select.value = optionButton.dataset.codexSelectValue;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      closeCodexSelectMenus();
    });
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeCodexSelectMenus();
        trigger.focus();
        return;
      }
      if (!root.classList.contains("is-open") || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
      event.preventDefault();
      const options = [...root.querySelectorAll(".codex-select-option:not(:disabled)")];
      const index = options.indexOf(document.activeElement);
      const nextIndex = event.key === "ArrowDown"
        ? (index + 1 + options.length) % options.length
        : (index - 1 + options.length) % options.length;
      options[nextIndex]?.focus();
    });
  }
  const selectedOption = [...select.options].find((option) => option.value === select.value) || select.options[0];
  root.dataset.selectId = select.id;
  root.querySelector(".codex-select-trigger span").textContent = selectedOption?.textContent || "—";
  root.querySelector(".codex-select-trigger").disabled = select.disabled;
  root.querySelector(".codex-select-menu-title").textContent = codexSelectTitles[select.id] || "选择";
  root.querySelector(".codex-select-options").innerHTML = [...select.options]
    .map((option) => codexSelectOptionMarkup(option, select.value))
    .join("");
  if (select.disabled) closeCodexSelectMenus();
}

function syncRunConfigSelects() {
  [
    "#modelSelect",
    "#reasoningEffortSelect",
    "#serviceTierSelect",
    "#chatModelSelect",
    "#chatReasoningEffortSelect",
    "#chatServiceTierSelect",
    "#unitRenderModelSelect",
    "#unitRenderReasoningEffortSelect",
  ].forEach((selector) => syncCodexSelect($(selector)));
}

function currentRunModel() {
  return state.codexModels.find((model) => model.id === state.runConfig.modelId)
    || state.codexModels.find((model) => model.isDefault)
    || state.codexModels[0];
}

function saveRunConfig() {
  localStorage.setItem("codex-run-config", JSON.stringify(state.runConfig));
}

function runConfigLabel() {
  const model = currentRunModel();
  const tier = (model?.serviceTiers || []).find((entry) => entry.id === state.runConfig.serviceTier);
  return [
    shortModelName(model),
    reasoningEffortLabels[state.runConfig.reasoningEffort] || state.runConfig.reasoningEffort,
    tier?.name || "标准",
  ].filter(Boolean).join(" · ");
}

function compactRunConfigLabel() {
  return [
    shortModelName(currentRunModel()),
    reasoningEffortLabels[state.runConfig.reasoningEffort] || state.runConfig.reasoningEffort,
  ].filter(Boolean).join(" · ");
}

function markChatConfigChanged() {
  $("#chatRunConfigLabel").textContent = compactRunConfigLabel();
  renderCodexChat();
}

function applyRunConfigChange(field, value) {
  state.runConfig[field] = value;
  if (field === "modelId") {
    state.runConfig.reasoningEffort = "";
    state.runConfig.serviceTier = "";
  }
  renderRunConfig();
  markChatConfigChanged();
}

function renderRunConfig() {
  const controlSets = [
    {
      modelSelect: $("#modelSelect"),
      effortSelect: $("#reasoningEffortSelect"),
      tierSelect: $("#serviceTierSelect"),
      disabled: state.uploadBusy,
    },
    {
      modelSelect: $("#chatModelSelect"),
      effortSelect: $("#chatReasoningEffortSelect"),
      tierSelect: $("#chatServiceTierSelect"),
      disabled: state.chatBusy || !state.codexStatus.canRun,
    },
    {
      modelSelect: $("#unitRenderModelSelect"),
      effortSelect: $("#unitRenderReasoningEffortSelect"),
      tierSelect: null,
      disabled: state.uploadBusy || unitRenderIsBusy(currentProject()?.id, currentUnit()?.id)
        || state.unitProductionBusy.has(`${currentProject()?.id}/${currentUnit()?.id}`),
    },
    {
      modelSelect: $("#stUnitModel"),
      effortSelect: $("#stUnitEffort"),
      tierSelect: null,
      disabled: unitRenderIsBusy(currentProject()?.id, currentUnit()?.id)
        || state.unitProductionBusy.has(`${currentProject()?.id}/${currentUnit()?.id}`),
    },
  ].filter((controls) => controls.modelSelect && controls.effortSelect);
  if (!state.codexModels.length) {
    controlSets.forEach(({ modelSelect, effortSelect, tierSelect }) => {
      modelSelect.innerHTML = '<option value="">暂无可用模型</option>';
      effortSelect.innerHTML = '<option value="">—</option>';
      if (tierSelect) tierSelect.innerHTML = '<option value="">标准</option>';
      [modelSelect, effortSelect, tierSelect].filter(Boolean).forEach((select) => { select.disabled = true; });
    });
    $("#runConfigBadge").textContent = "等待智能助手";
    $("#chatRunConfigLabel").textContent = "等待智能助手";
    syncRunConfigSelects();
    return;
  }

  const preferredModel = currentRunModel();
  state.runConfig.modelId = preferredModel.id;
  const efforts = visibleReasoningEfforts(preferredModel);
  if (!efforts.some((entry) => entry.id === state.runConfig.reasoningEffort)) {
    state.runConfig.reasoningEffort = preferredModel.defaultReasoningEffort || efforts[0]?.id || "";
  }
  const tiers = preferredModel.serviceTiers || [];
  if (state.runConfig.serviceTier && !tiers.some((entry) => entry.id === state.runConfig.serviceTier)) {
    state.runConfig.serviceTier = "";
  }

  const preferredModelIds = ["magpie-auto", "MiniMax-M4", "MiniMax-M4-Highspeed", "MiniMax-M3.1-Flash", "MiniMax-M3", "gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol"];
  const displayedModels = [
    ...preferredModelIds.flatMap(id => state.codexModels.filter(model => model.id === id)),
    ...state.codexModels.filter(model => !preferredModelIds.includes(model.id)),
  ];
  const modelOptions = displayedModels.map((model) => `
    <option value="${escapeHtml(model.id)}">${escapeHtml(shortModelName(model))}${model.isDefault ? "（默认）" : ""}</option>
  `).join("");
  const effortOptions = efforts.map((entry) => `
    <option value="${escapeHtml(entry.id)}">${escapeHtml(reasoningEffortOptionLabel(entry))}</option>
  `).join("");
  const tierOptions = [
    '<option value="">标准</option>',
    ...tiers.map((entry) => `<option value="${escapeHtml(entry.id)}">${escapeHtml(entry.name)}</option>`),
  ].join("");
  controlSets.forEach(({ modelSelect, effortSelect, tierSelect, disabled }) => {
    modelSelect.innerHTML = modelOptions;
    modelSelect.value = state.runConfig.modelId;
    effortSelect.innerHTML = effortOptions;
    effortSelect.value = state.runConfig.reasoningEffort;
    if (tierSelect) {
      tierSelect.innerHTML = tierOptions;
      tierSelect.value = state.runConfig.serviceTier;
    }
    [modelSelect, effortSelect, tierSelect].filter(Boolean).forEach((select) => { select.disabled = disabled; });
  });
  const activeProviderLabel = state.codexStatus.providerLabel || "当前登录账号";
  $("#modelDescription").textContent = state.codexModelsSource === "cache"
    ? "已立即显示上次同步的真实模型列表，正在后台确认最新状态……"
    : state.codexStatus.llmProvider && state.codexStatus.llmProvider !== "codex"
      ? `模型列表由 ${activeProviderLabel} 提供（通过 Codex App Server 调度）。`
      : "模型列表由当前登录账号实时提供。";
  const tier = tiers.find((entry) => entry.id === state.runConfig.serviceTier);
  $("#runConfigBadge").textContent = [
    shortModelName(preferredModel),
    reasoningEffortLabels[state.runConfig.reasoningEffort] || state.runConfig.reasoningEffort,
    tier?.name || "标准",
  ].filter(Boolean).join(" · ");
  $("#chatRunConfigLabel").textContent = [
    shortModelName(preferredModel),
    reasoningEffortLabels[state.runConfig.reasoningEffort] || state.runConfig.reasoningEffort,
  ].filter(Boolean).join(" · ");
  syncRunConfigSelects();
  saveRunConfig();
}

let codexModelsLoadPromise = null;
async function loadCodexModels(refresh = false) {
  if (codexModelsLoadPromise) return codexModelsLoadPromise;
  const hadCachedModels = state.codexModels.length > 0;
  if (!hadCachedModels) $("#modelDescription").textContent = "正在读取当前账号可用的模型……";
  codexModelsLoadPromise = (async () => {
    const result = await api.getCodexModels({ refresh });
    if (!result.ok) {
      if (!hadCachedModels) {
        state.codexModels = [];
        state.codexModelsSource = "none";
        renderRunConfig();
        $("#modelDescription").textContent = result.error;
      } else {
        renderRunConfig();
        $("#modelDescription").textContent = `最新列表同步失败，暂时保留上次真实列表：${result.error}`;
      }
      throw new Error(result.error);
    }
    state.codexModels = (result.models || []).filter((model) => String(model?.id || model?.model || "").trim());
    state.codexModelsSource = "live";
    localStorage.setItem("codex-model-catalog", JSON.stringify({
      savedAt: Date.now(),
      accountLabel: state.codexStatus.accountLabel || "",
      models: state.codexModels,
    }));
    renderRunConfig();
    return state.codexModels;
  })().finally(() => {
    codexModelsLoadPromise = null;
  });
  return codexModelsLoadPromise;
}

let toastTimer;
function showToast(message, durationMs = 1800) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), durationMs);
}

function firstSentence(text) {
  const sentence = String(text ?? "").split(/[。！？]/)[0].trim();
  return sentence.length > 42 ? `${sentence.slice(0, 42)}…` : sentence;
}

function flattenFileItems(items, parentRelativePath = "") {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const relativePath = String(item.relativePath || [parentRelativePath, item.name].filter(Boolean).join("/") || "");
    const children = Array.isArray(item.files) ? item.files : [];
    const isDirectory = String(item.kind || "").toLowerCase() === "directory" || children.length > 0;
    if (isDirectory) return flattenFileItems(children, relativePath);
    return [{ ...item, relativePath }];
  });
}

function fileExtension(file) {
  const name = String(file?.name || file?.relativePath || file?.path || "").toLowerCase();
  const match = name.match(/\.([a-z0-9]+)(?:[?#].*)?$/i);
  return match ? `.${match[1]}` : "";
}

function previewKind(file) {
  const kind = String(file?.kind || "").toLowerCase();
  const extension = fileExtension(file);
  if (kind === "video" || [".mp4", ".webm", ".mov", ".m4v"].includes(extension)) return "video";
  if (kind === "image" || [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp"].includes(extension)) return "image";
  if (kind === "audio" || [".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"].includes(extension)) return "audio";
  return "file";
}

function isPreviewableOutput(file) {
  return ["video", "image", "audio"].includes(previewKind(file));
}

function renderProgressValue(renderState = {}) {
  const progress = renderState.progress;
  let value = Number.parseFloat(progress);
  if (progress && typeof progress === "object") {
    value = Number(progress.percent ?? progress.percentage ?? progress.value);
    if (!Number.isFinite(value) && Number(progress.total) > 0) {
      value = (Number(progress.completed || progress.current || 0) / Number(progress.total)) * 100;
    }
  }
  if (!Number.isFinite(value)) return 0;
  if (value > 0 && value <= 1) value *= 100;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizedRenderStatus(value) {
  return String(value || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replaceAll("-", "_");
}

function unitUsesAnimationPlan(unit) {
  return !unit?.directWorkflow?.free || Boolean(unit.animationPlan) || !unitProductionJobs(unit).some((job) => job.exists);
}

function unitRenderChatIsEditable(unit) {
  const job = currentUnitRenderJob(unit);
  const status = normalizedRenderStatus(job?.status || job?.state?.status || unit?.renderState?.status || unit?.renderStatus);
  if (!job) {
    return ["awaiting_user_review", "waiting_user_review", "user_review", "completed", "complete", "succeeded", "success", "done", "rendered"]
      .includes(status);
  }
  const threadId = String(job.threadId || job.codexThreadId || job.state?.codexThreadId || "").trim();
  const hasPlayableVideo = flattenFileItems(job.outputs).some((file) => {
    const relativePath = String(file.relativePath || file.path || "").replaceAll("\\", "/");
    return previewKind(file) === "video"
      && Number(file.size || 0) > 0
      && !relativePath.split("/").includes("历史版本");
  });
  return Boolean(job.taskInstanceId && threadId
    && (hasPlayableVideo || ["waiting_user_input", "awaiting_keyframe_review", "waiting_materials", "awaiting_scene_review"].includes(status))
    && (!atomicStatusView(job).active || status === "awaiting_scene_review"));
}

function materialSlots(unit) {
  const canonical = unit?.materialRequirements?.slots;
  const legacy = unit?.materialRequirements?.requirements;
  const slots = Array.isArray(canonical) ? canonical : Array.isArray(legacy) ? legacy : [];
  return slots.filter((slot) => slot?.active !== false).map((slot) => {
    const root = String(slot.slotRoot || "");
    const separator = root.includes("\\") ? "\\" : "/";
    const files = (Array.isArray(slot.files) ? slot.files : []).map((file) => ({
      ...file,
      path: file.path || (root && file.name ? `${root}${separator}${String(file.name).replaceAll("/", separator)}` : ""),
      relativePath: file.relativePath || file.name || "",
    }));
    return {
      ...slot,
      slot_id: slot.slot_id || slot.slotId,
      title: slot.title || slot.description || slot.requirementKey || slot.slotId,
      instructions: slot.instructions || [slot.description, slot.reason, slot.minimumRequirements].filter(Boolean).join("；"),
      accepted_extensions: slot.accepted_extensions || slot.acceptedFormats,
      files,
    };
  });
}

function unitSkillPlanExists(unit) {
  if (unit?.skillBindingExists) return true;
  return typeof unit?.skillPlanExists === "boolean" ? unit.skillPlanExists : Boolean(unit?.skillPlanPath);
}

function slotId(slot) {
  return String(slot?.slot_id || slot?.slotId || "");
}

function slotFiles(slot) {
  const files = flattenFileItems(slot?.files);
  if (files.length) return files;
  if (!slot?.path) return [];
  const path = String(slot.path);
  return [{ name: path.split(/[\\/]/).pop() || path, path, relativePath: path }];
}

function slotIsDecoration(slot) {
  return /decorat|optional|interface|ornament|装饰|可选/i.test(String(slot?.type || ""));
}

function slotIsReady(slot) {
  const status = String(slot?.status || "").toLowerCase();
  if (["ready", "complete", "completed", "provided", "imported", "available", "skipped", "optional"].includes(status)) return true;
  if (["waiting", "uploaded_pending_validation", "pending_validation", "invalid", "rejected"].includes(status)) return false;
  return slotFiles(slot).length > 0;
}

function requiredMissingSlotIds(unit) {
  const slots = materialSlots(unit);
  const uploadedSlotIds = new Set(slots.filter((slot) => slotFiles(slot).length > 0).map(slotId).filter(Boolean));
  const explicit = Array.isArray(unit?.renderState?.missingSlotIds)
    ? unit.renderState.missingSlotIds.map(String).filter((id) => id && !uploadedSlotIds.has(id))
    : [];
  const manifestMissing = Array.isArray(unit?.missingMaterialSlotIds)
    ? unit.missingMaterialSlotIds.map(String).filter((id) => id && !uploadedSlotIds.has(id))
    : [];
  const derived = slots
    .filter((slot) => !slotIsDecoration(slot) && !slotFiles(slot).length)
    .map(slotId)
    .filter(Boolean);
  return [...new Set([...explicit, ...manifestMissing, ...derived])];
}

function renderStateMessage(renderState = {}) {
  const blockerMessage = Array.isArray(renderState.blockers)
    ? renderState.blockers.map((entry) => String(entry?.message || entry || "").trim()).find(Boolean)
    : "";
  return String(renderState.lastError || renderState.message || renderState.summary || blockerMessage || "").trim();
}

function waitingUnitMaterialJob(unit, project) {
  const jobs = unitProductionJobs(unit).filter((job) => job.exists && job.taskInstanceId && atomicJobStatus(job) === "waiting_materials");
  const selectedId = state.selectedRenderJobByUnit.get(unitRenderJobSelectionKey(project, unit));
  return jobs.find((job) => job.renderJobId === selectedId) || jobs[0];
}

function unitJobNeedsCleanup(job) {
  return job?.completion?.userAcceptance?.status === "accepted"
    && (!job.archived || job.state?.artifactCleanup?.status === "pending");
}

function unitAcceptanceJob(unit, project) {
  const jobs = unitProductionJobs(unit).filter((job) => job.exists && job.taskInstanceId
    && (ATOMIC_USER_REVIEW_STATUSES.has(atomicJobStatus(job)) || unitJobNeedsCleanup(job)));
  const selected = state.selectedRenderJobByUnit.get(unitRenderJobSelectionKey(project, unit));
  return jobs.find((job) => job.renderJobId === selected) || jobs[0];
}

function unitRenderView(unit, project = currentProject()) {
  if (project?.loadingDetails) return { key: "pending", label: "读取中", message: "正在检查单元素材与制作状态…", progress: 0, missingSlotIds: [], canRender: false };
  const renderState = unit?.renderState || {};
  const status = normalizedRenderStatus(renderState.status || unit?.renderStatus);
  const stateMessage = renderStateMessage(renderState);
  const progress = renderProgressValue(renderState);
  const locallyRunning = unitRenderIsBusy(project?.id, unit?.id);
  const isRunning = locallyRunning || ["queued", "starting", "preparing", "preflight_running", "production_running", "verifying_media", "verifying_visual", "repair_running", "revision_running", "recovering", "running", "rendering", "writing", "validating", "in_progress", "working"].includes(status);
  const isCompleted = ["completed", "complete", "succeeded", "success", "done", "rendered", "awaiting_user_review"].includes(status);
  const isFailed = ["failed", "failure", "error"].includes(status);
  const isExplicitlyBlocked = ["prerequisite_missing", "prerequisites_missing", "blocked"].includes(status);
  const isWaitingForMaterials = ["waiting_materials", "waiting_for_materials", "awaiting_materials", "materials_required", "needs_materials"].includes(status);
  const branchRoutingExists = Boolean(unit?.branchRoutingExists);
  const skillBindingExists = Boolean(unit?.skillBindingExists);
  const collaborationCanvasExists = Boolean(unit?.collaborationCanvasExists);
  const collaborationCanvasValid = Boolean(unit?.collaborationCanvasValid);
  const skillBindingError = String(unit?.skillBindingError || "").trim();
  const canvasSkillPreferencesChanged = unit?.collaborationCanvasSkillPreferencesChanged === true;
  const missingSlotIds = requiredMissingSlotIds(unit);

  const quotaJob = unitProductionJobs(unit).find((job) => job.exists && atomicJobStatus(job) === "waiting_quota");
  if (quotaJob) return {
    key: "ready", label: "等待额度", message: quotaJob.message || "智能助手额度不足，任务已暂停；额度恢复后可继续原任务。",
    progress: renderProgressValue(quotaJob), missingSlotIds, canRender: true, action: "resume",
  };

  const activeJob = unitProductionJobs(unit).find((job) => job.exists
    && (job.worker?.alive || job.worker?.ownedProcessAlive || atomicStatusView(job).active));
  if (activeJob) return {
    key: "running", label: "制作中", message: activeJob.message || stateMessage || "智能助手正在制作当前单元……",
    progress: renderProgressValue(activeJob), missingSlotIds, canRender: false,
  };

  if (unit?.production?.previousJobs?.some((job) => job.worker?.alive || job.worker?.ownedProcessAlive || atomicStatusView(job).active)) return {
    key: "running", label: "旧版本制作中", message: "当前单元的旧版本仍在运行", progress: 0, missingSlotIds, canRender: false,
  };

  if (isRunning) return {
    key: "running", label: "制作中", message: stateMessage || "智能助手正在按动画方案制作当前单元……", progress, missingSlotIds, canRender: false,
  };
  const materialJob = waitingUnitMaterialJob(unit, project);
  if (materialJob) return {
    key: "materials", label: "待素材", message: materialJob.message || stateMessage || "请补充当前任务需要的素材。",
    progress, missingSlotIds, canRender: true, action: "supplement_materials",
  };
  if (unit?.directWorkflow?.error) return { key: "blocked", label: "待选技能", message: unit.directWorkflow.error, progress: 0, missingSlotIds, canRender: false };
  const sceneJob = unitProductionJobs(unit).find(job => job.exists && atomicJobStatus(job) === "awaiting_scene_review");
  if (sceneJob) return { key: "ready", label: "待调整单元动画", message: sceneJob.message, progress, missingSlotIds, canRender: true, action: "edit_scene" };
  const keyframeJob = unitProductionJobs(unit).find((job) => job.exists && atomicJobStatus(job) === "awaiting_keyframe_review");
  if (keyframeJob) return {
    key: "ready", label: "待确认关键帧", message: keyframeJob.message, progress, missingSlotIds,
    canRender: true, action: "review_keyframes",
  };
  const clarificationJob = unitProductionJobs(unit).find((job) => job.exists && atomicJobStatus(job) === "waiting_user_input");
  if (clarificationJob) return {
    key: "ready", label: "等待你回答", message: clarificationJob.message, progress, missingSlotIds, canRender: false,
  };
  const acceptanceJob = unitAcceptanceJob(unit, project);
  if (acceptanceJob) {
    const retry = unitJobNeedsCleanup(acceptanceJob);
    return { key: "review", label: retry ? "待清理" : "待验收", progress: 100, missingSlotIds: [],
      message: retry ? "成片已验收，请完成归档并清理制作过程文件。"
        : "查看成片后确认验收；将保留成片、原始素材、最终工程代码和所用技能，删除过程文件。",
      canRender: atomicCurrentPlayableVideos(acceptanceJob).length === 1,
      action: "accept_output", job: acceptanceJob };
  }
  if (unit?.directWorkflow?.direct && unit.directWorkflow.ready) {
    const plans = unit.skillBinding?.renderJobs || [];
    if (unit.directWorkflow.projectCanvasChanged || plans.length !== 1 || plans[0]?.primarySkill?.id !== unit.directWorkflow.skillId) {
      return { key: "ready", label: "待制作",
        message: unit.directWorkflow.free ? "根据本单元的文稿、已保存的理解和素材生成视频。" : "当前技能与画布已更新",
        progress: 0, missingSlotIds: [], canRender: true };
    }
    const jobs = unitProductionJobs(unit).filter((job) => job.exists);
    const views = jobs.map(atomicStatusView);
    if (views.some((view) => view.active)) return { key: "running", label: "制作中", message: stateMessage, progress, missingSlotIds: [], canRender: false };
    if (isCompleted) return { key: "completed", label: status === "awaiting_user_review" ? "待验收" : "已完成", message: stateMessage, progress: 100, missingSlotIds: [], canRender: true, action: "view_outputs" };
    if (isWaitingForMaterials || missingSlotIds.length || status === "materials_uploaded") return {
      key: "materials", label: "待素材", message: stateMessage || "请补充当前任务需要的素材。",
      progress, missingSlotIds, canRender: true, action: "supplement_materials",
    };
    if (jobs.length && views.some((view) => view.resumable)) return { key: "ready", label: "可继续", message: stateMessage, progress, missingSlotIds: [], canRender: true, action: "resume" };
    return { key: "ready", label: "待制作", message: unit.directWorkflow.title, progress: 0, missingSlotIds: [], canRender: true };
  }
  if (canvasSkillPreferencesChanged) return {
    key: "blocked",
    label: "画布技能已修改",
    message: "画布技能已修改，请选择当前单元使用的原子技能。",
    progress: 0,
    missingSlotIds,
    canRender: false,
  };
  if (isCompleted) return {
    key: "completed", label: status === "awaiting_user_review" ? "待验收" : "已完成", message: stateMessage || "当前单元的候选视频已经生成；可以预览并继续在原制作对话中优化。", progress: 100, missingSlotIds: [], canRender: true, action: "view_outputs",
  };
  if (isExplicitlyBlocked || !branchRoutingExists || !skillBindingExists || !collaborationCanvasExists || !collaborationCanvasValid || skillBindingError) {
    const canvasMessage = collaborationCanvasExists && !collaborationCanvasValid
      ? `共建画布无法安全读取：${unit?.collaborationCanvasError || "文件内容无效"}`
      : !collaborationCanvasExists
        ? "请选择当前单元使用的原子技能。"
        : "";
    return { key: "blocked", label: "待选技能", message: skillBindingError || canvasMessage || "请选择当前单元使用的原子技能。", progress: 0, missingSlotIds, canRender: false };
  }
  if (isFailed) return {
    key: "failed", label: "失败", message: stateMessage || "动画制作失败；可以查看错误后重新制作。", progress, missingSlotIds, canRender: true,
  };
  if (status === "materials_uploaded") {
    return { key: "materials", label: "待素材复核", message: "刚需素材已导入，可以确认复核并继续制作。",
      progress: 0, missingSlotIds: [], canRender: true, action: "supplement_materials" };
  }
  if (isWaitingForMaterials || missingSlotIds.length) return {
    key: "materials", label: "待素材", message: stateMessage || (missingSlotIds.length ? `还需补齐 ${missingSlotIds.length} 个刚需素材槽位：${missingSlotIds.join("、")}` : "动画规划已经生成，请先补齐其中列出的刚需素材。"),
    progress: 0, missingSlotIds, canRender: true, action: "supplement_materials",
  };
  if (status === "partial") return {
    key: "ready", label: "分任务待处理", message: stateMessage || "部分独立视频已完成，另一些需要继续；点击后只会推进尚未完成的任务。", progress, missingSlotIds: [], canRender: true,
  };
  if (status === "waiting") return {
    key: "ready", label: "等待恢复", message: stateMessage || "独立任务现场已经保留；点击后会继续原来的制作任务。", progress, missingSlotIds: [], canRender: true,
  };
  return { key: "ready", label: "待制作", message: stateMessage || "动画分析、程序级技能绑定和刚需素材预检已经完成；点击一次会直接启动这个单元的全部独立渲染任务。", progress: 0, missingSlotIds: [], canRender: true };
}

function renderHeader(project) {
  $("#projectSubtitle").textContent = `${project.name}项目 · ${state.source === "workspace" ? "本地实时读取" : "开发快照"} · ${state.workspaceRoot ?? "备用项目数据"}`;
  $("#unitCount").textContent = project.totalUnits;
  $("#wordCount").textContent = Number(project.totalCharacters).toLocaleString("zh-CN");
  $("#durationCount").textContent = project.totalDurationLabel;
}

function renderEmptyWorkbench(project = null) {
  $("#unitSkillCard").hidden = true;
  const hasProject = Boolean(project);
  const sourceLabel = state.source === "workspace" ? "本地实时读取" : "开发快照";
  $("#projectSubtitle").textContent = hasProject
    ? `${project.name}项目 · 当前项目暂无单元 · ${sourceLabel} · ${state.workspaceRoot ?? "备用项目数据"}`
    : `当前没有项目 · ${sourceLabel} · ${state.workspaceRoot ?? "备用项目数据"}`;
  $("#unitCount").textContent = String(project?.totalUnits ?? 0);
  $("#wordCount").textContent = Number(project?.totalCharacters || 0).toLocaleString("zh-CN");
  $("#durationCount").textContent = project?.totalDurationLabel || "00:00";
  if (hasProject) renderProjects(project);
  else $("#projectList").innerHTML = '<div class="no-projects">暂无项目<br><small>点击左下角“添加”导入口播文稿</small></div>';
  $("#currentTime").textContent = "00:00.0 - 00:00.0";
  $("#currentDuration").textContent = "0.0 秒";
  $("#currentChars").textContent = "0 字";
  $("#currentNumber").textContent = "--";
  $("#currentTitle").textContent = hasProject ? `${project.name}：暂无单元` : "暂无项目";
  $("#currentSummary").textContent = hasProject
    ? "这个项目目录已经读取，但项目清单里还没有口播单元；你仍可在左侧切换其他项目。"
    : "添加口播文稿后，拆分结果会立即显示在这里。";
  $("#narrationText").textContent = "";
  $("#narrationCount").textContent = "0 字";
  $("#unitRenderStateBadge").textContent = "待选技能";
  $("#unitRenderStateBadge").className = "unit-render-state state-blocked";
  $("#unitRenderStatus").textContent = hasProject ? "当前项目没有可制作的单元。" : "当前没有可制作的单元。";
  $("#unitRenderProgress").hidden = true;
  $("#unitRenderRuntime").hidden = true;
  $("#runUnitRenderBtn").disabled = true;
  $("#unitRenderJobs").innerHTML = "";
  renderProjectGuidanceCanvasCard(project);
  $("#resultReadState").textContent = hasProject ? "当前项目暂无单元" : "暂无项目";
  renderStableMediaRegion(
    $("#previewBody"),
    mediaRegionSignature("project-preview", [hasProject ? project.id : "none", "empty"]),
    `<div class="preview-empty-copy">
      <div class="preview-empty-icon">MAT</div>
      <strong>${hasProject ? "当前项目还没有可预览的单元。" : "当前没有可预览的项目。"}</strong>
      <p>${hasProject ? "可以从左侧切换到已有单元的项目，或为当前项目导入口播文稿。" : "添加并拆分口播文稿后，对应素材与输出结果会显示在这里。"}</p>
    </div>`,
  );
  $("#timelineCurrent").textContent = hasProject ? `${project.name} · 暂无单元` : "当前没有项目";
  $("#timelineList").innerHTML = `<div class="timeline-no-results">${hasProject ? "当前项目暂无口播单元" : "暂无口播单元"}</div>`;
  $("#searchInput").disabled = true;
  $("#locateCurrentBtn").disabled = true;
  renderCodexChat();
}

function renderProjects(project) {
  $("#projectList").innerHTML = state.projects
    .map(
      (item) => `
        <div class="project-card ${item.id === project.id ? "active" : ""}">
          <button class="project-select" type="button" data-project-id="${escapeHtml(item.id)}">
            <strong>${escapeHtml(item.name)}项目</strong>
          </button>
          <button class="project-delete" type="button" data-delete-project-id="${escapeHtml(item.id)}" aria-label="删除${escapeHtml(item.name)}项目" title="移到回收站">删除</button>
        </div>`,
    )
    .join("");

  $$("[data-project-id]").forEach((button) => {
    button.addEventListener("click", () => {
      const next = state.projects.find((item) => item.id === button.dataset.projectId);
      if (!next) return;
      if (next.summaryOnly) {
        refreshProjects(next.id, "", { initial: true }).then(() => {
          if (state.projectId === next.id) return selectSharedDocumentForProject();
        }).catch(error => showToast(error.message));
        return;
      }
      state.projectId = next.id;
      state.unitId = next.units[Math.min(4, next.units.length - 1)]?.id ?? next.units[0]?.id ?? "";
      state.search = "";
      $("#searchInput").value = "";
      renderAll();
      selectSharedDocumentForProject(next).catch((error) => showToast(`同步当前文稿失败：${error.message}`));
    });
  });
  $$("[data-delete-project-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      const projectId = button.dataset.deleteProjectId;
      button.disabled = true;
      const result = await api.trashProject(projectId);
      if (!result.ok) {
        button.disabled = false;
        showToast(result.error);
        return;
      }
      if (result.canceled) {
        button.disabled = false;
        return;
      }
      try {
        await refreshProjects();
        const message = result.deletionMode === "trash_manuscript_clean_production"
          ? `项目“${result.deletedProjectName}”的文稿已移入回收站，所有制作文件与渲染视频已彻底清理干净`
          : `项目“${result.deletedProjectName}”及其全部制作文件与渲染视频已彻底删除干净`;
        showToast(message);
      } catch (error) {
        showToast(`项目已删除；刷新失败：${error.message}`);
      }
    });
  });
}

function filteredUnits(project) {
  const keyword = state.search.trim().toLowerCase();
  return project.units.filter((unit) => !keyword || `${unit.id} ${unit.title} ${unit.topic} ${unit.narration}`.toLowerCase().includes(keyword));
}

function selectUnit(unitId, scrollTimeline = true) {
  const changed = state.unitId !== unitId;
  state.unitId = unitId;
  if (changed) state.previewMode = "skills";
  renderUnitsAndCurrent();
  renderCodexChat();
  if (scrollTimeline) locateCurrent();
}

function renderCurrent(project, unit) {
  $("#currentTime").textContent = `${preciseTime(unit.start)} - ${preciseTime(unit.end)}`;
  $("#currentDuration").textContent = `约 ${unit.durationSeconds.toFixed(1)} 秒`;
  $("#currentChars").textContent = `${unit.characterCount} 字`;
  $("#currentNumber").textContent = padUnit(unit.order);
  $("#currentTitle").textContent = unit.title;
  $("#currentSummary").textContent = firstSentence(unit.narration);
  $("#narrationText").textContent = unit.narration;
  const longUnitEvidenceThreshold = Number(project?.segmentationGate?.longUnitEvidenceThresholdNonWhitespaceCharacters || 0);
  $("#narrationCount").textContent = longUnitEvidenceThreshold > 0 && unit.characterCount > longUnitEvidenceThreshold
    ? `${unit.characterCount} 字 · 已通过完整逻辑链举证`
    : `${unit.characterCount} 字`;
  $("#timelineCurrent").innerHTML = `口播时间线 当前选中片段：<strong>${escapeHtml(unit.id)} ${escapeHtml(unit.title)}</strong>`;

  renderUnitRender(unit, project);
  renderUnitProduction(unit, project);
  renderProjectGuidanceCanvasCard(project);
  renderPreview(unit);
  renderTimeline(project, unit);
}

function isRunningUnitJob(job) {
  return Boolean(job?.taskInstanceId && job.renderJobId &&
    (atomicStatusView(job).active || job.worker?.alive || job.worker?.ownedProcessAlive));
}

function runningUnitJob(unit, project) {
  const selected = currentUnitRenderJob(unit, project);
  return isRunningUnitJob(selected) ? selected :
    [...unitProductionJobs(unit), ...(unit?.production?.previousJobs || [])].find(isRunningUnitJob);
}

async function stopStudioOperation(fromChat) {
  const project = currentProject();
  const unit = currentUnit();
  const key = unitRenderJobSelectionKey(project, unit);
  const chatKey = currentChatKey();
  const plan = state.unitAnimationPlanRuns.get(key);
  const active = fromChat
    ? (state.chatOperation?.key === chatKey ? state.chatOperation : state.renderStarts.get(key))
    : plan && !plan.error ? plan : state.renderStarts.get(key);
  const job = fromChat ? currentUnitRenderJob(unit, project) : runningUnitJob(unit, project);
  if (fromChat || active?.key === chatKey || job === currentUnitRenderJob(unit, project)) {
    restoreChatDraft(chatKey, currentChatConversation().pending?.splice(0) || []);
  }
  if (active) {
    if (active.stopping) return;
    active.stopping = true;
    renderUnitsAndCurrent();
    renderCodexChat();
    if (!active.sent || active.job) return;
    try {
      const result = await api.stopAssistantOperation(active.operationId);
      if (!result?.ok && !result?.finished) throw new Error(result?.error || "停止请求失败");
    } catch (error) {
      active.stopping = false;
      showToast(error.message);
      renderUnitsAndCurrent();
      renderCodexChat();
    }
  } else if (isRunningUnitJob(job)) {
    await controlUnitProduction("stop", { projectId: project.id, unitId: unit.id,
      renderJobId: job.renderJobId, taskInstanceId: job.taskInstanceId });
  } else renderCodexChat();
}

function renderUnitRender(unit, project = currentProject()) {
  const card = $("#unitRenderCard");
  const view = unitRenderView(unit, project);
  card.className = `unit-render-card state-${view.key}`;
  $("#unitRenderStateBadge").className = `unit-render-state state-${view.key}`;
  $("#unitRenderStateBadge").textContent = view.label;
  $("#unitRenderStatus").textContent = view.message;

  const progress = $("#unitRenderProgress");
  progress.hidden = view.key !== "running" && view.progress <= 0;
  progress.setAttribute("aria-valuenow", String(view.progress));
  progress.setAttribute("aria-valuetext", `${view.label}，${view.progress}%`);
  $("#unitRenderProgressBar").style.width = `${view.progress}%`;

  const runButton = $("#runUnitRenderBtn");
  runButton.disabled = !view.canRender || state.uploadBusy || unitPreparationIsBusy(project?.id, unit?.id)
    || state.unitProductionBusy.has(`${project?.id}/${unit?.id}`);
  runButton.textContent = view.key === "running"
    ? `${view.progress ? `${view.progress}% ` : ""}制作中……`
    : view.key === "completed"
      ? "查看输出结果"
      : view.key === "failed"
        ? "重试制作动画"
        : view.key === "materials"
          ? "先补齐素材"
          : view.key === "blocked"
            ? "请先选择技能"
            : "分析并制作动画";
  if (view.action === "edit_scene") runButton.textContent = "编辑单元动画";
  if (view.action === "review_keyframes") runButton.textContent = "查看关键帧";
  if (view.action === "accept_output") {
    const accepting = state.unitAcceptingRenderJobs.has(`${project.id}/${unit.id}/${view.job.renderJobId}`);
    runButton.textContent = accepting ? "正在归档并清理…" : unitJobNeedsCleanup(view.job) ? "保存代码并清理" : "确认验收";
    runButton.disabled ||= accepting;
  }
  if (unit?.animationPlan && (unit.animationPlan.status !== "confirmed" || unit.animationPlan.stale) && !["running", "completed", "materials", "review"].includes(view.key)) {
    runButton.textContent = unit.animationPlan.stale ? "重新理解动画方案" : "在右侧确认动画方案";
    $("#unitRenderStateBadge").textContent = unit.animationPlan.stale ? "方案需更新" : "待确认";
    $("#unitRenderStatus").textContent = unit.animationPlan.stale ? "原文、画布、素材或技能已变化，请重新理解后确认。" : "动画方案已显示在右侧。确认后将渲染关键帧。";
    progress.hidden = true;
  }
  if (view.action === "resume") runButton.textContent = view.label === "等待额度" ? "额度恢复后继续原任务" : "继续原任务";
  runButton.setAttribute("aria-label", `${unit?.id || "当前单元"}：${runButton.textContent}`);
  const planRun = state.unitAnimationPlanRuns.get(`${project?.id}/${unit?.id}`);
  if (planRun && view.action !== "accept_output" && !(planRun.error && ["running", "materials"].includes(view.key))) {
    $("#unitRenderStatus").textContent = planRun.message;
    $("#unitRenderStateBadge").textContent = planRun.error ? "分析失败" : "分析中";
    runButton.textContent = planRun.error ? "重试分析动画方案" : "正在分析动画方案……";
    runButton.disabled = view.key === "running" || !planRun.error;
    runButton.setAttribute("aria-label", `${unit?.id || "当前单元"}：${runButton.textContent}`);
    progress.hidden = true;
  }
  const unitKey = unitRenderJobSelectionKey(project, unit);
  const active = planRun && !planRun.error ? planRun : state.renderStarts.get(unitKey);
  const worker = runningUnitJob(unit, project);
  const stop = $("#stopUnitRenderBtn");
  stop.hidden = !active && !worker;
  runButton.hidden = !stop.hidden;
  stop.disabled = Boolean(active?.stopping || state.unitProductionBusy.has(unitKey) || atomicJobStatus(worker || {}) === "stopping");
  stop.textContent = stop.disabled ? "正在停止…" : active && active === planRun ? "停止分析" : "停止制作";
  const runtime = $("#unitRenderRuntime");
  const runtimeJobs = [...unitProductionJobs(unit), ...(unit?.production?.previousJobs || []).map((job) => ({ ...job, exists: true }))];
  const runtimeJob = runtimeJobs.find((job) => job.exists && (job.worker?.alive || job.worker?.ownedProcessAlive || atomicStatusView(job).active))
    || runtimeJobs.find((job) => job.exists && job.startedAt);
  runtime.hidden = !runtimeJob;
  if (runtimeJob) {
    const alive = Boolean(runtimeJob.worker?.alive || runtimeJob.worker?.ownedProcessAlive);
    const signal = runtimeJob.worker?.heartbeatAt || runtimeJob.lastSignalAt || runtimeJob.updatedAt;
    const startedAt = runtimeJob.startedAt || runtimeJob.worker?.startedAt;
    const endedAt = atomicStatusView(runtimeJob).active || alive ? "" : runtimeJob.completedAt || runtimeJob.updatedAt;
    const waitingQuota = atomicJobStatus(runtimeJob) === "waiting_quota";
    runtime.innerHTML = `<span class="${alive && !waitingQuota ? "runtime-online" : ""}">${waitingQuota ? "额度不足 · 制作已暂停" : alive ? "后台进程在线" : atomicStatusView(runtimeJob).active ? "等待后台心跳" : "本轮进程已结束"}</span>
      <span>${escapeHtml(atomicPhaseLabel(runtimeJob.phase || runtimeJob.status))}</span>
      <span>${startedAt ? `已运行 ${escapeHtml(formatElapsed(startedAt, endedAt))}` : "等待开始计时"}</span>
      <span>${signal ? `最近更新 ${escapeHtml(relativeSignalTime(signal))}` : "等待首次更新"}</span>`;
    runtime.title = runtimeJob.worker?.pid ? `后台进程 ${runtimeJob.worker.pid}，心跳来自任务运行记录` : "运行信息来自当前单元的后台任务记录";
  }
  renderUnitRenderJobs(unit);
}

function renderUnitRenderJobs(unit) {
  const root = $("#unitRenderJobs");
  if (!root) return;
  const persisted = new Map(unitProductionJobs(unit).map((job) => [String(job.renderJobId || job.id || ""), job]));
  const planned = Array.isArray(unit?.skillBinding?.renderJobs) ? unit.skillBinding.renderJobs : [];
  const jobs = planned.length
    ? planned.map((plan) => ({
      ...plan,
      title: plan.primarySkill?.title || plan.title || plan.renderJobId,
      primarySkillTitle: plan.primarySkill?.title || "",
      status: "prepared",
      message: "程序绑定已就绪，尚未启动后台制作器。",
      ...(persisted.get(String(plan.renderJobId || "")) || {}),
    }))
    : [...persisted.values()];
  if (!jobs.length) {
    root.innerHTML = "";
    return;
  }
  const project = currentProject();
  const selected = currentUnitRenderJob(unit, project);
  const selectedId = String(selected?.renderJobId || selected?.id || "");
  root.innerHTML = jobs.map((job) => {
    const id = String(job.renderJobId || job.id || "");
    const rawStatus = normalizedRenderStatus(job.status || job.state?.status || "prepared");
    const view = rawStatus === "prepared"
      ? { key: "prepared", label: "已准备" }
      : atomicStatusView(job);
    const acceptanceKey = `${project?.id || ""}/${unit?.id || ""}/${id}`;
    const accepting = state.unitAcceptingRenderJobs.has(acceptanceKey);
    const playableCandidates = atomicCurrentPlayableVideos(job);
    const formalOutput = job.formalAcceptedOutput || null;
    const needsArchiveRecovery = ATOMIC_COMPLETED_STATUSES.has(rawStatus)
      && job.completion?.userAcceptance?.status === "accepted"
      && !formalOutput?.path;
    const needsCleanup = unitJobNeedsCleanup(job);
    const canAccept = (ATOMIC_USER_REVIEW_STATUSES.has(rawStatus) || needsArchiveRecovery || needsCleanup)
      && playableCandidates.length === 1
      && Boolean(job.taskInstanceId);
    const candidateVideoPath = canAccept ? atomicFirstString(playableCandidates[0]?.path) : "";
    const message = String(job.message || job.state?.message || (view.key === "review" ? "候选视频已生成，等待你查看。" : "独立任务状态已同步。"));
    return `<article class="unit-render-job ${id === selectedId ? "active" : ""}" data-unit-render-job-card="${escapeHtml(id)}" tabindex="0" aria-label="${escapeHtml(job.title || id)}，选择此任务对话">
      <div class="unit-render-job-copy">
        <div class="unit-render-job-heading"><span class="unit-render-job-badge ${escapeHtml(view.key)}">${escapeHtml(view.label)}</span><strong>${escapeHtml(job.title || job.primarySkillTitle || id)}</strong></div>
        <p>${escapeHtml(message)}</p>
      </div>
      <div class="unit-render-job-actions">
        ${job.exists && job.projectRoot && !job.archived ? `<button type="button" data-open-unit-job="${escapeHtml(job.projectRoot)}">打开任务</button>` : ""}
        ${canAccept ? `<button type="button" data-accept-unit-job="${escapeHtml(id)}" data-task-instance-id="${escapeHtml(job.taskInstanceId)}" data-candidate-video-path="${escapeHtml(candidateVideoPath)}" ${accepting ? "disabled" : ""}>${accepting ? "正在归档并清理…" : needsCleanup ? "保存代码并清理" : needsArchiveRecovery ? "补全正式归档" : "确认验收"}</button>` : ""}
        ${formalOutput?.path ? `<button type="button" data-open-formal-unit-output="${escapeHtml(formalOutput.path)}">打开正式成片</button>` : ""}
      </div>
    </article>`;
  }).join("");
  root.querySelectorAll("[data-unit-render-job-card]").forEach((card) => {
    const selectTask = () => {
      const key = unitRenderJobSelectionKey(project, unit);
      if (key) state.selectedRenderJobByUnit.set(key, card.dataset.unitRenderJobCard || "");
      renderUnitRender(unit, project);
      renderUnitProduction(unit, project);
      renderCodexChat();
      window.Studio?.app?.renderSkillHead?.();
    };
    card.addEventListener("click", (event) => {
      if (!event.target.closest("button, a, input, textarea, video")) selectTask();
    });
    card.addEventListener("keydown", (event) => {
      if (event.target !== card || !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      selectTask();
    });
  });
  root.querySelectorAll("[data-open-unit-job]").forEach((button) => button.addEventListener("click", () => api.openPath(button.dataset.openUnitJob)));
  root.querySelectorAll("[data-open-formal-unit-output]").forEach((button) => button.addEventListener("click", () => api.openPath(button.dataset.openFormalUnitOutput)));
  root.querySelectorAll("[data-accept-unit-job]").forEach((button) => button.addEventListener("click", () => acceptUnitRenderJob({
    renderJobId: button.dataset.acceptUnitJob,
    taskInstanceId: button.dataset.taskInstanceId,
    candidateVideoPath: button.dataset.candidateVideoPath,
  })));
}

async function acceptUnitRenderJob({ renderJobId, taskInstanceId, candidateVideoPath,
  projectId = currentProject()?.id, unitId = currentUnit()?.id }) {
  const project = state.projects.find((item) => item.id === projectId);
  const unit = project?.units.find((item) => item.id === unitId);
  if (!project || !unit || !renderJobId) return;
  const key = `${project.id}/${unit.id}/${renderJobId}`;
  if (state.unitAcceptingRenderJobs.has(key)) return;
  state.unitAcceptingRenderJobs.add(key);
  if (currentProject()?.id === project.id && currentUnit()?.id === unit.id) renderUnitRender(unit, project);
  window.Studio?.app?.renderSkillHead?.();
  const releasedVideos = [];
  let accepted = false;
  try {
    // Release the candidate file before Windows moves its task directory.
    if (window.Studio?.S?.active) window.Studio.view?.stopAllMedia?.();
    const candidateUrl = atomicPathToPreviewUrl(candidateVideoPath);
    for (const video of document.querySelectorAll("video")) {
      if (candidateUrl && (video.currentSrc || video.src).split("?")[0] === candidateUrl) {
        releasedVideos.push({ video, src: video.getAttribute("src"), time: video.currentTime });
        video.pause(); video.removeAttribute("src"); video.load();
      }
    }
    const result = await api.acceptUnitRenderJob({
      projectId: project.id,
      unitId: unit.id,
      renderJobId,
      taskInstanceId,
      candidateVideoPath,
    });
    if (!result?.ok) throw new Error(result?.error || "无法确认这个独立视频");
    accepted = true;
    // Keep the confirmed result usable even if the following snapshot refresh fails.
    const acceptedOutput = result.archivedOutput;
    if (acceptedOutput?.path) {
      const job = unitProductionJobs(unit).find((item) => item.renderJobId === renderJobId);
      if (job) {
        const acceptedGate = { ...(job.reviewGate || job.state?.reviewGate), status: "accepted", candidateVideoPath: acceptedOutput.path };
        job.status = "completed";
        job.archived = !result.cleanupPending;
        job.formalAcceptedOutput = acceptedOutput;
        if (!result.cleanupPending) {
          job.outputs = [acceptedOutput];
          if (job.reviewGate) job.reviewGate = acceptedGate;
        }
        job.completion = { ...job.completion, awaitingUserReview: false, acceptedVideo: acceptedOutput,
          userAcceptance: { ...job.completion?.userAcceptance, status: "accepted" } };
        job.state = { ...job.state, status: "completed", completion: job.completion,
          ...(!result.cleanupPending ? { reviewGate: acceptedGate } : {}),
          artifactCleanup: { status: result.cleanupPending ? "pending" : "completed" } };
      }
      unit.outputs = [acceptedOutput, ...flattenFileItems(unit.outputs).filter((file) => file.path !== acceptedOutput.path)];
      if (unitProductionJobs(unit).every((item) => ATOMIC_COMPLETED_STATUSES.has(atomicJobStatus(item)))) {
        unit.renderState = { ...unit.renderState, status: "completed", progress: 100 };
      }
    }
    let refreshError = "";
    try { await refreshProjectsPreservingSelection(); }
    catch (error) { refreshError = error.message || "请重新打开此单元"; }
    state.previewMode = "outputs";
    renderPreview(currentUnit());
    showToast(result.cleanupPending ? `成片已验收，过程清理尚未完成：${result.cleanupError || "请点击重试"}`
      : refreshError ? `成片已验收并完成清理，界面刷新失败：${refreshError}，请重新打开此单元`
      : "已确认验收，成片与复用资料已保存，过程文件已清理");
  } catch (error) {
    if (!accepted) {
      for (const { video, src, time } of releasedVideos) {
        if (!video.isConnected || video.hasAttribute("src") || !src) continue;
        video.setAttribute("src", src);
        video.load();
        if (Number.isFinite(time) && time > 0) { try { video.currentTime = time; } catch {} }
      }
      window.Studio?.view?.requestFrame?.();
    }
    showToast(`确认失败：${error.message}`);
  } finally {
    state.unitAcceptingRenderJobs.delete(key);
    const latest = currentUnit();
    if (latest) renderUnitRender(latest, currentProject());
    window.Studio?.app?.renderSkillHead?.();
  }
}

function slotTypeLabel(slot) {
  const type = String(slot?.type || "").toLowerCase();
  if (/video|视频/.test(type)) return "视频";
  if (/image|photo|图片|图像/.test(type)) return "图片";
  if (/audio|sound|音频|声音/.test(type)) return "音频";
  if (/document|text|文档|文字/.test(type)) return "文档";
  if (slotIsDecoration(slot)) return "装饰";
  return type ? String(slot.type) : "素材";
}

function acceptedExtensions(slot) {
  const raw = slot?.accepted_extensions ?? slot?.acceptedFormats ?? slot?.acceptedExtensions;
  if (Array.isArray(raw)) return raw.map(String).map((item) => item.trim()).filter(Boolean);
  return String(raw || "").split(/[，,;；\s]+/).map((item) => item.trim()).filter(Boolean);
}

function guidanceCanvasClone(canvas) {
  return JSON.parse(JSON.stringify(canvas || { nodes: [], edges: [] }));
}

function guidanceCanvasId() {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function guidanceCanvasState() {
  return state.guidanceCanvas;
}

function guidanceSelectedNode() {
  const canvasState = guidanceCanvasState();
  return canvasState.canvas.nodes.find((node) => node.id === canvasState.selectedNodeId) || null;
}

function guidanceSelectedEdge() {
  const canvasState = guidanceCanvasState();
  return canvasState.canvas.edges.find((edge) => edge.id === canvasState.selectedEdgeId) || null;
}

function guidanceProtectedNodeKind(node, project = currentProject()) {
  if (!node || node.type !== "text" || !project) return "";
  const text = String(node.text || "").replace(/\r\n?/g, "\n").trim();
  if ((project.units || []).some((unit) => String(unit.id || "").trim() === text)) return "unit";
  if ((project.units || []).some((unit) => String(unit.narration || "").replace(/\r\n?/g, "\n").trim() === text)) return "narration";
  return "";
}

function renderProjectGuidanceCanvasCard(project = currentProject()) {
  const card = document.querySelector(".guidance-canvas-card");
  const button = $("#openGuidanceCanvasBtn");
  if (!button) return;
  const unit = project?.units?.find((entry) => entry.id === state.unitId) || null;
  const badge = $("#guidanceCanvasBadge");
  const summary = $("#guidanceCanvasCardSummary");
  const meta = $("#guidanceCanvasCardMeta");
  button.disabled = !project || !unit || !state.workspaceRoot;
  card?.classList.remove("is-compact");
  summary.hidden = false;
  meta.hidden = false;
  badge.className = "";
  if (!project || !unit) {
    badge.textContent = project ? "等待单元" : "等待项目";
    summary.textContent = project ? "当前项目还没有可编辑的口播单元。" : "添加口播项目后，可以在这里建立单元动画指导画布。";
    meta.textContent = "每个单元使用自己唯一的画布文件";
    return;
  }
  if (unit.collaborationCanvasExists && !unit.collaborationCanvasValid) {
    badge.textContent = "需要修复";
    badge.className = "error";
    summary.textContent = unit.collaborationCanvasError || "画布文件无法安全读取，可以打开检查错误。";
    meta.textContent = unit.collaborationCanvasPath || `${unit.id} 动画指导画布`;
    return;
  }
  if (unit.collaborationCanvasExists) {
    badge.textContent = project.writerIntegration?.writerProjectId ? "已关联写作画布" : "已连接智能助手";
    badge.className = "ready";
    summary.hidden = true;
    meta.hidden = true;
    card?.classList.add("is-compact");
    return;
  }
  badge.textContent = "尚未建立";
  summary.textContent = "打开后会为当前单元建立全新的独立画布，再添加画面想法、参考素材和连接关系。";
  meta.textContent = `${unit.id} · 首次打开时创建，不与写作助手项目关联`;
}

function guidanceCanvasPushHistory() {
  const canvasState = guidanceCanvasState();
  canvasState.history.push(JSON.stringify(canvasState.canvas));
  if (canvasState.history.length > 80) canvasState.history.shift();
  canvasState.future = [];
}

function guidanceCanvasMarkDirty(message = "有未保存改动") {
  const canvasState = guidanceCanvasState();
  canvasState.dirty = true;
  canvasState.message = message;
  renderGuidanceCanvasStatus();
}

function guidanceCanvasMutate(mutator, message) {
  const canvasState = guidanceCanvasState();
  guidanceCanvasPushHistory();
  mutator(canvasState.canvas);
  guidanceCanvasMarkDirty(message);
  renderGuidanceCanvas();
}

function guidanceCanvasUndo() {
  const canvasState = guidanceCanvasState();
  const previous = canvasState.history.pop();
  if (!previous) return;
  canvasState.future.push(JSON.stringify(canvasState.canvas));
  canvasState.canvas = JSON.parse(previous);
  if (!canvasState.canvas.nodes.some((node) => node.id === canvasState.selectedNodeId)) canvasState.selectedNodeId = "";
  if (!canvasState.canvas.edges.some((edge) => edge.id === canvasState.selectedEdgeId)) canvasState.selectedEdgeId = "";
  guidanceCanvasMarkDirty("已撤销，尚未保存");
  renderGuidanceCanvas();
}

function guidanceCanvasRedo() {
  const canvasState = guidanceCanvasState();
  const next = canvasState.future.pop();
  if (!next) return;
  canvasState.history.push(JSON.stringify(canvasState.canvas));
  canvasState.canvas = JSON.parse(next);
  guidanceCanvasMarkDirty("已重做，尚未保存");
  renderGuidanceCanvas();
}

function guidanceCanvasNodePoint(node, side) {
  if (side === "top") return { x: node.x + node.width / 2, y: node.y };
  if (side === "bottom") return { x: node.x + node.width / 2, y: node.y + node.height };
  if (side === "left") return { x: node.x, y: node.y + node.height / 2 };
  return { x: node.x + node.width, y: node.y + node.height / 2 };
}

function guidanceCanvasAutoSides(fromNode, toNode, edge) {
  if (edge.fromSide && edge.toSide) return { fromSide: edge.fromSide, toSide: edge.toSide };
  const fromCenter = { x: fromNode.x + fromNode.width / 2, y: fromNode.y + fromNode.height / 2 };
  const toCenter = { x: toNode.x + toNode.width / 2, y: toNode.y + toNode.height / 2 };
  if (Math.abs(toCenter.x - fromCenter.x) >= Math.abs(toCenter.y - fromCenter.y)) {
    return toCenter.x >= fromCenter.x
      ? { fromSide: edge.fromSide || "right", toSide: edge.toSide || "left" }
      : { fromSide: edge.fromSide || "left", toSide: edge.toSide || "right" };
  }
  return toCenter.y >= fromCenter.y
    ? { fromSide: edge.fromSide || "bottom", toSide: edge.toSide || "top" }
    : { fromSide: edge.fromSide || "top", toSide: edge.toSide || "bottom" };
}

function guidanceCanvasCurve(edge, nodeById) {
  const fromNode = nodeById.get(edge.fromNode);
  const toNode = nodeById.get(edge.toNode);
  if (!fromNode || !toNode) return null;
  const sides = guidanceCanvasAutoSides(fromNode, toNode, edge);
  const from = guidanceCanvasNodePoint(fromNode, sides.fromSide);
  const to = guidanceCanvasNodePoint(toNode, sides.toSide);
  const distance = Math.max(70, Math.min(240, Math.hypot(to.x - from.x, to.y - from.y) * 0.38));
  const vector = (point, side) => {
    if (side === "left") return { x: point.x - distance, y: point.y };
    if (side === "right") return { x: point.x + distance, y: point.y };
    if (side === "top") return { x: point.x, y: point.y - distance };
    return { x: point.x, y: point.y + distance };
  };
  const controlFrom = vector(from, sides.fromSide);
  const controlTo = vector(to, sides.toSide);
  return {
    d: `M ${from.x} ${from.y} C ${controlFrom.x} ${controlFrom.y}, ${controlTo.x} ${controlTo.y}, ${to.x} ${to.y}`,
    labelX: (from.x + to.x) / 2,
    labelY: (from.y + to.y) / 2 - 8,
  };
}

function guidanceCanvasColorClass(color) {
  return /^[1-6]$/.test(String(color || "")) ? ` color-${color}` : "";
}

function guidanceCanvasFileVisual(node) {
  const canvasState = guidanceCanvasState();
  const url = canvasState.previewUrls[node.id] || "";
  const extension = String(node.file || "").split(".").pop()?.toLowerCase() || "FILE";
  if (url && /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(node.file || "")) {
    return `<img src="${escapeHtml(url)}" alt="${escapeHtml(String(node.file || "").split(/[\\/]/).pop() || "画布图片")}" draggable="false" />`;
  }
  if (url && /\.(mp4|mov|webm|mkv|m4v)$/i.test(node.file || "")) {
    return `<video src="${escapeHtml(url)}" muted preload="metadata"></video><span class="guidance-node-play">▶</span>`;
  }
  return `<span class="guidance-node-file-type">${escapeHtml(extension.slice(0, 5).toUpperCase())}</span>`;
}

function renderGuidanceCanvasNodes() {
  const canvasState = guidanceCanvasState();
  const project = currentProject();
  const currentUnitId = currentUnit()?.id || "";
  $("#guidanceCanvasNodes").innerHTML = canvasState.canvas.nodes.map((node, index) => {
    const selected = node.id === canvasState.selectedNodeId;
    const source = node.id === canvasState.connectFromNodeId;
    const protectedKind = guidanceProtectedNodeKind(node, project);
    const currentAnchor = protectedKind === "unit" && String(node.text || "").trim() === currentUnitId;
    const className = `guidance-canvas-node type-${escapeHtml(node.type)}${guidanceCanvasColorClass(node.color)}${selected ? " selected" : ""}${source ? " connect-source" : ""}${currentAnchor ? " current-unit" : ""}${protectedKind ? " protected" : ""}`;
    let content = "";
    if (node.type === "text") content = `<div class="guidance-node-text">${escapeHtml(node.text || "")}</div>`;
    else if (node.type === "file") content = `<div class="guidance-node-media">${guidanceCanvasFileVisual(node)}</div><strong>${escapeHtml(String(node.file || "").split(/[\\/]/).pop() || "素材")}</strong>`;
    else if (node.type === "link") content = `<span class="guidance-node-link-mark">↗</span><strong>${escapeHtml(node.url || "网页链接")}</strong>`;
    else content = `<strong class="guidance-node-group-label">${escapeHtml(node.label || "分组")}</strong>`;
    return `<article class="${className}" data-guidance-node-id="${escapeHtml(node.id)}" tabindex="0" aria-label="${escapeHtml(protectedKind === "unit" ? `单元 ${node.text}` : node.type === "file" ? `素材 ${node.file}` : node.text || node.label || node.type)}">${content}<i class="guidance-node-port port-left"></i><i class="guidance-node-port port-right"></i></article>`;
  }).join("");
  [...$("#guidanceCanvasNodes").querySelectorAll("[data-guidance-node-id]")].forEach((element, index) => {
    const node = canvasState.canvas.nodes[index];
    if (!node) return;
    element.style.left = `${Number(node.x) || 0}px`;
    element.style.top = `${Number(node.y) || 0}px`;
    element.style.width = `${Math.max(40, Number(node.width) || 260)}px`;
    element.style.height = `${Math.max(40, Number(node.height) || 150)}px`;
    element.style.zIndex = String(node.type === "group" ? 0 : index + 2);
  });
  $("#guidanceCanvasEmpty").hidden = canvasState.loading || canvasState.canvas.nodes.length > 0;
}

function renderGuidanceCanvasEdges() {
  const canvasState = guidanceCanvasState();
  const nodeById = new Map(canvasState.canvas.nodes.map((node) => [node.id, node]));
  const edges = canvasState.canvas.edges.map((edge) => {
    const curve = guidanceCanvasCurve(edge, nodeById);
    if (!curve) return "";
    const selected = edge.id === canvasState.selectedEdgeId;
    const marker = edge.toEnd === "none" ? "" : ' marker-end="url(#guidanceCanvasArrow)"';
    return `<g class="guidance-canvas-edge${selected ? " selected" : ""}" data-guidance-edge-id="${escapeHtml(edge.id)}"><path class="guidance-edge-hit" d="${curve.d}"></path><path class="guidance-edge-line" d="${curve.d}"${marker}></path>${edge.label ? `<text x="${curve.labelX}" y="${curve.labelY}">${escapeHtml(edge.label)}</text>` : ""}</g>`;
  }).join("");
  $("#guidanceCanvasEdges").innerHTML = `<defs><marker id="guidanceCanvasArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"></path></marker></defs>${edges}`;
}

function renderGuidanceCanvasTransform() {
  const canvasState = guidanceCanvasState();
  $("#guidanceCanvasWorld").style.transform = `translate(${canvasState.panX}px, ${canvasState.panY}px) scale(${canvasState.zoom})`;
  $("#resetGuidanceCanvasZoomBtn").textContent = `${Math.round(canvasState.zoom * 100)}%`;
}

function renderGuidanceCanvasInspector() {
  const canvasState = guidanceCanvasState();
  const node = guidanceSelectedNode();
  const edge = guidanceSelectedEdge();
  const inspector = $("#guidanceCanvasInspector");
  $("#guidanceCanvasInspectorEmpty").hidden = Boolean(node || edge);
  inspector.hidden = !node && !edge;
  if (!node && !edge) return;
  const kind = $("#guidanceCanvasInspectorKind");
  const textField = $("#guidanceCanvasTextField");
  const edgeField = $("#guidanceCanvasEdgeField");
  const fileField = $("#guidanceCanvasFileField");
  const deleteButton = $("#deleteGuidanceSelectionBtn");
  textField.hidden = true;
  edgeField.hidden = true;
  fileField.hidden = true;
  deleteButton.disabled = false;
  if (edge) {
    kind.textContent = "节点连线";
    edgeField.hidden = false;
    if (document.activeElement !== $("#guidanceCanvasEdgeLabel")) $("#guidanceCanvasEdgeLabel").value = edge.label || "";
    return;
  }
  const protectedKind = guidanceProtectedNodeKind(node);
  deleteButton.disabled = Boolean(protectedKind);
  if (node.type === "text") {
    kind.textContent = protectedKind === "unit" ? "单元入口（锁定文字）" : protectedKind === "narration" ? "口播原文（锁定文字）" : "文字节点";
    textField.hidden = false;
    const input = $("#guidanceCanvasNodeText");
    input.disabled = Boolean(protectedKind);
    input.title = protectedKind ? "编号与口播原文用于让智能助手精确定位单元，请在文稿编辑器修改原文。" : "";
    if (document.activeElement !== input) input.value = node.text || "";
  } else if (node.type === "file") {
    kind.textContent = "项目素材";
    fileField.hidden = false;
    $("#guidanceCanvasFilePath").textContent = node.file || "";
    $("#guidanceCanvasFilePreview").innerHTML = guidanceCanvasFileVisual(node);
  } else if (node.type === "link") {
    kind.textContent = "网页链接";
    textField.hidden = false;
    const input = $("#guidanceCanvasNodeText");
    input.disabled = false;
    input.value = node.url || "";
  } else {
    kind.textContent = "画布分组";
    textField.hidden = false;
    const input = $("#guidanceCanvasNodeText");
    input.disabled = false;
    input.value = node.label || "";
  }
}

function renderGuidanceCanvasStatus() {
  const canvasState = guidanceCanvasState();
  const saveState = $("#guidanceCanvasSaveState");
  saveState.className = "";
  if (canvasState.loading) saveState.textContent = "正在读取画布…";
  else if (canvasState.saving) saveState.textContent = "正在保存画布…";
  else if (canvasState.importing) saveState.textContent = "正在把素材存入项目…";
  else if (canvasState.dirty) {
    saveState.textContent = canvasState.message || "有未保存改动";
    saveState.className = "dirty";
  } else {
    saveState.textContent = canvasState.message || "画布已保存";
    saveState.className = "saved";
  }
  $("#guidanceCanvasFileMeta").textContent = canvasState.canvasPath
    ? `${canvasState.canvas.nodes.length} 个节点 · ${canvasState.canvas.edges.length} 条连线 · ${canvasState.canvasPath}`
    : "画布尚未读取";
  $("#saveGuidanceCanvasBtn").disabled = canvasState.loading || canvasState.saving || canvasState.importing || !canvasState.dirty;
  $("#saveGuidanceCanvasBtn").textContent = canvasState.saving ? "正在保存…" : "保存画布";
  $("#openGuidanceCanvasFolderBtn").disabled = !canvasState.canvasPath || !canvasState.canvasSha256;
  $("#undoGuidanceCanvasBtn").disabled = !canvasState.history.length || canvasState.loading || canvasState.saving;
  $("#redoGuidanceCanvasBtn").disabled = !canvasState.future.length || canvasState.loading || canvasState.saving;
}

function renderGuidanceCanvasTools() {
  const canvasState = guidanceCanvasState();
  $("#guidanceCanvasViewport").dataset.tool = canvasState.spacePressed ? "pan" : canvasState.tool;
  const tools = [
    ["#guidanceSelectToolBtn", "select"],
    ["#guidancePanToolBtn", "pan"],
    ["#guidanceConnectToolBtn", "connect"],
  ];
  for (const [selector, tool] of tools) {
    const button = $(selector);
    const active = canvasState.tool === tool;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  const hint = $("#guidanceCanvasToolHint");
  hint.textContent = canvasState.tool === "connect"
    ? canvasState.connectFromNodeId ? "已选择起点；再点一个节点完成连线" : "依次点击两个节点建立关系"
    : canvasState.spacePressed || canvasState.tool === "pan" ? "拖动画布查看其他区域；松开空格恢复原工具" : "空格＋拖动平移；滚轮移动；Ctrl＋滚轮缩放；双击卡片编辑";
}

function renderGuidanceCanvas() {
  renderGuidanceCanvasNodes();
  renderGuidanceCanvasEdges();
  renderGuidanceCanvasTransform();
  renderGuidanceCanvasInspector();
  renderGuidanceCanvasTools();
  renderGuidanceCanvasStatus();
}

function setGuidanceCanvasTool(tool) {
  const canvasState = guidanceCanvasState();
  canvasState.tool = tool;
  if (tool !== "connect") canvasState.connectFromNodeId = "";
  renderGuidanceCanvas();
}

function guidanceCanvasWorldPoint(clientX, clientY) {
  const canvasState = guidanceCanvasState();
  const rect = $("#guidanceCanvasViewport").getBoundingClientRect();
  return {
    x: Math.round((clientX - rect.left - canvasState.panX) / canvasState.zoom),
    y: Math.round((clientY - rect.top - canvasState.panY) / canvasState.zoom),
  };
}

function guidanceCanvasViewportCenter() {
  const rect = $("#guidanceCanvasViewport").getBoundingClientRect();
  return guidanceCanvasWorldPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
}

function guidanceCanvasFitNodes(nodes, maxZoom = 1) {
  if (!nodes?.length) return;
  const rect = $("#guidanceCanvasViewport").getBoundingClientRect();
  const minX = Math.min(...nodes.map((node) => Number(node.x) || 0));
  const minY = Math.min(...nodes.map((node) => Number(node.y) || 0));
  const maxX = Math.max(...nodes.map((node) => (Number(node.x) || 0) + Math.max(40, Number(node.width) || 0)));
  const maxY = Math.max(...nodes.map((node) => (Number(node.y) || 0) + Math.max(40, Number(node.height) || 0)));
  const padding = 90;
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const zoom = Math.max(0.08, Math.min(maxZoom, (rect.width - padding * 2) / width, (rect.height - padding * 2) / height));
  const canvasState = guidanceCanvasState();
  canvasState.zoom = zoom;
  canvasState.panX = (rect.width - width * zoom) / 2 - minX * zoom;
  canvasState.panY = (rect.height - height * zoom) / 2 - minY * zoom;
  renderGuidanceCanvasTransform();
}

function fitGuidanceCanvas() {
  guidanceCanvasFitNodes(guidanceCanvasState().canvas.nodes, 1);
}

function locateGuidanceCanvasUnit() {
  const canvasState = guidanceCanvasState();
  const unitId = currentUnit()?.id;
  const anchor = canvasState.canvas.nodes.find((node) => node.type === "text" && String(node.text || "").trim() === unitId);
  if (!anchor) {
    showToast(`画布中还没有${unitId ? `编号为 ${unitId} 的单元` : "当前单元"}入口节点`);
    return false;
  }
  const nodeById = new Map(canvasState.canvas.nodes.map((node) => [node.id, node]));
  const selectedIds = new Set([anchor.id]);
  const queue = [anchor.id];
  while (queue.length && selectedIds.size < 80) {
    const nodeId = queue.shift();
    for (const edge of canvasState.canvas.edges) {
      const neighbor = edge.fromNode === nodeId ? edge.toNode : edge.toNode === nodeId ? edge.fromNode : "";
      if (!neighbor || selectedIds.has(neighbor)) continue;
      const candidate = nodeById.get(neighbor);
      if (!candidate) continue;
      const candidateText = candidate.type === "text" ? String(candidate.text || "").trim() : "";
      if (/^u\d{3,}$/i.test(candidateText) && candidate.id !== anchor.id) continue;
      selectedIds.add(neighbor);
      queue.push(neighbor);
    }
  }
  canvasState.selectedNodeId = anchor.id;
  canvasState.selectedEdgeId = "";
  guidanceCanvasFitNodes(canvasState.canvas.nodes.filter((node) => selectedIds.has(node.id)), 1.05);
  renderGuidanceCanvas();
  return true;
}

function guidanceCanvasZoomAt(factor, clientX, clientY) {
  const canvasState = guidanceCanvasState();
  const viewport = $("#guidanceCanvasViewport");
  const rect = viewport.getBoundingClientRect();
  const pointX = clientX ?? rect.left + rect.width / 2;
  const pointY = clientY ?? rect.top + rect.height / 2;
  const localX = pointX - rect.left;
  const localY = pointY - rect.top;
  const worldX = (localX - canvasState.panX) / canvasState.zoom;
  const worldY = (localY - canvasState.panY) / canvasState.zoom;
  const nextZoom = Math.max(0.08, Math.min(2.2, canvasState.zoom * factor));
  canvasState.panX = localX - worldX * nextZoom;
  canvasState.panY = localY - worldY * nextZoom;
  canvasState.zoom = nextZoom;
  renderGuidanceCanvasTransform();
}

async function openProjectGuidanceCanvas() {
  const project = currentProject();
  const unit = currentUnit();
  if (!project || !unit || !state.workspaceRoot || !api.loadProjectGuidanceCanvas) return;
  if (state.workspaceMode !== "studio") setWorkspaceMode("studio");
  const canvasState = guidanceCanvasState();
  canvasState.open = true;
  canvasState.spacePressed = false;
  canvasState.loading = true;
  canvasState.projectId = project.id;
  canvasState.unitId = unit.id;
  canvasState.writerLinked = false;
  canvasState.message = "";
  canvasState.selectedNodeId = "";
  canvasState.selectedEdgeId = "";
  canvasState.connectFromNodeId = "";
  canvasState.history = [];
  canvasState.future = [];
  $("#guidanceCanvasModalLayer").hidden = Boolean(window.editStudio?.canvasInline());
  $("#guidanceCanvasLoading").hidden = false;
  $("#guidanceCanvasLoading").textContent = "正在读取项目画布…";
  $("#guidanceCanvasTitle").textContent = `${project.name} · ${unit.id} 动画指导画布`;
  renderGuidanceCanvasStatus();
  try {
    const result = await api.loadProjectGuidanceCanvas({ projectId: project.id, unitId: unit.id });
    if (!result?.ok) throw new Error(result?.error || "画布读取失败");
    if (!canvasState.open || canvasState.projectId !== project.id) return;
    canvasState.canvas = guidanceCanvasClone(result.canvas);
    canvasState.canvasPath = result.canvasPath || "";
    canvasState.canvasSha256 = result.canvasSha256 || "";
    canvasState.writerLinked = result.writerLinked === true;
    canvasState.previewUrls = { ...(result.previewUrls || {}) };
    canvasState.dirty = !result.exists;
    canvasState.message = result.exists ? "已从磁盘读取" : "系统初始草稿 · 尚未保存";
    canvasState.panX = 0;
    canvasState.panY = 0;
    canvasState.zoom = 1;
    canvasState.loading = false;
    $("#guidanceCanvasLoading").hidden = true;
    renderGuidanceCanvas();
    requestAnimationFrame(() => {
      if (!locateGuidanceCanvasUnit()) fitGuidanceCanvas();
    });
  } catch (error) {
    canvasState.loading = false;
    canvasState.message = error.message;
    $("#guidanceCanvasLoading").hidden = false;
    $("#guidanceCanvasLoading").textContent = `无法读取画布：${error.message}`;
    renderGuidanceCanvasStatus();
  }
}

function releaseProjectGuidanceCanvas() {
  const canvasState = guidanceCanvasState();
  canvasState.open = false;
  canvasState.spacePressed = false;
  endGuidancePointer();
  canvasState.loading = false;
  $("#guidanceCanvasModalLayer").hidden = true;
}

function closeProjectGuidanceCanvas(force = false) {
  if (!force && guidanceCanvasState().dirty && !window.confirm("画布还有未保存改动，确定关闭吗？")) return;
  releaseProjectGuidanceCanvas();
  window.editStudio?.onCanvasClosed();
}

async function saveGuidanceCanvas() {
  const canvasState = guidanceCanvasState();
  if (!canvasState.open || canvasState.loading || canvasState.saving || !canvasState.dirty) return;
  canvasState.saving = true;
  canvasState.message = "正在保存项目画布";
  renderGuidanceCanvasStatus();
  try {
    const result = await api.saveProjectGuidanceCanvas({
      projectId: canvasState.projectId,
      unitId: canvasState.unitId,
      canvas: canvasState.canvas,
      expectedCanvasSha256: canvasState.canvasSha256,
    });
    if (!result?.ok) throw new Error(result?.error || "画布保存失败");
    canvasState.canvas = guidanceCanvasClone(result.canvas);
    canvasState.canvasPath = result.canvasPath || canvasState.canvasPath;
    canvasState.canvasSha256 = result.canvasSha256 || "";
    canvasState.previewUrls = { ...canvasState.previewUrls, ...(result.previewUrls || {}) };
    canvasState.dirty = false;
    canvasState.message = "已保存，后续智能助手会读取这版指导";
    showToast("项目动画指导画布已保存并接入智能助手");
    await refreshProjectsPreservingSelection({ locate: false });
  } catch (error) {
    canvasState.message = error.message;
    showToast(error.message);
  } finally {
    canvasState.saving = false;
    renderGuidanceCanvas();
  }
}

function guidanceCanvasIdeaSourceNode() {
  const selected = guidanceSelectedNode();
  if (!selected || guidanceProtectedNodeKind(selected) !== "unit") return selected;
  const project = currentProject();
  const unit = (project?.units || []).find((entry) => String(entry.id || "").trim() === String(selected.text || "").trim());
  if (!unit) return selected;
  const narration = String(unit.narration || "").replace(/\r\n?/g, "\n").trim();
  return guidanceCanvasState().canvas.nodes.find((node) => (
    node.type === "text"
    && String(node.text || "").replace(/\r\n?/g, "\n").trim() === narration
    && guidanceCanvasState().canvas.edges.some((edge) => (
      (edge.fromNode === selected.id && edge.toNode === node.id)
      || (edge.toNode === selected.id && edge.fromNode === node.id)
    ))
  )) || selected;
}

function guidanceCanvasFindOpenPosition(width, height, preferredX, preferredY) {
  const nodes = guidanceCanvasState().canvas.nodes;
  const gap = 45;
  const collides = (x, y) => nodes.some((node) => (
    x < node.x + node.width + gap
    && x + width + gap > node.x
    && y < node.y + node.height + gap
    && y + height + gap > node.y
  ));
  const offsets = [{ x: 0, y: 0 }];
  for (let ring = 1; ring <= 16; ring += 1) {
    offsets.push(
      { x: 0, y: ring * (height + 70) },
      { x: ring * (width + 90), y: 0 },
      { x: 0, y: -ring * (height + 70) },
      { x: -ring * (width + 90), y: 0 },
      { x: ring * (width + 90), y: ring * (height + 70) },
      { x: ring * (width + 90), y: -ring * (height + 70) },
    );
  }
  const result = offsets
    .map((offset) => ({ x: Math.round((preferredX + offset.x) / 10) * 10, y: Math.round((preferredY + offset.y) / 10) * 10 }))
    .find((candidate) => !collides(candidate.x, candidate.y));
  return result || { x: Math.round(preferredX / 10) * 10, y: Math.round(preferredY / 10) * 10 };
}

function addGuidanceTextNode(clientPoint = null) {
  const canvasState = guidanceCanvasState();
  if (canvasState.loading) return;
  const sourceNode = clientPoint ? null : guidanceCanvasIdeaSourceNode();
  const center = clientPoint ? guidanceCanvasWorldPoint(clientPoint.x, clientPoint.y) : guidanceCanvasViewportCenter();
  const position = guidanceCanvasFindOpenPosition(
    340,
    180,
    sourceNode ? sourceNode.x + sourceNode.width + 140 : center.x - 170,
    sourceNode ? sourceNode.y : center.y - 90,
  );
  const node = {
    id: guidanceCanvasId(),
    type: "text",
    text: "写下这句话对应的画面思路…",
    x: position.x,
    y: position.y,
    width: 340,
    height: 180,
    color: "2",
  };
  guidanceCanvasMutate((canvas) => {
    canvas.nodes.push(node);
    if (sourceNode) canvas.edges.push({
      id: guidanceCanvasId(),
      fromNode: sourceNode.id,
      fromSide: "right",
      toNode: node.id,
      toSide: "left",
      toEnd: "arrow",
    });
    canvasState.selectedNodeId = node.id;
    canvasState.selectedEdgeId = "";
  }, "已添加文字节点，尚未保存");
  requestAnimationFrame(() => {
    const input = $("#guidanceCanvasNodeText");
    input?.focus();
    input?.select();
  });
}

async function importGuidanceCanvasFiles(fileList, clientPoint = null) {
  const canvasState = guidanceCanvasState();
  const files = [...(fileList || [])];
  if (!files.length || canvasState.importing) return;
  const sourcePaths = files.map((file) => api.getDroppedFilePath(file)).filter(Boolean);
  if (sourcePaths.length !== files.length) {
    showToast("部分素材无法读取本地路径");
    return;
  }
  canvasState.importing = true;
  renderGuidanceCanvasStatus();
  try {
    const result = await api.importProjectGuidanceMedia({ projectId: canvasState.projectId, unitId: canvasState.unitId, sourcePaths });
    if (!result?.ok) throw new Error(result?.error || "素材存入失败");
    const sourceNode = guidanceSelectedNode();
    const center = clientPoint ? guidanceCanvasWorldPoint(clientPoint.x, clientPoint.y) : guidanceCanvasViewportCenter();
    const newNodes = [];
    for (let index = 0; index < result.imported.length; index += 1) {
      const entry = result.imported[index];
      const position = guidanceCanvasFindOpenPosition(
        380,
        260,
        (sourceNode ? sourceNode.x + sourceNode.width + 140 : center.x - 190) + (index % 3) * 440,
        (sourceNode ? sourceNode.y : center.y - 130) + Math.floor(index / 3) * 330,
      );
      const node = {
        id: guidanceCanvasId(),
        type: "file",
        file: entry.file,
        x: position.x,
        y: position.y,
        width: 380,
        height: 260,
        color: "5",
        _previewUrl: entry.previewUrl,
      };
      newNodes.push(node);
      // Reserve the position while locating the remaining files in this batch.
      canvasState.canvas.nodes.push(node);
    }
    canvasState.canvas.nodes.splice(canvasState.canvas.nodes.length - newNodes.length, newNodes.length);
    guidanceCanvasMutate((canvas) => {
      for (const node of newNodes) {
        const previewUrl = node._previewUrl;
        delete node._previewUrl;
        canvas.nodes.push(node);
        canvasState.previewUrls[node.id] = previewUrl;
        if (sourceNode) canvas.edges.push({
          id: guidanceCanvasId(),
          fromNode: sourceNode.id,
          fromSide: "right",
          toNode: node.id,
          toSide: "left",
          toEnd: "arrow",
          label: "画面参考素材",
        });
      }
      canvasState.selectedNodeId = newNodes.at(-1)?.id || "";
      canvasState.selectedEdgeId = "";
    }, `已存入 ${newNodes.length} 个素材，保存后供 AI 使用`);
    showToast(sourceNode ? "素材已存入并连接到选中节点" : "素材已存入画布；可用“连线”工具指定用途");
  } catch (error) {
    showToast(error.message);
  } finally {
    canvasState.importing = false;
    $("#guidanceCanvasFileInput").value = "";
    renderGuidanceCanvasStatus();
  }
}

function connectGuidanceCanvasNode(nodeId) {
  const canvasState = guidanceCanvasState();
  if (!canvasState.connectFromNodeId) {
    canvasState.connectFromNodeId = nodeId;
    canvasState.selectedNodeId = nodeId;
    canvasState.selectedEdgeId = "";
    renderGuidanceCanvas();
    return;
  }
  const fromNode = canvasState.connectFromNodeId;
  if (fromNode === nodeId) {
    canvasState.connectFromNodeId = "";
    renderGuidanceCanvas();
    return;
  }
  const existing = canvasState.canvas.edges.find((edge) => edge.fromNode === fromNode && edge.toNode === nodeId);
  if (existing) {
    canvasState.connectFromNodeId = "";
    canvasState.selectedNodeId = "";
    canvasState.selectedEdgeId = existing.id;
    renderGuidanceCanvas();
    showToast("这两个节点已经有一条连线");
    return;
  }
  const edge = { id: guidanceCanvasId(), fromNode, toNode: nodeId, toEnd: "arrow" };
  guidanceCanvasMutate((canvas) => {
    canvas.edges.push(edge);
    canvasState.connectFromNodeId = "";
    canvasState.selectedNodeId = "";
    canvasState.selectedEdgeId = edge.id;
  }, "已建立节点连线，尚未保存");
}

function deleteGuidanceCanvasSelection() {
  const canvasState = guidanceCanvasState();
  const node = guidanceSelectedNode();
  const edge = guidanceSelectedEdge();
  if (node && guidanceProtectedNodeKind(node)) {
    showToast("单元编号和精确口播原文是智能助手的定位入口，不能从指导画布删除");
    return;
  }
  if (!node && !edge) return;
  guidanceCanvasMutate((canvas) => {
    if (node) {
      canvas.nodes = canvas.nodes.filter((entry) => entry.id !== node.id);
      canvas.edges = canvas.edges.filter((entry) => entry.fromNode !== node.id && entry.toNode !== node.id);
      delete canvasState.previewUrls[node.id];
    } else {
      canvas.edges = canvas.edges.filter((entry) => entry.id !== edge.id);
    }
    canvasState.selectedNodeId = "";
    canvasState.selectedEdgeId = "";
  }, "已删除选中内容，尚未保存");
}

let guidancePointerDrag = null;
let guidanceTextEditCheckpoint = false;

function beginGuidanceNodeDrag(event, nodeId) {
  const canvasState = guidanceCanvasState();
  const node = canvasState.canvas.nodes.find((entry) => entry.id === nodeId);
  if (!node || canvasState.tool !== "select" || event.button !== 0) return;
  guidancePointerDrag = {
    type: "node",
    nodeId,
    startX: event.clientX,
    startY: event.clientY,
    nodeX: node.x,
    nodeY: node.y,
    historySaved: false,
  };
}

function beginGuidancePan(event) {
  const canvasState = guidanceCanvasState();
  if (event.button !== 0 && event.button !== 1) return;
  if (canvasState.tool !== "pan" && !canvasState.spacePressed && event.button !== 1) return;
  guidancePointerDrag = {
    type: "pan",
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    panX: canvasState.panX,
    panY: canvasState.panY,
  };
  $("#guidanceCanvasViewport").classList.add("is-panning");
}

function moveGuidancePointer(event) {
  const canvasState = guidanceCanvasState();
  if (!guidancePointerDrag) return;
  if (guidancePointerDrag.pointerId !== undefined && guidancePointerDrag.pointerId !== event.pointerId) return;
  if (guidancePointerDrag.type === "pan") {
    canvasState.panX = guidancePointerDrag.panX + event.clientX - guidancePointerDrag.startX;
    canvasState.panY = guidancePointerDrag.panY + event.clientY - guidancePointerDrag.startY;
    renderGuidanceCanvasTransform();
    return;
  }
  const node = canvasState.canvas.nodes.find((entry) => entry.id === guidancePointerDrag.nodeId);
  if (!node) return;
  const deltaX = (event.clientX - guidancePointerDrag.startX) / canvasState.zoom;
  const deltaY = (event.clientY - guidancePointerDrag.startY) / canvasState.zoom;
  if (!guidancePointerDrag.historySaved && Math.hypot(deltaX, deltaY) > 2) {
    guidanceCanvasPushHistory();
    guidancePointerDrag.historySaved = true;
  }
  if (!guidancePointerDrag.historySaved) return;
  node.x = Math.round((guidancePointerDrag.nodeX + deltaX) / 10) * 10;
  node.y = Math.round((guidancePointerDrag.nodeY + deltaY) / 10) * 10;
  guidanceCanvasMarkDirty("节点位置已调整，尚未保存");
  renderGuidanceCanvasNodes();
  renderGuidanceCanvasEdges();
}

function endGuidancePointer() {
  guidancePointerDrag = null;
  $("#guidanceCanvasViewport")?.classList.remove("is-panning");
}

function bindGuidanceCanvasControls() {
  $("#openGuidanceCanvasBtn").addEventListener("click", openProjectGuidanceCanvas);
  $("#closeGuidanceCanvasBtn").addEventListener("click", () => closeProjectGuidanceCanvas());
  $("#guidanceCanvasModalLayer").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeProjectGuidanceCanvas();
  });
  $("#guidanceSelectToolBtn").addEventListener("click", () => setGuidanceCanvasTool("select"));
  $("#guidancePanToolBtn").addEventListener("click", () => setGuidanceCanvasTool("pan"));
  $("#guidanceConnectToolBtn").addEventListener("click", () => setGuidanceCanvasTool("connect"));
  $("#addGuidanceTextBtn").addEventListener("click", () => addGuidanceTextNode());
  $("#addGuidanceImageBtn").addEventListener("click", () => {
    const input = $("#guidanceCanvasFileInput");
    input.value = "";
    input.click();
  });
  $("#guidanceCanvasFileInput").addEventListener("change", (event) => importGuidanceCanvasFiles(event.target.files));
  $("#undoGuidanceCanvasBtn").addEventListener("click", guidanceCanvasUndo);
  $("#redoGuidanceCanvasBtn").addEventListener("click", guidanceCanvasRedo);
  $("#fitGuidanceCanvasBtn").addEventListener("click", fitGuidanceCanvas);
  $("#locateGuidanceUnitBtn").addEventListener("click", locateGuidanceCanvasUnit);
  $("#zoomOutGuidanceCanvasBtn").addEventListener("click", () => guidanceCanvasZoomAt(0.82));
  $("#zoomInGuidanceCanvasBtn").addEventListener("click", () => guidanceCanvasZoomAt(1.22));
  $("#resetGuidanceCanvasZoomBtn").addEventListener("click", () => {
    const canvasState = guidanceCanvasState();
    const rect = $("#guidanceCanvasViewport").getBoundingClientRect();
    guidanceCanvasZoomAt(1 / canvasState.zoom, rect.left + rect.width / 2, rect.top + rect.height / 2);
  });
  $("#saveGuidanceCanvasBtn").addEventListener("click", saveGuidanceCanvas);
  $("#openGuidanceCanvasFolderBtn").addEventListener("click", async () => {
    const targetPath = guidanceCanvasState().canvasPath;
    if (!targetPath) return;
    const result = await api.showItemInFolder(targetPath);
    if (!result?.ok) showToast(result?.error || "无法打开画布所在位置");
  });
  $("#deleteGuidanceSelectionBtn").addEventListener("click", deleteGuidanceCanvasSelection);

  $("#guidanceCanvasNodes").addEventListener("pointerdown", (event) => {
    const element = event.target.closest("[data-guidance-node-id]");
    if (!element) return;
    event.preventDefault();
    const canvasState = guidanceCanvasState();
    const nodeId = element.dataset.guidanceNodeId || "";
    if (canvasState.tool === "connect") {
      connectGuidanceCanvasNode(nodeId);
      return;
    }
    canvasState.selectedNodeId = nodeId;
    canvasState.selectedEdgeId = "";
    renderGuidanceCanvas();
    beginGuidanceNodeDrag(event, nodeId);
  });
  $("#guidanceCanvasNodes").addEventListener("dblclick", (event) => {
    const nodeId = event.target.closest("[data-guidance-node-id]")?.dataset.guidanceNodeId;
    if (!nodeId) return;
    const canvasState = guidanceCanvasState();
    canvasState.selectedNodeId = nodeId;
    canvasState.selectedEdgeId = "";
    renderGuidanceCanvas();
    const input = $("#guidanceCanvasNodeText");
    if (!input.hidden && !input.disabled) input.focus();
  });
  $("#guidanceCanvasEdges").addEventListener("pointerdown", (event) => {
    const group = event.target.closest("[data-guidance-edge-id]");
    if (!group) return;
    event.preventDefault();
    const canvasState = guidanceCanvasState();
    canvasState.selectedNodeId = "";
    canvasState.selectedEdgeId = group.dataset.guidanceEdgeId || "";
    canvasState.connectFromNodeId = "";
    renderGuidanceCanvas();
  });

  const viewport = $("#guidanceCanvasViewport");
  // Capture first: pan gestures work on top of cards and edges without selecting
  // or moving them, just as on empty canvas space.
  viewport.addEventListener("pointerdown", (event) => {
    const canvasState = guidanceCanvasState();
    if (canvasState.loading || event.target.closest("input, textarea, select, button, video, audio, [contenteditable='true']")) return;
    if (event.button === 1 || event.button === 0 && (canvasState.spacePressed || canvasState.tool === "pan")) {
      beginGuidancePan(event);
      viewport.focus({ preventScroll: true });
      if (event.isTrusted) viewport.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  viewport.addEventListener("pointerdown", (event) => {
    if (event.target.closest("[data-guidance-node-id], [data-guidance-edge-id]")) return;
    const canvasState = guidanceCanvasState();
    if (canvasState.tool === "select") {
      canvasState.selectedNodeId = "";
      canvasState.selectedEdgeId = "";
      renderGuidanceCanvas();
    }
    beginGuidancePan(event);
  });
  viewport.addEventListener("wheel", (event) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    guidanceCanvasZoomAt(Math.exp(-event.deltaY * unit * .0022), event.clientX, event.clientY);
  }, { passive: false });
  viewport.addEventListener("dblclick", (event) => {
    if (event.button !== 0 || event.target.closest("[data-guidance-node-id], [data-guidance-edge-id], input, textarea, select, button, video, audio, [contenteditable='true']")) return;
    addGuidanceTextNode({ x: event.clientX, y: event.clientY });
  });
  viewport.addEventListener("auxclick", (event) => { if (event.button === 1) event.preventDefault(); });
  viewport.addEventListener("dragover", (event) => {
    event.preventDefault();
    viewport.classList.add("dragover");
  });
  viewport.addEventListener("dragleave", () => viewport.classList.remove("dragover"));
  viewport.addEventListener("drop", (event) => {
    event.preventDefault();
    viewport.classList.remove("dragover");
    importGuidanceCanvasFiles(event.dataTransfer?.files, { x: event.clientX, y: event.clientY });
  });

  window.addEventListener("pointermove", moveGuidancePointer);
  window.addEventListener("pointerup", endGuidancePointer);
  window.addEventListener("pointercancel", endGuidancePointer);
  viewport.addEventListener("lostpointercapture", endGuidancePointer);
  window.addEventListener("keyup", (event) => {
    if (event.code !== "Space" && event.key !== " ") return;
    guidanceCanvasState().spacePressed = false;
    if (guidanceCanvasState().open) renderGuidanceCanvasTools();
  });
  const resetGuidanceGesture = () => {
    guidanceCanvasState().spacePressed = false;
    endGuidancePointer();
    if (guidanceCanvasState().open) renderGuidanceCanvasTools();
  };
  window.addEventListener("blur", resetGuidanceGesture);
  document.addEventListener("visibilitychange", () => { if (document.hidden) resetGuidanceGesture(); });

  const textInput = $("#guidanceCanvasNodeText");
  textInput.addEventListener("input", (event) => {
    const canvasState = guidanceCanvasState();
    const node = guidanceSelectedNode();
    if (!node || guidanceProtectedNodeKind(node)) return;
    if (!guidanceTextEditCheckpoint) {
      guidanceCanvasPushHistory();
      guidanceTextEditCheckpoint = true;
    }
    if (node.type === "text") node.text = event.target.value;
    else if (node.type === "link") node.url = event.target.value;
    else if (node.type === "group") node.label = event.target.value;
    guidanceCanvasMarkDirty("文字内容已修改，尚未保存");
    const nodeElement = [...$("#guidanceCanvasNodes").querySelectorAll("[data-guidance-node-id]")]
      .find((entry) => entry.dataset.guidanceNodeId === node.id);
    const textElement = nodeElement?.querySelector(".guidance-node-text, strong");
    if (textElement) textElement.textContent = event.target.value;
  });
  textInput.addEventListener("blur", () => { guidanceTextEditCheckpoint = false; });
  const edgeInput = $("#guidanceCanvasEdgeLabel");
  edgeInput.addEventListener("input", (event) => {
    const edge = guidanceSelectedEdge();
    if (!edge) return;
    if (!guidanceTextEditCheckpoint) {
      guidanceCanvasPushHistory();
      guidanceTextEditCheckpoint = true;
    }
    edge.label = event.target.value;
    guidanceCanvasMarkDirty("连线说明已修改，尚未保存");
    renderGuidanceCanvasEdges();
  });
  edgeInput.addEventListener("blur", () => { guidanceTextEditCheckpoint = false; });

  window.addEventListener("keydown", (event) => {
    const canvasState = guidanceCanvasState();
    if (!canvasState.open) return;
    const editing = Boolean(event.target.closest?.("input, textarea, select, [contenteditable='true']"));
    if ((event.code === "Space" || event.key === " ") && !editing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      canvasState.spacePressed = true;
      renderGuidanceCanvasTools();
      event.preventDefault();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveGuidanceCanvas();
      return;
    }
    if (editing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) guidanceCanvasRedo();
      else guidanceCanvasUndo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
      event.preventDefault(); guidanceCanvasRedo(); return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      deleteGuidanceCanvasSelection();
    } else if (event.key === "0") { event.preventDefault(); fitGuidanceCanvas(); }
    else if (["+", "="].includes(event.key)) { event.preventDefault(); guidanceCanvasZoomAt(1.12); }
    else if (event.key === "-") { event.preventDefault(); guidanceCanvasZoomAt(1 / 1.12); }
    else if (event.key === "Enter" || event.key === "F2") {
      const input = $("#guidanceCanvasNodeText");
      if (guidanceSelectedNode() && !input.disabled && !input.hidden) { event.preventDefault(); input.focus(); input.select(); }
    } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      const node = guidanceSelectedNode(), distance = event.shiftKey ? 10 : 1;
      if (node) {
        event.preventDefault();
        guidanceCanvasMutate(() => { node.x += event.key === "ArrowLeft" ? -distance : event.key === "ArrowRight" ? distance : 0; node.y += event.key === "ArrowUp" ? -distance : event.key === "ArrowDown" ? distance : 0; }, "节点位置已调整，尚未保存");
      }
    } else if (event.key.toLowerCase() === "t") { event.preventDefault(); addGuidanceTextNode(); }
    else if (event.key.toLowerCase() === "v") setGuidanceCanvasTool("select");
    else if (event.key.toLowerCase() === "h") setGuidanceCanvasTool("pan");
    else if (event.key.toLowerCase() === "c") setGuidanceCanvasTool("connect");
  });
}

function renderMaterialRequirements(unit) {
  const root = $("#materialRequirements");
  if (!root) return;
  const slots = materialSlots(unit);
  const requiredSlots = slots.filter((slot) => !slotIsDecoration(slot));
  const referencedPaths = new Set(slots.flatMap(slotFiles).map((file) => String(file.path || "").toLowerCase()).filter(Boolean));
  const decorationFiles = flattenFileItems(unit?.materials).filter((file) => !referencedPaths.has(String(file.path || "").toLowerCase()));
  const decorationSlots = slots.filter(slotIsDecoration);
  const decorationCount = decorationSlots.length || decorationFiles.length;
  if ($("#requiredMaterialCount")) $("#requiredMaterialCount").textContent = `刚需素材 ${requiredSlots.length}`;
  if ($("#decorationMaterialCount")) $("#decorationMaterialCount").textContent = `界面装饰素材 ${decorationCount}`;
  if (!slots.length) {
    const planReady = unitSkillPlanExists(unit);
    root.innerHTML = `
      <div class="material-empty">
        <div class="empty-icon" aria-hidden="true">MAT</div>
        <div><strong>${planReady ? "本单元不需要额外刚需素材" : "尚未生成本单元素材需求"}</strong><p>${planReady ? "可以直接开始动画制作；界面装饰素材会继续显示在左侧素材预览中。" : "完成原子技能动画方案后，这里会按槽位列出需要补齐的图片、视频或其他文件。"}</p></div>
        <span>${planReady ? "已就绪" : "待前置"}</span>
      </div>`;
    return;
  }

  const project = currentProject();
  root.innerHTML = `<div class="material-slot-list">${slots.map((slot) => {
    const id = slotId(slot);
    const files = slotFiles(slot);
    const ready = slotIsReady(slot);
    const busyKey = `${project?.id || ""}/${unit.id}/${id}`;
    const busy = state.materialImportBusy.has(busyKey);
    const extensions = acceptedExtensions(slot);
    const verified = String(slot?.status || "").toLowerCase() === "provided";
    const statusLabel = busy ? "导入中" : verified ? "已验证" : files.length ? "待复核" : slotIsDecoration(slot) ? "可选" : "待素材";
    return `
      <article class="material-slot ${ready ? "ready" : "missing"} ${busy ? "busy" : ""}" data-material-slot-id="${escapeHtml(id)}">
        <div class="material-slot-mark" aria-hidden="true">${escapeHtml(slotTypeLabel(slot))}</div>
        <div class="material-slot-copy">
          <div class="material-slot-title"><strong>${escapeHtml(slot.title || id || "未命名素材槽位")}</strong><span>${statusLabel}</span></div>
          <p>${escapeHtml(slot.instructions || "把符合要求的本地文件拖到这个槽位。")}</p>
          <small>${extensions.length ? `接受：${escapeHtml(extensions.join("、"))}` : "接受动画方案指定的本地文件"}</small>
          ${files.length ? `<div class="material-slot-files">${files.map((file) => `<button type="button" data-open-material-path="${escapeHtml(file.path || "")}" title="${escapeHtml(file.relativePath || file.name || "")}">${escapeHtml(file.name || file.relativePath || "已导入文件")}</button>`).join("")}</div>` : ""}
        </div>
        <button class="material-import-button" type="button" data-import-material-slot="${escapeHtml(id)}" data-slot-accept="${escapeHtml(extensions.join(","))}" ${busy ? "disabled" : ""} aria-label="为${escapeHtml(slot.title || id || "素材槽位")}导入文件">${busy ? "导入中…" : ready ? "替换或追加" : "选择或拖入"}</button>
      </article>`;
  }).join("")}</div>`;

  $$('[data-import-material-slot]').forEach((button) => {
    button.addEventListener("click", () => {
      state.materialPickerSlotId = button.dataset.importMaterialSlot || "";
      const input = $("#materialFileInput");
      input.accept = button.dataset.slotAccept || "";
      input.value = "";
      input.click();
    });
  });
  $$('[data-material-slot-id]').forEach((slotElement) => {
    slotElement.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      slotElement.classList.add("dragover");
    });
    slotElement.addEventListener("dragleave", () => slotElement.classList.remove("dragover"));
    slotElement.addEventListener("drop", (event) => {
      event.preventDefault();
      slotElement.classList.remove("dragover");
      importMaterialFiles(slotElement.dataset.materialSlotId || "", [...(event.dataTransfer?.files || [])]);
    });
  });
  $$('[data-open-material-path]').forEach((button) => {
    button.addEventListener("click", async () => {
      if (!button.dataset.openMaterialPath) return;
      const result = await api.openPath(button.dataset.openMaterialPath);
      if (result) showToast(result);
    });
  });
}

function renderPreview(unit) {
  const assetsMode = state.previewMode === "assets";
  const skillsMode = state.previewMode === "skills";
  const outputsMode = state.previewMode === "outputs";
  $("#assetsTab").classList.toggle("active", assetsMode);
  $("#skillsTab").classList.toggle("active", skillsMode);
  $("#outputsTab").classList.toggle("active", outputsMode);
  const root = $("#previewBody");
  if (window.editStudio?.onPreviewMode(state.previewMode, unit)) return;
  const imports = assetsMode ? window.editStudio?.importedMedia?.() || [] : [];
  if (!unit && !imports.length) {
    renderStableMediaRegion(
      root,
      mediaRegionSignature("project-preview", [currentProject()?.id || "none", "empty"]),
      '<div class="preview-empty-copy"><div class="preview-empty-icon">MAT</div><strong>当前文稿还没有可预览的单元。</strong><p>导入口播并完成校对后，可继续制作和预览。</p></div>',
    );
    return;
  }

  unit ??= {}; // 剪辑工程可在口播分单元前导入素材。
  if (skillsMode) {
    const previewMap = new Map();
    for (const incoming of Array.isArray(unit?.skillPreviews) ? unit.skillPreviews : []) {
      const key = `${incoming.role || "skill"}:${incoming.skillId || incoming.skillRoot || incoming.previewId}`;
      const current = previewMap.get(key) || {
        ...incoming,
        renderJobIds: [],
        groupIds: [],
        sourceTexts: [],
        referenceVideos: incoming.referenceVideos || [],
      };
      current.renderJobIds.push(incoming.renderJobId);
      current.groupIds.push(incoming.groupId);
      current.sourceTexts.push(...(incoming.sourceTexts || []));
      previewMap.set(key, current);
    }
    const previews = [...previewMap.values()].map((preview) => ({
      ...preview,
      renderJobIds: [...new Set(preview.renderJobIds.filter(Boolean))],
      groupIds: [...new Set(preview.groupIds.filter(Boolean))],
      sourceTexts: [...new Set(preview.sourceTexts.map((text) => String(text || "").replace(/\s+/g, " ").trim()).filter(Boolean))],
    }));
    if (previews.length) {
      const markup = `<div class="unit-skill-preview-list">${previews.map((preview) => {
        const references = Array.isArray(preview.referenceVideos) ? preview.referenceVideos : [];
        const skillTitle = preview.title || preview.relativeSkillRoot || "未命名技能";
        return `<article class="unit-skill-preview-card role-${escapeHtml(preview.role || "primary")}" aria-label="${escapeHtml(skillTitle)}">
          <div class="unit-skill-reference-list">${references.map((video, index) => {
            const url = String(video.previewUrl || video.url || "");
            const label = video.name || `参考视频 ${index + 1}`;
            return url
              ? `<div class="unit-skill-reference"><video controls preload="metadata" playsinline muted src="${escapeHtml(url)}" aria-label="${escapeHtml(skillTitle)}参考视频：${escapeHtml(label)}"></video></div>`
              : `<div class="unit-skill-reference missing"><span>${escapeHtml(label)} · 文件不可播放</span></div>`;
          }).join("") || '<div class="unit-skill-reference missing"><span>绑定中没有显式参考视频</span></div>'}</div>
          ${preview.skillRoot ? `<button type="button" data-open-skill-root="${escapeHtml(preview.skillRoot)}">打开技能文件夹</button>` : ""}
        </article>`;
      }).join("")}</div>`;
      const signatureRows = previews.map((preview) => [
        preview.skillId,
        preview.role,
        preview.renderJobIds,
        preview.sourceTexts,
        (preview.referenceVideos || []).map((video) => [video.path, video.previewUrl, video.size]),
      ]);
      renderStableMediaRegion(
        root,
        mediaRegionSignature("project-skill-preview", [currentProject()?.id, unit.id, signatureRows]),
        markup,
        () => [...root.querySelectorAll("[data-open-skill-root]")].forEach((button) => button.addEventListener("click", () => api.openPath(button.dataset.openSkillRoot))),
      );
    } else {
      const errorText = String(unit?.skillBindingError || "");
      const markup = `<div class="preview-empty-copy"><div class="preview-empty-icon">技</div><strong>${errorText ? "技能绑定暂时不可读取" : "这个单元尚未完成选技"}</strong><p>${escapeHtml(errorText || "核对当前单元正文后点击“分析并准备当前单元”，完整模板与小技能的参考视频会显示在这里。")}</p></div>${unit?.skillBindingPath ? `<button class="open-folder-btn" type="button" data-open-file="${escapeHtml(unit.skillBindingPath)}">打开绑定文件</button>` : ""}`;
      renderStableMediaRegion(
        root,
        mediaRegionSignature("project-skill-preview", [currentProject()?.id, unit.id, "empty", errorText]),
        markup,
        () => [...root.querySelectorAll("[data-open-file]")].forEach((button) => button.addEventListener("click", () => api.openPath(button.dataset.openFile))),
      );
    }
    return;
  }

  const taskFiles = unitProductionJobs(unit).flatMap((job) => (assetsMode
    ? collectAtomicFileRecords([job.assets, job.userMaterials])
    : [...atomicArtifactFiles(job, "outputs").map((file) => ({ ...file, name: `候选 · ${file.name}`, renderJobId: job.renderJobId })),
      ...collectAtomicFileRecords([job.frames]).map((file) => ({ ...file, name: `制作预览 · ${file.name}`, relativePath: `制作预览 / ${file.relativePath || file.name}`, renderJobId: job.renderJobId }))]));
  const planFiles = assetsMode && !taskFiles.some((file) => String(file.relativePath || file.path).split(/[\\/]/u).includes("方案对话附件"))
    ? (unit.animationPlan?.messages || []).filter((message) => message.role === "user").flatMap((message) => message.attachments || []) : [];
  const files = collectAtomicFileRecords([flattenFileItems(assetsMode ? unit.materials : unit.outputs), taskFiles, planFiles])
    .filter((file) => assetsMode || isPreviewableOutput(file))
    .map((file) => ({ ...file, previewUrl: atomicMediaPreviewUrl(file) }));
  if (imports.length) {
    const existing = new Set(files.map(atomicFilePathKey));
    const local = imports.filter(file => !existing.has(atomicFilePathKey(file)));
    files.unshift(...local.map(file => ({ ...file, localImport: true, previewUrl: atomicMediaPreviewUrl(file) })));
  }
  const folderPath = assetsMode ? unit.assetsPath : unit.outputsPath;
  // 预览区底部只有一个总入口：始终打开当前 Unit 正式成片所在的“输出结果”。
  // 素材页中的单个“打开文件”仍然打开对应素材本身，不能让总入口随标签漂移到素材目录。
  const videoFolderPath = unit.outputsPath;

  if (files.length) {
    const markup = `
      <div class="preview-file-list">
        ${files.map((file) => {
          const kind = previewKind(file);
          const previewUrl = String(file.previewUrl || "");
          const rawLabel = file.relativePath || file.name || "未命名文件";
          const label = !assetsMode && file.renderJobId ? `${file.renderJobId} / ${rawLabel}` : rawLabel;
          const fileName = file.localImport ? `<strong draggable="true" data-drag-path="${escapeHtml(file.path)}" title="${escapeHtml(file.path)}">${escapeHtml(label)}</strong>` : "";
          if (kind === "video" && previewUrl) return `
            <article class="preview-media preview-media-video">
              <video controls preload="metadata" playsinline src="${escapeHtml(previewUrl)}" aria-label="视频预览：${escapeHtml(label)}"></video>
              <div>${fileName}${outputsMode ? `<button type="button" data-review-video="${escapeHtml(file.path || '')}" data-review-url="${escapeHtml(previewUrl)}" data-review-name="${escapeHtml(label)}" data-review-size="${Number(file.size || 0)}" data-review-modified="${escapeHtml(file.modifiedAt || "")}" data-review-job="${escapeHtml(file.renderJobId || '')}">打开并批注</button>` : ''}<button type="button" data-open-file="${escapeHtml(file.path || "")}" aria-label="打开${escapeHtml(label)}">打开文件</button></div>
            </article>`;
          if (kind === "image" && previewUrl) return `
            <article class="preview-media preview-media-image">
              <img loading="lazy" src="${escapeHtml(previewUrl)}" alt="图片预览：${escapeHtml(label)}" />
              <div>${fileName}<button type="button" data-open-file="${escapeHtml(file.path || "")}" aria-label="打开${escapeHtml(label)}">打开文件</button></div>
            </article>`;
          if (kind === "audio" && previewUrl) return `
            <article class="preview-media preview-media-audio">
              <audio controls preload="metadata" src="${escapeHtml(previewUrl)}" aria-label="音频预览：${escapeHtml(label)}"></audio>
              <div>${fileName}<button type="button" data-open-file="${escapeHtml(file.path || "")}" aria-label="打开${escapeHtml(label)}">打开文件</button></div>
            </article>`;
          return `
            <button type="button" class="preview-file" data-open-file="${escapeHtml(file.path || "")}" aria-label="打开${escapeHtml(label)}">
              <span>${kind === "video" ? "视频" : kind === "image" ? "图片" : assetsMode ? "素材" : "结果"}</span>
              <strong title="${escapeHtml(label)}">${escapeHtml(label)}</strong>
              <small>${formatSize(Number(file.size || 0))}</small>
            </button>`;
        }).join("")}
      </div>
      ${videoFolderPath ? `<button class="open-folder-btn" type="button" data-open-folder="${escapeHtml(videoFolderPath)}">打开输出文件夹</button>` : ""}`;
    const fileKeys = files.map((file) => [
      previewKind(file), file.localImport,
      String(file.previewUrl || ""),
      String(file.path || ""),
      String(file.relativePath || file.name || ""),
      Number(file.size || 0),
      String(file.modifiedAt || file.updatedAt || file.mtimeMs || ""),
    ]);
    renderStableMediaRegion(
      root,
      mediaRegionSignature("project-preview", [currentProject()?.id, unit.id, state.previewMode, folderPath, videoFolderPath, fileKeys]),
      markup,
      () => {
        [...root.querySelectorAll('[data-open-file]')].forEach((button) => button.addEventListener("click", () => api.openPath(button.dataset.openFile)));
        [...root.querySelectorAll('[data-open-folder]')].forEach((button) => button.addEventListener("click", () => api.openPath(button.dataset.openFolder)));
      },
    );
  } else {
    const markup = `
      <div class="preview-empty-copy">
        <div class="preview-empty-icon">${assetsMode ? "材" : "出"}</div>
        <strong>${assetsMode ? "这里还没有素材。" : "当前单元还没有可预览的媒体结果。"}</strong>
        <p>${assetsMode ? "从本地或资源库拖到时间线的图片、视频和音频也会显示在这里。" : "生成的视频、图片或音频会直接显示在这里；记录文件不在此处展示。"}</p>
      </div>
      ${videoFolderPath ? `<button class="open-folder-btn" type="button" data-open-folder="${escapeHtml(videoFolderPath)}">打开输出文件夹</button>` : ""}`;
    renderStableMediaRegion(
      root,
      mediaRegionSignature("project-preview", [currentProject()?.id, unit.id, state.previewMode, "empty", folderPath, videoFolderPath]),
      markup,
      () => [...root.querySelectorAll('[data-open-folder]')].forEach((button) => button.addEventListener("click", () => api.openPath(button.dataset.openFolder))),
    );
  }
}

function renderTimeline(project, unit) {
  const units = filteredUnits(project);
  $("#timelineList").innerHTML = units.length ? units.map(
    (item) => {
      const view = unitRenderView(item);
      const actionLabel = view.key === "completed"
        ? "播放输出"
        : view.key === "review"
          ? "预览待验收视频"
        : view.key === "running"
          ? "查看制作进度"
          : view.key === "failed"
            ? "重新制作"
            : view.key === "ready"
              ? (unitSkillPlanExists(item) ? "制作动画" : "开始规划并制作")
              : view.label;
      const actionText = view.key === "running" ? (view.progress ? `${view.progress}%` : "•••") : view.key === "materials" ? "+" : view.key === "blocked" ? "锁" : "▶";
      const disabled = view.key === "blocked" || view.key === "running";
      return `
        <article class="timeline-card ${item.id === unit.id ? "active" : ""}" data-timeline-card-id="${escapeHtml(item.id)}">
          <button class="timeline-card-main" type="button" data-timeline-id="${escapeHtml(item.id)}" aria-label="选择单元 ${padUnit(item.order)}：${escapeHtml(item.title)}">
            <strong>${padUnit(item.order)}</strong>
          </button>
          <span class="timeline-render-state state-${view.key}">${escapeHtml(view.label)}</span>
          <button class="timeline-render-button state-${view.key}" type="button" data-render-unit-id="${escapeHtml(item.id)}" ${disabled ? "disabled" : ""} aria-label="${escapeHtml(item.id)}：${actionLabel}" title="${actionLabel}">${actionText}</button>
        </article>`;
    },
  ).join("") : '<div class="timeline-no-results">没有符合搜索条件的单元</div>';

  $$('[data-timeline-id]').forEach((button) => {
    button.addEventListener("click", () => selectUnit(button.dataset.timelineId, false));
  });
  $$('[data-render-unit-id]').forEach((button) => {
    button.addEventListener("click", () => handleTimelineRenderAction(button.dataset.renderUnitId));
  });
}

function renderUnitsAndCurrent() {
  if (deferWindowPaint('current-unit', renderUnitsAndCurrent)) return;
  const project = currentProject();
  const unit = currentUnit();
  if (!project || !unit) {
    renderEmptyWorkbench(project || null);
    return;
  }
  renderCurrent(project, unit);
  window.editStudio?.onUnitsRendered();
}

function renderAll() {
  if (!["studio", "projects"].includes(state.workspaceMode)) { studioNeedsRender = true; return; }
  studioNeedsRender = false;
  if (deferWindowPaint('all', renderAll)) return;
  window.editStudio?.onProjectsRendered();
  const project = currentProject();
  const unit = currentUnit();
  if (!project || !unit) {
    renderEmptyWorkbench(project || null);
    return;
  }
  $("#searchInput").disabled = false;
  $("#locateCurrentBtn").disabled = false;
  renderHeader(project);
  renderProjects(project);
  renderCurrent(project, unit);
  renderCodexChat();
}

function locateCurrent() {
  requestAnimationFrame(() => {
    document.querySelector(`[data-timeline-id="${state.unitId}"]`)?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  });
}

function setDialogStatus(selector, message = "", type = "") {
  const element = $(selector);
  element.textContent = message;
  element.classList.toggle("error", type === "error");
  element.classList.toggle("success", type === "success");
  if (selector === "#settingsStatus" && message && type === "error") {
    $(".settings-dialog").scrollTop = $(".settings-dialog").scrollHeight;
  }
}

function codexPhaseTitle(status = state.codexStatus) {
  if (state.atomicJobs.some((job) => atomicStatusView(job).active)) return "智能助手自主制作中";
  if (state.renderBusyUnitKeys.size) return "智能助手正在制作动画";
  if (anyUnitPreparationIsBusy()) return "智能助手正在分析动画表达";
  if (state.uploadBusy || state.runMonitor.active) return "智能助手正在后台拆分";
  return {
    ready: "智能助手已就绪",
    starting: "智能助手启动中",
    authenticating: "等待登录",
    login_required: "智能助手需要登录",
    config_required: "待配置 API Key",
    error: "智能助手连接异常",
    stopped: "智能助手未启动",
  }[status.phase] || "智能助手状态未知";
}

function renderCodexStatus() {
  if (deferWindowPaint('codex-status', renderCodexStatus)) return;
  const button = $("#apiStatusBtn");
  button.classList.toggle("configured", state.codexStatus.canRun);
  button.classList.toggle("danger", !state.codexStatus.canRun);
  const status = state.codexStatus;
  const phaseTitle = codexPhaseTitle();
  $("#apiStatusText").textContent = status.canRun && status.providerLabel && phaseTitle === "智能助手已就绪"
    ? status.providerLabel + " · 已就绪" : phaseTitle;
  button.title = $("#apiStatusText").textContent;
  const current = $("#codexConnectionTitle");
  current.textContent = status.canRun ? "当前使用" : codexPhaseTitle(status);
  current.classList.toggle("ready", Boolean(status.canRun));
  $("#codexAccountLabel").textContent = status.providerLabel || status.accountLabel || "";
  current.title = status.message || "";
  if (!$("#settingsModalLayer").hidden) renderConnectionActions();
  if (state.workspaceMode === "studio") renderCodexChat();
  else studioNeedsRender = true;
  renderAtomicWorkspace();
}

async function loadCodexStatus(refresh = false) {
  state.codexStatus = await api.getCodexStatus({ refresh });
  renderCodexStatus();
  return state.codexStatus;
}

function projectUiRefreshIsBlocked() {
  if (!["projects", "studio"].includes(state.workspaceMode)) return true;
  if (state.guidanceCanvas.open && (state.guidanceCanvas.dirty || state.guidanceCanvas.saving || state.guidanceCanvas.importing)) return true;
  if (userInputCompositionActive || Date.now() - lastUserInputAt < EXTERNAL_PROJECT_REFRESH_RETRY_MS) return true;
  if (state.uploadBusy || anyUnitPreparationIsBusy() || state.chatOperations.size || state.materialImportBusy.size || state.renderBusyUnitKeys.size) return true;
  return [...document.querySelectorAll("video")].some((video) => !video.paused && !video.ended);
}

function scheduleExternalProjectRefresh(delay = EXTERNAL_PROJECT_REFRESH_DEBOUNCE_MS) {
  externalProjectRefreshPending = true;
  if (externalProjectRefreshTimer) window.clearTimeout(externalProjectRefreshTimer);
  externalProjectRefreshTimer = window.setTimeout(() => {
    externalProjectRefreshTimer = null;
    flushExternalProjectRefresh();
  }, Math.max(0, Number(delay) || 0));
}

async function flushExternalProjectRefresh() {
  if (!externalProjectRefreshPending || !["studio", "projects"].includes(state.workspaceMode) || document.hidden) return;
  if (externalProjectRefreshInFlight || projectUiRefreshIsBlocked()) {
    scheduleExternalProjectRefresh(EXTERNAL_PROJECT_REFRESH_RETRY_MS);
    return;
  }
  externalProjectRefreshPending = false;
  externalProjectRefreshInFlight = true;
  try {
    await refreshProjects("", "", { preserveSearch: true, locate: false, skipUnchanged: true });
  } catch (error) {
    console.warn("外部项目文件变化后的刷新失败：", error);
    externalProjectRefreshPending = true;
  } finally {
    externalProjectRefreshInFlight = false;
    if (externalProjectRefreshPending) scheduleExternalProjectRefresh(EXTERNAL_PROJECT_REFRESH_RETRY_MS);
  }
}

async function refreshProjects(selectProjectId = "", selectUnitId = "", options = {}) {
  const sequence = ++state.projectRefreshSequence;
  const previousProjectId = state.projectId;
  const previousUnitId = state.unitId;
  const previousSearch = state.search;
  const result = await api.getProjects({ focused: true, projectId: selectProjectId || state.projectId, initial: !projectsReady && options.initial });
  if (sequence !== state.projectRefreshSequence) return;
  const nextProjects = result.projects ?? [];
  state.libraryLocation = result.libraryLocation;
  const nextFingerprint = JSON.stringify([result.source, result.workspaceRoot, nextProjects]);
  if (options.skipUnchanged && nextFingerprint === state.projectSnapshotFingerprint) return;
  // Disk summaries omit Worker telemetry and generated assets. Retain those only for the exact same task version.
  for (const project of nextProjects) {
    const previousProject = state.projects.find((entry) => entry.id === project.id);
    for (const unit of project.units || []) {
      const previousUnit = previousProject?.units.find((entry) => entry.id === unit.id);
      const previousJobs = unitProductionJobs(previousUnit);
      if (unit.production?.jobs) unit.production.jobs = unit.production.jobs.map((job) => {
        const previous = previousJobs.find((entry) => job.taskInstanceId && entry.taskInstanceId === job.taskInstanceId && entry.renderJobId === job.renderJobId);
        return previous ? { ...previous, ...job } : job;
      });
      if (unit.production && previousUnit?.production?.previousJobs) unit.production.previousJobs = previousUnit.production.previousJobs;
    }
  }
  state.source = result.source;
  state.workspaceRoot = result.workspaceRoot;
  state.projects = nextProjects;
  state.projectSnapshotFingerprint = nextFingerprint;
  if (!state.projects.length) {
    state.projectId = "";
    state.unitId = "";
    if (!options.preserveSearch) {
      state.search = "";
      $("#searchInput").value = "";
    }
    renderEmptyWorkbench();
    return;
  }
  const selected = state.projects.find((project) => project.id === (result.selectedId || selectProjectId) && !project.summaryOnly)
    || state.projects.find((project) => project.id === state.projectId && !project.summaryOnly)
    || state.projects[0];
  state.projectId = selected.id;
  const selectionMoved = state.projectId !== previousProjectId || state.unitId !== previousUnitId;
  const preferredUnitId = selectUnitId || (selectionMoved ? state.unitId : selected.id === previousProjectId ? previousUnitId : "");
  state.unitId = selected.units.find((unit) => unit.id === preferredUnitId)?.id || selected.units[0]?.id || "";
  if (options.preserveSearch) {
    state.search = previousSearch;
    $("#searchInput").value = previousSearch;
  } else {
    state.search = "";
    $("#searchInput").value = "";
  }
  if (options.initial && !selectUnitId) state.unitId = selected.units[Math.min(4, selected.units.length - 1)]?.id || "";
  renderAll();
  if (options.locate !== false) locateCurrent();
}

function refreshProjectsPreservingSelection(options = {}) {
  return refreshProjects("", "", { preserveSearch: true, locate: false, ...options });
}

async function loadRulesSummary() {
  $("#rulesSummaryText").textContent = "正在现场读取可维护规则文件……";
  $("#rulesPathText").textContent = "";
  const result = await api.getRulesSummary();
  if (!result.ok) {
    $("#rulesSummaryText").textContent = result.error;
    return;
  }
  $("#rulesSummaryText").textContent = `本次将按文件名顺序发送 ${result.count} 份 Markdown/TXT 规则（${formatSize(result.totalBytes)}）`;
  $("#rulesPathText").textContent = result.root;
}

function renderSelectedNarration() {
  const file = state.selectedNarration;
  $("#uploadDropzone").hidden = Boolean(file);
  $("#selectedFileCard").hidden = !file;
  if (!file) return;
  $("#selectedFileName").textContent = file.name;
  $("#selectedFileMeta").textContent = `${formatSize(file.size)} · ${file.characterCount.toLocaleString("zh-CN")} 字`;
  $("#selectedFilePreview").textContent = file.preview.trim();
  if (!state.projectNameEdited) $("#projectNameInput").value = file.baseName;
}

function renderSelectedProjectCanvas() {
  const file = state.selectedProjectCanvas;
  const label = $("#selectedProjectCanvasLabel");
  $("#chooseProjectCanvasBtn").textContent = file ? "更换画布文件" : "选择画布文件";
  $("#clearProjectCanvasBtn").hidden = !file;
  label.textContent = file ? `${file.name} · 拆分时只登记工程内相对路径，不复制源文件` : "未选择；不会影响正常拆分";
  label.title = file?.path || "";
}

function openUploadModal() {
  $("#uploadModalLayer").hidden = false;
  renderSelectedNarration();
  renderSelectedProjectCanvas();
  setDialogStatus("#segmentationStatus", state.uploadBusy ? (state.runMonitor.message || "拆分任务正在后台运行……") : "");
  loadSegmentationMonitor().catch(() => {});
  loadRulesSummary();
  if (state.codexModels.length) renderRunConfig();
  loadCodexModels().catch(() => {});
}

function closeUploadModal() {
  $("#uploadModalLayer").hidden = true;
  if (state.uploadBusy || state.runMonitor.active) {
    showToast("拆分任务已转入后台，智能助手会继续运行");
  }
}

const FALLBACK_MAGPIE_PRESETS = [
  {
    id: "doubao_coding",
    vendor: "doubao",
    label: "豆包 · 火山方舟 Coding Plan 会员",
    shortLabel: "豆包 Coding 会员",
    badge: "豆包会员",
    defaultModel: "ark-code-latest",
    models: ["ark-code-latest", "doubao-seed-evolving", "doubao-seed-2.1-pro", "doubao-seed-2.1-lite", "doubao-seed-2.0-mini", "glm-5.4", "deepseek-v4.1-flash-1214", "kimi-k3.1-pro"],
    keyPlaceholder: "填入火山方舟 Coding Plan 专属 API Key",
    tip: "走火山方舟 /api/coding/v3 会员专属端点，仅扣减豆包 Coding Plan 套餐额度。",
  },
  {
    id: "doubao_agent",
    vendor: "doubao",
    label: "豆包 · 火山方舟 Agent Plan 全能会员（含生图）",
    shortLabel: "豆包 Agent 会员",
    badge: "豆包全能",
    defaultModel: "ark-code-latest",
    models: ["ark-code-latest", "doubao-seed-evolving", "doubao-seed-2.1-pro", "doubao-seed-2.1-lite", "minimax-m4", "glm-5.4", "kimi-k3.1-pro", "deepseek-v4.1-flash-1214"],
    keyPlaceholder: "填入火山方舟 Agent Plan 套餐专属 Key",
    tip: "走火山方舟 /api/plan/v3 Agent 套餐端点，同时包含豆包语言模型与 Seedream 生图额度。",
  },
  {
    id: "kimi_code_cn",
    vendor: "kimi",
    label: "Kimi 会员 · Kimi Code 编程套餐（国内站）",
    shortLabel: "Kimi 会员",
    badge: "Kimi会员",
    defaultModel: "kimi-for-coding",
    models: ["kimi-for-coding", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.8-preview", "kimi-k2.5", "k3-256k"],
    keyPlaceholder: "填入 kimi.com/code/console 会员专属 Key",
    tip: "反代转换 Kimi Code 会员端点（api.kimi.com/coding），自动适配 Moonshot Schema 与采样参数。",
  },
  {
    id: "glm_coding_cn",
    vendor: "glm",
    label: "智谱 GLM · Coding Plan 编程会员（国内站）",
    shortLabel: "GLM 编程会员",
    badge: "GLM会员",
    defaultModel: "glm-5.4",
    models: ["glm-5.4", "glm-5.3", "glm-5.3-flash", "glm-5.2", "glm-5.1", "glm-4.7"],
    keyPlaceholder: "填入智谱 BigModel Coding Plan 会员 Key",
    tip: "直连智谱 /api/coding/paas/v4 会员专属池并解包智谱 200 错误信封。",
  },
  {
    id: "minimax_coding_cn",
    vendor: "minimax",
    label: "MiniMax 会员 · Coding Plan 套餐（国内站）",
    shortLabel: "MiniMax 会员",
    badge: "MiniMax会员",
    defaultModel: "MiniMax-M4",
    models: ["MiniMax-M4", "MiniMax-M4-Highspeed", "MiniMax-M3.1-Flash", "MiniMax-M3"],
    keyPlaceholder: "填入 MiniMax Coding Plan 会员密钥（如 sk-cp-... 或 sk-api-...）",
    tip: "自动识别 sk-cp- 编程套餐密钥并走 Anthropic / Chat 双栈反代与 <think> 思维链保持。",
  },
  {
    id: "bailian_plan",
    vendor: "bailian",
    label: "阿里云百炼 / 通义千问 · Token Plan 会员",
    shortLabel: "百炼会员",
    badge: "百炼会员",
    defaultModel: "qwen4-max",
    models: ["qwen4-max", "auto", "qwen3.8-max", "qwen3.8-flash", "deepseek-v4-pro", "glm-5.4"],
    keyPlaceholder: "填入百炼 Token Plan 专属密钥（sk-sp-...）",
    tip: "走阿里云百炼 token-plan 会员专属主机。",
  },
  {
    id: "tencent_plan",
    vendor: "tencent",
    label: "腾讯云 TokenHub · Token Plan 会员",
    shortLabel: "腾讯云会员",
    badge: "腾讯会员",
    defaultModel: "tc-code-latest",
    models: ["tc-code-latest", "hy4", "hy4-flash", "glm-5.4", "kimi-k3.1-pro", "deepseek-v4-pro"],
    keyPlaceholder: "填入腾讯云 Token Plan 套餐密钥（sk-tp-...）",
    tip: "走腾讯云 /plan/v3 套餐端点。",
  },
  {
    id: "stepfun_plan",
    vendor: "stepfun",
    label: "阶跃星辰 · Step Plan 会员",
    shortLabel: "阶跃会员",
    badge: "阶跃会员",
    defaultModel: "step-3",
    models: ["step-3", "step-2-16k", "step-r1-v-mini"],
    keyPlaceholder: "填入阶跃星辰 Step Plan 会员密钥",
    tip: "走阶跃星辰 /step_plan/v1 会员端点反代为 OpenAI Responses 协议。",
  },
  {
    id: "kimi_code_global",
    vendor: "kimi",
    label: "Kimi 会员 · Kimi Code（国际站 kimi.ai）",
    shortLabel: "Kimi 国际会员",
    badge: "Kimi国际",
    defaultModel: "kimi-for-coding",
    models: ["kimi-for-coding", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.8-preview"],
    keyPlaceholder: "填入 kimi.ai/code/console 会员专属 Key",
    tip: "反代转换 Kimi 国际站会员端点。",
  },
  {
    id: "glm_coding_global",
    vendor: "glm",
    label: "智谱 Z.ai · GLM Coding Plan（国际站）",
    shortLabel: "Z.ai GLM 会员",
    badge: "Z.ai会员",
    defaultModel: "glm-5.4",
    models: ["glm-5.4", "glm-5.3", "glm-5.3-flash", "glm-5.2"],
    keyPlaceholder: "填入 Z.ai Coding Plan 会员 Key",
    tip: "直连国际站 api.z.ai/api/coding/paas/v4 会员套餐端点。",
  },
  {
    id: "minimax_coding_global",
    vendor: "minimax",
    label: "MiniMax 会员 · Coding Plan（国际站 minimax.io）",
    shortLabel: "MiniMax 国际会员",
    badge: "MiniMax国际",
    defaultModel: "MiniMax-M4",
    models: ["MiniMax-M4", "MiniMax-M4-Highspeed", "MiniMax-M3.1-Flash", "MiniMax-M3"],
    keyPlaceholder: "填入 platform.minimax.io 会员套餐密钥",
    tip: "适配国际站 api.minimax.io 编程会员。",
  },
  {
    id: "external_magpie",
    vendor: "magpie",
    label: "本机 / 远程 Magpie 原生网关（127.0.0.1:3425）",
    shortLabel: "Magpie 网关",
    badge: "Magpie直连",
    defaultModel: "",
    models: [],
    keyPlaceholder: "默认填 magpie（或局域网共享网关命名 Key）",
    tip: "桥接本机或局域网运行的 yetone/magpie 客户端，复用 Claude / Copilot / Gemini 与路由组。",
  },
];

const providerFormState = {
  config: null,
  llmProvider: "codex",
  magpieAccounts: [],
  magpieDefaultModel: "magpie-auto",
  discoveredMagpieItems: [],
  geminiSources: [],
  antigravityDetection: null,
  antigravityActionBusy: false,
  step: 1,
  session: 0,
  scanning: false,
  loading: false,
  clearMinimaxApiKey: false,
  clearMinimaxImageApiKey: false,
  clearDoubaoImageApiKey: false,
  clearCustomLlmApiKey: false,
  clearCustomImageApiKey: false,
  saving: false,
  testing: false,
};

function getMagpiePresetsList() {
  const fromConfig = providerFormState.config?.presets?.magpiePlanPresets;
  return Array.isArray(fromConfig) && fromConfig.length ? fromConfig : FALLBACK_MAGPIE_PRESETS;
}

function findMagpiePresetMeta(presetId) {
  const list = getMagpiePresetsList();
  return list.find((p) => p.id === presetId) || list[0];
}

function resolveAutoImageProviderForUi(llm) {
  if (llm === "minimax") return "minimax";
  if (llm === "antigravity") {
    if (providerFormState.config?.minimax?.hasApiKey || providerFormState.config?.minimax?.hasImageApiKey) {
      return "minimax";
    }
    if (providerFormState.config?.magpie?.hasDoubaoImageApiKey) {
      return "doubao";
    }
    if (providerFormState.config?.customImage?.baseUrl && providerFormState.config?.customImage?.model) {
      return "custom";
    }
    return "codex";
  }
  if (llm === "magpie") {
    const enabled = providerFormState.magpieAccounts.filter((a) => a.enabled !== false);
    if (enabled.some((a) => a.preset === "doubao_agent" && (a.hasApiKey || trimText(a.draftApiKey)))) {
      return "doubao";
    }
    if (enabled.some((a) => findMagpiePresetMeta(a.preset)?.vendor === "minimax" && (a.hasApiKey || trimText(a.draftApiKey)))) {
      return "minimax";
    }
    if (providerFormState.config?.minimax?.hasApiKey || providerFormState.config?.minimax?.hasImageApiKey) {
      return "minimax";
    }
    return "codex";
  }
  if (llm === "custom") return "custom";
  return "codex";
}

function trimText(v) {
  return String(v ?? "").trim();
}

function splitModelText(raw) {
  return String(raw || "")
    .split(/[\r\n,，]+/u)
    .map((x) => x.trim())
    .filter(Boolean);
}

function getMagpieAccountCandidateModels(acc) {
  const preset = findMagpiePresetMeta(acc.preset);
  const customList = splitModelText(acc.customModelsText);
  const combined = [
    ...(trimText(acc.defaultModel) ? [trimText(acc.defaultModel)] : []),
    ...customList,
    ...(Array.isArray(preset?.models) ? preset.models : []),
  ];
  return [...new Set(combined.filter(Boolean))];
}

function refreshMagpieDefaultModelOptions() {
  const select = $("#magpieDefaultModelSelect");
  if (!select) return;
  const enabled = providerFormState.magpieAccounts.filter((acc) => acc.enabled !== false);
  const names = enabled.map((acc) => trimText(acc.name) || findMagpiePresetMeta(acc.preset).shortLabel);
  const autoTitle = names.length
    ? `会员池智能路由（${names.slice(0, 3).join(" + ")}${names.length > 3 ? ` 等${names.length}个` : ""} · 自动兜底）`
    : "会员池智能路由（自动聚合与兜底）";

  const options = [{ value: "magpie-auto", label: autoTitle }];
  for (const acc of enabled) {
    const label = trimText(acc.name) || findMagpiePresetMeta(acc.preset).shortLabel;
    for (const modelId of getMagpieAccountCandidateModels(acc)) {
      options.push({
        value: `${acc.id}/${modelId}`,
        label: `${label} · ${modelId}`,
      });
    }
  }
  const desired = providerFormState.magpieDefaultModel || select.value || "magpie-auto";
  select.innerHTML = options
    .map((opt) => `<option value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</option>`)
    .join("");
  select.value = options.some((opt) => opt.value === desired) ? desired : "magpie-auto";
  providerFormState.magpieDefaultModel = select.value;
}

function renderMagpieAccountsList() {
  const container = $("#magpieAccountsList");
  if (!container) return;
  const presets = getMagpiePresetsList();

  if (!providerFormState.magpieAccounts.length) {
    container.innerHTML = '<div class="magpie-empty-hint">还没有添加服务。可以检测本机连接，或在下方手动添加。</div>';
    refreshMagpieDefaultModelOptions();
    return;
  }

  container.innerHTML = "";
  providerFormState.magpieAccounts.forEach((acc, index) => {
    const preset = findMagpiePresetMeta(acc.preset);
    const candidateModels = getMagpieAccountCandidateModels(acc);
    const card = document.createElement("div");
    card.className = `magpie-account-card${acc.enabled === false ? " disabled" : ""}`;

    const presetOptionsHtml = presets
      .map((p) => `<option value="${escapeHtml(p.id)}"${p.id === acc.preset ? " selected" : ""}>${escapeHtml(p.label)}</option>`)
      .join("");

    const modelControlHtml = candidateModels.length > 0 && acc.preset !== "external_magpie"
      ? `<select class="magpie-acc-model">
          ${candidateModels.map((m) => `<option value="${escapeHtml(m)}"${m === acc.defaultModel ? " selected" : ""}>${escapeHtml(m)}</option>`).join("")}
        </select>`
      : `<div class="provider-secret-row">
          <input type="text" class="magpie-acc-model-input" value="${escapeHtml(acc.defaultModel || "")}" placeholder="${acc.preset === "external_magpie" ? "点右侧同步或输入 group/daily、claude/..." : "输入主力模型 ID"}" spellcheck="false" autocomplete="off" />
          ${acc.preset === "external_magpie" ? '<button type="button" class="provider-inline-btn magpie-acc-sync-btn">同步模型</button>' : ""}
        </div>`;

    const keyStatusText = acc.sourceId ? "已检测到本机配置，待测试" : acc.clearApiKey
      ? "将在保存后清除"
      : acc.hasApiKey
        ? `已保存：${acc.apiKeyMask}`
        : acc.preset === "external_magpie"
          ? "默认免密（magpie）"
          : "未填写密钥";

    card.innerHTML = `
      <div class="magpie-account-head">
        <div class="magpie-account-title-group">
          <label class="magpie-account-toggle">
            <input type="checkbox" class="magpie-acc-enabled"${acc.enabled !== false ? " checked" : ""} />
            <span>启用</span>
          </label>
          <span class="magpie-badge">${escapeHtml(preset.badge || preset.shortLabel)}</span>
          <input type="text" class="magpie-name-input magpie-acc-name" value="${escapeHtml(acc.name || preset.shortLabel)}" placeholder="个性化会员名称" autocomplete="off" />
        </div>
        <div class="magpie-account-actions">
          <button type="button" class="magpie-mini-btn magpie-acc-up"${index === 0 ? " disabled" : ""}>↑ 上移</button>
          <button type="button" class="magpie-mini-btn magpie-acc-down"${index === providerFormState.magpieAccounts.length - 1 ? " disabled" : ""}>↓ 下移</button>
          <button type="button" class="magpie-mini-btn danger magpie-acc-remove">移除</button>
        </div>
      </div>

      <div class="provider-field-row two-col">
        <label class="provider-field">
          <span>会员套餐来源</span>
          <select class="magpie-acc-preset">${presetOptionsHtml}</select>
        </label>
        <label class="provider-field">
          <span>该会员主力模型</span>
          ${modelControlHtml}
        </label>
      </div>

      <label class="provider-field">
        <span class="provider-field-label-row">
          <span>会员专属密钥 / Token</span>
          <small class="provider-key-hint magpie-acc-key-hint">${escapeHtml(keyStatusText)}</small>
        </span>
        <div class="provider-secret-row">
          <input type="password" class="magpie-acc-key" value="${escapeHtml(acc.draftApiKey || "")}" placeholder="${escapeHtml(preset.keyPlaceholder || "填入会员密钥（留空保持已保存密钥）")}" autocomplete="off" spellcheck="false" />
          <button type="button" class="provider-inline-btn magpie-acc-clear-key"${!acc.hasApiKey || acc.clearApiKey ? " hidden" : ""}>清除</button>
        </div>
      </label>

      <details class="magpie-advanced">
        <summary>高级反代与个性化模型选项（可选）</summary>
        <div class="magpie-advanced-body">
          <div class="provider-field-row two-col">
            <label class="provider-field">
              <span>上游协议反代模式</span>
              <select class="magpie-acc-protocol">
                <option value="auto"${(acc.protocol || "auto") === "auto" ? " selected" : ""}>自动适配该会员最优反代协议（推荐）</option>
                <option value="chat"${acc.protocol === "chat" ? " selected" : ""}>OpenAI Chat Completions → 反代转 Responses</option>
                <option value="anthropic"${acc.protocol === "anthropic" ? " selected" : ""}>Anthropic Messages → 反代转 Responses</option>
                <option value="responses"${acc.protocol === "responses" ? " selected" : ""}>OpenAI Responses 清洗增强直通</option>
              </select>
            </label>
            <label class="provider-field">
              <span>自定义端点覆盖（留空走官方会员端点）</span>
              <input type="text" class="magpie-acc-baseurl" value="${escapeHtml(acc.baseUrl || "")}" placeholder="${escapeHtml(preset.chatUrl || preset.responsesUrl || "默认使用预设会员端点")}" autocomplete="off" spellcheck="false" />
            </label>
          </div>
          <label class="provider-field">
            <span>额外个性化模型列表（逗号分隔，会一并出现在工作台模型选择器中）</span>
            <input type="text" class="magpie-acc-custom-models" value="${escapeHtml(acc.customModelsText || "")}" placeholder="例如 group/daily-coding, doubao-seed-2.1-pro, kimi-k3.1-pro" autocomplete="off" spellcheck="false" />
          </label>
        </div>
        <p class="provider-tip">${escapeHtml(preset.tip || "")}</p>
      </details>
    `;

    card.querySelector(".magpie-acc-key-hint").classList.toggle("missing", !acc.sourceId && !acc.hasApiKey && acc.preset !== "external_magpie");
    card.querySelector(".magpie-acc-enabled")?.addEventListener("change", (ev) => {
      acc.enabled = ev.target.checked;
      renderMagpieAccountsList();
      updateProviderFormVisibility();
    });
    card.querySelector(".magpie-acc-name")?.addEventListener("input", (ev) => {
      acc.name = ev.target.value;
      refreshMagpieDefaultModelOptions();
      updateProviderFormVisibility();
    });
    card.querySelector(".magpie-acc-preset")?.addEventListener("change", (ev) => {
      const nextPreset = findMagpiePresetMeta(ev.target.value);
      const prevPreset = findMagpiePresetMeta(acc.preset);
      acc.preset = nextPreset.id;
      acc.sourceId = "";
      acc.draftApiKey = "";
      acc.hasApiKey = false;
      acc.clearApiKey = false;
      acc.customModelsText = "";
      acc.protocol = "auto";
      if (!trimText(acc.name) || acc.name === prevPreset.shortLabel) {
        acc.name = nextPreset.shortLabel;
      }
      acc.defaultModel = nextPreset.defaultModel || "";
      acc.baseUrl = "";
      renderMagpieAccountsList();
      updateProviderFormVisibility();
    });
    card.querySelector(".magpie-acc-model")?.addEventListener("change", (ev) => {
      acc.defaultModel = ev.target.value;
      refreshMagpieDefaultModelOptions();
      updateProviderFormVisibility();
    });
    card.querySelector(".magpie-acc-model-input")?.addEventListener("input", (ev) => {
      acc.defaultModel = ev.target.value.trim();
      refreshMagpieDefaultModelOptions();
      updateProviderFormVisibility();
    });
    card.querySelector(".magpie-acc-key")?.addEventListener("input", (ev) => {
      acc.draftApiKey = ev.target.value;
      const hint = card.querySelector(".magpie-acc-key-hint");
      const entered = Boolean(acc.draftApiKey.trim());
      if (entered) acc.clearApiKey = false;
      hint.textContent = entered ? "已填写，待测试" : keyStatusText;
      hint.classList.toggle("missing", !entered && !acc.hasApiKey && !acc.sourceId && acc.preset !== "external_magpie");
      updateProviderFormVisibility();
    });
    card.querySelector(".magpie-acc-clear-key")?.addEventListener("click", () => {
      acc.clearApiKey = true;
      acc.draftApiKey = "";
      renderMagpieAccountsList();
      updateProviderFormVisibility();
    });
    card.querySelector(".magpie-acc-protocol")?.addEventListener("change", (ev) => {
      acc.protocol = ev.target.value;
    });
    card.querySelector(".magpie-acc-baseurl")?.addEventListener("input", (ev) => {
      acc.baseUrl = ev.target.value.trim();
    });
    card.querySelector(".magpie-acc-custom-models")?.addEventListener("change", (ev) => {
      acc.customModelsText = ev.target.value;
      if (!acc.defaultModel) {
        const first = splitModelText(acc.customModelsText)[0];
        if (first) acc.defaultModel = first;
      }
      renderMagpieAccountsList();
    });
    card.querySelector(".magpie-acc-sync-btn")?.addEventListener("click", async (ev) => {
      if (typeof api.probeExternalMagpieGateway !== "function") return;
      const btn = ev.currentTarget;
      btn.disabled = true;
      setDialogStatus("#settingsStatus", "正在探测本机 / 远程 Magpie 网关可用模型与路由组……");
      try {
        const probe = await api.probeExternalMagpieGateway({
          baseUrl: acc.baseUrl || "http://127.0.0.1:3425/v1",
          apiKey: trimText(acc.draftApiKey) || "magpie",
        });
        if (!probe?.ok || !Array.isArray(probe.models) || !probe.models.length) {
          setDialogStatus("#settingsStatus", probe?.error || "未从 Magpie 网关读到可用模型，请确认 Magpie 客户端已启动并添加了 Provider。", "error");
        } else {
          acc.defaultModel = probe.models[0];
          acc.customModelsText = probe.models.slice(0, 30).join(", ");
          renderMagpieAccountsList();
          setDialogStatus("#settingsStatus", `已从 Magpie 网关同步 ${probe.models.length} 个模型 / 路由组（首项：${probe.models[0]}）。`, "success");
        }
      } finally {
        btn.disabled = false;
      }
    });
    card.querySelector(".magpie-acc-up")?.addEventListener("click", () => {
      if (index <= 0) return;
      const tmp = providerFormState.magpieAccounts[index - 1];
      providerFormState.magpieAccounts[index - 1] = providerFormState.magpieAccounts[index];
      providerFormState.magpieAccounts[index] = tmp;
      renderMagpieAccountsList();
    });
    card.querySelector(".magpie-acc-down")?.addEventListener("click", () => {
      if (index >= providerFormState.magpieAccounts.length - 1) return;
      const tmp = providerFormState.magpieAccounts[index + 1];
      providerFormState.magpieAccounts[index + 1] = providerFormState.magpieAccounts[index];
      providerFormState.magpieAccounts[index] = tmp;
      renderMagpieAccountsList();
    });
    card.querySelector(".magpie-acc-remove")?.addEventListener("click", () => {
      providerFormState.magpieAccounts.splice(index, 1);
      renderMagpieAccountsList();
      updateProviderFormVisibility();
    });

    container.appendChild(card);
  });

  refreshMagpieDefaultModelOptions();
}

function addMagpieAccountByPreset(presetId) {
  const preset = findMagpiePresetMeta(presetId);
  const sameVendorCount = providerFormState.magpieAccounts.filter((a) => a.preset === preset.id).length;
  const suffix = sameVendorCount > 0 ? ` #${sameVendorCount + 1}` : "";
  providerFormState.magpieAccounts.push({
    id: `mp_${Date.now().toString(36)}_${providerFormState.magpieAccounts.length + 1}`,
    preset: preset.id,
    name: `${preset.shortLabel}${suffix}`,
    enabled: true,
    protocol: "auto",
    baseUrl: preset.id === "external_magpie" ? "http://127.0.0.1:3425/v1" : "",
    hasApiKey: false,
    apiKeyMask: "",
    draftApiKey: "",
    clearApiKey: false,
    defaultModel: preset.defaultModel || "",
    customModelsText: "",
  });
  providerFormState.llmProvider = "magpie";
  renderMagpieAccountsList();
  updateProviderFormVisibility();
}

function renderAntigravityDetection(detection) {
  const form = providerFormState;
  form.antigravityDetection = detection || null;
  const findingEl = $("#antigravityFinding");
  const explainEl = $("#antigravityExplanation");
  const actionRow = $("#antigravityActionRow");
  const installBtn = $("#antigravityInstallBtn");
  const loginBtn = $("#antigravityLoginBtn");
  if (!findingEl || !explainEl) return;

  if (!detection) {
    findingEl.textContent = "本机检测失败";
    explainEl.textContent = "请点击「重新检测」，或检查网络与官方 Antigravity CLI 安装状态。";
    actionRow.hidden = false;
    installBtn.hidden = false;
    loginBtn.hidden = true;
    renderConnectionActions();
    return;
  }

  if (detection.canRun) {
    const versionPart = detection.cliVersion ? `（${detection.cliVersion}）` : "";
    findingEl.textContent = `已自动检测到 Google 会员连接${versionPart}`;
    explainEl.textContent = [
      detection.accountLabel || "Google Antigravity 会员",
      detection.quotaSummary || "",
      "直接点击下方「测试连接」验证通过后即可使用。",
    ].filter(Boolean).join(" · ");
    actionRow.hidden = true;
    installBtn.hidden = true;
    loginBtn.hidden = true;
  } else if (detection.phase === "login_required") {
    findingEl.textContent = "已检测到官方 Antigravity CLI，待登录 Google 会员";
    explainEl.textContent = detection.message || "请点击下方按钮打开官方浏览器登录页面。";
    actionRow.hidden = false;
    installBtn.hidden = true;
    loginBtn.hidden = false;
  } else {
    findingEl.textContent = detection.appInstalled
      ? "已发现本机 Antigravity 应用，还差官方 agy 命令行组件"
      : "未检测到官方 Antigravity CLI（agy）";
    explainEl.textContent = detection.message || "请点击下方按钮一键安装官方 Antigravity CLI。";
    actionRow.hidden = false;
    installBtn.hidden = false;
    loginBtn.hidden = true;
  }
  renderConnectionActions();
}

async function scanAntigravityEnvironment() {
  const form = providerFormState;
  const session = form.session;
  if (form.scanning || form.antigravityActionBusy) return;
  form.scanning = true;
  form.antigravityDetection = null;
  if ($("#antigravityFinding")) {
    $("#antigravityFinding").textContent = "正在自动检测本机 Google Antigravity 会员…";
    $("#antigravityExplanation").textContent = "只调用官方未修改的 agy CLI 状态检查，不读取浏览器或令牌文件。";
  }
  if ($("#antigravityActionRow")) $("#antigravityActionRow").hidden = true;
  setDialogStatus("#settingsStatus");
  renderConnectionActions();
  try {
    const cliPath = $("#antigravityCliPathInput")?.value?.trim() || "";
    const res = await api.detectAntigravity({ cliPath });
    if (session !== form.session) return;
    renderAntigravityDetection(res);
  } catch (error) {
    if (session !== form.session) return;
    renderAntigravityDetection(null);
    setDialogStatus("#settingsStatus", error.message || "检测失败，请重试。", "error");
  } finally {
    if (session === form.session) {
      form.scanning = false;
      renderConnectionActions();
    }
  }
}

async function handleAntigravityInstall() {
  const form = providerFormState;
  const session = form.session;
  if (form.antigravityActionBusy || form.scanning || form.testing || form.saving) return;
  form.antigravityActionBusy = true;
  renderConnectionActions();
  setDialogStatus("#settingsStatus", "正在运行 Google 官方脚本安装 agy CLI（可能需要 10～60 秒，请保持可访问 antigravity.google 的网络）…");
  try {
    const res = await api.installAntigravityCli();
    if (session !== form.session) return;
    if (!res?.ok) throw new Error(res?.error || "安装失败，请检查网络或点击查看官方安装说明手动安装。");
    renderAntigravityDetection(res.detection || null);
    if (res.detection?.canRun) {
      setDialogStatus("#settingsStatus", "官方 agy CLI 安装成功，并已自动接通本机 Google 会员登录状态！请点击「测试连接」。", "success");
    } else if (res.detection?.cliInstalled) {
      setDialogStatus("#settingsStatus", "官方 agy CLI 安装成功！请点击「登录 Google 会员账号」完成浏览器登录。", "success");
    } else {
      setDialogStatus("#settingsStatus", "安装脚本已结束，但尚未检测到 agy，请点击「重新检测」或查看官方说明。", "error");
    }
  } catch (error) {
    if (session === form.session) {
      setDialogStatus("#settingsStatus", error.message || "安装失败，请检查网络后重试。", "error");
    }
  } finally {
    if (session === form.session) {
      form.antigravityActionBusy = false;
      renderConnectionActions();
    }
  }
}

async function handleAntigravityLogin() {
  const form = providerFormState;
  const session = form.session;
  if (form.antigravityActionBusy || form.scanning || form.testing || form.saving) return;
  form.antigravityActionBusy = true;
  renderConnectionActions();
  setDialogStatus("#settingsStatus", "正在打开 Google 官方登录页，请在浏览器中完成授权…");
  try {
    const cliPath = $("#antigravityCliPathInput")?.value?.trim() || "";
    const res = await api.loginAntigravity({ cliPath });
    if (session !== form.session) return;
    if (!res?.ok) throw new Error(res?.error || "登录未完成，请重试。");
    renderAntigravityDetection(res.detection || null);
    if (res.detection?.canRun) {
      setDialogStatus("#settingsStatus", "Google 会员账号登录成功！请点击「测试连接」。", "success");
    } else {
      setDialogStatus("#settingsStatus", "已完成登录流程，正在等待状态生效，请点击「重新检测」。");
    }
  } catch (error) {
    if (session === form.session) {
      setDialogStatus("#settingsStatus", error.message || "登录失败，请重试。", "error");
    }
  } finally {
    if (session === form.session) {
      form.antigravityActionBusy = false;
      renderConnectionActions();
    }
  }
}

function renderGeminiSource() {
  const selected = providerFormState.geminiSources[$("#geminiSource").value];
  const manual = !selected;
  $("#geminiKeyFields").hidden = !manual;
  $("#geminiBilling").textContent = selected?.preset === "external_magpie"
    ? "将通过本机 Magpie 网关连接。实际额度取决于网关使用的账号。"
    : "Gemini API 与网页会员的额度分开计算，使用 API 可能产生费用。";
  const meta = findMagpiePresetMeta("gemini_api");
  const models = selected?.models?.length ? selected.models : meta.models;
  $("#geminiModel").replaceChildren(...models.map((model) => new Option(model, model)));
  if (models.includes(selected?.defaultModel)) $("#geminiModel").value = selected.defaultModel;
  renderConnectionActions();
}

function showGeminiSources(res) {
  const form = providerFormState;
  const info = res?.gemini || {};
  const choices = form.magpieAccounts
    .filter((a) => a.preset === "gemini_api" && a.hasApiKey && !a.baseUrl && a.protocol === "auto")
    .map((a) => ({ ...a, origin: "工作台已保存", models: getMagpieAccountCandidateModels(a) }));
  const gateway = res?.items?.find((a) => a.preset === "external_magpie");
  if (gateway && info.gatewayModels?.length) {
    choices.push({ ...gateway, name: "Gemini · 本机网关", models: info.gatewayModels, defaultModel: info.gatewayModels[0] });
  }
  choices.push(...(res?.items || []).filter((item) => item.preset === "gemini_api"));
  form.geminiSources = choices;
  const select = $("#geminiSource");
  select.replaceChildren(...choices.map((item, idx) => new Option([item.name, item.origin].filter(Boolean).join(" · "), String(idx))),
    new Option("手动填写 Gemini API 密钥", "manual"));
  if ($("#geminiKey").value.trim()) select.value = "manual";
  $("#geminiSourceRow").hidden = !choices.length;
  const apps = [info.antigravity && "Antigravity", info.cli && "Gemini CLI"].filter(Boolean);
  $("#geminiFinding").textContent = choices.length ? "已找到 Gemini 连接方式，待测试"
    : !res?.ok ? "本机检测失败" : apps.length ? "发现 " + apps.join("、") + "，尚未接入 Gemini" : "未找到 Gemini 密钥或本机网关";
  $("#geminiExplanation").textContent = choices.length ? "确认下方的连接方式，再点「测试连接」。"
    : !res?.ok ? "请重新检测，或手动填写密钥。"
    : "工作台无法沿用" + (apps.length ? "应用或网页" : "网页") + "的登录状态。请在 Google AI Studio 复制密钥，粘贴到下方，再点「测试连接」。";
  renderGeminiSource();
}

async function scanLocalMagpieSources() {
  const form = providerFormState;
  const session = form.session;
  if (form.scanning) return;
  const gemini = form.llmProvider === "gemini";
  form.scanning = true;
  form.discoveredMagpieItems = [];
  $("#magpieDiscoverBanner").hidden = true;
  if (gemini) {
    $("#geminiSourceRow").hidden = true;
    $("#geminiKeyFields").hidden = true;
    $("#geminiFinding").textContent = "正在检测这台电脑…";
    $("#geminiExplanation").textContent = "只检查本机配置和网关，不读取浏览器登录信息。";
  }
  setDialogStatus("#settingsStatus", gemini ? "" : "正在检测本机连接…");
  renderConnectionActions();
  try {
    const res = await api.discoverMagpieSources();
    if (session !== form.session) return;
    if (!res?.ok) throw new Error(res?.error || "检测失败，请重试。");
    if (gemini) return showGeminiSources(res);
    const items = res.items || [];
    form.discoveredMagpieItems = items;
    $("#magpieDiscoverList").replaceChildren(...items.map((item) => new Option(item.name + " · " + item.origin, item.sourceId)));
    $("#magpieDiscoverBanner").hidden = !items.length;
    setDialogStatus("#settingsStatus", items.length ? "检测到 " + items.length + " 项配置。请添加需要的连接，再测试。"
      : res.gemini?.antigravity || res.gemini?.cli ? "发现 Google 应用配置，无法直接使用其登录状态。请返回上一步选择 Gemini。"
      : "未找到本机密钥或网关。请手动添加服务。");
  } catch (error) {
    if (session !== form.session) return;
    if (gemini) showGeminiSources(null);
    else setDialogStatus("#settingsStatus", error.message, "error");
  } finally {
    if (session === form.session) {
      form.scanning = false;
      renderConnectionActions();
    }
  }
}

function importScannedMagpieSources() {
  const form = providerFormState;
  const item = form.discoveredMagpieItems.find((it) => it.sourceId === $("#magpieDiscoverList").value);
  if (!item) return;
  if (form.magpieAccounts.some((a) => a.sourceId === item.sourceId ||
      (a.preset === item.preset && a.name === item.name && a.hasApiKey))) {
    setDialogStatus("#settingsStatus", "列表中已有这个连接，请检查是否已启用。");
    return;
  }
  addMagpieAccountByPreset(item.preset);
  Object.assign(form.magpieAccounts.at(-1), {
    sourceId: item.sourceId, name: item.name, defaultModel: item.defaultModel,
    customModelsText: item.models.join(", "),
  });
  renderMagpieAccountsList();
  setDialogStatus("#settingsStatus", "已添加 " + item.name + "，还未保存。请测试连接。");
}

function updateProviderFormVisibility() {
  const llm = providerFormState.llmProvider || "codex";
  const imageMode = $("#imageProviderSelect")?.value || "auto";
  const effectiveImage = imageMode === "auto"
    ? resolveAutoImageProviderForUi(llm)
    : imageMode;

  $("#codexLlmFields").hidden = llm !== "codex";
  if ($("#antigravityLlmFields")) $("#antigravityLlmFields").hidden = llm !== "antigravity";
  if ($("#antigravityAdvanced")) $("#antigravityAdvanced").hidden = llm !== "antigravity";
  $("#geminiLlmFields").hidden = llm !== "gemini";
  $("#geminiAdvanced").hidden = llm !== "gemini";
  $("#minimaxLlmFields").hidden = llm !== "minimax";
  if ($("#magpieLlmFields")) $("#magpieLlmFields").hidden = llm !== "magpie";
  $("#customLlmFields").hidden = llm !== "custom";
  $("#minimaxImageModelField").hidden = effectiveImage !== "minimax";
  $("#minimaxImageFields").hidden = effectiveImage !== "minimax";
  if ($("#doubaoImageModelField")) $("#doubaoImageModelField").hidden = effectiveImage !== "doubao";
  if ($("#doubaoImageFields")) $("#doubaoImageFields").hidden = effectiveImage !== "doubao";
  $("#customImageFields").hidden = effectiveImage !== "custom";
  renderConnectionActions();

  const enabledMagpieNames = providerFormState.magpieAccounts
    .filter((a) => a.enabled !== false)
    .map((a) => trimText(a.name) || findMagpiePresetMeta(a.preset).shortLabel);
  const magpieSummary = enabledMagpieNames.length
    ? `已选服务 · ${enabledMagpieNames.slice(0, 2).join(" + ")}${enabledMagpieNames.length > 2 ? ` 等${enabledMagpieNames.length}个` : ""}`
    : "会员反代池 · 待添加会员";

  const llmSummaryMap = {
    codex: "复用本机 Codex / ChatGPT 账号额度",
    antigravity: `Google 会员（Antigravity） · ${$("#antigravityDefaultModelSelect")?.value || "gemini-4-neon"}`,
    minimax: `MiniMax API · ${$("#minimaxDefaultModelSelect")?.value || "MiniMax-M4"}`,
    magpie: magpieSummary,
    gemini: "Google Gemini",
    custom: `${($("#customLlmNameInput")?.value || "其他兼容 API").trim()}`,
  };
  $("#providerLlmSummary").textContent = llmSummaryMap[llm] || "";

  const imageSummaryMap = {
    codex: "Codex 原生生图 ($imagegen)",
    minimax: `MiniMax 生图 · ${$("#minimaxImageModelSelect")?.value || "MiniMax-H3-Image"}`,
    doubao: `豆包会员生图 · ${$("#doubaoImageModelSelect")?.value || "doubao-seedream-5.5"}`,
    custom: `自定义生图 · ${($("#customImageModelInput")?.value || "待填写模型").trim()}`,
  };
  $("#providerImageSummary").textContent = imageMode === "auto"
    ? `自动跟随 → ${imageSummaryMap[effectiveImage] || ""}`
    : (imageSummaryMap[effectiveImage] || "");
}

function populateProviderForm(config) {
  if (!config) return;
  providerFormState.config = config;
  providerFormState.llmProvider = config.llmProvider || "codex";
  providerFormState.clearMinimaxApiKey = false;
  providerFormState.clearMinimaxImageApiKey = false;
  providerFormState.clearDoubaoImageApiKey = false;
  providerFormState.clearCustomLlmApiKey = false;
  providerFormState.clearCustomImageApiKey = false;

  $("#minimaxRegionSelect").value = config.minimax?.region || "cn";
  if ($("#antigravityDefaultModelSelect")) {
    $("#antigravityDefaultModelSelect").value = config.antigravity?.defaultModel || "gemini-4-neon";
  }
  if ($("#antigravityEffortSelect")) {
    $("#antigravityEffortSelect").value = config.antigravity?.reasoningEffort || "high";
  }
  if ($("#antigravityCliPathInput")) {
    $("#antigravityCliPathInput").value = config.antigravity?.cliPath || "";
  }
  $("#minimaxBaseUrlInput").value = config.minimax?.baseUrl || "https://api.minimax.cn/v1";
  $("#minimaxDefaultModelSelect").value = config.minimax?.defaultModel || "MiniMax-M4";
  $("#minimaxCustomModelsInput").value = (config.minimax?.customModels || []).join(", ");
  $("#minimaxApiKeyInput").value = "";
  $("#minimaxApiKeyHint").textContent = config.minimax?.hasApiKey
    ? `已配置：${config.minimax.apiKeyMask}${config.minimax.apiKeySource === "env" ? "（环境变量）" : ""}`
    : "未配置";
  $("#clearMinimaxApiKeyBtn").hidden = config.minimax?.apiKeySource !== "saved";

  if ($("#magpieRoutingStrategySelect")) {
    $("#magpieRoutingStrategySelect").value = config.magpie?.routingStrategy || "order";
  }
  providerFormState.magpieDefaultModel = config.magpie?.defaultModel || "magpie-auto";
  providerFormState.magpieAccounts = (Array.isArray(config.magpie?.accounts) ? config.magpie.accounts : []).map((acc) => {
    const presetMeta = findMagpiePresetMeta(acc.preset);
    const presetSet = new Set(presetMeta?.models || []);
    const extraModels = (Array.isArray(acc.models) ? acc.models : []).filter((m) => !presetSet.has(m));
    return {
      id: acc.id,
      preset: acc.preset,
      name: acc.name,
      enabled: acc.enabled !== false,
      protocol: acc.protocol || "auto",
      baseUrl: acc.baseUrl || "",
      hasApiKey: Boolean(acc.hasApiKey),
      apiKeyMask: acc.apiKeyMask || "",
      draftApiKey: "",
      clearApiKey: false,
      defaultModel: acc.defaultModel || presetMeta?.defaultModel || "",
      customModelsText: acc.preset === "external_magpie"
        ? (Array.isArray(acc.models) ? acc.models : []).join(", ")
        : extraModels.join(", "),
    };
  });
  renderMagpieAccountsList();

  $("#imageProviderSelect").value = config.imageProvider || "auto";
  $("#minimaxImageModelSelect").value = config.minimax?.imageModel || "MiniMax-H3-Image";
  $("#minimaxImageAreaSelect").value = config.minimax?.imageArea || "4K";
  $("#minimaxImageBaseUrlInput").value = config.minimax?.imageBaseUrl || "";
  $("#minimaxImageApiKeyInput").value = "";
  $("#minimaxImageApiKeyHint").textContent = config.minimax?.hasImageApiKey
    ? `已单独配置：${config.minimax.imageApiKeyMask}`
    : config.minimax?.hasApiKey
      ? "留空将自动复用上方 MiniMax Key"
      : "未配置";
  $("#clearMinimaxImageApiKeyBtn").hidden = !config.minimax?.hasImageApiKey;

  if ($("#doubaoImageModelSelect")) {
    $("#doubaoImageModelSelect").value = config.magpie?.doubaoImageModel || "doubao-seedream-5.5";
    $("#doubaoImageAreaSelect").value = config.magpie?.doubaoImageArea || "2K";
    $("#doubaoImageBaseUrlInput").value = config.magpie?.doubaoImageBaseUrl || "";
    $("#doubaoImageApiKeyInput").value = "";
    const hasDoubaoInPool = providerFormState.magpieAccounts.some(
      (a) => a.enabled !== false && findMagpiePresetMeta(a.preset)?.vendor === "doubao" && a.hasApiKey,
    );
    $("#doubaoImageApiKeyHint").textContent = config.magpie?.hasDoubaoImageApiKey
      ? `已单独配置：${config.magpie.doubaoImageApiKeyMask}`
      : hasDoubaoInPool
        ? "留空自动复用上方豆包会员 Key"
        : "未配置";
    $("#clearDoubaoImageApiKeyBtn").hidden = !config.magpie?.hasDoubaoImageApiKey;
  }

  $("#customLlmNameInput").value = config.custom?.name || "自定义兼容 API";
  $("#customLlmWireApiSelect").value = config.custom?.wireApi || "responses";
  $("#customLlmBaseUrlInput").value = config.custom?.baseUrl || "";
  $("#customLlmModelsInput").value = (config.custom?.models || []).join(", ");
  $("#customLlmApiKeyInput").value = "";
  $("#customLlmApiKeyHint").textContent = config.custom?.hasApiKey ? `已保存：${config.custom.apiKeyMask}` : "未配置";
  $("#clearCustomLlmApiKeyBtn").hidden = !config.custom?.hasApiKey;

  $("#customImageBaseUrlInput").value = config.customImage?.baseUrl || "";
  $("#customImageModelInput").value = config.customImage?.model || "";
  $("#customImageApiKeyInput").value = "";
  $("#customImageApiKeyHint").textContent = config.customImage?.hasApiKey ? `已保存：${config.customImage.apiKeyMask}` : "留空复用第三方 Key";
  $("#clearCustomImageApiKeyBtn").hidden = !config.customImage?.hasApiKey;

  updateProviderFormVisibility();
}

function collectProviderFormPayload() {
  const customModels = $("#customLlmModelsInput").value
    .split(/[\r\n,，]+/u)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const payload = {
    llmProvider: providerFormState.llmProvider || "codex",
    imageProvider: $("#imageProviderSelect").value || "auto",
    antigravity: {
      cliPath: $("#antigravityCliPathInput")?.value?.trim() || "",
      defaultModel: $("#antigravityDefaultModelSelect")?.value || "gemini-4-neon",
      reasoningEffort: $("#antigravityEffortSelect")?.value || "high",
    },
    minimax: {
      region: $("#minimaxRegionSelect").value || "cn",
      baseUrl: $("#minimaxBaseUrlInput").value.trim(),
      apiKey: $("#minimaxApiKeyInput").value.trim() || undefined,
      clearApiKey: providerFormState.clearMinimaxApiKey,
      defaultModel: $("#minimaxDefaultModelSelect").value || "MiniMax-M4",
      customModels: $("#minimaxCustomModelsInput").value.trim(),
      imageModel: $("#minimaxImageModelSelect").value || "MiniMax-H3-Image",
      imageArea: $("#minimaxImageAreaSelect").value || "4K",
      imageBaseUrl: $("#minimaxImageBaseUrlInput").value.trim(),
      imageApiKey: $("#minimaxImageApiKeyInput").value.trim() || undefined,
      clearImageApiKey: providerFormState.clearMinimaxImageApiKey,
    },
    magpie: {
      routingStrategy: $("#magpieRoutingStrategySelect")?.value || "order",
      defaultModel: $("#magpieDefaultModelSelect")?.value || "magpie-auto",
      doubaoImageModel: $("#doubaoImageModelSelect")?.value || "doubao-seedream-5.5",
      doubaoImageArea: $("#doubaoImageAreaSelect")?.value || "2K",
      doubaoImageBaseUrl: $("#doubaoImageBaseUrlInput")?.value.trim() || "",
      doubaoImageApiKey: $("#doubaoImageApiKeyInput")?.value.trim() || undefined,
      clearDoubaoImageApiKey: providerFormState.clearDoubaoImageApiKey,
      accounts: providerFormState.magpieAccounts.map((acc) => ({
        id: acc.id,
        preset: acc.preset,
        name: trimText(acc.name) || findMagpiePresetMeta(acc.preset).shortLabel,
        enabled: acc.enabled !== false,
        protocol: acc.protocol || "auto",
        baseUrl: trimText(acc.baseUrl),
        sourceId: trimText(acc.draftApiKey) ? undefined : acc.sourceId || undefined,
        apiKey: trimText(acc.draftApiKey) || undefined,
        clearApiKey: Boolean(acc.clearApiKey),
        defaultModel: trimText(acc.defaultModel),
        models: splitModelText(acc.customModelsText),
      })),
    },
    custom: {
      name: $("#customLlmNameInput").value.trim() || "自定义兼容 API",
      baseUrl: $("#customLlmBaseUrlInput").value.trim(),
      apiKey: $("#customLlmApiKeyInput").value.trim() || undefined,
      clearApiKey: providerFormState.clearCustomLlmApiKey,
      wireApi: $("#customLlmWireApiSelect").value || "responses",
      defaultModel: customModels[0] || "",
      models: customModels,
    },
    customImage: {
      baseUrl: $("#customImageBaseUrlInput").value.trim(),
      model: $("#customImageModelInput").value.trim(),
      apiKey: $("#customImageApiKeyInput").value.trim() || undefined,
      clearApiKey: providerFormState.clearCustomImageApiKey,
    },
  };
  if (payload.llmProvider === "gemini") {
    const selected = providerFormState.geminiSources[$("#geminiSource").value];
    const preset = selected?.preset || "gemini_api";
    const model = $("#geminiModel").value;
    const accounts = payload.magpie.accounts;
    const existing = accounts.find((a) => selected?.id ? a.id === selected.id :
      a.preset === preset && a.baseUrl === (preset === "external_magpie" ? selected.baseUrl : "") && a.name === (selected?.name || "Gemini API"));
    const id = existing?.id || "mp_gemini_" + Date.now().toString(36);
    const account = {
      id, preset, enabled: true, protocol: "auto",
      name: selected?.name || "Gemini API", defaultModel: model,
      models: selected?.models || [], sourceId: selected?.sourceId,
      baseUrl: preset === "external_magpie" ? selected.baseUrl : "",
      apiKey: selected ? undefined : $("#geminiKey").value.trim(),
    };
    payload.llmProvider = "magpie";
    payload.magpie.accounts = [account, ...accounts.filter((a) => a.id !== id).map((a) => ({ ...a, enabled: false }))];
    payload.magpie.defaultModel = id + "/" + model;
  }
  return payload;
}

function renderConnectionActions() {
  const f = providerFormState;
  const native = f.llmProvider === "codex";
  const isAntigravity = f.llmProvider === "antigravity";
  const currentNative = !state.codexStatus.llmProvider || state.codexStatus.llmProvider === "codex";
  const login = native && currentNative && !state.codexStatus.canRun;
  const authenticating = login && state.codexStatus.phase === "authenticating";
  const busy = f.saving || f.testing || f.scanning || f.loading || f.antigravityActionBusy;
  const setup = f.step === 2;
  $("#connectionBody").inert = busy;
  $("#geminiBilling").hidden = f.scanning;
  $("#connectionExtras").hidden = f.scanning;
  $("#backProviderBtn").hidden = f.step === 1 || f.step === 4;
  $("#backProviderBtn").disabled = busy;
  $("#cancelSettingsBtn").hidden = f.step === 2 || f.step === 3;
  $("#cancelSettingsBtn").textContent = f.step === 4 ? "返回工作台" : "关闭";
  $("#cancelSettingsBtn").className = f.step === 4 ? "primary-button" : "secondary-button";
  $("#closeSettingsBtn").disabled = f.saving || f.antigravityActionBusy;
  $("#testProviderBtn").hidden = !setup || login;
  $("#testProviderBtn").disabled = busy
    || (f.llmProvider === "gemini" && $("#geminiSource").value === "manual" && !$("#geminiKey").value.trim())
    || (isAntigravity && !f.antigravityDetection?.canRun);
  $("#testProviderBtn").textContent = f.testing ? "正在测试…" : f.scanning ? "正在检测…" : native ? "下一步" : "测试连接";
  $("#loginCodexBtn").hidden = !(setup && login);
  $("#loginCodexBtn").textContent = authenticating ? "等待登录…" : "登录 ChatGPT";
  $("#loginCodexBtn").disabled = busy || authenticating;
  $("#saveProviderBtn").hidden = f.step !== 3;
  $("#saveProviderBtn").disabled = busy;
  $("#saveProviderBtn").textContent = f.saving ? "正在切换…" : "保存并切换";
  $("#connectionFootnote").textContent = setup && !native
    ? (isAntigravity ? "测试会通过本机官方 agy ACP 通道发送简短验证消息。" : "测试会发送简短请求，可能消耗少量额度。")
    : "";
  $("#nativeHelp").textContent = !currentNative ? "确认切换后会检查本机的 ChatGPT 账号。如果尚未登录，会在这里提示你登录。"
    : login ? "请登录 ChatGPT。浏览器登录完成后，回到这里继续。" : "已登录 ChatGPT，可以继续使用这个账号。";
  $("#refreshCodexBtn").hidden = !currentNative;
}

function showConnectionStep(step) {
  const f = providerFormState;
  f.step = step;
  const name = { antigravity: "Google 会员（Antigravity）", gemini: "Gemini API", codex: "ChatGPT / Codex", magpie: "其他服务", minimax: "MiniMax", custom: "自定义接口" }[f.llmProvider];
  $("#connectionQuestion").textContent = ["", "你想使用哪个助手？", "连接 " + name, "确认使用这个助手？", "接入成功"][step];
  $$(".connection-steps li").forEach((el, i) => {
    const done = step > i + 1;
    el.classList.toggle("done", done);
    el.setAttribute("aria-current", step === i + 1 ? "step" : "false");
    el.querySelector("b").textContent = done ? "✓" : String(i + 1);
  });
  $("#llmProviderTabs").hidden = step !== 1;
  $("#connectionSetup").hidden = step !== 2;
  $("#connectionReview").hidden = step < 3;
  $("#connectionReview").classList.toggle("connected", step === 4);
  $("#connectionResults").replaceChildren();
  setDialogStatus("#settingsStatus");
  renderConnectionActions();
  $(".settings-dialog").scrollTop = 0;
  if (!f.loading && !$("#connectionBody").inert) $("#connectionQuestion").focus({ preventScroll: true });
}

function chooseConnection(provider) {
  const f = providerFormState;
  if (!f.config || f.loading) return;
  if (provider !== f.llmProvider) {
    $("#connectionExtras").open = false;
    $("#imageSettings").open = false;
    populateProviderForm(f.config);
    $("#geminiKey").value = "";
    $("#magpieDiscoverBanner").hidden = true;
  }
  f.llmProvider = provider;
  updateProviderFormVisibility();
  showConnectionStep(2);
  if (provider === "gemini") scanLocalMagpieSources();
  if (provider === "antigravity") scanAntigravityEnvironment();
}

function connectionError(message) {
  const msg = String(message || "");
  if (/401|403|invalid.*key|key.*invalid|unauthori[sz]ed|permission.denied/i.test(msg)) return "密钥无效或没有权限，请核对密钥和服务权限后重试。";
  if (/429|quota|rate.limit|resource.exhausted/i.test(msg)) return "请求过多或额度不足，请检查可用额度或稍后重试。";
  if (/fetch failed|timeout|超时|ENOTFOUND|ECONN/i.test(msg)) return "无法访问服务，请检查网络和服务地址后重试。";
  if (/404|model.*not found/i.test(msg)) return "未找到所选模型，请换一个模型再试。";
  return msg.slice(0, 220) || "请检查连接方式后重试。";
}

function showConnectionResults(details) {
  $("#connectionResults").replaceChildren(...details.map((item) => {
    const row = document.createElement("p");
    row.className = item.ok ? "passed" : "failed";
    row.textContent = (item.ok ? "测试通过 · " : "测试失败 · ") + item.label +
      (item.ok ? "  " + (item.model || "") : "  " + connectionError(item.message));
    return row;
  }));
}

async function testAiProviderConfig() {
  const f = providerFormState;
  if (f.step !== 2 || f.testing || f.saving || f.scanning) return;
  const session = f.session;
  const payload = collectProviderFormPayload();
  const native = payload.llmProvider === "codex";
  f.testing = true;
  renderConnectionActions();
  $("#connectionResults").replaceChildren();
  setDialogStatus("#settingsStatus", native ? "正在检查账号…" : "正在等待助手回复，当前连接保持不变…");
  try {
    let result;
    if (native) {
      if (state.codexStatus.llmProvider === "codex" && !(await loadCodexStatus(true)).canRun) throw new Error("请先登录 ChatGPT。");
      result = { ok: true };
    } else {
      result = await api.testAiProviderConnection(payload);
    }
    if (session !== f.session) return;
    const details = result?.magpieDetails || [];
    const failures = details.filter((d) => !d.ok);
    if (failures.length) {
      if (details.length === 1) {
        setDialogStatus("#settingsStatus", failures[0].label + " 测试失败，尚未切换。" + connectionError(failures[0].message), "error");
        return;
      }
      showConnectionResults(details);
      setDialogStatus("#settingsStatus", failures.length === details.length
        ? "连接测试失败，尚未切换。请按提示修改后重试。"
        : "部分连接失败，尚未切换。请修正或取消勾选失败的服务后重试。", "error");
      $(".settings-dialog").scrollTop = $(".settings-dialog").scrollHeight;
      return;
    }
    if (!result?.ok) throw new Error(result?.llmMessage || result?.error || "没有收到助手的回复。");
    f.testedPayload = payload;
    showConnectionStep(3);
    if (details.length) showConnectionResults(details);
    else if (!native) showConnectionResults([{ label: result.model || $("#providerLlmSummary").textContent, ok: true }]);
    $("#reviewHint").textContent = (f.llmProvider === "antigravity"
      ? "切换后将通过本机官方 Antigravity CLI 消耗你的 Google 会员额度，原有 Codex 配置会保留。"
      : f.llmProvider === "gemini"
        ? "切换后仅使用 Gemini，其他账号的配置会保留。"
        : native ? "保存后将检查 ChatGPT 登录状态。" : "保存后，工作台会使用上面选择的助手。")
      + (result.imageConfigured === false ? "图片生成尚未配置。" : "图片生成未测试。");
  } catch (error) {
    if (session === f.session) setDialogStatus("#settingsStatus", "测试失败，尚未切换。" + connectionError(error.message), "error");
  } finally {
    if (session === f.session) {
      f.testing = false;
      renderConnectionActions();
    }
  }
}

async function saveAiProviderConfig() {
  const f = providerFormState;
  if (f.saving || f.step !== 3 || !f.testedPayload) return;
  const choice = f.llmProvider;
  f.saving = true;
  renderConnectionActions();
  setDialogStatus("#settingsStatus", "正在保存并切换助手…");
  try {
    const result = await api.saveAiProviderConfig(f.testedPayload);
    if (!result?.ok) throw new Error(result?.error || "保存配置失败");
    if (result.config) populateProviderForm(result.config);
    f.llmProvider = choice;
    if (result.status) state.codexStatus = result.status;
    if (choice === "gemini") state.runConfig.modelId = f.testedPayload.magpie.defaultModel;
    if (choice === "antigravity") {
      state.runConfig.modelId = f.testedPayload.antigravity?.defaultModel || "";
      state.runConfig.reasoningEffort = f.testedPayload.antigravity?.reasoningEffort || "high";
    }
    localStorage.removeItem("codex-model-catalog");
    if (Array.isArray(result.models) && result.models.length) {
      state.codexModels = result.models;
      state.codexModelsSource = "live";
      localStorage.setItem("codex-model-catalog", JSON.stringify({
        savedAt: Date.now(),
        accountLabel: state.codexStatus.accountLabel || "",
        models: state.codexModels,
      }));
    } else if (state.codexStatus.canRun) {
      await loadCodexModels(true).catch(() => {});
    } else {
      state.codexModels = [];
      state.codexModelsSource = "none";
    }
    renderCodexStatus();
    renderRunConfig();
    if (!result.status?.canRun || result.status.llmProvider !== f.testedPayload.llmProvider) {
      if (choice === "codex" && result.status?.phase === "login_required") {
        showConnectionStep(2);
        setDialogStatus("#settingsStatus", "已保存，登录 ChatGPT 后才能使用。");
      } else {
        setDialogStatus("#settingsStatus", "设置已保存，但接入失败。" + connectionError(result.status?.message), "error");
      }
      return;
    }
    showConnectionStep(4);
    $("#providerLlmSummary").textContent = result.status.providerLabel || result.status.accountLabel || "连接成功";
    $("#reviewHint").textContent = "已保存并切换。返回工作台即可使用。";
    f.testedPayload = null;
    $("#geminiKey").value = "";
  } catch (error) {
    setDialogStatus("#settingsStatus", "接入失败。" + connectionError(error.message), "error");
  } finally {
    f.saving = false;
    renderConnectionActions();
  }
}

async function openSettingsModal(returnToUpload = false) {
  const f = providerFormState;
  const session = ++f.session;
  Object.assign(f, { loading: true, testing: false, scanning: false, testedPayload: null, config: null });
  state.settingsReturnToUpload = returnToUpload;
  if (returnToUpload) $("#uploadModalLayer").hidden = true;
  $("#settingsModalLayer").hidden = false;
  $("#geminiKey").value = "";
  $("#magpieDiscoverBanner").hidden = true;
  $$(".settings-dialog details").forEach((el) => { el.open = false; });
  showConnectionStep(1);
  setDialogStatus("#settingsStatus", "正在读取本机设置…");
  try {
    const result = await api.getAiProviderConfig();
    if (session !== f.session) return;
    if (!result?.ok || !result.config) throw new Error(result?.error || "无法读取设置，请关闭后重试。");
    populateProviderForm(result.config);
    if (result.status) state.codexStatus = result.status;
    renderCodexStatus();
    setDialogStatus("#settingsStatus");
  } catch (error) {
    if (session === f.session) setDialogStatus("#settingsStatus", error.message, "error");
  } finally {
    if (session === f.session) {
      f.loading = false;
      renderConnectionActions();
      $("#llmProviderTabs").inert = !f.config;
    }
  }
}

function closeSettingsModal() {
  const f = providerFormState;
  if (f.saving) return;
  f.session++;
  f.testedPayload = null;
  f.magpieAccounts = [];
  $$(".settings-dialog input[type=password]").forEach((input) => { input.value = ""; });
  $("#settingsModalLayer").hidden = true;
  const returnToUpload = state.settingsReturnToUpload;
  state.settingsReturnToUpload = false;
  if (returnToUpload) openUploadModal();
}

async function chooseNarrationFile() {
  const result = await api.chooseNarration();
  if (!result.ok) {
    setDialogStatus("#segmentationStatus", result.error, "error");
    return;
  }
  if (result.canceled) return;
  state.selectedNarration = result.file;
  state.projectNameEdited = false;
  renderSelectedNarration();
  setDialogStatus("#segmentationStatus");
}

async function chooseProjectCanvasFile() {
  const result = await api.chooseProjectCanvas();
  if (!result?.ok) {
    setDialogStatus("#segmentationStatus", result?.error || "无法选择项目思路画布。", "error");
    return;
  }
  if (result.canceled) return;
  state.selectedProjectCanvas = result.file;
  renderSelectedProjectCanvas();
  setDialogStatus("#segmentationStatus");
}

function clearProjectCanvasFile() {
  if (state.uploadBusy) return;
  state.selectedProjectCanvas = null;
  renderSelectedProjectCanvas();
}

async function inspectDroppedNarration(file) {
  const sourcePath = api.getDroppedFilePath(file);
  if (!sourcePath) {
    setDialogStatus("#segmentationStatus", "无法读取拖入文件的本地路径。", "error");
    return;
  }
  const result = await api.inspectNarration(sourcePath);
  if (!result.ok) {
    setDialogStatus("#segmentationStatus", result.error, "error");
    return;
  }
  state.selectedNarration = result.file;
  state.projectNameEdited = false;
  renderSelectedNarration();
  setDialogStatus("#segmentationStatus");
}

function setUploadBusy(busy) {
  state.uploadBusy = busy;
  $("#uploadModalLayer").setAttribute("aria-busy", String(busy));
  $("#startSegmentationBtn").disabled = busy;
  $("#cancelUploadBtn").disabled = false;
  $("#closeUploadBtn").disabled = false;
  $("#replaceFileBtn").disabled = busy;
  $("#chooseProjectCanvasBtn").disabled = busy;
  $("#clearProjectCanvasBtn").disabled = busy;
  $("#uploadSettingsBtn").disabled = busy;
  $("#projectNameInput").disabled = busy;
  $("#uploadDropzone").disabled = busy;
  renderRunConfig();
  $("#startSegmentationBtn").textContent = busy ? "正在拆分……" : "拆分成单元";
  $("#cancelUploadBtn").textContent = busy ? "后台运行" : "取消";
  $("#closeUploadBtn").setAttribute("aria-label", busy ? "关闭窗口并在后台继续" : "关闭");
  if (currentUnit()) renderUnitRender(currentUnit(), currentProject());
  renderCodexStatus();
}

async function checkNativeConnection(startLogin) {
  const f = providerFormState;
  const session = f.session;
  if (f.testing) return;
  f.testing = true;
  renderConnectionActions();
  setDialogStatus("#settingsStatus", startLogin ? "正在打开 ChatGPT 登录页…" : "正在检查登录状态…");
  try {
    if (startLogin) {
      const result = await api.startCodexLogin();
      if (!result.ok) throw new Error(result.error);
      if (result.status) state.codexStatus = result.status;
      renderCodexStatus();
    } else {
      await loadCodexStatus(true);
    }
    if (session !== f.session) return;
    const status = state.codexStatus;
    setDialogStatus("#settingsStatus", status.canRun ? "登录成功，请点「下一步」。"
      : startLogin ? "请在浏览器中完成登录。" : (status.message || "请先登录 ChatGPT。"),
      status.canRun ? "success" : status.phase === "error" ? "error" : "");
  } catch (error) {
    if (session === f.session) setDialogStatus("#settingsStatus", connectionError(error.message), "error");
  } finally {
    if (session === f.session) {
      f.testing = false;
      renderConnectionActions();
    }
  }
}

async function startSegmentation() {
  if (!state.selectedNarration) {
    setDialogStatus("#segmentationStatus", "请先选择一份口播文稿。", "error");
    return;
  }
  if (state.uploadBusy) return;
  if (anyUnitPreparationIsBusy()) {
    setDialogStatus("#segmentationStatus", "已有单元的动画准备或素材复核仍在运行，请等待完成。", "error");
    return;
  }
  setUploadBusy(true);
  try {
    const segmentationMode = $("#segmentationModeSelect")?.value || "intelligent";
    if (segmentationMode !== "paragraphs") {
    setDialogStatus("#segmentationStatus", "正在确认智能助手与登录状态……");
    const codexStatus = await loadCodexStatus(true);
    if (!codexStatus.canRun) {
      setDialogStatus("#segmentationStatus", `${codexStatus.message}；已选择的文稿不会丢失。`, "error");
      openSettingsModal(true);
      return;
    }
    if (!state.codexModels.length) await loadCodexModels(true);
    }
    setDialogStatus("#segmentationStatus", "正在按拆分规则生成单元；本轮只创建正文、拆分说明、单元信息和空素材或输出文件夹……");
    const result = await api.runSegmentation({
      segmentationMode,
      sourcePath: state.selectedNarration.path,
      sourceCanvasPath: state.selectedProjectCanvas?.path || "",
      projectName: $("#projectNameInput").value.trim() || state.selectedNarration.baseName,
      modelId: state.runConfig.modelId,
      reasoningEffort: state.runConfig.reasoningEffort,
      serviceTier: state.runConfig.serviceTier,
    });
    if (!result.ok) throw new Error(result.error);
    state.selectedNarration = null;
    state.selectedProjectCanvas = null;
    state.projectNameEdited = false;
    $("#projectNameInput").value = "";
    $("#uploadModalLayer").hidden = true;
    try {
      await refreshProjects(result.projectId);
      showToast(`项目“${result.projectName}”已创建，共 ${result.totalUnits} 个单元`);
    } catch (refreshError) {
      console.error("项目已创建，但界面刷新失败", refreshError);
      showToast(`项目“${result.projectName}”已创建；重新打开工作台即可读取`);
    }
  } catch (error) {
    setDialogStatus("#segmentationStatus", error.message, "error");
    if ($("#uploadModalLayer").hidden) showToast(`后台拆分失败：${error.message}`);
  } finally {
    setUploadBusy(false);
    loadCodexStatus().catch(() => {});
  }
}

const UNIT_MATERIAL_TYPES = {
  image: { label: "图片", extensions: [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"] },
  video: { label: "视频", extensions: [".mp4", ".mov", ".webm", ".m4v"] },
  audio: { label: "音频", extensions: [".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"] },
};
const UNIT_MATERIAL_CLIPBOARD_TYPES = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };
let unitMaterialDraft = null;

function taskMaterialRequests(job) {
  if (job.materialRequests?.length) return job.materialRequests;
  const blockers = job.preflight?.hardBlockers?.filter((blocker) =>
    ["missing_required_real_media", "ambiguous_user_material_mapping"].includes(blocker.code));
  if (job.phase === "preflight" && blockers?.length) return blockers.map((blocker) => ({
    title: blocker.detail, instructions: blocker.requiredAction, kind: "media",
  }));

  // Older tasks saved only a prose message. Recover explicitly named attachments and keep the full request visible.
  const message = String(job.message || "");
  const requests = [];
  for (const match of message.matchAll(/(?:原始附件|图片附件|参考图片|[一二三四五六七八九十\d]+张(?:图片|图))\s*[（(]([^（）()。\n]{2,360})[）)]/gu)) {
    for (const title of match[1].split(/[、，,]/u).map((name) => name.trim()).filter(Boolean)) {
      requests.push({ title, kind: "image", fromPlanOrder: true });
    }
  }
  const video = message.match(/(?:并将|并把|并提供|另需|以及)([^。；\n，]{2,100}?(?:视频|片段))(?=[\s，。；]|提供|上传|导入|交给|$)/u);
  if (video) requests.push({ title: video[1].trim(), kind: "video" });
  return requests.length ? [...new Map(requests.map((entry) => [entry.title, entry])).values()]
    : [{ title: "任务要求的素材", instructions: "按上方说明添加所需素材。", kind: "media" }];
}

function requirementMaterialRows(unit) {
  return materialSlots(unit).filter((slot) => slotId(slot) && !slotIsDecoration(slot) && !slotIsReady(slot)).map((slot) => {
    const existing = slotFiles(slot);
    const status = normalizedRenderStatus(slot.status);
    return {
      id: slotId(slot), title: slot.title, instructions: slot.instructions, type: slotTypeLabel(slot),
      extensions: acceptedExtensions(slot).map((entry) => entry.startsWith(".") || entry.includes("/") ? entry : `.${entry}`),
      existing, present: existing.length > 0 && ["uploaded_pending_validation", "pending_validation"].includes(status),
      files: [],
    };
  });
}

function unitMaterialFileCard(file, index) {
  const name = file.name || file.relativePath || "已导入素材";
  const sourcePath = file.sourcePath || file.path || "";
  const kind = previewKind({ kind: file.kind, name: sourcePath || name });
  const url = file.objectUrl || (sourcePath ? atomicPathToPreviewUrl(sourcePath) : "");
  const src = escapeHtml(url);
  const label = escapeHtml(name);
  const attributes = `src="${src}" data-unit-material-preview data-preview-path="${escapeHtml(sourcePath)}"`;
  let preview = "";
  if (src && kind === "image") preview = `<img ${attributes} alt="${label}" loading="lazy" />`;
  if (src && kind === "video") preview = `<video ${attributes} controls preload="metadata" playsinline aria-label="${label}"></video>`;
  if (src && kind === "audio") preview = `<audio ${attributes} controls preload="metadata" aria-label="${label}"></audio>`;
  return `<figure class="unit-material-file ${preview ? `preview-${kind}` : ""}">
    ${preview}
    <figcaption><span title="${label}">${label}</span>
      ${index === undefined ? "" : `<button type="button" data-unit-material-remove="${index}" aria-label="移除${label}">×</button>`}
    </figcaption>
    <small data-unit-material-preview-status role="status"></small>
  </figure>`;
}

function selectUnitMaterialRow(draft, index) {
  if (!draft.rows[index]) return;
  draft.activeRow = index;
  const rows = $("#unitMaterialRows").children;
  for (let position = 0; position < rows.length; position++) {
    rows[position].classList.toggle("is-paste-target", position === index);
  }
}

function renderUnitMaterialDialog(draft) {
  if (unitMaterialDraft !== draft) return;
  const { rows, busy, error, message } = draft;
  $("#unitMaterialTarget").textContent = draft.unitLabel;
  $("#unitMaterialMessage").textContent = message;
  const root = $("#unitMaterialRows");
  while (root.children.length > rows.length) root.lastElementChild.remove();
  for (const [index, row] of rows.entries()) {
    const options = (draft.options || []).map((file, fileIndex) => ({ file, fileIndex }))
      .filter(({ file }) => unitMaterialAccepts(row, file.sourcePath));
    const markup = `
      <div><strong>${escapeHtml(row.title)}</strong><small>${escapeHtml(row.type)}
        ${row.instructions ? ` · ${escapeHtml(row.instructions)}` : ""}</small></div>
      <div class="unit-material-import">
        <div class="unit-material-dropzone" tabindex="0" aria-label="为${escapeHtml(row.title)}拖入素材或按 Ctrl+V 粘贴">
          拖入素材 <kbd>Ctrl+V</kbd> 粘贴
        </div>
        <button type="button" data-unit-material-pick="${index}">从文件夹选择</button>
      </div>
      ${options.length ? `<select data-unit-material-source="${index}" aria-label="为${escapeHtml(row.title)}选择已有素材">
        <option value="">选用已有素材</option>
        ${options.map(({ file, fileIndex }) => `<option value="${fileIndex}">${escapeHtml(file.name)}</option>`).join("")}
      </select>` : ""}
      ${row.existing?.length || row.files.length ? `<div class="unit-material-files">
        ${(row.existing || []).map((file) => unitMaterialFileCard(file)).join("")}
        ${row.files.map(unitMaterialFileCard).join("")}
      </div>` : ""}`;
    let section = root.children[index];
    if (!section) {
      section = document.createElement("section");
      section.className = "unit-material-row";
      section.dataset.unitMaterialRow = index;
      root.append(section);
    }
    if (section.unitMaterialMarkup !== markup) {
      const focused = section.contains(document.activeElement);
      section.innerHTML = markup;
      section.unitMaterialMarkup = markup;
      if (focused) section.querySelector(".unit-material-dropzone").focus({ preventScroll: true });
    }
    for (const control of section.querySelectorAll("button, select")) control.disabled = busy;
  }
  if (rows.length) {
    const firstMissing = rows.findIndex((row) => !row.present && !row.files.length);
    selectUnitMaterialRow(draft, rows[draft.activeRow] ? draft.activeRow : Math.max(0, firstMissing));
  }
  const ready = rows.length > 0 && rows.every((row) => row.present || row.files.length);
  $("#unitMaterialStatus").textContent = error || (busy ? draft.progress || "正在读取任务…" : ready ? "素材已齐，可以确认继续。" : "");
  $("#submitUnitMaterialsBtn").disabled = busy || !ready;
  for (const button of $("#unitMaterialDialog").querySelectorAll("[data-unit-material-close]")) button.disabled = busy && draft.submitting;
}

async function openUnitMaterialDialog(project, unit, view) {
  const dialog = $("#unitMaterialDialog");
  if (dialog.open) return;
  clearUnitMaterialDraft();
  window.Studio?.view?.pause();
  const job = waitingUnitMaterialJob(unit, project);
  const draft = {
    target: unitProductionTarget(project, unit, job || {}),
    unitLabel: `${unit.id} · ${unit.title || unit.topic || ""}`,
    message: view.message, rows: job ? [] : requirementMaterialRows(unit), busy: Boolean(job), error: "", previousFiles: [],
  };
  unitMaterialDraft = draft;
  renderUnitMaterialDialog(draft);
  dialog.showModal();
  if (!job) {
    if (!draft.rows.length) {
      draft.error = "当前单元没有可提交的缺项，请刷新任务状态后重试。";
      renderUnitMaterialDialog(draft);
    }
    return;
  }
  try {
    const result = await api.inspectUnitProduction({ projectId: project.id, unitId: unit.id });
    if (!result?.ok) throw new Error(result?.error || "读取制作任务失败。");
    const fresh = result.jobs?.find((entry) => entry.renderJobId === draft.target.renderJobId
      && entry.taskInstanceId === draft.target.taskInstanceId);
    if (!fresh || atomicJobStatus(fresh) !== "waiting_materials") throw new Error("任务状态已经变化，请刷新后重试。");
    draft.message = fresh.message || draft.message;
    draft.rows = taskMaterialRequests(fresh).map((entry) => {
      const type = UNIT_MATERIAL_TYPES[entry.kind];
      return { ...entry, files: [], type: type?.label || "图片、视频或音频",
        extensions: type?.extensions || Object.values(UNIT_MATERIAL_TYPES).flatMap(({ extensions }) => extensions) };
    });
    draft.previousFiles = (fresh.userMaterials || []).map((entry) => ({
      sourcePath: entry.path, note: entry.note, name: entry.originalName || entry.name,
    }));
    if (api.listUnitMaterialOptions) {
      const options = await api.listUnitMaterialOptions(draft.target);
      if (!options?.ok) throw new Error(options?.error || "已有素材读取失败，可以继续拖入本地文件。");
      let planImage = 0;
      draft.options = (options.files || []).filter((file) => file.path).map((file) => ({
        ...file, sourcePath: file.path, name: file.origin === "plan" ? `对话图片 ${++planImage} · ${file.name}` : file.name,
      }));
      const planImages = draft.options.filter((file) => file.origin === "plan");
      const orderedRows = draft.rows.filter((row) => row.fromPlanOrder);
      if (orderedRows.length === planImages.length) orderedRows.forEach((row, index) => row.files.push(planImages[index]));
      const timelineVideos = draft.options.filter((file) => file.origin === "timeline");
      const presenterRows = draft.rows.filter((row) => row.kind === "video" && /真人|口播|时间线/u.test(row.title));
      if (presenterRows.length === 1) presenterRows[0].files.push(...timelineVideos);
    }
  } catch (error) {
    draft.error = error.message;
  } finally {
    draft.busy = false;
    renderUnitMaterialDialog(draft);
  }
}

function unitMaterialAccepts(row, filename, mime = "") {
  if (!row.extensions.length) return true;
  return row.extensions.some((extension) => {
    const type = extension.toLowerCase();
    if (type.startsWith(".")) return filename.toLowerCase().endsWith(type);
    return type.endsWith("/*") ? mime.startsWith(type.slice(0, -1)) : mime === type;
  });
}

function stageUnitMaterialFiles(index, files, { clipboard = false } = {}) {
  const draft = unitMaterialDraft;
  const row = draft?.rows[index];
  if (!row || draft.busy || !files.length) return;
  const rejected = [];
  for (const file of files) {
    let sourcePath;
    try { sourcePath = api.getDroppedFilePath(file); } catch {}
    const pastedImage = clipboard && !sourcePath && UNIT_MATERIAL_CLIPBOARD_TYPES[file.type];
    const name = pastedImage ? `粘贴图片${pastedImage}` : file.name;
    if (!unitMaterialAccepts(row, name, file.type) || (!sourcePath && !pastedImage)) rejected.push(file.name || "剪贴板内容");
    else if (pastedImage) row.files.push({ name, clipboardFile: file, objectUrl: URL.createObjectURL(file) });
    else if (!row.files.some((entry) => entry.sourcePath?.toLowerCase() === sourcePath.toLowerCase())) row.files.push({ sourcePath, name });
  }
  selectUnitMaterialRow(draft, index);
  draft.error = rejected.length ? `无法为「${row.title}」添加 ${rejected.join("、")}。请选择对应类型的本地文件。` : "";
  renderUnitMaterialDialog(draft);
}

function clipboardImageDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result), { once: true });
    reader.addEventListener("error", () => reject(new Error("无法读取粘贴的图片。")), { once: true });
    reader.readAsDataURL(file);
  });
}

function releaseUnitMaterialFile(file) {
  if (file.objectUrl) URL.revokeObjectURL(file.objectUrl);
}

function clearUnitMaterialDraft() {
  for (const row of unitMaterialDraft?.rows || []) row.files.forEach(releaseUnitMaterialFile);
  $("#unitMaterialRows").replaceChildren();
  $("#unitMaterialFileInput").value = "";
  unitMaterialDraft = null;
}

async function submitUnitMaterials(event) {
  event.preventDefault();
  const draft = unitMaterialDraft;
  if (!draft || draft.busy || $("#submitUnitMaterialsBtn").disabled) return;
  const { target } = draft;
  draft.busy = true;
  draft.submitting = true;
  draft.error = "";
  draft.progress = "正在保存素材…";
  renderUnitMaterialDialog(draft);
  try {
    for (const row of draft.rows) for (const file of row.files) {
      if (!file.clipboardFile || file.sourcePath) continue;
      if (file.clipboardFile.size > 10 * 1024 * 1024) throw new Error("单张粘贴图片最多 10 MB。可以从文件夹选择原文件。");
      const dataUrl = await clipboardImageDataUrl(file.clipboardFile);
      const result = await api.stageUnitClipboardImage({ name: file.name, dataUrl });
      if (!result?.ok || !result.file?.path) throw new Error(result?.error || "无法保存粘贴的图片。");
      file.sourcePath = result.file.path;
    }
    if (target.taskInstanceId) {
      const materials = new Map(draft.previousFiles.filter((file) => file.sourcePath && file.note)
        .map((file) => [file.sourcePath.toLowerCase(), { ...file }]));
      for (const row of draft.rows) for (const file of row.files) {
        const key = file.sourcePath.toLowerCase();
        const previous = materials.get(key);
        const note = [row.title, row.instructions].filter(Boolean).join("。");
        materials.set(key, { sourcePath: file.sourcePath, name: file.name, note: previous ? `${previous.note}\n${note}` : note });
      }
      const userMaterials = [...materials.values()];
      const signature = JSON.stringify(userMaterials);
      if (draft.submission?.signature !== signature) draft.submission = { signature, requestId: crypto.randomUUID() };
      const result = await api.controlUnitProduction({ ...target, action: "materials", userMaterials, requestId: draft.submission.requestId });
      if (!result?.ok) throw new Error(result?.error || "保存素材失败。");
      $("#unitMaterialDialog").close();
      showToast(`${target.unitId} 的素材已保存，原制作任务已排队继续`);
      await refreshProjectsPreservingSelection().catch(() => {});
      return;
    }
    for (const row of draft.rows) {
      if (!row.files.length) continue;
      const sourcePaths = row.files.map((file) => file.sourcePath);
      const result = await api.importUnitMaterial({ ...target, slotId: row.id, sourcePaths });
      if (!result?.ok) throw new Error(result?.error || `「${row.title}」导入失败。`);
      row.existing = [...row.existing, ...(result.files || (result.file ? [result.file] : row.files.map(({ sourcePath, name }) => ({ path: sourcePath, name }))))];
      row.files.forEach(releaseUnitMaterialFile);
      row.files = [];
      row.present = true;
    }
    draft.progress = "正在复核素材…";
    renderUnitMaterialDialog(draft);
    const result = await recheckUnitMaterialsAfterImport(target.projectId, target.unitId);
    if (!result?.ready) {
      if (result?.status === "waiting_materials") {
        const unit = state.projects.find((item) => item.id === target.projectId)?.units.find((item) => item.id === target.unitId);
        if (unit) draft.rows = requirementMaterialRows(unit);
      }
      throw new Error(result?.message || "素材还未通过复核，请根据要求补充后重试。");
    }
    $("#unitMaterialDialog").close();
    await startUnitRender(target.unitId, target.projectId);
  } catch (error) {
    draft.error = error.message;
  } finally {
    draft.busy = false;
    draft.submitting = false;
    renderUnitMaterialDialog(draft);
  }
}

function bindUnitMaterialDialog() {
  const dialog = $("#unitMaterialDialog");
  const rows = $("#unitMaterialRows");
  const picker = $("#unitMaterialFileInput");
  $("#unitMaterialForm").addEventListener("submit", submitUnitMaterials);
  dialog.addEventListener("close", () => { if (!dialog.open) clearUnitMaterialDraft(); });
  dialog.addEventListener("cancel", (event) => { if (unitMaterialDraft?.submitting) event.preventDefault(); });
  dialog.addEventListener("click", (event) => {
    if (event.target.closest("[data-unit-material-close]") && !unitMaterialDraft?.submitting) dialog.close();
  });
  dialog.addEventListener("paste", (event) => {
    const draft = unitMaterialDraft;
    if (!draft || draft.busy) return;
    const files = Array.from(event.clipboardData?.files || []);
    if (!files.length) {
      for (const item of event.clipboardData?.items || []) {
        const file = item.kind === "file" ? item.getAsFile() : null;
        if (file) files.push(file);
      }
    }
    event.preventDefault();
    if (!files.length) {
      draft.error = "剪贴板里没有可导入的图片或文件。";
      renderUnitMaterialDialog(draft);
      return;
    }
    const element = event.target.closest("[data-unit-material-row]");
    const index = element ? Number(element.dataset.unitMaterialRow) : draft.activeRow;
    stageUnitMaterialFiles(index, files, { clipboard: true });
  });
  dialog.addEventListener("error", async (event) => {
    const element = event.target;
    if (!element.matches?.("[data-unit-material-preview]")) return;
    const status = element.closest("figure").querySelector("[data-unit-material-preview-status]");
    const file = element.dataset.previewPath;
    if (element instanceof HTMLMediaElement && file && !element.dataset.previewRetry && api.studio?.proxy) {
      element.dataset.previewRetry = "true";
      status.textContent = "正在准备播放预览…";
      try {
        const result = await api.studio.proxy({ projectId: unitMaterialDraft?.target.projectId, path: file });
        if (!element.isConnected) return;
        if (!result?.ok || !result.value?.path) throw new Error("无法准备播放预览。");
        element.src = atomicPathToPreviewUrl(result.value.path);
        status.textContent = "";
        return;
      } catch {}
    }
    status.textContent = element instanceof HTMLMediaElement ? "无法播放此素材。" : "无法加载图片。";
  }, true);
  picker.addEventListener("change", () => stageUnitMaterialFiles(Number(picker.dataset.row), Array.from(picker.files)));
  rows.addEventListener("focusin", (event) => {
    const element = event.target.closest("[data-unit-material-row]");
    if (element && unitMaterialDraft) selectUnitMaterialRow(unitMaterialDraft, Number(element.dataset.unitMaterialRow));
  });
  rows.addEventListener("change", (event) => {
    const select = event.target.closest("[data-unit-material-source]");
    const draft = unitMaterialDraft;
    if (!select?.value || !draft || draft.busy) return;
    const file = draft.options[Number(select.value)];
    const row = draft.rows[Number(select.dataset.unitMaterialSource)];
    if (!row.files.some((entry) => entry.sourcePath === file.sourcePath)) row.files.push(file);
    draft.error = "";
    renderUnitMaterialDialog(draft);
  });
  rows.addEventListener("click", (event) => {
    const draft = unitMaterialDraft;
    if (!draft || draft.busy) return;
    const section = event.target.closest("[data-unit-material-row]");
    if (section) selectUnitMaterialRow(draft, Number(section.dataset.unitMaterialRow));
    const pick = event.target.closest("[data-unit-material-pick]");
    if (pick) {
      picker.dataset.row = pick.dataset.unitMaterialPick;
      picker.accept = draft.rows[Number(picker.dataset.row)].extensions.join(",");
      picker.value = "";
      picker.click();
    }
    const remove = event.target.closest("[data-unit-material-remove]");
    if (!remove) return;
    const index = Number(remove.closest("[data-unit-material-row]").dataset.unitMaterialRow);
    const [file] = draft.rows[index].files.splice(Number(remove.dataset.unitMaterialRemove), 1);
    if (file) releaseUnitMaterialFile(file);
    draft.error = "";
    renderUnitMaterialDialog(draft);
  });
  rows.addEventListener("dragover", (event) => {
    const row = event.target.closest("[data-unit-material-row]");
    if (!row || !Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = unitMaterialDraft?.busy ? "none" : "copy";
    if (!unitMaterialDraft?.busy) row.classList.add("dragover");
  });
  rows.addEventListener("dragleave", (event) => {
    const row = event.target.closest("[data-unit-material-row]");
    if (!(event.relatedTarget instanceof Node && row?.contains(event.relatedTarget))) row?.classList.remove("dragover");
  });
  dialog.addEventListener("drop", (event) => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    const row = event.target.closest("[data-unit-material-row]");
    if (!row) return;
    row.classList.remove("dragover");
    stageUnitMaterialFiles(Number(row.dataset.unitMaterialRow), Array.from(event.dataTransfer.files));
  });
}

async function importMaterialFiles(targetSlotId, files) {
  const project = currentProject();
  const unit = currentUnit();
  if (!project || !unit || !targetSlotId || !files.length) return;
  const sourcePaths = [...new Set(files.map((file) => {
    try {
      return api.getDroppedFilePath(file);
    } catch {
      return "";
    }
  }).filter(Boolean))];
  if (!sourcePaths.length) {
    showToast("无法读取所选文件的本地路径");
    return;
  }

  const busyKey = `${project.id}/${unit.id}/${targetSlotId}`;
  if (state.materialImportBusy.has(busyKey)) return;
  state.materialImportBusy.add(busyKey);
  renderMaterialRequirements(unit);
  let resumeAfterImport = false;
  let importedCount = 0;
  try {
    const result = await api.importUnitMaterial({
      projectId: project.id,
      unitId: unit.id,
      slotId: targetSlotId,
      sourcePath: sourcePaths[0],
      sourcePaths,
    });
    if (!result?.ok) throw new Error(result?.error || "素材导入失败");
    importedCount = Array.isArray(result.files) ? result.files.length : result.file ? 1 : 0;
    resumeAfterImport = result.readyForRecheck === true;
    await refreshProjectsPreservingSelection();
    showToast(resumeAfterImport
      ? `${unit.id} 的全部刚需素材已导入，正在自动复核；不会启动视频制作`
      : `${unit.id} 的素材槽位已导入 ${importedCount || sourcePaths.length} 个文件`);
  } catch (error) {
    showToast(`素材导入失败：${error.message}`);
    await refreshProjectsPreservingSelection().catch(() => {});
  } finally {
    state.materialImportBusy.delete(busyKey);
    const latest = currentUnit();
    if (latest) renderMaterialRequirements(latest);
  }
  if (resumeAfterImport) await recheckUnitMaterialsAfterImport(project.id, unit.id);
}

async function recheckUnitMaterialsAfterImport(targetProjectId, targetUnitId) {
  const project = state.projects.find((item) => item.id === targetProjectId);
  const unit = project?.units.find((item) => item.id === targetUnitId);
  if (!project || !unit || unitPreparationIsBusy(project.id, unit.id) || state.uploadBusy) {
    return { ready: false, message: "当前单元暂时无法复核，请稍后重试。" };
  }
  const operationId = beginUnitPreparationRun(
    project.id,
    unit.id,
    "material_recheck",
    "刚需素材已补齐，正在验证内容是否真正满足对应槽位……",
  );
  renderUnitPreparationState();
  try {
    const result = await api.recheckUnitMaterials({
      projectId: project.id,
      unitId: unit.id,
      operationId,
      modelId: state.runConfig.modelId || project.modelId || "",
      reasoningEffort: state.runConfig.reasoningEffort || project.reasoningEffort || "",
      serviceTier: state.runConfig.serviceTier || project.serviceTier || "",
    });
    if (!result?.ok) throw new Error(result?.error || "素材复核失败");
    if (result.operationId && result.operationId !== operationId) throw new Error("素材复核结果与当前操作不匹配");
    finishUnitPreparationRun(project.id, unit.id, operationId);
    renderUnitPreparationState();
    try {
      await refreshProjectsPreservingSelection();
      const latestProject = state.projects.find((item) => item.id === project.id);
      const latest = latestProject?.units.find((item) => item.id === unit.id);
      const view = latest ? unitRenderView(latest, latestProject) : null;
      const ready = result.status === "prepared" && view?.canRender && view.action !== "supplement_materials";
      const message = ready ? `${unit.id} 的刚需素材已验证，播放键已经解锁`
        : `${unit.id} 的素材仍未满足要求，请查看对应槽位的说明`;
      showToast(message);
      return { ready, status: result.status, message };
    } catch (refreshError) {
      console.error("素材复核已完成，但界面同步失败", refreshError);
      showToast(`${unit.id} 的素材复核已完成，但界面同步失败：${refreshError.message}`);
      return { ready: false, message: `素材复核已完成，但界面同步失败：${refreshError.message}` };
    }
  } catch (error) {
    const message = `素材复核失败：${error.message}`;
    finishUnitPreparationRun(project.id, unit.id, operationId, { error: message });
    renderUnitPreparationState();
    showToast(message);
    return { ready: false, message };
  } finally {
    loadCodexStatus().catch(() => {});
  }
}

async function proposeUnitAnimation(feedback = "", targetUnitId = currentUnit()?.id, media = {}) {
  const project = currentProject();
  const unit = project?.units.find((entry) => entry.id === targetUnitId);
  if (!unit) return;
  const key = chatScope(project, unit);
  if (state.chatOperations.has(key)) {
    showToast("这个单元的对话仍在处理中，请稍候再分析。");
    return false;
  }
  const runConfig = { ...state.runConfig };
  const conversation = currentChatConversation(currentChatKey(project, unit));
  const operationId = crypto.randomUUID();
  setUnitRenderBusy(project.id, unit.id, true);
  const run = { scope: key, operationId, key: currentChatKey(project, unit), hasFeedback: Boolean(feedback), message: "正在连接智能助手并读取当前原文与画布……" };
  state.chatOperations.set(key, run);
  state.unitAnimationPlanRuns.set(key, run);
  try {
    await paintUnitRenderStarting(project.id, unit.id);
    renderUnitsAndCurrent();
    renderCodexChat();
    if (run.stopping) return false;
    const status = await loadCodexStatus(true);
    if (run.stopping) return false;
    if (!status.canRun) throw new Error(status.message || "智能助手连接失败，请重试");
    run.message = "正在理解当前原文与画布，生成待确认的动画方案……";
    renderUnitsAndCurrent();
    run.sent = true;
    const request = api.proposeUnitAnimation({ projectId: project.id, unitId: unit.id, operationId, feedback, ...media, ...runConfig });
    void steerPendingChat(run, conversation);
    const result = await request;
    await run.steering;
    if (!result?.ok) {
      if (result?.stopped) return false;
      run.upstreamUnavailable = result?.upstreamUnavailable === true;
      throw new Error(result?.error || "动画方案分析失败");
    }
    run.completed = true;
    unit.animationPlan = result.plan;
    for (const item of conversation.messages) {
      const persisted = result.plan.messages?.find((row) => row.id === item.id);
      if (persisted) Object.assign(item, persisted);
    }
    state.unitAnimationPlanRuns.delete(key);
    await refreshProjectsPreservingSelection().catch((error) => console.error("同步动画方案失败", error));
    showToast("动画方案已显示在右侧，请确认或补充意见");
    return true;
  } catch (error) {
    const message = `动画方案分析未完成。${error.message}`;
    Object.assign(run, { error: true, message });
    conversation.messages.push({ role: "error", content: message, time: chatClock(), upstreamUnavailable: run.upstreamUnavailable });
    showToast(message);
    return false;
  }
  finally {
    if (!run.completed && run.additions?.length) {
      restoreChatDraft(run.key, run.additions);
      const ids = new Set(run.additions.map((item) => item.id));
      conversation.messages = conversation.messages.filter((item) => !ids.has(item.id));
    }
    if (!run.error) state.unitAnimationPlanRuns.delete(key);
    state.chatOperations.delete(key);
    setUnitRenderBusy(project.id, unit.id, false);
    renderUnitsAndCurrent();
    renderCodexChat();
  }
}

async function confirmAnimationPlan() {
  const project = currentProject();
  const unit = currentUnit();
  if (!unit?.animationPlan || state.chatBusy) return;
  const result = await api.confirmUnitAnimation({ projectId: project.id, unitId: unit.id, planId: unit.animationPlan.id });
  if (!result?.ok) { showToast(result?.error || "方案确认失败"); return; }
  unit.animationPlan = result.plan;
  renderCodexChat();
  await startUnitRender(unit.id);
}

async function paintUnitRenderStarting(projectId, unitId) {
  if (currentProject()?.id !== projectId || currentUnit()?.id !== unitId) return;
  for (const button of $$("#runUnitRenderBtn, [data-run-unit-render]")) {
    button.disabled = true;
    button.textContent = "正在启动……";
    button.setAttribute("aria-label", `${unitId}：正在启动制作`);
    const skillFooter = button.closest("#stTemplateFoot");
    if (skillFooter) skillFooter.__html = null;
  }
  if (document.hidden) return;
  await new Promise((resolve) => {
    const fallback = window.setTimeout(resolve, 100);
    window.requestAnimationFrame(() => window.setTimeout(() => {
      window.clearTimeout(fallback);
      resolve();
    }, 0));
  });
}

async function startUnitRender(targetUnitId = currentUnit()?.id, targetProjectId = currentProject()?.id) {
  const project = state.projects.find((item) => item.id === targetProjectId);
  const unit = project?.units.find((item) => item.id === targetUnitId);
  if (!project || !unit || unitRenderIsBusy(project.id, unit.id)) return;
  if (state.unitProductionBusy.has(`${project.id}/${unit.id}`)) return;
  if (unitPreparationIsBusy(project.id, unit.id)) {
    showToast("这个单元正在分析或复核素材；完成后即可开始制作。 ");
    return;
  }
  const view = unitRenderView(unit, project);
  if (view.action === "accept_output") {
    const job = view.job;
    await acceptUnitRenderJob({ projectId: project.id, unitId: unit.id, renderJobId: job.renderJobId,
      taskInstanceId: job.taskInstanceId, candidateVideoPath: atomicCurrentPlayableVideos(job)[0]?.path });
    return;
  }
  if (view.action === "supplement_materials") {
    await openUnitMaterialDialog(project, unit, view);
    return;
  }
  if ((unitUsesAnimationPlan(unit) || !view.action) && view.key !== "running" && view.action !== "view_outputs"
      && (!unit.animationPlan || unit.animationPlan.stale || unit.animationPlan.status !== "confirmed")) {
    const planRun = state.unitAnimationPlanRuns.get(`${project.id}/${unit.id}`);
    if (unit.animationPlan && !unit.animationPlan.stale && !planRun?.error) {
      renderCodexChat();
      const root = $("#chatMessages");
      const planMessage = $("#animationPlanMessage");
      if (root && planMessage) root.scrollTop += planMessage.getBoundingClientRect().top - root.getBoundingClientRect().top;
      showToast("请在右侧确认动画方案，或补充你的修改意见");
    }
    else if (planRun?.error && planRun.hasFeedback) await sendCodexChat();
    else await proposeUnitAnimation("", unit.id);
    return;
  }
  if (view.action === "resume") {
    const job = unitProductionJobs(unit).find((entry) => entry.exists && atomicStatusView(entry).resumable);
    if (job) await controlUnitProduction("resume", { projectId: project.id, unitId: unit.id, renderJobId: job.renderJobId, taskInstanceId: job.taskInstanceId });
    return;
  }
  if (view.action === "edit_scene") {
    const job = unitProductionJobs(unit).find(j => atomicJobStatus(j) === "awaiting_scene_review");
    window.Studio.sceneEditor.open(project, unit, job); return;
  }
  if (view.action === "review_keyframes") {
    const selected = currentUnitRenderJob(unit, project);
    const job = atomicJobStatus(selected || {}) === "awaiting_keyframe_review" ? selected
      : unitProductionJobs(unit).find((entry) => atomicJobStatus(entry) === "awaiting_keyframe_review");
    if (job) state.selectedRenderJobByUnit.set(unitRenderJobSelectionKey(project, unit), job.renderJobId);
    renderCodexChat();
    $("#unitKeyframeReview")?.scrollIntoView({ block: "nearest" });
    return;
  }
  if (view.action === "view_outputs") {
    state.previewMode = "outputs";
    renderPreview(unit);
    showToast("已切换到当前单元的输出结果；请选择独立任务继续验收或优化");
    return;
  }
  if (!view.canRender) {
    showToast(view.message);
    return;
  }
  if (!state.workspaceRoot) {
    showToast("开发快照不能制作动画，请在工程目录中运行工作台");
    return;
  }

  const operationId = createUnitOperationId("render", project.id, unit.id);
  const runConfig = {
    modelId: state.runConfig.modelId || project.modelId || "",
    reasoningEffort: state.runConfig.reasoningEffort || project.reasoningEffort || "",
    serviceTier: state.runConfig.serviceTier || project.serviceTier || "",
  };
  const renderConversation = currentChatConversation(currentChatKey(project, unit));
  const priorRenderState = unit.renderState ? { ...unit.renderState } : null;
  const start = { operationId, key: currentChatKey(project, unit) };
  const startKey = unitRenderJobSelectionKey(project, unit);
  state.renderStarts.set(startKey, start);
  unit._localRenderOperationId = operationId;
  setUnitRenderBusy(project.id, unit.id, true);
  unit.renderState = { ...(unit.renderState || {}), status: "starting",
    message: unit.directWorkflow?.free ? "正在准备本单元的文稿、理解和素材……" : "正在确认智能助手与当前单元动画方案……", progress: 0 };
  try {
    await paintUnitRenderStarting(project.id, unit.id);
    renderUnitsAndCurrent();
    renderCodexStatus();
    if (start.stopping) {
      unit.renderState = priorRenderState;
      return;
    }
    const codexStatus = await loadCodexStatus(true);
    if (!codexStatus.canRun) throw new Error(codexStatus.message || "智能助手尚未登录");
    if (window.Studio?.S?.doc?.projectId === project.id) await window.Studio.app.flushSave({ requireSaved: true });
    if (start.stopping) {
      unit.renderState = priorRenderState;
      return;
    }
    start.sent = true;
    const result = await api.runUnitRender({
      sourceSha256: unit.directWorkflow?.sourceSha256 || "",
      projectId: project.id,
      unitId: unit.id,
      operationId,
      ...runConfig,
    });
    if (result?.stopped) {
      unit.renderState = priorRenderState;
      await refreshProjectsPreservingSelection();
      showToast("已停止制作");
      return;
    }
    if (!result?.ok) throw new Error(result?.error || "动画制作失败");
    if (result.renderState) unit.renderState = { ...(unit.renderState || {}), ...result.renderState };
    if (result.status !== undefined) unit.renderState = { ...(unit.renderState || {}), status: result.status };
    if (result.message !== undefined) unit.renderState = { ...(unit.renderState || {}), message: result.message };
    if (result.operationId && result.operationId !== operationId) throw new Error("制作结果与当前操作不匹配");
    setUnitRenderBusy(project.id, unit.id, false);
    try {
      await refreshProjectsPreservingSelection();
    } catch (refreshError) {
      console.error("制作任务已启动，但界面同步失败", refreshError);
      showToast(`${unit.id} 的制作任务已启动，但界面同步失败：${refreshError.message}`);
    }
    const latestProject = state.projects.find((item) => item.id === project.id);
    const latestUnit = latestProject?.units.find((item) => item.id === unit.id) || unit;
    if (start.stopping) {
      for (const job of (result.renderJobs || unitProductionJobs(latestUnit)).filter(isRunningUnitJob)) {
        await controlUnitProduction("stop", unitProductionTarget(project, unit, job));
      }
      return;
    }
    if (result.renderState) latestUnit.renderState = { ...(latestUnit.renderState || {}), ...result.renderState };
    if (result.status !== undefined) latestUnit.renderState = { ...(latestUnit.renderState || {}), status: result.status };
    if (result.message !== undefined) latestUnit.renderState = { ...(latestUnit.renderState || {}), message: result.message };
    renderUnitsAndCurrent();
    const latestView = unitRenderView(latestUnit, latestProject || project);
    if (latestView.key === "materials") showToast(`${unit.id} 已生成素材需求，请补齐刚需素材后继续`);
    else if (latestView.key === "completed") {
      state.previewMode = "outputs";
      renderPreview(latestUnit);
      showToast(`${unit.id} 的动画制作已完成，最终视频已显示在“输出结果”`);
    }
    else if (latestView.key === "failed") showToast(`${unit.id} 制作失败，可以查看错误后重新制作`);
    else showToast(result.message || `${unit.id} 的动画任务状态已更新：${latestView.label}`);
  } catch (error) {
    const message = `动画制作启动失败。${error.message}`;
    unit.renderState = { ...(priorRenderState || {}), status: "failed", message, lastError: message, progress: 0 };
    renderConversation.messages.push({ role: "error", content: message, time: chatClock() });
    renderUnitsAndCurrent();
    renderCodexChat();
    showToast(message);
  } finally {
    // A new task instance gets a new chat key. Carry only drafts from this launch
    // to its single successor, never across projects or ambiguous multi-job runs.
    const latestProject = state.projects.find((item) => item.id === project.id);
    const latestUnit = latestProject?.units.find((item) => item.id === unit.id);
    if (latestUnit && unitProductionJobs(latestUnit).filter((job) => job.exists).length === 1) {
      const nextKey = currentChatKey(latestProject, latestUnit);
      if (nextKey !== start.key && !state.chatByProject.get(start.key)?.generation) {
        const previous = state.chatByProject.get(start.key);
        const next = currentChatConversation(nextKey);
        next.generation = currentUnitRenderJob(latestUnit, latestProject)?.createdAt || "";
        if (previous?.pending?.length) next.pending = [...previous.pending.splice(0), ...(next.pending || [])];
        const draft = state.displayedChatKey === start.key ? $("#chatInput").value : state.chatDrafts.get(start.key);
        const images = chatMedia.get(start.key);
        if (draft || images.length) {
          restoreChatDraft(nextKey, [{ typedMessage: draft, userImages: images }]);
          state.chatDrafts.delete(start.key);
          if (state.displayedChatKey === start.key) $("#chatInput").value = "";
          chatMedia.clear(start.key);
        }
      }
    }
    state.renderStarts.delete(startKey);
    delete unit._localRenderOperationId;
    setUnitRenderBusy(project.id, unit.id, false);
    renderUnitsAndCurrent();
    renderCodexStatus();
    loadCodexStatus().catch(() => {});
  }
}

function handleTimelineRenderAction(targetUnitId) {
  const project = currentProject();
  const unit = project?.units.find((item) => item.id === targetUnitId);
  if (!unit) return;
  selectUnit(unit.id, false);
  const view = unitRenderView(unit, project);
  if (view.key === "completed" || view.key === "review") {
    state.previewMode = "outputs";
    renderPreview(unit);
    requestAnimationFrame(() => {
      const candidateUrl = atomicPathToPreviewUrl(atomicCurrentPlayableVideos(view.job)[0]?.path);
      const videos = [...document.querySelectorAll("#previewBody video")];
      const video = videos.find((item) => candidateUrl && item.src.split("?")[0] === candidateUrl) || videos[0];
      if (video) video.play().catch(() => {});
    });
    return;
  }
  if (view.key === "running") return;
  startUnitRender(unit.id);
}

async function startUnitGrammarAnalysis() {
  const project = currentProject();
  const unit = currentUnit();
  if (!project || !unit || unitPreparationIsBusy(project.id, unit.id) || state.uploadBusy) return;
  if (!state.workspaceRoot) {
    showToast("开发快照不能写入分析文件，请在工程目录中运行工作台");
    return;
  }

  const operationId = beginUnitPreparationRun(project.id, unit.id, "analysis", "正在确认智能助手与登录状态……");
  renderUnitPreparationState();
  try {
    const codexStatus = await loadCodexStatus(true);
    if (!codexStatus.canRun) throw new Error(codexStatus.message || "智能助手尚未登录");
    updateUnitPreparationRun({
      projectId: project.id,
      unitId: unit.id,
      operationId,
      stage: "analysis",
      message: "正在理解动画表达、选择原子技能、执行素材预检并生成共建画布……",
    });
    renderUnitPreparationState();
    const result = await api.runUnitGrammarAnalysis({
      projectId: project.id,
      unitIds: [unit.id],
      operationId,
      modelId: state.runConfig.modelId || project.modelId || "",
      reasoningEffort: state.runConfig.reasoningEffort || project.reasoningEffort || "",
      serviceTier: state.runConfig.serviceTier || project.serviceTier || "",
    });
    if (!result?.ok) throw new Error(result?.error || "当前单元的动画准备失败");
    if (result.operationId && result.operationId !== operationId) throw new Error("动画准备结果与当前操作不匹配");
    finishUnitPreparationRun(project.id, unit.id, operationId);
    renderUnitPreparationState();
    const completed = result.completedUnits?.find((item) => item.unitId === unit.id);
    try {
      await refreshProjectsPreservingSelection();
      if (currentProject()?.id === project.id && currentUnit()?.id === unit.id) {
        state.previewMode = "skills";
        renderPreview(currentUnit());
      }
      showToast(completed?.collaborationCanvasPath
        ? `${unit.id} 的完整动画准备与共建画布已生成；可补充想法后开始制作`
        : completed?.bindingPath
          ? `${unit.id} 的完整动画准备已完成，可以按状态开始制作`
          : `${unit.id} 的动画准备结果已写入`);
    } catch (refreshError) {
      console.error("动画准备已完成，但界面同步失败", refreshError);
      showToast(`${unit.id} 的动画准备已完成，但界面同步失败：${refreshError.message}`);
    }
  } catch (error) {
    const message = `分析失败：${error.message}`;
    finishUnitPreparationRun(project.id, unit.id, operationId, { error: message });
    renderUnitPreparationState();
    showToast(message);
  } finally {
    renderCodexStatus();
    loadCodexStatus().catch(() => {});
  }
}

function bindControls() {
  $("#minimizeBtn").addEventListener("click", () => api.minimize());
  $("#maximizeBtn").addEventListener("click", () => api.toggleMaximize());
  $("#closeBtn").addEventListener("click", async () => {
    const result = await api.close();
    if (result?.keptRunning) showToast("任务仍在后台运行；工作台只是最小化");
  });
  $("#titlebar").addEventListener("dblclick", (event) => {
    if (!event.target.closest("button")) api.toggleMaximize();
  });
  api.onMaximized((maximized) => { $("#maximizeBtn").textContent = maximized ? "❐" : "□"; });
  api.onSegmentationProgress(({ message }) => {
    if (message) setDialogStatus("#segmentationStatus", message);
  });
  api.onUnitGrammarAnalysisProgress((payload = {}) => {
    if (!payload.message) return;
    if (!updateUnitPreparationRun(payload)) return;
    renderUnitPreparationState();
  });
  api.onUnitAnimationPlanRetrying(({ projectId, unitId, operationId, status }) => {
    const run = state.unitAnimationPlanRuns.get(`${projectId}/${unitId}`);
    if (!run || run.operationId !== operationId || run.error) return;
    run.retrying = true;
    run.message = `Codex API 暂时不可用（HTTP ${status}），稍后自动重试动画方案……`;
    if (currentProject()?.id === projectId && currentUnit()?.id === unitId) {
      renderUnitsAndCurrent();
      renderCodexChat();
    }
  });
  api.onUnitRenderProgress((payload = {}) => {
    const project = state.projects.find((item) => item.id === String(payload.projectId || state.projectId));
    const unit = project?.units.find((item) => item.id === String(payload.unitId || state.unitId));
    if (!unit) return;
    const activeRenderOperationId = String(unit._localRenderOperationId || "");
    if (activeRenderOperationId && payload.operationId && String(payload.operationId) !== activeRenderOperationId) return;
    const nextState = { ...(unit.renderState || {}), ...(payload.renderState || {}) };
    ["status", "message", "threadId", "codexThreadId", "missingSlotIds", "lastError", "progress", "blockers", "summary"].forEach((key) => {
      if (payload[key] !== undefined) nextState[key] = payload[key];
    });
    unit.renderState = nextState;
    unit.renderThreadId = String(payload.threadId || payload.codexThreadId || nextState.codexThreadId || nextState.threadId || unit.renderThreadId || "");
    const normalizedStatus = normalizedRenderStatus(nextState.status);
    const activeStatuses = ["queued", "starting", "preparing", "running", "rendering", "writing", "validating", "in_progress", "working"];
    if (activeStatuses.includes(normalizedStatus)) {
      setUnitRenderBusy(project.id, unit.id, true);
    } else {
      setUnitRenderBusy(project.id, unit.id, false);
    }
    if (project.id === state.projectId) renderUnitsAndCurrent();
    renderCodexStatus();
    if (["completed", "complete", "succeeded", "success", "done", "rendered", "failed", "failure", "error", "blocked", "prerequisite_missing", "waiting_materials", "waiting_for_materials", "awaiting_materials", "materials_required", "needs_materials"].includes(normalizedStatus)) {
      refreshProjectsPreservingSelection().catch(() => {});
    }
  });
  api.onAtomicJobChanged((payload = {}) => {
    const incoming = payload?.job || payload?.snapshot || payload;
    const job = mergeAtomicJob(incoming);
    if (!job) return;
    if (!state.atomicJobId) state.atomicJobId = job.jobId;
    renderAtomicWorkspace();
    presentAtomicResult(job);
  });
  api.onSegmentationMonitor((monitor) => {
    state.runMonitor = monitor;
    renderSegmentationMonitor();
    renderCodexStatus();
  });
  api.onSegmentationBackgrounded(({ message }) => {
    if (message) showToast(message);
  });
  api.onCodexStatusChanged((status) => {
    const wasReady = state.codexStatus.canRun;
    state.codexStatus = { ...state.codexStatus, ...status };
    renderCodexStatus();
    if (!$("#settingsModalLayer").hidden && providerFormState.step === 2 && providerFormState.llmProvider === "codex"
        && state.codexStatus.llmProvider === "codex" && !providerFormState.testing) {
      if (!wasReady && status.canRun) setDialogStatus("#settingsStatus", "登录成功，请点「下一步」。", "success");
      else if (status.phase === "error") setDialogStatus("#settingsStatus", connectionError(status.message), "error");
    }
  });
  api.onBeforeProjectDelete?.(() => {
    document.querySelectorAll("video, audio").forEach((media) => {
      try {
        media.pause();
        media.removeAttribute("src");
        media.srcObject = null;
        media.load();
      } catch {}
    });
  });
  api.onProjectFilesChanged((payload = {}) => {
    const sequence = Number(payload.sequence || 0);
    if (sequence && sequence <= lastExternalProjectChangeSequence) return;
    if (sequence) lastExternalProjectChangeSequence = sequence;
    scheduleExternalProjectRefresh();
  });
  api.onActiveDocumentChanged?.(async (context) => {
    if (state.activeDocument?.writerProjectId !== context?.writerProjectId) window.Studio?.app?.followWriter?.();
    state.activeDocument = context;
    const projectId = String(context?.workbenchProjectId || "");
    let project = state.projects.find((entry) => entry.id === projectId);
    if (state.workspaceMode === "writer" && project && !project.summaryOnly && project.id === state.projectId) {
      // Autosaving text should not rescan all media or rebuild a hidden timeline.
      if (context.persisted) externalProjectRefreshPending = true;
      return;
    }
    if (projectId && (!project || project.summaryOnly || context?.persisted === true)) {
      await refreshProjects(projectId, "", { preserveSearch: true, locate: false }).catch((error) => {
        console.warn("同步写作文稿到时间线失败：", error);
      });
      if (state.activeDocument !== context) return;
      project = state.projects.find((entry) => entry.id === projectId && !entry.summaryOnly);
    }
    if (!project) {
      if (state.workspaceMode === 'studio') await window.Studio?.app?.syncProject?.(true);
      return;
    }
    state.projectId = project.id;
    state.unitId = project.units.find(unit => unit.id === state.unitId)?.id || project.units[0]?.id || "";
    state.search = "";
    $("#searchInput").value = "";
    if (state.workspaceMode === "projects") renderAll();
    if (state.workspaceMode !== "studio") studioNeedsRender = true;
    if (state.workspaceMode === "studio") await window.Studio?.app?.syncProject?.(true);
  });
  api.studio?.onImportFromWriter?.(async (context) => {
    try {
      window.Studio?.app?.followWriter?.();
      await refreshProjects(context.workbenchProjectId, '', { preserveSearch: true, locate: false });
      state.projectId = context.workbenchProjectId;
      setWorkspaceMode('studio');
      await window.Studio.app.beginNarrationImport();
    } catch (error) { showToast(`导入口播失败：${error.message}`); }
  });
  api.studio?.onManuscriptCreated?.(({ name }) => showToast(`《${name || '口播稿'}》已经加入你的文稿写作助手。`));

  $("#studioWorkspaceBtn").addEventListener("click", () => setWorkspaceMode("studio"));
  $("#creationWorkspaceBtn").addEventListener("click", () => setWorkspaceMode("creation"));
  $("#atomicWorkspaceBtn").addEventListener("click", () => setWorkspaceMode("atomic"));
  $("#writerWorkspaceBtn").addEventListener("click", () => setWorkspaceMode("writer"));
  $("#coverWorkspaceBtn").addEventListener("click", () => setWorkspaceMode("cover"));
  $("#readWorkspaceBtn").addEventListener("click", () => setWorkspaceMode("read"));
  $("#addNarrationBtn").addEventListener("click", openUploadModal);
  $("#settingsBtn").addEventListener("click", () => openSettingsModal(false));
  $("#atomicSkillSelect").addEventListener("change", (event) => {
    state.atomicSkillId = event.target.value;
    renderAtomicReference();
  });
  $("#chooseAtomicSourceBtn").addEventListener("click", (event) => {
    event.preventDefault();
    $("#atomicSourceFileInput").click();
  });
  $("#atomicSourceFileInput").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      await acceptAtomicSourceFile(file);
    } catch (error) {
      showToast(`文稿导入失败：${error.message}`);
    }
  });
  $("#atomicSourceDropzone").addEventListener("dragover", (event) => {
    event.preventDefault();
    event.currentTarget.classList.add("dragover");
  });
  $("#atomicSourceDropzone").addEventListener("dragleave", (event) => event.currentTarget.classList.remove("dragover"));
  $("#atomicSourceDropzone").addEventListener("drop", async (event) => {
    event.preventDefault();
    event.currentTarget.classList.remove("dragover");
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    try {
      await acceptAtomicSourceFile(file);
    } catch (error) {
      showToast(`文稿导入失败：${error.message}`);
    }
  });
  $("#chooseAtomicUserMaterialsBtn").addEventListener("click", () => $("#atomicUserMaterialsInput").click());
  $("#atomicUserMaterialsInput").addEventListener("change", async (event) => {
    try {
      await acceptAtomicUserMaterials(event.target.files);
    } catch (error) {
      showToast(`素材添加失败：${error.message}`);
    } finally {
      event.target.value = "";
    }
  });
  $("#atomicUserMaterialsDropzone").addEventListener("dragover", (event) => {
    event.preventDefault();
    event.currentTarget.classList.add("dragover");
  });
  $("#atomicUserMaterialsDropzone").addEventListener("dragleave", (event) => event.currentTarget.classList.remove("dragover"));
  $("#atomicUserMaterialsDropzone").addEventListener("drop", async (event) => {
    event.preventDefault();
    event.currentTarget.classList.remove("dragover");
    try {
      await acceptAtomicUserMaterials(event.dataTransfer?.files);
    } catch (error) {
      showToast(`素材添加失败：${error.message}`);
    }
  });
  $("#atomicUserMaterialsList").addEventListener("input", (event) => {
    const id = event.target.dataset.atomicUserMaterialNote;
    if (!id) return;
    const entry = state.atomicUserMaterials.find((item) => item.id === id);
    if (!entry) return;
    entry.note = event.target.value;
    entry.invalid = false;
    event.target.closest(".atomic-user-material-card")?.classList.remove("invalid");
  });
  $("#atomicUserMaterialsList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-atomic-user-material]");
    if (!button || state.atomicCreating) return;
    removeAtomicUserMaterial(button.dataset.removeAtomicUserMaterial);
  });
  $("#clearAtomicDraftBtn").addEventListener("click", clearAtomicDraft);
  $("#newAtomicJobBtn").addEventListener("click", openNewAtomicJobComposer);
  $("#createAtomicJobBtn").addEventListener("click", createAtomicJob);
  $("#supplementAtomicMaterialsBtn").addEventListener("click", openAtomicSupplement);
  $("#cancelAtomicSupplementBtn").addEventListener("click", () => {
    if (!state.atomicSupplement?.busy) {
      state.atomicSupplementDrafts.delete(state.atomicSupplement?.jobId);
      state.atomicSupplement = null;
    }
    renderAtomicSupplement();
  });
  $("#addAtomicSupplementBtn").addEventListener("click", () => $("#atomicSupplementFileInput").click());
  $("#atomicSupplementRows").addEventListener("input", (event) => {
    const index = Number(event.target.dataset.atomicSupplementNote);
    if (!state.atomicSupplement?.busy && state.atomicSupplement?.items[index]) state.atomicSupplement.items[index].note = event.target.value;
  });
  $("#atomicSupplementRows").addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-atomic-supplement]");
    const draft = state.atomicSupplement;
    if (!button || !draft || draft.busy || draft.jobId !== state.atomicJobId) return;
    draft.items.splice(Number(button.dataset.removeAtomicSupplement), 1);
    renderAtomicSupplement();
  });
  $("#atomicSupplementFileInput").addEventListener("change", (event) => {
    const draft = state.atomicSupplement;
    if (!draft || draft.busy) return;
    const additions = [];
    try {
      const existing = new Set(draft.items.map((entry) => entry.sourcePath.toLowerCase()));
      for (const file of event.target.files || []) {
        const extension = atomicUserMediaExtension(file);
        const sourcePath = api.getDroppedFilePath(file);
        if (!ATOMIC_USER_MEDIA_EXTENSIONS.has(extension) || !sourcePath || !file.size) throw new Error(`不支持的素材：${file.name}`);
        if (existing.has(sourcePath.toLowerCase())) continue;
        existing.add(sourcePath.toLowerCase());
        additions.push({ sourcePath, name: file.name, size: file.size, note: "" });
      }
      if (draft.items.length + additions.length > 30) throw new Error("每个任务最多 30 个真实素材。");
      draft.items.push(...additions); draft.error = "";
    } catch (error) { draft.error = error.message; }
    event.target.value = ""; renderAtomicSupplement();
  });
  $("#saveAtomicSupplementBtn").addEventListener("click", saveAtomicSupplement);
  $("#acceptAtomicJobBtn").addEventListener("click", () => acceptAtomicJob());
  $("#stopAtomicJobBtn").addEventListener("click", stopAtomicJob);
  $("#resumeAtomicJobBtn").addEventListener("click", resumeAtomicJob);
  $("#openAtomicJobFolderBtn").addEventListener("click", async () => {
    const job = currentAtomicJob();
    const targetPath = atomicFirstString(job?.jobRoot, job?.projectRoot, job?.root);
    if (!targetPath) return;
    const result = await api.openPath(targetPath);
    if (result) showToast(result);
  });
  $("#atomicAssetsTab").addEventListener("click", () => { state.atomicArtifactMode = "assets"; renderAtomicArtifacts(); });
  $("#atomicOutputsTab").addEventListener("click", () => { state.atomicArtifactMode = "outputs"; renderAtomicArtifacts(); });
  $("#refreshAtomicJobsBtn").addEventListener("click", () => Promise.all([loadAtomicSkills(true), loadAtomicJobs(true)]).catch((error) => showToast(`刷新失败：${error.message}`)));
  $("#atomicChatForm").addEventListener("submit", (event) => {
    event.preventDefault();
    sendAtomicJobChat();
  });
  $("#atomicChatInput").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    sendAtomicJobChat();
  });
  $("#apiStatusBtn").addEventListener("click", () => {
    if (state.uploadBusy || state.runMonitor.active) openUploadModal();
    else openSettingsModal(false);
  });
  $("#closeUploadBtn").addEventListener("click", closeUploadModal);
  $("#cancelUploadBtn").addEventListener("click", closeUploadModal);
  $("#uploadDropzone").addEventListener("click", chooseNarrationFile);
  $("#replaceFileBtn").addEventListener("click", chooseNarrationFile);
  $("#chooseProjectCanvasBtn").addEventListener("click", chooseProjectCanvasFile);
  $("#clearProjectCanvasBtn").addEventListener("click", clearProjectCanvasFile);
  $("#uploadSettingsBtn").addEventListener("click", () => openSettingsModal(true));
  $("#startSegmentationBtn").addEventListener("click", startSegmentation);
  $("#runUnitRenderBtn").addEventListener("click", () => startUnitRender());
  $("#stopUnitRenderBtn").addEventListener("click", () => stopStudioOperation(false));
  $("#chatStopBtn").addEventListener("click", () => stopStudioOperation(true));
  bindUnitMaterialDialog();
  $("#openMonitorLogBtn").addEventListener("click", async () => {
    if (!state.runMonitor.logPath) return;
    const result = await api.openPath(state.runMonitor.logPath);
    if (result) showToast(result);
  });
  $("#toggleMonitorEventsBtn").addEventListener("click", () => {
    state.monitorExpanded = !state.monitorExpanded;
    renderSegmentationMonitor();
  });
  $("#projectNameInput").addEventListener("input", () => { state.projectNameEdited = true; });
  $("#modelSelect").addEventListener("change", (event) => {
    applyRunConfigChange("modelId", event.target.value);
  });
  $("#reasoningEffortSelect").addEventListener("change", (event) => {
    applyRunConfigChange("reasoningEffort", event.target.value);
  });
  $("#serviceTierSelect").addEventListener("change", (event) => {
    applyRunConfigChange("serviceTier", event.target.value);
  });
  $("#chatModelSelect").addEventListener("change", (event) => applyRunConfigChange("modelId", event.target.value));
  $("#chatReasoningEffortSelect").addEventListener("change", (event) => applyRunConfigChange("reasoningEffort", event.target.value));
  $("#chatServiceTierSelect").addEventListener("change", (event) => applyRunConfigChange("serviceTier", event.target.value));
  $("#unitRenderModelSelect").addEventListener("change", (event) => applyRunConfigChange("modelId", event.target.value));
  $("#unitRenderReasoningEffortSelect").addEventListener("change", (event) => applyRunConfigChange("reasoningEffort", event.target.value));

  $("#uploadDropzone").addEventListener("dragover", (event) => {
    event.preventDefault();
    event.currentTarget.classList.add("dragover");
  });
  $("#uploadDropzone").addEventListener("dragleave", (event) => event.currentTarget.classList.remove("dragover"));
  $("#uploadDropzone").addEventListener("drop", (event) => {
    event.preventDefault();
    event.currentTarget.classList.remove("dragover");
    const file = event.dataTransfer?.files?.[0];
    if (file) inspectDroppedNarration(file);
  });

  $("#closeSettingsBtn").addEventListener("click", closeSettingsModal);
  $("#cancelSettingsBtn").addEventListener("click", closeSettingsModal);
  $("#refreshCodexBtn").addEventListener("click", () => checkNativeConnection(false));
  $("#loginCodexBtn").addEventListener("click", () => checkNativeConnection(true));
  $("#testProviderBtn").addEventListener("click", testAiProviderConfig);
  $("#saveProviderBtn").addEventListener("click", saveAiProviderConfig);
  $$("#llmProviderTabs [data-llm-provider]").forEach((button) => {
    button.addEventListener("click", () => chooseConnection(button.dataset.llmProvider));
  });
  $("#backProviderBtn").addEventListener("click", () => {
    providerFormState.testedPayload = null;
    showConnectionStep(providerFormState.step - 1);
  });
  $("#geminiRescan").addEventListener("click", scanLocalMagpieSources);
  $("#antigravityRescanBtn")?.addEventListener("click", scanAntigravityEnvironment);
  $("#antigravityInstallBtn")?.addEventListener("click", handleAntigravityInstall);
  $("#antigravityLoginBtn")?.addEventListener("click", handleAntigravityLogin);
  $("#antigravityDocsLink")?.addEventListener("click", async () => {
    try { await api.openAntigravityDocs(); }
    catch { setDialogStatus("#settingsStatus", "请在浏览器中打开 https://antigravity.google/docs/getting-started 查看说明。", "error"); }
  });
  $("#geminiSource").addEventListener("change", renderGeminiSource);
  $("#geminiKey").addEventListener("input", renderConnectionActions);
  $("#geminiKeyLink").addEventListener("click", async () => {
    try { await api.openGeminiKeys(); }
    catch { setDialogStatus("#settingsStatus", "请在浏览器中打开 https://aistudio.google.com/apikey 获取密钥。", "error"); }
  });
  $("#connectionSetup").addEventListener("input", () => {
    $("#connectionResults").replaceChildren();
    setDialogStatus("#settingsStatus");
  });
  $("#magpieLlmFields").addEventListener("click", (event) => {
    if (event.target.closest(".magpie-mini-btn, .magpie-quick-pill, #magpieAddAccountBtn, .magpie-acc-clear-key")) {
      $("#connectionResults").replaceChildren();
      setDialogStatus("#settingsStatus");
    }
  }, true);
  $$("[data-quick-magpie]").forEach((button) => {
    button.addEventListener("click", () => {
      addMagpieAccountByPreset(button.dataset.quickMagpie);
    });
  });
  $("#magpieAddAccountBtn")?.addEventListener("click", () => {
    addMagpieAccountByPreset($("#magpieAddPresetSelect")?.value || "doubao_agent");
  });
  $("#magpieDiscoverBtn")?.addEventListener("click", scanLocalMagpieSources);
  $("#magpieImportDiscoveredBtn")?.addEventListener("click", importScannedMagpieSources);
  $("#magpieDefaultModelSelect")?.addEventListener("change", (event) => {
    providerFormState.magpieDefaultModel = event.target.value || "magpie-auto";
  });
  $("#clearDoubaoImageApiKeyBtn")?.addEventListener("click", () => {
    providerFormState.clearDoubaoImageApiKey = true;
    $("#doubaoImageApiKeyInput").value = "";
    $("#doubaoImageApiKeyHint").textContent = "将在保存后清除（改回复用上方豆包会员 Key）";
    $("#clearDoubaoImageApiKeyBtn").hidden = true;
  });
  $("#doubaoImageApiKeyInput")?.addEventListener("input", () => {
    if ($("#doubaoImageApiKeyInput").value.trim()) providerFormState.clearDoubaoImageApiKey = false;
  });
  $("#minimaxRegionSelect").addEventListener("change", (event) => {
    const region = event.target.value;
    const baseInput = $("#minimaxBaseUrlInput");
    const current = baseInput.value.trim();
    if (!current || current === "https://api.minimax.cn/v1" || current === "https://api.minimax.io/v1") {
      baseInput.value = region === "global" ? "https://api.minimax.io/v1" : "https://api.minimax.cn/v1";
    }
    updateProviderFormVisibility();
  });
  ["#minimaxDefaultModelSelect", "#imageProviderSelect", "#minimaxImageModelSelect", "#doubaoImageModelSelect", "#customLlmNameInput", "#customImageModelInput"]
    .forEach((selector) => {
      $(selector)?.addEventListener("change", updateProviderFormVisibility);
      $(selector)?.addEventListener("input", updateProviderFormVisibility);
    });
  $("#clearMinimaxApiKeyBtn").addEventListener("click", () => {
    providerFormState.clearMinimaxApiKey = true;
    $("#minimaxApiKeyInput").value = "";
    $("#minimaxApiKeyHint").textContent = "将在保存后清除";
    $("#clearMinimaxApiKeyBtn").hidden = true;
  });
  $("#clearMinimaxImageApiKeyBtn").addEventListener("click", () => {
    providerFormState.clearMinimaxImageApiKey = true;
    $("#minimaxImageApiKeyInput").value = "";
    $("#minimaxImageApiKeyHint").textContent = "将在保存后清除（改回复用上方 Key）";
    $("#clearMinimaxImageApiKeyBtn").hidden = true;
  });
  $("#clearCustomLlmApiKeyBtn").addEventListener("click", () => {
    providerFormState.clearCustomLlmApiKey = true;
    $("#customLlmApiKeyInput").value = "";
    $("#customLlmApiKeyHint").textContent = "将在保存后清除";
    $("#clearCustomLlmApiKeyBtn").hidden = true;
  });
  $("#clearCustomImageApiKeyBtn").addEventListener("click", () => {
    providerFormState.clearCustomImageApiKey = true;
    $("#customImageApiKeyInput").value = "";
    $("#customImageApiKeyHint").textContent = "将在保存后清除";
    $("#clearCustomImageApiKeyBtn").hidden = true;
  });
  $("#minimaxApiKeyInput").addEventListener("input", () => {
    if ($("#minimaxApiKeyInput").value.trim()) providerFormState.clearMinimaxApiKey = false;
  });
  $("#minimaxImageApiKeyInput").addEventListener("input", () => {
    if ($("#minimaxImageApiKeyInput").value.trim()) providerFormState.clearMinimaxImageApiKey = false;
  });
  $("#customLlmApiKeyInput").addEventListener("input", () => {
    if ($("#customLlmApiKeyInput").value.trim()) providerFormState.clearCustomLlmApiKey = false;
  });
  $("#customImageApiKeyInput").addEventListener("input", () => {
    if ($("#customImageApiKeyInput").value.trim()) providerFormState.clearCustomImageApiKey = false;
  });
  $("#uploadModalLayer").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeUploadModal();
  });
  $("#settingsModalLayer").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeSettingsModal();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    setChatConfigPopover(false);
    if (!$("#guidanceCanvasModalLayer").hidden) closeProjectGuidanceCanvas();
    else if (!$("#settingsModalLayer").hidden) closeSettingsModal();
    else if (!$("#uploadModalLayer").hidden) closeUploadModal();
  });

  $("#searchInput").addEventListener("input", (event) => {
    state.search = event.target.value;
    renderUnitsAndCurrent();
  });
  $("#assetsTab").addEventListener("click", () => { state.previewMode = "assets"; renderPreview(currentUnit()); });
  $("#skillsTab").addEventListener("click", () => { state.previewMode = "skills"; renderPreview(currentUnit()); });
  $("#outputsTab").addEventListener("click", () => { state.previewMode = "outputs"; renderPreview(currentUnit()); });
  $("#locateCurrentBtn").addEventListener("click", locateCurrent);
  $("#zoomRange").addEventListener("input", (event) => {
    document.documentElement.style.setProperty("--timeline-card-width", `${event.target.value}px`);
  });
  $("#chatForm").addEventListener("submit", (event) => {
    event.preventDefault();
    sendCodexChat();
  });
  $("#chatInput").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    sendCodexChat();
  });
  $("#chatRunConfigBtn").addEventListener("click", (event) => {
    event.stopPropagation();
    const opening = $("#chatRunConfigPopover").hidden;
    setChatConfigPopover(opening);
    if (opening && !state.codexModels.length && state.codexStatus.canRun) {
      $("#chatRunConfigLabel").textContent = "正在读取模型…";
      loadCodexModels(true).catch((error) => showToast(`模型列表读取失败：${error.message}`));
    }
  });
  $("#chatRunConfigPopover").addEventListener("click", (event) => event.stopPropagation());
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".codex-select-control")) closeCodexSelectMenus();
    if (!event.target.closest(".chat-config-anchor")) setChatConfigPopover(false);
  });
}

function unitProductionTarget(project = currentProject(), unit = currentUnit(), job = currentUnitRenderJob(unit, project)) {
  if (!project || !unit) return null;
  return { projectId: project.id, unitId: unit.id, sourceSha256: unit.directWorkflow?.sourceSha256 || "",
    renderJobId: job?.renderJobId || "", taskInstanceId: job?.exists ? job.taskInstanceId || "" : "" };
}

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

let unitProductionPollBusy = false;
let lastPollUnit, nextIdlePoll = 0;
async function pollUnitProduction(periodic = false) {
  if (!["projects", "studio"].includes(state.workspaceMode) || document.hidden) return;
  if (window.__workbenchWindowInteracting) {
    deferredWindowPaints.set('unit-production-poll', () => pollUnitProduction().catch(() => {}));
    return;
  }
  if (!api.inspectUnitProduction || unitProductionPollBusy || !currentUnit() || currentProject()?.loadingDetails) return;
  const current = currentUnit();
  if (!unitProductionJobs(current).length && !current.skillBinding?.renderJobs?.length && !current.production?.previousJobs?.length) return;
  if (periodic && current === lastPollUnit && Date.now() < nextIdlePoll
      && !unitRenderIsBusy(currentProject().id, current.id)) return;
  unitProductionPollBusy = true;
  try {
    const project = currentProject();
    const unit = currentUnit();
    if (!project || !unit) return;
    const bindingHash = unit.skillBinding?.bindingHash || "";
    const sequence = state.projectRefreshSequence;
    const result = await api.inspectUnitProduction({ projectId: project.id, unitId: unit.id });
    if (currentProject()?.id !== project.id || currentUnit()?.id !== unit.id || sequence !== state.projectRefreshSequence
        || (currentUnit()?.skillBinding?.bindingHash || "") !== bindingHash) return;
    if (!result?.ok) {
      console.warn(`单元制作状态暂未同步：${result?.error || "连接中断"}`);
      return;
    }
    if (result.bindingHash !== bindingHash) {
      await refreshProjectsPreservingSelection();
      return;
    }
    const busy = [...result.jobs, ...(result.previousJobs || [])].some(job =>
      job.worker?.alive || job.worker?.ownedProcessAlive || atomicStatusView(job).active || job.state?.autoResume);
    lastPollUnit = current;
    nextIdlePoll = busy ? 0 : Date.now() + 30000;
    const previous = JSON.stringify([unit.production?.jobs || [], unit.production?.previousJobs || []]);
    const next = JSON.stringify([result.jobs, result.previousJobs || []]);
    if (previous === next) return;
    unit.production = { ...(unit.production || {}), jobs: result.jobs, previousJobs: result.previousJobs || [] };
    const existing = result.jobs.filter((job) => job.exists);
    if (existing.length === 1) unit.renderState = { ...(unit.renderState || {}), status: existing[0].status, message: existing[0].message, progress: existing[0].progress };
    const paint = () => {
      if (currentProject()?.id !== project.id || currentUnit()?.id !== unit.id) return;
      if (!["projects", "studio"].includes(state.workspaceMode)) { studioNeedsRender = true; return; }
      renderUnitRender(unit, project);
      renderUnitProduction(unit, project);
      renderTimeline(project, unit);
      renderPreview(unit);
      renderCodexChat();
      window.editStudio?.onUnitProductionUpdated?.();
    };
    if (!deferWindowPaint('unit-production', paint)) paint();
  } finally { unitProductionPollBusy = false; }
}

function renderUnitProduction(unit = currentUnit(), project = currentProject()) {
  const card = $("#unitSkillCard");
  if (!card) return;
  card.hidden = !unit;
  if (!unit) return;
  const key = `${project.id}/${unit.id}`;
  const busy = state.unitProductionBusy.has(key);
  const workflow = unit.directWorkflow || {};
  const select = $("#unitSkillSelect");
  const pending = state.unitSkillSelectionPending.get(key);
  const saved = workflow.free || workflow.origin === "system-fallback" ? [] : workflow.skillIds || [workflow.skillId].filter(Boolean);
  const selected = pending || saved;
  const serializedSelection = JSON.stringify(selected);
  if (select.dataset.selectedSkillIds !== serializedSelection) select.dataset.selectedSkillIds = serializedSelection;
  const options = '<option value="">选择风格模板</option>' + state.atomicSkills.filter((skill) => skill.selectableAsPrimary !== false)
    .map((skill) => `<option value="${escapeHtml(skill.id)}">${escapeHtml(skill.title)}</option>`).join("");
  if (select.innerHTML !== options) select.innerHTML = options;
  select.value = selected[0] || "";
  const jobs = unitProductionJobs(unit);
  const previousJobs = unit.production?.previousJobs || [];
  const active = jobs.some((job) => atomicStatusView(job).active || job.worker?.alive || job.worker?.ownedProcessAlive)
    || previousJobs.some((job) => atomicStatusView(job).active || job.worker?.alive || job.worker?.ownedProcessAlive);
  select.disabled = project.loadingDetails || busy || active || !state.workspaceRoot;
  const titles = selected.map((id) => state.atomicSkills.find((skill) => skill.id === id)?.title || id);
  $("#unitSkillHint").textContent = pending ? "正在保存技能选择……" : workflow.error || (titles.length
    ? `${workflow.origin === "canvas" ? "来自画布" : "当前选择"}：${titles.join(" + ")}`
    : workflow.origin === "binding" ? "已使用现有技能组合" : workflow.free ? "自由生成" : "尚未选择技能");
  window.unitSkillPicker?.sync();
}

function atomicReferenceFiles(skill) {
  return collectAtomicFileRecords([skill?.referenceVideos, skill?.referenceVideoPath]).filter((file) => file.path);
}

async function controlUnitProduction(action, target = unitProductionTarget()) {
  if (!target?.taskInstanceId) return;
  if (action === "resume") {
    const project = state.projects.find((entry) => entry.id === target.projectId);
    const unit = project?.units.find((entry) => entry.id === target.unitId);
    if (unit && unitUsesAnimationPlan(unit) && (!unit.animationPlan || unit.animationPlan.stale || unit.animationPlan.status !== "confirmed")) {
      await startUnitRender(target.unitId);
      return;
    }
  }
  const key = `${target.projectId}/${target.unitId}`;
  if (state.unitProductionBusy.has(key)) return;
  state.unitProductionBusy.add(key);
  try {
    if (action === "resume") await paintUnitRenderStarting(target.projectId, target.unitId);
    if (action === "stop") renderUnitsAndCurrent();
    else renderUnitProduction();
    renderCodexChat();
    const result = await api.controlUnitProduction({ ...target, action });
    if (!result?.ok) throw new Error(result?.error || "制作操作失败");
    await refreshProjectsPreservingSelection();
    if (action === "approve_keyframes") {
      const project = state.projects.find(p => p.id === target.projectId);
      const unit = project?.units.find(u => u.id === target.unitId);
      const job = unitProductionJobs(unit).find(j => j.taskInstanceId === target.taskInstanceId && j.renderJobId === target.renderJobId);
      if (job && project.id === currentProject()?.id && unit.id === currentUnit()?.id) window.Studio.sceneEditor.open(project,unit,job,target.reviewId);
    }
    showToast(action === "approve_keyframes" ? "关键帧已确认，开始编写单元动画"
      : action === "stop" ? "停止请求已保存" : "继续制作请求已保存");
  } catch (error) { showToast(error.message); }
  finally {
    state.unitProductionBusy.delete(key);
    if (action === "resume" || action === "stop") renderUnitsAndCurrent();
    else renderUnitProduction();
    renderCodexChat();
    pollUnitProduction().catch(() => {});
  }
}

function bindUnitProductionControls() {
  $("#unitSkillSelect").addEventListener("change", async (event) => {
    const target = unitProductionTarget();
    const explicit = Array.isArray(event.detail?.skillIds);
    const skillIds = explicit ? event.detail.skillIds : [event.target.value].filter(Boolean);
    if (!target || (!explicit && !skillIds.length)) return;
    const key = `${target.projectId}/${target.unitId}`;
    if (state.unitProductionBusy.has(key)) return;
    state.unitSkillSelectionPending.set(key, skillIds);
    state.unitProductionBusy.add(key); renderUnitProduction(); renderUnitRender(currentUnit(), currentProject());
    try {
      const result = await api.selectUnitSkill({ ...target, skillId: skillIds[0], skillIds });
      if (!result?.ok) throw new Error(result?.error || "技能选择失败");
      await refreshProjectsPreservingSelection();
    } catch (error) { showToast(error.message); }
    finally { state.unitSkillSelectionPending.delete(key); state.unitProductionBusy.delete(key); renderUnitsAndCurrent(); }
  });
}

async function start() {
  bindControls();
  bindGuidanceCanvasControls();
  bindUnitProductionControls();
  renderCodexStatus();
  if (state.codexModels.length) renderRunConfig();
  loadSegmentationMonitor().catch(() => {});
  setInterval(() => {
    if (document.hidden || window.__workbenchWindowInteracting || !state.runMonitor.active) return;
    renderSegmentationMonitor();
    loadSegmentationMonitor().catch(() => {});
  }, 2_000);
  setInterval(() => {
    if (document.hidden || window.__workbenchWindowInteracting || state.workspaceMode !== "atomic" || !state.atomicJobs.some((job) => atomicStatusView(job).active)) return;
    renderAtomicJobList();
    renderAtomicCurrentJob();
    renderAtomicRuntime();
  }, 1_000);
  setInterval(() => {
    if (document.hidden || window.__workbenchWindowInteracting || state.workspaceMode !== "atomic") return;
    loadAtomicJobs().catch(() => {});
    const job = currentAtomicJob();
    const access = currentAtomicChatAccess(job);
    if (atomicChatLocalCandidate(job)
        && access
        && !access.allowed
        && ["turn_active", "turn_state_unknown", "thread_unavailable", "access_check_failed"].includes(access.code)
        && Date.now() - Number(access.checkedAtMs || 0) >= 8_000) {
      refreshAtomicChatAccess(job, { force: true }).catch(() => {});
    }
  }, 4_000);
  setInterval(() => { if (!document.hidden && ["projects", "studio"].includes(state.workspaceMode)) pollUnitProduction(true).catch(() => {}); }, 4_000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && externalProjectRefreshPending) scheduleExternalProjectRefresh(0);
  });
  const connectAssistant = () => loadCodexStatus()
    .then((status) => {
      if (savedModelCatalog?.accountLabel && status.accountLabel && savedModelCatalog.accountLabel !== status.accountLabel) {
        state.codexModels = [];
        state.codexModelsSource = "none";
        localStorage.removeItem("codex-model-catalog");
      }
      if (status.canRun) return loadCodexModels();
      return [];
    })
    .catch((error) => {
      showToast(`智能助手状态读取失败：${error.message}`);
      return [];
    });
  const retry = $("#studioRetry");
  async function openInitialProject() {
    if (retry) retry.hidden = true;
    try {
      await refreshProjects("", "", { initial: true, locate: false });
      projectsReady = true;
      if (state.workspaceMode === "studio") setWorkspaceMode("studio");
      else if (["read", "cover"].includes(state.workspaceMode) && !state.activeDocument) {
        selectSharedDocumentForProject().catch(error => showToast(error.message));
      }
    } catch (error) {
      const status = $(".studio-start strong");
      if (status) status.textContent = "无法读取项目";
      if (retry) {
        retry.previousElementSibling.textContent = error.message;
        retry.hidden = false;
      }
      showToast(error.message);
      return;
    }
    if (!currentProject()?.loadingDetails) pollUnitProduction().catch(() => {});
    syncUnitMutationRuns().catch(error => console.warn("恢复单元后台任务状态失败：", error));
    if (!state.atomicLoadingSkills && (!state.atomicSkills.length || currentProject()?.loadingDetails)) {
      loadAtomicSkills().catch(error => showToast(`技能列表读取失败：${error.message}`));
    }
  }
  retry?.addEventListener("click", openInitialProject);
  void connectAssistant();
  await openInitialProject();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
else start();
