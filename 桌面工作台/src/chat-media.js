/* Image drafts are scoped to the same conversation identity as text drafts. */
window.chatMedia = (() => {
  const drafts = new Map();
  const bindings = new Map();
  const get = (key) => drafts.get(key) || [];
  const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  function render(inputId) {
    const binding = bindings.get(inputId);
    if (!binding) return;
    const key = binding.key();
    binding.tray.replaceChildren();
    get(key).forEach((item, index) => {
      const card = document.createElement('div');
      const img = document.createElement('img');
      img.src = item.dataUrl; img.alt = item.name;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = '×'; remove.title = `移除${item.name}`;
      remove.onclick = () => { drafts.set(key, get(key).filter((_, i) => i !== index)); render(inputId); };
      card.append(img, remove); binding.tray.append(card);
    });
    binding.tray.hidden = !get(key).length;
  }
  async function add(inputId, files) {
    const binding = bindings.get(inputId), key = binding.key();
    for (const file of files) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { showToast('支持粘贴 PNG、JPEG 和 WebP 图片'); continue; }
      if (get(key).length >= 12 || file.size > 10 * 1024 * 1024 || get(key).reduce((n, item) => n + item.dataUrl.length * .75, 0) + file.size > 30 * 1024 * 1024) { showToast('最多 12 张图片，单张不超过 10MB，合计不超过 30MB'); break; }
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
      drafts.set(key, [...get(key), { name: file.name || '粘贴图片', dataUrl }]);
    }
    render(inputId);
  }
  function bind(inputId, key) {
    const input = document.getElementById(inputId);
    const tray = document.createElement('div'); tray.className = 'chat-image-drafts'; tray.hidden = true;
    input.after(tray);
    const chooser = document.createElement('input'); chooser.type = 'file'; chooser.accept = 'image/png,image/jpeg,image/webp'; chooser.multiple = true; chooser.hidden = true;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'chat-add-image'; button.textContent = '＋ 图片'; button.title = '也可以在输入框按 Ctrl+V 粘贴图片';
    button.onclick = () => { if (!input.disabled) chooser.click(); };
    chooser.onchange = () => { add(inputId, [...chooser.files]).catch((error) => showToast(error.message)); chooser.value = ''; };
    input.parentElement.append(chooser); input.parentElement.querySelector('.chat-composer-footer')?.prepend(button);
    bindings.set(inputId, { key, tray });
    input.addEventListener('paste', (event) => {
      const files = [...(event.clipboardData?.items || [])].filter((item) => item.kind === 'file' && item.type.startsWith('image/')).map((item) => item.getAsFile()).filter(Boolean);
      if (!files.length || input.disabled) return;
      event.preventDefault();
      const text = event.clipboardData.getData('text/plain');
      if (text) input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
      add(inputId, files).catch((error) => showToast(error.message));
    });
  }
  function markup(images = []) {
    return images.length ? `<div class="chat-message-images">${images.map((item) => {
      const src = item.dataUrl || (item.path ? atomicPathToPreviewUrl(item.path) : '');
      return /^(data:image\/(png|jpeg|webp);base64,|file:)/i.test(src) ? `<a href="${escape(src)}" target="_blank"><img src="${escape(src)}" alt="${escape(item.name || '用户附图')}" loading="lazy"></a>` : '';
    }).join('')}</div>` : '';
  }
  function restore(key, images) {
    if (images.length) drafts.set(key, [...images, ...get(key)]);
    for (const id of bindings.keys()) render(id);
  }
  return { get, add, render, bind, markup, restore, clear: (key) => { drafts.delete(key); for (const id of bindings.keys()) render(id); } };
})();
