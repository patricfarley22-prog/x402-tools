// Append-only /pre-trade verdict logging and live accuracy metrics.
// Verdict records store only chain, token address, rating, reason_codes,
// timestamp, on-chain baselines, record id, and later outcome fields.
// Never stores IP addresses, payer wallets, auth headers, or secrets.

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EVM_CHAINS, normalizeTradeChain } from "./onchain.mjs";
function hostileAfterLaunchSummary() {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "watch-state.json"), "utf8"));
    const rows = Object.values(state.tokens || {}).filter((row) => row.turned_hostile);
    const hours = rows.map((row) => row.hostile_after_hours).filter((value) => Number.isFinite(value));
    return {
      tokens_turned_hostile: rows.length,
      median_hours_after_first_check: hours.length ? hours.slice().sort((a, b) => a - b)[Math.floor(hours.length / 2)] : null,
      examples: rows.slice(0, 8).map((row) => ({
        chain: row.chain,
        address: row.address,
        symbol: row.symbol || null,
        first_checked_at: row.first_checked_at || null,
        hostile_at: row.hostile_at || null,
        hours_after_first_check: row.hostile_after_hours ?? null,
        proof: row.last_change?.proof || null,
      })),
    };
  } catch {
    return { tokens_turned_hostile: 0, median_hours_after_first_check: null, examples: [] };
  }
}

export const METRICS_SCHEMA_VERSION = "1.0";

function loadInsiderBacktest() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "insider-backtest.json"), "utf8"));
    return {
      ...raw,
      label: "backtest",
      separation:
        raw.separation ||
        "Backtest numbers are separate from live forward-tracked results. Live pass bars do not include backtest data.",
    };
  } catch {
    return {
      label: "backtest",
      separation: "Backtest numbers are separate from live forward-tracked results. Live pass bars do not include backtest data.",
      status: "not_run",
    };
  }
}
export const VERDICT_RATINGS = ["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"];
export const OUTCOME_VALUES = ["RUG", "DIED", "ALIVE", "UNKNOWN"];
export const VERDICT_SOURCES = ["self_sampled", "trial", "paid", "batch"];
export const EXAMPLE_CASE_LIMIT = 5;
export const SMALL_SAMPLE_THRESHOLD = 30;
export const METRICS_DISCLAIMER =
  "Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety.";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ALLOWED_RECORD_KEYS = new Set([
  "id",
  "chain",
  "address",
  "verdict",
  "reason_codes",
  "timestamp",
  "baseline_price_usd",
  "baseline_liquidity_usd",
  "baseline_can_sell",
  "outcome_24h",
  "outcome_7d",
  "outcome_30d",
  "cohort",
  "source",
  "launchpad",
  "name",
  "symbol",
]);

const FORBIDDEN_RECORD_KEYS = [
  "ip",
  "clientIp",
  "client_ip",
  "payer",
  "payerAddress",
  "payer_address",
  "wallet",
  "authorization",
  "auth",
  "headers",
  "payment",
  "payment-signature",
  "x-payment",
  "secret",
  "privateKey",
  "private_key",
];

function finiteNumber(value) {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function boolOrNull(value) {
  return typeof value === "boolean" ? value : null;
}

function isoUtc(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function repoRoot() {
  return ROOT;
}

export function committedVerdictsPath() {
  return process.env.X402_VERDICTS_PATH || path.join(ROOT, "data", "verdicts.jsonl");
}

export function committedMetricsPath() {
  return process.env.X402_METRICS_PATH || path.join(ROOT, "data", "metrics.json");
}

export function runtimeVerdictsPath() {
  return process.env.X402_VERDICTS_RUNTIME_PATH || path.join(ROOT, "data", "verdicts-runtime.jsonl");
}

export function parseJsonl(text) {
  const records = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) records.push(parsed);
    } catch {
      // skip malformed lines
    }
  }
  return records;
}

export function serializeJsonl(records) {
  if (!records.length) return "";
  return records.map((record) => JSON.stringify(record)).join("\n") + "\n";
}

export function readTextFile(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return "";
    throw err;
  }
}

export function readJsonFile(filePath) {
  const text = readTextFile(filePath).trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function writeFileAtomic(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, contents);
  fs.renameSync(tmp, filePath);
}

export function normalizeTokenAddress(chain, address) {
  const raw = String(address || "").trim();
  if (!raw) return "";
  if (String(chain || "").toLowerCase() === "solana") return raw;
  return raw.toLowerCase();
}

export function sanitizeVerdictRecord(input) {
  const src = input && typeof input === "object" ? input : {};
  const chain = normalizeTradeChain(src.chain) || String(src.chain || "").trim().toLowerCase();
  const address = normalizeTokenAddress(chain, src.address);
  const verdict = VERDICT_RATINGS.includes(src.verdict) ? src.verdict : "INSUFFICIENT_DATA";
  const reason_codes = Array.isArray(src.reason_codes)
    ? src.reason_codes.filter((code) => typeof code === "string" && code !== "SAFE")
    : [];
  const timestamp = isoUtc(src.timestamp) || new Date().toISOString();
  const id =
    typeof src.id === "string" && src.id.trim()
      ? src.id.trim()
      : createHash("sha256").update(`${chain}|${address}|${timestamp}|${verdict}|${randomUUID()}`).digest("hex");

  const record = {
    id,
    chain,
    address,
    verdict,
    reason_codes,
    timestamp,
    baseline_price_usd: finiteNumber(src.baseline_price_usd),
    baseline_liquidity_usd: finiteNumber(src.baseline_liquidity_usd),
    baseline_can_sell: boolOrNull(src.baseline_can_sell),
    outcome_24h: OUTCOME_VALUES.includes(src.outcome_24h) ? src.outcome_24h : null,
    outcome_7d: OUTCOME_VALUES.includes(src.outcome_7d) ? src.outcome_7d : null,
    outcome_30d: OUTCOME_VALUES.includes(src.outcome_30d) ? src.outcome_30d : null,
    cohort: src.cohort === "established" ? "established" : src.source === "self_sampled" || src.cohort === "launch" ? "launch" : null,
    source: VERDICT_SOURCES.includes(src.source) ? src.source : null,
    launchpad: typeof src.launchpad === "string" && src.launchpad.trim() ? src.launchpad.trim().toLowerCase() : null,
    name: typeof src.name === "string" && src.name.trim() ? src.name.trim() : null,
    symbol: typeof src.symbol === "string" && src.symbol.trim() ? src.symbol.trim() : null,
  };

  for (const key of Object.keys(record)) {
    if (!ALLOWED_RECORD_KEYS.has(key)) delete record[key];
  }
  return record;
}

