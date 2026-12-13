// The race stage: a side-on racecourse drawn in a 2D canvas. Horses, jockeys, stands and trees
// are images rendered from 3D models (tools/sprites). Where each horse stands comes from
// view.js, so the order on the track is the order on the board.
import { noseTargets, holdToBoard, finishLineX, leaderX, declutterPins, pinsFitBeside } from './view.js';

// Saddle cloth colours used in American racing, lanes 1 to 8.
export const CLOTH = ['#d62828', '#f4f4f0', '#1d4ed8', '#facc15', '#15803d', '#111111', '#f97316', '#ec4899'];
export const CLOTH_TEXT = ['#ffffff', '#111111', '#ffffff', '#111111', '#ffffff', '#facc15', '#111111', '#111111'];

const ASSETS = '/assets';
// Bump when the sprites or scenery are rendered again: /assets/ is cached for a week, and a new
// stage.js must not draw an old sheet.
export const ASSET_VERSION = '2';
const asset = (path) => `${ASSETS}/${path}?v=${ASSET_VERSION}`;
// Gallop sheets: 10 frames side by side, 384x240 each, horse facing right, one stride in 0.583 s.
// Anchors measured on the rendered frames: nose tip, hooves on the ground, top of the
// jockey's head, and the saddle cloth.
const FRAME_W = 384, FRAME_H = 240, FRAMES = 10, GALLOP_S = 0.583;
const NOSE_X = 352, FEET_Y = 222, HEAD_X = 270, HEAD_Y = 7;
// At the gate the horses stand still on this frame (legs gathered), with a small bob.
const GATE_FRAME = 4;
const CLOTH_BOX = { x: 170, y: 90, w: 77, h: 54 };
// Portraits (340x280, standing) stand in for a horse whose sheet did not load.
const PORTRAIT = { w: 340, h: 280, nose: 294, feet: 274, headX: 206, headY: 49, cloth: { x: 137, y: 126, w: 62, h: 62 } };
// Never draw an image above this many device pixels per source pixel: past it the sprites go soft.
const MAX_UPSCALE = 1.25;
// Step down when frames average over 25 ms for 2 s and the stage's own work takes a good part
// of each frame. A device that caps the frame rate (a battery saver at 30 fps) does little work
// per frame, so it keeps the full look.
const SLOW_FRAME_MS = 25, SLOW_WINDOW_MS = 2000, SETTLE_MS = 1500, SLOW_WORK_SHARE = 0.4;
// A pin keeps its shown or hidden state at least this long, so pins do not blink.
const PIN_HOLD_MS = 600;
// The fastest a horse moves on screen, as a share of the pack span per second.
const MAX_RUN = 0.6;

const SCENERY = {
  stands: 'scenery/stands.webp', trees: 'scenery/trees.webp', rail: 'scenery/rail.webp', flag: 'scenery/flag.webp',
  cloud1: 'scenery/cloud1.png', cloud3: 'scenery/cloud3.png', cloud5: 'scenery/cloud5.png', cloud6: 'scenery/cloud6.png', cloud8: 'scenery/cloud8.png',
  monkey: 'icons/monkey.svg',
};
const CLOUDS = ['cloud1', 'cloud3', 'cloud5', 'cloud6', 'cloud8'];
const PIN_FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

// Resolves when the image has loaded and decoded; rejects if it fails.
function loadImage(src, low = false) {
  const img = new Image();
  img.decoding = 'async';
  if (low) img.fetchPriority = 'low';
  img.src = src;
  return img.decode().then(() => img);
}

const clothOf = (lane) => (lane - 1) % 8;

