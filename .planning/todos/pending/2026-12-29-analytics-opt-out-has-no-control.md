# Analytics says opt-out is supported, but the page has no control

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` finding 9, checked at 2fe6173.

## Evidence

`index.html:244`, `index.html:279`, `index.html:534`

Nothing in the page calls `DA.setOptOut`; only Do Not Track works. The privacy note and FAQ are about text and files and do not mention usage analytics.

## Do

Add a switch that calls `DA.setOptOut` and one line on analytics in the FAQ.
