import test from 'node:test';
import assert from 'node:assert/strict';
import { exclusionReason, formScore, favouriteLane, safeImage, candidateFromPool } from '../src/field.js';
import { isOffensive } from '../src/names.js';
import { monkeyLane } from '../src/solana.js';
import { crowdLane } from '../src/race.js';

const good = () => ({
  pool: 'EQApoSVvQXGkszKnyL9Ck1p823qMnVC2GFkqhijSDmic',
  mint: 'G8Jp9yeY35yvepSsoY8WtgSiHCmETmWX9GuwvC9Xpump',
  symbol: 'CALL',
  name: 'call',
  createdAt: Date.now() - 20 * 60_000,
  reserveUsd: 15000,
  h1: { buys: 300, sells: 250, buyers: 120, sellers: 90 },
  m5: { buys: 40, sells: 30, buyers: 20, sellers: 15 },
  changeM5: 4,
});

test('a two-sided, liquid, busy pool can run', () => {
  assert.equal(exclusionReason(good()), null);
});

test('field rules leave out thin, quiet, one-sided and badly named pools', () => {
  assert.equal(exclusionReason({ ...good(), reserveUsd: 5000 }), 'low liquidity');
  assert.equal(exclusionReason({ ...good(), reserveUsd: 5e9 }), 'implausible liquidity');
  assert.equal(exclusionReason({ ...good(), h1: { buys: 40, sells: 30, buyers: 30, sellers: 25 } }), 'quiet');
  assert.equal(exclusionReason({ ...good(), h1: { buys: 300, sells: 250, buyers: 120, sellers: 10 } }), 'too few traders');
  assert.equal(exclusionReason({ ...good(), h1: { buys: 3000, sells: 250, buyers: 2017, sellers: 25 } }), 'one-sided flow');
  assert.equal(exclusionReason({ ...good(), symbol: 'FUCKCOIN' }), 'name');
  assert.equal(exclusionReason({ ...good(), mint: 'not-an-address' }), 'bad address');
});

test('form score weights buyers, momentum and creator holding', () => {
  const base = { h1: { buyers: 50, sellers: 50 }, changeM5: 0, creator: { holdPct: 0 } };
  assert.equal(formScore(base).score, 3.5);
  assert.equal(formScore({ ...base, creator: { holdPct: 5 } }).score, 6.5);
  assert.equal(formScore({ ...base, h1: { buyers: 100, sellers: 0 }, changeM5: 50, creator: { holdPct: 5 } }).score, 10);
  assert.equal(formScore({ ...base, creator: null }).score, 5);
});

test('favourite is the top form score, liquidity breaks ties', () => {
  const runners = [
    { lane: 1, form: { score: 6 }, reserveUsd: 10 },
    { lane: 2, form: { score: 7 }, reserveUsd: 10 },
    { lane: 3, form: { score: 7 }, reserveUsd: 20 },
  ];
  assert.equal(favouriteLane(runners), 3);
});

test('images only load from Coingecko and GeckoTerminal hosts over https', () => {
  assert.equal(safeImage('https://assets.geckoterminal.com/abc'), 'https://assets.geckoterminal.com/abc');
  assert.equal(safeImage('http://assets.geckoterminal.com/abc'), null);
  assert.equal(safeImage('https://evil.example/x.png'), null);
  assert.equal(safeImage('javascript:alert(1)'), null);
  assert.equal(safeImage(null), null);
});

test('candidateFromPool reads megafilter rows', () => {
  const pool = {
    attributes: {
      address: 'EQApoSVvQXGkszKnyL9Ck1p823qMnVC2GFkqhijSDmic', name: 'call / PUMP', pool_created_at: '2026-12-06T03:50:28Z',
      reserve_in_usd: '14333.7', fdv_usd: '40000', volume_usd: { h1: '3521.4' }, price_change_percentage: { m5: '-3.21', h1: '-3.2' },
      transactions: { h1: { buys: 52, sells: 53, buyers: 47, sellers: 49 }, m5: { buys: 5, sells: 3, buyers: 4, sellers: 3 } },
    },
    relationships: {
      base_token: { data: { id: 'solana_G8Jp9yeY35yvepSsoY8WtgSiHCmETmWX9GuwvC9Xpump' } },
      quote_token: { data: { id: 'solana_pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn' } },
      dex: { data: { id: 'pumpswap' } },
    },
  };
  const included = new Map([
    ['solana_G8Jp9yeY35yvepSsoY8WtgSiHCmETmWX9GuwvC9Xpump', { symbol: 'call', name: 'call', image_url: 'https://assets.geckoterminal.com/x' }],
    ['solana_pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn', { symbol: 'PUMP' }],
  ]);
  const c = candidateFromPool(pool, included);
  assert.equal(c.mint, 'G8Jp9yeY35yvepSsoY8WtgSiHCmETmWX9GuwvC9Xpump');
  assert.equal(c.quoteSymbol, 'PUMP');
  assert.equal(c.reserveUsd, 14333.7);
  assert.equal(c.changeM5, -3.21);
  assert.equal(c.h1.sellers, 49);
  // Names sent HTML-escaped are saved as plain text.
  included.set('solana_G8Jp9yeY35yvepSsoY8WtgSiHCmETmWX9GuwvC9Xpump', { symbol: 'A&amp;B', name: 'Alice &amp; Bob &#39;24' });
  const e = candidateFromPool(pool, included);
  assert.equal(e.symbol, 'A&B');
  assert.equal(e.name, "Alice & Bob '24");
});

test('name filter catches slurs and sexual names, not ordinary words', () => {
  for (const bad of ['FUCK', 'f u c k', 'Sh1tcoin', 'porn star', 'NSFW', 'sexy cat', 'n1gga']) assert.equal(isOffensive(bad), true, bad);
  for (const ok of ['Grape', 'Assembly', 'Class', 'Cocktail party', 'Scrape', 'copycat', 'Jesus', 'Quantum Inu']) assert.equal(isOffensive(ok), false, ok);
});

test('the Monkey draw is deterministic and inside the field', () => {
  const hash = 'GD8tR365zhjnKSe2DbTpxooYmjxiRKbzo4ozAY9e56Sy';
  assert.equal(monkeyLane(hash, 8), monkeyLane(hash, 8));
  for (let n = 1; n <= 8; n++) {
    const lane = monkeyLane(hash, n);
    assert.ok(lane >= 1 && lane <= n);
  }
});

test('crowd pick needs a strict majority over every other horse', () => {
  assert.equal(crowdLane({ 1: 0, 2: 3, 3: 1 }), 2);
  assert.equal(crowdLane({ 1: 2, 2: 2, 3: 1 }), null);
  assert.equal(crowdLane({ 1: 0, 2: 0 }), null);
});
