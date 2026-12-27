'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ordinaryPath, assertRecognizableMedia } = require('./atomic-artifacts.cjs');
const { atomicWriteJson } = require('./unit-render-harness.cjs');
const presenterLayoutGeometry = require('./presenter-layout-geometry.js');

const VIDEO_EXT = /\.(mp4|m4v|mov|mkv|webm|avi)$/i;
const MEDIA_EXT = /\.(mp4|mov|mkv|webm|mp3|wav|m4a|aac|flac)$/i;
const PRESENTER_MANIFEST = path.join('素材', '本单元口播', '口播主轨.json');

function inside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function realVideo(projectRoot, target) {
  if (!target || !inside(projectRoot, target) || !VIDEO_EXT.test(target)) return false;
  try {
    const stat = fs.lstatSync(target);
    return stat.isFile() && !stat.isSymbolicLink() && stat.size > 0;
  } catch { return false; }
}

function realMedia(projectRoot, target) {
  if (!target || !inside(projectRoot, target) || !MEDIA_EXT.test(target)) return false;
  try { const stat = fs.lstatSync(target); return stat.isFile() && !stat.isSymbolicLink() && stat.size > 0; }
  catch { return false; }
}

function usableNarrationMediaAlignment(unitRoot, alignment) {
  if (alignment?.schemaVersion !== 1 || !Number.isFinite(alignment.startMs)
      || !Number.isFinite(alignment.endMs) || alignment.endMs <= alignment.startMs) return null;
  const projectRoot = path.dirname(path.dirname(unitRoot));
  const source = path.resolve(unitRoot, String(alignment.mediaPath || ''));
  return realMedia(projectRoot, source) ? alignment : null;
}

function speechRangeForNarration(alignment, narration) {
  const source = (Array.isArray(alignment?.characters) ? alignment.characters : [])
    .filter((row) => row && typeof row.char === 'string'
      && Number.isFinite(row.startMs) && Number.isFinite(row.endMs) && row.endMs > row.startMs);
  const target = [...String(narration || '')].filter((char) => /[\p{L}\p{N}\p{S}\p{M}]/u.test(char));
  if (!source.length || !target.length || source.length * target.length > 4_000_000) return null;
  const n = source.length, m = target.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) {
    dp[i][j] = source[i].char === target[j]
      ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const matches = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (source[i].char === target[j]) { matches.push({ source: i, target: j }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  if (!matches.length || matches.length / m < .8 || matches[0].target !== 0
      || matches.at(-1).target !== m - 1) return null;
  const startMs = Number(source[matches[0].source].startMs);
  const endMs = Number(source[matches.at(-1).source].endMs);
  if (endMs <= startMs || startMs < alignment.startMs || endMs > alignment.endMs) return null;
  return { ...alignment, startMs, endMs, durationMs: endMs - startMs,
    matchedCharacters: matches.length, narrationCharacters: m };
}

function presenterOverlayForRender(unitRoot, overlay, alignment) {
  if (!overlay?.sourcePath || !overlay?.backgroundPath || alignment?.mediaType !== 'video') return overlay;
  const projectRoot = path.dirname(path.dirname(unitRoot));
  const presenter = path.resolve(unitRoot, overlay.sourcePath);
  const background = path.resolve(unitRoot, overlay.backgroundPath);
  const imported = path.resolve(unitRoot, String(alignment.mediaPath || ''));
  if (presenter.toLowerCase() === background.toLowerCase()
      && imported.toLowerCase() !== background.toLowerCase() && realVideo(projectRoot, imported)) {
    return { ...overlay, sourcePath: alignment.mediaPath, recoveredPresenterSource: true };
  }
  return overlay;
}

function backgroundChoices(unit) {
  const projectRoot = path.dirname(path.dirname(unit.unitRoot));
  const choices = [];
  const seen = new Set();
  const add = (file, kind, label) => {
    const target = path.resolve(String(file?.path || file || ''));
    if (!realVideo(projectRoot, target) || seen.has(target.toLowerCase())) return;
    seen.add(target.toLowerCase());
    choices.push({ path: target, kind, label });
  };
  if (unit.narrationAlignment?.mediaType === 'video' && unit.narrationAlignment.mediaPath) {
    add(path.resolve(unit.unitRoot, unit.narrationAlignment.mediaPath), 'imported', '导入的演讲视频（本单元片段）');
  }
  for (const file of unit.materials || []) add(file, 'provided', `用户提供：${file.relativePath || file.name}`);
  for (const file of unit.outputs || []) {
    if (/口播人物置顶/u.test(file.relativePath || file.name || '')) continue;
    add(file, 'animation', `已渲染动画：${file.relativePath || file.name}`);
  }
  return choices;
}

function run(executable, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('媒体处理超时。')); }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; if (stdout.length > 100000) stdout = stdout.slice(-100000); });
    child.stderr.on('data', (chunk) => { stderr += chunk; if (stderr.length > 16000) stderr = stderr.slice(-16000); });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`媒体处理失败（${code}）：${stderr.slice(-1600)}`));
    });
  });
}