export function recordContainsForbiddenFields(record) {
  const text = JSON.stringify(record || {}).toLowerCase();
  for (const key of FORBIDDEN_RECORD_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record || {}, key)) return true;
    if (text.includes(`"${key.toLowerCase()}"`)) return true;
  }
  return false;
}

function baselineLiquidityUsd(liquidity) {
  if (!liquidity?.ok) return null;
  const top = finiteNumber(liquidity.topPools?.[0]?.liquidityUsd);
  if (top != null && top > 0) return top;
  const total = finiteNumber(liquidity.totalLiquidityUsd);
  if (total != null && total > 0) return total;
  return total;
}

export function inferVerdictSource(body, fallback = null) {
  if (VERDICT_SOURCES.includes(body?.source)) return body.source;
  if (body?.trial) return "trial";
  if (fallback && VERDICT_SOURCES.includes(fallback)) return fallback;
  return "paid";
}

export function buildVerdictRecord(body, { id, timestamp, source, cohort } = {}) {
  const chain = String(body?.chain || "").trim().toLowerCase();
  const rating = body?.verdict_rating || body?.verdict?.rating;
  const launchpadName = body?.launchpad?.detected ? body.launchpad.name : body?.launchpad;
  return sanitizeVerdictRecord({
    id,
    chain,
    address: body?.address,
    verdict: rating,
    reason_codes: body?.reason_codes,
    timestamp: timestamp || body?.data_timestamp || body?.checkedAt || new Date().toISOString(),
    baseline_price_usd: body?.price?.ok ? body.price.priceUsd : null,
    baseline_liquidity_usd: baselineLiquidityUsd(body?.liquidity),
    baseline_can_sell: boolOrNull(body?.can_sell),
    source: source || inferVerdictSource(body),
    cohort: cohort || body?.cohort || null,
    launchpad: typeof launchpadName === "string" ? launchpadName : null,
    name: body?.safety?.name || body?.name || null,
    symbol: body?.safety?.symbol || body?.price?.symbol || body?.symbol || null,
  });
}

export function appendVerdictRecord(record, filePath = runtimeVerdictsPath()) {
  const clean = sanitizeVerdictRecord(record);
  if (recordContainsForbiddenFields(clean)) {
    throw new Error("Verdict record contains forbidden fields");
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, `${JSON.stringify(clean)}\n`);
  return clean;
}

export function appendPreTradeVerdict(body, { source } = {}) {
  if (!body || typeof body !== "object") return null;
  if (!body.chain || !body.address) return null;
  if (!body.verdict && !body.verdict_rating) return null;
  return appendVerdictRecord(buildVerdictRecord(body, { source: source || inferVerdictSource(body) }));
}

export function loadCommittedVerdicts() {
  return parseJsonl(readTextFile(committedVerdictsPath())).map((row) => sanitizeVerdictRecord(row));
}

export function loadRuntimeVerdicts() {
  return parseJsonl(readTextFile(runtimeVerdictsPath())).map((row) => sanitizeVerdictRecord(row));
}

export function readRuntimeJsonl() {
  const records = loadRuntimeVerdicts();
  return serializeJsonl(records);
}

export function mergeVerdicts(committed, runtime) {
  const byId = new Map();
  for (const row of committed || []) {
    const clean = sanitizeVerdictRecord(row);
    if (clean.id) byId.set(clean.id, clean);
  }
  for (const row of runtime || []) {
    const clean = sanitizeVerdictRecord(row);
    if (!clean.id) continue;
    const existing = byId.get(clean.id);
    if (!existing) {
      byId.set(clean.id, clean);
      continue;
    }
    byId.set(clean.id, {
      ...existing,
      outcome_24h: existing.outcome_24h || clean.outcome_24h,
      outcome_7d: existing.outcome_7d || clean.outcome_7d,
      outcome_30d: existing.outcome_30d || clean.outcome_30d,
      cohort: existing.cohort || clean.cohort,
      source: existing.source || clean.source,
      launchpad: existing.launchpad || clean.launchpad,
      name: existing.name || clean.name,
      symbol: existing.symbol || clean.symbol,
    });
  }
  return [...byId.values()].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
}

function emptyChainBucket() {
  return {
    total: 0,
    low_risk: 0,
    elevated_risk: 0,
    high_risk: 0,
    insufficient_data: 0,
    high_risk_flagged: 0,
    high_risk_rugged_or_unsellable: 0,
    low_risk_misses: 0,
    self_sampled: 0,
    dates_covered: { from: null, to: null },
  };
}

function emptyLaunchpadBucket() {
  return {
    total: 0,
    high_risk_flagged: 0,
    high_risk_rugged_or_unsellable: 0,
    low_risk_misses: 0,
    dates_covered: { from: null, to: null },
  };
}

function noteDate(bucket, timestamp) {
  if (!timestamp) return;
  if (!bucket.dates_covered.from || timestamp < bucket.dates_covered.from) bucket.dates_covered.from = timestamp;
  if (!bucket.dates_covered.to || timestamp > bucket.dates_covered.to) bucket.dates_covered.to = timestamp;
}

function resolvedOutcome(record) {
  if (OUTCOME_VALUES.includes(record.outcome_7d)) return record.outcome_7d;
  if (OUTCOME_VALUES.includes(record.outcome_24h)) return record.outcome_24h;
  return null;
}

function launchpadKey(record) {
  return record.launchpad || "none";
}

export function explorerTokenUrl(chain, address) {
  const token = String(address || "").trim();
  if (!token) return null;
  const key = String(chain || "").toLowerCase();
  if (key === "solana") return `https://solscan.io/token/${token}`;
  const explorers = {
    base: "https://basescan.org",
    ethereum: "https://etherscan.io",
    bsc: "https://bscscan.com",
    arbitrum: "https://arbiscan.io",
    polygon: "https://polygonscan.com",
    robinhood: EVM_CHAINS.robinhood?.explorer || "https://robinhoodchain.blockscout.com",
    ink: EVM_CHAINS.ink?.explorer || "https://explorer.inkonchain.com",
  };
  const base = explorers[key];
  if (!base) return null;
  return `${base.replace(/\/$/, "")}/token/${token}`;
}

function outcomeLabel(record, now = new Date()) {
  const resolved = resolvedOutcome(record);
  if (resolved) return resolved;
  const ts = Date.parse(record.timestamp);
  if (!Number.isNaN(ts) && now.getTime() - ts < 24 * 60 * 60 * 1000) return "Pending 24h check";
  return "Pending outcome check";
}

