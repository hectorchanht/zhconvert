// App icons (Dawn-App-Playbook conv-411 / conv-686 / conv-687, design-lint T3, T38, T39):
// one opaque dark field to the edge, and a circle crop never touches the mark.
// Rebuild the files with `npm run icons`.
import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const pub = (p) => new URL(`../public/${p}`, import.meta.url);
let fail = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'ok' : 'FAIL'}  ${msg}`); if (!ok) fail++; };
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const DARK = 48;

console.log('— app icons —');

const man = JSON.parse(readFileSync(pub('site.webmanifest'), 'utf8'));
const maskable = man.icons.filter((i) => i.purpose === 'maskable');
const regular = man.icons.filter((i) => !i.purpose || i.purpose === 'any');
for (const size of ['192x192', '512x512']) {
  check(regular.some((i) => i.sizes === size), `manifest has a regular ${size} icon`);
  check(maskable.some((i) => i.sizes === size), `manifest has a maskable ${size} icon`);
}
check(!maskable.some((m) => regular.some((r) => r.src === m.src)), 'maskable icons are separate files');
const bg = man.background_color.match(/[0-9a-f]{2}/gi).map((h) => parseInt(h, 16));
check(luma(bg) <= DARK, `splash background ${man.background_color} is dark`);

const files = [
  { src: '/apple-touch-icon.png', sizes: '180x180', limit: 0.46 },
  ...regular.map((i) => ({ ...i, limit: 0.46 })), // inscribed circle less 4% padding
  ...maskable.map((i) => ({ ...i, limit: 0.4 })), // W3C maskable safe zone
];
for (const { src, sizes, limit } of files) {
  const { data, info } = await sharp(readFileSync(pub(src.slice(1)))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  check(`${w}x${h}` === sizes, `${src} is ${sizes}`);
  const at = (x, y) => data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4);
  const field = [...at(0, 0)];
  let clear = 0, edge = 0, reach = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = at(x, y);
    if (p[3] < 255) clear++;
    if (Math.max(...[0, 1, 2].map((k) => Math.abs(p[k] - field[k]))) <= 24) continue;
    if (Math.min(x, y, w - 1 - x, h - 1 - y) < w * 0.04) edge++;
    reach = Math.max(reach, Math.hypot(x - (w - 1) / 2, y - (h - 1) / 2) / w);
  }
  check(clear === 0, `${src} is opaque (${clear} see-through pixels)`);
  check(luma(field) <= DARK, `${src} field is dark (luma ${luma(field).toFixed(0)}, limit ${DARK})`);
  check(edge === 0, `${src} has one field to the edge (${edge} other pixels there)`);
  check(reach > 0.25 && reach <= limit, `${src} mark reaches ${(reach * 100).toFixed(1)}% from the centre, limit ${limit * 100}%`);
}

if (fail) { console.error(`\n${fail} icon check(s) failed`); process.exit(1); }
console.log('app icons ok');
