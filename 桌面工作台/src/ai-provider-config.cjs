const fs = require("node:fs");
const path = require("node:path");
const {
  DEFAULT_EXTERNAL_MAGPIE_URL,
  MAGPIE_AUTO_MODEL_ID,
  MAGPIE_PLAN_PRESETS,
  MAGPIE_ROUTING_STRATEGIES,
  buildMagpieCatalogModels,
  getAccountModels,
  getMagpiePlanPreset,
} = require("./magpie-proxy-gateway.cjs");

const CONFIG_SCHEMA_VERSION = 2;
const DEFAULT_MINIMAX_CN_BASE_URL = "https://api.minimax.cn/v1";
const DEFAULT_MINIMAX_GLOBAL_BASE_URL = "https://api.minimax.io/v1";
const DEFAULT_MINIMAX_CONTEXT_WINDOW = 524_288;
const DEFAULT_MINIMAX_IMAGE_TIMEOUT_MS = 660_000;
const DEFAULT_DOUBAO_IMAGE_BASE_URL = "https://ark.cn-beijing.volces.com/api/plan/v3";

const MINIMAX_REGIONS = Object.freeze({
  cn: {
    id: "cn",
    label: "国内站 (api.minimax.cn)",
    baseUrl: DEFAULT_MINIMAX_CN_BASE_URL,
  },
  global: {
    id: "global",
    label: "国际站 (api.minimax.io)",
    baseUrl: DEFAULT_MINIMAX_GLOBAL_BASE_URL,
  },
});

const MINIMAX_LLM_EFFORTS = Object.freeze([
  { id: "low", description: "轻量思考，响应更快" },
  { id: "medium", description: "均衡思考与速度" },
  { id: "high", description: "深度推理，适合复杂视频与代码任务" },
  { id: "xhigh", description: "极限思考深度" },
]);

const MINIMAX_LLM_MODELS = Object.freeze([
  {
    id: "MiniMax-M4",
    model: "MiniMax-M4",
    displayName: "MiniMax-M4",
    description: "MiniMax 旗舰多模态大语言模型（1M 上下文，原生支持 OpenAI Responses API 与推理）",
    isDefault: true,
    supportedReasoningEfforts: MINIMAX_LLM_EFFORTS,
    defaultReasoningEffort: "high",
    serviceTiers: [],
    defaultServiceTier: null,
  },
  {
    id: "MiniMax-M4-Highspeed",
    model: "MiniMax-M4-Highspeed",
    displayName: "MiniMax-M4-Highspeed",
    description: "MiniMax-M4 高速版，同等能力下输出速度提升约 2-3 倍",
    isDefault: false,
    supportedReasoningEfforts: MINIMAX_LLM_EFFORTS,
    defaultReasoningEffort: "high",
    serviceTiers: [],
    defaultServiceTier: null,
  },
  {
    id: "MiniMax-M3.1-Flash",
    model: "MiniMax-M3.1-Flash",
    displayName: "MiniMax-M3.1-Flash",
    description: "多模态编程与高性价比推理模型（1M 上下文，支持可调思考深度）",
    isDefault: false,
    supportedReasoningEfforts: MINIMAX_LLM_EFFORTS,
    defaultReasoningEffort: "medium",
    serviceTiers: [],
    defaultServiceTier: null,
  },
  {
    id: "MiniMax-M3",
    model: "MiniMax-M3",
    displayName: "MiniMax-M3",
    description: "MiniMax M3 系列通用多模态推理模型",
    isDefault: false,
    supportedReasoningEfforts: MINIMAX_LLM_EFFORTS,
    defaultReasoningEffort: "medium",
    serviceTiers: [],
    defaultServiceTier: null,
  },
]);

const MINIMAX_IMAGE_MODELS = Object.freeze([
  {
    id: "MiniMax-H3-Image",
    displayName: "MiniMax-H3-Image",
    description: "MiniMax 旗舰原生高清生图与图像编辑模型（支持 1K/2K/4K 与 1-16 张参考图）",
    isDefault: true,
  },
  {
    id: "MiniMax-H3-Image-Highspeed",
    displayName: "MiniMax-H3-Image-Highspeed",
    description: "MiniMax-H3-Image 极速版，参数与能力一致，出图更快",
    isDefault: false,
  },
]);

const DOUBAO_IMAGE_MODELS = Object.freeze([
  {
    id: "doubao-seedream-5.5",
    displayName: "豆包 Seedream 5.5（旗舰生图 / 改图）",
    description: "火山方舟 Agent Plan 会员可用旗舰生图与多参考图融合模型",
    isDefault: true,
  },
  {
    id: "doubao-seedream-5-0-pro",
    displayName: "豆包 Seedream 5.0 Pro",
    description: "高精细度生图与画面排版模型",
    isDefault: false,
  },
  {
    id: "doubao-seedream-5.0-flash",
    displayName: "豆包 Seedream 5.0 Flash（极速）",
    description: "高速生图与多图参考编辑模型",
    isDefault: false,
  },
]);

const MINIMAX_IMAGE_AREAS = Object.freeze(["4K", "2K", "1K"]);

function trimString(value) {
  return String(value ?? "").trim();
}

function normalizeBaseUrl(value, fallback = "") {
  const raw = trimString(value) || fallback;
  if (!raw) return "";
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`API 地址格式无效：${raw}`);
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error(`API 地址仅支持 http:// 或 https://：${raw}`);
  }
  return raw.replace(/\/+$/u, "");
}

