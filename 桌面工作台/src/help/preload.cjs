'use strict';
const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('helper', {
  topics: () => ipcRenderer.invoke('help:topics'),
  ask: payload => ipcRenderer.invoke('help:ask', payload),
  control: (cmd, value) => ipcRenderer.send('help:control', cmd, value),
  openOnboarding: (options) => ipcRenderer.send('help:open-onboarding', options),
  listen: fn => ipcRenderer.on('help:status', (_, status) => fn(status))
});
