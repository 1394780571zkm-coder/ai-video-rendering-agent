'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { BASELINE_FILE, prepareNarrationTiming } = require('./narration-unit-sync.cjs');

const {
  CREATIVE_INTENT_FILENAME,
  creativeIntentExecutionHash,
  emptyStore: emptyCreativeIntentStore,
  isSharedAssetRelativePath,
  readCreativeIntentStore,
  reanchorCreativeIntentStore,
  renderCreativeIntentMarkdown,
  resolveCreativeIntentAttachmentPath,
  writeCreativeIntentStore,
} = require('./creative-intent-store.cjs');
const {
  UNIT_COLLABORATION_CANVAS_FILENAME,
  UNIT_COLLABORATION_CANVAS_INDEX_FILENAME,
  inspectUnitCollaborationCanvasSync,
} = require('../../桌面工作台/src/unit-collaboration-canvas.cjs');

const USER_SELECTION_WORKSPACE_ID = 'user-intent-selections';

const PROJECT_SCHEMA_VERSION = 1;
const WRITER_INDEX_SCHEMA_VERSION = 1;
const PROJECTS_DIRECTORY = '项目';
const UNITS_DIRECTORY = 'units';
const INTERNAL_DIRECTORY = '.writer';
const WRITER_INDEX_FILE = 'writer-units.json';
const PREPARATION_STATE_FILE = '写作准备状态.json';
const UNIT_DELETION_GRACE_MS = 60_000;
const STALE_PLANNING_FILES = Object.freeze([
  '词性与语法动画化分析.md',
  '原子化技能分支路径.md',
  '原子化技能选择与使用规划.md',
  '素材需求.json',
  '素材需求.md',
  '渲染任务.json',
  '渲染执行报告.md',
]);

function invariant(condition, message) {
  if (condition) return;
  const error = new Error(message);
  error.code = 'WRITER_WORKBENCH_ADAPTER_FAILED';
  throw error;
}

function normalizeText(value) {
  return String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function isInside(parentPath, childPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function preservedUserSelectionWorkspace(existingState, intents = []) {
  const intentById = new Map(intents.map((intent) => [intent.intentId, intent]));
  const expectedHash = (intent) => creativeIntentExecutionHash({ ...intent, status: 'confirmed', relatedSelections: (intent.relatedSelections || []).map((anchor) => ({ ...anchor, status: 'confirmed' })) });
  const selectionWorkspaces = (existingState?.skillWorkspaces || [])
    .filter((workspace) => String(workspace.skillId || workspace.id || '').startsWith('user-intent-'));
  if (!selectionWorkspaces.length) return null;
  const workItems = selectionWorkspaces.flatMap((workspace) => workspace.workItems || []).filter((item) => {
    const intent = intentById.get(String(item.intentId || ''));
    if (!intent) return false;
    if (intent.status !== 'confirmed' && ['queued', 'running'].includes(item.status)) return false;
    if (item.intentVersionHash) return item.intentVersionHash === expectedHash(intent);
    return String(item.instruction || '').trim() === String(intent.instruction || '').trim()
      && String(item.sourceText || '').trim() === String(intent.sourceText || '').trim();
  }).map((item) => ({ ...item, anchorStatus: intentById.get(item.intentId)?.status,
    purgeAfter: intentById.get(item.intentId)?.orphanedAt ? Date.parse(intentById.get(item.intentId).orphanedAt) + 60_000 : null }));
  const validIntentIds = new Set(workItems.map((item) => item.intentId));
  const products = selectionWorkspaces.flatMap((workspace) => workspace.products || []).filter((product) => {
    const intentId = String(product.intentId || product.locationTag?.intentId || '');
    return intentById.has(intentId) && (validIntentIds.has(intentId) || !product.intentVersionHash || product.intentVersionHash === expectedHash(intentById.get(intentId)));
  }).map((product) => { const intent = intentById.get(product.intentId || product.locationTag?.intentId); return { ...product, anchorStatus: intent?.status,
    purgeAfter: intent?.orphanedAt ? Date.parse(intent.orphanedAt) + 60_000 : null }; });
  if (!workItems.length && !products.length) return null;
  const creativeIntentIds = [...new Set([...workItems.map((item) => item.intentId), ...products.map((product) => product.intentId || product.locationTag?.intentId)].filter(Boolean))];
  const status = workItems.some((item) => ['queued', 'running'].includes(item.status))
    ? 'running'
    : workItems.some((item) => ['failed', 'blocked'].includes(item.status)) ? 'failed' : 'completed';
  return {
    id: USER_SELECTION_WORKSPACE_ID,
    skillId: USER_SELECTION_WORKSPACE_ID,
    title: '执行窗口',
    skillPath: '',
    skillRoot: '',
    creativeIntentIds,
    creativeIntentRanges: creativeIntentIds.map((intentId) => {
      const intent = intentById.get(intentId);
      return { intentId, start: intent?.start || 0, end: intent?.end || 0 };
    }),
    status,
    message: status === 'completed' ? `已完成 ${workItems.length} 个选区任务。` : '选区任务正在独立处理。',
    workItems,
    products,
  };
}

function safeFolderName(value) {
  let result = String(value || '未命名文稿')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '－')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 72);
  if (!result || /^\.{1,2}$/.test(result) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(result)) {
    result = `文稿-${sha256(value).slice(0, 8)}`;
  }
  return result;
}

