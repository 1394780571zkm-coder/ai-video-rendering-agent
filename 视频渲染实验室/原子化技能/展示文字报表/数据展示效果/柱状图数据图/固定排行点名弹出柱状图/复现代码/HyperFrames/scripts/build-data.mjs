import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const readArg = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
};

const configPath = readArg("--config");
const outPath = readArg("--out");
if (!configPath || !outPath) {
  console.error("用法：node scripts/build-data.mjs --config 输入数据.json --out data.generated.js");
  process.exit(1);
}

const data = JSON.parse(fs.readFileSync(configPath, "utf8"));
const fail = (message) => {
  console.error(`数据校验失败：${message}`);
  process.exit(2);
};
const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isHex = (value) => typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);

if (data.duration !== 10) fail("duration 必须为 10 秒");
if (!isFiniteNumber(data.bootstrapStart) || data.bootstrapStart < 0.5 || data.bootstrapStart > 1) {
  fail("bootstrapStart 必须在 0.5 至 1 秒");
}
if (!isFiniteNumber(data.bootstrapDuration) || data.bootstrapDuration < 0.45 || data.bootstrapDuration > 0.9) {
  fail("bootstrapDuration 必须在 0.45 至 0.9 秒");
}
const fixedValueAt = data.bootstrapStart + data.bootstrapDuration;
if (fixedValueAt > 1.8) fail("固定值落定时间不得晚于 1.8 秒");
if (!isFiniteNumber(data.axisMin) || !isFiniteNumber(data.axisMax) || data.axisMax <= data.axisMin) {
  fail("axisMin / axisMax 无效");
}
if (!Array.isArray(data.axisTicks) || data.axisTicks.length < 2 || data.axisTicks.some((value) => !isFiniteNumber(value))) {
  fail("axisTicks 至少包含两个有限数字");
}
if (!Array.isArray(data.rows) || data.rows.length < 5 || data.rows.length > 9) fail("rows 必须为 5 至 9 项");

const ids = new Set();
for (const [index, row] of data.rows.entries()) {
  if (!row || typeof row !== "object") fail(`rows[${index}] 不是对象`);
  if (typeof row.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(row.id)) fail(`rows[${index}].id 格式错误`);
  if (ids.has(row.id)) fail(`id 重复：${row.id}`);
  ids.add(row.id);
  if (typeof row.label !== "string" || !row.label.trim()) fail(`${row.id} 缺少 label`);
  if (typeof row.mark !== "string" || !row.mark.trim()) fail(`${row.id} 缺少 mark`);
  if (!isFiniteNumber(row.value) || row.value < data.axisMin || row.value > data.axisMax) fail(`${row.id} 的 value 超出坐标轴`);
  if (!isHex(row.colorFrom) || !isHex(row.colorTo)) fail(`${row.id} 的颜色必须是六位十六进制`);
}

if (!Array.isArray(data.mentions) || data.mentions.length < 1) fail("mentions 至少需要一项");
let previousEnd = 1.3;
for (const [index, mention] of data.mentions.entries()) {
  if (!ids.has(mention.id)) fail(`mentions[${index}] 引用了不存在的 id：${mention.id}`);
  if (!isFiniteNumber(mention.at) || !isFiniteNumber(mention.hold)) fail(`mentions[${index}] 的时间无效`);
  if (mention.hold < 0.7 || mention.hold > 1.8) fail(`mentions[${index}].hold 必须在 0.7 至 1.8 秒`);
  if (mention.at < previousEnd + 0.3) fail(`mentions[${index}] 与前一段重叠`);
  if (mention.at + mention.hold + 0.45 > data.duration - 0.25) fail(`mentions[${index}] 没有给末帧留足时间`);
  previousEnd = mention.at + mention.hold + 0.45;
}

const normalized = {
  ...data,
  rowStep: 68,
  fixedValueAt,
  rows: data.rows.map((row, index) => ({
    ...row,
    slot: index,
    ratio: (row.value - data.axisMin) / (data.axisMax - data.axisMin),
  })),
};

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(path.resolve(outPath), `window.__CHART_DATA__ = ${JSON.stringify(normalized, null, 2)};\n`, "utf8");
console.log(JSON.stringify({
  ok: true,
  rows: normalized.rows.length,
  mentions: normalized.mentions.length,
  bootstrapStart: normalized.bootstrapStart,
  bootstrapDuration: normalized.bootstrapDuration,
  fixedValueAt: normalized.fixedValueAt,
  rowStep: normalized.rowStep,
}, null, 2));
