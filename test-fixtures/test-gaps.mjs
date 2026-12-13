// Coverage-gap tests, round 2 (plain node, no DOM):
//   node test-fixtures/test-gaps.mjs
// Added 2026-12-08 by a coverage burn. test-coverage.mjs (2026-12-07)
// covered the DOM-free modules; this file reaches what was still untested:
//
//   A. main.js pure helpers — parseProtected (feeds protectedWords to the
//      engine), extOf (routes every upload to text vs binary), fmtSize,
//      firstDozen, escHtml (output pane innerHTML), truncLine,
//      commonAffix / countChangedChars (the "變動 N 字" stat) and
//      convertedFileName (download name: converted + sanitised). main.js
//      touches the DOM at import time, so the helpers are lifted out of
//      its SOURCE TEXT and evaluated in isolation — the test reads the
//      real code, it never copies it. If a helper is renamed the extractor
//      fails loudly.
//   B. convert-core paths no suite hit: engine stage labels per
//      direction, explicit direction on already-target files
//      (changed:false), auto detection on Traditional docx, preview job on
//      DRM EPUB / non-zip buffers, EPUB preview script/style stripping,
//      upper-case text ext, multi-chunk progress + protectedWords past the
//      first chunk, corrupt binary passed straight to a file job.
//
// [KNOWN BUG] tests assert the CORRECT behaviour; they are reported but do
// not fail the run (same convention as test-coverage.mjs).

import { readFileSync } from 'node:fs';
import { zipSync, unzipSync } from 'fflate';
import { processJob, DRM_ERROR } from '../src/convert-core.js';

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

// ---- helper extraction from main.js source ----------------------------------
const MAIN_SRC = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

/** Return the source of a top-level `function name(` / `async function name(` / `const name =` declaration. */
function lift(name) {
  const re = new RegExp(`^(?:async function ${name}\\(|function ${name}\\(|const ${name} = )`, 'm');
  const m = re.exec(MAIN_SRC);
  if (!m) throw new Error(`main.js: helper "${name}" not found — was it renamed?`);
  const start = m.index;
  // Arrow one-liners end at the first newline-terminated ';' with balanced braces/parens.
  let depth = 0;
  for (let i = start; i < MAIN_SRC.length; i++) {
    const c = MAIN_SRC[i];
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') {
      depth--;
      if (depth === 0 && c === '}' && /^function|^async function/.test(m[0])) return MAIN_SRC.slice(start, i + 1);
    } else if (c === ';' && depth === 0 && m[0].startsWith('const')) return MAIN_SRC.slice(start, i + 1);
  }
  throw new Error(`main.js: could not find the end of "${name}"`);
}

/** Evaluate lifted helpers together (later ones may call earlier ones); `deps` are injected globals. */
function load(names, deps = {}) {
  const body = names.map(lift).join('\n') + `\nreturn { ${names.join(', ')} };`;
  return new Function(...Object.keys(deps), body)(...Object.values(deps));
}

console.log('— A1. parseProtected —');
{
  const { parseProtected } = load(['parseProtected']);
  assert(JSON.stringify(parseProtected('干將, 乾隆，人名、 周杰倫 ')) === '["干將","乾隆","人名","周杰倫"]',
    'splits on , ， 、 and trims');
  assert(parseProtected('').length === 0 && parseProtected(null).length === 0 && parseProtected(undefined).length === 0,
    'empty / null / undefined → []');
  assert(parseProtected(' , ，、 ').length === 0, 'separators only → [] (no empty words reach the engine)');
  const many = Array.from({ length: 60 }, (_, i) => 'w' + i).join(',');
  assert(parseProtected(many).length === 50, 'capped at 50 words');
}

console.log('— A2. extOf / fmtSize / firstDozen / escHtml / truncLine —');
{
  const { extOf, fmtSize, firstDozen, escHtml, truncLine } = load(['extOf', 'fmtSize', 'firstDozen', 'escHtml', 'truncLine']);
  assert(extOf('Book.EPUB') === '.epub', 'extOf lower-cases (upper-case ext still routes as binary)');
  assert(extOf('a.tar.gz') === '.gz', 'extOf takes the last ext');
  assert(extOf('README') === '.txt' && extOf('notes.') === '.txt', 'no ext → .txt');
  assert(extOf('简体小说.txt') === '.txt', 'CJK base name');
  assert(extOf('字幕.繁體') === '.txt', 'non-ASCII "ext" → .txt');
  assert(fmtSize(2048) === '2.0 KB' && fmtSize(5 * 1024 * 1024) === '5.0 MB', 'fmtSize KB / MB');
  assert(fmtSize(1) === '0.1 KB' && fmtSize(0) === '0.1 KB', 'fmtSize floors tiny files at 0.1 KB');
  const lines = Array.from({ length: 20 }, (_, i) => 'L' + i).join('\n');
  assert(firstDozen(lines).split('\n').length === 12 && firstDozen(lines).endsWith('L11'), 'firstDozen keeps 12 lines');
  const long = 'x'.repeat(5000);
  assert(firstDozen(long) === 'x'.repeat(4000) + '\n…', 'firstDozen caps at 4000 chars + ellipsis');
  assert(escHtml('<b a="1">&amp;</b>') === '&lt;b a="1"&gt;&amp;amp;&lt;/b&gt;', 'escHtml escapes & < > (& first)');
  assert(truncLine('a'.repeat(120)) === 'a'.repeat(120), 'truncLine keeps 120');
  assert(truncLine('a'.repeat(121)) === 'a'.repeat(120) + '…', 'truncLine cuts at 120 + …');
}

