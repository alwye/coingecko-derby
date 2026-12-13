import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createStatic, acceptsGzip, CSP, PAGES_KEPT } from '../src/static.js';

// The CSP as it was before static serving moved out of server.js. Change it only on purpose.
const CSP_BEFORE =
  "default-src 'self'; img-src 'self' data: https://assets.geckoterminal.com https://coin-images.coingecko.com https://assets.coingecko.com; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// Text that gzip can shrink, and bytes that stand in for images.
const text = (s) => `${s}\n`.repeat(200);
const bytes = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7919) % 251));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'derby static '));
const dir = path.join(tmp, 'public');
const FILES = {
  'index.html': text('<p>Derby</p>'),
  'app.js': text('console.log(1);'),
  'style.css': text('body { margin: 0 }'),
  'data.json': text('{"a":1}'),
  'favicon.svg': text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  'assets/icons/bell.svg': text('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>'),
  'assets/fonts/Lilita.ttf': Buffer.concat(Array.from({ length: 50 }, () => bytes(200))),
  'assets/fonts/Lilita.woff2': bytes(3000),
  'assets/sprites/gallop-1.webp': bytes(3000),
  'assets/scenery/cloud1.png': bytes(3000),
  'assets/og.jpg': bytes(3000),
  'assets/ASSETS.md': text('# Assets'),
  'assets/fonts/OFL-Lilita.txt': text('SIL Open Font License'),
  'assets/models/horse.glb': bytes(500),
  'assets/models/horse.gltf': text('{}'),
  'assets/models/horse.fbx': bytes(500),
  'assets/models/horse.blend': bytes(500),
  'assets/models/horse.obj': text('v 0 0 0'),
  'README.md': text('# Readme'),
  '.hidden.js': text('secret'),
};
for (const [rel, body] of Object.entries(FILES)) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), body);
}
fs.writeFileSync(path.join(tmp, 'secret.js'), 'outside');
fs.symlinkSync(path.join(tmp, 'secret.js'), path.join(dir, 'link.js'));

const site = createStatic(dir);
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const get = (p, headers = {}) => site.respond(p, headers);
const GZ = { 'accept-encoding': 'gzip, deflate, br' };

test('each kind of file gets its type', () => {
  const want = {
    '/index.html': 'text/html; charset=utf-8',
    '/app.js': 'text/javascript; charset=utf-8',
    '/style.css': 'text/css; charset=utf-8',
    '/data.json': 'application/json; charset=utf-8',
    '/favicon.svg': 'image/svg+xml',
    '/assets/fonts/Lilita.ttf': 'font/ttf',
    '/assets/fonts/Lilita.woff2': 'font/woff2',
    '/assets/sprites/gallop-1.webp': 'image/webp',
    '/assets/scenery/cloud1.png': 'image/png',
    '/assets/og.jpg': 'image/jpeg',
  };
  for (const [p, type] of Object.entries(want)) {
    const r = get(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers['content-type'], type, p);
    assert.deepEqual(r.body, Buffer.from(FILES[p.slice(1)]), p);
    assert.equal(r.headers['content-length'], r.body.length, p);
  }
});

test('text types are gzipped when the browser accepts it, images never', () => {
  for (const p of ['/index.html', '/app.js', '/style.css', '/data.json', '/assets/icons/bell.svg', '/assets/fonts/Lilita.ttf']) {
    const r = get(p, GZ);
    assert.equal(r.headers['content-encoding'], 'gzip', p);
    assert.equal(r.headers.vary, 'accept-encoding', p);
    assert.equal(r.headers['content-length'], r.body.length, p);
    assert.ok(r.body.length < FILES[p.slice(1)].length, p);
    assert.deepEqual(zlib.gunzipSync(r.body), Buffer.from(FILES[p.slice(1)]), p);

    const plain = get(p);
    assert.equal(plain.headers['content-encoding'], undefined, p);
    assert.equal(plain.headers.vary, 'accept-encoding', p);
    assert.deepEqual(plain.body, Buffer.from(FILES[p.slice(1)]), p);
  }
  for (const p of ['/assets/sprites/gallop-1.webp', '/assets/scenery/cloud1.png', '/assets/og.jpg', '/assets/fonts/Lilita.woff2']) {
    const r = get(p, GZ);
    assert.equal(r.headers['content-encoding'], undefined, p);
    assert.equal(r.headers.vary, undefined, p);
    assert.deepEqual(r.body, Buffer.from(FILES[p.slice(1)]), p);
  }
});

