const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const SKILL_ROOT_RELATIVE = Object.freeze(["视频渲染实验室", "原子化技能"]);
const RELOCATED_SKILL_IDENTITIES = Object.freeze({
  "独立原子化技能/3D空间像素风动画演示": "知识科普/3D空间像素风动画演示",
});
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const SCRIPT_EXTENSIONS = new Set([".mjs", ".cjs", ".js", ".py"]);
const SKILL_DISCOVERY_SKIP = new Set([
  ".git",
  ".hyperframes",
  "node_modules",
  "实验文件夹",
  "失败调用记录",
  "失败案例与调优记录",
  "逐帧验收",
  "复现代码",
  "参考视频",
]);

// This is deliberately an exact allow-list, not a heuristic search. The nine sources were
// inspected in August 2026. Runtime catalog discovery never copies them; only the explicit
// migration command may do that.
const AUDITED_REFERENCE_MIGRATIONS = Object.freeze([
  Object.freeze({
    skillRelativePath: "名词解释/多个名词讲解/地窖开口逐级放大名词讲解",
    sourceRelativePath: "参考视频_不同品牌游戏手柄_地窖开口逐级放大名词讲解.mp4",
    destinationFile: "不同品牌游戏手柄_地窖开口逐级放大名词讲解_参考.mp4",
    sourceType: "declared-reference",
    approval: "declared-reference",
    approvalLabel: "既有声明参考，迁入标准目录",
  }),
  Object.freeze({
    skillRelativePath: "名词解释/多个名词讲解/名词深度拆解/名词深度拆解四",
    sourceRelativePath: "实验文件夹/阴影鲜亮色优化实验/HyperFrames-阴影鲜亮实验/renders/红薯商业种苗_阴影贴合最终版.mp4",
    destinationFile: "名词深度拆解四_红薯商业种苗_原创预览.mp4",
    sourceType: "validated-experiment",
    approval: "validated-internal-output",
    approvalLabel: "内部原创最终版，用于技能效果预览",
  }),
  Object.freeze({
    skillRelativePath: "名词解释/多个名词讲解/深度推导原子化技能",
    sourceRelativePath: "参考视频_居里夫人多名词深度推导.mp4",
    destinationFile: "居里夫人多名词深度推导_参考.mp4",
    sourceType: "declared-reference",
    approval: "declared-reference",
    approvalLabel: "既有声明参考，迁入标准目录",
  }),
  Object.freeze({
    skillRelativePath: "小原子技能/动词形容词具象化",
    sourceRelativePath: "实验文件夹/实验01_夯爆了/渲染结果/动词形容词具象化_夯爆了.mp4",
    destinationFile: "动词形容词具象化_夯爆了_原创预览.mp4",
    sourceType: "validated-experiment",
    approval: "accepted-experiment",
    approvalLabel: "实验验收已通过，作为其中一种效果预览",
  }),
  Object.freeze({
    skillRelativePath: "小原子技能/手机模型",
    sourceRelativePath: "实验文件夹/实验01_支付页面与硬件拆解/渲染结果/支付页面与硬件拆解.mp4",
    destinationFile: "手机模型_支付页面与硬件拆解_本地预览.mp4",
    sourceType: "validated-experiment",
    approval: "local-pass-pending-user",
    approvalLabel: "本地技术验收通过，仍待用户确认正式参考身份",
  }),
  Object.freeze({
    skillRelativePath: "展示文字报表/数据展示效果/柱状图数据图/动态数据实时排行柱状图",
    sourceRelativePath: "实验文件夹/实验01_高考各省动态实时排行/渲染结果/高考各省动态实时排行柱状图_零值先快后慢强斜向连续版_时钟修正.mp4",
    destinationFile: "动态数据实时排行柱状图_当前接受版_参考.mp4",
    sourceType: "validated-experiment",
    approval: "current-accepted",
    approvalLabel: "验收报告当前接受版本",
  }),
  Object.freeze({
    skillRelativePath: "展示文字报表/数据展示效果/柱状图数据图/固定排行点名弹出柱状图",
    sourceRelativePath: "实验文件夹/实验01_高考各省固定点名弹出/渲染结果/高考各省固定点名弹出柱状图_零值起跑固定数值强斜向版.mp4",
    destinationFile: "固定排行点名弹出柱状图_当前接受版_参考.mp4",
    sourceType: "validated-experiment",
    approval: "current-accepted",
    approvalLabel: "验收报告当前接受版本",
  }),
  Object.freeze({
    skillRelativePath: "展示真实视频和图片方法/环形展示图片或视频",
    sourceRelativePath: "实验文件夹/实验十四_七视频环形点名轮转/渲染结果/实验十四_七视频环形点名轮转.mp4",
    destinationFile: "七视频环形点名轮转_验收预览.mp4",
    sourceType: "validated-experiment",
    approval: "visual-and-technical-pass",
    approvalLabel: "视觉验收与技术验收均通过",
  }),
  Object.freeze({
    skillRelativePath: "展示真实视频和图片方法/平面展示图片或视频",
    sourceRelativePath: "实验文件夹/实验十六_七视频并列点名聚焦/渲染结果/实验十六_七视频并列点名聚焦.mp4",
    destinationFile: "七视频并列点名聚焦_验收预览.mp4",
    sourceType: "validated-experiment",
    approval: "visual-and-technical-pass",
    approvalLabel: "汇总视觉验收与技术验收均通过",
  }),
]);

