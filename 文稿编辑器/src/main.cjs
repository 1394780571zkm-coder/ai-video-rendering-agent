'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage, shell } = require('electron');

const {
  createNarrationProject,
  discoverProjects,
  loadProject,
  refreshProjectState,
  saveElementPlan,
  writeMotionElements,
} = require('./project-store.cjs');
const { ProviderSettingsStore } = require('./provider-client.cjs');
const { analyzeProjectElements, generateProjectElement } = require('./writer-service.cjs');
const { REVIEW_SCHEMA, buildReviewMessages, normalizeSuggestions } = require('./writing-review.cjs');
const { ReferenceLibraryStore } = require('./reference-library-store.cjs');
const { readPolishCopies, savePolishCopy, deletePolishCopy } = require('./polish-copy-store.cjs');
const { runFullManuscriptPolish } = require('./polish-coach-engine.cjs');
const {
  CodexWriterSettingsStore,
  createCodexTextSession,
  createWriterCodexAppServer,
} = require('./codex-writer-client.cjs');
const {
  assertWriterProjectDirectoryAvailable,
  finalizeUnit: finalizeWorkbenchUnit,
  isInside: isInsideWorkbenchPath,
  purgeExpiredWriterUnits,
  atomicWriteJson,
  readWriterProject,
  sha256,
  syncWriterProject,
  updateUnitPreparation,
} = require('./workbench-project-adapter.cjs');
const { WriterUnitOrchestrator } = require('./writer-unit-orchestrator.cjs');
const { pendingSelectionDeletion, purgeExpiredSelectionTasks } = require('./selection-task-cleanup.cjs');
const {
  executeProjectDeletion,
  formatBytes,
  measureProjectDeletionSizes,
  resolveWriterProjectDeletionTargets,
} = require('./writer-project-deletion.cjs');
const { readRecentProjectId, writeRecentProjectId } = require('./recent-project-store.cjs');
const { readProjectOutline, saveProjectOutline } = require('./project-outline.cjs');
const {
  addSharedAssetBuffer,
  addSharedAssetFile,
  attachCreativeIntentBuffer,
  attachCreativeIntentFile,
  attachCreativeIntentSharedAsset,
  listSharedAssets,
  removeCreativeIntentAttachment,
  removeSharedAsset,
  readCreativeIntentStore,
  writeCreativeIntentStore,
  saveCreativeIntent,
  updateCreativeIntentAttachment,
} = require('./creative-intent-store.cjs');
const {
  ensureWriterUnitCanvas,
  importWriterCanvasFiles,
  publicWriterUnitCanvas,
  saveWriterCanvasClipboardImage,
  saveWriterUnitCanvas,
  syncCreativeIntentsToCanvas,
  syncWriterCanvasProducts,
} = require('./writer-unit-canvas.cjs');
const { discoverAtomicSkills } = require('../../桌面工作台/src/atomic-skill-catalog.cjs');

const defaultProjectRoot = path.resolve(__dirname, '..', '..');
const projectRoot = process.env.WRITER_E2E_WORKSPACE_ROOT
  ? path.resolve(process.env.WRITER_E2E_WORKSPACE_ROOT)
  : defaultProjectRoot;
const appRoot = process.env.WRITER_E2E_APP_ROOT
  ? path.resolve(process.env.WRITER_E2E_APP_ROOT)
  : path.join(projectRoot, '文稿编辑器');
const referenceLibraryStore = new ReferenceLibraryStore({ appRoot });

let mainWindow = null;
let writerWebContents = null;
const outlineWindows = new Map();

async function openOutlineWindow(payload = {}) {
  const project = await assertProject(payload);
  const existing = outlineWindows.get(project.id);
  if (existing && !existing.isDestroyed()) { existing.show(); existing.focus(); return { opened: true }; }
  const window = new BrowserWindow({
    width: 1050, height: 800, minWidth: 480, minHeight: 400,
    title: `创作大纲 · ${project.name}`, show: false, alwaysOnTop: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  outlineWindows.set(project.id, window);
  window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('closed', () => outlineWindows.delete(project.id));
  await window.loadFile(path.join(__dirname, 'outline-window.html'), { query: { projectId: project.id, name: project.name } });
  window.show();
  return { opened: true };
}
let providerSettingsStore = null;
let codexSettingsStore = null;
let currentProjectId = null;
let recentProjectPath = null;
let unitOrchestrator = null;
let hostProjectDeletionHooks = null;
let ipcRegistered = false;
let backendInitialized = false;
const codexAppServer = createWriterCodexAppServer();
const backgroundUnitProcessingEnabled = process.env.WRITER_E2E_DISABLE_BACKGROUND !== '1';
const unitDeletionTimers = new Map();
const selectionDeletionTimers = new Map();
const documentOperationTails = new Map();

function activeWriterWebContents() {
  if (writerWebContents && !writerWebContents.isDestroyed()) return writerWebContents;
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) return mainWindow.webContents;
  return null;
}

let writerModels = [];
function emitCodexStatus(status = codexAppServer.publicStatus(), models = undefined) {
  if (Array.isArray(models)) writerModels = models;
  const target = activeWriterWebContents();
  if (target) {
    target.send('writer:codexStatus', {
      status,
      runtime: codexAppServer.runtimeStatus(),
      ...(Array.isArray(models) ? { models } : {}),
    });
  }
}

async function reconfigureWriterCodexProvider(providerConfig) {
  if (!providerConfig) return codexAppServer.publicStatus();
  const status = await codexAppServer.reconfigure(providerConfig, { restart: true });
  let models = [];
  if (status.canRun) {
    models = await codexAppServer.listModels({ refresh: true }).catch(() => []);
  }
  emitCodexStatus(status, models);
  return status;
}

codexAppServer.on('status', emitCodexStatus);

function emitProgress(progress) {
  activeWriterWebContents()?.send('writer:progress', progress);
}

function emitUnitTaskEvent(event) {
  activeWriterWebContents()?.send('writer:unitTaskEvent', event);
}

function isInside(parentPath, childPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function queueDocumentOperation(payload, operation) {
  const projectId = requestedProjectId(payload);
  const key = projectId.toLocaleLowerCase('zh-CN');
  const previous = documentOperationTails.get(key) || Promise.resolve();
  const result = previous.then(operation);
  const tail = result.then(() => undefined, () => undefined);
  documentOperationTails.set(key, tail);
  tail.then(() => {
    if (documentOperationTails.get(key) === tail) documentOperationTails.delete(key);
  });
  return result;
}

async function atomicWriteText(filePath, text) {
  const target = path.resolve(filePath);
  const temporaryPath = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(temporaryPath, String(text), 'utf8');
  try {
    await fsp.rename(temporaryPath, target);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
    await fsp.rm(target, { force: true });
    await fsp.rename(temporaryPath, target);
  } finally {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

function publicElement(element) {
  const outputFiles = (element.outputFiles || element.materials || []).map((file) => ({
    ...file,
    path: file.path || file.filePath,
    name: file.name || path.basename(file.path || file.filePath || ''),
  })).filter((file) => file.path);
  const status = ['generated', 'analyzed', 'unanalyzed'].includes(element.status) ? element.status : 'unanalyzed';
  return { ...element, status, materialDir: element.materialDir || element.materialPath, outputFiles };
}

function publicProject(project, includeText = false) {
  if (!project) return null;
  const result = {
    id: project.id,
    name: project.name,
    path: project.path,
    sourceFile: project.sourceFile || project.sourcePath,
    sourceRelativePath: project.sourceRelativePath,
    sourceModifiedAt: project.sourceModifiedAt,
    status: project.status,
    counts: project.counts,
    error: project.error,
  };
  if (includeText) result.text = project.text ?? project.sourceText ?? '';
  return result;
}

async function chooseCurrentProject(projects) {
  const valid = projects.filter((project) => project.status !== 'invalid' && project.sourcePath);
  if (!valid.length) {
    if (currentProjectId !== null) {
      currentProjectId = null;
      if (recentProjectPath) await writeRecentProjectId(recentProjectPath, null);
    }
    return null;
  }
  if (!valid.some((project) => project.id === currentProjectId)) {
    currentProjectId = valid[0].id;
    if (recentProjectPath) await writeRecentProjectId(recentProjectPath, currentProjectId);
  }
  return loadProject(appRoot, currentProjectId);
}

async function publicState(extra = {}, opened = null) {
  const projects = opened ? opened.projects : await discoverProjects(appRoot);
  const currentProject = opened ? opened.currentProject : await chooseCurrentProject(projects);
  const workbenchProject = opened ? opened.workbenchProject : currentProject
    ? await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: currentProject.id }).catch(() => null)
    : null;
  const [sharedAssets, polishCopies] = await Promise.all([
    workbenchProject?.projectRoot ? listSharedAssets({ projectRoot: workbenchProject.projectRoot }).catch(() => []) : [],
    currentProject?.path ? readPolishCopies(currentProject.path).catch(() => []) : [],
  ]);
  // Startup uses the local snapshot. The existing status event supplies the
  // model list even if the connection finishes after the editor is visible.
  const codexStatus = opened ? codexAppServer.publicStatus() : await codexAppServer.getStatus();
  let codexModels = opened ? writerModels : [];
  if (!opened && codexStatus.canRun) {
    codexModels = await codexAppServer.listModels().catch(() => []);
  }
  return {
    appRoot,
    libraryRoot: path.join(appRoot, '文稿储存'),
    projects: projects.map((project) => publicProject(project, false)),
    currentProject: publicProject(currentProject, true),
    elements: (currentProject?.elements || []).map(publicElement),
    workbenchProject,
    sharedAssets,
    polishCopies,
    modelSettings: {
      codex: {
        status: codexStatus,
        runtime: codexAppServer.runtimeStatus(),
        models: codexModels,
        selection: codexSettingsStore.getPublic(),
      },
    },
    ...extra,
  };
}

async function bootstrapState() {
  const projects = await discoverProjects(appRoot);
  const currentProject = await chooseCurrentProject(projects);
  let workbenchProject = null;
  if (currentProject) {
    workbenchProject = await syncProjectToWorkbench(currentProject, currentProject.sourceText);
    await ensureProjectUnitCanvases(workbenchProject);
  }
  const result = await publicState({}, { projects, currentProject, workbenchProject });
  // The selected project was scheduled by syncProjectToWorkbench. Other
  // documents' deletion timers need not delay this document's first paint.
  restoreSelectionTimers(projects, currentProject?.id).catch(error => console.warn('恢复清理计时失败', error.message));
  return result;
}

async function restoreSelectionTimers(projects, currentId) {
  for (const project of projects) {
    if (!backendInitialized) return;
    if (project.id === currentId) continue;
    const saved = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }).catch(() => null);
    if (backendInitialized && saved && !selectionDeletionTimers.has(project.id)) scheduleSelectionDeletionCleanup(project.id, saved);
  }
}

