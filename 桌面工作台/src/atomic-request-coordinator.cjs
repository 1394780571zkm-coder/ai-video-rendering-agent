const crypto = require("node:crypto");

// A lost IPC reply must be safe to retry, including after a desktop restart.
function atomicCreationIdentity(request = {}) {
  const requestId = String(request.requestId || "").trim();
  if (requestId && !/^[a-zA-Z0-9_-]{8,128}$/.test(requestId)) throw new Error("任务提交编号无效，请重新提交。");
  const canonical = {
    title: request.title || request.name || "",
    skillId: request.skillId || request.selectedSkillId || "",
    sourceText: request.sourceText || request.text || request.narration || request.source?.text || "",
    sourcePath: request.sourcePath || request.source?.path || "",
    modelId: request.modelId || "", reasoningEffort: request.reasoningEffort || "high", serviceTier: request.serviceTier || "",
    userMaterials: (request.userMaterials || []).map((entry) => ({ sourcePath: entry.sourcePath, note: entry.note, size: entry.size })),
  };
  return { requestId, requestHash: crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex") };
}

function createAtomicRequestCoordinator() {
  const pending = new Map();
  return async function run(identity, operation) {
    if (!identity.requestId) return operation();
    const previous = pending.get(identity.requestId);
    if (previous) {
      if (previous.hash !== identity.requestHash) throw new Error("同一提交编号对应的文稿已变化，请重新提交。");
      return previous.promise;
    }
    const promise = Promise.resolve().then(operation);
    pending.set(identity.requestId, { hash: identity.requestHash, promise });
    try { return await promise; } finally { pending.delete(identity.requestId); }
  };
}

function atomicJobsFingerprint(jobs) {
  return JSON.stringify(jobs.map((job) => ({
    id: job.jobId, status: job.status, phase: job.phase, stage: job.stage,
    updatedAt: job.updatedAt, eventCount: job.eventCount, worker: job.worker,
    reviewGate: job.reviewGate, completion: job.completion, revisionQueue: job.revisionQueue,
    chat: job.chatMessages?.map((entry) => [entry.id, entry.content]),
    media: [job.outputs, job.assets, job.frames].map((files) => (files || []).map((entry) => [entry.path, entry.size, entry.modifiedAt])),
  })));
}

module.exports = { atomicCreationIdentity, createAtomicRequestCoordinator, atomicJobsFingerprint };
