"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const UNIT_COLLABORATION_CANVAS_FILENAME = "单元动画共建画布.canvas";
const UNIT_COLLABORATION_CANVAS_INDEX_FILENAME = "单元动画共建画布索引.json";
const UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR = "素材/共建画布附件";
const UNIT_COLLABORATION_CANVAS_INDEX_SCHEMA_VERSION = 1;
const MAX_CANVAS_BYTES = 10 * 1024 * 1024;
const MAX_NODE_COUNT = 800;
const MAX_EDGE_COUNT = 1600;
const MAX_ATTACHMENT_COUNT = 80;
const MAX_ATTACHMENT_BYTES = 512 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 2 * 1024 * 1024 * 1024;
const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".avif",
  ".mp4", ".mov", ".webm", ".mkv", ".m4v",
  ".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg",
  ".pdf", ".md", ".txt", ".json", ".csv",
]);

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalizeText(value) {
  return String(value ?? "").replace(/\r\n?/g, "\n");
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  const output = {};
  for (const key of Object.keys(value).sort((left, right) => left.localeCompare(right, "en"))) {
    if (value[key] === undefined) continue;
    output[key] = canonicalize(value[key]);
  }
  return output;
}

function stableStringify(value) {
  return JSON.stringify(canonicalize(value));
}

function toPosix(value) {
  return String(value || "").replace(/\\/g, "/");
}

function isPathInside(root, candidate) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function assertNonEmptyAbsoluteDirectory(label, value) {
  if (typeof value !== "string" || !value.trim() || !path.isAbsolute(value)) throw new Error(`${label} 必须是绝对目录。`);
  const resolved = path.resolve(value);
  const stat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new Error(`${label} 不存在、不是普通目录或是符号链接：${resolved}`);
  return fs.realpathSync.native(resolved);
}

function canvasPaths(unitRoot) {
  return {
    canvasPath: path.join(unitRoot, UNIT_COLLABORATION_CANVAS_FILENAME),
    indexPath: path.join(unitRoot, UNIT_COLLABORATION_CANVAS_INDEX_FILENAME),
  };
}

function parseJsonFileSync(filePath, label) {
  const stat = fs.statSync(filePath, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error(`${label} 不是普通文件：${filePath}`);
  if (stat.size > MAX_CANVAS_BYTES) throw new Error(`${label} 超过 ${MAX_CANVAS_BYTES} 字节上限。`);
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new Error(`${label} 不是有效 JSON：${error.message}`);
  }
}

function normalizeNarrationForExactMatch(value) {
  return normalizeText(value).trim();
}

function resolveProjectCanvasSourceSync({ workspaceRoot, sourceCanvasPath }) {
  const rawPath = String(sourceCanvasPath || "").trim();
  if (!rawPath) throw new Error("sourceCanvasPath 不能为空。");
  const candidate = path.isAbsolute(rawPath)
    ? path.resolve(rawPath)
    : path.resolve(workspaceRoot, ...rawPath.replace(/\\/g, "/").split("/"));
  if (!isPathInside(workspaceRoot, candidate)) {
    throw new Error(`项目级源 Canvas 必须位于 workspaceRoot 内：${candidate}`);
  }
  if (path.extname(candidate).toLowerCase() !== ".canvas") {
    throw new Error(`项目级源 Canvas 必须是 .canvas 文件：${candidate}`);
  }
  const before = fs.lstatSync(candidate, { throwIfNoEntry: false });
  if (!before) throw new Error(`项目级源 Canvas 不存在：${candidate}`);
  if (!before.isFile() || before.isSymbolicLink()) {
    throw new Error(`项目级源 Canvas 必须是普通非符号链接文件：${candidate}`);
  }
  if (before.size > MAX_CANVAS_BYTES) {
    throw new Error(`项目级源 Canvas 超过 ${MAX_CANVAS_BYTES} 字节上限。`);
  }
  const realPath = fs.realpathSync.native(candidate);
  if (!isPathInside(workspaceRoot, realPath)) {
    throw new Error(`项目级源 Canvas 解析后越出 workspaceRoot：${candidate}`);
  }
  const raw = fs.readFileSync(realPath);
  const after = fs.lstatSync(realPath);
  if (!after.isFile() || after.isSymbolicLink() || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
    throw new Error(`项目级源 Canvas 在读取期间发生变化，请稳定文件后重试：${candidate}`);
  }
  let canvas;
  try {
    canvas = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    throw new Error(`项目级源 Canvas 不是有效 JSON：${error.message}`);
  }
  assertCanvasDocument(canvas);
  return {
    canvas,
    sourcePath: realPath,
    sourceRelativePath: toPosix(path.relative(workspaceRoot, realPath)),
    sourceCanvasSha256: sha256(raw),
  };
}

