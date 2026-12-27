import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inputArg = process.argv[2] || "params/内容输入.json";
const inputPath = path.resolve(projectRoot, inputArg);
const outputPath = path.resolve(projectRoot, "runtime-data.js");

function fail(message) {
  console.error(`[build-input] ${message}`);
  process.exit(1);
}

function isInsideProject(candidate) {
  const relative = path.relative(projectRoot, candidate);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

if (!isInsideProject(inputPath)) {
  fail("输入 JSON 必须位于 HyperFrames 母工程内部。");
}

if (!fs.existsSync(inputPath)) {
  fail(`找不到输入文件：${inputArg}`);
}

let data;
try {
  data = JSON.parse(fs.readFileSync(inputPath, "utf8"));
} catch (error) {
  fail(`JSON 解析失败：${error.message}`);
}

const modes = new Set(["text", "icon", "dual"]);
const relationTypes = new Set(["connection", "sequence", "contains"]);
const iconKeys = new Set(["signal", "wave", "tower", "device"]);
const canvas = data.canvas || {};
const core = data.core || {};
const nodes = Array.isArray(data.nodes) ? data.nodes : [];

if (Object.hasOwn(data, "labels")) {
  fail("禁止 labels 外围文案；画面四周不得放置英文眉题、说明句、页码或类似水印的装饰文字。");
}

if (canvas.width !== 1920 || canvas.height !== 1080 || canvas.fps !== 30) {
  fail("当前母工程只接受 1920×1080、30fps。");
}

if (!Number.isFinite(canvas.duration) || canvas.duration <= 0) {
  fail("canvas.duration 必须是正数。");
}

if (!core.label || !modes.has(core.mode)) {
  fail("core.label 必填，core.mode 必须是 text、icon 或 dual。");
}

if ((core.mode === "icon" || core.mode === "dual") && !iconKeys.has(core.icon)) {
  fail("核心使用图标模式时，icon 必须是母工程支持的本地图标键。");
}

if (nodes.length < 2 || nodes.length > 5) {
  fail("nodes 必须有 2 至 5 项。");
}

const ids = new Set();
let previousAt = -Infinity;
nodes.forEach((node, index) => {
  if (!/^[a-z0-9-]+$/.test(node.id || "")) {
    fail(`nodes[${index}].id 只允许小写字母、数字和短横线。`);
  }
  if (ids.has(node.id)) {
    fail(`节点 id 重复：${node.id}`);
  }
  ids.add(node.id);
  if (!node.label || !modes.has(node.mode)) {
    fail(`nodes[${index}] 缺少 label 或 mode 无效。`);
  }
  if ((node.mode === "icon" || node.mode === "dual") && !iconKeys.has(node.icon)) {
    fail(`nodes[${index}] 使用图标模式时必须提供受支持的 icon。`);
  }
  if (!relationTypes.has(node.relationType)) {
    fail(`nodes[${index}].relationType 无效。`);
  }
  if (!node.relationLabel || [...node.relationLabel].length > 4) {
    fail(`nodes[${index}].relationLabel 必须是 1 至 4 个字符。`);
  }
  if (!Number.isFinite(node.at) || node.at <= previousAt) {
    fail("节点 at 必须是严格递增的秒数。");
  }
  previousAt = node.at;
});

if (canvas.duration < previousAt + 2.5) {
  fail("canvas.duration 至少要比最后一个节点的 at 多 2.5 秒。");
}

const payload = `window.NOUN_INTRO_DATA = ${JSON.stringify(data, null, 2)};\n`;
fs.writeFileSync(outputPath, payload, "utf8");
console.log(
  JSON.stringify(
    {
      ok: true,
      input: path.relative(projectRoot, inputPath),
      output: path.relative(projectRoot, outputPath),
      core: core.label,
      nodeCount: nodes.length,
      duration: canvas.duration
    },
    null,
    2
  )
);
