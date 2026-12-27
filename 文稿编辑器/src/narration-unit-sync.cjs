'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const BASELINE_FILE = '口播时间戳.json';
const spoken = text => (String(text ?? '').match(/[\p{L}\p{N}\p{S}\p{M}]/gu) || []);
const spokenText = text => spoken(text).join('');

async function readTiming(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function partitionNarration(baseline, blocks) {
  if (baseline?.schemaVersion !== 1 || !baseline.mediaPath || !Array.isArray(baseline.groups) ||
      !baseline.groups.length || !blocks.length) return null;
  const characters = [];
  const seams = new Map();
  for (const group of baseline.groups) {
    if (!Number.isFinite(group?.startMs) || !Number.isFinite(group.endMs) || group.endMs <= group.startMs ||
        !Array.isArray(group.characters) || !group.characters.length) return null;
    seams.set(characters.length, { leftEnd: seams.get(characters.length)?.leftEnd, rightStart: group.startMs });
    for (const row of group.characters) {
      if (!row || typeof row.char !== 'string' || [...row.char].length !== 1 ||
          !Number.isFinite(row.startMs) || !Number.isFinite(row.endMs) ||
          row.startMs < (characters.at(-1)?.startMs ?? 0) || row.endMs <= row.startMs) return null;
      characters.push(row);
    }
    seams.set(characters.length, { leftEnd: group.endMs });
  }
  const paragraphs = blocks.map(block => spoken(block.text));
  if (paragraphs.some(chars => !chars.length) ||
      paragraphs.flat().join('') !== characters.map(row => row.char).join('')) return null;

  let offset = 0;
  const result = [];
  for (const [index, chars] of paragraphs.entries()) {
    const next = offset + chars.length;
    const startMs = seams.get(offset)?.rightStart ?? characters[offset].startMs;
    const endMs = seams.get(next)?.leftEnd ?? characters[next].startMs;
    if (endMs <= startMs || (index > 0 && !seams.has(offset) && characters[offset - 1].startMs === startMs)) return null;
    result.push({ schemaVersion: 1, text: blocks[index].text, mediaPath: baseline.mediaPath,
      mediaType: baseline.mediaType, startMs, endMs, characters: characters.slice(offset, next) });
    offset = next;
  }
  return result;
}

async function readLegacyBaseline(oldUnits) {
  const active = oldUnits.filter(unit => !unit.pendingDeletion);
  const groups = await Promise.all(active.map(async unit => {
    const value = await readTiming(path.join(unit.unitRoot, '口播对齐.json'));
    if (!value?.mediaPath || spokenText(value.text) !== spokenText(unit.text)) return null;
    return { ...value, mediaPath: path.resolve(unit.unitRoot, value.mediaPath) };
  }));
  if (!groups.length || groups.some(value => !value) || new Set(groups.map(value => value.mediaPath)).size !== 1) return null;
  const [{ mediaPath, mediaType }] = groups;
  return { schemaVersion: 1, mediaPath, mediaType, groups };
}

// Read the original timecodes before moving Unit directories. Keep them available across later edits and undo.
async function prepareNarrationTiming({ projectRoot, baselinePath, oldUnits, blocks, narrationImport, importId, atomicWriteJson, isInside }) {
  let baseline;
  if (narrationImport) {
    baseline = { schemaVersion: 1, importId: narrationImport.id, mediaPath: narrationImport.mediaPath,
      mediaType: narrationImport.hasVideo ? 'video' : 'audio',
      groups: narrationImport.groups.map(({ startMs, endMs, characters }) => ({ startMs, endMs, characters })) };
  } else {
    const saved = await readTiming(baselinePath);
    if (typeof saved?.mediaPath === 'string' && saved.importId === (importId || '')) {
      baseline = { ...saved, mediaPath: path.resolve(projectRoot, saved.mediaPath) };
    } else {
      baseline = await readLegacyBaseline(oldUnits);
      if (baseline && !partitionNarration(baseline, oldUnits.filter(unit => !unit.pendingDeletion))) baseline = null;
    }
  }
  if (!baseline || baseline.mediaPath === projectRoot || !isInside(projectRoot, baseline.mediaPath)) return null;
  if (narrationImport || baseline.importId !== importId || !Object.hasOwn(baseline, 'importId')) {
    await atomicWriteJson(baselinePath, { ...baseline, importId: narrationImport?.id ?? importId ?? '',
      mediaPath: path.relative(projectRoot, baseline.mediaPath),
      groups: baseline.groups.map(({ startMs, endMs, characters }) => ({ startMs, endMs, characters })) });
  }
  return partitionNarration(baseline, blocks);
}

module.exports = { BASELINE_FILE, partitionNarration, prepareNarrationTiming };
