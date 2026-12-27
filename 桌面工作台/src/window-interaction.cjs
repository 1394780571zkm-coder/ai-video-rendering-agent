'use strict';

// Windows sends these once per native move/resize gesture, not once per pixel.
const ENTER_SIZE_MOVE = 0x0231;
const EXIT_SIZE_MOVE = 0x0232;

function attachWindowInteraction(window, { getWebContents, onChange = () => {}, platform = process.platform } = {}) {
  let active = false;
  const update = (value) => {
    if (active === value) return;
    active = value;
    onChange(active);
    if (window.isDestroyed()) return;
    for (const contents of getWebContents()) {
      if (!contents || contents.isDestroyed() || !contents.getURL()) continue;
      // Only our own loaded workspace pages receive this fixed, data-free script.
      contents.executeJavaScript(`(() => {
        window.__workbenchWindowInteracting = ${active};
        document.documentElement.classList.toggle('native-window-interaction', ${active});
        window.dispatchEvent(new Event('workbench:window-interaction'));
      })()`).catch(() => {});
    }
  };
  const enter = () => update(true);
  const exit = () => update(false);
  const dispose = () => {
    if (!window.isDestroyed() && platform === 'win32') {
      window.unhookWindowMessage(ENTER_SIZE_MOVE);
      window.unhookWindowMessage(EXIT_SIZE_MOVE);
    }
    window.removeListener('blur', exit);
    update(false);
  };
  if (platform === 'win32') {
    window.hookWindowMessage(ENTER_SIZE_MOVE, enter);
    window.hookWindowMessage(EXIT_SIZE_MOVE, exit);
  }
  window.on('blur', exit);
  window.once('closed', dispose);
  return { get active() { return active; }, dispose };
}

module.exports = { attachWindowInteraction };
