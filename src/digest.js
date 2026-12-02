// Turn the trade tapes into the rankings the digest is made of. Every number keeps
// the source it came from, and a pool whose tape could not be read is listed as
// missing instead of being ranked at zero.
import { fetchNewPools, fetchPoolPage, fetchTrades, summariseTrades } from "./gecko.js";

const DAY_MS = 24 * 3600 * 1000;

export function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function ageHours(iso, now) {
  if (!iso) return null;
  const then = Date.parse(iso);
  return Number.isFinite(then) ? Math.max(0, (now - then) / 3_600_000) : null;
}

// Net cash flow per pool over the tape, plus the two normalisations that make pools
// of different traffic comparable: pressure (net over gross) and net per hour.
// The index reports a near-zero reserve (often a fraction of a cent) for pools whose
// reserves it cannot price, and a pool that traded thirty million dollars in a day does
// not have two millionths of a dollar of depth. Anything under a dollar becomes "no
// data" here so the page never prints a number it cannot stand behind.
function reportedDepth(value) {
  return Number.isFinite(value) && value >= 1 ? value : null;
}

export function buildFlow(pool, summary) {
  const gross = summary.buyUsd + summary.sellUsd;
  const hours = summary.windowMinutes && summary.windowMinutes > 0 ? summary.windowMinutes / 60 : null;
  return {
    pool: pool.address,
    name: pool.name,
    dex: pool.dex,
    baseToken: pool.baseToken,
    priceUsd: pool.priceUsd,
    changeH24: pool.change?.h24 ?? null,
    reserveUsd: reportedDepth(pool.reserveUsd),
    volume24h: pool.volume24h,
    buyUsd: round(summary.buyUsd),
    sellUsd: round(summary.sellUsd),
    netUsd: round(summary.netUsd),
    netPerHourUsd: hours ? round(summary.netUsd / hours) : null,
    pressure: gross > 0 ? round(summary.netUsd / gross, 3) : null,
    buyCount: summary.buyCount,
    sellCount: summary.sellCount,
    wallets: summary.wallets,
    medianTradeUsd: round(summary.medianTradeUsd),
    largestTradeUsd: round(summary.largestTradeUsd),
    tapeWindowMinutes: summary.windowMinutes === null ? null : round(summary.windowMinutes, 1),
    tapeFrom: summary.from,
    tapeTo: summary.to,
    trades: summary.trades,
    droppedTrades: summary.dropped,
  };
}

// Depth change needs a baseline. The first run has none, so it says so and the next
// run compares against this file.
export function depthChange(pool, previous) {
  const key = pool.address ?? pool.pool ?? null;
  const before = previous?.pools?.find((p) => p.pool === key)?.reserveUsd ?? null;
  if (before === null || key === null || !Number.isFinite(pool.reserveUsd)) return null;
  const delta = pool.reserveUsd - before;
  return {
    pool: key,
    name: pool.name ?? null,
    before: round(before),
    now: round(pool.reserveUsd),
    deltaUsd: round(delta),
    deltaPct: before > 0 ? round((delta / before) * 100, 1) : null,
  };
}

// Per venue: how much of the tape each DEX actually carried, and whether it took in
// or gave out money. One pool is a data point; forty pools across six venues is a map.
export function byVenue(flows) {
  const map = new Map();
  for (const row of flows) {
    const key = row.dex ?? "unknown";
    const entry = map.get(key) ?? { dex: key, pools: 0, buyUsd: 0, sellUsd: 0, netUsd: 0, trades: 0 };
    entry.pools += 1;
    entry.buyUsd += row.buyUsd ?? 0;
    entry.sellUsd += row.sellUsd ?? 0;
    entry.netUsd += row.netUsd ?? 0;
    entry.trades += row.trades ?? 0;
    map.set(key, entry);
  }
  const total = [...map.values()].reduce((sum, e) => sum + e.buyUsd + e.sellUsd, 0);
  return [...map.values()]
    .map((e) => ({
      ...e,
      buyUsd: round(e.buyUsd),
      sellUsd: round(e.sellUsd),
      netUsd: round(e.netUsd),
      share: total > 0 ? round((e.buyUsd + e.sellUsd) / total, 3) : null,
      pressure: e.buyUsd + e.sellUsd > 0 ? round(e.netUsd / (e.buyUsd + e.sellUsd), 3) : null,
    }))
    .sort((a, b) => (b.buyUsd + b.sellUsd) - (a.buyUsd + a.sellUsd));
}

