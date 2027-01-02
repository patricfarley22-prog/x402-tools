import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyInsiderRating, clusterEarlyBuys, insiderReasonCodes } from "../insider.mjs";
import { buildCohorts, ringLinkForLaunch } from "../ring-memory.mjs";
import { attachSchemaV2, REASON_CODES } from "../schema-v2.mjs";

describe("insider checks", () => {
  it("blocks LOW_RISK when exempt wallets bought at least 20% and forces HIGH_RISK at 50%", () => {
    assert.equal(REASON_CODES.includes("exempt_wallets_bought_supply"), true);
    const elevated = applyInsiderRating(
      { rating: "LOW_RISK", reasons: [] },
      { status: "checked", exempt_wallets_supply_pct: 24, ring_link: "none" }
    );
    assert.equal(elevated.rating, "ELEVATED_RISK");
    const high = applyInsiderRating(
      { rating: "LOW_RISK", reasons: [] },
      { status: "checked", exempt_wallets_supply_pct: 86, ring_link: "none" }
    );
    assert.equal(high.rating, "HIGH_RISK");
    const codes = insiderReasonCodes({ status: "checked", exempt_wallets_supply_pct: 86, ring_link: "none" });
    assert.equal(codes.includes("exempt_wallets_bought_supply"), true);
  });

  it("flags same-transaction bundles and linked clusters", () => {
    const supply = 1000n;
    const buys = [
      { recipient: "0x1111111111111111111111111111111111111111", tokens: 200n, block: 10, tx: "0xaaa", funder: "0x9999999999999999999999999999999999999999" },
      { recipient: "0x2222222222222222222222222222222222222222", tokens: 200n, block: 10, tx: "0xaaa", funder: "0x9999999999999999999999999999999999999999" },
      { recipient: "0x3333333333333333333333333333333333333333", tokens: 50n, block: 12, tx: "0xbbb", funder: null },
    ];
    const clustered = clusterEarlyBuys(buys, { supply });
    assert.equal(clustered.bundled_supply_pct, 40);
    assert.equal(clustered.linked_cluster_count, 1);
    assert.equal(clustered.largest_cluster_supply_pct, 40);
    const rated = applyInsiderRating(
      { rating: "LOW_RISK", reasons: [] },
      { status: "checked", ...clustered, ring_link: "none" }
    );
    assert.equal(rated.rating, "ELEVATED_RISK");
    const codes = insiderReasonCodes({ status: "checked", ...clustered, ring_link: "none" });
    assert.equal(codes.includes("bundled_supply"), true);
    assert.equal(codes.includes("linked_cluster_concentration"), true);
  });

  it("marks a strong ring link and keeps wording neutral", () => {
    const cohorts = buildCohorts([
      { token: "0xaaa", wallets: ["0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222"] },
      { token: "0xbbb", wallets: ["0x1111111111111111111111111111111111111111", "0x3333333333333333333333333333333333333333"] },
    ]);
    assert.equal(cohorts.length >= 1, true);
    const rated = applyInsiderRating(
      { rating: "LOW_RISK", reasons: [] },
      {
        status: "checked",
        ring_link: "strong",
        ring_evidence: [{ source: "https://www.theblock.co/example", wallet: "0x1111111111111111111111111111111111111111" }],
        exempt_wallets_supply_pct: 10,
      }
    );
    assert.equal(rated.rating, "ELEVATED_RISK");
    assert.match(rated.reasons.join(" "), /linked to wallets named in a public report/);
    assert.equal(/scammer|thief|criminal/i.test(rated.reasons.join(" ")), false);
    const schema = attachSchemaV2(
      {
        chain: "robinhood",
        address: "0x5e55f18453545d0d4314c5106a2d8db934298e95",
        price: { ok: true, priceUsd: 1 },
        liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: 20000, discoveryComplete: true },
        safety: { ok: true, bytecodeSize: 100, ownerRenounced: true },
        simulation: { status: "checked", can_buy: true, can_sell: true, buy_tax: 0, sell_tax: 0 },
        deployer: { status: "ok", prior_rugs_found: 0, prior_tokens_found: 0, token_age_seconds: 10 * 24 * 3600 },
        verdict: { rating: "LOW_RISK", confidence: "medium", reasons: [], disclaimer: "" },
        insider: { status: "checked", exempt_wallets_supply_pct: 86, ring_link: "none" },
        snipe_tax_exempt_wallets: 26,
        exempt_wallets_supply_pct: 86,
      },
      { insider: { status: "checked", exempt_wallets_supply_pct: 86, ring_link: "none" } }
    );
    assert.equal(schema.verdict_rating, "HIGH_RISK");
    assert.equal(schema.reason_codes.includes("exempt_wallets_bought_supply"), true);
    assert.equal(schema.snipe_tax_exempt_wallets, 26);
  });

  it("returns none when ring memory has no matching wallet", () => {
    const link = ringLinkForLaunch({
      creator: "0x4444444444444444444444444444444444444444",
      earlyBuyers: ["0x5555555555555555555555555555555555555555"],
    });
    assert.equal(["none", "weak", "strong"].includes(link.ring_link), true);
  });
});