function exactProjectFolderName(value) {
  const name = String(value || '').trim();
  invariant(name && name.length <= 80, '项目名称不能为空且不能超过 80 个字符。');
  invariant(!/[<>:"/\\|?*\u0000-\u001f]/u.test(name), '项目名称包含 Windows 不允许的字符。');
  invariant(!/[. ]$/u.test(name) && !/^\.{1,2}$/u.test(name), '项目名称不能以句点或空格结尾。');
  invariant(!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(name), '项目名称是 Windows 保留名称。');
  return name;
}

async function atomicWriteFile(filePath, content) {
  const target = path.resolve(filePath);
  const temporary = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`,
  );
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(temporary, content);
  try {
    await fsp.rename(temporary, target);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
    await fsp.rm(target, { force: true });
    await fsp.rename(temporary, target);
  } finally {
    await fsp.rm(temporary, { force: true }).catch(() => {});
  }
}

async function atomicWriteText(filePath, content) {
  await atomicWriteFile(filePath, Buffer.from(String(content), 'utf8'));
}

async function atomicWriteJson(filePath, value) {
  await atomicWriteText(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

async function readJson(filePath, fallback = null) {
  try {
    return JSON.parse((await fsp.readFile(filePath, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw new Error(`JSON 文件损坏：${filePath}：${error.message}`);
  }
}

async function readText(filePath, fallback = '') {
  try {
    return normalizeText(await fsp.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function trimmedSpan(text, start, end) {
  while (start < end && /\s/u.test(text[start])) start += 1;
  while (end > start && /\s/u.test(text[end - 1])) end -= 1;
  return { start, end, text: text.slice(start, end) };
}

function parseMarkdownUnits(value, options = {}) {
  const text = normalizeText(value);
  const includeTrailingUnit = options.includeTrailingUnit !== false;
  const blocks = [];
  const separator = /\n[\t ]*\n+/g;
  let cursor = 0;
  let match;
  while ((match = separator.exec(text))) {
    const block = trimmedSpan(text, cursor, match.index);
    if (block.text.trim()) blocks.push({ ...block, hash: sha256(block.text) });
    cursor = separator.lastIndex;
  }
  const finalBlock = trimmedSpan(text, cursor, text.length);
  if (includeTrailingUnit && finalBlock.text.trim()) blocks.push({ ...finalBlock, hash: sha256(finalBlock.text) });
  return blocks.map((block, index) => ({ ...block, order: index + 1 }));
}

function keepExistingTrailingUnit(blocks, oldUnits, sourceText) {
  const trailing = blocks.at(-1);
  if (!trailing || !trailing.text.trim()) return blocks;
  const hasBlankLineAfter = /^\n[\t ]*\n/u.test(String(sourceText || '').slice(trailing.end));
  if (hasBlankLineAfter) return blocks;
  const expectedOrder = blocks.length;
  const previous = (oldUnits || []).find((unit) => Number(unit.order) === expectedOrder);
  if (!previous) return blocks.slice(0, -1);
  if (previous.textHash === trailing.hash || rewriteSimilarity(previous.text, trailing.text) >= 0.24) return blocks;
  return blocks.slice(0, -1);
}

function characterCount(text) {
  return [...String(text || '').replace(/\s/g, '')].length;
}

function clockLabel(totalSeconds) {
  const seconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function durationLabel(totalSeconds) {
  const seconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (seconds < 60) return String(seconds);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function plainTitle(text, fallback) {
  const title = String(text || '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/[*_~`>\[\]()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 34);
  return title || fallback;
}

function shingles(text) {
  const normalized = String(text || '').replace(/\s+/g, '').toLowerCase();
  const result = new Set();
  if (normalized.length < 3) {
    if (normalized) result.add(normalized);
    return result;
  }
  for (let index = 0; index <= normalized.length - 3; index += 1) result.add(normalized.slice(index, index + 3));
  return result;
}

function textSimilarity(left, right) {
  if (left === right) return 1;
  const a = shingles(left);
  const b = shingles(right);
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const value of a) if (b.has(value)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

function rewriteSimilarity(left, right) {
  const a = String(left || '').replace(/\s+/g, '').toLowerCase();
  const b = String(right || '').replace(/\s+/g, '').toLowerCase();
  if (!a || !b) return 0;
  const bigrams = (value) => {
    const result = new Set();
    if (value.length < 2) return new Set([value]);
    for (let index = 0; index < value.length - 1; index += 1) result.add(value.slice(index, index + 2));
    return result;
  };
  const leftBigrams = bigrams(a);
  const rightBigrams = bigrams(b);
  let intersection = 0;
  for (const value of leftBigrams) if (rightBigrams.has(value)) intersection += 1;
  return intersection / (leftBigrams.size + rightBigrams.size - intersection);
}

function unitIdForOrder(order) {
  invariant(Number.isSafeInteger(order) && order >= 1 && order <= 999, 'Unit 数量已达到 999，无法按当前顺序编号。');
  return `u${String(order).padStart(3, '0')}`;
}

function compactUnitText(value) {
  return String(value || '').replace(/\s+/gu, '');
}

function reconcileBlocks(blocks, oldUnits) {
  const old = oldUnits.map((unit, index) => ({ ...unit, previousIndex: index, assigned: false }));
  const assigned = new Array(blocks.length).fill(null);

  // Exact text is the strongest identity signal. Nearest previous order resolves duplicate paragraphs.
  for (let index = 0; index < blocks.length; index += 1) {
    const candidates = old
      .filter((unit) => !unit.assigned && unit.textHash === blocks[index].hash)
      .sort((left, right) => Number(left.pendingDeletion) - Number(right.pendingDeletion)
        || Math.abs(left.previousIndex - index) - Math.abs(right.previousIndex - index));
    if (candidates[0]) {
      candidates[0].assigned = true;
      assigned[index] = candidates[0];
    }
  }

  // A recognisable rewrite in place should keep its Unit ID. Wholly unrelated replacement text must not
  // inherit the old Unit's reports, images, materials, or render history.
  for (let index = 0; index < blocks.length; index += 1) {
    if (assigned[index]) continue;
    const samePosition = old[index];
    if (samePosition && !samePosition.assigned
      && rewriteSimilarity(blocks[index].text, samePosition.text) >= 0.24) {
      samePosition.assigned = true;
      assigned[index] = samePosition;
    }
  }

  // Handle a rewritten paragraph next to inserted/removed paragraphs.
  for (let index = 0; index < blocks.length; index += 1) {
    if (assigned[index]) continue;
    const candidates = old
      .filter((unit) => !unit.assigned)
      .map((unit) => ({ unit, score: textSimilarity(blocks[index].text, unit.text) - Math.min(0.25, Math.abs(unit.previousIndex - index) * 0.04) }))
      .filter((entry) => entry.score >= 0.38)
      .sort((left, right) => right.score - left.score);
    if (candidates[0]) {
      candidates[0].unit.assigned = true;
      assigned[index] = candidates[0].unit;
    }
  }

  return blocks.map((block, index) => {
    const previous = assigned[index];
    const compact = compactUnitText(block.text);
    const contributors = old.filter((unit) => {
      if (unit === previous) return true;
      if (unit.assigned) return false;
      const oldCompact = compactUnitText(unit.text);
      return oldCompact.length >= 2 && compact.includes(oldCompact);
    });
    const changed = Boolean(previous && previous.textHash !== block.hash);
    return {
      // u001/u002/... is a live ordinal, not a permanent content identity.
      id: unitIdForOrder(index + 1),
      recordKey: previous?.recordKey || `unit:${crypto.randomUUID()}`,
      order: index + 1,
      text: block.text,
      textHash: block.hash,
      sourceSpan: { start: block.start, end: block.end },
      revision: previous ? Math.max(1, Number(previous.revision) || 1) + (changed ? 1 : 0) : 1,
      changed,
      created: !previous,
      previous,
      contributors,
    };
  });
}

function projectPaths(workspaceRoot, projectFolderName) {
  const root = path.resolve(workspaceRoot);
  const projectsRoot = path.join(root, PROJECTS_DIRECTORY);
  const projectRoot = path.join(projectsRoot, projectFolderName);
  invariant(isInside(projectsRoot, projectRoot) && projectRoot !== projectsRoot, '工作台项目路径越界。');
  return {
    workspaceRoot: root,
    projectsRoot,
    projectRoot,
    manifestPath: path.join(projectRoot, '项目.json'),
    sourcePath: path.join(projectRoot, '原始文稿.md'),
    unitsRoot: path.join(projectRoot, UNITS_DIRECTORY),
    internalRoot: path.join(projectRoot, INTERNAL_DIRECTORY),
    indexPath: path.join(projectRoot, INTERNAL_DIRECTORY, WRITER_INDEX_FILE),
  };
}

async function findLinkedProject(workspaceRoot, writerProjectId) {
  const projectsRoot = path.join(path.resolve(workspaceRoot), PROJECTS_DIRECTORY);
  const entries = await fsp.readdir(projectsRoot, { withFileTypes: true }).catch((error) => error.code === 'ENOENT' ? [] : Promise.reject(error));
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const manifest = await readJson(path.join(projectsRoot, entry.name, '项目.json'), null).catch(() => null);
    if (manifest?.writerIntegration?.writerProjectId === writerProjectId) {
      return { folderName: entry.name, manifest };
    }
  }
  return null;
}

async function allocateProjectFolder(workspaceRoot, projectName, projectId) {
  const projectsRoot = path.join(path.resolve(workspaceRoot), PROJECTS_DIRECTORY);
  await fsp.mkdir(projectsRoot, { recursive: true });
  const folderName = exactProjectFolderName(projectName);
  const target = path.join(projectsRoot, folderName);
  const stat = await fsp.lstat(target).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (!stat) return folderName;
  invariant(stat.isDirectory() && !stat.isSymbolicLink(), `同名路径不是可用的项目目录：${target}`);
  const manifest = await readJson(path.join(target, '项目.json'), null).catch(() => null);
  if (manifest?.id === projectId) return folderName;
  throw new Error(`“${projectName}”已占用 ${projectsRoot} 下的同名目录；请换一个项目名称，系统不会悄悄添加后缀。`);
}

async function assertWriterProjectDirectoryAvailable(options = {}) {
  const workspaceRoot = path.resolve(String(options.workspaceRoot || ''));
  const writerProjectId = String(options.writerProjectId || '').trim();
  const projectName = String(options.projectName || '').trim();
  invariant(path.isAbsolute(workspaceRoot) && writerProjectId && projectName, '检查项目目录前必须提供工作区、文稿项目 ID 和项目名称。');
  const linked = await findLinkedProject(workspaceRoot, writerProjectId);
  invariant(!linked, `文稿项目“${projectName}”已经绑定工作台目录：${linked?.folderName || ''}`);
  const projectId = `writer-${sha256(writerProjectId).slice(0, 16)}`;
  const folderName = await allocateProjectFolder(workspaceRoot, projectName, projectId);
  return projectPaths(workspaceRoot, folderName).projectRoot;
}

async function oldUnitsFromDisk(paths, manifest, index) {
  const indexById = new Map((index?.units || []).map((unit) => [unit.id, unit]));
  const activeUnits = Array.isArray(manifest?.units) ? manifest.units : [];
  const pendingUnits = (Array.isArray(index?.pendingDeletionUnits) ? index.pendingDeletionUnits : [])
    .filter((unit) => /^u\d{3}$/.test(String(unit?.id || '')));
  const manifestUnits = [
    ...activeUnits.map((unit) => ({ ...unit, pendingDeletion: false })),
    ...pendingUnits.map((unit) => ({ ...unit, pendingDeletion: true })),
  ];
  const result = [];
  for (const unit of manifestUnits) {
    if (!/^u\d{3}$/.test(String(unit.id || ''))) continue;
    const unitRoot = unit.pendingDeletion && unit.unitRoot
      ? path.resolve(unit.unitRoot)
      : path.join(paths.unitsRoot, unit.id);
    invariant(isInside(paths.projectRoot, unitRoot) && unitRoot !== paths.projectRoot, `Unit 路径越界：${unit.id}`);
    const text = (await readText(path.join(unitRoot, '口播文稿.md'), '')).trim();
    const stored = unit.pendingDeletion ? unit : (indexById.get(unit.id) || {});
    result.push({
      id: unit.id,
      recordKey: String(stored.recordKey || unit.recordKey || `${unit.pendingDeletion ? 'deleted' : 'active'}:${unit.id}:${sha256(unitRoot).slice(0, 12)}`),
      order: Number(unit.order) || result.length + 1,
      text,
      textHash: stored.textHash || sha256(text),
      revision: Math.max(1, Number(stored.revision ?? unit.revision) || 1),
      status: stored.status || unit.status || unit.writerPreparationStatus || 'draft',
      pendingDeletion: Boolean(unit.pendingDeletion),
      unitRoot,
      deletionRecord: unit.pendingDeletion ? unit : null,
    });
  }
  return result.sort((left, right) => left.order - right.order);
}

function deletionGraceMs(value) {
  const milliseconds = Number(value);
  return Number.isFinite(milliseconds) && milliseconds >= 0 ? milliseconds : UNIT_DELETION_GRACE_MS;
}

function uniqueUnitRecords(records = []) {
  const byId = new Map();
  for (const record of records) {
    if (!/^u\d{3}$/.test(String(record?.id || ''))) continue;
    byId.set(String(record.recordKey || `${record.id}:${record.unitRoot || ''}`), record);
  }
  return [...byId.values()];
}

async function removeExpiredUnitDirectory(paths, record) {
  const unitRoot = path.resolve(String(record.unitRoot || path.join(paths.unitsRoot, String(record.id))));
  invariant(
    isInside(paths.projectRoot, unitRoot)
      && unitRoot !== paths.projectRoot
      && (isInside(paths.unitsRoot, unitRoot) || isInside(paths.internalRoot, unitRoot)),
    `待清理 Unit 路径越界：${record.id}`,
  );
  await fsp.rm(unitRoot, { recursive: true, force: true });
}

async function purgeExpiredRecords(paths, index, nowMs = Date.now()) {
  const expired = [];
  const pending = [];
  for (const record of uniqueUnitRecords(index.pendingDeletionUnits || [])) {
    const expiresAtMs = Date.parse(String(record.purgeAfter || ''));
    if (Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs) expired.push(record);
    else pending.push(record);
  }
  for (const record of expired) await removeExpiredUnitDirectory(paths, record);
  const purgedAt = new Date(nowMs).toISOString();
  return {
    expired,
    index: {
      ...index,
      pendingDeletionUnits: pending,
      archivedUnits: uniqueUnitRecords([
        ...(index.archivedUnits || []),
        ...expired.map((record) => ({
          id: record.id,
          textHash: record.textHash,
          revision: record.revision,
          deletedAt: record.deletedAt,
          purgedAt,
        })),
      ]),
    },
  };
}

async function pathExists(target) {
  return Boolean(await fsp.lstat(target).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error)));
}

