'use strict';
const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('onboarding', {
  finish: (reason) => ipcRenderer.send('help:onboarding-done', reason),
  listen: (fn) => ipcRenderer.on('help:onboarding-mode', (_, payload) => fn(payload))
});
