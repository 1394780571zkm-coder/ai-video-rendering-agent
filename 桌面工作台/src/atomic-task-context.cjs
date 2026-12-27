const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { atomicWriteJson } = require("./unit-render-harness.cjs");

const EXCLUDED_SKILL_DIRECTORY = "实验文件夹";
const SKILL_CONTEXT_NOISE_DIRECTORIES = Object.freeze(new Set([
  ".git",
  ".hg",
  ".svn",
  ".cache",
  ".codex-runtime",
  ".mypy_cache",
  ".next",
  ".parcel-cache",
  ".pytest_cache",
  ".ruff_cache",
  ".turbo",
  ".venv",
  "__pycache__",
  "build",
  "cache",
  "coverage",
  "dist",
  "node_modules",
  "venv",
]));
const CONTEXT_DIRECTORY = "输入上下文";
const TOOLKIT_RELATIVE = Object.freeze([
  "视频渲染实验室",
  "口播文稿动画化",
  "第二步动画写入",
  "hyperframes-skills",
]);
const SHARED_RULES_RELATIVE = Object.freeze([
  Object.freeze(["视频渲染实验室", "原子化技能", "原子化技能规则库", "原子化技能共享依赖规则.md"]),
  Object.freeze(["视频渲染实验室", "原子化技能", "原子化技能规则库", "AI生图素材与尺寸标注规则.md"]),
]);
const ADAPTATION_CANVAS_RELATIVE = Object.freeze([
  "视频渲染实验室",
  "口播文稿动画化",
  "第二步动画写入",
  "单元文稿动画化.canvas",
]);
const CANVAS_ROLE_BY_COLOR = Object.freeze({
  "1": "knowledge",
  "2": "example",
  "3": "example",
  "4": "interpretation",
  "#000000": "grammar_part_of_speech",
});

function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function pathsOverlap(left, right) {
  return isInside(left, right) || isInside(right, left);
}

async function ordinaryDirectory(target) {
  const stat = await fsp.lstat(target).catch(() => null);
  return Boolean(stat?.isDirectory() && !stat.isSymbolicLink());
}

async function copyOrdinaryFile(source, destination) {
  const stat = await fsp.lstat(source).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) return false;
  await fsp.mkdir(path.dirname(destination), { recursive: true });
  await fsp.copyFile(source, destination);
  return true;
}

function sha256Text(value) {
  return crypto.createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

async function sha256File(filePath) {
  return crypto.createHash("sha256").update(await fsp.readFile(filePath)).digest("hex");
}

function safeSupportSkillId(value) {
  const id = String(value || "").trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(id) || id === "." || id === "..") {
    throw new Error("叠加小技能缺少可用于安全快照目录的稳定 ID。");
  }
  return id;
}

function compactCanvasText(node = {}) {
  if (node.type === "text") return String(node.text || "").trim();
  if (node.type === "file") return String(node.file || "").trim();
  if (node.type === "link") return String(node.url || "").trim();
  if (node.type === "group") return String(node.label || "").trim();
  return "";
}