export function selectExampleCases(records, { now = new Date(), limit = EXAMPLE_CASE_LIMIT } = {}) {
  const rows = (records || []).map((row) => sanitizeVerdictRecord(row));
  const ranked = rows.slice().sort((a, b) => {
    const aResolved = resolvedOutcome(a) ? 1 : 0;
    const bResolved = resolvedOutcome(b) ? 1 : 0;
    if (aResolved !== bResolved) return bResolved - aResolved;
    const rank = { HIGH_RISK: 3, ELEVATED_RISK: 2, LOW_RISK: 1, INSUFFICIENT_DATA: 0 };
    if ((rank[b.verdict] || 0) !== (rank[a.verdict] || 0)) return (rank[b.verdict] || 0) - (rank[a.verdict] || 0);
    return String(b.timestamp).localeCompare(String(a.timestamp));
  });
  const picked = [];
  const seen = new Set();
  for (const record of ranked) {
    const key = `${record.chain}:${record.address}`;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push({
      id: record.id,
      chain: record.chain,
      address: record.address,
      name: record.name,
      symbol: record.symbol,
      launchpad: record.launchpad,
      verdict: record.verdict,
      reason_codes: record.reason_codes,
      timestamp: record.timestamp,
      source: record.source,
      outcome_24h: record.outcome_24h,
      outcome_7d: record.outcome_7d,
      what_happened_next: outcomeLabel(record, now),
      explorer_url: explorerTokenUrl(record.chain, record.address),
    });
    if (picked.length >= Math.max(3, Math.min(limit, 5)) && picked.length >= Math.min(limit, rows.length)) break;
    if (picked.length >= limit) break;
  }
  return picked;
}

function emptyOutcomeBucket() {
  return {
    checked: 0,
    rug: 0,
    died: 0,
    alive: 0,
    rugged: 0,
    ok: 0,
    unknown: 0,
    high_risk_checked: 0,
    high_risk_rugged: 0,
    high_risk_rug_rate: null,
    low_risk_checked: 0,
    low_risk_misses: 0,
    low_risk_miss_rate: null,
  };
}

function rateOrNull(numerator, denominator) {
  if (!denominator) return null;
  return Math.round((numerator / denominator) * 10000) / 10000;
}

function applyOutcome(bucket, record, field) {
  const outcome = record[field];
  if (!OUTCOME_VALUES.includes(outcome)) return false;
  bucket.checked += 1;
  if (outcome === "RUG") {
    bucket.rug += 1;
    bucket.rugged += 1;
  } else if (outcome === "DIED") bucket.died += 1;
  else if (outcome === "ALIVE") {
    bucket.alive += 1;
    bucket.ok += 1;
  } else bucket.unknown += 1;

  if (record.verdict === "HIGH_RISK" && (outcome === "RUG" || outcome === "DIED" || outcome === "ALIVE")) {
    bucket.high_risk_checked += 1;
    if (outcome === "RUG") bucket.high_risk_rugged += 1;
  }
  if (record.verdict === "LOW_RISK" && (outcome === "RUG" || outcome === "DIED" || outcome === "ALIVE")) {
    bucket.low_risk_checked += 1;
    if (outcome === "RUG") bucket.low_risk_misses += 1;
  }
  return true;
}

function rateBucket() {
  return { rug: 0, resolved: 0, rate: null };
}

function addResolved(bucket, outcome) {
  if (outcome !== "RUG" && outcome !== "DIED" && outcome !== "ALIVE") return;
  bucket.resolved += 1;
  if (outcome === "RUG") bucket.rug += 1;
  bucket.rate = rateOrNull(bucket.rug, bucket.resolved);
}

export function buildCalibration(records) {
  const rows = (records || []).map((row) => sanitizeVerdictRecord(row));
  const selfSampledByChain = { base: 0, robinhood: 0, ink: 0 };
  const seen = { base: new Set(), robinhood: new Set(), ink: new Set() };
  const baseline = {
    h24: { all: rateBucket(), by_chain: {}, by_launchpad: {} },
    d7: { all: rateBucket(), by_chain: {}, by_launchpad: {} },
  };
  const byRating = {
    h24: { LOW_RISK: rateBucket(), ELEVATED_RISK: rateBucket(), HIGH_RISK: rateBucket() },
    d7: { LOW_RISK: rateBucket(), ELEVATED_RISK: rateBucket(), HIGH_RISK: rateBucket() },
  };
  let rugs = 0;
  let rugsFlagged = 0;
  const misses = [];

  for (const record of rows) {
    if (record.cohort === "established") continue;
    if (record.source === "self_sampled" && seen[record.chain]) {
      seen[record.chain].add(record.address);
    }
    const launchpad = launchpadKey(record);
    for (const [window, field] of [
      ["h24", "outcome_24h"],
      ["d7", "outcome_7d"],
    ]) {
      const outcome = record[field];
      if (record.source === "self_sampled") {
        addResolved(baseline[window].all, outcome);
        if (!baseline[window].by_chain[record.chain]) baseline[window].by_chain[record.chain] = rateBucket();
        addResolved(baseline[window].by_chain[record.chain], outcome);
        if (!baseline[window].by_launchpad[launchpad]) baseline[window].by_launchpad[launchpad] = rateBucket();
        addResolved(baseline[window].by_launchpad[launchpad], outcome);
      }
      if (byRating[window][record.verdict]) addResolved(byRating[window][record.verdict], outcome);
    }
    const later = resolvedOutcome(record);
    if (later === "RUG") {
      rugs += 1;
      if (record.verdict === "ELEVATED_RISK" || record.verdict === "HIGH_RISK") rugsFlagged += 1;
      if (record.verdict === "LOW_RISK" || record.verdict === "ELEVATED_RISK") {
        misses.push({
          id: record.id,
          chain: record.chain,
          address: record.address,
          symbol: record.symbol,
          verdict: record.verdict,
          outcome_24h: record.outcome_24h,
          outcome_7d: record.outcome_7d,
          timestamp: record.timestamp,
          explorer_url: explorerTokenUrl(record.chain, record.address),
          verdict_log: "/metrics/verdicts.jsonl",
        });
      }
    }
  }

  for (const chain of Object.keys(selfSampledByChain)) selfSampledByChain[chain] = seen[chain].size;

  const low7 = byRating.d7.LOW_RISK;
  const base7 = baseline.d7.all;
  const target = base7.rate == null ? null : Math.round((base7.rate / 3) * 10000) / 10000;
  const pass =
    low7.resolved >= 50 &&
    base7.resolved > 0 &&
    low7.rate != null &&
    target != null &&
    low7.rate < target;

  return {
    sample_target_per_chain: 100,
    self_sampled_unique_by_chain: selfSampledByChain,
    baseline_24h: baseline.h24,
    baseline_7d: baseline.d7,
    by_rating_24h: byRating.h24,
    by_rating_7d: byRating.d7,
    rugs,
    rugs_flagged_elevated_or_high: rugsFlagged,
    rug_flag_rate: rateOrNull(rugsFlagged, rugs),
    misses,
    pass_bar: {
      met: pass,
      low_risk_7d_n: low7.resolved,
      low_risk_7d_rug_rate: low7.rate,
      baseline_7d_rug_rate: base7.rate,
      target_low_risk_7d_rug_rate: target,
      rule: "This bar is met when the LOW_RISK 7-day RUG rate is under one-third of the all-launch baseline and n is at least 50. Outreach can resume when this bar or the catch-rate bar is met.",
      note: pass
        ? "Pass bar is met."
        : "Pass bar is not met yet. Sample size or elapsed 7-day outcomes are still short, or the LOW_RISK rate is not clearly below the baseline.",
    },
    proof: {
      verdict_log: "/metrics/verdicts.jsonl",
      verify: "/verify",
      signing_key: "/.well-known/x402-tools-signing-key",
      note: "Paid and trial /pre-trade answers include a signed receipt with a timestamp. Self-sampled Launch Watch rows are timestamped in the verdict log and are never counted as sales.",
    },
  };
}

