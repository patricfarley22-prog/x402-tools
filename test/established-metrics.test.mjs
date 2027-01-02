import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { aggregateMetrics, buildEstablishedSample, buildFilterMetrics, sanitizeVerdictRecord } from "../metrics.mjs";
import { redactRpcUrl } from "../onchain.mjs";

function row(overrides) {
  return sanitizeVerdictRecord({
    id: overrides.id,
    chain: overrides.chain || "base",
    address: overrides.address || "0x1111111111111111111111111111111111111111",
    verdict: overrides.verdict,
    reason_codes: [],
    timestamp: "2026-12-20T00:00:00.000Z",
    source: "self_sampled",
    cohort: overrides.cohort || "launch",
    outcome_24h: overrides.outcome_24h || null,
    outcome_7d: overrides.outcome_7d || null,
    outcome_30d: overrides.outcome_30d || null,
    symbol: overrides.symbol || "TOK",
  });
}

describe("established sample and filter metrics", () => {
  it("keeps established LOW_RISK rug rates separate from new launches", () => {
    const records = [
      row({ id: "launch-low", verdict: "LOW_RISK", outcome_24h: "RUG", address: "0x1111111111111111111111111111111111111111" }),
      row({
        id: "est-low",
        verdict: "LOW_RISK",
        cohort: "established",
        outcome_7d: "ALIVE",
        outcome_30d: "ALIVE",
        address: "0x2222222222222222222222222222222222222222",
      }),
    ];
    const metrics = aggregateMetrics(records, { now: new Date("2027-01-02T00:00:00.000Z") });
    assert.equal(metrics.calibration.baseline_24h.all.resolved, 1);
    assert.equal(metrics.established_tokens.tracked, 1);
    assert.equal(metrics.established_tokens.low_risk_7d.resolved, 1);
    assert.equal(metrics.established_tokens.low_risk_7d.rug, 0);
    assert.equal(metrics.outreach_bars.resume, false);
  });

  it("reports catch rate and false alarm rate per chain", () => {
    const records = [
      row({ id: "rug-high", verdict: "HIGH_RISK", outcome_24h: "RUG", chain: "base" }),
      row({ id: "rug-low", verdict: "LOW_RISK", outcome_24h: "RUG", chain: "base", address: "0x2222222222222222222222222222222222222222" }),
      row({ id: "alive-high", verdict: "HIGH_RISK", outcome_24h: "ALIVE", chain: "ink", address: "0x3333333333333333333333333333333333333333" }),
      row({ id: "alive-low", verdict: "LOW_RISK", outcome_24h: "ALIVE", chain: "ink", address: "0x4444444444444444444444444444444444444444" }),
    ];
    const filter = buildFilterMetrics(records);
    assert.equal(filter.by_chain.base.rugs, 2);
    assert.equal(filter.by_chain.base.catch_rate_high, 0.5);
    assert.equal(filter.by_chain.ink.false_alarm_rate, 0.5);
    assert.equal(filter.pass_bar.met, false);
    const established = buildEstablishedSample(records);
    assert.equal(established.tracked, 0);
  });

  it("redacts keyed RPC URLs and leaves public URLs visible", () => {
    assert.equal(redactRpcUrl("https://mainnet.base.org"), "https://mainnet.base.org");
    assert.equal(
      redactRpcUrl("https://base-mainnet.g.alchemy.com/v2/abcdefghijklmnopqrstuvwxyz012345"),
      "https://base-mainnet.g.alchemy.com/[redacted]"
    );
    assert.equal(redactRpcUrl("https://base-mainnet.g.alchemy.com/v2/abcdefghijklmnopqrstuvwxyz012345").includes("abcdef"), false);
  });
});
