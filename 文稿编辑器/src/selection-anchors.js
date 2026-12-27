(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.selectionAnchors = factory();
})(globalThis, function () {
  function normalize(value) {
    const start = Number(value?.start), end = Number(value?.end);
    const sourceText = String(value?.sourceText || '');
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || sourceText.length !== end - start) throw new Error('关联文字范围无效。');
    return { start, end, sourceText, leftContext: String(value.leftContext || ''), rightContext: String(value.rightContext || ''), status: value.status === 'needs_reanchor' ? 'needs_reanchor' : 'confirmed' };
  }
  function capture(text, start, end) {
    return normalize({ start, end, sourceText: text.slice(start, end), leftContext: text.slice(Math.max(0, start - 30), start), rightContext: text.slice(end, end + 30) });
  }
  function resolve(value, text) {
    const anchor = normalize(value);
    if (text.slice(anchor.start, anchor.end) === anchor.sourceText) return capture(text, anchor.start, anchor.end);
    const hits = [];
    for (let cursor = 0; cursor <= text.length - anchor.sourceText.length;) {
      const offset = text.indexOf(anchor.sourceText, cursor);
      if (offset < 0) break;
      hits.push(offset); cursor = offset + anchor.sourceText.length;
    }
    const contextual = hits.filter(start => (!anchor.leftContext || text.slice(Math.max(0, start - anchor.leftContext.length), start) === anchor.leftContext)
      && (!anchor.rightContext || text.slice(start + anchor.sourceText.length, start + anchor.sourceText.length + anchor.rightContext.length) === anchor.rightContext));
    const matches = hits.length === 1 ? hits : contextual;
    return matches.length === 1 ? capture(text, matches[0], matches[0] + anchor.sourceText.length) : { ...anchor, status: 'needs_reanchor' };
  }
  return { normalize, capture, resolve };
});