function latestResolved(record) {
  for (const field of ["outcome_7d", "outcome_24h"]) {
    if (record[field] === "RUG" || record[field] === "DIED" || record[field] === "ALIVE") return record[field];
  }
  return null;
}

function emptyFilterBucket() {
  return {
    rugs: 0,
    rugs_high: 0,
    rugs_high_or_elevated: 0,
    alive: 0,
    alive_high: 0,
    resolved: 0,
    catch_rate_high: null,
    catch_rate_high_or_elevated: null,
    false_alarm_rate: null,
    baseline_rug_rate: null,
  };
}

function addFilter(bucket, record, outcome) {
  bucket.resolved += 1;
  if (outcome === "RUG") {
    bucket.rugs += 1;
    if (record.verdict === "HIGH_RISK") bucket.rugs_high += 1;
    if (record.verdict === "HIGH_RISK" || record.verdict === "ELEVATED_RISK") bucket.rugs_high_or_elevated += 1;
  }
  if (outcome === "ALIVE") {
    bucket.alive += 1;
    if (record.verdict === "HIGH_RISK") bucket.alive_high += 1;
  }
  bucket.catch_rate_high = rateOrNull(bucket.rugs_high, bucket.rugs);
  bucket.catch_rate_high_or_elevated = rateOrNull(bucket.rugs_high_or_elevated, bucket.rugs);
  bucket.false_alarm_rate = rateOrNull(bucket.alive_high, bucket.alive);
  bucket.baseline_rug_rate = rateOrNull(bucket.rugs, bucket.resolved);
}

export function buildEstablishedSample(records) {
  const rows = (records || []).map((row) => sanitizeVerdictRecord(row)).filter((row) => row.cohort === "established");
  const byChain = { base: 0, robinhood: 0, ink: 0 };
  const baseline = { d7: rateBucket(), d30: rateBucket() };
  const low = { d7: rateBucket(), d30: rateBucket() };
  for (const record of rows) {
    if (byChain[record.chain] != null) byChain[record.chain] += 1;
    addResolved(baseline.d7, record.outcome_7d);
    addResolved(baseline.d30, record.outcome_30d);
    if (record.verdict === "LOW_RISK") {
      addResolved(low.d7, record.outcome_7d);
      addResolved(low.d30, record.outcome_30d);
    }
  }
  return {
    tracked: rows.length,
    by_chain: byChain,
    baseline_7d: baseline.d7,
    baseline_30d: baseline.d30,
    low_risk_7d: low.d7,
    low_risk_30d: low.d30,
    note: "Established tokens are 3 to 30 days old with observed trading activity. They are tagged self_sampled, cohort established, and are never counted as sales. Their RUG rate is separate from the new-launch baseline.",
  };
}

export function buildFilterMetrics(records) {
  const rows = (records || []).map((row) => sanitizeVerdictRecord(row)).filter((row) => row.cohort !== "established");
  const all = emptyFilterBucket();
  const by_chain = { base: emptyFilterBucket(), robinhood: emptyFilterBucket(), ink: emptyFilterBucket() };
  for (const record of rows) {
    const outcome = latestResolved(record);
    if (!outcome) continue;
    addFilter(all, record, outcome);
    if (!by_chain[record.chain]) by_chain[record.chain] = emptyFilterBucket();
    addFilter(by_chain[record.chain], record, outcome);
  }
  const catchRate = all.catch_rate_high_or_elevated;
  const falseAlarm = all.false_alarm_rate;
  const met = all.rugs >= 100 && catchRate != null && catchRate >= 0.75 && falseAlarm != null && falseAlarm < 0.3;
  return {
    window: "latest resolved of 7d, otherwise 24h",
    all,
    by_chain,
    pass_bar: {
      met,
      rugs_n: all.rugs,
      catch_rate: catchRate,
      false_alarm_rate: falseAlarm,
      rule: "This bar is met when the HIGH_RISK or ELEVATED_RISK catch rate is at least 75%, the HIGH_RISK false alarm rate is under 30%, and at least 100 tokens have resolved RUG. Outreach can resume when this bar or the LOW_RISK bar is met.",
      note: met
        ? "Catch-rate bar is met."
        : "Catch-rate bar is not met yet. Rug sample size, catch rate, or false alarm rate is still short of the bar.",
    },
  };
}

export function smallSampleNote(sampleSize) {
  if (sampleSize >= SMALL_SAMPLE_THRESHOLD) return null;
  return `Sample size is ${sampleSize} resolved outcome${sampleSize === 1 ? "" : "s"}, which is below ${SMALL_SAMPLE_THRESHOLD}. Reported rates are not yet a stable accuracy sample.`;
}

