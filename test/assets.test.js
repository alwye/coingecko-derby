import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const ASSETS = path.join(PUBLIC, 'assets');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}
const rel = (p, from) => path.relative(from, p).split(path.sep).join('/');

test('every file under public/assets is listed in public/assets/ASSETS.md', () => {
  const md = fs.readFileSync(path.join(ASSETS, 'ASSETS.md'), 'utf8');
  for (const f of walk(ASSETS)) {
    const name = rel(f, ASSETS);
    if (name === 'ASSETS.md' || name.endsWith('.DS_Store')) continue;
    assert.ok(md.includes(`\`${name}\``), `${name} is not in ASSETS.md`);
  }
});

test('no 3D model files or three.js under public/', () => {
  for (const f of walk(PUBLIC)) {
    const name = rel(f, PUBLIC);
    assert.doesNotMatch(name, /\.(glb|gltf|fbx|blend|obj|bin)$/i, `${name}: ship rendered images only`);
    assert.doesNotMatch(path.basename(name), /^three[.\-]/i, `${name}: three.js stays in tools/sprites/vendor`);
  }
});

test('each font has its OFL licence beside it', () => {
  const dir = path.join(ASSETS, 'fonts');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.ttf'))) {
    const family = f.split('-')[0];
    const ofl = path.join(dir, `OFL-${family}.txt`);
    assert.ok(fs.existsSync(ofl), `${f} needs OFL-${family}.txt`);
    assert.match(fs.readFileSync(ofl, 'utf8'), /SIL Open Font License, Version 1\.1/);
  }
});

test('SVG icons carry no script, handlers or outside links', () => {
  for (const f of walk(ASSETS).filter((p) => p.endsWith('.svg'))) {
    const s = fs.readFileSync(f, 'utf8');
    const name = rel(f, ASSETS);
    assert.doesNotMatch(s, /<script|<foreignObject|\son\w+\s*=|href\s*=|url\(\s*['"]?(https?:|\/\/|data:)/i, name);
  }
});

// WebP with alpha starts RIFF....WEBPVP8X; the canvas size sits at bytes 24..29.
function webpSize(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('latin1', 0, 4), 'RIFF', file);
  assert.equal(b.toString('latin1', 8, 16), 'WEBPVP8X', `${file}: expected an extended WebP with alpha`);
  return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
}

test('gallop sheets and the shadow sheet share one frame layout', () => {
  const dir = path.join(ASSETS, 'sprites');
  const sheets = fs.readdirSync(dir).filter((n) => /^gallop-(\d|shadow)\.webp$/.test(n));
  assert.deepEqual(sheets.filter((n) => /\d/.test(n)).sort(), [1, 2, 3, 4, 5, 6, 7, 8].map((k) => `gallop-${k}.webp`));
  assert.ok(sheets.includes('gallop-shadow.webp'));
  const sizes = sheets.map((n) => webpSize(path.join(dir, n)));
  for (const s of sizes) {
    assert.deepEqual(s, sizes[0], 'every gallop sheet has the same size');
    assert.equal(s.h, 240);
    assert.equal(s.w % 384, 0);
  }
  for (let k = 1; k <= 8; k++) assert.deepEqual(webpSize(path.join(dir, `portrait-${k}.webp`)), { w: 340, h: 280 });
});

// The budget is what a first visit can download: every file the server serves, gzipped where
// the server gzips it. Licence texts and ASSETS.md are never sent, so they do not count, and
// neither does the link-preview image, which only link previews load (its own limit is in og.test.js).
// Measured 1.20 MB on 13 Dec 2026; the limit leaves room for one more rendered image.
test('the files the page can load stay under 1.35 MB as sent', async () => {
  const { createStatic } = await import('../src/static.js');
  const site = createStatic(PUBLIC);
  let total = 0;
  for (const [url, f] of site.files) if (url !== '/assets/og.jpg') total += (f.gzip || f.body).length;
  assert.ok(total < 1.35e6, `the page's files are ${total} bytes as sent`);
});

// /assets/ is cached for a week, so the page asks for each file with a version query. stage.js,
// app.js and style.css must ask for the same version, or a new script could draw an old sheet.
test('every asset URL carries the one asset version', async () => {
  const { ASSET_VERSION } = await import('../public/stage.js');
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
  const urls = [...css.matchAll(/url\('(\/assets\/[^']+)'\)/g)].map((m) => m[1]).filter((u) => !u.startsWith('/assets/fonts/'));
  assert.ok(urls.length > 5);
  for (const u of urls) assert.ok(u.endsWith(`?v=${ASSET_VERSION}`), u);
  const app = fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8');
  for (const m of app.matchAll(/\/assets\/[^`'"]+/g)) assert.match(m[0], /\?v=\$\{ASSET_VERSION\}$/, m[0]);
});