function normalizeKnowledgePath(value) {
  return String(value || "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "")
    .trim()
    .toLowerCase();
}

function validateCanvas(canvas, sourcePath) {
  if (!canvas || !Array.isArray(canvas.nodes) || !Array.isArray(canvas.edges)) {
    throw new Error(`动画知识 Canvas 结构无效：${sourcePath}`);
  }
  const ids = new Set();
  for (const entry of [...canvas.nodes, ...canvas.edges]) {
    const id = String(entry?.id || "").trim();
    if (!id) throw new Error(`动画知识 Canvas 存在缺少 id 的节点或连线：${sourcePath}`);
    if (ids.has(id)) throw new Error(`动画知识 Canvas 存在重复 id：${id}`);
    ids.add(id);
  }
  const nodeIds = new Set(canvas.nodes.map((node) => String(node.id)));
  for (const edge of canvas.edges) {
    if (!nodeIds.has(String(edge.fromNode)) || !nodeIds.has(String(edge.toNode))) {
      throw new Error(`动画知识 Canvas 存在悬空连线：${edge.id}`);
    }
  }
}

function shortestCanvasRoute({ startIds, targetId, edges, blockedIds = new Set() }) {
  const adjacency = new Map();
  for (const edge of edges) {
    const from = String(edge.fromNode);
    const to = String(edge.toNode);
    const fromEntries = adjacency.get(from) || [];
    const toEntries = adjacency.get(to) || [];
    fromEntries.push({ nodeId: to, edgeId: String(edge.id) });
    toEntries.push({ nodeId: from, edgeId: String(edge.id) });
    adjacency.set(from, fromEntries);
    adjacency.set(to, toEntries);
  }
  const starts = new Set(startIds);
  const queue = [{ nodeId: String(targetId), nodeIds: [String(targetId)], edgeIds: [] }];
  const visited = new Set([String(targetId)]);
  while (queue.length) {
    const current = queue.shift();
    if (starts.has(current.nodeId)) {
      return {
        nodeIds: [...current.nodeIds].reverse(),
        edgeIds: [...current.edgeIds].reverse(),
      };
    }
    for (const next of adjacency.get(current.nodeId) || []) {
      if (visited.has(next.nodeId) || (blockedIds.has(next.nodeId) && !starts.has(next.nodeId))) continue;
      visited.add(next.nodeId);
      queue.push({
        nodeId: next.nodeId,
        nodeIds: [...current.nodeIds, next.nodeId],
        edgeIds: [...current.edgeIds, next.edgeId],
      });
    }
  }
  return { nodeIds: [String(targetId)], edgeIds: [] };
}

function buildAdaptationKnowledgeIndex({ canvas, canvasSource, sourceText, workspaceRoot, skill }) {
  validateCanvas(canvas, canvasSource);
  const workspaceRelativeSkill = normalizeKnowledgePath(path.relative(workspaceRoot, skill.root));
  const atomicRelativeSkill = workspaceRelativeSkill.replace(/^视频渲染实验室\/原子化技能\//, "原子化技能/");
  const skillName = normalizeKnowledgePath(skill.title || path.basename(skill.root));
  const nodes = canvas.nodes.map((node) => ({
    id: String(node.id),
    type: String(node.type || ""),
    role: CANVAS_ROLE_BY_COLOR[String(node.color || "").toLowerCase()] || "routing",
    color: node.color === undefined ? "" : String(node.color),
    content: compactCanvasText(node),
  }));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges = canvas.edges.map((edge) => ({
    id: String(edge.id),
    fromNode: String(edge.fromNode),
    toNode: String(edge.toNode),
    color: edge.color === undefined ? "" : String(edge.color),
    label: String(edge.label || ""),
  }));
  const exactSkillNodeIds = nodes
    .filter((node) => {
      const content = normalizeKnowledgePath(node.content);
      return content && (content === workspaceRelativeSkill || content === atomicRelativeSkill);
    })
    .map((node) => node.id);
  const fallbackSkillNodeIds = exactSkillNodeIds.length ? [] : nodes
    .filter((node) => {
      const content = normalizeKnowledgePath(node.content);
      return content && (content.endsWith(`/${skillName}`) || content === skillName);
    })
    .map((node) => node.id);
  const matchingSkillNodeIds = exactSkillNodeIds.length ? exactSkillNodeIds : fallbackSkillNodeIds;
  const sentenceNodeIds = new Set(nodes
    .filter((node) => normalizeKnowledgePath(node.content) === "句子")
    .map((node) => node.id));
  const otherSkillNodeIds = new Set(nodes
    .filter((node) => {
      const content = normalizeKnowledgePath(node.content);
      return (content.startsWith("原子化技能/") || content.startsWith("视频渲染实验室/原子化技能/"))
        && !matchingSkillNodeIds.includes(node.id);
    })
    .map((node) => node.id));
  const selectedPaths = matchingSkillNodeIds.map((targetId) => shortestCanvasRoute({
    startIds: sentenceNodeIds,
    targetId,
    edges,
    blockedIds: otherSkillNodeIds,
  }));
  const selectedPathNodeIds = new Set(selectedPaths.flatMap((entry) => entry.nodeIds));
  const selectedPathEdgeIds = new Set(selectedPaths.flatMap((entry) => entry.edgeIds));
  const selectedNodes = nodes.filter((node) => selectedPathNodeIds.has(node.id));
  const selectedEdges = edges.filter((edge) => selectedPathEdgeIds.has(edge.id));
  const knowledgeByRole = Object.fromEntries([
    "grammar_part_of_speech",
    "knowledge",
    "interpretation",
    "example",
  ].map((role) => [role, nodes.filter((node) => node.role === role).map((node) => node.id)]));
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: canvasSource,
    sourceSha256: sha256Text(sourceText),
    legend: {
      knowledge: "红色节点：可复用的动画知识",
      interpretation: "绿色节点：用户对语义如何呈现的理解与评价",
      example: "橙色或黄色节点：具体文稿案例",
      grammar_part_of_speech: "黑色节点：中文语法词性入口",
      routing: "无色节点：句子以下的判断分支、路径树或原子技能入口",
    },
    policy: {
      selectedSkillProvides: ["整体画面风格", "构图骨架", "主要运动语言", "长链路呈现节奏"],
      canvasProvides: ["中文语法拆解", "内容载体选择", "局部组件替换", "当前文稿语义适配"],
      rule: "保持所选技能的大效果与视觉身份，内部内容载体必须按当前文稿随机应变；案例内容和母工程槽位不是硬边界。",
    },
    selectedSkill: {
      title: String(skill.title || path.basename(skill.root)),
      root: path.resolve(skill.root),
      workspaceRelativePath: workspaceRelativeSkill,
      matchStrategy: exactSkillNodeIds.length ? "exact_path" : matchingSkillNodeIds.length ? "leaf_fallback" : "unmatched",
      matchingSkillNodeIds,
      selectedPathNodeIds: [...selectedPathNodeIds],
    },
    stats: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      selectedPathNodeCount: selectedNodes.length,
      selectedPathEdgeCount: selectedEdges.length,
      grammarKnowledgeNodeCount: Object.values(knowledgeByRole).reduce((total, entries) => total + entries.length, 0),
    },
    nodes,
    edges,
    selectedRoutePath: {
      paths: selectedPaths,
      nodes: selectedNodes,
      edges: selectedEdges,
    },
    knowledgeByRole,
    integrity: {
      allNodeIdsResolved: edges.every((edge) => nodeById.has(edge.fromNode) && nodeById.has(edge.toNode)),
    },
  };
}

