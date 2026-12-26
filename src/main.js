// ZhConvert main thread v2: UI, file reading, encoding detection,
// progress, highlighted side-by-side output, history, downloads.
// ALL conversion runs through runJob() → the Web Worker (src/worker.js),
// which wraps src/convert-core.js — and the core converts exclusively
// through @dawn-studio/zh-convert (string APIs + convertFile). If the
// Worker cannot start or dies, the same core is imported here and run on
// this thread instead. The dictionaries are never imported here.

import { decodeTextBytes } from './encoding.js';
import { encodeTextBlob, encodeTextBytes, DOWNLOAD_ENCODINGS } from './download-encoding.js';
import { uniqueZipName } from './batch-utils.js';

const $ = (id) => document.getElementById(id);
const input = $('input'), outView = $('outView');
const inCount = $('inCount'), outCount = $('outCount');
const libStatus = $('libStatus');
const configSel = $('config');
const encodingSel = $('encodingSel');
const protectInput = $('protectInput');
const batchEl = $('batch'), batchListEl = $('batchList'), batchSummaryEl = $('batchSummary');
const downloadZipBtn = $('downloadZip');
const progressEl = $('progress'), progressText = $('progressText'), progressPct = $('progressPct');
const progressFill = $('progressFill'), spinnerEl = $('spinner');
const outStats = $('outStats');
const bannerEl = $('banner'), bannerText = $('bannerText');
const detectChip = $('detectChip');
const fileCard = $('fileCard'), fcName = $('fcName'), fcMeta = $('fcMeta'), fcStatus = $('fcStatus');
const fcDownload = $('fcDownload');
const historyBox = $('historyBox'), historyList = $('historyList');

// ---- remembered settings ------------------------------------------------------
// localStorage: zhconvert:config / direction / encoding / protect / theme.
// Restored at boot WITHOUT loading any dictionary (lazy principle); every
// change is saved immediately. All access is try/catch — private mode
// must not kill the app.
const SETTINGS_KEYS = {
  config: 'zhconvert:config', direction: 'zhconvert:direction',
  encoding: 'zhconvert:encoding', protect: 'zhconvert:protect', theme: 'zhconvert:theme'
};
const HISTORY_KEY = 'zhconvert:history';
function loadSetting(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function saveSetting(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* private mode */ }
}

// ---- theme (dark / light / system; first visit defaults to dark) --------------
const THEME_ORDER = ['dark', 'light', 'system'];
const THEME_LABELS = { dark: '深色', light: '淺色', system: '跟系統' };
let theme = loadSetting(SETTINGS_KEYS.theme);
if (!THEME_ORDER.includes(theme)) theme = 'dark';
const themeBtn = $('themeToggle');
function paintTheme() {
  document.documentElement.dataset.theme = theme;
  if (themeBtn) {
    themeBtn.textContent = '主題：' + THEME_LABELS[theme];
    themeBtn.setAttribute('aria-label', '切換主題（目前：' + THEME_LABELS[theme] + '）');
  }
}
if (themeBtn) {
  themeBtn.addEventListener('click', () => {
    theme = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
    saveSetting(SETTINGS_KEYS.theme, theme);
    paintTheme();
  });
}
paintTheme();

// ---- conversion settings -------------------------------------------------------
let direction = 'auto';
{
  const saved = loadSetting(SETTINGS_KEYS.direction);
  if (saved === 'auto' || saved === 's2t' || saved === 't2s') direction = saved;
}
let openccConfig = '';
if (configSel) {
  const saved = loadSetting(SETTINGS_KEYS.config);
  if (saved !== null && [...configSel.options].some((o) => o.value === saved)) {
    configSel.value = saved;
  }
  openccConfig = configSel.value;
}
let downloadEncoding = 'utf8';
if (encodingSel) {
  const savedEnc = loadSetting(SETTINGS_KEYS.encoding);
  if (savedEnc !== null && DOWNLOAD_ENCODINGS.includes(savedEnc)
      && [...encodingSel.options].some((o) => o.value === savedEnc)) {
    encodingSel.value = savedEnc;
  }
  downloadEncoding = encodingSel.value;
}
let protectedWords = [];
if (protectInput) {
  const savedP = loadSetting(SETTINGS_KEYS.protect) || '';
  protectInput.value = savedP;
  protectedWords = parseProtected(savedP);
}
function parseProtected(s) {
  return (s || '').split(/[,，、]/).map((w) => w.trim()).filter(Boolean).slice(0, 50);
}
function settings() {
  return { config: openccConfig, direction, protectedWords };
}
function dirLabel(target) {
  return target === 'zh-Hant' ? '簡 → 繁' : target === 'zh-Hans' ? '繁 → 簡' : '';
}
function settingsLabel(target) {
  const base = openccConfig ? openccConfig : (direction === 'auto' ? `自動（${dirLabel(target) || '—'}）` : dirLabel(direction === 's2t' ? 'zh-Hant' : 'zh-Hans'));
  return base;
}

// ---- worker RPC -----------------------------------------------------------------
// Jobs are defined in convert-core.js (processJob). The worker wraps it;
// if anything about the worker fails, the same core is imported here and
// run on the main thread instead — the site never hard-dies.
let worker = null;
let workerBroken = false;
let jobSeq = 0;
const pendingJobs = new Map();
let coreModulePromise = null;

