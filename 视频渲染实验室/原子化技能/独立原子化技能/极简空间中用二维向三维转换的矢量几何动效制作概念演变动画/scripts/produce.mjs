/**
 * produce.mjs — One-command isolated HyperFrames project builder & silent H.264 renderer
 * for 极简空间中用二维向三维转换的矢量几何动效制作概念演变动画.
 *
 * Works with system `node` OR workspace Electron bundled Node:
 *   $env:ELECTRON_RUN_AS_NODE="1"
 *   & "electron.exe" scripts/produce.mjs ...
 */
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
    width: { type: "string" },
    height: { type: "string" },
    palette: { type: "string" },
    "scene-module": { type: "string" },
    "workspace-root": { type: "string" },
    render: { type: "boolean" },
    "verify-layout": { type: "boolean" },
    workers: { type: "string", default: "4" },
    quality: { type: "string", default: "high" },
    "video-output": { type: "string" },
    force: { type: "boolean" },
    help: { type: "boolean" },
  },
});

const usage =
  "produce.mjs (--input 镜头.json|文案.txt | --text 文案) --output-dir 新工程目录 " +
  "[--scene-module 场景.mjs] [--width 像素 --height 像素] [--duration 秒] " +
  "[--palette editorial_paper|drafting_cream|bauhaus_stone|atelier_noir] " +
  "[--workers 1-8|auto] [--quality draft|standard|high] [--verify-layout] [--render] [--video-output 成片.mp4] [--force]";

if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (Boolean(values.input) === Boolean(values.text) || !values["output-dir"]) {
  throw new Error(usage);
}
if (!["draft", "standard", "high"].includes(values.quality)) {
  throw new Error("quality 仅支持 draft、standard、high。");
}

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const templateDir = path.join(skillRoot, "复现代码", "HyperFrames");
const finalProject = path.resolve(values["output-dir"]);

const raw = values.input
  ? (await fs.readFile(path.resolve(values.input), "utf8")).replace(/^\uFEFF/u, "")
  : values.text;
const input = values.input?.toLowerCase().endsWith(".json") ? JSON.parse(raw) : { text: raw };
if (values.duration !== undefined) input.duration = Number(values.duration);
if (values.width !== undefined) input.width = Number(values.width);
if (values.height !== undefined) input.height = Number(values.height);
if (values.palette !== undefined) input.palette = values.palette;

const plan = buildPlan(input);
const sceneModule = values["scene-module"] ? path.resolve(values["scene-module"]) : null;
if (sceneModule && path.extname(sceneModule).toLowerCase() !== ".mjs") {
  throw new Error("--scene-module 必须指向 .mjs 文件。");
}

const publishedVideo = values["video-output"] ? path.resolve(values["video-output"]) : null;
if (publishedVideo && (!values.render || path.extname(publishedVideo).toLowerCase() !== ".mp4")) {
  throw new Error("--video-output 须与 --render 配合使用，且扩展名为 .mp4。");
}

async function discoverWorkspace(start) {
  for (let folder = path.resolve(start); ; folder = path.dirname(folder)) {
    const harness = path.join(folder, "桌面工作台", "src", "unit-render-harness.cjs");
    if (await fs.stat(harness).catch(() => null)) return { folder, harness };
    if (path.dirname(folder) === folder) {
      throw new Error("未找到工作台 harness，请通过 --workspace-root 指定 AI 视频渲染工程根目录。");
    }
  }
}

function run(bin, args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("close", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`${path.basename(bin)} ${args[0] || ""} 退出码 ${code ?? signal}`))
    );
  });
}

const require = createRequire(import.meta.url);
let runtime = null;
let runtimeEnv = null;
let ffmpegExe = "ffmpeg";