function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function portablePath(value) {
  return String(value || "").split("/").join(path.sep);
}

function normalizedRelative(value) {
  return String(value || "").split(path.sep).join("/");
}

function stableSkillId(relativePath) {
  return crypto.createHash("sha256")
    .update(`atomic-skill:${normalizedRelative(relativePath).toLocaleLowerCase("zh-CN")}`, "utf8")
    .digest("hex")
    .slice(0, 24);
}

function parseFrontmatter(markdown) {
  const text = String(markdown || "");
  const match = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  const values = {};
  if (!match) return values;
  for (const line of match[1].split(/\r?\n/)) {
    const item = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/);
    if (item) values[item[1]] = item[2].trim().replace(/^['"]|['"]$/g, "");
  }
  return values;
}

function parseSkillDocument(markdown, fallbackName) {
  const text = String(markdown || "");
  const values = parseFrontmatter(text);
  const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim();
  return {
    manifestName: values.name || "",
    title: heading || fallbackName,
    description: values.description || "",
  };
}

async function walkFiles(root, options = {}) {
  const resolvedRoot = path.resolve(root);
  const maxDepth = Number.isInteger(options.maxDepth) ? options.maxDepth : 14;
  const files = [];
  const visited = new Set();

  async function visit(folder, depth) {
    if (depth > maxDepth) return;
    const realFolder = await fsp.realpath(folder).catch(() => "");
    if (!realFolder || !isInside(resolvedRoot, realFolder)) return;
    const visitKey = process.platform === "win32" ? realFolder.toLocaleLowerCase("en-US") : realFolder;
    if (visited.has(visitKey)) return;
    visited.add(visitKey);

    const entries = await fsp.readdir(realFolder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const target = path.join(realFolder, entry.name);
      if (!isInside(resolvedRoot, target) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (options.skipDirectories?.has(entry.name)) continue;
        await visit(target, depth + 1);
      } else if (entry.isFile()) {
        files.push(target);
      }
    }
  }

  await visit(resolvedRoot, 0);
  return files;
}

async function regularFile(filePath, minimumSize = 0) {
  const stat = await fsp.lstat(filePath).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size < minimumSize) return null;
  return stat;
}

async function regularDirectory(folderPath) {
  const stat = await fsp.lstat(folderPath).catch(() => null);
  return Boolean(stat?.isDirectory() && !stat.isSymbolicLink());
}

