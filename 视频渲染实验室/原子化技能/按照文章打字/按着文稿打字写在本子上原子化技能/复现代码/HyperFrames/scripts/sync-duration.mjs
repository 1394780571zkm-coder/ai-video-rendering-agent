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

if (!Number.isFinite(nextDuration) || nextDuration <= 0) {
  throw new Error("durationSeconds 必须是大于 0 的数字。");
}

let html = fs.readFileSync(compositionPath, "utf8");
const declarationsMatch = html.match(/data-composition-variables='([\s\S]*?)'/);
if (!declarationsMatch) {
  throw new Error("找不到 data-composition-variables。");
}

const declarations = JSON.parse(declarationsMatch[1].replaceAll("&#39;", "'"));
const declarationIds = new Set(declarations.map((item) => item.id));
for (const [id, value] of Object.entries(variables)) {
  if (!declarationIds.has(id)) {
    throw new Error(`变量 ${id} 没有在 data-composition-variables 中声明。`);
  }
  const declaration = declarations.find((item) => item.id === id);
  declaration.default = value;
}

const nextDeclarations = JSON.stringify(declarations).replaceAll("'", "&#39;");
html = html.replace(
  declarationsMatch[0],
  `data-composition-variables='${nextDeclarations}'`,
);

const rootMatch = html.match(/<[^>]+id="root"[^>]+data-duration="([0-9.]+)"/);
if (!rootMatch) {
  throw new Error("找不到 root 的 data-duration。");
}

const previousDuration = rootMatch[1];
const escaped = previousDuration.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
html = html.replace(new RegExp(`data-duration="${escaped}"`, "g"), `data-duration="${nextDuration}"`);

const defaultsMatch = html.match(/const defaults=(\{[^\n]+\});/);
if (!defaultsMatch) {
  throw new Error("找不到脚本中的 defaults。");
}
html = html.replace(defaultsMatch[1], JSON.stringify(variables));

fs.writeFileSync(compositionPath, html, "utf8");
console.log(`已同步输入变量与渲染时长：${previousDuration}s -> ${nextDuration}s`);
