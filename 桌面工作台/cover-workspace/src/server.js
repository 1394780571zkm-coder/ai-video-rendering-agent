import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { canvasBrief, canvasBriefText } from "./public/creativeCanvasModel.js";
import { fileURLToPath } from "node:url";
import {
  buildCatalog,
  buildFinalPromptPackage,
  buildScriptDeconstructionPackage,
  buildSkillSelectionPackage,
  buildStyleSelectionPackage,
  findAtomicSkills,
  findSkillRequiredDocuments,
  findSkillRootMarkdownDocuments,
  PROJECT_ROOT
} from "./indexer.js";
import {
  SCRIPT_DECONSTRUCTION_RESPONSE_SCHEMA,
  SKILL_SELECTION_RESPONSE_SCHEMA,
  STYLE_SELECTION_RESPONSE_SCHEMA,
  validateFirstPassResponse
} from "./modelContracts.js";
import {
  extractExecutableTemplateVariants,
  extractTemplateVariableGuidance,
  renderFilledGeneralizationTemplate
} from "./generalizationTemplate.js";
import {
  runTemplateFillWithAutomaticRetry
} from "./templateFillRetry.js";
import {
  buildPromptRegenerationMessages,
  REQUESTED_PROMPT_REGENERATION_DIFFERENCE_RATIO
} from "./promptRegeneration.js";
import {
  prependSpecifiedCoverTitle,
  specifiedCoverTitleContract
} from "./titleLock.js";
import {
  inheritRealPersonSharedPromptRules,
  selectRuntimeRuleDocumentsForSkill
} from "./realPersonSharedPromptRules.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HARNESS_ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = process.env.COVER_HARNESS_DATA_DIR || path.join(HARNESS_ROOT, "data");
const RUNS_DIR = path.join(DATA_DIR, "runs");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const IMAGE_MODEL_PACKAGES_DIR = path.join(DATA_DIR, "image-model-packages");
const ROUND1_ANALYSIS_DIR = path.join(DATA_DIR, "round1-analysis");
const CODEX_WORK_DIR = path.join(DATA_DIR, "codex-work");
const API_CONFIG_FILE = process.env.COVER_HARNESS_API_CONFIG_FILE || path.join(DATA_DIR, "api-config.local.json");
const UI_STATE_FILE = process.env.COVER_HARNESS_UI_STATE_FILE || path.join(DATA_DIR, "ui-state.local.json");
const USER_PERSON_DIR = process.env.COVER_HARNESS_USER_PERSON_DIR || path.join(DATA_DIR, "用户本人");
const USER_PERSON_PORTRAIT_FILE = path.join(USER_PERSON_DIR, "高清正面半身照.png");
const USER_PERSON_METADATA_FILE = path.join(USER_PERSON_DIR, "高清正面半身照.json");
const DEFAULT_USER_PERSON_PORTRAIT_FILE = path.join(
  PROJECT_ROOT,
  "自媒体真人出镜原子化技能",
  "本人",
  "正面半身_微笑正常光影_身份锚点.png"
);
const PORT = Number(process.env.PORT || 5177);
const IMAGE_SIZE = process.env.JIEKOU_IMAGE_SIZE || "2048x1536";
const HUMAN_REALISM_DOCUMENT_NAME = "真实人物情绪封面ai提示词.md";
const USER_PERSON_PORTRAIT_PROMPT = "把图片上这个角色生成一张标准的纯正面半身照，一定要完全复刻照片人物的长相";

fs.mkdirSync(RUNS_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(IMAGE_MODEL_PACKAGES_DIR, { recursive: true });
fs.mkdirSync(ROUND1_ANALYSIS_DIR, { recursive: true });
fs.mkdirSync(CODEX_WORK_DIR, { recursive: true });
fs.mkdirSync(USER_PERSON_DIR, { recursive: true });

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif"
};

const COVER_RATIO_OPTIONS = {
  "2048x1536": "4:3",
  "2048x1152": "16:9"
};
const CODEX_APP_SERVER_PROVIDER = "codex-app-server";
let activeCodexBridge = null;

function requireCodexBridge(method) {
  if (!activeCodexBridge || typeof activeCodexBridge[method] !== "function") {
    throw new Error("Codex App Server 桥接尚未就绪，请先完成 Codex 连接。");
  }
  return activeCodexBridge;
}

async function codexAppServerStatus({ refresh = false } = {}) {
  if (!activeCodexBridge || typeof activeCodexBridge.getStatus !== "function") {
    return {
      phase: "unavailable",
      canRun: false,
      message: "Codex App Server 桥接尚未就绪。"
    };
  }
  try {
    return await activeCodexBridge.getStatus({ refresh });
  } catch (error) {
    return {
      phase: "error",
      canRun: false,
      message: error.message || String(error)
    };
  }
}

function normalizeCoverSize(size) {
  if (COVER_RATIO_OPTIONS[size]) return size;
  if (size === "1536x1152" || size === "1536x1024") return "2048x1536";
  return "2048x1536";
}

function coverRatioLabel(size) {
  return COVER_RATIO_OPTIONS[normalizeCoverSize(size)] || "4:3";
}

function coverCanvasFrom(input = {}, config = getApiConfig()) {
  const size = normalizeCoverSize(input.coverCanvas?.imageSize || config.imageSize);
  const aspectRatio = input.coverCanvas?.aspectRatio || coverRatioLabel(size);
  return {
    aspectRatio,
    imageSize: size,
    instruction: `最终封面必须按用户界面选择的 ${aspectRatio} 画布比例构图；参考风格提示词不写死比例，但交给生图模型时必须带入这个比例。`
  };
}

function normalizeCoverCanvas(coverCanvas = {}) {
  const imageSize = normalizeCoverSize(coverCanvas.imageSize);
  const aspectRatio = coverCanvas.aspectRatio || coverRatioLabel(imageSize);
  return {
    ...coverCanvas,
    aspectRatio,
    imageSize,
    instruction:
      coverCanvas.instruction ||
      `最终封面必须按用户界面选择的 ${aspectRatio} 画布比例构图；参考风格提示词不写死比例，但交给生图模型时必须带入这个比例。`
  };
}

const FOCUSED_SELECTION_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["selectedAtomicSkill", "selectedStyle", "coverPlanning", "reasoningSummary", "warnings"],
  properties: {
    selectedAtomicSkill: {
      type: "object",
      additionalProperties: false,
      required: ["name", "folderPath", "selectionReason"],
      properties: {
        name: { type: "string" },
        folderPath: { type: "string" },
        selectionReason: { type: "string" }
      }
    },
    selectedStyle: {
      type: "object",
      additionalProperties: false,
      required: ["name", "fitReason", "notFitBoundaries"],
      properties: {
        name: { type: "string" },
        fitReason: { type: "string" },
        notFitBoundaries: {
          type: "array",
          items: { type: "string" }
        }
      }
    },
    coverPlanning: {
      type: "object",
      additionalProperties: false,
      required: [
        "mainTitle",
        "subtitle",
        "platformTitle",
        "keyNouns",
        "visualLayers",
        "referenceStyleUse",
        "imagePromptDirection"
      ],
      properties: {
        mainTitle: { type: "string" },
        subtitle: { type: "string" },
        platformTitle: { type: "string" },
        keyNouns: {
          type: "array",
          items: { type: "string" }
        },
        visualLayers: { type: "string" },
        referenceStyleUse: { type: "string" },
        imagePromptDirection: { type: "string" }
      }
    },
    reasoningSummary: { type: "string" },
    warnings: {
      type: "array",
      items: { type: "string" }
    }
  }
};

const LEAN_FINAL_PROMPT_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["selectedTemplateVariantId", "templateValues", "reasoningSummary", "warnings"],
  properties: {
    selectedTemplateVariantId: { type: "string" },
    templateValues: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["token", "value"],
        properties: {
          token: { type: "string" },
          value: { type: "string" }
        }
      }
    },
    reasoningSummary: { type: "string" },
    warnings: { type: "array", items: { type: "string" } }
  }
};

const STYLE_REROLL_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["selectedStyle", "coverPlanningAdjustments", "reasoningSummary", "warnings"],
  properties: {
    selectedStyle: {
      type: "object",
      additionalProperties: false,
      required: ["name", "fitReason", "notFitBoundaries"],
      properties: {
        name: { type: "string" },
        fitReason: { type: "string" },
        notFitBoundaries: {
          type: "array",
          items: { type: "string" }
        }
      }
    },
    coverPlanningAdjustments: {
      type: "object",
      additionalProperties: false,
      required: ["referenceStyleUse", "imagePromptDirection"],
      properties: {
        referenceStyleUse: { type: "string" },
        imagePromptDirection: { type: "string" }
      }
    },
    reasoningSummary: { type: "string" },
    warnings: {
      type: "array",
      items: { type: "string" }
    }
  }
};

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload, null, 2));
}

function readApiConfigFile() {
  try {
    return JSON.parse(fs.readFileSync(API_CONFIG_FILE, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return {};
  }
}

function writeApiConfigFile(config) {
  fs.mkdirSync(path.dirname(API_CONFIG_FILE), { recursive: true });
  const imageSize = normalizeCoverSize(config.imageSize || IMAGE_SIZE);
  fs.writeFileSync(API_CONFIG_FILE, JSON.stringify({
    imageSize,
    imageAspectRatio: coverRatioLabel(imageSize),
    oneClickGenerate: savedOneClickGenerate(config.oneClickGenerate)
  }, null, 2), "utf8");
}

const SUPPORTED_UI_MODES = new Set(["real", "nonReal"]);

function writeUiStateFile(state) {
  fs.mkdirSync(path.dirname(UI_STATE_FILE), { recursive: true });
  fs.writeFileSync(UI_STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

function readUiStateFile() {
  try {
    const saved = JSON.parse(fs.readFileSync(UI_STATE_FILE, "utf8").replace(/^\uFEFF/, ""));
    if (SUPPORTED_UI_MODES.has(saved.mode)) return saved;
  } catch {
    // Create the shared record file on first launch or recover from invalid content.
  }
  const initialState = { mode: "real", updatedAt: new Date().toISOString() };
  writeUiStateFile(initialState);
  return initialState;
}

function savedOneClickGenerate(value) {
  if (value === false || value === "false") return false;
  return true;
}

function getApiConfig() {
  const saved = readApiConfigFile();
  return {
    enabled: true,
    connectionMode: "codex",
    imageProvider: CODEX_APP_SERVER_PROVIDER,
    textProvider: CODEX_APP_SERVER_PROVIDER,
    textModel: "codex-default",
    apiTextModel: "codex-default",
    textBaseUrl: "codex-app-server://local",
    imageBaseUrl: "codex-app-server://local",
    imageMode: "auto",
    imageSize: normalizeCoverSize(saved.imageSize || IMAGE_SIZE),
    imageAspectRatio: coverRatioLabel(saved.imageSize || IMAGE_SIZE),
    imageQuality: "high",
    oneClickGenerate: savedOneClickGenerate(saved.oneClickGenerate)
  };
}

// Older copied builds could leave provider names or API keys in this file.
// The embedded workbench keeps only local display preferences.
if (fs.existsSync(API_CONFIG_FILE)) writeApiConfigFile(readApiConfigFile());

async function publicApiConfig({ refresh = false } = {}) {
  const config = getApiConfig();
  return {
    ...config,
    hasTextApiKey: false,
    hasImageApiKey: false,
    codexAppServer: await codexAppServerStatus({ refresh }),
    configPath: API_CONFIG_FILE
  };
}

function textApiConfigured() { return Boolean(activeCodexBridge); }
function imageApiConfigured() { return Boolean(activeCodexBridge); }

function effectiveTextProvider(config = getApiConfig()) {
  return config.textProvider;
}

function missingApiConfigPayload() {
  return {
    status: "api_not_configured",
    enabled: false,
    textProvider: CODEX_APP_SERVER_PROVIDER,
    hasTextApiKey: false,
    hasImageApiKey: false,
    setup: {
      ui: "请先完成宿主工作台的 Codex App Server 连接。",
      configPath: API_CONFIG_FILE
    },
    note: "封面规划和图片生成统一复用宿主 Codex App Server，无需填写 API Key。"
  };
}

function modelChainErrorMessage(error) {
  if (error?.code === "template_fill_incomplete" && error.templateFillAttempts > 1) {
    return `${error.message}。系统已自动重新发送同一篇文章重试 ${error.templateFillAttempts - 1} 次，仍未得到完整结果。`;
  }
  return error?.message || "Codex App Server 任务失败";
}

async function callTextModel({ name, schema, messages, maxTokens = 4096 }) {
  const bridge = requireCodexBridge("runStructuredTask");
  const response = await bridge.runStructuredTask({ name, schema, messages, maxTokens });
  if (response?.parsed && typeof response.parsed === "object") return response;
  if (response && typeof response === "object" && !Array.isArray(response)) {
    return { raw: { provider: CODEX_APP_SERVER_PROVIDER }, parsed: response };
  }
  throw new Error("Codex App Server 没有返回可用的结构化结果。");
}

async function callTextModelText({ messages, maxTokens = 12000 }) {
  const bridge = requireCodexBridge("runTextTask");
  const response = await bridge.runTextTask({ name: "cover_text_task", messages, maxTokens });
  if (typeof response === "string") {
    return { raw: { provider: CODEX_APP_SERVER_PROVIDER }, text: response.trim() };
  }
  const text = String(response?.text ?? response?.content ?? "").trim();
  if (!text) throw new Error("Codex App Server 没有返回可用的文本结果。");
  return { raw: response.raw || { provider: CODEX_APP_SERVER_PROVIDER }, text };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 40_000_000) {
        reject(new Error("request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function decodeTextBuffer(buffer) {
  for (const encoding of ["utf-8", "gb18030"]) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(buffer).replace(/^\uFEFF/, "");
    } catch {
      // Try the next common local document encoding.
    }
  }
  return buffer.toString("utf8").replace(/^\uFEFF/, "");
}

function parseUploadedDocument(payload) {
  const name = String(payload.name || "document");
  const base64 = String(payload.contentBase64 || "");
  const ext = path.extname(name).toLowerCase();
  const supported = new Set([".txt", ".md"]);

  if (!supported.has(ext)) {
    return {
      ok: false,
      error: "unsupported_document_type",
      supported: Array.from(supported)
    };
  }

  const buffer = Buffer.from(base64, "base64");
  const text = decodeTextBuffer(buffer);
  if (!text.trim() || text.includes("\u0000")) {
    return {
      ok: false,
      error: "invalid_or_empty_text_document",
      supported: Array.from(supported)
    };
  }
  return {
    ok: true,
    parser: "node_text",
    name,
    extension: ext,
    text,
    charCount: text.length
  };
}

function assetUrlForPath(filePath) {
  return `/asset?path=${encodeURIComponent(filePath)}`;
}

function safeUploadName(name = "material") {
  const ext = path.extname(name).toLowerCase();
  const base = path.basename(name, ext).replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").slice(0, 80) || "material";
  const safeExt = [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext) ? ext : ".png";
  return `${base}${safeExt}`;
}

function storeUploadedMaterial(payload = {}) {
  const base64 = String(payload.contentBase64 || "");
  if (!base64) return { ok: false, error: "missing_content_base64" };

  const name = String(payload.name || "material.png");
  const safeName = safeUploadName(name);
  const id = `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  const targetDir = path.join(UPLOADS_DIR, id);
  fs.mkdirSync(targetDir, { recursive: true });
  const target = path.join(targetDir, safeName);
  fs.writeFileSync(target, Buffer.from(base64, "base64"));

  return {
    ok: true,
    id,
    name,
    storedName: safeName,
    size: Number(payload.size || 0),
    type: payload.type || mimeTypeForFile(target),
    status: "stored_local_file",
    role: payload.kind || "background",
    path: target,
    assetUrl: assetUrlForPath(target),
    note: payload.note || ""
  };
}

function portraitAssetInfo(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (stat.isFile() && stat.size > 0) {
      return { size: stat.size, updatedAt: stat.mtimeMs };
    }
  } catch {
    // Packaged protected assets can exist only in the encrypted provider.
  }
  const protectedBuffer = protectedAssetBuffer(filePath);
  if (!protectedBuffer?.length) return null;
  let updatedAt = 0;
  try {
    updatedAt = fs.statSync(filePath).mtimeMs;
  } catch {
    updatedAt = 0;
  }
  return { size: protectedBuffer.length, updatedAt };
}

function activeUserPersonPortrait() {
  const customInfo = portraitAssetInfo(USER_PERSON_PORTRAIT_FILE);
  if (customInfo) {
    return {
      ...customInfo,
      path: USER_PERSON_PORTRAIT_FILE,
      source: "user_custom",
      isDefault: false
    };
  }
  const defaultInfo = portraitAssetInfo(DEFAULT_USER_PERSON_PORTRAIT_FILE);
  if (!defaultInfo) return null;
  return {
    ...defaultInfo,
    path: DEFAULT_USER_PERSON_PORTRAIT_FILE,
    source: "built_in_default",
    isDefault: true
  };
}

function userPersonProfile() {
  const activePortrait = activeUserPersonPortrait();
  if (!activePortrait) {
    return {
      exists: false,
      hasCustomPortrait: false,
      usesBuiltInDefault: false,
      folderPath: USER_PERSON_DIR,
      requiredForRealPersonCovers: true,
      canGenerateRealPersonCovers: false
    };
  }
  return {
    exists: true,
    source: activePortrait.source,
    isDefault: activePortrait.isDefault,
    hasCustomPortrait: !activePortrait.isDefault,
    usesBuiltInDefault: activePortrait.isDefault,
    name: path.basename(activePortrait.path),
    path: activePortrait.path,
    folderPath: USER_PERSON_DIR,
    assetUrl: assetUrlForPath(activePortrait.path),
    size: activePortrait.size,
    updatedAt: activePortrait.updatedAt,
    requiredForRealPersonCovers: true,
    canGenerateRealPersonCovers: true
  };
}

function uploadedUserPersonDataUrl(payload = {}) {
  const contentBase64 = String(payload.contentBase64 || "");
  const mimeType = String(payload.type || "").toLowerCase();
  if (!contentBase64) throw new Error("请先上传一张本人半身照。");
  if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType)) {
    throw new Error("仅支持 PNG、JPG、JPEG 或 WEBP 图片。");
  }
  const buffer = Buffer.from(contentBase64, "base64");
  if (!buffer.length) throw new Error("上传的半身照为空。");
  if (buffer.length > 24 * 1024 * 1024) throw new Error("上传的半身照不能超过 24MB。");
  return `data:${mimeType};base64,${contentBase64}`;
}

async function generatedImageBuffer(result = {}) {
  const source = result?.images?.[0];
  if (typeof source !== "string" || !source) throw new Error("上一轮没有返回可用的生成图片。");
  const dataUrlMatch = source.match(/^data:image\/[a-z0-9.+-]+;base64,(.+)$/i);
  if (dataUrlMatch) return Buffer.from(dataUrlMatch[1], "base64");
  if (!/^https?:\/\//i.test(source)) throw new Error("上一轮返回了无法读取的图片地址。");
  const response = await fetch(source);
  if (!response.ok) throw new Error(`读取上一轮生成图片失败（${response.status}）。`);
  const contentType = response.headers.get("content-type") || "";
  if (contentType && !contentType.toLowerCase().startsWith("image/")) {
    throw new Error("上一轮生成结果不是有效图片。");
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) throw new Error("上一轮生成图片为空。");
  if (buffer.length > 32 * 1024 * 1024) throw new Error("上一轮生成图片超过 32MB，无法继续修改。");
  return buffer;
}

function mimeTypeForImageBuffer(buffer) {
  if (buffer?.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer?.[0] === 0xff && buffer?.[1] === 0xd8 && buffer?.[2] === 0xff) return "image/jpeg";
  if (buffer?.subarray(0, 4).toString("ascii") === "RIFF" && buffer?.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return "image/png";
}

async function generateUserPersonPortrait(payload = {}) {
  if (!imageApiConfigured()) return missingApiConfigPayload();
  let image;
  try {
    image = uploadedUserPersonDataUrl(payload);
  } catch (error) {
    return { status: "user_person_portrait_failed", error: error.message };
  }
  const requestBody = {
    n: 1,
    image,
    prompt: USER_PERSON_PORTRAIT_PROMPT,
    size: "2048x1536",
    quality: "high",
    background: "auto",
    output_format: "png"
  };
  let providerTrace = null;
  try {
    const codexResult = await requireCodexBridge("runImageTask").runImageTask({
        workRoot: CODEX_WORK_DIR,
        kind: "user-person",
        prompt: [
          USER_PERSON_PORTRAIT_PROMPT,
          "这是身份保持任务：必须保留输入人物的脸型、五官比例、眼睛、鼻子、嘴唇、发际线和可识别身份，不要换脸或美化成另一个人。",
          "生成自然真实的纯正面半身照，人物看向镜头，表情自然，光线均匀，背景干净，适合作为未来真人出镜封面的稳定身份素材。",
          "禁止文字、边框、水印、拼图和额外人物。"
        ].join("\n"),
        imageInputs: [{
          buffer: Buffer.from(String(payload.contentBase64 || ""), "base64"),
          mimeType: String(payload.type || "image/png"),
          role: "用户本人身份参考图；必须保持同一个人的身份",
          name: String(payload.name || "本人半身照")
        }],
        size: "2048x1536",
        quality: "high"
      });
    const imageBuffer = codexResult.buffer;
    providerTrace = {
      provider: CODEX_APP_SERVER_PROVIDER,
      threadId: codexResult.threadId,
      outputPath: codexResult.outputPath,
      usage: codexResult.usage
    };
    const temporaryPath = path.join(USER_PERSON_DIR, `.${path.basename(USER_PERSON_PORTRAIT_FILE)}.${process.pid}.tmp`);
    fs.writeFileSync(temporaryPath, imageBuffer);
    fs.rmSync(USER_PERSON_PORTRAIT_FILE, { force: true });
    fs.renameSync(temporaryPath, USER_PERSON_PORTRAIT_FILE);
    fs.writeFileSync(USER_PERSON_METADATA_FILE, JSON.stringify({
      generatedAt: new Date().toISOString(),
      sourceName: String(payload.name || "本人半身照"),
      prompt: USER_PERSON_PORTRAIT_PROMPT,
      provider: CODEX_APP_SERVER_PROVIDER,
      endpoint: "codex-app-server/image-generation",
      n: 1,
      size: requestBody.size,
      quality: requestBody.quality,
      codex: providerTrace
    }, null, 2), "utf8");
  } catch (error) {
    return {
      status: "user_person_portrait_failed",
      error: error.message,
      apiStatus: error.status || null,
      apiResponse: error.response || null
    };
  }
  return {
    status: "user_person_portrait_completed",
    provider: CODEX_APP_SERVER_PROVIDER,
    prompt: USER_PERSON_PORTRAIT_PROMPT,
    generatedCount: 1,
    codex: providerTrace,
    profile: userPersonProfile()
  };
}

function safeInside(child, parent) {
  const relative = path.relative(parent, child);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function routeStatic(req, res, pathname) {
  const requested = pathname === "/" ? "index.html" : pathname.slice(1);
  const target = path.resolve(PUBLIC_DIR, requested);
  if (!safeInside(target, PUBLIC_DIR) || !fs.existsSync(target)) {
    sendJson(res, 404, { error: "not found" });
    return;
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
  fs.createReadStream(target).pipe(res);
}

function protectedAssetBuffer(target) {
  const provider = globalThis.__COVER_HARNESS_PROTECTED_ASSETS__;
  if (!provider || typeof provider.read !== "function") return null;
  try {
    const buffer = provider.read(target);
    return Buffer.isBuffer(buffer) ? buffer : null;
  } catch {
    return null;
  }
}

function routeAsset(url, res) {
  const rawPath = url.searchParams.get("path") || "";
  const target = path.resolve(rawPath);
  const protectedBuffer = protectedAssetBuffer(target);
  const allowedAssetRoots = [PROJECT_ROOT, DATA_DIR, USER_PERSON_DIR];
  if (!allowedAssetRoots.some((root) => safeInside(target, root)) || (!fs.existsSync(target) && !protectedBuffer)) {
    sendJson(res, 404, { error: "asset not found" });
    return;
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "Content-Type": mimeTypes[ext] || "application/octet-stream",
    "Cache-Control": "public, max-age=3600",
    ...(protectedBuffer ? { "Content-Length": protectedBuffer.length } : {})
  });
  if (protectedBuffer) res.end(protectedBuffer);
  else fs.createReadStream(target).pipe(res);
}

function runGeneratedImageUrls(runId) {
  const packageDir = path.resolve(IMAGE_MODEL_PACKAGES_DIR, runId);
  if (!safeInside(packageDir, IMAGE_MODEL_PACKAGES_DIR) || !fs.existsSync(packageDir)) return [];
  const responseFiles = fs.readdirSync(packageDir)
    .filter((name) => name === "image-model-response.json" || /^revision-response-\d+\.json$/.test(name))
    .map((name) => path.join(packageDir, name));
  const urls = [];
  responseFiles.forEach((filePath) => {
    try {
      const payload = JSON.parse(fs.readFileSync(filePath, "utf8"));
      (payload.result?.images || []).forEach((imageUrl) => {
        if (typeof imageUrl === "string" && /^https?:\/\//i.test(imageUrl)) urls.push(imageUrl);
      });
    } catch {
      // Ignore incomplete response files and keep looking for a valid generated image.
    }
  });
  return [...new Set(urls)];
}

function generatedImageCachePaths(runId, requestedUrl) {
  const packageDir = path.resolve(IMAGE_MODEL_PACKAGES_DIR, runId);
  if (!safeInside(packageDir, IMAGE_MODEL_PACKAGES_DIR)) throw new Error("generated image cache path is invalid");
  const cacheDir = path.join(packageDir, "generated-image-cache");
  const cacheKey = crypto.createHash("sha256").update(requestedUrl).digest("hex");
  return {
    cacheDir,
    bytesPath: path.join(cacheDir, `${cacheKey}.image`),
    metadataPath: path.join(cacheDir, `${cacheKey}.json`)
  };
}

function readCachedGeneratedImage(runId, requestedUrl) {
  const paths = generatedImageCachePaths(runId, requestedUrl);
  if (!fs.existsSync(paths.bytesPath) || !fs.existsSync(paths.metadataPath)) return null;
  try {
    const metadata = JSON.parse(fs.readFileSync(paths.metadataPath, "utf8"));
    const stat = fs.statSync(paths.bytesPath);
    if (!String(metadata.contentType || "").toLowerCase().startsWith("image/")
      || stat.size <= 0 || stat.size > 32 * 1024 * 1024 || stat.size !== metadata.bytes) return null;
    return {
      bytes: fs.readFileSync(paths.bytesPath),
      contentType: metadata.contentType
    };
  } catch {
    return null;
  }
}

function cacheGeneratedImage(runId, requestedUrl, bytes, contentType) {
  const paths = generatedImageCachePaths(runId, requestedUrl);
  fs.mkdirSync(paths.cacheDir, { recursive: true });
  const nonce = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const temporaryBytesPath = `${paths.bytesPath}.${nonce}.tmp`;
  const temporaryMetadataPath = `${paths.metadataPath}.${nonce}.tmp`;
  try {
    fs.writeFileSync(temporaryBytesPath, bytes);
    fs.writeFileSync(temporaryMetadataPath, JSON.stringify({
      sourceUrlSha256: crypto.createHash("sha256").update(requestedUrl).digest("hex"),
      contentType,
      bytes: bytes.length,
      cachedAt: new Date().toISOString()
    }, null, 2), "utf8");
    fs.rmSync(paths.bytesPath, { force: true });
    fs.renameSync(temporaryBytesPath, paths.bytesPath);
    fs.rmSync(paths.metadataPath, { force: true });
    fs.renameSync(temporaryMetadataPath, paths.metadataPath);
  } finally {
    fs.rmSync(temporaryBytesPath, { force: true });
    fs.rmSync(temporaryMetadataPath, { force: true });
  }
}

function generatedImageDownloadName(value = "") {
  const safeName = path.basename(String(value || "cover.png"))
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    .slice(0, 120);
  return safeName || "cover.png";
}

async function routeRunGeneratedImage(res, runId, requestedUrl, options = {}) {
  if (!requestedUrl || !runGeneratedImageUrls(runId).includes(requestedUrl)) {
    sendJson(res, 404, { error: "generated image not found for this run" });
    return;
  }
  let cached = readCachedGeneratedImage(runId, requestedUrl);
  if (!cached) {
    const response = await fetch(requestedUrl);
    if (!response.ok) {
      sendJson(res, 502, { error: `generated image fetch failed (${response.status})` });
      return;
    }
    const contentType = response.headers.get("content-type") || "image/png";
    if (!contentType.toLowerCase().startsWith("image/")) {
      sendJson(res, 502, { error: "generated image source returned a non-image response" });
      return;
    }
    const contentLength = Number(response.headers.get("content-length") || 0);
    if (contentLength > 32 * 1024 * 1024) {
      sendJson(res, 413, { error: "generated image is too large" });
      return;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 32 * 1024 * 1024) {
      sendJson(res, bytes.length ? 413 : 502, { error: bytes.length ? "generated image is too large" : "generated image is empty" });
      return;
    }
    cacheGeneratedImage(runId, requestedUrl, bytes, contentType);
    cached = { bytes, contentType };
  }
  const headers = {
    "Content-Type": cached.contentType,
    "Content-Length": cached.bytes.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };
  if (options.download) {
    const fileName = generatedImageDownloadName(options.fileName);
    headers["Content-Disposition"] = `attachment; filename="cover.png"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
  }
  res.writeHead(200, {
    ...headers
  });
  res.end(cached.bytes);
}

function stripInlineImageData(file = {}) {
  const { contentBase64, dataUrl, ...rest } = file;
  return rest;
}

function sanitizeRunPayload(payload = {}) {
  return {
    ...payload,
    diversity: sanitizeDiversityControls(payload.diversity),
    files: {
      ...(payload.files || {}),
      person: [],
      background: (payload.files?.background || []).map(stripInlineImageData)
    }
  };
}

const BACKGROUND_REQUIRED_STYLE_NAMES = new Set([
  "山城重庆字体融入版"
]);

function validateRequiredBackgroundReference(payload = {}) {
  const styleName = String(payload.selectedStyle?.name || "");
  if (!BACKGROUND_REQUIRED_STYLE_NAMES.has(styleName)) return "";
  const hasBackground = (payload.files?.background || []).some((file) => file?.status === "stored_local_file" && file?.path);
  return hasBackground
    ? ""
    : "“山城重庆字体融入版”必须使用真实的城市或风景照片。请先在“背景参考素材”栏目上传至少一张真实场景图，再生成规则草稿。";
}

function validateRequiredUserPerson(payload = {}) {
  if (payload.mode !== "real" || activeUserPersonPortrait()) return "";
  return "真人出镜缺少可用的人物身份参考图，请检查软件内置资源或在左侧“本人照片”中生成高清本人照。";
}

function uniqueStrings(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean))];
}

