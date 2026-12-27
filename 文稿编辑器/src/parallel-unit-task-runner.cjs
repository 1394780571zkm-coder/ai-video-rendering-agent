'use strict';

const SUPPORTED_TASK_TYPES = Object.freeze([
  'web_search',
  'image_generation',
  'text_generation',
  'autonomous_execution',
  'retry',
  'refinement',
]);

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'canceled', 'stale', 'disposed']);

class RunnerDisposedError extends Error {
  constructor(message = 'ParallelUnitTaskRunner has been disposed and cannot accept new tasks.') {
    super(message);
    this.name = 'RunnerDisposedError';
    this.code = 'ERR_PARALLEL_UNIT_TASK_RUNNER_DISPOSED';
  }
}

function invariant(condition, message) {
  if (!condition) throw new TypeError(message);
}

function requiredString(value, fieldName) {
  invariant(typeof value === 'string' && value.trim(), `${fieldName} must be a non-empty string.`);
  return value.trim();
}

function normalizeRevision(value) {
  const revision = Number(value);
  invariant(Number.isSafeInteger(revision) && revision >= 0, 'unitRevision must be a non-negative safe integer.');
  return revision;
}

function normalizeMaxConcurrency(value) {
  const concurrency = Number(value);
  invariant(Number.isSafeInteger(concurrency) && concurrency > 0, 'maxConcurrency must be a positive safe integer.');
  return concurrency;
}

function encodeKeyPart(value) {
  return encodeURIComponent(String(value));
}

function makeUnitContextKey(projectId, unitId) {
  return `unit:${encodeKeyPart(projectId)}:${encodeKeyPart(unitId)}`;
}

function makeRevisionContextKey(projectId, unitId, unitRevision) {
  return `${makeUnitContextKey(projectId, unitId)}:revision:${normalizeRevision(unitRevision)}`;
}

function makeTaskKey(projectId, unitId, unitRevision, taskId) {
  return `${makeRevisionContextKey(projectId, unitId, unitRevision)}:task:${encodeKeyPart(taskId)}`;
}

function serializeError(error) {
  if (!error) return null;
  return {
    name: typeof error.name === 'string' ? error.name : 'Error',
    message: typeof error.message === 'string' ? error.message : String(error),
    code: typeof error.code === 'string' ? error.code : '',
  };
}

function freezeTask(task) {
  return Object.freeze({ ...task });
}

function normalizeTask(input) {
  invariant(input && typeof input === 'object' && !Array.isArray(input), 'task must be an object.');
  const projectId = requiredString(input.projectId || input.writerProjectId, 'projectId');
  const unitId = requiredString(input.unitId, 'unitId');
  const unitRevision = normalizeRevision(input.unitRevision);
  const taskId = requiredString(input.taskId, 'taskId');
  const type = requiredString(input.type, 'type');
  invariant(SUPPORTED_TASK_TYPES.includes(type), `Unsupported task type: ${type}.`);
  const attempt = input.attempt === undefined ? 1 : Number(input.attempt);
  invariant(Number.isSafeInteger(attempt) && attempt > 0, 'attempt must be a positive safe integer.');

  return freezeTask({
    projectId,
    writerProjectId: projectId,
    unitId,
    unitRevision,
    taskId,
    type,
    attempt,
    payload: input.payload,
    parentTaskId: typeof input.parentTaskId === 'string' ? input.parentTaskId.trim() : '',
    metadata: input.metadata && typeof input.metadata === 'object' ? { ...input.metadata } : {},
  });
}

function publicTask(record) {
  return {
    key: record.key,
    unitContextKey: record.unitContextKey,
    contextKey: record.contextKey,
    projectId: record.task.projectId,
    writerProjectId: record.task.writerProjectId,
    unitId: record.task.unitId,
    unitRevision: record.task.unitRevision,
    taskId: record.task.taskId,
    type: record.task.type,
    attempt: record.task.attempt,
    parentTaskId: record.task.parentTaskId,
    status: record.status,
    stale: Boolean(record.invalidatedReason),
    staleReason: record.invalidatedReason || '',
    createdAt: record.createdAt,
    startedAt: record.startedAt,
    finishedAt: record.finishedAt,
    error: record.error ? { ...record.error } : null,
    hasResult: record.hasResult,
  };
}

/**
 * A transport-agnostic scheduler for Unit preparation work.
 *
 * The runner deliberately knows nothing about Codex, image providers, browsers,
 * or persistence. Callers supply task handlers and persist only outcomes whose
 * status is `completed`. Every execution receives a revision-scoped context key
 * plus an AbortSignal and an `isCurrent()` guard.
 */
