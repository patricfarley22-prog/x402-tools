// Public Bazaar discovery lookup. Uses native fetch only.

export const CDP_BAZAAR_MERCHANT_URL = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/merchant";
export const PAYAI_DISCOVERY_URL = "https://facilitator.payai.network/discovery/resources";

export function cdpMerchantDiscoveryUrl(payTo, baseUrl = CDP_BAZAAR_MERCHANT_URL) {
  const url = new URL(baseUrl);
  url.searchParams.set("payTo", String(payTo || ""));
  url.searchParams.set("limit", "100");
  return url.toString();
}

export function payaiDiscoveryUrl(payTo, baseUrl = PAYAI_DISCOVERY_URL) {
  const url = new URL(baseUrl);
  url.searchParams.set("payTo", String(payTo || ""));
  url.searchParams.set("limit", "20");
  return url.toString();
}

export async function fetchJsonNative(url, { timeoutMs = 8000, fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        "user-agent": "x402-tools/1.14.0",
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return await res.json();
  } catch (err) {
    if (controller.signal.aborted) {
      const timeoutErr = new Error(`Upstream timed out after ${timeoutMs}ms`);
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function resourceUrls(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((item) => (typeof item === "string" ? item : item?.resource))
    .filter(Boolean);
}

export function summarizeCdpMerchant(data, payTo, discoveryUrl) {
  const resources = resourceUrls(data?.resources);
  return {
    catalog: "Coinbase CDP Bazaar",
    discovery: discoveryUrl,
    payTo,
    listed: Number(data?.pagination?.total ?? resources.length) || 0,
    resources,
  };
}

export function summarizePayaiDiscovery(data, payTo, discoveryUrl) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const resources = resourceUrls(items);
  return {
    catalog: "PayAI Bazaar",
    discovery: discoveryUrl,
    payTo,
    listed: Number(data?.pagination?.total ?? resources.length) || 0,
    resources,
  };
}

export async function loadBazaarStatus(payTo, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const cdpBase = String(options.cdpMerchantUrl || process.env.CDP_BAZAAR_MERCHANT_URL || CDP_BAZAAR_MERCHANT_URL).trim();
  const payaiBase = String(options.payaiDiscoveryUrl || process.env.PAYAI_DISCOVERY_URL || PAYAI_DISCOVERY_URL).trim();
  const cdpUrl = cdpMerchantDiscoveryUrl(payTo, cdpBase);
  const payaiUrl = payaiDiscoveryUrl(payTo, payaiBase);

  const cdp = summarizeCdpMerchant(await fetchJsonNative(cdpUrl, { timeoutMs, fetchImpl }), payTo, cdpBase);

  let payai = null;
  try {
    payai = summarizePayaiDiscovery(await fetchJsonNative(payaiUrl, { timeoutMs, fetchImpl }), payTo, payaiBase);
  } catch (err) {
    payai = {
      catalog: "PayAI Bazaar",
      discovery: payaiBase,
      payTo,
      listed: 0,
      resources: [],
      error: String(err.message || err),
    };
  }

  return {
    catalog: cdp.catalog,
    discovery: cdp.discovery,
    facilitator: cdp.discovery,
    payTo,
    listed: cdp.listed,
    resources: cdp.resources,
    catalogs: { cdp, payai },
  };
}