export class Stage {
  constructor(canvas) {
    this.cv = canvas;
    this.g = canvas.getContext('2d');
    this.img = {};            // scenery and icons, once loaded
    this.sheets = new Map();  // lane -> { state: 'loading' | 'ok' | 'failed', img, portrait }
    this.shadow = null;
    this.runners = [];
    this.n = 0;
    this.ground = 0;          // ground scroll in px
    this.speed = 0;           // 0..1 of full gallop
    this.anim = [];
    this.x = [];              // nose x per horse, as drawn
    this.parts = [];
    this.streaks = [];
    this.flash = 0;
    this.groundAtStart = null;
    this.groundAtFinish = null;
    this.leftInset = 0;
    this.st = { b: 0, values: [], leader: null, phase: 'pre', gallop: false, rate: 0, marks: {} };
    this.onChange = null;     // called when loading starts or ends
    this.pins = [];
    this.skyline = 0;

    // Slow devices and reduced motion: level 1 drops dust, speed lines, cloud shadows and the
    // moving background; level 2 also draws at 1 device pixel per CSS pixel.
    this.level = 0;
    this.dprCap = 2;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.reduced = this.motion.matches;
    this.motion.addEventListener?.('change', () => { this.reduced = this.motion.matches; this.bgDirty = true; });
    this.win = { start: 0, sum: 0, count: 0 };
    this.quietUntil = 0;
    this.bgDirty = true;

    this.pinsReady = false;
    const fonts = document.fonts?.load ? document.fonts.load(`900 16px ${PIN_FONT}`) : Promise.resolve();
    Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]).catch(() => {}).then(() => { this.pinsReady = true; });

    this.scenery = this.loadScenery();
    this.resize();
  }

  get lite() { return this.reduced || this.level >= 1; }

  // ---- loading

  loadScenery() {
    return Promise.allSettled(Object.entries(SCENERY).map(([name, path]) => loadImage(asset(path)).then((img) => {
      this.img[name] = img;
      if (name === 'monkey') this.makeMonkeyBadge();
      this.bgDirty = true;
    })));
  }

  // The field for the next race. Only its lanes' sheets load, after the scenery, at low priority.
  setRunners(runners) {
    this.runners = runners;
    this.n = runners.length;
    this.anim = runners.map((_, i) => (i * 0.37) % 1);
    this.pinState = new Map();
    this.reset();
    this.st = { b: 0, values: runners.map(() => 0), leader: null, phase: 'pre', gallop: false, rate: 0, marks: {} };
    this.quietUntil = performance.now() + SETTLE_MS;
    for (const r of runners) {
      if (!this.sheets.has(r.lane)) this.sheets.set(r.lane, { state: 'loading', img: null, portrait: null });
    }
    this.layout();
    // Portraits are small and the cards use them too: a horse whose sheet is still on its way,
    // or failed, slides along as its portrait.
    for (const r of runners) this.loadPortrait(r.lane);
    this.scenery.then(() => {
      if (!this.shadow) loadImage(asset('sprites/gallop-shadow.webp'), true).then((img) => { this.shadow = img; }, () => {});
      for (const r of runners) this.loadSheet(r.lane);
    });
    this.onChange?.();
  }

  loadSheet(lane, tries = 2) {
    const s = this.sheets.get(lane);
    if (s.img || s.busy) return;
    s.busy = true;
    loadImage(asset(`sprites/gallop-${lane}.webp`), true).then((img) => {
      s.img = img;
      s.state = 'ok';
    }, () => {
      if (tries > 1) { s.busy = false; setTimeout(() => this.loadSheet(lane, tries - 1), 4000); return; }
      // The sheet failed: this lane's portrait slides along instead.
      s.state = 'failed';
    }).finally(() => { if (s.state !== 'loading') s.busy = false; this.onChange?.(); });
  }

  loadPortrait(lane) {
    const s = this.sheets.get(lane);
    if (s.portrait || s.portraitBusy) return;
    s.portraitBusy = true;
    loadImage(asset(`sprites/portrait-${lane}.webp`)).then((img) => { s.portrait = img; }, () => { s.portraitBusy = false; });
  }

  // True while a sheet for this race is still on its way.
  get loading() {
    return this.runners.some((r) => this.sheets.get(r.lane)?.state === 'loading');
  }

  makeMonkeyBadge() {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#7a4a22'; g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill();
    g.lineWidth = 4; g.strokeStyle = '#fff'; g.stroke();
    g.drawImage(this.img.monkey, 12, 11, 40, 40);
    this.monkeyBadge = c;
  }

  // ---- size and layout

  resize() {
    const rect = this.cv.getBoundingClientRect();
    this.hidden = rect.width < 2 || rect.height < 2;
    if (this.hidden) return;
    const dpr = Math.min(this.dprCap, window.devicePixelRatio || 1);
    this.dpr = dpr;
    this.w = Math.max(280, rect.width);
    this.h = Math.max(200, rect.height);
    this.cv.width = Math.round(this.w * dpr);
    this.cv.height = Math.round(this.h * dpr);
    this.layout();
    this.makePaint();
    this.bgDirty = true;
    this.quietUntil = performance.now() + SETTLE_MS;
  }

  layout() {
    if (!this.w) return;
    const W = this.w, H = this.h;
    const phone = W < 700;
    this.phone = phone;
    const L = {};
    L.trackTop = Math.round(H * (phone ? 0.39 : 0.405));
    L.trackBot = Math.round(H * (phone ? 0.955 : 0.935));
    // Images are scaled so none is drawn above MAX_UPSCALE device pixels per source pixel.
    const cap = MAX_UPSCALE / this.dpr;
    L.standScale = Math.min(cap, (phone ? 0.25 : 0.43) * Math.max(0.8, Math.min(1.25, H / (phone ? 340 : 620))));
    L.standBase = L.trackTop - (phone ? 4 : 7);
    L.railBack = Math.min(cap, phone ? 0.3 : 0.5);
    L.railFront = Math.min(cap, phone ? 0.38 : 0.62);
    L.cloud = Math.min(cap, phone ? 0.32 : 0.55);
    L.horse = Math.min(cap, phone ? Math.min(0.32, (L.trackBot - L.trackTop) / 640) : Math.min(0.62, (L.trackBot - L.trackTop) / 660));
    const pad = phone ? 12 : 20;
    L.laneY = [];
    L.laneS = [];
    for (let i = 0; i < this.n; i++) {
      const u = this.n === 1 ? 0.5 : i / (this.n - 1);
      L.laneY.push(Math.round(L.trackTop + pad + 6 + u * (L.trackBot - L.trackTop - pad * 2 - 2)));
      L.laneS.push(L.horse * (0.86 + 0.14 * u));
    }
    L.leadX = phone ? W - 26 : Math.round(W * 0.885);
    L.startX = phone ? Math.round(W * 0.72) : Math.round(W * 0.66);
    // Keep the last horse clear of the board when the board sits over the stage.
    const minNose = phone ? 118 : Math.max(this.leftInset + (210 * L.horse) / 0.6, W * 0.36);
    L.packSpan = Math.max(80, L.leadX - minNose);
    L.groundSpeed = 1150 * L.horse;
    L.pin = phone ? 17 : 22;
    L.pinFont = phone ? 13 : 17;
    L.stem = phone ? 6 : 9;
    L.crown = phone ? 9 : 14;
    this.L = L;
  }

  // Mowing stripes and the gradients that only change with the size.
  makePaint() {
    const g = this.g, L = this.L, W = this.w, H = this.h;
    const P = this.phone ? 64 : 112;
    const sc = document.createElement('canvas');
    sc.width = P * 2; sc.height = P * 2;
    const sg = sc.getContext('2d');
    sg.fillStyle = '#4c8a37'; sg.fillRect(0, 0, P * 2, P * 2);
    sg.fillStyle = '#579741';
    sg.beginPath();
    for (let k = -2; k < 4; k++) { sg.moveTo(k * P, P * 2); sg.lineTo(k * P + P, P * 2); sg.lineTo(k * P + P * 2, 0); sg.lineTo(k * P + P, 0); sg.closePath(); }
    sg.fill();
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < P * 3; i++) {
      sg.fillStyle = rnd() < 0.5 ? 'rgba(30,70,20,0.22)' : 'rgba(170,210,120,0.16)';
      sg.fillRect(rnd() * P * 2, rnd() * P * 2, 1 + rnd() * 2.2, 1 + rnd() * 1.2);
    }
    this.stripe = g.createPattern(sc, 'repeat');
    this.stripeP = P * 2;

    const sky = g.createLinearGradient(0, 0, 0, L.standBase);
    sky.addColorStop(0, '#3f8fd6'); sky.addColorStop(0.62, '#8cc6ec'); sky.addColorStop(1, '#d9eef7');
    const sun = g.createRadialGradient(W * 0.18, H * 0.02, 0, W * 0.18, H * 0.02, W * 0.35);
    sun.addColorStop(0, 'rgba(255,248,220,0.55)'); sun.addColorStop(1, 'rgba(255,248,220,0)');
    const depth = g.createLinearGradient(0, L.trackTop, 0, L.trackBot);
    depth.addColorStop(0, 'rgba(210,235,200,0.20)'); depth.addColorStop(0.35, 'rgba(210,235,200,0)'); depth.addColorStop(1, 'rgba(10,40,10,0.18)');
    const fg = g.createLinearGradient(0, L.trackBot, 0, H);
    fg.addColorStop(0, 'rgba(0,0,0,0)'); fg.addColorStop(1, 'rgba(0,30,0,0.35)');
    const vig = g.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.45, W / 2, H * 0.55, Math.max(W, H) * 0.75);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,20,10,0.28)');
    this.paint = { sky, sun, depth, fg, vig };
  }

  // ---- state

  // b: race progress 0..1; values: shown % per runner (null = no price); order: the board's
  // order, top first, as runner indices; leader: lane on top of the board, or null; phase:
  // 'pre' | 'run' | 'post'; gallop: the race is running; rate: progress per second;
  // marks: { you, monkey } lanes.
  setState(st) { this.st = st; }

  // The race clock passed the bell, or the post: the start line or the finish band starts to move.
  markStart() { this.groundAtStart = this.ground; }
  markFinish() { this.groundAtFinish = this.ground; this.flash = this.reduced ? 0 : 1; }
  // A page opened after the finish: the band sits just behind the leader.
  placeFinish() { this.groundAtFinish = this.ground - (this.L?.packSpan || 300) * 0.35; }
  // Horses jump to their spots at once, as when a page opens mid-race.
  snap() { this.x = this.runners.map(() => null); }

  // Back to the gate, as when a replay starts again.
  reset() {
    this.x = this.runners.map(() => null);
    this.parts = [];
    this.streaks = [];
    this.groundAtStart = null;
    this.groundAtFinish = null;
    this.speed = 0;
    this.flash = 0;
  }

  // ---- frame

  frame(now, dt) {
    if (this.hidden) return; // the ResizeObserver in track.js calls resize() when it shows again
    const t0 = performance.now();
    this.update(Math.min(0.1, dt / 1000), now);
    this.draw(now);
    this.watch(now, dt, performance.now() - t0);
  }

  // Frame-time watch for the step-down. A gap over 250 ms is a hidden tab, not a slow device.
  // work is the time this frame's update and draw took.
  watch(now, dt, work) {
    const w = this.win;
    if (this.level >= 2 || !this.n || dt > 250 || now < this.quietUntil) { w.start = now; w.sum = 0; w.work = 0; w.count = 0; return; }
    w.sum += dt;
    w.work = (w.work || 0) + work;
    w.count += 1;
    if (now - w.start < SLOW_WINDOW_MS) return;
    if (w.sum / w.count > SLOW_FRAME_MS && w.work / w.sum > SLOW_WORK_SHARE) {
      this.level += 1;
      if (this.level >= 2) { this.dprCap = 1; this.resize(); }
      this.bgDirty = true;
      this.quietUntil = now + SETTLE_MS;
    }
    w.start = now; w.sum = 0; w.work = 0; w.count = 0;
  }

  update(dt, now) {
    const L = this.L, st = this.st;
    if (!L) return;
    // At the gate nothing moves: the ground and the horses wait for the bell.
    const want = st.phase === 'pre' ? 0 : st.phase === 'post' ? 0.12 : st.gallop ? 1 : 0.4;
    const rate = st.phase === 'post' ? 0.9 : 2.2;
    this.speed += (want - this.speed) * (1 - Math.exp(-dt * rate));
    this.ground += L.groundSpeed * this.speed * dt;
    // Spots from the % changes; a pass waits until the board shows it, so both agree.
    const held = this.n > 0 && st.order?.length === this.n;
    let tg = this.n ? noseTargets(st.values, st.b, L) : [];
    if (held) tg = holdToBoard(tg, st.order);
    const before = this.x.slice();
    // A short ease only smooths jumps (a price that comes back); the values are eased already.
    // A horse never skates faster than MAX_RUN pack spans a second.
    const cap = L.packSpan * MAX_RUN * dt;
    for (let i = 0; i < this.n; i++) {
      const prev = before[i];
      if (prev === null || prev === undefined) { this.x[i] = tg[i]; continue; }
      const step = (tg[i] - prev) * (1 - Math.exp(-dt * 12));
      this.x[i] = prev + Math.max(-cap, Math.min(cap, step));
    }
    // The ease must not undo the hold just after the board changes: the drawn order is the board's too.
    if (held) this.x = holdToBoard(this.x, st.order);
    for (let i = 0; i < this.n; i++) {
      const prev = before[i];
      const gain = prev === null || prev === undefined ? 0 : (this.x[i] - prev) / Math.max(dt, 1e-3);
      // The stride follows the ground speed and the horse's own run over it; at the gate it stops.
      const animRate = this.speed < 0.02 ? 0 : (0.35 + 0.65 * this.speed) * (1 + Math.max(-0.2, Math.min(0.25, gain / 400)));
      this.anim[i] = (this.anim[i] + (dt / GALLOP_S) * animRate) % 1;
    }
    if (this.speed > 0.15 && !this.lite) this.kickDust(dt);
    for (const p of this.parts) { p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 900 * dt; }
    this.parts = this.parts.filter((p) => p.life < p.max);
    const lead = this.indexOf(st.leader);
    if (lead >= 0 && st.phase === 'run' && this.speed > 0.5 && !this.lite && Math.random() < 30 * dt) {
      const s = L.laneS[lead];
      this.streaks.push({ x: this.x[lead] - 120 * s - Math.random() * 120 * s, y: L.laneY[lead] - (40 + Math.random() * 150) * s, len: (60 + Math.random() * 120) * s, life: 0, max: 0.28 });
    }
    for (const k of this.streaks) { k.life += dt; k.x -= L.groundSpeed * 1.4 * dt; }
    this.streaks = this.streaks.filter((k) => k.life < k.max && !this.lite);
    this.flash = Math.max(0, this.flash - dt * 2.2);
  }

  kickDust(dt) {
    const L = this.L, st = this.st;
    for (let i = 0; i < this.n; i++) {
      if (st.values[i] === null || st.values[i] === undefined) continue;
      const s = L.laneS[i];
      let k = 26 * this.speed * dt;
      while (k > 0 && Math.random() <= k) {
        k -= 1;
        const hind = Math.random() < 0.6;
        this.parts.push({
          x: this.x[i] - (hind ? 250 : 80) * s + (Math.random() - 0.5) * 30 * s,
          y: L.laneY[i] - 2 * s,
          vx: -L.groundSpeed * this.speed * (0.25 + Math.random() * 0.5),
          vy: -(40 + Math.random() * 120) * s * 2.2,
          life: 0,
          max: 0.35 + Math.random() * 0.35,
          r: (1.2 + Math.random() * 2.6) * s * 2.2,
          c: Math.random() < 0.55 ? '#3c6a2b' : Math.random() < 0.6 ? '#6b4b2a' : '#8fbf6a',
        });
      }
    }
  }

  indexOf(lane) {
    return lane === null || lane === undefined ? -1 : this.runners.findIndex((r) => r.lane === lane);
  }

  // The last stretch and after the post: the top three's pins always show, and the leader is drawn on top.
  get late() { return this.st.phase === 'post' || (this.st.phase === 'run' && this.st.b >= 0.9); }

  // Back lane to front, then the leader in the last stretch, then the visitor's pick.
  drawOrder(lead) {
    const you = this.indexOf(this.st.marks?.you);
    const top = this.late && lead >= 0 && lead !== you ? lead : -1;
    const out = [];
    for (let i = 0; i < this.n; i++) if (i !== you && i !== top) out.push(i);
    if (top >= 0) out.push(top);
    if (you >= 0) out.push(you);
    return out;
  }

  // The sprite frame horse i shows: the gallop, or one held frame while it waits at the gate.
  frameOf(i) {
    if (this.st.phase === 'pre' && this.speed < 0.05) return GATE_FRAME;
    return Math.floor(this.anim[i] * FRAMES) % FRAMES;
  }

  // A grey copy of an image, for a horse with no price: opaque, so the rail does not show through.
  grey(img) {
    this.greys = this.greys || new WeakMap();
    let c = this.greys.get(img);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = 'saturation';
    g.fillStyle = '#808080'; g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(200,205,210,0.28)'; g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(img, 0, 0);
    this.greys.set(img, c);
    return c;
  }

  draw(now) {
    const g = this.g, L = this.L, W = this.w, H = this.h, st = this.st;
    if (!L) return;
    this.now = now;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    const G = this.ground;

    if (this.lite) {
      // The background stands still: drawn once, then copied.
      if (this.bgDirty || !this.bg) this.makeBackground();
      g.drawImage(this.bg, 0, 0, W, L.trackTop + 4);
    } else {
      this.drawBackground(g, G, now);
    }

    this.drawRail(L.trackTop + 3, L.railBack, 0.94);
    const poleGap = this.phone ? 520 : 900;
    for (let x = -((G * 0.94) % poleGap) + poleGap * 0.6; x < W + 20; x += poleGap) this.drawPole(x, L.trackTop + 3, this.phone ? 30 : 52);

    // turf
    g.save();
    g.beginPath(); g.rect(0, L.trackTop + 2, W, L.trackBot - L.trackTop); g.clip();
    g.translate(-(G % this.stripeP), 0);
    g.fillStyle = this.stripe; g.fillRect(0, L.trackTop, W + this.stripeP, L.trackBot - L.trackTop + 4);
    g.restore();
    g.fillStyle = this.paint.depth; g.fillRect(0, L.trackTop + 2, W, L.trackBot - L.trackTop);
    if (!this.lite) this.drawCloudShadows(G, now);
    g.fillStyle = 'rgba(20,50,15,0.25)'; g.fillRect(0, L.trackTop + 2, W, this.phone ? 3 : 5);
    // lane guides
    if (this.n > 1) {
      g.strokeStyle = 'rgba(235,250,220,0.10)'; g.lineWidth = 1;
      g.setLineDash(this.phone ? [10, 14] : [18, 24]); g.lineDashOffset = G;
      g.beginPath();
      for (let i = 0; i < this.n - 1; i++) { const y = Math.round((L.laneY[i] + L.laneY[i + 1]) / 2) + 0.5; g.moveTo(0, y); g.lineTo(W, y); }
      g.stroke(); g.setLineDash([]);
    }

    // start line and finish band
    const fx = this.finishX();
    const showFinish = fx !== null && fx > -40 && fx < W + 60;
    if (showFinish) {
      const q = this.phone ? 5 : 8;
      const top = L.trackTop + 2, hgt = L.trackBot - L.trackTop;
      g.fillStyle = 'rgba(255,255,255,0.95)'; g.fillRect(fx - q, top, q * 2, hgt);
      g.fillStyle = 'rgba(20,20,20,0.9)';
      for (let yy = 0, r = 0; yy < hgt; yy += q, r++) g.fillRect(fx - q + (r % 2) * q, top + yy, q, Math.min(q, hgt - yy));
      g.fillStyle = 'rgba(0,0,0,0.14)'; g.fillRect(fx + q, top, 3, hgt);
      this.drawFlag(fx, L.trackTop + 4, this.phone ? 0.2 : 0.36);
      // The front flag goes under the horses, so it never pokes into the pack.
      this.drawFlag(fx + (this.phone ? 6 : 10), L.trackBot + (this.phone ? 6 : 10), this.phone ? 0.24 : 0.42);
    }
    const sx = this.startLineX();
    if (this.n && sx !== null && sx > -20 && sx < W + 20) {
      g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(sx - 2, L.trackTop + 2, 4, L.trackBot - L.trackTop);
    }

    // Ground effects, speed lines and dust first, then the horses from the back lane to the
    // front. Your pick, and the leader in the last stretch, go on top so they are never hidden.
    const lead = st.phase === 'pre' ? -1 : this.indexOf(st.leader);
    for (let i = 0; i < this.n; i++) this.drawGround(i, i === lead);
    g.lineCap = 'round';
    for (const k of this.streaks) {
      const a = Math.sin((k.life / k.max) * Math.PI) * 0.6;
      g.strokeStyle = `rgba(255,255,255,${a.toFixed(3)})`; g.lineWidth = this.phone ? 1.2 : 2;
      g.beginPath(); g.moveTo(k.x, k.y); g.lineTo(k.x - k.len, k.y); g.stroke();
    }
    for (const p of this.parts) {
      g.globalAlpha = (1 - p.life / p.max) * 0.55; g.fillStyle = p.c;
      g.beginPath(); g.arc(p.x, p.y, p.r * 0.6, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    for (const i of this.drawOrder(lead)) this.drawHorse(i);
    this.drawPins(lead);

    // front rail and foreground: grass from the turf's edge down, then the rail on it
    g.fillStyle = '#3f7a2f'; g.fillRect(0, L.trackBot + 2, W, H - L.trackBot - 2);
    this.drawRail(L.trackBot + (this.phone ? 7 : 12), L.railFront, 1.06);
    g.fillStyle = '#3f7a2f'; g.fillRect(0, L.trackBot + (this.phone ? 7 : 12), W, H);
    g.fillStyle = this.paint.fg; g.fillRect(0, L.trackBot, W, H - L.trackBot);

    if (this.flash > 0 && !this.reduced) { g.fillStyle = `rgba(255,255,255,${(this.flash * 0.8).toFixed(3)})`; g.fillRect(0, 0, W, H); }
    g.fillStyle = this.paint.vig; g.fillRect(0, 0, W, H);
  }

  // Sky, clouds, hills, trees and stands. G is the ground scroll; each layer moves at its own rate.
  drawBackground(g, G, now) {
    const L = this.L, W = this.w;
    g.fillStyle = this.paint.sky; g.fillRect(0, 0, W, L.trackTop + 2);
    g.fillStyle = this.paint.sun; g.fillRect(0, 0, W, L.trackTop);
    const cs = L.cloud;
    const cloudY = [0.05, 0.13, 0.02, 0.1, 0.17];
    g.globalAlpha = 0.92;
    CLOUDS.forEach((name, k) => {
      const im = this.img[name];
      if (!im) return;
      const span = W + im.width * cs + 200;
      const x = ((k * 397 - G * 0.03 - now * 0.006 * (1 + k * 0.2)) % span + span) % span - im.width * cs;
      g.drawImage(im, x, L.standBase * cloudY[k] + (this.phone ? 0 : 6), im.width * cs, im.height * cs);
    });
    g.globalAlpha = 1;
    const hillTop = L.standBase - (this.phone ? 70 : 140);
    g.fillStyle = '#9cc7b8';
    g.beginPath(); g.moveTo(0, L.standBase);
    for (let x = 0; x <= W + 20; x += 20) {
      const wx = x + G * 0.06;
      g.lineTo(x, hillTop + 18 + Math.sin(wx / 210) * 12 + Math.sin(wx / 83) * 5);
    }
    g.lineTo(W, L.standBase); g.closePath(); g.fill();
    const tr = this.img.trees;
    const ts = L.standScale * 0.95;
    const ty = L.standBase - (tr ? tr.height * ts : 0) - (this.phone ? 6 : 14);
    if (tr) {
      const tw = tr.width * ts, th = tr.height * ts;
      for (let x = -((G * 0.18) % tw); x < W; x += tw) g.drawImage(tr, x, ty, tw + 1, th);
    }
    const hz = g.createLinearGradient(0, ty, 0, L.standBase);
    hz.addColorStop(0, 'rgba(200,228,240,0.35)'); hz.addColorStop(1, 'rgba(200,228,240,0.05)');
    g.fillStyle = hz; g.fillRect(0, ty, W, L.standBase - ty);
    const sd = this.img.stands;
    if (sd) {
      const ss = L.standScale;
      const sw = sd.width * ss, sh = sd.height * ss;
      const sy = L.standBase - 384 * ss; // the strip's ground line is at y 384 of 420
      for (let x = -((G * 0.34) % sw); x < W; x += sw) g.drawImage(sd, x, sy, sw + 1, sh);
    }
    g.fillStyle = '#5f9d48'; g.fillRect(0, L.standBase - 1, W, L.trackTop - L.standBase + 4);
  }

  makeBackground() {
    const L = this.L;
    const c = this.bg || document.createElement('canvas');
    c.width = Math.round(this.w * this.dpr);
    c.height = Math.round((L.trackTop + 4) * this.dpr);
    const g = c.getContext('2d');
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    this.drawBackground(g, 0, 0);
    this.bg = c;
    this.bgDirty = false;
  }

  drawCloudShadows(G, now) {
    const g = this.g, L = this.L, W = this.w;
    for (let k = 0; k < 3; k++) {
      const span = W * 1.6;
      const cx = ((k * 0.55 * span - G * 0.55 - now * 0.012) % span + span) % span - W * 0.3;
      const cy = L.trackTop + (L.trackBot - L.trackTop) * (0.3 + 0.25 * k);
      const rx = W * (0.22 + 0.06 * k), ry = (L.trackBot - L.trackTop) * 0.3;
      const cg = g.createRadialGradient(cx, cy, 0, cx, cy, rx);
      cg.addColorStop(0, 'rgba(10,40,20,0.16)'); cg.addColorStop(1, 'rgba(10,40,20,0)');
      g.save(); g.translate(cx, cy); g.scale(1, ry / rx); g.translate(-cx, -cy);
      g.fillStyle = cg; g.beginPath(); g.arc(cx, cy, rx, 0, Math.PI * 2); g.fill(); g.restore();
    }
  }

  // The finish band reaches the leader's nose exactly when progress hits 1 (view.js).
  finishX() {
    const st = this.st, L = this.L;
    if (st.phase === 'post') return this.groundAtFinish === null ? null : leaderX(1, L) - (this.ground - this.groundAtFinish);
    if (st.phase !== 'run' || !(st.rate > 0)) return null;
    return finishLineX(st.b, L, (L.groundSpeed * this.speed) / st.rate);
  }

  startLineX() {
    const L = this.L;
    if (this.st.phase === 'pre') return L.startX + 4;
    if (this.groundAtStart === null) return null;
    return L.startX + 4 - (this.ground - this.groundAtStart);
  }

  drawRail(baseY, s, par) {
    const im = this.img.rail;
    if (!im) {
      this.g.fillStyle = 'rgba(255,255,255,0.85)';
      this.g.fillRect(0, baseY - 30 * s, this.w, 4);
      return;
    }
    const w = im.width * s, h = im.height * s;
    const y = baseY - 96 * s;
    for (let x = -((this.ground * par) % w); x < this.w; x += w) this.g.drawImage(im, x, y, w + 1, h);
  }

  drawPole(x, baseY, h) {
    const g = this.g;
    const w = this.phone ? 3 : 4;
    for (let k = 0; k < 6; k++) { g.fillStyle = k % 2 ? '#ffffff' : '#d62828'; g.fillRect(x, baseY - h + (k * h) / 6, w, h / 6 + 0.5); }
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + w, baseY - h, 1, h);
  }

  drawFlag(x, baseY, s) {
    const im = this.img.flag;
    if (!im) return;
    // The pole sits at about 30% of the image width, its foot at 93% of the height.
    this.g.drawImage(im, x - im.width * s * 0.3, baseY - im.height * s * 0.93, im.width * s, im.height * s);
  }

  // How a horse is drawn: its sheet, else its portrait, else a plain cloth.
  kindOf(i) {
    const s = this.sheets.get(this.runners[i].lane);
    if (s?.img) return 'sheet';
    if (s?.portrait) return 'portrait';
    return 'cloth';
  }

  // A runner with no price is drawn grey, with a NO PRICE tag by its pin.
  faded(i) {
    const v = this.st.values[i];
    return v === null || v === undefined;
  }

  // The leader's glow and the shared cast shadow, under every horse before any horse is drawn.
  drawGround(i, isLeader) {
    const g = this.g, L = this.L;
    const nx = this.x[i];
    if (nx === null || nx === undefined) return;
    const s = L.laneS[i];
    const y = L.laneY[i];
    if (isLeader) {
      const gl = g.createRadialGradient(nx - 170 * s, y - 4 * s, 4, nx - 170 * s, y - 4 * s, 190 * s);
      gl.addColorStop(0, 'rgba(255,226,120,0.45)'); gl.addColorStop(1, 'rgba(255,226,120,0)');
      g.fillStyle = gl; g.beginPath(); g.ellipse(nx - 170 * s, y - 2 * s, 200 * s, 34 * s, 0, 0, Math.PI * 2); g.fill();
    }
    if (this.shadow && this.kindOf(i) === 'sheet') {
      const f = this.frameOf(i);
      g.drawImage(this.shadow, f * FRAME_W, 0, FRAME_W, FRAME_H, nx - NOSE_X * s, y - FEET_Y * s, FRAME_W * s, FRAME_H * s);
    }
  }

  drawHorse(i) {
    const g = this.g, L = this.L;
    const nx = this.x[i];
    if (nx === null || nx === undefined) return;
    const s = L.laneS[i];
    const y = L.laneY[i];
    const lane = this.runners[i].lane;
    const sheet = this.sheets.get(lane);
    const grey = this.faded(i);
    const kind = this.kindOf(i);
    if (kind === 'sheet') {
      const f = this.frameOf(i);
      // At the gate a horse breathes: a bob of under a pixel.
      const bob = this.st.phase === 'pre' && this.speed < 0.05 ? Math.sin((this.now || 0) / 420 + i * 1.7) * 0.8 : 0;
      g.drawImage(grey ? this.grey(sheet.img) : sheet.img, f * FRAME_W, 0, FRAME_W, FRAME_H, nx - NOSE_X * s, y - FEET_Y * s + bob, FRAME_W * s, FRAME_H * s);
    } else if (kind === 'portrait') {
      // Slides along with a small bob in step with the gallop clock.
      const bob = Math.abs(Math.sin(this.anim[i] * Math.PI * 2)) * 4 * s * this.speed;
      g.drawImage(grey ? this.grey(sheet.portrait) : sheet.portrait, nx - PORTRAIT.nose * s, y - PORTRAIT.feet * s - bob, PORTRAIT.w * s, PORTRAIT.h * s);
    } else {
      const k = clothOf(lane);
      const w = 120 * s, h = 90 * s;
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.beginPath(); g.ellipse(nx - w / 2, y - 2 * s, w * 0.6, 10 * s, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = CLOTH[k];
      this.rr(nx - w, y - 40 * s - h, w, h, 10 * s); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 2; g.stroke();
      g.fillStyle = CLOTH_TEXT[k];
      g.font = `900 ${Math.round(h * 0.8)}px ${PIN_FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(lane), nx - w / 2, y - 40 * s - h / 2 + 2);
    }
  }

  // Head and saddle cloth of horse i, in CSS px.
  anchors(i) {
    const L = this.L, s = L.laneS[i], nx = this.x[i], y = L.laneY[i];
    if (this.kindOf(i) === 'portrait') {
      const c = PORTRAIT.cloth;
      return {
        hx: nx - (PORTRAIT.nose - PORTRAIT.headX) * s, hy: y - (PORTRAIT.feet - PORTRAIT.headY) * s,
        cloth: { x: nx - (PORTRAIT.nose - c.x) * s, y: y - (PORTRAIT.feet - c.y) * s, w: c.w * s, h: c.h * s },
      };
    }
    if (this.kindOf(i) === 'cloth') {
      const w = 120 * s, h = 90 * s;
      return { hx: nx - w / 2, hy: y - 40 * s - h, cloth: { x: nx - w, y: y - 40 * s - h, w, h } };
    }
    return {
      hx: nx - (NOSE_X - HEAD_X) * s, hy: y - (FEET_Y - HEAD_Y) * s,
      cloth: { x: nx - (NOSE_X - CLOTH_BOX.x) * s, y: y - (FEET_Y - CLOTH_BOX.y) * s, w: CLOTH_BOX.w * s, h: CLOTH_BOX.h * s },
    };
  }

  // Number pins over the horses, with YOU, the Monkey's badge and NO PRICE beside them. view.js
  // decides which pins show and how far each one lifts; a stem ties each pin to its own horse.
  // While the horses stand in one column (the gate), each pin goes in front of its horse's nose
  // if all fit. A pin keeps its shown or hidden state for PIN_HOLD_MS, and in the last stretch
  // the top three's pins always show.
  drawPins(leadIndex) {
    const g = this.g, L = this.L, st = this.st;
    this.pins = [];
    let sky = L.trackTop;
    if (!this.pinsReady || !this.n) { this.skyline = sky; return; }
    const marks = st.marks || {};
    const ph = L.pin, pw = L.pin, gap = 3;
    g.font = `900 ${L.pinFont - 2}px ${PIN_FONT}`;
    const yw = g.measureText('YOU').width + (this.phone ? 8 : 12);
    const nw = g.measureText('NO PRICE').width + (this.phone ? 8 : 12);
    const boxes = [], cloths = [], extra = [];
    for (let i = 0; i < this.n; i++) {
      const nx = this.x[i];
      if (nx === null || nx === undefined) continue;
      const lane = this.runners[i].lane;
      const a = this.anchors(i);
      cloths.push({ lane, ...a.cloth });
      sky = Math.min(sky, a.hy);
      const mw = (marks.monkey === lane ? ph + gap : 0) + (marks.you === lane ? yw + gap : 0) + (this.faded(i) ? nw + gap : 0);
      const left = a.hx + pw / 2 + mw > this.w - 4;
      const x = left ? a.hx - pw / 2 - mw : a.hx - pw / 2;
      boxes.push({ lane, x, y: a.hy - L.stem - ph, w: pw + mw, h: ph });
      extra.push({ i, lane, a, left, mw });
    }
    const leader = leadIndex >= 0 ? this.runners[leadIndex].lane : null;
    const xs = extra.map((e) => this.x[e.i]);
    let beside = null;
    if (xs.length && Math.max(...xs) - Math.min(...xs) < pw) {
      const sgap = this.phone ? 5 : 8;
      beside = extra.map((e) => {
        const nx = this.x[e.i];
        const cy = e.a.hy + (L.laneY[e.i] - e.a.hy) * 0.3;
        return { lane: e.lane, x: nx + sgap, y: Math.round(cy - ph / 2), w: pw + e.mw, h: ph, nose: nx };
      });
      if (!pinsFitBeside(beside, cloths, { leader, crownH: L.crown, width: this.w - 4 })) beside = null;
    }
    const now = this.now || 0;
    const held = this.pinState || (this.pinState = new Map());
    const keep = [], hide = [];
    if (this.late && st.order) for (const i of st.order.slice(0, 3)) keep.push(this.runners[i].lane);
    for (const e of extra) {
      const was = held.get(e.lane);
      if (was && now - was.since < PIN_HOLD_MS) (was.show ? keep : hide).push(e.lane);
    }
    const pins = beside
      ? beside.map((p) => ({ ...p, show: true, lift: 0 }))
      : declutterPins(boxes, cloths, { you: marks.you, monkey: marks.monkey, leader, keep, hide, crownH: L.crown, maxLift: ph }).pins;
    for (const p of pins) {
      const was = held.get(p.lane);
      if (!was || was.show !== p.show) held.set(p.lane, { show: p.show, since: now });
    }
    let crown = null;
    pins.forEach((p, k) => {
      const e = extra[k];
      const out = { lane: p.lane, x: p.x, y: p.y, w: p.w, h: p.h, show: p.show, lift: p.lift };
      this.pins.push(out);
      if (!p.show) return;
      sky = Math.min(sky, p.y - (p.lane === leader ? L.crown : 0));
      const left = !beside && e.left;
      const px = left ? p.x + e.mw : p.x;
      const cx = px + pw / 2;
      if (p.lane === leader) crown = { x: cx, y: p.y };
      // stem to the horse: down to the jockey's head, or back to the nose at the gate
      const stem = beside ? [p.nose - 2, p.y + ph / 2, px, p.y + ph / 2] : [cx, p.y + ph, cx, e.a.hy - 1];
      g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 4; g.lineCap = 'round';
      g.beginPath(); g.moveTo(stem[0], stem[1]); g.lineTo(stem[2], stem[3]); g.stroke();
      g.strokeStyle = '#ffffff'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(stem[0], stem[1]); g.lineTo(stem[2], stem[3]); g.stroke();
      const k2 = clothOf(p.lane);
      g.fillStyle = 'rgba(0,0,0,0.35)'; this.rr(px + 1, p.y + 2, pw, ph, 5); g.fill();
      g.fillStyle = '#ffffff'; this.rr(px - 1.5, p.y - 1.5, pw + 3, ph + 3, 6); g.fill();
      g.fillStyle = CLOTH[k2]; this.rr(px, p.y, pw, ph, 4.5); g.fill();
      g.fillStyle = CLOTH_TEXT[k2];
      g.font = `900 ${L.pinFont}px ${PIN_FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(p.lane), cx, p.y + ph / 2 + 1);
      let mx = left ? p.x : px + pw + gap;
      if (marks.monkey === p.lane) {
        if (this.monkeyBadge) g.drawImage(this.monkeyBadge, mx, p.y, ph, ph);
        else { g.fillStyle = '#7a4a22'; g.beginPath(); g.arc(mx + ph / 2, p.y + ph / 2, ph / 2, 0, Math.PI * 2); g.fill(); }
        mx += ph + gap;
      }
      if (marks.you === p.lane) {
        g.fillStyle = '#1b1300'; this.rr(mx - 1.5, p.y - 1.5, yw + 3, ph + 3, 6); g.fill();
        g.fillStyle = '#ffc928'; this.rr(mx, p.y, yw, ph, 5); g.fill();
        g.fillStyle = '#1b1300';
        g.font = `900 ${L.pinFont - 2}px ${PIN_FONT}`;
        g.fillText('YOU', mx + yw / 2, p.y + ph / 2 + 1);
        mx += yw + gap;
      }
      if (this.faded(e.i)) {
        g.fillStyle = 'rgba(20,28,24,0.85)'; this.rr(mx, p.y, nw, ph, 5); g.fill();
        g.fillStyle = '#e6ece8';
        g.font = `900 ${L.pinFont - 2}px ${PIN_FONT}`;
        g.fillText('NO PRICE', mx + nw / 2, p.y + ph / 2 + 1);
      }
    });
    if (crown) this.drawCrown(crown.x, crown.y - 3);
    this.skyline = sky;
  }

  drawCrown(c, base) {
    const g = this.g, w = this.L.crown;
    const cy = base - w * 0.35;
    g.fillStyle = '#ffd34d';
    g.beginPath();
    g.moveTo(c - w / 2, cy + w * 0.35); g.lineTo(c - w / 2, cy - w * 0.2); g.lineTo(c - w / 4, cy + w * 0.05);
    g.lineTo(c, cy - w * 0.35); g.lineTo(c + w / 4, cy + w * 0.05); g.lineTo(c + w / 2, cy - w * 0.2); g.lineTo(c + w / 2, cy + w * 0.35);
    g.closePath(); g.fill();
    g.strokeStyle = '#7a5200'; g.lineWidth = 1; g.stroke();
  }

  rr(x, y, w, h, r) {
    const g = this.g;
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  // Where a banner can go without covering the pack: the centre of the free part of the stage
  // and the lowest y its bottom may reach, in CSS px.
  bannerSpot() {
    const left = this.phone ? 0 : this.leftInset;
    return { cx: (left + this.w) / 2, bottom: Math.round(this.skyline - 8) };
  }
}

