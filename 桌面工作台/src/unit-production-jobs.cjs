"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { FREE_UNIT_ID } = require("./unit-free-generation.cjs");
const { archivedUnitSnapshot, loadArchivedUnitJob } = require("./unit-artifact-lifecycle.cjs");

const {
  ACTIVE_STATUSES,
  createAtomicJob,
  loadAtomicJobFromRoot,
  sha256File,
} = require("./atomic-skill-job.cjs");
const {
  inspectAtomicContinuationAccess,
  isExplicitAtomicRevisionRequest,
} = require("./atomic-chat-gate.cjs");
const { launchAtomicTaskWorker } = require("./atomic-task-launcher.cjs");
const { atomicWriteFile, atomicWriteJson } = require("./unit-render-harness.cjs");
const {
  UNIT_SKILL_BINDING_FILENAME,
  loadUnitSkillBinding,
  parseUnitSkillBindingProgram,
} = require("./unit-skill-binding.cjs");
const {
  UNIT_COLLABORATION_CANVAS_FILENAME,
  UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR,
  loadUnitCollaborationCanvasSnapshot,
  loadUnitCollaborationCanvasSnapshotSync,
} = require("./unit-collaboration-canvas.cjs");

const UNIT_PRODUCTION_DIRECTORY = "制作任务";
const UNIT_NARRATION_FILENAME = "口播文稿.md";
const UNIT_FULL_NARRATION_FILENAME = "完整单元文稿.md";
const UNIT_MATERIAL_FILENAME = "素材需求.json";
const UNIT_OWNER_FILENAME = "Unit任务归属.json";
const UNIT_MATERIAL_NOTE_FILENAME = "Unit素材用途.md";
const UNIT_AUXILIARY_MATERIAL_DIRECTORY = "Unit刚需素材";
const UNIT_COLLABORATION_CANVAS_MANIFEST_FILENAME = "单元动画共建画布附件.json";
const UNIT_TASK_ADDENDUM_MARKER = "<!-- UNIT_RENDER_JOB_BINDING -->";
const UNIT_PRODUCTION_OWNER_SCHEMA_VERSION = 3;
const MAX_BINDING_PROGRAM_BYTES = 8 * 1024 * 1024;
const MAX_MATERIAL_FILES_PER_JOB = 100;
const MAX_AUXILIARY_FILE_BYTES = 512 * 1024 * 1024;
const MAX_AUXILIARY_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const MEDIA_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp",
  ".mp4", ".mov", ".webm", ".m4v",
]);
const SAFE_AUXILIARY_EXTENSIONS = new Set([
  ".json", ".md", ".txt", ".csv", ".tsv", ".pdf",
  ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx",
  ".svg", ".html", ".htm", ".css",
  ".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg",
]);
const FAILURE_STATUSES = new Set(["failed", "blocked", "invalid", "error", "stopped"]);
const REVIEW_STATUSES = new Set(["awaiting_user_review"]);
const COMPLETED_STATUSES = new Set(["completed"]);
const WAITING_STATUSES = new Set(["waiting_quota", "waiting_materials", "awaiting_scene_review", "awaiting_keyframe_review", "waiting_user_input"]);
const PLAYABLE_VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const TERMINAL_OR_REVIEW_STATUSES = new Set([
  "completed",
  "complete",
  "succeeded",
  "success",
  "done",
  "rendered",
  "awaiting_user_review",
]);
const RESTORABLE_PERSISTED_STATUSES = new Set([
  ...ACTIVE_STATUSES,
  ...REVIEW_STATUSES,
  ...COMPLETED_STATUSES,
  ...FAILURE_STATUSES,
  ...WAITING_STATUSES,
  "needs_review",
  "paused",
]);
const preparationLocks = new Map();
const acceptedOutputArchiveLocks = new Map();

function codedError(code, message, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function normalizeText(value) {
  return String(value || "").replace(/\r\n?/g, "\n").trim();
}

function isInside(parentPath, candidatePath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(candidatePath));
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function resolvedPathKey(value) {
  const resolved = path.resolve(String(value || ""));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function toPosix(value) {
  return String(value || "").split(path.sep).join("/");
}

function sha256Text(value) {
  return crypto.createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

function sha256OrdinaryFileSync(filePath) {
  const before = fs.lstatSync(filePath);
  if (!before.isFile() || before.isSymbolicLink()) {
    throw codedError("ERR_UNIT_PRODUCTION_OWNER_MISMATCH", `冻结文件不是普通文件：${filePath}`);
  }
  const digest = crypto.createHash("sha256");
  const handle = fs.openSync(filePath, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let position = 0;
    while (true) {
      const bytesRead = fs.readSync(handle, buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      digest.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
  } finally {
    fs.closeSync(handle);
  }
  const after = fs.lstatSync(filePath);
  if (!after.isFile() || after.isSymbolicLink()
      || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
    throw codedError("ERR_UNIT_PRODUCTION_OWNER_MISMATCH", `冻结文件在校验期间发生变化：${filePath}`);
  }
  return digest.digest("hex");
}

function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => stableJson(entry)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
}

function hashJson(value) {
  return sha256Text(stableJson(value));
}

function safeName(value, fallback = "file") {
  const normalized = String(value || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();
  return (normalized || fallback).slice(0, 120);
}

function assertIdentifier(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw codedError("ERR_UNIT_PRODUCTION_INPUT", `${label}不能为空。`);
  return normalized;
}

function assertRenderJobId(value) {
  const normalized = assertIdentifier(value, "renderJobId");
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(normalized)) {
    throw codedError("ERR_UNIT_PRODUCTION_BINDING", `renderJobId 不能安全用作任务目录名：${normalized}`);
  }
  return normalized;
}

function normalizeOptions(options = {}) {
  const workspaceRoot = path.resolve(assertIdentifier(options.workspaceRoot, "workspaceRoot"));
  const unitRoot = path.resolve(assertIdentifier(options.unitRoot, "unitRoot"));
  const projectId = assertIdentifier(options.projectId, "projectId");
  const unitId = assertIdentifier(options.unitId, "unitId");
  const projectsRoot = path.join(workspaceRoot, "项目");
  if (resolvedPathKey(unitRoot) === resolvedPathKey(projectsRoot) || !isInside(projectsRoot, unitRoot)) {
    throw codedError("ERR_UNIT_PRODUCTION_INPUT", "Unit 目录必须严格位于当前工作区的项目目录内。");
  }
  return {
    ...options,
    workspaceRoot,
    unitRoot,
    projectId,
    unitId,
    productionRoot: path.join(unitRoot, UNIT_PRODUCTION_DIRECTORY),
    bindingPath: path.join(unitRoot, UNIT_SKILL_BINDING_FILENAME),
    narrationPath: path.join(unitRoot, UNIT_NARRATION_FILENAME),
    materialPath: path.join(unitRoot, UNIT_MATERIAL_FILENAME),
  };
}

async function assertOrdinaryDirectoryInside(parentRoot, directory, label) {
  const [parentStat, targetStat] = await Promise.all([
    fsp.lstat(parentRoot).catch(() => null),
    fsp.lstat(directory).catch(() => null),
  ]);
  if (!parentStat?.isDirectory() || parentStat.isSymbolicLink()) {
    throw codedError("ERR_UNIT_PRODUCTION_PATH", `${label}的上级目录不是普通文件夹：${parentRoot}`);
  }
  if (!targetStat?.isDirectory() || targetStat.isSymbolicLink()) {
    throw codedError("ERR_UNIT_PRODUCTION_PATH", `${label}不是普通文件夹：${directory}`);
  }
  const [parentReal, targetReal] = await Promise.all([fsp.realpath(parentRoot), fsp.realpath(directory)]);
  if (!isInside(parentReal, targetReal)) {
    throw codedError("ERR_UNIT_PRODUCTION_PATH", `${label}的真实路径越界：${directory}`);
  }
}

async function ensureSafeUnit(options) {
  const projectsRoot = path.join(options.workspaceRoot, "项目");
  await assertOrdinaryDirectoryInside(projectsRoot, options.unitRoot, "Unit 目录");
  const productionStat = await fsp.lstat(options.productionRoot).catch(() => null);
  if (!productionStat) await fsp.mkdir(options.productionRoot);
  await assertOrdinaryDirectoryInside(options.unitRoot, options.productionRoot, "Unit 制作任务目录");
}

async function assertOrdinaryPathChain(root, target, { targetType = "directory", label = "路径" } = {}) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (!relative || path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_PATH", `${label}越出允许目录：${resolvedTarget}`);
  }
  const segments = relative.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  const rootStat = await fsp.lstat(cursor).catch(() => null);
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_PATH", `${label}的根目录不是普通文件夹：${cursor}`);
  }
  for (let index = 0; index < segments.length; index += 1) {
    cursor = path.join(cursor, segments[index]);
    const stat = await fsp.lstat(cursor).catch(() => null);
    const isTarget = index === segments.length - 1;
    const validType = isTarget && targetType === "file" ? stat?.isFile() : stat?.isDirectory();
    if (!validType || stat.isSymbolicLink()) {
      throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_PATH", `${label}包含符号链接或不是普通${isTarget && targetType === "file" ? "文件" : "文件夹"}：${cursor}`);
    }
  }
  const [rootReal, targetReal] = await Promise.all([fsp.realpath(resolvedRoot), fsp.realpath(resolvedTarget)]);
  if (!isInside(rootReal, targetReal) || resolvedPathKey(rootReal) === resolvedPathKey(targetReal)) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_PATH", `${label}的真实路径越界：${resolvedTarget}`);
  }
  return { resolvedRoot, resolvedTarget, rootReal, targetReal };
}

async function ensureOrdinaryDirectoryInside(parentRoot, directory, label) {
  const resolvedParent = path.resolve(parentRoot);
  const resolvedDirectory = path.resolve(directory);
  if (!isInside(resolvedParent, resolvedDirectory) || resolvedPathKey(resolvedParent) === resolvedPathKey(resolvedDirectory)) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_PATH", `${label}越出允许目录：${resolvedDirectory}`);
  }
  const existing = await fsp.lstat(resolvedDirectory).catch(() => null);
  if (!existing) await fsp.mkdir(resolvedDirectory);
  await assertOrdinaryPathChain(resolvedParent, resolvedDirectory, { label });
  return resolvedDirectory;
}

async function sha256StableOrdinaryFile(filePath, label) {
  const before = await fsp.lstat(filePath).catch(() => null);
  if (!before?.isFile() || before.isSymbolicLink() || before.size <= 0) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_FILE", `${label}不存在、为空或不是普通文件：${filePath}`);
  }
  const digest = await sha256File(filePath);
  const after = await fsp.lstat(filePath).catch(() => null);
  if (!after?.isFile() || after.isSymbolicLink()
      || after.size !== before.size
      || after.mtimeMs !== before.mtimeMs
      || (before.ino && after.ino && before.ino !== after.ino)) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_CHANGED", `${label}在校验期间发生变化：${filePath}`);
  }
  return { stat: after, sha256: digest };
}

function acceptedOutputFilename({ unitId, renderJobId, candidateRevision, sha256, extension }) {
  const revision = String(candidateRevision).padStart(3, "0");
  return `${safeName(unitId, "unit")}_${safeName(renderJobId, "render")}_r${revision}_${sha256.slice(0, 12)}${extension}`;
}

