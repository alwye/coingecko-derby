import fs from 'node:fs';

// Load .env (or the file named by ENV_FILE) without overriding variables already set.
const envFile = process.env.ENV_FILE || '.env';
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

function num(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
}

// The placeholder key that npm run replay sets (src/replay.js). With it the server shows saved
// races and starts no new ones, so it makes no API calls.
export const REPLAY_ONLY_KEY = 'replay-only';

export const config = {
  apiKey: process.env.COINGECKO_API_KEY || '',
  replayOnly: process.env.COINGECKO_API_KEY === REPLAY_ONLY_KEY,
  apiBase: process.env.COINGECKO_API_BASE || 'https://pro-api.coingecko.com/api/v3',
  streamUrl: process.env.COINGECKO_STREAM_URL || 'wss://stream.coingecko.com/v1',
  solanaRpc: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',
  host: process.env.HOST || '127.0.0.1',
  port: num('PORT', 3000),
  dataDir: process.env.DATA_DIR || 'data',
  // The site's address, for the absolute URLs in link previews (src/og.js). Unset: the Host header.
  publicUrl: process.env.PUBLIC_URL || '',

  raceSeconds: num('RACE_SECONDS', 180),
  paddockSeconds: num('PADDOCK_SECONDS', 60),
  settleDelaySeconds: num('SETTLE_DELAY_SECONDS', 15),
  // The trade API usually runs 5 to 60 s behind the chain, at times two minutes.
  settleTimeoutSeconds: num('SETTLE_TIMEOUT_SECONDS', 180),
  resultSeconds: num('RESULT_SECONDS', 40),
  fieldSize: num('FIELD_SIZE', 8),
  minField: num('MIN_FIELD', 4),

  // Credit guards. The measured race used about 170 credits (see README).
  maxRacesPerDay: num('MAX_RACES_PER_DAY', 60),
  maxCallsPerIpPerHour: num('MAX_CALLS_PER_IP_PER_HOUR', 4),
  // No new races once today's credit use passes this.
  maxCreditsPerDay: num('MAX_CREDITS_PER_DAY', 15000),
  // 0 = races only start when someone calls one.
  autoRaceMinutes: num('AUTO_RACE_MINUTES', 0),

  // Field rules
  minReserveUsd: num('MIN_RESERVE_USD', 10000),
  maxReserveUsd: num('MAX_RESERVE_USD', 20000000),
  minTxHour: num('MIN_TX_HOUR', 100),
  minBuyersHour: num('MIN_BUYERS_HOUR', 20),
  minSellersHour: num('MIN_SELLERS_HOUR', 20),
  maxBuyerSellerRatio: num('MAX_BUYER_SELLER_RATIO', 10),
  liveCheckCount: num('LIVE_CHECK_COUNT', 14),
};

export function assertConfig() {
  if (!config.apiKey) {
    throw new Error('COINGECKO_API_KEY is not set. Copy .env.example to .env and add your key, or watch the recorded races with no key: npm run replay (README, Run it).');
  }
}
