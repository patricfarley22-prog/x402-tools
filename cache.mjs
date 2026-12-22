// Lightweight in-memory TTL cache with stale-while-revalidate and stale fallback.
// Used for free public upstream APIs so paid routes stay fast and never hang.

export const CACHE_TTL_MS = 90_000; // 90s, inside the requested 60-120s window
export const STALE_TTL_MS = 10 * 60_000;
export const UPSTREAM_TIMEOUT_MS = 10_000;
export const REQUEST_BUDGET_MS = 12_000;

const store = new Map();
const inflight = new Map();

export function cacheKey(parts) {
  return Array.isArray(parts) ? parts.join(":") : String(parts);
}

export function peekCache(key) {
  return store.get(key) || null;
}

export function setCache(key, data, now = Date.now()) {
  store.set(key, { at: now, data });
  return data;
}

export function clearCache() {
  store.clear();
  inflight.clear();
}

export function cacheStats() {
  return { entries: store.size, inflight: inflight.size };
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
        "user-agent": "x402-tools/1.1",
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

function startRefresh(key, loader) {
  if (inflight.has(key)) return inflight.get(key);
  const pending = Promise.resolve()
    .then(loader)
    .then((data) => {
      setCache(key, data);
      return data;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, pending);
  return pending;
}

/**
 * Fetch JSON with TTL cache, stale-while-revalidate, and stale fallback on error.
 * Returns the parsed JSON body.
 */
export async function cachedJson(url, options = {}) {
  const {
    ttlMs = CACHE_TTL_MS,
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

  const state = readCache(key, { ttlMs, staleTtlMs, now });
  const loader = () => runFetch(url, { timeoutMs, fetchImpl, headers, method, body });

  if (state.fresh) return state.hit.data;

  if (state.stale && swr) {
    startRefresh(key, loader).catch(() => {});
    return state.hit.data;
  }

  try {
    return await startRefresh(key, loader);
  } catch (err) {
    if (state.hit) return state.hit.data;
    throw err;
  }
}

export async function cachedJsonMeta(url, options = {}) {
  const key = options.key || url;
  const before = readCache(key, options);
  const data = await cachedJson(url, { ...options, key });
  const after = peekCache(key);
  return {
    data,
    cached: Boolean(before.hit),
    stale: Boolean(before.stale || (before.hit && !before.fresh && after && after.data === before.hit.data && before.expired)),
    fresh: Boolean(before.fresh),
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
        res.status(504).json({
          error: "Request timed out",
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
