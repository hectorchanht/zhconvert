# Sitemap dates and an encoding comment are out of date

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` finding 16, checked at 2fe6173.

## Evidence

`public/sitemap.xml:5`, `public/sitemap.xml:11`; `src/encoding.js:12`

`lastmod` is 2026-10-24, but both pages last changed on 2026-12-26 (b442953). The comment says downloads stay UTF-8 regardless; `src/download-encoding.js:16` offers UTF-8 BOM, GB18030 and Big5.

## Do

Set `lastmod` from git at build time and correct the comment.
