import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptRoot = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptRoot, "..");
const masterProject = path.join(skillRoot, "复现代码", "HyperFrames");
const experimentsRoot = path.join(skillRoot, "实验文件夹");
const experimentIndex = path.join(experimentsRoot, "实验索引.md");
const args = process.argv.slice(2);

const getArg = (name, fallback = "") => {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
};
const hasFlag = (name) => args.includes(name);
const fail = (message) => {
  console.error(`失败：${message}`);
  process.exit(1);
};
const run = (command, commandArgs, cwd, { capture = false } = {}) => {
  const options = {
    cwd,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  };
  const result =
    process.platform === "win32" && /\.(cmd|bat)$/i.test(command)
      ? spawnSync(
          process.env.ComSpec || "cmd.exe",
          ["/d", "/s", "/c", command, ...commandArgs],
          options,
        )
      : spawnSync(command, commandArgs, options);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = capture
      ? `\n${result.stdout || ""}\n${result.stderr || ""}`
      : "";
    throw new Error(`${command} 退出码 ${result.status}${details}`);
  }
  return capture ? `${result.stdout || ""}${result.stderr || ""}` : "";
};
const hashFile = (filePath) =>
  crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();
const write = (filePath, content) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content.replace(/\r?\n/g, "\n"), "utf8");
};
const sanitize = (value) =>
  String(value || "换图验证")
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 32) || "换图验证";

const imageArg = getArg("--image");
if (!imageArg) fail("请传入 --image <本地透明主体图路径>。");
const sourceImage = path.resolve(imageArg);
if (!fs.existsSync(sourceImage) || !fs.statSync(sourceImage).isFile()) {
  fail(`找不到本地主体图：${sourceImage}`);
}
const extension = path.extname(sourceImage).toLowerCase();
if (![".png", ".webp"].includes(extension)) {
  fail("主体图只接受带透明通道的 PNG 或 WebP。");
}

const noun =
  getArg("--noun") ||
  path
    .basename(sourceImage, extension)
    .replace(/[_-]?(已抠图|透明|去背|主体图?|绿幕|洋红抠图源).*$/u, "");
const topic = sanitize(getArg("--topic") || `${noun}一键换图验证`);
const planOnly = hasFlag("--plan-only");
const resume = hasFlag("--resume");

const probe = JSON.parse(
  run(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=codec_name,width,height,pix_fmt",
      "-of",
      "json",
      sourceImage,
    ],
    skillRoot,
    { capture: true },
  ),
);
const imageStream = probe.streams?.[0];
if (!imageStream) fail("主体图没有可读取的图像流。");
const hasAlpha = /^(rgba|bgra|argb|abgr|ya|yuva|gbrap|pal8)/i.test(
  imageStream.pix_fmt || "",
);
if (!hasAlpha) {
  fail(`主体图没有透明通道，当前像素格式为 ${imageStream.pix_fmt || "未知"}。`);
}

const cropLog = run(
  "ffmpeg",
  [
    "-hide_banner",
    "-loglevel",
    "verbose",
    "-loop",
    "1",
    "-i",
    sourceImage,
    "-vf",
    "alphaextract,cropdetect=limit=0.003:round=2:reset=0",
    "-frames:v",
    "3",
    "-f",
    "null",
    "-",
  ],
  skillRoot,
  { capture: true },
);
const cropMatches = [
  ...cropLog.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g),
];
if (!cropMatches.length) fail("无法从透明通道识别出主体可见边界。");
const [, cropWidthText, cropHeightText, cropXText, cropYText] =
  cropMatches[cropMatches.length - 1];
const crop = {
  width: Number(cropWidthText),
  height: Number(cropHeightText),
  x: Number(cropXText),
  y: Number(cropYText),
};
const visibleAspect = crop.width / crop.height;
if (visibleAspect > 2) {
  fail(
    `可见主体宽高比为 ${visibleAspect.toFixed(2)}:1，超过固定模板允许的 2:1。请返回上游重新构图。`,
  );
}

