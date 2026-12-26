// Rendered layout check in real Chrome at 320 CSS px (WCAG 2.2 SC 1.4.10 Reflow):
//   1. an element with the `hidden` attribute is never displayed (a class with
//      `display: flex` beats the browser's own [hidden] rule);
//   2. nothing makes the page wider than the screen, or is cut off by its edge.
// Reading the CSS cannot show either, so this renders the page. Uses the installed Chrome
// (GitHub's ubuntu runners ship it); CHROME_PATH points it at another binary.
// LAYOUT_URL=https://zhconvert.dawnstudio.app checks a deployed copy instead of this tree.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

let fail = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'ok' : 'FAIL'}  ${msg}`); if (!ok) fail++; };

let server;
let origin = process.env.LAYOUT_URL?.replace(/\/$/, '');
if (!origin) {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, hmr: false },
    logLevel: 'error',
  });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
}

const audit = () => {
  const name = (el) => el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}.${el.className}`;
  const vw = document.documentElement.clientWidth;
  return {
    hiddenCount: document.querySelectorAll('[hidden]').length,
    shown: [...document.querySelectorAll('[hidden]')].filter((el) => el.checkVisibility()).map(name),
    vw,
    scrollWidth: document.documentElement.scrollWidth,
    cut: [...document.querySelectorAll('button, select, input, textarea, a')]
      .filter((el) => el.checkVisibility())
      .filter((el) => { const r = el.getBoundingClientRect(); return r.left < -0.5 || r.right > vw + 0.5; })
      .map(name),
  };
};

const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
try {
  const open = async (path, theme) => {
    const context = await browser.newContext({ viewport: { width: 320, height: 720 }, serviceWorkers: 'block' });
    // Only the page's own files: no analytics events from a test run.
    await context.route((url) => url.origin !== origin, (route) => route.abort());
    if (theme) await context.addInitScript((t) => localStorage.setItem('zhconvert:theme', t), theme);
    context.setDefaultTimeout(10000);
    const page = await context.newPage();
    await page.goto(origin + path, { waitUntil: 'load' });
    return page;
  };
  const judge = async (page, state, minHidden) => {
    const a = await page.evaluate(audit);
    check(a.hiddenCount >= minHidden, `${state}: ${a.hiddenCount} [hidden] elements inspected (expected >= ${minHidden})`);
    check(a.shown.length === 0, `${state}: no [hidden] element is displayed${a.shown.length ? ': ' + a.shown.join(' ') : ''}`);
    check(a.scrollWidth <= a.vw, `${state}: page is ${a.scrollWidth}px wide on a ${a.vw}px screen`);
    check(a.cut.length === 0, `${state}: no control is cut off${a.cut.length ? ': ' + a.cut.join(' ') : ''}`);
  };

  console.log(`— rendered layout at 320px (${origin}) —`);
  // Each scenario has its own browser context, so they run side by side.
  const firstLoad = async (theme) => judge(await open('/', theme), `first load, ${theme}`, 7);

  // The boxes must still appear when they have something to say, fit, and go away again.
  const fileCard = async () => {
    const page = await open('/');
    await page.setInputFiles('#file', {
      name: 'a-very-long-file-name-that-does-not-fit-on-a-small-phone-screen.txt',
      mimeType: 'text/plain', buffer: Buffer.from('简体中文软件', 'utf8'),
    });
    await page.waitForFunction(() => document.getElementById('fcStatus').textContent.includes('完成'));
    check(await page.isVisible('#fileCard'), 'file loaded: the file card is displayed');
    await judge(page, 'file loaded', 3);
    await page.click('#fcRemove');
    check(!(await page.isVisible('#fileCard')), 'file removed: the file card is gone');
  };
  const banner = async () => {
    const page = await open('/');
    await page.setInputFiles('#file', { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    await page.waitForFunction(() => !document.getElementById('banner').hidden);
    check(await page.isVisible('#banner'), 'unsupported file: the banner is displayed');
    await judge(page, 'banner shown', 3);
    await page.click('#bannerClose');
    check(!(await page.isVisible('#banner')), 'banner closed: the banner is gone');
  };
  // Full file name: for /api/ the dev server answers with the home page.
  const api = async () => {
    const page = await open('/api/index.html');
    check((await page.textContent('body')).includes('MCP Server'), '/api/: this is the API page');
    await judge(page, '/api/', 0);
  };
  await Promise.all([firstLoad('dark'), firstLoad('light'), firstLoad('system'), fileCard(), banner(), api()]);
} finally {
  await browser.close();
  await server?.close();
}

if (fail) { console.log(`${fail} FAILED`); process.exit(1); }
console.log('ALL PASS');
