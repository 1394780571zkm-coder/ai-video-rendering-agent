import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { buildPlan } from "../复现代码/HyperFrames/plan.mjs";
import { getEditorialPalette } from "../复现代码/HyperFrames/palette.mjs";

const { values } = parseArgs({
  options: {
    input: { type: "string" },
    text: { type: "string" },
    "source-video": { type: "string" },
    "matte-dir": { type: "string" },
    backbone: { type: "string", default: "resnet50" },
    "start-sec": { type: "string", default: "0" },
    "keep-source-audio": { type: "boolean" },
    "output-dir": { type: "string" },
    "video-output": { type: "string" },
    "workspace-root": { type: "string" },
    width: { type: "string" },
    height: { type: "string" },
    duration: { type: "string" },
    palette: { type: "string" },
    workers: { type: "string", default: "2" },
    quality: { type: "string", default: "high" },
    "verify-layout": { type: "boolean" },
    render: { type: "boolean" },
    overwrite: { type: "boolean" },
    help: { type: "boolean" },
  },
});

const usage =
  "node scripts/produce.mjs --input 镜头.json --output-dir 新工程目录 " +
  "[--source-video 真人视频.mp4] [--matte-dir 抠像缓存] [--start-sec 0] " +
  "[--width 1080 --height 1920] [--duration 18] [--palette gallery_porcelain] " +
  "[--workers 2] [--quality high] [--verify-layout] [--render] [--video-output 成片.mp4] [--overwrite]";

if (values.help) { console.log(usage); process.exit(0); }
if ((!values.input && !values.text) || !values["output-dir"]) throw new Error(usage);

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const templateDir = path.join(skillRoot, "复现代码", "HyperFrames");
const finalProject = path.resolve(values["output-dir"]);

if (finalProject === path.resolve(templateDir) || finalProject.startsWith(path.resolve(templateDir) + path.sep)) {
  throw new Error("严禁将 --output-dir 指向母工程 复现代码/HyperFrames/ 内！");
}

const raw = values.input
  ? (await fs.readFile(path.resolve(values.input), "utf8")).replace(/^\uFEFF/u, "")
  : values.text;
const input = values.input?.toLowerCase().endsWith(".json") ? JSON.parse(raw) : { text: raw };
const sourceVideo = values["source-video"] ? path.resolve(values["source-video"]) : null;
const isLive = Boolean(sourceVideo);

function run(bin, args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("close", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`${path.basename(bin)} ${args[0] || ""} 失败 (${code ?? signal})`))
    );
  });
}

async function discoverWorkspace(start) {
  for (let folder = path.resolve(start); ; folder = path.dirname(folder)) {
    const harness = path.join(folder, "桌面工作台", "src", "unit-render-harness.cjs");
    if (await fs.stat(harness).catch(() => null)) return { folder, harness };
    if (path.dirname(folder) === folder) throw new Error("找不到桌面工作台，请传入 --workspace-root");
  }
}

async function findCudaPython(workspaceRoot) {
  for (const c of [path.join(workspaceRoot, "自媒体口播神器", ".venv", "Scripts", "python.exe"), "python"]) {
    if (c === "python" || (await fs.stat(c).catch(() => null))) return c;
  }
  return "python";
}

const workspace = await discoverWorkspace(values["workspace-root"] || skillRoot);
const pyExe = await findCudaPython(workspace.folder);

// Unit jobs inherit the actual edit canvas. Standalone runs still use CLI / JSON dimensions.
const canvasTools = createRequire(import.meta.url)(path.join(path.dirname(workspace.harness), "editorial-canvas.cjs"));
const timeline = await canvasTools.timelineCanvas(process.cwd(), values.input, finalProject);
if (timeline) Object.assign(input, timeline);
else {
  if (values.width !== undefined) input.width = Number(values.width);
  if (values.height !== undefined) input.height = Number(values.height);
}
if (values.duration !== undefined) input.duration = Number(values.duration);
if (values.palette !== undefined) input.palette = values.palette;

let matteDir = null;
let alphaVideo = null;
if (isLive) {
  matteDir = values["matte-dir"]
    ? path.resolve(values["matte-dir"])
    : path.join(path.dirname(finalProject), "matte_cache");
  alphaVideo = path.join(matteDir, "person_alpha.mp4");
  const boundsJson = path.join(matteDir, "person_bounds.json");
  const hasCache = (await fs.stat(alphaVideo).catch(() => null)) && (await fs.stat(boundsJson).catch(() => null));
  if (!hasCache) {
    const mArgs = [
      "-u", path.join(skillRoot, "scripts", "matte_person.py"),
      "--video", sourceVideo, "--out-dir", matteDir,
      "--backbone", values.backbone, "--start", values["start-sec"],
    ];
    if (input.duration) mArgs.push("--duration", String(input.duration + 1.0));
    await run(pyExe, mArgs, skillRoot, process.env);
  }
  input.personBounds = JSON.parse(await fs.readFile(boundsJson, "utf8"));
  input.renderMode = "vfx_pack";
} else {
  input.renderMode = input.renderMode || "preview";
}

