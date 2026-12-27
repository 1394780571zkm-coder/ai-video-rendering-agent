'use strict';

const fs = require('node:fs');
const path = require('node:path');

function videoEncoderArgs(quality, encoder = 'libx264') {
  const level = { high: 16, standard: 19, fast: 23 }[quality] ?? 19;
  if (encoder === 'h264_nvenc') return ['-c:v', encoder, '-preset', quality === 'high' ? 'p6' : quality === 'fast' ? 'p2' : 'p4',
    '-tune', 'hq', '-rc', 'vbr', '-cq', String(level), '-b:v', '0'];
  if (encoder === 'h264_qsv') return ['-c:v', encoder, '-preset', quality === 'high' ? 'slow' : 'fast', '-global_quality', String(level)];
  if (encoder === 'h264_amf') return ['-c:v', encoder, '-quality', quality === 'high' ? 'quality' : 'speed', '-rc', 'cqp', '-qp_i', String(level), '-qp_p', String(level + 2)];
  return ['-c:v', 'libx264', '-preset', quality === 'high' ? 'slow' : quality === 'fast' ? 'veryfast' : 'medium', '-crf', String(level)];
}

function sequentialLayers(plan) {
  if (!Array.isArray(plan.layers) || !plan.layers.length || plan.layers.length > 400) return null;
  const layers = [...plan.layers].sort((a, b) => a.startMs - b.startMs);
  let cursor = 0;
  for (const layer of layers) {
    if (layer.type !== 'media' || !/\.(mp4|mov|mkv|webm|m4v|avi)$/i.test(layer.path || '') || layer.visible === false
      || (layer.fit && layer.fit !== 'contain') || Number(layer.speed ?? 1) !== 1
      || !Number.isFinite(layer.startMs) || !Number.isFinite(layer.endMs) || layer.endMs <= layer.startMs
      || Math.abs(layer.startMs - cursor) > 0.01) return null;
    const transform = layer.transform || {};
    if (Number(transform.x || 0) || Number(transform.y || 0) || Number(transform.rotation || 0)
      || Number(transform.scale ?? 1) !== 1 || Number(transform.opacity ?? 1) !== 1
      || Object.values(layer.color || {}).some(value => Number(value) !== 0)) return null;
    cursor = layer.endMs;
  }
  return Math.abs(cursor - plan.durationMs) <= 0.01 ? layers : null;
}

function canCopySource(plan, layers, metadata) {
  if (layers.length !== 1) return false;
  const layer = layers[0];
  const source = metadata[0];
  return source.videoCodec === 'h264' && source.audioCodec === 'aac' && !source.rotation
    && source.pixelFormat === 'yuv420p' && ['', '1:1', 'N/A'].includes(source.sampleAspectRatio)
    && source.width === plan.canvas.width && source.height === plan.canvas.height
    && Math.abs(source.fps - plan.canvas.fps) < 0.001
    && Number(layer.inMs || 0) === 0 && Math.abs(source.durationMs - plan.durationMs) <= 2
    && layer.audible === true && layer.hasAudio === true && Number(layer.volume ?? 1) === 1;
}

function safeExportName(value) {
  return String(value || '成片').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').slice(0, 80) || '成片';
}

function defaultExportPath(directory, name) {
  return path.join(directory, `${safeExportName(name)}.mp4`);
}

function uniqueExportPath(targetPath, exists = fs.existsSync) {
  const resolved = path.resolve(String(targetPath || ''));
  if (!exists(resolved)) return resolved;
  const dir = path.dirname(resolved);
  const ext = path.extname(resolved) || '.mp4';
  const base = path.basename(resolved, ext);
  for (let index = 1; index < 100000; index++) {
    const candidate = path.join(dir, `${base}_${index}${ext}`);
    if (!exists(candidate)) return candidate;
  }
  return path.join(dir, `${base}_${Date.now()}${ext}`);
}

module.exports = { videoEncoderArgs, sequentialLayers, canCopySource, defaultExportPath, uniqueExportPath };
