# Automatic direction returns common Simplified text unchanged

Severity: high. Source: `.planning/audits/drift-2026-12-29.md` finding 1, checked at 2fe6173.

## Evidence

`src/convert-core.js:70`; `test-fixtures/test-app-flows.mjs:87` (known bug)

手机, 电脑, 视频, 后面 and 软件和视频 are detected as zh-Hant, so the default mode converts them toward Simplified and returns them unchanged. The library's `detectLang` gives the same answer when called directly, so the cause is in `@dawn-studio/zh-convert`, not the page.

## Do

Fix detection in dawn-zh-convert and bump the pin, or in `resolveSettings` try the other direction when the text is Han and comes back unchanged. Then turn the known-bug check into an assert.
