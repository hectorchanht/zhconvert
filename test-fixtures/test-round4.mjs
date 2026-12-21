// Coverage-gap tests, round 4 (plain node, no DOM):
//   node test-fixtures/test-round4.mjs
// Added 2026-12-14 by a coverage burn. Rounds 1–3 (test-coverage, test-gaps,
// test-round3) covered convert-core, the encoding modules and the pure
// main.js helpers. Still untested were:
//
//   A. The worker RPC layer in main.js — getWorker / runWorkerJob /
//      runCoreJob / runJob. This is the "site never hard-dies" path: if the
//      Worker cannot start or crashes, jobs must fall back to the
//      main-thread core; progress/stage events must be forwarded; a
//      transferred buffer must be a COPY so the caller can still retry.
//   B. dirLabel / settingsLabel — the direction text in stats + history.
//   C. history: pushHistory (newest first, capped at 20, survives a
//      throwing localStorage) and fmtTime (zero-padded HH:MM).
//   D. loadSetting / saveSetting under a throwing localStorage (private mode).
//   E. convert-core error paths: unsupported binary format, unknown job kind.
//
// main.js touches the DOM at import time, so helpers are lifted out of its
// SOURCE TEXT (same technique as test-gaps.mjs). Module-level state they
// close over (worker, pendingJobs, history, …) is declared fresh per load.
// `import.meta.url` and the dynamic `import('./convert-core.js')` cannot run
// inside `new Function`, so those two tokens are swapped for injected stubs
// — the swap is asserted, so a source change fails loudly.
//
// [KNOWN BUG] tests assert the CORRECT behaviour; they are reported but do
// not fail the run (same convention as test-coverage.mjs).

import { readFileSync } from 'node:fs';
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
const flush = () => new Promise((r) => setTimeout(r, 0));

// ---- helper extraction from main.js source ----------------------------------
const MAIN_SRC = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

