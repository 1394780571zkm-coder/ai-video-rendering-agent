'use strict';
const selectionAnchors = require('./selection-anchors.js');

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { TextDecoder } = require('node:util');

const CREATIVE_INTENT_FILENAME = '用户创作意图.md';
const SHARED_ASSETS_DIRNAME = '通用素材';
const CREATIVE_INTENT_SCHEMA_VERSION = 1;
const CREATIVE_INTENT_MODES = Object.freeze(['visual_idea', 'provided_video', 'talking_head', 'on_camera', 'store_material']);
const CREATIVE_INTENT_STATUSES = Object.freeze(['confirmed', 'needs_reanchor']);
const CONTEXT_CHARACTER_COUNT = 24;
const MAX_ATTACHMENT_COUNT = 50;
const MAX_ATTACHMENT_BYTES = Object.freeze({
  image: 100 * 1024 * 1024,
  video: 1024 * 1024 * 1024,
  text: 10 * 1024 * 1024,
});
const EXTENSION_MEDIA_TYPES = Object.freeze({
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.avif': 'image',
  '.bmp': 'image',
  '.mp4': 'video',
  '.mov': 'video',
  '.webm': 'video',
  '.mkv': 'video',
  '.md': 'text',
  '.txt': 'text',
});

const SOURCE_START = '<!-- creative-intent:source:start -->';
const SOURCE_END = '<!-- creative-intent:source:end -->';
const INSTRUCTION_START = '<!-- creative-intent:instruction:start -->';
const INSTRUCTION_END = '<!-- creative-intent:instruction:end -->';
const PURPOSE_START = '<!-- creative-intent:purpose:start -->';
const PURPOSE_END = '<!-- creative-intent:purpose:end -->';
const RESERVED_MARKERS = Object.freeze([
  SOURCE_START,
  SOURCE_END,
  INSTRUCTION_START,
  INSTRUCTION_END,
  PURPOSE_START,
  PURPOSE_END,
]);

function invalid(message, code = 'CREATIVE_INTENT_INVALID') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invariant(condition, message, code) {
  if (!condition) throw invalid(message, code);
}

