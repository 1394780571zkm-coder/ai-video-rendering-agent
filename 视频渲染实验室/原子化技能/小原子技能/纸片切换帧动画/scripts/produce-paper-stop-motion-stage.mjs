#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditAuthoredEvents } from "./lib/semantic-cue-router.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const masterProject = path.join(skillRoot, "复现代码", "HyperFrames");
const experimentsRoot = path.join(skillRoot, "实验文件夹");
const analyzerPath = path.join(scriptDir, "analyze-stage-assets.py");

function fail(message) {
  throw new Error(message);
}

function parseArgs(argv) {
  const result = { plan: null, planOnly: false, resume: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--plan") result.plan = argv[++index];
    else if (arg === "--plan-only") result.planOnly = true;
    else if (arg === "--resume") result.resume = argv[++index];
    else fail(`未知参数：${arg}`);
  }
  if (!result.plan) {
    fail('缺少 --plan。示例：node scripts/produce-paper-stop-motion-stage.mjs --plan "参数模板/狼来了_小红帽定格舞台计划示例.json"');
  }
  return result;
}

function safeName(value, fallback = "定格纸片舞台") {
  const cleaned = String(value || fallback)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 54);
  return cleaned || fallback;
}

function safeId(value) {
  const cleaned = safeName(value, "asset").replace(/[^a-zA-Z0-9_-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return cleaned || "asset";
}

function timestamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function commandName(base) {
  return process.platform === "win32" ? `${base}.cmd` : base;
}

function run(command, args, cwd) {
  let executable = command;
  let finalArgs = args;
  if (process.platform === "win32" && ["npm.cmd", "npx.cmd"].includes(command)) {
    const cliName = command === "npm.cmd" ? "npm-cli.js" : "npx-cli.js";
    executable = process.execPath;
    finalArgs = [path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", cliName), ...args];
  }
  const result = spawnSync(executable, finalArgs, {
    cwd,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) fail(`${command} ${args.join(" ")} 失败，退出码 ${result.status}`);
  return result.stdout || "";
}

function readJson(filePath) {
  const text = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(text);
}

function resolvePlanPath(planValue) {
  return path.resolve(process.cwd(), planValue);
}

function resolveAsset(planPath, value) {
  return path.isAbsolute(value) ? path.normalize(value) : path.resolve(path.dirname(planPath), value);
}

function analyze(planPath) {
  const result = spawnSync("py", [analyzerPath, "--plan", planPath], {
    cwd: skillRoot,
    encoding: "utf8",
    env: { ...process.env, PYTHONUTF8: "1" },
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) fail(`同源拆层检查失败：\n${result.stdout || ""}`);
  return JSON.parse(result.stdout);
}

function assertInsideExperiments(candidate) {
  const resolved = path.resolve(candidate);
  const relative = path.relative(experimentsRoot, resolved);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    fail(`--resume 必须指向实验文件夹内的具体实验：${resolved}`);
  }
  return resolved;
}

function copyMaster(destinationProject) {
  if (!fs.existsSync(path.join(masterProject, "hyperframes.json"))) fail(`母项目不存在：${masterProject}`);
  fs.mkdirSync(path.dirname(destinationProject), { recursive: true });
  fs.cpSync(masterProject, destinationProject, {
    recursive: true,
    filter(source) {
      const relative = path.relative(masterProject, source).replaceAll("\\", "/");
      const base = path.basename(source);
      if (["node_modules", "renders", "snapshots", "outputs", ".hyperframes", ".media"].includes(base)) return false;
      if (relative === "验收记录.md") return false;
      if (relative === "assets/stage-demo" || relative.startsWith("assets/stage-demo/")) return false;
      if (relative === "assets/images" || relative.startsWith("assets/images/")) return false;
      return true;
    },
  });
}

function eventToRuntime(event) {
  const keyMap = {
    start_frame: "startFrame",
    duration_frames: "durationFrames",
    hold_frames: "holdFrames",
    target_offset: "targetOffset",
    from_state: "fromState",
    to_state: "toState",
  };
  return Object.fromEntries(Object.entries(event).map(([key, value]) => [keyMap[key] || key, value]));
}

function copyFileRegistered(source, destination) {
  if (!fs.existsSync(source)) fail(`资产不存在：${source}`);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
}

function buildRuntimePlan(projectDir, planPath, plan, report) {
  if (!Array.isArray(plan.scenes) || plan.scenes.length !== 1) {
    fail("当前一个生产计划必须且只能包含一个完整舞台场景；多情境文稿请先拆成多个计划分别生产。")
  }
  const scene = plan.scenes[0];
  const reportScene = report.scenes[0];
  const assetMeta = reportScene.assets;
  const generatedRoot = path.join(projectDir, "assets", "stage-generated");
  if (fs.existsSync(generatedRoot)) fs.rmSync(generatedRoot, { recursive: true, force: true });
  fs.mkdirSync(generatedRoot, { recursive: true });

  const masterSource = resolveAsset(planPath, scene.master_image);
  const masterExt = path.extname(masterSource).toLowerCase() || ".png";
  copyFileRegistered(masterSource, path.join(generatedRoot, "source", `master-scene${masterExt}`));

  function prepareItem(item, group) {
    const meta = assetMeta[item.id];
    if (!meta) fail(`${scene.id}/${item.id} 缺少分析元数据`);
    const source = resolveAsset(planPath, item.image);
    const extension = path.extname(source).toLowerCase() || ".png";
    const fileName = `${safeId(item.id)}${extension}`;
    const relative = `./assets/stage-generated/${group}/${fileName}`;
    copyFileRegistered(source, path.join(projectDir, relative.replace(/^\.\//, "")));
    const states = (item.states || []).map((state) => {
      const stateSource = resolveAsset(planPath, state.image);
      const stateExt = path.extname(stateSource).toLowerCase() || ".png";
      const stateName = `${safeId(item.id)}--${safeId(state.id)}${stateExt}`;
      const stateRelative = `./assets/stage-generated/states/${stateName}`;
      copyFileRegistered(stateSource, path.join(projectDir, stateRelative.replace(/^\.\//, "")));
      return { id: state.id, label: state.label || `${item.label}-${state.id}`, src: stateRelative };
    });
    return {
      id: item.id,
      label: item.label || item.id,
      role: item.role || group,
      z: Number(item.z || 0),
      ...(item.occludes ? { occludes: item.occludes } : {}),
      src: relative,
      bbox: meta.bbox_norm,
      pivot: meta.pivot_norm,
      ...(states.length ? { states, initialState: item.initial_state || states[0].id } : {}),
    };
  }

  const background = prepareItem(scene.background, "background");
  const runtimeScene = {
    id: scene.id,
    masterId: scene.master_id,
    durationFrames: Number(scene.duration_frames),
    background,
    rear: (scene.rear || []).map((item) => prepareItem(item, "rear")),
    actors: (scene.actors || []).map((item) => prepareItem(item, "actors")),
    props: (scene.props || []).map((item) => prepareItem(item, "props")),
    foreground: (scene.foreground || []).map((item) => prepareItem(item, "foreground")),
    events: (scene.events || []).map(eventToRuntime),
  };

  return {
    schemaVersion: 1,
    compositionId: plan.composition_id || "paper-stop-motion-stage",
    name: plan.name || "定格纸片舞台",
    sourceText: plan.source_text || "",
    canvas: plan.canvas || { width: 1920, height: 1080, fps: 30 },
    audio: plan.audio || { enabled: false },
    paperSequencePath: "./assets/paper-sequence/paper",
    scenes: [runtimeScene],
  };
}

function writeProjectConfig(projectDir, planPath, plan, runtimePlan, semanticAudit, report) {
  const paramsDir = path.join(projectDir, "params");
  fs.mkdirSync(paramsDir, { recursive: true });
  fs.copyFileSync(planPath, path.join(paramsDir, "source-stage-plan.json"));
  fs.writeFileSync(path.join(paramsDir, "stage-asset-metadata.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  const planSource = `(() => {\n  "use strict";\n  window.PAPER_STAGE_PLAN = Object.freeze(${JSON.stringify(runtimePlan, null, 2)});\n})();\n`;
  fs.writeFileSync(path.join(paramsDir, "stage-plan.js"), planSource, "utf8");
  fs.writeFileSync(path.join(paramsDir, "semantic-route-report.json"), `${JSON.stringify(semanticAudit, null, 2)}\n`, "utf8");

  const duration = runtimePlan.scenes[0].durationFrames / runtimePlan.canvas.fps;
  const indexPath = path.join(projectDir, "index.html");
  const indexSource = fs.readFileSync(indexPath, "utf8")
    .replaceAll('data-composition-id="paper-stop-motion-stage"', `data-composition-id="${runtimePlan.compositionId}"`)
    .replaceAll('data-duration="6.4"', `data-duration="${duration}"`);
  fs.writeFileSync(indexPath, indexSource, "utf8");

  const entities = [
    ...runtimePlan.scenes[0].rear,
    ...runtimePlan.scenes[0].actors,
    ...runtimePlan.scenes[0].props,
    ...runtimePlan.scenes[0].foreground,
  ];
  const motion = {
    duration,
    maxStaticSec: 1,
    assertions: [
      { kind: "appearsBy", selector: "#stage-background", bySec: 0.05 },
      ...entities.map((item) => ({ kind: "appearsBy", selector: `#entity-${item.id}`, bySec: 0.05 })),
    ],
  };
  fs.writeFileSync(path.join(projectDir, "index.motion.json"), `${JSON.stringify(motion, null, 2)}\n`, "utf8");

  const shotPlan = {
    name: runtimePlan.name,
    compositionId: runtimePlan.compositionId,
    canvas: { ...runtimePlan.canvas, durationFrames: runtimePlan.scenes[0].durationFrames },
    masterId: runtimePlan.scenes[0].masterId,
    sourceText: runtimePlan.sourceText,
    layerOrder: [runtimePlan.scenes[0].background, ...entities]
      .sort((a, b) => a.z - b.z)
      .map((item) => ({ id: item.id, z: item.z, label: item.label })),
    events: runtimePlan.scenes[0].events,
    semanticAudit: { cueCount: semanticAudit.cues.length, warningCount: semanticAudit.warnings.length },
  };
  fs.writeFileSync(path.join(projectDir, "shot-plan.json"), `${JSON.stringify(shotPlan, null, 2)}\n`, "utf8");

  const meta = {
    id: runtimePlan.compositionId,
    name: runtimePlan.name,
    description: "由定格纸片舞台唯一生产入口生成的同源拆层项目",
  };
  fs.writeFileSync(path.join(projectDir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`, "utf8");

  const layerLines = shotPlan.layerOrder.map((item) => `- z=${item.z} · ${item.id} · ${item.label}`).join("\n");
  const brief = `# BRIEF\n\n## 文稿\n\n${runtimePlan.sourceText}\n\n## 同源身份\n\n- master_id: \`${runtimePlan.scenes[0].masterId}\`\n- 所有注册图必须保持同一画布坐标。\n\n## 层级\n\n${layerLines}\n\n## 动画\n\n- 人物和道具按计划事件使用确定性定格帧。\n- 运镜只操作 stage-world；屏幕特效不继承运镜。\n- 每个事件均须有 source_text 原文 evidence；语义特效还必须与证据含义相符。\n\n## 声音\n\n- audio.enabled: ${Boolean(runtimePlan.audio?.enabled)}\n- 当前版本固定为静音；任何有声计划都会在生产前被拒绝。\n`;
  fs.writeFileSync(path.join(projectDir, "BRIEF.md"), brief, "utf8");
  fs.writeFileSync(path.join(projectDir, "验收记录.md"), "# 派生项目验收\n\n由生产脚本创建；以本项目 check、snapshots、outputs 和 media-verification.json 为准。\n", "utf8");
}

function cliVersion(projectDir) {
  const pkg = readJson(path.join(projectDir, "package.json"));
  const joined = Object.values(pkg.scripts || {}).join(" ");
  return joined.match(/hyperframes@(\d+\.\d+\.\d+)/)?.[1] || "latest";
}

function registerExperiment(finalDir, plan, mode) {
  const indexPath = path.join(experimentsRoot, "实验索引.md");
  const relative = path.relative(skillRoot, finalDir).replaceAll("\\", "/");
  const entry = `\n- ${new Date().toISOString().slice(0, 10)} | ${plan.name || "定格纸片舞台"} | ${mode} | \`${relative}\`\n`;
  fs.appendFileSync(indexPath, entry, "utf8");
}

function rationalToNumber(value) {
  const [numerator, denominator] = String(value || "0/1").split("/").map(Number);
  return denominator ? numerator / denominator : 0;
}

function sha256(filePath) {
  const hash = createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex").toUpperCase();
}

function verifyRenderedMedia(projectDir, videoPath, runtimePlan) {
  const probeText = run(
    "ffprobe",
    [
      "-v", "error",
      "-show_entries",
      "format=duration,size:stream=index,codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,nb_frames,pix_fmt,color_space,color_range",
      "-of", "json",
      videoPath,
    ],
    projectDir,
  );
  const probe = JSON.parse(probeText);
  const videoStreams = (probe.streams || []).filter((stream) => stream.codec_type === "video");
  const audioStreams = (probe.streams || []).filter((stream) => stream.codec_type === "audio");
  const stream = videoStreams[0] || {};
  const actualFps = rationalToNumber(stream.avg_frame_rate || stream.r_frame_rate);
  const actualFrames = Number(stream.nb_frames || 0);
  const actualDuration = Number(probe.format?.duration || 0);
  const expected = {
    width: Number(runtimePlan.canvas.width),
    height: Number(runtimePlan.canvas.height),
    fps: Number(runtimePlan.canvas.fps),
    durationFrames: Number(runtimePlan.scenes[0].durationFrames),
    durationSeconds: Number(runtimePlan.scenes[0].durationFrames) / Number(runtimePlan.canvas.fps),
    videoStreamCount: 1,
    audioStreamCount: 0,
  };
  const actual = {
    width: Number(stream.width || 0),
    height: Number(stream.height || 0),
    fps: actualFps,
    durationFrames: actualFrames,
    durationSeconds: actualDuration,
    videoStreamCount: videoStreams.length,
    audioStreamCount: audioStreams.length,
    codec: stream.codec_name || null,
    pixelFormat: stream.pix_fmt || null,
    colorSpace: stream.color_space || null,
    colorRange: stream.color_range || null,
    fileSizeBytes: Number(probe.format?.size || fs.statSync(videoPath).size),
    sha256: sha256(videoPath),
  };
  const errors = [];
  if (actual.videoStreamCount !== expected.videoStreamCount) errors.push(`视频流应为1，实际为${actual.videoStreamCount}`);
  if (actual.audioStreamCount !== expected.audioStreamCount) errors.push(`音频流应为0，实际为${actual.audioStreamCount}`);
  if (actual.width !== expected.width || actual.height !== expected.height) {
    errors.push(`画布应为${expected.width}x${expected.height}，实际为${actual.width}x${actual.height}`);
  }
  if (Math.abs(actual.fps - expected.fps) > 0.001) errors.push(`帧率应为${expected.fps}，实际为${actual.fps}`);
  if (actual.durationFrames !== expected.durationFrames) {
    errors.push(`帧数应为${expected.durationFrames}，实际为${actual.durationFrames}`);
  }
  if (Math.abs(actual.durationSeconds - expected.durationSeconds) > (1 / expected.fps + 0.01)) {
    errors.push(`时长应为${expected.durationSeconds}秒，实际为${actual.durationSeconds}秒`);
  }
  if (actual.codec !== "h264") errors.push(`视频编码应为h264，实际为${actual.codec || "缺失"}`);

  const report = {
    schemaVersion: 1,
    checkedFile: path.relative(projectDir, videoPath).replaceAll("\\", "/"),
    expected,
    actual,
    pass: errors.length === 0,
    errors,
    rawProbe: probe,
  };
  const reportPath = path.join(projectDir, "outputs", "media-verification.json");
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  if (errors.length) fail(`最终 MP4 媒体流验收失败：\n- ${errors.join("\n- ")}`);
  return report;
}

function renderFinalReviewFrames(projectDir, videoPath, durationFrames) {
  const lastFrame = Math.max(0, Number(durationFrames) - 1);
  const frameNumbers = [...new Set([
    0,
    Math.min(1, lastFrame),
    Math.min(6, lastFrame),
    Math.round(lastFrame * 0.2),
    Math.round(lastFrame * 0.5),
    Math.round(lastFrame * 0.75),
    lastFrame,
  ])];
  const reviewDir = path.join(projectDir, "renders", "验收", "最终MP4关键帧");
  fs.rmSync(reviewDir, { recursive: true, force: true });
  fs.mkdirSync(reviewDir, { recursive: true });
  const selectFilter = `select=${frameNumbers.map((frame) => `eq(n\\,${frame})`).join("+")}`;
  run(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-i", videoPath, "-vf", selectFilter, "-vsync", "0", path.join(reviewDir, "frame-%02d.png")],
    projectDir,
  );
  const contactPath = path.join(reviewDir, "最终MP4关键帧接触表.jpg");
  const contactFilter = `${selectFilter},scale=640:-1,tile=4x2:padding=12:margin=12:color=0x202020`;
  run(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-i", videoPath, "-vf", contactFilter, "-frames:v", "1", "-q:v", "2", contactPath],
    projectDir,
  );
  const manifest = {
    source: path.relative(projectDir, videoPath).replaceAll("\\", "/"),
    sourceFrameNumbers: frameNumbers,
    extractedFiles: frameNumbers.map((frame, index) => ({
      sourceFrame: frame,
      file: `frame-${String(index + 1).padStart(2, "0")}.png`,
    })),
    contactSheet: path.basename(contactPath),
  };
  fs.writeFileSync(path.join(reviewDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return { reviewDir, contactPath, frameNumbers };
}

function appendCompletedAcceptance(projectDir, videoName, verification, review) {
  const report = verification.actual;
  const body = `\n## 最终 MP4 自动验收\n\n- 结果：通过\n- 成片：\`outputs/${videoName}\`\n- 规格：${report.width}x${report.height} · ${report.fps}fps · ${report.durationFrames}帧 · ${report.durationSeconds}秒\n- 媒体流：${report.videoStreamCount}条视频 · ${report.audioStreamCount}条音频\n- SHA-256：\`${report.sha256}\`\n- 机器报告：\`outputs/media-verification.json\`\n- 最终 MP4 提帧：\`renders/验收/最终MP4关键帧\`（源帧 ${review.frameNumbers.join(", ")}）\n- 接触表：\`renders/验收/最终MP4关键帧/最终MP4关键帧接触表.jpg\`\n`;
  fs.appendFileSync(path.join(projectDir, "验收记录.md"), body, "utf8");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const planPath = resolvePlanPath(args.plan);
  if (!fs.existsSync(planPath)) fail(`生产计划不存在：${planPath}`);
  const plan = readJson(planPath);
  const report = analyze(planPath);
  const sceneEvents = plan.scenes?.flatMap((scene) => scene.events || []) || [];
  const semanticAudit = auditAuthoredEvents(plan.source_text, sceneEvents);
  if (semanticAudit.errors.length) fail(`语义证据检查失败：\n- ${semanticAudit.errors.join("\n- ")}`);

  fs.mkdirSync(experimentsRoot, { recursive: true });
  const outputName = safeName(plan.name || plan.composition_id);
  let creatingDir;
  let finalDir;
  if (args.resume) {
    creatingDir = assertInsideExperiments(args.resume);
    if (!fs.existsSync(path.join(creatingDir, "hyperframes.json"))) fail(`续跑目录不是有效项目：${creatingDir}`);
    finalDir = path.join(path.dirname(creatingDir), path.basename(creatingDir).replace(/^\.creating-/, ""));
  } else {
    const baseName = `实验_${timestamp()}_${outputName}`;
    creatingDir = path.join(experimentsRoot, `.creating-${baseName}`);
    finalDir = path.join(experimentsRoot, baseName);
    if (fs.existsSync(creatingDir) || fs.existsSync(finalDir)) fail(`实验目录已存在：${baseName}`);
    copyMaster(creatingDir);
  }

  try {
    const runtimePlan = buildRuntimePlan(creatingDir, planPath, plan, report);
    writeProjectConfig(creatingDir, planPath, plan, runtimePlan, semanticAudit, report);
    run(commandName("npm"), ["run", "check"], creatingDir);

    if (!args.planOnly) {
      const version = cliVersion(creatingDir);
      const duration = runtimePlan.scenes[0].durationFrames / runtimePlan.canvas.fps;
      const times = [0, duration * 0.2, duration * 0.5, duration * 0.75, Math.max(0, duration - 0.1)]
        .map((value) => Number(value.toFixed(3))).join(",");
      run(commandName("npx"), ["--yes", `hyperframes@${version}`, "snapshot", `--at=${times}`, "--no-end", "--describe=false", "--output=snapshots/production-review"], creatingDir);
      const videoName = `${outputName}.mp4`;
      run(commandName("npx"), ["--yes", `hyperframes@${version}`, "render", "--quality=high", "--strict", "--skill=motion-graphics", `--output=outputs/${videoName}`], creatingDir);
      const videoPath = path.join(creatingDir, "outputs", videoName);
      const verification = verifyRenderedMedia(creatingDir, videoPath, runtimePlan);
      const review = renderFinalReviewFrames(creatingDir, videoPath, runtimePlan.scenes[0].durationFrames);
      appendCompletedAcceptance(creatingDir, videoName, verification, review);
    }

    if (fs.existsSync(finalDir)) fail(`完成目录已存在，不能覆盖：${finalDir}`);
    fs.renameSync(creatingDir, finalDir);
    registerExperiment(finalDir, plan, args.planOnly ? "计划检查" : "完整生产");
    console.log(`\n生产完成：${finalDir}`);
    if (!args.planOnly) console.log(`成片：${path.join(finalDir, "outputs", `${outputName}.mp4`)}`);
  } catch (error) {
    console.error(`\n生产中断，保留续跑目录：${creatingDir}`);
    console.error(`续跑命令：node scripts/produce-paper-stop-motion-stage.mjs --plan "${planPath}" --resume "${creatingDir}"${args.planOnly ? " --plan-only" : ""}`);
    throw error;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
