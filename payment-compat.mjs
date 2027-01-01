// x402 v1 (X-PAYMENT) and v2 (PAYMENT-SIGNATURE) compatibility helpers.
// CDP stays primary for v2. PayAI is the fallback on CDP network/5xx/unavailable
// errors, and the v1 exact/base settler when CDP rejects a v1 payload.

import { paidRouteByPath } from "./discovery.mjs";
import { wantsTrial } from "./trial.mjs";

export const BASE_MAINNET_V2 = "eip155:8453";
export const BASE_MAINNET_V1 = "base";
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const USDC_EXTRA = { name: "USD Coin", version: "2" };

const PAID_PATHS = new Set([
  "/report",
  "/safety",
  "/price",
  "/wallet",
  "/gas",
  "/dex",
  "/dex/trending",
  "/dex/liquidity",
  "/dex/new-pairs",
  "/bundle",
  "/audit",
  "/launches",
  "/deep-audit",
  "/pre-trade",
  "/pre-trade/batch",
  "/tx",
]);

export function decodePaymentHeader(header) {
  const raw = String(header || "").trim();
  if (!raw) return null;
  try {
    const json = Buffer.from(raw, "base64").toString("utf8");
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      return parsed;
    } catch {
      return null;
    }
  }
}

export function encodePaymentHeader(payload) {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

export function readPaymentSignatureHeader(req) {
  return req?.headers?.["payment-signature"] || req?.headers?.["PAYMENT-SIGNATURE"] || "";
}

export function readXPaymentHeader(req) {
  return req?.headers?.["x-payment"] || req?.headers?.["X-PAYMENT"] || "";
}

export function isPaidPath(path) {
  return PAID_PATHS.has(String(path || ""));
}

export function normalizeV1Network(network) {
  const value = String(network || "").trim().toLowerCase();
  if (value === "base" || value === "eip155:8453") return BASE_MAINNET_V1;
  return null;
}

export function validateV1PaymentPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return { ok: false, reason: "X-PAYMENT did not decode to a JSON object" };
  }
  if (Number(payload.x402Version) !== 1) {
    return { ok: false, reason: "X-PAYMENT payload x402Version must be 1" };
  }
  const scheme = String(payload.scheme || payload.accepted?.scheme || "").trim();
  if (scheme !== "exact") {
    return { ok: false, reason: "X-PAYMENT scheme must be exact" };
  }
  const network = normalizeV1Network(payload.network || payload.accepted?.network);
  if (!network) {
    return { ok: false, reason: "X-PAYMENT network must be base or eip155:8453" };
  }
  if (!payload.payload || typeof payload.payload !== "object") {
    return { ok: false, reason: "X-PAYMENT payload is missing the signed payment object" };
  }
  return { ok: true, scheme, network };
}

export function v1RequirementsForRoute({ path, payTo, publicBaseUrl, description }) {
  const route = paidRouteByPath(path);
  if (!route) return null;
  return {
    scheme: "exact",
    network: BASE_MAINNET_V1,
    maxAmountRequired: String(route.atomic),
    amount: String(route.atomic),
    resource: `${String(publicBaseUrl || "").replace(/\/$/, "")}${path}`,
    description: description || route.description,
    mimeType: "application/json",
    payTo,
    maxTimeoutSeconds: 300,
    asset: USDC_BASE,
    extra: { ...USDC_EXTRA },
  };
}

export function facilitatorErrorStatus(err) {
  const status = Number(err?.status || err?.statusCode || err?.response?.status);
  return Number.isFinite(status) ? status : null;
}

export function isFacilitatorUnavailable(err) {
  if (!err) return false;
  const status = facilitatorErrorStatus(err);
  if (status === 429 || (status != null && status >= 500)) return true;
  const text = String(err?.message || err || "").toLowerCase();
  return (
    err?.name === "TimeoutError" ||
    err?.name === "AbortError" ||
    err?.name === "FacilitatorTimeoutError" ||
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("fetch failed") ||
    text.includes("network") ||
    text.includes("econnrefused") ||
    text.includes("econnreset") ||
    text.includes("enotfound") ||
    text.includes("unavailable") ||
    text.includes("503") ||
    text.includes("502") ||
    text.includes("504")
  );
}

export function isV1RejectedByFacilitator(err, result) {
  if (result && result.isValid === false) return true;
  if (result && result.success === false) return true;
  const status = facilitatorErrorStatus(err);
  if (status != null && status >= 400 && status < 500) return true;
  const text = String(err?.message || err || "").toLowerCase();
  return (
    text.includes("unsupported") ||
    text.includes("x402version") ||
    text.includes("v1") ||
    text.includes("no facilitator supports")
  );
}

async function invokeFacilitator(client, method, payload, requirements) {
  if (!client || typeof client[method] !== "function") {
    throw new Error(`Facilitator client is missing ${method}()`);
  }
  return client[method](payload, requirements);
}

