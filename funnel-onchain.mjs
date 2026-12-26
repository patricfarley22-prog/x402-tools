// Base mainnet USDC Transfer reads for /stats paying-wallet counts.
// Uses the public Base Blockscout API, with public Base JSON-RPC eth_getLogs
// as fallback. Results are cached so /stats does not hammer upstream.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CACHE_TTLS, cachedCompute } from "./cache.mjs";
import { TRANSFER_TOPIC, chainRpcUrls, rpcCallWithFallback } from "./onchain.mjs";
import { loadSelfTestWallets, normalizeWallet } from "./self-test-wallets.mjs";
const LAST_7D_MS = 7 * 24 * 60 * 60 * 1000;
const LAST_30D_MS = 30 * 24 * 60 * 60 * 1000;
const PAID_ROUTE_PRICES_USD = [0.01, 0.02, 0.002, 0.005, 0.03, 0.05];

function utcDayStamp(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const FUNNEL_SNAPSHOT_PATH = path.join(ROOT, "data", "funnel.json");
export const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const BLOCKSCOUT_TRANSFERS_URL =
  "https://base.blockscout.com/api/v2/addresses/0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb/token-transfers?token=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const FUNNEL_CACHE_KEY = "funnel:onchain:base-usdc-payto";
export const FUNNEL_CACHE_TTL_MS = 5 * 60_000;
export const ROUTE_PAYMENT_ATOMIC = new Set(
  PAID_ROUTE_PRICES_USD.map((priceUsd) => String(Math.round(Number(priceUsd) * 1_000_000)))
);

const VERIFICATION_CONFIG_PATH = path.join(ROOT, "config", "verification-wallets.json");
const USER_AGENT = "Mozilla/5.0 (compatible; x402-tools/1.10.0)";

export function parseWalletList(value) {
  return String(value || "")
    .split(",")
    .map((part) => normalizeWallet(part))
    .filter(Boolean);
}

export function loadVerificationWallets({
  configPath = VERIFICATION_CONFIG_PATH,
  envValue = process.env.VERIFICATION_WALLETS,
} = {}) {
  const wallets = new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const rows = Array.isArray(parsed) ? parsed : parsed?.wallets;
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const address = normalizeWallet(row);
        if (address) wallets.add(address);
      }
    }
  } catch {
    // Missing config leaves the env list as the only source.
  }
  for (const address of parseWalletList(envValue)) wallets.add(address);
  return wallets;
}

export function classifyPayer(address, { selfTestWallets, verificationWallets } = {}) {
  const normalized = normalizeWallet(address);
  if (!normalized) return null;
  if (verificationWallets?.has(normalized)) return "verification";
  if (selfTestWallets?.has(normalized)) return "self_test";
  return "outside";
}

export function isRoutePaymentAmount(value) {
  return ROUTE_PAYMENT_ATOMIC.has(String(value || "").trim());
}

function padTopicAddress(address) {
  return "0x" + String(address || "").replace(/^0x/, "").toLowerCase().padStart(64, "0");
}

function topicAddress(topic) {
  const hex = String(topic || "").replace(/^0x/, "");
  if (hex.length < 40) return null;
  return normalizeWallet("0x" + hex.slice(-40));
}

export function normalizeTransfer(row) {
  if (!row || typeof row !== "object") return null;
  const from = normalizeWallet(row.from?.hash || row.from);
  const to = normalizeWallet(row.to?.hash || row.to);
  const txHash = String(row.txHash || row.transaction_hash || row.hash || "").toLowerCase();
  const value = String(row.value ?? row.total?.value ?? "").trim();
  const atMs = Number(row.atMs) || Date.parse(row.timestamp || row.at || "") || 0;
  const block = Number(row.block ?? row.block_number ?? row.blockNumber) || null;
  if (!from || !to || !txHash || !atMs) return null;
  return {
    txHash,
    from,
    to,
    value,
    block,
    atMs,
    at: new Date(atMs).toISOString(),
    day: utcDayStamp(atMs),
  };
}

