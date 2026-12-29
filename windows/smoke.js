'use strict';
// Selbsttest der fertigen Windows-App (laeuft beim Bauen auf einem echten Windows).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');
const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = async function (x) {
  const res = [], t0 = Date.now(), shots = process.env.FOX_SHOTS || ''; let bad = 0;
  const ok = (n, c, d) => { res.push((c ? 'ok    ' : 'FEHLT ') + n + (d !== undefined && d !== '' ? '  | ' + String(d).slice(0, 260) : '')); if (!c) bad++; };
  const end = () => { res.push((bad ? bad + ' FEHLER' : 'ALLES GUT') + ' nach ' + Math.round((Date.now() - t0) / 1000) + ' s'); if (bad) res.push(x.api.sysInfo().log); fs.writeFileSync(x.out, JSON.stringify(res, null, 1)); x.app.exit(bad ? 1 : 0); };
  const kill = setTimeout(() => { ok('Zeit', false, 'abgelaufen'); end(); }, 230000);
  const shot = async (n, wc) => { if (!shots) return; try { fs.writeFileSync(path.join(shots, n + '.png'), (await wc.capturePage()).toPNG()); } catch (e) {} };
  const until = async (f, ms, step) => { const e = Date.now() + (ms || 20000); for (;;) { let v = null; try { v = await f(); } catch (er) { v = null; } if (v) return v; if (Date.now() > e) return null; await sleep(step || 120); } };
  try {
    // ---- Testdaten ----
    const M = path.join(x.DATA, 'medien'), S = path.join(M, 'Filme ä & Co'); fs.mkdirSync(S, { recursive: true });
    const ff = a => { const r = spawnSync(x.FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y'].concat(a), { cwd: S, windowsHide: true }); return r.error ? String(r.error) : r.status === 0 ? '' : String(r.stderr).slice(0, 300) || 'Code ' + r.status; };
    const V = ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=40'], A = f => ['-f', 'lavfi', '-i', 'sine=frequency=' + f + ':duration=40'];
    fs.writeFileSync(path.join(S, 'u.srt'), '1\n00:00:01,000 --> 00:00:30,000\nHallo Fuchs\n');
    let e = ff(V.concat(A(330), ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '50', '-c:a', 'aac', '-movflags', '+faststart', 'Fuchsfilm (2024).mp4'])); ok('ffmpeg startet', !e, e);
    e = ff(V.concat(A(440), ['-c:v', 'mpeg4', '-c:a', 'ac3', 'Alte Serie S01E01.avi'])) || ff(V.concat(['-c:v', 'mpeg2video', '-b:v', '2M', 'Alte Serie S01E02.mpg'])) || ff(['-i', 'Fuchsfilm (2024).mp4'].concat(A(550), ['-i', 'u.srt', '-map', '0:v', '-map', '0:a', '-map', '1:a', '-map', '2:s', '-c:v', 'copy', '-c:a', 'ac3', '-c:s', 'srt', '-metadata:s:a:0', 'language=ger', '-metadata:s:a:1', 'language=eng', '-metadata:s:s:0', 'title=Deutsch', 'Zwei Sprachen.mkv'])) || ff(A(330).concat(['-t', '20', '-c:a', 'libmp3lame', '-metadata', 'title=Fuchslied', '-metadata', 'artist=Mr.Fox', '-metadata', 'album=Wald', 'lied.mp3'])) || ff(A(330).concat(['-t', '20', '-c:a', 'wmav2', 'alt.wma'])) || ff(V.concat(['-frames:v', '1', 'bild.jpg'])) || ff(['-i', 'Fuchsfilm (2024).mp4', '-c', 'copy', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0', 'live.m3u8']);
    ok('Testdateien', !e, e);
    for (const f of fs.readdirSync(S)) if (/^live\d+\.ts$/.test(f)) fs.mkdirSync(path.join(x.DATA, 'hls'), { recursive: true }), fs.renameSync(path.join(S, f), path.join(x.DATA, 'hls', f)); fs.renameSync(path.join(S, 'live.m3u8'), path.join(x.DATA, 'hls', 'live.m3u8'));
    const hits = [], srv = http.createServer((q, r) => {
      const u = new URL(q.url, 'http://x'); hits.push({ m: q.method, u: q.url, h: q.headers });
      if (u.pathname.startsWith('/dav/')) {
        if (q.headers.authorization !== 'Basic ' + Buffer.from('fox:geheim').toString('base64')) { r.writeHead(401); return r.end(); }
        if (q.method === 'PROPFIND') { r.writeHead(207, { 'Content-Type': 'application/xml' }); return r.end('<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/</d:href><d:collection/></d:response><d:response><d:href>/dav/Alte%20Serie%20S01E01.avi</d:href></d:response></d:multistatus>'); }
      }
      const n = decodeURIComponent(path.basename(u.pathname)), f = [path.join(S, n), path.join(x.DATA, 'hls', n)].find(p => fs.existsSync(p)); if (!f || !n) { r.writeHead(404); return r.end(); }
      const size = fs.statSync(f).size, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = m ? +m[1] : 0, b = m && m[2] ? Math.min(+m[2], size - 1) : size - 1;
      r.writeHead(m ? 206 : 200, Object.assign({ 'Content-Type': 'application/octet-stream', 'Content-Length': b - a + 1, 'Accept-Ranges': 'bytes' }, m ? { 'Content-Range': 'bytes ' + a + '-' + b + '/' + size } : {})); if (q.method === 'HEAD') return r.end(); fs.createReadStream(f, { start: a, end: b }).pipe(r);
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r)); const B = 'http://127.0.0.1:' + srv.address().port;

    // ---- Bibliothek ----
    const errs = []; x.win.webContents.on('console-message', q => { if (q.level === 'error' && !/fonts\.g|net::ERR|Failed to load resource|api\.github/.test(q.message)) errs.push(q.message + ' @' + q.lineNumber); });
    const ui = js => x.win.webContents.executeJavaScript(js, true);
    ok('Oberflaeche geladen', await until(() => ui('!!C&&WIN&&libLoaded&&!scanning'), 40000)); x.lib.fresh(); await ui('scanAll(true).then(function(){return 1;})');
    const st = await ui('({m:V.movies.map(vTitle),s:V.shows.map(function(s){return s.name+s.eps.length;}),a:lib.audio.map(function(t){return t.title+"|"+t.artist+"|"+t.album;}),i:lib.image.length,d:lib.video.every(function(v){return v.dur>39000&&v.dur<42000;}),y:V.movies.map(function(v){return v.p.year;})})');
    ok('Filme, Serien, Musik, Bilder', st.m.includes('Fuchsfilm') && st.y.includes(2024) && st.s[0] === 'Alte Serie2' && st.a.includes('Fuchslied|Mr.Fox|Wald') && st.i === 1 && st.d, JSON.stringify(st));
    await sleep(1500); await ui('go("home");0'); ok('Vorschaubilder', await until(() => ui('document.querySelectorAll(".card img.ok").length>=3'), 20000)); await shot('start', x.win.webContents);
    ok('Lied spielt', await ui('playQueue([lib.audio.filter(function(t){return /mp3$/.test(t.name);})[0]],0),new Promise(function(r){var n=0,t=setInterval(function(){if(au.currentTime>0.4||++n>60){clearInterval(t);r(au.currentTime>0.4);}},100);})')); await ui('au.pause();queue=[];qi=-1;drawMini();0');
    const w = await x.api.walk(); ok('Ganzer PC', w.items.length >= 3 && !w.cut, w.items.length);

    // ---- Player ----
    const pe = js => x.player.view.webContents.executeJavaScript(js, true);
    const play = async (items, o) => { await ui('window.__r=null;C.play(' + JSON.stringify(Object.assign({ items, index: 0, headers: {}, live: false }, o || {})) + ').then(function(r){window.__r=r;});0'); await until(() => x.player && pe('!!P&&L.length'), 8000); };
    const info = () => pe('JSON.stringify([pl&&pl.mode,cur(),dur(),v.videoWidth,v.error&&v.error.message,document.getElementById("note").textContent])').catch(q => q.message);
    const zu = async () => { await pe('close_();0').catch(() => {}); return until(() => ui('window.__r'), 5000); }, uri = n => pathToFileURL(path.join(S, n)).href;
    await play([{ url: uri('Fuchsfilm (2024).mp4'), title: 'Fuchsfilm', start: 10000 }]);
    ok('MP4 direkt, ab gemerkter Stelle', await until(() => pe('pl.mode==="direct"&&cur()>10.3&&cur()<16&&v.videoWidth===640&&Math.abs(dur()-40)<1')), await info());
    await pe('setSpeed(0.25);0'); const c1 = await pe('cur()'), d1 = Date.now(); await sleep(2000); const rate = (await pe('cur()') - c1) / ((Date.now() - d1) / 1000); ok('Zeitlupe 0,25', rate > 0.15 && rate < 0.36, rate.toFixed(2)); await shot('player-zeitlupe', x.player.view.webContents);
    await pe('setSpeed(2);seek(30);0'); ok('Spulen', await until(() => pe('cur()>30.4')), await info()); const r1 = await zu(); ok('Stelle gemerkt', r1 && r1.items[0].pos > 30000 && Math.abs(r1.items[0].dur - 40000) < 1000, JSON.stringify(r1));
    await play([{ url: uri('Alte Serie S01E01.avi'), title: 'AVI' }, { url: uri('Alte Serie S01E02.mpg'), title: 'MPG' }]);
    ok('AVI mit AC3 (umgewandelt)', await until(() => pe('pl.mode==="tc"&&cur()>0.6&&v.videoWidth===640&&v.webkitAudioDecodedByteCount>0'), 25000), await info());
    await pe('seek(25);0'); ok('AVI spulen', await until(() => pe('off>20&&cur()>25.4&&cur()<33'), 20000), await info()); await pe('next();0'); ok('MPG', await until(() => pe('I===1&&pl.mode==="tc"&&cur()>0.6&&v.videoWidth>0'), 25000), await info()); await pe('seek(38.5);0'); ok('Ende schließt den Player', await until(() => ui('window.__r&&window.__r.items[1].ended&&window.__r.index===1'), 20000));
    await play([{ url: uri('Zwei Sprachen.mkv'), title: 'MKV' }]); ok('MKV mit AC3', await until(() => pe('pl.audio.length===2&&pl.allSubs.length===1&&cur()>0.6&&v.videoWidth===640'), 25000), await info());
    await pe('setSub(0);0'); ok('Untertitel', await until(() => pe('document.getElementById("cap").textContent==="Hallo Fuchs"'), 10000)); await pe('aud=1;load_(13);0'); ok('Andere Tonspur, genaue Zeit', await until(() => pe('off>11.9&&off<12.1&&cur()>12.3&&cur()<20&&shown==="Hallo Fuchs"'), 20000), await info() + ' ab ' + await pe('off')); await pe('document.getElementById("nx").offsetWidth').then(b => ok('Kein Weiter-Knopf bei einem Video', b === 0)); await shot('player-mkv', x.player.view.webContents); await zu();
    await play([{ url: uri('alt.wma'), title: 'WMA' }]); ok('WMA', await until(() => pe('cur()>0.5'), 20000), await info()); await zu();
    await play([{ url: B + '/live.m3u8', title: 'Sender', type: 'hls' }], { live: true, headers: { Referer: 'https://sender.example/', 'User-Agent': 'FoxTV' } }); ok('Live-Stream', await until(() => pe('pl.mode==="hls"&&v.currentTime>0.5&&v.videoWidth===640'), 20000), await info()); const lh = hits.filter(h => /live\d*\.(m3u8|ts)/.test(h.u)).pop(); ok('Eigene Kopfzeilen beim Stream', lh && lh.h.referer === 'https://sender.example/' && lh.h['user-agent'] === 'FoxTV', lh && lh.h.referer); await zu();

    // ---- Netzwerk ----
    await ui('sources=[{id:"d1",name:"NAS",type:"webdav",url:' + JSON.stringify(B + '/dav/') + ',user:"fox",pass:"geheim"}];go("video");push({p:"net",sid:"d1",path:[]});0');
    ok('WebDAV-Ordner', await until(() => ui('netItems.length===1&&netItems[0].kind==="video"'), 8000)); await ui('document.querySelector("[data-act=netitem]").click();0'); ok('WebDAV-Video mit Anmeldung', await until(() => x.player && pe('cur()>0.5&&v.videoWidth===640'), 25000)); await zu();
    const sd = await x.api.ssdp({ timeout: 800 }); ok('Suche im Netzwerk', Array.isArray(sd.devices), sd.devices.length + ' Geräte');

    // ---- Mediatheken und Downloads ----
    const req0 = x.api.req; x.api.req = async a => /mediathekviewweb/.test(a.url) ? { status: 200, url: a.url, type: '', text: JSON.stringify({ err: null, result: { results: [{ id: '1', channel: 'ZDF', topic: 'Fuchsserie', title: 'Der Bau (S02/E03)', description: 'Test', timestamp: Math.floor(Date.now() / 1000), duration: 40, size: 1, url_video: B + '/Fuchsfilm%20(2024).mp4', url_video_hd: '' }], queryInfo: { totalResults: 1 } } }) } : req0(a);
    await ui('nav=[];vchip="mth";go("video");0'); ok('Mediatheken', await until(() => ui('mth.items.length===1'), 8000)); await shot('mediatheken', x.win.webContents);
    await ui('document.querySelector("[data-act=mvid]").click();0'); await sleep(300); await ui('document.querySelector("[data-act=mdl]").click();0'); const dz = path.join(M, 'Fox Center', 'Fuchsserie S02E03 Der Bau.mp4');
    ok('Download fertig', await until(() => ui('dls.length===1&&dls[0].state==="done"'), 15000) && fs.existsSync(dz) && fs.statSync(dz).size === fs.statSync(path.join(S, 'Fuchsfilm (2024).mp4')).size, await ui('JSON.stringify(dls[0])'));
    ok('Download steht unter Serien', await until(() => ui('V.shows.some(function(s){return s.name==="Fuchsserie";})'), 15000)); await ui('go("video");vchip="dl";render();0'); await sleep(900); await shot('downloads', x.win.webContents);
    await ui('document.querySelector("[data-act=dlplay]").click();0'); ok('Download spielt', await until(() => x.player && pe('cur()>0.4&&v.videoWidth===640'), 15000)); await zu(); x.api.req = req0;

    // ---- Einstellungen ----
    await x.api.addFolder({ path: S }); await ui('settingsSheet();0'); await sleep(800); ok('Einstellungen', await ui('(function(t){return /Tasten im Player/.test(t)&&/Ordner hinzufügen/.test(t)&&!/Handy|Android|VLC|WLAN laden/.test(t);})(document.querySelector("#sheet").textContent)'), await ui('(document.querySelector("#sheet").textContent.match(/.{20}(Handy|Android|VLC|WLAN laden).{20}/)||[""])[0]')); await shot('einstellungen', x.win.webContents); await ui('closeSheet();0');
    await sleep(500); ok('Keine Umwandlung bleibt hängen', await until(() => x.media.kids.size === 0, 6000), x.media.kids.size);
    ok('Fremde kommen nicht an den Server', (await fetch(x.media.base.replace(/[^/]+$/, 'falsch') + '/file/x.mp4')).status === 404 && (await fetch(x.media.base + '/file/' + encodeURIComponent(path.join(x.DATA, 'fenster.json')))).status === 403);
    ok('Keine Fehler in der Oberflaeche', !errs.length, errs.slice(0, 3).join(' || ')); ok('Version', /^\d+$/.test(x.api['upd-info']().versionCode), x.api['upd-info']().versionName); srv.close();
  } catch (er) { ok('Ablauf', false, (er && er.stack) || er); }
  clearTimeout(kill); end();
};
