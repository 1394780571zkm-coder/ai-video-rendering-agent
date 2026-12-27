(() => {
  const lockedSource = "assets/images/主体图片插槽.png";

  window.FocusShutterSubjectSlot = Object.freeze({
    source: lockedSource,
    apply({ selector = "#subject-image", alt = "名词具象化主体" } = {}) {
      const image = document.querySelector(selector);
      if (!image) {
        throw new Error(`找不到固定主体图片插槽：${selector}`);
      }
      image.src = lockedSource;
      image.alt = alt;
      image.dataset.templateSlot = "focus-shutter-subject";
      return image;
    },
  });
})();
