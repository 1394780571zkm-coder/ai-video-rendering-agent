const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const {
  buildCodexLaunchOptions,
  buildImageToolDeveloperNotice,
  createDefaultProviderConfig,
  normalizeProviderConfig,
} = require("./ai-provider-config.cjs");
const { MagpieReverseProxyServer } = require("./magpie-proxy-gateway.cjs");
const { AntigravityAcpServer } = require("./antigravity-acp-server.cjs");

const CODEX_PACKAGE_VERSION = require("@openai/codex/package.json").version;
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const DEFAULT_TURN_TIMEOUT_MS = 45 * 60_000;
const DEFAULT_TURN_RECONCILE_INTERVAL_MS = 5_000;
const DEFAULT_COMMAND_ARGS = Object.freeze(["--search", "app-server", "--listen", "stdio://"]);
const CUSTOM_PROVIDER_COMMAND_ARGS = Object.freeze(["app-server", "--listen", "stdio://"]);
const MODEL_CATALOG_TTL_MS = 60_000;

function normalizePermissionProfile(value) {
  const normalized = String(value || "").trim();
  if (!normalized) return "";
  if (!/^:?[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(normalized)) {
    throw new Error(`Codex permissions profile 名称无效：${normalized}`);
  }
  return normalized;
}

const TARGETS = Object.freeze({
  "win32-x64": {
    packageName: "@openai/codex-win32-x64",
    triple: "x86_64-pc-windows-msvc",
    executable: "codex.exe",
  },
  "win32-arm64": {
    packageName: "@openai/codex-win32-arm64",
    triple: "aarch64-pc-windows-msvc",
    executable: "codex.exe",
  },
  "darwin-x64": {
    packageName: "@openai/codex-darwin-x64",
    triple: "x86_64-apple-darwin",
    executable: "codex",
  },
  "darwin-arm64": {
    packageName: "@openai/codex-darwin-arm64",
    triple: "aarch64-apple-darwin",
    executable: "codex",
  },
  "linux-x64": {
    packageName: "@openai/codex-linux-x64",
    triple: "x86_64-unknown-linux-musl",
    executable: "codex",
  },
  "linux-arm64": {
    packageName: "@openai/codex-linux-arm64",
    triple: "aarch64-unknown-linux-musl",
    executable: "codex",
  },
});

function resolveCodexExecutable(platform = process.platform, arch = process.arch) {
  const target = TARGETS[`${platform}-${arch}`];
  if (!target) throw new Error(`当前平台无法运行项目内置 Codex：${platform}-${arch}`);
  let packageJsonPath;
  try {
    packageJsonPath = require.resolve(`${target.packageName}/package.json`);
  } catch {
    throw new Error(`Codex 原生运行时未安装完整：缺少 ${target.packageName}`);
  }
  const executablePath = path.join(
    path.dirname(packageJsonPath),
    "vendor",
    target.triple,
    "bin",
    target.executable,
  );
  if (!fs.existsSync(executablePath)) throw new Error(`找不到 Codex 原生程序：${executablePath}`);
  return executablePath;
}

function turnKey(threadId, turnId) {
  return `${threadId}:${turnId}`;
}

function normalizedTurnStatus(turn) {
  const raw = turn?.status;
  const value = raw && typeof raw === "object" ? raw.type || raw.status || raw.state : raw;
  return String(value || turn?.state || "").trim().toLowerCase().replaceAll("_", "");
}

function isSettledTurn(turn) {
  const status = normalizedTurnStatus(turn);
  return Boolean(status) && !["inprogress", "running", "pending", "queued", "starting"].includes(status);
}

function accountLabel(account) {
  if (!account) return "";
  if (account.type === "chatgpt") return account.email ? `ChatGPT · ${account.email}` : "ChatGPT";
  if (account.type === "apiKey") return "OpenAI API Key";
  return String(account.type || "OpenAI");
}

function isCrossProviderStaleModel(llmProvider, requested) {
  const id = String(requested || "").trim();
  if (!id) return false;
  if (llmProvider === "antigravity") {
    return /^(gpt-|o\d|codex|chatgpt|minimax-|magpie-auto|mp_\d+\/|ark-code-|doubao-|kimi-|glm-)/i.test(id);
  }
  if (llmProvider === "magpie") {
    return /^(gpt-|o\d|codex|chatgpt|minimax-|gemini-4-)/i.test(id);
  }
  if (llmProvider === "minimax") {
    return /^(gpt-|o\d|codex|chatgpt|magpie-auto|mp_\d+\/|gemini-4-)/i.test(id);
  }
  if (llmProvider && llmProvider !== "codex") {
    return /^(gpt-|o\d|codex|chatgpt|minimax-|magpie-auto|mp_\d+\/|gemini-4-)/i.test(id);
  }
  return /^(minimax-|magpie-auto|mp_\d+\/|ark-code-|doubao-|kimi-|glm-|gemini-4-|gemini-helium|gemini-pro-orchestrator|claude-)/i.test(id);
}

async function resolveAvailableModel(server, modelId) {
  const requested = String(modelId || "").trim();
  const models = await server.listModels();
  if (!models.length) throw new Error("当前模型服务没有可用模型。");
  const defaultModel = models.find((model) => model.isDefault) || models[0];
  if (!requested) return defaultModel;

  const matchesRequest = (model) => model.id === requested || model.model === requested;
  const selected = models.find(matchesRequest)
    || (await server.listModels({ refresh: true })).find(matchesRequest);
  if (selected) return selected;
  const activeLlmProvider = server?.launchOptions?.llmProvider || "codex";
  if (isCrossProviderStaleModel(activeLlmProvider, requested)) {
    return defaultModel;
  }
  throw new Error(`重新读取 Codex 模型列表后，仍未找到所选模型：${requested}`);
}

function normalizeSandboxMode(value = "read-only") {
  const normalized = String(value || "read-only").trim().toLowerCase().replaceAll("_", "-");
  if (normalized === "readonly" || normalized === "read-only") return "read-only";
  if (normalized === "workspacewrite" || normalized === "workspace-write") return "workspace-write";
  if (normalized === "dangerfullaccess" || normalized === "danger-full-access" || normalized === "full-access") {
    return "danger-full-access";
  }
  throw new Error(`不支持的 Codex 沙箱模式：${value}`);
}

function normalizeAbsoluteRoots(roots, fieldName) {
  if (roots === undefined || roots === null) return undefined;
  if (!Array.isArray(roots)) throw new Error(`${fieldName} 必须是绝对路径数组`);
  const result = [];
  const seen = new Set();
  for (const root of roots) {
    const candidate = String(root || "").trim();
    if (!candidate || !path.isAbsolute(candidate)) throw new Error(`${fieldName} 只能包含绝对路径：${candidate || "<空>"}`);
    const resolved = path.resolve(candidate);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(resolved);
  }
  return result;
}

function sandboxPolicyFor({ sandboxMode, networkAccess, writableRoots }) {
  const mode = normalizeSandboxMode(sandboxMode);
  if (mode === "workspace-write") {
    return {
      type: "workspaceWrite",
      writableRoots: normalizeAbsoluteRoots(writableRoots, "writableRoots") || [],
      networkAccess: Boolean(networkAccess),
    };
  }
  if (mode === "danger-full-access") return { type: "dangerFullAccess" };
  return { type: "readOnly", networkAccess: Boolean(networkAccess) };
}

function boundedText(value, limit = 240) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function publicProgressItem(item = {}) {
  const publicItem = {
    id: String(item.id || ""),
    type: String(item.type || ""),
    status: String(item.status || ""),
  };
  if (item.type === "webSearch") publicItem.query = boundedText(item.query);
  if (item.type === "imageGeneration") {
    publicItem.error = boundedText(typeof item.error === "object" ? item.error?.message : item.error, 1000);
    publicItem.savedPath = item.savedPath ? String(item.savedPath) : "";
    publicItem.transparentBackground = item.transparentBackground ?? null;
  }
  if (item.type === "commandExecution") {
    publicItem.exitCode = Number.isInteger(item.exitCode) ? item.exitCode : null;
    publicItem.durationMs = Number.isFinite(item.durationMs) ? item.durationMs : null;
  }
  if (item.type === "fileChange") {
    publicItem.changes = (Array.isArray(item.changes) ? item.changes : []).slice(0, 50).map((change) => ({
      path: String(change?.path || ""),
      kind: String(change?.kind || ""),
    }));
  }
  return publicItem;
}

function normalizeTurnInput(input, inputItems) {
  if (inputItems !== undefined && !Array.isArray(inputItems)) {
    throw new Error("Codex Turn 的 inputItems 必须是数组");
  }
  const source = Array.isArray(inputItems) && inputItems.length
    ? inputItems
    : [{ type: "text", text: String(input ?? "") }];
  return source.map((item, index) => {
    const type = String(item?.type || "").trim();
    if (type === "text") {
      return {
        type: "text",
        text: String(item?.text ?? ""),
        text_elements: Array.isArray(item?.text_elements) ? item.text_elements : [],
      };
    }
    if (type === "localImage" || type === "local_image") {
      const candidate = String(item?.path || "").trim();
      if (!candidate || !path.isAbsolute(candidate)) {
        throw new Error(`Codex Turn 第 ${index + 1} 个本地图片必须使用绝对路径`);
      }
      const resolved = path.resolve(candidate);
      const stat = fs.lstatSync(resolved);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error(`Codex Turn 第 ${index + 1} 个本地图片不是安全的普通文件`);
      }
      return { type: "localImage", path: resolved };
    }
    throw new Error(`Codex Turn 不支持 inputItems[${index}] 类型：${type || "<空>"}`);
  });
}