function lift(name) {
  const re = new RegExp(`^(?:async function ${name}\\(|function ${name}\\(|const ${name} = )`, 'm');
  const m = re.exec(MAIN_SRC);
  if (!m) throw new Error(`main.js: helper "${name}" not found — was it renamed?`);
  const start = m.index;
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

/** prelude = module-state declarations; deps = injected globals; patch(src) may rewrite. */
function load(names, { prelude = '', deps = {}, patch = (s) => s, expose = [] } = {}) {
  const body = prelude + '\n' + patch(names.map(lift).join('\n')) +
    `\nreturn { ${[...names, ...expose].join(', ')} };`;
  return new Function(...Object.keys(deps), body)(...Object.values(deps));
}

// ---- A. worker RPC ------------------------------------------------------------
console.log('— A. worker RPC: getWorker / runWorkerJob / runJob fallback —');

const RPC_NAMES = ['getWorker', 'runWorkerJob', 'runCoreJob', 'runJob'];
const RPC_PRELUDE = `
  let worker = null; let workerBroken = false; let jobSeq = 0;
  const pendingJobs = new Map(); let coreModulePromise = null;`;
function rpcPatch(src) {
  const a = src.split('import.meta.url').length - 1;
  const b = src.split("import('./convert-core.js')").length - 1;
  if (a !== 1 || b !== 1) throw new Error(`main.js RPC source changed (import.meta.url×${a}, core import×${b}) — update test-round4`);
  return src.replace('import.meta.url', '__metaUrl').replace("import('./convert-core.js')", '__importCore()');
}

/** Build a fake Worker class. behaviour(worker, msg, transfer) runs on each postMessage. */
function makeWorkerClass({ throwOnCreate = false, behaviour } = {}) {
  const log = { created: 0, posts: [], terminated: 0, instances: [] };
  class FakeWorker {
    constructor(url, opts) {
      log.created++;
      if (throwOnCreate) throw new Error('Worker unsupported');
      this.url = url; this.opts = opts;
      log.instances.push(this);
    }
    postMessage(msg, transfer) {
      log.posts.push({ msg, transfer });
      setTimeout(() => behaviour && behaviour(this, msg, transfer), 0);
    }
    emit(data) { this.onmessage && this.onmessage({ data }); }
    terminate() { log.terminated++; }
  }
  return { FakeWorker, log };
}

function loadRpc(FakeWorker, coreCalls) {
  return load(RPC_NAMES, {
    prelude: RPC_PRELUDE,
    patch: rpcPatch,
    expose: ['pendingJobs', '__state'],
    deps: {
      Worker: FakeWorker,
      URL,
      __metaUrl: 'file:///src/main.js',
      __importCore: async () => ({
        processJob: async (job, emit) => {
          coreCalls.push({ job, emit });
          if (emit.stage) emit.stage('engine-ready');
          return { kind: job.kind, via: 'core' };
        }
      }),
      __state: null
    }
  });
}

// A1. Worker constructor throws → core fallback, never retried.
{
  const { FakeWorker, log } = makeWorkerClass({ throwOnCreate: true });
  const core = [];
  const { runJob } = loadRpc(FakeWorker, core);
  const r1 = await runJob({ kind: 'line', text: '头发' });
  const r2 = await runJob({ kind: 'line', text: '鼠标' });
  assert(r1.via === 'core' && r2.via === 'core', 'Worker that cannot start → both jobs run on the main-thread core');
  assert(log.created === 1, `Worker construction attempted once, not per job (got ${log.created})`);
  assert(core.length === 2 && core[0].job.text === '头发', 'core receives the original job');
  assert(typeof core[0].emit.stage === 'function', 'core always gets a stage callback (noop default)');
}

// A2. Healthy worker: events forwarded, results routed by id, concurrent jobs.
{
  const { FakeWorker, log } = makeWorkerClass({
    behaviour: (w, { id, job }) => {
      w.emit({ id, type: 'stage', stage: 'loading-engine', label: 'L' + id });
      w.emit({ id, type: 'progress', done: 1, total: 2, unit: '行', headPreview: 'h' + id });
      w.emit({ id: 999, type: 'done', result: 'stray' }); // unknown id: ignored
      w.emit({ id, type: 'done', result: { kind: job.kind, via: 'worker', id } });
    }
  });
  const core = [];
  const { runJob, pendingJobs } = loadRpc(FakeWorker, core);
  const stages = []; const progress = [];
  const handlers = { onStage: (s, l) => stages.push([s, l]), onProgress: (p) => progress.push(p) };
  const [a, b] = await Promise.all([runJob({ kind: 'text', text: 'a' }, handlers), runJob({ kind: 'text', text: 'b' }, handlers)]);
  assert(a.via === 'worker' && b.via === 'worker' && core.length === 0, 'healthy worker handles jobs; core untouched');
  assert(a.id !== b.id, `concurrent jobs get distinct ids (${a.id}, ${b.id})`);
  assert(log.created === 1, 'one worker reused across jobs');
  assert(log.instances[0].opts && log.instances[0].opts.type === 'module', 'worker created as a module worker');
  assert(stages.length === 2 && stages[0][0] === 'loading-engine', 'stage events forwarded to onStage');
  assert(progress.length === 2 && progress[0].unit === '行' && progress[0].total === 2 && 'headPreview' in progress[0],
    'progress events forwarded with done/total/unit/headPreview');
  assert(pendingJobs.size === 0, 'pending map emptied after done');
  // no handlers at all must not crash on stage/progress messages
  const c = await runJob({ kind: 'text', text: 'c' });
  assert(c.via === 'worker', 'job without handlers survives forwarded events');
}

// A3. transfer=true sends a COPY; caller buffer stays usable.
{
  const { FakeWorker, log } = makeWorkerClass({
    behaviour: (w, { id }) => w.emit({ id, type: 'done', result: { ok: true } })
  });
  const { runJob } = loadRpc(FakeWorker, []);
  const buf = new Uint8Array([1, 2, 3, 4]).buffer;
  await runJob({ kind: 'file', buffer: buf, name: 'x.docx' }, {}, true);
  const post = log.posts[0];
  assert(post.msg.job.buffer !== buf, 'wire job carries a different ArrayBuffer than the caller’s');
  assert(post.transfer.length === 1 && post.transfer[0] === post.msg.job.buffer, 'transfer list holds exactly the copy');
  assert(buf.byteLength === 4 && new Uint8Array(buf)[3] === 4, 'caller buffer intact (still usable for fallback)');
  await runJob({ kind: 'file', buffer: buf, name: 'x.docx' }, {}, false);
  assert(log.posts[1].msg.job.buffer === buf && log.posts[1].transfer.length === 0, 'transfer=false: no copy, empty transfer list');
}

// A4. Worker crash (onerror) → pending jobs rejected, worker terminated, job reruns on core.
{
  const { FakeWorker, log } = makeWorkerClass({ behaviour: (w) => w.onerror && w.onerror(new Event('error')) });
  const core = [];
  const { runJob, pendingJobs } = loadRpc(FakeWorker, core);
  const r = await runJob({ kind: 'text', text: '头发' });
  assert(r.via === 'core', 'crashed worker → job falls back to core');
  assert(log.terminated === 1, 'crashed worker terminated');
  assert(pendingJobs.size === 0, 'pending jobs cleared on crash');
  await runJob({ kind: 'text', text: 'x' });
  assert(log.created === 1 && core.length === 2, 'after a crash, no new worker is spawned; core handles later jobs');
}

// A5. postMessage throws (e.g. DataCloneError) → core fallback, pending entry removed.
{
  const { FakeWorker } = makeWorkerClass();
  FakeWorker.prototype.postMessage = function () { throw new Error('DataCloneError'); };
  const core = [];
  const { runJob, pendingJobs } = loadRpc(FakeWorker, core);
  const r = await runJob({ kind: 'text', text: 'x' });
  assert(r.via === 'core' && pendingJobs.size === 0, 'postMessage failure → core fallback, no leaked pending entry');
}

// A6. A JOB-level error from a healthy worker (e.g. DRM EPUB, unsupported
// format) is not a worker failure: it should reach the caller and the
// worker should stay in use. Today runJob's bare `catch {}` treats ANY
// rejection as a broken worker: it sets workerBroken=true for the rest of
// the session (every later job runs on the main thread → UI jank on big
// files) and silently reruns the same failing job on the core.
{
  const { FakeWorker, log } = makeWorkerClass({
    behaviour: (w, { id, job }) => job.name === 'drm.epub'
      ? w.emit({ id, type: 'error', message: DRM_ERROR })
      : w.emit({ id, type: 'done', result: { via: 'worker' } })
  });
  const core = [];
  const { runJob } = loadRpc(FakeWorker, core);
  let err = null;
  try { await runJob({ kind: 'file', name: 'drm.epub', buffer: new ArrayBuffer(1) }); } catch (e) { err = e; }
  knownBug(err && err.message === DRM_ERROR && core.length === 0,
    `runJob: a job error from a healthy worker should propagate, not rerun on core (core reruns: ${core.length}, error: ${err && err.message})`);
  const next = await runJob({ kind: 'text', text: 'x' });
  knownBug(next.via === 'worker',
    `runJob: one job error should not disable the worker for the session (next job via ${next.via}, workers created ${log.created})`);
}

// ---- B. dirLabel / settingsLabel --------------------------------------------
console.log('— B. dirLabel / settingsLabel —');
{
  const mk = (openccConfig, direction) => load(['dirLabel', 'settingsLabel'], {
    prelude: `let openccConfig = ${JSON.stringify(openccConfig)}; let direction = ${JSON.stringify(direction)};`
  });
  const { dirLabel } = mk('', 'auto');
  assert(dirLabel('zh-Hant') === '簡 → 繁' && dirLabel('zh-Hans') === '繁 → 簡', 'dirLabel per target');
  assert(dirLabel(null) === '' && dirLabel(undefined) === '', 'dirLabel: no target → empty');
  assert(mk('', 'auto').settingsLabel('zh-Hant') === '自動（簡 → 繁）', 'auto + detected target');
  assert(mk('', 'auto').settingsLabel(null) === '自動（—）', 'auto + nothing detected → em dash');
  assert(mk('', 's2t').settingsLabel('zh-Hans') === '簡 → 繁', 'explicit s2t wins over the reported target');
  assert(mk('', 't2s').settingsLabel('zh-Hant') === '繁 → 簡', 'explicit t2s wins over the reported target');
  assert(mk('s2hk', 'auto').settingsLabel('zh-Hant') === 's2hk', 'OpenCC config shown verbatim, overrides direction');
}

// ---- C. history ---------------------------------------------------------------
console.log('— C. pushHistory / fmtTime —');
{
  const store = new Map();
  const okStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  let renders = 0;
  const h = load(['saveHistory', 'pushHistory'], {
    prelude: `let history = []; const HISTORY_KEY = 'zhconvert:history';`,
    deps: { window: { localStorage: okStorage }, renderHistory: () => { renders++; } },
    expose: ['getHistory'],
    patch: (s) => s + '\nfunction getHistory() { return history; }'
  });
  for (let i = 0; i < 25; i++) h.pushHistory({ type: 'text', label: 'L' + i, chars: i });
  const hist = h.getHistory();
  assert(hist.length === 20, `history capped at 20 in memory (got ${hist.length})`);
  assert(hist[0].label === 'L24' && hist[19].label === 'L5', 'newest first; oldest dropped');
  assert(typeof hist[0].ts === 'number', 'entries stamped with ts');
  const saved = JSON.parse(store.get('zhconvert:history'));
  assert(saved.length === 20 && saved[0].label === 'L24', 'persisted to localStorage (20, newest first)');
  assert(renders === 25, 'renderHistory called per push');
  assert(h.getHistory()[0].ts !== undefined && h.pushHistory({ ts: 1, label: 'x' }) === undefined && h.getHistory()[0].ts === 1,
    'caller-supplied ts overrides the stamp (restore keeps its time)');

  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('QuotaExceeded'); } };
  const h2 = load(['saveHistory', 'pushHistory'], {
    prelude: `let history = []; const HISTORY_KEY = 'zhconvert:history';`,
    deps: { window: { localStorage: throwing }, renderHistory: () => {} },
    expose: ['getHistory'],
    patch: (s) => s + '\nfunction getHistory() { return history; }'
  });
  let threw = false;
  try { h2.pushHistory({ label: 'a' }); } catch { threw = true; }
  assert(!threw && h2.getHistory().length === 1, 'quota/private-mode localStorage: push still works in memory');

  const { fmtTime } = load(['fmtTime']);
  const ts = new Date(2026, 0, 5, 7, 3).getTime();
  assert(fmtTime(ts) === '1/5 07:03', `fmtTime pads HH:MM, month 1-based (got ${fmtTime(ts)})`);
  assert(fmtTime(new Date(2026, 11, 31, 23, 59).getTime()) === '12/31 23:59', 'fmtTime end of year');
}

