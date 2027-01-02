// Base mainnet USDC Transfer reads for /stats paying-wallet counts.
// Primary source is eth_getLogs on free public Base RPCs, filtered to payTo.
// Blockscout stays off unless X402_FUNNEL_BLOCKSCOUT=1.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CACHE_TTLS, cachedCompute } from "./cache.mjs";
import { TRANSFER_TOPIC, chainRpcUrls, rpcCallWithFallback } from "./onchain.mjs";
import { loadSelfTestWallets, normalizeWallet } from "./self-test-wallets.mjs";

function loadBuyerLabels() {
  try {
    const raw = JSON.parse(fs.readFileSync(new URL("./config/buyer-labels.json", import.meta.url), "utf8"));
    const wallets = raw?.wallets && typeof raw.wallets === "object" ? raw.wallets : {};
    const out = {};
    for (const [address, row] of Object.entries(wallets)) {
      const key = normalizeWallet(address);
      if (key && !loadSelfTestWallets().has(key)) out[key] = row || {};
    }
    return out;
  } catch {
    return {};
  }
}
const LAST_7D_MS = 7 * 24 * 60 * 60 * 1000;
const LAST_30D_MS = 30 * 24 * 60 * 60 * 1000;
const PAID_ROUTE_PRICES_USD = [0.01, 0.02, 0.002, 0.005, 0.03, 0.04, 0.05];
export const ROUTE_PRICE_TABLE = {
  "2000": ["/price", "/gas"],
  "5000": ["/tx"],
  "10000": ["/report", "/dex", "/dex/trending", "/pre-trade"],
  "20000": ["/safety", "/wallet", "/dex/liquidity", "/dex/new-pairs", "/launches"],
  "30000": ["/bundle", "/audit"],
  "40000": ["/insider-check"],
  "50000": ["/deep-audit"],
};
const LOG_WINDOW_BY_HOST = [
  { match: "mainnet.base.org", window: 2000 },
  { match: "base.drpc.org", window: 100 },
  { match: "publicnode.com", window: 500 },
  { match: "1rpc.io", window: 50 },
];
const blockTimestampCache = new Map();

function utcDayStamp(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const FUNNEL_SNAPSHOT_PATH = path.join(ROOT, "data", "funnel.json");
export const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";
// First incoming Base USDC transfer into payTo in the committed snapshot.
export const PAYTO_FIRST_BLOCK = 73553679;
export const FUNNEL_SCAN_BUDGET_MS = Number(process.env.X402_FUNNEL_SCAN_BUDGET_MS) || 4_000;
export const FUNNEL_SNAPSHOT_SCAN_BUDGET_MS = Number(process.env.X402_FUNNEL_SNAPSHOT_BUDGET_MS) || 600_000;
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const BLOCKSCOUT_TRANSFERS_URL =
  "https://base.blockscout.com/api/v2/addresses/0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb/token-transfers?token=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const FUNNEL_CACHE_KEY = "funnel:onchain:base-usdc-payto";
export const FUNNEL_CACHE_TTL_MS = 5 * 60_000;
export const ROUTE_PAYMENT_ATOMIC = new Set(
  PAID_ROUTE_PRICES_USD.map((priceUsd) => String(Math.round(Number(priceUsd) * 1_000_000)))
);

const VERIFICATION_CONFIG_PATH = path.join(ROOT, "config", "verification-wallets.json");
const USER_AGENT = "Mozilla/5.0 (compatible; x402-tools/1.15.1)";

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
  const logIndexRaw = row.logIndex ?? row.log_index;
  const logIndex = logIndexRaw == null || logIndexRaw === "" ? null : Number(logIndexRaw);
  if (!from || !to || !txHash || !atMs) return null;
  return {
    txHash,
    logIndex: Number.isFinite(logIndex) ? logIndex : null,
    from,
    to,
    value,
    block,
    atMs,
    at: new Date(atMs).toISOString(),
    day: utcDayStamp(atMs),
  };
}

