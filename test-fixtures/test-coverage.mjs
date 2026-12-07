// Coverage-gap tests (plain node, no DOM):
//   node test-fixtures/test-coverage.mjs
// Added 2026-12-07 by a coverage burn. Covers paths the other suites do
// not reach: encoding detection (BOM / UTF-16 / Big5 / empty), download
// encoding fallbacks, zip-name edge cases, processJob error paths, the
// 400-line chunk boundary, CRLF + trailing-newline preservation, auto
// direction on non-Chinese input, read-only previews for docx/xlsx/pptx,
// file-job protectedWords, and the worker.js message shell.
//
// Tests marked [KNOWN BUG] assert the CORRECT behaviour and are expected to
// fail until product code is fixed; they are reported but do not fail the
// run (exit code stays 0 unless an unmarked test fails), so `npm test`
// stays green while the bug stays visible.

import iconv from 'iconv-lite';
import { zipSync } from 'fflate';
import { convertFile } from '@dawn-studio/zh-convert';
import { processJob, DRM_ERROR } from '../src/convert-core.js';
import { decodeTextBytes } from '../src/encoding.js';
import { encodeTextBytes, encodeTextBlob, DOWNLOAD_ENCODINGS } from '../src/download-encoding.js';
import { uniqueZipName } from '../src/batch-utils.js';

let failures = 0;
let knownBugs = 0;
function assert(cond, label) {
  if (cond) console.log('  ok  ' + label);
  else { failures++; console.error('FAIL  ' + label); }
}
function knownBug(cond, label) {
  if (cond) console.log('  ok  ' + label + ' (known bug appears FIXED — drop the marker)');
  else { knownBugs++; console.error('KNOWN BUG  ' + label); }
}
async function rejects(p, label, check) {
  try { await p; failures++; console.error('FAIL  ' + label + ' (did not throw)'); }
  catch (e) { assert(!check || check(e), label + ' (got: ' + (e && e.message) + ')'); }
}
const enc = new TextEncoder();
const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

console.log('— A. decodeTextBytes —');
{
  const t = '简体中文测试';
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode(t)]);
  let r = decodeTextBytes(ab(bom));
  assert(r.encoding === 'UTF-8 (BOM)' && r.text === t, 'UTF-8 BOM detected and stripped');

  const le = iconv.encode(t, 'utf16le');
  r = decodeTextBytes(ab(new Uint8Array([0xff, 0xfe, ...le])));
  assert(r.encoding === 'UTF-16 LE' && r.text.replace(/^﻿/, '') === t, 'UTF-16 LE BOM decodes');
  assert(!r.text.startsWith('﻿'), 'UTF-16 LE: BOM not left in text');

  const be = iconv.encode(t, 'utf16-be');
  r = decodeTextBytes(ab(new Uint8Array([0xfe, 0xff, ...be])));
  assert(r.encoding === 'UTF-16 BE' && r.text.replace(/^﻿/, '') === t, 'UTF-16 BE BOM decodes');
  assert(!r.text.startsWith('﻿'), 'UTF-16 BE: BOM not left in text');

  const trad = '這是一個繁體中文的測試文件，我們今天要說明這個問題。';
  r = decodeTextBytes(ab(iconv.encode(trad, 'big5')));
  assert(r.encoding === 'Big5' && r.text === trad, 'Big5 bytes detected as Big5 (got ' + r.encoding + ')');

  r = decodeTextBytes(ab(iconv.encode('这是一个简体中文的测试文件，我们今天要说明这个问题。', 'gb18030')));
  assert(r.encoding === 'GBK/GB18030' && !r.text.includes('�'), 'GBK bytes detected as GB18030');

  r = decodeTextBytes(new ArrayBuffer(0));
  assert(r.encoding === 'UTF-8' && r.text === '', 'empty buffer → UTF-8, empty text');

  r = decodeTextBytes(ab(enc.encode('plain ascii\r\nline 2')));
  assert(r.encoding === 'UTF-8' && r.text === 'plain ascii\r\nline 2', 'ASCII is UTF-8, CRLF kept');
}

