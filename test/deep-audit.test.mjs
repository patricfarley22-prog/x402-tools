import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { deepAudit, detectDeepAuditTarget } from "../deep-audit.mjs";

const WETH = "0x4200000000000000000000000000000000000006";

function pair(overrides = {}) {
  return {
    chainId: "base",
    dexId: "uniswap-v2",
    pairAddress: "0xpair",
    url: null,
    baseToken: { address: WETH, name: "Wrapped Ether", symbol: "WETH" },
    quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", name: "USD Coin", symbol: "USDC" },
    priceUsd: 1488.23,
    liquidityUsd: 250000,
    volume24hUsd: null,
    txns24h: { buys: 0, sells: 0, buySellRatio: null },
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
  it("aggregates safety, dex, price, holders, and launch signals in parallel", async () => {
    const result = await deepAudit(
      { token: WETH, chain: "base" },
      {
        loadDexPairs: async () => [pair()],
        loadSafety: async () => ({
          ok: true,
          riskLevel: "LOW",
          redFlags: [],
          flags: {},
          holders: { holderCount: null, top10HoldersPct: null, topHolders: [] },
        }),
        loadPrice: async () => ({ ok: true, priceUsd: 1488.23, symbol: "WETH", source: "mock" }),
      }
    );
    assert.equal(result.status, 200);
    assert.equal(result.body.tool, "Deep token audit");
    assert.ok(["PASS", "CAUTION", "SKIP"].includes(result.body.verdict));
    assert.equal(typeof result.body.riskScore, "number");
    assert.ok(Array.isArray(result.body.riskFlags));
    assert.match(result.body.summary, /on-chain data screen/i);
    assert.match(result.body.note, /not financial or investment advice/i);
    assert.equal(result.body.safety.ok, true);
    assert.equal(result.body.dex.ok, true);
    assert.equal(result.body.price.ok, true);
    assert.equal(result.body.holders.ok, true);
    assert.equal(result.body.launches.ok, true);
    assert.equal(result.body.degraded, false);
    assert.equal(result.body.price.priceUsd, 1488.23);
  });

  it("returns 200 with partial degradation when one optional read fails", async () => {
    const result = await deepAudit(
      { token: WETH, chain: "base" },
      {
        loadDexPairs: async () => [pair()],
        loadSafety: async () => {
          throw new Error("RPC safety read timed out");
        },
        loadPrice: async () => ({ ok: true, priceUsd: 1488.23, symbol: "WETH", source: "mock" }),
      }
    );
    assert.equal(result.status, 200);
    assert.equal(result.body.degraded, true);
    assert.equal(result.body.safety.ok, false);
    assert.match(result.body.safety.error, /RPC safety read timed out/);
    assert.equal(result.body.dex.ok, true);
    assert.equal(result.body.price.ok, true);
    assert.ok(result.body.verdict);
  });

  it("returns 502 without a paid payload when core data is completely unavailable", async () => {
    const result = await deepAudit(
      { token: WETH, chain: "base" },
      {
        loadDexPairs: async () => {
          throw new Error("DEX RPC down");
        },
        loadSafety: async () => {
          throw new Error("safety RPC down");
        },
        loadPrice: async () => {
          throw new Error("price RPC down");
        },
      }
    );
    assert.equal(result.status, 502);
    assert.match(result.body.error, /core audit data/i);
  });
});
