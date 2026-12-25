// In-memory unpaid-vs-paid funnel counters. No PII, IPs, or secrets.

export const DISCOVERY_PATHS = [
  "/",
  "/preview",
  "/health",
  "/llms.txt",
  "/openapi.json",
  "/.well-known/x402",
  "/.well-known/x402.json",
  "/check",
  "/bazaar-status",
];

export const PAID_ROUTE_PRICES = {
  "/report": 0.01,
  "/safety": 0.02,
  "/price": 0.01,
  "/wallet": 0.02,
  "/gas": 0.01,
  "/dex": 0.01,
  "/dex/trending": 0.01,
  "/dex/liquidity": 0.02,
  "/dex/new-pairs": 0.02,
  "/bundle": 0.03,
  "/audit": 0.03,
  "/launches": 0.02,
  "/deep-audit": 0.05,
};

export const LATENCY_WINDOW_SIZE = 256;

function emptyPaidRoute(priceUsd) {
  return { unpaid402: 0, paid200: 0, otherErrors: 0, priceUsd };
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
  else if (statusCode === 200) paid.paid200 += 1;
  else paid.otherErrors += 1;
}

export function recordLatency(stats, durationMs) {
  if (!stats || !Array.isArray(stats.latencySamples)) return;
  const ms = typeof durationMs === "number" && Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  stats.latencySamples.push(Math.round(ms * 10) / 10);
  if (stats.latencySamples.length > LATENCY_WINDOW_SIZE) {
    stats.latencySamples.splice(0, stats.latencySamples.length - LATENCY_WINDOW_SIZE);
  }
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank];
}

export function snapshotLatency(stats) {
  const samples = Array.isArray(stats.latencySamples) ? stats.latencySamples.slice().sort((a, b) => a - b) : [];
  return {
    windowSize: LATENCY_WINDOW_SIZE,
    samples: samples.length,
    p50Ms: percentile(samples, 50),
    p95Ms: percentile(samples, 95),
  };
}

function roundPct(value) {
  return Math.round(value * 100) / 100;
}

function roundUsd(value) {
  return Math.round(value * 1e6) / 1e6;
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

  const attempts = unpaid402 + paid200;
  return {
    startedAt: stats.startedAt,
    uptimeSeconds: Math.max(0, Math.floor((now - stats.startedAtMs) / 1000)),
    discovery,
    paidRoutes,
    latency: snapshotLatency(stats),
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
      recordLatency(stats, durationMs);
    });
    next();
  };
}
