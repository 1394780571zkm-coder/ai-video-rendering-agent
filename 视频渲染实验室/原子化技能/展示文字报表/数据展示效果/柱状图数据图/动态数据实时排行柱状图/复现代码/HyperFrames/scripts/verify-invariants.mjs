import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "data.generated.js"), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(source, sandbox, { filename: "data.generated.js" });
const data = sandbox.window.__CHART_DATA__;

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

assert(data && Array.isArray(data.entities) && data.entities.length > 0, "entities 必须是非空数组");
assert(Array.isArray(data.stages) && data.stages.length > 1, "stages 至少需要两个阶段");
assert(Number.isFinite(data.rowStep) && data.rowStep > 0, "rowStep 必须是正数");
assert(data.sampleInterval === 1, "sampleInterval 必须严格为 1 秒");
assert(data.liveStart === 1.35, "liveStart 必须严格为 1.35 秒");
assert(Number.isFinite(data.bootstrapStart) && data.bootstrapStart >= 0.5, "快速起跑时间无效");
assert(Number.isFinite(data.bootstrapDuration) && data.bootstrapDuration > 0, "快速起跑时长无效");
assert(Math.abs(data.bootstrapStart + data.bootstrapDuration - data.liveStart) < 1e-9, "快速起跑没有接上逐秒运行");
assert(data.bootstrapEnd === data.liveStart, "快速起跑终点错误");

const ids = data.entities.map((entity) => entity.id);
assert(new Set(ids).size === ids.length, "实体 id 不能重复");
const sourceIndex = Object.fromEntries(data.entities.map((entity) => [entity.id, entity.sourceIndex]));

let previousAt = -Infinity;
let previousStage = null;
const winners = [];
for (const stage of data.stages) {
  assert(stage.at >= 0 && stage.at > previousAt, "阶段时间必须严格递增");
  if (previousStage) {
    assert(stage.at - previousStage.at === data.sampleInterval, `采样 ${stage.at} 与前一秒没有首尾相接`);
    assert(ids.some((id) => stage.values[id] !== previousStage.values[id]), `采样 ${stage.at} 与前一秒完全相同`);
  }
  previousAt = stage.at;
  assert(stage.orderedIds.length === ids.length, `阶段 ${stage.at} 的排行长度错误`);
  assert(new Set(stage.orderedIds).size === ids.length, `阶段 ${stage.at} 的排行含重复项`);
  assert(ids.every((id) => stage.orderedIds.includes(id)), `阶段 ${stage.at} 的排行不是完整排列`);

  const expected = [...ids].sort((left, right) => {
    const difference = stage.values[right] - stage.values[left];
    return difference || sourceIndex[left] - sourceIndex[right];
  });
  assert(expected.every((id, index) => id === stage.orderedIds[index]), `阶段 ${stage.at} 未按数值降序排列`);
  stage.orderedIds.forEach((id, rank) => {
    assert(stage.ranks[id] === rank, `阶段 ${stage.at} 的 rank 映射错误：${id}`);
    assert(stage.ratios[id] > 0 && stage.ratios[id] <= 1, `阶段 ${stage.at} 的柱长比例越界：${id}`);
  });

  const ySlots = stage.orderedIds.map((_, rank) => rank * data.rowStep);
  for (let index = 1; index < ySlots.length; index += 1) {
    assert(ySlots[index] - ySlots[index - 1] === data.rowStep, `阶段 ${stage.at} 的行间距不一致`);
  }
  winners.push({ at: stage.at, id: stage.orderedIds[0], value: stage.values[stage.orderedIds[0]] });
  previousStage = stage;
}

const expectedMotionEnd = data.liveStart + data.stages.at(-1).at;
assert(data.continuousMotionStart === data.liveStart, "连续运行起点错误");
assert(data.continuousMotionEnd === expectedMotionEnd, "连续运行终点错误");
assert(data.finalHold === data.duration - expectedMotionEnd, "末帧收束时长错误");
assert(data.finalHold >= 0.5 && data.finalHold <= 1, "末帧收束必须为 0.5 至 1 秒");

const intervals = data.stages.slice(1).map((stage, index) => ({
  from: data.liveStart + data.stages[index].at,
  to: data.liveStart + stage.at,
}));
for (let index = 1; index < intervals.length; index += 1) {
  assert(intervals[index - 1].to === intervals[index].from, `连续区间 ${index} 存在空档`);
}

console.log(JSON.stringify({
  ok: true,
  mode: "dynamic-ranking-bar-race",
  startValue: 0,
  bootstrapStart: data.bootstrapStart,
  bootstrapDuration: data.bootstrapDuration,
  bootstrapEnd: data.bootstrapEnd,
  entities: data.entities.length,
  samples: data.stages.length,
  sampleInterval: data.sampleInterval,
  continuousMotionStart: data.continuousMotionStart,
  continuousMotionEnd: data.continuousMotionEnd,
  continuousIntervals: intervals.length,
  noIdleGaps: true,
  rowStep: data.rowStep,
  transitionDuration: data.transitionDuration,
  finalHold: data.finalHold,
  winners,
}, null, 2));
