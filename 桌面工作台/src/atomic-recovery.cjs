const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { fileDigest } = require("./atomic-artifacts.cjs");

async function atomicProgressFingerprint(jobRoot) {
  const rows = [];
  const skipped = new Set(["node_modules", ".git", ".codex-runtime", "历史版本", "逐帧验收", ".cache", "coverage"]);
  async function visit(folder, depth = 0) {
    if (depth > 14) return;
    const stat = await fs.lstat(folder).catch(() => null);
    if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || skipped.has(entry.name)) continue;
      const target = path.join(folder, entry.name);
      if (entry.isDirectory()) await visit(target, depth + 1);
      else if (entry.isFile() && !/\.(?:log|tmp|md|jsonl)$/i.test(entry.name)) {
        rows.push([path.relative(jobRoot, target), await fileDigest(target).catch(() => "unavailable")]);
      }
    }
  }
  for (const folder of ["工程", "素材", "输出结果"]) await visit(path.join(jobRoot, folder));
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  return crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

function nextAtomicRecovery(previous, { fingerprint, revision = 0, reason = "", now = Date.now() }) {
  const sameProgress = previous?.progressFingerprint === fingerprint && previous?.revision === Number(revision);
  const failureCount = sameProgress ? Number(previous.failureCount || 0) + 1 : 1;
  const exhausted = failureCount >= 3;
  const delayMs = Math.min(60_000, 15_000 * 2 ** (failureCount - 1));
  return {
    recovery: { progressFingerprint: fingerprint, revision: Number(revision), failureCount, reason, lastFailureAt: new Date(now).toISOString() },
    exhausted,
    retryAfter: exhausted ? "" : new Date(now + delayMs).toISOString(),
    delayMs: exhausted ? 0 : delayMs,
  };
}

module.exports = { atomicProgressFingerprint, nextAtomicRecovery };
