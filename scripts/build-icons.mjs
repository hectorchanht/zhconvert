// Builds the installable app icons from public/logo.png (`npm run icons`).
// The white 簡⇄繁 mark is lifted off the logo's red tile and set on one opaque
// field that runs to the edge; the launcher does the rounding. The field is the
// brand red #c9563c darkened to the limit of the dark-field rule (conv-411).
// test-fixtures/test-icons.mjs checks the result.
import sharp from 'sharp';

const pub = (p) => new URL(`../public/${p}`, import.meta.url).pathname;
const FIELD = '#5a2418';
const REGULAR = 0.72; // mark width / icon width
const MASKABLE = 0.66; // stays inside the 40% safe circle

const { data, info: { width: w, height: h } } = await sharp(pub('logo.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const mid = ((h >> 1) * w + (w >> 5)) * 4; // left of the mark: plain tile red
const base = data[mid + 1];
const inset = Math.round(w * 0.06); // skips the tile's white outline
let x0 = w, x1 = 0, y0 = h, y1 = 0;
const mark = Buffer.alloc(w * h * 4, 255);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const o = (y * w + x) * 4;
  // Rows outside the middle band hold only the tile and its outline.
  const inside = x >= inset && x < w - inset && y >= h / 4 && y < h * 3 / 4;
  const a = inside ? Math.max(0, Math.min(255, Math.round((data[o + 1] - base) * 255 / (255 - base)))) : 0;
  mark[o + 3] = a;
  if (a > 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
}
const crop = await sharp(mark, { raw: { width: w, height: h, channels: 4 } })
  .extract({ left: x0 - 1, top: y0 - 1, width: x1 - x0 + 3, height: y1 - y0 + 3 }).png().toBuffer();

for (const [file, size, cover] of [
  ['apple-touch-icon.png', 180, REGULAR],
  ['android-chrome-192x192.png', 192, REGULAR],
  ['android-chrome-512x512.png', 512, REGULAR],
  ['android-chrome-maskable-192x192.png', 192, MASKABLE],
  ['android-chrome-maskable-512x512.png', 512, MASKABLE],
]) {
  const input = await sharp(crop).resize({ width: Math.round(size * cover) }).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 3, background: FIELD } })
    .composite([{ input }]).png({ compressionLevel: 9 }).toFile(pub(file));
  console.log(`public/${file}`);
}
