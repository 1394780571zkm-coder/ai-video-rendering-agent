'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const {
  UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR,
  UNIT_COLLABORATION_CANVAS_FILENAME,
  UNIT_COLLABORATION_CANVAS_INDEX_FILENAME,
  appendUnitCollaborationCanvasArtifacts,
  assertCanvasDocument,
  ensureUnitCollaborationCanvas,
  inspectUnitCollaborationCanvasSync,
  loadUnitCollaborationCanvasSnapshotSync,
} = require('../../桌面工作台/src/unit-collaboration-canvas.cjs');
const { isSharedAssetRelativePath, readCreativeIntentStore, resolveCreativeIntentAttachmentPath } = require('./creative-intent-store.cjs');

const WRITER_CANVAS_HISTORY_FILE = path.join('.writer', '共建画布修改记录.jsonl');
const MAX_CANVAS_IMPORT_FILES = 30;

const CANVAS_MEDIA_EXTENSIONS = Object.freeze({
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.bmp': 'image',
  '.svg': 'image',
  '.avif': 'image',
  '.mp4': 'video',
  '.mov': 'video',
  '.webm': 'video',
  '.mkv': 'video',
  '.m4v': 'video',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.m4a': 'audio',
  '.aac': 'audio',
  '.flac': 'audio',
  '.ogg': 'audio',
  '.md': 'text',
  '.txt': 'text',
  '.json': 'text',
  '.csv': 'text',
  '.pdf': 'document',
});

function normalizeText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isInside(parentPath, childPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function toPosix(value) {
  return String(value || '').replace(/\\/g, '/');
}

function safeFileName(value) {
  const parsed = path.parse(path.basename(String(value || '图片')));
  const stem = (parsed.name || '图片')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 80) || '图片';
  return `${stem}${parsed.ext.toLowerCase()}`;
}

