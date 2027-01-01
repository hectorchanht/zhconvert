// App-flow tests, round 6 (plain node, no browser, no new dependency):
//   node test-fixtures/test-round6.mjs
// Added 2026-12-29 by a coverage burn. Round 5 ran the main happy paths of the
// real main.js. Still untested were the endings that are NOT "converted":
// nothing to do, nothing readable, too long to show, copy refused; plus
// structured text formats, window drag-drop and the swap shortcut in the app.
//
// [KNOWN BUG] tests assert the CORRECT behaviour; they are reported but do
// not fail the run (same convention as test-app-flows.mjs).

import { unzipSync, zipSync } from 'fflate';
import iconv from 'iconv-lite';
import { sleep, until, boot, shown, bytesOf, textOf, enc, docx, docxText } from './app-harness.mjs';
import { readFileSync } from 'node:fs';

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
const rejections = [];
process.on('unhandledRejection', (e) => rejections.push(e && e.message));

const scenarios = [];
const scenario = (name, fn) => scenarios.push([name, fn]);
const file = (body, name) => new File([body], name);

// ---- A. structured text formats: upload → download --------------------------------
scenario('A. structured text files keep their structure', async () => {
  const cases = [
    ['a.srt', '1\r\n00:00:01,000 --> 00:00:02,000\r\n头发\r\n', '1\r\n00:00:01,000 --> 00:00:02,000\r\n頭髮\r\n'],
    ['a.json', '{"头发":"头发","n":1}', '{"头发":"頭髮","n":1}'],
    ['a.html', '<p class="头发">头发</p><script>var a="头发"</script>', '<p class="头发">頭髮</p><script>var a="头发"</script>'],
    ['a.csv', '名,头发\r\n"a,b",1\r\n', '名,頭髮\r\n"a,b",1\r\n']
  ];
  for (const [name, src, want] of cases) {
    const app = await boot({ storage: { 'zhconvert:direction': 's2t' } });
    app.upload(file(src, name));
    await until(() => !app.els.download.disabled, name);
    app.els.download.click();
    await until(() => app.downloads.length, name + ' download');
    const got = await textOf(app.downloads[0]);
    assert(got === want, `${name}: only the Chinese content changes (got ${JSON.stringify(got)})`);
    assert(app.downloads[0].name === name.replace('.', '-converted.'), `${name}: extension kept (got ${app.downloads[0].name})`);
  }
  const app = await boot({ storage: { 'zhconvert:direction': 's2t' } });
  app.upload(file('# 头发', 'NOTES.MARKDOWN'));
  await until(() => !app.els.download.disabled, 'markdown');
  app.els.download.click();
  await until(() => app.downloads.length, 'markdown download');
  assert(app.downloads[0].name === 'NOTES-converted.md', `.MARKDOWN accepted, saved as .md (got ${app.downloads[0].name})`);
});

// ---- B. documents with nothing to do ------------------------------------------------
scenario('B. documents with nothing to convert', async () => {
  const app = await boot({ storage: { 'zhconvert:direction': 's2t' } });
  const { els } = app;
  app.upload(file(docx(''), 'blank.docx'));
  await until(() => /冇文字內容/.test(els.bannerText.textContent), 'blank docx');
  assert(!els.convert.disabled && els.fcDownload.disabled, 'blank document: notice, page usable, no download');
  app.upload(file(docx('hello'), 'en.docx'));
  await until(() => /冇中文字/.test(els.bannerText.textContent), 'English docx');
  assert(!els.convert.disabled && !app.jobs.some((j) => j.kind === 'file'), 'English document: notice, never sent for conversion');
  app.upload(file('not a zip', 'broken.docx'));
  await until(() => els.fcStatus.textContent === '讀檔失敗', 'corrupt docx');
  assert(!els.convert.disabled && els.spinner.classList.contains('error') && !els.banner.hidden, 'corrupt document: error shown, page usable');

  app.upload(file(docx('头发'), 'a.docx'));
  await until(() => !els.fcDownload.disabled, 'docx after a corrupt one');
  assert(shown(app).includes('頭髮') && app.history()[0].name === 'a.docx', 'next document converts; preview and history filled');
  assert(els.historyList.children[0].children.length === 2, 'document history row has no 還原 button');

  // Same document, now asked for Simplified: it already is.
  app.dir('t2s');
  await until(() => /冇變動/.test(els.fcStatus.textContent), 'already Simplified');
  assert(els.fcDownload.disabled && els.download.disabled && app.history().length === 1, 'unchanged document: nothing to download, no history entry');
  assert(els.spinner.classList.contains('done') && !els.convert.disabled, 'unchanged document: progress ends');
  knownBug(!shown(app).includes('頭髮'), `unchanged document: the old conversion's preview should go (still showing "${shown(app).trim()}")`);
});

