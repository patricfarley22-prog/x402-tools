// In-memory unpaid-vs-paid funnel counters. No PII, IPs, or secrets.
// Payer wallets from settled x402 payments are stored only as lowercase
// addresses plus UTC day stamps; GET /stats returns counts, never addresses.
// Trial users are stored only as salted SHA-256 hashes.

import { createHash, randomBytes } from "node:crypto";
import { isSelfTestWallet, loadSelfTestWallets, normalizeWallet } from "./self-test-wallets.mjs";
import { buildRepeatBuyers, isRoutePaymentAmount, loadVerificationWallets, outsideUsdcReceived } from "./funnel-onchain.mjs";

export const DISCOVERY_PATHS = [
  "/",
  "/preview",
  "/health",
  "/status",
  "/status.json",
  "/terms",
  "/terms.json",
  "/llms.txt",
  "/openapi.json",
  "/.well-known/x402",
  "/.well-known/x402.json",
  "/.well-known/agent.json",
  "/.well-known/x402-tools-signing-key",
  "/verify",
  "/mcp",
  "/check",
  "/bazaar-status",
  "/metrics",
  "/metrics.json",
  "/metrics/verdicts.jsonl",
];

export const PAID_ROUTE_PRICES = {
  "/report": 0.01,
  "/safety": 0.02,
  "/price": 0.002,
  "/wallet": 0.02,
  "/gas": 0.002,
  "/dex": 0.01,
  "/dex/trending": 0.01,
  "/dex/liquidity": 0.02,
  "/dex/new-pairs": 0.02,
  "/bundle": 0.03,
  "/audit": 0.03,
  "/launches": 0.02,
  "/deep-audit": 0.05,
  "/pre-trade": 0.01,
  "/pre-trade/batch": 0.02,
  "/watch": 0.005,
  "/approval-check": 0.005,
  "/insider-check": 0.04,
  "/tx": 0.005,
};

export const LATENCY_WINDOW_SIZE = 256;
export const PAID_LATENCY_WINDOW_SIZE = 256;
export const PAID_LATENCY_ROUTE_WINDOW_SIZE = 64;
export const LATENCY_24H_MS = 24 * 60 * 60 * 1000;
export const LATENCY_24H_MAX_SAMPLES = 8_000;
export const MAX_UNIQUE_PAYERS = 10_000;
export const LAST_7D_MS = 7 * 24 * 60 * 60 * 1000;
export const LAST_30D_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_TRIAL_USERS = 10_000;
export const TRIAL_HASH_PREFIX = "x402-tools-trial-v1";
export const PERSISTENCE_NOTE =
  "Paying-wallet funnel counts are computed from Base USDC Transfer events into payTo, using the committed data/funnel.json snapshot plus newer on-chain transfers. Since-boot discovery, 402/200, latency, and paid-call counters still reset when the instance restarts or spins down.";

const FUNNEL_SALT = randomBytes(32);

function emptyPaidRoute(priceUsd) {
  return { unpaid402: 0, paid200: 0, otherErrors: 0, priceUsd };
}

function emptyPaidCallsByRoute() {
  const paidCallsByRoute = {};
  for (const path of Object.keys(PAID_ROUTE_PRICES)) paidCallsByRoute[path] = 0;
  return paidCallsByRoute;
}

function emptyPaidLatencyByRoute() {
  const byRoute = {};
  for (const path of Object.keys(PAID_ROUTE_PRICES)) byRoute[path] = [];
  return byRoute;
}

export function createFunnelStats(now = Date.now()) {
  const discovery = {};
  for (const path of DISCOVERY_PATHS) discovery[path] = 0;
  const paidRoutes = {};
  for (const [path, priceUsd] of Object.entries(PAID_ROUTE_PRICES)) {
    paidRoutes[path] = emptyPaidRoute(priceUsd);
  }
  return {
    startedAt: new Date(now).toISOString(),
    startedAtMs: now,
    discovery,
    paidRoutes,
    latencySamples: [],
    paidLatencySamples: [],
    latency24h: [],
    paidLatencyByRoute: emptyPaidLatencyByRoute(),
    paidCallsByRoute: emptyPaidCallsByRoute(),
    payers: new Map(),
    trialUsers: new Map(),
    selfTestWallets: loadSelfTestWallets(),
    verificationWallets: loadVerificationWallets(),
    onchainTransfers: [],
    funnelSnapshot: null,
  };
}