test('accept-encoding is read with its q values', () => {
  for (const h of ['gzip', 'GZIP', 'gzip, deflate, br', 'br;q=1.0, gzip;q=0.5', '*', 'br, *;q=0.1']) assert.equal(acceptsGzip(h), true, h);
  for (const h of [undefined, '', 'br', 'identity', 'gzip;q=0', 'gzip;q=0, *', '*;q=0', 'gzip;q=x']) assert.equal(acceptsGzip(h), false, h);
  assert.equal(get('/app.js', { 'accept-encoding': 'gzip;q=0, br' }).headers['content-encoding'], undefined);
});

test('assets are cached for a week, the page is checked every time', () => {
  for (const p of ['/assets/sprites/gallop-1.webp', '/assets/fonts/Lilita.ttf', '/assets/icons/bell.svg', '/assets/scenery/cloud1.png']) {
    assert.equal(get(p).headers['cache-control'], 'public, max-age=604800', p);
  }
  for (const p of ['/', '/index.html', '/race/20261206-042125-d7b7']) {
    const r = get(p);
    assert.equal(r.headers['content-type'], 'text/html; charset=utf-8', p);
    assert.equal(r.headers['cache-control'], 'no-cache', p);
    assert.deepEqual(r.body, Buffer.from(FILES['index.html']), p);
  }
  // Scripts and styles are checked every time too, so a redeploy never mixes two versions.
  for (const p of ['/app.js', '/style.css', '/favicon.svg', '/data.json']) assert.equal(get(p).headers['cache-control'], 'no-cache', p);
});

test('a matching ETag gets a 304 with no body', () => {
  const first = get('/app.js', GZ);
  assert.match(first.headers.etag, /^W\/"[\w-]+"$/);
  for (const inm of [first.headers.etag, first.headers.etag.slice(2), `"other", ${first.headers.etag}`, '*']) {
    const r = get('/app.js', { ...GZ, 'if-none-match': inm });
    assert.equal(r.status, 304, inm);
    assert.equal(r.body, null);
    assert.equal(r.headers.etag, first.headers.etag);
    assert.equal(r.headers.vary, 'accept-encoding');
    assert.equal(r.headers['cache-control'], 'no-cache');
  }
  assert.equal(get('/app.js', { 'if-none-match': '"other"' }).status, 200);
  assert.notEqual(get('/style.css').headers.etag, first.headers.etag);
});

test('docs, licence texts, model files, dot files and paths outside public/ get a 404', () => {
  const paths = [
    '/assets/ASSETS.md',
    '/README.md',
    '/assets/fonts/OFL-Lilita.txt',
    '/assets/models/horse.glb',
    '/assets/models/horse.gltf',
    '/assets/models/horse.fbx',
    '/assets/models/horse.blend',
    '/assets/models/horse.obj',
    '/.hidden.js',
    '/link.js',
    '/../secret.js',
    '/%2e%2e/secret.js',
    '/assets/..%2f..%2fsecret.js',
    '/assets/%2e%2e/%2e%2e/secret.js',
    '/app.js%00',
    '/assets/',
    '/assets',
    '/missing.js',
  ];
  for (const p of paths) {
    const r = get(p, GZ);
    assert.equal(r.status, 404, p);
    assert.equal(r.headers['content-type'], 'application/json; charset=utf-8', p);
    assert.equal(r.headers['cache-control'], 'no-store', p);
    assert.deepEqual(JSON.parse(r.body), { error: 'Not found.' }, p);
  }
  const bad = get('/%E0%A4%A');
  assert.equal(bad.status, 400);
  assert.deepEqual(JSON.parse(bad.body), { error: 'Bad path.' });
});

test('every response carries the CSP and the other security headers, the CSP unchanged', () => {
  assert.equal(CSP, CSP_BEFORE);
  const etag = get('/app.js').headers.etag;
  const responses = [
    get('/'),
    get('/app.js', GZ),
    get('/assets/sprites/gallop-1.webp'),
    get('/assets/fonts/Lilita.ttf', GZ),
    get('/app.js', { 'if-none-match': etag }),
    get('/assets/ASSETS.md'),
    get('/%E0%A4%A'),
  ];
  for (const r of responses) {
    assert.equal(r.headers['content-security-policy'], CSP_BEFORE, String(r.status));
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['referrer-policy'], 'strict-origin-when-cross-origin');
  }
});

test('files are read once at start, not on each request', () => {
  const own = fs.mkdtempSync(path.join(tmp, 'once-'));
  fs.writeFileSync(path.join(own, 'app.js'), 'first');
  const s = createStatic(own);
  fs.writeFileSync(path.join(own, 'app.js'), 'second');
  assert.equal(String(s.respond('/app.js').body), 'first');
  fs.rmSync(path.join(own, 'app.js'));
  assert.equal(String(s.respond('/app.js').body), 'first');
  // A file added after start is not served.
  fs.writeFileSync(path.join(own, 'late.js'), 'late');
  assert.equal(s.respond('/late.js').status, 404);
});

