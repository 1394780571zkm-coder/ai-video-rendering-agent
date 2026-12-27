'use strict';

// Boundary edits move records, never re-run the work that produced their files.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const anchors = require('./selection-anchors.js');
const { readCreativeIntentStore, writeCreativeIntentStore, creativeIntentExecutionHash, resolveCreativeIntentAttachmentPath } = require('./creative-intent-store.cjs');
const CANVAS = '单元动画共建画布.canvas';
const INDEX = '单元动画共建画布索引.json';
const PREP = '写作准备状态.json';
const compact = value => String(value || '').replace(/\s/gu, '');
const json = async file => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const write = async (file, value) => { await fs.mkdir(path.dirname(file), { recursive: true }); const temporary = `${file}.${crypto.randomUUID()}.tmp`; await fs.writeFile(temporary, JSON.stringify(value, null, 2) + '\n'); await fs.rename(temporary, file); };
function mappedRange(quote, text, preferred) {
  const positions = [];
  let flattened = '';
  for (let i = 0; i < text.length; i++) if (!/\s/u.test(text[i])) { positions.push(i); flattened += text[i]; }
  const needle = compact(quote);
  if (!needle) return null;
  const hits = [];
  for (let i = flattened.indexOf(needle); i >= 0; i = flattened.indexOf(needle, i + 1)) hits.push(i);
  const found = hits.length === 1 ? hits[0] : hits.includes(preferred) ? preferred : -1;
  return found < 0 ? null : { start: positions[found], end: positions[found + needle.length - 1] + 1 };
}
function rewrite(value, oldRoot, newRoot, oldId, newId, oldHash, newHash) {
  if (typeof value === 'string') return value.split(oldRoot).join(newRoot).split(oldRoot.replace(/\\/g, '/')).join(newRoot.replace(/\\/g, '/'));
  if (Array.isArray(value)) return value.map(item => rewrite(item, oldRoot, newRoot, oldId, newId, oldHash, newHash));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    key === 'unitId' && item === oldId ? newId : ['intentVersionHash', 'intentHash'].includes(key) && item === oldHash ? newHash : rewrite(item, oldRoot, newRoot, oldId, newId, oldHash, newHash)]));
}
function ownershipKey(unitId, intentId, role) { return hash(`${unitId}|writer-user-intent-canvas|intent:${intentId}:${role}|0`).slice(0, 16); }

