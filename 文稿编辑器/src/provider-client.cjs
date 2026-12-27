'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const DEFAULT_ACTIVE_TEXT_PROVIDER = 'minimax';

const PROVIDER_DEFAULTS = Object.freeze({
  deepseek: Object.freeze({
    id: 'deepseek',
    kind: 'text',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash',
  }),
  minimax: Object.freeze({
    id: 'minimax',
    kind: 'text',
    baseUrl: 'https://api.minimax.cn/v1',
    model: 'MiniMax-M4',
  }),
  image2: Object.freeze({
    id: 'image2',
    kind: 'image',
    baseUrl: 'https://api.highwayapi.ai/v3',
    mode: 'auto',
    size: '2048x1536',
    quality: 'low',
  }),
});
const DEFAULT_PROVIDER_SETTINGS = PROVIDER_DEFAULTS;

const TEXT_PROVIDER_IDS = Object.freeze(['deepseek', 'minimax']);
const IMAGE_MIME_EXTENSIONS = Object.freeze({
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
});

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function trimTrailingSlashes(value) {
  return String(value || '').trim().replace(/\/+$/g, '');
}

function providerDefaults(provider) {
  invariant(TEXT_PROVIDER_IDS.includes(provider), `不支持的文本模型提供商：${provider}`);
  return PROVIDER_DEFAULTS[provider];
}

function ensureEncryptionAvailable(safeStorage, purpose) {
  invariant(
    safeStorage
      && typeof safeStorage.isEncryptionAvailable === 'function'
      && safeStorage.isEncryptionAvailable()
      && typeof safeStorage.encryptString === 'function'
      && typeof safeStorage.decryptString === 'function',
    `系统安全存储不可用，无法${purpose} API Key。`,
  );
}

function encryptedKeyFromUpdate(update, existingEncryptedKey, safeStorage) {
  if (!update || !Object.hasOwn(update, 'apiKey')) return existingEncryptedKey || '';
  const apiKey = String(update.apiKey || '').trim();
  if (!apiKey) return existingEncryptedKey || '';
  ensureEncryptionAvailable(safeStorage, '保存');
  return safeStorage.encryptString(apiKey).toString('base64');
}

function decryptKey(encryptedApiKey, safeStorage) {
  if (!encryptedApiKey) return '';
  ensureEncryptionAvailable(safeStorage, '读取');
  try {
    return safeStorage.decryptString(Buffer.from(encryptedApiKey, 'base64'));
  } catch (error) {
    throw new Error(`API Key 解密失败：${error.message}`);
  }
}