async function videoFilesIn(folderPath) {
  if (!(await regularDirectory(folderPath))) return [];
  const files = await walkFiles(folderPath, {
    skipDirectories: new Set(["node_modules", ".git"]),
    maxDepth: 4,
  });
  const result = [];
  for (const filePath of files) {
    if (!VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase())) continue;
    const stat = await regularFile(filePath, 64 * 1024);
    if (stat) result.push({ filePath, stat });
  }
  result.sort((left, right) => left.filePath.localeCompare(right.filePath, "zh-CN"));
  return result;
}

function approvalFromText(markdown) {
  const text = String(markdown || "");
  const status = String(parseFrontmatter(text).status || "");
  if (/正式参考/.test(status) || /来源性质：本工程原创/.test(text)) return "formal";
  if (/外部|临时/.test(status) || /外部临时参考/.test(text)) return "external-temporary";
  if (/待用户|等待用户/.test(status) || /待用户验收/.test(text)) return "pending-user";
  if (/已通过|当前接受|结果：通过/.test(status) || /结果：通过|已通过验收/.test(text)) return "validated";
  return "unspecified";
}

async function canonicalReferenceApproval(referenceRoot) {
  const notePath = path.join(referenceRoot, "参考说明.md");
  const markdown = await fsp.readFile(notePath, "utf8").catch(() => "");
  return approvalFromText(markdown);
}

function migrationForSkill(skillLibraryRoot, skillRoot) {
  const relative = normalizedRelative(path.relative(skillLibraryRoot, skillRoot));
  return AUDITED_REFERENCE_MIGRATIONS.find((item) => item.skillRelativePath === relative) || null;
}

function migrationForDestination(skillLibraryRoot, skillRoot, filePath) {
  const migration = migrationForSkill(skillLibraryRoot, skillRoot);
  return migration && path.basename(filePath) === migration.destinationFile ? migration : null;
}

async function declaredAlternateReferences(skillRoot) {
  const result = [];
  const rootEntries = await fsp.readdir(skillRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of rootEntries) {
    if (!entry.isFile() || !/^参考视频.*\.(?:mp4|mov|webm|m4v)$/i.test(entry.name)) continue;
    const filePath = path.join(skillRoot, entry.name);
    const stat = await regularFile(filePath, 64 * 1024);
    if (stat) result.push({ filePath, stat, source: "declared-alternate", approval: "declared-reference" });
  }
  const alternateRoot = path.join(skillRoot, "references", "reference-video");
  for (const item of await videoFilesIn(alternateRoot)) {
    result.push({ ...item, source: "declared-alternate", approval: "declared-reference" });
  }
  result.sort((left, right) => left.filePath.localeCompare(right.filePath, "zh-CN"));
  return result;
}

async function auditedFallbackReference(skillLibraryRoot, skillRoot) {
  const migration = migrationForSkill(skillLibraryRoot, skillRoot);
  if (!migration) return [];
  const source = path.resolve(skillRoot, portablePath(migration.sourceRelativePath));
  if (!isInside(skillRoot, source)) return [];
  const stat = await regularFile(source, 64 * 1024);
  if (!stat || !VIDEO_EXTENSIONS.has(path.extname(source).toLowerCase())) return [];
  return [{
    filePath: source,
    stat,
    source: "audited-fallback",
    approval: migration.approval,
    approvalLabel: migration.approvalLabel,
  }];
}

function referenceRecord(skillRoot, entry, index) {
  const relativePath = normalizedRelative(path.relative(skillRoot, entry.filePath));
  return {
    id: crypto.createHash("sha256").update(`reference:${relativePath}`, "utf8").digest("hex").slice(0, 20),
    name: path.basename(entry.filePath),
    relativePath,
    path: entry.filePath,
    url: pathToFileURL(entry.filePath).href,
    size: entry.stat.size,
    source: entry.source || "canonical-reference",
    approval: entry.approval || "unspecified",
    approvalLabel: entry.approvalLabel || "",
    muted: true,
    playable: true,
    default: index === 0,
  };
}

