import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  CACHE_TTL_MS,
  MAX_CACHE_ENTRIES,
  cacheStats,
  cachedCompute,
  cachedJson,
  clearCache,
  peekCache,
  readCache,
  setCache,
  setMaxCacheEntries,
  ttlForUrl,
  withBudget,
} from "../cache.mjs";

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("in-memory TTL cache", () => {
  beforeEach(() => clearCache());

  it("returns a fresh cached value without refetching", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return jsonResponse({ n: calls });
    };
    const first = await cachedJson("https://example.test/a", { fetchImpl, ttlMs: 60_000 });
    const second = await cachedJson("https://example.test/a", { fetchImpl, ttlMs: 60_000 });
    assert.deepEqual(first, { n: 1 });
    assert.deepEqual(second, { n: 1 });
    assert.equal(calls, 1);
  });

  it("serves stale data while revalidating after TTL", async () => {
    setCache("https://example.test/b", { n: 1 }, Date.now() - CACHE_TTL_MS - 10);
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return jsonResponse({ n: 2 });
    };
    const stale = await cachedJson("https://example.test/b", {
      fetchImpl,
      ttlMs: CACHE_TTL_MS,
      swr: true,
    });
    assert.deepEqual(stale, { n: 1 });
    await new Promise((r) => setTimeout(r, 20));
    const fresh = await cachedJson("https://example.test/b", { fetchImpl, ttlMs: CACHE_TTL_MS });
    assert.equal(calls, 1);
    assert.deepEqual(fresh, { n: 2 });
  });

  it("falls back to stale data when the upstream errors", async () => {
    setCache("https://example.test/c", { ok: true }, Date.now() - 11 * 60_000);
    const fetchImpl = async () => {
      throw new Error("upstream down");
    };
    const data = await cachedJson("https://example.test/c", {
      fetchImpl,
      ttlMs: 1,
      staleTtlMs: 2,
      swr: false,
    });
    assert.deepEqual(data, { ok: true });
    const state = readCache("https://example.test/c", { ttlMs: 1, staleTtlMs: 2 });
    assert.equal(state.expired, true);
  });

  it("aborts a hung upstream with a bounded timeout", async () => {
    const fetchImpl = (_url, { signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    await assert.rejects(
      () => cachedJson("https://example.test/slow", { fetchImpl, timeoutMs: 30, swr: false }),
      /timed out|aborted|timeout/i
    );
  });

  it("withBudget rejects work that exceeds the request budget", async () => {
    await assert.rejects(
      () => withBudget(() => new Promise((r) => setTimeout(r, 50)), 10),
      /budget/
    );
  });

  it("expires entries after the TTL and refetches", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return jsonResponse({ n: calls });
    };
    const first = await cachedJson("https://example.test/ttl", { fetchImpl, ttlMs: 20, swr: false });
    assert.deepEqual(first, { n: 1 });
    await new Promise((r) => setTimeout(r, 30));
    const second = await cachedJson("https://example.test/ttl", { fetchImpl, ttlMs: 20, swr: false });
    assert.deepEqual(second, { n: 2 });
    assert.equal(calls, 2);
  });

  it("does not cache upstream HTTP errors or timeouts", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ error: "nope" }, 503);
      return jsonResponse({ ok: true });
    };
    await assert.rejects(
      () => cachedJson("https://example.test/err", { fetchImpl, swr: false }),
      /HTTP 503/
    );
    assert.equal(peekCache("https://example.test/err"), null);
    const data = await cachedJson("https://example.test/err", { fetchImpl, swr: false });
    assert.deepEqual(data, { ok: true });
    assert.equal(calls, 2);

    const timeoutFetch = (_url, { signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    await assert.rejects(
      () => cachedJson("https://example.test/timeout-cache", { fetchImpl: timeoutFetch, timeoutMs: 20, swr: false }),
      /timed out|aborted|timeout/i
    );
    assert.equal(peekCache("https://example.test/timeout-cache"), null);
  });

  it("deduplicates in-flight requests for the same key", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 40));
      return jsonResponse({ n: calls });
    };
    const [a, b, c] = await Promise.all([
      cachedJson("https://example.test/dedup", { fetchImpl, swr: false }),
      cachedJson("https://example.test/dedup", { fetchImpl, swr: false }),
      cachedJson("https://example.test/dedup", { fetchImpl, swr: false }),
    ]);
    assert.equal(calls, 1);
    assert.deepEqual(a, { n: 1 });
    assert.deepEqual(b, { n: 1 });
    assert.deepEqual(c, { n: 1 });
  });

  it("evicts least-recently-used entries when the store is full", async () => {
    setMaxCacheEntries(3);
    setCache("a", { n: 1 });
    setCache("b", { n: 2 });
    setCache("c", { n: 3 });
    await cachedCompute("a", async () => ({ n: 99 }), { ttlMs: 60_000 });
    setCache("d", { n: 4 });
    assert.equal(peekCache("b"), null);
    assert.deepEqual(peekCache("a").data, { n: 1 });
    assert.deepEqual(peekCache("c").data, { n: 3 });
    assert.deepEqual(peekCache("d").data, { n: 4 });
    assert.equal(cacheStats().entries, 3);
    assert.ok(cacheStats().evictions >= 1);
    assert.equal(MAX_CACHE_ENTRIES, 750);
  });

  it("counts hits and misses", async () => {
    const fetchImpl = async () => jsonResponse({ ok: true });
    await cachedJson("https://example.test/stats", { fetchImpl, ttlMs: 60_000 });
    await cachedJson("https://example.test/stats", { fetchImpl, ttlMs: 60_000 });
    const stats = cacheStats();
    assert.equal(stats.misses, 1);
    assert.equal(stats.hits, 1);
    assert.equal(stats.hitRatePct, 50);
  });

  it("uses shorter TTLs for live market data than for safety data", () => {
    assert.ok(ttlForUrl("https://coins.llama.fi/prices/current/coingecko:ethereum") <= 60_000);
    assert.ok(ttlForUrl("https://api.dexscreener.com/latest/dex/tokens/0xabc") <= 60_000);
    assert.ok(ttlForUrl("https://api.geckoterminal.com/api/v2/networks/base/trending_pools") <= 45_000);
    assert.ok(ttlForUrl("https://api.geckoterminal.com/api/v2/networks/base/trending_pools") >= 30_000);
    assert.ok(ttlForUrl("https://api.gopluslabs.io/api/v1/token_security/8453") >= 120_000);
    assert.ok(ttlForUrl("https://api.rugcheck.xyz/v1/tokens/mint/report") >= 120_000);
    assert.ok(ttlForUrl("https://api.dexscreener.com/token-boosts/latest/v1") >= 120_000);
  });
});
