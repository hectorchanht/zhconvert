// Wiring tests (plain node, no DOM):
//   node test-fixtures/test-wiring.mjs
// Pins the v2 contract: the site's convert-core converts ONLY through
// @dawn-studio/zh-convert, with the semantics the UI depends on.
//   1. DEFAULT-DIRECTION REGRESSION — the 2026-11-24 bug: the site's
//      OpenCC config picker defaulted to 's2t' and any non-empty config
//      overrode the direction control, so a default 繁→簡 conversion ran
//      s2t on Traditional text and returned it unchanged ("已經係目標
//      文字"). The fixed defaults are config='' + direction='auto': a
//      Simplified input MUST come back Traditional, and an explicit
//      繁→簡 MUST come back Simplified. If either returns its input,
//      the bug is back.
//   2. Core output === lib convertFile output for the same settings
//      (txt / srt / json / html) — no private conversion semantics.
//   3. File jobs round-trip docx/xlsx/pptx through the UI path.
//   4. protectedWords reach the engine; OpenCC config reaches files.

import { zipSync, unzipSync } from 'fflate';
import { convertFile } from '@dawn-studio/zh-convert';
import { processJob } from '../src/convert-core.js';

let failures = 0;
function assert(cond, label) {
  if (cond) console.log('  ok  ' + label);
  else { failures++; console.error('FAIL  ' + label); }
}
const dec = new TextDecoder();

console.log('— 1. default-direction regression —');
{
  const simp = '简体中文软件和视频';
  const r = await processJob({ kind: 'text', text: simp, ext: '.txt', config: '', direction: 'auto' }, {});
  assert(r.text !== simp, 'auto + no config: Simplified input is NOT returned unchanged');
  assert(r.text === '簡體中文軟體和視頻' || r.text.includes('簡體中文'), 'auto detects Simplified → Traditional (got: ' + r.text + ')');
  assert(r.target === 'zh-Hant', 'auto target is zh-Hant');

  const trad = '繁體中文軟體和視頻';
  const r2 = await processJob({ kind: 'text', text: trad, ext: '.txt', config: '', direction: 't2s' }, {});
  assert(r2.text !== trad, 'explicit 繁→簡: Traditional input is NOT returned unchanged');
  assert(r2.text === '繁体中文软件和视频', 'explicit 繁→簡 converts (got: ' + r2.text + ')');

  const r3 = await processJob({ kind: 'text', text: trad, ext: '.txt', config: '', direction: 'auto' }, {});
  assert(r3.target === 'zh-Hans' && r3.text === '繁体中文软件和视频', 'auto detects Traditional → Simplified (got: ' + r3.text + ')');
}

console.log('— 2. core === lib convertFile —');
{
  const cases = [
    { ext: '.txt', filename: 'a.txt', text: '第一行简体\n第二行头发\nplain line', config: '', direction: 's2t', target: 'zh-Hant', opts: undefined },
    { ext: '.srt', filename: 'a.srt', text: '1\n00:00:01,000 --> 00:00:02,000\n简体字幕\n\n2\n00:00:03,000 --> 00:00:04,000\n头发', config: '', direction: 's2t', target: 'zh-Hant', opts: undefined },
    { ext: '.json', filename: 'a.json', text: '{"title":"简体标题","n":42}', config: '', direction: 's2t', target: 'zh-Hant', opts: undefined },
    { ext: '.html', filename: 'a.html', text: '<p title="简体属性">简体正文</p><script>var s="简体脚本";</script>', config: '', direction: 's2t', target: 'zh-Hant', opts: undefined },
    { ext: '.txt', filename: 'a.txt', text: '鼠标和软件', config: 's2twp', direction: 'auto', target: 'zh-Hant', opts: { engine: 'opencc', config: 's2twp' } }
  ];
  for (const c of cases) {
    const viaCore = await processJob({ kind: 'text', text: c.text, ext: c.ext, config: c.config, direction: c.direction }, {});
    const viaLib = await convertFile(c.text, c.filename, c.target, c.opts);
    assert(viaCore.text === viaLib, `${c.ext} (config=${c.config || '—'}): core output === lib convertFile output`);
  }
  // Subtitle timing lines survive; JSON keys/numbers survive.
  const srt = await processJob({ kind: 'text', text: '1\n00:00:01,000 --> 00:00:02,000\n简体字幕', ext: '.srt', config: '', direction: 's2t' }, {});
  assert(srt.text.includes('00:00:01,000 --> 00:00:02,000') && srt.text.includes('簡體字幕'), 'srt: timing untouched, dialogue converted');
  const json = await processJob({ kind: 'text', text: '{"简体键":"简体值","n":42}', ext: '.json', config: '', direction: 's2t' }, {});
  assert(json.text.includes('"简体键"') && json.text.includes('簡體值') && json.text.includes('42'), 'json: keys + numbers untouched, values converted');
}