async function prepareAdaptationKnowledge({ resolvedWorkspace, contextRoot, skill }) {
  const source = path.join(resolvedWorkspace, ...ADAPTATION_CANVAS_RELATIVE);
  const stat = await fsp.lstat(source).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) {
    throw new Error(`缺少原子技能内容自适应所必需的单元文稿动画知识 Canvas：${source}`);
  }
  const sourceText = await fsp.readFile(source, "utf8");
  let canvas;
  try {
    canvas = JSON.parse(sourceText);
  } catch (error) {
    throw new Error(`单元文稿动画知识 Canvas 不是有效 JSON：${error.message}`);
  }
  const knowledgeRoot = path.join(contextRoot, "动画适应知识");
  const snapshot = path.join(knowledgeRoot, path.basename(source));
  const indexPath = path.join(knowledgeRoot, "单元文稿动画化知识索引.json");
  await fsp.mkdir(knowledgeRoot, { recursive: true });
  await fsp.copyFile(source, snapshot);
  const index = buildAdaptationKnowledgeIndex({
    canvas,
    canvasSource: source,
    sourceText,
    workspaceRoot: resolvedWorkspace,
    skill,
  });
  await atomicWriteJson(indexPath, index);
  return {
    source,
    snapshot,
    indexPath,
    sourceSha256: index.sourceSha256,
    nodeCount: index.stats.nodeCount,
    edgeCount: index.stats.edgeCount,
    matchingSkillNodeIds: index.selectedSkill.matchingSkillNodeIds,
    selectedPathNodeIds: index.selectedSkill.selectedPathNodeIds,
  };
}

