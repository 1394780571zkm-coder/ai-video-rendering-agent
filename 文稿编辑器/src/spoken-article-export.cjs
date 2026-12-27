'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

function articleDirectory(workspaceRoot) {
  return path.join(path.resolve(workspaceRoot), '口播原稿');
}

function exportPayload(text, units) {
  const ranges = [];
  for (const unit of units || []) {
    const offset = Number(unit.sourceSpan?.start);
    if (!Number.isSafeInteger(offset)) continue;
    for (const intent of unit.creativeIntents || []) {
      if (intent.mode !== 'on_camera' || intent.status !== 'confirmed') continue;
      const start = offset + Number(intent.start);
      const end = offset + Number(intent.end);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > text.length) continue;
      if (text.slice(start, end) !== intent.sourceText) continue;
      ranges.push({ start, end, text: intent.sourceText });
    }
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  return {
    version: 1,
    offsetEncoding: 'utf-16',
    sha256: crypto.createHash('sha256').update(text, 'utf8').digest('hex'),
    onCameraRanges: ranges,
  };
}

async function replaceFile(target, contents) {
  const temporary = `${target}.${process.pid}.${crypto.randomBytes(5).toString('hex')}.tmp`;
  try {
    await fs.writeFile(temporary, contents, 'utf8');
    await fs.rename(temporary, target);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

async function exportSpokenArticle({ workspaceRoot, projectId, text, units }) {
  const directory = articleDirectory(workspaceRoot);
  await fs.mkdir(directory, { recursive: true });
  // Stable project IDs prevent same-title collisions and survive title edits.
  const safeId = String(projectId).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '') || '文稿';
  const articlePath = path.join(directory, `${safeId}.md`);
  const metadata = exportPayload(text, units);
  await replaceFile(articlePath, text);
  await replaceFile(`${articlePath}.reading.json`, `${JSON.stringify(metadata, null, 2)}\n`);
  return { articlePath, metadataPath: `${articlePath}.reading.json` };
}

module.exports = { articleDirectory, exportPayload, exportSpokenArticle };
