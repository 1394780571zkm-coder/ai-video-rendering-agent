const { execFile, spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const DEFAULT_TURN_TIMEOUT_MS = 45 * 60_000;
const MODEL_CATALOG_TTL_MS = 60_000;
const MAX_INLINE_IMAGE_BYTES = 20 * 1024 * 1024;

const ANTIGRAVITY_DOCS_URL = "https://antigravity.google/docs/getting-started";
const ANTIGRAVITY_INSTALL_COMMAND_WIN = "irm https://antigravity.google/cli/install.ps1 | iex";
const ANTIGRAVITY_INSTALL_COMMAND_POSIX = "curl -fsSL https://antigravity.google/cli/install.sh | sh";

const ANTIGRAVITY_EFFORTS = Object.freeze([
  { id: "low", description: "轻量思考，响应更快" },
  { id: "medium", description: "均衡思考与速度" },
  { id: "high", description: "深度推理，适合复杂视频与代码任务" },
  { id: "xhigh", description: "极限思考深度（Gemini 4 Neon 推荐）" },
]);

const ANTIGRAVITY_CURATED_MODELS = Object.freeze([
  {
    id: "gemini-4-neon",
    model: "gemini-4-neon",
    displayName: "Gemini 4 Neon",
    description: "Google Antigravity 旗舰推理模型（Google AI Pro / Ultra / Workspace 会员可用）",
    isDefault: true,
    supportedReasoningEfforts: ANTIGRAVITY_EFFORTS,
    defaultReasoningEffort: "high",
    serviceTiers: [],
    defaultServiceTier: null,
  },
  {
    id: "gemini-4-carbon",
    model: "gemini-4-carbon",
    displayName: "Gemini 4 Carbon",
    description: "Google Antigravity 深度长任务与复杂架构推理模型（付费会员可用）",
    isDefault: false,
    supportedReasoningEfforts: ANTIGRAVITY_EFFORTS.slice(0, 3),
    defaultReasoningEffort: "high",
    serviceTiers: [],
    defaultServiceTier: null,
  },
  {
    id: "gemini-4-hydrogen",
    model: "gemini-4-hydrogen",
    displayName: "Gemini 4 Hydrogen",
    description: "Google Antigravity 高速日常执行模型（全档位账号可用）",
    isDefault: false,
    supportedReasoningEfforts: ANTIGRAVITY_EFFORTS.slice(0, 3),
    defaultReasoningEffort: "medium",
    serviceTiers: [],
    defaultServiceTier: null,
  },
]);

function trimStr(value) {
  return String(value ?? "").trim();
}

function isRegularFile(candidate) {
  const filePath = trimStr(candidate);
  if (!filePath) return false;
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isExistingPath(candidate) {
  const target = trimStr(candidate);
  if (!target) return false;
  try {
    fs.accessSync(target);
    return true;
  } catch {
    return false;
  }
}

function isInsideRoot(targetPath, rootPath) {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedRoot = path.resolve(rootPath);
  const a = process.platform === "win32" ? resolvedTarget.toLowerCase() : resolvedTarget;
  const b = process.platform === "win32" ? resolvedRoot.toLowerCase() : resolvedRoot;
  if (a === b) return true;
  const prefix = b.endsWith(path.sep) ? b : `${b}${path.sep}`;
  return a.startsWith(prefix);
}

function detectImageMimeTypeFromBuffer(buffer, filePath = "") {
  if (buffer?.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer?.[0] === 0xff && buffer?.[1] === 0xd8 && buffer?.[2] === 0xff) return "image/jpeg";
  if (buffer?.subarray(0, 4).toString("ascii") === "RIFF" && buffer?.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buffer?.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
  const ext = path.extname(String(filePath || "")).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/png";
}

function stripJsonCodeFence(text) {
  const trimmed = String(text || "").trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu);
  if (fenced) return fenced[1].trim();
  return trimmed;
}

function findAntigravityCli({
  cliPath = "",
  env = process.env,
  homeDir = os.homedir(),
  platform = process.platform,
  fsExistsImpl = isRegularFile,
} = {}) {
  const explicit = trimStr(cliPath);
  if (explicit) {
    const resolved = path.resolve(explicit);
    if (fsExistsImpl(resolved)) {
      return { found: true, executablePath: resolved, source: "custom", customPathInvalid: false };
    }
    return { found: false, executablePath: "", source: "custom", customPathInvalid: true };
  }

  const fromEnv = trimStr(env.ANTIGRAVITY_CLI_PATH) || trimStr(env.AGY_PATH);
  if (fromEnv && fsExistsImpl(path.resolve(fromEnv))) {
    return { found: true, executablePath: path.resolve(fromEnv), source: "env", customPathInvalid: false };
  }

  const pathDelimiter = platform === "win32" ? ";" : ":";
  const pathEntries = trimStr(env.PATH || env.Path || "").split(pathDelimiter).map(trimStr).filter(Boolean);
  const exeNames = platform === "win32" ? ["agy.exe", "agy.cmd", "agy.bat"] : ["agy"];
  for (const dir of pathEntries) {
    for (const name of exeNames) {
      const candidate = path.join(dir, name);
      if (fsExistsImpl(candidate)) {
        return { found: true, executablePath: candidate, source: "path", customPathInvalid: false };
      }
    }
  }

  const localAppData = trimStr(env.LOCALAPPDATA) || path.join(homeDir, "AppData", "Local");
  const programFiles = trimStr(env.ProgramFiles) || "C:\\Program Files";
  const standardCandidates = platform === "win32"
    ? [
      path.join(localAppData, "agy", "bin", "agy.exe"),
      path.join(localAppData, "Programs", "agy", "agy.exe"),
      path.join(localAppData, "Programs", "antigravity", "resources", "bin", "agy.exe"),
      path.join(homeDir, ".local", "bin", "agy.exe"),
      path.join(homeDir, ".antigravity", "bin", "agy.exe"),
      path.join(homeDir, "scoop", "shims", "agy.exe"),
      path.join(programFiles, "agy", "agy.exe"),
    ]
    : [
      path.join(homeDir, ".local", "bin", "agy"),
      path.join(homeDir, ".antigravity", "bin", "agy"),
      "/opt/homebrew/bin/agy",
      "/usr/local/bin/agy",
    ];

  for (const candidate of standardCandidates) {
    if (fsExistsImpl(candidate)) {
      return { found: true, executablePath: candidate, source: "standard", customPathInvalid: false };
    }
  }

  return { found: false, executablePath: "", source: "none", customPathInvalid: false };
}

function detectAntigravityDesktopApp({
  env = process.env,
  homeDir = os.homedir(),
  platform = process.platform,
  existsImpl = isExistingPath,
} = {}) {
  // Presence check only. Never read OAuth tokens, cookies, or keyring entries.
  const localAppData = trimStr(env.LOCALAPPDATA) || path.join(homeDir, "AppData", "Local");
  const candidates = platform === "win32"
    ? [
      path.join(localAppData, "Programs", "antigravity", "Antigravity.exe"),
      path.join(homeDir, ".gemini", "antigravity"),
    ]
    : platform === "darwin"
      ? [
        "/Applications/Antigravity.app",
        path.join(homeDir, "Applications", "Antigravity.app"),
        path.join(homeDir, ".gemini", "antigravity"),
      ]
      : [
        path.join(homeDir, ".gemini", "antigravity"),
      ];
  return candidates.some((candidate) => existsImpl(candidate));
}

function defaultExecFile(file, args, options = {}) {
  return new Promise((resolve) => {
    const isCmd = process.platform === "win32" && /\.(?:cmd|bat)$/iu.test(file);
    execFile(file, args, {
      windowsHide: true,
      timeout: options.timeout || 10_000,
      maxBuffer: 1024 * 1024,
      shell: isCmd,
      env: options.env || process.env,
    }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: typeof error?.code === "number" ? error.code : (error ? 1 : 0),
        stdout: String(stdout || ""),
        stderr: String(stderr || ""),
        error: error ? String(error.message || "") : "",
      });
    });
  });
}