export function hashTrialUser(value, salt = FUNNEL_SALT) {
  return createHash("sha256")
    .update(TRIAL_HASH_PREFIX)
    .update("|")
    .update(salt)
    .update("|")
    .update(String(value || "unknown"))
    .digest("hex");
}

function pruneEvents(events, now, windowMs = LAST_30D_MS) {
  const cutoff = now - windowMs;
  return (Array.isArray(events) ? events : []).filter((row) => row && row.atMs >= cutoff);
}

function evictOldestMapEntry(map, maxSize, timeKey) {
  if (!(map instanceof Map) || map.size <= maxSize) return;
  let oldestKey = null;
  let oldestAt = Infinity;
  for (const [key, row] of map) {
    const at = row?.[timeKey] ?? 0;
    if (at < oldestAt) {
      oldestAt = at;
      oldestKey = key;
    }
  }
  if (oldestKey) map.delete(oldestKey);
}

export function recordTrialUser(stats, rawId, now = Date.now()) {
  if (!stats) return;
  if (!(stats.trialUsers instanceof Map)) stats.trialUsers = new Map();
  const hash = hashTrialUser(rawId);
  const day = utcDayStamp(now);
  const existing = stats.trialUsers.get(hash);
  if (existing) {
    existing.lastSeenAtMs = now;
    existing.events = pruneEvents([...(existing.events || []), { atMs: now, day }], now);
    stats.trialUsers.delete(hash);
    stats.trialUsers.set(hash, existing);
    return;
  }
  stats.trialUsers.set(hash, {
    lastSeenAtMs: now,
    events: [{ atMs: now, day }],
  });
  evictOldestMapEntry(stats.trialUsers, MAX_TRIAL_USERS, "lastSeenAtMs");
}

function emptyFunnelBucket() {
  return {
    trial_users: 0,
    paying_wallets: 0,
    repeat_wallets_2plus: 0,
    repeat_wallets_2plus_days: 0,
  };
}

function emptyFunnelWindows() {
  return {
    last_7d: { outside: emptyFunnelBucket(), self_test: emptyFunnelBucket(), verification: emptyFunnelBucket() },
    last_30d: { outside: emptyFunnelBucket(), self_test: emptyFunnelBucket(), verification: emptyFunnelBucket() },
    all_time: { outside: emptyFunnelBucket(), self_test: emptyFunnelBucket(), verification: emptyFunnelBucket() },
  };
}

function countWindowEvents(events, cutoff, now) {
  const rows = (Array.isArray(events) ? events : []).filter(
    (row) => row && row.atMs >= cutoff && row.atMs <= now
  );
  const days = new Set(rows.map((row) => row.day).filter(Boolean));
  return { calls: rows.length, days: days.size };
}

function payerBucket(address, stats) {
  const selfTestWallets = stats?.selfTestWallets instanceof Set ? stats.selfTestWallets : loadSelfTestWallets();
  const verificationWallets =
    stats?.verificationWallets instanceof Set ? stats.verificationWallets : loadVerificationWallets();
  if (verificationWallets.has(normalizeWallet(address))) return "verification";
  if (isSelfTestWallet(address, selfTestWallets)) return "self_test";
  return "outside";
}

function addPayerEvents(target, address, events) {
  const key = normalizeWallet(address);
  if (!key) return;
  if (!target.has(key)) target.set(key, []);
  const seen = new Set(target.get(key).map((row) => row.txHash || `${row.atMs}:${row.day}`));
  for (const event of events) {
    const id = event.txHash || `${event.atMs}:${event.day}`;
    if (seen.has(id)) continue;
    seen.add(id);
    target.get(key).push(event);
  }
}