async function probeVideo(ffprobe, file) {
  const result = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file]);
  const stream = JSON.parse(result.stdout).streams?.[0];
  const width = Number(stream?.width), height = Number(stream?.height);
  if (!(width > 0 && height > 0)) throw new Error(`视频没有可用画面：${file}`);
  return { width, height };
}

function even(value) { return Math.max(2, Math.floor(value / 2) * 2); }
function clamp(value, lower, upper) { return Math.max(lower, Math.min(upper, value)); }

function cropGeometry(source, layout, face, aspect) {
  return presenterLayoutGeometry.crop(source, layout, face, aspect);
}

function overlayGeometry(background, layout, size, customX = 50, customY = 50) {
  return presenterLayoutGeometry.calculate(background, layout, size, customX, customY);
}

function maskFilter(layout) {
  if (layout.startsWith('circle') || layout === 'center-bottom' || layout === 'custom') {
    return ",format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-W/2,Y-H/2),min(W,H)/2),255,0)'";
  }
  if (layout.startsWith('rounded') || layout.startsWith('split')) {
    return ",format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(max(abs(X-W/2)-(W/2-min(W,H)/12),0),max(abs(Y-H/2)-(H/2-min(W,H)/12),0)),min(W,H)/12),255,0)'";
  }
  return '';
}

// Split layouts shrink the whole background into a 16:9 panel beside the
// presenter, over a blurred and darkened copy of the same frame.
function backgroundFilter(bgSize, position) {
  const fill = `[0:v]scale=${bgSize.width}:${bgSize.height}:force_original_aspect_ratio=increase,crop=${bgSize.width}:${bgSize.height},setsar=1,setpts=PTS-STARTPTS`;
  const content = position.content;
  if (!content) return `${fill}[bg];`;
  const small = `${even(bgSize.width / 12)}:${even(bgSize.height / 12)}`;
  return `${fill},split[bgsrc][bgblur];`
    + `[bgblur]scale=${small},boxblur=4:2,scale=${bgSize.width}:${bgSize.height},eq=brightness=-0.22:saturation=0.75,setsar=1[backdrop];`
    + `[bgsrc]scale=${content.width}:${content.height},setsar=1${maskFilter('rounded')}[content];`
    + `[backdrop][content]overlay=${content.x}:${content.y}:format=auto[bg];`;
}

async function detectFace({ ffmpeg, python, detectorScript, source, startSeconds, temp }) {
  const still = path.join(temp, 'presenter-frame.jpg');
  await run(ffmpeg, ['-y', '-v', 'error', '-ss', String(startSeconds), '-i', source, '-frames:v', '1', still]);
  try {
    const result = await run(python, [detectorScript, still], 30000);
    return JSON.parse(result.stdout).face || null;
  } catch { return null; }
}

