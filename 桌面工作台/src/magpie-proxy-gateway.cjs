"use strict";

/**
 * Built-in Magpie-architecture Membership Reverse-Proxy & Quota Pool Gateway.
 *
 * Adapts core reverse-proxy & protocol-translation techniques from yetone/magpie:
 * - Multi-plan membership pooling & automatic failover (order / rotate / smart)
 * - OpenAI Responses API <-> OpenAI Chat Completions & Anthropic Messages translation
 * - Codex custom free-form tools (apply_patch / exec) & namespace flattening
 * - Codex WebSocket upgrade 426 -> stateless HTTP /v1/responses negotiation
 * - Mid-batch tool-run repair (joinToolRuns / pairToolItems for Doubao Ark, GLM, Kimi)
 * - Moonshot/Kimi strict JSON-Schema enum/$ref typing & locked temperature removal
 * - Zhipu/GLM Coding Plan HTTP-200 refusal envelope unwrapping (ZhipuEnveloped)
 * - MiniMax Coding Plan (sk-cp-...) Anthropic & inline <think> reasoning preservation
 * - Structured output (text.format json_schema) enforcement & clean JSON extraction
 * - Volcengine Ark (Doubao Seedream) & external Magpie gateway discovery/bridging
 */

const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MAGPIE_AUTO_MODEL_ID = "magpie-auto";
const DEFAULT_EXTERNAL_MAGPIE_URL = "http://127.0.0.1:3425/v1";
const DEFAULT_KEEPALIVE_INTERVAL_MS = 15_000;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 15 * 60_000;
const ACCOUNT_COOLDOWN_MS = 45_000;

const MAGPIE_ROUTING_STRATEGIES = Object.freeze([
  {
    id: "order",
    label: "主备顺序兜底（推荐）",
    description: "优先消耗排在前面的会员额度；遇到额度用尽（429/402）或服务异常时自动无缝切换到下一个会员",
  },
  {
    id: "rotate",
    label: "多会员轮询均摊",
    description: "按请求轮次交替调用所有已启用会员，分摊高频视频渲染的并发与窗口限流压力",
  },
  {
    id: "smart",
    label: "健康与低延迟优先",
    description: "自动避开近期触发限流的账号，优先调度当前响应最快、成功率最高的会员渠道",
  },
]);

const MAGPIE_REASONING_EFFORTS = Object.freeze([
  { id: "low", description: "轻量思考，响应更快" },
  { id: "medium", description: "均衡思考与速度" },
  { id: "high", description: "深度推理，适合复杂视频动画与代码任务" },
  { id: "xhigh", description: "极限思考深度" },
]);

const MAGPIE_PLAN_PRESETS = Object.freeze({
  doubao_coding: Object.freeze({
    id: "doubao_coding",
    vendor: "doubao",
    label: "豆包 · 火山方舟 Coding Plan 会员",
    shortLabel: "豆包 Coding 会员",
    badge: "豆包会员",
    defaultProtocol: "chat",
    responsesUrl: "https://ark.cn-beijing.volces.com/api/coding/v3",
    chatUrl: "https://ark.cn-beijing.volces.com/api/coding/v3",
    anthropicUrl: "https://ark.cn-beijing.volces.com/api/coding",
    imageBaseUrl: "",
    imageProviderKind: "",
    imageModels: [],
    contextWindow: 262_144,
    defaultModel: "ark-code-latest",
    models: Object.freeze([
      "ark-code-latest",
      "doubao-seed-evolving",
      "doubao-seed-2.1-pro",
      "doubao-seed-2.1-lite",
      "doubao-seed-2.0-mini",
      "glm-5.4",
      "glm-5.3-flash",
      "deepseek-v4.1-flash-1214",
      "deepseek-v4-pro",
      "kimi-k3.1-pro",
      "kimi-k2.8-preview",
    ]),
    keyPlaceholder: "填入火山方舟 Coding Plan 专属 API Key",
    keyHintUrl: "https://ark.volcengine.com/region:cn-beijing/apikey",
    tip: "走火山方舟 /api/coding/v3 会员专属端点，仅扣减豆包 Coding Plan 套餐额度，不走按量计费。",
  }),
  doubao_agent: Object.freeze({
    id: "doubao_agent",
    vendor: "doubao",
    label: "豆包 · 火山方舟 Agent Plan 全能会员（含生图）",
    shortLabel: "豆包 Agent 会员",
    badge: "豆包全能",
    defaultProtocol: "chat",
    responsesUrl: "https://ark.cn-beijing.volces.com/api/plan/v3",
    chatUrl: "https://ark.cn-beijing.volces.com/api/plan/v3",
    anthropicUrl: "https://ark.cn-beijing.volces.com/api/plan",
    imageBaseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3",
    imageProviderKind: "doubao",
    imageModels: Object.freeze([
      "doubao-seedream-5.5",
      "doubao-seedream-5-0-pro",
      "doubao-seedream-5.0-flash",
    ]),
    contextWindow: 262_144,
    defaultModel: "ark-code-latest",
    models: Object.freeze([
      "ark-code-latest",
      "doubao-seed-evolving",
      "doubao-seed-2.1-pro",
      "doubao-seed-2.1-lite",
      "doubao-seed-2.0-mini",
      "minimax-m4",
      "glm-5.4",
      "kimi-k3.1-pro",
      "deepseek-v4.1-flash-1214",
      "deepseek-v4-pro",
    ]),
    keyPlaceholder: "填入火山方舟 Agent Plan 套餐专属 Key",
    keyHintUrl: "https://ark.volcengine.com/region:cn-beijing/apikey",
    tip: "走火山方舟 /api/plan/v3 Agent 套餐端点，同时包含豆包语言模型与 Seedream 高清生图会员额度。",
  }),
  kimi_code_cn: Object.freeze({
    id: "kimi_code_cn",
    vendor: "kimi",
    label: "Kimi 会员 · Kimi Code 编程套餐（国内站）",
    shortLabel: "Kimi 会员",
    badge: "Kimi会员",
    defaultProtocol: "chat",
    responsesUrl: "",
    chatUrl: "https://api.kimi.com/coding/v1",
    anthropicUrl: "https://api.kimi.com/coding",
    imageBaseUrl: "",
    imageProviderKind: "",
    imageModels: [],
    contextWindow: 262_144,
    defaultModel: "kimi-for-coding",
    models: Object.freeze([
      "kimi-for-coding",
      "kimi-k3.1-pro",
      "kimi-k3",
      "kimi-k2.8-preview",
      "kimi-k2.5",
      "k3-256k",
    ]),
    keyPlaceholder: "填入 kimi.com/code/console 会员专属 Key",
    keyHintUrl: "https://www.kimi.com/code/console",
    tip: "反代转换 Kimi Code 会员端点（api.kimi.com/coding），自动修复 Moonshot JSON Schema 校验与采样参数限制。",
  }),
  kimi_code_global: Object.freeze({
    id: "kimi_code_global",
    vendor: "kimi",
    label: "Kimi 会员 · Kimi Code（国际站 kimi.ai）",
    shortLabel: "Kimi 国际会员",
    badge: "Kimi国际",
    defaultProtocol: "chat",
    responsesUrl: "",
    chatUrl: "https://api.kimi.ai/coding/v1",
    anthropicUrl: "https://api.kimi.ai/coding",
    imageBaseUrl: "",
    imageProviderKind: "",
    imageModels: [],
    contextWindow: 262_144,
    defaultModel: "kimi-for-coding",
    models: Object.freeze([
      "kimi-for-coding",
      "kimi-k3.1-pro",
      "kimi-k3",
      "kimi-k2.8-preview",
      "kimi-k2.5",
    ]),
    keyPlaceholder: "填入 kimi.ai/code/console 会员专属 Key",
    keyHintUrl: "https://www.kimi.ai/code/console",
    tip: "反代转换 Kimi 国际站会员端点（api.kimi.ai/coding）。",
  }),
  glm_coding_cn: Object.freeze({
    id: "glm_coding_cn",
    vendor: "glm",
    label: "智谱 GLM · Coding Plan 编程会员（国内站）",
    shortLabel: "GLM 编程会员",
    badge: "GLM会员",
    defaultProtocol: "chat",
    responsesUrl: "https://open.bigmodel.cn/api/v1",
    chatUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    anthropicUrl: "https://open.bigmodel.cn/api/anthropic",
    imageBaseUrl: "",
    imageProviderKind: "",
    imageModels: [],
    contextWindow: 200_000,
    defaultModel: "glm-5.4",
    models: Object.freeze([
      "glm-5.4",
      "glm-5.3",
      "glm-5.3-flash",
      "glm-5.2",
      "glm-5.1",
      "glm-4.7",
    ]),
    keyPlaceholder: "填入智谱 BigModel Coding Plan 会员 Key",
    keyHintUrl: "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys",
    tip: "直连智谱 /api/coding/paas/v4 会员专属池并解包智谱 200 错误信封，避免误扣按量余额。",
  }),
  glm_coding_global: Object.freeze({
    id: "glm_coding_global",
    vendor: "glm",
    label: "智谱 Z.ai · GLM Coding Plan（国际站）",
    shortLabel: "Z.ai GLM 会员",
    badge: "Z.ai会员",
    defaultProtocol: "chat",
    responsesUrl: "https://api.z.ai/api/v1",
    chatUrl: "https://api.z.ai/api/coding/paas/v4",
    anthropicUrl: "https://api.z.ai/api/anthropic",
    imageBaseUrl: "",
    imageProviderKind: "",
    imageModels: [],
    contextWindow: 200_000,
    defaultModel: "glm-5.4",
    models: Object.freeze([
      "glm-5.4",
      "glm-5.3",
      "glm-5.3-flash",
      "glm-5.2",
    ]),
    keyPlaceholder: "填入 Z.ai Coding Plan 会员 Key",
    keyHintUrl: "https://z.ai/manage-apikey/apikey-list",
    tip: "直连国际站 api.z.ai/api/coding/paas/v4 会员套餐端点。",
  }),
  minimax_coding_cn: Object.freeze({
    id: "minimax_coding_cn",
    vendor: "minimax",
    label: "MiniMax 会员 · Coding Plan 套餐（国内站）",
    shortLabel: "MiniMax 会员",
    badge: "MiniMax会员",
    defaultProtocol: "auto",
    responsesUrl: "https://api.minimaxi.com/v1",
    chatUrl: "https://api.minimaxi.com/v1",
    anthropicUrl: "https://api.minimaxi.com/anthropic",
    imageBaseUrl: "https://api.minimaxi.com/v1",
    imageProviderKind: "minimax",
    imageModels: Object.freeze([
      "MiniMax-H3-Image",
      "MiniMax-H3-Image-Highspeed",
    ]),
    contextWindow: 524_288,
    defaultModel: "MiniMax-M4",
    models: Object.freeze([
      "MiniMax-M4",
      "MiniMax-M4-Highspeed",
      "MiniMax-M3.1-Flash",
      "MiniMax-M3",
    ]),
    keyPlaceholder: "填入 MiniMax Coding Plan 会员密钥（如 sk-cp-... 或 sk-api-...）",
    keyHintUrl: "https://platform.minimaxi.com/user-center/basic-information/interface-key",
    tip: "自动识别 sk-cp- 编程套餐密钥并走 Anthropic / Chat 双栈反代与 <think> 思维链保持。",
  }),
  minimax_coding_global: Object.freeze({
    id: "minimax_coding_global",
    vendor: "minimax",
    label: "MiniMax 会员 · Coding Plan（国际站 minimax.io）",
    shortLabel: "MiniMax 国际会员",
    badge: "MiniMax国际",
    defaultProtocol: "auto",
    responsesUrl: "https://api.minimax.io/v1",
    chatUrl: "https://api.minimax.io/v1",
    anthropicUrl: "https://api.minimax.io/anthropic",
    imageBaseUrl: "https://api.minimax.io/v1",
    imageProviderKind: "minimax",
    imageModels: Object.freeze([
      "MiniMax-H3-Image",
      "MiniMax-H3-Image-Highspeed",
    ]),
    contextWindow: 524_288,
    defaultModel: "MiniMax-M4",
    models: Object.freeze([
      "MiniMax-M4",
      "MiniMax-M4-Highspeed",
      "MiniMax-M3.1-Flash",
      "MiniMax-M3",
    ]),
    keyPlaceholder: "填入 platform.minimax.io 会员套餐密钥",
    keyHintUrl: "https://platform.minimax.io/user-center/basic-information/interface-key",
    tip: "适配国际站 api.minimax.io 编程会员与 H3 生图能力。",
  }),
  bailian_plan: Object.freeze({
    id: "bailian_plan",
    vendor: "bailian",
    label: "阿里云百炼 / 通义千问 · Token Plan 会员",
    shortLabel: "百炼会员",
    badge: "百炼会员",
    defaultProtocol: "chat",
    responsesUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    chatUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    anthropicUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic",
    imageBaseUrl: "",
    imageProviderKind: "",
    imageModels: [],
    contextWindow: 262_144,
    defaultModel: "qwen4-max",
    models: Object.freeze([
      "qwen4-max",
      "auto",
      "qwen3.8-max",
      "qwen3.8-flash",
      "qwen3.7-max",
      "deepseek-v4-pro",
      "deepseek-v4.1-flash",
      "glm-5.4",
    ]),
    keyPlaceholder: "填入百炼 Token Plan 专属密钥（sk-sp-...）",
    keyHintUrl: "https://bailian.console.aliyun.com/cn-beijing/subscription/token-plan/personal",
    tip: "走阿里云百炼 token-plan 会员专属主机，支持 Qwen / DeepSeek / GLM 多模型包月额度。",
  }),
  tencent_plan: Object.freeze({
    id: "tencent_plan",
    vendor: "tencent",
    label: "腾讯云 TokenHub · Token Plan 会员",
    shortLabel: "腾讯云会员",
    badge: "腾讯会员",
    defaultProtocol: "chat",
    responsesUrl: "https://tokenhub.tencentmaas.com/plan/v3",
    chatUrl: "https://tokenhub.tencentmaas.com/plan/v3",
    anthropicUrl: "https://tokenhub.tencentmaas.com/plan/anthropic",
    imageBaseUrl: "",
    imageProviderKind: "",
    imageModels: [],
    contextWindow: 262_144,
    defaultModel: "tc-code-latest",
    models: Object.freeze([
      "tc-code-latest",
      "hy4",
      "hy4-flash",
      "glm-5.4",
      "kimi-k3.1-pro",
      "deepseek-v4-pro",
      "minimax-m3.1-flash",
    ]),
    keyPlaceholder: "填入腾讯云 Token Plan 套餐密钥（sk-tp-...）",
    keyHintUrl: "https://console.cloud.tencent.com/tokenhub/tokenplan",
    tip: "走腾讯云 /plan/v3 套餐端点，聚合混元、GLM、Kimi、DeepSeek 会员额度。",
  }),
  stepfun_plan: Object.freeze({
    id: "stepfun_plan",
    vendor: "stepfun",
    label: "阶跃星辰 · Step Plan 会员",
    shortLabel: "阶跃会员",
    badge: "阶跃会员",
    defaultProtocol: "chat",
    responsesUrl: "",
    chatUrl: "https://api.stepfun.com/step_plan/v1",
    anthropicUrl: "https://api.stepfun.com/step_plan",
    imageBaseUrl: "",
    imageProviderKind: "",
    imageModels: [],
    contextWindow: 262_144,
    defaultModel: "step-3",
    models: Object.freeze([
      "step-3",
      "step-2-16k",
      "step-r1-v-mini",
    ]),
    keyPlaceholder: "填入阶跃星辰 Step Plan 会员密钥",
    keyHintUrl: "https://platform.stepfun.com/interface-key",
    tip: "走阶跃星辰 /step_plan/v1 会员端点反代为 OpenAI Responses 协议。",
  }),
  gemini_api: Object.freeze({
    id: "gemini_api", vendor: "google", label: "Google Gemini API（独立计费）",
    shortLabel: "Gemini API", badge: "Gemini", defaultProtocol: "chat",
    chatUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-flash-latest",
    models: Object.freeze(["gemini-flash-latest", "gemini-3.8-flash"]),
    keyPlaceholder: "粘贴 Google AI Studio 的 API 密钥",
    keyHintUrl: "https://aistudio.google.com/apikey",
    tip: "Gemini API 使用单独的额度，不能直接使用网页版会员登录。",
  }),
  external_magpie: Object.freeze({
    id: "external_magpie",
    vendor: "magpie",
    label: "本机 / 远程 Magpie 原生网关（127.0.0.1:3425）",
    shortLabel: "Magpie 网关",
    badge: "Magpie直连",
    defaultProtocol: "responses",
    responsesUrl: DEFAULT_EXTERNAL_MAGPIE_URL,
    chatUrl: DEFAULT_EXTERNAL_MAGPIE_URL,
    anthropicUrl: "http://127.0.0.1:3425",
    imageBaseUrl: DEFAULT_EXTERNAL_MAGPIE_URL,
    imageProviderKind: "custom",
    imageModels: [],
    contextWindow: 262_144,
    defaultModel: "",
    models: Object.freeze([]),
    keyPlaceholder: "默认填 magpie（或局域网共享网关命名 Key）",
    keyHintUrl: "https://github.com/yetone/magpie",
    tip: "直接桥接本机或局域网运行的 yetone/magpie 客户端，复用其中登录的 Claude Pro/Max、Copilot、Gemini、ChatGPT 与路由组（group/...）。",
  }),
});

