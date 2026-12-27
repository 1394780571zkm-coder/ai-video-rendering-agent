const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
// Render/tool descendants inherit the background worker's below-normal class on
// Windows, leaving input and desktop composition ahead of bulk rendering work.
try {
  const os = require("node:os");
  if (require.main === module) os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch (error) {
  console.warn("无法设置后台制作进程优先级：", error.message);
}
const { CodexAppServer, resolveAvailableModel } = require("./codex-app-server.cjs");
const { loadProviderConfig } = require("./ai-provider-config.cjs");
const {
  buildAtomicPermissionProfile,
  discoverAtomicRuntimeDependencyRoots,
} = require("./atomic-permission-profile.cjs");
const { resolveAtomicSkill } = require("./atomic-skill-catalog.cjs");
const { FREE_UNIT_ID, freeUnitSkill } = require("./unit-free-generation.cjs");
const { createAtomicTaskHeartbeat, inspectProcessIdentity, processIdentityMatches } = require("./atomic-task-launcher.cjs");
const { prepareAtomicTaskContext } = require("./atomic-task-context.cjs");
const { inspectAtomicContinuationAccess } = require("./atomic-chat-gate.cjs");
const {
  KEYFRAME_PREVIEW_FOLDER, KEYFRAME_REVIEW_STATUS, assertKeyframeReviewCurrent,
  createKeyframeReview, keyframeInputFingerprint,
} = require("./unit-keyframe-review.cjs");
const { atomicProgressFingerprint, nextAtomicRecovery } = require("./atomic-recovery.cjs");
const { ingestAtomicGeneratedImages } = require("./atomic-artifacts.cjs");
const { narrationTimingInput } = require("./narration-cue-map.cjs");
const { timelinePresenterInput } = require("./presenter-compositor.cjs");
const { extractAssistantDisplayText } = require("./structured-reply.cjs");
const {
  ATOMIC_CANDIDATE_MIN_FRAMES,
  ATOMIC_PREFLIGHT_POLICY_VERSION,
  FILES,
  OUTPUT_SCHEMA,
  appendAtomicEvent,
  appendChatMessage,
  assertComponentInvariantSourcesAllowed,
  archiveAcceptedVideo,
  buildAtomicPreflightInstructions,
  buildAtomicTaskInstructions,
  buildAtomicVisualReviewInstructions,
  clearAtomicRevisionRequest,
  loadAtomicJob,
  loadAtomicJobFromRoot,
  markAtomicRevisionRequestActive,
  normalizeAtomicPreflight,
  parseStructuredReply,
  patchAtomicState,
  readAtomicRevisionQueue,
  readAtomicRevisionRequest,
  readAtomicStopRequest,
  readAtomicState,
  recordAtomicProgress,
  reconcileAtomicArtifacts,
  verifyAtomicJob,
  verifyAtomicReference,
  writeCompletionMarker,
} = require("./atomic-skill-job.cjs");

const Scene = require("./unit-scene.cjs");
const editorialCanvas = require("./editorial-canvas.cjs");
const { fileDigest, ordinaryPath } = require("./atomic-artifacts.cjs");

const HEARTBEAT_MS = 7_000;
const LEASE_MS = 30_000;
const PREFLIGHT_TIMEOUT_MS = 45 * 60_000;
const TURN_TIMEOUT_MS = 6 * 60 * 60_000;
const READ_ONLY_REASONING_EFFORT = "low";
const WORKER_LOCK_GRACE_MS = 15_000;
const KEYFRAME_REPAIR_LIMIT = 2;
const KEYFRAME_OUTPUT_SCHEMA = {
  ...OUTPUT_SCHEMA,
  required: [...OUTPUT_SCHEMA.required, "entryPath", "frames"],
  properties: {
    ...OUTPUT_SCHEMA.properties,
    entryPath: { type: "string" },
    frames: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["path", "seconds", "description"],
        properties: { path: { type: "string" }, seconds: { type: "number" }, description: { type: "string" } },
      },
    },
  },
};

class UserStopRequestedError extends Error {
  constructor(message = "用户主动停止制作。") {
    super(message);
    this.name = "UserStopRequestedError";
    this.code = "ATOMIC_USER_STOPPED";
  }
}

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--workspace-root") result.workspaceRoot = argv[++index];
    else if (key === "--job-id") result.jobId = argv[++index];
    else if (key === "--job-root") result.jobRoot = argv[++index];
  }
  if (!result.workspaceRoot || !path.isAbsolute(result.workspaceRoot)) throw new Error("Worker 缺少绝对 workspace root。");
  const hasJobId = Boolean(result.jobId);
  const hasJobRoot = Boolean(result.jobRoot);
  if (hasJobId === hasJobRoot) throw new Error("Worker 必须在 job id 与 job root 之间二选一。");
  if (hasJobId && path.basename(result.jobId) !== result.jobId) throw new Error("Worker 缺少有效 job id。");
  if (hasJobRoot && !path.isAbsolute(result.jobRoot)) throw new Error("Worker 缺少绝对 job root。");
  return result;
}

function resolvedPathKey(value) {
  const resolved = path.resolve(String(value || ""));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function removeCollaborationCanvasInvariantSources(preflight = {}, job = {}) {
  const canvasPath = String(job?.taskMetadata?.collaborationCanvasPath || "").trim();
  if (!path.isAbsolute(canvasPath)) return preflight;
  const canvasKey = resolvedPathKey(canvasPath);
  const invariants = Array.isArray(preflight?.componentInvariants) ? preflight.componentInvariants : [];
  const retained = invariants.filter((entry) => resolvedPathKey(entry?.sourcePath) !== canvasKey);
  if (retained.length === invariants.length) return preflight;
  return {
    ...preflight,
    componentInvariants: retained,
    contentAdaptations: [
      ...(Array.isArray(preflight?.contentAdaptations) ? preflight.contentAdaptations : []),
      "共建画布中的用户画面意图继续作为本轮内容适配与制作约束使用；它不是原子技能组件结构的证据来源。",
    ],
  };
}

async function assertComponentInvariantSources(runtimeContext, preflight) {
  const invariants = Array.isArray(preflight?.componentInvariants) ? preflight.componentInvariants : [];
  if (!invariants.length) throw new Error("Codex 适配检查缺少带证据来源的组件不变量，已拒绝凭印象直接制作。");
  const allowedRoots = Array.isArray(runtimeContext?.allowedSkillDirectories)
    ? runtimeContext.allowedSkillDirectories.map((entry) => path.resolve(entry))
    : [];
  if (!allowedRoots.length) throw new Error("读取白名单缺少已选技能目录，无法核对组件不变量来源。");
  for (const entry of invariants) {
    const sourcePath = String(entry?.sourcePath || "").trim();
    if (!path.isAbsolute(sourcePath) || !allowedRoots.some((root) => isInside(root, sourcePath))) {
      throw new Error(`组件不变量 ${entry?.component || "未知组件"} 的证据不在已选技能白名单内：${sourcePath || "(empty)"}`);
    }
    const stat = await fsp.lstat(sourcePath).catch(() => null);
    if (!stat || stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
      throw new Error(`组件不变量 ${entry?.component || "未知组件"} 的证据路径不存在或不安全：${sourcePath}`);
    }
  }
}

async function resolveAndVerifyManifestSkill(workspaceRoot, descriptor, label, { allowLegacyId = false, allowFreeUnit = false } = {}) {
  const stableId = String(descriptor?.id || "").trim();
  if (!stableId) throw new Error(`${label}清单缺少稳定技能 ID。`);
  const skill = allowFreeUnit && stableId === FREE_UNIT_ID
    ? freeUnitSkill(workspaceRoot, descriptor.skillEntrySha256)
    : (await resolveAtomicSkill(workspaceRoot, stableId, { ensureReferences: false })).skill;
  if (skill.id === FREE_UNIT_ID) {
    const realWorkspace = await fsp.realpath(workspaceRoot);
    const expectedRealRoot = path.join(realWorkspace, path.relative(workspaceRoot, skill.root));
    if (resolvedPathKey(await fsp.realpath(skill.root)) !== resolvedPathKey(expectedRealRoot)) {
      throw new Error("自由生成规则目录的真实路径不匹配。");
    }
  }
  if (skill.id !== stableId && (!allowLegacyId || skill.legacyId !== stableId)) {
    throw new Error(`${label}稳定技能 ID 与当前技能库不一致。`);
  }
  const expectedRoot = path.resolve(String(descriptor?.root || ""));
  const expectedSkillFile = path.resolve(String(descriptor?.skillFile || path.join(expectedRoot, "SKILL.md")));
  if (resolvedPathKey(skill.root) !== resolvedPathKey(expectedRoot)) throw new Error(`${label}目录与项目清单不一致。`);
  if (resolvedPathKey(skill.skillFile) !== resolvedPathKey(expectedSkillFile)) throw new Error(`${label}入口与项目清单不一致。`);
  const expectedHash = String(descriptor?.skillEntrySha256 || "").trim().toLowerCase();
  if (expectedHash && (await sha256File(skill.skillFile)).toLowerCase() !== expectedHash) {
    throw new Error(`${label}入口哈希与项目清单不一致。`);
  }
  if (Object.hasOwn(descriptor || {}, "referenceVideoPath")) {
    const expectedReference = String(descriptor?.referenceVideoPath || "").trim();
    const currentReference = String(skill.referenceVideoPath || "").trim();
    if ((expectedReference || currentReference)
        && resolvedPathKey(expectedReference) !== resolvedPathKey(currentReference)) {
      throw new Error(`${label}参考视频与项目清单不一致。`);
    }
  }
  return skill;
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function leaseIsFresh(state, now = Date.now()) {
  const leaseUntil = Date.parse(state?.runner?.leaseUntil || "");
  return Number.isFinite(leaseUntil) && leaseUntil > now && processAlive(Number(state?.runner?.pid || 0));
}

async function readStableWorkerLock(lockPath) {
  let previous = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const [text, stat] = await Promise.all([
      fsp.readFile(lockPath, "utf8").catch(() => ""),
      fsp.stat(lockPath).catch(() => null),
    ]);
    const snapshot = { text, stat, owner: null, stable: false };
    try {
      snapshot.owner = text.trim() ? JSON.parse(text) : null;
    } catch {
      snapshot.owner = null;
    }
    const signature = `${text}|${Number(stat?.size || 0)}|${Number(stat?.mtimeMs || 0)}`;
    if (previous?.signature === signature) {
      snapshot.stable = true;
      return snapshot;
    }
    previous = { signature };
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const [text, stat] = await Promise.all([
    fsp.readFile(lockPath, "utf8").catch(() => ""),
    fsp.stat(lockPath).catch(() => null),
  ]);
  let owner = null;
  try { owner = text.trim() ? JSON.parse(text) : null; } catch {}
  return { text, stat, owner, stable: false };
}

async function acquireWorkerLock(jobRoot, instanceId) {
  const lockPath = path.join(jobRoot, FILES.workerLock);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    let handle;
    try {
      handle = await fsp.open(lockPath, "wx");
      const payload = JSON.stringify({ instanceId, pid: process.pid, createdAt: new Date().toISOString() });
      await handle.writeFile(payload, "utf8");
      await handle.sync().catch(() => {});
      return { handle, lockPath, instanceId };
    } catch (error) {
      if (handle) {
        await handle.close().catch(() => {});
        await fsp.unlink(lockPath).catch(() => {});
      }
      if (error?.code !== "EEXIST") throw error;

      const [lockSnapshot, state] = await Promise.all([
        readStableWorkerLock(lockPath),
        readAtomicState(jobRoot).catch(() => null),
      ]);
      const lockOwner = lockSnapshot.owner && typeof lockSnapshot.owner === "object" ? lockSnapshot.owner : null;
      const lockAge = lockSnapshot.stat?.mtimeMs ? Math.max(0, Date.now() - lockSnapshot.stat.mtimeMs) : 0;
      const activePid = Number(lockOwner?.pid || state?.runner?.pid || 0);
      const processIsAlive = processAlive(activePid);
      const currentIdentity = processIsAlive
        ? await inspectProcessIdentity(activePid).catch(() => null)
        : null;
      const sameWorkerByStart = processIdentityMatches({
        pid: activePid,
        startedAt: lockOwner?.createdAt,
      }, currentIdentity) === true;
      const sameWorkerByCommand = processIdentityMatches({
        pid: activePid,
        commandLineIncludes: [__filename],
        startedNotAfter: lockOwner?.createdAt,
      }, currentIdentity) === true;
      const sameWorkerProcess = sameWorkerByStart || sameWorkerByCommand;
      const sameFreshLease = leaseIsFresh(state)
        && String(state?.runner?.instanceId || "") === String(lockOwner?.instanceId || "");

      // A half-written or freshly-created lock is given time to settle. If the
      // owner cannot be proven stale, keep it and fail closed instead of starting
      // a second Worker during the first process' startup window.
      if (sameWorkerProcess || sameFreshLease || processIsAlive || !lockSnapshot.stable || lockAge < WORKER_LOCK_GRACE_MS) {
        throw new Error(`任务已有活跃 Worker 锁（PID ${activePid || "未知"}）。`);
      }
      const removed = await fsp.unlink(lockPath).then(() => true).catch((unlinkError) => {
        if (unlinkError?.code === "ENOENT") return false;
        throw unlinkError;
      });
      if (!removed) continue;
    }
  }
  throw new Error("无法取得任务 Worker 排他锁。已有锁的归属无法证明已经过期，请稍后重试。");
}

function latestTurn(threadResult) {
  const thread = threadResult?.thread || threadResult;
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  return turns.at(-1) || null;
}

function normalizedTurnStatus(turn) {
  const raw = turn?.status;
  const value = raw && typeof raw === "object" ? raw.type || raw.status || raw.state : raw;
  return String(value || turn?.state || "").trim().toLowerCase().replaceAll("_", "");
}

function isVisualReviewShape(value) {
  return Boolean(value
    && typeof value === "object"
    && !Array.isArray(value)
    && typeof value.passed === "boolean"
    && typeof value.summary === "string"
    && value.summary.trim()
    && Array.isArray(value.issues)
    && value.issues.every((entry) => typeof entry === "string")
    && Array.isArray(value.evidenceFrames)
    && value.evidenceFrames.every((entry) => typeof entry === "string")
    && typeof value.skillFidelity === "string"
    && value.skillFidelity.trim());
}

function inspectVisualReviewTurn(threadSnapshot, turnId = "") {
  const thread = threadSnapshot?.thread || threadSnapshot;
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  const targetId = String(turnId || "").trim();
  const turn = targetId
    ? turns.find((entry) => String(entry?.id || "") === targetId)
    : turns.at(-1);
  if (!turn) return { turn: null, turnId: targetId, status: "missing", visualReview: null, accepted: false };
  const status = normalizedTurnStatus(turn);
  const lastAgentMessage = [...(Array.isArray(turn.items) ? turn.items : [])]
    .reverse()
    .find((item) => item?.type === "agentMessage" && typeof item.text === "string" && item.text.trim());
  const parsed = parseStructuredReply(lastAgentMessage?.text || "");
  const visualReview = isVisualReviewShape(parsed) ? parsed : null;
  const terminal = ["completed", "interrupted", "cancelled", "failed"].includes(status);
  const recoverableFinal = terminal
    && ["completed", "interrupted"].includes(status)
    && visualReview?.passed === true
    && visualReview.issues.length === 0
    && visualReview.evidenceFrames.length > 0;
  return {
    turn,
    turnId: String(turn.id || targetId),
    status,
    visualReview,
    accepted: Boolean(recoverableFinal),
  };
}

function verificationPlayableVideos(verification = {}) {
  const videos = Array.isArray(verification.videos) ? verification.videos : [];
  const playablePaths = new Set((Array.isArray(verification.mediaChecks) ? verification.mediaChecks : [])
    .filter((entry) => entry?.probe && entry?.decode?.ok === true)
    .map((entry) => String(entry.path || "").trim())
    .filter(Boolean)
    .map((entry) => path.resolve(entry)));
  return videos.filter((entry) => {
    const filePath = String(entry?.path || "").trim();
    return filePath && Number(entry?.size || 0) > 0 && playablePaths.has(path.resolve(filePath));
  });
}

function outputPathCandidates(job, response) {
  const parsed = parseStructuredReply(response?.content);
  const values = Array.isArray(parsed?.outputPaths) ? parsed.outputPaths : [];
  const outputRoot = path.resolve(job.outputsPath);
  const candidates = [];
  for (const value of values) {
    const raw = String(value || "").trim();
    if (!raw) continue;
    const resolvedValues = path.isAbsolute(raw)
      ? [path.resolve(raw)]
      : [path.resolve(job.projectRoot, raw), path.resolve(outputRoot, raw)];
    for (const resolved of resolvedValues) {
      const relative = path.relative(outputRoot, resolved);
      if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;
      candidates.push(resolved);
    }
  }
  return [...new Set(candidates)];
}

async function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const handle = await fsp.open(filePath, "r");
  try {
    const stream = handle.createReadStream();
    for await (const chunk of stream) hash.update(chunk);
    return hash.digest("hex");
  } finally {
    await handle.close().catch(() => {});
  }
}