const existingNumbers = fs
  .readdirSync(experimentsRoot, { withFileTypes: true })
  .filter((item) => item.isDirectory())
  .map((item) => item.name.match(/^实验(\d+)_/)?.[1])
  .filter(Boolean)
  .map(Number);
const number = String(
  (existingNumbers.length ? Math.max(...existingNumbers) : 0) + 1,
).padStart(2, "0");
const experimentName = `实验${number}_${topic}`;
const experimentRoot = path.join(experimentsRoot, experimentName);
if (fs.existsSync(experimentRoot)) fail(`实验目录已存在，拒绝覆盖：${experimentRoot}`);

const plan = {
  executionMode: "整技能模板直跑",
  experimentName,
  noun,
  sourceImage,
  sourceImageSize: `${imageStream.width}×${imageStream.height}`,
  visibleCrop: `${crop.width}×${crop.height}+${crop.x}+${crop.y}`,
  visibleAspect: Number(visibleAspect.toFixed(3)),
  normalizedSlot: "1260×840",
  lockedMotion: true,
  resumeInterruptedRun: resume,
};
console.log("机械换图计划：");
console.log(JSON.stringify(plan, null, 2));
if (planOnly) process.exit(0);

const temporaryPrefix = `.creating-${experimentName}-`;
const interruptedCandidates = fs
  .readdirSync(experimentsRoot, { withFileTypes: true })
  .filter((item) => item.isDirectory() && item.name.startsWith(temporaryPrefix))
  .map((item) => path.join(experimentsRoot, item.name))
  .sort(
    (left, right) =>
      fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs,
  );
if (resume && !interruptedCandidates.length) {
  fail(`没有找到“${experimentName}”的中断临时实验。`);
}
if (!resume && interruptedCandidates.length) {
  fail(
    `发现同主题的中断临时实验。请在原命令末尾追加 --resume，继续现有实验，避免重复建目录。`,
  );
}
const temporaryRoot = resume
  ? interruptedCandidates[0]
  : path.join(experimentsRoot, `${temporaryPrefix}${process.pid}`);
const projectRoot = path.join(temporaryRoot, "复现代码", "HyperFrames");
const checkFramesRoot = path.join(temporaryRoot, "复现代码", "检查帧");
const materialRoot = path.join(temporaryRoot, "素材");
const renderRoot = path.join(temporaryRoot, "渲染结果");
const slotPath = path.join(projectRoot, "assets", "images", "主体图片插槽.png");
const innerOutput = path.join(projectRoot, "outputs", `${experimentName}.mp4`);
const finalOutput = path.join(renderRoot, `${experimentName}.mp4`);
const protectedFiles = [
  "index.html",
  "frame.md",
  "package.json",
  "components/focus-shutter-subject-slot.js",
  "components/focus-shutter-motion-template.js",
  "scripts/check-template-reuse.mjs",
];
const date = new Date().toLocaleDateString("sv-SE", {
  timeZone: "Asia/Shanghai",
});

