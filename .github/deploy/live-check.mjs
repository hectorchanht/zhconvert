#!/usr/bin/env node
// Dawn rule: deployed == in GitHub. The built shell (<out>/index.html) and
// every same-origin .js/.css/.mjs file it references must byte-match (md5)
// what the origin serves; any miss = the origin does not serve this commit.
// Usage: node .github/deploy/live-check.mjs <outDir> <origin> [origin ...]
// Exit 0 = every origin serves this build; 1 = drift (each miss printed).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const md5 = (b) => createHash('md5').update(b).digest('hex')

export function shellFiles(html) {
  const refs = new Set(['/'])
  for (const m of html.matchAll(/(?:src|href)="(\/[^"?#:]+\.(?:m?js|css))"/g)) if (!m[1].startsWith('//')) refs.add(m[1])
  return [...refs].sort()
}

export function diffBuild(want, got) {
  return Object.keys(want).filter((p) => got[p] !== want[p]).map((p) => ({ path: p, want: want[p], got: got[p] ?? null }))
}

export async function checkOrigin(out, origin, fetchImpl = fetch) {
  const html = readFileSync(join(out, 'index.html'))
  const files = shellFiles(html.toString('utf8'))
  const want = {}, got = {}
  for (const p of files) {
    want[p] = md5(p === '/' ? html : readFileSync(join(out, p)))
    try {
      const r = await fetchImpl(origin.replace(/\/$/, '') + p, { redirect: 'follow', headers: { 'cache-control': 'no-cache' } })
      got[p] = r.status === 200 ? md5(Buffer.from(await r.arrayBuffer())) : null
    } catch { got[p] = null }
  }
  return { origin, checked: files.length, misses: diffBuild(want, got) }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [outArg, ...origins] = process.argv.slice(2)
  if (!outArg || !origins.length) { console.log('usage: live-check.mjs <outDir> <origin> [origin ...]'); process.exit(2) }
  let bad = 0
  for (const o of origins) {
    const r = await checkOrigin(resolve(outArg), o)
    for (const m of r.misses) console.log(`FAIL ${o}${m.path}  live ${m.got || 'missing'} != build ${m.want}`)
    if (r.misses.length) bad++
    else console.log(`live ok · ${o} serves this build (${r.checked} files)`)
  }
  process.exit(bad ? 1 : 0)
}
