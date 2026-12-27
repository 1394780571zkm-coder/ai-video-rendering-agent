import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptRoot = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptRoot, "..");
const projectRoot = path.join(skillRoot, "复现代码", "HyperFrames");
const fixedPath = path.join(projectRoot, "params", "固定时序.json");
const cliVersion = "0.7.88";

const usage = `
名词深度拆解四唯一生产入口

用法：
  node scripts/produce.mjs --input <内容输入.json> --target <核心名词> --output <成片.mp4> --plan-only
  node scripts/produce.mjs --input <内容输入.json> --target <核心名词> --output <成片.mp4> --prepare
  node scripts/produce.mjs --input <内容输入.json> --target <核心名词> --output <成片.mp4> --render-approved
`.trim();

const fail = (message) => {
  console.error(`失败：${message}`);
  process.exit(1);
};

const parseArguments = (args) => {
  const values = new Map();
  const flags = new Set();
  const valueNames = new Set(["--input", "--target", "--output"]);
  const flagNames = new Set([
    "--plan-only",
    "--prepare",
    "--render-approved",
    "--help",
  ]);
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (flagNames.has(token)) {
      flags.add(token);
      continue;
    }
    if (!valueNames.has(token)) fail(`未知参数 ${token}。\n${usage}`);
    const value = args[index + 1];
    if (!value || value.startsWith("--")) fail(`参数 ${token} 缺少值。`);
    if (values.has(token)) fail(`参数 ${token} 只能出现一次。`);
    values.set(token, value);
    index += 1;
  }
  const modes = ["--plan-only", "--prepare", "--render-approved"].filter(
    (flag) => flags.has(flag),
  );
  if (!flags.has("--help") && modes.length !== 1) {
    fail("必须且只能选择 --plan-only、--prepare、--render-approved 之一。");
  }
  return {
    help: flags.has("--help"),
    mode: modes[0] || "",
    input: values.get("--input") || "",
    target: values.get("--target") || "",
    output: values.get("--output") || "",
  };
};