function sanitizeDiversityControls(diversity = {}) {
  return {
    intent: diversity.intent || "new_plan",
    excludeSkillFolderPaths: uniqueStrings(diversity.excludeSkillFolderPaths || diversity.usedSkillFolderPaths),
    excludeStyleKeys: uniqueStrings(diversity.excludeStyleKeys || diversity.usedStyleKeys),
    lockSkillFolderPath: String(diversity.lockSkillFolderPath || ""),
    previousRunId: String(diversity.previousRunId || "")
  };
}

function styleKeyFor(skill, style = {}) {
  const skillPath = skill?.folderPath || style?.skillFolderPath || style?.skill?.folderPath || "";
  const styleFolderPath = style?.folderPath || style?.referenceFolderPath || "";
  const styleName = style?.name || "";
  return `${skillPath}::${styleFolderPath}::${styleName}`;
}

function realStylePrefix(branchSelection = {}) {
  const category = branchSelection.realCategory || "foreground";
  if (category === "cartoon") return ["人物卡通q版化"];
  if (category === "integrated") {
    const branch = branchSelection.realIntegratedBranch || "normal";
    return ["人物融入背景", branch === "wide-angle" ? "广角透视" : "正常融入"];
  }
  return ["人物在前景"];
}

const REAL_NORMAL_INTERVIEW_STYLES = new Set([
  "对话高通AI时代全能型玩家",
  "访谈式AI自进化与RFI"
]);

const REAL_NORMAL_SCENE_STYLES = new Set([
  "泡泡玛特玩偶影院",
  "滑雪金融化困局"
]);

function effectiveBranchSelection(input = {}) {
  const branch = { ...(input.branchSelection || {}) };
  if (input.mode !== "real" || branch.realCategory !== "integrated" || (branch.realIntegratedBranch || "normal") !== "normal") {
    return branch;
  }
  const sourceText = [input.title, input.transcriptText, ...(input.transcriptDocuments || []).map((doc) => doc.name)].filter(Boolean).join("\n");
  branch.realNormalIntegrationType = /访谈|专访|对谈|采访|嘉宾|主持人|圆桌|播客|问答/.test(sourceText)
    ? "interview"
    : "scene";
  return branch;
}

function styleCategoryPath(skill, style = {}) {
  if (Array.isArray(style.categoryPath)) return style.categoryPath;
  const styleFolderPath = style.folderPath || style.referenceFolderPath || "";
  if (!skill?.folderPath || !styleFolderPath) return [];
  const referenceRoot = path.join(skill.folderPath, "参考图");
  const relative = path.relative(referenceRoot, styleFolderPath);
  return relative
    .split(path.sep)
    .filter(Boolean)
    .slice(0, -1);
}

function categoryPathStartsWith(categoryPath = [], prefix = []) {
  return prefix.every((segment, index) => categoryPath[index] === segment);
}

function shouldFilterRealStyles(skill, branchSelection = {}) {
  return path.basename(skill?.folderPath || "") === "自媒体真人出镜原子化技能" && !!branchSelection.realCategory;
}

function filterStylesByUiBranch(skill, styles = [], branchSelection = {}) {
  if (!shouldFilterRealStyles(skill, branchSelection)) return styles;
  const prefix = realStylePrefix(branchSelection);
  const branchStyles = styles.filter((style) => categoryPathStartsWith(styleCategoryPath(skill, style), prefix));
  if (branchSelection.realCategory === "integrated" && (branchSelection.realIntegratedBranch || "normal") === "normal") {
    if (branchSelection.realNormalIntegrationType === "interview") {
      return branchStyles.filter((style) => REAL_NORMAL_INTERVIEW_STYLES.has(style.name));
    }
    if (branchSelection.realNormalIntegrationType === "scene") {
      return branchStyles.filter((style) => REAL_NORMAL_SCENE_STYLES.has(style.name));
    }
  }
  return branchStyles;
}

function styleRecordForPrompt(skill, style) {
  return {
    key: styleKeyFor(skill, style),
    name: style.name,
    folderPath: style.folderPath,
    categoryPath: styleCategoryPath(skill, style),
    documentNames: (style.documents || []).map((doc) => doc.name)
  };
}

function styleIsExcluded(skill, style, excludeStyleKeys = []) {
  const key = styleKeyFor(skill, style);
  return excludeStyleKeys.includes(key) || excludeStyleKeys.includes(style.folderPath) || excludeStyleKeys.includes(style.name);
}

function selectStyleWithDiversity(skill, requestedSelection, diversity = {}, branchSelection = {}) {
  const styles = skillStyles(skill, branchSelection);
  if (!styles.length) return null;
  const requested = findStyleFromSelection(skill, requestedSelection, branchSelection);
  const excludedKeys = uniqueStrings(diversity.excludeStyleKeys);
  if (requested && !styleIsExcluded(skill, requested, excludedKeys)) return requested;
  const fresh = styles.find((style) => !styleIsExcluded(skill, style, excludedKeys));
  return fresh || requested || styles[0];
}

function filterCandidateSkillsForDiversity(candidates = [], diversity = {}) {
  const excluded = uniqueStrings(diversity.excludeSkillFolderPaths);
  if (candidates.length <= 1 || !excluded.length) {
    return {
      candidates,
      excludedSkillFolderPaths: excluded,
      exclusionApplied: false,
      exclusionReason: candidates.length <= 1 ? "candidate_scope_has_only_one_skill" : "no_excluded_skills"
    };
  }

  const fresh = candidates.filter((skill) => !excluded.includes(skill.folderPath));
  if (!fresh.length) {
    return {
      candidates,
      excludedSkillFolderPaths: excluded,
      exclusionApplied: false,
      exclusionReason: "all_candidates_were_already_used"
    };
  }

  return {
    candidates: fresh,
    excludedSkillFolderPaths: excluded,
    exclusionApplied: true,
    exclusionReason: "used_skills_removed_from_candidate_scope"
  };
}

function createRun(payload) {
  const now = new Date();
  const id = `${now.toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(16).slice(2, 8)}`;
  const providerBinding = {
    version: 2,
    connectionMode: "codex",
    textProvider: CODEX_APP_SERVER_PROVIDER,
    imageProvider: CODEX_APP_SERVER_PROVIDER
  };
  const run = {
    id,
    createdAt: now.toISOString(),
    status: "ui_intake_saved",
    projectRoot: PROJECT_ROOT,
    providerBinding,
    payload: sanitizeRunPayload(payload),
    nextInterfaces: {
      plan: `/api/runs/${id}/plan`,
      rerollStyle: `/api/runs/${id}/reroll-style`,
      image: `/api/runs/${id}/image`,
      revise: `/api/runs/${id}/revise`
    }
  };
  fs.writeFileSync(path.join(RUNS_DIR, `${id}.json`), JSON.stringify(run, null, 2), "utf8");
  return run;
}

function getRun(id) {
  const target = path.join(RUNS_DIR, `${id}.json`);
  if (!safeInside(target, RUNS_DIR) || !fs.existsSync(target)) return null;
  return JSON.parse(fs.readFileSync(target, "utf8"));
}

function runPlanPath(runId) {
  return path.join(RUNS_DIR, `${runId}.plan.json`);
}

function readRunPlan(runId) {
  const target = runPlanPath(runId);
  if (!safeInside(target, RUNS_DIR) || !fs.existsSync(target)) return null;
  return JSON.parse(fs.readFileSync(target, "utf8"));
}

function writeRunPlan(runId, plan) {
  const target = runPlanPath(runId);
  if (!safeInside(target, RUNS_DIR)) return;
  fs.writeFileSync(target, JSON.stringify(plan, null, 2), "utf8");
}

function progressPath(runId) {
  return path.join(RUNS_DIR, `${runId}.progress.json`);
}

function emptyRunProgress(runId) {
  return {
    runId,
    status: "not_started",
    updatedAt: null,
    events: []
  };
}

function readRunProgress(runId) {
  const target = progressPath(runId);
  if (!safeInside(target, RUNS_DIR) || !fs.existsSync(target)) {
    return emptyRunProgress(runId);
  }
  try {
    return JSON.parse(fs.readFileSync(target, "utf8"));
  } catch (error) {
    // The progress endpoint is polled while updates are being committed. If a
    // file is replaced between existsSync and readFileSync, treat that instant
    // as not started; the next poll will receive the committed version.
    if (error?.code === "ENOENT") return emptyRunProgress(runId);
    throw error;
  }
}