function requestedProjectId(payload = {}) {
  return String(payload.projectId || payload.projectName || currentProjectId || '').trim();
}

async function assertProject(payload = {}) {
  const projectId = requestedProjectId(payload);
  if (!projectId) throw new Error('请先选择或新建文稿项目。');
  const project = await loadProject(appRoot, projectId);
  return project;
}

async function syncProjectToWorkbench(project, text = project?.sourceText || '', options = {}) {
  if (!project) return null;
  const workbenchProject = await syncWriterProject({
    workspaceRoot: projectRoot,
    writerProjectId: project.id,
    projectName: project.name,
    sourceText: text,
    sourceFileName: path.basename(project.sourcePath || project.sourceFile || `${project.name}.md`),
    includeTrailingUnit: options.includeTrailingUnit !== false,
    narrationImport: options.narrationImport,
  });
  scheduleUnitDeletionCleanup(project.id, workbenchProject.index?.pendingDeletionUnits || []);
  scheduleSelectionDeletionCleanup(project.id, workbenchProject);
  await require('./spoken-article-export.cjs').exportSpokenArticle({
    workspaceRoot: projectRoot, projectId: project.id, text, units: workbenchProject.units,
  });
  return workbenchProject;
}

async function ensureProjectUnitCanvases(workbenchProject) {
  for (const unit of workbenchProject?.units || []) {
    const canvas = await ensureWriterUnitCanvas({
      workspaceRoot: projectRoot,
      projectId: workbenchProject.projectId,
      unit,
    });
    // The snapshot predates canvas creation. Reflect the validated result
    // without re-reading every material and output file in the project.
    if (canvas.created || canvas.updated) Object.assign(unit, {
      collaborationCanvasExists: true, collaborationCanvasValid: true, collaborationCanvasError: '',
      collaborationCanvasSha256: canvas.canvasSha256,
      collaborationCanvasNodeCount: canvas.nodeCount, collaborationCanvasEdgeCount: canvas.edgeCount,
    });
  }
}

function deletionTimerKey(writerProjectId, unitId) {
  return `${writerProjectId}:${unitId}`;
}

function scheduleSelectionDeletionCleanup(writerProjectId, project, retryDelayMs = 0) {
  const previous = selectionDeletionTimers.get(writerProjectId);
  if (previous) clearTimeout(previous);
  selectionDeletionTimers.delete(writerProjectId);
  const pending = pendingSelectionDeletion(project);
  if (!pending.length) return;
  const waitMs = Math.max(retryDelayMs, 0, Math.min(...pending.map((entry) => entry.purgeAfter)) - Date.now());
  const timer = setTimeout(async () => {
    try {
      // Undo may still be waiting for the normal autosave debounce. Flush the
      // editor before taking the serialized, on-disk deletion decision.
      const contents = activeWriterWebContents();
      if (contents) {
        const saved = await contents.executeJavaScript('typeof flushSave === "function" ? flushSave() : true');
        if (saved === false) throw new Error('撤回保护：文稿尚未成功保存，暂缓清理。');
      }
      if (selectionDeletionTimers.get(writerProjectId) !== timer) return;
      await queueDocumentOperation({ projectId: writerProjectId }, async () => {
        const result = await purgeExpiredSelectionTasks({ workspaceRoot: projectRoot, writerProjectId,
          isUnitBusy: (unitId) => hasWriterUnitActivity(writerProjectId, unitId) });
        if (result.removedIntentIds.length) emitUnitTaskEvent({ writerProjectId, type: 'units_purged', removedIntentIds: result.removedIntentIds });
      });
    } catch (error) { console.warn('选区任务清理已暂缓：', error.message); }
    if (selectionDeletionTimers.get(writerProjectId) !== timer) return;
    const latest = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId }).catch(() => null);
    if (latest) scheduleSelectionDeletionCleanup(writerProjectId, latest, 5000);
  }, waitMs + 500);
  timer.unref?.();
  selectionDeletionTimers.set(writerProjectId, timer);
}

function cancelDeletionTimer(writerProjectId, unitId) {
  const key = deletionTimerKey(writerProjectId, unitId);
  const timer = unitDeletionTimers.get(key);
  if (timer) clearTimeout(timer);
  unitDeletionTimers.delete(key);
}

function scheduleUnitDeletionCleanup(writerProjectId, pendingUnits = []) {
  const pendingIds = new Set((pendingUnits || []).map((unit) => unit.id));
  for (const key of [...unitDeletionTimers.keys()]) {
    if (!key.startsWith(`${writerProjectId}:`)) continue;
    const unitId = key.slice(writerProjectId.length + 1);
    if (!pendingIds.has(unitId)) cancelDeletionTimer(writerProjectId, unitId);
  }
  for (const unit of pendingUnits || []) {
    if (!/^u\d{3}$/.test(String(unit?.id || ''))) continue;
    cancelDeletionTimer(writerProjectId, unit.id);
    const waitMs = Math.max(0, Date.parse(String(unit.purgeAfter || '')) - Date.now());
    const timer = setTimeout(async () => {
      unitDeletionTimers.delete(deletionTimerKey(writerProjectId, unit.id));
      const result = await purgeExpiredWriterUnits({ workspaceRoot: projectRoot, writerProjectId }).catch(() => null);
      if (result?.pendingDeletionUnits) scheduleUnitDeletionCleanup(writerProjectId, result.pendingDeletionUnits);
      if (result?.purgedUnitIds?.length) emitUnitTaskEvent({
        sequence: Date.now(),
        writerProjectId,
        type: 'units_purged',
        purgedUnitIds: result.purgedUnitIds,
      });
    }, waitMs + 25);
    timer.unref?.();
    unitDeletionTimers.set(deletionTimerKey(writerProjectId, unit.id), timer);
  }
}

async function initializeImportedUnits(project, workbenchProject) {
  if (!workbenchProject?.units?.length) return 0;
  let initialized = 0;
  for (const unit of workbenchProject.units) {
    await ensureWriterUnitCanvas({
      workspaceRoot: projectRoot,
      projectId: workbenchProject.projectId,
      unit,
    });
    await updateUnitPreparation({
      workspaceRoot: projectRoot,
      writerProjectId: project.id,
      unitId: unit.id,
      patch: {
        status: 'pending_analysis',
        phase: 'waiting_for_explicit_preparation',
        message: '导入的 Unit 文件与共建画布已经建立；请逐个核对后点击“分析并准备当前单元”。',
        fullPreparationReady: false,
      },
    });
    initialized += 1;
  }
  return initialized;
}

async function selectProject(payload = {}) {
  const project = await loadProject(appRoot, requestedProjectId(payload));
  let workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }).catch(() => null);
  const sourceHash = crypto.createHash('sha256').update(String(project.sourceText ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), 'utf8').digest('hex');
  // Switching an unchanged document is a read, not a full project migration.
  // External edits still take the normal synchronization/repair path.
  if (!workbenchProject || workbenchProject.index?.sourceHash !== sourceHash) {
    workbenchProject = await syncProjectToWorkbench(project, project.sourceText);
    await ensureProjectUnitCanvases(workbenchProject);
  }
  currentProjectId = project.id;
  if (recentProjectPath) await writeRecentProjectId(recentProjectPath, currentProjectId);
  return {
    currentProject: publicProject(project, true),
    elements: (project.elements || []).map(publicElement),
    workbenchProject,
    polishCopies: await readPolishCopies(project.path).catch(() => []),
  };
}

async function createProject(payload = {}) {
  const name = String(payload.name || payload.projectName || '').trim();
  const sourceText = typeof payload.sourceText === 'string' ? payload.sourceText : typeof payload.text === 'string' ? payload.text : '';
  const sourceFileName = String(payload.sourceFileName || payload.fileName || '').trim();
  if (!name) throw new Error('请填写文稿项目名称。');
  await assertWriterProjectDirectoryAvailable({ workspaceRoot: projectRoot, writerProjectId: name, projectName: name });
  const hasSourceText = Boolean(sourceText.trim());
  emitProgress({ phase: 'creating', percent: 3, message: hasSourceText ? `正在建立“${name}”并保存导入文稿…` : `正在建立空白文稿“${name}”…` });
  const project = await createNarrationProject(appRoot, name, { sourceText, sourceFileName });
  currentProjectId = project.id;
  const workbenchProject = await syncProjectToWorkbench(project, sourceText, { includeTrailingUnit: hasSourceText });
  const initializedUnitCount = hasSourceText ? await initializeImportedUnits(project, workbenchProject) : 0;
  if (recentProjectPath) await writeRecentProjectId(recentProjectPath, currentProjectId);
  emitProgress({
    phase: 'complete',
    percent: 100,
    message: hasSourceText
      ? `项目已建立，${initializedUnitCount} 个 Unit 文件与画布已落盘；尚未启动后台分析。`
      : '空白文稿项目已创建，可以开始写作。',
  });
  return publicState({
    projectCreated: true,
    projectBlank: !hasSourceText,
    backgroundQueued: 0,
    initializedUnitCount,
    analysisComplete: false,
    analysisSkipped: !hasSourceText,
  });
}

function clearProjectResourcesInWriter(projectId) {
  const id = String(projectId || '').trim();
  if (!id) return;
  const unitTimer = unitDeletionTimers.get(id);
  if (unitTimer) {
    clearTimeout(unitTimer);
    unitDeletionTimers.delete(id);
  }
  const selectionTimer = selectionDeletionTimers.get(id);
  if (selectionTimer) {
    clearTimeout(selectionTimer);
    selectionDeletionTimers.delete(id);
  }
  const outlineWin = outlineWindows.get(id);
  if (outlineWin && !outlineWin.isDestroyed()) {
    outlineWin.close();
  }
  outlineWindows.delete(id);
  if (currentProjectId === id) currentProjectId = null;
}

async function notifyWriterProjectDeletedFromHost(projectId) {
  clearProjectResourcesInWriter(projectId);
  const state = await publicState({
    projectDeleted: true,
    deletedProjectId: String(projectId || '').trim(),
  }).catch(() => null);
  const target = activeWriterWebContents();
  if (state && target && !target.isDestroyed()) {
    target.send('writer:project-deleted-from-host', state);
  }
  return state;
}

