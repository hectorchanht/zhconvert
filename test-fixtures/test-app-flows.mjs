// App-flow tests, round 5 (plain node, no browser, no new dependency):
//   node test-fixtures/test-app-flows.mjs
// Added 2026-12-21 by a coverage burn. Rounds 1–4 tested the core and lifted
// single helpers out of main.js. Nothing ran main.js ITSELF, so the flows a
// visitor uses (type → convert, upload, batch, zip, swap, clear, settings,
// history) could break with every suite green.
//
// Here the REAL src/main.js is imported against a small fake DOM built from
// the REAL index.html: element ids, <select> options and direction buttons
// come from the markup, so an id removed from the page fails here too. Jobs
// run through a fake Worker that calls the real processJob, so conversions
// are real; `app.hold()` delays replies to test overlapping actions.
//
// [KNOWN BUG] tests assert the CORRECT behaviour; they are reported but do
// not fail the run (same convention as test-coverage.mjs).

import { readFileSync } from 'node:fs';
import { unzipSync, zipSync } from 'fflate';
import iconv from 'iconv-lite';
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(5); }
  throw new Error('timed out waiting for: ' + what);
}

// ---- fake DOM -----------------------------------------------------------------
const HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = []; this.listeners = {}; this.dataset = {}; this.style = {}; this.attrs = {};
    this.hidden = false; this.disabled = false; this.open = false; this.value = ''; this.title = '';
    this._text = ''; this._html = '';
    const set = new Set();
    this.classes = set;
    this.classList = {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, on = !set.has(c)) => { on ? set.add(c) : set.delete(c); return on; }
    };
  }
  set className(v) { this.classes.clear(); v.split(/\s+/).filter(Boolean).forEach((c) => this.classes.add(c)); }
  get className() { return [...this.classes].join(' '); }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set innerHTML(v) { this._html = String(v); this._text = ''; this.children = []; }
  get innerHTML() { return this._html; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...kids) { for (const k of kids) this.children.push(...(k.isFragment ? k.children : [k])); }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  fire(t, extra = {}) {
    const e = { currentTarget: this, target: this, preventDefault() { this.prevented = true; }, ...extra };
    for (const fn of this.listeners[t] || []) fn(e);
    return e;
  }
  click() { if (!this.disabled) this.fire('click'); }
}

let instance = 0;
async function boot({ storage = {} } = {}) {
  const els = {};
  for (const m of HTML.matchAll(/<([a-z]+)\b([^>]*?)\sid="([^"]+)"([^>]*)>/g)) {
    const el = new El(m[1]);
    const attrs = m[2] + ' ' + m[4];
    el.hidden = /\shidden\b/.test(attrs);
    el.disabled = /\sdisabled\b/.test(attrs);
    if (m[1] === 'select') {
      const body = HTML.slice(m.index, HTML.indexOf('</select>', m.index));
      el.options = [...body.matchAll(/<option value="([^"]*)"/g)].map((o) => ({ value: o[1] }));
      el.value = el.options[0].value;
    }
    els[m[3]] = el;
  }
  els.progressFill.parentElement = new El('div');
  const seg = [...HTML.matchAll(/<button data-dir="([^"]+)"/g)].map((m) => {
    const b = new El('button'); b.dataset.dir = m[1]; return b;
  });

  const store = new Map(Object.entries(storage));
  const downloads = [];
  const blobs = new Map();
  const document = {
    documentElement: new El('html'),
    getElementById: (id) => els[id] ?? null,
    querySelectorAll: (s) => (s === '.seg button' ? seg : []),
    createTextNode: (t) => { const n = new El('#text'); n.textContent = t; return n; },
    createDocumentFragment: () => { const f = new El('#frag'); f.isFragment = true; return f; },
    createElement: (tag) => {
      const el = new El(tag);
      if (tag === 'a') el.click = () => downloads.push({ name: el.download, blob: blobs.get(el.href) });
      return el;
    }
  };
  const window = new El('window');
  window.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const clipboard = [];

  // Fake Worker → real core. While held, finished replies queue up.
  let gate = null;
  const jobs = [];
  class FakeWorker {
    postMessage({ id, job }) {
      jobs.push(job);
      const post = (data) => this.onmessage({ data });
      const myGate = gate && gate.promise;
      processJob(job, {
        progress: (p) => post({ id, type: 'progress', ...p }),
        stage: (stage, label) => post({ id, type: 'stage', stage, label })
      }).then(
        async (result) => { await myGate; post({ id, type: 'done', result }); },
        async (e) => { await myGate; post({ id, type: 'error', message: e.message }); }
      );
    }
    terminate() {}
  }

  const globals = {
    document, window, Worker: FakeWorker,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    navigator: { clipboard: { writeText: async (t) => { clipboard.push(t); } } }
  };
  for (const [k, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  }
  URL.createObjectURL = (b) => { const u = 'blob:' + blobs.size; blobs.set(u, b); return u; };
  URL.revokeObjectURL = () => {};

  await import(`../src/main.js?instance=${++instance}`);

  return {
    els, seg, store, downloads, clipboard, jobs, window,
    type(text) { els.input.value = text; els.input.fire('input'); },
    upload(...files) { els.file.files = files; els.file.fire('change'); },
    dir(d) { seg.find((b) => b.dataset.dir === d).click(); },
    hold() {
      let open;
      const promise = new Promise((r) => { open = r; });
      gate = { promise };
      return () => { gate = null; open(); };
    },
    history: () => JSON.parse(store.get('zhconvert:history') || '[]')
  };
}
/** Visible output text with the highlight markup removed. */
const shown = (app) => app.els.outView.innerHTML.replace(/<br \/>/g, '\n').replace(/<[^>]+>/g, '');
const bytesOf = async (d) => new Uint8Array(await d.blob.arrayBuffer());
const textOf = async (d) => new TextDecoder().decode(await bytesOf(d));
const enc = new TextEncoder();
const docx = (text) => zipSync({ 'word/document.xml': enc.encode(`<w:document><w:t>${text}</w:t></w:document>`) });
const docxText = (bytes) => new TextDecoder().decode(unzipSync(bytes)['word/document.xml']);
const fixture = (n) => new File([readFileSync(new URL('./' + n, import.meta.url))], n);