const plan = buildPlan(input);
const pal = getEditorialPalette(plan.palette);
const publishedVideo = values["video-output"] ? path.resolve(values["video-output"]) : null;

const require = createRequire(import.meta.url);
let runtime = null;
let runtimeEnv = { ...process.env };
if (values.render || values["verify-layout"]) {
  const { resolveLocalHyperframesRuntime } = require(workspace.harness);
  runtime = await resolveLocalHyperframesRuntime(workspace.folder);
  if (!runtime) throw new Error("找不到本地 HyperFrames 运行时。");
  const ffmpegBin = path.join(workspace.folder, "自媒体口播神器", "tools", "ffmpeg", "bin");
  runtimeEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE || (process.execPath.toLowerCase().includes("electron") ? "1" : ""),
    PATH: [ffmpegBin, process.env.PATH || ""].join(path.delimiter),
  };
}

const exists = await fs.lstat(finalProject).catch((e) => (e.code === "ENOENT" ? null : Promise.reject(e)));
if (exists) {
  if (!values.overwrite) throw new Error(`输出工程目录已存在，请换新目录或传入 --overwrite：${finalProject}`);
  await fs.rm(finalProject, { recursive: true, force: true });
}

await fs.mkdir(path.dirname(finalProject), { recursive: true });
const staging = await fs.mkdtemp(path.join(path.dirname(finalProject), ".editorial-"));
try {
  const entries = [
    "index.html", "package.json", "motion12.mjs", "palette.mjs", "layout.mjs",
    "speaker_morph.mjs", "kit_editorial.mjs", "plan.mjs", "world.mjs", "assets",
  ];
  await Promise.all(entries.map((name) => fs.cp(path.join(templateDir, name), path.join(staging, name), { recursive: true })));
  const htmlPath = path.join(staging, "index.html");
  let html = await fs.readFile(htmlPath, "utf8");
  const canvasH = plan.renderMode === "vfx_pack" ? plan.height * 2 : plan.height;
  html = html
    .replaceAll("#F2F2F0", plan.renderMode === "vfx_pack" ? "#000000" : pal.bgSolid)
    .replace(
      /data-width="\d+" data-height="\d+" data-duration="[\d.]+"/,
      `data-width="${plan.width}" data-height="${canvasH}" data-duration="${plan.duration}"`
    );
  await fs.writeFile(htmlPath, html, "utf8");
  await fs.writeFile(path.join(staging, "scene-plan.json"), JSON.stringify(plan, null, 2) + "\n", "utf8");
  await fs.writeFile(path.join(staging, "scene-data.js"), "window.EDITORIAL_PLAN = " + JSON.stringify(plan) + ";\n", "utf8");
  await fs.rename(staging, finalProject);
} catch (err) {
  await fs.rm(staging, { recursive: true, force: true });
  throw err;
}

const cli = (args) => run(process.execPath, [runtime.entryPath, ...args], finalProject, runtimeEnv);
if (values["verify-layout"]) {
  await cli(["lint", finalProject]);
  await cli(["validate", finalProject]);
  await cli(["inspect", finalProject, "--samples", "6"]);
}

let output = null;
if (values.render) {
  const outFolder = path.join(finalProject, "outputs");
  await fs.mkdir(outFolder, { recursive: true });
  const hfOut = path.join(outFolder, isLive ? "ui_vfx_pack.mp4" : "成片.mp4");
  await cli([
    "render", finalProject, "--output", hfOut,
    "--fps", String(plan.fps), "--workers", values.workers, "--quality", values.quality, "--strict",
  ]);
  if (!(await fs.stat(hfOut)).size) throw new Error("HyperFrames 渲染输出为空！");

  if (isLive) {
    output = path.join(outFolder, "成片.mp4");
    const compArgs = [
      "-u", path.join(skillRoot, "scripts", "composite_live.py"),
      "--source-video", sourceVideo, "--alpha-video", alphaVideo,
      "--vfx-pack", hfOut, "--plan", path.join(finalProject, "scene-plan.json"),
      "--output", output, "--start", values["start-sec"],
    ];
    if (values["keep-source-audio"]) compArgs.push("--keep-source-audio");
    await run(pyExe, compArgs, skillRoot, process.env);
  } else {
    output = hfOut;
  }

  if (publishedVideo) {
    await fs.mkdir(path.dirname(publishedVideo), { recursive: true });
    if (values.overwrite) await fs.rm(publishedVideo, { force: true });
    await fs.copyFile(output, publishedVideo);
    output = publishedVideo;
  }
}

console.log(JSON.stringify({
  ok: true, liveAction: isLive, projectDir: finalProject, video: output,
  resolution: `${plan.width}x${plan.height}`, aspectKey: plan.aspectKey, duration: plan.duration, palette: plan.palette,
}, null, 2));
