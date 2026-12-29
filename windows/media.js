'use strict';
// Kleiner Server nur fuer diesen PC (127.0.0.1, geheime Adresse): liefert Dateien an den Player
// und wandelt mit ffmpeg um, was Chromium nicht selbst abspielen kann (AVI, MPG, WMV, HEVC, AC3/DTS …).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { fileURLToPath } = require('url');
const net = require('./net');
const { kindOfName } = require('./library');

const TYPE = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', qt: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', ogv: 'video/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', wav: 'audio/wav', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
const VOK = /^(h264|vp8|vp9|av1)$/, AOK = /^(aac|mp3|opus|vorbis|flac|pcm_s16le)$/, FOK = /mp4|matroska|^mp3|^ogg|^flac|^wav|^aac/;
const toPath = u => /^file:/i.test(u) ? fileURLToPath(u) : /^([a-z]:[\\/]|[\\/])/i.test(u) ? u : '';

function parseProbe(t) {
  const r = { fmt: '', dur: 0, video: null, audio: [], subs: [] }; let cur = null;
  let m = /Input #0, (.+?), from/.exec(t); if (!m) return null; r.fmt = m[1];
  m = /Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(t); if (m) r.dur = Math.round((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000);
  m = /Duration: [^\n]*?start: (-?\d+(?:\.\d+)?)/.exec(t); r.start = m ? +m[1] : 0;
  for (const l of t.split(/\r?\n/)) {
    m = /Stream #0:(\d+)(?:\[[^\]]*\])?(?:\((\w+)\))?: (Video|Audio|Subtitle): (\w+)(.*)$/.exec(l);
    if (m) {
      cur = { i: +m[1], lang: m[2] && m[2] !== 'und' ? m[2] : '', codec: m[4], title: '' };
      if (m[3] === 'Video') {
        if (/attached pic/.test(m[5])) { r.cover = cur.i; continue; }
        if (!r.video) { const s = /, (\d{2,5})x(\d{2,5})/.exec(m[5]), px = /, (yuvj?4\d\dp\w*|\w+?p1\dle|nv12|gray\w*|rgb\w*|bgr\w*|gbrp\w*|pal8)/.exec(m[5]); r.video = Object.assign(cur, { w: s ? +s[1] : 0, h: s ? +s[2] : 0, pix: px ? px[1] : '' }); }
      } else if (m[3] === 'Audio') { const c = /, (mono|stereo|\d\.\d|7\.1|quad)/.exec(m[5]); cur.ch = c ? c[1] : ''; r.audio.push(cur); } else r.subs.push(cur);
      continue;
    }
    m = /^\s+title\s*: (.+)$/.exec(l); if (m && cur && !cur.title) cur.title = m[1].trim();
  }
  return r;
}

class Media {
  constructor(o) { this.ff = o.ffmpeg; this.log = o.log || (() => {}); this.allow = o.allow || (() => false); this.tok = crypto.randomBytes(18).toString('hex'); this.src = new Map(); this.n = 0; this.kids = new Set(); }
  start() {
    this.srv = http.createServer((q, r) => { this.handle(q, r).catch(e => { this.log('Server', e); try { if (!r.headersSent) r.writeHead(502); r.end(); } catch (x) {} }); });
    return new Promise((ok, no) => { this.srv.once('error', no); this.srv.listen(0, '127.0.0.1', () => { this.port = this.srv.address().port; this.base = 'http://127.0.0.1:' + this.port + '/' + this.tok; ok(); }); });
  }
  stop() { for (const k of this.kids) this.end(k); this.kids.clear(); if (this.srv) this.srv.close(); }
  add(it, headers) { const id = String(++this.n); this.src.set(id, { url: String(it.url || ''), file: toPath(String(it.url || '')), headers: headers || {} }); while (this.src.size > 400) this.src.delete(this.src.keys().next().value); return id; }

  end(c) { try { c.stdout.destroy(); c.kill('SIGKILL'); } catch (e) {} }
  run(args) { const p = spawn(this.ff, ['-hide_banner', '-nostdin'].concat(args), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); this.kids.add(p); p.on('close', () => this.kids.delete(p)); p.on('error', e => { this.kids.delete(p); this.log('ffmpeg', e); }); return p; }
  probeInput(input, pre, ms) {
    return new Promise(ok => {
      const p = this.run((pre || []).concat(['-i', input])); let t = ''; const k = setTimeout(() => p.kill(), ms || 20000);
      p.stdout.resume(); p.stderr.on('data', d => { if (t.length < 200000) t += d; });
      const end = () => { clearTimeout(k); ok(parseProbe(t)); }; p.on('close', end); p.on('error', end);
    });
  }
  /** Was ffmpeg als Eingabe bekommt: Datei, unser Server (mit Anmeldung) oder bei Streams die echte Adresse. */
  input(id) {
    const s = this.src.get(id); if (!s) return null;
    if (s.file) return { in: s.file, pre: [] };
    if (/^https?:/i.test(s.url) && !/\.(m3u8|mpd)(\?|$)/i.test(s.url)) return { in: this.base + '/src/' + id, pre: [] };
    const h = Object.keys(s.headers).filter(k => !/^user-agent$/i.test(k)).map(k => k + ': ' + String(s.headers[k]).replace(/[\r\n]/g, '') + '\r\n').join(''), ua = Object.keys(s.headers).find(k => /^user-agent$/i.test(k));
    return { in: s.url, pre: /^https?:/i.test(s.url) ? (ua ? ['-user_agent', String(s.headers[ua])] : []).concat(h ? ['-headers', h] : []) : [] };
  }

  /** Entscheidet, wie ein Titel abgespielt wird: direkt, als Stream oder umgewandelt. */
  async plan(id, o) {
    const s = this.src.get(id); if (!s) throw new Error('Unbekannter Titel');
    const http1 = /^https?:/i.test(s.url);
    if (s.file && !fs.existsSync(s.file)) throw new Error('Die Datei gibt es nicht mehr.');
    if (!s.file && !/^(https?|rtmps?|rtsp|udp|rtp):\/\//i.test(s.url)) throw new Error('Diese Adresse kann Fox Center nicht abspielen.');
    if (http1 && !o.force && (o.type === 'hls' || /\.m3u8(\?|$)/i.test(s.url))) return { mode: 'hls', url: s.url, dur: 0, audio: [], subs: [] };
    if (s.p === undefined || o.force) { const i = this.input(id); s.p = await this.probeInput(i.in, i.pre, o.live ? 12000 : 25000); }
    const p = s.p;
    if (!p || (!p.video && !p.audio.length)) {
      if (o.force || !http1) throw new Error(s.file ? 'Das Format kennt Fox Center nicht oder die Datei ist beschädigt.' : 'Keine Verbindung oder unbekanntes Format.');
      return { mode: o.live ? 'hls' : 'direct', url: o.live ? s.url : this.base + '/src/' + id, dur: 0, audio: [], subs: [] };
    }
    if (http1 && !o.force && /^hls/.test(p.fmt)) return { mode: 'hls', url: s.url, dur: 0, audio: [], subs: [] };
    const vOk = !p.video || (VOK.test(p.video.codec) && /^(yuvj?420p|nv12)?$/.test(p.video.pix)), aOk = !p.audio.length || AOK.test(p.audio[0].codec);
    const r = { dur: p.dur, video: !!p.video, audio: p.audio.map((a, i) => ({ i, name: [a.title, a.lang, a.ch].filter(Boolean).join(' · ') || 'Tonspur ' + (i + 1) })), subs: p.subs.map((x, i) => ({ i, codec: x.codec, name: x.title || x.lang || 'Untertitel ' + (i + 1) })).filter(x => /^(subrip|ass|ssa|mov_text|webvtt|text)$/.test(x.codec)) };
    if (!o.force && !o.live && vOk && aOk && FOK.test(p.fmt)) return Object.assign(r, { mode: 'direct', url: this.base + '/src/' + id });
    return Object.assign(r, { mode: 'tc', url: this.base + '/tc/' + id, full: !!o.force });
  }

  copies(p, full) { return !!p.video && p.video.codec === 'h264' && /^(yuvj?420p)?$/.test(p.video.pix) && !full; }
  /** Wird das Bild unveraendert uebernommen, beginnt es am Schluesselbild davor: dessen genaue Zeit (Sekunden). */
  async keyAt(id, t, full) {
    const s = this.src.get(id), p = s && s.p; if (!p || !(t > 0) || !this.copies(p, full)) return t;
    const i = this.input(id), c = this.run(['-loglevel', 'error'].concat(i.pre, ['-ss', t.toFixed(3), '-noaccurate_seek', '-i', i.in, '-map', '0:' + p.video.i, '-c', 'copy', '-copyts', '-frames:v', '1', '-f', 'framecrc', 'pipe:1'])); let o = '';
    c.stderr.resume(); c.stdout.on('data', d => { o += d; });
    await new Promise(ok => { const k = setTimeout(() => this.end(c), 8000); const e = () => { clearTimeout(k); ok(); }; c.on('close', e); c.on('error', e); });
    const tb = /#tb 0: (\d+)\/(\d+)/.exec(o), l = /^0,\s*(-?\d+),\s*(-?\d+),/m.exec(o); if (!tb || !l) return t;
    const k = +l[2] * +tb[1] / +tb[2] - (p.start || 0); return k >= 0 && k <= t + 1 ? k : t;
  }

  async handle(q, r) {
    const u = new URL(q.url, 'http://x'), a = u.pathname.split('/').filter(Boolean);
    if (a[0] !== this.tok || !/^127\.0\.0\.1(:|$)/.test(q.headers.host || '') || !/^(GET|HEAD)$/.test(q.method)) { r.writeHead(404); return r.end(); }
    if (a[1] === 'file') { const f = decodeURIComponent(a.slice(2).join('/')); if (!this.allow(f)) { r.writeHead(403); return r.end(); } return this.file(q, r, f); }
    const s = this.src.get(a[2]); if (!s) { r.writeHead(404); return r.end(); }
    if (a[1] === 'src') return s.file ? this.file(q, r, s.file) : this.remote(q, r, s);
    if (a[1] === 'tc') return this.transcode(q, r, a[2], u.searchParams);
    if (a[1] === 'vtt') return this.vtt(q, r, a[2], u.searchParams);
    r.writeHead(404); r.end();
  }
  async file(q, r, f) {
    let st; try { st = await fs.promises.stat(f); } catch (e) { r.writeHead(404); return r.end(); }
    if (!st.isFile()) { r.writeHead(404); return r.end(); }
    const size = st.size, h = { 'Content-Type': TYPE[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    const m = /bytes=(\d*)-(\d*)/.exec(q.headers.range || ''); let s = 0, e = size - 1, code = 200;
    if (m && (m[1] || m[2])) { if (m[1]) { s = +m[1]; if (m[2]) e = Math.min(+m[2], size - 1); } else s = Math.max(0, size - +m[2]); if (s >= size) { r.writeHead(416, { 'Content-Range': 'bytes */' + size }); return r.end(); } code = 206; h['Content-Range'] = 'bytes ' + s + '-' + e + '/' + size; }
    h['Content-Length'] = Math.max(0, e - s + 1); r.writeHead(code, h); if (q.method === 'HEAD' || !size) return r.end();
    const st1 = fs.createReadStream(f, { start: s, end: e, highWaterMark: 262144 }); st1.on('error', () => r.destroy()); r.on('close', () => st1.destroy()); st1.pipe(r);
  }
  async remote(q, r, s) {
    const ac = new AbortController(); r.on('close', () => ac.abort());
    const x = await net.open(s.url, { headers: Object.assign({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FoxCenter/1.0' }, s.headers), range: q.headers.range || 'bytes=0-', identity: true, signal: ac.signal, idle: 3600e3 });
    const h = { 'Accept-Ranges': 'bytes' }; for (const k of ['content-type', 'content-length', 'content-range']) if (x.headers[k]) h[k] = x.headers[k];
    r.writeHead(x.status, h); if (q.method === 'HEAD' || !x.stream) { x.abort(); return r.end(); }
    x.stream.on('error', () => r.destroy()); x.stream.pipe(r);
  }
  async transcode(q, r, id, sp) {
    const i = this.input(id), s = this.src.get(id), p = s.p, ss = Math.max(0, parseFloat(sp.get('ss')) || 0), ai = parseInt(sp.get('a'), 10) || 0; if (!p) { r.writeHead(409); return r.end(); }
    const args = ['-loglevel', 'error'].concat(i.pre); const copy = this.copies(p, sp.get('full') === '1');
    if (ss > 0) { args.push('-ss', ss.toFixed(3)); if (copy) args.push('-noaccurate_seek'); }
    args.push('-fflags', '+genpts', '-i', i.in);
    if (p.video) {
      args.push('-map', '0:' + p.video.i);
      if (copy) args.push('-c:v', 'copy');
      else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-vf', "yadif=deint=interlaced,scale='trunc(min(1920,iw*sar)/2)*2':-2,setsar=1", '-force_key_frames', 'expr:gte(t,n_forced*2)', '-max_muxing_queue_size', '2048');
    }
    const au = p.audio[ai] || p.audio[0]; if (au) args.push('-map', '0:' + au.i, '-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-af', 'aresample=async=1');
    args.push('-sn', '-dn', '-map_metadata', '-1', '-avoid_negative_ts', 'make_zero', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '1000000', '-f', 'mp4', 'pipe:1');
    const c = this.run(args); let er = '', sent = false; c.stderr.on('data', d => { if (er.length < 2000) er += d; });
    r.on('close', () => { this.end(c); });
    c.stdout.once('data', b => { sent = true; r.writeHead(200, { 'Content-Type': p.video ? 'video/mp4' : 'audio/mp4', 'Cache-Control': 'no-store' }); r.write(b); c.stdout.pipe(r); });
    c.on('close', () => { if (er) this.log('ffmpeg', er.slice(0, 400)); if (!sent && !r.headersSent) { r.writeHead(500); r.end(); } });
    c.on('error', () => { if (!r.headersSent) { r.writeHead(500); r.end(); } });
  }
  async vtt(q, r, id, sp) {
    const s = this.src.get(id), h = { 'Content-Type': 'text/vtt; charset=utf-8', 'Access-Control-Allow-Origin': '*' };
    if (sp.get('s') === null) { r.writeHead(404); return r.end(); }
    if (sp.get('s') === 'ext') { r.writeHead(200, h); return r.end(await this.extSub(s)); }
    const x = s.p && s.p.subs[parseInt(sp.get('s'), 10)]; if (!x) { r.writeHead(404); return r.end(); }
    const i = this.input(id), c = this.run(['-loglevel', 'error'].concat(i.pre, ['-i', i.in, '-map', '0:' + x.i, '-f', 'webvtt', 'pipe:1'])); c.stderr.resume(); r.on('close', () => { this.end(c); });
    r.writeHead(200, h); c.stdout.pipe(r);
  }
  async extSub(s) {
    let b = Buffer.alloc(0); const u = s.sub || '';
    try { const f = toPath(u); if (f) b = await fs.promises.readFile(f); else if (/^https?:/i.test(u)) { const x = await net.open(u, { headers: s.headers }); b = await net.readAll(x, 5e6); } } catch (e) {}
    let t = b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le') : b.toString('utf8'); if (t.includes('\ufffd')) t = new TextDecoder('windows-1252').decode(b);
    t = t.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'); return /^WEBVTT/.test(t) ? t : 'WEBVTT\n\n' + t.replace(/(\d+:\d\d:\d\d),(\d{1,3})/g, '$1.$2');
  }

  /** Vorschaubild erzeugen; gibt true zurueck, wenn es geklappt hat. */
  still(file, out, w, h, kind) {
    const vf = "scale='min(" + w + ",iw)':-2", one = extra => new Promise(ok => { const p = this.run(['-loglevel', 'error', '-y'].concat(extra, ['-an', '-sn', '-frames:v', '1', '-vf', vf, '-q:v', '4', out])); const k = setTimeout(() => p.kill(), 15000); p.stdout.resume(); p.stderr.resume(); const e = () => { clearTimeout(k); try { ok(fs.statSync(out).size > 0); } catch (x) { ok(false); } }; p.on('close', e); p.on('error', e); });
    if (kind !== 'video') return one(['-i', file]);
    return this.probeInput(file).then(async p => { const t = p && p.dur > 4000 ? Math.min(p.dur * 0.12, 300000) / 1000 : 0; return (t > 0 && await one(['-ss', t.toFixed(2), '-i', file])) || one(['-i', file]); });
  }
}
module.exports = { Media, parseProbe, toPath, kindOfName };
