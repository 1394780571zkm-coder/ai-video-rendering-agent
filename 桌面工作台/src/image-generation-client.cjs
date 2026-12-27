const fs = require("node:fs");
const path = require("node:path");
const {
  DEFAULT_MINIMAX_IMAGE_TIMEOUT_MS,
  normalizeProviderConfig,
  resolveEffectiveImageRuntime,
  resolveMinimaxLlmCredentials,
} = require("./ai-provider-config.cjs");
const {
  DOUBAO_RATIO_2K_SIZES,
  testMagpiePoolConnection,
} = require("./magpie-proxy-gateway.cjs");
const { testAntigravityConnection } = require("./antigravity-acp-server.cjs");

const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_EDIT_BODY_BYTES = 60 * 1024 * 1024;
const MAX_REFERENCE_IMAGES = 16;

function detectImageMimeType(buffer) {
  if (buffer?.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer?.[0] === 0xff && buffer?.[1] === 0xd8 && buffer?.[2] === 0xff) return "image/jpeg";
  if (buffer?.subarray(0, 4).toString("ascii") === "RIFF" && buffer?.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  throw new Error("生图 API 返回的文件不是有效的 PNG、JPEG 或 WEBP 图片");
}

function imageExtension(mimeType = "") {
  const normalized = String(mimeType).toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return ".jpg";
  if (normalized.includes("webp")) return ".webp";
  return ".png";
}

function imageDimensions(buffer, mimeType) {
  if (mimeType === "image/png" && buffer.length >= 24) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }
  if (mimeType === "image/jpeg" && buffer.length >= 4) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      offset += 2;
      if (marker === 0xd8 || marker === 0xd9) continue;
      if (offset + 2 > buffer.length) break;
      const length = buffer.readUInt16BE(offset);
      if (length < 2 || offset + length > buffer.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        const height = buffer.readUInt16BE(offset + 3);
        const width = buffer.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) return { width, height };
      }
      offset += length;
    }
  }
  return null;
}

function parseExactSize(value) {
  const normalized = String(value || "").trim().toLowerCase();
  const match = normalized.match(/^(\d{2,5})x(\d{2,5})$/u);
  if (!match) return "";
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 64 || height < 64 || width > 16384 || height > 16384) return "";
  return `${width}x${height}`;
}

function parseAspectRatio(value) {
  const normalized = String(value || "").trim();
  if (!normalized || normalized.toLowerCase() === "auto") return "";
  const match = normalized.match(/^(\d{1,3}):(\d{1,3})$/u);
  if (!match) return "";
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (w < 1 || h < 1 || w > 300 || h > 300) return "";
  const ratio = w / h;
  if (ratio < 1 / 3 || ratio > 3) return "";
  return `${w}:${h}`;
}

function normalizeArea(value) {
  const normalized = String(value || "").trim().toUpperCase();
  return ["1K", "2K", "4K"].includes(normalized) ? normalized : "";
}

function buildDimensionFields({ provider, size, aspectRatio, area }) {
  const exactSize = parseExactSize(size);
  if (exactSize) {
    return { size: exactSize };
  }
  const normalizedRatio = parseAspectRatio(aspectRatio);
  const normalizedArea = normalizeArea(area);
  if (provider === "doubao") {
    if (normalizedRatio && DOUBAO_RATIO_2K_SIZES[normalizedRatio]) {
      return { size: DOUBAO_RATIO_2K_SIZES[normalizedRatio] };
    }
    if (normalizedArea) {
      return { size: normalizedArea };
    }
    return {};
  }
  if (provider === "minimax") {
    if (normalizedRatio || normalizedArea) {
      return {
        ...(normalizedRatio ? { aspect_ratio: normalizedRatio } : { aspect_ratio: "auto" }),
        ...(normalizedArea ? { area: normalizedArea } : {}),
      };
    }
    return { size: "auto" };
  }
  return exactSize ? { size: exactSize } : {};
}

