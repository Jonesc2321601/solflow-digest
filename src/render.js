// One static page per day. No client JavaScript, no webfonts, nothing that needs a
// build step, so the file opens from disk and from Pages the same way.
export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function usd(value, { sign = false } = {}) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "no data";
  const a = Math.abs(value);
  // Under a dollar means the index could not price it, not that the pool is empty.
  if (a > 0 && a < 1) return value < 0 ? "-under $1" : "under $1";
  const body =
    a >= 1_000_000 ? `$${(a / 1_000_000).toFixed(2)}M` : a >= 1_000 ? `$${(a / 1_000).toFixed(1)}k` : `$${a.toFixed(0)}`;
  if (value < 0) return `-${body}`;
  return sign ? `+${body}` : body;
}

export function pctPoints(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "no data";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

export function share(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "no data";
  const digits = Math.abs(value) < 0.1 ? 1 : 0;
  return `${(value * 100).toFixed(digits)}%`;
}

export function minutes(mins) {
  if (mins === null || mins === undefined || !Number.isFinite(mins)) return "no data";
  if (mins >= 90) return `${(mins / 60).toFixed(1)} h`;
  return `${mins.toFixed(0)} min`;
}

function poolLink(row) {
  const href = `https://www.geckoterminal.com/solana/pools/${esc(row.pool)}`;
  return `<a href="${href}">${esc(row.name ?? row.pool)}</a>`;
}

function flowTable(rows, { empty = "nothing crossed the tape in this direction" } = {}) {
  if (!rows?.length) return `<p class="empty">${esc(empty)}</p>`;
  const body = rows
    .map(
      (r) => `<tr>
      <td class="name">${poolLink(r)}<span class="dex">${esc(r.dex ?? "")}</span></td>
      <td class="num ${r.netUsd < 0 ? "neg" : "pos"}">${usd(r.netUsd, { sign: true })}</td>
      <td class="num ${(r.netPerHourUsd ?? 0) < 0 ? "neg" : "pos"}">${usd(r.netPerHourUsd, { sign: true })}</td>
      <td class="num">${share(r.pressure)}</td>
      <td class="num">${usd(r.reserveUsd)}</td>
      <td class="num">${usd(r.volume24h)}</td>
      <td class="num muted">${r.trades}</td>
      <td class="num muted">${minutes(r.tapeWindowMinutes)}</td>
      <td class="num muted">${pctPoints(r.changeH24)}</td>
    </tr>`,
    )
    .join("");
  return `<table>
    <thead><tr>
      <th>Pool</th><th class="num">Net flow</th><th class="num">Net / hour</th><th class="num">Pressure</th>
      <th class="num">Depth</th><th class="num">24h volume</th><th class="num">Trades</th>
      <th class="num">Tape window</th><th class="num">24h price</th>
    </tr></thead>
    <tbody>${body}</tbody>
  </table>`;
}

function venueTable(rows) {
  if (!rows?.length) return `<p class="empty">no venue carried a tape</p>`;
  const body = rows
    .map(
      (r) => `<tr>
      <td class="name">${esc(r.dex)}</td>
      <td class="num">${r.pools}</td>
      <td class="num">${usd(r.buyUsd + r.sellUsd)}</td>
      <td class="num">${share(r.share)}</td>
      <td class="num ${r.netUsd < 0 ? "neg" : "pos"}">${usd(r.netUsd, { sign: true })}</td>
      <td class="num">${share(r.pressure)}</td>
      <td class="num muted">${r.trades}</td>
    </tr>`,
    )
    .join("");
  return `<table>
    <thead><tr><th>Venue</th><th class="num">Pools</th><th class="num">Tape volume</th><th class="num">Share</th><th class="num">Net flow</th><th class="num">Pressure</th><th class="num">Trades</th></tr></thead>
    <tbody>${body}</tbody>
  </table>`;
}

function tokenTable(rows) {
  if (!rows?.length) return `<p class="empty">no token traded across enough pools to be worth summing</p>`;
  const body = rows
    .map(
      (r) => `<tr>
      <td class="name">${esc(r.name ?? r.token)}<span class="dex">${r.pools} pools</span></td>
      <td class="num ${r.netUsd < 0 ? "neg" : "pos"}">${usd(r.netUsd, { sign: true })}</td>
      <td class="num">${usd(r.deepestUsd)}</td>
      <td class="num">${usd(r.volume24h)}</td>
      <td class="num muted">${pctPoints(r.changeH24)}</td>
    </tr>`,
    )
    .join("");
  return `<table>
    <thead><tr><th>Token</th><th class="num">Net flow, all pools</th><th class="num">Deepest pool</th><th class="num">24h volume</th><th class="num">24h price</th></tr></thead>
    <tbody>${body}</tbody>
  </table>`;
}

function newPoolTable(rows) {
  if (!rows?.length) return `<p class="empty">no pool was created inside the last 24 hours that the index returned</p>`;
  const body = rows
    .map(
      (r) => `<tr>
      <td class="name">${poolLink(r)}<span class="dex">${esc(r.dex ?? "")}</span></td>
      <td class="num">${r.ageHours.toFixed(1)} h</td>
      <td class="num">${usd(r.reserveUsd)}</td>
      <td class="num">${usd(r.volume24h)}</td>
      <td class="num ${r.survived === null ? "muted" : r.survived ? "pos" : "neg"}">${r.survived === null ? "no data" : r.survived ? "held" : "thinned"}</td>
      <td class="num muted">${r.buys24h ?? "no data"} / ${r.sells24h ?? "no data"}</td>
    </tr>`,
    )
    .join("");
  return `<table>
    <thead><tr><th>Pool</th><th class="num">Age</th><th class="num">Depth now</th><th class="num">24h volume</th><th class="num">Depth vs volume</th><th class="num">Buys / sells</th></tr></thead>
    <tbody>${body}</tbody>
  </table>`;
}

function moverTable(rows) {
  if (!rows) return `<p class="empty">first run for this archive, so there is no baseline to compare depth against</p>`;
  if (!rows.length) return `<p class="empty">the pools ranked today were not ranked in the previous run</p>`;
  const body = rows
    .map(
      (r) => `<tr>
      <td class="name">${esc(r.name ?? r.pool)}</td>
      <td class="num">${usd(r.before)}</td>
      <td class="num">${usd(r.now)}</td>
      <td class="num ${r.deltaUsd < 0 ? "neg" : "pos"}">${usd(r.deltaUsd, { sign: true })}</td>
      <td class="num muted">${r.deltaPct === null ? "no data" : `${r.deltaPct > 0 ? "+" : ""}${r.deltaPct.toFixed(1)}%`}</td>
    </tr>`,
    )
    .join("");
  return `<table>
    <thead><tr><th>Pool</th><th class="num">Depth then</th><th class="num">Depth now</th><th class="num">Change</th><th class="num">Change %</th></tr></thead>
    <tbody>${body}</tbody>
  </table>`;
}

export function renderHtml(digest, { archive = [] } = {}) {
  const date = (digest.finishedAt || digest.startedAt || new Date().toISOString()).slice(0, 10);
  const links = archive.map((d) => `<a href="${esc(d.file)}">${esc(d.date)}</a>`).join(" ");
  const failures = digest.coverage?.failures?.length
    ? `<ul>${digest.coverage.failures.slice(0, 6).map((f) => `<li>${esc(f)}</li>`).join("")}</ul>`
    : `<p class="empty">none</p>`;
  const stats = digest.newPoolStats ?? { pools: 0, measured: 0, survivors: 0, survivalRate: null };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Solana flow digest · ${esc(date)}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  :root { color-scheme: dark; }
  body { margin: 0; background: #0b0e13; color: #dfe6f0; font: 15px/1.55 "SF Mono", ui-monospace, Menlo, Consolas, monospace; }
  main { max-width: 1120px; margin: 0 auto; padding: 44px 26px 72px; }
  h1 { font-size: 26px; letter-spacing: -0.4px; margin: 0 0 6px; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 1.4px; color: #7f8ea6; margin: 40px 0 8px; font-weight: 600; }
  h2 span { text-transform: none; letter-spacing: 0; color: #56637a; font-weight: 400; margin-left: 8px; }
  p.lead { color: #9aa8bf; margin: 0; max-width: 900px; }
  .kpis { display: flex; flex-wrap: wrap; gap: 8px; margin: 20px 0 0; padding: 0; list-style: none; }
  .kpis li { border: 1px solid #1d2636; background: #111722; padding: 9px 13px; border-radius: 6px; min-width: 142px; }
  .kpis b { display: block; font-size: 19px; color: #eef3fa; letter-spacing: -0.3px; }
  .kpis i { font-style: normal; color: #6f7f96; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; font-size: 13px; }
  th, td { text-align: left; padding: 7px 9px; border-bottom: 1px solid #161e2b; vertical-align: top; }
  th { color: #7d8da5; font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; }
  td.num, th.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .name a { color: #cfe1ff; text-decoration: none; border-bottom: 1px dotted #2f4468; }
  .name a:hover { color: #fff; border-color: #4a6ea8; }
  .dex { display: block; color: #5d6b81; font-size: 11.5px; }
  .pos { color: #5fd39a; }
  .neg { color: #f2799a; }
  .muted { color: #7d8da5; }
  .empty { color: #6f7f96; margin: 6px 0 0; }
  footer { margin-top: 44px; border-top: 1px solid #161e2b; padding-top: 16px; color: #7d8da5; font-size: 12.5px; }
  footer a { color: #8fa5c6; }
  code { background: #111722; border: 1px solid #1d2636; border-radius: 4px; padding: 1px 5px; color: #b6c6de; }
  ul { margin: 6px 0 0; padding-left: 18px; }
  .two { display: grid; grid-template-columns: 1fr; gap: 26px; }
  @media (min-width: 1020px) { .two { grid-template-columns: 1fr 1fr; } }
</style>
</head>
<body>
<main>
  <h1>Solana flow digest · ${esc(date)}</h1>
  <p class="lead">Where the money went on ${esc(digest.network)}, read from the trade tape of the ${digest.totals.poolsRanked} busiest pools. Net flow is buys minus sells inside each pool's own tape window; net per hour is the same number divided by that window, which is the only way a pool with a three-minute tape can sit next to one with nineteen hours of it.</p>
  <ul class="kpis">
    <li><i>pools with a tape</i><b>${digest.totals.poolsRanked}</b></li>
    <li><i>net flow on those tapes</i><b>${usd(digest.totals.netUsd, { sign: true })}</b></li>
    <li><i>tape volume read</i><b>${usd(digest.totals.grossTapeVolumeUsd)}</b></li>
    <li><i>tapes that failed</i><b>${digest.coverage.tapesFailed}</b></li>
    <li><i>new pools held</i><b>${stats.measured ? `${stats.survivors}/${stats.measured}` : "no data"}</b></li>
  </ul>

  <h2>Money in <span>largest net buys on the tape</span></h2>
  ${flowTable(digest.inflow)}

  <h2>Money out <span>largest net sells on the tape</span></h2>
  ${flowTable(digest.outflow, { empty: "no pool in the sample finished net negative" })}

  <h2>Fastest flow <span>net flow per hour, whichever direction</span></h2>
  ${flowTable(digest.fastest ?? [])}

  <h2>Pressure <span>net flow over gross tape volume</span></h2>
  ${flowTable(digest.pressure)}

  <div class="two">
    <div>
      <h2>By venue <span>where the tape actually ran</span></h2>
      ${venueTable(digest.venues ?? [])}
    </div>
    <div>
      <h2>By token <span>summed across that token's pools</span></h2>
      ${tokenTable(digest.tokens ?? [])}
    </div>
  </div>

  <h2>New pools <span>created in the last 24 hours; held means depth is still at least a tenth of first-day volume</span></h2>
  ${newPoolTable(digest.newPools)}

  <h2>Depth change <span>against the previous archive file</span></h2>
  ${moverTable(digest.depthMovers)}

  <h2>What this page cannot see</h2>
  <ul>
    <li>trades older than the 300 most recent on each pool, so a slow pool's window can be hours and a busy one's seconds</li>
    <li>market makers and aggregator routing that never show a distinct wallet</li>
    <li>pool depth held outside the AMM, including CEX inventory and OTC desks</li>
    <li>pools outside the top ${digest.totals.poolsRanked} by 24h volume, and every pool the index does not carry</li>
  </ul>

  <h2>Failed reads</h2>
  ${failures}

  <footer>
    Source: ${esc(digest.source.pools)} and ${esc(digest.source.trades)}. Data by GeckoTerminal, used under their attribution terms.
    Generated ${esc(digest.finishedAt)} · schema <code>${esc(digest.schema)}</code>.
    ${digest.baseline ? `Baseline ${esc(digest.baseline.takenAt)} over ${digest.baseline.pools} pools.` : "No baseline yet: this is the first snapshot in the archive."}
    ${links ? `<br>Archive: ${links}` : ""}
    <br>Code: <a href="https://github.com/Jonesc2321601/solflow-digest">github.com/Jonesc2321601/solflow-digest</a> · <a href="demo.mp4">35 second walkthrough</a> · <a href="digest.json">the same numbers as JSON</a>
  </footer>
</main>
</body>
</html>`;
}