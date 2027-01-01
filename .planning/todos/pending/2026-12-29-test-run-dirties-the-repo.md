# A test rewrites a tracked file, and some fixtures are unused

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` finding 14, checked at 2fe6173.

## Evidence

`test-fixtures/test-epub.mjs:23,48`; `test-fixtures/check_structure.py:9`; `.gitignore:1-3`

`npm test` rewrites `fixture-converted.epub`, so every run leaves a changed file. No code or script names `test-empty.txt`, `test-english.txt`, `test-traditional.txt` or `简体小说.txt`, and nothing runs `check_structure.py`. `.claude/` is not ignored, so session worktrees show as untracked.

## Do

Write the EPUB to a temp folder, use or remove the four files, run or remove the Python check, and ignore `.claude/worktrees/`.