function normalizeText(value) {
  return String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function sha256Text(value) {
  return sha256(Buffer.from(String(value), 'utf8'));
}

function isInside(parentPath, childPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function assertSafeId(value, label) {
  const id = String(value || '').trim().toLowerCase();
  invariant(/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id), `${label}编号无效：${value || '(empty)'}`);
  return id;
}

function newId(prefix) {
  return `${prefix}-${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;
}

function ensureNoReservedMarker(value, label) {
  const text = normalizeText(value);
  const marker = RESERVED_MARKERS.find((entry) => text.includes(entry));
  invariant(!marker, `${label}中包含文档结构保留标记：${marker}`);
  return text;
}

function contextBefore(narration, start) {
  return narration.slice(Math.max(0, start - CONTEXT_CHARACTER_COUNT), start);
}

function contextAfter(narration, end) {
  return narration.slice(end, Math.min(narration.length, end + CONTEXT_CHARACTER_COUNT));
}

function jsonString(value) {
  return JSON.stringify(String(value ?? ''));
}

function parseJsonString(value, label) {
  try {
    const parsed = JSON.parse(String(value || '').trim());
    invariant(typeof parsed === 'string', `${label}必须是字符串。`);
    return normalizeText(parsed);
  } catch (error) {
    if (error?.code === 'CREATIVE_INTENT_INVALID') throw error;
    throw invalid(`${label}不是有效的可见字符串：${error.message}`);
  }
}

function field(block, label, required = true) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = normalizeText(block).match(new RegExp(`^\\s*-\\s*${escaped}\\s*[：:]\\s*(.*?)\\s*$`, 'm'));
  if (!match && required) throw invalid(`用户创作意图.md 缺少“${label}”字段。`);
  return match?.[1]?.trim() || '';
}

function markedText(block, startMarker, endMarker, label) {
  const start = block.indexOf(startMarker);
  const end = block.indexOf(endMarker);
  invariant(start >= 0 && end > start, `用户创作意图.md 缺少“${label}”内容标记。`);
  invariant(block.indexOf(startMarker, start + startMarker.length) < 0, `用户创作意图.md 的“${label}”起始标记重复。`);
  invariant(block.indexOf(endMarker, end + endMarker.length) < 0, `用户创作意图.md 的“${label}”结束标记重复。`);
  return normalizeText(block.slice(start + startMarker.length, end)).replace(/^\n/, '').replace(/\n$/, '');
}

function isSharedAssetRelativePath(relativePath) {
  const normalized = String(relativePath || '').replace(/\\/g, '/').trim();
  if (!normalized || path.posix.isAbsolute(normalized)) return false;
  const parts = normalized.split('/');
  if (parts.length < 2 || parts[0] !== SHARED_ASSETS_DIRNAME) return false;
  return !parts.some((part) => !part || part === '.' || part === '..');
}

function resolveProjectRootFromUnitRoot(unitRoot) {
  const resolvedUnitRoot = path.resolve(String(unitRoot || ''));
  const parent = path.dirname(resolvedUnitRoot);
  if (path.basename(parent).toLowerCase() === 'units') return path.dirname(parent);
  return parent;
}

function resolveCreativeIntentAttachmentPath(unitRoot, relativePath) {
  const normalized = String(relativePath || '').replace(/\\/g, '/').trim();
  if (!normalized || path.posix.isAbsolute(normalized)) return '';
  const parts = normalized.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return '';
  if (isSharedAssetRelativePath(normalized)) {
    const projectRoot = resolveProjectRootFromUnitRoot(unitRoot);
    const sharedRoot = path.resolve(projectRoot, SHARED_ASSETS_DIRNAME);
    const candidate = path.resolve(projectRoot, ...parts);
    return isInside(sharedRoot, candidate) ? candidate : '';
  }
  const resolvedUnitRoot = path.resolve(String(unitRoot || ''));
  const candidate = path.resolve(resolvedUnitRoot, ...parts);
  return isInside(resolvedUnitRoot, candidate) ? candidate : '';
}

function normalizeAttachment(value, intentId) {
  const attachmentId = assertSafeId(value?.attachmentId || value?.id, '附件');
  const relativePath = String(value?.relativePath || '').replace(/\\/g, '/').trim();
  invariant(relativePath && !path.posix.isAbsolute(relativePath), `附件 ${attachmentId} 的相对路径无效。`);
  invariant(!relativePath.split('/').some((part) => !part || part === '.' || part === '..'), `附件 ${attachmentId} 的相对路径不安全。`);
  const expectedPrefix = `素材/用户创作意图/${intentId}/`;
  const isShared = isSharedAssetRelativePath(relativePath);
  invariant(isShared || relativePath.startsWith(expectedPrefix), `附件 ${attachmentId} 不属于意图 ${intentId} 的素材目录或项目通用素材目录。`);
  const mediaType = String(value?.mediaType || '').trim().toLowerCase();
  invariant(['image', 'video', 'text'].includes(mediaType), `附件 ${attachmentId} 的媒体类型无效：${mediaType || '(empty)'}`);
  const extensionMediaType = EXTENSION_MEDIA_TYPES[path.posix.extname(relativePath).toLowerCase()];
  invariant(extensionMediaType === mediaType, `附件 ${attachmentId} 的媒体类型与相对路径扩展名不一致。`);
  const purpose = ensureNoReservedMarker(value?.purpose, `附件 ${attachmentId} 的用途`).trim();
  const purposeConfirmed = value?.purposeConfirmed === true;
  invariant(!purposeConfirmed || purpose, `附件 ${attachmentId} 已确认用途，但用途文字为空。`);
  const hash = String(value?.sha256 || '').trim().toLowerCase();
  invariant(!hash || /^[a-f0-9]{64}$/.test(hash), `附件 ${attachmentId} 的 SHA-256 无效。`);
  const size = Number(value?.size) || 0;
  invariant(Number.isSafeInteger(size) && size >= 0, `附件 ${attachmentId} 的字节数无效。`);
  return {
    attachmentId,
    relativePath,
    mediaType,
    purpose,
    purposeConfirmed,
    sha256: hash,
    size,
  };
}

function normalizeAtomicSkill(value) {
  if (!value) return null;
  const skillId = assertSafeId(value.skillId || value.id, '原子技能');
  const clean = (entry, label, maximum = 500) => {
    const text = ensureNoReservedMarker(entry, label).trim();
    invariant(text.length <= maximum, `${label}过长。`);
    return text;
  };
  const relativePath = clean(value.relativePath, `原子技能 ${skillId} 的相对路径`);
  invariant(relativePath && !path.posix.isAbsolute(relativePath), `原子技能 ${skillId} 的相对路径无效。`);
  invariant(!relativePath.replace(/\\/g, '/').split('/').some((part) => !part || part === '.' || part === '..'), `原子技能 ${skillId} 的相对路径不安全。`);
  const selectedReferenceId = value.selectedReferenceId ? assertSafeId(value.selectedReferenceId, '参考视频') : '';
  const selectedReferenceRelativePath = clean(value.selectedReferenceRelativePath, `原子技能 ${skillId} 的参考视频相对路径`);
  if (selectedReferenceRelativePath) {
    invariant(!path.posix.isAbsolute(selectedReferenceRelativePath), `原子技能 ${skillId} 的参考视频路径无效。`);
    invariant(!selectedReferenceRelativePath.replace(/\\/g, '/').split('/').some((part) => !part || part === '.' || part === '..'), `原子技能 ${skillId} 的参考视频路径不安全。`);
  }
  return {
    skillId,
    title: clean(value.title, `原子技能 ${skillId} 的名称`, 240),
    category: clean(value.category, `原子技能 ${skillId} 的分类`, 500),
    relativePath: relativePath.replace(/\\/g, '/'),
    selectedReferenceId,
    selectedReferenceName: clean(value.selectedReferenceName, `原子技能 ${skillId} 的参考视频名称`, 240),
    selectedReferenceRelativePath: selectedReferenceRelativePath.replace(/\\/g, '/'),
  };
}

function normalizeIntent(value) {
  const intentId = assertSafeId(value?.intentId || value?.id, '创作意图');
  const status = String(value?.status || 'confirmed').trim().toLowerCase();
  invariant(CREATIVE_INTENT_STATUSES.includes(status), `意图 ${intentId} 的状态无效：${status}`);
  const mode = String(value?.mode || '').trim().toLowerCase() === 'talking_head'
    ? 'provided_video'
    : String(value?.mode || '').trim().toLowerCase();
  invariant(CREATIVE_INTENT_MODES.includes(mode), `意图 ${intentId} 的模式无效：${mode || '(empty)'}`);
  const start = Number(value?.start);
  const end = Number(value?.end);
  invariant(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start, `意图 ${intentId} 的 UTF-16 范围无效。`);
  const sourceText = ensureNoReservedMarker(value?.sourceText, `意图 ${intentId} 的选区原文`);
  invariant(sourceText.length === end - start, `意图 ${intentId} 的 UTF-16 范围长度与选区原文不一致。`);
  const instruction = ensureNoReservedMarker(value?.instruction, `意图 ${intentId} 的想法`).trim();
  invariant(!value.relatedSelections || (Array.isArray(value.relatedSelections) && value.relatedSelections.length <= 19), '一次任务最多关联 20 段文字。');
  const attachments = (Array.isArray(value?.attachments) ? value.attachments : []).map((entry) => normalizeAttachment(entry, intentId));
  invariant(attachments.length <= MAX_ATTACHMENT_COUNT, `意图 ${intentId} 的附件超过 ${MAX_ATTACHMENT_COUNT} 个。`);
  invariant(new Set(attachments.map((entry) => entry.attachmentId)).size === attachments.length, `意图 ${intentId} 含有重复附件编号。`);
  return {
    intentId,
    status,
    mode,
    start,
    end,
    sourceText,
    orphanedAt: value.orphanedAt && Number.isFinite(Date.parse(value.orphanedAt)) ? new Date(value.orphanedAt).toISOString() : '',
    sourceTextSha256: sha256Text(sourceText),
    leftContext: normalizeText(value?.leftContext),
    rightContext: normalizeText(value?.rightContext),
    instruction,
    relatedSelections: (Array.isArray(value.relatedSelections) ? value.relatedSelections : []).map(selectionAnchors.normalize),
    atomicSkill: normalizeAtomicSkill(value?.atomicSkill),
    attachments,
  };
}

function creativeIntentExecutionHash(value) {
  const intent = normalizeIntent(value);
  return sha256Text(JSON.stringify({
    intentId: intent.intentId,
    status: intent.status,
    mode: intent.mode,
    start: intent.start,
    end: intent.end,
    sourceText: intent.sourceText,
    instruction: intent.instruction,
    ...(intent.relatedSelections.length ? { relatedSelections: intent.relatedSelections.map(({ sourceText, status }) => ({ sourceText, status })) } : {}),
    atomicSkill: intent.atomicSkill,
    attachments: intent.attachments.map((attachment) => ({
      attachmentId: attachment.attachmentId,
      relativePath: attachment.relativePath,
      mediaType: attachment.mediaType,
      purpose: attachment.purpose,
      purposeConfirmed: attachment.purposeConfirmed,
      sha256: attachment.sha256,
      size: attachment.size,
    })),
  }));
}

function emptyStore(unitRoot = '') {
  const resolvedRoot = unitRoot ? path.resolve(unitRoot) : '';
  return {
    schemaVersion: CREATIVE_INTENT_SCHEMA_VERSION,
    unitRoot: resolvedRoot,
    sourcePath: resolvedRoot ? path.join(resolvedRoot, CREATIVE_INTENT_FILENAME) : '',
    intents: [],
  };
}

function normalizeStore(value, unitRoot = '') {
  const store = emptyStore(unitRoot || value?.unitRoot || '');
  const intents = (Array.isArray(value?.intents) ? value.intents : []).map(normalizeIntent);
  invariant(new Set(intents.map((entry) => entry.intentId)).size === intents.length, '用户创作意图.md 含有重复意图编号。');
  store.intents = intents;
  return store;
}

function renderAttachment(attachment) {
  return [
    `### 附件：${attachment.attachmentId}`,
    '',
    `- 相对路径：${attachment.relativePath}`,
    `- 媒体类型：${attachment.mediaType}`,
    `- 用途已确认：${attachment.purposeConfirmed ? '是' : '否'}`,
    `- 文件 SHA-256：${attachment.sha256 || '未记录'}`,
    `- 字节数：${attachment.size}`,
    '',
    '#### 用途',
    PURPOSE_START,
    attachment.purpose,
    PURPOSE_END,
    '',
  ].join('\n');
}