async function prepareSelectionUnitMigration({ paths, oldUnits, units, sourceText, selectionMappings }) {
  const active = oldUnits.filter(unit => !unit.pendingDeletion);
  if (!active.length) return null;
  const mapped = new Set();
  function approvedRanges(unitId, intentId, slot) {
    const key = `${unitId}/${intentId}/${slot}`;
    const range = selectionMappings.get(key);
    if (range?.discard === true) { mapped.add(key); return []; }
    const rows = range?.ranges || (range ? [range] : []);
    if (!rows.length || rows.length > 20 || rows.some(row => !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) ||
        row.start < 0 || row.end > sourceText.length || !sourceText.slice(row.start, row.end).trim() ||
        row.end <= row.start)) throw new Error('每个原稿选区都需要确认真实口播中的承载文字。');
    mapped.add(key);
    return rows;
  }
  // Only a boundary/whitespace edit may automatically reinterpret a spanning quote.
  const boundaryOnly = compact(active.map(unit => unit.text).join('')) === compact(sourceText);
  const records = [];
  let prefix = 0;
  for (const old of active) {
    const store = await readCreativeIntentStore({ unitRoot: old.unitRoot });
    let prep, canvas;
    for (const intent of store.intents) {
      const expected = prefix + compact(old.text.slice(0, intent.start)).length;
      const approved = selectionMappings ? [intent, ...(intent.relatedSelections || [])]
        .flatMap((_, slot) => approvedRanges(old.id, intent.intentId, slot)).sort((a, b) => a.start - b.start) : null;
      if (approved) for (let i = 1; i < approved.length;) {
        if (approved[i - 1].end >= approved[i].start) {
          approved[i - 1] = { start: approved[i - 1].start, end: Math.max(approved[i - 1].end, approved[i].end) };
          approved.splice(i, 1);
        } else i++;
      }
      if (approved && !approved.length) {
        canvas ??= await json(path.join(old.unitRoot, CANVAS));
        const nodes = (canvas?.nodes || []).filter(node => node.customData?.writerIntentKey?.startsWith(`${intent.intentId}:`)
          || ['selection', 'idea', ...(intent.attachments || []).map((a, i) => `attachment:${a.attachmentId || i}`)].some(role => ownershipKey(old.id, intent.intentId, role) === node.id)
          || node.file?.replace(/\\/g, '/').includes(`/用户选区任务/${intent.intentId}/`));
        records.push({ old, intent, next: null, owner: null, nodes, edges: [], needsTransfer: false, discarded: true });
        continue;
      }
      const primary = selectionMappings
        ? approved[0]
        : mappedRange(intent.sourceText, sourceText, boundaryOnly && old.text.slice(intent.start, intent.end) === intent.sourceText ? expected : -1);
      if (!primary || (!selectionMappings && !boundaryOnly && sourceText.slice(primary.start, primary.end) !== intent.sourceText)) continue;
      const fragments = (approved || [primary]).flatMap(range => units.map(unit => ({ unit, start: Math.max(range.start, unit.sourceSpan.start), end: Math.min(range.end, unit.sourceSpan.end) })))
        .filter(part => part.end > part.start && compact(sourceText.slice(part.start, part.end)));
      if (!fragments.length) continue;
      const owner = fragments[0].unit;
      const related = [];
      let valid = true;
      for (const anchor of (selectionMappings ? [] : intent.relatedSelections || [])) {
        const range = mappedRange(anchor.sourceText, sourceText, -1);
        if (!range) { valid = false; break; }
        related.push(anchors.capture(sourceText, range.start, range.end));
      }
      if (selectionMappings && related.length + fragments.length > 20) {
        throw new Error('一个素材任务最多关联 20 段文字，请缩小跨单元的选区。');
      }
      if (!valid || related.length + fragments.length > 20) continue;
      const first = fragments[0];
      const start = first.start - owner.sourceSpan.start;
      const next = { ...intent, start, end: first.end - owner.sourceSpan.start, sourceText: sourceText.slice(first.start, first.end), status: 'confirmed', orphanedAt: '',
        leftContext: owner.text.slice(Math.max(0, start - 30), start), rightContext: owner.text.slice(first.end - owner.sourceSpan.start, first.end - owner.sourceSpan.start + 30),
        relatedSelections: [...fragments.slice(1).map(part => anchors.capture(sourceText, part.start, part.end)), ...related] };
      const currentOwner = units.find(unit => unit.previous?.recordKey === old.recordKey);
      const needsTransfer = currentOwner?.id !== owner.id;
      if (!needsTransfer && creativeIntentExecutionHash(next) === creativeIntentExecutionHash(intent)) continue;
      prep ??= await json(path.join(old.unitRoot, PREP));
      canvas ??= await json(path.join(old.unitRoot, CANVAS));
      const nodes = new Map((canvas?.nodes || []).map(node => [node.id, structuredClone(node)]));
      const selected = new Set();
      for (const role of ['selection', 'idea', ...(intent.attachments || []).map((a, i) => `attachment:${a.attachmentId || i}`), ...(intent.atomicSkill ? [`atomic-skill:${intent.atomicSkill.skillId}`] : [])]) {
        const id = ownershipKey(old.id, intent.intentId, role);
        const node = nodes.get(id) || [...nodes.values()].find(item => item.customData?.writerIntentKey === `${intent.intentId}:${role}`);
        if (node) { node.customData = { ...node.customData, writerIntentKey: `${intent.intentId}:${role}` }; selected.add(node.id); }
      }
      for (const node of nodes.values()) if (node.type === 'file' && node.file?.replace(/\\/g, '/').includes(`/用户选区任务/${intent.intentId}/`)) selected.add(node.id);
      // Explicitly connected custom notes move with their task; stop at other managed cards.
      const protectedIds = new Set((canvas?.nodes || []).filter(node => !selected.has(node.id) && (node.text === old.text || node.customData?.writerIntentKey || (store.intents || []).some(other => other.intentId !== intent.intentId && ['selection', 'idea'].some(role => ownershipKey(old.id, other.intentId, role) === node.id)))).map(node => node.id));
      let changed = true;
      while (changed) { changed = false; for (const edge of canvas?.edges || []) if (selected.has(edge.fromNode) || selected.has(edge.toNode)) for (const id of [edge.fromNode, edge.toNode]) {
        if (!selected.has(id) && !protectedIds.has(id)) { selected.add(id); changed = true; }
      } }
      records.push({ old, intent, next, owner, fragments, prep, nodes: [...selected].map(id => nodes.get(id)).filter(Boolean), edges: (canvas?.edges || []).filter(edge => selected.has(edge.fromNode) && selected.has(edge.toNode)), needsTransfer });
    }
    prefix += compact(old.text).length;
  }
  if (selectionMappings && mapped.size !== selectionMappings.size) throw new Error('原稿素材已变化，请重新匹配。');
  if (!records.length) return null;
  const staging = path.join(paths.internalRoot, 'selection-migrations', crypto.randomUUID());
  for (const [i, record] of records.entries()) if (record.needsTransfer) {
    record.staging = path.join(staging, String(i));
    for (const folder of [`素材/用户创作意图/${record.intent.intentId}`, `输出结果/用户选区任务/${record.intent.intentId}`]) {
      const source = path.join(record.old.unitRoot, folder);
      const stat = await fs.lstat(source).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (stat?.isDirectory() && !stat.isSymbolicLink()) await fs.cp(source, path.join(record.staging, folder), { recursive: true, dereference: false, filter: async file => !(await fs.lstat(file)).isSymbolicLink() });
    }
  }
  return { records, staging };
}

