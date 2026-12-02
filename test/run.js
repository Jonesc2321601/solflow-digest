import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { poolRow, summariseTrades } from "../src/gecko.js";
import { buildFlow, byToken, byVenue, depthChange, newPoolStats, withBaseline, round } from "../src/digest.js";
import { renderHtml, usd, minutes, esc, pctPoints } from "../src/render.js";
import { parseArgs, loadBaseline, listArchive } from "../src/cli.js";

const trade = (kind, volumeUsd, at, from = "0xabc", anomalous = false) => ({ kind, volumeUsd, at, from, anomalous });

test("summariseTrades nets buys against sells and keeps the window", () => {
  const trades = [
    trade("buy", 100, "2026-12-02T10:00:00.000Z"),
    trade("buy", 300, "2026-12-02T10:05:00.000Z"),
    trade("sell", 50, "2026-12-02T10:10:00.000Z"),
    trade("sell", 25, "2026-12-02T10:15:00.000Z", "0xdef"),
    trade("buy", 999, "2026-12-02T10:16:00.000Z", "0xaaa", true),
  ];
  const s = summariseTrades(trades);
  assert.equal(s.trades, 4);
  assert.equal(s.dropped, 1);
  assert.equal(s.buyUsd, 400);
  assert.equal(s.sellUsd, 75);
  assert.equal(s.netUsd, 325);
  assert.equal(s.buyCount, 2);
  assert.equal(s.sellCount, 2);
  assert.equal(s.wallets, 2);
  assert.equal(s.windowMinutes, 15);
  assert.equal(s.medianTradeUsd, 100);
  assert.equal(s.largestTradeUsd, 300);
  assert.equal(round(s.netPerMinuteUsd, 3), 21.667);
});

test("summariseTrades reports no window when every trade lacks a time", () => {
  const s = summariseTrades([trade("buy", 10, null)]);
  assert.equal(s.windowMinutes, null);
  assert.equal(s.netPerMinuteUsd, null);
  assert.equal(s.from, null);
});

test("poolRow maps the fields the digest depends on", () => {
  const row = poolRow({
    id: "solana_58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
    attributes: {
      address: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
      name: "SOL / USDC",
      pool_created_at: "2024-01-01T00:00:00Z",
      base_token_price_usd: "143.21",
      reserve_in_usd: "18897995.1428",
      volume_usd: { h24: "4189955.2", h1: "180000" },
      transactions: { h24: { buys: 900, sells: 800, buyers: 400, sellers: 380 } },
      price_change_percentage: { h24: "-1.4" },
    },
    relationships: { base_token: { data: { id: "solana_So11111111111111111111111111111111111111112" } }, dex: { data: { id: "raydium" } } },
  });
  assert.equal(row.address, "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2");
  assert.equal(row.baseToken, "So11111111111111111111111111111111111111112");
  assert.equal(row.dex, "raydium");
  assert.equal(row.priceUsd, 143.21);
  assert.equal(row.volume24h, 4189955.2);
  assert.equal(row.buys24h, 900);
  assert.equal(row.change.h24, -1.4);
});

test("buildFlow turns a tape into pressure and net, with no division by zero", () => {
  const pool = { address: "p1", name: "AAA / SOL", dex: "orca", priceUsd: 1, change: { h24: 5 }, reserveUsd: 1000, volume24h: 5000 };
  const flow = buildFlow(pool, summariseTrades([trade("buy", 850, "2026-12-02T10:00:00Z"), trade("sell", 150, "2026-12-02T10:01:00Z")]));
  assert.equal(flow.netUsd, 700);
  assert.equal(flow.pressure, 0.7);
  assert.equal(flow.reserveUsd, 1000);
  const silent = buildFlow(pool, summariseTrades([]));
  assert.equal(silent.pressure, null);
  assert.equal(silent.netUsd, 0);
});

test("buildFlow normalises a short tape so pools are comparable", () => {
  const pool = { address: "p1", name: "AAA / SOL", dex: "orca", priceUsd: 1, change: { h24: 0 }, reserveUsd: 500, volume24h: 9000 };
  const fast = buildFlow(
    pool,
    summariseTrades([trade("buy", 600, "2026-12-02T10:00:00Z"), trade("buy", 600, "2026-12-02T10:10:00Z")]),
  );
  assert.equal(fast.netUsd, 1200);
  assert.equal(fast.tapeWindowMinutes, 10);
  assert.equal(fast.netPerHourUsd, 7200);
  const silent = buildFlow(pool, summariseTrades([]));
  assert.equal(silent.netPerHourUsd, null);
});

