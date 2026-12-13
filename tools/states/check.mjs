// Browser checks for every state of the page. Runs the state harness (fake API, recorded races)
// and the real server in replay-only mode with a scratch copy of docs/races, opens each state in
// headless Chromium at 1440x900 (DPR 2) and 390x844 (DPR 3), and records screenshots, console
// errors, CSP violations, failed requests, the hosts the page asked, sideways scrolling, frame
// rates (also with the CPU slowed 4x) and the bytes of a first visit. Token logos are blocked
// unless --logos is given. Pass means no errors, no violations, no other hosts, no sideways scroll.
//
// playwright-core is not a dependency of the app. Install it in a folder outside the repo and
// point PW_DIR at that folder:
//   (cd ~/derby-pw && npm i playwright-core && npx playwright-core install chromium)
//   PW_DIR=~/derby-pw node tools/states/check.mjs --out /tmp/derby-shots
// Options: --out <dir> (default tools/states/shots), --only <regex> (case names), --port 4580,
// --real-port 4581, --logos, --skip-perf. CHROME=<path> uses another Chromium build.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createHarness } from './harness.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { values: opt } = parseArgs({
  options: {
    out: { type: 'string', default: path.join(REPO, 'tools/states/shots') },
    only: { type: 'string' },
    port: { type: 'string', default: '4580' },
    'real-port': { type: 'string', default: '4581' },
    logos: { type: 'boolean', default: false },
    'skip-perf': { type: 'boolean', default: false },
  },
});
if (!process.env.PW_DIR) {
  process.stderr.write('Set PW_DIR to a folder with playwright-core installed (see the top of this file).\n');
  process.exit(1);
}
const { chromium } = createRequire(path.join(path.resolve(process.env.PW_DIR), 'package.json'))('playwright-core');

const OUT = path.resolve(opt.out);
fs.mkdirSync(OUT, { recursive: true });
const PORT = Number(opt.port);
const REAL_PORT = Number(opt['real-port']);
const HARNESS = `http://127.0.0.1:${PORT}`;
const REAL = `http://127.0.0.1:${REAL_PORT}`;
const LOGO_HOST = 'assets.geckoterminal.com';
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `127.0.0.1:${REAL_PORT}`, LOGO_HOST]);
const SIZES = { 1440: [1440, 900, 2], 390: [390, 844, 3] };
const isLogo = (u) => { try { return new URL(u).host === LOGO_HOST; } catch { return false; } };

