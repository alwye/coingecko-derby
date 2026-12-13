import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { unescapeHtml as serverUnescape } from '../src/names.js';
import { pct, usd, signedUsd, ordinal, clock, soldFor, dayLabel, unescapeHtml, plainNames, replayNextStep, noRaceText, noRecordText, testRaceNote } from '../public/format.js';

test('percentages never show a signed zero', () => {
  assert.equal(pct(-0.04, 0), '0%');
  assert.equal(pct(0.04, 1), '0.0%');
  assert.equal(pct(-3.21, 1), '−3.2%');
  assert.equal(pct(41, 0), '+41%');
  assert.equal(pct(null), '–');
});

test('dollar amounts', () => {
  assert.equal(usd(16700), '$16.7k');
  assert.equal(usd(4.0e6), '$4.0M');
  assert.equal(usd(-0.2), '$0');
  assert.equal(signedUsd(533), '+$533');
  assert.equal(signedUsd(0.2), '$0');
  assert.equal(signedUsd(-1200), '−$1.2k');
});

test('ordinals and clock', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
  assert.equal(clock(180_000), '3:00');
  assert.equal(clock(59_001), '1:00');
  assert.equal(clock(-5), '0:00');
});

test('escaped token names are decoded once, the same on the page and on the server', () => {
  const cases = [
    ['Alice &amp; Bob', 'Alice & Bob'],
    ['&lt;b&gt; &quot;hi&quot; it&#39;s it&#x27;s &AMP;', '<b> "hi" it\'s it\'s &'],
    ['&amp;lt; stays escaped once', '&lt; stays escaped once'],
    ['&nbsp; &#60; &copy; untouched', '&nbsp; &#60; &copy; untouched'],
    ['PEPE', 'PEPE'],
    ['', ''],
  ];
  for (const [raw, plain] of cases) {
    assert.equal(unescapeHtml(raw), plain);
    assert.equal(serverUnescape(raw), plain);
  }
  // Two saved races have lane names sent escaped by the API.
  const read = (id) => JSON.parse(fs.readFileSync(new URL(`../docs/races/${id}.json`, import.meta.url), 'utf8'));
  for (const [id, lane] of [['20261213-101900-6081', 5], ['20261213-085900-e77c', 8]]) {
    const race = read(id);
    assert.equal(race.runners.find((r) => r.lane === lane).name, 'Alice &amp; Bob');
    assert.equal(plainNames(race), race);
    assert.equal(race.runners.find((r) => r.lane === lane).name, 'Alice & Bob');
    assert.equal(race.runners.find((r) => r.lane === lane).symbol, 'QCAT');
  }
  assert.equal(plainNames(null), null);
});

test('the date rows in Recent races give the UTC day', () => {
  assert.equal(dayLabel(Date.UTC(2026, 11, 13, 10, 59)), '13 Dec');
  assert.equal(dayLabel(Date.UTC(2026, 11, 6, 23, 59, 59)), '6 Dec');
  assert.equal(dayLabel(Date.UTC(2027, 0, 1, 0, 0)), '1 Jan');
});

test('what a creator wallet made on its sales; no figure is not break-even', () => {
  assert.equal(soldFor(533), 'made $533 on what it sold');
  assert.equal(soldFor(-1200), 'lost $1.2k on what it sold');
  assert.equal(soldFor(0.2), 'broke even on what it sold');
  assert.equal(soldFor(0), 'broke even on what it sold');
  for (const missing of [null, undefined, NaN]) assert.equal(soldFor(missing), null);
});

// State as /api/state sends it: canCall and noCallReason come from src/race.js.
const st = (phase, canCall, noCallReason) => ({ phase, canCall, noCallReason, settings: { raceSeconds: 180, paddockSeconds: 60 } });

test('the line under a replay names the step the top button offers', () => {
  const call = 'Press Call the next race to start a live one; you pick in the 60 seconds before the bell.';
  const watch = 'A live race is on: press Watch the live race.';
  assert.equal(replayNextStep(st('idle', true, null), false), call);
  assert.equal(replayNextStep({ ...st('idle', true, null), settings: { paddockSeconds: 15 } }, false), call.replace('60', '15'));
  assert.equal(replayNextStep(st('idle', false, 'daily-cap'), false), 'No more live races today.');
  // A live race is on: the button reads Watch the live race, never Call.
  for (const phase of ['paddock', 'running', 'photo']) {
    assert.equal(replayNextStep(st(phase, false, null), true), watch, phase);
    assert.equal(replayNextStep(st(phase, false, 'daily-cap'), true), watch, phase);
  }
  // The button is hidden while the field is picked and while the live result shows.
  for (const phase of ['gathering', 'result']) assert.equal(replayNextStep(st(phase, false, null), false), '', phase);
  for (const phase of ['idle', 'running']) {
    assert.equal(replayNextStep(st(phase, false, 'replay-only'), false), 'This server has no API key, so it shows replays only.');
  }
  assert.equal(replayNextStep(null, false), '');
});

test('a replay-only server with no races says how to add them, not to call one', () => {
  assert.deepEqual(noRaceText(st('idle', false, 'replay-only')), {
    title: 'No saved races on this server',
    sub: 'Copy docs/races/*.json into data/races/ and restart (README, Run it).',
  });
  assert.equal(noRaceText(st('idle', true, null)).title, 'No races yet');
  assert.match(noRaceText(st('idle', true, null)).sub, /^Call the first race/);
  assert.equal(noRecordText(st('idle', false, 'replay-only')), 'This server shows replays only, so there are no picks to record.');
  assert.match(noRecordText(st('idle', true, null)), /^Pick a horse in the paddock/);
  assert.match(noRecordText(st('idle', false, 'daily-cap')), /^Pick a horse in the paddock/);
});

test('races shorter than the default 3 minutes are marked as test races', () => {
  assert.equal(testRaceNote(90, 180), 'test race, 90 s · ');
  assert.equal(testRaceNote(90, undefined), 'test race, 90 s · ');
  assert.equal(testRaceNote(180, 180), '');
  // A server set to 2-minute races does not mark its own races; a longer setting keeps 3 minutes.
  assert.equal(testRaceNote(120, 120), '');
  assert.equal(testRaceNote(90, 120), 'test race, 90 s · ');
  assert.equal(testRaceNote(180, 300), '');
});