async function snapshotCurrentOutputVideos(job) {
  const outputRoot = path.resolve(job.outputsPath);
  const videos = new Map();
  async function visit(folder) {
    const stat = await fsp.lstat(folder).catch(() => null);
    if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
    const entries = await fsp.readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const target = path.join(folder, entry.name);
      const relative = path.relative(outputRoot, target);
      if (relative.split(path.sep).includes("历史版本")) continue;
      if (entry.isDirectory()) await visit(target);
      else if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".mp4") {
        const fileStat = await fsp.stat(target).catch(() => null);
        if (!fileStat?.isFile() || fileStat.size <= 0) continue;
        videos.set(path.resolve(target), {
          path: path.resolve(target),
          size: Number(fileStat.size || 0),
          mtimeMs: Number(fileStat.mtimeMs || 0),
          ctimeMs: Number(fileStat.ctimeMs || 0),
          sha256: await sha256File(target),
        });
      }
    }
  }
  await visit(outputRoot);
  return videos;
}

function changedOutputVideos(before = new Map(), after = new Map()) {
  const changed = [];
  for (const [filePath, current] of after.entries()) {
    const previous = before.get(filePath);
    if (!previous
        || previous.size !== current.size
        || previous.mtimeMs !== current.mtimeMs
        || previous.ctimeMs !== current.ctimeMs
        || previous.sha256 !== current.sha256) {
      changed.push(current);
    }
  }
  changed.sort((left, right) => right.mtimeMs - left.mtimeMs || right.size - left.size || left.path.localeCompare(right.path));
  return changed;
}

