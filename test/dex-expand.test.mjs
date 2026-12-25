import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { cacheStats, clearCache } from "../cache.mjs";
import {
  detectLiquidityTarget,
  estimatePriceImpactPct,
  listNewPairs,
  listTrending,
  newPairRiskFlags,
  parseLimit,
  tokenLiquidity,
} from "../dex-expand.mjs";

const WETH = "0x4200000000000000000000000000000000000006";

describe("dex expansion helpers", () => {
  it("parses limit bounds and liquidity target aliases", () => {
    assert.equal(parseLimit(undefined), 10);
    assert.equal(parseLimit("40"), 25);
    assert.equal(parseLimit("0"), null);
    const detected = detectLiquidityTarget({ address: WETH });
    assert.equal(detected.chain, "base");
    assert.equal(detected.autoDetected, true);
    assert.equal(detectLiquidityTarget({}).status, 400);
  });

  it("estimates constant-product price impact and flags risky new pairs", () => {
    assert.equal(estimatePriceImpactPct(1000, 100000), 1.9608);
    const flags = newPairRiskFlags({
      liquidityUsd: 6000,
      pairAgeHours: 0.3,
      priceUsd: 1,
      txns24h: { buys: 40, sells: 5 },
    });
    assert.ok(flags.includes("low_liquidity"));
    assert.ok(flags.includes("pair_under_1h"));
  });
});

describe("dex expansion handlers", () => {
  beforeEach(() => {
    clearCache();
  });

  afterEach(() => {
    clearCache();
  });

  it("returns live on-chain trending pairs and caches the second lookup", async () => {
    const first = await listTrending({ chain: "base", limit: 5 });
    assert.equal(first.status, 200);
    assert.equal(first.body.tool, "DEX trending pairs");
    assert.ok(Array.isArray(first.body.pairs));
    assert.match(first.body.source, /on-chain/i);
    const missesAfterFirst = cacheStats().misses;
    const second = await listTrending({ chain: "base", limit: 5 });
    assert.equal(second.status, 200);
    assert.ok(cacheStats().hits >= 1);
    assert.equal(cacheStats().misses, missesAfterFirst);
  });

  it("aggregates live on-chain liquidity depth for WETH", async () => {
    const result = await tokenLiquidity({ token: WETH, chain: "base", tradeSizeUsd: 1000 });
    assert.equal(result.status, 200);
    assert.equal(result.body.tool, "DEX liquidity depth");
    assert.ok(result.body.poolCount >= 1);
    assert.ok(result.body.topPools[0].pairAddress);
    assert.equal(result.body.slippage.tradeSizeUsd, 1000);
    const cached = await tokenLiquidity({ address: WETH, chain: "base", tradeSizeUsd: 1000 });
    assert.equal(cached.status, 200);
    assert.ok(cacheStats().hits >= 1);
  });

  it("returns live on-chain new pairs", async () => {
    const result = await listNewPairs({ chain: "base", minLiquidityUsd: 0, limit: 5 });
    assert.equal(result.status, 200);
    assert.equal(result.body.tool, "DEX new pairs");
    assert.ok(Array.isArray(result.body.pairs));
    assert.match(result.body.source, /on-chain/i);
  });

  it("returns 400 for invalid query params", async () => {
    assert.equal((await listTrending({ chain: "polygon" })).status, 400);
    assert.equal((await listTrending({ limit: "nope" })).status, 400);
    assert.equal((await tokenLiquidity({})).status, 400);
    assert.equal((await tokenLiquidity({ token: WETH, tradeSizeUsd: -5 })).status, 400);
    assert.equal((await listNewPairs({ minLiquidityUsd: -1 })).status, 400);
  });
});