const DOUBAO_RATIO_2K_SIZES = Object.freeze({
  "1:1": "2048x2048",
  "4:3": "2304x1728",
  "3:4": "1728x2304",
  "16:9": "2848x1600",
  "9:16": "1600x2848",
  "3:2": "2496x1664",
  "2:3": "1664x2496",
  "21:9": "3136x1344",
});

function trimStr(value) {
  return String(value ?? "").trim();
}

function makeId(prefix = "") {
  return `${prefix}${crypto.randomBytes(9).toString("hex")}`;
}

function hostOfUrl(rawUrl) {
  try {
    return new URL(trimStr(rawUrl)).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function stripTrailingSlash(rawUrl) {
  return trimStr(rawUrl).replace(/\/+$/u, "");
}

function getMagpiePlanPreset(presetId) {
  const key = trimStr(presetId).toLowerCase();
  return MAGPIE_PLAN_PRESETS[key] || MAGPIE_PLAN_PRESETS.doubao_coding;
}

function resolveAccountProtocol(account) {
  const preset = getMagpiePlanPreset(account?.preset);
  const explicit = trimStr(account?.protocol).toLowerCase();
  if (["chat", "anthropic", "responses"].includes(explicit)) {
    return explicit;
  }
  if (preset.id === "external_magpie") {
    return "responses";
  }
  if (preset.vendor === "minimax") {
    const key = trimStr(account?.apiKey);
    if (/^sk-cp-/i.test(key)) return "anthropic";
    return "chat";
  }
  if (["chat", "anthropic", "responses"].includes(preset.defaultProtocol)) {
    return preset.defaultProtocol;
  }
  return preset.chatUrl ? "chat" : preset.anthropicUrl ? "anthropic" : "responses";
}

function resolveAccountBaseUrl(account, protocol = "") {
  const preset = getMagpiePlanPreset(account?.preset);
  const proto = protocol || resolveAccountProtocol(account);
  const customUrl = stripTrailingSlash(account?.baseUrl);
  if (customUrl) return customUrl;
  if (proto === "anthropic") {
    return stripTrailingSlash(preset.anthropicUrl || preset.chatUrl || preset.responsesUrl);
  }
  if (proto === "responses") {
    return stripTrailingSlash(preset.responsesUrl || preset.chatUrl);
  }
  return stripTrailingSlash(preset.chatUrl || preset.responsesUrl || preset.anthropicUrl);
}

// ============================================================================
// 1. Magpie Quirks & Sanitization Helpers
// ============================================================================

/**
 * Removes Codex's `"encrypted": true` markers from tool schemas when translating
 * to third-party upstreams (Magpie responses.go `unsealed`).
 */
function unsealSchema(schema) {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) return schema.map(unsealSchema);
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "encrypted" && typeof v === "boolean") continue;
    out[k] = unsealSchema(v);
  }
  return out;
}

function inferJsonValueType(value) {
  if (value === null) return "null";
  if (typeof value === "string") return "string";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  if (Array.isArray(value)) return "array";
  if (typeof value === "object") return "object";
  return "";
}

function inferSchemaKeywordType(node) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return "";
  const has = (...keys) => keys.some((k) => Object.prototype.hasOwnProperty.call(node, k));
  if (has("properties", "required", "additionalProperties", "patternProperties", "minProperties", "maxProperties")) {
    return "object";
  }
  if (has("items", "prefixItems", "minItems", "maxItems", "uniqueItems", "contains")) {
    return "array";
  }
  if (has("minLength", "maxLength", "pattern", "format")) {
    return "string";
  }
  if (has("minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf")) {
    return "number";
  }
  return "";
}

function inferEnumType(values) {
  if (!Array.isArray(values) || !values.length) return null;
  let hasNull = false;
  let baseType = "";
  for (const v of values) {
    if (v === null) {
      hasNull = true;
      continue;
    }
    const vt = inferJsonValueType(v);
    if (!vt || vt === "array" || vt === "object") return null;
    if (!baseType || baseType === vt) {
      baseType = vt;
    } else if ((baseType === "integer" && vt === "number") || (baseType === "number" && vt === "integer")) {
      baseType = "number";
    } else {
      return null;
    }
  }
  if (!baseType) return null;
  return hasNull ? [baseType, "null"] : baseType;
}

/**
 * Fixes Moonshot/Kimi strict JSON-Schema validation (Magpie `kimi_schema.go`):
 * ensures untyped `enum`/`const` nodes and `$defs`/`definitions` targets have an explicit `type`.
 */
function fixKimiJsonSchema(schema, isRoot = true) {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) return schema.map((item) => fixKimiJsonSchema(item, false));
  const clone = { ...schema };

  if (clone.type === undefined && !clone.anyOf && !clone.$ref) {
    const kwType = inferSchemaKeywordType(clone);
    if (kwType === "object" || kwType === "array") {
      clone.type = kwType;
    } else if (Array.isArray(clone.enum)) {
      const et = inferEnumType(clone.enum);
      if (et) clone.type = et;
    } else if (Object.prototype.hasOwnProperty.call(clone, "const")) {
      const ct = inferEnumType([clone.const]);
      if (ct) clone.type = ct;
    } else if (!isRoot && (clone.oneOf || clone.allOf)) {
      const branchTypes = new Set();
      for (const branch of [...(clone.oneOf || []), ...(clone.allOf || [])]) {
        const bt = branch?.type || inferSchemaKeywordType(branch);
        if (typeof bt === "string" && bt) branchTypes.add(bt);
        else if (Array.isArray(bt)) bt.forEach((x) => branchTypes.add(x));
      }
      if (branchTypes.has("integer") && branchTypes.has("number")) branchTypes.delete("integer");
      if (branchTypes.size === 1) clone.type = [...branchTypes][0];
      else if (branchTypes.size > 1) clone.type = [...branchTypes];
    }
  }

  for (const mapKey of ["properties", "$defs", "definitions", "patternProperties", "dependentSchemas"]) {
    if (clone[mapKey] && typeof clone[mapKey] === "object" && !Array.isArray(clone[mapKey])) {
      const nextMap = {};
      for (const [k, v] of Object.entries(clone[mapKey])) {
        nextMap[k] = fixKimiJsonSchema(v, false);
      }
      clone[mapKey] = nextMap;
    }
  }
  for (const subKey of ["items", "additionalProperties", "not", "if", "then", "else", "contains", "propertyNames"]) {
    if (clone[subKey] && typeof clone[subKey] === "object") {
      clone[subKey] = fixKimiJsonSchema(clone[subKey], false);
    }
  }
  for (const arrKey of ["allOf", "anyOf", "oneOf", "prefixItems"]) {
    if (Array.isArray(clone[arrKey])) {
      clone[arrKey] = clone[arrKey].map((entry) => fixKimiJsonSchema(entry, false));
    }
  }
  return clone;
}

function isKimiHostOrVendor(host, vendor) {
  if (vendor === "kimi") return true;
  return ["api.moonshot.ai", "api.moonshot.cn", "api.kimi.com", "api.kimi.ai"].includes(host);
}

function isArkHostOrVendor(host, vendor) {
  if (vendor === "doubao") return true;
  return host.startsWith("ark.") && (host.endsWith(".volces.com") || host.endsWith(".bytepluses.com"));
}

function isZhipuHostOrVendor(host, vendor) {
  if (vendor === "glm") return true;
  return host === "open.bigmodel.cn" || host === "api.z.ai" || host.endsWith(".bigmodel.cn");
}

function isMinimaxHostOrVendor(host, vendor) {
  if (vendor === "minimax") return true;
  return host.endsWith("minimax.io") || host.endsWith("minimaxi.com") || host.endsWith("minimax.cn");
}

/**
 * Magpie `kimiLockedSamplingModel`: Kimi Code's `kimi-for-coding*`, `k3*`, and `kimi-k2.5+`
 * reject custom temperature / top_p values (including on Volcengine Ark Coding Plan).
 */
function isKimiLockedSamplingModel(modelId) {
  let m = trimStr(modelId).toLowerCase();
  const slashIdx = m.lastIndexOf("/");
  if (slashIdx >= 0) m = m.slice(slashIdx + 1);
  if (m.startsWith("kimi-for-coding")) return true;
  let rest = "";
  if (m.startsWith("kimi-k")) rest = m.slice("kimi-k".length);
  else if (m.startsWith("k")) rest = m.slice(1);
  else return false;
  const match = rest.match(/^(\d+)(.*)$/u);
  if (!match) return false;
  const major = Number(match[1]);
  const tail = match[2] || "";
  if (major >= 3) return true;
  if (major !== 2) return false;
  if (!tail.startsWith(".") && !tail.startsWith("d")) return false;
  const minorMatch = tail.slice(1).match(/^(\d+)/u);
  return minorMatch ? Number(minorMatch[1]) >= 5 : false;
}

/**
 * Magpie `zhipu_envelope.go`: Zhipu / BigModel / Z.ai sometimes return HTTP 200
 * with `{"code":1000,"msg":"身份验证失败。","success":false}`.
 */
function unwrapZhipuRefusalEnvelope(parsedJson) {
  if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) return null;
  if (parsedJson.success !== false) return null;
  const rawCode = parsedJson.code;
  const code = Number(rawCode) || 0;
  const msg = trimStr(parsedJson.msg || parsedJson.message);
  if (!code && !msg) return null;
  let status = 502;
  if (code >= 1000 && code <= 1005) status = 401;
  else if (code === 1113 || (code >= 1302 && code <= 1399)) status = 429;
  else if (code === 1220) status = 403;
  else if ((code >= 1210 && code <= 1229) || code === 1261 || code === 1301) status = 400;
  return {
    status,
    code: code ? String(code) : "zhipu_error",
    message: msg || "智谱 GLM 接口返回拒绝响应",
  };
}

const CUSTOM_TOOL_INPUT_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    input: {
      type: "string",
      description: "The tool's free-form input, the whole of it, exactly as it is to be run.",
    },
  },
  required: ["input"],
  additionalProperties: false,
});

function buildCustomToolDescription(tool) {
  let desc = trimStr(tool?.description);
  if (desc) desc += "\n\n";
  desc += "Put the tool's whole free-form input, as it is to be run, in the `input` string; it is passed on as written, so it is not itself JSON.";
  if (tool?.format?.type === "grammar" && trimStr(tool.format.definition)) {
    const syntax = trimStr(tool.format.syntax) || "the";
    desc += `\n\nThe input follows this ${syntax} grammar:\n${trimStr(tool.format.definition)}`;
  }
  return desc;
}

