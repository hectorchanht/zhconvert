// Conversion core v2 — the whole pipeline in one environment-agnostic
// module. It runs inside the Web Worker normally, and on the main thread
// as a fallback (dynamic import) if the Worker cannot start. No DOM access.
//
// EVERY conversion goes through @dawn-studio/zh-convert — the string APIs
// and, for files, the lib's file-level convertFile (0.6.0+; xlsx/pptx in
// 0.7.0). There is deliberately NO format plumbing of our own here any
// more: the site's old private SRT/VTT/LRC/ASS/JSON converters, its
// JSZip EPUB pipeline and its HTML walker were all deleted when the lib
// grew convertFile — one converter, one path (Dawn GOLD rule). What
// remains in this file is job orchestration only: engine warming,
// direction/config resolution, line-chunked progress for text, a
// read-only preview extractor (EPUB/OOXML head text for the panes —
// reading, never converting) and the EPUB DRM gate.
//
// Job protocol (see worker.js / main.js):
//   job = { kind:'text',    text, ext, config, direction, protectedWords }
//       | { kind:'file',    buffer, name, config, direction, protectedWords }
//       | { kind:'preview', buffer, name }
//       | { kind:'line',    text, config, direction, protectedWords }
//   emit.progress({ done, total, unit, headPreview })
//   emit.stage('loading-engine', label) / emit.stage('engine-ready')
// Results:
//   text    -> { kind:'text', text, changedLines, target, ms }
//   file    -> { kind:'file', buffer, changed, target }
//   preview -> { kind:'preview', headText, totalChars, hanCount }
//   line    -> { kind:'line', text }

import {
  convertFile,
  fileFormatOf,
  detectLang,
  warmScript,
  warmConfig
} from '@dawn-studio/zh-convert';

export const DRM_ERROR = '呢本 EPUB 有 DRM 加密，處理唔到';

// ---- settings resolution ----------------------------------------------------

// The lib's file layer converts toward a ZhScript (繁/簡), with the
// OpenCC config carried in opts — so each config maps to the script its
// OUTPUT is written in. 繁→繁 configs (t2tw…) ride the zh-Hant path with
// their config applied (the lib's opencc batch path honours opts.config
// verbatim). The lib's OPENCC_CONFIGS table is the authority for which
// configs exist.
const CONFIG_TARGET = {
  s2t: 'zh-Hant', s2tw: 'zh-Hant', s2hk: 'zh-Hant', s2twp: 'zh-Hant', s2hkp: 'zh-Hant',
  t2s: 'zh-Hans', tw2s: 'zh-Hans', hk2s: 'zh-Hans', tw2sp: 'zh-Hans', hk2sp: 'zh-Hans',
  t2tw: 'zh-Hant', tw2t: 'zh-Hant', t2hk: 'zh-Hant', hk2t: 'zh-Hant'
};
function targetForConfig(config) {
  return CONFIG_TARGET[config] || (/^s2/.test(config) ? 'zh-Hant' : 'zh-Hans');
}

/**
 * Resolve a job's settings to { target, opts } — target is the ZhScript
 * to convert TO ('zh-Hant' | 'zh-Hans') or null when direction is 'auto'
 * and the sample carries no convertible Chinese (en/ja/ko/empty).
 * opts is the lib ConvertOptions/FileConvertOptions for the conversion.
 */
function resolveSettings({ config, direction, protectedWords }, sampleText) {
  const extra = protectedWords && protectedWords.length ? { protectedWords } : {};
  if (config) {
    return { target: targetForConfig(config), opts: { engine: 'opencc', config, ...extra } };
  }
  if (direction === 's2t') return { target: 'zh-Hant', opts: { ...extra } };
  if (direction === 't2s') return { target: 'zh-Hans', opts: { ...extra } };
  // auto: detect from the sample; flip to the other script.
  const d = detectLang(sampleText || '');
  if (d === 'zh-Hans') return { target: 'zh-Hant', opts: { ...extra } };
  if (d === 'zh-Hant') return { target: 'zh-Hans', opts: { ...extra } };
  return { target: null, opts: { ...extra } };
}