const scenarios = [];
const scenario = (name, fn) => scenarios.push([name, fn]);

// ---- A. typing ------------------------------------------------------------------
scenario('A. type → auto-convert → copy / download', async () => {
  const app = await boot();
  const { els } = app;
  assert(els.copy.disabled && els.download.disabled, 'boot: nothing to copy or download');
  assert(els.historyBox.hidden, 'boot: empty history is hidden');
  assert(app.jobs.length === 0, 'boot: no job runs, so no dictionary loads');

  app.type('头发\nplain <b>');
  await until(() => !els.download.disabled, 'auto-convert');
  assert(shown(app) === '頭髮\nplain &lt;b&gt;', `output converted, user HTML escaped (got ${JSON.stringify(shown(app))})`);
  assert(els.outView.innerHTML.includes('<mark>頭髮</mark>'), 'changed characters highlighted');
  assert(els.detectChip.textContent === '偵測：簡體 → 繁體', 'detected direction shown');
  assert(/1 行有變動/.test(els.outStats.textContent), `stats count changed lines (got "${els.outStats.textContent}")`);

  els.diffBox.open = true; els.diffBox.fire('toggle');
  assert(els.diffList.textContent === '#1 头发 → 頭髮', `diff list names the line (got "${els.diffList.textContent}")`);
  els.viewPlain.click();
  assert(!els.outView.innerHTML.includes('<mark>'), 'plain view drops the highlight');

  els.copy.click();
  await until(() => app.clipboard.length, 'copy');
  assert(app.clipboard[0] === '頭髮\nplain <b>', 'copy gives raw text, not escaped HTML');
  els.download.click();
  await until(() => app.downloads.length, 'download');
  assert(app.downloads[0].name === 'zhconvert-converted.txt', `default download name (got ${app.downloads[0].name})`);
  assert(await textOf(app.downloads[0]) === '頭髮\nplain <b>', 'downloaded bytes match the output');
  assert(app.history().length === 1 && app.history()[0].inText === '头发\nplain <b>', 'run saved to history');

  knownBug(els.progress.hidden || els.spinner.classList.contains('done'),
    `auto-convert: the progress spinner should stop when the conversion is done (still showing "${els.progressText.textContent}")`);
});