async function uniqueDestination(directory, fileName) {
  const extension = path.extname(fileName);
  const stem = path.basename(fileName, extension);
  for (let index = 0; index < 1000; index += 1) {
    const candidate = path.join(directory, index ? `${stem}-${index + 1}${extension}` : fileName);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error('共建画布附件目录中存在过多同名文件。');
}

async function atomicWriteText(filePath, content) {
  const target = path.resolve(filePath);
  const temporaryPath = `${target}.${process.pid}.${crypto.randomBytes(5).toString('hex')}.tmp`;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(temporaryPath, content, 'utf8');
  try {
    await fsp.rename(temporaryPath, target);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(String(error.code || ''))) throw error;
    const backupPath = `${temporaryPath}.bak`;
    await fsp.rename(target, backupPath);
    try {
      await fsp.rename(temporaryPath, target);
      await fsp.rm(backupPath, { force: true });
    } catch (installError) {
      if (!fs.existsSync(target)) await fsp.rename(backupPath, target).catch(() => {});
      throw installError;
    }
  } finally {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

function blankBinding(projectId, unitId) {
  return {
    schemaVersion: 1,
    projectId,
    unitId,
    renderJobs: [],
    ownership: [],
  };
}

async function unitNarration(unit) {
  if (typeof unit?.narration === 'string' && unit.narration.trim()) return normalizeText(unit.narration).trim();
  return normalizeText(await fsp.readFile(path.join(unit.unitRoot, '口播文稿.md'), 'utf8')).trim();
}

async function readUnitText(unitRoot, filename) {
  return normalizeText(await fsp.readFile(path.join(unitRoot, filename), 'utf8').catch(() => ''));
}

async function readUnitJson(unitRoot, filename) {
  const content = await fsp.readFile(path.join(unitRoot, filename), 'utf8').catch(() => '');
  if (!content.trim()) return null;
  try { return JSON.parse(content); }
  catch { return null; }
}

async function ensureWriterUnitCanvas(options = {}) {
  const { workspaceRoot, projectId, unit } = options;
  if (!workspaceRoot || !path.isAbsolute(workspaceRoot)) throw new Error('生成共建画布必须提供工作区绝对路径。');
  if (!unit?.unitRoot || !/^u\d{3}$/.test(String(unit.id || ''))) throw new Error('生成共建画布缺少有效 Unit。');
  const narration = await unitNarration(unit);
  const analysisMarkdown = options.analysisMarkdown !== undefined
    ? normalizeText(options.analysisMarkdown)
    : await readUnitText(unit.unitRoot, '词性与语法动画化分析.md');
  const routingMarkdown = options.routingMarkdown !== undefined
    ? normalizeText(options.routingMarkdown)
    : await readUnitText(unit.unitRoot, '原子化技能分支路径.md');
  const planMarkdown = options.planMarkdown !== undefined
    ? normalizeText(options.planMarkdown)
    : await readUnitText(unit.unitRoot, '原子化技能选择与使用规划.md');
  const binding = options.binding || await readUnitJson(unit.unitRoot, '渲染任务.json') || blankBinding(projectId, unit.id);
  const materialState = options.materialState || await readUnitJson(unit.unitRoot, '素材需求.json') || { requirements: [] };
  return ensureUnitCollaborationCanvas({
    workspaceRoot,
    unitRoot: unit.unitRoot,
    projectId: String(projectId || '').trim(),
    unitId: unit.id,
    title: String(unit.title || unit.id),
    narration,
    analysisMarkdown,
    routingMarkdown,
    planMarkdown,
    binding,
    materialState,
  });
}

function idFactory(unitId, occupied = []) {
  const used = new Set(occupied);
  return (key) => {
    let nonce = 0;
    while (true) {
      const id = sha256(`${unitId}|writer-user-intent-canvas|${key}|${nonce}`).slice(0, 16);
      if (!used.has(id)) {
        used.add(id);
        return id;
      }
      nonce += 1;
    }
  };
}

function preserveLayout(next, existing) {
  if (!existing) return next;
  return {
    ...next,
    x: existing.x,
    y: existing.y,
    width: existing.width,
    height: existing.height,
    ...(existing.color !== undefined ? { color: existing.color } : {}),
    ...(existing.customData?.writerUserEdited ? { text: existing.text, label: existing.label, customData: { ...next.customData, writerUserEdited: true } } : {}),
  };
}

async function syncCreativeIntentsToCanvas(options = {}) {
  const { workspaceRoot, projectId, unit } = options;
  let inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot: unit.unitRoot });
  if (!inspected.exists) {
    await ensureWriterUnitCanvas({ workspaceRoot, projectId, unit });
    inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot: unit.unitRoot });
  }
  if (!inspected.exists || !inspected.valid) throw new Error(inspected.error || '当前 Unit 共建画布无效。');
  const narration = await unitNarration(unit);
  const store = options.store || await readCreativeIntentStore({ unitRoot: unit.unitRoot, narration });
  const canvas = inspected.canvas;
  const index = inspected.index || {};
  const oldNodeIds = new Set(index.writerIntentNodeIds || []);
  const oldEdgeIds = new Set(index.writerIntentEdgeIds || []);
  const existingNodeById = new Map(canvas.nodes.map((node) => [node.id, node]));
  const retainedNodes = canvas.nodes.filter((node) => !oldNodeIds.has(node.id));
  const retainedEdges = canvas.edges.filter((edge) => !oldEdgeIds.has(edge.id));
  // Managed IDs must be reusable so repeated saves preserve card positions and user connections.
  const allocateId = idFactory(unit.id, [...retainedNodes.map((node) => node.id), ...retainedEdges.map((edge) => edge.id)]);
  const makeId = (key) => canvas.nodes.find(node => node.customData?.writerIntentKey === key.replace(/^intent:/, ''))?.id || allocateId(key);
  const narrationNode = retainedNodes.find((node) => node.type === 'text' && normalizeText(node.text).trim() === narration)
    || retainedNodes.find((node) => node.type === 'text' && String(node.text || '').trim() === unit.id)
    || retainedNodes.find((node) => node.type === 'text');
  if (!narrationNode) throw new Error('当前 Unit 共建画布缺少可连接用户想法的原文节点。');

  const maxY = Math.max(...retainedNodes.map((node) => Number(node.y || 0) + Number(node.height || 0)), 0);
  const baseX = Number(narrationNode.x || 0) + Number(narrationNode.width || 0) + 180;
  const nodes = [];
  const edges = [];
  const confirmed = (store.intents || []).filter((intent) => intent.status === 'confirmed');
  confirmed.forEach((intent, intentIndex) => {
    const rowY = maxY + 180 + intentIndex * 620;
    const selectionId = makeId(`intent:${intent.intentId}:selection`);
    const ideaId = makeId(`intent:${intent.intentId}:idea`);
    const annotationOnly = ['talking_head', 'provided_video', 'on_camera'].includes(intent.mode);
    const storageOnly = intent.mode === 'store_material';
    const presentationLabel = intent.mode === 'on_camera' ? '真人出镜（红字口播）' : storageOnly ? '储存素材（供未来 AI 生成视频参考）' : ['talking_head', 'provided_video'].includes(intent.mode)
      ? '使用我的视频（含真人出镜、实拍与录屏）'
        : '想法与素材记录（保存时不执行）';
    const fallbackInstruction = storageOnly
      ? '已储存这段原文及关联素材，供未来 AI 生成视频参考。用户尚未填写理解，可随时补充。'
      : intent.mode === 'on_camera'
        ? '这段由用户对着镜头演讲。'
      : annotationOnly
        ? '这段由用户提供真人出镜、实拍或录屏视频，已添加的视频随选区储存。'
        : '已记录这段原文及关联素材，供用户从独立执行窗口发起网页搜索或图片生成时参考。';
    nodes.push(preserveLayout({
      id: selectionId,
      type: 'text',
      x: baseX,
      y: rowY,
      width: 360,
      height: 210,
      color: '2',
      text: `# 用户选中的原文\n\n${intent.sourceText || '（原文范围已失效）'}${(intent.relatedSelections || []).map((anchor, index) => `\n\n## 关联原文 ${index + 2}${anchor.status === 'needs_reanchor' ? '（待核对）' : ''}\n\n${anchor.sourceText}`).join('')}`,
    }, existingNodeById.get(selectionId)));
    nodes.push(preserveLayout({
      id: ideaId,
      type: 'text',
      x: baseX + 500,
      y: rowY,
      width: 460,
      height: 260,
      color: storageOnly ? '3' : intent.mode === 'talking_head' ? '5' : intent.mode === 'provided_video' ? '6' : '4',
      text: `# ${storageOnly ? '储存素材 · 用户的理解' : annotationOnly ? '用户的呈现标注' : '用户的想法与素材记录'}\n\n呈现方式：${presentationLabel}\n\n${intent.instruction || fallbackInstruction}`,
    }, existingNodeById.get(ideaId)));
    edges.push({
      id: makeId(`intent:${intent.intentId}:from-narration`),
      fromNode: narrationNode.id,
      fromSide: 'right',
      toNode: selectionId,
      toSide: 'left',
      toEnd: 'arrow',
      label: '框选范围',
    }, {
      id: makeId(`intent:${intent.intentId}:instruction`),
      fromNode: selectionId,
      fromSide: 'right',
      toNode: ideaId,
      toSide: 'left',
      toEnd: 'arrow',
      label: storageOnly ? '素材说明与理解' : '用户要求',
    });
    const atomicSkill = intent.mode === 'visual_idea' ? intent.atomicSkill : null;
    if (atomicSkill?.skillId) {
      const skillNodeId = makeId(`intent:${intent.intentId}:atomic-skill:${atomicSkill.skillId}`);
      const references = atomicSkill.selectedReferenceId ? [{
        id: atomicSkill.selectedReferenceId,
        name: atomicSkill.selectedReferenceName,
        relativePath: atomicSkill.selectedReferenceRelativePath,
        default: true,
      }] : [];
      nodes.push(preserveLayout({
        id: skillNodeId,
        type: 'group',
        x: baseX + 1120,
        y: rowY,
        width: 720,
        height: 460,
        color: '6',
        label: atomicSkill.title,
        customData: {
          componentType: 'atomic-skill',
          skillId: atomicSkill.skillId,
          skillTitle: atomicSkill.title,
          skillCategory: atomicSkill.category,
          skillDescription: '用户在画面想法中明确选择的原子化技能。',
          skillPath: atomicSkill.relativePath,
          selectedReferenceId: atomicSkill.selectedReferenceId,
          references,
          creativeIntentId: intent.intentId,
        },
      }, existingNodeById.get(skillNodeId)));
      edges.push({
        id: makeId(`intent:${intent.intentId}:atomic-skill-edge:${atomicSkill.skillId}`),
        fromNode: ideaId,
        fromSide: 'right',
        toNode: skillNodeId,
        toSide: 'left',
        toEnd: 'arrow',
        label: '用户选择的原子化技能',
      });
    }
    (intent.attachments || []).forEach((attachment, attachmentIndex) => {
      const fileId = makeId(`intent:${intent.intentId}:attachment:${attachment.attachmentId || attachmentIndex}`);
      const fileNode = preserveLayout({
        id: fileId,
        type: 'file',
        x: baseX + (atomicSkill?.skillId ? 1980 : 1120) + attachmentIndex * 460,
        y: rowY,
        width: 400,
        height: attachment.mediaType === 'video' ? 225 : 300,
        file: toPosix(attachment.relativePath),
        ...(storageOnly ? { color: '6' } : {}),
      }, existingNodeById.get(fileId));
      nodes.push(fileNode);
      edges.push({
        id: makeId(`intent:${intent.intentId}:attachment-edge:${attachment.attachmentId || attachmentIndex}`),
        fromNode: ideaId,
        fromSide: 'right',
        toNode: fileId,
        toSide: 'left',
        toEnd: 'arrow',
        label: attachment.purpose || (storageOnly ? '储存的参考素材' : '用户提供素材'),
      });
    });
  });

  for (const intent of confirmed) for (const role of ['selection', 'idea', ...(intent.attachments || []).map((attachment, i) => `attachment:${attachment.attachmentId || i}`), ...(intent.atomicSkill ? [`atomic-skill:${intent.atomicSkill.skillId}`] : [])]) {
    const key = `${intent.intentId}:${role}`;
    const existing = canvas.nodes.find(node => node.customData?.writerIntentKey === key);
    const id = existing?.id || sha256(`${unit.id}|writer-user-intent-canvas|intent:${key}|0`).slice(0, 16);
    const node = nodes.find(node => node.id === id);
    if (node) node.customData = { ...node.customData, writerIntentKey: key };
  }
  const nextCanvas = { nodes: [...retainedNodes, ...nodes], edges: [...retainedEdges, ...edges] };
  assertCanvasDocument(nextCanvas);
  const canvasText = `${JSON.stringify(nextCanvas, null, '\t')}\n`;
  const canvasSha256 = sha256(Buffer.from(canvasText, 'utf8'));
  const nextIndex = {
    ...index,
    canvasSha256,
    writerIntentNodeIds: nodes.map((node) => node.id),
    writerIntentEdgeIds: edges.map((edge) => edge.id),
    writerIntentCount: confirmed.length,
    updatedAt: new Date().toISOString(),
  };
  await Promise.all([
    atomicWriteText(inspected.canvasPath, canvasText),
    atomicWriteText(inspected.indexPath, `${JSON.stringify(nextIndex, null, 2)}\n`),
  ]);
  return {
    canvasPath: inspected.canvasPath,
    indexPath: inspected.indexPath,
    canvasSha256,
    nodeCount: nextCanvas.nodes.length,
    edgeCount: nextCanvas.edges.length,
    intentCount: confirmed.length,
  };
}

