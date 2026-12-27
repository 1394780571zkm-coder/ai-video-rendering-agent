"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const {
  ALLOWED_ATTACHMENT_EXTENSIONS,
  UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR,
  assertCanvasDocument,
  inspectUnitCollaborationCanvasSync,
} = require("./unit-collaboration-canvas.cjs");

const MAX_CANVAS_BYTES = 10 * 1024 * 1024;
const MAX_IMPORT_FILES = 30;
const MAX_IMPORT_FILE_BYTES = 512 * 1024 * 1024;
const PROJECT_CANVAS_ASSET_DIRECTORY = "画布素材";

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function toPosix(value) {
  return String(value || "").replace(/\\/g, "/");
}

function isPathInside(root, candidate) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function ordinaryDirectory(value, label) {
  if (typeof value !== "string" || !path.isAbsolute(value)) throw new Error(`${label} 必须是绝对目录。`);
  const resolved = path.resolve(value);
  const stat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new Error(`${label} 不存在、不是普通目录或是符号链接。`);
  return fs.realpathSync.native(resolved);
}

function safeCanvasBaseName(value) {
  const normalized = String(value || "项目动画指导")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  return normalized.slice(0, 80) || "项目动画指导";
}

function projectCanvasCandidates({ workspaceRoot, projectRoot, project }) {
  const projectsRoot = path.join(workspaceRoot, "项目");
  const candidates = [];
  const push = (candidate) => {
    if (!candidate) return;
    const resolved = path.resolve(candidate);
    if (!isPathInside(workspaceRoot, resolved) || path.extname(resolved).toLowerCase() !== ".canvas") return;
    if (!candidates.some((entry) => entry.toLowerCase() === resolved.toLowerCase())) candidates.push(resolved);
  };
  const configured = String(project?.userCanvasPath || "").trim();
  if (configured) {
    push(path.isAbsolute(configured)
      ? configured
      : path.resolve(workspaceRoot, ...configured.replace(/\\/g, "/").split("/")));
  }
  push(path.join(projectsRoot, `${path.basename(projectRoot)}.canvas`));
  push(path.join(projectsRoot, `${safeCanvasBaseName(project?.name)}.canvas`));
  push(path.join(projectRoot, "项目动画指导.canvas"));
  return candidates;
}

function resolveProjectGuidanceCanvasPath({ workspaceRoot, projectRoot, project }) {
  const resolvedWorkspaceRoot = ordinaryDirectory(workspaceRoot, "workspaceRoot");
  const resolvedProjectRoot = ordinaryDirectory(projectRoot, "projectRoot");
  if (!isPathInside(path.join(resolvedWorkspaceRoot, "项目"), resolvedProjectRoot)) {
    throw new Error("项目目录越出工作区的项目文件夹。");
  }
  const candidates = projectCanvasCandidates({
    workspaceRoot: resolvedWorkspaceRoot,
    projectRoot: resolvedProjectRoot,
    project,
  });
  const existing = candidates.find((candidate) => fs.existsSync(candidate));
  const canvasPath = existing || candidates[0] || path.join(
    path.join(resolvedWorkspaceRoot, "项目"),
    `${safeCanvasBaseName(path.basename(resolvedProjectRoot))}.canvas`,
  );
  return {
    workspaceRoot: resolvedWorkspaceRoot,
    projectRoot: resolvedProjectRoot,
    canvasPath,
    sourceRelativePath: toPosix(path.relative(resolvedWorkspaceRoot, canvasPath)),
  };
}

