# Old results, spinner and diff list stay on screen

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` finding 2, checked at 2fe6173.

## Evidence

`src/main.js:562`, `src/main.js:652`, `src/main.js:776`, `src/main.js:659`; `test-app-flows.mjs:64,113,130,133`, `test-round6.mjs:83,117,126` (known bugs)

Seven known bugs share one cause: no single place owns the end of a run. The spinner keeps turning after auto-convert (and for an already converted file), Clear during a run lets the text come back, an unchanged document keeps the old preview, English text keeps the old diff list, and typing during a document conversion raises "Cannot read properties of null (reading 'file')" and drops the typed text's auto-convert.

## Do

Give every ending one shared finish step (progress, diff, output), increase `runSeq` in Clear, and hold the document in a local variable in `convertBinaryCurrent`.