function loadUnitSeedFromProjectCanvasSync({ workspaceRoot, sourceCanvasPath, unitId, narration } = {}) {
  const resolvedWorkspaceRoot = assertNonEmptyAbsoluteDirectory("workspaceRoot", workspaceRoot);
  const normalizedUnitId = String(unitId || "").trim();
  if (!/^u\d{3}$/.test(normalizedUnitId)) {
    throw new Error(`项目级源 Canvas 的 Unit 锚点必须是 uNNN：${normalizedUnitId || "(empty)"}`);
  }
  const normalizedNarration = normalizeNarrationForExactMatch(narration);
  if (!normalizedNarration) throw new Error(`Unit ${normalizedUnitId} 的原文为空，不能提取项目级源 Canvas。`);
  const loaded = resolveProjectCanvasSourceSync({
    workspaceRoot: resolvedWorkspaceRoot,
    sourceCanvasPath,
  });
  const { nodes, edges } = loaded.canvas;
  const anchors = nodes.filter((node) => (
    node.type === "text" && normalizeText(node.text).trim() === normalizedUnitId
  ));
  if (anchors.length === 0) return null;
  if (anchors.length !== 1) {
    throw new Error(
      `项目级源 Canvas 中 Unit 锚点 ${normalizedUnitId} 不唯一，共找到 ${anchors.length} 个。`,
    );
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const incidentEdges = new Map(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    incidentEdges.get(edge.fromNode).push(edge);
    incidentEdges.get(edge.toNode).push(edge);
  }
  const anchor = anchors[0];
  const selectedNodeIds = new Set();
  const queue = [anchor.id];
  while (queue.length) {
    const nodeId = queue.shift();
    if (selectedNodeIds.has(nodeId)) continue;
    const node = nodeById.get(nodeId);
    const anchorText = node?.type === "text" ? normalizeText(node.text).trim() : "";
    if (nodeId !== anchor.id && /^u\d{3}$/.test(anchorText)) {
      throw new Error(
        `项目级源 Canvas 中 ${normalizedUnitId} 的连通分量连接到了其他 Unit 锚点 ${anchorText}，拒绝跨 Unit 合并。`,
      );
    }
    selectedNodeIds.add(nodeId);
    for (const edge of incidentEdges.get(nodeId) || []) {
      const neighborId = edge.fromNode === nodeId ? edge.toNode : edge.fromNode;
      if (!selectedNodeIds.has(neighborId)) queue.push(neighborId);
    }
  }
  const selectedNodes = nodes.filter((node) => selectedNodeIds.has(node.id));
  const selectedEdges = edges.filter((edge) => (
    selectedNodeIds.has(edge.fromNode) && selectedNodeIds.has(edge.toNode)
  ));
  const narrationNodes = selectedNodes.filter((node) => (
    node.type === "text"
    && normalizeNarrationForExactMatch(node.text) === normalizedNarration
  ));
  if (narrationNodes.length !== 1) {
    throw new Error(
      narrationNodes.length
        ? `Unit ${normalizedUnitId} 的连通分量中，存在 ${narrationNodes.length} 个与当前口播逐字相等的原文节点，无法唯一确认。`
        : `Unit ${normalizedUnitId} 的连通分量中，没有与当前口播逐字相等的原文节点。请检查换行、首尾空白和单元切分结果。`,
    );
  }
  const canvas = {
    nodes: selectedNodes.map((node) => ({ ...node })),
    edges: selectedEdges.map((edge) => ({ ...edge })),
  };
  const canvasText = `${JSON.stringify(canvas, null, "\t")}\n`;
  const canvasSha256 = sha256(Buffer.from(canvasText, "utf8"));
  const componentSha256 = sha256(stableStringify(canvas));
  const narrationSha256 = sha256(Buffer.from(normalizedNarration, "utf8"));
  const identityHash = sha256(stableStringify({
    unitId: normalizedUnitId,
    narrationSha256,
    sourceRelativePath: loaded.sourceRelativePath,
    componentSha256,
  }));
  return {
    canvas,
    canvasText,
    canvasSha256,
    identityHash,
    nodes: canvas.nodes,
    edges: canvas.edges,
    fileNodes: canvas.nodes.filter((node) => node.type === "file").map((node) => ({ ...node })),
    provenance: {
      sourceRelativePath: loaded.sourceRelativePath,
      sourceCanvasSha256: loaded.sourceCanvasSha256,
      componentSha256,
      canvasSha256,
      identityHash,
      narrationSha256,
      anchorNodeId: anchor.id,
      narrationNodeId: narrationNodes[0].id,
      nodeCount: selectedNodes.length,
      edgeCount: selectedEdges.length,
    },
  };
}

function assertCanvasColor(color, location) {
  if (color === undefined) return;
  if (typeof color !== "string" || (!/^[1-6]$/.test(color) && !/^#[0-9a-fA-F]{6}$/.test(color))) {
    throw new Error(`${location}.color 无效。`);
  }
}

function assertCanvasDocument(canvas) {
  if (!canvas || typeof canvas !== "object" || Array.isArray(canvas)) {
    throw new Error("Canvas 顶层必须是对象。");
  }
  const nodes = canvas.nodes === undefined ? [] : canvas.nodes;
  const edges = canvas.edges === undefined ? [] : canvas.edges;
  if (!Array.isArray(nodes) || !Array.isArray(edges)) throw new Error("Canvas 的 nodes 和 edges 必须是数组。");
  if (nodes.length > MAX_NODE_COUNT) throw new Error(`Canvas 节点超过 ${MAX_NODE_COUNT} 个。`);
  if (edges.length > MAX_EDGE_COUNT) throw new Error(`Canvas 连线超过 ${MAX_EDGE_COUNT} 条。`);
  const ids = new Set();
  const nodeIds = new Set();
  const sides = new Set(["top", "right", "bottom", "left"]);
  const ends = new Set(["none", "arrow"]);
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    const location = `nodes[${index}]`;
    if (!node || typeof node !== "object" || Array.isArray(node)) throw new Error(`${location} 必须是对象。`);
    if (typeof node.id !== "string" || !/^[0-9a-f]{16}$/.test(node.id)) throw new Error(`${location}.id 必须是 16 位小写十六进制字符串。`);
    if (ids.has(node.id)) throw new Error(`Canvas ID 重复：${node.id}`);
    ids.add(node.id);
    nodeIds.add(node.id);
    if (!new Set(["text", "file", "link", "group"]).has(node.type)) throw new Error(`${location}.type 无效。`);
    for (const field of ["x", "y", "width", "height"]) {
      if (!Number.isInteger(node[field])) throw new Error(`${location}.${field} 必须是整数。`);
    }
    if (node.width <= 0 || node.height <= 0) throw new Error(`${location} 的宽高必须大于 0。`);
    if (node.type === "text" && typeof node.text !== "string") throw new Error(`${location}.text 必须是字符串。`);
    if (node.type === "file" && (typeof node.file !== "string" || !node.file.trim())) throw new Error(`${location}.file 不能为空。`);
    if (node.type === "link" && (typeof node.url !== "string" || !node.url.trim())) throw new Error(`${location}.url 不能为空。`);
    if (node.type === "group" && node.label !== undefined && typeof node.label !== "string") throw new Error(`${location}.label 必须是字符串。`);
    assertCanvasColor(node.color, location);
  }
  for (let index = 0; index < edges.length; index += 1) {
    const edge = edges[index];
    const location = `edges[${index}]`;
    if (!edge || typeof edge !== "object" || Array.isArray(edge)) throw new Error(`${location} 必须是对象。`);
    if (typeof edge.id !== "string" || !/^[0-9a-f]{16}$/.test(edge.id)) throw new Error(`${location}.id 必须是 16 位小写十六进制字符串。`);
    if (ids.has(edge.id)) throw new Error(`Canvas ID 重复：${edge.id}`);
    ids.add(edge.id);
    if (!nodeIds.has(edge.fromNode)) throw new Error(`${location}.fromNode 悬空：${edge.fromNode || "(empty)"}`);
    if (!nodeIds.has(edge.toNode)) throw new Error(`${location}.toNode 悬空：${edge.toNode || "(empty)"}`);
    if (edge.fromSide !== undefined && !sides.has(edge.fromSide)) throw new Error(`${location}.fromSide 无效。`);
    if (edge.toSide !== undefined && !sides.has(edge.toSide)) throw new Error(`${location}.toSide 无效。`);
    if (edge.fromEnd !== undefined && !ends.has(edge.fromEnd)) throw new Error(`${location}.fromEnd 无效。`);
    if (edge.toEnd !== undefined && !ends.has(edge.toEnd)) throw new Error(`${location}.toEnd 无效。`);
    if (edge.label !== undefined && typeof edge.label !== "string") throw new Error(`${location}.label 必须是字符串。`);
    assertCanvasColor(edge.color, location);
  }
  return { nodes, edges, nodeIds, ids };
}

function readIndexSync(indexPath) {
  const index = parseJsonFileSync(indexPath, "Unit 共建画布索引");
  if (!index) return null;
  if (index.schemaVersion !== UNIT_COLLABORATION_CANVAS_INDEX_SCHEMA_VERSION) {
    throw new Error(`Unit 共建画布索引版本不受支持：${index.schemaVersion}`);
  }
  if (typeof index.sourceFingerprint !== "string" || !/^[0-9a-f]{64}$/.test(index.sourceFingerprint)) {
    throw new Error("Unit 共建画布索引缺少有效 sourceFingerprint。");
  }
  for (const field of ["systemNodeIds", "systemEdgeIds"]) {
    if (!Array.isArray(index[field]) || index[field].some((id) => typeof id !== "string" || !/^[0-9a-f]{16}$/.test(id))) {
      throw new Error(`Unit 共建画布索引的 ${field} 无效。`);
    }
  }
  for (const field of ["seedNodeIds", "seedEdgeIds"]) {
    if (index[field] === undefined) continue;
    if (!Array.isArray(index[field]) || index[field].some((id) => typeof id !== "string" || !/^[0-9a-f]{16}$/.test(id))) {
      throw new Error(`Unit 共建画布索引的 ${field} 无效。`);
    }
  }
  for (const field of ["seedNodeContentSha256", "seedEdgeContentSha256"]) {
    if (index[field] === undefined) continue;
    if (!index[field] || typeof index[field] !== "object" || Array.isArray(index[field])) {
      throw new Error(`Unit 共建画布索引的 ${field} 无效。`);
    }
    for (const [id, digest] of Object.entries(index[field])) {
      if (!/^[0-9a-f]{16}$/.test(id) || typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) {
        throw new Error(`Unit 共建画布索引的 ${field}.${id} 无效。`);
      }
    }
  }
  if (index.projectCanvasSeed !== undefined && index.projectCanvasSeed !== null) {
    const provenance = index.projectCanvasSeed;
    if (!provenance || typeof provenance !== "object" || Array.isArray(provenance)) {
      throw new Error("Unit 共建画布索引的 projectCanvasSeed 无效。");
    }
    for (const field of ["sourceCanvasSha256", "componentSha256", "canvasSha256", "identityHash", "narrationSha256"]) {
      if (typeof provenance[field] !== "string" || !/^[0-9a-f]{64}$/.test(provenance[field])) {
        throw new Error(`Unit 共建画布索引的 projectCanvasSeed.${field} 无效。`);
      }
    }
  }
  return index;
}

function inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot } = {}) {
  let resolvedWorkspaceRoot = "";
  let resolvedUnitRoot = "";
  let resolvedPaths = null;
  try {
    resolvedWorkspaceRoot = assertNonEmptyAbsoluteDirectory("workspaceRoot", workspaceRoot);
    resolvedUnitRoot = assertNonEmptyAbsoluteDirectory("unitRoot", unitRoot);
    if (!isPathInside(resolvedWorkspaceRoot, resolvedUnitRoot)) {
      throw new Error(`unitRoot 必须位于 workspaceRoot 内：${resolvedUnitRoot}`);
    }
    resolvedPaths = canvasPaths(resolvedUnitRoot);
    const canvas = parseJsonFileSync(resolvedPaths.canvasPath, "Unit 共建画布");
    if (!canvas) {
      return {
        exists: false,
        valid: false,
        error: "尚未生成 Unit 共建画布。",
        workspaceRoot: resolvedWorkspaceRoot,
        unitRoot: resolvedUnitRoot,
        ...resolvedPaths,
      };
    }
    const validated = assertCanvasDocument(canvas);
    const raw = fs.readFileSync(resolvedPaths.canvasPath);
    const index = readIndexSync(resolvedPaths.indexPath);
    return {
      exists: true,
      valid: true,
      error: "",
      workspaceRoot: resolvedWorkspaceRoot,
      unitRoot: resolvedUnitRoot,
      ...resolvedPaths,
      canvas,
      index,
      canvasSha256: sha256(raw),
      nodeCount: validated.nodes.length,
      edgeCount: validated.edges.length,
      fileNodeCount: validated.nodes.filter((node) => node.type === "file").length,
      skillPreferences: canvasSkillPreferenceEntries(canvas),
      skillPreferenceHash: canvasSkillPreferenceHash(canvas),
      skillPreferenceEdits: canvasSkillPreferenceEdits(canvas, index),
      skillPreferencesChanged: canvasSkillPreferenceEdits(canvas, index).length > 0,
    };
  } catch (error) {
    return {
      exists: Boolean(resolvedPaths && fs.existsSync(resolvedPaths.canvasPath)),
      valid: false,
      error: error.message,
      workspaceRoot: resolvedWorkspaceRoot || path.resolve(String(workspaceRoot || ".")),
      unitRoot: resolvedUnitRoot || path.resolve(String(unitRoot || ".")),
      ...(resolvedPaths || canvasPaths(path.resolve(String(unitRoot || ".")))),
    };
  }
}

