import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  aggregateMetrics,
  explorerTokenUrl,
  renderMetricsHtml,
  sanitizeVerdictRecord,
  selectExampleCases,
} from "../metrics.mjs";
import { MAX_SAMPLES_PER_CHAIN, pickLaunchTokens, runLaunchWatch } from "../scripts/launch-watch.mjs";
import { resolveRecordOutcomes } from "../scripts/update-metrics.mjs";
import { createFunnelStats, snapshotFunnelStats } from "../stats.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "x402-launch-watch-"));
const verdictsPath = path.join(tmpDir, "verdicts.jsonl");
const metricsPath = path.join(tmpDir, "metrics.json");

describe("Launch Watch sampling", () => {
  it("skips wrapped and stable quote tokens and keeps launch candidates", () => {
    const picked = pickLaunchTokens("base", [
      {
        token0: "0x4200000000000000000000000000000000000006",
        token1: "0x1111111111111111111111111111111111111111",
        dexId: "uniswap-v3",
      },
      {
        token0: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        token1: "0x2222222222222222222222222222222222222222",
        dexId: "uniswap-v3",
      },
    ]);
    assert.deepEqual(
      picked.map((row) => row.address),
      ["0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222"]
    );
    assert.equal(MAX_SAMPLES_PER_CHAIN, 100);
  });

  it("writes self_sampled verdicts for base, robinhood, and ink without counting sales", async () => {
    fs.writeFileSync(verdictsPath, "");
    const stats = createFunnelStats();
    const before = snapshotFunnelStats(stats);
    const result = await runLaunchWatch({
      now: new Date("2026-12-26T12:00:00.000Z"),
      verdictsPath,
      scanFn: async (chain) => ({
        pools: [
          {
            token0: chain === "robinhood" ? "0x0bd7d308f8e1639fab988df18a8011f41eacad73" : "0x4200000000000000000000000000000000000006",
            token1: chain === "ink" ? "0x3333333333333333333333333333333333333333" : "0x4444444444444444444444444444444444444444",
            dexId: "uniswap-v3",
          },
        ],
      }),
      checkFn: async ({ chain, address }) => ({
        status: 200,
        body: {
          chain,
          address,
          verdict_rating: chain === "ink" ? "HIGH_RISK" : "LOW_RISK",
          reason_codes: chain === "ink" ? ["HONEYPOT_SELL_FAILED"] : ["DEPLOYER_INSUFFICIENT_DATA"],
          price: { ok: true, priceUsd: 1, symbol: "TEST" },
          safety: { name: "Test Token", symbol: "TEST" },
          liquidity: { ok: true, topPools: [{ liquidityUsd: 20000 }] },
          can_sell: chain !== "ink",
          launchpad: chain === "ink" ? { detected: true, name: "sentry" } : { detected: false, name: null },
        },
      }),
      resolveOutcomes: false,
    });
    assert.equal(result.sampled, 3);
    const rows = fs
      .readFileSync(verdictsPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.equal(row.source, "self_sampled");
    }
    assert.equal(rows.some((row) => row.chain === "robinhood"), true);
    assert.equal(rows.some((row) => row.chain === "ink" && row.launchpad === "sentry"), true);
    const after = snapshotFunnelStats(stats);
    assert.equal(after.totals.paid200, before.totals.paid200);
    assert.equal(after.paidCallsByRoute["/pre-trade"], 0);
  });
});

describe("outcome resolution and proof metrics", () => {
  it("resolves 24h outcomes from injected on-chain reads without inventing a sale", async () => {
    const record = sanitizeVerdictRecord({
      id: "watch-1",
      chain: "robinhood",
      address: "0x5555555555555555555555555555555555555555",
      verdict: "HIGH_RISK",
      reason_codes: ["NO_LIQUIDITY"],
      timestamp: "2026-12-24T00:00:00.000Z",
      baseline_liquidity_usd: 50000,
      baseline_price_usd: 1,
      source: "self_sampled",
    });
    const resolved = await resolveRecordOutcomes(record, {
      now: new Date("2026-12-26T00:00:00.000Z"),
      deps: {
        priceFn: async () => 0.01,
        liquidityFn: async () => 1000,
        sellFn: async () => false,
      },
    });
    assert.equal(resolved.outcome_24h, "RUG");
    assert.equal(resolved.source, "self_sampled");
  });

  it("reports by_chain, by_launchpad, misses, dates, and real example cases", () => {
    const records = [
      {
        id: "a",
        chain: "ink",
        address: "0x3333333333333333333333333333333333333333",
        verdict: "HIGH_RISK",
        reason_codes: ["HONEYPOT_SELL_FAILED"],
        timestamp: "2026-12-20T00:00:00.000Z",
        outcome_24h: "RUG",
        source: "self_sampled",
        launchpad: "sentry",
        name: "Ink Sample",
        symbol: "INKS",
      },
      {
        id: "b",
        chain: "robinhood",
        address: "0x4444444444444444444444444444444444444444",
        verdict: "LOW_RISK",
        reason_codes: [],
        timestamp: "2026-12-21T00:00:00.000Z",
        outcome_24h: "RUG",
        source: "self_sampled",
        launchpad: "pons",
        symbol: "HOOD",
      },
      {
        id: "c",
        chain: "base",
        address: "0x4200000000000000000000000000000000000006",
        verdict: "LOW_RISK",
        reason_codes: ["DEPLOYER_INSUFFICIENT_DATA"],
        timestamp: "2026-12-26T01:43:37.876Z",
        source: "trial",
        symbol: "WETH",
        name: "Wrapped Ether",
      },
    ];
    const metrics = aggregateMetrics(records, { now: new Date("2026-12-26T12:00:00.000Z") });
    assert.equal(metrics.by_chain.ink.high_risk_flagged, 1);
    assert.equal(metrics.by_chain.ink.high_risk_rugged_or_unsellable, 1);
    assert.equal(metrics.by_chain.robinhood.low_risk_misses, 1);
    assert.equal(metrics.by_launchpad.sentry.high_risk_rugged_or_unsellable, 1);
    assert.equal(metrics.by_launchpad.pons.low_risk_misses, 1);
    assert.equal(metrics.dates_covered.from, "2026-12-20T00:00:00.000Z");
    assert.equal(metrics.dates_covered.to, "2026-12-26T01:43:37.876Z");
    assert.equal(metrics.misses.low_risk_later_rugged, 1);
    assert.equal(metrics.self_sampled_verdicts, 2);
    assert.ok(metrics.example_cases.length >= 3);
    assert.equal(metrics.example_cases[0].explorer_url.startsWith("https://"), true);
    const html = renderMetricsHtml(metrics, { publicBaseUrl: "https://x402-tools.onrender.com" });
    assert.match(html, /Calibration/);
    assert.match(html, /Example cases/);
    assert.match(html, /LOW_RISK misses/);
    assert.match(html, /By launchpad/);
    assert.equal(html.includes("SAFE"), false);
    assert.equal(explorerTokenUrl("ink", records[0].address), "https://explorer.inkonchain.com/token/0x3333333333333333333333333333333333333333");
    const examples = selectExampleCases(records, { now: new Date("2026-12-26T12:00:00.000Z") });
    assert.equal(examples.some((row) => row.what_happened_next === "Pending 24h check"), true);
  });
});
