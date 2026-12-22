import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  collectCandidates,
  launchFlags,
  listLaunches,
  mapLaunch,
  normalizeLaunchChain,
  parseMinLiquidity,
} from "../launches.mjs";

describe("launches handler logic", () => {
  it("normalizes chain aliases and minLiquidity", () => {
    assert.equal(normalizeLaunchChain("SOL"), "solana");
    assert.equal(normalizeLaunchChain(""), "all");
    assert.equal(normalizeLaunchChain("eth"), null);
    assert.equal(parseMinLiquidity(undefined), 10000);
    assert.equal(parseMinLiquidity("25000"), 25000);
    assert.equal(parseMinLiquidity("-1"), null);
  });

  it("collects Base and Solana candidates and ignores other chains", () => {
    const candidates = collectCandidates(
      [[
        { chainId: "base", tokenAddress: "0xabc", totalAmount: 10 },
        { chainId: "solana", tokenAddress: "Mint111", amount: 5 },
        { chainId: "bsc", tokenAddress: "0xdef", totalAmount: 9 },
      ]],
      "all"
    );
    assert.equal(candidates.length, 2);
    assert.ok(candidates.some((c) => c.chain === "base" && c.boosted));
    assert.ok(candidates.some((c) => c.chain === "solana"));
  });

  it("maps pair age, liquidity, volume, ratio, and safety flags", () => {
    const pair = {
      chainId: "base",
      pairAddress: "0xpair",
      dexId: "uniswap",
      url: "https://dexscreener.com/base/0xpair",
      baseToken: { address: "0xtoken", name: "Demo", symbol: "DEMO" },
      priceUsd: "1.23",
      liquidity: { usd: 12000 },
      volume: { h24: 0 },
      pairCreatedAt: Date.now() - 30 * 60_000,
      txns: { h24: { buys: 2, sells: 10 } },
      fdv: 900000,
    };
    const mapped = mapLaunch(pair, { chain: "base", tokenAddress: "0xtoken", boosted: true, boostAmount: 10 });
    assert.equal(mapped.symbol, "DEMO");
    assert.equal(mapped.liquidityUsd, 12000);
    assert.equal(mapped.txns24h.buySellRatio, 0.2);
    assert.ok(mapped.pairAgeHours < 1);
    const flags = launchFlags(pair, { boosted: true });
    assert.ok(flags.includes("pair_under_1h"));
    assert.ok(flags.includes("thin_liquidity"));
    assert.ok(flags.includes("sell_pressure"));
    assert.ok(flags.includes("boosted"));
    assert.ok(flags.includes("no_24h_volume"));
  });

  it("returns 400 for an unknown chain", async () => {
    const result = await listLaunches({ chain: "polygon" });
    assert.equal(result.status, 400);
  });

  it("loads live DexScreener launches for Base and Solana", async () => {
    const result = await listLaunches({ chain: "all", minLiquidity: 10000 });
    assert.equal(result.status, 200);
    assert.equal(result.body.chain, "all");
    assert.ok(Array.isArray(result.body.launches));
    if (result.body.launches.length) {
      const row = result.body.launches[0];
      assert.ok(row.chain === "base" || row.chain === "solana");
      assert.ok(row.liquidityUsd >= 10000);
      assert.ok(Array.isArray(row.safetyFlags));
    }
  });
});
