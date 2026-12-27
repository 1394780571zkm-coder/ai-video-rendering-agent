'use strict';
// Shared by the read-only workspace worker and synchronous mutation validation.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { usableNarrationMediaAlignment } = require('./presenter-compositor.cjs');
const { ANALYSIS_FILENAME: UNIT_GRAMMAR_ANALYSIS_FILENAME, BRANCH_ROUTING_FILENAME: UNIT_BRANCH_ROUTING_FILENAME } = require('./unit-grammar-analysis-harness.cjs');
const { DEFAULT_FILES: UNIT_RENDER_FILES, UNIT_MATERIAL_JSON_FILENAME, UNIT_RENDER_PLAN_FILENAME, UNIT_RENDER_STATUS_FILENAME } = require('./unit-render-harness.cjs');
const { inspectUnitDirectWorkflow } = require('./unit-direct-workflow.cjs');
const { publicPlan } = require('./unit-animation-plan.cjs');
const { filterVisibleMaterialFiles } = require('./project-material-visibility.cjs');
const { inspectProjectGuidanceCanvasSync } = require('./project-guidance-canvas.cjs');
const { UNIT_SKILL_BINDING_FILENAME, parseUnitSkillBindingProgram, skillPreviewsFromBinding } = require('./unit-skill-binding.cjs');
const { readUnitProductionSnapshotSync } = require('./unit-production-jobs.cjs');
const { UNIT_COLLABORATION_CANVAS_FILENAME, UNIT_COLLABORATION_CANVAS_INDEX_FILENAME, inspectUnitCollaborationCanvasSync } = require('./unit-collaboration-canvas.cjs');

const UNIT_SKILL_PLAN_FILE = UNIT_RENDER_PLAN_FILENAME || UNIT_RENDER_FILES?.plan || "原子化技能选择与使用规划.md";
const UNIT_MATERIAL_REQUIREMENTS_FILE = UNIT_MATERIAL_JSON_FILENAME || UNIT_RENDER_FILES?.materialJson || "素材需求.json";
const UNIT_RENDER_STATE_FILE = UNIT_RENDER_STATUS_FILENAME || UNIT_RENDER_FILES?.status || "渲染任务.json";
const UNIT_SKILL_BINDING_FILE = UNIT_SKILL_BINDING_FILENAME || "原子化技能绑定.cjs";
const DESKTOP_PREPARATION_STATE_FILE = "桌面准备状态.json";
const UNIT_MATERIAL_LEDGER_FILE = "素材台账.json";
function isSameOrInside(root, target) {
  if (!root || !target) return false;
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function safeLstat(targetPath) {
  try {
    return fs.lstatSync(targetPath, { throwIfNoEntry: false }) || null;
  } catch {
    return null;
  }
}

function safeFileMetadata(targetPath) {
  const stat = safeLstat(targetPath);
  if (!stat?.isFile() || stat.isSymbolicLink()) {
    return { exists: false, size: 0, modifiedAt: null };
  }
  return { exists: true, size: stat.size, modifiedAt: stat.mtime.toISOString() };
}

function safeReadText(targetPath, fallback = "") {
  const metadata = safeFileMetadata(targetPath);
  if (!metadata.exists) return fallback;
  try {
    return fs.readFileSync(targetPath, "utf8");
  } catch {
    return fallback;
  }
}

function safeReadJson(targetPath, fallback = null) {
  const metadata = safeFileMetadata(targetPath);
  if (!metadata.exists) return fallback;
  try {
    return JSON.parse(fs.readFileSync(targetPath, "utf8"));
  } catch {
    return fallback;
  }
}

function listVisibleFiles(folder, root = folder, depth = 0) {
  if (depth > 8) return [];
  const folderStat = safeLstat(folder);
  if (!folderStat?.isDirectory() || folderStat.isSymbolicLink() || !isSameOrInside(root, folder)) return [];
  const files = [];
  try {
    const entries = fs.readdirSync(folder, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "README.md") continue;
      const fullPath = path.join(folder, entry.name);
      const stat = safeLstat(fullPath);
      if (!stat || stat.isSymbolicLink() || !isSameOrInside(root, fullPath)) continue;
      if (stat.isDirectory()) {
        files.push(...listVisibleFiles(fullPath, root, depth + 1));
      } else if (stat.isFile()) {
        files.push({
          name: entry.name,
          relativePath: path.relative(root, fullPath).split(path.sep).join("/"),
          path: fullPath,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          previewUrl: pathToFileURL(fullPath).href,
        });
      }
    }
  } catch {
    return [];
  }
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath, "zh-CN"));
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function collectMaterialSlotIds(value, result = new Set(), depth = 0) {
  if (depth > 12 || value === null || value === undefined) return result;
  if (Array.isArray(value)) {
    for (const entry of value) collectMaterialSlotIds(entry, result, depth + 1);
    return result;
  }
  if (typeof value !== "object") return result;
  const slotId = firstString(value.slotId, value.slot_id);
  if (slotId) result.add(slotId);
  for (const nested of Object.values(value)) collectMaterialSlotIds(nested, result, depth + 1);
  return result;
}