function comparableNode(node) {
  if (!node) return null;
  return {
    type: node.type,
    text: node.text,
    file: node.file,
    url: node.url,
    label: node.label,
    customData: node.customData,
  };
}

function comparableEdge(edge) {
  if (!edge) return null;
  return {
    fromNode: edge.fromNode,
    fromSide: edge.fromSide,
    fromEnd: edge.fromEnd,
    toNode: edge.toNode,
    toSide: edge.toSide,
    toEnd: edge.toEnd,
    label: edge.label,
  };
}

function layoutNode(node) {
  if (!node) return null;
  return { x: node.x, y: node.y, width: node.width, height: node.height, color: node.color };
}

function jsonEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function diffCanvas(previous, next) {
  const previousNodes = new Map((previous.nodes || []).map((node) => [node.id, node]));
  const nextNodes = new Map((next.nodes || []).map((node) => [node.id, node]));
  const previousEdges = new Map((previous.edges || []).map((edge) => [edge.id, edge]));
  const nextEdges = new Map((next.edges || []).map((edge) => [edge.id, edge]));
  const addedNodes = [...nextNodes.keys()].filter((id) => !previousNodes.has(id));
  const removedNodes = [...previousNodes.keys()].filter((id) => !nextNodes.has(id));
  const semanticNodeChanges = [...nextNodes.keys()].filter((id) => previousNodes.has(id)
    && !jsonEqual(comparableNode(previousNodes.get(id)), comparableNode(nextNodes.get(id))));
  const layoutNodeChanges = [...nextNodes.keys()].filter((id) => previousNodes.has(id)
    && !jsonEqual(layoutNode(previousNodes.get(id)), layoutNode(nextNodes.get(id))));
  const addedEdges = [...nextEdges.keys()].filter((id) => !previousEdges.has(id));
  const removedEdges = [...previousEdges.keys()].filter((id) => !nextEdges.has(id));
  const changedEdges = [...nextEdges.keys()].filter((id) => previousEdges.has(id)
    && !jsonEqual(comparableEdge(previousEdges.get(id)), comparableEdge(nextEdges.get(id))));
  const semanticChanged = Boolean(addedNodes.length || removedNodes.length || semanticNodeChanges.length || addedEdges.length || removedEdges.length || changedEdges.length);
  const layoutChanged = Boolean(layoutNodeChanges.length);
  const summaryParts = [];
  if (addedNodes.length) summaryParts.push(`新增 ${addedNodes.length} 个节点`);
  if (removedNodes.length) summaryParts.push(`删除 ${removedNodes.length} 个节点`);
  if (semanticNodeChanges.length) summaryParts.push(`修改 ${semanticNodeChanges.length} 个节点内容`);
  if (addedEdges.length) summaryParts.push(`新增 ${addedEdges.length} 条连线`);
  if (removedEdges.length) summaryParts.push(`删除 ${removedEdges.length} 条连线`);
  if (changedEdges.length) summaryParts.push(`修改 ${changedEdges.length} 条连线`);
  if (layoutNodeChanges.length) summaryParts.push(`调整 ${layoutNodeChanges.length} 个节点的排版或颜色`);
  return {
    semanticChanged,
    layoutChanged,
    changed: semanticChanged || layoutChanged,
    summary: summaryParts.length ? summaryParts.join('、') : '画布内容没有变化',
    addedNodes,
    removedNodes,
    semanticNodeChanges,
    layoutNodeChanges,
    addedEdges,
    removedEdges,
    changedEdges,
  };
}