export function loadFunnelSnapshot(filePath = FUNNEL_SNAPSHOT_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const transfers = (Array.isArray(parsed.transfers) ? parsed.transfers : [])
      .map(normalizeTransfer)
      .filter(Boolean);
    const trialUsers = (Array.isArray(parsed.trialUsers) ? parsed.trialUsers : [])
      .map((row) => {
        const hash = String(row?.hash || "").toLowerCase();
        const atMs = Number(row?.atMs) || Date.parse(row?.ts || "") || 0;
        const day = row?.day || (atMs ? utcDayStamp(atMs) : null);
        if (!/^[a-f0-9]{64}$/.test(hash) || !day) return null;
        return { hash, day, atMs: atMs || Date.parse(`${day}T00:00:00.000Z`) };
      })
      .filter(Boolean);
    return {
      updatedAt: parsed.updatedAt || null,
      lastBlock: Number(parsed.lastBlock) || null,
      lastTimestamp: parsed.lastTimestamp || null,
      payTo: normalizeWallet(parsed.payTo) || PAY_TO,
      usdc: normalizeWallet(parsed.usdc) || BASE_USDC.toLowerCase(),
      source: parsed.source || null,
      transfers,
      trialUsers,
    };
  } catch {
    return null;
  }
}

export function mergeTransfers(...lists) {
  const byHash = new Map();
  for (const list of lists) {
    for (const row of Array.isArray(list) ? list : []) {
      const transfer = normalizeTransfer(row);
      if (!transfer) continue;
      byHash.set(transfer.txHash, transfer);
    }
  }
  return [...byHash.values()].sort((a, b) => a.atMs - b.atMs || a.txHash.localeCompare(b.txHash));
}

function emptyBucket() {
  return {
    trial_users: 0,
    paying_wallets: 0,
    repeat_wallets_2plus: 0,
    repeat_wallets_2plus_days: 0,
  };
}

function countWalletEvents(events, cutoff, now) {
  const rows = events.filter((row) => row.atMs >= cutoff && row.atMs <= now);
  return {
    calls: rows.length,
    days: new Set(rows.map((row) => row.day).filter(Boolean)).size,
  };
}

export function computeOnchainFunnel(transfers, {
  now = Date.now(),
  selfTestWallets = loadSelfTestWallets(),
  verificationWallets = loadVerificationWallets(),
  payTo = PAY_TO,
} = {}) {
  const payToNorm = normalizeWallet(payTo) || PAY_TO;
  const windows = {
    last_7d: { outside: emptyBucket(), self_test: emptyBucket(), verification: emptyBucket() },
    last_30d: { outside: emptyBucket(), self_test: emptyBucket(), verification: emptyBucket() },
    all_time: { outside: emptyBucket(), self_test: emptyBucket(), verification: emptyBucket() },
  };
  const wallets = new Map();
  for (const raw of Array.isArray(transfers) ? transfers : []) {
    const row = normalizeTransfer(raw);
    if (!row || row.to !== payToNorm) continue;
    if (!isRoutePaymentAmount(row.value)) continue;
    const bucket = classifyPayer(row.from, { selfTestWallets, verificationWallets });
    if (!bucket) continue;
    if (!wallets.has(row.from)) wallets.set(row.from, { bucket, events: [] });
    wallets.get(row.from).events.push(row);
  }

  for (const row of wallets.values()) {
    for (const [windowName, windowMs] of [
      ["last_7d", LAST_7D_MS],
      ["last_30d", LAST_30D_MS],
      ["all_time", Number.POSITIVE_INFINITY],
    ]) {
      const cutoff = windowMs === Number.POSITIVE_INFINITY ? 0 : now - windowMs;
      const counted = countWalletEvents(row.events, cutoff, now);
      if (counted.calls >= 1) windows[windowName][row.bucket].paying_wallets += 1;
      if (counted.calls >= 2) windows[windowName][row.bucket].repeat_wallets_2plus += 1;
      if (counted.days >= 2) windows[windowName][row.bucket].repeat_wallets_2plus_days += 1;
    }
  }
  return windows;
}

