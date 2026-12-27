import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Codex } from "@openai/codex-sdk";

const CODEX_TEXT_TIMEOUT_MS = 8 * 60 * 1000;
const CODEX_IMAGE_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_CODEX_IMAGE_BYTES = 32 * 1024 * 1024;

export function isCodexReconnectNotice(message = "") {
  return /reconnecting(?:\.\.\.)?\s*\d+\s*\/\s*\d+/i.test(String(message));
}

const PACKAGED_CODEX_TARGETS = Object.freeze({
  "win32-x64": {
    packageName: "@openai/codex-win32-x64",
    targetTriple: "x86_64-pc-windows-msvc",
    executableName: "codex.exe"
  },
  "win32-arm64": {
    packageName: "@openai/codex-win32-arm64",
    targetTriple: "aarch64-pc-windows-msvc",
    executableName: "codex.exe"
  },
  "darwin-x64": {
    packageName: "@openai/codex-darwin-x64",
    targetTriple: "x86_64-apple-darwin",
    executableName: "codex"
  },
  "darwin-arm64": {
    packageName: "@openai/codex-darwin-arm64",
    targetTriple: "aarch64-apple-darwin",
    executableName: "codex"
  },
  "linux-x64": {
    packageName: "@openai/codex-linux-x64",
    targetTriple: "x86_64-unknown-linux-musl",
    executableName: "codex"
  },
  "linux-arm64": {
    packageName: "@openai/codex-linux-arm64",
    targetTriple: "aarch64-unknown-linux-musl",
    executableName: "codex"
  }
});

export function resolvePackagedCodexExecutable({
  resourcesPath = process.resourcesPath || "",
  platform = process.platform,
  arch = process.arch,
  fileExists = fs.existsSync
} = {}) {
  const target = PACKAGED_CODEX_TARGETS[`${platform}-${arch}`];
  if (!target || !resourcesPath) return "";
  const candidate = path.join(
    resourcesPath,
    "app.asar.unpacked",
    "node_modules",
    ...target.packageName.split("/"),
    "vendor",
    target.targetTriple,
    "bin",
    target.executableName
  );
  return fileExists(candidate) ? candidate : "";
}

const CODEX_EXECUTABLE_OVERRIDE = resolvePackagedCodexExecutable();
const IS_PACKAGED_ASAR_RUNTIME = /\/app\.asar\//i.test(new URL(import.meta.url).pathname);
const CODEX_RUNTIME_AVAILABLE = !IS_PACKAGED_ASAR_RUNTIME || Boolean(CODEX_EXECUTABLE_OVERRIDE);
const codex = new Codex(CODEX_EXECUTABLE_OVERRIDE
  ? { codexPathOverride: CODEX_EXECUTABLE_OVERRIDE }
  : {});

function safeTaskKind(value) {
  const normalized = String(value || "task").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return normalized || "task";
}

function createTaskDirectory(workRoot, kind) {
  fs.mkdirSync(workRoot, { recursive: true });
  const id = `${Date.now()}-${crypto.randomBytes(5).toString("hex")}`;
  const target = path.join(workRoot, `${safeTaskKind(kind)}-${id}`);
  fs.mkdirSync(target, { recursive: true });
  return target;
}

function startTaskThread(taskDirectory, { allowWrites = false } = {}) {
  if (!CODEX_RUNTIME_AVAILABLE) {
    throw new Error("安装版没有找到已解包的 Codex 执行组件，请重新安装或更新软件。 ");
  }
  return codex.startThread({
    workingDirectory: taskDirectory,
    skipGitRepoCheck: true,
    sandboxMode: allowWrites ? "workspace-write" : "read-only",
    approvalPolicy: "never",
    networkAccessEnabled: allowWrites,
    webSearchMode: "disabled"
  });
}

async function runWithTimeout(thread, input, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    return await thread.run(input, { ...options, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("本地 Codex SDK 任务等待超时，请稍后重试。");
    }
    if (error?.code === "ENOENT" || /spawn[\s\S]*codex(?:\.exe)?[\s\S]*ENOENT/i.test(String(error?.message || error))) {
      throw new Error("本地 Codex 执行组件路径无效，请重新打开更新后的软件。 ");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function runStreamedWithTimeout(thread, input, options, timeoutMs, onEvent) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const { events } = await thread.runStreamed(input, { ...options, signal: controller.signal });
    const items = [];
    let finalResponse = "";
    let usage = null;
    for await (const event of events) {
      await onEvent?.(event);
      if (event.type === "item.completed") {
        if (event.item?.type === "agent_message") finalResponse = event.item.text || "";
        items.push(event.item);
      } else if (event.type === "turn.completed") {
        usage = event.usage || null;
      } else if (event.type === "turn.failed") {
        throw new Error(event.error?.message || "本地 Codex SDK 任务失败。 ");
      } else if (event.type === "error") {
        // Codex emits an error-shaped progress event before performing its own
        // reconnect attempts. Let the event stream continue instead of turning
        // "Reconnecting 1/5" into a false terminal failure.
        if (isCodexReconnectNotice(event.message)) continue;
        throw new Error(event.message || "本地 Codex SDK 事件流中断。 ");
      }
    }
    return { items, finalResponse, usage };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("本地 Codex SDK 任务等待超时，请稍后重试。");
    }
    if (error?.code === "ENOENT" || /spawn[\s\S]*codex(?:\.exe)?[\s\S]*ENOENT/i.test(String(error?.message || error))) {
      throw new Error("本地 Codex 执行组件路径无效，请重新打开更新后的软件。 ");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function extractFirstJsonObject(text) {
  const source = String(text || "").trim();
  try {
    return JSON.parse(source);
  } catch {
    // Fall through to a balanced-object extraction for defensive compatibility.
  }
  const start = source.indexOf("{");
  if (start < 0) throw new Error("本地 Codex SDK 没有返回可解析的 JSON。 ");
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === "\"") inString = false;
      continue;
    }
    if (character === "\"") inString = true;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(source.slice(start, index + 1));
    }
  }
  throw new Error("本地 Codex SDK 返回的 JSON 不完整。 ");
}

