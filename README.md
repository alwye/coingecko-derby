# Long Tail Derby

Eight tokens from Solana pools opened in the last hour race for three minutes. You pick one and try to beat the Monkey, which picks a lane from a Solana block hash. No money involved.

Data by [Coingecko API](https://www.coingecko.com/en/api).

![A race in progress](docs/race.png)

The Derby takes the busiest new Solana pools of the last hour, gives each one a form guide built from on-chain data, and races them on price. Every result is checked against trades on Solana and linked to them. Over many races the stats panel answers one question: does reading the form beat a monkey?

## Run it

Needs Node 22.4 or later and a paid Coingecko API key (Analyst plan or above). There are no npm dependencies.

```sh
cp .env.example .env   # put your key in .env
npm start              # http://127.0.0.1:3000
npm test
```

With Docker:

```sh
docker build -t long-tail-derby .
docker run --env-file .env -p 3000:3000 -v derby-data:/data long-tail-derby
```

Open the page and press **Call the next race**. A race takes about five minutes from the call to the result.

## How a race works

1. **Field.** The server asks for Solana pools opened in the last hour with at least $10k of liquidity and 100 trades. It drops pools with fewer than 20 buyers or 20 sellers in the last hour, pools where one side outnumbers the other ten to one, and names on a blocklist. It reads the last 300 trades of the 14 busiest pools and keeps the ones still trading: a trade in the last 2 minutes, and trades in 5 of the last 10 minutes or 300 trades inside 10 minutes. The top eight run. A token flagged NSFW, or whose details fail to load, is replaced by a spare.
2. **Paddock, 60 seconds.** Each runner gets a card: when its pool opened, liquidity, buyers and sellers, holders, how much the creator still holds and the creator wallet's record. A form score out of 10 picks the favourite: 40% share of last-hour traders who bought, 30% last five minutes of price, 30% whether the creator still holds. The Monkey draws its lane. You pick a horse.
3. **Race, 3 minutes.** Prices come from the Coingecko WebSocket stream. A horse's position is its price change since the bell. A commentary line calls lead changes and big moves.
4. **Photo finish.** Stream prices can be a few percent off the actual trades, so the official result uses trades. For each pool the server takes up to nine trades in the 30 seconds before the bell and before the finish, and pins the one nearest their median price. The trade API usually runs 5 to 60 seconds behind the chain, and at times two minutes, so the server polls every 8 seconds until each pool has caught up, for up to 3 minutes after the finish. The page shows how far behind it is. A pool counts as caught up when its tape shows a trade past the moment, or when it has been silent for ten times its usual gap between trades, or when other pools' tapes already reach past the moment. A pool that never catches up is settled on stream prices at both ends and marked "feed price". A runner with neither gets no result and no place. A race needs results for at least half its field; otherwise it is called off and not saved.
5. **Result.** Placings with both pinned trades linked on Solscan, your pick against the Monkey, the form favourite and the crowd's pick. Races are saved as JSON in `data/races/`. `/race/<id>` replays one.

![The field in the paddock](docs/field.png)

![An official result](docs/result.png)

## How Coingecko API is used

| Endpoint | Used for | Calls per race |
| --- | --- | --- |
| `GET /onchain/pools/megafilter` | Candidate pools: Solana, created in the last hour, liquidity and trade-count floors | 1 to 3 |
| `GET /onchain/networks/solana/pools/{pool}/trades` | Whether a pool is still trading; trade tapes for the official result | 14, then 16 to 40 |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Image, holders, top-10 share, creator wallet and holding, NSFW flag | up to 11 |
| `GET /onchain/wallets/{wallet}/pnl?networks=solana` | Creator wallet record: tokens traded and realised PnL | up to 8 |
| `GET /onchain/simple/networks/solana/token_price/{mints}` | Bell prices the stream has not sent yet; every 3 seconds if the stream drops | usually 0 or 1 |
| WebSocket `OnchainSimpleTokenPrice` | Live prices from the start of the paddock to the finish | about 1,200 messages |

A test race used 53 REST calls and 1,167 stream messages: 170 credits, at 1 credit a call and 0.1 a message. A race with a failing pool or a dropped stream can use about 250. At the default cap of 60 races a day that is about 10,000 to 15,000 credits a day, and no new race starts once the day's use passes `MAX_CREDITS_PER_DAY` (15,000).

The key stays on the server. It is read from `.env`, sent only in the `x-cg-pro-api-key` header, and redacted from logs. The browser only talks to this server. To cap spend, races only start when someone calls one, one race runs at a time, each address can start 4 races an hour, and the server stops at `MAX_RACES_PER_DAY` (60) or `MAX_CREDITS_PER_DAY`. Each address can play under 5 guest ids in one race, and POSTs from other sites are refused.

## How Solana is used

- Every runner is a Solana token trading in a Solana DEX pool. The field, the prices and the trades all come from Solana through the Coingecko on-chain API.
- Each official result is pinned to two Solana transactions per runner, one before the bell and one before the finish, linked on Solscan, so anyone can check it.
- The Monkey's lane comes from the latest finalized Solana block, read over Solana JSON-RPC (`getSlot` with `finalized`, then `getBlock`): the sha256 of the block hash as base58 text, first 8 hex digits read as a number, modulo the field size, plus one. The slot and hash are saved with the race and shown on the page. If no block can be read within 8 seconds, the server draws the lane itself and the page says the draw can't be checked.
- Creator wallets come from token info, their history from the wallet PnL endpoint, and they link to Solscan.

## Caveats

- The stream runs a few seconds behind the chain, so live positions can differ from the official result. Usually by a few points, but more when a token jumps at the end: in one test race the winner showed +49% at the finish line and settled at +76%.
- Many new pools are mostly bots. Cards say so when wallets average eight or more trades an hour, and the one-sided-flow rule drops the worst.
- Picks are anonymous: a random id in the browser's local storage. No accounts, no wallets, no money.
- Ages are pool ages. A token can be older than its pool, for example after it moves from pump.fun to PumpSwap.
- Nothing here is advice. These pools are under an hour old and most of their tokens go to zero.

## Settings

All optional except the key. Set them in `.env` or the environment.

| Variable | Default | |
| --- | --- | --- |
| `COINGECKO_API_KEY` | | Required |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | Use `HOST=0.0.0.0` in a container |
| `DATA_DIR` | `data` | Where races are saved |
| `SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | For the Monkey's block hash |
| `RACE_SECONDS`, `PADDOCK_SECONDS` | `180`, `60` | |
| `SETTLE_TIMEOUT_SECONDS` | `180` | Longest wait for trades after the finish |
| `MAX_RACES_PER_DAY` | `60` | Across all callers, UTC day |
| `MAX_CALLS_PER_IP_PER_HOUR` | `4` | Races started per address |
| `MAX_CREDITS_PER_DAY` | `15000` | No new races past this, UTC day |
| `MAX_STREAMS_PER_IP` | `10` | Open live pages per address; more fall back to polling |
| `AUTO_RACE_MINUTES` | `0` | Start a race every N minutes; 0 means only on call |
| `TRUST_PROXY` | | Set to `1` behind one reverse proxy: the client address is then the last `X-Forwarded-For` entry |
| `MIN_RESERVE_USD`, `MIN_TX_HOUR`, `MIN_BUYERS_HOUR`, `MIN_SELLERS_HOUR`, `MAX_BUYER_SELLER_RATIO` | `10000`, `100`, `20`, `20`, `10` | Field rules |

## Code

- `src/field.js` picks the field and scores form.
- `src/race.js` runs the race: paddock, bell, frames, photo finish, result.
- `src/settle.js` turns trade tapes into the official result.
- `src/stream.js` is the WebSocket price stream with a REST fallback.
- `src/solana.js` reads the finalized block for the Monkey.
- `src/server.js` serves the page, the JSON API and server-sent events.
- `public/` is the page: plain HTML, CSS and JavaScript, no build step.

## Licence

MIT