class ParallelUnitTaskRunner {
  constructor(options = {}) {
    const {
      maxConcurrency = 4,
      handlers = {},
      executeTask = null,
      onEvent = null,
      now = () => Date.now(),
      maxEventHistory = 2_000,
    } = options;

    this.maxConcurrency = normalizeMaxConcurrency(maxConcurrency);
    invariant(handlers && typeof handlers === 'object' && !Array.isArray(handlers), 'handlers must be an object.');
    invariant(executeTask === null || typeof executeTask === 'function', 'executeTask must be a function or null.');
    invariant(onEvent === null || typeof onEvent === 'function', 'onEvent must be a function or null.');
    invariant(typeof now === 'function', 'now must be a function.');
    invariant(Number.isSafeInteger(maxEventHistory) && maxEventHistory >= 0, 'maxEventHistory must be a non-negative safe integer.');

    this.handlers = { ...handlers };
    this.executeTask = executeTask;
    this.onEvent = onEvent;
    this.now = now;
    this.maxEventHistory = maxEventHistory;

    this.queue = [];
    this.records = new Map();
    this.latestRevisionByUnit = new Map();
    this.events = [];
    this.sequence = 0;
    this.activeCount = 0;
    this.disposed = false;
    this.idleWaiters = [];
    this.derivedTaskCounter = 0;
  }

  enqueue(input) {
    if (this.disposed) throw new RunnerDisposedError();
    const task = normalizeTask(input);
    const unitContextKey = makeUnitContextKey(task.projectId, task.unitId);
    const contextKey = makeRevisionContextKey(task.projectId, task.unitId, task.unitRevision);
    const key = makeTaskKey(task.projectId, task.unitId, task.unitRevision, task.taskId);
    let existing = this.records.get(key);
    if (existing?.invalidatedReason === 'unit_deleted' && TERMINAL_STATUSES.has(existing.status)) {
      this.records.delete(key);
      existing = null;
    }
    if (existing) {
      this._emit('task_deduplicated', existing, { duplicateOf: key });
      return this._makeHandle(existing, false);
    }

    let resolveOutcome;
    const promise = new Promise((resolve) => {
      resolveOutcome = resolve;
    });
    const record = {
      key,
      unitContextKey,
      contextKey,
      task,
      status: 'queued',
      createdAt: this.now(),
      startedAt: null,
      finishedAt: null,
      invalidatedReason: '',
      staleEventEmitted: false,
      controller: new AbortController(),
      result: undefined,
      hasResult: false,
      error: null,
      promise,
      resolveOutcome,
      settled: false,
    };
    this.records.set(key, record);
    this._emit('task_queued', record);

    const latestRevision = this.latestRevisionByUnit.get(unitContextKey);
    if (latestRevision === undefined || task.unitRevision > latestRevision) {
      this.latestRevisionByUnit.set(unitContextKey, task.unitRevision);
      this._invalidateOlderRevisions(unitContextKey, task.unitRevision);
      this.queue.push(record);
    } else if (task.unitRevision < latestRevision) {
      this._finishWithoutExecution(record, 'stale', 'newer_revision_exists');
    } else {
      this.queue.push(record);
    }

    this._pump();
    return this._makeHandle(record, true);
  }

  enqueueRetry(source, overrides = {}) {
    const sourceRecord = this._resolveSourceRecord(source);
    const taskId = overrides.taskId || this._derivedTaskId(sourceRecord.task.taskId, 'retry');
    return this.enqueue({
      projectId: sourceRecord.task.projectId,
      unitId: sourceRecord.task.unitId,
      unitRevision: overrides.unitRevision ?? sourceRecord.task.unitRevision,
      taskId,
      type: 'retry',
      attempt: overrides.attempt ?? sourceRecord.task.attempt + 1,
      parentTaskId: sourceRecord.task.taskId,
      payload: overrides.payload === undefined
        ? { originalType: sourceRecord.task.type, originalPayload: sourceRecord.task.payload }
        : overrides.payload,
      metadata: { ...sourceRecord.task.metadata, ...(overrides.metadata || {}) },
    });
  }

  enqueueRefinement(source, overrides = {}) {
    const sourceRecord = this._resolveSourceRecord(source);
    const taskId = overrides.taskId || this._derivedTaskId(sourceRecord.task.taskId, 'refinement');
    return this.enqueue({
      projectId: sourceRecord.task.projectId,
      unitId: sourceRecord.task.unitId,
      unitRevision: overrides.unitRevision ?? sourceRecord.task.unitRevision,
      taskId,
      type: 'refinement',
      attempt: overrides.attempt ?? 1,
      parentTaskId: sourceRecord.task.taskId,
      payload: overrides.payload,
      metadata: { ...sourceRecord.task.metadata, ...(overrides.metadata || {}) },
    });
  }