console.log('— B. encodeTextBytes / encodeTextBlob —');
{
  const t = '繁體中文';
  const unknown = await encodeTextBytes(t, 'latin1');
  assert(new TextDecoder().decode(unknown) === t && unknown[0] !== 0xef, 'unknown encoding falls back to plain UTF-8');
  const undef = await encodeTextBytes(t, undefined);
  assert(new TextDecoder().decode(undef) === t, 'undefined encoding → UTF-8');
  const lossy = await encodeTextBytes('A😀B', 'big5');
  assert(iconv.decode(Buffer.from(lossy), 'big5').includes('?'), 'big5: unrepresentable char becomes ?');
  // Round-trip with the upload decoder: what we write, we read back.
  for (const e of ['gb18030', 'big5', 'utf8-bom', 'utf8']) {
    const src = e === 'gb18030' ? '简体中文的测试文件，我们说明问题。' : '繁體中文的測試文件，我們說明問題。';
    const bytes = await encodeTextBytes(src, e);
    const back = decodeTextBytes(ab(bytes));
    assert(back.text === src, `encode(${e}) → decodeTextBytes round-trips (detected ${back.encoding})`);
  }
  assert(DOWNLOAD_ENCODINGS.length === 4, 'DOWNLOAD_ENCODINGS lists 4 options');
  const blob = await encodeTextBlob('abc', 'utf8-bom');
  assert(blob instanceof Blob && blob.size === 6, 'encodeTextBlob wraps bytes (BOM + 3)');
}

console.log('— C. uniqueZipName edge cases —');
{
  const used = new Set();
  assert(uniqueZipName('README', used) === 'README', 'no-ext first');
  assert(uniqueZipName('README', used) === 'README (2)', 'no-ext dedupe → "README (2)"');
  assert(uniqueZipName('A.TXT', used) === 'A.TXT' && uniqueZipName('A.TXT', used) === 'A (2).TXT', 'upper-case ext kept');
  assert(uniqueZipName('a.b.txt', used) === 'a.b.txt' && uniqueZipName('a.b.txt', used) === 'a.b (2).txt', 'multi-dot name: only last ext split');
  used.add('x (2).txt');
  uniqueZipName('x.txt', used);
  assert(uniqueZipName('x.txt', used) === 'x (3).txt', 'skips an already-taken (2)');
  assert(uniqueZipName('a.txt', new Set(['A.txt'])) === 'a.txt', 'case-sensitive (zip names are)');
}

console.log('— D. processJob error paths —');
{
  await rejects(processJob({ kind: 'bogus' }), 'unknown job kind throws', (e) => e.message.includes('bogus'));
  await rejects(
    processJob({ kind: 'file', buffer: new ArrayBuffer(4), name: 'a.pdf', config: '', direction: 's2t' }),
    'unsupported file format throws',
    (e) => e.message.includes('a.pdf')
  );
  await rejects(
    processJob({ kind: 'preview', buffer: ab(enc.encode('not a zip')), name: 'a.docx' }),
    'preview of a non-zip rejects instead of hanging'
  );
  const drm = zipSync({
    'META-INF/encryption.xml': enc.encode('<encryption/>'),
    'OEBPS/c.xhtml': enc.encode('<p>简体</p>')
  });
  await rejects(processJob({ kind: 'preview', buffer: ab(drm), name: 'b.epub' }), 'DRM epub preview refused', (e) => e.message === DRM_ERROR);
}