function resolveUnitCanvasFile(workspaceRoot, unitRoot, fileValue, node = {}) {
  const raw = String(fileValue || '').trim();
  if (!raw || path.isAbsolute(raw)) throw new Error(`Canvas 文件节点必须引用当前 Unit 内的相对路径：${raw || '(empty)'}`);
  if (isSharedAssetRelativePath(raw)) {
    const sharedPath = resolveCreativeIntentAttachmentPath(unitRoot, raw);
    const sharedDir = sharedPath ? path.dirname(sharedPath) : '';
    const stat = sharedPath ? fs.lstatSync(sharedPath, { throwIfNoEntry: false }) : null;
    if (sharedPath && stat?.isFile() && !stat.isSymbolicLink() && stat.size > 0 && isInside(fs.realpathSync(sharedDir), fs.realpathSync(sharedPath))) {
      return sharedPath;
    }
    throw new Error(`Canvas 文件节点没有指向有效的项目通用素材：${raw}`);
  }
  const parts = raw.replace(/\\/g, '/').split('/').filter(Boolean);
  const candidates = [path.resolve(workspaceRoot, ...parts), path.resolve(unitRoot, ...parts)];
  let sharedRoot = '';
  const sharedOwner = node.customData?.sharedIntentOwner;
  const sharedId = node.customData?.sharedIntentId;
  if (/^u\d{3}$/.test(sharedOwner || '') && /^[a-zA-Z0-9_-]+$/.test(sharedId || '')) {
    const ownerRoot = path.join(path.dirname(unitRoot), sharedOwner);
    const { parseCreativeIntentMarkdown } = require('./creative-intent-store.cjs');
    const ownerStore = parseCreativeIntentMarkdown(fs.readFileSync(path.join(ownerRoot, '用户创作意图.md'), 'utf8'), { unitRoot: ownerRoot });
    const intent = ownerStore.intents.find(item => item.intentId === sharedId);
    const narration = fs.readFileSync(path.join(unitRoot, '口播文稿.md'), 'utf8');
    if (intent?.relatedSelections.some(anchor => anchor.status === 'confirmed' && narration.includes(anchor.sourceText))) sharedRoot = ownerRoot;
  }
  for (const candidate of candidates) {
    const owner = isInside(unitRoot, candidate) ? unitRoot : sharedRoot && [path.join(sharedRoot, '素材', '用户创作意图', sharedId), path.join(sharedRoot, '输出结果', '用户选区任务', sharedId)].some(root => isInside(root, candidate)) ? sharedRoot : '';
    if (!owner) continue;
    const stat = fs.lstatSync(candidate, { throwIfNoEntry: false });
    if (stat?.isFile() && !stat.isSymbolicLink() && stat.size > 0 && isInside(fs.realpathSync(owner), fs.realpathSync(candidate))) return candidate;
  }
  throw new Error(`Canvas 文件节点没有指向当前 Unit 内的安全文件：${raw}`);
}

