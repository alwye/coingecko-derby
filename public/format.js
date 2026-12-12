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

export const tag = (mint) => (mint ? mint.slice(0, 4) : '');
export const short = (addr, n = 4) => (addr ? `${addr.slice(0, n)}…${addr.slice(-n)}` : '');

export function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const timeUtc = (ms) => `${new Date(ms).toISOString().slice(11, 16)} UTC`;
export const dayUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

export function ordinal(n) {
  if (!n) return '–';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