function renderIntent(intent) {
  return [
    `## 意图：${intent.intentId}`,
    '',
    `- 状态：${intent.status}`,
    `- 模式：${intent.mode}`,
    `- UTF-16 范围：${intent.start}-${intent.end}`,
    `- 原文哈希：${intent.sourceTextSha256}`,
    ...(intent.orphanedAt ? [`- 原文丢失时间：${intent.orphanedAt}`] : []),
    `- 左侧上下文：${jsonString(intent.leftContext)}`,
    `- 右侧上下文：${jsonString(intent.rightContext)}`,
    `- 原子技能选择：${intent.atomicSkill ? JSON.stringify(intent.atomicSkill) : '未选择'}`,
    ...(intent.relatedSelections.length ? [`- 关联文字：${JSON.stringify(intent.relatedSelections)}`] : []),
    '',
    '### 选区原文',
    SOURCE_START,
    intent.sourceText,
    SOURCE_END,
    '',
    '### 想法',
    INSTRUCTION_START,
    intent.instruction,
    INSTRUCTION_END,
    '',
    ...(intent.attachments.length ? intent.attachments.map(renderAttachment) : ['### 附件', '', '当前没有附件。', '']),
  ].join('\n');
}

function renderCreativeIntentMarkdown(value) {
  const store = normalizeStore(value, value?.unitRoot || '');
  return [
    '# 用户创作意图',
    '',
    '> 本文件是当前 Unit 的唯一创作意图权威。可直接修改每条意图的模式、想法和附件用途；程序会以这里可见的内容为准。',
    '> 模式使用：visual_idea、provided_video、store_material。旧的 talking_head 会自动按 provided_video 读取。UTF-16 范围使用 JavaScript 字符串坐标。',
    '',
    ...(store.intents.length ? store.intents.map(renderIntent) : ['当前没有已记录的创作意图。', '']),
  ].join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

function splitHeadingBlocks(markdown, pattern) {
  const text = normalizeText(markdown);
  const matches = [...text.matchAll(pattern)];
  return matches.map((match, index) => ({
    id: match[1],
    block: text.slice(match.index, matches[index + 1]?.index ?? text.length),
  }));
}

function parseAttachmentBlock(block, intentId, attachmentId) {
  const mediaType = field(block, '媒体类型');
  const purposeConfirmedText = field(block, '用途已确认');
  invariant(['是', '否'].includes(purposeConfirmedText), `附件 ${attachmentId} 的“用途已确认”只能写“是”或“否”。`);
  return normalizeAttachment({
    attachmentId,
    relativePath: field(block, '相对路径'),
    mediaType,
    purposeConfirmed: purposeConfirmedText === '是',
    sha256: field(block, '文件 SHA-256') === '未记录' ? '' : field(block, '文件 SHA-256'),
    size: Number(field(block, '字节数')),
    purpose: markedText(block, PURPOSE_START, PURPOSE_END, `附件 ${attachmentId} 的用途`),
  }, intentId);
}

function parseCreativeIntentMarkdown(markdown, options = {}) {
  const text = normalizeText(markdown);
  invariant(/^# 用户创作意图\s*$/m.test(text), `文件不是有效的 ${CREATIVE_INTENT_FILENAME}。`);
  const intentBlocks = splitHeadingBlocks(text, /^## 意图：([a-zA-Z0-9_-]+)\s*$/gm);
  const intents = intentBlocks.map(({ id, block }) => {
    const range = field(block, 'UTF-16 范围').match(/^(\d+)\s*-\s*(\d+)$/);
    invariant(range, `意图 ${id} 的 UTF-16 范围格式无效。`);
    const attachmentBlocks = splitHeadingBlocks(block, /^### 附件：([a-zA-Z0-9_-]+)\s*$/gm);
    const atomicSkillField = field(block, '原子技能选择', false);
    let atomicSkill = null;
    if (atomicSkillField && atomicSkillField !== '未选择') {
      try { atomicSkill = JSON.parse(atomicSkillField); }
      catch (error) { throw invalid(`意图 ${id} 的原子技能选择不是有效 JSON：${error.message}`); }
    }
    return normalizeIntent({
      intentId: id,
      status: field(block, '状态'),
      orphanedAt: field(block, '原文丢失时间', false),
      mode: field(block, '模式'),
      start: Number(range[1]),
      end: Number(range[2]),
      sourceText: markedText(block, SOURCE_START, SOURCE_END, `意图 ${id} 的选区原文`),
      leftContext: parseJsonString(field(block, '左侧上下文'), `意图 ${id} 的左侧上下文`),
      rightContext: parseJsonString(field(block, '右侧上下文'), `意图 ${id} 的右侧上下文`),
      instruction: markedText(block, INSTRUCTION_START, INSTRUCTION_END, `意图 ${id} 的想法`),
      atomicSkill,
      relatedSelections: field(block, '关联文字', false) ? JSON.parse(field(block, '关联文字', false)) : [],
      attachments: attachmentBlocks.map((entry) => parseAttachmentBlock(entry.block, assertSafeId(id, '创作意图'), entry.id)),
    });
  });
  return normalizeStore({ intents }, options.unitRoot || '');
}

async function assertUnitRoot(unitRoot) {
  invariant(unitRoot && path.isAbsolute(unitRoot), '必须提供 Unit 绝对路径。');
  const resolved = path.resolve(unitRoot);
  const stat = await fsp.lstat(resolved).catch(() => null);
  invariant(stat?.isDirectory() && !stat.isSymbolicLink(), `Unit 目录不存在、不安全或不是普通目录：${resolved}`);
  return resolved;
}

async function assertSafeDirectoryTree(unitRoot, targetRoot) {
  const resolvedUnitRoot = path.resolve(unitRoot);
  const resolvedTargetRoot = path.resolve(targetRoot);
  invariant(isInside(resolvedUnitRoot, resolvedTargetRoot), '附件目录越出 Unit。');
  const relativeParts = path.relative(resolvedUnitRoot, resolvedTargetRoot).split(path.sep).filter(Boolean);
  let current = resolvedUnitRoot;
  for (const part of relativeParts) {
    current = path.join(current, part);
    const stat = await fsp.lstat(current).catch(() => null);
    invariant(stat?.isDirectory() && !stat.isSymbolicLink(), `附件目录不是安全的普通目录：${current}`);
  }
  const [realUnitRoot, realTargetRoot] = await Promise.all([fsp.realpath(resolvedUnitRoot), fsp.realpath(resolvedTargetRoot)]);
  invariant(isInside(realUnitRoot, realTargetRoot), '附件目录真实路径越出 Unit。');
  return realTargetRoot;
}

async function atomicWriteText(targetPath, content) {
  const suffix = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const temporary = path.join(path.dirname(targetPath), `.${path.basename(targetPath)}.${suffix}.tmp`);
  const handle = await fsp.open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fsp.rename(temporary, targetPath);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
    const backup = `${temporary}.bak`;
    let backedUp = false;
    try {
      const existing = await fsp.lstat(targetPath).catch(() => null);
      invariant(!existing || (existing.isFile() && !existing.isSymbolicLink()), `创作意图目标不是普通文件：${targetPath}`);
      if (existing) {
        await fsp.rename(targetPath, backup);
        backedUp = true;
      }
      await fsp.rename(temporary, targetPath);
      if (backedUp) await fsp.rm(backup, { force: true });
    } catch (installError) {
      if (backedUp && !(await fsp.lstat(targetPath).catch(() => null))) await fsp.rename(backup, targetPath).catch(() => {});
      throw installError;
    }
  } finally {
    await fsp.rm(temporary, { force: true }).catch(() => {});
  }
}

async function readCreativeIntentStore(options = {}) {
  const unitRoot = await assertUnitRoot(options.unitRoot);
  const sourcePath = path.join(unitRoot, CREATIVE_INTENT_FILENAME);
  const stat = await fsp.lstat(sourcePath).catch(() => null);
  if (!stat) return emptyStore(unitRoot);
  invariant(stat.isFile() && !stat.isSymbolicLink(), `${CREATIVE_INTENT_FILENAME} 不是安全的普通文件。`);
  const store = parseCreativeIntentMarkdown(await fsp.readFile(sourcePath, 'utf8'), { unitRoot });
  return typeof options.narration === 'string' ? reanchorCreativeIntentStore(store, options.narration) : store;
}

async function writeCreativeIntentStore(options = {}) {
  const unitRoot = await assertUnitRoot(options.unitRoot || options.store?.unitRoot);
  const store = normalizeStore(options.store || options, unitRoot);
  const sourcePath = path.join(unitRoot, CREATIVE_INTENT_FILENAME);
  await atomicWriteText(sourcePath, renderCreativeIntentMarkdown(store));
  return { ...store, unitRoot, sourcePath };
}

function candidateOffsets(narration, sourceText) {
  const offsets = [];
  let cursor = 0;
  while (cursor <= narration.length - sourceText.length) {
    const index = narration.indexOf(sourceText, cursor);
    if (index < 0) break;
    offsets.push(index);
    cursor = index + Math.max(1, sourceText.length);
  }
  return offsets;
}

function reanchorCreativeIntent(intentValue, narrationValue) {
  const intent = normalizeIntent(intentValue);
  const narration = normalizeText(narrationValue);
  if (narration.slice(intent.start, intent.end) === intent.sourceText) {
    return {
      ...intent,
      status: intent.relatedSelections.some((anchor) => anchor.status === 'needs_reanchor') ? 'needs_reanchor' : 'confirmed',
      leftContext: contextBefore(narration, intent.start),
      rightContext: contextAfter(narration, intent.end),
    };
  }
  const offsets = candidateOffsets(narration, intent.sourceText);
  let candidates = offsets;
  if (offsets.length > 1) {
    const contextual = offsets.filter((start) => {
      const end = start + intent.sourceText.length;
      const leftMatches = !intent.leftContext || narration.slice(Math.max(0, start - intent.leftContext.length), start) === intent.leftContext;
      const rightMatches = !intent.rightContext || narration.slice(end, end + intent.rightContext.length) === intent.rightContext;
      return leftMatches && rightMatches;
    });
    if (contextual.length) candidates = contextual;
  }
  if (candidates.length !== 1) return { ...intent, status: 'needs_reanchor' };
  const start = candidates[0];
  const end = start + intent.sourceText.length;
  return {
    ...intent,
    status: intent.relatedSelections.some((anchor) => anchor.status === 'needs_reanchor') ? 'needs_reanchor' : 'confirmed',
    start,
    end,
    leftContext: contextBefore(narration, start),
    rightContext: contextAfter(narration, end),
  };
}

function reanchorCreativeIntentStore(storeValue, narration) {
  const store = normalizeStore(storeValue, storeValue?.unitRoot || '');
  return { ...store, intents: store.intents.map((intent) => reanchorCreativeIntent(intent, narration)) };
}

async function reanchorCreativeIntents(options = {}) {
  invariant(typeof options.narration === 'string', '重锚必须提供当前 Unit 原文。');
  const current = await readCreativeIntentStore({ unitRoot: options.unitRoot });
  const next = reanchorCreativeIntentStore(current, options.narration);
  return options.write === false ? next : writeCreativeIntentStore({ unitRoot: options.unitRoot, store: next });
}

async function saveCreativeIntent(options = {}) {
  invariant(typeof options.narration === 'string', '保存创作意图必须提供当前 Unit 原文。');
  const narration = normalizeText(options.narration);
  const patch = options.intent || options.patch || options;
  const current = await readCreativeIntentStore({ unitRoot: options.unitRoot });
  const intentId = patch.intentId ? assertSafeId(patch.intentId, '创作意图') : newId('intent');
  const index = current.intents.findIndex((entry) => entry.intentId === intentId);
  const previous = index >= 0 ? current.intents[index] : null;
  const start = patch.start === undefined ? previous?.start : Number(patch.start);
  const end = patch.end === undefined ? previous?.end : Number(patch.end);
  invariant(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start && end <= narration.length, `意图 ${intentId} 的选区范围越出当前 Unit。`);
  const selected = narration.slice(start, end);
  if (patch.sourceText !== undefined) invariant(normalizeText(patch.sourceText) === selected, `意图 ${intentId} 的 sourceText 与当前选区不一致。`);
  const nextIntent = normalizeIntent({
    ...(previous || {}),
    ...patch,
    intentId,
    status: 'confirmed',
    mode: patch.mode ?? previous?.mode,
    start,
    end,
    sourceText: selected,
    leftContext: contextBefore(narration, start),
    rightContext: contextAfter(narration, end),
    instruction: patch.instruction ?? previous?.instruction ?? '',
    atomicSkill: patch.atomicSkill === undefined ? previous?.atomicSkill ?? null : patch.atomicSkill,
    attachments: patch.attachments ?? previous?.attachments ?? [],
  });
  const intents = [...current.intents];
  if (index >= 0) intents[index] = nextIntent;
  else intents.push(nextIntent);
  const store = await writeCreativeIntentStore({ unitRoot: options.unitRoot, store: { ...current, intents } });
  return { ...store, intent: nextIntent, created: index < 0 };
}

function safeImportedName(sourcePath) {
  const extension = path.extname(sourcePath).toLowerCase();
  let stem = path.basename(sourcePath, path.extname(sourcePath))
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '－')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 80);
  if (!stem || /^\.{1,2}$/.test(stem)) stem = `附件-${sha256Text(sourcePath).slice(0, 8)}`;
  return `${stem}${extension}`;
}

async function uniqueDestination(root, fileName) {
  const extension = path.extname(fileName);
  const stem = path.basename(fileName, extension);
  for (let index = 0; index < 1000; index += 1) {
    const candidate = path.join(root, index ? `${stem}-${index + 1}${extension}` : fileName);
    if (!(await fsp.lstat(candidate).catch(() => null))) return candidate;
  }
  throw invalid(`无法为附件分配唯一文件名：${fileName}`);
}

function bytesStartWith(bytes, signature, offset = 0) {
  return bytes.length >= offset + signature.length && bytes.subarray(offset, offset + signature.length).equals(signature);
}

function validateImageMagic(extension, bytes) {
  if (extension === '.png') return bytesStartWith(bytes, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (extension === '.jpg' || extension === '.jpeg') return bytesStartWith(bytes, Buffer.from([255, 216, 255]));
  if (extension === '.gif') return bytes.subarray(0, 6).toString('ascii') === 'GIF87a' || bytes.subarray(0, 6).toString('ascii') === 'GIF89a';
  if (extension === '.webp') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (extension === '.bmp') return bytes.subarray(0, 2).toString('ascii') === 'BM';
  if (extension === '.avif') return bytes.subarray(4, 8).toString('ascii') === 'ftyp' && /avif|avis/m.test(bytes.subarray(8, 32).toString('ascii'));
  return false;
}

function validateVideoMagic(extension, bytes) {
  if (extension === '.mp4' || extension === '.mov') return bytes.subarray(4, 8).toString('ascii') === 'ftyp';
  if (extension === '.webm' || extension === '.mkv') return bytesStartWith(bytes, Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return false;
}

async function inspectAttachmentSource(sourcePath, requestedMediaType = '') {
  invariant(sourcePath && path.isAbsolute(sourcePath), '附件必须提供绝对来源路径。');
  const source = path.resolve(sourcePath);
  const stat = await fsp.lstat(source).catch(() => null);
  invariant(stat?.isFile() && !stat.isSymbolicLink(), `附件不存在、不是普通文件或属于符号链接：${source}`);
  invariant(stat.size > 0, `不能登记零字节附件：${source}`);
  const extension = path.extname(source).toLowerCase();
  const mediaType = EXTENSION_MEDIA_TYPES[extension];
  invariant(mediaType, `附件格式不受支持：${extension || '(无扩展名)'}`);
  invariant(!requestedMediaType || requestedMediaType === mediaType, `附件媒体类型与扩展名不一致：${requestedMediaType} / ${extension}`);
  invariant(stat.size <= MAX_ATTACHMENT_BYTES[mediaType], `附件超过 ${mediaType} 类型允许的最大大小。`);
  const handle = await fsp.open(source, 'r');
  const header = Buffer.alloc(Math.min(64, stat.size));
  try {
    await handle.read(header, 0, header.length, 0);
  } finally {
    await handle.close();
  }
  if (mediaType === 'image') invariant(validateImageMagic(extension, header), `图片附件的真实文件签名与扩展名不一致：${source}`);
  if (mediaType === 'video') invariant(validateVideoMagic(extension, header), `视频附件的真实文件签名与扩展名不一致：${source}`);
  if (mediaType === 'text') {
    const content = await fsp.readFile(source);
    invariant(!content.includes(0), `文本附件包含二进制空字节：${source}`);
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(content);
    } catch {
      throw invalid(`文本附件不是有效 UTF-8：${source}`);
    }
  }
  return { source, stat, extension, mediaType };
}

function inspectAttachmentBuffer(fileName, value, requestedMediaType = '') {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value || []);
  invariant(bytes.length > 0, '不能登记零字节附件。');
  const safeName = path.basename(String(fileName || '').trim());
  invariant(safeName, '内存附件缺少文件名。');
  const extension = path.extname(safeName).toLowerCase();
  const mediaType = EXTENSION_MEDIA_TYPES[extension];
  invariant(mediaType, `附件格式不受支持：${extension || '(无扩展名)'}`);
  invariant(!requestedMediaType || requestedMediaType === mediaType, `附件媒体类型与扩展名不一致：${requestedMediaType} / ${extension}`);
  invariant(bytes.length <= MAX_ATTACHMENT_BYTES[mediaType], `附件超过 ${mediaType} 类型允许的最大大小。`);
  if (mediaType === 'image') invariant(validateImageMagic(extension, bytes), `图片附件的真实文件签名与扩展名不一致：${safeName}`);
  if (mediaType === 'video') invariant(validateVideoMagic(extension, bytes), `视频附件的真实文件签名与扩展名不一致：${safeName}`);
  if (mediaType === 'text') {
    invariant(!bytes.includes(0), `文本附件包含二进制空字节：${safeName}`);
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw invalid(`文本附件不是有效 UTF-8：${safeName}`);
    }
  }
  return { bytes, fileName: safeName, extension, mediaType };
}

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return hash.digest('hex');
}

