// Clean backtest using archive reads. Ring memory stays off.
// Resumable: tokens already graded in the output file are skipped.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inspectInsider } from "../insider.mjs";
import { blockAtOrAfter, gradeWindow, readArchiveState } from "../archive-state.mjs";
import { evmRpc } from "../onchain.mjs";
import { snapshotRpcUsage, shouldBackoff } from "../rpc-usage.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, "..", "data", "insider-backtest.json");
const FACTORY = "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e";
const TOKEN_LAUNCHED = "0x8d4aad4953d0ca700d468f3753aa14432d1b35b43ec6409f051fb6aa43a89607";
export const BACKTEST_SAMPLE_CAP = 100;
export const BACKTEST_CU_CAP = 2_000_000;

const PUBLIC = new Set([
  "0x5e55f18453545d0d4314c5106a2d8db934298e95",
  "0x80baa4b3bfac6f4978700df824b1b3d98e889136",
  "0x8fcf98e1348d3ddee46cdd15a5c7d9a8d423077d",
  "0xfe51aaf6af1ec2eb9286e0bdc3c9dc39240cb8f5",
  "0x948647a06a6422dceea3711297f82aef68ec641c",
  "0x9708efb3ba2e5d23e973cae1a8599606333cd4ad",
]);

function signalRating(row) {
  const exempt = row.exempt_wallets_supply_pct;
  const cluster = row.largest_cluster_supply_pct;
  const bundled = row.bundled_supply_pct;
  if ((typeof exempt === "number" && exempt >= 50) || (typeof cluster === "number" && cluster >= 50)) return "HIGH_RISK";
  if (
    (typeof exempt === "number" && exempt >= 20) ||
    (typeof cluster === "number" && cluster >= 30) ||
    (typeof bundled === "number" && bundled >= 30)
  ) {
    return "ELEVATED_RISK";
  }
  if (row.status !== "checked") return "INSUFFICIENT_DATA";
  return "LOW_RISK";
}

function flagged(rating) {
  return rating === "HIGH_RISK" || rating === "ELEVATED_RISK";
}

function rates(rows, field) {
  const resolved = rows.filter((row) => row[field] === "RUG" || row[field] === "ALIVE" || row[field] === "DIED");
  const rugs = resolved.filter((row) => row[field] === "RUG");
  const alive = resolved.filter((row) => row[field] === "ALIVE");
  const caught = rugs.filter((row) => flagged(row.rating));
  const falseAlarms = alive.filter((row) => row.rating === "HIGH_RISK");
  return {
    resolved: resolved.length,
    rugs: rugs.length,
    alive: alive.length,
    unknown: rows.filter((row) => row[field] === "UNKNOWN").length,
    pending: rows.filter((row) => row[field] == null).length,
    catch_rate: rugs.length ? caught.length / rugs.length : null,
    false_alarm_rate: alive.length ? falseAlarms.length / alive.length : null,
    caught: caught.length,
    false_alarms: falseAlarms.length,
  };
}

function readExisting() {
  try {
    return JSON.parse(fs.readFileSync(OUT, "utf8"));
  } catch {
    return { sample: [], public_cases: [] };
  }
}

function writeReport(report) {
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
}

async function listLaunches(fromBlock, toBlock, limit) {
  const logs = [];
  for (let end = toBlock; end >= fromBlock && logs.length < limit; end -= 2000) {
    const start = Math.max(fromBlock, end - 1999);
    const chunk = await evmRpc(
      "robinhood",
      "eth_getLogs",
      [{ address: FACTORY, fromBlock: "0x" + start.toString(16), toBlock: "0x" + end.toString(16), topics: [TOKEN_LAUNCHED] }],
      { ttlMs: 1, timeoutMs: 12000 }
    );
    for (const log of chunk || []) {
      const token = ("0x" + String(log.topics?.[1] || "").slice(-40)).toLowerCase();
      logs.push({ address: token, block: Number(BigInt(log.blockNumber)), tx: log.transactionHash });
    }
  }
  return logs;
}

