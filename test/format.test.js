import test from 'node:test';
import assert from 'node:assert/strict';
import { pct, usd, signedUsd, ordinal, clock, soldFor } from '../public/format.js';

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

test('what a creator wallet made on its sales; no figure is not break-even', () => {
  assert.equal(soldFor(533), 'made $533 on what it sold');
  assert.equal(soldFor(-1200), 'lost $1.2k on what it sold');
  assert.equal(soldFor(0.2), 'broke even on what it sold');
  assert.equal(soldFor(0), 'broke even on what it sold');
  for (const missing of [null, undefined, NaN]) assert.equal(soldFor(missing), null);
});