function readCanvasFileSync(canvasPath) {
  const stat = fs.lstatSync(canvasPath, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("项目动画指导 Canvas 必须是普通文件。");
  if (stat.size > MAX_CANVAS_BYTES) throw new Error(`项目动画指导 Canvas 超过 ${MAX_CANVAS_BYTES} 字节上限。`);
  const bytes = fs.readFileSync(canvasPath);
  let canvas;
  try {
    canvas = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new Error(`项目动画指导 Canvas 不是有效 JSON：${error.message}`);
  }
  assertCanvasDocument(canvas);
  return { canvas, bytes, stat };
}

function inspectProjectGuidanceCanvasSync(options = {}) {
  let resolved = null;
  try {
    resolved = resolveProjectGuidanceCanvasPath(options);
    const loaded = readCanvasFileSync(resolved.canvasPath);
    if (!loaded) {
      return {
        ...resolved,
        exists: false,
        valid: true,
        error: "",
        canvasSha256: "",
        nodeCount: 0,
        edgeCount: 0,
        fileNodeCount: 0,
      };
    }
    return {
      ...resolved,
      exists: true,
      valid: true,
      error: "",
      canvasSha256: sha256(loaded.bytes),
      nodeCount: loaded.canvas.nodes.length,
      edgeCount: loaded.canvas.edges.length,
      fileNodeCount: loaded.canvas.nodes.filter((node) => node.type === "file").length,
      canvas: loaded.canvas,
      modifiedAt: loaded.stat.mtime.toISOString(),
    };
  } catch (error) {
    return {
      ...(resolved || {}),
      exists: Boolean(resolved?.canvasPath && fs.existsSync(resolved.canvasPath)),
      valid: false,
      error: error.message || String(error),
      canvasSha256: "",
      nodeCount: 0,
      edgeCount: 0,
      fileNodeCount: 0,
    };
  }
}

function deterministicCanvasId(projectId, label, usedIds) {
  let nonce = 0;
  while (true) {
    const id = sha256(`${projectId}:${label}:${nonce}`).slice(0, 16);
    if (!usedIds.has(id)) {
      usedIds.add(id);
      return id;
    }
    nonce += 1;
  }
}

function starterNodeHeight(text) {
  const lines = Math.max(1, Math.ceil(String(text || "").length / 24));
  return Math.max(150, Math.min(360, 86 + lines * 24));
}

function createProjectGuidanceStarter(project = {}) {
  const nodes = [];
  const edges = [];
  const usedIds = new Set();
  const units = Array.isArray(project.units) ? project.units : [];
  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index] || {};
    const column = index % 3;
    const row = Math.floor(index / 3);
    const baseX = column * 760;
    const baseY = row * 460;
    const anchorId = deterministicCanvasId(project.id || project.name || "project", `${unit.id}:anchor`, usedIds);
    const narrationId = deterministicCanvasId(project.id || project.name || "project", `${unit.id}:narration`, usedIds);
    const edgeId = deterministicCanvasId(project.id || project.name || "project", `${unit.id}:edge`, usedIds);
    nodes.push({
      id: anchorId,
      type: "text",
      text: String(unit.id || `u${String(index + 1).padStart(3, "0")}`),
      x: baseX,
      y: baseY + 40,
      width: 150,
      height: 70,
      color: "2",
    });
    nodes.push({
      id: narrationId,
      type: "text",
      text: String(unit.narration || ""),
      x: baseX + 250,
      y: baseY,
      width: 420,
      height: starterNodeHeight(unit.narration),
    });
    edges.push({
      id: edgeId,
      fromNode: anchorId,
      fromSide: "right",
      toNode: narrationId,
      toSide: "left",
      toEnd: "arrow",
    });
  }
  return { nodes, edges };
}

function resolveFileNodePath({ workspaceRoot, canvasPath, fileValue }) {
  const raw = String(fileValue || "").trim();
  if (!raw) return "";
  const candidates = path.isAbsolute(raw)
    ? [path.resolve(raw)]
    : [
      path.resolve(workspaceRoot, ...raw.replace(/\\/g, "/").split("/")),
      path.resolve(path.dirname(canvasPath), ...raw.replace(/\\/g, "/").split("/")),
    ];
  for (const candidate of candidates) {
    if (!isPathInside(workspaceRoot, candidate)) continue;
    const stat = fs.lstatSync(candidate, { throwIfNoEntry: false });
    if (stat?.isFile() && !stat.isSymbolicLink()) return fs.realpathSync.native(candidate);
  }
  return "";
}