function safeRecordKey(value) {
  return String(value || 'unit').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 96);
}

async function uniqueChildPath(parent, preferredName) {
  const parsed = path.parse(preferredName);
  for (let index = 0; index < 10_000; index += 1) {
    const name = index ? `${parsed.name}-${index + 1}${parsed.ext}` : preferredName;
    const candidate = path.join(parent, name);
    if (!await pathExists(candidate)) return candidate;
  }
  throw new Error(`无法为迁移文件分配唯一名称：${preferredName}`);
}

async function copyDirectoryContents(sourceRoot, targetRoot, originUnitId) {
  const entries = await fsp.readdir(sourceRoot, { withFileTypes: true }).catch((error) => error.code === 'ENOENT' ? [] : Promise.reject(error));
  await fsp.mkdir(targetRoot, { recursive: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const source = path.join(sourceRoot, entry.name);
    const directTarget = path.join(targetRoot, entry.name);
    if (entry.isDirectory()) {
      await copyDirectoryContents(source, directTarget, originUnitId);
      continue;
    }
    if (!entry.isFile()) continue;
    let target = directTarget;
    if (await pathExists(target)) {
      const [sourceBytes, targetBytes] = await Promise.all([fsp.readFile(source), fsp.readFile(target)]);
      if (sourceBytes.equals(targetBytes)) continue;
      const parsed = path.parse(entry.name);
      target = await uniqueChildPath(targetRoot, `${parsed.name}-来自-${originUnitId}${parsed.ext}`);
    }
    await fsp.copyFile(source, target, fs.constants.COPYFILE_EXCL);
  }
}

async function clearDirectoryContents(directory) {
  const entries = await fsp.readdir(directory, { withFileTypes: true }).catch((error) => error.code === 'ENOENT' ? [] : Promise.reject(error));
  for (const entry of entries) await fsp.rm(path.join(directory, entry.name), { recursive: true, force: true });
}

async function stageUnitDirectory(source, staged, originUnitId) {
  try {
    await fsp.rename(source, staged);
    return { staged, copiedFromLockedRoot: '' };
  } catch (error) {
    if (!['EBUSY', 'EPERM', 'EACCES'].includes(String(error.code || ''))) throw error;
    // Obsidian and Canvas viewers may keep the Unit directory itself open on Windows.
    // A complete staged copy still lets numbering update without closing the viewer.
    await copyDirectoryContents(source, staged, originUnitId);
    return { staged, copiedFromLockedRoot: source };
  }
}

async function installStagedUnitDirectory(staged, target, originUnitId) {
  if (!await pathExists(target)) {
    await fsp.rename(staged, target);
    return;
  }
  await clearDirectoryContents(target);
  await copyDirectoryContents(staged, target, originUnitId);
  await fsp.rm(staged, { recursive: true, force: true });
}

async function rewriteUnitReferences(unitRoot, fromUnitId, toUnitId) {
  if (!fromUnitId || fromUnitId === toUnitId) return;
  const readableExtensions = new Set(['.json', '.jsonl', '.canvas', '.md', '.txt', '.cjs', '.js', '.mjs', '.csv']);
  const token = new RegExp(`(?<![a-zA-Z0-9])${fromUnitId}(?![a-zA-Z0-9])`, 'g');
  const visit = async (current, depth = 0) => {
    if (depth > 12) return;
    const entries = await fsp.readdir(current, { withFileTypes: true }).catch((error) => error.code === 'ENOENT' ? [] : Promise.reject(error));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      const relative = path.relative(unitRoot, fullPath).split(path.sep).join('/');
      if (entry.isDirectory()) {
        if (relative.startsWith('.writer/history/') || relative.startsWith('.writer/merged-units/')) continue;
        await visit(fullPath, depth + 1);
        continue;
      }
      if (!entry.isFile() || !readableExtensions.has(path.extname(entry.name).toLowerCase())) continue;
      const stat = await fsp.stat(fullPath);
      if (stat.size > 10 * 1024 * 1024) continue;
      const content = await fsp.readFile(fullPath, 'utf8');
      const updated = content.replace(token, toUnitId);
      if (updated !== content) await atomicWriteText(fullPath, updated);
    }
  };
  await visit(unitRoot);
}

