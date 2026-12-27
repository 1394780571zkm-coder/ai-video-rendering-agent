"use strict";

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { createUnitSkillBinding, writeUnitSkillBinding } = require("./unit-skill-binding.cjs");
const { atomicWriteJson, atomicWriteFile } = require("./unit-render-harness.cjs");
const { inspectUnitCollaborationCanvasSync, canvasSkillPreferenceEntries, loadUnitSeedFromProjectCanvasSync,
  ensureUnitCollaborationCanvas } = require("./unit-collaboration-canvas.cjs");
const { resolveProjectGuidanceCanvasPath } = require("./project-guidance-canvas.cjs");
const { FREE_UNIT_ID, FREE_UNIT_TITLE, ensureFreeUnitSkill } = require("./unit-free-generation.cjs");

const SELECTION_FILE = "单元制作选择.json";
const normalized = (value) => String(value || "").replace(/\r\n?/g, "\n").trim();
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
const narrationHash = (value) => digest(normalized(value));
const pathKey = (value) => String(value || "").replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();

function readSelection(unitRoot) {
  const target = path.join(unitRoot, SELECTION_FILE);
  try {
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("单元制作选择必须是普通文件。");
    return JSON.parse(fs.readFileSync(target, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function findSkill(catalog, preference) {
  const value = normalized(preference.skillId || preference.value);
  if (!value) return null;
  const skills = catalog?.skills || [];
  // Exact identity only: a title substring cannot silently choose another template.
  const matches = skills.filter((skill) => [skill.id, skill.legacyId, skill.title].includes(value)
    || [skill.root, skill.skillFile, skill.relativePath].some((entry) => pathKey(entry) === pathKey(value))
    || (preference.kind === "path" && pathKey(skill.root).endsWith(`/${pathKey(value)}`)));
  return matches.length === 1 ? matches[0] : null;
}

function selectionIds(selection) {
  const ids = Array.isArray(selection?.skillIds) && selection.skillIds.length ? selection.skillIds : [selection?.skillId];
  return [...new Set(ids.map(normalized).filter(Boolean))];
}

function withSkills(base, skills, origin) {
  return { ...base, ready: true, direct: true, origin, skillId: skills[0].id, title: skills[0].title,
    skillIds: skills.map((skill) => skill.id), titles: skills.map((skill) => skill.title) };
}

function optionalProjectCanvasPath({ workspaceRoot, project, unit }) {
  const { canvasPath } = resolveProjectGuidanceCanvasPath({ workspaceRoot, project,
    projectRoot: project.projectRoot || path.dirname(path.dirname(unit.unitRoot)) });
  // The editor can display an unsaved starter; its future path is not an input file.
  return fs.existsSync(canvasPath) ? canvasPath : undefined;
}

function inspectUnitDirectWorkflow({ workspaceRoot, project, unit, catalog }) {
  const base = { sourceSha256: narrationHash(unit.narration), ready: false, skillId: "", title: "", origin: "", error: "" };
  try {
    const stored = readSelection(unit.unitRoot);
    const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot: unit.unitRoot });
    if (inspected.exists && !inspected.valid) throw new Error(inspected.error);
    const systemIds = new Set(inspected.index?.systemNodeIds || []);
    const baseline = new Map((inspected.index?.generatedSkillPreferences || []).filter((entry) => systemIds.has(entry.nodeId)).map((entry) => [entry.nodeId, entry.value]));
    // Ignore unchanged, generated example cards. Writer-added components and edits are user choices.
    const preferences = (inspected.skillPreferences || []).filter((entry) => baseline.get(entry.nodeId) !== entry.value);
    const sourceCanvasPath = optionalProjectCanvasPath({ workspaceRoot, project, unit });
    if (sourceCanvasPath) {
      const seed = loadUnitSeedFromProjectCanvasSync({ workspaceRoot, sourceCanvasPath, unitId: unit.id, narration: unit.narration });
      if (seed) {
        const previous = new Map((inspected.index?.generatedSkillPreferences || []).map((entry) => [entry.nodeId, entry.value]));
        for (const entry of canvasSkillPreferenceEntries(seed)) {
          const index = preferences.findIndex((local) => local.nodeId === entry.nodeId);
          if (index < 0) preferences.push(entry);
          else if (preferences[index].value === previous.get(entry.nodeId)) preferences[index] = entry;
        }
      }
      base.projectCanvasChanged = (seed?.identityHash || "") !== (inspected.index?.projectCanvasSeed?.identityHash || "");
    }
    const preferenceHash = digest(JSON.stringify(preferences));
    base.preferenceHash = preferenceHash;
    const freeWorkflow = { ...base, ready: Boolean(normalized(unit.narration)), direct: true, free: true,
      skillId: FREE_UNIT_ID, title: FREE_UNIT_TITLE, preferenceHash };
    if (stored?.sourceSha256 === base.sourceSha256 && stored.preferenceHash === preferenceHash) {
      if (stored.origin === "manual" && Array.isArray(stored.skillIds) && !stored.skillIds.length && !stored.skillId) {
        return { ...freeWorkflow, origin: "manual" };
      }
      const savedSkills = selectionIds(stored).map((skillId) => findSkill(catalog, { skillId }));
      if (!savedSkills.length || savedSkills.some((skill) => !skill)) throw new Error("之前选择的技能已不可用，请重新选择。");
      return withSkills(base, savedSkills, stored.origin);
    }
    const resolved = preferences.map((entry) => findSkill(catalog, entry));
    if (preferences.length && resolved.some((entry) => !entry)) throw new Error("画布中的技能名称或路径无法唯一匹配，请在下方明确选择原子技能。");
    const skills = [...new Map(resolved.filter(Boolean).map((entry) => [entry.id, entry])).values()];
    if (skills.length > 1) {
      // Existing multi-job bindings stay on the established multi-template route.
      if (unit.skillBinding?.renderJobs?.length > 1 && !inspected.skillPreferencesChanged && !stored) return { ...base, ready: true, origin: "binding", preferenceHash };
      throw new Error("画布包含多个主技能，请在下方选择当前单元的主技能。");
    }
    const savedSkills = selectionIds(stored).map((skillId) => findSkill(catalog, { skillId })).filter(Boolean);
    if (skills.length) return withSkills(base, skills, "canvas");
    if (savedSkills.length) return withSkills(base, savedSkills, stored.origin);
    const bound = (unit.skillBinding?.renderJobs || []).some(job => job.primarySkill?.id !== FREE_UNIT_ID);
    if ((bound || (unit.skillBindingExists && !unit.skillBinding)) && !inspected.skillPreferencesChanged) {
      return { ...base, ready: true, origin: "binding", preferenceHash };
    }
    return freeWorkflow;
  } catch (error) { return { ...base, error: error.message }; }
}

async function prepareUnitDirectWorkflow({ workspaceRoot, project, unit, catalog, skillId = "", skillIds, expectedSourceSha256 = "" }) {
  const narration = normalized(await fsp.readFile(unit.narrationPath || path.join(unit.unitRoot, "口播文稿.md"), "utf8"));
  if (!narration) throw new Error("当前单元原文为空。");
  if (expectedSourceSha256 && expectedSourceSha256 !== narrationHash(narration)) throw new Error("单元原文已变化，请刷新后再制作。");
  const inspected = inspectUnitDirectWorkflow({ workspaceRoot, project, unit: { ...unit, narration }, catalog });
  const requested = selectionIds({ skillId, skillIds });
  const cleared = Array.isArray(skillIds) && !skillIds.length && !skillId;
  const free = cleared || (!requested.length && inspected.free === true);
  const skills = free ? [await ensureFreeUnitSkill(workspaceRoot)]
    : (requested.length ? requested : selectionIds(inspected)).map((id) => findSkill(catalog, { skillId: id }));
  if (!skills.length || skills.some((skill) => !skill)) throw new Error(inspected.error || "请先选择当前单元的原子技能。");
  const [primarySkill, ...supportSkills] = await Promise.all(skills.map(async (skill) => ({
    id: skill.id, skillRoot: skill.root, relativeSkillRoot: path.relative(workspaceRoot, skill.root).replace(/\\/g, "/"),
    skillPath: skill.skillFile, skillEntrySha256: digest(await fsp.readFile(skill.skillFile)),
    title: skill.title, referenceVideos: skill.referenceVideos || [],
  })));
  const groupId = free ? "free-unit" : "direct-unit";
  const binding = createUnitSkillBinding({
    projectId: project.id, unitId: unit.id, narration,
    ownership: [{ segmentId: "whole-unit", start: 0, end: narration.length, groupId, renderJobId: "r001" }],
    renderJobs: [{ renderJobId: "r001", groupId, primarySkill,
      supportSkills: supportSkills.map((skill) => ({ ...skill, applications: [{ segmentId: "whole-unit", start: 0, end: narration.length, text: narration }] })) }],
  });
  const materialPath = path.join(unit.unitRoot, "素材需求.json");
  const priorMaterials = fs.existsSync(materialPath) ? JSON.parse(await fsp.readFile(materialPath, "utf8")) : null;
  if (priorMaterials && (priorMaterials.projectId !== project.id || priorMaterials.unitId !== unit.id)) throw new Error("素材需求不属于当前单元。");
  const materialState = priorMaterials && !free ? { ...priorMaterials, requirements: (priorMaterials.requirements || []).map((entry) => ({ ...entry, originalGroupId: entry.originalGroupId || entry.groupId, groupId: "direct-unit" })) }
    : { schemaVersion: 1, projectId: project.id, unitId: unit.id, requirements: [], allRequiredMaterialsReady: true };
  const plan = free ? `# ${unit.title || unit.id}\n\n根据单元文稿、共建画布和已保存素材自由生成视频。\n`
    : `# ${unit.title || unit.id}\n\n${skills.map((skill, index) => `- ${index === 0 ? "主导" : "协作"}：${skill.title}`).join("\n")}\n\n当前单元全部原文由一个独立任务制作。按口播语义安排主技能和协作技能的使用范围。\n`;
  await ensureUnitCollaborationCanvas({ workspaceRoot, unitRoot: unit.unitRoot, projectId: project.id, unitId: unit.id,
    title: unit.title, narration, binding: free ? undefined : binding, materialState, planMarkdown: plan,
    sourceCanvasPath: optionalProjectCanvasPath({ workspaceRoot, project, unit }) });
  // The existing canvas retains writer selections, notes, attachments and their edges.
  await writeUnitSkillBinding(unit.unitRoot, binding, { narration, expectedProjectId: project.id, expectedUnitId: unit.id });
  if (!free || !priorMaterials) await atomicWriteJson(materialPath, materialState);
  await atomicWriteFile(path.join(unit.unitRoot, "原子化技能选择与使用规划.md"), plan);
  if (free && !cleared) return { binding, selection: null };
  const after = inspectUnitDirectWorkflow({ workspaceRoot, project, unit: { ...unit, narration }, catalog });
  const selection = { schemaVersion: 2, projectId: project.id, unitId: unit.id, skillId: cleared ? "" : primarySkill.id,
    skillIds: cleared ? [] : skills.map((skill) => skill.id), title: primarySkill.title, titles: cleared ? [] : skills.map((skill) => skill.title),
    origin: cleared || requested.length ? "manual" : inspected.origin || "canvas", sourceSha256: narrationHash(narration),
    preferenceHash: after.preferenceHash || inspected.preferenceHash || "", bindingHash: binding.bindingHash };
  await atomicWriteJson(path.join(unit.unitRoot, SELECTION_FILE), selection);
  return { binding, selection };
}

async function saveUnitDirectMaterials({ workspaceRoot, project, unit, values }) {
  const { inspectUserMaterials, sha256File } = require("./atomic-skill-job.cjs");
  const { ordinaryPath } = require("./atomic-artifacts.cjs");
  const items = await inspectUserMaterials(values, { includeDigest: true });
  if (!items.length) throw new Error("请添加素材并填写用途说明。");
  const before = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot: unit.unitRoot });
  if (!before.exists) await ensureUnitCollaborationCanvas({ workspaceRoot, unitRoot: unit.unitRoot, projectId: project.id, unitId: unit.id,
    title: unit.title, narration: unit.narration, binding: unit.skillBinding || undefined,
    sourceCanvasPath: optionalProjectCanvasPath({ workspaceRoot, project, unit }) });
  const inspected = inspectUnitCollaborationCanvasSync({ workspaceRoot, unitRoot: unit.unitRoot });
  if (!inspected.valid) throw new Error(inspected.error);
  const canvas = inspected.canvas;
  const root = path.join(unit.unitRoot, "素材", "单元素材");
  await fsp.mkdir(root, { recursive: true });
  await ordinaryPath(unit.unitRoot, root);
  const anchor = canvas.nodes.find((node) => node.type === "text" && normalized(node.text) === normalized(unit.narration))
    || canvas.nodes.find((node) => node.type === "text");
  for (const item of items) {
    const hash = await sha256File(item.sourcePath);
    const filename = `${hash}${path.extname(item.sourcePath).toLowerCase()}`;
    const target = path.join(root, filename);
    try { await fsp.copyFile(item.sourcePath, target, fs.constants.COPYFILE_EXCL); } catch (error) { if (error.code !== "EEXIST") throw error; }
    await ordinaryPath(unit.unitRoot, target);
    if (await sha256File(target) !== hash) throw new Error("素材复制过程中发生变化，请重试。");
    const key = digest(`${unit.id}|${hash}|${item.note}`);
    const fileId = key.slice(0, 16);
    if (canvas.nodes.some((node) => node.id === fileId)) continue;
    const y = Math.max(0, ...canvas.nodes.map((node) => node.y + node.height)) + 60;
    const noteId = digest(`${key}|note`).slice(0, 16);
    canvas.nodes.push({ id: fileId, type: "file", file: path.relative(workspaceRoot, target).replace(/\\/g, "/"), x: 0, y, width: 360, height: 240 },
      { id: noteId, type: "text", text: `# 用户素材用途\n\n${item.note}`, x: 420, y, width: 360, height: 240 });
    canvas.edges.push({ id: digest(`${key}|edge`).slice(0, 16), fromNode: fileId, toNode: noteId });
    if (anchor) canvas.edges.push({ id: digest(`${key}|anchor`).slice(0, 16), fromNode: anchor.id, toNode: noteId });
  }
  await atomicWriteJson(inspected.canvasPath, canvas);
  return { saved: items.length };
}

module.exports = { SELECTION_FILE, narrationHash, findSkill, readSelection, inspectUnitDirectWorkflow, prepareUnitDirectWorkflow, saveUnitDirectMaterials };