function isImageMcpToolCall(item = {}) {
  const type = String(item?.type || "");
  if (type !== "mcpToolCall" && type !== "mcp_tool_call") return false;
  const server = String(item?.server || item?.serverName || "").toLowerCase();
  const tool = String(item?.tool || item?.toolName || item?.name || "").toLowerCase();
  return server === "minimax_image" || tool === "generate_image" || tool === "edit_image";
}

function extractMcpImagePayload(item = {}) {
  if (!isImageMcpToolCall(item)) return null;
  const result = item?.result || item?.output || null;
  let parsed = result?.structuredContent && typeof result.structuredContent === "object"
    ? result.structuredContent
    : null;
  if (!parsed) {
    const firstText = Array.isArray(result?.content)
      ? result.content.find((entry) => typeof entry?.text === "string")?.text
      : typeof result === "string" ? result : "";
    if (firstText) {
      try {
        parsed = JSON.parse(firstText);
      } catch {
        parsed = null;
      }
    }
  }
  const savedPath = String(parsed?.savedPath || item?.arguments?.output_path || "").trim();
  const errorText = String(parsed?.error || item?.error?.message || item?.error || "").trim();
  return {
    id: String(item.id || ""),
    type: "imageGeneration",
    status: item.status === "failed" || result?.isError || parsed?.ok === false ? "failed" : String(item.status || ""),
    savedPath: savedPath && path.isAbsolute(savedPath) ? path.resolve(savedPath) : "",
    transparentBackground: null,
    error: errorText,
  };
}

function publicGeneratedImage(item = {}) {
  if (isImageMcpToolCall(item)) {
    const extracted = extractMcpImagePayload(item);
    if (!extracted?.savedPath) return null;
    return {
      id: extracted.id,
      type: "imageGeneration",
      status: extracted.status,
      savedPath: extracted.savedPath,
      transparentBackground: null,
    };
  }
  const savedPath = String(item?.savedPath || "").trim();
  if (!savedPath || !path.isAbsolute(savedPath)) return null;
  return {
    id: String(item.id || ""),
    type: "imageGeneration",
    status: String(item.status || ""),
    savedPath: path.resolve(savedPath),
    transparentBackground: item.transparentBackground ?? null,
  };
}

class CodexAppServer extends EventEmitter {
  constructor(options = {}) {
    super();
    this.executablePath = options.executablePath || null;
    this.baseConfigOverrides = Array.isArray(options.configOverrides)
      ? options.configOverrides.map((entry) => String(entry || "").trim()).filter(Boolean)
      : [];
    if (this.baseConfigOverrides.some((entry) => /[\r\n\0]/u.test(entry))) {
      throw new Error("Codex config override 不能包含换行或 NUL");
    }
    this.baseSpawnEnv = options.spawnEnv && typeof options.spawnEnv === "object"
      ? Object.fromEntries(Object.entries(options.spawnEnv).map(([key, value]) => [String(key), String(value)]))
      : {};
    this.explicitCommandArgs = Array.isArray(options.commandArgs) ? [...options.commandArgs] : null;
    this.providerConfigFilePath = String(options.providerConfigFilePath || "").trim();
    this.providerConfig = options.providerConfig
      ? normalizeProviderConfig(options.providerConfig)
      : createDefaultProviderConfig();
    this.magpieProxyServer = null;
    this.magpieProxyFetchImpl = options.magpieFetchImpl || globalThis.fetch;
    this.antigravityBackend = null;
    this.antigravityOptions = options.antigravityOptions || {};
    this.launchOptions = this.computeLaunchOptions(this.providerConfig);
    this.syncLaunchSettings();
    this.spawnImpl = options.spawnImpl || spawn;
    this.requestTimeoutMs = options.requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
    this.turnTimeoutMs = options.turnTimeoutMs || DEFAULT_TURN_TIMEOUT_MS;
    this.turnReconcileIntervalMs = options.turnReconcileIntervalMs || DEFAULT_TURN_RECONCILE_INTERVAL_MS;
    this.clientInfo = options.clientInfo || {
      name: "ai-video-desktop-workbench",
      title: "AI 视频桌面工作台",
      version: "1.0.0",
    };

    this.child = null;
    this.childStartedAt = "";
    this.childExecutablePath = "";
    this.stdoutBuffer = "";
    this.lastStderr = "";
    this.nextRequestId = 1;
    this.pendingRequests = new Map();
    this.completedTurns = new Map();
    this.turnWaiters = new Map();
    this.turnOutputs = new Map();
    this.turnProgressCallbacks = new Map();
    this.protocolReady = false;
    this.startPromise = null;
    this.disposing = false;
    this.account = null;
    this.modelCatalog = null;
    this.modelCatalogPromise = null;
    this.requiresOpenaiAuth = true;
    this.notificationCount = 0;
    this.lastNotificationAt = "";
    this.lastNotificationMethod = "";
    this.status = {
      phase: "stopped",
      canRun: false,
      accountLabel: "",
      message: "Codex App Server 尚未启动",
      version: CODEX_PACKAGE_VERSION,
      ...this.providerStatusFields(),
    };
  }

  computeLaunchOptions(providerConfig, extra = {}) {
    return buildCodexLaunchOptions(providerConfig, {
      ...(this.providerConfigFilePath ? { configFilePath: this.providerConfigFilePath } : {}),
      ...(this.magpieProxyServer?.port
        ? {
          magpieProxyBaseUrl: this.magpieProxyServer.baseUrl(),
          magpieProxyToken: this.magpieProxyServer.authToken,
        }
        : {}),
      ...extra,
    });
  }

