# The inlined analytics module is two versions old

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` finding 11, checked at 2fe6173.

## Evidence

`index.html:353`, `index.html:521`

`check-inline.mjs` in dawn-analytics reports a stale copy: 1.3.0 here, 1.5.0 there. The old copy sends `duration_bucket` at session end; since dawn-analytics 8b90cfc the standard is `duration_s`.

## Do

Run `check-inline.mjs --write index.html` from dawn-analytics and add the check to `npm test`.