async function discoverReferenceVideos(skillLibraryRoot, skillRoot) {
  const referenceRoot = path.join(skillRoot, "参考视频");
  const canonicalFiles = await videoFilesIn(referenceRoot);
  if (canonicalFiles.length) {
    const defaultApproval = await canonicalReferenceApproval(referenceRoot);
    return canonicalFiles.map((entry, index) => {
      const migration = migrationForDestination(skillLibraryRoot, skillRoot, entry.filePath);
      return referenceRecord(skillRoot, {
        ...entry,
        source: migration ? "synced-canonical" : "canonical-reference",
        approval: migration?.approval || defaultApproval,
        approvalLabel: migration?.approvalLabel || "",
      }, index);
    });
  }

  const alternates = await declaredAlternateReferences(skillRoot);
  if (alternates.length) return alternates.map((entry, index) => referenceRecord(skillRoot, entry, index));
  const fallback = await auditedFallbackReference(skillLibraryRoot, skillRoot);
  return fallback.map((entry, index) => referenceRecord(skillRoot, entry, index));
}

async function applySkillVariants(skills, variantManifests) {
  const skillsByRoot = new Map(skills.map((skill) => [skill.root, skill]));
  return (await Promise.all(skills.map(async (skill) => {
    const manifest = variantManifests.get(skill.root);
    if (!manifest) return skill;
    const baseName = manifest["variant-of"];
    if (!baseName || baseName !== path.basename(baseName) || baseName === "." || baseName === "..") return null;
    const base = skillsByRoot.get(path.join(path.dirname(skill.root), baseName));
    if (!base || variantManifests.has(base.root)) return null;
    const reference = base.referenceVideos.find((video) => video.name === manifest["variant-video"]);
    const plan = manifest["variant-plan"] || "";
    if (!/^实验文件夹\/[^/\\]+\/[^/\\]+\.json$/u.test(plan)) return null;
    const planPath = path.join(base.root, portablePath(plan));
    const realPlanPath = await fsp.realpath(planPath).catch(() => "");
    if (!reference || !isInside(path.join(base.root, "实验文件夹"), planPath)
        || !realPlanPath || path.relative(planPath, realPlanPath) || !await regularFile(planPath)) return null;

    base.selectableAsPrimary = false;
    return {
      ...skill,
      sharedSkill: { id: base.id, root: base.root, planPath },
      executionMode: base.executionMode,
      executionLabel: base.executionLabel,
      hasHyperframes: base.hasHyperframes,
      hasPackage: base.hasPackage,
      hyperframesRoot: base.hyperframesRoot,
      availableScripts: base.availableScripts,
      entryScripts: base.entryScripts,
      entryScriptRelativePaths: base.entryScriptRelativePaths.map((entry) => `基础技能/${entry}`),
      referenceVideos: [{ ...reference, default: true }],
      referenceCount: 1,
      referenceVideoPath: reference.path,
      referenceVideoUrl: reference.url,
      referenceVideoSize: reference.size,
      referenceVideoPlayable: reference.playable,
      referenceSourcePath: reference.path,
      referenceStatus: "ready",
    };
  }))).filter(Boolean);
}

async function discoverScripts(skillRoot, markdown) {
  const scriptsRoot = path.join(skillRoot, "scripts");
  if (!(await regularDirectory(scriptsRoot))) return { availableScripts: [], entryScripts: [] };
  const files = (await walkFiles(scriptsRoot, {
    skipDirectories: new Set(["node_modules", ".git"]),
    maxDepth: 4,
  })).filter((filePath) => SCRIPT_EXTENSIONS.has(path.extname(filePath).toLowerCase()));
  files.sort((left, right) => left.localeCompare(right, "zh-CN"));

  const normalizedMarkdown = normalizedRelative(markdown);
  let entryScripts = files.filter((filePath) => {
    const relative = normalizedRelative(path.relative(skillRoot, filePath));
    return normalizedMarkdown.includes(relative);
  });
  if (!entryScripts.length) {
    entryScripts = files.filter((filePath) => /(?:produce|render|create|创建|生成|run)/i.test(path.basename(filePath))
      && !/(?:prepare|split|verify|check|validate)/i.test(path.basename(filePath)));
  }
  return { availableScripts: files, entryScripts };
}