const readJson = (filePath, label) => {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/u, ""),
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      fail(`${label} 顶层必须是对象。`);
    }
    return parsed;
  } catch (error) {
    fail(`${label} 不是有效 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
};

const ensureInside = (root, candidate, label) => {
  const resolved = path.resolve(candidate);
  const relative = path.relative(root, resolved);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    fail(`${label} 必须位于技能目录内部：${resolved}`);
  }
  return resolved;
};

const ensureFile = (filePath, label) => {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    fail(`${label} 不存在：${filePath}`);
  }
};

const sha256 = (filePath) =>
  crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");

const validateAssetChains = (data) => {
  const stages = ["01-绿幕原图.png", "02-抠像过程.png", "03-统一色透明.png"];
  const result = {};
  for (const role of ["commercial", "saved", "virusFree"]) {
    const chainRelative = data.assetChains?.[role];
    if (typeof chainRelative !== "string" || !chainRelative.trim()) {
      fail(`assetChains.${role} 必须是技能内相对目录。`);
    }
    const chainDir = ensureInside(skillRoot, path.join(skillRoot, chainRelative), `assetChains.${role}`);
    const stageFiles = stages.map((name) => path.join(chainDir, name));
    stageFiles.forEach((filePath, index) => ensureFile(filePath, `${role} 资产阶段 ${index + 1}`));

    const projectRelative = data.assets?.[role];
    if (typeof projectRelative !== "string" || !projectRelative.trim()) {
      fail(`assets.${role} 必须是母工程内相对文件。`);
    }
    const projectAsset = path.resolve(projectRoot, projectRelative);
    const projectRel = path.relative(projectRoot, projectAsset);
    if (!projectRel || projectRel === ".." || projectRel.startsWith(`..${path.sep}`)) {
      fail(`assets.${role} 越出母工程：${projectRelative}`);
    }
    ensureFile(projectAsset, `assets.${role}`);
    if (sha256(stageFiles[2]) !== sha256(projectAsset)) {
      fail(`${role} 的 03-统一色透明.png 与母工程实际图片不一致。`);
    }
    result[role] = { chainDir, projectAsset };
  }
  return result;
};

const run = (command, args, cwd, { capture = false } = {}) => {
  const options = {
    cwd,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  };
  const result =
    process.platform === "win32" && /\.(cmd|bat)$/iu.test(command)
      ? spawnSync(
          process.env.ComSpec || "cmd.exe",
          ["/d", "/s", "/c", command, ...args],
          options,
        )
      : spawnSync(command, args, options);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = capture ? `\n${result.stdout || ""}\n${result.stderr || ""}` : "";
    throw new Error(`${command} 退出码 ${result.status}${details}`);
  }
  return capture ? `${result.stdout || ""}${result.stderr || ""}` : "";
};

const inspectVideo = (videoPath, expectedDuration) => {
  const raw = run(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", videoPath],
    projectRoot,
    { capture: true },
  );
  const probe = JSON.parse(raw);
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const videos = streams.filter((stream) => stream.codec_type === "video");
  const audios = streams.filter((stream) => stream.codec_type === "audio");
  if (videos.length !== 1 || audios.length !== 0) {
    throw new Error(`最终 MP4 必须恰好一条视频流且音频流为 0；当前视频 ${videos.length}、音频 ${audios.length}。`);
  }
  const video = videos[0];
  const [num, den] = String(video.avg_frame_rate || video.r_frame_rate)
    .split("/")
    .map(Number);
  const fps = den ? num / den : Number.NaN;
  const duration = Number(probe.format?.duration || video.duration);
  if (
    video.codec_name !== "h264" ||
    Number(video.width) !== 1920 ||
    Number(video.height) !== 1080 ||
    Math.abs(fps - 30) > 0.01 ||
    !Number.isFinite(duration) ||
    Math.abs(duration - expectedDuration) > 0.08
  ) {
    throw new Error(
      `最终规格不符：${video.codec_name}，${video.width}×${video.height}，${fps.toFixed(3)}fps，${duration.toFixed(3)} 秒。`,
    );
  }
  return { duration, fps };
};

const main = () => {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(usage);
    return;
  }
  if (!options.input || !options.target || !options.output) {
    fail(`必须同时提供 --input、--target 和 --output。\n${usage}`);
  }
  const inputPath = ensureInside(skillRoot, path.resolve(options.input), "输入 JSON");
  const outputPath = ensureInside(skillRoot, path.resolve(options.output), "输出 MP4");
  ensureFile(inputPath, "输入 JSON");
  if (path.extname(inputPath).toLowerCase() !== ".json") fail("--input 必须指向 .json 文件。");
  if (path.extname(outputPath).toLowerCase() !== ".mp4") fail("--output 必须以 .mp4 结尾。");

  for (const required of [
    projectRoot,
    path.join(projectRoot, "package.json"),
    path.join(projectRoot, "index.html"),
    path.join(projectRoot, "scripts", "build-input.mjs"),
    fixedPath,
    path.join(projectRoot, "assets", "vendor", "gsap", "gsap-3.14.2.min.js"),
  ]) {
    if (!fs.existsSync(required)) fail(`母工程不完整：${required}`);
  }

  const data = readJson(inputPath, "内容输入");
  const fixed = readJson(fixedPath, "固定时序");
  if (data.term?.trim() !== options.target.trim()) {
    fail(`目标不一致：--target 是“${options.target}”，JSON term 是“${data.term}”。`);
  }
  if (!Array.isArray(data.audio) || data.audio.length !== 0) {
    fail("audio 必须为空数组；此技能完全静音。");
  }
  const packageJson = readJson(path.join(projectRoot, "package.json"), "package.json");
  if (
    !String(packageJson.scripts?.check || "").includes(`hyperframes@${cliVersion}`) ||
    !String(packageJson.scripts?.render || "").includes(`hyperframes@${cliVersion}`)
  ) {
    fail(`母工程必须锁定 HyperFrames ${cliVersion}。`);
  }
  const assets = validateAssetChains(data);

  const plan = {
    skill: "noun-deep-deconstruction-four",
    mode: options.mode,
    target: options.target.trim(),
    input: inputPath,
    project: projectRoot,
    output: outputPath,
    canvas: fixed.canvas,
    assets,
    audioPolicy: "silent-no-audio-stream",
    commandOrder:
      options.mode === "--plan-only"
        ? []
        : options.mode === "--prepare"
          ? ["build-input", "hyperframes check --snapshots"]
          : ["build-input", "hyperframes check", "hyperframes render --quality high", "ffprobe"],
    writesFiles: options.mode !== "--plan-only",
  };
  console.log(JSON.stringify(plan, null, 2));
  if (options.mode === "--plan-only") return;

  run(process.execPath, [path.join(projectRoot, "scripts", "build-input.mjs"), inputPath], projectRoot);

  if (options.mode === "--prepare") {
    run(
      process.platform === "win32" ? "npm.cmd" : "npm",
      [
        "run",
        "check",
        "--",
        "--snapshots",
        "--at",
        "0.8,2.8,4.9,7.4,9.8,12.8,14.2",
      ],
      projectRoot,
    );
    console.log(
      "准备完成。请在母工程运行 npm run dev，检查 Studio 预览；取得明确渲染批准后再使用 --render-approved。",
    );
    return;
  }

  if (fs.existsSync(outputPath)) fail(`输出已存在，拒绝覆盖：${outputPath}`);
  run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "check"], projectRoot);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  run(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["run", "render", "--", "--quality", "high", "--output", outputPath],
    projectRoot,
  );
  ensureFile(outputPath, "最终 MP4");
  const media = inspectVideo(outputPath, fixed.canvas.duration);
  console.log(
    `生产完成：${outputPath}\n媒体：1920×1080，${media.fps.toFixed(0)}fps，${media.duration.toFixed(3)} 秒，音频流 0。`,
  );
};

try {
  main();
} catch (error) {
  console.error(`失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
