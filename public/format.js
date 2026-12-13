// Formatting helpers. Everything returns plain strings for textContent.

export function usd(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  const a = Math.abs(n);
  const sign = n < 0 && a >= 0.5 ? '−' : '';
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}k`;
  return `${sign}$${a.toFixed(0)}`;
}

export function signedUsd(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  return n >= 0.5 ? `+${usd(n)}` : usd(n);
}

// Realised PnL in plain words: profit or loss on what a wallet has sold.
// null when there is no figure, so the card says nothing rather than "broke even".
export function soldFor(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  if (n >= 0.5) return `made ${usd(n)} on what it sold`;
  if (n <= -0.5) return `lost ${usd(-n)} on what it sold`;
  return 'broke even on what it sold';
}

export function pct(n, digits = 1) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  const text = Math.abs(n).toFixed(digits);
  if (Number(text) === 0) return `${text}%`;
  return `${n > 0 ? '+' : '−'}${text}%`;
}

// Some token names come from the API HTML-escaped ('Alice &amp; Bob'), and saved races keep
// them so. The page sets names as text, so it decodes the common entities once,
// in one pass: '&amp;lt;' becomes '&lt;'. src/names.js has the same rule for new races.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" };
export const unescapeHtml = (text) => (typeof text === 'string'
  ? text.replace(/&(amp|lt|gt|quot|#39|#x27);/gi, (_, e) => ENTITIES[e.toLowerCase()])
  : text);

// Decodes the names of a race's runners in place, once, as the race arrives. Returns the race.
export function plainNames(race) {
  for (const r of race?.runners || []) {
    for (const k of ['symbol', 'name', 'quoteSymbol']) if (typeof r[k] === 'string') r[k] = unescapeHtml(r[k]);
  }
  return race;
}

export const tag = (mint) => (mint ? mint.slice(0, 4) : '');
export const short = (addr, n = 4) => (addr ? `${addr.slice(0, n)}…${addr.slice(-n)}` : '');

export function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const timeUtc = (ms) => `${new Date(ms).toISOString().slice(11, 16)} UTC`;
export const dayUtc = (ms) => new Date(ms).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// The UTC day as '13 Dec', for the date rows in Recent races.
export const dayLabel = (ms) => { const d = new Date(ms); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };

export function ordinal(n) {
  if (!n) return '–';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- page lines that depend on the server state (s is /api/state)

// The second sentence under a replay's title. It names the step the top button offers:
// Call, Watch, or nothing while the button is hidden.
export function replayNextStep(s, canWatchLive) {
  if (s?.noCallReason === 'replay-only') return 'This server has no API key, so it shows replays only.';
  if (canWatchLive) return 'A live race is on: press Watch the live race.';
  if (s?.noCallReason === 'daily-cap') return 'No more live races today.';
  if (s?.phase === 'idle' && s.canCall) {
    return `Press Call the next race to start a live one; you pick in the ${s.settings?.paddockSeconds ?? 60} seconds before the bell.`;
  }
  return '';
}

// Title and line for an empty track. A replay-only server cannot call a race, so it says how
// to add the recorded ones.
export function noRaceText(s) {
  if (s?.noCallReason === 'replay-only') {
    return { title: 'No saved races on this server', sub: 'Copy docs/races/*.json into data/races/ and restart (README, Run it).' };
  }
  return { title: 'No races yet', sub: 'Call the first race. It takes about five minutes from the call to the result.' };
}

// The player's record before their first pick.
export function noRecordText(s) {
  return s?.noCallReason === 'replay-only'
    ? 'This server shows replays only, so there are no picks to record.'
    : 'Pick a horse in the paddock to start your record against the Monkey.';
}

// Races shorter than the 3-minute default were test races (one so far: 90 s on 6 Dec 2026).
// A server set to shorter races does not call its own races tests.
export function testRaceNote(secs, raceSeconds) {
  return secs < Math.min(180, raceSeconds ?? 180) ? `test race, ${secs} s · ` : '';
}
