import { TEMPLATE_FILL_INCOMPLETE_CODE } from "./generalizationTemplate.js";

export const MAX_TEMPLATE_FILL_ATTEMPTS = 2;

export function isRetryableTemplateFillError(error) {
  return error?.code === TEMPLATE_FILL_INCOMPLETE_CODE;
}

export function buildTemplateFillRetryMessages(baseMessages, invalidResult, error) {
  const unresolvedTokens = Array.isArray(error?.unresolvedTokens) ? error.unresolvedTokens : [];
  return [
    ...baseMessages,
    {
      role: "assistant",
      content: JSON.stringify(invalidResult || {})
    },
    {
      role: "user",
      content: [
        "上一次模板变量填写未通过服务端校验。请基于前面重新发送的同一篇用户文章、同一套规则和同一个已选风格，重新生成完整的模板变量 JSON。",
        `上次校验错误：${error?.message || "泛化模板存在未填写变量"}`,
        unresolvedTokens.length ? `必须补全的变量：${unresolvedTokens.join("、")}` : "请逐项检查所选模板的全部必填变量。",
        "必须重新检查 executableVariants 中所选版本的全部 placeholders；每个普通变量都要填写具体内容，不能留空，也不能把占位符本身当成 value。",
        "名称含“可选”的变量在文章没有可靠依据时仍可返回空字符串。",
        "只返回符合既定 JSON schema 的完整 JSON，不要解释，不要省略任何 required 字段。"
      ].join("\n")
    }
  ];
}

export async function runTemplateFillWithAutomaticRetry({
  messages,
  callModel,
  completeResult,
  onRetry,
  isRetryableError = isRetryableTemplateFillError,
  buildRetryMessages = buildTemplateFillRetryMessages,
  maxAttempts = MAX_TEMPLATE_FILL_ATTEMPTS
}) {
  let attemptMessages = messages;
  const failedAttempts = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const modelRound = await callModel(attemptMessages, attempt);
    try {
      return {
        modelRound,
        result: completeResult(modelRound.parsed),
        attemptCount: attempt,
        automaticRetryCount: attempt - 1,
        failedAttempts
      };
    } catch (error) {
      const retryable = isRetryableError(error);
      if (!retryable || attempt >= maxAttempts) {
        if (retryable) error.automaticRetryAttempts = attempt;
        if (isRetryableTemplateFillError(error)) error.templateFillAttempts = attempt;
        throw error;
      }

      const failedAttempt = {
        attempt,
        code: error.code || "",
        error: error.message,
        unresolvedTokens: error.unresolvedTokens || [],
        diversityMetrics: error.diversityMetrics || null,
        parsed: modelRound.parsed,
        usage: modelRound.raw?.usage || null
      };
      failedAttempts.push(failedAttempt);
      if (onRetry) await onRetry(failedAttempt);
      attemptMessages = buildRetryMessages(messages, modelRound.parsed, error);
    }
  }

  throw new Error("模板自动重试流程未返回结果");
}
