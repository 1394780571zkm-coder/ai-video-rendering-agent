import { spawnSync } from "node:child_process";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const 脚本目录 = path.dirname(fileURLToPath(import.meta.url));
const 技能目录 = path.resolve(脚本目录, "..");
const 实验根目录 = path.join(技能目录, "实验文件夹");
const 母工程目录 = path.join(技能目录, "复现代码", "HyperFrames");
const 渲染器 = path.join(母工程目录, "本地逐帧渲染.mjs");
const 图片扩展名 = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif"]);

function 读取参数(argv) {
  const result = { media: [], render: false, at: null, name: null };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--media") result.media.push(path.resolve(argv[++index]));
    else if (token === "--render") result.render = true;
    else if (token === "--at") result.at = String(argv[++index] || "");
    else if (token === "--name") result.name = String(argv[++index] || "").trim();
    else throw new Error(`未知参数：${token}`);
  }
  return result;
}

function 安全名称(value) {
  return String(value || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_")
    .replace(/\s+/gu, "_")
    .replace(/_+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 72);
}

function 时间名称() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

async function 不覆盖目录(base) {
  try {
    await access(base);
  } catch {
    return base;
  }
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base}_${index}`;
    try {
      await access(candidate);
    } catch {
      return candidate;
    }
  }
  throw new Error("无法生成不重名的实验目录");
}

function 运行(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${command} 执行失败`);
}

function 默认落点(count) {
  const interval = count >= 7 ? 1.6 : count >= 5 ? 1.75 : 1.8;
  const points = Array.from({ length: count }, (_, index) => Number((0.95 + index * interval).toFixed(2)));
  points.push(Number((points.at(-1) + interval).toFixed(2)));
  return points;
}

const 输入 = 读取参数(process.argv.slice(2));
if (输入.media.length < 4 || 输入.media.length > 7) {
  throw new Error(`环形模板需要 4-7 个图片或视频，当前是 ${输入.media.length} 个`);
}
for (const media of 输入.media) await access(media);

const 用户落点 = 输入.at
  ? 输入.at.split(",").map((value) => Number(value.trim()))
  : 默认落点(输入.media.length);
if (用户落点.length !== 输入.media.length + 1 || 用户落点.some((value) => !Number.isFinite(value) || value < 0)) {
  throw new Error("--at 必须提供“素材数加一”个递增时间，最后一个用于回到第一项");
}
for (let index = 1; index < 用户落点.length; index += 1) {
  if (用户落点[index] <= 用户落点[index - 1]) throw new Error("--at 必须严格递增");
}

const 基础名称 = 安全名称(输入.name || `环形展示模板实验_${时间名称()}`);
const 实验目录 = await 不覆盖目录(path.join(实验根目录, 基础名称));
const 实验名称 = path.basename(实验目录);
const 素材目录 = path.join(实验目录, "素材");
const 渲染结果目录 = path.join(实验目录, "渲染结果");
const 失败目录 = path.join(实验目录, "失败案例与调优记录");
await Promise.all([
  mkdir(素材目录, { recursive: true }),
  mkdir(渲染结果目录, { recursive: true }),
  mkdir(失败目录, { recursive: true }),
]);

const media = [];
for (let index = 0; index < 输入.media.length; index += 1) {
  const source = 输入.media[index];
  const isImage = 图片扩展名.has(path.extname(source).toLowerCase());
  const outputName = `MEDIA-${String(index + 1).padStart(2, "0")}.${isImage ? "jpg" : "mp4"}`;
  const output = path.join(素材目录, outputName);
  if (isImage) {
    运行("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y", "-i", source,
      "-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720",
      "-frames:v", "1", "-q:v", "2", output,
    ]);
  } else {
    运行("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y", "-i", source,
      "-t", "14", "-an",
      "-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720",
      "-r", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p",
      "-g", "15", "-keyint_min", "15", "-sc_threshold", "0", output,
    ]);
  }
  media.push({
    type: isImage ? "image" : "video",
    src: path.relative(母工程目录, output).replaceAll("\\", "/"),
    label: `用户素材${index + 1}`,
    fit: "cover",
    cropFocus: "center",
    loop: !isImage,
  });
}

const focusSequence = 用户落点.map((at, index) => ({
  index: index === 输入.media.length ? 0 : index,
  at,
}));
const duration = Number((用户落点.at(-1) + 0.65).toFixed(2));
const outputFile = `${实验名称}.mp4`;
const 参数 = {
  styleId: "ring-focus",
  outputFile,
  duration,
  fps: 30,
  canvas: { width: 1920, height: 1080 },
  focusSequence,
  media,
};
const 参数路径 = path.join(实验目录, `测试参数_${实验名称}.json`);
await writeFile(参数路径, `${JSON.stringify(参数, null, 2)}\n`, "utf8");
await writeFile(
  path.join(实验目录, "测试题目.md"),
  `# 测试题目\n\n把 ${输入.media.length} 个用户图片或视频嵌入固定三维环形模板，并按输入顺序循环转到画面最前方。\n`,
  "utf8",
);
await writeFile(
  path.join(实验目录, "测试分析过程.md"),
  `# 测试分析过程\n\n- 模板：环形展示图片或视频。\n- 素材数量：${输入.media.length}。\n- 允许变化：媒体内容、顺序和点名时间。\n- 固定：向后凹曲面、暗场、金属背板、地面反光、单向回环。\n`,
  "utf8",
);
await writeFile(
  path.join(素材目录, "需求素材清单.md"),
  `# 需求素材清单\n\n${输入.media.map((item, index) => `- MEDIA-${String(index + 1).padStart(2, "0")} ← ${item}`).join("\n")}\n`,
  "utf8",
);
await writeFile(
  path.join(失败目录, "README.md"),
  "# 失败案例与调优记录\n\n若屏幕变成向前凸、圆环倒转、场景结构改变或素材没有正确嵌入，判定失败。\n",
  "utf8",
);

if (输入.render) {
  运行(process.execPath, [渲染器, 参数路径, path.join(渲染结果目录, outputFile)]);
}

console.log(JSON.stringify({
  ok: true,
  experimentDir: 实验目录,
  parameterFile: 参数路径,
  outputFile: 输入.render ? path.join(渲染结果目录, outputFile) : null,
  mediaCount: 输入.media.length,
}, null, 2));
