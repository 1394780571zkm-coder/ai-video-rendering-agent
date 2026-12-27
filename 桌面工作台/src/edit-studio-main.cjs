'use strict';

// 剪辑工作台（主进程）：读取已对齐口播的项目、保存剪辑工程与逐字时间线、
// 为预览生成代理/波形/缩略图，并把时间线合成为最终 MP4。
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { VIDEO_EXT, mediaFile, numberOr, clamp, run } = require('./studio-media.cjs');
const { WorkspaceReadClient } = require('./workspace-read-client.cjs');
const { videoEncoderArgs, sequentialLayers, canCopySource, defaultExportPath, uniqueExportPath } = require('./edit-studio-export.cjs');
const { readCreativeIntentStore } = require('../../文稿编辑器/src/creative-intent-store.cjs');

const STUDIO_DIR = '剪辑工作台';
const PROJECT_FILE = '剪辑工程.json';
const TIMELINE_FILE = '时间线.json';
async function atomicWrite(file, text) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(temporary, text, 'utf8');
  await fsp.rename(temporary, file);
}

async function renameExportWithRetry(source, target, { maxAttempts = 6, baseDelayMs = 150 } = {}) {
  let finalTarget = uniqueExportPath(target);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await fsp.rename(source, finalTarget);
      return finalTarget;
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES', 'EEXIST'].includes(error?.code) || attempt === maxAttempts - 1) {
        throw error;
      }
      if (fs.existsSync(finalTarget)) {
        finalTarget = uniqueExportPath(target);
      }
      await new Promise(resolve => setTimeout(resolve, baseDelayMs * (attempt + 1)));
    }
  }
  return finalTarget;
}

function seconds(ms) {
  return (Math.max(0, Number(ms) || 0) / 1000).toFixed(3);
}

function evenSize(value) {
  return Math.max(2, Math.round(value / 2) * 2);
}

function atempoChain(speed) {
  const filters = [];
  let remaining = clamp(Number(speed) || 1, 0.1, 10);
  while (remaining > 2.0001) { filters.push('atempo=2'); remaining /= 2; }
  while (remaining < 0.4999) { filters.push('atempo=0.5'); remaining /= 0.5; }
  if (Math.abs(remaining - 1) > 0.0001) filters.push(`atempo=${remaining.toFixed(5)}`);
  return filters;
}

// 与预览中 CSS filter 的 brightness/contrast/saturate/hue-rotate 对应。
function colorFilterChain(color = {}, enable = '') {
  const brightness = clamp(numberOr(color.brightness, 0), -100, 100);
  const contrast = clamp(numberOr(color.contrast, 0), -100, 100);
  const saturation = clamp(numberOr(color.saturation, 0), -100, 100);
  const hue = clamp(numberOr(color.hue, 0), -100, 100);
  const timeline = enable ? `:enable='${enable}'` : '';
  const chain = [];
  if (brightness) {
    const k = (1 + brightness / 100 * 0.6).toFixed(4);
    chain.push(`colorchannelmixer=rr=${k}:gg=${k}:bb=${k}${timeline}`);
  }
  if (contrast || saturation) {
    chain.push(`eq=contrast=${(1 + contrast / 100 * 0.7).toFixed(4)}:saturation=${(1 + saturation / 100).toFixed(4)}${timeline}`);
  }
  if (hue) chain.push(`hue=h=${(hue * 1.8).toFixed(2)}${timeline}`);
  return chain;
}

