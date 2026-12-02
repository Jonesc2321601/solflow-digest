# solflow-digest

A daily snapshot of where money moved on Solana, built from the trade tape of the busiest pools.

Run it once a day. It reads the pool board, opens the trades of each pool, and writes three things: a JSON file with every number, a static HTML page with no JavaScript, and a dated copy in an archive. The next run compares pool depths against the previous archive file and reports what moved.

One run reads 24 to 40 pools. Each tape is one request, spaced 2.5 seconds apart to stay inside the public rate limit. On a home connection a single tape took between 4 and 27 seconds, so a full run took five minutes; the run prints each pool's own time as it goes.

Live page: <https://jonesc2321601.github.io/solflow-digest/>

Demo video: <https://jonesc2321601.github.io/solflow-digest/demo.mp4> (35 seconds, no audio)

The numbers behind that page: [digest.json](https://jonesc2321601.github.io/solflow-digest/digest.json)

## Why a daily file instead of a dashboard

A dashboard shows you a number and forgets it. A dated file can be diffed. After a week the archive answers questions a live view cannot: did depth on a pool hold the day its net flow turned, how many pools created in the last day still had depth the next morning, which venue kept the tape when the volume moved.

## Quick start

Requires Node 22.18 or newer. No dependencies.

```
node src/cli.js --pools 24 --out docs --archive archive
node test/run.js
```

Flags:

| flag | meaning |
|---|---|
| `--pools N` | how many pools to read tapes for (default 24, one request each) |
| `--out DIR` | where `index.html` and `digest.json` go (default `out`) |
| `--archive DIR` | where dated copies go (default `archive`) |
| `--json` | print the digest to stdout instead of writing files |
| `--help` | print usage |

Environment (all optional, `.env` beside the working directory is read too):

| key | default | meaning |
|---|---|---|
| `SOLANA_NETWORK` | `solana` | network slug for the API |
| `BOARD_PAGES` | `2` | pages of the pool board to read before picking the busiest pools |
| `TOP_POOLS` | `24` | cap on pools with a tape read |
| `GECKO_MIN_INTERVAL_MS` | `2200` | gap between requests, sized to stay inside the public rate limit |
| `NEW_POOL_PAGES` | `2` | pages of new pools to read |
| `OUT_DIR` / `ARCHIVE_DIR` | `out` / `archive` | output paths |
| `CG_PROXY` | empty | optional URL prefix for every request, for networks that block the API |
| `HTTP_TIMEOUT_MS` | `20000` | per request timeout |

Exit codes: 0 the digest was written, 1 a usage error, 2 some tapes could not be read (the page still gets written and names them).

## What each column means

- **Net flow**: buys minus sells in USD inside that pool's own tape window.
- **Net / hour**: the same number divided by the window. A pool whose three hundred trades cover four minutes and a pool whose three hundred trades cover nineteen hours are not comparable as raw totals. This column is what makes them comparable.
- **Pressure**: net flow divided by gross tape volume. One whale and fifty small traders can move the same dollar amount; pressure tells them apart.
- **Depth**: pool reserves in USD as the index reports them. A pool the index cannot price reports zero reserves, and a pool that traded thirty million dollars does not have zero dollars of depth, so this column prints `no data` rather than a zero it cannot defend.
- **Tape window**: the time span covered by the three hundred most recent trades. It is a property of the pool's traffic, not a fixed lookback.
- **Depth vs volume** (new pools): `held` when depth is still at least a tenth of the first day's volume, `thinned` when it is not.
- **Venue share**: that DEX's share of the total tape volume read in this run.

## How the Coingecko API is used

Every number on the page comes from GeckoTerminal, CoinGecko's on-chain data API, and no API key is needed:

| endpoint | what it gives |
|---|---|
| `GET /api/v2/networks/{network}/pools?page=N&sort=h24_volume_usd_desc` | the pool board: reserve, 24h volume, 24h buy and sell counts, price change, creation time, token mints, DEX |
| `GET /api/v2/networks/{network}/new_pools?page=N` | pools created in the last day, same shape |
| `GET /api/v2/networks/{network}/pools/{pool}/trades` | the most recent 300 trades: side, USD size, wallet, block time, anomaly flag |

Attribution follows their terms: the footer of every page names GeckoTerminal and links the endpoints used.

## How Solana is used

The digest is scoped to one Solana network and the tokens that trade there. Token mints, pool addresses and DEX names come from the API as Solana addresses, so a row can be checked against any Solana explorer by its pool address. The page links each pool to GeckoTerminal's Solana view.

The tool makes no Solana RPC calls. Everything it reports is read from the index, and the page says so: pool depth is what the index measured, not what a validator would return this second.

## What it refuses to do

- Report a pool whose tape failed as zero flow. It goes into the failed reads list and into `coverage.tapesFailed`.
- Present a dollar total with no window. Every flow number carries the tape window that produced it.
- Compare depth without a baseline. The first run says there is no baseline and prints nothing for depth change.
- Hide the anomaly filter. Trades the index flags as anomalous are dropped, and the count is in the JSON.

## Files

```
src/gecko.js    reading the board, the new pools and the tapes, with request pacing
src/digest.js   turning tapes into flows, venue and token totals, new-pool survival
src/render.js   the static page
src/cli.js      flags, baseline lookup, writing index.html plus the archive
test/run.js     15 assertions over the maths and the page
```

## Test

```
node test/run.js
```

The assertions cover netting buys against sells, dropping anomalous trades, window handling when timestamps are missing, pressure when a pool has no tape, net per hour normalisation, venue and token aggregation, new-pool survival, depth change with and without a baseline, and that the page escapes a pool name containing markup.

## Licence

MIT. See `LICENSE`.