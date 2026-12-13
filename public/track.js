// The race on screen: the stage (a canvas, stage.js) and the board (HTML), both driven by the
// rules in view.js. app.js gives it the field, the marks, the % values and a progress function.
import * as f from './format.js';
import { Stage, CLOTH, CLOTH_TEXT } from './stage.js';
import { boardOrder, prebellPlaces, allLevel, boardLeader } from './view.js';

export { CLOTH, CLOTH_TEXT };

const EASE_MS = 280;        // shown values ease towards their targets, then land on them exactly
const BOARD_MS = 100;       // board, strip and live line refresh
const SLIDE_MS = 200;       // a board row's slide to its new place (style.css)
const MOMENT_MS = 1500;     // "Photo finish" and "Your horse leads!"
const LEAD_GAP_MS = 12000;  // "Your horse leads!" at most this often
const SAY_GAP_MS = 5000;    // the hidden live line changes at most this often, unless a banner shows

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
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

const TAGS = { you: ['tag tag-you', 'You'], monkey: ['tag tag-monkey', 'Monkey'], form: ['tag tag-form', 'Form'] };

// Track keeps the interface app.js has always used: setField, setMarks, setTargets, snap,
// setGallop and progressFn. It builds the stage, the progress strip and the board inside root,
// unless board or strip elements are passed in.
// Also: setNote(text) puts a short note in the board head, moment(text) shows a banner over
// the stage, and snapshot() returns what the board shows now.
export class Track {
  constructor(root, { board = null, strip = null } = {}) {
    this.root = root;
    root.classList.add('track');
    // Browser checks read the stage and the board order from here.
    root.track = this;

    this.wrap = el('div', 'stage-wrap');
    this.canvas = el('canvas', 'stage');
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Race track. The horses stand in the order of their price change since the bell, the same order as the board.');
    this.note = el('p', 'stage-note', 'Loading the horses');
    this.note.hidden = true;
    this.banner = el('div', 'moment');
    this.banner.hidden = true;
    this.banner.setAttribute('aria-hidden', 'true');
    this.wrap.append(this.canvas, this.note, this.banner);

    this.strip = strip || el('div', 'strip');
    this.strip.setAttribute('aria-hidden', 'true');
    this.stripFill = el('div', 'strip-fill');
    this.stripDots = el('div', 'strip-dots');
    const stripTrack = el('div', 'strip-track');
    stripTrack.append(this.stripFill, this.stripDots);
    this.strip.replaceChildren(el('span', 'strip-start', 'Start'), stripTrack, el('span', 'strip-flag'));

    this.board = board || el('div', 'board');
    const head = el('div', 'board-head');
    this.boardNote = el('span', 'board-note');
    this.boardNote.hidden = true;
    head.append(el('span', null, 'Place'), this.boardNote, el('span', null, 'Price change since the bell'));
    this.tower = el('ol', 'tower');
    // The place labels stay put in their slots while the rows slide under them, so a label
    // never shows out of order mid-slide.
    this.slots = el('ol', 'slots');
    this.slots.setAttribute('aria-hidden', 'true');
    const box = el('div', 'tower-box');
    box.append(this.tower, this.slots);
    this.board.replaceChildren(head, box);

    // Visually hidden; screen readers hear who leads and where the visitor's pick is.
    this.say = el('p', 'sr-only');
    this.say.setAttribute('aria-live', 'polite');

    root.append(this.wrap);
    if (!strip) root.append(this.strip);
    if (!board) root.append(this.board);
    root.append(this.say);

    this.stage = new Stage(this.canvas);
    this.stage.onChange = () => this.showLoading();

    this.runners = [];
    this.disp = [];
    this.target = [];
    this.rows = [];
    this.dots = [];
    this.marks = { favourite: null, monkey: null, you: null };
    this.gallop = false;
    this.progressFn = () => 0;
    this.reset();

    this.last = performance.now();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
    const ro = new ResizeObserver(() => this.measure());
    ro.observe(this.wrap);
    ro.observe(this.board);
  }

  reset() {
    this.phase = null;
    this.b = 0;
    this.prevB = null;
    this.rate = 0;
    this.boardState = null;
    this.lastCommit = null;
    this.lastBoard = -Infinity;
    this.leaderLane = null;
    this.youLed = false;
    this.lastLead = -Infinity;
    this.sayText = null;
    this.sayAt = -Infinity;
    this.hideMoment();
  }

