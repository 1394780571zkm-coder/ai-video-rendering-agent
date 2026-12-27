'use strict';

const IGNORED_DIRECTORY_NAMES = new Set([
  '.git',
  '.codex-runtime',
  '.npm-cache',
  '.cache',
  'node_modules',
  '运行日志',
]);

const ATOMIC_STATE_FILES = new Set([
  '任务状态.json',
  'worker-lease.json',
  '对话记录.json',
  '对话历史.jsonl',
  '待处理修改.json',
  '完成标记.json',
  '停止请求.json',
  '项目.json',
]);

function normalizeRelativePath(value) {
  return String(value || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
}

function classifyProjectWorkspaceChange(value) {
  const relativePath = normalizeRelativePath(value);
  if (!relativePath) return 'project';
  const segments = relativePath.split('/').filter(Boolean);
  if (segments.some((segment) => IGNORED_DIRECTORY_NAMES.has(segment))) return 'ignore';

  // Studio saves these two files after every edit. They are not project inputs.
  if (segments.at(-2) === '剪辑工作台' && ['剪辑工程.json', '时间线.json'].includes(segments.at(-1))) return 'ignore';
  // Unit production is refreshed by its status poller. Watching generated
  // dependencies and render outputs creates thousands of redundant events.
  if (segments.includes('制作任务')) return 'ignore';

  if (segments[0] === '原子技能直跑') {
    const basename = segments.at(-1);
    if (segments.length <= 2 || ATOMIC_STATE_FILES.has(basename)) return 'atomic';
    return 'ignore';
  }

  return 'project';
}

module.exports = { classifyProjectWorkspaceChange, normalizeRelativePath };