scenario('A2. non-Chinese and already-converted text', async () => {
  const app = await boot();
  const { els } = app;
  app.type('hello');
  await until(() => els.outStats.textContent, 'no-Chinese notice');
  assert(/冇中文字/.test(els.outStats.textContent) && els.download.disabled, 'no Chinese: says so, nothing to download');
  assert(app.jobs.length === 0, 'no Chinese: no job sent');
  app.dir('s2t');
  app.type('頭髮');
  await until(() => /完全一樣/.test(els.outStats.textContent), 'no-change notice');
  assert(els.download.disabled && app.history().length === 0, 'already Traditional: no result, no history entry');

  // Default settings. detectLang knows a small character set and calls
  // everything else Traditional, so auto picks 繁→簡 and returns the input.
  const missed = [];
  for (const text of ['手机', '电脑', '视频', '软件和视频', '后面']) {
    const r = await processJob({ kind: 'text', text, ext: '.txt', config: '', direction: 'auto' }, {});
    if (r.text === text) missed.push(text);
  }
  knownBug(missed.length === 0, `auto direction: common Simplified phrases should convert to Traditional (returned unchanged: ${missed.join('、')})`);
});

// ---- B. overlapping actions --------------------------------------------------------
scenario('B. overlapping actions', async () => {
  const app = await boot();
  const { els } = app;
  const release1 = app.hold();
  app.type('头发');
  await until(() => app.jobs.length === 1, 'first job');
  const release2 = app.hold();
  app.type('简体');
  await until(() => app.jobs.length === 2, 'second job');
  release2();
  await until(() => !els.download.disabled, 'second result');
  const second = shown(app);
  release1();
  await sleep(30);
  assert(shown(app) === second && second === '簡體', `late reply for older text never overwrites the newer result (got "${shown(app)}")`);

  const release3 = app.hold();
  app.type('头发');
  await until(() => app.jobs.length === 3, 'third job');
  els.clear.click();
  release3();
  await sleep(30);
  knownBug(els.download.disabled && !shown(app).includes('頭髮'),
    `clear during a conversion: cleared text should not come back (output "${shown(app)}")`);
});

scenario('B2. typing while a document converts', async () => {
  const app = await boot();
  const { els } = app;
  app.upload(new File([docx('头发')], 'a.docx'));
  await until(() => !els.fcDownload.disabled, 'first docx result');
  const release = app.hold();
  els.convert.click();
  await until(() => app.jobs.filter((j) => j.kind === 'file').length === 2, 'second file job');
  app.type('软件');
  await sleep(500); // let the auto-convert timer fire while busy
  release();
  await until(() => !els.convert.disabled, 'busy state cleared');
  assert(!els.convert.disabled, 'busy state is always released');
  knownBug(!/null/.test(els.progressText.textContent),
    `typing during a document conversion should not raise an internal error (got "${els.progressText.textContent}")`);
  await sleep(600);
  knownBug(app.jobs.some((j) => j.kind === 'text'), 'text typed during a document conversion should still auto-convert afterwards');
});

// ---- C. settings ---------------------------------------------------------------------
scenario('C. settings: restore, save, re-convert', async () => {
  const app = await boot({
    storage: {
      'zhconvert:theme': 'light', 'zhconvert:direction': 't2s', 'zhconvert:config': '',
      'zhconvert:encoding': 'big5', 'zhconvert:protect': '頭髮，軟件'
    }
  });
  const { els } = app;
  assert(document.documentElement.dataset.theme === 'light', 'saved theme applied');
  assert(els.encodingSel.value === 'big5' && els.protectInput.value === '頭髮，軟件', 'saved encoding + protected words restored');
  assert(app.seg.filter((b) => b.classList.contains('on')).map((b) => b.dataset.dir).join() === 't2s', 'saved direction button is the only one lit');
  app.type('頭髮變體');
  await until(() => !els.download.disabled, 'convert');
  assert(shown(app) === '頭髮变体', `restored direction + protected word reach the engine (got "${shown(app)}")`);

  els.themeToggle.click();
  assert(app.store.get('zhconvert:theme') === 'system', 'theme cycles light → system and is saved');

  const before = app.jobs.length;
  els.config.value = 's2twp'; els.config.fire('change');
  assert(app.store.get('zhconvert:config') === 's2twp', 'config saved');
  await until(() => app.jobs.length > before, 're-convert');
  assert(app.jobs.at(-1).config === 's2twp', 'config change re-runs the current text with it');

  const bad = await boot({ storage: { 'zhconvert:theme': 'neon', 'zhconvert:direction': 'up', 'zhconvert:config': 'x2y', 'zhconvert:encoding': 'utf7', 'zhconvert:history': '{oops' } });
  assert(document.documentElement.dataset.theme === 'dark' && bad.els.config.value === '' && bad.els.encodingSel.value === 'utf8',
    'unknown saved values fall back to defaults');
  assert(bad.seg.find((b) => b.dataset.dir === 'auto').classList.contains('on'), 'unknown direction falls back to auto');

  let bootError = null;
  try { await boot({ storage: { 'zhconvert:history': '{"a":1}' } }); } catch (e) { bootError = e; }
  knownBug(!bootError, `saved history that is valid JSON but not a list should not stop the app starting (got ${bootError && bootError.message})`);
});