async function attachCreativeIntentFile(options = {}) {
  const unitRoot = await assertUnitRoot(options.unitRoot);
  const intentId = assertSafeId(options.intentId, '创作意图');
  const store = await readCreativeIntentStore({ unitRoot });
  const index = store.intents.findIndex((entry) => entry.intentId === intentId);
  invariant(index >= 0, `找不到创作意图：${intentId}`);
  const source = await inspectAttachmentSource(options.sourcePath, String(options.mediaType || '').trim().toLowerCase());
  const purpose = ensureNoReservedMarker(options.purpose, '附件用途').trim();
  const purposeConfirmed = options.purposeConfirmed === true;
  invariant(!purposeConfirmed || purpose, '确认附件用途前必须填写用途说明。');
  const attachmentId = options.attachmentId ? assertSafeId(options.attachmentId, '附件') : newId('attachment');
  invariant(!store.intents[index].attachments.some((entry) => entry.attachmentId === attachmentId), `附件编号已存在：${attachmentId}`);
  const attachmentRoot = path.resolve(unitRoot, '素材', '用户创作意图', intentId);
  invariant(isInside(unitRoot, attachmentRoot), '创作意图附件目录越出 Unit。');
  await fsp.mkdir(attachmentRoot, { recursive: true });
  const safeAttachmentRoot = await assertSafeDirectoryTree(unitRoot, attachmentRoot);
  const destination = await uniqueDestination(safeAttachmentRoot, safeImportedName(source.source));
  invariant(isInside(safeAttachmentRoot, destination), '创作意图附件目标路径越界。');
  await fsp.copyFile(source.source, destination, fs.constants.COPYFILE_EXCL);
  try {
    const relativePath = path.relative(await fsp.realpath(unitRoot), destination).split(path.sep).join('/');
    const attachment = normalizeAttachment({
      attachmentId,
      relativePath,
      mediaType: source.mediaType,
      purpose,
      purposeConfirmed,
      sha256: await hashFile(destination),
      size: source.stat.size,
    }, intentId);
    const intent = {
      ...store.intents[index],
      attachments: [...store.intents[index].attachments, attachment],
    };
    const intents = [...store.intents];
    intents[index] = intent;
    const written = await writeCreativeIntentStore({ unitRoot, store: { ...store, intents } });
    return { ...written, intent, attachment, copiedPath: destination };
  } catch (error) {
    await fsp.rm(destination, { force: true }).catch(() => {});
    throw error;
  }
}