  setField(runners) {
    this.runners = runners;
    this.disp = runners.map(() => 0);
    this.target = runners.map(() => 0);
    this.reset();
    this.stage.setRunners(runners);
    this.buildBoard();
    this.root.classList.toggle('no-race', !runners.length);
    this.say.textContent = '';
    this.measure();
    this.showLoading();
  }

  buildBoard() {
    this.tower.style.setProperty('--n', this.runners.length);
    // A new field replaces the old rows; they would otherwise stay under the new ones.
    this.tower.replaceChildren();
    this.slotEls = this.runners.map((_, k) => {
      const s = el('li', 'slot', '–');
      s.style.setProperty('--k', k);
      return { el: s, label: '–', cls: '' };
    });
    this.slots.replaceChildren(...this.slotEls.map((x) => x.el));
    this.rows = this.runners.map((r, i) => {
      const row = el('li', 'row');
      row.style.setProperty('--cloth', CLOTH[(r.lane - 1) % 8]);
      row.style.setProperty('--cloth-text', CLOTH_TEXT[(r.lane - 1) % 8]);
      row.style.setProperty('--k', i);
      // The place shows in the slot column over the row (see slots), and here for screen readers.
      const pos = el('span', 'pos');
      const name = el('span', 'r-name');
      name.append(el('span', 'r-sym', r.symbol), el('span', 'r-tag', f.tag(r.mint)));
      const marks = el('span', 'r-marks');
      const pct = el('span', 'r-pct', f.pct(0));
      row.append(pos, clothBadge(r.lane), avatar(r), name, marks, pct);
      this.tower.append(row);
      return { row, pos, marks, pct, k: i, label: '', text: f.pct(0), cls: '', risingUntil: 0 };
    });
    this.dots = this.runners.map((r) => {
      const d = el('i');
      d.style.setProperty('--c', CLOTH[(r.lane - 1) % 8]);
      return d;
    });
    this.stripDots.replaceChildren(...this.dots);
    this.paintMarks();
  }

  // marks: { favourite, monkey, you } lanes
  setMarks({ favourite = null, monkey = null, you = null } = {}) {
    const m = this.marks;
    if (m.favourite === favourite && m.monkey === monkey && m.you === you) return;
    this.marks = { favourite, monkey, you };
    this.paintMarks();
  }

  paintMarks() {
    const { favourite, monkey, you } = this.marks;
    this.runners.forEach((r, i) => {
      const R = this.rows[i];
      if (!R) return;
      const tags = [];
      if (r.lane === you) tags.push('you');
      if (r.lane === monkey) tags.push('monkey');
      if (r.lane === favourite) tags.push('form');
      R.marks.replaceChildren(...tags.map((t) => el('span', TAGS[t][0], TAGS[t][1])));
      R.row.classList.toggle('you', r.lane === you);
      this.dots[i]?.classList.toggle('you', r.lane === you);
    });
  }

  setTargets(values) {
    this.target = values.map((v) => (Number.isFinite(v) ? v : null));
  }

  snap() {
    this.disp = this.target.slice();
    this.stage.snap();
  }

  setGallop(on) {
    this.gallop = !!on;
  }

  // A short note in the board head, such as "Live, not official". Empty hides it.
  setNote(text) {
    this.boardNote.textContent = text || '';
    this.boardNote.hidden = !text;
  }

  // What the board shows now, for the duel box, the caller and the checks: the order, the value
  // each row shows, the place labels and the lane in front (null while the top is level).
  snapshot() {
    const s = this.boardState;
    return {
      b: this.b,
      phase: this.phase,
      values: s ? s.values.slice() : this.runners.map(() => 0),
      order: s ? s.order.slice() : this.runners.map((_, i) => i),
      places: s ? s.places.slice() : this.runners.map((_, i) => i + 1),
      labels: s ? prebellPlaces(s.places, this.b, s.values) : this.runners.map(() => '–'),
      leader: this.leaderLane,
      level: !!this.level,
      committedAt: s ? s.committedAt : null,
    };
  }

  // Bring the board up to date now, as at the official result.
  flush() {
    if (!this.runners.length) return;
    const now = performance.now();
    this.lastBoard = now;
    this.updateBoard(now, true);
  }