export function transferDedupeKey(row) {
  const txHash = String(row?.txHash || "").toLowerCase();
  if (!txHash) return null;
  if (row?.logIndex == null || row.logIndex === "") return txHash;
  return `${txHash}:${Number(row.logIndex)}`;
}

export function shortenWallet(address) {
  const value = normalizeWallet(address);
  if (!value || value.length < 12) return null;
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

export function routesForAtomicAmount(value) {
  return ROUTE_PRICE_TABLE[String(value || "").trim()] || [];
}

export function formatRouteInference(value) {
  const routes = routesForAtomicAmount(value);
  if (!routes.length) return null;
  return routes.join(" or ");
}

export function buildRepeatBuyers(transfers, {
  selfTestWallets = loadSelfTestWallets(),
  verificationWallets = loadVerificationWallets(),
  payTo = PAY_TO,
} = {}) {
  const payToNorm = normalizeWallet(payTo) || PAY_TO;
  const wallets = new Map();
  for (const raw of Array.isArray(transfers) ? transfers : []) {
    const row = normalizeTransfer(raw);
    if (!row || row.to !== payToNorm) continue;
    if (!isRoutePaymentAmount(row.value)) continue;
    if (selfTestWallets?.has(row.from)) continue;
    if (classifyPayer(row.from, { selfTestWallets, verificationWallets }) !== "outside") continue;
    if (!wallets.has(row.from)) wallets.set(row.from, []);
    wallets.get(row.from).push(row);
  }
  const buyers = [];
  for (const [address, events] of wallets) {
    if (events.length < 2) continue;
    const sorted = events.slice().sort((a, b) => a.atMs - b.atMs);
    const routes = [...new Set(sorted.map((row) => formatRouteInference(row.value)).filter(Boolean))];
    const totalAtomic = sorted.reduce((sum, row) => sum + Number(row.value || 0), 0);
    const labelRow = loadBuyerLabels()[address] || { label: "unknown", evidence: "No label is recorded for this wallet." };
    buyers.push({
      wallet: shortenWallet(address),
      payments: sorted.length,
      distinct_utc_days: new Set(sorted.map((row) => row.day)).size,
      total_usdc: Math.round(totalAtomic) / 1_000_000,
      first_paid_at: sorted[0].at,
      last_paid_at: sorted[sorted.length - 1].at,
      routes,
      label: labelRow.label || "unknown",
      evidence: labelRow.evidence || null,
      real_customer: labelRow.label === "trader",
    });
  }
  return buyers.sort((a, b) => b.payments - a.payments || String(a.wallet).localeCompare(String(b.wallet)));
}

export function outsideUsdcReceived(transfers, options = {}) {
  const payToNorm = normalizeWallet(options.payTo || PAY_TO) || PAY_TO;
  const selfTestWallets = options.selfTestWallets || loadSelfTestWallets();
  const verificationWallets = options.verificationWallets || loadVerificationWallets();
  let atomic = 0;
  for (const raw of Array.isArray(transfers) ? transfers : []) {
    const row = normalizeTransfer(raw);
    if (!row || row.to !== payToNorm) continue;
    if (!isRoutePaymentAmount(row.value)) continue;
    if (classifyPayer(row.from, { selfTestWallets, verificationWallets }) !== "outside") continue;
    atomic += Number(row.value || 0);
  }
  return Math.round(atomic) / 1_000_000;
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
      scannedThrough: Number(parsed.scannedThrough) || Number(parsed.lastBlock) || null,
      latestBlock: Number(parsed.latestBlock) || Number(parsed.coverage?.latest_block) || null,
      scanComplete: parsed.scanComplete === true,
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
  const byKey = new Map();
  const legacyByTx = new Map();
  for (const list of lists) {
    for (const row of Array.isArray(list) ? list : []) {
      const transfer = normalizeTransfer(row);
      if (!transfer) continue;
      const key = transferDedupeKey(transfer);
      if (transfer.logIndex == null) {
        const indexed = [...byKey.keys()].some((existing) => existing.startsWith(`${transfer.txHash}:`));
        if (indexed) continue;
        legacyByTx.set(transfer.txHash, transfer);
        byKey.set(key, transfer);
        continue;
      }
      if (legacyByTx.has(transfer.txHash)) {
        byKey.delete(transfer.txHash);
        legacyByTx.delete(transfer.txHash);
      }
      byKey.set(key, transfer);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => a.atMs - b.atMs || a.txHash.localeCompare(b.txHash) || (a.logIndex || 0) - (b.logIndex || 0)
  );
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

export function logWindowForRpc(url) {
  const host = String(url || "");
  const row = LOG_WINDOW_BY_HOST.find((item) => host.includes(item.match));
  return row ? row.window : 100;
}

async function rpcLogsWindow(fromBlock, toBlock, { topics, rpcCall = rpcCallWithFallback } = {}) {
  const urls = chainRpcUrls("base");
  let lastError = null;
  for (const url of urls) {
    try {
      const logs = await rpcCall(
        [url],
        "eth_getLogs",
        [
          {
            address: BASE_USDC,
            fromBlock: "0x" + fromBlock.toString(16),
            toBlock: "0x" + toBlock.toString(16),
            topics: topics || [TRANSFER_TOPIC, null, padTopicAddress(PAY_TO)],
          },
        ],
        { ttlMs: CACHE_TTLS.tx, timeoutMs: 8_000 }
      );
      return { url, logs: Array.isArray(logs) ? logs : [] };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("Base eth_getLogs failed");
}

async function blockTimestampMs(blockNumber, rpcCall = rpcCallWithFallback) {
  const key = Number(blockNumber);
  if (blockTimestampCache.has(key)) return blockTimestampCache.get(key);
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    for (const url of chainRpcUrls("base")) {
      try {
        const block = await rpcCall(
          [url],
          "eth_getBlockByNumber",
          ["0x" + key.toString(16), false],
          { ttlMs: CACHE_TTLS.metadata, timeoutMs: 8_000 }
        );
        const ts = Number(BigInt(block?.timestamp || "0x0"));
        const atMs = ts > 0 ? ts * 1000 : 0;
        if (atMs) {
          blockTimestampCache.set(key, atMs);
          return atMs;
        }
      } catch (err) {
        lastError = err;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
  }
  throw lastError || new Error(`Missing timestamp for block ${key}`);
}

export async function fetchRpcTransfers({
  fromBlock,
  toBlock,
  windowSize = null,
  rpcCall = rpcCallWithFallback,
  topics = null,
  onProgress = null,
  budgetMs = FUNNEL_SCAN_BUDGET_MS,
} = {}) {
  const latestHex = await rpcCall(chainRpcUrls("base", { allowLastResort: false }), "eth_blockNumber", [], {
    ttlMs: CACHE_TTLS.gas,
    timeoutMs: 8_000,
  });
  const latest = Number(BigInt(latestHex));
  const floor = PAYTO_FIRST_BLOCK;
  const start = Math.max(floor, Number(fromBlock) || floor);
  const end = Math.min(latest, Number(toBlock) || latest);
  const transfers = [];
  const skipped = new Set();
  const deadline = Date.now() + Math.max(1_000, Number(budgetMs) || FUNNEL_SCAN_BUDGET_MS);
  let from = start;
  let scannedThrough = start - 1;
  while (from <= end) {
    if (Date.now() >= deadline) break;
    const urls = chainRpcUrls("base", { allowLastResort: false })
      .filter((url) => !skipped.has(url))
      .sort((a, b) => logWindowForRpc(b) - logWindowForRpc(a));
    let advanced = false;
    let lastError = null;
    for (const url of urls) {
      let span = Math.max(1, windowSize || logWindowForRpc(url));
      while (span >= 1) {
        const to = Math.min(end, from + span - 1);
        try {
          const logs = await rpcCall(
            [url],
            "eth_getLogs",
            [
              {
                address: BASE_USDC,
                fromBlock: "0x" + from.toString(16),
                toBlock: "0x" + to.toString(16),
                topics: topics || [TRANSFER_TOPIC, null, padTopicAddress(PAY_TO)],
              },
            ],
            { ttlMs: 1, timeoutMs: 3_000 }
          );
          for (const log of Array.isArray(logs) ? logs : []) {
            const atMs = await blockTimestampMs(Number(BigInt(log.blockNumber)), rpcCall);
            const transfer = normalizeTransfer({
              txHash: log.transactionHash,
              logIndex: log.logIndex != null ? Number(BigInt(log.logIndex)) : null,
              from: topicAddress(log.topics?.[1]),
              to: topicAddress(log.topics?.[2]),
              value: BigInt(log.data || "0x0").toString(),
              block: Number(BigInt(log.blockNumber)),
              atMs,
            });
            if (transfer) transfers.push(transfer);
          }
          from = to + 1;
          scannedThrough = to;
          advanced = true;
          if (rpcCall === rpcCallWithFallback) {
            await new Promise((resolve) => setTimeout(resolve, 80));
          }
          if (typeof onProgress === "function") {
            onProgress({ from, end, transfers: transfers.length, rows: transfers });
          }
          break;
        } catch (err) {
          lastError = err;
          const text = String(err?.message || err).toLowerCase();
          if (
            text.includes("request limit") ||
            text.includes("usage limit") ||
            text.includes("rate limit") ||
            text.includes("http 410") ||
            text.includes("http 429") ||
            text.includes("http 403")
          ) {
            if (String(url).includes("drpc.org")) {
              await new Promise((resolve) => setTimeout(resolve, 1500));
              continue;
            }
            skipped.add(url);
            break;
          }
          if (text.includes("range") || text.includes("too large") || text.includes("up to a")) {
            if (span === 1) break;
            span = Math.max(1, Math.floor(span / 2));
            continue;
          }
          break;
        }
      }
      if (advanced) break;
    }
    if (!advanced) {
      skipped.clear();
      const retryUrls = chainRpcUrls("base");
      for (let attempt = 0; attempt < 8 && !advanced; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
        for (const url of retryUrls) {
        const span = Math.max(1, Math.min(windowSize || logWindowForRpc(url), 50));
        const to = Math.min(end, from + span - 1);
        try {
          const logs = await rpcCall(
            [url],
            "eth_getLogs",
            [
              {
                address: BASE_USDC,
                fromBlock: "0x" + from.toString(16),
                toBlock: "0x" + to.toString(16),
                topics: topics || [TRANSFER_TOPIC, null, padTopicAddress(PAY_TO)],
              },
            ],
            { ttlMs: 1, timeoutMs: 3_000 }
          );
          for (const log of Array.isArray(logs) ? logs : []) {
            const atMs = await blockTimestampMs(Number(BigInt(log.blockNumber)), rpcCall);
            const transfer = normalizeTransfer({
              txHash: log.transactionHash,
              logIndex: log.logIndex != null ? Number(BigInt(log.logIndex)) : null,
              from: topicAddress(log.topics?.[1]),
              to: topicAddress(log.topics?.[2]),
              value: BigInt(log.data || "0x0").toString(),
              block: Number(BigInt(log.blockNumber)),
              atMs,
            });
            if (transfer) transfers.push(transfer);
          }
          from = to + 1;
          advanced = true;
          break;
        } catch (err) {
          lastError = err;
        }
        }
      }
    }
    if (!advanced) {
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      continue;
    }
  }
  const merged = mergeTransfers(transfers);
  merged.scannedThrough = scannedThrough;
  merged.latestBlock = latest;
  merged.scanComplete = from > end && scannedThrough >= latest;
  return merged;
}

export function blockscoutBackupEnabled(env = process.env) {
  return String(env?.X402_FUNNEL_BLOCKSCOUT || "").trim() === "1";
}

export async function fetchPayToTransfers({
  fetchImpl = fetch,
  sinceMs = 0,
  fromBlock = null,
  rpcCall = rpcCallWithFallback,
  onProgress = null,
  budgetMs = FUNNEL_SCAN_BUDGET_MS,
} = {}) {
  try {
    const transfers = await fetchRpcTransfers({ fromBlock, rpcCall, onProgress, budgetMs });
    return {
      source: "base-eth-getLogs",
      transfers: transfers.filter((row) => !sinceMs || row.atMs >= sinceMs),
      scannedThrough: transfers.scannedThrough || null,
      latestBlock: transfers.latestBlock || null,
      scanComplete: transfers.scanComplete === true,
    };
  } catch (rpcError) {
    if (!blockscoutBackupEnabled()) throw rpcError;
    const transfers = await fetchBlockscoutTransfers({ fetchImpl, sinceMs });
    return {
      source: "base.blockscout.com",
      transfers,
      fallbackError: String(rpcError?.message || rpcError),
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
    const resumeFrom = snapshot?.scannedThrough || snapshot?.lastBlock;
    const resumeBlock = resumeFrom
      ? Math.max(PAYTO_FIRST_BLOCK, resumeFrom - 20)
      : PAYTO_FIRST_BLOCK;
    const live = await fetchPayToTransfers({
      fetchImpl,
      sinceMs: Number.isFinite(sinceMs) ? Math.max(0, sinceMs) : 0,
      fromBlock: resumeBlock,
      budgetMs: FUNNEL_SCAN_BUDGET_MS,
    });
    const transfers = mergeTransfers(snapshot?.transfers || [], live.transfers);
    const last = transfers[transfers.length - 1] || null;
    return {
      source: live.source,
      transfers,
      lastBlock: live.scannedThrough || last?.block || snapshot?.lastBlock || null,
      lastTimestamp: last?.at || snapshot?.lastTimestamp || null,
      scannedThrough: live.scannedThrough || snapshot?.scannedThrough || snapshot?.lastBlock || null,
      latestBlock: live.latestBlock || snapshot?.latestBlock || null,
      scanComplete: live.scanComplete === true,
      fetchedAt: new Date().toISOString(),
    };
  };
  if (force) return loader();
  return cachedCompute(FUNNEL_CACHE_KEY, loader, {
    ttlMs: Math.max(CACHE_TTLS.funnel || FUNNEL_CACHE_TTL_MS, 60_000),
    staleTtlMs: 30 * 60_000,
  });
}

export function funnelCoverage(snapshot = loadFunnelSnapshot()) {
  const scanned = Number(snapshot?.scannedThrough || snapshot?.lastBlock) || null;
  const latest = Number(snapshot?.latestBlock) || null;
  const complete = Boolean(snapshot?.scanComplete && scanned && latest && scanned >= latest);
  return {
    scanned_to_block: scanned,
    latest_block: latest,
    complete,
  };
}

export function applySnapshotToStats(stats, snapshot = loadFunnelSnapshot()) {
  if (!stats || !snapshot) return stats;
  stats.onchainTransfers = mergeTransfers(snapshot.transfers);
  stats.funnelSnapshot = {
    updatedAt: snapshot.updatedAt,
    lastBlock: snapshot.lastBlock,
    scannedThrough: snapshot.scannedThrough,
    latestBlock: snapshot.latestBlock,
    scanComplete: snapshot.scanComplete === true,
    lastTimestamp: snapshot.lastTimestamp,
    source: snapshot.source,
    coverage: funnelCoverage(snapshot),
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
    scannedThrough: live.scannedThrough || stats.funnelSnapshot?.scannedThrough || null,
    latestBlock: live.latestBlock || stats.funnelSnapshot?.latestBlock || null,
    scanComplete: live.scanComplete === true,
    lastTimestamp: live.lastTimestamp || stats.funnelSnapshot?.lastTimestamp || null,
    source: live.source || stats.funnelSnapshot?.source || null,
    fetchedAt: live.fetchedAt || null,
    coverage: funnelCoverage({
      scannedThrough: live.scannedThrough || stats.funnelSnapshot?.scannedThrough,
      latestBlock: live.latestBlock || stats.funnelSnapshot?.latestBlock,
      scanComplete: live.scanComplete === true,
    }),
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