function buildPromptWithImageRoles(prompt, imageInputs = []) {
  const basePrompt = String(prompt || "").trim();
  if (!imageInputs.length) return basePrompt;
  const hasExplicitGuide = imageInputs.some((input) => input?.role || input?.note || input?.referenceId);
  if (!hasExplicitGuide) return basePrompt;
  const guideLines = imageInputs.map((input, index) => {
    const parts = [`image ${index + 1}`];
    if (input.role) parts.push(`角色：${input.role}`);
    if (input.name) parts.push(`来源：${input.name}`);
    if (input.referenceId) parts.push(`编号：${input.referenceId}`);
    if (input.note) parts.push(`用途说明：${input.note}`);
    return parts.join("；");
  });
  return [
    "参考图片角色说明（按输入顺序对应 image 1, image 2, ...）：",
    ...guideLines,
    "",
    "生成要求：",
    basePrompt,
  ].join("\n");
}

function normalizeImageInput(input, index) {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^https?:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed) || /^mm_file:\/\//i.test(trimmed)) {
      return { imageUrl: trimmed, role: "", name: `image-${index + 1}`, referenceId: "", note: "" };
    }
    const resolved = path.resolve(trimmed);
    const buffer = fs.readFileSync(resolved);
    if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
      throw new Error(`第 ${index + 1} 张参考图片为空或超过 32MB：${resolved}`);
    }
    const mimeType = detectImageMimeType(buffer);
    return {
      imageUrl: `data:${mimeType};base64,${buffer.toString("base64")}`,
      role: "",
      name: path.basename(resolved),
      referenceId: "",
      note: "",
    };
  }
  if (input && typeof input === "object") {
    if (typeof input.imageUrl === "string" && input.imageUrl.trim()) {
      return {
        imageUrl: input.imageUrl.trim(),
        role: String(input.role || ""),
        name: String(input.name || `image-${index + 1}`),
        referenceId: String(input.referenceId || ""),
        note: String(input.note || ""),
      };
    }
    let buffer = input.buffer;
    if (!Buffer.isBuffer(buffer) && typeof input.path === "string" && input.path.trim()) {
      buffer = fs.readFileSync(path.resolve(input.path.trim()));
    }
    if (!Buffer.isBuffer(buffer) || !buffer.length) {
      throw new Error(`第 ${index + 1} 张参考图片内容为空`);
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new Error(`第 ${index + 1} 张参考图片超过 32MB 限制`);
    }
    const mimeType = input.mimeType && /^image\/(png|jpeg|jpg|webp)$/i.test(input.mimeType)
      ? input.mimeType.toLowerCase().replace("image/jpg", "image/jpeg")
      : detectImageMimeType(buffer);
    return {
      imageUrl: `data:${mimeType};base64,${buffer.toString("base64")}`,
      role: String(input.role || ""),
      name: String(input.name || `image-${index + 1}`),
      referenceId: String(input.referenceId || ""),
      note: String(input.note || ""),
    };
  }
  throw new Error(`第 ${index + 1} 张参考图片格式不受支持`);
}

