// One button source (Dawn-App-Playbook conv-676, design-lint T36): the .btn rules in
// src/style.css are the only place a button gets its look. Fails if a stylesheet rule paints a
// button some other way, a page grows its own copy, or a button ships without .btn (= no
// border, no fill: it stops looking clickable).
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('src/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const html = read('index.html');
const js = read('src/main.js');
const api = read('public/api/index.html');
let fail = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'ok' : 'FAIL'}  ${msg}`); if (!ok) fail++; };

console.log('— one button source —');

// Joined choices inside a framed group, and the banner's ✕ icon: not .btn by design.
const GROUPS = /^\.(seg|viewseg) button(\.on)?$/;
const SOURCE = /^\.btn(\.primary)?$/;
const own = new Set(['bannerx']);
const tags = [...html.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
const classesOf = (tag) => (tag.match(/\bclass="([^"]*)"/)?.[1] ?? '').split(/\s+/).filter(Boolean);
const inGroup = (tag) => /\bdata-dir=|\bid="view(Hi|Plain)"/.test(tag);
check(tags.length >= 14, `found ${tags.length} buttons in index.html (expected >= 14)`);
for (const tag of tags) {
  const cls = classesOf(tag);
  if (inGroup(tag) || cls.some((c) => own.has(c))) continue;
  check(cls.includes('btn'), `${tag.match(/\bid="([^"]*)"/)?.[1] ?? tag} uses .btn`);
}

const made = [...js.matchAll(/const (\w+) = document\.createElement\('button'\);([\s\S]{0,160})/g)];
check(made.length === js.split("createElement('button')").length - 1 && made.length > 0, `found ${made.length} buttons built in main.js`);
made.forEach(([, name, next], i) => check(new RegExp(`\\b${name}\\.className = 'btn\\b`).test(next), `main.js button ${i + 1} uses .btn`));

const PAINT = /(^|;)\s*(background(-color)?|border(-color)?|box-shadow)\s*:(?!\s*(0\b|none|transparent))/;
const worn = new Set(tags.flatMap(classesOf).filter((c) => !/^(btn(-\w+)?|on)$/.test(c)));
const rules = [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(([, sel, body]) => sel.split(',').map((s) => [s.trim(), body]));
const bespoke = rules.filter(([sel, body]) => PAINT.test(body) && !GROUPS.test(sel) && !SOURCE.test(sel)
  && (/(^|[\s>+~])button\b/.test(sel) || [...sel.matchAll(/\.([\w-]+)/g)].some((m) => worn.has(m[1]))));
check(bespoke.length === 0, `no button painted outside .btn${bespoke.length ? ': ' + bespoke.map(([s]) => s).join(' | ') : ''}`);

const base = rules.find(([sel]) => sel === '.btn')?.[1] ?? '';
check(/border:\s*1px solid var\(--line\)/.test(base) && /background:\s*var\(--surface\)/.test(base), '.btn has a visible border and fill');
check(!/\.btn\b[^{}]*\{/.test(api), '/api/ has no second copy of .btn');

if (fail) { console.log(`${fail} FAILED`); process.exit(1); }
console.log('ALL PASS');
