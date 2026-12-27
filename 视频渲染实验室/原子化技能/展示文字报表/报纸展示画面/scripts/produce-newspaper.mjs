import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
const inputPath = value('--input');
const outputPath = value('--out');
if (!inputPath || !outputPath) {
  console.error('用法 node scripts/produce-newspaper.mjs --input 输入.json --out 实验目录 [--resume] [--check-only] [--engine CLI路径]');
  process.exit(1);
}

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}
function inside(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
function run(command, parameters, cwd, capture = false) {
  const result = spawnSync(command, parameters, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 20 * 1024 * 1024,
    stdio: capture ? 'pipe' : 'inherit' });
  requireThat(!result.error && result.status === 0, `${command} 失败 ${result.error?.message || result.stderr || result.status}`);
  return result.stdout;
}
function enginePath() {
  if (value('--engine')) return path.resolve(value('--engine'));
  const require = createRequire(import.meta.url);
  try { return path.join(path.dirname(require.resolve('hyperframes/package.json')), 'dist/cli.js'); }
  catch { /* Use a previously installed local CLI cache without network access. */ }
  const cache = path.join(process.env.LOCALAPPDATA || '', 'npm-cache/_npx');
  if (fs.existsSync(cache)) {
    for (const entry of fs.readdirSync(cache)) {
      const folder = path.join(cache, entry, 'node_modules/hyperframes');
      const manifest = path.join(folder, 'package.json');
      if (fs.existsSync(manifest) && JSON.parse(fs.readFileSync(manifest)).version === '0.9.8') return path.join(folder, 'dist/cli.js');
    }
  }
  throw new Error('没有本地 HyperFrames 0.9.8。先安装母工程 package.json 的依赖，或用 --engine 指向已安装的 dist/cli.js。');
}