function writeRunProgress(runId, progress) {
  const target = progressPath(runId);
  if (!safeInside(target, RUNS_DIR)) return;
  fs.mkdirSync(RUNS_DIR, { recursive: true });
  const temporary = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const content = JSON.stringify({
    ...progress,
    runId,
    updatedAt: new Date().toISOString()
  }, null, 2);
  try {
    fs.writeFileSync(temporary, content, "utf8");
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function appendRunProgress(runId, event) {
  const progress = readRunProgress(runId);
  const nextStatus =
    event.progressStatus
      ? event.progressStatus
      : event.name === "model_chain_error"
      ? "failed"
      : event.name === "package_written"
        ? "completed"
        : "running";
  const events = [
    ...(progress.events || []),
    {
      at: new Date().toISOString(),
      ...event
    }
  ];
  writeRunProgress(runId, {
    ...progress,
    status: nextStatus,
    events
  });
}

function formatGenerationElapsed(elapsedSeconds) {
  const seconds = Math.max(0, Math.floor(Number(elapsedSeconds) || 0));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes}分${String(remainder).padStart(2, "0")}秒` : `${remainder}秒`;
}

function startRunGenerationProgress(runId, { round, label, connectionMode }) {
  const startedAt = Date.now();
  let finished = false;
  const append = ({ name, status = "running", message, buttonLabel, ...extra }) => {
    if (finished && status === "running") return;
    appendRunProgress(runId, {
      round,
      name,
      status,
      progressStatus: status === "failed" ? "failed" : status === "completed" ? "completed" : "running",
      message,
      buttonLabel,
      elapsedSeconds: Math.floor((Date.now() - startedAt) / 1000),
      startedAt: new Date(startedAt).toISOString(),
      ...extra
    });
  };
  append({
    name: `${round}_generation_started`,
    message: `${label}任务已提交给${connectionMode === "codex" ? "本地 Codex" : "图片接口"}。`,
    buttonLabel: connectionMode === "codex" ? "Codex 正在启动" : "图片接口生成中"
  });
  const heartbeat = setInterval(() => {
    const elapsedSeconds = Math.floor((Date.now() - startedAt) / 1000);
    append({
      name: `${round}_generation_waiting`,
      message: `${label}仍在真实执行，已等待 ${formatGenerationElapsed(elapsedSeconds)}。`,
      buttonLabel: `${label}生成中`,
      elapsedSeconds
    });
  }, 10000);
  heartbeat.unref?.();
  return {
    emit(event) {
      append(event);
    },
    complete(message = `${label}生成完成。`) {
      if (finished) return;
      finished = true;
      clearInterval(heartbeat);
      append({
        name: `${round}_generation_completed`,
        status: "completed",
        message,
        buttonLabel: `${label}已完成`
      });
    },
    fail(message) {
      if (finished) return;
      finished = true;
      clearInterval(heartbeat);
      append({
        name: `${round}_generation_failed`,
        status: "failed",
        message: message || `${label}生成失败。`,
        buttonLabel: `${label}生成失败`
      });
    },
    stop() {
      clearInterval(heartbeat);
    }
  };
}

function modelMessagesSummary(messages) {
  return (messages || []).map((message) => ({
    role: message.role,
    chars: typeof message.content === "string" ? message.content.length : JSON.stringify(message.content || "").length
  }));
}

function ensureImageModelPackageDir(runId) {
  const target = path.join(IMAGE_MODEL_PACKAGES_DIR, runId);
  fs.mkdirSync(target, { recursive: true });
  return target;
}

function createImageModelPackageManifest(run, finalPromptPackage, finalPromptResult = null) {
  const packageDir = ensureImageModelPackageDir(run.id);
  const outputsDir = path.join(packageDir, "outputs");
  const coverCanvas = coverCanvasFrom(run.payload || {});
  const packagedRootRuleDocuments = (finalPromptPackage?.rootRuleDocuments || []).filter(
    (doc) => doc.name !== HUMAN_REALISM_DOCUMENT_NAME
  );
  fs.mkdirSync(outputsDir, { recursive: true });
  const manifest = {
    status: finalPromptResult ? "ready_for_image_model" : finalPromptPackage ? "waiting_for_final_prompt" : "waiting_for_skill_and_style_selection",
    runId: run.id,
    createdAt: new Date().toISOString(),
    packageDir,
    outputsDir,
    coverCanvas,
    purpose: "分段模型链路完成后，这里保存发给绘图模型的最终任务包。",
    expectedFiles: {
      finalPrompt: "final-prompt.md",
      imageReferences: "image-references.json",
      documentReferences: "document-references.json",
      modelPayload: "image-model-payload.json",
      modelResponse: "image-model-response.json"
    },
    currentInputs: finalPromptPackage
      ? {
          selectedSkill: finalPromptPackage.selectedSkill,
          selectedStyle: finalPromptPackage.selectedStyle,
          referenceImage: finalPromptPackage.referenceImage,
          referenceImages: finalPromptPackage.referenceImages || [],
          experimentExamples: finalPromptPackage.experimentExamples?.map((example) => ({
            experimentName: example.experimentName,
            experimentFolderPath: example.experimentFolderPath,
            experimentImages: example.experimentImages
          })) || [],
          ruleDocumentPaths: [
            ...packagedRootRuleDocuments.map((doc) => doc.path),
            ...(finalPromptPackage.referenceStyleDocuments || []).map((doc) => doc.path)
          ]
        }
      : null
  };

  fs.writeFileSync(path.join(packageDir, "README.md"), `# 绘图模型任务包

这个文件夹用于保存分段模型链路结束后，最终发给绘图生成模型的材料。

当前 run:

\`\`\`text
${run.id}
\`\`\`

预期文件:

- \`final-prompt.md\`：最终提示词准备阶段产出的绘图提示词。
- \`image-references.json\`：本地保留图片路径及其角色。选中风格参考图只供提示词生成阶段使用；Codex App Server 生图时只接收用户上传的参考素材和“用户本人”文件夹中的高清正面半身照。
- \`image-model-payload.json\` 里的 \`imageReferenceSendPolicy.actuallySentOnImageCall\`：真正交给 Codex App Server 生图时会发送的瘦身图片清单。
- \`document-references.json\`：参与最终提示词准备阶段判断的 md 文件路径和角色说明。
- \`image-model-payload.json\`：真正发给绘图模型 API 的结构化请求体。
- \`image-model-response.json\`：绘图模型返回结果。
`, "utf8");
  fs.writeFileSync(path.join(packageDir, "package-manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  if (finalPromptPackage) writeImageModelDraftFiles(packageDir, run, finalPromptPackage, finalPromptResult);
  return manifest;
}

function flattenExperimentImages(experimentExamples = []) {
  return experimentExamples.flatMap((example) =>
    (example.experimentImages || []).map((image) => ({
      role: "experiment_case_image",
      experimentName: example.experimentName,
      path: image.imagePath,
      assetUrl: image.assetUrl,
      folderPath: image.folderPath
    }))
  );
}

function flattenExperimentDocuments(experimentExamples = []) {
  return experimentExamples.flatMap((example) =>
    (example.experimentDocuments || []).map((doc) => ({
      role: "experiment_case_document",
      experimentName: example.experimentName,
      name: doc.name,
      path: doc.path,
      preview: doc.preview || ""
    }))
  );
}

function isRealPersonSkillPackage(finalPromptPackage = {}) {
  const skillName = finalPromptPackage.selectedSkill?.name || "";
  const skillPath = finalPromptPackage.selectedSkill?.folderPath || "";
  const folderName = skillPath ? path.basename(skillPath) : "";
  return skillName === "自媒体真人出镜原子化技能" || folderName === "自媒体真人出镜原子化技能";
}

function readRealPersonGrammarGuide(finalPromptPackage = {}) {
  if (!isRealPersonSkillPackage(finalPromptPackage)) return null;
  const skillDir = finalPromptPackage.selectedSkill?.folderPath;
  if (!skillDir) return null;
  const guidePath = path.join(skillDir, "中文语法词性与泛化变量填写规则.md");
  if (!fs.existsSync(guidePath)) {
    throw new Error(`真人出镜原子化技能缺少中文变量填写规则：${guidePath}`);
  }
  return {
    name: path.basename(guidePath),
    path: guidePath,
    role: "chinese_grammar_variable_guide",
    content: fs.readFileSync(guidePath, "utf8")
  };
}

function collectUserMaterialImages(payload = {}) {
  const groups = payload.files || {};
  return ["person", "background"].flatMap((kind) =>
    (groups[kind] || [])
      .filter((file) => file.path || file.localPath || file.contentBase64 || file.dataUrl)
      .map((file) => ({
        referenceId: file.id || "",
        role: kind === "person" ? "user_person_material" : "user_background_material",
        name: file.name,
        mimeType: file.type || "image/png",
        path: file.path || file.localPath || "",
        assetUrl: file.assetUrl || (file.path ? assetUrlForPath(file.path) : ""),
        note: file.note || "",
        contentBase64: file.contentBase64 || "",
        dataUrl: file.dataUrl || (file.contentBase64 ? `data:${file.type || "image/png"};base64,${file.contentBase64}` : "")
      }))
  );
}

function collectUserPersonReferenceImages(finalPromptPackage = {}) {
  const activePortrait = activeUserPersonPortrait();
  if (!isRealPersonSkillPackage(finalPromptPackage) || !activePortrait) return [];
  return [{
    role: "user_person_reference_image",
    source: activePortrait.source,
    isDefault: activePortrait.isDefault,
    name: path.basename(activePortrait.path),
    path: activePortrait.path,
    assetUrl: assetUrlForPath(activePortrait.path),
    folderPath: activePortrait.isDefault ? path.dirname(activePortrait.path) : USER_PERSON_DIR,
    note: activePortrait.isDefault
      ? "用户尚未生成本人照，使用软件内置的示例女生正面半身照作为本次真人出镜身份参考。"
      : "用户在界面生成并保存的高清正面半身照，是未来真人出镜封面的唯一身份参考。"
  }];
}

function writeImageModelDraftFiles(packageDir, run, finalPromptPackage, finalPromptResult = null) {
  const coverCanvas = coverCanvasFrom(run.payload || {});
  const isRealPersonSkill = isRealPersonSkillPackage(finalPromptPackage);
  const imageReferences = [
    finalPromptPackage.referenceImage
      ? {
          role: "selected_reference_image",
          path: finalPromptPackage.referenceImage.imagePath,
          assetUrl: finalPromptPackage.referenceImage.assetUrl,
          folderPath: finalPromptPackage.referenceImage.folderPath
        }
      : null,
    ...collectUserMaterialImages(run.payload || {}),
    ...(isRealPersonSkill ? collectUserPersonReferenceImages(finalPromptPackage) : [])
  ].filter(Boolean);
  const imageReferencesForImage2 = selectImageReferencesForImageModel(imageReferences).map((reference) => ({
    role: reference.role,
    source: reference.source || "",
    isDefault: Boolean(reference.isDefault),
    name: reference.name || reference.experimentName || "",
    path: reference.path || "",
    folderPath: reference.folderPath || "",
    note: reference.note || ""
  }));

  const packagedRootRuleDocuments = (finalPromptPackage.rootRuleDocuments || []).filter(
    (doc) => doc.name !== HUMAN_REALISM_DOCUMENT_NAME
  );
  const documentReferences = [
    ...packagedRootRuleDocuments.map((doc) => ({
      role: doc.role || "skill_root_rule",
      name: doc.name,
      path: doc.path,
      preview: doc.preview || ""
    })),
    ...(finalPromptPackage.referenceStyleDocuments || []).map((doc) => ({
      role: doc.role || "reference_style_document",
      name: doc.name,
      path: doc.path,
      preview: doc.preview || ""
    })),
    ...flattenExperimentDocuments(finalPromptPackage.experimentExamples)
  ];

  const generated = finalPromptResult?.generatedImagePrompt;
  const config = getApiConfig();
  const finalPrompt = generated
    ? generated.positivePrompt || ""
    : [
        "# Draft image prompt",
        "",
        "API round 3 is not enabled yet. This is the local preview package.",
        "",
        "## Cover canvas",
        `${coverCanvas.aspectRatio} (${coverCanvas.imageSize})`,
        coverCanvas.instruction,
        "",
        "## Selected atomic skill",
        finalPromptPackage.selectedSkill?.name || "",
        "",
        "## Selected style",
        finalPromptPackage.selectedStyle?.name || "",
        "",
        "## Reference image",
        finalPromptPackage.referenceImage?.imagePath || "not found",
        "",
        "## Experiment cases",
        (finalPromptPackage.experimentExamples || []).map((item) => `- ${item.experimentName}: ${item.experimentFolderPath}`).join("\n") || "no explicit experiment mapping"
      ].join("\n");

  const payload = {
    status: finalPromptResult ? "ready_for_image_api" : "draft_before_image_api",
    runId: run.id,
    creativeBrief: canvasBrief(run.payload?.files, run.payload?.title),
    coverCanvas,
    selectedSkill: finalPromptPackage.selectedSkill,
    selectedStyle: finalPromptPackage.selectedStyle,
    finalPromptResult,
    promptFile: path.join(packageDir, "final-prompt.md"),
    imageReferences,
    imageReferenceSendPolicy: {
      maxImages: null,
      actuallySentOnImageCall: imageReferencesForImage2,
      excludedRoles: ["selected_reference_image", "experiment_case_image"],
      rule: isRealPersonSkill
        ? "不发送选中风格参考图。真人身份只发送一张当前有效的正面半身照：用户未设置本人照时发送内置示例女生，用户生成本人照后只发送用户本人照。"
        : "不发送选中风格参考图。只发送用户上传的参考素材；没有用户图片时只发送提示词。"
    },
    documentReferences,
    imageApi: {
      mode: config.imageMode,
      size: coverCanvas.imageSize,
      aspectRatio: coverCanvas.aspectRatio,
      quality: config.imageQuality,
      textToImageEndpoint: "/gpt-image-2-text-to-image",
      imageEditEndpoint: "/gpt-image-2-edit",
      lightEditEndpoint: "/gpt-image-2-light-edit"
    },
    note: finalPromptResult
      ? "Round-3 model output is ready. This payload can call the image model."
      : "Local preview. Enable the text API to replace this with round-3 model output."
  };

  fs.writeFileSync(path.join(packageDir, "final-prompt.md"), finalPrompt, "utf8");
  fs.writeFileSync(path.join(packageDir, "image-references.json"), JSON.stringify(imageReferences, null, 2), "utf8");
  fs.writeFileSync(path.join(packageDir, "document-references.json"), JSON.stringify(documentReferences, null, 2), "utf8");
  fs.writeFileSync(path.join(packageDir, "image-model-payload.json"), JSON.stringify(payload, null, 2), "utf8");
}

function readImageModelPackagePreview(runId) {
  const packageDir = path.join(IMAGE_MODEL_PACKAGES_DIR, runId);
  if (!safeInside(packageDir, IMAGE_MODEL_PACKAGES_DIR) || !fs.existsSync(packageDir)) return null;

  const readJson = (name, fallback) => {
    const target = path.join(packageDir, name);
    return fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, "utf8")) : fallback;
  };
  const readTextFile = (name) => {
    const target = path.join(packageDir, name);
    return fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";
  };

  return {
    packageDir,
    manifest: readJson("package-manifest.json", null),
    finalPrompt: readTextFile("final-prompt.md"),
    imageReferences: readJson("image-references.json", []),
    documentReferences: readJson("document-references.json", []),
    imageModelPayload: readJson("image-model-payload.json", null)
  };
}

function buildUserBrief(input) {
  return {
    creativeBrief: canvasBrief(input.files, input.title),
    mode: input.mode,
    coverCanvas: coverCanvasFrom(input),
    title: input.title,
    titleAnalysis: input.titleAnalysis,
    transcriptText: input.transcriptText || "",
    materialReferenceNote: input.materialReferenceNote || input.referenceNote || "",
    styleDecision: input.styleDecision,
    uploadedFiles: {
      person: (input.files?.person || []).map(({ contentBase64, dataUrl, ...file }) => file),
      script: input.files?.script || [],
      background: (input.files?.background || []).map(({ contentBase64, dataUrl, ...file }) => file)
    }
  };
}

function coverRatioFirstSentence(input) {
  const aspectRatio = coverCanvasFrom(input).aspectRatio;
  return `封面比例：${aspectRatio}。这是用户在界面中确认的画面比例，请在规则草稿和生图提示词中按该比例规划构图。`;
}

function prependCoverRatioToGeneratedPrompt(prompt, input) {
  const aspectRatio = coverCanvasFrom(input).aspectRatio;
  const escapedRatio = aspectRatio.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const promptBody = String(prompt || "")
    .trim()
    .replace(new RegExp(`^${escapedRatio}\\s*`, "u"), "");
  return [`封面比例：${aspectRatio}。`, promptBody].filter(Boolean).join("\n");
}

function modelUserContext(input, payload) {
  return `${coverRatioFirstSentence(input)}\n\n${JSON.stringify(payload, null, 2)}`;
}

function readRootAnalysisRuleDocument() {
  const filePath = path.join(PROJECT_ROOT, "封面智能体通用规则_案例增强完整版.md");
  const buffer = fs.readFileSync(filePath);
  return {
    name: path.basename(filePath),
    path: filePath,
    content: decodeTextBuffer(buffer)
  };
}

function readRuntimeRuleDocument(filePath, role) {
  if (!fs.existsSync(filePath)) throw new Error(`运行时规则文档不存在：${filePath}`);
  return {
    name: path.basename(filePath),
    path: filePath,
    role,
    content: decodeTextBuffer(fs.readFileSync(filePath))
  };
}

function projectRuntimeRuleDocuments() {
  return [
    readRuntimeRuleDocument(
      path.join(PROJECT_ROOT, "封面智能体通用规则_案例增强完整版.md"),
      "project_cover_rule"
    ),
    readRuntimeRuleDocument(
      path.join(PROJECT_ROOT, "口播文稿拆解.md"),
      "script_deconstruction_rule"
    )
  ];
}

function isInsideOrSame(childPath, parentPath) {
  const relative = path.relative(parentPath, childPath);
  return relative === "" || (!!relative && !relative.startsWith("..") && !path.isAbsolute(relative));
}

function skillStyles(skill, branchSelection = {}) {
  const styles = buildCatalog(skill.mode || "all").styles.filter((style) => style.skill?.folderPath === skill.folderPath);
  return filterStylesByUiBranch(skill, styles, branchSelection);
}

function skillRootDocumentRecords(skillDir) {
  return findSkillRootMarkdownDocuments(skillDir, { includeContent: true });
}

function selectedSkillRuntimeRuleDocuments(skillDir) {
  return selectRuntimeRuleDocumentsForSkill(
    skillDir,
    findSkillRootMarkdownDocuments(skillDir, { includeContent: true })
  );
}

function candidateSkillRecord(skill, branchSelection = {}, { includeSelectionDocuments = true } = {}) {
  const styles = skillStyles(skill, branchSelection);
  const allRootDocuments = skillRootDocumentRecords(skill.folderPath);
  const isRealPersonSkill = path.basename(skill.folderPath) === "自媒体真人出镜原子化技能";
  const firstPassDocuments = isRealPersonSkill
    ? allRootDocuments.filter((doc) => doc.name === "真人出镜核心规则_精简整合.md")
    : includeSelectionDocuments
      ? allRootDocuments.filter((doc) => ["skill_entrypoint", "style_index"].includes(doc.role))
      : [];
  return {
    id: skill.id,
    name: skill.name,
    mode: skill.mode,
    folderPath: skill.folderPath,
    rootMarkdownDocuments: firstPassDocuments,
    availableReferenceStyles: styles.map((style) => styleRecordForPrompt(skill, style))
  };
}

function styleSelectionPackageForUiBranch(skill, input, { includeContent = true } = {}) {
  const styleSelectionPackage = buildStyleSelectionPackage(skill.folderPath, { includeContent });
  const filteredStyles = filterStylesByUiBranch(skill, styleSelectionPackage.availableReferenceStyles || [], input.branchSelection || {});
  return {
    ...styleSelectionPackage,
    availableReferenceStyles: filteredStyles,
    uiReferenceStyleScope: {
      branchSelection: input.branchSelection || {},
      filtered: filteredStyles.length !== (styleSelectionPackage.availableReferenceStyles || []).length,
      originalStyleCount: (styleSelectionPackage.availableReferenceStyles || []).length,
      filteredStyleCount: filteredStyles.length
    }
  };
}

function findSkillsUnder(targetDir, mode = "all") {
  return findAtomicSkills()
    .filter((skill) => mode === "all" || skill.mode === mode || skill.mode === "general")
    .filter((skill) => isInsideOrSame(skill.folderPath, targetDir))
    .sort((a, b) => a.folderPath.localeCompare(b.folderPath, "zh-Hans-CN"));
}

