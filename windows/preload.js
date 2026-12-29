'use strict';
// Gibt der Oberflaeche (index.html) unter Windows dieselben Funktionen wie auf dem Handy.
const { contextBridge, ipcRenderer } = require('electron');
const subs = {};
ipcRenderer.on('fox-ev', (e, name, data) => { (subs[name] || []).slice().forEach(f => { try { f(data); } catch (x) {} }); });
const call = m => a => ipcRenderer.invoke('fox', m, a || {}).then(r => { if (r && r.__err) throw new Error(r.__err); return r || {}; });
const listen = pre => (name, f) => {
  const k = pre + name, l = subs[k] || (subs[k] = []); l.push(f);
  return Promise.resolve({ remove: () => { const i = l.indexOf(f); if (i >= 0) l.splice(i, 1); return Promise.resolve(); } });
};
const plugin = (pre, names) => { const o = { addListener: listen(pre) }; for (const n of names) o[n] = call(pre + n); return o; };
const base = ipcRenderer.sendSync('fox-base');
contextBridge.exposeInMainWorld('FOX_WIN', { on: true });
contextBridge.exposeInMainWorld('Capacitor', {
  isNativePlatform: () => true,
  getPlatform: () => 'windows',
  convertFileSrc: p => {
    p = String(p || ''); if (/^https?:/i.test(p)) return p;
    if (/^file:/i.test(p)) { const u = new URL(p); p = decodeURIComponent(u.pathname); if (u.host) p = '\\\\' + u.host + p.replace(/\//g, '\\'); else if (/^\/[a-z]:/i.test(p)) p = p.slice(1).replace(/\//g, '\\'); }
    return base + '/file/' + encodeURIComponent(p);
  },
  Plugins: {
    Center: plugin('', ['perm', 'askPerm', 'scan', 'thumb', 'allFiles', 'askAllFiles', 'walk', 'req', 'ssdp', 'openWith', 'play', 'dlStart', 'dlList', 'dlRemove', 'dlFolder', 'folders', 'addFolder', 'delFolder', 'clip', 'sysInfo']),
    Updater: plugin('upd-', ['info', 'download', 'install'])
  }
});
