// Background change detection for tokens already checked on Base, Robinhood Chain, and Ink.
// A failed data call is stored as not_checked. It is never treated as a hostile change.
// State is written to committed data files so a Render restart can resume.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evmRpc, findTokenPoolDiscovery, normalizeTradeChain } from "./onchain.mjs";
import { lookupKnownToken } from "./known-tokens.mjs";
import { simulateTokenTrade } from "./trade-sim.mjs";
function parseJsonl(text) {
  return String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function readTextFile(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function writeFileAtomic(filePath, contents) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, contents);
  fs.renameSync(tmp, filePath);
}

function loadCommittedVerdicts() {
  return parseJsonl(readTextFile(path.join(ROOT, "data", "verdicts.jsonl")));
}

function sanitizeVerdictRecord(input) {
  const src = input && typeof input === "object" ? input : {};
  return {
    chain: String(src.chain || "").toLowerCase(),
    address: String(src.address || "").toLowerCase(),
    verdict: src.verdict || "INSUFFICIENT_DATA",
    timestamp: src.timestamp || null,
    baseline_can_sell: src.baseline_can_sell ?? null,
    baseline_liquidity_usd: src.baseline_liquidity_usd ?? null,
    symbol: src.symbol || null,
    name: src.name || null,
    source: src.source || null,
  };
}

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export const WATCH_CHAINS = ["base", "robinhood", "ink"];
export const WATCH_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
export const WATCH_TOKEN_CAP = 24;
export const WATCH_RPC_PER_HOUR = 360;
export const SIM_WINDOWS = [
  { key: "1h", ms: 60 * 60 * 1000 },
  { key: "24h", ms: 24 * 60 * 60 * 1000 },
  { key: "7d", ms: 7 * 24 * 60 * 60 * 1000 },
];

const TOPICS = {
  ownership: "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0",
  paused: "0x62e78cea01bee320cd4e420270b5ea74000d11b0c9f74754ebdbfc544b05a258",
  unpaused: "0x5db9ee0a495bf2e6ff9c91a7834c1ba4fdd244a5e8aa4e537bd38aeae4b073aa",
  upgraded: "0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b",
  transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
};

const HOSTILE_KINDS = new Set([
  "sell_failed",
  "pause_on",
  "blacklist_on",
  "ownership_regained",
  "proxy_upgraded",
  "liquidity_removed",
  "mint_after_launch",
  "deployer_large_sell",
  "tax_raised",
]);

let rpcUsed = [];
let lastRun = null;

export function watchStatePath() {
  return path.join(ROOT, "data", "watch-state.json");
}

export function watchEventsPath() {
  return path.join(ROOT, "data", "watch-events.jsonl");
}

export function explorerTxUrl(chain, hash) {
  const tx = String(hash || "").trim();
  if (!tx) return null;
  if (chain === "robinhood") return `https://robinhoodchain.blockscout.com/tx/${tx}`;
  if (chain === "ink") return `https://explorer.inkonchain.com/tx/${tx}`;
  if (chain === "base") return `https://basescan.org/tx/${tx}`;
  return null;
}

function emptyState() {
  return {
    schema_version: "1.0",
    updated_at: null,
    tokens: {},
    engine: {
      rpc_calls_last_hour: 0,
      rpc_limit_per_hour: WATCH_RPC_PER_HOUR,
      tokens_watched: 0,
      last_run_at: null,
      last_error: null,
      mode: "all_recent",
    },
  };
}

export function loadWatchState(file = watchStatePath()) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object") return emptyState();
    return { ...emptyState(), ...parsed, tokens: parsed.tokens || {}, engine: { ...emptyState().engine, ...(parsed.engine || {}) } };
  } catch {
    return emptyState();
  }
}

export function loadWatchEvents(file = watchEventsPath()) {
  return parseJsonl(readTextFile(file));
}

function noteRpc() {
  const now = Date.now();
  rpcUsed = rpcUsed.filter((at) => now - at < 60 * 60 * 1000);
  rpcUsed.push(now);
  return rpcUsed.length;
}

export function rpcCallsLastHour(now = Date.now()) {
  rpcUsed = rpcUsed.filter((at) => now - at < 60 * 60 * 1000);
  return rpcUsed.length;
}

export function watchRoutesEnabled() {
  const flag = String(process.env.WATCH_ROUTES_ENABLED || "").trim().toLowerCase();
  if (flag === "0" || flag === "false") return false;
  return true;
}

