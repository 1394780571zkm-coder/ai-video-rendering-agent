import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, "..");
const defaultProject = path.join(skillRoot, "复现代码", "HyperFrames");

function valueAfter(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function pngInfo(file) {
  const bytes = fs.readFileSync(file);
  const signature = "89504e470d0a1a0a";
  if (bytes.subarray(0, 8).toString("hex") !== signature) throw new Error(`不是 PNG: ${file}`);
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colorType: bytes[25],
  };
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", shell: false });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} 执行失败，退出码 ${result.status}`);
}

const project = path.resolve(valueAfter("--project") || defaultProject);
const manifestPath = path.join(project, "assets", "rice-frames.json");
if (!fs.existsSync(manifestPath)) throw new Error(`缺少帧清单: ${manifestPath}`);

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (!Array.isArray(manifest.frames) || manifest.frames.length < 8 || manifest.frames.length > 24) {
  throw new Error(`帧数必须为 8 至 24，当前为 ${manifest.frames?.length ?? 0}`);
}
if (!Number.isFinite(manifest.anchor?.x) || !Number.isFinite(manifest.anchor?.y)) {
  throw new Error("帧清单缺少数值型共享锚点");
}

const first = path.join(project, "assets", "rice-frames", manifest.frames[0].filename);
const baseline = pngInfo(first);
for (const frame of manifest.frames) {
  const file = path.join(project, "assets", "rice-frames", frame.filename);
  if (!fs.existsSync(file)) throw new Error(`缺少帧: ${file}`);
  const info = pngInfo(file);
  if (info.width !== baseline.width || info.height !== baseline.height) throw new Error(`帧尺寸不一致: ${file}`);
  if (![4, 6].includes(info.colorType)) throw new Error(`帧缺少 alpha 通道: ${file}`);
  if (frame.anchor?.x !== manifest.anchor.x || frame.anchor?.y !== manifest.anchor.y) {
    throw new Error(`共享锚点不一致: ${frame.filename}`);
  }
}

console.log(`验证通过：${manifest.frames.length} 帧，${baseline.width}x${baseline.height}，共享锚点 (${manifest.anchor.x}, ${manifest.anchor.y})`);
if (process.argv.includes("--validate-only")) process.exit(0);

const commandNpx = process.platform === "win32" ? "npx.cmd" : "npx";
const commandNpm = process.platform === "win32" ? "npm.cmd" : "npm";
run(commandNpm, ["run", "check"], project);

const outputArg = valueAfter("--output") || path.join("outputs", "正式复现成片_单株水稻剪纸生长.mp4");
const output = path.isAbsolute(outputArg) ? outputArg : path.join(project, outputArg);
fs.mkdirSync(path.dirname(output), { recursive: true });
run(commandNpx, ["--yes", "hyperframes@0.7.90", "render", ".", "--fps", "12", "--quality", "high", "--output", output], project);

const stat = fs.statSync(output);
if (stat.size <= 0) throw new Error(`渲染输出为空: ${output}`);
console.log(`完成: ${output}`);
