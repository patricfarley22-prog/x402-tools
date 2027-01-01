// Unpaid RPC and trial flood guards. Paid requests never consult these budgets.

import { AsyncLocalStorage } from "node:async_hooks";

export const TRIAL_GLOBAL_DAILY_LIMIT = Number(process.env.X402_TRIAL_GLOBAL_DAILY) || 200;
export const TRIAL_CONCURRENCY_LIMIT = Number(process.env.X402_TRIAL_CONCURRENCY) || 2;
export const UNPAID_RPC_DAILY_PER_CHAIN = Number(process.env.X402_UNPAID_RPC_DAILY) || 4_000;

const unpaidStore = new AsyncLocalStorage();

function utcDayStamp(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function runAsUnpaid(fn) {
  return unpaidStore.run({ unpaid: true }, fn);
}

export function isUnpaidRpcContext() {
  return unpaidStore.getStore()?.unpaid === true;
}

export function createTrialAbuseGuard({
  globalDailyLimit = TRIAL_GLOBAL_DAILY_LIMIT,
  concurrencyLimit = TRIAL_CONCURRENCY_LIMIT,
  rpcDailyPerChain = UNPAID_RPC_DAILY_PER_CHAIN,
  now = () => new Date(),
} = {}) {
  let day = utcDayStamp(now());
  let trialUsed = 0;
  let inflight = 0;
  const rpcUsed = new Map();

  function roll() {
    const current = utcDayStamp(now());
    if (current !== day) {
      day = current;
      trialUsed = 0;
      rpcUsed.clear();
    }
  }

  function beginTrial() {
    roll();
    if (inflight >= concurrencyLimit) {
      return { allowed: false, reason: "concurrency", retry: true };
    }
    if (trialUsed >= globalDailyLimit) {
      return { allowed: false, reason: "daily_budget", retry: false };
    }
    inflight += 1;
    trialUsed += 1;
    return { allowed: true, remaining: Math.max(0, globalDailyLimit - trialUsed), inflight };
  }

  function endTrial() {
    inflight = Math.max(0, inflight - 1);
  }

  function consumeUnpaidRpc(chain) {
    if (!isUnpaidRpcContext()) return { allowed: true };
    roll();
    const key = String(chain || "unknown");
    const used = rpcUsed.get(key) || 0;
    if (used >= rpcDailyPerChain) {
      return { allowed: false, reason: "rpc_budget", chain: key };
    }
    rpcUsed.set(key, used + 1);
    return { allowed: true, used: used + 1 };
  }

  function snapshot() {
    roll();
    return {
      day,
      trial_used: trialUsed,
      trial_limit: globalDailyLimit,
      trial_inflight: inflight,
      trial_concurrency: concurrencyLimit,
      unpaid_rpc_limit_per_chain: rpcDailyPerChain,
      unpaid_rpc_used: Object.fromEntries(rpcUsed),
    };
  }

  return { beginTrial, endTrial, consumeUnpaidRpc, snapshot };
}

export const trialAbuseGuard = createTrialAbuseGuard();