function resolveSelectedSkillScope(input) {
  const realSkillDir = path.join(PROJECT_ROOT, "自媒体真人出镜原子化技能");
  const nonRealRoot = path.join(PROJECT_ROOT, "非自媒体真人出镜");
  const bigTextRoot = path.join(nonRealRoot, "大字强调加纯净单个背景");
  const branch = input.branchSelection || {};

  if (input.mode === "real") {
    const realCategoryLabels = {
      foreground: "人物在前景",
      integrated: "人物融入背景",
      cartoon: "人物卡通Q版化"
    };
    const realIntegratedLabels = {
      normal: "正常融入",
      "wide-angle": "广角透视"
    };
    const realCategory = branch.realCategory || "foreground";
    const realCategoryLabel = realCategoryLabels[realCategory] || realCategoryLabels.foreground;
    const realBranchLabel = realCategory === "integrated"
      ? ` / ${realIntegratedLabels[branch.realIntegratedBranch || "normal"] || realIntegratedLabels.normal}`
      : "";
    return {
      label: `真人出镜：自媒体真人出镜原子化技能 / ${realCategoryLabel}${realBranchLabel}`,
      targetDir: realSkillDir,
      candidates: findSkillsUnder(realSkillDir, "real")
    };
  }

  const category = branch.nonRealCategory || "big-background";
  if (category === "plain") {
    const targetDir = path.join(nonRealRoot, "朴素封面，一句话在画面右边坐介绍，还有小子坐解释，背景色彩与文字情绪而变，右侧展示名词，原子化技能。");
    return {
      label: "非真人出镜：朴素封面",
      targetDir,
      candidates: findSkillsUnder(targetDir, "nonReal")
    };
  }

  if (category === "sentence-background") {
    const sentenceRoot = path.join(nonRealRoot, "一句话概括加多个图层叠加图片增加信息量");
    const sentenceBranch = branch.sentenceBackgroundBranch === "contrast" ? "contrast" : "non-contrast";
    const contrastDir = path.join(sentenceRoot, "左右两张图的对抗原子化技能");
    const candidates = sentenceBranch === "contrast"
      ? findSkillsUnder(contrastDir, "nonReal")
      : findSkillsUnder(sentenceRoot, "nonReal").filter((skill) => !isInsideOrSame(skill.folderPath, contrastDir));
    return {
      label: `非真人出镜：一句话概括加背景 / ${sentenceBranch === "contrast" ? "左右对抗" : "非对抗"}`,
      targetDir: sentenceBranch === "contrast" ? contrastDir : sentenceRoot,
      candidates
    };
  }

  const bigTextBranch = branch.bigTextBranch || "image-core";
  const branchDirs = {
    "image-core": "图为中心，大字集中在一侧做强调，文字和图片隔离",
    "text-core": "字为中心，大字坐强调小字坐辅助解释，背景场景互相融合特效字体，让文字也有氛围感",
    "image-text-core": "字和图片都是重点"
  };
  const targetDir = path.join(bigTextRoot, branchDirs[bigTextBranch] || branchDirs["image-core"]);
  return {
    label: `非真人出镜：大字强调加背景 / ${branchDirs[bigTextBranch] || branchDirs["image-core"]}`,
    targetDir,
    candidates: findSkillsUnder(targetDir, "nonReal")
  };
}

function round1AnalysisPackageDir(runId) {
  return path.join(ROUND1_ANALYSIS_DIR, runId);
}

function writeRound1AnalysisPackage(run, ruleDocument, modelText, usage) {
  const packageDir = round1AnalysisPackageDir(run.id);
  fs.mkdirSync(packageDir, { recursive: true });
  const outputPath = path.join(packageDir, "round1-model-output.md");
  const inputPath = path.join(packageDir, "round1-input-summary.json");
  const manifestPath = path.join(packageDir, "manifest.json");

  fs.writeFileSync(outputPath, modelText, "utf8");
  fs.writeFileSync(inputPath, JSON.stringify({
    runId: run.id,
    createdAt: new Date().toISOString(),
    ruleDocument: {
      name: ruleDocument.name,
      path: ruleDocument.path,
      size: Buffer.byteLength(ruleDocument.content, "utf8")
    },
    userInput: buildUserBrief(run.payload || {})
  }, null, 2), "utf8");
  fs.writeFileSync(manifestPath, JSON.stringify({
    status: "round1_analysis_ready",
    runId: run.id,
    packageDir,
    outputPath,
    inputPath,
    ruleDocumentPath: ruleDocument.path,
    usage: usage || null,
    purpose: "第1轮只发送用户口播文稿和根目录规则md，由大模型按规则文档末尾模板输出文稿理解与封面结构判断。"
  }, null, 2), "utf8");

  return { packageDir, outputPath, inputPath, manifestPath };
}

function resolveUserSelectedStyle(input) {
  const selected = input.selectedStyle;
  if (!selected?.name || !selected?.skill?.folderPath || !(selected.referenceFolderPath || selected.folderPath)) {
    throw new Error("请先在当前界面分支下点击一张风格参考图。");
  }

  const scope = resolveSelectedSkillScope(input);
  const selectedSkill = findAtomicSkills().find((skill) => skill.folderPath === selected.skill.folderPath);
  if (!selectedSkill || !scope.candidates.some((skill) => skill.folderPath === selectedSkill.folderPath)) {
    throw new Error("用户选择的风格不在当前界面分支对应的原子化技能范围内。");
  }

  const allowedStyles = skillStyles(selectedSkill, input.branchSelection || {});
  const selectedFolderPath = selected.referenceFolderPath || selected.folderPath;
  const selectedStyle = allowedStyles.find((style) =>
    style.name === selected.name &&
    path.resolve(style.folderPath || style.referenceFolderPath || "") === path.resolve(selectedFolderPath)
  );
  if (!selectedStyle) {
    throw new Error("用户选择的参考图不属于当前界面分支，请重新点击当前画廊中的风格图。");
  }

  return { scope, selectedSkill, selectedStyle };
}

function previousPlanForPromptRegeneration(input, selectedSkill, selectedStyle) {
  const previousRunId = String(input.diversity?.previousRunId || "").trim();
  if (!previousRunId) return null;
  const previousPlan = readRunPlan(previousRunId);
  if (!previousPlan?.finalPromptResult) return null;
  const previousStyle = previousPlan.selectedStyle || {};
  const previousStyleFolder = previousStyle.referenceFolderPath || previousStyle.folderPath || "";
  const currentStyleFolder = selectedStyle.folderPath || selectedStyle.referenceFolderPath || "";
  const sameStyle = previousStyle.name === selectedStyle.name
    && previousStyleFolder
    && currentStyleFolder
    && path.resolve(previousStyleFolder) === path.resolve(currentStyleFolder);
  const sameSkill = previousPlan.selectedSkill?.folderPath === selectedSkill.folderPath;
  return sameStyle && sameSkill ? { ...previousPlan, id: previousRunId } : null;
}

async function makeUserSelectedStylePlan(run) {
  const input = run.payload || {};
  const config = getApiConfig();
  const modelTrace = [];
  const { scope, selectedSkill, selectedStyle } = resolveUserSelectedStyle(input);
  const selectedStyleKey = styleKeyFor(selectedSkill, selectedStyle);
  const previousPlan = previousPlanForPromptRegeneration(input, selectedSkill, selectedStyle);
  const regenerationRequested = Boolean(previousPlan);
  const runtimeRootDocuments = [
    ...projectRuntimeRuleDocuments(),
    ...selectedSkillRuntimeRuleDocuments(selectedSkill.folderPath)
  ];

  const finalPromptPackage = buildFinalPromptPackage(selectedSkill.folderPath, selectedStyle.name, {
    includeContent: true,
    referenceFolderPath: selectedStyle.folderPath || selectedStyle.referenceFolderPath
  });
  if (!finalPromptPackage.referenceImage) {
    throw new Error("用户选择的风格没有找到可用于 Codex 生图的参考图。");
  }
  finalPromptPackage.rootRuleDocuments = runtimeRootDocuments;
  finalPromptPackage.purpose = "用户已在界面锁定原子化技能、叶子风格和参考图；文本模型只按泛化模板填写当前文稿变量，并仅参考随请求提供的项目规则和该技能根目录规则。若必填占位符未填，系统会携带同一篇文章和完整上下文自动重试一次。";

  const baseMessages = finalPromptMessages(input, finalPromptPackage, {
    flow: "ui_selected_style_single_text_round",
    selectionLocked: true,
    selectedSkill: {
      name: selectedSkill.name,
      folderPath: selectedSkill.folderPath
    },
    selectedStyle: {
      name: selectedStyle.name,
      folderPath: selectedStyle.folderPath || selectedStyle.referenceFolderPath,
      referenceImagePath: finalPromptPackage.referenceImage.imagePath
    },
    instruction: "用户已经通过界面图片完成技能和风格选择。只分析口播文稿并填写所选泛化模板，禁止重新选风格。"
  });
  const messages = regenerationRequested
    ? buildPromptRegenerationMessages(baseMessages, previousPlan)
    : baseMessages;

  const grammarGuide = readRealPersonGrammarGuide(finalPromptPackage);
  const sentDocuments = [
    ...runtimeRootDocuments.map((doc) => ({
      name: doc.name,
      path: doc.path,
      role: doc.role,
      bytes: Buffer.byteLength(doc.content || "", "utf8")
    })),
    ...(finalPromptPackage.referenceStyleDocuments || []).map((doc) => ({
      name: doc.name,
      path: doc.path,
      role: doc.name === "泛化模板.md" ? "fill_only_generalization_template" : "template_writing_guidance_only",
      bytes: Buffer.byteLength(doc.content || "", "utf8")
    })),
    ...(grammarGuide ? [{
      name: grammarGuide.name,
      path: grammarGuide.path,
      role: grammarGuide.role,
      bytes: Buffer.byteLength(grammarGuide.content || "", "utf8")
    }] : [])
  ];

  appendRunProgress(run.id, {
    round: 1,
    name: "user_selected_style_template_fill",
    status: "running",
    model: config.textModel,
    message: regenerationRequested
      ? "用户要求同风格重新生成：已把上一版不满意的完整提示词和变量值发给模型，新变量内容至少需要 70% 不重复。"
      : "已锁定用户点击的风格图，正在按该叶子泛化模板生成最终提示词；如有必填变量遗漏，系统会自动重试一次。",
    requestSummary: {
      selectedScope: scope.label,
      selectedSkill: selectedSkill.name,
      selectedSkillFolderPath: selectedSkill.folderPath,
      selectedStyle: selectedStyle.name,
      selectedStyleKey,
      referenceImage: finalPromptPackage.referenceImage.imagePath,
      sentDocuments,
      transcriptChars: String(input.transcriptText || "").length
    }
  });

  const templateFillRun = await runTemplateFillWithAutomaticRetry({
    messages,
    callModel: (attemptMessages) => callTextModel({
      name: "user_selected_style_template_fill",
      schema: LEAN_FINAL_PROMPT_RESPONSE_SCHEMA,
      messages: attemptMessages,
      maxTokens: 6000,
      config
    }),
    completeResult: (parsed) => completeFinalPromptResult(parsed, finalPromptPackage, input),
    onRetry: (failedAttempt) => {
      modelTrace.push({
        round: 1,
        name: "user_selected_style_template_fill_incomplete",
        attempt: failedAttempt.attempt,
        status: "rejected_for_unfilled_template_variables",
        output: failedAttempt.parsed,
        error: failedAttempt.error,
        unresolvedTokens: failedAttempt.unresolvedTokens,
        usage: failedAttempt.usage
      });
      appendRunProgress(run.id, {
        round: 1,
        name: "user_selected_style_template_fill_retry",
        status: "retrying",
        message: `模型第 ${failedAttempt.attempt} 次结果仍有未填写变量，系统正在自动重新发送同一篇文章和完整上下文。`,
        diagnostics: {
          unresolvedTokens: failedAttempt.unresolvedTokens,
          error: failedAttempt.error
        }
      });
    }
  });
  const { modelRound, result: finalPromptResult, attemptCount, automaticRetryCount } = templateFillRun;
  modelTrace.push({
    round: 1,
    name: "user_selected_style_template_fill",
    attempt: attemptCount,
    output: finalPromptResult,
    usage: modelRound.raw?.usage || null
  });

  appendRunProgress(run.id, {
    round: 1,
    name: "user_selected_style_template_fill",
    status: "completed",
    message: regenerationRequested
      ? "同风格新版本已生成；系统已要求模型至少 70% 不重复，并直接采用本次完整返回结果。"
      : automaticRetryCount
        ? "已自动重试并补全遗漏变量，现已按用户所选风格模板生成最终提示词。"
        : "已按用户所选风格模板生成最终提示词。",
    output: finalPromptResult,
    usage: modelRound.raw?.usage || null,
    attempts: attemptCount,
    automaticRetryCount
  });

  const imageModelPackage = createImageModelPackageManifest(run, finalPromptPackage, finalPromptResult);
  appendRunProgress(run.id, {
    round: "package",
    name: "package_written",
    status: "completed",
    message: "规则草稿、所选参考图和 Codex 生图任务包已写入本地。",
    packageDir: imageModelPackage.packageDir
  });
  writeRunProgress(run.id, {
    ...readRunProgress(run.id),
    status: "completed"
  });

  const selectedSkillSummary = {
    id: selectedSkill.id,
    name: selectedSkill.name,
    mode: selectedSkill.mode,
    folderPath: selectedSkill.folderPath
  };
  return {
    status: "user_selected_style_plan_ready",
    note: regenerationRequested
      ? "已按同一风格重新泛化；70% 不重复是发送给模型的直接要求，本次完整返回结果未做二次相似度检测。"
      : automaticRetryCount
        ? "第一次模板填空存在遗漏，系统已自动重新发送同一篇文章和完整上下文，并生成完整结果。"
        : "用户通过参考图锁定风格；文本模型已按该叶子泛化模板填空。",
    mode: input.mode,
    title: input.title,
    coverCanvas: coverCanvasFrom(input, config),
    api: {
      textProvider: effectiveTextProvider(config),
      textBaseUrl: config.textBaseUrl,
      textModel: config.textModel,
      imageBaseUrl: config.imageBaseUrl,
      imageSize: coverCanvasFrom(input, config).imageSize,
      imageAspectRatio: coverCanvasFrom(input, config).aspectRatio,
      imageQuality: config.imageQuality
    },
    selectedScope: {
      label: scope.label,
      targetDir: scope.targetDir,
      candidateSkillCount: scope.candidates.length
    },
    selectedSkill: selectedSkillSummary,
    selectedStyle: finalPromptPackage.selectedStyle,
    diversity: {
      intent: regenerationRequested ? "same_style_prompt_regeneration" : "user_selected_style",
      selectedStyleKey,
      allowAutomaticStyleReroll: false
    },
    selectionPlan: null,
    finalPromptResult,
    templateFill: {
      attemptCount,
      automaticRetryCount
    },
    regeneration: {
      requested: regenerationRequested,
      previousRunId: previousPlan?.id || "",
      requestedDifferenceRatio: REQUESTED_PROMPT_REGENERATION_DIFFERENCE_RATIO,
      similarityCheckPerformed: false,
      policy: "accept_first_complete_model_result"
    },
    modelTrace,
    contextPackage: {
      runtimeRuleDocuments: runtimeRootDocuments.map(({ content, ...doc }) => doc),
      referenceStyleDocuments: (finalPromptPackage.referenceStyleDocuments || []).map(({ content, ...doc }) => doc),
      referenceImage: finalPromptPackage.referenceImage,
      imageModelPackage
    }
  };
}