  async ensureMagpieProxy() {
    if (!this.launchOptions.needsLocalMagpieProxy) {
      await this.stopMagpieProxy();
      return;
    }
    if (!this.magpieProxyServer) {
      this.magpieProxyServer = new MagpieReverseProxyServer({
        magpieConfig: this.providerConfig.magpie,
        fetchImpl: this.magpieProxyFetchImpl,
        onLog: (line) => this.emit("log", `${line}\n`),
      });
    } else {
      this.magpieProxyServer.updateConfig(this.providerConfig.magpie);
    }
    const baseUrl = await this.magpieProxyServer.start();
    this.launchOptions = this.computeLaunchOptions(this.providerConfig, {
      magpieProxyBaseUrl: baseUrl,
      magpieProxyToken: this.magpieProxyServer.authToken,
    });
    this.syncLaunchSettings();
  }

  async stopMagpieProxy() {
    const srv = this.magpieProxyServer;
    this.magpieProxyServer = null;
    if (srv) {
      await srv.close().catch(() => {});
    }
  }

  syncLaunchSettings() {
    this.configOverrides = [
      ...this.launchOptions.configOverrides,
      ...this.baseConfigOverrides,
    ];
    this.spawnEnv = {
      ...this.launchOptions.spawnEnv,
      ...this.baseSpawnEnv,
    };
    if (this.explicitCommandArgs) {
      this.commandArgs = [...this.explicitCommandArgs];
    } else {
      const baseArgs = this.launchOptions.useSearchFlag ? DEFAULT_COMMAND_ARGS : CUSTOM_PROVIDER_COMMAND_ARGS;
      this.commandArgs = [
        ...this.configOverrides.flatMap((entry) => ["-c", entry]),
        ...baseArgs,
      ];
    }
  }

  providerStatusFields() {
    return {
      llmProvider: this.launchOptions.llmProvider,
      providerId: this.launchOptions.providerId,
      providerLabel: this.launchOptions.providerLabel,
      imageProvider: this.launchOptions.imageRuntime.provider,
      imageProviderLabel: this.launchOptions.imageRuntime.label,
      imageConfigured: this.launchOptions.imageRuntime.configured,
    };
  }

  getProviderConfig() {
    return normalizeProviderConfig(this.providerConfig);
  }

  getLaunchOptions() {
    return this.launchOptions;
  }

  isAntigravityProvider() {
    return this.launchOptions.llmProvider === "antigravity";
  }

  ensureAntigravityBackend() {
    if (this.antigravityBackend) return this.antigravityBackend;
    const backend = new AntigravityAcpServer({
      executablePath: this.providerConfig?.antigravity?.cliPath || this.antigravityOptions.executablePath || "",
      launchOptions: this.launchOptions,
      providerConfig: this.providerConfig,
      providerConfigFilePath: this.providerConfigFilePath,
      spawnEnv: this.spawnEnv,
      clientInfo: this.clientInfo,
      requestTimeoutMs: this.requestTimeoutMs,
      turnTimeoutMs: this.turnTimeoutMs,
      ...(this.antigravityOptions.spawnImpl ? { spawnImpl: this.antigravityOptions.spawnImpl } : {}),
      ...(this.antigravityOptions.execFileImpl ? { execFileImpl: this.antigravityOptions.execFileImpl } : {}),
      ...(this.antigravityOptions.detectImpl ? { detectImpl: this.antigravityOptions.detectImpl } : {}),
    });
    backend.on("status", (status) => {
      if (this.antigravityBackend !== backend) return;
      this.status = { ...status };
      this.emit("status", this.publicStatus());
    });
    backend.on("log", (chunk) => {
      if (this.antigravityBackend === backend) this.emit("log", chunk);
    });
    backend.on("notification", (event) => {
      if (this.antigravityBackend === backend) this.emit("notification", event);
    });
    backend.on("protocol-error", (error) => {
      if (this.antigravityBackend === backend) this.emit("protocol-error", error);
    });
    this.antigravityBackend = backend;
    return backend;
  }

  disposeAntigravityBackend() {
    const backend = this.antigravityBackend;
    this.antigravityBackend = null;
    if (backend) {
      backend.removeAllListeners();
      backend.dispose();
    }
  }

  async reconfigure(providerConfig, { restart = true } = {}) {
    // Let the previous handshake settle before replacing its child process.
    if (this.startPromise) await this.startPromise.catch(() => {});
    this.disposeAntigravityBackend();
    this.providerConfig = normalizeProviderConfig(providerConfig || createDefaultProviderConfig());
    this.launchOptions = this.computeLaunchOptions(this.providerConfig);
    this.syncLaunchSettings();
    this.modelCatalog = null;
    this.modelCatalogPromise = null;
    this.account = null;
    if (this.child || this.protocolReady) {
      this.disposing = true;
      this.protocolReady = false;
      this.terminateChild();
      this.pendingRequests.clear();
      this.completedTurns.clear();
      this.turnWaiters.clear();
      this.turnOutputs.clear();
      this.turnProgressCallbacks.clear();
      this.disposing = false;
    }
    if (this.launchOptions.readyError) {
      await this.stopMagpieProxy();
      this.setStatus({
        phase: "config_required",
        canRun: false,
        accountLabel: this.launchOptions.accountDisplay || "",
        accountType: this.launchOptions.llmProvider,
        planType: "",
        message: this.launchOptions.readyError,
      });
      return this.publicStatus();
    }
    if (!this.launchOptions.needsLocalMagpieProxy) {
      await this.stopMagpieProxy();
    }
    if (restart) {
      try {
        await this.ensureStarted();
        await this.refreshAccount();
      } catch {}
    } else {
      this.setStatus({
        phase: "stopped",
        canRun: false,
        accountLabel: this.launchOptions.accountDisplay || "",
        message: "已更新 AI 模型配置，等待重新连接",
      });
    }
    return this.publicStatus();
  }

  publicStatus() {
    return { ...this.status };
  }

  runtimeStatus() {
    if (this.isAntigravityProvider()) {
      return this.antigravityBackend
        ? this.antigravityBackend.runtimeStatus()
        : {
          serverPid: null,
          serverStartedAt: "",
          serverExecutablePath: "",
          processAlive: false,
          protocolReady: false,
          pendingRequestCount: 0,
          activeTurnCount: 0,
          notificationCount: 0,
          lastNotificationAt: "",
          lastNotificationMethod: "",
        };
    }
    return {
      serverPid: this.child?.pid || null,
      serverStartedAt: this.childStartedAt,
      serverExecutablePath: this.childExecutablePath,
      processAlive: Boolean(this.child && this.child.exitCode === null && !this.child.killed),
      protocolReady: this.protocolReady,
      pendingRequestCount: this.pendingRequests.size,
      activeTurnCount: this.turnWaiters.size,
      notificationCount: this.notificationCount,
      lastNotificationAt: this.lastNotificationAt,
      lastNotificationMethod: this.lastNotificationMethod,
    };
  }

  setStatus(patch) {
    this.status = {
      ...this.status,
      ...this.providerStatusFields(),
      ...patch,
      version: CODEX_PACKAGE_VERSION,
    };
    this.emit("status", this.publicStatus());
  }

