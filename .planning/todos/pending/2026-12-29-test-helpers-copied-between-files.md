# Test helpers are copied instead of shared

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` finding 15, checked at 2fe6173.

## Evidence

`test-gaps.mjs:44` and `test-round4.mjs:45` (26 lines); `test-coverage.mjs:21` and `test-gaps.mjs:27` (18 lines)

`assert` is defined in ten test files, `knownBug` in six, `rejects` in three, `lift` in two. They make up seven of the eight clones.

## Do

Move them into `test-fixtures/app-harness.mjs`, which two tests already import, or use `node:test`, which the live-check test already uses.
