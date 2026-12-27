'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { readCreativeIntentStore, writeCreativeIntentStore } = require('./creative-intent-store.cjs');
const { readWriterProject, atomicWriteJson, isInside } = require('./workbench-project-adapter.cjs');
const { syncCreativeIntentsToCanvas } = require('./writer-unit-canvas.cjs');
const GRACE_MS = 60_000;

function pendingSelectionDeletion(project) {
  return (project?.units || []).flatMap((unit) => (unit.creativeIntents || []).filter((intent) => intent.orphanedAt && intent.status === 'needs_reanchor')
    .map((intent) => ({ unitId: unit.id, intentId: intent.intentId, purgeAfter: Date.parse(intent.orphanedAt) + GRACE_MS })));
}

async function assertOwnedDirectory(workspaceRoot, unitRoot, target) {
  if (!isInside(unitRoot, target) || target === unitRoot) throw new Error('清理路径越出任务目录。');
  const realWorkspace = await fs.realpath(workspaceRoot);
  const realUnit = await fs.realpath(unitRoot);
  if (!isInside(realWorkspace, realUnit)) throw new Error('Unit 真实目录越界。');
  let current = unitRoot;
  for (const part of path.relative(unitRoot, target).split(path.sep)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
    if (!stat) return false;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('任务清理路径含符号链接或非目录。');
  }
  if (!isInside(realUnit, await fs.realpath(target))) throw new Error('任务真实清理目录越界。');
  return true;
}

async function purgeExpiredSelectionTasks({ workspaceRoot, writerProjectId, now = Date.now(), isUnitBusy = () => false }) {
  const project = await readWriterProject({ workspaceRoot, writerProjectId });
  if (!project) return { removedIntentIds: [] };
  const text = await fs.readFile(project.sourcePath, 'utf8');
  const removedIntentIds = [];
  for (const unit of project.units) {
    if (isUnitBusy(unit.id)) continue;
    const store = await readCreativeIntentStore({ unitRoot: unit.unitRoot });
    let cancelled = false;
    for (const intent of store.intents) {
      if (intent.orphanedAt && [intent.sourceText, ...(intent.relatedSelections || []).map((anchor) => anchor.sourceText)].every((quote) => text.includes(quote))) {
        intent.orphanedAt = ''; cancelled = true;
      }
    }
    if (cancelled) await writeCreativeIntentStore({ unitRoot: unit.unitRoot, store });
    const expired = store.intents.filter((intent) => intent.status === 'needs_reanchor' && intent.orphanedAt
      && now >= Date.parse(intent.orphanedAt) + GRACE_MS
      && [intent.sourceText, ...(intent.relatedSelections || []).map((anchor) => anchor.sourceText)].some((quote) => !text.includes(quote)));
    if (!expired.length) continue;
    const ids = new Set(expired.map((intent) => intent.intentId));
    const removedRoots = [];
    for (const intent of expired) {
      // IDs have already passed the intent-store validator. Only these two
      // dedicated trees are owned by this task; never delete arbitrary products.
      for (const segments of [['输出结果', '用户选区任务'], ['素材', '用户创作意图']]) {
        const target = path.resolve(unit.unitRoot, ...segments, intent.intentId);
        const shared = project.units.some((other) => (other.preparation?.skillWorkspaces || []).some((workspace) => (workspace.products || []).some((product) =>
          !ids.has(product.intentId || product.locationTag?.intentId) && (product.path || product.outputPath) && isInside(target, path.resolve(product.path || product.outputPath)))))
          || store.intents.some((other) => !ids.has(other.intentId) && other.attachments.some((attachment) => isInside(target, path.resolve(unit.unitRoot, attachment.relativePath))));
        if (!shared && await assertOwnedDirectory(workspaceRoot, unit.unitRoot, target)) {
          // Every resolved absolute target has been checked above before rm.
          await fs.rm(target, { recursive: true, force: true });
          removedRoots.push(target);
        }
      }
    }
    const nextStore = { ...store, intents: store.intents.filter((intent) => !ids.has(intent.intentId)) };
    await writeCreativeIntentStore({ unitRoot: unit.unitRoot, store: nextStore });
    const statePath = path.join(unit.unitRoot, '写作准备状态.json');
    const state = JSON.parse(await fs.readFile(statePath, 'utf8'));
    state.skillWorkspaces = (state.skillWorkspaces || []).map((workspace) => ({ ...workspace,
      workItems: (workspace.workItems || []).filter((item) => !ids.has(item.intentId)),
      products: (workspace.products || []).filter((item) => !ids.has(item.intentId || item.locationTag?.intentId)),
      creativeIntentIds: (workspace.creativeIntentIds || []).filter((id) => !ids.has(id)),
      creativeIntentRanges: (workspace.creativeIntentRanges || []).filter((range) => !ids.has(range.intentId)),
    }));
    await atomicWriteJson(statePath, state);
    if (unit.collaborationCanvasExists && unit.collaborationCanvasValid) {
      await syncCreativeIntentsToCanvas({ workspaceRoot, projectId: project.projectId, unit, store: nextStore });
      const canvasPath = path.join(unit.unitRoot, '单元动画共建画布.canvas');
      const indexPath = path.join(unit.unitRoot, '单元动画共建画布索引.json');
      const canvas = JSON.parse(await fs.readFile(canvasPath, 'utf8'));
      const index = JSON.parse(await fs.readFile(indexPath, 'utf8'));
      const removedNodes = new Set(canvas.nodes.filter((node) => node.type === 'file' && removedRoots.some((root) =>
        isInside(root, path.resolve(workspaceRoot, node.file)) || isInside(root, path.resolve(unit.unitRoot, node.file)))).map((node) => node.id));
      for (const edge of canvas.edges) if (removedNodes.has(edge.toNode) && (index.artifactNodeIds || []).includes(edge.fromNode)) removedNodes.add(edge.fromNode);
      canvas.nodes = canvas.nodes.filter((node) => !removedNodes.has(node.id));
      canvas.edges = canvas.edges.filter((edge) => !removedNodes.has(edge.fromNode) && !removedNodes.has(edge.toNode));
      const canvasText = `${JSON.stringify(canvas, null, '\t')}\n`;
      index.canvasSha256 = crypto.createHash('sha256').update(canvasText).digest('hex');
      index.artifactNodeIds = (index.artifactNodeIds || []).filter((id) => !removedNodes.has(id));
      index.artifactEdgeIds = (index.artifactEdgeIds || []).filter((id) => canvas.edges.some((edge) => edge.id === id));
      index.artifacts = (index.artifacts || []).filter((artifact) => !removedRoots.some((root) => isInside(root, path.resolve(workspaceRoot, artifact.file || ''))));
      await fs.writeFile(canvasPath, canvasText, 'utf8');
      await atomicWriteJson(indexPath, index);
    }
    removedIntentIds.push(...ids);
  }
  return { removedIntentIds };
}

module.exports = { GRACE_MS, pendingSelectionDeletion, purgeExpiredSelectionTasks };