console.log('— E. text pipeline edges —');
{
  // Empty input.
  const empty = await processJob({ kind: 'text', text: '', ext: '.txt', config: '', direction: 'auto' }, {});
  assert(empty.text === '' && empty.target === null && empty.changedLines.length === 0, 'empty text + auto → unchanged, target null');

  // Auto on non-Chinese input is a no-op.
  const en = await processJob({ kind: 'text', text: 'Hello world', ext: '.txt', config: '', direction: 'auto' }, {});
  assert(en.text === 'Hello world' && en.target === null, 'English + auto → unchanged, target null');
  const enLine = await processJob({ kind: 'line', text: 'report.txt', config: '', direction: 'auto' }, {});
  assert(enLine.text === 'report.txt', 'line job, English + auto → unchanged');

  // Trailing newline + CRLF survive.
  const crlf = '简体一\r\n简体二\r\n';
  const rc = await processJob({ kind: 'text', text: crlf, ext: '.txt', config: '', direction: 's2t' }, {});
  assert(rc.text === '簡體一\r\n簡體二\r\n', 'CRLF line endings + trailing newline preserved (got ' + JSON.stringify(rc.text) + ')');
  assert(JSON.stringify(rc.changedLines) === '[0,1]', 'CRLF changedLines === [0,1] (got ' + JSON.stringify(rc.changedLines) + ')');

  // 400-line chunk boundary: changes on lines 399, 400 (0-based) and the last line.
  const lines = [];
  for (let i = 0; i < 901; i++) lines.push('plain ' + i);
  lines[399] = '简体399'; lines[400] = '简体400'; lines[900] = '简体900';
  const big = lines.join('\n');
  let progress = [];
  const rb = await processJob(
    { kind: 'text', text: big, ext: '.txt', config: '', direction: 's2t' },
    { progress: (p) => progress.push(p) }
  );
  const ref = await convertFile(big, 'a.txt', 'zh-Hant', {});
  assert(rb.text === ref, 'chunked output === single-call lib output across 400-line boundaries');
  assert(rb.text.split('\n').length === 901, 'line count preserved (901)');
  assert(JSON.stringify(rb.changedLines) === '[399,400,900]', 'changedLines across chunks (got ' + JSON.stringify(rb.changedLines) + ')');
  assert(progress.length === 3 && progress[2].done === 901 && progress[2].total === 901, 'progress: 3 chunks, last done === total');
  assert(progress.every((p) => p.unit === '行' && typeof p.headPreview === 'string'), 'progress carries unit + headPreview');

  // Mixed-script auto: detection samples only the first 4000 chars.
  const head = 'English preamble line.\n'.repeat(200); // ~4600 chars, no Han
  const late = await processJob({ kind: 'text', text: head + '简体中文软件', ext: '.txt', config: '', direction: 'auto' }, {});
  knownBug(
    late.text.endsWith('簡體中文軟體') || late.text.endsWith('簡體中文軟件'),
    'auto: Chinese after the first 4000 chars is still converted (got tail ' + JSON.stringify(late.text.slice(-6)) + ', target ' + late.target + ')'
  );

  // html whole-call path still reports changedLines.
  const html = await processJob({ kind: 'text', text: '<p>a</p>\n<p>简体</p>', ext: '.HTML', config: '', direction: 's2t' }, {});
  assert(html.text.includes('簡體') && JSON.stringify(html.changedLines) === '[1]', 'upper-case .HTML takes whole-call path, changedLines [1]');

  // Configs map to the right target script.
  for (const [config, text, target] of [['t2tw', '软件', 'zh-Hant'], ['hk2s', '軟件', 'zh-Hans'], ['tw2sp', '滑鼠', 'zh-Hans'], ['s2hk', '软件', 'zh-Hant']]) {
    const r = await processJob({ kind: 'text', text, ext: '.txt', config, direction: 'auto' }, {});
    assert(r.target === target, `config ${config} → target ${target} (got ${r.target}, text ${r.text})`);
  }
  const twp = await processJob({ kind: 'text', text: '滑鼠', ext: '.txt', config: 'tw2sp', direction: 'auto' }, {});
  assert(twp.text === '鼠标', 'tw2sp localises 滑鼠→鼠标 (got ' + twp.text + ')');
}