function buildDeletionDetailLines(deletion, sizes) {
  const lines = [
    `文稿源（${formatBytes(sizes.writerBytes)}）：${deletion.writerTarget}`,
    deletion.workbenchTarget
      ? `工作台项目与全部制作/渲染文件（${formatBytes(sizes.workbenchBytes)}）：${deletion.workbenchTarget}`
      : '工作台项目：未找到关联目录',
  ];
  if (deletion.editorRunTargets?.length) {
    lines.push(
      `口播剪辑运行文件（${deletion.editorRunTargets.length} 项，${formatBytes(sizes.editorRunsBytes)}）：${deletion.editorRunTargets.join('；')}`,
    );
  }
  if (deletion.standaloneNarrationTargets?.length) {
    lines.push(
      `无文稿暂存媒体（${formatBytes(sizes.standaloneBytes)}）：${deletion.standaloneNarrationTargets.join('；')}`,
    );
  }
  if (deletion.spokenArticleTargets?.length) {
    lines.push(
      `口播提词原稿（${formatBytes(sizes.spokenArticleBytes)}）：${deletion.spokenArticleTargets.join('；')}`,
    );
  }
  lines.push(`预计释放软件目录空间：${formatBytes(sizes.totalBytes)}`);
  return lines.join('\n');
}

async function deleteProject(payload = {}) {
  const projectId = requestedProjectId(payload);
  if (!projectId) throw new Error('请先选择要删除的文稿项目。');
  if (unitOrchestrator?.hasProjectActivity(projectId)) {
    throw new Error('这个项目仍有 Unit 或图片任务正在运行，请等待任务完成后再删除。');
  }
  const projects = await discoverProjects(appRoot);
  const project = projects.find((entry) => entry.id === projectId);
  if (!project) throw new Error('找不到要删除的文稿项目。');
  const deletion = await resolveWriterProjectDeletionTargets({
    appRoot,
    workspaceRoot: projectRoot,
    project,
  });
  await hostProjectDeletionHooks?.assertCanDelete?.(deletion);
  const sizes = await measureProjectDeletionSizes(deletion);
  const detailPaths = buildDeletionDetailLines(deletion, sizes);
  const confirmation = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: '删除文稿项目',
    message: `确定删除“${project.name}”吗？`,
    detail: `将彻底清理该项目的所有制作文件、Unit 素材、剪辑缓存、口播原片副本与最终渲染视频，避免残留在软件目录中。\n\n${detailPaths}`,
    buttons: ['取消', '彻底删除全部文件', '仅文稿进回收站，清理制作文件'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (confirmation.response !== 1 && confirmation.response !== 2) return { canceled: true };
  const mode = confirmation.response === 2 ? 'trash_manuscript_clean_production' : 'permanent';

  if (unitOrchestrator?.hasProjectActivity(projectId)) {
    throw new Error('这个项目仍有 Unit 或图片任务正在运行，请等待任务完成后再删除。');
  }
  await hostProjectDeletionHooks?.assertCanDelete?.(deletion);

  clearProjectResourcesInWriter(projectId);
  await hostProjectDeletionHooks?.beforeDelete?.(deletion);
  let deletionResult = null;
  let deletionError = null;
  try {
    deletionResult = await executeProjectDeletion(deletion, {
      mode,
      trashItem: (target) => shell.trashItem(target),
      cleanEditorJobs: hostProjectDeletionHooks?.cleanEditorJobs,
      onProgress: emitProgress,
    });
  } catch (error) {
    deletionError = error;
    throw error;
  } finally {
    await hostProjectDeletionHooks?.afterDelete?.(deletion, {
      ok: !deletionError,
      result: deletionResult,
      error: deletionError,
    });
  }

  return publicState({
    projectDeleted: true,
    deletedProjectId: projectId,
    deletedProjectName: project.name,
    deletionMode: mode,
    freedBytes: sizes.totalBytes,
    deletedPaths: deletionResult.deletedPaths,
    deletedEditorRunJobIds: deletionResult.deletedEditorRunJobIds,
  });
}

async function saveDocument(payload = {}) {
  const project = await assertProject(payload);
  const text = typeof payload.text === 'string' ? payload.text : project.sourceText;
  if (typeof payload.baseText === 'string' && payload.baseText.replace(/\r\n?/g, '\n') !== project.sourceText.replace(/\r\n?/g, '\n')) {
    throw new Error('文稿已在另一窗口更新。请保留本次编辑内容，重新打开文稿后再应用。');
  }
  if (!isInside(project.path, project.sourcePath)) throw new Error('原始文稿路径越界。');
  await atomicWriteText(project.sourcePath, text);
  const refreshed = await refreshProjectState(appRoot, project.id);
  const before = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }).catch(() => null);
  const workbenchProject = await syncProjectToWorkbench(refreshed, text);
  await ensureProjectUnitCanvases(workbenchProject);
  const currentByRecordKey = new Map(workbenchProject.units.map((unit) => [unit.recordKey, unit.id]));
  const removedIds = [...new Set((before?.units || [])
    .filter((unit) => currentByRecordKey.get(unit.recordKey) !== unit.id)
    .map((unit) => unit.id))];
  if (removedIds.length) unitOrchestrator?.cancelUnits(project.id, removedIds);
  scheduleUnitDeletionCleanup(project.id, workbenchProject.index?.pendingDeletionUnits || []);
  return {
    ok: true,
    projectId: project.id,
    savedAt: new Date().toISOString(),
    sourceHash: sha256(text),
    workbenchProject,
  };
}

async function readWorkbenchNarrationSource(writerProjectId, workbenchProjectId) {
  const project = await assertProject({ projectId: writerProjectId });
  const linked = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId });
  if (linked?.projectId !== workbenchProjectId) throw new Error('写作助手和剪辑工作台的项目关联已变化。');
  const text = project.sourceText.replace(/^\uFEFF/u, '').replace(/\r\n?/g, '\n');
  if (linked.index.sourceHash !== sha256(text)) throw new Error('请先等写作助手保存原稿，再回到剪辑工作台。');
  if (linked.units.some((unit) => unit.creativeIntentError)) throw new Error('原稿中有无法读取的选区资料，请先在写作助手检查。');
  return {
    text,
    importId: linked.manifest.writerIntegration?.narrationImportId || '',
    units: linked.units.map((unit) => {
      const products = (unit.preparation?.skillWorkspaces || []).flatMap((workspace) => workspace.products || []);
      const outputPaths = new Set(unit.outputFiles.map((file) => path.resolve(file.path)));
      const intents = unit.creativeIntents.map((intent) => ({
        ...intent,
        products: products.filter((product) => (product.intentId || product.locationTag?.intentId) === intent.intentId)
          .map((product) => {
            const output = product.path || product.outputPath || product.filePath;
            return {
              name: product.title || (output ? path.basename(output) : '选区任务结果'),
              path: output && outputPaths.has(path.resolve(output)) ? path.resolve(output) : '',
              summary: String(product.summary || product.content || product.message || '').slice(0, 800),
              sources: (Array.isArray(product.sources) ? product.sources : []).slice(0, 6).map((entry) => ({
                title: String(entry.title || entry.publisher || ''),
                note: String(entry.claim || '').slice(0, 200),
              })),
            };
          }),
      }));
      const { start, end } = unit.sourceSpan;
      return { id: unit.id, text: text.slice(start, end), start, end, intents };
    }),
  };
}

function getWorkbenchNarrationSource(writerProjectId, workbenchProjectId) {
  return queueDocumentOperation({ projectId: writerProjectId }, () => readWorkbenchNarrationSource(writerProjectId, workbenchProjectId));
}

function applyWorkbenchNarration({ writerProjectId, workbenchProjectId, sourceFingerprint, fingerprint, text, narrationImport }) {
  return queueDocumentOperation({ projectId: writerProjectId }, async () => {
    const project = await assertProject({ projectId: writerProjectId });
    let linked = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId });
    if (linked?.projectId !== workbenchProjectId || !isInside(project.path, project.sourcePath)) {
      throw new Error('写作助手和剪辑工作台的项目关联已变化。');
    }
    if (linked.manifest.writerIntegration?.narrationImportId !== narrationImport.id) {
      const current = await readWorkbenchNarrationSource(writerProjectId, workbenchProjectId);
      if (fingerprint(current) !== sourceFingerprint) throw new Error('原稿或选区素材已变化，请重新校对并匹配。');
      const activeIds = current.units.map((unit) => unit.id);
      if (activeIds.some((unitId) => hasWriterUnitActivity(writerProjectId, unitId))) {
        throw new Error('还有原稿单元任务正在执行，结束后可以继续确认。');
      }
      linked = await syncProjectToWorkbench(project, text, { narrationImport });
    } else {
      await require('./spoken-article-export.cjs').exportSpokenArticle({
        workspaceRoot: projectRoot, projectId: project.id, text, units: linked.units,
      });
    }
    await ensureProjectUnitCanvases(linked);
    if (project.sourceText !== text) await atomicWriteText(project.sourcePath, text);
    const refreshed = await refreshProjectState(appRoot, project.id);
    return { currentProject: publicProject(refreshed, true), workbenchProject: linked };
  });
}

async function analyzeElements(payload = {}) {
  const projectId = requestedProjectId(payload);
  if (!projectId) throw new Error('请先选择或新建文稿项目。');
  let sourceSnapshot = null;
  let elementSnapshot = '';
  const projectStore = {
    load: () => queueDocumentOperation({ projectId }, async () => {
      const project = await assertProject({ projectId });
      if (typeof payload.text === 'string' && payload.text !== project.sourceText) {
        await atomicWriteText(project.sourcePath, payload.text);
      }
      sourceSnapshot = await loadProject(appRoot, projectId);
      elementSnapshot = JSON.stringify(sourceSnapshot.index?.elements || []);
      return sourceSnapshot;
    }),
    writeMotionElements: (_appRoot, _projectId, result, options) => queueDocumentOperation({ projectId }, async () => {
      const current = await loadProject(appRoot, projectId);
      if (!sourceSnapshot || current.sourceHash !== sourceSnapshot.sourceHash) {
        throw new Error('分析期间正文已经变化，本次旧分析不会覆盖新正文；请重新分析。');
      }
      if (JSON.stringify(current.index?.elements || []) !== elementSnapshot) {
        throw new Error('分析期间现有方案已经变化，本次旧分析不会覆盖新方案；请重新分析。');
      }
      return writeMotionElements(appRoot, projectId, result, options);
    }),
    refreshProjectState,
  };
  const callTextModel = createCodexTextSession({
    codexAppServer,
    settingsStore: codexSettingsStore,
    cwd: appRoot,
    taskLabel: payload.scope === 'selection' ? '选中文字两轮动效分析' : '全文两轮动效分析',
    onProgress: emitProgress,
  });
  await analyzeProjectElements({
    appRoot,
    projectId,
    scope: payload.scope === 'selection'
      ? {
          type: 'selection',
          start: Number(payload.selection?.start ?? payload.start),
          end: Number(payload.selection?.end ?? payload.end),
          text: String(payload.selection?.text ?? payload.selectedText ?? ''),
        }
      : { type: 'all' },
    callTextModel,
    onProgress: emitProgress,
    projectStore,
  });
  return publicState({ analysisComplete: true, semanticRounds: 2 });
}