async function collectAllowedSkillContext({
  skillRoot,
  currentFolder,
  relativeFolder,
  snapshotRoot,
  copiedFiles,
  excludedPaths,
  selectedHistoryRoots,
  selectedHistorySourceRoots = [],
  skippedLinks,
  excludedDirectoryNames = [],
}) {
  const entries = await fsp.readdir(currentFolder, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
  for (const entry of entries) {
    const source = path.join(currentFolder, entry.name);
    const relative = path.join(relativeFolder, entry.name);
    if (!isInside(skillRoot, source)) throw new Error(`技能读取范围越界：${source}`);
    if (entry.isSymbolicLink()) {
      skippedLinks.push(source);
      continue;
    }
    if (entry.isDirectory() && excludedDirectoryNames.includes(entry.name)) {
      excludedPaths.push(source);
      continue;
    }
    if (entry.isFile()) {
      const destination = path.join(snapshotRoot, relative);
      if (!isInside(snapshotRoot, destination)) throw new Error(`技能快照目标越界：${destination}`);
      if (await copyOrdinaryFile(source, destination)) copiedFiles.push({ source, snapshot: destination });
      continue;
    }
    if (!entry.isDirectory()) continue;
    if (SKILL_CONTEXT_NOISE_DIRECTORIES.has(String(entry.name || "").trim().toLowerCase())) {
      excludedPaths.push(source);
      continue;
    }
    const destinationFolder = path.join(snapshotRoot, relative);
    if (!isInside(snapshotRoot, destinationFolder)) throw new Error(`技能快照目录越界：${destinationFolder}`);
    await fsp.mkdir(destinationFolder, { recursive: true });
    if (entry.name === EXCLUDED_SKILL_DIRECTORY) {
      selectedHistoryRoots.push(destinationFolder);
      selectedHistorySourceRoots.push(source);
    }
    await collectAllowedSkillContext({
      skillRoot,
      currentFolder: source,
      relativeFolder: relative,
      snapshotRoot,
      copiedFiles,
      excludedPaths,
      selectedHistoryRoots,
      selectedHistorySourceRoots,
      skippedLinks,
      excludedDirectoryNames,
    });
  }
}

async function copySharedSkillContext(skill, snapshotRoot, contextFiles) {
  const shared = skill.sharedSkill;
  if (!shared) return "";
  const root = path.resolve(shared.root);
  const plan = path.resolve(shared.planPath);
  if (root === path.resolve(skill.root) || path.dirname(root) !== path.dirname(path.resolve(skill.root))
      || !isInside(path.join(root, "实验文件夹"), plan) || !await ordinaryDirectory(root)) {
    throw new Error("独立效果的基础技能或参考方案路径无效。");
  }
  const baseSnapshot = path.join(snapshotRoot, "基础技能");
  const entries = [
    [plan, path.join(snapshotRoot, "参考方案.json")],
    [path.join(root, "SKILL.md"), path.join(baseSnapshot, "SKILL.md")],
  ];
  for (const [source, snapshot] of entries) {
    if (!await copyOrdinaryFile(source, snapshot)) throw new Error(`独立效果缺少文件：${source}`);
    contextFiles.copiedFiles.push({ source, snapshot });
  }
  for (const name of ["scripts", "复现代码", "技能说明"]) {
    const folder = path.join(root, name);
    if (!await ordinaryDirectory(folder)) continue;
    await collectAllowedSkillContext({
      ...contextFiles, skillRoot: root, currentFolder: folder,
      relativeFolder: path.join("基础技能", name), snapshotRoot,
    });
  }
  return root;
}

function uniqueResolvedPaths(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const resolved = path.resolve(value);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(resolved);
  }
  return result;
}

function sortSnapshotHistoryPaths(values) {
  return uniqueResolvedPaths(values).sort((left, right) => {
    const leftParts = path.normalize(left).split(path.sep).filter(Boolean);
    const rightParts = path.normalize(right).split(path.sep).filter(Boolean);
    return leftParts.length - rightParts.length || left.localeCompare(right, "zh-CN");
  });
}