async function saveWriterUnitCanvas(options = {}) {
  const { workspaceRoot, unit, canvas, expectedCanvasSha256 = '' } = options;
  const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot: unit?.unitRoot });
  if (!inspected.exists || !inspected.valid) throw new Error(inspected.error || '当前 Unit 共建画布无效。');
  if (expectedCanvasSha256 && expectedCanvasSha256 !== inspected.canvasSha256) {
    const error = new Error('画布已被其他任务更新，请重新打开后再保存，避免覆盖新结果。');
    error.code = 'WRITER_CANVAS_CONFLICT';
    throw error;
  }
  assertCanvasDocument(canvas);
  for (const node of canvas.nodes || []) {
    if (node.type === 'file') resolveUnitCanvasFile(workspaceRoot, unit.unitRoot, node.file, node);
  }
  const diff = diffCanvas(inspected.canvas, canvas);
  if (!diff.changed) return { ...diff, canvasPath: inspected.canvasPath, canvasSha256: inspected.canvasSha256 };
  for (const node of canvas.nodes) {
    const previous = inspected.canvas.nodes.find(item => item.id === node.id);
    if (previous && node.type === 'text' && previous.text !== node.text) node.customData = { ...node.customData, writerUserEdited: true };
  }
  const canvasText = `${JSON.stringify(canvas, null, '\t')}\n`;
  const canvasSha256 = sha256(Buffer.from(canvasText, 'utf8'));
  const index = {
    ...(inspected.index || {}),
    canvasSha256,
    lastUserSave: {
      savedAt: new Date().toISOString(),
      semanticChanged: diff.semanticChanged,
      layoutChanged: diff.layoutChanged,
      summary: diff.summary,
    },
    updatedAt: new Date().toISOString(),
  };
  await Promise.all([
    atomicWriteText(inspected.canvasPath, canvasText),
    atomicWriteText(inspected.indexPath, `${JSON.stringify(index, null, 2)}\n`),
  ]);
  const historyPath = path.join(unit.unitRoot, WRITER_CANVAS_HISTORY_FILE);
  await fsp.mkdir(path.dirname(historyPath), { recursive: true });
  await fsp.appendFile(historyPath, `${JSON.stringify({
    schemaVersion: 1,
    unitId: unit.id,
    savedAt: new Date().toISOString(),
    previousCanvasSha256: inspected.canvasSha256,
    canvasSha256,
    ...diff,
  })}\n`, 'utf8');
  return { ...diff, canvasPath: inspected.canvasPath, canvasSha256, nodeCount: canvas.nodes.length, edgeCount: canvas.edges.length };
}