function renderMessages(messages = []) {
  return messages.map((message, index) => {
    const role = String(message?.role || "user").toUpperCase();
    const content = typeof message?.content === "string"
      ? message.content
      : JSON.stringify(message?.content ?? "", null, 2);
    return `--- MESSAGE ${index + 1} / ${role} ---\n${content}`;
  }).join("\n\n");
}

function codexTrace(thread, result) {
  return {
    provider: "codex-sdk",
    threadId: thread.id,
    usage: result.usage || null,
    completedItemTypes: (result.items || []).map((item) => item.type)
  };
}

export async function runCodexStructuredTask({ workRoot, name, schema, messages }) {
  const taskDirectory = createTaskDirectory(workRoot, `text-${name}`);
  const thread = startTaskThread(taskDirectory);
  const prompt = [
    "你正在作为封面标题智能体的本地 Codex SDK 文本引擎工作。",
    "只使用下方消息提供的任务上下文；不要读取工作区文件，不要联网，不要修改任何文件。",
    "严格完成消息里的封面任务，并且最终只返回符合调用方 JSON Schema 的 JSON 对象。",
    "不要输出 Markdown 代码块、解释性前缀或后缀。",
    renderMessages(messages)
  ].join("\n\n");
  const result = await runWithTimeout(thread, prompt, { outputSchema: schema }, CODEX_TEXT_TIMEOUT_MS);
  return {
    raw: {
      ...codexTrace(thread, result),
      finalResponse: result.finalResponse
    },
    parsed: extractFirstJsonObject(result.finalResponse)
  };
}

export async function runCodexTextTask({ workRoot, name, messages }) {
  const taskDirectory = createTaskDirectory(workRoot, `text-${name}`);
  const thread = startTaskThread(taskDirectory);
  const prompt = [
    "你正在作为封面标题智能体的本地 Codex SDK 文本引擎工作。",
    "只使用下方消息提供的任务上下文；不要读取工作区文件，不要联网，不要修改任何文件。",
    "直接返回任务要求的最终文本。",
    renderMessages(messages)
  ].join("\n\n");
  const result = await runWithTimeout(thread, prompt, {}, CODEX_TEXT_TIMEOUT_MS);
  return {
    raw: {
      ...codexTrace(thread, result),
      finalResponse: result.finalResponse
    },
    text: String(result.finalResponse || "").trim()
  };
}

function imageExtension(mimeType = "") {
  const normalized = String(mimeType).toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return ".jpg";
  if (normalized.includes("webp")) return ".webp";
  return ".png";
}

function detectImageMimeType(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  throw new Error("本地 Codex SDK 返回的文件不是有效的 PNG、JPEG 或 WEBP 图片。 ");
}

function writeImageInputs(taskDirectory, imageInputs = []) {
  return imageInputs.map((input, index) => {
    if (!Buffer.isBuffer(input.buffer) || !input.buffer.length) throw new Error("发送给本地 Codex SDK 的参考图片为空。 ");
    if (input.buffer.length > MAX_CODEX_IMAGE_BYTES) throw new Error("发送给本地 Codex SDK 的单张参考图片超过 32MB。 ");
    const filePath = path.join(taskDirectory, `input-${String(index + 1).padStart(2, "0")}${imageExtension(input.mimeType)}`);
    fs.writeFileSync(filePath, input.buffer);
    return {
      path: filePath,
      role: String(input.role || `参考图片 ${index + 1}`),
      sourceName: String(input.name || path.basename(filePath))
    };
  });
}

