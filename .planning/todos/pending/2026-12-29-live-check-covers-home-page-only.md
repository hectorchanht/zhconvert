# The live check does not cover the API page or the service worker

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` finding 13, checked at 2fe6173.

## Evidence

`.github/deploy/live-check.mjs:14-18`

The check compares `/` and the .js/.css files it names. `/api/`, `/sw.js`, the manifest and lazy chunks can differ from the build and still read as `live == this build`. On 2026-12-29 live `/api/` and `/sw.js` did match the repo.

## Do

Add `/api/`, `/sw.js` and `/site.webmanifest` to the compared list.
