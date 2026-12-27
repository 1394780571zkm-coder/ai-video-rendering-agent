import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = process.env.COVER_PROJECT_ROOT
  ? path.resolve(process.env.COVER_PROJECT_ROOT)
  : path.resolve(__dirname, "..", "..");

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
const SKILL_DESCRIPTION_DOC_NAME = "原子化技能说明.md";
const STYLE_INDEX_DOC_NAME = "案例索引.md";
const REQUIRED_SKILL_DOC_NAMES = [
  STYLE_INDEX_DOC_NAME,
  "背景图片生成AI提示词.md",
  "标题文字的特点.md",
  SKILL_DESCRIPTION_DOC_NAME
];
const SKILL_FILE_NAMES = [SKILL_DESCRIPTION_DOC_NAME, "SKILL.md", "skill.md", "Skill.md", "skill.txt", "技能.md"];
const EXCLUDED_DIRS = new Set([".git", ".obsidian", ".codex", ".agents", "cover-harness", "learn-claude-code-main", "easy-agent-main"]);
const FIRST_PASS_SYSTEM_DOCUMENT_NAMES = new Set([
  "封面智能体通用规则_案例增强完整版.md",
  "项目规则.md"
]);
const SCRIPT_DECONSTRUCTION_DOC_NAME = "口播文稿拆解.md";

function exists(target) {
  try {
    fs.accessSync(target);
    return true;
  } catch {
    return false;
  }
}

function readText(filePath, maxChars = 1000) {
  try {
    return fs.readFileSync(filePath, "utf8").replace(/\s+/g, " ").trim().slice(0, maxChars);
  } catch {
    return "";
  }
}

function readFullText(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function statSize(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function isAtomicSkillDirectoryName(name) {
  return name.replace(/[。．.\s]+$/g, "").endsWith("原子化技能");
}

function walkDirs(root, limit = 3000) {
  const dirs = [];
  const stack = [root];

  while (stack.length && dirs.length < limit) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || EXCLUDED_DIRS.has(entry.name)) continue;
      const fullPath = path.join(current, entry.name);
      dirs.push(fullPath);
      stack.push(fullPath);
    }
  }

  return dirs;
}

function walkFiles(dir, limit = 5000) {
  const files = [];
  const stack = [dir];

  while (stack.length && files.length < limit) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(fullPath);
      if (entry.isFile()) files.push(fullPath);
    }
  }

  return files;
}

function pathParts(filePath) {
  return filePath.split(path.sep);
}

