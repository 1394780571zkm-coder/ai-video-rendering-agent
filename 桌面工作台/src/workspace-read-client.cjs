'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');

class WorkspaceReadClient {
  constructor({ workerPath = path.join(__dirname, 'workspace-read-worker.cjs'), onProgress } = {}) {
    this.workerPath = workerPath;
    this.onProgress = onProgress;
    this.worker = null;
    this.pending = new Map();
    this.sequence = 0;
    this.paused = false;
    this.closed = false;
  }

  run(request) {
    if (this.closed) return Promise.reject(new Error('工作区读取线程已关闭。'));
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      this.pending.set(id, { resolve, reject, request, sent: false });
      this.flush();
    });
  }

  setPaused(paused) {
    this.paused = paused;
    if (!paused) this.flush();
  }

  flush() {
    if (this.paused || this.closed || !this.pending.size) return;
    if (!this.worker) {
      const worker = new Worker(this.workerPath);
      this.worker = worker;
      worker.on('message', ({ id, value, error, progress }) => {
        if (progress) { this.onProgress?.(progress); return; }
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        if (error) pending.reject(Object.assign(new Error(error.message), { code: error.code }));
        else pending.resolve(value);
        if (!this.pending.size) worker.unref();
      });
      const failed = (error) => {
        if (this.worker !== worker) return;
        this.worker = null;
        for (const pending of this.pending.values()) pending.reject(error);
        this.pending.clear();
      };
      worker.on('error', failed);
      worker.on('exit', (code) => failed(new Error(`工作区读取线程已退出（${code}）。`)));
    }
    this.worker.ref();
    for (const [id, pending] of this.pending) {
      if (pending.sent) continue;
      pending.sent = true;
      try { this.worker.postMessage({ id, request: pending.request }); }
      catch (error) { this.pending.delete(id); pending.reject(error); }
    }
    if (!this.pending.size) this.worker.unref();
  }

  close() {
    this.closed = true;
    for (const pending of this.pending.values()) pending.reject(new Error('工作区读取已取消。'));
    this.pending.clear();
    const worker = this.worker;
    this.worker = null;
    return worker?.terminate();
  }
}

module.exports = { WorkspaceReadClient };