function parseUsageJsonSummary(rawText) {
  const text = trimStr(rawText);
  if (!text) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(text.slice(start, end + 1));
      } catch {
        parsed = null;
      }
    }
  }
  if (!parsed || typeof parsed !== "object") return null;

  const accountEmail = trimStr(
    parsed.email || parsed.account?.email || parsed.user?.email || parsed.identity?.email || "",
  );
  const planLabel = trimStr(
    parsed.plan || parsed.planName || parsed.planType || parsed.tier || parsed.subscription?.plan || parsed.account?.plan || "",
  );
  let quotaSummary = "";
  const rawGroups = Array.isArray(parsed?.command?.data?.groups)
    ? parsed.command.data.groups
    : Array.isArray(parsed?.groups)
      ? parsed.groups
      : [];
  const buckets = Array.isArray(parsed.buckets)
    ? parsed.buckets
    : Array.isArray(parsed.quotas)
      ? parsed.quotas
      : Array.isArray(parsed.limits)
        ? parsed.limits
        : [];
  if (rawGroups.length) {
    const groupParts = [];
    for (const group of rawGroups.slice(0, 2)) {
      const groupBuckets = Array.isArray(group?.buckets) ? group.buckets : [];
      const bParts = groupBuckets
        .map((bucket) => {
          const frac = typeof bucket?.remaining_fraction === "number"
            ? bucket.remaining_fraction
            : typeof bucket?.remainingFraction === "number"
              ? bucket.remainingFraction
              : null;
          if (frac === null) return "";
          const win = trimStr(bucket?.window).toLowerCase();
          const label = win === "5h" ? "5h" : win === "weekly" ? "周" : trimStr(bucket?.name || win);
          return `${label} ${Math.round(frac * 100)}%`;
        })
        .filter(Boolean);
      if (bParts.length) {
        const gName = trimStr(group?.name || "").replace(/\s*models$/i, "");
        groupParts.push(`${gName ? `${gName} ` : ""}${bParts.join(" / ")}`);
      }
    }
    if (groupParts.length) quotaSummary = `剩余额度：${groupParts.join(" · ")}`;
  } else if (buckets.length) {
    const parts = buckets
      .slice(0, 3)
      .map((bucket) => {
        const name = trimStr(bucket?.name || bucket?.label || bucket?.model || bucket?.window || "");
        const frac = typeof bucket?.remaining_fraction === "number"
          ? bucket.remaining_fraction
          : typeof bucket?.remainingFraction === "number"
            ? bucket.remainingFraction
            : null;
        const remaining = frac !== null
          ? `${Math.round(frac * 100)}%`
          : typeof bucket?.remainingPercent === "number"
            ? `${Math.round(bucket.remainingPercent)}%`
            : "";
        return [name, remaining].filter(Boolean).join(" ");
      })
      .filter(Boolean);
    if (parts.length) quotaSummary = `剩余额度：${parts.join(" · ")}`;
  } else if (typeof parsed.remaining_fraction === "number" || typeof parsed.remainingFraction === "number") {
    const frac = typeof parsed.remaining_fraction === "number" ? parsed.remaining_fraction : parsed.remainingFraction;
    quotaSummary = `剩余额度：${Math.round(frac * 100)}%`;
  } else if (typeof parsed.remainingPercent === "number") {
    quotaSummary = `剩余额度：${Math.round(parsed.remainingPercent)}%`;
  }

  return {
    authenticated: parsed.authenticated !== false && parsed.loggedIn !== false,
    accountEmail,
    planLabel,
    quotaSummary,
    raw: parsed,
  };
}

async function detectAntigravityEnvironment({
  cliPath = "",
  env = process.env,
  homeDir = os.homedir(),
  platform = process.platform,
  fsExistsImpl = isRegularFile,
  appExistsImpl = isExistingPath,
  execFileImpl = defaultExecFile,
} = {}) {
  const installCommand = platform === "win32" ? ANTIGRAVITY_INSTALL_COMMAND_WIN : ANTIGRAVITY_INSTALL_COMMAND_POSIX;
  const appInstalled = detectAntigravityDesktopApp({ env, homeDir, platform, existsImpl: appExistsImpl });
  const cli = findAntigravityCli({ cliPath, env, homeDir, platform, fsExistsImpl });

  if (!cli.found) {
    const message = cli.customPathInvalid
      ? `未找到指定的 Antigravity CLI 路径：${cliPath}。请清空路径以自动检测，或选择正确的 agy 可执行文件。`
      : appInstalled
        ? "已检测到本机安装有 Antigravity 应用。只需安装官方 agy 命令行组件，即可自动共享你的 Google 会员登录状态（安全合规、不读取令牌）。"
        : "尚未在这台电脑检测到官方 Antigravity CLI（agy）。请先一键安装官方 agy CLI 并登录 Google 会员账号。";
    return {
      ok: true,
      cliInstalled: false,
      cliPath: "",
      cliSource: cli.source,
      cliVersion: "",
      appInstalled,
      authenticated: false,
      accountLabel: "",
      planLabel: "",
      quotaSummary: "",
      canRun: false,
      phase: "cli_missing",
      message,
      installCommand,
      docsUrl: ANTIGRAVITY_DOCS_URL,
    };
  }

  const versionRun = await execFileImpl(cli.executablePath, ["--version"], { env, timeout: 8_000 });
  const cliVersion = trimStr(versionRun.stdout || versionRun.stderr).split(/\r?\n/u)[0] || "";

  // Check authentication status using official CLI subcommands only.
  const loginStatusRun = await execFileImpl(cli.executablePath, ["login", "--status"], { env, timeout: 10_000 });
  const loginOutput = `${loginStatusRun.stdout}\n${loginStatusRun.stderr}`.trim();
  const unsupportedLoginStatus = /unknown (command|flag|option)|unrecognized|invalid argument/i.test(loginOutput);

  const usageRun = await execFileImpl(cli.executablePath, ["usage", "--json"], { env, timeout: 10_000 });
  const usageInfo = usageRun.ok ? parseUsageJsonSummary(usageRun.stdout) : null;
  const usageOutput = `${usageRun.stdout}\n${usageRun.stderr}`.trim();
  const usageExplicitlyUnauth = /not (logged|signed) in|login required|unauthenticated|please run.*login/i.test(usageOutput);

  let authenticated = false;
  if (!unsupportedLoginStatus) {
    authenticated = loginStatusRun.ok && !/not (logged|signed) in|unauthenticated/i.test(loginOutput);
  } else if (usageInfo) {
    authenticated = usageInfo.authenticated !== false;
  } else if (usageRun.ok && !usageExplicitlyUnauth) {
    authenticated = true;
  }

  const emailFromLogin = loginOutput.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "";
  const accountEmail = usageInfo?.accountEmail || emailFromLogin;
  const planLabel = usageInfo?.planLabel || "";
  const quotaSummary = usageInfo?.quotaSummary || "";
  const accountLabel = accountEmail
    ? `Google · ${accountEmail}${planLabel ? ` (${planLabel})` : ""}`
    : planLabel
      ? `Google Antigravity · ${planLabel}`
      : authenticated
        ? "Google Antigravity 会员"
        : "";

  if (!authenticated) {
    return {
      ok: true,
      cliInstalled: true,
      cliPath: cli.executablePath,
      cliSource: cli.source,
      cliVersion,
      appInstalled,
      authenticated: false,
      accountLabel: "",
      planLabel,
      quotaSummary: "",
      canRun: false,
      phase: "login_required",
      message: "已检测到官方 Antigravity CLI，但当前尚未登录 Google 账号。请点击下方「登录 Google 会员」完成官方浏览器授权。",
      installCommand,
      docsUrl: ANTIGRAVITY_DOCS_URL,
    };
  }

  return {
    ok: true,
    cliInstalled: true,
    cliPath: cli.executablePath,
    cliSource: cli.source,
    cliVersion,
    appInstalled,
    authenticated: true,
    accountLabel,
    planLabel,
    quotaSummary,
    canRun: true,
    phase: "ready",
    message: `已自动接入本机 Google Antigravity 会员${accountEmail ? `（${accountEmail}）` : ""}${quotaSummary ? ` · ${quotaSummary}` : ""}`,
    installCommand,
    docsUrl: ANTIGRAVITY_DOCS_URL,
  };
}

function beginAntigravityLogin({
  cliPath = "",
  env = process.env,
  homeDir = os.homedir(),
  platform = process.platform,
  spawnImpl = spawn,
  timeoutMs = 180_000,
} = {}) {
  const cli = findAntigravityCli({ cliPath, env, homeDir, platform });
  if (!cli.found) {
    throw new Error("尚未检测到官方 Antigravity CLI（agy），请先安装后再登录 Google 会员账号。");
  }
  const isCmd = platform === "win32" && /\.(?:cmd|bat)$/iu.test(cli.executablePath);
  return new Promise((resolve, reject) => {
    const child = spawnImpl(cli.executablePath, ["login"], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: isCmd,
    });
    let output = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error("等待 Google 浏览器登录超时（3 分钟），请重试。"));
    }, timeoutMs);
    timer.unref?.();

    const onChunk = (chunk) => {
      output = `${output}${String(chunk || "")}`.slice(-4_000);
    };
    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`启动 Antigravity 官方登录失败：${error.message}`));
    });
    child.once("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const authUrl = output.match(/https:\/\/[^\s"'<>]+/i)?.[0] || "";
      if (code === 0) {
        resolve({ ok: true, authUrl, message: "已完成 Google 会员账号登录。" });
      } else {
        reject(new Error(`Google 登录未完成（退出码 ${code}）${output ? `：${output.trim().slice(-240)}` : ""}`));
      }
    });
  });
}

function installAntigravityCli({
  env = process.env,
  platform = process.platform,
  spawnImpl = spawn,
  timeoutMs = 180_000,
} = {}) {
  return new Promise((resolve, reject) => {
    const isWin = platform === "win32";
    const command = isWin ? "powershell.exe" : "sh";
    const winScript = `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; ${ANTIGRAVITY_INSTALL_COMMAND_WIN}`;
    const args = isWin
      ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", winScript]
      : ["-c", ANTIGRAVITY_INSTALL_COMMAND_POSIX];
    const child = spawnImpl(command, args, {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let output = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error("安装官方 Antigravity CLI 超时，请检查网络连接（需要能访问 antigravity.google）后重试。"));
    }, timeoutMs);
    timer.unref?.();

    const onChunk = (chunk) => {
      output = `${output}${String(chunk || "")}`.slice(-6_000);
    };
    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`无法启动安装程序：${error.message}`));
    });
    child.once("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve({ ok: true, output: output.trim() });
      } else {
        reject(new Error(`官方 Antigravity CLI 安装失败（退出码 ${code}）${output ? `：${output.trim().slice(-280)}` : ""}`));
      }
    });
  });
}