function executionDetails({ hasHyperframes, hasPackage, availableScripts, entryScripts }) {
  let mode = "legacy-guided";
  if (entryScripts.length) mode = "direct-script";
  else if (hasPackage) mode = "guided-template";
  return {
    mode,
    label: mode === "direct-script" ? "整技能直跑"
      : mode === "guided-template" ? "Codex 引导复刻"
        : "旧技能引导",
    hasHyperframes,
    hasPackage,
    availableScripts,
    entryScripts,
  };
}

async function discoverAtomicSkills(workspaceRoot) {
  const skillLibraryRoot = path.join(path.resolve(workspaceRoot), ...SKILL_ROOT_RELATIVE);
  if (!(await regularDirectory(skillLibraryRoot))) throw new Error(`找不到原子技能库：${skillLibraryRoot}`);

  // Read-only by contract. This function deliberately has no mkdir/copy/write call.
  const files = await walkFiles(skillLibraryRoot, {
    skipDirectories: SKILL_DISCOVERY_SKIP,
    maxDepth: 12,
  });
  const skillFiles = files.filter((filePath) => path.basename(filePath).toLowerCase() === "skill.md");
  const discovered = [];
  const variantManifests = new Map();

  for (const skillFile of skillFiles) {
    const root = path.dirname(skillFile);
    const relativePath = path.relative(skillLibraryRoot, root);
    const identityPath = RELOCATED_SKILL_IDENTITIES[normalizedRelative(relativePath)] || relativePath;
    const markdown = await fsp.readFile(skillFile, "utf8").catch(() => "");
    const frontmatter = parseFrontmatter(markdown);
    if (frontmatter["variant-of"]) variantManifests.set(root, frontmatter);
    const parsed = parseSkillDocument(markdown, path.basename(root));
    let skillMeta = null;
    try {
      const metaRaw = await fsp.readFile(path.join(root, "技能元数据.json"), "utf8");
      skillMeta = JSON.parse(metaRaw);
    } catch {}
    const topCat = relativePath.split(path.sep)[0] || "";
    const isProjectTail = Boolean(
      skillMeta?.role === "atomic-outro-credits-engine"
      || skillMeta?.scope === "project-tail"
      || topCat === "片尾动画"
    );
    const hyperframesRoot = path.join(root, "复现代码", "HyperFrames");
    const hasHyperframes = await regularDirectory(hyperframesRoot);
    const hasPackage = Boolean(await regularFile(path.join(hyperframesRoot, "package.json")));
    const { availableScripts, entryScripts } = await discoverScripts(root, markdown);
    const execution = executionDetails({ hasHyperframes, hasPackage, availableScripts, entryScripts });
    const referenceVideos = await discoverReferenceVideos(skillLibraryRoot, root);
    const firstReference = referenceVideos[0] || null;
    const coverRelative = String(skillMeta?.coverImage || "");
    const coverPath = path.resolve(root, coverRelative);
    const coverReal = coverRelative ? await fsp.realpath(coverPath).catch(() => "") : "";
    const coverUrl = coverReal && isInside(root, coverReal) && await regularFile(coverReal)
      ? pathToFileURL(coverReal).href : "";

    discovered.push({
      id: stableSkillId(identityPath),
      legacyId: Buffer.from(portablePath(identityPath), "utf8").toString("base64url"),
      title: parsed.title,
      manifestName: parsed.manifestName,
      description: parsed.description,
      category: relativePath.split(path.sep).slice(0, -1).join(" / "),
      breadcrumbs: relativePath.split(path.sep),
      relativePath,
      root,
      skillFile,
      hyperframesRoot: hasHyperframes ? hyperframesRoot : "",
      executionMode: execution.mode,
      executionLabel: execution.label,
      hasHyperframes,
      hasPackage,
      availableScripts,
      entryScripts,
      entryScriptRelativePaths: entryScripts.map((filePath) => normalizedRelative(path.relative(root, filePath))),
      referenceVideos,
      coverUrl,
      referenceCount: referenceVideos.length,
      referenceVideoPath: firstReference?.path || "",
      referenceVideoUrl: firstReference?.url || "",
      referenceVideoSize: firstReference?.size || 0,
      referenceVideoMuted: true,
      referenceVideoPlayable: Boolean(firstReference?.playable),
      referenceCopied: false,
      referenceSourcePath: firstReference?.path || "",
      referenceStatus: firstReference ? "ready" : "missing",
      role: String(skillMeta?.role || ""),
      scope: isProjectTail ? "project-tail" : "unit",
      isProjectTail,
    });
  }

  const skills = await applySkillVariants(discovered, variantManifests);
  skills.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "zh-CN"));
  const canonicalReferenceCount = skills.filter((skill) => skill.referenceVideos
    .some((video) => ["canonical-reference", "synced-canonical"].includes(video.source))).length;
  return {
    root: skillLibraryRoot,
    readOnly: true,
    count: skills.length,
    readyReferenceCount: skills.filter((skill) => skill.referenceCount > 0).length,
    missingReferenceCount: skills.filter((skill) => skill.referenceCount === 0).length,
    canonicalReferenceCount,
    missingCanonicalReferenceCount: skills.length - canonicalReferenceCount,
    copiedReferenceCount: 0,
    skills,
  };
}

