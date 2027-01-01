// Background /pre-trade cache warmer for well-known tokens.
// Calls preTradeCheck directly so warmups never consume trial quota,
// never increment paid counters, and never append verdict metrics.

import fs from "node:fs";
import { preTradeCheck } from "./pretrade.mjs";
import { runAsBackgroundRpc } from "./onchain.mjs";

export const PREWARM_REFRESH_MS = 8 * 60_000;
export const PREWARM_PACE_MS = 1_500;
export const PREWARM_BASE_PACE_MS = 3_000;
export const PREWARM_START_DELAY_MS = 8_000;

const CONFIG_URL = new URL("./config/prewarm-tokens.json", import.meta.url);

let running = null;
let lastStartedAt = 0;
let lastFinishedAt = 0;
let lastResult = null;

export function prewarmEnabled() {
  const flag = String(process.env.X402_PREWARM || "").trim();
  if (flag === "0" || flag.toLowerCase() === "false") return false;
  if (flag === "1" || flag.toLowerCase() === "true") return true;
  if (process.env.NODE_TEST_CONTEXT) return false;
  if (process.env.npm_lifecycle_event === "test") return false;
  return true;
}

export function loadPrewarmTokens() {
  const raw = JSON.parse(fs.readFileSync(CONFIG_URL, "utf8"));
  const tokens = raw?.tokens && typeof raw.tokens === "object" ? raw.tokens : {};
  const rows = [];
  for (const [chain, list] of Object.entries(tokens)) {
    for (const item of Array.isArray(list) ? list : []) {
      if (!item?.address) continue;
      rows.push({
        chain,
        symbol: item.symbol || null,
        address: String(item.address),
      });
    }
  }
  return rows;
}

export function prewarmStatus() {
  return {
    enabled: prewarmEnabled(),
    running: Boolean(running),
    lastStartedAt: lastStartedAt ? new Date(lastStartedAt).toISOString() : null,
    lastFinishedAt: lastFinishedAt ? new Date(lastFinishedAt).toISOString() : null,
    lastResult,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function prewarmPreTradeCache({
  checkFn = preTradeCheck,
  tokens = loadPrewarmTokens(),
  paceMs = PREWARM_PACE_MS,
  chains = null,
} = {}) {
  const selected = Array.isArray(chains) && chains.length
    ? tokens.filter((row) => chains.includes(row.chain))
    : tokens;
  const started = Date.now();
  let warmed = 0;
  let failed = 0;
  for (const row of selected) {
    try {
      const result = await runAsBackgroundRpc(() => checkFn({ chain: row.chain, address: row.address }));
      if (result?.status === 200 && result.body?.safety?.ok && (row.chain === "solana" || result.body?.liquidity?.ok)) {
        warmed += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
    const waitMs = row.chain === "base" ? Math.max(paceMs, PREWARM_BASE_PACE_MS) : paceMs;
    if (waitMs > 0) await sleep(waitMs);
  }
  lastResult = {
    warmed,
    failed,
    total: selected.length,
    durationMs: Date.now() - started,
  };
  lastFinishedAt = Date.now();
  return lastResult;
}

export function schedulePrewarm(options = {}) {
  if (!prewarmEnabled()) return Promise.resolve(null);
  if (running) return running;
  lastStartedAt = Date.now();
  const delayMs = options.startDelayMs ?? PREWARM_START_DELAY_MS;
  running = sleep(delayMs).then(() => prewarmPreTradeCache(options))
    .catch((err) => {
      lastResult = { error: String(err?.message || err) };
      lastFinishedAt = Date.now();
      return lastResult;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

export function maybeRefreshPrewarm(options = {}) {
  if (!prewarmEnabled()) return null;
  if (running) return running;
  if (lastStartedAt && Date.now() - lastStartedAt < PREWARM_REFRESH_MS) return null;
  return schedulePrewarm(options);
}