export function snapshotConversionFunnel(stats, now = Date.now()) {
  const windows = emptyFunnelWindows();

  const trialUsers = stats?.trialUsers instanceof Map ? stats.trialUsers : new Map();
  for (const row of trialUsers.values()) {
    row.events = pruneEvents(row.events, now);
    for (const [windowName, windowMs] of [
      ["last_7d", LAST_7D_MS],
      ["last_30d", LAST_30D_MS],
      ["all_time", Number.POSITIVE_INFINITY],
    ]) {
      const cutoff = windowMs === Number.POSITIVE_INFINITY ? 0 : now - windowMs;
      if (countWindowEvents(row.events, cutoff, now).calls > 0) {
        windows[windowName].outside.trial_users += 1;
      }
    }
  }

  const merged = new Map();
  const onchain = Array.isArray(stats?.onchainTransfers) ? stats.onchainTransfers : [];
  if (onchain.length) {
    for (const row of onchain) {
      if (!row?.from || !isRoutePaymentAmount(row.value)) continue;
      addPayerEvents(merged, row.from, [
        { atMs: row.atMs, day: row.day || utcDayStamp(row.atMs), txHash: row.txHash || null },
      ]);
    }
  }

  const payers = stats?.payers instanceof Map ? stats.payers : new Map();
  for (const [address, row] of payers) {
    row.events = pruneEvents(row.events, now);
    if (onchain.length && merged.has(normalizeWallet(address))) continue;
    addPayerEvents(
      merged,
      address,
      (row.events || []).map((event) => ({ atMs: event.atMs, day: event.day, txHash: event.txHash || null }))
    );
  }

  for (const [address, events] of merged) {
    const bucketName = payerBucket(address, stats);
    for (const [windowName, windowMs] of [
      ["last_7d", LAST_7D_MS],
      ["last_30d", LAST_30D_MS],
      ["all_time", Number.POSITIVE_INFINITY],
    ]) {
      const counted = countWindowEvents(events, windowMs === Number.POSITIVE_INFINITY ? 0 : now - windowMs, now);
      if (counted.calls >= 1) windows[windowName][bucketName].paying_wallets += 1;
      if (counted.calls >= 2) windows[windowName][bucketName].repeat_wallets_2plus += 1;
      if (counted.days >= 2) windows[windowName][bucketName].repeat_wallets_2plus_days += 1;
    }
  }

  return {
    last_7d: windows.last_7d,
    last_30d: windows.last_30d,
    all_time: windows.all_time,
    source: onchain.length ? "base-usdc-transfers" : "memory",
    persistenceNote: PERSISTENCE_NOTE,
  };
}

export function recordFunnelHit(stats, path, statusCode) {
  if (Object.prototype.hasOwnProperty.call(stats.discovery, path)) {
    stats.discovery[path] += 1;
    return;
  }
  const paid = stats.paidRoutes[path];
  if (!paid) return;
  if (statusCode === 402) paid.unpaid402 += 1;
  else if (statusCode === 200) {
    paid.paid200 += 1;
    if (stats.paidCallsByRoute && Object.prototype.hasOwnProperty.call(stats.paidCallsByRoute, path)) {
      stats.paidCallsByRoute[path] += 1;
    }
  } else paid.otherErrors += 1;
}

function pushBounded(samples, value, windowSize) {
  samples.push(value);
  if (samples.length > windowSize) {
    samples.splice(0, samples.length - windowSize);
  }
}

function roundedMs(durationMs) {
  const ms = typeof durationMs === "number" && Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  return Math.round(ms * 10) / 10;
}

function pruneLatency24h(stats, now = Date.now()) {
  if (!stats || !Array.isArray(stats.latency24h)) return;
  const cutoff = now - LATENCY_24H_MS;
  stats.latency24h = stats.latency24h.filter((row) => row && row.at >= cutoff);
  if (stats.latency24h.length > LATENCY_24H_MAX_SAMPLES) {
    stats.latency24h.splice(0, stats.latency24h.length - LATENCY_24H_MAX_SAMPLES);
  }
}

export function recordLatency(stats, durationMs, path = null, now = Date.now()) {
  if (!stats || !Array.isArray(stats.latencySamples)) return;
  const ms = roundedMs(durationMs);
  pushBounded(stats.latencySamples, ms, LATENCY_WINDOW_SIZE);
  if (!Array.isArray(stats.latency24h)) stats.latency24h = [];
  stats.latency24h.push({ at: now, ms, path: path || null });
  pruneLatency24h(stats, now);
}

export function recordPaidLatency(stats, path, durationMs) {
  if (!stats || !Array.isArray(stats.paidLatencySamples)) return;
  const ms = roundedMs(durationMs);
  pushBounded(stats.paidLatencySamples, ms, PAID_LATENCY_WINDOW_SIZE);
  const routeSamples = stats.paidLatencyByRoute?.[path];
  if (Array.isArray(routeSamples)) {
    pushBounded(routeSamples, ms, PAID_LATENCY_ROUTE_WINDOW_SIZE);
  }
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank];
}

function snapshotSamples(samples, windowSize) {
  const sorted = Array.isArray(samples) ? samples.slice().sort((a, b) => a - b) : [];
  return {
    windowSize,
    samples: sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
  };
}

export function snapshotLatency(stats) {
  return snapshotSamples(stats.latencySamples, LATENCY_WINDOW_SIZE);
}