async function archiveAcceptedUnitRenderOutputUnlocked(rawOptions = {}) {
  const options = normalizeOptions(rawOptions);
  await ensureSafeUnit(options);
  const renderJobId = assertRenderJobId(rawOptions.renderJobId);
  const taskInstanceId = String(rawOptions.taskInstanceId || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(taskInstanceId)) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_IDENTITY", "验收归档缺少有效的独立任务实例编号。");
  }
  const candidateRevision = Number(rawOptions.candidateRevision
    ?? rawOptions.completion?.userAcceptance?.candidateRevision
    ?? rawOptions.completion?.revision
    ?? 0);
  if (!Number.isInteger(candidateRevision) || candidateRevision < 0) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_IDENTITY", "验收归档的候选修订号无效。");
  }

  const jobRoot = path.resolve(assertIdentifier(rawOptions.jobRoot, "jobRoot"));
  const productionRoot = options.productionRoot;
  const currentVersionRoot = path.join(productionRoot, `v-${taskInstanceId}`);
  const expectedCurrentRoot = path.join(currentVersionRoot, renderJobId);
  const expectedLegacyRoot = path.join(productionRoot, renderJobId);
  const currentShape = resolvedPathKey(jobRoot) === resolvedPathKey(expectedCurrentRoot);
  const legacyShape = resolvedPathKey(jobRoot) === resolvedPathKey(expectedLegacyRoot);
  if (!currentShape && !legacyShape) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_IDENTITY", "独立任务目录与 renderJobId 或任务实例编号不一致。");
  }
  await assertOrdinaryPathChain(productionRoot, jobRoot, { label: "独立任务目录" });
  if (currentShape) {
    await assertOrdinaryPathChain(productionRoot, currentVersionRoot, { label: "独立任务版本目录" });
  }
  const manifest = await readJson(path.join(jobRoot, "项目.json"), null);
  const metadata = manifest?.taskMetadata || {};
  if (manifest?.kind !== "unit-render-job"
      || String(metadata.projectId || "") !== options.projectId
      || String(metadata.unitId || "") !== options.unitId
      || String(metadata.renderJobId || "") !== renderJobId) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_IDENTITY", "独立任务清单不属于当前项目、Unit 或 renderJob。");
  }

  const acceptedVideo = rawOptions.acceptedVideo && typeof rawOptions.acceptedVideo === "object"
    ? rawOptions.acceptedVideo : rawOptions.completion?.acceptedVideo;
  const sourcePath = path.resolve(assertIdentifier(acceptedVideo?.path, "acceptedVideo.path"));
  const sourceOutputRoot = path.join(jobRoot, "输出结果");
  await assertOrdinaryPathChain(jobRoot, sourceOutputRoot, { label: "独立任务输出目录" });
  await assertOrdinaryPathChain(sourceOutputRoot, sourcePath, { targetType: "file", label: "已验收候选视频" });
  const sourceRelative = path.relative(sourceOutputRoot, sourcePath);
  if (sourceRelative.split(path.sep).includes("历史版本")) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_PATH", "历史版本不能作为当前正式验收输出归档。");
  }
  const extension = path.extname(sourcePath).toLowerCase();
  if (!PLAYABLE_VIDEO_EXTENSIONS.has(extension)) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_FILE", `已验收候选不是支持的视频格式：${extension || "无扩展名"}`);
  }
  const expectedSha256 = String(acceptedVideo?.sha256 || "").trim().toLowerCase();
  if (expectedSha256 && !/^[a-f0-9]{64}$/.test(expectedSha256)) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_HASH", "已验收候选视频的 SHA-256 格式无效。");
  }
  const source = await sha256StableOrdinaryFile(sourcePath, "已验收候选视频");
  if (expectedSha256 && source.sha256 !== expectedSha256) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_HASH", "已验收候选视频与完成标记的 SHA-256 不一致。");
  }
  const expectedSize = Number(acceptedVideo?.size || 0);
  if (expectedSize > 0 && expectedSize !== source.stat.size) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_HASH", "已验收候选视频与完成标记的文件大小不一致。");
  }

  const unitOutputRoot = path.join(options.unitRoot, "输出结果");
  const unitOutputRootStat = await fsp.lstat(unitOutputRoot).catch(() => null);
  if (!unitOutputRootStat) await fsp.mkdir(unitOutputRoot);
  await assertOrdinaryPathChain(options.unitRoot, unitOutputRoot, { label: "Unit 正式输出目录" });
  const renderOutputRoot = await ensureOrdinaryDirectoryInside(unitOutputRoot, path.join(unitOutputRoot, renderJobId), "renderJob 正式输出目录");
  const filename = acceptedOutputFilename({
    unitId: options.unitId,
    renderJobId,
    candidateRevision,
    sha256: source.sha256,
    extension,
  });
  const destinationPath = path.join(renderOutputRoot, filename);
  const existing = await fsp.lstat(destinationPath).catch(() => null);
  let reused = false;
  if (existing) {
    if (!existing.isFile() || existing.isSymbolicLink() || existing.size <= 0) {
      throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_CONFLICT", `正式输出目标已存在但不是普通视频文件：${destinationPath}`);
    }
    const current = await sha256StableOrdinaryFile(destinationPath, "已有正式输出");
    if (current.sha256 !== source.sha256 || current.stat.size !== source.stat.size) {
      throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_CONFLICT", "同一验收身份的正式输出已被篡改，已拒绝覆盖。");
    }
    reused = true;
  } else {
    const suffix = `${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
    const temporaryPath = path.join(renderOutputRoot, `.${filename}.${suffix}.tmp`);
    let destinationLinked = false;
    try {
      await fsp.copyFile(sourcePath, temporaryPath, fs.constants.COPYFILE_EXCL);
      const copied = await sha256StableOrdinaryFile(temporaryPath, "正式输出临时副本");
      if (copied.sha256 !== source.sha256 || copied.stat.size !== source.stat.size) {
        throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_HASH", "正式输出副本与已验收候选视频不一致。");
      }
      const sourceAfterCopy = await sha256StableOrdinaryFile(sourcePath, "已验收候选视频");
      if (sourceAfterCopy.sha256 !== source.sha256 || sourceAfterCopy.stat.size !== source.stat.size) {
        throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_CHANGED", "已验收候选视频在归档期间发生变化。");
      }
      try {
        // 临时副本与最终文件位于同一目录；link 提供“不覆盖已存在目标”的原子发布语义。
        await fsp.link(temporaryPath, destinationPath);
        destinationLinked = true;
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        const raced = await sha256StableOrdinaryFile(destinationPath, "并发生成的正式输出");
        if (raced.sha256 !== source.sha256 || raced.stat.size !== source.stat.size) {
          throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_CONFLICT", "正式输出发布时出现不同内容的同名文件，已拒绝覆盖。");
        }
        reused = true;
      }
    } finally {
      await fsp.rm(temporaryPath, { force: true }).catch(() => {});
    }
    if (destinationLinked) reused = false;
  }

  const archived = await sha256StableOrdinaryFile(destinationPath, "正式输出");
  if (archived.sha256 !== source.sha256 || archived.stat.size !== source.stat.size) {
    throw codedError("ERR_UNIT_ACCEPTED_OUTPUT_HASH", "正式输出发布后校验失败。");
  }
  const acceptedAt = String(rawOptions.acceptedAt
    || rawOptions.completion?.userAcceptance?.acceptedAt
    || rawOptions.completion?.completedAt
    || "").trim();
  return {
    schemaVersion: 1,
    projectId: options.projectId,
    unitId: options.unitId,
    renderJobId,
    taskInstanceId,
    candidateRevision,
    acceptedAt,
    archivedAt: new Date().toISOString(),
    name: filename,
    path: destinationPath,
    relativePath: toPosix(path.relative(options.unitRoot, destinationPath)),
    extension,
    size: archived.stat.size,
    sha256: archived.sha256,
    reused,
    source: {
      path: sourcePath,
      relativePath: toPosix(path.relative(jobRoot, sourcePath)),
      size: source.stat.size,
      sha256: source.sha256,
    },
  };
}

async function archiveAcceptedUnitRenderOutput(rawOptions = {}) {
  const normalized = normalizeOptions(rawOptions);
  const lockKey = resolvedPathKey(normalized.unitRoot);
  const previous = acceptedOutputArchiveLocks.get(lockKey) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => archiveAcceptedUnitRenderOutputUnlocked(rawOptions));
  acceptedOutputArchiveLocks.set(lockKey, current);
  try {
    return await current;
  } finally {
    if (acceptedOutputArchiveLocks.get(lockKey) === current) acceptedOutputArchiveLocks.delete(lockKey);
  }
}

function readNarrationSync(options) {
  if (typeof options.narration === "string" && options.narration.trim()) return normalizeText(options.narration);
  const stat = fs.lstatSync(options.narrationPath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > 5 * 1024 * 1024) {
    throw codedError("ERR_UNIT_PRODUCTION_NARRATION", "当前 Unit 的口播文稿不是有效普通文件。");
  }
  const narration = normalizeText(fs.readFileSync(options.narrationPath, "utf8"));
  if (!narration) throw codedError("ERR_UNIT_PRODUCTION_NARRATION", "当前 Unit 的口播文稿为空。");
  return narration;
}

async function readNarration(options) {
  if (typeof options.narration === "string" && options.narration.trim()) return normalizeText(options.narration);
  const stat = await fsp.lstat(options.narrationPath).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > 5 * 1024 * 1024) {
    throw codedError("ERR_UNIT_PRODUCTION_NARRATION", "当前 Unit 的口播文稿不是有效普通文件。");
  }
  const narration = normalizeText(await fsp.readFile(options.narrationPath, "utf8"));
  if (!narration) throw codedError("ERR_UNIT_PRODUCTION_NARRATION", "当前 Unit 的口播文稿为空。");
  return narration;
}

function loadBindingSync(options, narration) {
  const stat = fs.lstatSync(options.bindingPath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > MAX_BINDING_PROGRAM_BYTES) {
    throw codedError("ERR_UNIT_PRODUCTION_BINDING", "原子化技能绑定程序不是有效普通文件。");
  }
  return parseUnitSkillBindingProgram(fs.readFileSync(options.bindingPath, "utf8"), {
    narration,
    expectedProjectId: options.projectId,
    expectedUnitId: options.unitId,
  });
}

async function loadBinding(options, narration) {
  return loadUnitSkillBinding(options.bindingPath, {
    narration,
    expectedProjectId: options.projectId,
    expectedUnitId: options.unitId,
  });
}

function skillPathSegments(workspaceRoot, skillRoot) {
  return path.relative(workspaceRoot, skillRoot).split(path.sep).filter(Boolean);
}

function verifySkillDescriptorSync(options, descriptor, role, label) {
  const root = path.resolve(assertIdentifier(descriptor?.skillRoot, `${label}.skillRoot`));
  const skillPath = path.resolve(assertIdentifier(descriptor?.skillPath, `${label}.skillPath`));
  if (!isInside(options.workspaceRoot, root) || !isInside(root, skillPath)) {
    throw codedError("ERR_UNIT_PRODUCTION_SKILL", `${label}越出当前工作区或技能目录。`);
  }
  const rootStat = fs.lstatSync(root);
  const entryStat = fs.lstatSync(skillPath);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || !entryStat.isFile() || entryStat.isSymbolicLink()) {
    throw codedError("ERR_UNIT_PRODUCTION_SKILL", `${label}不是普通技能目录与入口文件。`);
  }
  const segments = skillPathSegments(options.workspaceRoot, root);
  const isSmall = segments.includes("小原子技能");
  if (role === "support" && !isSmall) {
    throw codedError("ERR_UNIT_PRODUCTION_SUPPORT_SKILL", `${label}不是“小原子技能”目录下的技能。`);
  }
  if (role === "primary" && isSmall) {
    throw codedError("ERR_UNIT_PRODUCTION_PRIMARY_SKILL", `${label}不能把小原子技能当作完整诠释主模板。`);
  }
  const currentHash = crypto.createHash("sha256").update(fs.readFileSync(skillPath)).digest("hex");
  if (currentHash !== descriptor.skillEntrySha256) {
    throw codedError("ERR_UNIT_PRODUCTION_SKILL_STALE", `${label}的 SKILL.md 已在绑定后改变，必须重新分析并生成绑定。`);
  }
  return { ...descriptor, root, skillPath, currentHash };
}

async function verifySkillDescriptor(options, descriptor, role, label) {
  const root = path.resolve(assertIdentifier(descriptor?.skillRoot, `${label}.skillRoot`));
  const skillPath = path.resolve(assertIdentifier(descriptor?.skillPath, `${label}.skillPath`));
  if (!isInside(options.workspaceRoot, root) || !isInside(root, skillPath)) {
    throw codedError("ERR_UNIT_PRODUCTION_SKILL", `${label}越出当前工作区或技能目录。`);
  }
  const [rootStat, entryStat] = await Promise.all([
    fsp.lstat(root).catch(() => null),
    fsp.lstat(skillPath).catch(() => null),
  ]);
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink() || !entryStat?.isFile() || entryStat.isSymbolicLink()) {
    throw codedError("ERR_UNIT_PRODUCTION_SKILL", `${label}不是普通技能目录与入口文件。`);
  }
  const [workspaceReal, rootReal, entryReal] = await Promise.all([
    fsp.realpath(options.workspaceRoot),
    fsp.realpath(root),
    fsp.realpath(skillPath),
  ]);
  if (!isInside(workspaceReal, rootReal) || !isInside(rootReal, entryReal)) {
    throw codedError("ERR_UNIT_PRODUCTION_SKILL", `${label}的真实路径越界。`);
  }
  const segments = skillPathSegments(options.workspaceRoot, root);
  const isSmall = segments.includes("小原子技能");
  if (role === "support" && !isSmall) {
    throw codedError("ERR_UNIT_PRODUCTION_SUPPORT_SKILL", `${label}不是“小原子技能”目录下的技能。`);
  }
  if (role === "primary" && isSmall) {
    throw codedError("ERR_UNIT_PRODUCTION_PRIMARY_SKILL", `${label}不能把小原子技能当作完整诠释主模板。`);
  }
  const currentHash = await sha256File(skillPath);
  if (currentHash !== descriptor.skillEntrySha256) {
    throw codedError("ERR_UNIT_PRODUCTION_SKILL_STALE", `${label}的 SKILL.md 已在绑定后改变，必须重新分析并生成绑定。`);
  }
  return { ...descriptor, root, skillPath, currentHash };
}

function ownershipForJob(binding, renderJobId) {
  const segments = binding.ownership.filter((entry) => entry.renderJobId === renderJobId);
  if (!segments.length) throw codedError("ERR_UNIT_PRODUCTION_OWNER", `任务 ${renderJobId} 没有任何原文归属。`);
  const sourceText = normalizeText(segments.map((entry) => String(entry.text || "").replace(/\r\n?/g, "\n")).join("\n\n"));
  if (!sourceText) throw codedError("ERR_UNIT_PRODUCTION_OWNER", `任务 ${renderJobId} 的归属原文为空。`);
  return { segments, sourceText };
}

function referenceVideoPath(skill) {
  const reference = (Array.isArray(skill.referenceVideos) ? skill.referenceVideos : [])
    .find((entry) => typeof entry?.path === "string" && path.isAbsolute(entry.path));
  return reference?.path ? path.resolve(reference.path) : "";
}

function atomicSkillInput(skill) {
  return {
    id: skill.id,
    title: skill.title,
    root: skill.skillRoot,
    skillFile: skill.skillPath,
    referenceVideoPath: referenceVideoPath(skill),
  };
}

function buildOwner(binding, renderJob, owned) {
  const owner = {
    projectId: binding.projectId,
    unitId: binding.unitId,
    bindingHash: binding.bindingHash,
    narrationSha256: binding.narrationSha256,
    renderJobId: renderJob.renderJobId,
    groupId: renderJob.groupId,
    sourceTextSha256: sha256Text(owned.sourceText),
    ownership: owned.segments.map((segment) => ({
      segmentId: segment.segmentId,
      start: segment.start,
      end: segment.end,
      textSha256: segment.textSha256,
      presentationMode: segment.presentationMode || "generated_animation",
      intentId: segment.intentId || "",
    })),
    primarySkill: {
      id: renderJob.primarySkill.id,
      skillRoot: path.resolve(renderJob.primarySkill.skillRoot),
      skillEntrySha256: renderJob.primarySkill.skillEntrySha256,
    },
    supportSkills: renderJob.supportSkills.map((skill) => ({
      id: skill.id,
      skillRoot: path.resolve(skill.skillRoot),
      skillEntrySha256: skill.skillEntrySha256,
      applications: skill.applications.map((entry) => ({
        segmentId: entry.segmentId,
        start: entry.start,
        end: entry.end,
        text: entry.text,
      })),
    })),
  };
  return { owner, ownerHash: hashJson(owner) };
}

function readJsonSync(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

async function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function materialNote(requirement, fileName) {
  const values = [
    `仅供 Unit ${requirement.unitId} 的组合 ${requirement.groupId} 使用。`,
    `素材槽位：${requirement.slotId}；文件：${fileName}。`,
    requirement.description ? `用途：${requirement.description}` : "",
    requirement.reason ? `刚需原因：${requirement.reason}` : "",
    requirement.minimumRequirements ? `最低要求：${requirement.minimumRequirements}` : "",
    requirement.sourceText ? `对应原文：${requirement.sourceText}` : "",
    requirement.usage ? `未来画面用途：${requirement.usage}` : "",
    requirement.timelineHint ? `时间线位置：${requirement.timelineHint}` : "",
    requirement.validationEvidence ? `预检证据：${requirement.validationEvidence}` : "",
  ].filter(Boolean);
  return values.join("\n").slice(0, 2_000);
}

async function collectJobMaterials(options, renderJob) {
  const materialState = await readJson(options.materialPath);
  if (!materialState || materialState.schemaVersion !== 1) {
    throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_STATE", "当前 Unit 缺少有效的素材需求.json，不能建立制作任务。");
  }
  if (String(materialState.projectId || "") !== options.projectId || String(materialState.unitId || "") !== options.unitId) {
    throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_STATE", "素材需求.json 不属于当前项目与 Unit。");
  }
  const groupRequirements = (Array.isArray(materialState.requirements) ? materialState.requirements : [])
    .filter((entry) => entry?.active !== false && String(entry?.groupId || "") === renderJob.groupId);
  const waiting = groupRequirements.filter((entry) => entry?.status !== "provided");
  if (waiting.length) {
    throw codedError(
      "ERR_UNIT_PRODUCTION_MATERIALS_NOT_READY",
      `组合 ${renderJob.groupId} 仍有 ${waiting.length} 项刚需素材未满足。`,
      { waitingRequirements: waiting.map((entry) => ({ groupId: entry.groupId, slotId: entry.slotId })) },
    );
  }
  const requirements = groupRequirements.filter((entry) => entry?.status === "provided");
  const entries = [];
  let auxiliaryTotalBytes = 0;
  for (const requirement of requirements) {
    const slotRoot = path.resolve(String(requirement.slotRoot || ""));
    if (!isInside(options.unitRoot, slotRoot)) {
      throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材槽位越出当前 Unit：${requirement.slotId || slotRoot}`);
    }
    const slotStat = await fsp.lstat(slotRoot).catch(() => null);
    if (!slotStat?.isDirectory() || slotStat.isSymbolicLink()) {
      throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材槽位不是普通文件夹：${requirement.slotId || slotRoot}`);
    }
    const files = Array.isArray(requirement.files) ? requirement.files : [];
    if (!files.length) {
      throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_STATE", `已满足的素材槽位没有文件：${requirement.slotId}`);
    }
    for (const file of files) {
      const relativeName = String(file?.name || "").replace(/\\/g, "/");
      const parts = relativeName.split("/").filter(Boolean);
      if (!parts.length || path.isAbsolute(relativeName) || parts.some((part) => part === "." || part === ".." || part.includes("\0"))) {
        throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材清单含不安全文件名：${relativeName}`);
      }
      const sourcePath = path.resolve(slotRoot, ...parts);
      if (!isInside(slotRoot, sourcePath)) {
        throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材文件越出槽位：${relativeName}`);
      }
      const stat = await fsp.lstat(sourcePath).catch(() => null);
      if (!stat?.isFile() || stat.isSymbolicLink() || stat.size <= 0) {
        throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材文件不是有效普通文件：${sourcePath}`);
      }
      const realSlot = await fsp.realpath(slotRoot);
      const realFile = await fsp.realpath(sourcePath);
      if (!isInside(realSlot, realFile)) {
        throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材文件真实路径越出槽位：${sourcePath}`);
      }
      const extension = path.extname(sourcePath).toLowerCase();
      const copyMode = MEDIA_EXTENSIONS.has(extension)
        ? "atomic-user-media"
        : SAFE_AUXILIARY_EXTENSIONS.has(extension)
          ? "unit-auxiliary"
          : "metadata-only";
      if (copyMode === "unit-auxiliary") {
        if (stat.size > MAX_AUXILIARY_FILE_BYTES) {
          throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_LIMIT", `辅助素材文件过大：${sourcePath}`);
        }
        auxiliaryTotalBytes += stat.size;
        if (auxiliaryTotalBytes > MAX_AUXILIARY_TOTAL_BYTES) {
          throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_LIMIT", "同一任务的辅助素材总量超过 2 GB。");
        }
      }
      entries.push({
        groupId: renderJob.groupId,
        unitId: options.unitId,
        requirementKey: String(requirement.requirementKey || ""),
        slotId: String(requirement.slotId || ""),
        description: String(requirement.description || ""),
        reason: String(requirement.reason || ""),
        minimumRequirements: String(requirement.minimumRequirements || ""),
        sourceText: String(requirement.sourceText || ""),
        sourceStart: Number.isInteger(requirement.sourceStart) ? requirement.sourceStart : null,
        sourceEnd: Number.isInteger(requirement.sourceEnd) ? requirement.sourceEnd : null,
        usage: String(requirement.usage || ""),
        timelineHint: String(requirement.timelineHint || ""),
        validationEvidence: String(requirement.validationEvidence || ""),
        sourcePath,
        originalName: path.basename(sourcePath),
        relativeSlotPath: relativeName,
        extension,
        size: stat.size,
        modifiedMs: Math.trunc(stat.mtimeMs),
        copyMode,
      });
    }
  }
  if (entries.length > MAX_MATERIAL_FILES_PER_JOB) {
    throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_LIMIT", `组合 ${renderJob.groupId} 的素材文件超过 ${MAX_MATERIAL_FILES_PER_JOB} 个。`);
  }
  const mediaByPath = new Map();
  for (const entry of entries.filter((item) => item.copyMode === "atomic-user-media")) {
    const key = resolvedPathKey(entry.sourcePath);
    const current = mediaByPath.get(key) || { sourcePath: entry.sourcePath, notes: [] };
    current.notes.push(materialNote(entry, entry.originalName));
    mediaByPath.set(key, current);
  }
  const media = [...mediaByPath.values()].map((entry) => ({
    sourcePath: entry.sourcePath,
    note: [...new Set(entry.notes)].join("\n\n").slice(0, 2_000),
  }));
  if (media.length > 30) {
    throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_LIMIT", "同一任务的图片与视频素材超过原子任务允许的 30 个。");
  }
  const snapshot = entries.map((entry) => ({
    groupId: entry.groupId,
    requirementKey: entry.requirementKey,
    slotId: entry.slotId,
    sourcePath: entry.sourcePath,
    relativeSlotPath: entry.relativeSlotPath,
    originalName: entry.originalName,
    size: entry.size,
    modifiedMs: entry.modifiedMs,
    copyMode: entry.copyMode,
    description: entry.description,
  }));
  return { materialState, entries, media, snapshot, snapshotHash: hashJson(snapshot) };
}

function collectJobMaterialsSync(options, renderJob) {
  const materialState = readJsonSync(options.materialPath);
  if (!materialState || materialState.schemaVersion !== 1) {
    throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_STATE", "当前 Unit 缺少有效的素材需求.json，不能建立制作任务。");
  }
  if (String(materialState.projectId || "") !== options.projectId || String(materialState.unitId || "") !== options.unitId) {
    throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_STATE", "素材需求.json 不属于当前项目与 Unit。");
  }
  const groupRequirements = (Array.isArray(materialState.requirements) ? materialState.requirements : [])
    .filter((entry) => entry?.active !== false && String(entry?.groupId || "") === renderJob.groupId);
  const waiting = groupRequirements.filter((entry) => entry?.status !== "provided");
  if (waiting.length) {
    throw codedError(
      "ERR_UNIT_PRODUCTION_MATERIALS_NOT_READY",
      `组合 ${renderJob.groupId} 仍有 ${waiting.length} 项刚需素材未满足。`,
      { waitingRequirements: waiting.map((entry) => ({ groupId: entry.groupId, slotId: entry.slotId })) },
    );
  }
  const entries = [];
  let auxiliaryTotalBytes = 0;
  for (const requirement of groupRequirements.filter((entry) => entry?.status === "provided")) {
    const slotRoot = path.resolve(String(requirement.slotRoot || ""));
    if (!isInside(options.unitRoot, slotRoot)) {
      throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材槽位越出当前 Unit：${requirement.slotId || slotRoot}`);
    }
    let slotStat;
    try { slotStat = fs.lstatSync(slotRoot); } catch { slotStat = null; }
    if (!slotStat?.isDirectory() || slotStat.isSymbolicLink()) {
      throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材槽位不是普通文件夹：${requirement.slotId || slotRoot}`);
    }
    const files = Array.isArray(requirement.files) ? requirement.files : [];
    if (!files.length) {
      throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_STATE", `已满足的素材槽位没有文件：${requirement.slotId}`);
    }
    for (const file of files) {
      const relativeName = String(file?.name || "").replace(/\\/g, "/");
      const parts = relativeName.split("/").filter(Boolean);
      if (!parts.length || path.isAbsolute(relativeName) || parts.some((part) => part === "." || part === ".." || part.includes("\0"))) {
        throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材清单含不安全文件名：${relativeName}`);
      }
      const sourcePath = path.resolve(slotRoot, ...parts);
      if (!isInside(slotRoot, sourcePath)) {
        throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材文件越出槽位：${relativeName}`);
      }
      let stat;
      try { stat = fs.lstatSync(sourcePath); } catch { stat = null; }
      if (!stat?.isFile() || stat.isSymbolicLink() || stat.size <= 0) {
        throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材文件不是有效普通文件：${sourcePath}`);
      }
      const realSlot = fs.realpathSync(slotRoot);
      const realFile = fs.realpathSync(sourcePath);
      if (!isInside(realSlot, realFile)) {
        throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", `素材文件真实路径越出槽位：${sourcePath}`);
      }
      const extension = path.extname(sourcePath).toLowerCase();
      const copyMode = MEDIA_EXTENSIONS.has(extension)
        ? "atomic-user-media"
        : SAFE_AUXILIARY_EXTENSIONS.has(extension)
          ? "unit-auxiliary"
          : "metadata-only";
      if (copyMode === "unit-auxiliary") {
        if (stat.size > MAX_AUXILIARY_FILE_BYTES) {
          throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_LIMIT", `辅助素材文件过大：${sourcePath}`);
        }
        auxiliaryTotalBytes += stat.size;
        if (auxiliaryTotalBytes > MAX_AUXILIARY_TOTAL_BYTES) {
          throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_LIMIT", "同一任务的辅助素材总量超过 2 GB。");
        }
      }
      entries.push({
        groupId: renderJob.groupId,
        unitId: options.unitId,
        requirementKey: String(requirement.requirementKey || ""),
        slotId: String(requirement.slotId || ""),
        description: String(requirement.description || ""),
        reason: String(requirement.reason || ""),
        minimumRequirements: String(requirement.minimumRequirements || ""),
        sourceText: String(requirement.sourceText || ""),
        sourceStart: Number.isInteger(requirement.sourceStart) ? requirement.sourceStart : null,
        sourceEnd: Number.isInteger(requirement.sourceEnd) ? requirement.sourceEnd : null,
        usage: String(requirement.usage || ""),
        timelineHint: String(requirement.timelineHint || ""),
        validationEvidence: String(requirement.validationEvidence || ""),
        sourcePath,
        originalName: path.basename(sourcePath),
        relativeSlotPath: relativeName,
        extension,
        size: stat.size,
        modifiedMs: Math.trunc(stat.mtimeMs),
        copyMode,
      });
    }
  }
  if (entries.length > MAX_MATERIAL_FILES_PER_JOB) {
    throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_LIMIT", `组合 ${renderJob.groupId} 的素材文件超过 ${MAX_MATERIAL_FILES_PER_JOB} 个。`);
  }
  const mediaByPath = new Map();
  for (const entry of entries.filter((item) => item.copyMode === "atomic-user-media")) {
    const key = resolvedPathKey(entry.sourcePath);
    const current = mediaByPath.get(key) || { sourcePath: entry.sourcePath, notes: [] };
    current.notes.push(materialNote(entry, entry.originalName));
    mediaByPath.set(key, current);
  }
  const media = [...mediaByPath.values()].map((entry) => ({
    sourcePath: entry.sourcePath,
    note: [...new Set(entry.notes)].join("\n\n").slice(0, 2_000),
  }));
  if (media.length > 30) {
    throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_LIMIT", "同一任务的图片与视频素材超过原子任务允许的 30 个。");
  }
  const snapshot = entries.map((entry) => ({
    groupId: entry.groupId,
    requirementKey: entry.requirementKey,
    slotId: entry.slotId,
    sourcePath: entry.sourcePath,
    relativeSlotPath: entry.relativeSlotPath,
    originalName: entry.originalName,
    size: entry.size,
    modifiedMs: entry.modifiedMs,
    copyMode: entry.copyMode,
    description: entry.description,
  }));
  return { materialState, entries, media, snapshot, snapshotHash: hashJson(snapshot) };
}