if (values.render || values["verify-layout"]) {
  const workspace = await discoverWorkspace(values["workspace-root"] || skillRoot);
  const { resolveLocalHyperframesRuntime } = require(workspace.harness);
  runtime = await resolveLocalHyperframesRuntime(workspace.folder);
  if (!runtime) throw new Error("未找到本地 HyperFrames 运行时。");
  const ffmpegBin = path.join(workspace.folder, "自媒体口播神器", "tools", "ffmpeg", "bin");
  if (await fs.stat(path.join(ffmpegBin, "ffmpeg.exe")).catch(() => null)) {
    ffmpegExe = path.join(ffmpegBin, "ffmpeg.exe");
  }
  runtimeEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    PATH: [ffmpegBin, path.dirname(process.execPath), process.env.PATH || ""].join(path.delimiter),
  };
}

const exists = await fs.lstat(finalProject).catch((e) => (e.code === "ENOENT" ? null : Promise.reject(e)));
if (exists) {
  if (!values.force) throw new Error(`输出目录已存在（避免污染旧工程，如需重建请加 --force）：${finalProject}`);
  await fs.rm(finalProject, { recursive: true, force: true });
}

await fs.mkdir(path.dirname(finalProject), { recursive: true });
const staging = await fs.mkdtemp(path.join(path.dirname(finalProject), ".vec2d3d-proj-"));
try {
  const entries = [
    "index.html",
    "package.json",
    "motion.mjs",
    "palettes.mjs",
    "sigils.mjs",
    "shaders.mjs",
    "objects.mjs",
    "uiCards.mjs",
    "kit.mjs",
    "layout.mjs",
    "plan.mjs",
    "world.mjs",
    "assets",
  ];
  await Promise.all(
    entries.map((name) => fs.cp(path.join(templateDir, name), path.join(staging, name), { recursive: true }))
  );
  let html = await fs.readFile(path.join(staging, "index.html"), "utf8");
  if (sceneModule) {
    await fs.copyFile(sceneModule, path.join(staging, "authored-scene.mjs"));
    html = html.replace('import { paint } from "./world.mjs";', 'import { paint } from "./authored-scene.mjs";');
  }
  html = html.replace(
    /data-width="\d+" data-height="\d+" data-duration="[\d.]+"/,
    `data-width="${plan.width}" data-height="${plan.height}" data-duration="${plan.duration}"`
  );
  await fs.writeFile(path.join(staging, "index.html"), html, "utf8");
  await fs.writeFile(path.join(staging, "scene-plan.json"), JSON.stringify(plan, null, 2) + "\n", "utf8");
  await fs.writeFile(path.join(staging, "scene-data.js"), "window.CONCEPT_PLAN = " + JSON.stringify(plan) + ";\n", "utf8");
  await fs.rename(staging, finalProject);
} catch (err) {
  await fs.rm(staging, { recursive: true, force: true });
  throw err;
}

console.log(`[produce] Project staged: ${finalProject} (${plan.width}x${plan.height} @ ${plan.fps}fps, ${plan.duration}s, palette=${plan.palette})`);

const runHF = (args) => run(process.execPath, [runtime.entryPath, ...args], finalProject, runtimeEnv);

if (values["verify-layout"]) {
  await runHF(["lint", finalProject]);
  await runHF(["validate", finalProject]);
}

if (values.render) {
  const outDir = path.join(finalProject, "outputs");
  await fs.mkdir(outDir, { recursive: true });
  const rawMp4 = path.join(outDir, "raw_render.mp4");
  const finalMp4 = publishedVideo || path.join(outDir, `${plan.title.replace(/[\\/:*?"<>|]/g, "_")}.mp4`);
  await fs.mkdir(path.dirname(finalMp4), { recursive: true });

  await runHF([
    "render",
    finalProject,
    "--output", rawMp4,
    "--fps", String(plan.fps),
    "--workers", values.workers,
    "--quality", values.quality,
    "--strict",
  ]);

  // Enforce hard rule: pure silent H.264 MP4 (audio_streams == 0), faststart yuv420p!
  await run(
    ffmpegExe,
    ["-y", "-i", rawMp4, "-map", "0:v:0", "-c:v", "copy", "-an", "-movflags", "+faststart", finalMp4],
    finalProject,
    runtimeEnv
  );
  await fs.rm(rawMp4, { force: true });
  console.log(`[produce] Silent H.264 MP4 rendered: ${finalMp4}`);
}
