# npm test and the deploy gate run 8 of 15 test files

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` finding 7, checked at 2fe6173.

## Evidence

`package.json:1` (`scripts.test`), `.github/workflows/deploy.yml:40`

Not run: test-app-flows, test-coverage, test-gaps, test-round3, test-round4, test-round6, test-sw. `AGENTS.md` says a push deploys when the tests pass, but a break in the app flows or the service worker would not stop a deploy. All 15 pass today, in 6 s with five at a time.

## Do

Run every `test-fixtures/test-*.mjs` from `npm test` by file name pattern, so a new file cannot be left out.
