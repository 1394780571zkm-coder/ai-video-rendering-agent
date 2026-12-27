class ChatTurnCoordinator {
  constructor({ steerTurn, waitTimeoutMs = 60_000 } = {}) {
    if (typeof steerTurn !== "function") throw new TypeError("ChatTurnCoordinator 需要 steerTurn 函数");
    this.steerTurn = steerTurn;
    this.waitTimeoutMs = waitTimeoutMs;
    this.active = new Map();
  }

  begin(key, metadata = {}) {
    const normalizedKey = String(key || "").trim();
    if (!normalizedKey) throw new Error("建立对话 Turn 时必须提供 key");
    if (this.active.has(normalizedKey)) throw new Error("这个对话已有正在执行的 Turn。");
    const entry = {
      key: normalizedKey,
      threadId: "",
      turnId: "",
      pending: [],
      messages: [],
      steerChain: Promise.resolve(),
      ...metadata,
    };
    this.active.set(normalizedKey, entry);
    return entry;
  }

  get(key) {
    return this.active.get(String(key || "").trim()) || null;
  }

  setTurn(entry, threadId, turnId) {
    if (!entry || this.active.get(entry.key) !== entry) return false;
    const normalizedThreadId = String(threadId || "").trim();
    const normalizedTurnId = String(turnId || "").trim();
    if (!normalizedThreadId || !normalizedTurnId) throw new Error("追加消息时缺少 threadId 或 turnId");
    entry.threadId = normalizedThreadId;
    entry.turnId = normalizedTurnId;
    for (const pending of entry.pending.splice(0)) this.#dispatch(entry, pending);
    return true;
  }

  enqueue(key, { input, inputItems, message } = {}) {
    const entry = this.get(key);
    if (!entry) return Promise.reject(new Error("当前对话没有可追加消息的正在执行 Turn。"));
    return new Promise((resolve, reject) => {
      const pending = { input, inputItems, message, resolve, reject, timer: null, dispatched: false };
      pending.timer = setTimeout(() => {
        if (pending.dispatched) return;
        const index = entry.pending.indexOf(pending);
        if (index >= 0) entry.pending.splice(index, 1);
        reject(new Error("智能助手尚未建立可追加消息的 Turn，请重试。"));
      }, this.waitTimeoutMs);
      entry.pending.push(pending);
      if (entry.threadId && entry.turnId) {
        entry.pending.pop();
        this.#dispatch(entry, pending);
      }
    });
  }

  #dispatch(entry, pending) {
    pending.dispatched = true;
    clearTimeout(pending.timer);
    const execute = () => this.steerTurn(entry.threadId, entry.turnId, pending.input, pending.inputItems);
    entry.steerChain = entry.steerChain.catch(() => {}).then(execute);
    entry.steerChain.then((result) => {
      if (pending.message) entry.messages.push({ ...pending.message, turnId: entry.turnId });
      pending.resolve({ result, threadId: entry.threadId, turnId: entry.turnId });
    }, pending.reject);
  }

  finish(entry, error) {
    if (!entry || this.active.get(entry.key) !== entry) return;
    this.active.delete(entry.key);
    const reason = error instanceof Error ? error : new Error("当前 Turn 已结束，消息未能追加。");
    for (const pending of entry.pending.splice(0)) {
      clearTimeout(pending.timer);
      pending.reject(reason);
    }
  }
}

module.exports = { ChatTurnCoordinator };