// Per token: a token can trade in six pools and the money can move between them, so
// the token total is the number a reader actually wants.
export function byToken(flows) {
  const map = new Map();
  for (const row of flows) {
    const key = row.baseToken ?? row.name ?? "unknown";
    const entry = map.get(key) ?? { token: key, name: row.name, pools: 0, netUsd: 0, volume24h: 0, deepestUsd: 0, changeH24: null };
    entry.pools += 1;
    entry.netUsd += row.netUsd ?? 0;
    entry.volume24h += row.volume24h ?? 0;
    entry.deepestUsd = Math.max(entry.deepestUsd, row.reserveUsd ?? 0);
    if (entry.changeH24 === null && row.changeH24 !== null) entry.changeH24 = row.changeH24;
    map.set(key, entry);
  }
  return [...map.values()]
    .map((e) => ({ ...e, netUsd: round(e.netUsd), volume24h: round(e.volume24h), deepestUsd: round(e.deepestUsd) }))
    .filter((e) => e.pools > 1 || Math.abs(e.netUsd ?? 0) >= 500)
    .sort((a, b) => Math.abs(b.netUsd ?? 0) - Math.abs(a.netUsd ?? 0))
    .slice(0, 10);
}

// A new pool either keeps depth or it does not. Survival here means depth is still at
// least a tenth of the volume it traded in its first day.
export function newPoolStats(newPools) {
  const withDepth = newPools.filter((p) => Number.isFinite(p.reserveUsd) && Number.isFinite(p.volume24h));
  const survivors = withDepth.filter((p) => p.reserveUsd >= Math.max(1_000, 0.1 * p.volume24h));
  return {
    pools: newPools.length,
    measured: withDepth.length,
    survivors: survivors.length,
    survivalRate: withDepth.length ? round(survivors.length / withDepth.length, 3) : null,
  };
}

