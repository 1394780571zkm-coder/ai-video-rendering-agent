const crypto = require("node:crypto");
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { promisify } = require("node:util");

const { atomicWriteJson } = require("./unit-render-harness.cjs");

const execFileAsync = promisify(execFile);
const PROCESS_IDENTITY_CACHE_MS = 2_000;
const processIdentityCache = new Map();

const ATOMIC_TASK_LEASE_FILENAME = "worker-lease.json";
const ATOMIC_TASK_LEASE_LOCK_FILENAME = ".worker-lease.lock";
const ATOMIC_TASK_LAUNCH_LOCK_FILENAME = ".worker-launch.lock";
const ATOMIC_TASK_LOG_DIRECTORY = "运行日志";
const ATOMIC_TASK_STDOUT_FILENAME = "worker.stdout.log";
const ATOMIC_TASK_STDERR_FILENAME = "worker.stderr.log";
const DEFAULT_LEASE_DURATION_MS = 30_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 5_000;
const DEFAULT_LAUNCH_LOCK_STALE_MS = 30_000;
const DEFAULT_LEASE_LOCK_TIMEOUT_MS = 5_000;
const DEFAULT_LEASE_LOCK_STALE_MS = 10_000;
const MAX_LAUNCH_LOCK_AGE_MS = 2 * 60_000;
const MAX_LEASE_LOCK_AGE_MS = 30_000;
const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled", "stopped"]);

function isoTime(value = Date.now()) {
  return new Date(value).toISOString();
}

function positiveMilliseconds(value, fallback, fieldName) {
  const normalized = value === undefined || value === null ? fallback : Number(value);
  if (!Number.isFinite(normalized) || normalized <= 0) throw new Error(`${fieldName} 必须是正数毫秒`);
  return Math.round(normalized);
}

function normalizePid(value, fieldName = "pid") {
  const normalized = Number(value);
  if (!Number.isInteger(normalized) || normalized <= 0) throw new Error(`${fieldName} 必须是正整数`);
  return normalized;
}

function normalizeInstanceId(value) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error("worker instanceId 不能为空");
  if (normalized.length > 200) throw new Error("worker instanceId 过长");
  return normalized;
}

function normalizeStatus(value, fallback = "running") {
  const normalized = String(value || fallback).trim().toLowerCase();
  if (!normalized || normalized.length > 80 || !/^[a-z][a-z0-9_-]*$/.test(normalized)) {
    throw new Error(`worker 状态无效：${value}`);
  }
  return normalized;
}

function normalizeTaskRoot(value) {
  const candidate = String(value || "").trim();
  if (!candidate || !path.isAbsolute(candidate)) throw new Error("atomic taskRoot 必须是绝对路径");
  const resolved = path.resolve(candidate);
  if (resolved === path.parse(resolved).root) throw new Error("atomic taskRoot 不能是磁盘根目录");
  return resolved;
}

function normalizeWorkerArgs(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error("workerArgs 必须是数组");
  return value.map((entry) => {
    if (!["string", "number", "boolean"].includes(typeof entry)) {
      throw new Error("workerArgs 只能包含字符串、数字或布尔值");
    }
    return String(entry);
  });
}

function normalizeAdditionalEnv(value) {
  if (value === undefined || value === null) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("worker env 必须是对象");
  const result = {};
  for (const [key, rawValue] of Object.entries(value)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`worker 环境变量名无效：${key}`);
    if (rawValue === undefined || rawValue === null) continue;
    if (!["string", "number", "boolean"].includes(typeof rawValue)) {
      throw new Error(`worker 环境变量 ${key} 只能是字符串、数字或布尔值`);
    }
    result[key] = String(rawValue);
  }
  return result;
}

async function ensureOrdinaryFileOrMissing(targetPath, label) {
  const stat = await fsp.lstat(targetPath).catch((error) => {
    if (error?.code === "ENOENT") return null;
    throw error;
  });
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new Error(`${label} 不是普通文件：${targetPath}`);
}

async function removePathWithRetries(targetPath, attempts = 6) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await fsp.rm(targetPath, { force: true });
      return true;
    } catch (error) {
      lastError = error;
      if (!["EACCES", "EBUSY", "EPERM"].includes(error?.code)) break;
      await new Promise((resolve) => setTimeout(resolve, 15 * (2 ** attempt)));
    }
  }
  return lastError ? false : true;
}

