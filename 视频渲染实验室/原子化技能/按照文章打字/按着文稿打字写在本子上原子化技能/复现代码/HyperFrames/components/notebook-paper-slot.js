(function registerNotebookPaperSlot(global) {
  "use strict";

  const allowedTextures = Object.freeze([
    "paper-clean-ivory.png",
    "paper-archival-warm.png",
    "paper-technical-cool.png",
    "paper-recycled-fiber.png",
  ]);
  const allowedTextureSet = new Set(allowedTextures);
  const defaultTexture = "paper-clean-ivory.png";

  function apply(root, requestedTexture, fallbackTexture = defaultTexture) {
    if (!root || typeof root.style?.setProperty !== "function") {
      throw new Error("纸张嵌入槽需要有效的根节点。");
    }

    const safeFallback = allowedTextureSet.has(fallbackTexture)
      ? fallbackTexture
      : defaultTexture;
    const selectedTexture = allowedTextureSet.has(requestedTexture)
      ? requestedTexture
      : safeFallback;

    root.style.setProperty(
      "--paper-texture",
      `url("assets/images/${selectedTexture}")`,
    );
    return selectedTexture;
  }

  global.NotebookPaperSlot = Object.freeze({
    apply,
    allowedTextures,
  });
})(window);
