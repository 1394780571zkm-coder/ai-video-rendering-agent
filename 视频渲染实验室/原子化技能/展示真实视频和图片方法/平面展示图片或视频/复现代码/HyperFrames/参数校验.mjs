import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const 当前目录 = path.dirname(fileURLToPath(import.meta.url));

export const 风格素材范围 = {
  "single-hero": { min: 1, max: 5 },
  "semantic-card": { min: 1, max: 1 },
  "window-stack": { min: 2, max: 4 },
  "source-callout": { min: 1, max: 1 },
  "source-popup": { min: 1, max: 1 },
  "split-compare": { min: 2, max: 2 },
  "multi-carousel": { min: 3, max: 6 },
  "triple-row": { min: 3, max: 3 },
  "quad-grid": { min: 4, max: 4 },
  "flat-grid": { min: 1, max: 7 },
  "spotlight-grid": { min: 4, max: 7 },
};

const 视频扩展名 = new Set([".mp4", ".webm", ".mov", ".m4v"]);
const 图片扩展名 = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif", ".svg"]);

export async function 读取并校验参数(参数路径, 选项 = {}) {
  const 绝对参数路径 = path.resolve(参数路径);
  const 原文 = await readFile(绝对参数路径, "utf8");
  const 参数 = JSON.parse(原文);
  const errors = [];
  const warnings = [];
  const resolvedMedia = [];

  if (!风格素材范围[参数.styleId]) {
    errors.push(`未知 styleId：${参数.styleId}`);
  }

  const 外框处理 = 参数.frameTreatment || "editorial-card";
  if (!["editorial-card", "pixel-browser"].includes(外框处理)) {
    errors.push("frameTreatment 只允许 editorial-card 或 pixel-browser");
  }
  if (外框处理 === "pixel-browser" && 参数.styleId !== "single-hero") {
    errors.push("pixel-browser 只允许用于 single-hero，避免浏览器外框削弱多窗关系");
  }

  const 素材 = Array.isArray(参数.media) ? 参数.media : [];
  const 范围 = 风格素材范围[参数.styleId];
  if (范围 && (素材.length < 范围.min || 素材.length > 范围.max)) {
    errors.push(`${参数.styleId} 需要 ${范围.min}-${范围.max} 个素材，当前是 ${素材.length} 个`);
  }

  if (!(Number(参数.duration) > 0)) errors.push("duration 必须大于 0");
  if (!(Number(参数.fps || 30) > 0)) errors.push("fps 必须大于 0");
  if (!(Number(参数.canvas?.width || 1920) > 0) || !(Number(参数.canvas?.height || 1080) > 0)) {
    errors.push("canvas.width 与 canvas.height 必须大于 0");
  }

  const copy = 参数.copy || {};
  const 禁止显示字段 = ["meta", "eyebrow", "title", "body", "phaseLabels"];
  for (const field of 禁止显示字段) {
    const value = copy[field];
    if (Array.isArray(value) ? value.filter(Boolean).length : String(value || "").trim()) {
      errors.push(`copy.${field} 属于讲解/PPT文字，本技能禁止进入正式参数`);
    }
  }

  const 词 = Array.isArray(copy.keywords) ? copy.keywords.filter(Boolean) : [];
  if (参数.styleId === "semantic-card") {
    if (词.length > 2) errors.push("semantic-card 同一画面最多允许 2 个短词");
    词.forEach((word, index) => {
      const length = Array.from(String(word).trim()).length;
      if (length < 1 || length > 6) errors.push(`copy.keywords[${index}] 必须是 1-6 个字符的短词`);
    });
  } else if (词.length) {
    errors.push("只有 semantic-card 可以显示 keywords；其他风格默认零解释文字");
  }

  const ghostLength = Array.from(String(copy.ghost || "").trim()).length;
  if (ghostLength > 4) errors.push("copy.ghost 最多 4 个字符，且只作为低透明度背景装饰");

  const sourceLabel = String(copy.sourceLabel || "").trim();
  if (!["source-callout", "source-popup"].includes(参数.styleId) && sourceLabel) {
    errors.push("只有 source-callout 或 source-popup 可以显示 sourceLabel");
  }
  if (Array.from(sourceLabel).length > 12) errors.push("sourceLabel 最多 12 个字符，请改为真实来源短名");

  if (copy.showRelation === true) {
    if (参数.styleId !== "split-compare") errors.push("showRelation 只允许用于 split-compare");
    if (!String(copy.relation || "").trim()) errors.push("showRelation=true 时必须提供 relation");
    if (Array.from(String(copy.relation || "").trim()).length > 4) errors.push("relation 最多 4 个字符");
  }

  if (["source-callout", "source-popup"].includes(参数.styleId) && !sourceLabel) {
    warnings.push("sourceLabel 为空：渲染器会正确隐藏来源线、端点和来源卡");
  }

  if (参数.styleId === "spotlight-grid") {
    const sequence = Array.isArray(参数.focusSequence) ? 参数.focusSequence : [];
    if (!sequence.length) warnings.push(`${参数.styleId} 未提供 focusSequence，将按素材顺序自动分配聚焦时间`);
    let previousAt = -1;
    sequence.forEach((item, index) => {
      const focusIndex = Number(item?.index);
      const at = Number(item?.at);
      if (!Number.isInteger(focusIndex) || focusIndex < 0 || focusIndex >= 素材.length) {
        errors.push(`focusSequence[${index}].index 必须指向现有素材`);
      }
      if (!Number.isFinite(at) || at < 0 || at >= Number(参数.duration)) {
        errors.push(`focusSequence[${index}].at 必须位于成片时长内`);
      }
      if (at <= previousAt) errors.push("focusSequence.at 必须严格递增");
      if (index === 0 && at < 1) {
        errors.push("spotlight-grid 第一次点名不得早于 1 秒，必须先让全部窗口完成入场");
      }
      if (index > 0 && at - previousAt < 0.72) {
        errors.push("spotlight-grid 相邻点名至少间隔 0.72 秒，禁止同一窗口的位移与缩放动画重叠");
      }
      previousAt = at;
    });
  }

  let 上一切点 = -1;
  for (let i = 0; i < 素材.length; i += 1) {
    const item = 素材[i] || {};
    if (!item.src) {
      errors.push(`media[${i}].src 不能为空`);
      continue;
    }
    if (!["video", "image"].includes(item.type)) errors.push(`media[${i}].type 必须是 video 或 image`);

    const 解析路径 = path.resolve(当前目录, item.src);
    const ext = path.extname(解析路径).toLowerCase();
    if (item.type === "video" && !视频扩展名.has(ext)) warnings.push(`media[${i}] 声明为 video，但扩展名是 ${ext}`);
    if (item.type === "image" && !图片扩展名.has(ext)) warnings.push(`media[${i}] 声明为 image，但扩展名是 ${ext}`);
    if (!选项.允许占位 && ext === ".svg" && 解析路径.includes(`${path.sep}实验文件夹${path.sep}`)) {
      errors.push(`正式实验 media[${i}] 不允许使用 SVG：${解析路径}`);
    }
    try {
      await access(解析路径);
      resolvedMedia.push(解析路径);
    } catch {
      errors.push(`找不到 media[${i}]：${解析路径}`);
    }

    if (参数.styleId === "single-hero" && Number.isFinite(Number(item.showAt))) {
      const 当前切点 = Number(item.showAt);
      if (当前切点 < 上一切点) errors.push("single-hero 的 showAt 必须按时间递增");
      上一切点 = 当前切点;
    }
  }

  return {
    ok: errors.length === 0,
    参数,
    参数路径: 绝对参数路径,
    resolvedMedia,
    errors,
    warnings,
  };
}

async function main() {
  const 参数路径 = process.argv[2];
  if (!参数路径) {
    console.error("用法：node 参数校验.mjs <参数.json> [--allow-placeholder]");
    process.exit(2);
  }
  const result = await 读取并校验参数(参数路径, { 允许占位: process.argv.includes("--allow-placeholder") });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}

if (path.resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  await main();
}
