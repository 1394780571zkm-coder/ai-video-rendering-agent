export function normalizeSpecifiedCoverTitle(value) {
  return String(value || "").trim();
}

export function specifiedCoverTitleContract(value) {
  const exactTitle = normalizeSpecifiedCoverTitle(value);
  if (!exactTitle) {
    return {
      mode: "model_derived",
      exactTitle: "",
      userSpecified: false,
      rule: "用户未填写封面标题，允许根据文稿和所选模板提炼上屏文字。"
    };
  }

  return {
    mode: "user_specified_exact",
    exactTitle,
    userSpecified: true,
    rule: "这是用户明确指定的唯一封面主标题和大字内容。必须逐字使用；禁止改写、缩写、扩写、换词或另拟主标题。允许为了构图换行，但合并各行后文字内容和顺序必须完全一致。"
  };
}

export function specifiedCoverTitlePrompt(value) {
  const contract = specifiedCoverTitleContract(value);
  if (!contract.userSpecified) return "";

  return [
    "【用户指定封面标题｜最高优先级】",
    `封面上唯一的主标题大字必须逐字显示为：「${contract.exactTitle}」。`,
    "禁止改写、缩写、扩写、换词、同义替换或另拟主标题；允许为了构图换行，但合并各行后的文字内容与顺序必须完全一致。",
    "模板中任何标题、大字、主文案或上屏文字与此冲突时，一律以用户指定标题为准。小号辅助说明可以保留，但不能成为第二个主标题。"
  ].join("\n");
}

export function prependSpecifiedCoverTitle(prompt, value) {
  const titlePrompt = specifiedCoverTitlePrompt(value);
  const promptBody = String(prompt || "").trim();
  return [titlePrompt, promptBody].filter(Boolean).join("\n\n");
}