console.log('— A3. commonAffix / countChangedChars —');
{
  const { commonAffix, countChangedChars } = load(['commonAffix', 'countChangedChars']);
  assert(JSON.stringify(commonAffix('abcXdef', 'abcYdef')) === '{"pre":3,"suf":3}', 'commonAffix pre/suf');
  assert(JSON.stringify(commonAffix('aaa', 'aaa')) === '{"pre":3,"suf":0}', 'identical: suffix does not double-count');
  assert(JSON.stringify(commonAffix('ab', 'aab')) === '{"pre":1,"suf":1}', 'length differs: pre+suf ≤ shorter length');
  assert(countChangedChars('头发\n不变\n软件', '頭髮\n不变\n軟件') === 3, 'counts changed chars line by line');
  assert(countChangedChars('same', 'same') === 0, 'unchanged → 0');
  assert(countChangedChars('a\nb', 'a') === 2, 'line count differs → length delta');
  // The stat shows "變動 N 字". S↔T conversion is length-preserving here,
  // so the true count is the number of differing positions (4). The
  // prefix/suffix method counts the unchanged 和 sitting between them.
  knownBug(countChangedChars('头发和头发', '頭髮和頭髮') === 4,
    `countChangedChars counts unchanged chars between two edits (got ${countChangedChars('头发和头发', '頭髮和頭髮')}, true 4)`);
}

console.log('— A4. convertedFileName (download name) —');
{
  const realRun = (job) => processJob(job, {});
  const mk = (runJob, cfg = { config: '', direction: 's2t', protectedWords: [] }) =>
    load(['convertedFileName'], { runJob, settings: () => cfg, stageHandler: () => () => {} }).convertedFileName;

  let f = mk(realRun);
  assert(await f('简体小说.txt', '.txt') === '簡體小說-converted.txt', 'filename converted + suffix');
  assert(await f('简体:说明/第一章?.srt', '.srt') === '簡體_說明_第一章_-converted.srt', 'illegal chars \\ / : * ? " < > | → _');
  assert(await f('report.final.docx', '.docx') === 'report.final-converted.docx', 'only the last ext is stripped');
  assert(await f('.txt', '.txt') === 'zhconvert-converted.txt', 'empty base → "zhconvert"');
  assert(await f('???.txt', '.txt') === '___-converted.txt', 'all-illegal base becomes underscores, not empty');

  f = mk(async () => { throw new Error('worker died'); });
  assert(await f('简体.txt', '.txt') === '简体-converted.txt', 'line job throws → original base kept');
  f = mk(async () => ({ text: '' }));
  assert(await f('简体.txt', '.txt') === '简体-converted.txt', 'line job returns empty → original base kept');
  f = mk(realRun, { config: '', direction: 'auto', protectedWords: [] });
  assert(await f('Report 2026.txt', '.txt') === 'Report 2026-converted.txt', 'auto + English name → unchanged base');
}

console.log('— B1. engine stage labels —');
{
  const labels = [];
  const stage = (s, l) => labels.push(l || s);
  await processJob({ kind: 'text', text: 'hello', ext: '.txt', config: '', direction: 'auto' }, { stage });
  await processJob({ kind: 'text', text: '简体', ext: '.txt', config: '', direction: 's2t' }, { stage });
  await processJob({ kind: 'text', text: '繁體', ext: '.txt', config: '', direction: 't2s' }, { stage });
  await processJob({ kind: 'text', text: '简体', ext: '.txt', config: '', direction: 'auto' }, { stage });
  assert(labels[0].includes('自動方向') && labels[1] === 'engine-ready', 'auto + no Chinese → 自動方向 label, still ready');
  assert(labels[2].includes('簡→繁') && labels[4].includes('繁→簡'), 'explicit s2t / t2s labels');
  assert(labels[6].includes('簡→繁'), 'auto on Simplified → resolved 簡→繁 label');
  assert(labels.filter((l) => l === 'engine-ready').length === 4, 'every job ends with engine-ready');
}

