import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, "..");
const projectRoot = path.join(skillRoot, "复现代码", "HyperFrames");
const allowedIcons = new Set(["tower", "bridge", "waves", "skyline", "pin", "globe"]);
const allowedCoreIcons = new Set(["rider", "population"]);
const defaultSnapshotTimes = "0.1,1.2,2.6,4.35,6.7,9.4,11.8";
const runtimeCache = path.join(process.env.TEMP || process.env.TMP || projectRoot, "codex-3d-pie-npm-cache");
fs.mkdirSync(runtimeCache, { recursive: true });

function fail(message) {
  console.error(`输入错误：${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const result = { render: false, snapshotAt: "", output: "", experiment: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--input") result.input = argv[++i];
    else if (token === "--render") result.render = true;
    else if (token === "--output") result.output = argv[++i];
    else if (token === "--snapshot-at") result.snapshotAt = argv[++i];
    else if (token === "--experiment") result.experiment = argv[++i];
    else fail(`未知参数 ${token}`);
  }
  if (!result.input) fail("必须提供 --input <JSON路径>");
  if (result.experiment && /[\\/:*?\"<>|]/.test(result.experiment)) fail("实验名称不能包含路径分隔符或 Windows 禁用字符");
  return result;
}

function validate(data) {
  if (!Array.isArray(data.titleLines) || data.titleLines.length !== 2) fail("titleLines 必须恰好两行");
  if (!Array.isArray(data.segments) || data.segments.length !== 5) fail("segments 必须恰好五项");
  if (!/^[a-z0-9-]+$/.test(data.slug || "")) fail("slug 只能包含小写英文、数字和短横线");
  if (!new Set(["demo", "verified"]).has(data.dataStatus)) fail("dataStatus 只能是 demo 或 verified");
  if (!allowedCoreIcons.has(data.coreIcon)) fail("coreIcon 只支持 rider 或 population");
  if (data.dataStatus === "demo" && !/(演示数据|非官方统计)/.test(data.source || "")) {
    fail("演示数据必须在 source 中明确写出‘演示数据’或‘非官方统计’");
  }
  if (data.dataStatus === "verified" && String(data.source || "").trim().length < 4) {
    fail("已核验数据必须提供可追溯 source");
  }

  const ids = new Set();
  let total = 0;
  data.segments.forEach((segment, index) => {
    if (!/^[a-z0-9-]+$/.test(segment.id || "")) fail(`第 ${index + 1} 项 id 非法`);
    if (ids.has(segment.id)) fail(`id 重复：${segment.id}`);
    ids.add(segment.id);
    if (!Number.isFinite(segment.value) || segment.value <= 0) fail(`${segment.id} 的 value 必须大于 0`);
    total += segment.value;
    if (!/^#[0-9a-fA-F]{6}$/.test(segment.color || "")) fail(`${segment.id} 的 color 必须是 #RRGGBB`);
    if (!allowedIcons.has(segment.icon)) fail(`${segment.id} 的 icon 不受支持`);
    if (!new Set(["left", "right"]).has(segment.labelSide)) fail(`${segment.id} 的 labelSide 非法`);
    if (!Number.isFinite(segment.labelY) || segment.labelY < 150 || segment.labelY > 830) fail(`${segment.id} 的 labelY 越界`);
    if (!Number.isFinite(segment.focusAt) || segment.focusAt < 3.2 || segment.focusAt > 10.8) fail(`${segment.id} 的 focusAt 越界`);
    if (!Number.isFinite(segment.focusDuration) || segment.focusDuration < 0.65 || segment.focusDuration > 1.35) fail(`${segment.id} 的 focusDuration 越界`);
  });
  if (Math.abs(total - 100) > 0.001) fail(`五项比例合计必须为 100，当前为 ${total}`);
}

function resolveCommand(command, args) {
  if (process.platform !== "win32") return { executable: command, executableArgs: args };
  const allParts = [command, ...args];
  if (allParts.some((part) => /[\r\n&|<>^%]/.test(String(part)))) fail("命令参数包含 Windows shell 不安全字符");
  return {
    executable: process.env.ComSpec || "cmd.exe",
    executableArgs: ["/d", "/c", command, ...args],
  };
}

function run(command, args) {
  const { executable, executableArgs } = resolveCommand(command, args);
  const result = spawnSync(executable, executableArgs, {
    cwd: projectRoot,
    stdio: "inherit",
    encoding: "utf8",
    shell: false,
    env: { ...process.env, npm_config_cache: runtimeCache },
  });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status || 1);
}