function validate(config) {
  const { width, height } = config.canvas;
  requireThat(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0, '画布尺寸无效');
  requireThat(Number.isFinite(config.duration) && config.duration >= 4 && config.duration <= 120, '时长应在4至120秒');
  requireThat(config.contentOrigin?.trim(), '需要记录文字来源');
  requireThat(config.blocks.length === 0 || config.imageAudit?.approvedClearedBase === true, '混排版必须先确认整页同字号已清空');
  const fontGroups = Object.values(config.groups);
  for (const group of fontGroups) {
    requireThat(group.source === 'local' && group.clearedAcrossWholePage === true, '每个本地字号组必须整页清空后统一重排');
    requireThat(group.fontFamily === 'NewspaperLocal' && group.fontSize >= 16, '本地字体或字号无效');
    for (const raster of config.rasterTextGroups) {
      requireThat(raster.estimatedFontSize != null && Math.abs(raster.estimatedFontSize - group.fontSize) > 3,
        '同等或近似字号存在AI与本地混用，请清空整个字号组并重新排版');
    }
  }
  const mother = path.join(root, '复现代码/HyperFrames');
  const defaultImage = path.resolve(mother, config.image);
  const inputFolder = path.dirname(path.resolve(inputPath));
  const sourceImage = [path.resolve(inputFolder, config.image), path.resolve(inputFolder, '..', config.image), defaultImage].find(file => fs.existsSync(file));
  requireThat(fs.existsSync(sourceImage), `缺少整页生图素材 ${config.image}`);
  requireThat(!path.isAbsolute(config.image) && !config.image.includes('..') && config.image.startsWith('assets/'), '图片路径必须在工程 assets 中');
  const ids = new Set();
  for (const block of config.blocks) {
    requireThat(!ids.has(block.id), '正文标识重复'); ids.add(block.id);
    requireThat(!['newspaper', 'paper', 'artwork', 'text-layer', 'marks', 'annotations'].includes(block.id), '正文标识与内部图层重名');
    requireThat(config.groups[block.group], `缺少字号组 ${block.group}`);
    requireThat(block.text.trim(), '正文为空');
    const b = block.box;
    requireThat([b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0 && b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `${block.id} 版面范围无效`);
  }
  for (const action of config.actions) {
    requireThat(['highlight', 'underline', 'circle', 'callout', 'extract', 'insert'].includes(action.type), '标注模式无效');
    const block = config.blocks.find(item => item.id === action.block);
    requireThat(block && action.target?.length, '缺少目标正文');
    const matches = block.text.split(action.target).length - 1;
    requireThat(action.occurrence == null || (Number.isInteger(action.occurrence) && action.occurrence >= 0), 'occurrence应为从0开始的整数');
    requireThat(matches > (action.occurrence ?? 0), `目标文字不存在 ${action.target}`);
    requireThat(matches === 1 || Number.isInteger(action.occurrence), '目标文字重复，需要指定从0开始的 occurrence');
    requireThat(action.at >= config.camera.at + 1.2 && action.at + 1.5 < config.duration, '标注应在镜头稳定后开始，并保留阅读时间');
    if (action.noteBox) {
      requireThat(action.note?.trim(), '批注内容为空');
      const n = action.noteBox;
      requireThat(n.x >= 0 && n.y >= 0 && n.width > 0 && n.height > 0 && n.x + n.width <= width && n.y + n.height <= height, '批注窗口越界');
      requireThat(action.shiftBlocks?.length > 0, '批注窗口出现前需要移开占位正文');
      for (const id of action.shiftBlocks) {
        const b = config.blocks.find(item => item.id === id)?.box;
        requireThat(b && action.shiftBy > 0 && b.y + action.shiftBy >= n.y + n.height && b.y + b.height + action.shiftBy <= height, '腾位后正文重叠或超出报纸');
      }
    }
  }
  requireThat(Number.isFinite(config.camera.scale) && config.camera.scale >= 1 && config.camera.scale <= 4, '放大倍数无效');
  return sourceImage;
}

async function inspectProject(project, cli, config, checks) {
  const require = createRequire(cli);
  const puppeteer = require('puppeteer-core');
  const browserCache = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const browserEntries = fs.existsSync(browserCache) ? fs.readdirSync(browserCache).filter(name => /^chromium-\d+$/.test(name)).sort().reverse() : [];
  const candidates = [process.env.CHROME_PATH, ...browserEntries.map(name => path.join(browserCache, name, 'chrome-win64/chrome.exe')),
    path.join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe')].filter(Boolean);
  const executablePath = candidates.find(file => fs.existsSync(file));
  requireThat(executablePath, '需要可用的本地Chrome，设置 CHROME_PATH 后重试');
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(project, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!inside(project, file) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404); response.end(); return; }
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf' };
    response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  const errors = [];
  const snapshots = [];
  try {
    browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-gpu'] });
    const page = await browser.newPage();
    await page.setViewport({ width: config.canvas.width, height: config.canvas.height, deviceScaleFactor: 1 });
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'networkidle0' });
    await page.evaluate(() => document.fonts.ready);
    const measured = await page.evaluate(() => window.measureNewspaper());
    config.actions.forEach((action, index) => { action.lineRects = measured[index]; });
    fs.writeFileSync(path.join(project, 'content.js'), `window.NEWSPAPER = ${JSON.stringify(config, null, 2)};\n`);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.evaluate(() => document.fonts.ready);
    const times = [...new Set([.7, 2.9, 4.1, 5.3, 7.3, config.duration - .2])].filter(time => time < config.duration);
    for (const time of times) {
      await page.evaluate(time => { window.__timelines.newspaper.seek(time, false); }, time);
      const qa = await page.evaluate(() => window.newspaperQA());
      errors.push(...qa.errors);
      requireThat(qa.imageLoaded, '整页底图未加载');
      requireThat(Math.abs(qa.imageAspect / (config.canvas.width / config.canvas.height) - 1) < .02, '底图与画布比例不符，需要重新生图或重新规划版面');
      const filename = `${time.toFixed(1)}s.png`;
      await page.screenshot({ path: path.join(checks, filename) });
      const regions = await page.evaluate(() => window.newspaperExportRegions());
      snapshots.push({ time, file: filename, regions });
    }
    // Seeking backwards must yield exactly the same rendered frame.
    const frameAt = async time => {
      await page.evaluate(time => { window.__timelines.newspaper.seek(time, false); }, time);
      return crypto.createHash('sha256').update(await page.screenshot()).digest('hex');
    };
    const forward = await frameAt(5.3);
    await frameAt(.7);
    const backward = await frameAt(5.3);
    requireThat(forward === backward, '时间线跳转复现不一致');
    requireThat(errors.length === 0, [...new Set(errors)].join('\n'));
    return { snapshots, seekRepeatable: true, errors: [] };
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

try {
  const config = JSON.parse(fs.readFileSync(path.resolve(inputPath), 'utf8').replace(/^\uFEFF/, ''));
  const sourceImage = validate(config);
  const output = path.resolve(outputPath);
  const mother = path.join(root, '复现代码/HyperFrames');
  requireThat(!inside(mother, output) && !inside(output, mother), '输出必须与母工程独立');
  const digest = crypto.createHash('sha256').update(JSON.stringify(config)).digest('hex');
  const stateFile = path.join(output, 'input.sha256');
  if (fs.existsSync(output)) {
    requireThat(args.includes('--resume') && fs.existsSync(stateFile) && fs.readFileSync(stateFile, 'utf8') === digest, '输出目录已存在。相同输入可用 --resume 恢复，其他任务请用新目录。');
  }
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(stateFile, digest);
  const project = path.join(output, '复现代码/HyperFrames');
  fs.cpSync(mother, project, { recursive: true, filter: source => !['outputs', 'node_modules', '.hyperframes', 'inputs'].includes(path.basename(source)) });
  fs.mkdirSync(path.dirname(path.join(project, config.image)), { recursive: true });
  fs.copyFileSync(sourceImage, path.join(project, config.image));
  fs.writeFileSync(path.join(project, 'content.js'), `window.NEWSPAPER = ${JSON.stringify(config, null, 2)};\n`);
  fs.writeFileSync(path.join(output, 'input.json'), `${JSON.stringify(config, null, 2)}\n`);
  const htmlPath = path.join(project, 'index.html');
  let html = fs.readFileSync(htmlPath, 'utf8');
  html = html.replace(/data-width="\d+"/, `data-width="${config.canvas.width}"`)
    .replace(/data-height="\d+"/, `data-height="${config.canvas.height}"`)
    .replace(/data-duration="[\d.]+"/, `data-duration="${config.duration}"`)
    .replace(/content="width=\d+, height=\d+"/, `content="width=${config.canvas.width}, height=${config.canvas.height}"`);
  fs.writeFileSync(htmlPath, html);
  const cli = enginePath();
  run(process.execPath, [cli, 'lint', '.'], project);
  const checks = path.join(output, '复现代码/检查帧');
  fs.mkdirSync(checks, { recursive: true });
  const qa = await inspectProject(project, cli, config, checks);
  fs.writeFileSync(path.join(output, '机器验收.json'), `${JSON.stringify({ inputHash: digest, ...qa }, null, 2)}\n`);
  if (args.includes('--check-only')) { console.log(`检查通过 ${output}`); process.exit(0); }
  const renders = path.join(output, '渲染结果');
  fs.mkdirSync(renders, { recursive: true });
  const movie = path.join(renders, '报纸展示.mp4');
  run(process.execPath, [cli, 'render', '.', '--quality', 'high', '--fps', '30', '--workers', '1', '--output', movie], project);
  const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', movie], project, true));
  const video = probe.streams.find(stream => stream.codec_type === 'video');
  requireThat(video?.width === config.canvas.width && video.height === config.canvas.height && video.avg_frame_rate === '30/1', '输出画幅或帧率不符');
  requireThat(Math.abs(Number(probe.format.duration) - config.duration) < .15, '成片时长不符');
  requireThat(!probe.streams.some(stream => stream.codec_type === 'audio'), '成片出现非预期音轨');
  const exportedChecks = [];
  for (const time of [.7, 5.3, config.duration - .2]) {
    const actual = path.join(checks, `成片${time.toFixed(1)}s.png`);
    run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(time), '-i', movie, '-frames:v', '1', actual], project, true);
    const expected = path.join(checks, `${time.toFixed(1)}s.png`);
    // Compare each export frame with the matching browser preview after H.264 compression.
    const regions = qa.snapshots.find(snapshot => snapshot.time === time).regions;
    const scores = [null, ...regions].map(region => {
      const crop = region ? `crop=${region.width}:${region.height}:${region.x}:${region.y},` : '';
      const filter = `[0:v]${crop}format=gray[a];[1:v]${crop}format=gray[b];[a][b]ssim`;
      const comparison = spawnSync('ffmpeg', ['-hide_banner', '-i', expected, '-i', actual, '-lavfi', filter, '-f', 'null', '-'],
        { encoding: 'utf8', windowsHide: true });
      const score = Number(comparison.stderr?.match(/All:([\d.]+)/)?.[1]);
      requireThat(comparison.status === 0 && score >= (region ? .95 : .98), `导出帧与预览不一致 ${time}s SSIM=${score}`);
      return { region, ssim: score };
    });
    exportedChecks.push({ time, file: path.basename(actual), scores });
  }
  fs.writeFileSync(path.join(output, '机器验收.json'), `${JSON.stringify({ inputHash: digest, ...qa, media: probe, exportedChecks }, null, 2)}\n`);
  console.log(`完成 ${movie}`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