function compactMarkdown(value, maxLength = 1800) {
  const text = normalizeText(value).trim();
  if (!text) return "（当前分析没有额外文字说明，请以右侧逐项制作路径为准。）";
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trimEnd()}\n\n……（完整内容保存在 Unit 分析文件中）`;
}

function visualEffectSummary(value, maxLength = 1800) {
  const source = normalizeText(value).trim();
  if (!source) return "请在这里写清楚：这段原文具体出现什么画面、元素怎样进入和变化、图片或视频在什么时候承担什么作用。";
  const matches = [...source.matchAll(/(?:^|\n)\s*(?:[-*]\s*)?画面表达[：:]\s*([^\n]+(?:\n(?!\s*(?:[-*]\s*)?[\p{L}\p{N}_ ]+[：:]|#{1,6}\s)[^\n]+)*)/gu)]
    .map((match) => normalizeText(match[1]).trim())
    .filter(Boolean);
  const result = matches.length
    ? matches.map((text, index) => `${index + 1}. ${text.replace(/\n+/g, " ")}`).join("\n\n")
    : source
      .replace(/^#{1,6}\s+.*$/gm, "")
      .replace(/^[-*]\s*(?:原文证据|核心表达|词性与关系作用|素材边界)[：:].*$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  if (result.length <= maxLength) return result;
  return `${result.slice(0, maxLength).trimEnd()}\n\n……（完整分析仍保存在同目录分析文件中）`;
}

function visualEffectSummaryForSource(value, sourceText, maxLength = 1800) {
  const analysis = normalizeText(value).trim();
  const ownedText = normalizeText(sourceText).replace(/\s+/g, "").trim();
  if (!analysis || !ownedText) return visualEffectSummary(analysis, maxLength);
  const sections = analysis.split(/(?=^###\s+)/gm).filter(Boolean);
  const selected = sections.filter((section) => {
    const compact = section.replace(/\s+/g, "");
    const probeLength = Math.min(24, Math.max(8, ownedText.length));
    const probes = [
      ownedText.slice(0, probeLength),
      ownedText.slice(Math.max(0, Math.floor(ownedText.length / 2) - Math.floor(probeLength / 2)), Math.floor(ownedText.length / 2) + Math.ceil(probeLength / 2)),
      ownedText.slice(-probeLength),
    ].filter((probe) => probe.length >= 8);
    return probes.some((probe) => compact.includes(probe));
  });
  return visualEffectSummary(selected.length ? selected.join("\n\n") : analysis, maxLength);
}

function materialKindLabel(requirement = {}) {
  const kind = String(requirement.type || requirement.kind || "").toLowerCase();
  if (kind === "video") return "视频";
  if (kind === "image") return "图片";
  if (kind === "audio") return "音频";
  if (kind === "document" || kind === "data") return "资料";
  return "素材";
}

function canvasSkillPreferenceEntries(canvas) {
  const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes : [];
  const entries = [];
  for (const node of nodes) {
    const component = node?.customData;
    if (node.type === "group" && component?.componentType === "atomic-skill") {
      const value = String(component.skillId || component.skillPath || component.skillTitle || node.label || "").trim();
      if (value) entries.push({
        nodeId: node.id,
        kind: "component",
        value,
        title: String(component.skillTitle || node.label || "").trim(),
        skillId: String(component.skillId || "").trim(),
      });
    }
    if (node.type !== "text") continue;
    const text = normalizeText(node.text).trim();
    const match = text.match(/^#\s*(原子技能名称|原子技能路径)\s*\n+([\s\S]*)$/u);
    if (!match) continue;
    entries.push({
      nodeId: node.id,
      kind: match[1] === "原子技能名称" ? "name" : "path",
      value: normalizeText(match[2]).trim(),
    });
  }
  return entries.sort((left, right) => left.nodeId.localeCompare(right.nodeId, "en"));
}

function canvasSkillPreferenceHash(canvas) {
  return sha256(stableStringify(canvasSkillPreferenceEntries(canvas)));
}

function canvasEditableTextEntries(canvas) {
  const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes : [];
  return nodes
    .filter((node) => node.type === "text")
    .map((node) => ({ nodeId: node.id, text: normalizeText(node.text).trim() }))
    .filter((entry) => (
      /^#\s*具体画面效果(?:\s|$)/u.test(entry.text)
      || /^#\s*(?:图片|视频|音频|资料|素材)有什么用(?:\s|$)/u.test(entry.text)
    ))
    .sort((left, right) => left.nodeId.localeCompare(right.nodeId, "en"));
}

function canvasEditableTextOverrides(canvas, index = null) {
  const baseline = Array.isArray(index?.generatedEditableNodeTexts) ? index.generatedEditableNodeTexts : [];
  const currentByNode = new Map((Array.isArray(canvas?.nodes) ? canvas.nodes : [])
    .filter((node) => node.type === "text")
    .map((node) => [node.id, normalizeText(node.text).trim()]));
  return new Map(baseline
    .filter((entry) => currentByNode.has(entry.nodeId) && currentByNode.get(entry.nodeId) !== entry.text)
    .map((entry) => [entry.nodeId, currentByNode.get(entry.nodeId)]));
}

function canvasSkillPreferenceEdits(canvas, index = null) {
  const current = canvasSkillPreferenceEntries(canvas);
  const baseline = Array.isArray(index?.generatedSkillPreferences) ? index.generatedSkillPreferences : [];
  const baselineByNode = new Map(baseline.map((entry) => [entry.nodeId, entry]));
  return current.filter((entry) => {
    const generated = baselineByNode.get(entry.nodeId);
    return generated && (generated.kind !== entry.kind || generated.value !== entry.value);
  });
}

function projectBindingForFingerprint(binding) {
  const source = binding && typeof binding === "object" ? binding : {};
  return {
    schemaVersion: source.schemaVersion ?? null,
    projectId: source.projectId || "",
    unitId: source.unitId || "",
    narrationSha256: source.narrationSha256 || source.narrationHash || "",
    bindingHash: source.bindingHash || "",
    ownership: Array.isArray(source.ownership) ? source.ownership.map((entry) => ({
      segmentId: entry.segmentId || "",
      renderJobId: entry.renderJobId || "",
      start: Number(entry.start) || 0,
      end: Number(entry.end) || 0,
      text: normalizeText(entry.text).trim(),
      presentationMode: entry.presentationMode || "",
    })) : [],
    renderJobs: Array.isArray(source.renderJobs) ? source.renderJobs.map((job) => ({
      renderJobId: job.renderJobId || "",
      groupId: job.groupId || "",
      primarySkill: {
        id: job.primarySkill?.id || "",
        title: job.primarySkill?.title || "",
        relativeSkillRoot: toPosix(job.primarySkill?.relativeSkillRoot || ""),
      },
      supportSkills: Array.isArray(job.supportSkills) ? job.supportSkills.map((skill) => ({
        id: skill.id || "",
        title: skill.title || "",
        relativeSkillRoot: toPosix(skill.relativeSkillRoot || ""),
        applications: Array.isArray(skill.applications) ? skill.applications.map((entry) => ({
          segmentId: entry.segmentId || "",
          start: Number(entry.start) || 0,
          end: Number(entry.end) || 0,
          text: normalizeText(entry.text).trim(),
        })) : [],
      })) : [],
    })) : [],
  };
}

function projectMaterialsForFingerprint(materialState) {
  const requirements = Array.isArray(materialState?.requirements) ? materialState.requirements : [];
  return requirements.map((entry) => ({
    groupId: entry.groupId || "",
    requirementKey: entry.requirementKey || "",
    type: entry.type || entry.kind || "",
    description: entry.description || entry.label || "",
    sourceText: normalizeText(entry.sourceText).trim(),
    usage: normalizeText(entry.usage).trim(),
    timelineHint: normalizeText(entry.timelineHint).trim(),
    slotId: entry.slotId || "",
    slotRelativePath: toPosix(entry.slotRelativePath || ""),
    active: entry.active !== false,
    status: entry.status || "",
    files: Array.isArray(entry.files) ? entry.files.map((file) => ({
      name: String(file.name || "").trim(),
      relativePath: toPosix(file.relativePath || file.path || ""),
      size: Number(file.size) || 0,
    })) : [],
  }));
}

function collaborationSource({
  projectId,
  unitId,
  title,
  narration,
  analysisMarkdown,
  routingMarkdown,
  planMarkdown,
  binding,
  materialState,
}) {
  return {
    canvasLayoutVersion: 2,
    projectId: String(projectId || binding?.projectId || "").trim(),
    unitId: String(unitId || binding?.unitId || "").trim(),
    title: normalizeText(title).trim(),
    narration: normalizeText(narration).trim(),
    analysisMarkdown: normalizeText(analysisMarkdown).trim(),
    routingMarkdown: normalizeText(routingMarkdown).trim(),
    planMarkdown: normalizeText(planMarkdown).trim(),
    binding: projectBindingForFingerprint(binding),
    materials: projectMaterialsForFingerprint(materialState),
  };
}

function createIdFactory(unitId, occupiedIds) {
  const used = new Set(occupiedIds || []);
  return (kind, key) => {
    let nonce = 0;
    while (true) {
      const id = sha256(`${unitId}|unit-collaboration-canvas|${kind}|${key}|${nonce}`).slice(0, 16);
      if (!used.has(id)) {
        used.add(id);
        return id;
      }
      nonce += 1;
    }
  };
}

function systemGraph(source, {
  occupiedIds = [],
  existingSystemNodes = new Map(),
  externalNodes = new Map(),
  editableTextOverrides = new Map(),
  baseX = 0,
} = {}) {
  const makeId = createIdFactory(source.unitId, occupiedIds);
  const nodes = [];
  const edges = [];
  const generatedEditableNodeTexts = [];
  const nodeByKey = new Map(externalNodes);

  const addNode = (key, attributes) => {
    const id = makeId("node", key);
    const previous = existingSystemNodes.get(id);
    const generatedText = attributes.type === "text" ? normalizeText(attributes.text).trim() : "";
    const node = {
      id,
      ...attributes,
      ...(previous ? {
        x: previous.x,
        y: previous.y,
        width: previous.width,
        height: previous.height,
      } : {}),
      ...(editableTextOverrides.has(id) ? { text: editableTextOverrides.get(id) } : {}),
    };
    if (
      /^#\s*具体画面效果(?:\s|$)/u.test(generatedText)
      || /^#\s*(?:图片|视频|音频|资料|素材)有什么用(?:\s|$)/u.test(generatedText)
    ) generatedEditableNodeTexts.push({ nodeId: id, text: generatedText });
    nodes.push(node);
    nodeByKey.set(key, node);
    return node;
  };
  const addEdge = (key, fromKey, toKey, label = "") => {
    const from = nodeByKey.get(fromKey);
    const to = nodeByKey.get(toKey);
    if (!from || !to) throw new Error(`系统画布连线端点缺失：${key}`);
    edges.push({
      id: makeId("edge", key),
      fromNode: from.id,
      fromSide: "right",
      toNode: to.id,
      toSide: "left",
      toEnd: "arrow",
      ...(label ? { label } : {}),
    });
  };

  if (!externalNodes.has("unit")) {
    addNode("unit", {
      type: "text", x: baseX, y: 0, width: 250, height: 80, color: "5",
      text: source.unitId || "当前 Unit",
    });
  }
  if (!externalNodes.has("narration")) {
    addNode("narration", {
      type: "text", x: baseX + 360, y: -80, width: 420, height: 360, color: "2",
      text: source.narration || "（当前 Unit 原文为空）",
    });
  }
  if (!(externalNodes.has("unit") && externalNodes.has("narration"))) {
    addEdge("unit-to-narration", "unit", "narration", "本单元文稿");
  }

  const jobs = Array.isArray(source.binding.renderJobs) ? source.binding.renderJobs : [];
  const requirements = Array.isArray(source.materials) ? source.materials : [];
  if (!jobs.length) {
    addNode("effect:none", {
      type: "text", x: baseX + 900, y: -80, width: 520, height: 420, color: "4",
      text: `# 具体画面效果\n\n${visualEffectSummary(source.analysisMarkdown)}`,
    });
    addEdge("narration-to-effect:none", "narration", "effect:none", "怎么展示");
  }

  jobs.forEach((job, jobIndex) => {
    const jobKey = `job:${job.renderJobId || jobIndex}`;
    const effectKey = `${jobKey}:effect`;
    const primaryNameKey = `${jobKey}:primary:name`;
    const primaryPathKey = `${jobKey}:primary:path`;
    const y = jobIndex * 620;
    const ownership = source.binding.ownership.filter((entry) => entry.renderJobId === job.renderJobId);
    const sourceText = ownership.length
      ? ownership.map((entry) => entry.text).join("")
      : source.narration;
    addNode(effectKey, {
      type: "text", x: baseX + 900, y, width: 520, height: 480, color: "4",
      text: `# 具体画面效果\n\n## 对应原文\n\n${sourceText}\n\n## 怎么展示\n\n${visualEffectSummaryForSource(source.analysisMarkdown, sourceText)}`,
    });
    addNode(primaryNameKey, {
      type: "text", x: baseX + 1540, y, width: 300, height: 150, color: "1",
      text: `# 原子技能名称\n\n${job.primarySkill?.title || "未绑定"}`,
    });
    addNode(primaryPathKey, {
      type: "text", x: baseX + 1940, y, width: 430, height: 190, color: "1",
      text: `# 原子技能路径\n\n${job.primarySkill?.relativeSkillRoot || "（无）"}`,
    });
    addEdge(`${jobKey}:narration-effect`, "narration", effectKey, "这段怎么做");
    addEdge(`${jobKey}:effect-primary-name`, effectKey, primaryNameKey, "使用原子技能");
    addEdge(`${jobKey}:primary-name-path`, primaryNameKey, primaryPathKey, "技能真实路径");

    const supports = Array.isArray(job.supportSkills) ? job.supportSkills : [];
    supports.forEach((skill, skillIndex) => {
      const supportNameKey = `${jobKey}:support:${skillIndex}:name`;
      const supportPathKey = `${jobKey}:support:${skillIndex}:path`;
      const supportY = y + 230 + skillIndex * 220;
      addNode(supportNameKey, {
        type: "text", x: baseX + 1540, y: supportY, width: 300, height: 150, color: "6",
        text: `# 原子技能名称\n\n${skill.title || skill.id || "小原子技能"}`,
      });
      addNode(supportPathKey, {
        type: "text", x: baseX + 1940, y: supportY, width: 430, height: 190, color: "6",
        text: `# 原子技能路径\n\n${skill.relativeSkillRoot || "（无）"}`,
      });
      addEdge(`${jobKey}:effect-support-${skillIndex}`, effectKey, supportNameKey, "局部使用技能");
      addEdge(`${jobKey}:support-${skillIndex}-path`, supportNameKey, supportPathKey, "技能真实路径");
    });

    const jobRequirements = requirements.filter((entry) => entry.groupId === job.groupId && entry.active !== false);
    jobRequirements.forEach((entry, materialIndex) => {
      const purposeKey = `${jobKey}:material:${materialIndex}:purpose`;
      const kindLabel = materialKindLabel(entry);
      const materialY = y + materialIndex * 330;
      addNode(purposeKey, {
        type: "text", x: baseX + 2490, y: materialY, width: 420, height: 240, color: "2",
        text: `# ${kindLabel}有什么用\n\n${entry.description || "当前画面需要这个素材"}\n\n${entry.usage || "请在这里补充它在画面中的具体用途。"}`,
      });
      addEdge(`${jobKey}:skill-material-${materialIndex}`, primaryPathKey, purposeKey, `${kindLabel}用途`);
      const files = Array.isArray(entry.files) ? entry.files : [];
      files.forEach((file, fileIndex) => {
        const explicitPath = toPosix(file.relativePath || file.path || "").trim();
        const fileName = String(file.name || "").trim();
        const slotPath = toPosix(entry.slotRelativePath || "").replace(/\/$/, "");
        const fileValue = explicitPath || (slotPath && fileName ? `${slotPath}/${fileName}` : "");
        if (!fileValue) return;
        const fileKey = `${jobKey}:material:${materialIndex}:file:${fileIndex}`;
        addNode(fileKey, {
          type: "file", x: baseX + 3030 + fileIndex * 460, y: materialY, width: 400, height: kindLabel === "视频" ? 225 : 300,
          file: fileValue,
        });
        addEdge(`${jobKey}:material-${materialIndex}-file-${fileIndex}`, purposeKey, fileKey, `${kindLabel}文件`);
      });
    });
  });

  assertCanvasDocument({ nodes: [...externalNodes.values(), ...nodes], edges });
  return { nodes, edges, generatedEditableNodeTexts };
}

