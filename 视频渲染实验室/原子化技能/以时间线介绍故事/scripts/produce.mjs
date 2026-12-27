import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
const getArg = (flag) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
};

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inputArg = getArg("--input");
const outDirArg = getArg("--output-dir");
const allowOverwrite = args.includes("--force");
const shouldRender = args.includes("--render");
const shouldSnapshots = args.includes("--snapshots");

if (!inputArg || !outDirArg) {
  console.error(
    "用法: node scripts/produce.mjs --input <剧本.json> --output-dir <目标HyperFrames目录> [--render] [--snapshots] [--force]"
  );
  process.exit(1);
}

const inputPath = path.resolve(inputArg);
const targetDir = path.resolve(outDirArg);
const masterDir = path.join(skillRoot, "复现代码", "HyperFrames");

async function findWorkspaceRoot(startDir) {
  let cur = startDir;
  while (true) {
    const probe = path.join(cur, "桌面工作台", "src", "unit-render-harness.cjs");
    if (await fs.stat(probe).catch(() => null)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

async function resolveFfmpeg(workspaceRoot) {
  const candidates = [
    workspaceRoot ? path.join(workspaceRoot, "自媒体口播神器", "tools", "ffmpeg", "bin", "ffmpeg.exe") : "",
    "D:\\ffmpeg\\ffmpeg.exe",
    "ffmpeg",
  ].filter(Boolean);
  for (const c of candidates) {
    if (c === "ffmpeg" || (await fs.stat(c).catch(() => null))) return c;
  }
  return "ffmpeg";
}

async function resolveFfprobe(workspaceRoot) {
  const candidates = [
    workspaceRoot ? path.join(workspaceRoot, "自媒体口播神器", "tools", "ffmpeg", "bin", "ffprobe.exe") : "",
    "D:\\ffmpeg\\ffprobe.exe",
    "ffprobe",
  ].filter(Boolean);
  for (const c of candidates) {
    if (c === "ffprobe" || (await fs.stat(c).catch(() => null))) return c;
  }
  return "ffprobe";
}

function runCmd(bin, cmdArgs, cwd, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const mergedEnv = { ...process.env };
    for (const [k, v] of Object.entries(extraEnv)) {
      if (k.toUpperCase() === "PATH") {
        for (const existingKey of Object.keys(mergedEnv)) {
          if (existingKey.toUpperCase() === "PATH") delete mergedEnv[existingKey];
        }
        mergedEnv.Path = v;
      } else {
        mergedEnv[k] = v;
      }
    }
    const child = spawn(bin, cmdArgs, {
      cwd,
      env: mergedEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      const s = d.toString();
      stdout += s;
      process.stdout.write(s);
    });
    child.stderr.on("data", (d) => {
      const s = d.toString();
      stderr += s;
      process.stderr.write(s);
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${bin} ${cmdArgs.join(" ")} exited with code ${code}\n${stderr}`));
    });
  });
}

async function main() {
  const raw = await fs.readFile(inputPath, "utf8");
  const sceneData = JSON.parse(raw);
  if (!Number.isFinite(Number(sceneData.duration)) || Number(sceneData.duration) <= 0) {
    throw new Error("剧本 JSON 缺少合法的 duration（秒）");
  }

  const existing = await fs.stat(targetDir).catch(() => null);
  if (existing && !allowOverwrite) {
    throw new Error(`目标目录已存在，拒绝覆写（如需覆盖请显式加 --force）: ${targetDir}`);
  }
  if (existing && allowOverwrite && path.resolve(targetDir) === path.resolve(masterDir)) {
    throw new Error("严禁使用 --force 覆盖根目录唯一母工程！");
  }

  await fs.mkdir(path.dirname(targetDir), { recursive: true });
  await fs.cp(masterDir, targetDir, {
    recursive: true,
    force: true,
    filter: (src) => !["outputs", "node_modules", ".hyperframes", "renders"].includes(path.basename(src)),
  });

  // Localize any optional external image paths referenced in overlays/nodes
  const mediaDir = path.join(targetDir, "assets", "media");
  const localized = new Map();
  async function localizeAsset(relOrAbs) {
    if (!relOrAbs) return relOrAbs;
    if (/^(https?:|data:)/i.test(relOrAbs)) {
      throw new Error(`离线硬规则拦截: 素材路径禁止使用外链 ${relOrAbs}`);
    }
    if (localized.has(relOrAbs)) return localized.get(relOrAbs);
    const srcAbs = path.resolve(path.dirname(inputPath), relOrAbs);
    const st = await fs.stat(srcAbs).catch(() => null);
    if (!st || !st.isFile()) throw new Error(`找不到本地素材文件: ${srcAbs}`);
    await fs.mkdir(mediaDir, { recursive: true });
    const fileName = `${String(localized.size + 1).padStart(2, "0")}_${path.basename(srcAbs)}`;
    await fs.copyFile(srcAbs, path.join(mediaDir, fileName));
    const destRel = `./assets/media/${fileName}`;
    localized.set(relOrAbs, destRel);
    return destRel;
  }

  for (const ov of sceneData.overlays || []) {
    if (ov.beforeSrc) ov.beforeSrc = await localizeAsset(ov.beforeSrc);
    if (ov.afterSrc) ov.afterSrc = await localizeAsset(ov.afterSrc);
    if (ov.src) ov.src = await localizeAsset(ov.src);
    if (ov.left?.avatarSrc) ov.left.avatarSrc = await localizeAsset(ov.left.avatarSrc);
    if (ov.right?.avatarSrc) ov.right.avatarSrc = await localizeAsset(ov.right.avatarSrc);
  }
  for (const nd of sceneData.nodes || []) {
    if (nd.src) nd.src = await localizeAsset(nd.src);
    if (nd.avatarSrc) nd.avatarSrc = await localizeAsset(nd.avatarSrc);
  }

  await fs.writeFile(path.join(targetDir, "scene.json"), JSON.stringify(sceneData, null, 2), "utf8");
  await fs.writeFile(
    path.join(targetDir, "scene-data.js"),
    `window.TIMELINE_SCENE = ${JSON.stringify(sceneData, null, 2)};\n`,
    "utf8"
  );

  // Sync duration attribute in index.html
  const indexPath = path.join(targetDir, "index.html");
  let html = await fs.readFile(indexPath, "utf8");
  html = html.replace(/(data-duration=")[^"]+(")/, `$1${sceneData.duration}$2`);
  await fs.writeFile(indexPath, html, "utf8");

  // Run built-in integrity check
  await runCmd(process.execPath, [path.join(targetDir, "scripts", "check-integrity.mjs")], targetDir, {
    ELECTRON_RUN_AS_NODE: "1",
  });

  const result = {
    ok: true,
    targetDir,
    duration: sceneData.duration,
    nodes: (sceneData.nodes || []).length,
    effects: (sceneData.effects || []).length,
    overlays: (sceneData.overlays || []).length,
  };

  if (shouldRender) {
    const workspaceRoot = await findWorkspaceRoot(skillRoot);
    if (!workspaceRoot) throw new Error("未找到工作区桌面工作台 HyperFrames 运行时解析器");
    const require = createRequire(import.meta.url);
    const { resolveLocalHyperframesRuntime } = require(
      path.join(workspaceRoot, "桌面工作台", "src", "unit-render-harness.cjs")
    );
    const runtime = await resolveLocalHyperframesRuntime(workspaceRoot);
    if (!runtime) throw new Error("未找到本机已安装的 HyperFrames CLI");

    const ffmpegBin = await resolveFfmpeg(workspaceRoot);
    const ffprobeBin = await resolveFfprobe(workspaceRoot);
    const ffmpegDir = path.dirname(ffmpegBin);
    const pathSep = process.platform === "win32" ? ";" : ":";
    const renderEnv = {
      ELECTRON_RUN_AS_NODE: "1",
      PATH: ffmpegDir && ffmpegDir !== "." ? `${ffmpegDir}${pathSep}${process.env.PATH || ""}` : process.env.PATH || "",
    };

    const outputsDir = path.join(targetDir, "outputs");
    await fs.mkdir(outputsDir, { recursive: true });
    const outMp4 = path.join(outputsDir, "成片.mp4");

    // Warm-up FFmpeg/FFprobe into OS page cache so HyperFrames 5s preflight never cold-timeouts
    await runCmd(ffmpegBin, ["-version"], targetDir).catch(() => null);
    await runCmd(ffprobeBin, ["-version"], targetDir).catch(() => null);

    await runCmd(process.execPath, [runtime.entryPath, "lint", targetDir], targetDir, renderEnv);
    await runCmd(
      process.execPath,
      [runtime.entryPath, "render", targetDir, "--output", outMp4, "--fps", "30", "--quality", "high", "--workers", "2"],
      targetDir,
      renderEnv
    );

    // Probe final MP4 streams
    const probeRes = await runCmd(
      ffprobeBin,
      [
        "-v", "error",
        "-show_entries", "format=duration,size",
        "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate",
        "-of", "json",
        outMp4,
      ],
      targetDir
    );
    const probeJson = JSON.parse(probeRes.stdout);
    const videoStream = (probeJson.streams || []).find((s) => s.codec_type === "video");
    const audioStreams = (probeJson.streams || []).filter((s) => s.codec_type === "audio");

    result.renderedMp4 = outMp4;
    result.mediaCheck = {
      width: videoStream?.width,
      height: videoStream?.height,
      fps: videoStream?.r_frame_rate,
      duration: Number(probeJson.format?.duration || 0),
      sizeBytes: Number(probeJson.format?.size || 0),
      audioStreamCount: audioStreams.length,
    };

    if (!sceneData.audio && audioStreams.length > 0) {
      throw new Error("音频硬规则拦截: 未提供授权音频，但导出成片检测到非零音轨！");
    }

    if (shouldSnapshots) {
      const snapDir = path.resolve(targetDir, "..", "检查帧");
      await fs.mkdir(snapDir, { recursive: true });
      const sampleCount = 8;
      const snapFiles = [];
      for (let i = 0; i < sampleCount; i++) {
        const ts = Number(((Number(sceneData.duration) * (i + 0.5)) / sampleCount).toFixed(2));
        const f = path.join(snapDir, `frame_${String(i + 1).padStart(2, "0")}_${ts}s.png`);
        await runCmd(
          ffmpegBin,
          ["-nostdin", "-y", "-v", "error", "-ss", String(ts), "-i", outMp4, "-frames:v", "1", f],
          targetDir
        );
        snapFiles.push({ time: ts, file: f });
      }
      result.snapshots = snapFiles;
    }

    await fs.writeFile(
      path.join(targetDir, "机器验收底稿.json"),
      JSON.stringify(result, null, 2),
      "utf8"
    );
  }

  console.log("PRODUCE_RESULT=" + JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error("PRODUCE_FAILED:", err);
  process.exit(1);
});