  setLatestRevision(input) {
    if (this.disposed) throw new RunnerDisposedError();
    invariant(input && typeof input === 'object', 'revision input must be an object.');
    const projectId = requiredString(input.projectId || input.writerProjectId, 'projectId');
    const unitId = requiredString(input.unitId, 'unitId');
    const unitRevision = normalizeRevision(input.unitRevision);
    const unitContextKey = makeUnitContextKey(projectId, unitId);
    const previous = this.latestRevisionByUnit.get(unitContextKey);
    if (previous !== undefined && unitRevision < previous) return false;
    if (previous === unitRevision) return false;
    this.latestRevisionByUnit.set(unitContextKey, unitRevision);
    this._emitRunnerEvent('unit_revision_advanced', {
      projectId,
      unitId,
      unitRevision,
      unitContextKey,
      previousRevision: previous ?? null,
    });
    this._invalidateOlderRevisions(unitContextKey, unitRevision);
    this._pump();
    return true;
  }

  cancelUnit(input) {
    if (this.disposed) throw new RunnerDisposedError();
    invariant(input && typeof input === 'object', 'cancel Unit input must be an object.');
    const projectId = requiredString(input.projectId || input.writerProjectId, 'projectId');
    const unitId = requiredString(input.unitId, 'unitId');
    const reason = input.reason === 'user_cancelled' ? 'user_cancelled' : 'unit_deleted';
    const terminalStatus = reason === 'user_cancelled' ? 'canceled' : 'stale';
    const unitContextKey = makeUnitContextKey(projectId, unitId);
    let canceled = 0;
    for (const record of this.records.values()) {
      if (record.unitContextKey !== unitContextKey || !['queued', 'running'].includes(record.status)) continue;
      record.invalidatedReason = reason;
      canceled += 1;
      if (record.status === 'queued') this._finishWithoutExecution(record, terminalStatus, record.invalidatedReason);
      else {
        if (reason === 'unit_deleted' && !record.staleEventEmitted) {
          record.staleEventEmitted = true;
          this._emit('task_stale', record, { reason: record.invalidatedReason, status: 'stale' });
        }
        const error = new Error(reason === 'user_cancelled'
          ? 'Task cancelled by the user.'
          : 'Unit deleted during its undo grace period.');
        if (reason === 'user_cancelled') error.code = 'USER_CANCELLED';
        record.controller.abort(error);
      }
    }
    this.latestRevisionByUnit.delete(unitContextKey);
    this._pump();
    return canceled;
  }

  cancelTask(input) {
    if (this.disposed) throw new RunnerDisposedError();
    const key = typeof input === 'string' ? input : input?.key;
    const record = key ? this.records.get(requiredString(key, 'taskKey')) : null;
    if (!record || !['queued', 'running'].includes(record.status)) return false;
    record.invalidatedReason = 'user_cancelled';
    if (record.status === 'queued') this._finishWithoutExecution(record, 'canceled', record.invalidatedReason);
    else {
      const error = new Error('Task cancelled by the user.');
      error.code = 'USER_CANCELLED';
      record.controller.abort(error);
    }
    this._pump();
    return true;
  }

  setMaxConcurrency(value) {
    if (this.disposed) throw new RunnerDisposedError();
    this.maxConcurrency = normalizeMaxConcurrency(value);
    this._emitRunnerEvent('concurrency_changed', { maxConcurrency: this.maxConcurrency });
    this._pump();
    return this.maxConcurrency;
  }

  isCurrent(input) {
    invariant(input && typeof input === 'object', 'current-revision input must be an object.');
    const projectId = requiredString(input.projectId || input.writerProjectId, 'projectId');
    const unitId = requiredString(input.unitId, 'unitId');
    const unitRevision = normalizeRevision(input.unitRevision);
    const latest = this.latestRevisionByUnit.get(makeUnitContextKey(projectId, unitId));
    return latest === undefined || latest === unitRevision;
  }

  getTask(taskKey) {
    const record = this.records.get(requiredString(taskKey, 'taskKey'));
    return record ? publicTask(record) : null;
  }

