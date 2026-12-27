'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const { TextDecoder } = require('node:util');

const EXACT_PATTERN_DIRECTORY = '图片生成范式';
const PATTERN_DIRECTORY_ALIASES = Object.freeze([
  '图片生成规范',
  '图像生成规范',
  '图像生成范式',
  '生图范式',
  '图片生成模板',
  '图像生成模板',
  '生图模板',
  '图片生成提示词',
  '图像生成提示词',
  '生图提示词',
  'image-generation-patterns',
  'image-generation-pattern',
  'image-generation-templates',
  'image-generation-template',
  'image-generation-prompts',
  'image-generation-prompt',
]);

const TEXT_EXTENSIONS = new Set([
  '.md', '.txt', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.csv', '.tsv',
]);
const IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.svg', '.ico',
]);

const DEFAULT_LIMITS = Object.freeze({
  maxDepth: 6,
  maxFiles: 128,
  maxFileBytes: 8 * 1024 * 1024,
  maxTotalBytes: 32 * 1024 * 1024,
});

class SkillGenerationContextError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'SkillGenerationContextError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details) {
  throw new SkillGenerationContextError(code, message, details);
}

function normalizeSlashes(value) {
  return String(value).split(path.sep).join('/');
}

function isInside(parentPath, childPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return relative === '' || (
    relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative)
  );
}

function positiveInteger(value, fallback, name) {
  const result = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(result) || result < 0) {
    fail('INVALID_LIMIT', `${name} 必须是非负安全整数。`, { name, value });
  }
  return result;
}

function limitsFrom(options) {
  return {
    maxDepth: positiveInteger(options.maxDepth, DEFAULT_LIMITS.maxDepth, 'maxDepth'),
    maxFiles: positiveInteger(options.maxFiles, DEFAULT_LIMITS.maxFiles, 'maxFiles'),
    maxFileBytes: positiveInteger(options.maxFileBytes, DEFAULT_LIMITS.maxFileBytes, 'maxFileBytes'),
    maxTotalBytes: positiveInteger(options.maxTotalBytes, DEFAULT_LIMITS.maxTotalBytes, 'maxTotalBytes'),
  };
}

