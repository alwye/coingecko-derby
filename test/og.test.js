import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { previewTags, raceMeta, siteOrigin, publicOrigin, SITE_NAME, DESCRIPTION, IMAGE } from '../src/og.js';
import { createStatic } from '../src/static.js';
import { officialLine } from '../public/view.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const races = new URL('../docs/races/', import.meta.url);
const RACES = fs.readdirSync(races).filter((n) => n.endsWith('.json')).sort()
  .map((n) => JSON.parse(fs.readFileSync(new URL(n, races), 'utf8')));
const getRace = (id) => structuredClone(RACES.find((r) => r.id === id) ?? null);

// The tags as { 'og:title': '...' }, with the entities a browser or crawler would decode.
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
function parse(html) {
  const tags = [...html.matchAll(/<meta (property|name)="([^"]+)" content="([^"]*)">/g)];
  return Object.fromEntries(tags.map(([, , key, value]) => [key, decode(value)]));
}

test('the origin comes from PUBLIC_URL, else from a plain Host header', () => {
  assert.equal(publicOrigin('https://derby.example.com/'), 'https://derby.example.com');
  assert.equal(publicOrigin('https://derby.example.com/race/x?y=1'), 'https://derby.example.com');
  assert.equal(publicOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  for (const v of ['', undefined, 'derby.example.com', 'ftp://example.com', 'javascript:alert(1)', 'not a url']) assert.equal(publicOrigin(v), null, v);

  // PUBLIC_URL wins over any Host.
  assert.equal(siteOrigin('https://derby.example.com', 'other.example'), 'https://derby.example.com');
  assert.equal(siteOrigin('https://derby.example.com', '<script>'), 'https://derby.example.com');
  // https, except for localhost and 127.0.0.1.
  assert.equal(siteOrigin(null, 'derby.example.com'), 'https://derby.example.com');
  assert.equal(siteOrigin(null, 'Derby.Example.COM'), 'https://derby.example.com');
  assert.equal(siteOrigin(null, 'derby.example.com:8443'), 'https://derby.example.com:8443');
  assert.equal(siteOrigin(null, 'localhost:3000'), 'http://localhost:3000');
  assert.equal(siteOrigin(null, 'localhost'), 'http://localhost');
  assert.equal(siteOrigin(null, '127.0.0.1:3000'), 'http://127.0.0.1:3000');
  // Anything but a plain host name with an optional port: no origin.
  const bad = [
    undefined, '', ' ', 'derby.example.com/x', 'derby.example.com x', 'a"b.com', 'a<b>.com', 'user@derby.example.com',
    'derby.example.com:', 'derby.example.com:0', 'derby.example.com:65536', 'derby.example.com:123456', '[::1]', '[::1]:3000',
    '-derby.example.com', 'derby-.example.com', 'derby..example.com', '.example.com', 'example.com.', 'a_b.example.com',
    'example.com\r\nx: y', `${'a'.repeat(64)}.com`, `${'a.'.repeat(130)}com`, ['example.com'],
  ];
  for (const h of bad) assert.equal(siteOrigin(null, h), null, String(h));
});

test('the site\'s tags: title, description, absolute URL and image', () => {
  const html = previewTags({ origin: 'https://derby.example.com', pathname: '/' });
  assert.deepEqual(parse(html), {
    'og:type': 'website',
    'og:site_name': 'Long Tail Derby',
    'og:title': 'Long Tail Derby',
    'og:description': DESCRIPTION,
    'og:url': 'https://derby.example.com/',
    'og:image': 'https://derby.example.com/assets/og.jpg',
    'og:image:type': 'image/jpeg',
    'og:image:width': '1200',
    'og:image:height': '630',
    'og:image:alt': IMAGE.alt,
    'twitter:card': 'summary_large_image',
  });
  assert.equal(SITE_NAME, 'Long Tail Derby');
  // One tag a line, indented like the page's head.
  for (const line of html.trimEnd().split('\n')) assert.match(line, /^ {2}<meta (property|name)="[^"]+" content="[^"]*">$/);
  // The page's own description.
  const page = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  assert.equal(page.match(/<meta name="description" content="([^"]+)">/)[1], DESCRIPTION);
});

test('a saved race\'s link gets its name and official line', () => {
  const t = parse(previewTags({ origin: 'https://derby.example.com', pathname: '/race/20261213-071900-5819', getRace }));
  assert.equal(t['og:title'], 'Race of 2026-12-13 07:20 UTC');
  assert.equal(t['og:description'], 'Official: blah F3L1 (#3) wins at +56.0%. Tokens from new Solana pools race for three minutes. No money involved.');
  assert.equal(t['og:url'], 'https://derby.example.com/race/20261213-071900-5819');
  assert.equal(t['og:image'], 'https://derby.example.com/assets/og.jpg');
  assert.equal(t['twitter:card'], 'summary_large_image');
  // Every recorded race: the page's own name for it (the bell, as the result screen shows it) and official line.
  for (const r of RACES) {
    const m = raceMeta(getRace(r.id));
    assert.equal(m.title, `Race of ${new Date(r.bellAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`, r.id);
    assert.ok(m.description.startsWith(`${officialLine(getRace(r.id))} `), r.id);
    assert.match(m.description, /^Official: .+ (wins|dead heat between .+) at [+−]?\d+\.\d%\. /, r.id);
  }
});

test('an unknown race, a race with no result and any other path get the site\'s tags', () => {
  const site = parse(previewTags({ origin: 'https://derby.example.com', pathname: '/' }));
  const voidRace = { ...getRace('20261213-071900-5819'), result: null };
  const cases = [
    ['/race/20261213-000000-abcd', getRace],
    ['/race/../../etc', getRace],
    [`/race/${'x'.repeat(9000)}`, getRace],
    ['/race/20261213-071900-5819', () => voidRace],
    ['/race/20261213-071900-5819', () => null],
    ['/index.html', getRace],
    ['/race/', getRace],
  ];
  for (const [pathname, get] of cases) assert.deepEqual(parse(previewTags({ origin: 'https://derby.example.com', pathname, getRace: get })), site, pathname.slice(0, 40));
});

test('with no origin there are no absolute URLs and a small card', () => {
  for (const pathname of ['/', '/race/20261213-071900-5819']) {
    const t = parse(previewTags({ origin: null, pathname, getRace }));
    assert.equal(t['og:url'], undefined);
    assert.equal(t['og:image'], undefined);
    assert.equal(t['og:image:alt'], undefined);
    assert.equal(t['twitter:card'], 'summary');
    assert.ok(t['og:title'] && t['og:description']);
  }
  assert.equal(parse(previewTags({ origin: null, pathname: '/race/20261213-071900-5819', getRace }))['og:title'], 'Race of 2026-12-13 07:20 UTC');
});

test('token names are decoded once, then escaped for the attribute', () => {
  const r = getRace('20261213-071900-5819');
  const winner = r.runners.find((x) => x.lane === 3);
  winner.symbol = '"><script>alert(1)</script> Tom &amp; Jerry\'s\nCAT';
  const html = previewTags({ origin: 'https://derby.example.com', pathname: `/race/${r.id}`, getRace: () => r });
  assert.doesNotMatch(html, /<script|"><|\n {2}[^<]/);
  assert.equal(parse(html)['og:description'].split('. ')[0], 'Official: "><script>alert(1)</script> Tom & Jerry\'s CAT F3L1 (#3) wins at +56.0%');
  // A very long name is cut, so the description stays short.
  winner.symbol = 'W'.repeat(1000);
  const long = parse(previewTags({ origin: 'https://derby.example.com', pathname: `/race/${r.id}`, getRace: () => r }))['og:description'];
  assert.equal(long.length, 300);
  assert.ok(long.endsWith('…'));
});

// The JPEG frame header (SOF0 to SOF2) holds the height and width.
function jpegSize(b) {
  assert.equal(b.readUInt16BE(0), 0xffd8, 'starts like a JPEG');
  for (let i = 2; i < b.length;) {
    const marker = b.readUInt16BE(i);
    if (marker >= 0xffc0 && marker <= 0xffc2) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error('no frame header');
}

test('the preview image is a 1200x630 JPEG under 300 KB, served from /assets/', () => {
  const file = fs.readFileSync(path.join(PUBLIC, IMAGE.path));
  assert.deepEqual(jpegSize(file), { w: IMAGE.width, h: IMAGE.height });
  assert.deepEqual([IMAGE.width, IMAGE.height, IMAGE.type], [1200, 630, 'image/jpeg']);
  assert.ok(file.length < 300_000, `${file.length} bytes`);
  const r = createStatic(PUBLIC).respond(IMAGE.path, { 'accept-encoding': 'gzip' });
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'image/jpeg');
  assert.equal(r.headers['content-encoding'], undefined);
  assert.deepEqual(r.body, file);
  // img-src 'self' covers it.
  assert.match(r.headers['content-security-policy'], /img-src 'self'/);
});

test('the server puts the tags in the page it serves for / and /race/<id>', () => {
  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /createStatic\(path\.join\(root, 'public'\), \{\n {2}head: \(pathname, headers\) => previewTags\(\{ origin: siteOrigin\(origin, headers\.host\), pathname, getRace: \(id\) => store\.get\(id\) \}\),\n\}\);/);
  assert.match(server, /const origin = publicOrigin\(config\.publicUrl\);/);
  const config = fs.readFileSync(new URL('../src/config.js', import.meta.url), 'utf8');
  assert.match(config, /publicUrl: process\.env\.PUBLIC_URL \|\| ''/);

  // The real page, with the hook as server.js sets it.
  const site = createStatic(PUBLIC, { head: (pathname, headers) => previewTags({ origin: siteOrigin(null, headers.host), pathname, getRace }) });
  const page = (p, host) => site.respond(p, { host, 'accept-encoding': 'gzip' });
  const home = String(zlib.gunzipSync(page('/', 'derby.example.com').body));
  const head = home.slice(0, home.indexOf('</head>'));
  assert.equal(home.split('</head>').length, 2);
  assert.equal(parse(head)['og:url'], 'https://derby.example.com/');
  assert.equal(parse(head)['og:title'], 'Long Tail Derby');
  const race = String(zlib.gunzipSync(page('/race/20261213-065900-08fd', 'localhost:3000').body));
  assert.equal(parse(race)['og:url'], 'http://localhost:3000/race/20261213-065900-08fd');
  assert.equal(parse(race)['og:title'], 'Race of 2026-12-13 07:00 UTC');
  assert.equal(parse(race)['og:image'], 'http://localhost:3000/assets/og.jpg');
  // A bad Host: no absolute URLs.
  const bad = parse(String(zlib.gunzipSync(page('/', 'evil.example/"><x').body)));
  assert.equal(bad['og:url'], undefined);
  assert.equal(bad['og:image'], undefined);
});