async function attachCreativeIntentBuffer(options = {}) {
  const unitRoot = await assertUnitRoot(options.unitRoot);
  const intentId = assertSafeId(options.intentId, '创作意图');
  const store = await readCreativeIntentStore({ unitRoot });
  const index = store.intents.findIndex((entry) => entry.intentId === intentId);
  invariant(index >= 0, `找不到创作意图：${intentId}`);
  const source = inspectAttachmentBuffer(options.fileName, options.bytes, String(options.mediaType || '').trim().toLowerCase());
  const purpose = ensureNoReservedMarker(options.purpose, '附件用途').trim();
  const purposeConfirmed = options.purposeConfirmed === true;
  invariant(!purposeConfirmed || purpose, '确认附件用途前必须填写用途说明。');
  const attachmentId = options.attachmentId ? assertSafeId(options.attachmentId, '附件') : newId('attachment');
  invariant(!store.intents[index].attachments.some((entry) => entry.attachmentId === attachmentId), `附件编号已存在：${attachmentId}`);
  const attachmentRoot = path.resolve(unitRoot, '素材', '用户创作意图', intentId);
  invariant(isInside(unitRoot, attachmentRoot), '创作意图附件目录越出 Unit。');
  await fsp.mkdir(attachmentRoot, { recursive: true });
  const safeAttachmentRoot = await assertSafeDirectoryTree(unitRoot, attachmentRoot);
  const destination = await uniqueDestination(safeAttachmentRoot, safeImportedName(source.fileName));
  invariant(isInside(safeAttachmentRoot, destination), '创作意图附件目标路径越界。');
  await fsp.writeFile(destination, source.bytes, { flag: 'wx' });
  try {
    const relativePath = path.relative(await fsp.realpath(unitRoot), destination).split(path.sep).join('/');
    const attachment = normalizeAttachment({
      attachmentId,
      relativePath,
      mediaType: source.mediaType,
      purpose,
      purposeConfirmed,
      sha256: sha256(source.bytes),
      size: source.bytes.length,
    }, intentId);
    const intent = {
      ...store.intents[index],
      attachments: [...store.intents[index].attachments, attachment],
    };
    const intents = [...store.intents];
    intents[index] = intent;
    const written = await writeCreativeIntentStore({ unitRoot, store: { ...store, intents } });
    return { ...written, intent, attachment, copiedPath: destination };
  } catch (error) {
    await fsp.rm(destination, { force: true }).catch(() => {});
    throw error;
  }
}