function publicProjectGuidanceCanvas(options = {}) {
  const inspected = inspectProjectGuidanceCanvasSync(options);
  if (!inspected.valid) return { ...inspected, ok: false };
  const canvas = inspected.exists ? inspected.canvas : createProjectGuidanceStarter(options.project);
  assertCanvasDocument(canvas);
  const previewUrls = {};
  for (const node of canvas.nodes) {
    if (node.type !== "file") continue;
    const resolved = resolveFileNodePath({
      workspaceRoot: inspected.workspaceRoot,
      canvasPath: inspected.canvasPath,
      fileValue: node.file,
    });
    if (resolved) previewUrls[node.id] = pathToFileURL(resolved).href;
  }
  return {
    ok: true,
    exists: inspected.exists,
    valid: true,
    canvasPath: inspected.canvasPath,
    sourceRelativePath: inspected.sourceRelativePath,
    canvasSha256: inspected.canvasSha256,
    modifiedAt: inspected.modifiedAt || "",
    canvas,
    previewUrls,
    nodeCount: canvas.nodes.length,
    edgeCount: canvas.edges.length,
    fileNodeCount: canvas.nodes.filter((node) => node.type === "file").length,
  };
}

async function atomicWriteText(targetPath, text) {
  const directory = path.dirname(targetPath);
  await fsp.mkdir(directory, { recursive: true });
  const temporaryPath = path.join(directory, `.${path.basename(targetPath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  try {
    await fsp.writeFile(temporaryPath, text, { encoding: "utf8", flag: "wx" });
    await fsp.rename(temporaryPath, targetPath);
  } finally {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

async function writeProjectManifestCanvasPath(projectRoot, sourceRelativePath) {
  const manifestPath = path.join(projectRoot, "项目.json");
  const stat = await fsp.lstat(manifestPath).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) throw new Error("项目清单不存在或不是普通文件。");
  const manifest = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
  if (manifest.userCanvasPath === sourceRelativePath) return;
  manifest.userCanvasPath = sourceRelativePath;
  await atomicWriteText(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

async function saveProjectGuidanceCanvas({ workspaceRoot, projectRoot, project, canvas, expectedCanvasSha256 = "" } = {}) {
  const resolved = resolveProjectGuidanceCanvasPath({ workspaceRoot, projectRoot, project });
  assertCanvasDocument(canvas);
  const current = readCanvasFileSync(resolved.canvasPath);
  const currentSha256 = current ? sha256(current.bytes) : "";
  if (String(expectedCanvasSha256 || "") !== currentSha256) {
    const error = new Error("画布文件已被其他程序修改。请重新打开画布后再编辑，当前改动尚未覆盖磁盘文件。");
    error.code = "ERR_PROJECT_CANVAS_CONFLICT";
    throw error;
  }
  const text = `${JSON.stringify({ nodes: canvas.nodes, edges: canvas.edges }, null, 2)}\n`;
  if (Buffer.byteLength(text, "utf8") > MAX_CANVAS_BYTES) throw new Error("画布内容超过 10MB，无法保存。");
  await atomicWriteText(resolved.canvasPath, text);
  await writeProjectManifestCanvasPath(resolved.projectRoot, resolved.sourceRelativePath);
  const saved = publicProjectGuidanceCanvas({ workspaceRoot, projectRoot, project: { ...project, userCanvasPath: resolved.sourceRelativePath } });
  return { ...saved, saved: true };
}

function safeImportName(value) {
  const parsed = path.parse(path.basename(String(value || "素材")));
  const base = parsed.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").trim().slice(0, 100) || "素材";
  return `${base}${parsed.ext.toLowerCase()}`;
}

async function uniqueTargetPath(directory, filename) {
  const parsed = path.parse(filename);
  for (let index = 0; index < 10_000; index += 1) {
    const suffix = index ? `-${index + 1}` : "";
    const candidate = path.join(directory, `${parsed.name}${suffix}${parsed.ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`无法为 ${filename} 分配安全文件名。`);
}

async function importProjectGuidanceMedia({ workspaceRoot, projectRoot, project, sourcePaths = [] } = {}) {
  const resolved = resolveProjectGuidanceCanvasPath({ workspaceRoot, projectRoot, project });
  const sources = Array.isArray(sourcePaths) ? sourcePaths : [];
  if (!sources.length) throw new Error("没有选择要加入画布的素材。");
  if (sources.length > MAX_IMPORT_FILES) throw new Error(`一次最多导入 ${MAX_IMPORT_FILES} 个素材。`);
  const assetRoot = path.join(resolved.projectRoot, PROJECT_CANVAS_ASSET_DIRECTORY);
  await fsp.mkdir(assetRoot, { recursive: true });
  const assetRootStat = await fsp.lstat(assetRoot);
  if (!assetRootStat.isDirectory() || assetRootStat.isSymbolicLink()) throw new Error("画布素材目录无效或是符号链接。");
  const imported = [];
  for (const rawSourcePath of sources) {
    if (typeof rawSourcePath !== "string" || !path.isAbsolute(rawSourcePath)) throw new Error("素材来源路径无效。");
    const sourcePath = path.resolve(rawSourcePath);
    const sourceStat = await fsp.lstat(sourcePath).catch(() => null);
    if (!sourceStat?.isFile() || sourceStat.isSymbolicLink()) throw new Error(`素材不是普通文件：${path.basename(sourcePath)}`);
    if (sourceStat.size <= 0 || sourceStat.size > MAX_IMPORT_FILE_BYTES) throw new Error(`素材大小无效：${path.basename(sourcePath)}`);
    const extension = path.extname(sourcePath).toLowerCase();
    if (!ALLOWED_ATTACHMENT_EXTENSIONS.has(extension)) throw new Error(`不支持的画布素材格式：${extension || "无扩展名"}`);
    const targetPath = await uniqueTargetPath(assetRoot, safeImportName(sourcePath));
    await fsp.copyFile(sourcePath, targetPath, fs.constants.COPYFILE_EXCL);
    const targetStat = await fsp.stat(targetPath);
    imported.push({
      name: path.basename(targetPath),
      file: toPosix(path.relative(resolved.workspaceRoot, targetPath)),
      path: targetPath,
      previewUrl: pathToFileURL(targetPath).href,
      size: targetStat.size,
      modifiedAt: targetStat.mtime.toISOString(),
    });
  }
  return { ok: true, imported, assetRoot };
}

function publicUnitGuidanceCanvas({ workspaceRoot, unitRoot } = {}) {
  const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot });
  if (!inspected.exists || !inspected.valid) {
    return { ...inspected, ok: false, error: inspected.error || "当前单元动画指导画布无效。" };
  }
  const previewUrls = {};
  for (const node of inspected.canvas.nodes) {
    if (node.type !== "file") continue;
    const resolved = resolveFileNodePath({
      workspaceRoot: inspected.workspaceRoot,
      canvasPath: inspected.canvasPath,
      fileValue: node.file,
    });
    if (resolved) previewUrls[node.id] = pathToFileURL(resolved).href;
  }
  return {
    ok: true,
    exists: true,
    valid: true,
    canvasPath: inspected.canvasPath,
    canvasSha256: inspected.canvasSha256,
    canvas: inspected.canvas,
    previewUrls,
    nodeCount: inspected.nodeCount,
    edgeCount: inspected.edgeCount,
    fileNodeCount: inspected.fileNodeCount,
    scope: "unit",
  };
}