test("byVenue sums the tape per venue and gives each a share", () => {
  const rows = byVenue([
    { dex: "orca", buyUsd: 300, sellUsd: 100, netUsd: 200, trades: 10 },
    { dex: "orca", buyUsd: 100, sellUsd: 100, netUsd: 0, trades: 4 },
    { dex: "raydium", buyUsd: 50, sellUsd: 450, netUsd: -400, trades: 6 },
  ]);
  assert.equal(rows[0].dex, "orca");
  assert.equal(rows[0].pools, 2);
  assert.equal(rows[0].netUsd, 200);
  assert.equal(rows[0].share, 0.545);
  assert.equal(rows[1].dex, "raydium");
  assert.equal(rows[1].netUsd, -400);
  assert.equal(rows[1].pressure, -0.8);
});

test("byToken adds a token's pools together and drops noise", () => {
  const rows = byToken([
    { baseToken: "mint1", name: "AAA / SOL", netUsd: 900, volume24h: 5000, reserveUsd: 800, changeH24: 2 },
    { baseToken: "mint1", name: "AAA / USDC", netUsd: -400, volume24h: 3000, reserveUsd: 4000, changeH24: null },
    { baseToken: "mint2", name: "BBB / SOL", netUsd: 12, volume24h: 200, reserveUsd: 100, changeH24: null },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token, "mint1");
  assert.equal(rows[0].pools, 2);
  assert.equal(rows[0].netUsd, 500);
  assert.equal(rows[0].deepestUsd, 4000);
  assert.equal(rows[0].changeH24, 2);
});

test("newPoolStats counts a pool as held only when depth survives its own volume", () => {
  const stats = newPoolStats([
    { reserveUsd: 50_000, volume24h: 100_000 },
    { reserveUsd: 900, volume24h: 400_000 },
    { reserveUsd: null, volume24h: 10_000 },
    { reserveUsd: 0, volume24h: 5 },
  ]);
  assert.equal(stats.pools, 4);
  assert.equal(stats.measured, 3);
  assert.equal(stats.survivors, 1);
  assert.equal(stats.survivalRate, 0.333);
  assert.equal(newPoolStats([]).survivalRate, null);
});

test("depthChange needs a baseline and says nothing without one", () => {
  const pool = { address: "p1", name: "AAA / SOL", reserveUsd: 1200 };
  assert.equal(depthChange(pool, null), null);
  const change = depthChange(pool, { pools: [{ pool: "p1", reserveUsd: 1000 }] });
  assert.equal(change.deltaUsd, 200);
  assert.equal(change.deltaPct, 20);
  assert.equal(depthChange(pool, { pools: [{ pool: "p2", reserveUsd: 1000 }] }), null);
});

test("withBaseline marks a first run instead of inventing movers", () => {
  const digest = { inflow: [{ pool: "p1", name: "AAA", reserveUsd: 1200 }], outflow: [], finishedAt: "2026-12-02T11:00:00Z" };
  const first = withBaseline(digest, null);
  assert.equal(first.depthMovers, null);
  assert.equal(first.baseline, null);
  const second = withBaseline(digest, { finishedAt: "2026-12-01T11:00:00Z", pools: [{ pool: "p1", reserveUsd: 900 }] });
  assert.equal(second.baseline.pools, 1);
  assert.equal(second.depthMovers.length, 1);
  assert.equal(second.depthMovers[0].now, 1200);
  assert.equal(second.depthMovers[0].deltaUsd, 300);
});

test("renderHtml prints the numbers it was given and escapes names", () => {
  const digest = {
    schema: "solflow-digest/v1",
    network: "solana",
    startedAt: "2026-12-02T10:00:00Z",
    finishedAt: "2026-12-02T10:05:00Z",
    source: { pools: "https://example/pools", trades: "https://example/trades" },
    coverage: { poolsRequested: 2, tapesRead: 2, tapesFailed: 0, failures: [] },
    totals: { poolsRanked: 2, netUsd: 1234.5, grossTapeVolumeUsd: 9000, missing: 0 },
    inflow: [{ pool: "p1", name: "AAA <script> / SOL", dex: "orca", netUsd: 800, pressure: 0.4, reserveUsd: 50000, volume24h: 20000, trades: 300, tapeWindowMinutes: 12, changeH24: 3.2 }],
    outflow: [],
    pressure: [],
    newPools: [],
    missing: [],
    depthMovers: null,
    baseline: null,
  };
  const html = renderHtml(digest, { archive: [{ date: "2026-12-01", file: "2026-12-01.html" }] });
  assert.ok(html.includes("Solana flow digest · 2026-12-02"));
  assert.ok(html.includes("$1.2k"));
  assert.ok(html.includes("AAA &lt;script&gt; / SOL"));
  assert.ok(!html.includes("<script> / SOL"));
  assert.ok(html.includes("no baseline to compare depth against"));
  assert.ok(html.includes("2026-12-01.html"));
  assert.ok(html.includes("What this page cannot see"));
  assert.ok(html.includes("GeckoTerminal"));
});

test("formatters stay readable", () => {
  assert.equal(usd(2_500_000), "$2.50M");
  assert.equal(usd(-3000, { sign: true }), "-$3.0k");
  assert.equal(usd(120, { sign: true }), "+$120");
  assert.equal(usd(null), "no data");
  assert.equal(minutes(150), "2.5 h");
  assert.equal(pctPoints(-1.44), "-1.4%");
  assert.equal(esc("<b>&"), "&lt;b&gt;&amp;");
});

test("a depth the index reports as zero becomes no data, not a zero", () => {
  const pool = { address: "p1", name: "MEME / SOL", dex: "pumpswap", reserveUsd: 0, volume24h: 34_000_000, change: { h24: 910 } };
  const flow = buildFlow(pool, summariseTrades([trade("buy", 10, "2026-12-02T10:00:00Z")]));
  assert.equal(flow.reserveUsd, null);
  const html = renderHtml(
    {
      schema: "solflow-digest/v1",
      network: "solana",
      startedAt: "2026-12-02T10:00:00Z",
      finishedAt: "2026-12-02T10:05:00Z",
      source: { pools: "p", trades: "t" },
      coverage: { tapesFailed: 0, failures: [] },
      totals: { poolsRanked: 1, netUsd: 10, grossTapeVolumeUsd: 10, missing: 0 },
      inflow: [flow],
      outflow: [],
      pressure: [],
      newPools: [],
      missing: [],
      depthMovers: null,
      baseline: null,
    },
    { archive: [] },
  );
  assert.ok(html.includes("no data"));
});

test("--from is parsed so a saved digest can be re-rendered", () => {
  assert.equal(parseArgs(["--from", "out/digest.json"]).from, "out/digest.json");
  assert.equal(parseArgs(["--from=x.json"]).from, "x.json");
});

test("parseArgs reads the flags it documents", () => {
  assert.equal(parseArgs(["--pools", "12"]).pools, 12);
  assert.equal(parseArgs(["--out=docs"]).out, "docs");
  assert.equal(parseArgs(["--json"]).json, true);
  assert.throws(() => parseArgs(["--nope"]), /unknown argument/);
});

test("loadBaseline picks the newest file older than today", async () => {
  const dir = await mkdtemp(join(tmpdir(), "solflow-"));
  const archive = join(dir, "archive");
  await mkdir(archive, { recursive: true });
  await writeFile(join(archive, "2026-11-30.json"), JSON.stringify({ finishedAt: "nov30", pools: [] }), "utf8");
  await writeFile(join(archive, "2026-12-01.json"), JSON.stringify({ finishedAt: "dec01", pools: [] }), "utf8");
  await writeFile(join(archive, "2026-12-02.json"), JSON.stringify({ finishedAt: "today", pools: [] }), "utf8");
  const baseline = await loadBaseline(archive, "2026-12-02");
  assert.equal(baseline.finishedAt, "dec01");
  assert.equal(await loadBaseline(join(dir, "missing"), "2026-12-02"), null);
});

test("listArchive returns dated pages newest first", async () => {
  const dir = await mkdtemp(join(tmpdir(), "solflow-"));
  await writeFile(join(dir, "2026-12-01.html"), "a", "utf8");
  await writeFile(join(dir, "2026-12-02.html"), "b", "utf8");
  await writeFile(join(dir, "index.html"), "c", "utf8");
  const list = await listArchive(dir);
  assert.deepEqual(list.map((x) => x.date), ["2026-12-02", "2026-12-01"]);
});
