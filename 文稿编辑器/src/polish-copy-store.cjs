'use strict';

const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');

const COPIES_INDEX_REL = path.join('.writer', 'polish-copies.json');
const COPIES_EXPORT_DIR = '润色副本';

function safeStem(value, fallback = '润色副本') {
  const cleaned = String(value || '')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '－')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[. ]+$/gu, '')
    .slice(0, 48);
  return cleaned || fallback;
}

async function atomicWriteText(filePath, content) {
  const target = path.resolve(filePath);
  const temporary = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`,
  );
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(temporary, String(content), 'utf8');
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

async function atomicWriteJson(filePath, data) {
  await atomicWriteText(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function formatPolishCopyMarkdown(copy) {
  const lines = [
    `# ${copy.title}`,
    '',
    `- 生成时间：${copy.createdAt}`,
    copy.referenceNames?.length ? `- 参考模仿文稿：${copy.referenceNames.join('、')}` : '- 参考模仿文稿：内置百万博主黄金行文引擎',
    copy.instruction ? `- 润色要求：${copy.instruction}` : null,
    '',
    '---',
    '',
    '## 润色后完整文稿',
    '',
    String(copy.polishedText || '').trim(),
    '',
  ].filter((line) => line !== null);

  if (copy.restructureSummary) {
    lines.push('---', '', '## 结构重组与叙事优化说明', '', String(copy.restructureSummary).trim(), '');
  }

  if (Array.isArray(copy.borrowings) && copy.borrowings.length > 0) {
    lines.push('---', '', '## 参考文稿手法借鉴溯源', '');
    copy.borrowings.forEach((item, index) => {
      lines.push(`### ${index + 1}. 借鉴自《${item.name}》· ${item.section}`);
      if (item.quote) lines.push(`> ${String(item.quote).replace(/\n/g, '\n> ')}`);
      lines.push('', `- **迁移手法**：${item.technique || item.inspiration || ''}`);
      if (item.appliedTo) lines.push(`- **在本文的应用**：${item.appliedTo}`);
      lines.push('');
    });
  }

  if (Array.isArray(copy.expansionGuides) && copy.expansionGuides.length > 0) {
    lines.push('---', '', '## 写作拓展辅导（可补充方向与 AI 示范案例）', '');
    copy.expansionGuides.forEach((guide, index) => {
      lines.push(`### 拓展方向 ${index + 1}：${guide.title}`);
      if (guide.suggestedPosition) lines.push(`- **建议切入位置**：${guide.suggestedPosition}`);
      if (guide.whyExpand) lines.push(`- **为什么值得拓展**：${guide.whyExpand}`);
      if (guide.writingMethod) lines.push(`- **百万博主编写手法**：${guide.writingMethod}`);
      if (guide.referenceExcerpt?.sourceName) {
        lines.push(`- **百万博主原段示范（《${guide.referenceExcerpt.sourceName}》${guide.referenceExcerpt.sectionLabel ? ` · ${guide.referenceExcerpt.sectionLabel}` : ''}）**：`);
        if (guide.referenceExcerpt.quote) {
          lines.push('', `> ${String(guide.referenceExcerpt.quote).replace(/\n/g, '\n> ')}`, '');
        }
        if (guide.referenceExcerpt.techniqueNote) {
          lines.push(`  *手法拆解*：${guide.referenceExcerpt.techniqueNote}`);
        }
      }
      if (guide.aiImplementationExample) {
        lines.push('', '**AI 为本文量身写出的实现案例**：', '', guide.aiImplementationExample, '');
      }
    });
  }

  return `${lines.join('\n').trim()}\n`;
}

async function readPolishCopies(projectPath) {
  const file = path.join(path.resolve(projectPath), COPIES_INDEX_REL);
  try {
    const raw = await fsp.readFile(file, 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    return Array.isArray(parsed?.copies) ? parsed.copies : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function savePolishCopy(projectPath, payload = {}) {
  const root = path.resolve(projectPath);
  const polishedText = String(payload.polishedText || '').trim();
  if (!polishedText) throw new Error('润色副本正文不能为空。');

  const existing = await readPolishCopies(root);
  const id = `copy_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const referenceNames = Array.isArray(payload.referenceNames)
    ? payload.referenceNames.map((name) => String(name || '').trim()).filter(Boolean)
    : [];
  const sequence = existing.length + 1;
  const defaultTitle = referenceNames.length
    ? `润色副本 #${sequence} · 借鉴${referenceNames.slice(0, 2).join('、')}${referenceNames.length > 2 ? '等' : ''}`
    : `润色副本 #${sequence} · 百万博主结构润色`;
  const title = String(payload.title || '').trim() || defaultTitle;

  const fileName = `${String(sequence).padStart(2, '0')}_${safeStem(title)}_${id.slice(-6)}.md`;
  const exportDir = path.join(root, COPIES_EXPORT_DIR);
  const markdownFilePath = path.join(exportDir, fileName);

  const copy = {
    id,
    title,
    createdAt: now,
    updatedAt: now,
    originalText: String(payload.originalText || ''),
    polishedText,
    instruction: String(payload.instruction || '').trim(),
    referenceNames,
    headlineHookNote: String(payload.headlineHookNote || '').trim(),
    restructureSummary: String(payload.restructureSummary || '').trim(),
    paragraphAdjustments: Array.isArray(payload.paragraphAdjustments) ? payload.paragraphAdjustments : [],
    borrowings: Array.isArray(payload.borrowings) ? payload.borrowings : [],
    expansionGuides: Array.isArray(payload.expansionGuides) ? payload.expansionGuides : [],
    markdownFilePath,
  };

  await atomicWriteText(markdownFilePath, formatPolishCopyMarkdown(copy));
  const updated = [copy, ...existing];
  await atomicWriteJson(path.join(root, COPIES_INDEX_REL), {
    version: 1,
    updatedAt: now,
    copies: updated,
  });

  return { copy, copies: updated };
}

async function deletePolishCopy(projectPath, copyId) {
  const root = path.resolve(projectPath);
  const targetId = String(copyId || '').trim();
  const existing = await readPolishCopies(root);
  const target = existing.find((item) => item.id === targetId);
  if (!target) throw new Error(`找不到润色副本：${targetId}`);
  const remaining = existing.filter((item) => item.id !== targetId);
  if (target.markdownFilePath) {
    const resolvedMd = path.resolve(target.markdownFilePath);
    const exportDir = path.join(root, COPIES_EXPORT_DIR);
    if (resolvedMd.startsWith(exportDir)) {
      await fsp.rm(resolvedMd, { force: true }).catch(() => {});
    }
  }
  await atomicWriteJson(path.join(root, COPIES_INDEX_REL), {
    version: 1,
    updatedAt: new Date().toISOString(),
    copies: remaining,
  });
  return { deletedId: targetId, copies: remaining };
}

module.exports = {
  readPolishCopies,
  savePolishCopy,
  deletePolishCopy,
  formatPolishCopyMarkdown,
};