  measure() {
    // On wide screens the board sits over the stage: keep the trailing horses clear of it.
    const sr = this.wrap.getBoundingClientRect();
    const br = this.board.getBoundingClientRect();
    const over = br.width > 0 && br.left < sr.right && br.right > sr.left && br.top < sr.bottom && br.bottom > sr.top;
    this.stage.leftInset = over ? Math.max(0, br.right - sr.left + 18) : 0;
    this.stage.resize();
    if (!this.banner.hidden) this.placeMoment();
  }

  showLoading() {
    this.note.hidden = !(this.runners.length && this.stage.loading);
  }

  // A banner over the stage, placed above the pack so it never covers a horse.
  moment(text, ms = MOMENT_MS, tone = '') {
    const b = this.banner;
    b.textContent = text;
    b.className = `moment${tone ? ` moment-${tone}` : ''}`;
    b.hidden = false;
    this.placeMoment();
    clearTimeout(this.momentTimer);
    this.momentTimer = setTimeout(() => this.hideMoment(), ms);
  }

  placeMoment() {
    const b = this.banner;
    const spot = this.stage.bannerSpot();
    b.style.left = `${Math.round(spot.cx)}px`;
    b.classList.remove('tight');
    if (spot.bottom - b.offsetHeight < 4) b.classList.add('tight');
    b.style.top = `${Math.max(4, spot.bottom - b.offsetHeight)}px`;
  }

  hideMoment() {
    clearTimeout(this.momentTimer);
    if (this.banner) this.banner.hidden = true;
  }

  loop(now) {
    const gap = now - this.last;
    this.last = now;
    const dt = Math.min(100, gap);
    const k = 1 - Math.exp(-dt / EASE_MS);
    for (let i = 0; i < this.target.length; i++) {
      const t = this.target[i];
      if (t === null) { this.disp[i] = null; continue; }
      const d = this.disp[i] ?? 0;
      // Land exactly on the target so the final figure matches the official one.
      this.disp[i] = Math.abs(t - d) < 0.01 ? t : d + (t - d) * k;
    }

    if (this.runners.length) {
      const b = Math.min(1, Math.max(0, Number(this.progressFn()) || 0));
      // Progress went back: the replay started again.
      if (this.prevB !== null && b < this.prevB - 0.02) {
        this.reset();
        this.stage.reset();
      }
      const phase = b <= 0 ? 'pre' : b >= 1 ? 'post' : 'run';
      // Progress per second, for the finish band's timing.
      if (phase === 'run' && this.prevB !== null && b > this.prevB && gap > 0 && gap < 250) {
        const r = (b - this.prevB) / (gap / 1000);
        this.rate = this.rate ? this.rate + (r - this.rate) * 0.1 : r;
      }
      const changed = phase !== this.phase;
      if (changed) this.enter(phase, b, gap);
      this.b = b;
      this.prevB = b;
      if (changed || now - this.lastBoard >= BOARD_MS) {
        this.lastBoard = now;
        this.updateBoard(now, changed);
      }
      this.stage.setState({
        b,
        values: this.disp,
        order: this.boardState?.order,
        leader: this.leaderLane,
        phase,
        gallop: this.gallop,
        rate: this.rate,
        marks: { you: this.marks.you, monkey: this.marks.monkey },
      });
    }
    this.stage.frame(now, gap);
    requestAnimationFrame(this.loop);
  }

  enter(phase, b, gap) {
    const prev = this.phase;
    this.phase = phase;
    if (phase === 'run' && (prev === 'pre' || (prev === null && b < 0.02))) this.stage.markStart();
    if (phase === 'post') {
      // Seen crossing the line: flash and banner. A page opened after the finish gets neither.
      if (prev === 'run' && gap < 1000) {
        this.stage.markFinish();
        this.moment('Photo finish', MOMENT_MS, 'photo');
      } else this.stage.placeFinish();
    }
  }

