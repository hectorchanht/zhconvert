# One failed job turns the Web Worker off for the session

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` finding 3, checked at 2fe6173.

## Evidence

`src/main.js:199-201`; `test-round4.mjs:225,228` (known bugs)

The header at `src/main.js:6` says the main-thread fallback is for a Worker that cannot start or dies. `runJob` catches every error, so one DRM EPUB reruns the job on the main thread and sends all later jobs there too, where a large file blocks the page.

## Do

Tell a job error (message type `error`) from a dead Worker; only the second sets `workerBroken`.
