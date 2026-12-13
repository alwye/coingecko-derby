// Renders the Derby sprites and scenery offline in headless Chromium.
//
// Usage, from the repo root:
//   node tools/sprites/run.mjs <page.html> <jobs.json> [--out <dir>]
//
//   node tools/sprites/run.mjs sprites.html jobs-sprites.json
//   node tools/sprites/run.mjs scenery.html jobs-scenery.json --out /some/scratch/folder
//
// The page opens on a made-up origin. No port is opened, and every request to any other
// origin is aborted. The page can read only tools/sprites/ and public/assets/.
// Each job is { fn, opts, outDir }: the page runs window[fn](opts) and returns
// { files: { name: dataURL }, info }. Files go to <out>/<outDir>. Without --out, <out> is the
// repo root and outDir must be inside public/assets/. Use --out to render somewhere else first.
//
// Needs playwright-core (it is not a dependency of the app). Set PLAYWRIGHT_CORE to the
// playwright-core package folder, or install it where Node can find it. Set CHROME to a
// Chromium binary to use one other than Playwright's own.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const ORIGIN = 'https://sprites.invalid';
const READABLE = [path.join(REPO, 'tools', 'sprites') + path.sep, path.join(REPO, 'public', 'assets') + path.sep];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.glb': 'model/gltf-binary', '.png': 'image/png', '.webp': 'image/webp', '.ttf': 'font/ttf', '.json': 'application/json' };

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outRoot = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : REPO;
if (outIdx >= 0) args.splice(outIdx, 2);
const [pageFile, jobsFile] = args;
if (!pageFile || !jobsFile) {
  console.error('Usage: node tools/sprites/run.mjs <page.html> <jobs.json> [--out <dir>]');
  process.exit(2);
}
const jobs = JSON.parse(fs.readFileSync(path.resolve(HERE, jobsFile), 'utf8'));

const pw = process.env.PLAYWRIGHT_CORE
  ? await import(pathToFileURL(path.join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href)
  : await import('playwright-core');
const chromium = pw.chromium || pw.default.chromium;

// SwiftShader gives the same WebGL output on any machine, with or without a GPU.
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
await ctx.route('**/*', async (route) => {
  const u = new URL(route.request().url());
  if (u.origin !== ORIGIN) return route.abort();
  const p = path.normalize(path.join(REPO, decodeURIComponent(u.pathname)));
  if (!READABLE.some((dir) => p.startsWith(dir)) || !fs.existsSync(p) || !fs.statSync(p).isFile()) {
    return route.fulfill({ status: 404, body: 'not found' });
  }
  return route.fulfill({ status: 200, body: fs.readFileSync(p), headers: { 'content-type': TYPES[path.extname(p).toLowerCase()] || 'application/octet-stream' } });
});

const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('page error:', e.message));
page.on('console', (m) => console.log('page:', m.text().slice(0, 400)));
await page.goto(`${ORIGIN}/tools/sprites/${pageFile}`);
await page.waitForFunction(() => window.ready === true, null, { timeout: 120000 });

let failed = 0;
for (const job of jobs) {
  const t0 = Date.now();
  try {
    const outDir = path.normalize(path.join(outRoot, job.outDir));
    const allowed = outIdx >= 0 ? outRoot + path.sep : path.join(REPO, 'public', 'assets') + path.sep;
    if (!(outDir + path.sep).startsWith(allowed)) throw new Error(`outDir must be inside ${path.relative(REPO, allowed) || '--out'}: ${job.outDir}`);
    const r = await page.evaluate(({ fn, opts }) => window[fn](opts), job);
    fs.mkdirSync(outDir, { recursive: true });
    for (const [name, url] of Object.entries(r.files || {})) {
      if (name !== path.basename(name)) throw new Error(`bad file name: ${name}`);
      const out = path.join(outDir, name);
      fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
      console.log('wrote', path.relative(outRoot, out), fs.statSync(out).size, 'bytes');
    }
    if (r.info) console.log('info', JSON.stringify(r.info));
  } catch (e) {
    failed++;
    console.log('FAILED', job.fn, e.message.slice(0, 600));
  }
  console.log(`${job.fn} took ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
await browser.close();
process.exit(failed ? 1 : 0);