console.log('— B2. file jobs: direction edges —');
{
  const trad = zipSync({ 'word/document.xml': enc.encode('<w:document><w:t>這是繁體軟體</w:t></w:document>') });
  let r = await processJob({ kind: 'file', buffer: ab(trad), name: 'a.docx', config: '', direction: 's2t' }, {});
  assert(r.changed === false && r.target === 'zh-Hant', 'explicit s2t on Traditional docx → changed false (UI shows 已經係目標文字)');
  r = await processJob({ kind: 'file', buffer: ab(trad), name: 'a.docx', config: '', direction: 'auto' }, {});
  assert(r.changed === true && r.target === 'zh-Hans', 'auto on Traditional docx → detects 繁, converts to 簡');
  const out = new TextDecoder().decode(unzipSync(new Uint8Array(r.buffer))['word/document.xml']);
  assert(out.includes('这是繁体软') , 'auto docx output is Simplified (got ' + out + ')');
  // UI always previews first (preview throws "invalid zip data" and the
  // file is rejected), so the core's file job is never reached with junk.
  // Lock the core contract: a corrupt buffer is passed through unchanged.
  r = await processJob({ kind: 'file', buffer: new ArrayBuffer(8), name: 'a.docx', config: '', direction: 's2t' }, {});
  assert(r.changed === false, 'corrupt docx straight to file job → changed false, no throw (UI gates via preview)');
}

console.log('— B3. preview job edges —');
{
  await rejects(processJob({ kind: 'preview', buffer: new ArrayBuffer(8), name: 'a.docx' }), 'non-zip preview throws (UI shows 讀檔失敗)');
  const drm = zipSync({ mimetype: enc.encode('application/epub+zip'), 'META-INF/encryption.xml': enc.encode('<x/>') });
  await rejects(processJob({ kind: 'preview', buffer: ab(drm), name: 'd.epub' }), 'DRM EPUB preview throws DRM_ERROR', (e) => e.message === DRM_ERROR);
  const epub = zipSync({
    mimetype: enc.encode('application/epub+zip'),
    'OEBPS/c.xhtml': enc.encode('<html><head><style>p{color:red}</style><script>var x="脚本";</script></head><body><p>正文 &amp; 简体 &lt;注&gt;</p></body></html>')
  });
  const p = await processJob({ kind: 'preview', buffer: ab(epub), name: 'b.epub' }, {});
  assert(p.headText === '正文 & 简体 <注>', 'EPUB preview: script/style dropped, entities decoded (got ' + p.headText + ')');
  assert(p.hanCount === 5 && p.totalDocs === 1, 'EPUB preview: hanCount counts only visible text');
  const empty = zipSync({ 'word/other.xml': enc.encode('<x/>') });
  const pe = await processJob({ kind: 'preview', buffer: ab(empty), name: 'e.docx' }, {});
  assert(pe.headText === '' && pe.totalChars === 0 && pe.totalDocs === 0, 'docx without document.xml → empty preview (UI shows 冇文字內容)');
}

console.log('— B4. text pipeline: ext case, multi-chunk progress, protected words —');
{
  const srt = await processJob({ kind: 'text', text: '1\n00:00:01,000 --> 00:00:02,000\n简体', ext: '.SRT', config: '', direction: 's2t' }, {});
  assert(srt.text === '1\n00:00:01,000 --> 00:00:02,000\n簡體' && JSON.stringify(srt.changedLines) === '[2]', 'upper-case .SRT handled like .srt');

  const lines = Array.from({ length: 1001 }, (_, i) => (i === 0 ? '第一行简体' : i === 900 ? '软件和硬件' : '行' + i));
  const events = [];
  const r = await processJob(
    { kind: 'text', text: lines.join('\n'), ext: '.txt', config: '', direction: 's2t', protectedWords: ['软件'] },
    { progress: (e) => events.push(e) }
  );
  assert(events.length === 3, '1001 lines → 3 progress events (400-line chunks)');
  assert(events.every((e, i) => i === 0 || e.done > events[i - 1].done), 'progress.done strictly increases');
  assert(events.at(-1).done === 1001 && events.every((e) => e.total === 1001 && e.unit === '行'), 'final done === total, unit 行');
  assert(events.every((e) => e.headPreview.startsWith('第一行簡體')), 'headPreview comes from the first chunk and stays put');
  const outLines = r.text.split('\n');
  assert(outLines.length === 1001, 'line count preserved across chunks');
  assert(outLines[900] === '软件和硬體', 'protectedWords honoured in a later chunk (got ' + outLines[900] + ')');
  assert(r.changedLines.includes(0) && r.changedLines.includes(900) && r.changedLines.length === 2, 'changedLines indices are global, not per-chunk');
}

console.log(failures ? `\n${failures} FAILURE(S)` : `\nALL PASS${knownBugs ? ` (${knownBugs} known bug(s) reported)` : ''}`);
process.exit(failures ? 1 : 0);