async function saveUnitGuidanceCanvas({ workspaceRoot, unitRoot, canvas, expectedCanvasSha256 = "" } = {}) {
  const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot });
  if (!inspected.exists || !inspected.valid) throw new Error(inspected.error || "当前单元动画指导画布无效。");
  if (String(expectedCanvasSha256 || "") !== inspected.canvasSha256) {
    const error = new Error("画布文件已被其他任务修改。请重新打开后再保存，避免覆盖最新内容。");
    error.code = "ERR_UNIT_GUIDANCE_CANVAS_CONFLICT";
    throw error;
  }
  assertCanvasDocument(canvas);
  for (const node of canvas.nodes) {
    if (node.type !== "file") continue;
    const resolved = resolveFileNodePath({
      workspaceRoot: inspected.workspaceRoot,
      canvasPath: inspected.canvasPath,
      fileValue: node.file,
    });
    if (!resolved) throw new Error(`画布素材不存在或越出当前工程：${node.file || "(empty)"}`);
  }
  const text = `${JSON.stringify({ nodes: canvas.nodes, edges: canvas.edges }, null, 2)}\n`;
  if (Buffer.byteLength(text, "utf8") > MAX_CANVAS_BYTES) throw new Error("画布内容超过 10MB，无法保存。");
  const canvasSha256 = sha256(Buffer.from(text, "utf8"));
  const index = {
    ...(inspected.index || {}),
    canvasSha256,
    lastUserSave: { savedAt: new Date().toISOString(), source: "timeline-workbench" },
    updatedAt: new Date().toISOString(),
  };
  await Promise.all([
    atomicWriteText(inspected.canvasPath, text),
    atomicWriteText(inspected.indexPath, `${JSON.stringify(index, null, 2)}\n`),
  ]);
  return { ...publicUnitGuidanceCanvas({ workspaceRoot, unitRoot }), saved: true };
}

