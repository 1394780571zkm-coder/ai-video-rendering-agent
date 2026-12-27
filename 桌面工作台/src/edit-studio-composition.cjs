'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const execute = require('node:util').promisify(execFile);
const { resolveLocalHyperframesRuntime } = require('./unit-render-harness.cjs');

async function inside(root, target) {
  const relative = path.relative(await fs.realpath(root), await fs.realpath(target));
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('工程路径不在当前单元内。');
  return target;
}

const excluded = name => name.startsWith('.') || ['node_modules', 'renders', 'snapshots', '渲染结果'].includes(name);
async function entries(root, target, found, depth = 0) {
  if (depth > 12 || found.length > 1) return;
  await inside(root, target);
  const children = await fs.readdir(target, { withFileTypes: true });
  if (children.some(item => item.name === 'index.html' && item.isFile())) { found.push(target); return; }
  for (const item of children) if (item.isDirectory() && !excluded(item.name)) await entries(root, path.join(target, item.name), found, depth + 1);
}

async function editComposition({ unit, original, render, workspace, ffmpeg, openEditor }) {
  const root = unit.unitRoot;
  const media = await fs.realpath(await inside(root, path.resolve(original)));
  const relative = path.relative(root, media).split(path.sep);
  if (!/\.(mp4|mov|webm|m4v)$/i.test(media) || !relative.includes('输出结果')) throw new Error('请选择本单元生成的动画。');
  const runtime = await resolveLocalHyperframesRuntime(workspace);
  if (!runtime) throw new Error('未找到本地 HyperFrames 运行环境。');
  const stat = await fs.stat(media);
  const key = crypto.createHash('sha256').update(`${media}:${stat.size}:${stat.mtimeMs}`).digest('hex').slice(0, 24);
  const animation = path.join(root, '动画工程');
  await fs.mkdir(animation, { recursive: true });
  await inside(root, animation);
  const cache = path.join(root, '.剪辑元素');
  await fs.mkdir(cache, { recursive: true });
  await inside(root, cache);
  const draft = path.join(cache, key);
  if (!(await fs.stat(path.join(draft, 'index.html')).catch(() => null))) {
    const found = [];
    if (relative[0] === '制作任务') {
      const source = path.join(path.dirname(path.dirname(media)), '工程');
      if (await fs.stat(source).catch(() => null)) await entries(root, source, found);
    }
    if (!found.length) {
      let source = animation;
      const archive = await fs.readFile(path.join(root, '单元成品归档.json'), 'utf8').then(JSON.parse).catch(() => null);
      const owner = Object.values(archive?.jobs || {}).find(job => job.output?.path && path.resolve(job.output.path) === media);
      if (owner?.codeRoot) source = owner.codeRoot;
      await entries(root, source, found);
    }
    if (found.length !== 1) throw new Error(found.length ? '这个单元有多套源工程，无法唯一确定所选视频的元素。' : '这段视频没有保留可编辑的 HyperFrames 源工程。');
    const temporary = await fs.mkdtemp(path.join(cache, '.copy-'));
    await fs.cp(found[0], temporary, { recursive: true, filter: async file => !excluded(path.basename(file)) && !(await fs.lstat(file)).isSymbolicLink() });
    await fs.rename(temporary, draft);
  }
  await inside(root, draft);
  const options = { cwd: draft, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PATH: `${path.dirname(ffmpeg)}${path.delimiter}${process.env.PATH || ''}` } };
  if (render) {
    const file = path.join(cache, `${key}-${crypto.randomUUID()}.mp4`);
    await execute(process.execPath, [runtime.entryPath, 'render', '--workers', '2', '--quality', 'standard', '--output', file], { ...options, timeout: 1800000 });
    if (!(await fs.stat(file)).size) throw new Error('元素渲染未生成视频。');
    return file;
  }
  const { stdout, stderr } = await execute(process.execPath, [runtime.entryPath, 'preview', '--background', '--no-open'], { ...options, timeout: 45000 });
  const match = `${stdout}\n${stderr}`.match(/http:\/\/(?:localhost|127\.0\.0\.1):\d+\b/);
  if (!match) throw new Error('未取得本地元素编辑器的预览地址。');
  await openEditor(match[0], () => execute(process.execPath, [runtime.entryPath, 'preview', '--stop'], options).catch(() => {}));
  return null;
}

module.exports = { editComposition };
