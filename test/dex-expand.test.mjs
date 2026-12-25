import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { cacheStats, clearCache, peekCache } from "../cache.mjs";
import {
  detectLiquidityTarget,
  estimatePriceImpactPct,
  listNewPairs,
  listTrending,
  mapDexScreenerPair,
  mapGeckoPool,
  newPairRiskFlags,
  parseLimit,
  tokenLiquidity,
} from "../dex-expand.mjs";

const WETH = "0x4200000000000000000000000000000000000006";

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function geckoPool({
  chain = "base",
  address = "0xpair1",
  token = WETH,
  symbol = "WETH",
  liquidity = 250000,
  volume24h = 1200000,
  volume1h = 80000,
  buys24h = 100,
  sells24h = 90,
  createdAt = new Date(Date.now() - 2 * 3_600_000).toISOString(),
} = {}) {
  const network = chain === "ethereum" ? "eth" : chain;
  return {
    id: `${network}_${address}`,
    type: "pool",
    attributes: {
      address,
      name: `${symbol} / USDC`,
      pool_created_at: createdAt,
      base_token_price_usd: "1488.23",
      reserve_in_usd: String(liquidity),
      volume_usd: { h1: String(volume1h), h24: String(volume24h) },
      price_change_percentage: { h1: "1.2", h24: "-2.3" },
      transactions: {
        h1: { buys: 12, sells: 8 },
        h24: { buys: buys24h, sells: sells24h },
      },
    },
    relationships: {
      base_token: { data: { id: `${network}_${token}`, type: "token" } },
      quote_token: { data: { id: `${network}_0xusdc`, type: "token" } },
      dex: { data: { id: "uniswap-v3", type: "dex" } },
    },
  };
}

function geckoPayload(pools) {
  const included = [];
  for (const pool of pools) {
    const baseId = pool.relationships.base_token.data.id;
    const quoteId = pool.relationships.quote_token.data.id;
    included.push({
      id: baseId,
      type: "token",
      attributes: { address: baseId.split("_").slice(1).join("_"), name: "Wrapped Ether", symbol: "WETH" },
    });
    included.push({
      id: quoteId,
      type: "token",
      attributes: { address: "0xusdc", name: "USD Coin", symbol: "USDC" },
    });
  }
  return { data: pools, included };
}

function dexPair(overrides = {}) {
  return {
    chainId: "base",
    dexId: "uniswap",
    pairAddress: "0xpair1",
    url: "https://dexscreener.com/base/0xpair1",
    baseToken: { address: WETH, name: "Wrapped Ether", symbol: "WETH" },
    quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", name: "USD Coin", symbol: "USDC" },
    priceUsd: "1488.23",
    priceChange: { h1: 0.4, h24: -1.2 },
    liquidity: { usd: 250000 },
    volume: { h1: 80000, h24: 1200000 },
    pairCreatedAt: Date.now() - 2 * 3_600_000,
    txns: { h1: { buys: 12, sells: 8 }, h24: { buys: 100, sells: 90 } },
    ...overrides,
  };
}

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

  it("maps GeckoTerminal and DexScreener pairs into agent-ready rows", () => {
    const gecko = mapGeckoPool(geckoPool(), new Map([
      [`base_${WETH}`, { attributes: { address: WETH, symbol: "WETH", name: "Wrapped Ether" } }],
    ]));
    assert.equal(gecko.tokenSymbol, "WETH");
    assert.equal(gecko.volume1hUsd, 80000);
    assert.equal(gecko.txns24h.buys, 100);
    const dex = mapDexScreenerPair(dexPair());
    assert.equal(dex.dex, "uniswap");
    assert.equal(dex.liquidityUsd, 250000);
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
    assert.ok(flags.includes("extreme_buy_skew"));
  });
});

