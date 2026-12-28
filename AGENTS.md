# Commands

- Install: `npm ci`; dev server: `npm run dev`; build: `npm run build`
- Test: `npm test`; one file: `node test-fixtures/test-layout.mjs`

# Gotchas

- A push to `main` deploys https://zhconvert.dawnstudio.app when the tests pass (`.github/workflows/deploy.yml`).

# Runbooks

`docs/skills-index.md` lists every runbook and when to use it. It is generated: after adding a skill or runbook, run
`node ~/agent-board/tools/portable-lint/lint.js index .`
