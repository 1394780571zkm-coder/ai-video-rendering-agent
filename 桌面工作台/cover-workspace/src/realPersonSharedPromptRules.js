export const REAL_PERSON_SKILL_FOLDER_NAME = "自媒体真人出镜原子化技能";
export const REAL_PERSON_CORE_RUNTIME_DOCUMENT_NAME = "真人出镜核心规则_精简整合.md";
export const REAL_PERSON_SHARED_PROMPT_RULES_START = "<!-- REAL_PERSON_SHARED_PROMPT_RULES_START -->";
export const REAL_PERSON_SHARED_PROMPT_RULES_END = "<!-- REAL_PERSON_SHARED_PROMPT_RULES_END -->";

export function isRealPersonSkillDirectory(skillDir = "") {
  return String(skillDir).replace(/[\\/]+$/, "").split(/[\\/]/).pop() === REAL_PERSON_SKILL_FOLDER_NAME;
}

export function selectRuntimeRuleDocumentsForSkill(skillDir, documents = []) {
  const usableDocuments = documents
    .filter((document) => document.role !== "style_index" && !document.name.includes("案例索引"))
    .filter((document) => String(document.content || "").trim().length > 0);

  if (!isRealPersonSkillDirectory(skillDir)) return usableDocuments;

  return usableDocuments.filter(
    (document) => document.name === REAL_PERSON_CORE_RUNTIME_DOCUMENT_NAME
  );
}

export function extractRealPersonSharedPromptRules(documentContent = "") {
  const content = String(documentContent || "");
  const startIndex = content.indexOf(REAL_PERSON_SHARED_PROMPT_RULES_START);
  const endIndex = content.indexOf(REAL_PERSON_SHARED_PROMPT_RULES_END);
  if (startIndex < 0 || endIndex <= startIndex) {
    throw new Error("真人出镜核心规则缺少可继承的公共生图规则区块。");
  }
  return content
    .slice(startIndex + REAL_PERSON_SHARED_PROMPT_RULES_START.length, endIndex)
    .trim();
}

export function inheritRealPersonSharedPromptRules(prompt, {
  enabled = false,
  rootRuleDocuments = []
} = {}) {
  const promptBody = String(prompt || "").trim();
  if (!enabled) return promptBody;

  const coreDocument = rootRuleDocuments.find(
    (document) => document.name === REAL_PERSON_CORE_RUNTIME_DOCUMENT_NAME
  );
  if (!coreDocument) {
    throw new Error(`真人出镜任务缺少根级运行时规则：${REAL_PERSON_CORE_RUNTIME_DOCUMENT_NAME}`);
  }

  const sharedRules = extractRealPersonSharedPromptRules(coreDocument.content);
  return [promptBody, sharedRules].filter(Boolean).join("\n\n");
}
