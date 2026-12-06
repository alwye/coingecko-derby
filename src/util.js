import crypto from 'node:crypto';

export const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export const sha256Hex = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const toNum = (x) => {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
};

export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function newRaceId(ms) {
  const d = new Date(ms).toISOString(); // 2026-12-06T04:10:00.000Z
  const stamp = d.slice(0, 10).replaceAll('-', '') + '-' + d.slice(11, 19).replaceAll(':', '');
  return `${stamp}-${crypto.randomBytes(2).toString('hex')}`;
}

// Run async jobs with at most `limit` in flight. Returns results in input order.
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