async function prepareSupportSkillSnapshot({
  resolvedWorkspace,
  supportRoot,
  supportSkill,
  runtimeRoots,
  copiedFiles,
  excludedPaths,
  selectedHistoryRoots,
  selectedHistorySourceRoots,
  skippedLinks,
  excludedDirectoryNames = [],
}) {
  const id = safeSupportSkillId(supportSkill?.id);
  const rawRoot = String(supportSkill?.root || "").trim();
  if (!path.isAbsolute(rawRoot)) throw new Error(`叠加小技能 ${id} 的目录必须是绝对路径。`);
  const sourceRoot = path.resolve(rawRoot);
  if (!await ordinaryDirectory(sourceRoot) || !isInside(resolvedWorkspace, sourceRoot)) {
    throw new Error(`叠加小技能 ${id} 不在当前工程的普通目录内。`);
  }
  const rawSkillFile = String(supportSkill?.skillFile || path.join(sourceRoot, "SKILL.md")).trim();
  if (!path.isAbsolute(rawSkillFile)) throw new Error(`叠加小技能 ${id} 的入口必须是绝对路径。`);
  const sourceSkillFile = path.resolve(rawSkillFile);
  const sourceEntryStat = await fsp.lstat(sourceSkillFile).catch(() => null);
  if (!sourceEntryStat?.isFile() || sourceEntryStat.isSymbolicLink() || !isInside(sourceRoot, sourceSkillFile)) {
    throw new Error(`叠加小技能 ${id} 的入口无效。`);
  }

  const snapshotRoot = path.join(supportRoot, id);
  if (!isInside(supportRoot, snapshotRoot) || snapshotRoot === supportRoot) throw new Error(`叠加小技能 ${id} 的快照目录越界。`);
  await fsp.mkdir(snapshotRoot, { recursive: true });
  const localCopiedFiles = [];
  const localExcludedPaths = [];
  const localSelectedHistoryRoots = [];
  const localSelectedHistorySourceRoots = [];
  const localSkippedLinks = [];
  await collectAllowedSkillContext({
    skillRoot: sourceRoot,
    currentFolder: sourceRoot,
    relativeFolder: "",
    snapshotRoot,
    copiedFiles: localCopiedFiles,
    excludedPaths: localExcludedPaths,
    selectedHistoryRoots: localSelectedHistoryRoots,
    selectedHistorySourceRoots: localSelectedHistorySourceRoots,
    skippedLinks: localSkippedLinks,
    excludedDirectoryNames,
  });
  const sharedSourceRoot = await copySharedSkillContext(supportSkill, snapshotRoot, {
    copiedFiles: localCopiedFiles, excludedPaths: localExcludedPaths, skippedLinks: localSkippedLinks,
    selectedHistoryRoots: localSelectedHistoryRoots, selectedHistorySourceRoots: localSelectedHistorySourceRoots,
    excludedDirectoryNames,
  });
  const entryRelativePath = path.relative(sourceRoot, sourceSkillFile);
  const skillEntryPath = path.join(snapshotRoot, entryRelativePath);
  const snapshotEntryStat = await fsp.lstat(skillEntryPath).catch(() => null);
  if (!snapshotEntryStat?.isFile() || snapshotEntryStat.isSymbolicLink() || !isInside(snapshotRoot, skillEntryPath)) {
    throw new Error(`叠加小技能 ${id} 的入口没有进入安全读取快照。`);
  }
  runtimeRoots.push(snapshotRoot);
  copiedFiles.push(...localCopiedFiles);
  excludedPaths.push(...localExcludedPaths);
  selectedHistoryRoots.push(...localSelectedHistoryRoots);
  selectedHistorySourceRoots.push(...localSelectedHistorySourceRoots);
  skippedLinks.push(...localSkippedLinks);
  return {
    id,
    role: "support",
    title: String(supportSkill?.title || path.basename(sourceRoot)).trim() || path.basename(sourceRoot),
    sourceRoot,
    ...(sharedSourceRoot ? { sharedSourceRoot } : {}),
    sourceSkillFile,
    skillEntrySha256: await sha256File(sourceSkillFile),
    snapshotRoot,
    skillEntryPath,
    snapshotEntrySha256: await sha256File(skillEntryPath),
    referenceVideoPath: String(supportSkill?.referenceVideoPath || "").trim(),
    copiedFiles: localCopiedFiles,
    excludedPaths: localExcludedPaths,
    selectedHistoryRoots: localSelectedHistoryRoots,
    selectedHistorySourceRoots: localSelectedHistorySourceRoots,
    skippedLinks: localSkippedLinks,
  };
}