async function atomicWriteText(filePath, content) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    await fsp.writeFile(temporaryPath, content, "utf8");
    try {
      await fsp.rename(temporaryPath, filePath);
    } catch (error) {
      if (!fs.existsSync(filePath) || !["EEXIST", "EPERM"].includes(String(error.code || ""))) throw error;
      const backupPath = `${temporaryPath}.bak`;
      await fsp.rename(filePath, backupPath);
      try {
        await fsp.rename(temporaryPath, filePath);
        await fsp.rm(backupPath, { force: true });
      } catch (installError) {
        if (!fs.existsSync(filePath)) await fsp.rename(backupPath, filePath).catch(() => {});
        throw installError;
      }
    }
  } finally {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

async function ensureUnitCollaborationCanvas(options = {}) {
  const workspaceRoot = assertNonEmptyAbsoluteDirectory("workspaceRoot", options.workspaceRoot);
  const unitRoot = assertNonEmptyAbsoluteDirectory("unitRoot", options.unitRoot);
  if (!isPathInside(workspaceRoot, unitRoot)) throw new Error(`unitRoot 必须位于 workspaceRoot 内：${unitRoot}`);
  const paths = canvasPaths(unitRoot);
  const source = collaborationSource(options);
  if (!source.unitId) throw new Error("生成 Unit 共建画布前必须提供 unitId。");
  if (!source.narration) throw new Error(`Unit ${source.unitId} 的原文为空，不能生成共建画布。`);
  const seed = options.sourceCanvasPath
    ? loadUnitSeedFromProjectCanvasSync({
      workspaceRoot,
      sourceCanvasPath: options.sourceCanvasPath,
      unitId: source.unitId,
      narration: source.narration,
    })
    : null;
  source.projectCanvasSeed = seed?.provenance || null;
  const sourceFingerprint = sha256(stableStringify(source));
  const existingCanvas = parseJsonFileSync(paths.canvasPath, "Unit 共建画布");
  const existingIndex = readIndexSync(paths.indexPath);
  if (existingIndex && !existingCanvas) throw new Error("Unit 共建画布索引存在，但画布文件缺失；请恢复画布或移走失效索引后重试。");
  if (existingCanvas) assertCanvasDocument(existingCanvas);

  if (existingCanvas && existingIndex?.sourceFingerprint === sourceFingerprint) {
    const raw = fs.readFileSync(paths.canvasPath);
    return {
      created: false,
      updated: false,
      preserved: true,
      sourceFingerprint,
      canvasSha256: sha256(raw),
      nodeCount: existingCanvas.nodes?.length || 0,
      edgeCount: existingCanvas.edges?.length || 0,
      ...paths,
    };
  }

  const priorSystemNodeIds = new Set(existingIndex?.systemNodeIds || []);
  const priorSystemEdgeIds = new Set(existingIndex?.systemEdgeIds || []);
  const priorArtifactNodeIds = new Set(existingIndex?.artifactNodeIds || []);
  const priorArtifactEdgeIds = new Set(existingIndex?.artifactEdgeIds || []);
  const priorSeedNodeIds = new Set(existingIndex?.seedNodeIds || []);
  const priorSeedEdgeIds = new Set(existingIndex?.seedEdgeIds || []);
  const priorSeedNodeContentSha256 = existingIndex?.seedNodeContentSha256 || {};
  const priorSeedEdgeContentSha256 = existingIndex?.seedEdgeContentSha256 || {};
  const existingNodes = Array.isArray(existingCanvas?.nodes) ? existingCanvas.nodes : [];
  const existingEdges = Array.isArray(existingCanvas?.edges) ? existingCanvas.edges : [];
  const existingSystemNodes = new Map(existingNodes.filter((node) => priorSystemNodeIds.has(node.id)).map((node) => [node.id, node]));
  const editableTextOverrides = canvasEditableTextOverrides(existingCanvas, existingIndex);
  const userNodes = existingNodes.filter((node) => !priorSystemNodeIds.has(node.id));
  const existingNodeById = new Map(existingNodes.map((node) => [node.id, node]));
  const existingEdgeById = new Map(existingEdges.map((edge) => [edge.id, edge]));
  const seedNodeIds = new Set(priorSeedNodeIds);
  const seedEdgeIds = new Set(priorSeedEdgeIds);
  if (seed) {
    for (const node of seed.nodes) {
      const existing = existingNodeById.get(node.id);
      if (existing) {
        if (!priorSeedNodeIds.has(node.id)) {
          throw new Error(`项目级源 Canvas 节点 ID 与当前 Unit Canvas 已有内容碰撞：${node.id}`);
        }
        if (
          priorSeedNodeContentSha256[node.id]
          && sha256(stableStringify(existing)) === priorSeedNodeContentSha256[node.id]
        ) {
          const userNodeIndex = userNodes.findIndex((candidate) => candidate.id === node.id);
          if (userNodeIndex >= 0) userNodes[userNodeIndex] = { ...node };
          existingNodeById.set(node.id, node);
        }
      } else {
        userNodes.push({ ...node });
        existingNodeById.set(node.id, node);
      }
      seedNodeIds.add(node.id);
    }
    for (const edge of seed.edges) {
      const existing = existingEdgeById.get(edge.id);
      if (existing) {
        if (!priorSeedEdgeIds.has(edge.id)) {
          throw new Error(`项目级源 Canvas 连线 ID 与当前 Unit Canvas 已有内容碰撞：${edge.id}`);
        }
        if (
          priorSeedEdgeContentSha256[edge.id]
          && sha256(stableStringify(existing)) === priorSeedEdgeContentSha256[edge.id]
        ) {
          const existingEdgeIndex = existingEdges.findIndex((candidate) => candidate.id === edge.id);
          if (existingEdgeIndex >= 0) existingEdges[existingEdgeIndex] = { ...edge };
          existingEdgeById.set(edge.id, edge);
        }
      } else {
        existingEdges.push({ ...edge });
        existingEdgeById.set(edge.id, edge);
      }
      seedEdgeIds.add(edge.id);
    }
  }
  const userNodeIds = new Set(userNodes.map((node) => node.id));
  const externalNodes = new Map();
  if (seed?.provenance) {
    const currentNodeById = new Map(userNodes.map((node) => [node.id, node]));
    const anchorNode = currentNodeById.get(seed.provenance.anchorNodeId);
    const narrationNode = currentNodeById.get(seed.provenance.narrationNodeId);
    if (anchorNode) externalNodes.set("unit", anchorNode);
    if (narrationNode) externalNodes.set("narration", narrationNode);
  }
  const userRight = userNodes.length
    ? Math.max(...userNodes.map((node) => node.x + node.width))
    : 0;
  const baseX = externalNodes.has("narration")
    ? userRight - 660
    : (existingIndex
      ? (existingSystemNodes.values().next().value?.x || 0)
      : (userNodes.length ? userRight + 240 : 0));
  const graph = systemGraph(source, {
    occupiedIds: userNodes.map((node) => node.id).concat(existingEdges.filter((edge) => !priorSystemEdgeIds.has(edge.id)).map((edge) => edge.id)),
    existingSystemNodes,
    externalNodes,
    editableTextOverrides,
    baseX,
  });
  const systemNodeIds = new Set(graph.nodes.map((node) => node.id));
  const finalNodeIds = new Set([...userNodeIds, ...systemNodeIds]);
  const userEdges = existingEdges.filter((edge) => (
    !priorSystemEdgeIds.has(edge.id)
    && finalNodeIds.has(edge.fromNode)
    && finalNodeIds.has(edge.toNode)
    && !graph.edges.some((systemEdge) => systemEdge.id === edge.id)
  ));
  const canvas = { nodes: [...graph.nodes, ...userNodes], edges: [...graph.edges, ...userEdges] };
  const validated = assertCanvasDocument(canvas);
  const canvasText = `${JSON.stringify(canvas, null, "\t")}\n`;
  const canvasSha256 = sha256(Buffer.from(canvasText, "utf8"));
  const index = {
    schemaVersion: UNIT_COLLABORATION_CANVAS_INDEX_SCHEMA_VERSION,
    projectId: source.projectId,
    unitId: source.unitId,
    filename: UNIT_COLLABORATION_CANVAS_FILENAME,
    sourceFingerprint,
    canvasSha256,
    projectCanvasSeed: seed?.provenance || existingIndex?.projectCanvasSeed || null,
    seedNodeIds: [...seedNodeIds],
    seedEdgeIds: [...seedEdgeIds],
    seedNodeContentSha256: seed
      ? Object.fromEntries(seed.nodes.map((node) => [node.id, sha256(stableStringify(node))]))
      : priorSeedNodeContentSha256,
    seedEdgeContentSha256: seed
      ? Object.fromEntries(seed.edges.map((edge) => [edge.id, sha256(stableStringify(edge))]))
      : priorSeedEdgeContentSha256,
    systemNodeIds: graph.nodes.map((node) => node.id),
    systemEdgeIds: graph.edges.map((edge) => edge.id),
    artifactNodeIds: [...priorArtifactNodeIds].filter((nodeId) => finalNodeIds.has(nodeId)),
    artifactEdgeIds: [...priorArtifactEdgeIds].filter((edgeId) => canvas.edges.some((edge) => edge.id === edgeId)),
    artifacts: Array.isArray(existingIndex?.artifacts) ? existingIndex.artifacts : [],
    writerIntentNodeIds: (existingIndex?.writerIntentNodeIds || []).filter((nodeId) => finalNodeIds.has(nodeId)),
    writerIntentEdgeIds: (existingIndex?.writerIntentEdgeIds || []).filter((edgeId) => canvas.edges.some((edge) => edge.id === edgeId)),
    writerIntentCount: Number(existingIndex?.writerIntentCount) || 0,
    generatedSkillPreferences: canvasSkillPreferenceEntries(canvas),
    generatedSkillPreferenceHash: canvasSkillPreferenceHash(canvas),
    generatedEditableNodeTexts: graph.generatedEditableNodeTexts,
    updatedAt: new Date().toISOString(),
  };
  await atomicWriteText(paths.canvasPath, canvasText);
  await atomicWriteText(paths.indexPath, `${JSON.stringify(index, null, 2)}\n`);
  return {
    created: !existingCanvas,
    updated: Boolean(existingCanvas),
    preserved: false,
    sourceFingerprint,
    canvasSha256,
    nodeCount: validated.nodes.length,
    edgeCount: validated.edges.length,
    ...paths,
  };
}

function generatedArtifactKindLabel(filePath) {
  const extension = path.extname(String(filePath || "")).toLowerCase();
  if ([".mp4", ".mov", ".webm", ".m4v"].includes(extension)) return "视频";
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(extension)) return "图片";
  return "文件";
}

