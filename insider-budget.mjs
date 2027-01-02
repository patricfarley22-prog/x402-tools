// Paid /insider-check RPC budget. Other routes do not use these counters.
// Counters live in memory and reset on process restart or UTC day change.

import { AsyncLocalStorage } from "node:async_hooks";

function envNumber(name, fallback) {
  const raw = process.env[name];
  if (raw == null || String(raw).trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

export const INSIDER_RPC_DAILY_PER_CHAIN = envNumber("X402_INSIDER_RPC_DAILY", 4_000);
export const INSIDER_RPC_PER_CALL = envNumber("X402_INSIDER_RPC_PER_CALL", 120);

const insiderStore = new AsyncLocalStorage();

function utcDayStamp(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function createInsiderGuard({
  dailyPerChain = INSIDER_RPC_DAILY_PER_CHAIN,
  perCall = INSIDER_RPC_PER_CALL,
  now = () => new Date(),
} = {}) {
  let day = utcDayStamp(now());
  const dailyUsed = new Map();
  let rateLimited = 0;

  function roll() {
    const current = utcDayStamp(now());
    if (current !== day) {
      day = current;
      dailyUsed.clear();
    }
  }

  function dailyCount(chain) {
    roll();
    return dailyUsed.get(String(chain || "unknown")) || 0;
  }

  function dailyExhausted(chain) {
    return dailyCount(chain) >= dailyPerChain;
  }

  function charge(chain) {
    const store = insiderStore.getStore();
    if (!store) return { allowed: true };
    roll();
    const key = String(chain || store.chain || "unknown");
    const used = dailyUsed.get(key) || 0;
    if (used >= dailyPerChain || store.rpcUsed >= perCall) {
      rateLimited += 1;
      store.limitHit = true;
      const err = new Error(`Insider-check RPC budget exhausted for ${key}`);
      err.code = "INSIDER_RPC_LIMIT";
      throw err;
    }
    dailyUsed.set(key, used + 1);
    store.rpcUsed += 1;
    return { allowed: true, used: used + 1, callUsed: store.rpcUsed };
  }

  function snapshot() {
    roll();
    return {
      day,
      daily_limit_per_chain: dailyPerChain,
      daily_used: Object.fromEntries(dailyUsed),
      per_call_limit: perCall,
      rate_limit_errors: rateLimited,
    };
  }

  return { dailyExhausted, charge, snapshot };
}

export const insiderGuard = createInsiderGuard();

export function runAsInsiderCheck(chain, fn) {
  return insiderStore.run({ chain, rpcUsed: 0, limitHit: false }, fn);
}

export function chargeInsiderRpc(chain) {
  if (!insiderStore.getStore()) return;
  insiderGuard.charge(chain);
}