// ---- the cases
// base: 'harness' or 'real'. state: a harness state. pick: a lane picked in this browser before
// the page opens; the harness counts it in the crowd. Steps: wait (ms), until ('screen=race',
// 'phase=post', 'visible=<sel>', 'loaded'), click (selector), scroll (selector or y), shot (name;
// full: true for the whole page; el: a selector), probe (a name in PROBES).
const CASES = [
  { name: 'idle', state: 'idle', steps: [{ until: 'phase=run' }, { until: 'loaded' }, { wait: 9000, shot: 'replay', probe: 'top' }, { shot: 'full', full: true }] },
  { name: 'daily-cap', state: 'idle-daily-cap', steps: [{ until: 'phase=run' }, { until: 'loaded' }, { wait: 4000, shot: 'replay', probe: 'top' }] },
  { name: 'gathering', state: 'gathering', steps: [{ wait: 1800, shot: 'gathering', probe: 'stage' }] },
  {
    name: 'paddock', state: 'paddock',
    steps: [
      { wait: 1800, shot: 'pick', probe: 'field' }, { shot: 'monkey', el: '#monkey' },
      { click: '.card-foot .btn' }, { wait: 1400, shot: 'picked', probe: 'field' },
      { probe: 'sweep' }, { scroll: '.field-foot' }, { wait: 400, shot: 'pick-end', probe: 'cover' },
      { scroll: 0 }, { click: '#just-watch' }, { wait: 1200, shot: 'just-watch', probe: 'layout' },
    ],
  },
  {
    name: 'bell', state: 'bell', pick: 8,
    steps: [
      { wait: 500, shot: 'last-seconds', probe: 'field' }, { until: 'screen=race' }, { wait: 700, shot: 'count', probe: 'board' },
      { until: 'visible=.moment-go' }, { wait: 150, shot: 'off', probe: 'board' }, { wait: 6000, shot: 'early', probe: 'board' },
    ],
  },
  { name: 'running', state: 'running', pick: 8, steps: [{ until: 'loaded' }, { wait: 2500, shot: 'race', probe: 'board' }, { wait: 9000, shot: 'race-later', probe: 'board' }] },
  { name: 'running-nopick', state: 'running', steps: [{ until: 'loaded' }, { wait: 2500, shot: 'race', probe: 'board' }] },
  {
    name: 'photo', state: 'photo', pick: 8,
    steps: [{ until: 'loaded' }, { until: 'phase=post', timeout: 15000 }, { wait: 250, shot: 'banner', probe: 'board' }, { wait: 3500, shot: 'wait', probe: 'board' }],
  },
  { name: 'photo-reading', state: 'photo-reading', steps: [{ until: 'loaded' }, { wait: 2000, shot: 'reading', probe: 'board' }] },
  {
    name: 'result', state: 'result', pick: 2,
    steps: [
      { until: 'loaded' }, { until: 'visible=.moment-official', timeout: 15000 }, { wait: 200, shot: 'official', probe: 'board' },
      { until: 'screen=result', timeout: 15000 }, { wait: 1000, shot: 'result', probe: 'result' }, { shot: 'full', full: true },
    ],
  },
  { name: 'result-open', state: 'result-open', pick: 4, steps: [{ until: 'screen=result' }, { wait: 1200, shot: 'result', probe: 'result' }, { shot: 'full', full: true }] },
  { name: 'dead-heat', state: 'dead-heat', steps: [{ until: 'screen=result', timeout: 15000 }, { wait: 1000, shot: 'result', probe: 'result' }] },
  { name: 'void', state: 'void', pick: 4, steps: [{ wait: 1500, shot: 'photo', probe: 'board' }, { until: 'screen=result', timeout: 15000 }, { wait: 1000, shot: 'void', probe: 'result' }, { probe: 'top' }] },
  { name: 'five-runners', state: 'five-runners', steps: [{ until: 'loaded' }, { wait: 3000, shot: 'race', probe: 'board' }, { scroll: '#field' }, { wait: 300, shot: 'field', probe: 'field' }] },
  { name: 'five-paddock', state: 'five-paddock', steps: [{ wait: 1800, shot: 'pick', probe: 'field' }] },
  { name: 'no-price', state: 'no-price', pick: 3, steps: [{ until: 'loaded' }, { wait: 3000, shot: 'race', probe: 'board' }] },
  { name: 'no-price-result', state: 'no-price-result', pick: 3, steps: [{ until: 'screen=result' }, { wait: 1000, shot: 'result', probe: 'result' }, { scroll: '.placings-wrap' }, { wait: 300, shot: 'placings' }] },
  { name: 'reduced-motion', state: 'running', reduced: true, sizes: ['1440'], steps: [{ until: 'loaded' }, { wait: 2500, shot: 'race', probe: 'board' }] },
  // The real server, replay-only, with the recorded races.
  { name: 'replay-only', base: 'real', url: '/', steps: [{ until: 'phase=run' }, { until: 'loaded' }, { wait: 8000, shot: 'replay', probe: 'top' }] },
  {
    name: 'pinned-replay', base: 'real', url: '/race/20261206-042844-b376',
    steps: [
      { wait: 700, shot: 'gate', probe: 'board' }, { until: 'phase=run' }, { until: 'loaded' }, { wait: 9000, shot: 'mid', probe: 'board' },
      { until: 'phase=post', timeout: 60000 }, { wait: 250, shot: 'photo', probe: 'board' },
      { until: 'screen=result', timeout: 20000 }, { wait: 1000, shot: 'result', probe: 'result' }, { shot: 'full', full: true },
    ],
  },
  { name: 'feed-replay', base: 'real', url: '/race/20261206-053115-47b1', steps: [{ until: 'screen=result', timeout: 70000 }, { wait: 1000, shot: 'result', probe: 'result' }] },
  { name: 'not-found', base: 'real', url: '/race/20991231-235959-dead', expect404: '/api/races/20991231-235959-dead', steps: [{ wait: 2000, shot: 'not-found', probe: 'stage' }] },
];