export function aggregateMetrics(records, { now = new Date() } = {}) {
  const by_chain = {};
  const by_launchpad = {};
  const by_verdict = {
    LOW_RISK: 0,
    ELEVATED_RISK: 0,
    HIGH_RISK: 0,
    INSUFFICIENT_DATA: 0,
  };
  const outcomes_24h = emptyOutcomeBucket();
  const outcomes_7d = emptyOutcomeBucket();
  const resolvedIds = new Set();
  const dates_covered = { from: null, to: null };
  let self_sampled = 0;
  let misses = 0;

  for (const raw of records || []) {
    const record = sanitizeVerdictRecord(raw);
    const chain = record.chain || "unknown";
    if (!by_chain[chain]) by_chain[chain] = emptyChainBucket();
    const launchpad = launchpadKey(record);
    if (!by_launchpad[launchpad]) by_launchpad[launchpad] = emptyLaunchpadBucket();

    by_chain[chain].total += 1;
    by_launchpad[launchpad].total += 1;
    if (record.verdict === "LOW_RISK") by_chain[chain].low_risk += 1;
    else if (record.verdict === "ELEVATED_RISK") by_chain[chain].elevated_risk += 1;
    else if (record.verdict === "HIGH_RISK") {
      by_chain[chain].high_risk += 1;
      by_chain[chain].high_risk_flagged += 1;
      by_launchpad[launchpad].high_risk_flagged += 1;
    } else by_chain[chain].insufficient_data += 1;
    if (record.source === "self_sampled") {
      by_chain[chain].self_sampled += 1;
      self_sampled += 1;
    }
    noteDate(by_chain[chain], record.timestamp);
    noteDate(by_launchpad[launchpad], record.timestamp);
    if (!dates_covered.from || record.timestamp < dates_covered.from) dates_covered.from = record.timestamp;
    if (!dates_covered.to || record.timestamp > dates_covered.to) dates_covered.to = record.timestamp;
    by_verdict[record.verdict] += 1;

    const later = resolvedOutcome(record);
    if (record.verdict === "HIGH_RISK" && later === "RUG") {
      by_chain[chain].high_risk_rugged_or_unsellable += 1;
      by_launchpad[launchpad].high_risk_rugged_or_unsellable += 1;
    }
    if (record.verdict === "LOW_RISK" && later === "RUG") {
      by_chain[chain].low_risk_misses += 1;
      by_launchpad[launchpad].low_risk_misses += 1;
      misses += 1;
    }

    const resolved24 = applyOutcome(outcomes_24h, record, "outcome_24h");
    const resolved7 = applyOutcome(outcomes_7d, record, "outcome_7d");
    if (resolved24 || resolved7) resolvedIds.add(record.id);
  }

  outcomes_24h.high_risk_rug_rate = rateOrNull(outcomes_24h.high_risk_rugged, outcomes_24h.high_risk_checked);
  outcomes_24h.low_risk_miss_rate = rateOrNull(outcomes_24h.low_risk_misses, outcomes_24h.low_risk_checked);
  outcomes_7d.high_risk_rug_rate = rateOrNull(outcomes_7d.high_risk_rugged, outcomes_7d.high_risk_checked);
  outcomes_7d.low_risk_miss_rate = rateOrNull(outcomes_7d.low_risk_misses, outcomes_7d.low_risk_checked);

  const sample_size = resolvedIds.size;
  const cleanRecords = (records || []).map((row) => sanitizeVerdictRecord(row));
  const calibration = buildCalibration(cleanRecords);
  const filter_metrics = buildFilterMetrics(cleanRecords);
  return {
    schema_version: METRICS_SCHEMA_VERSION,
    generated_at: isoUtc(now) || new Date().toISOString(),
    total_verdicts: (records || []).length,
    self_sampled_verdicts: self_sampled,
    dates_covered,
    by_chain,
    by_launchpad,
    by_verdict,
    outcomes_24h,
    outcomes_7d,
    misses: {
      low_risk_later_rugged: misses,
      note: "LOW_RISK misses are logged LOW_RISK verdicts whose later 24h or 7d outcome resolved RUG. DIED is reported separately and is not a miss.",
    },
    calibration,
    established_tokens: buildEstablishedSample(cleanRecords),
    filter_metrics,
    outreach_bars: {
      low_risk_bar_met: Boolean(calibration.pass_bar?.met),
      catch_rate_bar_met: Boolean(filter_metrics.pass_bar?.met),
      resume: Boolean(calibration.pass_bar?.met || filter_metrics.pass_bar?.met),
      note: calibration.pass_bar?.met || filter_metrics.pass_bar?.met
        ? "At least one outreach bar is met."
        : "Neither outreach bar is met yet.",
    },
    hostile_after_launch: hostileAfterLaunchSummary(),
    insider_backtest: loadInsiderBacktest(),
    example_cases: selectExampleCases(cleanRecords, { now }),
    sample_size,
    small_sample_note: smallSampleNote(sample_size),
  };
}

export function loadLiveVerdicts() {
  return mergeVerdicts(loadCommittedVerdicts(), loadRuntimeVerdicts());
}