function extractApiErrorMessage(payload, status, fallback = "生图 API 请求失败") {
  if (!payload || typeof payload !== "object") {
    return `${fallback}（HTTP ${status}）`;
  }
  const err = payload.error || payload.base_resp || payload;
  const code = err?.code ?? err?.status_code ?? "";
  const message = err?.message || err?.status_msg || payload?.message || "";
  if (message) {
    return `${message}${code ? `（错误码 ${code}，HTTP ${status}）` : `（HTTP ${status}）`}`;
  }
  return `${fallback}（HTTP ${status}）`;
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const effectiveTimeout = Math.max(5_000, Number(timeoutMs) || DEFAULT_MINIMAX_IMAGE_TIMEOUT_MS);
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  timer.unref?.();
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      const timeoutError = new Error(`生图请求等待超时（超过 ${Math.round(effectiveTimeout / 1000)} 秒）。由于 MiniMax 生图接口不支持幂等，系统已避免自动重复扣费，请稍后确认后再试。`);
      timeoutError.code = "ERR_IMAGE_TIMEOUT";
      timeoutError.retryable = false;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveReturnedImageBuffer(item, fetchImpl, timeoutMs) {
  if (item?.error) {
    const code = item.error.code ? `（错误码 ${item.error.code}）` : "";
    const error = new Error(`生图结果失败：${item.error.message || "内容审核未通过或生成失败"}${code}`);
    error.code = String(item.error.code || "ERR_IMAGE_ITEM_FAILED");
    error.retryable = false;
    throw error;
  }
  if (typeof item?.b64_json === "string" && item.b64_json.trim()) {
    const buffer = Buffer.from(item.b64_json.trim(), "base64");
    if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
      throw new Error("生图 API 返回的 Base64 图片为空或超过 32MB");
    }
    return buffer;
  }
  if (typeof item?.url === "string" && item.url.trim()) {
    const downloadRes = await fetchWithTimeout(fetchImpl, item.url.trim(), { method: "GET" }, Math.min(timeoutMs, 120_000));
    if (!downloadRes.ok) {
      throw new Error(`下载生成图片失败（HTTP ${downloadRes.status}）`);
    }
    const arrayBuffer = await downloadRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
      throw new Error("下载的生成图片为空或超过 32MB");
    }
    return buffer;
  }
  throw new Error("生图 API 返回的数据中既没有图片 URL，也没有 b64_json");
}

