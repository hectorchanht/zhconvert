# Offline home page can be the API page, and old assets are never removed

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` finding 8, checked at 2fe6173.

## Evidence

`public/sw.js:40`, `public/sw.js:18`, `public/sw.js:57`; `test-sw.mjs:155` (known bug)

Every navigation is stored as `/index.html`, so after a visit to /api/ the offline home page shows the API page. From reading the code: hashed assets are added on each deploy and removed only when `CACHE_VERSION` changes, and it is still `zhconvert-v1`.

## Do

Store each page under its own path, and delete `/assets/` entries the current page no longer uses.
