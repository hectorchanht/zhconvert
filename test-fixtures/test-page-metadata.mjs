// What search engines, link previews and installers read (plain node):
//   node test-fixtures/test-page-metadata.mjs
// Added 2027-01-01 by the coverage baseline. Nothing failed if a page lost its canonical URL
// or preview image, or if the sitemap or manifest named a file that does not exist.
import { existsSync, readFileSync } from 'node:fs';
import { reporter } from './checks.mjs';

const { ok, knownBug, finish } = reporter();
const at = (p) => new URL('../' + p, import.meta.url);
const read = (p) => readFileSync(at(p), 'utf8');
const ORIGIN = 'https://zhconvert.dawnstudio.app';
const PAGES = { '/': 'index.html', '/api/': 'public/api/index.html' };
const shipped = (url) => existsSync(at('public' + new URL(url, ORIGIN).pathname));

for (const [path, file] of Object.entries(PAGES)) {
  console.log(`— ${path} —`);
  const html = read(file);
  const meta = (key) => html.match(new RegExp(`<meta (?:name|property)="${key}" content="([^"]+)"`))?.[1];
  ok(/<title>[^<]+<\/title>/.test(html), 'has a title');
  ok(meta('description'), 'has a description');
  ok(html.includes(`<link rel="canonical" href="${ORIGIN}${path}"`), 'canonical URL is its own address');
  ok(meta('og:title') && meta('og:url') === ORIGIN + path, `social preview names this page (got ${meta('og:url')})`);
  ok(meta('og:image')?.startsWith(ORIGIN) && shipped(meta('og:image')), `social preview image is shipped (got ${meta('og:image')})`);
  const data = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const parses = data.length > 0 && data.every((m) => { try { return JSON.parse(m[1])['@context']; } catch { return false; } });
  // /api/ ships no JSON-LD at all (found 2027-01-01).
  (path === '/api/' ? knownBug : ok)(parses, `structured data is present and parses (got ${data.length} block(s))`);
}

console.log('— sitemap, robots, manifest —');
const listed = [...read('public/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
ok(listed.join() === Object.keys(PAGES).map((p) => ORIGIN + p).sort().join(), `sitemap lists exactly the public pages (got ${listed.join(' ')})`);
const robots = read('public/robots.txt');
ok(robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`) && !/^Disallow: \/\s*$/m.test(robots), 'robots.txt allows crawling and names the sitemap');
const manifest = JSON.parse(read('public/site.webmanifest'));
ok(manifest.icons.length > 0 && manifest.icons.every((i) => shipped(i.src)), 'every manifest icon is shipped');
ok(manifest.start_url === '/' && manifest.display === 'standalone', 'manifest opens the converter as an app');
finish();