async function warmEngine(settings, emit, sampleText) {
  const { target } = resolveSettings(settings, sampleText);
  const stage = emit && typeof emit.stage === 'function' ? emit.stage : null;
  let label;
  if (settings.config) label = `載入緊字庫… OpenCC ${settings.config}（只載呢個）`;
  else if (target === 'zh-Hant') label = '載入緊字庫… 簡→繁';
  else if (target === 'zh-Hans') label = '載入緊字庫… 繁→簡';
  else label = '載入緊字庫… 自動方向';
  if (stage) stage('loading-engine', label);
  if (settings.config) await warmConfig(settings.config);
  else if (target) await warmScript(target);
  else await Promise.allSettled([warmScript('zh-Hant'), warmScript('zh-Hans')]);
  if (stage) stage('engine-ready');
  return target;
}

// ---- text pipeline ------------------------------------------------------------
// Line-chunked so a 50k-line novel reports progress and never blocks the
// worker in one giant call. Chunking is by whole lines and every format
// the lib handles at text level is line-safe (plain/subtitle conversions
// are line-wise; ASS override protection is per-line) — EXCEPT html and
// json, whose structure can span lines: those go through convertFile in
// ONE call (progress stays indeterminate via stage events).

const CHUNK_LINES = 400;
const WHOLE_CALL_EXTS = new Set(['.html', '.htm', '.json']);

function diffChangedLines(srcText, outText) {
  const a = srcText.split('\n');
  const b = outText.split('\n');
  if (a.length !== b.length) return null;
  const idx = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i].replace(/\r$/, '') !== b[i].replace(/\r$/, '')) idx.push(i);
  }
  return idx;
}

async function convertTextJob(job, emit) {
  const started = performance.now();
  const text = job.text || '';
  const ext = (job.ext || '.txt').toLowerCase();
  const filename = 'content' + ext;
  const onProgress = typeof emit.progress === 'function' ? emit.progress : null;
  const target = await warmEngine(job, emit, text.slice(0, 4000));
  if (!target) {
    return { kind: 'text', text, changedLines: [], target: null, ms: 0 };
  }
  const { opts } = resolveSettings(job, text.slice(0, 4000));

  if (WHOLE_CALL_EXTS.has(ext)) {
    const out = await convertFile(text, filename, target, opts);
    const outText = typeof out === 'string' ? out : new TextDecoder().decode(out);
    return {
      kind: 'text',
      text: outText,
      changedLines: diffChangedLines(text, outText),
      target,
      ms: performance.now() - started
    };
  }

  const lines = text.split('\n');
  const total = lines.length;
  const outChunks = [];
  const changedLines = [];
  let headPreview = '';
  for (let i = 0; i < total; i += CHUNK_LINES) {
    const chunk = lines.slice(i, i + CHUNK_LINES).join('\n');
    const out = await convertFile(chunk, filename, target, opts);
    const outText = typeof out === 'string' ? out : new TextDecoder().decode(out);
    outChunks.push(outText);
    const outLines = outText.split('\n');
    const inLines = chunk.split('\n');
    if (outLines.length === inLines.length) {
      for (let j = 0; j < inLines.length; j++) {
        if (outLines[j] !== inLines[j]) changedLines.push(i + j);
      }
    } else if (outText !== chunk) {
      for (let j = 0; j < inLines.length; j++) changedLines.push(i + j);
    }
    if (!headPreview) headPreview = outText.split('\n').slice(0, 12).join('\n');
    if (onProgress) {
      onProgress({ done: Math.min(i + CHUNK_LINES, total), total, unit: '行', headPreview });
    }
  }
  return {
    kind: 'text',
    text: outChunks.join('\n'),
    changedLines,
    target,
    ms: performance.now() - started
  };
}

// ---- binary file pipeline (docx / xlsx / pptx / epub) -------------------------

