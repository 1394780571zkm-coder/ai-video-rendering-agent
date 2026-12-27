(function attachPromptMotion(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.PromptMotion = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildPromptMotion() {
  "use strict";

  function easeOutCubic(progress) {
    const value = Math.max(0, Math.min(1, Number(progress) || 0));
    return 1 - Math.pow(1 - value, 3);
  }

  function createRecognitionScroller(options) {
    const requestFrame = options.requestFrame;
    const cancelFrame = options.cancelFrame;
    const readPosition = options.readPosition;
    const writePosition = options.writePosition;
    const getTargetPosition = options.getTargetPosition;
    const highlight = options.highlight;
    const duration = Math.max(1, Number(options.duration) || 1000);

    let frameId = null;
    let targetIndex = null;
    let startedAt = null;
    let startPosition = 0;
    let endPosition = 0;

    function cancel() {
      if (frameId != null) cancelFrame(frameId);
      frameId = null;
      targetIndex = null;
      startedAt = null;
    }

    function step(timestamp) {
      if (targetIndex == null) return;
      if (startedAt == null) {
        startedAt = Number(timestamp) || 0;
        startPosition = Number(readPosition()) || 0;
        endPosition = Number(getTargetPosition(targetIndex)) || 0;
      }
      const elapsed = Math.max(0, (Number(timestamp) || 0) - startedAt);
      const progress = Math.min(1, elapsed / duration);
      const position = startPosition
        + (endPosition - startPosition) * easeOutCubic(progress);
      writePosition(position);
      if (progress < 1) {
        frameId = requestFrame(step);
      } else {
        frameId = null;
        targetIndex = null;
        startedAt = null;
      }
    }

    function focus(index) {
      const normalizedIndex = Math.max(0, Math.round(Number(index) || 0));
      // This callback is deliberately synchronous. The first scroll write is
      // deferred until requestAnimationFrame invokes `step`.
      highlight(normalizedIndex);
      if (frameId != null && targetIndex === normalizedIndex) {
        return false;
      }
      if (frameId != null) cancelFrame(frameId);
      targetIndex = normalizedIndex;
      startedAt = null;
      frameId = requestFrame(step);
      return true;
    }

    return {
      cancel,
      focus,
      isActive: () => frameId != null,
      targetIndex: () => targetIndex,
    };
  }

  return { createRecognitionScroller, easeOutCubic };
});
