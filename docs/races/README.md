# Recorded races

28 races the app saved, one JSON file each: 4 on 6 Dec 2026 and 24 on 13 Dec 2026. They replay on the hosted site, for example https://derby.darkarbs.com/race/20261213-031906-9e6f. To replay them on your own machine with no key, run `npm run replay`, which copies them into `data/races/` (see Run it in the main README).

Each file is one race: `runners` (the field, with each card's data and `form.score`), `favouriteLane`, `monkey` (`lane`, `slot`, `blockhash`), `frames` (one a second: ms after the bell, then each lane's live % since the bell), and `result` (`places`, `pct`, and for each runner the pinned `start` and `finish` trades, with the Solana signature in `tx`, or `source: "feed"`).

- 6 Dec: four races, each called by hand. The first (`20261206-042125-d7b7`) was a 90-second test race with a 15-second paddock; the other three ran the default 3 minutes.
- 13 Dec: 24 races of 3 minutes on one local server, with `AUTO_RACE_MINUTES=20` and `MAX_RACES_PER_DAY=24`. The first (`20261213-031906-9e6f`) was called by hand at 03:19 UTC. The server's timer started the other 23, every 20 minutes from 03:39 to 10:59 UTC.

Pools, tokens, prices, trades and wallets: Powered by [Coingecko API](https://www.coingecko.com/en/api/). The Monkey's block slot and hash were read from Solana over JSON-RPC.

On 12 Dec 2026 a test click by the screenshot script was removed from `20261206-042844-b376.json` (its `picks` and the crowd fields of its result). Places and prices are unchanged. No one else has picked in these races.
