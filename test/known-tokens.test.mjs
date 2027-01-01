import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ISSUER_CONTROLS_NOTE,
  listKnownTokens,
  lookupKnownToken,
} from "../known-tokens.mjs";
import { applyKnownTokenSafety, buildVerdict, shouldSkipThinRouterSimulation } from "../pretrade.mjs";
import { attachSchemaV2 } from "../schema-v2.mjs";
import { rankDiscoveredPools, poolHasTradableLiquidity, V3_FEE_TIERS } from "../onchain.mjs";
import { applyDeployerToVerdict } from "../pretrade.mjs";
import { notCheckedSimulation } from "../trade-sim.mjs";
import { insufficientDeployer } from "../deployer.mjs";

describe("known tokens registry", () => {
  it("requires a source_url on every entry", () => {
    const rows = listKnownTokens();
    assert.ok(rows.length >= 16);
    for (const row of rows) {
      assert.equal(typeof row.source_url, "string", `${row.chain} ${row.symbol} missing source_url`);
      assert.match(row.source_url, /^https:\/\//);
      assert.equal(row.source_url.includes("coingecko") || row.source_url.includes("coinmarketcap"), false);
    }
  });

  it("lists official USDC and canonical wrapped native tokens for the baseline chains", () => {
    assert.equal(lookupKnownToken("base", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")?.symbol, "USDC");
    assert.equal(lookupKnownToken("base", "0x4200000000000000000000000000000000000006")?.symbol, "WETH");
    assert.equal(lookupKnownToken("ink", "0x2D270e6886d130D724215A266106e6832161EAEd")?.symbol, "USDC");
    assert.equal(lookupKnownToken("ink", "0x4200000000000000000000000000000000000006")?.symbol, "WETH");
    assert.equal(lookupKnownToken("robinhood", "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73")?.symbol, "WETH");
    assert.equal(lookupKnownToken("robinhood", "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168")?.symbol, "USDG");
    assert.equal(lookupKnownToken("base", "0x532f27101965dd16442E59d40670FaF5eBB142E4"), null);
  });
});

describe("issuer controls on known tokens", () => {
  it("does not raise a known token to ELEVATED_RISK for issuer controls alone", () => {
    const known = lookupKnownToken("base", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
    const safety = applyKnownTokenSafety(
      {
        ok: true,
        verdict: "CAUTION",
        riskLevel: "MEDIUM",
        redFlags: [],
        warnings: ["Owner is still set to 0x3abd6f64a422225e61e435bae41db12096106df7.", "Upgradeable or minimal proxy pattern detected."],
        proxy: true,
        owner: "0x3abd6f64a422225e61e435bae41db12096106df7",
        ownerRenounced: false,
        mintSelector: true,
        pauseSelector: true,
        blacklistSelector: true,
        bytecodeSize: 1852,
      },
      known
    );
    assert.equal(safety.verdict, "PASS");
    const verdict = buildVerdict({
      chain: "base",
      price: { ok: true, priceUsd: 1, source: "Chainlink" },
      liquidity: { ok: true, poolCount: 2, totalLiquidityUsd: 1_000_000 },
      safety,
      gas: { ok: true, gasPriceGwei: 0.01 },
      knownToken: known,
    });
    assert.equal(verdict.rating, "LOW_RISK");
    const body = attachSchemaV2({
      chain: "base",
      address: known.address,
      price: { ok: true, priceUsd: 1 },
      liquidity: { ok: true, poolCount: 2, totalLiquidityUsd: 1_000_000, topPools: [{ pairAddress: "0xpair", liquidityUsd: 1_000_000 }] },
      safety,
      gas: { ok: true },
      simulation: { status: "checked", can_buy: true, can_sell: true, buy_tax: 0, sell_tax: 0 },
      deployer: insufficientDeployer("not checked"),
      verdict,
      known_token: true,
      issuer_controls: ["blacklist", "pause", "upgradeable"],
      issuer_controls_note: ISSUER_CONTROLS_NOTE,
    });
    assert.deepEqual(body.issuer_controls, ["blacklist", "pause", "upgradeable"]);
    assert.equal(body.issuer_controls_note, ISSUER_CONTROLS_NOTE);
    assert.equal(body.verdict_rating, "LOW_RISK");
  });

  it("still flags a known token when sell simulation fails", () => {
    const known = lookupKnownToken("base", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
    const verdict = buildVerdict({
      chain: "base",
      price: { ok: true, priceUsd: 1 },
      liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: 500000 },
      safety: { ok: true, verdict: "PASS", riskLevel: "LOW", redFlags: [], warnings: [], bytecodeSize: 1800 },
      gas: { ok: true },
      simulation: { status: "checked", can_buy: true, can_sell: false, buy_tax: 0, sell_tax: null },
      knownToken: known,
    });
    assert.equal(verdict.rating, "HIGH_RISK");
  });
});

describe("deepest-pool discovery", () => {
  it("scans every standard Uniswap v3 fee tier including 100", () => {
    assert.deepEqual(V3_FEE_TIERS, [100, 500, 3000, 10000]);
  });

  it("ranks the deepest pool ahead of a thin first fee tier", () => {
    const ranked = rankDiscoveredPools([
      { pairAddress: "0xthin", kind: "v3", fee: 500, liquidityUsd: 262, liquidity: 1n },
      { pairAddress: "0xdeep", kind: "v3", fee: 10000, liquidityUsd: 708000, liquidity: 2n },
      { pairAddress: "0xv2", kind: "v2", liquidityUsd: 422, reserve0: 1n, reserve1: 1n },
    ]);
    assert.equal(ranked[0].pairAddress, "0xdeep");
    assert.equal(ranked[0].liquidityUsd, 708000);
  });

  it("treats empty v3 pools as not tradable", () => {
    assert.equal(poolHasTradableLiquidity({ kind: "v3", liquidity: 0n, liquidityUsd: 0 }), false);
    assert.equal(poolHasTradableLiquidity({ kind: "v3", liquidity: 10n, liquidityUsd: null }), true);
    assert.equal(poolHasTradableLiquidity({ kind: "v2", reserve0: 1n, reserve1: 1n }), true);
  });

  it("does not simulate tax on a thin v3 pool when a deeper v4 pool exists", () => {
    assert.equal(
      shouldSkipThinRouterSimulation(
        {
          topPools: [
            { kind: "v4", liquidityUsd: 602958 },
            { kind: "v3", liquidityUsd: 121 },
          ],
        },
        { kind: "v3", liquidityUsd: 121 }
      ),
      true
    );
  });
});

describe("rug regression", () => {
  it("keeps HIGH_RISK for drained liquidity and failed sells", () => {
    const drained = buildVerdict({
      chain: "base",
      price: { ok: true, priceUsd: 0.000001 },
      liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: 12.5 },
      safety: {
        ok: true,
        verdict: "SKIP",
        riskLevel: "HIGH",
        redFlags: ["Thin on-chain liquidity: $13."],
        warnings: [],
        bytecodeSize: 4000,
      },
      gas: { ok: true },
      simulation: { status: "checked", can_buy: true, can_sell: true, buy_tax: 0, sell_tax: 0 },
    });
    assert.equal(drained.rating, "HIGH_RISK");

    const honeypot = buildVerdict({
      chain: "base",
      price: { ok: true, priceUsd: 1 },
      liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: 20000 },
      safety: { ok: true, verdict: "PASS", riskLevel: "LOW", redFlags: [], warnings: [], bytecodeSize: 2000 },
      gas: { ok: true },
      simulation: { status: "checked", can_buy: true, can_sell: false },
    });
    assert.equal(honeypot.rating, "HIGH_RISK");

    const noPools = attachSchemaV2({
      chain: "base",
      address: "0x243594320df4c3822df496c4b1af672d6fdde02f",
      price: { ok: false, error: "no price" },
      liquidity: { ok: true, poolCount: 0, totalLiquidityUsd: null, topPools: [] },
      safety: { ok: true, verdict: "PASS", riskLevel: "LOW", redFlags: [], warnings: [], bytecodeSize: 2000 },
      gas: { ok: true },
      simulation: notCheckedSimulation("no pool"),
      deployer: insufficientDeployer("n/a"),
      verdict: applyDeployerToVerdict(
        buildVerdict({
          chain: "base",
          price: { ok: false, error: "no price" },
          liquidity: { ok: true, poolCount: 0, totalLiquidityUsd: null },
          safety: { ok: true, verdict: "PASS", riskLevel: "LOW", redFlags: [], warnings: [], bytecodeSize: 2000 },
          gas: { ok: true },
        }),
        insufficientDeployer("n/a")
      ),
    });
    assert.equal(noPools.verdict_rating, "HIGH_RISK");
    assert.equal(noPools.reason_codes.includes("NO_LIQUIDITY"), true);
  });

  it("does not raise HIGH_RISK when pool discovery was partial", () => {
    const partial = attachSchemaV2({
      chain: "base",
      address: "0x532f27101965dd16442e59d40670faf5ebb142e4",
      price: { ok: false, error: "price read failed" },
      liquidity: {
        ok: false,
        not_checked: true,
        discoveryComplete: false,
        error: "DEX pool discovery was partial, so liquidity was not checked.",
      },
      safety: { ok: true, verdict: "PASS", riskLevel: "LOW", redFlags: [], warnings: [], bytecodeSize: 2000 },
      gas: { ok: false, error: "gas read failed" },
      simulation: notCheckedSimulation("liquidity not checked"),
      deployer: insufficientDeployer("n/a"),
      verdict: buildVerdict({
        chain: "base",
        price: { ok: false, error: "price read failed" },
        liquidity: { ok: false, discoveryComplete: false, error: "partial" },
        safety: { ok: true, verdict: "PASS", riskLevel: "LOW", redFlags: [], warnings: [], bytecodeSize: 2000 },
        gas: { ok: false },
      }),
    });
    assert.equal(partial.verdict_rating, "INSUFFICIENT_DATA");
    assert.equal(partial.reason_codes.includes("NO_LIQUIDITY"), false);
    assert.equal(partial.reason_codes.includes("CANNOT_BUY"), false);
    assert.equal(partial.reason_codes.includes("RPC_PARTIAL_DATA"), true);
  });
});