function extractCustomToolInput(rawArgs) {
  const text = String(rawArgs ?? "");
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && typeof parsed.input === "string") {
      return parsed.input;
    }
    if (typeof parsed === "string") return parsed;
    if (parsed && typeof parsed === "object") {
      const values = Object.values(parsed);
      if (values.length === 1 && typeof values[0] === "string") return values[0];
    }
  } catch {}
  return text;
}

function stripThinkingTags(text) {
  const source = String(text ?? "");
  const thoughts = [];
  const cleaned = source.replace(/<think>([\s\S]*?)<\/think>/giu, (_m, inner) => {
    if (trimStr(inner)) thoughts.push(trimStr(inner));
    return "";
  });
  return {
    text: cleaned.replace(/^\s+/, ""),
    thinking: thoughts.join("\n\n"),
  };
}

/**
 * Ensures structured output tasks (`outputSchema` / `text.format` json_schema) receive clean JSON
 * even if a third-party model wraps its reply in ```json ... ``` fences or leading commentary.
 */
function cleanStructuredJsonText(rawText) {
  const stripped = stripThinkingTags(rawText).text.trim();
  if (!stripped) return stripped;
  try {
    JSON.parse(stripped);
    return stripped;
  } catch {}

  const fenceMatch = stripped.match(/```(?:json)?\s*([\s\S]*?)```/iu);
  if (fenceMatch && fenceMatch[1]) {
    const inner = fenceMatch[1].trim();
    try {
      JSON.parse(inner);
      return inner;
    } catch {}
  }

  const firstObj = stripped.indexOf("{");
  const firstArr = stripped.indexOf("[");
  let start = -1;
  if (firstObj >= 0 && firstArr >= 0) start = Math.min(firstObj, firstArr);
  else start = Math.max(firstObj, firstArr);
  if (start >= 0) {
    const openChar = stripped[start];
    const closeChar = openChar === "{" ? "}" : "]";
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < stripped.length; i += 1) {
      const ch = stripped[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === "\"") inStr = false;
        continue;
      }
      if (ch === "\"") inStr = true;
      else if (ch === openChar) depth += 1;
      else if (ch === closeChar) {
        depth -= 1;
        if (depth === 0) {
          const candidate = stripped.slice(start, i + 1);
          try {
            JSON.parse(candidate);
            return candidate;
          } catch {}
          break;
        }
      }
    }
  }
  return stripped;
}

// ============================================================================
// 2. OpenAI Responses API Request Parser & Tool-Run Mender
// ============================================================================

function mendInputItems(items) {
  if (!Array.isArray(items) || !items.length) return [];
  const isCall = (it) => ["function_call", "custom_tool_call", "tool_search_call"].includes(it?.type) && trimStr(it?.call_id);
  const isOutput = (it) => ["function_call_output", "custom_tool_call_output", "tool_search_output"].includes(it?.type);

  // 1) Convert call-less outputs into user messages (Magpie `orphanedToolOutputs`)
  const step1 = items.map((it) => {
    if (isOutput(it) && !trimStr(it?.call_id)) {
      const outText = typeof it.output === "string" ? it.output : JSON.stringify(it.output ?? "");
      return {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: outText }],
      };
    }
    return it;
  });

  // 2) Reorder items inserted inside an open batch of tool calls & outputs (Magpie `joinToolRuns`)
  const futureOutputs = new Set();
  const answeredLater = new Array(step1.length).fill(false);
  for (let i = step1.length - 1; i >= 0; i -= 1) {
    const it = step1[i];
    if (isOutput(it) && trimStr(it.call_id)) {
      futureOutputs.add(trimStr(it.call_id));
    } else if (isCall(it)) {
      answeredLater[i] = futureOutputs.has(trimStr(it.call_id));
    }
  }

  const ordered = [];
  const held = [];
  const openCalls = new Set();
  let answering = false;

  for (let i = 0; i < step1.length; i += 1) {
    const it = step1[i];
    if (isOutput(it) && openCalls.has(trimStr(it.call_id))) {
      openCalls.delete(trimStr(it.call_id));
      answering = true;
      ordered.push(it);
      if (openCalls.size === 0) {
        ordered.push(...held.splice(0, held.length));
        answering = false;
      }
      continue;
    }
    if (isCall(it)) {
      if (answeredLater[i]) {
        openCalls.add(trimStr(it.call_id));
      }
      ordered.push(it);
      continue;
    }
    if (openCalls.size > 0 && (answering || it?.type !== "reasoning")) {
      held.push(it);
      continue;
    }
    ordered.push(it);
  }
  ordered.push(...held);

  // 3) Synthesize missing output for any unanswered tool call (Magpie `pairToolItems`)
  const answeredIds = new Set(
    ordered.filter((it) => isOutput(it) && trimStr(it.call_id)).map((it) => trimStr(it.call_id)),
  );
  const paired = [];
  for (const it of ordered) {
    paired.push(it);
    if (isCall(it) && !answeredIds.has(trimStr(it.call_id))) {
      const outType = it.type === "custom_tool_call"
        ? "custom_tool_call_output"
        : it.type === "tool_search_call"
          ? "tool_search_output"
          : "function_call_output";
      paired.push({
        type: outType,
        call_id: trimStr(it.call_id),
        ...(outType === "tool_search_output" ? { tools: [] } : { output: "[Tool call interrupted without output]" }),
      });
      answeredIds.add(trimStr(it.call_id));
    }
  }
  return paired;
}

function parseContentParts(rawContent) {
  if (typeof rawContent === "string") {
    return rawContent ? [{ kind: "text", text: rawContent }] : [];
  }
  if (!Array.isArray(rawContent)) return [];
  const parts = [];
  for (const entry of rawContent) {
    if (!entry || typeof entry !== "object") continue;
    const t = trimStr(entry.type);
    if (["input_text", "output_text", "text"].includes(t) || (!t && typeof entry.text === "string")) {
      if (entry.text) parts.push({ kind: "text", text: String(entry.text) });
    } else if (t === "input_image" || t === "image_url") {
      const url = typeof entry.image_url === "string"
        ? entry.image_url
        : trimStr(entry.image_url?.url || entry.url);
      if (url) parts.push({ kind: "image", url, detail: trimStr(entry.detail) || "auto" });
    } else if (t === "input_file") {
      const label = trimStr(entry.filename) || "attached-file";
      parts.push({ kind: "text", text: `[Attached file: ${label}]` });
    }
  }
  return parts;
}

function parseToolOutputPayload(rawOutput) {
  if (typeof rawOutput === "string") {
    return { text: rawOutput, images: [] };
  }
  if (Array.isArray(rawOutput)) {
    const texts = [];
    const images = [];
    for (const part of parseContentParts(rawOutput)) {
      if (part.kind === "text") texts.push(part.text);
      else if (part.kind === "image") images.push(part);
    }
    return { text: texts.join("\n"), images };
  }
  if (rawOutput === null || rawOutput === undefined) {
    return { text: "", images: [] };
  }
  return { text: JSON.stringify(rawOutput), images: [] };
}

function flatNamespaceName(ns, name) {
  return ns ? `${ns}__${name}` : name;
}

function parseResponsesRequest(body = {}) {
  const instructions = trimStr(body.instructions);
  const systemChunks = instructions ? [instructions] : [];
  let effort = trimStr(body.reasoning?.effort).toLowerCase();
  const format = body.text?.format && typeof body.text.format === "object" ? body.text.format : null;
  const discoveredTools = [];
  const turns = [];

  let replied = false;
  const rawInput = body.input;
  if (typeof rawInput === "string") {
    if (rawInput) turns.push({ role: "user", parts: [{ kind: "text", text: rawInput }] });
  } else if (Array.isArray(rawInput)) {
    const items = mendInputItems(rawInput);
    for (const it of items) {
      if (!it || typeof it !== "object") continue;
      if (
        it.role === "assistant"
        || String(it.type || "").endsWith("_call")
        || it.type === "reasoning"
      ) {
        replied = true;
      }

      if (it.type === "configuration_update") {
        if (it.reasoning?.effort) effort = trimStr(it.reasoning.effort).toLowerCase();
        continue;
      }
      if (it.type === "input_file") {
        const name = trimStr(it.filename) || "document";
        turns.push({ role: "user", parts: [{ kind: "text", text: `[Attached file: ${name}]` }] });
        continue;
      }
      if (it.type === "agent_message") {
        const parts = parseContentParts(it.content);
        if (parts.length) turns.push({ role: "user", parts });
        continue;
      }
      if (it.type === "message" || (!it.type && it.role)) {
        const parts = parseContentParts(it.content);
        if (it.role === "system" || it.role === "developer") {
          const textOnly = parts.filter((p) => p.kind === "text").map((p) => p.text).join("\n\n").trim();
          if (!textOnly) continue;
          if (!replied) {
            systemChunks.push(textOnly);
          } else {
            turns.push({
              role: "user",
              parts: [{ kind: "text", text: `<system-reminder>\n${textOnly}\n</system-reminder>` }],
            });
          }
          continue;
        }
        const role = it.role === "assistant" ? "assistant" : "user";
        if (parts.length) turns.push({ role, parts });
        continue;
      }
      if (it.type === "reasoning") {
        const texts = [];
        if (Array.isArray(it.content)) {
          for (const c of it.content) {
            if (c?.text) texts.push(String(c.text));
          }
        }
        if (!texts.length && Array.isArray(it.summary)) {
          for (const s of it.summary) {
            if (s?.text) texts.push(String(s.text));
          }
        }
        if (texts.length) {
          turns.push({ role: "assistant", parts: [{ kind: "thinking", text: texts.join("\n") }] });
        }
        continue;
      }
      if (it.type === "function_call") {
        const name = flatNamespaceName(trimStr(it.namespace), trimStr(it.name));
        const rawArgs = typeof it.arguments === "string"
          ? it.arguments
          : JSON.stringify(it.arguments ?? {});
        turns.push({
          role: "assistant",
          parts: [{ kind: "tool_call", id: trimStr(it.call_id) || makeId("call_"), name, args: rawArgs || "{}" }],
        });
        continue;
      }
      if (it.type === "custom_tool_call") {
        const name = flatNamespaceName(trimStr(it.namespace), trimStr(it.name));
        const wrappedArgs = JSON.stringify({ input: String(it.input ?? "") });
        turns.push({
          role: "assistant",
          parts: [{ kind: "tool_call", id: trimStr(it.call_id) || makeId("call_"), name, args: wrappedArgs }],
        });
        continue;
      }
      if (it.type === "tool_search_call") {
        const rawArgs = typeof it.arguments === "string"
          ? it.arguments
          : JSON.stringify(it.arguments ?? {});
        turns.push({
          role: "assistant",
          parts: [{ kind: "tool_call", id: trimStr(it.call_id) || makeId("call_"), name: "tool_search", args: rawArgs || "{}" }],
        });
        continue;
      }
      if (it.type === "tool_search_output") {
        const foundList = Array.isArray(it.tools) ? it.tools : [];
        discoveredTools.push(...foundList);
        const foundNames = [];
        for (const t of foundList) {
          if (t?.type === "function" || t?.type === "custom") foundNames.push(t.name);
          else if (t?.type === "namespace" && Array.isArray(t.tools)) {
            for (const nt of t.tools) {
              if (nt?.type === "function" || nt?.type === "custom") {
                foundNames.push(flatNamespaceName(t.name, nt.name));
              }
            }
          }
        }
        const summaryText = foundNames.length
          ? `These tools are now available to call: ${foundNames.join(", ")}`
          : "No tools matched the search.";
        turns.push({
          role: "tool",
          parts: [{ kind: "tool_result", callId: trimStr(it.call_id), text: summaryText, images: [] }],
        });
        continue;
      }
      if (it.type === "function_call_output" || it.type === "custom_tool_call_output") {
        const parsedOut = parseToolOutputPayload(it.output);
        turns.push({
          role: "tool",
          parts: [{ kind: "tool_result", callId: trimStr(it.call_id), text: parsedOut.text, images: parsedOut.images }],
        });
      }
    }
  }

  // Flatten & register tools (including custom free-form tools & namespaces)
  const tools = [];
  const toolMeta = new Map();
  const seenTools = new Set();
  const registerTool = (name, description, schema, meta = {}) => {
    if (!name || seenTools.has(name)) return;
    seenTools.add(name);
    tools.push({
      name,
      description: trimStr(description),
      schema: unsealSchema(schema || { type: "object", properties: {} }),
      strict: Boolean(meta.strict),
    });
    toolMeta.set(name, meta);
  };

  for (const t of [...(Array.isArray(body.tools) ? body.tools : []), ...discoveredTools]) {
    if (!t || typeof t !== "object") continue;
    if (t.type === "function") {
      registerTool(t.name, t.description, t.parameters, {
        name: t.name,
        strict: Boolean(t.strict),
      });
    } else if (t.type === "custom") {
      registerTool(t.name, buildCustomToolDescription(t), CUSTOM_TOOL_INPUT_SCHEMA, {
        name: t.name,
        custom: true,
      });
    } else if (t.type === "namespace" && Array.isArray(t.tools)) {
      for (const nt of t.tools) {
        const flat = flatNamespaceName(t.name, nt.name);
        if (nt.type === "function") {
          registerTool(flat, nt.description, nt.parameters, {
            namespace: t.name,
            name: nt.name,
            strict: Boolean(nt.strict),
          });
        } else if (nt.type === "custom") {
          registerTool(flat, buildCustomToolDescription(nt), CUSTOM_TOOL_INPUT_SCHEMA, {
            namespace: t.name,
            name: nt.name,
            custom: true,
          });
        }
      }
    } else if (t.type === "tool_search" && t.execution === "client") {
      registerTool("tool_search", t.description, t.parameters, {
        name: "tool_search",
        search: true,
      });
    }
  }

  let toolChoice = "auto";
  if (typeof body.tool_choice === "string") {
    toolChoice = body.tool_choice;
  } else if (body.tool_choice && typeof body.tool_choice === "object") {
    if (body.tool_choice.type === "function" && body.tool_choice.name) {
      toolChoice = { type: "function", name: body.tool_choice.name };
    } else if (body.tool_choice.type === "allowed_tools" && body.tool_choice.mode) {
      toolChoice = body.tool_choice.mode;
    }
  }

  // Augment system prompt when structured JSON schema is requested
  if (format && (format.type === "json_schema" || format.type === "json_object")) {
    const schemaHint = format.schema
      ? `\n\n[CRITICAL OUTPUT FORMAT] You MUST respond ONLY with a valid raw JSON object conforming strictly to this JSON Schema (no Markdown code fences, no backticks, no extra prose):\n${JSON.stringify(unsealSchema(format.schema))}`
      : "\n\n[CRITICAL OUTPUT FORMAT] You MUST respond ONLY with a valid raw JSON object (no Markdown code fences, no extra prose).";
    systemChunks.push(schemaHint.trim());
  }

  return {
    requestedModel: trimStr(body.model),
    system: systemChunks.filter(Boolean).join("\n\n"),
    turns,
    tools,
    toolMeta,
    toolChoice,
    parallelToolCalls: body.parallel_tool_calls !== false,
    maxOutputTokens: Number(body.max_output_tokens) > 0 ? Number(body.max_output_tokens) : 0,
    temperature: typeof body.temperature === "number" ? body.temperature : undefined,
    topP: typeof body.top_p === "number" ? body.top_p : undefined,
    stream: Boolean(body.stream),
    effort,
    format,
  };
}

