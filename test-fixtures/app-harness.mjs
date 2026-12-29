// Shared harness for the app-flow suites (test-app-flows, test-round6): boots
// the REAL src/main.js against a small fake DOM built from the REAL index.html.
// Element ids, <select> options and direction buttons come from the markup.
// Jobs run through a fake Worker that calls the real processJob.
// Not a test itself; importing it runs nothing.

import { readFileSync } from 'node:fs';
import { unzipSync, zipSync } from 'fflate';
import { processJob } from '../src/convert-core.js';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(5); }
  throw new Error('timed out waiting for: ' + what);
}

// ---- fake DOM -----------------------------------------------------------------
const HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

export class El {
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
export async function boot({ storage = {}, copyFails = false } = {}) {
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
    navigator: { clipboard: { writeText: async (t) => { if (copyFails) throw new Error('clipboard denied'); clipboard.push(t); } } }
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
export const shown = (app) => app.els.outView.innerHTML.replace(/<br \/>/g, '\n').replace(/<[^>]+>/g, '');
export const bytesOf = async (d) => new Uint8Array(await d.blob.arrayBuffer());
export const textOf = async (d) => new TextDecoder().decode(await bytesOf(d));
export const enc = new TextEncoder();
export const docx = (text) => zipSync({ 'word/document.xml': enc.encode(`<w:document><w:t>${text}</w:t></w:document>`) });
export const docxText = (bytes) => new TextDecoder().decode(unzipSync(bytes)['word/document.xml']);
export const fixture = (n) => new File([readFileSync(new URL('./' + n, import.meta.url))], n);
