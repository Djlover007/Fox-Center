'use strict';
// Stellt den Ordner "app" zusammen: Oberflaeche (mit Windows-Texten), Stream-Player und ffmpeg.
// Aufruf: node build.js [Build-Nummer] [owner/repo]
const fs = require('fs');
const path = require('path');
const here = __dirname, out = path.join(here, 'app'), build = process.argv[2] || '', repo = process.argv[3] || '';
fs.mkdirSync(out, { recursive: true });
let html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
if (repo) html = html.replace(/__REPO__/g, repo);
// Texte, die auf dem Handy anders heissen
for (const [a, b] of [
  ['dein ganzes Handy und die SD-Karte', 'deinen ganzen PC mit allen Laufwerken'], ['dein ganzes Handy', 'deinen ganzen PC'], ['Ganzes Handy', 'Ganzer PC'],
  ['auch in Ordnern, die Android nicht anzeigt (z. B. Download, WhatsApp, Telegram)', 'auch außerhalb deiner Ordner Videos, Musik, Bilder und Downloads'], ['Auch Ordner wie Download, WhatsApp, Telegram und die SD-Karte', 'Alle Laufwerke, auch USB-Platten'],
  ['Ist das Handy im selben WLAN', 'Ist der PC im selben Netzwerk'], ['kurze Handy-Clips', 'kurze Clips'], ['Auf dem Gerät wurden', 'Auf dem PC wurden'], ['Auf diesem Gerät liegen', 'Auf diesem PC liegen'], ['Bilder von deinem Gerät', 'Bilder von deinem PC'], ['Oder Datei vom Gerät', 'Oder Datei vom PC'], ['Wie Gerät', 'Wie Windows'],
  ['Lege Musik in den Ordner „Music“', 'Lege Musik in deinen Windows-Ordner „Musik“'], ['Dein <span>Mediacenter</span>', 'Dein <span>Mediacenter</span>']
]) { if (!html.includes(a)) throw new Error('Text nicht gefunden: ' + a); html = html.split(a).join(b); }
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.copyFileSync(require.resolve('hls.js/dist/hls.min.js'), path.join(out, 'hls.min.js'));

const ff = require('ffmpeg-static');
fs.mkdirSync(path.join(here, 'bin'), { recursive: true });
fs.copyFileSync(ff, path.join(here, 'bin', path.basename(ff)));
for (const l of ['LICENSE', 'README']) for (const n of [ff + '.' + l, path.join(path.dirname(ff), 'ffmpeg.' + l)]) if (fs.existsSync(n)) { fs.copyFileSync(n, path.join(here, 'bin', 'ffmpeg.' + l + '.txt')); break; }

if (build) {
  const pf = path.join(here, 'package.json'), p = JSON.parse(fs.readFileSync(pf, 'utf8'));
  p.version = '1.' + build + '.0'; fs.writeFileSync(pf, JSON.stringify(p, null, 2) + '\n');
}
console.log('app/ bereit', fs.readdirSync(out).join(', '));
