#!/usr/bin/env node
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { loadProviderConfig, resolveEffectiveImageRuntime } = require("./ai-provider-config.cjs");
const { generateImageWithApi, imageExtension } = require("./image-generation-client.cjs");

const SERVER_INFO = Object.freeze({
  name: "minimax-image-mcp",
  version: "1.0.0",
});

const SUPPORTED_PROTOCOL_VERSION = "2024-11-05";

const TOOLS = Object.freeze([
  {
    name: "generate_image",
    description: "使用 MiniMax-H3-Image（或当前配置的生图 API）根据文本提示词生成高质量位图并保存到本地文件。当任务要求 AI 生图或调用 $imagegen 时使用此工具。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["prompt", "output_path"],
      properties: {
        prompt: {
          type: "string",
          description: "详细的中文或英文生图提示词，包含主体、风格、构图、光线与纯色幕布背景要求（如需抠图）。",
        },
        output_path: {
          type: "string",
          description: "目标图片保存的绝对路径（例如 E:/.../素材/主体_未抠图_绿幕.png）。",
        },
        size: {
          type: "string",
          description: "可选精确像素尺寸（格式 WxH，如 2048x1152、2720x1536、2048x1536）。与 aspect_ratio/area 互斥。",
        },
        aspect_ratio: {
          type: "string",
          description: "可选画幅比例（如 16:9、4:3、9:16、1:1、auto）。仅在未传精确 size 时生效。",
        },
        area: {
          type: "string",
          enum: ["1K", "2K", "4K"],
          description: "可选分辨率档位（1K / 2K / 4K），仅在未传精确 size 时生效。",
        },
        model: {
          type: "string",
          description: "可选生图模型覆盖（如 MiniMax-H3-Image 或 MiniMax-H3-Image-Highspeed），默认使用工作台配置。",
        },
      },
    },
  },
  {
    name: "edit_image",
    description: "使用 MiniMax-H3-Image（/v1/images/edits）基于 1 至 16 张本地参考图片进行图像编辑、身份保持、风格融合或背景替换（如纯色幕布预处理），并保存结果到本地文件。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["prompt", "input_image_paths", "output_path"],
      properties: {
        prompt: {
          type: "string",
          description: "编辑指令，可通过 image 1、image 2 等依次指代 input_image_paths 中的参考图。",
        },
        input_image_paths: {
          type: "array",
          minItems: 1,
          maxItems: 16,
          items: { type: "string" },
          description: "1 至 16 张参考图片的本地绝对路径列表。",
        },
        output_path: {
          type: "string",
          description: "编辑后结果图片的本地绝对保存路径。",
        },
        size: {
          type: "string",
          description: "可选精确像素尺寸（格式 WxH，如 2048x1536），与 aspect_ratio/area 互斥。",
        },
        aspect_ratio: {
          type: "string",
          description: "可选画幅比例（如 16:9、4:3、auto），仅在未传精确 size 时生效。",
        },
        area: {
          type: "string",
          enum: ["1K", "2K", "4K"],
          description: "可选分辨率档位（1K / 2K / 4K），仅在未传精确 size 时生效。",
        },
        model: {
          type: "string",
          description: "可选生图模型覆盖（如 MiniMax-H3-Image 或 MiniMax-H3-Image-Highspeed）。",
        },
      },
    },
  },
]);

function resolveImageRuntimeFromEnv(env = process.env) {
  const directKey = String(env.AI_WORKBENCH_IMAGE_API_KEY || "").trim();
  const directBaseUrl = String(env.AI_WORKBENCH_IMAGE_BASE_URL || "").trim();
  const directModel = String(env.AI_WORKBENCH_IMAGE_MODEL || "").trim();
  const directProvider = String(env.AI_WORKBENCH_IMAGE_PROVIDER || "minimax").trim();
  const directArea = String(env.AI_WORKBENCH_IMAGE_AREA || "4K").trim();
  if (directKey && directBaseUrl && directModel) {
    return {
      provider: directProvider,
      baseUrl: directBaseUrl,
      apiKey: directKey,
      model: directModel,
      area: directArea,
      configured: true,
    };
  }
  const config = loadProviderConfig({ env });
  return resolveEffectiveImageRuntime(config, env);
}

function resolveOutputPath(requestedPath, mimeType) {
  const raw = String(requestedPath || "").trim();
  const ext = imageExtension(mimeType);
  if (!raw) {
    return path.resolve(process.cwd(), `generated-${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`);
  }
  const resolved = path.resolve(raw);
  const currentExt = path.extname(resolved).toLowerCase();
  if (!currentExt) return `${resolved}${ext}`;
  return resolved;
}

