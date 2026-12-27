import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { buildPlan } from "../复现代码/HyperFrames/plan.mjs";
import { getPalette } from "../复现代码/HyperFrames/palette.mjs";

const { values } = parseArgs({
  options: {
    input: { type: "string" },
    text: { type: "string" },
    "output-dir": { type: "string" },
    "video-output": { type: "string" },
    "scene-module": { type: "string" },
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
  "node scripts/produce.mjs (--input 镜头.json|文案.txt 或 --text 文案) --output-dir 新工程目录 " +
  "[--width 1920 --height 1080] [--duration 18] [--palette emerald_obsidian|ice_cobalt|amber_telemetry|titanium_violet] " +
  "[--scene-module 自定义场景.mjs] [--workers 2] [--quality high] [--verify-layout] [--render] [--video-output 成片.mp4] [--overwrite]";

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
if (!/^(?:[1-8]|auto)$/.test(values.workers)) {
  throw new Error("workers 仅支持 1–8 或 auto。");
}

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const templateDir = path.join(skillRoot, "复现代码", "HyperFrames");
const finalProject = path.resolve(values["output-dir"]);

if (finalProject === path.resolve(templateDir) || finalProject.startsWith(path.resolve(templateDir) + path.sep)) {
  throw new Error("严禁将 --output-dir 指向或嵌套在母工程 复现代码/HyperFrames/ 内！");
}

const raw = values.input
  ? (await fs.readFile(path.resolve(values.input), "utf8")).replace(/^\uFEFF/u, "")
  : values.text;
const input = values.input?.toLowerCase().endsWith(".json") ? JSON.parse(raw) : { text: raw };
if (!input || typeof input !== "object" || Array.isArray(input)) {
  throw new Error("输入 JSON 必须是对象。");
}
if (values.width !== undefined) input.width = Number(values.width);
if (values.height !== undefined) input.height = Number(values.height);
if (values.duration !== undefined) input.duration = Number(values.duration);
if (values.palette !== undefined) input.palette = values.palette;

const plan = buildPlan(input);
const pal = getPalette(plan.palette);
const sceneModule = values["scene-module"] ? path.resolve(values["scene-module"]) : null;
if (sceneModule && path.extname(sceneModule).toLowerCase() !== ".mjs") {
  throw new Error("--scene-module 必须指向 .mjs 文件。");
}

const publishedVideo = values["video-output"] ? path.resolve(values["video-output"]) : null;
if (publishedVideo && (!values.render || path.extname(publishedVideo).toLowerCase() !== ".mp4")) {
  throw new Error("--video-output 须与 --render 同用，且以 .mp4 结尾。");
}

async function discoverWorkspace(start) {
  for (let folder = path.resolve(start); ; folder = path.dirname(folder)) {
    const harness = path.join(folder, "桌面工作台", "src", "unit-render-harness.cjs");
    if (await fs.stat(harness).catch(() => null)) return { folder, harness };
    if (path.dirname(folder) === folder) {
      throw new Error("找不到桌面工作台，请使用 --workspace-root 指定 AI 视频渲染工程根目录。");
    }
  }
}

function run(bin, args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("close", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`${args[0] || bin} 失败 (${code ?? signal})`))
    );
  });
}

const require = createRequire(import.meta.url);
let workspace, runtime, runtimeEnv;
if (values.render || values["verify-layout"]) {
  workspace = await discoverWorkspace(values["workspace-root"] || skillRoot);
  const { resolveLocalHyperframesRuntime } = require(workspace.harness);
  runtime = await resolveLocalHyperframesRuntime(workspace.folder);
  if (!runtime) throw new Error("找不到已安装的 HyperFrames，可用 HYPERFRAMES_CLI_PATH 指定。");
  const ffmpegBin = path.join(workspace.folder, "自媒体口播神器", "tools", "ffmpeg", "bin");
  runtimeEnv = { ...process.env, PATH: [ffmpegBin, process.env.PATH || ""].join(path.delimiter) };
}

const exists = await fs.lstat(finalProject).catch(e => (e.code === "ENOENT" ? null : Promise.reject(e)));
if (exists) {
  if (!values.overwrite) {
    throw new Error(`请使用新工程目录（或传 --overwrite），避免覆盖：${finalProject}`);
  }
  await fs.rm(finalProject, { recursive: true, force: true });
}

await fs.mkdir(path.dirname(finalProject), { recursive: true });
const staging = await fs.mkdtemp(path.join(path.dirname(finalProject), ".dark-telemetry-"));
try {
  const entries = [
    "index.html",
    "package.json",
    "palette.mjs",
    "motion.mjs",
    "objects3d.mjs",
    "stage.mjs",
    "panels_core.mjs",
    "panels_extended.mjs",
    "plan.mjs",
    "world.mjs",
    "assets",
  ];
  await Promise.all(entries.map(name => fs.cp(path.join(templateDir, name), path.join(staging, name), { recursive: true })));

  const htmlPath = path.join(staging, "index.html");
  let html = await fs.readFile(htmlPath, "utf8");
  html = html.replaceAll("#0C0E0D", pal.bgHex);
  if (sceneModule) {
    await fs.copyFile(sceneModule, path.join(staging, "authored-scene.mjs"));
    html = html.replace('import { paint } from "./world.mjs";', 'import { paint } from "./authored-scene.mjs";');
  }
  html = html.replace(
    /data-width="\d+" data-height="\d+" data-duration="[\d.]+"/,
    `data-width="${plan.width}" data-height="${plan.height}" data-duration="${plan.duration}"`
  );
  await fs.writeFile(htmlPath, html, "utf8");
  await fs.writeFile(path.join(staging, "scene-plan.json"), JSON.stringify(plan, null, 2) + "\n", "utf8");
  await fs.writeFile(path.join(staging, "scene-data.js"), "window.DARK_TELEMETRY_PLAN = " + JSON.stringify(plan) + ";\n", "utf8");
  // Windows Defender / indexer can transiently lock newly created directories on rename (EPERM/EBUSY)
  let renamed = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fs.rename(staging, finalProject);
      renamed = true;
      break;
    } catch (err) {
      if ((err.code === "EPERM" || err.code === "EBUSY" || err.code === "EACCES") && attempt < 4) {
        await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
        continue;
      }
      if (err.code === "EPERM" || err.code === "EBUSY" || err.code === "EXDEV") {
        await fs.cp(staging, finalProject, { recursive: true });
        await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
        renamed = true;
        break;
      }
      throw err;
    }
  }
  if (!renamed) throw new Error(`无法创建目标工程目录：${finalProject}`);
} catch (error) {
  await fs.rm(staging, { recursive: true, force: true });
  throw error;
}

const cli = args => run(process.execPath, [runtime.entryPath, ...args], finalProject, runtimeEnv);
if (values["verify-layout"]) {
  await cli(["lint", finalProject]);
  await cli(["validate", finalProject]);
  await cli(["inspect", finalProject, "--samples", "10"]);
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
  if (!(await fs.stat(output)).size) throw new Error("渲染输出的成片为空。");
  if (publishedVideo) {
    await fs.mkdir(path.dirname(publishedVideo), { recursive: true });
    await fs.copyFile(output, publishedVideo);
    output = publishedVideo;
  }
}

console.log(JSON.stringify({ ok: true, project: finalProject, output, width: plan.width, height: plan.height, duration: plan.duration, palette: plan.palette }, null, 2));
