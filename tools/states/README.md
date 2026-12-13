# State harness

Shows every state of the page without a Coingecko key or any network call. The page's files are served exactly as the app serves them (`src/static.js`, the same headers and CSP). The API and the event stream are played from the recorded races in `docs/races/`.

| File | What it does |
|---|---|
| `harness.mjs` | The fake server: `/api/state`, `/api/events`, `/api/pick`, `/api/race`, `/api/races`, `/api/stats`, and `POST /__state` to switch states. |
| `serve.mjs` | Runs the harness for a look by hand. |
| `check.mjs` | Opens every state in headless Chromium and writes screenshots and a report. |

## Look by hand

```sh
node tools/states/serve.mjs --port 4580 --state paddock
# open http://127.0.0.1:4580/, then switch states:
curl -X POST -H 'content-type: application/json' -d '{"name":"photo"}' http://127.0.0.1:4580/__state
curl http://127.0.0.1:4580/__states   # the list
```

A new state starts its clock when you switch to it, so reload the page after switching.

To open a state as a visitor who already picked a horse, add the pick to the crowd with `{"name":"photo","overrides":{"pick":8}}` and set `derby.picks` in the page's local storage to `{"<race id>":8}`. The reply to `/__state` gives the race id.

## States

| State | What the page shows |
|---|---|
| `idle` | The latest replay plays; Call the next race works and starts a race on the harness |
| `idle-replay-only` | The same, and the button reads "Replays only: no API key on this server" |
| `idle-daily-cap` | The same, and the button reads "No more races today" |
| `gathering` | The empty track while the next field is picked |
| `paddock` | The pick screen, 50 s to the bell, with picks on three horses |
| `bell` | The pick screen with 6 s left, then the 3-2-1 and the start |
| `running` | The race 75 s in, a frame a second |
| `photo` | The last 6 s of the race, then a long photo finish with the trade API 45 s behind |
| `photo-reading` | The photo finish with 5 of 8 pools read |
| `result` | The photo finish ends and the official result comes in |
| `result-open` | A page opened on a race that has its result |
| `dead-heat` | Two horses share 1st |
| `void` | A race that does not count: too few prices came back |
| `five-runners`, `five-paddock` | Five runners, the Monkey drawn on the server |
| `no-price`, `no-price-result` | A runner with no price all race |

Live races are played from race `20261206-042844-b376`, and the result states also from `20261206-053821-1646`. The five-runner, no-price and dead-heat states change a copy of a recorded race (fewer lanes, one lane's prices removed, the runner-up's % set to the winner's) and work out the places again with the engine's own `placings()`. Their numbers are test data, not a real race.

## Browser checks

`check.mjs` runs the harness and the real server (`src/server.js` with `COINGECKO_API_KEY=replay-only` and a scratch copy of `docs/races/`), then opens each state at 1440x900 (DPR 2) and 390x844 (DPR 3). It records console errors, CSP violations, failed requests, every host the page asks, sideways scrolling, frame rates (also with the CPU slowed 4x) and the bytes of a first visit. Token logos are blocked unless you pass `--logos`. It passes with no errors, no violations and no host other than this server and the logo host.

playwright-core is not a dependency of the app. Install it in a folder outside the repo:

```sh
mkdir -p ~/derby-pw && cd ~/derby-pw && npm i playwright-core && npx playwright-core install chromium
cd - && PW_DIR=~/derby-pw node tools/states/check.mjs --out /tmp/derby-shots
```

Options: `--only <regex>` runs some cases, `--skip-perf` skips the frame rates and the payload, `--port` and `--real-port` set the two ports (4580 and 4581), and `CHROME=<path>` uses another Chromium build. Screenshots go to `tools/states/shots/` unless `--out` is given; that folder is not committed.