async function reviewDocument(mode, payload = {}) {
  await assertProject(payload);
  const text = payload?.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('文稿内容为空。');
  if (mode === 'polish') {
    return polishDocumentWithCoach(payload);
  }
  const callTextModel = createCodexTextSession({
    codexAppServer,
    settingsStore: codexSettingsStore,
    cwd: appRoot,
    taskLabel: '文稿校对',
  });
  const { data } = await callTextModel({
    messages: buildReviewMessages('proofread', text, '', []),
    schema: REVIEW_SCHEMA,
    schemaName: 'writing_review',
  });
  return { suggestions: normalizeSuggestions(text, data?.suggestions, []) };
}

async function polishDocumentWithCoach(payload = {}) {
  await assertProject(payload);
  const text = payload?.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('文稿内容为空，无法润色。');

  const selectedIds = Array.isArray(payload.selectedReferenceIds) ? payload.selectedReferenceIds : [];
  const libraryReferences = selectedIds.length
    ? await referenceLibraryStore.resolveSelectedReferences(selectedIds)
    : [];
  const adhocReferences = (Array.isArray(payload.references) ? payload.references : [])
    .filter((item) => item && typeof item.text === 'string' && item.text.trim())
    .map((item, idx) => ({
      id: `adhoc_${idx + 1}`,
      name: String(item.name || item.title || `临时参考文稿 ${idx + 1}`).trim(),
      author: String(item.author || '临时导入').trim(),
      styleSummary: String(item.styleSummary || '').trim(),
      alwaysInclude: false,
      text: item.text,
    }));

  const combinedReferences = [...libraryReferences, ...adhocReferences];
  const callTextModel = createCodexTextSession({
    codexAppServer,
    settingsStore: codexSettingsStore,
    cwd: appRoot,
    taskLabel: '百万博主结构润色与写作辅导',
    onProgress: emitProgress,
  });

  return runFullManuscriptPolish({
    appRoot,
    text,
    instruction: String(payload.instruction || ''),
    references: combinedReferences,
    callTextModel,
  });
}

async function importPolishReferencesViaDialog(payload = {}) {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择优秀参考文稿导入长期文稿库',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Markdown 或文本文件', extensions: ['md', 'markdown', 'txt'] },
    ],
  });
  if (result.canceled || !result.filePaths?.length) {
    return { canceled: true, ...(await referenceLibraryStore.listArticles()) };
  }
  const entries = [];
  for (const filePath of result.filePaths) {
    const content = await fsp.readFile(filePath, 'utf8');
    entries.push({
      title: path.basename(filePath, path.extname(filePath)),
      author: String(payload.author || '').trim() || '本地导入',
      tags: payload.tags || [],
      alwaysInclude: Boolean(payload.alwaysInclude),
      text: content,
    });
  }
  return referenceLibraryStore.addArticles(entries);
}

async function saveCurrentElementPlan(payload = {}) {
  const project = await assertProject(payload);
  const elementId = String(payload.elementId || payload.id || '').trim();
  if (!elementId) throw new Error('缺少动效元素编号。');
  await saveElementPlan(appRoot, project.id, elementId, String(payload.plan || ''));
  return publicState();
}

async function generateElement(payload = {}) {
  const project = await assertProject(payload);
  const elementId = String(payload.elementId || payload.id || '').trim();
  if (!elementId) throw new Error('缺少动效元素编号。');
  const element = project.elements.find((candidate) => candidate.id === elementId);
  if (!element) throw new Error(`找不到动效元素：${elementId}`);
  if (typeof payload.plan === 'string' && payload.plan.trim() && payload.plan.trim() !== element.plan) {
    await saveElementPlan(appRoot, project.id, elementId, payload.plan.trim());
  }
  emitProgress({ phase: 'generation', percent: 10, message: `正在为“${element.primaryText}”准备素材…` });
  const callTextModel = createCodexTextSession({
    codexAppServer,
    settingsStore: codexSettingsStore,
    cwd: appRoot,
    taskLabel: `动效元素“${element.primaryText}”素材生成`,
    onProgress: emitProgress,
  });
  await generateProjectElement({
    appRoot,
    projectId: project.id,
    elementId,
    settingsStore: providerSettingsStore,
    callTextModel,
    onProgress: emitProgress,
  });
  return publicState();
}

async function finalizeUnit(payload = {}) {
  const project = await assertProject(payload);
  const text = typeof payload.text === 'string' ? payload.text : project.sourceText;
  const eventId = String(payload.eventId || '').trim();
  if (!eventId) throw new Error('缺少本次 Enter 的事件编号。');
  if (!isInside(project.path, project.sourcePath)) throw new Error('原始文稿路径越界。');
  const before = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }).catch(() => null);
  await atomicWriteText(project.sourcePath, text);
  await refreshProjectState(appRoot, project.id);
  const finalized = await finalizeWorkbenchUnit({
    workspaceRoot: projectRoot,
    writerProjectId: project.id,
    projectName: project.name,
    sourceText: text,
    sourceFileName: path.basename(project.sourcePath),
    caretOffset: Number(payload.caretOffset),
    eventId,
  });
  await ensureProjectUnitCanvases(finalized);
  const currentByRecordKey = new Map(finalized.units.map((unit) => [unit.recordKey, unit.id]));
  const replacedIds = [...new Set((before?.units || [])
    .filter((unit) => currentByRecordKey.get(unit.recordKey) !== unit.id)
    .map((unit) => unit.id))];
  if (replacedIds.length) unitOrchestrator?.cancelUnits(project.id, replacedIds);
  return {
    ok: true,
    projectId: project.id,
    finalizedUnitId: finalized.finalizedUnitId,
    duplicate: finalized.duplicate === true,
    ignored: finalized.ignored === true,
    reason: finalized.reason || '',
    workbenchProject: await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }),
  };
}

async function prepareUnit(payload = {}) {
  const project = await assertProject(payload);
  const unitId = String(payload.unitId || '').trim();
  if (!/^u\d{3}$/.test(unitId)) throw new Error('Unit ID 格式无效。');
  const workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id });
  const unit = workbenchProject?.units.find((entry) => entry.id === unitId);
  if (!unit) throw new Error(`找不到 Unit：${unitId}`);
  await ensureWriterUnitCanvas({ workspaceRoot: projectRoot, projectId: workbenchProject.projectId, unit });
  if (!unitOrchestrator) {
    if (backgroundUnitProcessingEnabled !== false) throw new Error('分析后台在当前会话中未启动。');
    await updateUnitPreparation({
      workspaceRoot: projectRoot,
      writerProjectId: project.id,
      unitId,
      patch: {
        status: 'queued',
        phase: 'preparing',
        message: '界面验收模式已确认：只有点击准备按钮后才建立后台任务。',
        fullPreparationReady: false,
      },
    });
    return {
      ok: true,
      queued: true,
      e2eSimulated: true,
      workbenchProject: await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }),
    };
  }
  const queued = await unitOrchestrator.enqueue({
    writerProjectId: project.id,
    unitId,
    unitRevision: unit.revision,
    force: true,
  });
  return {
    ok: true,
    ...queued,
    workbenchProject: await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }),
  };
}

const lastOutputRecoveryByProject = new Map();
async function listUnitTasks(payload = {}) {
  const project = await assertProject(payload);
  const now = Date.now();
  if (unitOrchestrator?.recoverCreativeIntentOutputs && now - (lastOutputRecoveryByProject.get(project.id) || 0) > 60_000) {
    lastOutputRecoveryByProject.set(project.id, now);
    try { await unitOrchestrator.recoverCreativeIntentOutputs(project.id); }
    catch (error) { lastOutputRecoveryByProject.delete(project.id); throw error; }
  }
  const workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id });
  return { projectId: project.id, workbenchProject };
}

async function retryUnitTask(payload = {}) {
  const project = await assertProject(payload);
  const unitId = String(payload.unitId || '').trim();
  if (!/^u\d{3}$/.test(unitId)) throw new Error('Unit ID 格式无效。');
  if (!unitOrchestrator) throw new Error('创作后台在当前测试会话中未启动。');
  const taskId = String(payload.taskId || '').trim();
  const result = await unitOrchestrator.retry({ writerProjectId: project.id, unitId, taskId });
  return {
    ok: true,
    ...result,
    workbenchProject: await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }),
  };
}

async function cancelUnitTask(payload = {}) {
  const project = await assertProject(payload);
  const unitId = String(payload.unitId || '').trim();
  const taskId = String(payload.taskId || '').trim();
  if (!/^u\d{3}$/.test(unitId)) throw new Error('Unit ID 格式无效。');
  if (!taskId) throw new Error('缺少要取消的任务编号。');
  if (!unitOrchestrator) throw new Error('创作后台在当前测试会话中未启动。');
  const result = await unitOrchestrator.cancelTask({ writerProjectId: project.id, unitId, taskId, skillId: String(payload.skillId || '').trim() });
  return {
    ok: true,
    ...result,
    projectId: project.id,
    workbenchProject: await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }),
  };
}

const IMAGE_REFINEMENT_ALLOWED_KEYS = new Set([
  'projectId',
  'unitId',
  'skillId',
  'productId',
  'instruction',
]);
const IMAGE_REFINEMENT_INSTRUCTION_MAX_LENGTH = 2000;

function requireRefinementIdentifier(value, label, maxLength) {
  if (typeof value !== 'string') throw new Error(`${label} 必须是文字编号。`);
  const normalized = value.trim();
  if (!normalized) throw new Error(`缺少 ${label}。`);
  if ([...normalized].length > maxLength) throw new Error(`${label} 过长。`);
  if (/[\u0000-\u001f\u007f]/u.test(normalized)) throw new Error(`${label} 含有无效控制字符。`);
  return normalized;
}

function validateImageRefinementPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('图片微调请求格式无效。');
  }
  for (const key of Object.keys(payload)) {
    if (!IMAGE_REFINEMENT_ALLOWED_KEYS.has(key)) {
      throw new Error(`图片微调请求含有不允许的字段：${key}`);
    }
  }
  const projectId = requireRefinementIdentifier(payload.projectId, '项目编号', 80);
  if (/[<>:"/\\|?*]/u.test(projectId) || /[. ]$/u.test(projectId)) {
    throw new Error('项目编号格式无效。');
  }
  const unitId = requireRefinementIdentifier(payload.unitId, 'Unit 编号', 4);
  if (!/^u\d{3}$/u.test(unitId)) throw new Error('Unit ID 格式无效。');
  const skillId = requireRefinementIdentifier(payload.skillId, '原子化技能编号', 240);
  const productId = requireRefinementIdentifier(payload.productId, '图片成品编号', 160);
  if (typeof payload.instruction !== 'string') throw new Error('图片微调说明必须是文字。');
  const instruction = payload.instruction.trim();
  if (!instruction) throw new Error('请填写图片微调说明。');
  if ([...instruction].length > IMAGE_REFINEMENT_INSTRUCTION_MAX_LENGTH) {
    throw new Error(`图片微调说明不能超过 ${IMAGE_REFINEMENT_INSTRUCTION_MAX_LENGTH} 个字符。`);
  }
  if (/\u0000/u.test(instruction)) throw new Error('图片微调说明含有无效字符。');
  return { projectId, unitId, skillId, productId, instruction };
}

