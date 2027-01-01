#!/usr/bin/env node
// Snapshot runtime /pre-trade verdicts and resolve 24h / 7d on-chain outcomes.
// Uses free public JSON-RPC, Chainlink feeds, and DEX pool contracts only.

import { pathToFileURL } from "node:url";
import {
  aggregateMetrics,
  classifyOutcome,
  committedMetricsPath,
  committedVerdictsPath,
  mergeVerdicts,
  parseJsonl,
  readTextFile,
  sanitizeVerdictRecord,
  serializeJsonl,
  writeFileAtomic,
} from "../metrics.mjs";
import { findTokenPoolDiscovery, normalizeTradeChain, priceTokenOnChain, readChainlinkUsd } from "../onchain.mjs";
import { simulateTokenTrade } from "../trade-sim.mjs";

export const DEFAULT_METRICS_SOURCE_URL = "https://x402-tools.onrender.com/metrics/verdicts.jsonl";
export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const MAX_OUTCOME_CHECKS_PER_RUN = 20;
export const OUTCOME_CHECK_TIMEOUT_MS = 8000;

function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function fetchRuntimeVerdicts(url = process.env.X402_METRICS_SOURCE_URL || DEFAULT_METRICS_SOURCE_URL, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(url, {
      headers: { accept: "application/x-ndjson, application/json, text/plain, */*" },
    });
    if (!res || !res.ok) return [];
    const text = await res.text();
    if (!String(text || "").trim()) return [];
    return parseJsonl(text).map((row) => sanitizeVerdictRecord(row));
  } catch {
    return [];
  }
}

function deepestLiquidityUsd(pools) {
  if (!Array.isArray(pools) || !pools.length) return null;
  const top = Number(pools[0]?.liquidityUsd);
  if (Number.isFinite(top)) return top;
  return null;
}

function totalLiquidityUsd(pools) {
  if (!Array.isArray(pools) || !pools.length) return null;
  let total = 0;
  let seen = false;
  for (const pool of pools) {
    const value = Number(pool?.liquidityUsd);
    if (!Number.isFinite(value)) continue;
    total += value;
    seen = true;
  }
  return seen ? total : null;
}

export async function readCurrentOnchainState(record, deps = {}) {
  const chain = normalizeTradeChain(record.chain) || String(record.chain || "").toLowerCase();
  const address = record.address;
  const priceFn = deps.priceFn;
  const liquidityFn = deps.liquidityFn;
  const sellFn = deps.sellFn;

  try {
    if (chain === "solana") {
      let priceUsd = null;
      if (typeof priceFn === "function") {
        priceUsd = await priceFn(chain, address);
      } else if (address === "So11111111111111111111111111111111111111112") {
        const feed = await readChainlinkUsd("SOL");
        priceUsd = feed?.priceUsd ?? null;
      }
      return {
        rpcFailed: false,
        current_price_usd: priceUsd,
        current_liquidity_usd: null,
        current_can_sell: null,
      };
    }

    let current_price_usd = null;
    let current_liquidity_usd = null;
    let current_can_sell = null;
    let pools = [];
    let migrated = false;

    if (typeof priceFn === "function") {
      current_price_usd = await priceFn(chain, address);
    } else {
      try {
        const priced = await priceTokenOnChain(chain, address);
        current_price_usd = priced?.priceUsd ?? null;
      } catch {
        current_price_usd = null;
      }
    }

    if (typeof liquidityFn === "function") {
      const liq = await liquidityFn(chain, address);
      if (Array.isArray(liq)) {
        pools = liq;
        current_liquidity_usd = deepestLiquidityUsd(liq);
      } else {
        current_liquidity_usd = liq;
      }
    } else {
      const discovery = await findTokenPoolDiscovery(chain, address);
      pools = Array.isArray(discovery?.pools) ? discovery.pools : [];
      current_liquidity_usd = discovery?.complete === false ? null : deepestLiquidityUsd(pools);
      const baseline = record.baseline_liquidity_usd == null || record.baseline_liquidity_usd === "" ? null : Number(record.baseline_liquidity_usd);
      const total = totalLiquidityUsd(pools);
      if (
        current_liquidity_usd != null &&
        Number.isFinite(baseline) &&
        baseline > 0 &&
        current_liquidity_usd <= baseline * 0.1 &&
        total != null &&
        total > baseline * 0.1
      ) {
        migrated = true;
      }
    }

    if (typeof sellFn === "function") {
      current_can_sell = await sellFn(chain, address, pools[0] || null);
    } else {
      const simulation = await simulateTokenTrade({
        chain,
        address,
        pool: pools[0] || null,
        timeoutMs: 5500,
      });
      current_can_sell = simulation?.status === "checked" && typeof simulation.can_sell === "boolean" ? simulation.can_sell : null;
    }

    const anyRead = current_price_usd != null || current_liquidity_usd != null || typeof current_can_sell === "boolean";
    return {
      rpcFailed: !anyRead,
      current_price_usd,
      current_liquidity_usd,
      current_can_sell,
      migrated,
    };
  } catch {
    return {
      rpcFailed: true,
      current_price_usd: null,
      current_liquidity_usd: null,
      current_can_sell: null,
    };
  }
}

