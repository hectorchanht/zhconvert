// EPUB pipeline test (plain node, no DOM):
//   node test-fixtures/test-epub.mjs
// v2: the pipeline is the lib's convertFile, driven through convert-core's
// processJob (preview + file jobs) — the same path the UI's worker uses.
// Assertions against the real fixture.epub (make_fixture.py):
//   - preview finds Han, head text is Simplified
//   - file job (OpenCC s2t) Traditionalises the prose and the OPF
//     dc:title/dc:creator, while attributes / <script> / <style> contents
//     stay byte-identical Simplified
//   - the converted epub is written to fixture-converted.epub for the
//     python structure check (mimetype first + STORE)
//   - the DRM fixture is refused with the DRM message

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { processJob, DRM_ERROR } from '../src/convert-core.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(here, 'fixture.epub');
const drmPath = join(here, 'fixture-drm.epub');
const outPath = join(here, 'fixture-converted.epub');

let failures = 0;
function assert(cond, label) {
  if (cond) console.log('  ok  ' + label);
  else { failures++; console.error('FAIL  ' + label); }
}

const buf = readFileSync(fixturePath);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

console.log('— preview —');
const meta = await processJob({ kind: 'preview', buffer: ab, name: 'fixture.epub' });
console.log(JSON.stringify({ totalChars: meta.totalChars, hanCount: meta.hanCount, totalDocs: meta.totalDocs }));
assert(meta.hanCount > 20, 'hanCount > 20 (got ' + meta.hanCount + ')');
assert(meta.headText.includes('简体中文'), 'headText is Simplified source');
assert(meta.totalChars > 50, 'totalChars > 50');

console.log('— convert (s2t) —');
const res = await processJob(
  { kind: 'file', buffer: ab.slice(0), name: 'fixture.epub', config: 's2t', direction: 'auto' },
  {}
);
assert(res.changed === true, 'file job reports changed');
const bytes = new Uint8Array(res.buffer);
writeFileSync(outPath, bytes);
console.log('wrote', outPath, bytes.length, 'bytes');

const entries = unzipSync(bytes);
const dec = new TextDecoder();
const ch1 = dec.decode(entries['OEBPS/ch1.xhtml']);
const opf = dec.decode(entries['OEBPS/content.opf']);
console.log('— content assertions —');
assert(ch1.includes('簡體中文，頭髮和鼠標都要轉換。'), 'prose converted (头发→頭髮, 鼠标→鼠標)');
assert(ch1.includes('周杰倫的新專輯很好聽'), 'prose converted (周杰伦→周杰倫)');
assert(!ch1.includes('简体中文'), 'no Simplified prose left');
assert(ch1.includes('title="简体属性不要动"'), 'ATTRIBUTE untouched (still Simplified)');
assert(ch1.includes('data-note="简体属性"'), 'data attribute untouched');
assert(ch1.includes('var s = "简体脚本不要动";'), '<script> content untouched');
assert(ch1.includes('content: "简体样式不要动"'), '<style> content untouched');
assert(opf.includes('<dc:title>簡體小說測試</dc:title>'), 'OPF dc:title converted');
assert(opf.includes('<dc:creator>簡體作者</dc:creator>'), 'OPF dc:creator converted');
assert(opf.includes('zh-CN'), 'OPF dc:language untouched');

console.log('— DRM gate —');
const drmBuf = readFileSync(drmPath);
const drmAb = drmBuf.buffer.slice(drmBuf.byteOffset, drmBuf.byteOffset + drmBuf.byteLength);
let drmMessage = '';
try {
  await processJob({ kind: 'file', buffer: drmAb, name: 'fixture-drm.epub', config: '', direction: 'auto' }, {});
} catch (e) {
  drmMessage = e && e.message ? e.message : String(e);
}
assert(drmMessage === DRM_ERROR, 'DRM epub refused with the DRM message (got: ' + drmMessage + ')');

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