async function contextSnapshotLooksComplete(contextRoot) {
  const manifestPath = path.join(contextRoot, "读取白名单.json");
  let manifest;
  try {
    manifest = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
  } catch {
    return false;
  }
  const requiredFiles = [
    manifest?.skillEntryPath,
    manifest?.adaptationKnowledge?.snapshot,
    manifest?.adaptationKnowledge?.indexPath,
    ...(Array.isArray(manifest?.supportSkills)
      ? manifest.supportSkills.map((entry) => entry?.skillEntryPath)
      : []),
  ].filter(Boolean);
  const expectedSupportCount = Array.isArray(manifest?.supportSkills) ? manifest.supportSkills.length : 0;
  if (requiredFiles.length !== 3 + expectedSupportCount) return false;
  for (const filePath of requiredFiles) {
    if (!isInside(contextRoot, filePath)) return false;
    const stat = await fsp.lstat(filePath).catch(() => null);
    if (!stat?.isFile() || stat.isSymbolicLink()) return false;
  }

  const snapshotRoots = [
    manifest?.skillSnapshotRoot,
    ...(Array.isArray(manifest?.supportSkills)
      ? manifest.supportSkills.map((entry) => entry?.snapshotRoot)
      : []),
  ].filter(Boolean);
  for (const directoryPath of snapshotRoots) {
    if (!isInside(contextRoot, directoryPath)) return false;
    const stat = await fsp.lstat(directoryPath).catch(() => null);
    if (!stat?.isDirectory() || stat.isSymbolicLink()) return false;
  }

  // A complete snapshot must retain every copied file, not just the entry
  // documents. This makes recovery detect a partial tree after interruption.
  if (Array.isArray(manifest?.copiedSkillFiles)) {
    for (const entry of manifest.copiedSkillFiles) {
      const snapshotPath = String(entry?.snapshot || "").trim();
      if (!snapshotPath || !isInside(contextRoot, snapshotPath)) return false;
      if (!snapshotRoots.some((snapshotRoot) => isInside(snapshotRoot, snapshotPath))) return false;
      const stat = await fsp.lstat(snapshotPath).catch(() => null);
      if (!stat?.isFile() || stat.isSymbolicLink()) return false;
    }
  } else {
    return false;
  }

  // The source skill directories must never be runtime roots. Windows' legacy
  // elevated backend can still read an undeclared source path, so this check
  // is intentionally enforced in the task manifest as an application guard.
  const sourceRoots = [
    manifest?.skillSourceRoot,
    ...(Array.isArray(manifest?.supportSkills)
      ? manifest.supportSkills.map((entry) => entry?.sourceRoot)
      : []),
  ].filter(Boolean);
  const runtimeRoots = Array.isArray(manifest?.runtimeWorkspaceRoots)
    ? manifest.runtimeWorkspaceRoots
    : [];
  if (sourceRoots.some((sourceRoot) => runtimeRoots.some((runtimeRoot) => pathsOverlap(sourceRoot, runtimeRoot)))) {
    return false;
  }
  const selectedHistoryRoots = Array.isArray(manifest?.selectedHistoryRoots)
    ? manifest.selectedHistoryRoots
    : [];
  if (selectedHistoryRoots.some((historyRoot) => (
    !snapshotRoots.some((snapshotRoot) => isInside(snapshotRoot, historyRoot))
  ))) {
    return false;
  }
  return true;
}

async function recoverAtomicContextSwap(contextRoot, rollbackRoot) {
  const [currentStat, rollbackStat] = await Promise.all([
    fsp.lstat(contextRoot).catch(() => null),
    fsp.lstat(rollbackRoot).catch(() => null),
  ]);
  if (currentStat?.isSymbolicLink() || (currentStat && !currentStat.isDirectory())) {
    throw new Error(`任务读取快照目录不是普通文件夹：${contextRoot}`);
  }
  if (rollbackStat?.isSymbolicLink() || (rollbackStat && !rollbackStat.isDirectory())) {
    throw new Error(`任务读取快照回滚目录不是普通文件夹：${rollbackRoot}`);
  }
  if (!rollbackStat) return;
  if (!currentStat) {
    await fsp.rename(rollbackRoot, contextRoot);
    return;
  }
  if (await contextSnapshotLooksComplete(contextRoot)) {
    await fsp.rm(rollbackRoot, { recursive: true, force: true });
    return;
  }
  await fsp.rm(contextRoot, { recursive: true, force: true });
  await fsp.rename(rollbackRoot, contextRoot);
}

