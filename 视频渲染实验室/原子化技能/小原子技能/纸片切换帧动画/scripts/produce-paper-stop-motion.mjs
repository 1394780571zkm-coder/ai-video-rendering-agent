#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const stageProducer = path.join(scriptDir, "produce-paper-stop-motion-stage.mjs");

const MODES = new Set(["simple_state_switch", "full_stage", "chase_stage"]);
const REQUESTED_MODES = new Set(["auto", ...MODES]);
const BOOLEAN_FACTS = [
  "state_change_only",
  "needs_contextual_background",
  "needs_independent_props",
  "needs_foreground_occlusion",
  "needs_multi_actor_blocking",
  "has_actor_entry_exit",
  "has_continuous_fast_chase",
  "needs_long_panorama",
  "needs_run_cycle",
  "requires_audio",
  "requires_nonstandard_canvas",
  "requires_continuous_joint_animation",
];

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function parseArgs(argv) {
  const args = { decision: "", plan: "", planOnly: false, routeOnly: false, resume: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--decision") args.decision = argv[++index] || "";
    else if (token === "--plan") args.plan = argv[++index] || "";
    else if (token === "--resume") args.resume = argv[++index] || "";
    else if (token === "--plan-only") args.planOnly = true;
    else if (token === "--route-only") args.routeOnly = true;
    else fail(`未知参数：${token}`);
  }
  if (!args.decision) fail("缺少 --decision 制作模式路由文件");
  return args;
}

function readJson(filePath) {
  const absolute = path.resolve(filePath);
  if (!fs.existsSync(absolute)) fail(`制作模式路由文件不存在：${absolute}`);
  try {
    return { absolute, value: JSON.parse(fs.readFileSync(absolute, "utf8").replace(/^\uFEFF/, "")) };
  } catch (error) {
    fail(`制作模式路由文件不是有效 JSON：${error.message}`);
  }
}

function expectedMode(facts) {
  if (facts.has_continuous_fast_chase || facts.needs_long_panorama || facts.needs_run_cycle) {
    return "chase_stage";
  }
  const stageComplexity = facts.needs_contextual_background
    || facts.needs_independent_props
    || facts.needs_foreground_occlusion
    || facts.needs_multi_actor_blocking
    || facts.has_actor_entry_exit
    || facts.actor_count > 1;
  if (facts.state_change_only && !stageComplexity) return "simple_state_switch";
  return "full_stage";
}