// ============================================================================
// 3. Responses API SSE Stream & JSON Encoder (Back to Codex)
// ============================================================================

function buildToolOutputItem(call, toolMeta, itemId = "") {
  const meta = toolMeta.get(call.name) || {};
  const resolvedCallId = call.id || makeId("call_");
  if (meta.search) {
    return {
      id: itemId || makeId("ts_"),
      type: "tool_search_call",
      status: "completed",
      call_id: resolvedCallId,
      execution: "client",
      arguments: (() => {
        try {
          return JSON.parse(call.args || "{}");
        } catch {
          return {};
        }
      })(),
    };
  }
  if (meta.custom) {
    return {
      id: itemId || makeId("ctc_"),
      type: "custom_tool_call",
      status: "completed",
      call_id: resolvedCallId,
      name: meta.name || call.name,
      ...(meta.namespace ? { namespace: meta.namespace } : {}),
      input: extractCustomToolInput(call.args),
    };
  }
  return {
    id: itemId || makeId("fc_"),
    type: "function_call",
    status: "completed",
    call_id: resolvedCallId,
    name: meta.name || call.name,
    ...(meta.namespace ? { namespace: meta.namespace } : {}),
    arguments: trimStr(call.args) || "{}",
  };
}

function formatResponsesUsage(usage = {}) {
  const inputTokens = Math.max(0, Number(usage.inputTokens) || 0);
  const outputTokens = Math.max(0, Number(usage.outputTokens) || 0);
  const cachedTokens = Math.max(0, Number(usage.cachedTokens) || 0);
  const reasoningTokens = Math.max(0, Number(usage.reasoningTokens) || 0);
  return {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    total_tokens: inputTokens + outputTokens,
    input_tokens_details: {
      cached_tokens: cachedTokens,
    },
    output_tokens_details: {
      reasoning_tokens: reasoningTokens,
    },
  };
}

function buildResponsesResultObject({ responseId, model, status = "completed", output = [], usage = {}, error = null, incompleteReason = "" }) {
  return {
    id: responseId || makeId("resp_"),
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status,
    model,
    output,
    usage: formatResponsesUsage(usage),
    incomplete_details: incompleteReason ? { reason: incompleteReason } : null,
    parallel_tool_calls: true,
    tool_choice: "auto",
    tools: [],
    error,
  };
}

class ResponsesSseWriter {
  constructor(res, { model, toolMeta, format }) {
    this.res = res;
    this.model = model;
    this.toolMeta = toolMeta || new Map();
    this.format = format || null;
    this.responseId = makeId("resp_");
    this.createdAt = Math.floor(Date.now() / 1000);
    this.seq = 0;
    this.started = false;
    this.closed = false;
    this.outputIndex = -1;
    this.outputItems = [];
    this.activeItem = null;
    this.keepaliveTimer = null;
  }

  hasStarted() {
    return this.started;
  }

  writeSseEvent(type, payload) {
    if (this.closed || this.res.writableEnded) return;
    const frame = {
      type,
      sequence_number: this.seq,
      ...payload,
    };
    this.seq += 1;
    this.res.write(`event: ${type}\ndata: ${JSON.stringify(frame)}\n\n`);
  }

  ensureHeadersAndStart() {
    if (this.started) return;
    this.started = true;
    if (!this.res.headersSent) {
      this.res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
    }
    const initial = this.snapshot("in_progress");
    this.writeSseEvent("response.created", { response: initial });
    this.writeSseEvent("response.in_progress", { response: initial });
    this.keepaliveTimer = setInterval(() => {
      if (!this.closed && !this.res.writableEnded) {
        this.writeSseEvent("response.in_progress", { response: this.snapshot("in_progress") });
      }
    }, DEFAULT_KEEPALIVE_INTERVAL_MS);
    this.keepaliveTimer.unref?.();
  }

  snapshot(status, extra = {}) {
    return {
      id: this.responseId,
      object: "response",
      created_at: this.createdAt,
      status,
      model: this.model,
      output: this.outputItems,
      parallel_tool_calls: true,
      tool_choice: "auto",
      tools: [],
      ...extra,
    };
  }

  closeActiveItem() {
    if (!this.activeItem) return;
    const cur = this.activeItem;
    this.activeItem = null;

    if (cur.kind === "thinking") {
      this.writeSseEvent("response.reasoning_summary_text.done", {
        item_id: cur.itemId,
        output_index: cur.index,
        summary_index: 0,
        text: cur.text,
      });
      const part = { type: "summary_text", text: cur.text };
      this.writeSseEvent("response.reasoning_summary_part.done", {
        item_id: cur.itemId,
        output_index: cur.index,
        summary_index: 0,
        part,
      });
      const doneItem = {
        id: cur.itemId,
        type: "reasoning",
        status: "completed",
        summary: [part],
      };
      this.writeSseEvent("response.output_item.done", {
        output_index: cur.index,
        item: doneItem,
      });
      this.outputItems.push(doneItem);
      return;
    }

    if (cur.kind === "text") {
      const finalText = this.format && (this.format.type === "json_schema" || this.format.type === "json_object")
        ? cleanStructuredJsonText(cur.text)
        : cur.text;
      if (cur.bufferedForSchema && finalText) {
        this.writeSseEvent("response.output_text.delta", {
          item_id: cur.itemId,
          output_index: cur.index,
          content_index: 0,
          delta: finalText,
          logprobs: [],
        });
      }
      this.writeSseEvent("response.output_text.done", {
        item_id: cur.itemId,
        output_index: cur.index,
        content_index: 0,
        text: finalText,
        logprobs: [],
      });
      const part = { type: "output_text", text: finalText, annotations: [], logprobs: [] };
      this.writeSseEvent("response.content_part.done", {
        item_id: cur.itemId,
        output_index: cur.index,
        content_index: 0,
        part,
      });
      const doneItem = {
        id: cur.itemId,
        type: "message",
        role: "assistant",
        status: "completed",
        content: [part],
      };
      this.writeSseEvent("response.output_item.done", {
        output_index: cur.index,
        item: doneItem,
      });
      this.outputItems.push(doneItem);
      return;
    }

    if (cur.kind === "tool_call") {
      const doneItem = buildToolOutputItem(
        { id: cur.callId, name: cur.name, args: cur.args },
        this.toolMeta,
        cur.itemId,
      );
      if (doneItem.type === "custom_tool_call") {
        if (doneItem.input) {
          this.writeSseEvent("response.custom_tool_call_input.delta", {
            item_id: cur.itemId,
            output_index: cur.index,
            delta: doneItem.input,
          });
        }
        this.writeSseEvent("response.custom_tool_call_input.done", {
          item_id: cur.itemId,
          output_index: cur.index,
          input: doneItem.input || "",
        });
      } else if (doneItem.type === "function_call") {
        this.writeSseEvent("response.function_call_arguments.done", {
          item_id: cur.itemId,
          output_index: cur.index,
          call_id: doneItem.call_id,
          arguments: doneItem.arguments,
        });
      }
      this.writeSseEvent("response.output_item.done", {
        output_index: cur.index,
        item: doneItem,
      });
      this.outputItems.push(doneItem);
    }
  }

  emitThinkingDelta(delta) {
    if (!delta) return;
    this.ensureHeadersAndStart();
    if (!this.activeItem || this.activeItem.kind !== "thinking") {
      this.closeActiveItem();
      this.outputIndex += 1;
      const itemId = makeId("rs_");
      this.activeItem = { kind: "thinking", index: this.outputIndex, itemId, text: "" };
      this.writeSseEvent("response.output_item.added", {
        output_index: this.outputIndex,
        item: { id: itemId, type: "reasoning", status: "in_progress", summary: [] },
      });
      this.writeSseEvent("response.reasoning_summary_part.added", {
        item_id: itemId,
        output_index: this.outputIndex,
        summary_index: 0,
        part: { type: "summary_text", text: "" },
      });
    }
    this.activeItem.text += delta;
    this.writeSseEvent("response.reasoning_summary_text.delta", {
      item_id: this.activeItem.itemId,
      output_index: this.activeItem.index,
      summary_index: 0,
      delta,
    });
  }

  emitTextDelta(delta) {
    if (!delta) return;
    this.ensureHeadersAndStart();
    const bufferedForSchema = Boolean(
      this.format && (this.format.type === "json_schema" || this.format.type === "json_object"),
    );
    if (!this.activeItem || this.activeItem.kind !== "text") {
      this.closeActiveItem();
      this.outputIndex += 1;
      const itemId = makeId("msg_");
      this.activeItem = {
        kind: "text",
        index: this.outputIndex,
        itemId,
        text: "",
        bufferedForSchema,
      };
      this.writeSseEvent("response.output_item.added", {
        output_index: this.outputIndex,
        item: { id: itemId, type: "message", role: "assistant", status: "in_progress", content: [] },
      });
      this.writeSseEvent("response.content_part.added", {
        item_id: itemId,
        output_index: this.outputIndex,
        content_index: 0,
        part: { type: "output_text", text: "", annotations: [], logprobs: [] },
      });
    }
    this.activeItem.text += delta;
    if (!this.activeItem.bufferedForSchema) {
      this.writeSseEvent("response.output_text.delta", {
        item_id: this.activeItem.itemId,
        output_index: this.activeItem.index,
        content_index: 0,
        delta,
        logprobs: [],
      });
    }
  }

  startToolCall({ callId, name }) {
    this.ensureHeadersAndStart();
    this.closeActiveItem();
    this.outputIndex += 1;
    const meta = this.toolMeta.get(name) || {};
    const resolvedCallId = callId || makeId("call_");
    const prefix = meta.custom ? "ctc_" : meta.search ? "ts_" : "fc_";
    const itemId = makeId(prefix);
    const addedItem = meta.custom
      ? {
        id: itemId,
        type: "custom_tool_call",
        status: "in_progress",
        call_id: resolvedCallId,
        name: meta.name || name,
        ...(meta.namespace ? { namespace: meta.namespace } : {}),
        input: "",
      }
      : meta.search
        ? {
          id: itemId,
          type: "tool_search_call",
          status: "in_progress",
          call_id: resolvedCallId,
          execution: "client",
          arguments: {},
        }
        : {
          id: itemId,
          type: "function_call",
          status: "in_progress",
          call_id: resolvedCallId,
          name: meta.name || name,
          ...(meta.namespace ? { namespace: meta.namespace } : {}),
          arguments: "",
        };

    this.activeItem = {
      kind: "tool_call",
      index: this.outputIndex,
      itemId,
      callId: resolvedCallId,
      name,
      meta,
      args: "",
    };
    this.writeSseEvent("response.output_item.added", {
      output_index: this.outputIndex,
      item: addedItem,
    });
  }

  emitToolArgsDelta(delta) {
    if (!delta || !this.activeItem || this.activeItem.kind !== "tool_call") return;
    this.activeItem.args += delta;
    if (!this.activeItem.meta.custom && !this.activeItem.meta.search) {
      this.writeSseEvent("response.function_call_arguments.delta", {
        item_id: this.activeItem.itemId,
        output_index: this.activeItem.index,
        delta,
      });
    }
  }

  finish({ usage = {}, stopReason = "" } = {}) {
    if (this.closed) return;
    this.ensureHeadersAndStart();
    this.closeActiveItem();
    this.disposeTimer();
    const isLength = stopReason === "length" || stopReason === "max_tokens";
    const status = isLength ? "incomplete" : "completed";
    const eventType = isLength ? "response.incomplete" : "response.completed";
    this.writeSseEvent(eventType, {
      response: this.snapshot(status, {
        usage: formatResponsesUsage(usage),
        incomplete_details: isLength ? { reason: "max_output_tokens" } : null,
      }),
    });
    this.closed = true;
    this.res.end();
  }

  fail(errorMessage, code = "upstream_error") {
    if (this.closed) return;
    this.ensureHeadersAndStart();
    this.closeActiveItem();
    this.disposeTimer();
    this.writeSseEvent("response.failed", {
      response: this.snapshot("failed", {
        error: { code, message: String(errorMessage || "上游会员接口调用失败") },
      }),
    });
    this.closed = true;
    this.res.end();
  }

  disposeTimer() {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }
}

// ============================================================================
// 4. Upstream Translators: Chat Completions, Anthropic Messages, Responses
// ============================================================================