async function releaseOwnedLockWithRetries(lockPath, token, readLock) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const existing = await readLock(lockPath).catch(() => null);
    if (!existing || existing.value?.token !== token) return true;
    if (await removePathWithRetries(lockPath, 1)) return true;
    await new Promise((resolve) => setTimeout(resolve, 15 * (2 ** attempt)));
  }
  try {
    await fsp.writeFile(lockPath, `${JSON.stringify({
      token,
      ownerPid: 0,
      createdAt: "1970-01-01T00:00:00.000Z",
      releaseFailedAt: isoTime(),
    }, null, 2)}\n`, "utf8");
  } catch {
    // Acquisition also has a maximum critical-section age, so a live PID cannot poison this lock forever.
  }
  return false;
}

function leasePathFor(taskRoot) {
  return path.join(normalizeTaskRoot(taskRoot), ATOMIC_TASK_LEASE_FILENAME);
}

function lockPathFor(taskRoot) {
  return path.join(normalizeTaskRoot(taskRoot), ATOMIC_TASK_LAUNCH_LOCK_FILENAME);
}

async function ensureTaskRoot(taskRoot) {
  const resolved = normalizeTaskRoot(taskRoot);
  await fsp.mkdir(resolved, { recursive: true });
  const stat = await fsp.lstat(resolved);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`atomic taskRoot 不是普通目录：${resolved}`);
  return resolved;
}

async function ensureWorkerFile(workerPath) {
  const candidate = String(workerPath || "").trim();
  if (!candidate || !path.isAbsolute(candidate)) throw new Error("atomic workerPath 必须是绝对路径");
  const resolved = path.resolve(candidate);
  const stat = await fsp.lstat(resolved).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) throw new Error(`atomic workerPath 不是普通文件：${resolved}`);
  return resolved;
}

