// In-process Launch Watch and archive backtest for the Render service.
// Idempotent per UTC day. A restart resumes from the runtime verdict log.
// Never logs RPC URLs.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadCommittedVerdicts,
  loadRuntimeVerdicts,
  runtimeVerdictsPath,
  serializeJsonl,
  writeFileAtomic,
} from "./metrics.mjs";
import { runLaunchWatch, DAILY_SAMPLE_CAP } from "./scripts/launch-watch.mjs";
import { runEstablishedWatch } from "./scripts/established-watch.mjs";
import { runArchiveBacktest } from "./scripts/archive-backtest.mjs";
import { snapshotRpcUsage, shouldBackoff } from "./rpc-usage.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
function statePath() {
  return process.env.X402_WATCH_STATE_PATH || path.join(ROOT, "data", "launch-watch-state.json");
}

let running = false;
let timer = null;

function keyedRpcConfigured() {
  return Boolean(
    String(process.env.BASE_RPC_URL || "").trim() &&
      String(process.env.ROBINHOOD_RPC_URL || "").trim() &&
      String(process.env.INK_RPC_URL || "").trim()
  );
}

export function readWatchState() {
  try {
    return JSON.parse(fs.readFileSync(statePath(), "utf8"));
  } catch {
    return {
      last_run_at: null,
      last_sampled: 0,
      last_established: 0,
      last_cu: 0,
      backtest_status: "not_started",
      runs: 0,
    };
  }
}

function writeWatchState(state) {
  fs.writeFileSync(statePath(), JSON.stringify(state, null, 2) + "\n");
}

export function snapshotWatchScheduler() {
  const state = readWatchState();
  const usage = snapshotRpcUsage();
  return {
    ...state,
    running,
    keyed_rpc_configured: keyedRpcConfigured(),
    rpc_source: keyedRpcConfigured() ? "keyed" : "public_fallback",
    daily_caps: DAILY_SAMPLE_CAP,
    backoff: shouldBackoff(),
    process_cu_today: usage.process_cu_today,
    monthly_cu_limit: usage.monthly_cu_limit,
    note: "Launch Watch runs inside this service. RPC URLs are not stored.",
  };
}

export function seedRuntimeVerdicts() {
  const runtimePath = runtimeVerdictsPath();
  const runtime = loadRuntimeVerdicts();
  if (runtime.length) return runtime.length;
  const committed = loadCommittedVerdicts();
  if (!committed.length) return 0;
  writeFileAtomic(runtimePath, serializeJsonl(committed));
  return committed.length;
}

export async function runWatchCycle({
  now = new Date(),
  launchFn = runLaunchWatch,
  establishedFn = runEstablishedWatch,
  backtestFn = runArchiveBacktest,
  runBacktest = true,
} = {}) {
  if (running) {
    return { skipped: true, reason: "already_running", state: snapshotWatchScheduler() };
  }
  running = true;
  const before = snapshotRpcUsage();
  try {
    seedRuntimeVerdicts();
    const verdictsPath = runtimeVerdictsPath();
    const launch = await launchFn({
      now,
      verdictsPath,
      resolveOutcomes: false,
    });
    const established = await establishedFn({
      now,
      verdictsPath,
      updateMetrics: async () => ({ metrics: null }),
    });
    let backtest = null;
    if (runBacktest) {
      const prior = readWatchState();
      if (prior.backtest_status !== "complete") {
        try {
          backtest = await backtestFn({ now });
        } catch (err) {
          backtest = {
            sample_size: 0,
            sample_target: 1,
            stopped_reason: String(err?.message || err).replace(/https?:\/\/\S+/g, "[redacted]").slice(0, 180),
          };
        }
      }
    }
    const after = snapshotRpcUsage();
    const state = {
      last_run_at: now.toISOString(),
      last_sampled: launch?.sampled ?? 0,
      last_established: established?.sampled ?? 0,
      last_cu: Math.max(0, after.process_cu_today - before.process_cu_today),
      backtest_status: backtest
        ? backtest.sample_size >= (backtest.sample_target || 0) && !backtest.stopped_reason
          ? "complete"
          : "partial"
        : readWatchState().backtest_status || "not_started",
      backtest_sample: backtest?.sample_size ?? readWatchState().backtest_sample ?? 0,
      runs: (readWatchState().runs || 0) + 1,
      rpc_source: keyedRpcConfigured() ? "keyed" : "public_fallback",
    };
    writeWatchState(state);
    return { skipped: false, launch, established, backtest, state };
  } finally {
    running = false;
  }
}

export function startWatchScheduler({ delayMs = 20_000, intervalMs = 60 * 60 * 1000 } = {}) {
  if (timer) return;
  const tick = () => {
    runWatchCycle().catch(() => {});
  };
  setTimeout(tick, delayMs);
  timer = setInterval(tick, intervalMs);
  if (typeof timer.unref === "function") timer.unref();
}

export function watchSchedulerRunning() {
  return running;
}