test('serve writes the same status, headers and body to the response', () => {
  const sent = {};
  const res = {
    writeHead: (status, headers) => Object.assign(sent, { status, headers }),
    end: (body) => (sent.body = body),
  };
  site.serve({ headers: GZ }, res, '/app.js');
  assert.equal(sent.status, 200);
  assert.equal(sent.headers['content-encoding'], 'gzip');
  assert.deepEqual(zlib.gunzipSync(sent.body), Buffer.from(FILES['app.js']));
  site.serve({ headers: { 'if-none-match': sent.headers.etag } }, res, '/app.js');
  assert.equal(sent.status, 304);
  assert.equal(sent.body, undefined);
});

test('the real public/ folder is served, and server.js uses this module', () => {
  const pub = createStatic(fileURLToPath(new URL('../public', import.meta.url)));
  const home = pub.respond('/', GZ);
  assert.equal(home.status, 200);
  assert.match(String(zlib.gunzipSync(home.body)), /<html/i);
  for (const p of ['/app.js', '/format.js', '/track.js', '/style.css', '/favicon.svg']) assert.equal(pub.respond(p).status, 200, p);
  for (const url of pub.files.keys()) assert.doesNotMatch(url, /\.(md|txt|glb|gltf|fbx|blend|obj)$/i, url);

  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /from '\.\/static\.js'/);
  assert.doesNotMatch(server, /readFile|content-security-policy/, 'static files and the CSP live in src/static.js');
});

test('head() puts tags in the page for /, /index.html and /race/<id>, and nowhere else', () => {
  const own = fs.mkdtempSync(path.join(tmp, 'head-'));
  const page = '<!doctype html>\n<html>\n<head>\n  <title>Derby</title>\n</head>\n<body><p>Derby</p></body>\n</html>\n';
  fs.writeFileSync(path.join(own, 'index.html'), page);
  fs.writeFileSync(path.join(own, 'app.js'), text('console.log(1);'));
  const calls = [];
  const s = createStatic(own, {
    head: (pathname, headers) => {
      calls.push(pathname);
      return `  <meta property="og:url" content="https://${headers.host}${pathname}">\n`;
    },
  });
  const tagged = (p, host) => page.replace('</head>', `  <meta property="og:url" content="https://${host}${p}">\n</head>`);
  for (const p of ['/', '/index.html', '/race/20261206-042125-d7b7']) {
    const r = s.respond(p, { ...GZ, host: 'a.example' });
    assert.equal(r.status, 200, p);
    assert.equal(r.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(r.headers['cache-control'], 'no-cache');
    assert.equal(r.headers['content-encoding'], 'gzip');
    assert.equal(r.headers['content-length'], r.body.length);
    assert.equal(String(zlib.gunzipSync(r.body)), tagged(p, 'a.example'), p);
    assert.equal(String(s.respond(p, { host: 'a.example' }).body), tagged(p, 'a.example'), p);
  }
  // Each version of the page has its own ETag, and a 304 only for its own.
  const a = s.respond('/', { host: 'a.example' });
  const b = s.respond('/', { host: 'b.example' });
  assert.notEqual(a.headers.etag, b.headers.etag);
  assert.equal(s.respond('/', { host: 'a.example', 'if-none-match': a.headers.etag }).status, 304);
  assert.equal(s.respond('/', { host: 'b.example', 'if-none-match': a.headers.etag }).status, 200);
  // Other files never call head() and are served as they are.
  calls.length = 0;
  assert.deepEqual(s.respond('/app.js').body, Buffer.from(text('console.log(1);')));
  assert.equal(s.respond('/missing.js').status, 404);
  assert.deepEqual(calls, []);
  // No tags: the page as it is on disk.
  const none = createStatic(own, { head: () => '' });
  assert.equal(String(none.respond('/').body), page);
  assert.equal(none.respond('/').headers.etag, createStatic(own).respond('/').headers.etag);
});

test('head(): a version of the page is built once, and only the last few hundred are kept', () => {
  const own = fs.mkdtempSync(path.join(tmp, 'kept-'));
  fs.writeFileSync(path.join(own, 'index.html'), '<html><head></head><body></body></html>');
  const s = createStatic(own, { head: (pathname, headers) => `<meta name="n" content="${headers.n}">` });
  const first = s.respond('/', { n: 'first' });
  assert.equal(s.respond('/', { n: 'first' }).body, first.body, 'the same Buffer, not built again');
  for (let k = 0; k < PAGES_KEPT; k++) s.respond('/', { n: String(k) });
  const again = s.respond('/', { n: 'first' });
  assert.notEqual(again.body, first.body, 'built again after it was dropped');
  assert.deepEqual(again.body, first.body);
  assert.equal(again.headers.etag, first.headers.etag);
});
