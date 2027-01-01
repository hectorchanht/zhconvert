// The BUILT app in real Chrome (the files a deploy ships, not the dev server):
//   node test-fixtures/test-built-app.mjs
// Added 2027-01-01 by the coverage baseline. The app-flow suites use a fake DOM and a fake
// Worker in Node, so a build that breaks the module Worker, the lazy dictionary chunks, the
// Buffer shim behind GBK/Big5 downloads or offline use passed every test.
//   A. typing converts in the real Worker, nothing heavy loads before that
//   B. no Worker available: the built main-thread fallback still converts
//   C. document upload and download
//   D. GB18030 / Big5 downloads (Chrome has no Buffer; Node does, so Node cannot show this)
//   E. the copy button (the clipboard itself is replaced, so a run never touches the tester's)
//   F. offline after two visits: page, Worker and dictionary all come from the service worker
//   G. analytics: typed text, file names and results never leave; opt-out sends nothing
//   H. the cross-origin dawn-lang.js: unreachable, and not answering
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import iconv from 'iconv-lite';
import { build, preview } from 'vite';
import { docx, docxText } from './app-harness.mjs';
import { launchChrome, localContext } from './browser-harness.mjs';
import { reporter } from './checks.mjs';

const { ok, knownBug, finish } = reporter();
const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = mkdtempSync(join(tmpdir(), 'zhconvert-built-'));
let server, browser;