async function importWriterCanvasFiles(options = {}) {
  const { workspaceRoot, unit, filePaths = [] } = options;
  if (!unit?.unitRoot) throw new Error('导入画布图片缺少当前 Unit。');
  const sources = [...new Set(filePaths.map((entry) => path.resolve(String(entry || ''))).filter(Boolean))].slice(0, MAX_CANVAS_IMPORT_FILES);
  if (!sources.length) return { files: [] };
  const destinationRoot = path.join(unit.unitRoot, ...UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR.split('/'));
  if (!isInside(unit.unitRoot, destinationRoot)) throw new Error('共建画布附件目录越出当前 Unit。');
  await fsp.mkdir(destinationRoot, { recursive: true });
  const files = [];
  for (const source of sources) {
    const stat = await fsp.lstat(source).catch(() => null);
    if (!stat?.isFile() || stat.isSymbolicLink() || stat.size <= 0) throw new Error(`拖入文件不是安全的非空普通文件：${source}`);
    const extension = path.extname(source).toLowerCase();
    const mediaType = CANVAS_MEDIA_EXTENSIONS[extension];
    if (!mediaType) {
      throw new Error(`共建画布不支持这种文件类型：${path.basename(source)}`);
    }
    const destination = await uniqueDestination(destinationRoot, safeFileName(source));
    await fsp.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    files.push({
      name: path.basename(destination),
      path: destination,
      file: toPosix(path.relative(workspaceRoot, destination)),
      size: stat.size,
      mediaType,
    });
  }
  return { files };
}

