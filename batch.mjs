// Paid batch pre-trade check. Reuses preTradeCheck() and returns one compact row per unique token.

import { CACHE_TTLS, readCache } from "./cache.mjs";
import {
  PRETRADE_CHAINS,
  isEvmAddress,
  isSolanaAddress,
  normalizeTradeChain,
} from "./onchain.mjs";
import { SCREEN_NOTE } from "./pretrade.mjs";
import { findTokenPoolDiscovery, inspectEvmToken, inspectSolanaMint } from "./onchain.mjs";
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

export async function screenToken(chain, address, deps = {}) {
  const flags = [];
  let rpcCalls = 0;
  const inspectEvm = deps.inspectEvm || inspectEvmToken;
  const inspectSol = deps.inspectSol || inspectSolanaMint;
  const discover = deps.discover || findTokenPoolDiscovery;
  try {
    if (chain === "solana") {
      rpcCalls += 1;
      const mint = await inspectSol(address);
      if (mint?.mintAuthority) flags.push("mint authority is still set");
      if (mint?.freezeAuthority) flags.push("freeze authority is still set");
    } else {
      rpcCalls += 1;
      const safety = await inspectEvm(chain, address, { includePools: false });
      if (!safety?.bytecodeSize && safety?.bytecodeSize !== 0) {
        // inspectEvmToken throws when bytecode is missing
      }
      if (safety?.proxy) flags.push("proxy contract");
      if (safety?.mintSelector) flags.push("mint selector in bytecode");
      if (safety?.pauseSelector) flags.push("pause selector in bytecode");
      if (safety?.blacklistSelector) flags.push("blacklist selector in bytecode");
      rpcCalls += 1;
      const discovery = await discover(chain, address);
      if (discovery?.complete === false) flags.push("pool discovery incomplete");
      else if (!discovery?.pools?.length) flags.push("no pool found");
    }
  } catch (err) {
    flags.push(String(err?.message || "screen read failed"));
  }
  return {
    address,
    result: flags.length ? "flagged" : "worth a full check",
    flags,
    full_check_route: "/pre-trade",
    rpc_calls: rpcCalls,
  };
}

export async function runBatchCheck(parsed, { screen = screenToken, deadlineMs = BATCH_DEADLINE_MS } = {}) {
  const started = Date.now();
  const deadline = started + Math.max(50, Number(deadlineMs) || BATCH_DEADLINE_MS);
  return runAsBackgroundRpc(() =>
    runAsBatch(parsed.chain, async () => {
      const rows = [];
      let rpcCalls = 0;
      await mapLimit(parsed.unique, 2, async (address) => {
        if (Date.now() >= deadline) {
          rows.push({
            address,
            result: "worth a full check",
            flags: ["screen timed out"],
            full_check_route: "/pre-trade",
          });
          return;
        }
        const row = await screen(parsed.chain, address);
        rpcCalls += Number(row.rpc_calls) || 0;
        rows.push({
          address: row.address,
          result: row.result,
          flags: row.flags,
          full_check_route: "/pre-trade",
        });
      });
      const body = {
        tool: "Pre-trade quick screen",
        chain: parsed.chain,
        submitted: parsed.submitted,
        unique: parsed.unique.length,
        results: parsed.unique.map((address) => rows.find((row) => row.address === address)),
        full_check_route: "/pre-trade",
        rpc_calls: rpcCalls,
        note: SCREEN_NOTE,
      };
      batchGuard.noteResult({ partial: false, cacheHit: false });
      return { usable: true, body, stopped: null };
    })
  );
}