// ---- D. swap / history -----------------------------------------------------------------
scenario('D. swap and history restore', async () => {
  const app = await boot();
  const { els } = app;
  app.dir('s2t');
  els.swap.click();
  assert(app.store.get('zhconvert:direction') === 't2s', 'swap with no result only flips the direction');
  app.dir('s2t');
  app.type('头发');
  await until(() => !els.download.disabled, 'convert');
  els.swap.click();
  assert(els.input.value === '頭髮' && app.store.get('zhconvert:direction') === 't2s', 'swap moves the result to the input and flips direction');
  await until(() => shown(app) === '头发', 'swap back-conversion');
  assert(app.history().length === 2, 'both runs in history');

  app.dir('auto');
  await until(() => app.history().length === 3, 'direction change re-converts');
  const oldest = els.historyList.children.at(-1);
  oldest.children.at(-1).click();
  assert(els.input.value === '头发', '還原 puts the saved input back');
  els.historyClear.click();
  assert(app.history().length === 0 && els.historyBox.hidden, 'clearing history empties storage and hides the box');
});

// ---- E. single files ----------------------------------------------------------------------
scenario('E. single file upload', async () => {
  const app = await boot();
  const { els } = app;
  app.upload(new File([iconv.encode('头发和软件，这是简体中文', 'gbk')], '头发.txt'));
  await until(() => /完成/.test(els.fcStatus.textContent), 'GBK file');
  assert(/GBK/.test(els.fcMeta.textContent), `GBK detected and shown (got "${els.fcMeta.textContent}")`);
  assert(shown(app).startsWith('頭髮和'), 'GBK file decoded and converted, no mojibake');
  assert(els.spinner.classList.contains('done'), 'file flow ends in the done state');
  els.encodingSel.value = 'big5'; els.encodingSel.fire('change');
  els.download.click();
  await until(() => app.downloads.length, 'download');
  assert(app.downloads[0].name === '頭髮-converted.txt', `file name converted too (got ${app.downloads[0].name})`);
  assert(iconv.decode(Buffer.from(await bytesOf(app.downloads[0])), 'big5').startsWith('頭髮和'), 'download uses the picked encoding (Big5)');

  app.upload(new File([docx('头发')], 'a.docx'));
  await until(() => !els.fcDownload.disabled, 'docx');
  assert(els.copy.disabled, 'document result: copy disabled, download only');
  els.fcDownload.click();
  assert(app.downloads[1].name === 'a-converted.docx' && docxText(await bytesOf(app.downloads[1])).includes('頭髮'), 'docx downloads converted');
  els.fcRemove.click();
  assert(els.fileCard.hidden && els.input.value === '' && els.download.disabled, 'removing the file resets the page');

  app.upload(new File(['x'], 'movie.mp4'));
  assert(/唔支援/.test(els.bannerText.textContent) && els.fileCard.hidden, 'unsupported type refused by name');
  app.upload({ name: 'big.txt', size: 20 * 1024 * 1024 + 1 });
  assert(/太大/.test(els.bannerText.textContent), 'over 20MB refused before reading');
  app.upload(new File(['  \n'], 'empty.txt'));
  await until(() => /係空嘅/.test(els.bannerText.textContent), 'empty notice');
  assert(els.download.disabled && !els.convert.disabled, 'empty file: notice, page still usable');
  app.upload(fixture('fixture-drm.epub'));
  await until(() => els.bannerText.textContent === DRM_ERROR, 'DRM notice');
  assert(!els.convert.disabled && els.spinner.classList.contains('error'), 'DRM EPUB: exact reason shown, page still usable');
});