async function refineImageProduct(payload = {}) {
  const request = validateImageRefinementPayload(payload);
  const project = await assertProject({ projectId: request.projectId });
  const workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id });
  const unit = workbenchProject?.units?.find((entry) => entry.id === request.unitId);
  if (!unit) throw new Error(`找不到 Unit：${request.unitId}`);

  const skillWorkspace = (unit.preparation?.skillWorkspaces || [])
    .find((entry) => String(entry.skillId || entry.id || '') === request.skillId);
  if (!skillWorkspace) throw new Error('当前 Unit 中找不到这个原子化技能。');
  const imageProduct = (skillWorkspace.products || [])
    .find((entry) => String(entry.id || '') === request.productId && entry.type === 'image');
  if (!imageProduct) throw new Error('当前原子化技能中找不到这张图片成品。');
  if (!unitOrchestrator || typeof unitOrchestrator.refineImageProduct !== 'function') {
    throw new Error('图片微调后台尚未启动。');
  }

  // Deliberately pass opaque IDs only. The orchestrator resolves and validates
  // the source image and destination revision paths inside the Unit directory.
  const result = await unitOrchestrator.refineImageProduct({
    writerProjectId: project.id,
    unitId: request.unitId,
    skillId: request.skillId,
    productId: request.productId,
    instruction: request.instruction,
  });
  return {
    ok: result?.ok !== false,
    status: String(result?.status || 'queued'),
    projectId: project.id,
    unitId: request.unitId,
    skillId: request.skillId,
    productId: request.productId,
    taskId: typeof result?.taskId === 'string' ? result.taskId : '',
    message: typeof result?.message === 'string' ? result.message : '图片微调任务已进入后台。',
    workbenchProject: result?.workbenchProject
      || await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }),
  };
}

function safeImportedName(fileName) {
  const normalized = path.basename(String(fileName || '素材'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 120);
  return normalized || `素材-${Date.now()}`;
}

async function uniqueDestination(directory, fileName) {
  const extension = path.extname(fileName);
  const stem = path.basename(fileName, extension);
  for (let index = 0; index < 1000; index += 1) {
    const candidate = path.join(directory, index ? `${stem}-${index + 1}${extension}` : fileName);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error('素材目录中存在过多同名文件。');
}

function materialExtensions(requirement = {}) {
  const explicit = (requirement.acceptedFormats || [])
    .map((entry) => String(entry || '').trim().toLowerCase())
    .filter((entry) => /^\.[a-z0-9]{1,10}$/.test(entry));
  if (explicit.length) return [...new Set(explicit)];
  if (requirement.type === 'video') return ['.mp4', '.mov', '.webm', '.mkv'];
  if (requirement.type === 'image') return ['.png', '.jpg', '.jpeg', '.webp'];
  if (requirement.type === 'audio') return ['.mp3', '.wav', '.m4a'];
  if (requirement.type === 'data') return ['.json', '.csv'];
  return ['.md', '.txt', '.json', '.csv', '.pdf'];
}

async function recordPendingMaterial(unit, requirement, copied) {
  const materialPath = path.join(unit.unitRoot, '素材需求.json');
  let materialState = unit.preparation?.materialRequirements || null;
  try {
    materialState = JSON.parse(await fsp.readFile(materialPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!materialState || !Array.isArray(materialState.requirements)) return;
  const target = materialState.requirements.find((entry) => entry.active !== false && entry.slotId === requirement.slotId);
  if (!target) return;
  const existing = Array.isArray(target.files) ? target.files : [];
  const incoming = await Promise.all(copied.map(async (filePath) => ({
    name: path.basename(filePath),
    size: (await fsp.stat(filePath)).size,
  })));
  const byName = new Map([...existing, ...incoming].map((entry) => [String(entry.name || ''), entry]));
  target.files = [...byName.values()];
  target.status = 'pending_validation';
  target.receivedAt = new Date().toISOString();
  target.registration = {
    owner: `${materialState.projectId || ''}:${materialState.unitId || unit.id}:${target.slotId}`,
    sourceText: target.sourceText || '',
    sourceStart: Number.isInteger(target.sourceStart) ? target.sourceStart : null,
    sourceEnd: Number.isInteger(target.sourceEnd) ? target.sourceEnd : null,
    usage: target.usage || '',
    timelineHint: target.timelineHint || '',
    files: incoming,
  };
  materialState.waitingCount = materialState.requirements.filter((entry) => entry.active !== false && entry.status !== 'provided').length;
  materialState.allRequiredMaterialsReady = materialState.waitingCount === 0;
  await atomicWriteText(materialPath, `${JSON.stringify(materialState, null, 2)}\n`);
}

async function attachUnitMaterial(payload = {}) {
  const project = await assertProject(payload);
  const unitId = String(payload.unitId || '').trim();
  const slotId = String(payload.slotId || '').trim().toLowerCase();
  if (!/^u\d{3}$/.test(unitId)) throw new Error('Unit ID 格式无效。');
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(slotId)) throw new Error('素材槽位编号无效。');
  const workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id });
  const unit = workbenchProject?.units.find((entry) => entry.id === unitId);
  if (!unit) throw new Error(`找不到 Unit：${unitId}`);
  const requirements = unit.preparation?.materialRequirements?.requirements
    || unit.preparation?.renderResult?.materialState?.requirements
    || [];
  const requirement = requirements.find((entry) => entry.active !== false && entry.slotId === slotId);
  if (!requirement) {
    throw new Error('这个素材槽位不存在或已经停用。');
  }
  const allowedExtensions = materialExtensions(requirement);
  const droppedPaths = Array.isArray(payload.filePaths) ? payload.filePaths.map(String).filter(Boolean) : [];
  let selectedPaths = droppedPaths;
  if (!selectedPaths.length) {
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: `补充${requirement.type === 'video' ? '真实视频' : requirement.type === 'image' ? '真实图片' : '刚需素材'}`,
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: requirement.description || '当前任务接受的素材', extensions: allowedExtensions.map((entry) => entry.slice(1)) }],
    });
    if (selection.canceled || !selection.filePaths.length) return { ok: false, canceled: true };
    selectedPaths = selection.filePaths;
  }
  if (requirement.intentId) {
    const attached = [];
    for (const sourcePath of selectedPaths.slice(0, 20)) {
      const result = await attachCreativeIntentFile({
        unitRoot: unit.unitRoot,
        intentId: String(requirement.intentId),
        sourcePath: path.resolve(sourcePath),
        mediaType: requirement.type === 'video' ? 'video' : requirement.type === 'image' ? 'image' : '',
        purpose: String(requirement.usage || requirement.description || '').trim(),
        purposeConfirmed: true,
      });
      attached.push(result.attachment);
    }
    const synced = await syncProjectToWorkbench(await refreshProjectState(appRoot, project.id), project.sourceText);
    if (unitOrchestrator) await unitOrchestrator.retry({ writerProjectId: project.id, unitId });
    return {
      ok: true,
      canceled: false,
      copied: attached.map((entry) => entry.relativePath),
      workbenchProject: synced,
    };
  }
  const destinationRoot = path.join(unit.unitRoot, '素材', '刚需素材', slotId);
  if (!isInsideWorkbenchPath(unit.unitRoot, destinationRoot)) throw new Error('素材槽位路径越界。');
  await fsp.mkdir(destinationRoot, { recursive: true });
  const sources = [];
  for (const sourcePath of selectedPaths.slice(0, 50)) {
    const source = path.resolve(sourcePath);
    const stat = await fsp.lstat(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0) throw new Error(`素材不是安全的非空普通文件：${source}`);
    const extension = path.extname(source).toLowerCase();
    if (!allowedExtensions.includes(extension)) {
      throw new Error(`这个位置需要 ${allowedExtensions.join('、')}，不能放入 ${extension || '无扩展名'} 文件。`);
    }
    sources.push(source);
  }
  const copied = [];
  for (const source of sources) {
    const destination = await uniqueDestination(destinationRoot, safeImportedName(source));
    await fsp.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    copied.push(destination);
  }
  await recordPendingMaterial(unit, requirement, copied);
  if (unitOrchestrator) await unitOrchestrator.retry({ writerProjectId: project.id, unitId });
  return {
    ok: true,
    canceled: false,
    copied,
    workbenchProject: await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }),
  };
}