function buildTaskMetadata(options, binding, renderJob, owned, ownerInfo, materials, jobRoot) {
  const canvas = options.collaborationCanvasSnapshot;
  return {
    schemaVersion: UNIT_PRODUCTION_OWNER_SCHEMA_VERSION,
    ownerType: "unit-render-job",
    projectId: options.projectId,
    unitId: options.unitId,
    renderJobId: renderJob.renderJobId,
    groupId: renderJob.groupId,
    bindingHash: binding.bindingHash,
    narrationSha256: binding.narrationSha256,
    sourceTextSha256: sha256Text(owned.sourceText),
    ownerHash: ownerInfo.ownerHash,
    owner: ownerInfo.owner,
    materialSnapshotHash: materials.snapshotHash,
    materials: materials.snapshot,
    collaborationCanvasIdentityHash: canvas.identityHash,
    collaborationCanvasSourceSha256: canvas.canvasSourceSha256,
    collaborationCanvasSnapshotSha256: canvas.portableCanvasSha256,
    collaborationCanvasPath: path.join(jobRoot, UNIT_COLLABORATION_CANVAS_FILENAME),
    collaborationCanvasAttachmentManifestPath: path.join(jobRoot, UNIT_COLLABORATION_CANVAS_MANIFEST_FILENAME),
    collaborationCanvasAttachments: canvas.attachments.map((entry) => ({
      nodeId: entry.nodeId,
      originalFile: entry.originalFile,
      storedRelativePath: entry.storedRelativePath,
      size: entry.size,
      sha256: entry.sha256,
    })),
    unitRoot: options.unitRoot,
    bindingPath: options.bindingPath,
    fullUnitNarrationPath: path.join(jobRoot, UNIT_FULL_NARRATION_FILENAME),
    unitOwnerPath: path.join(jobRoot, UNIT_OWNER_FILENAME),
    unitMaterialNotePath: path.join(jobRoot, UNIT_MATERIAL_NOTE_FILENAME),
  };
}