export function selectWatchTokens(records, { now = new Date(), paidOnly = false, cap = WATCH_TOKEN_CAP } = {}) {
  const cutoff = now.getTime() - WATCH_LOOKBACK_MS;
  const paidCutoff = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const chosen = new Map();
  for (const raw of records || []) {
    const row = sanitizeVerdictRecord(raw);
    if (!WATCH_CHAINS.includes(row.chain)) continue;
    const ts = Date.parse(row.timestamp || "");
    if (!Number.isFinite(ts) || ts < cutoff) continue;
    if (paidOnly && row.source !== "paid" && row.source !== "trial") continue;
    if (paidOnly && ts < paidCutoff) continue;
    const key = `${row.chain}:${row.address}`;
    const prev = chosen.get(key);
    if (!prev || Date.parse(prev.first_checked_at) > ts) {
      chosen.set(key, {
        chain: row.chain,
        address: row.address,
        first_checked_at: prev ? prev.first_checked_at : row.timestamp,
        first_rating: prev ? prev.first_rating : row.verdict,
        baseline_can_sell: row.baseline_can_sell,
        baseline_liquidity_usd: row.baseline_liquidity_usd,
        symbol: row.symbol,
        name: row.name,
        source: row.source,
      });
    } else if (ts < Date.parse(prev.first_checked_at)) {
      prev.first_checked_at = row.timestamp;
      prev.first_rating = row.verdict;
    }
  }
  return [...chosen.values()]
    .sort((a, b) => String(a.first_checked_at).localeCompare(String(b.first_checked_at)))
    .slice(0, cap);
}

function topicAddress(topic) {
  const hex = String(topic || "").replace(/^0x/, "");
  if (hex.length < 40) return null;
  return `0x${hex.slice(-40)}`.toLowerCase();
}

function classifyLog(chain, log, token) {
  const topic0 = String(log?.topics?.[0] || "").toLowerCase();
  const tx = log?.transactionHash || null;
  const proof = explorerTxUrl(chain, tx);
  const at = null;
  if (topic0 === TOPICS.ownership) {
    const next = topicAddress(log.topics?.[2]);
    const zero = !next || next === "0x0000000000000000000000000000000000000000";
    return {
      kind: zero ? "ownership_renounced" : "ownership_regained",
      hostile: !zero,
      tx,
      proof,
      at,
      detail: zero ? "Ownership was transferred to the zero address." : `Ownership was transferred to ${next}.`,
    };
  }
  if (topic0 === TOPICS.paused) {
    return { kind: "pause_on", hostile: true, tx, proof, at, detail: "A pause event was emitted." };
  }
  if (topic0 === TOPICS.upgraded) {
    return { kind: "proxy_upgraded", hostile: true, tx, proof, at, detail: "A proxy Upgraded event was emitted." };
  }
  if (topic0 === TOPICS.transfer) {
    const from = topicAddress(log.topics?.[1]);
    if (from === "0x0000000000000000000000000000000000000000") {
      return { kind: "mint_after_launch", hostile: true, tx, proof, at, detail: "A mint Transfer from the zero address was seen after the first check." };
    }
  }
  return null;
}

async function readLogs(chain, address, fromBlock, toBlock) {
  noteRpc();
  const logs = await evmRpc(
    chain,
    "eth_getLogs",
    [
      {
        address,
        fromBlock: `0x${fromBlock.toString(16)}`,
        toBlock: `0x${toBlock.toString(16)}`,
      },
    ],
    { ttlMs: 1, timeoutMs: 8000 }
  );
  return Array.isArray(logs) ? logs : [];
}

async function latestBlock(chain) {
  noteRpc();
  const hex = await evmRpc(chain, "eth_blockNumber", [], { ttlMs: 1, timeoutMs: 5000 });
  return Number(BigInt(hex));
}

export function tokenHistory(chain, address, state = loadWatchState()) {
  const key = `${normalizeTradeChain(chain) || chain}:${String(address || "").toLowerCase()}`;
  return state.tokens?.[key] || null;
}

export function changesSince(history, since) {
  const sinceMs = since ? Date.parse(since) : 0;
  const events = Array.isArray(history?.events) ? history.events : [];
  return events.filter((event) => {
    if (event.status === "not_checked") return false;
    const at = Date.parse(event.at || "");
    return Number.isFinite(at) && at >= (Number.isFinite(sinceMs) ? sinceMs : 0);
  });
}

export function turnedHostile(history) {
  return Boolean(history?.turned_hostile);
}

export function applyWatchFields(body, state = loadWatchState()) {
  if (!body || typeof body !== "object") return body;
  const history = tokenHistory(body.chain, body.address, state);
  if (!history) return body;
  const next = {
    ...body,
    rechecked_at: history.rechecked_at || null,
    last_change: history.last_change || null,
  };
  if (history.risk_went_up) {
    const codes = Array.isArray(next.reason_codes) ? [...next.reason_codes] : [];
    if (!codes.includes("changed_after_launch")) codes.push("changed_after_launch");
    next.reason_codes = codes;
    if (next.verdict_rating === "LOW_RISK") next.verdict_rating = "ELEVATED_RISK";
    if (next.verdict === "LOW_RISK") next.verdict = "ELEVATED_RISK";
  }
  return next;
}

