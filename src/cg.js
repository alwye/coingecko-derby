import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { sleep, utcDay } from './util.js';

// Coingecko REST client. The key travels only in the request header.
// A successful call costs one credit. Failed calls cost none but count toward the per-minute
// limit. Calls are paced, and every attempt is counted, so the count can run a little high.

const MAX_IN_FLIGHT = 4;
const MIN_GAP_MS = 130; // about 460 calls a minute at most; the plan allows 500

let inFlight = 0;
let lastStart = 0;
const waiters = [];

async function acquire() {
  while (inFlight >= MAX_IN_FLIGHT) await new Promise((r) => waiters.push(r));
  inFlight++;
  const startAt = Math.max(Date.now(), lastStart + MIN_GAP_MS);
  lastStart = startAt;
  await sleep(startAt - Date.now());
}

function release() {
  inFlight--;
  const next = waiters.shift();
  if (next) next();
}

const usage = { day: utcDay(Date.now()), rest: 0, streamMessages: 0, errors: 0 };

function roll() {
  const day = utcDay(Date.now());
  if (day !== usage.day) Object.assign(usage, { day, rest: 0, streamMessages: 0, errors: 0 });
}

// Today's count is saved in the data folder, so a restart does not reset the daily cap.
let usageFile = null;
function saveUsage() {
  if (!usageFile) return;
  try {
    fs.writeFileSync(`${usageFile}.tmp`, JSON.stringify(usage));
    fs.renameSync(`${usageFile}.tmp`, usageFile);
  } catch {
    // Saved again in 30 s.
  }
}
export function keepUsage(dir) {
  usageFile = path.join(dir, 'usage.json');
  try {
    const saved = JSON.parse(fs.readFileSync(usageFile, 'utf8'));
    if (saved.day === usage.day) for (const k of Object.keys(usage)) if (k !== 'day' && Number.isFinite(saved[k])) usage[k] = saved[k];
  } catch {
    // Nothing saved yet today.
  }
  setInterval(saveUsage, 30_000).unref();
  process.on('exit', saveUsage);
}

export function countStreamMessage() {
  roll();
  usage.streamMessages++;
}

export function usageToday() {
  roll();
  return {
    day: usage.day,
    restCalls: usage.rest,
    streamMessages: usage.streamMessages,
    credits: Math.round(usage.rest + usage.streamMessages * 0.1),
    errors: usage.errors,
  };
}

export class ApiError extends Error {
  constructor(status, path) {
    super(`Coingecko API returned ${status} for ${path}`);
    this.status = status;
  }
}

const retryable = (status) => status === 429 || status >= 500;

export async function cgGet(path, params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const url = config.apiBase + path + (qs.size ? `?${qs}` : '');
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(800 * 2 ** (attempt - 1));
    await acquire();
    roll();
    usage.rest++;
    try {
      const res = await fetch(url, {
        headers: { 'x-cg-pro-api-key': config.apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(15000),
        redirect: 'error', // never send the key header on to another host
      });
      if (res.ok) return await res.json();
      await res.body?.cancel().catch(() => {});
      usage.errors++;
      lastError = new ApiError(res.status, path);
      if (!retryable(res.status)) throw lastError;
    } catch (e) {
      if (e instanceof ApiError && !retryable(e.status)) throw e;
      if (!(e instanceof ApiError)) usage.errors++;
      lastError = e;
    } finally {
      release();
    }
  }
  throw lastError;
}

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isAddress = (s) => typeof s === 'string' && SOLANA_ADDRESS.test(s);

function addr(s) {
  if (!isAddress(s)) throw new Error('not a Solana address');
  return s;
}

export const api = {
  megafilter: (params) => cgGet('/onchain/pools/megafilter', params),
  tokenInfo: (mint) => cgGet(`/onchain/networks/solana/tokens/${addr(mint)}/info`),
  poolTrades: (pool) => cgGet(`/onchain/networks/solana/pools/${addr(pool)}/trades`),
  walletPnl: (wallet) => cgGet(`/onchain/wallets/${addr(wallet)}/pnl`, { networks: 'solana' }),
  tokenPrices: (mints) =>
    cgGet(`/onchain/simple/networks/solana/token_price/${mints.map(addr).join(',')}`),
};
