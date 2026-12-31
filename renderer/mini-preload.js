// 系统悬浮小窗 preload：与主窗口相同的隔离配置
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mini', {
  onMiniLoad: cb => ipcRenderer.on('mini:load', (e, s) => cb(s)),
  onMiniStream: cb => ipcRenderer.on('mini:stream', (e, p) => cb(p)),
  onMiniToggle: cb => ipcRenderer.on('mini:toggle', () => cb()),
  onMiniSeek: cb => ipcRenderer.on('mini:seek', (e, t) => cb(t)),
  event: ev => ipcRenderer.send('mini:event', ev)
});
