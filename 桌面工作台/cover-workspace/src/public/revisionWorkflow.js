export function describeRevisionWorkflow({
  hasCurrentRun = false,
  hasGeneratedImage = false,
  instruction = "",
  imageCount = 0
} = {}) {
  const eligible = Boolean(hasCurrentRun && hasGeneratedImage);
  const hasInstruction = Boolean(String(instruction || "").trim());
  const hasReferenceImage = Number(imageCount) > 0;
  const hasAnyInput = hasInstruction || hasReferenceImage;

  return {
    eligible,
    hasInstruction,
    hasReferenceImage,
    hasAnyInput,
    ready: eligible && hasInstruction && hasReferenceImage,
    incomplete: eligible && hasAnyInput && !(hasInstruction && hasReferenceImage)
  };
}

export function revisionRequirementMessage(workflow) {
  if (!workflow?.hasInstruction && !workflow?.hasReferenceImage) {
    return "请填写本轮修改意见，并上传本轮修改参考图或涂鸦图。";
  }
  if (!workflow?.hasInstruction) return "已选择修改参考图，请再填写本轮修改意见。";
  if (!workflow?.hasReferenceImage) return "已填写修改意见，请再上传本轮修改参考图或涂鸦图。";
  return "";
}

export function primaryActionFor({ oneClickGenerate = false, workflow } = {}) {
  if (oneClickGenerate && workflow?.ready) return "revision";
  if (workflow?.incomplete) return "revision-incomplete";
  return oneClickGenerate ? "one-click-generation" : "prompt-generation";
}

export function coverImageActionFor(workflow) {
  if (workflow?.ready) return "revision";
  if (workflow?.incomplete) return "revision-incomplete";
  return "image-generation";
}