function normalizeArtifactPurposeMap(rawPurposeMap = {}) {
  if (!rawPurposeMap || typeof rawPurposeMap !== "object" || Array.isArray(rawPurposeMap)) return {};
  return Object.fromEntries(Object.entries(rawPurposeMap)
    .map(([name, purpose]) => [String(name || "").trim(), normalizeText(purpose).trim()])
    .filter(([name, purpose]) => name && purpose));
}

async function appendUnitCollaborationCanvasArtifacts(options = {}) {
  const workspaceRoot = assertNonEmptyAbsoluteDirectory("workspaceRoot", options.workspaceRoot);
  const unitRoot = assertNonEmptyAbsoluteDirectory("unitRoot", options.unitRoot);
  if (!isPathInside(workspaceRoot, unitRoot)) throw new Error(`unitRoot 必须位于 workspaceRoot 内：${unitRoot}`);
  const paths = canvasPaths(unitRoot);
  const canvas = parseJsonFileSync(paths.canvasPath, "Unit 共建画布");
  const index = readIndexSync(paths.indexPath);
  if (!canvas || !index) throw new Error("正式产物回填前必须先生成 Unit 共建画布及其索引。");
  assertCanvasDocument(canvas);
  const unitId = String(options.unitId || index.unitId || "").trim();
  const renderJobId = String(options.renderJobId || "r001").trim();
  if (!unitId) throw new Error("正式产物回填前必须提供 unitId。");
  const purposeMap = normalizeArtifactPurposeMap(options.purposeByName);
  const artifactInputs = Array.isArray(options.artifacts) ? options.artifacts : [];
  const artifacts = [];
  for (const entry of artifactInputs) {
    const requestedPath = path.resolve(String(entry?.path || entry || "").trim());
    const stat = fs.lstatSync(requestedPath, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.isSymbolicLink()) throw new Error(`回填画布的正式产物无效：${requestedPath}`);
    const sourcePath = fs.realpathSync.native(requestedPath);
    if (!isPathInside(unitRoot, sourcePath)) throw new Error(`回填画布的正式产物必须位于当前 Unit：${sourcePath}`);
    const file = toPosix(path.relative(workspaceRoot, sourcePath));
    const name = path.basename(sourcePath);
    artifacts.push({
      sourcePath,
      file,
      name,
      kind: generatedArtifactKindLabel(sourcePath),
      purpose: normalizeText(entry?.purpose).trim() || purposeMap[name] || "这是本轮制作生成并用于当前 Unit 的正式产物。",
    });
  }
  if (!artifacts.length) return { updated: false, canvasPath: paths.canvasPath, canvasSha256: index.canvasSha256 || "", nodeCount: canvas.nodes.length, edgeCount: canvas.edges.length };

  const previousArtifactNodeIds = new Set(index.artifactNodeIds || []);
  const previousArtifactNodes = new Map(canvas.nodes.map(node => [node.id, node]));
  for (const node of canvas.nodes) if (node.type === 'file' && artifacts.some(artifact => artifact.file === node.file)) {
    previousArtifactNodeIds.add(node.id);
    for (const edge of canvas.edges) if (edge.toNode === node.id && /^# .*有什么用\n/u.test(previousArtifactNodes.get(edge.fromNode)?.text || '')) previousArtifactNodeIds.add(edge.fromNode);
  }
  const previousArtifactEdgeIds = new Set(index.artifactEdgeIds || []);
  const nodes = canvas.nodes.filter((node) => !previousArtifactNodeIds.has(node.id));
  const edges = canvas.edges.filter((edge) => !previousArtifactEdgeIds.has(edge.id) && !(previousArtifactNodeIds.has(edge.fromNode) && previousArtifactNodeIds.has(edge.toNode)));
  const occupied = nodes.map((node) => node.id).concat(edges.map((edge) => edge.id));
  const makeId = createIdFactory(unitId, occupied);
  const artifactNodes = [];
  const artifactEdges = [];
  const anchor = nodes.find((node) => node.type === "text" && /^#\s*原子技能路径\s*$/mu.test(normalizeText(node.text)))
    || nodes.find((node) => node.type === "text" && /^#\s*具体画面效果\s*$/mu.test(normalizeText(node.text)))
    || nodes.find((node) => node.type === "text");
  if (!anchor) throw new Error("Unit 共建画布缺少可连接正式产物的文字节点。");
  const baseX = Math.max(...nodes.map((node) => Number(node.x || 0) + Number(node.width || 0)), 0) + 220;
  artifacts.forEach((artifact, artifactIndex) => {
    const y = Number(anchor.y || 0) + artifactIndex * 380;
    const priorFile = canvas.nodes.find(node => node.type === 'file' && node.file === artifact.file);
    const priorPurposeId = priorFile && canvas.edges.find(edge => edge.toNode === priorFile.id && previousArtifactNodeIds.has(edge.fromNode))?.fromNode;
    const purposeNode = {
      id: makeId("node", `artifact:${renderJobId}:${artifact.file}:purpose`),
      type: "text", x: baseX, y, width: 430, height: 250, color: artifact.kind === "视频" ? "5" : "2",
      text: `# ${artifact.kind}有什么用\n\n${artifact.name}\n\n${artifact.purpose}`,
    };
    const fileNode = {
      id: makeId("node", `artifact:${renderJobId}:${artifact.file}:file`),
      type: "file", x: baseX + 540, y, width: 420, height: artifact.kind === "视频" ? 236 : 315,
      file: artifact.file,
    };
    if (priorFile) fileNode.id = priorFile.id;
    if (priorPurposeId) purposeNode.id = priorPurposeId;
    for (const node of [purposeNode, fileNode]) {
      const previous = previousArtifactNodes.get(node.id);
      if (previous) {
        for (const key of ['x', 'y', 'width', 'height', 'color', 'customData']) if (previous[key] !== undefined) node[key] = previous[key];
        if (previous.customData?.writerUserEdited && node.type === 'text') node.text = previous.text;
      }
    }
    artifactNodes.push(purposeNode, fileNode);
    artifactEdges.push({
      id: makeId("edge", `artifact:${renderJobId}:${artifact.file}:purpose`),
      fromNode: anchor.id, fromSide: "right", toNode: purposeNode.id, toSide: "left", toEnd: "arrow",
      label: artifact.kind === "视频" ? "最终成片" : "制作生成素材",
    }, {
      id: makeId("edge", `artifact:${renderJobId}:${artifact.file}:file`),
      fromNode: purposeNode.id, fromSide: "right", toNode: fileNode.id, toSide: "left", toEnd: "arrow",
      label: `${artifact.kind}文件`,
    });
  });
  const nextCanvas = { nodes: [...nodes, ...artifactNodes], edges: [...edges, ...artifactEdges] };
  assertCanvasDocument(nextCanvas);
  const canvasText = `${JSON.stringify(nextCanvas, null, "\t")}\n`;
  const canvasSha256 = sha256(Buffer.from(canvasText, "utf8"));
  const nextIndex = {
    ...index,
    canvasSha256,
    artifactNodeIds: artifactNodes.map((node) => node.id),
    artifactEdgeIds: artifactEdges.map((edge) => edge.id),
    artifacts: artifacts.map(({ sourcePath, ...artifact }) => artifact),
    updatedAt: new Date().toISOString(),
  };
  await atomicWriteText(paths.canvasPath, canvasText);
  await atomicWriteText(paths.indexPath, `${JSON.stringify(nextIndex, null, 2)}\n`);
  return { updated: true, canvasPath: paths.canvasPath, indexPath: paths.indexPath, canvasSha256, nodeCount: nextCanvas.nodes.length, edgeCount: nextCanvas.edges.length };
}

function sanitizeAttachmentName(fileName, nodeId, index) {
  const parsed = path.parse(String(fileName || "attachment"));
  const safeStem = (parsed.name || "attachment")
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "attachment";
  const extension = parsed.ext.toLowerCase();
  return `${String(index + 1).padStart(3, "0")}-${nodeId.slice(0, 8)}-${safeStem}${extension}`;
}

function resolveAttachmentSync({ fileValue, workspaceRoot, unitRoot }) {
  const raw = normalizeText(fileValue).trim();
  if (!raw || raw.includes("\u0000")) throw new Error("Canvas 文件节点路径为空或含有非法字符。");
  const lexicalCandidates = path.isAbsolute(raw)
    ? [path.resolve(raw)]
    : [path.resolve(workspaceRoot, ...raw.replace(/\\/g, "/").split("/")), path.resolve(unitRoot, ...raw.replace(/\\/g, "/").split("/"))];
  const roots = [workspaceRoot, unitRoot];
  let missingCandidate = "";
  for (const candidate of [...new Set(lexicalCandidates)]) {
    if (!roots.some((root) => isPathInside(root, candidate))) continue;
    missingCandidate ||= candidate;
    const lstat = fs.lstatSync(candidate, { throwIfNoEntry: false });
    if (!lstat) continue;
    if (lstat.isSymbolicLink()) throw new Error(`Canvas 文件节点不允许符号链接：${raw}`);
    if (!lstat.isFile()) throw new Error(`Canvas 文件节点必须指向普通文件：${raw}`);
    const realCandidate = fs.realpathSync.native(candidate);
    const realRoots = roots.map((root) => fs.realpathSync.native(root));
    if (!realRoots.some((root) => isPathInside(root, realCandidate))) throw new Error(`Canvas 文件节点解析后越出允许目录：${raw}`);
    const projectsRoot = path.join(workspaceRoot, "项目");
    const realProjectsRoot = fs.existsSync(projectsRoot) ? fs.realpathSync.native(projectsRoot) : projectsRoot;
    const realUnitRoot = fs.realpathSync.native(unitRoot);
    if (isPathInside(realProjectsRoot, realCandidate) && !isPathInside(realUnitRoot, realCandidate)) {
      const projectsRelative = path.relative(realProjectsRoot, realCandidate).split(path.sep).filter(Boolean);
      if (projectsRelative.length >= 3 && String(projectsRelative[1] || "").toLowerCase() === "units") {
        throw new Error(`Canvas 文件节点不允许读取其他 Unit：${raw}`);
      }
    }
    const extension = path.extname(realCandidate).toLowerCase();
    if (!ALLOWED_ATTACHMENT_EXTENSIONS.has(extension)) throw new Error(`Canvas 文件节点类型不允许：${extension || "(无扩展名)"}`);
    if (lstat.size > MAX_ATTACHMENT_BYTES) throw new Error(`Canvas 文件节点超过单文件大小上限：${raw}`);
    return { sourcePath: realCandidate, size: lstat.size, mtimeMs: lstat.mtimeMs };
  }
  if (path.isAbsolute(raw) && !roots.some((root) => isPathInside(root, raw))) {
    throw new Error(`Canvas 文件节点越出 workspaceRoot 与 unitRoot：${raw}`);
  }
  throw new Error(`Canvas 文件节点不存在：${raw}${missingCandidate ? `（检查位置：${missingCandidate}）` : ""}`);
}

async function hashOrdinaryFileStable(filePath, expected) {
  const digest = crypto.createHash("sha256");
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => digest.update(chunk));
    stream.on("error", reject);
    stream.on("end", resolve);
  });
  const after = await fsp.lstat(filePath);
  if (!after.isFile() || after.isSymbolicLink()) throw new Error(`附件在读取期间不再是普通文件：${filePath}`);
  if (after.size !== expected.size || after.mtimeMs !== expected.mtimeMs) throw new Error(`附件在生成任务快照时发生变化，请稳定文件后重试：${filePath}`);
  return digest.digest("hex");
}

