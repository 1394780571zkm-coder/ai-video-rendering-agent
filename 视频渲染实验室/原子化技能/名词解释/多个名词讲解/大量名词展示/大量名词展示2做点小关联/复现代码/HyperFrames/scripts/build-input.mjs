import { access, copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inputPath = path.resolve(projectDir, process.argv[2] || "用户输入.json");
const outputPath = path.join(projectDir, "runtime-data.js");
const htmlPath = path.join(projectDir, "index.html");

function fail(message) {
  console.error(`输入错误：${message}`);
  process.exit(1);
}

function isInsideProject(candidate) {
  const relative = path.relative(projectDir, candidate);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

async function readable(candidate, label) {
  try {
    await access(candidate, constants.R_OK);
  } catch {
    fail(`${label}不存在或不可读：${candidate}`);
  }
}

function chromaHelperPath() {
  const codexRoot = process.env.CODEX_HOME
    ? path.resolve(process.env.CODEX_HOME)
    : path.join(process.env.USERPROFILE || "", ".codex");
  return path.join(codexRoot, "skills", ".system", "imagegen", "scripts", "remove_chroma_key.py");
}

async function prepareChroma(sourcePath, targetPath) {
  await readable(sourcePath, "绿幕源");
  const keyedPath = path.join(
    projectDir,
    "assets",
    "chroma-keyed",
    `${path.parse(targetPath).name}-keyed.png`,
  );
  await mkdir(path.dirname(keyedPath), { recursive: true });
  await mkdir(path.dirname(targetPath), { recursive: true });
  let shouldKey = true;
  try {
    const [sourceInfo, keyedInfo] = await Promise.all([stat(sourcePath), stat(keyedPath)]);
    shouldKey = sourceInfo.mtimeMs > keyedInfo.mtimeMs;
  } catch {
    shouldKey = true;
  }

  if (shouldKey) {
    const helper = chromaHelperPath();
    await readable(helper, "绿幕抠图工具");
    const python = process.platform === "win32" ? "py" : "python3";
    const result = spawnSync(
      python,
      [
        helper,
        "--input",
        sourcePath,
        "--out",
        keyedPath,
        "--auto-key",
        "border",
        "--soft-matte",
        "--transparent-threshold",
        "12",
        "--opaque-threshold",
        "220",
        "--despill",
        "--force",
      ],
      { stdio: "inherit" },
    );
    if (result.status !== 0) fail(`绿幕抠图失败：${path.basename(sourcePath)}`);
  }

  await readable(keyedPath, "抠图中间产物");
  let shouldPublish = true;
  try {
    const [keyedInfo, targetInfo] = await Promise.all([stat(keyedPath), stat(targetPath)]);
    shouldPublish = keyedInfo.mtimeMs > targetInfo.mtimeMs;
  } catch {
    shouldPublish = true;
  }
  if (shouldPublish) await copyFile(keyedPath, targetPath);
  await readable(targetPath, "透明 PNG 成品");
}

let parsed;
try {
  parsed = JSON.parse(await readFile(inputPath, "utf8"));
} catch (error) {
  fail(`无法读取 ${path.basename(inputPath)}：${error.message}`);
}

if (!Array.isArray(parsed.items) || parsed.items.length < 7 || parsed.items.length > 12) {
  fail("items 必须为 7 至 12 项。");
}

const duration = Number(parsed.narrationDurationSec);
if (!Number.isFinite(duration) || duration < 6 || duration > 30) {
  fail("narrationDurationSec 必须为 6 至 30 秒。");
}

const allowedDirections = new Set(["top", "bottom", "left", "right", "center"]);
const allowedRows = new Set(["top", "bottom"]);
const ids = new Set();
let anchorCount = 0;

for (const [index, item] of parsed.items.entries()) {
  const number = index + 1;
  if (!item || !/^[a-z0-9-]+$/.test(String(item.id || ""))) {
    fail(`第 ${number} 项 id 只能使用小写字母、数字和连字符。`);
  }
  if (ids.has(item.id)) fail(`id 重复：${item.id}`);
  ids.add(item.id);
  if (!String(item.noun || "").trim()) fail(`第 ${number} 项缺少 noun。`);
  if (!/^[a-z0-9-]+$/.test(String(item.topicGroup || ""))) {
    fail(`第 ${number} 项 topicGroup 只能使用小写字母、数字和连字符。`);
  }
  if (!allowedDirections.has(item.from)) fail(`第 ${number} 项 from 不合法：${item.from}`);
  if (item.role !== "anchor" && !allowedRows.has(item.row)) {
    fail(`第 ${number} 项 row 必须为 top 或 bottom：${item.id}`);
  }

  const x = Number(item.x);
  const y = Number(item.y);
  const size = Number(item.size);
  const at = Number(item.at);
  if (![x, y, size, at].every(Number.isFinite)) fail(`第 ${number} 项位置、尺寸或时间不是数字。`);
  const maximumSize = item.role === "anchor" ? 480 : 420;
  if (size < 240 || size > maximumSize) {
    fail(`第 ${number} 项 size 必须为 240 至 ${maximumSize}，不能把主体缩成小图标。`);
  }
  if (item.role === "anchor" && size < 300) fail(`核心对象 size 不能小于 300：${item.id}`);
  if (x - size / 2 < 40 || x + size / 2 > 1880 || y - size / 2 < 40 || y + size / 2 > 1040) {
    fail(`第 ${number} 项超出 40px 安全边界：${item.id}`);
  }
  if (at < 0.2 || at > duration - 1.2) fail(`第 ${number} 项 at 必须在 0.2 秒到结尾前 1.2 秒之间。`);
  if (item.role === "anchor") anchorCount += 1;
  if (item.exitAt !== undefined) {
    const exitAt = Number(item.exitAt);
    if (!Number.isFinite(exitAt) || exitAt < at + 0.75 || exitAt > duration - 0.5) {
      fail(`第 ${number} 项 exitAt 必须晚于入场至少 0.75 秒，且位于结尾前 0.5 秒：${item.id}`);
    }
    if (item.role === "anchor") fail(`核心对象不能设置 exitAt：${item.id}`);
  }
  const hasMove = item.moveAt !== undefined || item.toX !== undefined || item.toY !== undefined || item.toSize !== undefined;
  if (hasMove) {
    const moveAt = Number(item.moveAt);
    const toX = Number(item.toX);
    const toY = Number(item.toY);
    const toSize = item.toSize === undefined ? size : Number(item.toSize);
    if (item.role !== "anchor") fail(`只有 role=anchor 的核心对象可以跨阶段移动：${item.id}`);
    if (![moveAt, toX, toY, toSize].every(Number.isFinite)) {
      fail(`核心对象的 moveAt、toX、toY 必须同时填写：${item.id}`);
    }
    if (toSize < 300 || toSize > 420) fail(`核心对象最终尺寸 toSize 必须为 300 至 420：${item.id}`);
    if (moveAt < at + 0.75 || moveAt > duration - 1.65) {
      fail(`核心对象 moveAt 必须在入场稳定后，且为最终关系图留出时间：${item.id}`);
    }
    if (toX - toSize / 2 < 40 || toX + toSize / 2 > 1880 || toY - toSize / 2 < 40 || toY + toSize / 2 > 1040) {
      fail(`核心对象移动终点超出 40px 安全边界：${item.id}`);
    }
  }

  const imagePath = path.resolve(projectDir, item.image || "");
  if (!isInsideProject(imagePath)) fail(`第 ${number} 项 image 必须位于母工程内。`);
  if (item.greenScreen) {
    const greenPath = path.resolve(projectDir, item.greenScreen);
    if (!isInsideProject(greenPath)) fail(`第 ${number} 项 greenScreen 必须位于母工程内。`);
    await prepareChroma(greenPath, imagePath);
  }
  await readable(imagePath, `第 ${number} 项 image`);
}

if (anchorCount > 1) fail("最多只能有一个 role=anchor 的中心对象。");

const rows = new Map();
for (const item of parsed.items.filter((entry) => entry.role !== "anchor")) {
  const key = `${item.topicGroup}:${item.row}`;
  const rowItems = rows.get(key) || [];
  rowItems.push(item);
  rows.set(key, rowItems);
}
for (const [key, rowItems] of rows) {
  if (rowItems.length > 4) fail(`同一并排行 ${key} 最多放 4 个对象；更多对象请增加另一行。`);
  if (rowItems.length < 2) continue;
  const ys = rowItems.map((item) => Number(item.y));
  if (Math.max(...ys) - Math.min(...ys) > 12) fail(`同一并排行 ${key} 的 y 坐标必须对齐。`);
  const xs = rowItems.map((item) => Number(item.x)).sort((a, b) => a - b);
  const minimumSpan = { 2: 420, 3: 760, 4: 1050 }[xs.length];
  if (minimumSpan && xs.at(-1) - xs[0] < minimumSpan) {
    fail(`同一并排行 ${key} 横向展开不足，主体不能缩在画面中央一小块。`);
  }
  if (xs.length >= 3) {
    const gaps = xs.slice(1).map((x, index) => x - xs[index]);
    if (Math.max(...gaps) - Math.min(...gaps) > 36) {
      fail(`同一并排行 ${key} 的横向间距必须均匀。`);
    }
  }
}

const relations = Array.isArray(parsed.relations) ? parsed.relations : [];
const relationKeys = new Set();
let latestBeat = Math.max(...parsed.items.map((item) => Number(item.at) + 0.58));

for (const [index, relation] of relations.entries()) {
  const number = index + 1;
  if (!ids.has(relation.from) || !ids.has(relation.to)) {
    fail(`第 ${number} 条关系引用了不存在的 id。`);
  }
  if (relation.from === relation.to) fail(`第 ${number} 条关系不能自连。`);
  const key = `${relation.from}->${relation.to}`;
  if (relationKeys.has(key)) fail(`关系重复：${key}`);
  relationKeys.add(key);
  const at = Number(relation.at);
  if (!Number.isFinite(at) || at < 0.2 || at > duration - 1.0) {
    fail(`第 ${number} 条关系 at 必须保证结尾至少留 1 秒。`);
  }
  const source = parsed.items.find((item) => item.id === relation.from);
  const target = parsed.items.find((item) => item.id === relation.to);
  const sourceReady = Math.max(Number(source.at) + 0.58, source.moveAt === undefined ? 0 : Number(source.moveAt) + 0.65);
  const targetReady = Math.max(Number(target.at) + 0.58, target.moveAt === undefined ? 0 : Number(target.moveAt) + 0.65);
  if (at < Math.max(sourceReady, targetReady)) {
    fail(`关系 ${key} 必须在两端对象落位后再出现。`);
  }
  if (
    (source.exitAt !== undefined && at >= Number(source.exitAt)) ||
    (target.exitAt !== undefined && at >= Number(target.exitAt))
  ) {
    fail(`关系 ${key} 引用了已经退出当前话题的对象。`);
  }
  latestBeat = Math.max(latestBeat, at + 0.55);
}

for (const item of parsed.items) {
  if (item.exitAt !== undefined) latestBeat = Math.max(latestBeat, Number(item.exitAt) + 0.36);
  if (item.moveAt !== undefined) latestBeat = Math.max(latestBeat, Number(item.moveAt) + 0.65);
}

if (duration - latestBeat < 1.0) {
  fail("最后一个对象或关系完成后必须至少定格 1 秒。");
}

const cleanInput = {
  narrationText: String(parsed.narrationText || ""),
  narrationDurationSec: duration,
  showLabels: Boolean(parsed.showLabels),
  items: parsed.items.map(({ id, noun, topicGroup, row, image, x, y, size, at, exitAt, from, role, moveAt, toX, toY, toSize }) => ({
    id,
    noun,
    topicGroup,
    row,
    image: String(image).replaceAll("\\", "/"),
    x: Number(x),
    y: Number(y),
    size: Number(size),
    at: Number(at),
    exitAt: exitAt === undefined ? undefined : Number(exitAt),
    from,
    role: role === "anchor" ? "anchor" : "item",
    moveAt: moveAt === undefined ? undefined : Number(moveAt),
    toX: toX === undefined ? undefined : Number(toX),
    toY: toY === undefined ? undefined : Number(toY),
    toSize: toSize === undefined ? undefined : Number(toSize),
  })),
  relations: relations.map(({ from, to, at }) => ({ from, to, at: Number(at) })),
};

const serialized = JSON.stringify(cleanInput, null, 2).replace(/<\/script/gi, "<\\/script");
await writeFile(outputPath, `window.__nounNetworkInput = ${serialized};\n`, "utf8");

const html = await readFile(htmlPath, "utf8");
const durationPattern = /data-duration="[0-9.]+"\s+data-duration-source="input"/;
if (!durationPattern.test(html)) fail("index.html 缺少根时长标记。");
const updatedHtml = html.replace(
  durationPattern,
  `data-duration="${duration}" data-duration-source="input"`,
);
if (updatedHtml !== html) await writeFile(htmlPath, updatedHtml, "utf8");

console.log(`已写入 ${cleanInput.items.length} 个名词、${cleanInput.relations.length} 条有证据关系，总时长 ${duration}s。`);
