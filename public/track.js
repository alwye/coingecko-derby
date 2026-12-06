// The racetrack: eight lanes, one horse each, positions from price moves.
import * as f from './format.js';

// Saddle cloth colours used in American racing, lanes 1 to 8.
export const CLOTH = ['#d62828', '#f4f4f0', '#1d4ed8', '#facc15', '#15803d', '#111111', '#f97316', '#ec4899'];
export const CLOTH_TEXT = ['#ffffff', '#111111', '#ffffff', '#111111', '#ffffff', '#facc15', '#111111', '#111111'];
const COAT = ['#6b3f24', '#8a4b2a', '#a7a29a', '#2d2724', '#c39a52', '#5b3b2c', '#7a5640', '#3a302b'];
const MANE = ['#2a1810', '#4a2414', '#6f6a63', '#121010', '#8a6a35', '#24160f', '#3b2619', '#151110'];

// Static markup; the only value interpolated is the lane number.
function horseMarkup(lane) {
  return `<svg viewBox="0 0 120 80" class="horse-svg" aria-hidden="true">
  <g class="far">
    <path class="leg l-hf" d="M33 44 L29 60 L32 75"/>
    <path class="leg l-ff" d="M70 43 L73 59 L70 75"/>
  </g>
  <path class="tail" d="M23 31 C14 31 8 38 4 49 C10 47 16 43 23 38 Z"/>
  <path class="coat" d="M30 27 C40 23 58 23 68 25 C76 21 84 13 92 9 L96 7 C101 8 108 12 113 17 C114 19 113 22 110 22 C104 21 100 19 96 19 C90 24 84 33 80 40 C76 46 68 48 60 48 C48 49 38 48 32 46 C24 44 20 38 22 32 C23 29 26 27 30 27 Z"/>
  <path class="mane" d="M68 25 C76 19 84 12 92 8 L90 14 C84 18 78 23 72 28 Z"/>
  <circle class="eye" cx="104" cy="12.5" r="1.3"/>
  <g class="near">
    <path class="leg l-hn" d="M38 45 L41 60 L37 75"/>
    <path class="leg l-fn" d="M76 41 L81 57 L84 73"/>
  </g>
  <rect class="cloth" x="41" y="27" width="21" height="15" rx="2.5"/>
  <text class="cloth-num" x="51.5" y="38.6">${Number(lane)}</text>
  <path class="breeches" d="M54 23 L62 27 L58 33"/>
  <path class="silk" d="M50 24 C50 16 58 10 67 10 C70 12 70 15 68 17 C62 19 58 22 56 26 Z"/>
  <path class="arm" d="M66 13 L80 17"/>
  <circle class="cap" cx="72" cy="7" r="4.6"/>
</svg>`;
}

