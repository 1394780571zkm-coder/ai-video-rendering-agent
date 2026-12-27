'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { monitorEventLoopDelay } = require('node:perf_hooks');

// Bounded local diagnostics: no document text, paths, prompts, or subprocesses.
function startPerformanceMonitor({ app, directory, intervalMs = 5000 }) {
  const histogram = monitorEventLoopDelay({ resolution: 20 });
  const file = path.join(directory, 'performance.jsonl');
  const previousFile = path.join(directory, 'performance.previous.jsonl');
  let pending = false;
  let stopped = false;
  let bytes = 0;
  histogram.enable();
  const ready = fs.mkdir(directory, { recursive: true })
    .then(async () => { bytes = (await fs.stat(file).catch(() => null))?.size || 0; });
  async function sample() {
    if (pending || stopped) return;
    pending = true;
    try {
      const row = {
        time: new Date().toISOString(),
        eventLoopMaxMs: Math.round(histogram.max / 1e6),
        eventLoopP99Ms: Math.round(histogram.percentile(99) / 1e6),
        freeMemoryMB: Math.round(os.freemem() / 1048576),
        processes: app.getAppMetrics().map(({ pid, type, cpu, memory }) => ({
          pid, type, cpuPercent: cpu.percentCPUUsage,
          workingSetKB: memory.workingSetSize,
        })),
      };
      histogram.reset();
      await ready;
      if (bytes >= 5 * 1024 * 1024) {
        await fs.rm(previousFile, { force: true });
        await fs.rename(file, previousFile);
        bytes = 0;
      }
      const line = `${JSON.stringify(row)}\n`;
      await fs.appendFile(file, line);
      bytes += Buffer.byteLength(line);
    } catch (error) {
      // Diagnostics must never interrupt the user's work.
      console.warn('性能采样失败：', error.message);
    } finally { pending = false; }
  }
  ready.catch(() => {});
  const timer = setInterval(sample, intervalMs);
  timer.unref();
  return () => { stopped = true; clearInterval(timer); histogram.disable(); };
}

module.exports = { startPerformanceMonitor };