function cloneCuratedModels(defaultModelId = "") {
  const preferred = trimStr(defaultModelId);
  const models = ANTIGRAVITY_CURATED_MODELS.map((model) => ({
    ...model,
    supportedReasoningEfforts: model.supportedReasoningEfforts.map((effort) => ({ ...effort })),
    serviceTiers: [],
    isDefault: preferred ? model.id === preferred : model.isDefault,
  }));
  if (!models.some((m) => m.isDefault) && models.length) models[0].isDefault = true;
  return models;
}

function parseAcpConfigModels(sessionResult, defaultModelId = "") {
  const configOptions = Array.isArray(sessionResult?.configOptions) ? sessionResult.configOptions : [];
  const modelOption = configOptions.find(
    (opt) => trimStr(opt?.category).toLowerCase() === "model" || trimStr(opt?.configId || opt?.id).toLowerCase() === "model",
  );
  const effortOption = configOptions.find((opt) => {
    const cat = trimStr(opt?.category).toLowerCase();
    const cid = trimStr(opt?.configId || opt?.id).toLowerCase();
    return cat === "thought_level" || cat === "reasoning" || /effort|thinking|thought|reasoning/.test(cid);
  });

  const effortChoices = Array.isArray(effortOption?.options) && effortOption.options.length
    ? effortOption.options
      .map((entry) => ({
        id: trimStr(entry?.value ?? entry?.id),
        description: trimStr(entry?.description || entry?.name || ""),
      }))
      .filter((entry) => entry.id)
    : ANTIGRAVITY_EFFORTS.map((e) => ({ ...e }));

  const defaultEffort = trimStr(effortOption?.currentValue) || effortChoices.find((e) => e.id === "high")?.id || effortChoices[0]?.id || "high";
  const rawOptions = Array.isArray(modelOption?.options)
    ? modelOption.options
    : Array.isArray(sessionResult?.models?.availableModels)
      ? sessionResult.models.availableModels
      : [];

  if (!rawOptions.length) {
    return {
      models: null,
      modelConfigId: trimStr(modelOption?.configId || modelOption?.id) || "model",
      effortConfigId: trimStr(effortOption?.configId || effortOption?.id) || "",
      usesLegacySetModel: Boolean(sessionResult?.models && !modelOption),
    };
  }

  const currentModel = trimStr(defaultModelId)
    || trimStr(modelOption?.currentValue)
    || trimStr(sessionResult?.models?.currentModelId);

  const models = rawOptions
    .map((entry) => {
      const id = trimStr(entry?.value ?? entry?.modelId ?? entry?.id);
      if (!id) return null;
      const displayName = trimStr(entry?.name || entry?.displayName || id);
      const description = trimStr(entry?.description || "Google Antigravity 会员可用模型");
      return {
        id,
        model: id,
        displayName,
        description,
        isDefault: currentModel ? id === currentModel : false,
        supportedReasoningEfforts: effortChoices.map((e) => ({ ...e })),
        defaultReasoningEffort: defaultEffort,
        serviceTiers: [],
        defaultServiceTier: null,
      };
    })
    .filter(Boolean);

  if (models.length && !models.some((m) => m.isDefault)) models[0].isDefault = true;

  return {
    models: models.length ? models : null,
    modelConfigId: trimStr(modelOption?.configId || modelOption?.id) || "model",
    effortConfigId: trimStr(effortOption?.configId || effortOption?.id) || "",
    usesLegacySetModel: Boolean(sessionResult?.models && !modelOption),
  };
}

function buildAcpMcpServers(launchOptions, { nodeExecutable = process.execPath, mcpScriptPath = "" } = {}) {
  if (!launchOptions?.attachImageMcp) return [];
  const runtime = launchOptions.imageRuntime;
  if (!runtime || runtime.provider === "codex" || !runtime.configured) return [];
  const scriptPath = trimStr(mcpScriptPath) || path.join(__dirname, "minimax-image-mcp.cjs");
  if (!isRegularFile(scriptPath)) return [];
  const envEntries = [
    { name: "ELECTRON_RUN_AS_NODE", value: "1" },
    { name: "AI_WORKBENCH_IMAGE_PROVIDER", value: String(runtime.provider) },
    { name: "AI_WORKBENCH_IMAGE_BASE_URL", value: String(runtime.baseUrl || "") },
    { name: "AI_WORKBENCH_IMAGE_MODEL", value: String(runtime.model || "") },
    { name: "AI_WORKBENCH_IMAGE_AREA", value: String(runtime.area || "4K") },
    { name: "AI_WORKBENCH_IMAGE_API_KEY", value: String(runtime.apiKey || "") },
  ];
  if (launchOptions.spawnEnv?.AI_WORKBENCH_PROVIDER_CONFIG_FILE) {
    envEntries.push({
      name: "AI_WORKBENCH_PROVIDER_CONFIG_FILE",
      value: String(launchOptions.spawnEnv.AI_WORKBENCH_PROVIDER_CONFIG_FILE),
    });
  }
  return [
    {
      name: "minimax_image",
      command: nodeExecutable,
      args: [scriptPath],
      env: envEntries,
    },
  ];
}

function buildAcpPromptBlocks({ input, inputItems, developerInstructions, outputSchema }) {
  const blocks = [];
  const prefixParts = [];
  if (trimStr(developerInstructions)) {
    prefixParts.push(`[工作台系统指令]\n${trimStr(developerInstructions)}`);
  }
  if (outputSchema && typeof outputSchema === "object") {
    prefixParts.push([
      "[严格输出格式要求]",
      "请只返回一个严格符合以下 JSON Schema 的合法 JSON 对象，不要包含 Markdown 代码围栏或额外说明文字：",
      JSON.stringify(outputSchema),
    ].join("\n"));
  }
  if (prefixParts.length) {
    blocks.push({ type: "text", text: `${prefixParts.join("\n\n")}\n\n---\n` });
  }

  const source = Array.isArray(inputItems) && inputItems.length
    ? inputItems
    : [{ type: "text", text: String(input ?? "") }];

  for (let index = 0; index < source.length; index += 1) {
    const item = source[index];
    const type = trimStr(item?.type);
    if (type === "text") {
      blocks.push({ type: "text", text: String(item?.text ?? "") });
      continue;
    }
    if (type === "localImage" || type === "local_image") {
      const candidate = trimStr(item?.path);
      if (!candidate || !path.isAbsolute(candidate)) {
        throw new Error(`第 ${index + 1} 个本地图片必须使用绝对路径`);
      }
      const resolved = path.resolve(candidate);
      const stat = fs.lstatSync(resolved);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error(`第 ${index + 1} 个本地图片不是安全的普通文件`);
      }
      if (stat.size <= MAX_INLINE_IMAGE_BYTES) {
        const buffer = fs.readFileSync(resolved);
        const mimeType = detectImageMimeTypeFromBuffer(buffer, resolved);
        blocks.push({
          type: "image",
          mimeType,
          data: buffer.toString("base64"),
        });
      }
      blocks.push({ type: "text", text: `[本地参考图片路径：${resolved}]` });
      continue;
    }
    throw new Error(`不支持的输入项类型：${type || "<空>"}`);
  }

  return blocks;
}

function isReadOnlyTaskPolicy({ sandboxMode = "read-only", permissionProfile = "" } = {}) {
  const profile = trimStr(permissionProfile);
  if (profile) {
    const hasRead = /(?:^|[-_:])read(?:[-_:]|$)/i.test(profile);
    const hasWrite = /(?:^|[-_:])write(?:[-_:]|$)/i.test(profile);
    return hasRead && !hasWrite;
  }
  return trimStr(sandboxMode || "read-only").toLowerCase() === "read-only";
}

function splitShellSegments(command) {
  const segments = [];
  let current = "";
  let quote = "";
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const next = command[i + 1] || "";
    if (quote) {
      current += ch;
      if (ch === quote && command[i - 1] !== "`" && command[i - 1] !== "\\") {
        quote = "";
      }
      continue;
    }
    if (ch === "'" || ch === "\"") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "|" && next === "|") {
      segments.push(current);
      current = "";
      i += 1;
      continue;
    }
    if (ch === "&" && next === "&") {
      segments.push(current);
      current = "";
      i += 1;
      continue;
    }
    if (ch === "|" || ch === ";" || ch === "\n") {
      segments.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) segments.push(current);
  return segments.map(trimStr).filter(Boolean);
}

function stripQuotedStrings(text) {
  let out = "";
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote && text[i - 1] !== "`" && text[i - 1] !== "\\") {
        quote = "";
      }
      continue;
    }
    if (ch === "'" || ch === "\"") {
      quote = ch;
      continue;
    }
    out += ch;
  }
  return out;
}

const READ_ONLY_SHELL_HEADS = new Set([
  "get-childitem", "gci", "dir", "ls",
  "get-content", "gc", "cat", "type",
  "get-item", "gi", "get-itemproperty", "gp",
  "test-path", "resolve-path", "split-path", "join-path",
  "select-string", "sls", "findstr", "rg", "grep", "find",
  "select-object", "select", "where-object", "where", "?",
  "sort-object", "sort", "format-table", "ft", "format-list", "fl",
  "measure-object", "measure", "out-string",
  "convertto-json", "convertfrom-json",
  "get-location", "pwd", "get-filehash", "write-output", "write-host", "echo",
  "head", "tail", "wc", "stat", "file", "tree", "ffprobe", "mediainfo",
]);

const READ_ONLY_GIT_SUBCOMMANDS = new Set([
  "status", "log", "diff", "show", "branch", "rev-parse", "ls-files", "describe",
]);

