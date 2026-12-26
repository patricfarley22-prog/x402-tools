// Facilitator selection for Base mainnet exact payments.
// CDP credentials are read only from environment variables. Values are never logged.

import { HTTPFacilitatorClient } from "@x402/core/server";

export const PAYAI_FACILITATOR_URL = "https://facilitator.payai.network";
export const CDP_FACILITATOR_URL = "https://api.cdp.coinbase.com/platform/v2/x402";
export const BASE_MAINNET = "eip155:8453";

export function readCdpCredentials(env = process.env) {
  const apiKeyId = String(env?.CDP_API_KEY_ID ?? "").trim();
  const apiKeySecret = String(env?.CDP_API_KEY_SECRET ?? "").trim();
  return { apiKeyId, apiKeySecret };
}

export function cdpCredentialsConfigured(env = process.env) {
  const { apiKeyId, apiKeySecret } = readCdpCredentials(env);
  return Boolean(apiKeyId && apiKeySecret);
}

export function resolvePayaiFacilitatorUrl(env = process.env) {
  const override = String(env?.PAYAI_FACILITATOR_URL || env?.X402_PAYAI_FACILITATOR_URL || "").trim();
  return override || PAYAI_FACILITATOR_URL;
}

export function resolveCdpFacilitatorUrl(env = process.env) {
  return String(env?.CDP_FACILITATOR_URL || env?.X402_CDP_FACILITATOR_URL || "").trim();
}

export function facilitatorStatus(env = process.env) {
  const cdpConfigured = cdpCredentialsConfigured(env);
  return {
    cdpConfigured,
    primary: cdpConfigured ? "cdp" : "payai",
    fallback: cdpConfigured ? "payai" : null,
    facilitators: cdpConfigured ? ["cdp", "payai"] : ["payai"],
    network: BASE_MAINNET,
    scheme: "exact",
  };
}

async function createDefaultCdpFacilitator(env = process.env) {
  const override = resolveCdpFacilitatorUrl(env);
  if (override) {
    return new HTTPFacilitatorClient({ url: override });
  }
  const { createCdpFacilitatorClient } = await import("@coinbase/cdp-sdk/x402");
  // createCdpFacilitatorClient() reads CDP_API_KEY_ID and CDP_API_KEY_SECRET from process.env.
  return createCdpFacilitatorClient();
}

function createDefaultPayaiFacilitator(env = process.env) {
  return new HTTPFacilitatorClient({ url: resolvePayaiFacilitatorUrl(env) });
}

/**
 * Returns facilitator clients in settlement order.
 * Both CDP env vars non-empty: [cdpFacilitator, payaiFacilitator]
 * Either missing or empty: [payaiFacilitator]
 */
export async function buildFacilitatorClients({
  env = process.env,
  createCdpFacilitator,
  createPayaiFacilitator,
} = {}) {
  const payai = createPayaiFacilitator
    ? await createPayaiFacilitator()
    : createDefaultPayaiFacilitator(env);

  if (!cdpCredentialsConfigured(env)) {
    return [payai];
  }

  const cdp = createCdpFacilitator
    ? await createCdpFacilitator()
    : await createDefaultCdpFacilitator(env);
  return [cdp, payai];
}
