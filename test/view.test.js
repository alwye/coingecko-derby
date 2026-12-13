import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  placesOf, prebellPlaces, noseTargets, holdToBoard, leaderX, finishLineX, boardOrder, boardLeader, allLevel, declutterPins,
  pinsFitBeside, duelLine, winnerLine, finishValues, postLeader, sameTrade, activityLine, resultPcts, MIN_SPREAD, NO_PRICE_GAP, HOLD_MS, FINISH_HOLD_MS, FINISH_EASE_MS,
} from '../public/view.js';

// The races recorded on 6 and 13 Dec 2026 (docs/races).
const dir = new URL('../docs/races/', import.meta.url);
const RACES = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()
  .map((n) => JSON.parse(fs.readFileSync(new URL(n, dir), 'utf8')));
const race = (id) => structuredClone(RACES.find((r) => r.id === id));
const raceLength = (r) => r.finishAt - r.bellAt;
const officialTargets = (r) => r.runners.map((x) => r.result.pct[x.lane] ?? null);

// The app's frame interpolation (public/app.js interp) and its easing (public/track.js loop).
function interp(frames, t) {
  if (t <= frames[0][0]) return frames[0].slice(1);
  for (let i = 1; i < frames.length; i++) {
    const b = frames[i];
    if (b[0] >= t) {
      const a = frames[i - 1];
      const k = b[0] === a[0] ? 1 : (t - a[0]) / (b[0] - a[0]);
      return b.slice(1).map((v, j) => {
        const u = a[j + 1];
        if (v === null || u === null) return v;
        return u + (v - u) * k;
      });
    }
  }
  return frames[frames.length - 1].slice(1);
}
function ease(disp, target, dt) {
  const k = 1 - Math.exp(-Math.min(100, dt) / 280);
  return target.map((t, i) => {
    if (t === null) return null;
    const d = disp[i] ?? 0;
    return Math.abs(t - d) < 0.01 ? t : d + (t - d) * k;
  });
}

// Play a race at 60 frames a second: speed 4 is a replay, speed 1 a live race, where a new
// frame lands once a second. Calls fn(now, b, shown values) on each frame.
function play(r, speed, fn, mask = (v) => v) {
  const dt = 1000 / 60;
  const len = raceLength(r);
  let disp = r.runners.map(() => 0);
  for (let now = 0; now * speed <= len; now += dt) {
    const t = now * speed;
    const target = speed === 1 ? r.frames[Math.min(r.frames.length - 1, Math.floor(t / 1000))].slice(1) : interp(r.frames, t);
    disp = ease(disp, mask(target, t), dt);
    fn(now, t / len, disp);
  }
}

// Stage geometry as the arcade design lays out its canvas, at 1440 px with the board on the
// left, and at 390 px.
function stageLayout(W, H, n) {
  const phone = W < 700;
  const trackTop = Math.round(H * (phone ? 0.37 : 0.405));
  const trackBot = Math.round(H * (phone ? 0.955 : 0.935));
  const horse = phone ? Math.min(0.32, (trackBot - trackTop) / 640) : Math.min(0.62, (trackBot - trackTop) / 660);
  const pad = phone ? 12 : 20;
  const laneY = [];
  const laneS = [];
  for (let i = 0; i < n; i++) {
    const u = n === 1 ? 0.5 : i / (n - 1);
    laneY.push(Math.round(trackTop + pad + 6 + u * (trackBot - trackTop - pad * 2 - 2)));
    laneS.push(horse * (0.86 + 0.14 * u));
  }
  const leadX = phone ? W - 26 : Math.round(W * 0.885);
  const startX = phone ? Math.round(W * 0.72) : Math.round(W * 0.66);
  const minNose = phone ? 118 : Math.max(370 + (210 * horse) / 0.6, W * 0.36);
  return { phone, startX, leadX, packSpan: Math.max(80, leadX - minNose), laneY, laneS, groundSpeed: 1150 * horse };
}
const LAYOUTS = [stageLayout(1440, 620, 8), stageLayout(390, 300, 8)];

// Pins and saddle cloths, measured from the rendered frames: head 84 px behind the nose, cloth
// centre 150 px behind it and 88 px above the feet, at the sprite's scale.
function boxes(r, L, noses, { you, monkey }) {
  const pins = [];
  const cloths = [];
  r.runners.forEach((x, i) => {
    const s = L.laneS[i];
    const ph = L.phone ? 15 : 22;
    const marks = (x.lane === monkey ? ph + 3 : 0) + (x.lane === you ? (L.phone ? 26 : 38) + 3 : 0);
    const head = noses[i] - 84 * s;
    const top = L.laneY[i] - 214 * s - (L.phone ? 6 : 10);
    pins.push({ lane: x.lane, x: head - ph / 2, y: top - ph - 5, w: ph + marks + (marks ? 4 : 0), h: ph });
    cloths.push({ lane: x.lane, x: noses[i] - 150 * s - 24 * s, y: L.laneY[i] - 88 * s - 17 * s, w: 48 * s, h: 34 * s });
  });
  return { pins, cloths };
}

// A seeded random source, so failures repeat.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Values with ties (drawn from a short list) and runners with no price.
function randomField(r, n) {
  const pool = [0, 0.04, 2.5, -3, 12.52, 12.52, -96.6, 40, 76.17, -0.05];
  return Array.from({ length: n }, () => {
    const u = r();
    if (u < 0.15) return null;
    if (u < 0.5) return pool[Math.floor(r() * pool.length)];
    return (r() - 0.4) * 160;
  });
}

const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ---- places

