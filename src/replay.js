// npm run replay: watch the recorded races with no key. Copies the races in docs/races/ into the
// data folder (a race already there is kept, so a newer copy is not overwritten), then starts the
// server with the placeholder key: it starts no new races and makes no API calls. A key set in
// the shell or in .env is not used.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.COINGECKO_API_KEY = 'replay-only';
const { config } = await import('./config.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'docs', 'races');
const to = path.join(path.resolve(root, config.dataDir), 'races');
fs.mkdirSync(to, { recursive: true });
let copied = 0;
for (const name of fs.readdirSync(from).filter((n) => n.endsWith('.json'))) {
  try {
    fs.copyFileSync(path.join(from, name), path.join(to, name), fs.constants.COPYFILE_EXCL);
    copied++;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
}
if (copied) process.stdout.write(`Copied ${copied} recorded races into ${to}.\n`);

await import('./server.js');