async function generateImageWithApi({
  provider = "minimax",
  baseUrl,
  apiKey,
  model,
  prompt,
  imageInputs = [],
  size,
  aspectRatio,
  area,
  responseFormat = "url",
  timeoutMs = DEFAULT_MINIMAX_IMAGE_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  onProgress,
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("当前运行环境缺少 fetch 实现");
  const normalizedBaseUrl = String(baseUrl || "").trim().replace(/\/+$/u, "");
  const normalizedKey = String(apiKey || "").trim();
  const normalizedModel = String(model || "").trim();
  const normalizedPrompt = String(prompt || "").trim();

  if (!normalizedBaseUrl) throw new Error("缺少生图 API 地址（Base URL）");
  if (!normalizedKey) throw new Error("缺少生图 API Key");
  if (!normalizedModel) throw new Error("缺少生图模型名称");
  if (!normalizedPrompt) throw new Error("生图提示词不能为空");

  const normalizedInputs = (Array.isArray(imageInputs) ? imageInputs : [])
    .slice(0, MAX_REFERENCE_IMAGES)
    .map((entry, index) => normalizeImageInput(entry, index));

  const isEdit = normalizedInputs.length > 0;
  const isDoubao = provider === "doubao";
  const endpointPath = (!isDoubao && isEdit) ? "/images/edits" : "/images/generations";
  const endpointUrl = `${normalizedBaseUrl}${endpointPath}`;
  const finalPrompt = buildPromptWithImageRoles(normalizedPrompt, normalizedInputs);
  const dimensionsFields = buildDimensionFields({ provider, size, aspectRatio, area });

  const requestBody = isDoubao
    ? {
      model: normalizedModel,
      prompt: finalPrompt,
      watermark: false,
      response_format: responseFormat === "b64_json" ? "b64_json" : "url",
      ...dimensionsFields,
      ...(isEdit
        ? {
          image: normalizedInputs.length === 1
            ? normalizedInputs[0].imageUrl
            : normalizedInputs.map((entry) => entry.imageUrl),
        }
        : {}),
    }
    : {
      model: normalizedModel,
      prompt: finalPrompt,
      n: 1,
      response_format: responseFormat === "b64_json" ? "b64_json" : "url",
      ...dimensionsFields,
      ...(isEdit ? { images: normalizedInputs.map((entry) => ({ image_url: entry.imageUrl })) } : {}),
    };

  const serializedBody = JSON.stringify(requestBody);
  if (isEdit && Buffer.byteLength(serializedBody, "utf8") > MAX_EDIT_BODY_BYTES) {
    throw new Error("参考图片总请求体积超过 60MB 上限，请减少参考图数量或压缩单张参考图后重试。");
  }

  onProgress?.("codex_image_generation", `正在调用 ${normalizedModel}（${isEdit ? "参考图编辑" : "文生图"}）……`, {
    provider,
    model: normalizedModel,
    endpoint: endpointPath,
  });

  const response = await fetchWithTimeout(
    fetchImpl,
    endpointUrl,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${normalizedKey}`,
        "Content-Type": "application/json",
      },
      body: serializedBody,
    },
    timeoutMs,
  );

  const rawText = await response.text();
  let parsed = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const message = extractApiErrorMessage(parsed, response.status, `${normalizedModel} 生图请求失败`);
    const error = new Error(message);
    error.status = response.status;
    error.response = parsed || rawText.slice(0, 500);
    error.retryable = false;
    throw error;
  }

  const items = Array.isArray(parsed?.data) ? parsed.data : [];
  if (!items.length) {
    const message = extractApiErrorMessage(parsed, response.status, `${normalizedModel} 未返回任何图片数据`);
    const error = new Error(message);
    error.status = response.status;
    error.response = parsed;
    error.retryable = false;
    throw error;
  }

  const selectedItem = items.find((item) => item?.url || item?.b64_json) || items[0];
  onProgress?.("codex_command_execution", `已收到 ${normalizedModel} 生图响应，正在下载并校验图片……`, {
    provider,
    model: normalizedModel,
  });
  const buffer = await resolveReturnedImageBuffer(selectedItem, fetchImpl, timeoutMs);
  const mimeType = detectImageMimeType(buffer);
  const dimensions = imageDimensions(buffer, mimeType);

  return {
    buffer,
    mimeType,
    extension: imageExtension(mimeType),
    dimensions,
    size: String(selectedItem?.size || (dimensions ? `${dimensions.width}x${dimensions.height}` : dimensionsFields.size || "")),
    revisedPrompt: String(selectedItem?.revised_prompt || ""),
    sourceUrl: String(selectedItem?.url || ""),
    model: normalizedModel,
    provider: provider === "minimax"
      ? "minimax-h3-image"
      : provider === "doubao"
        ? "doubao-seedream-image"
        : "custom-image-api",
    endpoint: endpointUrl,
    created: parsed?.created || null,
  };
}

async function testProviderConnection(config, {
  fetchImpl = globalThis.fetch,
  env = process.env,
  timeoutMs = 20_000,
  antigravityDetectImpl,
  antigravitySpawnImpl,
  antigravityExecFileImpl,
} = {}) {
  const normalized = normalizeProviderConfig(config || {});
  const imageRuntime = resolveEffectiveImageRuntime(normalized, env);
  const result = {
    ok: false,
    llmProvider: normalized.llmProvider,
    imageProvider: imageRuntime.provider,
    imageLabel: imageRuntime.label,
    imageConfigured: imageRuntime.configured,
    imageMessage: imageRuntime.configured
      ? `生图已就绪：${imageRuntime.label}`
      : imageRuntime.missingReason || "生图尚未配置",
    llmLatencyMs: null,
    llmMessage: "",
    model: "",
  };

  if (normalized.llmProvider === "codex") {
    result.ok = true;
    result.llmMessage = "当前语言模型使用本机 Codex 原生账号，请通过“重新检查”或“登录账号”确认状态。";
    return result;
  }

  if (normalized.llmProvider === "antigravity") {
    const agyProbe = await testAntigravityConnection(normalized, {
      env,
      timeoutMs: Math.max(timeoutMs, 30_000),
      ...(antigravityDetectImpl ? { detectImpl: antigravityDetectImpl } : {}),
      ...(antigravitySpawnImpl ? { spawnImpl: antigravitySpawnImpl } : {}),
      ...(antigravityExecFileImpl ? { execFileImpl: antigravityExecFileImpl } : {}),
    });
    result.ok = agyProbe.ok;
    result.llmLatencyMs = agyProbe.latencyMs;
    result.llmMessage = agyProbe.message;
    result.model = agyProbe.modelDisplayName || agyProbe.model || normalized.antigravity.defaultModel;
    result.antigravityDetection = agyProbe.detection || null;
    return result;
  }

  if (normalized.llmProvider === "magpie") {
    const magpieProbe = await testMagpiePoolConnection(normalized.magpie, { fetchImpl, timeoutMs });
    result.ok = magpieProbe.ok;
    result.llmLatencyMs = magpieProbe.latencyMs;
    result.llmMessage = magpieProbe.message;
    result.model = magpieProbe.model || "magpie-auto";
    result.magpieDetails = magpieProbe.details || [];
    return result;
  }

  let baseUrl = "";
  let apiKey = "";
  let model = "";
  let wireApi = "responses";

  if (normalized.llmProvider === "minimax") {
    const creds = resolveMinimaxLlmCredentials(normalized, env);
    baseUrl = creds.baseUrl;
    apiKey = creds.apiKey;
    model = creds.defaultModel;
    wireApi = "responses";
  } else {
    baseUrl = normalized.custom.baseUrl;
    apiKey = normalized.custom.apiKey || String(env.WORKBENCH_CUSTOM_API_KEY || "").trim();
    model = normalized.custom.defaultModel;
    wireApi = normalized.custom.wireApi || "responses";
  }

  result.model = model;
  if (!baseUrl) {
    result.llmMessage = "请先填写 API 地址（Base URL）。";
    return result;
  }
  if (!apiKey) {
    result.llmMessage = normalized.llmProvider === "minimax" ? "请先填写 MiniMax API Key。" : "请先填写 API Key。";
    return result;
  }
  if (!model) {
    result.llmMessage = "请先填写或选择一个模型 ID。";
    return result;
  }

  const endpoint = wireApi === "chat"
    ? `${baseUrl}/chat/completions`
    : `${baseUrl}/responses`;
  const body = wireApi === "chat"
    ? {
      model,
      messages: [{ role: "user", content: "Reply with OK only." }],
      max_tokens: 16,
    }
    : {
      model,
      input: "Reply with OK only.",
      max_output_tokens: 32,
    };

  const startedAt = Date.now();
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      endpoint,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
      timeoutMs,
    );
    result.llmLatencyMs = Date.now() - startedAt;
    const rawText = await response.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      result.ok = false;
      result.llmMessage = extractApiErrorMessage(parsed, response.status, "API 连通性测试失败");
      return result;
    }
    const reply = parsed?.choices?.[0]?.message?.content || parsed?.output_text
      || parsed?.output?.find?.((item) => item.type === "message")?.content?.[0]?.text;
    if (parsed?.error || !String(reply || "").trim()) {
      result.llmMessage = "未收到有效回复，请检查模型和服务地址。";
      return result;
    }
    result.ok = true;
    result.llmMessage = `语言模型连接成功：${model}（${wireApi === "chat" ? "Chat Completions" : "Responses API"}，耗时 ${result.llmLatencyMs}ms）`;
    return result;
  } catch (error) {
    result.llmLatencyMs = Date.now() - startedAt;
    result.ok = false;
    result.llmMessage = `连接失败：${error.message || String(error)}`;
    return result;
  }
}

module.exports = {
  MAX_IMAGE_BYTES,
  MAX_EDIT_BODY_BYTES,
  MAX_REFERENCE_IMAGES,
  detectImageMimeType,
  imageExtension,
  imageDimensions,
  parseExactSize,
  parseAspectRatio,
  buildDimensionFields,
  generateImageWithApi,
  testProviderConnection,
};