export async function resolveRecordOutcomes(record, { now = new Date(), deps = {}, timeoutMs = OUTCOME_CHECK_TIMEOUT_MS } = {}) {
  const next = { ...sanitizeVerdictRecord(record) };
  const ts = Date.parse(next.timestamp);
  if (Number.isNaN(ts)) return next;
  const age = now.getTime() - ts;
  const needs24 = age >= DAY_MS && next.outcome_24h == null;
  const needs7 = age >= 7 * DAY_MS && next.outcome_7d == null;
  if (!needs24 && !needs7) return next;

  let state;
  try {
    state = await withTimeout(readCurrentOnchainState(next, deps), timeoutMs, "outcome check");
  } catch {
    state = { rpcFailed: true, current_price_usd: null, current_liquidity_usd: null, current_can_sell: null };
  }

  const outcome = classifyOutcome({
    baseline_price_usd: next.baseline_price_usd,
    baseline_liquidity_usd: next.baseline_liquidity_usd,
    current_price_usd: state.current_price_usd,
    current_liquidity_usd: state.current_liquidity_usd,
    current_can_sell: state.current_can_sell,
    rpcFailed: state.rpcFailed,
    migrated: state.migrated === true,
  });

  if (needs24) next.outcome_24h = outcome;
  if (needs7) next.outcome_7d = outcome;
  return next;
}

export async function runUpdateMetrics({
  now = new Date(),
  fetchImpl = fetch,
  sourceUrl = process.env.X402_METRICS_SOURCE_URL || DEFAULT_METRICS_SOURCE_URL,
  verdictsPath = committedVerdictsPath(),
  metricsPath = committedMetricsPath(),
  maxChecks = MAX_OUTCOME_CHECKS_PER_RUN,
  deps = {},
} = {}) {
  const committed = parseJsonl(readTextFile(verdictsPath)).map((row) => sanitizeVerdictRecord(row));
  const runtime = await fetchRuntimeVerdicts(sourceUrl, fetchImpl);
  const merged = mergeVerdicts(committed, runtime);

  let checks = 0;
  const updated = [];
  for (const record of merged) {
    const ts = Date.parse(record.timestamp);
    const age = Number.isNaN(ts) ? 0 : now.getTime() - ts;
    const unresolved =
      (age >= DAY_MS && record.outcome_24h == null) || (age >= 7 * DAY_MS && record.outcome_7d == null);
    if (unresolved && checks < maxChecks) {
      checks += 1;
      updated.push(await resolveRecordOutcomes(record, { now, deps }));
    } else {
      updated.push(sanitizeVerdictRecord(record));
    }
  }

  const metrics = aggregateMetrics(updated, { now });
  writeFileAtomic(verdictsPath, serializeJsonl(updated));
  writeFileAtomic(metricsPath, `${JSON.stringify(metrics, null, 2)}\n`);
  return { records: updated, metrics, fetched: runtime.length, checks };
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runUpdateMetrics()
    .then((result) => {
      console.log(
        `Updated metrics: total_verdicts=${result.metrics.total_verdicts} fetched_runtime=${result.fetched} outcome_checks=${result.checks}`
      );
    })
    .catch((err) => {
      console.error(String(err?.message || err));
      process.exitCode = 1;
    });
}