export function snapshotLatency24h(stats, now = Date.now()) {
  pruneLatency24h(stats, now);
  const rows = Array.isArray(stats?.latency24h) ? stats.latency24h : [];
  const overall = snapshotSamples(
    rows.map((row) => row.ms),
    LATENCY_24H_MAX_SAMPLES
  );
  const byEndpoint = {};
  const grouped = new Map();
  for (const row of rows) {
    const path = row.path || "unknown";
    if (!grouped.has(path)) grouped.set(path, []);
    grouped.get(path).push(row.ms);
  }
  for (const [path, samples] of grouped) {
    byEndpoint[path] = snapshotSamples(samples, LATENCY_24H_MAX_SAMPLES);
  }
  return {
    windowHours: 24,
    ...overall,
    byEndpoint,
  };
}

export function snapshotPaidLatency(stats) {
  const overall = snapshotSamples(stats.paidLatencySamples, PAID_LATENCY_WINDOW_SIZE);
  const byRoute = {};
  for (const path of Object.keys(PAID_ROUTE_PRICES)) {
    byRoute[path] = snapshotSamples(stats.paidLatencyByRoute?.[path], PAID_LATENCY_ROUTE_WINDOW_SIZE);
  }
  return { ...overall, byRoute };
}

function roundPct(value) {
  return Math.round(value * 100) / 100;
}

function roundUsd(value) {
  return Math.round(value * 1e6) / 1e6;
}

