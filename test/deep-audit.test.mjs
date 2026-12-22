import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { clearCache } from "../cache.mjs";
import { deepAudit, detectDeepAuditTarget } from "../deep-audit.mjs";

const WETH = "0x4200000000000000000000000000000000000006";

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function pair(overrides = {}) {
  return {
    chainId: "base",
    dexId: "uniswap",
    pairAddress: "0xpair",
    url: "https://dexscreener.com/base/0xpair",
    baseToken: { address: WETH, name: "Wrapped Ether", symbol: "WETH" },
    quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", name: "USD Coin", symbol: "USDC" },
    priceUsd: "1488.23",
    priceChange: { h24: -1.2 },
    liquidity: { usd: 250000 },
    volume: { h24: 1200000 },
    pairCreatedAt: Date.now() - 8000 * 3_600_000,
    txns: { h24: { buys: 100, sells: 90 } },
    fdv: 4_000_000,
    marketCap: 7_000_000,
    ...overrides,
  };
}

describe("deep audit target detection", () => {
  it("auto-detects Base vs Solana and accepts address as an alias", () => {
    const base = detectDeepAuditTarget({ address: WETH });
    const sol = detectDeepAuditTarget({ token: "So11111111111111111111111111111111111111112" });
    assert.equal(base.chain, "base");
    assert.equal(base.autoDetected, true);
    assert.equal(sol.chain, "solana");
  });

  it("returns 400 when token is missing", async () => {
    const result = await deepAudit({});
    assert.equal(result.status, 400);
  });
});

describe("deep audit aggregation", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearCache();
  });

  it("aggregates safety, dex, price, holders, and launch signals in parallel", async () => {
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.includes("token-pairs") || href.includes("latest/dex/tokens")) {
        return jsonResponse([pair()]);
      }
      if (href.includes("gopluslabs.io")) {
        return jsonResponse({
          result: {
            [WETH]: {
              is_honeypot: "0",
              cannot_sell_all: "0",
              buy_tax: "0",
              sell_tax: "0",
              is_open_source: "1",
              token_name: "Wrapped Ether",
              token_symbol: "WETH",
              holder_count: "1000",
              holders: [{ address: "0xabc", percent: "0.05", is_locked: "0" }],
            },
          },
        });
      }
      if (href.includes("coins.llama.fi")) {
        return jsonResponse({
          coins: {
            [`base:${WETH}`]: { price: 1488.23, symbol: "WETH", decimals: 18, confidence: 0.99 },
          },
        });
      }
      return jsonResponse({ error: "unexpected " + href }, 500);
    };

    const result = await deepAudit({ token: WETH, chain: "base" });
    assert.equal(result.status, 200);
    assert.equal(result.body.tool, "Deep token audit");
    assert.ok(["PASS", "CAUTION", "SKIP"].includes(result.body.verdict));
    assert.equal(typeof result.body.riskScore, "number");
    assert.ok(Array.isArray(result.body.riskFlags));
    assert.equal(typeof result.body.summary, "string");
    assert.equal(result.body.safety.ok, true);
    assert.equal(result.body.dex.ok, true);
    assert.equal(result.body.price.ok, true);
    assert.equal(result.body.holders.ok, true);
    assert.equal(result.body.launches.ok, true);
    assert.equal(result.body.degraded, false);
    assert.equal(result.body.price.priceUsd, 1488.23);
  });

  it("returns 200 with partial degradation when one optional upstream fails", async () => {
    const result = await deepAudit(
      { token: WETH, chain: "base" },
      {
        loadDexPairs: async () => [pair()],
        loadSafety: async () => {
          throw new Error("GoPlus timed out");
        },
        loadPrice: async () => ({ ok: true, priceUsd: 1488.23, symbol: "WETH", source: "mock" }),
      }
    );
    assert.equal(result.status, 200);
    assert.equal(result.body.degraded, true);
    assert.equal(result.body.safety.ok, false);
    assert.match(result.body.safety.error, /GoPlus timed out/);
    assert.equal(result.body.dex.ok, true);
    assert.equal(result.body.price.ok, true);
    assert.ok(result.body.verdict);
  });

  it("returns 502 without a paid payload when core data is completely unavailable", async () => {
    const result = await deepAudit(
      { token: WETH, chain: "base" },
      {
        loadDexPairs: async () => {
          throw new Error("DexScreener down");
        },
        loadSafety: async () => {
          throw new Error("GoPlus down");
        },
        loadPrice: async () => {
          throw new Error("DefiLlama down");
        },
      }
    );
    assert.equal(result.status, 502);
    assert.match(result.body.error, /core audit data/i);
  });
});