function hashOrdinaryFileStableSync(filePath, expected) {
  const digest = crypto.createHash("sha256");
  const handle = fs.openSync(filePath, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let offset = 0;
    while (true) {
      const bytesRead = fs.readSync(handle, buffer, 0, buffer.length, offset);
      if (!bytesRead) break;
      digest.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
  } finally {
    fs.closeSync(handle);
  }
  const after = fs.lstatSync(filePath);
  if (!after.isFile() || after.isSymbolicLink()) throw new Error(`附件在读取期间不再是普通文件：${filePath}`);
  if (after.size !== expected.size || after.mtimeMs !== expected.mtimeMs) throw new Error(`附件在生成任务快照时发生变化，请稳定文件后重试：${filePath}`);
  return digest.digest("hex");
}

function excludedProductionArtifactIds(inspected) {
  const excluded = new Set(inspected.index?.artifactNodeIds || []);
  // Writing-stage research and user assets are production inputs, even when
  // the writer published them through the shared artifact-card mechanism.
  const inputIds = new Set(inspected.canvas.nodes.filter((node) => node.type === "file"
    && /(?:^|[\\/])用户选区任务[\\/]/u.test(node.file || "")).map((node) => node.id));
  for (const edge of inspected.canvas.edges) {
    if (inputIds.has(edge.toNode) && excluded.has(edge.fromNode)) inputIds.add(edge.fromNode);
  }
  for (const id of inputIds) excluded.delete(id);
  return excluded;
}

function buildPortableSnapshot(inspected, attachments) {
  const artifactNodeIds = excludedProductionArtifactIds(inspected);
  const artifactEdgeIds = new Set((inspected.index?.artifactEdgeIds || []).filter((id) => {
    const edge = inspected.canvas.edges.find((entry) => entry.id === id);
    return edge && (artifactNodeIds.has(edge.fromNode) || artifactNodeIds.has(edge.toNode));
  }));
  const portableCanvas = JSON.parse(JSON.stringify({
    nodes: inspected.canvas.nodes.filter((node) => !artifactNodeIds.has(node.id)),
    edges: inspected.canvas.edges.filter((edge) => (
      !artifactEdgeIds.has(edge.id)
      && !artifactNodeIds.has(edge.fromNode)
      && !artifactNodeIds.has(edge.toNode)
    )),
  }));
  const attachmentByNode = new Map(attachments.map((entry) => [entry.nodeId, entry]));
  for (const node of portableCanvas.nodes) {
    const attachment = attachmentByNode.get(node.id);
    if (attachment) node.file = attachment.storedRelativePath;
  }
  assertCanvasDocument(portableCanvas);
  const portableCanvasText = `${JSON.stringify(portableCanvas, null, "\t")}\n`;
  const portableCanvasSha256 = sha256(Buffer.from(portableCanvasText, "utf8"));
  const identityHash = sha256(stableStringify({
    // 制作任务只依赖去掉系统成果节点后的冻结画布。工作台在任务完成、
    // 写作同步或重新打开时会更新源 Canvas 的索引/成果节点；这些维护性
    // 变化不能制造一个新的制作版本，否则磁盘上的 Thread、素材和候选
    // 视频会被误判为“旧版本”并让界面退回初始状态。
    portableCanvasSha256,
    attachments: attachments.map(({ nodeId, originalFile, storedRelativePath, size, sha256: attachmentSha256 }) => ({
      nodeId,
      originalFile: toPosix(originalFile),
      storedRelativePath,
      size,
      sha256: attachmentSha256,
    })),
  }));
  return {
    canvasPath: inspected.canvasPath,
    indexPath: inspected.indexPath,
    canvas: inspected.canvas,
    index: inspected.index,
    canvasSourceSha256: inspected.canvasSha256,
    identityHash,
    portableCanvas,
    portableCanvasText,
    portableCanvasSha256,
    attachments,
    nodeCount: inspected.nodeCount,
    edgeCount: inspected.edgeCount,
  };
}

function loadUnitCollaborationCanvasSnapshotSync({ workspaceRoot, unitRoot } = {}) {
  const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot });
  if (!inspected.exists || !inspected.valid) throw new Error(inspected.error || "Unit 共建画布无效。");
  const artifactNodeIds = excludedProductionArtifactIds(inspected);
  const fileNodes = inspected.canvas.nodes.filter((node) => node.type === "file" && !artifactNodeIds.has(node.id));
  if (fileNodes.length > MAX_ATTACHMENT_COUNT) throw new Error(`Canvas 文件节点超过 ${MAX_ATTACHMENT_COUNT} 个。`);
  const attachments = [];
  let totalBytes = 0;
  for (let index = 0; index < fileNodes.length; index += 1) {
    const node = fileNodes[index];
    const resolved = resolveAttachmentSync({ fileValue: node.file, workspaceRoot: inspected.workspaceRoot, unitRoot: inspected.unitRoot });
    totalBytes += resolved.size;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) throw new Error("Canvas 文件节点总大小超过上限。 ");
    attachments.push({
      nodeId: node.id,
      originalFile: node.file,
      sourcePath: resolved.sourcePath,
      storedRelativePath: `${UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR}/${sanitizeAttachmentName(path.basename(resolved.sourcePath), node.id, index)}`,
      size: resolved.size,
      sha256: hashOrdinaryFileStableSync(resolved.sourcePath, resolved),
    });
  }
  return buildPortableSnapshot(inspected, attachments);
}

