'use strict';

const { contextBridge, ipcRenderer } = require('electron');

let info = {
  apiBase: '',
  token: '',
  version: '1.0.0',
  platform: process.platform,
  isPackaged: false,
};
try {
  info = ipcRenderer.sendSync('bridge:init') || info;
} catch {
  /* fall back to defaults */
}

contextBridge.exposeInMainWorld('for4chies', {
  apiBase: info.apiBase,
  token: info.token,
  version: info.version,
  platform: info.platform,
  isPackaged: info.isPackaged,
  saveExport: (options) => ipcRenderer.invoke('export:save', options),
  revealPath: (targetPath) => ipcRenderer.invoke('path:reveal', targetPath),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  onUpdaterStatus: (callback) => {
    const listener = (_event, status) => {
      try {
        callback(status);
      } catch {
        /* ignore renderer errors */
      }
    };
    ipcRenderer.on('updater:status', listener);
    return () => ipcRenderer.removeListener('updater:status', listener);
  },
});