async function atomicWriteJson(filePath, value) {
  const target = path.resolve(filePath);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const temporaryPath = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`,
  );
  await fsp.writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  try {
    await fsp.rename(temporaryPath, target);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
    await fsp.rm(target, { force: true });
    await fsp.rename(temporaryPath, target);
  } finally {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

class ProviderSettingsStore {
  constructor(filePath, options = {}) {
    invariant(filePath, '必须提供模型设置文件路径。');
    this.filePath = path.resolve(filePath);
    this.safeStorage = options.safeStorage || null;
  }

  _readRaw() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8').replace(/^\uFEFF/, ''));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error(`模型设置损坏：${error.message}`);
    }
  }

  readPrivate() {
    const raw = this._readRaw();
    const activeTextProvider = TEXT_PROVIDER_IDS.includes(raw.activeTextProvider)
      ? raw.activeTextProvider
      : DEFAULT_ACTIVE_TEXT_PROVIDER;
    const providers = raw.providers && typeof raw.providers === 'object' ? raw.providers : {};

    const textProviders = Object.fromEntries(TEXT_PROVIDER_IDS.map((provider) => {
      const defaults = PROVIDER_DEFAULTS[provider];
      const saved = providers[provider] || {};
      return [provider, {
        id: provider,
        baseUrl: defaults.baseUrl,
        model: String(saved.model || defaults.model).trim(),
        apiKey: decryptKey(saved.encryptedApiKey, this.safeStorage),
      }];
    }));

    const imageSaved = providers.image2 || {};
    const image2 = {
      id: 'image2',
      baseUrl: PROVIDER_DEFAULTS.image2.baseUrl,
      mode: imageSaved.mode || PROVIDER_DEFAULTS.image2.mode,
      size: imageSaved.size || PROVIDER_DEFAULTS.image2.size,
      quality: imageSaved.quality || PROVIDER_DEFAULTS.image2.quality,
      apiKey: decryptKey(imageSaved.encryptedApiKey, this.safeStorage),
    };

    return { activeTextProvider, textProviders, image2 };
  }

  getPublic() {
    const privateSettings = this.readPrivate();
    return {
      activeTextProvider: privateSettings.activeTextProvider,
      textProviders: Object.fromEntries(TEXT_PROVIDER_IDS.map((provider) => {
        const profile = privateSettings.textProviders[provider];
        return [provider, {
          id: profile.id,
          baseUrl: profile.baseUrl,
          model: profile.model,
          hasApiKey: Boolean(profile.apiKey),
        }];
      })),
      image2: {
        id: privateSettings.image2.id,
        baseUrl: privateSettings.image2.baseUrl,
        mode: privateSettings.image2.mode,
        size: privateSettings.image2.size,
        quality: privateSettings.image2.quality,
        hasApiKey: Boolean(privateSettings.image2.apiKey),
      },
    };
  }

  async save(update = {}) {
    const raw = this._readRaw();
    const existingProviders = raw.providers && typeof raw.providers === 'object' ? raw.providers : {};
    const incomingTextProviders = update.textProviders && typeof update.textProviders === 'object'
      ? update.textProviders
      : {};
    const activeTextProvider = update.activeTextProvider || update.textProvider || raw.activeTextProvider || DEFAULT_ACTIVE_TEXT_PROVIDER;
    invariant(TEXT_PROVIDER_IDS.includes(activeTextProvider), `不支持的文本模型提供商：${activeTextProvider}`);

    if (update.textProvider && (Object.hasOwn(update, 'textApiKey') || Object.hasOwn(update, 'textModel'))) {
      incomingTextProviders[update.textProvider] = {
        ...(incomingTextProviders[update.textProvider] || {}),
        ...(Object.hasOwn(update, 'textApiKey') ? { apiKey: update.textApiKey } : {}),
        ...(Object.hasOwn(update, 'textModel') ? { model: update.textModel } : {}),
      };
    }

    const providers = {};
    for (const provider of TEXT_PROVIDER_IDS) {
      const defaults = PROVIDER_DEFAULTS[provider];
      const existing = existingProviders[provider] || {};
      const incoming = incomingTextProviders[provider] || {};
      const model = String(incoming.model || existing.model || defaults.model).trim();
      invariant(model, `${provider} 模型名称不能为空。`);
      providers[provider] = {
        model,
        encryptedApiKey: encryptedKeyFromUpdate(incoming, existing.encryptedApiKey, this.safeStorage),
      };
    }

    const existingImage = existingProviders.image2 || {};
    const incomingImage = {
      ...(update.image2 && typeof update.image2 === 'object' ? update.image2 : {}),
      ...(Object.hasOwn(update, 'imageApiKey') ? { apiKey: update.imageApiKey } : {}),
      ...(Object.hasOwn(update, 'imageMode') ? { mode: update.imageMode } : {}),
      ...(Object.hasOwn(update, 'imageSize') ? { size: update.imageSize } : {}),
      ...(Object.hasOwn(update, 'imageQuality') ? { quality: update.imageQuality } : {}),
    };
    const mode = incomingImage.mode || existingImage.mode || PROVIDER_DEFAULTS.image2.mode;
    const size = incomingImage.size || existingImage.size || PROVIDER_DEFAULTS.image2.size;
    const quality = incomingImage.quality || existingImage.quality || PROVIDER_DEFAULTS.image2.quality;
    invariant(['auto', 'text', 'edit'].includes(mode), 'Image2 mode 必须是 auto、text 或 edit。');
    invariant(/^\d+x\d+$/.test(size), 'Image2 size 格式必须是 宽x高。');
    invariant(['low', 'medium', 'high'].includes(quality), 'Image2 quality 必须是 low、medium 或 high。');
    providers.image2 = {
      mode,
      size,
      quality,
      encryptedApiKey: encryptedKeyFromUpdate(incomingImage, existingImage.encryptedApiKey, this.safeStorage),
    };

    await atomicWriteJson(this.filePath, {
      version: 1,
      activeTextProvider,
      providers,
    });
    return this.getPublic();
  }
}

function responseText(response) {
  invariant(response && typeof response.text === 'function', '模型接口返回了无效响应。');
  return response.text();
}

function isTransientStatus(status) {
  const numericStatus = Number(status);
  return [408, 425, 429].includes(numericStatus) || (numericStatus >= 500 && numericStatus <= 599);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postJsonWithRetry(url, requestBody, options = {}) {
  const {
    apiKey,
    fetchImpl = globalThis.fetch,
    retryDelayMs = 0,
  } = options;
  invariant(typeof fetchImpl === 'function', '当前运行环境没有 fetch。');
  invariant(String(apiKey || '').trim(), 'API Key 不能为空。');

  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(requestBody),
      });
      const text = await responseText(response);
      let envelope;
      try {
        envelope = text ? JSON.parse(text) : {};
      } catch (error) {
        const invalidEnvelope = new Error(`模型接口响应外层不是 JSON：${error.message}`);
        invalidEnvelope.status = response.status;
        throw invalidEnvelope;
      }
      if (!response.ok) {
        const requestError = new Error(`模型接口返回 HTTP ${response.status}。`);
        requestError.status = response.status;
        requestError.response = envelope;
        throw requestError;
      }
      return { envelope, attempts: attempt };
    } catch (error) {
      lastError = error;
      const transient = error.status ? isTransientStatus(error.status) : true;
      if (!transient || attempt === 2) break;
      if (retryDelayMs > 0) await delay(retryDelayMs);
    }
  }
  throw lastError;
}

function schemaInstruction(schemaName, schema) {
  return {
    role: 'system',
    content: [
      `只返回一个可被 JSON.parse 解析的 JSON 对象，schema 名称：${schemaName}。`,
      '不要输出 Markdown、代码围栏、解释性前后缀或隐藏思考过程。',
      `JSON schema: ${JSON.stringify(schema)}`,
    ].join('\n'),
  };
}

function extractFirstJsonObject(text) {
  const start = text.indexOf('{');
  if (start < 0) return '';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === '{') depth += 1;
    else if (character === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return '';
}

function parseStructuredContent(content) {
  if (content && typeof content === 'object' && !Array.isArray(content)) return content;
  invariant(typeof content === 'string' && content.trim(), '模型没有返回 JSON 正文。');
  const cleaned = content
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const extracted = extractFirstJsonObject(cleaned);
    invariant(extracted, '模型返回的内容无法解析为 JSON 对象。');
    try {
      parsed = JSON.parse(extracted);
    } catch (error) {
      throw new Error(`模型返回的内容无法解析为 JSON 对象：${error.message}`);
    }
  }
  invariant(parsed && typeof parsed === 'object' && !Array.isArray(parsed), '模型必须返回 JSON 对象。');
  return parsed;
}

function completionsUrl(baseUrl) {
  const trimmed = trimTrailingSlashes(baseUrl);
  return /\/chat\/completions$/i.test(trimmed) ? trimmed : `${trimmed}/chat/completions`;
}

function textRequestBody(provider, model, messages, maxTokens) {
  const body = {
    model,
    messages,
    max_tokens: maxTokens,
  };
  if (provider === 'deepseek') body.response_format = { type: 'json_object' };
  return body;
}

async function callStructuredTextModel(options = {}) {
  const {
    provider,
    apiKey,
    model,
    schema,
    schemaName = 'structured_response',
    messages,
    maxTokens = 4096,
    fetchImpl = globalThis.fetch,
    retryDelayMs = 0,
    repairOnInvalid = true,
  } = options;
  const defaults = providerDefaults(provider);
  invariant(schema && typeof schema === 'object' && !Array.isArray(schema), '必须提供 JSON Schema。');
  invariant(Array.isArray(messages), 'messages 必须是数组。');
  const instruction = schemaInstruction(schemaName, schema);
  const originalMessages = [instruction, ...messages];
  const selectedModel = String(model || defaults.model).trim();
  const requestOptions = { apiKey, fetchImpl, retryDelayMs };
  const first = await postJsonWithRetry(
    completionsUrl(defaults.baseUrl),
    textRequestBody(provider, selectedModel, originalMessages, maxTokens),
    requestOptions,
  );
  const firstContent = first.envelope?.choices?.[0]?.message?.content;
  try {
    return {
      data: parseStructuredContent(firstContent),
      provider,
      model: selectedModel,
      repaired: false,
      transportAttempts: first.attempts,
      usage: first.envelope?.usage || null,
    };
  } catch (firstParseError) {
    if (!repairOnInvalid) {
      const error = new Error(`模型没有返回可解析的 JSON；本流程已停止且不会追加语义修复轮次：${firstParseError.message}`);
      error.cause = firstParseError;
      throw error;
    }
    const repairMessages = [
      instruction,
      { role: 'assistant', content: String(firstContent || '').slice(0, 16000) },
      {
        role: 'user',
        content: '上一次回答不是合法 JSON。只修复格式并返回符合既定 schema 的完整 JSON 对象；不要输出其他内容。',
      },
    ];
    const repair = await postJsonWithRetry(
      completionsUrl(defaults.baseUrl),
      textRequestBody(provider, selectedModel, repairMessages, maxTokens),
      requestOptions,
    );
    try {
      return {
        data: parseStructuredContent(repair.envelope?.choices?.[0]?.message?.content),
        provider,
        model: selectedModel,
        repaired: true,
        transportAttempts: first.attempts + repair.attempts,
        usage: repair.envelope?.usage || null,
      };
    } catch (repairParseError) {
      const error = new Error(`模型两次都没有返回可解析的 JSON：${repairParseError.message}`);
      error.cause = firstParseError;
      throw error;
    }
  }
}

function normalizeReferenceImage(reference) {
  if (typeof reference === 'string') {
    invariant(/^data:image\/[a-z0-9.+-]+;base64,/i.test(reference), 'Image2 参考图必须是图片 Data URL。');
    return reference;
  }
  invariant(reference && typeof reference === 'object', 'Image2 参考图格式无效。');
  if (reference.dataUrl) return normalizeReferenceImage(reference.dataUrl);
  if (reference.buffer) {
    invariant(Buffer.isBuffer(reference.buffer), '参考图 buffer 必须是 Buffer。');
    const mimeType = String(reference.mimeType || 'image/png').toLowerCase();
    invariant(IMAGE_MIME_EXTENSIONS[mimeType], `不支持的参考图 MIME：${mimeType}`);
    return `data:${mimeType};base64,${reference.buffer.toString('base64')}`;
  }
  if (reference.contentBase64) {
    const mimeType = String(reference.mimeType || 'image/png').toLowerCase();
    invariant(IMAGE_MIME_EXTENSIONS[mimeType], `不支持的参考图 MIME：${mimeType}`);
    return `data:${mimeType};base64,${reference.contentBase64}`;
  }
  throw new Error('Image2 参考图缺少 dataUrl、buffer 或 contentBase64。');
}

async function generateImage2(options = {}) {
  const {
    apiKey,
    prompt,
    referenceImages = [],
    size = PROVIDER_DEFAULTS.image2.size,
    quality = PROVIDER_DEFAULTS.image2.quality,
    fetchImpl = globalThis.fetch,
  } = options;
  invariant(String(prompt || '').trim(), 'Image2 提示词不能为空。');
  invariant(Array.isArray(referenceImages), 'referenceImages 必须是数组。');
  const images = referenceImages.map(normalizeReferenceImage);
  const endpoint = images.length ? '/gpt-image-2-edit' : '/gpt-image-2-text-to-image';
  const requestBody = images.length
    ? {
        n: 1,
        image: images.length === 1 ? images[0] : images,
        prompt: String(prompt).trim(),
        size,
        quality,
        background: 'auto',
        output_format: 'png',
      }
    : {
        n: 1,
        prompt: String(prompt).trim(),
        size,
        quality,
        background: 'auto',
        moderation: 'auto',
        output_format: 'png',
      };
  const response = await postJsonWithRetry(
    `${PROVIDER_DEFAULTS.image2.baseUrl}${endpoint}`,
    requestBody,
    { apiKey, fetchImpl },
  );
  const result = response.envelope;
  const generatedSources = [];
  for (let index = 0; ; index += 1) {
    const source = extractGeneratedImageSource(result, index);
    if (!source) break;
    generatedSources.push(source);
  }
  invariant(generatedSources.length, 'Image2 没有返回生成图片。');
  return {
    provider: 'image2',
    endpoint,
    size,
    quality,
    referenceImageCount: images.length,
    images: generatedSources,
    response: result,
    transportAttempts: response.attempts,
  };
}

function extractGeneratedImageSource(response, index = 0) {
  const payload = response?.response || response?.result || response || {};
  if (Array.isArray(payload.images)) {
    const source = payload.images[index];
    return typeof source === 'string' ? source : '';
  }
  if (!Array.isArray(payload.data)) return '';
  const item = payload.data[index];
  if (typeof item?.url === 'string' && item.url) return item.url;
  if (typeof item?.b64_json === 'string' && item.b64_json) return `data:image/png;base64,${item.b64_json}`;
  return '';
}

function normalizedMimeType(value) {
  return String(value || '').toLowerCase().split(';', 1)[0].trim();
}

function decodeImageDataUrl(source) {
  const match = String(source || '').match(/^data:([^;,]+)(;base64)?,([\s\S]*)$/i);
  invariant(match, '图片 Data URL 格式无效。');
  const mimeType = normalizedMimeType(match[1]);
  invariant(IMAGE_MIME_EXTENSIONS[mimeType], `不支持的图片 MIME：${mimeType || '未知'}`);
  let bytes;
  try {
    bytes = match[2]
      ? Buffer.from(match[3].replace(/\s+/g, ''), 'base64')
      : Buffer.from(decodeURIComponent(match[3]), 'utf8');
  } catch (error) {
    throw new Error(`图片 Data URL 无法解码：${error.message}`);
  }
  return { bytes, mimeType };
}

async function imageBytesFromSource(source, fetchImpl) {
  const value = String(source || '').trim();
  invariant(value, '生成图片来源不能为空。');
  if (/^data:/i.test(value)) return decodeImageDataUrl(value);
  invariant(/^https:\/\//i.test(value), '生成图片来源必须是图片 Data URL 或 HTTPS URL。');
  invariant(typeof fetchImpl === 'function', '当前运行环境没有 fetch。');
  const response = await fetchImpl(value, { method: 'GET', cache: 'no-store' });
  invariant(response?.ok, `下载生成图片失败（${response?.status || '未知状态'}）。`);
  const mimeType = normalizedMimeType(response.headers?.get?.('content-type'));
  invariant(IMAGE_MIME_EXTENSIONS[mimeType], `下载结果不是支持的图片 MIME：${mimeType || '未知'}`);
  const contentLength = Number(response.headers?.get?.('content-length') || 0);
  invariant(!contentLength || contentLength <= MAX_IMAGE_BYTES, '生成图片超过 32MB，无法保存。');
  const bytes = Buffer.from(await response.arrayBuffer());
  return { bytes, mimeType };
}

function safeImageFileName(fileName, mimeType) {
  const extension = IMAGE_MIME_EXTENSIONS[mimeType];
  const incoming = path.basename(String(fileName || '成品'))
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .slice(0, 120) || '成品';
  const stem = path.basename(incoming, path.extname(incoming));
  return `${stem}${extension}`;
}

async function materializeGeneratedImage(options = {}) {
  const {
    source,
    outputDirectory,
    fileName = '成品.png',
    fetchImpl = globalThis.fetch,
  } = options;
  invariant(outputDirectory, '必须提供图片成品目录。');
  const { bytes, mimeType } = await imageBytesFromSource(source, fetchImpl);
  invariant(bytes.length > 0, '生成图片内容为空。');
  invariant(bytes.length <= MAX_IMAGE_BYTES, '生成图片超过 32MB，无法保存。');

  const directory = path.resolve(outputDirectory);
  await fsp.mkdir(directory, { recursive: true });
  const filePath = path.join(directory, safeImageFileName(fileName, mimeType));
  const temporaryPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`,
  );
  await fsp.writeFile(temporaryPath, bytes);
  try {
    await fsp.rename(temporaryPath, filePath);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
    await fsp.rm(filePath, { force: true });
    await fsp.rename(temporaryPath, filePath);
  } finally {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
  }
  return {
    filePath,
    mimeType,
    bytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
}

module.exports = {
  MAX_IMAGE_BYTES,
  DEFAULT_ACTIVE_TEXT_PROVIDER,
  DEFAULT_PROVIDER_SETTINGS,
  PROVIDER_DEFAULTS,
  TEXT_PROVIDER_IDS,
  ProviderSettingsStore,
  callStructuredTextModel,
  generateImage2,
  extractGeneratedImageSource,
  materializeGeneratedImage,
};
