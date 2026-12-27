#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const analyzer = path.join(scriptDir, "analyze-stage-assets.py");
const sourcePlanPath = path.join(skillRoot, "参数模板", "狼来了_小红帽定格舞台计划示例.json");
const sourcePlanDir = path.dirname(sourcePlanPath);
const tempDir = path.join(os.tmpdir(), `paper-stop-motion-stage-gates-${process.pid}`);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function absoluteAsset(value) {
  return path.isAbsolute(value) ? value : path.resolve(sourcePlanDir, value);
}

function absolutizeAssets(plan) {
  for (const scene of plan.scenes || []) {
    scene.master_image = absoluteAsset(scene.master_image);
    const items = [scene.background];
    for (const group of ["rear", "actors", "props", "foreground"]) items.push(...(scene[group] || []));
    for (const item of items) {
      item.image = absoluteAsset(item.image);
      for (const state of item.states || []) state.image = absoluteAsset(state.image);
    }
  }
  return plan;
}

function runCase(name, plan, expectedError) {
  const planPath = path.join(tempDir, `${name}.json`);
  fs.writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
  const result = spawnSync("py", ["-B", analyzer, "--plan", planPath], {
    cwd: skillRoot,
    encoding: "utf8",
    env: { ...process.env, PYTHONUTF8: "1" },
    windowsHide: true,
  });
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    throw new Error(`${name}: 分析器没有返回 JSON\n${result.stdout}\n${result.stderr}`);
  }
  if (!expectedError && (result.status !== 0 || !report.ok)) {
    throw new Error(`${name}: 合法计划被拒绝\n${report.errors.join("\n")}`);
  }
  if (expectedError && (result.status === 0 || !report.errors.some((item) => item.includes(expectedError)))) {
    throw new Error(`${name}: 没有命中预期错误 ${expectedError}\n${report.errors.join("\n")}`);
  }
  process.stdout.write(`PASS ${name}\n`);
}

const base = absolutizeAssets(JSON.parse(fs.readFileSync(sourcePlanPath, "utf8").replace(/^\uFEFF/, "")));
fs.mkdirSync(tempDir, { recursive: true });

try {
  runCase("valid", clone(base), null);

  const badComposition = clone(base);
  badComposition.composition_id = "bad id\"";
  runCase("bad-composition-id", badComposition, "composition_id 必须是 ASCII kebab-case");

  const missingTarget = clone(base);
  delete missingTarget.scenes[0].events[1].target;
  runCase("missing-target", missingTarget, "必须提供非空 target 或 targets");

  const zeroHold = clone(base);
  zeroHold.scenes[0].events[1].hold_frames = 0;
  runCase("zero-hold", zeroHold, "hold_frames 必须是大于等于1的整数");

  const shortReaction = clone(base);
  shortReaction.scenes[0].events.push({
    type: "reaction_turn",
    target: "redhood",
    start_frame: 24,
    duration_frames: 12,
    hold_frames: 6,
    evidence: "小红帽走在森林小路上",
  });
  runCase("short-reaction", shortReaction, "必须至少相隔1帧");

  const overlapIdle = clone(base);
  overlapIdle.scenes[0].events.push({
    type: "idle_rock",
    targets: ["redhood"],
    start_frame: 12,
    duration_frames: 24,
    hold_frames: 6,
    evidence: "小红帽走在森林小路上",
  });
  runCase("overlap-idle", overlapIdle, "同一 idle 通道事件重叠");

  const stateWithoutFlag = clone(base);
  const wolf = stateWithoutFlag.scenes[0].actors.find((item) => item.id === "wolf");
  wolf.states = [
    { id: "neutral", image: wolf.image },
    { id: "alert", image: wolf.image },
  ];
  wolf.initial_state = "neutral";
  stateWithoutFlag.scenes[0].events.push({
    type: "state_switch",
    target: "wolf",
    start_frame: 150,
    duration_frames: 15,
    from_state: "neutral",
    to_state: "alert",
    evidence: "危险",
  });
  runCase("state-switch-without-flag", stateWithoutFlag, "尚未纳入普通生产");

  const brokenStateChain = clone(stateWithoutFlag);
  brokenStateChain.experimental_features = ["state-switch"];
  brokenStateChain.scenes[0].events.push({
    type: "state_switch",
    target: "wolf",
    start_frame: 174,
    duration_frames: 12,
    from_state: "neutral",
    to_state: "alert",
    evidence: "危险",
  });
  runCase("broken-state-chain", brokenStateChain, "state_switch 状态链断裂");

  const overlapCamera = clone(base);
  overlapCamera.scenes[0].events.push({
    type: "camera_reset",
    start_frame: 120,
    duration_frames: 20,
    evidence: "危险正在缩短距离",
  });
  runCase("overlap-camera", overlapCamera, "camera 通道事件重叠");
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