function getWorker() {
  if (worker || workerBroken) return worker;
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const msg = e.data || {};
      const entry = pendingJobs.get(msg.id);
      if (!entry) return;
      if (msg.type === 'progress') {
        if (entry.handlers.onProgress) {
          entry.handlers.onProgress({ done: msg.done, total: msg.total, unit: msg.unit, headPreview: msg.headPreview });
        }
      } else if (msg.type === 'stage') {
        if (entry.handlers.onStage) entry.handlers.onStage(msg.stage, msg.label);
      } else if (msg.type === 'done') {
        pendingJobs.delete(msg.id);
        entry.resolve(msg.result);
      } else if (msg.type === 'error') {
        pendingJobs.delete(msg.id);
        entry.reject(new Error(msg.message || 'Worker 出錯'));
      }
    };
    worker.onerror = () => {
      workerBroken = true;
      try { worker.terminate(); } catch { /* already gone */ }
      worker = null;
      for (const [, entry] of pendingJobs) entry.reject(new Error('Worker 出錯'));
      pendingJobs.clear();
    };
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

function runWorkerJob(job, handlers, transferBuffer) {
  return new Promise((resolve, reject) => {
    const w = getWorker();
    if (!w) { reject(new Error('Worker 起唔到')); return; }
    const id = ++jobSeq;
    pendingJobs.set(id, { resolve, reject, handlers });
    let wireJob = job;
    let transfer = [];
    if (transferBuffer && job.buffer instanceof ArrayBuffer) {
      // Transfer a COPY — the caller's buffer stays valid for fallback.
      const copy = job.buffer.slice(0);
      wireJob = { ...job, buffer: copy };
      transfer = [copy];
    }
    try {
      w.postMessage({ id, job: wireJob }, transfer);
    } catch (err) {
      pendingJobs.delete(id);
      reject(err);
    }
  });
}

async function runCoreJob(job, handlers) {
  if (!coreModulePromise) coreModulePromise = import('./convert-core.js');
  const core = await coreModulePromise;
  return core.processJob(job, {
    progress: handlers.onProgress || null,
    stage: handlers.onStage || (() => {})
  });
}

/**
 * Run a conversion job. handlers: { onProgress({done,total,unit,headPreview}),
 * onStage(stage, label) }. transfer=true moves a copy of job.buffer to the
 * worker (the original stays usable for the fallback path).
 */
async function runJob(job, handlers = {}, transfer = false) {
  if (!workerBroken) {
    try {
      return await runWorkerJob(job, handlers, transfer);
    } catch {
      workerBroken = true; // fall through to the main-thread core
    }
  }
  return runCoreJob(job, handlers);
}

// Stage events from the core: dictionary loading is reported, never silent.
function stageHandler({ quiet = false } = {}) {
  return (stage, label) => {
    if (stage === 'loading-engine') {
      if (!quiet) setProgress(label, null);
    } else if (stage === 'engine-ready') {
      libStatus.textContent = '字庫 ready ✓（已懶載入）';
    }
  };
}

// ---- banner (in-page toast — never a native dialog) ------------------------------
let bannerTimer = null;
function showBanner(text, { sticky = false } = {}) {
  bannerText.textContent = text;
  bannerEl.hidden = false;
  if (bannerTimer) clearTimeout(bannerTimer);
  if (!sticky) bannerTimer = setTimeout(() => { bannerEl.hidden = true; }, 9000);
}
$('bannerClose').addEventListener('click', () => { bannerEl.hidden = true; });

// ---- progress / busy state ---------------------------------------------------------
let busy = false;
const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function setProgress(label, pct) {
  progressEl.hidden = false;
  progressEl.classList.remove('done');
  spinnerEl.classList.remove('done');
  spinnerEl.classList.remove('error');
  progressText.textContent = label;
  const bar = progressFill.parentElement;
  if (pct == null) { // indeterminate stage (reading / decoding / loading dicts)
    bar.classList.add('indet');
    progressFill.style.width = '';
    progressPct.textContent = '';
  } else {
    bar.classList.remove('indet');
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    progressFill.style.width = p + '%';
    progressPct.textContent = p + '%';
  }
}

function setDone(label) {
  progressEl.hidden = false;
  progressEl.classList.add('done');
  spinnerEl.classList.remove('error');
  spinnerEl.classList.add('done');
  progressText.textContent = label;
  progressFill.parentElement.classList.remove('indet');
  progressFill.style.width = '100%';
  progressPct.textContent = '100%';
}

function setProgressError(label) {
  progressEl.hidden = false;
  progressEl.classList.remove('done');
  spinnerEl.classList.remove('done');
  spinnerEl.classList.add('error');
  progressText.textContent = label;
  progressFill.parentElement.classList.remove('indet');
}

function hideProgress() { progressEl.hidden = true; }

// ---- state ---------------------------------------------------------------------------
// resultPayload is what 下載/複製 use:
//   { kind:'text', text, chars, ms, changedLines, target }
//   { kind:'file', bytes, outName, chars, target }
let sourceText = '';
let resultPayload = null;
let fileMode = false;
let currentExt = '.txt';
let singleFile = null; // { file, ext, binary, buffer, text }
let viewMode = 'hi'; // 'hi' | 'plain'

const HAS_HAN = /\p{Script=Han}/u;
const BINARY_EXTS = ['.docx', '.xlsx', '.pptx', '.epub'];
const firstDozen = (t) => {
  const head = t.split('\n').slice(0, 12).join('\n');
  return head.length > 4000 ? head.slice(0, 4000) + '\n…' : head;
};

function refreshActions() {
  const copyBtn = $('copy');
  const isFile = resultPayload && resultPayload.kind === 'file';
  copyBtn.disabled = busy || !!isFile || !resultPayload;
  copyBtn.title = isFile ? '文件結果請用下載' : '';
  $('download').disabled = busy || !resultPayload;
  fcDownload.disabled = busy || !isFile;
}

function setBusy(on) {
  busy = on;
  for (const id of ['convert', 'clear', 'swap']) {
    const b = $(id);
    if (b) b.disabled = on;
  }
  const f = $('file');
  if (f) f.disabled = on;
  if (configSel) configSel.disabled = on;
  if (encodingSel) encodingSel.disabled = on;
  refreshActions();
}