async function saveWriterCanvasClipboardImage(options = {}) {
  const { workspaceRoot, unit, pngBuffer } = options;
  if (!unit?.unitRoot) throw new Error('保存剪贴板图片缺少当前 Unit。');
  const bytes = Buffer.isBuffer(pngBuffer) ? pngBuffer : Buffer.from(pngBuffer || '');
  if (!bytes.length) return { files: [] };
  if (bytes.length > 100 * 1024 * 1024) throw new Error('剪贴板图片超过 100 MB，无法放入画布。');
  const destinationRoot = path.join(unit.unitRoot, ...UNIT_COLLABORATION_CANVAS_ATTACHMENT_DIR.split('/'));
  if (!isInside(unit.unitRoot, destinationRoot)) throw new Error('共建画布附件目录越出当前 Unit。');
  await fsp.mkdir(destinationRoot, { recursive: true });
  const destination = await uniqueDestination(destinationRoot, safeFileName(`粘贴-${Date.now()}.png`));
  await fsp.writeFile(destination, bytes, { flag: 'wx' });
  return {
    files: [{
      name: path.basename(destination),
      path: destination,
      file: toPosix(path.relative(workspaceRoot, destination)),
      size: bytes.length,
      mediaType: 'image',
    }],
  };
}

function publicWriterUnitCanvas(options = {}) {
  const { workspaceRoot, unit } = options;
  const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot: unit?.unitRoot });
  if (!inspected.exists || !inspected.valid) throw new Error(inspected.error || '当前 Unit 共建画布无效。');
  const resolvedFiles = {};
  for (const node of inspected.canvas.nodes || []) {
    if (node.type !== 'file') continue;
    try {
      resolvedFiles[node.id] = resolveUnitCanvasFile(workspaceRoot, unit.unitRoot, node.file, node);
    } catch {
      resolvedFiles[node.id] = '';
    }
  }
  return {
    unitId: unit.id,
    canvasPath: inspected.canvasPath,
    canvasSha256: inspected.canvasSha256,
    canvas: inspected.canvas,
    resolvedFiles,
    nodeCount: inspected.nodeCount,
    edgeCount: inspected.edgeCount,
  };
}