function readUnitRenderStateSync(unitRoot) {
  const statusPath = path.join(unitRoot, UNIT_RENDER_STATE_FILE);
  const metadata = safeFileMetadata(statusPath);
  if (!metadata.exists) return { exists: false, statusPath, state: null, error: "" };
  try {
    const state = JSON.parse(fs.readFileSync(statusPath, "utf8"));
    return { exists: true, statusPath, state: state && typeof state === "object" ? state : null, error: "" };
  } catch (error) {
    return { exists: true, statusPath, state: null, error: `渲染任务状态无法解析：${error.message}` };
  }
}

function readUnitSkillBindingSync(unitRoot, narration, projectId, unitId) {
  const bindingPath = path.join(unitRoot, UNIT_SKILL_BINDING_FILE);
  const metadata = safeFileMetadata(bindingPath);
  if (!metadata.exists) return { exists: false, bindingPath, binding: null, previews: [], error: "" };
  try {
    const canonicalNarration = String(narration || "").replace(/\r\n?/g, "\n").trim();
    const binding = parseUnitSkillBindingProgram(fs.readFileSync(bindingPath, "utf8"), {
      narration: canonicalNarration,
      expectedProjectId: projectId,
      expectedUnitId: unitId,
    });
    const ownershipById = new Map(binding.ownership.map((segment) => [segment.segmentId, segment]));
    const previews = skillPreviewsFromBinding(binding, { narration: canonicalNarration }).map((preview) => {
      const sourceTexts = preview.role === "primary"
        ? preview.ownershipSegmentIds.map((segmentId) => ownershipById.get(segmentId)?.text || "").filter(Boolean)
        : preview.applications.map((application) => application.text).filter(Boolean);
      return {
        ...preview,
        roleLabel: preview.role === "primary" ? "完整诠释模板" : "小原子技能",
        sourceTexts,
        referenceVideos: (preview.referenceVideos || []).map((video) => ({
          ...video,
          previewUrl: firstString(video.url, video.previewUrl, video.path ? pathToFileURL(video.path).href : ""),
        })),
      };
    });
    return { exists: true, bindingPath, binding, previews, error: "", ...metadata };
  } catch (error) {
    return { exists: true, bindingPath, binding: null, previews: [], error: `原子化技能绑定无法解析：${error.message}`, ...metadata };
  }
}

const NARRATION_SECONDS_PER_CHARACTER = 0.27;

function countNarrationCharacters(text) {
  return (String(text ?? "").match(/[\p{L}\p{N}]/gu) || []).length;
}

function narrationDurationSeconds(characterCount) {
  return Number((Math.max(0, Number(characterCount) || 0) * NARRATION_SECONDS_PER_CHARACTER).toFixed(2));
}

