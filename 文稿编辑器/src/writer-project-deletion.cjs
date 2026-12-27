'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const JOB_ID_PATTERN = /^[a-f0-9]{12}$/u;
const MEDIA_JOB_FILE_PATTERN = /^(?:口播|录制前原稿|文稿置换审核)-([a-f0-9]{12})(?:[-.]|$)/u;
const EDITOR_RUN_PATH_PATTERN = /(?:^|[\\/])editor-runs[\\/]([a-f0-9]{12})(?:[\\/]|$)/giu;
const RETRYABLE_FS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);

function invariant(condition, message) {
  if (condition) return;
  const error = new Error(message);
  error.code = 'WRITER_PROJECT_DELETE_REJECTED';
  throw error;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function directChild(root, target, label) {
  const parent = path.resolve(root);
  const resolved = path.resolve(String(target || ''));
  const relative = path.relative(parent, resolved);
  invariant(
    relative && !path.isAbsolute(relative) && !relative.startsWith(`..${path.sep}`) && relative !== '..',
    `${label}越出允许目录。`,
  );
  invariant(path.dirname(relative) === '.', `${label}必须是允许目录的直接子目录。`);
  return resolved;
}

async function lstatOrNull(target) {
  try {
    return await fsp.lstat(target);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function realDirectory(target, label) {
  const stat = await lstatOrNull(target);
  invariant(stat?.isDirectory() && !stat.isSymbolicLink(), `${label}不存在或不是普通目录：${target}`);
}

async function readJson(filePath, label) {
  try {
    return JSON.parse((await fsp.readFile(filePath, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`${label}无法核验：${error.message}`);
  }
}

async function readJsonOptional(filePath) {
  try {
    return JSON.parse((await fsp.readFile(filePath, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function spokenArticleSafeId(projectId) {
  return String(projectId || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '') || '文稿';
}

function resolveSelfMediaDataRoot(workspaceRoot, overrideDataRoot = '') {
  if (overrideDataRoot) return path.resolve(String(overrideDataRoot));
  if (process.env.SELF_MEDIA_TEST_DATA_ROOT) return path.resolve(process.env.SELF_MEDIA_TEST_DATA_ROOT);
  return path.join(path.resolve(workspaceRoot), '自媒体口播神器', 'data');
}

function collectJobIdsFromString(value, into) {
  if (typeof value !== 'string' || !value) return;
  const trimmed = value.trim();
  if (JOB_ID_PATTERN.test(trimmed)) {
    into.add(trimmed);
    return;
  }
  const importPrefix = /^([a-f0-9]{12})-[a-f0-9]{24}$/u.exec(trimmed);
  if (importPrefix) {
    into.add(importPrefix[1]);
    return;
  }
  EDITOR_RUN_PATH_PATTERN.lastIndex = 0;
  let match;
  while ((match = EDITOR_RUN_PATH_PATTERN.exec(trimmed))) {
    into.add(match[1].toLowerCase());
  }
}

function collectJobIdsFromValue(value, into, depth = 0) {
  if (!value || depth > 8) return;
  if (typeof value === 'string') {
    collectJobIdsFromString(value, into);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectJobIdsFromValue(item, into, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if ((key === 'jobId' || key === 'retry_job_id') && typeof entry === 'string' && JOB_ID_PATTERN.test(entry.trim())) {
        into.add(entry.trim());
      } else if ((key === 'jobIds' || key === 'previousJobIds') && Array.isArray(entry)) {
        for (const id of entry) {
          if (typeof id === 'string' && JOB_ID_PATTERN.test(id.trim())) into.add(id.trim());
        }
      } else if (
        key === 'narrationImportId'
        || key === 'previewPath'
        || key === 'mediaPath'
        || key === 'path'
        || key === 'media'
        || key === 'sources'
        || key === 'writerIntegration'
      ) {
        collectJobIdsFromValue(entry, into, depth + 1);
      }
    }
  }
}

async function collectProjectReferencedJobIds(projectRoot) {
  const jobIds = new Set();
  if (!projectRoot) return jobIds;
  const studioRoot = path.join(projectRoot, '剪辑工作台');
  const narrationRoot = path.join(studioRoot, '口播导入');

  const manifest = await readJsonOptional(path.join(projectRoot, '项目.json'));
  if (manifest?.writerIntegration) collectJobIdsFromValue(manifest.writerIntegration, jobIds);

  for (const jsonPath of [
    path.join(narrationRoot, '口播流程.json'),
    path.join(narrationRoot, '上次剪后口播流程.json'),
    path.join(narrationRoot, '口播剪辑工程.json'),
    path.join(studioRoot, '剪辑工程.json'),
  ]) {
    const data = await readJsonOptional(jsonPath);
    if (data) collectJobIdsFromValue(data, jobIds);
  }

  const narrationEntries = await fsp.readdir(narrationRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of narrationEntries) {
    if (!entry.isFile()) continue;
    const match = MEDIA_JOB_FILE_PATTERN.exec(entry.name);
    if (match) jobIds.add(match[1]);
  }
  return jobIds;
}

async function findLinkedWorkbenchDirectory(workspaceRoot, writerProjectId) {
  const projectsRoot = path.join(path.resolve(workspaceRoot), '项目');
  const entries = await fsp.readdir(projectsRoot, { withFileTypes: true }).catch((error) => (
    error.code === 'ENOENT' ? [] : Promise.reject(error)
  ));
  const expectedProjectId = `writer-${sha256(writerProjectId).slice(0, 16)}`;
  const foldedWriterId = writerProjectId.toLocaleLowerCase('zh-CN');
  let caseInsensitiveMatch = null;
  let caseInsensitiveCount = 0;

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name === '原子技能直跑') {
      continue;
    }
    const candidate = path.join(projectsRoot, entry.name);
    const manifestPath = path.join(candidate, '项目.json');
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = await readJsonOptional(manifestPath);
    if (!manifest) {
      if (entry.name.toLocaleLowerCase('zh-CN') === foldedWriterId) {
        throw new Error(`工作台项目“${entry.name}”的 项目.json 无法读取，为避免残留制作文件已中止删除。`);
      }
      continue;
    }
    const linkedId = String(manifest?.writerIntegration?.writerProjectId || '').trim();
    if (linkedId === writerProjectId || manifest?.id === expectedProjectId) {
      return { projectRoot: candidate, manifest };
    }
    if (linkedId && linkedId.toLocaleLowerCase('zh-CN') === foldedWriterId) {
      caseInsensitiveMatch = { projectRoot: candidate, manifest };
      caseInsensitiveCount += 1;
    }
  }
  if (caseInsensitiveCount === 1) return caseInsensitiveMatch;
  return null;
}

async function resolveSpokenArticleTargets(workspaceRoot, writerProjectId) {
  const spokenDir = path.join(path.resolve(workspaceRoot), '口播原稿');
  const safeId = spokenArticleSafeId(writerProjectId);
  const candidates = [
    path.join(spokenDir, `${safeId}.md`),
    path.join(spokenDir, `${safeId}.md.reading.json`),
  ];
  const targets = [];
  for (const candidate of candidates) {
    const stat = await lstatOrNull(candidate);
    if (stat?.isFile() && !stat.isSymbolicLink()) {
      targets.push(path.resolve(candidate));
    }
  }
  return targets;
}

async function resolveStandaloneNarrationTargets(workspaceRoot, writerProjectId, workbenchProjectId) {
  const standaloneStudio = path.join(path.resolve(workspaceRoot), '.codex-work', 'standalone-narration', '剪辑工作台');
  const flowPath = path.join(standaloneStudio, '口播导入', '口播流程.json');
  const draft = await readJsonOptional(flowPath);
  if (!draft?.createdTarget) return { targets: [], jobIds: new Set() };
  const matchesWriter = Boolean(writerProjectId && String(draft.createdTarget.writerId || '').trim() === writerProjectId);
  const matchesWorkbench = Boolean(workbenchProjectId && String(draft.createdTarget.projectId || '').trim() === workbenchProjectId);
  if (!matchesWriter && !matchesWorkbench) return { targets: [], jobIds: new Set() };
  const stat = await lstatOrNull(standaloneStudio);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return { targets: [], jobIds: new Set() };
  const jobIds = await collectProjectReferencedJobIds(path.dirname(standaloneStudio));
  return { targets: [path.resolve(standaloneStudio)], jobIds };
}

async function resolveEditorRunTargets({
  workspaceRoot,
  selfMediaDataRoot,
  workbenchTarget,
  writerProjectId,
  workbenchProjectId,
  extraJobIds = [],
  includeStandaloneInExclusion = true,
}) {
  const editorRunsRoot = path.join(resolveSelfMediaDataRoot(workspaceRoot, selfMediaDataRoot), 'editor-runs');
  const rootStat = await lstatOrNull(editorRunsRoot);
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) {
    return { editorRunsRoot, jobIds: [], targets: [] };
  }

  const candidateIds = new Set();
  for (const id of extraJobIds) {
    if (typeof id === 'string' && JOB_ID_PATTERN.test(id.trim())) candidateIds.add(id.trim());
  }
  if (workbenchTarget) {
    for (const id of await collectProjectReferencedJobIds(workbenchTarget)) candidateIds.add(id);
  }

  const runEntries = await fsp.readdir(editorRunsRoot, { withFileTypes: true }).catch(() => []);
  const existingRunDirs = new Map();
  const retryForward = new Map();
  const retryBackward = new Map();

  for (const entry of runEntries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !JOB_ID_PATTERN.test(entry.name)) continue;
    const jobDir = path.join(editorRunsRoot, entry.name);
    existingRunDirs.set(entry.name, jobDir);

    const request = await readJsonOptional(path.join(jobDir, 'job-request.json'));
    if (request) {
      const reqWriterId = String(request.writer_project_id || '').trim();
      const reqWorkbenchId = String(request.workbench_project_id || '').trim();
      if (
        (writerProjectId && reqWriterId === writerProjectId)
        || (workbenchProjectId && reqWorkbenchId === workbenchProjectId)
      ) {
        candidateIds.add(entry.name);
      }
    }

    const state = await readJsonOptional(path.join(jobDir, 'job-state.json'));
    const nextRetry = typeof state?.retry_job_id === 'string' ? state.retry_job_id.trim() : '';
    if (JOB_ID_PATTERN.test(nextRetry)) {
      retryForward.set(entry.name, nextRetry);
      if (!retryBackward.has(nextRetry)) retryBackward.set(nextRetry, []);
      retryBackward.get(nextRetry).push(entry.name);
    }
  }

  // Expand retry chains in both directions so failed attempts before a retry
  // and retries spawned from this project are cleaned together.
  const queue = [...candidateIds];
  while (queue.length) {
    const current = queue.pop();
    const forward = retryForward.get(current);
    if (forward && !candidateIds.has(forward)) {
      candidateIds.add(forward);
      queue.push(forward);
    }
    for (const previous of retryBackward.get(current) || []) {
      if (!candidateIds.has(previous)) {
        candidateIds.add(previous);
        queue.push(previous);
      }
    }
  }

  if (!candidateIds.size) return { editorRunsRoot, jobIds: [], targets: [] };

  // Never delete a job directory still referenced by another existing project.
  const otherReferenced = new Set();
  const projectsRoot = path.join(path.resolve(workspaceRoot), '项目');
  const resolvedWorkbench = workbenchTarget ? path.resolve(workbenchTarget).toLowerCase() : '';
  const projectEntries = await fsp.readdir(projectsRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of projectEntries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name === '原子技能直跑') {
      continue;
    }
    const candidateRoot = path.join(projectsRoot, entry.name);
    if (resolvedWorkbench && path.resolve(candidateRoot).toLowerCase() === resolvedWorkbench) continue;
    for (const id of await collectProjectReferencedJobIds(candidateRoot)) otherReferenced.add(id);
  }
  if (includeStandaloneInExclusion) {
    const standaloneRoot = path.join(path.resolve(workspaceRoot), '.codex-work', 'standalone-narration');
    for (const id of await collectProjectReferencedJobIds(standaloneRoot)) otherReferenced.add(id);
  }

  const jobIds = [];
  const targets = [];
  for (const jobId of [...candidateIds].sort()) {
    if (otherReferenced.has(jobId)) continue;
    const jobDir = existingRunDirs.get(jobId);
    if (!jobDir) continue;
    const verified = directChild(editorRunsRoot, jobDir, '口播剪辑运行目录');
    await realDirectory(verified, '口播剪辑运行目录');
    jobIds.push(jobId);
    targets.push(verified);
  }
  return { editorRunsRoot, jobIds, targets };
}

async function resolveTeleprompterDraftCleanup(workspaceRoot, selfMediaDataRoot, spokenArticleTargets) {
  if (!spokenArticleTargets.length) return '';
  const draftPath = path.join(resolveSelfMediaDataRoot(workspaceRoot, selfMediaDataRoot), 'teleprompter', '提词器草稿.json');
  const draft = await readJsonOptional(draftPath);
  if (!draft?.settings?.article_source) return '';
  const deletedSet = new Set(spokenArticleTargets.map((item) => path.resolve(item).toLowerCase()));
  const sourcePaths = [
    draft.settings.article_source.path,
    draft.settings.article_source.original_path,
  ].filter((value) => typeof value === 'string' && value.trim());
  const matches = sourcePaths.some((item) => deletedSet.has(path.resolve(item).toLowerCase()));
  return matches ? path.resolve(draftPath) : '';
}

async function resolveWriterProjectDeletionTargets(options = {}) {
  const appRoot = path.resolve(String(options.appRoot || ''));
  const workspaceRoot = path.resolve(String(options.workspaceRoot || ''));
  const project = options.project && typeof options.project === 'object' ? options.project : {};
  const writerProjectId = String(project.id || '').trim();
  invariant(writerProjectId, '缺少要删除的文稿项目身份。');

  const writerTarget = directChild(path.join(appRoot, '文稿储存'), project.path, '文稿源项目');
  await realDirectory(writerTarget, '文稿源项目');
  invariant(
    path.basename(writerTarget).toLocaleLowerCase('zh-CN') === writerProjectId.toLocaleLowerCase('zh-CN'),
    '文稿项目身份与目录名称不一致。',
  );
  if (project.sourcePath || project.sourceFile) {
    const sourcePath = path.resolve(project.sourcePath || project.sourceFile);
    const relativeSource = path.relative(writerTarget, sourcePath);
    invariant(
      relativeSource && !path.isAbsolute(relativeSource) && !relativeSource.startsWith(`..${path.sep}`),
      '文稿源文件越出文稿项目。',
    );
    const sourceStat = await lstatOrNull(sourcePath);
    invariant(sourceStat?.isFile() && !sourceStat.isSymbolicLink(), '文稿源文件不存在或不是普通文件。');
  }

  let workbenchTarget = '';
  let workbenchProjectId = '';
  const workbenchProject = options.workbenchProject && typeof options.workbenchProject === 'object'
    ? options.workbenchProject
    : null;
  if (workbenchProject?.projectRoot) {
    workbenchTarget = directChild(path.join(workspaceRoot, '项目'), workbenchProject.projectRoot, '工作台项目');
    await realDirectory(workbenchTarget, '工作台项目');
    const manifestPath = path.join(workbenchTarget, '项目.json');
    invariant(fs.existsSync(manifestPath), '工作台项目缺少项目.json，拒绝删除。');
    const manifest = await readJson(manifestPath, '工作台项目身份');
    invariant(manifest?.writerIntegration?.writerProjectId === writerProjectId, '工作台项目与当前文稿项目不是同一组，拒绝删除。');
    workbenchProjectId = String(manifest.id || '').trim();
  } else if (options.discoverLinkedWorkbench !== false) {
    const linked = await findLinkedWorkbenchDirectory(workspaceRoot, writerProjectId);
    if (linked?.projectRoot) {
      workbenchTarget = directChild(path.join(workspaceRoot, '项目'), linked.projectRoot, '工作台项目');
      await realDirectory(workbenchTarget, '工作台项目');
      workbenchProjectId = String(linked.manifest?.id || '').trim();
    }
  }

  const spokenArticleTargets = await resolveSpokenArticleTargets(workspaceRoot, writerProjectId);
  const standalone = await resolveStandaloneNarrationTargets(workspaceRoot, writerProjectId, workbenchProjectId);
  const editorRuns = await resolveEditorRunTargets({
    workspaceRoot,
    selfMediaDataRoot: options.selfMediaDataRoot,
    workbenchTarget,
    writerProjectId,
    workbenchProjectId,
    extraJobIds: [...standalone.jobIds],
    includeStandaloneInExclusion: standalone.targets.length === 0,
  });
  const teleprompterDraftPath = await resolveTeleprompterDraftCleanup(
    workspaceRoot,
    options.selfMediaDataRoot,
    spokenArticleTargets,
  );

  // Ordered heavy-production-first, writer-source-last so a partial failure never
  // hides the project from the UI while leaving gigabytes of files stranded.
  const allTargets = [
    ...editorRuns.targets,
    ...standalone.targets,
    workbenchTarget,
    ...spokenArticleTargets,
    writerTarget,
  ].filter(Boolean);

  return {
    writerProjectId,
    workbenchProjectId,
    writerTarget,
    workbenchTarget,
    spokenArticleTargets,
    editorRunsRoot: editorRuns.editorRunsRoot,
    editorRunJobIds: editorRuns.jobIds,
    editorRunTargets: editorRuns.targets,
    standaloneNarrationTargets: standalone.targets,
    teleprompterDraftPath,
    targets: [writerTarget, workbenchTarget].filter(Boolean),
    allTargets,
  };
}

async function resolveWorkbenchProjectDeletionTargets(options = {}) {
  const workspaceRoot = path.resolve(String(options.workspaceRoot || ''));
  const appRoot = path.resolve(String(options.appRoot || path.join(workspaceRoot, '文稿编辑器')));
  const workbenchTarget = directChild(path.join(workspaceRoot, '项目'), options.projectRoot, '工作台项目');
  await realDirectory(workbenchTarget, '工作台项目');
  const manifestPath = path.join(workbenchTarget, '项目.json');
  invariant(fs.existsSync(manifestPath), '目标不是有效的工作台项目。');
  const manifest = await readJson(manifestPath, '工作台项目身份');
  const workbenchProjectId = String(manifest?.id || '').trim();
  const writerProjectId = String(manifest?.writerIntegration?.writerProjectId || '').trim();

  let writerTarget = '';
  if (writerProjectId) {
    const storageRoot = path.join(appRoot, '文稿储存');
    const entries = await fsp.readdir(storageRoot, { withFileTypes: true }).catch(() => []);
    const matched = entries.find((entry) => (
      entry.isDirectory()
      && !entry.isSymbolicLink()
      && entry.name.toLocaleLowerCase('zh-CN') === writerProjectId.toLocaleLowerCase('zh-CN')
    ));
    if (matched) {
      writerTarget = directChild(storageRoot, path.join(storageRoot, matched.name), '文稿源项目');
      await realDirectory(writerTarget, '文稿源项目');
    }
  }

  const spokenArticleTargets = writerProjectId
    ? await resolveSpokenArticleTargets(workspaceRoot, writerProjectId)
    : [];
  const standalone = await resolveStandaloneNarrationTargets(workspaceRoot, writerProjectId, workbenchProjectId);
  const editorRuns = await resolveEditorRunTargets({
    workspaceRoot,
    selfMediaDataRoot: options.selfMediaDataRoot,
    workbenchTarget,
    writerProjectId,
    workbenchProjectId,
    extraJobIds: [...standalone.jobIds],
    includeStandaloneInExclusion: standalone.targets.length === 0,
  });
  const teleprompterDraftPath = await resolveTeleprompterDraftCleanup(
    workspaceRoot,
    options.selfMediaDataRoot,
    spokenArticleTargets,
  );

  const allTargets = [
    ...editorRuns.targets,
    ...standalone.targets,
    workbenchTarget,
    ...spokenArticleTargets,
    writerTarget,
  ].filter(Boolean);

  return {
    writerProjectId,
    workbenchProjectId,
    projectName: String(manifest?.name || path.basename(workbenchTarget)),
    writerTarget,
    workbenchTarget,
    spokenArticleTargets,
    editorRunsRoot: editorRuns.editorRunsRoot,
    editorRunJobIds: editorRuns.jobIds,
    editorRunTargets: editorRuns.targets,
    standaloneNarrationTargets: standalone.targets,
    teleprompterDraftPath,
    targets: [writerTarget, workbenchTarget].filter(Boolean),
    allTargets,
  };
}

async function treeBytes(target) {
  if (!target) return 0;
  const stat = await lstatOrNull(target);
  if (!stat || stat.isSymbolicLink()) return 0;
  if (stat.isFile()) return stat.size;
  if (!stat.isDirectory()) return 0;
  let total = 0;
  const stack = [target];
  while (stack.length) {
    const current = stack.pop();
    const entries = await fsp.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        const info = await fsp.lstat(fullPath).catch(() => null);
        if (info?.isFile()) total += info.size;
      }
    }
  }
  return total;
}

async function measureProjectDeletionSizes(deletion) {
  const [writerBytes, workbenchBytes, editorRunsBytesList, standaloneBytesList, spokenBytesList] = await Promise.all([
    treeBytes(deletion.writerTarget),
    treeBytes(deletion.workbenchTarget),
    Promise.all((deletion.editorRunTargets || []).map(treeBytes)),
    Promise.all((deletion.standaloneNarrationTargets || []).map(treeBytes)),
    Promise.all((deletion.spokenArticleTargets || []).map(treeBytes)),
  ]);
  const editorRunsBytes = editorRunsBytesList.reduce((sum, n) => sum + n, 0);
  const standaloneBytes = standaloneBytesList.reduce((sum, n) => sum + n, 0);
  const spokenArticleBytes = spokenBytesList.reduce((sum, n) => sum + n, 0);
  const totalBytes = writerBytes + workbenchBytes + editorRunsBytes + standaloneBytes + spokenArticleBytes;
  return {
    writerBytes,
    workbenchBytes,
    editorRunsBytes,
    standaloneBytes,
    spokenArticleBytes,
    totalBytes,
  };
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const scaled = value / (1024 ** index);
  return `${scaled >= 100 || index === 0 ? Math.round(scaled) : scaled.toFixed(scaled >= 10 ? 1 : 2)} ${units[index]}`;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function makeWritableRecursive(target) {
  const stat = await lstatOrNull(target);
  if (!stat || stat.isSymbolicLink()) return;
  await fsp.chmod(target, stat.isDirectory() ? 0o777 : 0o666).catch(() => {});
  if (!stat.isDirectory()) return;
  const entries = await fsp.readdir(target, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    await makeWritableRecursive(path.join(target, entry.name));
  }
}

async function retryFsOperation(operation, { attempts = 6, baseDelayMs = 200, onRetryableError = null } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!RETRYABLE_FS_CODES.has(String(error?.code || '')) || attempt === attempts - 1) {
        throw error;
      }
      if (onRetryableError) await onRetryableError(error, attempt).catch(() => {});
      await delay(baseDelayMs * (attempt + 1));
    }
  }
  throw lastError;
}

async function removePathPermanently(target, options = {}) {
  const resolved = path.resolve(String(target || ''));
  const stat = await lstatOrNull(resolved);
  if (!stat) return;
  invariant(!stat.isSymbolicLink(), `拒绝删除符号链接：${resolved}`);

  if (stat.isFile()) {
    await retryFsOperation(
      () => fsp.rm(resolved, { force: true }),
      {
        attempts: 6,
        baseDelayMs: 150,
        onRetryableError: () => fsp.chmod(resolved, 0o666),
      },
    );
    return;
  }

  // Optional atomic park-rename (used for editor-runs where .cleanup-* is ignored by scanners).
  if (options.parkInParent) {
    const parked = path.join(path.dirname(resolved), `.cleanup-${crypto.randomBytes(16).toString('hex')}`);
    await retryFsOperation(
      () => fsp.rename(resolved, parked),
      {
        attempts: 6,
        baseDelayMs: 200,
        onRetryableError: () => makeWritableRecursive(resolved),
      },
    );
    await retryFsOperation(
      () => fsp.rm(parked, { recursive: true, force: true }),
      {
        attempts: 8,
        baseDelayMs: 250,
        onRetryableError: () => makeWritableRecursive(parked),
      },
    );
    return;
  }

  // For workbench project directories, remove all children EXCEPT 项目.json first.
  // If a media file is locked by an external player, 项目.json stays intact so
  // the user can close the locking app and retry deletion cleanly.
  if (options.preserveManifestUntilEnd) {
    const entries = await fsp.readdir(resolved, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === '项目.json') continue;
      const child = path.join(resolved, entry.name);
      await retryFsOperation(
        () => fsp.rm(child, { recursive: true, force: true }),
        {
          attempts: 6,
          baseDelayMs: 250,
          onRetryableError: () => makeWritableRecursive(child),
        },
      );
    }
  }

  await retryFsOperation(
    () => fsp.rm(resolved, { recursive: true, force: true }),
    {
      attempts: 8,
      baseDelayMs: 250,
      onRetryableError: () => makeWritableRecursive(resolved),
    },
  );
}