async function handleToolCall(name, args = {}, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const runtime = resolveImageRuntimeFromEnv(env);
  if (!runtime.configured || runtime.provider === "codex") {
    throw new Error(runtime.missingReason || "当前未配置外部生图 API Key，无法调用 MiniMax 生图工具。");
  }

  const prompt = String(args.prompt || "").trim();
  if (!prompt) throw new Error("prompt 参数不能为空");

  let imageInputs = [];
  if (name === "edit_image") {
    const rawPaths = Array.isArray(args.input_image_paths) ? args.input_image_paths : [];
    if (!rawPaths.length) throw new Error("edit_image 至少需要提供 1 张 input_image_paths 本地参考图片");
    imageInputs = rawPaths.map((entry, index) => {
      const candidate = String(entry || "").trim();
      if (!candidate) throw new Error(`input_image_paths[${index}] 不能为空`);
      if (/^https?:\/\//i.test(candidate) || /^data:image\//i.test(candidate)) return candidate;
      const resolved = path.resolve(candidate);
      if (!fs.existsSync(resolved)) throw new Error(`参考图片文件不存在：${resolved}`);
      return { path: resolved, name: path.basename(resolved) };
    });
  } else if (name !== "generate_image") {
    throw new Error(`未知工具：${name}`);
  }

  const generated = await generateImageWithApi({
    provider: runtime.provider,
    baseUrl: runtime.baseUrl,
    apiKey: runtime.apiKey,
    model: String(args.model || "").trim() || runtime.model,
    prompt,
    imageInputs,
    size: args.size,
    aspectRatio: args.aspect_ratio,
    area: args.area || (args.size ? "" : runtime.area),
    fetchImpl,
  });

  const savedPath = resolveOutputPath(args.output_path, generated.mimeType);
  fs.mkdirSync(path.dirname(savedPath), { recursive: true });
  fs.writeFileSync(savedPath, generated.buffer);

  const payload = {
    ok: true,
    savedPath,
    mimeType: generated.mimeType,
    size: generated.size,
    width: generated.dimensions?.width || null,
    height: generated.dimensions?.height || null,
    bytes: generated.buffer.length,
    model: generated.model,
    provider: generated.provider,
    revisedPrompt: generated.revisedPrompt,
  };

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: payload,
    isError: false,
  };
}

function createMcpDispatcher({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return async function dispatch(message) {
    if (!message || typeof message !== "object") return null;
    const { id, method, params } = message;
    const isNotification = id === undefined || id === null;

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: String(params?.protocolVersion || SUPPORTED_PROTOCOL_VERSION),
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: TOOLS },
      };
    }

    if (method === "tools/call") {
      const toolName = String(params?.name || "").trim();
      const toolArgs = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
      try {
        const result = await handleToolCall(toolName, toolArgs, { env, fetchImpl });
        return { jsonrpc: "2.0", id, result };
      } catch (error) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ ok: false, error: error.message || String(error) }) }],
            isError: true,
          },
        };
      }
    }

    if (isNotification) return null;
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    };
  };
}

function startStdioServer() {
  const dispatch = createMcpDispatcher();
  let buffer = Buffer.alloc(0);
  let framingMode = "jsonl";

  function send(response) {
    if (!response) return;
    const serialized = JSON.stringify(response);
    if (framingMode === "content-length") {
      const bytes = Buffer.byteLength(serialized, "utf8");
      process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${serialized}`);
    } else {
      process.stdout.write(`${serialized}\n`);
    }
  }

  async function processMessage(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    const reply = await dispatch(parsed);
    if (reply) send(reply);
  }

  function drainBuffer() {
    for (;;) {
      if (!buffer.length) return;
      const preview = buffer.subarray(0, Math.min(32, buffer.length)).toString("utf8");
      if (/^Content-Length:/i.test(preview)) {
        framingMode = "content-length";
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd < 0) return;
        const headerText = buffer.subarray(0, headerEnd).toString("utf8");
        const match = headerText.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const length = Number(match[1]);
        const bodyStart = headerEnd + 4;
        if (buffer.length < bodyStart + length) return;
        const body = buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
        buffer = buffer.subarray(bodyStart + length);
        processMessage(body).catch((error) => {
          process.stderr.write(`[minimax-image-mcp] ${error.message || error}\n`);
        });
        continue;
      }
      const newline = buffer.indexOf(0x0a);
      if (newline < 0) return;
      const line = buffer.subarray(0, newline).toString("utf8");
      buffer = buffer.subarray(newline + 1);
      processMessage(line).catch((error) => {
        process.stderr.write(`[minimax-image-mcp] ${error.message || error}\n`);
      });
    }
  }

  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8")]);
    drainBuffer();
  });
  process.stdin.resume();
}

if (require.main === module) {
  startStdioServer();
}

module.exports = {
  TOOLS,
  createMcpDispatcher,
  handleToolCall,
  resolveImageRuntimeFromEnv,
};
