import { spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlanFromText } from "../复现代码/HyperFrames/scripts/content-engine.mjs";

const skillDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const masterProject = path.join(skillDir, "复现代码", "HyperFrames");
const npmCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
const npxCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");

function parseArgs(argv) {
  const args = { planOnly: false, resume: false, quality: "high" };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--script-file") args.scriptFile = path.resolve(argv[++index]);
    else if (token === "--text") args.inlineText = argv[++index];
    else if (token === "--experiment-name") args.experimentName = argv[++index];
    else if (token === "--output-dir") args.outputDir = path.resolve(argv[++index]);
    else if (token === "--quality") args.quality = argv[++index];
    else if (token === "--plan-only") args.planOnly = true;
    else if (token === "--resume") args.resume = true;
    else throw new Error(`未知参数: ${token}`);
  }
  if (args.scriptFile && args.inlineText !== undefined) {
    throw new Error("--script-file 与 --text 只能选择一个。");
  }
  if (!args.scriptFile && args.inlineText === undefined) {
    throw new Error("缺少口播文稿：请使用 --script-file 提供本地文稿，或使用 --text 直接传入正文。");
  }
  if (args.inlineText !== undefined && !args.inlineText.trim()) {
    throw new Error("--text 不能是空文本。");
  }
  if (!new Set(["draft", "standard", "high"]).has(args.quality)) throw new Error("--quality 只能是 draft、standard 或 high。");
  return args;
}

function safeName(value) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001F]/gu, "_").replace(/\s+/gu, "_").slice(0, 60) || "口播文稿";
}

function timestamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function run(command, args, cwd, env = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`命令失败 (${result.status}): ${command} ${args.join(" ")}`);
}

async function copyMaster(destination) {
  const blocked = new Set(["node_modules", ".hyperframes", "renders", "snapshots"]);
  await fsp.cp(masterProject, destination, {
    recursive: true,
    filter(source) {
      const relative = path.relative(masterProject, source);
      return !relative.split(path.sep).some((part) => blocked.has(part));
    },
  });
}

const args = parseArgs(process.argv.slice(2));
if (args.scriptFile && !fs.existsSync(args.scriptFile)) throw new Error(`找不到口播文稿: ${args.scriptFile}`);
if (!fs.existsSync(npmCli) || !fs.existsSync(npxCli)) {
  throw new Error(`找不到随 Node 安装的 npm/npx CLI: ${path.dirname(process.execPath)}`);
}

const sourceType = args.scriptFile ? "file" : "inline-text";
const sourceLabel = args.scriptFile || "命令行直接文稿";
const rawText = args.scriptFile ? await fsp.readFile(args.scriptFile, "utf8") : args.inlineText;
const plan = buildPlanFromText(rawText);
const planSummary = {
  ok: true,
  planOnly: args.planOnly,
  sourceType,
  source: sourceLabel,
  duration: plan.duration,
  segmentCount: plan.segmentCount,
  sourceCharCount: plan.sourceCharCount,
  charSeconds: plan.charSeconds,
  lineCharSeconds: plan.lineCharSeconds,
  timingRule: plan.timingRule,
  segments: plan.segments.map(({ index, text, charCount, start, typingStart, typeEnd, end, typingDuration, lineDuration, nextLineStart, holdDuration, accentText, camera }) => ({
    index: index + 1,
    text,
    charCount,
    start,
    typingStart,
    typeEnd,
    end,
    typingDuration,
    lineDuration,
    nextLineStart,
    holdDuration,
    accentText,
    camera,
  })),
};

if (args.planOnly) {
  process.stdout.write(`${JSON.stringify(planSummary, null, 2)}\n`);
  process.exit(0);
}

const sourceName = args.scriptFile ? path.parse(args.scriptFile).name : "直接文稿";
const fallbackName = `实验_${timestamp()}_${safeName(sourceName)}`;
const experimentName = safeName(args.experimentName || fallbackName);
const experimentDir = args.outputDir || path.join(skillDir, "实验文件夹", experimentName);
const projectDir = path.join(experimentDir, "复现代码", "HyperFrames");
const inputCopy = path.join(experimentDir, "口播文稿.txt");
const resultDir = path.join(experimentDir, "渲染结果");
const outputFile = path.join(resultDir, "按照用户口播文案打字_成片.mp4");

if (fs.existsSync(experimentDir) && !args.resume) {
  throw new Error(`实验目录已经存在: ${experimentDir}。确认继续同一实验时追加 --resume。`);
}

if (!fs.existsSync(projectDir)) {
  await fsp.mkdir(path.dirname(projectDir), { recursive: true });
  await copyMaster(projectDir);
}
await fsp.mkdir(resultDir, { recursive: true });
if (args.scriptFile) await fsp.copyFile(args.scriptFile, inputCopy);
else await fsp.writeFile(inputCopy, `${rawText.trim()}\n`, "utf8");

const buildArgs = ["scripts/build-content.mjs", "--input", inputCopy];
run(process.execPath, buildArgs, projectDir);

const runId = `type-narration-${Date.now()}`;
run(process.execPath, [npmCli, "run", "check"], projectDir, { HYPERFRAMES_RUN_ID: runId });
run(process.execPath, [npmCli, "run", "snapshot"], projectDir, { HYPERFRAMES_RUN_ID: runId });
run(
  process.execPath,
  [npxCli, "--yes", "hyperframes@0.7.88", "render", "--quality", args.quality, "--output", outputFile],
  projectDir,
  { HYPERFRAMES_RUN_ID: runId },
);

const ffprobe = spawnSync(
  "ffprobe",
  ["-v", "error", "-show_entries", "format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate", "-of", "json", outputFile],
  { encoding: "utf8", windowsHide: true },
);
if (ffprobe.status !== 0) throw new Error(`ffprobe 验证失败: ${ffprobe.stderr || "未知错误"}`);
const probe = JSON.parse(ffprobe.stdout);

const manifest = {
  ...planSummary,
  planOnly: false,
  experimentDir,
  projectDir,
  outputFile,
  quality: args.quality,
  probe,
};
await fsp.writeFile(path.join(experimentDir, "run-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