function buildChatCompletionsPayload(parsedReq, targetModel, { host, vendor }) {
  const inlineThink = isMinimaxHostOrVendor(host, vendor);
  const needsKimiFix = isKimiHostOrVendor(host, vendor) || (isArkHostOrVendor(host, vendor) && /kimi/i.test(targetModel));
  const messages = [];

  if (parsedReq.system) {
    messages.push({ role: "system", content: parsedReq.system });
  }

  const pendingToolImages = [];
  const flushPendingImages = () => {
    if (!pendingToolImages.length) return;
    messages.push({ role: "user", content: pendingToolImages.splice(0, pendingToolImages.length) });
  };

  for (const turn of parsedReq.turns) {
    if (turn.role === "tool") {
      for (const p of turn.parts) {
        if (p.kind !== "tool_result") continue;
        messages.push({
          role: "tool",
          tool_call_id: p.callId || makeId("call_"),
          content: p.text || "(empty)",
        });
        if (Array.isArray(p.images) && p.images.length) {
          pendingToolImages.push({ type: "text", text: `[From tool result ${p.callId}:]` });
          for (const img of p.images) {
            pendingToolImages.push({ type: "image_url", image_url: { url: img.url } });
          }
        }
      }
      continue;
    }

    flushPendingImages();

    if (turn.role === "user") {
      const hasImages = turn.parts.some((p) => p.kind === "image");
      const content = hasImages
        ? turn.parts.map((p) => (
          p.kind === "image"
            ? { type: "image_url", image_url: { url: p.url } }
            : { type: "text", text: p.text }
        ))
        : turn.parts.filter((p) => p.kind === "text").map((p) => p.text).join("\n\n");

      const prev = messages[messages.length - 1];
      if (prev && prev.role === "user" && typeof prev.content === "string" && typeof content === "string") {
        prev.content = `${prev.content}\n\n${content}`;
      } else {
        messages.push({ role: "user", content });
      }
      continue;
    }

    if (turn.role === "assistant") {
      let thinkText = "";
      const textParts = [];
      const toolCalls = [];
      for (const p of turn.parts) {
        if (p.kind === "thinking") thinkText += (thinkText ? "\n" : "") + p.text;
        else if (p.kind === "text") textParts.push(p.text);
        else if (p.kind === "tool_call") {
          toolCalls.push({
            id: p.id || makeId("call_"),
            type: "function",
            function: { name: p.name, arguments: p.args || "{}" },
          });
        }
      }
      let combinedText = textParts.join("\n\n");
      if (inlineThink && thinkText) {
        combinedText = `<think>\n${thinkText}\n</think>\n${combinedText}`;
      }

      const prev = messages[messages.length - 1];
      if (prev && prev.role === "assistant" && toolCalls.length && Array.isArray(prev.tool_calls)) {
        prev.tool_calls.push(...toolCalls);
        if (combinedText) {
          prev.content = prev.content ? `${prev.content}\n\n${combinedText}` : combinedText;
        }
      } else {
        const msg = { role: "assistant", content: combinedText || (toolCalls.length ? null : "") };
        if (needsKimiFix && thinkText && toolCalls.length) {
          msg.reasoning_content = thinkText;
        }
        if (toolCalls.length) msg.tool_calls = toolCalls;
        messages.push(msg);
      }
    }
  }
  flushPendingImages();

  if (!messages.length) {
    messages.push({ role: "user", content: "Hello" });
  }

  const payload = {
    model: targetModel,
    messages,
    stream: parsedReq.stream,
  };
  if (parsedReq.stream) {
    payload.stream_options = { include_usage: true };
  }
  if (parsedReq.maxOutputTokens > 0) {
    payload.max_tokens = parsedReq.maxOutputTokens;
  }

  const lockSampling = (needsKimiFix || isArkHostOrVendor(host, vendor)) && isKimiLockedSamplingModel(targetModel);
  if (!lockSampling) {
    if (parsedReq.temperature !== undefined) payload.temperature = parsedReq.temperature;
    if (parsedReq.topP !== undefined) payload.top_p = parsedReq.topP;
  }

  if (parsedReq.tools.length) {
    payload.tools = parsedReq.tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: needsKimiFix ? fixKimiJsonSchema(t.schema, true) : t.schema,
      },
    }));
    if (typeof parsedReq.toolChoice === "string") {
      payload.tool_choice = parsedReq.toolChoice;
    } else if (parsedReq.toolChoice?.type === "function") {
      payload.tool_choice = { type: "function", function: { name: parsedReq.toolChoice.name } };
    }
  }

  return payload;
}

function parseDataUrlImage(url) {
  const match = String(url || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/u);
  if (!match) return null;
  return {
    mediaType: match[1].toLowerCase().replace("image/jpg", "image/jpeg"),
    data: match[2].trim(),
  };
}

function buildAnthropicMessagesPayload(parsedReq, targetModel, { host, vendor }) {
  const needsKimiFix = isKimiHostOrVendor(host, vendor);
  const messages = [];
  const pushBlock = (role, block) => {
    const prev = messages[messages.length - 1];
    if (prev && prev.role === role) {
      prev.content.push(block);
    } else {
      messages.push({ role, content: [block] });
    }
  };

  for (const turn of parsedReq.turns) {
    if (turn.role === "tool") {
      for (const p of turn.parts) {
        if (p.kind !== "tool_result") continue;
        const contentBlocks = [];
        if (p.text) contentBlocks.push({ type: "text", text: p.text });
        for (const img of p.images || []) {
          const parsedImg = parseDataUrlImage(img.url);
          if (parsedImg) {
            contentBlocks.push({
              type: "image",
              source: { type: "base64", media_type: parsedImg.mediaType, data: parsedImg.data },
            });
          } else if (/^https?:\/\//i.test(img.url)) {
            contentBlocks.push({
              type: "image",
              source: { type: "url", url: img.url },
            });
          }
        }
        pushBlock("user", {
          type: "tool_result",
          tool_use_id: p.callId || makeId("call_"),
          content: contentBlocks.length ? contentBlocks : "(empty)",
        });
      }
      continue;
    }

    if (turn.role === "user") {
      for (const p of turn.parts) {
        if (p.kind === "text" && p.text) {
          pushBlock("user", { type: "text", text: p.text });
        } else if (p.kind === "image") {
          const parsedImg = parseDataUrlImage(p.url);
          if (parsedImg) {
            pushBlock("user", {
              type: "image",
              source: { type: "base64", media_type: parsedImg.mediaType, data: parsedImg.data },
            });
          } else if (/^https?:\/\//i.test(p.url)) {
            pushBlock("user", {
              type: "image",
              source: { type: "url", url: p.url },
            });
          }
        }
      }
      continue;
    }

    if (turn.role === "assistant") {
      for (const p of turn.parts) {
        if (p.kind === "text" && p.text) {
          pushBlock("assistant", { type: "text", text: p.text });
        } else if (p.kind === "tool_call") {
          let parsedInput = {};
          try {
            parsedInput = JSON.parse(p.args || "{}");
            if (!parsedInput || typeof parsedInput !== "object" || Array.isArray(parsedInput)) {
              parsedInput = { input: parsedInput };
            }
          } catch {
            parsedInput = { input: String(p.args || "") };
          }
          pushBlock("assistant", {
            type: "tool_use",
            id: p.id || makeId("call_"),
            name: p.name,
            input: parsedInput,
          });
        }
      }
    }
  }

  if (!messages.length || messages[0].role !== "user") {
    messages.unshift({ role: "user", content: [{ type: "text", text: "Continue." }] });
  }

  const payload = {
    model: targetModel,
    max_tokens: parsedReq.maxOutputTokens > 0 ? parsedReq.maxOutputTokens : 16384,
    messages,
    stream: parsedReq.stream,
  };
  if (parsedReq.system) {
    payload.system = parsedReq.system;
  }

  const lockSampling = needsKimiFix && isKimiLockedSamplingModel(targetModel);
  if (!lockSampling) {
    if (parsedReq.temperature !== undefined) payload.temperature = parsedReq.temperature;
    if (parsedReq.topP !== undefined) payload.top_p = parsedReq.topP;
  }

  if (parsedReq.tools.length) {
    payload.tools = parsedReq.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: needsKimiFix ? fixKimiJsonSchema(t.schema, true) : t.schema,
    }));
    if (parsedReq.toolChoice === "required") {
      payload.tool_choice = { type: "any" };
    } else if (parsedReq.toolChoice?.type === "function") {
      payload.tool_choice = { type: "tool", name: parsedReq.toolChoice.name };
    }
  }
  return payload;
}

function sanitizeResponsesPassthroughBody(rawBody, targetModel, { host, vendor }) {
  const clone = { ...rawBody, model: targetModel, store: false };
  if (Array.isArray(clone.input)) {
    clone.input = mendInputItems(clone.input);
  }
  if (host !== "api.openai.com" && host !== "chatgpt.com" && vendor !== "magpie") {
    delete clone.service_tier;
    delete clone.include;
    if (Array.isArray(clone.tools)) {
      clone.tools = clone.tools.map((t) => {
        if (!t || typeof t !== "object") return t;
        const copy = { ...t };
        if (copy.parameters) copy.parameters = unsealSchema(copy.parameters);
        return copy;
      });
    }
  }
  if ((isKimiHostOrVendor(host, vendor) || isArkHostOrVendor(host, vendor)) && isKimiLockedSamplingModel(targetModel)) {
    delete clone.temperature;
    delete clone.top_p;
  }
  return clone;
}

