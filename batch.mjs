// Paid batch pre-trade check. Reuses preTradeCheck() and returns one compact row per unique token.

import { CACHE_TTLS, readCache } from "./cache.mjs";
import {
  PRETRADE_CHAINS,
  isEvmAddress,
  isSolanaAddress,
  normalizeTradeChain,
} from "./onchain.mjs";
import { preTradeCheck, SCREEN_NOTE } from "./pretrade.mjs";
import {
  BATCH_DEADLINE_MS,
  batchContext,
  batchGuard,
  markBatchExpired,
  runAsBatch,
} from "./batch-budget.mjs";
import { runAsBackgroundRpc } from "./onchain.mjs";

export const BATCH_MIN_ADDRESSES = 2;
export const BATCH_MAX_ADDRESSES = 10;
const USABLE = new Set(["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK"]);

function submittedAddresses(query = {}) {
  const raw = query.addresses ?? query.address ?? "";
  const parts = Array.isArray(raw) ? raw : [raw];
  return parts
    .flatMap((part) => String(part || "").split(","))
    .map((part) => part.trim())
    .filter(Boolean);
}

export function parseBatchQuery(query = {}) {
  const chainRaw = String(query.chain || "").trim();
  if (!chainRaw) {
    return { ok: false, status: 400, body: { error: "chain and addresses are required", supportedChains: PRETRADE_CHAINS } };
  }
  if (chainRaw.includes(",") || /\s/.test(chainRaw)) {
    return { ok: false, status: 400, body: { error: "One chain per batch request", supportedChains: PRETRADE_CHAINS } };
  }
  const chain = normalizeTradeChain(chainRaw);
  if (!chain) {
    return { ok: false, status: 400, body: { error: "Unknown chain", supportedChains: PRETRADE_CHAINS } };
  }
  const submitted = submittedAddresses(query);
  if (submitted.length < BATCH_MIN_ADDRESSES || submitted.length > BATCH_MAX_ADDRESSES) {
    return {
      ok: false,
      status: 400,
      body: {
        error: "addresses must contain 2 to 10 token addresses",
        submitted: submitted.length,
        singleCheck: "/pre-trade",
      },
    };
  }
  const unique = [];
  const seen = new Set();
  for (const address of submitted) {
    const looksSolana = isSolanaAddress(address) && !isEvmAddress(address);
    const looksEvm = isEvmAddress(address);
    if (chain === "solana") {
      if (!looksSolana) {
        return { ok: false, status: 400, body: { error: "Every address must be a Solana mint for chain=solana" } };
      }
    } else if (!looksEvm) {
      return {
        ok: false,
        status: 400,
        body: { error: looksSolana ? "Mixed chains are not accepted in one batch" : "Every address must be a 0x token address" },
      };
    }
    const normalized = chain === "solana" ? address : address.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    unique.push(normalized);
  }
  if (unique.length < BATCH_MIN_ADDRESSES) {
    return {
      ok: false,
      status: 400,
      body: {
        error: "Batch needs at least 2 unique token addresses. Use GET /pre-trade for one token.",
        submitted: submitted.length,
        unique: unique.length,
        singleCheck: "/pre-trade",
      },
    };
  }
  return { ok: true, chain, submitted: submitted.length, unique };
}

export function allTokensFresh(chain, tokens) {
  return tokens.every((token) => readCache(`pretrade:${chain}:${token}`, { ttlMs: CACHE_TTLS.price }).fresh);
}

function uncheckedRow(address, errorCode) {
  return {
    address,
    status: "not_checked",
    verdict_rating: "INSUFFICIENT_DATA",
    reason_codes: [],
    can_sell: null,
    buy_tax: null,
    sell_tax: null,
    known_token: false,
    data_timestamp: null,
    cached: false,
    stale: false,
    error_code: errorCode,
  };
}

function compactRow(address, body, cached, stale) {
  return {
    address,
    status: "checked",
    verdict_rating: body?.verdict_rating || "INSUFFICIENT_DATA",
    reason_codes: Array.isArray(body?.reason_codes) ? body.reason_codes : [],
    can_sell: body?.can_sell ?? null,
    buy_tax: body?.buy_tax ?? null,
    sell_tax: body?.sell_tax ?? null,
    known_token: Boolean(body?.known_token),
    data_timestamp: body?.data_timestamp || body?.checkedAt || null,
    cached: Boolean(cached),
    stale: Boolean(stale),
    error_code: null,
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  }
  const runners = Array.from({ length: Math.min(limit, items.length) }, () => run());
  await Promise.all(runners);
  return results;
}

export async function runBatchCheck(parsed, { check = preTradeCheck, deadlineMs = BATCH_DEADLINE_MS } = {}) {
  const started = Date.now();
  const deadline = started + Math.max(50, Number(deadlineMs) || BATCH_DEADLINE_MS);
  return runAsBackgroundRpc(() =>
    runAsBatch(parsed.chain, async () => {
      const rows = parsed.unique.map((address) => uncheckedRow(address, "BATCH_TIMEOUT"));
      let stopped = null;
      await mapLimit(parsed.unique, batchGuard.tokenConcurrency(), async (address, index) => {
        if (Date.now() >= deadline) {
          stopped = stopped || "BATCH_TIMEOUT";
          return;
        }
        const slot = batchGuard.beginToken();
        if (!slot.allowed) {
          rows[index] = uncheckedRow(address, "BATCH_TIMEOUT");
          stopped = stopped || "BATCH_TIMEOUT";
          return;
        }
        const cacheKey = `pretrade:${parsed.chain}:${address}`;
        const before = readCache(cacheKey, { ttlMs: CACHE_TTLS.price });
        try {
          const remaining = Math.max(50, deadline - Date.now());
          const result = await Promise.race([
            check({ chain: parsed.chain, address }),
            new Promise((resolve) => {
              setTimeout(() => resolve({ timedOut: true }), remaining);
            }),
          ]);
          if (result?.timedOut || Date.now() >= deadline) {
            rows[index] = uncheckedRow(address, batchContext()?.limitHit ? "BATCH_RPC_LIMIT" : "BATCH_TIMEOUT");
            stopped = stopped || rows[index].error_code;
            return;
          }
          if (batchContext()?.limitHit && result?.body?.verdict_rating === "INSUFFICIENT_DATA") {
            rows[index] = uncheckedRow(address, "BATCH_RPC_LIMIT");
            stopped = "BATCH_RPC_LIMIT";
            return;
          }
          rows[index] = compactRow(address, result?.body, before.fresh || before.stale, before.stale);
        } catch (err) {
          const code = err?.code === "BATCH_RPC_LIMIT" ? "BATCH_RPC_LIMIT" : "BATCH_TIMEOUT";
          rows[index] = uncheckedRow(address, code);
          stopped = code;
        } finally {
          batchGuard.endToken();
        }
      });
      if (Date.now() >= deadline) markBatchExpired();
      const checked = rows.filter((row) => row.status === "checked").length;
      const unchecked = rows.length - checked;
      const usable = rows.some((row) => row.status === "checked" && USABLE.has(row.verdict_rating));
      const body = {
        tool: "Pre-trade batch",
        chain: parsed.chain,
        submitted: parsed.submitted,
        unique: parsed.unique.length,
        checked,
        unchecked,
        partial: unchecked > 0,
        results: rows,
        note: SCREEN_NOTE,
      };
      batchGuard.noteResult({ partial: body.partial, cacheHit: rows.some((row) => row.cached) });
      return { usable, body, stopped };
    })
  );
}
