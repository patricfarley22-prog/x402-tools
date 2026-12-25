#!/usr/bin/env node
// One-command demo: free /preview + discover all 13 paid endpoints.
// Optional paid call when BUYER_PRIVATE_KEY or X402_BUYER_PRIVATE_KEY is set.

const BASE = String(process.env.X402_BASE_URL || "https://x402-tools.onrender.com").replace(/\/$/, "");
const KEY = String(process.env.X402_BUYER_PRIVATE_KEY || process.env.BUYER_PRIVATE_KEY || "").trim();
const KEY_RE = /^0x[0-9a-fA-F]{64}$/;

async function getJson(path) {
  const res = await fetch(`${BASE}${path}`, { headers: { accept: "application/json" } });
  const text = await res.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep raw text
  }
  return { res, body };
}

console.log(`x402-tools quickstart → ${BASE}\n`);

const preview = await getJson("/preview");
if (!preview.res.ok) {
  console.error("Free /preview failed:", preview.res.status, preview.body);
  process.exit(1);
}
console.log("1) Free GET /preview (no wallet required)");
console.log(JSON.stringify(preview.body, null, 2));

const discovery = await getJson("/.well-known/x402");
if (!discovery.res.ok) {
  console.error("Discovery failed:", discovery.res.status, discovery.body);
  process.exit(1);
}
const resources = Array.isArray(discovery.body?.resources) ? discovery.body.resources : [];
console.log(`\n2) Discovered ${resources.length} paid endpoints from GET /.well-known/x402`);
for (const resource of resources) {
  console.log(`   ${resource.price.padEnd(6)}  GET ${resource.path}  ${resource.description}`);
}

if (!KEY) {
  const unpaid = await fetch(`${BASE}/price?symbol=ETH`);
  console.log(`\n3) Paid GET /price?symbol=ETH without a key → HTTP ${unpaid.status}`);
  console.log("   Set BUYER_PRIVATE_KEY or X402_BUYER_PRIVATE_KEY to auto-pay Base USDC and fetch the JSON.");
  console.log("   MCP one-liner: npx -y github:patricfarley22-prog/x402-tools");
  process.exit(0);
}

if (!KEY_RE.test(KEY)) {
  console.error("\nBuyer private key must be 0x followed by 64 hex characters.");
  process.exit(1);
}

const { wrapFetchWithPaymentFromConfig } = await import("@x402/fetch");
const { ExactEvmScheme } = await import("@x402/evm/exact/client");
const { privateKeyToAccount } = await import("viem/accounts");
const account = privateKeyToAccount(KEY);
const fetchWithPayment = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(account) }],
});

console.log(`\n3) Paying GET /price?symbol=ETH as ${account.address}`);
const paid = await fetchWithPayment(`${BASE}/price?symbol=ETH`, {
  headers: { accept: "application/json" },
});
const paidBody = await paid.json();
console.log(`   HTTP ${paid.status}`);
console.log(JSON.stringify(paidBody, null, 2));
if (!paid.ok) process.exit(1);