async function readSseLines(responseBody, onEvent) {
  const reader = responseBody.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let eventName = "";
  let dataLines = [];

  const dispatch = () => {
    if (!dataLines.length) {
      eventName = "";
      return;
    }
    const rawData = dataLines.join("\n").trim();
    const ev = eventName;
    dataLines = [];
    eventName = "";
    if (!rawData || rawData === "[DONE]") return;
    onEvent(ev, rawData);
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    for (;;) {
      const nl = buffer.indexOf("\n");
      if (nl < 0) break;
      const line = buffer.slice(0, nl).replace(/\r$/u, "");
      buffer = buffer.slice(nl + 1);
      if (line === "") {
        dispatch();
      } else if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    for (const rawLine of buffer.split(/\r?\n/u)) {
      if (rawLine.startsWith("event:")) eventName = rawLine.slice(6).trim();
      else if (rawLine.startsWith("data:")) dataLines.push(rawLine.slice(5).trimStart());
    }
  }
  dispatch();
}

function extractUpstreamError(parsed, rawText, status) {
  const zhipu = unwrapZhipuRefusalEnvelope(parsed);
  if (zhipu) return zhipu;
  const errObj = parsed?.error || parsed?.base_resp || parsed;
  const code = trimStr(errObj?.code ?? errObj?.type ?? errObj?.status_code);
  const message = trimStr(
    errObj?.message
    || errObj?.status_msg
    || errObj?.msg
    || parsed?.message
    || (typeof rawText === "string" ? rawText.slice(0, 320) : ""),
  ) || `上游服务返回 HTTP ${status}`;
  return { status, code: code || `http_${status}`, message };
}

function isFailoverEligibleStatus(status, code = "", message = "") {
  if ([401, 402, 403, 408, 409, 429, 500, 502, 503, 504, 529].includes(Number(status))) {
    return true;
  }
  return /quota|rate[_\s-]*limit|insufficient|balance|overload|timeout|1113|1302|额度|余额|限流|频繁/iu.test(
    `${code} ${message}`,
  );
}

/**
 * Inline `<think>...</think>` streaming parser for Chat Completions upstreams (MiniMax, relays).
 */
class InlineThinkFilter {
  constructor(onThink, onText) {
    this.onThink = onThink;
    this.onText = onText;
    this.inThink = false;
    this.pending = "";
  }

  feed(chunk) {
    if (!chunk) return;
    this.pending += chunk;
    while (this.pending.length) {
      if (!this.inThink) {
        const openIdx = this.pending.indexOf("<think>");
        if (openIdx >= 0) {
          if (openIdx > 0) this.onText(this.pending.slice(0, openIdx));
          this.pending = this.pending.slice(openIdx + 7);
          this.inThink = true;
          continue;
        }
        const partialIdx = this.findPartialTagSuffix("<think>");
        if (partialIdx >= 0) {
          if (partialIdx > 0) this.onText(this.pending.slice(0, partialIdx));
          this.pending = this.pending.slice(partialIdx);
          return;
        }
        this.onText(this.pending);
        this.pending = "";
      } else {
        const closeIdx = this.pending.indexOf("</think>");
        if (closeIdx >= 0) {
          if (closeIdx > 0) this.onThink(this.pending.slice(0, closeIdx));
          this.pending = this.pending.slice(closeIdx + 8).replace(/^\r?\n/u, "");
          this.inThink = false;
          continue;
        }
        const partialIdx = this.findPartialTagSuffix("</think>");
        if (partialIdx >= 0) {
          if (partialIdx > 0) this.onThink(this.pending.slice(0, partialIdx));
          this.pending = this.pending.slice(partialIdx);
          return;
        }
        this.onThink(this.pending);
        this.pending = "";
      }
    }
  }

  flush() {
    if (!this.pending) return;
    if (this.inThink) this.onThink(this.pending);
    else this.onText(this.pending);
    this.pending = "";
  }

  findPartialTagSuffix(tag) {
    for (let len = Math.min(tag.length - 1, this.pending.length); len >= 1; len -= 1) {
      if (this.pending.endsWith(tag.slice(0, len))) {
        return this.pending.length - len;
      }
    }
    return -1;
  }
}

async function callUpstreamOnce({
  account,
  targetModel,
  rawBody,
  parsedReq,
  res,
  sseWriter,
  fetchImpl,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
}) {
  const preset = getMagpiePlanPreset(account.preset);
  const protocol = resolveAccountProtocol(account);
  const baseUrl = resolveAccountBaseUrl(account, protocol);
  const host = hostOfUrl(baseUrl);
  const vendor = preset.vendor;
  const apiKey = trimStr(account.apiKey) || (preset.id === "external_magpie" ? "magpie" : "");

  if (!baseUrl) {
    const err = new Error(`${account.name || preset.shortLabel} 缺少上游接口地址`);
    err.failover = true;
    throw err;
  }
  if (!apiKey) {
    const err = new Error(`${account.name || preset.shortLabel} 尚未配置会员密钥`);
    err.failover = true;
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  try {
    if (protocol === "responses") {
      const endpoint = baseUrl.endsWith("/responses") ? baseUrl : `${baseUrl}/responses`;
      const upstreamBody = sanitizeResponsesPassthroughBody(rawBody, targetModel, { host, vendor });
      const upstreamRes = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: parsedReq.stream ? "text/event-stream" : "application/json",
          "User-Agent": "magpie-workbench/1.0",
        },
        body: JSON.stringify(upstreamBody),
        signal: controller.signal,
      });

      const contentType = String(upstreamRes.headers.get("content-type") || "").toLowerCase();
      if (!upstreamRes.ok || (!contentType.includes("event-stream") && isZhipuHostOrVendor(host, vendor))) {
        const rawText = await upstreamRes.text();
        let parsed = null;
        try { parsed = rawText ? JSON.parse(rawText) : null; } catch {}
        const zhipuErr = isZhipuHostOrVendor(host, vendor) ? unwrapZhipuRefusalEnvelope(parsed) : null;
        if (!upstreamRes.ok || zhipuErr) {
          const info = zhipuErr || extractUpstreamError(parsed, rawText, upstreamRes.status);
          const err = new Error(`[${account.name || preset.shortLabel}] ${info.message}`);
          err.status = info.status;
          err.code = info.code;
          err.failover = isFailoverEligibleStatus(info.status, info.code, info.message);
          throw err;
        }
        // Non-streaming JSON response from Zhipu /responses
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(rawText);
        return;
      }

      if (parsedReq.stream && contentType.includes("event-stream") && upstreamRes.body) {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });
        const reader = upstreamRes.body.getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
        res.end();
        return;
      }

      const text = await upstreamRes.text();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(text);
      return;
    }

    if (protocol === "anthropic") {
      const endpoint = /\/v\d+\/messages$/u.test(baseUrl)
        ? baseUrl
        : /\/v\d+$/u.test(baseUrl)
          ? `${baseUrl}/messages`
          : `${baseUrl}/v1/messages`;
      const payload = buildAnthropicMessagesPayload(parsedReq, targetModel, { host, vendor });
      const upstreamRes = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
          Accept: parsedReq.stream ? "text/event-stream" : "application/json",
          "User-Agent": "magpie-workbench/1.0",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const contentType = String(upstreamRes.headers.get("content-type") || "").toLowerCase();
      if (!upstreamRes.ok) {
        const rawText = await upstreamRes.text();
        let parsed = null;
        try { parsed = rawText ? JSON.parse(rawText) : null; } catch {}
        const info = extractUpstreamError(parsed, rawText, upstreamRes.status);
        const err = new Error(`[${account.name || preset.shortLabel}] ${info.message}`);
        err.status = info.status;
        err.code = info.code;
        err.failover = isFailoverEligibleStatus(info.status, info.code, info.message);
        throw err;
      }

      if (parsedReq.stream && contentType.includes("event-stream") && upstreamRes.body) {
        const usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
        let stopReason = "";
        await readSseLines(upstreamRes.body, (_evName, rawData) => {
          let ev;
          try { ev = JSON.parse(rawData); } catch { return; }
          if (ev.type === "message_start" && ev.message?.usage) {
            usage.inputTokens = (ev.message.usage.input_tokens || 0)
              + (ev.message.usage.cache_read_input_tokens || 0)
              + (ev.message.usage.cache_creation_input_tokens || 0);
            usage.cachedTokens = ev.message.usage.cache_read_input_tokens || 0;
          } else if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use") {
            sseWriter.startToolCall({
              callId: ev.content_block.id,
              name: ev.content_block.name,
            });
          } else if (ev.type === "content_block_delta" && ev.delta) {
            if (ev.delta.type === "thinking_delta" && ev.delta.thinking) {
              sseWriter.emitThinkingDelta(ev.delta.thinking);
            } else if (ev.delta.type === "text_delta" && ev.delta.text) {
              sseWriter.emitTextDelta(ev.delta.text);
            } else if (ev.delta.type === "input_json_delta" && ev.delta.partial_json) {
              sseWriter.emitToolArgsDelta(ev.delta.partial_json);
            }
          } else if (ev.type === "message_delta") {
            if (ev.usage?.output_tokens) usage.outputTokens = ev.usage.output_tokens;
            if (ev.delta?.stop_reason) stopReason = ev.delta.stop_reason;
          } else if (ev.type === "error") {
            sseWriter.fail(ev.error?.message || "Anthropic 流式响应错误", ev.error?.type || "upstream_error");
          }
        });
        sseWriter.finish({ usage, stopReason });
        return;
      }

      const rawText = await upstreamRes.text();
      let parsed = null;
      try { parsed = rawText ? JSON.parse(rawText) : null; } catch {}
      const zhipuErr = unwrapZhipuRefusalEnvelope(parsed);
      if (zhipuErr) {
        const err = new Error(`[${account.name || preset.shortLabel}] ${zhipuErr.message}`);
        err.status = zhipuErr.status;
        err.failover = isFailoverEligibleStatus(zhipuErr.status, zhipuErr.code, zhipuErr.message);
        throw err;
      }
      const output = [];
      for (const block of Array.isArray(parsed?.content) ? parsed.content : []) {
        if (block?.type === "thinking" && block.thinking) {
          output.push({
            id: makeId("rs_"),
            type: "reasoning",
            status: "completed",
            summary: [{ type: "summary_text", text: String(block.thinking) }],
          });
        } else if (block?.type === "text" && block.text) {
          const textVal = parsedReq.format
            ? cleanStructuredJsonText(block.text)
            : String(block.text);
          output.push({
            id: makeId("msg_"),
            type: "message",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: textVal, annotations: [] }],
          });
        } else if (block?.type === "tool_use") {
          output.push(buildToolOutputItem({
            id: block.id,
            name: block.name,
            args: JSON.stringify(block.input ?? {}),
          }, parsedReq.toolMeta));
        }
      }
      const responseObj = buildResponsesResultObject({
        model: targetModel,
        status: parsed?.stop_reason === "max_tokens" ? "incomplete" : "completed",
        incompleteReason: parsed?.stop_reason === "max_tokens" ? "max_output_tokens" : "",
        output,
        usage: {
          inputTokens: (parsed?.usage?.input_tokens || 0) + (parsed?.usage?.cache_read_input_tokens || 0),
          outputTokens: parsed?.usage?.output_tokens || 0,
          cachedTokens: parsed?.usage?.cache_read_input_tokens || 0,
        },
      });
      if (parsedReq.stream) {
        for (const item of output) {
          if (item.type === "reasoning") sseWriter.emitThinkingDelta(item.summary?.[0]?.text || "");
          else if (item.type === "message") sseWriter.emitTextDelta(item.content?.[0]?.text || "");
          else if (item.type === "function_call" || item.type === "custom_tool_call" || item.type === "tool_search_call") {
            const origName = item.namespace ? `${item.namespace}__${item.name}` : (item.name || "tool_search");
            sseWriter.startToolCall({ callId: item.call_id, name: origName });
            sseWriter.emitToolArgsDelta(item.type === "custom_tool_call" ? JSON.stringify({ input: item.input }) : (item.arguments || "{}"));
          }
        }
        sseWriter.finish({
          usage: {
            inputTokens: responseObj.usage.input_tokens,
            outputTokens: responseObj.usage.output_tokens,
            cachedTokens: responseObj.usage.input_tokens_details.cached_tokens,
          },
        });
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(responseObj));
      return;
    }

    // Default: OpenAI Chat Completions -> OpenAI Responses translation
    const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
    const payload = buildChatCompletionsPayload(parsedReq, targetModel, { host, vendor });
    const upstreamRes = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: parsedReq.stream ? "text/event-stream" : "application/json",
        "User-Agent": "magpie-workbench/1.0",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const contentType = String(upstreamRes.headers.get("content-type") || "").toLowerCase();
    if (!upstreamRes.ok) {
      const rawText = await upstreamRes.text();
      let parsed = null;
      try { parsed = rawText ? JSON.parse(rawText) : null; } catch {}
      const info = extractUpstreamError(parsed, rawText, upstreamRes.status);
      const err = new Error(`[${account.name || preset.shortLabel}] ${info.message}`);
      err.status = info.status;
      err.code = info.code;
      err.failover = isFailoverEligibleStatus(info.status, info.code, info.message);
      throw err;
    }

    if (parsedReq.stream && contentType.includes("event-stream") && upstreamRes.body) {
      const usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0 };
      let finishReason = "";
      const toolCallsByIndex = new Map();
      let activeToolIdx = -1;
      const thinkFilter = new InlineThinkFilter(
        (thinkDelta) => sseWriter.emitThinkingDelta(thinkDelta),
        (textDelta) => sseWriter.emitTextDelta(textDelta),
      );

      await readSseLines(upstreamRes.body, (_evName, rawData) => {
        let chunk;
        try { chunk = JSON.parse(rawData); } catch { return; }
        const zhipuErr = unwrapZhipuRefusalEnvelope(chunk);
        if (zhipuErr) {
          sseWriter.fail(zhipuErr.message, zhipuErr.code);
          return;
        }
        if (chunk.error) {
          sseWriter.fail(chunk.error.message || "上游流式返回错误", chunk.error.code || "upstream_error");
          return;
        }
        if (chunk.usage) {
          usage.inputTokens = chunk.usage.prompt_tokens || chunk.usage.input_tokens || usage.inputTokens;
          usage.outputTokens = chunk.usage.completion_tokens || chunk.usage.output_tokens || usage.outputTokens;
          usage.cachedTokens = chunk.usage.prompt_tokens_details?.cached_tokens || usage.cachedTokens;
          usage.reasoningTokens = chunk.usage.completion_tokens_details?.reasoning_tokens || usage.reasoningTokens;
        }
        const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
        if (!choice) return;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta || choice.message || {};

        if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
          sseWriter.emitThinkingDelta(delta.reasoning_content);
        } else if (typeof delta.reasoning === "string" && delta.reasoning) {
          sseWriter.emitThinkingDelta(delta.reasoning);
        }

        if (typeof delta.content === "string" && delta.content) {
          thinkFilter.feed(delta.content);
        }

        if (Array.isArray(delta.tool_calls)) {
          thinkFilter.flush();
          for (const tc of delta.tool_calls) {
            const idx = Number.isInteger(tc.index) ? tc.index : 0;
            let state = toolCallsByIndex.get(idx);
            if (!state) {
              state = {
                id: trimStr(tc.id) || makeId("call_"),
                name: trimStr(tc.function?.name),
                started: false,
                pendingArgs: "",
              };
              toolCallsByIndex.set(idx, state);
            } else {
              if (tc.id && !state.started) state.id = trimStr(tc.id);
              if (tc.function?.name && !state.name) state.name = trimStr(tc.function.name);
            }
            if (tc.function?.arguments) {
              state.pendingArgs += tc.function.arguments;
            }
            if (state.name && (!state.started || activeToolIdx === idx)) {
              if (!state.started) {
                state.started = true;
                activeToolIdx = idx;
                sseWriter.startToolCall({ callId: state.id, name: state.name });
              }
              if (state.pendingArgs) {
                sseWriter.emitToolArgsDelta(state.pendingArgs);
                state.pendingArgs = "";
              }
            }
          }
        }
      });

      thinkFilter.flush();
      // Flush any buffered parallel tool calls that waited for an earlier call to finish
      for (const [idx, state] of [...toolCallsByIndex.entries()].sort((a, b) => a[0] - b[0])) {
        if (!state.started && state.name) {
          activeToolIdx = idx;
          state.started = true;
          sseWriter.startToolCall({ callId: state.id, name: state.name });
        }
        if (state.started && state.pendingArgs) {
          sseWriter.emitToolArgsDelta(state.pendingArgs);
          state.pendingArgs = "";
        }
      }
      sseWriter.finish({ usage, stopReason: finishReason });
      return;
    }

    // Non-streaming JSON Chat Completions response
    const rawText = await upstreamRes.text();
    let parsed = null;
    try { parsed = rawText ? JSON.parse(rawText) : null; } catch {}
    const zhipuErr = unwrapZhipuRefusalEnvelope(parsed);
    if (zhipuErr) {
      const err = new Error(`[${account.name || preset.shortLabel}] ${zhipuErr.message}`);
      err.status = zhipuErr.status;
      err.code = zhipuErr.code;
      err.failover = isFailoverEligibleStatus(zhipuErr.status, zhipuErr.code, zhipuErr.message);
      throw err;
    }
    if (parsed?.error) {
      const info = extractUpstreamError(parsed, rawText, 502);
      const err = new Error(`[${account.name || preset.shortLabel}] ${info.message}`);
      err.status = info.status;
      err.failover = isFailoverEligibleStatus(info.status, info.code, info.message);
      throw err;
    }

    const choice = Array.isArray(parsed?.choices) ? parsed.choices[0] : null;
    const msg = choice?.message || {};
    const output = [];
    const extracted = stripThinkingTags(typeof msg.content === "string" ? msg.content : "");
    const reasoningText = trimStr(msg.reasoning_content || msg.reasoning || extracted.thinking);
    if (reasoningText) {
      output.push({
        id: makeId("rs_"),
        type: "reasoning",
        status: "completed",
        summary: [{ type: "summary_text", text: reasoningText }],
      });
    }
    const assistantText = parsedReq.format
      ? cleanStructuredJsonText(extracted.text)
      : extracted.text;
    if (assistantText || (!Array.isArray(msg.tool_calls) || !msg.tool_calls.length)) {
      output.push({
        id: makeId("msg_"),
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text: assistantText, annotations: [] }],
      });
    }
    for (const tc of Array.isArray(msg.tool_calls) ? msg.tool_calls : []) {
      if (tc?.function?.name) {
        output.push(buildToolOutputItem({
          id: tc.id,
          name: tc.function.name,
          args: tc.function.arguments || "{}",
        }, parsedReq.toolMeta));
      }
    }

    const usageInfo = {
      inputTokens: parsed?.usage?.prompt_tokens || 0,
      outputTokens: parsed?.usage?.completion_tokens || 0,
      cachedTokens: parsed?.usage?.prompt_tokens_details?.cached_tokens || 0,
      reasoningTokens: parsed?.usage?.completion_tokens_details?.reasoning_tokens || 0,
    };

    if (parsedReq.stream) {
      for (const item of output) {
        if (item.type === "reasoning") sseWriter.emitThinkingDelta(item.summary?.[0]?.text || "");
        else if (item.type === "message") sseWriter.emitTextDelta(item.content?.[0]?.text || "");
        else {
          const origName = item.namespace ? `${item.namespace}__${item.name}` : (item.name || "tool_search");
          sseWriter.startToolCall({ callId: item.call_id, name: origName });
          sseWriter.emitToolArgsDelta(item.type === "custom_tool_call" ? JSON.stringify({ input: item.input }) : (item.arguments || "{}"));
        }
      }
      sseWriter.finish({ usage: usageInfo, stopReason: choice?.finish_reason || "" });
      return;
    }

    const responseObj = buildResponsesResultObject({
      model: targetModel,
      status: choice?.finish_reason === "length" ? "incomplete" : "completed",
      incompleteReason: choice?.finish_reason === "length" ? "max_output_tokens" : "",
      output,
      usage: usageInfo,
    });
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(responseObj));
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// 5. Magpie Quota-Pool Router & Local HTTP Reverse-Proxy Server
// ============================================================================

