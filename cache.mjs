// Zero-dependency in-memory TTL cache for free public upstream APIs.
// Bounded LRU store, per-data-type TTLs, in-flight dedup, and hit/miss counters.
// Successful JSON only: 4xx/5xx/timeouts are never stored.

import { AsyncLocalStorage } from "node:async_hooks";

export const CACHE_TTL_MIN_MS = 60_000;
export const CACHE_TTL_MAX_MS = 900_000;
export const CACHE_TTL_MS = 90_000; // default when a URL has no data-type match
export const STALE_TTL_MS = 30 * 60_000;
export const UPSTREAM_TIMEOUT_MS = 4_000;
export const REQUEST_BUDGET_MS = 12_000;
export const PRETRADE_BUDGET_MS = 10_000;
export const MAX_CACHE_ENTRIES = 750;

export const CACHE_TTLS = {
  price: 60_000,
  dex: 60_000,
  gas: 60_000,
  trending: 60_000,
  newPairs: 60_000,
  report: 90_000,
  liquidity: 180_000,
  safety: 180_000,
  audit: 180_000,
  wallet: 180_000,
  launches: 180_000,
  bazaar: 60_000,
  tx: 60_000,
  metadata: 900_000,
  deployer: 600_000,
  lpLock: 300_000,
  rpcHealth: 20_000,
  funnel: 300_000,
};

export function clampCacheTtl(ttlMs) {
  const n = Number(ttlMs);
  if (!Number.isFinite(n)) return CACHE_TTL_MS;
  return Math.min(CACHE_TTL_MAX_MS, Math.max(CACHE_TTL_MIN_MS, n));
}

const store = new Map();
const inflight = new Map();
const requestCache = new AsyncLocalStorage();

let hits = 0;
let misses = 0;
let evictions = 0;
let maxEntries = MAX_CACHE_ENTRIES;

export function cacheKey(parts) {
  return Array.isArray(parts) ? parts.join(":") : String(parts);
}

export function ttlForUrl(url) {
  const u = String(url || "").toLowerCase();
  if (/discovery\/resources/.test(u)) return CACHE_TTLS.bazaar;
  if (/mainnet-beta\.solana\.com/.test(u)) return CACHE_TTLS.safety;
  if (/eth_gasprice|maxpriorityfee|mainnet\.base\.org|cloudflare-eth\.com|1rpc\.io|bnbchain\.org|arbitrum\.io|polygon\.drpc\.org|drpc\.org|robinhood\.com|inkonchain\.com|solana\.com/.test(u)) {
    return CACHE_TTLS.gas;
  }
  return clampCacheTtl(CACHE_TTL_MS);
}

function noteHit() {
  hits += 1;
  const ctx = requestCache.getStore();
  if (ctx) ctx.hits += 1;
}

function noteMiss() {
  misses += 1;
  const ctx = requestCache.getStore();
  if (ctx) ctx.misses += 1;
}

function touch(key, entry) {
  store.delete(key);
  store.set(key, entry);
}

function evictIfNeeded() {
  while (store.size > maxEntries) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
    evictions += 1;
  }
}

export function peekCache(key) {
  return store.get(key) || null;
}

export function setCache(key, data, now = Date.now()) {
  const entry = { at: now, data };
  if (store.has(key)) store.delete(key);
  store.set(key, entry);
  evictIfNeeded();
  return data;
}

export function clearCache() {
  store.clear();
  inflight.clear();
  hits = 0;
  misses = 0;
  evictions = 0;
  maxEntries = MAX_CACHE_ENTRIES;
}

export function setMaxCacheEntries(n) {
  const next = Number(n);
  if (!Number.isFinite(next) || next < 1) {
    throw new Error("max cache entries must be a positive number");
  }
  maxEntries = Math.floor(next);
  evictIfNeeded();
  return maxEntries;
}

export function cacheStats() {
  const lookups = hits + misses;
  return {
    entries: store.size,
    inflight: inflight.size,
    maxEntries,
    hits,
    misses,
    evictions,
    hitRatePct: lookups === 0 ? 0 : Math.round((10000 * hits) / lookups) / 100,
    ttlMs: { ...CACHE_TTLS, default: CACHE_TTL_MS },
  };
}

function ageMs(hit, now) {
  return now - hit.at;
}

export function readCache(key, { ttlMs = CACHE_TTL_MS, staleTtlMs = STALE_TTL_MS, now = Date.now() } = {}) {
  const hit = store.get(key);
  if (!hit) return { hit: null, fresh: false, stale: false };
  const age = ageMs(hit, now);
  if (age < ttlMs) return { hit, fresh: true, stale: false };
  if (age < staleTtlMs) return { hit, fresh: false, stale: true };
  return { hit, fresh: false, stale: false, expired: true };
}