async function buildAtomicTaskContext({ workspaceRoot, job, skill, supportSkills = [] }) {
  const resolvedWorkspace = path.resolve(workspaceRoot);
  const projectRoot = path.resolve(job.projectRoot);
  const skillRoot = path.resolve(skill.root);
  const rawSkillFile = String(skill.skillFile || path.join(skillRoot, "SKILL.md")).trim();
  const sourceSkillFile = path.resolve(rawSkillFile);
  if (!Array.isArray(supportSkills)) throw new Error("叠加小技能必须是数组。");
  if (!await ordinaryDirectory(projectRoot)) throw new Error("原子技能任务目录无效。");
  if (!await ordinaryDirectory(skillRoot)) throw new Error("所选原子技能目录无效。");
  if (!isInside(resolvedWorkspace, skillRoot)) throw new Error("所选原子技能不在当前工程内。");
  const sourceSkillFileStat = await fsp.lstat(sourceSkillFile).catch(() => null);
  if (!path.isAbsolute(rawSkillFile)
      || !isInside(skillRoot, sourceSkillFile)
      || !sourceSkillFileStat?.isFile()
      || sourceSkillFileStat.isSymbolicLink()) {
    throw new Error("所选原子技能入口无效，必须是技能目录内的普通文件。");
  }
  if (isInside(skillRoot, projectRoot) || isInside(projectRoot, skillRoot)) {
    throw new Error("任务目录与所选原子技能目录不能相互嵌套，否则无法建立隔离快照。");
  }

  const contextRoot = path.join(projectRoot, CONTEXT_DIRECTORY);
  if (!isInside(projectRoot, contextRoot) || contextRoot === projectRoot) throw new Error("任务读取快照目录越界。");
  const skillSnapshotRoot = path.join(contextRoot, "所选原子技能");
  const supportSkillsRoot = path.join(contextRoot, "叠加小技能");
  const sharedRulesRoot = path.join(contextRoot, "共享规则");
  await Promise.all([
    fsp.mkdir(skillSnapshotRoot, { recursive: true }),
    ...(supportSkills.length ? [fsp.mkdir(supportSkillsRoot, { recursive: true })] : []),
    fsp.mkdir(sharedRulesRoot, { recursive: true }),
  ]);

  const runtimeRoots = [projectRoot, skillSnapshotRoot];
  const copiedFiles = [];
  const excludedPaths = [];
  const selectedHistoryRoots = [];
  const selectedHistorySourceRoots = [];
  const skippedLinks = [];
  const unitPlanWorkflow = job.kind === "unit-render-job";
  const excludedDirectoryNames = unitPlanWorkflow ? ["参考视频", "实验文件夹"] : [];
  await collectAllowedSkillContext({
    skillRoot,
    currentFolder: skillRoot,
    relativeFolder: "",
    snapshotRoot: skillSnapshotRoot,
    copiedFiles,
    excludedPaths,
    selectedHistoryRoots,
    selectedHistorySourceRoots,
    skippedLinks,
    excludedDirectoryNames,
  });
  const sharedSourceRoot = await copySharedSkillContext(skill, skillSnapshotRoot, {
    copiedFiles, excludedPaths, skippedLinks, selectedHistoryRoots, selectedHistorySourceRoots, excludedDirectoryNames,
  });

  const supportSkillContexts = [];
  const selectedIds = new Set([String(skill.id || job.skillId || "").trim()]);
  const selectedRoots = new Set([process.platform === "win32" ? skillRoot.toLowerCase() : skillRoot]);
  const selectedSourceRoots = [skillRoot];
  for (const supportSkill of supportSkills) {
    const supportId = safeSupportSkillId(supportSkill?.id);
    const supportRoot = path.resolve(String(supportSkill?.root || ""));
    const supportRootKey = process.platform === "win32" ? supportRoot.toLowerCase() : supportRoot;
    if (selectedIds.has(supportId)
        || selectedRoots.has(supportRootKey)
        || selectedSourceRoots.some((existingRoot) => pathsOverlap(existingRoot, supportRoot))) {
      throw new Error("主模板与叠加小技能不能重复选择同一个技能。");
    }
    selectedIds.add(supportId);
    selectedRoots.add(supportRootKey);
    supportSkillContexts.push(await prepareSupportSkillSnapshot({
      resolvedWorkspace,
      supportRoot: supportSkillsRoot,
      supportSkill,
      runtimeRoots,
      copiedFiles,
      excludedPaths,
      selectedHistoryRoots,
      selectedHistorySourceRoots,
      skippedLinks,
      excludedDirectoryNames,
    }));
    selectedSourceRoots.push(supportRoot);
  }

  const warnings = [];
  const toolkitRoot = path.join(resolvedWorkspace, ...TOOLKIT_RELATIVE);
  if (await ordinaryDirectory(toolkitRoot)) runtimeRoots.push(toolkitRoot);
  else warnings.push(`工具包不存在，已跳过：${toolkitRoot}`);

  const sharedRules = [];
  for (const segments of SHARED_RULES_RELATIVE) {
    const source = path.join(resolvedWorkspace, ...segments);
    const destination = path.join(sharedRulesRoot, path.basename(source));
    if (await copyOrdinaryFile(source, destination)) sharedRules.push({ source, snapshot: destination });
    else warnings.push(`共享规则不存在，已跳过：${source}`);
  }

  const adaptationKnowledge = await prepareAdaptationKnowledge({
    resolvedWorkspace,
    contextRoot,
    skill,
  });
  if (!adaptationKnowledge.matchingSkillNodeIds.length) {
    warnings.push("Canvas 暂无所选技能的直接路径节点；本任务继续使用完整中文语法与通用内容载体知识，不得据此判定不兼容。");
  }

  const skillEntryPath = path.join(skillSnapshotRoot, path.relative(skillRoot, sourceSkillFile));
  const skillEntryStat = await fsp.lstat(skillEntryPath).catch(() => null);
  if (!skillEntryStat?.isFile() || skillEntryStat.isSymbolicLink()) {
    throw new Error("所选原子技能入口没有进入安全读取快照。");
  }

  const normalizedRuntimeRoots = uniqueResolvedPaths(runtimeRoots);
  const snapshotSourceRoots = uniqueResolvedPaths([
    ...selectedSourceRoots, ...[sharedSourceRoot, ...supportSkillContexts.map((entry) => entry.sharedSourceRoot)].filter(Boolean),
  ]);
  if (snapshotSourceRoots.some((sourceRoot) => normalizedRuntimeRoots.some((runtimeRoot) => pathsOverlap(sourceRoot, runtimeRoot)))) {
    throw new Error("读取白名单不得包含所选技能原始目录；请使用任务内快照路径。");
  }
  const context = {
    schemaVersion: 3,
    unitPlanWorkflow,
    generatedAt: new Date().toISOString(),
    policy: "selected-skills-complete-context-plus-grammar-canvas-adaptation",
    projectRoot,
    skillSourceRoot: skillRoot,
    skillEntrySourcePath: sourceSkillFile,
    skillEntryPath,
    skillSnapshotRoot,
    supportSkillsRoot: supportSkillContexts.length ? supportSkillsRoot : "",
    supportSkills: supportSkillContexts,
    toolkitRoot: await ordinaryDirectory(toolkitRoot) ? toolkitRoot : "",
    sharedRules,
    adaptationKnowledge,
    runtimeWorkspaceRoots: normalizedRuntimeRoots,
    allowedSkillDirectories: uniqueResolvedPaths([
      skillSnapshotRoot,
      ...supportSkillContexts.map((support) => support.snapshotRoot),
    ]),
    copiedSkillFiles: copiedFiles,
    excludedPaths: uniqueResolvedPaths(excludedPaths),
    selectedHistoryRoots: sortSnapshotHistoryPaths(selectedHistoryRoots),
    selectedHistorySourceRoots: sortSnapshotHistoryPaths(selectedHistorySourceRoots),
    skippedLinks,
    snapshotIsolation: {
      version: 1,
      sourceRoots: snapshotSourceRoots,
      runtimeRootsUseTaskSnapshots: true,
      excludedDirectoryNames: [...SKILL_CONTEXT_NOISE_DIRECTORIES, ...excludedDirectoryNames].sort(),
    },
    warnings,
  };
  const manifestPath = path.join(contextRoot, "读取白名单.json");
  await atomicWriteJson(manifestPath, context);
  context.manifestPath = manifestPath;
  return context;
}