  listTasks(filters = {}) {
    return [...this.records.values()]
      .filter((record) => !filters.projectId || record.task.projectId === filters.projectId)
      .filter((record) => !filters.unitId || record.task.unitId === filters.unitId)
      .filter((record) => filters.unitRevision === undefined || record.task.unitRevision === Number(filters.unitRevision))
      .filter((record) => !filters.status || record.status === filters.status)
      .map(publicTask);
  }

  getLatestResults(input) {
    invariant(input && typeof input === 'object', 'result query must be an object.');
    const projectId = requiredString(input.projectId || input.writerProjectId, 'projectId');
    const unitId = requiredString(input.unitId, 'unitId');
    const unitContextKey = makeUnitContextKey(projectId, unitId);
    const unitRevision = input.unitRevision === undefined
      ? this.latestRevisionByUnit.get(unitContextKey)
      : normalizeRevision(input.unitRevision);
    if (unitRevision === undefined || this.latestRevisionByUnit.get(unitContextKey) !== unitRevision) return [];
    return [...this.records.values()]
      .filter((record) => record.unitContextKey === unitContextKey)
      .filter((record) => record.task.unitRevision === unitRevision)
      .filter((record) => record.status === 'completed' && record.hasResult)
      .map((record) => ({ task: publicTask(record), result: record.result }));
  }

  getEvents(options = {}) {
    const afterSequence = Number(options.afterSequence || 0);
    return this.events.filter((event) => event.sequence > afterSequence).map((event) => ({ ...event }));
  }

  getSnapshot() {
    return {
      disposed: this.disposed,
      maxConcurrency: this.maxConcurrency,
      activeCount: this.activeCount,
      queuedCount: this.queue.filter((record) => record.status === 'queued').length,
      sequence: this.sequence,
      tasks: this.listTasks(),
    };
  }