async function migrateUnitDirectories(paths, oldUnits, units, nowMs) {
  const directAssignments = units.every((unit) => (
    !unit.previous
    || (unit.previous.id === unit.id
      && path.resolve(unit.previous.unitRoot || path.join(paths.unitsRoot, unit.previous.id)).toLowerCase()
        === path.join(paths.unitsRoot, unit.id).toLowerCase())
  ));
  const hasMergedContributors = units.some((unit) => (unit.contributors || [])
    .some((entry) => entry.recordKey !== unit.previous?.recordKey));
  const activePreviousKeys = new Set(units.map((unit) => unit.previous?.recordKey).filter(Boolean));
  const hasRemovedUnits = oldUnits.some((unit) => !unit.pendingDeletion && !activePreviousKeys.has(unit.recordKey)
    && !units.some((current) => (current.contributors || []).some((entry) => entry.recordKey === unit.recordKey)));
  if (directAssignments && !hasMergedContributors && !hasRemovedUnits) {
    return {
      consumedKeys: new Set(),
      mergedKeys: new Set(),
      pendingRoots: new Map(oldUnits.filter((unit) => unit.pendingDeletion).map((unit) => [unit.recordKey, unit.unitRoot])),
      idChanges: [],
    };
  }
  const migrationRoot = path.join(paths.internalRoot, 'unit-migrations', `${nowMs}-${crypto.randomBytes(4).toString('hex')}`);
  const deletedRoot = path.join(paths.internalRoot, 'deleted-units');
  await fsp.mkdir(migrationRoot, { recursive: true });
  const sourceByKey = new Map();
  const copiedLockedRoots = new Map();

  for (let index = 0; index < oldUnits.length; index += 1) {
    const oldUnit = oldUnits[index];
    const source = path.resolve(oldUnit.unitRoot || path.join(paths.unitsRoot, oldUnit.id));
    if (!await pathExists(source)) continue;
    const isLiveNumberedDirectory = path.dirname(source).toLowerCase() === paths.unitsRoot.toLowerCase()
      && /^u\d{3}$/.test(path.basename(source));
    if (!isLiveNumberedDirectory) {
      sourceByKey.set(oldUnit.recordKey, source);
      continue;
    }
    const staged = path.join(migrationRoot, `${String(index + 1).padStart(3, '0')}-${oldUnit.id}`);
    const stagedResult = await stageUnitDirectory(source, staged, oldUnit.id);
    sourceByKey.set(oldUnit.recordKey, stagedResult.staged);
    if (stagedResult.copiedFromLockedRoot) copiedLockedRoots.set(oldUnit.recordKey, stagedResult.copiedFromLockedRoot);
  }

  const consumedKeys = new Set();
  const mergedKeys = new Set();
  const idChanges = [];
  for (const unit of units) {
    const target = path.join(paths.unitsRoot, unit.id);
    if (unit.previous) {
      const source = sourceByKey.get(unit.previous.recordKey);
      if (source && await pathExists(source)) {
        await installStagedUnitDirectory(source, target, unit.previous.id);
        consumedKeys.add(unit.previous.recordKey);
        if (unit.previous.id !== unit.id) {
          idChanges.push({ from: unit.previous.id, to: unit.id, recordKey: unit.previous.recordKey });
          await rewriteUnitReferences(target, unit.previous.id, unit.id);
        }
      }
    }

    const secondaryContributors = (unit.contributors || []).filter((entry) => entry.recordKey !== unit.previous?.recordKey);
    for (const contributor of secondaryContributors) {
      const source = sourceByKey.get(contributor.recordKey);
      if (!source || !await pathExists(source)) continue;
      await fsp.mkdir(target, { recursive: true });
      for (const folder of ['素材', '输出结果', '动画工程']) {
        await copyDirectoryContents(path.join(source, folder), path.join(target, folder), contributor.id);
      }
      const archiveRoot = path.join(target, INTERNAL_DIRECTORY, 'merged-units');
      await fsp.mkdir(archiveRoot, { recursive: true });
      const archivePath = await uniqueChildPath(archiveRoot, `${contributor.id}-${safeRecordKey(contributor.recordKey)}`);
      await fsp.rename(source, archivePath);
      consumedKeys.add(contributor.recordKey);
      mergedKeys.add(contributor.recordKey);
    }
  }

  const pendingRoots = new Map();
  await fsp.mkdir(deletedRoot, { recursive: true });
  for (const oldUnit of oldUnits) {
    if (consumedKeys.has(oldUnit.recordKey)) continue;
    const source = sourceByKey.get(oldUnit.recordKey);
    if (!source || !await pathExists(source)) continue;
    if (isInside(deletedRoot, source)) {
      pendingRoots.set(oldUnit.recordKey, source);
      continue;
    }
      const target = await uniqueChildPath(deletedRoot, `${oldUnit.id}-${safeRecordKey(oldUnit.recordKey)}`);
      await fsp.rename(source, target);
      pendingRoots.set(oldUnit.recordKey, target);
  }
  for (const [recordKey, lockedRoot] of copiedLockedRoots) {
    if ([...units].some((unit) => path.join(paths.unitsRoot, unit.id).toLowerCase() === lockedRoot.toLowerCase())) continue;
    if (!consumedKeys.has(recordKey) && pendingRoots.has(recordKey)) await clearDirectoryContents(lockedRoot).catch(() => {});
    await fsp.rm(lockedRoot, { recursive: true, force: true }).catch(() => {});
  }
  await fsp.rm(migrationRoot, { recursive: true, force: true }).catch(() => {});
  return { consumedKeys, mergedKeys, pendingRoots, idChanges };
}

async function archiveStalePlanningFiles(unitRoot, previousRevision) {
  const existing = [];
  for (const name of STALE_PLANNING_FILES) {
    const source = path.join(unitRoot, name);
    const stat = await fsp.lstat(source).catch(() => null);
    if (stat?.isFile() && !stat.isSymbolicLink()) existing.push({ name, source });
  }
  if (!existing.length) return '';
  const historyRoot = path.join(unitRoot, INTERNAL_DIRECTORY, 'history', `revision-${previousRevision}-${Date.now()}`);
  invariant(isInside(unitRoot, historyRoot), '历史分析目录越出 Unit。');
  await fsp.mkdir(historyRoot, { recursive: true });
  for (const entry of existing) await fsp.rename(entry.source, path.join(historyRoot, entry.name));
  return historyRoot;
}

function renderSplitExplanation(projectName, unit) {
  return [
    `# ${unit.id} 拆分说明`,
    '',
    `- 项目：${projectName}`,
    `- Unit 顺序：${unit.order}`,
    '- 边界来源：用户在 Markdown 写作时按下 Enter，明确结束上一个完整单元。',
    '- 实时编号：Unit ID 始终等于它在当前文稿中的顺序；合并、拆分或前文调整后会立即重排。',
    `- 当前正文哈希：${unit.textHash}`,
    `- 当前修订：${unit.revision}`,
    '',
  ].join('\n');
}

function renderOverview(units) {
  return [
    '# 拆分总览',
    '',
    '这些 Unit 来自用户在文档写作助手中主动按 Enter 的段落边界。',
    '',
    ...units.map((unit) => `- ${unit.id}｜${unit.order}｜${unit.title}｜${unit.start} - ${unit.end}`),
    '',
  ].join('\n');
}

function confirmedCreativeIntents(store) {
  return (store?.intents || []).filter((intent) => intent.status === 'confirmed');
}

