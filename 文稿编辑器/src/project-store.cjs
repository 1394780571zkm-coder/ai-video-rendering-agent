'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const SCHEMA_VERSION = '3.0.0';
const DISCOVERY_SCHEMA_VERSION = '3.0.0-discovery';
const INDEX_SCHEMA_VERSION = '3.1.0';
const STORAGE_DIRECTORY = '文稿储存';
const SOURCE_DIRECTORY = '原始文本';
const ELEMENT_ROOT_DIRECTORY = '动效元素';
const ANALYSIS_FILE = '动效元素分析.md';
const INTERNAL_DIRECTORY = '.writer';
const INDEX_FILE = '动效元素索引.json';
const ALLOWED_OUTPUT_TYPES = new Set(['image', 'html', 'code', 'document']);
const PAYLOAD_KEYS = new Set(['schema_version', 'source_text', 'elements']);
const ELEMENT_KEYS = new Set([
  'primaryText', 'primaryStart', 'primaryEnd', 'linkedSpans', 'hoverSummary',
  'analysis', 'plan', 'outputType', 'generationPrompt',
]);
const LINKED_SPAN_KEYS = new Set(['text', 'start', 'end', 'reason']);
const ANALYSIS_ITEM_KEYS = new Set(['text', 'start', 'end', 'role', 'treatment']);
const INTERNAL_MATERIAL_NAMES = new Set([
  ANALYSIS_FILE, '素材说明.md', '素材清单.md', '素材清单.json', INDEX_FILE,
  'manifest.json', 'metadata.json', 'desktop.ini', 'thumbs.db',
]);
const IGNORABLE_CHARACTER = /[\s，。！？；：、,.!?;:'"“”‘’（）()【】\[\]《》〈〉—\-…·]/u;
const SOURCE_FILE_RETRY_DELAYS_MS = [10, 20, 40, 80];

function invariant(condition, message) {
  if (condition) return;
  const error = new Error(message);
  error.code = 'PROJECT_STORE_VALIDATION_FAILED';
  throw error;
}

function requireString(value, fieldName, options = {}) {
  invariant(typeof value === 'string', `${fieldName} 必须是字符串。`);
  const text = value.trim();
  if (!options.allowEmpty) invariant(text.length > 0, `${fieldName} 不能为空。`);
  return text;
}

function validateHoverSummary(value, fieldName) {
  const text = requireString(value, fieldName);
  invariant([...text].length <= 32, `${fieldName} 不能超过 32 个字符。`);
  invariant(!/[\r\n；;]/u.test(text), `${fieldName} 必须是单句简要概括，不能换行或使用分号。`);
  const sentenceMarks = text.match(/[。！？!?]/gu) || [];
  invariant(sentenceMarks.length <= 1 && (sentenceMarks.length === 0 || /[。！？!?]$/u.test(text)), `${fieldName} 必须是单句简要概括。`);
  return text;
}

function requireInteger(value, fieldName) {
  invariant(Number.isInteger(value) && value >= 0, `${fieldName} 必须是非负整数。`);
  return value;
}

function assertOnlyKeys(value, allowed, fieldName) {
  for (const key of Object.keys(value)) invariant(allowed.has(key), `${fieldName} 含有不允许的字段：${key}`);
}

function toPosix(relativePath) {
  return relativePath.split(path.sep).join('/');
}

function fromPosix(relativePath) {
  return String(relativePath || '').split('/').join(path.sep);
}

function isInside(parentPath, childPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function hashText(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function stableId(value, prefix = 'element') {
  return `${prefix}-${hashText(value).slice(0, 12)}`;
}

function validateProjectName(value) {
  const name = requireString(value, '项目名');
  invariant(name.length <= 80, '项目名不能超过 80 个字符。');
  invariant(!/[<>:"/\\|?*\u0000-\u001f]/u.test(name), '项目名包含 Windows 不允许的字符。');
  invariant(!/[. ]$/u.test(name), '项目名不能以句点或空格结尾。');
  invariant(!/^\.{1,2}$/u.test(name), '项目名不能是 . 或 ..。');
  invariant(!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(name), '项目名是 Windows 保留名称。');
  return name;
}

function safeFileStem(value, maxLength = 36) {
  let stem = requireString(value, '文件名文字')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '－')
    .replace(/\s+/gu, '')
    .replace(/[. ]+$/gu, '')
    .slice(0, maxLength);
  if (!stem || /^\.{1,2}$/u.test(stem) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(stem)) {
    stem = `动效-${hashText(value).slice(0, 8)}`;
  }
  return stem;
}

function validateSourceFileName(value, fallbackName) {
  const input = path.basename(String(value || `${fallbackName}.md`));
  const extension = path.extname(input).toLocaleLowerCase('en-US');
  invariant(extension === '.md' || extension === '.markdown' || extension === '.txt', '导入文件必须是 .md、.markdown 或 .txt 文稿。');
  const rawStem = path.basename(input, path.extname(input));
  // Projects are scanned as Markdown sources; plain-text imports keep their
  // stem while being stored as a canonical .md source file.
  return `${safeFileStem(rawStem, 72)}.md`;
}

function projectPaths(appRoot, projectName) {
  const root = path.resolve(appRoot);
  const storageRoot = path.join(root, STORAGE_DIRECTORY);
  const projectPath = path.join(storageRoot, projectName);
  const elementRootPath = path.join(projectPath, ELEMENT_ROOT_DIRECTORY);
  return {
    appRoot: root,
    storageRoot,
    projectPath,
    sourceDirectory: path.join(projectPath, SOURCE_DIRECTORY),
    elementRootPath,
    internalDirectory: path.join(elementRootPath, INTERNAL_DIRECTORY),
    indexPath: path.join(elementRootPath, INTERNAL_DIRECTORY, INDEX_FILE),
  };
}

async function atomicWriteFile(filePath, content) {
  const target = path.resolve(filePath);
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(temporary, content, 'utf8');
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

async function atomicWriteFileIfChanged(filePath, content) {
  const current = await fsp.readFile(filePath, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (current === content) return false;
  await atomicWriteFile(filePath, content);
  return true;
}

async function statOrNull(filePath) {
  try {
    return await fsp.stat(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function readIndex(indexPath) {
  for (let attempt = 0; attempt <= SOURCE_FILE_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return JSON.parse(await fsp.readFile(indexPath, 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error(`动效元素索引不是合法 JSON：${indexPath}`);
      if (error.code !== 'ENOENT') throw error;
      if (attempt === SOURCE_FILE_RETRY_DELAYS_MS.length) return null;
      await new Promise((resolve) => setTimeout(resolve, SOURCE_FILE_RETRY_DELAYS_MS[attempt]));
    }
  }
  return null;
}

async function findSourceFile(sourceDirectory) {
  let files = [];
  for (let attempt = 0; attempt <= SOURCE_FILE_RETRY_DELAYS_MS.length; attempt += 1) {
    const entries = await fsp.readdir(sourceDirectory, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    files = entries
      .filter((entry) => entry.isFile() && path.extname(entry.name).toLocaleLowerCase('en-US') === '.md')
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right, 'zh-CN'));
    if (files.length === 1) return path.join(sourceDirectory, files[0]);
    // Windows replacing an existing file briefly removes the old directory
    // entry before the temporary file is renamed. A concurrent project scan
    // must not mistake that short replacement window for a missing source.
    if (files.length !== 0 || attempt === SOURCE_FILE_RETRY_DELAYS_MS.length) break;
    await new Promise((resolve) => setTimeout(resolve, SOURCE_FILE_RETRY_DELAYS_MS[attempt]));
  }
  invariant(false, `原始文本目录必须恰好有一份 .md 文稿，当前有 ${files.length} 份：${sourceDirectory}`);
}

async function readSourceSnapshot(sourceDirectory) {
  let lastError = null;
  for (let attempt = 0; attempt <= SOURCE_FILE_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const sourcePath = await findSourceFile(sourceDirectory);
      const sourceText = await fsp.readFile(sourcePath, 'utf8');
      const sourceStat = await fsp.stat(sourcePath);
      return { sourcePath, sourceText, sourceStat };
    } catch (error) {
      if (error.code !== 'ENOENT' || attempt === SOURCE_FILE_RETRY_DELAYS_MS.length) throw error;
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, SOURCE_FILE_RETRY_DELAYS_MS[attempt]));
    }
  }
  throw lastError;
}

async function resolveProjectName(appRoot, idOrName) {
  const requested = requireString(idOrName, '项目 ID 或名称');
  const storageRoot = path.join(path.resolve(appRoot), STORAGE_DIRECTORY);
  const entries = await fsp.readdir(storageRoot, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const exact = folders.find((name) => name === requested);
  if (exact) return exact;
  const folded = requested.toLocaleLowerCase('zh-CN');
  const matches = folders.filter((name) => name.toLocaleLowerCase('zh-CN') === folded);
  invariant(matches.length === 1, matches.length ? `项目名称大小写冲突：${requested}` : `找不到文稿项目：${requested}`);
  return matches[0];
}

function validateSourceRange(sourceText, textValue, startValue, endValue, label) {
  const text = requireString(textValue, `${label}.text`);
  const start = requireInteger(startValue, `${label}.start`);
  const end = requireInteger(endValue, `${label}.end`);
  invariant(end > start && end <= sourceText.length, `${label} 的范围越界。`);
  invariant(sourceText.slice(start, end) === text, `${label} 的文字与 source_text.slice(start, end) 不一致。`);
  return { text, start, end };
}

function validateLinkedSpans(sourceText, value, label) {
  invariant(Array.isArray(value), `${label} 必须是数组。`);
  const seen = new Set();
  return value.map((raw, index) => {
    invariant(raw && typeof raw === 'object' && !Array.isArray(raw), `${label}[${index}] 必须是对象。`);
    assertOnlyKeys(raw, LINKED_SPAN_KEYS, `${label}[${index}]`);
    const span = validateSourceRange(sourceText, raw.text, raw.start, raw.end, `${label}[${index}]`);
    span.reason = requireString(raw.reason, `${label}[${index}].reason`);
    const key = `${span.start}:${span.end}`;
    invariant(!seen.has(key), `${label} 存在重复范围：${span.text}`);
    seen.add(key);
    return span;
  }).sort((left, right) => left.start - right.start || left.end - right.end);
}

function rangeContains(container, item) {
  return item.start >= container.start && item.end <= container.end;
}

function validateAnalysisItems(sourceText, value, primary, linkedSpans, label) {
  invariant(Array.isArray(value) && value.length > 0, `${label} 必须是非空数组。`);
  const allowedRanges = [primary, ...linkedSpans];
  const items = value.map((raw, index) => {
    invariant(raw && typeof raw === 'object' && !Array.isArray(raw), `${label}[${index}] 必须是对象。`);
    assertOnlyKeys(raw, ANALYSIS_ITEM_KEYS, `${label}[${index}]`);
    const item = validateSourceRange(sourceText, raw.text, raw.start, raw.end, `${label}[${index}]`);
    invariant(allowedRanges.some((range) => rangeContains(range, item)), `${label}[${index}] 不在主文字或关联文字范围内。`);
    item.role = requireString(raw.role, `${label}[${index}].role`);
    item.treatment = requireString(raw.treatment, `${label}[${index}].treatment`);
    return item;
  }).sort((left, right) => left.start - right.start || left.end - right.end);

  for (const range of allowedRanges) {
    for (let position = range.start; position < range.end; position += 1) {
      if (IGNORABLE_CHARACTER.test(sourceText[position])) continue;
      invariant(items.some((item) => position >= item.start && position < item.end), `${label} 没有覆盖“${range.text}”中的全部有效文字。`);
    }
  }
  return items;
}

function validateMotionElementPayload(sourceText, payload) {
  requireString(sourceText, '当前原始文本', { allowEmpty: true });
  invariant(payload && typeof payload === 'object' && !Array.isArray(payload), '分析结果必须是 JSON 对象。');
  assertOnlyKeys(payload, PAYLOAD_KEYS, '分析结果');
  invariant(payload.schema_version === SCHEMA_VERSION, `schema_version 必须为 ${SCHEMA_VERSION}。`);
  invariant(payload.source_text === sourceText, 'source_text 与当前原始文本不逐字一致。');
  invariant(Array.isArray(payload.elements), 'elements 必须是数组。');

  const elements = payload.elements.map((raw, index) => {
    const label = `elements[${index}]`;
    invariant(raw && typeof raw === 'object' && !Array.isArray(raw), `${label} 必须是对象。`);
    assertOnlyKeys(raw, ELEMENT_KEYS, label);
    const primary = validateSourceRange(sourceText, raw.primaryText, raw.primaryStart, raw.primaryEnd, `${label}.primary`);
    invariant([...primary.text].length <= 120, `${label}.primaryText 过长，必须收敛到一次完整动效。`);
    const linkedSpans = validateLinkedSpans(sourceText, raw.linkedSpans, `${label}.linkedSpans`);
    for (const linked of linkedSpans) {
      invariant(!(linked.start < primary.end && linked.end > primary.start), `${label} 的关联文字不能与主文字重叠。`);
    }
    const hoverSummary = validateHoverSummary(raw.hoverSummary, `${label}.hoverSummary`);
    const analysis = validateAnalysisItems(sourceText, raw.analysis, primary, linkedSpans, `${label}.analysis`);
    const outputType = requireString(raw.outputType, `${label}.outputType`);
    invariant(ALLOWED_OUTPUT_TYPES.has(outputType), `${label}.outputType ${outputType} 非法。`);
    return {
      primaryText: primary.text,
      primaryStart: primary.start,
      primaryEnd: primary.end,
      linkedSpans,
      hoverSummary,
      analysis,
      plan: requireString(raw.plan, `${label}.plan`),
      outputType,
      generationPrompt: requireString(raw.generationPrompt, `${label}.generationPrompt`),
    };
  }).sort((left, right) => left.primaryStart - right.primaryStart || left.primaryEnd - right.primaryEnd);

  for (let index = 1; index < elements.length; index += 1) {
    invariant(elements[index].primaryStart >= elements[index - 1].primaryEnd, `动效元素“${elements[index - 1].primaryText}”与“${elements[index].primaryText}”主范围重叠。`);
  }
  return { schema_version: SCHEMA_VERSION, source_text: sourceText, elements };
}

function cleanMarkdownSection(value) {
  return requireString(value, '分析内容').replace(/^#{1,6}\s+/gmu, (heading) => `\\${heading}`).trim();
}

function renderMotionElementAnalysis(element) {
  invariant(element && typeof element === 'object', 'renderMotionElementAnalysis 需要动效元素对象。');
  const order = Number(element.order);
  invariant(Number.isInteger(order) && order >= 1, '动效元素 order 非法。');
  const linkedLines = element.linkedSpans.length
    ? element.linkedSpans.map((span) => `- \`${span.text}\`（${span.start}-${span.end}）：${span.reason}`)
    : ['- 无'];
  const analysisLines = element.analysis.map((item, index) => [
    `${index + 1}. **${item.text}｜${item.role}**`,
    `   - 原文范围：${item.start}-${item.end}`,
    `   - 动画处理：${item.treatment}`,
  ].join('\n'));
  return [
    `# ${String(order).padStart(3, '0')} ${element.primaryText}`,
    '',
    `- 动效元素 ID：${element.id}`,
    `- 主文字范围：${element.primaryStart}-${element.primaryEnd}`,
    `- 输出类型：${element.outputType}`,
    `- 分析版本：${Number(element.analysisRevision) || 1}`,
    `- 方案版本：${Number(element.planRevision) || 1}`,
    '',
    '## 简要概括版', '', cleanMarkdownSection(element.hoverSummary), '',
    '## 关联文字', '', ...linkedLines, '',
    '## 分析', '', ...analysisLines, '',
    '## 准备怎么做', '', cleanMarkdownSection(element.plan), '',
    '## 生成提示词', '', cleanMarkdownSection(element.generationPrompt), '',
  ].join('\n');
}

function section(markdown, heading, nextHeadings) {
  const alternatives = nextHeadings.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const expression = new RegExp(`^## ${heading}\\s*$\\n+([\\s\\S]*?)(?=^## (?:${alternatives})\\s*$|$)`, 'mu');
  return markdown.match(expression)?.[1]?.trim() || '';
}

function parseMotionElementAnalysis(markdown) {
  const text = requireString(markdown, '动效元素分析 Markdown');
  const title = text.match(/^#\s+(\d+)\s+(.+)\s*$/mu);
  invariant(title, '动效元素分析缺少顺序标题。');
  const id = text.match(/^- 动效元素 ID：(.+)\s*$/mu)?.[1]?.trim();
  const primary = text.match(/^- 主文字范围：(\d+)-(\d+)\s*$/mu);
  const outputType = text.match(/^- 输出类型：(image|html|code|document)\s*$/mu)?.[1];
  invariant(id && primary && outputType, '动效元素分析缺少必要元数据。');
  return {
    order: Number(title[1]),
    primaryText: title[2].trim(),
    id,
    primaryStart: Number(primary[1]),
    primaryEnd: Number(primary[2]),
    outputType,
    hoverSummary: section(text, '简要概括版', ['关联文字']),
    linkedText: section(text, '关联文字', ['分析']),
    analysisText: section(text, '分析', ['准备怎么做']),
    plan: section(text, '准备怎么做', ['生成提示词']),
    generationPrompt: section(text, '生成提示词', []),
  };
}

function isInternalMaterialName(name) {
  const lower = String(name || '').toLocaleLowerCase('zh-CN');
  if (!lower || lower.startsWith('.')) return true;
  return [...INTERNAL_MATERIAL_NAMES].some((internal) => internal.toLocaleLowerCase('zh-CN') === lower);
}

async function listRealMaterialFiles(directory) {
  const root = path.resolve(directory);
  const files = [];
  async function visit(current) {
    const entries = await fsp.readdir(current, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      const filePath = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(filePath);
      else if (entry.isFile() && !isInternalMaterialName(entry.name)) {
        const stat = await fsp.stat(filePath);
        if (stat.size > 0) files.push({ path: filePath, filePath, name: entry.name, size: stat.size, modifiedAt: stat.mtime.toISOString(), modifiedMs: stat.mtimeMs });
      }
    }
  }
  await visit(root);
  return files.sort((left, right) => left.path.localeCompare(right.path, 'zh-CN'));
}

function emptyIndex(projectName, sourceRelativePath, sourceText) {
  return {
    schema_version: INDEX_SCHEMA_VERSION,
    project_id: projectName,
    project_name: projectName,
    source_file: toPosix(sourceRelativePath),
    source_revision: 1,
    source_hash: hashText(sourceText),
    elements: [],
    updated_at: new Date().toISOString(),
  };
}

function validateIndex(index) {
  invariant(index && typeof index === 'object' && !Array.isArray(index), '动效元素索引必须是对象。');
  invariant(index.schema_version === INDEX_SCHEMA_VERSION, `动效元素索引版本必须是 ${INDEX_SCHEMA_VERSION}。`);
  requireString(index.project_id, 'index.project_id');
  requireString(index.project_name, 'index.project_name');
  requireString(index.source_file, 'index.source_file');
  requireInteger(index.source_revision, 'index.source_revision');
  requireString(index.source_hash, 'index.source_hash', { allowEmpty: true });
  invariant(Array.isArray(index.elements), 'index.elements 必须是数组。');
  let lastEnd = -1;
  index.elements.forEach((element, indexValue) => {
    requireString(element.id, `elements[${indexValue}].id`);
    invariant(element.order === indexValue + 1, `elements[${indexValue}].order 必须连续。`);
    requireString(element.primaryText, `elements[${indexValue}].primaryText`);
    requireInteger(element.primaryStart, `elements[${indexValue}].primaryStart`);
    requireInteger(element.primaryEnd, `elements[${indexValue}].primaryEnd`);
    invariant(element.primaryStart >= lastEnd && element.primaryEnd > element.primaryStart, `elements[${indexValue}] 主范围非法或重叠。`);
    lastEnd = element.primaryEnd;
    invariant(Array.isArray(element.linkedSpans), `elements[${indexValue}].linkedSpans 必须是数组。`);
    invariant(Array.isArray(element.analysis) && element.analysis.length, `elements[${indexValue}].analysis 必须是非空数组。`);
    invariant(ALLOWED_OUTPUT_TYPES.has(element.outputType), `elements[${indexValue}].outputType 非法。`);
    validateHoverSummary(element.hoverSummary, `elements[${indexValue}].hoverSummary`);
    requireString(element.plan, `elements[${indexValue}].plan`);
    requireString(element.generationPrompt, `elements[${indexValue}].generationPrompt`);
    requireString(element.elementRelativeDirectory, `elements[${indexValue}].elementRelativeDirectory`);
    invariant(Number.isInteger(element.analysisRevision) && element.analysisRevision >= 1, `${element.id}.analysisRevision 非法。`);
    invariant(Number.isInteger(element.planRevision) && element.planRevision >= 1, `${element.id}.planRevision 非法。`);
    requireString(element.sourceHash, `${element.id}.sourceHash`);
  });
  return index;
}

async function deriveElementState(paths, sourceText, sourceHash, element) {
  const elementPath = path.resolve(paths.projectPath, fromPosix(element.elementRelativeDirectory));
  const analysisPath = path.join(elementPath, ANALYSIS_FILE);
  const materialPath = elementPath;
  invariant(isInside(paths.elementRootPath, elementPath) && elementPath !== paths.elementRootPath, `${element.id} 的动效元素路径越界。`);
  const analysisStat = await statOrNull(analysisPath);
  const materials = await listRealMaterialFiles(materialPath);
  const rangeCurrent = sourceText.slice(element.primaryStart, element.primaryEnd) === element.primaryText;
  const sourceCurrent = element.sourceHash === sourceHash && rangeCurrent;
  const freshMaterials = analysisStat && sourceCurrent ? materials.filter((material) => material.modifiedMs > analysisStat.mtimeMs) : [];
  const status = !analysisStat || !sourceCurrent ? 'unanalyzed' : freshMaterials.length ? 'generated' : 'analyzed';
  const color = status === 'generated' ? 'green' : status === 'analyzed' ? 'orange' : 'none';
  return {
    ...element,
    primary: { start: element.primaryStart, end: element.primaryEnd, text: element.primaryText, status, color },
    linkedSpans: element.linkedSpans.map((span, index) => ({ ...span, id: `${element.id}-L${String(index + 1).padStart(2, '0')}` })),
    status,
    color,
    sourceCurrent,
    analysisPath,
    analysisUpdatedAt: analysisStat?.mtime.toISOString() || null,
    materialPath,
    materialDir: materialPath,
    elementPath,
    materials: materials.map(({ modifiedMs, ...material }) => material),
    outputFiles: materials.map(({ modifiedMs, ...material }) => material),
  };
}

async function loadProject(appRoot, idOrName) {
  const projectName = await resolveProjectName(appRoot, idOrName);
  const paths = projectPaths(appRoot, projectName);
  invariant(isInside(paths.storageRoot, paths.projectPath), '项目路径越界。');
  const { sourcePath, sourceText, sourceStat } = await readSourceSnapshot(paths.sourceDirectory);
  const sourceHash = hashText(sourceText);
  const sourceRelativePath = toPosix(path.relative(paths.projectPath, sourcePath));
  let index = await readIndex(paths.indexPath);
  if (!index) index = emptyIndex(projectName, sourceRelativePath, sourceText);
  validateIndex(index);
  invariant(index.project_id === projectName && index.project_name === projectName, '动效元素索引不属于当前项目。');
  const elements = [];
  for (const element of index.elements) elements.push(await deriveElementState(paths, sourceText, sourceHash, element));
  const generatedCount = elements.filter((element) => element.status === 'generated').length;
  const analyzedCount = elements.filter((element) => element.status === 'analyzed').length;
  return {
    id: projectName,
    name: projectName,
    path: paths.projectPath,
    sourcePath,
    sourceFile: sourcePath,
    sourceRelativePath,
    sourceText,
    text: sourceText,
    sourceHash,
    sourceModifiedAt: sourceStat.mtime.toISOString(),
    sourceRevision: index.source_revision,
    elementRootPath: paths.elementRootPath,
    elementsDirectory: paths.elementRootPath,
    indexPath: paths.indexPath,
    index,
    elements,
    counts: { elements: elements.length, analyzed: analyzedCount, generated: generatedCount },
    status: analyzedCount + generatedCount === 0
      ? 'not_analyzed'
      : elements.length > 0 && generatedCount === elements.length ? 'generated' : 'analyzed',
  };
}

function projectSortTimestamp(project) {
  const parsed = Date.parse(String(project?.sourceModifiedAt || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

async function discoverProjects(appRoot) {
  const storageRoot = path.join(path.resolve(appRoot), STORAGE_DIRECTORY);
  const entries = await fsp.readdir(storageRoot, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const projects = [];
  for (const name of names) {
    try {
      const project = await loadProject(appRoot, name);
      projects.push({
        id: project.id, name: project.name, path: project.path,
        sourcePath: project.sourcePath, sourceFile: project.sourceFile,
        sourceRelativePath: project.sourceRelativePath, sourceText: project.sourceText,
        text: project.text, sourceModifiedAt: project.sourceModifiedAt,
        status: project.status, counts: project.counts, error: null,
      });
    } catch (error) {
      const dirPath = path.join(storageRoot, name);
      const dirStat = await statOrNull(dirPath);
      projects.push({
        id: name, name, path: dirPath, sourcePath: null, sourceFile: null,
        sourceRelativePath: null, sourceText: '', text: '',
        sourceModifiedAt: dirStat ? dirStat.mtime.toISOString() : null,
        status: 'invalid', counts: { elements: 0, analyzed: 0, generated: 0 }, error: error.message,
      });
    }
  }
  projects.sort((left, right) => (
    projectSortTimestamp(right) - projectSortTimestamp(left)
    || left.name.localeCompare(right.name, 'zh-CN')
  ));
  return projects;
}

async function createNarrationProject(appRoot, name, options = {}) {
  const projectName = validateProjectName(name);
  const paths = projectPaths(appRoot, projectName);
  invariant(!fs.existsSync(paths.projectPath), `文稿项目已存在：${projectName}`);
  const sourceText = String(options.sourceText ?? options.text ?? '');
  invariant(Buffer.byteLength(sourceText, 'utf8') <= 4 * 1024 * 1024, 'Markdown 文稿不能超过 4 MB。');
  const sourceFileName = validateSourceFileName(options.sourceFileName, projectName);
  await Promise.all([
    fsp.mkdir(paths.sourceDirectory, { recursive: true }),
    fsp.mkdir(paths.elementRootPath, { recursive: true }),
    fsp.mkdir(paths.internalDirectory, { recursive: true }),
  ]);
  const sourcePath = path.join(paths.sourceDirectory, sourceFileName);
  await atomicWriteFile(sourcePath, sourceText);
  await atomicWriteFile(paths.indexPath, `${JSON.stringify(emptyIndex(projectName, path.relative(paths.projectPath, sourcePath), sourceText), null, 2)}\n`);
  return loadProject(appRoot, projectName);
}

function comparableElement(element) {
  return {
    primaryText: element.primaryText, primaryStart: element.primaryStart, primaryEnd: element.primaryEnd,
    linkedSpans: element.linkedSpans.map(({ text, start, end, reason }) => ({ text, start, end, reason })),
    hoverSummary: element.hoverSummary,
    analysis: element.analysis.map(({ text, start, end, role, treatment }) => ({ text, start, end, role, treatment })),
    plan: element.plan, outputType: element.outputType, generationPrompt: element.generationPrompt,
  };
}

function stripDerivedElementFields(element) {
  const { primary, analysisPath, materialPath, materialDir, elementPath, materials, outputFiles, color, status, sourceCurrent, analysisUpdatedAt, ...stored } = element;
  stored.linkedSpans = stored.linkedSpans.map(({ id, ...span }) => span);
  return stored;
}

function elementPathsForOrder(order, primaryText) {
  const stem = `${String(order).padStart(3, '0')}_${safeFileStem(primaryText)}`;
  return {
    elementRelativeDirectory: toPosix(path.join(ELEMENT_ROOT_DIRECTORY, stem)),
  };
}

async function makeAnalysisNewerThanMaterials(analysisPath, elementDirectory) {
  const files = await listRealMaterialFiles(elementDirectory);
  const latestMaterialMs = files.reduce((latest, file) => Math.max(latest, file.modifiedMs), 0);
  const stat = await fsp.stat(analysisPath);
  if (stat.mtimeMs <= latestMaterialMs) await fsp.utimes(analysisPath, new Date(), new Date(latestMaterialMs + 2));
  return fsp.stat(analysisPath);
}

async function writeIndex(paths, index) {
  validateIndex(index);
  await atomicWriteFile(paths.indexPath, `${JSON.stringify(index, null, 2)}\n`);
}

async function stageExistingElements(paths, existing) {
  const stage = path.join(paths.internalDirectory, `.element-move-${process.pid}-${Date.now()}`);
  await fsp.mkdir(stage, { recursive: true });
  const staged = new Map();
  for (const element of existing) {
    const source = path.resolve(paths.projectPath, fromPosix(element.elementRelativeDirectory));
    invariant(isInside(paths.elementRootPath, source) && source !== paths.elementRootPath, `${element.id} 的旧动效元素目录越界。`);
    if (!await statOrNull(source)) continue;
    const destination = path.join(stage, element.id);
    await fsp.rename(source, destination);
    staged.set(element.id, destination);
  }
  return { stage, staged };
}

async function restoreOrArchiveElements(paths, staging, nextRecords) {
  const activeIds = new Set(nextRecords.map((record) => record.id));
  for (const record of nextRecords) {
    const destination = path.resolve(paths.projectPath, fromPosix(record.elementRelativeDirectory));
    invariant(isInside(paths.elementRootPath, destination) && destination !== paths.elementRootPath, `${record.id} 的动效元素目录越界。`);
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    const stagedPath = staging.staged.get(record.id);
    if (stagedPath && await statOrNull(stagedPath)) await fsp.rename(stagedPath, destination);
    else await fsp.mkdir(destination, { recursive: true });
  }
  const historyRoot = path.join(paths.elementRootPath, '历史元素');
  for (const [id, stagedPath] of staging.staged) {
    if (activeIds.has(id) || !await statOrNull(stagedPath)) continue;
    const realFiles = await listRealMaterialFiles(stagedPath);
    if (!realFiles.length) {
      await fsp.rm(stagedPath, { recursive: true, force: true });
      continue;
    }
    await fsp.mkdir(historyRoot, { recursive: true });
    await fsp.rename(stagedPath, path.join(historyRoot, `${Date.now()}_${safeFileStem(id)}`));
  }
  await fsp.rm(staging.stage, { recursive: true, force: true });
}

async function writeMotionElements(appRoot, projectId, payload, options = {}) {
  const project = await loadProject(appRoot, projectId);
  const normalized = validateMotionElementPayload(project.sourceText, payload);
  const mode = options.mode === 'merge_scope' ? 'merge_scope' : 'replace_all';
  const existing = project.elements.map(stripDerivedElementFields);
  let combined = normalized.elements;
  if (mode === 'merge_scope') {
    const start = requireInteger(options.scope?.start, 'scope.start');
    const end = requireInteger(options.scope?.end, 'scope.end');
    invariant(end > start && end <= project.sourceText.length, '选择范围越界。');
    const retained = existing
      .filter((element) => element.sourceHash === project.sourceHash)
      .filter((element) => !(element.primaryStart < end && element.primaryEnd > start))
      .map(comparableElement);
    combined = [...retained, ...normalized.elements].sort((a, b) => a.primaryStart - b.primaryStart || a.primaryEnd - b.primaryEnd);
    validateMotionElementPayload(project.sourceText, { schema_version: SCHEMA_VERSION, source_text: project.sourceText, elements: combined });
  }

  const existingByRange = new Map(existing.map((element) => [`${element.primaryStart}:${element.primaryEnd}:${element.primaryText}`, element]));
  const nextRecords = combined.map((incoming, index) => {
    const previous = existingByRange.get(`${incoming.primaryStart}:${incoming.primaryEnd}:${incoming.primaryText}`);
    const order = index + 1;
    const allocated = elementPathsForOrder(order, incoming.primaryText);
    const candidate = {
      id: previous?.id || stableId(`${project.name}\u0000${incoming.primaryStart}\u0000${incoming.primaryEnd}\u0000${incoming.primaryText}`),
      order,
      ...incoming,
      ...allocated,
      analysisRevision: previous?.analysisRevision || 1,
      planRevision: previous?.planRevision || 1,
      sourceHash: project.sourceHash,
    };
    if (previous && JSON.stringify(comparableElement(previous)) !== JSON.stringify(comparableElement(candidate))) {
      candidate.analysisRevision += 1;
      if (previous.plan !== candidate.plan) candidate.planRevision += 1;
    }
    return candidate;
  });

  const paths = projectPaths(appRoot, project.name);
  await Promise.all([
    fsp.mkdir(paths.elementRootPath, { recursive: true }),
    fsp.mkdir(paths.internalDirectory, { recursive: true }),
  ]);
  const staging = await stageExistingElements(paths, existing);
  try {
    await restoreOrArchiveElements(paths, staging, nextRecords);
  } catch (error) {
    await fsp.rm(staging.stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  }

  for (const record of nextRecords) {
    const elementDirectory = path.resolve(paths.projectPath, fromPosix(record.elementRelativeDirectory));
    const analysisPath = path.join(elementDirectory, ANALYSIS_FILE);
    invariant(isInside(paths.elementRootPath, elementDirectory) && elementDirectory !== paths.elementRootPath, `${record.id} 的动效元素路径越界。`);
    await atomicWriteFileIfChanged(analysisPath, renderMotionElementAnalysis(record));
    await makeAnalysisNewerThanMaterials(analysisPath, elementDirectory);
  }

  const sourceChanged = project.index.source_hash !== project.sourceHash;
  const index = {
    schema_version: INDEX_SCHEMA_VERSION,
    project_id: project.name,
    project_name: project.name,
    source_file: project.sourceRelativePath,
    source_revision: sourceChanged ? project.sourceRevision + 1 : project.sourceRevision,
    source_hash: project.sourceHash,
    elements: nextRecords,
    updated_at: new Date().toISOString(),
  };
  await writeIndex(paths, index);
  return refreshProjectState(appRoot, project.name);
}

async function saveElementPlan(appRoot, projectId, elementId, plan) {
  const project = await loadProject(appRoot, projectId);
  const nextPlan = requireString(plan, 'plan');
  const element = project.elements.find((candidate) => candidate.id === elementId);
  invariant(element, `找不到动效元素：${elementId}`);
  invariant(element.sourceCurrent, `动效元素“${element.primaryText}”已经不在当前原文位置，请重新分析。`);
  if (element.plan === nextPlan) return project;
  const next = {
    ...stripDerivedElementFields(element),
    plan: nextPlan,
    planRevision: element.planRevision + 1,
    analysisRevision: element.analysisRevision + 1,
    sourceHash: project.sourceHash,
  };
  const paths = projectPaths(appRoot, project.name);
  const elementDirectory = path.resolve(project.path, fromPosix(next.elementRelativeDirectory));
  const analysisPath = path.join(elementDirectory, ANALYSIS_FILE);
  invariant(isInside(paths.elementRootPath, elementDirectory) && elementDirectory !== paths.elementRootPath, `${next.id} 的动效元素路径越界。`);
  await atomicWriteFile(analysisPath, renderMotionElementAnalysis(next));
  await makeAnalysisNewerThanMaterials(analysisPath, elementDirectory);
  const records = project.elements.map((candidate) => candidate.id === element.id ? next : stripDerivedElementFields(candidate));
  await writeIndex(paths, { ...project.index, source_file: project.sourceRelativePath, source_hash: project.sourceHash, elements: records, updated_at: new Date().toISOString() });
  return refreshProjectState(appRoot, project.name);
}

async function refreshProjectState(appRoot, projectId) {
  const project = await loadProject(appRoot, projectId);
  await writeIndex(projectPaths(appRoot, project.name), {
    ...project.index,
    source_file: project.sourceRelativePath,
    elements: project.elements.map(stripDerivedElementFields),
    updated_at: new Date().toISOString(),
  });
  return loadProject(appRoot, project.name);
}

async function copyDirectory(source, destination) {
  await fsp.mkdir(destination, { recursive: true });
  for (const entry of await fsp.readdir(source, { withFileTypes: true })) {
    const sourcePath = path.join(source, entry.name);
    const destinationPath = path.join(destination, entry.name);
    if (entry.isDirectory()) await copyDirectory(sourcePath, destinationPath);
    else if (entry.isFile()) await fsp.copyFile(sourcePath, destinationPath);
  }
}

async function makeUniqueDestination(directory, name) {
  const parsed = path.parse(name);
  for (let index = 0; index < 1000; index += 1) {
    const candidateName = index === 0 ? name : `${parsed.name}-${index + 1}${parsed.ext}`;
    const candidate = path.join(directory, candidateName);
    if (!await statOrNull(candidate)) return candidate;
  }
  throw new Error(`无法为素材分配文件名：${name}`);
}

async function touchTreeNewerThan(target, minimumMs) {
  const stat = await fsp.stat(target);
  if (stat.isDirectory()) {
    for (const entry of await fsp.readdir(target)) await touchTreeNewerThan(path.join(target, entry), minimumMs);
    return;
  }
  if (stat.isFile()) await fsp.utimes(target, new Date(), new Date(Math.max(Date.now(), minimumMs + 2)));
}

async function recordElementMaterial(appRoot, projectId, elementIdOrOrder, sourcePath) {
  const project = await loadProject(appRoot, projectId);
  const requested = String(elementIdOrOrder);
  const element = project.elements.find((candidate) => candidate.id === requested || String(candidate.order) === requested || candidate.primaryText === requested);
  invariant(element, `找不到动效元素：${elementIdOrOrder}`);
  const source = path.resolve(requireString(sourcePath, '素材来源路径'));
  const sourceStat = await statOrNull(source);
  invariant(sourceStat && (sourceStat.isFile() || sourceStat.isDirectory()), `素材来源不存在：${source}`);
  if (sourceStat.isFile()) {
    invariant(sourceStat.size > 0, '不能登记零字节素材。');
    invariant(!isInternalMaterialName(path.basename(source)), '素材说明或内部元数据不能登记为真实素材。');
  }
  const elementDirectory = element.elementPath;
  const analysisStat = await statOrNull(element.analysisPath);
  invariant(analysisStat, `动效元素“${element.primaryText}”缺少分析文件，不能登记素材。`);
  if (isInside(elementDirectory, source)) {
    const files = await listRealMaterialFiles(elementDirectory);
    invariant(files.some((file) => file.modifiedMs > analysisStat.mtimeMs), '素材目录中没有晚于当前分析版的真实文件。');
    return refreshProjectState(appRoot, project.name);
  }
  await fsp.mkdir(elementDirectory, { recursive: true });
  const extension = sourceStat.isFile() ? path.extname(source) : '';
  const sourceName = sourceStat.isFile() ? path.basename(source, extension) : path.basename(source);
  const destination = await makeUniqueDestination(elementDirectory, `${safeFileStem(sourceName)}${extension}`);
  if (sourceStat.isDirectory()) await copyDirectory(source, destination);
  else await fsp.copyFile(source, destination);
  await touchTreeNewerThan(destination, analysisStat.mtimeMs);
  invariant((await listRealMaterialFiles(elementDirectory)).length > 0, '动效元素文件夹中没有可登记的非空真实文件。');
  return refreshProjectState(appRoot, project.name);
}

module.exports = {
  SCHEMA_VERSION,
  DISCOVERY_SCHEMA_VERSION,
  INDEX_SCHEMA_VERSION,
  STORAGE_DIRECTORY,
  SOURCE_DIRECTORY,
  ELEMENT_ROOT_DIRECTORY,
  ANALYSIS_FILE,
  INTERNAL_DIRECTORY,
  INDEX_FILE,
  ALLOWED_OUTPUT_TYPES,
  discoverProjects,
  createNarrationProject,
  loadProject,
  writeMotionElements,
  saveElementPlan,
  refreshProjectState,
  recordElementMaterial,
  renderMotionElementAnalysis,
  parseMotionElementAnalysis,
  validateMotionElementPayload,
  validateIndex,
  validateSourceRange,
};