export async function collectDigest(cfg, { now = Date.now(), log = () => {} } = {}) {
  const startedAt = new Date(now).toISOString();
  const coverage = { poolsRequested: 0, tapesRead: 0, tapesFailed: 0, failures: [] };

  log(`reading the pool board on ${cfg.network}`);
  const board = [];
  for (let page = 1; page <= cfg.boardPages; page += 1) {
    try {
      const { rows } = await fetchPoolPage(cfg, { page });
      board.push(...rows);
    } catch (error) {
      coverage.failures.push(`pools page ${page}: ${error.message}`);
    }
  }
  const ranked = board
    .filter((p) => p.address && Number.isFinite(p.volume24h))
    .sort((a, b) => b.volume24h - a.volume24h)
    .slice(0, cfg.topPools);
  coverage.poolsRequested = ranked.length;

  const flows = [];
  const missing = [];
  coverage.tapeMs = [];
  for (const pool of ranked) {
    const t0 = Date.now();
    const label = (pool.name ?? pool.address).slice(0, 46);
    try {
      const { trades } = await fetchTrades(cfg, pool.address);
      const ms = Date.now() - t0;
      coverage.tapeMs.push(ms);
      flows.push(buildFlow(pool, summariseTrades(trades)));
      coverage.tapesRead += 1;
      log(`  tape ${label} · ${trades.length} trades · ${(ms / 1000).toFixed(1)}s`);
    } catch (error) {
      const ms = Date.now() - t0;
      coverage.tapesFailed += 1;
      coverage.failures.push(`${pool.name ?? pool.address} after ${(ms / 1000).toFixed(1)}s: ${error.message}`);
      missing.push({ pool: pool.address, name: pool.name, reason: error.message });
      log(`  tape ${label} · failed in ${(ms / 1000).toFixed(1)}s · ${error.message}`);
    }
  }
  if (coverage.tapeMs.length) {
    const sorted = coverage.tapeMs.slice().sort((a, b) => a - b);
    coverage.tapeMsMedian = sorted[Math.floor(sorted.length / 2)];
    coverage.tapeMsTotal = coverage.tapeMs.reduce((a, b) => a + b, 0);
  }

  log("reading new pools");
  const fresh = [];
  for (let page = 1; page <= cfg.newPoolPages; page += 1) {
    try {
      const { rows } = await fetchNewPools(cfg, { page });
      fresh.push(...rows);
    } catch (error) {
      coverage.failures.push(`new_pools page ${page}: ${error.message}`);
    }
  }
  const newPools = fresh
    .filter((p) => {
      const age = ageHours(p.createdAt, now);
      return age !== null && age <= 24;
    })
    .map((p) => ({
      pool: p.address,
      name: p.name,
      dex: p.dex,
      ageHours: round(ageHours(p.createdAt, now), 1),
      reserveUsd: p.reserveUsd,
      volume24h: p.volume24h,
      buys24h: p.buys24h,
      sells24h: p.sells24h,
      survived: Number.isFinite(p.reserveUsd) && Number.isFinite(p.volume24h)
        ? round(p.reserveUsd >= Math.max(1_000, 0.1 * p.volume24h))
        : null,
    }))
    .sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));

  const byNet = flows.slice().sort((a, b) => (b.netUsd ?? 0) - (a.netUsd ?? 0));
  const byRate = flows
    .filter((f) => f.netPerHourUsd !== null)
    .slice()
    .sort((a, b) => Math.abs(b.netPerHourUsd) - Math.abs(a.netPerHourUsd));
  const totalNet = flows.reduce((sum, f) => sum + (f.netUsd ?? 0), 0);
  const totalVolume = flows.reduce((sum, f) => sum + (f.buyUsd ?? 0) + (f.sellUsd ?? 0), 0);

  return {
    schema: "solflow-digest/v1",
    network: cfg.network,
    startedAt,
    finishedAt: new Date().toISOString(),
    source: {
      pools: `https://api.geckoterminal.com/api/v2/networks/${cfg.network}/pools?page=1..${cfg.boardPages}&sort=h24_volume_usd_desc`,
      newPools: `https://api.geckoterminal.com/api/v2/networks/${cfg.network}/new_pools?page=1..${cfg.newPoolPages}`,
      trades: `https://api.geckoterminal.com/api/v2/networks/${cfg.network}/pools/{pool}/trades`,
      licence: "GeckoTerminal public API, attribution as their terms ask",
    },
    coverage,
    totals: {
      poolsRanked: flows.length,
      netUsd: round(totalNet),
      grossTapeVolumeUsd: round(totalVolume),
      missing: missing.length,
    },
    inflow: byNet.slice(0, 8),
    outflow: byNet.slice(-8).reverse().filter((row) => (row.netUsd ?? 0) < 0),
    fastest: byRate.slice(0, 6),
    pressure: flows
      .filter((f) => (f.buyUsd + f.sellUsd) >= 5_000 && f.pressure !== null)
      .sort((a, b) => Math.abs(b.pressure) - Math.abs(a.pressure))
      .slice(0, 8),
    venues: byVenue(flows),
    tokens: byToken(flows),
    flows,
    newPools: newPools.slice(0, 12),
    newPoolStats: newPoolStats(newPools),
    missing,
  };
}

export function withBaseline(digest, previous) {
  if (!previous?.pools) return { ...digest, depthMovers: null, baseline: null };
  const universe = Array.isArray(digest.flows) && digest.flows.length
    ? digest.flows
    : digest.inflow.concat(digest.outflow);
  const movers = universe
    .map((row) => depthChange(row, previous))
    .filter(Boolean)
    .sort((a, b) => Math.abs(b.deltaUsd) - Math.abs(a.deltaUsd))
    .slice(0, 6);
  return {
    ...digest,
    depthMovers: movers,
    baseline: { takenAt: previous.finishedAt ?? null, pools: previous.pools.length },
  };
}

export { DAY_MS };