async function confirmSelectionIntent(payload = {}) {
  const project = await assertProject(payload);
  const text = typeof payload.text === 'string' ? payload.text : project.sourceText;
  const rawStart = Number(payload.start);
  const rawEnd = Number(payload.end);
  if (!Number.isSafeInteger(rawStart) || !Number.isSafeInteger(rawEnd) || rawStart < 0 || rawEnd <= rawStart || rawEnd > text.length) {
    throw new Error('选中文字的范围无效。');
  }
  const rawSelectedText = text.slice(rawStart, rawEnd);
  if (!rawSelectedText.trim() || (typeof payload.selectedText === 'string' && payload.selectedText !== rawSelectedText)) {
    throw new Error('选中文字已经变化，请重新选择后确认。');
  }
  let start = rawStart;
  let end = rawEnd;
  while (start < end && /\s/u.test(text[start])) start += 1;
  while (end > start && /\s/u.test(text[end - 1])) end -= 1;
  const selectedText = text.slice(start, end);
  if (!selectedText) {
    throw new Error('选中文字的范围无效。');
  }
  if (!isInside(project.path, project.sourcePath)) throw new Error('原始文稿路径越界。');
  await atomicWriteText(project.sourcePath, text);
  const refreshed = await refreshProjectState(appRoot, project.id);
  let workbenchProject = await syncProjectToWorkbench(refreshed, text);
  const unit = workbenchProject?.units.find((entry) => {
    const unitStart = Number(entry.sourceSpan?.start);
    const unitEnd = Number(entry.sourceSpan?.end);
    return Number.isSafeInteger(unitStart) && Number.isSafeInteger(unitEnd) && start >= unitStart && end <= unitEnd;
  });
  if (!unit) throw new Error('一次创作想法只能绑定在同一个 Unit 内，请重新选择。');
  if (payload.unitId && String(payload.unitId) !== unit.id) throw new Error('选区所属 Unit 已变化，请重新选择。');
  const localStart = start - Number(unit.sourceSpan.start);
  const localEnd = end - Number(unit.sourceSpan.start);
  const narration = text.slice(Number(unit.sourceSpan.start), Number(unit.sourceSpan.end));
  if (narration.slice(localStart, localEnd) !== selectedText) throw new Error('选区与 Unit 原文无法逐字对应。');
  const selectionAnchors = require('./selection-anchors.js');
  const relatedSelections = Array.isArray(payload.relatedSelections) ? payload.relatedSelections : [];
  if (relatedSelections.length > 19) throw new Error('一次任务最多关联 20 段文字。');
  const validatedSelections = relatedSelections.map((value) => {
    const anchor = selectionAnchors.normalize(value);
    if (anchor.end > text.length || text.slice(anchor.start, anchor.end) !== anchor.sourceText) throw new Error('关联原文已经变化，请重新划选。');
    return selectionAnchors.capture(text, anchor.start, anchor.end);
  });
  const mode = String(payload.mode || '').trim().toLowerCase();
  if (validatedSelections.length && ['provided_video', 'on_camera', 'talking_head'].includes(mode)) throw new Error('视频标记请逐段保存，多段组合用于记录、搜索或生图。');
  const instruction = String(payload.instruction || '').replace(/\r\n?/g, '\n').trim();
  const execute = payload.execute !== false;
  const executionType = String(payload.executionType || '').trim().toLowerCase();
  if (execute && mode === 'visual_idea' && !['web_search', 'image_generation'].includes(executionType)) {
    throw new Error('执行窗口必须明确选择网页搜索或图片生成。');
  }
  if (execute && mode === 'visual_idea' && executionType === 'web_search' && !instruction) {
    throw new Error('请先填写需要查找的问题或方向。');
  }
  let atomicSkill = null;
  if (mode === 'visual_idea' && payload.atomicSkill) {
    const catalog = await discoverAtomicSkills(projectRoot);
    const requestedSkillId = String(payload.atomicSkill.skillId || payload.atomicSkill.id || '').trim();
    const skill = catalog.skills.find((entry) => entry.id === requestedSkillId || entry.legacyId === requestedSkillId);
    if (!skill) throw new Error('所选原子化技能已经不在技能目录中，请重新选择。');
    const requestedReferenceId = String(payload.atomicSkill.selectedReferenceId || '').trim();
    const reference = requestedReferenceId
      ? skill.referenceVideos.find((entry) => entry.id === requestedReferenceId)
      : skill.referenceVideos[0] || null;
    if (requestedReferenceId && !reference) throw new Error('所选参考视频已经不在这个原子化技能中，请重新选择。');
    atomicSkill = {
      skillId: skill.id,
      title: skill.title,
      category: skill.category,
      relativePath: String(skill.relativePath || '').replace(/\\/g, '/'),
      selectedReferenceId: reference?.id || '',
      selectedReferenceName: reference?.name || '',
      selectedReferenceRelativePath: String(reference?.relativePath || '').replace(/\\/g, '/'),
    };
  }
  const saved = await saveCreativeIntent({
    unitRoot: unit.unitRoot,
    narration,
    intent: {
      ...(payload.intentId ? { intentId: String(payload.intentId) } : {}),
      mode,
      start: localStart,
      end: localEnd,
      sourceText: selectedText,
      relatedSelections: validatedSelections,
      instruction,
      atomicSkill,
    },
  });
  const providedVideo = ['provided_video', 'talking_head'].includes(mode);
  const attachmentUpdates = Array.isArray(payload.assetUpdates) ? payload.assetUpdates.slice(0, 50) : [];
  const assetUpdates = mode === 'on_camera' ? [] : providedVideo
    ? attachmentUpdates.filter(update => saved.intent.attachments.some(attachment =>
      attachment.mediaType === 'video' && attachment.attachmentId === String(update?.assetId || update?.attachmentId || '').trim()))
    : attachmentUpdates;
  for (const update of assetUpdates) {
    const attachmentId = String(update?.assetId || update?.attachmentId || '').trim();
    if (!attachmentId) continue;
    await updateCreativeIntentAttachment({
      unitRoot: unit.unitRoot,
      intentId: saved.intent.intentId,
      attachmentId,
      purpose: String(update?.purpose || '').trim(),
      purposeConfirmed: update?.purposeConfirmed === true,
    });
  }
  const requestedRemovals = Array.isArray(payload.removedAttachmentIds) ? payload.removedAttachmentIds.slice(0, 50) : [];
  const removedAttachmentIds = [...new Set([...requestedRemovals,
    ...saved.intent.attachments.filter(attachment => mode === 'on_camera' || (providedVideo && attachment.mediaType !== 'video'))
      .map(attachment => attachment.attachmentId),
  ])];
  for (const attachmentIdValue of removedAttachmentIds) {
    const attachmentId = String(attachmentIdValue || '').trim();
    if (!attachmentId) continue;
    await removeCreativeIntentAttachment({
      unitRoot: unit.unitRoot,
      intentId: saved.intent.intentId,
      attachmentId,
    });
  }
  const files = mode !== 'on_camera' && Array.isArray(payload.files) ? payload.files.slice(0, 20) : [];
  const attached = [];
  for (const file of files) {
    const sourcePath = String(file?.filePath || '').trim();
    const shared = {
      unitRoot: unit.unitRoot,
      intentId: saved.intent.intentId,
      purpose: String(file?.purpose || '').trim(),
      purposeConfirmed: file?.purposeConfirmed === true,
    };
    let result;
    if (sourcePath) {
      result = await attachCreativeIntentFile({ ...shared, sourcePath: path.resolve(sourcePath), mediaType: providedVideo ? 'video' : '' });
    } else {
      const source = file?.bytes;
      const bytes = Buffer.isBuffer(source)
        ? source
        : source instanceof ArrayBuffer
          ? Buffer.from(source)
          : ArrayBuffer.isView(source)
            ? Buffer.from(source.buffer, source.byteOffset, source.byteLength)
            : null;
      if (!bytes?.length) throw new Error('网页拖入的附件没有可保存的文件内容。');
      if (bytes.length > 32 * 1024 * 1024) throw new Error('网页拖入的附件超过 32MB，请先下载后从资源管理器导入。');
      const declaredType = String(file?.mediaType || '').trim().toLowerCase();
      const mediaType = declaredType.startsWith('image/') ? 'image'
        : declaredType.startsWith('video/') ? 'video'
          : declaredType.includes('text') || declaredType.includes('markdown') ? 'text' : '';
      result = await attachCreativeIntentBuffer({
        ...shared,
        fileName: String(file?.fileName || '').trim(),
        bytes,
        mediaType: providedVideo ? 'video' : mediaType,
      });
    }
    attached.push(result.attachment);
  }
  const sharedAssetRefs = mode !== 'on_camera' && Array.isArray(payload.sharedAssetRefs) ? payload.sharedAssetRefs.slice(0, 20) : [];
  for (const ref of sharedAssetRefs) {
    const relativePath = String(ref?.relativePath || '').replace(/\\/g, '/').trim();
    if (!relativePath) continue;
    const result = await attachCreativeIntentSharedAsset({
      unitRoot: unit.unitRoot,
      intentId: saved.intent.intentId,
      relativePath,
      mediaType: providedVideo ? 'video' : '',
      purpose: String(ref?.purpose || '').trim(),
      purposeConfirmed: ref?.purposeConfirmed === true,
    });
    attached.push(result.attachment);
  }
  workbenchProject = await syncProjectToWorkbench(await refreshProjectState(appRoot, project.id), text);
  const currentUnit = workbenchProject.units.find((entry) => entry.id === unit.id);
  const currentIntent = currentUnit?.creativeIntents?.find((entry) => entry.intentId === saved.intent.intentId) || saved.intent;
  await ensureWriterUnitCanvas({
    workspaceRoot: projectRoot,
    projectId: workbenchProject.projectId,
    unit: currentUnit,
  });
  await syncCreativeIntentsToCanvas({
    workspaceRoot: projectRoot,
    projectId: workbenchProject.projectId,
    unit: currentUnit,
  });
  workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id });
  let executionTask = null;
  if (execute && unitOrchestrator && mode === 'visual_idea') {
    executionTask = await unitOrchestrator.enqueueCreativeIntent({
      writerProjectId: project.id,
      unitId: unit.id,
      intentId: saved.intent.intentId,
      executionType,
    });
    workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id });
  } else if (execute && !unitOrchestrator && backgroundUnitProcessingEnabled === false && mode === 'visual_idea') {
    const taskId = `user-intent-${saved.intent.intentId}-execution-${Date.now()}`;
    const previous = currentUnit?.preparation || {};
    const workspace = {
      id: `user-intent-${saved.intent.intentId}`,
      skillId: `user-intent-${saved.intent.intentId}`,
      title: '执行窗口',
      creativeIntentIds: [saved.intent.intentId],
      status: 'queued',
      message: '界面验收模式只验证任务入队，不调用真实模型。',
      workItems: [{
        id: taskId,
        type: 'autonomous_execution',
        executionType,
        title: `${executionType === 'web_search' ? '网页搜索' : '图片生成'}：${instruction || selectedText}`.slice(0, 80),
        status: 'queued',
        message: `已收到选中文字、用户要求和附件用途，等待执行${executionType === 'web_search' ? '网页搜索' : '图片生成'}。`,
        progress: 0,
        intentId: saved.intent.intentId,
      }],
      products: [],
    };
    await updateUnitPreparation({
      workspaceRoot: projectRoot,
      writerProjectId: project.id,
      unitId: unit.id,
      patch: {
        ...previous,
        status: 'queued',
        phase: 'executing_user_request',
        message: '选区执行任务已经进入后台队列。',
        skillWorkspaces: [workspace, ...(previous.skillWorkspaces || [])],
      },
    });
    executionTask = { queued: true, taskId, workspaceId: workspace.skillId, intentId: saved.intent.intentId };
    workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id });
  }
  return {
    ok: true,
    projectId: project.id,
    unitId: unit.id,
    intent: currentIntent,
    executed: Boolean(executionTask),
    executionTask,
    attached,
    teleprompterPath: workbenchProject.teleprompterPath,
    workbenchProject,
  };
}

async function resolveSharedAssetsProjectRoot(payload = {}) {
  const project = await assertProject(payload);
  let workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }).catch(() => null);
  if (!workbenchProject?.projectRoot) {
    workbenchProject = await syncProjectToWorkbench(project, project.sourceText);
  }
  if (!workbenchProject?.projectRoot) throw new Error('当前项目尚未建立项目目录。');
  return { project, projectRoot: workbenchProject.projectRoot };
}

async function listProjectSharedAssets(payload = {}) {
  const { project, projectRoot: targetRoot } = await resolveSharedAssetsProjectRoot(payload);
  const sharedAssets = await listSharedAssets({ projectRoot: targetRoot });
  return { ok: true, projectId: project.id, sharedAssets };
}

