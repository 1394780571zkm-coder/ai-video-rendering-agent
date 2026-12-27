const { contextBridge, ipcRenderer } = require('electron');
const call = (method, ...args) => ipcRenderer.invoke('self-media:native', method, args);
contextBridge.exposeInMainWorld('pywebview', { api: {
  get_active_document: () => call('get_active_document'),
  pick_script_file: () => call('pick_script_file'),
  reconnect_service: () => call('reconnect_service'),
},
onActiveDocumentChanged(callback) {
  if (typeof callback !== 'function') throw new TypeError('onActiveDocumentChanged 需要回调函数。');
  const listener = (_event, value) => callback(value || null);
  ipcRenderer.on('self-media:active-document-changed', listener);
  return () => ipcRenderer.removeListener('self-media:active-document-changed', listener);
} });