async function applySelectionUnitMigration({ plan, paths, units, workspaceRoot, projectId }) {
  if (!plan) return;
  const ids = new Set(plan.records.map(record => record.intent.intentId));
  for (const unit of units) {
    const unitRoot = path.join(paths.unitsRoot, unit.id);
    await fs.mkdir(unitRoot, { recursive: true });
    const store = await readCreativeIntentStore({ unitRoot });
    const owned = plan.records.filter(record => record.owner?.id === unit.id);
    store.intents = [...store.intents.filter(intent => !ids.has(intent.intentId)), ...owned.map(record => record.next)];
    await writeCreativeIntentStore({ unitRoot, store });
    let prep = await json(path.join(unitRoot, PREP)) || { schemaVersion: 1, status: 'draft', skillWorkspaces: [] };
    for (const workspace of prep.skillWorkspaces || []) {
      workspace.workItems = (workspace.workItems || []).filter(item => !ids.has(item.intentId));
      workspace.products = (workspace.products || []).filter(item => !ids.has(item.intentId || item.locationTag?.intentId));
      workspace.creativeIntentIds = (workspace.creativeIntentIds || []).filter(id => !ids.has(id));
    }
    for (const record of owned) {
      if (record.staging) for (const folder of [`素材/用户创作意图/${record.intent.intentId}`, `输出结果/用户选区任务/${record.intent.intentId}`]) {
        const source = path.join(record.staging, folder);
        if (await fs.stat(source).catch(() => null)) { await fs.mkdir(path.dirname(path.join(unitRoot, folder)), { recursive: true }); await fs.cp(source, path.join(unitRoot, folder), { recursive: true }); }
      }
      const oldHash = creativeIntentExecutionHash({ ...record.intent, status: 'confirmed', relatedSelections: record.intent.relatedSelections.map(anchor => ({ ...anchor, status: 'confirmed' })) }), newHash = creativeIntentExecutionHash(record.next);
      const update = value => rewrite(value, record.old.unitRoot, unitRoot, record.old.id, unit.id, oldHash, newHash);
      for (const workspace of record.prep?.skillWorkspaces || []) {
        const workItems = (workspace.workItems || []).filter(item => item.intentId === record.intent.intentId).map(item => ({ ...update(item), sourceText: record.next.sourceText }));
        const products = (workspace.products || []).filter(item => (item.intentId || item.locationTag?.intentId) === record.intent.intentId).map(update);
        if (!workItems.length && !products.length) continue;
        let target = (prep.skillWorkspaces ||= []).find(item => item.skillId === workspace.skillId);
        if (!target) { target = { ...workspace, workItems: [], products: [] }; prep.skillWorkspaces.push(target); }
        target.workItems.push(...workItems); target.products.push(...products);
        target.creativeIntentIds = [...new Set([...(target.creativeIntentIds || []), record.intent.intentId])];
      }
      const output = path.join(unitRoot, '输出结果', '用户选区任务', record.intent.intentId);
      for (const task of await fs.readdir(output, { withFileTypes: true }).catch(() => [])) if (task.isDirectory() && !task.isSymbolicLink()) {
        const file = path.join(output, task.name, '选区执行元数据.json');
        const metadata = await json(file);
        if (metadata) await write(file, update(metadata));
      }
    }
    await write(path.join(unitRoot, PREP), prep);
    // Save migrated layout before managed cards are regenerated.
    const { ensureWriterUnitCanvas } = require('./writer-unit-canvas.cjs');
    await ensureWriterUnitCanvas({ workspaceRoot, projectId, unit: { ...unit, unitRoot, narration: unit.text } });
    const canvasPath = path.join(unitRoot, CANVAS);
    const canvas = await json(canvasPath);
    const removed = new Set(plan.records.flatMap(record => record.nodes.map(node => node.id)));
    canvas.nodes = canvas.nodes.filter(node => !removed.has(node.id));
    for (const record of owned) canvas.nodes.push(...record.nodes.map(node => {
      const updated = rewrite(node, record.old.unitRoot, unitRoot, record.old.id, unit.id, '', '');
      if (updated.type === 'file') {
        const oldWorkspacePath = path.relative(workspaceRoot, record.old.unitRoot).replace(/\\/g, '/');
        const newWorkspacePath = path.relative(workspaceRoot, unitRoot).replace(/\\/g, '/');
        updated.file = updated.file.replace(/\\/g, '/').replace(`${oldWorkspacePath}/`, `${newWorkspacePath}/`);
      }
      return updated;
    }));
    const available = new Set(canvas.nodes.map(node => node.id));
    canvas.edges = [...canvas.edges.filter(edge => available.has(edge.fromNode) && available.has(edge.toNode)), ...owned.flatMap(record => record.edges)].filter((edge, i, all) => all.findIndex(item => item.id === edge.id) === i);
    const content = JSON.stringify(canvas, null, 2) + '\n';
    await fs.writeFile(canvasPath, content);
    const indexPath = path.join(unitRoot, INDEX);
    const index = await json(indexPath) || {};
    index.canvasSha256 = hash(content);
    index.writerIntentNodeIds = canvas.nodes.filter(node => node.customData?.writerIntentKey).map(node => node.id);
    await write(indexPath, index);
  }
}