// ---- F. batch --------------------------------------------------------------------------------
scenario('F. batch upload', async () => {
  const app = await boot();
  const { els } = app;
  const files = [
    new File(['头发'], 'a.txt'), new File(['简体'], 'a.txt'), new File([docx('简体')], 'b.docx'),
    new File(['hello'], 'en.txt'), new File([''], 'nil.txt'), new File(['x'], 'c.exe'),
    fixture('fixture-drm.epub'), new File(['头发'], 'last.txt')
  ];
  // Dropping on the drop zone bubbles to window: both listeners get the event.
  const drop = { dataTransfer: { files, types: ['Files'] } };
  els.drop.fire('drop', drop);
  app.window.fire('drop', drop);
  assert(els.convert.disabled && els.downloadZip.disabled, 'controls locked while the batch runs');
  await until(() => els.batchSummary.textContent, 'batch end', 20000);
  assert(els.batchList.children.length === 8, 'one row per file; the bubbled second drop is ignored');
  assert(/8 個檔 · 4 完成 · 2 冇嘢好轉 · 2 失敗/.test(els.batchSummary.textContent), `summary adds up (got "${els.batchSummary.textContent}")`);
  const row = (i) => els.batchList.children[i].children[2].textContent;
  assert(/冇中文字/.test(row(3)) && /空/.test(row(4)), 'nothing-to-do rows say why');
  assert(/唔支援/.test(row(5)) && row(6).includes(DRM_ERROR), 'failed rows show the real reason');
  assert(/完成/.test(row(7)), 'a failed file does not stop the ones after it');
  assert(!els.convert.disabled && !els.downloadZip.disabled, 'controls unlocked at the end');

  els.batchList.children[1].children.at(-1).click();
  assert(app.downloads[0].name === 'a-converted (2).txt', `row download keeps the unique name (got ${app.downloads[0].name})`);
  els.downloadZip.click();
  await until(() => app.downloads.length === 2, 'zip');
  const zip = unzipSync(await bytesOf(app.downloads[1]));
  assert(Object.keys(zip).sort().join('|') === 'a-converted (2).txt|a-converted.txt|b-converted.docx|last-converted.txt',
    `zip holds exactly the finished files (got ${Object.keys(zip).join('|')})`);
  assert(new TextDecoder().decode(zip['a-converted.txt']) === '頭髮' && docxText(zip['b-converted.docx']).includes('簡體'), 'zip contents converted');
  els.clear.click();
  assert(els.batch.hidden, 'clear hides the batch list');
});

// ---- G. keyboard / paste ------------------------------------------------------------------------
scenario('G. keyboard and file paste', async () => {
  const app = await boot();
  const { els } = app;
  els.input.value = '头发';
  const e = app.window.fire('keydown', { ctrlKey: true, key: 'Enter' });
  assert(e.prevented, 'Ctrl+Enter handled');
  await until(() => !els.download.disabled, 'Ctrl+Enter');
  assert(els.spinner.classList.contains('done'), 'manual convert ends in the done state');
  app.window.fire('keydown', { metaKey: true, shiftKey: true, key: 'C' });
  await until(() => app.clipboard.length, 'copy');
  assert(app.clipboard[0] === '頭髮', 'Cmd+Shift+C copies the result');
  assert(!app.window.fire('paste', { clipboardData: { files: [] } }).prevented, 'plain text paste left to the browser');
  const p = app.window.fire('paste', { clipboardData: { files: [new File(['软件'], 'p.txt')] } });
  assert(p.prevented, 'file paste handled');
  await until(() => /p\.txt/.test(els.fcName.textContent), 'pasted file');
});

// Scenarios share globals, so they run one after another.
for (const [name, fn] of scenarios) {
  console.log(`— ${name} —`);
  try { await fn(); } catch (e) { failures++; console.error(`FAIL  ${name}: ${e.stack}`); }
}

console.log(failures ? `\n${failures} FAILURE(S)` : `\nALL PASS${knownBugs ? ` (${knownBugs} known bug(s) reported)` : ''}`);
process.exit(failures ? 1 : 0);