async function renderPresenter({ unitRoot, alignment, overlay, backgroundPath, outputPath, ffmpeg, ffprobe, python, detectorScript }) {
  const projectRoot = path.dirname(path.dirname(unitRoot));
  const voice = path.resolve(unitRoot, String(alignment?.mediaPath || ''));
  const presenter = path.resolve(unitRoot, String(overlay?.sourcePath || ''));
  if (!realVideo(projectRoot, presenter) || !realVideo(projectRoot, backgroundPath)) throw new Error('真人原片或底层视频不存在。');
  if (!realMedia(projectRoot, voice)) throw new Error('口播音轨不存在或原片无效。');
  const duration = (Number(alignment.endMs) - Number(alignment.startMs)) / 1000;
  if (!(duration > 0 && duration <= 3600)) throw new Error('口播单元时长无效。');
  const start = Number(alignment.startMs) / 1000;
  const layout = String(overlay.layout || '');
  if (!layout || layout === 'none') throw new Error('请先确认真人出镜位置。');
  const [presenterSize, backgroundSize] = await Promise.all([probeVideo(ffprobe, presenter), probeVideo(ffprobe, backgroundPath)]);
  const bgSize = { width: even(backgroundSize.width), height: even(backgroundSize.height) };
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'presenter-overlay-'));
  const temporaryOutput = path.join(temp, 'render.mp4');
  try {
    const face = await detectFace({ ffmpeg, python, detectorScript, source: presenter,
      startSeconds: presenter.toLowerCase() === voice.toLowerCase() ? start + Math.min(duration / 2, 1) : Math.min(duration / 2, 1), temp });
    const position = overlayGeometry(bgSize, layout, overlay.size, overlay.x, overlay.y);
    const crop = cropGeometry(presenterSize, layout, face, position.height / position.width);
    const backgroundStart = backgroundPath.toLowerCase() === voice.toLowerCase() ? start : 0;
    const presenterStart = presenter.toLowerCase() === voice.toLowerCase() ? start : 0;
    const filter = backgroundFilter(bgSize, position)
      + `[1:v]crop=${crop.width}:${crop.height}:${crop.x}:${crop.y},scale=${position.width}:${position.height},setsar=1${maskFilter(layout)},setpts=PTS-STARTPTS[person];`
      + `[bg][person]overlay=${position.x}:${position.y}:format=auto:shortest=1,format=yuv420p[out]`;
    const args = ['-y', '-v', 'error', '-stream_loop', '-1', '-ss', String(backgroundStart), '-i', backgroundPath,
      '-stream_loop', '-1', '-ss', String(presenterStart), '-i', presenter,
      '-ss', String(start), '-i', voice,
      '-filter_complex', filter, '-map', '[out]', '-map', '2:a:0', '-t', String(duration),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', temporaryOutput];
    await run(ffmpeg, args, Math.max(120000, duration * 15000));
    await probeVideo(ffprobe, temporaryOutput);
    await fsp.mkdir(path.dirname(outputPath), { recursive: true });
    const stagedOutput = path.join(path.dirname(outputPath), `.${path.basename(outputPath)}.pending`);
    try {
      await fsp.copyFile(temporaryOutput, stagedOutput);
      await fsp.rename(stagedOutput, outputPath);
    } catch (error) {
      await fsp.rm(stagedOutput, { force: true }).catch(() => {});
      throw error;
    }
    return { path: outputPath, startMs: alignment.startMs, endMs: alignment.endMs,
      durationMs: Math.round(duration * 1000), faceDetected: crop.faceDetected,
      crop, position, layout, backgroundPath, presenterPath: presenter };
  } finally { await fsp.rm(temp, { recursive: true, force: true }); }
}