async function updateCreativeIntentAttachment(options = {}) {
  const unitRoot = await assertUnitRoot(options.unitRoot);
  const intentId = assertSafeId(options.intentId, '创作意图');
  const attachmentId = assertSafeId(options.attachmentId, '附件');
  const store = await readCreativeIntentStore({ unitRoot });
  const intentIndex = store.intents.findIndex((entry) => entry.intentId === intentId);
  invariant(intentIndex >= 0, `找不到创作意图：${intentId}`);
  const attachmentIndex = store.intents[intentIndex].attachments.findIndex((entry) => entry.attachmentId === attachmentId);
  invariant(attachmentIndex >= 0, `找不到附件：${attachmentId}`);
  const attachments = [...store.intents[intentIndex].attachments];
  const purpose = options.purpose === undefined ? attachments[attachmentIndex].purpose : ensureNoReservedMarker(options.purpose, '附件用途').trim();
  const purposeConfirmed = options.purposeConfirmed === undefined ? attachments[attachmentIndex].purposeConfirmed : options.purposeConfirmed === true;
  attachments[attachmentIndex] = normalizeAttachment({ ...attachments[attachmentIndex], purpose, purposeConfirmed }, intentId);
  const intents = [...store.intents];
  intents[intentIndex] = { ...intents[intentIndex], attachments };
  const written = await writeCreativeIntentStore({ unitRoot, store: { ...store, intents } });
  return { ...written, intent: intents[intentIndex], attachment: attachments[attachmentIndex] };
}

