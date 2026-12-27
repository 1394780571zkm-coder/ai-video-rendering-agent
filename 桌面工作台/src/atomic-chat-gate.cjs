const path = require("node:path");

const PLAYABLE_VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const ACTIVE_TURN_STATUSES = new Set(["inprogress", "running", "started", "pending", "queued"]);
const TERMINAL_TURN_STATUSES = new Set(["completed", "failed", "interrupted", "cancelled", "canceled"]);

function normalizeStatus(value) {
  return String(value || "")
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replaceAll("-", "_");
}

function compactStatus(value) {
  return normalizeStatus(value).replaceAll("_", "");
}

function playableAtomicVideos(job = {}) {
  const outputRoot = path.resolve(String(job.outputsPath || path.join(job.projectRoot || job.jobRoot || ".", "输出结果")));
  const videos = (Array.isArray(job.outputs) ? job.outputs : []).filter((entry) => {
    const filePath = String(entry?.path || "").trim();
    const extension = String(entry?.extension || path.extname(filePath)).toLowerCase();
    if (!filePath || !PLAYABLE_VIDEO_EXTENSIONS.has(extension) || Number(entry?.size || 0) <= 0) return false;
    const relative = path.relative(outputRoot, path.resolve(filePath));
    if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false;
    return !relative.split(path.sep).includes("历史版本");
  });
  const reviewGate = job.state?.reviewGate || job.reviewGate || {};
  const preferredPath = String(
    reviewGate.candidateVideoPath
    || (!reviewGate.contractViolation && (job.completion?.acceptedVideo?.path || job.state?.completion?.acceptedVideo?.path))
    || "",
  ).trim();
  if (preferredPath) {
    const preferredKey = path.resolve(preferredPath).toLowerCase();
    const preferred = videos.find((entry) => path.resolve(entry.path).toLowerCase() === preferredKey);
    return preferred ? [preferred] : [];
  }
  return videos.slice(0, 1);
}

function latestThreadTurn(thread = {}) {
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  return turns.at(-1) || null;
}

function inspectTurnState(thread = {}) {
  const turn = latestThreadTurn(thread);
  if (!turn) return { active: false, terminal: false, status: "missing", turnId: "" };
  const normalized = normalizeStatus(turn.status || turn.state);
  const compact = compactStatus(normalized);
  if (ACTIVE_TURN_STATUSES.has(compact)) {
    return { active: true, terminal: false, status: normalized, turnId: String(turn.id || "") };
  }
  if (TERMINAL_TURN_STATUSES.has(compact)) {
    return { active: false, terminal: true, status: normalized, turnId: String(turn.id || "") };
  }
  return { active: false, terminal: false, status: normalized || "unknown", turnId: String(turn.id || "") };
}

function denied(code, message, details = {}) {
  return { allowed: false, code, message, ...details };
}

function inspectAtomicRevisionIntent(value) {
  const content = String(value || "").trim();
  if (!content) return denied("revision_empty", "发送内容不能为空。");
  return {
    allowed: true,
    code: "user_message_confirmed",
    message: "消息已按用户原意交给同一个 Codex 制作上下文理解，不再使用关键词脚本判断修改意图。",
  };
}

function isExplicitAtomicRevisionRequest(job = {}, request = null) {
  if (!request || typeof request !== "object" || Array.isArray(request)) return false;
  const content = String(request.content || "").trim();
  const requestedRevision = Number(request.revision);
  const currentRevision = Number(job.state?.revision ?? job.revision ?? 0);
  return Boolean(
    request.intent === "user_revision"
    && inspectAtomicRevisionIntent(content).allowed
    && Number.isInteger(requestedRevision)
    && requestedRevision > 0
    && Number.isInteger(currentRevision)
    && currentRevision >= 0
    && (requestedRevision === currentRevision + 1 || (request.continuation === 'user_clarification_answer' && requestedRevision === currentRevision))
  );
}

