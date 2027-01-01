// Batch-only RPC budget. Paid single-token routes and free trials do not use these counters.
// Counters live in memory and reset on process restart or UTC day change.

import { AsyncLocalStorage } from "node:async_hooks";
import { readCache } from "./cache.mjs";

function envNumber(name, fallback) {
  const raw = process.env[name];
  if (raw == null || String(raw).trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

export const BATCH_RPC_DAILY_PER_CHAIN = envNumber("X402_BATCH_RPC_DAILY", 4_000);
export const BATCH_RPC_PER_CALL = envNumber("X402_BATCH_RPC_PER_CALL", 200);
export const BATCH_CONCURRENCY = envNumber("X402_BATCH_CONCURRENCY", 2);
export const BATCH_TOKEN_CONCURRENCY = envNumber("X402_BATCH_TOKEN_CONCURRENCY", 5);
export const BATCH_TOKEN_GLOBAL = envNumber("X402_BATCH_TOKEN_GLOBAL", 8);
export const BATCH_DEADLINE_MS = envNumber("X402_BATCH_DEADLINE_MS", 10_000);

const batchStore = new AsyncLocalStorage();

function utcDayStamp(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function createBatchGuard({
  dailyPerChain = BATCH_RPC_DAILY_PER_CHAIN,
  perCall = BATCH_RPC_PER_CALL,
  batchConcurrency = BATCH_CONCURRENCY,
  tokenConcurrency = BATCH_TOKEN_CONCURRENCY,
  tokenGlobal = BATCH_TOKEN_GLOBAL,
  now = () => new Date(),
} = {}) {
  let day = utcDayStamp(now());
  const dailyUsed = new Map();
  let batches = 0;
  let tokens = 0;
  let partial = 0;
  let completed = 0;
  let rateLimited = 0;
  let cacheHits = 0;

  function roll() {
    const current = utcDayStamp(now());
    if (current !== day) {
      day = current;
      dailyUsed.clear();
    }
  }

  function dailyCount(chain) {
    roll();
    return dailyUsed.get(String(chain || "unknown")) || 0;
  }

  function dailyExhausted(chain) {
    return dailyCount(chain) >= dailyPerChain;
  }

  function beginBatch() {
    if (batches >= batchConcurrency || tokens >= tokenGlobal) {
      return { allowed: false, reason: "concurrency" };
    }
    batches += 1;
    return { allowed: true };
  }

  function endBatch() {
    batches = Math.max(0, batches - 1);
  }

  function beginToken() {
    if (tokens >= tokenGlobal) return { allowed: false, reason: "token_concurrency" };
    tokens += 1;
    return { allowed: true };
  }

  function endToken() {
    tokens = Math.max(0, tokens - 1);
  }

  function noteResult({ partial: isPartial = false, cacheHit = false } = {}) {
    completed += 1;
    if (isPartial) partial += 1;
    if (cacheHit) cacheHits += 1;
  }

  function charge(chain) {
    const store = batchStore.getStore();
    if (!store) return { allowed: true };
    roll();
    const key = String(chain || store.chain || "unknown");
    const used = dailyUsed.get(key) || 0;
    if (used >= dailyPerChain || store.rpcUsed >= perCall) {
      rateLimited += 1;
      store.limitHit = true;
      const err = new Error(`Batch RPC budget exhausted for ${key}`);
      err.code = "BATCH_RPC_LIMIT";
      throw err;
    }
    dailyUsed.set(key, used + 1);
    store.rpcUsed += 1;
    return { allowed: true, used: used + 1, batchUsed: store.rpcUsed };
  }

  function snapshot() {
    roll();
    return {
      day,
      daily_limit_per_chain: dailyPerChain,
      daily_used: Object.fromEntries(dailyUsed),
      per_call_limit: perCall,
      batches_inflight: batches,
      batch_concurrency: batchConcurrency,
      token_checks_inflight: tokens,
      token_concurrency: tokenConcurrency,
      token_global: tokenGlobal,
      responses: completed,
      partial_responses: partial,
      cache_hits: cacheHits,
      rate_limit_errors: rateLimited,
    };
  }

  return {
    dailyExhausted,
    beginBatch,
    endBatch,
    beginToken,
    endToken,
    noteResult,
    charge,
    snapshot,
    tokenConcurrency: () => tokenConcurrency,
  };
}

export const batchGuard = createBatchGuard();

export function runAsBatch(chain, fn) {
  return batchStore.run({ chain, rpcUsed: 0, limitHit: false, expired: false }, fn);
}

export function batchContext() {
  return batchStore.getStore() || null;
}

export function markBatchExpired() {
  const store = batchStore.getStore();
  if (store) store.expired = true;
}

export function chargeBatchRpcIfNetwork(chain, cacheKey, ttlMs) {
  if (!batchStore.getStore()) return;
  const state = readCache(cacheKey, { ttlMs });
  if (state.fresh) return;
  batchGuard.charge(chain);
}

export function secondsUntilUtcReset(now = new Date()) {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}