scenario('B2. documents the core can convert but the page may refuse', async () => {
  const app = await boot({ storage: { 'zhconvert:direction': 's2t' } });
  const { els } = app;
  const settled = () => !els.fcDownload.disabled || !els.banner.hidden;
  // Cell text stored in the sheet itself (valid; common in generated files).
  const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>头发</t></is></c></row></sheetData></worksheet>';
  app.upload(file(zipSync({ 'xl/worksheets/sheet1.xml': enc.encode(sheet) }), 'inline.xlsx'));
  await until(settled, 'inline xlsx');
  knownBug(!els.fcDownload.disabled, `xlsx with inline cell text should convert (refused: "${els.bannerText.textContent}")`);

  // encryption.xml that only lists an obfuscated font: the text is readable.
  const book = unzipSync(readFileSync(new URL('./fixture.epub', import.meta.url)));
  book['META-INF/encryption.xml'] = enc.encode(
    '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#">' +
    '<EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/><CipherData><CipherReference URI="OEBPS/font.otf"/></CipherData></EncryptedData></encryption>');
  const app2 = await boot({ storage: { 'zhconvert:direction': 's2t' } });
  app2.upload(file(zipSync(book), 'font.epub'));
  await until(() => !app2.els.fcDownload.disabled || !app2.els.banner.hidden, 'font epub');
  knownBug(!app2.els.fcDownload.disabled, `EPUB with only an obfuscated font is not DRM and should convert (refused: "${app2.els.bannerText.textContent}")`);
});

// ---- C. text endings ------------------------------------------------------------------
scenario('C. text with nothing to convert', async () => {
  const app = await boot({ storage: { 'zhconvert:direction': 's2t' } });
  const { els } = app;
  app.upload(file('hello', 'en.txt'));
  await until(() => /冇中文字/.test(els.bannerText.textContent), 'English file');
  assert(els.download.disabled && !els.convert.disabled, 'English file: notice, nothing to download');
  app.upload(file('頭髮', 'hant.txt'));
  await until(() => /已經係目標文字/.test(els.bannerText.textContent), 'already Traditional file');
  assert(els.download.disabled && app.history().length === 0, 'already converted file: notice, no history entry');
  knownBug(els.progress.hidden || els.spinner.classList.contains('done'),
    `already converted file: the spinner should stop (still showing "${els.progressText.textContent}")`);

  app.type('头发');
  await until(() => !els.download.disabled, 'convert');
  assert(els.fileCard.hidden && !els.diffBox.hidden, 'typing leaves file mode; diff list offered');
  app.type('hello');
  await until(() => /冇中文字/.test(els.outStats.textContent), 'English text');
  assert(els.download.disabled, 'English text after a conversion: old result cannot be downloaded');
  knownBug(els.diffBox.hidden, `English text after a conversion: the old diff list should go (still showing "${els.diffSummary.textContent}")`);
});

scenario('C2. long results', async () => {
  const app = await boot({ storage: { 'zhconvert:direction': 's2t' } });
  const { els } = app;
  const src = Array(1600).fill('头发').join('\n');
  app.type(src);
  await until(() => !els.download.disabled, 'long text');
  assert(els.outView.innerHTML.split('<mark>').length - 1 === 1500 && /預覽到呢度/.test(shown(app)), 'preview stops at 1500 lines and says so');
  els.diffBox.open = true; els.diffBox.fire('toggle');
  assert(els.diffList.children.length === 201 && /仲有 1400 行/.test(els.diffList.textContent), 'diff list stops at 200 rows and counts the rest');
  els.copy.click();
  await until(() => app.clipboard.length, 'copy');
  assert(app.clipboard[0] === src.replaceAll('头发', '頭髮'), 'copy still gives every line');

  const long = '头发'.repeat(12500);
  app.type(long);
  await until(() => app.history().length === 2, '25,000 characters');
  els.historyList.children[0].children.at(-1).click();
  knownBug(els.input.value.length === long.length,
    `還原 should give back the whole text or say it was cut (saved ${long.length} characters, restored ${els.input.value.length}, no notice)`);
});

// ---- D. copy refused -----------------------------------------------------------------------
scenario('D. browser refuses the clipboard', async () => {
  const app = await boot({ storage: { 'zhconvert:direction': 's2t' }, copyFails: true });
  const { els } = app;
  app.type('头发');
  await until(() => !els.download.disabled, 'convert');
  els.copy.textContent = '複製';
  els.copy.click();
  await sleep(30);
  assert(!/已複製/.test(els.copy.textContent), 'refused copy never claims success');
  knownBug(!els.banner.hidden && !rejections.includes('clipboard denied'), 'refused copy should tell the user (nothing shown, unhandled rejection)');
});