async function makeFocusedModelPlan(run) {
  const input = run.payload || {};
  const branchSelection = effectiveBranchSelection(input);
  const config = getApiConfig();
  const modelTrace = [];
  const ruleDocument = readRootAnalysisRuleDocument();
  // Both real and non-real first-pass planning need the same script-deconstruction rule,
  // but not the package's full cross-project path inventory.
  const scriptDeconstructionRuleDocument = buildScriptDeconstructionPackage("all", { includeContent: true }).scriptDeconstructionDocument;
  const rawScope = resolveSelectedSkillScope(input);
  const diversity = sanitizeDiversityControls(input.diversity);
  const candidateDiversity = filterCandidateSkillsForDiversity(rawScope.candidates, diversity);
  const scope = {
    ...rawScope,
    candidates: candidateDiversity.candidates,
    originalCandidateCount: rawScope.candidates.length
  };
  const candidateSkills = scope.candidates.map((skill) => candidateSkillRecord(skill, branchSelection, {
    includeSelectionDocuments: scope.candidates.length > 1
  }));

  if (!candidateSkills.length) {
    throw new Error(`没有在所选范围内找到原子化技能：${scope.targetDir}`);
  }

  writeRunProgress(run.id, {
    status: "running",
    provider: effectiveTextProvider(config),
    model: config.textModel,
    events: [
      {
        at: new Date().toISOString(),
        round: 1,
        name: "focused_skill_style_planning",
        status: "running",
        model: config.textModel,
        message: "第1步：按用户界面选择缩小候选范围，正在让模型选择原子化技能、参考风格和封面规划。",
        requestSummary: {
          selectedScope: scope.label,
          targetDir: scope.targetDir,
          diversity: {
            intent: diversity.intent,
            excludedSkillCount: candidateDiversity.excludedSkillFolderPaths.length,
            skillExclusionApplied: candidateDiversity.exclusionApplied,
            skillExclusionReason: candidateDiversity.exclusionReason,
            excludedStyleCount: diversity.excludeStyleKeys.length
          },
          originalCandidateSkillCount: scope.originalCandidateCount,
          candidateSkillCount: candidateSkills.length,
          sentDocuments: [
          {
            name: ruleDocument.name,
            path: ruleDocument.path,
            role: "root_system_rule",
            bytes: Buffer.byteLength(ruleDocument.content || "", "utf8")
          },
          ...(scriptDeconstructionRuleDocument ? [{
            name: scriptDeconstructionRuleDocument.name,
            path: scriptDeconstructionRuleDocument.path,
            role: "script_deconstruction_rule",
            bytes: Buffer.byteLength(scriptDeconstructionRuleDocument.content || "", "utf8")
          }] : []),
          ...candidateSkills.flatMap((skill) =>
              (skill.rootMarkdownDocuments || []).map((doc) => ({
                name: doc.name,
                path: doc.path,
                role: doc.role || "skill_root_markdown",
                bytes: Buffer.byteLength(doc.content || "", "utf8")
              }))
            )
          ],
          transcriptDocumentNames: input.transcriptDocuments?.map((doc) => doc.name) || []
        }
      }
    ]
  });

  const round1Messages = [
    {
      role: "system",
      content: [
        "你是封面标题智能体的规则草稿规划模型。",
        "你必须只在用户界面已经缩小的候选原子化技能范围内判断，不要跳出候选目录。",
        "你会收到：用户口播文稿、用户选择的大类/分支、素材说明、项目根目录规则、必要的精简技能选择文档、当前分支可用参考风格名。界面范围内只有一个非真人技能时，不再发送该技能根目录 md。",
        "你还会收到《口播文稿拆解》规则 md。先按其中的拆解方法理解口播内容，再在用户界面限定的候选范围内选择技能和参考风格。",
        "你的任务是：选择一个原子化技能，选择一个参考风格，规划封面标题、重点名词、背景/主体图层、文字和图片关系。",
        "如果候选只有一个技能，也要基于该技能的案例索引选择最合适的参考风格。",
        "如果 diversityControls.excludeSkillFolderPaths 里列出了上次已经用过的原子化技能，并且当前候选里还有其他技能，则这次不要再选择被排除的技能。",
        "如果只能使用同一个原子化技能，则优先选择 diversityControls.excludeStyleKeys 之外的参考风格，让同一篇稿件也能产生不同视觉方向。",
        "selectedAtomicSkill.folderPath 必须从 candidateSkills 里原样复制。",
        "selectedStyle.name 必须从所选技能的 availableReferenceStyles 里原样复制；如果该技能没有参考风格，则填空字符串。",
        "输出必须精简：选择理由和规划字段各控制在 120 个汉字以内，warnings 最多 3 条。",
        "不要生成最终生图提示词，本步只做规划和参考风格选择。只返回 JSON。"
      ].join("\n")
    },
    {
      role: "user",
      content: modelUserContext(input, {
        userBrief: buildUserBrief(input),
        uiSelection: branchSelection,
        selectedScope: {
          label: scope.label,
          targetDir: scope.targetDir,
          originalCandidateSkillCount: scope.originalCandidateCount,
          candidateSkillCountAfterDiversity: candidateSkills.length
        },
        diversityControls: {
          intent: diversity.intent,
          excludeSkillFolderPaths: candidateDiversity.excludedSkillFolderPaths,
          excludeStyleKeys: diversity.excludeStyleKeys,
          skillExclusionApplied: candidateDiversity.exclusionApplied,
          skillExclusionReason: candidateDiversity.exclusionReason,
          instruction: "Prefer unused atomic skills first. If the UI scope has only one skill, keep that skill and choose an unused reference style when possible."
        },
        rootRuleDocument: {
          name: ruleDocument.name,
          path: ruleDocument.path,
          content: ruleDocument.content
        },
        scriptDeconstructionRuleDocument,
        candidateSkills
      })
    }
  ];

  const round1 = await callTextModel({
    name: "focused_cover_skill_style_planning",
    schema: FOCUSED_SELECTION_RESPONSE_SCHEMA,
    messages: round1Messages,
    maxTokens: 8000
  });
  const selectionPlan = round1.parsed;
  modelTrace.push({ round: 1, name: "focused_skill_style_planning", output: selectionPlan, usage: round1.raw?.usage || null });
  appendRunProgress(run.id, {
    round: 1,
    name: "focused_skill_style_planning",
    status: "completed",
    message: "第1步完成：模型已在候选范围内选出原子化技能、参考风格和封面规划。",
    output: selectionPlan,
    usage: round1.raw?.usage || null
  });

  let selectedSkill = findSkillFromSelection(selectionPlan.selectedAtomicSkill, input.mode || "all");
  if (!selectedSkill || !candidateSkills.some((skill) => skill.folderPath === selectedSkill.folderPath)) {
    selectedSkill = scope.candidates[0];
  }

  const availableStyles = skillStyles(selectedSkill, branchSelection);
  let selectedStyle = selectStyleWithDiversity(selectedSkill, selectionPlan.selectedStyle, diversity, branchSelection);
  if (!selectedStyle && availableStyles.length) selectedStyle = availableStyles[0];
  const selectedStyleName = selectedStyle?.name || selectionPlan.selectedStyle?.name || "";
  const selectedStyleKey = selectedStyle ? styleKeyFor(selectedSkill, selectedStyle) : "";

  const finalPromptPackage = buildFinalPromptPackage(selectedSkill.folderPath, selectedStyleName, { includeContent: true });
  const round2Messages = finalPromptMessages(input, finalPromptPackage, {
    rootRuleDocument: {
      name: ruleDocument.name,
      path: ruleDocument.path
    },
    selectionPlan
  });

  appendRunProgress(run.id, {
    round: 2,
    name: "final_prompt",
    status: "running",
    model: config.textModel,
    message: "第2步：展开选中风格文件夹、参考图和规则md，正在生成最终 Codex 生图提示词。",
    requestSummary: {
      selectedSkill: selectedSkill.name,
      selectedSkillFolderPath: selectedSkill.folderPath,
      selectedStyle: selectedStyleName || "无参考风格",
      selectedStyleKey,
      referenceImage: finalPromptPackage.referenceImage?.imagePath || null,
      experimentExampleCount: finalPromptPackage.experimentExamples?.length || 0,
      rootRuleDocumentCount: finalPromptPackage.rootRuleDocuments?.length || 0,
      referenceStyleDocumentCount: finalPromptPackage.referenceStyleDocuments?.length || 0,
      sentDocuments: [
        ...(finalPromptPackage.referenceStyleDocuments || []).map((doc) => ({
          name: doc.name,
          path: doc.path,
          role: doc.name === "泛化模板.md" ? "fill_only_generalization_template" : "template_writing_guidance_only",
          bytes: Buffer.byteLength(doc.content || "", "utf8")
        })),
        ...(() => {
          const guide = readRealPersonGrammarGuide(finalPromptPackage);
          return guide ? [{ name: guide.name, path: guide.path, role: guide.role, bytes: Buffer.byteLength(guide.content, "utf8") }] : [];
        })()
      ]
    }
  });

  const round2 = await callTextModel({
    name: "cover_final_prompt_preparation",
    schema: LEAN_FINAL_PROMPT_RESPONSE_SCHEMA,
    messages: round2Messages,
    maxTokens: 8000
  });
  const finalPromptResult = completeFinalPromptResult(round2.parsed, finalPromptPackage, input);
  modelTrace.push({ round: 2, name: "final_prompt", output: finalPromptResult, usage: round2.raw?.usage || null });
  appendRunProgress(run.id, {
    round: 2,
    name: "final_prompt",
    status: "completed",
    message: "第2步完成：最终提示词和 Codex 生图任务包已生成。",
    output: finalPromptResult,
    usage: round2.raw?.usage || null
  });

  const imageModelPackage = createImageModelPackageManifest(run, finalPromptPackage, finalPromptResult);
  appendRunProgress(run.id, {
    round: 3,
    name: "package_written",
    status: "completed",
    message: "规则草稿和 Codex 生图任务包已写入本地。",
    packageDir: imageModelPackage.packageDir
  });
  writeRunProgress(run.id, {
    ...readRunProgress(run.id),
    status: "completed"
  });

  return {
    status: "focused_plan_ready",
    note: "当前链路：用户界面选择先缩小候选原子化技能范围；Codex 只在该范围内选参考风格；再展开选中风格文件夹生成最终生图提示词。",
    mode: input.mode,
    title: input.title,
    coverCanvas: coverCanvasFrom(input, config),
    api: {
      textProvider: effectiveTextProvider(config),
      textBaseUrl: config.textBaseUrl,
      textModel: config.textModel,
      imageBaseUrl: config.imageBaseUrl,
      imageSize: coverCanvasFrom(input, config).imageSize,
      imageAspectRatio: coverCanvasFrom(input, config).aspectRatio,
      imageQuality: config.imageQuality
    },
    selectedScope: {
      label: scope.label,
      targetDir: scope.targetDir,
      originalCandidateSkillCount: scope.originalCandidateCount,
      candidateSkillCount: candidateSkills.length
    },
    selectedSkill,
    selectedStyle: finalPromptPackage.selectedStyle,
    diversity: {
      intent: diversity.intent,
      skillExclusionApplied: candidateDiversity.exclusionApplied,
      skillExclusionReason: candidateDiversity.exclusionReason,
      excludedSkillFolderPaths: candidateDiversity.excludedSkillFolderPaths,
      excludedStyleKeys: diversity.excludeStyleKeys,
      selectedSkillFolderPath: selectedSkill.folderPath,
      selectedStyleKey
    },
    selectionPlan,
    finalPromptResult,
    modelTrace,
    contextPackage: {
      rootRuleDocument: {
        name: ruleDocument.name,
        path: ruleDocument.path
      },
      candidateSkills,
      finalPromptPackage,
      imageModelPackage
    }
  };
}

async function makeSingleRoundModelPlan(run) {
  const input = run.payload || {};
  const config = getApiConfig();
  const modelTrace = [];
  const ruleDocument = readRootAnalysisRuleDocument();
  const transcriptText = input.transcriptText || (input.files?.script || []).map((file) => file.text || "").join("\n\n");

  writeRunProgress(run.id, {
    status: "running",
    provider: effectiveTextProvider(config),
    model: config.textModel,
    events: [
      {
        at: new Date().toISOString(),
        round: 1,
        name: "single_round_script_analysis",
        status: "running",
        model: config.textModel,
        message: "第1轮：只发送口播文稿和根目录规则md，等待模型返回规则文档要求的判断稿。",
        requestSummary: {
          messages: [
            { role: "system", chars: 136 },
            { role: "user", name: ruleDocument.name, chars: ruleDocument.content.length },
            { role: "user", name: "用户口播文稿", chars: transcriptText.length }
          ],
          sentDocuments: [
            {
              name: ruleDocument.name,
              path: ruleDocument.path,
              role: "round1_rule_document"
            }
          ],
          transcriptDocumentNames: input.transcriptDocuments?.map((doc) => doc.name) || []
        }
      }
    ]
  });

  const round1Messages = [
    {
      role: "system",
      content: [
        "你是封面标题智能体的第1轮文稿分析模型。",
        "本轮只做文稿理解、标题形态判断、名词具象化判断、画面结构判断。",
        "你必须严格按照用户提供的规则md执行，尤其是规则md结尾的完整输出模板。",
        "不要选择具体参考风格，不要读取原子化技能文件夹，不要生成最终生图提示词。",
        "请直接输出中文分析稿，不要输出JSON，不要输出代码块。"
      ].join("\n")
    },
    {
      role: "user",
      content: [
        coverRatioFirstSentence(input),
        "【规则md：封面智能体通用规则_案例增强完整版.md】",
        ruleDocument.content
      ].join("\n\n")
    },
    {
      role: "user",
      content: [
        "【用户口播文稿】",
        transcriptText || "用户暂未提供口播文稿。"
      ].join("\n\n")
    }
  ];

  const round1 = await callTextModelText({
    messages: round1Messages,
    maxTokens: 16000
  });
  const packageInfo = writeRound1AnalysisPackage(run, ruleDocument, round1.text, round1.raw?.usage || null);
  const round1Analysis = {
    text: round1.text,
    packageDir: packageInfo.packageDir,
    outputPath: packageInfo.outputPath,
    ruleDocumentPath: ruleDocument.path
  };
  modelTrace.push({ round: 1, name: "single_round_script_analysis", output: round1Analysis, usage: round1.raw?.usage || null });

  appendRunProgress(run.id, {
    round: 1,
    name: "single_round_script_analysis",
    status: "completed",
    message: "第1轮完成：模型已按根目录规则md返回文稿判断稿，未继续进入第2/3/4轮。",
    output: round1Analysis,
    usage: round1.raw?.usage || null
  });
  writeRunProgress(run.id, {
    ...readRunProgress(run.id),
    status: "completed"
  });

  return {
    status: "round1_analysis_ready",
    note: "当前 Harness 已切换为单轮模式：只调用第1轮，发送用户口播文稿 + 封面智能体通用规则_案例增强完整版.md。",
    mode: input.mode,
    title: input.title,
    api: {
      textProvider: effectiveTextProvider(config),
      textBaseUrl: config.textBaseUrl,
      textModel: config.textModel
    },
    round1Policy: {
      sent: [
        "用户口播文稿",
        "封面智能体通用规则_案例增强完整版.md"
      ],
      notSent: [
        "原子化技能目录",
        "原子化技能说明md",
        "案例索引md",
        "参考图",
        "实验文件夹",
        "最终生图提示词包"
      ],
      nextStepUse: "这份第1轮判断稿将作为后续第2轮选择原子化技能的输入。"
    },
    round1Analysis,
    modelTrace,
    contextPackage: {
      round1RuleDocument: {
        name: ruleDocument.name,
        path: ruleDocument.path
      },
      round1OutputPath: packageInfo.outputPath,
      round1PackageDir: packageInfo.packageDir
    }
  };
}

function normalizeMatchText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\\\/\s，,。._\-、：:“”"'（）()【】\[\]{}]+/g, "")
    .replace(/原子化技能$/u, "");
}

function diceSimilarity(left, right) {
  const a = normalizeMatchText(left);
  const b = normalizeMatchText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return Math.min(0.98, Math.min(a.length, b.length) / Math.max(a.length, b.length) + 0.35);
  if (a.length === 1 || b.length === 1) return a === b ? 1 : 0;

  const counts = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const gram = a.slice(i, i + 2);
    counts.set(gram, (counts.get(gram) || 0) + 1);
  }

  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const gram = b.slice(i, i + 2);
    const count = counts.get(gram) || 0;
    if (!count) continue;
    counts.set(gram, count - 1);
    overlap += 1;
  }

  return (2 * overlap) / (a.length + b.length - 2);
}

function bestTextMatch(items, selectors, itemSelectors, minimumScore = 0.72) {
  let best = null;
  let bestScore = 0;
  for (const item of items) {
    for (const selector of selectors.filter(Boolean)) {
      for (const itemSelector of itemSelectors(item).filter(Boolean)) {
        const score = diceSimilarity(selector, itemSelector);
        if (score > bestScore) {
          best = item;
          bestScore = score;
        }
      }
    }
  }
  return bestScore >= minimumScore ? best : null;
}

function findSkillFromSelection(selection, mode) {
  const skills = findAtomicSkills().filter((skill) => mode === "all" || skill.mode === mode || skill.mode === "general");
  const selectedTexts = [
    selection?.folderPath,
    selection?.name,
    selection?.selectedAtomicSkill?.folderPath,
    selection?.selectedAtomicSkill?.name
  ];
  return (
    skills.find((skill) => skill.folderPath === selection?.folderPath) ||
    skills.find((skill) => skill.name === selection?.name) ||
    bestTextMatch(
      skills,
      selectedTexts,
      (skill) => [skill.folderPath, path.relative(PROJECT_ROOT, skill.folderPath), skill.name],
      0.74
    ) ||
    skills.find((skill) => skill.id === selection?.id) ||
    null
  );
}

function findStyleFromSelection(skill, styleSelection, branchSelection = {}) {
  const styles = skillStyles(skill, branchSelection);
  const selectedTexts = [
    styleSelection?.folderPath,
    styleSelection?.name,
    styleSelection?.selectedStyle?.folderPath,
    styleSelection?.selectedStyle?.name
  ];
  const selectedName = styleSelection?.name || styleSelection?.selectedStyle?.name;
  return (
    styles.find((style) => style.folderPath === styleSelection?.folderPath) ||
    styles.find((style) => style.name === selectedName) ||
    bestTextMatch(styles, selectedTexts, (style) => [style.folderPath, style.name], 0.64) ||
    styles[0] ||
    null
  );
}

function finalPromptMessages(input, finalPromptPackage, scriptDeconstruction = null) {
  const coverTitleContract = specifiedCoverTitleContract(input.title);
  const guidanceOnlyContent = (doc) => {
    const content = String(doc.content || doc.preview || "");
    const executableHeading = content.search(/^##\s+(?:[一二三四五六七八九十]+、)?(?:万能提示词结构|泛化提示词模板|通用提示词模板|泛化填空模板)\s*$/m);
    return (executableHeading > 0 ? content.slice(0, executableHeading) : content).trim();
  };
  const referenceStyleDocuments = finalPromptPackage.referenceStyleDocuments || [];
  const runtimeRuleDocuments = (finalPromptPackage.rootRuleDocuments || [])
    .filter((doc) => doc.name !== HUMAN_REALISM_DOCUMENT_NAME)
    .map((doc) => ({
      name: doc.name,
      path: doc.path,
      role: doc.role || "runtime_rule_document",
      usageBoundary: "只用于理解用户文稿、当前原子化技能的通用规则以及标题和真人画面规则；不能改写用户已选风格，也不能替代泛化模板结构。",
      content: doc.content || ""
    }));
  const generalizationTemplate = referenceStyleDocuments.find((doc) => doc.name === "泛化模板.md");
  if (!generalizationTemplate) {
    throw new Error(`所选参考风格缺少泛化模板.md：${finalPromptPackage.selectedStyle?.referenceFolderPath || "unknown style folder"}`);
  }
  const executableTemplateVariants = extractExecutableTemplateVariants(generalizationTemplate);
  const templateVariableGuidance = extractTemplateVariableGuidance(generalizationTemplate);
  const chineseGrammarVariableGuide = readRealPersonGrammarGuide(finalPromptPackage);
  const templateWritingGuidanceDocuments = referenceStyleDocuments
    .filter((doc) => doc.name !== "泛化模板.md" && doc.name !== HUMAN_REALISM_DOCUMENT_NAME)
    .map((doc) => ({
      name: doc.name,
      path: doc.path,
      role: "template_writing_guidance_only",
      usageBoundary: "只用于理解参考图、变量含义和泛化方法；不能作为最终提示词的段落结构。",
      content: guidanceOnlyContent(doc)
    }));
  const fillOnlyGeneralizationTemplate = {
    name: generalizationTemplate.name,
    path: generalizationTemplate.path,
    role: "fill_only_generalization_template",
    usageBoundary: "这是唯一可执行结构。只能选择其中一个版本，并填写该版本列出的全部占位符。",
    variableGuidance: templateVariableGuidance,
    executableVariants: executableTemplateVariants
  };
  const finalPromptPackageSummary = {
    stage: finalPromptPackage.stage,
    selectedStyle: finalPromptPackage.selectedStyle,
    referenceImage: finalPromptPackage.referenceImage,
    referenceImages: finalPromptPackage.referenceImages || [],
    outputRequirement: finalPromptPackage.outputRequirement
  };

  return [
    {
      role: "system",
      content: [
        "你是封面标题智能体唯一一次文本调用中的模板填空模型。",
        "用户已经在界面点击选定原子化技能、叶子参考风格和参考图片。你必须根据该风格的唯一填空模板、书写指导、运行时规则和用户输入，只返回模板变量。",
        "最高硬性规则：fillOnlyGeneralizationTemplate 是唯一允许执行的提示词结构。你无权撰写 positivePrompt，只能选择一个 template id，并逐项填写 templateValues。",
        "硬性规则：templateWritingGuidanceDocuments 是‘教你怎样理解和泛化提示词’的一类指导文件，只能帮助确定变量值，绝不能成为最终提示词结构。",
        "硬性规则：runtimeRuleDocuments 用于拆解口播文稿和约束画面内容；用户已经点击锁定原子化技能、所选参考风格和参考图，禁止重新选择或推荐其他风格。",
        "真人出镜硬性规则：chineseGrammarVariableGuide 说明中文名词、动作、场景、情绪和标题变量怎样填写。变量值必须具体并能直接放回原句，禁止原样输出抽象变量名。",
        "人物主体硬性规则：模板中出现【人物主体】时，若用户文稿明确写出该人物姓名，必须逐字保留姓名；严禁把姓名泛化成职业、身份或评价词。",
        "硬性规则：只允许读取 runtimeRuleDocuments 中已提供的项目规则和当前原子化技能根目录规则；不得读取未提供的根目录 md、案例索引、实验文件夹或其他风格文件夹。",
        "硬性规则：selectedTemplateVariantId 必须等于 executableVariants 中真实存在的 id；templateValues 的 token 必须逐字复制模板占位符，不能改名。",
        "硬性规则：每个占位符必须填写一次。普通变量必须填写具体内容；名称含“可选”的变量如果文稿没有可靠依据，必须返回空字符串，服务端会将它删除。value 不能包含模板外的新段落、新公式或额外信息层级。",
        "用户指定标题硬性规则：如果 coverTitleContract.userSpecified 为 true，coverTitleContract.exactTitle 就是唯一封面主标题和大字内容。所有主标题、大字、核心标题、实际上屏文字等变量必须服从它，禁止重新提炼、改写、缩写、扩写或另拟主标题。模板需要拆成多组文字时，只能按构图拆行，组合后的字符内容和顺序必须与 exactTitle 完全一致。",
        "硬性规则：画布比例变量按 coverCanvas.aspectRatio 填写。",
        "用户画布要求：userBrief.creativeBrief 中的每张图片用途和整体说明参与变量填写。每张用途只作用于对应参考图，说明不作为上屏文字；画布卡片坐标只表示参考关系。用户标题沿用 coverTitleContract，所选风格模板保持锁定。",
        "硬性规则：reasoningSummary 只需简短确认占位符来自用户文稿，不要重复生成提示词正文。",
        "最终 positivePrompt 将由服务端把 templateValues 填回原模板生成；你的任何自由改写都不会被采用。",
        "不要返回 Markdown，不要返回额外解释，只返回符合 JSON schema 的 JSON。"
      ].join("\n")
    },
    {
      role: "user",
      content: modelUserContext(input, {
          userBrief: buildUserBrief(input),
          coverTitleContract,
          coverCanvas: coverCanvasFrom(input),
          coverCanvasInstruction: "这一项来自用户界面选择。生成最终生图提示词时必须明确要求按该比例构图，但不要把比例写进参考风格规则文档本体。",
          scriptDeconstruction,
          runtimeRuleDocuments,
          templateComplianceInstruction: {
            priority: "highest",
            action: "只返回所选模板版本 id 和占位符值；服务端负责原样填回模板。",
            templateValueRequirement: "templateValues 必须覆盖所选 executableVariant 的全部 placeholders，token 必须完全一致。"
          },
          templateWritingGuidanceDocuments,
          chineseGrammarVariableGuide,
          fillOnlyGeneralizationTemplate,
          finalPromptPackage: finalPromptPackageSummary
        })
    }
  ];
}

function completeFinalPromptResult(leanResult, finalPromptPackage, input) {
  const selectedStyle = finalPromptPackage?.selectedStyle || {};
  const referenceImage = finalPromptPackage?.referenceImage || {};
  const coverTitleContract = specifiedCoverTitleContract(input.title);
  const generalizationTemplate = (finalPromptPackage?.referenceStyleDocuments || []).find((doc) => doc.name === "泛化模板.md");
  if (!generalizationTemplate) {
    throw new Error(`所选参考风格缺少泛化模板.md：${selectedStyle?.referenceFolderPath || "unknown"}`);
  }
  const renderedTemplate = renderFilledGeneralizationTemplate({
    templateDocument: generalizationTemplate,
    selectedVariantId: leanResult?.selectedTemplateVariantId,
    templateValues: leanResult?.templateValues,
    aspectRatio: coverCanvasFrom(input).aspectRatio
  });
  const inheritedPrompt = inheritRealPersonSharedPromptRules(
    prependCoverRatioToGeneratedPrompt(renderedTemplate.positivePrompt, input),
    {
      enabled: isRealPersonSkillPackage(finalPromptPackage),
      rootRuleDocuments: finalPromptPackage?.rootRuleDocuments || []
    }
  );
  const generatedImagePrompt = {
    positivePrompt: prependSpecifiedCoverTitle(
      inheritedPrompt,
      coverTitleContract.exactTitle
    ),
    negativePrompt: "",
    titleText: coverTitleContract.exactTitle,
    layoutInstructions: "",
    materialUsage: ""
  };
  const promptSources = [
    {
      name: generalizationTemplate.name,
      path: generalizationTemplate.path,
      role: "generalization_template_used"
    },
    ...(finalPromptPackage?.referenceStyleDocuments || [])
      .filter((doc) => doc.name !== "泛化模板.md" && doc.name !== HUMAN_REALISM_DOCUMENT_NAME)
      .map((doc) => ({
        name: doc.name,
        path: doc.path,
        role: "template_writing_guidance_only"
      })),
    ...(finalPromptPackage?.rootRuleDocuments || [])
      .filter((doc) => doc.name !== HUMAN_REALISM_DOCUMENT_NAME)
      .map((doc) => ({
        name: doc.name,
        path: doc.path,
        role: doc.role || "runtime_rule_document"
      })),
    ...(() => {
      const guide = readRealPersonGrammarGuide(finalPromptPackage);
      return guide ? [{ name: guide.name, path: guide.path, role: guide.role }] : [];
    })()
  ];
  return {
    selectedStyle: {
      name: selectedStyle.name || "",
      folderPath: selectedStyle.referenceFolderPath || referenceImage.folderPath || "",
      fitReason: leanResult?.reasoningSummary || "",
      notFitBoundaries: []
    },
    selectedReferenceImage: {
      name: referenceImage.name || "",
      imagePath: referenceImage.imagePath || "",
      folderPath: referenceImage.folderPath || ""
    },
    matchedExperimentExamples: [],
    promptSources,
    generatedImagePrompt,
    templateCompliance: {
      templatePath: generalizationTemplate.path,
      selectedVariantId: renderedTemplate.selectedVariantId,
      structureLocked: true,
      filledValues: renderedTemplate.filledValues,
      coverTitleContract,
      exactUserTitleEnforcedByServer: coverTitleContract.userSpecified
    },
    secondPassPackage: {
      systemPromptDocumentPaths: [],
      atomicSkillRootDocumentPaths: [],
      referenceImagePaths: referenceImage.imagePath ? [referenceImage.imagePath] : [],
      experimentImagePaths: [],
      userMaterialPaths: [],
      finalPrompt: generatedImagePrompt.positivePrompt || ""
    },
    reasoningSummary: leanResult?.reasoningSummary || "",
    warnings: leanResult?.warnings || []
  };
}

function mimeTypeForFile(filePath, fallback = "image/png") {
  const ext = path.extname(filePath || "").toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".png") return "image/png";
  return fallback;
}

