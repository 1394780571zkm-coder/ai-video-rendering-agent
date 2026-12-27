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
const 风格范围 = {
  "single-hero": [1, 5],
  "semantic-card": [1, 1],
  "window-stack": [2, 4],
  "source-callout": [1, 1],
  "source-popup": [1, 1],
  "split-compare": [2, 2],
  "multi-carousel": [3, 6],
  "triple-row": [3, 3],
  "quad-grid": [4, 4],
  "flat-grid": [1, 7],
  "spotlight-grid": [4, 7],
};

function 读取参数(argv) {
  const result = { media: [], style: "flat-grid", source: "", render: false, name: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--media") result.media.push(path.resolve(argv[++index]));
    else if (token === "--style") result.style = String(argv[++index] || "");
    else if (token === "--source") result.source = String(argv[++index] || "").trim();
    else if (token === "--name") result.name = String(argv[++index] || "").trim();
    else if (token === "--render") result.render = true;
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

const 输入 = 读取参数(process.argv.slice(2));
const 范围 = 风格范围[输入.style];
if (!范围) throw new Error(`未知平面风格：${输入.style}`);
if (输入.media.length < 范围[0] || 输入.media.length > 范围[1]) {
  throw new Error(`${输入.style} 需要 ${范围[0]}-${范围[1]} 个素材，当前是 ${输入.media.length} 个`);
}
if (["source-popup", "source-callout"].includes(输入.style) && !输入.source) {
  throw new Error(`${输入.style} 必须通过 --source 提供真实来源短名`);
}
for (const media of 输入.media) await access(media);

const 基础名称 = 安全名称(输入.name || `平面展示_${输入.style}_${时间名称()}`);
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
      "-t", "12", "-an",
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

const duration = 输入.style === "spotlight-grid"
  ? Number((1.0 + 输入.media.length * 1.45).toFixed(2))
  : 5.8;
const focusSequence = 输入.style === "spotlight-grid"
  ? media.map((_, index) => ({ index, at: Number((1.05 + index * 1.45).toFixed(2)) }))
  : [];
const outputFile = `${实验名称}.mp4`;
const 参数 = {
  styleId: 输入.style,
  frameTreatment: "editorial-card",
  outputFile,
  duration,
  fps: 30,
  canvas: { width: 1920, height: 1080 },
  theme: { bg: "#F2EBDC", ink: "#171A1D", accent: "#FF5A36", surface: "#FFF9EF" },
  copy: {
    ghost: "",
    keywords: [],
    sourceLabel: 输入.source,
    relation: "",
    showRelation: false,
  },
  focusSequence,
  media,
};
const 参数路径 = path.join(实验目录, `测试参数_${实验名称}.json`);
await writeFile(参数路径, `${JSON.stringify(参数, null, 2)}\n`, "utf8");
await writeFile(
  path.join(实验目录, "测试题目.md"),
  `# 测试题目\n\n用 ${输入.style} 平面方案展示 ${输入.media.length} 个用户图片或视频。\n`,
  "utf8",
);
await writeFile(
  path.join(实验目录, "测试分析过程.md"),
  `# 测试分析过程\n\n- 技能：平面展示图片或视频。\n- 方案：${输入.style}。\n- 素材数量：${输入.media.length}。\n- 来源短名：${输入.source || "不显示"}。\n`,
  "utf8",
);
await writeFile(
  path.join(素材目录, "需求素材清单.md"),
  `# 需求素材清单\n\n${输入.media.map((item, index) => `- MEDIA-${String(index + 1).padStart(2, "0")} ← ${item}`).join("\n")}\n`,
  "utf8",
);
await writeFile(
  path.join(失败目录, "README.md"),
  "# 失败案例与调优记录\n\n若媒体被文字遮挡、数量排版不匹配或来源弹窗压住主体，判定失败。\n",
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
  styleId: 输入.style,
}, null, 2));