export function hostileAfterLaunchSummary(state = loadWatchState()) {
  const rows = Object.values(state.tokens || {}).filter((row) => row.turned_hostile);
  const hours = rows
    .map((row) => row.hostile_after_hours)
    .filter((value) => Number.isFinite(value));
  return {
    tokens_turned_hostile: rows.length,
    median_hours_after_first_check: hours.length ? hours.slice().sort((a, b) => a - b)[Math.floor(hours.length / 2)] : null,
    examples: rows.slice(0, 8).map((row) => ({
      chain: row.chain,
      address: row.address,
      symbol: row.symbol || null,
      first_rating: row.first_rating || null,
      first_checked_at: row.first_checked_at || null,
      hostile_at: row.hostile_at || null,
      hours_after_first_check: row.hostile_after_hours ?? null,
      last_change: row.last_change || null,
    })),
  };
}

function appendEvent(events, event) {
  events.push(event);
}

export async function scanToken(token, previous = {}, deps = {}) {
  const chain = token.chain;
  const address = token.address;
  const now = deps.now || new Date();
  const events = Array.isArray(previous.events) ? [...previous.events] : [];
  const result = {
    ...token,
    ...previous,
    chain,
    address,
    events,
    rechecked_at: now.toISOString(),
    last_scan_status: "ok",
  };

  let latest;
  try {
    latest = deps.latestBlock ? await deps.latestBlock(chain) : await latestBlock(chain);
  } catch (err) {
    result.last_scan_status = "not_checked";
    appendEvent(events, {
      kind: "scan",
      status: "not_checked",
      at: now.toISOString(),
      detail: `Block read failed: ${String(err?.message || err)}.`,
    });
    return result;
  }

  const fromBlock = Number(previous.last_block) > 0 ? Number(previous.last_block) + 1 : Math.max(0, latest - 2000);
  if (fromBlock <= latest) {
    try {
      const logs = deps.readLogs ? await deps.readLogs(chain, address, fromBlock, latest) : await readLogs(chain, address, fromBlock, latest);
      for (const log of logs) {
        const change = classifyLog(chain, log, token);
        if (!change) continue;
        if (change.kind === "mint_after_launch" && lookupKnownToken(chain, address)) {
          change.hostile = false;
          change.detail = "A mint was seen on a known token. Known-token mints are recorded and not marked hostile.";
        }
        const event = {
          ...change,
          status: "observed",
          at: now.toISOString(),
          block: Number(BigInt(log.blockNumber || "0x0")),
        };
        appendEvent(events, event);
        result.last_change = event;
        if (change.hostile) {
          result.turned_hostile = true;
          result.risk_went_up = true;
          if (!result.hostile_at) {
            result.hostile_at = event.at;
            const first = Date.parse(token.first_checked_at || "");
            result.hostile_after_hours = Number.isFinite(first) ? Math.round(((now.getTime() - first) / 36e5) * 10) / 10 : null;
          }
        }
      }
      result.last_block = latest;
    } catch (err) {
      result.last_scan_status = "not_checked";
      appendEvent(events, {
        kind: "log_scan",
        status: "not_checked",
        at: now.toISOString(),
        detail: `Log read failed: ${String(err?.message || err)}.`,
      });
    }
  }

  const firstMs = Date.parse(token.first_checked_at || "");
  result.simulations = { ...(previous.simulations || {}) };
  for (const window of SIM_WINDOWS) {
    if (!Number.isFinite(firstMs) || now.getTime() < firstMs + window.ms) continue;
    if (result.simulations[window.key]?.status === "checked") continue;
    try {
      const sim = deps.simulate
        ? await deps.simulate({ chain, address })
        : await simulateTokenTrade({ chain, address, timeoutMs: 5500 });
      noteRpc();
      if (!sim || sim.status === "not_checked" || sim.can_sell == null) {
        result.simulations[window.key] = { status: "not_checked", at: now.toISOString() };
        appendEvent(events, {
          kind: "simulation",
          window: window.key,
          status: "not_checked",
          at: now.toISOString(),
          detail: "Buy/sell simulation was not checked.",
        });
        continue;
      }
      result.simulations[window.key] = {
        status: "checked",
        at: now.toISOString(),
        can_sell: sim.can_sell,
        sell_tax: sim.sell_tax ?? null,
      };
      const sellFailed = sim.can_sell === false;
      const baselineLiq = Number(token.baseline_liquidity_usd);
      const taxRaised = Number(sim.sell_tax) > 50 && Number.isFinite(baselineLiq) && baselineLiq > 0;
      if (sellFailed || taxRaised) {
        const event = {
          kind: sellFailed ? "sell_failed" : "tax_raised",
          status: "observed",
          hostile: true,
          at: now.toISOString(),
          window: window.key,
          detail: sellFailed ? "Sell simulation failed on re-check." : "Sell tax on re-check was above 50%.",
          proof: null,
        };
        appendEvent(events, event);
        result.last_change = event;
        result.turned_hostile = true;
        result.risk_went_up = true;
        if (!result.hostile_at) {
          result.hostile_at = event.at;
          result.hostile_after_hours = Math.round(((now.getTime() - firstMs) / 36e5) * 10) / 10;
        }
      }
    } catch (err) {
      result.simulations[window.key] = { status: "not_checked", at: now.toISOString() };
      appendEvent(events, {
        kind: "simulation",
        window: window.key,
        status: "not_checked",
        at: now.toISOString(),
        detail: `Simulation failed: ${String(err?.message || err)}.`,
      });
    }
  }

  try {
    const discovery = deps.liquidity
      ? await deps.liquidity(chain, address)
      : await findTokenPoolDiscovery(chain, address);
    noteRpc();
    const current = Number(discovery?.pools?.[0]?.liquidityUsd);
    const baseline = Number(token.baseline_liquidity_usd);
    if (discovery?.complete === false || !Number.isFinite(current)) {
      appendEvent(events, {
        kind: "liquidity",
        status: "not_checked",
        at: now.toISOString(),
        detail: "Liquidity was not checked.",
      });
    } else if (Number.isFinite(baseline) && baseline > 0 && current <= baseline * 0.2) {
      const event = {
        kind: "liquidity_removed",
        status: "observed",
        hostile: true,
        at: now.toISOString(),
        detail: "Current liquidity is at or below 20% of the first-check baseline.",
        proof: null,
      };
      appendEvent(events, event);
      result.last_change = event;
      result.turned_hostile = true;
      result.risk_went_up = true;
      if (!result.hostile_at) {
        result.hostile_at = event.at;
        result.hostile_after_hours = Number.isFinite(firstMs) ? Math.round(((now.getTime() - firstMs) / 36e5) * 10) / 10 : null;
      }
    }
    result.current_liquidity_usd = Number.isFinite(current) ? current : null;
  } catch (err) {
    appendEvent(events, {
      kind: "liquidity",
      status: "not_checked",
      at: now.toISOString(),
      detail: `Liquidity read failed: ${String(err?.message || err)}.`,
    });
  }

  result.events = events.slice(-40);
  return result;
}

