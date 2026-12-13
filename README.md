# Long Tail Derby

Up to eight tokens from new Solana pools race for three minutes on their real prices. Pick one and see if reading the data beats a monkey. No money involved.

Powered by [Coingecko API](https://www.coingecko.com/en/api/).

Play it at https://derby.darkarbs.com. Anyone can press **Call the next race** to start a live race there: up to 30 a day on that site, and 4 an hour from each address. When no race is on, the page replays the latest race at 4x, and the Recent races list links to the last 30.

To watch the 28 recorded races on your own machine with no key, run `npm run replay` (see [Run it](#run-it)).

![A recorded race, replayed: COPYCAT #4 leads at +47.2% with 33 seconds to go](docs/race.png)

Race `20261206-042844-b376`, recorded on 6 Dec 2026 and replayed at 4x from its saved prices ([watch the replay](https://derby.darkarbs.com/race/20261206-042844-b376)). Positions are price changes since the bell.

New tokens can move tens of percent in a few minutes. Derby lets you watch that with nothing at stake.

Before the bell each runner has a form card built from Coingecko onchain data, and the Monkey picks a lane from a Solana block hash. Every race is saved, so over time the stats show whether reading the data beats the Monkey.

Built for Long Tail (Coingecko API x Superteam), 6 to 13 Dec 2026. The 28 races in `docs/races/` were recorded on 6 and 13 Dec.

## What the recorded races show

28 races are in `docs/races/`, each with eight runners: 4 from 6 Dec 2026 and 24 from 13 Dec 2026.

- **6 Dec.** Four of the six races run that day, each called by hand. The first two (04:00 and 04:16 UTC) were 60-second test races on an earlier build and are left out. Of the four kept, the first was a 90-second test race with a 15-second paddock; the other three ran the default 3 minutes.
- **13 Dec.** 24 races of 3 minutes on one local server, with `AUTO_RACE_MINUTES=20` and `MAX_RACES_PER_DAY=24`. The first was called by hand at 03:19 UTC. The server's timer started the other 23, every 20 minutes from 03:39 to 10:59 UTC.

No one picked a horse in any of them. The figures below cover all 28 races. The favourite and Monkey figures, and how many runners ended higher or moved 20% or more, match the app's own stats code (`src/store.js`). The rest are counted from the race files.

- Neither the form favourite nor the Monkey won a race: 0 wins each in 28. The favourite finished in the top 3 in 11 races, with an average place of 4.6. The Monkey's pick did so in 8, with an average of 4.9. A random pick wins 1 race in 8, so chance gives about 3.5 wins, 10.5 top-3 finishes and an average place of 4.5 in 28 races. So far the favourite does no better than a random pick.
- 136 of the 224 runners ended higher than at the bell, 80 lower and 8 level. 33 fell 20% or more, and 54 rose 20% or more.
- 13 runners fell 90% or more inside a race, 11 of them on 13 Dec. Two fell more than 99.99%, which the result shows as -100%: lane 1 in race `20261213-041900-6cc8` and lane 6 in race `20261213-061900-3a1f`. The biggest rise was +166.6%, by lane 2 in race `20261213-051900-88ab`.
- In race `20261206-042844-b376` the stream showed the winner at +49.2% at the line. Its trades settled it at +76.2%. In 4 of the 28 races the horse ahead on the stream at the line was not the official winner.
- One race had a tie. In race `20261213-101900-6081` lanes 1 and 7 had no trade during the race, so both ended at 0% and share 5th. Lane 3 had no trade either, but shows +2.0% under the earlier rule (see Limits).
- Copied names are common. In 24 of the 28 races at least two runners had the same symbol, up to five in one race. Each is a different token; the page tells them apart by the first four characters of the token address.

28 races is a small sample, and 25 of the 193 pools raced more than once. The Monkey's lane comes from a block hash, so its 0 wins is bad luck, not a pattern: a random pick goes 28 races without a win about 2.4% of the time. The stats panel updates after every race, and every race can be replayed and checked.

Powered by [Coingecko API](https://www.coingecko.com/en/api/). The Monkey's picks come from Solana blocks.

## Run it

Your own copy needs Node 22.4 or later (tested on 22.23 and 26.11) and, for live races, a Coingecko API key on the Analyst plan or above. There are no npm dependencies and no build step.

```sh
git clone https://github.com/alwye/coingecko-derby.git
cd coingecko-derby
npm test               # 116 tests, no key, no network
cp .env.example .env   # put your key after COINGECKO_API_KEY=
npm start              # open http://127.0.0.1:3000
```

Press **Call the next race**. The paddock opens a few seconds later, the bell goes after 60 seconds and the finish 3 minutes after that. The official result follows between 15 seconds and about 3 minutes after the finish, depending on how far behind the trade API is.

**Live races on your own copy need a paid key.** The field comes from the pool megafilter and the creator records from wallet PnL, and both endpoints are only on the Analyst, Lite, Pro and Enterprise plans. Live prices come from the Coingecko WebSocket, which is on paid plans only. The app calls the Pro API host, so a Demo key is refused. The free Long Tail Analyst key should work. If the API refuses the key, the race is called off and the page says the key was refused. (Plan details from docs.coingecko.com, checked 2026-12-07.)

**To watch the 28 races in `docs/races/` without a paid key,** open one on the hosted site, for example https://derby.darkarbs.com/race/20261213-071900-5819, or run:

```sh
npm run replay   # open http://127.0.0.1:3000/race/20261213-071900-5819
```

It copies the races into `data/races/`, keeping any race already there, and starts the server with the placeholder key `replay-only`. A key in `.env` or the shell is not used. With that value the server starts no new races and makes no API calls. The button reads "Replays only: no API key on this server". Replays, the stats panel and the race list work. The same placeholder works by hand: `COINGECKO_API_KEY=replay-only npm start` shows the races already in `data/races/`, and if there are none, the page and the server log say to start with `npm run replay`. With a real key, copying `docs/races/*.json` into `data/races/` adds the 28 races to your stats.

With Docker (not tested yet: the image has not been built). On its first start the container copies the 28 races in `docs/races/` into the empty volume:

```sh
docker build -t long-tail-derby .
docker run --env-file .env -p 3000:3000 -v derby-data:/data long-tail-derby
```

## How Coingecko API is used

Every call goes from the server, with the key only in the `x-cg-pro-api-key` header. A successful REST call costs 1 credit. Failed calls cost none but count toward the per-minute limit. The server counts every attempt, so its count can run a little high. A stream message costs 0.1.

| Endpoint | Used for | Per race | Per day at the 60-race cap |
| --- | --- | --- | --- |
| `GET /onchain/pools/megafilter` | Candidate pools: Solana, opened in the last hour, at least $10k of liquidity and 100 trades in the hour, with base token, quote token and DEX. 20 pools a page | 1 to 3 calls | up to 180 |
| `GET /onchain/networks/solana/pools/{pool}/trades` | The last 300 trades of a pool: whether it is still trading, then the trade tapes behind the official result | up to 14, then 16 or more | about 1,800 |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Image, holder count, top-10 share, creator wallet and holding, launchpad, NSFW flag | up to 11 | up to 660 |
| `GET /onchain/wallets/{wallet}/pnl?networks=solana` | Creator wallet record: tokens traded and realised PnL | up to 8 | up to 480 |
| `GET /onchain/simple/networks/solana/token_price/{mints}` | Bell price for a runner the stream has not priced yet; every 3 seconds if the stream fails | usually 0 or 1 | usually under 60 |
| WebSocket `OnchainSimpleTokenPrice` | Live prices from the start of the paddock to the finish | 1,167 messages in the measured race, about 1,284 a race on 13 Dec | about 70,000 to 77,000 messages |

Measured on 6 Dec 2026 at 04:33 UTC: race `20261206-042844-b376` used 53 REST calls and 1,167 stream messages, 169.7 credits, which `GET /healthz` showed as 170 right after its result. On 13 Dec 2026, right after the 24th result of that day's run, `GET /healthz` showed 1,272 REST calls, 30,818 stream messages and 4,354 credits, with 0 errors: about 53 calls, 1,284 stream messages and 181 credits a race. At these rates the default cap of 60 races a day comes to about 10,200 to 10,900 credits. No new race starts once the day's count passes `MAX_CREDITS_PER_DAY` (15,000). The Analyst plan has 500,000 credits a month and 500 calls a minute (pricing page, 2026-12-07), shared with anything else on the key, so lower `MAX_RACES_PER_DAY` to fit. The client spaces calls at least 130 ms apart, about 460 a minute at most.

The key stays on the server. The page's requests go only to this server, apart from token images, which load from Coingecko and GeckoTerminal image hosts. Logs redact the key, and the client refuses redirects so the key header cannot follow one to another host. Races start only when someone calls one, or on the timer when `AUTO_RACE_MINUTES` is set, one at a time. Each address can start 4 races an hour and play under at most 5 guest ids in a race, and POSTs from other sites are refused.

## How Solana is used

- **The runners are Solana pools.** The field, the prices, the trades, the token details and the creator wallets all come from Solana through the Coingecko onchain API. Of the 224 runners in the 28 races in `docs/races/`, 185 traded on PumpSwap and 39 on Meteora DAMM v2. All but one traded against SOL; the other was against PUMP.
- **The official result comes from Solana trades.** For each pool the server pins a trade before the bell and one before the finish, and links them on Solscan, so anyone can check the price. In those 28 races, 216 of 224 runners settled on trades, including all 192 runners on 13 Dec. The other 8 were the whole field of one race on 6 Dec in which no pool's trades caught up in time. In 10 of the 216 the pool had no trade during the race, so both pins came from before the bell (see Limits).
- **The Monkey reads a finalized block.** Over Solana JSON-RPC the server calls `getSlot` with `commitment: "finalized"`, then `getBlock` for that slot without transactions or rewards. If the slot was skipped it tries up to four slots before it, all within 8 seconds: 2 to 6 RPC calls a race. The lane is the sha256 of the block hash as base58 text, first 8 hex digits read as a number, modulo the field size, plus one. The slot and hash are saved with the race and shown on the page with a Solscan link. If no block comes back in time, the server draws the lane itself and the page says the draw can't be checked.
- **Creator wallets** come from token info and link to Solscan. Their record comes from wallet PnL.

To check a draw, for example the Monkey's lane 2 in race `20261206-042844-b376` (block 478,046,898, eight runners):

```sh
node -e 'const h=require("crypto").createHash("sha256").update(process.argv[1]).digest("hex"); console.log(parseInt(h.slice(0,8),16) % 8 + 1)' AKe9TXnDh4k51QpCqk2UCivaRLFZAUv3TAxZQ7HSonEQ
```

In all 28 recorded races the Monkey's lane came from a block, and the same command with that race's block hash gives the saved lane.

`SOLANA_RPC_URL` defaults to the public mainnet endpoint. A public deployment should use its own RPC provider.

## How a race works

1. **Field.** The server asks the megafilter for Solana pools opened in the last hour with at least $10k of liquidity and 100 trades in the hour, newest first, up to three pages. It leaves out pools with fewer than 20 buyers or 20 sellers in the hour, pools where one side outnumbers the other ten to one, liquidity over $20M and names on a blocklist. For a token with several pools it keeps the most liquid one. It ranks the rest by trades in the last 5 minutes, reads the last 300 trades of the top 14, and keeps the pools still trading: a trade in the last 2 minutes, and trades in at least 5 of the last 10 minutes or a page of at least 290 trades inside 10 minutes. Token info is read for the first 11. A token flagged NSFW, or whose details fail to load, gives its place to the next. The first eight run. If fewer than four qualify, there is no race and the page says so.
2. **Paddock, 60 seconds.** Each runner gets a card: how long its pool had been open, liquidity, buyers and sellers in the last hour, the last 5 minutes of price, holders and the top-10 share when token info gives them, how much the creator still holds, and the creator wallet's record. Cards flag pools with 8 or more trades per wallet in the hour. A form score out of 10 picks the favourite: 40% the share of last-hour traders who bought, 30% the last 5 minutes of price, 30% whether the creator still holds. The form score is Derby's own, worked out from Coingecko data. It is not a Coingecko figure, and it is not advice. In the recorded races the creator part was 0 for 168 of the 224 runners (see Limits). The Monkey's lane comes from a Solana block. You pick a horse; picks close at the bell.
3. **Race, 3 minutes.** Prices come from the Coingecko WebSocket stream. A runner the stream has not priced by the bell gets a price from the REST endpoint. A horse's position is its price change since the bell, updated every second. A caller announces lead changes and moves of 8 points or more in ten seconds.
4. **Photo finish.** Stream prices can sit a few percent off the traded price, so the official result uses trades.
   - **Pinned trades.** For each pool the server takes up to nine trades from the 30 seconds before the bell. It pins the one nearest their median price. Then it does the same before the finish. With no trade in those 30 seconds, it pins the last trade before the moment.
   - **Waiting for the API.** The trade API runs behind the chain. So the server reads each pool's trades again every 8 to 30 seconds. It starts 15 seconds after the moment. It stops when the pool catches up, or 3 minutes after the finish. When the API is more than 20 seconds behind, the page says how far.
   - **Caught up.** A pool has caught up when its own trades reach the moment. It has also caught up when two other pools' trades reach the moment and 20 seconds have passed. Or, a minute after the moment, when its silence is still normal for it: no longer than ten of its usual gaps between trades.
   - **Feed price.** A pool that never catches up settles on stream prices at both ends and is marked "feed price". The two sources are never mixed. A runner with neither gets no result and no place.
   - **Called off.** A race needs results for at least half its field. Otherwise it is called off and not saved.
5. **Result.** Placings with the pinned trades linked on Solscan, the trades and wallets in each pool during the race, your pick against the Monkey, the form favourite and the crowd's pick (the most-picked horse, if one has more picks than any other). **Share this result** shares or copies the result with a link to its replay. A pasted link shows a preview card with the race's name and official line. The result shows for 40 seconds, then the next race can be called. Races are saved as JSON in `data/races/`, and `/race/<id>` replays one at 4x.

![The field of race 20261213-071900-5819, from its replay](docs/field.png)

![The official result of race 20261206-042844-b376, each price linked to its Solana trade](docs/result.png)

![The same replay on a phone, 33 seconds to go: the caller says COPYCAT AKXi (#4) takes the lead](docs/phone.png)

## Limits

- The stream runs a few seconds behind the chain, so live positions can differ from the official result, as with the +49.2% and +76.2% above.
- The trade API runs behind too. Race `20261206-053821-1646` recorded a lag of about 5 seconds. In race `20261206-053115-47b1` no pool's trades caught up within the 90-second wait then (it is 3 minutes now), so all eight settled on feed prices and are marked so. On its result page their trade counts read "not available". On 13 Dec the lag recorded with each result was 10 seconds or less in 18 of the 24 races and 15 or 17 in two more. In the other 4 it read 43 to 118 seconds, because 3 or 4 of the 8 pools had no trade in the race's last 30 seconds. All 192 runners that day settled on trades.
- A pool with no trade during the race has both pins from before the bell. That happened to 10 runners in the saved races. 7 of them pinned the same trade at both ends and show 0%. The other 3 show a small move, +1.7% to +3.5%, though their pool did not trade in the race: the bell's reference trade against the last trade before the bell. That was the earlier rule. A fix on 13 Dec, after the recorded races, gives such a runner 0%, with the bell's trade at both ends. The saved results are kept as recorded, and their result rows say "No trades during the race. Both trades are from before the bell."
- In race `20261206-042844-b376` the live prices of all eight runners did not change from 12 s to 70 s after the bell, so the horses held still in that stretch. The cause was not checked.
- Token info gave no holder count and a creator holding of 0% for all 32 runners on 6 Dec. On 13 Dec it gave a holder count for 48 of the 192 runners. That day the creator held none for 136 runners and some for 17. For the 39 Meteora DAMM v2 runners token info named no creator. A card with no holder count has no holder line. "Creator holds none" makes the creator part of the form score 0, and "Creator unknown" makes it 0.5.
- Cards flag 8 or more trades per wallet in the last hour. 49 of the 224 recorded runners had that flag. The one-sided-flow rule drops pools where one side outnumbers the other ten to one.
- No one picked a horse in the 28 recorded races, so their crowd's pick is empty and they add nothing to the player stats. A test click by the screenshot script (#3 in race `20261206-042844-b376`) was removed from that race's file on 12 Dec 2026. Places and prices are unchanged.
- Ages are pool ages. A token can be older than its pool, for example after it moves from pump.fun to PumpSwap.
- Picks are anonymous: a random id in the browser's local storage. No accounts, no wallets, no money. Nothing here is advice.
- A race runs in one server process. Run one instance.

## Tests

`npm test` runs 116 tests with `node:test` on Node 22 and 26. They need no key and no network. They cover:

- settlement: reference trades, waiting for the trade API, the feed-price fallback, trade counts, placings and dead heats
- the field rules, the form score, the Monkey's draw and the name filter
- stats, player records and the daily race count across restarts
- the page's text: number formatting, next-step lines, replay-only mode, the key messages and the attribution wording
- the server: the visitor's address behind a proxy and on Fly.io, static files and security headers, the methods each API path takes, the Docker entrypoint's first-start copy, `npm run replay`
- link previews: the Open Graph tags for the site and for each recorded race, which Host headers are used, and the preview image's size
- the race screen's rules, played over every frame of the recorded races
- the asset rules: licences, sheet layout, no 3D model files, first-visit bytes, asset versions

## Deploy

The Docker image has not been built and `fly.toml` has not been used yet, so the first deploy with them is their first test. The tests run `docker-entrypoint.sh` outside Docker and not as root: they check its first-start copy, not the switch to the `node` user.

The app runs as one container with one volume.

1. Build the image from the `Dockerfile` (Node 22 Alpine, no dependencies). It listens on `0.0.0.0:3000` and keeps its data in `/data`.
2. Put `COINGECKO_API_KEY` in the host's secret store, never in the image. Set `SOLANA_RPC_URL` to your RPC provider.
3. Mount a volume at `/data`. Races and the day's usage live there, so the daily caps survive a restart. The container starts as root. Its entrypoint copies the races in `docs/races/` into `/data/races` if that folder has no race yet, hands `/data` to the `node` user (uid 1000), then runs the server as `node`. To start with no races, set `SEED_DIR` to a folder that does not exist.
4. Set `PUBLIC_URL` to the site's address, for example `https://derby.example.com`. Link previews need absolute URLs and take them from it. Unset, they use the request's Host header (https, or http for localhost and 127.0.0.1), so a proxy must pass the original Host.
5. Behind one reverse proxy, set `TRUST_PROXY=1` so the per-address limits see the visitor's address. On Fly.io leave it unset: there the server reads the visitor's address from the `Fly-Client-IP` header. The live page uses server-sent events at `/api/events`: turn off response buffering for that path (the server sends `X-Accel-Buffering: no`, which nginx follows).
6. Run one instance, and use `GET /healthz` as the health check. It also shows the day's calls, stream messages and credits.

On Fly.io, `fly.toml` sets one machine, a 1 GB `derby_data` volume at `/data`, caps of 25 races and 4,500 credits a day, and `/healthz` as the check. The per-address limits use Fly's `Fly-Client-IP` header. Put your app name and region in it, then:

```sh
fly volumes create derby_data --size 1 --region <region>
read -rs KEY && printf 'COINGECKO_API_KEY=%s\n' "$KEY" | fly secrets import && unset KEY
fly deploy
```

The second line reads the key without showing it and keeps it out of the shell history.

To host the recorded races only, set `COINGECKO_API_KEY = 'replay-only'` under `[env]` in `fly.toml` and skip the secret. The server then starts no races and uses no credits.

On a VPS, with the variables in `/etc/derby.env`:

```sh
docker run -d --restart unless-stopped --name derby --env-file /etc/derby.env \
  -p 127.0.0.1:3000:3000 -v derby-data:/data long-tail-derby
```

`AUTO_RACE_MINUTES` starts a race every N minutes for visitors, within the daily caps.

## Settings

Every variable the app reads is in `.env.example`, with its default. The ones most likely to change:

| Variable | Default | |
| --- | --- | --- |
| `COINGECKO_API_KEY` | | Required |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | The Docker image sets `HOST=0.0.0.0` |
| `DATA_DIR` | `data` | Where races are saved |
| `SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | For the Monkey's block |
| `MAX_RACES_PER_DAY`, `MAX_CREDITS_PER_DAY` | `60`, `15000` | Per UTC day |
| `AUTO_RACE_MINUTES` | `0` | 0 means races start only when called |
| `TRUST_PROXY` | | `1` behind one reverse proxy; unset on Fly.io |
| `PUBLIC_URL` | | The site's address, for link previews; unset, the Host header |
| `ENV_FILE` | `.env` | Set in the environment to read another file |

## Code

- `src/field.js` picks the field and scores form.
- `src/race.js` runs a race: paddock, bell, frames, photo finish, result.
- `src/settle.js` turns trade tapes into the official result.
- `src/stream.js` is the WebSocket price stream with a REST fallback.
- `src/solana.js` reads the finalized block for the Monkey.
- `src/cg.js` is the Coingecko client: pacing, retries and the credit count.
- `src/store.js` saves races and computes the stats.
- `src/server.js` serves the JSON API and server-sent events.
- `src/routes.js` lists the methods each API path takes, for the `Allow` header of a 405, and the event stream's headers.
- `src/og.js` writes the Open Graph tags that `src/static.js` puts in the page, so a shared link shows a preview card. The image is `public/assets/og.jpg`.
- `src/replay.js` is `npm run replay`: it copies the recorded races into the data folder and starts the server with no key.
- `src/static.js` serves the files in `public/` from memory, gzipped where that helps, with the security headers.
- `public/` is the page: plain HTML, CSS and JavaScript, no build step.
- `public/app.js` follows the server's state and picks the screen for each phase: the pick screen in the paddock, the race, then the result.
- `public/view.js` holds the race screen's rules: places, where each horse stands, the board's order and the pins. `public/stage.js` draws the track in a canvas from the sprites in `public/assets/`, and `public/track.js` puts the stage and the board on the page.
- `tools/sprites/` renders the sprites from 3D models (see its README). The models are not in the repo.
- `tools/states/` serves the page with a fake API played from `docs/races/`, so every state can be seen and screenshot without a key (see its README).

## Licence

MIT

## Credits

The horses, jockeys and racecourse are drawn from free 3D models. Only the rendered images are in this repo; tools/sprites makes them.

- Horse, and the Man model used for the jockeys and the crowd: Quaternius, CC0 1.0 (https://poly.pizza/m/qvTrSG9pZF, https://poly.pizza/m/HMnuH5geEG)
- Grandstands, trees, rail and finish flag: Kenney, Racing Kit, CC0 1.0 (https://kenney.nl/assets/racing-kit)
- Clouds: Kenney, Background Elements Remastered, CC0 1.0 (https://kenney.nl/assets/background-elements-remastered)
- Icons: Lorc and Delapouite, game-icons.net, CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Background removed and colour changed.
- Fonts: Lilita One by Juan Montoreano and Barlow Condensed by Jeremy Tribby, SIL Open Font License 1.1, unchanged
- Sprites rendered with three.js (MIT)

Every file, its source and licence: public/assets/ASSETS.md
