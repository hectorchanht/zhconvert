# Valid XLSX and EPUB files are refused

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` finding 4, checked at 2fe6173.

## Evidence

`src/convert-core.js:219`, `src/convert-core.js:248`, `src/convert-core.js:259`; `test-round6.mjs:94,104` (known bugs)

The preview reads only `xl/sharedStrings.xml`, so a workbook with inline cell text is called empty. Any `META-INF/encryption.xml` counts as DRM, but the file is also used for font obfuscation. The FAQ promises both formats.

## Do

Read `<is><t>` from the sheets. Refuse an EPUB only when encryption.xml covers content documents.