function sourceChars() {
  if (fileMode && singleFile) {
    if (singleFile.binary) return singleFile.preview ? singleFile.preview.totalChars : 0;
    return sourceText.length;
  }
  return input.value.length;
}

function updateCounts() {
  inCount.textContent = `${sourceChars()} 字`;
  outCount.textContent = `${resultPayload ? resultPayload.chars : 0} 字`;
}

// ---- output rendering: side-by-side truth, changed chars highlighted -----------------
const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function commonAffix(a, b) {
  let pre = 0;
  const maxPre = Math.min(a.length, b.length);
  while (pre < maxPre && a[pre] === b[pre]) pre++;
  let suf = 0;
  const maxSuf = Math.min(a.length, b.length) - pre;
  while (suf < maxSuf && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  return { pre, suf };
}

/** Changed-char count between two aligned texts (line-wise affix diff). */
function countChangedChars(src, out) {
  const a = src.split('\n'), b = out.split('\n');
  if (a.length !== b.length) return Math.abs(src.length - out.length);
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const { pre, suf } = commonAffix(a[i], b[i]);
    n += Math.max(b[i].length - pre - suf, 0);
  }
  return n;
}

const RENDER_MAX_LINES = 1500;
const RENDER_MAX_CHARS = 120000;

function renderOutput() {
  detectChip.hidden = !(resultPayload && resultPayload.target);
  if (resultPayload && resultPayload.target) {
    detectChip.textContent = direction === 'auto' && !openccConfig
      ? `偵測：${resultPayload.target === 'zh-Hant' ? '簡體 → 繁體' : '繁體 → 簡體'}`
      : `結果：${resultPayload.target === 'zh-Hant' ? '繁體' : '簡體'}`;
  }
  if (!resultPayload) {
    outView.innerHTML = '<span class="outplaceholder">轉換結果會出喺呢度 — 變動咗嘅字會高亮顯示，方便校對。</span>';
    return;
  }
  if (resultPayload.kind === 'file') {
    // File results: show the converted file's extracted head text (plain —
    // the full result is the downloadable file itself).
    const head = resultPayload.previewText || '';
    outView.innerHTML = head
      ? '<div class="filenote">📄 文件轉換完成 — 以下係轉換後嘅內容預覽（頭段）：</div>' + escHtml(head).replace(/\n/g, '<br />')
      : '<span class="outplaceholder">文件轉換完成 — 㩒「下載」攞結果。</span>';
    return;
  }
  const out = resultPayload.text;
  const srcLines = sourceText.split('\n');
  const outLines = out.split('\n');
  const aligned = srcLines.length === outLines.length;
  const parts = [];
  let rendered = 0;
  let truncated = false;
  const n = Math.min(outLines.length, RENDER_MAX_LINES);
  for (let i = 0; i < n; i++) {
    const o = outLines[i];
    if (rendered + o.length > RENDER_MAX_CHARS) { truncated = true; break; }
    rendered += o.length + 1;
    if (viewMode === 'plain' || !aligned || srcLines[i] === o) {
      parts.push(escHtml(o));
    } else {
      const s = srcLines[i];
      const { pre, suf } = commonAffix(s, o);
      const mid = o.slice(pre, o.length - suf);
      parts.push(
        escHtml(o.slice(0, pre)) +
        (mid ? '<mark>' + escHtml(mid) + '</mark>' : '') +
        escHtml(o.slice(o.length - suf))
      );
    }
  }
  if (outLines.length > n) truncated = true;
  let html = parts.join('<br />');
  if (truncated) {
    html += '<div class="filenote">…預覽到呢度（結果太長）— 複製／下載先係全文。</div>';
  }
  outView.innerHTML = html || '<span class="outplaceholder">（空結果）</span>';
}

$('viewHi').addEventListener('click', () => {
  viewMode = 'hi';
  $('viewHi').classList.add('on'); $('viewPlain').classList.remove('on');
  renderOutput();
});
$('viewPlain').addEventListener('click', () => {
  viewMode = 'plain';
  $('viewPlain').classList.add('on'); $('viewHi').classList.remove('on');
  renderOutput();
});

// ---- stats + diff list ------------------------------------------------------------------
function setOutStats(src, out, ms) {
  const changedChars = countChangedChars(src, out);
  const pct = src.length ? ((changedChars / src.length) * 100).toFixed(1) : '0.0';
  const changedLines = resultPayload && resultPayload.changedLines ? resultPayload.changedLines.length : null;
  const secs = ms != null ? ` · ${(ms / 1000).toFixed(2)} 秒` : '';
  outStats.textContent =
    `${src.length} 字 → ${out.length} 字 · 變動 ${changedChars} 字（${pct}%）` +
    (changedLines != null ? ` · ${changedLines} 行有變動` : '') + secs;
}

const diffBox = $('diffBox'), diffSummary = $('diffSummary'), diffList = $('diffList');
let lastDiff = null;
let lastDiffRendered = false;

function hideDiff() {
  lastDiff = null;
  lastDiffRendered = false;
  if (diffBox) { diffBox.hidden = true; diffBox.open = false; diffList.innerHTML = ''; }
}

function setTextDiff(changedLines, src, out) {
  let idx = changedLines;
  if (idx == null) {
    const a = src.split('\n'), b = out.split('\n');
    if (a.length === b.length) {
      idx = [];
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) idx.push(i);
    }
  }
  if (!idx || idx.length === 0 || !diffBox) { hideDiff(); return; }
  lastDiff = { changedLines: idx };
  lastDiffRendered = false;
  diffSummary.textContent = `變動明細（${idx.length} 行）`;
  diffList.innerHTML = '';
  diffBox.hidden = false;
  diffBox.open = false;
}

