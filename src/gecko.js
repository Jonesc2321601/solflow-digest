// GeckoTerminal client. One request per pool for the trade tape, one per page for the
// pool board. Calls are spaced, because a 429 costs more time than the spacing will.
import { getJson } from "./http.js";

export const HOST = "https://api.geckoterminal.com/api/v2";

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// Block timestamps arrive as epoch seconds or as an ISO string depending on the
// endpoint, so both shapes are accepted instead of trusting one.
function iso(seconds) {
  if (typeof seconds === "string" && !/^\d+$/.test(seconds)) {
    const parsed = Date.parse(seconds);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  const n = Number(seconds);
  return Number.isFinite(n) ? new Date(n * 1000).toISOString() : null;
}

let lastCallAt = 0;
async function paced(cfg, run) {
  const gap = cfg.minIntervalMs ?? 2500;
  const wait = lastCallAt + gap - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  try {
    return await run();
  } finally {
    lastCallAt = Date.now();
  }
}

function request(cfg, url) {
  return paced(cfg, () =>
    getJson(url, { proxy: cfg.proxy, timeoutMs: cfg.timeoutMs, attempts: 4, label: url }),
  );
}

export function poolRow(row) {
  const a = row?.attributes || {};
  const base = row?.relationships?.base_token?.data?.id || null;
  return {
    address: a.address || (row?.id || "").replace(/^.*_/, "") || null,
    name: a.name || null,
    dex: row?.relationships?.dex?.data?.id || null,
    baseToken: base ? base.replace(/^.*_/, "") : null,
    createdAt: a.pool_created_at || null,
    priceUsd: num(a.base_token_price_usd),
    change: {
      m5: num(a.price_change_percentage?.m5),
      h1: num(a.price_change_percentage?.h1),
      h6: num(a.price_change_percentage?.h6),
      h24: num(a.price_change_percentage?.h24),
    },
    reserveUsd: num(a.reserve_in_usd),
    volume24h: num(a.volume_usd?.h24),
    volume1h: num(a.volume_usd?.h1),
    buys24h: num(a.transactions?.h24?.buys),
    sells24h: num(a.transactions?.h24?.sells),
    buyers24h: num(a.transactions?.h24?.buyers),
    sellers24h: num(a.transactions?.h24?.sellers),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
  };
}

export async function fetchPoolPage(cfg, { page = 1, sort = "h24_volume_usd_desc" } = {}) {
  const url = `${HOST}/networks/${cfg.network}/pools?page=${page}&sort=${sort}`;
  const payload = await request(cfg, url);
  const rows = Array.isArray(payload?.data) ? payload.data.map(poolRow) : [];
  return { rows, url };
}

export async function fetchNewPools(cfg, { page = 1 } = {}) {
  const url = `${HOST}/networks/${cfg.network}/new_pools?page=${page}`;
  const payload = await request(cfg, url);
  const rows = Array.isArray(payload?.data) ? payload.data.map(poolRow) : [];
  return { rows, url };
}

// The trade tape carries what the pool board cannot: which side each trade was, and
// who sent it. `kind` is the DEX's own label, so it is trusted as given.
export async function fetchTrades(cfg, poolAddress) {
  const url = `${HOST}/networks/${cfg.network}/pools/${poolAddress}/trades`;
  const payload = await request(cfg, url);
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const trades = rows.map((row) => {
    const a = row?.attributes || {};
    return {
      at: iso(a.block_timestamp),
      kind: (a.kind || "").toLowerCase(),
      from: a.tx_from_address || null,
      volumeUsd: num(a.volume_in_usd),
      anomalous: a.is_anomalous === true,
    };
  });
  return { trades, url };
}

export function summariseTrades(trades, { topN = 1 } = {}) {
  const clean = trades.filter((t) => Number.isFinite(t.volumeUsd) && !t.anomalous);
  const buys = clean.filter((t) => t.kind === "buy");
  const sells = clean.filter((t) => t.kind === "sell");
  const sum = (list) => list.reduce((total, t) => total + t.volumeUsd, 0);
  const times = clean.map((t) => Date.parse(t.at)).filter((n) => Number.isFinite(n));
  const spanMs = times.length ? Math.max(...times) - Math.min(...times) : 0;
  const minutes = spanMs > 0 ? spanMs / 60_000 : null;
  const buyUsd = sum(buys);
  const sellUsd = sum(sells);
  const netUsd = buyUsd - sellUsd;
  const sizes = clean.map((t) => t.volumeUsd).sort((a, b) => a - b);
  const median = sizes.length ? sizes[Math.floor(sizes.length / 2)] : null;
  const largest = clean.reduce((best, t) => (t.volumeUsd > (best?.volumeUsd ?? -1) ? t : best), null);
  return {
    trades: clean.length,
    dropped: trades.length - clean.length,
    buyUsd,
    sellUsd,
    netUsd,
    buyCount: buys.length,
    sellCount: sells.length,
    wallets: new Set(clean.map((t) => t.from).filter(Boolean)).size,
    medianTradeUsd: median,
    largestTradeUsd: largest?.volumeUsd ?? null,
    windowMinutes: minutes,
    from: times.length ? new Date(Math.min(...times)).toISOString() : null,
    to: times.length ? new Date(Math.max(...times)).toISOString() : null,
    netPerMinuteUsd: minutes && minutes > 0 ? netUsd / minutes : null,
    topTrades: clean
      .slice()
      .sort((a, b) => b.volumeUsd - a.volumeUsd)
      .slice(0, topN)
      .map((t) => ({ at: t.at, kind: t.kind, volumeUsd: t.volumeUsd, from: t.from })),
  };
}