function isImageFile(filePath) {
  return IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function isReferenceImage(filePath) {
  const parts = pathParts(filePath);
  return parts.includes("参考图") && !parts.includes("实验文件夹");
}

function isExperimentImage(filePath) {
  return pathParts(filePath).includes("实验文件夹");
}

function documentRecord(filePath, role, { includeContent = false, previewChars = 700 } = {}) {
  return {
    name: path.basename(filePath),
    path: filePath,
    role,
    size: statSize(filePath),
    preview: readText(filePath, previewChars),
    ...(includeContent ? { content: readFullText(filePath) } : {})
  };
}

function compactText(text, maxChars = 1000) {
  return text.replace(/\s+/g, " ").trim().slice(0, maxChars);
}

function extractMarkdownSection(content, heading) {
  const pattern = new RegExp(`(^|\\n)## ${heading.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}\\s*\\n`, "m");
  const match = content.match(pattern);
  if (!match || match.index == null) return "";

  const start = match.index + match[0].length;
  const rest = content.slice(start);
  if (heading.startsWith("第一部分")) {
    const secondPart = rest.search(/\n##\s+第二部分：后续使用方法，第1轮不发送\s*/);
    return (secondPart === -1 ? rest : rest.slice(0, secondPart)).trim();
  }
  const nextHeading = rest.search(/\n##\s+/);
  return (nextHeading === -1 ? rest : rest.slice(0, nextHeading)).trim();
}

function firstPassSkillDocumentRecord(filePath, { includeContent = false } = {}) {
  const fullContent = readFullText(filePath);
  const judgmentContent =
    extractMarkdownSection(fullContent, "第一部分：第1轮技能选择判断，只发送这一段") ||
    extractMarkdownSection(fullContent, "第一轮判断摘要") ||
    fullContent;
  return {
    name: path.basename(filePath),
    path: filePath,
    role: "first_pass_judgment_summary",
    sourceRole: "skill_entrypoint",
    fullSize: statSize(filePath),
    judgmentSize: Buffer.byteLength(judgmentContent, "utf8"),
    preview: compactText(judgmentContent, 1000),
    ...(includeContent ? { content: judgmentContent } : {})
  };
}

export function findSystemPromptDocuments({ includeContent = false } = {}) {
  let entries = [];
  try {
    entries = fs.readdirSync(PROJECT_ROOT, { withFileTypes: true });
  } catch {
    return [];
  }

  return entries
    .filter((entry) => entry.isFile() && FIRST_PASS_SYSTEM_DOCUMENT_NAMES.has(entry.name))
    .map((entry) => documentRecord(path.join(PROJECT_ROOT, entry.name), "system_prompt_document", { includeContent, previewChars: 500 }))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

export function findScriptDeconstructionDocument({ includeContent = true } = {}) {
  const filePath = path.join(PROJECT_ROOT, SCRIPT_DECONSTRUCTION_DOC_NAME);
  return exists(filePath)
    ? documentRecord(filePath, "script_deconstruction_rule_document", {
        includeContent,
        previewChars: 1200
      })
    : null;
}

function findSkillFile(skillDir) {
  for (const name of SKILL_FILE_NAMES) {
    const candidate = path.join(skillDir, name);
    if (exists(candidate)) return candidate;
  }

  let entries = [];
  try {
    entries = fs.readdirSync(skillDir, { withFileTypes: true });
  } catch {
    return null;
  }

  const directMd = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
    .map((entry) => path.join(skillDir, entry.name));

  return directMd[0] || null;
}

export function findSkillRequiredDocuments(skillDir, { includeContent = false } = {}) {
  return REQUIRED_SKILL_DOC_NAMES.map((name) => {
    const filePath = path.join(skillDir, name);
    if (!exists(filePath)) {
      return {
        name,
        path: filePath,
        exists: false,
        role: "required_atomic_skill_document",
        preview: ""
      };
    }

    return {
      exists: true,
      ...documentRecord(filePath, name === SKILL_DESCRIPTION_DOC_NAME ? "skill_entrypoint" : "skill_context", {
        includeContent,
        previewChars: 600
      })
    };
  });
}

export function findSkillRootMarkdownDocuments(skillDir, { includeContent = false, exclude = [] } = {}) {
  let entries = [];
  try {
    entries = fs.readdirSync(skillDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const excluded = new Set(exclude);
  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md") && !excluded.has(entry.name))
    .map((entry) => {
      const filePath = path.join(skillDir, entry.name);
      const isSkillDescription = entry.name === SKILL_DESCRIPTION_DOC_NAME;
      const isStyleIndex = entry.name === STYLE_INDEX_DOC_NAME;
      const role = isSkillDescription ? "skill_entrypoint" : isStyleIndex ? "style_index" : "skill_root_rule";
      return documentRecord(filePath, role, { includeContent, previewChars: 700 });
    })
    .sort((a, b) => {
      if (a.name === SKILL_DESCRIPTION_DOC_NAME) return -1;
      if (b.name === SKILL_DESCRIPTION_DOC_NAME) return 1;
      if (a.name === STYLE_INDEX_DOC_NAME) return -1;
      if (b.name === STYLE_INDEX_DOC_NAME) return 1;
      return a.name.localeCompare(b.name, "zh-Hans-CN");
    });
}

function findMarkdownDocumentsInFolder(folder, { includeContent = false } = {}) {
  let entries = [];
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }

  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
    .map((entry) => documentRecord(path.join(folder, entry.name), "reference_style_document", { includeContent, previewChars: 500 }))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

function runtimeStyleDocuments(folder, { includeContent = false } = {}) {
  const documents = findMarkdownDocumentsInFolder(folder, { includeContent })
    .filter((doc) => !/版权|替换记录|更新记录|迁移记录/.test(doc.name));
  const generalizationTemplate = documents.find((doc) => doc.name === "泛化模板.md");
  const evidencePriority = (name) => {
    if (/生成提示词|复刻版/.test(name)) return 0;
    if (/参考图复现规则|规则文档|提示词规则/.test(name)) return 1;
    if (/反推思路|背景图片生成AI提示词|两个版本提示词/.test(name)) return 2;
    return 3;
  };
  const evidence = documents
    .filter((doc) => doc.name !== "泛化模板.md")
    .sort((a, b) => evidencePriority(a.name) - evidencePriority(b.name))[0];
  const rulePriority = (name) => {
    if (/提示词规则|规则文档|参考图复现规则/.test(name)) return 0;
    if (/反推思路|背景图片生成AI提示词|两个版本提示词/.test(name)) return 1;
    return 2;
  };
  const styleRuleDocument = documents
    .filter((doc) => doc.name !== "泛化模板.md" && doc.path !== evidence?.path)
    .filter((doc) => /提示词规则|规则文档|参考图复现规则|反推思路|背景图片生成AI提示词|两个版本提示词/.test(doc.name))
    .sort((a, b) => rulePriority(a.name) - rulePriority(b.name))[0];
  // A small number of person-focused styles include a dedicated realism guide.
  // It is a style-local writing guide, so keep it with this selected leaf only.
  const specialPersonGuide = documents.find((doc) => /真实人物情绪/.test(doc.name));
  return [generalizationTemplate, evidence, styleRuleDocument, specialPersonGuide].filter(Boolean);
}

function runtimeStyleDocumentsWithSkillFallback(referenceFolder, skillDir, { includeContent = false } = {}) {
  const documents = runtimeStyleDocuments(referenceFolder, { includeContent });
  const hasTemplate = documents.some((doc) => doc.name === "泛化模板.md");
  const hasEvidence = documents.some((doc) => doc.name !== "泛化模板.md");
  if (!hasTemplate || hasEvidence || path.resolve(referenceFolder) === path.resolve(skillDir)) return documents;

  const skillEvidence = runtimeStyleDocuments(skillDir, { includeContent })
    .find((doc) => doc.name !== "泛化模板.md");
  return skillEvidence ? [...documents, skillEvidence] : documents;
}

function findReferenceStyleNames(skillDir) {
  return findReferenceStyles(skillDir).map((style) => style.name);
}

function collectExperimentCaseDirs(skillDir) {
  const experimentRoot = path.join(skillDir, "实验文件夹");
  if (!exists(experimentRoot)) return [];

  const dirs = walkDirs(experimentRoot);
  dirs.unshift(experimentRoot);

  return dirs
    .filter((dir) => {
      const files = walkFiles(dir, 80);
      return files.some((file) => isImageFile(file) || path.extname(file).toLowerCase() === ".md");
    })
    .filter((dir) => dir !== experimentRoot)
    .sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
}

function readExperimentEvidence(caseDir, referenceStyleNames) {
  const mdFiles = walkFiles(caseDir, 120).filter((file) => path.extname(file).toLowerCase() === ".md");
  const combined = mdFiles
    .map((file) => ({
      file,
      text: readFullText(file)
    }))
    .filter((item) => item.text.trim());

  const matches = [];
  for (const styleName of referenceStyleNames) {
    const lowerStyle = styleName.toLowerCase();
    const evidenceDocs = [];
    let score = 0;

    for (const item of combined) {
      const lowerText = item.text.toLowerCase();
      const styleIndex = lowerText.indexOf(lowerStyle);
      if (styleIndex === -1) continue;

      const before = lowerText.slice(Math.max(0, styleIndex - 80), styleIndex);
      const after = lowerText.slice(styleIndex, styleIndex + lowerStyle.length + 120);
      const isReferenceContext = /参考|主参考|辅助参考|风格|案例|选择/.test(before + after);
      score += isReferenceContext ? 4 : 1;
      evidenceDocs.push({
        name: path.basename(item.file),
        path: item.file,
        evidence: item.text
          .slice(Math.max(0, styleIndex - 80), Math.min(item.text.length, styleIndex + styleName.length + 140))
          .replace(/\s+/g, " ")
          .trim()
      });
    }

    if (score > 0) {
      matches.push({
        referenceStyleName: styleName,
        confidence: score >= 4 ? "explicit" : "weak_text_match",
        score,
        evidenceDocuments: evidenceDocs
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score);
}

export function buildExperimentStyleMappings(skillDir) {
  const referenceStyleNames = findReferenceStyleNames(skillDir);
  const caseDirs = collectExperimentCaseDirs(skillDir);

  return caseDirs.flatMap((caseDir) => {
    const mdFiles = walkFiles(caseDir, 120).filter((file) => path.extname(file).toLowerCase() === ".md");
    const imageFiles = walkFiles(caseDir, 160).filter(isImageFile);
    const matches = readExperimentEvidence(caseDir, referenceStyleNames);

    return matches.map((match) => ({
      referenceStyleName: match.referenceStyleName,
      confidence: match.confidence,
      score: match.score,
      experimentName: path.basename(caseDir),
      experimentFolderPath: caseDir,
      experimentDocuments: mdFiles.map((file) => documentRecord(file, "experiment_case_document", { previewChars: 600 })),
      experimentImages: imageFiles.map((image) => ({
        name: path.basename(image, path.extname(image)),
        imagePath: image,
        assetUrl: `/asset?path=${encodeURIComponent(image)}`,
        folderPath: path.dirname(image)
      })),
      evidenceDocuments: match.evidenceDocuments
    }));
  });
}

function classifyMode(skillDir) {
  const relative = path.relative(PROJECT_ROOT, skillDir);
  if (relative.includes("自媒体真人出镜原子化技能")) return "real";
  if (relative.includes("非自媒体真人出镜")) return "nonReal";
  return "general";
}

function skillId(skillDir) {
  return Buffer.from(path.relative(PROJECT_ROOT, skillDir)).toString("base64url");
}

function imageName(filePath, skillDir) {
  const relative = path.relative(skillDir, filePath);
  const parts = relative.split(path.sep);
  const base = path.basename(filePath, path.extname(filePath));

  if (parts.includes("参考图")) {
    const index = parts.indexOf("参考图");
    const foldersAfterReferenceRoot = parts.slice(index + 1, -1);
    return foldersAfterReferenceRoot.length ? foldersAfterReferenceRoot[foldersAfterReferenceRoot.length - 1] : base;
  }

  return parts.length > 1 ? parts[parts.length - 2] : base;
}

function referenceStyleCategoryPath(folderPath, skillDir) {
  const relative = path.relative(path.join(skillDir, "参考图"), folderPath);
  return relative
    .split(path.sep)
    .filter(Boolean)
    .slice(0, -1);
}

function referenceImageRank(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  if (base === "参考图") return 0;
  if (/^生成结果/.test(base)) return 1;
  return 2;
}

function sortReferenceImages(a, b) {
  const rankDiff = referenceImageRank(a) - referenceImageRank(b);
  if (rankDiff !== 0) return rankDiff;
  return a.localeCompare(b, "zh-Hans-CN");
}

function findReferenceStyles(skillDir) {
  const referenceDir = path.join(skillDir, "参考图");
  if (!exists(referenceDir)) return [];

  const byFolder = new Map();
  const files = walkFiles(referenceDir).filter((file) => isImageFile(file) && isReferenceImage(file));

  for (const file of files) {
    const folderPath = path.dirname(file);
    const existing = byFolder.get(folderPath) || [];
    existing.push(file);
    byFolder.set(folderPath, existing);
  }

  return Array.from(byFolder.entries())
    .map(([folderPath, images]) => {
      const sortedImages = images.sort(sortReferenceImages);
      return {
        name: imageName(sortedImages[0], skillDir),
        referenceFolderPath: folderPath,
        categoryPath: referenceStyleCategoryPath(folderPath, skillDir),
        imagePath: sortedImages[0],
        imageCount: sortedImages.length
      };
    })
    .sort((a, b) => {
      const categoryCompare = a.categoryPath.join("/").localeCompare(b.categoryPath.join("/"), "zh-Hans-CN");
      if (categoryCompare !== 0) return categoryCompare;
      return a.name.localeCompare(b.name, "zh-Hans-CN");
    });
}

function findExperimentExamples(skillDir, referenceName) {
  return buildExperimentStyleMappings(skillDir)
    .filter((mapping) => mapping.referenceStyleName === referenceName)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

function styleIndexDocument(skillDir, { includeContent = false } = {}) {
  const filePath = path.join(skillDir, STYLE_INDEX_DOC_NAME);
  return exists(filePath)
    ? documentRecord(filePath, "style_index", { includeContent, previewChars: 900 })
    : null;
}

export function findAtomicSkills() {
  return walkDirs(PROJECT_ROOT)
    .filter((dir) => isAtomicSkillDirectoryName(path.basename(dir)))
    .map((dir) => {
      const skillFile = findSkillFile(dir);
      const files = walkFiles(dir);
      const imageFiles = files.filter((file) => isImageFile(file) && isReferenceImage(file));
      const docFiles = files.filter((file) => path.extname(file).toLowerCase() === ".md");

      return {
        id: skillId(dir),
        name: path.basename(dir),
        mode: classifyMode(dir),
        folderPath: dir,
        skillFile,
        skillPreview: skillFile ? readText(skillFile, 900) : "未找到 skill 文件。请在该原子化技能目录下补充 原子化技能说明.md 或 SKILL.md。",
        requiredDocuments: findSkillRequiredDocuments(dir),
        rootMarkdownDocuments: findSkillRootMarkdownDocuments(dir),
        documentCount: docFiles.length,
        referenceImageCount: imageFiles.length
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

function skillPathSemanticRecord(skill, mode) {
  const relativePath = path.relative(PROJECT_ROOT, skill.folderPath);
  const pathSegments = relativePath.split(path.sep).filter(Boolean);
  const semanticPath = pathSegments.join(" / ");

  return {
    id: skill.id,
    name: skill.name,
    mode: skill.mode,
    folderPath: skill.folderPath,
    relativePath,
    pathSegments,
    semanticPath,
    pathMeaningFromFolders: `按顺序读取这些文件夹名来理解技能适配场景：${semanticPath}`,
    inCurrentMode: mode === "all" || skill.mode === mode || skill.mode === "general",
    skillFile: skill.skillFile,
    referenceImageCount: skill.referenceImageCount,
    documentCount: skill.documentCount
  };
}

export function buildAtomicSkillPathSemantics(mode = "all") {
  return findAtomicSkills()
    .map((skill) => skillPathSemanticRecord(skill, mode))
    .sort((a, b) => {
      if (a.mode !== b.mode) return a.mode.localeCompare(b.mode, "zh-Hans-CN");
      return a.semanticPath.localeCompare(b.semanticPath, "zh-Hans-CN");
    });
}

export function buildScriptDeconstructionPackage(mode = "all", { includeContent = true } = {}) {
  const atomicSkillPathSemantics = buildAtomicSkillPathSemantics(mode);

  return {
    stage: "script_deconstruction",
    purpose:
      "新增第1轮：先按快读标注、核心陈述、30/15/8压缩、五类标题、四有原则、视觉转译拆解用户口播文稿，再把每一条原子化技能完整路径当成一种封面表达形式判断是否值得一试；只对最值得一试的4条路径做表达推演。不做最终技能锁定、不选风格、不生成最终生图提示词。",
    scriptDeconstructionDocument: findScriptDeconstructionDocument({ includeContent }),
    atomicSkillPathSemantics,
    currentModeCandidateCount: atomicSkillPathSemantics.filter((item) => item.inCurrentMode).length,
    allAtomicSkillCount: atomicSkillPathSemantics.length,
    outputRequirement:
      "返回一份结构化文稿拆解：包括快读标注、可检验核心陈述、30字摘要、15字标题母句、8字封面压字、五类标题、四有原则检查、视觉转译，并从全部原子化技能完整路径中筛出最值得一试的4条表达形式进行推演；不适合的路径只做简短排除。"
  };
}

export function buildSkillSelectionPackage(mode = "all", { includeContent = true } = {}) {
  const allSkills = findAtomicSkills();
  const skills = allSkills.filter((skill) => mode === "all" || skill.mode === mode || skill.mode === "general");

  return {
    stage: "skill_selection",
    purpose: "第一轮只判断应该使用哪个原子化技能，不选择风格，不展开参考图，不读取实验案例。",
    systemPromptDocuments: findSystemPromptDocuments({ includeContent }),
    candidateSkills: skills.map((skill) => ({
      id: skill.id,
      name: skill.name,
      mode: skill.mode,
      folderPath: skill.folderPath,
      skillFile: skill.skillFile,
      skillDocument: skill.skillFile
        ? firstPassSkillDocumentRecord(skill.skillFile, { includeContent })
        : null,
      referenceImageCount: skill.referenceImageCount,
      documentCount: skill.documentCount
    })),
    outputRequirement: "只返回 selectedAtomicSkill，不返回风格、参考图、实验案例或最终生图提示词。"
  };
}

export function buildStyleSelectionPackage(skillDir, { includeContent = true } = {}) {
  const availableReferenceStyles = findReferenceStyles(skillDir).map((style) => ({
    name: style.name,
    categoryPath: style.categoryPath,
    referenceFolderPath: style.referenceFolderPath,
    imageCount: style.imageCount
  }));
  return {
    stage: "style_selection",
    purpose: "第二轮在已选中的原子化技能内部选择具体风格。只把 案例索引.md 作为风格判断依据，不展开参考图文件夹全文，也不发送实验案例。",
    selectedSkill: {
      name: path.basename(skillDir),
      folderPath: skillDir
    },
    availableReferenceStyles,
    styleIndexDocument: styleIndexDocument(skillDir, { includeContent }),
    localResolutionAfterModelSelection: {
      rule: "模型必须从 availableReferenceStyles 里原样复制 selectedStyle.name，并在理由中说明 categoryPath 的大类/小类判断。Harness 会在本地根据风格名查找参考图文件夹和参考图路径，不解析实验案例。",
      referenceRoot: path.join(skillDir, "参考图"),
      experimentRoot: null
    },
    outputRequirement: "只返回 selectedStyle；如有用户手动选图，则直接沿用用户选择的风格。"
  };
}

export function buildFinalPromptPackage(skillDir, referenceStyleName, { includeContent = true, referenceFolderPath = "" } = {}) {
  const files = walkFiles(skillDir);
  const referenceImageFiles = files
    .filter((file) => {
      if (!isImageFile(file) || !isReferenceImage(file) || imageName(file, skillDir) !== referenceStyleName) return false;
      return !referenceFolderPath || path.resolve(path.dirname(file)) === path.resolve(referenceFolderPath);
    })
    .sort(sortReferenceImages);
  const referenceImage = referenceImageFiles[0] || null;
  const referenceFolder = referenceImage ? path.dirname(referenceImage) : null;
  return {
    stage: "final_prompt_preparation",
    purpose: "最终提示词阶段只展开选中叶子风格文件夹内的泛化模板、复刻提示词和对应提示词规则文档，以及一张参考图；不读取其他风格或实验案例。",
    selectedSkill: {
      name: path.basename(skillDir),
      folderPath: skillDir
    },
    selectedStyle: {
      name: referenceStyleName,
      referenceFolderPath: referenceFolder
    },
    // Final prompt generation is intentionally leaf-only. Skill-level rules are
    // consumed during selection; only the selected style's template, reproduction,
    // rule document, and (when present) style-local person realism guide are sent.
    rootRuleDocuments: [],
    referenceStyleDocuments: referenceFolder
      ? runtimeStyleDocumentsWithSkillFallback(referenceFolder, skillDir, { includeContent })
      : [],
    referenceImage: referenceImage
      ? {
          name: path.basename(referenceImage, path.extname(referenceImage)),
          imagePath: referenceImage,
          assetUrl: `/asset?path=${encodeURIComponent(referenceImage)}`,
          folderPath: referenceFolder
        }
      : null,
    referenceImages: referenceImageFiles.map((imagePath) => ({
      name: path.basename(imagePath, path.extname(imagePath)),
      imagePath,
      assetUrl: `/asset?path=${encodeURIComponent(imagePath)}`,
      folderPath: path.dirname(imagePath)
    })),
    experimentExamples: [],
    outputRequirement: "只根据已选参考风格文件夹中的 md 生成最终提示词，并返回该风格参考图片路径；不读取实验文件夹。"
  };
}

export function buildCatalog(mode = "real") {
  const allSkills = findAtomicSkills();
  const skills = allSkills.filter((skill) => mode === "all" || skill.mode === mode || skill.mode === "general");
  const styles = [];
  const seen = new Set();

  for (const skill of skills) {
    const files = walkFiles(skill.folderPath);
    const imageFiles = files.filter((file) => isImageFile(file) && isReferenceImage(file));

    for (const image of imageFiles.sort(sortReferenceImages)) {
      const name = imageName(image, skill.folderPath);
      const key = `${skill.id}:${name}:${path.dirname(image)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      styles.push({
        id: Buffer.from(key).toString("base64url"),
        name,
        mode: skill.mode,
        imagePath: image,
        assetUrl: `/asset?path=${encodeURIComponent(image)}`,
        folderPath: path.dirname(image),
        referenceFolderPath: path.dirname(image),
        categoryPath: referenceStyleCategoryPath(path.dirname(image), skill.folderPath),
        skill: {
          id: skill.id,
          name: skill.name,
          folderPath: skill.folderPath
        }
      });
    }
  }

  return {
    mode,
    projectRoot: PROJECT_ROOT,
    systemPromptDocuments: findSystemPromptDocuments(),
    skills: skills.map((skill) => ({
      id: skill.id,
      name: skill.name,
      mode: skill.mode,
      folderPath: skill.folderPath,
      referenceImageCount: skill.referenceImageCount
    })),
    styles: styles.slice(0, 160),
    firstPassPolicy: {
      rule: "用户界面按真人/非真人和结构分支展示叶子参考图；用户点击图片锁定技能与风格后，只进行一次文本模型模板填空，不再让模型选择技能或风格。",
      skillFileNames: SKILL_FILE_NAMES
    }
  };
}

export function buildFirstPassSkillCatalog(mode = "all", { includeContent = false } = {}) {
  return buildSkillSelectionPackage(mode, { includeContent }).candidateSkills;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const real = buildCatalog("real");
  const nonReal = buildCatalog("nonReal");
  const scriptDeconstruction = buildScriptDeconstructionPackage("all", { includeContent: true });
  const firstPass = buildSkillSelectionPackage("real", { includeContent: true });
  console.log(JSON.stringify({
    realSkills: real.skills.length,
    realStyles: real.styles.length,
    nonRealSkills: nonReal.skills.length,
    nonRealStyles: nonReal.styles.length,
    scriptDeconstructionBytes: Buffer.byteLength(JSON.stringify(scriptDeconstruction), "utf8"),
    allAtomicSkillPathCount: scriptDeconstruction.allAtomicSkillCount,
    firstPassBytes: Buffer.byteLength(JSON.stringify(firstPass), "utf8"),
    policy: real.firstPassPolicy.rule
  }, null, 2));
}
