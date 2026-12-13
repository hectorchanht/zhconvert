// public/api/index.html is a detail page: its .card sections hold full
// reference text (install command, MCP config), not previews. Design-lint
// T17 (conv-463, clamp previews to ~12 lines) is opted out per card with
// data-design-lint="skip". This test fails if a card loses the opt-out, so
// a new card on the page is a conscious choice (clamp + open, or skip).
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/api/index.html', import.meta.url), 'utf8');
const cards = [...html.matchAll(/<section\b[^>]*\bclass="[^"]*\bcard\b[^"]*"[^>]*>/g)].map((m) => m[0]);
let fail = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'ok' : 'FAIL'}  ${msg}`); if (!ok) fail++; };

console.log('— /api/ detail page: T17 opt-out —');
check(cards.length >= 2, `found ${cards.length} section.card (expected >= 2)`);
cards.forEach((tag, i) => check(/data-design-lint="[^"]*\bskip\b/.test(tag), `card ${i + 1} carries data-design-lint="skip"`));
check(/design-lint T17/.test(html), 'opt-out reason comment present');

if (fail) { console.log(`${fail} FAILED`); process.exit(1); }
console.log('ALL PASS');