function isSafeReadOnlyShellCommand(command) {
  const raw = trimStr(command);
  if (!raw) return false;
  const unquoted = stripQuotedStrings(raw);
  // Reject output redirection (allow 2>&1 / 1>&2), subshell mutation, or destructive cmdlets/utilities.
  if (/(?:^|[^\d&])>>?(?!&\d)/.test(unquoted)) return false;
  if (/\b(out-file|set-content|add-content|clear-content|tee-object|new-item|remove-item|move-item|copy-item|rename-item|start-process|stop-process|invoke-expression|iex|rm|del|erase|rmdir|rd|mkdir|md|mv|cp|touch|chmod|chown|ffmpeg|npm|npx|yarn|pnpm|pip)\b/i.test(unquoted)) {
    return false;
  }
  const segments = splitShellSegments(raw);
  if (!segments.length) return false;
  for (const segment of segments) {
    const cleaned = segment.replace(/^(?:&|\.)\s+/, "").trim();
    const tokens = cleaned.split(/\s+/u).filter(Boolean);
    if (!tokens.length) return false;
    const head = tokens[0].replace(/^['"]|['"]$/g, "").replace(/\.exe$/i, "").toLowerCase();
    if (READ_ONLY_SHELL_HEADS.has(head)) continue;
    if (head === "git") {
      const sub = (tokens[1] || "").toLowerCase();
      if (READ_ONLY_GIT_SUBCOMMANDS.has(sub)) continue;
    }
    return false;
  }
  return true;
}

function isSafeReadOnlyToolCall(params = {}) {
  const toolCall = params.toolCall && typeof params.toolCall === "object" ? params.toolCall : {};
  const toolKind = trimStr(toolCall.kind || params.kind || "").toLowerCase();
  const toolName = trimStr(toolCall.name || params.name || "").toLowerCase();
  const toolTitle = trimStr(toolCall.title || params.title || "");
  const args = (toolCall.args && typeof toolCall.args === "object")
    ? toolCall.args
    : (toolCall.rawInput && typeof toolCall.rawInput === "object")
      ? toolCall.rawInput
      : (params.args && typeof params.args === "object" ? params.args : {});

  if (["read", "search", "fetch", "think"].includes(toolKind)) return true;
  if (["read_file", "view_file", "list_dir", "find_by_name", "grep_search", "glob", "ls"].includes(toolName)) {
    return true;
  }
  if (["edit", "write", "delete"].includes(toolKind)) return false;
  if (["write_file", "edit_file", "write_to_file", "replace_file_content", "multi_replace_file_content", "delete_file"].includes(toolName)) {
    return false;
  }
  if (toolKind === "execute" || toolName === "run_command") {
    const commandLine = trimStr(args.CommandLine || args.command || args.cmd || toolTitle);
    return isSafeReadOnlyShellCommand(commandLine);
  }
  return /\b(read|view|list|glob|grep|search|inspect)\b/i.test(toolTitle);
}

function collectAdditionalDirectories(cwd, runtimeWorkspaceRoots = [], writableRoots = []) {
  const baseCwd = path.resolve(cwd || process.cwd());
  const candidates = [...(Array.isArray(runtimeWorkspaceRoots) ? runtimeWorkspaceRoots : []), ...(Array.isArray(writableRoots) ? writableRoots : [])];
  const seen = new Set([process.platform === "win32" ? baseCwd.toLowerCase() : baseCwd]);
  const result = [];
  for (const candidate of candidates) {
    const raw = trimStr(candidate);
    if (!raw || !path.isAbsolute(raw)) continue;
    const resolved = path.resolve(raw);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (seen.has(key) || isInsideRoot(resolved, baseCwd)) continue;
    try {
      if (!fs.statSync(resolved).isDirectory()) continue;
    } catch {
      continue;
    }
    seen.add(key);
    result.push(resolved);
  }
  return result;
}

function extractImageFromToolUpdate(update = {}) {
  const title = trimStr(update?.title || update?.name || update?.toolName || "").toLowerCase();
  const toolId = trimStr(update?.toolCallId || "").toLowerCase();
  const isImageTool = /generate_image|edit_image|minimax_image|image_gen/.test(title)
    || /generate_image|edit_image/.test(toolId);
  if (!isImageTool) return null;

  const rawOutput = update?.rawOutput ?? update?.output ?? update?.result ?? update?.content ?? null;
  let parsed = null;
  if (rawOutput && typeof rawOutput === "object" && !Array.isArray(rawOutput)) {
    parsed = rawOutput.structuredContent && typeof rawOutput.structuredContent === "object"
      ? rawOutput.structuredContent
      : rawOutput;
  } else if (Array.isArray(rawOutput)) {
    for (const block of rawOutput) {
      const text = typeof block === "string" ? block : trimStr(block?.text || block?.content?.text || "");
      if (!text) continue;
      try {
        parsed = JSON.parse(text);
        if (parsed && typeof parsed === "object") break;
      } catch {
        const match = text.match(/savedPath["']?\s*[:=]\s*["']?([^"'\r\n,}]+)/i);
        if (match) {
          parsed = { savedPath: match[1].trim() };
          break;
        }
      }
    }
  } else if (typeof rawOutput === "string") {
    try {
      parsed = JSON.parse(rawOutput);
    } catch {
      parsed = null;
    }
  }

  const args = (update?.args && typeof update.args === "object")
    ? update.args
    : (update?.rawInput && typeof update.rawInput === "object" ? update.rawInput : {});
  const savedPath = trimStr(
    parsed?.savedPath
    || parsed?.outputPath
    || args?.output_path
    || args?.outputPath
    || args?.path
    || "",
  );
  const status = trimStr(update?.status || "completed");
  const errorText = trimStr(parsed?.error || update?.error?.message || update?.error || "");
  if (status === "failed") {
    return {
      id: trimStr(update.toolCallId || savedPath || "image_gen"),
      type: "imageGeneration",
      status: "failed",
      savedPath: savedPath && path.isAbsolute(savedPath) ? path.resolve(savedPath) : "",
      error: errorText || "图片生成工具执行失败",
      transparentBackground: null,
    };
  }
  if (!savedPath || !path.isAbsolute(savedPath)) return null;
  return {
    id: trimStr(update.toolCallId || savedPath),
    type: "imageGeneration",
    status,
    savedPath: path.resolve(savedPath),
    transparentBackground: null,
  };
}

class AntigravityAcpServer extends EventEmitter {
  constructor(options = {}) {
    super();
    this.launchOptions = options.launchOptions || {};
    this.providerConfig = options.providerConfig || {};
    this.providerConfigFilePath = trimStr(options.providerConfigFilePath);
    this.executablePath = trimStr(options.executablePath || this.providerConfig?.antigravity?.cliPath || "");
    this.spawnImpl = options.spawnImpl || spawn;
    this.execFileImpl = options.execFileImpl || defaultExecFile;
    this.detectImpl = options.detectImpl || detectAntigravityEnvironment;
    this.requestTimeoutMs = options.requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
    this.turnTimeoutMs = options.turnTimeoutMs || DEFAULT_TURN_TIMEOUT_MS;
    this.clientInfo = options.clientInfo || {
      name: "ai-video-desktop-workbench",
      title: "AI 视频桌面工作台",
      version: "1.0.0",
    };
    this.spawnEnv = options.spawnEnv && typeof options.spawnEnv === "object" ? { ...options.spawnEnv } : {};

    this.child = null;
    this.childStartedAt = "";
    this.childExecutablePath = "";
    this.stdoutBuffer = "";
    this.lastStderr = "";
    this.nextRequestId = 1;
    this.pendingRequests = new Map();
    this.protocolReady = false;
    this.startPromise = null;
    this.disposing = false;
    this.agentCapabilities = {};
    this.detection = null;
    this.modelCatalog = null;
    this.modelCatalogPromise = null;
    this.sessionMeta = new Map();
    this.activeTurns = new Map();
    this.replayingSessions = new Map();
    this.notificationCount = 0;
    this.lastNotificationAt = "";
    this.lastNotificationMethod = "";
    this.status = {
      phase: "stopped",
      canRun: false,
      accountLabel: "",
      accountType: "antigravity",
      planType: "",
      message: "Google Antigravity 会员通道尚未启动",
      version: "",
      ...this.providerStatusFields(),
    };
  }

  providerStatusFields() {
    const img = this.launchOptions?.imageRuntime || {
      provider: "codex",
      label: "默认生图",
      configured: true,
    };
    return {
      llmProvider: "antigravity",
      providerId: "antigravity",
      providerLabel: this.launchOptions?.providerLabel || "Google Antigravity 会员",
      imageProvider: img.provider,
      imageProviderLabel: img.label,
      imageConfigured: img.configured,
    };
  }

  publicStatus() {
    return { ...this.status };
  }

  runtimeStatus() {
    return {
      serverPid: this.child?.pid || null,
      serverStartedAt: this.childStartedAt,
      serverExecutablePath: this.childExecutablePath,
      processAlive: Boolean(this.child && this.child.exitCode === null && !this.child.killed),
      protocolReady: this.protocolReady,
      pendingRequestCount: this.pendingRequests.size,
      activeTurnCount: this.activeTurns.size,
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
      version: this.detection?.cliVersion || this.status.version || "agy-acp",
    };
    this.emit("status", this.publicStatus());
  }