// ---- what the page shows, read for the report
const PROBES = {
  top: () => ({
    status: document.querySelector('#status')?.textContent,
    bar: document.querySelector('#bar-race')?.textContent,
    call: document.querySelector('#call').hidden ? null : [document.querySelector('#call').textContent, document.querySelector('#call').disabled],
    notice: document.querySelector('#notice').hidden ? null : document.querySelector('#notice').textContent,
    title: document.querySelector('#race-title')?.textContent,
    sub: document.querySelector('#race-sub')?.textContent,
  }),
  stage: () => ({
    msg: document.querySelector('#stage-msg').hidden ? null : document.querySelector('#stage-msg').innerText,
    clock: document.querySelector('#clock').innerText.replace(/\n/g, ' '),
    notice: document.querySelector('#notice').hidden ? null : document.querySelector('#notice').textContent,
    call: document.querySelector('#call').hidden ? null : document.querySelector('#call').textContent,
  }),
  board: () => {
    const t = document.querySelector('#track').track;
    const banner = document.querySelector('.moment');
    return {
      clock: document.querySelector('#clock').innerText.replace(/\n/g, ' '),
      places: t.snapshot().labels.join(' '),
      rows: [...document.querySelectorAll('.tower .row')].sort((a, b) => a.style.getPropertyValue('--k') - b.style.getPropertyValue('--k')).map((r) => r.innerText.replace(/\s+/g, ' ')),
      note: document.querySelector('.board-note')?.hidden ? null : document.querySelector('.board-note')?.textContent,
      duel: document.querySelector('#duel')?.innerText.replace(/\n/g, ' | '),
      caller: [...document.querySelectorAll('#caller li')].map((l) => l.textContent),
      wait: document.querySelector('#wait').hidden ? null : document.querySelector('#wait').innerText.replace(/\n/g, ' | '),
      banner: banner && !banner.hidden ? banner.textContent : null,
      say: document.querySelector('#track .sr-only')?.textContent,
      level: t.stage.level,
    };
  },
  result: () => document.querySelector('#result').innerText.slice(0, 2500),
  field: () => ({
    title: document.querySelector('#field-title').textContent,
    sub: document.querySelector('#field-sub').textContent,
    buttons: [...document.querySelectorAll('.card .btn')].map((b) => b.textContent),
    crowd: [...document.querySelectorAll('.crowd')].map((b) => b.textContent),
    pickbar: document.querySelector('#pickbar').hidden ? null : document.querySelector('#pickbar').innerText.replace(/\n/g, ' | '),
    monkey: document.querySelector('#monkey').innerText,
  }),
  cover: () => {
    const bar = document.querySelector('#pickbar');
    if (!bar || bar.hidden) return 'no bar';
    const b = bar.getBoundingClientRect();
    const hits = [...document.querySelectorAll('.card-foot .btn')].filter((x) => {
      const r = x.getBoundingClientRect();
      return r.bottom > b.top && r.top < b.bottom && r.right > b.left && r.left < b.right;
    });
    return { yielded: bar.classList.contains('yield'), covered: hits.map((x) => x.textContent) };
  },
  // Scroll through the cards 17 px at a time: the bar must never sit over a Pick button it lets
  // through, and never fade with no button under it.
  sweep: async () => {
    const bar = document.querySelector('#pickbar');
    if (!bar || bar.hidden) return 'no bar';
    const c = document.querySelector('#cards').getBoundingClientRect();
    const from = Math.max(0, c.top + scrollY - innerHeight), to = c.bottom + scrollY;
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    let n = 0;
    const bad = [];
    for (let y = from; y <= to; y += 17) {
      scrollTo(0, y);
      await frames();
      const b = bar.getBoundingClientRect();
      const hits = [...document.querySelectorAll('.card-foot .btn')].filter((x) => {
        const r = x.getBoundingClientRect();
        return r.bottom > b.top && r.top < b.bottom && r.right > b.left && r.left < b.right;
      });
      const yielded = bar.classList.contains('yield');
      n++;
      if (hits.length && !yielded) bad.push(`covered at ${Math.round(scrollY)}`);
      if (!hits.length && yielded) bad.push(`faded for nothing at ${Math.round(scrollY)}`);
    }
    scrollTo(0, 0);
    return { positions: n, bad };
  },
  layout: () => {
    const r = (s) => {
      const e = document.querySelector(s);
      if (!e || e.hidden) return null;
      const b = e.getBoundingClientRect();
      return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)];
    };
    return { screen: document.body.dataset.screen, scrollY: Math.round(scrollY), stage: r('.stage-wrap'), board: r('.board-panel'), pickbar: r('#pickbar') };
  },
};