export function avatar(runner, size = 'sm') {
  const wrap = document.createElement('span');
  wrap.className = `avatar avatar-${size}`;
  wrap.style.setProperty('--cloth', CLOTH[(runner.lane - 1) % 8]);
  const letter = document.createElement('span');
  letter.className = 'avatar-letter';
  letter.textContent = (runner.symbol || '?').replace(/^\$/, '').slice(0, 1).toUpperCase();
  wrap.append(letter);
  if (runner.image) {
    const img = document.createElement('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.loading = 'lazy';
    img.src = runner.image;
    img.addEventListener('error', () => img.remove());
    wrap.append(img);
  }
  return wrap;
}

export function clothBadge(lane) {
  const b = document.createElement('span');
  b.className = 'cloth-badge';
  b.textContent = String(lane);
  b.style.setProperty('--cloth', CLOTH[(lane - 1) % 8]);
  b.style.setProperty('--cloth-text', CLOTH_TEXT[(lane - 1) % 8]);
  return b;
}

function placesOf(values) {
  const order = values
    .map((v, i) => ({ v, i }))
    .sort((a, b) => (a.v === null) - (b.v === null) || (b.v ?? 0) - (a.v ?? 0) || a.i - b.i);
  const place = new Array(values.length);
  order.forEach((o, k) => { place[o.i] = k + 1; });
  return place;
}

export class Track {
  constructor(root) {
    this.root = root;
    this.lanes = [];
    this.runners = [];
    this.disp = [];
    this.target = [];
    this.progressFn = () => 0;
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
    new ResizeObserver(() => this.measure()).observe(root);
  }

  setField(runners) {
    this.runners = runners;
    this.disp = runners.map(() => 0);
    this.target = runners.map(() => 0);
    this.root.replaceChildren();
    this.lanes = runners.map((r) => {
      const lane = document.createElement('div');
      lane.className = 'lane';
      const i = (r.lane - 1) % 8;
      lane.style.setProperty('--cloth', CLOTH[i]);
      lane.style.setProperty('--cloth-text', CLOTH_TEXT[i]);
      lane.style.setProperty('--coat', COAT[i]);
      lane.style.setProperty('--mane', MANE[i]);
      lane.style.setProperty('--stride', `${0.36 + ((r.lane * 7) % 5) * 0.025}s`);

      const label = document.createElement('div');
      label.className = 'lane-label';
      const place = document.createElement('span');
      place.className = 'lane-place';
      const name = document.createElement('span');
      name.className = 'lane-name';
      const sym = document.createElement('span');
      sym.className = 'lane-sym';
      sym.textContent = r.symbol;
      const second = document.createElement('span');
      second.className = 'lane-second';
      const tg = document.createElement('span');
      tg.className = 'lane-tag';
      tg.textContent = f.tag(r.mint);
      const marks = document.createElement('span');
      marks.className = 'lane-marks';
      second.append(tg, marks);
      name.append(sym, second);
      const value = document.createElement('span');
      value.className = 'lane-pct';
      label.append(clothBadge(r.lane), avatar(r), name, value, place);

      const run = document.createElement('div');
      run.className = 'lane-run';
      const horse = document.createElement('div');
      horse.className = 'horse';
      horse.innerHTML = horseMarkup(r.lane);
      run.append(horse);
      lane.append(label, run);
      this.root.append(lane);
      return { lane, run, horse, value, place, marks };
    });
    this.measure();
  }

  measure() {
    const first = this.lanes[0];
    if (!first) return;
    this.runWidth = first.run.clientWidth;
    this.horseWidth = first.horse.clientWidth || 84;
  }

  // marks: { favourite, monkey, you } lanes, crowd: { lane: count }
  setMarks({ favourite, monkey, you }) {
    this.runners.forEach((r, i) => {
      const m = this.lanes[i].marks;
      m.replaceChildren();
      const add = (cls, text, title) => {
        const s = document.createElement('span');
        s.className = `mark ${cls}`;
        s.textContent = text;
        s.dataset.short = text[0];
        s.title = title;
        m.append(s);
      };
      if (r.lane === you) add('mark-you', 'YOU', 'Your pick');
      if (r.lane === favourite) add('mark-fav', 'FORM', 'Form favourite');
      if (r.lane === monkey) add('mark-monkey', 'MONKEY', "The Monkey's pick");
    });
  }

  setTargets(values) {
    this.target = values.map((v) => (Number.isFinite(v) ? v : null));
  }

  snap() {
    this.disp = this.target.slice();
  }

  setGallop(on) {
    this.root.classList.toggle('galloping', on);
  }

  loop(now) {
    const dt = Math.min(100, now - this.last);
    this.last = now;
    const k = 1 - Math.exp(-dt / 280);
    for (let i = 0; i < this.target.length; i++) {
      const t = this.target[i];
      if (t === null) { this.disp[i] = null; continue; }
      const d = this.disp[i] ?? 0;
      // Land exactly on the target so the final figure matches the official one.
      this.disp[i] = Math.abs(t - d) < 0.01 ? t : d + (t - d) * k;
    }
    this.draw();
    requestAnimationFrame(this.loop);
  }

  draw() {
    if (!this.lanes.length) return;
    if (!this.runWidth) this.measure();
    const b = Math.min(1, Math.max(0, this.progressFn()));
    const vals = this.disp.filter((v) => v !== null);
    const max = vals.length ? Math.max(...vals) : 0;
    const min = vals.length ? Math.min(...vals) : 0;
    const spread = Math.max(20, max - min);
    const startX = this.horseWidth;
    const finishX = this.runWidth - 18;
    const places = placesOf(this.disp);
    this.disp.forEach((v, i) => {
      const rel = v === null ? -1 : (v - max) / spread;
      const frac = b * (1 + 0.35 * rel);
      const nose = startX + frac * (finishX - startX);
      const L = this.lanes[i];
      L.horse.style.transform = `translateX(${(nose - this.horseWidth).toFixed(1)}px)`;
      L.value.textContent = v === null ? 'no price' : f.pct(v);
      L.value.classList.toggle('up', v > 0.05);
      L.value.classList.toggle('down', v < -0.05);
      L.place.textContent = b > 0 ? f.ordinal(places[i]) : '';
      L.lane.classList.toggle('fallen', v !== null && v <= -50);
    });
  }
}