async function resolveAtomicSkill(workspaceRoot, skillId) {
  const catalog = await discoverAtomicSkills(workspaceRoot);
  const requested = String(skillId || "");
  const skill = catalog.skills.find((entry) => entry.id === requested || entry.legacyId === requested);
  if (!skill) throw new Error("找不到用户选择的原子技能。");
  if (!isInside(catalog.root, skill.root)) throw new Error("原子技能目录越出技能库。");
  return { catalog, skill };
}

// Deprecated compatibility helper. Despite its historical name, it is intentionally read-only.
async function ensureReferenceVideo(skill, skillLibraryRoot = path.dirname(skill.root)) {
  const references = skill.sharedSkill ? skill.referenceVideos : await discoverReferenceVideos(skillLibraryRoot, skill.root);
  const first = references[0] || null;
  return { path: first?.path || "", copied: false, source: first?.path || "", references };
}

// Deprecated compatibility helper. It returns only the exact audited source and never walks for
// the newest MP4, so assets and failed/history videos can never be selected accidentally.
async function selectReferenceCandidate(skillRoot, skillLibraryRoot) {
  const resolvedLibraryRoot = skillLibraryRoot || path.resolve(skillRoot, "..");
  const entries = await auditedFallbackReference(resolvedLibraryRoot, skillRoot);
  if (!entries.length) return null;
  return { filePath: entries[0].filePath, stat: entries[0].stat, score: 1000, audited: true };
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => reject(new Error(`${command} 启动失败：${error.message}`)));
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${command} 退出码 ${code}：${stderr.trim() || stdout.trim()}`));
    });
  });
}

async function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex").toUpperCase()));
  });
}

async function validateVideoFile(filePath, tools = {}) {
  const stat = await regularFile(filePath, 64 * 1024);
  if (!stat) throw new Error(`参考候选不是合格文件：${filePath}`);
  const ffprobe = tools.ffprobe || "ffprobe";
  const ffmpeg = tools.ffmpeg || "ffmpeg";
  const probe = await runProcess(ffprobe, [
    "-v", "error",
    "-show_entries", "format=duration",
    "-show_entries", "stream=index,codec_type,codec_name,width,height,r_frame_rate",
    "-of", "json",
    filePath,
  ]);
  let metadata;
  try {
    metadata = JSON.parse(probe.stdout);
  } catch (error) {
    throw new Error(`ffprobe 返回无法解析：${filePath}；${error.message}`);
  }
  const streams = Array.isArray(metadata.streams) ? metadata.streams : [];
  const videoStreams = streams.filter((stream) => stream.codec_type === "video");
  const audioStreams = streams.filter((stream) => stream.codec_type === "audio");
  const duration = Number(metadata.format?.duration || 0);
  const video = videoStreams[0] || {};
  if (videoStreams.length !== 1 || video.codec_name !== "h264" || Number(video.width) <= 0
    || Number(video.height) <= 0 || duration <= 0) {
    throw new Error(`参考候选媒体结构不合格：${filePath}`);
  }
  if (audioStreams.length !== 0) throw new Error(`迁移候选必须是无音轨原创预览：${filePath}`);
  await runProcess(ffmpeg, ["-v", "error", "-i", filePath, "-f", "null", "-"]);
  return {
    codec: video.codec_name,
    width: Number(video.width),
    height: Number(video.height),
    frameRate: String(video.r_frame_rate || ""),
    duration,
    videoStreams: videoStreams.length,
    audioStreams: audioStreams.length,
    size: stat.size,
  };
}

function auditedMigrationPaths(workspaceRoot, migration) {
  const skillLibraryRoot = path.join(path.resolve(workspaceRoot), ...SKILL_ROOT_RELATIVE);
  const skillRoot = path.resolve(skillLibraryRoot, portablePath(migration.skillRelativePath));
  const sourcePath = path.resolve(skillRoot, portablePath(migration.sourceRelativePath));
  const referenceRoot = path.resolve(skillRoot, "参考视频");
  const destinationPath = path.resolve(referenceRoot, migration.destinationFile);
  if (!isInside(skillLibraryRoot, skillRoot) || !isInside(skillRoot, sourcePath)
    || !isInside(skillRoot, referenceRoot) || !isInside(referenceRoot, destinationPath)) {
    throw new Error(`迁移路径越界：${migration.skillRelativePath}`);
  }
  return { skillLibraryRoot, skillRoot, sourcePath, referenceRoot, destinationPath };
}

async function planAuditedReferenceMigrations(workspaceRoot) {
  const result = [];
  for (const migration of AUDITED_REFERENCE_MIGRATIONS) {
    const paths = auditedMigrationPaths(workspaceRoot, migration);
    result.push({
      ...migration,
      ...paths,
      sourceExists: Boolean(await regularFile(paths.sourcePath, 64 * 1024)),
      destinationExists: Boolean(await regularFile(paths.destinationPath, 64 * 1024)),
    });
  }
  return result;
}

function migrationNote(migration, paths, media, sourceHash, migratedAt) {
  return [
    "---",
    "title: 工作台参考视频迁移说明",
    `status: ${migration.approvalLabel}`,
    `updated: ${migratedAt.slice(0, 10)}`,
    "scope: 仅登记桌面工作台可播放预览副本的来源与验收状态",
    "---",
    "",
    "# 工作台参考视频迁移说明",
    "",
    `- 技能：\`${migration.skillRelativePath}\``,
    `- 预览来源类型：\`${migration.sourceType}\``,
    `- 验收状态：${migration.approvalLabel}`,
    `- 原始文件：\`${paths.sourcePath}\``,
    `- 标准参考副本：\`${paths.destinationPath}\``,
    `- 迁移时间：\`${migratedAt}\``,
    `- SHA-256：\`${sourceHash}\``,
    `- 媒体：H.264，${media.width}×${media.height}，${media.frameRate}，${media.duration.toFixed(3)} 秒，1 个视频流，0 个音频流`,
    "- 验证：复制前已执行 ffprobe 与完整 ffmpeg 解码；复制后 SHA-256 与来源一致。",
    "",
    "此文件只说明工作台预览副本。若状态写着待用户确认，它不自动升级成正式参考案例。",
    "运行时技能发现器只读；只有显式迁移脚本会建立这个副本。",
    "",
  ].join("\n");
}