test('placesOf: highest % first, equal values share a place, no price last', () => {
  assert.deepEqual(placesOf([5, 12, -3, null, 12]), [3, 1, 4, 5, 1]);
  // A tie below the lead, as in race 20261213-101900-6081 (lanes 1 and 7 both 0%, both 5th).
  assert.deepEqual(placesOf([0, 2.52, 1.97, -19.71, -0.69, 3, 0, 1.12]), [5, 2, 3, 8, 7, 1, 5, 4]);
  assert.deepEqual(placesOf([null, 0, null]), [2, 1, 3]);
  // Anything that is not a finite number counts as no price.
  assert.deepEqual(placesOf([undefined, NaN, 1]), [2, 3, 1]);
  assert.deepEqual(placesOf([]), []);
});

test('placesOf on the official % gives the official places of every recorded race', () => {
  for (const r of RACES) {
    const places = placesOf(officialTargets(r));
    r.runners.forEach((x, i) => assert.equal(places[i], r.result.places[x.lane], `${r.id} lane ${x.lane}`));
  }
});

test('public/track.js has no copy of placesOf of its own', () => {
  const src = fs.readFileSync(new URL('../public/track.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /function placesOf/);
});

test('places show – before the bell and for a runner with no price', () => {
  const r = race('20261206-042844-b376');
  const atBell = r.frames[0].slice(1);
  assert.deepEqual(prebellPlaces(placesOf(atBell), 0), Array(8).fill('–'));
  assert.deepEqual(prebellPlaces(placesOf(atBell), -0.2), Array(8).fill('–'));
  const mid = interp(r.frames, 90_000);
  const places = placesOf(mid);
  assert.deepEqual(prebellPlaces(places, 0.5), places.map((p) => ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][p - 1]));
  const gone = mid.map((v, i) => (i === 3 ? null : v));
  const labels = prebellPlaces(placesOf(gone), 0.5, gone);
  assert.equal(labels[3], '–');
  assert.deepEqual(labels.filter((x) => x !== '–').sort(), ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th']);
});

// ---- the track

// Track order equals placesOf: a horse placed ahead is never behind on the track, and a higher
// value is strictly ahead once the race is on.
function assertTrackOrder(values, b, L, msg) {
  const x = noseTargets(values, b, L);
  const places = placesOf(values);
  const lead = leaderX(b, L);
  for (let i = 0; i < values.length; i++) {
    assert.ok(x[i] <= lead + 1e-9 && x[i] >= lead - L.packSpan - 1e-9, `${msg}: runner ${i} outside the pack span`);
    for (let j = 0; j < values.length; j++) {
      if (places[i] < places[j]) assert.ok(x[i] >= x[j], `${msg}: place ${places[i]} behind place ${places[j]}`);
      const vi = values[i];
      const vj = values[j];
      if (b > 0 && Number.isFinite(vi) && (vj === null || vi > vj)) assert.ok(x[i] > x[j], `${msg}: ${vi} not ahead of ${vj}`);
    }
  }
  return x;
}

test('noseTargets: track order equals placesOf on every frame of every recorded race', () => {
  for (const r of RACES) {
    for (const L of LAYOUTS) {
      for (let t = 0; t <= raceLength(r); t += 250) {
        assertTrackOrder(interp(r.frames, t), t / raceLength(r), L, `${r.id} t=${t}`);
      }
    }
  }
});

test('noseTargets: random fields with ties and missing prices keep the same order', () => {
  const r = rng(20261212);
  for (let k = 0; k < 3000; k++) {
    const n = 2 + Math.floor(r() * 7);
    const values = randomField(r, n);
    const b = [0, 0.01, 0.05, 0.3, 1][k % 5];
    const L = LAYOUTS[k % 2];
    const x = assertTrackOrder(values, b, L, `case ${k} ${JSON.stringify(values)} b=${b}`);
    if (b > 0) {
      // No price: behind every priced horse, at the back of the span.
      values.forEach((v, i) => {
        if (v !== null) return;
        values.forEach((w, j) => { if (w !== null) assert.ok(x[i] < x[j], `case ${k}: no-price runner ${i} not behind ${j}`); });
      });
    } else {
      // At the gate everyone stands on the start line.
      for (const xi of x) assert.equal(xi, L.startX);
    }
  }
});

test('noseTargets: x is a straight line in the % change, scaled by a spread of at least 20 points', () => {
  const L = LAYOUTS[0];
  const cases = [
    [10, 4, -2, 0.5, 3, 3, -9, 7], // spread 19: the 20-point floor applies
    interp(race('20261206-042844-b376').frames, 180_000), // spread 142.7 points
    [1, 1, 1, null, 1, 1, 1, 1], // all level
  ];
  for (const values of cases) {
    const x = noseTargets(values, 1, L);
    const live = values.filter((v) => v !== null);
    const max = Math.max(...live);
    const spread = Math.max(MIN_SPREAD, max - Math.min(...live));
    const slope = ((1 - NO_PRICE_GAP) * L.packSpan) / spread;
    values.forEach((v, i) => {
      if (v === null) assert.equal(x[i], L.leadX - L.packSpan);
      else assert.ok(Math.abs(x[i] - (L.leadX - (max - v) * slope)) < 1e-9, `value ${v}`);
    });
  }
  // A quiet field (spread under 20) does not stretch over the whole span.
  const quiet = noseTargets([2, 1, 0], 1, L);
  assert.ok(quiet[0] - quiet[2] < L.packSpan * 0.1 * 1.0001 + 1e-9 && quiet[0] - quiet[2] > L.packSpan * 0.09);
});

test('the finish band reaches the leader\'s nose exactly when progress hits 1', () => {
  for (const r of RACES) {
    for (const L of LAYOUTS) {
      for (const speed of [4, 1]) {
        const runPx = (raceLength(r) / 1000 / speed) * L.groundSpeed;
        let last = Infinity;
        for (let t = 0; t <= raceLength(r); t += 500) {
          const b = t / raceLength(r);
          const finish = finishLineX(b, L, runPx);
          const leader = Math.max(...noseTargets(interp(r.frames, t), b, L));
          if (b < 1) assert.ok(finish > leader, `${r.id} ${speed}x: finish reached the leader at b=${b}`);
          else assert.equal(finish, leader, `${r.id} ${speed}x`);
          assert.ok(finish <= last, `${r.id} ${speed}x: the band moved back at b=${b}`);
          last = finish;
        }
      }
    }
  }
});

// ---- the board

// Shown value, to 0.1%, as the board prints it.
const shown = (v) => (v === null ? null : Number(v.toFixed(1)));
const sameValues = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const slotOf = (order) => { const k = []; order.forEach((i, n) => { k[i] = n; }); return k; };
// Down the board, no row shows more than the row above it; rows with no price are at the bottom.
function assertInOrder(st, msg) {
  st.order.forEach((i, k) => {
    if (!k) return;
    const above = st.values[st.order[k - 1]];
    const v = st.values[i];
    if (above === null) assert.equal(v, null, `${msg}: a priced row under a row with no price`);
    else if (v !== null) assert.ok(v <= above, `${msg}: ${v} under ${above}`);
  });
}

test('boardOrder: the board is never out of order, no row moves twice within 300 ms, and it is at most 300 ms behind', () => {
  for (const r of RACES) {
    for (const speed of [4, 1]) {
      let st = null;
      let moves = 0;
      const moved = r.runners.map(() => -Infinity);
      play(r, speed, (now, b, disp) => {
        const prev = st;
        st = boardOrder(st, disp, now);
        const msg = `${r.id} ${speed}x at ${Math.round(now)} ms`;
        assertInOrder(st, msg);
        // The places go with the values: a row with a higher value has a better place.
        st.order.forEach((i, k) => {
          if (k && st.values[i] !== null) {
            const above = st.order[k - 1];
            assert.ok(st.places[i] >= st.places[above], msg);
            assert.equal(st.places[i] === st.places[above], st.values[i] === st.values[above], msg);
          }
        });
        // The values are the ones shown now, unless a new order is waiting for its turn.
        const s = disp.map(shown);
        if (!sameValues(st.values, s)) assert.ok(now - st.committedAt < HOLD_MS, `${msg}: board ${now - st.committedAt} ms behind`);
        if (prev && st.order !== prev.order) {
          moves++;
          const was = slotOf(prev.order);
          const is = slotOf(st.order);
          r.runners.forEach((_, i) => {
            if (was[i] === is[i]) return;
            assert.ok(now - moved[i] >= HOLD_MS, `${msg}: runner ${i} moved again after ${now - moved[i]} ms`);
            moved[i] = now;
          });
          // The rows that went up are the ones to draw on top.
          assert.deepEqual(st.rising, st.order.filter((i) => is[i] < was[i]));
        }
        // Down the board, each horse is ahead on the track, up to the 0.1% the board shows,
        // whenever the board shows the values of now.
        if (b > 0 && sameValues(st.values, s)) {
          const L = LAYOUTS[0];
          const x = noseTargets(disp, b, L);
          const slack = (0.1 / MIN_SPREAD) * L.packSpan;
          st.order.forEach((i, k) => { if (k) assert.ok(x[st.order[k - 1]] >= x[i] - slack, `${msg}: board and track disagree`); });
        }
      });
      assert.ok(moves > 5, `${r.id} ${speed}x: only ${moves} board changes`);
    }
  }
});

test('boardOrder: equal shown values keep the old order and share a place', () => {
  // Runner 1 is above runner 0; both show +5.0%.
  let st = boardOrder(null, [4, 6, 1], 0);
  assert.deepEqual(st.order, [1, 0, 2]);
  for (let now = 0; now <= 2000; now += 50) st = boardOrder(st, [5.04, 4.96, 1], now);
  assert.deepEqual(st.order, [1, 0, 2]);
  assert.deepEqual(st.values, [5, 5, 1]);
  assert.deepEqual(st.places, [1, 1, 3]);
  assert.deepEqual(prebellPlaces(st.places, 0.5, st.values), ['1st', '1st', '3rd']);
  // Once runner 0 shows more, the board follows at once: the last change was long ago.
  st = boardOrder(st, [5.1, 4.96, 1], 2100);
  assert.deepEqual(st.order, [0, 1, 2]);
  assert.deepEqual(st.places, [1, 2, 3]);
  assert.deepEqual(st.rising, [0]);
  // Right after a change, the next one waits, and the rows keep the values they were sorted by.
  st = boardOrder(st, [5.1, 5.3, 1], 2200);
  assert.deepEqual(st.order, [0, 1, 2]);
  assert.deepEqual(st.values, [5.1, 5, 1]);
  assert.equal(st.pending, true);
  st = boardOrder(st, [5.1, 5.3, 1], 2100 + HOLD_MS);
  assert.deepEqual(st.order, [1, 0, 2]);
  assert.deepEqual(st.values, [5.1, 5.3, 1]);
  // No price sorts last and keeps the old order among no-price rows.
  st = boardOrder(null, [null, 3, null, 1], 0);
  assert.deepEqual(st.order, [1, 3, 0, 2]);
});

test('boardOrder: a swap that undoes itself within 300 ms of a change never shows', () => {
  let st = boardOrder(null, [2, 1], 0);
  for (let now = 0; now < 250; now += 16) st = boardOrder(st, [1, 2], now);
  for (let now = 250; now < 1000; now += 16) st = boardOrder(st, [2, 1], now);
  assert.deepEqual(st.order, [0, 1]);
  assert.equal(st.committedAt, 0);
});

test('places: all level shows – everywhere, and the duel box agrees with the board', () => {
  // At the bell every horse is on 0.0%: no places, no leader, level with the Monkey.
  let st = boardOrder(null, Array(8).fill(0), 0);
  assert.ok(allLevel(st.values));
  assert.deepEqual(prebellPlaces(st.places, 0.01, st.values), Array(8).fill('–'));
  assert.equal(boardLeader(st), -1);
  const lanes = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.equal(duelLine({ pick: 8, monkey: 2, lanes, places: st.places, values: st.values, b: 0.01 }).text, 'Level with the Monkey.');
  // Two on the same value share a place, and the duel line says level.
  st = boardOrder(null, [3, 1.04, 0.96, -2], 0);
  assert.deepEqual(prebellPlaces(st.places, 0.5, st.values), ['1st', '2nd', '2nd', '4th']);
  assert.equal(duelLine({ pick: 2, monkey: 3, lanes: [1, 2, 3, 4], places: st.places, values: st.values, b: 0.5 }).text, 'Level with the Monkey.');
  assert.equal(boardLeader(st), 0);
  // A tie at the top: no leader.
  st = boardOrder(null, [3.01, 2.99, 1], 0);
  assert.equal(boardLeader(st), -1);
  assert.deepEqual(prebellPlaces(st.places, 0.5, st.values), ['1st', '1st', '3rd']);
});

test('boardOrder: at the finish the order equals placesOf at once', () => {
  for (const r of RACES) {
    let st = null;
    let last = 0;
    play(r, 4, (now, b, disp) => { st = boardOrder(st, disp, now); last = now; });
    // A change just went up, so a normal one would wait; the finish does not.
    const official = officialTargets(r);
    const fin = boardOrder({ ...st, committedAt: last }, official, last + 1, { final: true });
    const places = placesOf(official);
    assert.deepEqual(fin.places, places, r.id);
    r.runners.forEach((x, i) => assert.equal(fin.places[i], r.result.places[x.lane], `${r.id} lane ${x.lane}`));
    assert.deepEqual(fin.values, official, r.id);
  }
  // Values within 0.1% still split by the full official figure.
  const st = boardOrder(boardOrder(null, [2.8, 2.84], 0), [2.8, 2.84], 10, { final: true });
  assert.deepEqual(st.order, [1, 0]);
  assert.deepEqual(st.places, [2, 1]);
  // A dead heat shares 1st.
  assert.deepEqual(boardOrder(null, [5, 7, 7], 0, { final: true }).places, [3, 1, 1]);
});

test('boardOrder: a field of five, and a new field resets the board', () => {
  let st = boardOrder(null, [1, 2, 3, 4, 5], 0);
  assert.deepEqual(st.order, [4, 3, 2, 1, 0]);
  st = boardOrder(st, [0, 0, 0], 10);
  assert.deepEqual(st.order, [0, 1, 2]);
});

test('holdToBoard: the track order is the board order on every frame, and only a held pass moves a horse', () => {
  for (const r of RACES) {
    for (const speed of [4, 1]) {
      for (const L of LAYOUTS) {
        let st = null;
        let held = 0;
        play(r, speed, (now, b, disp) => {
          st = boardOrder(st, disp, now);
          const raw = noseTargets(disp, b, L);
          const x = holdToBoard(raw, st.order);
          // Down the board, no horse is ahead of the one above it.
          st.order.forEach((i, k) => { if (k) assert.ok(x[i] <= x[st.order[k - 1]], `${r.id} ${speed}x: track passes the board`); });
          // A horse is only ever held back, never pushed on.
          x.forEach((v, i) => assert.ok(v <= raw[i]));
          // With the board up to date, a horse moves by at most the 0.1% the board rounds to.
          const s = disp.map(shown);
          const stale = st.order.some((i, k) => k > 0 && s[i] > s[st.order[k - 1]]);
          const slack = (0.1 / MIN_SPREAD) * L.packSpan + 1e-9;
          if (!stale) x.forEach((v, i) => assert.ok(raw[i] - v <= slack, `${r.id}: held ${raw[i] - v} px with the board in date`));
          else held++;
        });
        assert.ok(held > 0, `${r.id} ${speed}x: the hold never acted`);
      }
    }
  }
  // Nothing to hold: the same array of positions back.
  assert.deepEqual(holdToBoard([300, 200, 100], [0, 1, 2]), [300, 200, 100]);
  // Runner 2 is ahead on price but still under runner 1 on the board: level with it.
  assert.deepEqual(holdToBoard([300, 200, 250], [0, 1, 2]), [300, 200, 200]);
});

// ---- pins

function checkPins(out, input, cloths, { you, monkey, leader, crownH }, msg) {
  const kept = new Set([you, monkey, leader].filter(Boolean));
  const box = (p) => (p.lane === leader ? { ...p, y: p.y - crownH, h: p.h + crownH } : p);
  const shownPins = out.pins.filter((p) => p.show);
  out.pins.forEach((p, k) => {
    // A pin stays over its own horse: same x and width, only ever lifted.
    assert.equal(p.lane, input[k].lane);
    assert.equal(p.x, input[k].x);
    assert.equal(p.w, input[k].w);
    assert.ok(p.lift >= 0 && Math.abs(input[k].y - p.y - p.lift) < 1e-9, msg);
    if (kept.has(p.lane)) assert.ok(p.show, `${msg}: kept pin ${p.lane} hidden`);
    else if (p.show) assert.equal(p.lift, 0, `${msg}: pin ${p.lane} moved`);
    if (!p.show) return;
    for (const c of cloths) if (c.lane !== p.lane) assert.ok(!meets(box(p), c), `${msg}: pin ${p.lane} covers cloth ${c.lane}`);
  });
  for (let a = 0; a < shownPins.length; a++) {
    for (let b = a + 1; b < shownPins.length; b++) {
      assert.ok(!meets(box(shownPins[a]), box(shownPins[b])), `${msg}: pins ${shownPins[a].lane} and ${shownPins[b].lane} overlap`);
    }
  }
  if (leader) {
    const lp = out.pins.find((p) => p.lane === leader);
    assert.deepEqual(out.crown, { lane: leader, x: lp.x + lp.w / 2, y: lp.y }, msg);
  } else assert.equal(out.crown, null);
}

test('declutterPins: on every recorded race, kept pins never overlap and YOU and MONKEY always show', () => {
  let hidden = 0;
  let lifted = 0;
  for (const r of RACES) {
    const lanes = r.runners.map((x) => x.lane);
    // The visitor's pick: each lane in turn, the Monkey's lane included (same horse).
    for (const you of [null, ...lanes]) {
      for (const L of LAYOUTS) {
        for (let t = 0; t <= raceLength(r); t += 1000) {
          const b = t / raceLength(r);
          const values = interp(r.frames, t);
          const noses = noseTargets(values, b, L);
          const places = placesOf(values);
          const leader = b > 0 ? lanes[places.indexOf(1)] : null;
          const marks = { you, monkey: r.monkey.lane, leader, crownH: L.phone ? 10 : 14 };
          const { pins, cloths } = boxes(r, L, noses, marks);
          const out = declutterPins(pins, cloths, marks);
          checkPins(out, pins, cloths, marks, `${r.id} you=${you} t=${t} ${L.phone ? 'phone' : 'wide'}`);
          hidden += out.pins.filter((p) => !p.show).length;
          lifted += out.pins.filter((p) => p.lift > 0).length;
        }
      }
    }
  }
  // The races bunch up enough to exercise both rules.
  assert.ok(hidden > 100, `hidden ${hidden}`);
  assert.ok(lifted > 100, `lifted ${lifted}`);
});

test('pinsFitBeside: a column of pins at the gate fits; overlaps, cloths and the edge do not', () => {
  const pin = (lane, y, w = 22) => ({ lane, x: 300, y, w, h: 22 });
  const column = [1, 2, 3, 4].map((lane) => pin(lane, 100 + lane * 40));
  assert.equal(pinsFitBeside(column, [], { width: 400 }), true);
  // Two lanes 20 px apart: the pins touch.
  assert.equal(pinsFitBeside([pin(1, 100), pin(2, 120)], [], { width: 400 }), false);
  // The leader's crown reaches into the pin above it.
  assert.equal(pinsFitBeside([pin(1, 100), pin(2, 126)], [], { width: 400 }), true);
  assert.equal(pinsFitBeside([pin(1, 100), pin(2, 126)], [], { width: 400, leader: 2, crownH: 10 }), false);
  // Off the right edge, or over the top of the stage.
  assert.equal(pinsFitBeside([pin(1, 100, 90)], [], { width: 380 }), false);
  assert.equal(pinsFitBeside([pin(1, 100)], [], { width: 400, leader: 1, crownH: 120 }), false);
  // Over another horse's cloth, but not its own.
  const cloth = (lane) => ({ lane, x: 310, y: 105, w: 20, h: 10 });
  assert.equal(pinsFitBeside([pin(1, 100)], [cloth(1)], { width: 400 }), true);
  assert.equal(pinsFitBeside([pin(1, 100)], [cloth(2)], { width: 400 }), false);
});

test('declutterPins: a heap of pins', () => {
  const pin = (lane, x, y) => ({ lane, x, y, w: 22, h: 22 });
  const pins = [pin(1, 100, 100), pin(2, 105, 104), pin(3, 110, 98), pin(4, 300, 100)];
  const cloths = [{ lane: 4, x: 90, y: 130, w: 30, h: 20 }];
  const marks = { you: 2, monkey: 3, leader: 1, crownH: 12 };
  const out = declutterPins(pins, cloths, marks);
  checkPins(out, pins, cloths, marks, 'heap');
  assert.deepEqual(out.pins.map((p) => p.show), [true, true, true, true]);
  // YOU stays put, the Monkey goes above it, the leader and its crown above both.
  assert.equal(out.pins[1].lift, 0);
  assert.ok(out.pins[2].y + 22 <= out.pins[1].y);
  assert.ok(out.pins[0].y + 22 <= out.pins[2].y);
  assert.deepEqual(out.crown, { lane: 1, x: 111, y: out.pins[0].y });
  // Without marks, the pin behind is hidden rather than moved.
  const plain = declutterPins(pins, [], {});
  assert.deepEqual(plain.pins.map((p) => p.show), [false, false, true, true]);
  assert.equal(plain.crown, null);
});

test('declutterPins: a pin over another horse\'s cloth is hidden, but YOU is lifted clear', () => {
  const pins = [{ lane: 1, x: 100, y: 100, w: 22, h: 22 }];
  const cloths = [{ lane: 1, x: 100, y: 125, w: 30, h: 20 }, { lane: 2, x: 95, y: 110, w: 30, h: 20 }];
  assert.equal(declutterPins(pins, cloths, {}).pins[0].show, false);
  const you = declutterPins(pins, cloths, { you: 1 }).pins[0];
  assert.equal(you.show, true);
  assert.equal(you.y, 110 - 22 - 2);
  // Its own cloth does not count.
  assert.equal(declutterPins(pins, cloths.slice(0, 1), {}).pins[0].show, true);
});

// ---- the duel box

test('declutterPins: keep and hide hold a pin, and maxLift keeps a kept pin by its own horse', () => {
  const pins = [{ lane: 1, x: 100, y: 100, w: 22, h: 22 }, { lane: 2, x: 200, y: 100, w: 22, h: 22 }];
  const cloths = [{ lane: 3, x: 95, y: 110, w: 30, h: 20 }];
  // Lane 1 would be hidden (it covers lane 3's cloth); kept, it lifts clear instead.
  assert.equal(declutterPins(pins, cloths, {}).pins[0].show, false);
  const kept = declutterPins(pins, cloths, { keep: [1] }).pins[0];
  assert.equal(kept.show, true);
  assert.equal(kept.y, 110 - 22 - 2);
  // Lane 2 is clear but held hidden.
  assert.equal(declutterPins(pins, cloths, { hide: [2] }).pins[1].show, false);
  // YOU is never hidden by hide.
  assert.equal(declutterPins(pins, cloths, { you: 2, hide: [2] }).pins[1].show, true);
  // A lift past maxLift: the pin stays at its own spot over the cloth, still clear of other pins.
  const low = declutterPins(pins, cloths, { you: 1, maxLift: 5 }).pins[0];
  assert.equal(low.show, true);
  assert.equal(low.y, 100);
  const two = declutterPins([{ lane: 1, x: 100, y: 100, w: 22, h: 22 }, { lane: 2, x: 105, y: 100, w: 22, h: 22 }], cloths, { you: 1, monkey: 2, maxLift: 5 }).pins;
  assert.ok(!meets(two[0], two[1]));
});

test('duelLine: before the bell, same horse, and no pick', () => {
  const lanes = [1, 2, 3, 4];
  const zero = [0, 0, 0, 0];
  const base = { monkey: 3, lanes, places: [1, 2, 3, 4], values: zero, b: 0 };
  assert.deepEqual(duelLine({ ...base, pick: 1 }), { text: 'Beat the Monkey: finish ahead of its pick.', tone: '' });
  assert.deepEqual(duelLine({ ...base, pick: null }), { text: 'The Monkey picked #3.', tone: '' });
  assert.deepEqual(duelLine({ ...base, pick: 3 }), { text: 'Same horse as the Monkey.', tone: 'even' });
  assert.deepEqual(duelLine({ ...base, pick: 3, b: 0.5 }), { text: 'Same horse as the Monkey.', tone: 'even' });
  assert.deepEqual(duelLine({ ...base, pick: null, b: 0.5, values: [3, 2, 1, 0] }), { text: "The Monkey's pick is 3rd.", tone: '' });
});

test('duelLine: ahead and behind follow the board on the recorded races', () => {
  // 042844: the Monkey's #2 lost 97%; #8 won. 042125: the Monkey's #3 came 2nd; #4 lost 97%.
  const cases = [
    ['20261206-042844-b376', 8, { text: 'You are ahead of the Monkey.', tone: 'ahead' }],
    ['20261206-042125-d7b7', 4, { text: 'The Monkey is ahead.', tone: 'behind' }],
  ];
  for (const [id, pick, end] of cases) {
    const r = race(id);
    const lanes = r.runners.map((x) => x.lane);
    const y = lanes.indexOf(pick);
    const m = lanes.indexOf(r.monkey.lane);
    let st = null;
    let line = null;
    play(r, 4, (now, b, disp) => {
      st = boardOrder(st, disp, now);
      line = duelLine({ pick, monkey: r.monkey.lane, lanes, places: st.places, values: disp, b });
      if (!(b > 0)) assert.equal(line.text, 'Beat the Monkey: finish ahead of its pick.');
      else if (shown(disp[y]) === shown(disp[m])) assert.deepEqual(line, { text: 'Level with the Monkey.', tone: 'even' });
      else assert.equal(line.tone, st.places[y] < st.places[m] ? 'ahead' : 'behind', `${id} at ${now}`);
    });
    assert.deepEqual(line, end, id);
  }
});

test('duelLine: a pick with no price', () => {
  const r = race('20261206-042844-b376');
  const lanes = r.runners.map((x) => x.lane);
  const values = interp(r.frames, 120_000);
  const without = (...idx) => values.map((v, i) => (idx.includes(i) ? null : v));
  const line = (pick, vals) => duelLine({ pick, monkey: 2, lanes, places: placesOf(vals), values: vals, b: 0.6 }).text;
  assert.equal(line(8, without(1)), "The Monkey's pick has no price.");
  assert.equal(line(null, without(1)), "The Monkey's pick has no price.");
  assert.equal(line(8, without(7)), 'Your pick has no price.');
  assert.equal(line(8, without(1, 7)), "Your pick and the Monkey's pick have no price.");
  assert.equal(line(2, without(1)), 'Same horse as the Monkey.');
});

// ---- the finish and the winner card

test('finishValues: hold the live %, ease to the official %, land on it exactly', () => {
  const r = race('20261206-042844-b376');
  const live = r.frames.at(-1).slice(1);
  const official = officialTargets(r);
  assert.deepEqual(finishValues(live, official, 0), { values: live, official: false });
  assert.deepEqual(finishValues(live, official, FINISH_HOLD_MS - 1), { values: live, official: false });
  let prev = live;
  for (let t = FINISH_HOLD_MS; t < FINISH_HOLD_MS + FINISH_EASE_MS; t += 50) {
    const now = finishValues(live, official, t);
    assert.equal(now.official, false);
    now.values.forEach((v, i) => {
      const lo = Math.min(live[i], official[i]);
      const hi = Math.max(live[i], official[i]);
      assert.ok(v >= lo - 1e-9 && v <= hi + 1e-9, `lane ${i + 1} left the range`);
      assert.ok(Math.abs(official[i] - v) <= Math.abs(official[i] - prev[i]) + 1e-9, `lane ${i + 1} moved away`);
    });
    prev = now.values;
  }
  const end = finishValues(live, official, FINISH_HOLD_MS + FINISH_EASE_MS);
  assert.deepEqual(end, { values: official, official: true });
  // The board's top row at the end is the official winner (#8, +76.17%).
  assert.equal(placesOf(end.values)[7], 1);
  // No official result: no value from the ease on.
  const none = official.map((v, i) => (i === 0 ? null : v));
  assert.equal(finishValues(live, none, FINISH_HOLD_MS + 1).values[0], null);
  assert.equal(finishValues(live, none, 10).values[0], live[0]);
});

test('postLeader: past the post the caller names the leader the board lands on, in every recorded race', () => {
  const dt = 1000 / 60;
  const lane = (r, i) => (i >= 0 ? r.runners[i].lane : null);
  const caught = [];
  for (const r of RACES) {
    const len = raceLength(r);
    // A replay ends on the frames at the finish and holds them for FINISH_HOLD_MS; a live race
    // ends on its last stream frame and holds it through the photo, at least 15 s.
    for (const [speed, end, hold] of [[4, interp(r.frames, len), FINISH_HOLD_MS], [1, r.frames.at(-1).slice(1), 15000]]) {
      let st = null;
      let disp = null;
      let at = 0;
      play(r, speed, (now, b, d) => { st = boardOrder(st, d, now); disp = d; at = now; });
      // Past the post the board sorts by the full figures while the shown values ease to the
      // last live % (public/track.js). The call goes up as the board enters the post.
      const call = lane(r, postLeader(end));
      let first = null;
      for (let k = dt; k <= hold; k += dt) {
        disp = ease(disp, end, dt);
        st = boardOrder(st, disp, at + k, { final: true });
        const shown = lane(r, allLevel(st.values) ? -1 : boardLeader(st));
        if (first === null) first = shown;
        // From halfway through the hold the board shows the horse the caller named.
        if (k >= hold / 2) assert.equal(shown, call, `${r.id} ${speed}x, ${Math.round(k)} ms after the post`);
      }
      if (first !== call) caught.push(`${r.id} ${speed}x`);
    }
  }
  // In these two races the board's leader changed just after the post, on a replay and live, so
  // a call read from the board at the post named the horse that ended 2nd: #1 for #5, #2 for #3.
  assert.deepEqual(caught, ['20261213-035900-3289 4x', '20261213-035900-3289 1x', '20261213-071900-5819 4x', '20261213-071900-5819 1x']);
  const replayCall = (id) => { const r = race(id); return r.runners[postLeader(interp(r.frames, raceLength(r)))].lane; };
  assert.equal(replayCall('20261213-071900-5819'), 3);
  assert.equal(replayCall('20261213-035900-3289'), 5);
  // All level, a tie at the top, or no price: no leader.
  assert.equal(postLeader([0, 0, 0]), -1);
  assert.equal(postLeader([4.2, 4.2, 1]), -1);
  assert.equal(postLeader([null, null]), -1);
  assert.equal(postLeader([1, 4.21, 4.2]), 1);
});

test('winnerLine: trades, feed prices, a dead heat and no result', () => {
  const trades = winnerLine(race('20261206-042125-d7b7'));
  assert.deepEqual(trades, {
    lanes: [2], pct: 12.52, heading: 'Winner',
    line: 'Price change from the bell to the finish, from Solana trades.',
  });
  // 053115 settled on feed prices: the trade API was behind.
  const feed = winnerLine(race('20261206-053115-47b1'));
  assert.deepEqual(feed, {
    lanes: [2], pct: 2.84, heading: 'Winner',
    line: "Price change from the bell to the finish, from Coingecko's price feed.",
  });
  // No recorded race ended in a dead heat for 1st, so one is made from 053821: #3 given #2's figure.
  const r = race('20261206-053821-1646');
  r.result.pct[3] = r.result.pct[2];
  r.result.runners.find((x) => x.lane === 3).pct = r.result.pct[2];
  r.result.winners = [2, 3];
  assert.deepEqual(winnerLine(r), {
    lanes: [2, 3], pct: 28.41, heading: 'Dead heat',
    line: 'Price change from the bell to the finish, from Solana trades.',
  });
  // One end of a dead heat on feed prices.
  r.result.runners.find((x) => x.lane === 3).start = { price: 1, tx: null, source: 'feed' };
  assert.equal(winnerLine(r).line, "Price change from the bell to the finish, from Solana trades and Coingecko's price feed.");
  // A race that does not count has no winner.
  r.result.winners = [];
  r.result.winnerLane = null;
  assert.equal(winnerLine(r), null);
  assert.equal(winnerLine({ runners: [], result: null }), null);
  // The big % is the recorded official figure.
  for (const x of RACES) {
    const w = winnerLine(x);
    assert.equal(w.pct, x.result.runners.find((y) => y.lane === w.lanes[0]).pct, x.id);
  }
});

// ---- the result rows

test('activityLine: a pool with no trade in the race says so, also when its two trades differ', () => {
  const lines = new Map();
  for (const r of RACES) {
    for (const x of r.result.runners) {
      const line = activityLine(x, r);
      if (/^No trades/.test(line)) lines.set(`${r.id} lane ${x.lane}`, [line, sameTrade(x), x.pct]);
      else assert.ok(x.activity === null || x.start?.source === 'feed' || x.activity.trades > 0, `${r.id} lane ${x.lane}: ${line}`);
    }
  }
  // 10 runners in the recorded races: 7 pinned the same trade at both ends (0%), and 3 pinned two
  // trades from before the bell, so they show a small move (see README, Limits).
  const quiet = [...lines].filter(([, [, same]]) => !same);
  assert.equal(lines.size, 10);
  assert.deepEqual(quiet.map(([k, [line, , pct]]) => [k, line, pct]), [
    ['20261213-075900-b848 lane 7', 'No trades during the race. Both trades are from before the bell.', 1.72],
    ['20261213-101900-6081 lane 3', 'No trades during the race. Both trades are from before the bell.', 1.97],
    ['20261213-105900-0003 lane 8', 'No trades during the race. Both trades are from before the bell.', 3.46],
  ]);
  for (const [k, [line, same, pct]] of lines) if (same) assert.deepEqual([line, pct], ['No trades during the race', 0], k);
  // A finish trade after the bell is a trade in the race.
  const bellAt = 1797157206897;
  const row = (startAt, finishAt) => ({
    start: { tx: 'a', at: startAt, source: 'trade' }, finish: { tx: 'b', at: finishAt, source: 'trade' },
    activity: { trades: 3, wallets: 2, buyUsd: 120, sellUsd: 80, complete: true },
  });
  assert.equal(activityLine(row(1797157190000, 1797157207000), { bellAt }), '3 trades by 2 wallets during the race; bought $120, sold $80');
  assert.equal(activityLine(row(1797157190000, 1797157206000), { bellAt }), 'No trades during the race. Both trades are from before the bell.');
});

test('resultPcts: rows that would read the same at different places show two decimals, real ties keep one', () => {
  const rows = (...xs) => xs.map(([lane, place, pct]) => ({ lane, place, pct }));
  const texts = (...xs) => Object.fromEntries(resultPcts(rows(...xs)));
  // The live race of 13 Dec 2026, 17:14 UTC: #8 4th at +0.01 and #5 5th at 0 both read 0.0%.
  assert.deepEqual(texts([3, 1, 15.8], [6, 2, 9.7], [1, 3, 8], [8, 4, 0.01], [5, 5, 0], [7, 6, -8.2], [2, 7, -32.9], [4, 8, -98.7]), {
    3: '+15.8%', 6: '+9.7%', 1: '+8.0%', 8: '+0.01%', 5: '0.00%', 7: '−8.2%', 2: '−32.9%', 4: '−98.7%',
  });
  // A real tie keeps 0.1%.
  assert.deepEqual(texts([1, 1, 5], [2, 2, 0], [3, 2, 0], [4, 4, -3]), { 1: '+5.0%', 2: '0.0%', 3: '0.0%', 4: '−3.0%' });
  // A tie next to a near-tie: the whole tied place shows two decimals.
  assert.deepEqual(texts([1, 1, 0.04], [2, 2, 0], [3, 2, 0], [4, 4, -3]), { 1: '+0.04%', 2: '0.00%', 3: '0.00%', 4: '−3.0%' });
  // Below zero, and a chain of three: each pair that reads the same gets the second decimal.
  assert.deepEqual(texts([1, 1, -1.37], [2, 2, -1.45]), { 1: '−1.37%', 2: '−1.45%' });
  assert.deepEqual(texts([1, 1, 0.14], [2, 2, 0.11], [3, 3, 0.06], [4, 4, -0.2]), { 1: '+0.14%', 2: '+0.11%', 3: '+0.06%', 4: '−0.2%' });
  assert.deepEqual(texts([1, 1, 0.1], [2, 2, 0.05], [3, 3, 0.01]), { 1: '+0.10%', 2: '+0.05%', 3: '0.0%' });
  // Rows in any order; a runner with no result has no text.
  assert.deepEqual(texts([5, 5, 0], [9, null, null], [8, 4, 0.01]), { 5: '0.00%', 8: '+0.01%' });
});

test('resultPcts: in the recorded races neighbours at different places never read the same', () => {
  const fine = [];
  for (const r of RACES) {
    const shown = resultPcts(r.result.runners);
    const rows = r.result.runners.filter((x) => x.pct !== null).sort((a, b) => a.place - b.place);
    for (let k = 1; k < rows.length; k++) {
      const [a, b] = [rows[k - 1], rows[k]];
      if (a.place !== b.place) assert.notEqual(shown.get(a.lane), shown.get(b.lane), `${r.id} lanes ${a.lane} and ${b.lane}`);
      else assert.equal(shown.get(a.lane), shown.get(b.lane), r.id);
    }
    for (const [lane, text] of shown) if (/\.\d\d%$/.test(text)) fine.push(`${r.id} #${lane} ${text}`);
  }
  // Only 081900 had such a pair: #8 5th at -1.37 and #5 6th at -1.45.
  assert.deepEqual(fine, ['20261213-081900-1d64 #8 −1.37%', '20261213-081900-1d64 #5 −1.45%']);
});

test('the result rows and the verdict box take their % text from resultPcts', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const body = (name) => app.slice(app.indexOf(`function ${name}(`), app.indexOf('\n}\n', app.indexOf(`function ${name}(`)));
  for (const name of ['verdictBox', 'placings']) {
    assert.match(body(name), /const shown = resultPcts\(res\.runners\);/, name);
    assert.match(body(name), /shown\.get\(/, name);
  }
});