async function lstatOrNull(targetPath) {
  try {
    return await fsp.lstat(targetPath);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function canonicalDirectory(directoryPath, label) {
  if (!path.isAbsolute(directoryPath)) {
    fail('NON_ABSOLUTE_PATH', `${label}必须使用绝对路径。`, { directoryPath });
  }
  const resolved = path.resolve(directoryPath);
  const stat = await lstatOrNull(resolved);
  if (!stat) fail('DIRECTORY_NOT_FOUND', `${label}不存在：${resolved}`, { directoryPath: resolved });
  if (stat.isSymbolicLink()) {
    fail('SYMLINK_REJECTED', `${label}不能是符号链接：${resolved}`, { sourcePath: resolved });
  }
  if (!stat.isDirectory()) {
    fail('NOT_A_DIRECTORY', `${label}不是目录：${resolved}`, { directoryPath: resolved });
  }
  return { resolved, real: await fsp.realpath(resolved) };
}

function sourceKind(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (TEXT_EXTENSIONS.has(extension)) return 'text';
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  return null;
}

function sortedDirectoryEntries(entries) {
  return [...entries].sort((left, right) => {
    const leftName = left.name.normalize('NFC').toLocaleLowerCase('en-US');
    const rightName = right.name.normalize('NFC').toLocaleLowerCase('en-US');
    return leftName < rightName ? -1 : leftName > rightName ? 1 : 0;
  });
}

async function safeFileSource({
  filePath,
  skillRootReal,
  contextRootReal,
  limits,
  state,
}) {
  const stat = await fsp.lstat(filePath);
  if (stat.isSymbolicLink()) {
    fail('SYMLINK_REJECTED', `上下文中不允许符号链接：${filePath}`, { sourcePath: filePath });
  }
  if (!stat.isFile()) return null;

  const realPath = await fsp.realpath(filePath);
  if (!isInside(skillRootReal, realPath) || !isInside(contextRootReal, realPath)) {
    fail('PATH_OUTSIDE_CONTEXT', `上下文文件越界：${filePath}`, { sourcePath: filePath, realPath });
  }

  const mediaType = sourceKind(realPath);
  if (!mediaType) return null;
  if (stat.size > limits.maxFileBytes) {
    fail('FILE_TOO_LARGE', `上下文文件超过单文件限制：${filePath}`, {
      sourcePath: filePath,
      bytes: stat.size,
      maxFileBytes: limits.maxFileBytes,
    });
  }
  if (state.sources.length + 1 > limits.maxFiles) {
    fail('TOO_MANY_FILES', '图片生成上下文文件数量超过限制。', {
      maxFiles: limits.maxFiles,
    });
  }
  if (state.totalBytes + stat.size > limits.maxTotalBytes) {
    fail('CONTEXT_TOO_LARGE', '图片生成上下文总大小超过限制。', {
      bytes: state.totalBytes + stat.size,
      maxTotalBytes: limits.maxTotalBytes,
    });
  }

  let content = null;
  if (mediaType === 'text') {
    const raw = await fsp.readFile(realPath);
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(raw).replace(/^\uFEFF/, '');
    } catch {
      fail('INVALID_TEXT_ENCODING', `文本文件不是有效 UTF-8：${filePath}`, { sourcePath: filePath });
    }
  }

  const source = {
    sourcePath: realPath,
    relativePath: normalizeSlashes(path.relative(skillRootReal, realPath)),
    mediaType,
    extension: path.extname(realPath).toLowerCase(),
    bytes: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    content,
  };
  state.sources.push(source);
  state.totalBytes += stat.size;
  return source;
}

async function findPatternDirectory(skillRootResolved) {
  const searchRoots = [skillRootResolved];
  const rootEntries = sortedDirectoryEntries(await fsp.readdir(skillRootResolved, { withFileTypes: true }));
  const skillGuideEntry = rootEntries.find((entry) => (
    entry.name.normalize('NFC').toLocaleLowerCase('en-US') === '技能说明'.normalize('NFC').toLocaleLowerCase('en-US')
  ));
  if (skillGuideEntry) {
    const skillGuidePath = path.join(skillRootResolved, skillGuideEntry.name);
    const skillGuideStat = await fsp.lstat(skillGuidePath);
    if (skillGuideStat.isSymbolicLink()) {
      fail('SYMLINK_REJECTED', `技能说明目录不能是符号链接：${skillGuidePath}`, {
        sourcePath: skillGuidePath,
      });
    }
    if (skillGuideStat.isDirectory()) searchRoots.push(skillGuidePath);
  }
  const namesByPriority = [EXACT_PATTERN_DIRECTORY, ...PATTERN_DIRECTORY_ALIASES];

  for (const candidateName of namesByPriority) {
    const normalizedCandidate = candidateName.normalize('NFC').toLocaleLowerCase('en-US');
    for (const searchRoot of searchRoots) {
      const entries = searchRoot === skillRootResolved
        ? rootEntries
        : sortedDirectoryEntries(await fsp.readdir(searchRoot, { withFileTypes: true }));
      const match = entries.find((entry) => (
        entry.name.normalize('NFC').toLocaleLowerCase('en-US') === normalizedCandidate
      ));
      if (!match) continue;
      const candidatePath = path.join(searchRoot, match.name);
      const stat = await fsp.lstat(candidatePath);
      if (stat.isSymbolicLink()) {
        fail('SYMLINK_REJECTED', `图片生成范式目录不能是符号链接：${candidatePath}`, {
          sourcePath: candidatePath,
        });
      }
      if (!stat.isDirectory()) {
        fail('INVALID_PATTERN_DIRECTORY', `图片生成范式名称必须对应目录：${candidatePath}`, {
          sourcePath: candidatePath,
        });
      }
      return {
        directoryPath: candidatePath,
        directoryName: match.name,
        isExactName: match.name.normalize('NFC') === EXACT_PATTERN_DIRECTORY.normalize('NFC'),
      };
    }
  }
  return null;
}

async function collectPatternSources({
  directoryPath,
  skillRootReal,
  limits,
}) {
  const contextRootReal = await fsp.realpath(directoryPath);
  if (!isInside(skillRootReal, contextRootReal)) {
    fail('PATH_OUTSIDE_SKILL', `图片生成范式目录越出技能根目录：${directoryPath}`, {
      sourcePath: directoryPath,
      realPath: contextRootReal,
    });
  }

  const state = { sources: [], totalBytes: 0, ignoredSources: [] };

  async function visit(currentDirectory, depth) {
    const currentReal = await fsp.realpath(currentDirectory);
    if (!isInside(contextRootReal, currentReal)) {
      fail('PATH_OUTSIDE_CONTEXT', `图片生成范式子目录越界：${currentDirectory}`, {
        sourcePath: currentDirectory,
        realPath: currentReal,
      });
    }
    const entries = sortedDirectoryEntries(await fsp.readdir(currentDirectory, { withFileTypes: true }));
    for (const entry of entries) {
      const entryPath = path.join(currentDirectory, entry.name);
      const stat = await fsp.lstat(entryPath);
      if (stat.isSymbolicLink()) {
        fail('SYMLINK_REJECTED', `图片生成范式中不允许符号链接：${entryPath}`, {
          sourcePath: entryPath,
        });
      }
      if (stat.isDirectory()) {
        if (depth >= limits.maxDepth) {
          fail('MAX_DEPTH_EXCEEDED', `图片生成范式目录深度超过限制：${entryPath}`, {
            sourcePath: entryPath,
            maxDepth: limits.maxDepth,
          });
        }
        await visit(entryPath, depth + 1);
        continue;
      }
      if (!stat.isFile()) {
        state.ignoredSources.push(normalizeSlashes(path.relative(skillRootReal, entryPath)));
        continue;
      }
      if (!sourceKind(entryPath)) {
        state.ignoredSources.push(normalizeSlashes(path.relative(skillRootReal, entryPath)));
        continue;
      }
      await safeFileSource({
        filePath: entryPath,
        skillRootReal,
        contextRootReal,
        limits,
        state,
      });
    }
  }

  await visit(directoryPath, 0);
  return state;
}

/**
 * Resolve the smallest safe context that an image-generation worker may see.
 *
 * @param {string} skillRoot absolute path of the selected atomic skill
 * @param {object} [options]
 * @param {string} [options.allowedRoot] optional catalog boundary containing skillRoot
 * @returns {Promise<object>}
 */
async function resolveSkillGenerationContext(skillRoot, options = {}) {
  if (typeof skillRoot !== 'string' || !skillRoot.trim()) {
    fail('INVALID_SKILL_ROOT', '必须提供原子技能根目录。');
  }
  const limits = limitsFrom(options);
  const skill = await canonicalDirectory(skillRoot, '原子技能根目录');

  if (options.allowedRoot !== undefined) {
    if (typeof options.allowedRoot !== 'string' || !options.allowedRoot.trim()) {
      fail('INVALID_ALLOWED_ROOT', 'allowedRoot 必须是有效的绝对目录路径。');
    }
    const allowed = await canonicalDirectory(options.allowedRoot, '原子技能目录边界');
    if (!isInside(allowed.real, skill.real)) {
      fail('SKILL_OUTSIDE_ALLOWED_ROOT', `原子技能越出允许目录：${skill.resolved}`, {
        skillRoot: skill.real,
        allowedRoot: allowed.real,
      });
    }
  }

  const patternDirectory = await findPatternDirectory(skill.resolved);
  if (patternDirectory) {
    const collected = await collectPatternSources({
      directoryPath: patternDirectory.directoryPath,
      skillRootReal: skill.real,
      limits,
    });
    return {
      skillRoot: skill.real,
      skipped: false,
      reason: null,
      sourceMode: 'image_generation_paradigm',
      contextRoot: await fsp.realpath(patternDirectory.directoryPath),
      patternDirectoryName: patternDirectory.directoryName,
      exactPatternDirectoryName: patternDirectory.isExactName,
      sources: collected.sources,
      ignoredSources: collected.ignoredSources,
      totalBytes: collected.totalBytes,
      limits,
    };
  }

  const skillDocumentPath = path.join(skill.resolved, 'SKILL.md');
  const skillDocumentStat = await lstatOrNull(skillDocumentPath);
  if (!skillDocumentStat) {
    return {
      skillRoot: skill.real,
      skipped: true,
      reason: 'NO_IMAGE_GENERATION_PARADIGM_OR_SKILL_MD',
      sourceMode: 'skipped',
      contextRoot: null,
      patternDirectoryName: null,
      exactPatternDirectoryName: false,
      sources: [],
      ignoredSources: [],
      totalBytes: 0,
      limits,
    };
  }
  if (skillDocumentStat.isSymbolicLink()) {
    fail('SYMLINK_REJECTED', `SKILL.md 不能是符号链接：${skillDocumentPath}`, {
      sourcePath: skillDocumentPath,
    });
  }
  if (!skillDocumentStat.isFile()) {
    fail('INVALID_SKILL_DOCUMENT', `SKILL.md 不是普通文件：${skillDocumentPath}`, {
      sourcePath: skillDocumentPath,
    });
  }

  const state = { sources: [], totalBytes: 0 };
  await safeFileSource({
    filePath: skillDocumentPath,
    skillRootReal: skill.real,
    contextRootReal: skill.real,
    limits,
    state,
  });
  return {
    skillRoot: skill.real,
    skipped: false,
    reason: null,
    sourceMode: 'skill_md',
    contextRoot: skill.real,
    patternDirectoryName: null,
    exactPatternDirectoryName: false,
    sources: state.sources,
    ignoredSources: [],
    totalBytes: state.totalBytes,
    limits,
  };
}

module.exports = {
  DEFAULT_LIMITS,
  EXACT_PATTERN_DIRECTORY,
  IMAGE_EXTENSIONS,
  PATTERN_DIRECTORY_ALIASES,
  SkillGenerationContextError,
  TEXT_EXTENSIONS,
  isInside,
  resolveSkillGenerationContext,
};