// ---- E. batch endings --------------------------------------------------------------------------
scenario('E. batch: endings and encodings', async () => {
  const app = await boot({ storage: { 'zhconvert:direction': 's2t', 'zhconvert:encoding': 'gb18030' } });
  const { els } = app;
  const row = (i) => els.batchList.children[i].children[2].textContent;
  const run = async (...files) => { app.upload(...files); await until(() => els.batchSummary.textContent, 'batch'); };

  await run(file('頭髮', 'a.txt'), file(docx('頭髮'), 'b.docx'), file(docx('hello'), 'c.docx'), file(docx(''), 'd.docx'));
  assert(/已經係目標文字/.test(row(0)) && /已經係目標文字/.test(row(1)), 'already converted text and document rows say so');
  assert(/冇中文字/.test(row(2)) && /冇文字內容/.test(row(3)), 'English and blank document rows say so');
  assert(els.downloadZip.disabled && /0 完成 · 4 冇嘢好轉/.test(els.bannerText.textContent), 'nothing converted: banner, zip stays disabled');

  await run({ name: 'big.txt', size: 20 * 1024 * 1024 + 1 }, file('not a zip', 'x.epub'));
  assert(els.batchList.children.length === 2, 'a new batch replaces the old rows');
  assert(/太大/.test(row(0)) && /^失敗/.test(row(1)), 'oversize and corrupt rows fail with a reason');
  assert(els.spinner.classList.contains('error') && !els.convert.disabled, 'all failed: error state, page usable');

  await run(file('头发', 'a.txt'), file(docx('头发'), 'b.docx'));
  els.downloadZip.click();
  await until(() => app.downloads.length, 'zip');
  const zip = unzipSync(await bytesOf(app.downloads[0]));
  assert(iconv.decode(Buffer.from(zip['a-converted.txt']), 'gb18030') === '頭髮' && zip['a-converted.txt'].length === 4, 'zip text uses the picked encoding (GB18030)');
  assert(docxText(zip['b-converted.docx']).includes('頭髮'), 'documents in the zip ignore the text encoding');
});

// ---- F. window drag-drop, shortcut, protected words ------------------------------------------------
scenario('F. drag overlay, swap shortcut, protected words', async () => {
  const app = await boot({ storage: { 'zhconvert:direction': 's2t' } });
  const { els, window } = app;
  els.dragOverlay.hidden = true;
  window.fire('dragenter', { dataTransfer: { types: ['text/plain'] } });
  assert(els.dragOverlay.hidden, 'dragging selected text does not show the file overlay');
  const drag = { dataTransfer: { types: ['Files'], files: [] } };
  window.fire('dragenter', drag); window.fire('dragenter', drag); window.fire('dragleave', drag);
  assert(!els.dragOverlay.hidden, 'overlay stays while files are still over the window');
  window.fire('dragleave', drag);
  assert(els.dragOverlay.hidden, 'overlay goes when they leave');
  window.fire('dragenter', drag);
  assert(window.fire('drop', { dataTransfer: { types: ['Files'], files: [file('头发', 'w.txt')] } }).prevented && els.dragOverlay.hidden,
    'window drop: browser does not open the file, overlay goes');
  await until(() => !els.download.disabled, 'dropped file');

  assert(window.fire('keydown', { ctrlKey: true, shiftKey: true, key: 'S' }).prevented, 'Ctrl+Shift+S handled');
  assert(els.input.value === '頭髮' && app.store.get('zhconvert:direction') === 't2s' && els.fileCard.hidden, 'shortcut swaps and leaves file mode');
  await until(() => shown(app) === '头发', 'swap result');

  els.protectInput.value = '頭髮'; els.protectInput.fire('input');
  assert(app.store.get('zhconvert:protect') === '頭髮', 'protected words saved while typing');
  await until(() => /完全一樣/.test(els.outStats.textContent), 'protected re-convert');
  assert(app.jobs.at(-1).protectedWords.join() === '頭髮' && els.download.disabled, 'edited protected words re-run the text and are honoured');
});

// Scenarios share globals, so they run one after another.
for (const [name, fn] of scenarios) {
  console.log(`— ${name} —`);
  try { await fn(); } catch (e) { failures++; console.error(`FAIL  ${name}: ${e.stack}`); }
}
for (const r of rejections) if (r !== 'clipboard denied') { failures++; console.error('FAIL  unhandled rejection: ' + r); }

console.log(failures ? `\n${failures} FAILURE(S)` : `\nALL PASS${knownBugs ? ` (${knownBugs} known bug(s) reported)` : ''}`);
process.exit(failures ? 1 : 0);
