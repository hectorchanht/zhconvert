// zh-leak seam (ticket zh-leak-zhconvert-2026-12-13): the UI is zh-Hant, but the
// demo input and the region-config examples are Simplified on purpose. They must
// sit in elements marked lang="zh-Hans" (endonym/sample rule) so zh-leak-lint and
// screen readers know. This test fails if any page leaks Simplified text, or if
// the input hint loses the overlay wiring (placeholder attributes cannot carry lang).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url);
const pages = ['index.html', 'public/api/index.html'];
let fail = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'ok' : 'FAIL'}  ${msg}`); if (!ok) fail++; };

console.log('— zh-leak-lint: no Simplified outside lang="zh-Hans" —');
// package exports hide dist/cli.js; the bin path is stable
const cli = fileURLToPath(new URL('node_modules/zh-leak-lint/dist/cli.js', root));
for (const p of pages) {
  try {
    execFileSync(process.execPath, [cli, p], { cwd: root, stdio: 'pipe' });
    check(true, `${p} clean`);
  } catch (e) {
    console.log(String(e.stdout || e.message));
    check(false, `${p} leaks Simplified`);
  }
}

console.log('— input hint overlay —');
const html = readFileSync(new URL('index.html', root), 'utf8');
const ta = html.match(/<textarea\b[^>]*\bid="input"[^>]*>/)?.[0] ?? '';
check(/\splaceholder=" "/.test(ta), 'textarea#input keeps placeholder=" " (drives :placeholder-shown)');
check(/aria-describedby="inputHint"/.test(ta), 'textarea#input is described by the hint');
const hint = html.match(/<div class="inputhint" id="inputHint">([\s\S]*?)<\/div>/)?.[1] ?? '';
check(/<span lang="zh-Hans">简体中文\s*周杰伦的软件和视频<\/span>/.test(hint), 'Simplified sample sits in lang="zh-Hans"');
const css = readFileSync(new URL('src/style.css', root), 'utf8');
check(/textarea:not\(:placeholder-shown\)\s*\+\s*\.inputhint\s*\{\s*display:\s*none/.test(css), 'hint hides once the textarea has text');

if (fail) { console.log(`${fail} FAILED`); process.exit(1); }
console.log('ALL PASS');
