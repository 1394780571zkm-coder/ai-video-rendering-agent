const { contextBridge, ipcRenderer, webUtils } = require("electron");

window.addEventListener("DOMContentLoaded", () => {
  document.getElementById("askPetBtn")?.addEventListener("click", () => ipcRenderer.send("help:open"));
});

const invokeStudio = (channel) => (request) => ipcRenderer.invoke(channel, request);
const onStudio = (channel) => (callback) => {
  if (typeof callback !== "function") return () => {};
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld("desktopApi", {
  creation: { work: invokeStudio("creation:work"), progress: onStudio("creation:progress") },
  studio: {
    onImportFromWriter: onStudio("studio:import-from-writer"),
    onManuscriptCreated: onStudio("studio:narration:created"),
    load: invokeStudio("studio:load"),
    save: invokeStudio("studio:save"),
    probe: invokeStudio("studio:probe"),
    waveform: invokeStudio("studio:waveform"),
    thumbnails: invokeStudio("studio:thumbnails"),
    proxy: invokeStudio("studio:proxy"),
    pickMedia: invokeStudio("studio:pick-media"),
    chooseExportPath: invokeStudio("studio:choose-export-path"),
    getExportPath: invokeStudio("studio:export-path"),
    exportVideo: invokeStudio("studio:export"),
    cancelExport: invokeStudio("studio:export-cancel"),
    generateOutro: invokeStudio("studio:generate-outro"),
    resetUnit: invokeStudio("studio:reset-unit"),
    rewindUnit: invokeStudio("studio:rewind-unit"),
    composition: invokeStudio("studio:composition"),
    reveal: invokeStudio("studio:reveal"),
    importUnitMaterials: invokeStudio("studio:import-unit-materials"),
    getPathForFile: (file) => webUtils.getPathForFile(file),
    onProxyProgress: onStudio("studio:proxy-progress"),
    onNarrationProgress: onStudio("studio:narration:progress"),
    onExportProgress: onStudio("studio:export-progress"),
    onOutroProgress: onStudio("studio:outro-progress"),
    narration: Object.fromEntries([
      "create", "pending-standalone", "status", "import", "retry", "cancel", "save-cuts", "edit-cuts", "confirm-cut",
      "proofread", "map", "save-mappings", "save-document", "apply",
    ].map((action) => [action, invokeStudio(`studio:narration:${action}`)])),
    library: {
      list: invokeStudio("library:list"),
      import: invokeStudio("library:import"),
      tag: invokeStudio("library:tag"),
      remove: invokeStudio("library:remove"),
      reveal: invokeStudio("library:reveal"),
    },
  },
  setSelfMediaWorkspaceMode: (mode) => ipcRenderer.invoke('workspace:self-media:set-mode', mode),
  getActiveDocument: () => ipcRenderer.invoke("workspace:active-document:get"),
  selectActiveDocument: (request) => ipcRenderer.invoke("workspace:active-document:select", request || {}),
  getProjects: (request) => ipcRenderer.invoke("projects:get", request),
  getUnitMutationStatus: () => ipcRenderer.invoke("unit-mutations:status"),
  trashProject: (projectId) => ipcRenderer.invoke("projects:trash", projectId),
  getCodexStatus: (options = {}) => ipcRenderer.invoke("codex:status", options),
  getCodexModels: (options = {}) => ipcRenderer.invoke("codex:models", options),
  getAiProviderConfig: () => ipcRenderer.invoke("ai-provider:get"),
  saveAiProviderConfig: (config) => ipcRenderer.invoke("ai-provider:save", config || {}),
  testAiProviderConnection: (config) => ipcRenderer.invoke("ai-provider:test", config || {}),
  discoverMagpieSources: () => ipcRenderer.invoke("ai-provider:magpie-discover"),
  openGeminiKeys: () => ipcRenderer.invoke("ai-provider:open-gemini-keys"),
  detectAntigravity: (options = {}) => ipcRenderer.invoke("ai-provider:antigravity-detect", options || {}),
  loginAntigravity: (options = {}) => ipcRenderer.invoke("ai-provider:antigravity-login", options || {}),
  installAntigravityCli: () => ipcRenderer.invoke("ai-provider:antigravity-install"),
  openAntigravityDocs: () => ipcRenderer.invoke("ai-provider:open-antigravity-docs"),
  probeExternalMagpieGateway: (request) => ipcRenderer.invoke("ai-provider:magpie-probe-external", request || {}),
  appendAssistantMessage: (request) => ipcRenderer.invoke("assistant:append", request),
  stopAssistantOperation: (operationId) => ipcRenderer.invoke("assistant:stop", { operationId }),
  sendCodexChat: (request) => ipcRenderer.invoke("codex:chat:send", request),
  getSegmentationMonitor: () => ipcRenderer.invoke("segmentation:monitor"),
  startCodexLogin: () => ipcRenderer.invoke("codex:login:start"),
  getRulesSummary: () => ipcRenderer.invoke("rules:summary"),
  chooseNarration: () => ipcRenderer.invoke("narration:choose"),
  chooseProjectCanvas: () => ipcRenderer.invoke("project-canvas:choose"),
  loadProjectGuidanceCanvas: (request) => ipcRenderer.invoke("project-guidance-canvas:load", request || {}),
  saveProjectGuidanceCanvas: (request) => ipcRenderer.invoke("project-guidance-canvas:save", request || {}),
  importProjectGuidanceMedia: (request) => ipcRenderer.invoke("project-guidance-canvas:import-media", request || {}),
  inspectNarration: (sourcePath) => ipcRenderer.invoke("narration:inspect", sourcePath),
  readAtomicNarration: (sourcePath) => ipcRenderer.invoke("atomic-narration:read", sourcePath),
  getDroppedFilePath: (file) => webUtils.getPathForFile(file),
  runSegmentation: (request) => ipcRenderer.invoke("segmentation:run", request),
  runProjectPreparation: (request) => ipcRenderer.invoke("project-preparation:run", request),
  runUnitGrammarAnalysis: (request) => ipcRenderer.invoke("unit-grammar-analysis:run", request),
  runUnitRender: (request) => ipcRenderer.invoke("unit-render:run", request),
  proposeUnitAnimation: (request) => ipcRenderer.invoke("unit-animation:plan", request),
  onUnitAnimationPlanRetrying: onStudio("unit-animation:plan-retrying"),
  confirmUnitAnimation: (request) => ipcRenderer.invoke("unit-animation:confirm", request),
  selectUnitSkill: (request) => ipcRenderer.invoke("unit-production:select-skill", request),
  inspectUnitProduction: (request) => ipcRenderer.invoke("unit-production:inspect", request),
  captureStudioFrame: (rect) => ipcRenderer.invoke("studio:capture-frame", rect),
  readUnitScene: request => ipcRenderer.invoke("unit-production:scene", request),
  controlUnitProduction: (request) => ipcRenderer.invoke("unit-production:control", request),
  listUnitMaterialOptions: (request) => ipcRenderer.invoke("unit-production:material-options", request),
  stageUnitClipboardImage: (image) => ipcRenderer.invoke("unit-production:stage-clipboard-image", image),
  saveUnitInputMaterials: (request) => ipcRenderer.invoke("unit-production:input-materials", request),
  acceptUnitRenderJob: (request) => ipcRenderer.invoke("unit-render-job:accept", request),
  importUnitMaterial: (request) => ipcRenderer.invoke("unit-material:import", request),
  recheckUnitMaterials: (request) => ipcRenderer.invoke("unit-material:recheck", request),
  listAtomicSkills: (request = {}) => ipcRenderer.invoke("atomic-skills:list", request),
  listAtomicJobs: (request = {}) => ipcRenderer.invoke("atomic-jobs:list", request),
  createAtomicJob: (request) => ipcRenderer.invoke("atomic-job:create", request),
  acceptAtomicJob: (request) => ipcRenderer.invoke("atomic-job:accept", request),
  trashAtomicJob: (request) => ipcRenderer.invoke("atomic-job:trash", request),
  stopAtomicJob: (request) => ipcRenderer.invoke("atomic-job:stop", request),
  resumeAtomicJob: (request) => ipcRenderer.invoke("atomic-job:resume", request),
  updateAtomicJobMaterials: (request) => ipcRenderer.invoke("atomic-job:materials", request),
  inspectAtomicJobChatAccess: (request) => ipcRenderer.invoke("atomic-job:chat-access", request),
  sendAtomicJobChat: (request) => ipcRenderer.invoke("atomic-job:chat", request),
  setWriterWorkspaceVisible: (visible) => ipcRenderer.invoke("workspace:writer:set-visible", Boolean(visible)),
  openWriterUnitCanvas: (request) => ipcRenderer.invoke("workspace:writer:open-unit-canvas", request || {}),
  setCoverWorkspaceVisible: (visible) => ipcRenderer.invoke("workspace:cover:set-visible", Boolean(visible)),
  minimize: () => ipcRenderer.invoke("window:minimize"),
  toggleMaximize: () => ipcRenderer.invoke("window:toggle-maximize"),
  close: () => ipcRenderer.invoke("window:close"),
  openPath: (targetPath) => ipcRenderer.invoke("path:open", targetPath),
  showItemInFolder: (targetPath) => ipcRenderer.invoke("path:show-item", targetPath),
  onMaximized: (callback) => {
    const listener = (_event, value) => callback(Boolean(value));
    ipcRenderer.on("window:maximized", listener);
    return () => ipcRenderer.removeListener("window:maximized", listener);
  },
  onSegmentationProgress: (callback) => {
    const listener = (_event, value) => callback(value || {});
    ipcRenderer.on("segmentation:progress", listener);
    return () => ipcRenderer.removeListener("segmentation:progress", listener);
  },
  onUnitGrammarAnalysisProgress: (callback) => {
    const listener = (_event, value) => callback(value || {});
    ipcRenderer.on("unit-grammar-analysis:progress", listener);
    return () => ipcRenderer.removeListener("unit-grammar-analysis:progress", listener);
  },
  onProjectPreparationProgress: (callback) => {
    const listener = (_event, value) => callback(value || {});
    ipcRenderer.on("project-preparation:progress", listener);
    return () => ipcRenderer.removeListener("project-preparation:progress", listener);
  },
  onUnitRenderProgress: (callback) => {
    const listener = (_event, value) => callback(value || {});
    ipcRenderer.on("unit-render:progress", listener);
    return () => ipcRenderer.removeListener("unit-render:progress", listener);
  },
  onAtomicJobChanged: (callback) => {
    const listener = (_event, value) => callback(value || {});
    ipcRenderer.on("atomic-job:changed", listener);
    return () => ipcRenderer.removeListener("atomic-job:changed", listener);
  },
  onSegmentationMonitor: (callback) => {
    const listener = (_event, value) => callback(value || {});
    ipcRenderer.on("segmentation:monitor-changed", listener);
    return () => ipcRenderer.removeListener("segmentation:monitor-changed", listener);
  },
  onSegmentationBackgrounded: (callback) => {
    const listener = (_event, value) => callback(value || {});
    ipcRenderer.on("segmentation:backgrounded", listener);
    return () => ipcRenderer.removeListener("segmentation:backgrounded", listener);
  },
  onCodexStatusChanged: (callback) => {
    const listener = (_event, value) => callback(value || {});
    ipcRenderer.on("codex:status-changed", listener);
    return () => ipcRenderer.removeListener("codex:status-changed", listener);
  },
  onProjectFilesChanged: (callback) => {
    const listener = (_event, value = {}) => callback(Object.freeze({
      sequence: Number(value.sequence || 0),
      changedAt: String(value.changedAt || ""),
      eventTypes: Object.freeze(Array.isArray(value.eventTypes) ? value.eventTypes.map(String) : []),
      relativePaths: Object.freeze(Array.isArray(value.relativePaths) ? value.relativePaths.map(String) : []),
      overflow: Boolean(value.overflow),
    }));
    ipcRenderer.on("projects:files-changed", listener);
    return () => ipcRenderer.removeListener("projects:files-changed", listener);
  },
  onActiveDocumentChanged: (callback) => {
    const listener = (_event, value) => callback(value || null);
    ipcRenderer.on("workspace:active-document-changed", listener);
    return () => ipcRenderer.removeListener("workspace:active-document-changed", listener);
  },
  onBeforeProjectDelete: (callback) => {
    const listener = (_event, value) => callback(value || {});
    ipcRenderer.on("projects:before-delete", listener);
    return () => ipcRenderer.removeListener("projects:before-delete", listener);
  },
});