describe("dex expansion handlers", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearCache();
  });

  it("returns trending pairs and caches the second lookup", async () => {
    let calls = 0;
    globalThis.fetch = async (url) => {
      calls += 1;
      const href = String(url);
      if (href.includes("geckoterminal.com") && href.includes("trending_pools")) {
        return jsonResponse(geckoPayload([
          geckoPool({ address: "0xpairA", volume24h: 900000 }),
          geckoPool({ address: "0xpairB", volume24h: 1500000 }),
        ]));
      }
      return jsonResponse({ error: "unexpected " + href }, 500);
    };

    const first = await listTrending({ chain: "base", limit: 10 });
    assert.equal(first.status, 200);
    assert.equal(first.body.tool, "DEX trending pairs");
    assert.equal(first.body.pairs[0].pairAddress, "0xpairB");
    assert.equal(first.body.pairs[0].tokenSymbol, "WETH");
    assert.equal(typeof first.body.pairs[0].priceUsd, "number");
    assert.ok(first.body.pairs[0].txns24h);
    const missesAfterFirst = cacheStats().misses;
    const second = await listTrending({ chain: "base", limit: 10 });
    assert.equal(second.status, 200);
    assert.equal(second.body.pairs[0].pairAddress, "0xpairB");
    assert.ok(cacheStats().hits >= 1);
    assert.equal(cacheStats().misses, missesAfterFirst);
    assert.ok(calls >= 1);
  });

  it("aggregates liquidity depth, concentration, ratios, and slippage", async () => {
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.includes("token-pairs/v1/base")) {
        return jsonResponse([
          dexPair({ pairAddress: "0xdeep", liquidity: { usd: 80000 }, volume: { h1: 1000, h24: 9000 }, txns: { h1: { buys: 20, sells: 10 }, h24: { buys: 80, sells: 40 } } }),
          dexPair({ pairAddress: "0xthin", liquidity: { usd: 20000 }, volume: { h1: 200, h24: 1000 }, txns: { h1: { buys: 4, sells: 4 }, h24: { buys: 10, sells: 10 } } }),
        ]);
      }
      return jsonResponse({ error: "unexpected " + href }, 500);
    };

    const result = await tokenLiquidity({ token: WETH, chain: "base", tradeSizeUsd: 1000 });
    assert.equal(result.status, 200);
    assert.equal(result.body.tool, "DEX liquidity depth");
    assert.equal(result.body.totalLiquidityUsd, 100000);
    assert.equal(result.body.liquidityConcentrationPct, 80);
    assert.equal(result.body.buySellRatio1h, 1.7143);
    assert.equal(result.body.topPools[0].pairAddress, "0xdeep");
    assert.equal(result.body.slippage.tradeSizeUsd, 1000);
    assert.equal(result.body.slippage.deepestPoolImpactPct, estimatePriceImpactPct(1000, 80000));
    const cached = await tokenLiquidity({ address: WETH, chain: "base", tradeSizeUsd: 1000 });
    assert.equal(cached.status, 200);
    assert.ok(cacheStats().hits >= 1);
  });

  it("returns new pairs with age, volume, and risk flags", async () => {
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.includes("geckoterminal.com") && href.includes("new_pools")) {
        return jsonResponse(geckoPayload([
          geckoPool({
            address: "0xnew",
            liquidity: 7000,
            volume24h: 4000,
            buys24h: 30,
            sells24h: 4,
            createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
          }),
          geckoPool({ address: "0xdust", liquidity: 1000 }),
        ]));
      }
      return jsonResponse({ error: "unexpected " + href }, 500);
    };

    const result = await listNewPairs({ chain: "base", minLiquidityUsd: 5000, limit: 10 });
    assert.equal(result.status, 200);
    assert.equal(result.body.tool, "DEX new pairs");
    assert.equal(result.body.count, 1);
    assert.equal(result.body.pairs[0].pairAddress, "0xnew");
    assert.ok(result.body.pairs[0].pairAgeHours < 1);
    assert.ok(result.body.pairs[0].riskFlags.includes("low_liquidity"));
    assert.ok(result.body.pairs[0].riskFlags.includes("extreme_buy_skew"));
  });

  it("returns 400 for invalid query params", async () => {
    assert.equal((await listTrending({ chain: "polygon" })).status, 400);
    assert.equal((await listTrending({ limit: "nope" })).status, 400);
    assert.equal((await tokenLiquidity({})).status, 400);
    assert.equal((await tokenLiquidity({ token: WETH, tradeSizeUsd: -5 })).status, 400);
    assert.equal((await listNewPairs({ minLiquidityUsd: -1 })).status, 400);
  });

  it("returns 502 without caching when upstreams are completely unavailable", async () => {
    globalThis.fetch = async () => jsonResponse({ error: "down" }, 503);
    const trending = await listTrending({ chain: "base" });
    const liquidity = await tokenLiquidity({ token: WETH, chain: "base" });
    const created = await listNewPairs({ chain: "base" });
    assert.equal(trending.status, 502);
    assert.equal(liquidity.status, 502);
    assert.equal(created.status, 502);
    assert.match(trending.body.error, /DEX data/i);
    assert.equal(peekCache("dex-expand:trending:base:10"), null);
    assert.equal(peekCache(`dex-expand:liquidity:base:${WETH}:1000`), null);
    assert.equal(peekCache("dex-expand:new-pairs:base:5000:10"), null);
  });
});