console.log('— 3. file jobs through the UI path (docx/xlsx/pptx) —');
{
  const enc = new TextEncoder();
  const docx = zipSync({
    'word/document.xml': enc.encode('<w:document><w:body><w:p><w:r><w:t>简体中文</w:t></w:r></w:p></w:body></w:document>'),
    'word/styles.xml': enc.encode('<w:styles><w:style w:name="简体"/></w:styles>')
  });
  const r = await processJob({ kind: 'file', buffer: docx.buffer.slice(0), name: 'a.docx', config: '', direction: 's2t' }, {});
  assert(r.changed === true, 'docx job changed');
  const outDoc = dec.decode(unzipSync(new Uint8Array(r.buffer))['word/document.xml']);
  assert(outDoc.includes('簡體中文'), 'docx <w:t> converted');
  const back = await processJob({ kind: 'file', buffer: r.buffer.slice(0), name: 'a.docx', config: '', direction: 't2s' }, {});
  const backDoc = dec.decode(unzipSync(new Uint8Array(back.buffer))['word/document.xml']);
  assert(backDoc.includes('简体中文'), 'docx round-trips back to Simplified');

  const xlsx = zipSync({
    'xl/sharedStrings.xml': enc.encode('<sst><si><t>简体报表</t></si></sst>'),
    'xl/worksheets/sheet1.xml': enc.encode('<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>')
  });
  const rx = await processJob({ kind: 'file', buffer: xlsx.buffer.slice(0), name: 'a.xlsx', config: '', direction: 's2t' }, {});
  assert(rx.changed === true, 'xlsx job changed');
  assert(dec.decode(unzipSync(new Uint8Array(rx.buffer))['xl/sharedStrings.xml']).includes('簡體報表'), 'xlsx shared strings converted');

  const pptx = zipSync({
    'ppt/slides/slide1.xml': enc.encode('<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>简体演示</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>')
  });
  const rp = await processJob({ kind: 'file', buffer: pptx.buffer.slice(0), name: 'a.pptx', config: '', direction: 's2t' }, {});
  assert(rp.changed === true, 'pptx job changed');
  assert(dec.decode(unzipSync(new Uint8Array(rp.buffer))['ppt/slides/slide1.xml']).includes('簡體演示'), 'pptx <a:t> converted');
}

console.log('— 4. protected words + config localisation —');
{
  const r = await processJob(
    { kind: 'text', text: '软件和硬件', ext: '.txt', config: '', direction: 's2t', protectedWords: ['软件'] },
    {}
  );
  assert(r.text === '软件和硬體', 'protected word 软件 survives, the rest converts (got: ' + r.text + ')');
  // conv-688/689: 占 is in the library's block list and shares a line with an ASS style block.
  const ass = await processJob({ kind: 'text', text: '{\\fn微软雅黑}占卜头发', ext: '.ass', config: '', direction: 's2t' }, {});
  assert(ass.text === '{\\fn微软雅黑}占卜頭髮', 'ass: 占 stays, the style block on its line survives (got: ' + ass.text + ')');
  const r2 = await processJob({ kind: 'text', text: '鼠标', ext: '.txt', config: 's2twp', direction: 'auto' }, {});
  assert(r2.text === '滑鼠', 's2twp localises 鼠标→滑鼠 (got: ' + r2.text + ')');
}

console.log('— 5. changedLines + line job —');
{
  const r = await processJob({ kind: 'text', text: '第一行\n简体行\n第三行', ext: '.txt', config: '', direction: 's2t' }, {});
  assert(JSON.stringify(r.changedLines) === '[1]', 'changedLines === [1] (got ' + JSON.stringify(r.changedLines) + ')');
  const ln = await processJob({ kind: 'line', text: '简体文件名', config: '', direction: 's2t' }, {});
  assert(ln.text === '簡體文件名', 'line job converts a filename');
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
