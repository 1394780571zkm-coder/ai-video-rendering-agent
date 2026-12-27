'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');

const { discoverAtomicSkills } = require('../../桌面工作台/src/atomic-skill-catalog.cjs');
const { runUnitGrammarAnalysis } = require('../../桌面工作台/src/unit-grammar-analysis-harness.cjs');
const { parseExistingPlan, runUnitRender } = require('../../桌面工作台/src/unit-render-harness.cjs');
const { loadCanvasKnowledge } = require('./canvas-knowledge-loader.cjs');
const { ParallelUnitTaskRunner } = require('./parallel-unit-task-runner.cjs');
const { resolveSkillGenerationContext } = require('./skill-generation-context.cjs');
const { SELECTION_RESEARCH_SCHEMA, validateSelectionResearch, renderSelectionResearchMarkdown } = require('./selection-research.cjs');
const { creativeIntentExecutionHash, isSharedAssetRelativePath, readCreativeIntentStore, resolveCreativeIntentAttachmentPath } = require('./creative-intent-store.cjs');
const {
  ensureWriterUnitCanvas,
  syncCreativeIntentsToCanvas,
  syncWriterCanvasProducts,
  writerUnitCanvasKnowledge,
} = require('./writer-unit-canvas.cjs');
const {
  atomicWriteJson,
  atomicWriteText,
  isInside,
  readWriterProject,
  sha256,
  updateUnitPreparation,
} = require('./workbench-project-adapter.cjs');

const WORK_ITEM_TYPES = Object.freeze(['web_search', 'image_generation', 'text_generation', 'autonomous_execution']);
const IMAGE_FILE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']);
const CREATIVE_INTENT_RULE_PATH = path.resolve(__dirname, '..', '规则', '05_用户选区创作意图与自有素材规则.md');
const MAX_CREATIVE_TEXT_ATTACHMENT_BYTES = 1024 * 1024;
const USER_SELECTION_WORKSPACE_ID = 'user-intent-selections';

function isUserIntentWorkspace(workspace) {
  return String(workspace?.skillId || workspace?.id || '').startsWith('user-intent-');
}

function selectionOutputRoot(unit, intentId) {
  return path.join(unit.unitRoot, '输出结果', '用户选区任务', safePathSegment(intentId));
}

function canRetryWorkItem(item) {
  return Boolean(item && ['failed', 'blocked', 'canceled', 'cancelled'].includes(normalizeStatus(item.status))
    && !item.purgeAfter && item.anchorStatus !== 'needs_reanchor');
}

function latestUserIntentTasks(workspaces) {
  const latest = new Map();
  for (const workspace of (workspaces || []).filter(isUserIntentWorkspace)) {
    for (const item of workspace.workItems || []) {
      if (item.type === 'autonomous_execution' && item.intentId) {
        latest.set(`${item.intentId}:${item.executionType || 'image_generation'}`, item);
      }
    }
  }
  return [...latest.values()];
}

const WEB_SEARCH_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'sources'],
  properties: {
    summary: { type: 'string' },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'url', 'publisher', 'publishedAt', 'claim', 'usage'],
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
          publisher: { type: 'string' },
          publishedAt: { type: 'string' },
          claim: { type: 'string' },
          usage: { type: 'string' },
        },
      },
    },
  },
});

const TEXT_GENERATION_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'documents'],
  properties: {
    summary: { type: 'string' },
    documents: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'content', 'usage'],
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
          usage: { type: 'string' },
        },
      },
    },
  },
});

const IMAGE_GENERATION_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'outputs'],
  properties: {
    summary: { type: 'string' },
    outputs: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['slotId', 'title', 'usage', 'generatedSourcePath', 'outputPath'],
        properties: {
          slotId: { type: 'string' },
          title: { type: 'string' },
          usage: { type: 'string' },
          generatedSourcePath: { type: 'string' },
          outputPath: { type: 'string' },
        },
      },
    },
  },
});

const AUTONOMOUS_EXECUTION_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'sources', 'dataTable', 'documents', 'images', 'artifacts'],
  properties: {
    summary: { type: 'string' },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'url', 'publisher', 'publishedAt', 'claim', 'usage'],
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
          publisher: { type: 'string' },
          publishedAt: { type: 'string' },
          claim: { type: 'string' },
          usage: { type: 'string' },
        },
      },
    },
    dataTable: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['item', 'result', 'asOf', 'sourceUrl'],
        properties: {
          item: { type: 'string' },
          result: { type: 'string' },
          asOf: { type: 'string' },
          sourceUrl: { type: 'string' },
        },
      },
    },
    documents: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'content', 'usage'],
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
          usage: { type: 'string' },
        },
      },
    },
    images: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'usage', 'generatedSourcePath', 'outputPath'],
        properties: {
          title: { type: 'string' },
          usage: { type: 'string' },
          generatedSourcePath: { type: 'string' },
          outputPath: { type: 'string' },
        },
      },
    },
    artifacts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'fileType', 'usage', 'outputPath'],
        properties: {
          title: { type: 'string' },
          fileType: { type: 'string', enum: ['image', 'document'] },
          usage: { type: 'string' },
          outputPath: { type: 'string' },
        },
      },
    },
  },
});

const RESEARCH_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['needed', 'summary', 'sources', 'preparedText'],
  properties: {
    needed: { type: 'boolean' },
    summary: { type: 'string' },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'url', 'publisher', 'publishedAt', 'claim', 'usage'],
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
          publisher: { type: 'string' },
          publishedAt: { type: 'string' },
          claim: { type: 'string' },
          usage: { type: 'string' },
        },
      },
    },
    preparedText: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'content', 'usage'],
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
          usage: { type: 'string' },
        },
      },
    },
  },
});

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function normalizeStatus(value) {
  return String(value || '').trim().toLowerCase().replace(/([a-z0-9])([A-Z])/g, '$1_$2').replaceAll('-', '_');
}

function firstString(...values) {
  for (const value of values) if (typeof value === 'string' && value.trim()) return value.trim();
  return '';
}

function parseStructuredContent(response, label) {
  const value = response?.content ?? response;
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  invariant(typeof value === 'string' && value.trim(), `${label}没有返回结构化结果。`);
  try {
    const parsed = JSON.parse(value);
    invariant(parsed && typeof parsed === 'object' && !Array.isArray(parsed), `${label}返回的 JSON 不是对象。`);
    return parsed;
  } catch (error) {
    throw new Error(`${label}返回了无效 JSON：${error.message}`);
  }
}

function safePathSegment(value, fallback = '未命名') {
  const result = String(value || '')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '－')
    .replace(/[. ]+$/g, '')
    .replace(/\s+/g, '-')
    .trim()
    .slice(0, 64);
  return result && !/^\.{1,2}$/.test(result) ? result : fallback;
}

async function loadCreativeIntentContext(unit, workspaceRoot = path.resolve(unit.unitRoot, '..', '..', '..', '..')) {
  const narration = String(unit.narration || await fsp.readFile(path.join(unit.unitRoot, '口播文稿.md'), 'utf8')).replace(/\r\n?/g, '\n').trim();
  const [ruleMarkdown, intentMarkdown, store] = await Promise.all([
    fsp.readFile(CREATIVE_INTENT_RULE_PATH, 'utf8'),
    fsp.readFile(path.join(unit.unitRoot, '用户创作意图.md'), 'utf8'),
    readCreativeIntentStore({ unitRoot: unit.unitRoot, narration }),
  ]);
  const unresolved = store.intents.filter((intent) => intent.status === 'needs_reanchor');
  if (unresolved.length) {
    const error = new Error(`有 ${unresolved.length} 条用户选区想法已无法唯一对应当前原文，请重新选中文字确认后再分析。`);
    error.code = 'CREATIVE_INTENT_NEEDS_REANCHOR';
    throw error;
  }
  const sources = [
    {
      sourcePath: CREATIVE_INTENT_RULE_PATH,
      mediaType: 'text/markdown; role=user-creative-intent-rule',
      content: ruleMarkdown,
    },
    {
      sourcePath: path.join(unit.unitRoot, '用户创作意图.md'),
      mediaType: 'text/markdown; role=confirmed-user-creative-intents',
      content: intentMarkdown,
    },
  ];
  for (const intent of store.intents) {
    for (const attachment of intent.attachments) {
      if (attachment.mediaType !== 'text') continue;
      const sourcePath = resolveCreativeIntentAttachmentPath(unit.unitRoot, attachment.relativePath);
      if (!sourcePath) throw new Error(`用户创作意图附件越出当前 Unit 或项目通用素材目录：${attachment.relativePath}`);
      const stat = await fsp.lstat(sourcePath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > MAX_CREATIVE_TEXT_ATTACHMENT_BYTES) {
        throw new Error(`用户创作意图文字附件不安全或超过 1 MB：${attachment.relativePath}`);
      }
      sources.push({
        sourcePath,
        mediaType: `text/plain; role=user-creative-intent-attachment; intent=${intent.intentId}`,
        content: await fsp.readFile(sourcePath, 'utf8'),
      });
    }
  }
  const unitCanvas = writerUnitCanvasKnowledge({ workspaceRoot, unit });
  sources.push(...unitCanvas.sources);
  return {
    narration,
    rulePath: CREATIVE_INTENT_RULE_PATH,
    intentPath: path.join(unit.unitRoot, '用户创作意图.md'),
    intentHash: unit.creativeIntentHash || '',
    store,
    sources,
    markdown: intentMarkdown,
    unitCanvas,
  };
}

function intentMediaRequirement(intent) {
  // These modes are editorial annotations. The actual footage is recorded and assembled
  // outside this app, so they must never create a material request or block preparation.
  return null;
}

function creativeIntentMaterialState(project, unit, context) {
  const requirements = context.store.intents.map(intentMediaRequirement).filter(Boolean);
  const waitingCount = requirements.filter((entry) => entry.status !== 'provided').length;
  return {
    schemaVersion: 1,
    projectId: project.projectId,
    unitId: unit.id,
    intentHash: context.intentHash,
    requirements,
    waitingCount,
    allRequiredMaterialsReady: waitingCount === 0,
  };
}

function wholeUnitProvidedVideo(context) {
  return context.store.intents.some((intent) => (
    intent.status === 'confirmed'
    && ['provided_video', 'on_camera'].includes(intent.mode)
    && intent.start === 0
    && intent.end === context.narration.length
  ));
}

function sourcePartTitle(part, fallback) {
  if (typeof part === 'string') return firstString(part, fallback);
  return firstString(part?.title, part?.name, part?.originalAnchor, fallback);
}

function attachCreativeIntentOwnership(skills, binding, creativeIntentContext, unit) {
  const intents = (creativeIntentContext?.store?.intents || [])
    .filter((intent) => intent.status === 'confirmed');
  const owners = Array.isArray(binding?.ownership) ? binding.ownership : [];
  const unitSourceStart = Math.max(0, Number(unit?.sourceSpan?.start) || 0);
  return (skills || []).map((skill) => {
    const groupOwners = owners.filter((owner) => firstString(owner?.groupId) === firstString(skill.groupId));
    const matched = intents.filter((intent) => groupOwners.some((owner) => (
      Number(owner.start) < Number(intent.end) && Number(owner.end) > Number(intent.start)
    )));
    return {
      ...skill,
      creativeIntentIds: matched.map((intent) => intent.intentId),
      creativeIntentRanges: matched.map((intent) => ({
        intentId: intent.intentId,
        start: unitSourceStart + intent.start,
        end: unitSourceStart + intent.end,
      })),
    };
  });
}

function buildLocationTag(unit, skill, visualPart, index, count) {
  const visualTitle = sourcePartTitle(visualPart, `${skill.title}画面 ${index + 1}`);
  const exactIntentRange = Array.isArray(skill.creativeIntentRanges) && skill.creativeIntentRanges.length === 1
    ? skill.creativeIntentRanges[0]
    : null;
  const sourceStart = exactIntentRange
    ? Math.max(0, Number(exactIntentRange.start) || 0)
    : Math.max(0, Number(unit.sourceSpan?.start) || 0);
  const sourceEnd = exactIntentRange
    ? Math.max(sourceStart, Number(exactIntentRange.end) || sourceStart)
    : Math.max(sourceStart, Number(unit.sourceSpan?.end) || sourceStart);
  const timelineStart = firstString(unit.start);
  const timelineEnd = firstString(unit.end);
  const hasRealTimeline = Boolean(
    timelineStart
    && timelineEnd
    && timelineStart !== timelineEnd
    && unit.durationEstimated !== true
    && unit.timelineEstimated !== true,
  );
  return {
    unitId: unit.id,
    skillId: skill.skillId,
    stage: 'atomic_skill_prepare',
    usage: firstString(visualPart?.reason, skill.message, `用于“${visualTitle}”这一画面部分。`),
    visualPart: visualTitle,
    timelineHint: hasRealTimeline
      ? `${timelineStart} - ${timelineEnd} · ${index + 1}/${Math.max(1, count)}`
      : `Unit ${unit.id} · 画面 ${index + 1}/${Math.max(1, count)} · 待口播时间线排布`,
    sourceRange: { start: sourceStart, end: sourceEnd },
    intentId: firstString(exactIntentRange?.intentId),
    slotId: `${unit.id}:${skill.skillId}:visual-${String(index + 1).padStart(2, '0')}`,
    expectedInputName: `${safePathSegment(visualTitle, `画面-${index + 1}`)}.png`,
  };
}

function workItem(id, type, title, status, message, extra = {}) {
  invariant(WORK_ITEM_TYPES.includes(type), `工作区只允许三类任务：${type}`);
  return { id, type, title, status, message, progress: status === 'completed' ? 100 : 0, ...extra };
}

function workspaceStatus(workspace) {
  const workItems = Array.isArray(workspace?.workItems) ? workspace.workItems : [];
  const replaced = new Set(workItems.map((item) => item.retryOfTaskId).filter(Boolean));
  const items = isUserIntentWorkspace(workspace)
    ? [...latestUserIntentTasks([workspace]), ...workItems.filter((item) => item.type !== 'autonomous_execution' || !item.intentId)]
    : workItems;
  const activeItems = items.filter((item) => !replaced.has(item.id));
  if (!activeItems.length) return 'prepared';
  if (activeItems.some((entry) => entry.status === 'failed')) return 'failed';
  if (activeItems.some((entry) => entry.status === 'running')) return 'running';
  if (activeItems.some((entry) => entry.status === 'queued')) return 'queued';
  if (activeItems.every((entry) => ['completed', 'skipped'].includes(entry.status))) return 'completed';
  return 'prepared';
}

function imageMagicMatches(extension, bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4) return false;
  if (extension === '.png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (extension === '.jpg' || extension === '.jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (extension === '.webp') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (extension === '.gif') return ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'));
  if (extension === '.avif') return bytes.subarray(4, 12).toString('ascii').includes('ftyp');
  return false;
}

