// Open Graph and Twitter card tags, so a link to the page or to a race shows a preview card.
// A race's link gets its name and official line; any other link gets the site's. og:url and
// og:image must be absolute URLs: they start with PUBLIC_URL when it is set, else with the
// request's Host header when that is a plain host name with an optional port. With neither,
// they are left out.
import { plainNames } from '../public/format.js';
import { officialLine, raceNameAt } from '../public/view.js';

export const SITE_NAME = 'Long Tail Derby';
// The same as the page's <meta name="description">.
export const DESCRIPTION = 'Up to eight tokens from new Solana pools race for three minutes. Pick one and try to beat the Monkey. No money involved.';
const RACE_TAIL = 'Tokens from new Solana pools race for three minutes. No money involved.';
// public/assets/og.jpg: a replay of race 20261213-071900-5819, 2 minutes in.
export const IMAGE = {
  path: '/assets/og.jpg',
  type: 'image/jpeg',
  width: 1200,
  height: 630,
  alt: 'A Long Tail Derby replay: eight horses on the track, and the board with each token\'s price change since the bell.',
};
const MAX_TEXT = 300;

// PUBLIC_URL as an origin ('https://example.com'), or null when it is unset or not an http(s) URL.
export function publicOrigin(value) {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOST = new RegExp(`^(?:${LABEL}\\.)*${LABEL}(?::(\\d{1,5}))?$`);
const LOCAL = new Set(['localhost', '127.0.0.1']);

// The origin for absolute URLs: the PUBLIC_URL origin when there is one. Else the Host header,
// with https, or http for localhost and 127.0.0.1. null when Host is anything but a plain host
// name with an optional port.
export function siteOrigin(publicUrl, host) {
  if (publicUrl) return publicUrl;
  const h = typeof host === 'string' ? host.toLowerCase() : '';
  const m = h.length <= 259 ? HOST.exec(h) : null;
  if (!m || (m[1] !== undefined && !(Number(m[1]) >= 1 && Number(m[1]) <= 65535))) return null;
  return `${LOCAL.has(h.replace(/:\d+$/, '')) ? 'http' : 'https'}://${h}`;
}

const ENTITY = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const attr = (s) => {
  const text = String(s).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  const cut = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
  return cut.replace(/[&<>"']/g, (c) => ENTITY[c]);
};

// A saved race's title and description, or null when it has no official result.
export function raceMeta(race) {
  if (!race?.result || !Number.isFinite(race.bellAt) || !Array.isArray(race.runners)) return null;
  plainNames(race);
  return { title: raceNameAt(race.bellAt), description: `${officialLine(race)} ${RACE_TAIL}` };
}

// The tags for the page at pathname, one per line, ready to go before </head>. origin is from
// siteOrigin (null: no absolute URLs). getRace(id) returns a saved race or null.
export function previewTags({ origin, pathname, getRace = () => null }) {
  const id = pathname.startsWith('/race/') ? pathname.slice('/race/'.length) : null;
  const race = id ? getRace(id) : null;
  const meta = raceMeta(race);
  const tags = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', SITE_NAME],
    ['property', 'og:title', meta?.title ?? SITE_NAME],
    ['property', 'og:description', meta?.description ?? DESCRIPTION],
  ];
  if (origin) {
    tags.push(
      ['property', 'og:url', `${origin}/${meta ? `race/${race.id}` : ''}`],
      ['property', 'og:image', `${origin}${IMAGE.path}`],
      ['property', 'og:image:type', IMAGE.type],
      ['property', 'og:image:width', String(IMAGE.width)],
      ['property', 'og:image:height', String(IMAGE.height)],
      ['property', 'og:image:alt', IMAGE.alt],
    );
  }
  // A large card needs the image.
  tags.push(['name', 'twitter:card', origin ? 'summary_large_image' : 'summary']);
  return tags.map(([kind, key, value]) => `  <meta ${kind}="${key}" content="${attr(value)}">\n`).join('');
}