export function codexImageProgressFromEvent(event = {}) {
  if (event.type === "error" && isCodexReconnectNotice(event.message)) {
    const attempt = String(event.message).match(/(\d+\s*\/\s*\d+)/)?.[1]?.replace(/\s+/g, "") || "";
    return {
      name: "codex_connection_retrying",
      message: `Codex 图片连接短暂中断，正在自动恢复${attempt ? `（${attempt}）` : ""}。`,
      buttonLabel: "Codex 连接恢复中"
    };
  }
  if (event.type === "thread.started") {
    return {
      name: "codex_thread_started",
      message: "Codex 已接收图片任务。",
      buttonLabel: "Codex 已接收任务"
    };
  }
  if (event.type === "turn.started") {
    return {
      name: "codex_turn_started",
      message: "Codex 正在理解最终提示词和参考图片。",
      buttonLabel: "Codex 正在分析"
    };
  }
  const item = event.item || {};
  if (event.type === "item.started" && item.type === "mcp_tool_call") {
    return {
      name: "codex_image_tool_started",
      message: "Codex 已调用图片生成工具，正在等待图片返回。",
      buttonLabel: "图片工具生成中"
    };
  }
  if (event.type === "item.completed" && item.type === "mcp_tool_call") {
    return {
      name: item.status === "failed" ? "codex_image_tool_failed" : "codex_image_tool_completed",
      message: item.status === "failed"
        ? "图片生成工具返回失败，Codex 正在处理错误。"
        : "图片生成工具已返回结果，正在保存封面图片。",
      buttonLabel: item.status === "failed" ? "图片工具返回失败" : "正在保存图片"
    };
  }
  if (event.type === "item.started" && item.type === "command_execution") {
    return {
      name: "codex_image_file_started",
      message: "Codex 正在整理并保存生成的图片文件。",
      buttonLabel: "正在保存图片"
    };
  }
  if (event.type === "item.completed" && item.type === "agent_message") {
    return {
      name: "codex_response_completed",
      message: "Codex 已完成图片任务，正在校验返回文件。",
      buttonLabel: "正在校验图片"
    };
  }
  if (event.type === "turn.completed") {
    return {
      name: "codex_turn_completed",
      message: "Codex 图片任务已结束，正在读取最终图片。",
      buttonLabel: "正在读取图片"
    };
  }
  return null;
}

export async function runCodexImageTask({ workRoot, kind, prompt, imageInputs = [], size, quality, onProgress }) {
  const taskDirectory = createTaskDirectory(workRoot, `image-${kind}`);
  const attachments = writeImageInputs(taskDirectory, imageInputs);
  const outputPath = path.join(taskDirectory, "result.png");
  const attachmentGuide = attachments.length
    ? attachments.map((attachment, index) => `图片 ${index + 1}：${attachment.role}；来源名称：${attachment.sourceName}`).join("\n")
    : "没有输入参考图片，请根据文字提示从零生成。";
  const instruction = [
    "你正在为封面标题智能体执行图片任务。",
    "必须使用 Codex 内置 image_gen 图片生成工具完成；禁止使用代码、SVG、Canvas、HTML、截图或绘图库伪造图片。",
    attachments.length
      ? "下面随本轮附加的本地图片必须按角色使用。需要编辑或保留身份时，先查看附图，再调用 image_gen。"
      : "本轮没有附图，直接调用 image_gen 生成。",
    `输出目标：${outputPath.replaceAll("\\", "/")}`,
    "生成完成后，把最终位图复制到上述精确路径。不要只返回远程地址。",
    `画布尺寸：${size || "auto"}`,
    `质量要求：${quality || "high"}`,
    "图片角色说明：",
    attachmentGuide,
    "最终图片要求：",
    String(prompt || "").trim(),
    "完成后只需简短确认已保存；如果 image_gen 不可用，明确返回 IMAGE_TOOL_UNAVAILABLE，禁止制作替代占位图。"
  ].join("\n\n");
  const input = [
    { type: "text", text: instruction },
    ...attachments.map((attachment) => ({ type: "local_image", path: attachment.path }))
  ];
  const thread = startTaskThread(taskDirectory, { allowWrites: true });
  const result = await runStreamedWithTimeout(thread, input, {}, CODEX_IMAGE_TIMEOUT_MS, async (event) => {
    const progress = codexImageProgressFromEvent(event);
    if (progress) await onProgress?.(progress);
  });
  if (!fs.existsSync(outputPath)) {
    const unavailable = String(result.finalResponse || "").includes("IMAGE_TOOL_UNAVAILABLE");
    throw new Error(unavailable
      ? "当前本地 Codex SDK 没有可用的图片生成工具。"
      : "本地 Codex SDK 已结束任务，但没有把图片保存到约定位置。 ");
  }
  const buffer = fs.readFileSync(outputPath);
  if (!buffer.length || buffer.length > MAX_CODEX_IMAGE_BYTES) {
    throw new Error("本地 Codex SDK 生成的图片为空或超过 32MB。 ");
  }
  return {
    buffer,
    mimeType: detectImageMimeType(buffer),
    outputPath,
    taskDirectory,
    attachments: attachments.map(({ role, sourceName }) => ({ role, sourceName })),
    ...codexTrace(thread, result),
    finalResponse: result.finalResponse
  };
}

export function codexSdkInfo() {
  return {
    available: CODEX_RUNTIME_AVAILABLE,
    provider: "codex-sdk",
    authentication: "local-codex-login",
    imageGeneration: "built-in-image-gen",
    executableSource: CODEX_EXECUTABLE_OVERRIDE ? "packaged-unpacked" : "sdk-auto"
  };
}
