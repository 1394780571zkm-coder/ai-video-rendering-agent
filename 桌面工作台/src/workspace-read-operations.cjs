'use strict';

// The same read-only operations serve synchronous mutation validation and the
// background display reader. Never weaken input or attachment verification for UI reads.
async function readWorkspaceOperation({ type, options }) {
  if (type === 'projects') return require('./project-reader.cjs').readProjects(options);
  if (type === 'catalog') return require('./atomic-skill-catalog.cjs').discoverAtomicSkills(options.workspaceRoot);
  if (type === 'production') return require('./unit-production-jobs.cjs').readUnitProductionSnapshotSync(options);
  if (type === 'plan') return require('./unit-animation-plan.cjs').publicPlan(options);
  throw new Error(`未知的工作区读取操作：${type}`);
}

function readWorkspaceOperationSync({ type, options }) {
  if (type === 'production') return require('./unit-production-jobs.cjs').readUnitProductionSnapshotSync(options);
  if (type === 'plan') return require('./unit-animation-plan.cjs').publicPlan(options);
  throw new Error(`不支持同步读取：${type}`);
}

module.exports = { readWorkspaceOperation, readWorkspaceOperationSync };