function productionVersionHash(binding, ownerInfo, materials, collaborationCanvasSnapshot) {
  // Owner metadata schema is deliberately not part of the persisted task
  // identity. Schema upgrades migrate the same v-<hash>/renderJob directory
  // in place so its Thread, outputs and chat never disappear from snapshots.
  return hashJson({
    bindingHash: binding.bindingHash,
    ownerHash: ownerInfo.ownerHash,
    materialSnapshotHash: materials.snapshotHash,
    collaborationCanvasIdentityHash: collaborationCanvasSnapshot.identityHash,
  });
}

function versionedJobRoot(options, binding, renderJob, ownerInfo, materials) {
  const versionHash = productionVersionHash(binding, ownerInfo, materials, options.collaborationCanvasSnapshot);
  return {
    versionHash,
    versionRoot: path.join(options.productionRoot, `v-${versionHash}`),
    jobRoot: path.join(options.productionRoot, `v-${versionHash}`, renderJob.renderJobId),
  };
}

function assertOwnerMatches(job, expected, owned, renderJob, { allowLegacyOwnerSchema = false } = {}) {
  const metadata = job?.taskMetadata;
  const fail = (field) => {
    throw codedError(
      "ERR_UNIT_PRODUCTION_OWNER_MISMATCH",
      `已有任务 ${renderJob.renderJobId} 的 ${field} 与当前绑定或文字归属不一致；为避免串用旧任务，已拒绝继续。`,
      { renderJobId: renderJob.renderJobId, field },
    );
  };
  if (job?.kind !== "unit-render-job") fail("kind");
  const currentOwnerSchema = Number(metadata?.schemaVersion || 0);
  const legacyOwnerSchema = allowLegacyOwnerSchema
    && currentOwnerSchema === 1
    && Number(expected.schemaVersion || 0) === UNIT_PRODUCTION_OWNER_SCHEMA_VERSION;
  if (!legacyOwnerSchema && String(metadata?.schemaVersion || "") !== String(expected.schemaVersion || "")) {
    fail("schemaVersion");
  }
  for (const key of [
    "projectId", "unitId", "renderJobId", "groupId", "bindingHash", "narrationSha256",
    "sourceTextSha256", "ownerHash", "materialSnapshotHash", "collaborationCanvasIdentityHash",
    "collaborationCanvasSourceSha256", "collaborationCanvasSnapshotSha256",
  ]) {
    if (String(metadata?.[key] || "") !== String(expected[key] || "")) fail(key);
  }
  if (stableJson(metadata?.owner) !== stableJson(expected.owner)) fail("owner");
  if (stableJson(metadata?.materials) !== stableJson(expected.materials)) fail("materials");
  if (stableJson(metadata?.collaborationCanvasAttachments) !== stableJson(expected.collaborationCanvasAttachments)) fail("collaborationCanvasAttachments");
  if (job.sourceSha256 !== sha256Text(owned.sourceText)) fail("sourceSha256");
  if (job.skillId !== renderJob.primarySkill.id
    || resolvedPathKey(job.skillPath) !== resolvedPathKey(renderJob.primarySkill.skillRoot)
    || job.skillEntrySha256 !== renderJob.primarySkill.skillEntrySha256) fail("primarySkill");
  const currentSupports = Array.isArray(job.supportSkills) ? job.supportSkills : [];
  if (currentSupports.length !== renderJob.supportSkills.length) fail("supportSkills");
  for (let index = 0; index < renderJob.supportSkills.length; index += 1) {
    const actual = currentSupports[index];
    const expectedSkill = renderJob.supportSkills[index];
    if (actual?.id !== expectedSkill.id
      || resolvedPathKey(actual?.root) !== resolvedPathKey(expectedSkill.skillRoot)
      || actual?.skillEntrySha256 !== expectedSkill.skillEntrySha256) fail(`supportSkills[${index}]`);
  }
  const persistedOwner = readJsonSync(path.join(job.projectRoot, UNIT_OWNER_FILENAME));
  if (!persistedOwner || persistedOwner.ownerHash !== expected.ownerHash
    || stableJson(persistedOwner.owner) !== stableJson(expected.owner)) fail(UNIT_OWNER_FILENAME);
  const persistedNarration = normalizeText(fs.readFileSync(job.narrationPath, "utf8"));
  if (persistedNarration !== owned.sourceText) fail("原始文稿.md");
  const fullNarrationPath = String(metadata?.fullUnitNarrationPath || "");
  if (!legacyOwnerSchema) {
    if (!fullNarrationPath || !isInside(job.projectRoot, fullNarrationPath)) fail(UNIT_FULL_NARRATION_FILENAME);
    const persistedFullNarration = normalizeText(fs.readFileSync(fullNarrationPath, "utf8"));
    if (sha256Text(persistedFullNarration) !== expected.narrationSha256) fail(UNIT_FULL_NARRATION_FILENAME);
  }
  const collaborationCanvasPath = String(metadata?.collaborationCanvasPath || "");
  if (!collaborationCanvasPath || !isInside(job.projectRoot, collaborationCanvasPath)) fail(UNIT_COLLABORATION_CANVAS_FILENAME);
  const projectRealRoot = fs.realpathSync(job.projectRoot);
  const canvasStat = fs.lstatSync(collaborationCanvasPath);
  if (!canvasStat.isFile() || canvasStat.isSymbolicLink()
      || !isInside(projectRealRoot, fs.realpathSync(collaborationCanvasPath))) fail(UNIT_COLLABORATION_CANVAS_FILENAME);
  if (sha256OrdinaryFileSync(collaborationCanvasPath) !== expected.collaborationCanvasSnapshotSha256) fail(UNIT_COLLABORATION_CANVAS_FILENAME);
  for (const attachment of expected.collaborationCanvasAttachments) {
    const attachmentPath = path.resolve(job.projectRoot, ...attachment.storedRelativePath.split("/"));
    if (!isInside(job.projectRoot, attachmentPath)) fail("collaborationCanvasAttachments");
    const stat = fs.lstatSync(attachmentPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== attachment.size
        || !isInside(projectRealRoot, fs.realpathSync(attachmentPath))
        || sha256OrdinaryFileSync(attachmentPath) !== attachment.sha256) fail("collaborationCanvasAttachments");
  }
  const taskText = fs.readFileSync(job.taskPath || path.join(job.projectRoot, "任务说明.md"), "utf8");
  if (!taskText.includes(UNIT_TASK_ADDENDUM_MARKER) || !taskText.includes(expected.ownerHash)) fail("任务说明.md");
  return { legacyOwnerSchema };
}

function frozenCanvasExpectedMetadata(expected, persisted) {
  return {
    ...expected,
    collaborationCanvasIdentityHash: persisted?.collaborationCanvasIdentityHash || "",
    collaborationCanvasSourceSha256: persisted?.collaborationCanvasSourceSha256 || "",
    collaborationCanvasSnapshotSha256: persisted?.collaborationCanvasSnapshotSha256 || "",
    collaborationCanvasAttachments: Array.isArray(persisted?.collaborationCanvasAttachments)
      ? persisted.collaborationCanvasAttachments
      : [],
    collaborationCanvasPath: persisted?.collaborationCanvasPath || expected.collaborationCanvasPath,
    collaborationCanvasAttachmentManifestPath: persisted?.collaborationCanvasAttachmentManifestPath
      || expected.collaborationCanvasAttachmentManifestPath,
  };
}

function persistedTaskInstanceId(jobRoot) {
  const versionName = path.basename(path.dirname(path.resolve(jobRoot)));
  const matched = /^v-([a-f0-9]{64})$/.exec(versionName);
  return matched?.[1] || "";
}

