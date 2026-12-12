import crypto from 'node:crypto';
import net from 'node:net';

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

// IPv6 visitors usually hold a whole /64, so limits count the /64.
function v6Prefix(ip) {
  const [head, tail = ''] = ip.split('%')[0].split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).map((g) => g.toLowerCase()).join(':')}::/64`;
}

// The visitor's address, for the per-address limits.
// - On Fly.io (Fly sets FLY_APP_NAME) it is the Fly-Client-IP header, which Fly's proxy sets.
//   There the rightmost X-Forwarded-For entry is the app's own address, not the visitor's.
// - Behind one other reverse proxy (TRUST_PROXY=1) it is the rightmost X-Forwarded-For entry:
//   the one the proxy added. Entries to its left come from the client and can be anything.
// - Otherwise it is the socket's address.
export function clientIp(req, env = process.env) {
  let ip = req.socket?.remoteAddress || 'unknown';
  const fly = String(req.headers['fly-client-ip'] || '').trim();
  if (env.FLY_APP_NAME && net.isIP(fly)) {
    ip = fly;
  } else if (env.TRUST_PROXY === '1') {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',');
    const last = fwd[fwd.length - 1].trim();
    if (net.isIP(last)) ip = last;
  }
  ip = ip.replace(/^::ffff:/, '');
  return net.isIPv6(ip) ? v6Prefix(ip) : ip;
}
