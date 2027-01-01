# Automatic direction looks only at the first 4000 characters

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` finding 5, checked at 2fe6173.

## Evidence

`src/convert-core.js:120`, `src/convert-core.js:124`; `test-coverage.mjs:162` (known bug)

A text with 4000 characters of English first and Chinese after is returned unchanged.

## Do

Take the sample from the first Han lines instead of the first 4000 characters.
