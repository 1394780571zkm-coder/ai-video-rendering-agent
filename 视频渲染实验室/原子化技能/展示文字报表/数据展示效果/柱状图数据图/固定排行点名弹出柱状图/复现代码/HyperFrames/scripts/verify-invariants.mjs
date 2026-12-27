import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "data.generated.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(source, sandbox, { filename: "data.generated.js" });
const data = sandbox.window.__CHART_DATA__;

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

assert(data && Array.isArray(data.rows) && data.rows.length > 0, "rows 必须是非空数组");
assert(Number.isFinite(data.rowStep) && data.rowStep > 0, "rowStep 必须是正数");
assert(Number.isFinite(data.bootstrapStart) && data.bootstrapStart >= 0.5, "快速起跑时间无效");
assert(Number.isFinite(data.bootstrapDuration) && data.bootstrapDuration > 0, "快速起跑时长无效");
assert(data.fixedValueAt === data.bootstrapStart + data.bootstrapDuration, "固定值落定时间没有接上起跑终点");
assert(data.fixedValueAt <= 1.8, "固定值落定过晚");
assert(!/(slowRun|baseValue|baseRatio)/.test(`${source}\n${html}`), "固定版仍残留慢速运行字段");
assert((html.match(/scaleX:/g) || []).length === 2, "固定版柱长只能有起点 0 和最终比例两个 scaleX 定义");
assert((html.match(/innerText: row\.value/g) || []).length === 1, "固定版数字只能补间一次到最终 value");

const ids = data.rows.map((row) => row.id);
assert(new Set(ids).size === ids.length, "行 id 不能重复");
data.rows.forEach((row, index) => {
  assert(row.slot === index, `固定行位错误：${row.id} 的 slot 应为 ${index}`);
  assert(row.ratio > 0 && row.ratio <= 1, `柱长比例越界：${row.id}`);
});

let previousMentionAt = -Infinity;
for (const mention of data.mentions) {
  assert(ids.includes(mention.id), `点名对象不存在：${mention.id}`);
  assert(mention.at > previousMentionAt, "点名时间必须严格递增");
  assert(mention.hold > 0, `点名持续时间必须为正数：${mention.id}`);
  previousMentionAt = mention.at;
}

const ySlots = data.rows.map((row) => row.slot * data.rowStep);
for (let index = 1; index < ySlots.length; index += 1) {
  assert(ySlots[index] - ySlots[index - 1] === data.rowStep, "固定行位间距不一致");
}

console.log(JSON.stringify({
  ok: true,
  mode: "fixed-order-popout",
  startValue: 0,
  bootstrapStart: data.bootstrapStart,
  bootstrapDuration: data.bootstrapDuration,
  fixedValueAt: data.fixedValueAt,
  valuesStayFixed: true,
  rows: data.rows.length,
  rowStep: data.rowStep,
  ySlots,
  mentions: data.mentions.map(({ id, at }) => ({ id, at })),
}, null, 2));