export function validateRoutingDecision(decision) {
  const errors = [];
  if (!decision || typeof decision !== "object" || Array.isArray(decision)) {
    return { ok: false, errors: ["路由根节点必须是对象"] };
  }
  if (decision.schema_version !== 1) errors.push("schema_version 当前只能是 1");
  if (typeof decision.source_text !== "string" || !decision.source_text.trim()) {
    errors.push("source_text 必须是非空完整文稿");
  }
  if (!REQUESTED_MODES.has(decision.requested_mode)) {
    errors.push("requested_mode 必须是 auto、simple_state_switch、full_stage 或 chase_stage");
  }
  if (!MODES.has(decision.selected_mode)) {
    errors.push("selected_mode 必须是 simple_state_switch、full_stage 或 chase_stage");
  }
  const facts = decision.semantic_facts;
  if (!facts || typeof facts !== "object" || Array.isArray(facts)) {
    errors.push("semantic_facts 必须是对象");
  } else {
    if (!Number.isInteger(facts.scene_count) || facts.scene_count < 1) {
      errors.push("semantic_facts.scene_count 必须是大于等于 1 的整数");
    }
    if (!Number.isInteger(facts.actor_count) || facts.actor_count < 1) {
      errors.push("semantic_facts.actor_count 必须是大于等于 1 的整数");
    }
    for (const key of BOOLEAN_FACTS) {
      if (typeof facts[key] !== "boolean") errors.push(`semantic_facts.${key} 必须是布尔值`);
    }
    const chase = facts.has_continuous_fast_chase || facts.needs_long_panorama || facts.needs_run_cycle;
    const stageComplexity = facts.needs_contextual_background
      || facts.needs_independent_props
      || facts.needs_foreground_occlusion
      || facts.needs_multi_actor_blocking
      || facts.has_actor_entry_exit
      || facts.actor_count > 1;
    if (facts.state_change_only && (chase || stageComplexity)) {
      errors.push("state_change_only 不能与舞台关系或快速追逐事实同时为 true");
    }
    const expected = expectedMode(facts);
    if (decision.requested_mode === "auto" && MODES.has(decision.selected_mode) && decision.selected_mode !== expected) {
      errors.push(`auto 路由应选择 ${expected}，不能选择 ${decision.selected_mode}`);
    }
    if (decision.requested_mode !== "auto" && MODES.has(decision.requested_mode)
      && decision.selected_mode !== decision.requested_mode) {
      errors.push("用户显式指定模式时，selected_mode 必须与 requested_mode 一致");
    }
  }

  if (!Array.isArray(decision.evidence) || decision.evidence.length === 0) {
    errors.push("evidence 必须是非空数组");
  } else if (facts && typeof decision.source_text === "string") {
    const evidencedFacts = new Set();
    for (const [index, item] of decision.evidence.entries()) {
      if (!item || typeof item !== "object") {
        errors.push(`evidence[${index}] 必须是对象`);
        continue;
      }
      if (!(item.fact in facts)) errors.push(`evidence[${index}].fact 不存在于 semantic_facts`);
      else evidencedFacts.add(item.fact);
      if (typeof item.quote !== "string" || !item.quote.trim()) {
        errors.push(`evidence[${index}].quote 必须是非空原文片段`);
      } else if (!decision.source_text.includes(item.quote)) {
        errors.push(`evidence[${index}].quote 不是 source_text 的原文片段`);
      }
      if (typeof item.reason !== "string" || !item.reason.trim()) {
        errors.push(`evidence[${index}].reason 必须说明该原文证明什么`);
      }
    }
    for (const key of BOOLEAN_FACTS) {
      if (facts[key] === true && !evidencedFacts.has(key)) errors.push(`为 true 的事实 ${key} 缺少原文 evidence`);
    }
  }
  if (typeof decision.reason !== "string" || !decision.reason.trim()) errors.push("reason 必须是非空路由理由");

  const unsupported = Boolean(facts && (
    facts.scene_count > 1
    || facts.requires_audio
    || facts.requires_nonstandard_canvas
    || facts.requires_continuous_joint_animation
  ));
  const routeStatus = unsupported || decision.selected_mode !== "full_stage" ? "maintenance" : "ordinary";
  if (decision.route_status !== routeStatus) {
    errors.push(`route_status 应为 ${routeStatus}`);
  }
  return {
    ok: errors.length === 0,
    errors,
    selectedMode: decision.selected_mode,
    routeStatus,
    nextAction: routeStatus === "ordinary"
      ? "运行统一入口并交给完整舞台普通生产"
      : "建立隔离维护实验；不得伪装成普通直跑",
  };
}

export function validatePlanMatchesDecision(decision, plan) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    return { ok: false, error: "舞台计划根节点必须是对象" };
  }
  if (plan.source_text !== decision.source_text) {
    return { ok: false, error: "制作模式路由与舞台计划的 source_text 不一致" };
  }
  return { ok: true, error: "" };
}

function runStageProducer(args, decision) {
  if (!args.plan) fail("full_stage 普通生产缺少 --plan 舞台计划");
  const planPath = path.resolve(args.plan);
  if (!fs.existsSync(planPath)) fail(`舞台计划不存在：${planPath}`);
  let plan;
  try {
    plan = JSON.parse(fs.readFileSync(planPath, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    fail(`舞台计划不是有效 JSON：${error.message}`);
  }
  const match = validatePlanMatchesDecision(decision, plan);
  if (!match.ok) fail(`${match.error}，禁止把一篇文稿的路由套到另一篇文稿`);
  const forwarded = [stageProducer, "--plan", planPath];
  if (args.planOnly) forwarded.push("--plan-only");
  if (args.resume) forwarded.push("--resume", path.resolve(args.resume));
  const result = spawnSync(process.execPath, forwarded, {
    cwd: skillRoot,
    stdio: "inherit",
    windowsHide: true,
  });
  process.exit(result.status ?? 1);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { absolute, value } = readJson(args.decision);
  const report = validateRoutingDecision(value);
  const output = {
    schemaVersion: 1,
    decisionFile: absolute,
    selectedMode: report.selectedMode,
    routeStatus: report.routeStatus,
    nextAction: report.nextAction,
    ok: report.ok,
    errors: report.errors,
  };
  console.log(JSON.stringify(output, null, 2));
  if (!report.ok) process.exit(1);
  if (args.routeOnly) return;
  if (report.routeStatus !== "ordinary") {
    fail(`${report.selectedMode} 当前必须进入隔离维护实验，不能由普通生产入口直接渲染`, 2);
  }
  runStageProducer(args, value);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