async function prepareAtomicTaskContext({ workspaceRoot, job, skill, supportSkills = [] }) {
  const projectRoot = path.resolve(job.projectRoot);
  const contextRoot = path.join(projectRoot, CONTEXT_DIRECTORY);
  const rollbackRoot = path.join(projectRoot, `.${CONTEXT_DIRECTORY}.rollback`);
  if (!isInside(projectRoot, contextRoot) || contextRoot === projectRoot || !isInside(projectRoot, rollbackRoot)) {
    throw new Error("任务读取快照交换目录越界。");
  }
  await recoverAtomicContextSwap(contextRoot, rollbackRoot);
  const currentStat = await fsp.lstat(contextRoot).catch(() => null);
  if (currentStat) await fsp.rename(contextRoot, rollbackRoot);
  try {
    const context = await buildAtomicTaskContext({ workspaceRoot, job, skill, supportSkills });
    await fsp.rm(rollbackRoot, { recursive: true, force: true });
    return context;
  } catch (error) {
    await fsp.rm(contextRoot, { recursive: true, force: true }).catch(() => {});
    const rollbackStat = await fsp.lstat(rollbackRoot).catch(() => null);
    if (rollbackStat?.isDirectory() && !rollbackStat.isSymbolicLink()) {
      await fsp.rename(rollbackRoot, contextRoot).catch(() => {});
    }
    throw error;
  }
}

module.exports = {
  ADAPTATION_CANVAS_RELATIVE,
  CONTEXT_DIRECTORY,
  EXCLUDED_SKILL_DIRECTORY,
  SHARED_RULES_RELATIVE,
  TOOLKIT_RELATIVE,
  buildAdaptationKnowledgeIndex,
  contextSnapshotLooksComplete,
  prepareAtomicTaskContext,
  recoverAtomicContextSwap,
};