async function fetchJson(url, fetchImpl = fetch) {
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": USER_AGENT },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  const contentType = String(res.headers.get("content-type") || "");
  if (!contentType.includes("json")) throw new Error(`Non-JSON response from ${url}`);
  return res.json();
}

export async function fetchBlockscoutTransfers({
  fetchImpl = fetch,
  sinceMs = 0,
  maxPages = 20,
} = {}) {
  const transfers = [];
  let url = BLOCKSCOUT_TRANSFERS_URL;
  for (let page = 0; page < maxPages && url; page += 1) {
    const data = await fetchJson(url, fetchImpl);
    const items = Array.isArray(data?.items) ? data.items : [];
    for (const item of items) {
      const transfer = normalizeTransfer(item);
      if (transfer && transfer.atMs >= sinceMs) transfers.push(transfer);
    }
    const next = data?.next_page_params;
    if (!next || typeof next !== "object") break;
    const params = new URLSearchParams({ token: BASE_USDC });
    for (const [key, value] of Object.entries(next)) {
      if (value != null) params.set(key, String(value));
    }
    url = `https://base.blockscout.com/api/v2/addresses/${PAY_TO}/token-transfers?${params}`;
    const oldest = items.length ? normalizeTransfer(items[items.length - 1]) : null;
    if (sinceMs && oldest && oldest.atMs < sinceMs) break;
  }
  return mergeTransfers(transfers);
}

async function rpcLogsWindow(fromBlock, toBlock) {
  const logs = await rpcCallWithFallback(
    chainRpcUrls("base"),
    "eth_getLogs",
    [
      {
        address: BASE_USDC,
        fromBlock: "0x" + fromBlock.toString(16),
        toBlock: "0x" + toBlock.toString(16),
        topics: [TRANSFER_TOPIC, null, padTopicAddress(PAY_TO)],
      },
    ],
    { ttlMs: CACHE_TTLS.tx, timeoutMs: 8_000 }
  );
  return Array.isArray(logs) ? logs : [];
}

async function blockTimestampMs(blockNumber) {
  const block = await rpcCallWithFallback(
    chainRpcUrls("base"),
    "eth_getBlockByNumber",
    ["0x" + Number(blockNumber).toString(16), false],
    { ttlMs: CACHE_TTLS.metadata, timeoutMs: 8_000 }
  );
  const ts = Number(BigInt(block?.timestamp || "0x0"));
  return ts > 0 ? ts * 1000 : 0;
}

export async function fetchRpcTransfers({ fromBlock, toBlock, windowSize = 100 } = {}) {
  const latestHex = await rpcCallWithFallback(chainRpcUrls("base"), "eth_blockNumber", [], {
    ttlMs: CACHE_TTLS.gas,
    timeoutMs: 8_000,
  });
  const latest = Number(BigInt(latestHex));
  const start = Math.max(0, Number(fromBlock) || latest - 100);
  const end = Math.min(latest, Number(toBlock) || latest);
  const transfers = [];
  let span = Math.max(10, windowSize);
  for (let from = start; from <= end; ) {
    const to = Math.min(end, from + span - 1);
    try {
      const logs = await rpcLogsWindow(from, to);
      for (const log of logs) {
        const atMs = await blockTimestampMs(Number(BigInt(log.blockNumber)));
        const transfer = normalizeTransfer({
          txHash: log.transactionHash,
          from: topicAddress(log.topics?.[1]),
          to: topicAddress(log.topics?.[2]),
          value: BigInt(log.data || "0x0").toString(),
          block: Number(BigInt(log.blockNumber)),
          atMs,
        });
        if (transfer) transfers.push(transfer);
      }
      from = to + 1;
    } catch (err) {
      if (span <= 10) throw err;
      span = Math.max(10, Math.floor(span / 2));
    }
  }
  return mergeTransfers(transfers);
}

