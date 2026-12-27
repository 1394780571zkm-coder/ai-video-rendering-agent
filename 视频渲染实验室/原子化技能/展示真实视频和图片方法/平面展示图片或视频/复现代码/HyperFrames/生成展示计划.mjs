import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const 输入路径 = process.argv[2];
const 输出路径 = process.argv[3];

if (!输入路径) {
  console.error("用法：node 生成展示计划.mjs <输入.json> [输出.json]");
  process.exit(2);
}

const 输入 = JSON.parse(await readFile(path.resolve(输入路径), "utf8"));
const 文案 = String(输入.文案 || "");
const 素材 = Array.isArray(输入.素材) ? 输入.素材 : [];
const 重点词 = Array.isArray(输入.重点词) ? 输入.重点词.filter(Boolean).slice(0, 6) : [];
const 强制风格 = String(输入.强制风格 || "");
const 显示关键词 = 输入.显示关键词 === true;

const 合法风格 = new Set([
  "single-hero",
  "semantic-card",
  "window-stack",
  "source-callout",
  "split-compare",
  "multi-carousel",
]);

function 选择风格() {
  if (合法风格.has(强制风格)) return { styleId: 强制风格, reason: "用户强制指定" };
  if (素材.length === 1 && 素材.some((m) => String(m.sourceLabel || "").trim())) {
    return { styleId: "source-callout", reason: "单一素材提供了明确来源字段" };
  }
  if (素材.length === 2 && /(相比|对比|前后|一边|另一边|而|分别|区别|差别|差异|不同)/.test(文案)) {
    return { styleId: "split-compare", reason: "两个素材存在并列或对比关系" };
  }
  if (素材.length === 1 && /(来源|报告|研究|截图|证据|案例|原文|文件|资料显示|根据.+(?:报告|研究|文件|资料))/.test(文案)) {
    return { styleId: "source-callout", reason: "单一素材包含来源/证据意图" };
  }
  if (素材.length >= 3) {
    if (素材.length <= 4 && /(先|然后|最后|过程|阶段|从.+到|主次|补充)/.test(文案)) {
      return { styleId: "window-stack", reason: "2-4 个素材有顺序、过程或主次" };
    }
    return { styleId: "multi-carousel", reason: "3-6 个素材为同级轮巡" };
  }
  if (素材.length === 2) return { styleId: "split-compare", reason: "两个素材默认使用双窗并列，后续可改为层叠主次" };
  if (素材.length === 1 && 显示关键词 && 重点词.length >= 1) return { styleId: "semantic-card", reason: "用户明确要求显示 1-2 个口播关键词" };
  return { styleId: "single-hero", reason: "单一视觉锚点或同槽主题片段" };
}

const 选择 = 选择风格();
const 限制 = {
  "single-hero": [1, 5],
  "semantic-card": [1, 1],
  "window-stack": [2, 4],
  "source-callout": [1, 1],
  "split-compare": [2, 2],
  "multi-carousel": [3, 6],
}[选择.styleId];

const 警告 = [];
if (素材.length < 限制[0] || 素材.length > 限制[1]) {
  警告.push(`自动路由选择 ${选择.styleId}，但素材数应为 ${限制[0]}-${限制[1]}；请拆分批次或补充语义判断`);
}
if (素材.length > 6) 警告.push("单屏最多 6 个素材，请按语义拆成多个批次");
if (素材.length === 0) 警告.push("没有素材路径，当前计划不能进入正式渲染");
if (选择.styleId === "semantic-card" && 重点词.length > 2) 警告.push("只保留最必要的前 2 个短词，其余词不进入画面");

function 短文本(value, maxLength) {
  return Array.from(String(value || "").trim()).slice(0, maxLength).join("");
}

const 计划 = {
  styleId: 选择.styleId,
  routeReason: 选择.reason,
  warnings: 警告,
  duration: Number(输入.时长 || (选择.styleId === "multi-carousel" ? 8.2 : 5.6)),
  fps: 30,
  canvas: { width: 1920, height: 1080 },
  theme: {
    bg: "#F2EBDC",
    ink: "#171A1D",
    accent: "#FF5A36",
    surface: "#FFF9EF",
  },
  copy: {
    ghost: 短文本(输入.主题词 || "现场", 4),
    keywords: 选择.styleId === "semantic-card" ? 重点词.map((word) => 短文本(word, 6)).slice(0, 2) : [],
    sourceLabel: 选择.styleId === "source-callout" ? 短文本(素材[0]?.sourceLabel || "", 12) : "",
    relation: 选择.styleId === "split-compare" && 输入.显示关系词 === true ? 短文本(输入.关系词 || "", 4) : "",
    showRelation: 选择.styleId === "split-compare" && 输入.显示关系词 === true,
  },
  media: 素材.map((item, index) => ({
    type: item.type || (/(\.png|\.jpe?g|\.webp)$/i.test(item.path || "") ? "image" : "video"),
    src: item.path || "",
    label: item.label || `素材 ${index + 1}`,
    fit: item.fit || "cover",
    cropFocus: item.cropFocus || "center",
    mediaStart: Number(item.mediaStart || 0),
    loop: item.loop !== false,
  })),
};

const json = JSON.stringify(计划, null, 2);
if (输出路径) {
  await writeFile(path.resolve(输出路径), json + "\n", "utf8");
  console.log(`已生成：${path.resolve(输出路径)}`);
} else {
  console.log(json);
}