async function addProjectSharedAssets(payload = {}) {
  const { project, projectRoot: targetRoot } = await resolveSharedAssetsProjectRoot(payload);
  const files = Array.isArray(payload.files) ? payload.files.slice(0, 30) : [];
  if (!files.length) throw new Error('请选择或拖入至少一个通用素材文件。');
  const added = [];
  for (const file of files) {
    const sourcePath = String(file?.filePath || '').trim();
    if (sourcePath) {
      added.push(await addSharedAssetFile({ projectRoot: targetRoot, sourcePath: path.resolve(sourcePath) }));
      continue;
    }
    const source = file?.bytes;
    const bytes = Buffer.isBuffer(source)
      ? source
      : source instanceof ArrayBuffer
        ? Buffer.from(source)
        : ArrayBuffer.isView(source)
          ? Buffer.from(source.buffer, source.byteOffset, source.byteLength)
          : null;
    if (!bytes?.length) throw new Error('拖入的通用素材没有可保存的内容。');
    if (bytes.length > 32 * 1024 * 1024) throw new Error('网页拖入的通用素材超过 32MB，请先下载后从资源管理器拖入。');
    const declaredType = String(file?.mediaType || '').trim().toLowerCase();
    const mediaType = declaredType.startsWith('image/') ? 'image'
      : declaredType.startsWith('video/') ? 'video'
        : declaredType.includes('text') || declaredType.includes('markdown') ? 'text' : '';
    added.push(await addSharedAssetBuffer({
      projectRoot: targetRoot,
      fileName: String(file?.fileName || '').trim(),
      bytes,
      mediaType,
    }));
  }
  const sharedAssets = await listSharedAssets({ projectRoot: targetRoot });
  return { ok: true, projectId: project.id, added, sharedAssets };
}

async function removeProjectSharedAsset(payload = {}) {
  const { project, projectRoot: targetRoot } = await resolveSharedAssetsProjectRoot(payload);
  const result = await removeSharedAsset({ projectRoot: targetRoot, relativePath: payload.relativePath });
  const sharedAssets = await listSharedAssets({ projectRoot: targetRoot });
  return { ok: true, projectId: project.id, ...result, sharedAssets };
}

async function resolveCanvasUnit(payload = {}) {
  const project = await assertProject(payload);
  const unitId = String(payload.unitId || '').trim();
  if (!/^u\d{3}$/.test(unitId)) throw new Error('Unit ID 格式无效。');
  const workbenchProject = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id });
  const unit = workbenchProject?.units.find((entry) => entry.id === unitId);
  if (!unit) throw new Error(`找不到 Unit：${unitId}`);
  return { project, workbenchProject, unit };
}

async function deleteSelectionIntent(payload = {}) {
  const { project, workbenchProject, unit } = await resolveCanvasUnit(payload);
  const intentId = String(payload.intentId || '');
  const current = await readCreativeIntentStore({ unitRoot: unit.unitRoot });
  const intent = current.intents.find(entry => entry.intentId === intentId);
  if (!intent) throw new Error('这条记录已不存在，请刷新后重试。');
  for (const workspace of unit.preparation?.skillWorkspaces || []) {
    for (const item of workspace.workItems || []) {
      if (item.intentId === intentId && ['queued', 'running'].includes(String(item.status || '').toLowerCase())) {
        await unitOrchestrator?.cancelTask({ writerProjectId: project.id, unitId: unit.id, taskId: item.id,
          skillId: workspace.skillId || workspace.id });
      }
    }
  }
  const backup = path.join(unit.unitRoot, '.writer', 'deleted-intents', `${crypto.randomUUID()}.json`);
  await atomicWriteJson(backup, { deletedAt: new Date().toISOString(), intent });
  const store = { ...current, intents: current.intents.filter(entry => entry.intentId !== intentId) };
  await writeCreativeIntentStore({ unitRoot: unit.unitRoot, store });
  await syncCreativeIntentsToCanvas({ workspaceRoot: projectRoot, projectId: workbenchProject.projectId, unit, store });
  return { ok: true, projectId: project.id, workbenchProject: await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: project.id }) };
}

async function getUnitCanvas(payload = {}) {
  const resolved = await resolveCanvasUnit(payload);
  await ensureWriterUnitCanvas({
    workspaceRoot: projectRoot,
    projectId: resolved.workbenchProject.projectId,
    unit: resolved.unit,
  });
  await syncCreativeIntentsToCanvas({ workspaceRoot: projectRoot, projectId: resolved.workbenchProject.projectId, unit: resolved.unit });
  await syncWriterCanvasProducts({ workspaceRoot: projectRoot, unit: resolved.unit, products: (resolved.unit.preparation?.skillWorkspaces || []).flatMap(workspace => workspace.products || []) });
  return {
    ok: true,
    ...publicWriterUnitCanvas({ workspaceRoot: projectRoot, unit: resolved.unit }),
  };
}

async function importUnitCanvasFiles(payload = {}) {
  const resolved = await resolveCanvasUnit(payload);
  const result = await importWriterCanvasFiles({
    workspaceRoot: projectRoot,
    unit: resolved.unit,
    filePaths: Array.isArray(payload.filePaths) ? payload.filePaths : [],
  });
  return { ok: true, unitId: resolved.unit.id, ...result };
}

function publicAtomicSkill(skill = {}) {
  return {
    id: String(skill.id || ''),
    legacyId: String(skill.legacyId || ''),
    title: String(skill.title || skill.manifestName || ''),
    manifestName: String(skill.manifestName || ''),
    description: String(skill.description || ''),
    category: String(skill.category || ''),
    breadcrumbs: Array.isArray(skill.breadcrumbs) ? skill.breadcrumbs.map((entry) => String(entry)) : [],
    relativePath: String(skill.relativePath || '').replace(/\\/g, '/'),
    referenceCount: Number(skill.referenceCount) || 0,
    references: (Array.isArray(skill.referenceVideos) ? skill.referenceVideos : []).map((reference) => ({
      id: String(reference.id || ''),
      name: String(reference.name || ''),
      relativePath: String(reference.relativePath || '').replace(/\\/g, '/'),
      url: String(reference.url || ''),
      size: Number(reference.size) || 0,
      source: String(reference.source || ''),
      approval: String(reference.approval || ''),
      approvalLabel: String(reference.approvalLabel || ''),
      playable: reference.playable === true,
      default: reference.default === true,
    })),
  };
}

async function listAtomicSkills() {
  const catalog = await discoverAtomicSkills(projectRoot);
  return {
    ok: true,
    root: catalog.root,
    readOnly: true,
    count: catalog.count,
    readyReferenceCount: catalog.readyReferenceCount,
    missingReferenceCount: catalog.missingReferenceCount,
    skills: catalog.skills.map(publicAtomicSkill),
  };
}

async function saveClipboardImage(payload = {}) {
  const resolved = await resolveCanvasUnit(payload);
  const image = clipboard.readImage();
  if (!image || image.isEmpty()) return { ok: true, unitId: resolved.unit.id, files: [] };
  const result = await saveWriterCanvasClipboardImage({
    workspaceRoot: projectRoot,
    unit: resolved.unit,
    pngBuffer: image.toPNG(),
  });
  return { ok: true, unitId: resolved.unit.id, ...result };
}

async function saveUnitCanvas(payload = {}) {
  const resolved = await resolveCanvasUnit(payload);
  const result = await saveWriterUnitCanvas({
    workspaceRoot: projectRoot,
    unit: resolved.unit,
    canvas: payload.canvas,
    expectedCanvasSha256: String(payload.expectedCanvasSha256 || ''),
  });
  let reanalysisQueued = false;
  if (result.changed) {
    const previous = resolved.unit.preparation || {};
    await updateUnitPreparation({
      workspaceRoot: projectRoot,
      writerProjectId: resolved.project.id,
      unitId: resolved.unit.id,
      patch: {
        collaborationCanvas: {
          ...(previous.collaborationCanvas || {}),
          path: result.canvasPath,
          canvasSha256: result.canvasSha256,
          lastDiffSummary: result.summary,
          semanticChanged: result.semanticChanged,
          savedAt: new Date().toISOString(),
        },
        ...(result.semanticChanged ? {
          status: 'stale',
          phase: 'canvas_changed',
          message: `共建画布已保存并识别语义改动：${result.summary}。正在按这次明确保存重新分析。`,
          fullPreparationReady: false,
        } : {}),
      },
    });
    if (result.semanticChanged && unitOrchestrator && !unitOrchestrator.hasUnitActivity(resolved.project.id, resolved.unit.id)) {
      const queued = await unitOrchestrator.enqueue({
        writerProjectId: resolved.project.id,
        unitId: resolved.unit.id,
        unitRevision: resolved.unit.revision,
        force: true,
      });
      reanalysisQueued = queued.queued === true;
    }
  }
  const current = await readWriterProject({ workspaceRoot: projectRoot, writerProjectId: resolved.project.id });
  const currentUnit = current.units.find((entry) => entry.id === resolved.unit.id);
  return {
    ok: true,
    ...result,
    reanalysisQueued,
    workbenchProject: current,
    canvasState: publicWriterUnitCanvas({ workspaceRoot: projectRoot, unit: currentUnit }),
  };
}

async function openLocalPath(payload) {
  const requestedPath = typeof payload === 'string' ? payload : payload?.path;
  if (!requestedPath) throw new Error('缺少要打开的路径。');
  const absolutePath = path.resolve(requestedPath);
  const allowedWorkbenchRoot = path.join(projectRoot, '项目');
  const allowedAtomicSkillsRoot = path.join(projectRoot, '视频渲染实验室', '原子化技能');
  if (
    !isInside(appRoot, absolutePath)
    && !isInside(allowedWorkbenchRoot, absolutePath)
    && !isInside(allowedAtomicSkillsRoot, absolutePath)
  ) {
    throw new Error('只能打开文稿编辑器、已绑定口播时间线项目或原子化技能目录中的文件。');
  }
  if (!fs.existsSync(absolutePath)) throw new Error(`路径不存在：${absolutePath}`);
  const errorMessage = await shell.openPath(absolutePath);
  if (errorMessage) throw new Error(errorMessage);
  return { ok: true, path: absolutePath };
}

async function openExternalUrl(payload) {
  const url = String(typeof payload === 'string' ? payload : payload?.url || '').trim();
  if (!/^https:\/\/[^\s]+$/i.test(url)) throw new Error('只允许打开安全的 HTTPS 资料链接。');
  await shell.openExternal(url);
  return { ok: true, url };
}

function registerIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;
  ipcMain.handle('writer:bootstrap', (event) => {
    writerWebContents = event.sender;
    return bootstrapState();
  });
  ipcMain.handle('writer:selectProject', (_event, payload) => selectProject(payload));
  ipcMain.handle('writer:createProject', (_event, payload) => createProject(payload));
  ipcMain.handle('writer:deleteProject', (_event, payload) => queueDocumentOperation(payload, () => deleteProject(payload)));
  ipcMain.handle('writer:saveDocument', (_event, payload) => queueDocumentOperation(payload, () => saveDocument(payload)));
  ipcMain.handle('writer:proofreadText', (_event, payload) => reviewDocument('proofread', payload));
  ipcMain.handle('writer:polishText', (_event, payload) => polishDocumentWithCoach(payload));
  ipcMain.handle('writer:listPolishReferences', (_event, payload) => referenceLibraryStore.listArticles(payload || {}));
  ipcMain.handle('writer:getPolishReference', (_event, payload) => referenceLibraryStore.getArticle(payload?.id));
  ipcMain.handle('writer:addPolishReferences', (_event, payload) => referenceLibraryStore.addArticles(payload?.articles || payload));
  ipcMain.handle('writer:importPolishReferenceDialog', (_event, payload) => importPolishReferencesViaDialog(payload || {}));
  ipcMain.handle('writer:updatePolishReference', (_event, payload) => referenceLibraryStore.updateArticle(payload?.id, payload?.patch || payload));
  ipcMain.handle('writer:deletePolishReference', (_event, payload) => referenceLibraryStore.deleteArticle(payload?.id));
  ipcMain.handle('writer:listPolishCopies', async (_event, payload) => {
    const project = await assertProject(payload);
    return { copies: await readPolishCopies(project.path) };
  });
  ipcMain.handle('writer:savePolishCopy', (_event, payload) => queueDocumentOperation(payload, async () => {
    const project = await assertProject(payload);
    return savePolishCopy(project.path, payload);
  }));
  ipcMain.handle('writer:deletePolishCopy', (_event, payload) => queueDocumentOperation(payload, async () => {
    const project = await assertProject(payload);
    return deletePolishCopy(project.path, payload?.copyId || payload?.id);
  }));
  ipcMain.handle('writer:getOutline', async (_event, payload) => {
    const project = await assertProject(payload);
    return readProjectOutline(project.path);
  });
  ipcMain.handle('writer:openOutlineWindow', (_event, payload) => openOutlineWindow(payload));
  ipcMain.handle('writer:closeOutlineWindow', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if ([...outlineWindows.values()].includes(window)) window.close();
  });
  ipcMain.handle('writer:appendOutline', async (event, payload) => {
    const project = await assertProject(payload);
    if (outlineWindows.get(project.id)?.webContents !== event.sender) throw new Error('不是当前项目的大纲窗口。');
    const outline = await readProjectOutline(project.path);
    const target = activeWriterWebContents();
    if (!target) throw new Error('请先打开创作页面。');
    target.send('writer:append-outline', { projectId: project.id, text: outline.document.nodes.map((node) => node.text).join('\n\n') });
    return { ok: true };
  });
  ipcMain.handle('writer:saveOutline', (_event, payload) => queueDocumentOperation(payload, async () => {
    const project = await assertProject(payload);
    const result = await saveProjectOutline(project.path, payload.document);
    const changed = { projectId: project.id, origin: typeof payload.origin === 'string' ? payload.origin : '' };
    const targets = new Set([activeWriterWebContents(), ...[...outlineWindows.values()].filter(window => !window.isDestroyed()).map(window => window.webContents)]);
    for (const target of targets) if (target && !target.isDestroyed()) target.send('writer:outline-changed', changed);
    return result;
  }));
  ipcMain.handle('writer:finalizeUnit', (_event, payload) => queueDocumentOperation(payload, () => finalizeUnit(payload)));
  ipcMain.handle('writer:prepareUnit', (_event, payload) => prepareUnit(payload));
  ipcMain.handle('writer:listUnitTasks', (_event, payload) => listUnitTasks(payload));
  ipcMain.handle('writer:retryUnitTask', (_event, payload) => retryUnitTask(payload));
  ipcMain.handle('writer:cancelUnitTask', (_event, payload) => cancelUnitTask(payload));
  ipcMain.handle('writer:refineImageProduct', (_event, payload) => refineImageProduct(payload));
  ipcMain.handle('writer:attachUnitMaterial', (_event, payload) => attachUnitMaterial(payload));
  ipcMain.handle('writer:confirmSelectionIntent', (_event, payload) => queueDocumentOperation(payload, () => confirmSelectionIntent(payload)));
  ipcMain.handle('writer:deleteSelectionIntent', (_event, payload) => queueDocumentOperation(payload, () => deleteSelectionIntent(payload)));
  ipcMain.handle('writer:listSharedAssets', (_event, payload) => listProjectSharedAssets(payload));
  ipcMain.handle('writer:addSharedAssets', (_event, payload) => addProjectSharedAssets(payload));
  ipcMain.handle('writer:removeSharedAsset', (_event, payload) => removeProjectSharedAsset(payload));
  ipcMain.handle('writer:getUnitCanvas', (_event, payload) => getUnitCanvas(payload));
  ipcMain.handle('writer:saveUnitCanvas', (_event, payload) => saveUnitCanvas(payload));
  ipcMain.handle('writer:importUnitCanvasFiles', (_event, payload) => importUnitCanvasFiles(payload));
  ipcMain.handle('writer:listAtomicSkills', () => listAtomicSkills());
  ipcMain.handle('writer:saveClipboardImage', (_event, payload) => saveClipboardImage(payload));
  ipcMain.handle('writer:analyzeElements', (_event, payload) => analyzeElements(payload));
  ipcMain.handle('writer:saveElementPlan', (_event, payload) => queueDocumentOperation(payload, () => saveCurrentElementPlan(payload)));
  ipcMain.handle('writer:generateElement', (_event, payload) => generateElement(payload));
  ipcMain.handle('writer:saveSettings', async (_event, payload) => {
    const codexSelection = payload?.codex && typeof payload.codex === 'object' ? payload.codex : {};
    await codexAppServer.resolveRunConfig(codexSelection);
    await codexSettingsStore.save(codexSelection);
    return publicState();
  });
  ipcMain.handle('writer:refreshCodex', async () => {
    await codexAppServer.getStatus({ refresh: true });
    return publicState();
  });
  ipcMain.handle('writer:loginCodex', async () => {
    const login = await codexAppServer.beginChatGptLogin();
    if (!/^https:\/\//i.test(login.authUrl)) throw new Error('Codex 返回了不安全的登录地址。');
    await shell.openExternal(login.authUrl);
    return publicState({ codexLoginStarted: true });
  });
  ipcMain.handle('writer:openPath', (_event, payload) => openLocalPath(payload));
  ipcMain.handle('writer:openExternal', (_event, payload) => openExternalUrl(payload));
  ipcMain.handle('writer:minimize', () => { mainWindow?.minimize(); return { ok: true }; });
  ipcMain.handle('writer:toggleMaximize', () => {
    if (!mainWindow) return { ok: false, maximized: false };
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return { ok: true, maximized: mainWindow.isMaximized() };
  });
  ipcMain.handle('writer:close', () => { mainWindow?.close(); return { ok: true }; });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1000,
    minHeight: 680,
    show: false,
    frame: false,
    backgroundColor: '#f5f0e7',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    if (writerWebContents === mainWindow?.webContents) writerWebContents = null;
    mainWindow = null;
  });
}

function attachWriterWindow(window) {
  mainWindow = window || null;
  return mainWindow;
}

function initializeWriterBackend(options = {}) {
  if (options.window) attachWriterWindow(options.window);
  if (options.externalUnitMutationGuard !== undefined && typeof options.externalUnitMutationGuard !== 'function') {
    throw new TypeError('externalUnitMutationGuard 必须是同步函数。');
  }
  if (options.projectDeletionHooks !== undefined) {
    hostProjectDeletionHooks = options.projectDeletionHooks || null;
  }
  if (backendInitialized) return { initialized: true, appRoot, projectRoot };
  const userDataPath = path.resolve(options.userDataPath || app.getPath('userData'));
  recentProjectPath = path.join(userDataPath, 'writer-recent-project.json');
  currentProjectId = readRecentProjectId(recentProjectPath);
  providerSettingsStore = new ProviderSettingsStore(path.join(userDataPath, 'provider-settings.json'), { safeStorage });
  codexSettingsStore = new CodexWriterSettingsStore(path.join(userDataPath, 'codex-writer-settings.json'));
  if (backgroundUnitProcessingEnabled) {
    unitOrchestrator = new WriterUnitOrchestrator({
      workspaceRoot: projectRoot,
      codexAppServer,
      codexSettingsStore,
      emit: emitUnitTaskEvent,
      autoRender: false,
      externalUnitMutationGuard: options.externalUnitMutationGuard,
    });
  }
  registerIpc();
  backendInitialized = true;
  if (options.providerConfig) {
    reconfigureWriterCodexProvider(options.providerConfig).catch(() => emitCodexStatus());
  } else {
    codexAppServer.getStatus().then(async status => {
      const models = status.canRun ? await codexAppServer.listModels().catch(() => []) : [];
      if (backendInitialized) emitCodexStatus(status, models);
    }).catch(() => emitCodexStatus());
  }
  return { initialized: true, appRoot, projectRoot };
}

function hasWriterActivity() {
  if (!unitOrchestrator || unitOrchestrator.disposed) return false;
  if (unitOrchestrator.queue.length || unitOrchestrator.activeJobs.size || unitOrchestrator.queuedKeys.size) return true;
  return unitOrchestrator.taskRunner.listTasks().some((task) => ['queued', 'running'].includes(task.status));
}

function hasWriterUnitActivity(projectId, unitId) {
  return Boolean(unitOrchestrator && !unitOrchestrator.disposed
    && unitOrchestrator.hasUnitActivity(projectId, unitId));
}

function disposeWriterBackend() {
  for (const timer of selectionDeletionTimers.values()) clearTimeout(timer);
  selectionDeletionTimers.clear();
  for (const timer of unitDeletionTimers.values()) clearTimeout(timer);
  unitDeletionTimers.clear();
  documentOperationTails.clear();
  unitOrchestrator?.dispose();
  unitOrchestrator = null;
  codexAppServer.dispose();
  hostProjectDeletionHooks = null;
  writerWebContents = null;
  backendInitialized = false;
}

if (!module.parent) {
  app.whenReady().then(() => {
    initializeWriterBackend();
    createWindow();
    attachWriterWindow(mainWindow);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
        attachWriterWindow(mainWindow);
      }
    });
  });

  app.on('before-quit', () => {
    disposeWriterBackend();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

module.exports = {
  createWorkbenchNarrationManuscript: createProject,
  applyWorkbenchNarration,
  attachWriterWindow,
  disposeWriterBackend,
  hasWriterActivity,
  hasWriterUnitActivity,
  getWorkbenchNarrationSource,
  initializeWriterBackend,
  notifyWriterProjectDeletedFromHost,
  reconfigureWriterCodexProvider,
};