try {
  await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: true } });
  server = await preview({ root, logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchChrome();

  const context = (options = {}) => localContext(browser, origin, { serviceWorkers: 'block', ...options });
  const open = async (ctx, waitUntil = 'load') => {
    const page = await ctx.newPage();
    page.loaded = [];
    page.on('request', (r) => page.loaded.push(new URL(r.url()).pathname));
    await page.goto(origin + '/', { waitUntil });
    return page;
  };
  const output = (page, text) => page.waitForFunction(
    (t) => document.getElementById('outView').textContent.includes(t), text, { timeout: 8000 }
  ).then(() => true, () => false);
  const savedBy = async (page, selector) => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
    return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
  };

  const typing = async () => {
    const page = await open(await context());
    const heavy = page.loaded.filter((p) => /Characters|Phrases|full-|worker|convert-core/.test(p));
    ok(heavy.length === 0, `A. no Worker or dictionary loads before the first conversion (got ${heavy.join(' ') || 'none'})`);
    await page.fill('#input', '头发');
    ok(await output(page, '頭髮'), 'A. typed text converts');
    ok(page.workers().length === 1, `A. a real Worker is running (got ${page.workers().length})`);
    ok(!page.loaded.some((p) => p.includes('convert-core')), 'A. the main-thread fallback was not used');
  };

  const noWorker = async () => {
    const ctx = await context();
    await ctx.addInitScript(() => { window.Worker = class { constructor() { throw new Error('blocked'); } }; });
    const page = await open(ctx);
    await page.fill('#input', '头发');
    ok(await output(page, '頭髮'), 'B. no Worker: the built fallback converts');
    ok(page.loaded.some((p) => p.includes('convert-core')), 'B. it ran the lazily loaded core');
  };

  const document_ = async () => {
    const page = await open(await context());
    await page.setInputFiles('#file', { name: '头发.docx', mimeType: 'application/zip', buffer: Buffer.from(docx('头发')) });
    await page.waitForFunction(() => !document.getElementById('fcDownload').disabled);
    const saved = await savedBy(page, '#fcDownload');
    ok(saved.name === '頭髮-converted.docx', `C. document name converted (got ${saved.name})`);
    ok(docxText(saved.bytes).includes('頭髮'), 'C. downloaded document opens and is converted');
  };

  const encodings = async () => {
    const page = await open(await context());
    await page.fill('#input', '头发');
    await output(page, '頭髮');
    await page.evaluate(() => document.getElementById('encodingSel').closest('details')?.setAttribute('open', ''));
    for (const encoding of ['gb18030', 'big5']) {
      await page.selectOption('#encodingSel', encoding);
      const { bytes } = await savedBy(page, '#download').catch((e) => ({ bytes: Buffer.from(String(e)) }));
      ok(iconv.decode(bytes, encoding) === '頭髮', `D. ${encoding} download has the right bytes (got ${bytes.toString('hex').slice(0, 24)})`);
    }
  };

  const clipboard = async () => {
    const ctx = await context();
    const page = await open(ctx);
    await page.evaluate(() => {
      navigator.clipboard.writeText = async (t) => { window.copied = t; };
    });
    await page.fill('#input', '头发 <b>');
    await output(page, '頭髮');
    await page.click('#copy');
    ok(await page.evaluate(() => window.copied) === '頭髮 <b>', 'E. copy button hands over the plain result');
  };

  const offline = async () => {
    const ctx = await context({ serviceWorkers: 'allow' });
    const page = await open(ctx);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.reload(); // second visit: every file now passes through the service worker
    await page.fill('#input', '头发');
    await output(page, '頭髮');
    await page.waitForLoadState('networkidle');
    await ctx.setOffline(true);
    await page.reload();
    ok(await page.isVisible('#input'), 'F. offline: the page opens');
    await page.fill('#input', '头发');
    ok(await output(page, '頭髮'), 'F. offline: text still converts');
  };

  const SECRET = '头发秘密';
  const analytics = async (optOut) => {
    const ctx = await context();
    await ctx.addInitScript((off) => {
      window.sent = [];
      navigator.sendBeacon = (url, body) => { window.sent.push(Promise.resolve(body.text?.() ?? String(body))); return true; };
      if (off) localStorage.setItem('dawn-analytics-off', '1');
    }, optOut);
    const page = await open(ctx);
    const offOrigin = [];
    page.on('request', (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith('blob:')) offOrigin.push(r.url() + (r.postData() || '')); });
    await page.setInputFiles('#file', { name: SECRET + '.txt', mimeType: 'text/plain', buffer: Buffer.from(SECRET) });
    ok(await output(page, '頭髮'), `G. ${optOut ? 'opted out' : 'default'}: file converts`);
    const events = await page.evaluate(async () => {
      window.dispatchEvent(new Event('pagehide')); // ends the session, which flushes the queue
      return Promise.all(window.sent);
    });
    if (optOut) {
      ok(events.length === 0, `G. opt-out: no event is sent (got ${events.length})`);
      return;
    }
    ok(events.some((e) => e.includes('session_start')), 'G. analytics does send its session events (so the next check means something)');
    ok(![...events, ...offOrigin].some((e) => /头发|頭髮|%E5%A4%B4%E5%8F%91/i.test(e)), 'G. no text, result or file name leaves the page');
  };

  const dawnLang = async () => {
    // Every other scenario already runs with dawn-lang.js unreachable (localContext aborts it).
    const ctx = await context();
    let asked = false;
    await ctx.route('https://dawnstudio.app/**', () => { asked = true; }); // never answers
    const page = await open(ctx, 'commit');
    const usable = await page.waitForSelector('#input', { timeout: 3000 }).then(() => true, () => false);
    ok(asked, 'H. the page asks dawnstudio.app for dawn-lang.js');
    knownBug(usable, 'H. dawnstudio.app not answering: the page should still appear within 3 s (it stays blank)');
  };

  console.log('— built app in real Chrome —');
  const scenarios = [typing, noWorker, document_, encodings, clipboard, offline, () => analytics(false), () => analytics(true), dawnLang];
  // Each scenario has its own context, so they run side by side; one that throws fails alone.
  await Promise.all(scenarios.map((run) => run().catch((e) => ok(false, `${run.name || 'analytics'}: ${e.message.split('\n')[0]}`))));
} finally {
  await browser?.close();
  await server?.close();
  rmSync(outDir, { recursive: true, force: true });
}
finish();