const UNTIL = {
  screen: (v) => document.body.dataset.screen === v,
  phase: (v) => document.querySelector('#track')?.track?.phase === v,
  loaded: () => { const s = document.querySelector('#track')?.track?.stage; return !!s && !s.loading && !!s.shadow; },
  visible: (v) => { const e = document.querySelector(v); return !!e && !e.hidden && e.getClientRects().length > 0; },
};

// ---- servers

const harness = createHarness();
await new Promise((done) => harness.server.listen(PORT, '127.0.0.1', done));

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'derby-states-'));
fs.mkdirSync(path.join(scratch, 'data/races'), { recursive: true });
for (const f of fs.readdirSync(path.join(REPO, 'docs/races')).filter((x) => x.endsWith('.json'))) {
  fs.copyFileSync(path.join(REPO, 'docs/races', f), path.join(scratch, 'data/races', f));
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('COINGECKO_') && k !== 'SOLANA_RPC_URL'));
const real = spawn(process.execPath, [path.join(REPO, 'src/server.js')], {
  cwd: scratch,
  env: { ...env, COINGECKO_API_KEY: 'replay-only', ENV_FILE: path.join(scratch, 'no-env-file'), DATA_DIR: path.join(scratch, 'data'), HOST: '127.0.0.1', PORT: String(REAL_PORT), MAX_STREAMS_PER_IP: '100' },
  stdio: ['ignore', fs.openSync(path.join(OUT, 'real-server.log'), 'w'), fs.openSync(path.join(OUT, 'real-server.log'), 'a')],
});
fs.writeFileSync(path.join(OUT, 'real-server.pid'), String(real.pid));
let stopped = false;
async function stopAll() {
  if (stopped) return;
  stopped = true;
  const gone = real.exitCode !== null || real.signalCode !== null ? Promise.resolve() : new Promise((done) => real.once('exit', done));
  real.kill('SIGTERM');
  await Promise.race([gone, new Promise((r) => setTimeout(r, 4000))]);
  await harness.close();
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
}
// The server is a child process: never leave it running, whatever ends this one.
process.on('exit', () => { if (!stopped) real.kill('SIGTERM'); });
process.on('SIGINT', () => stopAll().then(() => process.exit(130)));
process.on('SIGTERM', () => stopAll().then(() => process.exit(143)));
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(`${REAL}/healthz`)).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 100));
}

// ---- the browser

let browser = null;
const setState = async (name, overrides = {}) => (await fetch(`${HARNESS}/__state`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, overrides }) })).json();

async function open(base, size, { reduced = false, pick = null, raceId = null, cpu = 1 } = {}) {
  const [w, h, dpr] = SIZES[size];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  if (pick && raceId) await ctx.addInitScript(([id, lane]) => localStorage.setItem('derby.picks', JSON.stringify({ [id]: lane })), [raceId, pick]);
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const page = await ctx.newPage();
  const log = { errors: [], expected: [], csp: [], failed: [], hosts: {}, otherHosts: [] };
  if (!opt.logos) await page.route((u) => u.host === LOGO_HOST, (r) => r.abort());
  page.on('request', (r) => {
    let host;
    try { host = new URL(r.url()).host; } catch { return; }
    if (!host) return;
    log.hosts[host] = (log.hosts[host] || 0) + 1;
    if (!ALLOWED_HOSTS.has(host)) log.otherHosts.push(r.url());
  });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const where = m.location()?.url || '';
    if (isLogo(where)) return log.expected.push(`logo blocked: ${where}`);
    if (log.allow404 && /status of 404/.test(m.text()) && where.includes(log.allow404)) return log.expected.push(`${m.text()} ${where}`);
    log.errors.push(`${m.text()} ${where}`);
  });
  page.on('pageerror', (e) => log.errors.push(`page error: ${e.message}`));
  page.on('requestfailed', (r) => {
    const why = r.failure()?.errorText || '';
    if (isLogo(r.url())) return;
    if (/\/api\/events$/.test(r.url()) && /ABORTED/.test(why)) return; // the stream closes with the page
    log.failed.push(`${r.url()} ${why}`);
  });
  if (cpu > 1) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  }
  return { ctx, page, log, base };
}

