# Restore from history silently cuts long text

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` finding 6, checked at 2fe6173.

## Evidence

`src/main.js:602`; `test-round6.mjs:146` (known bug)

History keeps the first 20000 characters. Restore puts the cut text back in the input with no notice, so the next download is incomplete.

## Do

Store a cut flag and show a banner on restore, or do not offer restore for cut entries.