async function syncSharedIntentCanvases({ paths, units, writtenUnits, workspaceRoot, projectId }) {
  const shared = [];
  for (const owner of units) {
    const written = writtenUnits.get(owner.id);
    for (const intent of written.creativeIntentStore.intents) if (intent.status === 'confirmed') {
      for (const unit of units) if (unit.id !== owner.id) {
        const ranges = (intent.relatedSelections || []).filter(anchor => anchor.status === 'confirmed' && anchor.start < unit.sourceSpan.end && anchor.end > unit.sourceSpan.start);
        if (!ranges.length) continue;
        shared.push({ owner, unit, intent, ranges, products: (written.preparationState.skillWorkspaces || []).flatMap(workspace => workspace.products || []).filter(product => (product.intentId || product.locationTag?.intentId) === intent.intentId) });
      }
    }
  }
  const { ensureWriterUnitCanvas } = require('./writer-unit-canvas.cjs');
  for (const unit of units) {
    const unitRoot = path.join(paths.unitsRoot, unit.id);
    const indexPath = path.join(unitRoot, INDEX);
    const existingIndex = await json(indexPath);
    const entries = shared.filter(item => item.unit.id === unit.id);
    if (!entries.length && !existingIndex?.sharedIntentNodeIds?.length) continue;
    await ensureWriterUnitCanvas({ workspaceRoot, projectId, unit: { ...unit, unitRoot, narration: unit.text } });
    const canvasPath = path.join(unitRoot, CANVAS), canvas = await json(canvasPath), index = await json(indexPath) || {};
    const previous = new Map(canvas.nodes.map(node => [node.id, node]));
    const removed = new Set(index.sharedIntentNodeIds || []);
    canvas.nodes = canvas.nodes.filter(node => !removed.has(node.id));
    canvas.edges = canvas.edges.filter(edge => !removed.has(edge.fromNode) && !removed.has(edge.toNode));
    const nodes = [], edges = [];
    const baseY = Math.max(0, ...canvas.nodes.map(node => Number(node.y) + Number(node.height))) + 180;
    entries.forEach((entry, i) => {
      const meta = { sharedIntentOwner: entry.owner.id, sharedIntentId: entry.intent.intentId };
      const key = entry.intent.intentId;
      const sourceId = hash(`shared:${key}:source`).slice(0, 16), ideaId = hash(`shared:${key}:idea`).slice(0, 16);
      const add = node => { const old = previous.get(node.id); if (old) { for (const key of ['x', 'y', 'width', 'height', 'color']) if (old[key] !== undefined) node[key] = old[key]; if (old.customData?.writerUserEdited) { node.text = old.text; node.customData.writerUserEdited = true; } } nodes.push(node); };
      add({ id: sourceId, type: 'text', x: 680, y: baseY + i * 500, width: 360, height: 220, color: '2', text: '# 本单元的关联原文\n\n' + entry.ranges.map(anchor => unit.text.slice(Math.max(0, anchor.start - unit.sourceSpan.start), Math.min(unit.text.length, anchor.end - unit.sourceSpan.start))).join('\n\n'), customData: meta });
      add({ id: ideaId, type: 'text', x: 1200, y: baseY + i * 500, width: 440, height: 260, color: '4', text: `# 关联任务 · ${entry.owner.id}\n\n${entry.intent.instruction}\n\n这是同一任务，结果归档在 ${entry.owner.id}，修改正文边界不会重复执行。`, customData: meta });
      edges.push({ id: hash(`shared:${key}:edge`).slice(0, 16), fromNode: sourceId, toNode: ideaId, label: '同一任务', toEnd: 'arrow' });
      const files = [...entry.intent.attachments.map(attachment => ({ file: resolveCreativeIntentAttachmentPath(path.join(paths.unitsRoot, entry.owner.id), attachment.relativePath) || path.join(paths.unitsRoot, entry.owner.id, attachment.relativePath) })), ...entry.products.map(product => ({ file: product.path || product.outputPath || product.filePath }))].filter(item => item.file);
      files.forEach((item, j) => {
        const id = hash(`shared:${key}:file:${item.file}`).slice(0, 16);
        add({ id, type: 'file', x: 1820 + j * 460, y: baseY + i * 500, width: 400, height: 280, file: path.relative(workspaceRoot, item.file).replace(/\\/g, '/'), customData: meta });
        edges.push({ id: hash(`shared:${key}:file-edge:${id}`).slice(0, 16), fromNode: ideaId, toNode: id, label: '关联素材或结果', toEnd: 'arrow' });
      });
    });
    canvas.nodes.push(...nodes); canvas.edges.push(...edges);
    const content = JSON.stringify(canvas, null, 2) + '\n';
    if (content === await fs.readFile(canvasPath, 'utf8')) continue;
    await fs.writeFile(canvasPath, content);
    await write(indexPath, { ...index, canvasSha256: hash(content), sharedIntentNodeIds: nodes.map(node => node.id) });
  }
}

