import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { aggregateMetrics, renderMetricsHtml } from "../metrics.mjs";
import { dailyCap, DAILY_SAMPLE_CAP } from "../scripts/launch-watch.mjs";
import { snapshotRpcUsage, shouldBackoff, ALCHEMY_FREE_CU_PER_MONTH } from "../rpc-usage.mjs";
import { renderStatusHtml } from "../status.mjs";

describe("backtest labeling and launch-watch backoff", () => {
  it("labels backtest numbers separately from live pass bars", () => {
    const metrics = aggregateMetrics([]);
    metrics.insider_backtest = {
      label: "backtest",
      separation: "Backtest numbers are separate from live forward-tracked results. Live pass bars do not include backtest data.",
      version: "1.15.3",
      as_of: "2027-01-02T00:00:00.000Z",
      ring_memory: "off",
      public_flagged: 6,
      public_cases_checked: 6,
      sample_size: 55,
      sample_24h: { catch_rate: 0.5, rugs: 4, false_alarm_rate: 0.1, alive: 10, unknown: 40 },
      sample_7d: { catch_rate: 0.5, rugs: 4, false_alarm_rate: 0.1, alive: 10 },
      sample_pending_7d: 0,
    };
    const html = renderMetricsHtml(metrics);
    assert.match(html, /Label: backtest/);
    assert.match(html, /Live pass bars do not include backtest data/);
    assert.match(html, /Ring memory: off/);
    assert.equal(metrics.pass_bar?.resolved ?? metrics.filter_metrics?.all?.rugs ?? 0, 0);
  });

  it("halves the daily sample cap when backoff is on", () => {
    assert.equal(DAILY_SAMPLE_CAP.robinhood, 50);
    assert.equal(DAILY_SAMPLE_CAP.base, 15);
    assert.equal(DAILY_SAMPLE_CAP.ink, 10);
    assert.equal(dailyCap("robinhood"), 50);
    assert.equal(dailyCap("robinhood", { backoff: true }), 25);
    assert.equal(dailyCap("base", { backoff: true }), 7);
  });

  it("shows RPC usage against the free monthly limit on status", () => {
    const usage = snapshotRpcUsage();
    assert.equal(usage.monthly_cu_limit, ALCHEMY_FREE_CU_PER_MONTH);
    assert.equal(typeof shouldBackoff(usage), "boolean");
    const html = renderStatusHtml({
      version: "1.15.3",
      rpc_usage: usage,
      generatedAt: "2027-01-02T00:00:00.000Z",
    });
    assert.match(html, /RPC usage/);
    assert.match(html, /estimated CU this month/);
    assert.doesNotMatch(html, /alchemy\.com/);
  });
});