function imageReferenceToDataUrl(reference) {
  if (reference.dataUrl) return reference.dataUrl;
  if (reference.contentBase64) return `data:${reference.mimeType || "image/png"};base64,${reference.contentBase64}`;
  if (reference.path) {
    const buffer = protectedAssetBuffer(reference.path) || (fs.existsSync(reference.path) ? fs.readFileSync(reference.path) : null);
    if (!buffer) return null;
    return `data:${mimeTypeForFile(reference.path)};base64,${buffer.toString("base64")}`;
  }
  return null;
}

function imageReferenceKey(reference) {
  if (reference.path) {
    try {
      return `path:${fs.realpathSync(reference.path).toLowerCase()}`;
    } catch {
      return `path:${String(reference.path).toLowerCase()}`;
    }
  }
  if (reference.dataUrl) return `data:${reference.dataUrl.slice(0, 160)}`;
  if (reference.contentBase64) return `base64:${reference.contentBase64.slice(0, 160)}`;
  return `${reference.role || ""}:${reference.name || ""}:${reference.assetUrl || ""}`;
}

function selectUserPersonReferences(references = []) {
  return references
    .filter((reference) => reference.role === "user_person_reference_image")
    .slice(0, 1);
}

function selectImageReferencesForImageModel(references = []) {
  const selected = [];
  const seen = new Set();
  const add = (reference) => {
    if (!reference) return;
    const key = imageReferenceKey(reference);
    if (seen.has(key)) return;
    if (!imageReferenceToDataUrl(reference)) return;
    seen.add(key);
    selected.push(reference);
  };
  const byRole = (role) => references.filter((reference) => reference.role === role);

  byRole("user_person_material").forEach(add);
  selectUserPersonReferences(references).forEach(add);
  byRole("user_background_material").forEach(add);
  byRole("user_material_reference").forEach(add);
  return selected;
}

function readFinalPromptForImage(packagePreview) {
  const coverCanvas = normalizeCoverCanvas(packagePreview.imageModelPayload?.coverCanvas || packagePreview.manifest?.coverCanvas || coverCanvasFrom({}));
  const hasUserPersonPortrait = (packagePreview.imageReferences || []).some(
    (reference) => reference.role === "user_person_reference_image"
  );
  const usesBuiltInDefaultPortrait = (packagePreview.imageReferences || []).some(
    (reference) => reference.role === "user_person_reference_image" && reference.source === "built_in_default"
  );
  const hasUserMaterial = (packagePreview.imageReferences || []).some((reference) =>
    ["user_background_material", "user_material_reference", "user_person_material"].includes(reference.role)
  );
  const materialHandlingPrompt = hasUserMaterial
    ? "参考素材处理：主动识别素材中的人物、物体或场景；根据素材说明判断需要提取主体还是保留背景。必要时由模型自行完成主体分离，不依赖用户上传 PNG 蒙版，也不要机械地删除所有素材背景。"
    : "";
  const userPersonIdentityPrompt = hasUserPersonPortrait
    ? usesBuiltInDefaultPortrait
      ? "真人身份硬性规则：用户尚未设置本人照，本次随请求发送的软件内置示例女生正面半身照，是唯一的人物长相与身份参考。必须完全复刻这张照片中人物的脸型、五官、发型和可识别特征；不得混用其他历史人物或虚拟角色。"
      : "真人身份硬性规则：本次随请求发送的用户本人高清正面半身照，是唯一的人物长相与身份参考。必须完全复刻这张照片中人物的脸型、五官、发型和可识别特征；不得使用原子化技能内部旧的本人照片或虚拟女角色。提示词内若出现历史的‘本人/’路径，以本次实际发送的用户本人照片为准。"
    : "";
  const canvasPrompt = [
    `封面比例：${coverCanvas.aspectRatio}`,
    `生图尺寸：${coverCanvas.imageSize}`,
    coverCanvas.instruction || `最终封面必须按 ${coverCanvas.aspectRatio} 画布比例构图。`
  ].filter(Boolean).join("\n");
  const creativePrompt = canvasBriefText(packagePreview.imageModelPayload?.creativeBrief);
  const modelPrompt = packagePreview.imageModelPayload?.finalPromptResult?.generatedImagePrompt;
  if (modelPrompt) {
    return [creativePrompt, userPersonIdentityPrompt, materialHandlingPrompt, String(modelPrompt.positivePrompt || "")]
      .filter(Boolean)
      .join("\n\n")
      .replace(/1536x1152|1536x1024/g, coverCanvas.imageSize)
      .slice(0, 32000);
  }
  return [canvasPrompt, creativePrompt, userPersonIdentityPrompt, materialHandlingPrompt, String(packagePreview.finalPrompt || "")].filter(Boolean).join("\n\n").slice(0, 32000);
}

async function makeStyleRerollPlan(run, options = {}) {
  if (!textApiConfigured()) {
    return {
      status: "text_api_not_configured",
      note: "Text API is required before choosing a new reference style."
    };
  }

  const existingPlan = readRunPlan(run.id);
  if (!existingPlan?.selectedSkill) {
    return {
      status: "plan_not_ready",
      note: "请先生成规则草稿，再请求另一个 Codex 封面风格。"
    };
  }

  const input = run.payload || {};
  const branchSelection = effectiveBranchSelection(input);
  const config = getApiConfig();
  const ruleDocument = readRootAnalysisRuleDocument();
  const selectedSkill =
    findSkillFromSelection(existingPlan.selectedSkill, input.mode || "all") ||
    findSkillFromSelection(existingPlan.selectionPlan?.selectedAtomicSkill, input.mode || "all");

  if (!selectedSkill) {
    return {
      status: "selected_skill_not_found",
      note: "The previous selected atomic skill could not be found."
    };
  }

  const existingStyleKey = existingPlan.diversity?.selectedStyleKey || styleKeyFor(selectedSkill, existingPlan.selectedStyle || {});
  const diversity = sanitizeDiversityControls({
    ...(input.diversity || {}),
    ...(options.diversity || {}),
    intent: "same_skill_new_style",
    lockSkillFolderPath: selectedSkill.folderPath,
    excludeStyleKeys: [
      ...uniqueStrings(input.diversity?.excludeStyleKeys),
      ...uniqueStrings(options.excludeStyleKeys),
      ...uniqueStrings(options.diversity?.excludeStyleKeys),
      existingStyleKey
    ]
  });

  const availableStyles = skillStyles(selectedSkill, branchSelection);
  if (!availableStyles.length) {
    return {
      ...existingPlan,
      status: "style_reroll_unavailable",
      note: "已锁定的原子化技能没有其他参考风格，Codex 将继续使用当前提示词包。"
    };
  }

  const styleCandidates = availableStyles.filter((style) => !styleIsExcluded(selectedSkill, style, diversity.excludeStyleKeys));
  const promptStyles = (styleCandidates.length ? styleCandidates : availableStyles).map((style) => styleRecordForPrompt(selectedSkill, style));

  appendRunProgress(run.id, {
    round: "style-reroll",
    name: "same_skill_new_style",
    status: "running",
    model: config.textModel,
    message: "正在固定当前原子化技能，选择一个新的参考风格，并重新生成 Codex 生图提示词包。",
    requestSummary: {
      lockedSkill: selectedSkill.name,
      lockedSkillFolderPath: selectedSkill.folderPath,
      availableStyleCount: availableStyles.length,
      candidateStyleCountAfterExclusion: promptStyles.length,
      excludedStyleCount: diversity.excludeStyleKeys.length
    }
  });

  const styleMessages = [
    {
      role: "system",
      content: [
        "You are the cover agent's style diversification planner.",
        "The atomic skill is locked. Do not change the atomic skill.",
        "Choose one different reference style under the locked atomic skill.",
        "Avoid excluded style keys unless every available style has already been used.",
        "selectedStyle.name must exactly copy one name from availableReferenceStyles.",
        "Return JSON only."
      ].join("\n")
    },
    {
      role: "user",
      content: modelUserContext(input, {
        userBrief: buildUserBrief(input),
        lockedAtomicSkill: {
          name: selectedSkill.name,
          folderPath: selectedSkill.folderPath
        },
        previousSelectionPlan: existingPlan.selectionPlan || null,
        previousStyle: existingPlan.selectedStyle || null,
        excludedStyleKeys: diversity.excludeStyleKeys,
        availableReferenceStyles: promptStyles
      })
    }
  ];

  const styleRound = await callTextModel({
    name: "same_skill_new_reference_style",
    schema: STYLE_REROLL_RESPONSE_SCHEMA,
    messages: styleMessages,
    maxTokens: 4000
  });
  const styleDecision = styleRound.parsed;
  const selectedStyle = selectStyleWithDiversity(selectedSkill, styleDecision.selectedStyle, diversity, branchSelection);
  const selectedStyleName = selectedStyle?.name || styleDecision.selectedStyle?.name || "";
  const selectedStyleKey = selectedStyle ? styleKeyFor(selectedSkill, selectedStyle) : "";

  appendRunProgress(run.id, {
    round: "style-reroll",
    name: "same_skill_new_style",
    status: "completed",
    message: "新的参考风格已经选出，开始重写最终 Codex 生图提示词。",
    output: {
      ...styleDecision,
      selectedStyleKey
    },
    usage: styleRound.raw?.usage || null
  });

  const mergedSelectionPlan = {
    ...(existingPlan.selectionPlan || {}),
    selectedAtomicSkill: existingPlan.selectionPlan?.selectedAtomicSkill || {
      name: selectedSkill.name,
      folderPath: selectedSkill.folderPath,
      selectionReason: "Locked from previous rule draft."
    },
    selectedStyle: styleDecision.selectedStyle,
    coverPlanning: {
      ...(existingPlan.selectionPlan?.coverPlanning || {}),
      referenceStyleUse:
        styleDecision.coverPlanningAdjustments?.referenceStyleUse ||
        existingPlan.selectionPlan?.coverPlanning?.referenceStyleUse ||
        "",
      imagePromptDirection:
        styleDecision.coverPlanningAdjustments?.imagePromptDirection ||
        existingPlan.selectionPlan?.coverPlanning?.imagePromptDirection ||
        ""
    },
    reasoningSummary: styleDecision.reasoningSummary || existingPlan.selectionPlan?.reasoningSummary || "",
    warnings: [
      ...(existingPlan.selectionPlan?.warnings || []),
      ...(styleDecision.warnings || [])
    ]
  };

  const finalPromptPackage = buildFinalPromptPackage(selectedSkill.folderPath, selectedStyleName, { includeContent: true });
  const round2Messages = finalPromptMessages(input, finalPromptPackage, {
    rootRuleDocument: {
      name: ruleDocument.name,
      path: ruleDocument.path,
      content: ruleDocument.content
    },
    selectionPlan: mergedSelectionPlan,
    styleDiversification: {
      intent: "same_skill_new_style",
      previousStyle: existingPlan.selectedStyle || null,
      selectedStyleKey,
      excludedStyleKeys: diversity.excludeStyleKeys,
      styleDecision
    }
  });

  appendRunProgress(run.id, {
    round: "style-reroll-final-prompt",
    name: "final_prompt",
    status: "running",
    model: config.textModel,
    message: "正在基于新的参考风格重写最终 Codex 生图提示词。",
    requestSummary: {
      selectedSkill: selectedSkill.name,
      selectedStyle: selectedStyleName,
      selectedStyleKey,
      referenceImage: finalPromptPackage.referenceImage?.imagePath || null,
      referenceStyleDocumentCount: finalPromptPackage.referenceStyleDocuments?.length || 0,
      experimentExampleCount: finalPromptPackage.experimentExamples?.length || 0,
      sentDocuments: [
        ...(finalPromptPackage.referenceStyleDocuments || []).map((doc) => ({
          name: doc.name,
          path: doc.path,
          role: doc.name === "泛化模板.md" ? "fill_only_generalization_template" : "template_writing_guidance_only",
          bytes: Buffer.byteLength(doc.content || "", "utf8")
        })),
        ...(() => {
          const guide = readRealPersonGrammarGuide(finalPromptPackage);
          return guide ? [{ name: guide.name, path: guide.path, role: guide.role, bytes: Buffer.byteLength(guide.content, "utf8") }] : [];
        })()
      ]
    }
  });

  const finalRound = await callTextModel({
    name: "cover_final_prompt_preparation",
    schema: LEAN_FINAL_PROMPT_RESPONSE_SCHEMA,
    messages: round2Messages,
    maxTokens: 8000
  });
  const finalPromptResult = completeFinalPromptResult(finalRound.parsed, finalPromptPackage, input);

  appendRunProgress(run.id, {
    round: "style-reroll-final-prompt",
    name: "final_prompt",
    status: "completed",
    message: "新的参考风格提示词包已经写好，可以继续交给 Codex 生图。",
    output: finalPromptResult,
    usage: finalRound.raw?.usage || null
  });

  const imageModelPackage = createImageModelPackageManifest(run, finalPromptPackage, finalPromptResult);
  const nextPlan = {
    ...existingPlan,
    status: "style_reroll_plan_ready",
    note: "同一原子化技能下已切换到新的参考风格，并重新生成 Codex 生图提示词包。",
    selectedSkill,
    selectedStyle: finalPromptPackage.selectedStyle,
    selectionPlan: mergedSelectionPlan,
    finalPromptResult,
    diversity: {
      ...(existingPlan.diversity || {}),
      intent: "same_skill_new_style",
      lockedSkillFolderPath: selectedSkill.folderPath,
      excludedStyleKeys: diversity.excludeStyleKeys,
      selectedSkillFolderPath: selectedSkill.folderPath,
      selectedStyleKey
    },
    styleReroll: {
      previousStyle: existingPlan.selectedStyle || null,
      selectedStyle: finalPromptPackage.selectedStyle,
      selectedStyleKey,
      styleDecision
    },
    modelTrace: [
      ...(existingPlan.modelTrace || []),
      { round: "style-reroll", name: "same_skill_new_style", output: styleDecision, usage: styleRound.raw?.usage || null },
      { round: "style-reroll-final-prompt", name: "final_prompt", output: finalPromptResult, usage: finalRound.raw?.usage || null }
    ],
    contextPackage: {
      ...(existingPlan.contextPackage || {}),
      finalPromptPackage,
      imageModelPackage
    }
  };
  writeRunProgress(run.id, {
    ...readRunProgress(run.id),
    status: "completed"
  });
  writeRunPlan(run.id, nextPlan);
  return nextPlan;
}

