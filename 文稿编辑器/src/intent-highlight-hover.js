(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.intentHighlightHover = factory();
})(globalThis, function () {
  function validRange(entry) {
    return Number.isFinite(entry?.start) && Number.isFinite(entry?.end) && entry.end > entry.start;
  }

  function rangesOverlap(left, right) {
    return validRange(left) && validRange(right) && left.start < right.end && left.end > right.start;
  }

  function classify(entries = [], hoveredIds = [], hoveredRange = null) {
    const activeIntentIds = [...new Set(hoveredIds.filter((id) => typeof id === 'string' && id))];
    const active = new Set(activeIntentIds);
    const hoveredEntries = entries.filter((entry) => active.has(entry.intentId) && validRange(entry)
      && (!validRange(hoveredRange) || rangesOverlap(entry, hoveredRange)));
    const muted = new Set();

    for (const candidate of entries) {
      if (!candidate?.intentId || active.has(candidate.intentId) || !validRange(candidate)) continue;
      if (hoveredEntries.some((entry) => entry.intentId !== candidate.intentId && rangesOverlap(entry, candidate))) {
        muted.add(candidate.intentId);
      }
    }

    return { activeIntentIds, mutedIntentIds: [...muted] };
  }

  function classifySpan(spanIntentIds = [], hoverState = {}) {
    const active = new Set(hoverState.activeIntentIds || []);
    const muted = new Set(hoverState.mutedIntentIds || []);
    return {
      active: spanIntentIds.some((id) => active.has(id)),
      muted: spanIntentIds.length > 0 && spanIntentIds.every((id) => muted.has(id)),
    };
  }

  return { classify, classifySpan, rangesOverlap };
});
