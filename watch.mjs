// /watch answers from stored change history. The route stays disabled until Patric approves the price.

import { isEvmAddress, normalizeTradeChain } from "./onchain.mjs";
import { changesSince, loadWatchState, tokenHistory, WATCH_CHAINS } from "./change-watch.mjs";

export const WATCH_MAX_ADDRESSES = 20;
export const WATCH_PRICE = "$0.005";

function submittedAddresses(query = {}) {
  const raw = query.addresses ?? query.address ?? "";
  const parts = Array.isArray(raw) ? raw : [raw];
  return parts
    .flatMap((part) => String(part || "").split(","))
    .map((part) => part.trim())
    .filter(Boolean);
}

export function parseWatchQuery(query = {}) {
  const chain = normalizeTradeChain(query.chain);
  if (!query.chain) return { ok: false, status: 400, body: { error: "chain and addresses are required", supportedChains: WATCH_CHAINS } };
  if (!chain || !WATCH_CHAINS.includes(chain)) {
    return { ok: false, status: 400, body: { error: "chain must be base, robinhood, or ink", supportedChains: WATCH_CHAINS } };
  }
  const submitted = submittedAddresses(query);
  if (!submitted.length || submitted.length > WATCH_MAX_ADDRESSES) {
    return { ok: false, status: 400, body: { error: "addresses must contain 1 to 20 token addresses" } };
  }
  const unique = [];
  const seen = new Set();
  for (const address of submitted) {
    if (!isEvmAddress(address)) return { ok: false, status: 400, body: { error: "Every address must be a 0x token address" } };
    const normalized = address.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    unique.push(normalized);
  }
  let since = null;
  if (query.changes_since || query.since) {
    const parsed = Date.parse(query.changes_since || query.since);
    if (!Number.isFinite(parsed)) return { ok: false, status: 400, body: { error: "changes_since must be an ISO timestamp" } };
    since = new Date(parsed).toISOString();
  }
  return { ok: true, chain, unique, since };
}

export function buildWatchAnswer(parsed, state = loadWatchState()) {
  const results = parsed.unique.map((address) => {
    const history = tokenHistory(parsed.chain, address, state);
    if (!history) {
      return {
        address,
        risk_level: "INSUFFICIENT_DATA",
        confidence: "low",
        changes_since: [],
        turned_hostile: false,
        status: "not_checked",
        note: "No stored history for this token yet.",
      };
    }
    const changes = changesSince(history, parsed.since).map((event) => ({
      what: event.kind,
      when: event.at,
      proof: event.proof || null,
      detail: event.detail || null,
    }));
    return {
      address,
      risk_level: history.turned_hostile ? "HIGH_RISK" : history.first_rating || "INSUFFICIENT_DATA",
      confidence: history.last_scan_status === "not_checked" ? "low" : "medium",
      changes_since: changes,
      turned_hostile: Boolean(history.turned_hostile),
      rechecked_at: history.rechecked_at || null,
      status: history.last_scan_status || "ok",
    };
  });
  return {
    tool: "Watch",
    chain: parsed.chain,
    changes_since: parsed.since,
    results,
    note: "Automated on-chain change history only, not financial advice.",
  };
}