function managedCanvasSnapshot(options) {
  const indexedHash = String(options.collaborationCanvasSnapshot?.index?.canvasSha256 || "");
  const sourceHash = String(options.collaborationCanvasSnapshot?.canvasSourceSha256 || "");
  return /^[a-f0-9]{64}$/.test(indexedHash) && indexedHash === sourceHash;
}

function allowsFrozenCanvasRecovery(options, status) {
  return managedCanvasSnapshot(options) && RESTORABLE_PERSISTED_STATUSES.has(String(status || "").toLowerCase());
}

function restorableVersionRootsSync(options, renderJobId) {
  let versions = [];
  try { versions = fs.readdirSync(options.productionRoot, { withFileTypes: true }); } catch { return []; }
  const roots = [];
  for (const version of versions) {
    if (!version.isDirectory() || !/^v-[a-f0-9]{64}$/.test(version.name)) continue;
    const versionRoot = path.join(options.productionRoot, version.name);
    let versionStat;
    try { versionStat = fs.lstatSync(versionRoot); } catch { continue; }
    if (!versionStat.isDirectory() || versionStat.isSymbolicLink()) continue;
    const jobRoot = path.join(versionRoot, renderJobId);
    let jobStat;
    try { jobStat = fs.lstatSync(jobRoot); } catch { continue; }
    if (!jobStat.isDirectory() || jobStat.isSymbolicLink()) continue;
    roots.push({ jobRoot, modifiedMs: jobStat.mtimeMs });
  }
  return roots.sort((left, right) => right.modifiedMs - left.modifiedMs);
}

function restorableSnapshotJobSync(options, binding, renderJob, owned, ownerInfo, materials) {
  if (!managedCanvasSnapshot(options)) return null;
  for (const candidate of restorableVersionRootsSync(options, renderJob.renderJobId)) {
    try {
      const manifest = readJsonSync(path.join(candidate.jobRoot, "项目.json"));
      const state = readJsonSync(path.join(candidate.jobRoot, "任务状态.json"));
      const status = String(state?.status || "").toLowerCase();
      if (!manifest || !state || !RESTORABLE_PERSISTED_STATUSES.has(status)) continue;
      const expected = buildTaskMetadata(options, binding, renderJob, owned, ownerInfo, materials, candidate.jobRoot);
      const frozenExpected = frozenCanvasExpectedMetadata(expected, manifest.taskMetadata);
      const job = {
        ...manifest,
        state,
        projectRoot: candidate.jobRoot,
        narrationPath: path.join(candidate.jobRoot, "原始文稿.md"),
        taskPath: path.join(candidate.jobRoot, "任务说明.md"),
      };
      assertOwnerMatches(job, frozenExpected, owned, renderJob, { allowLegacyOwnerSchema: true });
      return { jobRoot: candidate.jobRoot, manifest, state, taskInstanceId: persistedTaskInstanceId(candidate.jobRoot) };
    } catch {
      // 只有正文、技能、素材和冻结归属均匹配的任务才允许恢复。
    }
  }
  return null;
}

async function restorableProductionJob(options, narration, binding, renderJob, owned, ownerInfo, materials) {
  if (!managedCanvasSnapshot(options)) return null;
  for (const candidate of restorableVersionRootsSync(options, renderJob.renderJobId)) {
    try {
      let job = await loadAtomicJobFromRoot(options.workspaceRoot, candidate.jobRoot);
      const status = String(job.state?.status || "").toLowerCase();
      if (!RESTORABLE_PERSISTED_STATUSES.has(status)) continue;
      const expected = buildTaskMetadata(options, binding, renderJob, owned, ownerInfo, materials, candidate.jobRoot);
      const frozenExpected = frozenCanvasExpectedMetadata(expected, job.taskMetadata);
      job = await migrateLegacyOwnerSchema({
        options,
        narration,
        job,
        expectedMetadata: frozenExpected,
        owned,
        renderJob,
        ownerInfo,
      });
      assertOwnerMatches(job, frozenExpected, owned, renderJob);
      return { job, taskInstanceId: persistedTaskInstanceId(candidate.jobRoot) };
    } catch {
      // 不完整或真实输入已经变化的历史任务保持隔离，不得误接回当前 Unit。
    }
  }
  return null;
}

function renderUnitTaskAddendum(options, renderJob, owned, ownerInfo, jobRoot) {
  const free = renderJob.primarySkill.id === FREE_UNIT_ID;
  const lines = [
    UNIT_TASK_ADDENDUM_MARKER,
    "## Unit 程序绑定与局部应用范围",
    "",
    `- 项目 / Unit：\`${options.projectId}\` / \`${options.unitId}\``,
    `- renderJob / group：\`${renderJob.renderJobId}\` / \`${renderJob.groupId}\``,
    `- 绑定哈希：\`${ownerInfo.owner.bindingHash}\``,
    `- 归属哈希：\`${ownerInfo.ownerHash}\``,
    `- 完整归属程序：\`${path.join(jobRoot, UNIT_OWNER_FILENAME)}\``,
    `- 完整 Unit 上下文（只读理解）：\`${path.join(jobRoot, UNIT_FULL_NARRATION_FILENAME)}\``,
    `- 本任务素材用途：\`${path.join(jobRoot, UNIT_MATERIAL_NOTE_FILENAME)}\``,
    `- 用户与智能体共建画布：\`${path.join(jobRoot, UNIT_COLLABORATION_CANVAS_FILENAME)}\``,
    `- 共建画布附件清单：\`${path.join(jobRoot, UNIT_COLLABORATION_CANVAS_MANIFEST_FILENAME)}\``,
    "- 有效的口播逐字对齐由工作台自动提供，按任务中给出的局部时间核对画面和动作。",
    "",
    "共建画布是用户可修改的本轮创作路径。必须逐节点、逐连线读取其中与本任务文字和技能相关的内容；用户补充的明确创作意图优先于系统草案，但不得越过当前 Unit、程序级技能绑定、素材门禁或技能规则。Canvas 坐标、尺寸和颜色只负责排版，不得被猜成时间线。",
    free ? "从文稿、画布和附件直接确定原创镜头与时间安排。画布初始占位提示不属于用户的创作要求。"
      : "画布初始占位提示不是用户要求。开始制作前必须已有当前输入对应的已确认动画方案；确认后按该方案、原文与所选技能制作。右侧新修改继续复用原制作 Thread。",
    "",
    "### 本任务唯一拥有的原文",
    "",
  ];
  for (const segment of owned.segments) {
    lines.push(
      `- \`${segment.segmentId}\` · 原 Unit JS 范围 ${segment.start}-${segment.end}`,
      "",
      `> ${segment.text.replace(/\n/g, "\n> ")}`,
      "",
    );
  }
  lines.push("### 小原子技能局部边界", "");
  if (!renderJob.supportSkills.length) {
    lines.push("本任务没有叠加小原子技能。", "");
  } else {
    for (const skill of renderJob.supportSkills) {
      lines.push(`- ${skill.title}（\`${skill.id}\`）只能用于：`);
      for (const application of skill.applications) {
        lines.push(`  - \`${application.segmentId}\` · 原 Unit JS 范围 ${application.start}-${application.end} · “${application.text.replace(/\s+/g, " ") }”`);
      }
      lines.push("");
    }
  }
  lines.push("小原子技能只允许在以上文字范围内局部增色；不得扩展到本任务其他文字，更不得替代唯一主模板。", "");
  return `${lines.join("\n")}\n`;
}

function replaceUnitTaskAddendum(taskText, addendum) {
  const source = String(taskText || "");
  const markerIndex = source.indexOf(UNIT_TASK_ADDENDUM_MARKER);
  const base = (markerIndex >= 0 ? source.slice(0, markerIndex) : source).trimEnd();
  return `${base}\n\n${String(addendum || "").trimStart()}`;
}

async function migrateLegacyOwnerSchema({
  options,
  narration,
  job,
  expectedMetadata,
  owned,
  renderJob,
  ownerInfo,
}) {
  const compatibility = assertOwnerMatches(job, expectedMetadata, owned, renderJob, {
    allowLegacyOwnerSchema: true,
  });
  if (!compatibility.legacyOwnerSchema) return job;

  const manifestPath = path.join(job.projectRoot, "项目.json");
  const ownerPath = path.join(job.projectRoot, UNIT_OWNER_FILENAME);
  const fullNarrationPath = path.join(job.projectRoot, UNIT_FULL_NARRATION_FILENAME);
  const taskPath = job.taskPath || path.join(job.projectRoot, "任务说明.md");
  const [manifest, previousOwner, taskText] = await Promise.all([
    readJson(manifestPath),
    readJson(ownerPath),
    fsp.readFile(taskPath, "utf8"),
  ]);
  if (!manifest || Number(manifest.taskMetadata?.schemaVersion || 0) !== 1) {
    throw codedError(
      "ERR_UNIT_PRODUCTION_OWNER_MISMATCH",
      `旧任务 ${renderJob.renderJobId} 的归属 schema 无法安全迁移。`,
      { renderJobId: renderJob.renderJobId, field: "schemaVersion" },
    );
  }

  const nextTaskText = replaceUnitTaskAddendum(
    taskText,
    renderUnitTaskAddendum(options, renderJob, owned, ownerInfo, job.projectRoot),
  );
  // Write the manifest last. If the process is interrupted, schemaVersion=1
  // remains the retry signal and the already-written files are safe to replace.
  await atomicWriteFile(fullNarrationPath, `${narration}\n`);
  await atomicWriteJson(ownerPath, {
    schemaVersion: UNIT_PRODUCTION_OWNER_SCHEMA_VERSION,
    ownerHash: ownerInfo.ownerHash,
    owner: ownerInfo.owner,
    bindingPath: options.bindingPath,
    createdAt: previousOwner?.createdAt || job.createdAt || new Date().toISOString(),
  });
  await atomicWriteFile(taskPath, nextTaskText);
  await atomicWriteJson(manifestPath, {
    ...manifest,
    taskMetadata: expectedMetadata,
  });

  const migrated = await loadAtomicJobFromRoot(options.workspaceRoot, job.projectRoot);
  assertOwnerMatches(migrated, expectedMetadata, owned, renderJob);
  return migrated;
}

function renderMaterialNote(options, renderJob, materials) {
  const lines = [
    "# Unit 素材用途",
    "",
    `- 项目：\`${options.projectId}\``,
    `- Unit：\`${options.unitId}\``,
    `- 制作任务：\`${renderJob.renderJobId}\``,
    `- 唯一服务组合：\`${renderJob.groupId}\``,
    "",
    "> 本文件只登记当前 renderJob 自己 groupId 下、且已经通过素材预检的文件。不得读取其他组合的素材来替代。",
    "",
  ];
  if (!materials.entries.length) {
    lines.push("当前组合没有必须由用户提供的刚需素材。", "");
  } else {
    materials.entries.forEach((entry, index) => {
      lines.push(
        `## 素材 ${index + 1}：${entry.originalName}`,
        "",
        `- 槽位：\`${entry.slotId}\``,
        `- 来源：\`${entry.sourcePath}\``,
        `- 处理：${entry.copyMode === "atomic-user-media" ? "已复制到原子任务用户素材目录" : entry.copyMode === "unit-auxiliary" ? "已复制到 Unit 刚需素材目录" : "仅在任务元数据登记，未复制不安全格式"}`,
        `- 用途：${entry.description || "按槽位说明使用"}`,
        "",
      );
    });
  }
  return `${lines.join("\n")}\n`;
}

async function copyAuxiliaryMaterials(jobRoot, materials) {
  const entries = materials.entries.filter((entry) => entry.copyMode === "unit-auxiliary");
  if (!entries.length) return [];
  const targetRoot = path.join(jobRoot, "素材", UNIT_AUXILIARY_MATERIAL_DIRECTORY);
  await fsp.mkdir(targetRoot, { recursive: true });
  const copied = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const extension = path.extname(entry.originalName).toLowerCase();
    const stem = safeName(path.basename(entry.originalName, extension), `素材_${index + 1}`);
    const target = path.join(targetRoot, `${String(index + 1).padStart(3, "0")}_${safeName(entry.slotId, "slot")}_${stem}${extension}`);
    if (!isInside(targetRoot, target)) throw codedError("ERR_UNIT_PRODUCTION_MATERIAL_PATH", "辅助素材目标路径越界。");
    await fsp.copyFile(entry.sourcePath, target, fs.constants.COPYFILE_EXCL);
    copied.push({ sourcePath: entry.sourcePath, path: target, relativePath: toPosix(path.relative(jobRoot, target)) });
  }
  return copied;
}

