import { access, readFile, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inputPath = path.resolve(projectDir, process.argv[2] || "用户输入.json");
const outputPath = path.join(projectDir, "runtime-data.js");

function fail(message) {
  console.error(`输入错误：${message}`);
  process.exitCode = 1;
}

function estimateNarrationDurationSec(text) {
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
  const latinWords = (text.match(/[A-Za-z][A-Za-z0-9+.-]*/g) || []).length;
  const pauses = (text.match(/[，、；。：]/g) || []).length;
  return Number(Math.max(12, cjk / 4.6 + latinWords / 2.8 + pauses * 0.28).toFixed(1));
}

let parsed;
try {
  parsed = JSON.parse(await readFile(inputPath, "utf8"));
} catch (error) {
  fail(`无法读取 ${path.basename(inputPath)}：${error.message}`);
  process.exit();
}

if (!Array.isArray(parsed.items) || parsed.items.length < 8) {
  fail("items 至少需要 8 项，才能形成持续的双列素材流。");
  process.exit();
}

for (const [index, item] of parsed.items.entries()) {
  if (!item || typeof item.company !== "string" || !item.company.trim()) {
    fail(`第 ${index + 1} 项缺少 company。`);
    process.exit();
  }
  if (!item.image || typeof item.image !== "string") {
    fail(`第 ${index + 1} 项必须提供真实 Logo 图片 image。`);
    process.exit();
  }
  const assetPath = path.resolve(projectDir, item.image);
  try {
    await access(assetPath, constants.R_OK);
  } catch {
    fail(`第 ${index + 1} 项的 image 不存在：${item.image}`);
    process.exit();
  }
}

const narrationText = String(parsed.narrationText || parsed.items.map((item) => `${item.company}${item.model ? `——${item.model}` : ""}`).join("。"));
const narrationDurationSec = Number(parsed.narrationDurationSec) > 0
  ? Number(parsed.narrationDurationSec)
  : estimateNarrationDurationSec(narrationText);
const itemsPerLane = Math.ceil(parsed.items.length / 2);

const cleanInput = {
  hasPresenter: Boolean(parsed.hasPresenter),
  narrationText,
  narrationDurationSec,
  layout: {
    totalItems: parsed.items.length,
    itemsPerLane,
    visiblePerLane: Math.min(5, Math.max(2, itemsPerLane)),
    entryIntervalSec: Number((narrationDurationSec / itemsPerLane).toFixed(2))
  },
  items: parsed.items.map(({ company, model, image, accent, soft }) => ({ company, model, image, accent, soft }))
};

const serialized = JSON.stringify(cleanInput, null, 2).replace(/<\/script/gi, "<\\/script");
await writeFile(outputPath, `window.__nounStreamInput = ${serialized};\n`, "utf8");
console.log(`已写入 ${cleanInput.items.length} 个真实 Logo，预计口播 ${narrationDurationSec}s；每侧 ${itemsPerLane} 项、同屏 ${cleanInput.layout.visiblePerLane} 项、每项换位 ${cleanInput.layout.entryIntervalSec}s。`);