function presentationModeForUnit(store, narration) {
  const confirmed = confirmedCreativeIntents(store);
  const fullProvidedVideo = confirmed.some((intent) => ['provided_video', 'on_camera'].includes(intent.mode) && intent.start === 0 && intent.end === narration.length);
  if (fullProvidedVideo) return 'provided_video';
  if (confirmed.some((intent) => ['provided_video', 'on_camera'].includes(intent.mode))) return 'mixed';
  return 'generated_animation';
}

function mergedTalkingHeadRanges(units, storesByUnit) {
  const ranges = [];
  for (const unit of units) {
    const unitStart = Number(unit.sourceSpan?.start);
    if (!Number.isSafeInteger(unitStart)) continue;
    for (const intent of confirmedCreativeIntents(storesByUnit.get(unit.id))) {
      // Kept only as a no-op compatibility projection: the unified provided_video
      // mode no longer adds presentation punctuation to the source document.
      if (intent.mode !== 'talking_head') continue;
      ranges.push({ start: unitStart + intent.start, end: unitStart + intent.end });
    }
  }
  ranges.sort((left, right) => left.start - right.start || left.end - right.end);
  const merged = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

function renderTeleprompterText(sourceText, units, storesByUnit) {
  let output = normalizeText(sourceText);
  const ranges = mergedTalkingHeadRanges(units, storesByUnit);
  for (const range of ranges.reverse()) {
    if (range.start < 0 || range.end <= range.start || range.end > output.length) continue;
    const alreadyWrapped = output.slice(Math.max(0, range.start - 2), range.start) === '--'
      && output.slice(range.end, range.end + 2) === '--';
    if (alreadyWrapped) continue;
    output = `${output.slice(0, range.start)}--${output.slice(range.start, range.end)}--${output.slice(range.end)}`;
  }
  return output;
}

async function writeUnit(paths, projectName, unit, oldUnit, fullText, nowMs) {
  const unitRoot = path.resolve(paths.unitsRoot, unit.id);
  invariant(isInside(paths.unitsRoot, unitRoot) && path.dirname(unitRoot).toLowerCase() === paths.unitsRoot.toLowerCase(), `Unit 路径越界：${unit.id}`);
  await Promise.all([
    fsp.mkdir(path.join(unitRoot, '素材', '刚需素材'), { recursive: true }),
    fsp.mkdir(path.join(unitRoot, '素材', '界面装饰素材'), { recursive: true }),
    fsp.mkdir(path.join(unitRoot, '素材', '资料来源'), { recursive: true }),
    fsp.mkdir(path.join(unitRoot, '素材', '共建画布附件'), { recursive: true }),
    fsp.mkdir(path.join(unitRoot, '素材', '用户创作意图'), { recursive: true }),
    fsp.mkdir(path.join(unitRoot, '输出结果'), { recursive: true }),
    fsp.mkdir(path.join(unitRoot, '动画工程'), { recursive: true }),
    fsp.mkdir(path.join(unitRoot, INTERNAL_DIRECTORY), { recursive: true }),
  ]);
  const existingState = await readJson(path.join(unitRoot, PREPARATION_STATE_FILE), null);
  let creativeIntentStore = emptyCreativeIntentStore(unitRoot);
  let creativeIntentError = '';
  try {
    const currentStore = await readCreativeIntentStore({ unitRoot });
    creativeIntentStore = reanchorCreativeIntentStore(currentStore, unit.text);
    for (const intent of creativeIntentStore.intents) {
      intent.relatedSelections = (intent.relatedSelections || []).map((anchor) => require('./selection-anchors.js').resolve(anchor, fullText));
      if (intent.relatedSelections.some((anchor) => anchor.status !== 'confirmed')) intent.status = 'needs_reanchor';
    }
    creativeIntentStore = reanchorCreativeIntentStore(creativeIntentStore, unit.text);
    for (const intent of creativeIntentStore.intents) {
      const missing = [intent.sourceText, ...(intent.relatedSelections || []).map((anchor) => anchor.sourceText)].some((text) => !fullText.includes(text));
      intent.orphanedAt = intent.status === 'needs_reanchor' && missing ? intent.orphanedAt || new Date(nowMs).toISOString() : '';
    }
    creativeIntentStore = await writeCreativeIntentStore({ unitRoot, store: creativeIntentStore });
  } catch (error) {
    creativeIntentError = error.message || String(error);
  }
  const creativeIntentPath = path.join(unitRoot, CREATIVE_INTENT_FILENAME);
  const creativeIntentMarkdown = await readText(
    creativeIntentPath,
    creativeIntentError ? '' : renderCreativeIntentMarkdown(creativeIntentStore),
  );
  const creativeIntentHash = sha256(creativeIntentMarkdown);
  const creativeIntentChanged = Boolean(existingState && (
    (existingState.creativeIntentHash && existingState.creativeIntentHash !== creativeIntentHash)
    || (!existingState.creativeIntentHash && (creativeIntentStore.intents.length > 0 || creativeIntentError))
  ));
  const isUnfinalizedDraft = Boolean(existingState
    && !existingState.finalizedAt
    && existingState.status === 'draft');
  const contentRequiresRepreparation = Boolean((unit.changed && !isUnfinalizedDraft) || creativeIntentChanged);
  if (contentRequiresRepreparation && oldUnit) await archiveStalePlanningFiles(unitRoot, oldUnit.revision);
  const presentationMode = creativeIntentError ? 'generated_animation' : presentationModeForUnit(creativeIntentStore, unit.text);

  const now = new Date().toISOString();
  const preservedSelectionWorkspace = contentRequiresRepreparation
    ? preservedUserSelectionWorkspace(existingState, creativeIntentStore.intents)
    : null;
  const preparationState = unit.changed || creativeIntentChanged || !existingState
    ? {
        schemaVersion: 1,
        unitId: unit.id,
        unitRevision: unit.revision,
        textHash: unit.textHash,
        creativeIntentHash,
        status: contentRequiresRepreparation ? 'stale' : 'draft',
        phase: contentRequiresRepreparation ? 'waiting_for_explicit_preparation' : 'draft',
        message: contentRequiresRepreparation && unit.changed
          ? '正文已修改，旧规划已安全归档；请核对后点击“分析并准备当前单元”。'
          : contentRequiresRepreparation && creativeIntentChanged
            ? '用户创作意图已修改，旧规划已安全归档；请核对后点击“分析并准备当前单元”。'
            : '当前文字已记录为草稿 Unit；按 Enter 只确认单元边界，不会启动后台分析。',
        tasks: [],
        ...(preservedSelectionWorkspace ? { skillWorkspaces: [preservedSelectionWorkspace] } : {}),
        createdAt: existingState?.createdAt || now,
        updatedAt: now,
      }
    : { ...existingState, unitRevision: unit.revision, textHash: unit.textHash, creativeIntentHash, updatedAt: now };

  const unitInfo = {
    id: unit.id,
    order: unit.order,
    title: unit.title,
    topic: unit.title,
    presentationMode,
    start: unit.start,
    end: unit.end,
    durationSeconds: unit.durationSeconds,
    durationLabel: unit.durationLabel,
    durationEstimated: true,
    characterCount: unit.characterCount,
    status: 'split_ready',
    animationForm: unit.animationForm || null,
    selectedSkill: unit.selectedSkill || null,
    animationGuideStatus: unit.animationGuideStatus || 'not_started',
    materialRequirementsStatus: unit.materialRequirementsStatus || 'not_started',
    materialCount: Number(unit.materialCount) || 0,
    outputCount: Number(unit.outputCount) || 0,
    sourceSpan: unit.sourceSpan,
    unitReason: '文字输入后立即归入当前 Unit；普通 Enter 用于确认当前 Unit 边界。',
    nextBoundaryReason: '普通 Enter 后输入的新文字归入下一个 Unit。',
    writerRevision: unit.revision,
    writerPreparationStatus: preparationState.status,
    creativeIntentStatus: creativeIntentError ? 'invalid' : (creativeIntentStore.intents.some((intent) => intent.status === 'needs_reanchor') ? 'needs_reanchor' : 'ready'),
    creativeIntentCount: creativeIntentStore.intents.length,
    creativeIntentError,
  };

  await Promise.all([
    atomicWriteText(path.join(unitRoot, '口播文稿.md'), `${unit.text.trim()}\n`),
    atomicWriteText(path.join(unitRoot, '拆分说明.md'), renderSplitExplanation(projectName, unit)),
    atomicWriteJson(path.join(unitRoot, '单元信息.json'), unitInfo),
    atomicWriteJson(path.join(unitRoot, PREPARATION_STATE_FILE), preparationState),
  ]);
  return { unitRoot, preparationState, unitInfo, creativeIntentStore, creativeIntentError, creativeIntentHash };
}

async function syncWriterProject(options = {}) {
  const {
    workspaceRoot,
    writerProjectId,
    projectName,
    sourceText = '',
    sourceFileName = '',
    includeTrailingUnit = true,
    unitDeletionGraceMs = UNIT_DELETION_GRACE_MS,
    narrationImport = null,
    now = Date.now(),
  } = options;
  invariant(workspaceRoot && path.isAbsolute(workspaceRoot), '必须提供工作区绝对路径。');
  invariant(String(writerProjectId || '').trim(), '必须提供文稿项目 ID。');
  invariant(String(projectName || '').trim(), '必须提供文稿项目名称。');

  const canonicalWriterId = String(writerProjectId).trim();
  const projectId = `writer-${sha256(canonicalWriterId).slice(0, 16)}`;
  const linked = await findLinkedProject(workspaceRoot, canonicalWriterId);
  const folderName = linked?.folderName || await allocateProjectFolder(workspaceRoot, projectName, projectId);
  const paths = projectPaths(workspaceRoot, folderName);
  await Promise.all([
    fsp.mkdir(paths.unitsRoot, { recursive: true }),
    fsp.mkdir(paths.internalRoot, { recursive: true }),
  ]);
  const oldManifest = linked?.manifest || await readJson(paths.manifestPath, null);
  invariant(!oldManifest || oldManifest.id === projectId, `目标工作台项目已被其他项目占用：${paths.projectRoot}`);
  const loadedIndex = await readJson(paths.indexPath, {
    schemaVersion: WRITER_INDEX_SCHEMA_VERSION,
    units: [],
    pendingDeletionUnits: [],
    archivedUnits: [],
    processedEvents: [],
  });
  const syncNowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const { index: oldIndex } = await purgeExpiredRecords(paths, loadedIndex, syncNowMs);
  const oldUnits = await oldUnitsFromDisk(paths, oldManifest, oldIndex);
  const parsedBlocks = parseMarkdownUnits(sourceText);
  const importId = oldManifest?.writerIntegration?.narrationImportId;
  if (narrationImport) {
    invariant(parsedBlocks.length === narrationImport.groups.length &&
      parsedBlocks.every((block, index) => block.text === narrationImport.groups[index].text), '口播单元与校对稿不一致。');
    invariant(isInside(paths.projectRoot, narrationImport.mediaPath), '确认的口播文件必须保存在项目内。');
  }
  const repartitionedNarration = await prepareNarrationTiming({
    projectRoot: paths.projectRoot, baselinePath: path.join(paths.internalRoot, BASELINE_FILE),
    oldUnits, blocks: parsedBlocks, narrationImport, importId, atomicWriteJson, isInside,
  });
  // When speech already covers the trailing text, Enter finalizes the left Unit and preserves the right Unit.
  const blocks = includeTrailingUnit || importId || repartitionedNarration
    ? parsedBlocks
    : keepExistingTrailingUnit(parsedBlocks, oldUnits, sourceText);
  const reconciled = reconcileBlocks(blocks, oldUnits);

  let elapsed = 0;
  const units = reconciled.map((unit) => {
    const count = characterCount(unit.text);
    const seconds = Math.max(1, Math.round(count / 3.33));
    const startSeconds = elapsed;
    elapsed += seconds;
    const previousManifestUnit = (oldManifest?.units || []).find((entry) => entry.id === unit.previous?.id) || {};
    return {
      ...previousManifestUnit,
      ...unit,
      title: plainTitle(unit.text, unit.id),
      characterCount: count,
      durationSeconds: seconds,
      durationLabel: durationLabel(seconds),
      start: clockLabel(startSeconds),
      end: clockLabel(elapsed),
    };
  });

  const { prepareSelectionUnitMigration, applySelectionUnitMigration } = require('./selection-unit-migration.cjs');
  const selectionMigration = await prepareSelectionUnitMigration({
    paths, oldUnits, units, sourceText: normalizeText(sourceText), selectionMappings: narrationImport?.mappings,
  });
  const migration = await migrateUnitDirectories(paths, oldUnits, units, syncNowMs);
  await applySelectionUnitMigration({ plan: selectionMigration, paths, units, workspaceRoot, projectId });
  const oldById = new Map(oldUnits.map((unit) => [unit.id, unit]));
  const writtenUnits = new Map();
  for (const unit of units) writtenUnits.set(unit.id, await writeUnit(paths, projectName, unit, unit.previous || oldById.get(unit.id), normalizeText(sourceText), syncNowMs));
  if (selectionMigration) {
    const { syncCreativeIntentsToCanvas, syncWriterCanvasProducts } = require('./writer-unit-canvas.cjs');
    for (const unit of units) {
      const written = writtenUnits.get(unit.id);
      const canvasUnit = { ...unit, unitRoot: written.unitRoot, narration: unit.text };
      await syncCreativeIntentsToCanvas({ workspaceRoot, projectId, unit: canvasUnit, store: written.creativeIntentStore });
      await syncWriterCanvasProducts({ workspaceRoot, unit: canvasUnit, products: (written.preparationState.skillWorkspaces || []).flatMap(workspace => workspace.products || []) });
    }
    // Only the verified private staging directory is removed after installation.
    const staging = path.resolve(selectionMigration.staging);
    invariant(isInside(path.join(paths.internalRoot, 'selection-migrations'), staging) && path.dirname(staging) === path.join(paths.internalRoot, 'selection-migrations'), '选区迁移临时目录越界。');
    await fsp.rm(staging, { recursive: true, force: true });
  }
  await require('./selection-unit-migration.cjs').syncSharedIntentCanvases({ paths, units, writtenUnits, workspaceRoot, projectId });
  await require('./selection-unit-migration.cjs').finishSelectionUnitMigration({ plan: selectionMigration, paths, units, writtenUnits });
  if (narrationImport) {
    for (const [index, unit] of units.entries()) {
      const { unitRoot } = writtenUnits.get(unit.id);
      const { text, startMs, endMs, characters } = narrationImport.groups[index];
      await atomicWriteJson(path.join(unitRoot, '口播对齐.json'), {
        schemaVersion: 1, text, startMs, endMs, characters,
        mediaPath: path.relative(unitRoot, narrationImport.mediaPath),
        mediaType: narrationImport.hasVideo ? 'video' : 'audio',
      });
    }
  }
  if (!narrationImport && repartitionedNarration) {
    for (const [index, unit] of units.entries()) {
      const { unitRoot } = writtenUnits.get(unit.id);
      const alignment = repartitionedNarration[index];
      await atomicWriteJson(path.join(unitRoot, '口播对齐.json'), {
        ...alignment, mediaPath: path.relative(unitRoot, alignment.mediaPath),
      });
    }
  }
  const creativeStoresByUnit = new Map([...writtenUnits].map(([unitId, value]) => [unitId, value.creativeIntentStore]));
  const deletedAt = new Date(syncNowMs).toISOString();
  const graceMs = deletionGraceMs(unitDeletionGraceMs);
  const existingPendingByKey = new Map((oldIndex.pendingDeletionUnits || [])
    .map((unit) => [String(unit.recordKey || `${unit.id}:${unit.unitRoot || ''}`), unit]));
  const pendingDeletionUnits = oldUnits
    .filter((unit) => migration.pendingRoots.has(unit.recordKey))
    .map((unit) => {
      const existing = existingPendingByKey.get(unit.recordKey) || unit.deletionRecord || {};
      return {
        ...existing,
        recordKey: unit.recordKey,
        id: unit.id,
        order: unit.order,
        textHash: unit.textHash,
        revision: unit.revision,
        status: unit.status,
        deletedAt: existing.deletedAt || deletedAt,
        purgeAfter: existing.purgeAfter || new Date(syncNowMs + graceMs).toISOString(),
        unitRoot: migration.pendingRoots.get(unit.recordKey),
      };
    });

  const createdAt = oldManifest?.createdAt || new Date().toISOString();
  const manifestUnits = units.map((unit) => {
    const creative = writtenUnits.get(unit.id);
    const info = {
      id: unit.id,
      order: unit.order,
      title: unit.title,
      topic: unit.title,
      presentationMode: creative?.unitInfo?.presentationMode || 'generated_animation',
      start: unit.start,
      end: unit.end,
      durationSeconds: unit.durationSeconds,
      durationLabel: unit.durationLabel,
      durationEstimated: true,
      characterCount: unit.characterCount,
      status: 'split_ready',
      animationForm: unit.animationForm || null,
      selectedSkill: unit.selectedSkill || null,
      animationGuideStatus: unit.animationGuideStatus || 'not_started',
      materialRequirementsStatus: unit.materialRequirementsStatus || 'not_started',
      materialCount: Number(unit.materialCount) || 0,
      outputCount: Number(unit.outputCount) || 0,
      sourceSpan: unit.sourceSpan,
      writerRevision: unit.revision,
      creativeIntentStatus: creative?.unitInfo?.creativeIntentStatus || 'ready',
      creativeIntentCount: Number(creative?.unitInfo?.creativeIntentCount) || 0,
      creativeIntentError: creative?.creativeIntentError || '',
    };
    return info;
  });
  const manifest = {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: projectId,
    name: String(projectName).trim(),
    description: '由文档写作助手边写边准备的口播动画项目。',
    sourceFile: '原始文稿.md',
    sourceFilePreservedExactly: true,
    sourceEncoding: 'utf-8',
    sourceHadBom: false,
    createdAt,
    updatedAt: new Date().toISOString(),
    stage: 'writing_in_progress',
    stageLabel: '边写边准备动画',
    currentScope: '用户写作与后台 Unit 动画准备并行进行',
    modelChannel: 'codex-app-server',
    totalUnits: manifestUnits.length,
    totalCharacters: characterCount(sourceText),
    totalDurationSeconds: elapsed,
    totalDurationLabel: clockLabel(elapsed),
    durationBasis: 'text_estimate_3.33_non_whitespace_characters_per_second',
    writerIntegration: {
      schemaVersion: 1,
      writerProjectId: canonicalWriterId,
      sourceFileName: path.basename(String(sourceFileName || '文稿.md')),
      unitBoundary: 'markdown_blank_line_created_by_enter',
      ...(narrationImport ? { narrationImportId: narrationImport.id }
        : oldManifest?.writerIntegration?.narrationImportId ? { narrationImportId: oldManifest.writerIntegration.narrationImportId } : {}),
    },
    units: manifestUnits,
  };
  const index = {
    schemaVersion: WRITER_INDEX_SCHEMA_VERSION,
    projectId,
    writerProjectId: canonicalWriterId,
    sourceHash: sha256(normalizeText(sourceText)),
    units: units.map((unit) => ({
      id: unit.id,
      recordKey: unit.recordKey,
      order: unit.order,
      textHash: unit.textHash,
      revision: unit.revision,
      sourceSpan: unit.sourceSpan,
      status: unit.changed ? 'stale' : (unit.previous?.status || 'draft'),
    })),
    pendingDeletionUnits,
    archivedUnits: uniqueUnitRecords([
      ...(oldIndex.archivedUnits || []),
      ...oldUnits.filter((unit) => migration.mergedKeys.has(unit.recordKey)).map((unit) => ({
        recordKey: unit.recordKey,
        id: unit.id,
        textHash: unit.textHash,
        revision: unit.revision,
        mergedAt: deletedAt,
      })),
    ]),
    processedEvents: (oldIndex.processedEvents || []).map((event) => {
      const changed = migration.idChanges.find((entry) => entry.from === event.unitId);
      return changed ? { ...event, unitId: changed.to } : event;
    }).slice(-200),
    lastUnitIdChanges: migration.idChanges,
    updatedAt: new Date().toISOString(),
  };
  await Promise.all([
    atomicWriteText(paths.sourcePath, normalizeText(sourceText)),
    atomicWriteJson(paths.manifestPath, manifest),
    atomicWriteJson(paths.indexPath, index),
    atomicWriteText(path.join(paths.projectRoot, '拆分总览.md'), renderOverview(manifestUnits)),
    atomicWriteText(path.join(paths.projectRoot, '切分规则来源.md'), '# 切分规则来源\n\nUnit 边界由用户在文档写作助手中按 Enter 主动创建；Shift+Enter 只写入 Unit 内软换行。\n'),
    atomicWriteText(path.join(paths.projectRoot, 'README.md'), '# 写作中项目\n\n本项目与文档写作助手实时同步。正文、分析、素材与输出均由各自最小文件拥有者保存。\n'),
    atomicWriteText(path.join(paths.projectRoot, '提词器文稿.md'), renderTeleprompterText(sourceText, units, creativeStoresByUnit)),
  ]);
  return publicProjectState(paths, manifest, index);
}

async function purgeExpiredWriterUnits(options = {}) {
  const workspaceRoot = path.resolve(String(options.workspaceRoot || ''));
  const writerProjectId = String(options.writerProjectId || '').trim();
  invariant(path.isAbsolute(workspaceRoot) && writerProjectId, '清理过期 Unit 必须提供工作区和文稿项目 ID。');
  const linked = await findLinkedProject(workspaceRoot, writerProjectId);
  if (!linked) return { purgedUnitIds: [], pendingDeletionUnits: [] };
  const paths = projectPaths(workspaceRoot, linked.folderName);
  const oldIndex = await readJson(paths.indexPath, {
    schemaVersion: WRITER_INDEX_SCHEMA_VERSION,
    units: [],
    pendingDeletionUnits: [],
    archivedUnits: [],
    processedEvents: [],
  });
  const nowMs = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const { expired, index } = await purgeExpiredRecords(paths, oldIndex, nowMs);
  if (expired.length) {
    index.updatedAt = new Date(nowMs).toISOString();
    await atomicWriteJson(paths.indexPath, index);
  }
  return {
    purgedUnitIds: expired.map((unit) => unit.id),
    pendingDeletionUnits: index.pendingDeletionUnits || [],
  };
}

async function publicProjectState(paths, manifest, index) {
  // Bound concurrency to the filesystem pool: do not serialize every small
  // read across 70+ Units, and do not fan out thousands of reads at once.
  const sourceUnits = manifest.units || [];
  const units = new Array(sourceUnits.length);
  let nextUnit = 0;
  async function readUnit(unit) {
    const unitRoot = path.join(paths.unitsRoot, unit.id);
    const creativeIntentPath = path.join(unitRoot, CREATIVE_INTENT_FILENAME);
    const [preparation, materialFiles, outputFiles, narration, creativeIntentMarkdown] = await Promise.all([
      readJson(path.join(unitRoot, PREPARATION_STATE_FILE), null),
      listFiles(path.join(unitRoot, '素材')),
      listFiles(path.join(unitRoot, '输出结果')),
      readText(path.join(unitRoot, '口播文稿.md'), ''),
      readText(creativeIntentPath, ''),
    ]);
    let creativeIntentStore = emptyCreativeIntentStore(unitRoot);
    let creativeIntentError = '';
    try {
      creativeIntentStore = await readCreativeIntentStore({ unitRoot, narration: narration.trim() });
    } catch (error) {
      creativeIntentError = error.message || String(error);
    }
    const creativeIntents = creativeIntentStore.intents.map((intent) => ({
      ...intent,
      attachments: intent.attachments.map((attachment) => {
        const safePath = resolveCreativeIntentAttachmentPath(unitRoot, attachment.relativePath);
        return {
          ...attachment,
          isShared: isSharedAssetRelativePath(attachment.relativePath),
          name: path.basename(attachment.relativePath),
          path: safePath,
          previewUrl: safePath ? pathToFileURL(safePath).href : '',
        };
      }),
    }));
    const collaborationCanvas = inspectUnitCollaborationCanvasSync({ workspaceRoot: paths.workspaceRoot, unitRoot });
    return {
      ...unit,
      unitRoot,
      recordKey: (index.units || []).find((entry) => entry.id === unit.id)?.recordKey || '',
      textHash: (index.units || []).find((entry) => entry.id === unit.id)?.textHash || '',
      revision: Number(unit.writerRevision) || 1,
      preparation,
      materialFiles,
      outputFiles,
      materialCount: materialFiles.length,
      outputCount: outputFiles.length,
      creativeIntentPath,
      creativeIntentHash: sha256(creativeIntentMarkdown),
      creativeIntentError: creativeIntentError || unit.creativeIntentError || '',
      creativeIntents,
      collaborationCanvasPath: path.join(unitRoot, UNIT_COLLABORATION_CANVAS_FILENAME),
      collaborationCanvasIndexPath: path.join(unitRoot, UNIT_COLLABORATION_CANVAS_INDEX_FILENAME),
      collaborationCanvasExists: collaborationCanvas.exists,
      collaborationCanvasValid: collaborationCanvas.valid,
      collaborationCanvasError: collaborationCanvas.error || '',
      collaborationCanvasSha256: collaborationCanvas.canvasSha256 || '',
      collaborationCanvasNodeCount: Number(collaborationCanvas.nodeCount || 0),
      collaborationCanvasEdgeCount: Number(collaborationCanvas.edgeCount || 0),
    };
  }
  await Promise.all(Array.from({ length: Math.min(4, sourceUnits.length) }, async () => {
    while (nextUnit < sourceUnits.length) {
      const index = nextUnit++;
      units[index] = await readUnit(sourceUnits[index]);
    }
  }));
  return {
    projectId: manifest.id,
    projectName: manifest.name,
    projectRoot: paths.projectRoot,
    manifestPath: paths.manifestPath,
    sourcePath: paths.sourcePath,
    teleprompterPath: path.join(paths.projectRoot, '提词器文稿.md'),
    units,
    manifest,
    index,
  };
}

async function listFiles(root, current = root, depth = 0) {
  if (depth > 8) return [];
  const entries = await fsp.readdir(current, { withFileTypes: true }).catch((error) => error.code === 'ENOENT' ? [] : Promise.reject(error));
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.toLowerCase() === 'readme.md' || entry.isSymbolicLink()) continue;
    const fullPath = path.join(current, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(root, fullPath, depth + 1));
    else if (entry.isFile()) {
      const stat = await fsp.stat(fullPath);
      files.push({ name: entry.name, path: fullPath, relativePath: path.relative(root, fullPath).split(path.sep).join('/'), size: stat.size });
    }
  }
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'zh-CN'));
}