async function copyCollaborationCanvasSnapshotUnlocked(jobRoot, snapshot) {
  const canvasPath = path.join(jobRoot, UNIT_COLLABORATION_CANVAS_FILENAME);
  const manifestPath = path.join(jobRoot, UNIT_COLLABORATION_CANVAS_MANIFEST_FILENAME);
  const existingManifest = readJsonSync(path.join(jobRoot, "项目.json"));
  const frozenHash = existingManifest?.taskMetadata?.collaborationCanvasSnapshotSha256;
  if (frozenHash && frozenHash !== sha256Text(snapshot.portableCanvasText)) {
    throw codedError("ERR_UNIT_PRODUCTION_CANVAS_CHANGED", "已有任务的画布快照已经冻结，请为新的画布内容建立新版本，不能覆盖原任务。");
  }
  const attachmentRoot = path.resolve(jobRoot, ...UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR.split("/"));
  if (!isInside(jobRoot, attachmentRoot)) throw codedError("ERR_UNIT_PRODUCTION_CANVAS_PATH", "共建画布附件目录越出任务工程。");
  if (snapshot.attachments.length) await fsp.mkdir(attachmentRoot, { recursive: true });
  if (snapshot.attachments.length) await assertOrdinaryDirectoryInside(jobRoot, attachmentRoot, "共建画布附件目录");
  for (const attachment of snapshot.attachments) {
    const target = path.resolve(jobRoot, ...attachment.storedRelativePath.split("/"));
    if (!isInside(attachmentRoot, target)) throw codedError("ERR_UNIT_PRODUCTION_CANVAS_PATH", "共建画布附件目标越界。");
    try {
      await fsp.copyFile(attachment.sourcePath, target, fs.constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const existing = await fsp.lstat(target);
      if (!existing.isFile() || existing.isSymbolicLink()) throw codedError("ERR_UNIT_PRODUCTION_CANVAS_PATH", "已有画布附件不是普通文件。");
    }
    const copiedHash = await sha256File(target);
    if (copiedHash !== attachment.sha256) throw codedError("ERR_UNIT_PRODUCTION_CANVAS_CHANGED", `画布附件“${path.basename(attachment.originalFile)}”与当前确认的素材内容不同，请重新同步素材后继续。`);
  }
  await Promise.all([
    atomicWriteFile(canvasPath, snapshot.portableCanvasText),
    atomicWriteJson(manifestPath, {
      schemaVersion: 1,
      sourcePath: snapshot.canvasPath,
      sourceSha256: snapshot.canvasSourceSha256,
      identityHash: snapshot.identityHash,
      snapshotSha256: snapshot.portableCanvasSha256,
      attachments: snapshot.attachments.map((entry) => ({
        nodeId: entry.nodeId,
        originalFile: entry.originalFile,
        storedRelativePath: entry.storedRelativePath,
        size: entry.size,
        sha256: entry.sha256,
      })),
    }),
  ]);
  return { canvasPath, manifestPath };
}

async function copyCollaborationCanvasSnapshot(jobRoot, snapshot) {
  const lockKey = `canvas:${resolvedPathKey(jobRoot)}`;
  const previous = preparationLocks.get(lockKey) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => copyCollaborationCanvasSnapshotUnlocked(jobRoot, snapshot));
  preparationLocks.set(lockKey, current);
  try {
    return await current;
  } finally {
    if (preparationLocks.get(lockKey) === current) preparationLocks.delete(lockKey);
  }
}

async function verifyAllSkills(options, binding) {
  const result = new Map();
  for (const renderJob of binding.renderJobs) {
    assertRenderJobId(renderJob.renderJobId);
    const primary = await verifySkillDescriptor(options, renderJob.primarySkill, "primary", `${renderJob.renderJobId} 主模板`);
    result.set(`${renderJob.renderJobId}:primary`, primary);
    for (let index = 0; index < renderJob.supportSkills.length; index += 1) {
      const support = await verifySkillDescriptor(options, renderJob.supportSkills[index], "support", `${renderJob.renderJobId} 小原子技能 ${index + 1}`);
      result.set(`${renderJob.renderJobId}:support:${index}`, support);
    }
  }
  return result;
}

async function prepareUnitProductionJobsUnlocked(rawOptions = {}) {
  const options = normalizeOptions(rawOptions);
  await ensureSafeUnit(options);
  options.collaborationCanvasSnapshot = await loadUnitCollaborationCanvasSnapshot({
    workspaceRoot: options.workspaceRoot,
    unitRoot: options.unitRoot,
  });
  const narration = await readNarration(options);
  const binding = await loadBinding(options, narration);
  await verifyAllSkills(options, binding);

  const prepared = [];
  const blockedJobs = [];
  for (const renderJob of binding.renderJobs) {
    const renderJobId = assertRenderJobId(renderJob.renderJobId);
    const owned = ownershipForJob(binding, renderJobId);
    const ownerInfo = buildOwner(binding, renderJob, owned);
    let materials;
    try {
      materials = await collectJobMaterials(options, renderJob);
    } catch (error) {
      if (error?.code !== "ERR_UNIT_PRODUCTION_MATERIALS_NOT_READY") throw error;
      blockedJobs.push({
        renderJobId,
        groupId: renderJob.groupId,
        code: error.code,
        message: error.message,
        waitingRequirements: error.waitingRequirements || [],
      });
      continue;
    }
    const version = versionedJobRoot(options, binding, renderJob, ownerInfo, materials);
    if (!isInside(options.productionRoot, version.versionRoot)
        || path.dirname(version.versionRoot) !== options.productionRoot
        || path.dirname(version.jobRoot) !== version.versionRoot
        || path.basename(version.jobRoot) !== renderJobId) {
      throw codedError("ERR_UNIT_PRODUCTION_PATH", `任务目录越出当前 Unit：${renderJobId}`);
    }
    let jobRoot = version.jobRoot;
    let taskMetadata = buildTaskMetadata(options, binding, renderJob, owned, ownerInfo, materials, jobRoot);
    const existingStat = await fsp.lstat(jobRoot).catch(() => null);
    const archived = !existingStat && archivedUnitSnapshot(options, renderJob, ownerInfo, materials);
    if (archived) {
      prepared.push({ ...loadArchivedUnitJob(options.workspaceRoot, archived.projectRoot),
        renderJobId, groupId: renderJob.groupId, versionHash: archived.taskInstanceId,
        taskInstanceId: archived.taskInstanceId, reused: true });
      continue;
    }
    if (existingStat) {
      if (!existingStat.isDirectory() || existingStat.isSymbolicLink()) {
        throw codedError("ERR_UNIT_PRODUCTION_OWNER_MISMATCH", `已有任务路径不是普通文件夹：${jobRoot}`);
      }
      const loadedExisting = await loadAtomicJobFromRoot(options.workspaceRoot, jobRoot);
      const existingStatus = String(loadedExisting.state?.status || "").toLowerCase();
      const compatibleTaskMetadata = allowsFrozenCanvasRecovery(options, existingStatus)
        ? frozenCanvasExpectedMetadata(taskMetadata, loadedExisting.taskMetadata)
        : taskMetadata;
      const existing = await migrateLegacyOwnerSchema({
        options,
        narration,
        job: loadedExisting,
        expectedMetadata: compatibleTaskMetadata,
        owned,
        renderJob,
        ownerInfo,
      });
      assertOwnerMatches(existing, compatibleTaskMetadata, owned, renderJob);
      prepared.push({ ...existing, renderJobId, groupId: renderJob.groupId, versionHash: version.versionHash, taskInstanceId: version.versionHash, reused: true });
      continue;
    }

    // 写作助手或成果归档可能在任务启动后维护源 Canvas。只要正文、技能、
    // 素材和归属没有变化，就继续使用磁盘上的制作现场，而不是建立空白任务。
    const restorable = await restorableProductionJob(options, narration, binding, renderJob, owned, ownerInfo, materials);
    if (restorable) {
      prepared.push({
        ...restorable.job,
        renderJobId,
        groupId: renderJob.groupId,
        versionHash: restorable.taskInstanceId,
        taskInstanceId: restorable.taskInstanceId,
        reused: true,
        restored: true,
      });
      continue;
    }

    // 兼容升级前的“制作任务/r001”目录：只有完整归属、素材和技能都与当前任务一致时才复用。
    const legacyRoot = path.join(options.productionRoot, renderJobId);
    const legacyStat = await fsp.lstat(legacyRoot).catch(() => null);
    if (legacyStat?.isDirectory() && !legacyStat.isSymbolicLink()) {
      try {
        const legacyMetadata = buildTaskMetadata(options, binding, renderJob, owned, ownerInfo, materials, legacyRoot);
        const legacy = await migrateLegacyOwnerSchema({
          options,
          narration,
          job: await loadAtomicJobFromRoot(options.workspaceRoot, legacyRoot),
          expectedMetadata: legacyMetadata,
          owned,
          renderJob,
          ownerInfo,
        });
        assertOwnerMatches(legacy, legacyMetadata, owned, renderJob);
        prepared.push({ ...legacy, renderJobId, groupId: renderJob.groupId, versionHash: "legacy", taskInstanceId: version.versionHash, reused: true });
        continue;
      } catch (error) {
        if (error?.code !== "ERR_UNIT_PRODUCTION_OWNER_MISMATCH") {
          // 损坏或不完整的旧任务也必须保留现场；新版本会在隔离目录中创建。
        }
      }
    }

    let created;
    try {
      const versionStat = await fsp.lstat(version.versionRoot).catch(() => null);
      if (!versionStat) await fsp.mkdir(version.versionRoot);
      await assertOrdinaryDirectoryInside(options.productionRoot, version.versionRoot, "Unit 制作任务版本目录");
      created = await createAtomicJob({
        workspaceRoot: options.workspaceRoot,
        targetRoot: jobRoot,
        kind: "unit-render-job",
        taskMetadata,
        sourceText: owned.sourceText,
        projectName: `${options.unitId} ${renderJobId} ${renderJob.primarySkill.title}`,
        skill: atomicSkillInput(renderJob.primarySkill),
        supportSkills: renderJob.supportSkills.map(atomicSkillInput),
        modelId: rawOptions.modelId,
        reasoningEffort: rawOptions.reasoningEffort,
        serviceTier: rawOptions.serviceTier,
        userMaterials: materials.media,
      });
      const copiedAuxiliary = await copyAuxiliaryMaterials(jobRoot, materials);
      const copiedCollaborationCanvas = await copyCollaborationCanvasSnapshot(jobRoot, options.collaborationCanvasSnapshot);
      const taskPath = path.join(jobRoot, "任务说明.md");
      const originalTaskText = await fsp.readFile(taskPath, "utf8");
      await Promise.all([
        atomicWriteJson(path.join(jobRoot, UNIT_OWNER_FILENAME), {
          schemaVersion: UNIT_PRODUCTION_OWNER_SCHEMA_VERSION,
          ownerHash: ownerInfo.ownerHash,
          owner: ownerInfo.owner,
          bindingPath: options.bindingPath,
          createdAt: created.createdAt,
        }),
        atomicWriteFile(path.join(jobRoot, UNIT_FULL_NARRATION_FILENAME), `${narration}\n`),
        atomicWriteFile(path.join(jobRoot, UNIT_MATERIAL_NOTE_FILENAME), renderMaterialNote(options, renderJob, materials)),
        atomicWriteFile(taskPath, `${originalTaskText.trimEnd()}\n\n${renderUnitTaskAddendum(options, renderJob, owned, ownerInfo, jobRoot)}`),
        atomicWriteJson(path.join(jobRoot, "Unit素材归属.json"), {
          schemaVersion: 1,
          projectId: options.projectId,
          unitId: options.unitId,
          renderJobId,
          groupId: renderJob.groupId,
          materialSnapshotHash: materials.snapshotHash,
          materials: materials.snapshot,
          copiedAuxiliary,
          copiedCollaborationCanvas,
        }),
      ]);
      const loaded = await loadAtomicJobFromRoot(options.workspaceRoot, jobRoot);
      assertOwnerMatches(loaded, taskMetadata, owned, renderJob);
      prepared.push({ ...loaded, renderJobId, groupId: renderJob.groupId, versionHash: version.versionHash, taskInstanceId: version.versionHash, reused: false });
    } catch (error) {
      if (created) await fsp.rm(jobRoot, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }
  return {
    workspaceRoot: options.workspaceRoot,
    unitRoot: options.unitRoot,
    productionRoot: options.productionRoot,
    projectId: options.projectId,
    unitId: options.unitId,
    bindingHash: binding.bindingHash,
    jobs: prepared,
    blockedJobs,
    createdCount: prepared.filter((entry) => !entry.reused).length,
    reusedCount: prepared.filter((entry) => entry.reused).length,
  };
}

async function ensureUnitProductionJobs(options = {}) {
  const normalized = normalizeOptions(options);
  const lockKey = resolvedPathKey(normalized.unitRoot);
  const previous = preparationLocks.get(lockKey) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => prepareUnitProductionJobsUnlocked(options));
  preparationLocks.set(lockKey, current);
  try {
    return await current;
  } finally {
    if (preparationLocks.get(lockKey) === current) preparationLocks.delete(lockKey);
  }
}

function publicFileSync(filePath, stat, root) {
  return {
    name: path.basename(filePath),
    relativePath: toPosix(path.relative(root, filePath)),
    path: filePath,
    previewUrl: pathToFileURL(filePath).href,
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    extension: path.extname(filePath).toLowerCase(),
  };
}

function collectFilesSync(root, extensions, maxDepth = 10) {
  const allowed = new Set(extensions);
  const result = [];
  const visit = (folder, depth) => {
    if (depth > maxDepth) return;
    let folderStat;
    try { folderStat = fs.lstatSync(folder); } catch { return; }
    if (!folderStat.isDirectory() || folderStat.isSymbolicLink() || !isInside(root, folder)) return;
    let entries = [];
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const target = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(target, depth + 1);
      else if (entry.isFile() && allowed.has(path.extname(entry.name).toLowerCase())) {
        const stat = fs.statSync(target);
        if (stat.size > 0) result.push(publicFileSync(target, stat, root));
      }
    }
  };
  visit(root, 0);
  result.sort((left, right) => String(right.modifiedAt).localeCompare(String(left.modifiedAt)) || right.size - left.size);
  return result;
}

