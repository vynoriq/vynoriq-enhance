const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('vy', {
  sysInfo: () => ipcRenderer.invoke('sys-info'),
  pickVideos: () => ipcRenderer.invoke('pick-videos'),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  pathOf: (file) => webUtils.getPathForFile(file),
  loadVideo: (file) => ipcRenderer.invoke('load-video', file),
  frame: (file, t, w) => ipcRenderer.invoke('frame', { file, t, w }),
  plan: (info, opts) => ipcRenderer.invoke('plan', { info, opts }),
  outPath: (dir, name) => ipcRenderer.invoke('out-path', { dir, name }),
  start: (x) => ipcRenderer.invoke('start', x),
  preview: (x) => ipcRenderer.invoke('preview', x),
  cancel: () => ipcRenderer.invoke('cancel'),
  openPath: (p) => ipcRenderer.invoke('open-path', p),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  licenses: () => ipcRenderer.invoke('licenses'),
  update: { status: () => ipcRenderer.invoke('up-status'), check: () => ipcRenderer.invoke('up-check'), install: () => ipcRenderer.invoke('up-install'), setAuto: (v) => ipcRenderer.invoke('up-auto', v === true) },
  resume: () => ipcRenderer.invoke('resume'),
  sendSession: (s) => ipcRenderer.send('session', s),
  on: (ch, fn) => { if (['progress', 'menu-open', 'menu-licences', 'update', 'save-session'].includes(ch)) ipcRenderer.on(ch, (_e, d) => fn(d)); },
});
