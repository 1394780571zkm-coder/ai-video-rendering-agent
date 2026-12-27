(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.selectionDraftMemory = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  const LIFETIME_MS = 60_000;

  function overlaps(leftStart, leftEnd, rightStart, rightEnd) {
    return leftStart < rightEnd && rightStart < leftEnd;
  }

  function matchingIndex(entries, { projectId, start, end, text }, now = Date.now()) {
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const { draft, savedAt } = entries[index];
      if (now - savedAt > LIFETIME_MS || now < savedAt) continue;
      if (draft.projectId !== projectId || !overlaps(draft.start, draft.end, start, end)) continue;
      if (text.slice(draft.start, draft.end) === draft.selectedText) return index;
    }
    return -1;
  }

  return { LIFETIME_MS, overlaps, matchingIndex };
});