function candidatePathKey(value) {
  const resolved = path.resolve(String(value || ""));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function declaredCandidateRanks(job, response) {
  const ranks = new Map();
  for (const [index, candidatePath] of outputPathCandidates(job, response).entries()) {
    ranks.set(candidatePathKey(candidatePath), index);
  }
  return ranks;
}

function candidateSort(left, right, declaredRanks = new Map()) {
  const leftPath = candidatePathKey(left?.path);
  const rightPath = candidatePathKey(right?.path);
  const leftDeclared = declaredRanks.has(leftPath) ? 0 : 1;
  const rightDeclared = declaredRanks.has(rightPath) ? 0 : 1;
  if (leftDeclared !== rightDeclared) return leftDeclared - rightDeclared;
  if (leftDeclared === 0 && declaredRanks.get(leftPath) !== declaredRanks.get(rightPath)) {
    return declaredRanks.get(leftPath) - declaredRanks.get(rightPath);
  }
  const mtimeDelta = Number(right?.mtimeMs || 0) - Number(left?.mtimeMs || 0);
  if (mtimeDelta) return mtimeDelta;
  const sizeDelta = Number(right?.size || 0) - Number(left?.size || 0);
  if (sizeDelta) return sizeDelta;
  return String(left?.path || "").localeCompare(String(right?.path || ""), "zh-CN");
}

function scopeVerificationToCandidate(verification = {}, candidatePath) {
  const targetKey = candidatePathKey(candidatePath);
  const videos = (Array.isArray(verification.videos) ? verification.videos : [])
    .filter((entry) => candidatePathKey(entry?.path) === targetKey);
  const mediaChecks = (Array.isArray(verification.mediaChecks) ? verification.mediaChecks : [])
    .filter((entry) => candidatePathKey(entry?.path) === targetKey);
  const frames = (Array.isArray(verification.frames) ? verification.frames : [])
    .filter((entry) => {
      const sourceVideo = entry?.sourceVideo || entry?.videoPath || "";
      return !sourceVideo || candidatePathKey(sourceVideo) === targetKey;
    });
  const errors = Array.isArray(verification.errors) ? verification.errors.map(String) : [];
  return {
    ...verification,
    videos,
    mediaChecks,
    frames,
    errors,
    ok: verification.ok === true && errors.length === 0,
  };
}

function candidateVerificationIsPlayable(verification, candidatePath) {
  const targetKey = candidatePathKey(candidatePath);
  const verified = verificationPlayableVideos(verification)
    .some((entry) => candidatePathKey(entry.path) === targetKey);
  if (verified) return true;
  // Custom test/verifier adapters may only return ok + videos. The real verifier
  // still uses probe/decode above, so this fallback never weakens its checks.
  return verification?.ok === true
    && Array.isArray(verification?.videos)
    && verification.videos.some((entry) => candidatePathKey(entry?.path) === targetKey && Number(entry?.size || 0) > 0);
}

async function selectReviewCandidate(job, verification, response, allowedCandidatePaths = []) {
  const playable = verificationPlayableVideos(verification);
  const allowed = new Set((Array.isArray(allowedCandidatePaths) ? allowedCandidatePaths : [])
    .map((entry) => String(typeof entry === "string" ? entry : entry?.path || "").trim())
    .filter(Boolean)
    .map(candidatePathKey));
  const scopedPlayable = allowed.size
    ? playable.filter((entry) => allowed.has(candidatePathKey(entry.path)))
    : playable;
  const declaredRanks = declaredCandidateRanks(job, response);
  const ranked = await Promise.all(scopedPlayable.map(async (entry) => {
    const stat = await fsp.stat(entry.path).catch(() => null);
    return {
      ...entry,
      mtimeMs: Number(stat?.mtimeMs || 0),
    };
  }));
  ranked.sort((left, right) => candidateSort(left, right, declaredRanks));
  return ranked[0] || null;
}

async function verifyCandidatesIndividually(worker, productionResponse, candidates) {
  const unique = new Map();
  for (const entry of Array.isArray(candidates) ? candidates : []) {
    const candidatePath = path.resolve(String(entry?.path || entry || ""));
    if (!candidatePath || candidatePath === path.parse(candidatePath).root) continue;
    unique.set(candidatePathKey(candidatePath), { ...entry, path: candidatePath });
  }
  const declaredRanks = declaredCandidateRanks(worker.job, productionResponse);
  const ordered = [...unique.values()].sort((left, right) => candidateSort(left, right, declaredRanks));
  const attempts = [];
  for (const candidate of ordered) {
    let verification;
    try {
      verification = scopeVerificationToCandidate(await worker.verifyJob(worker.job.projectRoot, {
        workspaceRoot: worker.workspaceRoot,
        minFrames: ATOMIC_CANDIDATE_MIN_FRAMES,
        videoPaths: [candidate.path],
      }), candidate.path);
    } catch (error) {
      verification = {
        ok: false,
        videos: [],
        frames: [],
        mediaChecks: [],
        errors: [`候选 ${candidate.path} 验收异常：${error.message || String(error)}`],
      };
    }
    const attempt = { candidate, verification, playable: candidateVerificationIsPlayable(verification, candidate.path) };
    attempts.push(attempt);
    if (attempt.playable) return { candidate, verification, attempts, ordered };
  }
  const diagnostics = attempts.flatMap((attempt) => (
    Array.isArray(attempt.verification?.errors) ? attempt.verification.errors : []
  ));
  const last = attempts.at(-1)?.verification || {
    ok: false,
    videos: [],
    frames: [],
    mediaChecks: [],
    errors: [],
  };
  return {
    candidate: null,
    verification: {
      ...last,
      ok: false,
      errors: [...new Set(diagnostics.length ? diagnostics : ["本轮候选均未通过可播放性检查。"])],
    },
    attempts,
    ordered,
  };
}

class AtomicTaskWorker {
  constructor({ workspaceRoot, jobId, jobRoot, server, verifyJob, verifyReference } = {}) {
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.jobId = jobId;
    this.jobRoot = String(jobRoot || "").trim();
    this.serverInjected = Boolean(server);
    this.providerConfig = loadProviderConfig();
    this.server = server || new CodexAppServer({
      turnTimeoutMs: TURN_TIMEOUT_MS,
      providerConfig: this.providerConfig,
    });
    this.verifyJob = verifyJob || verifyAtomicJob;
    this.verifyReference = verifyReference || verifyAtomicReference;
    this.instanceId = String(process.env.ATOMIC_TASK_INSTANCE_ID || crypto.randomUUID());
    this.job = null;
    this.skill = null;
    this.supportSkills = [];
    this.runtimeContext = null;
    this.narrationTiming = "";
    this.permissionProfiles = null;
    this.task = null;
    this.lock = null;
    this.heartbeat = null;
    this.leaseHeartbeat = null;
    this.stateChain = Promise.resolve();
    this.startedAtMs = Date.now();
    this.userStopRequested = false;
    this.stopSignalPromise = null;
    this.startupRecoveryResult = null;
  }

  enqueue(operation) {
    const next = this.stateChain.catch(() => {}).then(operation);
    this.stateChain = next.catch(() => {});
    return next;
  }

  async event(kind, values = {}) {
    return this.enqueue(() => appendAtomicEvent(this.job.projectRoot, kind, values));
  }

  async state(patch) {
    return this.enqueue(() => patchAtomicState(this.job.projectRoot, patch));
  }

  progress(stage, message, details = {}) {
    if (["production", "revision"].includes(details.phase) && details.eventMethod === "item/completed"
        && details.item?.type === "imageGeneration" && details.item.savedPath) {
      this.enqueue(async () => {
        const images = await ingestAtomicGeneratedImages(this.job, [details.item]);
        if (images.imported.length || images.warnings.length) await appendAtomicEvent(this.job.projectRoot, "artifacts/images-received", {
          phase: details.phase, stage: "collecting_artifacts",
          message: images.imported.length ? "生成图片已回填当前任务素材栏。" : images.warnings.join("；"),
        });
      }).catch(() => {});
    }
    this.enqueue(() => recordAtomicProgress(this.job.projectRoot, stage, message, details)).catch(() => {});
  }

  async startHeartbeat() {
    this.leaseHeartbeat = await createAtomicTaskHeartbeat({
      taskRoot: this.job.projectRoot,
      instanceId: this.instanceId,
      pid: process.pid,
      status: "running",
      leaseDurationMs: Number(process.env.ATOMIC_TASK_LEASE_DURATION_MS || LEASE_MS),
      heartbeatIntervalMs: HEARTBEAT_MS,
      details: { jobId: this.job.id, worker: "atomic-task-worker.cjs" },
    });
    const write = () => this.state({
      runner: {
        ...this.server.runtimeStatus(),
        instanceId: this.instanceId,
        pid: process.pid,
        codexServerPid: Number(this.server.runtimeStatus().serverPid || 0),
        codexServerStartedAt: String(this.server.runtimeStatus().serverStartedAt || ""),
        codexServerExecutablePath: String(this.server.runtimeStatus().serverExecutablePath || ""),
        heartbeatAt: new Date().toISOString(),
        leaseUntil: new Date(Date.now() + LEASE_MS).toISOString(),
      },
    });
    await write();
    this.heartbeat = setInterval(() => write().catch(() => {}), HEARTBEAT_MS);
    this.heartbeat.unref?.();
  }

  async assertCanContinue() {
    const request = this.job ? await readAtomicStopRequest(this.job.projectRoot) : null;
    if (this.userStopRequested || request) {
      this.userStopRequested = true;
      throw new UserStopRequestedError(request?.reason || "用户主动停止制作。");
    }
  }

  async configureProductionPermissions() {
    const dependencyRoots = await discoverAtomicRuntimeDependencyRoots();
    // All selected skill content is copied into the task-owned context snapshot.
    // Keep original source roots out of the permission profile: on Windows the
    // legacy elevated backend may still read undeclared paths, so the snapshot
    // and the application-level source allowlist are the real isolation boundary.
    const readRoots = [
      ...this.runtimeContext.runtimeWorkspaceRoots,
      ...dependencyRoots,
    ];
    this.permissionProfiles = buildAtomicPermissionProfile({
      jobRoot: this.job.projectRoot,
      readRoots,
    });
    if (this.serverInjected) return;
    const runtimeTempRoot = path.join(this.job.projectRoot, ".codex-runtime");
    const runtimeCacheRoot = path.join(runtimeTempRoot, "cache");
    await Promise.all([
      fsp.mkdir(path.join(runtimeTempRoot, "tmp"), { recursive: true }),
      fsp.mkdir(runtimeCacheRoot, { recursive: true }),
    ]);
    this.server.dispose();
    this.providerConfig = loadProviderConfig();
    this.server = new CodexAppServer({
      turnTimeoutMs: TURN_TIMEOUT_MS,
      providerConfig: this.providerConfig,
      configOverrides: this.permissionProfiles.configOverrides,
      spawnEnv: {
        TEMP: path.join(runtimeTempRoot, "tmp"),
        TMP: path.join(runtimeTempRoot, "tmp"),
        TMPDIR: path.join(runtimeTempRoot, "tmp"),
        npm_config_cache: path.join(runtimeCacheRoot, "npm"),
      },
    });
  }

  async requestUserStop(reason = "用户主动按下停止制作") {
    if (this.stopSignalPromise) return this.stopSignalPromise;
    this.userStopRequested = true;
    this.stopSignalPromise = (async () => {
      if (!this.job || !this.lock) return;
      const state = await readAtomicState(this.job.projectRoot).catch(() => null);
      await this.state({
        status: "stopped",
        phase: "user_stopped",
        stage: "user_stopped",
        message: reason,
        autoResume: false,
        currentTurnId: "",
        stoppedAt: new Date().toISOString(),
      }).catch(() => {});
      const threadId = String(state?.codexThreadId || "").trim();
      const turnId = String(state?.currentTurnId || "").trim();
      if (threadId && turnId && typeof this.server.interruptTurn === "function") {
        await this.server.interruptTurn(threadId, turnId).catch(() => {});
      }
    })();
    return this.stopSignalPromise;
  }

  async createOrResumeTask(modelId, instructions) {
    const state = await readAtomicState(this.job.projectRoot);
    const options = {
      cwd: this.job.projectRoot,
      developerInstructions: instructions.developerInstructions,
      taskLabel: `${this.job.name} 原子技能动画`,
      modelId,
      reasoningEffort: this.job.reasoningEffort || "high",
      serviceTier: this.job.serviceTier || undefined,
      permissionProfile: this.permissionProfiles?.readPermissionProfile,
      runtimeWorkspaceRoots: this.runtimeContext.runtimeWorkspaceRoots,
    };
    if (state.codexThreadId) {
      let threadSnapshot;
      try {
        threadSnapshot = await this.server.readThread(state.codexThreadId, true);
      } catch (error) {
        await this.state({
          status: "needs_review",
          phase: "recovering",
          contextContinuity: "unavailable",
          lastError: `无法读取原 Codex Thread：${error.message}`,
        });
        throw new Error(`不能静默新建 Thread：原制作上下文恢复失败。${error.message}`);
      }
      const last = latestTurn(threadSnapshot);
      const lastStatus = normalizedTurnStatus(last);
      if (["inprogress", "in_progress", "running"].includes(lastStatus)) {
        await this.event("recovery/turn-still-active", {
          phase: "recovering",
          stage: "recovering",
          message: "原 Thread 最后一轮仍显示执行中，正在等待状态落定。",
          turnId: last?.id,
        });
        for (let attempt = 0; attempt < 12; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 10_000));
          threadSnapshot = await this.server.readThread(state.codexThreadId, true);
          const status = normalizedTurnStatus(latestTurn(threadSnapshot));
          if (!["inprogress", "in_progress", "running"].includes(status)) break;
        }
        const stillActive = normalizedTurnStatus(latestTurn(threadSnapshot));
        if (["inprogress", "in_progress", "running"].includes(stillActive)) {
          throw new Error("原 Codex Turn 长时间仍标记执行中，为避免重复 Turn 已停止恢复。请稍后重试。");
        }
      }
      const task = await this.server.resumeStructuredTask(state.codexThreadId, options);
      this.resumedThreadSnapshot = threadSnapshot;
      await this.state({ contextContinuity: "same_thread", codexThreadId: task.codexThreadId });
      return task;
    }
    const task = await this.server.createStructuredTask({
      ...options,
      ephemeral: false,
      serviceName: String(this.job?.kind || "atomic-skill-direct-run"),
    });
    await this.state({
      codexThreadId: task.codexThreadId,
      contextContinuity: "new_thread",
    });
    await this.event("codex/thread-started", {
      phase: "preparing",
      stage: "codex_thread",
      message: "持久 Codex Thread 已建立并立即保存。",
      threadId: task.codexThreadId,
    });
    return task;
  }

  async runTurn(values) {
    await this.assertCanContinue();
    let currentTurnId = "";
    const response = await this.task.runTurn({
      ...values,
      onProgress: (stage, message, details = {}) => {
        if (details.turnId && details.turnId !== currentTurnId) {
          currentTurnId = details.turnId;
          if (["production", "revision"].includes(values.phase)) {
            const turnId = currentTurnId;
            this.enqueue(async () => {
              const state = await readAtomicState(this.job.projectRoot);
              if (state.productionCheckpoint) await patchAtomicState(this.job.projectRoot, {
                productionCheckpoint: { ...state.productionCheckpoint, turnId },
              });
            }).catch(() => {});
          }
        }
        this.progress(stage, message, {
          ...details,
          phase: values.phase,
          eventMethod: details.eventMethod || `codex/${stage}`,
        });
      },
    });
    if (["production", "revision"].includes(values.phase)) {
      await this.saveProductionResponse(response);
      await this.enqueue(async () => {
        const images = await ingestAtomicGeneratedImages(this.job, response.generatedImages);
        if (images.warnings.length) await appendAtomicEvent(this.job.projectRoot, "artifacts/image-import-warning", {
          phase: values.phase, stage: "collecting_artifacts", message: images.warnings.join("；"),
        });
      });
    }
    await this.state({
      currentTurnId: "",
      lastTurnId: response.turnId || currentTurnId,
      lastActivityAt: new Date().toISOString(),
    });
    return response;
  }

  async saveProductionResponse(response) {
    return this.enqueue(async () => {
      const state = await readAtomicState(this.job.projectRoot);
      if (!state.productionCheckpoint) return;
      await patchAtomicState(this.job.projectRoot, {
        productionCheckpoint: { ...state.productionCheckpoint, response: {
          content: String(response?.content || ""), turnId: String(response?.turnId || ""),
          generatedImages: Array.isArray(response?.generatedImages) ? response.generatedImages : [],
        } },
      });
    });
  }

  async reconcileVisualReviewTurn(error) {
    const state = await readAtomicState(this.job.projectRoot);
    const turnId = String(error?.turnId || state.currentTurnId || state.lastTurnId || "").trim();
    let threadSnapshot = null;
    let readError = null;
    try {
      threadSnapshot = await this.server.readThread(state.codexThreadId, true);
    } catch (candidate) {
      readError = candidate;
    }
    const inspection = inspectVisualReviewTurn(threadSnapshot, turnId);
    if (inspection.accepted) {
      await this.state({
        currentTurnId: "",
        lastTurnId: inspection.turnId,
        lastActivityAt: new Date().toISOString(),
        visualReview: inspection.visualReview,
      });
      await this.event("recovery/visual-review-restored", {
        phase: "recovering",
        stage: "visual_review_recovered",
        message: "视觉复核事件曾中断，但原 Thread 已保存明确的最终通过结构；已对账恢复，不重复制作。",
        turnId: inspection.turnId,
        data: { turnStatus: inspection.status },
      });
      await this.state({ currentTurnId: "", lastTurnId: inspection.turnId });
      return {
        accepted: true,
        visualReview: inspection.visualReview,
        turnId: inspection.turnId,
      };
    }

    const hasOnlyIncompleteProgress = inspection.visualReview?.passed === false;
    const reason = readError
      ? `无法读取原视觉复核 Turn：${readError.message}`
      : hasOnlyIncompleteProgress
        ? "视觉复核 Turn 已中断，现有 passed=false 内容只是尚未完成的过程回报，不能据此放行。"
        : `视觉复核 Turn ${inspection.status || "状态未知"}，且没有可验证的最终 passed=true 结构。`;
    await this.state({
      status: "awaiting_user_review",
      phase: "user_review",
      stage: "awaiting_user_review",
      message: `${reason} 已保留候选视频和原 Thread，并停止后台制作。请先查看视频；只有在右侧对话框发送修改意见后才会生成下一版。`,
      autoResume: false,
      currentTurnId: "",
      lastTurnId: inspection.turnId || turnId || state.lastTurnId,
      lastError: error?.stack || error?.message || String(error || reason),
      visualReviewRecovery: {
        checkedAt: new Date().toISOString(),
        turnId: inspection.turnId || turnId,
        turnStatus: inspection.status,
        finalPassRecovered: false,
        readError: readError?.message || "",
      },
    });
    await this.event("task/awaiting-user-review", {
      phase: "user_review",
      stage: "awaiting_user_review",
      message: `${reason} 候选视频未被判定为失败，也没有伪造通过；任务已停止后台制作并等待用户意见。`,
      turnId: inspection.turnId || turnId,
      data: { turnStatus: inspection.status },
    });
    await this.state({ currentTurnId: "", lastTurnId: inspection.turnId || turnId || state.lastTurnId });
    return { accepted: false, visualReview: null, turnId: inspection.turnId || turnId };
  }

  async preflight(modelId) {
    const state = await readAtomicState(this.job.projectRoot);
    if (state.preflight?.compatible === true
        && state.preflight?.policyVersion === ATOMIC_PREFLIGHT_POLICY_VERSION) return state.preflight;
    const preflight = await buildAtomicPreflightInstructions({
      workspaceRoot: this.workspaceRoot,
      job: this.job,
      skill: this.skill,
      supportSkills: this.supportSkills,
      runtimeContext: this.runtimeContext,
    });
    await this.state({ status: "preflight_running", phase: "preflight", stage: "preflight", message: "Codex 正在只读检查文稿与技能是否适配。" });
    const response = await this.runTurn({
      input: [preflight.input, this.narrationTiming].filter(Boolean).join("\n\n"),
      outputSchema: preflight.outputSchema,
      modelId,
      reasoningEffort: READ_ONLY_REASONING_EFFORT,
      permissionProfile: this.permissionProfiles?.readPermissionProfile,
      runtimeWorkspaceRoots: this.runtimeContext.runtimeWorkspaceRoots,
      timeoutMs: PREFLIGHT_TIMEOUT_MS,
      phase: "preflight",
    });
    const structured = parseStructuredReply(response.content);
    if (!structured || typeof structured.compatible !== "boolean") throw new Error("Codex 适配检查没有返回有效结构。 ");
    const result = assertComponentInvariantSourcesAllowed(
      removeCollaborationCanvasInvariantSources(normalizeAtomicPreflight(structured), this.job),
      this.runtimeContext,
    );
    await assertComponentInvariantSources(this.runtimeContext, result);
    await fsp.writeFile(path.join(this.job.projectRoot, FILES.preflight), `${JSON.stringify(result, null, 2)}\n`, "utf8");
    await this.state({ preflight: result });
    if (!result.compatible) {
      const blockerDetails = result.hardBlockers.map((entry) => entry.detail).filter(Boolean);
      const message = `所选原子技能与当前文稿存在真正的硬冲突：${result.summary || blockerDetails.join("；")}`;
      const waitsForMaterial = result.hardBlockers.some((entry) => [
        "missing_required_real_media",
        "ambiguous_user_material_mapping",
      ].includes(entry.code));
      await appendChatMessage(this.job.projectRoot, { role: "assistant", content: message, turnId: response.turnId });
      await this.state({
        status: waitsForMaterial ? "waiting_materials" : "needs_review",
        phase: "preflight",
        stage: waitsForMaterial ? "waiting_materials" : "needs_review",
        message,
        materialRequests: [],
        autoResume: false,
      });
      return null;
    }
    if (result.policyAdjusted) {
      await this.event("preflight/policy-adjusted", {
        phase: "preflight",
        stage: "style_guided_adaptation",
        message: "适配策略已把模板槽位、案例文字或局部载体差异归入正常内容自适应，任务继续制作。",
        data: {
          reportedCompatible: result.reportedCompatible,
          compatible: result.compatible,
          contentAdaptationCount: result.contentAdaptations.length,
        },
      });
    }
    return result;
  }

  async ensureApprovedKeyframes(modelId, revisionRequest) {
    if (this.job.kind !== "unit-render-job") return true;
    const state = await readAtomicState(this.job.projectRoot);
    const previousReview = state.keyframeReview;
    if (previousReview?.approvedAt) {
      try {
        await assertKeyframeReviewCurrent(this.job, revisionRequest, previousReview);
        return this.ensureEditableScene(modelId, revisionRequest, previousReview);
      } catch {
        // The current inputs or render source require a fresh visual review.
      }
    }
    const id = crypto.randomUUID();
    const previewRoot = path.join(this.job.projectRoot, KEYFRAME_PREVIEW_FOLDER, id);
    const inputFingerprint = await keyframeInputFingerprint(this.job, revisionRequest);
    const instructions = await buildAtomicTaskInstructions({
      workspaceRoot: this.workspaceRoot, job: this.job, skill: this.skill,
      supportSkills: this.supportSkills, runtimeContext: this.runtimeContext,
      revisionMessage: `${revisionRequest?.content || ""}${revisionRequest?.mediaContext || ""}`,
    });
    await this.state({
      status: "production_running", phase: "keyframe_preview", stage: "keyframe_preview",
      message: "正在搭建正式工程并渲染代表性关键帧……", autoResume: true, keyframeReview: null, sceneReview: null,
      productionCheckpoint: null, productionContinuation: null,
    });
    const input = [
      "本轮只交付供用户确认的静态关键帧。完整渲染阶段由工作台在用户确认后单独启动。本轮禁止渲染、编码或覆盖任何完整视频，禁止先制作视频再抽帧。",
      "先核对已确认方案、口播、画布、素材与下方正式制作要求。如存在影响画面的未决问题，先在 summary 提出具体问题，返回 blocked / needs_user_clarification，暂停搭建画面并等待回答。",
      "搭建实际用于成片的可编辑工程，从同一工程直接渲染有代表性的静态帧。按镜头、场景和关键状态取样，覆盖从入场、主体呈现、变化到退场的主要画面元素，包含重要转场的代表状态。只有一个静态画面时可以只交付一帧。",
      await editorialCanvas.instructions(this.job),
      "在最终画布比例中实际摆放文字、素材、主体和背景。有 3D 质感或 3D 物体时，把镜头、位置、尺度、遮挡、灯光、材质和阴影设到拟交付状态，直接用该场景渲染。",
      "如果收到用户的关键帧修改意见，在原工程中落实，并重新交付一套可审核的代表帧。",
      `把本轮静态图放入 ${previewRoot}。entryPath 返回后续完整渲染使用的工程入口。frames 逐张返回图片路径、工程内时间点（秒）与该帧展示的元素或状态。outputPaths 同时列出这些图片路径。`,
      "回复前等待静态渲染进程结束，逐张确认图片文件存在、可解码，且与 frames 中的绝对路径一致；如有缺帧就在本轮先补齐，不要仅列出预计输出的文件。",
      "以下是最终工程要求，仅作为画面搭建和选帧的依据；其中所有视频渲染、编码及交付动作留到用户确认以后。",
      instructions.input,
      this.narrationTiming,
    ].join("\n\n");
    const before = await snapshotCurrentOutputVideos(this.job);
    let reviewInput = input;
    let manifest = null;
    for (let attempt = 0; attempt <= KEYFRAME_REPAIR_LIMIT; attempt += 1) {
      const response = await this.runTurn({
        input: reviewInput,
        inputItems: !attempt && revisionRequest?.attachments?.length
          ? [{ type: "text", text: reviewInput }, ...revisionRequest.attachments.map((image) => ({ type: "localImage", path: image.path }))]
          : undefined,
        outputSchema: KEYFRAME_OUTPUT_SCHEMA, modelId,
        permissionProfile: this.permissionProfiles?.writePermissionProfile,
        runtimeWorkspaceRoots: this.runtimeContext.runtimeWorkspaceRoots,
        timeoutMs: TURN_TIMEOUT_MS, phase: "keyframe_preview",
      });
      const result = parseStructuredReply(response.content);
      let repairsExhausted = false;
      try {
        const after = await snapshotCurrentOutputVideos(this.job);
        if (before.size !== after.size || changedOutputVideos(before, after).length) {
          throw new Error("关键帧阶段检测到成片文件变化，请检查任务输出后继续预览。");
        }
        const currentRequest = (await this.resolveCurrentRevisionRequest(revisionRequest)).revisionRequest;
        if (inputFingerprint !== await keyframeInputFingerprint(this.job, currentRequest)) {
          throw new Error("方案或素材已更新，请重新预览并确认关键帧。");
        }
        if (!attempt && result?.status === "blocked" && result.blockingCode === "needs_user_clarification") {
          await appendChatMessage(this.job.projectRoot, { role: "assistant", content: result.summary, turnId: response.turnId });
          await this.state({ status: "waiting_user_input", phase: "conversation", stage: "waiting_user_input",
            message: result.summary, autoResume: false, retryAfter: "" });
          return false;
        }
        if (await this.waitForMissingMaterials(response)) return false;
        let review;
        try {
          if (result?.status !== "completed") throw new Error(result?.summary || "渲染器未返回有效预览。");
          const nextManifest = { entryPath: result.entryPath, frames: result.frames };
          if (Array.isArray(manifest?.frames) && !manifest.frames.every((frame) => !Number.isFinite(frame?.seconds)
              || frame.seconds < 0 || (Array.isArray(nextManifest.frames)
              && nextManifest.frames.some((candidate) => candidate?.seconds === frame.seconds)))) {
            throw new Error("补帧回执遗漏了上一轮的时间点，请返回完整的关键帧清单。");
          }
          manifest = nextManifest;
          review = await createKeyframeReview({ job: this.job, id, inputFingerprint, result });
        } catch (error) {
          if (attempt === KEYFRAME_REPAIR_LIMIT) {
            repairsExhausted = true;
            throw error;
          }
          reviewInput = [
            "同一已确认方案的关键帧未通过本地检查。直接修复，不要询问用户，不要新建一套工程，也不要渲染、编码或修改完整视频。",
            `继续使用原工程和预览目录：${previewRoot}。已有合格图片不要重做；从同一工程按原时间点补渲缺失或损坏的帧，路径写错时更正路径。没有可用清单时，从已确认方案和原工程恢复代表性时间点。`,
            `上次清单：${JSON.stringify(manifest)}\n检查结果：${error.message}`,
            "等待渲染完成并逐张确认图片可打开，再返回同一工程的 entryPath 和完整的 frames、outputPaths（含保留的合格图片）。",
          ].join("\n\n");
          await this.state({ status: "production_running", phase: "keyframe_preview", stage: "keyframe_preview",
            message: `正在自动补齐关键帧（${attempt + 1}/${KEYFRAME_REPAIR_LIMIT}）……`, autoResume: true });
          continue;
        }
        await assertKeyframeReviewCurrent(this.job, (await this.resolveCurrentRevisionRequest(revisionRequest)).revisionRequest, review);
        const message = "请查看这组关键帧。可以在右侧提出修改，或确认后进入单元动画编辑。";
        await appendChatMessage(this.job.projectRoot, { role: "assistant", content: [result.summary, message].filter(Boolean).join("\n"), turnId: response.turnId });
        await this.state({ status: KEYFRAME_REVIEW_STATUS, phase: KEYFRAME_REVIEW_STATUS, stage: KEYFRAME_REVIEW_STATUS,
          message, keyframeReview: review, autoResume: false, retryAfter: "", lastError: "" });
      } catch (error) {
        const message = repairsExhausted
          ? `已自动补帧 ${KEYFRAME_REPAIR_LIMIT} 次，关键帧预览仍未通过检查，已保留原工程。${error.message}`
          : `关键帧预览未通过检查。${error.message}`;
        await appendChatMessage(this.job.projectRoot, { role: "assistant", content: message, turnId: response.turnId });
        await this.state({ status: "needs_review", phase: "keyframe_preview", stage: "keyframe_preview",
          message, autoResume: false, retryAfter: "", lastError: error.message });
      }
      return false;
    }
  }

  async reviseEditableScene(modelId, review, state) {
    const pending = state.sceneRevision;
    const draft = state.sceneReview;
    if (pending.reviewId !== review.id || draft?.id !== review.id || draft.entry) throw Error("单元动画修改的目标已失效。");
    const original = await Scene.load(this.job, review);
    if (pending.applied?.hash === original.hash) {
      await this.state({ status: Scene.WAITING, phase: Scene.WAITING, stage: Scene.WAITING,
        sceneReview: pending.applied, sceneRevision: null, autoResume: false, retryAfter: "", lastError: "",
        message: "单元动画已修改，可以在播放器中检查。" });
      return false;
    }
    if (original.hash !== draft.hash) throw Error("单元动画文件已变化，请重新读取。");
    const currentFile = Scene.sceneFile(this.job, review);
    const candidateFile = Scene.sceneFile(this.job, review, true);
    await fsp.rm(candidateFile, { force: true });
    await this.state({ status: "production_running", phase: "scene_authoring", stage: "scene_revision", autoResume: true,
      message: "正在按用户要求修改单元动画。" });
    const input = [
      `修改现有的可编辑单元动画 ${currentFile}。读取原场景，以原有 ID 和 group 定位用户所选组件，保留和本次修改无关的画面。严禁把同一个界面或卡片按横杠、分割线拆成零散图层，界面内的文字必须作为可编辑文字层归入同一 group；若为 3D 场景，保持合理的 XYZ 三轴坐标、可拖动三维路径关键点（worldX/Y/Z）与三维旋转（worldRotateX/Y/Z）。`,
      `输出完整 JSONL 到 ${candidateFile}，沿用原场景结构。先写首行，再按完成顺序逐批追加真实元素，每批写完立即保存，以便工作台实时显示。不要修改原场景、现有素材、关键帧或成片文件。若需要新素材，在同一目录中使用新文件名。只交付可编辑场景，不渲染视频。`,
      `用户已保存的参数覆盖值：${JSON.stringify(draft.edits || {})}。如果修改涉及某个覆盖值，把新值写入对应场景层。`,
      pending.message + (pending.mediaContext || ""),
      this.narrationTiming,
    ].join("\n\n");
    let message;
    let reply;
    let nextDraft;
    try {
      const before = await snapshotCurrentOutputVideos(this.job);
      reply = await this.runTurn({ input, inputItems: pending.attachments?.length ? [
        { type: "text", text: input }, ...pending.attachments.map(({ path }) => ({ type: "localImage", path })),
      ] : undefined, outputSchema: OUTPUT_SCHEMA, modelId, permissionProfile: this.permissionProfiles?.writePermissionProfile,
      runtimeWorkspaceRoots: this.runtimeContext.runtimeWorkspaceRoots, timeoutMs: TURN_TIMEOUT_MS, phase: "scene_authoring" });
      const result = parseStructuredReply(reply.content);
      if (result?.status !== "completed") throw Error(result?.summary || "单元动画修改未完成。");
      const after = await snapshotCurrentOutputVideos(this.job);
      if (before.size !== after.size || changedOutputVideos(before, after).length) throw Error("单元动画修改时检测到成片文件变化。");
      const next = await Scene.load(this.job, review, undefined, { candidate: true });
      if (["width", "height", "duration"].some((key) => next.scene[0][key] !== original.scene[0][key])) {
        throw Error("新版场景的画幅或时长与当前单元不一致。");
      }
      if ((await Scene.load(this.job, review)).hash !== original.hash) throw Error("原场景在修改期间发生了变化。");
      const previous = new Map(original.scene.map((layer) => [layer.id, layer]));
      const edits = {};
      for (const layer of next.scene.slice(1)) {
        const old = previous.get(layer.id);
        if (!old || old.type !== layer.type || !draft.edits?.[layer.id]) continue;
        const unchanged = Object.entries(draft.edits[layer.id]).filter(([key]) => JSON.stringify(old[key]) === JSON.stringify(layer[key]));
        if (unchanged.length) edits[layer.id] = Object.fromEntries(unchanged);
      }
      Scene.validateEdits(next.scene, edits);
      const applied = { ...draft, hash: next.hash, version: draft.version + 1, edits };
      await this.state({ sceneRevision: { ...pending, applied } });
      await fsp.rename(candidateFile, currentFile);
      nextDraft = applied;
      message = result.summary || "单元动画已修改，可以在播放器中检查。";
    } catch (error) {
      if (error instanceof UserStopRequestedError || /usage limit|purchase more credits|额度|credits?/i.test(error.message)) throw error;
      message = error.message;
    }
    await this.state({ status: Scene.WAITING, phase: Scene.WAITING, stage: Scene.WAITING, sceneRevision: null,
      ...(nextDraft ? { sceneReview: nextDraft } : {}), autoResume: false, retryAfter: "", lastError: "", message });
    await appendChatMessage(this.job.projectRoot, { role: "assistant", content: message, turnId: reply?.turnId });
    return false;
  }

  async ensureEditableScene(modelId, request, review) {
    const state = await readAtomicState(this.job.projectRoot);
    if (state.sceneRevision) return this.reviseEditableScene(modelId, review, state);
    const prior = state.sceneReview;
    if (prior?.id === review.id && prior.hash) {
      if (prior.entry) return true;
      await this.state({ status: Scene.WAITING, phase: Scene.WAITING, stage: Scene.WAITING,
        autoResume: false, message: "单元动画可编辑，调整完成后即可最终渲染。" });
      return false;
    }
    await this.state({ status: "production_running", phase: "scene_authoring", stage: "scene_authoring",
      sceneReview: { id: review.id }, autoResume: true, message: "正在编写可编辑的单元动画。" });
    const before = await snapshotCurrentOutputVideos(this.job);
    const input = [
      Scene.instructions(this.job, review),
      await editorialCanvas.instructions(this.job),
      "若当前关键帧对应目录中已有独立场景，优先核对并补完现有场景，不要无故重建。",
      this.narrationTiming,
    ].join("\n\n");
    const reply = await this.runTurn({ input, outputSchema: OUTPUT_SCHEMA,
      modelId, permissionProfile: this.permissionProfiles?.writePermissionProfile,
      runtimeWorkspaceRoots: this.runtimeContext.runtimeWorkspaceRoots, timeoutMs: TURN_TIMEOUT_MS, phase: "scene_authoring" });
    const result = parseStructuredReply(reply.content);
    const after = await snapshotCurrentOutputVideos(this.job);
    if (before.size !== after.size || changedOutputVideos(before, after).length) throw Error("场景编写期间检测到成片文件变化。");
    if (await this.waitForMissingMaterials(reply)) return false;
    if (result?.blockingCode === "needs_user_clarification") {
      await appendChatMessage(this.job.projectRoot, {role: "assistant", content: result.summary, turnId: reply.turnId});
      await this.state({status: "waiting_user_input", phase: "conversation", stage: "waiting_user_input", message: result.summary, autoResume: false});
      return false;
    }
    if (result?.status !== "completed") throw Error(result?.summary || "场景编写未完成。");
    const current = (await this.resolveCurrentRevisionRequest(request)).revisionRequest;
    await assertKeyframeReviewCurrent(this.job, current, review);
    const data = await Scene.load(this.job, review);
    await this.state({ status: Scene.WAITING, phase: Scene.WAITING, stage: Scene.WAITING, autoResume: false,
      sceneReview: { id: review.id, hash: data.hash, edits: {}, version: 0 }, retryAfter: "", lastError: "",
      message: "单元动画已就绪，拖动时间轴检查元素并调整参数。" });
    return false;
  }

  async production(modelId, revisionRequest, continuationReason = "") {
    const unitTask = this.job.kind === "unit-render-job";
    const review = unitTask ? (await readAtomicState(this.job.projectRoot)).keyframeReview : null;
    let approvedEntry, approvedCanvas;
    if (unitTask) {
      if (!review?.approvedAt) throw new Error("当前完整渲染缺少用户确认的关键帧。");
      await assertKeyframeReviewCurrent(this.job, revisionRequest, review);
      const draft = (await readAtomicState(this.job.projectRoot)).sceneReview;
      if (draft?.id !== review.id || !draft.entry) throw Error("请先确认单元动画参数并开始最终渲染。");
      approvedEntry = draft.entry.file;
      approvedCanvas = draft.entry.canvas;
      await ordinaryPath(Scene.directory(this.job,review), approvedEntry);
      if (await fileDigest(approvedEntry) !== draft.entry.hash || (await Scene.load(this.job,review)).hash !== draft.hash) {
        throw Error("已确认的场景代码或素材发生变化，请重新生成可编辑场景。");
      }
    }
    const instructions = unitTask ? null : await buildAtomicTaskInstructions({
      workspaceRoot: this.workspaceRoot,
      job: this.job,
      skill: this.skill,
      supportSkills: this.supportSkills,
      runtimeContext: this.runtimeContext,
      revisionMessage: `${revisionRequest?.content || ""}${revisionRequest?.mediaContext || ""}`,
    });
    const isRevision = Boolean(revisionRequest?.content);
    const isContinuation = Boolean(String(continuationReason || "").trim());
    await this.state({
      status: isRevision ? "revision_running" : "production_running",
      phase: isRevision ? "revision" : "production",
      stage: isRevision ? "revision_running" : "production_running",
      message: isContinuation
        ? "首个可播放视频尚未形成，Codex 正在同一 Thread 中继续完成当前这一版。"
        : isRevision
          ? "Codex 正在同一制作上下文中生成本轮唯一修改版。"
          : "Codex 正在读取技能并生成首个候选视频；首版落盘后将停止等待你的意见。",
      startedAt: (await readAtomicState(this.job.projectRoot)).startedAt || new Date().toISOString(),
      autoResume: true,
    });
    if (isRevision) {
      await markAtomicRevisionRequestActive(this.job.projectRoot, revisionRequest.revision);
      await this.state({
        revisionAuthorization: {
          revision: Number(revisionRequest.revision || 0),
          source: "right_chat",
          consumedAt: new Date().toISOString(),
          permitsProductionTurns: "until_first_playable_candidate",
        },
      });
    }
    let input = isContinuation ? [
      "继续完成刚才已经开始的同一个候选版本，不要另起一个自我迭代版本。",
      "工作台尚未检测到本轮唯一可播放 MP4。技术问题请在同一项目和 Thread 继续解决；如果用户意图存在影响成片的歧义，先提出具体问题，并返回 status=blocked、blockingCode=needs_user_clarification，等待回答后再制作。",
      `上一轮未完成原因：${continuationReason}`,
      `项目目录：${this.job.projectRoot}`,
      `最终输出目录：${this.job.outputsPath}`,
      "只允许完成当前这一版；首个非空 MP4 落盘后立即返回，不得继续制作 v2、v3 或自我优化版。",
      "正常完成使用 blockingCode=none；缺少不可替代的真实素材使用 missing_required_real_media，并在 materialRequests 逐项列出文件；需要用户回答时使用 needs_user_clarification，并在 summary 写清问题。",
    ].join("\n") : instructions?.input;
    if (review) {
      input = [
        approvedCanvas ? `已确认剪辑台画幅 ${approvedCanvas.width}×${approvedCanvas.height}，编码视频必须保持该宽高，禁止使用示例画幅、更改比例或加边。` : "",
        `用户已确认单元动画的最终参数。唯一画面来源是 ${approvedEntry}。用浏览器打开此 HTML，await window.sceneReady，逐帧 await window.seekUnit(秒数)，截取 canvas 原始尺寸并编码。保持工作台预览的时间和参数，沿用原工程的音轨和交付规格。`,
        `已审核工程入口：${review.entryPath}`,
        ...review.frames.map((frame) => `${frame.seconds} 秒 · ${frame.description} · ${frame.path}`),
        "参考工程与原关键帧用于核对时长和音频。用户在场景编辑器中的调整是最终画面依据。",
        ...(isContinuation ? [`上轮完整渲染的技术问题：${continuationReason}`] : []),
        `在当前任务目录内单独暂存正在编码的文件，等编码器成功退出并验证 MP4 可读后，再把唯一的新候选移动到 ${this.job.outputsPath}。在 outputPaths 返回移动后的路径，保留已有成片和工程，随即返回结构化回执。`,
      ].join("\n");
    }
    const response = await this.runTurn({
      input,
      inputItems: revisionRequest?.attachments?.length ? [{ type: 'text', text: input + (isContinuation ? revisionRequest.mediaContext || '' : '') }, ...revisionRequest.attachments.map((image) => ({ type: 'localImage', path: image.path }))] : undefined,
      outputSchema: OUTPUT_SCHEMA,
      modelId,
      // The profile declares selected skills/tooling as read-only and keeps the
      // OS-enforced write carveout limited to this immutable task root.
      permissionProfile: this.permissionProfiles?.writePermissionProfile,
      runtimeWorkspaceRoots: this.runtimeContext.runtimeWorkspaceRoots,
      timeoutMs: TURN_TIMEOUT_MS,
      phase: isRevision ? "revision" : "production",
    });
    const result = parseStructuredReply(response.content);
    const artifacts = await reconcileAtomicArtifacts(this.job, result?.outputPaths);
    if (result && artifacts.imported.length) {
      response.content = JSON.stringify({ ...result, outputPaths: artifacts.outputPaths });
    }
    await this.saveProductionResponse(response);
    if (artifacts.warnings.length) {
      await this.event("artifacts/rejected-paths", { stage: "collecting_artifacts", message: artifacts.warnings.join("；") });
    }
    await appendChatMessage(this.job.projectRoot, {
      role: "assistant",
      content: result?.summary || extractAssistantDisplayText(response.content),
      turnId: response.turnId,
    });
    if (result?.status === 'blocked' && result?.blockingCode === 'needs_user_clarification') {
      await this.state({ status: 'waiting_user_input', phase: 'conversation', stage: 'waiting_user_input', message: result.summary, autoResume: false, retryAfter: '', currentTurnId: '' });
      return response;
    }
    if (result?.status === "blocked" && result?.blockingCode === "missing_required_real_media") {
      // Preserve the structured Turn receipt for callers and crash recovery;
      // the waiting state is persisted by waitForMissingMaterials().
      await this.waitForMissingMaterials(response);
      return response;
    }
    if (result?.status === "blocked" && result?.blockingCode !== "missing_required_real_media") {
      await this.event("production/non-material-block-continued", {
        phase: isRevision ? "revision" : "production",
        stage: "continuing_first_candidate",
        message: "Codex 返回了非素材类中间阻塞；工作台不会因此停止，正在同一 Thread 继续完成当前版本。",
        turnId: response.turnId,
        data: { summary: result?.summary || "", blockingCode: result?.blockingCode || "none" },
      });
    }
    return response;
  }

  async reviewOnce(modelId, verification) {
    await this.state({
      status: "verifying_visual",
      phase: "verification",
      stage: "verifying_visual",
      message: "Codex 正在执行本轮唯一一次只读代表帧检查；检查结果不会触发自动返修。",
    });
    const selectedSkills = [
      { role: "primary", skill: this.skill },
      ...this.supportSkills.map((skill) => ({ role: "support", skill })),
    ];
    const referenceVerifications = [];
    for (const entry of selectedSkills) {
      let referenceVerification;
      try {
        if (this.job.kind === "unit-render-job") {
          const root = entry.role === "primary" ? this.runtimeContext.skillSnapshotRoot
            : this.runtimeContext.supportSkills.find((skill) => skill.id === entry.skill.id)?.snapshotRoot;
          const frames = [];
          const visit = async (folder) => {
            for (const item of await fsp.readdir(folder, { withFileTypes: true }).catch(() => [])) {
              if (item.isSymbolicLink()) continue;
              const file = path.join(folder, item.name);
              if (item.isDirectory()) await visit(file);
              else if (/\.(png|jpe?g|webp)$/i.test(item.name)) frames.push({ path: file });
            }
          };
          if (root) await visit(path.join(root, "参考帧"));
          referenceVerification = { ok: frames.length > 0, videos: [], frames, mediaChecks: [], errors: [], source: "existing_reference_frames" };
        } else referenceVerification = await this.verifyReference(this.job.projectRoot, entry.skill, {
          workspaceRoot: this.workspaceRoot,
          minFrames: 6,
          frameRoot: path.join(this.job.projectRoot, "逐帧验收", "已选技能参考", `${entry.role}-${entry.skill.id}`),
        });
      } catch (error) {
        referenceVerification = { ok: false, videos: [], frames: [], mediaChecks: [], errors: [error.message || String(error)] };
      }
      referenceVerifications.push({
        role: entry.role,
        id: entry.skill.id,
        title: entry.skill.title,
        skill: entry.skill,
        verification: referenceVerification,
      });
    }
    const visual = buildAtomicVisualReviewInstructions({
      job: this.job,
      skill: this.skill,
      supportSkills: this.supportSkills,
      runtimeContext: this.runtimeContext,
      verification,
      referenceVerification: referenceVerifications[0]?.verification,
      referenceVerifications,
    });
    try {
      const response = await this.runTurn({
        input: visual.input,
        outputSchema: visual.outputSchema,
        modelId,
        reasoningEffort: READ_ONLY_REASONING_EFFORT,
        permissionProfile: this.permissionProfiles?.readPermissionProfile,
        runtimeWorkspaceRoots: this.runtimeContext.runtimeWorkspaceRoots,
        timeoutMs: PREFLIGHT_TIMEOUT_MS,
        phase: "visual_review",
      });
      const visualReview = parseStructuredReply(response.content);
      if (!isVisualReviewShape(visualReview)) throw new Error("代表帧只读检查没有返回有效结构。");
      return { visualReview, turnId: response.turnId, error: "" };
    } catch (error) {
      let recovered = null;
      const state = await readAtomicState(this.job.projectRoot);
      const turnId = String(error?.turnId || state.currentTurnId || state.lastTurnId || "").trim();
      try {
        const snapshot = await this.server.readThread(state.codexThreadId, true);
        recovered = inspectVisualReviewTurn(snapshot, turnId);
      } catch {}
      if (isVisualReviewShape(recovered?.visualReview)) {
        return {
          visualReview: recovered.visualReview,
          turnId: recovered.turnId || turnId,
          error: error.message || String(error),
        };
      }
      return {
        visualReview: {
          passed: false,
          summary: "本轮只读代表帧检查未能返回完整结论，候选视频仍交给用户查看。",
          issues: [error.message || String(error)],
          evidenceFrames: (Array.isArray(verification.frames) ? verification.frames : []).map((entry) => entry.path || entry).filter(Boolean),
          skillFidelity: "等待用户验收",
        },
        turnId,
        error: error.message || String(error),
      };
    }
  }

  async selectSingleCandidateFromUnexpectedMultiple(changedCandidates) {
    const ordered = [...changedCandidates].sort((left, right) => (
      Number(right.mtimeMs || 0) - Number(left.mtimeMs || 0)
      || Number(right.size || 0) - Number(left.size || 0)
      || String(right.path || "").localeCompare(String(left.path || ""))
    ));
    const selected = ordered[0];
    await this.event("production/multiple-candidates-detected", {
      phase: "verification",
      stage: "selecting_first_result",
      message: `检测到 ${ordered.length} 个输出变化；为避免因工作台门禁中断，已只验收最新结果，且不会继续制作第二版或第三版。`,
      data: {
        selectedPath: selected?.path || "",
        ignoredPaths: ordered.slice(1).map((entry) => entry.path),
      },
    });
    return selected ? [selected] : [];
  }

  async finishCandidateForUserReview(modelId, productionResponse, revisionRequest, changedCandidates) {
    let candidates = Array.isArray(changedCandidates) ? changedCandidates : [];
    if (!candidates.length) {
      const reason = "本轮 Turn 已返回，但输出目录中还没有检测到新增或改写的 MP4。";
      await this.state({
        status: "production_running",
        phase: "production",
        stage: "continuing_first_candidate",
        message: `${reason} 工作台不会退出，正在同一 Thread 继续完成首个结果。`,
        autoResume: true,
        currentTurnId: "",
        lastError: reason,
      });
      await this.event("production/candidate-not-yet-created", { phase: "production", stage: "continuing_first_candidate", message: reason });
      return { completed: false, reason };
    }
    await this.state({
      status: "verifying_media",
      phase: "verification",
      stage: "verifying_media",
      message: "正在对本轮唯一候选视频做完整解码并提取代表帧。",
    });
    const verificationResult = await verifyCandidatesIndividually(this, productionResponse, candidates);
    let verification = verificationResult.verification;
    const candidate = verificationResult.candidate;
    if (candidate && verificationResult.ordered.length > 1) {
      await this.event("production/multiple-candidates-detected", {
        phase: "verification", stage: "selecting_first_result",
        message: "本轮有多个输出，已逐个检查并按可播放性、声明顺序、时间、大小和路径选择唯一候选。",
        data: {
          selectedPath: candidate.path,
          ignoredPaths: verificationResult.ordered
            .filter((entry) => candidatePathKey(entry.path) !== candidatePathKey(candidate.path))
            .map((entry) => entry.path),
          attemptedPaths: verificationResult.attempts.map((entry) => entry.candidate.path),
        },
      });
    }
    await this.state({ verification });
    if (!candidate) {
      const reason = `当前输出还不能作为可播放视频。${(verification.errors || []).length ? ` ${verification.errors.join("；")}` : ""}`;
      await this.state({
        status: "production_running",
        phase: "verification",
        stage: "continuing_first_candidate",
        message: `${reason} 工作台不会弹出终止门禁，正在同一 Thread 继续完成当前版本。`,
        autoResume: true,
        currentTurnId: "",
        lastError: reason,
      });
      await this.event("production/candidate-not-yet-playable", {
        phase: "verification",
        stage: "continuing_first_candidate",
        message: reason,
      });
      await this.state({ currentTurnId: "" });
      return { completed: false, reason };
    }

    await this.assertCanContinue();
    const review = await this.reviewOnce(modelId, verification);
    await this.assertCanContinue();
    const state = await readAtomicState(this.job.projectRoot);
    const marker = await writeCompletionMarker(this.job.projectRoot, {
      verification,
      visualReview: review.visualReview,
      threadId: state.codexThreadId,
      turnId: review.turnId || state.lastTurnId,
      revision: revisionRequest?.revision || state.revision || 0,
      acceptedVideoPath: candidate.path,
      awaitingUserReview: true,
    });
    await clearAtomicRevisionRequest(this.job.projectRoot, marker.revision);
    const queuedRevision = await readAtomicRevisionRequest(this.job.projectRoot);
    const hasQueuedRevision = Number(queuedRevision?.revision || 0) > Number(marker.revision || 0);
    const reviewIssues = [
      ...(Array.isArray(verification.errors) ? verification.errors : []),
      ...(review.visualReview?.passed === false && Array.isArray(review.visualReview.issues) ? review.visualReview.issues : []),
    ];
    const reviewMessage = reviewIssues.length
      ? `本轮候选视频已可播放，并已停止自动制作。请先查看视频，再在右侧对话框决定是否修改；只读检查提示：${reviewIssues.join("；")}`
      : "本轮候选视频已可播放，并已停止自动制作。请先查看视频；只有你在右侧对话框发送修改意见后才会生成下一版。";
    const message = hasQueuedRevision
      ? `${reviewMessage} 你在制作期间提交的第 ${queuedRevision.revision} 次修改已保存在同一任务历史中，当前 Worker 退出后会自动继续。`
      : reviewMessage;
    await this.state({
      status: hasQueuedRevision ? "queued" : "awaiting_user_review",
      phase: hasQueuedRevision ? "revision_queue" : "user_review",
      stage: hasQueuedRevision ? "revision_queued" : "awaiting_user_review",
      message,
      progressMode: hasQueuedRevision ? "indeterminate" : "complete",
      progress: hasQueuedRevision ? 0 : 100,
      completedAt: "",
      autoResume: hasQueuedRevision,
      revision: marker.revision,
      completion: marker,
      reviewGate: {
        status: "awaiting_user_review",
        requiresExplicitUserRevision: true,
        candidateVideoPath: marker.acceptedVideo.path,
        candidateRevision: marker.revision,
        enteredAt: new Date().toISOString(),
      },
      visualReview: review.visualReview,
      visualReviewError: review.error,
      repairAttempt: 0,
      recovery: null,
      launchRecovery: null,
      productionContinuation: null,
      productionCheckpoint: null,
      retryAfter: "",
      currentTurnId: "",
      lastError: "",
    });
    await appendChatMessage(this.job.projectRoot, {
      role: "assistant",
      content: message,
      turnId: review.turnId,
    });
    await this.event("task/awaiting-user-review", {
      phase: hasQueuedRevision ? "revision_queue" : "user_review",
      stage: hasQueuedRevision ? "revision_queued" : "awaiting_user_review",
      message,
      data: {
        candidateVideoPath: marker.acceptedVideo.path,
        revision: marker.revision,
        visualPassed: review.visualReview?.passed === true,
        automaticRepairStarted: false,
        queuedRevision: hasQueuedRevision ? queuedRevision.revision : 0,
      },
    });
    await this.state({ currentTurnId: "" });
    return { completed: true, marker };
  }

  async run() {
    const hasJobId = Boolean(this.jobId);
    const hasJobRoot = Boolean(this.jobRoot);
    if (hasJobId === hasJobRoot) throw new Error("Worker 必须在 job id 与 job root 之间二选一。");
    // jobRoot is only a location for validated JSON/Markdown task data. Never
    // require(), import(), or spawn an orchestration program from that folder.
    this.job = hasJobRoot
      ? await loadAtomicJobFromRoot(this.workspaceRoot, this.jobRoot)
      : await loadAtomicJob(this.workspaceRoot, this.jobId);
    await this.assertCanContinue();
    this.lock = await acquireWorkerLock(this.job.projectRoot, this.instanceId);
    await this.startHeartbeat();
    let revisionRequest = await readAtomicRevisionRequest(this.job.projectRoot);
    const continuation = inspectAtomicContinuationAccess({ job: this.job, revisionRequest });
    if (!continuation.allowed) {
      if ([KEYFRAME_REVIEW_STATUS, Scene.WAITING, "waiting_user_input"].includes(continuation.code)) return;
      const message = continuation.message || "候选视频正在等待用户验收，未收到明确修改意见。";
      await this.state({
        status: "awaiting_user_review",
        phase: "user_review",
        stage: "awaiting_user_review",
        message,
        autoResume: false,
        currentTurnId: "",
        reviewGate: {
          status: "awaiting_user_review",
          requiresExplicitUserRevision: true,
          candidateVideoPath: continuation.videoPath || this.job.completion?.acceptedVideo?.path || "",
          candidateRevision: Number(this.job.state?.revision || 0),
          enteredAt: this.job.state?.reviewGate?.enteredAt || new Date().toISOString(),
        },
      });
      await this.event("worker/blocked-by-user-review-gate", {
        phase: "user_review",
        stage: "awaiting_user_review",
        message,
        data: { automaticProductionStarted: false },
      });
      await this.state({ currentTurnId: "" });
      return;
    }
    await this.state({ status: "preparing", phase: "preparing", stage: "preparing", message: "独立 Worker 已接管任务，正在连接 Codex App Server。", lastError: "" });
    await this.event("worker/started", { phase: "preparing", stage: "worker_started", message: `长期任务 Worker 已启动（PID ${process.pid}）。` });

    this.narrationTiming = (await Promise.all([narrationTimingInput(this.job), timelinePresenterInput(this.job)]))
      .filter(Boolean).join("\n\n");
    this.skill = await resolveAndVerifyManifestSkill(this.workspaceRoot, {
      id: this.job.skillId,
      root: this.job.skillPath,
      skillFile: this.job.skillFile || path.join(String(this.job.skillPath || ""), "SKILL.md"),
      skillEntrySha256: this.job.skillEntrySha256,
      referenceVideoPath: this.job.referenceVideoPath,
    }, "主模板技能", { allowLegacyId: Number(this.job.schemaVersion || 0) < 4,
      allowFreeUnit: this.job.kind === "unit-render-job" });
    const supportDescriptors = Array.isArray(this.job.supportSkills) ? this.job.supportSkills : [];
    const supportIds = new Set();
    for (const descriptor of supportDescriptors) {
      const supportId = String(descriptor?.id || "").trim();
      if (!supportId || supportId === this.skill.id || supportIds.has(supportId)) {
        throw new Error("叠加小技能清单包含空 ID、主模板或重复技能。");
      }
      supportIds.add(supportId);
    }
    this.supportSkills = await Promise.all(supportDescriptors.map((descriptor, index) => (
      resolveAndVerifyManifestSkill(this.workspaceRoot, descriptor, `第 ${index + 1} 个叠加小技能`)
    )));
    this.runtimeContext = await prepareAtomicTaskContext({
      workspaceRoot: this.workspaceRoot,
      job: this.job,
      skill: this.skill,
      supportSkills: this.supportSkills,
    });
    await this.configureProductionPermissions();
    await this.event("context/allowlist-ready", {
      phase: "preparing",
      stage: "context_allowlist",
      message: this.skill.id === FREE_UNIT_ID ? "已准备单元文稿、共建画布、素材和自由生成规则。"
        : `已建立一个主模板和 ${this.supportSkills.length} 个叠加小技能的完整读取白名单；任务上下文与来源校验只采信已选技能，系统写入仅限当前任务目录。`,
      data: {
        runtimeRootCount: this.runtimeContext.runtimeWorkspaceRoots.length,
        selectedHistoryRootCount: Array.isArray(this.runtimeContext.selectedHistoryRoots)
          ? this.runtimeContext.selectedHistoryRoots.length
          : 0,
        excludedPathCount: this.runtimeContext.excludedPaths.length,
        sharedRuleCount: this.runtimeContext.sharedRules.length,
        supportSkillCount: this.supportSkills.length,
        permissionProfile: this.permissionProfiles?.writePermissionProfile || "",
        permissionReadRootCount: this.permissionProfiles?.readRoots?.length || 0,
        warnings: this.runtimeContext.warnings,
      },
    });

    const status = await this.server.getStatus({ refresh: true });
    if (!status.canRun) throw new Error(status.message || "Codex App Server 尚未登录。 ");
    const selectedModel = await resolveAvailableModel(this.server, this.job.modelId);
    const modelId = selectedModel.id || selectedModel.model;
    const stableInstructions = await buildAtomicTaskInstructions({
      workspaceRoot: this.workspaceRoot,
      job: this.job,
      skill: this.skill,
      supportSkills: this.supportSkills,
      runtimeContext: this.runtimeContext,
    });
    this.task = await this.createOrResumeTask(modelId, stableInstructions);

    if (this.job.kind === "unit-render-job") {
      const review = (await readAtomicState(this.job.projectRoot)).keyframeReview;
      if (!review?.approvedAt && this.skill.id !== FREE_UNIT_ID && !(await this.preflight(modelId))) return;
      if (!(await this.ensureApprovedKeyframes(modelId, revisionRequest))) return;
    }

    // Reconcile a crash-created output before spending a preflight Turn. A
    // playable file already on disk is a deliverable candidate, not a reason to
    // start a second autonomous production pass.
    this.startupRecoveryResult = await this.recoverUndeliveredCandidate(modelId, revisionRequest);
    revisionRequest = this.startupRecoveryResult.revisionRequest || revisionRequest || null;
    if (this.startupRecoveryResult.handled) return;

    if (this.job.kind !== "unit-render-job" && this.skill.id !== FREE_UNIT_ID && !(await this.preflight(modelId))) return;
    await this.assertCanContinue();
    revisionRequest = await readAtomicRevisionRequest(this.job.projectRoot);
    if (revisionRequest) {
      const archived = await archiveAcceptedVideo(this.job.projectRoot, revisionRequest.revision);
      if (archived) {
        await this.event("revision/previous-version-archived", {
          phase: "revision",
          stage: "archived_previous_version",
          message: "上一版已由工作台独立归档，修改失败时仍可恢复。",
          data: { sourcePath: archived.sourcePath, path: archived.path, sha256: archived.sha256 },
        });
      }
    }
    await this.runProductionLoop(modelId, revisionRequest);
  }

  async waitForMissingMaterials(response) {
    const result = parseStructuredReply(response?.content);
    if (result?.status !== "blocked" || result?.blockingCode !== "missing_required_real_media") return false;
    const materialRequests = (Array.isArray(result.materialRequests) ? result.materialRequests : []).slice(0, 30)
      .map((entry) => ({
        title: String(entry?.title || "").trim().slice(0, 160),
        kind: ["image", "video", "audio"].includes(entry?.kind) ? entry.kind : "media",
        instructions: String(entry?.instructions || "").trim().slice(0, 1000),
      })).filter((entry) => entry.title);
    await this.state({
      status: "waiting_materials", phase: "production", stage: "waiting_materials",
      message: result.summary || "缺少不可替代的用户真实素材，已保留现场等待补充。",
      materialRequests,
      autoResume: false, retryAfter: "", currentTurnId: "",
    });
    return true;
  }

  async resolveCurrentRevisionRequest(suppliedRevisionRequest = null) {
    const [state, queue] = await Promise.all([
      readAtomicState(this.job.projectRoot),
      readAtomicRevisionQueue(this.job.projectRoot),
    ]);
    const queued = Array.isArray(queue?.requests) ? queue.requests[0] : null;
    const suppliedRevision = Number(suppliedRevisionRequest?.revision || 0);
    const stateRevision = Number(state?.revision || 0);
    const effective = queued || (suppliedRevision > stateRevision ? suppliedRevisionRequest : null);
    return {
      state,
      queue,
      revisionRequest: effective,
      revision: Number(effective?.revision || stateRevision || 0),
    };
  }

  async persistProductionCheckpoint(suppliedRevisionRequest = null) {
    return this.enqueue(async () => {
      let state = await readAtomicState(this.job.projectRoot);
      let queue = await readAtomicRevisionQueue(this.job.projectRoot);
      let revisionRequest = queue.requests[0]
        || (Number(suppliedRevisionRequest?.revision || 0) > Number(state.revision || 0) ? suppliedRevisionRequest : null);
      let revision = Number(revisionRequest?.revision || state.revision || 0);
      const before = await snapshotCurrentOutputVideos(this.job);
      // A user can submit a revision while the baseline is being hashed. Re-read
      // the queue immediately before persisting so the checkpoint names the work
      // that the next Turn will actually execute.
      const latestQueue = await readAtomicRevisionQueue(this.job.projectRoot);
      if (latestQueue.requests[0] && Number(latestQueue.requests[0].revision) !== revision) {
        queue = latestQueue;
        revisionRequest = latestQueue.requests[0];
        revision = Number(revisionRequest.revision);
      }
      const startedAt = new Date().toISOString();
      const checkpoint = {
        schemaVersion: 1,
        revision,
        requestContentSha256: revisionRequest?.content
          ? crypto.createHash("sha256").update(String(revisionRequest.content)).digest("hex")
          : "",
        before: [...before.values()],
        response: null,
        turnId: "",
        startedAt,
      };
      state = await patchAtomicState(this.job.projectRoot, {
        revision,
        productionRevision: revision,
        productionCheckpoint: checkpoint,
        currentTurnId: "",
        lastError: "",
      });
      return { state, queue, revisionRequest, revision, before, checkpoint };
    });
  }

  async recoverUndeliveredCandidate(modelId, suppliedRevisionRequest = null) {
    await this.assertCanContinue();
    const resolved = await this.resolveCurrentRevisionRequest(suppliedRevisionRequest);
    let state = resolved.state;
    const currentRequest = resolved.revisionRequest;
    const currentRevision = resolved.revision;
    const checkpoint = state.productionCheckpoint && typeof state.productionCheckpoint === "object"
      ? state.productionCheckpoint
      : null;
    const hasDeliveredCandidate = Boolean(
      state.reviewGate?.candidateVideoPath
      || state.completion?.acceptedVideo?.path
      || this.job.completion?.acceptedVideo?.path,
    );
    const userAccepted = state.completion?.userAcceptance?.status === "accepted"
      || this.job.completion?.userAcceptance?.status === "accepted"
      || String(state.status || "") === "completed";
    let recoveredResponse = null;
    let outputAfter = await snapshotCurrentOutputVideos(this.job);
    let candidates = [];

    if (checkpoint) {
      const checkpointRevision = Number(checkpoint.revision);
      const validRevision = Number.isInteger(checkpointRevision) && checkpointRevision === currentRevision;
      const validBaseline = Array.isArray(checkpoint.before);
      if (!validRevision || !validBaseline) {
        await this.event("recovery/stale-production-checkpoint", {
          phase: "recovering",
          stage: "recovering",
          message: "发现与当前有效修订号不一致或不完整的生产检查点，已忽略其候选差异，避免把旧版本输出误认成本轮结果。",
          data: {
            checkpointRevision: Number.isFinite(checkpointRevision) ? checkpointRevision : null,
            currentRevision,
            hasBaseline: validBaseline,
          },
        });
        await this.state({
          productionCheckpoint: null,
          productionRevision: currentRevision,
          productionCheckpointRecovery: {
            status: "stale_ignored",
            checkpointRevision: Number.isFinite(checkpointRevision) ? checkpointRevision : null,
            currentRevision,
            checkedAt: new Date().toISOString(),
          },
        });
      } else {
        recoveredResponse = checkpoint.response && typeof checkpoint.response === "object"
          ? { ...checkpoint.response }
          : null;
        if (recoveredResponse) {
          await ingestAtomicGeneratedImages(this.job, recoveredResponse.generatedImages).catch(() => {});
          const parsed = parseStructuredReply(recoveredResponse.content);
          const artifacts = await reconcileAtomicArtifacts(this.job, parsed?.outputPaths);
          if (parsed && artifacts.imported.length) {
            recoveredResponse.content = JSON.stringify({ ...parsed, outputPaths: artifacts.outputPaths });
          }
          await this.saveProductionResponse(recoveredResponse);
          outputAfter = await snapshotCurrentOutputVideos(this.job);
        }
        const beforeMap = new Map(checkpoint.before
          .filter((entry) => entry && entry.path)
          .map((entry) => [path.resolve(entry.path), entry]));
        candidates = changedOutputVideos(beforeMap, outputAfter);
        // A response may name a file that was written just before the snapshot
        // boundary and therefore has no detectable delta. Admit it only when the
        // current file is inside this task's output snapshot.
        if (recoveredResponse) {
          const declared = outputPathCandidates(this.job, recoveredResponse);
          const byPath = new Map([...outputAfter.values()].map((entry) => [candidatePathKey(entry.path), entry]));
          for (const declaredPath of declared) {
            const entry = byPath.get(candidatePathKey(declaredPath));
            if (entry && !candidates.some((candidate) => candidatePathKey(candidate.path) === candidatePathKey(entry.path))) {
              candidates.push(entry);
            }
          }
        }
      }
    } else if (!currentRequest && !hasDeliveredCandidate && !userAccepted) {
      // Older tasks created before production checkpoints existed can still have
      // a valid first MP4. Treat the current output set as undelivered once, then
      // install a normal completion marker so future starts use the review gate.
      candidates = [...outputAfter.values()];
    }

    if (!candidates.length) {
      if (recoveredResponse && await this.waitForMissingMaterials(recoveredResponse)) {
        return { handled: true, reason: "missing_required_real_media", revisionRequest: currentRequest, revision: currentRevision };
      }
      return { handled: false, reason: "", revisionRequest: currentRequest, revision: currentRevision, candidates: [] };
    }

    const candidateResponse = recoveredResponse || {
      content: JSON.stringify({
        status: "completed",
        summary: "恢复上次中断前已经落盘、但尚未完成工作台验收的首个候选。",
        outputPaths: candidates.map((entry) => entry.path),
        blockingCode: "none",
      }),
    };
    const outcome = await this.finishCandidateForUserReview(
      modelId,
      candidateResponse,
      currentRequest,
      candidates,
    );
    return {
      handled: Boolean(outcome?.completed),
      reason: outcome?.reason || "",
      revisionRequest: currentRequest,
      revision: currentRevision,
      candidates,
    };
  }

  async runProductionLoop(modelId, revisionRequest) {
    await this.assertCanContinue();
    let recovery = this.startupRecoveryResult;
    if (!recovery) recovery = await this.recoverUndeliveredCandidate(modelId, revisionRequest);
    this.startupRecoveryResult = null;
    revisionRequest = recovery?.revisionRequest || revisionRequest || null;
    if (recovery?.handled) return;
    let continuationReason = recovery?.reason || "";
    let outputBeforeProduction = await snapshotCurrentOutputVideos(this.job);

    while (true) {
      await this.assertCanContinue();
      const checkpoint = await this.persistProductionCheckpoint(revisionRequest);
      revisionRequest = checkpoint.revisionRequest || revisionRequest || null;
      if (!(await this.ensureApprovedKeyframes(modelId, revisionRequest))) return;
      outputBeforeProduction = checkpoint.before;
      const productionResponse = await this.production(modelId, revisionRequest, continuationReason);
      if (!productionResponse) return;
      await this.saveProductionResponse(productionResponse);
      const productionResult = parseStructuredReply(productionResponse.content);
      if (productionResult?.status === 'blocked' && productionResult?.blockingCode === 'needs_user_clarification') return;
      if (productionResult?.status === "blocked"
          && productionResult?.blockingCode === "missing_required_real_media") {
        // production() already persisted waiting_materials and retained the
        // structured response. Do not run candidate verification on an empty
        // output set or turn this material gate into a retry loop.
        return;
      }
      const outputAfterProduction = await snapshotCurrentOutputVideos(this.job);
      const changedCandidates = changedOutputVideos(outputBeforeProduction, outputAfterProduction);
      const outcome = await this.finishCandidateForUserReview(
        modelId,
        productionResponse,
        revisionRequest,
        changedCandidates,
      );
      if (outcome?.completed) return;
      if (await this.waitForMissingMaterials(productionResponse)) return;
      continuationReason = outcome?.reason || "首个可播放视频尚未形成。";
      outputBeforeProduction = outputAfterProduction;
      const currentState = await readAtomicState(this.job.projectRoot);
      const retry = nextAtomicRecovery(currentState.productionContinuation, {
        fingerprint: await atomicProgressFingerprint(this.job.projectRoot),
        revision: checkpoint.revision || revisionRequest?.revision || currentState.revision || 0,
        reason: continuationReason,
      });
      const message = retry.exhausted
        ? `连续 ${retry.recovery.failureCount} 次尝试没有工程或素材进展，已暂停重复制作。${continuationReason} 现场和原 Thread 已保留，可在处理原因后点击继续制作。`
        : `本轮尚未完成，${Math.round(retry.delayMs / 1000)} 秒后继续同一版本。${continuationReason}`;
      await this.state({ productionContinuation: retry.recovery, retryAfter: retry.retryAfter,
        status: retry.exhausted ? "needs_review" : "production_running", autoResume: !retry.exhausted,
        stage: retry.exhausted ? "no_progress" : "retry_wait", message, currentTurnId: "" });
      if (retry.exhausted) {
        await appendChatMessage(this.job.projectRoot, { role: "assistant", content: message });
        return;
      }
      const deadline = Date.now() + retry.delayMs;
      while (Date.now() < deadline) {
        await this.assertCanContinue();
        await new Promise((resolve) => setTimeout(resolve, Math.min(1000, deadline - Date.now())));
      }
      await this.assertCanContinue();
      // A revision may have arrived while the current version was waiting. The
      // next checkpoint re-reads the queue and atomically switches to it.
      const latest = await this.resolveCurrentRevisionRequest(revisionRequest);
      revisionRequest = latest.revisionRequest || revisionRequest || null;
    }
  }

  async dispose() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    await this.stateChain.catch(() => {});
    if (this.job && this.lock) {
      const [pendingRevision, state] = await Promise.all([
        readAtomicRevisionRequest(this.job.projectRoot).catch(() => null),
        readAtomicState(this.job.projectRoot).catch(() => null),
      ]);
      if (pendingRevision
          && Number(pendingRevision.revision || 0) > Number(state?.revision || 0)
          && String(state?.status || "") === "awaiting_user_review") {
        await this.state({
          status: "queued",
          phase: "revision_queue",
          stage: "revision_queued",
          message: `第 ${pendingRevision.revision} 次修改已保存在历史队列，当前 Worker 退出后会自动继续同一个 Thread。`,
          autoResume: true,
          completedAt: "",
        }).catch(() => {});
      }
    }
    if (this.leaseHeartbeat) {
      const state = this.job ? await readAtomicState(this.job.projectRoot).catch(() => null) : null;
      const terminal = ["completed", "failed", "cancelled"].includes(String(state?.status || ""))
        ? String(state.status)
        : "stopped";
      await this.leaseHeartbeat.stop(terminal, { jobId: this.job?.id || this.jobId, status: state?.status || terminal }).catch(() => {});
    }
    this.server.dispose();
    if (this.lock?.handle) await this.lock.handle.close().catch(() => {});
    if (this.lock?.lockPath) {
      const owner = await fsp.readFile(this.lock.lockPath, "utf8").then(JSON.parse).catch(() => null);
      if (owner?.instanceId === this.lock.instanceId) await fsp.unlink(this.lock.lockPath).catch(() => {});
      this.lock = null;
    }
  }
}

