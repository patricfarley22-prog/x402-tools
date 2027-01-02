// RPC usage meter. Counts calls and estimates Alchemy compute units.
// Never stores or prints RPC URLs.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const USAGE_PATH = path.join(ROOT, "data", "rpc-usage.json");

export const ALCHEMY_FREE_CU_PER_MONTH = 30_000_000;
export const BACKOFF_CU_FRACTION = 0.7;
export const CU_BY_METHOD = {
  eth_blockNumber: 10,
  eth_getBlockByNumber: 20,
  eth_call: 26,
  eth_getLogs: 60,
  eth_getCode: 20,
  eth_getTransactionCount: 20,
  eth_getTransactionByHash: 20,
  eth_chainId: 0,
};

const live = {
  day: utcDay(),
  calls: 0,
  cu: 0,
  by_method: {},
};

function utcDay(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function roll() {
  const day = utcDay();
  if (live.day !== day) {
    live.day = day;
    live.calls = 0;
    live.cu = 0;
    live.by_method = {};
  }
}

export function cuForMethod(method) {
  return CU_BY_METHOD[method] ?? 25;
}

export function noteRpcCall(method) {
  roll();
  const cu = cuForMethod(method);
  live.calls += 1;
  live.cu += cu;
  live.by_method[method] = (live.by_method[method] || 0) + 1;
  return cu;
}

export function readCommittedUsage() {
  try {
    return JSON.parse(fs.readFileSync(USAGE_PATH, "utf8"));
  } catch {
    return null;
  }
}

export function snapshotRpcUsage() {
  roll();
  const committed = readCommittedUsage();
  const monthCu = Number(committed?.estimated_cu_month || 0) + live.cu;
  const tight = monthCu >= ALCHEMY_FREE_CU_PER_MONTH * BACKOFF_CU_FRACTION;
  return {
    day: live.day,
    process_calls_today: live.calls,
    process_cu_today: live.cu,
    launch_watch_calls_last_run: committed?.calls ?? null,
    launch_watch_cu_last_run: committed?.cu ?? null,
    estimated_cu_month: monthCu,
    monthly_cu_limit: ALCHEMY_FREE_CU_PER_MONTH,
    backoff: tight || committed?.backoff === true,
    backoff_rule: "Back off when estimated monthly compute units reach 70% of the 30 million free-tier monthly limit.",
    note: "Compute units are estimated from method weights. RPC URLs are not stored.",
  };
}

export function shouldBackoff(usage = snapshotRpcUsage()) {
  return usage.backoff === true;
}

export function writeUsageSnapshot( partial ) {
  const current = readCommittedUsage() || {};
  const next = {
    ...current,
    ...partial,
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(USAGE_PATH, JSON.stringify(next, null, 2) + "\n");
  return next;
}
