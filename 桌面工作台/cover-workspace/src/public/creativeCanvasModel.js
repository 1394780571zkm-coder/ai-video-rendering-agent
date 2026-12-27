// The board is a reference brief, not a literal layout of the delivered cover.
export function canvasBrief(files = {}, title = "") {
  const board = files.canvas || {};
  const references = (files.background || []).map((file, index) => ({
    id: file.id || `reference-${index + 1}`,
    name: file.name || `参考图 ${index + 1}`,
    path: file.path || "",
    purpose: file.note || "",
    position: file.canvas?.image || null,
    explanationPosition: file.canvas?.note || null
  }));
  return {
    version: 1,
    title: String(title || "").trim(),
    titlePosition: board.titlePosition || null,
    notes: (board.notes || []).map((note) => ({ id: note.id, text: note.text || "", position: note.position || null })),
    references,
    connections: references.filter((ref) => ref.purpose).map((ref) => ({ from: ref.id, to: `${ref.id}-explanation`, relation: "reference-purpose" })),
    rule: "画布位置仅用于整理参考关系，不代表最终封面构图。按每张图片的用途说明取用对应元素，按整体说明综合处理，结合用户选定风格模板生成。用途说明不是需要上屏的文字；只有封面标题卡指定主标题。"
  };
}

export function canvasBriefText(brief = {}) {
  const parts = [
    brief.title ? `封面主标题（逐字保留）：${brief.title}` : "",
    ...(brief.notes || []).filter((note) => note.text?.trim()).map((note) => `整体创作说明：${note.text}`),
    ...(brief.references || []).filter((ref) => ref.purpose?.trim()).map((ref) => `参考素材「${ref.name}」（编号 ${ref.id}）的用途：${ref.purpose}`)
  ].filter(Boolean);
  return parts.length ? ["【用户画布创作要求】", brief.rule || "", ...parts].join("\n") : "";
}