function readJsonLinesSync(filePath) {
  let content = "";
  try { content = fs.readFileSync(filePath, "utf8"); } catch { return []; }
  return content.split(/\r?\n/).map((line) => {
    try { return line.trim() ? JSON.parse(line) : null; } catch { return null; }
  }).filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry));
}

function mergeChatMessages(...sources) {
  const merged = new Map();
  for (const source of sources) {
    for (const message of Array.isArray(source) ? source : []) {
      if (!message || typeof message !== "object" || Array.isArray(message)) continue;
      const id = String(message.id || "").trim();
      const fallback = [message.role, message.content, message.createdAt, message.turnId].map((value) => String(value || "")).join("\u001f");
      const key = id ? `id:${id}` : `content:${fallback}`;
      merged.set(key, { ...(merged.get(key) || {}), ...message });
    }
  }
  return [...merged.values()].sort((left, right) => String(left.createdAt || "").localeCompare(String(right.createdAt || "")));
}

function bindingJobProjection(renderJob) {
  return {
    title: renderJob.primarySkill.title,
    primarySkillTitle: renderJob.primarySkill.title,
    primarySkill: {
      id: renderJob.primarySkill.id,
      title: renderJob.primarySkill.title,
      skillRoot: renderJob.primarySkill.skillRoot,
      relativeSkillRoot: renderJob.primarySkill.relativeSkillRoot,
    },
    supportSkillCount: renderJob.supportSkills.length,
    supportSkills: renderJob.supportSkills.map((skill) => ({
      id: skill.id,
      title: skill.title,
      skillRoot: skill.skillRoot,
      relativeSkillRoot: skill.relativeSkillRoot,
      applications: skill.applications.map((entry) => ({ ...entry })),
    })),
  };
}

function groupMaterialWaiting(materialState, groupId) {
  const waiting = (Array.isArray(materialState?.requirements) ? materialState.requirements : [])
    .filter((entry) => entry?.active !== false
      && String(entry?.groupId || "") === String(groupId || "")
      && entry?.status !== "provided");
  return {
    waiting,
    slotIds: [...new Set(waiting.map((entry) => String(entry?.slotId || "").trim()).filter(Boolean))],
  };
}

function missingJobSnapshot(renderJob, jobRoot, materialState = null) {
  const materialWaiting = groupMaterialWaiting(materialState, renderJob.groupId);
  const waiting = materialWaiting.waiting.length > 0;
  return {
    renderJobId: renderJob.renderJobId,
    groupId: renderJob.groupId,
    ...bindingJobProjection(renderJob),
    projectRoot: jobRoot,
    taskInstanceId: "",
    versionHash: "",
    exists: false,
    status: waiting ? "waiting_materials" : "not_created",
    phase: waiting ? "waiting_materials" : "prepared",
    message: waiting
      ? `这个独立任务还需补齐 ${materialWaiting.waiting.length} 项刚需素材${materialWaiting.slotIds.length ? `：${materialWaiting.slotIds.join("、")}` : ""}。`
      : "技能绑定已完成，尚未建立独立制作任务。",
    missingMaterialSlotIds: materialWaiting.slotIds,
    progress: 0,
    threadId: "",
    chatMessages: [],
    outputs: [],
    frames: [],
    error: "",
  };
}

function invalidJobSnapshot(renderJob, jobRoot, error, exists = true) {
  return {
    ...missingJobSnapshot(renderJob, jobRoot),
    exists,
    status: "invalid",
    phase: "invalid",
    message: error.message || String(error),
    error: error.message || String(error),
  };
}

function normalizeProgress(state, status) {
  const numeric = Number(state?.progress);
  if (Number.isFinite(numeric)) return Math.max(0, Math.min(100, Math.round(numeric)));
  if (COMPLETED_STATUSES.has(status)) return 100;
  if (REVIEW_STATUSES.has(status)) return 95;
  return 0;
}

function verifiedCandidateVideoPath(state, status) {
  if (!REVIEW_STATUSES.has(status) && !COMPLETED_STATUSES.has(status)) return "";
  return String(state?.reviewGate?.candidateVideoPath || state?.completion?.acceptedVideo?.path || "");
}

function aggregateSnapshot(base, jobs) {
  const runningCount = jobs.filter((job) => ACTIVE_STATUSES.has(job.status) || job.status === "running").length;
  const reviewCount = jobs.filter((job) => REVIEW_STATUSES.has(job.status)).length;
  const completedCount = jobs.filter((job) => COMPLETED_STATUSES.has(job.status)).length;
  const failedCount = jobs.filter((job) => FAILURE_STATUSES.has(job.status)).length;
  const waitingCount = jobs.filter((job) => WAITING_STATUSES.has(job.status)).length;
  const sceneReviewCount = jobs.filter(job => job.status === "awaiting_scene_review").length;
  const keyframeReviewCount = jobs.filter((job) => job.status === "awaiting_keyframe_review").length;
  const notCreatedCount = jobs.filter((job) => job.status === "not_created").length;
  let overallStatus = "prepared";
  if (!jobs.length) overallStatus = "unprepared";
  else if (runningCount) overallStatus = "running";
  else if (completedCount === jobs.length) overallStatus = "completed";
  else if (reviewCount > 0 && reviewCount + completedCount === jobs.length) overallStatus = "awaiting_user_review";
  else if (sceneReviewCount > 0) overallStatus = "awaiting_scene_review";
  else if (keyframeReviewCount > 0) overallStatus = "awaiting_keyframe_review";
  else if (notCreatedCount === jobs.length) overallStatus = "prepared";
  else if (failedCount === jobs.length) overallStatus = "failed";
  else if (waitingCount === jobs.length) overallStatus = "waiting";
  else overallStatus = "partial";
  const progress = jobs.length
    ? Math.round(jobs.reduce((sum, job) => sum + Number(job.progress || 0), 0) / jobs.length)
    : 0;
  const messageByStatus = {
    unprepared: "当前 Unit 尚未生成可执行的技能绑定。",
    prepared: `已准备 ${jobs.length} 个独立制作任务，等待开始。`,
    running: `${runningCount} 个制作任务正在并行运行。`,
    awaiting_user_review: `${reviewCount} 个候选视频正在等待验收。`,
    awaiting_scene_review: `${sceneReviewCount} 个单元动画可编辑。`,
    awaiting_keyframe_review: `${keyframeReviewCount} 个任务正在等待关键帧确认。`,
    completed: `${completedCount} 个制作任务已全部完成。`,
    failed: `${failedCount} 个制作任务均未完成，请查看各任务错误。`,
    waiting: `${waitingCount} 个制作任务正在等待外部条件恢复。`,
    partial: `任务结果不一致：${completedCount} 个完成，${reviewCount} 个待验收，${failedCount} 个失败。`,
  };
  const outputFiles = jobs.flatMap((job) => job.outputs.map((file) => ({ ...file, renderJobId: job.renderJobId, groupId: job.groupId })));
  const frameFiles = jobs.flatMap((job) => job.frames.map((file) => ({ ...file, renderJobId: job.renderJobId, groupId: job.groupId })));
  const chatMessages = jobs.flatMap((job) => job.chatMessages.map((message) => ({ ...message, renderJobId: job.renderJobId, groupId: job.groupId })));
  return {
    ...base,
    jobs,
    status: overallStatus,
    overallStatus,
    progress,
    message: messageByStatus[overallStatus],
    runningCount,
    reviewCount,
    completedCount,
    failedCount,
    waitingCount,
    outputFiles,
    outputs: outputFiles,
    frameFiles,
    chatMessages,
    chat: chatMessages,
  };
}

function readUnitProductionSnapshotSync(rawOptions = {}) {
  const options = normalizeOptions(rawOptions);
  let narration;
  let binding;
  try {
    options.collaborationCanvasSnapshot = loadUnitCollaborationCanvasSnapshotSync({
      workspaceRoot: options.workspaceRoot,
      unitRoot: options.unitRoot,
    });
    narration = readNarrationSync(options);
    binding = loadBindingSync(options, narration);
    for (const renderJob of binding.renderJobs) {
      assertRenderJobId(renderJob.renderJobId);
      verifySkillDescriptorSync(options, renderJob.primarySkill, "primary", `${renderJob.renderJobId} 主模板`);
      renderJob.supportSkills.forEach((skill, index) => verifySkillDescriptorSync(options, skill, "support", `${renderJob.renderJobId} 小原子技能 ${index + 1}`));
    }
  } catch (error) {
    if (error?.code === "ENOENT" && (!fs.existsSync(options.narrationPath) || !fs.existsSync(options.bindingPath))) {
      return aggregateSnapshot({
        workspaceRoot: options.workspaceRoot,
        projectId: options.projectId,
        unitId: options.unitId,
        unitRoot: options.unitRoot,
        productionRoot: options.productionRoot,
        bindingHash: "",
        bindingError: "",
      }, []);
    }
    return aggregateSnapshot({
      workspaceRoot: options.workspaceRoot,
      projectId: options.projectId,
      unitId: options.unitId,
      unitRoot: options.unitRoot,
      productionRoot: options.productionRoot,
      bindingHash: "",
      bindingError: error.message || String(error),
    }, []);
  }
  const materialState = readJsonSync(options.materialPath, null);
  const jobs = binding.renderJobs.map((renderJob) => {
    const pendingRoot = path.join(options.productionRoot, `v-${binding.bindingHash}`, renderJob.renderJobId);
    const owned = ownershipForJob(binding, renderJob.renderJobId);
    const ownerInfo = buildOwner(binding, renderJob, owned);
    let materials;
    try {
      materials = collectJobMaterialsSync(options, renderJob);
    } catch (error) {
      if (error?.code === "ERR_UNIT_PRODUCTION_MATERIALS_NOT_READY") {
        return missingJobSnapshot(renderJob, pendingRoot, materialState);
      }
      return invalidJobSnapshot(renderJob, pendingRoot, error, false);
    }
    const version = versionedJobRoot(options, binding, renderJob, ownerInfo, materials);
    let jobRoot = version.jobRoot;
    let stat;
    try { stat = fs.lstatSync(jobRoot); } catch { stat = null; }
    const archived = !stat && archivedUnitSnapshot(options, renderJob, ownerInfo, materials);
    if (archived) return { ...bindingJobProjection(renderJob), ...archived };
    let restoredTaskInstanceId = "";
    if (!stat) {
      const restored = restorableSnapshotJobSync(options, binding, renderJob, owned, ownerInfo, materials);
      if (restored) {
        jobRoot = restored.jobRoot;
        stat = fs.lstatSync(jobRoot);
        restoredTaskInstanceId = restored.taskInstanceId;
      }
    }
    if (!stat) {
      const legacyRoot = path.join(options.productionRoot, renderJob.renderJobId);
      let legacyStat;
      try { legacyStat = fs.lstatSync(legacyRoot); } catch { legacyStat = null; }
      if (legacyStat?.isDirectory() && !legacyStat.isSymbolicLink()) {
        try {
          const legacyManifest = readJsonSync(path.join(legacyRoot, "项目.json"));
          const legacyMetadata = buildTaskMetadata(options, binding, renderJob, owned, ownerInfo, materials, legacyRoot);
          assertOwnerMatches({
            ...legacyManifest,
            projectRoot: legacyRoot,
            narrationPath: path.join(legacyRoot, "原始文稿.md"),
          }, legacyMetadata, owned, renderJob, { allowLegacyOwnerSchema: true });
          jobRoot = legacyRoot;
          stat = legacyStat;
        } catch {
          // 旧版本现场不匹配时保持原样，当前绑定会使用隔离的新版本目录。
        }
      }
    }
    if (!stat) return missingJobSnapshot(renderJob, version.jobRoot, materialState);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return invalidJobSnapshot(renderJob, jobRoot, new Error("制作任务目录不是普通文件夹。"));
    try {
      const manifest = readJsonSync(path.join(jobRoot, "项目.json"));
      const state = readJsonSync(path.join(jobRoot, "任务状态.json"));
      if (!manifest || !state || manifest.id !== renderJob.renderJobId || state.jobId !== renderJob.renderJobId) {
        throw new Error("制作任务清单或状态不完整。");
      }
      const status = String(state.status || "queued").toLowerCase();
      const expectedMetadata = buildTaskMetadata(options, binding, renderJob, owned, ownerInfo, materials, jobRoot);
      const compatibleMetadata = allowsFrozenCanvasRecovery(options, status)
        ? frozenCanvasExpectedMetadata(expectedMetadata, manifest.taskMetadata)
        : expectedMetadata;
      assertOwnerMatches({
        ...manifest,
        projectRoot: jobRoot,
        narrationPath: path.join(jobRoot, "原始文稿.md"),
      }, compatibleMetadata, owned, renderJob, { allowLegacyOwnerSchema: true });
      const outputs = collectFilesSync(path.join(jobRoot, "输出结果"), new Set([
        ".mp4", ".mov", ".webm", ".m4v",
        ".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp",
        ".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg",
        ".md",
      ]));
      const frames = collectFilesSync(path.join(jobRoot, "逐帧验收"), new Set([".png", ".jpg", ".jpeg", ".md"]));
      const chat = readJsonSync(path.join(jobRoot, "对话记录.json"), { messages: [] });
      const history = readJsonLinesSync(path.join(jobRoot, "对话历史.jsonl"));
      return {
        renderJobId: renderJob.renderJobId,
        groupId: renderJob.groupId,
        ...bindingJobProjection(renderJob),
        projectRoot: jobRoot,
        versionHash: restoredTaskInstanceId || (jobRoot === version.jobRoot ? version.versionHash : "legacy"),
        taskInstanceId: restoredTaskInstanceId || version.versionHash,
        createdAt: String(manifest.createdAt || ""),
        restored: Boolean(restoredTaskInstanceId),
        exists: true,
        status,
        phase: String(state.phase || state.stage || status),
        message: String(state.message || ""),
        progress: normalizeProgress(state, status),
        threadId: String(state.codexThreadId || ""),
        state,
        completion: readJsonSync(path.join(jobRoot, "完成标记.json"), state.completion || null),
        verifiedCandidateVideoPath: verifiedCandidateVideoPath(state, status),
        keyframeReview: status === "awaiting_keyframe_review" ? state.keyframeReview || null : null,
        chatMessages: mergeChatMessages(chat?.messages, history),
        outputs,
        frames,
        error: String(state.lastError || ""),
      };
    } catch (error) {
      return invalidJobSnapshot(renderJob, jobRoot, error);
    }
  });
  return aggregateSnapshot({
    workspaceRoot: options.workspaceRoot,
    projectId: options.projectId,
    unitId: options.unitId,
    unitRoot: options.unitRoot,
    productionRoot: options.productionRoot,
    bindingHash: binding.bindingHash,
    bindingError: "",
  }, jobs);
}

