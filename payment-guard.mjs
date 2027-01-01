// Settle-before-send helpers and payment replay protection.
// A payment key is the signed nonce (or a hash of the payment header).
// Settled or in-flight keys cannot buy a second paid answer.

import { createHash } from "node:crypto";
import { decodePaymentHeader, readPaymentSignatureHeader, readXPaymentHeader } from "./payment-compat.mjs";

export const SETTLE_TIMEOUT_MS = Number(process.env.X402_SETTLE_TIMEOUT_MS) || 8_000;
export const PAYMENT_REPLAY_MAX_KEYS = 20_000;

export function paymentReplayKeyFromHeader(header) {
  const raw = String(header || "").trim();
  if (!raw) return null;
  const decoded = decodePaymentHeader(raw);
  const inner = decoded?.payload && typeof decoded.payload === "object" ? decoded.payload : decoded;
  const nonce =
    inner?.authorization?.nonce ||
    inner?.permit2Authorization?.nonce ||
    inner?.nonce ||
    null;
  if (nonce) return `nonce:${String(nonce).toLowerCase()}`;
  return `hash:${createHash("sha256").update(raw).digest("hex")}`;
}

export function paymentReplayKeyFromRequest(req) {
  return paymentReplayKeyFromHeader(readPaymentSignatureHeader(req) || readXPaymentHeader(req));
}

export function paymentReplayKeyFromPayload(payload) {
  if (!payload || typeof payload !== "object") return null;
  const inner = payload.payload && typeof payload.payload === "object" ? payload.payload : payload;
  const nonce =
    inner?.authorization?.nonce ||
    inner?.permit2Authorization?.nonce ||
    inner?.nonce ||
    null;
  if (nonce) return `nonce:${String(nonce).toLowerCase()}`;
  try {
    return `hash:${createHash("sha256").update(JSON.stringify(payload)).digest("hex")}`;
  } catch {
    return null;
  }
}

export function createPaymentReplayGuard({ maxKeys = PAYMENT_REPLAY_MAX_KEYS } = {}) {
  const inflight = new Set();
  const settled = new Map();

  function prune() {
    while (settled.size > maxKeys) {
      const oldest = settled.keys().next().value;
      if (oldest === undefined) break;
      settled.delete(oldest);
    }
  }

  function begin(key) {
    if (!key) return { ok: true, key: null };
    if (settled.has(key)) return { ok: false, reason: "replay", key };
    if (inflight.has(key)) return { ok: false, reason: "in_flight", key };
    inflight.add(key);
    return { ok: true, key };
  }

  function succeed(key) {
    if (!key) return;
    inflight.delete(key);
    settled.delete(key);
    settled.set(key, Date.now());
    prune();
  }

  function fail(key) {
    if (!key) return;
    inflight.delete(key);
  }

  function isSettled(key) {
    return Boolean(key && settled.has(key));
  }

  function isInflight(key) {
    return Boolean(key && inflight.has(key));
  }

  return {
    begin,
    succeed,
    fail,
    isSettled,
    isInflight,
    settledCount: () => settled.size,
    inflightCount: () => inflight.size,
  };
}

export function withTimeout(promise, timeoutMs, label) {
  const budget = Math.max(50, Number(timeoutMs) || SETTLE_TIMEOUT_MS);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${budget}ms`);
      err.name = "FacilitatorTimeoutError";
      reject(err);
    }, budget);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function wrapFacilitatorWithPaymentGuard(facilitator, guard, { timeoutMs = SETTLE_TIMEOUT_MS } = {}) {
  if (!facilitator) return facilitator;
  return {
    async getSupported() {
      return facilitator.getSupported();
    },
    async verify(payload, requirements) {
      return facilitator.verify(payload, requirements);
    },
    async settle(payload, requirements) {
      const key = paymentReplayKeyFromPayload(payload);
      const started = guard.begin(key);
      if (!started.ok) {
        return {
          success: false,
          errorReason: started.reason === "in_flight" ? "payment_in_flight" : "payment_replay",
          transaction: "",
          network: requirements?.network || "",
        };
      }
      try {
        const result = await withTimeout(
          Promise.resolve().then(() => facilitator.settle(payload, requirements)),
          timeoutMs,
          "Facilitator settle"
        );
        if (result?.success === false) {
          guard.fail(key);
          return result;
        }
        guard.succeed(key);
        return result;
      } catch (err) {
        guard.fail(key);
        throw err;
      }
    },
  };
}

export function settlementHeaderPresent(res) {
  const header =
    res?.getHeader?.("payment-response") ||
    res?.getHeader?.("PAYMENT-RESPONSE") ||
    res?.getHeader?.("x-payment-response") ||
    res?.getHeader?.("X-PAYMENT-RESPONSE");
  return Boolean(header);
}