async function callImageModelForRun(run, { onProgress } = {}) {
  const config = getApiConfig();
  if (!imageApiConfigured()) return missingApiConfigPayload();

  const packagePreview = readImageModelPackagePreview(run.id);
  if (!packagePreview?.imageModelPayload) {
    return {
      status: "image_package_not_ready",
      note: "请先生成规则草稿，得到 final-prompt.md 和 image-model-payload.json。"
    };
  }

  const prompt = readFinalPromptForImage(packagePreview);
  const coverCanvas = normalizeCoverCanvas(packagePreview.imageModelPayload?.coverCanvas || packagePreview.manifest?.coverCanvas || coverCanvasFrom(run.payload || {}, config));
  const selectedImageReferences = selectImageReferencesForImageModel(packagePreview.imageReferences || []);
  const imageInputs = selectedImageReferences.map(imageReferenceToDataUrl).filter(Boolean);

  const shouldUseEdit = imageInputs.length > 0 && (config.imageMode === "edit" || config.imageMode === "auto");
  const endpoint = shouldUseEdit ? "/gpt-image-2-edit" : "/gpt-image-2-text-to-image";
  const requestBody = shouldUseEdit
    ? {
        n: 1,
        image: imageInputs.length === 1 ? imageInputs[0] : imageInputs,
        prompt,
        size: coverCanvas.imageSize,
        quality: config.imageQuality,
        background: "auto",
        output_format: "png"
      }
    : {
        n: 1,
        prompt,
        size: coverCanvas.imageSize,
        quality: config.imageQuality,
        background: "auto",
        moderation: "auto",
        output_format: "png"
      };

  const requestSummary = {
    promptChars: prompt.length,
    imageReferenceCount: imageInputs.length,
    imageReferenceRoles: selectedImageReferences.map((reference) => reference.role),
    imageReferencePaths: selectedImageReferences.map((reference) => reference.path || reference.name || ""),
    packageImageReferenceCount: (packagePreview.imageReferences || []).length,
    size: coverCanvas.imageSize,
    aspectRatio: coverCanvas.aspectRatio,
    quality: config.imageQuality
  };
  const packageDir = ensureImageModelPackageDir(run.id);
  fs.writeFileSync(path.join(packageDir, "image-model-request.json"), JSON.stringify(requestBody, null, 2), "utf8");

  {
    try {
      const codexImageInputs = imageInputs.map((dataUrl, index) => {
        const match = String(dataUrl).match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
        if (!match) throw new Error("发送给 Codex App Server 的参考图片格式无效。 ");
        const reference = selectedImageReferences[index] || {};
        return {
          buffer: Buffer.from(match[2], "base64"),
          mimeType: match[1],
          referenceId: reference.referenceId || "",
          note: reference.note || "",
          role: reference.role || `封面参考素材 ${index + 1}`,
          name: reference.name || path.basename(reference.path || `reference-${index + 1}.png`)
        };
      });
      const codexResult = await requireCodexBridge("runImageTask").runImageTask({
        workRoot: CODEX_WORK_DIR,
        kind: `cover-${run.id}`,
        prompt: [
          "生成一张可直接交付的中文封面图片，严格执行下面的最终提示词。",
          prompt,
          `封面比例必须为 ${coverCanvas.aspectRatio}，目标尺寸 ${coverCanvas.imageSize}。`,
          "提示词中要求出现的中文标题必须逐字准确；禁止水印、平台标识和无关文字。"
        ].join("\n\n"),
        imageInputs: codexImageInputs,
        size: coverCanvas.imageSize,
        quality: config.imageQuality,
        onProgress
      });
      const imageDataUrl = `data:${codexResult.mimeType};base64,${codexResult.buffer.toString("base64")}`;
      const output = {
        status: "image_api_completed",
        provider: CODEX_APP_SERVER_PROVIDER,
        endpoint: "codex-app-server/image-generation",
        requestSummary: {
          ...requestSummary,
          connectionMode: "codex",
          codexThreadId: codexResult.threadId
        },
        generationCompletedAt: Date.now(),
        codex: {
          threadId: codexResult.threadId,
          outputPath: codexResult.outputPath,
          usage: codexResult.usage,
          finalResponse: codexResult.finalResponse
        },
        result: {
          background: "auto",
          output_format: codexResult.mimeType === "image/jpeg" ? "jpeg" : codexResult.mimeType === "image/webp" ? "webp" : "png",
          quality: config.imageQuality,
          size: coverCanvas.imageSize,
          images: [imageDataUrl]
        }
      };
      fs.writeFileSync(path.join(packageDir, "image-model-response.json"), JSON.stringify(output, null, 2), "utf8");
      return output;
    } catch (error) {
      const output = {
        status: "image_api_failed",
        provider: CODEX_APP_SERVER_PROVIDER,
        endpoint: "codex-app-server/image-generation",
        requestSummary: { ...requestSummary, connectionMode: "codex" },
        error: error.message,
        note: "Codex App Server 图片任务失败，任务记录已保留在本地。"
      };
      fs.writeFileSync(path.join(packageDir, "image-model-response.json"), JSON.stringify(output, null, 2), "utf8");
      return output;
    }
  }

}

