import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, "..");
const projectRoot = path.join(skillRoot, "复现代码", "HyperFrames");

function argument(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const inputArg = argument("--input", path.join(projectRoot, "params", "美团发展时间线.json"));
const outputArg = argument("--output", path.join(projectRoot, "outputs", "grid-cut-media-story.mp4"));
const planOnly = process.argv.includes("--plan-only");
const inputPath = path.resolve(process.cwd(), inputArg);
const outputPath = path.resolve(process.cwd(), outputArg);

function fail(message) {
  console.error(`[grid-cut-media-story] ${message}`);
  process.exit(1);
}

if (!fs.existsSync(inputPath)) fail(`找不到输入文件：${inputPath}`);
const data = JSON.parse(fs.readFileSync(inputPath, "utf8"));

if (!Array.isArray(data.resolution) || data.resolution[0] !== 1920 || data.resolution[1] !== 1080) fail("resolution 必须是 [1920, 1080]");
if (data.fps !== 30) fail("fps 必须是 30");
if (!Array.isArray(data.scenes) || data.scenes.length < 4 || data.scenes.length > 7) fail("scenes 必须包含 4 至 7 个场景");
if (!data.world || !Number.isFinite(data.world.width) || !Number.isFinite(data.world.height) || data.world.width < 1920 || data.world.height < 1080) fail("world 必须提供大于画面的 width 与 height");
if (!data.projection || !["flat", "tilted-plane"].includes(data.projection.mode)) fail("projection.mode 必须是 flat 或 tilted-plane");
if (data.projection.mode === "tilted-plane") {
  const projection = data.projection;
  if (!Number.isFinite(projection.perspective) || projection.perspective < 700 || projection.perspective > 2600) fail("projection.perspective 必须在 700 至 2600");
  if (!Number.isFinite(projection.rotateX) || projection.rotateX < 3 || projection.rotateX > 18) fail("projection.rotateX 必须在 3 至 18 度");
  if (!Number.isFinite(projection.rotateY) || Math.abs(projection.rotateY) > 24) fail("projection.rotateY 绝对值不得超过 24 度");
  if (!Number.isFinite(projection.rotateZ) || Math.abs(projection.rotateZ) > 5) fail("projection.rotateZ 绝对值不得超过 5 度");
  if (!Number.isFinite(projection.scale) || projection.scale < 0.80 || projection.scale > 0.98) fail("projection.scale 必须在 0.80 至 0.98");
  if (!Number.isFinite(projection.translateY) || Math.abs(projection.translateY) > 60) fail("projection.translateY 绝对值不得超过 60");
  if (!Number.isFinite(projection.edgeDepth) || projection.edgeDepth < 6 || projection.edgeDepth > 28) fail("projection.edgeDepth 必须在 6 至 28");
}
if (!Number.isFinite(data.overviewDuration) || data.overviewDuration < 3 || data.overviewDuration > 8) fail("overviewDuration 必须在 3 至 8 秒");

const ids = new Set();
const ratioValue = (ratio) => {
  const parts = String(ratio).split(":").map(Number);
  return parts.length === 2 && parts.every(Number.isFinite) && parts[1] > 0 ? parts[0] / parts[1] : NaN;
};

for (const [index, scene] of data.scenes.entries()) {
  if (!scene.id || ids.has(scene.id)) fail(`场景 ${index + 1} 的 id 缺失或重复`);
  ids.add(scene.id);
  if (!Number.isFinite(scene.duration) || scene.duration < 6 || scene.duration > 8) fail(`${scene.id} 的 duration 必须在 6 至 8 秒`);
  const keywordLength = Array.from(scene.keyword || "").length;
  if (keywordLength < 1 || keywordLength > 5) fail(`${scene.id} 的 keyword 必须为 1 至 5 个字符`);
  const descriptionLength = Array.from(scene.description || "").length;
  if (descriptionLength < 12 || descriptionLength > 28) fail(`${scene.id} 的 description 必须为 12 至 28 个字符`);
  const rect = scene.media?.rect;
  const labelRect = scene.labelRect;
  const descriptionRect = scene.descriptionRect;
  const node = scene.node;
  const validRect = (value) => value && [value.x, value.y, value.w, value.h].every(Number.isFinite) && value.x >= 0 && value.y >= 0 && value.w > 0 && value.h > 0;
  if (!validRect(rect)) fail(`${scene.id} 缺少有效 media.rect`);
  if (!validRect(labelRect)) fail(`${scene.id} 缺少有效 labelRect`);
  if (!validRect(descriptionRect)) fail(`${scene.id} 缺少有效 descriptionRect`);
  if (!node || !Number.isFinite(node.x) || !Number.isFinite(node.y) || node.x < 0 || node.y < 0) fail(`${scene.id} 缺少有效 node`);
  const localMaxX = Math.max(rect.x + rect.w, labelRect.x + labelRect.w, descriptionRect.x + descriptionRect.w);
  const localMaxY = Math.max(rect.y + rect.h, labelRect.y + labelRect.h, descriptionRect.y + descriptionRect.h);
  if (node.x + localMaxX > data.world.width || node.y + localMaxY > data.world.height) fail(`${scene.id} 的节点越出世界画布`);
  if (!scene.camera || !Number.isFinite(scene.camera.focusX) || !Number.isFinite(scene.camera.focusY) || !Number.isFinite(scene.camera.scale)) fail(`${scene.id} 缺少有效 camera`);
  if (scene.camera.focusX < 0 || scene.camera.focusX > data.world.width || scene.camera.focusY < 0 || scene.camera.focusY > data.world.height || scene.camera.scale <= 0) fail(`${scene.id} 的 camera 超出世界画布`);
  if (!['left', 'right', 'top', 'bottom'].includes(scene.labelDock)) fail(`${scene.id} 的 labelDock 无效`);
  const gapTolerance = 60;
  if (scene.labelDock === 'left' && (labelRect.y !== rect.y || labelRect.x + labelRect.w > rect.x || rect.x - (labelRect.x + labelRect.w) > gapTolerance)) fail(`${scene.id} 的文字单元没有贴齐媒体左上边`);
  if (scene.labelDock === 'right' && (labelRect.y !== rect.y || labelRect.x < rect.x + rect.w || labelRect.x - (rect.x + rect.w) > gapTolerance)) fail(`${scene.id} 的文字单元没有贴齐媒体右上边`);
  if (scene.labelDock === 'top' && (labelRect.x !== rect.x || labelRect.y + labelRect.h > rect.y || rect.y - (labelRect.y + labelRect.h) > gapTolerance)) fail(`${scene.id} 的文字单元没有贴齐媒体上边`);
  if (scene.labelDock === 'bottom' && (labelRect.x !== rect.x || labelRect.y < rect.y + rect.h || labelRect.y - (rect.y + rect.h) > gapTolerance)) fail(`${scene.id} 的文字单元没有贴齐媒体下边`);
  if (descriptionRect.x !== rect.x || descriptionRect.w !== rect.w || descriptionRect.y !== rect.y + rect.h) fail(`${scene.id} 的单行说明必须与媒体下边完全共边`);
  const expectedRatio = ratioValue(scene.media.ratio);
  const actualRatio = rect.w / rect.h;
  if (!Number.isFinite(expectedRatio) || Math.abs(actualRatio / expectedRatio - 1) > 0.02) fail(`${scene.id} 的 rect 与 ratio 误差超过 2%`);
  if (scene.media.kind === "image" || scene.media.kind === "compare") {
    const source = scene.media.kind === "compare" ? scene.media.image?.src : scene.media.src;
    const mediaPath = path.join(projectRoot, source || "");
    if (!source || !fs.existsSync(mediaPath)) fail(`${scene.id} 找不到图片：${source || "未填写"}`);
  }
}

const totalDuration = Number((data.scenes.reduce((sum, scene) => sum + scene.duration, 0) + data.overviewDuration).toFixed(3));
const runtimePath = path.join(projectRoot, "runtime-data.js");
fs.writeFileSync(runtimePath, `window.GRID_STORY = ${JSON.stringify(data, null, 2)};\n`, "utf8");

const indexPath = path.join(projectRoot, "index.html");
const indexSource = fs.readFileSync(indexPath, "utf8");
const patchedIndex = indexSource.replace(/data-duration="[0-9.]+" data-grid-runtime/, `data-duration="${totalDuration}" data-grid-runtime`);
if (patchedIndex === indexSource && !indexSource.includes(`data-duration="${totalDuration}" data-grid-runtime`)) fail("index.html 缺少 data-grid-runtime 时长标记");
fs.writeFileSync(indexPath, patchedIndex, "utf8");

console.log(JSON.stringify({ input: inputPath, scenes: data.scenes.length, totalDuration, runtimePath, output: outputPath }, null, 2));
if (planOnly) process.exit(0);

fs.mkdirSync(path.dirname(outputPath), { recursive: true });

function hyperframesCommand() {
  const localBin = path.join(projectRoot, "node_modules", ".bin", process.platform === "win32" ? "hyperframes.cmd" : "hyperframes");
  if (fs.existsSync(localBin)) return { command: localBin, prefix: [] };
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const cacheRoot = path.join(process.env.LOCALAPPDATA, "npm-cache", "_npx");
    if (fs.existsSync(cacheRoot)) {
      for (const entry of fs.readdirSync(cacheRoot)) {
        const packagePath = path.join(cacheRoot, entry, "node_modules", "hyperframes", "package.json");
        const binPath = path.join(cacheRoot, entry, "node_modules", ".bin", "hyperframes.cmd");
        if (!fs.existsSync(packagePath) || !fs.existsSync(binPath)) continue;
        const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
        if (packageJson.version === "0.7.90") return { command: binPath, prefix: [] };
      }
    }
  }
  return { command: process.platform === "win32" ? "npx.cmd" : "npx", prefix: ["--yes", "hyperframes@0.7.90"] };
}

const hf = hyperframesCommand();
const commands = [
  [hf.command, [...hf.prefix, "check", "."]],
  [hf.command, [...hf.prefix, "render", ".", "--quality", "high", "--strict", "--output", outputPath]],
];

for (const [command, args] of commands) {
  const result = spawnSync(command, args, { cwd: projectRoot, stdio: "inherit", shell: true });
  if (result.status !== 0) fail(`${command} ${args.join(" ")} 执行失败`);
}

console.log(`[grid-cut-media-story] 已完成：${outputPath}`);
