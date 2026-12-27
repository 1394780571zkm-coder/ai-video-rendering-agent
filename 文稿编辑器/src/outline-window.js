'use strict';
const parameters = new URLSearchParams(location.search);
const project = { id: parameters.get('projectId'), name: parameters.get('name') || '项目大纲' };
let allowClose = false;
const editor = window.createOutlineEditor({
  nativeWindow: true,
  getProject: () => project,
  notify: (message) => {
    const status = document.getElementById('outlineSaveState');
    if (!status.textContent.startsWith('保存失败：')) status.textContent = message;
  },
  insertText: () => window.writerApi.appendOutline({ projectId: project.id }).catch((error) => {
    document.getElementById('outlineSaveState').textContent = error.message;
  }),
});
editor.open();
window.outlineWindowEditor = editor;
window.addEventListener('beforeunload', (event) => {
  if (allowClose || !editor.hasPending()) return;
  event.preventDefault(); event.returnValue = '';
  editor.flush().then((success) => {
    if (!success) return;
    allowClose = true; window.writerApi.closeOutlineWindow();
  });
});
