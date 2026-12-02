// Configuration comes from the environment or a .env beside the working directory.
// Nothing here is required: every missing value falls back to a public default.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function loadEnv(cwd = process.cwd()) {
  const env = { ...process.env };
  let text;
  try {
    text = readFileSync(join(cwd, ".env"), "utf8");
  } catch {
    return env;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (env[key] === undefined || env[key] === "") env[key] = value;
  }
  return env;
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function readConfig(env = process.env) {
  return {
    network: env.SOLANA_NETWORK || "solana",
    proxy: env.CG_PROXY || "",
    timeoutMs: positiveInt(env.HTTP_TIMEOUT_MS, 20000),
    topPools: positiveInt(env.TOP_POOLS, 24),
    // One page of the pool board is 20 pools; the board sorts by 24h volume, so more
    // pages means a wider sample and a slower run (each tape is one request).
    boardPages: positiveInt(env.BOARD_PAGES, 2),
    minIntervalMs: positiveInt(env.GECKO_MIN_INTERVAL_MS, 2200),
    newPoolPages: positiveInt(env.NEW_POOL_PAGES, 2),
    outDir: env.OUT_DIR || "out",
    archiveDir: env.ARCHIVE_DIR || "archive",
  };
}

