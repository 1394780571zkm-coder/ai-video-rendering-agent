(function (root, factory) {
  const geometry = factory();
  if (typeof module === 'object' && module.exports) module.exports = geometry;
  if (root) root.presenterLayoutGeometry = geometry;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PREVIEW_WIDTH = 1600;
  const PREVIEW_HEIGHT = 900;
  const even = (value) => Math.max(2, Math.floor(value / 2) * 2);
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

  // Which part of the presenter video each layout keeps.
  function cropKind(layout) {
    if (layout.startsWith('circle') || layout === 'center-bottom' || layout === 'custom') return 'head';
    if (layout.startsWith('half')) return 'half';
    if (layout.startsWith('split')) return 'torso';
    return 'shoulders';
  }

  function isSplit(layout) { return String(layout || '').startsWith('split'); }

  function calculate(background, layout, size = 30, customX = 50, customY = 50) {
    const frameWidth = Math.max(2, Number(background.width) || PREVIEW_WIDTH);
    const frameHeight = Math.max(2, Number(background.height) || PREVIEW_HEIGHT);
    const short = Math.min(frameWidth, frameHeight);
    // Safe area: platforms crop edges and put their own titles/buttons there,
    // so keep 7.5% clear at the sides and 10% at the top and bottom.
    const marginX = even(frameWidth * .075);
    const marginY = even(frameHeight * .1);
    const margin = Math.min(marginX, marginY);
    if (isSplit(layout)) {
      // Presenter fills most of one half as a rounded window; the background
      // is shrunk into a 16:9 panel on the other half so nothing is covered.
      const gap = even(marginX / 3);
      const height = even(frameHeight - marginY * 2);
      const width = even(Math.min(frameWidth * .38, height * 1.1));
      const personLeft = layout === 'split-left';
      const x = even(personLeft ? marginX : frameWidth - width - marginX);
      const areaX = personLeft ? x + width + gap : marginX;
      const areaWidth = (personLeft ? frameWidth - marginX : x - gap) - areaX;
      let contentWidth = even(areaWidth);
      let contentHeight = even(contentWidth * frameHeight / frameWidth);
      if (contentHeight > height) {
        contentHeight = height;
        contentWidth = even(contentHeight * frameWidth / frameHeight);
      }
      const content = { width: contentWidth, height: contentHeight,
        x: even(areaX + (areaWidth - contentWidth) / 2), y: even((frameHeight - contentHeight) / 2) };
      return { width, height, x, y: marginY, margin, marginX, marginY, shape: 'rounded', content };
    }
    const circle = layout.startsWith('circle') || layout === 'center-bottom';
    const rounded = layout.startsWith('rounded');
    const half = layout.startsWith('half');
    const custom = layout === 'custom';
    let width = even(short * (custom ? clamp(Number(size) || 30, 8, 55) / 100 :
      half ? .48 : rounded ? .42 : .38));
    let height = even(half ? width * 1.55 : rounded ? width * 1.22 : width);
    width = even(Math.min(width, frameWidth - marginX * 2));
    height = even(Math.min(height, frameHeight - marginY * 2));
    let x = layout.endsWith('left') ? marginX : frameWidth - width - marginX;
    let y = layout.includes('top') ? marginY : frameHeight - height - marginY;
    // Tall half-body windows are vertically centred: equal space above and below.
    if (half) y = (frameHeight - height) / 2;
    if (layout === 'center-bottom') x = (frameWidth - width) / 2;
    if (custom) {
      x = frameWidth * clamp(Number.isFinite(Number(customX)) ? Number(customX) : 50, 0, 100) / 100 - width / 2;
      y = frameHeight * clamp(Number.isFinite(Number(customY)) ? Number(customY) : 50, 0, 100) / 100 - height / 2;
    }
    x = even(clamp(x, marginX, frameWidth - width - marginX));
    y = even(clamp(y, marginY, frameHeight - height - marginY));
    return { width, height, x, y, margin, marginX, marginY, shape: circle || custom ? 'circle' : half ? 'half' : 'rounded' };
  }

  // Region of the presenter video that is cut out. `aspect` is the target
  // window's height / width so the cut-out is never stretched when scaled.
  function crop(source, layout, face, aspect) {
    const kind = cropKind(layout);
    const head = kind === 'head';
    const minSide = Math.min(source.width, source.height);
    const faceWidth = face ? Number(face.width) : minSide * .16;
    const aspectHeight = Number(aspect) > 0 ? Number(aspect)
      : head ? 1 : kind === 'half' ? 1.72 : kind === 'torso' ? 1.17 : 1.3;
    const scale = { head: [1.55, .24], half: [3.5, .43], torso: [3.2, .5], shoulders: [2.7, .34] }[kind];
    const desiredWidth = Math.max(faceWidth * scale[0], minSide * scale[1]);
    const width = even(clamp(desiredWidth, 2, Math.min(source.width, source.height / aspectHeight)));
    const height = even(Math.min(source.height, width * aspectHeight));
    const centerX = face ? Number(face.x) + Number(face.width) / 2 : source.width / 2;
    const centerY = face ? Number(face.y) + Number(face.height) / 2 + height * (head ? .08 : .27)
      : source.height * (head ? .37 : .47);
    return { width, height, x: even(clamp(centerX - width / 2, 0, source.width - width)),
      y: even(clamp(centerY - height / 2, 0, source.height - height)), faceDetected: Boolean(face) };
  }

  return { PREVIEW_WIDTH, PREVIEW_HEIGHT, calculate, crop, cropKind, isSplit };
});