async function finish(o) {
  o.log.csp = await o.page.evaluate(() => window.__csp).catch(() => ['could not read']);
  await o.ctx.close();
  return o.log;
}

async function runCase(c, size, info) {
  const o = await open(c.base === 'real' ? REAL : HARNESS, size, { reduced: c.reduced, pick: c.pick, raceId: info.raceId });
  o.log.allow404 = c.expect404 || null;
  const { page, log } = o;
  const shots = [];
  const probes = [];
  await page.goto(o.base + (c.url || '/'), { waitUntil: 'load' });
  for (const step of c.steps) {
    if (step.until) {
      const [kind, val] = step.until.split('=');
      await page.waitForFunction(UNTIL[kind], val ?? null, { timeout: step.timeout || 30000 }).catch(() => log.errors.push(`timed out waiting for ${step.until}`));
    }
    if (step.wait) await page.waitForTimeout(step.wait);
    if (step.click) await page.locator(step.click).first().click().catch((e) => log.errors.push(`click ${step.click}: ${e.message.split('\n')[0]}`));
    if (step.scroll !== undefined) {
      await page.evaluate((s) => (typeof s === 'string' ? document.querySelector(s)?.scrollIntoView({ block: 'start' }) : window.scrollTo(0, s)), step.scroll);
    }
    if (step.probe) probes.push({ probe: step.probe, at: step.shot || null, value: await page.evaluate(PROBES[step.probe]).catch((e) => `probe failed: ${e.message}`) });
    if (step.shot) {
      const at = await page.evaluate(() => ({
        screen: document.body.dataset.screen,
        overflowX: document.documentElement.scrollWidth > innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      }));
      const name = `${c.name}-${size}-${step.shot}`;
      if (step.el) {
        const file = path.join(OUT, `${name}.png`);
        await page.locator(step.el).first().screenshot({ path: file });
        shots.push({ file, ...at });
      } else if (step.full) {
        // The whole page in parts two screens high: one tall image gets too big to read.
        const [w, h] = SIZES[size];
        for (let k = 0, y = 0; y < at.height; k++, y += h * 2) {
          const file = path.join(OUT, `${name}-${k + 1}.png`);
          await page.screenshot({ path: file, fullPage: true, clip: { x: 0, y, width: w, height: Math.min(h * 2, at.height - y) } });
          shots.push({ file, ...at });
        }
      } else {
        const file = path.join(OUT, `${name}.png`);
        await page.screenshot({ path: file });
        shots.push({ file, ...at });
      }
    }
  }
  return { name: c.name, size, shots, probes, ...(await finish(o)) };
}

// Frames per second over 4 s of the running race, and the stage's step-down level.
async function measureFps(size, cpu) {
  await setState('running');
  const o = await open(HARNESS, size, { cpu });
  await o.page.goto(`${HARNESS}/`, { waitUntil: 'load' });
  await o.page.waitForFunction(UNTIL.loaded, null, { timeout: 30000 }).catch(() => o.log.errors.push('sheets did not load'));
  await o.page.waitForTimeout(2500);
  const r = await o.page.evaluate((ms) => new Promise((done) => {
    const ts = [];
    const f = (t) => {
      ts.push(t);
      if (t - ts[0] < ms) return requestAnimationFrame(f);
      const d = ts.slice(1).map((x, i) => x - ts[i]).sort((a, b) => a - b);
      done({ fps: +((ts.length - 1) / ((ts.at(-1) - ts[0]) / 1000)).toFixed(1), p95ms: +d[Math.floor(d.length * 0.95)].toFixed(1), level: document.querySelector('#track').track.stage.level });
    };
    requestAnimationFrame(f);
  }), 4000);
  return { size, cpu, ...r, ...(await finish(o)) };
}