export async function fetchPayToTransfers({
  fetchImpl = fetch,
  sinceMs = 0,
  fromBlock = null,
} = {}) {
  try {
    const transfers = await fetchBlockscoutTransfers({ fetchImpl, sinceMs });
    return { source: "base.blockscout.com", transfers };
  } catch (blockscoutError) {
    const transfers = await fetchRpcTransfers({ fromBlock });
    return {
      source: "base-json-rpc",
      transfers: transfers.filter((row) => !sinceMs || row.atMs >= sinceMs),
      fallbackError: String(blockscoutError?.message || blockscoutError),
    };
  }
}

export async function refreshOnchainTransfers({
  fetchImpl = fetch,
  snapshot = loadFunnelSnapshot(),
  force = false,
} = {}) {
  const loader = async () => {
    const sinceMs = snapshot?.lastTimestamp ? Date.parse(snapshot.lastTimestamp) - 60_000 : 0;
    const live = await fetchPayToTransfers({
      fetchImpl,
      sinceMs: Number.isFinite(sinceMs) ? Math.max(0, sinceMs) : 0,
      fromBlock: snapshot?.lastBlock || null,
    });
    const transfers = mergeTransfers(snapshot?.transfers || [], live.transfers);
    const last = transfers[transfers.length - 1] || null;
    return {
      source: live.source,
      transfers,
      lastBlock: last?.block || snapshot?.lastBlock || null,
      lastTimestamp: last?.at || snapshot?.lastTimestamp || null,
      fetchedAt: new Date().toISOString(),
    };
  };
  if (force) return loader();
  return cachedCompute(FUNNEL_CACHE_KEY, loader, {
    ttlMs: Math.max(CACHE_TTLS.funnel || FUNNEL_CACHE_TTL_MS, 60_000),
    staleTtlMs: 30 * 60_000,
  });
}

export function applySnapshotToStats(stats, snapshot = loadFunnelSnapshot()) {
  if (!stats || !snapshot) return stats;
  stats.onchainTransfers = mergeTransfers(snapshot.transfers);
  stats.funnelSnapshot = {
    updatedAt: snapshot.updatedAt,
    lastBlock: snapshot.lastBlock,
    lastTimestamp: snapshot.lastTimestamp,
    source: snapshot.source,
  };
  if (!(stats.trialUsers instanceof Map)) stats.trialUsers = new Map();
  for (const row of snapshot.trialUsers) {
    const existing = stats.trialUsers.get(row.hash);
    if (existing) {
      existing.events = [...(existing.events || []), { atMs: row.atMs, day: row.day }];
      existing.lastSeenAtMs = Math.max(existing.lastSeenAtMs || 0, row.atMs);
    } else {
      stats.trialUsers.set(row.hash, {
        lastSeenAtMs: row.atMs,
        events: [{ atMs: row.atMs, day: row.day }],
      });
    }
  }
  return stats;
}

export function applyLiveTransfersToStats(stats, live) {
  if (!stats || !live) return stats;
  stats.onchainTransfers = mergeTransfers(stats.onchainTransfers || [], live.transfers || []);
  stats.funnelSnapshot = {
    ...(stats.funnelSnapshot || {}),
    lastBlock: live.lastBlock || stats.funnelSnapshot?.lastBlock || null,
    lastTimestamp: live.lastTimestamp || stats.funnelSnapshot?.lastTimestamp || null,
    source: live.source || stats.funnelSnapshot?.source || null,
    fetchedAt: live.fetchedAt || null,
  };
  return stats;
}

export function funnelLiveRefreshEnabled() {
  const flag = String(process.env.X402_FUNNEL_LIVE || "").trim();
  if (flag === "0" || flag.toLowerCase() === "false") return false;
  if (flag === "1" || flag.toLowerCase() === "true") return true;
  if (process.env.NODE_TEST_CONTEXT) return false;
  if (process.env.npm_lifecycle_event === "test") return false;
  return true;
}