export async function verifyPaymentWithFallback({
  clients,
  payload,
  requirements,
  allowV1RejectFallback = false,
}) {
  const list = Array.isArray(clients) ? clients.filter(Boolean) : [];
  if (!list.length) throw new Error("No facilitator clients configured");
  let lastError = null;
  for (let i = 0; i < list.length; i += 1) {
    const client = list[i];
    const isLast = i === list.length - 1;
    try {
      const verifyResult = await invokeFacilitator(client, "verify", payload, requirements);
      if (verifyResult?.isValid === false) {
        if (!isLast && allowV1RejectFallback) {
          lastError = new Error(verifyResult.invalidReason || "Facilitator rejected the payment");
          continue;
        }
        return { ok: false, stage: "verify", verifyResult, facilitatorIndex: i };
      }
      return { ok: true, verifyResult, facilitatorIndex: i };
    } catch (err) {
      lastError = err;
      const canFallback =
        !isLast &&
        (isFacilitatorUnavailable(err) || (allowV1RejectFallback && isV1RejectedByFacilitator(err)));
      if (!canFallback) throw err;
    }
  }
  throw lastError || new Error("All facilitators failed");
}

export async function verifyAndSettleWithFallback({
  clients,
  payload,
  requirements,
  allowV1RejectFallback = false,
}) {
  const list = Array.isArray(clients) ? clients.filter(Boolean) : [];
  if (!list.length) throw new Error("No facilitator clients configured");

  let lastError = null;
  for (let i = 0; i < list.length; i += 1) {
    const client = list[i];
    const isLast = i === list.length - 1;
    try {
      const verifyResult = await invokeFacilitator(client, "verify", payload, requirements);
      if (verifyResult?.isValid === false) {
        if (!isLast && (allowV1RejectFallback || false)) {
          lastError = new Error(verifyResult.invalidReason || "Facilitator rejected the payment");
          continue;
        }
        return { ok: false, stage: "verify", verifyResult, facilitatorIndex: i };
      }
      const settleResult = await invokeFacilitator(client, "settle", payload, requirements);
      if (settleResult?.success !== true && settleResult?.success !== false && !settleResult?.transaction) {
        return { ok: false, stage: "settle", verifyResult, settleResult, facilitatorIndex: i };
      }
      if (settleResult?.success === false) {
        if (!isLast && allowV1RejectFallback) {
          lastError = new Error(settleResult.errorReason || "Facilitator settlement failed");
          continue;
        }
        return { ok: false, stage: "settle", verifyResult, settleResult, facilitatorIndex: i };
      }
      return { ok: true, verifyResult, settleResult, facilitatorIndex: i };
    } catch (err) {
      lastError = err;
      const canFallback =
        !isLast &&
        (isFacilitatorUnavailable(err) || (allowV1RejectFallback && isV1RejectedByFacilitator(err)));
      if (!canFallback) throw err;
    }
  }
  throw lastError || new Error("All facilitators failed");
}

export function createFallbackFacilitator(clients) {
  const list = Array.isArray(clients) ? clients.filter(Boolean) : [clients].filter(Boolean);
  if (list.length === 1) return list[0];

  return {
    async getSupported() {
      const kinds = [];
      const extensions = new Set();
      const signers = {};
      let lastError = null;
      for (const client of list) {
        try {
          const supported = await client.getSupported();
          for (const kind of supported?.kinds || []) kinds.push(kind);
          for (const extension of supported?.extensions || []) extensions.add(extension);
          Object.assign(signers, supported?.signers || {});
        } catch (err) {
          lastError = err;
        }
      }
      if (!kinds.length) {
        throw lastError || new Error("No facilitator supported kinds available");
      }
      return { kinds, extensions: [...extensions], signers };
    },
    async verify(payload, requirements) {
      let lastError = null;
      for (let i = 0; i < list.length; i += 1) {
        const client = list[i];
        const isLast = i === list.length - 1;
        try {
          return await client.verify(payload, requirements);
        } catch (err) {
          lastError = err;
          if (isLast || !isFacilitatorUnavailable(err)) throw err;
        }
      }
      throw lastError || new Error("Facilitator verify failed");
    },
    async settle(payload, requirements) {
      let lastError = null;
      for (let i = 0; i < list.length; i += 1) {
        const client = list[i];
        const isLast = i === list.length - 1;
        try {
          return await client.settle(payload, requirements);
        } catch (err) {
          lastError = err;
          if (isLast || !isFacilitatorUnavailable(err)) throw err;
        }
      }
      throw lastError || new Error("Facilitator settle failed");
    },
  };
}