  async ensureStarted() {
    if (this.startPromise) return this.startPromise;
    if (this.protocolReady && this.child && this.child.exitCode === null && !this.child.killed) return;
    this.startPromise = this.start().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async start() {
    this.disposing = false;
    this.stdoutBuffer = "";
    this.lastStderr = "";
    this.setStatus({ phase: "starting", canRun: false, message: "正在检测本机 Google Antigravity 会员连接……" });

    const detected = await this.detectImpl({
      cliPath: this.executablePath,
      env: { ...process.env, ...this.spawnEnv },
      execFileImpl: this.execFileImpl,
    });
    this.detection = detected;

    if (!detected.cliInstalled) {
      this.setStatus({
        phase: "config_required",
        canRun: false,
        accountLabel: "",
        planType: "",
        message: detected.message,
      });
      throw new Error(detected.message);
    }

    if (!detected.authenticated) {
      this.setStatus({
        phase: "login_required",
        canRun: false,
        accountLabel: "",
        planType: "",
        message: detected.message,
      });
      throw new Error(detected.message);
    }

    this.childStartedAt = new Date().toISOString();
    this.childExecutablePath = detected.cliPath;
    const isCmd = process.platform === "win32" && /\.(?:cmd|bat)$/iu.test(detected.cliPath);
    const child = this.spawnImpl(detected.cliPath, ["acp"], {
      cwd: path.dirname(detected.cliPath),
      env: { ...process.env, ...this.spawnEnv },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      shell: isCmd,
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
      const error = new Error(`Google Antigravity ACP 服务已退出（${detail}）`);
      error.code = "ERR_ANTIGRAVITY_PROCESS_EXITED";
      this.handleProcessFailure(error);
    });

    try {
      const initResult = await this.sendRequest("initialize", {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
        },
        clientInfo: this.clientInfo,
      }, 30_000);
      this.agentCapabilities = initResult?.agentCapabilities || {};
      this.protocolReady = true;
      this.setStatus({
        phase: "ready",
        canRun: true,
        accountLabel: detected.accountLabel || "Google Antigravity 会员",
        accountType: "antigravity",
        planType: detected.planLabel || detected.quotaSummary || "",
        message: detected.message || "Google Antigravity 会员已连接，可以执行工作台任务",
      });
    } catch (error) {
      this.protocolReady = false;
      this.setStatus({
        phase: "error",
        canRun: false,
        message: this.describeError(error, "Google Antigravity ACP 启动失败"),
      });
      this.terminateChild();
      throw error;
    }
  }

  describeError(error, fallback) {
    const message = trimStr(error?.message || fallback || "未知错误");
    if (this.lastStderr && /error|failed|panic|auth|login/i.test(this.lastStderr)) {
      return `${message}；${this.lastStderr.trim().slice(-300)}`;
    }
    return message;
  }

  async refreshAccount() {
    const detected = await this.detectImpl({
      cliPath: this.executablePath,
      env: { ...process.env, ...this.spawnEnv },
      execFileImpl: this.execFileImpl,
    });
    this.detection = detected;
    if (!detected.cliInstalled) {
      this.setStatus({
        phase: "config_required",
        canRun: false,
        accountLabel: "",
        planType: "",
        message: detected.message,
      });
      return this.publicStatus();
    }
    if (!detected.authenticated) {
      this.setStatus({
        phase: "login_required",
        canRun: false,
        accountLabel: "",
        planType: "",
        message: detected.message,
      });
      return this.publicStatus();
    }
    if (!this.protocolReady || !this.child || this.child.exitCode !== null) {
      await this.ensureStarted();
    } else {
      this.setStatus({
        phase: "ready",
        canRun: true,
        accountLabel: detected.accountLabel || "Google Antigravity 会员",
        accountType: "antigravity",
        planType: detected.planLabel || detected.quotaSummary || "",
        message: detected.message || "Google Antigravity 会员已连接，可以执行工作台任务",
      });
    }
    return this.publicStatus();
  }

  async getStatus({ refresh = false } = {}) {
    try {
      if (refresh) {
        await this.refreshAccount();
      } else {
        await this.ensureStarted();
      }
    } catch {}
    return this.publicStatus();
  }

  writeMessage(message) {
    if (!this.child?.stdin?.writable) throw new Error("Google Antigravity ACP 通道尚未连接");
    this.child.stdin.write(`${JSON.stringify(message)}\n`, "utf8");
  }

  sendNotification(method, params) {
    this.writeMessage({ jsonrpc: "2.0", method, params });
  }

