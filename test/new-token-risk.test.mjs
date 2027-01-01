import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildVerdict } from "../pretrade.mjs";
import { attachSchemaV2 } from "../schema-v2.mjs";
import { lookupKnownToken } from "../known-tokens.mjs";
import { preTradeCheck } from "../pretrade.mjs";
import { classifyOutcome } from "../metrics.mjs";

const SIX_RUGS = [
  { name: "TRUMP2028", chain: "base", address: "0x6657697fa3c0ff5b2d1b9de07257eb2216f0d80c", age: 32, liquidity: 139630.01, price: 0.00000899 },
  { name: "TRUMP", chain: "base", address: "0x5c213a686315f2a87a45837b5bc6186f448f3a7c", age: 68, liquidity: 176643.12, price: 0.00001635 },
  { name: "ANTS", chain: "base", address: "0xd525c3aa30bb7aeb2c3f5eeadfbad3c3a8a585e8", age: 318, liquidity: 184752.68, price: 0.00001034 },
  { name: "Clanker", chain: "base", address: "0x445096821f8f5f29926a0b60b1c7f9401fd4d310", age: 212, liquidity: 182142.77, price: 0.00002069 },
  { name: "KIM", chain: "base", address: "0x3b8e2bc079f17262b1c531466725e7ddc3a0767d", age: 213, liquidity: 64453.18, price: 0.00000504 },
  { name: "NOVA", chain: "robinhood", address: "0x97d8c14c777977862bf055d62e76eb03be9bdb73", age: 36, liquidity: 191333.53, price: 0.00001269 },
];

const KNOWN_RUGS = [
  ["base", "0x6aafcd60cf7feb0e6ab38cb311fe6c4834909233"],
  ["base", "0x93db75b7453e2458d5e052034bfb93f5cbd72144"],
  ["robinhood", "0x2f52b46a54415d618a6d542051cacf5da2026e50"],
  ["robinhood", "0xf3b4e290c04dc7a4c0fdb961569832658af98af2"],
  ["robinhood", "0xf21e0fcecb54c1fd771b2e654f509d198c649b38"],
  ["ink", "0xb8397bff7288cd9308d71ef2ef2b94d6bd2317e4"],
  ["base", "0x955cbd7eb054dcd06f8885181e85c2d712c20190"],
  ["robinhood", "0xd23663bfbee5e5cc2bc528b874994d9bbd05c78d"],
  ["ink", "0x81bcf053092b9a2cafe696926be539e2c9f1c96f"],
  ["base", "0x243594320df4c3822df496c4b1af672d6fdde02f"],
];

function passSafety() {
  return {
    ok: true,
    verdict: "PASS",
    riskLevel: "LOW",
    redFlags: [],
    warnings: [],
    proxy: false,
    ownerRenounced: true,
    bytecodeSize: 3124,
  };
}

describe("new-token verdict rules", () => {
  it("replays the six check-time rugs as HIGH_RISK", () => {
    for (const token of SIX_RUGS) {
      const verdict = buildVerdict({
        chain: token.chain,
        price: { ok: true, priceUsd: token.price, source: "on-chain" },
        liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: token.liquidity, discoveryComplete: true },
        safety: passSafety(),
        gas: { ok: true },
        simulation: {
          status: token.name === "NOVA" ? "not_checked" : "checked",
          can_buy: true,
          can_sell: token.name === "NOVA" ? null : true,
          buy_tax: 0,
          sell_tax: 0,
        },
        tokenAgeSeconds: token.age,
        lpLockedOrBurned: null,
        lpCreatorControlled: true,
        deployerFirstTx: true,
      });
      const body = attachSchemaV2({
        chain: token.chain,
        address: token.address,
        price: { ok: true, priceUsd: token.price },
        liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: token.liquidity, discoveryComplete: true },
        safety: passSafety(),
        gas: { ok: true },
        simulation: { status: "checked", can_buy: true, can_sell: true, buy_tax: 0, sell_tax: 0 },
        verdict,
        lp_creator_controlled: true,
        token_under_24h: true,
        deployer_first_tx: true,
      });
      assert.equal(verdict.rating, "HIGH_RISK", token.name);
      assert.equal(body.reason_codes.includes("LP_CREATOR_CONTROLLED"), true, token.name);
      assert.equal(body.reason_codes.includes("TOKEN_UNDER_24H"), true, token.name);
    }
  });

  it("keeps known WETH and USDC fixtures at LOW_RISK", () => {
    for (const address of ["0x4200000000000000000000000000000000000006", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"]) {
      const known = lookupKnownToken("base", address);
      const verdict = buildVerdict({
        chain: "base",
        price: { ok: true, priceUsd: 1, source: "Chainlink" },
        liquidity: { ok: true, poolCount: 2, totalLiquidityUsd: 1_000_000 },
        safety: passSafety(),
        gas: { ok: true },
        knownToken: known,
        tokenAgeSeconds: 60,
        lpCreatorControlled: true,
        deployerFirstTx: true,
      });
      assert.equal(verdict.rating, "LOW_RISK", address);
    }
  });

  it("keeps BRETT at ELEVATED_RISK from its fee-setter warning", () => {
    const verdict = buildVerdict({
      chain: "base",
      price: { ok: true, priceUsd: 0.0025, source: "on-chain" },
      liquidity: { ok: true, poolCount: 9, totalLiquidityUsd: 960000 },
      safety: {
        ok: true,
        verdict: "CAUTION",
        riskLevel: "MEDIUM",
        redFlags: [],
        warnings: ["Bytecode contains a fee or tax setter selector."],
        proxy: false,
        ownerRenounced: true,
        bytecodeSize: 23271,
      },
      gas: { ok: true },
      tokenAgeSeconds: 90 * 24 * 60 * 60,
    });
    assert.equal(verdict.rating, "ELEVATED_RISK");
  });
});

describe("live known tokens and rugs", () => {
  it("keeps live WETH and USDC at LOW_RISK, BRETT at ELEVATED_RISK, and 10 known rugs at HIGH_RISK", async () => {
    const weth = await preTradeCheck({ chain: "base", address: "0x4200000000000000000000000000000000000006" });
    const usdc = await preTradeCheck({ chain: "base", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" });
    const brett = await preTradeCheck({ chain: "base", address: "0x532f27101965dd16442E59d40670FaF5eBB142E4" });
    assert.equal(weth.body.verdict_rating, "LOW_RISK");
    assert.equal(usdc.body.verdict_rating, "LOW_RISK");
    assert.equal(brett.body.verdict_rating, "ELEVATED_RISK");
    for (const [chain, address] of KNOWN_RUGS) {
      const result = await preTradeCheck({ chain, address });
      assert.equal(result.body.verdict_rating, "HIGH_RISK", `${chain} ${address} got ${result.body.verdict_rating}`);
    }
  });
});

describe("missing outcome data", () => {
  it("records missing price or liquidity as UNKNOWN", () => {
    assert.equal(classifyOutcome({ baseline_price_usd: 1, current_price_usd: 1, baseline_liquidity_usd: 10, current_liquidity_usd: null }), "UNKNOWN");
    assert.equal(classifyOutcome({ baseline_price_usd: 1, current_price_usd: null, baseline_liquidity_usd: 10, current_liquidity_usd: 10 }), "UNKNOWN");
  });
});