export function paymentExplanation({ req, path, trialExhausted = false, resetUtc = null } = {}) {
  const route = paidRouteByPath(path);
  const price = route?.price || "the advertised USDC amount";
  const atomic = route?.atomic ? `${route.atomic} atomic USDC` : "atomic USDC";
  const headers = "PAYMENT-SIGNATURE (x402 v2) or X-PAYMENT (x402 v1)";
  if (trialExhausted) {
    const reset = resetUtc ? ` Quota resets at ${resetUtc}.` : " Quota resets at the next UTC midnight.";
    return `The 3 free GET /pre-trade?trial=true calls for this IP are exhausted.${reset} Pay ${price} (${atomic}) on Base (eip155:8453) with ${headers}, or retry ?trial=true after the UTC reset.`;
  }
  const trialHint =
    path === "/pre-trade"
      ? " GET /pre-trade also accepts ?trial=true for 3 free calls per IP per UTC day."
      : "";
  return `Pay ${price} (${atomic}) on Base (eip155:8453) with ${headers}.${trialHint}`;
}

export function enhance402Body(req, body) {
  let parsed = body;
  let asString = false;
  if (typeof body === "string") {
    try {
      parsed = JSON.parse(body);
      asString = true;
    } catch {
      return body;
    }
  }
  if (!parsed || typeof parsed !== "object" || Buffer.isBuffer(parsed) || Array.isArray(parsed)) {
    return body;
  }
  if (parsed.message) return asString ? JSON.stringify(parsed) : parsed;
  const trialExhausted = parsed.trialExhausted === true;
  const next = {
    ...parsed,
    error: parsed.error || "Payment required",
    message: paymentExplanation({
      req,
      path: req?.path,
      trialExhausted,
      resetUtc: parsed.trial?.resetUtc || null,
    }),
  };
  return asString ? JSON.stringify(next) : next;
}

export function payment402MessageMiddleware() {
  return function payment402Message(req, res, next) {
    if (req.method !== "GET" || !isPaidPath(req.path)) {
      next();
      return;
    }
    const originalSend = res.send.bind(res);
    res.send = function sendWithPaymentMessage(body) {
      if (res.statusCode === 402) {
        return originalSend(enhance402Body(req, body));
      }
      return originalSend(body);
    };
    next();
  };
}

export function createV1PaymentMiddleware({
  getClients,
  payTo,
  publicBaseUrl,
}) {
  return async function v1PaymentMiddleware(req, res, next) {
    if (req.method !== "GET" || !isPaidPath(req.path)) {
      next();
      return;
    }
    if (req.path === "/pre-trade" && wantsTrial(req) && !readXPaymentHeader(req) && !readPaymentSignatureHeader(req)) {
      next();
      return;
    }
    if (readPaymentSignatureHeader(req)) {
      next();
      return;
    }
    const xPayment = readXPaymentHeader(req);
    if (!xPayment) {
      next();
      return;
    }

    const decoded = decodePaymentHeader(xPayment);
    const valid = validateV1PaymentPayload(decoded);
    if (!valid.ok) {
      next();
      return;
    }

    const requirements = v1RequirementsForRoute({
      path: req.path,
      payTo,
      publicBaseUrl,
    });
    if (!requirements) {
      next();
      return;
    }

    const payload = {
      ...decoded,
      x402Version: 1,
      scheme: "exact",
      network: valid.network,
    };

    try {
      const clients = typeof getClients === "function" ? await getClients() : getClients;
      if (req.path === "/pre-trade/batch") {
        const verified = await verifyPaymentWithFallback({
          clients,
          payload,
          requirements,
          allowV1RejectFallback: true,
        });
        if (!verified.ok) {
          res.status(402).json({
            error: "Payment required",
            message: verified.verifyResult?.invalidReason || "Payment verification failed",
          });
          return;
        }
        req.x402V1Verified = { payload, requirements };
        next();
        return;
      }
      const result = await verifyAndSettleWithFallback({
        clients,
        payload,
        requirements,
        allowV1RejectFallback: true,
      });
      if (!result.ok || result.settleResult?.success === false) {
        const reason =
          result.verifyResult?.invalidReason ||
          result.settleResult?.errorReason ||
          "Payment settlement failed";
        res.status(402).json({ error: "Payment required", message: reason });
        return;
      }
      if (result.settleResult?.success !== true && !result.settleResult?.transaction) {
        res.status(402).json({
          error: "Payment required",
          message: "Payment settlement did not succeed. No paid data was returned.",
        });
        return;
      }
      const settleHeader = encodePaymentHeader({
        success: true,
        payer: result.settleResult?.payer || result.verifyResult?.payer || null,
        transaction: result.settleResult?.transaction || "",
        network: result.settleResult?.network || BASE_MAINNET_V1,
      });
      res.setHeader("X-PAYMENT-RESPONSE", settleHeader);
      req.x402V1Settled = true;
      next();
    } catch (err) {
      res.status(402).json({
        error: "Payment required",
        message: `X-PAYMENT settlement failed: ${String(err?.message || err)}`,
      });
    }
  };
}