  updateBoard(now, changed) {
    const post = this.phase === 'post';
    this.boardState = boardOrder(this.boardState, this.disp, now, { final: post });
    const { order, places, rising, committedAt, values } = this.boardState;
    if (committedAt !== this.lastCommit) {
      this.lastCommit = committedAt;
      for (const i of rising) this.rows[i].risingUntil = now + SLIDE_MS + 80;
    }
    const labels = prebellPlaces(places, this.b, values);
    // No leader while every priced horse shows the same change (the first seconds of a race),
    // or while the top two rows show the same value.
    this.level = allLevel(values);
    const lead = boardLeader(this.boardState);
    this.leaderLane = this.b > 0 && lead >= 0 && !this.level ? this.runners[lead].lane : null;
    order.forEach((i, k) => {
      const R = this.rows[i];
      if (R.k !== k) { R.k = k; R.row.style.setProperty('--k', k); }
      const S = this.slotEls[k];
      const p = labels[i] === '–' ? 0 : places[i];
      const cls = `slot${p >= 1 && p <= 3 ? ` p${p}` : ''}`;
      if (S.label !== labels[i]) {
        S.label = labels[i];
        const m = labels[i].match(/^(\d+)(\D+)$/);
        if (m) S.el.replaceChildren(m[1], el('sup', null, m[2]));
        else S.el.replaceChildren(labels[i]);
      }
      if (S.cls !== cls) { S.cls = cls; S.el.className = cls; }
    });
    this.rows.forEach((R, i) => {
      const v = values[i];
      const label = labels[i] === '–' ? '' : labels[i];
      if (R.label !== label) { R.label = label; R.pos.textContent = label; }
      const text = v === null ? 'no price' : f.pct(v);
      if (R.text !== text) { R.text = text; R.pct.textContent = text; }
      const p = labels[i] === '–' ? 0 : places[i];
      const cls = [
        'row',
        this.runners[i].lane === this.marks.you ? 'you' : '',
        this.runners[i].lane === this.leaderLane ? 'lead' : '',
        p >= 1 && p <= 3 ? `p${p}` : '',
        v !== null && v > 0.05 ? 'up' : '',
        v !== null && v < -0.05 ? 'down' : '',
        v === null ? 'noprice' : '',
        now < R.risingUntil ? 'rising' : '',
      ].filter(Boolean).join(' ');
      if (R.cls !== cls) { R.cls = cls; R.row.className = cls; }
    });
    this.updateStrip();
    const moment = this.leadMoment(now);
    this.updateSay(now, places, changed || moment);
  }

  // The progress strip: b * (1 + 0.35 * rel), the app's own position rule.
  updateStrip() {
    const vals = this.disp.filter((v) => v !== null);
    const max = vals.length ? Math.max(...vals) : 0;
    const min = vals.length ? Math.min(...vals) : 0;
    const spread = Math.max(20, max - min);
    this.disp.forEach((v, i) => {
      const rel = v === null ? -1 : (v - max) / spread;
      const left = `${(Math.max(0, this.b * (1 + 0.35 * rel)) * 100).toFixed(2)}%`;
      if (this.dots[i] && this.dots[i].style.left !== left) this.dots[i].style.left = left;
    });
    this.stripFill.style.width = `${(this.b * 100).toFixed(2)}%`;
  }

  // "Your horse leads!" when the visitor's pick goes clear in 1st on the board. True when it shows.
  leadMoment(now) {
    const you = this.marks.you;
    const leads = Boolean(you) && you === this.leaderLane;
    const was = this.youLed;
    this.youLed = leads;
    if (!leads || was || this.phase !== 'run' || this.b < 0.03 || this.b > 0.97) return false;
    if (now - this.lastLead <= LEAD_GAP_MS || !this.banner.hidden) return false;
    this.lastLead = now;
    this.moment('Your horse leads!', MOMENT_MS, 'lead');
    return true;
  }

  updateSay(now, places, changed) {
    const you = this.marks.you;
    const yi = this.runners.findIndex((r) => r.lane === you);
    const yours = yi < 0 ? ''
      : this.disp[yi] === null ? ' Your pick has no price.'
      : this.b > 0 && you === this.leaderLane ? ' That is your pick.'
      : this.b > 0 && !this.level ? ` Your pick is ${f.ordinal(places[yi])}.`
      : ` Your pick is #${you}.`;
    let text;
    if (this.b <= 0) text = `At the gate.${yours}`;
    else if (this.leaderLane === null) text = `All level.${yours}`;
    else {
      const r = this.runners.find((x) => x.lane === this.leaderLane);
      const who = `#${r.lane} ${r.symbol}`;
      text = this.phase === 'post' ? `Past the post. ${who} is in front.${yours}` : `${who} leads.${yours}`;
    }
    if (text === this.sayText) return;
    if (!changed && now - this.sayAt < SAY_GAP_MS) return;
    this.sayText = text;
    this.sayAt = now;
    this.say.textContent = text;
  }
}
