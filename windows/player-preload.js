'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('FoxPlayer', {
  init: () => ipcRenderer.invoke('fox-player-init'),
  plan: (i, o) => ipcRenderer.invoke('fox-player-plan', i, o || {}),
  keyAt: (i, t, full) => ipcRenderer.invoke('fox-player-key', i, t, !!full),
  send: (c, i, a) => ipcRenderer.send('fox-player', c, i, a)
});
