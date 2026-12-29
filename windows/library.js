'use strict';
// Medien auf dem PC finden: eigene Ordner (Videos, Musik, Bilder, Downloads) oder alle Laufwerke.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { pathToFileURL } = require('url');

const VID = /\.(mp4|m4v|mkv|avi|divx|xvid|mov|qt|webm|ts|m2ts|mts|wmv|asf|flv|f4v|mpe?g|mpe|m2v|m1v|3gp|3g2|vob|ogv|ogm|rm|rmvb|dv|mxf|amv)$/i;
const AUD = /\.(mp3|flac|m4a|aac|ogg|oga|opus|wav|wma|aiff?|ape|mka|ac3|dts|wv|mpc|tta|amr|alac)$/i;
const IMG = /\.(jpe?g|png|gif|webp|heic|bmp)$/i;
const kindOfName = n => VID.test(n) ? 'video' : AUD.test(n) ? 'audio' : IMG.test(n) ? 'image' : null;
// Ordner, in denen keine eigenen Medien liegen
const SKIP = /^(windows(\.old)?|program files( \(x86\))?|programdata|appdata|\$.*|system volume information|recovery|perflogs|msocache|node_modules|windowsapps|xboxgames|steamapps|intel|amd|nvidia)$/i;

class Library {
  /** o: {cacheFile, folders(), probe(datei), tags(datei)} */
  constructor(o) { this.o = o; this.meta = {}; this.job = null; try { this.meta = JSON.parse(fs.readFileSync(o.cacheFile, 'utf8')) || {}; } catch (e) {} }
  saveMeta() { try { fs.writeFileSync(this.o.cacheFile + '.tmp', JSON.stringify(this.meta)); fs.renameSync(this.o.cacheFile + '.tmp', this.o.cacheFile); } catch (e) {} }

  async walk(roots, deep) {
    const out = [], seen = new Set(); let checked = 0, images = 0, cut = false;
    for (const root of roots) {
      const label = path.basename(root) || root.replace(/[\\/]+$/, ''), stack = [[root, 0]];
      while (stack.length) {
        const [dir, depth] = stack.pop(); let l;
        try { l = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { continue; }
        if (checked > 1500000) { cut = true; break; }
        const files = [];
        for (const f of l) {
          if (f.isSymbolicLink() || f.name.startsWith('.')) continue;
          if (f.isDirectory()) { if (depth < 16 && !SKIP.test(f.name)) stack.push([path.join(dir, f.name), depth + 1]); continue; }
          checked++; const kind = kindOfName(f.name); if (kind && f.isFile()) files.push([f.name, kind]);
        }
        await Promise.all(files.map(async ([name, kind]) => {
          const p = path.join(dir, name), key = p.toLowerCase(); if (seen.has(key)) return; seen.add(key);
          let st; try { st = await fsp.stat(p); } catch (e) { return; }
          if (deep && ((kind === 'video' && st.size < 1e6) || (kind === 'image' && st.size < 30000) || (kind === 'audio' && st.size < 200000))) return;
          if (kind === 'image' && ++images > 40000) { cut = true; return; }
          const rel = path.relative(root, dir).split(path.sep).filter(Boolean);
          out.push({ kind, path: p, uri: pathToFileURL(p).href, name, size: st.size, date: Math.floor((st.birthtimeMs && st.birthtimeMs < st.mtimeMs ? st.birthtimeMs : st.mtimeMs) / 1000) || 0, m: Math.floor(st.mtimeMs), folder: [label].concat(rel).join('/') + '/', bucket: path.basename(dir) || label });
        }));
      }
    }
    return { items: out, checked, cut };
  }

  // Laenge, Aufloesung, Titel, Kuenstler … (gemerkt, damit es beim naechsten Mal sofort da ist)
  async enrich(items, budget) {
    const end = Date.now() + budget, todo = []; let news = 0;
    for (const x of items) {
      if (x.kind === 'image') continue;
      const c = this.meta[x.path]; if (c && c.m === x.m) Object.assign(x, c.d); else todo.push(x);
    }
    const work = async () => {
      for (;;) {
        const x = todo.shift(); if (!x || Date.now() > end) return;
        let d = {}; try { d = x.kind === 'audio' ? await this.o.tags(x.path) : await this.o.probe(x.path); } catch (e) { d = {}; }
        this.meta[x.path] = { m: x.m, d }; Object.assign(x, d); news++;
      }
    };
    await Promise.all([1, 2, 3, 4].map(work));
    if (news) this.saveMeta();
  }

  all() {
    // Die Oberflaeche fragt Videos, Musik und Bilder nacheinander ab: nur einmal suchen
    if (this.job && Date.now() - this.job.t < 8000) return this.job.p;
    const p = (async () => { const r = await this.walk(this.o.folders(), false); await this.enrich(r.items, 25000); return r; })();
    const job = this.job = { t: Infinity, p }; p.then(() => { job.t = Date.now(); }, () => { this.job = null; });
    job.t = Date.now() + 3600e3;
    return p;
  }
  fresh() { this.job = null; }
  async scan(kind) { const r = await this.all(); return { items: r.items.filter(x => x.kind === kind).sort((a, b) => b.date - a.date) }; }
  async deep(roots) { const r = await this.walk(roots, true); await this.enrich(r.items, 40000); r.roots = roots.length; return r; }
}
function drives() {
  if (process.platform !== 'win32') return [require('os').homedir()];
  const l = []; for (let c = 67; c <= 90; c++) { const d = String.fromCharCode(c) + ':\\'; try { if (fs.existsSync(d)) l.push(d); } catch (e) {} } return l;
}
module.exports = { Library, drives, kindOfName, VID, AUD, IMG };