async function readWriterProject(options = {}) {
  const { workspaceRoot, writerProjectId } = options;
  const linked = await findLinkedProject(workspaceRoot, String(writerProjectId || '').trim());
  if (!linked) return null;
  const paths = projectPaths(workspaceRoot, linked.folderName);
  const index = await readJson(paths.indexPath, { schemaVersion: WRITER_INDEX_SCHEMA_VERSION, units: [] });
  return publicProjectState(paths, linked.manifest, index);
}

async function finalizeUnit(options = {}) {
  const { eventId, caretOffset } = options;
  invariant(String(eventId || '').trim(), '完成 Unit 必须提供事件 ID。');
  const synced = await syncWriterProject({ ...options, includeTrailingUnit: false });
  const existingEvent = (synced.index.processedEvents || []).find((entry) => entry.eventId === eventId);
  if (existingEvent) return { ...synced, finalizedUnitId: existingEvent.unitId, duplicate: true };
  const offset = Math.max(0, Number(caretOffset) || 0);
  const target = [...synced.units]
    .filter((unit) => Number(unit.sourceSpan?.end) <= offset)
    .sort((left, right) => Number(right.sourceSpan.end) - Number(left.sourceSpan.end))[0];
  if (!target) return { ...synced, finalizedUnitId: '', ignored: true, reason: '光标上方没有非空 Unit。' };
  const now = new Date().toISOString();
  const unitRoot = target.unitRoot;
  const statePath = path.join(unitRoot, PREPARATION_STATE_FILE);
  const previous = await readJson(statePath, {});
  const preparation = {
    ...previous,
    schemaVersion: 1,
    unitId: target.id,
    unitRevision: target.revision,
    textHash: target.textHash,
    creativeIntentHash: target.creativeIntentHash || '',
    status: 'pending_analysis',
    phase: 'waiting_for_explicit_preparation',
    message: 'Unit 边界已经确认。回车不会启动 Codex；请在核对后点击“分析并准备当前单元”。',
    finalizedAt: now,
    updatedAt: now,
  };
  await atomicWriteJson(statePath, preparation);
  synced.index.processedEvents = [...(synced.index.processedEvents || []), { eventId, unitId: target.id, revision: target.revision, at: now }].slice(-200);
  const paths = projectPaths(options.workspaceRoot, path.basename(synced.projectRoot));
  await atomicWriteJson(paths.indexPath, synced.index);
  return {
    ...await readWriterProject({ workspaceRoot: options.workspaceRoot, writerProjectId: options.writerProjectId }),
    finalizedUnitId: target.id,
    duplicate: false,
  };
}

