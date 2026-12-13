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

test('public/ stays under the 1.5 MB budget', () => {
  const total = walk(PUBLIC).reduce((a, f) => a + fs.statSync(f).size, 0);
  assert.ok(total < 1.5e6, `public/ is ${total} bytes`);
});