function writerUnitCanvasKnowledge(options = {}) {
  const { workspaceRoot, unit } = options;
  const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot: unit?.unitRoot });
  if (!inspected.exists || !inspected.valid) return { exists: false, identityHash: '', sources: [], attachments: [] };
  const snapshot = loadUnitCollaborationCanvasSnapshotSync({ workspaceRoot, unitRoot: unit.unitRoot });
  const graphLines = [
    '===== 当前 Unit 的用户与智能体共建画布 =====',
    '这份 Canvas 只属于当前 Unit。节点文字、文件和连线表达用户确认的画面关系；坐标、大小与颜色只负责排版。',
    '保存后的语义改动必须参与这次重新分析，不能静默忽略，也不能借用其他 Unit。',
    '',
    ...snapshot.portableCanvas.nodes.map((node, index) => {
      const content = node.type === 'text' ? node.text : node.type === 'file' ? node.file : node.type === 'link' ? node.url : node.label;
      const customData = node.customData && typeof node.customData === 'object'
        ? `\nCUSTOM_DATA ${JSON.stringify(node.customData)}`
        : '';
      return `NODE ${String(index + 1).padStart(3, '0')} id=${node.id} type=${node.type}${node.color ? ` color=${node.color}` : ''}\n${content || '（空）'}${customData}`;
    }),
    '',
    ...snapshot.portableCanvas.edges.map((edge, index) => `EDGE ${String(index + 1).padStart(3, '0')} ${edge.fromNode} -> ${edge.toNode}${edge.label ? ` label=${edge.label}` : ''}`),
    '===== 当前 Unit 共建画布结束 =====',
  ];
  const sources = [{
    sourcePath: snapshot.canvasPath,
    relativePath: toPosix(path.relative(workspaceRoot, snapshot.canvasPath)),
    bytes: Buffer.byteLength(graphLines.join('\n'), 'utf8'),
    mediaType: 'canvas; role=user-editable-unit-collaboration',
    content: graphLines.join('\n'),
  }];
  for (const attachment of snapshot.attachments || []) {
    const extension = path.extname(attachment.sourcePath).toLowerCase();
    const textReadable = ['.md', '.txt', '.json', '.csv'].includes(extension);
    sources.push({
      sourcePath: attachment.sourcePath,
      relativePath: toPosix(path.relative(workspaceRoot, attachment.sourcePath)),
      bytes: attachment.size,
      mediaType: textReadable
        ? 'text; role=unit-canvas-attachment'
        : CANVAS_MEDIA_EXTENSIONS[extension] === 'video'
          ? 'video; role=unit-canvas-attachment'
          : CANVAS_MEDIA_EXTENSIONS[extension] === 'audio'
            ? 'audio; role=unit-canvas-attachment'
            : 'image; role=unit-canvas-attachment',
      content: textReadable ? fs.readFileSync(attachment.sourcePath, 'utf8') : '',
    });
  }
  return { exists: true, identityHash: snapshot.identityHash, canvasSha256: inspected.canvasSha256, sources, attachments: snapshot.attachments || [] };
}

async function syncWriterCanvasProducts(options = {}) {
  const { workspaceRoot, unit, products = [], renderJobId = 'writer-products' } = options;
  const artifacts = [];
  const seen = new Set();
  for (const product of products) {
    const candidate = path.resolve(String(product?.path || product?.outputPath || product?.filePath || ''));
    if (!candidate || seen.has(candidate) || !isInside(unit.unitRoot, candidate)) continue;
    const stat = await fsp.lstat(candidate).catch(() => null);
    if (!stat?.isFile() || stat.isSymbolicLink() || stat.size <= 0) continue;
    seen.add(candidate);
    artifacts.push({ path: candidate, purpose: String(product.usage || product.title || '用户选区任务生成的当前 Unit 成果。') });
  }
  if (!artifacts.length) return { updated: false };
  return appendUnitCollaborationCanvasArtifacts({ workspaceRoot, unitRoot: unit.unitRoot, unitId: unit.id, renderJobId, artifacts });
}

module.exports = {
  WRITER_CANVAS_HISTORY_FILE,
  diffCanvas,
  ensureWriterUnitCanvas,
  importWriterCanvasFiles,
  publicWriterUnitCanvas,
  saveWriterCanvasClipboardImage,
  saveWriterUnitCanvas,
  syncCreativeIntentsToCanvas,
  syncWriterCanvasProducts,
  writerUnitCanvasKnowledge,
};