function buildMagpieAccountModelId(account, modelId) {
  return `${account.id}/${modelId}`;
}

function resolveMagpieCandidates(magpieConfig, requestedModel, routerState) {
  const accounts = (Array.isArray(magpieConfig?.accounts) ? magpieConfig.accounts : [])
    .filter((acc) => acc && acc.enabled !== false && (trimStr(acc.apiKey) || acc.preset === "external_magpie"));
  if (!accounts.length) return [];

  const reqModel = trimStr(requestedModel);
  let pinnedAccount = null;
  let explicitUpstreamModel = "";

  if (reqModel && reqModel !== MAGPIE_AUTO_MODEL_ID) {
    const slashIdx = reqModel.indexOf("/");
    if (slashIdx > 0) {
      const prefix = reqModel.slice(0, slashIdx);
      const rest = reqModel.slice(slashIdx + 1);
      const matched = accounts.find((acc) => acc.id === prefix);
      if (matched && rest) {
        pinnedAccount = matched;
        explicitUpstreamModel = rest;
      }
    }
  }

  if (pinnedAccount) {
    // Personalized account/model first, then fallback to any sibling account that also serves the same model
    const siblings = accounts.filter((acc) => {
      if (acc.id === pinnedAccount.id) return false;
      const allModels = getAccountModels(acc);
      return allModels.some((m) => m.toLowerCase() === explicitUpstreamModel.toLowerCase());
    });
    return [
      { account: pinnedAccount, targetModel: explicitUpstreamModel },
      ...siblings.map((acc) => ({ account: acc, targetModel: explicitUpstreamModel })),
    ];
  }

  // Order accounts according to routing strategy (order | rotate | smart)
  const strategy = trimStr(magpieConfig?.routingStrategy).toLowerCase() || "order";
  const now = Date.now();
  let orderedAccounts = [...accounts];

  if (strategy === "rotate" && orderedAccounts.length > 1) {
    const offset = routerState.turnCursor % orderedAccounts.length;
    routerState.turnCursor += 1;
    orderedAccounts = [
      ...orderedAccounts.slice(offset),
      ...orderedAccounts.slice(0, offset),
    ];
  } else if (strategy === "smart" && orderedAccounts.length > 1) {
    orderedAccounts.sort((a, b) => {
      const sa = routerState.health.get(a.id) || { cooldownUntil: 0, latencyEwma: 800, failures: 0 };
      const sb = routerState.health.get(b.id) || { cooldownUntil: 0, latencyEwma: 800, failures: 0 };
      const aCooled = sa.cooldownUntil > now ? 1 : 0;
      const bCooled = sb.cooldownUntil > now ? 1 : 0;
      if (aCooled !== bCooled) return aCooled - bCooled;
      if (sa.failures !== sb.failures) return sa.failures - sb.failures;
      return sa.latencyEwma - sb.latencyEwma;
    });
  } else {
    // Even in "order" mode, push accounts currently cooling down from 429 behind healthy ones
    const healthy = orderedAccounts.filter((a) => (routerState.health.get(a.id)?.cooldownUntil || 0) <= now);
    const cooling = orderedAccounts.filter((a) => (routerState.health.get(a.id)?.cooldownUntil || 0) > now);
    orderedAccounts = [...healthy, ...cooling];
  }

  // If requestedModel matches a specific bare model ID (not magpie-auto), prefer accounts offering it
  if (reqModel && reqModel !== MAGPIE_AUTO_MODEL_ID) {
    const matching = orderedAccounts.filter((acc) => (
      acc.preset === "external_magpie"
      || getAccountModels(acc).some((m) => m.toLowerCase() === reqModel.toLowerCase())
    ));
    if (matching.length) {
      return matching.map((acc) => ({ account: acc, targetModel: reqModel }));
    }
  }

  return orderedAccounts.map((acc) => {
    const models = getAccountModels(acc);
    const targetModel = trimStr(acc.defaultModel) || models[0] || "";
    return { account: acc, targetModel };
  }).filter((entry) => entry.targetModel);
}

function getAccountModels(account) {
  const preset = getMagpiePlanPreset(account?.preset);
  const custom = Array.isArray(account?.models)
    ? account.models.map(trimStr).filter(Boolean)
    : String(account?.models || "").split(/[\r\n,，]+/u).map(trimStr).filter(Boolean);
  const def = trimStr(account?.defaultModel) || preset.defaultModel;
  const combined = [
    ...(def ? [def] : []),
    ...custom,
    ...preset.models,
  ];
  return [...new Set(combined.filter(Boolean))];
}

class MagpieReverseProxyServer {
  constructor({
    magpieConfig,
    fetchImpl = globalThis.fetch,
    authToken = crypto.randomBytes(24).toString("hex"),
    onLog = () => {},
  } = {}) {
    this.magpieConfig = magpieConfig || { routingStrategy: "order", accounts: [] };
    this.fetchImpl = fetchImpl;
    this.authToken = authToken;
    this.onLog = onLog;
    this.server = null;
    this.port = 0;
    this.routerState = {
      turnCursor: 0,
      health: new Map(),
      recentCalls: [],
    };
  }

  updateConfig(magpieConfig) {
    this.magpieConfig = magpieConfig || { routingStrategy: "order", accounts: [] };
  }

  baseUrl() {
    if (!this.port) return "";
    return `http://127.0.0.1:${this.port}/v1`;
  }

  async start() {
    if (this.server && this.port) return this.baseUrl();
    if (typeof this.fetchImpl !== "function") {
      throw new Error("当前运行环境缺少 fetch 实现，无法启动 Magpie 会员反代网关");
    }
    const server = http.createServer((req, res) => {
      this.handleHttpRequest(req, res).catch((error) => {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: { code: "gateway_internal_error", message: error.message || "网关内部异常" } }));
        } else if (!res.writableEnded) {
          res.end();
        }
      });
    });

    // Codex 0.178+ probes WebSocket /v1/responses first; HTTP 426 cleanly instructs Codex to use HTTP POST /v1/responses (Magpie responses_ws.go)
    server.on("upgrade", (_req, socket) => {
      socket.write(
        "HTTP/1.1 426 Upgrade Required\r\n"
        + "Content-Type: application/json\r\n"
        + "Connection: close\r\n\r\n"
        + "{\"error\":{\"code\":\"upgrade_not_supported\",\"message\":\"Use HTTP POST /v1/responses\"}}\n",
      );
      socket.destroy();
    });

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    server.unref?.();
    this.server = server;
    this.port = server.address().port;
    return this.baseUrl();
  }

  async close() {
    const srv = this.server;
    this.server = null;
    this.port = 0;
    if (!srv) return;
    await new Promise((resolve) => srv.close(() => resolve()));
  }

  authorize(req) {
    if (!this.authToken) return true;
    const auth = trimStr(req.headers.authorization);
    const bearer = auth.replace(/^Bearer\s+/iu, "").trim();
    const apiKey = trimStr(req.headers["x-api-key"]);
    return bearer === this.authToken || apiKey === this.authToken;
  }

  recordOutcome(accountId, ok, latencyMs, shouldCooldown = false) {
    const prev = this.routerState.health.get(accountId) || {
      cooldownUntil: 0,
      latencyEwma: 800,
      failures: 0,
      successes: 0,
    };
    if (ok) {
      prev.cooldownUntil = 0;
      prev.failures = 0;
      prev.successes += 1;
      prev.latencyEwma = Math.round(prev.latencyEwma * 0.65 + Math.max(50, latencyMs) * 0.35);
    } else {
      prev.failures += 1;
      if (shouldCooldown) {
        prev.cooldownUntil = Date.now() + ACCOUNT_COOLDOWN_MS;
      }
    }
    this.routerState.health.set(accountId, prev);
  }

  async handleHttpRequest(req, res) {
    if (req.headers.upgrade && String(req.headers.upgrade).toLowerCase() === "websocket") {
      res.writeHead(426, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: { code: "upgrade_required", message: "Use HTTP POST /v1/responses" } }));
      return;
    }

    if (!this.authorize(req)) {
      res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: { code: "unauthorized", message: "无效的本机 Magpie 反代网关令牌" } }));
      return;
    }

    const urlObj = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = urlObj.pathname.replace(/\/+$/u, "") || "/";

    if (req.method === "GET" && (pathname === "/v1/models" || pathname === "/models")) {
      const catalog = buildMagpieCatalogModels(this.magpieConfig);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({
        object: "list",
        data: catalog.map((entry) => ({
          id: entry.id,
          object: "model",
          created: 1760000000,
          owned_by: "magpie-workbench-gateway",
        })),
      }));
      return;
    }

    if (req.method === "POST" && (pathname === "/v1/responses" || pathname === "/responses")) {
      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        totalBytes += chunk.length;
        if (totalBytes > 80 * 1024 * 1024) {
          res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: { code: "payload_too_large", message: "请求体超过 80MB 限制" } }));
          return;
        }
        chunks.push(chunk);
      }
      const rawText = Buffer.concat(chunks).toString("utf8");
      let rawBody = {};
      try {
        rawBody = rawText ? JSON.parse(rawText) : {};
      } catch (error) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: { code: "invalid_json", message: `无效的 Responses JSON：${error.message}` } }));
        return;
      }

      const parsedReq = parseResponsesRequest(rawBody);
      const candidates = resolveMagpieCandidates(this.magpieConfig, parsedReq.requestedModel, this.routerState);
      if (!candidates.length) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({
          error: {
            code: "no_magpie_accounts",
            message: "请在「智能助手连接」中选择服务并测试连接。",
          },
        }));
        return;
      }

      const errors = [];
      for (let idx = 0; idx < candidates.length; idx += 1) {
        const { account, targetModel } = candidates[idx];
        const sseWriter = new ResponsesSseWriter(res, {
          model: parsedReq.requestedModel || targetModel,
          toolMeta: parsedReq.toolMeta,
          format: parsedReq.format,
        });
        const startedAt = Date.now();
        try {
          await callUpstreamOnce({
            account,
            targetModel,
            rawBody,
            parsedReq,
            res,
            sseWriter,
            fetchImpl: this.fetchImpl,
          });
          this.recordOutcome(account.id, true, Date.now() - startedAt, false);
          return;
        } catch (error) {
          sseWriter.disposeTimer();
          const shouldFailover = Boolean(error.failover) && !sseWriter.hasStarted() && !res.headersSent;
          this.recordOutcome(account.id, false, Date.now() - startedAt, Boolean(error.failover));
          errors.push(error.message || String(error));
          this.onLog(`[magpie-gateway] 渠道 ${account.name || account.id} (${targetModel}) 失败：${error.message}`);

          if (shouldFailover && idx + 1 < candidates.length) {
            continue;
          }
          if (sseWriter.hasStarted()) {
            sseWriter.fail(error.message || "流式输出中断");
            return;
          }
          const status = Number(error.status) >= 400 && Number(error.status) < 600 ? Number(error.status) : 502;
          res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({
            error: {
              code: error.code || "magpie_upstream_failed",
              message: errors.length > 1
                ? `会员额度池尝试 ${errors.length} 个渠道均未成功：${errors.join(" ｜ ")}`
                : errors[0],
            },
          }));
          return;
        }
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: { code: "not_found", message: `未知网关路径：${pathname}` } }));
  }
}

// ============================================================================
// 6. Model Catalog Builder & Local Discovery / Connection Probe
// ============================================================================

