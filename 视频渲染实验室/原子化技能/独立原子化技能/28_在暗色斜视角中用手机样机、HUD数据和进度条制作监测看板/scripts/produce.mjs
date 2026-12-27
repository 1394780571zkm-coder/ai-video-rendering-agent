import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { buildPlan } from "../复现代码/HyperFrames/plan.mjs";

const { values } = parseArgs({
  options: {
    input: { type: "string" },
    text: { type: "string" },
    "output-dir": { type: "string" },
    duration: { type: "string" },
    "workspace-root": { type: "string" },
    width: { type: "string" },
    height: { type: "string" },
    "scene-module": { type: "string" },
    render: { type: "boolean" },
    workers: { type: "string", default: "2" },
    quality: { type: "string", default: "high" },
    "verify-layout": { type: "boolean" },
    "video-output": { type: "string" },
    help: { type: "boolean" },
  },
});

const usage =
  "node scripts/produce.mjs (--input plan.json|text.txt 或 --text 文案) --output-dir 新工程目录 [--width 像素 --height 像素] [--duration 秒] [--scene-module 场景.mjs] [--verify-layout] [--render] [--video-output 成片.mp4]";

if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (Boolean(values.input) === Boolean(values.text) || !values["output-dir"]) {
  throw new Error(usage);
}
if (!["draft", "standard", "high"].includes(values.quality) || !/^(?:[1-8]|auto)$/.test(values.workers)) {
  throw new Error("quality 支持 draft / standard / high，workers 支持 1-8 或 auto。");
}

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const template = path.join(skillRoot, "复现代码", "HyperFrames");
const finalProject = path.resolve(values["output-dir"]);
const raw = values.input
  ? (await fs.readFile(path.resolve(values.input), "utf8")).replace(/^\uFEFF/u, "")
  : values.text;
const input = values.input?.toLowerCase().endsWith(".json") ? JSON.parse(raw) : { text: raw };
if (!input || typeof input !== "object" || Array.isArray(input)) {
  throw new Error("镜头参数必须是 JSON 对象。");
}
if (values.duration !== undefined) input.duration = Number(values.duration);
if (values.width !== undefined) input.width = Number(values.width);
if (values.height !== undefined) input.height = Number(values.height);

const plan = buildPlan(input);
const sceneModule = values["scene-module"] ? path.resolve(values["scene-module"]) : null;
if (sceneModule && path.extname(sceneModule).toLowerCase() !== ".mjs") {
  throw new Error("--scene-module 须指向 .mjs 文件。");
}

async function discoverWorkspace(start) {
  for (let folder = path.resolve(start); ; folder = path.dirname(folder)) {
    const harness = path.join(folder, "桌面工作台", "src", "unit-render-harness.cjs");
    if (await fs.stat(harness).catch(() => null)) return { folder, harness };
    if (path.dirname(folder) === folder) {
      throw new Error("找不到桌面工作台。请使用 --workspace-root 指定 AI 视频渲染工程目录。");
    }
  }
}

function run(bin, args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("close", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`${args[1] || bin} 失败 (${code ?? signal})`))
    );
  });
}

const require = createRequire(import.meta.url);
const publishedVideo = values["video-output"] ? path.resolve(values["video-output"]) : null;
if (publishedVideo && (!values.render || path.extname(publishedVideo).toLowerCase() !== ".mp4")) {
  throw new Error("--video-output 须与 --render 一起使用，并指向 .mp4 路径。");
}

let workspace;
let runtime;
let runtimeEnv;
if (values.render || values["verify-layout"]) {
  workspace = await discoverWorkspace(values["workspace-root"] || skillRoot);
  const { resolveLocalHyperframesRuntime } = require(workspace.harness);
  runtime = await resolveLocalHyperframesRuntime(workspace.folder);
  if (!runtime) throw new Error("找不到已安装的 HyperFrames 运行时。");
  const ffmpegBin = path.join(workspace.folder, "自媒体口播神器", "tools", "ffmpeg", "bin");
  runtimeEnv = { ...process.env, PATH: [ffmpegBin, process.env.PATH || ""].join(path.delimiter) };
}

if (await fs.lstat(finalProject).catch((e) => (e.code === "ENOENT" ? null : Promise.reject(e)))) {
  throw new Error(`请使用新工程目录避免覆盖：${finalProject}`);
}

await fs.mkdir(path.dirname(finalProject), { recursive: true });
const staging = await fs.mkdtemp(path.join(path.dirname(finalProject), ".monitor-proj-"));
try {
  const entries = [
    "index.html",
    "package.json",
    "palettes.mjs",
    "motion.mjs",
    "shaders.mjs",
    "hudCanvas.mjs",
    "hardware.mjs",
    "kit.mjs",
    "plan.mjs",
    "world.mjs",
    "assets",
  ];
  await Promise.all(
    entries.map((name) => fs.cp(path.join(template, name), path.join(staging, name), { recursive: true }))
  );

  const htmlPath = path.join(staging, "index.html");
  let html = await fs.readFile(htmlPath, "utf8");
  if (sceneModule) {
    await fs.copyFile(sceneModule, path.join(staging, "authored-scene.mjs"));
    html = html.replace('import { paint } from "./world.mjs";', 'import { paint } from "./authored-scene.mjs";');
  }
  html = html.replace(
    /data-width="\d+" data-height="\d+" data-duration="[\d.]+"/,
    `data-width="${plan.width}" data-height="${plan.height}" data-duration="${plan.duration}"`
  );
  await fs.writeFile(htmlPath, html);
  await fs.writeFile(path.join(staging, "scene-plan.json"), JSON.stringify(plan, null, 2) + "\n");
  await fs.writeFile(path.join(staging, "scene-data.js"), "window.MONITOR_PLAN = " + JSON.stringify(plan) + ";\n");
  await fs.rename(staging, finalProject);
} catch (err) {
  await fs.rm(staging, { recursive: true, force: true });
  throw err;
}

const cli = (args) => run(process.execPath, [runtime.entryPath, ...args], finalProject, runtimeEnv);
if (values["verify-layout"]) {
  await cli(["lint", finalProject]);
  await cli(["validate", finalProject]);
  await cli(["inspect", finalProject, "--samples", "12"]);
}

let output = null;
if (values.render) {
  const outDir = path.join(finalProject, "outputs");
  await fs.mkdir(outDir, { recursive: true });
  output = path.join(outDir, "成片.mp4");
  await cli([
    "render",
    finalProject,
    "--output",
    output,
    "--fps",
    "30",
    "--workers",
    values.workers,
    "--quality",
    values.quality,
    "--strict",
  ]);
  if (!(await fs.stat(output)).size) throw new Error("成片为空。");
  if (publishedVideo) {
    await fs.mkdir(path.dirname(publishedVideo), { recursive: true });
    await fs.rm(publishedVideo, { force: true }).catch(() => {});
    await fs.copyFile(output, publishedVideo);
    output = publishedVideo;
  }
}

console.log(
  JSON.stringify(
    {
      project: finalProject,
      output,
      width: plan.width,
      height: plan.height,
      duration: plan.duration,
      palette: plan.palette,
      mode: plan.mode,
      ...(sceneModule ? { sceneModule: path.basename(sceneModule) } : {}),
    },
    null,
    2
  )
);
