(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NarrationComparison = api;
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';
  function sentences(blocks, prefix) {
    const result = [];
    for (const [blockIndex, block] of blocks.entries()) {
      const text = block.text || '';
      let start = 0;
      const emit = end => {
        const raw = text.slice(start, end), leading = raw.length - raw.trimStart().length;
        const trimmed = raw.trim();
        if (trimmed) result.push({ id: `${prefix}${result.length}`, blockIndex,
          start: (block.start || 0) + start + leading, end: (block.start || 0) + start + leading + trimmed.length, text: trimmed });
        start = end;
      };
      for (let i = 0; i < text.length; i++) {
        if (/[。！？!?\n]/u.test(text[i]) || (text[i] === '.' && (!text[i + 1] || /\s/u.test(text[i + 1])))) {
          while (i + 1 < text.length && /[。！？!?”’」』）】》]/u.test(text[i + 1])) i++;
          emit(i + 1);
        }
      }
      emit(text.length);
    }
    return result;
  }
  function originalBlocks(source) {
    let offset = 0;
    return source.units.map(unit => {
      const start = Number.isSafeInteger(unit.start) ? unit.start : offset;
      offset = start + unit.text.length + 2;
      return { ...unit, start, end: start + unit.text.length };
    });
  }
  function comparison(source, groups) {
    return { original: sentences(originalBlocks(source), 'o'), spoken: sentences(groups, 's'), pairs: [] };
  }
  function rangesOf(value) {
    if (!value || value.discard) return [];
    return value.ranges || (Number.isInteger(value.start) ? [{ start: value.start, end: value.end }] : []);
  }
  function mergeRanges(rows) {
    const result = [];
    for (const row of [...rows].sort((a, b) => a.start - b.start)) {
      const last = result.at(-1);
      if (last && row.start <= last.end) last.end = Math.max(last.end, row.end);
      else result.push({ start: row.start, end: row.end });
    }
    return result;
  }
  function toggleRange(value, selection) {
    const rows = mergeRanges(rangesOf(value));
    const covered = rows.some(row => row.start <= selection.start && row.end >= selection.end);
    const next = covered ? rows.flatMap(row => row.end <= selection.start || row.start >= selection.end ? [row] : [
      ...(row.start < selection.start ? [{ start: row.start, end: selection.start }] : []),
      ...(row.end > selection.end ? [{ start: selection.end, end: row.end }] : []),
    ]) : mergeRanges([...rows, selection]);
    return next.length ? { ranges: next, method: 'manual' } : null;
  }
  return { sentences, originalBlocks, comparison, rangesOf, mergeRanges, toggleRange };
});
