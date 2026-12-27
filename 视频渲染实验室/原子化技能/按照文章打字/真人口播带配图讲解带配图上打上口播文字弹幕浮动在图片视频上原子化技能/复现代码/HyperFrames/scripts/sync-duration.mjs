import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const valueAfter = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const variablesPath = path.resolve(valueAfter("--variables", "variables.generated.json"));
const compositionPath = path.resolve(valueAfter("--file", "index.html"));
const variables = JSON.parse(fs.readFileSync(variablesPath, "utf8"));
const nextDuration = Number(variables.durationSeconds);
if (!Number.isFinite(nextDuration) || nextDuration <= 0) throw new Error("durationSeconds 必须是大于 0 的数字。");
let html = fs.readFileSync(compositionPath, "utf8");
const rootMatch = html.match(/<[^>]+id="root"[^>]+data-duration="([0-9.]+)"/);
if (!rootMatch) throw new Error("找不到 root 的 data-duration。");
const previousDuration = rootMatch[1];
const escaped = previousDuration.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
html = html.replace(new RegExp(`data-duration="${escaped}"`, "g"), `data-duration="${nextDuration}"`);
fs.writeFileSync(compositionPath, html, "utf8");
console.log(`已同步渲染时长：${previousDuration}s -> ${nextDuration}s`);