function buildMagpieCatalogModels(magpieConfig) {
  const accounts = (Array.isArray(magpieConfig?.accounts) ? magpieConfig.accounts : [])
    .filter((acc) => acc && acc.enabled !== false);
  if (!accounts.length) return [];

  const activeNames = accounts.map((acc) => trimStr(acc.name) || getMagpiePlanPreset(acc.preset).shortLabel);
  const strategyId = trimStr(magpieConfig?.routingStrategy) || "order";
  const strategyMeta = MAGPIE_ROUTING_STRATEGIES.find((s) => s.id === strategyId) || MAGPIE_ROUTING_STRATEGIES[0];
  const preferredDefault = trimStr(magpieConfig?.defaultModel) || MAGPIE_AUTO_MODEL_ID;

  const list = [
    {
      id: MAGPIE_AUTO_MODEL_ID,
      model: MAGPIE_AUTO_MODEL_ID,
      displayName: `自动选择 (${activeNames.slice(0, 3).join(" + ")}${activeNames.length > 3 ? ` 等${activeNames.length}个` : ""})`,
      description: `${strategyMeta.label}：自动聚合 ${activeNames.join("、")} 的会员额度，支持协议反代与故障转移`,
      isDefault: preferredDefault === MAGPIE_AUTO_MODEL_ID,
      supportedReasoningEfforts: MAGPIE_REASONING_EFFORTS.map((e) => ({ ...e })),
      defaultReasoningEffort: "high",
      serviceTiers: [],
      defaultServiceTier: null,
    },
  ];

  for (const acc of accounts) {
    const preset = getMagpiePlanPreset(acc.preset);
    const label = trimStr(acc.name) || preset.shortLabel;
    const models = getAccountModels(acc);
    for (const modelId of models) {
      const compositeId = buildMagpieAccountModelId(acc, modelId);
      list.push({
        id: compositeId,
        model: compositeId,
        displayName: `${label} · ${modelId}`,
        description: `定向使用「${label}」（${preset.label}）的 ${modelId}`,
        isDefault: preferredDefault === compositeId,
        supportedReasoningEfforts: MAGPIE_REASONING_EFFORTS.map((e) => ({ ...e })),
        defaultReasoningEffort: "high",
        serviceTiers: [],
        defaultServiceTier: null,
      });
    }
  }

  if (!list.some((m) => m.isDefault) && list.length) {
    list[0].isDefault = true;
  }
  return list;
}

function maskSecret(key) {
  const s = trimStr(key);
  if (!s) return "";
  if (s.length <= 8) return `${s.slice(0, 2)}****`;
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

async function probeExternalMagpieGateway({
  baseUrl = DEFAULT_EXTERNAL_MAGPIE_URL,
  apiKey = "magpie",
  fetchImpl = globalThis.fetch,
  timeoutMs = 2_500,
} = {}) {
  const cleanBase = stripTrailingSlash(baseUrl) || DEFAULT_EXTERNAL_MAGPIE_URL;
  const endpoint = cleanBase.endsWith("/models") ? cleanBase : `${cleanBase}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetchImpl(endpoint, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${trimStr(apiKey) || "magpie"}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { reachable: false, baseUrl: cleanBase, models: [], error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const models = (Array.isArray(data?.data) ? data.data : [])
      .map((item) => trimStr(item?.id))
      .filter(Boolean);
    return {
      reachable: true,
      baseUrl: cleanBase,
      models,
      error: "",
    };
  } catch (error) {
    return {
      reachable: false,
      baseUrl: cleanBase,
      models: [],
      error: controller.signal.aborted ? "本机 127.0.0.1:3425 未检测到运行中的 Magpie 客户端" : (error.message || String(error)),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Discovers local environment / CLI membership hints without exposing plaintext secrets to the renderer.
 * When `includeSecrets` is true (main process internal import only), includes raw `apiKey` for one-click import.
 */
async function discoverLocalMembershipSources({
  env = process.env,
  homeDir = os.homedir(),
  fetchImpl = globalThis.fetch,
  includeSecrets = false,
} = {}) {
  const discovered = [];
  const external = await probeExternalMagpieGateway({ fetchImpl }).catch(() => ({ reachable: false, models: [] }));
  if (external.reachable && external.models.length) {
    discovered.push({
      sourceId: "local_magpie_daemon",
      preset: "external_magpie",
      name: "本机 Magpie 客户端网关",
      baseUrl: external.baseUrl,
      defaultModel: external.models[0] || "",
      models: external.models.slice(0, 24),
      keyMask: "magpie",
      origin: "127.0.0.1:3425 在线网关",
      ...(includeSecrets ? { apiKey: "magpie" } : {}),
    });
  }

  // App data only indicates local use. Never inspect OAuth data or browser sessions.
  const geminiDir = path.join(homeDir, ".gemini");
  const gemini = {
    antigravity: fs.existsSync(path.join(geminiDir, "antigravity")),
    cli: ["settings.json", "google_accounts.json", "oauth_creds.json"].some(
      (file) => fs.existsSync(path.join(geminiDir, file)),
    ),
    gatewayModels: external.models.filter((model) => /(?:^|[/:_-])gemini(?:$|[-_/.])/i.test(model)).slice(0, 24),
  };
  let geminiEnv = {};
  try {
    const file = path.join(geminiDir, ".env");
    if (fs.statSync(file).size <= 65536) geminiEnv = require("node:util").parseEnv(fs.readFileSync(file, "utf8"));
  } catch {}
  const envCandidates = [
    { envKeys: ["GEMINI_API_KEY", "GOOGLE_API_KEY"], preset: "gemini_api", name: "Gemini API" },
    { envKeys: ["ARK_CODING_API_KEY", "ARK_API_KEY", "VOLCENGINE_API_KEY"], preset: "doubao_coding", name: "环境变量 · 豆包火山会员" },
    { envKeys: ["KIMI_CODE_API_KEY", "KIMI_API_KEY", "MOONSHOT_API_KEY"], preset: "kimi_code_cn", name: "环境变量 · Kimi 会员" },
    { envKeys: ["GLM_CODING_API_KEY", "ZHIPU_API_KEY", "GLM_API_KEY"], preset: "glm_coding_cn", name: "环境变量 · 智谱 GLM 会员" },
    { envKeys: ["MINIMAX_CODING_API_KEY", "MINIMAX_API_KEY"], preset: "minimax_coding_cn", name: "环境变量 · MiniMax 会员" },
    { envKeys: ["BAILIAN_TOKEN_PLAN_KEY", "DASHSCOPE_API_KEY"], preset: "bailian_plan", name: "环境变量 · 百炼会员" },
  ];

  for (const item of envCandidates) {
    const direct = item.envKeys.find((k) => trimStr(env[k]));
    const matchedEnv = direct || (item.preset === "gemini_api" && item.envKeys.find((k) => trimStr(geminiEnv[k])));
    if (!matchedEnv) continue;
    const secret = trimStr((direct ? env : geminiEnv)[matchedEnv]);
    const presetMeta = getMagpiePlanPreset(item.preset);
    discovered.push({
      sourceId: `${direct ? "env" : "gemini_file"}_${matchedEnv.toLowerCase()}`,
      preset: item.preset,
      name: item.name,
      baseUrl: resolveAccountBaseUrl({ preset: item.preset }),
      defaultModel: presetMeta.defaultModel,
      models: [...presetMeta.models],
      keyMask: maskSecret(secret),
      origin: `${direct ? "系统环境变量" : "~/.gemini/.env"} ${matchedEnv}`,
      ...(includeSecrets ? { apiKey: secret } : {}),
    });
  }

  // Check local Kimi CLI config (~/.kimi/config.toml) if present
  try {
    const kimiConfigPath = path.join(homeDir, ".kimi", "config.toml");
    if (fs.existsSync(kimiConfigPath)) {
      const rawToml = fs.readFileSync(kimiConfigPath, "utf8");
      const keyMatch = rawToml.match(/^\s*api_key\s*=\s*["']([^"'\r\n]+)["']/mu);
      if (keyMatch && trimStr(keyMatch[1])) {
        const secret = trimStr(keyMatch[1]);
        const presetMeta = MAGPIE_PLAN_PRESETS.kimi_code_cn;
        discovered.push({
          sourceId: "cli_kimi_config",
          preset: "kimi_code_cn",
          name: "本机 Kimi CLI 会员凭证",
          baseUrl: presetMeta.chatUrl,
          defaultModel: presetMeta.defaultModel,
          models: [...presetMeta.models],
          keyMask: maskSecret(secret),
          origin: "~/.kimi/config.toml",
          ...(includeSecrets ? { apiKey: secret } : {}),
        });
      }
    }
  } catch {}

  return {
    externalMagpie: {
      reachable: Boolean(external.reachable),
      baseUrl: external.baseUrl || DEFAULT_EXTERNAL_MAGPIE_URL,
      modelCount: (external.models || []).length,
      models: (external.models || []).slice(0, 24),
    },
    gemini,
    items: discovered,
  };
}

// Resolve selected sources in the main process only. Never send scanned keys to edited URLs.
async function resolveScannedAccounts(input, options = {}) {
  const accounts = input?.magpie?.accounts;
  if (!Array.isArray(accounts) || !accounts.some((a) => a?.sourceId)) return input;
  const { items } = await discoverLocalMembershipSources({ ...options, includeSecrets: true });
  const resolved = accounts.map((acc) => {
    if (!acc?.sourceId) return acc;
    const item = items.find((i) => i.sourceId === acc.sourceId && i.preset === acc.preset);
    if (!item || !item.apiKey) throw new Error("本机配置已变化，请重新检测后再试。");
    if (acc.baseUrl && acc.baseUrl !== item.baseUrl) throw new Error("使用本机密钥时不能更改服务地址，请手动填写新密钥。");
    return { ...acc, baseUrl: item.preset === "external_magpie" ? item.baseUrl : "", protocol: "auto", apiKey: item.apiKey };
  });
  return { ...input, magpie: { ...input.magpie, accounts: resolved } };
}

/**
 * End-to-end verification through a temporary in-memory MagpieReverseProxyServer:
 * tests actual OpenAI Responses -> Upstream (Chat / Anthropic / Responses) translation for each enabled account.
 */
async function testMagpiePoolConnection(magpieConfig, { fetchImpl = globalThis.fetch, timeoutMs = 20_000 } = {}) {
  const enabledAccounts = (Array.isArray(magpieConfig?.accounts) ? magpieConfig.accounts : [])
    .filter((acc) => acc && acc.enabled !== false);
  if (!enabledAccounts.length) {
    return {
      ok: false,
      latencyMs: null,
      message: "请先添加并启用至少一个连接。",
      details: [],
    };
  }

  const proxy = new MagpieReverseProxyServer({ magpieConfig, fetchImpl });
  const baseUrl = await proxy.start();
  const details = [];

  try {
    for (const acc of enabledAccounts) {
      const preset = getMagpiePlanPreset(acc.preset);
      const label = trimStr(acc.name) || preset.shortLabel;
      const models = getAccountModels(acc);
      const pinned = trimStr(magpieConfig.defaultModel);
      const firstModel = pinned.startsWith(acc.id + "/") ? pinned.slice(acc.id.length + 1) : trimStr(acc.defaultModel) || models[0] || "";
      if (!trimStr(acc.apiKey) && acc.preset !== "external_magpie") {
        details.push({
          id: acc.id,
          label,
          ok: false,
          latencyMs: 0,
          message: `${label}：尚未填写会员密钥`,
        });
        continue;
      }
      if (!firstModel) {
        details.push({
          id: acc.id,
          label,
          ok: false,
          latencyMs: 0,
          message: `${label}：尚未指定模型 ID（如为本机 Magpie 网关，请先点“同步模型”或填写模型名）`,
        });
        continue;
      }

      const compositeModel = buildMagpieAccountModelId(acc, firstModel);
      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      timer.unref?.();
      try {
        // Isolate single-account config during individual probe so we test each account honestly
        proxy.updateConfig({ ...magpieConfig, accounts: [acc] });
        const res = await fetchImpl(`${baseUrl}/responses`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${proxy.authToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: compositeModel,
            input: "Reply with OK only.",
            max_output_tokens: acc.preset === "gemini_api" ? 512 : 32,
            stream: false,
          }),
          signal: controller.signal,
        });
        const latencyMs = Date.now() - startedAt;
        const text = await res.text();
        let parsed = null;
        try { parsed = text ? JSON.parse(text) : null; } catch {}
        const replied = parsed?.output?.some?.((entry) => entry.content?.some?.((part) => trimStr(part.text)));
        if (!res.ok || parsed?.error || !replied) {
          const msg = (parsed?.error?.message || (res.ok ? "未收到有效回复，请检查模型或服务地址。" : `HTTP ${res.status}`))
            .toString().replaceAll(acc.apiKey || "\0", "[已隐藏]").slice(0, 180);
          details.push({ id: acc.id, label, ok: false, latencyMs, model: firstModel, message: `${label} (${firstModel}) 失败：${msg}` });
        } else {
          const proto = resolveAccountProtocol(acc);
          details.push({
            id: acc.id,
            label,
            ok: true,
            latencyMs,
            model: firstModel,
            message: `${label} (${firstModel} · ${proto.toUpperCase()} 反代 → Responses，${latencyMs}ms) 连通`,
          });
        }
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        details.push({
          id: acc.id,
          label,
          ok: false,
          latencyMs,
          model: firstModel,
          message: `${label} (${firstModel}) 异常：${controller.signal.aborted ? "连接超时" : (error.message || String(error))}`,
        });
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    await proxy.close();
  }

  const passed = details.filter((d) => d.ok);
  const summary = details.map((d) => d.message).join("；");
  return {
    ok: passed.length > 0,
    latencyMs: passed[0]?.latencyMs ?? details[0]?.latencyMs ?? null,
    model: passed[0]?.model || details[0]?.model || "",
    message: passed.length === details.length
      ? `会员反代网关测试全部通过（${passed.length}/${details.length}）：${summary}`
      : passed.length > 0
        ? `会员反代网关可用（${passed.length}/${details.length} 个会员连通，故障转移已生效）：${summary}`
        : `会员反代网关连接未通过：${summary}`,
    details,
  };
}

module.exports = {
  MAGPIE_AUTO_MODEL_ID,
  DEFAULT_EXTERNAL_MAGPIE_URL,
  MAGPIE_ROUTING_STRATEGIES,
  MAGPIE_REASONING_EFFORTS,
  MAGPIE_PLAN_PRESETS,
  DOUBAO_RATIO_2K_SIZES,
  MagpieReverseProxyServer,
  getMagpiePlanPreset,
  getAccountModels,
  resolveAccountProtocol,
  resolveAccountBaseUrl,
  buildMagpieAccountModelId,
  buildMagpieCatalogModels,
  parseResponsesRequest,
  mendInputItems,
  fixKimiJsonSchema,
  isKimiLockedSamplingModel,
  unwrapZhipuRefusalEnvelope,
  cleanStructuredJsonText,
  probeExternalMagpieGateway,
  discoverLocalMembershipSources,
  resolveScannedAccounts,
  testMagpiePoolConnection,
};