function processIsAlive(pid) {
  const normalized = Number(pid);
  if (!Number.isInteger(normalized) || normalized <= 0) return false;
  try {
    process.kill(normalized, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function normalizedProcessPath(value) {
  const candidate = String(value || "").trim();
  if (!candidate) return "";
  return path.resolve(candidate).replaceAll("/", "\\").toLowerCase();
}

function processIdentityTime(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

async function inspectProcessIdentity(pid, options = {}) {
  const normalizedPid = Number(pid);
  if (!Number.isInteger(normalizedPid) || normalizedPid <= 0) return null;
  const cached = processIdentityCache.get(normalizedPid);
  if (!options.refresh && cached && Date.now() - cached.checkedAt < PROCESS_IDENTITY_CACHE_MS) return cached.identity;
  let identity = null;
  if (process.platform === "win32") {
    const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$p = Get-CimInstance Win32_Process -Filter \"ProcessId = ${normalizedPid}\" -ErrorAction SilentlyContinue`,
      "if ($null -eq $p) { exit 3 }",
      "$created = if ($null -ne $p.CreationDate) { $p.CreationDate.ToUniversalTime().ToString('o') } else { '' }",
      `[pscustomobject]@{ pid = [int]$p.ProcessId; startedAt = $created; executablePath = [string]$p.ExecutablePath; commandLine = [string]$p.CommandLine } | ConvertTo-Json -Compress`,
    ].join("; ");
    try {
      const { stdout } = await execFileAsync(powershell, ["-NoProfile", "-NonInteractive", "-Command", script], {
        encoding: "utf8",
        timeout: 4_000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      });
      const parsed = JSON.parse(String(stdout || "").trim());
      identity = {
        pid: Number(parsed.pid || normalizedPid),
        startedAt: String(parsed.startedAt || ""),
        executablePath: String(parsed.executablePath || ""),
        commandLine: String(parsed.commandLine || ""),
      };
    } catch {
      identity = null;
    }
  } else if (process.platform === "linux") {
    try {
      const [commandLine, executablePath, stat] = await Promise.all([
        fsp.readFile(`/proc/${normalizedPid}/cmdline`, "utf8"),
        fsp.readlink(`/proc/${normalizedPid}/exe`),
        fsp.stat(`/proc/${normalizedPid}`),
      ]);
      identity = {
        pid: normalizedPid,
        startedAt: stat.birthtime?.toISOString?.() || "",
        executablePath,
        commandLine: commandLine.replaceAll("\u0000", " ").trim(),
      };
    } catch {
      identity = null;
    }
  }
  processIdentityCache.set(normalizedPid, { checkedAt: Date.now(), identity });
  return identity;
}

function processIdentityMatches(expected, current, options = {}) {
  if (!current || typeof current !== "object") return false;
  const expectedPid = Number(expected?.pid || 0);
  if (expectedPid && Number(current.pid) !== expectedPid) return false;
  let evidence = false;
  const expectedExecutable = normalizedProcessPath(expected?.executablePath);
  const currentExecutable = normalizedProcessPath(current.executablePath);
  if (expectedExecutable) {
    evidence = true;
    if (!currentExecutable || currentExecutable !== expectedExecutable) return false;
  }
  const expectedStartedAt = processIdentityTime(expected?.startedAt);
  const currentStartedAt = processIdentityTime(current.startedAt);
  if (Number.isFinite(expectedStartedAt)) {
    evidence = true;
    if (!Number.isFinite(currentStartedAt) || Math.abs(currentStartedAt - expectedStartedAt) > Number(options.startToleranceMs || 5_000)) return false;
  }
  const requiredCommandParts = Array.isArray(expected?.commandLineIncludes) ? expected.commandLineIncludes : [];
  if (requiredCommandParts.length) {
    evidence = true;
    const commandLine = String(current.commandLine || "").replaceAll("/", "\\").toLowerCase();
    if (!requiredCommandParts.every((part) => commandLine.includes(String(part || "").replaceAll("/", "\\").toLowerCase()))) return false;
  }
  const notAfter = processIdentityTime(expected?.startedNotAfter);
  if (Number.isFinite(notAfter)) {
    evidence = true;
    if (!Number.isFinite(currentStartedAt) || currentStartedAt > notAfter + Number(options.startToleranceMs || 5_000)) return false;
  }
  return evidence ? true : null;
}

function processIdentityMatchesLease(lease, identity) {
  const recorded = lease?.details?.processIdentity;
  if (recorded && typeof recorded === "object") {
    return processIdentityMatches({ ...recorded, pid: lease.pid }, identity);
  }
  const workerPath = String(lease?.details?.workerPath || "").trim();
  if (workerPath) return processIdentityMatches({ pid: lease.pid, commandLineIncludes: [workerPath] }, identity);
  return null;
}

async function readJsonFileSafe(targetPath) {
  const stat = await fsp.lstat(targetPath).catch((error) => {
    if (error?.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return { exists: false, value: null, error: null };
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`任务状态目标不是普通文件：${targetPath}`);
  try {
    return { exists: true, value: JSON.parse(await fsp.readFile(targetPath, "utf8")), error: null };
  } catch (error) {
    return { exists: true, value: null, error: `任务状态 JSON 无法读取：${error.message}` };
  }
}

async function readLeaseFileStable(leasePath, attempts = 4) {
  let result = await readJsonFileSafe(leasePath);
  for (let attempt = 1; attempt < attempts && (!result.exists || !result.value); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    result = await readJsonFileSafe(leasePath);
  }
  return result;
}

async function readAtomicTaskLease(taskRoot) {
  const resolvedTaskRoot = normalizeTaskRoot(taskRoot);
  const result = await readLeaseFileStable(path.join(resolvedTaskRoot, ATOMIC_TASK_LEASE_FILENAME));
  return result.exists && result.value && typeof result.value === "object" ? result.value : null;
}

function leaseDeadlineMs(lease) {
  const value = Date.parse(String(lease?.leaseUntil || ""));
  return Number.isFinite(value) ? value : Number.NaN;
}

function isLeaseAlive(lease, options = {}) {
  if (!lease || typeof lease !== "object") return false;
  const now = Number(options.now ?? Date.now());
  const status = String(lease.status || "").trim().toLowerCase();
  if (TERMINAL_STATUSES.has(status)) return false;
  if (!String(lease.instanceId || "").trim()) return false;
  const pid = Number(lease.pid);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const deadline = leaseDeadlineMs(lease);
  if (!Number.isFinite(deadline) || deadline <= now) return false;
  const processAlive = typeof options.processAlive === "boolean"
    ? options.processAlive
    : (options.processIsAlive || processIsAlive)(pid);
  return Boolean(processAlive);
}

async function inspectAtomicTaskLease(taskRoot, options = {}) {
  const resolvedTaskRoot = normalizeTaskRoot(taskRoot);
  const leasePath = path.join(resolvedTaskRoot, ATOMIC_TASK_LEASE_FILENAME);
  const readResult = await readLeaseFileStable(leasePath);
  if (!readResult.exists) {
    return {
      exists: false,
      valid: false,
      alive: false,
      expired: true,
      processAlive: false,
      reason: "missing",
      lease: null,
      leasePath,
    };
  }
  if (!readResult.value || typeof readResult.value !== "object") {
    return {
      exists: true,
      valid: false,
      alive: false,
      expired: true,
      processAlive: false,
      reason: "invalid_json",
      error: readResult.error,
      lease: null,
      leasePath,
    };
  }
  const lease = readResult.value;
  const pid = Number(lease.pid);
  const deadline = leaseDeadlineMs(lease);
  const now = Number(options.now ?? Date.now());
  const pidAlive = Number.isInteger(pid) && pid > 0
    ? (options.processIsAlive || processIsAlive)(pid)
    : false;
  const valid = Boolean(
    String(lease.instanceId || "").trim()
    && Number.isInteger(pid)
    && pid > 0
    && Number.isFinite(deadline),
  );
  const expired = !Number.isFinite(deadline) || deadline <= now;
  const terminal = TERMINAL_STATUSES.has(String(lease.status || "").trim().toLowerCase());
  let processIdentity = null;
  let processIdentityVerified = false;
  let ownedProcessAlive = pidAlive;
  if (pidAlive && (terminal || expired || options.verifyProcessIdentity)) {
    processIdentity = await (options.inspectProcessIdentity || inspectProcessIdentity)(pid, options).catch(() => null);
    const identityMatch = processIdentityMatchesLease(lease, processIdentity);
    if (typeof identityMatch === "boolean") {
      processIdentityVerified = true;
      ownedProcessAlive = identityMatch;
    } else if (terminal && now - Date.parse(String(lease.updatedAt || lease.heartbeatAt || "")) > 10_000) {
      ownedProcessAlive = false;
    }
  }
  const alive = isLeaseAlive(lease, { now, processAlive: ownedProcessAlive });
  let reason = "alive";
  if (!valid) reason = "invalid_lease";
  else if (terminal) reason = ownedProcessAlive ? "terminal_process_alive" : pidAlive ? "terminal_pid_reused" : "terminal";
  else if (expired) reason = ownedProcessAlive ? "stale_heartbeat_process_alive" : pidAlive ? "stale_pid_reused" : "expired";
  else if (!ownedProcessAlive) reason = pidAlive ? "process_identity_mismatch" : "process_missing";
  return {
    exists: true,
    valid,
    alive,
    expired,
    terminal,
    processAlive: pidAlive,
    ownedProcessAlive,
    processIdentityVerified,
    processIdentity,
    reason,
    lease,
    leasePath,
  };
}

async function readLeaseMutationLock(lockPath) {
  const stat = await fsp.lstat(lockPath).catch((error) => {
    if (error?.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`worker lease 锁不是普通文件：${lockPath}`);
  let value = null;
  try {
    value = JSON.parse(await fsp.readFile(lockPath, "utf8"));
  } catch {
    // The exclusive file may be visible just before its owner finishes writing the record.
  }
  return { stat, value };
}

async function acquireLeaseMutationLock(taskRoot, options = {}) {
  const lockPath = path.join(taskRoot, ATOMIC_TASK_LEASE_LOCK_FILENAME);
  const timeoutMs = positiveMilliseconds(
    options.timeoutMs,
    DEFAULT_LEASE_LOCK_TIMEOUT_MS,
    "lease lock timeoutMs",
  );
  const staleMs = positiveMilliseconds(
    options.staleMs,
    DEFAULT_LEASE_LOCK_STALE_MS,
    "lease lock staleMs",
  );
  const token = crypto.randomUUID();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let handle;
    let created = false;
    try {
      handle = await fsp.open(lockPath, "wx", 0o600);
      created = true;
      await handle.writeFile(`${JSON.stringify({ token, ownerPid: process.pid, createdAt: isoTime() }, null, 2)}\n`, "utf8");
      await handle.close();
      return { token, lockPath };
    } catch (error) {
      await handle?.close().catch(() => {});
      if (created) {
        await removePathWithRetries(lockPath);
        throw error;
      }
      if (error?.code !== "EEXIST") throw error;
      const existing = await readLeaseMutationLock(lockPath);
      if (!existing) continue;
      const ownerPid = Number(existing.value?.ownerPid);
      const createdAt = Date.parse(String(existing.value?.createdAt || ""));
      const ageMs = Number.isFinite(createdAt) ? Date.now() - createdAt : Date.now() - existing.stat.mtimeMs;
      const validOwnerPid = Number.isInteger(ownerPid) && ownerPid > 0;
      const ownerAlive = validOwnerPid && processIsAlive(ownerPid);
      const canReclaim = ageMs >= MAX_LEASE_LOCK_AGE_MS
        || (!validOwnerPid && ageMs >= staleMs)
        || (validOwnerPid && !ownerAlive && ageMs >= 100);
      if (canReclaim) {
        const stalePath = `${lockPath}.stale-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
        try {
          await fsp.rename(lockPath, stalePath);
          await fsp.rm(stalePath, { force: true });
          continue;
        } catch (renameError) {
          if (!["ENOENT", "EACCES", "EBUSY", "EPERM"].includes(renameError?.code)) throw renameError;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 20 + Math.floor(Math.random() * 20)));
    }
  }
  throw new Error(`等待 worker lease 写入锁超时：${lockPath}`);
}

async function releaseLeaseMutationLock(lock) {
  await releaseOwnedLockWithRetries(lock.lockPath, lock.token, readLeaseMutationLock);
}

async function withLeaseMutationLock(taskRoot, callback, options = {}) {
  const lock = await acquireLeaseMutationLock(taskRoot, options);
  try {
    return await callback();
  } finally {
    await releaseLeaseMutationLock(lock);
  }
}

function buildLease({ taskRoot, instanceId, pid, status, leaseDurationMs, previous, details, now }) {
  const timestamp = Number(now ?? Date.now());
  const normalizedStatus = normalizeStatus(status);
  const terminal = TERMINAL_STATUSES.has(normalizedStatus);
  const heartbeatAt = isoTime(timestamp);
  return {
    schemaVersion: 1,
    taskRoot,
    instanceId,
    pid,
    status: normalizedStatus,
    startedAt: String(previous?.startedAt || heartbeatAt),
    heartbeatAt,
    leaseUntil: isoTime(terminal ? timestamp : timestamp + leaseDurationMs),
    updatedAt: heartbeatAt,
    details: {
      ...(previous?.details && typeof previous.details === "object" && !Array.isArray(previous.details)
        ? previous.details
        : {}),
      ...(details && typeof details === "object" && !Array.isArray(details) ? details : {}),
    },
  };
}

async function writeAtomicTaskHeartbeat(options = {}) {
  const taskRoot = await ensureTaskRoot(options.taskRoot || process.env.ATOMIC_TASK_ROOT);
  const instanceId = normalizeInstanceId(options.instanceId || process.env.ATOMIC_TASK_INSTANCE_ID);
  const pid = normalizePid(options.pid ?? process.pid, "worker pid");
  const status = normalizeStatus(options.status, "running");
  const leaseDurationMs = positiveMilliseconds(
    options.leaseDurationMs ?? process.env.ATOMIC_TASK_LEASE_DURATION_MS,
    DEFAULT_LEASE_DURATION_MS,
    "leaseDurationMs",
  );
  const leasePath = path.join(taskRoot, ATOMIC_TASK_LEASE_FILENAME);
  return withLeaseMutationLock(taskRoot, async () => {
    const existing = await readJsonFileSafe(leasePath);
    if (existing.exists && !existing.value) throw new Error(existing.error || "现有 worker lease 无法读取");
    const previous = existing.value;
    if (previous?.instanceId && String(previous.instanceId) !== instanceId) {
      throw new Error(`worker lease 所有权已属于另一个实例：${previous.instanceId}`);
    }
    if (previous?.pid && Number(previous.pid) !== pid) {
      throw new Error(`worker lease 所有权 PID 不匹配：${previous.pid}`);
    }
    const lease = buildLease({
      taskRoot,
      instanceId,
      pid,
      status,
      leaseDurationMs,
      previous,
      details: options.details ?? previous?.details,
      now: options.now,
    });
    await atomicWriteJson(leasePath, lease);
    return lease;
  });
}

async function waitForParentLeaseIfRequested(taskRoot, instanceId, timeoutMs = 5_000) {
  if (process.env.ATOMIC_TASK_WAIT_FOR_PARENT_LEASE !== "1") return;
  const deadline = Date.now() + timeoutMs;
  const leasePath = path.join(taskRoot, ATOMIC_TASK_LEASE_FILENAME);
  while (Date.now() < deadline) {
    const existing = await readJsonFileSafe(leasePath);
    if (String(existing.value?.instanceId || "") === instanceId) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`worker 未等到当前实例的父进程 lease：${instanceId}`);
}

async function createAtomicTaskHeartbeat(options = {}) {
  const leaseDurationMs = positiveMilliseconds(
    options.leaseDurationMs ?? process.env.ATOMIC_TASK_LEASE_DURATION_MS,
    DEFAULT_LEASE_DURATION_MS,
    "leaseDurationMs",
  );
  const heartbeatIntervalMs = positiveMilliseconds(
    options.heartbeatIntervalMs,
    Math.min(DEFAULT_HEARTBEAT_INTERVAL_MS, Math.max(100, Math.floor(leaseDurationMs / 3))),
    "heartbeatIntervalMs",
  );
  if (heartbeatIntervalMs >= leaseDurationMs) throw new Error("heartbeatIntervalMs 必须小于 leaseDurationMs");
  const taskRoot = await ensureTaskRoot(options.taskRoot || process.env.ATOMIC_TASK_ROOT);
  const instanceId = normalizeInstanceId(options.instanceId || process.env.ATOMIC_TASK_INSTANCE_ID);
  await waitForParentLeaseIfRequested(taskRoot, instanceId);
  let closed = false;
  let currentStatus = normalizeStatus(options.status, "running");
  let currentDetails = options.details;
  const heartbeatOptions = { ...options, taskRoot, instanceId };
  let lastLease = await writeAtomicTaskHeartbeat({
    ...heartbeatOptions,
    leaseDurationMs,
    status: currentStatus,
    details: currentDetails,
  });
  let writeChain = Promise.resolve(lastLease);
  const enqueueHeartbeat = (patch = {}) => {
    if (Object.hasOwn(patch, "status")) currentStatus = normalizeStatus(patch.status);
    if (Object.hasOwn(patch, "details")) currentDetails = patch.details;
    const writeStatus = currentStatus;
    const writeDetails = currentDetails;
    const nextWrite = writeChain.catch(() => {}).then(async () => {
      lastLease = await writeAtomicTaskHeartbeat({
        ...heartbeatOptions,
        leaseDurationMs,
        status: writeStatus,
        details: writeDetails,
      });
      return lastLease;
    });
    writeChain = nextWrite;
    return nextWrite;
  };
  const beat = (patch = {}) => {
    if (closed) return Promise.resolve(lastLease);
    return enqueueHeartbeat(patch);
  };
  const timer = setInterval(() => {
    if (closed) return;
    beat().catch((error) => {
      if (typeof options.onError === "function") {
        try {
          options.onError(error);
        } catch {
          // Heartbeat reporting must never create an unhandled rejection.
        }
      }
    });
  }, heartbeatIntervalMs);
  timer.unref?.();
  const stop = async (status = "stopped", details = options.details) => {
    if (closed) return lastLease;
    const normalizedStopStatus = normalizeStatus(status);
    if (!TERMINAL_STATUSES.has(normalizedStopStatus)) {
      throw new Error(`停止 worker 心跳时必须使用终态：${status}`);
    }
    closed = true;
    clearInterval(timer);
    return enqueueHeartbeat({ status: normalizedStopStatus, details });
  };
  return { beat, stop, get lease() { return lastLease; } };
}

async function readLaunchLock(lockPath) {
  const stat = await fsp.lstat(lockPath).catch((error) => {
    if (error?.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`worker 启动锁不是普通文件：${lockPath}`);
  let value = null;
  try {
    value = JSON.parse(await fsp.readFile(lockPath, "utf8"));
  } catch {
    // A just-created lock may be visible before its JSON body is fully written.
  }
  return { stat, value };
}

async function acquireLaunchLock(taskRoot, options = {}) {
  const lockPath = path.join(taskRoot, ATOMIC_TASK_LAUNCH_LOCK_FILENAME);
  const lockStaleMs = positiveMilliseconds(
    options.lockStaleMs,
    DEFAULT_LAUNCH_LOCK_STALE_MS,
    "lockStaleMs",
  );
  const token = crypto.randomUUID();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    let handle;
    let created = false;
    try {
      handle = await fsp.open(lockPath, "wx", 0o600);
      created = true;
      await handle.writeFile(`${JSON.stringify({ token, ownerPid: process.pid, createdAt: isoTime() }, null, 2)}\n`, "utf8");
      await handle.close();
      return { acquired: true, token, lockPath };
    } catch (error) {
      await handle?.close().catch(() => {});
      if (created) {
        await removePathWithRetries(lockPath);
        throw error;
      }
      if (error?.code !== "EEXIST") throw error;
      const existing = await readLaunchLock(lockPath);
      if (!existing) continue;
      const ownerPid = Number(existing.value?.ownerPid);
      const createdAt = Date.parse(String(existing.value?.createdAt || ""));
      const ageMs = Number.isFinite(createdAt) ? Date.now() - createdAt : Date.now() - existing.stat.mtimeMs;
      const ownerAlive = Number.isInteger(ownerPid) && ownerPid > 0 && processIsAlive(ownerPid);
      if (ageMs < MAX_LAUNCH_LOCK_AGE_MS && (ownerAlive || ageMs < lockStaleMs)) {
        return { acquired: false, reason: "launch_in_progress", lockPath, ownerPid: ownerPid || null };
      }
      const stalePath = `${lockPath}.stale-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
      try {
        await fsp.rename(lockPath, stalePath);
        await fsp.rm(stalePath, { force: true });
      } catch (renameError) {
        if (!["ENOENT", "EACCES", "EBUSY", "EPERM"].includes(renameError?.code)) throw renameError;
      }
    }
  }
  return { acquired: false, reason: "launch_in_progress", lockPath, ownerPid: null };
}

async function releaseLaunchLock(lock) {
  if (!lock?.acquired) return;
  await releaseOwnedLockWithRetries(lock.lockPath, lock.token, readLaunchLock);
}

async function waitForSpawn(child) {
  await new Promise((resolve, reject) => {
    const onSpawn = () => {
      child.off("error", onError);
      resolve();
    };
    const onError = (error) => {
      child.off("spawn", onSpawn);
      reject(error);
    };
    child.once("spawn", onSpawn);
    child.once("error", onError);
  });
}

async function launchAtomicTaskWorker(options = {}) {
  const taskRoot = await ensureTaskRoot(options.taskRoot);
  const workerPath = await ensureWorkerFile(options.workerPath);
  const workerArgs = normalizeWorkerArgs(options.workerArgs);
  const additionalEnv = normalizeAdditionalEnv(options.env);
  const leaseDurationMs = positiveMilliseconds(
    options.leaseDurationMs,
    DEFAULT_LEASE_DURATION_MS,
    "leaseDurationMs",
  );
  const launchLock = await acquireLaunchLock(taskRoot, { lockStaleMs: options.lockStaleMs });
  if (!launchLock.acquired) {
    return { started: false, reason: launchLock.reason, taskRoot, ownerPid: launchLock.ownerPid || null };
  }

  try {
    const instanceId = normalizeInstanceId(options.instanceId || crypto.randomUUID());
    const logDirectory = path.join(taskRoot, ATOMIC_TASK_LOG_DIRECTORY);
    const stdoutPath = path.join(logDirectory, ATOMIC_TASK_STDOUT_FILENAME);
    const stderrPath = path.join(logDirectory, ATOMIC_TASK_STDERR_FILENAME);
    const admission = await withLeaseMutationLock(taskRoot, async () => {
      const inspection = await inspectAtomicTaskLease(taskRoot, {
        processIsAlive: options.processIsAlive,
        inspectProcessIdentity: options.inspectProcessIdentity,
      });
      if (inspection.alive) return { allowed: false, reason: "already_running", inspection };
      if (inspection.ownedProcessAlive) {
        return {
          allowed: false,
          reason: inspection.reason === "terminal_process_alive"
            ? "previous_worker_still_exiting"
            : "stale_worker_process_alive",
          inspection,
        };
      }
      const reservation = buildLease({
        taskRoot,
        instanceId,
        pid: null,
        status: "launching",
        leaseDurationMs,
        previous: null,
        details: { workerPath, stdoutPath, stderrPath },
      });
      await atomicWriteJson(path.join(taskRoot, ATOMIC_TASK_LEASE_FILENAME), reservation);
      return { allowed: true, reservation };
    });
    if (!admission.allowed) {
      return {
        started: false,
        reason: admission.reason,
        taskRoot,
        lease: admission.inspection.lease,
        inspection: admission.inspection,
      };
    }

    await fsp.mkdir(logDirectory, { recursive: true });
    const logStat = await fsp.lstat(logDirectory);
    if (!logStat.isDirectory() || logStat.isSymbolicLink()) throw new Error(`worker 日志路径不是普通目录：${logDirectory}`);
    await ensureOrdinaryFileOrMissing(stdoutPath, "worker 标准输出日志");
    await ensureOrdinaryFileOrMissing(stderrPath, "worker 错误日志");
    let stdoutFd = null;
    let stderrFd = null;
    let child;
    try {
      stdoutFd = fs.openSync(stdoutPath, "a", 0o600);
      stderrFd = fs.openSync(stderrPath, "a", 0o600);
      child = spawn(process.execPath, [workerPath, ...workerArgs], {
        cwd: taskRoot,
        detached: true,
        windowsHide: true,
        stdio: ["ignore", stdoutFd, stderrFd],
        env: {
          ...process.env,
          ...additionalEnv,
          ELECTRON_RUN_AS_NODE: "1",
          ATOMIC_TASK_ROOT: taskRoot,
          ATOMIC_TASK_INSTANCE_ID: instanceId,
          ATOMIC_TASK_LEASE_PATH: path.join(taskRoot, ATOMIC_TASK_LEASE_FILENAME),
          ATOMIC_TASK_LEASE_DURATION_MS: String(leaseDurationMs),
          ATOMIC_TASK_WAIT_FOR_PARENT_LEASE: "1",
        },
      });
      await waitForSpawn(child);
    } finally {
      if (Number.isInteger(stdoutFd)) fs.closeSync(stdoutFd);
      if (Number.isInteger(stderrFd)) fs.closeSync(stderrFd);
    }
    const pid = normalizePid(child.pid, "worker pid");
    const processIdentity = await inspectProcessIdentity(pid, { refresh: true }).catch(() => null);
    let initialLease;
    try {
      initialLease = await withLeaseMutationLock(taskRoot, async () => {
        const leasePath = path.join(taskRoot, ATOMIC_TASK_LEASE_FILENAME);
        const current = await readJsonFileSafe(leasePath);
        if (!current.value || String(current.value.instanceId || "") !== instanceId) {
          throw new Error(`worker 启动预约已丢失：${instanceId}`);
        }
        if (current.value.pid && Number(current.value.pid) !== pid) {
          throw new Error(`worker 启动预约 PID 已被改写：${current.value.pid}`);
        }
        if (Number(current.value.pid) === pid && current.value.status !== "launching") return current.value;
        const nextLease = buildLease({
          taskRoot,
          instanceId,
          pid,
          status: "starting",
          leaseDurationMs,
          previous: current.value,
          details: {
            workerPath,
            stdoutPath,
            stderrPath,
            processIdentity: processIdentity || {
              pid,
              startedAt: isoTime(),
              executablePath: process.execPath,
              commandLine: "",
            },
          },
        });
        await atomicWriteJson(leasePath, nextLease);
        return nextLease;
      });
    } catch (error) {
      try {
        process.kill(pid);
      } catch {
        // The worker may already have exited after a startup failure.
      }
      child.unref();
      throw error;
    }
    child.unref();
    return {
      started: true,
      reason: "started",
      taskRoot,
      workerPath,
      instanceId,
      pid,
      lease: initialLease,
      leasePath: path.join(taskRoot, ATOMIC_TASK_LEASE_FILENAME),
      stdoutPath,
      stderrPath,
    };
  } finally {
    await releaseLaunchLock(launchLock);
  }
}

module.exports = {
  ATOMIC_TASK_LAUNCH_LOCK_FILENAME,
  ATOMIC_TASK_LEASE_FILENAME,
  ATOMIC_TASK_LEASE_LOCK_FILENAME,
  ATOMIC_TASK_LOG_DIRECTORY,
  ATOMIC_TASK_STDERR_FILENAME,
  ATOMIC_TASK_STDOUT_FILENAME,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_LAUNCH_LOCK_STALE_MS,
  DEFAULT_LEASE_DURATION_MS,
  DEFAULT_LEASE_LOCK_STALE_MS,
  DEFAULT_LEASE_LOCK_TIMEOUT_MS,
  TERMINAL_STATUSES,
  createAtomicTaskHeartbeat,
  inspectAtomicTaskLease,
  inspectProcessIdentity,
  isLeaseAlive,
  launchAtomicTaskWorker,
  leasePathFor,
  lockPathFor,
  processIsAlive,
  processIdentityMatches,
  readAtomicTaskLease,
  writeAtomicTaskHeartbeat,
};
