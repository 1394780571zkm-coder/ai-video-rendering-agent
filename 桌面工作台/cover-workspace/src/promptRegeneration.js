export const REQUESTED_PROMPT_REGENERATION_DIFFERENCE_RATIO = 0.7;

function previousPromptPayload(previousPlan) {
  const previousResult = previousPlan?.finalPromptResult || null;
  return {
    previousRunId: previousPlan?.id || "",
    previousPositivePrompt: previousResult?.generatedImagePrompt?.positivePrompt || "",
    previousFilledTemplateValues: previousResult?.templateCompliance?.filledValues || []
  };
}

export function buildPromptRegenerationMessages(baseMessages, previousPlan) {
  return [
    ...baseMessages,
    {
      role: "user",
      content: [
        "用户不满意上一次生成的提示词，现在明确要求在同一个已选风格和同一个泛化模板结构下重新发挥泛化能力。",
        "你必须重新阅读前面完整发送的用户文章和规则，重新填写模板变量，而不是复述、缩写或轻微润色上一版。",
        "新填写的变量内容至少 70% 不得与上一版重复。人物姓名和文章硬事实可以保留，其余标题表达、场景组织、动作、物件、构图关系和情绪表达应尽量换一种成立的方案。",
        "这是直接生成要求：系统不会再次计算相似度，也不会因为差异比例追加调用；你本次返回的完整可用结果会被直接采用。",
        "上一版用户不满意的结果如下：",
        JSON.stringify(previousPromptPayload(previousPlan), null, 2),
        "只返回符合既定 JSON schema 的完整模板变量 JSON。"
      ].join("\n")
    }
  ];
}