async function removeCreativeIntentAttachment(options = {}) {
  const unitRoot = await assertUnitRoot(options.unitRoot);
  const intentId = assertSafeId(options.intentId, '创作意图');
  const attachmentId = assertSafeId(options.attachmentId, '附件');
  const store = await readCreativeIntentStore({ unitRoot });
  const intentIndex = store.intents.findIndex((entry) => entry.intentId === intentId);
  invariant(intentIndex >= 0, `找不到创作意图：${intentId}`);
  const attachmentIndex = store.intents[intentIndex].attachments.findIndex((entry) => entry.attachmentId === attachmentId);
  invariant(attachmentIndex >= 0, `找不到附件：${attachmentId}`);
  const attachment = store.intents[intentIndex].attachments[attachmentIndex];
  const intents = [...store.intents];
  intents[intentIndex] = {
    ...intents[intentIndex],
    attachments: intents[intentIndex].attachments.filter((entry) => entry.attachmentId !== attachmentId),
  };
  const written = await writeCreativeIntentStore({ unitRoot, store: { ...store, intents } });
  return { ...written, intent: intents[intentIndex], attachment, fileRetained: true };
}

async function listSharedAssets(options = {}) {
  const projectRoot = path.resolve(String(options.projectRoot || ''));
  invariant(projectRoot, '缺少项目根目录。');
  const sharedRoot = path.resolve(projectRoot, SHARED_ASSETS_DIRNAME);
  invariant(isInside(projectRoot, sharedRoot), '通用素材目录越出项目。');
  const entries = await fsp.readdir(sharedRoot, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const items = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    const mediaType = EXTENSION_MEDIA_TYPES[ext];
    if (!mediaType) continue;
    const absolutePath = path.join(sharedRoot, entry.name);
    const stat = await fsp.lstat(absolutePath).catch(() => null);
    if (!stat?.isFile() || stat.isSymbolicLink() || stat.size <= 0) continue;
    const relativePath = `${SHARED_ASSETS_DIRNAME}/${entry.name}`;
    items.push({
      id: relativePath,
      name: entry.name,
      relativePath,
      path: absolutePath,
      previewUrl: pathToFileURL(absolutePath).href,
      mediaType,
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      isShared: true,
    });
  }
  items.sort((left, right) => (
    (Date.parse(right.modifiedAt) || 0) - (Date.parse(left.modifiedAt) || 0)
    || left.name.localeCompare(right.name, 'zh-CN')
  ));
  return items;
}

async function findExistingSharedAssetByHash(sharedRoot, targetHash, targetSize) {
  const entries = await fsp.readdir(sharedRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!EXTENSION_MEDIA_TYPES[ext]) continue;
    const candidate = path.join(sharedRoot, entry.name);
    const stat = await fsp.lstat(candidate).catch(() => null);
    if (!stat?.isFile() || stat.isSymbolicLink() || stat.size !== targetSize) continue;
    const candidateHash = await hashFile(candidate).catch(() => '');
    if (candidateHash === targetHash) {
      const relativePath = `${SHARED_ASSETS_DIRNAME}/${entry.name}`;
      return {
        id: relativePath,
        name: entry.name,
        relativePath,
        path: candidate,
        previewUrl: pathToFileURL(candidate).href,
        mediaType: EXTENSION_MEDIA_TYPES[ext],
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        sha256: candidateHash,
        isShared: true,
        deduplicated: true,
      };
    }
  }
  return null;
}