const truncLine = (s) => (s.length > 120 ? s.slice(0, 120) + '…' : s);

function renderDiff() {
  if (!lastDiff || lastDiffRendered) return;
  lastDiffRendered = true;
  const frag = document.createDocumentFragment();
  const srcLines = sourceText.split('\n');
  const outLines = resultPayload && resultPayload.kind === 'text' ? resultPayload.text.split('\n') : [];
  const MAX = 200;
  for (const i of lastDiff.changedLines.slice(0, MAX)) {
    const row = document.createElement('div');
    row.className = 'diffrow';
    const ln = document.createElement('span'); ln.className = 'ln'; ln.textContent = `#${i + 1} `;
    const oldS = document.createElement('span'); oldS.className = 'old'; oldS.textContent = truncLine(srcLines[i] ?? '');
    const newS = document.createElement('span'); newS.className = 'new'; newS.textContent = truncLine(outLines[i] ?? '');
    row.append(ln, oldS, document.createTextNode(' → '), newS);
    frag.append(row);
  }
  if (lastDiff.changedLines.length > MAX) {
    const more = document.createElement('div');
    more.className = 'diffmore';
    more.textContent = `…仲有 ${lastDiff.changedLines.length - MAX} 行變動未顯示`;
    frag.append(more);
  }
  diffList.append(frag);
}
if (diffBox) diffBox.addEventListener('toggle', () => { if (diffBox.open) renderDiff(); });

// ---- history (local only) -----------------------------------------------------------------
let history = [];
try {
  const raw = loadSetting(HISTORY_KEY);
  if (raw) history = JSON.parse(raw) || [];
} catch { history = []; }

function saveHistory() {
  try { window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 20))); } catch { /* full/private */ }
}

function pushHistory(entry) {
  history.unshift({ ts: Date.now(), ...entry });
  history = history.slice(0, 20);
  saveHistory();
  renderHistory();
}