function activeRevisionHistory(packageDir) {
  const initialResponsePath = path.join(packageDir, "image-model-response.json");
  if (!fs.existsSync(initialResponsePath)) return [];
  let initialGenerationCompletedAt = fs.statSync(initialResponsePath).mtimeMs;
  try {
    const initialResponse = JSON.parse(fs.readFileSync(initialResponsePath, "utf8"));
    initialGenerationCompletedAt = Number(initialResponse.generationCompletedAt || initialGenerationCompletedAt);
  } catch {
    // The file existence and modification time are enough to establish the current chain boundary.
  }
  return fs.readdirSync(packageDir)
    .map((name) => {
      const match = name.match(/^revision-response-(\d+)\.json$/);
      if (!match) return null;
      const completedAt = Number(match[1]);
      if (!Number.isFinite(completedAt) || completedAt < initialGenerationCompletedAt) return null;
      try {
        return {
          completedAt,
          payload: JSON.parse(fs.readFileSync(path.join(packageDir, name), "utf8"))
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => a.completedAt - b.completedAt);
}

function initialGeneratedImages(packageDir) {
  const responsePath = path.join(packageDir, "image-model-response.json");
  if (!fs.existsSync(responsePath)) return [];
  try {
    const response = JSON.parse(fs.readFileSync(responsePath, "utf8"));
    return (response.result?.images || []).filter(Boolean);
  } catch {
    return [];
  }
}

async function reviseImageForRun(run, revision = {}, { onProgress } = {}) {
  const config = getApiConfig();
  if (!imageApiConfigured()) return missingApiConfigPayload();
  const packagePreview = readImageModelPackagePreview(run.id);
  if (!packagePreview?.imageModelPayload) {
    return {
      status: "image_package_not_ready",
      note: "请先完成规则草稿和首次生图，再进行二次修改。"
    };
  }

  const packageDir = ensureImageModelPackageDir(run.id);
  const revisionHistory = activeRevisionHistory(packageDir);
  const latestRevision = revisionHistory.at(-1)?.payload || null;
  const previousImages = latestRevision
    ? (latestRevision.result?.images || []).filter(Boolean)
    : initialGeneratedImages(packageDir);
  const previousImageSource = latestRevision ? "latest_revision_output" : "initial_generation_output";
  const instruction = String(revision.instruction || "").trim();

  const uploadedImages = (revision.images || [])
    .map((item) => item.dataUrl || (item.contentBase64 ? `data:${item.type || "image/png"};base64,${item.contentBase64}` : ""))
    .filter(Boolean);
  if (!previousImages.length) {
    return {
      status: "revision_missing_previous_image",
      note: "没有找到上一轮生成的干净封面图。请先完成首次生图，再开始修改。"
    };
  }
  if (!instruction) {
    return {
      status: "revision_missing_instruction",
      note: "请填写本轮修改意见；修改意见和修改参考图必须同时提供。"
    };
  }
  if (!uploadedImages.length) {
    return {
      status: "revision_missing_reference_image",
      note: "请上传本轮修改参考图或涂鸦图；修改意见和修改参考图必须同时提供。"
    };
  }
  const images = [...previousImages, ...uploadedImages].filter(Boolean).slice(0, 16);

  const originalPrompt = readFinalPromptForImage(packagePreview);
  const coverCanvas = normalizeCoverCanvas(packagePreview.imageModelPayload?.coverCanvas || packagePreview.manifest?.coverCanvas || coverCanvasFrom(run.payload || {}, config));
  const historicalInstructions = revisionHistory
    .map((record, index) => {
      const instruction = record.payload.revisionContext?.instruction || "";
      return instruction ? `${index + 1}. ${instruction}` : "";
    })
    .filter(Boolean);
  const prompt = [
    "请基于输入图片继续修改封面，不要从零换风格。",
    "保留已选原子化技能和参考风格的构图逻辑。",
    `当前是第 ${revisionHistory.length + 1} 轮修改。`,
    previousImageSource === "latest_revision_output"
      ? "输入图片中的第一组是上一轮修改后的最新干净结果，不要再回退使用首次生成图。"
      : "输入图片中的第一组是首次生成的干净结果。",
    "其余输入图片是用户本轮提供的修改参考图或带红色圈线的涂鸦图。",
    historicalInstructions.length ? `之前各轮修改要求：\n${historicalInstructions.join("\n")}` : "",
    `本轮用户修改意见：${instruction}`,
    revision.maskNote ? `圈选/蒙版说明：${revision.maskNote}` : "",
    "原始生成提示词：",
    originalPrompt
  ].filter(Boolean).join("\n\n").slice(0, 32000);

  const requestBody = {
    n: 1,
    image: images.length === 1 ? images[0] : images,
    prompt,
    size: coverCanvas.imageSize,
    quality: config.imageQuality,
    background: "auto",
    output_format: "png"
  };
  if (revision.mask?.dataUrl || revision.mask?.contentBase64) {
    requestBody.mask = revision.mask.dataUrl || `data:${revision.mask.type || "image/png"};base64,${revision.mask.contentBase64}`;
  }

  {
    const codexInputs = [];
    for (let index = 0; index < images.length; index += 1) {
      const buffer = await generatedImageBuffer({ images: [images[index]] });
      codexInputs.push({
        buffer,
        mimeType: mimeTypeForImageBuffer(buffer),
        role: index < previousImages.length
          ? `上一轮干净封面图 ${index + 1}；必须以此为编辑基础`
          : `本轮用户修改参考图 ${index - previousImages.length + 1}`,
        name: index < previousImages.length ? `previous-cover-${index + 1}` : `revision-reference-${index - previousImages.length + 1}`
      });
    }
    if (requestBody.mask) {
      const maskMatch = String(requestBody.mask).match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
      if (maskMatch) {
        codexInputs.push({
          buffer: Buffer.from(maskMatch[2], "base64"),
          mimeType: maskMatch[1],
          role: "本轮修改蒙版；仅用于定位修改区域",
          name: "revision-mask"
        });
      }
    }
    const codexResult = await requireCodexBridge("runImageTask").runImageTask({
      workRoot: CODEX_WORK_DIR,
      kind: `revision-${run.id}-${revisionHistory.length + 1}`,
      prompt,
      imageInputs: codexInputs,
      size: coverCanvas.imageSize,
      quality: config.imageQuality,
      onProgress
    });
    const imageDataUrl = `data:${codexResult.mimeType};base64,${codexResult.buffer.toString("base64")}`;
    const revisionCompletedAt = Date.now();
    const output = {
      status: "revision_api_completed",
      provider: CODEX_APP_SERVER_PROVIDER,
      endpoint: "codex-app-server/image-generation",
      revisionCompletedAt,
      revisionContext: {
        round: revisionHistory.length + 1,
        instruction,
        maskNote: revision.maskNote || "",
        previousImageSource,
        originalPromptIncluded: true
      },
      requestSummary: {
        promptChars: prompt.length,
        imageReferenceCount: codexInputs.length,
        previousImageCount: previousImages.length,
        uploadedRevisionImageCount: uploadedImages.length,
        previousImageSource,
        revisionRound: revisionHistory.length + 1,
        hasMask: Boolean(requestBody.mask),
        size: coverCanvas.imageSize,
        aspectRatio: coverCanvas.aspectRatio,
        quality: config.imageQuality,
        connectionMode: "codex",
        codexThreadId: codexResult.threadId
      },
      codex: {
        threadId: codexResult.threadId,
        outputPath: codexResult.outputPath,
        usage: codexResult.usage,
        finalResponse: codexResult.finalResponse
      },
      result: {
        background: "auto",
        output_format: codexResult.mimeType === "image/jpeg" ? "jpeg" : codexResult.mimeType === "image/webp" ? "webp" : "png",
        quality: config.imageQuality,
        size: coverCanvas.imageSize,
        images: [imageDataUrl]
      }
    };
    fs.writeFileSync(path.join(packageDir, `revision-request-${revisionCompletedAt}.json`), JSON.stringify(requestBody, null, 2), "utf8");
    fs.writeFileSync(path.join(packageDir, `revision-response-${revisionCompletedAt}.json`), JSON.stringify(output, null, 2), "utf8");
    return output;
  }

}

async function makeModelBackedPlan(run) {
  const input = run.payload || {};
  const config = getApiConfig();
  const modelTrace = [];
  let selectedSkill = input.selectedStyle?.skill || null;
  let selectedStyle = input.selectedStyle || null;
  let scriptDeconstruction = null;

  writeRunProgress(run.id, {
    status: "running",
    provider: effectiveTextProvider(config),
    model: config.textModel,
    events: [
      {
        at: new Date().toISOString(),
        round: 0,
        name: "start",
        status: "running",
        message: "开始四轮文本模型链路"
      }
    ]
  });

  const scriptDeconstructionPackage = buildScriptDeconstructionPackage("all", { includeContent: true });
  const round1Messages = [
    {
      role: "system",
      content: [
        "你是封面标题智能体的第1轮口播文稿拆解模型。",
        "你的工作顺序必须是：原文快读与标注 -> 核心识别 -> 信息压缩 -> 标题发散 -> 四有原则检查 -> 视觉转译 -> 匹配可一试的原子化技能路径并做推演。",
        "快读标注必须按主题句、论点、论据、数据、转折、结论六类抽取；核心识别必须写成对象+动作+结果+意义的一句可检验核心陈述。",
        "信息压缩必须输出 30字摘要、15字标题母句、8字封面压字；标题发散必须包含提问型、反差型、方法型、清单型、观点型。",
        "标题检查必须使用四有原则：和观看者有关系、对观看者有好处、有深度、有情绪/风趣，并指出题文不符风险。",
        "视觉转译必须把标题翻译成主体、场景、动作、风格、构图、色彩、文字布局和禁用元素。",
        "完成以上拆解后，再把每一个原子化技能的完整路径当成一种封面表达形式来判断是否值得一试。",
        "第1轮不是选择最终原子化技能，而是先筛出可以一试的表达形式，再对这些表达形式做文稿级推演：如果按这个路径做，这篇文稿会得到什么封面标题、画面主体、背景、图层结构和表达方案。",
        "不要强行覆盖所有路径做完整推演。明显不适合这篇文稿的路径，只放入 rejectedPathExpressions，简短说明排除原因。",
        "pathExpressionTrials 只放最值得一试的 4 条路径，必须正好 4 条，除非可用路径少于 4 条。",
        "这一轮只输出表达推演，不锁定最终原子化技能，不选择参考风格，不生成最终生图提示词。",
        "输出必须克制：每条可试路径只写一个最代表性的方案；每个字段用短句；每个数组最多 6 条。",
        "trialComparisonForRound2 不是最终推荐，只是把哪些推演值得第2轮重点核对、要问什么匹配问题列出来。",
        "每个字段都必须填完整；宁可短，也不要输出超长内容导致 JSON 无法闭合。",
        "不要返回 Markdown，不要返回额外解释，只返回符合 JSON schema 的 JSON。"
      ].join("\n")
    },
    {
      role: "user",
      content: modelUserContext(input, { userBrief: buildUserBrief(input), scriptDeconstructionPackage })
    }
  ];
  appendRunProgress(run.id, {
    round: 1,
    name: "script_deconstruction",
    status: "running",
    model: config.textModel,
    message: "第 1 轮：正在拆解口播文稿，并筛选可一试的路径做表达推演",
    requestSummary: {
      messages: modelMessagesSummary(round1Messages),
      atomicSkillPathCount: scriptDeconstructionPackage.allAtomicSkillCount,
      currentModeCandidateCount: scriptDeconstructionPackage.currentModeCandidateCount,
      ruleDocument: scriptDeconstructionPackage.scriptDeconstructionDocument?.path || null
    }
  });
  const round1 = await callTextModel({
    name: "cover_script_deconstruction",
    schema: SCRIPT_DECONSTRUCTION_RESPONSE_SCHEMA,
    messages: round1Messages,
    maxTokens: 20000
  });
  scriptDeconstruction = round1.parsed;
  modelTrace.push({ round: 1, name: "script_deconstruction", output: round1.parsed, usage: round1.raw?.usage || null });
  appendRunProgress(run.id, {
    round: 1,
    name: "script_deconstruction",
    status: "completed",
    message: "第 1 轮完成：模型已返回文稿拆解和可试路径表达推演",
    output: round1.parsed,
    usage: round1.raw?.usage || null
  });

  if (!selectedSkill) {
    const skillSelectionPackage = buildSkillSelectionPackage(input.mode || "all", { includeContent: true });
    const round2Messages = [
      {
        role: "system",
        content: "你是封面标题智能体的第2轮技能选择模型。你必须结合第1轮逐路径表达推演结果，再对照每个原子化技能说明，只选择一个原子化技能；不要选择风格，不要生成生图提示词。只返回 JSON。"
      },
      {
        role: "user",
        content: modelUserContext(input, { userBrief: buildUserBrief(input), scriptDeconstruction, skillSelectionPackage })
      }
    ];
    appendRunProgress(run.id, {
      round: 2,
      name: "skill_selection",
      status: "running",
      model: config.textModel,
      message: "第 2 轮：正在让模型选择原子化技能",
      requestSummary: {
        messages: modelMessagesSummary(round2Messages),
        candidateSkillCount: skillSelectionPackage.candidateSkills?.length || 0
      }
    });
    const round2 = await callTextModel({
      name: "cover_skill_selection",
      schema: SKILL_SELECTION_RESPONSE_SCHEMA,
      messages: round2Messages,
      maxTokens: 4096
    });
    modelTrace.push({ round: 2, name: "skill_selection", output: round2.parsed, usage: round2.raw?.usage || null });
    appendRunProgress(run.id, {
      round: 2,
      name: "skill_selection",
      status: "completed",
      message: "第 2 轮完成：模型已返回原子化技能选择",
      output: round2.parsed,
      usage: round2.raw?.usage || null
    });
    selectedSkill = findSkillFromSelection(round2.parsed?.selectedAtomicSkill, input.mode || "all");
    if (!selectedSkill) throw new Error("round2_selected_skill_not_found");
  } else {
    appendRunProgress(run.id, {
      round: 2,
      name: "skill_selection",
      status: "skipped",
      message: "用户已手动选择参考风格，跳过第 2 轮技能判断",
      selectedSkill
    });
  }

  if (!selectedStyle) {
    const styleSelectionPackage = styleSelectionPackageForUiBranch(selectedSkill, input, { includeContent: true });
    const round3Messages = [
      {
        role: "system",
        content: "你是封面标题智能体的第3轮风格选择模型。你必须结合第1轮文稿拆解和第2轮技能选择，只在已选原子化技能的案例索引里选择一个风格，不生成生图提示词。selectedStyle.name 必须从 styleSelectionPackage.availableReferenceStyles 里原样复制，不要自造风格名。只返回 JSON。"
      },
      {
        role: "user",
        content: modelUserContext(input, { userBrief: buildUserBrief(input), scriptDeconstruction, selectedSkill, styleSelectionPackage })
      }
    ];
    appendRunProgress(run.id, {
      round: 3,
      name: "style_selection",
      status: "running",
      model: config.textModel,
      message: "第 3 轮：正在让模型在案例索引中选择参考风格",
      requestSummary: {
        messages: modelMessagesSummary(round3Messages),
        selectedSkill: selectedSkill.name
      }
    });
    const round3 = await callTextModel({
      name: "cover_style_selection",
      schema: STYLE_SELECTION_RESPONSE_SCHEMA,
      messages: round3Messages,
      maxTokens: 4096
    });
    modelTrace.push({ round: 3, name: "style_selection", output: round3.parsed, usage: round3.raw?.usage || null });
    appendRunProgress(run.id, {
      round: 3,
      name: "style_selection",
      status: "completed",
      message: "第 3 轮完成：模型已返回参考风格选择",
      output: round3.parsed,
      usage: round3.raw?.usage || null
    });
    selectedStyle = findStyleFromSelection(selectedSkill, round3.parsed?.selectedStyle, input.branchSelection || {});
    if (!selectedStyle) throw new Error("round3_selected_style_not_found");
  } else {
    appendRunProgress(run.id, {
      round: 3,
      name: "style_selection",
      status: "skipped",
      message: "用户已手动选择参考风格，跳过第 3 轮风格判断",
      selectedStyle
    });
  }

  const finalPromptPackage = buildFinalPromptPackage(selectedSkill.folderPath, selectedStyle.name, { includeContent: true });
  const round4Messages = finalPromptMessages(input, finalPromptPackage, scriptDeconstruction);
  appendRunProgress(run.id, {
    round: 4,
    name: "final_prompt",
    status: "running",
    model: config.textModel,
    message: "第 4 轮：正在生成最终生图提示词和参考文件包",
    requestSummary: {
      messages: modelMessagesSummary(round4Messages),
      selectedSkill: selectedSkill.name,
      selectedStyle: selectedStyle.name,
      referenceImage: finalPromptPackage.referenceImage?.imagePath || null,
      experimentExampleCount: finalPromptPackage.experimentExamples?.length || 0
    }
  });
  const round4 = await callTextModel({
    name: "cover_final_prompt_preparation",
    schema: LEAN_FINAL_PROMPT_RESPONSE_SCHEMA,
    messages: round4Messages,
    maxTokens: 8000
  });
  const finalPromptResult = completeFinalPromptResult(round4.parsed, finalPromptPackage, input);
  modelTrace.push({ round: 4, name: "final_prompt", output: finalPromptResult, usage: round4.raw?.usage || null });
  appendRunProgress(run.id, {
    round: 4,
    name: "final_prompt",
    status: "completed",
    message: "第 4 轮完成：最终提示词已生成",
    output: finalPromptResult,
    usage: round4.raw?.usage || null
  });

  const localPlan = makeLocalPlan({
    ...run,
    payload: {
      ...input,
      selectedStyle,
      scriptDeconstruction
    }
  });
  const imageModelPackage = createImageModelPackageManifest(run, finalPromptPackage, finalPromptResult);
  appendRunProgress(run.id, {
    round: 5,
    name: "package_written",
    status: "completed",
    message: "规则草稿和 Codex 生图任务包已写入本地",
    packageDir: imageModelPackage.packageDir
  });
  writeRunProgress(run.id, {
    ...readRunProgress(run.id),
    status: "completed"
  });
  return {
    ...localPlan,
    status: "model_plan_ready",
    coverCanvas: coverCanvasFrom(input, config),
    api: {
      textProvider: effectiveTextProvider(config),
      textBaseUrl: config.textBaseUrl,
      textModel: config.textModel,
      imageBaseUrl: config.imageBaseUrl,
      imageSize: coverCanvasFrom(input, config).imageSize,
      imageAspectRatio: coverCanvasFrom(input, config).aspectRatio,
      imageQuality: config.imageQuality
    },
    selectedSkill,
    selectedStyle,
    scriptDeconstruction,
    modelTrace,
    contextPackage: {
      ...localPlan.contextPackage,
      scriptDeconstructionPackage,
      imageModelPackage,
      finalPromptPackage
    }
  };
}

function makeLocalPlan(run) {
  const input = run.payload || {};
  const selectedSkill = input.selectedStyle?.skill || null;
  const selectedStyleName = input.selectedStyle?.name || null;
  const scriptDeconstruction = input.scriptDeconstruction || null;
  const selectedSkillDocuments = selectedSkill?.folderPath
    ? findSkillRequiredDocuments(selectedSkill.folderPath, { includeContent: true })
    : [];
  const selectedSkillRootMarkdownDocuments = selectedSkill?.folderPath
    ? findSkillRootMarkdownDocuments(selectedSkill.folderPath, { includeContent: true })
    : [];

  const skillSelectionPackage = selectedSkill
    ? null
    : buildSkillSelectionPackage(input.mode || "all", { includeContent: true });
  const scriptDeconstructionPackage = buildScriptDeconstructionPackage("all", { includeContent: true });
  const styleSelectionPackage = selectedSkill?.folderPath
    ? styleSelectionPackageForUiBranch(selectedSkill, input, { includeContent: true })
    : null;
  const finalPromptPackage = selectedSkill?.folderPath && selectedStyleName
    ? buildFinalPromptPackage(selectedSkill.folderPath, selectedStyleName, {
        includeContent: true,
        referenceFolderPath: input.selectedStyle?.referenceFolderPath || input.selectedStyle?.folderPath || ""
      })
    : null;
  const imageModelPackage = createImageModelPackageManifest(run, finalPromptPackage);

  return {
    status: "staged_plan_ready",
    note: "这里还没有调用大模型。当前返回的是四轮分段上下文：第1轮拆解口播文稿并按路径语义初筛，第2轮选原子化技能，第3轮选风格，第4轮生成最终提示词。",
    mode: input.mode,
    title: input.title,
    coverCanvas: coverCanvasFrom(input),
    firstPassSkillPolicy: "第1轮只发送 口播文稿拆解.md、用户输入摘要、全部原子化技能路径语义。第1轮先按快读标注、核心陈述、30/15/8压缩、五类标题、四有原则、视觉转译拆解文稿，再筛出最值得一试的4条路径做表达推演，不锁定最终技能。",
    secondPassSkillPolicy: "第2轮才发送项目根目录系统文档、用户输入摘要、第1轮可试路径推演结果、每个原子化技能的 原子化技能说明.md，用来锁定一个原子化技能。",
    selectedSkill,
    selectedStyle: input.selectedStyle || null,
    scriptDeconstruction,
    contextPackage: {
      transcriptText: input.transcriptText || "",
      referenceNote: input.referenceNote || "",
      materialReferenceNote: input.materialReferenceNote || input.referenceNote || "",
      coverCanvas: coverCanvasFrom(input),
      titleAnalysis: input.titleAnalysis || null,
      uploadedFiles: input.files || [],
      imageModelPackage,
      scriptDeconstructionPackage,
      scriptDeconstruction,
      skillSelectionPackage,
      styleSelectionPackage,
      finalPromptPackage,
      selectedSkillFile: selectedSkill?.skillFile || null,
      selectedSkillPreview: selectedSkill?.skillPreview || "",
      selectedSkillRootMarkdownDocuments,
      selectedSkillDocuments,
      experimentExamplesForModel: [],
      catalogDocuments: input.selectedStyle?.documents || []
    },
  futureModelRequest: {
      round1ScriptDeconstruction: {
        responseFormat: {
          type: "json_schema",
          name: "cover_script_deconstruction",
          schema: SCRIPT_DECONSTRUCTION_RESPONSE_SCHEMA
        },
        inputPackagePath: "contextPackage.scriptDeconstructionPackage",
        goal: "按快读标注、核心陈述、30/15/8压缩、五类标题、四有原则、视觉转译拆解文稿，并从全部原子化技能路径语义中筛出最值得一试的4条表达形式进行推演，而不是选择最终原子化技能。"
      },
      round2SkillSelection: {
        responseFormat: {
          type: "json_schema",
          name: "cover_skill_selection",
          schema: SKILL_SELECTION_RESPONSE_SCHEMA
        },
        inputPackagePath: "contextPackage.skillSelectionPackage",
        alsoSend: "contextPackage.scriptDeconstruction",
        goal: "结合第1轮可试路径表达推演，只判断调用哪个原子化技能。"
      },
      round3StyleSelection: {
        responseFormat: {
          type: "json_schema",
          name: "cover_style_selection",
          schema: STYLE_SELECTION_RESPONSE_SCHEMA
        },
        inputPackagePath: "contextPackage.styleSelectionPackage",
        alsoSend: "contextPackage.scriptDeconstruction",
        goal: "在已选原子化技能中，只根据 案例索引.md 判断使用哪个风格；参考图路径由 Harness 本地解析。"
      },
      round4FinalPrompt: {
        responseFormat: {
          type: "json_schema",
          name: "cover_final_prompt_preparation",
          schema: LEAN_FINAL_PROMPT_RESPONSE_SCHEMA
        },
        inputPackagePath: "contextPackage.finalPromptPackage",
        alsoSend: "contextPackage.scriptDeconstruction",
        goal: "只展开选中叶子风格文件夹内的泛化模板、复刻提示词和对应提示词规则文档，生成最终生图提示词与参考图片包；不读取其他风格或实验案例。"
      },
      secondPassOutputContract: {
        selectedAtomicSkill: "选择一个最适合用户标题、文稿和素材说明的原子化技能；如果用户已手动选择本地风格参考，则可直接沿用该风格所属技能。",
        forbiddenInRound2: "第2轮不得选择风格、不得展开参考图文件夹、不得读取实验案例、不得生成最终生图提示词。"
      },
      stagedInputs: [
        "第1轮：口播文稿拆解.md + 用户输入 + 全部原子化技能完整路径语义，先结构化拆文稿，再筛出最值得一试的4条路径做表达推演",
        "第2轮：第1轮可试路径推演结果 + 系统提示词文档 + 每个原子化技能的 原子化技能说明.md",
        "第3轮：第1轮可试路径推演结果 + 已选技能的 案例索引.md",
        "第4轮：第1轮可试路径推演结果 + 已选风格文件夹 md + 技能根目录其他规则 md + 显式映射实验案例"
      ]
    }
  };
}

const requestHandler = async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  const pathname = decodeURIComponent(url.pathname);

  try {
    if (req.method === "GET" && pathname === "/api/catalog") {
      sendJson(res, 200, buildCatalog(url.searchParams.get("mode") || "real"));
      return;
    }

    if (req.method === "GET" && pathname === "/api/config") {
      sendJson(res, 200, await publicApiConfig());
      return;
    }

    if (req.method === "GET" && pathname === "/api/codex/status") {
      sendJson(res, 200, await codexAppServerStatus({ refresh: url.searchParams.get("refresh") === "1" }));
      return;
    }

    if (req.method === "POST" && pathname === "/api/codex/login") {
      const bridge = requireCodexBridge("startLogin");
      sendJson(res, 200, await bridge.startLogin());
      return;
    }

    if (req.method === "GET" && pathname === "/api/ui-state") {
      sendJson(res, 200, {
        ...readUiStateFile(),
        statePath: UI_STATE_FILE
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/ui-state") {
      const body = await readBody(req);
      const incoming = body ? JSON.parse(body) : {};
      if (!SUPPORTED_UI_MODES.has(incoming.mode)) {
        sendJson(res, 400, { error: "mode must be real or nonReal" });
        return;
      }
      const nextUiState = {
        mode: incoming.mode,
        updatedAt: new Date().toISOString()
      };
      writeUiStateFile(nextUiState);
      sendJson(res, 200, {
        ...nextUiState,
        statePath: UI_STATE_FILE
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/config/one-click-generate") {
      const body = await readBody(req);
      const incoming = body ? JSON.parse(body) : {};
      if (![true, false, "true", "false"].includes(incoming.oneClickGenerate)) {
        sendJson(res, 400, { error: "oneClickGenerate must be true or false" });
        return;
      }
      const saved = readApiConfigFile();
      const oneClickGenerate = incoming.oneClickGenerate === true || incoming.oneClickGenerate === "true";
      writeApiConfigFile({
        ...saved,
        oneClickGenerate
      });
      sendJson(res, 200, { oneClickGenerate });
      return;
    }

    if (req.method === "POST" && pathname === "/api/config/generation") {
      const body = await readBody(req);
      const incoming = body ? JSON.parse(body) : {};
      if (!COVER_RATIO_OPTIONS[incoming.imageSize]) {
        sendJson(res, 400, { error: "imageSize must be a supported cover size" });
        return;
      }
      const saved = readApiConfigFile();
      const imageSize = normalizeCoverSize(incoming.imageSize);
      writeApiConfigFile({
        imageSize,
        imageAspectRatio: coverRatioLabel(imageSize),
        oneClickGenerate: savedOneClickGenerate(saved.oneClickGenerate)
      });
      sendJson(res, 200, {
        imageSize,
        imageAspectRatio: coverRatioLabel(imageSize),
        imageQuality: "high"
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/config") {
      const body = await readBody(req);
      const incoming = body ? JSON.parse(body) : {};
      const current = getApiConfig();
      const imageSize = normalizeCoverSize(incoming.imageSize || current.imageSize || IMAGE_SIZE);
      const next = {
        imageSize,
        imageAspectRatio: coverRatioLabel(imageSize),
        oneClickGenerate: incoming.oneClickGenerate === undefined
          ? Boolean(current.oneClickGenerate)
          : Boolean(incoming.oneClickGenerate)
      };
      writeApiConfigFile(next);
      sendJson(res, 200, await publicApiConfig());
      return;
    }

    if (req.method === "GET" && pathname === "/asset") {
      routeAsset(url, res);
      return;
    }

    if (req.method === "POST" && pathname === "/api/runs") {
      const body = await readBody(req);
      const payload = body ? JSON.parse(body) : {};
      const userPersonValidationError = validateRequiredUserPerson(payload);
      if (userPersonValidationError) {
        sendJson(res, 400, { error: userPersonValidationError, code: "user_person_portrait_required" });
        return;
      }
      const validationError = validateRequiredBackgroundReference(payload);
      if (validationError) {
        sendJson(res, 400, { error: validationError, code: "background_reference_required" });
        return;
      }
      sendJson(res, 201, createRun(payload));
      return;
    }

    if (req.method === "POST" && pathname === "/api/parse-document") {
      const body = await readBody(req);
      const payload = body ? JSON.parse(body) : {};
      const parsed = parseUploadedDocument(payload);
      sendJson(res, parsed.ok ? 200 : 400, parsed);
      return;
    }

    if (req.method === "POST" && pathname === "/api/upload-material") {
      const body = await readBody(req);
      const payload = body ? JSON.parse(body) : {};
      const stored = storeUploadedMaterial(payload);
      sendJson(res, stored.ok ? 201 : 400, stored);
      return;
    }

    if (req.method === "GET" && pathname === "/api/user-person") {
      sendJson(res, 200, userPersonProfile());
      return;
    }

    if (req.method === "POST" && pathname === "/api/user-person/generate") {
      const body = await readBody(req);
      const payload = body ? JSON.parse(body) : {};
      const result = await generateUserPersonPortrait(payload);
      const status = result.status === "user_person_portrait_completed"
        ? 200
        : result.status === "api_not_configured"
          ? 202
          : result.apiStatus
            ? 502
            : 400;
      sendJson(res, status, result);
      return;
    }

    const planMatch = pathname.match(/^\/api\/runs\/([^/]+)\/plan$/);
    if (req.method === "POST" && planMatch) {
      const run = getRun(planMatch[1]);
      if (!run) return sendJson(res, 404, { error: "run not found" });
      let plan;
      try {
        plan = textApiConfigured(run) ? await makeUserSelectedStylePlan(run) : { ...makeLocalPlan(run), api: missingApiConfigPayload() };
      } catch (error) {
        const userMessage = modelChainErrorMessage(error);
        appendRunProgress(run.id, {
          round: "error",
          name: "model_chain_error",
          status: "failed",
          message: userMessage,
          response: error.response || null,
          diagnostics: error.modelDiagnostics || (error.textApiAttempts ? {
            textApiAttempts: error.textApiAttempts,
            cause: error.cause?.message || null,
            causeCode: error.cause?.code || null
          } : null)
        });
        error.message = userMessage;
        throw error;
      }
      writeRunPlan(run.id, plan);
      sendJson(res, 200, plan);
      return;
    }

    const rerollStyleMatch = pathname.match(/^\/api\/runs\/([^/]+)\/reroll-style$/);
    if (req.method === "POST" && rerollStyleMatch) {
      const run = getRun(rerollStyleMatch[1]);
      if (!run) return sendJson(res, 404, { error: "run not found" });
      const body = await readBody(req);
      const options = body ? JSON.parse(body) : {};
      const plan = await makeStyleRerollPlan(run, options);
      if (plan.status === "plan_not_ready" || plan.status === "selected_skill_not_found") {
        sendJson(res, 409, plan);
        return;
      }
      sendJson(res, 200, plan);
      return;
    }

    const imageSourceMatch = pathname.match(/^\/api\/runs\/([^/]+)\/image-source$/);
    if (req.method === "GET" && imageSourceMatch) {
      const run = getRun(imageSourceMatch[1]);
      if (!run) return sendJson(res, 404, { error: "run not found" });
      await routeRunGeneratedImage(res, run.id, url.searchParams.get("url") || "", {
        download: url.searchParams.get("download") === "1",
        fileName: url.searchParams.get("filename") || "cover.png"
      });
      return;
    }

    const imageMatch = pathname.match(/^\/api\/runs\/([^/]+)\/image$/);
    if (req.method === "POST" && imageMatch) {
      const run = getRun(imageMatch[1]);
      if (!run) return sendJson(res, 404, { error: "run not found" });
      const tracker = startRunGenerationProgress(run.id, {
        round: "image",
        label: "封面图片",
        connectionMode: "codex"
      });
      try {
        const result = await callImageModelForRun(run, { onProgress: (event) => tracker.emit(event) });
        if (result.status === "image_api_completed") tracker.complete("封面图片已生成并通过文件校验。");
        else tracker.fail(result.error || result.note || "封面图片生成未完成。");
        sendJson(res, result.status === "image_api_completed" ? 200 : 202, result);
      } catch (error) {
        tracker.fail(error.message || "封面图片生成失败。");
        throw error;
      } finally {
        tracker.stop();
      }
      return;
    }

    const reviseMatch = pathname.match(/^\/api\/runs\/([^/]+)\/revise$/);
    if (req.method === "POST" && reviseMatch) {
      const run = getRun(reviseMatch[1]);
      if (!run) return sendJson(res, 404, { error: "run not found" });
      const body = await readBody(req);
      const revision = body ? JSON.parse(body) : {};
      const tracker = startRunGenerationProgress(run.id, {
        round: "revision",
        label: "二次修改",
        connectionMode: "codex"
      });
      try {
        const result = await reviseImageForRun(run, revision, { onProgress: (event) => tracker.emit(event) });
        if (result.status === "revision_api_completed") tracker.complete("二次修改图片已生成并通过文件校验。");
        else tracker.fail(result.error || result.note || "二次修改未完成。");
        sendJson(res, result.status === "revision_api_completed" ? 200 : 202, result);
      } catch (error) {
        tracker.fail(error.message || "二次修改失败。");
        throw error;
      } finally {
        tracker.stop();
      }
      return;
    }

    const packagePreviewMatch = pathname.match(/^\/api\/runs\/([^/]+)\/package-preview$/);
    if (req.method === "GET" && packagePreviewMatch) {
      const preview = readImageModelPackagePreview(packagePreviewMatch[1]);
      if (!preview) return sendJson(res, 404, { error: "package preview not found" });
      sendJson(res, 200, preview);
      return;
    }

    const progressMatch = pathname.match(/^\/api\/runs\/([^/]+)\/progress$/);
    if (req.method === "GET" && progressMatch) {
      sendJson(res, 200, readRunProgress(progressMatch[1]));
      return;
    }

    if (req.method === "POST" && pathname === "/api/validate-first-pass") {
      const body = await readBody(req);
      const payload = body ? JSON.parse(body) : {};
      const errors = validateFirstPassResponse(payload);
      sendJson(res, errors.length ? 400 : 200, {
        valid: errors.length === 0,
        errors
      });
      return;
    }

    if (req.method === "GET") {
      routeStatic(req, res, pathname);
      return;
    }

    sendJson(res, 405, { error: "method not allowed" });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
};

function createCoverServer(codexBridge = null) {
  activeCodexBridge = codexBridge;
  return http.createServer(requestHandler);
}

const server = createCoverServer(null);
if (process.env.COVER_HARNESS_EMBEDDED !== "1") {
  server.listen(PORT, "127.0.0.1", () => {
    const address = server.address();
    const activePort = address && typeof address === "object" ? address.port : PORT;
    console.log(`Cover Harness running at http://localhost:${activePort}`);
  });
}

export { createCoverServer, requestHandler, server };