try {
  if (!resume) {
    fs.mkdirSync(temporaryRoot, { recursive: false });
    fs.cpSync(masterProject, projectRoot, {
      recursive: true,
      filter: (source) => !["outputs", "snapshots"].includes(path.basename(source)),
    });
    fs.mkdirSync(path.join(projectRoot, "outputs"), { recursive: true });
    fs.mkdirSync(path.join(projectRoot, "snapshots"), { recursive: true });
    fs.mkdirSync(checkFramesRoot, { recursive: true });
    fs.mkdirSync(materialRoot, { recursive: true });
    fs.mkdirSync(renderRoot, { recursive: true });

    const originalCopy = path.join(
      materialRoot,
      `原始主体图${extension}`,
    );
    fs.copyFileSync(sourceImage, originalCopy);

    run(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-i",
        sourceImage,
        "-vf",
        `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y},scale=1200:720:force_original_aspect_ratio=decrease,pad=1260:840:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba`,
        "-frames:v",
        "1",
        slotPath,
      ],
      projectRoot,
    );

    write(
      path.join(projectRoot, "template-input.generated.json"),
      `${JSON.stringify(
        {
          noun,
          sourceFile: `素材/原始主体图${extension}`,
          sourceSize: {
            width: imageStream.width,
            height: imageStream.height,
            pixelFormat: imageStream.pix_fmt,
          },
          visibleCrop: crop,
          visibleAspect: Number(visibleAspect.toFixed(3)),
          normalizedSlot: {
            file: "assets/images/主体图片插槽.png",
            width: 1260,
            height: 840,
          },
          animationVariablesChanged: false,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    for (const requiredPath of [projectRoot, slotPath, materialRoot]) {
      if (!fs.existsSync(requiredPath)) {
        throw new Error(`中断实验不完整，无法继续：${requiredPath}`);
      }
    }
    fs.mkdirSync(path.join(projectRoot, "outputs"), { recursive: true });
    fs.mkdirSync(path.join(projectRoot, "snapshots"), { recursive: true });
    fs.mkdirSync(checkFramesRoot, { recursive: true });
    fs.mkdirSync(renderRoot, { recursive: true });
    console.log(`继续中断实验：${temporaryRoot}`);
  }

  run("npm.cmd", ["run", "check"], projectRoot);
  run("npm.cmd", ["run", "snapshot"], projectRoot);
  run(
    "npm.cmd",
    [
      "run",
      "render",
      "--",
      "--quality",
      "high",
      "--output",
      `outputs/${experimentName}.mp4`,
    ],
    projectRoot,
  );

  const mediaProbe = JSON.parse(
    run(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", innerOutput],
      projectRoot,
      { capture: true },
    ),
  );
  const video = mediaProbe.streams.find((stream) => stream.codec_type === "video");
  const audioCount = mediaProbe.streams.filter(
    (stream) => stream.codec_type === "audio",
  ).length;
  if (
    !video ||
    video.codec_name !== "h264" ||
    video.width !== 1920 ||
    video.height !== 1080 ||
    video.r_frame_rate !== "30/1" ||
    Number(mediaProbe.format.duration).toFixed(1) !== "3.2" ||
    audioCount !== 0
  ) {
    throw new Error("最终 MP4 的编码、尺寸、帧率、时长或音轨不符合固定规格。");
  }

  const protectedResults = protectedFiles.map((relativePath) => {
    const masterHash = hashFile(path.join(masterProject, relativePath));
    const experimentHash = hashFile(path.join(projectRoot, relativePath));
    return {
      relativePath,
      masterHash,
      experimentHash,
      same: masterHash === experimentHash,
    };
  });
  if (protectedResults.some((item) => !item.same)) {
    throw new Error("实验工程改动了受保护模板代码。");
  }

  fs.copyFileSync(innerOutput, finalOutput);
  const outputHash = hashFile(finalOutput);
  const framePlan = [
    ["同步启动_0.20s.png", 0.2],
    ["同步冲入中段_0.48s.png", 0.48],
    ["共同过冲_0.66s.png", 0.66],
    ["共同回弹_0.76s.png", 0.76],
    ["同步落位_0.86s.png", 0.86],
    ["最终定格_2.80s.png", 2.8],
  ];
  for (const [fileName, time] of framePlan) {
    run(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-ss",
        time.toFixed(2),
        "-i",
        innerOutput,
        "-frames:v",
        "1",
        path.join(checkFramesRoot, fileName),
      ],
      projectRoot,
    );
  }
  const contactSheet = path.join(projectRoot, "snapshots", "contact-sheet.jpg");
  if (fs.existsSync(contactSheet)) {
    fs.copyFileSync(
      contactSheet,
      path.join(checkFramesRoot, "模板关键阶段接触表.jpg"),
    );
  }

  write(
    path.join(temporaryRoot, "测试题目.md"),
    `---\ntitle: ${topic}\nstatus: 已确定\nupdated: ${date}\n---\n\n# 测试题目\n\n把本地透明“${noun}”主体图机械填入已经锁定的挡板纵深聚焦模板，不修改构图、插槽、层级、轨迹、节奏或声音，验证一键换图能否直接得到同风格成片。\n`,
  );
  write(
    path.join(temporaryRoot, "素材需求清单.md"),
    `# 素材需求清单\n\n| 编号 | 素材 | 本次处理 | 状态 |\n|---|---|---|---|\n| IMG-01 | \`素材/原始主体图${extension}\` | 自动检测透明通道与可见边界，标准化到固定 1260×840 图片插槽 | 已就绪 |\n| DEP-01 | GSAP 3.14.2 | 从唯一母工程复制，不修改 | 已就绪 |\n\n本实验不新增文字、音频、箭头、框线或其他装饰组件。\n`,
  );
  write(
    path.join(temporaryRoot, "测试分析过程.md"),
    `---\ntitle: ${experimentName}测试分析过程\nstatus: 待画面复核\nupdated: ${date}\n---\n\n# 测试分析过程\n\n## 模板直跑记录\n\n- 执行模式：整技能模板直跑。\n- 原图：${imageStream.width}×${imageStream.height}，像素格式 \`${imageStream.pix_fmt}\`。\n- 透明主体边界：\`${crop.width}×${crop.height}+${crop.x}+${crop.y}\`，可见宽高比 ${visibleAspect.toFixed(3)}:1。\n- 自动处理：裁掉透明空边，等比缩放并居中写入固定 1260×840 透明插槽。\n- 动画变量：0 项改变。\n- 受保护代码：${protectedFiles.length} 个文件与母工程逐文件 SHA-256 一致。\n- 工程检查、模板检查、关键帧生成、正式渲染和媒体流核验全部通过。\n\n## 待完成\n\n查看最终 MP4 与检查帧，确认主体识别、上挡板后置、下挡板少量遮住下沿，以及两块挡板同步过冲回弹。\n`,
  );
  write(
    path.join(temporaryRoot, "验收记录.md"),
    `---\ntitle: ${experimentName}验收记录\nstatus: 待画面复核\nupdated: ${date}\n---\n\n# 验收记录\n\n## 验收对象\n\n- 最终 MP4：\`渲染结果/${experimentName}.mp4\`\n- 派生工程：\`复现代码/HyperFrames/\`\n- 检查帧：\`复现代码/检查帧/\`\n\n## 已完成机器检查\n\n| 检查项 | 结果 |\n|---|---|\n| 输入图片 | 带透明通道；可见主体宽高比 ${visibleAspect.toFixed(3)}:1，通过固定门槛 |\n| 图片插槽 | 自动标准化为 1260×840 RGBA PNG |\n| 动画变量 | 0 项改变 |\n| 模板同一性 | ${protectedFiles.length} 个受保护文件与母工程逐文件 SHA-256 一致 |\n| 工程检查 | 模板保障与 HyperFrames 完整检查通过 |\n| 媒体流 | H.264、1920×1080、30fps、3.2秒、无音轨 |\n| 成片 SHA-256 | \`${outputHash}\` |\n\n## 待画面复核\n\n查看最终 MP4 与六张检查帧后，再把状态改为“已通过”。\n`,
  );

  fs.renameSync(temporaryRoot, experimentRoot);
  const index = fs.readFileSync(experimentIndex, "utf8").replace(/\s+$/, "");
  const indexRow = `| ${number} | ${topic} | 验证只替换透明主体图、受保护代码零变化及一键渲染 | 机器检查通过，待画面复核 | 否，只派生实验 | [[${experimentName}/验收记录]] |`;
  fs.writeFileSync(experimentIndex, `${index}\n${indexRow}\n`, "utf8");

  console.log("\n一键换图与渲染完成，等待真实画面复核：");
  console.log(`实验：${experimentRoot}`);
  console.log(`成片：${path.join(experimentRoot, "渲染结果", `${experimentName}.mp4`)}`);
  console.log(`检查帧：${path.join(experimentRoot, "复现代码", "检查帧")}`);
  console.log(`SHA-256：${outputHash}`);
} catch (error) {
  if (fs.existsSync(temporaryRoot)) {
    write(
      path.join(temporaryRoot, "失败记录.md"),
      `# 失败记录\n\n- 时间：${new Date().toISOString()}\n- 原因：${error instanceof Error ? error.message : String(error)}\n\n唯一母工程、参考视频和参考帧没有被替换。\n`,
    );
  }
  console.error(error);
  process.exit(1);
}