function imagePathKey(imagePath) {
  const resolved = path.resolve(imagePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function validateImageFile(imagePath, options = {}) {
  const resolved = path.resolve(imagePath);
  const label = firstString(options.label, '图片文件');
  if (options.allowedRoot) {
    invariant(
      isInside(options.allowedRoot, resolved) && resolved !== path.resolve(options.allowedRoot),
      `${label}越出允许目录：${resolved}`,
    );
  }
  const extension = path.extname(resolved).toLowerCase();
  invariant(IMAGE_FILE_EXTENSIONS.has(extension), `${label}格式不受支持：${extension || '(无扩展名)'}`);
  const stat = await fsp.lstat(resolved).catch(() => null);
  invariant(stat?.isFile() && !stat.isSymbolicLink(), `${label}不存在、不是普通文件或属于符号链接：${resolved}`);
  invariant(stat.size >= 12, `${label}为空或不完整：${resolved}`);
  const handle = await fsp.open(resolved, 'r');
  try {
    const header = Buffer.alloc(16);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    invariant(imageMagicMatches(extension, header.subarray(0, bytesRead)), `${label}签名无效，拒绝把占位文件标成图片：${resolved}`);
  } finally {
    await handle.close();
  }
  return { path: resolved, size: stat.size, extension };
}

async function validateGeneratedImage(imagePath, allowedRoot) {
  return validateImageFile(imagePath, { allowedRoot, label: '图片输出' });
}

async function validateImageGenerationLineage(outputs, evidence) {
  invariant(Array.isArray(outputs) && outputs.length > 0, '生图血缘校验缺少 outputs。');
  const completedEvidence = Array.isArray(evidence)
    ? evidence.filter((entry) => !['failed', 'error', 'cancelled', 'canceled'].includes(firstString(entry?.status).toLowerCase()))
    : [];
  invariant(completedEvidence.length > 0, '没有收到 Codex App Server 的真实 imageGeneration 成功事件。');
  const itemToPath = new Map();
  const evidenceByPath = new Map();
  const seenPairs = new Set();
  for (let index = 0; index < completedEvidence.length; index += 1) {
    const entry = completedEvidence[index] || {};
    const itemId = firstString(entry.itemId);
    const savedPath = firstString(entry.savedPath);
    invariant(itemId, `第 ${index + 1} 个 imageGeneration 完成事件缺少 itemId。`);
    invariant(savedPath, `imageGeneration 事件 ${itemId} 缺少 savedPath。`);
    invariant(path.isAbsolute(savedPath), `imageGeneration 事件 ${itemId} 的 savedPath 不是绝对路径：${savedPath}`);
    const sourceKey = imagePathKey(savedPath);
    const pairKey = `${itemId}\u0000${sourceKey}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    invariant(
      !itemToPath.has(itemId) || itemToPath.get(itemId) === sourceKey,
      `同一个 imageGeneration itemId 不能对应不同 savedPath：${itemId}`,
    );
    invariant(
      !evidenceByPath.has(sourceKey) || evidenceByPath.get(sourceKey).itemId === itemId,
      `多个 imageGeneration itemId 不能指向同一 savedPath：${path.resolve(savedPath)}`,
    );
    if (evidenceByPath.has(sourceKey)) continue;
    const source = await validateImageFile(savedPath, { label: `imageGeneration 源图 ${itemId}` });
    itemToPath.set(itemId, sourceKey);
    evidenceByPath.set(sourceKey, { ...entry, itemId, savedPath: source.path, source });
  }

  const usedPaths = new Set();
  const lineages = [];
  for (let index = 0; index < outputs.length; index += 1) {
    const generatedSourcePath = firstString(outputs[index]?.generatedSourcePath);
    invariant(generatedSourcePath, `第 ${index + 1} 个图片输出缺少 generatedSourcePath。`);
    invariant(path.isAbsolute(generatedSourcePath), `第 ${index + 1} 个 generatedSourcePath 不是绝对路径：${generatedSourcePath}`);
    const sourceKey = imagePathKey(generatedSourcePath);
    const matched = evidenceByPath.get(sourceKey);
    invariant(matched, `generatedSourcePath 没有精确匹配 imageGeneration savedPath：${generatedSourcePath}`);
    invariant(!usedPaths.has(sourceKey), `多个图片输出不能重复引用同一个 imageGeneration 源图：${generatedSourcePath}`);
    usedPaths.add(sourceKey);
    lineages.push({
      generationItemId: matched.itemId,
      generatedSourcePath: matched.savedPath,
      generatedSourceSize: matched.source.size,
      generatedSourceExtension: matched.source.extension,
    });
  }
  const unusedEvidence = [...evidenceByPath.entries()]
    .filter(([sourceKey]) => !usedPaths.has(sourceKey))
    .map(([, entry]) => ({
      generationItemId: entry.itemId,
      generatedSourcePath: entry.savedPath,
      generatedSourceSize: entry.source.size,
      generatedSourceExtension: entry.source.extension,
    }));
  return { lineages, unusedEvidence };
}

function declaredImageSlots(generationContext) {
  const slots = new Set();
  for (const source of generationContext?.sources || []) {
    if (source.mediaType !== 'text' || !source.content) continue;
    for (const match of source.content.matchAll(/\bIMG[-_ ]?0*(\d{1,3})\b/giu)) {
      slots.add(`IMG-${String(Number(match[1])).padStart(2, '0')}`);
    }
  }
  return [...slots].sort((left, right) => Number(left.slice(4)) - Number(right.slice(4)));
}

function taskItem(id, type, title, status, message, extra = {}) {
  return { id, type, title, status, message, ...extra };
}

function phaseView(phase, message = '') {
  const key = normalizeStatus(phase);
  const views = {
    queued: ['排队中', '这个单元已进入后台队列。'],
    reading_canvas: ['读取动画知识', '正在读取完整 Canvas 知识图谱和链接规则。'],
    knowledge: ['读取动画知识', '正在读取完整 Canvas 知识图谱和正式返回门禁。'],
    unit: ['理解文稿', '正在用中文语法和上下文理解这个完整单元。'],
    analysis: ['理解文稿', '正在判断主体、动作、状态、关系和画面落点。'],
    branch_routing: ['匹配动画路线', '正在把视觉小部分送入正确的原子技能分支。'],
    preflight: ['检查技能与素材', '正在读取候选技能规则，并确认是否缺少真实素材。'],
    render_preflight: ['检查技能与素材', '正在读取候选技能规则，并确认是否缺少真实素材。'],
    prepared: ['前置准备完成', '技能与素材需求已经固定，尚未进入渲染。'],
    researching: ['查找可靠资料', '正在联网查找可核验来源并准备报表文字。'],
    production: ['制作动画', '正在按照已选原子技能的真实规则制作。'],
    rendering: ['制作动画', '正在生成工程、素材和候选视频。'],
    waiting_materials: ['等待你补素材', '这个动画需要真实图片、视频、录屏或其他指定文件。'],
    completed: ['已完成', '这个单元已生成并通过本地媒体检查。'],
    failed: ['执行未完成', '后台任务没有完成，请查看下方任务中的具体错误原因后重试。'],
  };
  const [title, fallback] = views[key] || ['后台处理中', 'Codex 正在处理这个单元。'];
  return { title, message: firstString(message, fallback) };
}

function mergeTask(tasks, next) {
  const list = Array.isArray(tasks) ? [...tasks] : [];
  const index = list.findIndex((entry) => entry.id === next.id);
  if (index >= 0) list[index] = { ...list[index], ...next };
  else list.push(next);
  return list;
}

function planTasks(planData, catalog) {
  const byRoot = new Map((catalog?.skills || []).map((skill) => [path.resolve(skill.root).toLowerCase(), skill]));
  return (planData?.groups || []).map((group, index) => {
    const skill = byRoot.get(path.resolve(group.selectedSkillRoot || '').toLowerCase());
    return taskItem(
      `skill-${group.groupId || index + 1}`,
      'skill',
      firstString(group.selectedSkillTitle, skill?.title, `原子技能 ${index + 1}`),
      'prepared',
      firstString(group.choiceReason, '已经依据当前单元和素材条件固定技能。'),
      {
        role: index === 0 ? '主动画' : '协同动画',
        groupId: group.groupId || '',
        skillId: skill?.id || group.selectedCandidateId || '',
        skillPath: firstString(group.selectedRelativeSkillRoot, skill?.relativePath),
        skillRoot: firstString(group.selectedSkillRoot, skill?.root),
        executionMode: skill?.executionMode || '',
        visualParts: group.visualParts || [],
        referenceVideoPath: skill?.referenceVideoPath || '',
      },
    );
  });
}

function materialTasks(materialState) {
  return (materialState?.requirements || [])
    .filter((entry) => entry.active !== false)
    .map((entry) => taskItem(
      `material-${entry.slotId}`,
      'material',
      firstString(entry.description, `素材槽位 ${entry.slotId}`),
      entry.status === 'provided' ? 'provided' : 'waiting',
      entry.status === 'provided'
        ? `已找到 ${entry.files?.length || 0} 个可用文件。`
        : firstString(entry.minimumRequirements, entry.reason, '请按要求补充真实素材。'),
      {
        slotId: entry.slotId,
        slotRelativePath: entry.slotRelativePath,
        slotRoot: entry.slotRoot,
        acceptedFormats: entry.acceptedFormats || [],
        reason: entry.reason || '',
        files: entry.files || [],
        required: true,
      },
    ));
}

async function inspectSkillDispositions(skillTasks) {
  const result = [];
  for (const task of skillTasks) {
    const markdown = task.skillRoot ? await fsp.readFile(path.join(task.skillRoot, 'SKILL.md'), 'utf8').catch(() => '') : '';
    const helper = /(^|[\\/])小原子技能([\\/]|$)/u.test(task.skillPath || task.skillRoot || '');
    const requiresApproval = /用户.{0,8}(批准|确认|验收)|批准后|确认后|验收后|render-approved|Studio.{0,12}(预览|批准)/iu.test(markdown);
    const requiresRealMedia = /真实(素材|视频|图片|录屏)|用户提供|真人出镜|实拍|屏幕录制/iu.test(markdown);
    const directTextRun = /普通换稿|整技能模板直跑|直接运行|文本输入|--text|user-input\.txt/iu.test(markdown);
    let disposition = 'guided_production';
    if (helper) disposition = 'helper_prepare_only';
    else if (requiresApproval) disposition = 'requires_user_approval';
    else if (requiresRealMedia) disposition = 'requires_real_media';
    else if (directTextRun && task.executionMode === 'direct-script') disposition = 'direct_render';
    result.push({ ...task, disposition, requiresApproval, requiresRealMedia, skillRuleBytes: Buffer.byteLength(markdown, 'utf8') });
  }
  return result;
}

function shouldResearch(analysisMarkdown, branchMarkdown, skillTasks) {
  const text = `${analysisMarkdown}\n${branchMarkdown}\n${skillTasks.map((task) => `${task.title} ${task.skillPath}`).join('\n')}`;
  return /报表|数据|文章|新闻|报告|资料|引用|论文|来源|事实核验/u.test(text);
}

function shouldRunWebSearch(unitText, analysisMarkdown, branchMarkdown, skill) {
  const factText = `${unitText}\n${analysisMarkdown}\n${branchMarkdown}`;
  const realtimeFact = /最近|最新|今日|本周|本月|今年|刚刚|财报|营收|利润|市值|增长率|同比|环比|发了.{0,12}(文章|帖子|公告)|[Xx]平台|推特|新闻|报道|公告|来源|引用|事实核验/u.test(factText);
  const externalReference = /(?:引用|来自|根据|据).{0,24}(?:文章|报告|财报|公告|论文|研究|数据)|(?:文章|报告|财报|公告|论文|研究).{0,20}(?:提到|显示|发布|披露|指出|写道)|(?:网页|网站|链接|公开资料)/u.test(factText);
  const namedEntityClaim = /(?:\b[A-Za-z][A-Za-z0-9.-]{1,30}\b|[\p{Script=Han}]{2,12}(?:公司|集团|平台)).{0,24}(?:正在|计划|宣布|发布|推出|收购|提供|租用|上线)/u.test(unitText);
  const researchVisual = /报表|数据|文章|报告|论文|资料卡|网页|网站|新闻|财务|表格/u.test(`${skill.title}\n${skill.skillPath}\n${analysisMarkdown}\n${branchMarkdown}`);
  return realtimeFact || (researchVisual && (externalReference || namedEntityClaim));
}

function skillRequiresLongFormText(skillMarkdown) {
  const markdown = firstString(skillMarkdown);
  if (!markdown) return false;
  const segments = markdown
    .split(/[\r\n。；;！？!?]+/u)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const longFormMaterial = /文章级(?:别)?|长文|长篇|完整.{0,8}(?:文章|报告|报表)|(?:文章|报告|报表|公告|新闻|论文).{0,8}(?:全文|正文|原文|内容|段落)|(?:全文|正文|原文|内容|段落).{0,8}(?:文章|报告|报表|公告|新闻|论文)|研究原文|数据段落|详细正文|正文阅读区|右侧长文|纸张报表|财报/iu;
  const productionIntent = /用于|适用|需要|生成|展示|引用|准备|写入|提取|排版|变成|显示|阅读|解释|标出/iu;
  const negated = /不(?:适用|用于|需要|生成|展示|引用|准备|写入|以|把)|无需|不要|禁止|不得|不是|不能|只(?:需|用|保留).{0,12}(?:短|标题|标签|字幕|按钮)/iu;
  return segments.some((segment) => longFormMaterial.test(segment)
    && productionIntent.test(segment)
    && !negated.test(segment));
}

function shouldRunTextGeneration(_analysisMarkdown, _branchMarkdown, _skill, skillMarkdown) {
  // 文本成品是否存在，只能由已选原子技能自己的正式规则决定。
  // Unit 分析里的核心名词、关系节点、关键词或画面短字不能越权创建成品文件。
  return skillRequiresLongFormText(skillMarkdown);
}

function shouldRunImageGeneration(skill, skillMarkdown, imageContext) {
  if (imageContext?.skipped) return false;
  if (imageContext?.sourceMode === 'image_generation_paradigm') return true;
  if (skill.requiresRealMedia) return false;
  const text = `${skill.title}\n${skill.skillPath}\n${skillMarkdown}`;
  return /(?:生成|制作|准备|需要|使用|提供).{0,12}(?:图片|图像|照片|插画|视觉素材)|(?:图片|图像|照片|插画).{0,12}(?:生成|制作|准备|输入|素材)|image.{0,12}(?:generation|input|asset)/iu.test(text);
}

function providedVideoOnlyGroupIds(binding) {
  const modesByGroup = new Map();
  for (const owner of binding?.ownership || []) {
    const groupId = firstString(owner?.groupId);
    if (!groupId) continue;
    if (!modesByGroup.has(groupId)) modesByGroup.set(groupId, new Set());
    modesByGroup.get(groupId).add(firstString(owner?.presentationMode, 'generated_animation'));
  }
  return new Set([...modesByGroup.entries()]
    .filter(([, modes]) => [...modes].every((mode) => ['provided_video', 'on_camera'].includes(mode)))
    .map(([groupId]) => groupId));
}

async function buildSkillWorkspaces(options = {}) {
  const {
    unit,
    skills = [],
    analysisMarkdown = '',
    branchMarkdown = '',
    providedVideoOnlyGroups = new Set(),
    resolveGenerationContext = resolveSkillGenerationContext,
  } = options;
  invariant(unit?.id && unit?.unitRoot, '建立技能工作区时缺少 Unit。');
  const workspaces = [];
  for (let skillIndex = 0; skillIndex < skills.length; skillIndex += 1) {
    const sourceSkill = skills[skillIndex];
    const skillId = firstString(sourceSkill.skillId, sourceSkill.groupId, `skill-${skillIndex + 1}`);
    const skill = { ...sourceSkill, skillId };
    const usesOnlyUserProvidedVideo = Boolean(skill.groupId && providedVideoOnlyGroups.has(skill.groupId));
    const skillMarkdown = skill.skillRoot
      ? await fsp.readFile(path.join(skill.skillRoot, 'SKILL.md'), 'utf8').catch(() => '')
      : '';
    let imageContext = {
      skipped: true,
      reason: 'NO_SKILL_ROOT',
      sourceMode: 'skipped',
      contextRoot: null,
      sources: [],
      totalBytes: 0,
    };
    if (skill.skillRoot && !usesOnlyUserProvidedVideo) {
      imageContext = await resolveGenerationContext(skill.skillRoot);
    }
    const workspaceKey = safePathSegment(skillId, `skill-${skillIndex + 1}`);
    const items = [];
    let webSearchItemId = '';
    if (!usesOnlyUserProvidedVideo && shouldRunWebSearch(unit.narration || '', analysisMarkdown, branchMarkdown, skill)) {
      webSearchItemId = `${workspaceKey}-web-search`;
      items.push(workItem(
        webSearchItemId,
        'web_search',
        '查找并核验最新资料',
        'queued',
        '等待独立联网任务开始。',
        { skillId, progress: 0 },
      ));
    }
    if (!usesOnlyUserProvidedVideo && shouldRunTextGeneration(analysisMarkdown, branchMarkdown, skill, skillMarkdown)) {
      items.push(workItem(
        `${workspaceKey}-text-generation`,
        'text_generation',
        '生成可直接排版的完整文章或报表',
        'queued',
        webSearchItemId ? '等待可靠网页资料完成后再撰写。' : '等待独立长文成品任务开始。',
        {
          skillId,
          progress: 0,
          dependsOn: webSearchItemId ? [webSearchItemId] : [],
          productScope: 'long_form_display_content',
        },
      ));
    }
    const needsImage = !usesOnlyUserProvidedVideo && shouldRunImageGeneration(skill, skillMarkdown, imageContext);
    if (needsImage) {
      const parts = Array.isArray(skill.visualParts) && skill.visualParts.length
        ? skill.visualParts
        : [skill.title];
      items.push(workItem(
        `${workspaceKey}-image-generation`,
        'image_generation',
        '按技能图片槽位生成素材',
        'queued',
        '等待独立图片任务读取技能规范并确定实际图片槽位。',
        {
          skillId,
          visualParts: parts.map((part, index) => ({
            title: sourcePartTitle(part, `${skill.title}画面 ${index + 1}`),
            reason: typeof part === 'object' ? firstString(part.reason) : '',
          })),
          revision: 1,
          progress: 0,
        },
      ));
    }
    const workspace = {
      id: skillId,
      skillId,
      title: skill.title,
      skillPath: skill.skillPath || '',
      skillRoot: skill.skillRoot || '',
      groupId: skill.groupId || '',
      creativeIntentIds: Array.isArray(skill.creativeIntentIds) ? skill.creativeIntentIds : [],
      creativeIntentRanges: Array.isArray(skill.creativeIntentRanges) ? skill.creativeIntentRanges : [],
      role: skill.role || '',
      status: items.length ? 'queued' : 'prepared',
      message: usesOnlyUserProvidedVideo
        ? '这一画面完全使用用户已经登记的视频，不再重复创建搜索、生图或长文任务。'
        : items.length
        ? `已建立 ${items.length} 个可并行的前置任务。`
        : '当前技能不需要联网、生成图片或生成长文字。',
      workItems: items,
      products: [],
      imageContextDecision: {
        status: usesOnlyUserProvidedVideo ? 'provided_by_user' : (needsImage ? 'ready' : 'not_required'),
        skipped: Boolean(imageContext.skipped),
        reason: imageContext.reason || '',
        sourceMode: imageContext.sourceMode || 'skipped',
        contextRoot: imageContext.contextRoot || '',
        sourceCount: imageContext.sources?.length || 0,
        totalBytes: imageContext.totalBytes || 0,
      },
    };
    if (!usesOnlyUserProvidedVideo && !needsImage && imageContext.skipped && /图片|图像|照片|插画|生图/u.test(`${skill.title}\n${skill.skillPath}\n${skillMarkdown}`)) {
      workspace.imageContextDecision.status = 'skipped';
      workspace.message = '技能没有图片生成范式/规范，也没有可用 SKILL.md；已按规则跳过图片处理。';
    }
    workspaces.push(workspace);
  }
  return workspaces;
}

function renderResearchMarkdown(research) {
  const tableCell = (value) => String(value || '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
  const dataTableSection = research.dataTable?.length ? [
    '',
    '## 数据表',
    '',
    '| 项目 | 具体结果 | 数据时点 | 来源 |',
    '| --- | --- | --- | --- |',
    ...research.dataTable.map((row) => `| ${tableCell(row.item)} | ${tableCell(row.result)} | ${tableCell(row.asOf)} | [网页链接](${row.sourceUrl}) |`),
  ] : [];
  const preparedTextSection = research.preparedText?.length ? [
    '',
    '## 后台写作参考',
    '',
    ...research.preparedText.map((entry) => [
      `### ${entry.title}`,
      '',
      entry.content,
      '',
      `用途：${entry.usage}`,
      '',
    ].join('\n')),
  ] : [];
  return [
    '# 联网资料',
    '',
    '## 具体结果',
    '',
    research.summary || '',
    ...dataTableSection,
    '',
    '## 可核验来源',
    '',
    ...(research.sources?.length ? research.sources.map((source, index) => [
      `${index + 1}. [${source.title}](${source.url})`,
      `   - 发布者：${source.publisher || '未标注'}`,
      `   - 日期：${source.publishedAt || '未标注'}`,
      `   - 可支持内容：${source.claim}`,
      `   - 动画用途：${source.usage}`,
    ].join('\n')) : ['- 未找到可核验来源。']),
    ...preparedTextSection,
    '',
  ].join('\n');
}

function validateResearchPayload(value) {
  invariant(value && typeof value === 'object' && !Array.isArray(value), '联网资料结果不是有效对象。');
  const sources = Array.isArray(value.sources) ? value.sources : [];
  const seen = new Set();
  for (const source of sources) {
    let parsed;
    try { parsed = new URL(String(source?.url || '')); } catch { parsed = null; }
    invariant(parsed?.protocol === 'https:' && parsed.hostname, `联网资料包含不安全或无效链接：${source?.url || '(空)'}`);
    invariant(!seen.has(parsed.href), `联网资料包含重复链接：${parsed.href}`);
    seen.add(parsed.href);
    source.url = parsed.href;
  }
  if (value.needed === true) invariant(sources.length > 0, '模型判断需要联网资料，但没有返回任何可核验 HTTPS 来源。');
  return { ...value, sources };
}

function validateLongFormTextDocuments(documents) {
  invariant(Array.isArray(documents) && documents.length > 0, '文本生成任务没有返回任何可用文章或报表。');
  invariant(documents.length <= 3, '一个原子技能一次最多提交 3 份完整文章或报表。');
  const analysisTitle = /核心名词|关系节点|关键节点|关键词|画面元素|主体分析|动作分析|状态分析|语法分析|短字幕|按钮文字|标签文字/iu;
  const analysisFragment = /^\s*(?:[-*]\s*)?(?:核心名词|关系节点|关键节点|关键词|画面元素|主体|动作|状态|短字幕|按钮文字|标签文字)(?:\s*\d+)?\s*[:：]/imu;
  return documents.map((document, index) => {
    const title = firstString(document?.title);
    const content = firstString(document?.content);
    invariant(title, `第 ${index + 1} 个文本成品缺少标题。`);
    invariant(!analysisTitle.test(title), `“${title}”属于后台分析或画面短字，不能作为文本成品。`);
    invariant(content, `第 ${index + 1} 个文本成品为空。`);
    invariant(!analysisFragment.test(content), `“${title}”仍是核心名词、关系节点或画面短字清单，不是完整文章或报表。`);
    const visibleLength = content.replace(/\s+/gu, '').length;
    invariant(visibleLength >= 80, `“${title}”只有 ${visibleLength} 个有效字符，不是一份可直接排版的完整文章或报表。`);
    return {
      title,
      content,
      usage: firstString(document?.usage, '供原子技能作为文章级或报表级正文直接排版。'),
    };
  });
}

async function loadVerifiedResearchForTextTask(unit, workspace, item) {
  const dependencyIds = Array.isArray(item?.dependsOn) ? item.dependsOn.filter(Boolean) : [];
  if (!dependencyIds.length) return { sources: [], dataPaths: [], researchProductIds: [] };
  const expectedRoot = path.join(
    unit.unitRoot,
    '素材',
    '资料来源',
    safePathSegment(workspace.skillId),
    `revision-${unit.revision}`,
  );
  const sources = [];
  const dataPaths = [];
  const researchProductIds = [];
  const seenUrls = new Set();
  for (const dependencyId of dependencyIds) {
    const dependency = (workspace.workItems || []).find((entry) => entry.id === dependencyId);
    invariant(dependency?.type === 'web_search', `文本任务依赖的网页任务不存在：${dependencyId}`);
    invariant(dependency.status === 'completed', `网页资料“${dependency.title}”尚未成功完成，不能凭空生成报表正文。`);
    const dependencyProducts = (workspace.products || []).filter((product) => (
      product.type === 'research'
      && (dependency.productIds || []).includes(product.id)
    ));
    const dataPath = firstString(dependency.dataPath, dependencyProducts[0]?.dataPath);
    invariant(dataPath, `网页资料“${dependency.title}”没有保存可验证的结构化来源。`);
    const resolvedDataPath = path.resolve(dataPath);
    invariant(
      isInside(expectedRoot, resolvedDataPath) && resolvedDataPath !== path.resolve(expectedRoot),
      `网页资料数据不属于当前技能和修订：${resolvedDataPath}`,
    );
    const stat = await fsp.lstat(resolvedDataPath).catch(() => null);
    invariant(stat?.isFile() && !stat.isSymbolicLink(), `网页资料数据不存在、不是普通文件或属于符号链接：${resolvedDataPath}`);
    invariant(stat.size > 0 && stat.size <= 2 * 1024 * 1024, `网页资料数据大小异常：${resolvedDataPath}`);
    let payload;
    try {
      payload = JSON.parse(await fsp.readFile(resolvedDataPath, 'utf8'));
    } catch (error) {
      throw new Error(`网页资料数据无法读取：${error.message}`);
    }
    invariant(String(payload.skillId || '') === String(workspace.skillId), '网页资料技能标识与当前文本任务不一致。');
    invariant(String(payload.taskId || '') === String(dependencyId), '网页资料任务标识与当前文本任务不一致。');
    invariant(String(payload.unitId || '') === String(unit.id), '网页资料 Unit 标识与当前文本任务不一致。');
    invariant(Number(payload.revision) === Number(unit.revision), '网页资料修订与当前文本任务不一致。');
    const validated = validateResearchPayload({ ...payload, needed: true });
    for (const source of validated.sources) {
      invariant(firstString(source?.title), '文本任务依赖的网页资料包含没有标题的来源。');
      invariant(firstString(source?.claim), `网页资料“${source?.title || '(未命名)'}”没有可核验 claim。`);
      if (seenUrls.has(source.url)) continue;
      seenUrls.add(source.url);
      sources.push(source);
    }
    dataPaths.push(resolvedDataPath);
    researchProductIds.push(...dependencyProducts.map((product) => product.id));
  }
  invariant(sources.length > 0, '网页任务没有留下任何可核验来源，不能生成报表正文。');
  return { sources, dataPaths, researchProductIds };
}

