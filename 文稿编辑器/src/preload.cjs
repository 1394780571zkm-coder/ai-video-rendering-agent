'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

function invoke(channel) {
  return (payload) => ipcRenderer.invoke(channel, payload);
}

contextBridge.exposeInMainWorld('writerApi', Object.freeze({
  bootstrap: invoke('writer:bootstrap'),
  selectProject: invoke('writer:selectProject'),
  createProject: invoke('writer:createProject'),
  deleteProject: invoke('writer:deleteProject'),
  saveDocument: invoke('writer:saveDocument'),
  proofreadText: invoke('writer:proofreadText'),
  polishText: invoke('writer:polishText'),
  listPolishReferences: invoke('writer:listPolishReferences'),
  getPolishReference: invoke('writer:getPolishReference'),
  addPolishReferences: invoke('writer:addPolishReferences'),
  importPolishReferenceDialog: invoke('writer:importPolishReferenceDialog'),
  updatePolishReference: invoke('writer:updatePolishReference'),
  deletePolishReference: invoke('writer:deletePolishReference'),
  listPolishCopies: invoke('writer:listPolishCopies'),
  savePolishCopy: invoke('writer:savePolishCopy'),
  deletePolishCopy: invoke('writer:deletePolishCopy'),
  getOutline: invoke('writer:getOutline'),
  saveOutline: invoke('writer:saveOutline'),
  openOutlineWindow: invoke('writer:openOutlineWindow'),
  closeOutlineWindow: invoke('writer:closeOutlineWindow'),
  appendOutline: invoke('writer:appendOutline'),
  onOutlineChanged(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('writer:outline-changed', listener);
    return () => ipcRenderer.removeListener('writer:outline-changed', listener);
  },
  onAppendOutline(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('writer:append-outline', listener);
    return () => ipcRenderer.removeListener('writer:append-outline', listener);
  },
  finalizeUnit: invoke('writer:finalizeUnit'),
  prepareUnit: invoke('writer:prepareUnit'),
  listUnitTasks: invoke('writer:listUnitTasks'),
  retryUnitTask: invoke('writer:retryUnitTask'),
  cancelUnitTask: invoke('writer:cancelUnitTask'),
  refineImageProduct: invoke('writer:refineImageProduct'),
  attachUnitMaterial: invoke('writer:attachUnitMaterial'),
  confirmSelectionIntent: invoke('writer:confirmSelectionIntent'),
  deleteSelectionIntent: invoke('writer:deleteSelectionIntent'),
  listSharedAssets: invoke('writer:listSharedAssets'),
  addSharedAssets: invoke('writer:addSharedAssets'),
  removeSharedAsset: invoke('writer:removeSharedAsset'),
  getUnitCanvas: invoke('writer:getUnitCanvas'),
  saveUnitCanvas: invoke('writer:saveUnitCanvas'),
  importUnitCanvasFiles: invoke('writer:importUnitCanvasFiles'),
  listAtomicSkills: invoke('writer:listAtomicSkills'),
  saveClipboardImage: invoke('writer:saveClipboardImage'),
  switchToEditingWorkbench: invoke('workspace:writer:switch-to-editing-workbench'),
  pathForDroppedFile(file) {
    return webUtils.getPathForFile(file);
  },
  analyzeElements: invoke('writer:analyzeElements'),
  saveElementPlan: invoke('writer:saveElementPlan'),
  generateElement: invoke('writer:generateElement'),
  saveSettings: invoke('writer:saveSettings'),
  refreshCodex: invoke('writer:refreshCodex'),
  loginCodex: invoke('writer:loginCodex'),
  openPath: invoke('writer:openPath'),
  openExternal: invoke('writer:openExternal'),
  minimize: invoke('writer:minimize'),
  toggleMaximize: invoke('writer:toggleMaximize'),
  close: invoke('writer:close'),
  publishActiveDocument(payload) {
    ipcRenderer.send('writer:active-document-changed', payload || {});
  },
  onProgress(callback) {
    if (typeof callback !== 'function') throw new TypeError('onProgress 需要回调函数。');
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('writer:progress', listener);
    return () => ipcRenderer.removeListener('writer:progress', listener);
  },
  onCodexStatus(callback) {
    if (typeof callback !== 'function') throw new TypeError('onCodexStatus 需要回调函数。');
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('writer:codexStatus', listener);
    return () => ipcRenderer.removeListener('writer:codexStatus', listener);
  },
  onUnitTaskEvent(callback) {
    if (typeof callback !== 'function') throw new TypeError('onUnitTaskEvent 需要回调函数。');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('writer:unitTaskEvent', listener);
    return () => ipcRenderer.removeListener('writer:unitTaskEvent', listener);
  },
  onOpenUnitCanvas(callback) {
    if (typeof callback !== 'function') throw new TypeError('onOpenUnitCanvas 需要回调函数。');
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('writer:open-unit-canvas', listener);
    return () => ipcRenderer.removeListener('writer:open-unit-canvas', listener);
  },
  onSelectProjectFromHost(callback) {
    if (typeof callback !== 'function') throw new TypeError('onSelectProjectFromHost 需要回调函数。');
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('writer:select-project-from-host', listener);
    return () => ipcRenderer.removeListener('writer:select-project-from-host', listener);
  },
  onNarrationApplied(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('writer:narration-applied', listener);
    return () => ipcRenderer.removeListener('writer:narration-applied', listener);
  },
  onProjectDeletedFromHost(callback) {
    if (typeof callback !== 'function') throw new TypeError('onProjectDeletedFromHost 需要回调函数。');
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('writer:project-deleted-from-host', listener);
    return () => ipcRenderer.removeListener('writer:project-deleted-from-host', listener);
  },
}));