export function utcDayStamp(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function normalizePayerAddress(value) {
  return normalizeWallet(value);
}

function decodeBase64Json(header) {
  if (!header) return null;
  const raw = Array.isArray(header) ? header[0] : String(header);
  if (!raw) return null;
  try {
    return JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
}

function payerFromPaymentPayload(payload) {
  if (!payload || typeof payload !== "object") return null;
  const inner = payload.payload && typeof payload.payload === "object" ? payload.payload : payload;
  return (
    normalizePayerAddress(payload.payer) ||
    normalizePayerAddress(inner.payer) ||
    normalizePayerAddress(inner.authorization?.from) ||
    normalizePayerAddress(inner.permit2Authorization?.from) ||
    normalizePayerAddress(inner.from)
  );
}

export function extractSettledPayer(req, res) {
  const responseHeader =
    res?.getHeader?.("payment-response") ||
    res?.getHeader?.("PAYMENT-RESPONSE") ||
    res?.getHeader?.("x-payment-response") ||
    res?.getHeader?.("X-PAYMENT-RESPONSE");
  const settlement = decodeBase64Json(responseHeader);
  const settledPayer = normalizePayerAddress(settlement?.payer);
  if (settledPayer && settlement?.success !== false) return settledPayer;

  const requestHeader =
    req?.headers?.["payment-signature"] ||
    req?.headers?.["PAYMENT-SIGNATURE"] ||
    req?.headers?.["x-payment"] ||
    req?.headers?.["X-PAYMENT"];
  return payerFromPaymentPayload(decodeBase64Json(requestHeader));
}

function evictOldestPayer(stats) {
  if (!(stats.payers instanceof Map) || stats.payers.size <= MAX_UNIQUE_PAYERS) return;
  let oldestKey = null;
  let oldestAt = Infinity;
  for (const [payer, row] of stats.payers) {
    if (row.lastPaidAtMs < oldestAt) {
      oldestAt = row.lastPaidAtMs;
      oldestKey = payer;
    }
  }
  if (oldestKey) stats.payers.delete(oldestKey);
}

export function recordSettledPayer(stats, payer, now = Date.now()) {
  if (!stats) return;
  if (!(stats.payers instanceof Map)) stats.payers = new Map();
  const address = normalizePayerAddress(payer);
  if (!address) return;
  const day = utcDayStamp(now);
  const existing = stats.payers.get(address);
  if (existing) {
    existing.lastPaidAtMs = now;
    existing.paidCalls = (existing.paidCalls || 0) + 1;
    existing.events = pruneEvents([...(existing.events || []), { atMs: now, day }], now);
    if (existing.lastUtcDay !== day) {
      existing.distinctUtcDays += 1;
      existing.lastUtcDay = day;
    }
    stats.payers.delete(address);
    stats.payers.set(address, existing);
    return;
  }
  stats.payers.set(address, {
    lastPaidAtMs: now,
    lastUtcDay: day,
    distinctUtcDays: 1,
    paidCalls: 1,
    events: [{ atMs: now, day }],
  });
  evictOldestPayer(stats);
}

export function snapshotPayers(stats, now = Date.now()) {
  const onchain = Array.isArray(stats?.onchainTransfers) ? stats.onchainTransfers : [];
  if (onchain.length) {
    const wallets = new Map();
    for (const row of onchain) {
      if (!row?.from || !isRoutePaymentAmount(row.value)) continue;
      if (!wallets.has(row.from)) wallets.set(row.from, { lastPaidAtMs: 0, days: new Set() });
      const entry = wallets.get(row.from);
      entry.lastPaidAtMs = Math.max(entry.lastPaidAtMs, row.atMs || 0);
      if (row.day) entry.days.add(row.day);
    }
    const payers = stats.payers instanceof Map ? stats.payers : new Map();
    for (const [address, row] of payers) {
      if (wallets.has(address)) continue;
      wallets.set(address, {
        lastPaidAtMs: row.lastPaidAtMs || 0,
        days: new Set((row.events || []).map((event) => event.day).filter(Boolean)),
      });
    }
    let last7d = 0;
    let repeatPayers = 0;
    const cutoff = now - LAST_7D_MS;
    for (const row of wallets.values()) {
      if (row.lastPaidAtMs >= cutoff) last7d += 1;
      if (row.days.size >= 2) repeatPayers += 1;
    }
    return {
      uniquePayers: { allTime: wallets.size, last7d },
      repeatPayers,
    };
  }

  const payers = stats.payers instanceof Map ? stats.payers : new Map();
  let last7d = 0;
  let repeatPayers = 0;
  const cutoff = now - LAST_7D_MS;
  for (const row of payers.values()) {
    if (row.lastPaidAtMs >= cutoff) last7d += 1;
    if (row.distinctUtcDays >= 2) repeatPayers += 1;
  }
  return {
    uniquePayers: {
      allTime: payers.size,
      last7d,
    },
    repeatPayers,
  };
}

export function snapshotFunnelStats(stats, now = Date.now()) {
  const discovery = { ...stats.discovery };
  const paidRoutes = {};
  let discoveryHits = 0;
  let unpaid402 = 0;
  let paid200 = 0;
  let estimatedRevenueUsd = 0;

  for (const count of Object.values(discovery)) discoveryHits += count;
  for (const [path, row] of Object.entries(stats.paidRoutes)) {
    paidRoutes[path] = { ...row };
    unpaid402 += row.unpaid402;
    paid200 += row.paid200;
    estimatedRevenueUsd += row.paid200 * row.priceUsd;
  }

  const paidCallsByRoute = { ...(stats.paidCallsByRoute || emptyPaidCallsByRoute()) };
  const payerSnap = snapshotPayers(stats, now);
  const attempts = unpaid402 + paid200;
  return {
    startedAt: stats.startedAt,
    uptimeSeconds: Math.max(0, Math.floor((now - stats.startedAtMs) / 1000)),
    discovery,
    paidRoutes,
    latency: snapshotLatency(stats),
    paidLatency: snapshotPaidLatency(stats),
    paidCallsByRoute,
    uniquePayers: payerSnap.uniquePayers,
    repeatPayers: payerSnap.repeatPayers,
    funnel: snapshotConversionFunnel(stats, now),
    coverage: stats?.funnelSnapshot?.coverage || {
      scanned_to_block: stats?.funnelSnapshot?.scannedThrough || null,
      latest_block: stats?.funnelSnapshot?.latestBlock || null,
      complete: false,
    },
    repeat_buyers: buildRepeatBuyers(stats?.onchainTransfers || []),
    real_customer_repeat_buyers: buildRepeatBuyers(stats?.onchainTransfers || []).filter((row) => row.real_customer).length,
    outside_usdc_received_all_time: outsideUsdcReceived(stats?.onchainTransfers || []),
    persistenceNote: PERSISTENCE_NOTE,
    totals: {
      discoveryHits,
      unpaid402,
      paid200,
      conversionRatePct: attempts === 0 ? 0 : roundPct((100 * paid200) / attempts),
      estimatedRevenueUsd: roundUsd(estimatedRevenueUsd),
    },
  };
}

export function funnelStatsMiddleware(stats) {
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      recordFunnelHit(stats, req.path, res.statusCode);
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      recordLatency(stats, durationMs, req.path);
      if (stats.paidRoutes[req.path] && res.statusCode === 200) {
        recordPaidLatency(stats, req.path, durationMs);
        const payer = extractSettledPayer(req, res);
        if (payer) recordSettledPayer(stats, payer);
      }
    });
    next();
  };
}
