const TEMPLATE_BODY_HEADINGS = [
  "必须填空使用的模板正文",
  "模板正文",
  "泛化提示词模板",
  "万能提示词结构",
  "通用提示词模板"
];
const TEMPLATE_CHECK_HEADINGS = ["提交前检查", "检查"];
const PLACEHOLDER_PATTERN = /【[^】\r\n]+】|\{[^{}\r\n]+\}/g;
export const TEMPLATE_FILL_INCOMPLETE_CODE = "template_fill_incomplete";

function templateFillIncompleteError(message, unresolvedTokens) {
  const error = new Error(message);
  error.code = TEMPLATE_FILL_INCOMPLETE_CODE;
  error.unresolvedTokens = unresolvedTokens;
  return error;
}

function unique(values) {
  return [...new Set(values)];
}

function templateBody(markdown) {
  const text = String(markdown || "");
  const headingPattern = (headings) => new RegExp(`^##\\s+(?:${headings.join("|")})\\s*$`, "m");
  const bodyHeading = text.match(headingPattern(TEMPLATE_BODY_HEADINGS));
  if (!bodyHeading || bodyHeading.index == null) return "";
  const bodyStart = bodyHeading.index + bodyHeading[0].length;
  const remaining = text.slice(bodyStart);
  const checkHeading = remaining.match(headingPattern(TEMPLATE_CHECK_HEADINGS));
  const end = checkHeading?.index == null ? text.length : bodyStart + checkHeading.index;
  return text.slice(bodyStart, end).trim();
}

function cleanPlainTemplateBlock(block) {
  const sourceLines = String(block || "").split(/\r?\n/);
  const stopIndex = sourceLines.findIndex((line) =>
    /^###\s+(必须替换的变量|泛化时必须替换|不允许改动|变量填写规则)/.test(line.trim())
  );
  const lines = (stopIndex >= 0 ? sourceLines.slice(0, stopIndex) : sourceLines)
    .filter((line) => !/^###\s+来源[：:].*$/.test(line.trim()))
    .filter((line) => !/^#{1,6}\s+/.test(line.trim()))
    .map((line) => line.replace(/^\s*>\s?/, ""));

  while (lines.length && !lines[0].trim()) lines.shift();
  while (
    lines.length &&
    /^(这[一段里]|使用上方|未来生成|请按|必须按|模板使用说明|说明[:：])/.test(lines[0].trim())
  ) {
    lines.shift();
    while (lines.length && !lines[0].trim()) lines.shift();
  }
  return lines.join("\n").trim();
}

export function extractTemplateVariableGuidance(templateDocument) {
  const text = String(templateDocument?.content || templateDocument?.preview || "");
  const sections = [];
  const generalRules = text.match(/## (?:泛化变量规则|使用前抽取)\s*([\s\S]*?)(?=\n##\s|$)/);
  if (generalRules?.[1]?.trim()) sections.push(generalRules[1].trim());

  const body = templateBody(text);
  const specificRules = body.match(/###\s+(?:必须替换的变量|泛化时必须替换|变量填写规则)\s*([\s\S]*?)$/);
  if (specificRules?.[1]?.trim()) sections.push(specificRules[1].trim());
  return sections.join("\n\n").trim();
}

function variantRecord(id, source, body) {
  const normalizedBody = String(body || "").trim();
  return {
    id,
    source,
    body: normalizedBody,
    placeholders: unique(normalizedBody.match(PLACEHOLDER_PATTERN) || [])
  };
}

export function extractExecutableTemplateVariants(templateDocument) {
  const body = templateBody(templateDocument?.content || templateDocument?.preview || "");
  if (!body) {
    throw new Error(`泛化模板缺少“必须填空使用的模板正文”：${templateDocument?.path || "unknown"}`);
  }

  const fenced = [...body.matchAll(/```(?:text|txt|prompt)?\s*\r?\n?([\s\S]*?)```/gi)]
    .map((match) => match[1].trim())
    .filter(Boolean);
  const candidates = fenced.length ? fenced : [cleanPlainTemplateBlock(body)];
  const variants = candidates
    .map((candidate, index) => variantRecord(`template_${index + 1}`, templateDocument?.name || "泛化模板.md", candidate))
    .filter((variant) => variant.body);

  if (!variants.length) {
    throw new Error(`泛化模板没有可执行正文：${templateDocument?.path || "unknown"}`);
  }
  if (variants.some((variant) => !variant.placeholders.length)) {
    throw new Error(`泛化模板正文缺少可填变量：${templateDocument?.path || "unknown"}`);
  }
  return variants;
}

function isCanvasRatioToken(token) {
  return /比例|画布/.test(token);
}

function isOptionalToken(token) {
  return /可选/.test(token);
}

export function renderFilledGeneralizationTemplate({
  templateDocument,
  selectedVariantId,
  templateValues,
  aspectRatio
}) {
  const variants = extractExecutableTemplateVariants(templateDocument);
  const selected = variants.find((variant) => variant.id === selectedVariantId) || (variants.length === 1 ? variants[0] : null);
  if (!selected) {
    throw new Error(`模型没有选择有效的泛化模板版本：${selectedVariantId || "empty"}`);
  }

  const valueMap = new Map(
    (templateValues || [])
      .filter((item) => item && typeof item.token === "string")
      .map((item) => [item.token.trim(), String(item.value || "").trim()])
  );
  const missing = [];
  let prompt = selected.body;
  for (const token of selected.placeholders) {
    const value = isCanvasRatioToken(token) ? String(aspectRatio || "").trim() : valueMap.get(token);
    if (!value) {
      if (isOptionalToken(token)) {
        prompt = prompt.split(token).join("");
        continue;
      }
      missing.push(token);
      continue;
    }
    prompt = prompt.split(token).join(value);
  }
  if (missing.length) {
    throw templateFillIncompleteError(`泛化模板仍有未填写变量：${missing.join("、")}`, missing);
  }
  const unresolved = unique(prompt.match(PLACEHOLDER_PATTERN) || []);
  if (unresolved.length) {
    throw templateFillIncompleteError(`最终提示词仍含模板占位符：${unresolved.join("、")}`, unresolved);
  }

  return {
    positivePrompt: prompt.trim(),
    selectedVariantId: selected.id,
    templateBody: selected.body,
    placeholders: selected.placeholders,
    filledValues: selected.placeholders.map((token) => ({
      token,
      value: isCanvasRatioToken(token)
        ? String(aspectRatio || "").trim()
        : valueMap.get(token) || (isOptionalToken(token) ? "" : undefined)
    })),
    structureLocked: true
  };
}
