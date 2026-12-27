const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_IMAGES = 12;
function validateImages(images = []) {
  if (!Array.isArray(images) || images.length > MAX_IMAGES) throw new Error('每条消息最多附带 12 张图片。');
  let total = 0;
  return images.map((image, index) => {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(image.dataUrl || ''));
    if (!match) throw new Error('图片仅支持 PNG、JPEG 或 WebP。');
    const bytes = Buffer.from(match[2], 'base64');
    total += bytes.length;
    if (!bytes.length || bytes.length > 10 * 1024 * 1024 || total > 30 * 1024 * 1024) throw new Error('单张图片不能超过 10MB，合计不能超过 30MB。');
    const valid = match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      : match[1] === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216
        : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!valid) throw new Error('图片内容与格式不一致。');
    return { bytes, extension: match[1] === 'jpeg' ? 'jpg' : match[1], name: String(image.name || `图片 ${index + 1}`).slice(0, 160) };
  });
}

async function stageClipboardImage(root, image) {
  const { bytes, extension } = validateImages([image])[0];
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const folder = path.join(root, hash);
  const name = `粘贴图片-${hash.slice(0, 12)}.${extension}`;
  const file = path.join(folder, name);
  await fs.mkdir(folder, { recursive: true });
  const existing = await fs.readFile(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!existing?.equals(bytes)) {
    const temporary = path.join(folder, `.${crypto.randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, bytes, { flag: 'wx' });
      await fs.rename(temporary, file);
    } finally { await fs.unlink(temporary).catch(() => {}); }
  }
  return { path: file, name };
}

function validateReview(review, allowedVideos = []) {
  if (!review) return null;
  const videoPath = String(review.videoPath || '');
  if (!videoPath || !allowedVideos.some((file) => path.resolve(file.path || file).toLowerCase() === path.resolve(videoPath).toLowerCase())) throw new Error('批注视频不属于当前任务的输出，请重新打开视频。');
  if (!Array.isArray(review.frames) || !review.frames.length || review.frames.length > MAX_IMAGES) throw new Error('一次最多提交 12 个批注帧。');
  const groups = Array.isArray(review.groups) ? review.groups : [];
  if (!groups.length || groups.length > 8) throw new Error('批注颜色分组无效。');
  const seen = new Set();
  const normalizedGroups = groups.map((group) => {
    if (!/^#[0-9a-f]{6}$/i.test(group.color) || seen.has(group.color.toLowerCase()) || !String(group.text || '').trim() || String(group.text).length > 2000) throw new Error('每种颜色需要填写一条修改要求，同色区域共享该要求。');
    seen.add(group.color.toLowerCase());
    return { color: group.color.toLowerCase(), text: String(group.text).trim() };
  });
  const frames = review.frames.map((frame, index) => {
    if (!Number.isFinite(frame.time) || frame.time < 0 || !Array.isArray(frame.strokes) || !frame.strokes.length || frame.strokes.length > 200) throw new Error('批注时间或区域无效。');
    return { time: frame.time, imageIndex: index, strokes: frame.strokes.map((stroke) => {
      if (!seen.has(String(stroke.color).toLowerCase()) || !Array.isArray(stroke.points) || stroke.points.length < 2 || stroke.points.length > 5000) throw new Error('批注笔迹无效。');
      return { color: stroke.color.toLowerCase(), points: stroke.points.map((point) => {
        if (!Array.isArray(point) || point.length !== 2 || point.some((v) => !Number.isFinite(v) || v < 0 || v > 1)) throw new Error('批注坐标必须在画面范围内。');
        return point;
      }) };
    }) };
  });
  return { schemaVersion: 1, videoPath, videoSize: Number(review.videoSize || 0), videoModifiedAt: String(review.videoModifiedAt || ''), groups: normalizedGroups, frames };
}

async function saveChatMedia(root, incoming = {}, allowedVideos = [], { material = false } = {}) {
  const images = validateImages(incoming.attachments || []);
  const review = validateReview(incoming.videoReview, allowedVideos);
  if (review && (review.videoSize || review.videoModifiedAt)) {
    const stat = await fs.stat(review.videoPath);
    if ((review.videoSize && stat.size !== review.videoSize) || (review.videoModifiedAt && stat.mtime.toISOString() !== review.videoModifiedAt)) throw new Error('视频已生成新版本，请重新打开当前视频后批注；旧批注草稿仍保留。');
  }
  if (review && review.frames.length !== images.length) throw new Error('批注帧和截图必须一一对应。');
  if (!images.length) return { attachments: [], inputItems: [], context: '', reviewPath: '' };
  const dir = path.join(root, ...(material && !review ? ['素材', '制作对话附件'] : ['对话附件']), crypto.randomUUID());
  await fs.mkdir(dir, { recursive: true });
  const attachments = [];
  for (const [index, image] of images.entries()) {
    const target = path.join(dir, `${index + 1}.${image.extension}`);
    await fs.writeFile(target, image.bytes, { flag: 'wx' });
    attachments.push({ name: image.name, path: target });
  }
  const reviewPath = review ? path.join(dir, '视频批注.json') : '';
  if (review) await fs.writeFile(reviewPath, JSON.stringify({ ...review, frames: review.frames.map((frame, index) => ({ ...frame, imagePath: attachments[index].path })) }, null, 2));
  const context = review
    ? `\n视频批注文件：${reviewPath}\n视频：${review.videoPath}\n同一颜色的所有圈选（包括不同帧）共享同一条要求；不同颜色是独立问题。坐标是相对于视频画面的 0–1 比例。图片按以下帧顺序对应：\n${review.frames.map((frame, index) => `图片${index + 1}：${frame.time.toFixed(3)} 秒`).join('\n')}\n${review.groups.map((group) => `${group.color}：${group.text}`).join('\n')}`
    : `\n用户附图：\n${attachments.map((image, index) => `图片${index + 1}：${image.path}`).join('\n')}`;
  return { attachments, inputItems: attachments.map((image) => ({ type: 'localImage', path: image.path })), context, reviewPath };
}
async function freezePlanMedia(jobRoot, plan, unitRoot) {
  const frozen = structuredClone(plan);
  const inputRoot = path.resolve(unitRoot, '动画方案输入');
  const copied = new Map();
  for (const message of frozen.messages || []) {
    for (const attachment of message.attachments || []) {
      const source = path.resolve(attachment.path);
      const relative = path.relative(inputRoot, source);
      if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('方案对话图片不在当前单元的方案输入目录中。');
      if (!copied.has(source)) {
        const stat = await fs.lstat(source);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('方案对话图片不是有效文件。');
        const realRelative = path.relative(await fs.realpath(inputRoot), await fs.realpath(source));
        if (realRelative === '..' || realRelative.startsWith('..' + path.sep) || path.isAbsolute(realRelative)) throw new Error('方案对话图片的实际路径越出本单元。');
        const bytes = await fs.readFile(source);
        const number = String(copied.size + 1).padStart(2, '0');
        const label = path.basename(attachment.name || source, path.extname(attachment.name || source))
          .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 56) || '图片';
        // 输入上下文每次启动都会重新构建，用户文件放在持久素材目录。
        const target = path.join(jobRoot, '素材', '方案对话附件', `${number}-${label}-${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16)}${path.extname(source)}`);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, bytes, { flag: 'wx' }).catch((error) => { if (error.code !== 'EEXIST') throw error; });
        copied.set(source, target);
      }
      attachment.path = copied.get(source);
    }
  }
  for (const [source, target] of copied) frozen.content = String(frozen.content || '').replaceAll(source, target);
  return frozen;
}
module.exports = { validateImages, validateReview, saveChatMedia, freezePlanMedia, stageClipboardImage };
