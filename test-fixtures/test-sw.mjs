// Service worker tests (plain node, no browser):
//   node test-fixtures/test-sw.mjs
// Added 2026-12-21 by a coverage burn. public/sw.js sits between every
// visitor and every deploy, and nothing tested it: a mistake there serves
// stale or wrong pages while the site itself looks fine. The REAL file runs
// in a vm context with a fake Cache Storage and a scripted network.
//
// [KNOWN BUG] tests assert the CORRECT behaviour; they are reported but do
// not fail the run (same convention as test-coverage.mjs).

import { readFileSync } from 'node:fs';
import vm from 'node:vm';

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

const SW_SRC = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://zhconvert.test';

/** Boot sw.js. `net` maps pathname → () => Response (or throws); mutable. */
function boot(net) {
  const stores = new Map();
  const keyOf = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
  const open = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      match: async (r) => m.get(keyOf(r))?.clone(),
      put: async (r, res) => { m.set(keyOf(r), res); }
    };
  };
  const caches = {
    open: async (n) => open(n),
    keys: async () => [...stores.keys()],
    delete: async (n) => stores.delete(n),
    match: async (r) => {
      for (const m of stores.values()) if (m.has(keyOf(r))) return m.get(keyOf(r)).clone();
      return undefined;
    }
  };
  const calls = [];
  const state = { claimed: 0, skipped: 0 };
  const listeners = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (t, fn) => { listeners[t] = fn; },
    skipWaiting: () => { state.skipped++; },
    clients: { claim: async () => { state.claimed++; } }
  };
  const fetchFake = async (req) => {
    const path = new URL(req.url).pathname;
    calls.push(path);
    if (!net[path]) throw new TypeError('Failed to fetch');
    return net[path]();
  };
  vm.runInNewContext(SW_SRC, { self, caches, fetch: fetchFake, URL, Response, Promise });

  async function lifecycle(type) {
    const waits = [];
    listeners[type]({ waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  }
  /** Returns { handled, res, settled } — settled waits for background refresh. */
  async function request(url, { mode = 'no-cors', method = 'GET' } = {}) {
    let p = null;
    const waits = [];
    listeners.fetch({
      request: { url: new URL(url, ORIGIN).href, mode, method },
      respondWith: (x) => { p = x; },
      waitUntil: (x) => waits.push(x)
    });
    if (!p) return { handled: false };
    const res = await p;
    await Promise.all(waits);
    await new Promise((r) => setTimeout(r, 0));
    return { handled: true, res };
  }
  return { request, lifecycle, stores, calls, state };
}
const page = (body, status = 200) => () => new Response(body, { status });
const down = (net) => { for (const k of Object.keys(net)) delete net[k]; };

console.log('— A. lifecycle —');
{
  const sw = boot({});
  sw.stores.set('zhconvert-v0', new Map());
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  assert(sw.state.skipped === 1, 'install: skipWaiting, so a new worker takes over at once');
  assert(!sw.stores.has('zhconvert-v0'), 'activate: caches of older versions deleted');
  assert(sw.state.claimed === 1, 'activate: open pages claimed');
}

console.log('— B. navigations: network first —');
{
  const net = { '/': page('deploy-1') };
  const sw = boot(net);
  assert(await (await sw.request('/', { mode: 'navigate' })).res.text() === 'deploy-1', 'online: page comes from the network');
  net['/'] = page('deploy-2');
  assert(await (await sw.request('/', { mode: 'navigate' })).res.text() === 'deploy-2', 'a fresh deploy shows on the next load, never the cached page');
  net['/'] = page('oops', 503);
  const bad = await sw.request('/', { mode: 'navigate' });
  assert(bad.res.status === 503, 'server error is passed through as is');
  down(net);
  assert(await (await sw.request('/', { mode: 'navigate' })).res.text() === 'deploy-2', 'offline: last GOOD page served (the 503 was not cached)');

  let threw = false;
  try { await boot({}).request('/', { mode: 'navigate' }); } catch { threw = true; }
  assert(threw, 'offline with an empty cache: rejects (browser shows its own offline page)');
}

console.log('— C. assets: stale-while-revalidate —');
{
  const net = { '/assets/a.js': page('v1') };
  const sw = boot(net);
  assert(await (await sw.request('/assets/a.js')).res.text() === 'v1', 'first load: network');
  net['/assets/a.js'] = page('v2');
  assert(await (await sw.request('/assets/a.js')).res.text() === 'v1', 'second load: cached copy answers at once');
  assert(await (await sw.request('/assets/a.js')).res.text() === 'v2', 'and was refreshed in the background');
  net['/assets/a.js'] = page('broken', 500);
  await sw.request('/assets/a.js');
  assert(await (await sw.request('/assets/a.js')).res.text() === 'v2', 'a 500 during refresh does not replace the good copy');
  down(net);
  assert(await (await sw.request('/assets/a.js')).res.text() === 'v2', 'offline: cached asset still served');
  const miss = await sw.request('/assets/never-seen.js');
  assert(miss.res.type === 'error', 'offline + never cached: network error, not a hang');
}

console.log('— D. requests the worker must not touch —');
{
  const sw = boot({});
  assert(!(await sw.request('/', { method: 'POST' })).handled, 'POST left alone');
  assert(!(await sw.request('https://us.i.posthog.com/capture')).handled, 'cross-origin (analytics) left alone');
  assert(sw.calls.length === 0, 'no fetch issued for either');
}

console.log('— E. two pages, one offline slot —');
{
  // Every navigation is stored under /index.html, so opening /api/ replaces
  // the converter's offline copy with the API page.
  const net = { '/': page('CONVERTER'), '/api/': page('API DOCS') };
  const sw = boot(net);
  await sw.request('/', { mode: 'navigate' });
  await sw.request('/api/', { mode: 'navigate' });
  down(net);
  const body = await (await sw.request('/', { mode: 'navigate' })).res.text();
  knownBug(body === 'CONVERTER', `sw: after visiting /api/, offline / should still be the converter (got "${body}")`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : `\nALL PASS${knownBugs ? ` (${knownBugs} known bug(s) reported)` : ''}`);
process.exit(failures ? 1 : 0);