async function runFetch(url, { timeoutMs, fetchImpl, headers, method, body }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: method || "GET",
      headers: {
        accept: "application/json",
        "user-agent": "x402-tools/1.15.0",
        ...(headers || {}),
      },
      body,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return await res.json();
  } catch (err) {
    if (controller.signal.aborted) {
      const timeoutErr = new Error(`Upstream timed out after ${timeoutMs}ms`);
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function startRefresh(key, loader, cacheIf) {
  if (inflight.has(key)) return inflight.get(key);
  const pending = Promise.resolve()
    .then(loader)
    .then((data) => {
      if (!cacheIf || cacheIf(data)) setCache(key, data);
      return data;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, pending);
  return pending;
}

/**
 * Compute-or-cache with TTL, LRU bound, stale-while-revalidate, and stale fallback.
 * Loader errors are never written to the store.
 */
export async function cachedCompute(key, loader, options = {}) {
  const {
    ttlMs = CACHE_TTL_MS,
    staleTtlMs = STALE_TTL_MS,
    now = Date.now(),
    swr = true,
    cacheIf,
  } = options;

  const state = readCache(key, { ttlMs, staleTtlMs, now });

  if (state.fresh) {
    noteHit();
    touch(key, state.hit);
    return state.hit.data;
  }

  if (state.stale && swr) {
    noteHit();
    touch(key, state.hit);
    startRefresh(key, loader, cacheIf).catch(() => {});
    return state.hit.data;
  }

  noteMiss();
  try {
    return await startRefresh(key, loader, cacheIf);
  } catch (err) {
    if (state.hit) return state.hit.data;
    throw err;
  }
}

/**
 * Fetch JSON with TTL cache, stale-while-revalidate, and stale fallback on error.
 * Returns the parsed JSON body. HTTP errors and timeouts are not cached.
 */
export async function cachedJson(url, options = {}) {
  const {
    ttlMs = ttlForUrl(url),
    staleTtlMs = STALE_TTL_MS,
    timeoutMs = UPSTREAM_TIMEOUT_MS,
    fetchImpl = fetch,
    headers,
    method,
    body,
    key = method || body ? `${method || "GET"} ${url} ${body || ""}` : url,
    now = Date.now(),
    swr = true,
  } = options;

  const loader = () => runFetch(url, { timeoutMs, fetchImpl, headers, method, body });
  return cachedCompute(key, loader, { ttlMs, staleTtlMs, now, swr });
}

export async function cachedJsonMeta(url, options = {}) {
  const key = options.key || url;
  const before = readCache(key, { ttlMs: options.ttlMs ?? ttlForUrl(url), staleTtlMs: options.staleTtlMs, now: options.now });
  const data = await cachedJson(url, { ...options, key });
  const after = peekCache(key);
  return {
    data,
    cached: Boolean(before.hit),
    stale: Boolean(before.stale || (before.hit && !before.fresh && after && after.data === before.hit.data && before.expired)),
    fresh: Boolean(before.fresh),
  };
}

export function cacheHeaderMiddleware() {
  return function cacheHeader(req, res, next) {
    const ctx = { hits: 0, misses: 0 };
    requestCache.run(ctx, () => {
      const sendJson = res.json.bind(res);
      res.json = function jsonWithCacheHeader(body) {
        if (!res.headersSent && ctx.hits + ctx.misses > 0) {
          res.setHeader("X-Cache", ctx.misses === 0 ? "HIT" : "MISS");
        }
        return sendJson(body);
      };
      next();
    });
  };
}

export async function withBudget(work, budgetMs = REQUEST_BUDGET_MS) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`Request exceeded ${budgetMs}ms budget`);
          err.code = "BUDGET";
          reject(err);
        }, budgetMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function requestBudgetMiddleware(budgetMs = REQUEST_BUDGET_MS) {
  return function requestBudget(req, res, next) {
    const timer = setTimeout(() => {
      if (!res.headersSent) {
        if (req.path === "/pre-trade" || req.path === "/pre-trade/batch") {
          res.status(200).json({
            error: "Request timed out",
            verdict_rating: "INSUFFICIENT_DATA",
            not_checked: ["price", "liquidity", "safety", "gas", "simulation", "deployer"],
            detail: `This endpoint returned partial data after ${budgetMs}ms so agents never hang on a slow upstream.`,
          });
          return;
        }
        res.status(504).json({
          error: "Request timed out",
          not_checked: true,
          detail: `This endpoint is bounded to ${budgetMs}ms so agents never hang on a slow upstream.`,
        });
      }
    }, budgetMs);
    const clear = () => clearTimeout(timer);
    res.on("finish", clear);
    res.on("close", clear);
    next();
  };
}
