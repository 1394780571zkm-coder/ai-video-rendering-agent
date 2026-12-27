import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const 当前目录 = path.dirname(fileURLToPath(import.meta.url));
const 视频扩展名 = new Set([".mp4", ".webm", ".mov", ".m4v"]);
const 图片扩展名 = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif"]);

export async function 读取并校验参数(参数路径) {
  const 绝对参数路径 = path.resolve(参数路径);
  const 参数 = JSON.parse(await readFile(绝对参数路径, "utf8"));
  const errors = [];
  const warnings = [];
  const resolvedMedia = [];
  const 素材 = Array.isArray(参数.media) ? 参数.media : [];

  if (参数.styleId !== "ring-focus") errors.push("环形技能只允许 styleId=ring-focus");
  if (素材.length < 4 || 素材.length > 7) errors.push(`环形模板需要 4-7 个素材，当前是 ${素材.length} 个`);
  if (!(Number(参数.duration) > 0)) errors.push("duration 必须大于 0");
  if (!(Number(参数.fps || 30) > 0)) errors.push("fps 必须大于 0");
  if (!(Number(参数.canvas?.width || 1920) > 0) || !(Number(参数.canvas?.height || 1080) > 0)) {
    errors.push("canvas.width 与 canvas.height 必须大于 0");
  }

  let previousAt = -1;
  const sequence = Array.isArray(参数.focusSequence) ? 参数.focusSequence : [];
  if (!sequence.length) warnings.push("未提供 focusSequence，将按素材顺序自动点名");
  sequence.forEach((item, index) => {
    if (!Number.isInteger(Number(item?.index)) || Number(item.index) < 0 || Number(item.index) >= 素材.length) {
      errors.push(`focusSequence[${index}].index 必须指向现有素材`);
    }
    if (!Number.isFinite(Number(item?.at)) || Number(item.at) < 0 || Number(item.at) >= Number(参数.duration)) {
      errors.push(`focusSequence[${index}].at 必须位于成片时长内`);
    }
    if (Number(item.at) <= previousAt) errors.push("focusSequence.at 必须严格递增");
    previousAt = Number(item.at);
  });

  for (let index = 0; index < 素材.length; index += 1) {
    const item = 素材[index] || {};
    if (!["video", "image"].includes(item.type)) errors.push(`media[${index}].type 必须是 video 或 image`);
    if (!item.src) {
      errors.push(`media[${index}].src 不能为空`);
      continue;
    }
    const resolved = path.resolve(当前目录, item.src);
    const ext = path.extname(resolved).toLowerCase();
    if (item.type === "video" && !视频扩展名.has(ext)) errors.push(`media[${index}] 的视频扩展名不受支持：${ext}`);
    if (item.type === "image" && !图片扩展名.has(ext)) errors.push(`media[${index}] 的图片扩展名不受支持：${ext}`);
    try {
      await access(resolved);
      resolvedMedia.push(resolved);
    } catch {
      errors.push(`找不到 media[${index}]：${resolved}`);
    }
  }

  return { ok: errors.length === 0, 参数, 参数路径: 绝对参数路径, resolvedMedia, errors, warnings };
}

if (path.resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  const 参数路径 = process.argv[2];
  if (!参数路径) throw new Error("用法：node 参数校验.mjs <参数.json>");
  const result = await 读取并校验参数(参数路径);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
