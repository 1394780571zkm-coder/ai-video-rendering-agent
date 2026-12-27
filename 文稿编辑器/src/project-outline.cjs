'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const OUTLINE_FILE = '创作大纲.canvas';

function normalizeOutline(value) {
  if (!value || !Array.isArray(value.nodes) || value.nodes.length > 1000) throw new Error('大纲格式无效，最多支持 1000 张卡片。');
  const ids = new Set();
  let length = 0;
  const nodes = value.nodes.map((node) => {
    if (!node || node.type !== 'text' || typeof node.id !== 'string' || !node.id || node.id.length > 100 || ids.has(node.id) || typeof node.text !== 'string') throw new Error('大纲卡片格式无效。');
    ids.add(node.id);
    length += node.text.length;
    for (const key of ['x', 'y']) {
      if (!Number.isFinite(node[key]) || Math.abs(node[key]) > 100000) throw new Error('大纲卡片位置超出范围。');
    }
    const dimension = (v, fallback) => Number.isFinite(v) && v >= 40 && v <= 10000 ? v : fallback;
    return { id: node.id, type: 'text', text: node.text, x: node.x, y: node.y, width: dimension(node.width, 280), height: dimension(node.height, 190) };
  });
  if (length > 1000000) throw new Error('大纲内容不能超过 100 万字。');
  const source = value.writerOutline || {};
  const finite = (v, fallback, min, max) => Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  if (value.edges !== undefined && (!Array.isArray(value.edges) || value.edges.length > 5000)) throw new Error('大纲连线格式无效。');
  const edgeIds = new Set();
  const sides = new Set(['top', 'right', 'bottom', 'left']);
  const edges = (value.edges || []).map((edge) => {
    if (!edge || typeof edge.id !== 'string' || !edge.id || edge.id.length > 250 || edgeIds.has(edge.id)
      || !ids.has(edge.fromNode) || !ids.has(edge.toNode) || edge.fromNode === edge.toNode
      || !sides.has(edge.fromSide) || !sides.has(edge.toSide)) throw new Error('大纲连线无效，连接的卡片或方向不存在。');
    edgeIds.add(edge.id);
    return { id: edge.id, fromNode: edge.fromNode, fromSide: edge.fromSide, toNode: edge.toNode, toSide: edge.toSide, toEnd: 'arrow' };
  });
  return {
    nodes,
    edges,
    writerOutline: {
      version: 1,
      mode: source.mode === 'canvas' ? 'canvas' : 'text',
      zoom: finite(source.zoom, 1, 0.05, 2),
      panX: finite(source.panX, 36, -100000, 100000),
      panY: finite(source.panY, 36, -100000, 100000),
    },
  };
}

async function readProjectOutline(projectPath) {
  const filePath = path.join(projectPath, OUTLINE_FILE);
  try {
    return { document: normalizeOutline(JSON.parse(await fs.readFile(filePath, 'utf8'))), filePath };
  } catch (error) {
    if (error.code === 'ENOENT') return { document: normalizeOutline({ nodes: [] }), filePath };
    throw new Error(`无法读取创作大纲：${error.message}`);
  }
}

async function saveProjectOutline(projectPath, document) {
  const normalized = normalizeOutline(document);
  const filePath = path.join(projectPath, OUTLINE_FILE);
  const temporary = `${filePath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
    await fs.rename(temporary, filePath);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
  return { filePath, savedAt: new Date().toISOString() };
}

module.exports = { OUTLINE_FILE, normalizeOutline, readProjectOutline, saveProjectOutline };