function normalizeModelList(values) {
  const source = Array.isArray(values)
    ? values
    : String(values || "")
      .split(/[\r\n,，]+/u);
  const seen = new Set();
  const result = [];
  for (const item of source) {
    const id = trimString(item);
    if (!id || seen.has(id)) continue;
    if (/[\r\n\0"\\]/u.test(id)) throw new Error(`模型名称包含非法字符：${id}`);
    seen.add(id);
    result.push(id);
  }
  return result;
}

function normalizeWireApi(value) {
  const normalized = trimString(value).toLowerCase();
  if (normalized === "chat" || normalized === "chat_completions") return "chat";
  return "responses";
}

function normalizeMagpieProtocol(value) {
  const normalized = trimString(value).toLowerCase();
  if (["auto", "chat", "anthropic", "responses"].includes(normalized)) return normalized;
  return "auto";
}

function normalizeMagpieRoutingStrategy(value) {
  const normalized = trimString(value).toLowerCase();
  if (MAGPIE_ROUTING_STRATEGIES.some((entry) => entry.id === normalized)) return normalized;
  return "order";
}

function normalizeMagpieAccountId(value, index = 0, usedIds = new Set()) {
  const cleaned = trimString(value).replace(/[^a-zA-Z0-9_-]+/gu, "").slice(0, 40);
  let candidate = cleaned || `mp_${index + 1}`;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${cleaned || `mp_${index + 1}`}_${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

function normalizeContextWindow(value, fallback = DEFAULT_MINIMAX_CONTEXT_WINDOW) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 8192) return fallback;
  return Math.min(2_000_000, Math.round(numeric));
}

function normalizeProviderId(value) {
  const normalized = trimString(value).toLowerCase();
  if (normalized === "antigravity" || normalized === "minimax" || normalized === "magpie" || normalized === "custom") return normalized;
  return "codex";
}

function normalizeAntigravityEffort(value) {
  const normalized = trimString(value).toLowerCase();
  if (["low", "medium", "high", "xhigh"].includes(normalized)) return normalized;
  return "high";
}

function normalizeImageProviderMode(value) {
  const normalized = trimString(value).toLowerCase();
  if (["auto", "codex", "minimax", "doubao", "custom"].includes(normalized)) return normalized;
  return "auto";
}

function normalizeMinimaxRegion(value) {
  return trimString(value).toLowerCase() === "global" ? "global" : "cn";
}

function normalizeImageArea(value) {
  const normalized = trimString(value).toUpperCase();
  return MINIMAX_IMAGE_AREAS.includes(normalized) ? normalized : "4K";
}

function createDefaultProviderConfig() {
  return {
    version: CONFIG_SCHEMA_VERSION,
    llmProvider: "codex",
    imageProvider: "auto",
    antigravity: {
      cliPath: "",
      defaultModel: "gemini-4-neon",
      reasoningEffort: "high",
    },
    minimax: {
      region: "cn",
      baseUrl: DEFAULT_MINIMAX_CN_BASE_URL,
      apiKey: "",
      defaultModel: "MiniMax-M4",
      customModels: [],
      contextWindow: DEFAULT_MINIMAX_CONTEXT_WINDOW,
      imageModel: "MiniMax-H3-Image",
      imageArea: "4K",
      imageApiKey: "",
      imageBaseUrl: "",
    },
    magpie: {
      routingStrategy: "order",
      defaultModel: MAGPIE_AUTO_MODEL_ID,
      accounts: [],
      doubaoImageModel: DOUBAO_IMAGE_MODELS[0].id,
      doubaoImageArea: "2K",
      doubaoImageBaseUrl: "",
      doubaoImageApiKey: "",
    },
    custom: {
      name: "自定义兼容 API",
      baseUrl: "",
      apiKey: "",
      wireApi: "responses",
      defaultModel: "",
      models: [],
      contextWindow: 262_144,
    },
    customImage: {
      name: "自定义生图 API",
      baseUrl: "",
      apiKey: "",
      model: "",
      size: "2048x1152",
    },
    updatedAt: "",
  };
}

function maskApiKey(value) {
  const key = trimString(value);
  if (!key) return "";
  if (key.length <= 8) return `${key.slice(0, 2)}****`;
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}

function normalizeProviderConfig(input = {}, existing = null) {
  const defaults = createDefaultProviderConfig();
  const base = existing ? {
    ...defaults,
    ...existing,
    antigravity: { ...defaults.antigravity, ...(existing.antigravity || {}) },
    minimax: { ...defaults.minimax, ...(existing.minimax || {}) },
    magpie: {
      ...defaults.magpie,
      ...(existing.magpie || {}),
      accounts: Array.isArray(existing.magpie?.accounts) ? existing.magpie.accounts : [],
    },
    custom: { ...defaults.custom, ...(existing.custom || {}) },
    customImage: { ...defaults.customImage, ...(existing.customImage || {}) },
  } : defaults;

  const rawAntigravity = input.antigravity && typeof input.antigravity === "object" ? input.antigravity : {};
  const rawMinimax = input.minimax && typeof input.minimax === "object" ? input.minimax : {};
  const rawMagpie = input.magpie && typeof input.magpie === "object" ? input.magpie : {};
  const rawCustom = input.custom && typeof input.custom === "object" ? input.custom : {};
  const rawCustomImage = input.customImage && typeof input.customImage === "object" ? input.customImage : {};

  const region = normalizeMinimaxRegion(rawMinimax.region ?? base.minimax.region);
  const regionDefaultUrl = MINIMAX_REGIONS[region].baseUrl;
  const rawMinimaxBaseUrl = rawMinimax.baseUrl !== undefined ? trimString(rawMinimax.baseUrl) : base.minimax.baseUrl;
  const minimaxBaseUrl = normalizeBaseUrl(rawMinimaxBaseUrl || regionDefaultUrl, regionDefaultUrl);

  const resolveKey = (incomingValue, clearFlag, fallbackValue) => {
    if (incomingValue !== undefined && incomingValue !== null) {
      const trimmed = trimString(incomingValue);
      if (trimmed) return trimmed;
    }
    if (clearFlag === true) return "";
    return trimString(fallbackValue);
  };

  const minimaxCustomModels = rawMinimax.customModels !== undefined
    ? normalizeModelList(rawMinimax.customModels)
    : normalizeModelList(base.minimax.customModels);
  const minimaxAllModelIds = [...MINIMAX_LLM_MODELS.map((m) => m.id), ...minimaxCustomModels];
  const requestedMinimaxModel = trimString(rawMinimax.defaultModel ?? base.minimax.defaultModel);
  const minimaxDefaultModel = minimaxAllModelIds.includes(requestedMinimaxModel)
    ? requestedMinimaxModel
    : MINIMAX_LLM_MODELS[0].id;

  const requestedMinimaxImageModel = trimString(rawMinimax.imageModel ?? base.minimax.imageModel);
  const minimaxImageModel = requestedMinimaxImageModel || MINIMAX_IMAGE_MODELS[0].id;

  // Normalize Magpie membership pool accounts while preserving saved keys by account id
  const existingAccountsById = new Map(
    (Array.isArray(base.magpie.accounts) ? base.magpie.accounts : [])
      .filter((acc) => acc && trimString(acc.id))
      .map((acc) => [trimString(acc.id), acc]),
  );
  const sourceAccounts = Array.isArray(rawMagpie.accounts)
    ? rawMagpie.accounts
    : (Array.isArray(base.magpie.accounts) ? base.magpie.accounts : []);
  const usedAccountIds = new Set();
  const normalizedMagpieAccounts = [];

  for (let idx = 0; idx < sourceAccounts.length; idx += 1) {
    const rawAcc = sourceAccounts[idx];
    if (!rawAcc || typeof rawAcc !== "object") continue;
    const rawId = trimString(rawAcc.id);
    const prevAcc = rawId ? existingAccountsById.get(rawId) : null;
    const accountId = normalizeMagpieAccountId(rawId || prevAcc?.id || "", idx, usedAccountIds);
    const presetMeta = getMagpiePlanPreset(rawAcc.preset ?? prevAcc?.preset);
    const rawAccBaseUrl = rawAcc.baseUrl !== undefined ? trimString(rawAcc.baseUrl) : trimString(prevAcc?.baseUrl);
    const accBaseUrl = rawAccBaseUrl ? normalizeBaseUrl(rawAccBaseUrl) : "";
    const accModels = rawAcc.models !== undefined
      ? normalizeModelList(rawAcc.models)
      : normalizeModelList(prevAcc?.models);
    const requestedAccDefault = trimString(rawAcc.defaultModel ?? prevAcc?.defaultModel);
    const accDefaultModel = requestedAccDefault || accModels[0] || presetMeta.defaultModel || "";
    const resolvedAccKey = resolveKey(
      rawAcc.apiKey,
      rawAcc.clearApiKey,
      (prevAcc?.preset === presetMeta.id ? prevAcc.apiKey : undefined) ?? (presetMeta.id === "external_magpie" ? "magpie" : ""),
    );

    normalizedMagpieAccounts.push({
      id: accountId,
      preset: presetMeta.id,
      name: trimString(rawAcc.name ?? prevAcc?.name) || presetMeta.shortLabel,
      enabled: rawAcc.enabled !== undefined ? Boolean(rawAcc.enabled) : (prevAcc ? prevAcc.enabled !== false : true),
      protocol: normalizeMagpieProtocol(rawAcc.protocol ?? prevAcc?.protocol ?? "auto"),
      baseUrl: accBaseUrl,
      apiKey: resolvedAccKey,
      defaultModel: accDefaultModel,
      models: accModels,
    });
  }

  const magpieRoutingStrategy = normalizeMagpieRoutingStrategy(
    rawMagpie.routingStrategy ?? base.magpie.routingStrategy,
  );
  const requestedMagpieDefault = trimString(rawMagpie.defaultModel ?? base.magpie.defaultModel) || MAGPIE_AUTO_MODEL_ID;
  const doubaoImageBaseInput = rawMagpie.doubaoImageBaseUrl !== undefined
    ? trimString(rawMagpie.doubaoImageBaseUrl)
    : trimString(base.magpie.doubaoImageBaseUrl);
  const doubaoImageBaseUrl = doubaoImageBaseInput ? normalizeBaseUrl(doubaoImageBaseInput) : "";
  const requestedDoubaoImageModel = trimString(rawMagpie.doubaoImageModel ?? base.magpie.doubaoImageModel);
  const doubaoImageModel = requestedDoubaoImageModel || DOUBAO_IMAGE_MODELS[0].id;

  const customModels = rawCustom.models !== undefined
    ? normalizeModelList(rawCustom.models)
    : normalizeModelList(base.custom.models);
  const requestedCustomDefault = trimString(rawCustom.defaultModel ?? base.custom.defaultModel);
  const mergedCustomModels = requestedCustomDefault && !customModels.includes(requestedCustomDefault)
    ? [requestedCustomDefault, ...customModels]
    : customModels;
  const customDefaultModel = requestedCustomDefault || mergedCustomModels[0] || "";

  const customBaseUrlInput = rawCustom.baseUrl !== undefined ? trimString(rawCustom.baseUrl) : base.custom.baseUrl;
  const customBaseUrl = customBaseUrlInput ? normalizeBaseUrl(customBaseUrlInput) : "";

  const customImageBaseUrlInput = rawCustomImage.baseUrl !== undefined
    ? trimString(rawCustomImage.baseUrl)
    : base.customImage.baseUrl;
  const customImageBaseUrl = customImageBaseUrlInput ? normalizeBaseUrl(customImageBaseUrlInput) : "";

  const minimaxImageBaseUrlInput = rawMinimax.imageBaseUrl !== undefined
    ? trimString(rawMinimax.imageBaseUrl)
    : base.minimax.imageBaseUrl;
  const minimaxImageBaseUrl = minimaxImageBaseUrlInput ? normalizeBaseUrl(minimaxImageBaseUrlInput) : "";

  const antigravityCliPath = rawAntigravity.cliPath !== undefined
    ? trimString(rawAntigravity.cliPath)
    : trimString(base.antigravity?.cliPath);
  const antigravityDefaultModel = trimString(rawAntigravity.defaultModel ?? base.antigravity?.defaultModel) || "gemini-4-neon";
  const antigravityReasoningEffort = normalizeAntigravityEffort(
    rawAntigravity.reasoningEffort ?? base.antigravity?.reasoningEffort,
  );

  return {
    version: CONFIG_SCHEMA_VERSION,
    llmProvider: normalizeProviderId(input.llmProvider ?? base.llmProvider),
    imageProvider: normalizeImageProviderMode(input.imageProvider ?? base.imageProvider),
    antigravity: {
      cliPath: antigravityCliPath,
      defaultModel: antigravityDefaultModel,
      reasoningEffort: antigravityReasoningEffort,
    },
    minimax: {
      region,
      baseUrl: minimaxBaseUrl,
      apiKey: resolveKey(rawMinimax.apiKey, rawMinimax.clearApiKey, base.minimax.apiKey),
      defaultModel: minimaxDefaultModel,
      customModels: minimaxCustomModels,
      contextWindow: normalizeContextWindow(rawMinimax.contextWindow ?? base.minimax.contextWindow, DEFAULT_MINIMAX_CONTEXT_WINDOW),
      imageModel: minimaxImageModel,
      imageArea: normalizeImageArea(rawMinimax.imageArea ?? base.minimax.imageArea),
      imageApiKey: resolveKey(rawMinimax.imageApiKey, rawMinimax.clearImageApiKey, base.minimax.imageApiKey),
      imageBaseUrl: minimaxImageBaseUrl,
    },
    magpie: {
      routingStrategy: magpieRoutingStrategy,
      defaultModel: requestedMagpieDefault,
      accounts: normalizedMagpieAccounts,
      doubaoImageModel,
      doubaoImageArea: normalizeImageArea(rawMagpie.doubaoImageArea ?? base.magpie.doubaoImageArea ?? "2K"),
      doubaoImageBaseUrl,
      doubaoImageApiKey: resolveKey(
        rawMagpie.doubaoImageApiKey,
        rawMagpie.clearDoubaoImageApiKey,
        base.magpie.doubaoImageApiKey,
      ),
    },
    custom: {
      name: trimString(rawCustom.name ?? base.custom.name) || "自定义兼容 API",
      baseUrl: customBaseUrl,
      apiKey: resolveKey(rawCustom.apiKey, rawCustom.clearApiKey, base.custom.apiKey),
      wireApi: normalizeWireApi(rawCustom.wireApi ?? base.custom.wireApi),
      defaultModel: customDefaultModel,
      models: mergedCustomModels,
      contextWindow: normalizeContextWindow(rawCustom.contextWindow ?? base.custom.contextWindow, 262_144),
    },
    customImage: {
      name: trimString(rawCustomImage.name ?? base.customImage.name) || "自定义生图 API",
      baseUrl: customImageBaseUrl,
      apiKey: resolveKey(rawCustomImage.apiKey, rawCustomImage.clearApiKey, base.customImage.apiKey),
      model: trimString(rawCustomImage.model ?? base.customImage.model),
      size: trimString(rawCustomImage.size ?? base.customImage.size) || "2048x1152",
    },
    updatedAt: trimString(input.updatedAt) || new Date().toISOString(),
  };
}

function resolveDoubaoImageCredentials(config, env = process.env) {
  const normalized = normalizeProviderConfig(config || {});
  const doubaoAgentAccount = (normalized.magpie.accounts || []).find(
    (acc) => acc.enabled !== false && acc.preset === "doubao_agent" && trimString(acc.apiKey),
  );
  const doubaoAnyAccount = doubaoAgentAccount || (normalized.magpie.accounts || []).find(
    (acc) => acc.enabled !== false && getMagpiePlanPreset(acc.preset).vendor === "doubao" && trimString(acc.apiKey),
  );
  const apiKey = trimString(normalized.magpie.doubaoImageApiKey)
    || trimString(doubaoAnyAccount?.apiKey)
    || trimString(env.ARK_IMAGE_API_KEY)
    || trimString(env.ARK_API_KEY);
  const baseUrl = trimString(normalized.magpie.doubaoImageBaseUrl)
    || trimString(doubaoAgentAccount?.baseUrl)
    || DEFAULT_DOUBAO_IMAGE_BASE_URL;
  return {
    apiKey,
    baseUrl,
    model: normalized.magpie.doubaoImageModel || DOUBAO_IMAGE_MODELS[0].id,
    area: normalized.magpie.doubaoImageArea || "2K",
    timeoutMs: DEFAULT_MINIMAX_IMAGE_TIMEOUT_MS,
  };
}

function resolveMinimaxLlmCredentials(config, env = process.env) {
  const normalized = normalizeProviderConfig(config || {});
  const apiKey = trimString(normalized.minimax.apiKey) || trimString(env.MINIMAX_API_KEY);
  const baseUrl = normalized.minimax.baseUrl || MINIMAX_REGIONS[normalized.minimax.region].baseUrl;
  return {
    apiKey,
    baseUrl,
    region: normalized.minimax.region,
    defaultModel: normalized.minimax.defaultModel,
    contextWindow: normalized.minimax.contextWindow,
  };
}

function resolveMinimaxImageCredentials(config, env = process.env) {
  const normalized = normalizeProviderConfig(config || {});
  const magpieMinimaxAcc = (normalized.magpie.accounts || []).find(
    (acc) => acc.enabled !== false && getMagpiePlanPreset(acc.preset).vendor === "minimax" && trimString(acc.apiKey),
  );
  const magpieMinimaxPreset = magpieMinimaxAcc ? getMagpiePlanPreset(magpieMinimaxAcc.preset) : null;
  const apiKey = trimString(normalized.minimax.imageApiKey)
    || trimString(normalized.minimax.apiKey)
    || trimString(magpieMinimaxAcc?.apiKey)
    || trimString(env.MINIMAX_IMAGE_API_KEY)
    || trimString(env.MINIMAX_API_KEY);
  const baseUrl = trimString(normalized.minimax.imageBaseUrl)
    || (trimString(normalized.minimax.imageApiKey) || trimString(normalized.minimax.apiKey)
      ? normalized.minimax.baseUrl
      : trimString(magpieMinimaxPreset?.imageBaseUrl))
    || normalized.minimax.baseUrl
    || MINIMAX_REGIONS[normalized.minimax.region].baseUrl;
  return {
    apiKey,
    baseUrl,
    model: normalized.minimax.imageModel || MINIMAX_IMAGE_MODELS[0].id,
    area: normalized.minimax.imageArea || "4K",
    timeoutMs: DEFAULT_MINIMAX_IMAGE_TIMEOUT_MS,
  };
}

function resolveEffectiveImageProvider(config, env = process.env) {
  const normalized = normalizeProviderConfig(config || {});
  if (normalized.imageProvider !== "auto") return normalized.imageProvider;
  if (normalized.llmProvider === "minimax") return "minimax";
  if (normalized.llmProvider === "magpie") {
    const hasDoubaoAgent = (normalized.magpie.accounts || []).some(
      (acc) => acc.enabled !== false && acc.preset === "doubao_agent" && trimString(acc.apiKey),
    ) || Boolean(trimString(normalized.magpie.doubaoImageApiKey));
    if (hasDoubaoAgent) return "doubao";
    if (resolveMinimaxImageCredentials(normalized, env).apiKey) return "minimax";
    if (normalized.customImage.baseUrl && normalized.customImage.model) return "custom";
    return "codex";
  }
  if (normalized.llmProvider === "antigravity") {
    if (resolveMinimaxImageCredentials(normalized, env).apiKey) return "minimax";
    if (resolveDoubaoImageCredentials(normalized, env).apiKey) return "doubao";
    if (normalized.customImage.baseUrl && normalized.customImage.model) return "custom";
    return "codex";
  }
  if (normalized.llmProvider === "custom") {
    if (normalized.customImage.baseUrl && normalized.customImage.model) return "custom";
    if (resolveMinimaxImageCredentials(normalized, env).apiKey) return "minimax";
    return "codex";
  }
  return "codex";
}

function resolveEffectiveImageRuntime(config, env = process.env) {
  const normalized = normalizeProviderConfig(config || {});
  const provider = resolveEffectiveImageProvider(normalized, env);
  if (provider === "minimax") {
    const creds = resolveMinimaxImageCredentials(normalized, env);
    return {
      provider: "minimax",
      label: `MiniMax 生图 (${creds.model})`,
      configured: Boolean(creds.apiKey && creds.baseUrl),
      missingReason: creds.apiKey ? "" : "尚未配置 MiniMax API Key，无法调用 MiniMax-H3-Image 生图。",
      ...creds,
    };
  }
  if (provider === "doubao") {
    const creds = resolveDoubaoImageCredentials(normalized, env);
    return {
      provider: "doubao",
      label: `豆包 Seedream 会员生图 (${creds.model})`,
      configured: Boolean(creds.apiKey && creds.baseUrl),
      missingReason: creds.apiKey ? "" : "尚未配置豆包 / 火山方舟 Agent Plan 会员密钥，无法调用豆包 Seedream 生图。",
      ...creds,
    };
  }
  if (provider === "custom") {
    const apiKey = trimString(normalized.customImage.apiKey)
      || trimString(normalized.custom.apiKey)
      || trimString(env.WORKBENCH_CUSTOM_IMAGE_API_KEY);
    const baseUrl = trimString(normalized.customImage.baseUrl) || trimString(normalized.custom.baseUrl);
    const model = trimString(normalized.customImage.model);
    const missing = !baseUrl ? "尚未填写自定义生图 API 地址" : !model ? "尚未填写自定义生图模型名称" : !apiKey ? "尚未填写自定义生图 API Key" : "";
    return {
      provider: "custom",
      label: `${normalized.customImage.name || "自定义生图"} (${model || "未指定模型"})`,
      configured: Boolean(apiKey && baseUrl && model),
      missingReason: missing,
      apiKey,
      baseUrl,
      model,
      area: "",
      size: normalized.customImage.size || "2048x1152",
      timeoutMs: DEFAULT_MINIMAX_IMAGE_TIMEOUT_MS,
    };
  }
  return {
    provider: "codex",
    label: "Codex 原生生图 ($imagegen)",
    configured: true,
    missingReason: "",
    apiKey: "",
    baseUrl: "",
    model: "codex-builtin-imagegen",
    area: "",
    timeoutMs: 15 * 60_000,
  };
}

function buildProviderModelCatalog(config) {
  const normalized = normalizeProviderConfig(config || {});
  if (normalized.llmProvider === "minimax") {
    const defaultModel = normalized.minimax.defaultModel || MINIMAX_LLM_MODELS[0].id;
    const curated = MINIMAX_LLM_MODELS.map((entry) => ({
      ...entry,
      supportedReasoningEfforts: entry.supportedReasoningEfforts.map((effort) => ({ ...effort })),
      serviceTiers: [],
      isDefault: entry.id === defaultModel,
    }));
    const curatedIds = new Set(curated.map((entry) => entry.id));
    const extras = (normalized.minimax.customModels || [])
      .filter((id) => !curatedIds.has(id))
      .map((id) => ({
        id,
        model: id,
        displayName: id,
        description: "自定义 MiniMax 模型",
        isDefault: id === defaultModel,
        supportedReasoningEfforts: MINIMAX_LLM_EFFORTS.map((effort) => ({ ...effort })),
        defaultReasoningEffort: "high",
        serviceTiers: [],
        defaultServiceTier: null,
      }));
    const list = [...curated, ...extras];
    if (!list.some((entry) => entry.isDefault) && list.length) list[0].isDefault = true;
    return list;
  }

  if (normalized.llmProvider === "magpie") {
    return buildMagpieCatalogModels(normalized.magpie);
  }

  if (normalized.llmProvider === "custom") {
    const modelIds = normalizeModelList([
      ...(normalized.custom.defaultModel ? [normalized.custom.defaultModel] : []),
      ...(normalized.custom.models || []),
    ]);
    const defaultModel = normalized.custom.defaultModel || modelIds[0] || "";
    return modelIds.map((id) => ({
      id,
      model: id,
      displayName: id,
      description: `${normalized.custom.name || "自定义兼容 API"} 模型`,
      isDefault: id === defaultModel,
      supportedReasoningEfforts: [
        { id: "low", description: "低推理强度" },
        { id: "medium", description: "中推理强度" },
        { id: "high", description: "高推理强度" },
      ],
      defaultReasoningEffort: "medium",
      serviceTiers: [],
      defaultServiceTier: null,
    }));
  }

  return null;
}

function formatTomlInlineTable(entries = {}) {
  const pairs = Object.entries(entries)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}=${JSON.stringify(String(value))}`);
  return `{${pairs.join(",")}}`;
}

function resolveDefaultMcpScriptPath() {
  return path.join(__dirname, "minimax-image-mcp.cjs");
}

function buildCodexLaunchOptions(config, {
  env = process.env,
  nodeExecutable = process.execPath,
  mcpScriptPath = resolveDefaultMcpScriptPath(),
  configFilePath = resolveProviderConfigPath({ env }),
  magpieProxyBaseUrl = "",
  magpieProxyToken = "",
} = {}) {
  const normalized = normalizeProviderConfig(config || {});
  const configOverrides = [];
  const spawnEnv = {};
  let useSearchFlag = true;
  let readyError = "";
  let providerId = "openai";
  let providerLabel = "Codex 原生账号";
  let accountDisplay = "";
  let needsLocalMagpieProxy = false;
  let runtimeKind = "codex-app-server";

  if (normalized.llmProvider === "antigravity") {
    useSearchFlag = false;
    providerId = "antigravity";
    runtimeKind = "antigravity-acp";
    providerLabel = "Google Antigravity 会员";
    accountDisplay = "Google Antigravity 会员";
  } else if (normalized.llmProvider === "minimax") {
    useSearchFlag = false;
    providerId = "minimax";
    const creds = resolveMinimaxLlmCredentials(normalized, env);
    providerLabel = `MiniMax API · ${MINIMAX_REGIONS[creds.region]?.id === "global" ? "国际站" : "国内站"}`;
    accountDisplay = `${providerLabel} (${creds.defaultModel})`;
    if (!creds.apiKey) {
      readyError = "尚未填写 MiniMax API Key。请打开“智能助手连接”填写并保存 MiniMax API Key。";
    } else if (/^\d+$/.test(creds.apiKey)) {
      readyError = "当前填写的是纯数字 ID（如 GroupId 或密钥编号），不是真正的 MiniMax API Key（应以 sk-api-、sk-cp- 或 eyJ 开头）。";
    } else {
      configOverrides.push(
        `model=${JSON.stringify(creds.defaultModel)}`,
        'model_provider="minimax"',
        `model_context_window=${creds.contextWindow}`,
        'model_providers.minimax.name="MiniMax"',
        `model_providers.minimax.base_url=${JSON.stringify(creds.baseUrl)}`,
        'model_providers.minimax.env_key="MINIMAX_API_KEY"',
        'model_providers.minimax.wire_api="responses"',
      );
      spawnEnv.MINIMAX_API_KEY = creds.apiKey;
    }
  } else if (normalized.llmProvider === "magpie") {
    useSearchFlag = false;
    providerId = "magpie";
    const enabledAccounts = (normalized.magpie.accounts || []).filter((acc) => acc.enabled !== false);
    const validAccounts = enabledAccounts.filter(
      (acc) => (trimString(acc.apiKey) || acc.preset === "external_magpie") && getAccountModels(acc).length > 0,
    );
    const names = validAccounts.map((acc) => trimString(acc.name) || getMagpiePlanPreset(acc.preset).shortLabel);
    providerLabel = names.length === 1 ? names[0] : names.length
      ? `多账号 · ${names.slice(0, 2).join(" + ")}${names.length > 2 ? ` 等${names.length}个` : ""}`
      : "会员反代池 (Magpie)";

    if (!enabledAccounts.length) {
      readyError = "请在「智能助手连接」中选择服务，添加并启用至少一个连接。";
    } else if (!validAccounts.length) {
      const missingModelOnly = enabledAccounts.some(
        (acc) => (trimString(acc.apiKey) || acc.preset === "external_magpie") && getAccountModels(acc).length === 0,
      );
      readyError = missingModelOnly
        ? "已启用的 Magpie 网关渠道尚未填写或同步模型列表，请点“同步模型”或填写至少一个模型 ID。"
        : "请在「智能助手连接」中填写所选服务的 API 密钥。";
    } else {
      needsLocalMagpieProxy = true;
      const catalog = buildMagpieCatalogModels(normalized.magpie);
      const defaultEntry = catalog.find((entry) => entry.isDefault) || catalog[0];
      const selectedModelId = defaultEntry?.id || MAGPIE_AUTO_MODEL_ID;
      const maxWindow = Math.max(
        200_000,
        ...validAccounts.map((acc) => getMagpiePlanPreset(acc.preset).contextWindow || 262_144),
      );
      const proxyUrl = trimString(magpieProxyBaseUrl) || DEFAULT_EXTERNAL_MAGPIE_URL;
      const proxyKey = trimString(magpieProxyToken) || "magpie";
      accountDisplay = `${providerLabel} (${defaultEntry?.displayName || selectedModelId})`;

      configOverrides.push(
        `model=${JSON.stringify(selectedModelId)}`,
        'model_provider="magpie"',
        `model_context_window=${maxWindow}`,
        'model_providers.magpie.name="Magpie Membership Reverse Proxy"',
        `model_providers.magpie.base_url=${JSON.stringify(proxyUrl)}`,
        'model_providers.magpie.env_key="MAGPIE_LOCAL_GATEWAY_KEY"',
        'model_providers.magpie.wire_api="responses"',
      );
      spawnEnv.MAGPIE_LOCAL_GATEWAY_KEY = proxyKey;
    }
  } else if (normalized.llmProvider === "custom") {
    useSearchFlag = false;
    providerId = "workbench_custom";
    const apiKey = trimString(normalized.custom.apiKey) || trimString(env.WORKBENCH_CUSTOM_API_KEY);
    const baseUrl = trimString(normalized.custom.baseUrl);
    const model = trimString(normalized.custom.defaultModel);
    const name = trimString(normalized.custom.name) || "自定义兼容 API";
    providerLabel = name;
    accountDisplay = model ? `${name} (${model})` : name;
    if (!baseUrl) {
      readyError = "尚未填写自定义 API 地址（Base URL）。请在“智能助手连接”中补充。";
    } else if (!apiKey) {
      readyError = "尚未填写自定义 API Key。请在“智能助手连接”中补充。";
    } else if (!model) {
      readyError = "尚未填写自定义模型 ID。请在“智能助手连接”中至少配置一个模型 ID。";
    } else {
      configOverrides.push(
        `model=${JSON.stringify(model)}`,
        'model_provider="workbench_custom"',
        `model_context_window=${normalized.custom.contextWindow}`,
        `model_providers.workbench_custom.name=${JSON.stringify(name)}`,
        `model_providers.workbench_custom.base_url=${JSON.stringify(baseUrl)}`,
        'model_providers.workbench_custom.env_key="WORKBENCH_CUSTOM_API_KEY"',
        `model_providers.workbench_custom.wire_api=${JSON.stringify(normalized.custom.wireApi)}`,
      );
      spawnEnv.WORKBENCH_CUSTOM_API_KEY = apiKey;
    }
  }

  const imageRuntime = resolveEffectiveImageRuntime(normalized, env);
  const attachImageMcp = imageRuntime.provider !== "codex" && imageRuntime.configured && Boolean(mcpScriptPath) && fs.existsSync(mcpScriptPath);
  if (attachImageMcp) {
    const mcpEnv = {
      ELECTRON_RUN_AS_NODE: "1",
      AI_WORKBENCH_IMAGE_PROVIDER: imageRuntime.provider,
      AI_WORKBENCH_IMAGE_BASE_URL: imageRuntime.baseUrl,
      AI_WORKBENCH_IMAGE_MODEL: imageRuntime.model,
      AI_WORKBENCH_IMAGE_AREA: imageRuntime.area || "4K",
      AI_WORKBENCH_IMAGE_API_KEY: imageRuntime.apiKey,
      ...(configFilePath ? { AI_WORKBENCH_PROVIDER_CONFIG_FILE: configFilePath } : {}),
    };
    configOverrides.push(
      `mcp_servers.minimax_image.command=${JSON.stringify(nodeExecutable)}`,
      `mcp_servers.minimax_image.args=${JSON.stringify([mcpScriptPath])}`,
      `mcp_servers.minimax_image.env=${formatTomlInlineTable(mcpEnv)}`,
      "mcp_servers.minimax_image.enabled=true",
      "mcp_servers.minimax_image.tool_timeout_sec=660",
    );
  }

  if (configFilePath) {
    spawnEnv.AI_WORKBENCH_PROVIDER_CONFIG_FILE = configFilePath;
  }

  return {
    normalizedConfig: normalized,
    llmProvider: normalized.llmProvider,
    runtimeKind,
    providerId,
    providerLabel,
    accountDisplay,
    useSearchFlag,
    readyError,
    needsLocalMagpieProxy,
    configOverrides,
    spawnEnv,
    imageRuntime,
    attachImageMcp,
    modelCatalog: buildProviderModelCatalog(normalized),
  };
}

function buildImageToolDeveloperNotice(imageRuntime) {
  if (!imageRuntime || imageRuntime.provider === "codex" || !imageRuntime.configured) return "";
  return [
    `[生图引擎配置] 当前工作台已原生接入 ${imageRuntime.label}（MCP 工具组：minimax_image）。`,
    "当任务、规则或提示词要求进行 AI 生图、调用 $imagegen / image_gen、或基于参考图编辑/抠幕预处理时，请直接调用 MCP 工具 `generate_image`（文生图）或 `edit_image`（参考图编辑），并将图片保存为当前任务目录内的真实位图文件（PNG/JPG/WEBP）。",
    "严禁使用 SVG、Canvas 或代码绘图伪造 AI 生图结果。",
  ].join("\n");
}

function resolveProviderConfigPath({ userDataDir = "", env = process.env } = {}) {
  const fromEnv = trimString(env.AI_WORKBENCH_PROVIDER_CONFIG_FILE);
  if (fromEnv) return path.resolve(fromEnv);
  if (trimString(userDataDir)) return path.join(path.resolve(userDataDir), "ai-provider-config.json");
  return path.join(__dirname, "..", ".ai-provider-config.local.json");
}

function loadProviderConfig(options = {}) {
  const filePath = options.filePath || resolveProviderConfigPath(options);
  try {
    if (!fs.existsSync(filePath)) {
      return createDefaultProviderConfig();
    }
    const raw = fs.readFileSync(filePath, "utf8");
    if (!raw.trim()) return createDefaultProviderConfig();
    const parsed = JSON.parse(raw);
    return normalizeProviderConfig(parsed);
  } catch {
    return createDefaultProviderConfig();
  }
}

function saveProviderConfig(input, options = {}) {
  const filePath = options.filePath || resolveProviderConfigPath(options);
  const existing = loadProviderConfig({ filePath });
  const normalized = normalizeProviderConfig(input, existing);
  normalized.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(normalized, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tempPath, filePath);
  return { config: normalized, filePath };
}

function publicProviderConfig(config, env = process.env) {
  const normalized = normalizeProviderConfig(config || {});
  const minimaxLlmKey = trimString(normalized.minimax.apiKey);
  const minimaxEnvKey = trimString(env.MINIMAX_API_KEY);
  const minimaxImageKey = trimString(normalized.minimax.imageApiKey);
  const doubaoImageKey = trimString(normalized.magpie.doubaoImageApiKey);
  const customKey = trimString(normalized.custom.apiKey);
  const customImageKey = trimString(normalized.customImage.apiKey);
  const effectiveImage = resolveEffectiveImageRuntime(normalized, env);

  return {
    version: normalized.version,
    llmProvider: normalized.llmProvider,
    imageProvider: normalized.imageProvider,
    antigravity: {
      cliPath: normalized.antigravity.cliPath,
      defaultModel: normalized.antigravity.defaultModel,
      reasoningEffort: normalized.antigravity.reasoningEffort,
    },
    effectiveImageProvider: effectiveImage.provider,
    effectiveImageLabel: effectiveImage.label,
    effectiveImageConfigured: effectiveImage.configured,
    effectiveImageMissingReason: effectiveImage.missingReason,
    minimax: {
      region: normalized.minimax.region,
      baseUrl: normalized.minimax.baseUrl,
      hasApiKey: Boolean(minimaxLlmKey || minimaxEnvKey),
      apiKeySource: minimaxLlmKey ? "saved" : minimaxEnvKey ? "env" : "none",
      apiKeyMask: maskApiKey(minimaxLlmKey || minimaxEnvKey),
      defaultModel: normalized.minimax.defaultModel,
      customModels: [...normalized.minimax.customModels],
      contextWindow: normalized.minimax.contextWindow,
      imageModel: normalized.minimax.imageModel,
      imageArea: normalized.minimax.imageArea,
      hasImageApiKey: Boolean(minimaxImageKey),
      imageApiKeyMask: maskApiKey(minimaxImageKey),
      imageBaseUrl: normalized.minimax.imageBaseUrl,
    },
    magpie: {
      routingStrategy: normalized.magpie.routingStrategy,
      defaultModel: normalized.magpie.defaultModel,
      doubaoImageModel: normalized.magpie.doubaoImageModel,
      doubaoImageArea: normalized.magpie.doubaoImageArea,
      doubaoImageBaseUrl: normalized.magpie.doubaoImageBaseUrl,
      hasDoubaoImageApiKey: Boolean(doubaoImageKey),
      doubaoImageApiKeyMask: maskApiKey(doubaoImageKey),
      accounts: normalized.magpie.accounts.map((acc) => ({
        id: acc.id,
        preset: acc.preset,
        name: acc.name,
        enabled: acc.enabled !== false,
        protocol: acc.protocol,
        baseUrl: acc.baseUrl,
        hasApiKey: Boolean(trimString(acc.apiKey)),
        apiKeyMask: acc.preset === "external_magpie" && acc.apiKey === "magpie"
          ? "magpie（默认本地免密）"
          : maskApiKey(acc.apiKey),
        defaultModel: acc.defaultModel,
        models: [...acc.models],
      })),
    },
    custom: {
      name: normalized.custom.name,
      baseUrl: normalized.custom.baseUrl,
      hasApiKey: Boolean(customKey),
      apiKeyMask: maskApiKey(customKey),
      wireApi: normalized.custom.wireApi,
      defaultModel: normalized.custom.defaultModel,
      models: [...normalized.custom.models],
      contextWindow: normalized.custom.contextWindow,
    },
    customImage: {
      name: normalized.customImage.name,
      baseUrl: normalized.customImage.baseUrl,
      hasApiKey: Boolean(customImageKey),
      apiKeyMask: maskApiKey(customImageKey),
      model: normalized.customImage.model,
      size: normalized.customImage.size,
    },
    presets: {
      minimaxRegions: Object.values(MINIMAX_REGIONS),
      minimaxLlmModels: MINIMAX_LLM_MODELS.map((m) => ({
        id: m.id,
        displayName: m.displayName,
        description: m.description,
      })),
      minimaxImageModels: MINIMAX_IMAGE_MODELS.map((m) => ({ ...m })),
      minimaxImageAreas: [...MINIMAX_IMAGE_AREAS],
      doubaoImageModels: DOUBAO_IMAGE_MODELS.map((m) => ({ ...m })),
      magpieRoutingStrategies: MAGPIE_ROUTING_STRATEGIES.map((s) => ({ ...s })),
      magpiePlanPresets: Object.values(MAGPIE_PLAN_PRESETS).map((p) => ({
        id: p.id,
        vendor: p.vendor,
        label: p.label,
        shortLabel: p.shortLabel,
        badge: p.badge,
        defaultProtocol: p.defaultProtocol,
        responsesUrl: p.responsesUrl,
        chatUrl: p.chatUrl,
        anthropicUrl: p.anthropicUrl,
        imageBaseUrl: p.imageBaseUrl,
        imageModels: [...(p.imageModels || [])],
        defaultModel: p.defaultModel,
        models: [...p.models],
        keyPlaceholder: p.keyPlaceholder,
        keyHintUrl: p.keyHintUrl,
        tip: p.tip,
      })),
    },
    updatedAt: normalized.updatedAt,
  };
}

module.exports = {
  CONFIG_SCHEMA_VERSION,
  DEFAULT_MINIMAX_CN_BASE_URL,
  DEFAULT_MINIMAX_GLOBAL_BASE_URL,
  DEFAULT_MINIMAX_CONTEXT_WINDOW,
  DEFAULT_MINIMAX_IMAGE_TIMEOUT_MS,
  DEFAULT_DOUBAO_IMAGE_BASE_URL,
  MAGPIE_AUTO_MODEL_ID,
  MAGPIE_PLAN_PRESETS,
  MAGPIE_ROUTING_STRATEGIES,
  MINIMAX_REGIONS,
  MINIMAX_LLM_MODELS,
  MINIMAX_IMAGE_MODELS,
  DOUBAO_IMAGE_MODELS,
  MINIMAX_IMAGE_AREAS,
  createDefaultProviderConfig,
  normalizeProviderConfig,
  resolveEffectiveImageProvider,
  resolveEffectiveImageRuntime,
  resolveMinimaxLlmCredentials,
  resolveMinimaxImageCredentials,
  resolveDoubaoImageCredentials,
  buildProviderModelCatalog,
  buildCodexLaunchOptions,
  buildImageToolDeveloperNotice,
  resolveProviderConfigPath,
  loadProviderConfig,
  saveProviderConfig,
  publicProviderConfig,
  maskApiKey,
};