  async ensureStarted() {
    if (this.isAntigravityProvider()) {
      await this.stopMagpieProxy();
      return this.ensureAntigravityBackend().ensureStarted();
    }
    if (this.launchOptions.readyError) {
      this.setStatus({
        phase: "config_required",
        canRun: false,
        accountLabel: this.launchOptions.accountDisplay || "",
        accountType: this.launchOptions.llmProvider,
        planType: "",
        message: this.launchOptions.readyError,
      });
      throw new Error(this.launchOptions.readyError);
    }
    // initialize can finish before account/read. All callers need the account verdict.
    if (this.startPromise) return this.startPromise;
    if (this.protocolReady && this.child && this.child.exitCode === null && !this.child.killed) return;
    this.startPromise = this.startWithRecovery().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async startWithRecovery() {
    try {
      await this.start();
    } catch (error) {
      if (this.disposing || !["ERR_CODEX_REQUEST_TIMEOUT", "ERR_CODEX_PROCESS_EXITED"].includes(error.code)) throw error;
      this.setStatus({ phase: "starting", canRun: false, message: "助手连接中断，正在重新连接……" });
      await this.start();
    }
  }

  async start() {
    this.disposing = false;
    this.stdoutBuffer = "";
    this.lastStderr = "";
    this.setStatus({ phase: "starting", canRun: false, message: "正在启动 Codex App Server……" });
    await this.ensureMagpieProxy();
    const executablePath = this.executablePath || resolveCodexExecutable();
    this.childStartedAt = new Date().toISOString();
    this.childExecutablePath = executablePath;
    const child = this.spawnImpl(executablePath, this.commandArgs, {
      cwd: path.dirname(executablePath),
      env: { ...process.env, ...this.spawnEnv },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (this.child === child) this.handleStdout(chunk);
    });
    child.stderr.on("data", (chunk) => {
      if (this.child !== child) return;
      this.lastStderr = `${this.lastStderr}${chunk}`.slice(-4_000);
      this.emit("log", String(chunk));
    });
    child.once("error", (error) => {
      if (this.child === child) this.handleProcessFailure(error);
    });
    child.once("exit", (code, signal) => {
      if (this.child !== child) return;
      const detail = signal ? `信号 ${signal}` : `退出码 ${code}`;
      const error = new Error(`Codex App Server 已退出（${detail}）`);
      error.code = "ERR_CODEX_PROCESS_EXITED";
      this.handleProcessFailure(error);
    });

    try {
      await this.sendRequest("initialize", {
        clientInfo: this.clientInfo,
        capabilities: { experimentalApi: true, requestAttestation: false },
      }, 30_000);
      this.sendNotification("initialized", {});
      this.protocolReady = true;
      await this.refreshAccount();
    } catch (error) {
      this.protocolReady = false;
      this.setStatus({
        phase: "error",
        canRun: false,
        message: this.describeError(error, "Codex App Server 启动失败"),
      });
      this.terminateChild();
      throw error;
    }
  }

  describeError(error, fallback) {
    const message = String(error?.message || fallback || "未知错误").trim();
    if (this.lastStderr && /error|failed|panic/i.test(this.lastStderr)) {
      return `${message}；${this.lastStderr.trim().slice(-300)}`;
    }
    return message;
  }

  handleStdout(chunk) {
    this.stdoutBuffer += chunk;
    for (;;) {
      const newline = this.stdoutBuffer.indexOf("\n");
      if (newline < 0) break;
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (!line) continue;
      try {
        this.handleMessage(JSON.parse(line));
      } catch (error) {
        this.emit("protocol-error", new Error(`Codex App Server 返回了无效 JSONL：${error.message}`));
      }
    }
  }

  handleMessage(message) {
    if (Object.prototype.hasOwnProperty.call(message, "id") && !message.method) {
      const pending = this.pendingRequests.get(message.id);
      if (!pending) return;
      this.pendingRequests.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        const error = new Error(message.error.message || "Codex App Server 请求失败");
        error.code = message.error.code;
        error.data = message.error.data;
        pending.reject(error);
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (Object.prototype.hasOwnProperty.call(message, "id") && message.method) {
      this.writeMessage({
        id: message.id,
        error: {
          code: -32601,
          message: "AI 视频桌面工作台不允许 Codex 请求交互工具或权限提升",
        },
      });
      return;
    }

    if (!message.method) return;
    this.notificationCount += 1;
    this.lastNotificationAt = new Date().toISOString();
    this.lastNotificationMethod = message.method;
    this.captureNotification(message.method, message.params || {});
    this.emit("notification", { method: message.method, params: message.params || {} });
  }

  captureNotification(method, params) {
    this.forwardTurnProgress(method, params);

    if (method === "item/completed" && (params.item?.type === "imageGeneration" || isImageMcpToolCall(params.item))) {
      const key = turnKey(params.threadId, params.turnId);
      const output = this.turnOutputs.get(key) || { completed: new Map(), deltas: new Map(), images: new Map() };
      if (!output.images) output.images = new Map();
      const image = publicGeneratedImage(params.item);
      if (image) output.images.set(image.id || image.savedPath, image);
      this.turnOutputs.set(key, output);
      return;
    }

    if (method === "item/agentMessage/delta") {
      const key = turnKey(params.threadId, params.turnId);
      const output = this.turnOutputs.get(key) || { completed: new Map(), deltas: new Map(), images: new Map() };
      output.deltas.set(params.itemId, `${output.deltas.get(params.itemId) || ""}${params.delta || ""}`);
      this.turnOutputs.set(key, output);
      return;
    }

    if (method === "item/completed" && params.item?.type === "agentMessage") {
      const key = turnKey(params.threadId, params.turnId);
      const output = this.turnOutputs.get(key) || { completed: new Map(), deltas: new Map(), images: new Map() };
      output.completed.set(params.item.id, params.item.text || "");
      this.turnOutputs.set(key, output);
      return;
    }

    if (method === "turn/completed") {
      this.settleTurn(params.threadId, params.turn);
      return;
    }

    if (method === "account/login/completed") {
      if (!params.success) {
        this.setStatus({
          phase: "login_required",
          canRun: false,
          message: params.error || "ChatGPT 登录未完成",
        });
      } else {
        this.modelCatalog = null;
        this.refreshAccount().catch((error) => {
          this.setStatus({ phase: "error", canRun: false, message: this.describeError(error) });
        });
      }
      return;
    }

    if (method === "account/updated") {
      this.modelCatalog = null;
      this.refreshAccount().catch(() => {});
    }
  }

  settleTurn(threadId, turn) {
    if (!threadId || !turn?.id) return false;
    const key = turnKey(threadId, turn.id);
    this.completedTurns.set(key, turn);
    const waiters = this.turnWaiters.get(key) || [];
    this.turnWaiters.delete(key);
    for (const waiter of waiters) {
      clearTimeout(waiter.timer);
      clearInterval(waiter.reconcileTimer);
      waiter.resolve(turn);
    }
    return true;
  }

  async reconcileTurn(threadId, turnId) {
    const key = turnKey(threadId, turnId);
    const thread = await this.readThread(threadId, true);
    const turns = Array.isArray(thread?.turns) ? thread.turns : [];
    const turn = turns.find((entry) => String(entry?.id || "") === String(turnId || ""));
    if (!turn || !isSettledTurn(turn) || !this.turnWaiters.has(key)) return null;
    this.settleTurn(threadId, turn);
    return turn;
  }

  forwardTurnProgress(method, params = {}) {
    const progress = this.turnProgressCallbacks.get(turnKey(params.threadId, params.turnId));
    const callback = typeof progress === "function" ? progress : progress?.callback;
    if (!callback) return;
    const taskLabel = typeof progress === "function" ? "Codex 结构化任务" : progress.taskLabel;
    const item = params.item || {};
    const itemType = String(item.type || "");
    const completed = method === "item/completed";
    const stageByType = {
      webSearch: "codex_web_search",
      imageGeneration: "codex_image_generation",
      commandExecution: "codex_command_execution",
      fileChange: "codex_file_change",
    };
    const labelByType = {
      webSearch: "联网搜索",
      imageGeneration: "生成图片",
      commandExecution: "执行命令",
      fileChange: "写入文件",
    };

    try {
      if ((method === "item/started" || completed) && isImageMcpToolCall(item)) {
        const extracted = extractMcpImagePayload(item);
        const failed = extracted?.status === "failed";
        callback(
          "codex_image_generation",
          `${taskLabel}${failed ? "执行失败：" : completed ? "已完成" : "正在"}生成图片……`,
          { eventMethod: method, item: publicProgressItem(extracted || { id: item.id, type: "imageGeneration", status: item.status }) },
        );
        return;
      }
      if ((method === "item/started" || completed) && stageByType[itemType]) {
        callback(
          stageByType[itemType],
          `${taskLabel}${item.status === "failed" ? "执行失败：" : completed ? "已完成" : "正在"}${labelByType[itemType]}……`,
          { eventMethod: method, item: publicProgressItem(item) },
        );
        return;
      }
      if (method === "item/commandExecution/outputDelta") {
        callback("codex_command_execution", `${taskLabel}正在执行命令……`, {
          eventMethod: method,
          itemId: String(params.itemId || ""),
          deltaLength: String(params.delta || "").length,
        });
        return;
      }
      if (method === "item/fileChange/patchUpdated") {
        callback("codex_file_change", `${taskLabel}正在准备文件修改……`, {
          eventMethod: method,
          itemId: String(params.itemId || ""),
        });
        return;
      }
      if (method === "item/started") {
        callback(
          "codex_progress",
          itemType === "agentMessage"
            ? `${taskLabel}已完成分析，正在生成返回结果……`
            : `${taskLabel}正在执行规则分析……`,
          { eventMethod: method, item: publicProgressItem(item) },
        );
      }
    } catch (error) {
      this.emit("protocol-error", new Error(`Codex 进度回调失败：${error.message}`));
    }
  }

  writeMessage(message) {
    if (!this.child?.stdin?.writable) throw new Error("Codex App Server 通道尚未连接");
    this.child.stdin.write(`${JSON.stringify(message)}\n`, "utf8");
  }

  sendNotification(method, params) {
    this.writeMessage({ method, params });
  }

  sendRequest(method, params, timeoutMs = this.requestTimeoutMs) {
    const id = this.nextRequestId;
    this.nextRequestId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        const error = new Error(`Codex App Server 请求超时：${method}`);
        error.code = "ERR_CODEX_REQUEST_TIMEOUT";
        error.method = method;
        reject(error);
      }, timeoutMs);
      this.pendingRequests.set(id, { resolve, reject, timer, method });
      try {
        this.writeMessage({ method, id, params });
      } catch (error) {
        clearTimeout(timer);
        this.pendingRequests.delete(id);
        reject(error);
      }
    });
  }

  async refreshAccount() {
    if (this.isAntigravityProvider()) {
      await this.stopMagpieProxy();
      return this.ensureAntigravityBackend().refreshAccount();
    }
    if (this.launchOptions.readyError) {
      await this.stopMagpieProxy();
      this.setStatus({
        phase: "config_required",
        canRun: false,
        accountLabel: this.launchOptions.accountDisplay || "",
        accountType: this.launchOptions.llmProvider,
        planType: "",
        message: this.launchOptions.readyError,
      });
      return this.publicStatus();
    }
    if (!this.launchOptions.needsLocalMagpieProxy) {
      await this.stopMagpieProxy();
    }
    const result = await this.sendRequest("account/read", { refreshToken: false }, 30_000);
    this.account = result?.account || null;
    this.requiresOpenaiAuth = result?.requiresOpenaiAuth !== false;
    const isCustomLlm = this.launchOptions.llmProvider !== "codex";
    const canRun = isCustomLlm ? !this.launchOptions.readyError : (Boolean(this.account) || !this.requiresOpenaiAuth);
    this.setStatus(canRun ? {
      phase: "ready",
      canRun: true,
      accountLabel: isCustomLlm
        ? this.launchOptions.accountDisplay
        : accountLabel(this.account),
      accountType: isCustomLlm ? this.launchOptions.llmProvider : (this.account?.type || "custom"),
      planType: isCustomLlm ? this.launchOptions.imageRuntime.label : (this.account?.planType || ""),
      message: isCustomLlm
        ? `Codex App Server 已连接（${this.launchOptions.providerLabel}），可以执行工作台任务`
        : "Codex App Server 已连接，可以执行工作台任务",
    } : {
      phase: "login_required",
      canRun: false,
      accountLabel: "",
      accountType: "",
      planType: "",
      message: "请先登录 ChatGPT，Codex 才能执行工作台任务",
    });
    return this.publicStatus();
  }

  async getStatus({ refresh = false } = {}) {
    if (this.isAntigravityProvider()) {
      return this.ensureAntigravityBackend().getStatus({ refresh });
    }
    try {
      await this.ensureStarted();
      if (refresh) await this.refreshAccount();
    } catch {}
    return this.publicStatus();
  }

  async getConfiguredModelProvider(cwd) {
    if (this.isAntigravityProvider()) {
      return "antigravity";
    }
    await this.ensureStarted();
    const { config } = await this.sendRequest("config/read", { ...(cwd ? { cwd } : {}), includeLayers: false }, 15_000);
    return config.model_provider || "openai";
  }

  async listModels({ refresh = false } = {}) {
    if (this.isAntigravityProvider()) {
      return this.ensureAntigravityBackend().listModels({ refresh });
    }
    await this.ensureStarted();
    if (!this.status.canRun) throw new Error(this.status.message || "Codex 尚未就绪，无法读取可用模型。 ");
    if (Array.isArray(this.launchOptions.modelCatalog)) {
      if (!this.launchOptions.modelCatalog.length) {
        throw new Error(`当前 ${this.launchOptions.providerLabel} 未配置可用模型，请打开“智能助手连接”填写模型 ID。`);
      }
      return this.launchOptions.modelCatalog.map((model) => ({
        ...model,
        supportedReasoningEfforts: (model.supportedReasoningEfforts || []).map((entry) => ({ ...entry })),
        serviceTiers: (model.serviceTiers || []).map((entry) => ({ ...entry })),
      }));
    }
    if (!this.modelCatalogPromise && !refresh && this.modelCatalog && this.modelCatalog.expiresAt > Date.now()) {
      return this.modelCatalog.models.map((model) => ({ ...model }));
    }
    if (!this.modelCatalogPromise) {
      this.modelCatalogPromise = (async () => {
        const result = await this.sendRequest("model/list", { limit: 100, includeHidden: false }, 30_000);
        const models = (result?.data || []).map((model) => ({
          id: model.id || model.model,
          model: model.model || model.id,
          displayName: model.displayName || model.model || model.id,
          description: model.description || "",
          isDefault: model.isDefault === true,
          upgrade: model.upgrade || null,
          supportedReasoningEfforts: (model.supportedReasoningEfforts || []).map((entry) => ({
            id: entry.reasoningEffort,
            description: entry.description || "",
          })),
          defaultReasoningEffort: model.defaultReasoningEffort || "",
          serviceTiers: (model.serviceTiers || []).map((entry) => ({
            id: entry.id,
            name: entry.name || entry.id,
            description: entry.description || "",
          })),
          defaultServiceTier: model.defaultServiceTier || null,
        })).filter((model) => model.id);
        if (!models.length) throw new Error("Codex App Server 没有返回当前账号可用的模型。 ");
        this.modelCatalog = { models, expiresAt: Date.now() + MODEL_CATALOG_TTL_MS };
        return models;
      })();
    }
    const pendingCatalog = this.modelCatalogPromise;
    try {
      const models = await pendingCatalog;
      return models.map((model) => ({ ...model }));
    } finally {
      if (this.modelCatalogPromise === pendingCatalog) this.modelCatalogPromise = null;
    }
  }

  async resolveRunConfig(selection = {}) {
    if (this.isAntigravityProvider()) {
      return this.ensureAntigravityBackend().resolveRunConfig(selection);
    }
    const model = await resolveAvailableModel(this, selection.modelId);
    const isCustomLlm = this.launchOptions.llmProvider !== "codex";

    let requestedEffort = String(selection.reasoningEffort || "").trim();
    if (isCustomLlm && requestedEffort && !model.supportedReasoningEfforts.some((entry) => entry.id === requestedEffort)) {
      if (["max", "ultra"].includes(requestedEffort.toLowerCase()) && model.supportedReasoningEfforts.some((entry) => entry.id === "xhigh")) {
        requestedEffort = "xhigh";
      } else {
        requestedEffort = "";
      }
    }
    const reasoningEffort = requestedEffort || model.defaultReasoningEffort || model.supportedReasoningEfforts[0]?.id || "";
    if (reasoningEffort && !model.supportedReasoningEfforts.some((entry) => entry.id === reasoningEffort)) {
      throw new Error(`模型 ${model.displayName} 不支持推理强度：${reasoningEffort}`);
    }

    const requestedTier = String(selection.serviceTier || "").trim();
    const standardRequested = requestedTier.toLowerCase() === "standard";
    let serviceTier = standardRequested ? null : requestedTier || model.defaultServiceTier || null;
    if (isCustomLlm && serviceTier && !model.serviceTiers.some((entry) => entry.id === serviceTier)) {
      serviceTier = null;
    }
    if (serviceTier && !model.serviceTiers.some((entry) => entry.id === serviceTier)) {
      throw new Error(`模型 ${model.displayName} 不支持速度模式：${serviceTier}`);
    }
    const tier = model.serviceTiers.find((entry) => entry.id === serviceTier);
    return {
      modelId: model.id,
      modelDisplayName: model.displayName,
      reasoningEffort,
      serviceTier,
      serviceTierName: tier?.name || "Standard",
    };
  }

  async beginChatGptLogin() {
    await this.ensureStarted();
    const result = await this.sendRequest("account/login/start", {
      type: "chatgpt",
      appBrand: "codex",
      codexStreamlinedLogin: true,
      useHostedLoginSuccessPage: true,
    });
    if (result?.type !== "chatgpt" || !result.authUrl) throw new Error("Codex 没有返回可用的 ChatGPT 登录地址");
    this.setStatus({
      phase: "authenticating",
      canRun: false,
      message: "已打开 ChatGPT 登录页，完成后这里会自动更新",
    });
    return { authUrl: result.authUrl, loginId: result.loginId };
  }

  augmentDeveloperInstructions(developerInstructions) {
    if (!this.launchOptions.attachImageMcp) return developerInstructions;
    const notice = buildImageToolDeveloperNotice(this.launchOptions.imageRuntime);
    if (!notice) return developerInstructions;
    const base = String(developerInstructions || "").trim();
    return base ? `${base}\n\n${notice}` : notice;
  }

  async createStructuredTask({
    cwd,
    developerInstructions,
    serviceName = "narration-segmentation",
    taskLabel = "口播拆分任务",
    modelId,
    reasoningEffort,
    serviceTier,
    ephemeral = true,
    sandboxMode = "read-only",
    permissionProfile,
    runtimeWorkspaceRoots,
    networkAccess = false,
    writableRoots,
  }) {
    if (this.isAntigravityProvider()) {
      return this.ensureAntigravityBackend().createStructuredTask({
        cwd,
        developerInstructions: this.augmentDeveloperInstructions(developerInstructions),
        serviceName,
        taskLabel,
        modelId,
        reasoningEffort,
        serviceTier,
        ephemeral,
        sandboxMode,
        permissionProfile,
        runtimeWorkspaceRoots,
        networkAccess,
        writableRoots,
      });
    }
    await this.ensureStarted();
    if (!this.status.canRun) throw new Error(this.status.message || "Codex 尚未就绪。请先打开“智能助手连接”完成账号登录或 API 配置。 ");
    const runConfig = await this.resolveRunConfig({ modelId, reasoningEffort, serviceTier });
    const normalizedPermissionProfile = normalizePermissionProfile(permissionProfile);
    const normalizedSandboxMode = normalizedPermissionProfile ? "" : normalizeSandboxMode(sandboxMode);
    const normalizedRuntimeRoots = normalizeAbsoluteRoots(runtimeWorkspaceRoots, "runtimeWorkspaceRoots");
    const normalizedWritableRoots = normalizeAbsoluteRoots(writableRoots, "writableRoots");
    const effectiveDeveloperInstructions = this.augmentDeveloperInstructions(developerInstructions);
    const result = await this.sendRequest("thread/start", {
      approvalPolicy: "never",
      cwd,
      developerInstructions: effectiveDeveloperInstructions,
      ephemeral: Boolean(ephemeral),
      model: runConfig.modelId,
      ...(normalizedPermissionProfile
        ? { permissions: normalizedPermissionProfile }
        : { sandbox: normalizedSandboxMode }),
      serviceName,
      ...(normalizedRuntimeRoots !== undefined ? { runtimeWorkspaceRoots: normalizedRuntimeRoots } : {}),
      ...(runConfig.serviceTier ? { serviceTier: runConfig.serviceTier } : {}),
    });
    const threadId = result?.thread?.id;
    if (!threadId) throw new Error("Codex App Server 没有返回 thread id");
    return this.structuredTaskHandle({
      result,
      threadId,
      cwd,
      taskLabel,
      runConfig,
      ephemeral: Boolean(ephemeral),
      sandboxMode: normalizedSandboxMode,
      permissionProfile: normalizedPermissionProfile,
      runtimeWorkspaceRoots: normalizedRuntimeRoots,
      networkAccess: Boolean(networkAccess),
      writableRoots: normalizedWritableRoots,
    });
  }

  async resumeStructuredTask(threadId, {
    cwd,
    developerInstructions,
    taskLabel = "Codex 持久任务",
    modelId,
    reasoningEffort,
    serviceTier,
    sandboxMode = "read-only",
    permissionProfile,
    runtimeWorkspaceRoots,
    networkAccess = false,
    writableRoots,
  } = {}) {
    if (this.isAntigravityProvider()) {
      return this.ensureAntigravityBackend().resumeStructuredTask(threadId, {
        cwd,
        developerInstructions: developerInstructions !== undefined
          ? this.augmentDeveloperInstructions(developerInstructions)
          : undefined,
        taskLabel,
        modelId,
        reasoningEffort,
        serviceTier,
        sandboxMode,
        permissionProfile,
        runtimeWorkspaceRoots,
        networkAccess,
        writableRoots,
      });
    }
    const normalizedThreadId = String(threadId || "").trim();
    if (!normalizedThreadId) throw new Error("恢复 Codex Thread 时必须提供 thread id");
    await this.ensureStarted();
    if (!this.status.canRun) throw new Error(this.status.message || "Codex 尚未就绪。请先打开“智能助手连接”完成账号登录或 API 配置。 ");
    const runConfig = await this.resolveRunConfig({ modelId, reasoningEffort, serviceTier });
    const normalizedPermissionProfile = normalizePermissionProfile(permissionProfile);
    const normalizedSandboxMode = normalizedPermissionProfile ? "" : normalizeSandboxMode(sandboxMode);
    const normalizedRuntimeRoots = normalizeAbsoluteRoots(runtimeWorkspaceRoots, "runtimeWorkspaceRoots");
    const normalizedWritableRoots = normalizeAbsoluteRoots(writableRoots, "writableRoots");
    const effectiveDeveloperInstructions = developerInstructions !== undefined
      ? this.augmentDeveloperInstructions(developerInstructions)
      : undefined;
    const result = await this.sendRequest("thread/resume", {
      threadId: normalizedThreadId,
      approvalPolicy: "never",
      ...(cwd ? { cwd } : {}),
      ...(effectiveDeveloperInstructions !== undefined ? { developerInstructions: effectiveDeveloperInstructions } : {}),
      model: runConfig.modelId,
      ...(normalizedPermissionProfile
        ? { permissions: normalizedPermissionProfile }
        : { sandbox: normalizedSandboxMode }),
      ...(normalizedRuntimeRoots !== undefined ? { runtimeWorkspaceRoots: normalizedRuntimeRoots } : {}),
      ...(runConfig.serviceTier ? { serviceTier: runConfig.serviceTier } : {}),
    });
    const resumedThreadId = result?.thread?.id || normalizedThreadId;
    if (!resumedThreadId) throw new Error("Codex App Server 没有返回恢复后的 thread id");
    return this.structuredTaskHandle({
      result,
      threadId: resumedThreadId,
      cwd: cwd || result?.thread?.cwd || process.cwd(),
      taskLabel,
      runConfig,
      ephemeral: Boolean(result?.thread?.ephemeral),
      sandboxMode: normalizedSandboxMode,
      permissionProfile: normalizedPermissionProfile,
      runtimeWorkspaceRoots: normalizedRuntimeRoots,
      networkAccess: Boolean(networkAccess),
      writableRoots: normalizedWritableRoots,
    });
  }

  async readThread(threadId, includeTurns = true) {
    if (this.isAntigravityProvider()) {
      return this.ensureAntigravityBackend().readThread(threadId, includeTurns);
    }
    const normalizedThreadId = String(threadId || "").trim();
    if (!normalizedThreadId) throw new Error("读取 Codex Thread 时必须提供 thread id");
    const normalizedIncludeTurns = typeof includeTurns === "object" && includeTurns !== null
      ? includeTurns.includeTurns !== false
      : includeTurns !== false;
    await this.ensureStarted();
    if (!this.status.canRun) throw new Error("Codex 尚未登录。请先打开“Codex 连接”完成 ChatGPT 登录。 ");
    let result;
    try {
      result = await this.sendRequest("thread/read", {
        threadId: normalizedThreadId,
        includeTurns: normalizedIncludeTurns,
      }, 30_000);
    } catch (error) {
      if (!normalizedIncludeTurns || !/paginated threads.*includeTurns|includeTurns.*paginated/i.test(error.message)) throw error;
      result = await this.sendRequest("thread/read", { threadId: normalizedThreadId, includeTurns: false }, 30_000);
      const turns = [];
      const cursors = new Set();
      let cursor = null;
      do {
        const page = await this.sendRequest("thread/turns/list", { threadId: normalizedThreadId, cursor, limit: 100, sortDirection: "desc", itemsView: "full" }, 30_000);
        if (!Array.isArray(page?.data)) throw new Error("Codex 返回的分页对话记录无效。");
        turns.push(...page.data);
        cursor = page.nextCursor || null;
        if (cursor && cursors.has(cursor)) throw new Error("Codex 分页对话游标重复，无法安全恢复。");
        if (cursor) cursors.add(cursor);
      } while (cursor);
      // Existing callers consume chronological turns and inspect turns.at(-1).
      if (!result?.thread) throw new Error("Codex 没有返回原 Thread 元信息。");
      result.thread.turns = [...new Map(turns.map((turn) => [turn.id, turn])).values()].reverse();
    }
    const thread = result?.thread;
    if (!thread || typeof thread !== "object") throw new Error("Codex App Server 没有返回可恢复的 Thread");
    if (thread.id && String(thread.id) !== normalizedThreadId) {
      throw new Error(`Codex App Server 返回了不匹配的 Thread：${thread.id}`);
    }
    return thread;
  }

  async steerTurn(threadId, expectedTurnId, input, inputItems) {
    if (this.isAntigravityProvider()) {
      return this.ensureAntigravityBackend().steerTurn(threadId, expectedTurnId, input, inputItems);
    }
    return this.sendRequest("turn/steer", {
      threadId, expectedTurnId, input: normalizeTurnInput(input, inputItems),
    }, 15000);
  }

  async interruptTurn(threadId, turnId) {
    if (this.isAntigravityProvider()) {
      return this.ensureAntigravityBackend().interruptTurn(threadId, turnId);
    }
    const normalizedThreadId = String(threadId || "").trim();
    const normalizedTurnId = String(turnId || "").trim();
    if (!normalizedThreadId || !normalizedTurnId) throw new Error("中断 Codex Turn 时必须提供 threadId 和 turnId");
    await this.ensureStarted();
    return this.sendRequest("turn/interrupt", {
      threadId: normalizedThreadId,
      turnId: normalizedTurnId,
    }, 15_000);
  }

  structuredTaskHandle({
    result,
    threadId,
    cwd,
    taskLabel,
    runConfig,
    ephemeral,
    sandboxMode,
    permissionProfile,
    runtimeWorkspaceRoots,
    networkAccess,
    writableRoots,
  }) {
    const metadata = {
      modelProvider: result.modelProvider || "openai",
      modelId: result.model || result.thread?.model || runConfig.modelId,
      modelDisplayName: runConfig.modelDisplayName,
      reasoningEffort: runConfig.reasoningEffort,
      serviceTier: runConfig.serviceTier,
      serviceTierName: runConfig.serviceTierName,
      codexThreadId: threadId,
      codexThreadEphemeral: Boolean(ephemeral),
      codexCliVersion: result.thread?.cliVersion || CODEX_PACKAGE_VERSION,
      taskLabel,
    };
    return {
      ...metadata,
      runTurn: async ({
        input,
        inputItems,
        outputSchema,
        onProgress = () => {},
        modelId,
        reasoningEffort,
        serviceTier,
        sandboxMode: turnSandboxMode,
        permissionProfile: turnPermissionProfile,
        runtimeWorkspaceRoots: turnRuntimeWorkspaceRoots,
        networkAccess: turnNetworkAccess,
        writableRoots: turnWritableRoots,
        timeout,
        timeoutMs,
        signal,
      } = {}) => {
        signal?.throwIfAborted();
        const turnConfig = (modelId || reasoningEffort || serviceTier)
          ? await this.resolveRunConfig({
            modelId: modelId || runConfig.modelId,
            reasoningEffort: reasoningEffort || runConfig.reasoningEffort,
            serviceTier: serviceTier || null,
          })
          : runConfig;
        const effectivePermissionProfile = turnPermissionProfile === undefined
          ? permissionProfile
          : normalizePermissionProfile(turnPermissionProfile);
        if (effectivePermissionProfile && turnSandboxMode !== undefined) {
          throw new Error("Codex Turn 不能同时指定 permissionProfile 与 sandboxMode");
        }
        const effectiveSandboxMode = effectivePermissionProfile
          ? ""
          : turnSandboxMode === undefined
          ? sandboxMode
          : normalizeSandboxMode(turnSandboxMode);
        const effectiveRuntimeRoots = turnRuntimeWorkspaceRoots === undefined
          ? runtimeWorkspaceRoots
          : normalizeAbsoluteRoots(turnRuntimeWorkspaceRoots, "runtimeWorkspaceRoots");
        const effectiveWritableRoots = turnWritableRoots === undefined
          ? writableRoots
          : normalizeAbsoluteRoots(turnWritableRoots, "writableRoots");
        const effectiveNetworkAccess = turnNetworkAccess === undefined
          ? networkAccess
          : Boolean(turnNetworkAccess);
        const requestedTimeout = timeout ?? timeoutMs ?? this.turnTimeoutMs;
        if (!Number.isFinite(requestedTimeout) || requestedTimeout <= 0) {
          throw new Error("Codex Turn timeout 必须是正数毫秒");
        }
        onProgress("codex_turn", `${taskLabel}正在执行规则分析……`);
        signal?.throwIfAborted();
        const started = await this.sendRequest("turn/start", {
          threadId,
          input: normalizeTurnInput(input, inputItems),
          approvalPolicy: "never",
          cwd,
          effort: turnConfig.reasoningEffort || null,
          model: turnConfig.modelId,
          ...(effectivePermissionProfile
            ? { permissions: effectivePermissionProfile }
            : {
              sandboxPolicy: sandboxPolicyFor({
                sandboxMode: effectiveSandboxMode,
                networkAccess: effectiveNetworkAccess,
                writableRoots: effectiveWritableRoots,
              }),
            }),
          ...(effectiveRuntimeRoots !== undefined ? { runtimeWorkspaceRoots: effectiveRuntimeRoots } : {}),
          ...(turnConfig.serviceTier ? { serviceTier: turnConfig.serviceTier } : {}),
          outputSchema,
        });
        const turnId = started?.turn?.id;
        if (!turnId) throw new Error("Codex App Server 没有返回 turn id");
        onProgress("codex_turn_started", "Codex Turn 已建立，正在持续监听真实事件……", { threadId, turnId });
        const key = turnKey(threadId, turnId);
        this.turnProgressCallbacks.set(key, { callback: onProgress, taskLabel });
        let turn;
        try {
          turn = await this.waitForTurn(threadId, turnId, taskLabel, requestedTimeout, signal);
          signal?.throwIfAborted();
        } catch (error) {
          this.clearTurnState(threadId, turnId);
          throw error;
        } finally {
          this.turnProgressCallbacks.delete(key);
        }
        if (normalizedTurnStatus(turn) !== "completed") {
          this.clearTurnState(threadId, turnId);
          const error = new Error(turn.error?.message || `${taskLabel}未完成：${normalizedTurnStatus(turn) || "unknown"}`);
          error.threadId = threadId;
          error.turnId = turnId;
          error.turnStatus = normalizedTurnStatus(turn);
          error.turn = turn;
          throw error;
        }
        const generatedImages = this.extractGeneratedImages(threadId, turn);
        const content = this.extractAgentMessage(threadId, turn);
        if (!content.trim() && !generatedImages.length) {
          const error = new Error(`Codex 返回了空的${taskLabel}结果`);
          error.threadId = threadId;
          error.turnId = turnId;
          error.turnStatus = normalizedTurnStatus(turn);
          error.turn = turn;
          throw error;
        }
        return {
          content,
          ...metadata,
          modelId: turnConfig.modelId,
          modelDisplayName: turnConfig.modelDisplayName,
          reasoningEffort: turnConfig.reasoningEffort,
          serviceTier: turnConfig.serviceTier,
          serviceTierName: turnConfig.serviceTierName,
          turnId,
          generatedImages,
        };
      },
    };
  }

  waitForTurn(threadId, turnId, taskLabel = "结构化任务", timeoutMs = this.turnTimeoutMs, signal) {
    const key = turnKey(threadId, turnId);
    const completed = this.completedTurns.get(key);
    if (completed) return Promise.resolve(completed);
    let interrupt;
    return new Promise((resolve, reject) => {
      let reconciling = false;
      const reconcile = async () => {
        if (reconciling || !this.turnWaiters.has(key)) return;
        reconciling = true;
        try {
          await this.reconcileTurn(threadId, turnId);
        } catch {
          // Event streaming remains the primary path. A transient thread/read
          // failure must not abort a healthy live Turn.
        } finally {
          reconciling = false;
        }
      };
      const detach = () => {
        const waiters = (this.turnWaiters.get(key) || []).filter((entry) => entry.resolve !== resolve);
        if (waiters.length) this.turnWaiters.set(key, waiters);
        else this.turnWaiters.delete(key);
        clearTimeout(timer);
        clearInterval(reconcileTimer);
      };
      interrupt = async () => {
        try {
          await this.interruptTurn(threadId, turnId);
          reject(signal.reason);
        } catch (error) {
          reject(new Error("未能确认助手已停止：" + error.message));
        } finally {
          detach();
        }
      };
      const timer = setTimeout(() => {
        detach();
        this.sendRequest("turn/interrupt", { threadId, turnId }, 15_000).catch(() => {});
        reject(new Error(`${taskLabel}超过 ${Math.max(1, Math.round(timeoutMs / 60_000))} 分钟，已中断当前 Turn`));
      }, timeoutMs);
      const reconcileTimer = setInterval(reconcile, Math.max(250, Number(this.turnReconcileIntervalMs) || DEFAULT_TURN_RECONCILE_INTERVAL_MS));
      reconcileTimer.unref?.();
      const waiters = this.turnWaiters.get(key) || [];
      waiters.push({ resolve, reject, timer, reconcileTimer });
      this.turnWaiters.set(key, waiters);
      setTimeout(reconcile, Math.min(1_000, Math.max(100, Number(this.turnReconcileIntervalMs) || DEFAULT_TURN_RECONCILE_INTERVAL_MS))).unref?.();
      if (signal?.aborted) void interrupt();
      else signal?.addEventListener("abort", interrupt, { once: true });
    }).finally(() => signal?.removeEventListener("abort", interrupt));
  }

  extractAgentMessage(threadId, turn) {
    const items = Array.isArray(turn.items) ? turn.items : [];
    const completedItem = [...items].reverse().find((item) => item?.type === "agentMessage" && item.text);
    const key = turnKey(threadId, turn.id);
    const output = this.turnOutputs.get(key);
    const capturedCompleted = output ? [...output.completed.values()].filter(Boolean).at(-1) : "";
    const capturedDelta = output ? [...output.deltas.values()].filter(Boolean).at(-1) : "";
    this.clearTurnState(threadId, turn.id);
    return completedItem?.text || capturedCompleted || capturedDelta || "";
  }

  extractGeneratedImages(threadId, turn) {
    const key = turnKey(threadId, turn.id);
    const captured = this.turnOutputs.get(key)?.images;
    const candidates = [
      ...(Array.isArray(turn.items) ? turn.items : []),
      ...(captured instanceof Map ? captured.values() : []),
    ];
    const images = [];
    const seen = new Set();
    for (const candidate of candidates) {
      if (candidate?.type !== "imageGeneration" && !isImageMcpToolCall(candidate)) continue;
      const image = publicGeneratedImage(candidate);
      if (!image) continue;
      const identity = process.platform === "win32" ? image.savedPath.toLowerCase() : image.savedPath;
      if (seen.has(identity)) continue;
      seen.add(identity);
      images.push(image);
    }
    return images;
  }

  clearTurnState(threadId, turnId) {
    const key = turnKey(threadId, turnId);
    this.completedTurns.delete(key);
    this.turnOutputs.delete(key);
    this.turnProgressCallbacks.delete(key);
  }

  handleProcessFailure(error) {
    if (this.disposing) return;
    this.protocolReady = false;
    this.child = null;
    this.modelCatalog = null;
    this.modelCatalogPromise = null;
    const failure = error instanceof Error ? error : new Error(String(error));
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timer);
      pending.reject(failure);
    }
    this.pendingRequests.clear();
    for (const waiters of this.turnWaiters.values()) {
      for (const waiter of waiters) {
        clearTimeout(waiter.timer);
        clearInterval(waiter.reconcileTimer);
        waiter.reject(failure);
      }
    }
    this.turnWaiters.clear();
    this.completedTurns.clear();
    this.turnOutputs.clear();
    this.turnProgressCallbacks.clear();
    this.setStatus({ phase: "error", canRun: false, message: this.describeError(failure) });
  }

  terminateChild() {
    const child = this.child;
    this.child = null;
    if (!child) return;
    try {
      child.stdin.end();
    } catch {}
    try {
      child.kill();
    } catch {}
  }

  dispose() {
    this.disposing = true;
    this.protocolReady = false;
    this.disposeAntigravityBackend();
    this.terminateChild();
    void this.stopMagpieProxy();
  }
}

module.exports = {
  CODEX_PACKAGE_VERSION,
  DEFAULT_COMMAND_ARGS,
  CodexAppServer,
  normalizePermissionProfile,
  resolveAvailableModel,
  resolveCodexExecutable,
};