async function finishSelectionUnitMigration({ plan, paths, units, writtenUnits }) {
  if (!plan) return;
  const strings = value => typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(strings) : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
  const references = [...writtenUnits.values()].flatMap(written => strings(written.preparationState));
  for (const record of plan.records.filter(record => record.needsTransfer)) {
    const previousOwner = units.find(unit => unit.previous?.recordKey === record.old.recordKey);
    if (!previousOwner || previousOwner.id === record.owner.id) continue;
    const previousRoot = path.resolve(paths.unitsRoot, previousOwner.id);
    const destinationRoot = path.resolve(paths.unitsRoot, record.owner.id);
    for (const folder of [`素材/用户创作意图/${record.intent.intentId}`, `输出结果/用户选区任务/${record.intent.intentId}`]) {
      const source = path.resolve(previousRoot, folder), destination = path.resolve(destinationRoot, folder);
      if (!source.startsWith(previousRoot + path.sep) || !destination.startsWith(destinationRoot + path.sep)) throw new Error('选区迁移清理路径越界。');
      if (references.some(value => value.replace(/\\/g, '/').startsWith(source.replace(/\\/g, '/') + '/'))) continue;
      const stat = await fs.lstat(source).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (!stat?.isDirectory() || stat.isSymbolicLink() || !await fs.stat(destination).catch(() => null)) continue;
      const realRoot = await fs.realpath(previousRoot), realSource = await fs.realpath(source);
      if (!realSource.startsWith(realRoot + path.sep)) throw new Error('选区迁移清理真实路径越界。');
      await fs.rm(source, { recursive: true, force: true });
    }
  }
}

module.exports = { prepareSelectionUnitMigration, applySelectionUnitMigration, syncSharedIntentCanvases, finishSelectionUnitMigration };
