'use strict';
// Fox Center fuer Windows – dieselbe Oberflaeche wie auf dem Handy (index.html), hier laeuft der Unterbau.
// Design by Mr.Fox
const { app, BrowserWindow, WebContentsView, Menu, Notification, ipcMain, session, protocol, net: enet, clipboard, shell, dialog, powerSaveBlocker, nativeImage, screen } = require('electron');
const crypto = require('crypto');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const SMOKE = process.env.FOX_SMOKE || '';
app.setName('Fox Center');
if (process.platform === 'win32') app.setAppUserModelId('de.foxcenter.app');
if (SMOKE) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'foxsmoke-')));

const net = require('./net');
const { Engine, clean } = require('./engine');
const { Media, toPath, kindOfName } = require('./media');
const { Library, drives } = require('./library');

const DATA = app.getPath('userData'), THUMBS = path.join(DATA, 'thumbs');
const BUILD = parseInt(String(app.getVersion()).split('.')[1], 10) || 0;
const ICON = path.join(__dirname, 'icon.png'), ICO = path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const FFMPEG = app.isPackaged ? path.join(process.resourcesPath, 'bin', 'ffmpeg.exe') : process.env.FOX_FFMPEG || path.join(__dirname, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FoxCenter/1.0';

let win = null, engine = null, media = null, lib = null, player = null, quitting = false, blocker = -1;
const logs = [];
function log(...a) { logs.push(new Date().toISOString().slice(11, 19) + ' ' + a.map(x => (x && x.stack) || String(x)).join(' ').slice(0, 600)); if (logs.length > 200) logs.shift(); }
process.on('uncaughtException', e => log('Fehler', e));
process.on('unhandledRejection', e => log('Fehler', e));

// ---------------- Einstellungen ----------------
const cfgFile = path.join(DATA, 'fenster.json');
let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) || {}; } catch (e) { cfg = {}; }
function saveCfg() { try { fs.writeFileSync(cfgFile, JSON.stringify(cfg)); } catch (e) {} }
function sys(n) { try { return app.getPath(n); } catch (e) { return path.join(app.getPath('home'), n); } }
const std = () => SMOKE ? [path.join(DATA, 'medien')] : ['videos', 'music', 'pictures', 'downloads'].map(sys);
function folders() {
  const l = cfg.folders || std(), out = [];
  for (const f of l) if (fs.existsSync(f) && !out.some(x => x.toLowerCase() === f.toLowerCase())) out.push(f);
  return out;
}
const dirFor = kind => path.join(SMOKE ? path.join(DATA, 'medien') : kind === 'audio' ? sys('music') : sys('videos'), 'Fox Center');
function emit(name, data) { if (win && !win.isDestroyed()) win.webContents.send('fox-ev', name, data); }
function show() { if (!win || win.isDestroyed()) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

let mm = null;
async function tags(f) {
  if (!mm) mm = await import('music-metadata');
  const m = await mm.parseFile(f, { skipCovers: true, duration: false }), c = m.common;
  return { title: c.title || '', artist: c.artist || '', album: c.album || '', track: ((c.disk && c.disk.no) || 0) * 1000 + ((c.track && c.track.no) || 0), dur: Math.round((m.format.duration || 0) * 1000) };
}
async function probe(f) { const p = await media.probeInput(f, [], 10000); return p ? { dur: p.dur, w: p.video ? p.video.w : 0, h: p.video ? p.video.h : 0 } : {}; }

const api = {
  // ---- Bibliothek ----
  perm: () => ({ video: true, audio: true, image: true }), askPerm: () => {}, allFiles: () => ({ granted: true }), askAllFiles: () => {},
  scan: a => lib.scan(a.kind || 'video'),
  walk: () => lib.deep(SMOKE ? [path.join(DATA, 'medien')] : drives()),
  folders: () => ({ list: folders(), own: !!cfg.folders }),
  async addFolder(a) {
    let d = SMOKE ? a.path : ''; if (!d) { const r = await dialog.showOpenDialog(win, { title: 'Ordner mit Filmen, Musik oder Bildern wählen', properties: ['openDirectory'] }); if (r.canceled || !r.filePaths[0]) return { canceled: true }; d = r.filePaths[0]; }
    cfg.folders = folders().filter(x => x.toLowerCase() !== d.toLowerCase()).concat(d); saveCfg(); lib.fresh(); return { path: d };
  },
  delFolder(a) { cfg.folders = folders().filter(x => x !== a.path); saveCfg(); lib.fresh(); },
  async thumb(a) {
    const f = toPath(String(a.uri || '')), k = kindOfName(f); if (!f || !k) throw new Error('kein Bild');
    const st = await fs.promises.stat(f), w = Math.min(1000, +a.w || 480), h = Math.min(1000, +a.h || 270), out = path.join(THUMBS, crypto.createHash('md5').update(f + '|' + st.mtimeMs + '|' + w + 'x' + h).digest('hex') + '.jpg');
    if (fs.existsSync(out)) return { path: out };
    fs.mkdirSync(THUMBS, { recursive: true });
    if (k === 'image' && process.platform === 'win32') { try { const im = await nativeImage.createThumbnailFromPath(f, { width: w, height: h }); if (!im.isEmpty()) { await fs.promises.writeFile(out, im.toJPEG(84)); return { path: out }; } } catch (e) {} }
    const tmp = out.replace(/\.jpg$/, '.' + crypto.randomBytes(3).toString('hex') + '.tmp.jpg');
    if (!await media.still(f, tmp, w, h, k)) { fs.rmSync(tmp, { force: true }); throw new Error('kein Bild'); }
    fs.renameSync(tmp, out); return { path: out };
  },
  async openWith(a) {
    const u = String(a.url || ''), f = toPath(u);
    if (f) { if (!fs.existsSync(f)) throw new Error('Datei nicht gefunden'); if (!kindOfName(f)) { shell.showItemInFolder(path.resolve(f)); return; } const e = await shell.openPath(path.resolve(f)); if (e) throw new Error(e); return; }
    if (!/^https?:\/\//i.test(u)) throw new Error('Diese Adresse geht nicht'); await shell.openExternal(u);
  },
  clip: () => ({ text: clipboard.readText().slice(0, 4000) }),

  // ---- Netzwerk ----
  async req(a) {
    const h = Object.assign({ 'User-Agent': UA }, a.headers || {});
    const r = await net.open(String(a.url || ''), { method: a.method || 'GET', headers: h, body: a.body == null ? undefined : String(a.body), connect: +a.timeout || 20000, idle: +a.timeout || 20000 });
    const b = await net.readAll(r, +a.max || 40000000), type = String(r.headers['content-type'] || ''), cs = (/charset=["']?([\w-]+)/i.exec(type) || [])[1] || 'utf-8';
    let text; try { text = new TextDecoder(cs).decode(b); } catch (e) { text = b.toString('utf8'); }
    return { status: r.status, url: r.url, type, text };
  },
  // DLNA/UPnP-Mediaserver im WLAN suchen, ueber jede Netzwerkkarte
  ssdp(a) {
    return new Promise(ok => {
      const found = new Map(), socks = [], nets = [];
      for (const l of Object.values(os.networkInterfaces())) for (const x of l || []) if (x.family === 'IPv4' && !x.internal) nets.push(x.address);
      for (const ip of nets.length ? nets : ['0.0.0.0']) {
        const s = dgram.createSocket({ type: 'udp4', reuseAddr: true }); socks.push(s); s.on('error', e => log('ssdp', e));
        s.on('message', m => { const o = {}; for (const l of m.toString('utf8').split('\r\n')) { const k = l.indexOf(':'); if (k > 0) o[l.slice(0, k).trim().toLowerCase()] = l.slice(k + 1).trim(); } if (o.location && !found.has(o.location)) found.set(o.location, { location: o.location, server: o.server || '', st: o.st || o.nt || '' }); });
        s.bind(0, ip, () => { for (const st of ['urn:schemas-upnp-org:device:MediaServer:1', 'ssdp:all']) { const b = Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ' + st + '\r\n\r\n'); for (let i = 0; i < 2; i++) s.send(b, 1900, '239.255.255.250', () => {}); } });
      }
      setTimeout(() => { for (const s of socks) { try { s.close(); } catch (e) {} } ok({ devices: Array.from(found.values()) }); }, Math.min(10000, +a.timeout || 3500));
    });
  },

  // ---- Downloads ----
  async dlStart(a) {
    if (!/^https?:\/\//i.test(a.url || '')) throw new Error('Diese Adresse lässt sich nicht laden.');
    const n = String(a.name || 'Video.mp4'), ext = path.extname(n).slice(1), kind = a.kind === 'audio' ? 'audio' : 'video';
    const id = await engine.add({ url: a.url, name: clean(ext ? n.slice(0, -ext.length - 1) : n) || 'Fox Center', ext: ext || (kind === 'audio' ? 'mp3' : 'mp4'), kind, headers: Object.assign({ 'User-Agent': UA }, a.headers || {}), parts: 4 });
    return { id, file: n };
  },
  dlList(a) {
    const st = { run: 'run', merge: 'run', wait: 'wait', pause: 'wait', error: 'fail', done: 'done' };
    return { items: (a.ids || []).map(id => {
      const j = engine.find(String(id)); if (!j) return { id, state: 'gone' };
      if (j.state === 'done' && !fs.existsSync(j.path)) { engine.remove(j.id, false); return { id, state: 'gone' }; }
      return { id, state: st[j.state] || 'pend', got: engine.doneBytes(j), size: engine.totalBytes(j), reason: j.code, error: j.error, uri: j.state === 'done' ? pathToFileURL(j.path).href : '' };
    }) };
  },
  async dlRemove(a) {
    const j = engine.find(String(a.id)); if (!j) return;
    if (j.state === 'done') { if (fs.existsSync(j.path)) await shell.trashItem(path.resolve(j.path)); engine.remove(j.id, false); lib.fresh(); } else engine.cancel(j.id);
  },
  async dlFolder() { const d = dirFor('video'); fs.mkdirSync(d, { recursive: true }); const e = await shell.openPath(d); if (e) throw new Error(e); },
  sysInfo: () => ({ text: 'Windows ' + os.release() + ' · Fox Center ' + app.getVersion() + (fs.existsSync(FFMPEG) ? '' : ' · ffmpeg fehlt'), log: logs.slice(-60).join('\n') }),
  play: a => openPlayer(a),

  // ---- Update ----
  'upd-info': () => ({ versionCode: String(BUILD), versionName: app.getVersion() }),
  async 'upd-download'(a) {
    if (!/^https:\/\/github\.com\/Djlover007\/Fox-Center\/releases\/download\//i.test(a.url || '')) throw new Error('Unbekannte Update-Adresse');
    const f = path.join(app.getPath('temp'), 'FoxCenter-Setup.exe'), r = await net.open(a.url, { identity: true, idle: 60000 });
    if (r.status !== 200) { r.abort(); throw new Error('Server antwortet mit ' + r.status); }
    const total = net.contentLength(r.headers), h = crypto.createHash('sha256'), fh = await fs.promises.open(f, 'w'); let got = 0, last = -1;
    try { for await (const c of r.stream) { await fh.write(c); h.update(c); got += c.length; const p = total > 0 ? Math.floor(got * 100 / total) : 0; if (p !== last) { last = p; emit('upd-progress', { percent: p }); } } } finally { await fh.close(); }
    if (total > 0 && got !== total) throw new Error('Download unvollständig');
    const want = (/^sha256:([0-9a-f]{64})$/i.exec(a.digest || '') || [])[1];
    if (want && want.toLowerCase() !== h.digest('hex')) { fs.unlinkSync(f); throw new Error('Die Datei ist beschädigt angekommen. Versuch es nochmal.'); }
    api.setup = f;
  },
  'upd-install'() {
    if (process.platform !== 'win32' || !api.setup) throw new Error('Kein Update geladen');
    spawn(api.setup, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    quitting = true; setTimeout(() => app.quit(), 500);
  }
};

// ---------------- Player ueber der Oberflaeche ----------------
function openPlayer(a) {
  closePlayer();
  return new Promise(ok => {
    const items = (a.items || []).filter(x => x && x.url), start = Math.max(0, Math.min(items.length - 1, +a.index || 0)); if (!items.length) throw new Error('Nichts zum Abspielen');
    const v = new WebContentsView({ webPreferences: { partition: 'fox-player', preload: path.join(__dirname, 'player-preload.js'), sandbox: true, contextIsolation: true, webSecurity: false, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false } });
    const p = player = { view: v, items, headers: a.headers || {}, live: !!a.live, engine: a.engine, index: start, ok, res: items.map(() => ({ pos: 0, dur: 0, ended: false })), ids: [] };
    v.setBackgroundColor('#000000'); win.contentView.addChildView(v); fitPlayer();
    const wc = v.webContents; wc.setWindowOpenHandler(() => ({ action: 'deny' })); wc.on('will-navigate', e => e.preventDefault());
    wc.on('enter-html-full-screen', fitPlayer); wc.on('leave-html-full-screen', fitPlayer);
    wc.on('render-process-gone', () => { if (player === p) closePlayer(); });
    wc.loadURL('fox://app/player.html').then(() => { if (player === p) wc.focus(); }).catch(() => {});
  });
}
function fitPlayer() { if (!player || !win || win.isDestroyed()) return; const [w, h] = win.getContentSize(); player.view.setBounds({ x: 0, y: 0, width: w, height: h }); }
function closePlayer() {
  const p = player; if (!p) return; player = null;
  if (win && !win.isDestroyed()) { try { win.contentView.removeChildView(p.view); } catch (e) {} if (win.isFullScreen()) win.setFullScreen(false); win.webContents.focus(); }
  try { p.view.webContents.close(); } catch (e) {}
  p.ok({ index: p.index, items: p.res });
}
function setupPlayerSession(ses) {
  serve(ses, ['player.html', 'hls.min.js']);
  // Streams mit eigenen Kopfzeilen (User-Agent, Referer, Anmeldung)
  ses.webRequest.onBeforeSendHeaders((d, cb) => {
    const h = d.requestHeaders; if (!player || !/^https?:/i.test(d.url) || d.url.startsWith(media.base)) return cb({ requestHeaders: h });
    delete h.Origin; for (const k of Object.keys(player.headers)) { for (const o of Object.keys(h)) if (o.toLowerCase() === k.toLowerCase()) delete h[o]; h[k] = String(player.headers[k]); } cb({ requestHeaders: h });
  });
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'fullscreen')); ses.setPermissionCheckHandler((wc, perm) => perm === 'fullscreen');
}

// ---------------- Fortschritt und Fertig-Meldung ----------------
function finished(j) {
  lib.fresh(); if (SMOKE || !Notification.isSupported() || (win && win.isVisible() && win.isFocused())) return;
  const n = new Notification({ title: 'Download fertig', body: path.basename(j.path), icon: ICON }); n.on('click', show); n.show();
}
function onSum(s) {
  if (win && !win.isDestroyed()) win.setProgressBar(s.running ? (s.total > 0 ? Math.min(1, s.done / s.total) : 2) : -1, { mode: s.running && !(s.total > 0) ? 'indeterminate' : 'normal' });
  if (s.running && blocker < 0) blocker = powerSaveBlocker.start('prevent-app-suspension'); else if (!s.running && blocker >= 0) { powerSaveBlocker.stop(blocker); blocker = -1; }
}

// ---------------- Fenster ----------------
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8' };
const FILES = { 'index.html': 'app/index.html', 'hls.min.js': 'app/hls.min.js', 'player.html': 'player.html' };
function serve(ses, names) {
  ses.protocol.handle('fox', async req => {
    const u = new URL(req.url), n = u.pathname.replace(/^\/+/, ''); if (u.host !== 'app' || !names.includes(n)) return new Response('', { status: 404 });
    return new Response(await fs.promises.readFile(path.join(__dirname, FILES[n])), { headers: { 'Content-Type': TYPES[n.split('.').pop()] } });
  });
}
function onScreen(b) {
  if (!b || !(b.width > 300)) return {};
  return screen.getAllDisplays().some(d => b.x < d.bounds.x + d.bounds.width - 60 && b.x + b.width > d.bounds.x + 60 && b.y >= d.bounds.y - 10 && b.y < d.bounds.y + d.bounds.height - 60) ? b : { width: b.width, height: b.height };
}
function createWindow() {
  const b = onScreen(cfg.win);
  win = new BrowserWindow({ width: b.width || 1280, height: b.height || 820, x: b.x, y: b.y, minWidth: 420, minHeight: 560, title: 'Fox Center', icon: ICO, show: false, backgroundColor: '#0c0c0f', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, autoplayPolicy: 'no-user-gesture-required' } });
  win.setMenu(null); if (cfg.max) win.maximize(); win.once('ready-to-show', () => win.show());
  const wc = win.webContents; wc.on('will-navigate', e => e.preventDefault());
  wc.setWindowOpenHandler(d => { if (/^https?:/i.test(d.url)) shell.openExternal(d.url); return { action: 'deny' }; });
  wc.on('before-input-event', (e, k) => { if (k.type !== 'keyDown') return; if (k.key === 'F12' && k.control) wc.toggleDevTools(); if (k.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); } });
  wc.on('context-menu', (e, p) => { if (p.isEditable) Menu.buildFromTemplate([{ label: 'Ausschneiden', role: 'cut' }, { label: 'Kopieren', role: 'copy' }, { label: 'Einfügen', role: 'paste' }, { label: 'Alles auswählen', role: 'selectAll' }]).popup({ window: win }); });
  wc.on('render-process-gone', (e, d) => { log('Oberflaeche weg', d.reason); if (!quitting) setTimeout(() => { if (win && !win.isDestroyed()) win.reload(); }, 800); });
  // Zurueck-Taste an der Maus
  win.on('app-command', (e, c) => { if (c !== 'browser-backward') return; e.preventDefault(); if (player) player.view.webContents.executeJavaScript('back()').catch(() => {}); else wc.executeJavaScript('window.foxBack&&foxBack()').catch(() => {}); });
  win.on('resize', fitPlayer);
  win.on('close', e => {
    if (!win.isMinimized() && !win.isFullScreen()) { cfg.max = win.isMaximized(); if (!cfg.max) cfg.win = win.getBounds(); saveCfg(); }
    if (!quitting && !SMOKE && engine.sum().running) {
      const r = dialog.showMessageBoxSync(win, { type: 'question', title: 'Fox Center', message: 'Es laufen noch Downloads.', detail: 'Sie gehen beim nächsten Start von Fox Center an derselben Stelle weiter.', buttons: ['Beenden', 'Abbrechen'], defaultId: 1, cancelId: 1 }); if (r === 1) { e.preventDefault(); return; }
    }
    quitting = true; closePlayer();
  });
  win.on('closed', () => { win = null; app.quit(); });
  win.loadURL('fox://app/index.html');
}

// ---------------- Start ----------------
protocol.registerSchemesAsPrivileged([{ scheme: 'fox', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', show);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { if (engine) engine.close(); if (media) media.stop(); });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const def = session.defaultSession; net.init({ session: session.fromPartition('fox-net'), net: enet });
    def.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'));
    serve(def, ['index.html']); setupPlayerSession(session.fromPartition('fox-player'));
    media = new Media({ ffmpeg: FFMPEG, log, allow: f => !!kindOfName(f) || path.dirname(f) === THUMBS }); await media.start();
    lib = new Library({ cacheFile: path.join(DATA, 'medien.json'), folders, probe, tags });
    engine = new Engine({ stateFile: path.join(DATA, 'downloads.json'), ffmpeg: FFMPEG, tmpDir: path.join(DATA, 'temp'), dirFor, done: finished }); engine.on('sum', onSum); engine.schedule();

    ipcMain.on('fox-base', e => { e.returnValue = win && e.sender === win.webContents ? media.base : ''; });
    ipcMain.handle('fox', async (e, m, a) => {
      if (!win || e.sender !== win.webContents || !Object.prototype.hasOwnProperty.call(api, m) || typeof api[m] !== 'function') return { __err: 'Diese Funktion gibt es nicht' };
      try { return (await api[m](a || {})) || {}; } catch (x) { return { __err: String((x && x.message) || x) }; }
    });
    const mine = e => player && e.sender === player.view.webContents;
    ipcMain.handle('fox-player-init', e => mine(e) ? { index: player.index, live: player.live, items: player.items.map(x => ({ title: String(x.title || x.name || ''), subtitle: String(x.subtitle || ''), start: +x.start || 0 })) } : { items: [] });
    ipcMain.handle('fox-player-plan', async (e, i, o) => {
      if (!mine(e)) return { err: 'zu' }; const p = player, x = p.items[i]; if (!x) return { err: 'zu' };
      try {
        const id = p.ids[i] || (p.ids[i] = media.add(x, p.headers)); if (x.sub) media.src.get(id).sub = x.sub;
        const r = await media.plan(id, { type: x.type, live: p.live && !toPath(x.url) && kindOfName(new URL(x.url).pathname) !== 'audio', force: !!o.force });
        return Object.assign(r, { id, vtt: media.base + '/vtt/' + id, ext: !!x.sub });
      } catch (er) { return { err: String(er.message || er) }; }
    });
    ipcMain.handle('fox-player-key', (e, i, t, full) => mine(e) && player.ids[i] ? media.keyAt(player.ids[i], +t || 0, !!full).catch(() => +t || 0) : +t || 0);
    ipcMain.on('fox-player', (e, c, i, a) => {
      if (!mine(e)) return;
      if (c === 'close') closePlayer(); else if (c === 'index' && player.items[i]) player.index = i; else if (c === 'pos' && player.res[i] && a) player.res[i] = { pos: Math.round(+a.pos || 0), dur: Math.round(+a.dur || 0), ended: !!a.ended };
    });
    createWindow();
    if (SMOKE) require('./smoke')({ app, api, engine, lib, media, FFMPEG, DATA, cfg, out: SMOKE, get win() { return win; }, get player() { return player; } });
  });
}