async function writeAtomicFile(destination, content) {
  const temporary = `${destination}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  try {
    await fsp.writeFile(temporary, content, "utf8");
    await fsp.rename(temporary, destination);
  } catch (error) {
    await fsp.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function syncAuditedReferenceVideos(workspaceRoot, options = {}) {
  if (options.apply !== true) {
    return { applied: false, plan: await planAuditedReferenceMigrations(workspaceRoot) };
  }

  const preflight = [];
  for (const migration of AUDITED_REFERENCE_MIGRATIONS) {
    const paths = auditedMigrationPaths(workspaceRoot, migration);
    if (!(await regularDirectory(paths.skillRoot))) throw new Error(`找不到已审计技能目录：${paths.skillRoot}`);
    const skillFile = path.join(paths.skillRoot, "SKILL.md");
    if (!(await regularFile(skillFile))) throw new Error(`已审计目录缺少 SKILL.md：${paths.skillRoot}`);
    const media = await validateVideoFile(paths.sourcePath, options.tools || {});
    const sourceHash = await hashFile(paths.sourcePath);
    const destinationStat = await regularFile(paths.destinationPath, 1);
    const destinationHash = destinationStat ? await hashFile(paths.destinationPath) : "";
    if (destinationHash && destinationHash !== sourceHash) {
      throw new Error(`目标已存在且内容不同，拒绝覆盖：${paths.destinationPath}`);
    }
    preflight.push({ migration, paths, media, sourceHash, destinationHash });
  }

  const migratedAt = new Date().toISOString();
  const items = [];
  for (const item of preflight) {
    const { migration, paths, media, sourceHash } = item;
    await fsp.mkdir(paths.referenceRoot, { recursive: true });
    const referenceStat = await fsp.lstat(paths.referenceRoot);
    if (!referenceStat.isDirectory() || referenceStat.isSymbolicLink()) {
      throw new Error(`参考视频目录无效：${paths.referenceRoot}`);
    }
    let copied = false;
    if (!item.destinationHash) {
      const temporary = `${paths.destinationPath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
      try {
        await fsp.copyFile(paths.sourcePath, temporary, fs.constants.COPYFILE_EXCL);
        const temporaryHash = await hashFile(temporary);
        if (temporaryHash !== sourceHash) throw new Error(`临时副本哈希不一致：${temporary}`);
        await fsp.rename(temporary, paths.destinationPath);
        copied = true;
      } catch (error) {
        await fsp.rm(temporary, { force: true }).catch(() => {});
        throw error;
      }
    }
    const destinationHash = await hashFile(paths.destinationPath);
    if (destinationHash !== sourceHash) throw new Error(`复制后 SHA-256 不一致：${paths.destinationPath}`);
    const notePath = path.join(paths.referenceRoot, "工作台预览来源说明.md");
    await writeAtomicFile(notePath, migrationNote(migration, paths, media, sourceHash, migratedAt));
    items.push({
      skillRelativePath: migration.skillRelativePath,
      sourcePath: paths.sourcePath,
      destinationPath: paths.destinationPath,
      notePath,
      approval: migration.approval,
      approvalLabel: migration.approvalLabel,
      copied,
      unchanged: !copied,
      sha256: sourceHash,
      media,
    });
  }

  const catalog = await discoverAtomicSkills(workspaceRoot);
  return {
    applied: true,
    migratedAt,
    copiedCount: items.filter((item) => item.copied).length,
    unchangedCount: items.filter((item) => item.unchanged).length,
    items,
    catalogSummary: {
      count: catalog.count,
      readyReferenceCount: catalog.readyReferenceCount,
      canonicalReferenceCount: catalog.canonicalReferenceCount,
      missingCanonicalReferenceCount: catalog.missingCanonicalReferenceCount,
    },
  };
}

module.exports = {
  AUDITED_REFERENCE_MIGRATIONS,
  SKILL_ROOT_RELATIVE,
  discoverAtomicSkills,
  ensureReferenceVideo,
  hashFile,
  planAuditedReferenceMigrations,
  resolveAtomicSkill,
  selectReferenceCandidate,
  syncAuditedReferenceVideos,
  validateVideoFile,
};
