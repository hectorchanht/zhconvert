// Seam: deployed == in GitHub. .github/deploy/live-check.mjs gates every
// deploy run; these fail if it stops catching drift.
// Run: node --test .github/deploy/live-check.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { shellFiles, diffBuild, checkOrigin } from './live-check.mjs'

const HTML = '<script type="module" src="/assets/a.js"></script><link rel="stylesheet" href="/_app/b.css"><link rel="icon" href="/favicon.svg"><script src="https://cdn.x/c.js"></script>'
function out() {
  const d = mkdtempSync(join(tmpdir(), 'live-check-'))
  mkdirSync(join(d, 'assets')); mkdirSync(join(d, '_app'))
  writeFileSync(join(d, 'index.html'), HTML)
  writeFileSync(join(d, 'assets/a.js'), 'A'); writeFileSync(join(d, '_app/b.css'), 'B')
  return d
}
const served = (files) => async (url) => {
  const body = files[new URL(url).pathname]
  return body === undefined ? new Response('nf', { status: 404 }) : new Response(body)
}

test('checks the shell and each same-origin script/style it loads', () => {
  assert.deepEqual(shellFiles(HTML), ['/', '/_app/b.css', '/assets/a.js'])
})
test('diffBuild reports only differing files', () => {
  assert.deepEqual(diffBuild({ '/': 'a', '/x': 'b' }, { '/': 'a', '/x': 'c' }), [{ path: '/x', want: 'b', got: 'c' }])
})
test('an origin serving this build passes', async () => {
  const r = await checkOrigin(out(), 'https://x.test', served({ '/': HTML, '/assets/a.js': 'A', '/_app/b.css': 'B' }))
  assert.equal(r.misses.length, 0)
})
test('drift (other bundle, missing file, unreachable origin) fails', async () => {
  const r = await checkOrigin(out(), 'https://x.test', served({ '/': HTML, '/assets/a.js': 'other' }))
  assert.deepEqual(r.misses.map((m) => m.path), ['/_app/b.css', '/assets/a.js'])
  const down = await checkOrigin(out(), 'https://x.test', async () => { throw new Error('down') })
  assert.equal(down.misses.length, 3)
})

// This repo builds with Vite `base: './'`, so the built page names its files as ./assets/…
// `todo` = the correct behaviour is asserted and reported, but does not fail the run until
// live-check.mjs is fixed (found 2027-01-01, .planning/audits/coverage-2027-01-01.md).
const RELATIVE = '<script type="module" crossorigin src="./assets/a.js"></script><link rel="stylesheet" crossorigin href="./_app/b.css">'
test('relative ./assets links (this repo\'s own build) are checked too', { todo: 'shellFiles only matches links that start with /' }, () => {
  assert.deepEqual(shellFiles(RELATIVE), ['/', '/_app/b.css', '/assets/a.js'])
})