function inspectAtomicContinuationAccess({ job, revisionRequest } = {}) {
  if (!job) return denied("job_missing", "找不到当前原子技能任务。");
  if (job.state?.status === "awaiting_scene_review") return denied("awaiting_scene_review", "请先确认单元动画参数。 ");
  if (job.state?.status === "awaiting_keyframe_review") {
    return denied("awaiting_keyframe_review", "关键帧正在等待用户确认。请在右侧修改画面或确认后生成可编辑单元动画。");
  }
  if (job.kind === "unit-render-job" && job.state?.status === "waiting_user_input") {
    return denied("waiting_user_input", "请先在右侧回答助手的问题。");
  }
  const videos = playableAtomicVideos(job);
  if (!videos.length) {
    return {
      allowed: true,
      code: "no_reviewable_video",
      message: "当前还没有可供用户验收的成片，可以继续完成首版。",
    };
  }
  const deliveredCandidatePath = String(
    job.state?.reviewGate?.candidateVideoPath
    || job.reviewGate?.candidateVideoPath
    || job.state?.completion?.acceptedVideo?.path
    || job.completion?.acceptedVideo?.path
    || "",
  ).trim();
  if (!deliveredCandidatePath) {
    return {
      allowed: true,
      code: "undelivered_candidate_needs_verification",
      message: "已有视频文件尚未完成工作台验收，允许继续同一任务完成首版交付，不会重新开启自我迭代。",
      videoPath: videos[0]?.path || '',
    };
  }
  if (isExplicitAtomicRevisionRequest(job, revisionRequest)
      || (job.kind === "unit-render-job" && revisionRequest?.intent === "user_revision"
        && revisionRequest.revision === Number(job.state?.productionRevision))) {
    return {
      allowed: true,
      code: "explicit_user_revision",
      message: "已收到用户从右侧对话框发送给同一制作上下文的下一版要求。",
      revision: Number(revisionRequest.revision),
      videoPath: videos[0]?.path || '',
    };
  }
  return denied(
    "user_revision_required",
    "首个可播放视频已经交付并正在等待你的验收。只有你从右侧对话框发送新消息后，才会生成下一版。",
    { videoPath: videos[0]?.path || '' },
  );
}

async function inspectAtomicChatAccess({ job, inspection, launching = false, readThread } = {}) {
  if (!job) return denied("job_missing", "找不到当前原子技能任务。");
  const threadId = String(job.state?.codexThreadId || job.codexThreadId || job.threadId || "").trim();
  if (!threadId) return denied("thread_missing", "这个任务还没有建立制作 Thread，暂时不能继续修改。");
  const videos = playableAtomicVideos(job);
  const awaitingAnswer = (job.state?.status || job.status) === 'waiting_user_input';
  const reviewingKeyframes = (job.state?.status || job.status) === "awaiting_keyframe_review";
  if (!videos.length && !awaitingAnswer && !reviewingKeyframes) return denied("video_missing", "当前任务还没有可播放的成片，暂时不能进入视频修改。");
  if (launching) return denied("worker_starting", "当前视频 Worker 正在启动，请等本轮结束后再提交修改。", { threadId, videoPath: videos[0]?.path || '' });
  if (inspection?.alive) return denied("worker_active", "当前视频仍在自主制作，请等本轮结束后再提交修改。", { threadId, videoPath: videos[0]?.path || '' });
  if (typeof readThread !== "function") return denied("thread_check_unavailable", "暂时无法确认原制作 Thread 是否空闲。", { threadId, videoPath: videos[0]?.path || '' });

  let thread;
  try {
    thread = await readThread(threadId);
  } catch (error) {
    return denied("thread_unavailable", `原制作 Thread 暂时无法恢复：${error.message || "读取失败"}`, {
      threadId,
      videoPath: videos[0]?.path || '',
    });
  }
  if (!thread || typeof thread !== "object" || (thread.id && String(thread.id) !== threadId)) {
    return denied("thread_mismatch", "Codex 返回的制作 Thread 与当前任务不一致，已阻止并发修改。", {
      threadId,
      videoPath: videos[0]?.path || '',
    });
  }
  const turn = inspectTurnState(thread);
  if (turn.active) {
    return denied("turn_active", "原制作 Thread 仍有 Turn 在运行，请等待它结束后再提交修改。", {
      threadId,
      videoPath: videos[0]?.path || '',
      turnId: turn.turnId,
      turnStatus: turn.status,
    });
  }
  if (!turn.terminal) {
    return denied("turn_state_unknown", `无法确认原制作 Thread 最后一轮是否结束（${turn.status}），已阻止并发修改。`, {
      threadId,
      videoPath: videos[0]?.path || '',
      turnId: turn.turnId,
      turnStatus: turn.status,
    });
  }
  return {
    allowed: true,
    code: "ready",
    message: reviewingKeyframes ? "可在原制作对话中修改当前关键帧。" : "可在原制作 Thread 中继续修改当前成片。",
    threadId,
    videoPath: videos[0]?.path || '',
    turnId: turn.turnId,
    turnStatus: turn.status,
  };
}

module.exports = {
  ACTIVE_TURN_STATUSES,
  PLAYABLE_VIDEO_EXTENSIONS,
  TERMINAL_TURN_STATUSES,
  inspectAtomicContinuationAccess,
  inspectAtomicChatAccess,
  inspectAtomicRevisionIntent,
  inspectTurnState,
  isExplicitAtomicRevisionRequest,
  latestThreadTurn,
  normalizeStatus,
  playableAtomicVideos,
};
