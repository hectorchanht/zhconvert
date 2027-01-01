# The live check does not cover the API page or the service worker

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` finding 13, checked at 2fe6173.

## Evidence

`.github/deploy/live-check.mjs:14-18`

Correction 2027-01-01: the check compares `/` ONLY. The build uses `base: './'`, so the page links `./assets/…`, and `shellFiles` matches only links that start with `/`; a run against production prints `serves this build (1 files)`. The `todo` test in `live-check.test.mjs` asserts the right behaviour. `/api/`, `/sw.js`, the manifest and lazy chunks can differ from the build and still read as `live == this build`. On 2026-12-29 live `/api/` and `/sw.js` did match the repo.

## Do

Let `shellFiles` accept `./…` links (an optional dot before the slash in its regex makes the `todo` test pass), then drop the `todo` marker. Add `/api/`, `/sw.js` and `/site.webmanifest` to the compared list.
