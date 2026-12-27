'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { ordinaryPath } = require('./atomic-artifacts.cjs');
const { atomicWriteJson } = require('./unit-render-harness.cjs');

function contentCount(text) {
  return (String(text || '').match(/[\p{L}\p{N}\p{S}\p{M}]/gu) || []).length;
}

function ownershipCueMap(alignment, narration, ownership) {
  const characters = Array.isArray(alignment?.characters) ? alignment.characters : [];
  if (!characters.length || String(alignment.text || '').trim() !== String(narration || '').trim()) return null;
  const spoken = narration.match(/[\p{L}\p{N}\p{S}\p{M}]/gu) || [];
  if (!Number.isFinite(alignment.startMs) || !Number.isFinite(alignment.endMs) || spoken.length !== characters.length) return null;
  if (characters.some((row, index) => row?.char !== spoken[index] || !Number.isFinite(row.startMs) || !Number.isFinite(row.endMs)
    || row.startMs < (characters[index - 1]?.startMs ?? alignment.startMs) || row.endMs < row.startMs || row.endMs > alignment.endMs)) return null;
  const spans = Array.isArray(ownership) ? ownership : [];
  if (!spans.length) return null;
  let total = 0;
  const cues = [];
  for (const segment of spans) {
    const start = Number(segment.start), end = Number(segment.end);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > narration.length) return null;
    const first = contentCount(narration.slice(0, start));
    const after = contentCount(narration.slice(0, end));
    if (after <= first || after > characters.length) return null;
    const startMs = first === 0 ? Number(alignment.startMs) : Number(characters[first].startMs);
    const endMs = after === characters.length ? Number(alignment.endMs) : Number(characters[after].startMs);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
    for (let index = first; index < after; index += 1) {
      const row = characters[index];
      const localMs = total + Number(row.startMs) - startMs;
      if (!Number.isFinite(localMs) || localMs < 0) return null;
      const localEndMs = total + Math.min(Number(row.endMs), endMs) - startMs;
      if (!Number.isFinite(localEndMs) || localEndMs < localMs) return null;
      cues.push({ index: index + 1, char: row.char, localMs: Math.round(localMs), localEndMs: Math.round(localEndMs), sourceMs: Number(row.startMs) });
    }
    total += endMs - startMs;
  }
  return { durationMs: total, cues };
}

function ownershipDurationMs(alignment, narration, ownership) {
  return ownershipCueMap(alignment, narration, ownership)?.durationMs ?? null;
}

async function readAlignment(root, file) {
  try {
    const stat = await ordinaryPath(root, file);
    if (!stat.isFile()) throw new Error('口播逐字对齐路径必须是普通文件。');
    return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  }
  catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function prepareNarrationTiming(job) {
  if (job?.kind !== 'unit-render-job') return null;
  const snapshot = path.join(job.projectRoot, '口播来源', '口播对齐.json');
  const frozen = await readAlignment(job.projectRoot, snapshot);
  const unitRoot = job.taskMetadata?.unitRoot;
  if (!frozen && !unitRoot) return null;
  const narration = (await fs.readFile(path.join(job.projectRoot, '完整单元文稿.md'), 'utf8')).trim();
  const ownership = job.taskMetadata?.owner?.ownership;
  const frozenMapping = ownershipCueMap(frozen, narration, ownership);
  if (frozenMapping) return { snapshot, mapping: frozenMapping };
  if (!unitRoot) return null;

  // The only live source for a task is the alignment of its own Unit.
  const relative = path.relative(unitRoot, job.projectRoot);
  if (!path.isAbsolute(unitRoot) || !relative.startsWith(`制作任务${path.sep}`)) {
    throw new Error('口播逐字对齐任务与所属单元目录不一致。');
  }
  const alignment = await readAlignment(unitRoot, path.join(unitRoot, '口播对齐.json'));
  const mapping = ownershipCueMap(alignment, narration, ownership);
  if (!mapping) return null;
  const folder = path.dirname(snapshot);
  await fs.mkdir(folder, { recursive: true });
  await ordinaryPath(job.projectRoot, folder);
  const { schemaVersion, text, startMs, endMs, characters } = alignment;
  await atomicWriteJson(snapshot, { schemaVersion, text, startMs, endMs, characters });
  return { snapshot, mapping };
}

async function narrationTimingInput(job) {
  if (job?.kind !== 'unit-render-job') return '';
  const timing = await prepareNarrationTiming(job);
  if (!timing) return '当前单元没有与本版文稿匹配的逐字时间。工作台会自动导入口播对齐数据。不要向用户索取 JSON，也不要估算或声称已逐字对齐。';
  return [
    `工作台已自动校验并提供逐字对齐快照：${timing.snapshot}。直接使用下方本任务时间表，无需用户复制文件。`,
    formatTimingInput(timing.mapping),
  ].join('\n');
}

function formatTimingInput(mapping) {
  return [
    `本任务口播逐字时间表。成片从 0ms 起，口播范围长 ${mapping.durationMs}ms。每行依次为原单元字序、字、出现毫秒、结束毫秒。`,
    ...mapping.cues.map(row => `${row.index}\t${row.char}\t${row.localMs}\t${row.localEndMs}`),
    '以此表安排元素入场。逐字动画在对应字开始时首次显示该字，保留停顿。图片、图标、强调、镜头切换逐项选择对应关键词和具体字序，第一次可见落在该字起点对应的首个可显示帧。持续到词尾的效果可引用末字结束时刻。',
    '预检时说明关键元素和触发词。制作时将字序和毫秒值直接用于可编辑源工程的动画时间轴，保留素材原速与模板视觉风格。在制作记录中列出元素、触发字序、目标毫秒及实际帧，逐字组件可记录整张映射表。修改和验收时按相同锚点逐项核对。',
  ].join('\n');
}

module.exports = { ownershipDurationMs, ownershipCueMap, prepareNarrationTiming, narrationTimingInput, formatTimingInput };
