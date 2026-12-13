import { config } from './config.js';
import { api, isAddress } from './cg.js';
import { log } from './log.js';
import { isOffensive, stripInvisible, unescapeHtml } from './names.js';
import { parseTrades, liveness } from './settle.js';
import { clamp, mapLimit, toNum } from './util.js';

const MEGAFILTER_PAGES = 3;

const IMAGE_HOSTS = ['assets.geckoterminal.com', 'coin-images.coingecko.com', 'assets.coingecko.com'];
export function safeImage(url) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && IMAGE_HOSTS.includes(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

export function candidateFromPool(pool, included) {
  const a = pool.attributes || {};
  const rel = pool.relationships || {};
  const baseId = rel.base_token?.data?.id || '';
  const quoteId = rel.quote_token?.data?.id || '';
  const base = included.get(baseId) || {};
  const quote = included.get(quoteId) || {};
  const [poolBase, poolQuote] = String(a.name || '').split(' / ');
  const tx = a.transactions || {};
  return {
    pool: a.address,
    mint: baseId.replace(/^solana_/, ''),
    symbol: stripInvisible(unescapeHtml(base.symbol || poolBase || '?')).trim().slice(0, 24) || '?',
    name: stripInvisible(unescapeHtml(base.name || '')).trim().slice(0, 60),
    image: safeImage(base.image_url),
    quoteSymbol: stripInvisible(unescapeHtml(quote.symbol || poolQuote || '')).trim().slice(0, 16),
    dex: rel.dex?.data?.id || '',
    createdAt: Date.parse(a.pool_created_at),
    reserveUsd: toNum(a.reserve_in_usd),
    fdvUsd: toNum(a.fdv_usd),
    h1: pick(tx.h1),
    m5: pick(tx.m5),
    volH1: toNum(a.volume_usd?.h1),
    changeM5: toNum(a.price_change_percentage?.m5),
    changeH1: toNum(a.price_change_percentage?.h1),
  };
}

function pick(t = {}) {
  return { buys: t.buys || 0, sells: t.sells || 0, buyers: t.buyers || 0, sellers: t.sellers || 0 };
}

// Returns why a candidate is left out, or null if it can run.
export function exclusionReason(c) {
  if (!isAddress(c.mint) || !isAddress(c.pool)) return 'bad address';
  if (!Number.isFinite(c.createdAt)) return 'no creation time';
  if (c.reserveUsd === null || c.reserveUsd < config.minReserveUsd) return 'low liquidity';
  if (c.reserveUsd > config.maxReserveUsd) return 'implausible liquidity';
  const { buys, sells, buyers, sellers } = c.h1;
  if (buys + sells < config.minTxHour) return 'quiet';
  if (buyers < config.minBuyersHour || sellers < config.minSellersHour) return 'too few traders';
  if (Math.max(buyers, sellers) / Math.max(1, Math.min(buyers, sellers)) > config.maxBuyerSellerRatio) return 'one-sided flow';
  if (isOffensive(c.symbol, c.name)) return 'name';
  return null;
}

const activityNow = (c) => c.m5.buys + c.m5.sells;

// Form guide. Three parts, each 0..1, weighted 40/30/30, shown as a score out of 10.
export function formScore(r) {
  const { buyers, sellers } = r.h1;
  const buyShare = buyers + sellers ? buyers / (buyers + sellers) : 0.5;
  const momentum = r.changeM5 === null ? 0.5 : (clamp(r.changeM5, -50, 50) + 50) / 100;
  const creator = r.creator?.holdPct == null ? 0.5 : r.creator.holdPct >= 1 ? 1 : r.creator.holdPct > 0 ? 0.5 : 0;
  const score = 0.4 * buyShare + 0.3 * momentum + 0.3 * creator;
  return {
    score: Math.round(score * 100) / 10,
    parts: {
      buyShare: Math.round(buyShare * 100) / 100,
      momentum: Math.round(momentum * 100) / 100,
      creator,
    },
  };
}

export function favouriteLane(runners) {
  let best = null;
  for (const r of runners) {
    if (!best || r.form.score > best.form.score || (r.form.score === best.form.score && r.reserveUsd > best.reserveUsd)) best = r;
  }
  return best ? best.lane : null;
}

async function fetchCandidates() {
  const params = {
    networks: 'solana',
    pool_created_hour_max: 1,
    reserve_in_usd_min: config.minReserveUsd,
    tx_count_min: config.minTxHour,
    tx_count_duration: '1h',
    sort: 'pool_created_at_desc',
    include: 'base_token,quote_token,dex',
  };
  const rows = [];
  for (let page = 1; page <= MEGAFILTER_PAGES; page++) {
    const res = await api.megafilter({ ...params, page });
    const data = res?.data || [];
    const included = new Map((res?.included || []).map((i) => [i.id, i.attributes || {}]));
    for (const p of data) rows.push(candidateFromPool(p, included));
    if (data.length < 20) break;
  }
  return rows;
}

async function tokenDetails(mint) {
  try {
    const res = await api.tokenInfo(mint);
    const a = res?.data?.attributes || {};
    const dist = a.holders?.distribution_percentage || null;
    return {
      nsfw: a.is_nsfw === true,
      image: safeImage(a.image_url),
      holders: toNum(a.holders?.count),
      top10Pct: toNum(dist?.top_10),
      gtScore: toNum(a.gt_score),
      launchpad: Array.isArray(a.categories) && a.categories.includes('Pump Fun') ? 'pump.fun' : null,
      mintRevoked: a.mint_authority === null || a.mint_authority === 'no',
      freezeRevoked: a.freeze_authority === null || a.freeze_authority === 'no',
      creator: isAddress(a.developer_address)
        ? { address: a.developer_address, holdPct: toNum(a.developer_holding_percentage) }
        : null,
    };
  } catch (e) {
    log.warn('token info failed', mint, e);
    return null;
  }
}

async function creatorRecord(address) {
  try {
    const res = await api.walletPnl(address);
    const a = res?.data?.attributes || {};
    return {
      tokensTraded: toNum(a.total_tokens),
      realisedUsd: toNum(a.total_realized_pnl_usd),
    };
  } catch (e) {
    log.warn('wallet pnl failed', address, e);
    return null;
  }
}

// Pick the field: young, liquid, two-sided pools that are trading right now.
export async function selectField(nowMs) {
  const stats = { candidates: 0, excluded: {}, checked: 0, live: 0 };
  const all = await fetchCandidates();
  stats.candidates = all.length;

  const byMint = new Map();
  for (const c of all) {
    const why = exclusionReason(c);
    if (why) { stats.excluded[why] = (stats.excluded[why] || 0) + 1; continue; }
    const seen = byMint.get(c.mint);
    if (!seen || c.reserveUsd > seen.reserveUsd) byMint.set(c.mint, c);
  }
  const ranked = [...byMint.values()].sort((a, b) => activityNow(b) - activityNow(a) || (b.volH1 ?? 0) - (a.volH1 ?? 0));

  const toCheck = ranked.slice(0, config.liveCheckCount);
  stats.checked = toCheck.length;
  const checked = await mapLimit(toCheck, 4, async (c) => {
    try {
      const res = await api.poolTrades(c.pool);
      const raw = res?.data || [];
      const live = liveness(parseTrades(raw, c.mint), raw.length, Date.now());
      return { ...c, live };
    } catch (e) {
      log.warn('trades failed', c.pool, e);
      return null;
    }
  });
  const live = checked.filter((c) => c?.live.live);
  stats.live = live.length;

  // Fetch details for a few spares so an NSFW-flagged token can be replaced.
  // A token whose details did not load is left out: it could not be checked.
  const shortlist = live.slice(0, config.fieldSize + 3);
  const details = await mapLimit(shortlist, 4, (c) => tokenDetails(c.mint));
  const runners = [];
  shortlist.forEach((c, i) => {
    const d = details[i];
    if (runners.length >= config.fieldSize) return;
    if (!d) { stats.excluded['no details'] = (stats.excluded['no details'] || 0) + 1; return; }
    if (d.nsfw) { stats.excluded.nsfw = (stats.excluded.nsfw || 0) + 1; return; }
    runners.push({ ...c, ...d, image: d.image || c.image });
  });

  const records = await mapLimit(runners, 4, (r) => (r.creator ? creatorRecord(r.creator.address) : null));
  runners.forEach((r, i) => {
    r.lane = i + 1;
    if (r.creator) r.creator.record = records[i];
    r.ageMinAtCall = Math.max(0, Math.round((nowMs - r.createdAt) / 60_000));
    r.form = formScore(r);
  });
  return { runners, stats };
}