class WriterUnitOrchestrator {
  constructor(options = {}) {
    invariant(options.workspaceRoot && path.isAbsolute(options.workspaceRoot), '后台编排器必须提供工作区绝对路径。');
    invariant(options.codexAppServer, '后台编排器缺少 Codex App Server。');
    invariant(options.codexSettingsStore, '后台编排器缺少 Codex 模型设置。');
    this.workspaceRoot = path.resolve(options.workspaceRoot);
    this.codexAppServer = options.codexAppServer;
    this.codexSettingsStore = options.codexSettingsStore;
    this.emit = typeof options.emit === 'function' ? options.emit : () => {};
    this.autoRender = options.autoRender !== false;
    this.loadCanvasKnowledge = options.loadCanvasKnowledge || loadCanvasKnowledge;
    this.runGrammarAnalysis = options.runGrammarAnalysis || runUnitGrammarAnalysis;
    this.runUnitRender = options.runUnitRender || runUnitRender;
    this.discoverAtomicSkills = options.discoverAtomicSkills || discoverAtomicSkills;
    this.resolveSkillGenerationContext = options.resolveSkillGenerationContext || resolveSkillGenerationContext;
    invariant(
      options.externalUnitMutationGuard === undefined || typeof options.externalUnitMutationGuard === 'function',
      '后台编排器的外部 Unit 写入闸门必须是同步函数。',
    );
    this.externalUnitMutationGuard = options.externalUnitMutationGuard || null;
    this.maxUnitConcurrency = Math.max(1, Number(options.maxUnitConcurrency) || 4);
    this.queue = [];
    this.queuedKeys = new Set();
    this.activeKey = '';
    this.activeJobs = new Map();
    this.activeJobMetadata = new Map();
    this.taskHandles = new Map();
    this.runningTurns = new Map();
    this.cancelledJobs = new Set();
    this.userCancelledJobs = new Set();
    this.updateChains = new Map();
    this.sequence = 0;
    this.disposed = false;
    this.taskRunner = options.taskRunner || new ParallelUnitTaskRunner({
      maxConcurrency: Math.max(1, Number(options.maxTaskConcurrency) || 6),
      handlers: {
        web_search: (context) => this.executeWorkspaceTask(context),
        image_generation: (context) => this.executeWorkspaceTask(context),
        text_generation: (context) => this.executeWorkspaceTask(context),
        autonomous_execution: (context) => this.executeWorkspaceTask(context),
        refinement: (context) => this.executeWorkspaceTask(context),
      },
    });
  }

  jobKey(job) {
    return `${job.writerProjectId}:${job.unitId}:${job.unitRevision}:${job.intentId || 'unit'}:${job.intentVersionHash || job.intentHash || 'no-intent'}:${job.canvasSha256 || 'no-canvas'}`;
  }

  assertExternalUnitAvailable(job) {
    if (!this.externalUnitMutationGuard) return;
    const conflict = this.externalUnitMutationGuard({
      projectId: job.projectId,
      writerProjectId: job.writerProjectId,
      unitId: job.unitId,
      operationKind: 'writer_prepare',
    });
    if (conflict && typeof conflict.then === 'function') {
      const error = new TypeError('外部 Unit 写入闸门必须同步返回，不能返回 Promise。');
      error.code = 'ERR_UNIT_MUTATION_GUARD_ASYNC';
      throw error;
    }
    if (!conflict) return;
    const error = new Error('这个 Unit 正在口播时间线工作台中执行写入任务；完成后可再从文稿编辑器准备。');
    error.code = 'ERR_UNIT_MUTATION_BUSY';
    error.conflict = conflict === true ? null : conflict;
    throw error;
  }