async function importUnitGuidanceMedia({ workspaceRoot, unitRoot, sourcePaths = [] } = {}) {
  const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot });
  if (!inspected.exists || !inspected.valid) throw new Error(inspected.error || "当前单元动画指导画布无效。");
  const sources = Array.isArray(sourcePaths) ? sourcePaths : [];
  if (!sources.length) throw new Error("没有选择要加入画布的素材。");
  if (sources.length > MAX_IMPORT_FILES) throw new Error(`一次最多导入 ${MAX_IMPORT_FILES} 个素材。`);
  const assetRoot = path.join(inspected.unitRoot, ...UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR.split("/"));
  await fsp.mkdir(assetRoot, { recursive: true });
  const assetRootStat = await fsp.lstat(assetRoot);
  if (!assetRootStat.isDirectory() || assetRootStat.isSymbolicLink()) throw new Error("单元画布素材目录无效或是符号链接。");
  const imported = [];
  for (const rawSourcePath of sources) {
    if (typeof rawSourcePath !== "string" || !path.isAbsolute(rawSourcePath)) throw new Error("素材来源路径无效。");
    const sourcePath = path.resolve(rawSourcePath);
    const sourceStat = await fsp.lstat(sourcePath).catch(() => null);
    if (!sourceStat?.isFile() || sourceStat.isSymbolicLink()) throw new Error(`素材不是普通文件：${path.basename(sourcePath)}`);
    if (sourceStat.size <= 0 || sourceStat.size > MAX_IMPORT_FILE_BYTES) throw new Error(`素材大小无效：${path.basename(sourcePath)}`);
    const extension = path.extname(sourcePath).toLowerCase();
    if (!ALLOWED_ATTACHMENT_EXTENSIONS.has(extension)) throw new Error(`不支持的画布素材格式：${extension || "无扩展名"}`);
    const targetPath = await uniqueTargetPath(assetRoot, safeImportName(sourcePath));
    await fsp.copyFile(sourcePath, targetPath, fs.constants.COPYFILE_EXCL);
    const targetStat = await fsp.stat(targetPath);
    imported.push({
      name: path.basename(targetPath),
      file: toPosix(path.relative(inspected.workspaceRoot, targetPath)),
      path: targetPath,
      previewUrl: pathToFileURL(targetPath).href,
      size: targetStat.size,
      modifiedAt: targetStat.mtime.toISOString(),
    });
  }
  return { ok: true, imported, assetRoot };
}

module.exports = {
  PROJECT_CANVAS_ASSET_DIRECTORY,
  createProjectGuidanceStarter,
  importProjectGuidanceMedia,
  inspectProjectGuidanceCanvasSync,
  importUnitGuidanceMedia,
  publicUnitGuidanceCanvas,
  publicProjectGuidanceCanvas,
  resolveProjectGuidanceCanvasPath,
  saveUnitGuidanceCanvas,
  saveProjectGuidanceCanvas,
};
