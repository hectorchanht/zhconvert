# ZhConvert — Market Benchmark (2026-11-28)

Surveyed the leading online Simplified↔Traditional converters (live pages,
2026-11-28) to derive the "beat them" checklist for the v2 build.
Governing standards for the build: Dawn Design v1.7, dawn-apple-design,
dawn-astryx, Impeccable, modern-web-guidance. GOLD rules: NO STRETCH,
No Pure White, Default Dark, link media card, one primary action per
screen, 3-to-90 one-look-knows.

## Competitors

| Tool | Engine | Text | Files in | Batch | Privacy | Workflow steps (land → download) | Notable |
|---|---|---|---|---|---|---|---|
| mail2000.idv.tw/convert | OpenCC (browser) | live auto-convert | txt/srt/vtt/ass/lrc, UTF-8 only, <5MB | ✗ | local | paste → auto → copy/download (2) | TW/HK terms, history needs login sync, 用結果繼續轉換 |
| ChineseDocConverter.com | OpenCC (server) | ✗ (file-only) | docx/xlsx/pptx/pdf/txt | ✗ | **server upload**, deleted after 30s | pick file → type → convert → download (4) | only office-format player; no epub/json/subtitles focus |
| hksapientia converter | OpenCC (server) | ✓ | pdf/xlsx/txt/srt/lrc/csv (1–10MB caps) + image OCR | ✗ | server | 3–4 | OCR is a different product (image → text) |
| tool.hoothin.com | switch-chinese | live | ✗ text only | ✗ | local | 2 | bracket 對照 mode, 注音 output mode, swap |
| zhtoolbox.com | OpenCC | manual button | ✗ | ✗ | local | 3 | bare-bones |
| gongjua.cn | chinese-conv (browser) | manual | .txt only | ✗ | local | 3 | local history, stats incl. conversion rate + ms |
| tools.suried.com | opencc-js (browser) | live as-you-type | txt/srt, UTF-8→GB18030→Big5 decode fallback | ✗ | local | 2 | UTF-8 download only |
| tools.newzone.top | OpenCC (browser) | ✓ | txt/md/json/srt/vtt batch | ✓ | local | 2–3 | custom replacement rules, auto export |
| correctioncopy.com | profiles (browser) | live <30k chars | txt/md/csv/json/srt/vtt ≤5MB UTF-8 | ✗ | local | 3 | changed-line comparison, custom vocabulary, quote normalization |

## Where the market is weak (our openings)

1. **EPUB: nobody does it.** The strongest TW tool stops at subtitles;
   the office tool does docx/xlsx/pptx/pdf but not epub. We already
   convert EPUB structure-preserved — headline it.
2. **DOCX client-side: nobody does it.** ChineseDocConverter needs a
   server upload (30-second deletion window = still an upload). Our lib
   converts docx in-browser. Add xlsx/pptx to the lib (same zip+text-run
   pattern as docx) and we match their office coverage with zero upload.
3. **Legacy encodings:** GBK/Big5 *input* decoding is rare (suried only);
   GBK/Big5 *output* encoding: nobody in the set. We have both — keep.
4. **Limits:** competitors cap at 1–5MB / 30k–500k chars. We run 20MB
   files in a worker. Keep and say so.
5. **JSON structure-aware conversion:** only batch tools treat JSON as
   plain text; ours converts string values only, keys/order/indent kept.
6. **Engine quality:** most are naive char maps or raw OpenCC. Our lib
   adds protected words, Japanese-line guard, idempotence, and (new)
   user-defined protected words — a proofreading-grade feature only
   newzone/correctioncopy approximate with custom replacement rules.
7. **Batch + zip:** newzone batches but no zip-all; we have both.
8. **PWA/offline:** only Muxtly (tool suite) claims offline. We have a
   service worker already — keep it working.

## Beat-them checklist for v2 (all shipped unless marked)

- [x] Live auto-convert while typing/pasting (debounced) — matches the
      best (mail2000/suried), removes our 轉換-button step for text.
- [x] Side-by-side before/after with **changed characters highlighted**
      (beats changed-*line* comparison at correctioncopy).
- [x] Swap input ↔ output button (hoothin parity).
- [x] Stats: chars in/out, changed chars + %, lines changed, ms taken
      (gongjua parity, plus change %).
- [x] Local conversion history, no login (mail2000 needs an account to
      sync; gongjua parity, ours restores text + files metadata).
- [x] User protected-words list → lib `protectedWords` (proofreading).
- [x] Formats: txt/md/csv/tsv/lrc, srt/vtt/ass/ssa, html, json, docx,
      **xlsx, pptx (new in lib 0.7.0)**, epub. PDF: deliberately NOT
      supported — faithful PDF text rewrite is a native-engine problem
      (the lib's documented position); the one competitor offering it
      does naive server-side extraction. Stated on the page FAQ.
- [x] Batch with per-file status + remove + zip-all (fflate, not JSZip).
- [x] Whole-window drag-drop + paste-files-from-clipboard.
- [x] Keyboard shortcuts: Ctrl/⌘+Enter convert now, Ctrl/⌘+Shift+C copy
      result, Ctrl/⌘+Shift+S swap.
- [x] No native `alert()` — in-page banners only.
- [x] Privacy line above the fold: 檔案唔會離開你嘅瀏覽器.
- Deliberately NOT built: image OCR (different product), bracket/注音
  output modes (learning niche; char-highlight diff covers review),
  shareable result URLs (would require a server — breaks the
  no-upload promise), accounts/cloud history (breaks privacy stance).

## Workflow step count (landing → converted download in hand)

| | Text | File |
|---|---|---|
| mail2000 | 2 (paste → download) | 3 |
| ChineseDocConverter | n/a | 4 |
| **ZhConvert v1** | 3 (paste → click 轉換 → download) | 2–3 |
| **ZhConvert v2** | **2 (paste → auto → download)** | **2 (drop → auto → download)** |
