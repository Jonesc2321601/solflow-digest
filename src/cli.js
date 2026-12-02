#!/usr/bin/env node
// Build one day's digest and write it into the archive, the docs page and a dated
// page. Exit 2 means part of the tape could not be read; the page still renders and
// names what is missing.
import { pathToFileURL } from "node:url";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const USAGE = `solflow-digest — a daily read of where Solana money moved

  solflow-digest                    build today's digest
  solflow-digest --json             print the digest instead of writing files
  solflow-digest --out DIR          where to write (default: out)
  solflow-digest --pools N          how many pools to read tapes from (default 24)
  solflow-digest --archive DIR      snapshot store (default: archive)
  solflow-digest --from FILE        re-render a saved digest.json, no network
  solflow-digest --baseline FILE    compare depth against a named snapshot

Files written
  <out>/index.html                  today's page, the one GitHub Pages serves
  <out>/digest.json                 the same numbers as JSON
  <out>/<date>.html                 dated copy kept for the archive links
  <archive>/<date>.json             snapshot used as tomorrow's baseline
`;

export function parseArgs(argv) {
  const out = { json: false, out: null, pools: null, archive: null, from: null, baseline: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const [flag, inline] = arg.startsWith("--") ? arg.split(/=(.*)/s) : [arg, undefined];
    const take = () => {
      const value = inline !== undefined ? inline : argv[i + 1];
      if (value === undefined) throw new Error(`${flag} needs a value`);
      if (inline === undefined) i += 1;
      return value;
    };
    if (flag === "--json") out.json = true;
    else if (flag === "--help" || flag === "-h") out.help = true;
    else if (flag === "--out") out.out = take();
    else if (flag === "--archive") out.archive = take();
    else if (flag === "--pools") out.pools = Number(take());
    else if (flag === "--from") out.from = take();
    else if (flag === "--baseline") out.baseline = take();
    else throw new Error(`unknown argument: ${arg}`);
  }
  return out;
}

export async function loadBaseline(dir, before) {
  let names;

  try {
    names = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort();
  } catch {
    return null;
  }
  const older = names.filter((name) => name.replace(".json", "") < before);
  if (!older.length) return null;
  const file = join(dir, older[older.length - 1]);
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

export async function writeOutputs(digest, { outDir, archiveDir, render }) {
  await mkdir(outDir, { recursive: true });
  await mkdir(archiveDir, { recursive: true });
  const date = (digest.finishedAt || digest.startedAt).slice(0, 10);
  const html = render(digest);
  await writeFile(join(outDir, "index.html"), html, "utf8");
  await writeFile(join(outDir, `${date}.html`), html, "utf8");
  await writeFile(join(outDir, "digest.json"), JSON.stringify(digest, null, 2) + "\n", "utf8");
  const snapshot = {
    finishedAt: digest.finishedAt,
    network: digest.network,
    pools: (Array.isArray(digest.flows) && digest.flows.length ? digest.flows : digest.inflow.concat(digest.outflow)).map(
      (row) => ({ pool: row.pool, name: row.name, reserveUsd: row.reserveUsd }),
    ),
  };
  await writeFile(join(archiveDir, `${date}.json`), JSON.stringify(snapshot, null, 2) + "\n", "utf8");
  return { date, index: join(outDir, "index.html") };
}

export async function listArchive(dir) {
  try {
    const names = (await readdir(dir)).filter((name) => /^\d{4}-\d{2}-\d{2}\.html$/.test(name)).sort().reverse();
    return names.map((name) => ({ date: name.replace(".html", ""), file: name }));
  } catch {
    return [];
  }
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  const { loadEnv, readConfig } = await import("./env.js");
  const { collectDigest, withBaseline } = await import("./digest.js");
  const { renderHtml } = await import("./render.js");

  const env = loadEnv(process.cwd());
  const cfg = readConfig(env);
  if (args.out) cfg.outDir = args.out;
  if (args.archive) cfg.archiveDir = args.archive;
  if (Number.isFinite(args.pools) && args.pools > 0) cfg.topPools = Math.floor(args.pools);

  const log = (line) => process.stderr.write(`${line}\n`);
  let digest;
  if (args.from) {
    // Re-rendering a saved digest is how a page gets a second look without spending
    // another three minutes on requests, and how a reader checks the JSON against the
    // page it produced.
    digest = JSON.parse(await readFile(args.from, "utf8"));
    log(`re-rendering ${args.from}`);
  } else {
    const base = await collectDigest(cfg, { log });
    const previous = args.baseline
      ? JSON.parse(await readFile(args.baseline, "utf8"))
      : await loadBaseline(cfg.archiveDir, (base.startedAt || "").slice(0, 10));
    digest = withBaseline(base, previous);
  }

  if (args.json) {
    process.stdout.write(JSON.stringify(digest, null, 2) + "\n");
    return digest.coverage.tapesFailed > 0 ? 2 : 0;
  }
  const archive = await listArchive(cfg.outDir);
  const written = await writeOutputs(digest, { outDir: cfg.outDir, archiveDir: cfg.archiveDir, render: (d) => renderHtml(d, { archive }) });
  log(`wrote ${written.index}`);
  log(
    `pools ${digest.totals.poolsRanked}, net ${digest.totals.netUsd}, tapes failed ${digest.coverage.tapesFailed}, baseline ${digest.baseline ? digest.baseline.takenAt : "none"}`,
  );
  return digest.coverage.tapesFailed > 0 ? 2 : 0;
}

const invokedDirectly =
  process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`solflow-digest: ${error.message}\n`);
      process.exit(1);
    },
  );
}