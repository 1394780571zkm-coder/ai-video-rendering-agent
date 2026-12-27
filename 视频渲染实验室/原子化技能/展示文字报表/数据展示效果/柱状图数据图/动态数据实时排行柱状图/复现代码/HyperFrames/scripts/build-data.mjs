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

if (data.duration !== 12) fail("duration 必须为 12 秒");
if (!isFiniteNumber(data.bootstrapStart) || data.bootstrapStart < 0.5 || data.bootstrapStart > 1) {
  fail("bootstrapStart 必须在 0.5 至 1 秒");
}
if (!isFiniteNumber(data.bootstrapDuration) || data.bootstrapDuration < 0.4 || data.bootstrapDuration > 0.8) {
  fail("bootstrapDuration 必须在 0.4 至 0.8 秒");
}
if (data.liveStart !== 1.35) fail("liveStart 必须为 1.35 秒");
if (Math.abs(data.bootstrapStart + data.bootstrapDuration - data.liveStart) > 1e-9) {
  fail("快速起跑终点必须与 liveStart 严格首尾相接");
}
if (data.sampleInterval !== 1) fail("sampleInterval 必须为 1 秒");
if (!isFiniteNumber(data.axisMin) || !isFiniteNumber(data.axisMax) || data.axisMax <= data.axisMin) {
  fail("axisMin / axisMax 无效");
}
if (!Array.isArray(data.axisTicks) || data.axisTicks.length < 2 || data.axisTicks.some((value) => !isFiniteNumber(value))) {
  fail("axisTicks 至少包含两个有限数字");
}
if (!Array.isArray(data.entities) || data.entities.length < 5 || data.entities.length > 9) fail("entities 必须为 5 至 9 项");

const ids = new Set();
const originalOrder = new Map();
for (const [index, entity] of data.entities.entries()) {
  if (!entity || typeof entity !== "object") fail(`entities[${index}] 不是对象`);
  if (typeof entity.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(entity.id)) fail(`entities[${index}].id 格式错误`);
  if (ids.has(entity.id)) fail(`id 重复：${entity.id}`);
  ids.add(entity.id);
  originalOrder.set(entity.id, index);
  if (typeof entity.label !== "string" || !entity.label.trim()) fail(`${entity.id} 缺少 label`);
  if (typeof entity.mark !== "string" || !entity.mark.trim()) fail(`${entity.id} 缺少 mark`);
  if (!isHex(entity.colorFrom) || !isHex(entity.colorTo)) fail(`${entity.id} 的颜色必须是六位十六进制`);
}

if (!Array.isArray(data.stages) || data.stages.length < 2) fail("stages 至少需要两个阶段");
if (data.stages[0].at !== 0) fail("第一阶段 at 必须为 0");
let previousAt = -Infinity;
let previousValues = null;
const stages = data.stages.map((stage, stageIndex) => {
  if (!isFiniteNumber(stage.at) || stage.at <= previousAt) fail(`stages[${stageIndex}].at 必须严格递增`);
  if (stageIndex > 0 && stage.at - previousAt !== data.sampleInterval) {
    fail(`stages[${stageIndex}] 与前一秒必须严格相隔 1 秒`);
  }
  previousAt = stage.at;
  if (typeof stage.label !== "string" || !stage.label.trim()) fail(`stages[${stageIndex}] 缺少 label`);
  if (!stage.values || typeof stage.values !== "object" || Array.isArray(stage.values)) fail(`stages[${stageIndex}].values 无效`);
  const valueIds = Object.keys(stage.values);
  if (valueIds.length !== ids.size || valueIds.some((id) => !ids.has(id))) fail(`stages[${stageIndex}] 必须且只能包含全部实体`);
  for (const id of ids) {
    const value = stage.values[id];
    if (!isFiniteNumber(value) || value < data.axisMin || value > data.axisMax) fail(`stages[${stageIndex}].values.${id} 超出坐标轴`);
  }
  if (previousValues && ![...ids].some((id) => stage.values[id] !== previousValues[id])) {
    fail(`stages[${stageIndex}] 与前一秒完全相同，无法构成实时数据流`);
  }
  const orderedIds = [...ids].sort((a, b) => {
    const difference = stage.values[b] - stage.values[a];
    return difference !== 0 ? difference : originalOrder.get(a) - originalOrder.get(b);
  });
  const ranks = Object.fromEntries(orderedIds.map((id, rank) => [id, rank]));
  const ratios = Object.fromEntries([...ids].map((id) => [id, (stage.values[id] - data.axisMin) / (data.axisMax - data.axisMin)]));
  previousValues = stage.values;
  return { ...stage, orderedIds, ranks, ratios };
});

const lastStage = stages.at(-1);
const continuousMotionEnd = data.liveStart + lastStage.at;
const finalHold = data.duration - continuousMotionEnd;
if (finalHold < 0.5 || finalHold > 1) fail("连续数据流结束后必须只保留 0.5 至 1 秒末帧收束");

const normalized = {
  ...data,
  rowStep: 68,
  bootstrapEnd: data.liveStart,
  transitionDuration: data.sampleInterval,
  continuousMotionStart: data.liveStart,
  continuousMotionEnd,
  finalHold,
  entities: data.entities.map((entity, index) => ({ ...entity, sourceIndex: index, initialRank: stages[0].ranks[entity.id] })),
  stages,
};

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(path.resolve(outPath), `window.__CHART_DATA__ = ${JSON.stringify(normalized, null, 2)};\n`, "utf8");
console.log(JSON.stringify({
  ok: true,
  entities: normalized.entities.length,
  samples: normalized.stages.length,
  sampleInterval: normalized.sampleInterval,
  bootstrapStart: normalized.bootstrapStart,
  bootstrapDuration: normalized.bootstrapDuration,
  bootstrapEnd: normalized.bootstrapEnd,
  continuousMotionStart: normalized.continuousMotionStart,
  continuousMotionEnd: normalized.continuousMotionEnd,
  finalHold: normalized.finalHold,
  rowStep: normalized.rowStep,
  winners: normalized.stages.map((stage) => stage.orderedIds[0]),
}, null, 2));