export function loadLiveMetrics({ now = new Date() } = {}) {
  const records = loadLiveVerdicts();
  if (records.length) return aggregateMetrics(records, { now });
  const committed = readJsonFile(committedMetricsPath());
  if (committed && committed.schema_version === METRICS_SCHEMA_VERSION) {
    return {
      ...aggregateMetrics([], { now }),
      ...committed,
      generated_at: isoUtc(now) || new Date().toISOString(),
      schema_version: METRICS_SCHEMA_VERSION,
    };
  }
  return aggregateMetrics([], { now });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatRate(value) {
  if (value == null) return "n/a";
  return `${(value * 100).toFixed(2)}%`;
}

function outcomeTable(title, bucket) {
  return `<h3>${escapeHtml(title)}</h3>
    <table>
      <tbody>
        <tr><th>Checked</th><td>${bucket.checked}</td></tr>
        <tr><th>RUG</th><td>${bucket.rug ?? bucket.rugged}</td></tr>
        <tr><th>DIED</th><td>${bucket.died ?? 0}</td></tr>
        <tr><th>ALIVE</th><td>${bucket.alive ?? bucket.ok}</td></tr>
        <tr><th>UNKNOWN</th><td>${bucket.unknown}</td></tr>
        <tr><th>HIGH_RISK checked</th><td>${bucket.high_risk_checked}</td></tr>
        <tr><th>HIGH_RISK rugged</th><td>${bucket.high_risk_rugged}</td></tr>
        <tr><th>HIGH_RISK rug rate</th><td>${escapeHtml(formatRate(bucket.high_risk_rug_rate))}</td></tr>
        <tr><th>LOW_RISK checked</th><td>${bucket.low_risk_checked}</td></tr>
        <tr><th>LOW_RISK misses</th><td>${bucket.low_risk_misses}</td></tr>
        <tr><th>LOW_RISK miss rate</th><td>${escapeHtml(formatRate(bucket.low_risk_miss_rate))}</td></tr>
      </tbody>
    </table>`;
}

function formatPct(rate) {
  if (rate == null) return "n/a";
  return `${Math.round(rate * 1000) / 10}%`;
}

function calibrationHtml(metrics) {
  const data = metrics?.calibration || buildCalibration([]);
  data.established_tokens = metrics?.established_tokens;
  data.filter_metrics = metrics?.filter_metrics;
  data.outreach_bars = metrics?.outreach_bars;
  const ratingLine = (label, bucket) =>
    `${label}: ${formatPct(bucket?.rate)} rugged (n=${bucket?.resolved ?? 0})`;
  const missRows = (data.misses || [])
    .slice(0, 20)
    .map(
      (row) =>
        `<tr><td>${escapeHtml(row.symbol || row.address)}</td><td>${escapeHtml(row.chain)}</td><td>${escapeHtml(row.verdict)}</td><td>${escapeHtml(row.outcome_24h || "")}</td><td>${escapeHtml(row.outcome_7d || "")}</td><td><a href="${escapeHtml(row.explorer_url || "")}">explorer</a> · <a href="${escapeHtml(row.verdict_log)}">verdict log</a></td></tr>`
    )
    .join("");
  const chainFilterRows = Object.keys(data.filter_metrics?.by_chain || {})
    .sort()
    .map((chain) => {
      const row = data.filter_metrics.by_chain[chain];
      return `<tr><td>${escapeHtml(chain)}</td><td>${formatPct(row.catch_rate_high)}</td><td>${formatPct(row.catch_rate_high_or_elevated)}</td><td>${row.rugs}</td><td>${formatPct(row.false_alarm_rate)}</td><td>${row.alive}</td><td>${formatPct(row.baseline_rug_rate)}</td><td>${row.resolved}</td></tr>`;
    })
    .join("");
  return `<section class="note">
    <h2>Calibration</h2>
    <p>Self-sampled unique tokens: Base ${data.self_sampled_unique_by_chain?.base ?? 0}, Robinhood Chain ${data.self_sampled_unique_by_chain?.robinhood ?? 0}, Ink ${data.self_sampled_unique_by_chain?.ink ?? 0}. Target is 100 per chain. These rows are never counted as sales.</p>
    <p>All launches, 24h: ${formatPct(data.baseline_24h?.all?.rate)} rugged (n=${data.baseline_24h?.all?.resolved ?? 0}). All launches, 7d: ${formatPct(data.baseline_7d?.all?.rate)} rugged (n=${data.baseline_7d?.all?.resolved ?? 0}).</p>
    <p>24h: ${ratingLine("LOW_RISK", data.by_rating_24h?.LOW_RISK)}. ${ratingLine("ELEVATED_RISK", data.by_rating_24h?.ELEVATED_RISK)}. ${ratingLine("HIGH_RISK", data.by_rating_24h?.HIGH_RISK)}.</p>
    <p>7d: ${ratingLine("LOW_RISK", data.by_rating_7d?.LOW_RISK)}. ${ratingLine("ELEVATED_RISK", data.by_rating_7d?.ELEVATED_RISK)}. ${ratingLine("HIGH_RISK", data.by_rating_7d?.HIGH_RISK)}.</p>
    <p>Of ${data.rugs ?? 0} resolved RUG outcomes, ${data.rugs_flagged_elevated_or_high ?? 0} were rated ELEVATED_RISK or HIGH_RISK beforehand.</p>
    <p>${escapeHtml(data.pass_bar?.note || "")}</p>
    <p>Established tokens tracked: ${data.established_tokens?.tracked ?? 0}. LOW_RISK 7d: ${formatPct(data.established_tokens?.low_risk_7d?.rate)} rugged (n=${data.established_tokens?.low_risk_7d?.resolved ?? 0}). Established baseline 7d: ${formatPct(data.established_tokens?.baseline_7d?.rate)} rugged (n=${data.established_tokens?.baseline_7d?.resolved ?? 0}). LOW_RISK 30d: ${formatPct(data.established_tokens?.low_risk_30d?.rate)} rugged (n=${data.established_tokens?.low_risk_30d?.resolved ?? 0}). Established baseline 30d: ${formatPct(data.established_tokens?.baseline_30d?.rate)} rugged (n=${data.established_tokens?.baseline_30d?.resolved ?? 0}).</p>
    <p>Catch rate, HIGH_RISK only: ${formatPct(data.filter_metrics?.all?.catch_rate_high)} (rugs n=${data.filter_metrics?.all?.rugs ?? 0}). Catch rate, HIGH_RISK or ELEVATED_RISK: ${formatPct(data.filter_metrics?.all?.catch_rate_high_or_elevated)}. False alarm rate, HIGH_RISK among ALIVE: ${formatPct(data.filter_metrics?.all?.false_alarm_rate)} (alive n=${data.filter_metrics?.all?.alive ?? 0}). Launch baseline rug rate: ${formatPct(data.filter_metrics?.all?.baseline_rug_rate)} (resolved n=${data.filter_metrics?.all?.resolved ?? 0}).</p>
    <p>${escapeHtml(data.filter_metrics?.pass_bar?.note || "")} ${escapeHtml(data.outreach_bars?.note || "")}</p>
    <h3>Backtest</h3>
    <p>Label: ${escapeHtml(metrics?.insider_backtest?.label || "backtest")}. ${escapeHtml(metrics?.insider_backtest?.separation || "Backtest numbers are separate from live forward-tracked results. Live pass bars do not include backtest data.")}</p>
    <p>Version ${escapeHtml(metrics?.insider_backtest?.version || "n/a")}, as of ${escapeHtml(metrics?.insider_backtest?.as_of || "n/a")}. Ring memory: ${escapeHtml(metrics?.insider_backtest?.ring_memory || "n/a")}. Public cases flagged HIGH_RISK or ELEVATED_RISK: ${escapeHtml(metrics?.insider_backtest?.public_flagged ?? metrics?.insider_backtest?.new_flagged ?? "n/a")} of ${escapeHtml(metrics?.insider_backtest?.public_cases_checked ?? metrics?.insider_backtest?.cases_checked ?? 0)}.</p>
    <p>Sample launches: ${escapeHtml(metrics?.insider_backtest?.sample_size ?? 0)}. 24h catch rate ${escapeHtml(formatPct(metrics?.insider_backtest?.sample_24h?.catch_rate))} (rugs n=${escapeHtml(metrics?.insider_backtest?.sample_24h?.rugs ?? 0)}), false alarm ${escapeHtml(formatPct(metrics?.insider_backtest?.sample_24h?.false_alarm_rate))} (alive n=${escapeHtml(metrics?.insider_backtest?.sample_24h?.alive ?? 0)}), unknown ${escapeHtml(metrics?.insider_backtest?.sample_24h?.unknown ?? 0)}. 7d catch rate ${escapeHtml(formatPct(metrics?.insider_backtest?.sample_7d?.catch_rate))} (rugs n=${escapeHtml(metrics?.insider_backtest?.sample_7d?.rugs ?? 0)}), false alarm ${escapeHtml(formatPct(metrics?.insider_backtest?.sample_7d?.false_alarm_rate))} (alive n=${escapeHtml(metrics?.insider_backtest?.sample_7d?.alive ?? 0)}), pending ${escapeHtml(metrics?.insider_backtest?.sample_pending_7d ?? 0)}.</p>
    <p>Proof: <a href="${escapeHtml(data.proof?.verdict_log || "/metrics/verdicts.jsonl")}">verdict log</a>, <a href="${escapeHtml(data.proof?.verify || "/verify")}">receipt verify</a>, <a href="${escapeHtml(data.proof?.signing_key || "/.well-known/x402-tools-signing-key")}">signing key</a>. ${escapeHtml(data.proof?.note || "")}</p>
    <h3>Filter metrics by chain</h3>
    <table><thead><tr><th>Chain</th><th>Catch HIGH</th><th>Catch HIGH+ELEVATED</th><th>Rugs</th><th>False alarm</th><th>Alive</th><th>Baseline rug rate</th><th>Resolved</th></tr></thead><tbody>${chainFilterRows || `<tr><td colspan="8">No resolved outcomes yet.</td></tr>`}</tbody></table>
    <h3>Misses</h3>
    <table><thead><tr><th>Token</th><th>Chain</th><th>Verdict</th><th>24h</th><th>7d</th><th>Proof</th></tr></thead><tbody>${missRows || `<tr><td colspan="6">No LOW_RISK or ELEVATED_RISK RUG misses in the current log.</td></tr>`}</tbody></table>
  </section>`;
}

export function renderMetricsHtml(metrics, { publicBaseUrl = "" } = {}) {
  const data = metrics || aggregateMetrics([]);
  const base = String(publicBaseUrl || "").replace(/\/$/, "");
  const exampleCards = (data.example_cases || [])
    .map((row) => {
      const title = [row.symbol || row.name || "token", row.chain].filter(Boolean).join(" · ");
      const explorer = row.explorer_url
        ? `<a href="${escapeHtml(row.explorer_url)}">${escapeHtml(row.explorer_url)}</a>`
        : "explorer unavailable";
      return `<article class="note">
        <p><strong>${escapeHtml(title)}</strong> · <code>${escapeHtml(row.verdict)}</code></p>
        <p>Contract: <code>${escapeHtml(row.address)}</code>${row.launchpad ? ` · launchpad <code>${escapeHtml(row.launchpad)}</code>` : ""}</p>
        <p>Reasons: <code>${escapeHtml((row.reason_codes || []).join(", ") || "none logged")}</code></p>
        <p>What happened next: <strong>${escapeHtml(row.what_happened_next)}</strong></p>
        <p>Logged at <code>${escapeHtml(row.timestamp)}</code>${row.source ? ` · source <code>${escapeHtml(row.source)}</code>` : ""}</p>
        <p>Verify: ${explorer}</p>
      </article>`;
    })
    .join("");

  const chainRows = Object.keys(data.by_chain || {})
    .sort()
    .map((chain) => {
      const row = data.by_chain[chain];
      return `<tr>
        <td>${escapeHtml(chain)}</td>
        <td>${row.total}</td>
        <td>${row.high_risk_flagged ?? row.high_risk}</td>
        <td>${row.high_risk_rugged_or_unsellable ?? 0}</td>
        <td>${row.low_risk_misses ?? 0}</td>
        <td>${escapeHtml(row.dates_covered?.from || "n/a")}</td>
        <td>${escapeHtml(row.dates_covered?.to || "n/a")}</td>
      </tr>`;
    })
    .join("");

  const launchpadRows = Object.keys(data.by_launchpad || {})
    .sort()
    .map((launchpad) => {
      const row = data.by_launchpad[launchpad];
      return `<tr>
        <td>${escapeHtml(launchpad)}</td>
        <td>${row.total}</td>
        <td>${row.high_risk_flagged}</td>
        <td>${row.high_risk_rugged_or_unsellable}</td>
        <td>${row.low_risk_misses}</td>
        <td>${escapeHtml(row.dates_covered?.from || "n/a")}</td>
        <td>${escapeHtml(row.dates_covered?.to || "n/a")}</td>
      </tr>`;
    })
    .join("");

  const note = data.small_sample_note
    ? `<p class="note">${escapeHtml(data.small_sample_note)}</p>`
    : `<p class="note">Sample size is ${data.sample_size}, which meets the ${SMALL_SAMPLE_THRESHOLD}-outcome reporting threshold.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>x402-tools /pre-trade accuracy metrics</title>
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font: 16px/1.5 ui-sans-serif, system-ui, sans-serif; background: #0b1220; color: #e8eefc; }
    main { max-width: 920px; margin: 0 auto; padding: 32px 20px 64px; }
    a { color: #8ec5ff; }
    h1, h2, h3 { line-height: 1.2; }
    .muted { color: #9db0d0; }
    .note { background: #16233a; border: 1px solid #2b4066; padding: 12px 14px; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0 24px; }
    th, td { border-bottom: 1px solid #24344f; text-align: left; padding: 8px 6px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  </style>
</head>
<body>
  <main>
    <p class="muted"><a href="/">Storefront</a> · <a href="/metrics.json">/metrics.json</a> · <a href="/metrics/verdicts.jsonl">/metrics/verdicts.jsonl</a> · <a href="/terms">/terms</a></p>
    <h1>/pre-trade accuracy metrics</h1>
    ${calibrationHtml(data)}
    <p>This page reports logged <code>GET /pre-trade</code> verdict counts and later on-chain outcomes. Ratings stay <code>LOW_RISK</code>, <code>ELEVATED_RISK</code>, <code>HIGH_RISK</code>, or <code>INSUFFICIENT_DATA</code>. Every number comes from logged verdict rows.</p>
    <p class="muted">${escapeHtml(METRICS_DISCLAIMER)}</p>
    <p>Generated at <code>${escapeHtml(data.generated_at)}</code>. Schema <code>${escapeHtml(data.schema_version)}</code>. Dates covered: <code>${escapeHtml(data.dates_covered?.from || "n/a")}</code> through <code>${escapeHtml(data.dates_covered?.to || "n/a")}</code>.</p>

    <h2>Turned hostile after launch</h2>
    <p>Tokens with a stored hostile change after the first check: <strong>${data.hostile_after_launch?.tokens_turned_hostile ?? 0}</strong>. Median hours after first check: <strong>${data.hostile_after_launch?.median_hours_after_first_check ?? "n/a"}</strong>.</p>
    <h2>Example cases</h2>
    <p>These rows are copied from logged checks so a developer can open the explorer and verify the token, verdict, and later outcome.</p>
    ${exampleCards || `<p class="note">No logged example cases yet.</p>`}

    <h2>Sample</h2>
    <p>Total verdicts: <strong>${data.total_verdicts}</strong>. Self-sampled Launch Watch rows: <strong>${data.self_sampled_verdicts ?? 0}</strong>. Resolved sample size: <strong>${data.sample_size}</strong>. LOW_RISK misses: <strong>${data.misses?.low_risk_later_rugged ?? 0}</strong>.</p>
    ${note}

    <h2>Verdicts by rating</h2>
    <table>
      <tbody>
        <tr><th>LOW_RISK</th><td>${data.by_verdict.LOW_RISK}</td></tr>
        <tr><th>ELEVATED_RISK</th><td>${data.by_verdict.ELEVATED_RISK}</td></tr>
        <tr><th>HIGH_RISK</th><td>${data.by_verdict.HIGH_RISK}</td></tr>
        <tr><th>INSUFFICIENT_DATA</th><td>${data.by_verdict.INSUFFICIENT_DATA}</td></tr>
      </tbody>
    </table>

    <h2>By chain</h2>
    <table>
      <thead><tr><th>Chain</th><th>Total</th><th>HIGH_RISK flagged</th><th>HIGH_RISK rugged or unsellable</th><th>LOW_RISK misses</th><th>From</th><th>To</th></tr></thead>
      <tbody>
        ${chainRows || `<tr><td colspan="7">No logged verdicts yet.</td></tr>`}
      </tbody>
    </table>

    <h2>By launchpad</h2>
    <table>
      <thead><tr><th>Launchpad</th><th>Total</th><th>HIGH_RISK flagged</th><th>HIGH_RISK rugged or unsellable</th><th>LOW_RISK misses</th><th>From</th><th>To</th></tr></thead>
      <tbody>
        ${launchpadRows || `<tr><td colspan="7">No logged launchpad rows yet.</td></tr>`}
      </tbody>
    </table>

    <h2>Outcomes</h2>
    <p>HIGH_RISK rug rate is HIGH_RISK verdicts that later resolved RUG, divided by HIGH_RISK verdicts that later resolved RUG, DIED, or ALIVE. LOW_RISK misses are LOW_RISK verdicts that later resolved RUG. DIED is a separate bucket and is not a miss.</p>
    ${outcomeTable("24 hour outcomes", data.outcomes_24h)}
    ${outcomeTable("7 day outcomes", data.outcomes_7d)}

    <h2>Methodology</h2>
    <ul>
      <li>Every paid or trial <code>GET /pre-trade</code> verdict appends a JSONL row with chain, token address, rating, reason_codes, UTC timestamp, and on-chain baselines.</li>
      <li>Launch Watch self-samples recent Base, Robinhood Chain, and Ink tokens once a day. Those rows are tagged <code>source: self_sampled</code> and are never counted as sales or paying calls.</li>
      <li>Logs omit IP addresses, payer wallets, auth headers, and secrets.</li>
      <li>A scheduled GitHub Action snapshots runtime rows into <code>data/verdicts.jsonl</code> because Render free-tier disk is ephemeral.</li>
      <li>After 24 hours and 7 days, the checker re-reads public JSON-RPC, Chainlink feeds, and DEX pool contracts, including Robinhood Chain and Ink.</li>
      <li>Locked rules are in <code>docs/outcome-definitions.md</code>.</li>
      <li><code>RUG</code> if 80% or more of check-time liquidity is gone, or selling becomes impossible, or the deployer or top linked wallets sell 30% or more of supply in the window.</li>
      <li><code>DIED</code> if price fell 80% or more, liquidity stayed, and selling still worked.</li>
      <li><code>ALIVE</code> for every other resolved case.</li>
      <li><code>UNKNOWN</code> if the needed readings are missing. Missing data is never <code>RUG</code>.</li>
    </ul>
    <p>Machine-readable metrics: <a href="${escapeHtml(base)}/metrics.json">${escapeHtml(base)}/metrics.json</a></p>
    <p>Committed verdict log: <a href="https://github.com/patricfarley22-prog/x402-tools/blob/main/data/verdicts.jsonl">data/verdicts.jsonl</a></p>
    <p>Runtime verdict snapshot for the GitHub Action: <a href="${escapeHtml(base)}/metrics/verdicts.jsonl">${escapeHtml(base)}/metrics/verdicts.jsonl</a></p>
  </main>
</body>
</html>`;
}

export function classifyOutcome({
  baseline_price_usd,
  baseline_liquidity_usd,
  current_price_usd,
  current_liquidity_usd,
  current_can_sell,
  current_sell_tax,
  deployer_sold_supply_pct,
  rpcFailed = false,
} = {}) {
  if (rpcFailed) return "UNKNOWN";

  const baselineLiq = finiteNumber(baseline_liquidity_usd);
  const currentLiq = finiteNumber(current_liquidity_usd);
  const baselinePrice = finiteNumber(baseline_price_usd);
  const currentPrice = finiteNumber(current_price_usd);
  const sellTax = finiteNumber(current_sell_tax);
  const soldPct = finiteNumber(deployer_sold_supply_pct);
  const lpComparable = baselineLiq != null && baselineLiq > 0 && currentLiq != null;
  const priceComparable = baselinePrice != null && baselinePrice > 0 && currentPrice != null;
  const sellKnown = typeof current_can_sell === "boolean";

  if (lpComparable && currentLiq <= baselineLiq * 0.2) return "RUG";
  if (current_can_sell === false) return "RUG";
  if (sellTax != null && sellTax > 50) return "RUG";
  if (soldPct != null && soldPct >= 30) return "RUG";

  if (!priceComparable || !lpComparable || !sellKnown) return "UNKNOWN";

  const liquidityStayed = currentLiq > baselineLiq * 0.2;
  if (currentPrice <= baselinePrice * 0.2 && liquidityStayed && current_can_sell === true) return "DIED";
  return "ALIVE";
}
