(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.selectionPopoverLayout = factory();
})(globalThis, function () {
  const VIEWPORT_MARGIN = 12;
  const SELECTION_GAP = 12;
  const MAX_WIDTH = 430;
  const MAX_HEIGHT = 620;

  function calculate({ viewportWidth, viewportHeight, selectionRect, contentHeight }) {
    const width = Math.min(MAX_WIDTH, Math.max(0, viewportWidth - VIEWPORT_MARGIN * 2));
    const height = Math.min(
      Math.max(0, Number(contentHeight) || 360),
      MAX_HEIGHT,
      Math.max(0, viewportHeight - VIEWPORT_MARGIN * 2),
    );
    const half = width / 2;
    const selectionCenter = selectionRect.left + selectionRect.width / 2;
    const center = Math.max(half + VIEWPORT_MARGIN, Math.min(viewportWidth - half - VIEWPORT_MARGIN, selectionCenter));
    const spaceAbove = selectionRect.top - SELECTION_GAP - VIEWPORT_MARGIN;
    const spaceBelow = viewportHeight - VIEWPORT_MARGIN - selectionRect.bottom - SELECTION_GAP;
    const placeAbove = spaceAbove >= height || (spaceBelow < height && spaceAbove >= spaceBelow);
    const anchoredTop = placeAbove
      ? selectionRect.top - SELECTION_GAP - height
      : selectionRect.bottom + SELECTION_GAP;
    const top = Math.max(VIEWPORT_MARGIN, Math.min(viewportHeight - VIEWPORT_MARGIN - height, anchoredTop));

    return {
      center,
      top,
      width,
      height,
      maxHeight: Math.max(0, viewportHeight - VIEWPORT_MARGIN * 2),
      placement: placeAbove ? 'above' : 'below',
      clamped: Math.abs(top - anchoredTop) > 0.5,
    };
  }

  return { calculate, VIEWPORT_MARGIN, SELECTION_GAP, MAX_WIDTH, MAX_HEIGHT };
});