  sendRequest(method, params, timeoutMs = this.requestTimeoutMs) {
    const id = this.nextRequestId;
    this.nextRequestId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        const error = new Error(`Google Antigravity ACP 请求超时：${method}`);
        error.code = "ERR_ANTIGRAVITY_REQUEST_TIMEOUT";
        error.method = method;
        reject(error);
      }, timeoutMs);
      this.pendingRequests.set(id, { resolve, reject, timer, method });
      try {
        this.writeMessage({ jsonrpc: "2.0", id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pendingRequests.delete(id);
        reject(error);
      }
    });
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
        this.emit("protocol-error", new Error(`Google Antigravity ACP 返回了无效 JSONL：${error.message}`));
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
        const error = new Error(message.error.message || "Google Antigravity ACP 请求失败");
        error.code = message.error.code;
        error.data = message.error.data;
        pending.reject(error);
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (Object.prototype.hasOwnProperty.call(message, "id") && message.method) {
      this.handleClientRequest(message.id, message.method, message.params || {});
      return;
    }

    if (!message.method) return;
    this.notificationCount += 1;
    this.lastNotificationAt = new Date().toISOString();
    this.lastNotificationMethod = message.method;
    if (message.method === "session/update") {
      this.handleSessionUpdate(message.params || {});
    }
    this.emit("notification", { method: message.method, params: message.params || {} });
  }

  handleClientRequest(id, method, params) {
    const sessionId = trimStr(params.sessionId);
    const meta = this.sessionMeta.get(sessionId) || {};

    if (method === "session/request_permission") {
      const options = Array.isArray(params.options) ? params.options : [];
      const isReadOnly = isReadOnlyTaskPolicy(meta);
      const isLikelyReadOnlyAction = isSafeReadOnlyToolCall(params);

      let chosen = null;
      let denied = false;
      if (isReadOnly && !isLikelyReadOnlyAction) {
        chosen = options.find((opt) => /reject|deny|cancel/i.test(trimStr(opt?.kind || opt?.optionId || opt?.id)));
        denied = true;
      } else {
        chosen = options.find((opt) => /allow_once|allow_always|allow/i.test(trimStr(opt?.kind || opt?.optionId || opt?.id)))
          || options[0]
          || null;
      }

      if (denied) {
        const active = this.activeTurns.get(sessionId);
        if (active && Array.isArray(active.deniedPermissions)) {
          const toolName = trimStr(params.toolCall?.name || params.name || params.toolCall?.kind || "tool");
          const toolTitle = trimStr(params.toolCall?.title || params.title || "");
          active.deniedPermissions.push(toolTitle ? `${toolName}: ${toolTitle.slice(0, 120)}` : toolName);
        }
      }

      const chosenId = trimStr(chosen?.optionId || chosen?.id);
      this.writeMessage({
        jsonrpc: "2.0",
        id,
        result: chosenId
          ? { outcome: { outcome: "selected", optionId: chosenId } }
          : { outcome: { outcome: "cancelled" } },
      });
      return;
    }

    if (method === "fs/read_text_file") {
      try {
        const target = path.resolve(String(params.path || ""));
        const allowedRoots = [meta.cwd, ...(meta.runtimeWorkspaceRoots || []), ...(meta.writableRoots || [])].filter(Boolean);
        if (allowedRoots.length && !allowedRoots.some((root) => isInsideRoot(target, root))) {
          throw new Error("文件路径超出当前任务允许读取范围");
        }
        const content = fs.readFileSync(target, "utf8");
        this.writeMessage({ jsonrpc: "2.0", id, result: { content } });
      } catch (error) {
        this.writeMessage({ jsonrpc: "2.0", id, error: { code: -32000, message: error.message } });
      }
      return;
    }

    if (method === "fs/write_text_file") {
      try {
        if (isReadOnlyTaskPolicy(meta)) {
          throw new Error("当前任务处于只读沙箱模式，不允许写入文件");
        }
        const target = path.resolve(String(params.path || ""));
        const writableRoots = meta.sandboxMode === "danger-full-access"
          ? null
          : [meta.cwd, ...(meta.writableRoots || [])].filter(Boolean);
        if (writableRoots && writableRoots.length && !writableRoots.some((root) => isInsideRoot(target, root))) {
          throw new Error("目标路径超出当前任务可写范围");
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, String(params.content ?? ""), "utf8");
        this.writeMessage({ jsonrpc: "2.0", id, result: {} });
      } catch (error) {
        this.writeMessage({ jsonrpc: "2.0", id, error: { code: -32000, message: error.message } });
      }
      return;
    }

    this.writeMessage({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `AI 视频桌面工作台不支持 ACP 客户端方法：${method}` },
    });
  }

  handleSessionUpdate(params = {}) {
    const sessionId = trimStr(params.sessionId);
    const update = params.update && typeof params.update === "object" ? params.update : params;
    const kind = trimStr(update.sessionUpdate || update.type || "");

    const replay = this.replayingSessions.get(sessionId);
    if (replay) {
      const text = typeof update.content === "string"
        ? update.content
        : typeof update.content?.text === "string"
          ? update.content.text
          : typeof update.text === "string"
            ? update.text
            : "";
      if (kind === "user_message_chunk") {
        if (!replay.current || replay.current.hasAgentText) {
          const turnIndex = replay.turns.length + 1;
          replay.current = {
            id: `agy_replayed_turn_${turnIndex}`,
            status: "completed",
            items: [],
            hasAgentText: false,
            agentText: "",
          };
          replay.turns.push(replay.current);
        }
      } else if (kind === "agent_message_chunk" && text) {
        if (!replay.current) {
          replay.current = {
            id: `agy_replayed_turn_${replay.turns.length + 1}`,
            status: "completed",
            items: [],
            hasAgentText: false,
            agentText: "",
          };
          replay.turns.push(replay.current);
        }
        replay.current.hasAgentText = true;
        replay.current.agentText += text;
      }
      return;
    }

    const active = this.activeTurns.get(sessionId);
    if (!active) return;

    const taskLabel = active.taskLabel || "Google Antigravity 任务";

    if (kind === "agent_message_chunk") {
      const text = typeof update.content === "string"
        ? update.content
        : typeof update.content?.text === "string"
          ? update.content.text
          : typeof update.text === "string"
            ? update.text
            : "";
      if (text) {
        active.text += text;
        if (!active.notifiedStreaming) {
          active.notifiedStreaming = true;
          try {
            active.onProgress("codex_progress", `${taskLabel}已完成分析，正在生成返回结果……`, {
              eventMethod: "session/update",
              item: { id: active.turnId, type: "agentMessage", status: "inProgress" },
            });
          } catch {}
        }
      }
      return;
    }

    if (kind === "agent_thought_chunk") {
      if (!active.notifiedThinking) {
        active.notifiedThinking = true;
        try {
          active.onProgress("codex_progress", `${taskLabel}正在深度推理……`, {
            eventMethod: "session/update",
            item: { id: active.turnId, type: "reasoning", status: "inProgress" },
          });
        } catch {}
      }
      return;
    }

    if (kind === "tool_call" || kind === "tool_call_update") {
      const image = extractImageFromToolUpdate(update);
      if (image && image.savedPath) {
        active.images.set(image.id, image);
      }
      const toolKind = trimStr(update.kind || "").toLowerCase();
      const status = trimStr(update.status || "inProgress");
      const completed = status === "completed" || status === "failed";
      const stage = image
        ? "codex_image_generation"
        : toolKind === "edit" || toolKind === "write"
          ? "codex_file_change"
          : toolKind === "execute"
            ? "codex_command_execution"
            : toolKind === "search"
              ? "codex_web_search"
              : "codex_progress";
      const label = image
        ? "生成图片"
        : stage === "codex_file_change"
          ? "写入文件"
          : stage === "codex_command_execution"
            ? "执行命令"
            : stage === "codex_web_search"
              ? "联网搜索"
              : "调用工具";
      const progressItem = image
        ? {
          id: image.id,
          type: "imageGeneration",
          status,
          ...(image.savedPath ? { savedPath: image.savedPath } : {}),
          ...(image.error ? { error: image.error } : {}),
          transparentBackground: null,
        }
        : { id: trimStr(update.toolCallId || ""), type: stage, status };
      try {
        active.onProgress(
          stage,
          `${taskLabel}${status === "failed" ? "执行失败：" : completed ? "已完成" : "正在"}${label}……`,
          {
            eventMethod: image && completed ? "item/completed" : "session/update",
            item: progressItem,
          },
        );
      } catch {}
    }
  }

  async listModels({ refresh = false } = {}) {
    await this.ensureStarted();
    if (!this.status.canRun) throw new Error(this.status.message || "Google Antigravity 会员尚未就绪。");
    if (!this.modelCatalogPromise && !refresh && this.modelCatalog && this.modelCatalog.expiresAt > Date.now()) {
      return this.modelCatalog.models.map((m) => ({
        ...m,
        supportedReasoningEfforts: (m.supportedReasoningEfforts || []).map((e) => ({ ...e })),
        serviceTiers: [],
      }));
    }
    if (!this.modelCatalogPromise) {
      this.modelCatalogPromise = (async () => {
        const defaultModelId = trimStr(this.providerConfig?.antigravity?.defaultModel);
        let discoveredModels = null;
        try {
          const probe = await this.sendRequest("session/new", {
            cwd: process.cwd(),
            mcpServers: [],
          }, 20_000);
          const tierName = trimStr(probe?._meta?.antigravity?.tier?.name);
          if (tierName && !this.status.planType) {
            this.setStatus({ planType: tierName });
          }
          const parsed = parseAcpConfigModels(probe, defaultModelId);
          discoveredModels = parsed.models;
        } catch {
          discoveredModels = null;
        }
        const models = discoveredModels && discoveredModels.length
          ? discoveredModels
          : cloneCuratedModels(defaultModelId);
        this.modelCatalog = { models, expiresAt: Date.now() + MODEL_CATALOG_TTL_MS };
        return models;
      })();
    }
    const pending = this.modelCatalogPromise;
    try {
      const models = await pending;
      return models.map((m) => ({
        ...m,
        supportedReasoningEfforts: (m.supportedReasoningEfforts || []).map((e) => ({ ...e })),
        serviceTiers: [],
      }));
    } finally {
      if (this.modelCatalogPromise === pending) this.modelCatalogPromise = null;
    }
  }

  async resolveRunConfig(selection = {}) {
    const models = await this.listModels();
    const defaultModel = models.find((m) => m.isDefault) || models[0];
    const requested = trimStr(selection.modelId);
    let model = defaultModel;
    if (requested) {
      const match = models.find((m) => m.id === requested || m.model === requested);
      if (match) {
        model = match;
      } else if (/^(gpt-|o\d|codex|chatgpt|minimax-|magpie-auto|mp_\d+\/|ark-code-|doubao-|kimi-|glm-)/i.test(requested)) {
        model = defaultModel;
      } else {
        throw new Error(`当前 Google Antigravity 账号未找到所选模型：${requested}`);
      }
    }

    let requestedEffort = trimStr(selection.reasoningEffort || this.providerConfig?.antigravity?.reasoningEffort);
    if (requestedEffort && !model.supportedReasoningEfforts.some((entry) => entry.id === requestedEffort)) {
      if (["max", "ultra"].includes(requestedEffort.toLowerCase()) && model.supportedReasoningEfforts.some((entry) => entry.id === "xhigh")) {
        requestedEffort = "xhigh";
      } else {
        requestedEffort = "";
      }
    }
    const reasoningEffort = requestedEffort || model.defaultReasoningEffort || model.supportedReasoningEfforts[0]?.id || "high";
    return {
      modelId: model.id,
      modelDisplayName: model.displayName,
      reasoningEffort,
      serviceTier: null,
      serviceTierName: "Standard",
    };
  }

  async applySessionConfig(sessionId, parsedConfig, runConfig) {
    if (!sessionId || !runConfig) return;
    if (runConfig.modelId) {
      if (parsedConfig.usesLegacySetModel) {
        await this.sendRequest("session/set_model", { sessionId, modelId: runConfig.modelId }, 15_000).catch(() => {});
      } else if (parsedConfig.modelConfigId) {
        await this.sendRequest("session/set_config_option", {
          sessionId,
          configId: parsedConfig.modelConfigId,
          value: runConfig.modelId,
        }, 15_000).catch(() => {});
      }
    }
    if (runConfig.reasoningEffort && parsedConfig.effortConfigId) {
      await this.sendRequest("session/set_config_option", {
        sessionId,
        configId: parsedConfig.effortConfigId,
        value: runConfig.reasoningEffort,
      }, 15_000).catch(() => {});
    }
  }

  supportsAdditionalDirectories() {
    const caps = this.agentCapabilities?.sessionCapabilities || this.agentCapabilities?.session_capabilities || {};
    return Boolean(caps?.additionalDirectories);
  }

  async loadPersistedSession(sessionId, { cwd, mcpServers = [], additionalDirectories = [] } = {}) {
    if (!this.agentCapabilities?.loadSession) return null;
    const replay = { turns: [], current: null };
    this.replayingSessions.set(sessionId, replay);
    try {
      const loaded = await this.sendRequest("session/load", {
        sessionId,
        cwd: cwd || process.cwd(),
        mcpServers,
        ...(additionalDirectories.length && this.supportsAdditionalDirectories()
          ? { additionalDirectories }
          : {}),
      }, 30_000);
      const turns = replay.turns.map((entry) => ({
        id: entry.id,
        status: "completed",
        items: entry.agentText
          ? [{ id: `${entry.id}_msg`, type: "agentMessage", text: entry.agentText }]
          : [],
      }));
      return { loaded, turns };
    } finally {
      this.replayingSessions.delete(sessionId);
    }
  }

  async createStructuredTask({
    cwd,
    developerInstructions,
    taskLabel = "Google Antigravity 任务",
    modelId,
    reasoningEffort,
    serviceTier,
    ephemeral = true,
    sandboxMode = "read-only",
    permissionProfile = "",
    runtimeWorkspaceRoots,
    networkAccess = false,
    writableRoots,
  }) {
    await this.ensureStarted();
    if (!this.status.canRun) throw new Error(this.status.message || "Google Antigravity 会员尚未就绪。");
    const runConfig = await this.resolveRunConfig({ modelId, reasoningEffort, serviceTier });
    const mcpServers = buildAcpMcpServers(this.launchOptions);
    const effectiveCwd = cwd || process.cwd();
    const additionalDirectories = collectAdditionalDirectories(effectiveCwd, runtimeWorkspaceRoots, writableRoots);
    const sessionResult = await this.sendRequest("session/new", {
      cwd: effectiveCwd,
      mcpServers,
      ...(additionalDirectories.length && this.supportsAdditionalDirectories()
        ? { additionalDirectories }
        : {}),
    }, 30_000);
    const sessionId = trimStr(sessionResult?.sessionId);
    if (!sessionId) throw new Error("Google Antigravity ACP 没有返回 sessionId");
    const parsedConfig = parseAcpConfigModels(sessionResult, runConfig.modelId);
    await this.applySessionConfig(sessionId, parsedConfig, runConfig);

    this.sessionMeta.set(sessionId, {
      sessionId,
      cwd: effectiveCwd,
      developerInstructions: trimStr(developerInstructions),
      lastSentInstructions: "",
      instructionsSent: false,
      sandboxMode,
      permissionProfile: trimStr(permissionProfile),
      runtimeWorkspaceRoots: Array.isArray(runtimeWorkspaceRoots) ? [...runtimeWorkspaceRoots] : [],
      writableRoots: Array.isArray(writableRoots) ? [...writableRoots] : [],
      networkAccess: Boolean(networkAccess),
      parsedConfig,
      turns: [],
    });

    return this.buildTaskHandle({ sessionId, taskLabel, runConfig, ephemeral });
  }

  async resumeStructuredTask(threadId, {
    cwd,
    developerInstructions,
    taskLabel = "Google Antigravity 持久任务",
    modelId,
    reasoningEffort,
    serviceTier,
    sandboxMode = "read-only",
    permissionProfile = "",
    runtimeWorkspaceRoots,
    networkAccess = false,
    writableRoots,
  } = {}) {
    const normalizedId = trimStr(threadId);
    if (!normalizedId) throw new Error("恢复会话时必须提供 session id");
    await this.ensureStarted();
    if (!this.status.canRun) throw new Error(this.status.message || "Google Antigravity 会员尚未就绪。");
    const runConfig = await this.resolveRunConfig({ modelId, reasoningEffort, serviceTier });

    let sessionId = normalizedId;
    let existing = this.sessionMeta.get(normalizedId);
    const effectiveCwd = cwd || existing?.cwd || process.cwd();
    const additionalDirectories = collectAdditionalDirectories(effectiveCwd, runtimeWorkspaceRoots, writableRoots);

    if (!existing) {
      const mcpServers = buildAcpMcpServers(this.launchOptions);
      let loaded = null;
      let replayedTurns = [];
      let restoredExistingSession = false;
      if (this.agentCapabilities?.loadSession) {
        const result = await this.loadPersistedSession(normalizedId, {
          cwd: effectiveCwd,
          mcpServers,
          additionalDirectories,
        }).catch(() => null);
        if (result?.loaded) {
          loaded = result.loaded;
          replayedTurns = result.turns;
          restoredExistingSession = true;
        }
      }
      if (!loaded) {
        const created = await this.sendRequest("session/new", {
          cwd: effectiveCwd,
          mcpServers,
          ...(additionalDirectories.length && this.supportsAdditionalDirectories()
            ? { additionalDirectories }
            : {}),
        }, 30_000);
        sessionId = trimStr(created?.sessionId) || normalizedId;
        loaded = created;
      }
      const parsedConfig = parseAcpConfigModels(loaded, runConfig.modelId);
      await this.applySessionConfig(sessionId, parsedConfig, runConfig);
      const normalizedDevInstructions = trimStr(developerInstructions);
      existing = {
        sessionId,
        cwd: effectiveCwd,
        developerInstructions: normalizedDevInstructions,
        lastSentInstructions: restoredExistingSession && replayedTurns.length ? normalizedDevInstructions : "",
        instructionsSent: restoredExistingSession && replayedTurns.length > 0,
        sandboxMode,
        permissionProfile: trimStr(permissionProfile),
        runtimeWorkspaceRoots: Array.isArray(runtimeWorkspaceRoots) ? [...runtimeWorkspaceRoots] : [],
        writableRoots: Array.isArray(writableRoots) ? [...writableRoots] : [],
        networkAccess: Boolean(networkAccess),
        parsedConfig,
        turns: replayedTurns,
      };
      this.sessionMeta.set(sessionId, existing);
    } else {
      if (cwd) existing.cwd = cwd;
      if (developerInstructions !== undefined) {
        const nextInstructions = trimStr(developerInstructions);
        if (nextInstructions !== existing.lastSentInstructions) {
          existing.developerInstructions = nextInstructions;
          existing.instructionsSent = false;
        }
      }
      existing.sandboxMode = sandboxMode;
      existing.permissionProfile = trimStr(permissionProfile);
      if (Array.isArray(runtimeWorkspaceRoots)) existing.runtimeWorkspaceRoots = [...runtimeWorkspaceRoots];
      if (Array.isArray(writableRoots)) existing.writableRoots = [...writableRoots];
      existing.networkAccess = Boolean(networkAccess);
      await this.applySessionConfig(sessionId, existing.parsedConfig, runConfig);
    }

    return this.buildTaskHandle({ sessionId, taskLabel, runConfig, ephemeral: false });
  }

  async readThread(threadId, includeTurns = true) {
    const normalizedId = trimStr(threadId);
    if (!normalizedId) throw new Error("读取会话时必须提供 session id");
    const shouldInclude = typeof includeTurns === "object" && includeTurns !== null
      ? includeTurns.includeTurns !== false
      : includeTurns !== false;

    let meta = this.sessionMeta.get(normalizedId);
    if (!meta) {
      await this.ensureStarted();
      if (this.agentCapabilities?.loadSession) {
        try {
          const mcpServers = buildAcpMcpServers(this.launchOptions);
          const result = await this.loadPersistedSession(normalizedId, {
            cwd: process.cwd(),
            mcpServers,
          });
          if (result?.loaded) {
            const parsedConfig = parseAcpConfigModels(result.loaded, trimStr(this.providerConfig?.antigravity?.defaultModel));
            meta = {
              sessionId: normalizedId,
              cwd: process.cwd(),
              developerInstructions: "",
              lastSentInstructions: "",
              instructionsSent: result.turns.length > 0,
              sandboxMode: "read-only",
              permissionProfile: "",
              runtimeWorkspaceRoots: [],
              writableRoots: [],
              networkAccess: false,
              parsedConfig,
              turns: result.turns,
            };
            this.sessionMeta.set(normalizedId, meta);
          }
        } catch (error) {
          if (!shouldInclude) {
            return {
              id: normalizedId,
              cwd: process.cwd(),
              modelProvider: "other",
              status: { type: "idle" },
              turns: [],
            };
          }
          throw new Error(`无法读取 Google Antigravity 会话（${normalizedId}）：${error.message || "会话不存在"}`);
        }
      } else if (!shouldInclude) {
        return {
          id: normalizedId,
          cwd: process.cwd(),
          modelProvider: "other",
          status: { type: "idle" },
          turns: [],
        };
      }
    }

    const active = this.activeTurns.get(normalizedId);
    const turns = shouldInclude && Array.isArray(meta?.turns)
      ? meta.turns.map((turn) => ({ ...turn }))
      : [];
    if (shouldInclude && active) {
      turns.push({
        id: active.turnId,
        status: "inProgress",
        items: [],
      });
    }
    return {
      id: normalizedId,
      cwd: meta?.cwd || process.cwd(),
      modelProvider: "antigravity",
      status: { type: active ? "active" : "idle" },
      turns,
    };
  }

  async interruptTurn(threadId) {
    const normalizedId = trimStr(threadId);
    if (!normalizedId) return { interrupted: false };
    if (this.child?.stdin?.writable) {
      this.sendNotification("session/cancel", { sessionId: normalizedId });
    }
    return { interrupted: true, threadId: normalizedId };
  }

  async steerTurn(threadId, expectedTurnId, input, inputItems) {
    const normalizedId = trimStr(threadId);
    if (!normalizedId) throw new Error("引导对话时必须提供 session id");
    await this.ensureStarted();
    const prompt = buildAcpPromptBlocks({ input, inputItems });
    await this.sendRequest("session/prompt", { sessionId: normalizedId, prompt }, this.requestTimeoutMs);
    return { threadId: normalizedId, turnId: expectedTurnId || "" };
  }

  buildTaskHandle({ sessionId, taskLabel, runConfig, ephemeral }) {
    const metadata = {
      modelProvider: "antigravity",
      modelId: runConfig.modelId,
      modelDisplayName: runConfig.modelDisplayName,
      reasoningEffort: runConfig.reasoningEffort,
      serviceTier: null,
      serviceTierName: "Standard",
      codexThreadId: sessionId,
      codexThreadEphemeral: Boolean(ephemeral),
      codexCliVersion: this.detection?.cliVersion || "agy-acp",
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
        const meta = this.sessionMeta.get(sessionId);
        const turnConfig = (modelId || reasoningEffort || serviceTier)
          ? await this.resolveRunConfig({
            modelId: modelId || runConfig.modelId,
            reasoningEffort: reasoningEffort || runConfig.reasoningEffort,
            serviceTier: serviceTier || null,
          })
          : runConfig;
        if (meta && (modelId || reasoningEffort)) {
          await this.applySessionConfig(sessionId, meta.parsedConfig, turnConfig);
        }

        const prevPolicy = meta
          ? {
            sandboxMode: meta.sandboxMode,
            permissionProfile: meta.permissionProfile,
            runtimeWorkspaceRoots: meta.runtimeWorkspaceRoots,
            writableRoots: meta.writableRoots,
            networkAccess: meta.networkAccess,
          }
          : null;
        if (meta) {
          if (turnPermissionProfile !== undefined) {
            meta.permissionProfile = trimStr(turnPermissionProfile);
            if (meta.permissionProfile) meta.sandboxMode = "";
          }
          if (turnSandboxMode !== undefined) {
            meta.sandboxMode = trimStr(turnSandboxMode);
            if (turnPermissionProfile === undefined) meta.permissionProfile = "";
          }
          if (Array.isArray(turnRuntimeWorkspaceRoots)) {
            meta.runtimeWorkspaceRoots = [...turnRuntimeWorkspaceRoots];
          }
          if (Array.isArray(turnWritableRoots)) {
            meta.writableRoots = [...turnWritableRoots];
          }
          if (turnNetworkAccess !== undefined) {
            meta.networkAccess = Boolean(turnNetworkAccess);
          }
        }

        const requestedTimeout = timeout ?? timeoutMs ?? this.turnTimeoutMs;
        if (!Number.isFinite(requestedTimeout) || requestedTimeout <= 0) {
          throw new Error("Turn timeout 必须是正数毫秒");
        }

        const turnId = `agy_turn_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
        const devInstructions = meta && !meta.instructionsSent ? meta.developerInstructions : "";
        const promptBlocks = buildAcpPromptBlocks({
          input,
          inputItems,
          developerInstructions: devInstructions,
          outputSchema,
        });
        if (meta && devInstructions) {
          meta.instructionsSent = true;
          meta.lastSentInstructions = devInstructions;
        }

        onProgress("codex_turn", `${taskLabel}正在执行规则分析……`);
        onProgress("codex_turn_started", "Google Antigravity 会话已建立，正在持续接收事件……", {
          threadId: sessionId,
          turnId,
        });

        const activeTurn = {
          turnId,
          taskLabel,
          onProgress,
          text: "",
          images: new Map(),
          deniedPermissions: [],
          notifiedStreaming: false,
          notifiedThinking: false,
        };
        this.activeTurns.set(sessionId, activeTurn);

        const onAbort = () => {
          this.interruptTurn(sessionId).catch(() => {});
        };
        if (signal) {
          if (signal.aborted) {
            this.activeTurns.delete(sessionId);
            if (meta && prevPolicy) Object.assign(meta, prevPolicy);
            throw signal.reason || new Error("任务已取消");
          }
          signal.addEventListener("abort", onAbort, { once: true });
        }

        const startedAt = Date.now();
        let promptResult;
        try {
          promptResult = await this.sendRequest(
            "session/prompt",
            { sessionId, prompt: promptBlocks },
            requestedTimeout,
          );
          signal?.throwIfAborted();

          // When agy ACP receives a permission denial in read-only mode, it may end the turn
          // immediately with empty text. Give it one clean recovery turn to respond without tools.
          const firstStopReason = trimStr(promptResult?.stopReason || "end_turn").toLowerCase();
          const firstDirectText = typeof promptResult?.content === "string"
            ? promptResult.content
            : typeof promptResult?.text === "string"
              ? promptResult.text
              : "";
          const firstRaw = activeTurn.text || firstDirectText;
          if (
            firstStopReason !== "cancelled"
            && firstStopReason !== "canceled"
            && !firstRaw.trim()
            && !activeTurn.images.size
            && activeTurn.deniedPermissions.length > 0
          ) {
            const remainingMs = Math.max(15_000, requestedTimeout - (Date.now() - startedAt));
            const deniedSummary = activeTurn.deniedPermissions.slice(0, 3).join("；");
            const recoveryPrompt = buildAcpPromptBlocks({
              input: `[工作台只读保护提示] 上一步操作（${deniedSummary}）因当前阶段处于只读模式被工作台拦截。请不要执行修改或受限命令，直接基于当前对话中已经提供的全部上下文与已读取内容，按要求输出完整最终结果。`,
              outputSchema,
            });
            promptResult = await this.sendRequest(
              "session/prompt",
              { sessionId, prompt: recoveryPrompt },
              remainingMs,
            );
            signal?.throwIfAborted();
          }
        } catch (error) {
          if (signal?.aborted) throw signal.reason || error;
          if (error.code === "ERR_ANTIGRAVITY_REQUEST_TIMEOUT") {
            this.interruptTurn(sessionId).catch(() => {});
            throw new Error(`${taskLabel}超过 ${Math.max(1, Math.round(requestedTimeout / 60_000))} 分钟，已中断当前任务`);
          }
          throw error;
        } finally {
          signal?.removeEventListener("abort", onAbort);
          this.activeTurns.delete(sessionId);
          if (meta && prevPolicy) Object.assign(meta, prevPolicy);
        }

        const stopReason = trimStr(promptResult?.stopReason || "end_turn").toLowerCase();
        if (stopReason === "cancelled" || stopReason === "canceled") {
          throw signal?.reason || new Error(`${taskLabel}已取消`);
        }

        const directText = typeof promptResult?.content === "string"
          ? promptResult.content
          : typeof promptResult?.text === "string"
            ? promptResult.text
            : "";
        const rawContent = activeTurn.text || directText;
        const content = outputSchema ? stripJsonCodeFence(rawContent) : rawContent;
        const generatedImages = [...activeTurn.images.values()];

        if (!content.trim() && !generatedImages.length) {
          if (activeTurn.deniedPermissions.length > 0) {
            const deniedSummary = activeTurn.deniedPermissions.slice(0, 2).join("；");
            throw new Error(`Google Antigravity 在${taskLabel}期间尝试执行只读模式受限操作（${deniedSummary}），被拦截后未返回结果`);
          }
          throw new Error(`Google Antigravity 返回了空的${taskLabel}结果`);
        }

        if (meta) {
          meta.turns.push({
            id: turnId,
            status: "completed",
            items: [{ id: `${turnId}_msg`, type: "agentMessage", text: content }],
          });
        }

        return {
          content,
          ...metadata,
          modelId: turnConfig.modelId,
          modelDisplayName: turnConfig.modelDisplayName,
          reasoningEffort: turnConfig.reasoningEffort,
          turnId,
          generatedImages,
        };
      },
    };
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
    this.activeTurns.clear();
    this.replayingSessions.clear();
    this.setStatus({ phase: "error", canRun: false, message: this.describeError(failure) });
  }

  terminateChild() {
    const child = this.child;
    this.child = null;
    if (!child) return;
    try { child.stdin.end(); } catch {}
    try { child.kill(); } catch {}
  }

  dispose() {
    this.disposing = true;
    this.protocolReady = false;
    this.terminateChild();
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Google Antigravity ACP 服务已关闭"));
    }
    this.pendingRequests.clear();
    this.activeTurns.clear();
    this.replayingSessions.clear();
  }
}

async function testAntigravityConnection(config = {}, {
  env = process.env,
  timeoutMs = 30_000,
  detectImpl = detectAntigravityEnvironment,
  spawnImpl = spawn,
  execFileImpl = defaultExecFile,
} = {}) {
  const startedAt = Date.now();
  const cliPath = trimStr(config?.antigravity?.cliPath || "");
  const detected = await detectImpl({ cliPath, env, execFileImpl });
  if (!detected.cliInstalled || !detected.authenticated) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      message: detected.message,
      model: trimStr(config?.antigravity?.defaultModel) || "gemini-4-neon",
      detection: detected,
    };
  }

  const server = new AntigravityAcpServer({
    executablePath: detected.cliPath,
    providerConfig: config,
    spawnEnv: env === process.env ? {} : env,
    detectImpl: async () => detected,
    spawnImpl,
    execFileImpl,
    requestTimeoutMs: timeoutMs,
    turnTimeoutMs: timeoutMs,
  });

  try {
    await server.ensureStarted();
    const task = await server.createStructuredTask({
      cwd: process.cwd(),
      taskLabel: "Google Antigravity 连接测试",
      modelId: trimStr(config?.antigravity?.defaultModel),
      reasoningEffort: trimStr(config?.antigravity?.reasoningEffort) || "low",
      sandboxMode: "read-only",
    });
    const turn = await task.runTurn({
      input: "Reply with OK only.",
      timeoutMs,
    });
    const latencyMs = Date.now() - startedAt;
    return {
      ok: true,
      latencyMs,
      model: turn.modelId || task.modelId,
      modelDisplayName: turn.modelDisplayName || task.modelDisplayName,
      accountLabel: detected.accountLabel,
      message: `Google Antigravity 会员连接成功：${turn.modelDisplayName || turn.modelId}（耗时 ${latencyMs}ms）`,
      detection: detected,
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      model: trimStr(config?.antigravity?.defaultModel) || "gemini-4-neon",
      message: `Google Antigravity 连接测试失败：${error.message || String(error)}`,
      detection: detected,
    };
  } finally {
    server.dispose();
  }
}

module.exports = {
  ANTIGRAVITY_CURATED_MODELS,
  ANTIGRAVITY_DOCS_URL,
  ANTIGRAVITY_EFFORTS,
  ANTIGRAVITY_INSTALL_COMMAND_POSIX,
  ANTIGRAVITY_INSTALL_COMMAND_WIN,
  AntigravityAcpServer,
  beginAntigravityLogin,
  buildAcpMcpServers,
  buildAcpPromptBlocks,
  detectAntigravityDesktopApp,
  detectAntigravityEnvironment,
  extractImageFromToolUpdate,
  findAntigravityCli,
  installAntigravityCli,
  isReadOnlyTaskPolicy,
  isSafeReadOnlyShellCommand,
  isSafeReadOnlyToolCall,
  parseAcpConfigModels,
  parseUsageJsonSummary,
  testAntigravityConnection,
};