function runCapture(command, args) {
  const { executable, executableArgs } = resolveCommand(command, args);
  const result = spawnSync(executable, executableArgs, {
    cwd: projectRoot,
    encoding: "utf8",
    shell: false,
    env: { ...process.env, npm_config_cache: runtimeCache },
  });
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout || `${command} 执行失败`);
    process.exit(result.status || 1);
  }
  return String(result.stdout || "").trim();
}

function writeJson(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

const args = parseArgs(process.argv.slice(2));
const inputPath = path.resolve(process.cwd(), args.input);
const data = JSON.parse(fs.readFileSync(inputPath, "utf8"));
validate(data);

let cursorDeg = -90;
const angles = data.segments.map((segment) => {
  const spanDeg = segment.value * 3.6;
  const result = {
    id: segment.id,
    label: segment.label,
    value: segment.value,
    startDeg: Number(cursorDeg.toFixed(3)),
    spanDeg: Number(spanDeg.toFixed(3)),
    endDeg: Number((cursorDeg + spanDeg).toFixed(3)),
  };
  cursorDeg += spanDeg;
  return result;
});
console.table(angles);

const generatedPath = path.join(projectRoot, "assets", "pie-chart-config.generated.js");
const payload = `window.PIE_CHART_DATA = ${JSON.stringify(data, null, 2)};\n`;
fs.writeFileSync(generatedPath, payload, "utf8");
console.log(`已生成：${generatedPath}`);

let experimentRoot = "";
let snapshotOutput = path.join(projectRoot, "snapshots");
let renderOutput = args.output ? path.resolve(projectRoot, args.output) : path.join(projectRoot, "outputs", `${data.slug}.mp4`);
if (args.experiment) {
  experimentRoot = path.join(skillRoot, "实验文件夹", args.experiment);
  const experimentParams = path.join(experimentRoot, "复现代码", "HyperFrames", "params", path.basename(inputPath));
  const experimentAssets = path.join(experimentRoot, "素材");
  snapshotOutput = path.join(experimentRoot, "复现代码", "HyperFrames", "检查帧");
  renderOutput = path.join(experimentRoot, "渲染结果", `${data.slug}.mp4`);
  fs.mkdirSync(experimentAssets, { recursive: true });
  fs.mkdirSync(path.dirname(experimentParams), { recursive: true });
  if (path.resolve(inputPath).toLowerCase() !== path.resolve(experimentParams).toLowerCase()) {
    fs.copyFileSync(inputPath, experimentParams);
  }
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
run(npm, ["run", "check"]);

const snapshotAt = args.snapshotAt || (args.experiment ? defaultSnapshotTimes : "");
if (snapshotAt) {
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  fs.mkdirSync(snapshotOutput, { recursive: true });
  run(npx, ["--yes", "hyperframes@0.7.90", "snapshot", ".", "--at", snapshotAt, "--output", snapshotOutput]);
}

let probe = null;
if (args.render) {
  fs.mkdirSync(path.dirname(renderOutput), { recursive: true });
  run(npm, ["run", "render", "--", "--quality", "high", "--output", renderOutput]);
  probe = JSON.parse(runCapture("ffprobe", ["-v", "error", "-show_entries", "format=duration,size:stream=codec_name,width,height,r_frame_rate", "-of", "json", renderOutput]));
  runCapture("ffmpeg", ["-v", "error", "-i", renderOutput, "-f", "null", "-"]);
  console.log(`已渲染并完成媒体校验：${renderOutput}`);
}

if (experimentRoot) {
  const record = {
    skill: "create-3d-data-pie-chart",
    motherProject: projectRoot,
    input: path.resolve(inputPath),
    valueToAngleFormula: "扇形角度 = 百分比 × 3.6°",
    angles,
    check: "passed",
    snapshots: snapshotAt ? snapshotOutput : null,
    render: args.render ? renderOutput : null,
    mediaVerification: probe ? { ffprobe: probe, fullDecode: "passed" } : null,
    referencePromotion: "未自动替换参考；须经用户确认",
  };
  writeJson(path.join(experimentRoot, "机器验收底稿.json"), record);
  console.log(`已写入实验验收底稿：${path.join(experimentRoot, "机器验收底稿.json")}`);
}
