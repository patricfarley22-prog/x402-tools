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
    assert.equal(normalizeLaunchChain("robinhood-chain"), "robinhood");
    assert.equal(normalizeLaunchChain("57073"), "ink");
    assert.equal(parseMinLiquidity(undefined), 10000);
    assert.equal(parseMinLiquidity("25000"), 25000);
    assert.equal(parseMinLiquidity("-1"), null);
  });

  it("collects Base and Solana candidates and ignores other chains", () => {
    const candidates = collectCandidates(
      [[
        { chainId: "base", tokenAddress: "0xabc" },
        { chainId: "solana", tokenAddress: "Mint111" },
        { chainId: "bsc", tokenAddress: "0xdef" },
      ]],
      "all"
    );
    assert.equal(candidates.length, 2);
    assert.ok(candidates.some((c) => c.chain === "base"));
    assert.ok(candidates.some((c) => c.chain === "solana"));
  });

  it("maps pool metadata, liquidity, and safety flags", () => {
    const pair = {
      chainId: "base",
      pairAddress: "0xpair",
      dexId: "uniswap-v2",
      baseToken: { address: "0xtoken", name: "Demo", symbol: "DEMO" },
      priceUsd: 1.23,
      liquidityUsd: 12000,
      blockNumber: 123,
      blockAge: 20,
    };
    const mapped = mapLaunch(pair, { chain: "base", tokenAddress: "0xtoken", recent: true });
    assert.equal(mapped.symbol, "DEMO");
    assert.equal(mapped.liquidityUsd, 12000);
    const flags = launchFlags(pair, { recent: true });
    assert.ok(flags.includes("pair_under_1h"));
    assert.ok(flags.includes("thin_liquidity"));
  });

  it("returns 400 for an unknown chain", async () => {
    const result = await listLaunches({ chain: "polygon" });
    assert.equal(result.status, 400);
  });

  it("loads live on-chain Base launches", async () => {
    const result = await listLaunches({ chain: "base", minLiquidity: 0 });
    assert.equal(result.status, 200);
    assert.equal(result.body.chain, "base");
    assert.ok(Array.isArray(result.body.launches));
    assert.match(result.body.source, /on-chain/i);
  });
});
