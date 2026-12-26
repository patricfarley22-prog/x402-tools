import {
  NETWORK,
  TOOLS,
  TOOLS_BY_NAME,
  buildToolUrl,
  buyerPrivateKey,
  resolveBaseUrl,
  validateToolArgs,
} from "./catalog.mjs";

const KEY_RE = /^0x[0-9a-fA-F]{64}$/;
const REQUEST_TIMEOUT_MS = 20_000;

let paidFetchPromise = null;
let paidFetchKey = "";

export function decodePaymentRequired(header) {
  if (!header) return null;
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    try {
      return JSON.parse(header);
    } catch {
      return { raw: header };
    }
  }
}

function jsonResult(payload, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

function availableToolsPricing() {
  return TOOLS.map(({ name, path, price, paid }) => ({
    name,
    path,
    price: paid ? `${price} USDC` : "$0.00 FREE",
    paid,
  }));
}

async function readBody(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function paymentSetupMessage({ tool, url, paymentRequired, reason }) {
  return {
    ok: false,
    status: "payment_required",
    tool: tool.name,
    endpoint: url,
    method: "GET",
    price: tool.price,
    atomicUsdc: tool.atomic,
    network: NETWORK,
    paymentRequired: paymentRequired || null,
    reason:
      reason ||
      "This endpoint is paid. No buyer private key is configured, so the MCP server did not attempt payment.",
    howToPay: {
      env: ["X402_BUYER_PRIVATE_KEY", "BUYER_PRIVATE_KEY"],
      note: "Set X402_BUYER_PRIVATE_KEY (or BUYER_PRIVATE_KEY) to a Base wallet private key that holds native USDC. The MCP server then pays the x402 v2 402 challenge automatically and returns the JSON result. Never commit or paste the key into chat.",
      example:
        "X402_BUYER_PRIVATE_KEY=0x... npx -y x402-tools",
    },
  };
}

async function getPaidFetch(env = process.env) {
  const key = buyerPrivateKey(env);
  if (!paidFetchPromise || paidFetchKey !== key) {
    paidFetchKey = key;
    paidFetchPromise = (async () => {
      const { wrapFetchWithPaymentFromConfig } = await import("@x402/fetch");
      const { ExactEvmScheme } = await import("@x402/evm/exact/client");
      const { privateKeyToAccount } = await import("viem/accounts");
      const account = privateKeyToAccount(key);
      return wrapFetchWithPaymentFromConfig(fetch, {
        schemes: [{ network: NETWORK, client: new ExactEvmScheme(account) }],
      });
    })().catch((err) => {
      paidFetchPromise = null;
      paidFetchKey = "";
      throw err;
    });
  }
  return paidFetchPromise;
}

function paymentHeadersFromEnv(env = process.env) {
  const headers = {};
  const paymentSignature =
    env.X402_PAYMENT_SIGNATURE || env.PAYMENT_SIGNATURE || env.PAYMENT_SIGNATURE_HEADER || "";
  const xPayment = env.X402_X_PAYMENT || env.X_PAYMENT || env.X_PAYMENT_HEADER || "";
  if (String(paymentSignature).trim()) headers["PAYMENT-SIGNATURE"] = String(paymentSignature).trim();
  if (String(xPayment).trim()) headers["X-PAYMENT"] = String(xPayment).trim();
  return headers;
}

async function fetchJson(url, { paid = false, env = process.env } = {}) {
  const forwarded = paymentHeadersFromEnv(env);
  const fetchImpl = paid && !forwarded["PAYMENT-SIGNATURE"] && !forwarded["X-PAYMENT"] ? await getPaidFetch(env) : fetch;
  const res = await fetchImpl(url, {
    method: "GET",
    headers: { accept: "application/json", ...forwarded },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await readBody(res);
  return { res, body };
}

export async function callTool(name, args = {}, env = process.env) {
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) {
    return jsonResult({ ok: false, error: `Unknown tool: ${name}` }, true);
  }

  const invalid = validateToolArgs(tool, args);
  if (invalid) {
    return jsonResult({ ok: false, error: invalid, tool: tool.name }, true);
  }

  const baseUrl = resolveBaseUrl(env);
  const url = buildToolUrl(tool, args, baseUrl);

  try {
    if (!tool.paid) {
      const { res, body } = await fetchJson(url, { env });
      if (!res.ok) {
        return jsonResult(
          { ok: false, tool: tool.name, endpoint: url, status: res.status, body },
          true
        );
      }
      return jsonResult({
        ok: true,
        tool: tool.name,
        endpoint: url,
        price: "$0.00 FREE",
        walletRequired: false,
        result: body,
        availableTools: availableToolsPricing(),
      });
    }

    const key = buyerPrivateKey(env);
    const forwardedPayment = paymentHeadersFromEnv(env);
    if (!key && !forwardedPayment["PAYMENT-SIGNATURE"] && !forwardedPayment["X-PAYMENT"]) {
      const { res, body } = await fetchJson(url, { env });
      const paymentRequired = decodePaymentRequired(res.headers.get("payment-required"));
      return jsonResult(
        paymentSetupMessage({
          tool,
          url,
          paymentRequired: paymentRequired || body,
        })
      );
    }

    if (!key && (forwardedPayment["PAYMENT-SIGNATURE"] || forwardedPayment["X-PAYMENT"])) {
      const { res, body } = await fetchJson(url, { paid: true, env });
      if (res.status === 402) {
        return jsonResult(
          paymentSetupMessage({
            tool,
            url,
            paymentRequired: decodePaymentRequired(res.headers.get("payment-required")) || body,
            reason:
              "The paid request still returned HTTP 402 after forwarding PAYMENT-SIGNATURE or X-PAYMENT. Check the payment payload and retry.",
          }),
          true
        );
      }
      if (!res.ok) {
        return jsonResult(
          { ok: false, tool: tool.name, endpoint: url, status: res.status, body },
          true
        );
      }
      return jsonResult({
        ok: true,
        paid: true,
        tool: tool.name,
        endpoint: url,
        price: tool.price,
        result: body,
      });
    }

    if (!KEY_RE.test(key)) {
      return jsonResult(
        paymentSetupMessage({
          tool,
          url,
          paymentRequired: null,
          reason:
            "X402_BUYER_PRIVATE_KEY / BUYER_PRIVATE_KEY is set but is not a 0x-prefixed 32-byte hex private key. Paid calls were not attempted.",
        })
      );
    }

    const { res, body } = await fetchJson(url, { paid: true, env });
    if (res.status === 402) {
      return jsonResult(
        paymentSetupMessage({
          tool,
          url,
          paymentRequired: decodePaymentRequired(res.headers.get("payment-required")) || body,
          reason:
            "The paid request still returned HTTP 402 after attempting x402 payment. Check that the wallet holds native USDC on Base and retry.",
        }),
        true
      );
    }
    if (!res.ok) {
      return jsonResult(
        { ok: false, tool: tool.name, endpoint: url, status: res.status, body },
        true
      );
    }
    return jsonResult({
      ok: true,
      paid: true,
      tool: tool.name,
      endpoint: url,
      price: tool.price,
      result: body,
    });
  } catch (err) {
    return jsonResult(
      {
        ok: false,
        tool: tool.name,
        endpoint: url,
        error: String(err && err.message ? err.message : err),
      },
      true
    );
  }
}
