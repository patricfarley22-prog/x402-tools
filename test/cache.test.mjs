import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  CACHE_TTL_MS,
  cachedJson,
  clearCache,
  readCache,
  setCache,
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
});