async function updateUnitPreparation(options = {}) {
  const { workspaceRoot, writerProjectId, unitId, patch = {} } = options;
  invariant(/^u\d{3}$/.test(String(unitId || '')), 'Unit ID 格式无效。');
  const project = await readWriterProject({ workspaceRoot, writerProjectId });
  invariant(project, '找不到已绑定的工作台项目。');
  const unit = project.units.find((entry) => entry.id === unitId);
  invariant(unit, `项目中不存在 Unit：${unitId}`);
  const statePath = path.join(unit.unitRoot, PREPARATION_STATE_FILE);
  const previous = await readJson(statePath, {});
  const next = {
    ...previous,
    ...patch,
    schemaVersion: 1,
    unitId,
    unitRevision: unit.revision,
    textHash: unit.textHash,
    creativeIntentHash: unit.creativeIntentHash || '',
    updatedAt: new Date().toISOString(),
  };
  await atomicWriteJson(statePath, next);
  const manifestUnit = project.manifest.units.find((entry) => entry.id === unitId);
  if (manifestUnit) {
    manifestUnit.writerPreparationStatus = next.status || manifestUnit.writerPreparationStatus;
    if (patch.animationGuideStatus) manifestUnit.animationGuideStatus = patch.animationGuideStatus;
    if (patch.materialRequirementsStatus) manifestUnit.materialRequirementsStatus = patch.materialRequirementsStatus;
    if (patch.selectedSkill !== undefined) manifestUnit.selectedSkill = patch.selectedSkill;
    if (patch.animationForm !== undefined) manifestUnit.animationForm = patch.animationForm;
    project.manifest.updatedAt = new Date().toISOString();
    await atomicWriteJson(project.manifestPath, project.manifest);
    await atomicWriteJson(path.join(unit.unitRoot, '单元信息.json'), { ...manifestUnit, sourceSpan: manifestUnit.sourceSpan });
  }
  return next;
}

module.exports = {
  INTERNAL_DIRECTORY,
  PREPARATION_STATE_FILE,
  PROJECT_SCHEMA_VERSION,
  STALE_PLANNING_FILES,
  UNIT_DELETION_GRACE_MS,
  WRITER_INDEX_SCHEMA_VERSION,
  atomicWriteJson,
  atomicWriteText,
  assertWriterProjectDirectoryAvailable,
  finalizeUnit,
  isInside,
  parseMarkdownUnits,
  purgeExpiredWriterUnits,
  readWriterProject,
  reconcileBlocks,
  renderTeleprompterText,
  safeFolderName,
  sha256,
  syncWriterProject,
  textSimilarity,
  updateUnitPreparation,
};