function fmtTime(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function renderHistory() {
  historyBox.hidden = history.length === 0;
  historyList.innerHTML = '';
  for (const h of history) {
    const li = document.createElement('li');
    const main = document.createElement('span');
    main.className = 'hmain';
    main.textContent = h.type === 'file'
      ? `📄 ${h.name} · ${h.label} · ${h.chars} 字`
      : `${h.label} · ${h.chars} 字 — ${h.snippet || ''}`;
    const time = document.createElement('span');
    time.className = 'htime';
    time.textContent = fmtTime(h.ts);
    li.append(main, time);
    if (h.type === 'text' && h.inText != null) {
      const b = document.createElement('button');
      b.className = 'btn btn-xs';
      b.type = 'button';
      b.textContent = '還原';
      b.addEventListener('click', () => restoreHistory(h));
      li.append(b);
    }
    historyList.append(li);
  }
}

function restoreHistory(h) {
  exitFileModes();
  input.value = h.inText;
  sourceText = h.inText;
  resultPayload = null;
  hideDiff();
  outStats.textContent = '';
  refreshActions();
  updateCounts();
  scheduleAutoConvert(0);
}

$('historyClear').addEventListener('click', () => {
  history = [];
  saveHistory();
  renderHistory();
});

// ---- conversion flows -----------------------------------------------------------------------
let runSeq = 0; // stale-result discard for overlapping (auto) conversions

function progressHandler(prefix) {
  return ({ done, total, unit }) => {
    setProgress(`${prefix} ${done} / ${total} ${unit}`, total ? (done / total) * 100 : null);
  };
}

async function convertTextNow({ fromFile = false } = {}) {
  const src = sourceText;
  const seq = ++runSeq;
  if (!src.trim() || !HAS_HAN.test(src)) {
    resultPayload = null;
    renderOutput();
    refreshActions();
    updateCounts();
    outStats.textContent = !src.trim() ? '' : '內容入面冇中文字，唔需要轉換。';
    if (fromFile) showBanner('⚠ 冇嘢要做：內容入面冇中文字，唔需要轉換。');
    return;
  }
  try {
    const res = await runJob(
      { kind: 'text', text: src, ext: currentExt, ...settings() },
      { onProgress: progressHandler('轉換中…'), onStage: stageHandler() }
    );
    if (seq !== runSeq) return; // a newer conversion superseded this one
    const out = res.text;
    if (out === src) {
      resultPayload = null;
      renderOutput();
      refreshActions();
      updateCounts();
      outStats.textContent = '內容已經係目標文字 — 轉換前後完全一樣，冇變動。';
      hideDiff();
      if (fromFile) showBanner('⚠ 冇嘢要做：內容已經係目標文字（轉換前後完全一樣）。');
      return;
    }
    resultPayload = { kind: 'text', text: out, chars: out.length, ms: res.ms, changedLines: res.changedLines, target: res.target };
    renderOutput();
    setOutStats(src, out, res.ms);
    setTextDiff(res.changedLines, src, out);
    refreshActions();
    updateCounts();
    pushHistory({
      type: 'text',
      label: settingsLabel(res.target),
      chars: out.length,
      snippet: src.replace(/\s+/g, ' ').slice(0, 40),
      inText: src.slice(0, 20000),
      outText: out.slice(0, 20000)
    });
  } catch (e) {
    if (seq !== runSeq) return;
    setProgressError('轉換出錯：' + (e && e.message ? e.message : e));
  }
}

async function doConvert() {
  if (busy) return;
  if (fileMode && singleFile && singleFile.binary) return convertBinaryCurrent();
  if (!fileMode) sourceText = input.value;
  hideProgress();
  await convertTextNow({ fromFile: fileMode });
  if (resultPayload) setDone('轉換完成 ✓');
}

// Converted output filename (the FILENAME is converted too, via a
// one-line job — the main thread never loads a dictionary itself).
async function convertedFileName(rawName, ext) {
  const rawBase = rawName.replace(/\.[a-z0-9]+$/i, '');
  let base = rawBase;
  try {
    const r = await runJob(
      { kind: 'line', text: rawBase, ...settings() },
      { onStage: stageHandler({ quiet: true }) }
    );
    if (r && r.text) base = r.text;
  } catch { /* keep the original name */ }
  base = (base || rawBase).replace(/[\\/:*?"<>|]/g, '_').trim() || 'zhconvert';
  return base + '-converted' + ext;
}

async function convertBinaryCurrent() {
  if (!singleFile || !singleFile.binary) return;
  hideDiff();
  setBusy(true);
  try {
    resultPayload = null;
    outStats.textContent = '';
    refreshActions();
    updateCounts();
    setProgress('準備轉換…', null);
    await tick();
    const res = await runJob(
      { kind: 'file', buffer: singleFile.buffer.slice(0), name: singleFile.file.name, ...settings() },
      { onStage: stageHandler() },
      true
    );
    if (!res.changed) {
      fcStatus.textContent = '已經係目標文字，冇變動';
      showBanner(`⚠ 冇嘢要做：「${singleFile.file.name}」已經係目標文字（轉換前後完全一樣）。`);
      setDone('冇變動 — 已經係目標文字');
      return;
    }
    const bytes = new Uint8Array(res.buffer);
    const outName = await convertedFileName(singleFile.file.name, singleFile.ext);
    let previewText = '';
    try {
      const prev = await runJob(
        { kind: 'preview', buffer: res.buffer.slice(0), name: singleFile.file.name },
        {},
        true
      );
      previewText = prev.headText || '';
    } catch { /* preview is best-effort */ }
    resultPayload = {
      kind: 'file', bytes, outName,
      chars: singleFile.preview ? singleFile.preview.totalChars : 0,
      target: res.target, previewText
    };
    fcStatus.textContent = `轉換完成 ✓（${outName}）`;
    renderOutput();
    outStats.textContent = `${singleFile.file.name} → ${outName} · 㩒「下載轉換結果」攞檔案`;
    refreshActions();
    updateCounts();
    setDone('轉換完成 ✓');
    pushHistory({
      type: 'file',
      label: settingsLabel(res.target),
      name: singleFile.file.name,
      chars: resultPayload.chars
    });
  } catch (e) {
    // REAL error, shown verbatim (e.g. the EPUB DRM message from the core).
    setProgressError('轉換出錯：' + (e && e.message ? e.message : e));
    fcStatus.textContent = '轉換失敗';
  } finally {
    setBusy(false);
    refreshActions();
  }
}

// ---- copy / download / swap / clear ---------------------------------------------------------
async function copyAll(btn) {
  if (!resultPayload || resultPayload.kind !== 'text') return;
  await navigator.clipboard.writeText(resultPayload.text);
  const old = btn.textContent;
  btn.textContent = '已複製全文 ✓';
  setTimeout(() => (btn.textContent = old), 1200);
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function downloadAll() {
  if (!resultPayload) return;
  if (resultPayload.kind === 'file') {
    downloadBlob(new Blob([resultPayload.bytes]), resultPayload.outName);
    return;
  }
  const rawName = fileMode && singleFile ? singleFile.file.name : 'zhconvert' + currentExt;
  const outName = await convertedFileName(rawName, currentExt);
  const blob = await encodeTextBlob(resultPayload.text, downloadEncoding);
  downloadBlob(blob, outName);
}

function exitFileModes() {
  fileMode = false;
  singleFile = null;
  fileCard.hidden = true;
  currentExt = '.txt';
}

$('convert').addEventListener('click', doConvert);
$('copy').addEventListener('click', (e) => copyAll(e.currentTarget));
$('download').addEventListener('click', () => {
  downloadAll().catch((e) => showBanner('下載出錯：' + (e && e.message ? e.message : e)));
});
fcDownload.addEventListener('click', () => {
  if (resultPayload && resultPayload.kind === 'file') {
    downloadBlob(new Blob([resultPayload.bytes]), resultPayload.outName);
  }
});
$('fcRemove').addEventListener('click', () => {
  exitFileModes();
  resultPayload = null;
  sourceText = '';
  input.value = '';
  hideDiff();
  outStats.textContent = '';
  renderOutput();
  refreshActions();
  updateCounts();
  hideProgress();
});
$('swap').addEventListener('click', doSwap);
function doSwap() {
  if (!resultPayload || resultPayload.kind !== 'text') {
    // Nothing to swap in — just flip the direction for the next run.
    if (direction === 's2t') setDirection('t2s');
    else if (direction === 't2s') setDirection('s2t');
    return;
  }
  const out = resultPayload.text;
  exitFileModes();
  input.value = out;
  sourceText = out;
  resultPayload = null;
  if (direction === 's2t') setDirection('t2s', { silent: true });
  else if (direction === 't2s') setDirection('s2t', { silent: true });
  hideDiff();
  outStats.textContent = '';
  renderOutput();
  refreshActions();
  updateCounts();
  scheduleAutoConvert(0);
}
$('clear').addEventListener('click', () => {
  exitFileModes();
  input.value = '';
  sourceText = '';
  resultPayload = null;
  hideDiff();
  outStats.textContent = '';
  batchItems = [];
  if (batchEl) batchEl.hidden = true;
  if (batchListEl) batchListEl.innerHTML = '';
  if (batchSummaryEl) batchSummaryEl.textContent = '';
  renderOutput();
  refreshActions();
  updateCounts();
  hideProgress();
});

// ---- settings wiring ---------------------------------------------------------------------------
function setDirection(dir, { silent = false } = {}) {
  direction = dir;
  saveSetting(SETTINGS_KEYS.direction, dir);
  document.querySelectorAll('.seg button').forEach((x) => {
    const on = x.dataset.dir === dir;
    x.classList.toggle('on', on);
    x.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  if (!silent) scheduleReconvert();
}
document.querySelectorAll('.seg button').forEach((b) => {
  b.classList.toggle('on', b.dataset.dir === direction);
  b.setAttribute('aria-checked', b.dataset.dir === direction ? 'true' : 'false');
  b.addEventListener('click', () => setDirection(b.dataset.dir));
});
if (configSel) {
  configSel.addEventListener('change', () => {
    openccConfig = configSel.value; // no warming here — lazy means lazy
    saveSetting(SETTINGS_KEYS.config, openccConfig);
    scheduleReconvert();
  });
}
if (encodingSel) {
  encodingSel.addEventListener('change', () => {
    downloadEncoding = encodingSel.value;
    saveSetting(SETTINGS_KEYS.encoding, downloadEncoding);
  });
}
if (protectInput) {
  let pTimer = null;
  protectInput.addEventListener('input', () => {
    saveSetting(SETTINGS_KEYS.protect, protectInput.value);
    protectedWords = parseProtected(protectInput.value);
    if (pTimer) clearTimeout(pTimer);
    pTimer = setTimeout(scheduleReconvert, 600);
  });
}

// Re-run the current content under new settings (text: the pane/file
// source; binary: the retained file buffer).
function scheduleReconvert() {
  if (busy || batchRunning) return;
  if (fileMode && singleFile && singleFile.binary) {
    convertBinaryCurrent();
  } else if (sourceText && HAS_HAN.test(sourceText)) {
    scheduleAutoConvert(250);
  }
}

// ---- text input: auto-convert ---------------------------------------------------------------------
let autoTimer = null;
function scheduleAutoConvert(delay = 450) {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    if (busy || batchRunning) return;
    if (fileMode && singleFile && singleFile.binary) return;
    if (!fileMode) sourceText = input.value;
    convertTextNow({});
  }, delay);
}
input.addEventListener('input', () => {
  // Typing/pasting takes over from any uploaded file.
  if (fileMode) exitFileModes();
  sourceText = input.value;
  updateCounts();
  scheduleAutoConvert();
});

// ---- file handling ----------------------------------------------------------------------------------
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ACCEPT_EXTS = ['.txt', '.text', '.md', '.markdown', '.srt', '.vtt', '.lrc', '.ass', '.ssa', '.json', '.csv', '.tsv', '.html', '.htm', '.docx', '.xlsx', '.pptx', '.epub'];
function extOf(name) {
  const m = name.toLowerCase().match(/(\.[a-z0-9]+)$/);
  return m ? m[1] : '.txt';
}
function fmtSize(n) {
  return n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.max(0.1, n / 1024).toFixed(1) + ' KB';
}

async function handleBinaryFile(file, ext) {
  hideDiff();
  setBusy(true);
  outStats.textContent = '';
  try {
    setProgress(`讀取檔案中… ${file.name}（${fmtSize(file.size)}）`, null);
    await tick();
    const buf = await file.arrayBuffer();
    singleFile = { file, ext, binary: true, buffer: buf, preview: null };
    fileMode = true;
    currentExt = ext;
    fcName.textContent = '📄 ' + file.name;
    fcMeta.textContent = `${ext.replace('.', '').toUpperCase()} · ${fmtSize(file.size)}`;
    fcStatus.textContent = '讀取緊內容…';
    fileCard.hidden = false;
    resultPayload = null;
    renderOutput();
    refreshActions();
    updateCounts();
    const meta = await runJob({ kind: 'preview', buffer: buf.slice(0), name: file.name }, {}, true);
    singleFile.preview = meta;
    if (!meta.totalChars || !meta.headText.trim()) {
      fcStatus.textContent = '冇文字內容';
      setBusy(false);
      showBanner(`⚠ 冇嘢要做：「${file.name}」入面冇文字內容，唔需要轉換。`, { sticky: true });
      return;
    }
    input.value = firstDozen(meta.headText);
    sourceText = meta.headText;
    updateCounts();
    if (!meta.hanCount) {
      fcStatus.textContent = '冇中文字，唔需要轉換';
      setBusy(false);
      showBanner(`⚠ 冇嘢要做：「${file.name}」入面冇中文字，唔需要轉換。`, { sticky: true });
      return;
    }
    fcStatus.textContent = '轉換中…';
    setBusy(false); // convertBinaryCurrent manages its own busy/progress
    await convertBinaryCurrent();
  } catch (e) {
    setBusy(false);
    fcStatus.textContent = '讀檔失敗';
    // REAL error verbatim (e.g. EPUB DRM).
    showBanner(e && e.message ? e.message : String(e), { sticky: true });
    setProgressError(e && e.message ? e.message : String(e));
  }
}

async function handleTextFile(file, ext) {
  exitFileModes();
  hideDiff();
  setBusy(true);
  outStats.textContent = '';
  try {
    setProgress(`讀取檔案中… ${file.name}（${fmtSize(file.size)}）`, null);
    await tick();
    const buf = await file.arrayBuffer();
    setProgress('解碼中… 偵測緊編碼（UTF-8 / GBK / Big5）', null);
    await tick();
    // Decode by DETECTED encoding — file.text() would force UTF-8 and
    // turn GBK/GB18030 (and Big5) files into � mojibake.
    const { text, encoding } = decodeTextBytes(buf);
    singleFile = { file, ext, binary: false, text };
    fileMode = true;
    currentExt = ext === '.markdown' ? '.md' : ext;
    fcName.textContent = '📄 ' + file.name;
    fcMeta.textContent = `${ext.replace('.', '').toUpperCase()} · ${fmtSize(file.size)} · 偵測編碼：${encoding}`;
    fcStatus.textContent = '';
    fileCard.hidden = false;
    if (!text.trim()) {
      input.value = ''; sourceText = ''; resultPayload = null;
      renderOutput(); refreshActions(); updateCounts();
      setBusy(false);
      showBanner(`⚠ 檔案係空嘅：「${file.name}」冇任何文字內容，冇嘢可以轉換。`, { sticky: true });
      return;
    }
    sourceText = text;
    resultPayload = null;
    input.value = firstDozen(text);
    renderOutput();
    refreshActions();
    updateCounts();
    setBusy(false); // convertTextNow manages itself from here
    hideProgress();
    await convertTextNow({ fromFile: true });
    if (resultPayload) {
      fcStatus.textContent = '轉換完成 ✓';
      setDone('轉換完成 ✓');
    }
  } catch (e) {
    setBusy(false);
    showBanner('讀檔出錯：' + (e && e.message ? e.message : e), { sticky: true });
    setProgressError('讀檔出錯：' + (e && e.message ? e.message : e));
  }
}

async function handleFile(file) {
  if (!file || busy || batchRunning) return;
  if (file.size > MAX_FILE_BYTES) { showBanner(`⚠「${file.name}」太大（上限 20MB），已跳過。`); return; }
  const ext = extOf(file.name);
  if (!ACCEPT_EXTS.includes(ext)) { showBanner(`⚠ 唔支援呢個格式：${ext}（${file.name}）`); return; }
  if (BINARY_EXTS.includes(ext)) return handleBinaryFile(file, ext);
  return handleTextFile(file, ext === '.markdown' ? '.md' : ext);
}

// ---- batch mode ---------------------------------------------------------------------------------------
// More than one file = batch mode: files convert ONE BY ONE through the
// same runJob RPC (text and binary mixed freely); each finished result is
// kept as bytes — one download button per row, plus a combined .zip.
// Nothing-to-do files are marked on their row; no banners per file, one
// summary banner at the end.
let batchItems = [];
let batchRunning = false;

function updateBatchZipBtn() {
  if (!downloadZipBtn) return;
  const doneCount = batchItems.filter((i) => i.status === 'done').length;
  downloadZipBtn.disabled = batchRunning || doneCount === 0;
}

function buildBatchRows() {
  batchEl.hidden = batchItems.length === 0;
  batchListEl.innerHTML = '';
  for (const it of batchItems) {
    const li = document.createElement('li');
    const name = document.createElement('span'); name.className = 'bname'; name.textContent = it.file.name;
    const size = document.createElement('span'); size.className = 'bsize'; size.textContent = fmtSize(it.file.size);
    const status = document.createElement('span'); status.className = 'bstatus'; status.textContent = '待處理';
    li.append(name, size, status);
    batchListEl.append(li);
    it.li = li; it.statusEl = status; it.dlBtn = null;
  }
}

function updateBatchRow(it) {
  updateBatchZipBtn();
  if (!it.statusEl) return;
  const s = it.statusEl;
  s.className = 'bstatus';
  if (it.status === 'pending') s.textContent = '待處理';
  else if (it.status === 'working') { s.classList.add('working'); s.textContent = it.pct != null ? `轉換中… ${it.pct}%` : '轉換中…'; }
  else if (it.status === 'done') {
    s.classList.add('ok'); s.textContent = '完成 ✓';
    if (it.bytes && !it.dlBtn) {
      const b = document.createElement('button');
      b.className = 'btn btn-xs';
      b.type = 'button';
      b.textContent = '下載';
      b.addEventListener('click', () => downloadBlob(new Blob([it.bytes]), it.outName));
      it.li.append(b);
      it.dlBtn = b;
    }
  } else if (it.status === 'noop') { s.classList.add('noop'); s.textContent = '冇嘢好轉 — ' + it.message; }
  else if (it.status === 'error') { s.classList.add('err'); s.textContent = '失敗：' + it.message; }
}

function batchProgressHandler(it, prefix) {
  return ({ done, total, unit }) => {
    const pct = total ? Math.round((done / total) * 100) : null;
    it.pct = pct;
    if (it.statusEl) it.statusEl.textContent = pct != null ? `轉換中… ${pct}%` : '轉換中…';
    setProgress(`${prefix} — 轉換中… ${done} / ${total} ${unit}`, pct);
  };
}

async function processBatchText(it, prefix) {
  const buf = await it.file.arrayBuffer();
  const { text } = decodeTextBytes(buf);
  if (!text.trim()) { it.status = 'noop'; it.message = '檔案係空嘅'; return; }
  if (!HAS_HAN.test(text)) { it.status = 'noop'; it.message = '冇中文字'; return; }
  const ext = it.ext === '.markdown' ? '.md' : it.ext;
  const res = await runJob(
    { kind: 'text', text, ext, ...settings() },
    { onProgress: batchProgressHandler(it, prefix), onStage: stageHandler({ quiet: true }) }
  );
  if (res.text === text) { it.status = 'noop'; it.message = '已經係目標文字'; return; }
  it.bytes = await encodeTextBytes(res.text, downloadEncoding);
  it.outName = await convertedFileName(it.file.name, ext);
  it.status = 'done';
}

async function processBatchBinary(it, prefix) {
  const buf = await it.file.arrayBuffer();
  const meta = await runJob({ kind: 'preview', buffer: buf.slice(0), name: it.file.name }, {}, true);
  if (!meta.totalChars || !meta.headText.trim()) { it.status = 'noop'; it.message = '冇文字內容'; return; }
  if (!meta.hanCount) { it.status = 'noop'; it.message = '冇中文字'; return; }
  const res = await runJob(
    { kind: 'file', buffer: buf.slice(0), name: it.file.name, ...settings() },
    { onStage: stageHandler({ quiet: true }) },
    true
  );
  if (!res.changed) { it.status = 'noop'; it.message = '已經係目標文字'; return; }
  it.bytes = new Uint8Array(res.buffer);
  it.outName = await convertedFileName(it.file.name, it.ext);
  it.status = 'done';
}

async function handleBatch(files) {
  if (busy || batchRunning) return;
  batchItems = files.map((f) => ({
    file: f, ext: extOf(f.name), status: 'pending', pct: null,
    message: '', bytes: null, outName: '', li: null, statusEl: null, dlBtn: null
  }));
  const usedNames = new Set();
  buildBatchRows();
  batchSummaryEl.textContent = '';
  batchRunning = true;
  setBusy(true);
  updateBatchZipBtn();
  try {
    for (let i = 0; i < batchItems.length; i++) {
      const it = batchItems[i];
      const prefix = `第 ${i + 1}/${batchItems.length} 個檔 · ${it.file.name}`;
      it.status = 'working';
      updateBatchRow(it);
      setProgress(prefix + ' — 讀取中…', null);
      try {
        if (it.file.size > MAX_FILE_BYTES) throw new Error('檔案太大（限 20MB）');
        if (!ACCEPT_EXTS.includes(it.ext)) throw new Error('唔支援呢個格式：' + it.ext);
        if (BINARY_EXTS.includes(it.ext)) await processBatchBinary(it, prefix);
        else await processBatchText(it, prefix);
        if (it.status === 'done' && it.outName) it.outName = uniqueZipName(it.outName, usedNames);
      } catch (e) {
        it.status = 'error';
        it.message = e && e.message ? e.message : String(e);
      }
      updateBatchRow(it);
    }
  } finally {
    batchRunning = false;
    setBusy(false);
    updateBatchZipBtn();
    const total = batchItems.length;
    const done = batchItems.filter((i) => i.status === 'done').length;
    const noop = batchItems.filter((i) => i.status === 'noop').length;
    const err = batchItems.filter((i) => i.status === 'error').length;
    const summary = `批量完成：${total} 個檔 · ${done} 完成 · ${noop} 冇嘢好轉 · ${err} 失敗`;
    batchSummaryEl.textContent = summary;
    if (done > 0) setDone(summary + (done > 1 ? ' — 㩒「全部下載 (.zip)」一次過攞晒' : ''));
    else if (err > 0 && noop === 0) setProgressError(summary);
    else showBanner('⚠ ' + summary);
  }
}

async function downloadAllZip() {
  const done = batchItems.filter((i) => i.status === 'done' && i.bytes);
  if (!done.length) return;
  // fflate — the same zip plumbing the lib uses; JSZip is gone.
  const { zipSync } = await import('fflate');
  const entries = {};
  const used = new Set();
  for (const it of done) entries[uniqueZipName(it.outName, used)] = it.bytes;
  const zipped = zipSync(entries);
  downloadBlob(new Blob([zipped], { type: 'application/zip' }), 'converted-files.zip');
}
if (downloadZipBtn) {
  downloadZipBtn.addEventListener('click', () => {
    downloadAllZip().catch((e) => setProgressError('打包出錯：' + (e && e.message ? e.message : e)));
  });
}

// One file = the single-file flow; several = batch mode.
function dispatchFiles(files) {
  if (!files || files.length === 0) return;
  if (files.length === 1) handleFile(files[0]);
  else handleBatch(files);
}

$('file').addEventListener('change', (e) => {
  const files = [...(e.target.files || [])];
  e.target.value = ''; // allow re-picking the same files afterwards
  dispatchFiles(files);
});
const drop = $('drop');
['dragover', 'dragenter'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => dispatchFiles([...(e.dataTransfer.files || [])]));

// Whole-window drag-drop: an overlay appears while files hover anywhere
// on the page; dropping anywhere dispatches the same flows.
const dragOverlay = $('dragOverlay');
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  dragDepth++;
  dragOverlay.hidden = false;
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', (e) => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dragOverlay.hidden = true;
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dragOverlay.hidden = true;
  dispatchFiles([...(e.dataTransfer.files || [])]);
});
// Paste files straight from the clipboard (e.g. copied in a file manager).
window.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData ? e.clipboardData.files : [])];
  if (files.length) {
    e.preventDefault();
    dispatchFiles(files);
  }
});

// ---- keyboard shortcuts ------------------------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    doConvert();
  } else if (e.shiftKey && (e.key === 'C' || e.key === 'c')) {
    if (resultPayload && resultPayload.kind === 'text') {
      e.preventDefault();
      copyAll($('copy'));
    }
  } else if (e.shiftKey && (e.key === 'S' || e.key === 's')) {
    e.preventDefault();
    doSwap();
  }
});

// ---- init ------------------------------------------------------------------------------------------------
libStatus.textContent = '字庫懶載入 · 轉換嗰陣先載入要用嗰個';
renderOutput();
renderHistory();
refreshActions();
updateCounts();

// PWA: register the service worker for offline use (public/sw.js:
// network-first for the page so deploys land immediately, cache fallback
// when offline). Registration failure is silent — the site works fully
// without it.
if ('serviceWorker' in navigator) {
  try {
    const reg = navigator.serviceWorker.register('/sw.js');
    if (reg && typeof reg.catch === 'function') reg.catch(() => {});
  } catch { /* no service worker — fine */ }
}

// expose for quick console tests
window.__zhc = { runJob, decodeTextBytes };
