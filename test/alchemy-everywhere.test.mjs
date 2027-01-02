import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { aggregateMetrics, renderMetricsHtml } from "../metrics.mjs";
import { dailyCap } from "../scripts/launch-watch.mjs";
import { runWatchCycle, snapshotWatchScheduler } from "../watch-scheduler.mjs";
import { renderStatusHtml } from "../status.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "x402-watch-"));
process.env.X402_WATCH_STATE_PATH = path.join(tmp, "watch-state.json");
process.env.X402_VERDICTS_RUNTIME_PATH = path.join(tmp, "verdicts-runtime.jsonl");

describe("in-process watch scheduler and archive backtest", () => {
  it("does not start a second watch cycle while one is running", async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const first = runWatchCycle({
      launchFn: async () => {
        await gate;
        return { sampled: 1 };
      },
      establishedFn: async () => ({ sampled: 0 }),
      runBacktest: false,
    });
    const second = await runWatchCycle({
      launchFn: async () => ({ sampled: 9 }),
      establishedFn: async () => ({ sampled: 0 }),
      runBacktest: false,
    });
    assert.equal(second.skipped, true);
    assert.equal(second.reason, "already_running");
    release();
    const done = await first;
    assert.equal(done.skipped, false);
    assert.equal(done.launch.sampled, 1);
  });

  it("keeps the GitHub Action from sampling launches a second time", () => {
    const workflow = fs.readFileSync(new URL("../.github/workflows/launch-watch.yml", import.meta.url), "utf8");
    assert.equal(workflow.includes("node scripts/launch-watch.mjs"), false);
    assert.equal(workflow.includes("node scripts/established-watch.mjs"), false);
    assert.match(workflow, /Render service/);
  });

  it("halves daily caps when backoff is on", () => {
    assert.equal(dailyCap("robinhood", { backoff: true }), 25);
    assert.equal(dailyCap("ink", { backoff: true }), 5);
  });

  it("labels backtest numbers separately and shows the watch run on status", () => {
    const metrics = aggregateMetrics([]);
    metrics.insider_backtest = {
      label: "backtest",
      separation: "Backtest numbers are separate from live forward-tracked results. Live pass bars do not include backtest data.",
      version: "1.15.3",
      sample_size: 55,
      sample_24h: { catch_rate: null, rugs: 0, false_alarm_rate: null, alive: 0, unknown: 55 },
      sample_7d: { catch_rate: null, rugs: 0, false_alarm_rate: null, alive: 0 },
      sample_pending_7d: 0,
    };
    const html = renderMetricsHtml(metrics);
    assert.match(html, /Label: backtest/);
    assert.match(html, /Live pass bars do not include backtest data/);
    const status = renderStatusHtml({
      version: "1.15.3",
      launch_watch: {
        last_run_at: "2027-01-02T18:00:00.000Z",
        last_sampled: 12,
        last_cu: 4000,
        rpc_source: "keyed",
        backtest_status: "partial",
      },
      generatedAt: "2027-01-02T18:00:00.000Z",
    });
    assert.match(status, /Launch Watch/);
    assert.match(status, /sampled 12/);
    assert.doesNotMatch(status, /alchemy\.com\/v2\//);
    assert.equal(typeof snapshotWatchScheduler().rpc_source, "string");
  });

  it("stores Launch Watch state apart from the change-watch state file", () => {
    const source = fs.readFileSync(new URL("../watch-scheduler.mjs", import.meta.url), "utf8");
    assert.match(source, /launch-watch-state\.json/);
    assert.equal(source.includes("data\", \"watch-state.json"), false);
  });
});
