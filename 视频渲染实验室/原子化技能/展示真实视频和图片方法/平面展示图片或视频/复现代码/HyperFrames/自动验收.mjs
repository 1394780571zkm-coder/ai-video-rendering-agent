import { spawnSync } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const 当前目录 = path.dirname(fileURLToPath(import.meta.url));
const 技能根目录 = path.resolve(当前目录, "..", "..");
const 实验根目录 = path.join(技能根目录, "实验文件夹");
const 验收汇总目录 = path.join(技能根目录, "验收汇总");
await mkdir(验收汇总目录, { recursive: true });

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(`${command} 失败：${result.stderr}`);
  return result.stdout;
}

function probe(file) {
  const raw = run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=codec_name,width,height,avg_frame_rate,pix_fmt,nb_frames",
    "-show_entries",
    "format=duration,size,bit_rate",
    "-of",
    "json",
    file,
  ]);
  return JSON.parse(raw);
}

const summary = [];
const 实验目录列表 = (await readdir(实验根目录, { withFileTypes: true }))
  .filter((item) => item.isDirectory())
  .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));

for (const dirent of 实验目录列表) {
  const 实验目录 = path.join(实验根目录, dirent.name);
  const files = await readdir(实验目录);
  const 参数文件名 = files.find((name) => /^测试参数_.+\.json$/u.test(name));
  if (!参数文件名) continue;
  const 参数 = JSON.parse(await readFile(path.join(实验目录, 参数文件名), "utf8"));
  const 输出目录 = path.join(实验目录, "渲染结果");
  await mkdir(输出目录, { recursive: true });
  const 输出路径 = path.join(输出目录, 参数.outputFile || `${dirent.name}_${参数.styleId}.mp4`);
  const meta = probe(输出路径);
  const stream = meta.streams[0];
  const format = meta.format;
  const expectedFps = Number(参数.fps || 30);
  const [num, den] = String(stream.avg_frame_rate || "0/1").split("/").map(Number);
  const actualFps = den ? num / den : 0;
  const checks = {
    fileExists: Number(format.size) > 1024,
    codec: stream.codec_name === "h264",
    width: stream.width === Number(参数.canvas?.width || 1920),
    height: stream.height === Number(参数.canvas?.height || 1080),
    fps: Math.abs(actualFps - expectedFps) < 0.01,
    pixFmt: stream.pix_fmt === "yuv420p",
    duration: Math.abs(Number(format.duration) - Number(参数.duration)) <= 1 / expectedFps + 0.02,
  };
  const ok = Object.values(checks).every(Boolean);

  const duration = Number(format.duration);
  run("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    输出路径,
    "-vf",
    `fps=${(6 / duration).toFixed(8)},scale=640:-2:flags=lanczos,tile=3x2:padding=8:margin=8:color=0x171a1d`,
    "-frames:v",
    "1",
    "-q:v",
    "2",
    path.join(输出目录, "接触表.jpg"),
  ]);
  for (const point of [0.25, 0.5, 0.75]) {
    run("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-ss",
      String(duration * point),
      "-i",
      输出路径,
      "-frames:v",
      "1",
      path.join(输出目录, `关键帧_${Math.round(point * 100)}.png`),
    ]);
  }

  const record = {
    experiment: dirent.name,
    styleId: 参数.styleId,
    output: 输出路径,
    ok,
    checks,
    technical: {
      codec: stream.codec_name,
      width: stream.width,
      height: stream.height,
      fps: actualFps,
      pixFmt: stream.pix_fmt,
      duration: Number(format.duration),
      bytes: Number(format.size),
      frames: Number(stream.nb_frames || 0),
    },
  };
  await writeFile(path.join(输出目录, "技术验收.json"), JSON.stringify(record, null, 2) + "\n", "utf8");
  await writeFile(
    path.join(输出目录, "技术验收.md"),
    [
      `# ${dirent.name} 技术验收`,
      "",
      `- 结果：${ok ? "通过" : "未通过"}`,
      `- 风格：${参数.styleId}`,
      `- 文件：${path.basename(输出路径)}`,
      `- 画面：${stream.width}×${stream.height}`,
      `- 帧率：${actualFps}`,
      `- 时长：${Number(format.duration).toFixed(3)}s`,
      `- 编码：${stream.codec_name} / ${stream.pix_fmt}`,
      `- 文件大小：${(Number(format.size) / 1024 / 1024).toFixed(2)} MB`,
      "",
      "视觉验收还需查看本目录的接触表与三张关键帧。",
      "",
    ].join("\n"),
    "utf8",
  );
  summary.push(record);
}

await writeFile(path.join(验收汇总目录, "自动验收汇总.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");
console.log(JSON.stringify(summary.map(({ experiment, styleId, ok, checks }) => ({ experiment, styleId, ok, checks })), null, 2));
if (summary.some((item) => !item.ok)) process.exit(1);
