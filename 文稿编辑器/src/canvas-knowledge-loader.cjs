'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');

const CANVAS_RELATIVE_PATH = Object.freeze([
  '视频渲染实验室',
  '口播文稿动画化',
  '第二步动画写入',
  '单元文稿动画化.canvas',
]);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function normalizeText(value) {
  return String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function isInside(parentPath, childPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function canvasPathForWorkspace(workspaceRoot, overridePath) {
  const target = path.resolve(overridePath || path.join(workspaceRoot, ...CANVAS_RELATIVE_PATH));
  invariant(isInside(workspaceRoot, target), `Canvas 路径越出工作区：${target}`);
  return target;
}

function validateCanvasShape(canvas, canvasPath = 'Canvas') {
  invariant(canvas && typeof canvas === 'object' && !Array.isArray(canvas), `${canvasPath} 必须是 JSON 对象。`);
  invariant(Array.isArray(canvas.nodes), `${canvasPath}.nodes 必须是数组。`);
  invariant(Array.isArray(canvas.edges), `${canvasPath}.edges 必须是数组。`);
  const ids = new Set();
  for (const [index, node] of canvas.nodes.entries()) {
    invariant(node && typeof node === 'object' && !Array.isArray(node), `Canvas 节点 ${index} 无效。`);
    invariant(typeof node.id === 'string' && node.id.trim(), `Canvas 节点 ${index} 缺少 id。`);
    invariant(!ids.has(node.id), `Canvas 节点 ID 重复：${node.id}`);
    invariant(['text', 'file', 'link', 'group'].includes(node.type), `Canvas 节点 ${node.id} 类型无效：${node.type}`);
    ids.add(node.id);
  }
  const edgeIds = new Set();
  for (const [index, edge] of canvas.edges.entries()) {
    invariant(edge && typeof edge === 'object' && !Array.isArray(edge), `Canvas 连线 ${index} 无效。`);
    invariant(typeof edge.id === 'string' && edge.id.trim(), `Canvas 连线 ${index} 缺少 id。`);
    invariant(!edgeIds.has(edge.id), `Canvas 连线 ID 重复：${edge.id}`);
    invariant(ids.has(edge.fromNode), `Canvas 连线 ${edge.id} 的起点不存在：${edge.fromNode}`);
    invariant(ids.has(edge.toNode), `Canvas 连线 ${edge.id} 的终点不存在：${edge.toNode}`);
    edgeIds.add(edge.id);
  }
  return { nodeCount: canvas.nodes.length, edgeCount: canvas.edges.length, nodeIds: ids };
}

function orderedNodes(nodes) {
  return [...nodes].sort((left, right) => (
    Number(left.y || 0) - Number(right.y || 0)
    || Number(left.x || 0) - Number(right.x || 0)
    || String(left.id).localeCompare(String(right.id))
  ));
}

function nodeContent(node) {
  if (node.type === 'text') return normalizeText(node.text).trim();
  if (node.type === 'file') return normalizeText(node.file).trim();
  if (node.type === 'link') return normalizeText(node.url).trim();
  return normalizeText(node.label).trim();
}

async function linkedSource(workspaceRoot, canvasDirectory, node) {
  const raw = normalizeText(node.file).trim();
  if (!raw) return null;
  const candidates = [path.resolve(workspaceRoot, raw), path.resolve(canvasDirectory, raw)];
  let target = null;
  let stat = null;
  for (const candidate of candidates) {
    if (!isInside(workspaceRoot, candidate)) continue;
    const candidateStat = await fsp.lstat(candidate).catch(() => null);
    if (candidateStat?.isFile() && !candidateStat.isSymbolicLink()) {
      target = candidate;
      stat = candidateStat;
      break;
    }
  }
  invariant(target && stat, `Canvas 链接文件不存在或不安全：${raw}`);
  const extension = path.extname(target).toLowerCase();
  const readableText = new Set(['.md', '.txt', '.json', '.canvas', '.csv', '.tsv']);
  return {
    sourcePath: target,
    relativePath: path.relative(workspaceRoot, target).split(path.sep).join('/'),
    bytes: stat.size,
    mediaType: readableText.has(extension) ? 'text' : extension.match(/^\.(png|jpe?g|webp|gif|bmp)$/) ? 'image' : 'file',
    content: readableText.has(extension) ? normalizeText(await fsp.readFile(target, 'utf8')) : '',
  };
}

function renderGraphContext(canvas, canvasPath) {
  const nodeLines = orderedNodes(canvas.nodes).map((node, index) => {
    const content = nodeContent(node);
    const metadata = [
      `id=${node.id}`,
      `type=${node.type}`,
      node.color !== undefined ? `color=${node.color}` : '',
      `x=${Number(node.x || 0)}`,
      `y=${Number(node.y || 0)}`,
    ].filter(Boolean).join(' ');
    return [`### NODE ${String(index + 1).padStart(3, '0')} [${metadata}]`, content || '(无文字内容)'].join('\n');
  });
  const edgeLines = canvas.edges.map((edge, index) => (
    `${String(index + 1).padStart(3, '0')}. ${edge.fromNode} -> ${edge.toNode}`
      + `${edge.fromSide ? ` fromSide=${edge.fromSide}` : ''}`
      + `${edge.toSide ? ` toSide=${edge.toSide}` : ''}`
      + `${edge.label ? ` label=${normalizeText(edge.label).trim()}` : ''}`
  ));
  return [
    '===== SUPPLEMENTAL BUSINESS KNOWLEDGE: 单元文稿动画化 Canvas =====',
    `Canvas 绝对路径：${canvasPath}`,
    '以下节点文字与连线共同组成一张知识图谱。不能把节点当作互不相关的列表；连线表示语义推导、分类、细化和最终技能路由。',
    '',
    '## 全部节点（按画布位置排序）',
    '',
    ...nodeLines,
    '',
    '## 全部连线',
    '',
    ...edgeLines,
    '===== END SUPPLEMENTAL BUSINESS KNOWLEDGE: 单元文稿动画化 Canvas =====',
  ].join('\n');
}

async function loadCanvasKnowledge(workspaceRoot, options = {}) {
  invariant(workspaceRoot && path.isAbsolute(workspaceRoot), '必须提供工作区绝对路径。');
  const canvasPath = canvasPathForWorkspace(workspaceRoot, options.canvasPath);
  const raw = normalizeText(await fsp.readFile(canvasPath, 'utf8'));
  let canvas;
  try {
    canvas = JSON.parse(raw);
  } catch (error) {
    throw new Error(`单元文稿动画化 Canvas 不是合法 JSON：${error.message}`);
  }
  const validation = validateCanvasShape(canvas, canvasPath);
  const canvasDirectory = path.dirname(canvasPath);
  const linkedFiles = [];
  for (const node of canvas.nodes.filter((entry) => entry.type === 'file')) {
    linkedFiles.push(await linkedSource(workspaceRoot, canvasDirectory, node));
  }
  const graphContext = renderGraphContext(canvas, canvasPath);
  const sources = [{
    sourcePath: canvasPath,
    relativePath: path.relative(workspaceRoot, canvasPath).split(path.sep).join('/'),
    bytes: Buffer.byteLength(raw, 'utf8'),
    mediaType: 'canvas',
    content: graphContext,
  }, ...linkedFiles];
  return {
    canvasPath,
    ...validation,
    fileNodeCount: linkedFiles.length,
    linkedFiles,
    sources,
    totalBytes: sources.reduce((sum, source) => sum + Number(source.bytes || Buffer.byteLength(source.content || '', 'utf8')), 0),
  };
}

module.exports = {
  CANVAS_RELATIVE_PATH,
  canvasPathForWorkspace,
  loadCanvasKnowledge,
  renderGraphContext,
  validateCanvasShape,
};
