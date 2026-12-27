const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { resolveEffectiveImageRuntime } = require("./ai-provider-config.cjs");
const { generateImageWithApi } = require("./image-generation-client.cjs");

const IMAGE_TIMEOUT_MS = 15 * 60_000;
const TEXT_TIMEOUT_MS = 8 * 60_000;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

function extractFirstJsonObject(value) {
  const source = String(value || "").trim();
  try {
    return JSON.parse(source);
  } catch {}
  const start = source.indexOf("{");
  if (start < 0) throw new Error("Codex App Server 没有返回可解析的 JSON");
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
  throw new Error("Codex App Server 返回的 JSON 不完整");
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

function safeTaskName(value) {
  return String(value || "task")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "task";
}

function imageExtension(mimeType = "") {
  const normalized = String(mimeType).toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return ".jpg";
  if (normalized.includes("webp")) return ".webp";
  return ".png";
}

function detectImageMimeType(buffer) {
  if (buffer?.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer?.[0] === 0xff && buffer?.[1] === 0xd8 && buffer?.[2] === 0xff) return "image/jpeg";
  if (buffer?.subarray(0, 4).toString("ascii") === "RIFF" && buffer?.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  throw new Error("Codex App Server 返回的文件不是有效的 PNG、JPEG 或 WEBP 图片");
}

function pngDimensions(buffer) {
  if (!buffer?.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return null;
  if (buffer.length < 24) return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function requestedAspectRatio(size) {
  const match = String(size || "").match(/^(\d+)x(\d+)$/);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? width / height : null;
}

function completedImageAt(savedPath, size) {
  const sourcePath = path.resolve(String(savedPath || ""));
  if (!sourcePath || !fs.existsSync(sourcePath)) return null;
  const stat = fs.lstatSync(sourcePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > MAX_IMAGE_BYTES) return null;
  const buffer = fs.readFileSync(sourcePath);
  const mimeType = detectImageMimeType(buffer);
  const requestedRatio = requestedAspectRatio(size);
  const dimensions = mimeType === "image/png" ? pngDimensions(buffer) : null;
  if (requestedRatio) {
    if (!dimensions) return null;
    const actualRatio = dimensions.width / dimensions.height;
    if (Math.abs(actualRatio - requestedRatio) / requestedRatio > 0.01) return null;
  }
  return { sourcePath, buffer, mimeType, dimensions };
}

function mapProgress(onProgress, stage, message, details = {}) {
  if (typeof onProgress !== "function") return;
  const labels = {
    codex_turn: "Codex 正在启动",
    codex_turn_started: "Codex 正在分析",
    codex_image_generation: "Codex 正在生成图片",
    codex_command_execution: "Codex 正在保存图片",
    codex_file_change: "Codex 正在写入图片",
  };
  onProgress({
    name: stage,
    message,
    buttonLabel: labels[stage] || "Codex 正在处理",
    ...details,
  });
}

function trace(task, response) {
  return {
    provider: "codex-app-server",
    threadId: task.codexThreadId,
    turnId: response.turnId,
    modelId: response.modelId,
    modelDisplayName: response.modelDisplayName,
    reasoningEffort: response.reasoningEffort,
    serviceTier: response.serviceTier,
    usage: null,
    finalResponse: response.content,
  };
}

function createCoverCodexBridge({ codexAppServer, workRoot, openExternal, getProviderConfig, fetchImpl } = {}) {
  if (!codexAppServer) throw new Error("封面 Codex 桥接缺少宿主 Codex App Server");
  const defaultWorkRoot = path.resolve(workRoot || path.join(process.cwd(), ".cover-codex-work"));
  fs.mkdirSync(defaultWorkRoot, { recursive: true });
  let activeCount = 0;

  const resolveImageRuntime = () => {
    const config = typeof getProviderConfig === "function"
      ? getProviderConfig()
      : typeof codexAppServer.getProviderConfig === "function"
        ? codexAppServer.getProviderConfig()
        : null;
    if (!config) return { provider: "codex", configured: true };
    return resolveEffectiveImageRuntime(config);
  };

  const withActivity = async (operation) => {
    activeCount += 1;
    try {
      return await operation();
    } finally {
      activeCount = Math.max(0, activeCount - 1);
    }
  };

  const requireReady = async () => {
    const status = await codexAppServer.getStatus({ refresh: true });
    if (!status.canRun) throw new Error(status.message || "Codex App Server 尚未连接");
    return status;
  };

  const createTextTask = async ({ name, structured }) => {
    await requireReady();
    return codexAppServer.createStructuredTask({
      cwd: defaultWorkRoot,
      serviceName: structured ? "cover-structured-text" : "cover-free-text",
      taskLabel: structured ? `封面结构化任务 ${name}` : `封面文字任务 ${name}`,
      ephemeral: true,
      sandboxMode: "read-only",
      runtimeWorkspaceRoots: [defaultWorkRoot],
      writableRoots: [],
      networkAccess: false,
      developerInstructions: [
        "你是自媒体创作助手内的封面标题工作区。",
        "只使用本轮消息提供的封面任务上下文，不读取其他项目，不联网，不创建或修改文件。",
        structured
          ? "最终只返回符合调用方 JSON Schema 的纯 JSON 对象，不要输出 Markdown 或解释。"
          : "直接返回调用方要求的最终文字，不要添加无关说明。",
      ].join("\n"),
    });
  };

  return {
    getStatus(options = {}) {
      return codexAppServer.getStatus({ refresh: Boolean(options.refresh) });
    },

    async startLogin() {
      const login = await codexAppServer.beginChatGptLogin();
      if (login?.authUrl && typeof openExternal === "function") await openExternal(login.authUrl);
      return { ...login, status: codexAppServer.publicStatus() };
    },

    hasActivity() {
      return activeCount > 0;
    },

    runStructuredTask({ name = "structured", schema, messages = [], maxTokens, onProgress } = {}) {
      return withActivity(async () => {
        const task = await createTextTask({ name, structured: true });
        const response = await task.runTurn({
          input: renderMessages(messages),
          outputSchema: schema,
          timeoutMs: TEXT_TIMEOUT_MS,
          onProgress: (stage, message, details) => mapProgress(onProgress, stage, message, details),
        });
        return {
          parsed: extractFirstJsonObject(response.content),
          raw: { ...trace(task, response), maxTokensRequested: Number(maxTokens) || null },
        };
      });
    },

    runTextTask({ name = "text", messages = [], maxTokens, onProgress } = {}) {
      return withActivity(async () => {
        const task = await createTextTask({ name, structured: false });
        const response = await task.runTurn({
          input: renderMessages(messages),
          timeoutMs: TEXT_TIMEOUT_MS,
          onProgress: (stage, message, details) => mapProgress(onProgress, stage, message, details),
        });
        return {
          text: String(response.content || "").trim(),
          raw: { ...trace(task, response), maxTokensRequested: Number(maxTokens) || null },
        };
      });
    },

    async runImageTask(options = {}) {
      // Each workflow owns its attempts; retries never block other workflows.
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          return await this.runImageAttempt(options);
        } catch (error) {
          if (!error.retryable || attempt === 3) throw error;
          await withActivity(async () => {
            mapProgress(options.onProgress, "codex_image_retry", `图片服务本次未成功，正在等待第 ${attempt + 1}/3 次尝试。`, { attempt, error: error.message });
            await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
          });
        }
      }
    },

    runImageAttempt({ workRoot: requestedWorkRoot, kind = "cover", prompt, imageInputs = [], size, quality, onProgress } = {}) {
      return withActivity(async () => {
        const imageRuntime = resolveImageRuntime();
        if (imageRuntime.provider !== "codex") {
          if (!imageRuntime.configured) {
            const error = new Error(imageRuntime.missingReason || "生图 API 尚未配置，请打开“智能助手连接”填写 API Key。");
            error.retryable = false;
            throw error;
          }
          const root = path.resolve(requestedWorkRoot || defaultWorkRoot);
          fs.mkdirSync(root, { recursive: true });
          const taskDirectory = path.join(root, `${safeTaskName(kind)}-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`);
          fs.mkdirSync(taskDirectory, { recursive: false });
          imageInputs.forEach((input, index) => {
            if (!Buffer.isBuffer(input?.buffer) || !input.buffer.length) throw new Error("发送给生图 API 的参考图片为空");
            if (input.buffer.length > MAX_IMAGE_BYTES) throw new Error("发送给生图 API 的单张参考图片超过 32MB");
            const target = path.join(taskDirectory, `input-${String(index + 1).padStart(2, "0")}${imageExtension(input.mimeType)}`);
            fs.writeFileSync(target, input.buffer, { flag: "wx" });
          });
          const generated = await generateImageWithApi({
            provider: imageRuntime.provider,
            baseUrl: imageRuntime.baseUrl,
            apiKey: imageRuntime.apiKey,
            model: imageRuntime.model,
            prompt: String(prompt || "").trim(),
            imageInputs,
            size: size && size !== "auto" ? size : "",
            area: imageRuntime.area || "4K",
            timeoutMs: imageRuntime.timeoutMs,
            fetchImpl,
            onProgress: (stage, message, details) => mapProgress(onProgress, stage, message, details),
          });
          const outputPath = path.join(taskDirectory, `result${imageExtension(generated.mimeType)}`);
          fs.writeFileSync(outputPath, generated.buffer);
          return {
            buffer: generated.buffer,
            mimeType: generated.mimeType,
            outputPath,
            threadId: null,
            usage: null,
            finalResponse: generated.revisedPrompt || `已由 ${generated.model} 生成并通过格式校验。`,
            provider: generated.provider,
            model: generated.model,
            quality: "high",
          };
        }
        await requireReady();
        const root = path.resolve(requestedWorkRoot || defaultWorkRoot);
        fs.mkdirSync(root, { recursive: true });
        const taskDirectory = path.join(root, `${safeTaskName(kind)}-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`);
        fs.mkdirSync(taskDirectory, { recursive: false });
        const attachments = imageInputs.map((input, index) => {
          if (!Buffer.isBuffer(input?.buffer) || !input.buffer.length) throw new Error("发送给 Codex App Server 的参考图片为空");
          if (input.buffer.length > MAX_IMAGE_BYTES) throw new Error("发送给 Codex App Server 的单张参考图片超过 32MB");
          const target = path.join(taskDirectory, `input-${String(index + 1).padStart(2, "0")}${imageExtension(input.mimeType)}`);
          fs.writeFileSync(target, input.buffer, { flag: "wx" });
          return {
            path: target,
            role: String(input.role || `参考图片 ${index + 1}`),
            name: String(input.name || path.basename(target)),
            referenceId: String(input.referenceId || ""),
            note: String(input.note || ""),
          };
        });
        const intendedOutputPath = path.join(taskDirectory, "result.png");
        const attachmentGuide = attachments.length
          ? attachments.map((attachment, index) => `图片 ${index + 1}：${attachment.role}；来源名称：${attachment.name}${attachment.referenceId ? `；画布编号：${attachment.referenceId}` : ""}${attachment.note ? `\n这张图片的用途说明：${attachment.note}` : ""}`).join("\n")
          : "本轮没有参考图片，请从零生成。";
        const instruction = [
          "你正在为自媒体创作助手执行封面图片任务。",
          "必须调用 $imagegen 图片生成能力完成；禁止使用代码、SVG、Canvas、HTML、截图或绘图库伪造图片。",
          attachments.length
            ? "先查看本轮附带的本地图片，并严格按各自角色用于风格参考、人物身份保持或二次修改。"
            : "本轮没有附图，直接按文字提示生成。",
          `期望输出文件：${intendedOutputPath.replaceAll("\\", "/")}`,
          "画质固定为 high，不得降级。",
          `画布尺寸：${String(size || "auto")}`,
          "图片角色说明：",
          attachmentGuide,
          "最终图片要求：",
          String(prompt || "").trim(),
          "完成后简短确认；如果图片生成能力不可用，明确返回 IMAGE_TOOL_UNAVAILABLE，禁止制作占位图。",
        ].join("\n\n");
        const task = await codexAppServer.createStructuredTask({
          cwd: taskDirectory,
          serviceName: "cover-image-generation",
          taskLabel: "封面图片生成",
          ephemeral: true,
          sandboxMode: "workspace-write",
          runtimeWorkspaceRoots: [taskDirectory],
          writableRoots: [taskDirectory],
          networkAccess: true,
          developerInstructions: [
            "你只负责当前一个封面图片任务。",
            "只能读取本轮附带图片，只能在当前任务目录写入最终图片。",
            "必须使用 $imagegen；不得用程序绘图替代。",
          ].join("\n"),
        });
        let activeTurnId = "";
        let imageFailure = null;
        let resolveCompletedImage;
        const completedImagePromise = new Promise((resolve) => { resolveCompletedImage = resolve; });
        const turnPromise = task.runTurn({
          inputItems: [
            { type: "text", text: instruction },
            ...attachments.map((attachment) => ({ type: "localImage", path: attachment.path })),
          ],
          sandboxMode: "workspace-write",
          runtimeWorkspaceRoots: [taskDirectory],
          writableRoots: [taskDirectory],
          networkAccess: true,
          timeoutMs: IMAGE_TIMEOUT_MS,
          onProgress: (stage, message, details = {}) => {
            mapProgress(onProgress, stage, message, details);
            if (stage === "codex_turn_started") activeTurnId = String(details.turnId || "");
            if (stage === "codex_image_generation" && details.item?.status === "failed") imageFailure = details.item;
            if (stage !== "codex_image_generation" || details.item?.status !== "completed") return;
            try {
              const image = completedImageAt(details.item.savedPath, size);
              if (image) resolveCompletedImage({ image, turnId: activeTurnId });
            } catch {
              // Keep waiting for the normal Turn result when this event points
              // to an invalid or wrong-aspect-ratio intermediate image.
            }
          },
        }).then(
          (response) => ({ type: "turn", response }),
          (error) => ({ type: "error", error }),
        );
        const outcome = await Promise.race([
          turnPromise,
          completedImagePromise.then((value) => ({ type: "image", ...value })),
        ]);
        if (outcome.type === "image") {
          const outputPath = path.join(taskDirectory, `result${imageExtension(outcome.image.mimeType)}`);
          if (path.resolve(outcome.image.sourcePath) !== path.resolve(outputPath)) {
            fs.copyFileSync(outcome.image.sourcePath, outputPath);
          }
          if (outcome.turnId && typeof codexAppServer.interruptTurn === "function") {
            await codexAppServer.interruptTurn(task.codexThreadId, outcome.turnId).catch(() => {});
          }
          return {
            buffer: outcome.image.buffer,
            mimeType: outcome.image.mimeType,
            outputPath,
            threadId: task.codexThreadId,
            usage: null,
            finalResponse: "图片文件已生成并通过格式、大小和画布比例校验。",
            provider: "codex-app-server",
            quality: "high",
          };
        }
        if (outcome.type === "error") throw outcome.error;
        const response = outcome.response;
        const generated = [...(response.generatedImages || [])].reverse().find((image) => {
          try {
            const stat = fs.lstatSync(image.savedPath);
            return stat.isFile() && !stat.isSymbolicLink();
          } catch {
            return false;
          }
        });
        const sourcePath = generated?.savedPath || (fs.existsSync(intendedOutputPath) ? intendedOutputPath : "");
        if (!sourcePath) {
          const unavailable = response.content.includes("IMAGE_TOOL_UNAVAILABLE");
          const error = new Error(imageFailure
            ? `图片生成服务执行失败：${imageFailure.error || "未返回图片，请稍后重试"}`
            : unavailable ? "本次任务未能使用图片生成工具" : "Codex App Server 已结束图片任务，但没有返回生成图片文件");
          error.retryable = Boolean(imageFailure || unavailable) && !/policy|moderation|safety|违规|审核|quota|billing|insufficient/i.test(String(imageFailure?.error || response.content));
          error.threadId = task.codexThreadId;
          fs.writeFileSync(path.join(taskDirectory, "failure.json"), JSON.stringify({ message: error.message, imageFailure, finalResponse: response.content, threadId: task.codexThreadId }, null, 2));
          throw error;
        }
        const buffer = fs.readFileSync(sourcePath);
        if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) throw new Error("Codex 生成图片为空或超过 32MB");
        const mimeType = detectImageMimeType(buffer);
        const outputPath = path.join(taskDirectory, `result${imageExtension(mimeType)}`);
        if (path.resolve(sourcePath) !== path.resolve(outputPath)) fs.copyFileSync(sourcePath, outputPath);
        return {
          buffer,
          mimeType,
          outputPath,
          threadId: task.codexThreadId,
          usage: null,
          finalResponse: response.content,
          provider: "codex-app-server",
          quality: "high",
        };
      });
    },
  };
}

module.exports = { createCoverCodexBridge, detectImageMimeType, extractFirstJsonObject };