async function convertFileJob(job, emit) {
  const buffer = job.buffer;
  const name = job.name || 'file';
  const format = fileFormatOf(name);
  if (!format) throw new Error('唔支援呢個格式：' + name);
  if (format === 'epub') await assertEpubNotDrm(buffer);
  // Direction detection for binary files needs a text sample: extract a
  // preview first (read-only) and detect from it.
  let sample = '';
  try {
    const prev = await extractPreview(buffer, name);
    sample = prev.headText || '';
  } catch { /* detection falls back to the explicit direction/config */ }
  const target = await warmEngine(job, emit, sample);
  if (!target) return { kind: 'file', buffer, changed: false, target: null };
  const { opts } = resolveSettings(job, sample);
  const out = await convertFile(new Uint8Array(buffer), name, target, opts);
  const outBytes = out instanceof Uint8Array ? out : new TextEncoder().encode(String(out));
  const changed = outBytes.byteLength !== buffer.byteLength || !bytesEqual(outBytes, new Uint8Array(buffer));
  return {
    kind: 'file',
    buffer: outBytes.buffer.slice(outBytes.byteOffset, outBytes.byteOffset + outBytes.byteLength),
    changed,
    target
  };
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ---- read-only preview extraction ----------------------------------------------
// The panes show the head of a book/document before and after conversion.
// Extraction READS text (fflate unzip + tag/run stripping); conversion
// itself is always the lib's job. EPUB DRM is gated here too: an
// encryption.xml means the content files are encrypted — say so plainly.

async function unzip(buffer) {
  const { unzipSync } = await import('fflate');
  return unzipSync(new Uint8Array(buffer));
}

async function assertEpubNotDrm(buffer) {
  const entries = await unzip(buffer);
  if (entries['META-INF/encryption.xml']) throw new Error(DRM_ERROR);
}

const HAN_RE = /\p{Script=Han}/u;

function stripMarkupToText(xml) {
  return xml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function runsText(xml, re) {
  const parts = [];
  for (const m of xml.matchAll(re)) parts.push(m[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  return parts.join(' ');
}

async function extractPreview(buffer, name) {
  const format = fileFormatOf(name);
  const entries = await unzip(buffer);
  const dec = new TextDecoder();
  let texts = [];
  if (format === 'epub') {
    if (entries['META-INF/encryption.xml']) throw new Error(DRM_ERROR);
    const names = Object.keys(entries)
      .filter((n) => /\.x?html?$|\.opf$|\.ncx$/i.test(n))
      .sort();
    // Reading order is good enough for a head preview: OPF metadata first
    // (title), then content docs by name.
    for (const n of names) texts.push(stripMarkupToText(dec.decode(entries[n])));
  } else if (format === 'docx') {
    const doc = entries['word/document.xml'];
    if (doc) texts.push(runsText(dec.decode(doc), /(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g));
  } else if (format === 'xlsx') {
    const ss = entries['xl/sharedStrings.xml'];
    if (ss) texts.push(runsText(dec.decode(ss), /(<t(?:\s[^>]*)?>)([\s\S]*?)(<\/t>)/g));
  } else if (format === 'pptx') {
    const slides = Object.keys(entries).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort();
    for (const n of slides) texts.push(runsText(dec.decode(entries[n]), /(<a:t(?:\s[^>]*)?>)([\s\S]*?)(<\/a:t>)/g));
  }
  const joined = texts.filter(Boolean).join('\n');
  let hanCount = 0;
  for (const ch of joined) if (HAN_RE.test(ch)) hanCount++;
  const headLines = joined.split(/\n/).map((s) => s.trim()).filter(Boolean).join('\n').slice(0, 8000);
  return { headText: headLines, totalChars: joined.length, hanCount, totalDocs: texts.length };
}

// ---- job processor -----------------------------------------------------------

export async function processJob(job, emit = {}) {
  const safeEmit = {
    progress: typeof emit.progress === 'function' ? emit.progress : null,
    stage: typeof emit.stage === 'function' ? emit.stage : null
  };
  switch (job.kind) {
    case 'line': {
      const text = job.text || '';
      const target = await warmEngine(job, safeEmit, text);
      if (!target) return { kind: 'line', text };
      const { opts } = resolveSettings(job, text);
      const out = await convertFile(text, 'name.txt', target, opts);
      return { kind: 'line', text: typeof out === 'string' ? out : text };
    }
    case 'text':
      return convertTextJob(job, safeEmit);
    case 'file':
      return convertFileJob(job, safeEmit);
    case 'preview': {
      const prev = await extractPreview(job.buffer, job.name || 'file');
      return { kind: 'preview', ...prev };
    }
    default:
      throw new Error('未知嘅 job 類型：' + job.kind);
  }
}
