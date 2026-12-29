# Four small known bugs

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` finding 12, checked at 2fe6173.

## Evidence

`src/main.js:340`, `src/convert-core.js:262`, `src/main.js:490`, `src/main.js:699`; `test-gaps.mjs:117`, `test-coverage.mjs:206`, `test-app-flows.mjs:168`, `test-round6.mjs:160`

The changed-character count includes unchanged characters between two edits. The PPTX preview puts slide 10 before slide 2. Saved history that is valid JSON but not a list stops the app from starting. A refused clipboard copy shows nothing.

## Do

Fix each one and turn its known-bug check into an assert.