function formatNarrationClock(totalSeconds, fractional = false) {
  const safeSeconds = Math.max(0, Number(totalSeconds) || 0);
  if (!fractional) {
    const roundedSeconds = Math.round(safeSeconds);
    const hours = Math.floor(roundedSeconds / 3600);
    const minutes = Math.floor((roundedSeconds % 3600) / 60);
    const seconds = roundedSeconds % 60;
    return hours
      ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
      : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  const roundedTenths = Math.round(safeSeconds * 10);
  const hours = Math.floor(roundedTenths / 36000);
  const minutes = Math.floor((roundedTenths % 36000) / 600);
  const seconds = (roundedTenths % 600) / 10;
  const secondsText = seconds.toFixed(1).padStart(4, "0");
  return hours
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${secondsText}`
    : `${String(minutes).padStart(2, "0")}:${secondsText}`;
}

function loadProjectManifest(projectFolder, workspaceRoot, project, atomicCatalogCache, initial) {
  // The first timeline needs media alignment and accepted outputs. A separate
  // full read verifies attachment bytes before any production button is enabled.
  if (initial) project.loadingDetails = true;
  const unitsRoot = path.join(projectFolder, "units");

  const projectGuidanceCanvas = inspectProjectGuidanceCanvasSync({
    workspaceRoot,
    projectRoot: projectFolder,
    project,
  });
  project.userCanvasPath = projectGuidanceCanvas.exists ? projectGuidanceCanvas.sourceRelativePath : "";
  project.guidanceCanvasPath = projectGuidanceCanvas.canvasPath || "";
  project.guidanceCanvasExists = projectGuidanceCanvas.exists === true;
  project.guidanceCanvasValid = projectGuidanceCanvas.valid === true;
  project.guidanceCanvasError = projectGuidanceCanvas.error || "";
  project.guidanceCanvasSha256 = projectGuidanceCanvas.canvasSha256 || "";
  project.guidanceCanvasNodeCount = Number(projectGuidanceCanvas.nodeCount || 0);
  project.guidanceCanvasEdgeCount = Number(projectGuidanceCanvas.edgeCount || 0);
  project.guidanceCanvasFileNodeCount = Number(projectGuidanceCanvas.fileNodeCount || 0);

  project.workspaceRoot = workspaceRoot;
  project.projectRoot = projectFolder;
  let elapsedNarrationSeconds = 0;
  const loadedUnits = [];
  for (const unit of Array.isArray(project.units) ? project.units : []) {
    const unitRoot = path.join(unitsRoot, unit.id);
    const narrationPath = path.join(unitRoot, "口播文稿.md");
    const grammarAnalysisPath = path.join(unitRoot, UNIT_GRAMMAR_ANALYSIS_FILENAME);
    const branchRoutingPath = path.join(unitRoot, UNIT_BRANCH_ROUTING_FILENAME || "原子化技能分支路径.md");
    const skillPlanPath = path.join(unitRoot, UNIT_SKILL_PLAN_FILE);
    const materialRequirementsPath = path.join(unitRoot, UNIT_MATERIAL_REQUIREMENTS_FILE);
    const collaborationCanvasPath = path.join(unitRoot, UNIT_COLLABORATION_CANVAS_FILENAME);
    const collaborationCanvasIndexPath = path.join(unitRoot, UNIT_COLLABORATION_CANVAS_INDEX_FILENAME);
    const desktopPreparationStatePath = path.join(unitRoot, DESKTOP_PREPARATION_STATE_FILE);
    const desktopPreparationState = safeReadJson(desktopPreparationStatePath, null);
    const assetsPath = path.join(unitRoot, "素材");
    const outputsPath = path.join(unitRoot, "输出结果");
    const preparationState = safeReadJson(path.join(unitRoot, "写作准备状态.json"), null);
    const materials = filterVisibleMaterialFiles(listVisibleFiles(assetsPath), {
      unitRoot,
      assetsRoot: assetsPath,
      preparationState,
    });
    const legacyOutputs = listVisibleFiles(outputsPath);
    const narration = safeFileMetadata(narrationPath).exists
      ? safeReadText(narrationPath, "")
      : (typeof unit.narration === "string" ? unit.narration : "");
    const narrationMediaAlignment = usableNarrationMediaAlignment(unitRoot, safeReadJson(path.join(unitRoot, "口播对齐.json"), null));
    const characterCount = countNarrationCharacters(narration);
    const durationSeconds = narrationDurationSeconds(characterCount);
    const start = formatNarrationClock(elapsedNarrationSeconds, true);
    elapsedNarrationSeconds += durationSeconds;
    const end = formatNarrationClock(elapsedNarrationSeconds, true);
    const skillBinding = readUnitSkillBindingSync(unitRoot, narration, project.id, unit.id);
    const productionSnapshot = initial ? { jobs: [] } : readUnitProductionSnapshotSync({
      workspaceRoot,
      projectId: project.id,
      unitId: unit.id,
      unitRoot,
    });
    const materialLedger = safeReadJson(path.join(unitRoot, UNIT_MATERIAL_LEDGER_FILE), {});
    const currentOutputsByRenderJob = materialLedger?.currentOutputsByRenderJob
      && typeof materialLedger.currentOutputsByRenderJob === "object"
      && !Array.isArray(materialLedger.currentOutputsByRenderJob)
      ? materialLedger.currentOutputsByRenderJob
      : {};
    const production = {
      ...productionSnapshot,
      jobs: (productionSnapshot.jobs || []).map((job) => ({
        ...job,
        formalAcceptedOutput: currentOutputsByRenderJob[firstString(job?.renderJobId, job?.id)] || null,
      })),
    };
    // Unit 的“输出结果”只展示用户已经正式验收并归档到 Unit 根目录的成片。
    // 制作任务里的候选视频仍由 production/renderJobs 单独呈现，不能混入交付结果。
    const outputs = legacyOutputs;
    const grammarAnalysis = safeFileMetadata(grammarAnalysisPath);
    const branchRouting = safeFileMetadata(branchRoutingPath);
    const skillPlan = safeFileMetadata(skillPlanPath);
    const materialRequirementsMetadata = safeFileMetadata(materialRequirementsPath);
    const materialRequirements = safeReadJson(materialRequirementsPath, null);
    const renderStateResult = readUnitRenderStateSync(unitRoot);
    const persistedRenderState = renderStateResult.state;
    const persistedStatus = firstString(persistedRenderState?.status).toLowerCase();
    const productionHasStarted = (production.jobs || []).some((job) => job.exists);
    const productionOwnsStatus = Boolean((production.jobs || []).length)
      && (productionHasStarted || !["waiting_materials", "waiting_for_materials", "materials_required", "blocked"].includes(persistedStatus));
    const renderState = productionOwnsStatus
      ? {
        ...(persistedRenderState || {}),
        status: production.overallStatus,
        phase: production.overallStatus,
        message: production.message,
        progress: production.progress,
        production,
      }
      : persistedRenderState;
    const renderTask = safeFileMetadata(renderStateResult.statusPath);
    const collaborationCanvas = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot });
    const slotIds = [...collectMaterialSlotIds(materialRequirements)].sort();
    const waitingSlotIds = Array.isArray(renderState?.blockers)
      ? [...new Set(renderState.blockers.map((entry) => firstString(entry?.slotId, entry?.slot_id)).filter(Boolean))]
      : [];
    const loadedUnit = {
      ...unit,
      narration,
      narrationMediaAlignment,
      narrationAlignment: narrationMediaAlignment && String(narrationMediaAlignment.text || "").trim() === narration.trim()
        ? narrationMediaAlignment : null,
      characterCount,
      durationSeconds,
      durationLabel: `${durationSeconds.toFixed(1)} 秒`,
      durationEstimated: true,
      durationBasis: "0.27_seconds_per_unicode_letter_or_number",
      start,
      end,
      directWorkflow: atomicCatalogCache ? inspectUnitDirectWorkflow({ workspaceRoot, project,
        unit: { ...unit, unitRoot, narration, skillBindingExists: Boolean(skillBinding.binding), skillBinding: skillBinding.binding }, catalog: atomicCatalogCache }) : null,
      unitRoot,
      narrationPath,
      grammarAnalysisPath,
      grammarAnalysisExists: grammarAnalysis.exists && grammarAnalysis.size > 0,
      grammarAnalysisSize: grammarAnalysis.size,
      grammarAnalysisModifiedAt: grammarAnalysis.modifiedAt,
      branchRoutingPath,
      branchRoutingExists: branchRouting.exists && branchRouting.size > 0,
      branchRoutingSize: branchRouting.size,
      branchRoutingModifiedAt: branchRouting.modifiedAt,
      skillPlanPath,
      skillPlanExists: skillPlan.exists && skillPlan.size > 0,
      skillPlanSize: skillPlan.size,
      skillPlanModifiedAt: skillPlan.modifiedAt,
      skillBindingPath: skillBinding.bindingPath,
      skillBindingExists: skillBinding.exists && Boolean(skillBinding.binding),
      skillBindingError: skillBinding.error,
      skillBinding: skillBinding.binding,
      skillPreviews: skillBinding.previews,
      materialRequirementsPath,
      materialRequirementsExists: materialRequirementsMetadata.exists,
      materialRequirements,
      materialSlotIds: slotIds,
      missingMaterialSlotIds: waitingSlotIds,
      collaborationCanvasPath,
      collaborationCanvasIndexPath,
      collaborationCanvasExists: collaborationCanvas.exists,
      collaborationCanvasValid: collaborationCanvas.valid,
      collaborationCanvasError: collaborationCanvas.error,
      collaborationCanvasSha256: collaborationCanvas.canvasSha256 || "",
      collaborationCanvasNodeCount: Number(collaborationCanvas.nodeCount || 0),
      collaborationCanvasEdgeCount: Number(collaborationCanvas.edgeCount || 0),
      collaborationCanvasSkillPreferencesChanged: collaborationCanvas.skillPreferencesChanged === true,
      collaborationCanvasSkillPreferenceEdits: collaborationCanvas.skillPreferenceEdits || [],
      desktopPreparationStatePath,
      desktopPreparationState,
      desktopPreparationStatus: firstString(desktopPreparationState?.status),
      desktopPreparationPhase: firstString(desktopPreparationState?.phase),
      desktopPreparationMessage: firstString(desktopPreparationState?.message),
      desktopPreparationError: firstString(desktopPreparationState?.error),
      desktopPreparationRetryable: desktopPreparationState?.retryable === true,
      renderTaskPath: renderStateResult.statusPath,
      renderTaskExists: renderTask.exists,
      renderTaskError: renderStateResult.error,
      renderState,
      renderStatus: firstString(renderState?.status),
      renderThreadId: firstString(renderState?.codexThreadId, renderState?.threadId),
      production,
      renderJobs: production.jobs || [],
      assetsPath,
      outputsPath,
      materials,
      outputs,
      materialCount: materials.length,
      outputCount: outputs.length,
    };
    if (!initial) loadedUnit.animationPlan = publicPlan({ workspaceRoot, unit: loadedUnit });
    loadedUnits.push(loadedUnit);
  }
  project.units = loadedUnits;
  project.totalUnits = project.units.length;
  project.totalCharacters = project.units.reduce((sum, unit) => sum + unit.characterCount, 0);
  project.totalDurationSeconds = Number(elapsedNarrationSeconds.toFixed(2));
  project.totalDurationLabel = formatNarrationClock(elapsedNarrationSeconds);
  project.durationBasis = "0.27_seconds_per_unicode_letter_or_number_live_from_unit_narration";
  return project;
}


// Read the small manifests first. Only the selected project needs asset trees,
// production state, canvases and timing information. No folder comes from IPC.
function readProjects({ workspaceRoot, catalog, focus = null }) {
  if (!workspaceRoot) {
    const file = path.join(__dirname, '..', 'project-snapshot.json');
    return { source: 'snapshot', workspaceRoot: null, projects: JSON.parse(fs.readFileSync(file, 'utf8')) };
  }
  const root = path.join(workspaceRoot, '项目');
  const manifests = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const folder = path.join(root, entry.name);
    try {
      const project = JSON.parse(fs.readFileSync(path.join(folder, '项目.json'), 'utf8'));
      if (project?.id) manifests.push({ folder, project });
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('读取项目失败', entry.name, error);
    }
  }
  manifests.sort((a, b) => String(b.project.createdAt).localeCompare(String(a.project.createdAt)));
  const selected = focus && (manifests.find(({ project }) => project.id === focus.projectId)
    || manifests.find(({ project }) => focus.writerId && project.writerIntegration?.writerProjectId === focus.writerId)
    || manifests[0]);
  const projects = [];
  for (const row of manifests) {
    const { folder, project } = row;
    if (selected && row !== selected) {
      const { id, name, createdAt, writerIntegration } = project;
      projects.push({ id, name, createdAt, writerIntegration, summaryOnly: true, units: [] });
      continue;
    }
    try { projects.push(loadProjectManifest(folder, workspaceRoot, project, catalog, focus?.initial)); }
    catch (error) {
      if (selected) throw error;
      console.error('读取项目失败', folder, error);
    }
  }
  return { source: 'workspace', workspaceRoot, projects };
}

module.exports = {
  readProjects, isSameOrInside, safeLstat, safeFileMetadata, safeReadText, safeReadJson,
  listVisibleFiles, firstString, readUnitRenderStateSync, UNIT_RENDER_STATE_FILE,
  DESKTOP_PREPARATION_STATE_FILE, UNIT_MATERIAL_LEDGER_FILE,
};
