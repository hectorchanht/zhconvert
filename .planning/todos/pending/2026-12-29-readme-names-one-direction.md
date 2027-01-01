# Both READMEs describe a Traditional to Simplified converter only

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` finding 10, checked at 2fe6173.

## Evidence

`README.md:5`, `README.en.md:5`; compare `index.html:72-74`

The app converts both ways, picks the direction itself, and offers 14 OpenCC configs. The READMEs also leave out file and batch conversion.

## Do

Say 簡繁互轉 / Simplified and Traditional in both files and name the file types.