function resolveUnitSeedAttachmentsSync({ workspaceRoot, unitRoot, seed } = {}) {
  const resolvedWorkspaceRoot = assertNonEmptyAbsoluteDirectory("workspaceRoot", workspaceRoot);
  const resolvedUnitRoot = assertNonEmptyAbsoluteDirectory("unitRoot", unitRoot);
  if (!isPathInside(resolvedWorkspaceRoot, resolvedUnitRoot)) {
    throw new Error(`unitRoot 必须位于 workspaceRoot 内：${resolvedUnitRoot}`);
  }
  if (!seed || typeof seed !== "object" || Array.isArray(seed)) {
    throw new Error("seed 必须是 loadUnitSeedFromProjectCanvasSync 返回的种子对象。");
  }
  const canvas = seed.canvas || { nodes: seed.nodes, edges: seed.edges };
  const validated = assertCanvasDocument(canvas);
  const fileNodes = validated.nodes.filter((node) => node.type === "file");
  if (fileNodes.length > MAX_ATTACHMENT_COUNT) {
    throw new Error(`项目级源 Canvas 的当前 Unit 文件节点超过 ${MAX_ATTACHMENT_COUNT} 个。`);
  }
  const attachments = [];
  let totalBytes = 0;
  for (const node of fileNodes) {
    const resolved = resolveAttachmentSync({
      fileValue: node.file,
      workspaceRoot: resolvedWorkspaceRoot,
      unitRoot: resolvedUnitRoot,
    });
    totalBytes += resolved.size;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new Error("项目级源 Canvas 的当前 Unit 文件节点总大小超过上限。");
    }
    attachments.push({
      nodeId: node.id,
      sourcePath: resolved.sourcePath,
      relativePath: toPosix(path.relative(resolvedWorkspaceRoot, resolved.sourcePath)),
      originalFile: node.file,
      size: resolved.size,
      sha256: hashOrdinaryFileStableSync(resolved.sourcePath, resolved),
    });
  }
  return attachments;
}

