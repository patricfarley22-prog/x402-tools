import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { clearCache, peekCache } from "../cache.mjs";
import { preTradeCheck, preTradeResultCacheable } from "../pretrade.mjs";
import {
  loadPrewarmTokens,
  prewarmEnabled,
  prewarmPreTradeCache,
} from "../prewarm.mjs";
import { createFunnelStats, snapshotFunnelStats } from "../stats.mjs";
import { ADDRESS_RE, SOLANA_RE } from "../onchain.mjs";

describe("pre-trade cache prewarm", () => {
  beforeEach(() => clearCache());

  it("loads verified well-known tokens for every supported chain", () => {
    const rows = loadPrewarmTokens();
    const byChain = {};
    for (const row of rows) {
      byChain[row.chain] = (byChain[row.chain] || 0) + 1;
      if (row.chain === "solana") assert.match(row.address, SOLANA_RE);
      else assert.match(row.address, ADDRESS_RE);
    }
    for (const chain of ["base", "ethereum", "bsc", "arbitrum", "polygon", "robinhood"]) {
      assert.ok(byChain[chain] >= 19, `${chain} should list about 20 verified tokens`);
    }
    assert.ok(byChain.ink >= 12, "ink official docs currently publish a shorter token list");
    assert.ok(byChain.solana >= 1);
    assert.equal(
      rows.some((row) => row.chain === "base" && row.address.toLowerCase() === "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"),
      true
    );
  });

  it("does not increment trial or paid funnel counters", async () => {
    const stats = createFunnelStats();
    const before = snapshotFunnelStats(stats);
    const calls = [];
    const result = await prewarmPreTradeCache({
      paceMs: 0,
      tokens: [{ chain: "base", symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }],
      checkFn: async (query) => {
        calls.push(query);
        return {
          status: 200,
          body: {
            safety: { ok: true },
            liquidity: { ok: true },
            verdict_rating: "ELEVATED_RISK",
          },
        };
      },
    });
    const after = snapshotFunnelStats(stats);
    assert.equal(calls.length, 1);
    assert.equal(result.warmed, 1);
    assert.equal(after.totals.paid200, before.totals.paid200);
    assert.equal(after.funnel.last_7d.outside.trial_users, before.funnel.last_7d.outside.trial_users);
    assert.equal(after.funnel.last_7d.self_test.trial_users, before.funnel.last_7d.self_test.trial_users);
    assert.deepEqual(after.paidCallsByRoute, before.paidCallsByRoute);
  });

  it("keeps automatic prewarm off under the Node test runner", () => {
    assert.equal(Boolean(process.env.NODE_TEST_CONTEXT), true);
    assert.equal(prewarmEnabled(), false);
  });

  it("does not cache incomplete INSUFFICIENT_DATA payloads", async () => {
    assert.equal(preTradeResultCacheable({ verdict_rating: "INSUFFICIENT_DATA", safety: { ok: false }, liquidity: { ok: false } }), false);
    assert.equal(preTradeResultCacheable({ verdict_rating: "ELEVATED_RISK", safety: { ok: true }, liquidity: { ok: true } }), true);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (_url, { signal } = {}) =>
      new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error("stalled")), 8_000);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    try {
      const { body } = await preTradeCheck({
        chain: "base",
        address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      });
      assert.equal(body.verdict_rating, "INSUFFICIENT_DATA");
      assert.equal(peekCache("pretrade:base:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"), null);
    } finally {
      globalThis.fetch = originalFetch;
      clearCache();
    }
  });
});