function registerEditStudio({ ipcMain, dialog, shell, getWindow, findWorkspaceRoot, resolveProject,
  getUserDataPath = () => require('electron').app.getPath('userData') }) {
  const pending = new Map();
  const mediaWorker = new WorkspaceReadClient({
    workerPath: path.join(__dirname, 'studio-media-worker.cjs'),
    onProgress: payload => send('studio:proxy-progress', payload),
  });
  let mediaTools;
  async function preview(method, file, projectId, cacheOnly = false, rebuild = false) {
    const cacheRoot = method === 'probe' || method === 'encoder' ? null : (await projectContext(projectId)).cacheRoot;
    mediaTools ||= tools();
    return mediaWorker.run({ method, file, cacheRoot, cacheOnly, rebuild, tools: mediaTools });
  }
  const probe = file => preview('probe', file);
  const selectVideoEncoder = () => (encoderPromise ||= preview('encoder').catch(error => {
    encoderPromise = null;
    throw error;
  }));
  let exportRun = null;
  let encoderPromise;

  const exportSettingsPath = () => path.join(getUserDataPath(), 'studio-export-settings.json');

  async function exportDirectory(context) {
    try {
      const settings = JSON.parse(await fsp.readFile(exportSettingsPath(), 'utf8'));
      if (typeof settings.directory === 'string' && path.isAbsolute(settings.directory)) return settings.directory;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    return path.join(context.studioRoot, '导出');
  }

  async function rememberExportPath(file) {
    await atomicWrite(exportSettingsPath(), JSON.stringify({ directory: path.dirname(file) }));
  }

  function tools() {
    const workspaceRoot = findWorkspaceRoot();
    if (!workspaceRoot) throw new Error('找不到工作区，无法调用本地视频工具。');
    const bin = path.join(workspaceRoot, '自媒体口播神器', 'tools', 'ffmpeg', 'bin');
    const ffmpeg = path.join(bin, 'ffmpeg.exe');
    const ffprobe = path.join(bin, 'ffprobe.exe');
    if (!fs.existsSync(ffmpeg) || !fs.existsSync(ffprobe)) throw new Error('缺少本地 ffmpeg，请检查 自媒体口播神器/tools/ffmpeg。');
    return { ffmpeg, ffprobe };
  }

  function send(channel, payload) {
    const window = getWindow();
    if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
  }

  async function projectContext(projectId) {
    const project = await resolveProject(String(projectId || ''));
    if (!project?.projectRoot) throw new Error('找不到当前项目。');
    const studioRoot = path.join(project.projectRoot, STUDIO_DIR);
    return { project, studioRoot, cacheRoot: path.join(studioRoot, '.cache') };
  }

  function once(key, create) {
    if (pending.has(key)) return pending.get(key);
    const promise = create().finally(() => pending.delete(key));
    pending.set(key, promise);
    return promise;
  }

  async function load(projectId) {
    const { project, studioRoot } = await projectContext(projectId);
    const documentPath = path.join(studioRoot, PROJECT_FILE);
    let saved = null;
    try { saved = JSON.parse(await fsp.readFile(documentPath, 'utf8')); } catch {}
    // Overlap the first decoder probe with unit and transcript I/O. The media
    // worker shares in-flight probes and keys results by path, size and mtime.
    const firstClip = saved?.tracks?.find(track => track.type === 'main' && !track.hidden)?.clips?.[0];
    const firstFile = saved?.sources?.[firstClip?.sourceId]?.path;
    if (firstFile) void probe(firstFile).catch(() => {});
    const units = await Promise.all((Array.isArray(project.units) ? project.units : []).map(async (unit) => {
      const alignment = unit.narrationMediaAlignment || null;
      const mediaPath = alignment?.mediaPath ? path.resolve(unit.unitRoot, String(alignment.mediaPath)) : '';
      const outputs = [];
      const visit = (items) => {
        for (const item of Array.isArray(items) ? items : []) {
          if (Array.isArray(item?.files)) visit(item.files);
          const file = String(item?.path || '');
          if (file && VIDEO_EXT.test(file)) outputs.push({ path: file, name: item.relativePath || item.name || path.basename(file), modifiedAt: item.modifiedAt || '' });
        }
      };
      visit(unit.outputs);
      if (unit.presenterRenderedVideoPath && !outputs.some((entry) => entry.path === unit.presenterRenderedVideoPath)) {
        outputs.push({ path: unit.presenterRenderedVideoPath, name: path.basename(unit.presenterRenderedVideoPath), modifiedAt: '' });
      }
      outputs.sort((a, b) => String(b.modifiedAt).localeCompare(String(a.modifiedAt)));
      const intents = await readCreativeIntentStore({ unitRoot: unit.unitRoot, narration: unit.narration || '' });
      return {
        unitId: unit.id, order: unit.order, title: unit.title || '', unitRoot: unit.unitRoot,
        narration: unit.narration || '',
        aligned: Boolean(alignment && mediaPath),
        textMatches: Boolean(unit.narrationAlignment),
        mediaPath, mediaType: alignment?.mediaType || '',
        startMs: numberOr(alignment?.startMs, 0), endMs: numberOr(alignment?.endMs, 0),
        alignedText: String(alignment?.text || ''),
        presenterSelections: intents.intents.filter(intent => intent.mode === 'on_camera' && intent.status === 'confirmed')
          .map(({ intentId, start, end, sourceText }) => ({ intentId, start, end, sourceText })),
        characters: Array.isArray(alignment?.characters) ? alignment.characters
          .filter((row) => row && typeof row.char === 'string' && Number.isFinite(Number(row.startMs)) && Number.isFinite(Number(row.endMs)))
          .map((row) => ({ char: row.char, startMs: Number(row.startMs), endMs: Number(row.endMs) })) : [],
        outputs,
      };
    }));
    let completedMedia = null;
    if (units.some(unit => !unit.aligned) || !units.length || !saved?.tracks?.find(track => track.type === 'main')?.clips?.length) {
      const folder = path.join(studioRoot, '口播导入');
      const draft = await fsp.readFile(path.join(folder, '口播流程.json'), 'utf8').then(JSON.parse).catch(() => null);
      const media = draft?.media;
      const file = typeof media?.mediaPath === 'string' ? path.resolve(folder, media.mediaPath) : '';
      if (draft?.phase === 'complete' && file && path.dirname(file) === folder && media.durationMs > 0 &&
          (await fsp.stat(file).catch(() => null))?.isFile()) {
        completedMedia = { path: file, name: draft.sourceName, durationMs: media.durationMs, hasVideo: media.hasVideo };
        if (!saved?.tracks?.find(track => track.type === 'main')?.clips?.length) {
          const previous = await fsp.readFile(path.join(folder, '口播剪辑工程.json'), 'utf8').then(JSON.parse).catch(() => null);
          if (previous?.mediaPath === media.mediaPath && previous.document?.projectId === project.id) {
            completedMedia.document = previous.document;
          }
        }
      }
    }
    let bilingualCues = [];
    const srtPath = path.join(project.projectRoot, '中英双语精校字幕.srt');
    const srtRaw = await fsp.readFile(srtPath, 'utf8').catch(() => '');
    if (srtRaw) {
      const parseTs = (t) => {
        const m = /^(\d+):(\d+):(\d+)[,.](\d+)$/.exec(t.trim());
        return m ? ((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, '0').slice(0, 3))) : 0;
      };
      for (const block of srtRaw.replace(/^\uFEFF/, '').split(/\r?\n\r?\n+/)) {
        const lines = block.trim().split(/\r?\n/);
        if (lines.length < 3) continue;
        const tm = lines[1].split('-->');
        if (tm.length !== 2) continue;
        bilingualCues.push({
          start: parseTs(tm[0]),
          end: parseTs(tm[1]),
          zh: (lines[2] || '').trim(),
          en: (lines[3] || '').trim(),
        });
      }
    }
    return {
      projectId: project.id, projectName: project.name || project.id, projectRoot: project.projectRoot,
      studioRoot, documentPath, timelinePath: path.join(studioRoot, TIMELINE_FILE), saved, units, completedMedia, bilingualCues,
      missingGeneratedPaths: Object.values(saved?.sources || {}).filter(source => source?.origin === 'unit-output' && !fs.existsSync(source.path)).map(source => source.path),
    };
  }

  async function save(projectId, document, timeline) {
    const { studioRoot } = await projectContext(projectId);
    if (!document || typeof document !== 'object' || !Array.isArray(document.tracks)) throw new Error('剪辑工程数据无效。');
    const text = JSON.stringify(document);
    if (text.length > 20_000_000) throw new Error('剪辑工程过大，无法保存。');
    await atomicWrite(path.join(studioRoot, PROJECT_FILE), JSON.stringify(document, null, 1));
    if (timeline && typeof timeline === 'object') await atomicWrite(path.join(studioRoot, TIMELINE_FILE), JSON.stringify(timeline, null, 1));
    return { savedAt: new Date().toISOString() };
  }

  async function writeTextImage(cacheRoot, dataUrl) {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
    if (!match) throw new Error('文字图层渲染结果无效。');
    const bytes = Buffer.from(match[1], 'base64');
    const file = path.join(cacheRoot, 'text', `${crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 20)}.png`);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) await fsp.writeFile(file, bytes);
    return file;
  }

  async function buildSequentialExport(plan, context, encoder, allowCopy) {
    const layers = sequentialLayers(plan);
    if (!layers) return null;
    const metadata = await Promise.all(layers.map(layer => probe(layer.path)));
    const width = evenSize(clamp(numberOr(plan.canvas?.width, 1920), 64, 7680));
    const height = evenSize(clamp(numberOr(plan.canvas?.height, 1080), 64, 4320));
    const fps = clamp(Math.round(numberOr(plan.canvas?.fps, 30)), 1, 120);
    if (allowCopy && canCopySource(plan, layers, metadata)) return {
      args: ['-v', 'error', '-y', '-nostats', '-progress', 'pipe:1', '-i', layers[0].path,
        '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-movflags', '+faststart'],
      durationMs: plan.durationMs, mode: '直接封装', encoder: 'copy',
    };
    const args = ['-v', 'error', '-y', '-nostats', '-progress', 'pipe:1'];
    const filters = [];
    for (const [index, layer] of layers.entries()) {
      const duration = seconds(layer.endMs - layer.startMs);
      args.push('-ss', seconds(layer.inMs), '-t', duration, '-i', layer.path);
      filters.push(`[${index}:v:0]setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p[v${index}]`);
      if (layer.audible && metadata[index].hasAudio && Number(layer.volume ?? 1) > 0) {
        filters.push(`[${index}:a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,` +
          `volume=${clamp(numberOr(layer.volume, 1), 0, 4)},apad,atrim=duration=${duration}[a${index}]`);
      } else filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${duration}[a${index}]`);
    }
    if (layers.length === 1) filters.push('[v0]null[vout]', '[a0]anull[aout]');
    else filters.push(`${layers.map((_, index) => `[v${index}][a${index}]`).join('')}concat=n=${layers.length}:v=1:a=1[vout][aout]`);
    await fsp.mkdir(context.cacheRoot, { recursive: true });
    const scriptPath = path.join(context.cacheRoot, `export-${crypto.randomUUID()}.ffgraph`);
    await fsp.writeFile(scriptPath, filters.join(';\n'), 'utf8');
    args.push('-/filter_complex', scriptPath, '-map', '[vout]', '-map', '[aout]', ...videoEncoderArgs(plan.quality, encoder),
      '-pix_fmt', 'yuv420p', '-r', String(fps), '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
      '-movflags', '+faststart', '-t', seconds(plan.durationMs));
    return { args, scriptPath, durationMs: plan.durationMs, encoder, mode: '口播快速拼接' };
  }

  async function buildExport(plan, context, encoder, allowCopy = true) {
    const sequential = await buildSequentialExport(plan, context, encoder, allowCopy);
    if (sequential) return sequential;
    const width = evenSize(clamp(numberOr(plan.canvas?.width, 1920), 64, 7680));
    const height = evenSize(clamp(numberOr(plan.canvas?.height, 1080), 64, 4320));
    const fps = clamp(Math.round(numberOr(plan.canvas?.fps, 30)), 1, 120);
    const durationMs = clamp(numberOr(plan.durationMs, 0), 100, 6 * 3600 * 1000);
    const total = seconds(durationMs);
    const args = ['-v', 'error', '-y', '-nostats', '-progress', 'pipe:1'];
    const filters = [`color=c=black:s=${width}x${height}:r=${fps}:d=${total}[base]`];
    const audioLabels = [];
    let videoLabel = 'base';
    let inputIndex = 0;
    const layers = Array.isArray(plan.layers) ? plan.layers.slice(0, 400) : [];
    for (const [index, layer] of layers.entries()) {
      const startMs = clamp(numberOr(layer.startMs, 0), 0, durationMs);
      const endMs = clamp(numberOr(layer.endMs, startMs), startMs, durationMs);
      if (endMs - startMs < 1) continue;
      const enable = `between(t,${seconds(startMs)},${seconds(endMs)})`;
      if (layer.type === 'adjust') {
        const chain = colorFilterChain(layer.color, enable);
        if (chain.length) {
          filters.push(`[${videoLabel}]${chain.join(',')}[v${index}]`);
          videoLabel = `v${index}`;
        }
        continue;
      }
      let file;
      let kind;
      if (layer.type === 'text') {
        file = await writeTextImage(context.cacheRoot, layer.png);
        kind = 'image';
      } else {
        const media = await mediaFile(layer.path);
        file = media.file;
        kind = media.kind;
      }
      const speed = kind === 'image' ? 1 : clamp(numberOr(layer.speed, 1), 0.1, 10);
      const inMs = Math.max(0, numberOr(layer.inMs, 0));
      const timelineMs = endMs - startMs;
      if (kind === 'image') {
        if (/\.gif$/i.test(file)) args.push('-ignore_loop', '0');
        else args.push('-loop', '1', '-framerate', String(fps));
        args.push('-t', seconds(timelineMs), '-i', file);
      } else {
        args.push('-ss', seconds(inMs), '-t', seconds(timelineMs * speed), '-i', file);
      }
      const current = inputIndex;
      inputIndex += 1;
      const transform = layer.transform || {};
      if (layer.visible !== false && kind !== 'audio') {
        const sourceWidth = Math.max(1, numberOr(layer.sourceWidth, width));
        const sourceHeight = Math.max(1, numberOr(layer.sourceHeight, height));
        const fit = layer.fit === 'none' ? 1 : Math.min(width / sourceWidth, height / sourceHeight);
        const scale = clamp(numberOr(transform.scale, 1), 0.01, 20);
        const targetWidth = Math.max(2, Math.round(sourceWidth * fit * scale));
        const targetHeight = Math.max(2, Math.round(sourceHeight * fit * scale));
        const chain = ['setpts=PTS-STARTPTS'];
        if (speed !== 1) chain.push(`setpts=PTS/${speed.toFixed(5)}`);
        chain.push(`fps=${fps}`);
        chain.push(`scale=${targetWidth}:${targetHeight}:flags=bicubic`);
        chain.push(...colorFilterChain(layer.color));
        chain.push('format=rgba');
        const opacity = clamp(numberOr(transform.opacity, 1), 0, 1);
        if (opacity < 0.999) chain.push(`colorchannelmixer=aa=${opacity.toFixed(4)}`);
        const rotation = numberOr(transform.rotation, 0) % 360;
        if (Math.abs(rotation) > 0.01) {
          const radians = (rotation * Math.PI / 180).toFixed(6);
          chain.push(`rotate=${radians}:c=none:ow=rotw(${radians}):oh=roth(${radians})`);
        }
        chain.push(`setpts=PTS+${seconds(startMs)}/TB`);
        filters.push(`[${current}:v]${chain.join(',')}[l${index}]`);
        const x = Math.round(numberOr(transform.x, 0));
        const y = Math.round(numberOr(transform.y, 0));
        filters.push(`[${videoLabel}][l${index}]overlay=x=(W-w)/2+(${x}):y=(H-h)/2+(${y}):eof_action=pass:enable='${enable}'[v${index}]`);
        videoLabel = `v${index}`;
      }
      const volume = clamp(numberOr(layer.volume, 1), 0, 4);
      if (kind !== 'image' && layer.audible && layer.hasAudio && volume > 0) {
        const chain = ['asetpts=PTS-STARTPTS', 'aresample=48000', ...atempoChain(speed)];
        if (Math.abs(volume - 1) > 0.001) chain.push(`volume=${volume.toFixed(3)}`);
        chain.push(`adelay=${Math.round(startMs)}:all=1`);
        filters.push(`[${current}:a]${chain.join(',')}[a${index}]`);
        audioLabels.push(`[a${index}]`);
      }
    }
    filters.push(`[${videoLabel}]format=yuv420p[vout]`);
    if (!audioLabels.length) filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${total}[aout]`);
    else if (audioLabels.length === 1) filters.push(`${audioLabels[0]}apad,atrim=duration=${total}[aout]`);
    else filters.push(`${audioLabels.join('')}amix=inputs=${audioLabels.length}:normalize=0:dropout_transition=0,apad,atrim=duration=${total}[aout]`);
    const scriptPath = path.join(context.cacheRoot, `export-${Date.now()}.ffgraph`);
    await fsp.mkdir(context.cacheRoot, { recursive: true });
    await fsp.writeFile(scriptPath, filters.join(';\n'), 'utf8');
    args.push('-/filter_complex', scriptPath, '-map', '[vout]', '-map', '[aout]',
      ...videoEncoderArgs(plan.quality, encoder), '-pix_fmt', 'yuv420p', '-r', String(fps),
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-t', total);
    return { args, scriptPath, durationMs, encoder, mode: '画面合成' };
  }

  async function exportVideo(incoming = {}) {
    if (exportRun) throw new Error('已有导出任务正在进行。');
    const operation = { child: null, cancelled: false };
    exportRun = operation;
    let built;
    let temporary;
    let encoded = false;
    const startedAt = Date.now();
    try {
      const context = await projectContext(incoming.projectId);
      const { ffmpeg } = tools();
      let output = String(incoming.outputPath || '').trim();
      if (!output) output = defaultExportPath(await exportDirectory(context), incoming.name || context.project.name);
      if (!path.isAbsolute(output)) throw new Error('导出位置必须是完整路径。');
      output = path.resolve(output);
      if (!/\.mp4$/i.test(output)) output += '.mp4';
      await fsp.mkdir(path.dirname(output), { recursive: true });
      const plan = incoming.plan || {};
      if ((plan.layers || []).some(layer => layer.path && path.resolve(layer.path).toLowerCase() === output.toLowerCase())) {
        throw new Error('导出文件不能覆盖正在使用的原片，请更换导出名称或位置。');
      }
      output = uniqueExportPath(output);
      await rememberExportPath(output);
      temporary = `${output}.${crypto.randomUUID()}.part.mp4`;
      let encoder = await selectVideoEncoder();
      for (let attempt = 0; attempt < 2; attempt++) {
        built = await buildExport(plan, context, encoder, attempt === 0);
        if (operation.cancelled) throw new Error('导出已取消。');
        const acceleration = { h264_nvenc: 'NVIDIA 硬件加速', h264_qsv: 'Intel 硬件加速', h264_amf: 'AMD 硬件加速', libx264: '软件编码', copy: '' }[built.encoder];
        const mode = [built.mode, acceleration].filter(Boolean).join(' · ');
        send('studio:export-progress', { percent: 0, mode, elapsedMs: Date.now() - startedAt });
        let progressBuffer = '';
        const job = run(ffmpeg, [...built.args, temporary], {
          maxStderr: 12000,
          onStdout: (chunk) => {
            progressBuffer += chunk.toString();
            let boundary;
            while ((boundary = progressBuffer.indexOf('progress=')) >= 0) {
              const end = progressBuffer.indexOf('\n', boundary);
              if (end < 0) break;
              const block = progressBuffer.slice(0, end);
              progressBuffer = progressBuffer.slice(end + 1);
              const time = /out_time_us=(\d+)/.exec(block);
              if (!time) continue;
              const speed = /speed=\s*([\d.]+)x/.exec(block);
              send('studio:export-progress', { mode,
                percent: clamp(Math.floor(Number(time[1]) / (built.durationMs * 1000) * 100), 0, 99),
                speed: Number(speed?.[1] || 0), elapsedMs: Date.now() - startedAt });
            }
          },
        });
        operation.child = job.child;
        try {
          await job.promise;
          break;
        } catch (error) {
          if (operation.cancelled || attempt || built.encoder === 'libx264') throw error;
          if (built.encoder !== 'copy') {
            encoder = 'libx264';
            encoderPromise = Promise.resolve(encoder);
          }
          if (built.scriptPath) await fsp.rm(built.scriptPath, { force: true }).catch(() => {});
        }
      }
      if (operation.cancelled) throw new Error('导出已取消。');
      encoded = true;
      output = await renameExportWithRetry(temporary, output);
      send('studio:export-progress', { percent: 100, elapsedMs: Date.now() - startedAt });
      return { path: output, elapsedMs: Date.now() - startedAt, mode: built.mode, encoder: built.encoder };
    } catch (error) {
      if (temporary && (!encoded || operation.cancelled)) {
        await fsp.rm(temporary, { force: true }).catch(() => {});
      }
      if (operation.cancelled) throw new Error('导出已取消。');
      if (encoded && temporary && fs.existsSync(temporary)) {
        throw new Error(`${error?.message || error}（已渲染的临时成片保留在：${temporary}）`);
      }
      throw error;
    } finally {
      exportRun = null;
      if (built?.scriptPath) await fsp.rm(built.scriptPath, { force: true }).catch(() => {});
    }
  }

  const handlers = {
    'studio:composition': async request => {
      const { project } = await projectContext(request.projectId);
      const unit = project.units.find(item => item.id === request.unitId);
      if (!unit) throw new Error('未找到当前单元。');
      return once(`composition:${unit.unitRoot}:${request.original}:${!!request.render}`, () => require('./edit-studio-composition.cjs').editComposition({
        unit, original: request.original, render: request.render, workspace: findWorkspaceRoot(), ffmpeg: tools().ffmpeg,
        openEditor: async (url, stop) => {
          const { BrowserWindow } = require('electron');
          const editor = new BrowserWindow({ parent: getWindow(), modal: true, width: 1280, height: 800, title: '动画元素编辑', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
          editor.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
          editor.webContents.on('will-navigate', (event, next) => { if (new URL(next).origin !== url) event.preventDefault(); });
          editor.once('closed', stop);
          try { await editor.loadURL(url); } catch (error) { editor.close(); throw error; }
        },
      }));
    },
    'studio:load': (request) => load(request?.projectId),
    'studio:save': (request) => save(request?.projectId, request?.document, request?.timeline),
    'studio:probe': (request) => probe(request?.path),
    'studio:waveform': (request) => preview('waveform', request?.path, request?.projectId),
    'studio:thumbnails': (request) => preview('thumbnails', request?.path, request?.projectId, false, request?.rebuild === true),
    'studio:proxy': (request) => preview('proxy', request?.path, request?.projectId, request?.cacheOnly === true, request?.rebuild === true),
    'studio:pick-media': async () => {
      const result = await dialog.showOpenDialog(getWindow(), { title: '导入素材到剪辑工作台', properties: ['openFile', 'multiSelections'], filters: [
        { name: '视频、音频和图片', extensions: ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
      ] });
      if (result.canceled) return [];
      const rows = [];
      for (const file of result.filePaths) {
        try { rows.push(await probe(file)); } catch (error) { rows.push({ path: file, name: path.basename(file), error: error.message }); }
      }
      return rows;
    },
    'studio:export-path': async (request) => {
      const context = await projectContext(request?.projectId);
      return defaultExportPath(await exportDirectory(context), request?.name || context.project.name);
    },
    'studio:choose-export-path': async (request) => {
      const context = await projectContext(request?.projectId);
      const defaultPath = defaultExportPath(await exportDirectory(context), request?.name || context.project.name);
      const result = await dialog.showSaveDialog(getWindow(), { title: '导出位置', defaultPath, filters: [{ name: 'MP4 视频', extensions: ['mp4'] }] });
      if (result.canceled || !result.filePath) return '';
      await rememberExportPath(result.filePath);
      return result.filePath;
    },
    'studio:export': (request) => exportVideo(request || {}),
    'studio:export-cancel': async () => {
      if (!exportRun) return false;
      exportRun.cancelled = true;
      try { exportRun.child.kill(); } catch {}
      return true;
    },
    'studio:generate-outro': async (request) => {
      const context = await projectContext(request?.projectId);
      const workspaceRoot = findWorkspaceRoot();
      const clipId = String(request?.clipId || '');
      const { generateProjectOutro } = require('./edit-studio-outro.cjs');
      return generateProjectOutro({
        workspaceRoot,
        projectRoot: context.project.projectRoot,
        projectName: context.project.name,
        skillId: request?.skillId,
        probeVideo: probe,
        onProgress: (progress) => send('studio:outro-progress', {
          projectId: context.project.id,
          clipId,
          ...progress,
        }),
      });
    },
    'studio:reveal': async (request) => {
      const target = path.resolve(String(request?.path || ''));
      if (!fs.existsSync(target)) throw new Error('文件不存在。');
      shell.showItemInFolder(target);
      return true;
    },
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (_event, request) => {
      try { return { ok: true, value: await handler(request) }; }
      catch (error) { return { ok: false, error: String(error?.message || error) }; }
    });
  }
  return { isExporting: () => Boolean(exportRun), close: () => mediaWorker.close() };
}

module.exports = { registerEditStudio, colorFilterChain, atempoChain };