  waitForIdle() {
    if (this.activeCount === 0 && !this.queue.some((record) => record.status === 'queued')) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  dispose(options = {}) {
    if (this.disposed) return this.waitForIdle();
    const abortRunning = options.abortRunning !== false;
    this.disposed = true;
    this._emitRunnerEvent('runner_disposed', { abortRunning });

    for (const record of this.records.values()) {
      if (record.status === 'queued') {
        record.invalidatedReason = 'runner_disposed';
        this._finishWithoutExecution(record, 'disposed', 'runner_disposed');
      } else if (record.status === 'running' && abortRunning) {
        record.invalidatedReason = 'runner_disposed';
        record.controller.abort(new RunnerDisposedError('Task aborted because the runner was disposed.'));
      }
    }
    this.queue.length = 0;
    this._resolveIdleIfNeeded();
    return this.waitForIdle();
  }

  _resolveSourceRecord(source) {
    const key = typeof source === 'string' ? source : source?.key;
    const record = key ? this.records.get(key) : null;
    invariant(record, 'Source task was not found.');
    return record;
  }

  _derivedTaskId(sourceTaskId, kind) {
    this.derivedTaskCounter += 1;
    return `${sourceTaskId}:${kind}:${this.derivedTaskCounter}`;
  }

  _makeHandle(record, accepted) {
    return Object.freeze({
      accepted,
      key: record.key,
      unitContextKey: record.unitContextKey,
      contextKey: record.contextKey,
      promise: record.promise,
    });
  }

  _invalidateOlderRevisions(unitContextKey, revision) {
    for (const record of this.records.values()) {
      if (record.unitContextKey !== unitContextKey || record.task.unitRevision >= revision) continue;
      if (record.status === 'queued') {
        record.invalidatedReason = 'superseded_by_new_revision';
        this._finishWithoutExecution(record, 'stale', record.invalidatedReason);
      } else if (record.status === 'running') {
        record.invalidatedReason = 'superseded_by_new_revision';
        if (!record.staleEventEmitted) {
          record.staleEventEmitted = true;
          this._emit('task_stale', record, { reason: record.invalidatedReason, status: 'stale' });
        }
        record.controller.abort(new Error('Task superseded by a newer Unit revision.'));
      }
    }
  }

  _pump() {
    while (!this.disposed && this.activeCount < this.maxConcurrency) {
      const record = this.queue.shift();
      if (!record) break;
      if (record.status !== 'queued') continue;
      if (!this._recordIsCurrent(record)) {
        this._finishWithoutExecution(record, 'stale', record.invalidatedReason || 'newer_revision_exists');
        continue;
      }
      this._start(record);
    }
    this._resolveIdleIfNeeded();
  }

  _start(record) {
    this.activeCount += 1;
    record.status = 'running';
    record.startedAt = this.now();
    this._emit('task_started', record);

    Promise.resolve()
      .then(() => {
        const handler = this.handlers[record.task.type] || this.executeTask;
        if (typeof handler !== 'function') throw new Error(`No handler registered for task type: ${record.task.type}.`);
        return handler({
          task: record.task,
          key: record.key,
          unitContextKey: record.unitContextKey,
          contextKey: record.contextKey,
          signal: record.controller.signal,
          isCurrent: () => this._recordIsCurrent(record),
        });
      })
      .then((result) => {
        if (record.invalidatedReason || !this._recordIsCurrent(record)) {
          this._finishRunning(record, 'stale', undefined, record.invalidatedReason || 'newer_revision_exists');
          return;
        }
        if (this.disposed) {
          this._finishRunning(record, 'disposed', undefined, 'runner_disposed');
          return;
        }
        record.result = result;
        record.hasResult = true;
        this._finishRunning(record, 'completed');
      })
      .catch((error) => {
        if (record.invalidatedReason === 'runner_disposed' || this.disposed) {
          this._finishRunning(record, 'disposed', error, 'runner_disposed');
        } else if (record.invalidatedReason === 'user_cancelled') {
          this._finishRunning(record, 'canceled', error, record.invalidatedReason);
        } else if (record.invalidatedReason || !this._recordIsCurrent(record)) {
          this._finishRunning(record, 'stale', error, record.invalidatedReason || 'newer_revision_exists');
        } else {
          this._finishRunning(record, 'failed', error);
        }
      });
  }

  _recordIsCurrent(record) {
    return this.latestRevisionByUnit.get(record.unitContextKey) === record.task.unitRevision;
  }

  _finishRunning(record, status, error, reason = '') {
    if (record.settled) return;
    this.activeCount = Math.max(0, this.activeCount - 1);
    this._settleRecord(record, status, error, reason);
    this._pump();
  }

  _finishWithoutExecution(record, status, reason) {
    if (record.settled) return;
    record.invalidatedReason = reason || record.invalidatedReason;
    this._settleRecord(record, status, null, reason);
  }

  _settleRecord(record, status, error, reason = '') {
    if (record.settled) return;
    invariant(TERMINAL_STATUSES.has(status), `Invalid terminal task status: ${status}.`);
    record.status = status;
    record.finishedAt = this.now();
    record.error = serializeError(error);
    if (reason) record.invalidatedReason = reason;
    if (status !== 'completed') {
      record.result = undefined;
      record.hasResult = false;
    }
    record.settled = true;

    const eventType = {
      completed: 'task_completed',
      failed: 'task_failed',
      canceled: 'task_canceled',
      stale: 'task_stale',
      disposed: 'task_disposed',
    }[status];
    if (!(status === 'stale' && record.staleEventEmitted)) {
      this._emit(eventType, record, reason ? { reason } : {});
    }
    record.resolveOutcome({
      status,
      task: publicTask(record),
      result: status === 'completed' ? record.result : undefined,
      error: record.error,
    });
    this._resolveIdleIfNeeded();
  }

  _emit(type, record, extra = {}) {
    return this._emitRunnerEvent(type, {
      key: record.key,
      unitContextKey: record.unitContextKey,
      contextKey: record.contextKey,
      projectId: record.task.projectId,
      writerProjectId: record.task.writerProjectId,
      unitId: record.task.unitId,
      unitRevision: record.task.unitRevision,
      taskId: record.task.taskId,
      taskType: record.task.type,
      attempt: record.task.attempt,
      parentTaskId: record.task.parentTaskId,
      status: extra.status || record.status,
      ...extra,
    });
  }

  _emitRunnerEvent(type, payload = {}) {
    const event = Object.freeze({
      sequence: ++this.sequence,
      timestamp: this.now(),
      type,
      ...payload,
    });
    if (this.maxEventHistory > 0) {
      this.events.push(event);
      if (this.events.length > this.maxEventHistory) this.events.splice(0, this.events.length - this.maxEventHistory);
    }
    if (this.onEvent) {
      try {
        this.onEvent(event);
      } catch {
        // UI/event observers are not allowed to break scheduling.
      }
    }
    return event;
  }

  _resolveIdleIfNeeded() {
    if (this.activeCount !== 0 || this.queue.some((record) => record.status === 'queued')) return;
    const waiters = this.idleWaiters.splice(0);
    for (const resolve of waiters) resolve();
  }
}

module.exports = {
  ParallelUnitTaskRunner,
  RunnerDisposedError,
  SUPPORTED_TASK_TYPES,
  makeRevisionContextKey,
  makeTaskKey,
  makeUnitContextKey,
};
