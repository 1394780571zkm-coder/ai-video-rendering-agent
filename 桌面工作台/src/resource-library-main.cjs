'use strict';

// 资源库（主进程）：用户长期积累、可打标签的音乐 / 音效 / 图片 / 视频，以及工具包里的开源字体。
// 文件放在 <工作区>/资源库/<分类>/，用户标签存在 资源库/.资源标签.json，
// 每次变化都重写 资源库/资源索引.json，供智能助手按情绪、风格等标签挑选素材。
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const LIBRARY_DIR = '资源库';
const INDEX_FILE = '资源索引.json';
const TAG_FILE = '.资源标签.json';
const GUIDE_FILE = '使用说明.md';
const CATEGORIES = [
  { id: 'music', label: '音乐', dir: '音乐', exts: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'] },
  { id: 'sfx', label: '音效', dir: '音效', exts: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'] },
  { id: 'image', label: '图片', dir: '图片', exts: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'] },
  { id: 'video', label: '视频', dir: '视频', exts: ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi'] },
].map((entry) => ({ ...entry, ext: new RegExp(`\\.(${entry.exts.join('|')})$`, 'i') }));
const FONT_EXT = /\.(ttf|otf|woff2?)$/i;
const SYSTEM_FONT = {
  id: 'font:microsoft-yahei', category: 'font', name: '微软雅黑', system: true, cssFamily: 'Microsoft YaHei',
  traits: ['系统默认', '通用黑体', '清晰'], recommendedRegions: ['字幕', '正文', '标题'], files: [],
};
const GUIDE = `# 资源库使用说明

这里是用户在剪辑工作台里长期收集、亲自打过标签的素材。智能助手制作或剪辑视频时：

1. 先读取同目录的 \`资源索引.json\`。\`items[]\` 中每一项都有 \`category\`（music 音乐 / sfx 音效 / image 图片 / video 视频 / font 字体）、绝对路径 \`path\`、用户标签 \`tags\` 与备注 \`note\`。
2. 需要某种情绪、搞笑效果、艺术字体等时，优先挑选 \`tags\` 或 \`note\` 与需求匹配的条目；用户打过标签的素材比未打标签的更符合用户口味。
3. 字体条目的 \`files[]\` 给出每个字重的字体文件，\`cssFamily\` 是剪辑工作台里使用的字体名；没有特别要求时默认使用「微软雅黑」。
4. 使用时把文件复制到当前任务自己的素材目录再引用，不要修改、移动或删除资源库里的原文件。
`;

function categoryOf(id) {
  return CATEGORIES.find((entry) => entry.id === id) || null;
}

function categoryForFile(file) {
  const name = String(file || '');
  if (/\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(name)) return 'music';
  if (/\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(name)) return 'image';
  if (/\.(mp4|mov|mkv|webm|m4v|avi)$/i.test(name)) return 'video';
  if (FONT_EXT.test(name)) return 'font';
  return '';
}

function cleanTags(tags) {
  const seen = new Set();
  const result = [];
  for (const raw of Array.isArray(tags) ? tags : []) {
    const tag = String(raw || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 24);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    result.push(tag);
    if (result.length >= 24) break;
  }
  return result;
}

function weightOf(filename) {
  const name = filename.toLowerCase().replace(/[\s_-]/g, '');
  const table = [['extralight', 200], ['ultralight', 200], ['thin', 100], ['semibold', 600], ['demibold', 600], ['extrabold', 800], ['ultrabold', 800],
    ['black', 900], ['heavy', 900], ['light', 300], ['medium', 500], ['bold', 700], ['regular', 400]];
  for (const [word, weight] of table) if (name.includes(word)) return weight;
  return 400;
}

function isInside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

async function atomicWrite(file, text) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(temporary, text, 'utf8');
  await fsp.rename(temporary, file);
}

async function walk(root, filter, limit = 4000) {
  const files = [];
  const visit = async (dir) => {
    let entries = [];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (files.length >= limit || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile() && filter(entry.name)) files.push(full);
    }
  };
  await visit(root);
  return files;
}

async function uniqueTarget(dir, filename) {
  const ext = path.extname(filename);
  const stem = path.basename(filename, ext).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || '素材';
  for (let index = 0; index < 1000; index += 1) {
    const candidate = path.join(dir, index ? `${stem} (${index + 1})${ext}` : `${stem}${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error('同名文件过多，请先改名再导入。');
}

async function copyInto(dir, sourcePath) {
  if (!path.isAbsolute(sourcePath)) throw new Error(`素材路径不是绝对路径：${sourcePath}`);
  const stat = await fsp.lstat(sourcePath).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) throw new Error(`只能导入普通文件：${path.basename(sourcePath)}`);
  await fsp.mkdir(dir, { recursive: true });
  const target = await uniqueTarget(dir, path.basename(sourcePath));
  await fsp.copyFile(sourcePath, target, fs.constants.COPYFILE_EXCL);
  return target;
}

function registerResourceLibrary({ ipcMain, dialog, shell, getWindow, findWorkspaceRoot, resolveProject, isUnitBusy }) {
  let writeChain = Promise.resolve();
  let lastIndexText = '';

  function roots() {
    const workspaceRoot = findWorkspaceRoot();
    if (!workspaceRoot) throw new Error('找不到工作区，无法打开资源库。');
    return {
      workspaceRoot,
      libraryRoot: path.join(workspaceRoot, LIBRARY_DIR),
      fontRoot: path.join(workspaceRoot, '工具包', '字体'),
    };
  }

  async function readTags(libraryRoot) {
    try {
      const value = JSON.parse(await fsp.readFile(path.join(libraryRoot, TAG_FILE), 'utf8'));
      return value && typeof value === 'object' && value.items && typeof value.items === 'object' ? value : { schemaVersion: 1, items: {} };
    } catch {
      return { schemaVersion: 1, items: {} };
    }
  }

  async function fontItems(fontRoot) {
    let manifest = null;
    try { manifest = JSON.parse(await fsp.readFile(path.join(fontRoot, '字体渲染清单.json'), 'utf8')); } catch {}
    const toolRoot = path.dirname(fontRoot);
    const claimed = new Set();
    const items = [];
    for (const family of Array.isArray(manifest?.families) ? manifest.families : []) {
      const files = [];
      for (const file of Array.isArray(family.files) ? family.files : []) {
        const full = path.resolve(toolRoot, String(file.sourcePath || ''));
        if (!isInside(fontRoot, full) || !FONT_EXT.test(full) || !fs.existsSync(full)) continue;
        claimed.add(full.toLowerCase());
        files.push({ weight: Number(file.weight) || weightOf(path.basename(full)), style: /italic|oblique/i.test(`${file.style || ''}${path.basename(full)}`) || family.isItalic ? 'italic' : 'normal', path: full });
      }
      if (!files.length) continue;
      items.push({
        id: `font:${family.id}`, category: 'font', name: family.displayName || family.id, cssFamily: `StudioFont-${family.id}`,
        defaultWeight: Number(family.defaultWeight) || files[0].weight, traits: family.traits || [],
        recommendedRegions: family.recommendedRegions || [], avoidRegions: family.avoidRegions || [],
        languageCoverage: family.languageCoverage || [], files,
      });
    }
    // 清单里没有登记的字体文件：按所在文件夹归为一个家族，文件夹名就是用户写的风格描述。
    // otf / ttf / woff / web 子目录里的同名文件是同一款字体的不同格式，只保留一份（优先 ttf）。
    const formatDir = /^(otf|ttf|woff2?|web|webfonts?|variable)$/i;
    const familyDir = (file) => path.relative(fontRoot, path.dirname(file)).split(path.sep).filter((part) => !formatDir.test(part)).join('/').toLowerCase();
    const stemOf = (file) => path.basename(file, path.extname(file)).replace(/\.(ttf|otf)$/i, '').toLowerCase();
    const claimedDirs = new Set([...claimed].map(familyDir));
    const claimedStems = new Set([...claimed].map((file) => `${familyDir(file)}|${stemOf(file)}`));
    const rank = (file) => (/\.ttf$/i.test(file) ? 0 : /\.otf$/i.test(file) ? 1 : /\.woff2$/i.test(file) ? 2 : 3);
    const loose = (await walk(fontRoot, (name) => FONT_EXT.test(name)))
      .filter((file) => !claimed.has(file.toLowerCase()) && !path.relative(fontRoot, file).split(path.sep).some((part) => /^variable$/i.test(part)))
      .filter((file) => !claimedDirs.has(familyDir(file)) && !claimedStems.has(`${familyDir(file)}|${stemOf(file)}`));
    const byDir = new Map();
    for (const file of loose) {
      const dir = familyDir(file);
      if (!byDir.has(dir)) byDir.set(dir, new Map());
      const stem = stemOf(file);
      const current = byDir.get(dir).get(stem);
      if (!current || rank(file) < rank(current)) byDir.get(dir).set(stem, file);
    }
    for (const [dir, stems] of byDir) {
      const relative = dir.split('/').filter(Boolean).map((part) => [...stems.values()][0].split(path.sep).find((segment) => segment.toLowerCase() === part) || part);
      const id = crypto.createHash('sha1').update(dir).digest('hex').slice(0, 10);
      const files = [...stems.values()].sort().map((file) => ({ weight: weightOf(path.basename(file)), style: /italic|oblique/i.test(path.basename(file)) ? 'italic' : 'normal', path: file }));
      items.push({
        id: `font:dir-${id}`, category: 'font', name: relative.at(-1) || path.basename(dir), cssFamily: `StudioFont-dir-${id}`,
        defaultWeight: files.find((file) => file.weight === 400 && file.style === 'normal')?.weight || files[0].weight,
        traits: relative.slice(0, -1).filter((part) => part !== '中英文'), recommendedRegions: [], avoidRegions: [],
        languageCoverage: relative[0] === '英文' ? ['英文'] : ['中文', '英文'], files,
      });
    }
    return items;
  }

  async function scan() {
    const { workspaceRoot, libraryRoot, fontRoot } = roots();
    for (const category of CATEGORIES) await fsp.mkdir(path.join(libraryRoot, category.dir), { recursive: true });
    const tagStore = await readTags(libraryRoot);
    const items = [];
    for (const category of CATEGORIES) {
      const dir = path.join(libraryRoot, category.dir);
      for (const file of await walk(dir, (name) => category.ext.test(name))) {
        const stat = await fsp.stat(file).catch(() => null);
        if (!stat) continue;
        const relative = path.relative(libraryRoot, file).split(path.sep).join('/');
        items.push({ id: `file:${relative}`, category: category.id, name: path.basename(file), path: file, relativePath: relative, size: stat.size, addedAt: stat.birthtime?.toISOString?.() || stat.mtime.toISOString() });
      }
    }
    items.push({ ...SYSTEM_FONT }, ...await fontItems(fontRoot));
    for (const item of items) {
      const record = tagStore.items[item.id] || {};
      item.tags = cleanTags(record.tags);
      item.note = String(record.note || '').slice(0, 400);
    }
    const counts = new Map();
    for (const item of items) for (const tag of item.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
    const tags = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')).map(([tag, count]) => ({ tag, count }));
    const value = { root: libraryRoot, workspaceRoot, indexPath: path.join(libraryRoot, INDEX_FILE), categories: [...CATEGORIES.map(({ id, label, dir }) => ({ id, label, dir: path.join(libraryRoot, dir) })), { id: 'font', label: '字体', dir: fontRoot }], items, tags };
    await writeIndex(value);
    return value;
  }

  function writeIndex(value) {
    const index = {
      schemaVersion: 1,
      说明: '用户在剪辑工作台资源库里收藏并打过标签的素材。制作视频时按 tags / note 匹配情绪、风格与用途；字体用 files[] 中的文件，默认微软雅黑。使用前复制到任务自己的目录，不要改动原文件。',
      libraryRoot: value.root,
      categories: Object.fromEntries(value.categories.map((entry) => [entry.id, entry.label])),
      tags: value.tags,
      items: value.items.map((item) => ({
        id: item.id, category: item.category, name: item.name, tags: item.tags, note: item.note || '',
        ...(item.path ? { path: item.path } : {}),
        ...(item.category === 'font' ? { cssFamily: item.cssFamily, system: Boolean(item.system), traits: item.traits, recommendedRegions: item.recommendedRegions, languageCoverage: item.languageCoverage, files: item.files } : {}),
      })),
    };
    const text = JSON.stringify(index, null, 1);
    if (text === lastIndexText) return writeChain;
    lastIndexText = text;
    writeChain = writeChain.then(async () => {
      await atomicWrite(path.join(value.root, INDEX_FILE), JSON.stringify({ ...index, updatedAt: new Date().toISOString() }, null, 1));
      const guide = path.join(value.root, GUIDE_FILE);
      if (!fs.existsSync(guide)) await atomicWrite(guide, GUIDE);
    }).catch(() => {});
    return writeChain;
  }

  async function pickFiles(title, filters) {
    const result = await dialog.showOpenDialog(getWindow(), { title, properties: ['openFile', 'multiSelections'], filters });
    return result.canceled ? [] : result.filePaths;
  }

  async function importFiles(request = {}) {
    const { libraryRoot } = roots();
    let sources = (Array.isArray(request.paths) ? request.paths : []).map(String).filter(Boolean);
    const wanted = categoryOf(request.category);
    if (!sources.length) {
      sources = await pickFiles(`导入到资源库${wanted ? ` · ${wanted.label}` : ''}`, [{ name: wanted ? wanted.label : '音频、图片和视频', extensions: wanted ? wanted.exts : [...new Set(CATEGORIES.flatMap((entry) => entry.exts))] }]);
    }
    if (sources.length > 200) throw new Error('一次最多导入 200 个文件。');
    const imported = [];
    const failed = [];
    for (const source of sources) {
      const natural = categoryForFile(source);
      let category = wanted && (wanted.ext.test(source)) ? wanted : categoryOf(natural);
      if (natural === 'font') { failed.push({ name: path.basename(source), error: '字体请放到 工具包/字体 目录，资源库会自动读取。' }); continue; }
      if (!category) { failed.push({ name: path.basename(source), error: '不支持的文件类型' }); continue; }
      if (isInside(libraryRoot, source)) { imported.push(source); continue; }
      try { imported.push(await copyInto(path.join(libraryRoot, category.dir), source)); } catch (error) { failed.push({ name: path.basename(source), error: error.message }); }
    }
    const tags = cleanTags(request.tags);
    if (tags.length && imported.length) {
      await mutateTags((store) => {
        for (const file of imported) {
          const id = `file:${path.relative(libraryRoot, file).split(path.sep).join('/')}`;
          const record = store.items[id] || {};
          store.items[id] = { ...record, tags: cleanTags([...(record.tags || []), ...tags]) };
        }
      });
    }
    return { imported, failed, library: await scan() };
  }

  async function mutateTags(mutate) {
    const { libraryRoot } = roots();
    const store = await readTags(libraryRoot);
    mutate(store);
    for (const [id, record] of Object.entries(store.items)) if (!cleanTags(record.tags).length && !String(record.note || '').trim()) delete store.items[id];
    store.updatedAt = new Date().toISOString();
    await atomicWrite(path.join(libraryRoot, TAG_FILE), JSON.stringify(store, null, 1));
  }

  async function tag(request = {}) {
    const id = String(request.id || '');
    if (!/^(file|font):/.test(id) || id.length > 600) throw new Error('资源编号无效。');
    await mutateTags((store) => {
      const record = store.items[id] || {};
      store.items[id] = {
        ...record,
        tags: request.tags === undefined ? cleanTags(record.tags) : cleanTags(request.tags),
        note: request.note === undefined ? String(record.note || '') : String(request.note || '').slice(0, 400),
      };
    });
    return scan();
  }

  async function remove(request = {}) {
    const { libraryRoot } = roots();
    const id = String(request.id || '');
    if (!id.startsWith('file:')) throw new Error('字体来自工具包，不能在这里删除；可以去掉它的标签。');
    const file = path.resolve(libraryRoot, id.slice(5));
    if (!isInside(libraryRoot, file) || file === libraryRoot) throw new Error('资源路径无效。');
    if (fs.existsSync(file)) await shell.trashItem(file);
    await mutateTags((store) => { delete store.items[id]; });
    return scan();
  }

  // 「我的素材」导入：复制到当前单元 素材/用户导入/，不覆盖同名文件。
  async function importUnitMaterials(request = {}) {
    const project = await resolveProject(String(request.projectId || ''));
    const unit = (project?.units || []).find((entry) => entry.id === request.unitId);
    if (!unit?.unitRoot) throw new Error('找不到当前单元。');
    if (isUnitBusy?.(project.id, unit.id)) throw new Error('这个单元正在制作中，请等制作结束再导入素材。');
    let sources = (Array.isArray(request.paths) ? request.paths : []).map(String).filter(Boolean);
    if (!sources.length) {
      sources = await pickFiles('导入素材到当前单元', [
        { name: '图片、视频、音频与文本', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'mp4', 'mov', 'mkv', 'webm', 'm4v', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'txt', 'md', 'pdf', 'docx', 'json', 'csv'] },
        { name: '所有文件', extensions: ['*'] },
      ]);
    }
    if (sources.length > 50) throw new Error('一次最多导入 50 个素材文件。');
    const target = path.join(unit.unitRoot, '素材', '用户导入');
    if (!isInside(unit.unitRoot, target)) throw new Error('素材目录越出当前单元。');
    const imported = [];
    const failed = [];
    for (const source of sources) {
      try { imported.push(await copyInto(target, source)); } catch (error) { failed.push({ name: path.basename(source), error: error.message }); }
    }
    return { imported, failed, folder: target };
  }

  const handlers = {
    'library:list': () => scan(),
    'library:import': (request) => importFiles(request || {}),
    'library:tag': (request) => tag(request || {}),
    'library:remove': (request) => remove(request || {}),
    'library:reveal': async (request) => {
      const { libraryRoot } = roots();
      const target = request?.path ? path.resolve(String(request.path)) : libraryRoot;
      if (!fs.existsSync(target)) throw new Error('文件不存在。');
      if (request?.path) shell.showItemInFolder(target);
      else await shell.openPath(target);
      return true;
    },
    'studio:import-unit-materials': (request) => importUnitMaterials(request || {}),
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (_event, request) => {
      try { return { ok: true, value: await handler(request) }; }
      catch (error) { return { ok: false, error: String(error?.message || error) }; }
    });
  }
  return { indexPath: () => path.join(roots().libraryRoot, INDEX_FILE) };
}

module.exports = { registerResourceLibrary, cleanTags, weightOf, categoryForFile, LIBRARY_DIR, INDEX_FILE };