async function readUnitProductionSnapshot(rawOptions = {}) {
  const options = normalizeOptions(rawOptions);
  let narration;
  let binding;
  try {
    options.collaborationCanvasSnapshot = await loadUnitCollaborationCanvasSnapshot({
      workspaceRoot: options.workspaceRoot,
      unitRoot: options.unitRoot,
    });
    narration = await readNarration(options);
    binding = await loadBinding(options, narration);
    await verifyAllSkills(options, binding);
  } catch (error) {
    if (error?.code === "ENOENT"
        && (!fs.existsSync(options.narrationPath) || !fs.existsSync(options.bindingPath))) {
      return readUnitProductionSnapshotSync(rawOptions);
    }
    return aggregateSnapshot({
      workspaceRoot: options.workspaceRoot,
      projectId: options.projectId,
      unitId: options.unitId,
      unitRoot: options.unitRoot,
      productionRoot: options.productionRoot,
      bindingHash: "",
      bindingError: error.message || String(error),
    }, []);
  }
  const materialState = await readJson(options.materialPath, null);
  const jobs = await Promise.all(binding.renderJobs.map(async (renderJob) => {
    const pendingRoot = path.join(options.productionRoot, `v-${binding.bindingHash}`, renderJob.renderJobId);
    const owned = ownershipForJob(binding, renderJob.renderJobId);
    const ownerInfo = buildOwner(binding, renderJob, owned);
    let materials;
    try {
      materials = await collectJobMaterials(options, renderJob);
    } catch (error) {
      if (error?.code === "ERR_UNIT_PRODUCTION_MATERIALS_NOT_READY") {
        return missingJobSnapshot(renderJob, pendingRoot, materialState);
      }
      return invalidJobSnapshot(renderJob, pendingRoot, error, false);
    }
    const version = versionedJobRoot(options, binding, renderJob, ownerInfo, materials);
    let jobRoot = version.jobRoot;
    let stat = await fsp.lstat(jobRoot).catch(() => null);
    const archived = !stat && archivedUnitSnapshot(options, renderJob, ownerInfo, materials);
    if (archived) return { ...bindingJobProjection(renderJob), ...archived };
    let restoredTaskInstanceId = "";
    if (!stat) {
      const restored = await restorableProductionJob(options, narration, binding, renderJob, owned, ownerInfo, materials);
      if (restored) {
        jobRoot = restored.job.projectRoot;
        stat = await fsp.lstat(jobRoot).catch(() => null);
        restoredTaskInstanceId = restored.taskInstanceId;
      }
    }
    if (!stat) {
      const legacyRoot = path.join(options.productionRoot, renderJob.renderJobId);
      const legacyStat = await fsp.lstat(legacyRoot).catch(() => null);
      if (legacyStat?.isDirectory() && !legacyStat.isSymbolicLink()) {
        try {
          const legacy = await loadAtomicJobFromRoot(options.workspaceRoot, legacyRoot);
          const legacyMetadata = buildTaskMetadata(options, binding, renderJob, owned, ownerInfo, materials, legacyRoot);
          assertOwnerMatches(legacy, legacyMetadata, owned, renderJob, { allowLegacyOwnerSchema: true });
          jobRoot = legacyRoot;
          stat = legacyStat;
        } catch {
          // 旧版本现场不匹配时保持原样，当前绑定会使用隔离的新版本目录。
        }
      }
    }
    if (!stat) return missingJobSnapshot(renderJob, version.jobRoot, materialState);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return invalidJobSnapshot(renderJob, jobRoot, new Error("制作任务目录不是普通文件夹。"));
    try {
      const job = await loadAtomicJobFromRoot(options.workspaceRoot, jobRoot);
      const status = String(job.state?.status || "queued").toLowerCase();
      const expectedMetadata = buildTaskMetadata(options, binding, renderJob, owned, ownerInfo, materials, jobRoot);
      const compatibleMetadata = restoredTaskInstanceId || allowsFrozenCanvasRecovery(options, status)
        ? frozenCanvasExpectedMetadata(expectedMetadata, job.taskMetadata)
        : expectedMetadata;
      assertOwnerMatches(job, compatibleMetadata, owned, renderJob, { allowLegacyOwnerSchema: true });
      return {
        renderJobId: renderJob.renderJobId,
        groupId: renderJob.groupId,
        ...bindingJobProjection(renderJob),
        projectRoot: jobRoot,
        versionHash: restoredTaskInstanceId || (jobRoot === version.jobRoot ? version.versionHash : "legacy"),
        taskInstanceId: restoredTaskInstanceId || version.versionHash,
        createdAt: String(job.createdAt || ""),
        restored: Boolean(restoredTaskInstanceId),
        exists: true,
        status,
        phase: String(job.state?.phase || job.state?.stage || status),
        message: String(job.state?.message || ""),
        progress: normalizeProgress(job.state, status),
        threadId: String(job.state?.codexThreadId || ""),
        state: job.state,
        completion: job.completion || job.state?.completion || null,
        verifiedCandidateVideoPath: verifiedCandidateVideoPath(job.state, status),
        keyframeReview: status === "awaiting_keyframe_review" ? job.state?.keyframeReview || null : null,
        chatMessages: Array.isArray(job.chatMessages) ? job.chatMessages : [],
        outputs: Array.isArray(job.outputs) ? job.outputs : [],
        frames: Array.isArray(job.frames) ? job.frames : [],
        error: String(job.state?.lastError || ""),
      };
    } catch (error) {
      return invalidJobSnapshot(renderJob, jobRoot, error);
    }
  }));
  return aggregateSnapshot({
    workspaceRoot: options.workspaceRoot,
    projectId: options.projectId,
    unitId: options.unitId,
    unitRoot: options.unitRoot,
    productionRoot: options.productionRoot,
    bindingHash: binding.bindingHash,
    bindingError: "",
  }, jobs);
}

function unitProductionLaunchDecision(job) {
  const revisionRequest = Array.isArray(job?.revisionQueue) ? job.revisionQueue[0] : null;
  const hasExplicitRevision = isExplicitAtomicRevisionRequest(job, revisionRequest);
  const status = String(job?.state?.status || "").trim().toLowerCase();
  if (TERMINAL_OR_REVIEW_STATUSES.has(status) && !hasExplicitRevision) {
    return {
      allowed: false,
      reason: status === "awaiting_user_review" ? "awaiting_user_review" : "already_completed",
    };
  }

  const continuation = inspectAtomicContinuationAccess({ job, revisionRequest });
  if (!continuation.allowed) {
    return {
      allowed: false,
      reason: continuation.code || "review_gate",
    };
  }
  return { allowed: true, reason: continuation.code || "launch_allowed" };
}

async function launchUnitProductionJobs(options = {}) {
  const prepared = await ensureUnitProductionJobs(options);
  const workerPath = path.resolve(options.workerPath || path.join(__dirname, "atomic-task-worker.cjs"));
  const launchWorker = typeof options.launchWorker === "function" ? options.launchWorker : launchAtomicTaskWorker;
  const plans = prepared.jobs.map((job) => ({ job, decision: unitProductionLaunchDecision(job) }));
  const launchablePlans = plans.filter((plan) => plan.decision.allowed);
  const settled = await Promise.allSettled(launchablePlans.map(({ job }) => launchWorker({
    taskRoot: job.projectRoot,
    workerPath,
    workerArgs: ["--workspace-root", prepared.workspaceRoot, "--job-root", job.projectRoot],
  })));
  let settledIndex = 0;
  const launches = plans.map(({ job, decision }) => {
    if (!decision.allowed) {
      return {
        renderJobId: job.renderJobId,
        groupId: job.groupId,
        projectRoot: job.projectRoot,
        ok: true,
        started: false,
        skipped: true,
        reason: decision.reason,
      };
    }
    const entry = settled[settledIndex];
    settledIndex += 1;
    if (entry.status === "fulfilled") {
      return {
        renderJobId: job.renderJobId,
        groupId: job.groupId,
        projectRoot: job.projectRoot,
        ok: true,
        ...entry.value,
      };
    }
    return {
      renderJobId: job.renderJobId,
      groupId: job.groupId,
      projectRoot: job.projectRoot,
      ok: false,
      started: false,
      reason: "launch_failed",
      error: entry.reason?.message || String(entry.reason),
    };
  });
  return {
    ...prepared,
    launches,
    startedCount: launches.filter((entry) => entry.started === true).length,
    launchFailedCount: launches.filter((entry) => entry.ok === false).length,
    snapshot: await readUnitProductionSnapshot(options),
  };
}

const startUnitProductionJobs = launchUnitProductionJobs;

module.exports = {
  copyCollaborationCanvasSnapshot,
  UNIT_AUXILIARY_MATERIAL_DIRECTORY,
  UNIT_FULL_NARRATION_FILENAME,
  UNIT_MATERIAL_NOTE_FILENAME,
  UNIT_OWNER_FILENAME,
  UNIT_PRODUCTION_DIRECTORY,
  archiveAcceptedUnitRenderOutput,
  ensureUnitProductionJobs,
  launchUnitProductionJobs,
  readUnitProductionSnapshot,
  readUnitProductionSnapshotSync,
  startUnitProductionJobs,
};
