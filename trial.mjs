// In-memory UTC-day trial quota for GET /pre-trade?trial=true.
// Client IPs are stored only as SHA-256 hashes with a per-process salt.
// Raw IPs are never retained in the map or written to logs.

import { createHash, randomBytes } from "node:crypto";

export const TRIAL_LIMIT = 3;
export const TRIAL_MAX_KEYS = 10_000;

const PROCESS_SALT = randomBytes(32);

export function utcDayStamp(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function nextUtcResetIso(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

export function wantsTrial(req) {
  const query = String(req?.query?.trial || "").trim().toLowerCase();
  if (query === "true" || query === "1" || query === "yes") return true;
  const header = String(req?.headers?.["x-trial"] || "").trim().toLowerCase();
  return header === "true" || header === "1" || header === "yes";
}

function normalizeIp(value) {
  const raw = String(value || "").trim().replace(/^::ffff:/i, "");
  return raw;
}

export function clientIp(req) {
  const connecting = normalizeIp(req?.headers?.["cf-connecting-ip"] || req?.headers?.["true-client-ip"]);
  if (connecting) return connecting;
  const forwarded = String(req?.headers?.["x-forwarded-for"] || "")
    .split(",")
    .map((part) => normalizeIp(part))
    .filter(Boolean);
  if (forwarded.length) return forwarded[0];
  const realIp = normalizeIp(req?.headers?.["x-real-ip"]);
  if (realIp) return realIp;
  return normalizeIp(req?.ip || req?.socket?.remoteAddress || "unknown") || "unknown";
}

export function hashClientId(ip, salt = PROCESS_SALT) {
  return createHash("sha256").update(salt).update("|").update(String(ip || "unknown")).digest("hex");
}

export function createTrialLimiter({
  limit = TRIAL_LIMIT,
  maxKeys = TRIAL_MAX_KEYS,
  now = () => new Date(),
  salt = PROCESS_SALT,
} = {}) {
  const hits = new Map();

  function prune(day) {
    for (const [key, row] of hits) {
      if (row.day !== day) hits.delete(key);
    }
    while (hits.size > maxKeys) {
      const oldest = hits.keys().next().value;
      if (oldest === undefined) break;
      hits.delete(oldest);
    }
  }

  function snapshot(ip) {
    const current = now();
    const day = utcDayStamp(current);
    prune(day);
    const row = hits.get(hashClientId(ip, salt));
    const used = row && row.day === day ? row.count : 0;
    return {
      remaining: Math.max(0, limit - used),
      limit,
      resetUtc: nextUtcResetIso(current),
      used,
    };
  }

  function consume(ip) {
    const current = now();
    const day = utcDayStamp(current);
    prune(day);
    const key = hashClientId(ip, salt);
    const existing = hits.get(key);
    const used = existing && existing.day === day ? existing.count : 0;
    if (used >= limit) {
      return {
        allowed: false,
        remaining: 0,
        limit,
        resetUtc: nextUtcResetIso(current),
        used,
      };
    }
    hits.delete(key);
    hits.set(key, { day, count: used + 1 });
    prune(day);
    return {
      allowed: true,
      remaining: Math.max(0, limit - (used + 1)),
      limit,
      resetUtc: nextUtcResetIso(current),
      used: used + 1,
    };
  }

  return {
    consume,
    snapshot,
    size: () => hits.size,
    keys: () => [...hits.keys()],
    limit,
    maxKeys,
  };
}
