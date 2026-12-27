'use strict';

const path = require('node:path');

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function pathKey(value) {
  const resolved = path.resolve(String(value || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isInside(parentPath, childPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function articleReportPaths(preparationState, unitRoot, assetsRoot) {
  const textRoot = path.join(assetsRoot, '文本成品');
  const result = new Set();
  for (const workspace of preparationState?.skillWorkspaces || []) {
    for (const product of workspace?.products || []) {
      if (String(product?.type || '').toLowerCase() !== 'text') continue;
      if (String(product?.productKind || '').toLowerCase() !== 'article_report') continue;
      const rawPath = firstString(product.path, product.outputPath, product.filePath);
      if (!rawPath) continue;
      const resolved = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(unitRoot, rawPath);
      if (!isInside(textRoot, resolved) || resolved === path.resolve(textRoot)) continue;
      result.add(pathKey(resolved));
    }
  }
  return result;
}

function filterVisibleMaterialFiles(files, options = {}) {
  const unitRoot = path.resolve(options.unitRoot || '.');
  const assetsRoot = path.resolve(options.assetsRoot || path.join(unitRoot, '素材'));
  const allowedReports = articleReportPaths(options.preparationState, unitRoot, assetsRoot);
  return (Array.isArray(files) ? files : []).filter((file) => {
    const relativePath = String(file?.relativePath || '').replaceAll('\\', '/').replace(/^\/+/, '');
    const [topFolder = ''] = relativePath.split('/');
    const filename = path.basename(firstString(file?.path, file?.name, relativePath));

    // 网页研究与位置标签是后台依据，不是给用户挑选的画面素材。
    if (topFolder === '资料来源') return false;
    if (filename.endsWith('.位置标签.json')) return false;

    // “文本成品”目录只允许真正的完整文章/报表；旧分析碎片一律不进入“我的素材”。
    if (topFolder === '文本成品') {
      const resolved = path.isAbsolute(file?.path || '')
        ? path.resolve(file.path)
        : path.resolve(assetsRoot, relativePath);
      return allowedReports.has(pathKey(resolved));
    }
    return true;
  });
}

module.exports = {
  articleReportPaths,
  filterVisibleMaterialFiles,
  isInside,
};
