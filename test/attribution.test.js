import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const FILES = ['public/index.html', 'public/app.js', 'public/track.js', 'public/stage.js', 'public/view.js', 'README.md', 'docs/races/README.md', 'package.json'];

test('Coingecko data is credited with the attribution guide wording and link', () => {
  for (const p of FILES) {
    const s = read(p);
    assert.doesNotMatch(s, /Data by Coingecko/i, p);
    assert.doesNotMatch(s, /CoinGecko API/, `${p}: the guide writes Coingecko with a lower-case g`);
    for (const m of s.matchAll(/coingecko\.com\/en\/api[^/]/g)) assert.fail(`${p}: link without the trailing slash: ${m[0]}`);
  }
  const html = read('public/index.html');
  const links = [...html.matchAll(/<a class="attrib" href="([^"]+)"[^>]*>([^<]+)<\/a>/g)];
  assert.ok(links.length >= 3);
  // Once per section: the guide asks not to repeat the credit inside one section.
  for (const section of html.split('<section').slice(1)) {
    assert.ok((section.match(/class="attrib"/g) || []).length <= 1, section.slice(0, 80));
  }
  for (const [, href, text] of links) {
    assert.equal(href, 'https://www.coingecko.com/en/api/');
    assert.equal(text, 'Powered by Coingecko API');
  }
  assert.match(read('public/app.js'), /link\('https:\/\/www\.coingecko\.com\/en\/api\/', 'Powered by Coingecko API', 'attrib'\)/);
  // The shared result text is plain text, so it carries the link written out.
  assert.match(read('public/app.js'), /'Prices and trades: Powered by Coingecko API \(https:\/\/www\.coingecko\.com\/en\/api\/\)\. No money involved\.'/);
});