// ---- D. settings storage ------------------------------------------------------
console.log('— D. loadSetting / saveSetting —');
{
  const throwing = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
  const s = load(['loadSetting', 'saveSetting'], { deps: { window: { localStorage: throwing } } });
  let threw = false;
  let v;
  try { v = s.loadSetting('zhconvert:theme'); s.saveSetting('zhconvert:theme', 'dark'); } catch { threw = true; }
  assert(!threw && v === null, 'blocked localStorage: load → null, save is a no-op (no crash at startup)');
  const noStorage = load(['loadSetting'], { deps: { window: {} } });
  assert(noStorage.loadSetting('k') === null, 'missing localStorage object → null');
  const store = new Map();
  const ok = load(['loadSetting', 'saveSetting'], { deps: { window: { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v2) => store.set(k, v2) } } } });
  ok.saveSetting('zhconvert:direction', 't2s');
  assert(ok.loadSetting('zhconvert:direction') === 't2s', 'round-trip through a working localStorage');
}

// ---- E. convert-core error paths ---------------------------------------------
console.log('— E. convert-core error paths —');
{
  await rejects(processJob({ kind: 'file', buffer: new ArrayBuffer(4), name: 'movie.mp4', direction: 's2t' }),
    'file job with an unsupported format → 唔支援 error naming the file',
    (e) => /唔支援/.test(e.message) && e.message.includes('movie.mp4'));
  await rejects(processJob({ kind: 'bogus' }), 'unknown job kind → 未知嘅 job error', (e) => /未知嘅 job/.test(e.message) && e.message.includes('bogus'));
  await rejects(processJob({}), 'job with no kind → 未知嘅 job error', (e) => /未知嘅 job/.test(e.message));
  const r = await processJob({ kind: 'line', text: 'hello world', direction: 'auto' });
  assert(r.kind === 'line' && r.text === 'hello world', 'line job, auto, no Chinese → text returned unchanged');
  const r2 = await processJob({ kind: 'line', direction: 's2t' });
  assert(r2.kind === 'line' && r2.text === '', 'line job with no text → empty string, no crash');
}

await flush();
console.log(failures ? `\n${failures} FAILURE(S)` : `\nALL PASS${knownBugs ? ` (${knownBugs} known bug(s) reported)` : ''}`);
process.exit(failures ? 1 : 0);
