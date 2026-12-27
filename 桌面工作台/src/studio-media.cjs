'use strict';
// FFmpeg creation on a cold Windows drive can block spawn(). Keep both
// process launch and waveform sampling off the Electron window thread.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { videoEncoderArgs } = require('./edit-studio-export.cjs');

const VIDEO_EXT = /\.(mp4|mov|mkv|webm|m4v|avi)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg)$/i;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;
const BROWSER_VIDEO_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);

function mediaKindOf(file) {
  if (VIDEO_EXT.test(file)) return 'video';
  if (AUDIO_EXT.test(file)) return 'audio';
  if (IMAGE_EXT.test(file)) return 'image';
  return '';
}

function numberOr(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

async function mediaFile(value) {
  const file = path.resolve(String(value || ''));
  const kind = mediaKindOf(file);
  if (!kind) throw new Error('不支持的媒体类型。');
  const stat = await fsp.stat(file);
  if (!stat.isFile() || stat.size <= 0) throw new Error('媒体文件为空或不存在。');
  const key = crypto.createHash('sha1').update(`${file.toLowerCase()}|${stat.size}|${Math.round(stat.mtimeMs)}`).digest('hex').slice(0, 20);
  return { file, kind, stat, key };
}

function run(command, args, { onStdout, maxStderr = 6000 } = {}) {
  let child;
  const promise = new Promise((resolve, reject) => {
    child = spawn(command, args, { windowsHide: true });
    let stderr = '';
    child.stdout.on('data', (chunk) => onStdout?.(chunk));
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-maxStderr); });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(Object.assign(new Error(stderr.trim().split(/\r?\n/).slice(-6).join('\n') || `ffmpeg 退出码 ${code ?? signal}`), { code, signal }));
    });
  });
  return { child, promise };
}