async function runCli() {
  const args = parseArgs(process.argv.slice(2));
  const worker = new AtomicTaskWorker(args);
  let signalStopping = false;
  const stopForSignal = async (signal) => {
    if (signalStopping) return;
    signalStopping = true;
    await worker.requestUserStop(`用户主动停止制作（${signal}）`).catch(() => {});
    await worker.dispose().catch(() => {});
    process.exit(0);
  };
  process.once("SIGTERM", () => { stopForSignal("SIGTERM"); });
  process.once("SIGINT", () => { stopForSignal("SIGINT"); });
  try {
    await worker.run();
  } catch (error) {
    if (worker.job && worker.lock) {
      const rawMessage = error.message || String(error);
      const stopRequest = await readAtomicStopRequest(worker.job.projectRoot).catch(() => null);
      const userStopped = worker.userStopRequested || error?.code === "ATOMIC_USER_STOPPED" || Boolean(stopRequest);
      const quotaBlocked = /usage limit|purchase more credits|额度|credits?/i.test(rawMessage);
      const currentState = await readAtomicState(worker.job.projectRoot);
      const revision = await readAtomicRevisionRequest(worker.job.projectRoot);
      const retry = nextAtomicRecovery(currentState.recovery, {
        fingerprint: await atomicProgressFingerprint(worker.job.projectRoot),
        revision: revision?.revision || currentState.revision || 0, reason: rawMessage,
      });
      const publicMessage = userStopped
        ? stopRequest?.reason || "用户主动停止制作。任务现场和同一 Codex Thread 已保留。"
        : quotaBlocked
        ? `Codex 当前额度不足，任务现场和原 Thread 已保留；额度恢复后可继续完成。服务端信息：${rawMessage}`
        : retry.exhausted
        ? `连续 ${retry.recovery.failureCount} 次恢复没有进展，已暂停重复尝试。${rawMessage} 现场和原 Thread 已保留，处理后可点击继续制作。`
        : `制作现场和同一 Codex Thread 已保留，${retry.delayMs / 1000} 秒后自动接管。暂时信息：${rawMessage}`;
      await worker.state({
        status: userStopped ? "stopped" : quotaBlocked ? "waiting_quota" : retry.exhausted ? "needs_review" : "queued",
        phase: userStopped ? "user_stopped" : quotaBlocked ? "external_wait" : "recovering",
        stage: userStopped ? "user_stopped" : quotaBlocked ? "waiting_quota" : retry.exhausted ? "no_progress" : "worker_restart_pending",
        message: publicMessage,
        lastError: error.stack || error.message || String(error),
        autoResume: !userStopped && !quotaBlocked && !retry.exhausted,
        recovery: retry.recovery,
        retryAfter: userStopped || quotaBlocked ? "" : retry.retryAfter,
        currentTurnId: "",
      }).catch(() => {});
      await worker.event(userStopped ? "task/user-stopped" : quotaBlocked ? "task/waiting-quota" : "task/recovery-queued", {
        phase: userStopped ? "user_stopped" : quotaBlocked ? "external_wait" : "recovering",
        stage: userStopped ? "user_stopped" : quotaBlocked ? "waiting_quota" : "worker_restart_pending",
        message: publicMessage,
      }).catch(() => {});
      await appendChatMessage(worker.job.projectRoot, { role: "assistant", content: publicMessage }).catch(() => {});
    }
    process.stderr.write(`${error.stack || error.message || error}\n`);
    process.exitCode = worker.userStopRequested || error?.code === "ATOMIC_USER_STOPPED" ? 0 : 1;
  } finally {
    process.removeAllListeners("SIGTERM");
    process.removeAllListeners("SIGINT");
    await worker.dispose();
  }
}

if (require.main === module) runCli();

module.exports = {
  ACTIVE_TURN_TIMEOUT_MS: TURN_TIMEOUT_MS,
  AtomicTaskWorker,
  acquireWorkerLock,
  changedOutputVideos,
  inspectVisualReviewTurn,
  isVisualReviewShape,
  latestTurn,
  parseArgs,
  processAlive,
  removeCollaborationCanvasInvariantSources,
  resolveAndVerifyManifestSkill,
  selectReviewCandidate,
  snapshotCurrentOutputVideos,
  UserStopRequestedError,
  verificationPlayableVideos,
  candidatePathKey,
  candidateSort,
  scopeVerificationToCandidate,
  verifyCandidatesIndividually,
};
