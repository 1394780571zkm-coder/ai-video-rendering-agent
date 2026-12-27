"use strict";

// 制作任务 is the disposable workspace. Nothing in it is a permanent delivery.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const RECORD = "单元成品归档.json";
const CODE_MANIFEST = "最终代码清单.json";
const RESTORE_FILES = ["项目.json", "任务状态.json", "完成标记.json", "原始文稿.md", "完整单元文稿.md",
  "任务说明.md", "Unit任务归属.json", "Unit素材归属.json", "Unit素材用途.md", "单元动画共建画布.canvas",
  "单元动画共建画布附件.json", "已确认动画方案.json", "用户素材说明.json", "用户素材说明.md",
  "对话记录.json", "对话历史.jsonl", "复用参考.json",
  "最终代码清单.json",
  "口播来源/口播对齐.json", "口播来源/真人出镜布局.json"];
const TEXT_EXT = new Set([".html", ".htm", ".js", ".mjs", ".cjs", ".css", ".json", ".svg", ".ts", ".tsx", ".jsx", ".py"]);
const RENDER_CACHE_DIRECTORIES = [".codex-runtime", ".npm-cache"];
const SKIP = /^(?:node_modules|\.git|\.codex-runtime|\.npm-cache|\.hyperframes|\.cache|__pycache__|历史版本|逐帧验收|运行日志|screenshots?|snapshots?|previews?|frames?|temp|tmp|cache|dist|build)$/i;
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
function fileHash(p) {
  const before = fs.statSync(p);
  const digest = crypto.createHash("sha256");
  const fd = fs.openSync(p, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try { let count; while ((count = fs.readSync(fd, buffer, 0, buffer.length, null))) digest.update(buffer.subarray(0, count)); }
  finally { fs.closeSync(fd); }
  const after = fs.statSync(p);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error("文件在归档期间发生变化。");
  return digest.digest("hex");
}
const key = (p) => process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p);
const inside = (root, p) => { const r = path.relative(path.resolve(root), path.resolve(p)); return r === "" || (!r.startsWith(`..${path.sep}`) && r !== ".." && !path.isAbsolute(r)); };
const json = (p, fallback = null) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { if (e.code === "ENOENT") return fallback; throw e; } };
async function writeJson(p, value) {
  const temp = `${p}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  await fsp.writeFile(temp, JSON.stringify(value, null, 2), { flag: "wx" });
  try { await fsp.rename(temp, p); } finally { await fsp.rm(temp, { force: true }); }
}
function ordinaryChain(root, target, optional = false) {
  if (!inside(root, target)) throw new Error("成品归档路径越界。");
  // Check ancestors too: a junction at unitRoot must never redirect a deletion.
  const absolute = path.resolve(target);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const s = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!s) { if (optional) return false; throw new Error(`归档文件不存在：${current}`); }
    if (s.isSymbolicLink()) throw new Error(`归档路径不能包含链接：${current}`);
  }
  return true;
}
function relativeFile(root, value) {
  if (typeof value !== "string" || !value || path.isAbsolute(value) || value.includes("\\") || value.split("/").some((p) => !p || p === "." || p === "..")) throw new Error("最终代码清单必须使用任务内的相对文件路径。");
  const p = path.resolve(root, value);
  ordinaryChain(root, p);
  if (!fs.statSync(p).isFile()) throw new Error(`最终代码清单只能列出文件：${value}`);
  if (value.split("/").some((s) => SKIP.test(s)) || value.startsWith("输出结果/")) throw new Error(`最终代码清单包含过程文件：${value}`);
  return p;
}
function listFiles(root) {
  const result = [];
  if (!fs.existsSync(root)) return result;
  ordinaryChain(root, root);
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const p = path.join(root, e.name);
    if (e.isSymbolicLink()) throw new Error(`制作目录中存在链接，请先移除：${p}`);
    if (SKIP.test(e.name)) continue;
    if (e.isDirectory()) result.push(...listFiles(p)); else if (e.isFile()) result.push(p);
  }
  return result;
}
function finalCodeFiles(jobRoot) {
  const stateFile = path.join(jobRoot, "任务状态.json");
  const sceneFiles = ordinaryChain(jobRoot, stateFile, true) ? json(stateFile)?.sceneReview?.entry?.files || [] : [];
  const manifestPath = path.join(jobRoot, CODE_MANIFEST);
  if (fs.existsSync(manifestPath)) {
    ordinaryChain(jobRoot, manifestPath);
    const m = json(manifestPath);
    if (m.schemaVersion !== 1 || !Array.isArray(m.files) || (!m.files.length && m.generationKind !== "media")) throw new Error("最终代码清单格式无效。");
    const files = [...new Set([...m.files, ...sceneFiles].map((p) => relativeFile(jobRoot, p)))];
    if (files.length && !files.some((p) => TEXT_EXT.has(path.extname(p)))) throw new Error("最终代码清单没有渲染代码。");
    validateFinalReferences(jobRoot, files);
    return files;
  }
  if (sceneFiles.length) {
    const files = sceneFiles.map(p => relativeFile(jobRoot, p));
    validateFinalReferences(jobRoot, files);
    return files;
  }
  // Compatibility for existing HTML units. Never choose the newest of several
  // projects: the producer must explicitly identify the final project instead.
  const engineeringFiles = listFiles(path.join(jobRoot, "工程"));
  let entries = engineeringFiles.filter((p) => path.basename(p) === "index.html");
  if (!entries.length) entries = engineeringFiles.filter((p) => /\.(?:py|tsx?|jsx?|mjs|cjs)$/i.test(p));
  if (!entries.length && !engineeringFiles.some((p) => TEXT_EXT.has(path.extname(p).toLowerCase()))) return [];
  if (entries.length !== 1) throw new Error("请先生成最终代码清单.json，明确本次视频的最终代码与必需资源，再确认视频。");
  const projectRoot = path.dirname(entries[0]);
  const selected = new Set([entries[0]]);
  for (const name of ["package.json", "package-lock.json", "hyperframes.json"]) {
    const p = path.join(projectRoot, name); if (fs.existsSync(p)) selected.add(p);
  }
  const pending = [...selected];
  for (let i = 0; i < pending.length; i++) {
    const p = pending[i];
    if (!TEXT_EXT.has(path.extname(p).toLowerCase())) continue;
    const source = fs.readFileSync(p, "utf8");
    // Computed resource paths cannot be established safely by static inspection.
    if (/(?:src|href)\s*=\s*["']?\$\{|(?:fetch|import|require)\s*\(\s*[^"'\s]/.test(source)
      || /["'`]([^"'`]*\$\{[^}]+\}[^"'`]*\.(?:png|jpg|webp|mp4|json|svg))/.test(source)) {
      throw new Error("最终代码使用动态资源路径，请在最终代码清单.json 列出必需资源后再确认。");
    }
    const refs = [...source.matchAll(/(?:["'`]([^"'`\r\n<>]+)["'`]|url\(\s*([^\s)]+)\s*\))/g)].map((m) => (m[1] || m[2]).replace(/[?#].*$/, ""));
    for (const ref of refs) {
      if (!/\.[a-z0-9]{1,8}$/i.test(ref) || /^(?:https?:|data:|#|node:)/i.test(ref)) continue;
      const candidate = path.isAbsolute(ref) ? ref : path.resolve(path.dirname(p), ref);
      if (!fs.existsSync(candidate)) {
        // Text such as "video.mp4" can be an output name rather than an input.
        if (/(?:src|href)\s*=/.test(source) && new RegExp(`(?:src|href)=["']${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`).test(source)) throw new Error(`最终代码资源缺失：${ref}`);
        continue;
      }
      if (!inside(jobRoot, candidate)) throw new Error("最终代码引用任务外资源，请先复制到任务并列入最终代码清单。");
      relativeFile(jobRoot, path.relative(jobRoot, candidate).split(path.sep).join("/"));
      if (!selected.has(candidate)) { selected.add(candidate); pending.push(candidate); }
    }
  }
  const files = [...selected];
  validateFinalReferences(jobRoot, files);
  return files;
}
function validateFinalReferences(jobRoot, files) {
  const selected = new Set(files.map(key));
  for (const p of files) {
    if (!TEXT_EXT.has(path.extname(p).toLowerCase())) continue;
    const text = fs.readFileSync(p, "utf8");
    for (const match of text.matchAll(/(?:["'`]([^"'`\r\n<>]+)["'`]|url\(\s*([^\s)]+)\s*\))/g)) {
      const ref = (match[1] || match[2]).replace(/[?#].*$/, "");
      if (!/\.[a-z0-9]{1,8}$/i.test(ref) || /^(?:https?:|data:|#|node:)/i.test(ref)) continue;
      const candidate = path.isAbsolute(ref) ? ref : path.resolve(path.dirname(p), ref);
      if (!fs.existsSync(candidate)) continue;
      if (path.isAbsolute(ref) || !inside(jobRoot, candidate)) throw new Error("最终代码必须使用任务内的相对资源路径，不能依赖会被清理的绝对路径。");
      if (!selected.has(key(candidate))) throw new Error(`最终代码清单遗漏必需资源：${ref}`);
    }
  }
}
function archiveRecordForRoot(jobRoot) {
  const resolved = path.resolve(jobRoot);
  const parent = path.dirname(resolved);
  const productionRoot = /^v-[a-f0-9]{64}$/.test(path.basename(parent)) ? path.dirname(parent) : parent;
  if (path.basename(productionRoot) !== "制作任务") return null;
  const unitRoot = path.dirname(productionRoot);
  if (!ordinaryChain(unitRoot, path.join(unitRoot, RECORD), true)) return null;
  return Object.values(json(path.join(unitRoot, RECORD), { jobs: {} }).jobs || {}).find((r) => key(r.jobRoot) === key(resolved)) || null;
}
function loadArchivedUnitJob(workspaceRoot, jobRoot) {
  if (fs.existsSync(jobRoot)) return null;
  const r = archiveRecordForRoot(jobRoot);
  if (!r) return null;
  const unitRoot = r.manifest?.taskMetadata?.unitRoot;
  if (!unitRoot || !inside(path.join(workspaceRoot, "项目"), unitRoot) || !inside(unitRoot, jobRoot)) throw new Error("单元成品归档身份无效。");
  ordinaryChain(unitRoot, r.output.path);
  ordinaryChain(unitRoot, r.codeRoot);
  const completion = { ...r.completion, acceptedVideo: r.output };
  const reviewGate = { ...r.state.reviewGate, candidateVideoPath: r.output.path, candidateVideoPaths: [r.output.path] };
  const verification = { ...r.state.verification, videos: [r.output], frames: [] };
  return { ...r.manifest, archived: true, archiveRecord: r, projectRoot: path.resolve(jobRoot),
    narrationPath: path.join(jobRoot, "原始文稿.md"), taskPath: path.join(jobRoot, "任务说明.md"),
    outputsPath: path.dirname(r.output.path), assetsPath: path.join(unitRoot, "素材"),
    state: { ...r.state, status: "completed", autoResume: false, completion, reviewGate, verification,
      artifactCleanup: { status: r.cleanupPending ? "pending" : "completed" } }, completion,
    reviewGate, verification, outputs: [r.output], outputPaths: [r.output.path], assets: [], frames: [],
    chatMessages: archivedChatMessages(r), revisionQueue: [] };
}
function jsonFromText(text, fallback) { return text ? JSON.parse(text) : fallback; }
function archivedChatMessages(record) {
  const inputs = new Map((record.inputCopies || []).map((entry) => [key(path.join(record.jobRoot, entry.relativePath)), entry.sourcePath]));
  return (jsonFromText(record.restoreFiles?.["对话记录.json"], { messages: [] }).messages || []).map((message) => ({
    ...message,
    attachments: (message.attachments || []).flatMap((attachment) => {
      const original = attachment.path && inputs.get(key(attachment.path));
      if (original) return [{ ...attachment, path: original }];
      return attachment.path && inside(record.jobRoot, attachment.path) ? [] : [attachment];
    }),
  }));
}
function unitTimingHash(unitRoot) {
  const values = ["口播对齐.json", "真人出镜布局.json"].map((name) => {
    try { return fs.readFileSync(path.join(unitRoot, name), "utf8"); } catch (e) { if (e.code === "ENOENT") return ""; throw e; }
  });
  return values.some(Boolean) ? hash(JSON.stringify(values)) : "";
}
function disposablePreviewCaches(unitRoot, roots) {
  const projectRoot = path.dirname(path.dirname(unitRoot));
  if (path.basename(path.dirname(unitRoot)) !== "units") return [];
  const caches = new Set();
  function visit(folder) {
    ordinaryChain(unitRoot, folder);
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.test(entry.name) || entry.name === "历史版本") visit(file);
      } else if (entry.isFile() && /\.(?:mp4|mov|webm|m4v|mkv|avi|mp3|m4a|aac|wav|flac|ogg)$/i.test(file)) {
        const stat = fs.statSync(file);
        // Must match edit-studio-main.cjs mediaFile(). Only caches of disposable
        // task media are selected; original narration and imported clips stay.
        const id = crypto.createHash("sha1").update(`${file.toLowerCase()}|${stat.size}|${Math.round(stat.mtimeMs)}`).digest("hex").slice(0, 20);
        for (const relative of [`proxy/${id}.mp4`, `proxy/${id}.mp3`, `wave/${id}.bin`, `thumbs/${id}`]) {
          const cache = path.join(projectRoot, "剪辑工作台", ".cache", ...relative.split("/"));
          if (fs.existsSync(cache)) { ordinaryChain(projectRoot, cache); caches.add(cache); }
        }
      }
    }
  }
  for (const root of roots) visit(root);
  return [...caches];
}
function archivedUnitSnapshot(options, renderJob, ownerInfo, materials) {
  const rows = json(path.join(options.unitRoot, RECORD), { jobs: {} }).jobs || {};
  const r = rows[renderJob.renderJobId];
  const m = r?.manifest?.taskMetadata;
  const timingHash = unitTimingHash(options.unitRoot);
  if (!m || m.bindingHash !== ownerInfo.owner.bindingHash || m.ownerHash !== ownerInfo.ownerHash
    || String(r?.timingAndOverlayHash ?? m?.timingAndOverlayHash ?? "") !== timingHash
    || m.materialSnapshotHash !== materials.snapshotHash || fs.existsSync(r.jobRoot)) return null;
  const job = loadArchivedUnitJob(options.workspaceRoot, r.jobRoot);
  if (!job) return null;
  return { renderJobId: renderJob.renderJobId, groupId: renderJob.groupId, projectRoot: r.jobRoot,
    taskInstanceId: r.taskInstanceId, versionHash: r.taskInstanceId, createdAt: String(r.manifest.createdAt || ""), exists: true, archived: true,
    status: "completed", phase: "completed", progress: 100, message: r.cleanupPending ? "成品已保存，制作临时文件等待清理重试。" : "成品与最终代码已保存，制作临时文件已清理。",
    threadId: r.state.codexThreadId || "", state: job.state, completion: job.completion,
    codeRoot: r.codeRoot, formalAcceptedOutput: r.output, verifiedCandidateVideoPath: r.output.path,
    outputsPath: job.outputsPath, outputs: [r.output], frames: [], chatMessages: job.chatMessages, error: "" };
}
async function prepareUnitFinalCode({ unitRoot, jobRoot, renderJobId, taskInstanceId }) {
  ordinaryChain(unitRoot, jobRoot);
  const codeFiles = finalCodeFiles(jobRoot);
  const skillFiles = ["所选原子技能", "叠加小技能", "共享规则"].flatMap((name) => listFiles(path.join(jobRoot, "输入上下文", name)));
  // Preserve the exact frozen skill version used for this render, rather than a
  // mutable pointer to the global skill library.
  const manifest = json(path.join(jobRoot, "项目.json"), {});
  const primarySkillEntry = path.join(jobRoot, "输入上下文", "所选原子技能", "SKILL.md");
  if (manifest.skillId && !fs.existsSync(primarySkillEntry)) {
    const source = path.join(manifest.skillPath || "", "SKILL.md");
    ordinaryChain(path.parse(path.resolve(source)).root, source);
    const expectedHash = manifest.skillEntrySha256;
    if (expectedHash && fileHash(source) !== expectedHash) throw new Error("制作技能已变化，无法保存当时的技能版本。");
    ordinaryChain(jobRoot, primarySkillEntry, true);
    await fsp.mkdir(path.dirname(primarySkillEntry), { recursive: true });
    await fsp.copyFile(source, primarySkillEntry);
    skillFiles.push(primarySkillEntry);
  }
  const files = [...new Set([...codeFiles, ...skillFiles])];
  const digest = hash(files.map((p) => `${path.relative(jobRoot, p)}:${fileHash(p)}`).sort().join("\n"));
  if (!/^[a-z0-9_-]+$/i.test(renderJobId) || !/^[a-f0-9]{64}$/.test(taskInstanceId)) throw new Error("最终代码归属编号无效。");
  const codeRoot = path.join(unitRoot, "动画工程", "最终代码", renderJobId, digest);
  ordinaryChain(unitRoot, codeRoot, true);
  await fsp.mkdir(codeRoot, { recursive: true });
  const entries = [];
  for (const source of files) {
    const relative = path.relative(jobRoot, source).split(path.sep).join("/");
    const destination = path.join(codeRoot, ...relative.split("/"));
    const sourceHash = fileHash(source);
    ordinaryChain(unitRoot, destination, true);
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    if (fs.existsSync(destination)) {
      if (fileHash(destination) !== sourceHash) throw new Error("已有最终代码被修改，已拒绝覆盖。");
    } else await fsp.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    if (fileHash(destination) !== sourceHash || fileHash(source) !== sourceHash) throw new Error("最终代码复制校验失败。");
    entries.push({ relativePath: relative, sha256: sourceHash, size: fs.statSync(source).size });
  }
  await writeJson(path.join(codeRoot, CODE_MANIFEST), { schemaVersion: 1, taskInstanceId,
    generationKind: codeFiles.length ? "code" : "media", files: entries.map((e) => e.relativePath) });
  return { codeRoot, files: entries, generationKind: codeFiles.length ? "code" : "media" };
}
async function preserveLegacyPlanInputs(unitRoot) {
  const legacyRoot = path.join(unitRoot, "动画方案输入");
  const replacements = new Map();
  const documents = [];
  for (const name of ["动画制作方案.json", "已确认动画方案.json"]) {
    const p = path.join(unitRoot, name);
    if (!fs.existsSync(p)) continue;
    ordinaryChain(unitRoot, p);
    const document = json(p);
    documents.push({ p, document });
    for (const message of document.messages || []) for (const attachment of message.attachments || []) {
      const source = attachment.path;
      if (!source || !inside(legacyRoot, source) || replacements.has(source)) continue;
      ordinaryChain(unitRoot, source);
      const target = path.join(unitRoot, "素材", "方案输入", "迁移", `${fileHash(source)}${path.extname(source)}`);
      ordinaryChain(unitRoot, target, true);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.copyFile(source, target);
      if (fileHash(target) !== fileHash(source)) throw new Error("方案原始图片保存失败。");
      replacements.set(source, target);
    }
  }
  function rewrite(value) {
    if (typeof value === "string") { for (const [old, current] of replacements) value = value.replaceAll(old, current); return value; }
    if (Array.isArray(value)) return value.map(rewrite);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v)]));
    return value;
  }
  if (replacements.size) for (const { p, document } of documents) await writeJson(p, rewrite(document));
}
async function finalizeUnitArtifacts({ workspaceRoot, unitRoot, job, output, code, taskInstanceId, beforeDelete, cleanUnitLegacy = false }) {
  const m = job.taskMetadata;
  const productionRoot = path.join(unitRoot, "制作任务");
  const expected = path.join(productionRoot, `v-${taskInstanceId}`, m.renderJobId);
  if (job.kind !== "unit-render-job" || key(m.unitRoot) !== key(unitRoot)
    || !inside(path.join(workspaceRoot, "项目"), unitRoot)
    || ![expected, path.join(productionRoot, m.renderJobId)].some((p) => key(p) === key(job.projectRoot))) throw new Error("临时目录清理归属不一致。");
  ordinaryChain(unitRoot, job.projectRoot);
  ordinaryChain(unitRoot, output.path);
  if (!inside(path.join(unitRoot, "输出结果"), output.path) || fileHash(output.path) !== output.sha256) throw new Error("正式视频未安全保存，不能清理。");
  for (const e of code.files) {
    const p = path.join(code.codeRoot, ...e.relativePath.split("/"));
    ordinaryChain(unitRoot, p);
    if (fileHash(p) !== e.sha256) throw new Error("最终代码校验失败，不能清理。");
  }
  const restoreFiles = {};
  for (const name of RESTORE_FILES) {
    const p = path.join(job.projectRoot, name);
    if (fs.existsSync(p)) { ordinaryChain(job.projectRoot, p); restoreFiles[name] = await fsp.readFile(p, "utf8"); }
  }
  const completion = json(path.join(job.projectRoot, "完成标记.json"), job.completion);
  if (completion?.userAcceptance?.status !== "accepted") throw new Error("用户尚未确认视频，不能清理制作过程。");
  const state = json(path.join(job.projectRoot, "任务状态.json"), job.state);
  const recordPath = path.join(unitRoot, RECORD);
  ordinaryChain(unitRoot, recordPath, true);
  const record = json(recordPath, { schemaVersion: 1, jobs: {} });
  const cleanupRoots = [job.projectRoot];
  for (const e of fs.readdirSync(productionRoot, { withFileTypes: true })) {
    if (!e.isDirectory() || !/^v-[a-f0-9]{64}$/.test(e.name)) continue;
    const p = path.join(productionRoot, e.name, m.renderJobId);
    if (key(p) === key(job.projectRoot) || !fs.existsSync(p)) continue;
    ordinaryChain(unitRoot, p);
    const owner = json(path.join(p, "项目.json"))?.taskMetadata;
    if (owner?.projectId === m.projectId && owner?.unitId === m.unitId && owner?.renderJobId === m.renderJobId) cleanupRoots.push(p);
  }
  const legacyRoot = path.join(productionRoot, m.renderJobId);
  if (key(legacyRoot) !== key(job.projectRoot) && fs.existsSync(legacyRoot)) {
    ordinaryChain(unitRoot, legacyRoot);
    const owner = json(path.join(legacyRoot, "项目.json"))?.taskMetadata;
    if (owner?.projectId === m.projectId && owner?.unitId === m.unitId && owner?.renderJobId === m.renderJobId) cleanupRoots.push(legacyRoot);
  }
  // Inputs supplied only in the job chat must become original Unit materials.
  // Frozen copies whose originals still exist need not be retained twice.
  const inputCopies = [];
  const inputRoot = path.join(unitRoot, "素材", "制作输入");
  const inputs = [...(job.userMaterials || []).map((e) => ({ path: e.path, sourcePath: e.sourcePath })),
    ...(m.collaborationCanvasAttachments || []).map((e) => ({ path: path.join(job.projectRoot, e.storedRelativePath) }))];
  const approvedPlan = json(path.join(job.projectRoot, "已确认动画方案.json"), {});
  for (const message of approvedPlan.messages || []) for (const attachment of message.attachments || []) {
    if (attachment.path && inside(job.projectRoot, attachment.path)) inputs.push({ path: attachment.path });
  }
  for (const name of ["制作对话附件", "方案对话附件", "用户上传"]) {
    inputs.push(...listFiles(path.join(job.projectRoot, "素材", name)).map((p) => ({ path: p })));
  }
  // Chat images are user inputs; the automatic video-review frames alongside
  // 视频批注.json are process waste and need not become original materials.
  const chatRoot = path.join(job.projectRoot, "对话附件");
  if (fs.existsSync(chatRoot)) for (const file of listFiles(chatRoot)) {
    if (path.extname(file) !== ".json" && !fs.existsSync(path.join(path.dirname(file), "视频批注.json"))) inputs.push({ path: file });
  }
  const alignment = json(path.join(unitRoot, "口播对齐.json"));
  if (alignment?.mediaPath) {
    const original = path.resolve(unitRoot, alignment.mediaPath);
    const frozen = path.join(job.projectRoot, "口播来源", `口播原片${path.extname(original).toLowerCase()}`);
    if (fs.existsSync(frozen)) inputs.push({ path: frozen, sourcePath: original, keepSourceReference: true });
  }
  const preservedInputs = [];
  for (const e of new Map(inputs.filter((e) => e.path).map((e) => [key(e.path), e])).values()) {
    if (!e.path || !fs.existsSync(e.path)) continue;
    ordinaryChain(job.projectRoot, e.path);
    const inputHash = fileHash(e.path);
    let original = e.sourcePath;
    if (!original || inside(productionRoot, original) || (!e.keepSourceReference && !inside(path.join(unitRoot, "素材"), original))
        || !fs.existsSync(original) || fileHash(original) !== inputHash) {
      original = path.join(inputRoot, `${inputHash.slice(0, 16)}-${path.basename(e.path)}`);
      ordinaryChain(unitRoot, original, true);
      await fsp.mkdir(inputRoot, { recursive: true });
      await fsp.copyFile(e.path, original);
    }
    ordinaryChain(path.parse(path.resolve(original)).root, original);
    if (fileHash(original) !== inputHash) throw new Error("用户输入保存校验失败。");
    inputCopies.push({ relativePath: path.relative(job.projectRoot, e.path).split(path.sep).join("/"), sourcePath: original, sha256: inputHash });
    preservedInputs.push({ sourcePath: original, sha256: inputHash });
  }
  // Older iterations may contain an original image supplied only in their chat.
  // Keep those user inputs, while deleting the old iteration itself.
  for (const oldRoot of cleanupRoots.filter((p) => key(p) !== key(job.projectRoot))) {
    const oldManifest = json(path.join(oldRoot, "项目.json"));
    const oldInputs = (oldManifest.userMaterials || []).map((e) => e.path).filter(Boolean);
    const oldPlan = json(path.join(oldRoot, "已确认动画方案.json"), {});
    for (const message of oldPlan.messages || []) for (const attachment of message.attachments || []) {
      if (attachment.path && inside(oldRoot, attachment.path)) oldInputs.push(attachment.path);
    }
    for (const name of ["制作对话附件", "方案对话附件", "用户上传"]) oldInputs.push(...listFiles(path.join(oldRoot, "素材", name)));
    const oldChatRoot = path.join(oldRoot, "对话附件");
    if (fs.existsSync(oldChatRoot)) oldInputs.push(...listFiles(oldChatRoot).filter((p) => path.extname(p) !== ".json" && !fs.existsSync(path.join(path.dirname(p), "视频批注.json"))));
    for (const source of oldInputs) {
      ordinaryChain(oldRoot, source);
      const target = path.join(inputRoot, `${fileHash(source).slice(0, 16)}-${path.basename(source)}`);
      ordinaryChain(unitRoot, target, true);
      await fsp.mkdir(inputRoot, { recursive: true }); await fsp.copyFile(source, target);
      if (fileHash(target) !== fileHash(source)) throw new Error("历史任务的用户原始素材保存失败。");
      preservedInputs.push({ sourcePath: target, sha256: fileHash(target) });
    }
  }
  record.jobs[m.renderJobId] = { jobRoot: job.projectRoot, taskInstanceId, cleanupRoots, cleanUnitLegacy, manifest: { ...job, archiveRecord: undefined,
    state: undefined, outputs: undefined, assets: undefined, frames: undefined, chatMessages: undefined, completion: undefined, revisionQueue: undefined },
    state, completion, output, codeRoot: code.codeRoot, codeFiles: code.files, restoreFiles, inputCopies, preservedInputs,
    previewCaches: disposablePreviewCaches(unitRoot, cleanupRoots),
    timingAndOverlayHash: unitTimingHash(unitRoot), generationKind: code.generationKind,
    acceptedAt: new Date().toISOString(), cleanupPending: true };
  await writeJson(recordPath, record);
  // The caller holds the Unit mutation lease. Recheck workers immediately before deletion.
  if (beforeDelete) await beforeDelete();
  await finishUnitArtifactCleanup(workspaceRoot, unitRoot, m.renderJobId);
  return { cleaned: true, codeRoot: code.codeRoot, recordPath };
}
async function finishUnitArtifactCleanup(workspaceRoot, unitRoot, renderJobId) {
  if (!/^[a-z0-9_-]+$/i.test(renderJobId) || !inside(path.join(workspaceRoot, "项目"), unitRoot)) throw new Error("清理目标无效。");
  const recordPath = path.join(unitRoot, RECORD);
  ordinaryChain(unitRoot, recordPath);
  const record = json(recordPath);
  const r = record.jobs[renderJobId];
  if (!r || r.manifest.taskMetadata.unitRoot !== unitRoot) throw new Error("清理记录归属不一致。");
  ordinaryChain(unitRoot, r.output.path);
  if (fileHash(r.output.path) !== r.output.sha256) throw new Error("正式视频校验失败，不能清理。");
  for (const e of r.codeFiles) if (fileHash(relativeFile(r.codeRoot, e.relativePath)) !== e.sha256) throw new Error("最终代码校验失败，不能清理。");
  for (const e of r.preservedInputs || r.inputCopies || []) {
    ordinaryChain(path.parse(path.resolve(e.sourcePath)).root, e.sourcePath);
    if (fileHash(e.sourcePath) !== e.sha256) throw new Error("用户原始素材校验失败，不能清理。");
  }
  const codeParent = path.join(unitRoot, "动画工程", "最终代码", renderJobId);
  if (!inside(codeParent, r.codeRoot)) throw new Error("最终代码记录越界。");
  const productionRoot = path.join(unitRoot, "制作任务");
  const cleanupRoot = path.join(productionRoot, `.待清理-${renderJobId}`);
  ordinaryChain(unitRoot, cleanupRoot, true);
  await fsp.mkdir(cleanupRoot, { recursive: true });
  const marker = path.join(cleanupRoot, "清理归属.json");
  const previousMarker = json(marker);
  if (previousMarker && previousMarker.taskInstanceId !== r.taskInstanceId) throw new Error("上一次临时清理尚未结束。");
  await writeJson(marker, { taskInstanceId: r.taskInstanceId });
  // No recursive delete is ever performed against a dynamically selected input
  // directory. Move only identity-checked jobs into this one fixed trash folder.
  for (const p of r.cleanupRoots) {
    const version = path.basename(path.dirname(p));
    if (path.basename(p) !== renderJobId || ![productionRoot, path.join(productionRoot, version)].some((parent) => key(parent) === key(path.dirname(p)))
      || (key(path.dirname(p)) !== key(productionRoot) && !/^v-[a-f0-9]{64}$/.test(version))) throw new Error("临时清理路径越界。");
    if (!ordinaryChain(unitRoot, p, true)) continue;
    const owner = json(path.join(p, "项目.json"))?.taskMetadata;
    if (owner?.unitId !== r.manifest.taskMetadata.unitId || owner?.projectId !== r.manifest.taskMetadata.projectId || owner?.renderJobId !== renderJobId) throw new Error("临时清理目录身份变化。");
    const { inspectAtomicTaskLease } = require("./atomic-task-launcher.cjs");
    const lease = await inspectAtomicTaskLease(p, { verifyProcessIdentity: true });
    if (lease.alive || lease.ownedProcessAlive) throw new Error("制作进程仍在运行，不能清理。");
    await fsp.rename(p, path.join(cleanupRoot, `${version}-${renderJobId}`));
    if (key(path.dirname(p)) !== key(productionRoot)) await fsp.rmdir(path.dirname(p)).catch((e) => { if (!["ENOTEMPTY", "ENOENT"].includes(e.code)) throw e; });
  }
  const outputRoot = path.join(unitRoot, "输出结果", renderJobId);
  const previewCacheRoot = path.join(path.dirname(path.dirname(unitRoot)), "剪辑工作台", ".cache");
  for (const cache of r.previewCaches || []) {
    if (path.basename(path.dirname(unitRoot)) !== "units"
        || !/^(?:proxy[\\/][a-f0-9]{20}\.(?:mp4|mp3)|wave[\\/][a-f0-9]{20}\.bin|thumbs[\\/][a-f0-9]{20})$/.test(path.relative(previewCacheRoot, cache))) {
      throw new Error("预览缓存清理路径越界。");
    }
    if (ordinaryChain(previewCacheRoot, cache, true)) await fsp.rename(cache, path.join(cleanupRoot, `预览-${path.basename(path.dirname(cache))}-${path.basename(cache)}`));
  }
  if (ordinaryChain(unitRoot, outputRoot, true)) for (const e of fs.readdirSync(outputRoot, { withFileTypes: true })) {
    const p = path.join(outputRoot, e.name);
    if (key(p) === key(r.output.path)) continue;
    ordinaryChain(unitRoot, p);
    await fsp.rename(p, path.join(cleanupRoot, `旧输出-${e.name}`));
  }
  if (ordinaryChain(unitRoot, codeParent, true)) for (const e of fs.readdirSync(codeParent, { withFileTypes: true })) {
    const p = path.join(codeParent, e.name);
    if (key(p) === key(r.codeRoot)) continue;
    ordinaryChain(unitRoot, p);
    await fsp.rename(p, path.join(cleanupRoot, `旧代码-${e.name}`));
  }
  if (r.cleanUnitLegacy) {
    await preserveLegacyPlanInputs(unitRoot);
    for (const name of RENDER_CACHE_DIRECTORIES) {
      const cache = path.join(unitRoot, name);
      if (ordinaryChain(unitRoot, cache, true) && fs.lstatSync(cache).isDirectory()) {
        await fsp.rename(cache, path.join(cleanupRoot, `旧单元缓存-${name}`));
      }
    }
    for (const [p, name] of [[path.join(unitRoot, "动画方案输入"), "旧方案输入"], [path.join(productionRoot, "方案输入"), "方案输入"]]) {
      if (ordinaryChain(unitRoot, p, true)) await fsp.rename(p, path.join(cleanupRoot, name));
    }
    const legacyAnimationRoot = path.join(unitRoot, "动画工程");
    ordinaryChain(unitRoot, legacyAnimationRoot);
    for (const e of fs.readdirSync(legacyAnimationRoot, { withFileTypes: true })) {
      if (e.name === "最终代码") continue;
      const p = path.join(legacyAnimationRoot, e.name);
      ordinaryChain(unitRoot, p);
      await fsp.rename(p, path.join(cleanupRoot, `旧动画工程-${e.name}`));
    }
  }
  ordinaryChain(unitRoot, cleanupRoot);
  await fsp.rm(cleanupRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  await fsp.rmdir(productionRoot).catch((e) => { if (!["ENOTEMPTY", "ENOENT"].includes(e.code)) throw e; });
  r.cleanupPending = false;
  await writeJson(recordPath, record);
  return { cleaned: true, codeRoot: r.codeRoot, recordPath };
}
async function cleanAcceptedDirectRunCaches(workspaceRoot, job, completion) {
  const directRoot = path.join(workspaceRoot, "项目", "原子技能直跑");
  const jobRoot = job.projectRoot;
  if (job.kind !== "atomic-skill-direct-run" || key(path.dirname(jobRoot)) !== key(directRoot)
    || completion?.userAcceptance?.status !== "accepted") throw new Error("直跑缓存清理归属不一致。");
  const caches = RENDER_CACHE_DIRECTORIES.map((name) => path.join(jobRoot, name)).filter(
    (p) => ordinaryChain(jobRoot, p, true) && fs.lstatSync(p).isDirectory(),
  );
  if (!caches.length) return;
  const video = completion.acceptedVideo;
  if (!video?.path || !inside(path.join(jobRoot, "输出结果"), video.path)
    || !ordinaryChain(jobRoot, video.path) || fileHash(video.path) !== video.sha256) {
    throw new Error("正式视频校验失败，暂保留直跑缓存。");
  }
  for (const cache of caches) await fsp.rm(cache, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
async function restoreArchivedUnitJob(workspaceRoot, jobRoot) {
  const job = loadArchivedUnitJob(workspaceRoot, jobRoot);
  if (!job) return false;
  const r = job.archiveRecord;
  if (r.cleanupPending) await finishUnitArtifactCleanup(workspaceRoot, r.manifest.taskMetadata.unitRoot, r.manifest.taskMetadata.renderJobId);
  ordinaryChain(r.manifest.taskMetadata.unitRoot, jobRoot, true);
  await fsp.mkdir(jobRoot, { recursive: true });
  try {
    for (const [name, text] of Object.entries(r.restoreFiles)) {
      if (!RESTORE_FILES.includes(name)) throw new Error("单元成品归档包含非法恢复路径。");
      await fsp.mkdir(path.dirname(path.join(jobRoot, name)), { recursive: true });
      await fsp.writeFile(path.join(jobRoot, name), text);
    }
    for (const e of r.codeFiles) {
      const source = relativeFile(r.codeRoot, e.relativePath);
      if (fileHash(source) !== e.sha256) throw new Error("最终代码已变化，不能恢复。");
      const target = path.join(jobRoot, ...e.relativePath.split("/"));
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.copyFile(source, target);
    }
    for (const e of r.inputCopies) {
      const target = path.resolve(jobRoot, ...e.relativePath.split("/"));
      if (!inside(jobRoot, target)) throw new Error("输入恢复路径越界。");
      ordinaryChain(path.parse(path.resolve(e.sourcePath)).root, e.sourcePath);
      if (fileHash(e.sourcePath) !== e.sha256) throw new Error("用户素材已变化，不能恢复原版任务。");
      await fsp.mkdir(path.dirname(target), { recursive: true }); await fsp.copyFile(e.sourcePath, target);
    }
    for (const name of ["输出结果", "工程", "素材", "逐帧验收"]) await fsp.mkdir(path.join(jobRoot, name), { recursive: true });
    // Keep the accepted candidate available to the existing revision protocol.
    const oldPath = r.completion.acceptedVideo.path;
    if (!inside(path.join(jobRoot, "输出结果"), oldPath)) throw new Error("候选视频恢复路径越界。");
    await fsp.mkdir(path.dirname(oldPath), { recursive: true }); await fsp.copyFile(r.output.path, oldPath);
    return true;
  } catch (error) {
    ordinaryChain(r.manifest.taskMetadata.unitRoot, jobRoot);
    await fsp.rm(jobRoot, { recursive: true, force: true }); throw error;
  }
}
module.exports = { CODE_MANIFEST, RECORD, finalCodeFiles, prepareUnitFinalCode, finalizeUnitArtifacts, cleanAcceptedDirectRunCaches,
  loadArchivedUnitJob, archivedUnitSnapshot, restoreArchivedUnitJob, finishUnitArtifactCleanup };
