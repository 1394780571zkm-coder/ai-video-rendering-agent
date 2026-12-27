#!/usr/bin/env node

import { validatePlanMatchesDecision, validateRoutingDecision } from "./produce-paper-stop-motion.mjs";

function base(text = "人物在房间里突然由平静变得惊讶。") {
  return {
    schema_version: 1,
    source_text: text,
    requested_mode: "auto",
    selected_mode: "simple_state_switch",
    route_status: "maintenance",
    semantic_facts: {
      scene_count: 1,
      actor_count: 1,
      state_change_only: true,
      needs_contextual_background: false,
      needs_independent_props: false,
      needs_foreground_occlusion: false,
      needs_multi_actor_blocking: false,
      has_actor_entry_exit: false,
      has_continuous_fast_chase: false,
      needs_long_panorama: false,
      needs_run_cycle: false,
      requires_audio: false,
      requires_nonstandard_canvas: false,
      requires_continuous_joint_animation: false,
    },
    evidence: [
      { fact: "state_change_only", quote: "由平静变得惊讶", reason: "只改变同一人物状态" },
    ],
    reason: "同一场景和同一人物只发生状态变化。",
  };
}

function expect(name, decision, ok, includes = "") {
  const report = validateRoutingDecision(decision);
  if (report.ok !== ok || (includes && !report.errors.some((item) => item.includes(includes)))) {
    throw new Error(`${name} 失败：${JSON.stringify(report, null, 2)}`);
  }
  console.log(`PASS ${name}`);
}

const simple = base();
expect("simple-state-switch", simple, true);

const stage = base("几个人围在公园桌边讨论，一位朋友从画外走进来。桌沿遮住他们的腿。 ");
Object.assign(stage, {
  selected_mode: "full_stage",
  route_status: "ordinary",
  reason: "人物、桌子、入场和前景遮挡共同构成完整舞台。",
  evidence: [
    { fact: "needs_contextual_background", quote: "公园", reason: "地点决定独立背景" },
    { fact: "needs_independent_props", quote: "桌边", reason: "桌子需要独立道具层" },
    { fact: "needs_foreground_occlusion", quote: "桌沿遮住他们的腿", reason: "存在明确前景遮挡" },
    { fact: "needs_multi_actor_blocking", quote: "几个人围在", reason: "多人物需要统一站位" },
    { fact: "has_actor_entry_exit", quote: "从画外走进来", reason: "存在画外入场" },
  ],
});
Object.assign(stage.semantic_facts, {
  actor_count: 4,
  state_change_only: false,
  needs_contextual_background: true,
  needs_independent_props: true,
  needs_foreground_occlusion: true,
  needs_multi_actor_blocking: true,
  has_actor_entry_exit: true,
});
expect("full-stage", stage, true);

const chase = base("小红帽转身狂奔，大灰狼沿着长长的森林小路追赶她。 ");
Object.assign(chase, {
  selected_mode: "chase_stage",
  route_status: "maintenance",
  reason: "连续快速追逐需要跑步循环和长卷背景。",
  evidence: [
    { fact: "needs_contextual_background", quote: "森林小路", reason: "地点决定背景" },
    { fact: "needs_multi_actor_blocking", quote: "大灰狼", reason: "两名角色存在追逐关系" },
    { fact: "has_continuous_fast_chase", quote: "狂奔", reason: "明确快速连续动作" },
    { fact: "needs_long_panorama", quote: "长长的森林小路", reason: "需要长距离横向移动" },
    { fact: "needs_run_cycle", quote: "追赶她", reason: "追逐需要循环跑姿" },
  ],
});
Object.assign(chase.semantic_facts, {
  actor_count: 2,
  state_change_only: false,
  needs_contextual_background: true,
  needs_multi_actor_blocking: true,
  has_continuous_fast_chase: true,
  needs_long_panorama: true,
  needs_run_cycle: true,
});
expect("chase-stage", chase, true);

const wrong = structuredClone(stage);
wrong.selected_mode = "simple_state_switch";
wrong.route_status = "maintenance";
expect("wrong-auto-route", wrong, false, "auto 路由应选择 full_stage");

const missingEvidence = structuredClone(stage);
missingEvidence.evidence = missingEvidence.evidence.filter((item) => item.fact !== "has_actor_entry_exit");
expect("missing-evidence", missingEvidence, false, "has_actor_entry_exit 缺少原文 evidence");

const matchingPlan = validatePlanMatchesDecision(stage, { source_text: stage.source_text });
if (!matchingPlan.ok) throw new Error(`matching-plan 失败：${matchingPlan.error}`);
console.log("PASS matching-plan");

const mismatchingPlan = validatePlanMatchesDecision(stage, { source_text: "另一篇文稿" });
if (mismatchingPlan.ok || !mismatchingPlan.error.includes("source_text 不一致")) {
  throw new Error(`mismatching-plan 失败：${JSON.stringify(mismatchingPlan)}`);
}
console.log("PASS mismatching-plan");