export async function runArchiveBacktest({
  sampleCap = BACKTEST_SAMPLE_CAP,
  cuCap = BACKTEST_CU_CAP,
  now = new Date(),
} = {}) {
  const startedCu = snapshotRpcUsage().process_cu_today;
  const existing = readExisting();
  const done = new Map((existing.sample || []).map((row) => [row.address, row]));
  const latest = Number(BigInt(await evmRpc("robinhood", "eth_blockNumber", [], { ttlMs: 1, timeoutMs: 8000 })));
  const latestBlock = await evmRpc("robinhood", "eth_getBlockByNumber", ["0x" + latest.toString(16), false], {
    ttlMs: 1,
    timeoutMs: 8000,
  });
  const latestTs = Number(BigInt(latestBlock.timestamp));
  // Keep launches old enough that the 7-day window has elapsed.
  const toBlock = await blockAtOrAfter("robinhood", latestTs - 8 * 86400, latest);
  const fromBlock = await blockAtOrAfter("robinhood", latestTs - 28 * 86400, latest);
  const launches = await listLaunches(fromBlock, toBlock, sampleCap * 3);
  const sample = [];
  const seen = new Set();
  for (const launch of launches) {
    if (PUBLIC.has(launch.address) || seen.has(launch.address)) continue;
    seen.add(launch.address);
    sample.push(launch);
    if (sample.length >= sampleCap) break;
  }

  const rows = [];
  let stopped = null;
  for (const launch of sample) {
    const prior = done.get(launch.address);
    if (prior && prior.outcome_7d && prior.outcome_7d !== "UNKNOWN" && prior.baseline_liquidity_usd != null) {
      rows.push(prior);
      continue;
    }
    const used = snapshotRpcUsage().process_cu_today - startedCu;
    if (used >= cuCap || shouldBackoff()) {
      stopped = used >= cuCap ? "cu_cap" : "backoff";
      if (prior) rows.push(prior);
      continue;
    }
    const insider = await inspectInsider({
      chain: "robinhood",
      address: launch.address,
      ringMemory: false,
      timeoutMs: 20_000,
    });
    const launchBlock = await evmRpc("robinhood", "eth_getBlockByNumber", ["0x" + launch.block.toString(16), false], {
      ttlMs: 1,
      timeoutMs: 8000,
    });
    const launchTs = Number(BigInt(launchBlock?.timestamp || "0x0"));
    const block24 = launchTs ? await blockAtOrAfter("robinhood", launchTs + 86400, latest) : null;
    const block7 = launchTs ? await blockAtOrAfter("robinhood", launchTs + 7 * 86400, latest) : null;
    const baseline = await readArchiveState("robinhood", launch.address, launch.block);
    const at24 = block24 ? await readArchiveState("robinhood", launch.address, block24) : null;
    const at7 = block7 ? await readArchiveState("robinhood", launch.address, block7) : null;
    const rating = signalRating(insider);
    rows.push({
      address: launch.address,
      launch_block: launch.block,
      launch_ts: launchTs || null,
      rating,
      ring_memory: "off",
      ring_link: insider.ring_link || "none",
      exempt_wallets_supply_pct: insider.exempt_wallets_supply_pct,
      bundled_supply_pct: insider.bundled_supply_pct,
      largest_cluster_supply_pct: insider.largest_cluster_supply_pct,
      baseline_price_usd: baseline?.price_usd ?? null,
      baseline_liquidity_usd: baseline?.liquidity_usd ?? null,
      baseline_source: baseline?.source || null,
      outcome_24h: at24 ? gradeWindow(baseline, at24) : null,
      outcome_7d: at7 ? gradeWindow(baseline, at7) : null,
      state_24h: at24,
      state_7d: at7,
    });
    writeReport(buildReport({ existing, rows, sampleSize: sample.length, stopped, startedCu, now }));
  }

  const report = buildReport({ existing, rows, sampleSize: sample.length, stopped, startedCu, now });
  writeReport(report);
  return report;
}

function buildReport({ existing, rows, sampleSize, stopped, startedCu, now }) {
  const usage = snapshotRpcUsage();
  return {
    version: "1.15.3",
    as_of: now.toISOString(),
    label: "backtest",
    separation: "Backtest numbers are separate from live forward-tracked results. Live pass bars do not include backtest data.",
    ring_memory: "off",
    signals: "snipe-tax exemption, bundle, and cluster only, from launch-time reads",
    archive: "Window readings use historical state at launch, launch plus 24 hours, and launch plus 7 days.",
    public_cases_checked: existing.public_cases_checked ?? 6,
    public_flagged: existing.public_flagged ?? 6,
    public_cases: existing.public_cases || [],
    sample_size: rows.length,
    sample_target: sampleSize,
    sample_24h: rates(rows, "outcome_24h"),
    sample_7d: rates(rows, "outcome_7d"),
    sample_pending_7d: rows.filter((row) => row.outcome_7d == null).length,
    stopped_reason: stopped,
    cu_used: usage.process_cu_today - startedCu,
    cu_cap: BACKTEST_CU_CAP,
    sample: rows,
    outcome_limit:
      "A window stays UNKNOWN when baseline or later price, liquidity, or sell readings are missing. Missing data is never marked RUG. Sell simulation is recorded only when the reading is proven.",
  };
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runArchiveBacktest()
    .then((report) => {
      console.log(
        JSON.stringify(
          {
            sample: report.sample_size,
            h24: report.sample_24h,
            d7: report.sample_7d,
            cu_used: report.cu_used,
            stopped: report.stopped_reason,
          },
          null,
          2
        )
      );
    })
    .catch((err) => {
      console.error(String(err?.message || err));
      process.exitCode = 1;
    });
}