async function addSharedAssetFile(options = {}) {
  const projectRoot = path.resolve(String(options.projectRoot || ''));
  invariant(projectRoot, '缺少项目根目录。');
  const source = await inspectAttachmentSource(options.sourcePath, String(options.mediaType || '').trim().toLowerCase());
  const sharedRoot = path.resolve(projectRoot, SHARED_ASSETS_DIRNAME);
  invariant(isInside(projectRoot, sharedRoot), '通用素材目录越出项目。');
  await fsp.mkdir(sharedRoot, { recursive: true });
  const safeSharedRoot = await assertSafeDirectoryTree(projectRoot, sharedRoot);
  const incomingHash = await hashFile(source.source);
  const existing = await findExistingSharedAssetByHash(safeSharedRoot, incomingHash, source.stat.size);
  if (existing) return existing;
  const destination = await uniqueDestination(safeSharedRoot, safeImportedName(source.source));
  invariant(isInside(safeSharedRoot, destination), '通用素材目标路径越界。');
  await fsp.copyFile(source.source, destination, fs.constants.COPYFILE_EXCL);
  const stat = await fsp.lstat(destination);
  const fileName = path.basename(destination);
  const relativePath = `${SHARED_ASSETS_DIRNAME}/${fileName}`;
  return {
    id: relativePath,
    name: fileName,
    relativePath,
    path: destination,
    previewUrl: pathToFileURL(destination).href,
    mediaType: source.mediaType,
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    sha256: incomingHash,
    isShared: true,
    deduplicated: false,
  };
}

async function addSharedAssetBuffer(options = {}) {
  const projectRoot = path.resolve(String(options.projectRoot || ''));
  invariant(projectRoot, '缺少项目根目录。');
  const source = inspectAttachmentBuffer(options.fileName, options.bytes, String(options.mediaType || '').trim().toLowerCase());
  const sharedRoot = path.resolve(projectRoot, SHARED_ASSETS_DIRNAME);
  invariant(isInside(projectRoot, sharedRoot), '通用素材目录越出项目。');
  await fsp.mkdir(sharedRoot, { recursive: true });
  const safeSharedRoot = await assertSafeDirectoryTree(projectRoot, sharedRoot);
  const incomingHash = sha256(source.bytes);
  const existing = await findExistingSharedAssetByHash(safeSharedRoot, incomingHash, source.bytes.length);
  if (existing) return existing;
  const destination = await uniqueDestination(safeSharedRoot, safeImportedName(source.fileName));
  invariant(isInside(safeSharedRoot, destination), '通用素材目标路径越界。');
  await fsp.writeFile(destination, source.bytes, { flag: 'wx' });
  const stat = await fsp.lstat(destination);
  const fileName = path.basename(destination);
  const relativePath = `${SHARED_ASSETS_DIRNAME}/${fileName}`;
  return {
    id: relativePath,
    name: fileName,
    relativePath,
    path: destination,
    previewUrl: pathToFileURL(destination).href,
    mediaType: source.mediaType,
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    sha256: incomingHash,
    isShared: true,
    deduplicated: false,
  };
}

async function removeSharedAsset(options = {}) {
  const projectRoot = path.resolve(String(options.projectRoot || ''));
  invariant(projectRoot, '缺少项目根目录。');
  const relativePath = String(options.relativePath || '').replace(/\\/g, '/').trim();
  invariant(isSharedAssetRelativePath(relativePath), `无效的通用素材路径：${relativePath || '(empty)'}`);
  const sharedRoot = path.resolve(projectRoot, SHARED_ASSETS_DIRNAME);
  const targetPath = path.resolve(projectRoot, ...relativePath.split('/'));
  invariant(isInside(sharedRoot, targetPath) && targetPath !== sharedRoot, '通用素材删除路径越界。');
  const stat = await fsp.lstat(targetPath).catch(() => null);
  if (stat?.isFile() && !stat.isSymbolicLink()) await fsp.rm(targetPath, { force: true });
  return { removed: Boolean(stat?.isFile()), relativePath };
}

async function attachCreativeIntentSharedAsset(options = {}) {
  const unitRoot = await assertUnitRoot(options.unitRoot);
  const intentId = assertSafeId(options.intentId, '创作意图');
  const relativePath = String(options.relativePath || '').replace(/\\/g, '/').trim();
  invariant(isSharedAssetRelativePath(relativePath), `通用素材路径无效：${relativePath || '(empty)'}`);
  const store = await readCreativeIntentStore({ unitRoot });
  const index = store.intents.findIndex((entry) => entry.intentId === intentId);
  invariant(index >= 0, `找不到创作意图：${intentId}`);
  const resolvedPath = resolveCreativeIntentAttachmentPath(unitRoot, relativePath);
  invariant(resolvedPath, `通用素材路径越界：${relativePath}`);
  const source = await inspectAttachmentSource(resolvedPath, String(options.mediaType || '').trim().toLowerCase());
  const purpose = ensureNoReservedMarker(options.purpose, '附件用途').trim();
  const purposeConfirmed = options.purposeConfirmed === true;
  invariant(!purposeConfirmed || purpose, '确认附件用途前必须填写用途说明。');
  const attachmentId = options.attachmentId ? assertSafeId(options.attachmentId, '附件') : newId('attachment');
  invariant(!store.intents[index].attachments.some((entry) => entry.attachmentId === attachmentId), `附件编号已存在：${attachmentId}`);
  const attachment = normalizeAttachment({
    attachmentId,
    relativePath,
    mediaType: source.mediaType,
    purpose,
    purposeConfirmed,
    sha256: await hashFile(resolvedPath),
    size: source.stat.size,
  }, intentId);
  const intent = {
    ...store.intents[index],
    attachments: [...store.intents[index].attachments, attachment],
  };
  const intents = [...store.intents];
  intents[index] = intent;
  const written = await writeCreativeIntentStore({ unitRoot, store: { ...store, intents } });
  return { ...written, intent, attachment, referencedPath: resolvedPath };
}

module.exports = {
  CREATIVE_INTENT_FILENAME,
  CREATIVE_INTENT_MODES,
  CREATIVE_INTENT_SCHEMA_VERSION,
  SHARED_ASSETS_DIRNAME,
  addSharedAssetBuffer,
  addSharedAssetFile,
  attachCreativeIntentBuffer,
  attachCreativeIntentFile,
  attachCreativeIntentSharedAsset,
  creativeIntentExecutionHash,
  emptyStore,
  isSharedAssetRelativePath,
  listSharedAssets,
  parseCreativeIntentMarkdown,
  readCreativeIntentStore,
  removeCreativeIntentAttachment,
  removeSharedAsset,
  reanchorCreativeIntent,
  reanchorCreativeIntentStore,
  reanchorCreativeIntents,
  renderCreativeIntentMarkdown,
  resolveCreativeIntentAttachmentPath,
  saveCreativeIntent,
  sha256Text,
  updateCreativeIntent: saveCreativeIntent,
  updateCreativeIntentAttachment,
  writeCreativeIntentStore,
};