export async function runChangeWatch({
  now = new Date(),
  records = null,
  statePath = watchStatePath(),
  eventsPath = watchEventsPath(),
  scan = scanToken,
  paidOnly = false,
  cap = WATCH_TOKEN_CAP,
} = {}) {
  const state = loadWatchState(statePath);
  const verdicts = records || loadCommittedVerdicts();
  const usePaidOnly = paidOnly || rpcCallsLastHour() > WATCH_RPC_PER_HOUR * 0.8;
  const tokens = selectWatchTokens(verdicts, { now, paidOnly: usePaidOnly, cap });
  const newEvents = [];

  for (const token of tokens) {
    if (rpcCallsLastHour() >= WATCH_RPC_PER_HOUR) break;
    const key = `${token.chain}:${token.address}`;
    const previous = state.tokens[key] || {};
    const before = (previous.events || []).length;
    const scanned = await scan(token, previous, { now });
    state.tokens[key] = scanned;
    for (const event of (scanned.events || []).slice(before)) {
      newEvents.push({ chain: token.chain, address: token.address, ...event });
    }
  }

  state.updated_at = now.toISOString();
  state.engine = {
    rpc_calls_last_hour: rpcCallsLastHour(),
    rpc_limit_per_hour: WATCH_RPC_PER_HOUR,
    tokens_watched: tokens.length,
    last_run_at: now.toISOString(),
    last_error: null,
    mode: usePaidOnly ? "paid_recent" : "all_recent",
  };
  writeFileAtomic(statePath, `${JSON.stringify(state, null, 2)}\n`);
  if (newEvents.length) {
    const existing = readTextFile(eventsPath);
    const lines = newEvents.map((row) => JSON.stringify(row)).join("\n");
    writeFileAtomic(eventsPath, `${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}${lines}\n`);
  }
  lastRun = state.engine;
  return { state, tokens: tokens.length, events: newEvents.length, engine: state.engine };
}

export function snapshotWatchEngine() {
  const state = loadWatchState();
  return {
    ...(state.engine || {}),
    rpc_calls_last_hour: rpcCallsLastHour() || state.engine?.rpc_calls_last_hour || 0,
    tokens_with_history: Object.keys(state.tokens || {}).length,
    hostile_after_launch: hostileAfterLaunchSummary(state).tokens_turned_hostile,
    routes_enabled: watchRoutesEnabled(),
    last_run: lastRun || state.engine || null,
  };
}