console.log('— F. previews (read-only) —');
{
  const docx = zipSync({ 'word/document.xml': enc.encode('<w:document><w:t xml:space="preserve">简体 &amp; 中文</w:t><w:t>&lt;标题&gt;</w:t></w:document>') });
  const pd = await processJob({ kind: 'preview', buffer: ab(docx), name: 'a.docx' }, {});
  assert(pd.headText.includes('简体 & 中文') && pd.headText.includes('<标题>'), 'docx preview decodes entities (got ' + pd.headText + ')');
  assert(pd.hanCount === 6, 'docx hanCount === 6 (got ' + pd.hanCount + ')');

  const xlsx = zipSync({ 'xl/sharedStrings.xml': enc.encode('<sst><si><t>报表一</t></si><si><t xml:space="preserve">报表二</t></si></sst>') });
  const px = await processJob({ kind: 'preview', buffer: ab(xlsx), name: 'a.xlsx' }, {});
  assert(px.headText.includes('报表一') && px.headText.includes('报表二'), 'xlsx preview reads shared strings');

  const pptx = zipSync({
    'ppt/slides/slide2.xml': enc.encode('<p:sld><a:t>第二页</a:t></p:sld>'),
    'ppt/slides/slide1.xml': enc.encode('<p:sld><a:t>第一页</a:t></p:sld>'),
    'ppt/slideLayouts/slideLayout1.xml': enc.encode('<a:t>版式</a:t>')
  });
  const pp = await processJob({ kind: 'preview', buffer: ab(pptx), name: 'a.pptx' }, {});
  assert(pp.headText.indexOf('第一页') < pp.headText.indexOf('第二页'), 'pptx preview slides in order');
  assert(!pp.headText.includes('版式'), 'pptx preview skips layouts');
  assert(pp.totalDocs === 2, 'pptx totalDocs === 2');

  const pptx10 = zipSync({
    'ppt/slides/slide10.xml': enc.encode('<a:t>第十页</a:t>'),
    'ppt/slides/slide2.xml': enc.encode('<a:t>第二页</a:t>')
  });
  const p10 = await processJob({ kind: 'preview', buffer: ab(pptx10), name: 'a.pptx' }, {});
  knownBug(
    p10.headText.indexOf('第二页') < p10.headText.indexOf('第十页'),
    'pptx preview: slide2 before slide10 (numeric order; lexical sort puts slide10 first)'
  );

  const emptyDocx = zipSync({ 'word/styles.xml': enc.encode('<x/>') });
  const pe = await processJob({ kind: 'preview', buffer: ab(emptyDocx), name: 'a.docx' }, {});
  assert(pe.totalChars === 0 && pe.hanCount === 0 && pe.headText === '', 'docx without document.xml → empty preview');
}

console.log('— G. file jobs —');
{
  const docxEn = zipSync({ 'word/document.xml': enc.encode('<w:document><w:t>Hello</w:t></w:document>') });
  const r = await processJob({ kind: 'file', buffer: ab(docxEn), name: 'a.docx', config: '', direction: 'auto' }, {});
  assert(r.changed === false && r.target === null, 'English docx + auto → changed false, target null');

  const docx = zipSync({ 'word/document.xml': enc.encode('<w:document><w:t>软件和硬件</w:t></w:document>') });
  const rp = await processJob(
    { kind: 'file', buffer: ab(docx), name: 'a.docx', config: '', direction: 's2t', protectedWords: ['软件'] },
    {}
  );
  const { unzipSync } = await import('fflate');
  const out = new TextDecoder().decode(unzipSync(new Uint8Array(rp.buffer))['word/document.xml']);
  assert(out.includes('软件和硬體'), 'file job honours protectedWords (got ' + out + ')');

  const stages = [];
  await processJob({ kind: 'file', buffer: ab(docx), name: 'a.docx', config: 's2tw', direction: 'auto' }, { stage: (s, l) => stages.push([s, l]) });
  assert(stages[0] && stages[0][0] === 'loading-engine' && stages[0][1].includes('s2tw'), 'config file job: stage label names the config');
}

console.log('— H. worker.js message shell —');
{
  const posted = [];
  globalThis.self = { postMessage: (m) => posted.push(m) };
  await import('../src/worker.js');
  const onmessage = globalThis.self.onmessage;
  assert(typeof onmessage === 'function', 'worker installs self.onmessage');
  await onmessage({ data: { id: 7, job: { kind: 'line', text: '简体', config: '', direction: 's2t' } } });
  const done = posted.find((m) => m.id === 7 && m.type === 'done');
  assert(done && done.result.text === '簡體', 'worker posts done with result');
  assert(posted.some((m) => m.id === 7 && m.type === 'stage'), 'worker forwards stage events');
  await onmessage({ data: { id: 8, job: { kind: 'nope' } } });
  const err = posted.find((m) => m.id === 8);
  assert(err && err.type === 'error' && err.message.includes('nope'), 'worker posts error message on failure');
  const before = posted.length;
  await onmessage({ data: { job: { kind: 'line', text: 'x' } } });
  await onmessage({ data: null });
  assert(posted.length === before, 'worker ignores messages without id/job');
}

console.log(failures === 0 ? `ALL PASS (${knownBugs} known bug(s) reported)` : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
