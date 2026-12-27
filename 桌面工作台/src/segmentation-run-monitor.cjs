const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const MAX_VISIBLE_EVENTS = 120;

function safeFilePart(value) {
  return String(value || "narration")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || "narration";
}

function compactTimestamp(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
}

function itemTypeLabel(type) {
  return {
    reasoning: "模型推理",
    agentMessage: "结构化结果",
    plan: "分析计划",
    commandExecution: "命令执行",
    fileChange: "文件修改",
    contextCompaction: "上下文整理",
    dynamicToolCall: "工具调用",
  }[type] || String(type || "工作项");
}

function summarizeNotification(method, params = {}) {
  const item = params.item || {};
  const turn = params.turn || {};
  const threadId = params.threadId || params.thread?.id || "";
  const turnId = params.turnId || turn.id || "";
  const itemType = item.type || "";
  const turnStatus = turn.status || "";
  let message;

  switch (method) {
    case "thread/started":
      message = "Codex 分析线程已经建立";
      break;
    case "thread/status/changed":
      message = `线程状态更新：${params.status || params.thread?.status || "已更新"}`;
      break;
    case "turn/started":
      message = "Turn 已开始，模型正在处理文稿与规则";
      break;
    case "turn/completed":
      message = `Turn 已结束：${turnStatus || "completed"}`;
      break;
    case "item/started":
      message = `${itemTypeLabel(itemType)}开始`;
      break;
    case "item/completed":
      message = `${itemTypeLabel(itemType)}完成${item.status ? `：${item.status}` : ""}`;
      break;
    case "item/agentMessage/delta":
      message = `收到结构化输出增量：+${String(params.delta || "").length} 字符`;
      break;
    default:
      message = `收到 App Server 通知：${method}`;
  }

  return { method, message, threadId, turnId, itemType, turnStatus };
}

class SegmentationRunMonitor extends EventEmitter {
  constructor({ logsRoot, now = () => new Date() } = {}) {
    super();
    this.logsRoot = logsRoot || path.join(process.cwd(), "运行日志");
    this.now = now;
    this.state = this.emptyState();
  }

  emptyState() {
    return {
      runId: "",
      active: false,
      status: "idle",
      stage: "",
      message: "尚未开始拆分任务",
      startedAt: "",
      completedAt: "",
      lastSignalAt: "",
      sourceName: "",
      projectName: "",
      modelId: "",
      reasoningEffort: "",
      serviceTier: "",
      threadId: "",
      turnId: "",
      eventCount: 0,
      outputCharacters: 0,
      logPath: "",
      events: [],
    };
  }

  start(details = {}) {
    const started = this.now();
    const projectName = String(details.projectName || details.sourceName || "narration");
    fs.mkdirSync(this.logsRoot, { recursive: true });
    const logPath = path.join(this.logsRoot, `${compactTimestamp(started)}-${safeFilePart(projectName)}.jsonl`);
    this.state = {
      ...this.emptyState(),
      runId: `seg-${started.getTime().toString(36)}`,
      active: true,
      status: "starting",
      stage: "submitted",
      message: "拆分任务已提交，正在连接 Codex App Server",
      startedAt: started.toISOString(),
      lastSignalAt: started.toISOString(),
      sourceName: String(details.sourceName || ""),
      projectName,
      modelId: String(details.modelId || ""),
      reasoningEffort: String(details.reasoningEffort || ""),
      serviceTier: String(details.serviceTier || ""),
      logPath,
    };
    this.record("lifecycle", "run/started", this.state.message);
    return this.snapshot();
  }

  record(kind, method, message, details = {}) {
    if (!this.state.runId) return this.snapshot();
    const at = this.now().toISOString();
    const event = {
      sequence: this.state.eventCount + 1,
      at,
      kind,
      method: String(method || kind),
      message: String(message || ""),
      threadId: String(details.threadId || this.state.threadId || ""),
      turnId: String(details.turnId || this.state.turnId || ""),
      itemType: String(details.itemType || ""),
      status: String(details.status || ""),
    };
    this.state.eventCount = event.sequence;
    this.state.lastSignalAt = at;
    if (event.threadId) this.state.threadId = event.threadId;
    if (event.turnId) this.state.turnId = event.turnId;
    this.state.events = [...this.state.events, event].slice(-MAX_VISIBLE_EVENTS);
    if (this.state.logPath) fs.appendFileSync(this.state.logPath, `${JSON.stringify(event)}\n`, "utf8");
    this.emit("change", this.snapshot());
    return this.snapshot();
  }

  updateDetails(patch = {}, method = "run/updated", message = "任务信息已更新") {
    if (!this.state.runId) return this.snapshot();
    for (const key of ["threadId", "turnId", "modelId", "reasoningEffort", "serviceTier"]) {
      if (patch[key] !== undefined && patch[key] !== null) this.state[key] = String(patch[key]);
    }
    return this.record("lifecycle", method, message, patch);
  }

  recordProgress(stage, message, details = {}) {
    if (!this.state.runId) return this.snapshot();
    const statusByStage = {
      read: "preparing",
      model: "running",
      codex_thread: "running",
      codex_turn: "running",
      codex_turn_started: "running",
      codex_progress: "running",
      repair: "repairing",
      write: "writing",
      done: "validating",
    };
    this.state.stage = String(stage || "progress");
    this.state.status = statusByStage[stage] || this.state.status;
    this.state.message = String(message || this.state.message);
    return this.record("progress", `progress/${stage || "update"}`, this.state.message, details);
  }

  recordNotification(method, params = {}) {
    if (!this.state.active) return this.snapshot();
    const summary = summarizeNotification(method, params);
    if (method === "item/agentMessage/delta") {
      this.state.outputCharacters += String(params.delta || "").length;
    }
    if (method === "turn/started") this.state.status = "running";
    if (method === "turn/completed") this.state.status = "validating";
    return this.record("codex", method, summary.message, {
      ...summary,
      status: summary.turnStatus || params.item?.status || "",
    });
  }

  finish(status, message, details = {}) {
    if (!this.state.runId) return this.snapshot();
    this.state.active = false;
    this.state.status = status;
    this.state.stage = status;
    this.state.message = String(message || this.state.message);
    this.state.completedAt = this.now().toISOString();
    return this.record("lifecycle", `run/${status}`, this.state.message, details);
  }

  snapshot(runtime = {}) {
    return {
      ...this.state,
      events: this.state.events.map((event) => ({ ...event })),
      serverPid: runtime.serverPid || null,
      processAlive: runtime.processAlive === true,
      protocolReady: runtime.protocolReady === true,
      pendingRequestCount: Number(runtime.pendingRequestCount || 0),
      activeTurnCount: Number(runtime.activeTurnCount || 0),
      serverNotificationCount: Number(runtime.notificationCount || 0),
      serverLastNotificationAt: runtime.lastNotificationAt || "",
      serverLastNotificationMethod: runtime.lastNotificationMethod || "",
    };
  }
}

module.exports = {
  SegmentationRunMonitor,
  summarizeNotification,
};