// Bytes on the wire for a first visit to the idle page (the latest replay plays): every
// response's headers and body as sent, gzip included, once the sheets have loaded.
async function measurePayload(size) {
  await setState('idle');
  const o = await open(HARNESS, size);
  const files = [];
  o.page.on('requestfinished', async (r) => {
    const s = await r.sizes().catch(() => null);
    if (s) files.push({ url: r.url().replace(HARNESS, ''), bytes: s.responseBodySize + s.responseHeadersSize, body: s.responseBodySize });
  });
  await o.page.goto(`${HARNESS}/`, { waitUntil: 'load' });
  await o.page.waitForFunction(UNTIL.loaded, null, { timeout: 30000 }).catch(() => o.log.errors.push('sheets did not load'));
  await o.page.waitForTimeout(3000);
  const kind = (u) => (u.startsWith('/api/') ? 'api' : (path.extname(u.split('?')[0]) || 'html').replace('.', ''));
  const byKind = {};
  for (const f of files) byKind[kind(f.url)] = (byKind[kind(f.url)] || 0) + f.bytes;
  const total = files.reduce((a, f) => a + f.bytes, 0);
  return { size, requests: files.length, totalBytes: total, byKind, files: files.sort((a, b) => b.bytes - a.bytes), ...(await finish(o)) };
}

// ---- run

const report = { cases: [], fps: [], payload: [] };
try {
  browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chromium' });
  const only = opt.only ? new RegExp(opt.only) : null;
  for (const c of CASES) {
    if (only && !only.test(c.name)) continue;
    // One size at a time, each on a fresh state, so a pick made in one browser never shows in the other.
    const sizes = c.sizes || ['1440', '390'];
    const runs = [];
    for (const s of sizes) {
      const info = c.base === 'real' ? {} : await setState(c.state, c.pick ? { pick: c.pick } : {});
      runs.push(await runCase(c, s, info));
    }
    report.cases.push(...runs);
    const bad = runs.filter((r) => r.errors.length || r.csp.length || r.failed.length || r.otherHosts.length || r.shots.some((s) => s.overflowX));
    process.stdout.write(`${c.name}: ${bad.length ? 'PROBLEMS' : 'ok'}\n`);
  }
  if (!opt['skip-perf'] && !only) {
    for (const [size, cpu] of [['1440', 1], ['1440', 4], ['390', 1], ['390', 4]]) report.fps.push(await measureFps(size, cpu));
    for (const size of ['1440', '390']) report.payload.push(await measurePayload(size));
  }
} finally {
  await browser?.close();
  await stopAll();
}

const all = [...report.cases, ...report.fps, ...report.payload];
report.summary = {
  runs: all.length,
  screenshots: report.cases.reduce((a, r) => a + r.shots.length, 0),
  consoleErrors: all.reduce((a, r) => a + r.errors.length, 0),
  cspViolations: all.reduce((a, r) => a + r.csp.length, 0),
  failedRequests: all.reduce((a, r) => a + r.failed.length, 0),
  otherHosts: [...new Set(all.flatMap((r) => r.otherHosts))],
  hosts: [...new Set(all.flatMap((r) => Object.keys(r.hosts)))],
  sidewaysScroll: report.cases.flatMap((r) => r.shots.filter((s) => s.overflowX).map((s) => s.file)),
  fps: report.fps.map((r) => `${r.size} cpu ${r.cpu}x: ${r.fps} fps, p95 ${r.p95ms} ms, level ${r.level}`),
  payload: report.payload.map((r) => `${r.size}: ${r.totalBytes} bytes in ${r.requests} requests`),
};
report.summary.pass = !report.summary.consoleErrors && !report.summary.cspViolations && !report.summary.failedRequests && !report.summary.otherHosts.length && !report.summary.sidewaysScroll.length;
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
process.stdout.write(`${JSON.stringify(report.summary, null, 1)}\nReport: ${path.join(OUT, 'report.json')}\n`);
process.exit(report.summary.pass ? 0 : 1);