async function trashPathWithRetry(trashItem, target) {
  const resolved = path.resolve(String(target || ''));
  if (!await lstatOrNull(resolved)) return;
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await trashItem(resolved);
      if (!await lstatOrNull(resolved)) return;
      lastError = new Error(`移入回收站后路径仍然存在：${resolved}`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < 2) await delay(250 * (attempt + 1));
  }
  const wrapped = new Error(`无法将目录移入回收站（${resolved}）：${lastError?.message || lastError}`);
  wrapped.code = 'TRASH_ITEM_FAILED';
  wrapped.cause = lastError;
  throw wrapped;
}

async function clearStaleTeleprompterDraft(draftPath, deletedSpokenTargets) {
  if (!draftPath || !deletedSpokenTargets.length) return false;
  const draft = await readJsonOptional(draftPath);
  if (!draft?.settings?.article_source) return false;
  const deletedSet = new Set(deletedSpokenTargets.map((item) => path.resolve(item).toLowerCase()));
  const sourcePaths = [
    draft.settings.article_source.path,
    draft.settings.article_source.original_path,
  ].filter((value) => typeof value === 'string' && value.trim());
  if (!sourcePaths.some((item) => deletedSet.has(path.resolve(item).toLowerCase()))) return false;

  const next = {
    ...draft,
    script_text: '',
    settings: {
      ...draft.settings,
      article_source: null,
      reading_annotations: null,
    },
    updated_at: new Date().toISOString(),
  };
  const temporary = `${draftPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fsp.writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    try {
      await fsp.rename(temporary, draftPath);
    } catch (error) {
      if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
      await fsp.rm(draftPath, { force: true });
      await fsp.rename(temporary, draftPath);
    }
  } finally {
    await fsp.rm(temporary, { force: true }).catch(() => {});
  }
  return true;
}

async function executeProjectDeletion(deletion, options = {}) {
  const mode = options.mode || 'permanent';
  const trashItem = options.trashItem;
  const cleanEditorJobs = options.cleanEditorJobs;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};

  if (mode !== 'permanent' && typeof trashItem !== 'function') {
    throw new Error('缺少回收站删除接口。');
  }

  // 1. Clean editor-runs first (internal multi-GB raw media copies & rough cuts).
  if (deletion.editorRunJobIds?.length) {
    onProgress({ phase: 'deleting', message: `正在清理 ${deletion.editorRunJobIds.length} 个口播剪辑运行目录…` });
    if (typeof cleanEditorJobs === 'function') {
      await cleanEditorJobs(deletion.editorRunJobIds).catch(() => null);
    }
    for (const runTarget of deletion.editorRunTargets || []) {
      if (await lstatOrNull(runTarget)) {
        await removePathPermanently(runTarget, { parkInParent: true });
      }
    }
  }

  // 2. Clean migrated standalone narration leftover if it belonged to this project.
  for (const standaloneTarget of deletion.standaloneNarrationTargets || []) {
    onProgress({ phase: 'deleting', message: '正在清理无文稿暂存媒体…' });
    await removePathPermanently(standaloneTarget);
  }

  // 3. Clean workbench project directory (units, materials, proxies, rendered videos).
  if (deletion.workbenchTarget) {
    onProgress({ phase: 'deleting', message: '正在清理工作台项目与全部制作文件、渲染视频…' });
    if (mode === 'trash') {
      await trashPathWithRetry(trashItem, deletion.workbenchTarget);
    } else {
      await removePathPermanently(deletion.workbenchTarget, { preserveManifestUntilEnd: true });
    }
  }

  // 4. Clean derived spoken-article files in 口播原稿/ and stale teleprompter pointer.
  for (const spokenTarget of deletion.spokenArticleTargets || []) {
    await removePathPermanently(spokenTarget);
  }
  if (deletion.teleprompterDraftPath) {
    await clearStaleTeleprompterDraft(deletion.teleprompterDraftPath, deletion.spokenArticleTargets || []).catch(() => {});
  }

  // 5. Remove writer source directory LAST so any failure above keeps the project visible for retry.
  if (deletion.writerTarget) {
    onProgress({ phase: 'deleting', message: mode === 'permanent' ? '正在删除文稿源目录…' : '正在将文稿源目录移入 Windows 回收站…' });
    if (mode === 'permanent') {
      await removePathPermanently(deletion.writerTarget);
    } else {
      await trashPathWithRetry(trashItem, deletion.writerTarget);
    }
  }

  // 6. Post-deletion verification: ensure zero resolved targets remain on disk.
  const remaining = [];
  for (const target of deletion.allTargets || deletion.targets || []) {
    if (await lstatOrNull(target)) remaining.push(target);
  }
  if (remaining.length) {
    const error = new Error(`以下项目文件未能删除干净，请关闭占用程序后重试：\n${remaining.join('\n')}`);
    error.code = 'PROJECT_DELETE_INCOMPLETE';
    error.remainingPaths = remaining;
    throw error;
  }

  return {
    ok: true,
    mode,
    deletedPaths: [...(deletion.allTargets || deletion.targets || [])],
    deletedEditorRunJobIds: [...(deletion.editorRunJobIds || [])],
  };
}

module.exports = {
  clearStaleTeleprompterDraft,
  collectProjectReferencedJobIds,
  executeProjectDeletion,
  findLinkedWorkbenchDirectory,
  formatBytes,
  measureProjectDeletionSizes,
  resolveSelfMediaDataRoot,
  resolveWorkbenchProjectDeletionTargets,
  resolveWriterProjectDeletionTargets,
  spokenArticleSafeId,
};