  async enqueue(job = {}) {
    invariant(job.writerProjectId && /^u\d{3}$/.test(String(job.unitId || '')), '后台任务缺少有效项目或 Unit。');
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId: job.writerProjectId });
    invariant(project, '找不到 Unit 对应的工作台项目。');
    const unit = project.units.find((entry) => entry.id === job.unitId);
    invariant(unit, `找不到 Unit：${job.unitId}`);
    const normalizedRevision = Number(job.unitRevision) || unit.revision;
    const normalized = {
      ...job,
      unitRevision: normalizedRevision,
      intentHash: firstString(job.intentHash, unit.creativeIntentHash),
      canvasSha256: firstString(job.canvasSha256, unit.collaborationCanvasSha256),
      projectId: project.projectId,
      runToken: firstString(job.runToken, job.force ? `retry-${Date.now()}` : `revision-${normalizedRevision}-${firstString(job.intentHash, unit.creativeIntentHash).slice(0, 12)}-${firstString(job.canvasSha256, unit.collaborationCanvasSha256).slice(0, 12)}`),
    };
    const key = this.jobKey(normalized);
    if (this.queuedKeys.has(key) || this.activeJobs.has(key)) return { queued: false, duplicate: true, key };

    // Guard check and queue ownership registration deliberately share one
    // synchronous section. Do not insert an await between these statements:
    // the desktop host can then make the inverse check against queued activity.
    this.assertExternalUnitAvailable(normalized);
    this.cancelledJobs.delete(key);
    this.userCancelledJobs.delete(key);
    this.queuedKeys.add(key);
    this.queue.push(normalized);
    this.taskRunner.setLatestRevision({
      projectId: normalized.writerProjectId,
      unitId: normalized.unitId,
      unitRevision: normalized.unitRevision,
    });
    await this.update(normalized, {
      status: 'queued',
      phase: 'queued',
      message: '这个单元已进入后台准备队列。',
      tasks: [taskItem('semantic', 'analysis', '理解这个单元', 'queued', '等待读取 Canvas 动画知识。')],
    });
    this.drain().catch(() => {});
    return { queued: true, duplicate: false, key };
  }

  async enqueueCreativeIntent(request = {}) {
    invariant(request.writerProjectId && /^u\d{3}$/.test(String(request.unitId || '')), '选区执行任务缺少有效项目或 Unit。');
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId: request.writerProjectId });
    invariant(project, '找不到选区执行任务对应的工作台项目。');
    const unit = project.units.find((entry) => entry.id === request.unitId);
    invariant(unit, `找不到 Unit：${request.unitId}`);
    const creativeIntentContext = await loadCreativeIntentContext(unit);
    const intentId = firstString(request.intentId);
    const intent = creativeIntentContext.store.intents.find((entry) => entry.intentId === intentId);
    invariant(intent && intent.status === 'confirmed', '找不到已经确认的选区执行要求。');
    invariant(intent.mode === 'visual_idea', '储存素材和呈现标注只保存参考，不创建选区执行任务。');
    const executionType = ['web_search', 'image_generation'].includes(firstString(request.executionType))
      ? firstString(request.executionType)
      : 'image_generation';
    const intentVersionHash = creativeIntentExecutionHash(intent);

    const timestamp = Date.now();
    const workspaceId = USER_SELECTION_WORKSPACE_ID;
    const taskId = `user-intent-${safePathSegment(intentId, 'selection')}-execution-${timestamp}`;
    const item = workItem(
      taskId,
      'autonomous_execution',
      `${executionType === 'web_search' ? '网页搜索' : '图片生成'}：${firstString(intent.instruction, intent.atomicSkill?.title, intent.sourceText)}`.slice(0, 80),
      'queued',
      `已收到选中文字、用户要求和附件用途，等待执行${executionType === 'web_search' ? '网页搜索' : '图片生成'}。`,
      {
        progress: 0,
        executionType,
        intentId,
        sourceText: intent.sourceText,
        instruction: intent.instruction,
        attachmentCount: intent.attachments.length,
        intentVersionHash,
      },
    );
    const job = {
      writerProjectId: request.writerProjectId,
      projectId: project.projectId,
      unitId: unit.id,
      unitRevision: unit.revision,
      intentHash: unit.creativeIntentHash,
      canvasSha256: unit.collaborationCanvasSha256,
      intentId,
      intentVersionHash,
    };
    await this.mutatePreparation(job, (current) => {
      const allWorkspaces = [...(current.skillWorkspaces || [])];
      if (request.retryTaskId) {
        const original = latestUserIntentTasks(allWorkspaces).find((entry) => entry.id === request.retryTaskId);
        invariant(canRetryWorkItem(original), '这条任务已重试或已结束，请刷新任务列表。');
        invariant(!original.intentVersionHash || original.intentVersionHash === intentVersionHash, '这条选区需求已修改，请从当前选区提交。');
      }
      const selectionWorkspaces = allWorkspaces.filter(isUserIntentWorkspace);
      const workspaces = allWorkspaces.filter((entry) => !isUserIntentWorkspace(entry));
      const previous = selectionWorkspaces.find((entry) => String(entry.skillId || entry.id) === workspaceId) || selectionWorkspaces[0] || null;
      const previousItems = selectionWorkspaces.flatMap((entry) => entry.workItems || []);
      const previousProducts = selectionWorkspaces.flatMap((entry) => entry.products || []);
      const previousIntentIds = selectionWorkspaces.flatMap((entry) => entry.creativeIntentIds || []);
      const previousRanges = selectionWorkspaces.flatMap((entry) => entry.creativeIntentRanges || []);
      const workspace = {
        ...(previous || {}),
        id: workspaceId,
        skillId: workspaceId,
        title: '执行窗口',
        skillPath: '',
        skillRoot: '',
        creativeIntentIds: [...new Set([...previousIntentIds, intentId])],
        creativeIntentRanges: [...previousRanges.filter((entry) => entry.intentId !== intentId), {
          intentId,
          start: Number(unit.sourceSpan?.start || 0) + Number(intent.start || 0),
          end: Number(unit.sourceSpan?.start || 0) + Number(intent.end || 0),
        }],
        status: 'queued',
        message: `Codex 将按用户选择执行${executionType === 'web_search' ? '网页搜索' : '图片生成'}。`,
        workItems: [...previousItems, item],
        products: previousProducts,
      };
      workspaces.unshift(workspace);
      return {
        status: 'queued',
        phase: 'executing_user_request',
        message: `${executionType === 'web_search' ? '网页搜索' : '图片生成'}已经进入执行队列。`,
        error: null,
        skillWorkspaces: workspaces,
      };
    });
    this.taskRunner.setLatestRevision({ projectId: request.writerProjectId, unitId: unit.id, unitRevision: unit.revision });
    const handle = this.taskRunner.enqueue({
      projectId: request.writerProjectId,
      unitId: unit.id,
      unitRevision: unit.revision,
      taskId,
      type: 'autonomous_execution',
      payload: { skillId: workspaceId, itemId: taskId, intentId, executionType },
      metadata: {
        skillId: workspaceId,
        itemId: taskId,
        intentHash: unit.creativeIntentHash,
        intentId,
        intentVersionHash,
        executionType,
        useProviderDefaults: Boolean(request.retryTaskId),
        workbenchProjectId: project.projectId,
      },
    });
    return { queued: handle.accepted, taskId, workspaceId, intentId };
  }

  async recover(writerProjectId) {
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId });
    if (!project) return { recovered: 0 };
    let recovered = 0;
    for (const unit of project.units) {
      const status = normalizeStatus(unit.preparation?.status);
      if (['queued', 'running', 'reading_canvas', 'analyzing', 'preparing', 'waiting_codex'].includes(status)) {
        await this.enqueue({ writerProjectId, unitId: unit.id, unitRevision: unit.revision });
        recovered += 1;
      }
    }
    return { recovered };
  }

  async recoverCreativeIntentOutputs(writerProjectId) {
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId });
    if (!project) return { recoveredTasks: 0, recoveredProducts: 0 };
    let recoveredTasks = 0;
    let recoveredProducts = 0;
    for (const unit of project.units) {
      // Displaying durable history must remain possible when execution is blocked
      // by a missing anchor. Do not use the execution-context gate here.
      const context = { store: await readCreativeIntentStore({ unitRoot: unit.unitRoot }) };
      const intents = context.store.intents;
      if (!intents.length) continue;
      const current = unit.preparation || {};
      const selectionWorkspaces = (current.skillWorkspaces || []).filter(isUserIntentWorkspace);
      const otherWorkspaces = (current.skillWorkspaces || []).filter((workspace) => !isUserIntentWorkspace(workspace));
      const workItems = selectionWorkspaces.flatMap((workspace) => workspace.workItems || []);
      const products = selectionWorkspaces.flatMap((workspace) => workspace.products || []);
      let changed = selectionWorkspaces.length > 1 || (selectionWorkspaces[0] && String(selectionWorkspaces[0].skillId || selectionWorkspaces[0].id) !== USER_SELECTION_WORKSPACE_ID);
      for (const intent of intents) {
        const intentVersionHash = creativeIntentExecutionHash({ ...intent, status: 'confirmed', relatedSelections: (intent.relatedSelections || []).map((anchor) => ({ ...anchor, status: 'confirmed' })) });
        const matchingItems = workItems.filter((item) => item.intentId === intent.intentId);
        for (const item of matchingItems) {
          const purgeAfter = intent.orphanedAt ? Date.parse(intent.orphanedAt) + 60_000 : null;
          if (item.purgeAfter !== purgeAfter) { item.purgeAfter = purgeAfter; changed = true; }
          if (item.anchorStatus !== intent.status) { item.anchorStatus = intent.status; changed = true; }
          if (!item.intentVersionHash) { item.intentVersionHash = intentVersionHash; changed = true; }
        }
        const matchingProducts = products.filter((product) => String(product.intentId || product.locationTag?.intentId || '') === intent.intentId);
        for (const product of matchingProducts) {
          const purgeAfter = intent.orphanedAt ? Date.parse(intent.orphanedAt) + 60_000 : null;
          if (product.purgeAfter !== purgeAfter) { product.purgeAfter = purgeAfter; changed = true; }
          if (product.anchorStatus !== intent.status) { product.anchorStatus = intent.status; changed = true; }
          if (!product.intentId || !product.intentVersionHash) {
            product.intentId = intent.intentId;
            product.intentVersionHash = intentVersionHash;
            changed = true;
          }
        }
        if (matchingProducts.length) continue;
        if (matchingItems.some((item) => ['queued', 'running'].includes(firstString(item.status).toLowerCase()))) continue;
        const intentRoot = path.join(unit.unitRoot, '输出结果', '用户选区任务', safePathSegment(intent.intentId));
        const executions = await fsp.readdir(intentRoot, { withFileTypes: true }).catch(() => []);
        const candidates = [];
        for (const entry of executions) {
          if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
          const executionRoot = path.join(intentRoot, entry.name);
          const stat = await fsp.stat(executionRoot).catch(() => null);
          if (stat) candidates.push({ executionRoot, mtimeMs: stat.mtimeMs });
        }
        candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
        let recoveredResearch = null;
        for (const candidate of candidates) {
          const metadata = await fsp.readFile(path.join(candidate.executionRoot, '选区执行元数据.json'), 'utf8')
            .then(JSON.parse).catch(() => null);
          if (metadata?.executionType !== 'web_search' || metadata.intentId !== intent.intentId
            || metadata.intentVersionHash !== intentVersionHash) continue;
          const report = await fsp.readFile(path.join(candidate.executionRoot, '网页搜索结果.json'), 'utf8')
            .then(JSON.parse).then(validateSelectionResearch).catch(() => null);
          const markdownPath = path.join(candidate.executionRoot, '网页搜索结果.md');
          if (!report || !(await fsp.stat(markdownPath).then((stat) => stat.isFile()).catch(() => false))) continue;
          recoveredResearch = { candidate, metadata, report, markdownPath };
          break;
        }
        if (recoveredResearch) {
          const { candidate, metadata, report, markdownPath } = recoveredResearch;
          const taskId = firstString(metadata.taskId, `user-intent-${safePathSegment(intent.intentId)}-recovered`);
          if (!matchingItems.length) {
            workItems.push(workItem(taskId, 'autonomous_execution', `网页搜索：${intent.instruction}`.slice(0, 80), 'completed', '已找回完成的选区网页搜索结果。', {
              progress: 100, executionType: 'web_search', intentId: intent.intentId, intentVersionHash,
              sourceText: intent.sourceText, instruction: intent.instruction,
              anchorStatus: intent.status,
              purgeAfter: intent.orphanedAt ? Date.parse(intent.orphanedAt) + 60_000 : null,
              finishedAt: firstString(metadata.finishedAt, new Date(candidate.mtimeMs).toISOString()),
            }));
            recoveredTasks += 1;
          }
          products.push({
            id: `${safePathSegment(taskId)}-research`, type: 'research', title: '选区知识研究',
            path: markdownPath, content: report.summary, sources: report.sources, dataTable: report.dataTable,
            mindMap: report.mindMap, sourceNotes: report.sourceNotes, answerSections: report.answerSections,
            selectedText: intent.sourceText, usage: intent.instruction,
            intentId: intent.intentId, intentVersionHash,
            anchorStatus: intent.status,
            purgeAfter: intent.orphanedAt ? Date.parse(intent.orphanedAt) + 60_000 : null,
            locationTag: {
              unitId: unit.id, skillId: USER_SELECTION_WORKSPACE_ID, intentId: intent.intentId,
              sourceRange: { start: Number(unit.sourceSpan?.start || 0) + intent.start, end: Number(unit.sourceSpan?.start || 0) + intent.end },
              usage: intent.instruction, timelineHint: `Unit ${unit.id} · 用户框选范围`,
            },
            generationMethod: 'recovered_existing_output',
            createdAt: firstString(metadata.finishedAt, new Date(candidate.mtimeMs).toISOString()),
          });
          recoveredProducts += 1;
          changed = true;
          continue;
        }
        const executionRoot = candidates[0]?.executionRoot;
        if (intent.status !== 'confirmed') continue;
        if (!executionRoot) continue;
        const entries = await fsp.readdir(executionRoot, { withFileTypes: true }).catch(() => []);
        const imageFiles = entries.filter((entry) => entry.isFile() && IMAGE_FILE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()));
        if (!imageFiles.length) continue;
        const taskId = `user-intent-${safePathSegment(intent.intentId)}-recovered`;
        if (!matchingItems.length) {
          workItems.push(workItem(taskId, 'autonomous_execution', firstString(intent.instruction, `执行“${intent.sourceText}”相关任务`).slice(0, 80), 'completed', '已找回先前完成但未显示的选区任务。', {
            progress: 100,
            intentId: intent.intentId,
            intentVersionHash,
            sourceText: intent.sourceText,
            instruction: intent.instruction,
            finishedAt: new Date(candidates[0].mtimeMs).toISOString(),
          }));
          recoveredTasks += 1;
        }
        for (let index = 0; index < imageFiles.length; index += 1) {
          const imagePath = path.join(executionRoot, imageFiles[index].name);
          const image = await validateGeneratedImage(imagePath, executionRoot).catch(() => null);
          if (!image) continue;
          products.push({
            id: `${taskId}-image-${index + 1}`,
            type: 'image',
            title: path.basename(image.path, path.extname(image.path)),
            path: image.path,
            size: image.size,
            extension: image.extension,
            usage: intent.instruction,
            intentId: intent.intentId,
            intentVersionHash,
            locationTag: {
              unitId: unit.id,
              skillId: USER_SELECTION_WORKSPACE_ID,
              intentId: intent.intentId,
              sourceRange: { start: Number(unit.sourceSpan?.start || 0) + intent.start, end: Number(unit.sourceSpan?.start || 0) + intent.end },
              usage: intent.instruction,
              timelineHint: `Unit ${unit.id} · 用户框选范围`,
            },
            generationMethod: 'recovered_existing_output',
            createdAt: new Date(candidates[0].mtimeMs).toISOString(),
          });
          recoveredProducts += 1;
        }
        changed = true;
      }
      if (!changed) continue;
      const intentIds = [...new Set([...workItems.map((item) => item.intentId), ...products.map((product) => product.intentId || product.locationTag?.intentId)].filter(Boolean))];
      const workspace = {
        id: USER_SELECTION_WORKSPACE_ID,
        skillId: USER_SELECTION_WORKSPACE_ID,
        title: '执行窗口',
        skillPath: '',
        skillRoot: '',
        creativeIntentIds: intentIds,
        creativeIntentRanges: intents.filter((intent) => intentIds.includes(intent.intentId)).map((intent) => ({ intentId: intent.intentId, start: Number(unit.sourceSpan?.start || 0) + intent.start, end: Number(unit.sourceSpan?.start || 0) + intent.end })),
        status: workItems.some((item) => ['queued', 'running'].includes(item.status)) ? 'running' : workItems.some((item) => ['failed', 'blocked'].includes(item.status)) ? 'failed' : 'completed',
        message: `共保留 ${workItems.length} 个用户选区任务。`,
        workItems,
        products,
      };
      await updateUnitPreparation({ workspaceRoot: this.workspaceRoot, writerProjectId, unitId: unit.id, patch: { skillWorkspaces: [workspace, ...otherWorkspaces] } });
    }
    return { recoveredTasks, recoveredProducts };
  }

  hasProjectActivity(writerProjectId) {
    const projectId = firstString(writerProjectId);
    if (!projectId) return false;
    const prefix = `${projectId}:`;
    if (this.queue.some((job) => job.writerProjectId === projectId)) return true;
    if ([...this.queuedKeys, ...this.activeJobs.keys()].some((key) => key.startsWith(prefix))) return true;
    return this.taskRunner.listTasks({ projectId }).some((task) => ['queued', 'running'].includes(task.status));
  }

  hasUnitActivity(projectId, unitId) {
    const resolvedProjectId = firstString(projectId);
    const resolvedUnitId = firstString(unitId);
    if (!resolvedProjectId || !resolvedUnitId) return false;
    if (this.queue.some((job) => (
      (job.projectId === resolvedProjectId || job.writerProjectId === resolvedProjectId)
      && job.unitId === resolvedUnitId
    ))) return true;
    for (const [key, job] of this.activeJobMetadata) {
      if (this.activeJobs.has(key) && job?.projectId === resolvedProjectId && job?.unitId === resolvedUnitId) return true;
    }
    return this.taskRunner.listTasks().some((task) => (
      ['queued', 'running'].includes(task.status)
      && task.unitId === resolvedUnitId
      && (task.projectId === resolvedProjectId || task.writerProjectId === resolvedProjectId)
    ));
  }

  cancelUnits(writerProjectId, unitIds = []) {
    const projectId = firstString(writerProjectId);
    const targets = new Set((unitIds || []).filter((unitId) => /^u\d{3}$/.test(String(unitId || ''))));
    if (!projectId || !targets.size) return { canceledUnitIds: [] };
    this.queue = this.queue.filter((job) => {
      if (job.writerProjectId !== projectId || !targets.has(job.unitId)) return true;
      const key = this.jobKey(job);
      this.cancelledJobs.add(key);
      this.queuedKeys.delete(key);
      return false;
    });
    for (const [key] of this.activeJobs) {
      const job = [...targets].find((unitId) => key.startsWith(`${projectId}:${unitId}:`));
      if (job) this.cancelledJobs.add(key);
    }
    for (const [key, turn] of this.runningTurns) {
      if (![...targets].some((unitId) => key.startsWith(`${projectId}:${unitId}:`))) continue;
      this.codexAppServer.interruptTurn(turn.threadId, turn.turnId).catch(() => {});
    }
    for (const unitId of targets) this.taskRunner.cancelUnit({ projectId, unitId });
    return { canceledUnitIds: [...targets] };
  }

  async cancelTask(request = {}) {
    const writerProjectId = firstString(request.writerProjectId, request.projectId);
    const unitId = firstString(request.unitId);
    const itemId = firstString(request.taskId, request.itemId);
    const requestedSkillId = firstString(request.skillId);
    invariant(writerProjectId && /^u\d{3}$/.test(unitId) && itemId, '取消任务缺少项目、Unit 或任务编号。');
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId });
    const unit = project?.units.find((entry) => entry.id === unitId);
    invariant(unit, `找不到需要取消的 Unit：${unitId}`);

    const workspace = (unit.preparation?.skillWorkspaces || []).find((entry) => (
      (!requestedSkillId || String(entry.skillId || entry.id) === requestedSkillId)
      &&
      (entry.workItems || []).some((item) => item.id === itemId)
    ));
    const item = workspace?.workItems?.find((entry) => entry.id === itemId);
    if (!item && itemId === 'unit-background-preparation') {
      return this.cancelUnitExecution(writerProjectId, unitId);
    }
    invariant(item, `找不到需要取消的任务：${itemId}`);
    invariant(['queued', 'running'].includes(normalizeStatus(item.status)), '这个任务已经结束，不需要取消。');

    const runnerTasks = this.taskRunner.listTasks({ projectId: writerProjectId, unitId })
      .filter((task) => ['queued', 'running'].includes(task.status))
      .filter((task) => task.taskId === itemId || task.taskId.startsWith(`${itemId}:`));
    for (const task of runnerTasks) {
      const turn = this.runningTurns.get(task.key);
      this.taskRunner.cancelTask(task.key);
      if (turn) await this.codexAppServer.interruptTurn(turn.threadId, turn.turnId).catch(() => {});
    }

    const job = {
      writerProjectId,
      projectId: project.projectId,
      unitId,
      unitRevision: unit.revision,
      intentHash: unit.creativeIntentHash,
      intentId: firstString(item.intentId),
      intentVersionHash: firstString(item.intentVersionHash),
    };
    await this.updateWorkspaceItem(job, workspace.skillId || workspace.id, itemId, {
      status: 'canceled',
      progress: 100,
      finishedAt: new Date().toISOString(),
      message: '用户已取消；对应 Codex 任务已中断。',
      error: null,
    });
    if (item.type === 'autonomous_execution') {
      await this.mutatePreparation(job, (current) => {
        const active = (current.skillWorkspaces || []).some((entry) => (
          (entry.workItems || []).some((workItem) => ['queued', 'running'].includes(normalizeStatus(workItem.status)))
        ));
        return active ? {} : {
          status: 'prepared',
          phase: 'task_cancelled',
          currentTitle: '任务已取消',
          message: '当前执行任务已取消；其他文章和 Unit 的任务不受影响。',
          error: null,
          fullPreparationReady: false,
        };
      });
    }
    return { canceled: true, taskId: itemId, canceledRunnerTasks: runnerTasks.length };
  }

  async cancelUnitExecution(writerProjectIdValue, unitIdValue) {
    const writerProjectId = firstString(writerProjectIdValue);
    const unitId = firstString(unitIdValue);
    invariant(writerProjectId && /^u\d{3}$/.test(unitId), '取消 Unit 任务缺少有效项目或 Unit。');
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId });
    const unit = project?.units.find((entry) => entry.id === unitId);
    invariant(unit, `找不到需要取消的 Unit：${unitId}`);
    const matchedKeys = [];
    this.queue = this.queue.filter((job) => {
      if (job.writerProjectId !== writerProjectId || job.unitId !== unitId) return true;
      const key = this.jobKey(job);
      matchedKeys.push(key);
      this.queuedKeys.delete(key);
      return false;
    });
    for (const [key, job] of this.activeJobMetadata) {
      if (job.writerProjectId !== writerProjectId || job.unitId !== unitId) continue;
      matchedKeys.push(key);
      this.userCancelledJobs.add(key);
      const turn = this.runningTurns.get(key);
      if (turn) await this.codexAppServer.interruptTurn(turn.threadId, turn.turnId).catch(() => {});
    }
    const runnerTasks = this.taskRunner.listTasks({ projectId: writerProjectId, unitId })
      .filter((task) => ['queued', 'running'].includes(task.status));
    for (const task of runnerTasks) {
      const turn = this.runningTurns.get(task.key);
      if (turn) await this.codexAppServer.interruptTurn(turn.threadId, turn.turnId).catch(() => {});
    }
    this.taskRunner.cancelUnit({ projectId: writerProjectId, unitId, reason: 'user_cancelled' });
    await updateUnitPreparation({
      workspaceRoot: this.workspaceRoot,
      writerProjectId,
      unitId,
      patch: {
        status: 'canceled',
        phase: 'task_cancelled',
        currentTitle: '任务已取消',
        message: '用户已取消当前 Unit 的执行；其他文章和 Unit 继续在各自后台运行。',
        error: null,
        fullPreparationReady: false,
        tasks: (unit.preparation?.tasks || []).map((task) => (
          ['queued', 'running'].includes(normalizeStatus(task.status))
            ? { ...task, status: 'canceled', message: '用户已取消。' }
            : task
        )),
        skillWorkspaces: (unit.preparation?.skillWorkspaces || []).map((entry) => ({
          ...entry,
          workItems: (entry.workItems || []).map((task) => (
            ['queued', 'running'].includes(normalizeStatus(task.status))
              ? { ...task, status: 'canceled', progress: 100, message: '用户已取消；对应 Codex 任务已中断。', error: null }
              : task
          )),
        })),
      },
    });
    return { canceled: true, unitId, canceledJobs: matchedKeys.length, canceledRunnerTasks: runnerTasks.length };
  }

  async retry(job = {}) {
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId: job.writerProjectId });
    const unit = project?.units.find((entry) => entry.id === job.unitId);
    invariant(unit, '找不到需要重试的 Unit。');
    const latestIntentItems = latestUserIntentTasks(unit.preparation?.skillWorkspaces);
    if (job.taskId) {
      const item = latestIntentItems.find((entry) => entry.id === job.taskId);
      if (!item) {
        for (const workspace of unit.preparation?.skillWorkspaces || []) {
          const refinement = (workspace.workItems || []).find((entry) => entry.id === job.taskId && entry.refinement === true);
          if (!canRetryWorkItem(refinement)) continue;
          return this.refineImageProduct({
            writerProjectId: job.writerProjectId, unitId: unit.id, skillId: workspace.skillId || workspace.id,
            productId: refinement.sourceProductId, instruction: refinement.instruction, retryTaskId: refinement.id,
          });
        }
      }
      invariant(canRetryWorkItem(item), '这条任务当前无法重试，请刷新任务列表。');
      return this.enqueueCreativeIntent({
        writerProjectId: job.writerProjectId, unitId: unit.id, intentId: item.intentId,
        executionType: item.executionType, retryTaskId: item.id,
      });
    }
    const failedIntentItems = latestIntentItems.filter((item) => ['failed', 'blocked'].includes(normalizeStatus(item.status)));
    if (failedIntentItems.length) {
      const results = [];
      for (const item of failedIntentItems) {
        results.push(await this.enqueueCreativeIntent({ writerProjectId: job.writerProjectId, unitId: unit.id, intentId: item.intentId, executionType: item.executionType, retryTaskId: item.id }));
      }
      return { queued: results.some((entry) => entry.queued), retriedIntentTasks: results };
    }
    return this.enqueue({ writerProjectId: job.writerProjectId, unitId: job.unitId, unitRevision: unit.revision, force: true });
  }

  async drain() {
    if (this.disposed) return;
    while (this.activeJobs.size < this.maxUnitConcurrency) {
      const job = this.queue.shift();
      if (!job) break;
      const key = this.jobKey(job);
      this.queuedKeys.delete(key);
      const operation = this.process(job)
        .catch(async (error) => {
          if (this.userCancelledJobs.has(key) || error.code === 'USER_CANCELLED') return;
          await this.update(job, {
            status: error.code === 'CODEX_NOT_READY' ? 'waiting_codex' : 'failed',
            phase: error.code === 'CODEX_NOT_READY' ? 'waiting_codex' : 'failed',
            message: error.message || '后台准备没有完成。',
            error: { message: error.message || String(error), code: error.code || '' },
          }).catch(() => {});
        })
        .finally(() => {
          const canceled = this.cancelledJobs.has(key);
          this.activeJobs.delete(key);
          this.activeJobMetadata.delete(key);
          this.cancelledJobs.delete(key);
          this.userCancelledJobs.delete(key);
          this.runningTurns.delete(key);
          this.activeKey = this.activeJobs.keys().next().value || '';
          if (canceled && !this.disposed) {
            this.requeueRestoredUnit(job).catch(() => {});
          }
          if (!this.disposed) setImmediate(() => this.drain().catch(() => {}));
        });
      this.activeJobs.set(key, operation);
      this.activeJobMetadata.set(key, job);
      this.activeKey = this.activeJobs.keys().next().value || '';
    }
  }

  async update(job, patch) {
    this.sequence += 1;
    const sequence = this.sequence;
    const key = `${job.writerProjectId}:${job.unitId}`;
    const previous = this.updateChains.get(key) || Promise.resolve();
    const operation = previous.catch(() => {}).then(async () => {
      if (this.userCancelledJobs.has(this.jobKey(job))) {
        const error = new Error('用户已取消当前任务。');
        error.code = 'USER_CANCELLED';
        throw error;
      }
      const currentProject = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId: job.writerProjectId });
      const currentUnit = currentProject?.units.find((entry) => entry.id === job.unitId);
      invariant(currentUnit, `Unit 已不存在：${job.unitId}`);
      const intentIsCurrent = job.intentId && job.intentVersionHash
        ? await this.isCreativeIntentCurrent(currentUnit, job.intentId, job.intentVersionHash)
        : true;
      if (
        Number(currentUnit.revision) !== Number(job.unitRevision)
        || !intentIsCurrent
        || (!job.intentId && job.intentHash && currentUnit.creativeIntentHash !== job.intentHash)
        || (job.canvasSha256 && currentUnit.collaborationCanvasSha256 !== job.canvasSha256)
      ) {
        const error = new Error('Unit 正文或用户创作意图已经变化，旧任务不能写入新版本。');
        error.code = 'UNIT_INPUT_STALE';
        throw error;
      }
      const userIntentWorkspaces = (currentUnit.preparation?.skillWorkspaces || [])
        .filter(isUserIntentWorkspace);
      const suppliedWorkspaces = Array.isArray(patch.skillWorkspaces) ? patch.skillWorkspaces : null;
      const mergedPatch = suppliedWorkspaces
        ? {
            ...patch,
            skillWorkspaces: [
              ...userIntentWorkspaces.filter((workspace) => !suppliedWorkspaces.some((entry) => String(entry.skillId || entry.id) === String(workspace.skillId || workspace.id))),
              ...suppliedWorkspaces,
            ],
          }
        : patch;
      const next = await updateUnitPreparation({
        workspaceRoot: this.workspaceRoot,
        writerProjectId: job.writerProjectId,
        unitId: job.unitId,
        patch: { ...mergedPatch, sequence },
      });
      this.emit({
        sequence,
        projectId: job.projectId || '',
        writerProjectId: job.writerProjectId,
        unitId: job.unitId,
        unitRevision: job.unitRevision,
        status: next.status,
        phase: next.phase,
        message: next.message,
        state: next,
      });
      return next;
    });
    this.updateChains.set(key, operation);
    try {
      return await operation;
    } finally {
      if (this.updateChains.get(key) === operation) this.updateChains.delete(key);
    }
  }

  async mutatePreparation(job, transform) {
    invariant(typeof transform === 'function', 'Unit 状态变更器无效。');
    this.sequence += 1;
    const sequence = this.sequence;
    const key = `${job.writerProjectId}:${job.unitId}`;
    const previous = this.updateChains.get(key) || Promise.resolve();
    const operation = previous.catch(() => {}).then(async () => {
      if (this.userCancelledJobs.has(this.jobKey(job))) {
        const error = new Error('用户已取消当前任务。');
        error.code = 'USER_CANCELLED';
        throw error;
      }
      const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId: job.writerProjectId });
      const unit = project?.units.find((entry) => entry.id === job.unitId);
      invariant(unit, `Unit 已不存在：${job.unitId}`);
      if (Number(unit.revision) !== Number(job.unitRevision)) {
        const error = new Error('Unit 修订已经变化，旧任务不能写入新版本。');
        error.code = 'UNIT_REVISION_STALE';
        throw error;
      }
      const intentIsCurrent = job.intentId && job.intentVersionHash
        ? await this.isCreativeIntentCurrent(unit, job.intentId, job.intentVersionHash)
        : true;
      if (
        !intentIsCurrent
        || (!job.intentId && job.intentHash && unit.creativeIntentHash !== job.intentHash)
        || (job.canvasSha256 && unit.collaborationCanvasSha256 !== job.canvasSha256)
      ) {
        const error = new Error('用户创作意图已经变化，旧任务不能写入新版本。');
        error.code = 'CREATIVE_INTENT_STALE';
        throw error;
      }
      const current = unit.preparation || {};
      const patch = await transform(current, unit, project);
      const next = await updateUnitPreparation({
        workspaceRoot: this.workspaceRoot,
        writerProjectId: job.writerProjectId,
        unitId: job.unitId,
        patch: { ...(patch || {}), sequence },
      });
      this.emit({
        sequence,
        projectId: job.projectId || project.projectId || '',
        writerProjectId: job.writerProjectId,
        unitId: job.unitId,
        unitRevision: job.unitRevision,
        status: next.status,
        phase: next.phase,
        message: next.message,
        state: next,
      });
      return next;
    });
    this.updateChains.set(key, operation);
    try {
      return await operation;
    } finally {
      if (this.updateChains.get(key) === operation) this.updateChains.delete(key);
    }
  }

  async updateWorkspaceItem(job, skillId, itemId, patch = {}, products = []) {
    return this.mutatePreparation(job, (current) => {
      const workspaces = (current.skillWorkspaces || []).map((workspace) => {
        if (String(workspace.skillId || workspace.id) !== String(skillId)) return workspace;
        let found = false;
        const workItems = (workspace.workItems || []).map((item) => {
          if (item.id !== itemId) return item;
          found = true;
          return { ...item, ...patch };
        });
        invariant(found, `找不到技能任务：${itemId}`);
        const mergedProducts = [...(workspace.products || [])];
        for (const product of products || []) {
          const index = mergedProducts.findIndex((entry) => entry.id === product.id
            || (entry.generationMethod === 'recovered_existing_output' && entry.type === product.type
              && firstString(entry.path, entry.outputPath) && firstString(product.path, product.outputPath)
              && imagePathKey(firstString(entry.path, entry.outputPath)) === imagePathKey(firstString(product.path, product.outputPath))));
          if (index >= 0) mergedProducts[index] = mergedProducts[index].id === product.id
            ? { ...mergedProducts[index], ...product }
            : product;
          else mergedProducts.push(product);
        }
        const nextWorkspace = { ...workspace, workItems, products: mergedProducts };
        nextWorkspace.status = workspaceStatus(nextWorkspace);
        nextWorkspace.message = nextWorkspace.status === 'failed'
          ? '至少一个前置任务没有完成，请查看失败原因。'
          : nextWorkspace.status === 'completed'
            ? `已提交 ${mergedProducts.length} 个成品。`
            : nextWorkspace.status === 'running'
              ? '多个前置任务正在独立并行处理。'
              : workspace.message;
        return nextWorkspace;
      });
      return {
        skillWorkspaces: workspaces,
        phase: 'preparing_assets',
        currentTitle: '并行准备素材',
        message: firstString(patch.message, current.message, '正在并行准备当前 Unit 的前置成品。'),
      };
    });
  }

  async finishRefinementLifecycle(job, item) {
    return this.mutatePreparation(job, (current) => {
      const batchId = firstString(item.refinementBatchId);
      const batchItems = (current.skillWorkspaces || [])
        .flatMap((workspace) => workspace.workItems || [])
        .filter((entry) => entry.refinement === true && firstString(entry.refinementBatchId) === batchId);
      const retriedIds = new Set(batchItems.map((entry) => entry.retryOfTaskId).filter(Boolean));
      const failedItem = batchItems.find((entry) => entry.status === 'failed' && !retriedIds.has(entry.id));
      const hasFailure = Boolean(failedItem);
      const hasActive = batchItems.some((entry) => ['queued', 'running'].includes(entry.status));
      if (hasFailure) {
        return {
          status: 'failed',
          phase: 'failed',
          currentTitle: '图片微调执行失败',
          message: '同一批图片微调中至少有一项失败；成功任务不会覆盖这个失败状态。',
          error: failedItem.error || { message: failedItem.message || '图片微调没有完成。', code: '' },
          ...(hasActive ? {} : {
            activeRefinementBatchId: null,
            lastStableRefinementStatus: firstString(current.preRefinementStatus, current.lastStableRefinementStatus, 'prepared'),
            lastStableRefinementPhase: firstString(current.preRefinementPhase, current.lastStableRefinementPhase, 'prepared'),
            preRefinementStatus: null,
            preRefinementPhase: null,
          }),
        };
      }
      if (hasActive) {
        return {
          status: 'running',
          phase: 'preparing_assets',
          currentTitle: '图片微调进行中',
          message: `同一批还有 ${batchItems.filter((entry) => ['queued', 'running'].includes(entry.status)).length} 项图片微调正在处理。`,
        };
      }
      const resumeStatus = firstString(item.resumeStatus, 'prepared');
      const resumePhase = firstString(
        current.preRefinementPhase,
        item.resumePhase,
        resumeStatus === 'ready' ? 'completed' : resumeStatus,
      );
      return {
        status: firstString(current.preRefinementStatus, resumeStatus),
        phase: resumePhase,
        currentTitle: '图片微调已完成',
        message: '图片新版本已经进入成品区，原图仍然保留。',
        error: null,
        activeRefinementBatchId: null,
        preRefinementStatus: null,
        preRefinementPhase: null,
        lastStableRefinementStatus: null,
        lastStableRefinementPhase: null,
      };
    });
  }

  async currentUnit(job) {
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId: job.writerProjectId });
    const unit = project?.units.find((entry) => entry.id === job.unitId);
    invariant(unit, `Unit 已不存在：${job.unitId}`);
    return { project, unit };
  }

  async isCreativeIntentCurrent(unit, intentId, intentVersionHash) {
    const context = await loadCreativeIntentContext(unit);
    const intent = context.store.intents.find((entry) => entry.intentId === intentId);
    return Boolean(intent && intent.status === 'confirmed' && creativeIntentExecutionHash(intent) === intentVersionHash);
  }

  async assertCurrent(job, expectedHash, expectedIntentHash, expectedCanvasSha256) {
    if (this.userCancelledJobs.has(this.jobKey(job))) {
      const error = new Error('用户已取消当前任务。');
      error.code = 'USER_CANCELLED';
      throw error;
    }
    if (this.cancelledJobs.has(this.jobKey(job))) {
      const error = new Error('这个 Unit 已被删除，旧任务已终止；撤回后会重新排队。');
      error.code = 'UNIT_DELETED';
      throw error;
    }
    const { project, unit } = await this.currentUnit(job);
    if (
      Number(unit.revision) !== Number(job.unitRevision)
      || (expectedHash && unit.textHash !== expectedHash)
      || (job.intentId && job.intentVersionHash && !(await this.isCreativeIntentCurrent(unit, job.intentId, job.intentVersionHash)))
      || (!job.intentId && job.intentHash && unit.creativeIntentHash !== job.intentHash)
      || (expectedIntentHash && unit.creativeIntentHash !== expectedIntentHash)
      || (job.canvasSha256 && unit.collaborationCanvasSha256 !== job.canvasSha256)
      || (expectedCanvasSha256 && unit.collaborationCanvasSha256 !== expectedCanvasSha256)
    ) {
      const error = new Error('这个单元的正文、用户创作意图或共建画布在后台处理期间发生变化，旧任务已停止；请点击“分析并准备当前单元”使用新版本。');
      error.code = 'UNIT_INPUT_STALE';
      throw error;
    }
    return { project, unit };
  }

  async requeueRestoredUnit(job) {
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId: job.writerProjectId });
    const unit = project?.units.find((entry) => entry.id === job.unitId);
    if (!unit || Number(unit.revision) !== Number(job.unitRevision)) return false;
    await this.enqueue({
      writerProjectId: job.writerProjectId,
      unitId: job.unitId,
      unitRevision: unit.revision,
      force: true,
      runToken: `undo-${Date.now()}`,
    });
    return true;
  }

  async taskHandle(job, unit) {
    const key = this.jobKey(job);
    if (this.taskHandles.has(key)) return this.taskHandles.get(key);
    const selection = this.codexSettingsStore.read();
    const status = await this.codexAppServer.getStatus();
    if (!status.canRun) {
      const error = new Error(status.message || 'Codex 尚未登录，请先在设置中连接。');
      error.code = 'CODEX_NOT_READY';
      throw error;
    }
    const stateThreadId = firstString(unit.preparation?.codexThreadId);
    const common = {
      cwd: unit.unitRoot,
      developerInstructions: [
        '你负责文档写作助手当前一个口播 Unit 的动画前置准备。',
        '所有任务都必须限制在当前 Unit；不能读取或修改其他 Unit。',
        '先依据用户指定的完整 Canvas 语义知识做分析，再遵守正式 Markdown 门禁和选中原子技能的真实规则。',
        `当前 Unit：${unit.unitRoot}`,
      ].join('\n'),
      taskLabel: `${unit.id} 写作后台准备`,
      modelId: selection.modelId,
      reasoningEffort: selection.reasoningEffort,
      serviceTier: selection.serviceTier,
      sandboxMode: 'read-only',
      runtimeWorkspaceRoots: [this.workspaceRoot, unit.unitRoot],
      networkAccess: false,
      writableRoots: [],
    };
    let handle;
    if (stateThreadId) {
      handle = await this.codexAppServer.resumeStructuredTask(stateThreadId, common).catch(() => null);
    }
    if (!handle) handle = await this.codexAppServer.createStructuredTask({ ...common, serviceName: 'writer-unit-preparation', ephemeral: false });
    this.taskHandles.set(key, handle);
    if (unit.preparation?.codexThreadId !== handle.codexThreadId) {
      await this.update(job, { codexThreadId: handle.codexThreadId });
    }
    return handle;
  }

  async runTrackedTurn(job, handle, options = {}) {
    const key = firstString(job.trackingKey, this.jobKey(job));
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
    try {
      return await handle.runTurn({
        ...options,
        onProgress: (phase, message, detail = {}) => {
          if (detail.threadId && detail.turnId) this.runningTurns.set(key, { threadId: detail.threadId, turnId: detail.turnId });
          onProgress(phase, message, detail);
        },
      });
    } finally {
      this.runningTurns.delete(key);
    }
  }

  async requestModel(job, unit, request = {}) {
    const handle = await this.taskHandle(job, unit);
    const phase = normalizeStatus(request.phase);
    const production = request.writeAllowed === true || /production|render|制作|渲染/.test(phase);
    const research = phase === 'research';
    const response = await this.runTrackedTurn(job, handle, {
      input: request.developerInstructions
        ? `本轮必须遵循下面的阶段指令。\n\n${request.developerInstructions}\n\n===== 本轮任务 =====\n${String(request.input || '')}`
        : String(request.input || ''),
      outputSchema: request.outputSchema,
      sandboxMode: production ? 'workspace-write' : 'read-only',
      runtimeWorkspaceRoots: [this.workspaceRoot, unit.unitRoot],
      networkAccess: production || research || request.networkAccess === true,
      writableRoots: production ? [unit.unitRoot] : [],
      timeout: request.timeout ?? request.timeoutMs ?? (production ? 2 * 60 * 60_000 : 45 * 60_000),
      onProgress: (progressPhase, progressMessage, detail = {}) => {
        const view = phaseView(progressPhase, progressMessage);
        this.update(job, {
          status: production ? 'rendering' : 'running',
          phase: progressPhase,
          message: view.message,
          currentTitle: view.title,
          codexThreadId: handle.codexThreadId,
          progressDetail: detail,
        }).catch(() => {});
      },
    });
    return response;
  }

  async research(job, unit, analysisMarkdown, branchMarkdown, tasks) {
    const handle = await this.taskHandle(job, unit);
    await this.update(job, {
      status: 'running',
      phase: 'researching',
      message: '这个单元适合报表、文章或数据表达，正在悄悄查找可靠来源。',
      tasks: mergeTask(tasks, taskItem('research', 'research', '查找可靠资料并准备文字', 'running', '正在联网搜索和核验来源。')),
    });
    const response = await this.runTrackedTurn(job, handle, {
      input: [
        '请为下面这个口播 Unit 做公开互联网资料预备。必须真实联网搜索；只保留可打开的 HTTPS 来源，不能编造链接、日期、数字或引语。',
        '目标不是改写用户原稿，而是为报表、文章卡片、数据画面准备可核验来源和可直接排版的短文字。',
        '如果当前内容不需要外部资料，needed=false 且数组留空。',
        '',
        '===== UNIT =====',
        unit.narration || await fsp.readFile(path.join(unit.unitRoot, '口播文稿.md'), 'utf8'),
        '===== ANALYSIS =====',
        analysisMarkdown,
        '===== ROUTING =====',
        branchMarkdown,
      ].join('\n'),
      outputSchema: RESEARCH_SCHEMA,
      sandboxMode: 'read-only',
      runtimeWorkspaceRoots: [this.workspaceRoot, unit.unitRoot],
      networkAccess: true,
      writableRoots: [],
      timeout: 45 * 60_000,
      onProgress: (_phase, message) => this.update(job, { phase: 'researching', message }).catch(() => {}),
    });
    const research = validateResearchPayload(
      typeof response.content === 'string' ? JSON.parse(response.content) : response.content,
    );
    const researchRoot = path.join(unit.unitRoot, '素材', '资料来源');
    await Promise.all([
      atomicWriteJson(path.join(researchRoot, '资料来源.json'), research),
      atomicWriteText(path.join(researchRoot, '资料来源与预备文字.md'), renderResearchMarkdown(research)),
    ]);
    return {
      research,
      task: taskItem('research', 'research', '查找可靠资料并准备文字', 'completed', `已保存 ${research.sources?.length || 0} 个来源和 ${research.preparedText?.length || 0} 组预备文字。`, {
        sources: research.sources || [],
        preparedText: research.preparedText || [],
        outputRoot: researchRoot,
      }),
    };
  }

  async createIndependentTask(job, unit, workspace, item, options = {}) {
    const status = await this.codexAppServer.getStatus();
    if (!status.canRun) {
      const error = new Error(status.message || '请先连接可用的 AI 服务。');
      error.code = 'CODEX_NOT_READY';
      throw error;
    }
    const selection = job.useProviderDefaults ? {} : this.codexSettingsStore.read();
    const runtimeWorkspaceRoots = [...new Set((options.runtimeWorkspaceRoots || [unit.unitRoot]).filter(Boolean).map((entry) => path.resolve(entry)))];
    const writableRoots = [...new Set((options.writableRoots || []).filter(Boolean).map((entry) => path.resolve(entry)))];
    return this.codexAppServer.createStructuredTask({
      cwd: unit.unitRoot,
      developerInstructions: [
        `你是文档写作助手中 ${unit.id} 的一个独立后台子任务。`,
        `本任务只负责“${item.title}”，任务类型为 ${item.type}；不能接管同 Unit 的其他任务。`,
        `当前原子技能：${workspace.title}（${workspace.skillPath || workspace.skillId}）。`,
        '必须返回真实可核验结果；失败时明确失败，禁止制作占位文件或虚构完成。',
        options.developerInstructions || '',
      ].filter(Boolean).join('\n'),
      serviceName: `writer-${item.type}`,
      taskLabel: `${unit.id} · ${workspace.title} · ${item.title}`,
      modelId: selection.modelId,
      reasoningEffort: selection.reasoningEffort,
      serviceTier: selection.serviceTier,
      ephemeral: false,
      sandboxMode: options.sandboxMode || 'read-only',
      runtimeWorkspaceRoots,
      networkAccess: options.networkAccess === true,
      writableRoots,
    });
  }

  async executeWorkspaceTask({ task, key, isCurrent, signal }) {
    const job = {
      writerProjectId: task.writerProjectId,
      unitId: task.unitId,
      unitRevision: task.unitRevision,
      intentHash: firstString(task.metadata?.intentHash),
      intentId: firstString(task.metadata?.intentId, task.payload?.intentId),
      intentVersionHash: firstString(task.metadata?.intentVersionHash),
      useProviderDefaults: task.metadata?.useProviderDefaults === true,
      projectId: task.metadata?.workbenchProjectId || '',
      trackingKey: key,
    };
    const { unit } = await this.assertCurrent(job);
    const preparation = unit.preparation || {};
    const skillId = firstString(task.payload?.skillId, task.metadata?.skillId);
    const itemId = firstString(task.payload?.itemId, task.metadata?.itemId);
    const workspace = (preparation.skillWorkspaces || []).find((entry) => String(entry.skillId || entry.id) === skillId);
    invariant(workspace, `找不到原子技能工作区：${skillId}`);
    const item = (workspace.workItems || []).find((entry) => entry.id === itemId);
    invariant(item, `找不到工作项：${itemId}`);
    if (signal?.aborted || !isCurrent()) {
      const error = new Error('Unit 已有新修订，当前独立任务已作废。');
      error.code = 'UNIT_REVISION_STALE';
      throw error;
    }
    await this.updateWorkspaceItem(job, skillId, itemId, {
      status: 'running',
      progress: 5,
      startedAt: new Date().toISOString(),
      message: '独立 Codex 子任务正在启动。',
      error: null,
    });
    try {
      let result;
      if (task.type === 'autonomous_execution') result = await this.runCreativeIntentTask(job, unit, workspace, item, isCurrent);
      else if (task.type === 'web_search') result = await this.runWebSearchTask(job, unit, workspace, item, isCurrent);
      else if (task.type === 'text_generation') result = await this.runTextGenerationTask(job, unit, workspace, item, isCurrent);
      else if (task.type === 'image_generation' || task.type === 'refinement') {
        result = await this.runImageGenerationTask(job, unit, workspace, { ...item, ...(task.payload || {}) }, isCurrent, task.type === 'refinement');
      } else {
        throw new Error(`不支持的工作项类型：${task.type}`);
      }
      if (task.type === 'refinement') await this.finishRefinementLifecycle(job, item);
      return result;
    } catch (error) {
      const userCanceled = signal?.aborted && signal.reason?.code === 'USER_CANCELLED';
      if (isCurrent()) {
        await this.updateWorkspaceItem(job, skillId, itemId, {
          status: userCanceled ? 'canceled' : 'failed',
          progress: 100,
          finishedAt: new Date().toISOString(),
          message: userCanceled ? '用户已取消；对应 Codex 任务已中断。' : error.message || '独立任务没有完成。',
          error: userCanceled ? null : { message: error.message || String(error), code: error.code || '' },
        }).catch(() => {});
        if (task.type === 'autonomous_execution') {
          await this.mutatePreparation(job, () => ({
            status: userCanceled ? 'prepared' : error.code === 'CODEX_NOT_READY' ? 'waiting_codex' : 'failed',
            phase: userCanceled ? 'task_cancelled' : error.code === 'CODEX_NOT_READY' ? 'waiting_codex' : 'failed',
            message: userCanceled ? '当前执行任务已取消；其他文章和 Unit 的任务不受影响。' : error.message || '执行窗口任务没有完成。',
            error: userCanceled ? null : { message: error.message || String(error), code: error.code || '' },
            ...(userCanceled ? { fullPreparationReady: false } : {}),
          })).catch(() => {});
        }
        if (task.type === 'refinement') await this.finishRefinementLifecycle(job, item).catch(() => {});
      }
      throw error;
    }
  }

  async runCreativeIntentTask(job, unit, workspace, item, isCurrent) {
    const creativeIntentContext = await loadCreativeIntentContext(unit);
    const intent = creativeIntentContext.store.intents.find((entry) => entry.intentId === item.intentId);
    invariant(intent && intent.status === 'confirmed', '这个选区执行要求已经失效，请重新框选后提交。');
    invariant(!item.intentVersionHash || creativeIntentExecutionHash(intent) === item.intentVersionHash, '这个选区执行要求已经修改，旧任务不会覆盖新要求。');
    const executionType = ['web_search', 'image_generation'].includes(firstString(item.executionType))
      ? firstString(item.executionType)
      : 'image_generation';
    if (executionType === 'web_search') invariant(firstString(intent.instruction), '请先填写需要查找的问题或方向。');
    if (executionType === 'image_generation') {
      for (const attachment of intent.attachments) {
        if (String(attachment.mediaType || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/iu.test(String(attachment.relativePath || ''))) {
          invariant(attachment.purposeConfirmed && firstString(attachment.purpose), `参考图片 ${attachment.name || attachment.relativePath} 缺少已确认的参考说明。`);
        }
      }
    }
    let selectedSkill = null;
    let selectedReference = null;
    if (intent.atomicSkill?.skillId) {
      const catalog = await this.discoverAtomicSkills(this.workspaceRoot);
      selectedSkill = catalog.skills.find((entry) => entry.id === intent.atomicSkill.skillId || entry.legacyId === intent.atomicSkill.skillId);
      invariant(selectedSkill, `用户选择的原子化技能已经不在目录中：${intent.atomicSkill.title || intent.atomicSkill.skillId}`);
      selectedReference = intent.atomicSkill.selectedReferenceId
        ? selectedSkill.referenceVideos.find((entry) => entry.id === intent.atomicSkill.selectedReferenceId)
        : selectedSkill.referenceVideos[0] || null;
      invariant(!intent.atomicSkill.selectedReferenceId || selectedReference, `用户选择的参考视频已经不在原子化技能中：${intent.atomicSkill.selectedReferenceName || intent.atomicSkill.selectedReferenceId}`);
    }
    const outputRoot = path.join(selectionOutputRoot(unit, intent.intentId), safePathSegment(item.id));
    await fsp.mkdir(outputRoot, { recursive: true });
    const handle = await this.createIndependentTask(job, unit, workspace, item, {
      sandboxMode: 'workspace-write',
      networkAccess: true,
      runtimeWorkspaceRoots: [unit.unitRoot, selectedSkill?.root].filter(Boolean),
      writableRoots: [outputRoot],
      developerInstructions: [
        '你负责执行用户针对一段已框选文章提出的具体任务。用户已在 UI 中明确选择任务类型，不得改成另一类任务。',
        executionType === 'web_search'
          ? '本任务只执行联网搜索与资料整理。按用户具体要求拆分查找方向，实际浏览来源并交叉核验。必须返回 sources、mindMap、sourceNotes、answerSections；dataTable 只在查到可核验的数值时填写。思维导图每个节点和回答每句话都要列出支持它的本次来源 URL。回答句子不要在文字末尾附链接。不能查证的事实不要写成结论。不生成图片。'
          : '本任务只执行图片生成。必须调用图片生成能力并留下真实位图文件；images 或 image 类 artifacts 必须非空。dataTable 返回空数组。',
        '涉及“今天、最新、实时、价格、走势”等时效信息时必须先联网核验可靠来源。',
        '普通插画或视觉创作必须使用图片生成能力留下真实位图，不得用占位图冒充。',
        '数据图表、价格走势图和统计图必须先用联网来源取得可靠数据，再用程序准确绘图并写入 artifacts；禁止让图片生成模型猜测数据或坐标。',
        '所有最终文件只能写入程序给出的目标目录。找不到可靠信息或不能完成时明确失败，禁止虚构数据、链接或成品。',
        selectedSkill ? '用户已经手动选择原子化技能与参考效果。必须读取并使用这个技能目录内的 SKILL.md 和正式资源；禁止重新选择、推荐或替换成其他原子化技能。' : '',
      ].join('\n'),
    });
    await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
      status: 'running', progress: 10, codexThreadId: handle.codexThreadId,
      message: `Codex 正在${executionType === 'web_search' ? '联网搜索并整理数据表' : '生成图片'}。`, error: null,
    });
    const attachmentLines = intent.attachments.length
      ? intent.attachments.map((attachment) => {
          const absolutePath = resolveCreativeIntentAttachmentPath(unit.unitRoot, attachment.relativePath);
          invariant(Boolean(absolutePath), `选区附件越出当前 Unit 或项目通用素材目录：${attachment.relativePath}`);
          const sharedTag = isSharedAssetRelativePath(attachment.relativePath) ? '（项目通用素材）' : '';
          return `- ${attachment.mediaType}${sharedTag}：${absolutePath}\n  用途：${firstString(attachment.purpose, '由用户指令决定')}`;
        }).join('\n')
      : '（无附件）';
    const imageGenerationEvidence = [];
    const response = await this.runTrackedTurn(job, handle, {
      input: [
        `请直接完成下面的${executionType === 'web_search' ? '网页搜索' : '图片生成'}任务，不要只给建议或步骤。`,
        executionType === 'image_generation'
          ? '用户想为下面框选的文章原文创作一张图片。“用户具体任务”是用户自己提出的生图需求。若有参考图片，必须读取每张图片，并按其“用途”说明只参考用户指定的部分；结合原文、需求、参考图及说明生成图片。'
          : '',
        '如果使用联网结果，把实际采用的 HTTPS 来源写入 sources；如果生成文字成品，写入 documents；如果用图片生成工具创作图片，把真实源图和最终文件分别写入 images。',
        '如果用程序生成准确图表、报表或其他文件，把最终文件写入 artifacts。所有 artifacts.outputPath 必须位于目标目录内。',
        executionType === 'web_search'
          ? '必须给出知识思维导图、每条来源的简要解释、按用户查找方向组织的详细回答。answerSections.sentences 中每个 text 写一个可独立核验的句子，sourceUrls 写实际支撑该句的一个或多个来源；mindMap.nodes 同样逐节点关联来源。sourceNotes 对每一个 sources.url 恰好写一条，并说明其提供了什么信息。若用户要求数据且查到可靠数据，填写 dataTable。'
          : '必须生成真实图片文件。不需要的 sources、dataTable、documents 返回空数组。',
        '',
        '===== 用户框选的文章 =====',
        intent.sourceText,
        ...(intent.relatedSelections?.length ? ['===== 同一任务关联的其他原文（必须一起理解） =====', ...intent.relatedSelections.map((anchor, index) => `关联段 ${index + 2}：${anchor.sourceText}`)] : []),
        '===== 用户具体任务 =====',
        intent.instruction,
        '===== 用户附件 =====',
        attachmentLines,
        '===== 用户手动选择的原子化技能 =====',
        selectedSkill ? [
          `技能名称：${selectedSkill.title}`,
          `技能目录：${selectedSkill.root}`,
          `技能规则：${selectedSkill.skillFile}`,
          `选定参考视频：${selectedReference?.path || '未指定；按技能规则执行'}`,
          '这是用户已锁定的选择，必须按该技能和所选参考效果执行，不得改选其他技能。',
        ].join('\n') : '（用户未手动指定，由 Codex 按画面想法选择能力。）',
        '===== 最终文件目标目录 =====',
        outputRoot,
      ].join('\n'),
      outputSchema: executionType === 'web_search' ? SELECTION_RESEARCH_SCHEMA : AUTONOMOUS_EXECUTION_SCHEMA,
      sandboxMode: 'workspace-write',
      runtimeWorkspaceRoots: [unit.unitRoot, selectedSkill?.root].filter(Boolean),
      networkAccess: true,
      writableRoots: [outputRoot],
      timeout: 2 * 60 * 60_000,
      onProgress: (phase, message, detail = {}) => {
        if (phase === 'codex_image_generation' && detail.eventMethod === 'item/completed') {
          imageGenerationEvidence.push({
            savedPath: firstString(detail.item?.savedPath),
            itemId: firstString(detail.item?.id),
            status: firstString(detail.item?.status, 'completed'),
          });
        }
        this.updateWorkspaceItem(job, workspace.skillId, item.id, {
          status: 'running', progress: 60, message: firstString(message, 'Codex 正在执行选区任务。'), progressDetail: detail,
        }).catch(() => {});
      },
    });
    invariant(isCurrent(), '选区任务完成时 Unit 已有新修订，结果未写入。');
    const parsed = parseStructuredContent(response, '执行窗口任务');
    const researchReport = executionType === 'web_search' ? validateSelectionResearch(parsed) : null;
    const sources = Array.isArray(parsed.sources) && parsed.sources.length
      ? validateResearchPayload({ needed: true, summary: parsed.summary, sources: parsed.sources, preparedText: [] }).sources
      : [];
    const dataTable = Array.isArray(parsed.dataTable) ? parsed.dataTable : [];
    const documents = Array.isArray(parsed.documents) ? parsed.documents : [];
    const images = Array.isArray(parsed.images) ? parsed.images : [];
    const artifacts = Array.isArray(parsed.artifacts) ? parsed.artifacts : [];
    if (executionType === 'web_search') {
      invariant(sources.length, 'Codex 没有返回可核验的 HTTPS 来源。');
      const sourceUrls = new Set(sources.map((source) => source.url));
      for (const row of dataTable) {
        invariant(firstString(row?.item) && firstString(row?.result) && firstString(row?.asOf), '数据表存在空的项目、结果或数据时点。');
        let sourceUrl;
        try { sourceUrl = new URL(firstString(row?.sourceUrl)).href; } catch { sourceUrl = ''; }
        invariant(sourceUrl && sourceUrls.has(sourceUrl), `数据表来源未出现在来源汇总中：${row?.sourceUrl || '(空)'}`);
        row.sourceUrl = sourceUrl;
      }
    } else {
      invariant(images.length || artifacts.some((artifact) => artifact?.fileType === 'image'), 'Codex 没有留下真实的图片成果。');
    }
    const now = new Date().toISOString();
    const locationTag = {
      unitId: unit.id,
      skillId: workspace.skillId,
      intentId: intent.intentId,
      sourceRange: {
        start: Number(unit.sourceSpan?.start || 0) + Number(intent.start || 0),
        end: Number(unit.sourceSpan?.start || 0) + Number(intent.end || 0),
      },
      relatedSelections: intent.relatedSelections || [],
      usage: firstString(intent.instruction, '执行用户针对选区提出的任务。'),
      timelineHint: `Unit ${unit.id} · 用户框选范围`,
    };
    const products = [];
    if (sources.length) {
      const researchPath = path.join(outputRoot, '网页搜索结果.md');
      await atomicWriteText(researchPath, researchReport
        ? renderSelectionResearchMarkdown(researchReport)
        : renderResearchMarkdown({ summary: parsed.summary, dataTable, sources }));
      if (researchReport) await atomicWriteJson(path.join(outputRoot, '网页搜索结果.json'), researchReport);
      products.push({
        id: `${safePathSegment(item.id)}-research`, type: 'research', title: researchReport ? '选区知识研究' : '网页搜索结果（含数据表与来源汇总）',
        path: researchPath, content: parsed.summary, sources, dataTable, selectedText: intent.sourceText,
        ...(researchReport ? { mindMap: researchReport.mindMap, sourceNotes: researchReport.sourceNotes, answerSections: researchReport.answerSections } : {}),
        usage: intent.instruction, locationTag, createdAt: now,
      });
    }
    for (let index = 0; index < documents.length; index += 1) {
      const document = documents[index] || {};
      const title = firstString(document.title, `文字成果 ${index + 1}`);
      const content = firstString(document.content);
      invariant(content, `第 ${index + 1} 份文字成果为空。`);
      const outputPath = path.join(outputRoot, `${String(index + 1).padStart(2, '0')}-${safePathSegment(title)}.md`);
      await atomicWriteText(outputPath, `# ${title}\n\n${content}\n\n用途：${firstString(document.usage, intent.instruction)}\n`);
      products.push({
        id: `${safePathSegment(item.id)}-text-${index + 1}`, type: 'text', productKind: 'article_report',
        title, path: outputPath, content, usage: firstString(document.usage, intent.instruction), locationTag, createdAt: now,
      });
    }
    if (images.length) {
    const lineage = await validateImageGenerationLineage(images, [
      ...imageGenerationEvidence,
      ...(response.generatedImages || []).map((image) => ({ itemId: image.id, savedPath: image.savedPath, status: image.status })),
    ]);
      for (let index = 0; index < images.length; index += 1) {
        const output = images[index] || {};
        const returnedPath = firstString(output.outputPath).replace(/^['"`]|['"`]$/g, '');
        const candidatePath = path.isAbsolute(returnedPath) ? returnedPath : path.resolve(outputRoot, returnedPath);
        const image = await validateGeneratedImage(candidatePath, outputRoot);
        const generationLineage = { ...lineage.lineages[index], finalOutputPath: image.path };
        const metadataPath = `${image.path}.位置标签.json`;
        await atomicWriteJson(metadataPath, { schemaVersion: 1, unitId: unit.id, unitRevision: unit.revision, taskId: item.id, intentId: intent.intentId, imagePath: image.path, locationTag, generationLineage, createdAt: now });
        products.push({
          id: `${safePathSegment(item.id)}-image-${index + 1}`, type: 'image',
          title: firstString(output.title, `图片成果 ${index + 1}`), path: image.path, metadataPath,
          size: image.size, extension: image.extension, usage: firstString(output.usage, intent.instruction),
          locationTag, generationLineage, generationItemId: generationLineage.generationItemId,
          generatedSourcePath: generationLineage.generatedSourcePath, createdAt: now, codexThreadId: handle.codexThreadId,
        });
      }
    }
    for (let index = 0; index < artifacts.length; index += 1) {
      const artifact = artifacts[index] || {};
      const returnedPath = firstString(artifact.outputPath).replace(/^['"`]|['"`]$/g, '');
      invariant(returnedPath, `第 ${index + 1} 个文件成果缺少路径。`);
      const candidatePath = path.isAbsolute(returnedPath) ? path.resolve(returnedPath) : path.resolve(outputRoot, returnedPath);
      invariant(isInside(outputRoot, candidatePath) && candidatePath !== path.resolve(outputRoot), `文件成果越出目标目录：${candidatePath}`);
      const stat = await fsp.lstat(candidatePath).catch(() => null);
      invariant(stat?.isFile() && !stat.isSymbolicLink() && stat.size > 0, `文件成果不存在、为空或不是安全普通文件：${candidatePath}`);
      const fileType = firstString(artifact.fileType);
      const title = firstString(artifact.title, `文件成果 ${index + 1}`);
      if (fileType === 'image') {
        if (products.some((product) => product.type === 'image' && imagePathKey(product.path) === imagePathKey(candidatePath))) continue;
        const image = await validateGeneratedImage(candidatePath, outputRoot);
        products.push({
          id: `${safePathSegment(item.id)}-artifact-image-${index + 1}`, type: 'image', title,
          path: image.path, size: image.size, extension: image.extension,
          usage: firstString(artifact.usage, intent.instruction), locationTag, createdAt: now, codexThreadId: handle.codexThreadId,
          generationMethod: 'verified_data_programmatic_render',
        });
      } else {
        const extension = path.extname(candidatePath).toLowerCase();
        invariant(['.md', '.txt', '.html', '.json', '.csv', '.pdf'].includes(extension), `文档成果格式不受支持：${extension || '(无扩展名)'}`);
        const previewContent = ['.md', '.txt', '.json', '.csv'].includes(extension)
          ? (await fsp.readFile(candidatePath, 'utf8')).slice(0, 12_000)
          : firstString(parsed.summary, artifact.usage);
        products.push({
          id: `${safePathSegment(item.id)}-artifact-document-${index + 1}`, type: 'text', productKind: 'article_report',
          title, path: candidatePath, content: previewContent, usage: firstString(artifact.usage, intent.instruction),
          locationTag, createdAt: now,
        });
      }
    }
    for (const product of products) {
      product.intentId = intent.intentId;
      product.intentVersionHash = creativeIntentExecutionHash(intent);
    }
    await atomicWriteJson(path.join(outputRoot, '选区执行元数据.json'), {
      schemaVersion: 1,
      executionType,
      taskId: item.id,
      intentId: intent.intentId,
      intentVersionHash: creativeIntentExecutionHash(intent),
      sourceText: intent.sourceText,
      instruction: intent.instruction,
      finishedAt: now,
    });
    await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
      status: 'completed', progress: 100, finishedAt: now,
      message: `已完成${executionType === 'web_search' ? '网页搜索：知识导图、逐条来源与按方向回答已归档' : `图片生成并归档 ${products.length} 项成果`}。`,
      productIds: products.map((entry) => entry.id), outputPath: products[0]?.path || '', codexThreadId: handle.codexThreadId,
    }, products);
    await this.syncSelectionProductCanvas(job, unit);
    await this.mutatePreparation(job, () => ({ status: 'prepared', phase: 'prepared', message: '执行窗口任务已完成，成果已进入右侧成品区并连接到本 Unit 画布。' }));
    return { products, outputRoot, codexThreadId: handle.codexThreadId };
  }

  async syncSelectionProductCanvas(job, unit) {
    const canvasProject = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId: job.writerProjectId });
    const canvasUnit = canvasProject.units.find((entry) => entry.id === unit.id);
    const allSelectionProducts = (canvasUnit.preparation?.skillWorkspaces || [])
      .flatMap((entry) => entry.products || []);
    const productCanvas = await syncWriterCanvasProducts({
      workspaceRoot: this.workspaceRoot,
      unit: canvasUnit,
      products: allSelectionProducts,
      renderJobId: `writer-selection-r${String(unit.revision).padStart(3, '0')}`,
    });
    if (productCanvas.canvasSha256) job.canvasSha256 = productCanvas.canvasSha256;
  }

  async runWebSearchTask(job, unit, workspace, item, isCurrent) {
    const handle = await this.createIndependentTask(job, unit, workspace, item, {
      networkAccess: true,
      developerInstructions: [
        '必须使用联网搜索，只采用可以打开的 HTTPS 来源。',
        '优先官方网站、监管披露、公司公告、论文原文和可靠一手来源。',
        '不能编造链接、日期、数字、引语或发布者。',
      ].join('\n'),
    });
    await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
      codexThreadId: handle.codexThreadId,
      message: '正在联网查找并交叉核验可靠来源。',
      progress: 15,
    });
    const narration = unit.narration || await fsp.readFile(path.join(unit.unitRoot, '口播文稿.md'), 'utf8');
    const response = await this.runTrackedTurn(job, handle, {
      input: [
        '请查找当前口播内容中所有依赖实时信息、公开数据或外部事实的内容。',
        '只返回本原子技能真正会用到的来源；每条 claim 写清来源能支持什么，usage 写清未来动画如何使用。',
        '至少提供一个可靠 HTTPS 来源；找不到时让任务失败，不要猜测。',
        '',
        '===== 当前 Unit 原文 =====',
        narration,
        '===== 当前原子技能 =====',
        `${workspace.title}\n${workspace.skillPath || ''}`,
      ].join('\n'),
      outputSchema: WEB_SEARCH_SCHEMA,
      sandboxMode: 'read-only',
      runtimeWorkspaceRoots: [unit.unitRoot],
      networkAccess: true,
      writableRoots: [],
      timeout: 45 * 60_000,
      onProgress: (_phase, message, detail = {}) => this.updateWorkspaceItem(job, workspace.skillId, item.id, {
        status: 'running', message: firstString(message, '正在联网核验来源。'), progress: 55, progressDetail: detail,
      }).catch(() => {}),
    });
    invariant(isCurrent(), '联网任务完成时 Unit 已有新修订，结果未写入。');
    const parsed = parseStructuredContent(response, '网页搜索任务');
    const validated = validateResearchPayload({
      needed: true,
      summary: firstString(parsed.summary),
      sources: parsed.sources,
      preparedText: [],
    });
    const outputRoot = path.join(unit.unitRoot, '素材', '资料来源', safePathSegment(workspace.skillId), `revision-${unit.revision}`);
    const jsonPath = path.join(outputRoot, `${safePathSegment(item.id)}.json`);
    const markdownPath = path.join(outputRoot, `${safePathSegment(item.id)}.md`);
    const persistedResearch = {
      ...validated,
      unitId: unit.id,
      revision: unit.revision,
      skillId: workspace.skillId,
      taskId: item.id,
    };
    await Promise.all([
      atomicWriteJson(jsonPath, persistedResearch),
      atomicWriteText(markdownPath, renderResearchMarkdown(validated)),
    ]);
    const locationTag = buildLocationTag(unit, workspace, workspace.visualParts?.[0] || workspace.title, 0, 1);
    const products = validated.sources.map((source, index) => ({
      id: `research-${safePathSegment(item.id)}-${String(index + 1).padStart(2, '0')}`,
      type: 'research',
      title: source.title,
      path: markdownPath,
      dataPath: jsonPath,
      url: source.url,
      publisher: source.publisher,
      publishedAt: source.publishedAt,
      content: source.claim,
      usage: source.usage,
      locationTag,
      createdAt: new Date().toISOString(),
    }));
    await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
      status: 'completed',
      progress: 100,
      finishedAt: new Date().toISOString(),
      message: `已保存 ${products.length} 个可核验来源。`,
      outputPath: markdownPath,
      dataPath: jsonPath,
      productIds: products.map((entry) => entry.id),
      codexThreadId: handle.codexThreadId,
    }, products);
    return { products, outputPath: markdownPath, codexThreadId: handle.codexThreadId };
  }

  async runTextGenerationTask(job, unit, workspace, item, isCurrent) {
    const research = await loadVerifiedResearchForTextTask(unit, workspace, item);
    const handle = await this.createIndependentTask(job, unit, workspace, item, {
      developerInstructions: [
        '只撰写所选原子技能明确需要的一份或少量完整文章/报表正文，不改写用户口播原文，不生成图片，也不执行联网搜索。',
        '禁止输出核心名词、关系节点、关键节点、关键词、画面元素、短字幕、标签或按钮文字等后台分析清单。',
        '若提供了已核验网页资料，只能依据其中的来源与 claim 写作；不能补造数字、事件、日期或来源。',
      ].join('\n'),
    });
    await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
      codexThreadId: handle.codexThreadId,
      message: '正在为报表或文章级画面准备文字成品。',
      progress: 15,
    });
    const narration = unit.narration || await fsp.readFile(path.join(unit.unitRoot, '口播文稿.md'), 'utf8');
    const skillMarkdown = workspace.skillRoot
      ? await fsp.readFile(path.join(workspace.skillRoot, 'SKILL.md'), 'utf8').catch(() => '')
      : '';
    invariant(skillMarkdown, `原子技能缺少 SKILL.md，不能生成技能所需长文字：${workspace.title}`);
    const response = await this.runTrackedTurn(job, handle, {
      input: [
        '根据当前 Unit、所选原子技能以及下方已核验资料，撰写一份或少量可直接放进动画版面的完整文章/报表。',
        '每份 documents.content 必须是连贯、完整、可直接排版的正文，不得返回“核心名词/关系节点/关键节点/关键词/画面元素”等分析清单。',
        '标题、按钮、标签、“夯爆了”这类画面短字和普通字幕由原子技能制作时处理，绝不能单独创建文本成品。',
        '不要改写或扩写用户口播本身；这里只补齐口播提到、但文章级/报表级画面必须展示的正文。',
        research.sources.length
          ? '涉及外部事实时，只能使用下方已保存并再次验证过的来源与 claim。'
          : '当前没有网页资料依赖，只能依据用户原文写作；不得自行补充外部事实。',
        '',
        '===== 当前 Unit 原文 =====',
        narration,
        '===== 原子技能 SKILL.md =====',
        skillMarkdown,
        '===== 已核验网页资料（可能为空） =====',
        JSON.stringify(research.sources, null, 2),
      ].join('\n'),
      outputSchema: TEXT_GENERATION_SCHEMA,
      sandboxMode: 'read-only',
      runtimeWorkspaceRoots: [unit.unitRoot, workspace.skillRoot].filter(Boolean),
      networkAccess: false,
      writableRoots: [],
      timeout: 45 * 60_000,
      onProgress: (_phase, message, detail = {}) => this.updateWorkspaceItem(job, workspace.skillId, item.id, {
        status: 'running', message: firstString(message, '正在准备文字成品。'), progress: 55, progressDetail: detail,
      }).catch(() => {}),
    });
    invariant(isCurrent(), '文本任务完成时 Unit 已有新修订，结果未写入。');
    const parsed = parseStructuredContent(response, '文本生成任务');
    const documents = validateLongFormTextDocuments(parsed.documents);
    const outputRoot = path.join(unit.unitRoot, '素材', '文本成品', safePathSegment(workspace.skillId), `revision-${unit.revision}`);
    const products = [];
    for (let index = 0; index < documents.length; index += 1) {
      const document = documents[index];
      const title = document.title;
      const outputPath = path.join(outputRoot, `${String(index + 1).padStart(2, '0')}-${safePathSegment(title)}.md`);
      const sourceSection = research.sources.length
        ? [
          '',
          '## 可靠来源',
          '',
          ...research.sources.map((source) => `- [${source.title}](${source.url}) — ${source.claim}`),
        ]
        : [];
      const content = [
        `# ${title}`,
        '',
        document.content,
        '',
        `用途：${document.usage}`,
        ...sourceSection,
        '',
      ].join('\n');
      await atomicWriteText(outputPath, content);
      products.push({
        id: `text-${safePathSegment(item.id)}-${String(index + 1).padStart(2, '0')}`,
        type: 'text',
        productKind: 'article_report',
        title,
        path: outputPath,
        content: document.content,
        usage: document.usage,
        locationTag: buildLocationTag(unit, workspace, workspace.visualParts?.[0] || workspace.title, 0, 1),
        skillId: workspace.skillId,
        revision: unit.revision,
        sourceUrls: research.sources.map((source) => source.url),
        sourceTitles: research.sources.map((source) => source.title),
        sourceDataPaths: research.dataPaths,
        researchProductIds: research.researchProductIds,
        createdAt: new Date().toISOString(),
      });
    }
    await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
      status: 'completed',
      progress: 100,
      finishedAt: new Date().toISOString(),
      message: `已保存 ${products.length} 份文字成品。`,
      outputPath: outputRoot,
      productIds: products.map((entry) => entry.id),
      codexThreadId: handle.codexThreadId,
    }, products);
    return { products, outputPath: outputRoot, codexThreadId: handle.codexThreadId };
  }

  async runImageGenerationTask(job, unit, workspace, item, isCurrent, refinement = false) {
    const selectionRefinement = refinement && isUserIntentWorkspace(workspace);
    invariant(selectionRefinement || workspace.skillRoot, `原子技能没有真实目录，图片任务已停止：${workspace.title}`);
    const generationContext = selectionRefinement ? null : await this.resolveSkillGenerationContext(workspace.skillRoot);
    if (generationContext?.skipped) {
      await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
        status: 'skipped',
        progress: 100,
        finishedAt: new Date().toISOString(),
        message: '技能没有图片生成范式/规范，也没有 SKILL.md，已按规则跳过。',
        contextDecision: generationContext.reason,
      });
      return { skipped: true, reason: generationContext.reason };
    }
    const revision = Math.max(1, Number(item.revision) || 1);
    const selectionRoot = selectionRefinement ? selectionOutputRoot(unit, job.intentId) : '';
    const attemptHash = selectionRefinement ? sha256(item.id).slice(0, 24) : '';
    const outputRoot = selectionRefinement ? path.join(selectionRoot, '图片修改', attemptHash) : path.join(
      unit.unitRoot,
      '素材',
      '界面装饰素材',
      safePathSegment(workspace.skillId),
      `revision-${unit.revision}`,
      refinement ? '图片微调' : '图片生成',
    );
    await fsp.mkdir(outputRoot, { recursive: true });
    let sourceProduct = null;
    if (refinement) {
      sourceProduct = (workspace.products || []).find((entry) => entry.id === item.sourceProductId && entry.type === 'image');
      invariant(sourceProduct, `找不到需要微调的原图片：${item.sourceProductId}`);
      await validateGeneratedImage(sourceProduct.path, selectionRoot || path.join(unit.unitRoot, '素材'));
    }
    const imageRuntimeRoots = generationContext?.sourceMode === 'image_generation_paradigm'
      ? [unit.unitRoot, generationContext.contextRoot].filter(Boolean)
      : [unit.unitRoot];
    const handle = await this.createIndependentTask(job, unit, workspace, item, {
      sandboxMode: 'workspace-write',
      networkAccess: true,
      runtimeWorkspaceRoots: imageRuntimeRoots,
      writableRoots: [outputRoot],
      developerInstructions: [
        '必须使用图片生成能力生成或编辑真实位图，并把文件保存到指定 Unit 素材目录。',
        '不能用脚本画占位图，不能复制已有图片冒充生成结果，不能只返回提示词。',
        generationContext ? `技能上下文模式：${generationContext.sourceMode}。` : '',
        selectionRefinement ? '使用指定原图作为参考，按用户本次的修改提示生成新图。'
          : generationContext.sourceMode === 'image_generation_paradigm'
            ? '图片任务只能读取解析器列出的图片生成范式/规范目录内容，禁止读取该技能其他文件。'
            : '技能没有图片生成范式/规范；图片任务只能读取解析器返回的 SKILL.md，禁止读取该技能其他文件。',
      ].filter(Boolean).join('\n'),
    });
    await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
      codexThreadId: handle.codexThreadId,
      contextMode: generationContext?.sourceMode || 'selection_image_refinement',
      contextSourcePaths: generationContext?.sources.map((entry) => entry.sourcePath) || [],
      message: refinement ? '正在独立微调图片，新版本不会覆盖原图。' : '正在按技能图片范式生成真实图片。',
      progress: 15,
    });
    const narration = selectionRefinement ? firstString(item.sourceText) : unit.narration || await fsp.readFile(path.join(unit.unitRoot, '口播文稿.md'), 'utf8');
    const declaredSlots = generationContext ? declaredImageSlots(generationContext) : [];
    const refinementTargetPath = refinement
      ? path.join(outputRoot, `${safePathSegment(item.id)}-r${revision}.png`)
      : '';
    const sourceList = generationContext?.sourceMode === 'image_generation_paradigm'
      ? generationContext.sources.map((source) => `- ${source.mediaType}：${source.sourcePath}`).join('\n')
      : (generationContext?.sources || []).map((source) => [
          `--- ${source.relativePath} ---`,
          source.content || '',
          `--- /${source.relativePath} ---`,
        ].join('\n')).join('\n');
    const imageGenerationEvidence = [];
    const response = await this.runTrackedTurn(job, handle, {
      input: [
        refinement
          ? '请微调下面指定的原图片。必须只生成一个新文件，绝不能覆盖原图。'
          : '请完整阅读图片生成范式/规范，先判断当前 Unit 实际需要哪些独立图片槽，再为每个需要 AI 生图的槽生成一张真实图片。',
        refinement ? `用户微调要求：${item.instruction}` : '',
        refinement ? `原图片：${sourceProduct.path}` : '',
        selectionRefinement && item.originalInstruction ? `原始生图需求：${item.originalInstruction}` : '',
        refinement ? `目标文件：${refinementTargetPath}` : `目标目录：${outputRoot}`,
        refinement ? `原位置标签：${JSON.stringify(sourceProduct?.locationTag || {}, null, 2)}` : '',
        !refinement && declaredSlots.length ? `规范中出现的候选槽位：${declaredSlots.join('、')}` : '',
        !refinement ? [
          '不要把一个 visualPart 粗暴等同于一张图片；图片数量和槽位必须以规范本身为准。',
          '互斥备选槽只能选择当前文稿适合的一项；要求真实来源、用户照片、网页截图或禁止 AI 生图的槽不能生成。',
          '程序绘制的文字、卡片、边框、图表和装饰不属于图片输出。',
          'outputs 必须逐张返回：generatedSourcePath 填图片生成工具真实返回的源图绝对路径，outputPath 填复制或后处理后进入目标目录的最终绝对路径。',
          '不要猜测 imageGeneration itemId；程序会从 App Server 完成事件中按 generatedSourcePath 反查。',
        ].join('\n') : '',
        '',
        selectionRefinement ? '===== 原图关联的选区原文 =====' : '===== 当前 Unit 原文 =====',
        narration,
        generationContext ? '===== 唯一允许读取的技能上下文文件 =====' : '',
        sourceList,
        '',
        '使用图片生成工具完成后，返回每张源图路径和最终成品路径；不能只写计划或提示词。',
      ].filter(Boolean).join('\n'),
      outputSchema: IMAGE_GENERATION_SCHEMA,
      sandboxMode: 'workspace-write',
      runtimeWorkspaceRoots: imageRuntimeRoots,
      networkAccess: true,
      writableRoots: [outputRoot],
      timeout: 2 * 60 * 60_000,
      onProgress: (phase, message, detail = {}) => {
        if (phase === 'codex_image_generation' && detail.eventMethod === 'item/completed') {
          imageGenerationEvidence.push({
            savedPath: firstString(detail.item?.savedPath),
            itemId: firstString(detail.item?.id),
            status: firstString(detail.item?.status, 'completed'),
          });
        }
        this.updateWorkspaceItem(job, workspace.skillId, item.id, {
          status: 'running', message: firstString(message, refinement ? '正在微调图片。' : '正在生成图片。'), progress: 60, progressDetail: detail,
        }).catch(() => {});
      },
    });
    invariant(isCurrent(), '图片任务完成时 Unit 已有新修订，结果未写入。');
    const parsed = parseStructuredContent(response, refinement ? '图片微调任务' : '图片生成任务');
    invariant(Array.isArray(parsed.outputs), '图片任务没有返回 outputs 数组。');
    if (!refinement && parsed.outputs.length === 0) {
      invariant(
        imageGenerationEvidence.length === 0,
        `图片任务没有提交 outputs，却存在 ${imageGenerationEvidence.length} 个未引用的 imageGeneration 完成事件。`,
      );
      await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
        status: 'skipped',
        progress: 100,
        finishedAt: new Date().toISOString(),
        message: firstString(parsed.summary, '规范要求使用真实来源或用户素材，当前没有允许 AI 生成的图片槽。'),
        codexThreadId: handle.codexThreadId,
      });
      return { skipped: true, reason: firstString(parsed.summary, 'NO_AI_GENERATABLE_IMAGE_SLOT') };
    }
    invariant(parsed.outputs.length > 0, '图片任务没有返回任何真实图片输出。');
    if (refinement) invariant(parsed.outputs.length === 1, '一次图片微调只能生成一个新版本。');
    const lineageValidation = await validateImageGenerationLineage(parsed.outputs, [
      ...imageGenerationEvidence,
      ...(response.generatedImages || []).map((image) => ({ itemId: image.id, savedPath: image.savedPath, status: image.status })),
    ]);
    const imageLineages = lineageValidation.lineages;
    const unusedImageGenerationEvidence = lineageValidation.unusedEvidence;
    const seenSlots = new Set();
    const seenPaths = new Set();
    const visualParts = Array.isArray(item.visualParts) && item.visualParts.length
      ? item.visualParts
      : [{ title: workspace.title, reason: '' }];
    const products = [];
    for (let index = 0; index < parsed.outputs.length; index += 1) {
      const output = parsed.outputs[index] || {};
      const rawSlotId = firstString(output.slotId, refinement ? sourceProduct?.locationTag?.imageSlotId : '', `VISUAL-${String(index + 1).padStart(2, '0')}`);
      const slotMatch = rawSlotId.match(/^IMG[-_ ]?0*(\d{1,3})$/iu);
      const slotId = slotMatch ? `IMG-${String(Number(slotMatch[1])).padStart(2, '0')}` : safePathSegment(rawSlotId).toUpperCase();
      invariant(!seenSlots.has(slotId), `图片任务重复返回槽位：${slotId}`);
      if (!refinement && declaredSlots.length) invariant(declaredSlots.includes(slotId), `图片任务返回了规范中不存在的槽位：${slotId}`);
      seenSlots.add(slotId);
      const returnedPath = firstString(output.outputPath).replace(/^['"`]|['"`]$/g, '');
      invariant(returnedPath, `图片槽位 ${slotId} 没有返回真实保存路径。`);
      const candidatePath = path.isAbsolute(returnedPath) ? returnedPath : path.resolve(outputRoot, returnedPath);
      const image = await validateGeneratedImage(candidatePath, outputRoot);
      const pathKey = process.platform === 'win32' ? image.path.toLowerCase() : image.path;
      invariant(!seenPaths.has(pathKey), `多个图片槽位不能共用同一个输出文件：${image.path}`);
      seenPaths.add(pathKey);
      const sourceLineage = imageLineages[index];
      const generationLineage = {
        generationItemId: sourceLineage.generationItemId,
        generatedSourcePath: sourceLineage.generatedSourcePath,
        generatedSourceSize: sourceLineage.generatedSourceSize,
        generatedSourceExtension: sourceLineage.generatedSourceExtension,
        finalOutputPath: image.path,
      };
      const generationEvidence = {
        itemId: generationLineage.generationItemId,
        savedPath: generationLineage.generatedSourcePath,
        status: 'completed',
      };
      const productId = selectionRefinement ? `selection-image-${attemptHash}` : refinement
        ? `${safePathSegment(item.sourceProductId, 'image')}-r${revision}`
        : `image-${safePathSegment(item.id)}-${safePathSegment(slotId)}-r${revision}`;
      const visualPart = visualParts[Math.min(index, visualParts.length - 1)];
      const baseLocationTag = refinement
        ? sourceProduct.locationTag
        : buildLocationTag(unit, workspace, visualPart, index, parsed.outputs.length);
      const locationTag = selectionRefinement ? { ...baseLocationTag } : {
        ...baseLocationTag,
        skillId: workspace.skillId,
        imageSlotId: refinement ? firstString(sourceProduct.locationTag?.imageSlotId, slotId) : slotId,
        slotId: `${unit.id}:${workspace.skillId}:${refinement ? firstString(sourceProduct.locationTag?.imageSlotId, slotId) : slotId}`,
        usage: firstString(output.usage, baseLocationTag?.usage, `供 ${workspace.title} 使用。`),
      };
      const metadataPath = `${image.path}.位置标签.json`;
      const product = {
        id: productId,
        type: 'image',
        title: firstString(output.title, `${workspace.title} · ${slotId}`),
        path: image.path,
        metadataPath,
        size: image.size,
        extension: image.extension,
        usage: locationTag.usage,
        locationTag,
        revision,
        parentProductId: refinement ? item.sourceProductId : '',
        instruction: refinement ? item.instruction : '',
        ...(selectionRefinement ? { intentId: job.intentId, intentVersionHash: job.intentVersionHash } : {}),
        generationItemId: generationLineage.generationItemId,
        generatedSourcePath: generationLineage.generatedSourcePath,
        generationLineage,
        imageGenerationEvidence: generationEvidence,
        unusedImageGenerationEvidence,
        createdAt: new Date().toISOString(),
        codexThreadId: handle.codexThreadId,
      };
      await atomicWriteJson(metadataPath, {
        schemaVersion: 1,
        unitId: unit.id,
        unitRevision: unit.revision,
        skillId: workspace.skillId,
        taskId: item.id,
        productId,
        imagePath: image.path,
        revision,
        parentProductId: product.parentProductId,
        locationTag,
        ...(generationContext ? { generationContext: {
          sourceMode: generationContext.sourceMode,
          contextRoot: generationContext.contextRoot,
          sourcePaths: generationContext.sources.map((entry) => entry.sourcePath),
        } } : { intentId: job.intentId, intentVersionHash: job.intentVersionHash }),
        generationLineage,
        imageGenerationEvidence: generationEvidence,
        unusedImageGenerationEvidence,
        model: {
          codexThreadId: handle.codexThreadId,
          codexTurnId: response.turnId || '',
          modelId: response.modelId || handle.modelId || '',
        },
        createdAt: product.createdAt,
      });
      products.push(product);
    }
    await this.updateWorkspaceItem(job, workspace.skillId, item.id, {
      status: 'completed',
      progress: 100,
      finishedAt: new Date().toISOString(),
      message: refinement ? `图片微调已完成，已保留原图并生成第 ${revision} 版。` : `已按技能规范生成 ${products.length} 张真实图片，并逐张写入未来时间线位置。`,
      outputPath: products[0].path,
      outputPaths: products.map((product) => product.path),
      productIds: products.map((product) => product.id),
      unusedImageGenerationEvidence,
      codexThreadId: handle.codexThreadId,
    }, products);
    if (selectionRefinement) await this.syncSelectionProductCanvas(job, unit);
    return {
      product: products[0],
      products,
      outputPath: products[0].path,
      outputPaths: products.map((product) => product.path),
      codexThreadId: handle.codexThreadId,
    };
  }

  async runSkillWorkspaceTasks(job) {
    const outcomes = [];
    while (true) {
      const { unit } = await this.assertCurrent(job);
      const ready = [];
      const blocked = [];
      for (const workspace of unit.preparation?.skillWorkspaces || []) {
        const itemById = new Map((workspace.workItems || []).map((entry) => [entry.id, entry]));
        for (const item of workspace.workItems || []) {
          if (item.status !== 'queued') continue;
          const dependencyIds = Array.isArray(item.dependsOn) ? item.dependsOn.filter(Boolean) : [];
          const dependencies = dependencyIds.map((dependencyId) => itemById.get(dependencyId));
          const missingDependency = dependencyIds.find((dependencyId, index) => !dependencies[index]);
          const failedDependency = dependencies.find((dependency) => ['failed', 'skipped'].includes(dependency?.status));
          if (missingDependency || failedDependency) {
            blocked.push({ workspace, item, reason: missingDependency
              ? `找不到依赖任务：${missingDependency}`
              : `依赖任务“${failedDependency.title}”没有成功完成。` });
          } else if (dependencies.every((dependency) => dependency.status === 'completed')) {
            ready.push({ workspace, item });
          }
        }
      }
      for (const entry of blocked) {
        const message = `${entry.reason} 为避免凭空生成内容，文本成品任务已停止。`;
        await this.updateWorkspaceItem(job, entry.workspace.skillId, entry.item.id, {
          status: 'failed',
          progress: 100,
          finishedAt: new Date().toISOString(),
          message,
          error: { message, code: 'TEXT_RESEARCH_DEPENDENCY_FAILED' },
        });
        outcomes.push({ status: 'failed', error: { message, code: 'TEXT_RESEARCH_DEPENDENCY_FAILED' } });
      }
      if (ready.length) {
        const handles = ready.map(({ workspace, item }) => this.taskRunner.enqueue({
          projectId: job.writerProjectId,
          unitId: job.unitId,
          unitRevision: job.unitRevision,
          taskId: `${item.id}:${job.runToken || `revision-${job.unitRevision}`}`,
          type: item.type,
          payload: { skillId: workspace.skillId, itemId: item.id },
          metadata: { skillId: workspace.skillId, itemId: item.id, workbenchProjectId: job.projectId || '', intentHash: job.intentHash || '' },
        }));
        outcomes.push(...await Promise.all(handles.map((handle) => handle.promise)));
        continue;
      }
      const refreshed = await this.assertCurrent(job);
      const unresolved = (refreshed.unit.preparation?.skillWorkspaces || []).flatMap((workspace) => (
        (workspace.workItems || [])
          .filter((item) => item.status === 'queued')
          .map((item) => ({ workspace, item }))
      ));
      if (!unresolved.length) break;
      for (const entry of unresolved) {
        const message = '任务依赖没有形成可执行顺序，已停止以避免使用未完成资料。';
        await this.updateWorkspaceItem(job, entry.workspace.skillId, entry.item.id, {
          status: 'failed',
          progress: 100,
          finishedAt: new Date().toISOString(),
          message,
          error: { message, code: 'WORKSPACE_DEPENDENCY_DEADLOCK' },
        });
        outcomes.push({ status: 'failed', error: { message, code: 'WORKSPACE_DEPENDENCY_DEADLOCK' } });
      }
    }
    const latest = await this.assertCurrent(job);
    return {
      outcomes,
      preparation: latest.unit.preparation || {},
      failed: outcomes.some((outcome) => outcome.status === 'failed')
        || (latest.unit.preparation?.skillWorkspaces || []).some((workspace) => workspace.status === 'failed'),
    };
  }

  async refineImageProduct(request = {}) {
    const writerProjectId = firstString(request.writerProjectId);
    const unitId = firstString(request.unitId);
    const skillId = firstString(request.skillId);
    const productId = firstString(request.productId);
    const instruction = firstString(request.instruction);
    invariant(writerProjectId && /^u\d{3}$/.test(unitId) && skillId && productId && instruction, '图片微调请求缺少必要字段。');
    const project = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId });
    const unit = project?.units.find((entry) => entry.id === unitId);
    invariant(unit, `找不到需要微调图片的 Unit：${unitId}`);
    const workspace = (unit.preparation?.skillWorkspaces || []).find((entry) => String(entry.skillId || entry.id) === skillId);
    invariant(workspace, `找不到原子技能工作区：${skillId}`);
    const product = (workspace.products || []).find((entry) => entry.id === productId && entry.type === 'image');
    invariant(product, `找不到图片成品：${productId}`);
    let selectionIntent;
    if (isUserIntentWorkspace(workspace)) {
      const intentId = firstString(product.intentId, product.locationTag?.intentId);
      const creativeIntentContext = await loadCreativeIntentContext(unit);
      selectionIntent = creativeIntentContext.store.intents.find((entry) => entry.intentId === intentId);
      invariant(selectionIntent?.status === 'confirmed', '原图关联的选区已失效，请先重新关联原文。');
    }
    await validateGeneratedImage(product.path, selectionIntent ? selectionOutputRoot(unit, selectionIntent.intentId) : path.join(unit.unitRoot, '素材'));
    let revision = 0;
    let taskId = '';
    let item = null;
    let resumeStatus = '';
    let resumePhase = '';
    let refinementBatchId = '';
    const job = {
      writerProjectId,
      unitId,
      unitRevision: unit.revision,
      intentHash: unit.creativeIntentHash,
      intentId: selectionIntent?.intentId,
      intentVersionHash: selectionIntent ? creativeIntentExecutionHash(selectionIntent) : '',
      projectId: project.projectId,
    };
    await this.mutatePreparation(job, (current) => {
      const currentWorkspace = (current.skillWorkspaces || []).find((entry) => String(entry.skillId || entry.id) === skillId);
      invariant(currentWorkspace, `找不到原子技能工作区：${skillId}`);
      const currentProduct = (currentWorkspace.products || []).find((entry) => entry.id === productId && entry.type === 'image');
      invariant(currentProduct, `找不到图片成品：${productId}`);
      if (request.retryTaskId) {
        const workItems = currentWorkspace.workItems || [];
        const original = workItems.find((entry) => entry.id === request.retryTaskId && entry.refinement === true && entry.sourceProductId === productId);
        invariant(canRetryWorkItem(original) && !workItems.some((entry) => entry.retryOfTaskId === original.id), '这条图片修改任务已重试或已结束，请刷新任务列表。');
      }
      const revisions = [
        ...(currentWorkspace.products || [])
          .filter((entry) => entry.type === 'image' && (entry.id === productId || entry.parentProductId === productId || entry.parentProductId === currentProduct.parentProductId))
          .map((entry) => Math.max(1, Number(entry.revision) || 1)),
        ...(currentWorkspace.workItems || [])
          .filter((entry) => entry.refinement === true && entry.sourceProductId === productId)
          .map((entry) => Math.max(1, Number(entry.revision) || 1)),
      ];
      revision = Math.max(Number(currentProduct.revision) || 1, ...revisions) + 1;
      taskId = `${selectionIntent ? sha256(productId).slice(0, 24) : safePathSegment(productId)}-refinement-r${revision}-${Date.now()}-${this.sequence}`;
      const activeBatchId = firstString(current.activeRefinementBatchId);
      const hasActiveBatch = Boolean(activeBatchId) && (current.skillWorkspaces || [])
        .flatMap((entry) => entry.workItems || [])
        .some((entry) => entry.refinement === true
          && entry.refinementBatchId === activeBatchId
          && ['queued', 'running'].includes(entry.status));
      refinementBatchId = hasActiveBatch
        ? activeBatchId
        : `refinement-batch-${Date.now()}-${this.sequence}`;
      const previousStatus = normalizeStatus(current.status);
      resumeStatus = hasActiveBatch
        ? firstString(current.preRefinementStatus, 'prepared')
        : previousStatus === 'failed' && current.lastStableRefinementStatus
          ? firstString(current.lastStableRefinementStatus, 'prepared')
          : previousStatus && !['queued', 'running', 'rendering', 'waiting_codex'].includes(previousStatus)
            ? previousStatus
            : 'prepared';
      resumePhase = hasActiveBatch
        ? firstString(current.preRefinementPhase, resumeStatus === 'ready' ? 'completed' : resumeStatus)
        : previousStatus === 'failed' && current.lastStableRefinementPhase
          ? firstString(current.lastStableRefinementPhase, resumeStatus === 'ready' ? 'completed' : resumeStatus)
          : firstString(current.phase, resumeStatus === 'ready' ? 'completed' : resumeStatus);
      item = workItem(taskId, 'image_generation', `微调图片 · 第 ${revision} 版`, 'queued', '新的独立图片子任务已排队，原图会保留。', {
        skillId,
        sourceProductId: productId,
        instruction,
        revision,
        locationTag: currentProduct.locationTag,
        resumeStatus,
        resumePhase,
        refinement: true,
        refinementBatchId,
        ...(request.retryTaskId ? { retryOfTaskId: request.retryTaskId } : {}),
        ...(selectionIntent ? {
          intentId: job.intentId,
          intentVersionHash: job.intentVersionHash,
          sourceText: selectionIntent.sourceText,
          originalInstruction: selectionIntent.instruction,
        } : {}),
        progress: 0,
      });
      return {
        skillWorkspaces: (current.skillWorkspaces || []).map((entry) => {
        if (String(entry.skillId || entry.id) !== skillId) return entry;
        const next = { ...entry, workItems: [...(entry.workItems || []), item] };
        next.status = workspaceStatus(next);
        next.message = '图片微调任务已进入工作区。';
        return next;
        }),
        status: 'running',
        phase: 'preparing_assets',
        message: '图片微调任务已进入独立 Codex 子代理。',
        activeRefinementBatchId: refinementBatchId,
        preRefinementStatus: resumeStatus,
        preRefinementPhase: resumePhase,
      };
    });
    invariant(item && taskId && revision > 0 && refinementBatchId, '图片微调任务分配失败。');
    job.runToken = `refinement-${taskId}`;
    this.taskRunner.setLatestRevision({ projectId: writerProjectId, unitId, unitRevision: unit.revision });
    const handle = this.taskRunner.enqueue({
      projectId: writerProjectId,
      unitId,
      unitRevision: unit.revision,
      taskId,
      type: 'refinement',
      payload: {
        skillId,
        itemId: taskId,
        sourceProductId: productId,
        instruction,
        revision,
        locationTag: product.locationTag,
        resumeStatus,
        resumePhase,
        refinement: true,
        refinementBatchId,
      },
      metadata: {
        skillId, itemId: taskId, workbenchProjectId: project.projectId, intentHash: unit.creativeIntentHash || '',
        intentId: job.intentId, intentVersionHash: job.intentVersionHash, useProviderDefaults: Boolean(selectionIntent || request.retryTaskId),
      },
    });
    handle.promise.catch(() => {});
    return {
      ok: true,
      queued: true,
      status: 'queued',
      taskId,
      unitId,
      skillId,
      productId,
      message: '图片微调任务已进入后台；新版本不会覆盖原图。',
    };
  }

  async process(job) {
    let { project, unit } = await this.assertCurrent(job);
    const expectedHash = unit.textHash;
    const expectedIntentHash = unit.creativeIntentHash;
    let expectedCanvasSha256 = unit.collaborationCanvasSha256;
    await this.update(job, {
      status: 'running',
      phase: 'reading_canvas',
      message: '正在读取 Canvas、用户选区想法和它们各自链接的规则。',
      tasks: [taskItem('semantic', 'analysis', '理解这个单元', 'running', '正在读取完整 Canvas 动画知识与用户确认方向。')],
      fullPreparationReady: false,
    });
    const [canvasKnowledge, creativeIntentContext] = await Promise.all([
      this.loadCanvasKnowledge(this.workspaceRoot),
      loadCreativeIntentContext(unit),
    ]);
    ({ project, unit } = await this.assertCurrent(job, expectedHash, expectedIntentHash, expectedCanvasSha256));

    const intentMaterialState = creativeIntentMaterialState(project, unit, creativeIntentContext);
    const intentMaterialTasks = materialTasks(intentMaterialState);
    if (intentMaterialState.waitingCount > 0) {
      await this.update(job, {
        status: 'waiting_materials',
        phase: 'waiting_materials',
        message: `用户已经指定了自己的画面，但还有 ${intentMaterialState.waitingCount} 份对应视频尚未拖入。`,
        tasks: [taskItem('semantic', 'analysis', '理解这个单元', 'completed', '用户选区方向已读取；等待真实素材后再选择技能。'), ...intentMaterialTasks],
        materialRequirements: intentMaterialState,
        creativeIntent: {
          intentHash: creativeIntentContext.intentHash,
          intentPath: creativeIntentContext.intentPath,
          rulePath: creativeIntentContext.rulePath,
          count: creativeIntentContext.store.intents.length,
        },
        materialRequirementsStatus: 'waiting',
      });
      return;
    }
    if (wholeUnitProvidedVideo(creativeIntentContext)) {
      const providedVideoCanvas = await syncCreativeIntentsToCanvas({
        workspaceRoot: this.workspaceRoot,
        projectId: project.projectId,
        unit,
        store: creativeIntentContext.store,
      });
      expectedCanvasSha256 = providedVideoCanvas.canvasSha256;
      job.canvasSha256 = expectedCanvasSha256;
      await this.update(job, {
        status: 'prepared',
        phase: 'prepared',
        message: '整个 Unit 已确认为使用我的视频：未创建动画、搜索、生图或原子技能任务。',
        tasks: [taskItem('semantic', 'analysis', '理解这个单元', 'completed', '用户明确要求整段使用自有视频，程序已执行零生成短路。'), ...intentMaterialTasks],
        selectedSkills: [],
        selectedSkill: '使用我的视频（零生成）',
        skillWorkspaces: [],
        materialRequirements: intentMaterialState,
        creativeIntent: {
          intentHash: creativeIntentContext.intentHash,
          intentPath: creativeIntentContext.intentPath,
          rulePath: creativeIntentContext.rulePath,
          count: creativeIntentContext.store.intents.length,
        },
        animationForm: 'provided_video',
        animationGuideStatus: 'not_required',
        materialRequirementsStatus: 'ready',
        fullPreparationReady: true,
        collaborationCanvas: {
          path: providedVideoCanvas.canvasPath,
          indexPath: providedVideoCanvas.indexPath,
          canvasSha256: providedVideoCanvas.canvasSha256,
          nodeCount: providedVideoCanvas.nodeCount,
          edgeCount: providedVideoCanvas.edgeCount,
        },
      });
      return;
    }

    const requestModel = (request) => this.requestModel(job, unit, request);
    const grammarResult = await this.runGrammarAnalysis({
      workspaceRoot: this.workspaceRoot,
      projectId: project.projectId,
      unitIds: [unit.id],
      requestModel,
      supplementalKnowledge: { sources: [...canvasKnowledge.sources, ...creativeIntentContext.sources] },
      onProgress: (phase, message, details = {}) => {
        const view = phaseView(phase, message);
        this.update(job, {
          status: 'running',
          phase,
          currentTitle: view.title,
          message: view.message,
          progressDetail: details,
          tasks: mergeTask(unit.preparation?.tasks, taskItem('semantic', 'analysis', '理解这个单元', phase === 'branch_routing' ? 'completed' : 'running', view.message)),
        }).catch(() => {});
      },
    });
    ({ project, unit } = await this.assertCurrent(job, expectedHash, expectedIntentHash, expectedCanvasSha256));
    const analysisPath = path.join(unit.unitRoot, '词性与语法动画化分析.md');
    const branchPath = path.join(unit.unitRoot, '原子化技能分支路径.md');
    const [analysisMarkdown, branchMarkdown] = await Promise.all([
      fsp.readFile(analysisPath, 'utf8'),
      fsp.readFile(branchPath, 'utf8'),
    ]);
    let tasks = [
      taskItem('semantic', 'analysis', '理解这个单元', 'completed', '中文语法、画面主体、动作、状态与上下文已经分析完成。', { outputPath: analysisPath }),
      taskItem('routing', 'routing', '匹配动画路线', 'completed', '每个视觉小部分已经进入下游工作台可识别的最末端分支。', { outputPath: branchPath }),
    ];
    await this.update(job, {
      status: 'running',
      phase: 'preflight',
      message: '正在读取候选原子技能的真实规则，并检查素材需求。',
      tasks,
      grammarAnalysis: {
        analysisPath,
        branchPath,
        canvasPath: canvasKnowledge.canvasPath,
        canvasNodeCount: canvasKnowledge.nodeCount,
        canvasEdgeCount: canvasKnowledge.edgeCount,
        supplementalKnowledge: grammarResult.supplementalKnowledge || null,
      },
      creativeIntent: {
        intentHash: creativeIntentContext.intentHash,
        intentPath: creativeIntentContext.intentPath,
        rulePath: creativeIntentContext.rulePath,
        count: creativeIntentContext.store.intents.length,
      },
      animationGuideStatus: 'ready',
    });

    const preflight = await this.runUnitRender({
      workspaceRoot: this.workspaceRoot,
      projectId: project.projectId,
      unitId: unit.id,
      requestModel,
      userCreativeIntent: creativeIntentContext,
      preflightOnly: true,
      threadId: firstString(unit.preparation?.codexThreadId),
      onThreadBound: (threadId) => this.update(job, { codexThreadId: threadId }),
      onProgress: (phase, message, details = {}) => {
        const view = phaseView(phase, message);
        this.update(job, { status: 'running', phase, currentTitle: view.title, message: view.message, progressDetail: details }).catch(() => {});
      },
    });
    ({ project, unit } = await this.assertCurrent(job, expectedHash, expectedIntentHash, expectedCanvasSha256));
    const catalog = await this.discoverAtomicSkills(this.workspaceRoot);
    let planData = preflight.planData;
    if (!planData && preflight.planPath) planData = parseExistingPlan(await fsp.readFile(preflight.planPath, 'utf8'));
    const planMarkdown = preflight.planPath
      ? await fsp.readFile(preflight.planPath, 'utf8').catch(() => '')
      : `${JSON.stringify(planData || {}, null, 2)}\n`;
    const canvasResult = await ensureWriterUnitCanvas({
      workspaceRoot: this.workspaceRoot,
      projectId: project.projectId,
      unit,
      analysisMarkdown,
      routingMarkdown: branchMarkdown,
      planMarkdown,
      binding: preflight.binding,
      materialState: preflight.materialState,
    });
    const canvasWithIntents = await syncCreativeIntentsToCanvas({
      workspaceRoot: this.workspaceRoot,
      projectId: project.projectId,
      unit,
      store: creativeIntentContext.store,
    });
    expectedCanvasSha256 = canvasWithIntents.canvasSha256 || canvasResult.canvasSha256;
    job.canvasSha256 = expectedCanvasSha256;
    ({ project, unit } = await this.assertCurrent(job, expectedHash, expectedIntentHash, expectedCanvasSha256));
    let skills = await inspectSkillDispositions(planTasks(planData, catalog));
    skills = attachCreativeIntentOwnership(skills, preflight.binding, creativeIntentContext, unit);
    tasks = [...tasks, ...skills, ...materialTasks(preflight.materialState)];
    const narration = unit.narration || await fsp.readFile(path.join(unit.unitRoot, '口播文稿.md'), 'utf8');
    const providedVideoGroups = providedVideoOnlyGroupIds(preflight.binding);
    const skillWorkspaces = await buildSkillWorkspaces({
      unit: { ...unit, narration },
      skills,
      analysisMarkdown,
      branchMarkdown,
      providedVideoOnlyGroups: providedVideoGroups,
      resolveGenerationContext: this.resolveSkillGenerationContext,
    });
    await this.update(job, {
      status: 'running',
      phase: 'preparing_assets',
      message: skillWorkspaces.some((workspace) => workspace.workItems.length)
        ? '已按原子技能建立工作区，网页搜索、图片生成和文本生成正在独立并行处理。'
        : '技能选择已完成；当前不需要额外的网页搜索、图片生成或文本生成。',
      tasks,
      skillWorkspaces,
      selectedSkills: skills,
      selectedSkill: skills.map((entry) => entry.title).join(' + '),
      materialRequirements: preflight.materialState,
      collaborationCanvas: {
        path: canvasWithIntents.canvasPath,
        indexPath: canvasWithIntents.indexPath,
        canvasSha256: expectedCanvasSha256,
        nodeCount: canvasWithIntents.nodeCount,
        edgeCount: canvasWithIntents.edgeCount,
      },
      fullPreparationReady: false,
    });
    const workspaceResult = await this.runSkillWorkspaceTasks(job);
    const workspaceProducts = (workspaceResult.preparation.skillWorkspaces || []).flatMap((workspace) => workspace.products || []);
    if (workspaceProducts.length) {
      const productCanvas = await syncWriterCanvasProducts({
        workspaceRoot: this.workspaceRoot,
        unit,
        products: workspaceProducts,
        renderJobId: `writer-preparation-r${String(unit.revision).padStart(3, '0')}`,
      });
      if (productCanvas.canvasSha256) {
        expectedCanvasSha256 = productCanvas.canvasSha256;
        job.canvasSha256 = expectedCanvasSha256;
      }
    }
    const researchProducts = (workspaceResult.preparation.skillWorkspaces || [])
      .flatMap((workspace) => workspace.products || [])
      .filter((product) => product.type === 'research');
    const research = researchProducts.length ? { sources: researchProducts, preparedText: [] } : null;
    if (workspaceResult.failed) {
      await this.update(job, {
        status: 'failed',
        phase: 'failed',
        message: '至少一个网页搜索、图片生成或文本生成任务真实失败；未把缺失成品伪装成完成。',
        tasks,
        selectedSkills: skills,
        selectedSkill: skills.map((entry) => entry.title).join(' + '),
        materialRequirements: preflight.materialState,
        research,
        fullPreparationReady: false,
      });
      return;
    }

    if (preflight.status === 'waiting_materials') {
      await this.update(job, {
        status: 'waiting_materials',
        phase: 'waiting_materials',
        message: `已完成分析和技能选择；还有 ${preflight.materialState?.waitingCount || 0} 项真实素材需要你补充。`,
        tasks,
        selectedSkills: skills,
        materialRequirements: preflight.materialState,
        research,
        selectedSkill: skills.map((entry) => entry.title).join(' + '),
        materialRequirementsStatus: 'waiting',
        fullPreparationReady: false,
      });
      return;
    }
    if (preflight.status !== 'prepared') {
      const error = new Error(preflight.blockers?.[0]?.message || `技能预检未完成：${preflight.status}`);
      error.code = 'UNIT_PREFLIGHT_FAILED';
      throw error;
    }

    const approvalSkills = skills.filter((entry) => entry.requiresApproval);
    const primarySkills = skills.filter((entry) => entry.disposition !== 'helper_prepare_only');
    const mayRender = this.autoRender
      && primarySkills.length > 0
      && primarySkills.every((entry) => entry.disposition === 'direct_render')
      && approvalSkills.length === 0;
    if (!mayRender) {
      await this.update(job, {
        status: approvalSkills.length ? 'awaiting_user_approval' : 'prepared',
        phase: 'prepared',
        message: approvalSkills.length
          ? '技能规则要求先看预览并确认，后台已经停在安全的准备阶段。'
          : !this.autoRender
            ? '分析、原子技能、网页资料、文字、图片与素材预检已完成；本次明确停在渲染前。'
          : '分析、技能、资料和素材前置已经完成；当前组合不适合无人值守直接渲染。',
        tasks,
        selectedSkills: skills,
        materialRequirements: preflight.materialState,
        research,
        selectedSkill: skills.map((entry) => entry.title).join(' + '),
        materialRequirementsStatus: 'ready',
        fullPreparationReady: true,
      });
      return;
    }

    tasks = tasks.map((entry) => entry.type === 'skill' ? { ...entry, status: 'rendering', message: '正在按技能真实规则制作。' } : entry);
    await this.update(job, {
      status: 'rendering',
      phase: 'rendering',
      message: '素材已经齐备，正在按已选原子技能制作并验收候选视频。',
      tasks,
      selectedSkills: skills,
      materialRequirements: preflight.materialState,
      research,
    });
    const rendered = await this.runUnitRender({
      workspaceRoot: this.workspaceRoot,
      projectId: project.projectId,
      unitId: unit.id,
      requestModel,
      userCreativeIntent: creativeIntentContext,
      preflightOnly: false,
      threadId: firstString(unit.preparation?.codexThreadId),
      onThreadBound: (threadId) => this.update(job, { codexThreadId: threadId }),
      onProgress: (phase, message, details = {}) => {
        const view = phaseView(phase, message);
        this.update(job, { status: 'rendering', phase, currentTitle: view.title, message: view.message, progressDetail: details }).catch(() => {});
      },
    });
    await this.assertCurrent(job, expectedHash, expectedIntentHash, expectedCanvasSha256);
    const finalProject = await readWriterProject({ workspaceRoot: this.workspaceRoot, writerProjectId: job.writerProjectId });
    const finalUnit = finalProject.units.find((entry) => entry.id === unit.id);
    const completed = normalizeStatus(rendered.status) === 'completed';
    skills = skills.map((entry) => ({ ...entry, status: completed ? 'completed' : 'needs_attention', message: completed ? '已参与生成并通过本地检查。' : '制作未通过完整验收。' }));
    tasks = [...tasks.filter((entry) => entry.type !== 'skill'), ...skills];
    await this.update(job, {
      status: completed ? 'ready' : 'failed',
      phase: completed ? 'completed' : 'failed',
      message: completed
        ? `这个单元已经完成：${finalUnit.outputFiles.length} 个输出、${finalUnit.materialFiles.length} 个素材已进入口播时间线工作台。`
        : firstString(rendered.blockers?.[0]?.message, '候选视频没有通过完整媒体或画面验收。'),
      tasks,
      selectedSkills: skills,
      materialRequirements: rendered.materialState || preflight.materialState,
      renderResult: rendered,
      outputFiles: finalUnit.outputFiles,
      materialFiles: finalUnit.materialFiles,
      research,
      selectedSkill: skills.map((entry) => entry.title).join(' + '),
      animationForm: 'atomic_skill_composition',
      materialRequirementsStatus: 'ready',
      animationGuideStatus: 'ready',
      fullPreparationReady: completed,
    });
  }

  dispose() {
    this.disposed = true;
    this.queue.length = 0;
    this.queuedKeys.clear();
    this.activeJobs.clear();
    this.activeJobMetadata.clear();
    this.activeKey = '';
    this.taskHandles.clear();
    this.runningTurns.clear();
    this.cancelledJobs.clear();
    this.userCancelledJobs.clear();
    this.updateChains.clear();
    const disposing = this.taskRunner?.dispose?.();
    if (disposing && typeof disposing.catch === 'function') disposing.catch(() => {});
  }
}

module.exports = {
  AUTONOMOUS_EXECUTION_SCHEMA,
  IMAGE_GENERATION_SCHEMA,
  TEXT_GENERATION_SCHEMA,
  WEB_SEARCH_SCHEMA,
  WORK_ITEM_TYPES,
  RESEARCH_SCHEMA,
  WriterUnitOrchestrator,
  attachCreativeIntentOwnership,
  buildLocationTag,
  buildSkillWorkspaces,
  inspectSkillDispositions,
  materialTasks,
  phaseView,
  planTasks,
  providedVideoOnlyGroupIds,
  shouldResearch,
  shouldRunImageGeneration,
  shouldRunTextGeneration,
  shouldRunWebSearch,
  skillRequiresLongFormText,
  validateGeneratedImage,
  validateImageGenerationLineage,
  validateLongFormTextDocuments,
  validateResearchPayload,
  workspaceStatus,
};