async function readOptionalJson(root, file) {
  try {
    await ordinaryPath(root, file);
    return JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function encodePresenterClip({ clip, source, target, fps, ffmpeg }) {
  const temporary = `${target}.${crypto.randomUUID()}.mp4`;
  const duration = (clip.endMs - clip.startMs) / 1000;
  try {
    await run(ffmpeg, ['-v', 'error', '-ss', String(clip.sourceInMs / 1000), '-i', source,
      '-map', '0:v:0', '-an', '-sn', '-dn', '-vf',
      `trim=duration=${(clip.sourceOutMs - clip.sourceInMs) / 1000},setpts=(PTS-STARTPTS)/${clip.speed},fps=${fps},scale=trunc(iw/2)*2:trunc(ih/2)*2`,
      '-t', String(duration), '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', temporary],
    Math.max(120000, duration * 3000));
    await assertRecognizableMedia(temporary);
    await fsp.rename(temporary, target);
  } finally { await fsp.unlink(temporary).catch(() => {}); }
}

async function readPresenterTrack(project, unitId) {
  const studio = path.join(project.projectRoot, '剪辑工作台');
  const saved = await readOptionalJson(project.projectRoot, path.join(studio, '剪辑工程.json'));
  if (saved) {
    if (saved.projectId !== project.id) return null;
    const main = saved.tracks?.find(track => track.type === 'main');
    if (main?.hidden) return null;
    const clips = (main?.clips || []).filter(clip => clip.unitId === unitId).map(clip => {
      const source = saved.sources?.[clip.sourceId];
      const speed = clip.speed || 1;
      return { kind: clip.type === 'media' ? clip.kind || source?.kind : clip.type, path: source?.path,
        startMs: Math.round(clip.start), endMs: Math.round(clip.start + (clip.out - clip.in) / speed),
        sourceInMs: Math.round(clip.in), sourceOutMs: Math.round(clip.out), speed };
    }).filter(clip => Number.isFinite(clip.startMs) && Number.isFinite(clip.endMs) && clip.endMs > clip.startMs);
    if (!clips.length) return null;
    return { fps: saved.canvas?.fps, clips, originMs: Math.min(...clips.map(clip => clip.startMs)),
      endMs: Math.max(...clips.map(clip => clip.endMs)) };
  }
  const timeline = await readOptionalJson(project.projectRoot, path.join(studio, '时间线.json'));
  if (timeline?.projectId !== project.id) return null;
  const timelineUnit = timeline.units?.find(entry => entry.unitId === unitId);
  const main = timeline.tracks?.find(track => track.type === 'main');
  if (!timelineUnit || main?.hidden) return null;
  return { fps: timeline.canvas?.fps, clips: main?.clips?.filter(clip => clip.unitId === unitId) || [],
    originMs: timelineUnit.timelineStartMs, endMs: timelineUnit.timelineEndMs };
}

async function stageTimelinePresenter({ project, unit, jobRoot, workspaceRoot }) {
  const manifestPath = path.join(jobRoot, PRESENTER_MANIFEST);
  const folder = path.dirname(manifestPath);
  const existing = await readOptionalJson(jobRoot, manifestPath);
  const track = await readPresenterTrack(project, unit.id);
  const { originMs, endMs } = track || {};
  const mainClips = Number.isFinite(originMs) && Number.isFinite(endMs) && endMs > originMs
    ? track.clips.filter(clip => clip.kind === 'video') : [];
  const fps = clamp(Math.round(Number(track?.fps) || 30), 1, 120);
  const ffmpeg = path.join(workspaceRoot, '自媒体口播神器', 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe');
  const clips = [];
  for (const clip of mainClips.sort((a, b) => a.startMs - b.startMs)) {
    const { startMs, endMs: clipEnd, sourceInMs, sourceOutMs, speed = 1 } = clip;
    if (![startMs, clipEnd, sourceInMs, sourceOutMs, speed].every(Number.isFinite) || speed <= 0
        || startMs < originMs || clipEnd > endMs || clipEnd <= startMs || sourceInMs < 0 || sourceOutMs <= sourceInMs
        || typeof clip.path !== 'string' || !path.isAbsolute(clip.path) || !realVideo(project.projectRoot, clip.path)) continue;
    const source = path.resolve(clip.path);
    const stat = await ordinaryPath(project.projectRoot, source);
    const revision = crypto.createHash('sha256').update(JSON.stringify([
      source, stat.mtimeMs, stat.size, sourceInMs, sourceOutMs, speed, clipEnd - startMs, fps,
    ])).digest('hex').slice(0, 16);
    const name = `主轨口播-${revision}.mp4`;
    const target = path.join(folder, name);
    await fsp.mkdir(folder, { recursive: true });
    await ordinaryPath(jobRoot, folder);
    if (!realVideo(jobRoot, target)) await encodePresenterClip({ clip: { ...clip, speed }, source, target, fps, ffmpeg });
    clips.push({ path: name, startMs: startMs - originMs, endMs: clipEnd - originMs, sourceInMs, sourceOutMs, speed });
  }
  if (!clips.length) {
    if (existing) await fsp.unlink(manifestPath);
    return null;
  }
  const manifest = { schemaVersion: 1, unitId: unit.id, timelineOriginMs: originMs,
    durationMs: endMs - originMs, fps, clips };
  const revision = crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  if (existing?.revision !== revision) await atomicWriteJson(manifestPath, { ...manifest, revision });
  return { revision, files: presenterReferences(folder, clips) };
}

function presenterReferences(folder, clips) {
  return clips.map(({ path: name }, index) => ({ path: path.join(folder, name),
    name: clips.length === 1 ? '时间线中的本单元口播视频' : `时间线中的本单元口播视频 · 片段 ${index + 1}`,
    kind: 'video', origin: 'timeline' }));
}

async function timelinePresenterInput(job) {
  if (job.kind !== 'unit-render-job') return '';
  const manifestPath = path.join(job.projectRoot, PRESENTER_MANIFEST);
  const manifest = await readOptionalJson(job.projectRoot, manifestPath);
  if (manifest?.schemaVersion !== 1 || manifest.unitId !== job.taskMetadata?.unitId || !manifest.clips?.length) return '';
  const folder = path.dirname(manifestPath);
  const available = [];
  for (const clip of manifest.clips) {
    const target = path.join(folder, clip.path);
    if (path.basename(clip.path) !== clip.path || !realVideo(job.projectRoot, target)) continue;
    await ordinaryPath(job.projectRoot, target);
    available.push(`${clip.startMs}–${clip.endMs}ms：${target}`);
  }
  if (!available.length) return '';
  return [
    `工作台已提供当前单元口播主轨的真实视频。先读取 ${manifestPath}，按方案直接用这些视频制作真人全屏、窗口、抠像或其他出镜效果。`,
    `下列时间以主轨单元起点为 0ms（单元长 ${manifest.durationMs}ms）。每个文件从自身 0ms 播放，已应用主轨裁切和变速。若任务仅覆盖单元的一部分，按该任务在单元中的归属截取对应画面。`,
    ...available,
    '逐字对齐用于找口播卡点，真人画面从以上文件读取。需要看画面时可直接从文件抽取代表帧。已覆盖的时段无需用户再次提供真人素材。片段已静音，成片口播音轨由时间线保留。',
    '正式工程用任务内相对路径引用视频。若最终工程直接使用这些视频，须将所用文件列入最终代码清单。',
  ].join('\n');
}

function waitsForTimelinePresenter(state) {
  if (state?.status !== 'waiting_materials') return false;
  const isPresenter = (text) => /(?:真人|讲者|主讲人|口播主轨|口播原片|本单元口播)/u.test(text);
  if (state.materialRequests?.length) return state.materialRequests.every(request =>
    request.kind === 'video' && isPresenter(request.title));
  const blockers = state.preflight?.hardBlockers;
  return state.phase === 'preflight' && Boolean(blockers?.length) && blockers.every(blocker =>
    blocker.code === 'missing_required_real_media' && isPresenter(`${blocker.detail} ${blocker.requiredAction}`));
}

module.exports = { backgroundChoices, usableNarrationMediaAlignment, speechRangeForNarration, PRESENTER_MANIFEST,
  stageTimelinePresenter, timelinePresenterInput, waitsForTimelinePresenter,
  presenterOverlayForRender, cropGeometry, overlayGeometry, renderPresenter };