function createStudioMedia({ tools, send }) {
  const pending = new Map();
  const probeCache = new Map();
  let encoderPromise;

  function once(key, create) {
    if (pending.has(key)) return pending.get(key);
    const promise = create().finally(() => pending.delete(key));
    pending.set(key, promise);
    return promise;
  }

  async function capture(command, args) {
    const chunks = [];
    const { child, promise } = run(command, args, { onStdout: (chunk) => chunks.push(chunk) });
    // A stuck ffprobe would also block retries sharing the same pending key.
    const timer = setTimeout(() => child?.kill(), 30000);
    try {
      await promise;
    } catch (error) {
      if (child?.killed) throw new Error('读取素材信息超时，请检查文件后重新加载。');
      throw error;
    } finally {
      clearTimeout(timer);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  async function probe(value) {
    const media = await mediaFile(value);
    if (probeCache.has(media.key)) return probeCache.get(media.key);
    return once(`probe:${media.key}`, async () => {
      const { ffprobe } = tools();
      const data = JSON.parse(await capture(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', media.file]));
      const streams = Array.isArray(data.streams) ? data.streams : [];
      const video = streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
      const audio = streams.find((stream) => stream.codec_type === 'audio');
      const sideRotation = (video?.side_data_list || []).find((entry) => Number.isFinite(Number(entry?.rotation)))?.rotation;
      const rotation = Math.round(numberOr(sideRotation ?? video?.tags?.rotate, 0));
      let width = numberOr(video?.width, 0);
      let height = numberOr(video?.height, 0);
      if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
      const [num, den] = String(video?.avg_frame_rate || video?.r_frame_rate || '0/1').split('/').map(Number);
      const fps = den ? num / den : 0;
      const durationMs = media.kind === 'image' ? 0 : Math.round(numberOr(data.format?.duration ?? video?.duration ?? audio?.duration, 0) * 1000);
      const result = {
        path: media.file, name: path.basename(media.file), kind: media.kind, size: media.stat.size,
        durationMs, width, height, fps: Number.isFinite(fps) ? Number(fps.toFixed(3)) : 0,
        hasAudio: Boolean(audio), videoCodec: video?.codec_name || '', audioCodec: audio?.codec_name || '', rotation,
        pixelFormat: video?.pix_fmt || '', sampleAspectRatio: video?.sample_aspect_ratio || '',
        browserPlayable: media.kind !== 'video' || BROWSER_VIDEO_CODECS.has(String(video?.codec_name || '').toLowerCase()),
      };
      if (probeCache.size >= 256) probeCache.delete(probeCache.keys().next().value);
      probeCache.set(media.key, result);
      return result;
    });
  }

  async function timelineInput(cacheRoot, media) {
    if (media.kind !== 'video') return media.file;
    // Only completed proxies have their final name. Avoid scanning the entire
    // UHD source again for each timeline view.
    const proxyPath = path.join(cacheRoot, 'proxy', media.key + '.mp4');
    const stat = await fsp.stat(proxyPath).catch(() => null);
    return stat?.isFile() && stat.size > 0 ? proxyPath : media.file;
  }

  async function waveform(cacheRoot, value) {
    const media = await mediaFile(value);
    const target = path.join(cacheRoot, 'wave', `${media.key}.bin`);
    return once(`wave:${target}`, async () => {
      const bucketMs = 20;
      try {
        const cached = await fsp.readFile(target);
        if (cached.length) return { bucketMs, peaks: cached.toString('base64') };
      } catch {}
      if (media.kind === 'image') return { bucketMs, peaks: '' };
      const info = await probe(media.file);
      if (!info.hasAudio) return { bucketMs, peaks: '' };
      const { ffmpeg } = tools();
      const sampleRate = 8000;
      const perBucket = sampleRate * bucketMs / 1000;
      const peaks = [];
      let current = 0;
      let count = 0;
      let carry = null;
      const input = info.audioCodec === 'aac' ? await timelineInput(cacheRoot, media) : media.file;
      await run(ffmpeg, ['-v', 'error', '-threads', '1', '-i', input, '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'], {
        onStdout: (chunk) => {
          let buffer = carry ? Buffer.concat([carry, chunk]) : chunk;
          const usable = buffer.length - (buffer.length % 2);
          carry = usable < buffer.length ? buffer.subarray(usable) : null;
          for (let offset = 0; offset < usable; offset += 2) {
            const sample = Math.abs(buffer.readInt16LE(offset));
            if (sample > current) current = sample;
            if (++count >= perBucket) { peaks.push(current); current = 0; count = 0; }
          }
        },
      }).promise;
      if (count) peaks.push(current);
      const sorted = [...peaks].sort((a, b) => a - b);
      const reference = Math.max(1, sorted[Math.floor(sorted.length * 0.995)] || 1);
      const bytes = Buffer.from(peaks.map((peak) => Math.min(255, Math.round(Math.sqrt(peak / reference) * 255))));
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, bytes);
      return { bucketMs, peaks: bytes.toString('base64') };
    });
  }

  async function thumbnails(cacheRoot, value, _cacheOnly, rebuild = false) {
    const media = await mediaFile(value);
    if (media.kind !== 'video') return { sheets: [] };
    const folder = path.join(cacheRoot, 'thumbs', media.key);
    const manifestPath = path.join(folder, 'manifest.json');
    return once(`thumbs:${folder}`, async () => {
      if (!rebuild) {
        try {
          const cached = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
          if (cached.sheets?.length && (await Promise.all(cached.sheets.map(file => fsp.stat(file)))).every(stat => stat.size)) return cached;
        } catch {}
      }
      const info = await probe(media.file);
      const durationSeconds = Math.max(0.1, info.durationMs / 1000);
      const intervalSeconds = Math.max(1, Math.ceil(durationSeconds / 360));
      const columns = 10;
      const rows = 10;
      const width = 128;
      const height = 72;
      const { ffmpeg } = tools();
      await fsp.rm(folder, { recursive: true, force: true });
      await fsp.mkdir(folder, { recursive: true });
      const filter = `fps=1/${intervalSeconds}:eof_action=pass,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,tile=${columns}x${rows}`;
      const args = ['-v', 'error', '-y', '-threads', '2', '-filter_threads', '1'];
      if (durationSeconds > 30) args.push('-skip_frame', 'nokey');
      args.push('-i', await timelineInput(cacheRoot, media), '-an', '-vf', filter, '-threads', '1', '-q:v', '6', path.join(folder, 'sheet_%03d.jpg'));
      await run(ffmpeg, args).promise;
      const sheets = (await fsp.readdir(folder)).filter((name) => /^sheet_\d+\.jpg$/.test(name)).sort().map((name) => path.join(folder, name));
      if (!sheets.length) throw new Error('未生成时间线缩略图');
      const manifest = { intervalMs: intervalSeconds * 1000, columns, rows, width, height,
        count: Math.ceil(durationSeconds / intervalSeconds), sheets };
      await fsp.writeFile(manifestPath, JSON.stringify(manifest));
      return manifest;
    });
  }

  function buildProxyVideoAttempts(mediaFilePath, info, encoder) {
    const audioArgs = info.hasAudio
      ? (String(info.audioCodec || '').toLowerCase() === 'aac'
        ? ['-c:a', 'copy']
        : ['-c:a', 'aac', '-b:a', '128k', '-ac', '2'])
      : ['-an'];
    const tail = [...audioArgs, '-movflags', '+faststart'];
    const attempts = [];
    const targetHeight = info.height > 540 ? 540 : 0;
    const canCudaDecode = encoder === 'h264_nvenc'
      && !info.rotation
      && ['h264', 'hevc', 'vp9', 'av1', 'mpeg2video'].includes(String(info.videoCodec || '').toLowerCase());
    if (canCudaDecode) {
      const cudaFilter = targetHeight ? `scale_cuda=-2:${targetHeight}:format=nv12` : 'scale_cuda=format=nv12';
      attempts.push([
        '-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda', '-i', mediaFilePath,
        '-map', '0:v:0', '-map', '0:a:0?', '-vf', cudaFilter,
        '-c:v', 'h264_nvenc', '-preset', 'p1', '-rc', 'vbr', '-cq', '28', '-b:v', '0', '-g', '15', '-bf', '0',
        ...tail,
      ]);
    }
    const cpuScale = "scale=-2:'min(540,ih)':flags=fast_bilinear,format=yuv420p";
    if (encoder === 'h264_nvenc') {
      attempts.push([
        '-hwaccel', 'auto', '-i', mediaFilePath, '-map', '0:v:0', '-map', '0:a:0?', '-vf', cpuScale,
        '-c:v', 'h264_nvenc', '-preset', 'p1', '-rc', 'vbr', '-cq', '28', '-b:v', '0', '-g', '15', '-bf', '0',
        ...tail,
      ]);
    } else if (encoder === 'h264_qsv') {
      attempts.push([
        '-hwaccel', 'auto', '-i', mediaFilePath, '-map', '0:v:0', '-map', '0:a:0?', '-vf', cpuScale,
        '-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '28', '-g', '15', '-bf', '0',
        ...tail,
      ]);
    } else if (encoder === 'h264_amf') {
      attempts.push([
        '-hwaccel', 'auto', '-i', mediaFilePath, '-map', '0:v:0', '-map', '0:a:0?', '-vf', cpuScale,
        '-c:v', 'h264_amf', '-quality', 'speed', '-rc', 'cqp', '-qp_i', '28', '-qp_p', '30', '-g', '15', '-bf', '0',
        ...tail,
      ]);
    }
    attempts.push([
      '-hwaccel', 'auto', '-i', mediaFilePath, '-map', '0:v:0', '-map', '0:a:0?', '-vf', cpuScale,
      '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast', '-tune', 'fastdecode', '-crf', '26', '-g', '15', '-keyint_min', '15', '-sc_threshold', '0', '-bf', '0',
      ...tail,
    ]);
    return attempts;
  }

  async function proxy(cacheRoot, value, cacheOnly = false, rebuild = false) {
    const media = await mediaFile(value);
    if (media.kind === 'image') throw new Error('图片可以直接预览。');
    const audio = media.kind === 'audio';
    const extension = audio ? 'mp3' : 'mp4';
    const target = path.join(cacheRoot, 'proxy', `${media.key}.${extension}`);
    const existing = await fsp.stat(target).catch(() => null);
    if (!rebuild && existing?.isFile() && existing.size > 0) return { path: target, ready: true };
    if (cacheOnly) return { ready: false };
    return once(`proxy:${target}`, async () => {
      const info = await probe(media.file);
      const { ffmpeg } = tools();
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const temporary = `${target}.${crypto.randomUUID()}.part.${extension}`;
      const durationUs = Math.max(1, info.durationMs * 1000);
      const attempts = audio
        ? [['-i', media.file, '-map', '0:a:0', '-c:a', 'libmp3lame', '-q:a', '3']]
        : buildProxyVideoAttempts(media.file, info, await selectVideoEncoder());
      let lastError = null;
      for (let attempt = 0; attempt < attempts.length; attempt++) {
        let lastSent = 0;
        const job = run(ffmpeg, ['-v', 'error', '-y', '-nostats', '-progress', 'pipe:1', '-threads', '2', '-filter_threads', '1', ...attempts[attempt], temporary], {
          onStdout: (chunk) => {
            const match = /out_time_(?:us|ms)=(\d+)/g;
            let found;
            let latest = -1;
            while ((found = match.exec(String(chunk)))) latest = Number(found[1]);
            if (latest < 0) return;
            const percent = clamp(Math.round(latest / durationUs * 100), 0, 99);
            if (percent !== lastSent) { lastSent = percent; send('studio:proxy-progress', { path: media.file, percent }); }
          },
        });
        try {
          await job.promise;
          await fsp.rename(temporary, target);
          send('studio:proxy-progress', { path: media.file, percent: 100 });
          return { path: target, ready: true };
        } catch (error) {
          lastError = error;
          await fsp.rm(temporary, { force: true }).catch(() => {});
        }
      }
      throw lastError || new Error('流畅预览生成失败。');
    });
  }

  async function selectVideoEncoder() {
    if (!encoderPromise) encoderPromise = (async () => {
      for (const encoder of ['h264_nvenc', 'h264_qsv', 'h264_amf']) {
        try {
          await run(tools().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=1920x1080:r=30:d=0.1',
            '-frames:v', '1', ...videoEncoderArgs('standard', encoder), '-f', 'null', '-']).promise;
          return encoder;
        } catch {}
      }
      return 'libx264';
    })();
    return encoderPromise;
  }

  return { probe, waveform, thumbnails, proxy, selectVideoEncoder };
}

module.exports = { createStudioMedia, VIDEO_EXT, mediaFile, numberOr, clamp, run };
