// The page's files. Everything under public/ with a served type is read once at start and
// sent from memory: text types gzipped when the browser accepts it, assets cached for a week.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const CSP = [
  "default-src 'self'",
  "img-src 'self' data: https://assets.geckoterminal.com https://coin-images.coingecko.com https://assets.coingecko.com",
  "style-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
export const SECURITY = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

// Only these types are served. Anything else in public/ (ASSETS.md, licence texts, model
// files) stays on disk and gets a 404.
export const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};
// Text types shrink a lot with gzip. WebP, PNG, JPEG and WOFF2 are compressed already.
export const GZIP_TYPES = new Set(['.html', '.js', '.css', '.json', '.svg', '.ttf']);

// The page, its scripts and styles are checked on every load (the ETag makes that a cheap 304),
// so a redeploy never mixes old and new modules. Files under /assets/ are cached for a week;
// the page asks for them with a version query (stage.js ASSET_VERSION, style.css), bumped when
// they are rendered again.
export const CACHE = {
  html: 'no-cache',
  assets: 'public, max-age=604800',
  other: 'no-cache',
};

function entry(body, ext, url) {
  const gz = GZIP_TYPES.has(ext) ? zlib.gzipSync(body, { level: 9 }) : null;
  const type = TYPES[ext];
  return {
    type,
    body,
    gzip: gz && gz.length < body.length ? gz : null,
    vary: GZIP_TYPES.has(ext),
    // Weak, because the gzipped and plain bodies are the same file.
    etag: `W/"${crypto.createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`,
    cache: type.startsWith('text/html') ? CACHE.html : url.startsWith('/assets/') ? CACHE.assets : CACHE.other,
  };
}

const load = (file, url) => entry(fs.readFileSync(file), path.extname(file).toLowerCase(), url);

// Regular files only: dot files and symlinks are skipped, so nothing outside the folder can be served.
function walk(dir, base, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    const url = `${base}/${ent.name}`;
    if (ent.isDirectory()) walk(full, url, out);
    else if (ent.isFile() && TYPES[path.extname(ent.name).toLowerCase()]) out.set(url, load(full, url));
  }
  return out;
}

export function acceptsGzip(header) {
  const q = new Map();
  for (const part of String(header || '').toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim());
    const qp = params.find((p) => p.startsWith('q='));
    q.set(name, qp ? Number(qp.slice(2)) : 1);
  }
  const v = q.has('gzip') ? q.get('gzip') : q.get('*');
  return v > 0;
}

function fresh(ifNoneMatch, etag) {
  if (!ifNoneMatch) return false;
  const tag = (t) => t.trim().replace(/^W\//, '');
  return String(ifNoneMatch).split(',').some((t) => t.trim() === '*' || tag(t) === tag(etag));
}

function error(status, message) {
  const body = Buffer.from(JSON.stringify({ error: message }));
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY, 'content-length': body.length },
    body,
  };
}

// head(pathname, headers), when given, returns tags for the page's <head> (the link preview,
// src/og.js). They go in just before </head> of the page that /, /index.html and /race/<id>
// serve. Each version of the page is gzipped once and kept, the last PAGES_KEPT of them.
export const PAGES_KEPT = 200;

export function createStatic(dir, { head = null } = {}) {
  const files = walk(dir, '', new Map());
  const pages = new Map();

  function page(f, tags) {
    let p = pages.get(tags);
    if (p) return p;
    const html = f.body.toString('utf8');
    const at = html.indexOf('</head>');
    p = at < 0 || !tags ? f : entry(Buffer.from(html.slice(0, at) + tags + html.slice(at)), '.html', '/index.html');
    pages.set(tags, p);
    if (pages.size > PAGES_KEPT) pages.delete(pages.keys().next().value);
    return p;
  }

  // The response for a GET or HEAD of `pathname`, as { status, headers, body }.
  function respond(pathname, reqHeaders = {}) {
    const rel = pathname === '/' || pathname.startsWith('/race/') ? '/index.html' : pathname;
    let key;
    try {
      key = path.posix.normalize(decodeURIComponent(rel));
    } catch {
      return error(400, 'Bad path.');
    }
    let f = files.get(key);
    if (!f) return error(404, 'Not found.');
    if (head && key === '/index.html') f = page(f, head(pathname, reqHeaders));
    const headers = { 'content-type': f.type, 'cache-control': f.cache, ...SECURITY, etag: f.etag };
    if (f.vary) headers.vary = 'accept-encoding';
    if (fresh(reqHeaders['if-none-match'], f.etag)) {
      delete headers['content-type'];
      return { status: 304, headers, body: null };
    }
    const gz = f.gzip && acceptsGzip(reqHeaders['accept-encoding']);
    if (gz) headers['content-encoding'] = 'gzip';
    const body = gz ? f.gzip : f.body;
    headers['content-length'] = body.length;
    return { status: 200, headers, body };
  }

  function serve(req, res, pathname) {
    const r = respond(pathname, req.headers);
    res.writeHead(r.status, r.headers);
    res.end(r.body ?? undefined);
  }

  return { files, respond, serve };
}
