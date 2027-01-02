import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyCreatorLiquidityCap, applyNewTokenCap } from "../pretrade.mjs";
import {
  attachSchemaV2,
  buildReasonCodes,
  inspectCreatorControlsLiquidity,
  REASON_CODES,
} from "../schema-v2.mjs";

const PAIR = "0x2222222222222222222222222222222222222222";
const DEPLOYER = "0x1111111111111111111111111111111111111111";

function uintHex(value) {
  return `0x${BigInt(value).toString(16).padStart(64, "0")}`;
}

describe("creator-controlled liquidity and 72-hour cap", () => {
  it("never leaves a token younger than 72 hours at LOW_RISK", () => {
    for (const age of [0, 60, 3600, 71 * 3600, 72 * 3600 - 1]) {
      const capped = applyNewTokenCap({ rating: "LOW_RISK", reasons: [] }, { token_age_seconds: age });
      assert.notEqual(capped.rating, "LOW_RISK");
      assert.equal(capped.rating, "ELEVATED_RISK");
    }
    const schema = attachSchemaV2({
      chain: "base",
      address: "0x4200000000000000000000000000000000000006",
      checkedAt: "2027-01-02T00:00:00.000Z",
      price: { ok: true, priceUsd: 1 },
      liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: 20000, discoveryComplete: true, topPools: [{ pairAddress: PAIR, liquidityUsd: 20000 }] },
      safety: { ok: true, name: "Young", symbol: "YNG", bytecodeSize: 100, ownerRenounced: true },
      simulation: { status: "checked", can_buy: true, can_sell: true, buy_tax: 0, sell_tax: 0 },
      deployer: { status: "ok", address: DEPLOYER, token_age_seconds: 120, prior_rugs_found: 0, prior_tokens_found: 0 },
      verdict: { rating: "LOW_RISK", confidence: "low", reasons: [], disclaimer: "Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety." },
    });
    assert.equal(schema.verdict_rating, "ELEVATED_RISK");
    assert.equal(schema.reason_codes.includes("new_token_unproven"), true);
  });

  it("blocks LOW_RISK when the deployer holds at least half of the LP tokens", async () => {
    assert.equal(REASON_CODES.includes("creator_controls_liquidity"), true);
    const rpcCall = async (_method, params) => {
      const data = params?.[0]?.data || "";
      if (data.startsWith("0x18160ddd")) return uintHex(1000n);
      if (data.toLowerCase().includes(DEPLOYER.slice(2))) return uintHex(800n);
      return uintHex(0n);
    };
    const held = await inspectCreatorControlsLiquidity({
      chain: "base",
      pairAddress: PAIR,
      deployer: DEPLOYER,
      rpcCall,
    });
    assert.equal(held.controls, true);
    const capped = applyCreatorLiquidityCap({ rating: "LOW_RISK", reasons: [] }, held);
    assert.equal(capped.rating, "ELEVATED_RISK");
    const codes = buildReasonCodes({
      chain: "base",
      address: PAIR,
      price: { ok: true, priceUsd: 1 },
      liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: 20000, discoveryComplete: true },
      safety: { ok: true, bytecodeSize: 100 },
      simulation: { status: "checked", can_buy: true, can_sell: true, buy_tax: 0, sell_tax: 0 },
      deployer: { status: "ok", prior_rugs_found: 0, prior_tokens_found: 0, token_age_seconds: 10 * 24 * 3600 },
      creatorControlsLiquidity: true,
    });
    assert.equal(codes.includes("creator_controls_liquidity"), true);
    const schema = attachSchemaV2(
      {
        chain: "base",
        address: PAIR,
        price: { ok: true, priceUsd: 1 },
        liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: 20000, discoveryComplete: true },
        safety: { ok: true, bytecodeSize: 100, ownerRenounced: true },
        simulation: { status: "checked", can_buy: true, can_sell: true, buy_tax: 0, sell_tax: 0 },
        deployer: { status: "ok", prior_rugs_found: 0, prior_tokens_found: 0, token_age_seconds: 10 * 24 * 3600 },
        verdict: { rating: "LOW_RISK", confidence: "medium", reasons: [], disclaimer: "" },
      },
      { creatorControlsLiquidity: true }
    );
    assert.equal(schema.verdict_rating, "ELEVATED_RISK");
  });

  it("does not treat a failed LP read as creator control", async () => {
    const failed = await inspectCreatorControlsLiquidity({
      chain: "base",
      pairAddress: PAIR,
      deployer: DEPLOYER,
      rpcCall: async () => {
        throw new Error("rpc failed");
      },
    });
    assert.equal(failed.controls, null);
    assert.equal(applyCreatorLiquidityCap({ rating: "LOW_RISK", reasons: [] }, failed).rating, "LOW_RISK");
  });
});