async function loadUnitCollaborationCanvasSnapshot({ workspaceRoot, unitRoot } = {}) {
  const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot });
  if (!inspected.exists || !inspected.valid) throw new Error(inspected.error || "Unit 共建画布无效。");
  const canvas = inspected.canvas;
  const artifactNodeIds = excludedProductionArtifactIds(inspected);
  const fileNodes = canvas.nodes.filter((node) => node.type === "file" && !artifactNodeIds.has(node.id));
  if (fileNodes.length > MAX_ATTACHMENT_COUNT) throw new Error(`Canvas 文件节点超过 ${MAX_ATTACHMENT_COUNT} 个。`);
  const attachments = [];
  let totalBytes = 0;
  for (let index = 0; index < fileNodes.length; index += 1) {
    const node = fileNodes[index];
    const resolved = resolveAttachmentSync({ fileValue: node.file, workspaceRoot: inspected.workspaceRoot, unitRoot: inspected.unitRoot });
    totalBytes += resolved.size;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) throw new Error("Canvas 文件节点总大小超过上限。 ");
    const fileSha256 = await hashOrdinaryFileStable(resolved.sourcePath, resolved);
    const storedName = sanitizeAttachmentName(path.basename(resolved.sourcePath), node.id, index);
    const storedRelativePath = `${UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR}/${storedName}`;
    attachments.push({
      nodeId: node.id,
      originalFile: node.file,
      sourcePath: resolved.sourcePath,
      storedRelativePath,
      size: resolved.size,
      sha256: fileSha256,
    });
  }
  return buildPortableSnapshot(inspected, attachments);
}

module.exports = {
  UNIT_COLLABORATION_CANVAS_FILENAME,
  UNIT_COLLABORATION_CANVAS_INDEX_FILENAME,
  UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR,
  UNIT_COLLABORATION_CANVAS_INDEX_SCHEMA_VERSION,
  ALLOWED_ATTACHMENT_EXTENSIONS,
  assertCanvasDocument,
  canvasSkillPreferenceEntries,
  canvasSkillPreferenceEdits,
  canvasSkillPreferenceHash,
  appendUnitCollaborationCanvasArtifacts,
  ensureUnitCollaborationCanvas,
  inspectUnitCollaborationCanvasSync,
  loadUnitCollaborationCanvasSnapshot,
  loadUnitCollaborationCanvasSnapshotSync,
  loadUnitSeedFromProjectCanvasSync,
  resolveUnitSeedAttachmentsSync,
};
