#!/usr/bin/env node
// Pay each live x402-tools route once so PayAI Bazaar can index the discovery metadata.
// Never commit BUYER_PRIVATE_KEY. Use a small Base wallet that only holds indexing USDC.

const DEFAULT_BASE_URL = "https://x402-tools.onrender.com";
const WETH_BASE = "0x4200000000000000000000000000000000000006";
const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";
const KEY_RE = /^0x[0-9a-fA-F]{64}$/;

function printUsage(reason) {
  if (reason) console.error(reason + "\n");
  console.error(`Index x402-tools on the PayAI Bazaar with one paid call per route.

Usage:
  BUYER_PRIVATE_KEY=0x... node scripts/index-bazaar.mjs
  BUYER_PRIVATE_KEY=0x... node scripts/index-bazaar.mjs --base-url https://x402-tools.onrender.com

What you need:
  - Node 18+
  - A Base mainnet wallet private key in BUYER_PRIVATE_KEY (never commit this)
  - At least ~$0.30 USDC on that wallet
    (the 15 routes cost $0.259 USDC total: 0.01+0.02+0.002+0.02+0.002+0.01+0.01+0.02+0.02+0.03+0.03+0.02+0.05+0.01+0.005)
  - Payments settle back to payTo ${PAY_TO}

The script pays:
  GET /report
  GET /safety?chain=base&address=${WETH_BASE}
  GET /price?chain=base&address=${WETH_BASE}
  GET /wallet?chain=base&address=${PAY_TO}
  GET /gas?chain=base
  GET /dex?address=${WETH_BASE}&chain=base
  GET /dex/trending?chain=all&limit=10
  GET /dex/liquidity?token=${WETH_BASE}&chain=base&tradeSizeUsd=1000
  GET /dex/new-pairs?chain=all&minLiquidityUsd=5000&limit=10
  GET /bundle?address=${WETH_BASE}&chain=base
  GET /audit?token=${WETH_BASE}&chain=base
  GET /launches?chain=all&minLiquidity=10000
  GET /deep-audit?token=${WETH_BASE}&chain=base
  GET /pre-trade?chain=base&address=${WETH_BASE}
  GET /tx?chain=base&hash=0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d
`);
}

function parseArgs(argv) {
  let baseUrl = DEFAULT_BASE_URL;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    }
    if (arg === "--base-url") {
      baseUrl = argv[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith("--base-url=")) {
      baseUrl = arg.slice("--base-url=".length);
      continue;
    }
    printUsage(`Unknown argument: ${arg}`);
    process.exit(1);
  }
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    printUsage("--base-url must be an http(s) URL.");
    process.exit(1);
  }
  return { baseUrl: baseUrl.replace(/\/$/, "") };
}

function paidRoutes(baseUrl) {
  return [
    { name: "/report", url: `${baseUrl}/report` },
    { name: "/safety", url: `${baseUrl}/safety?chain=base&address=${WETH_BASE}` },
    { name: "/price", url: `${baseUrl}/price?chain=base&address=${WETH_BASE}` },
    { name: "/wallet", url: `${baseUrl}/wallet?chain=base&address=${PAY_TO}` },
    { name: "/gas", url: `${baseUrl}/gas?chain=base` },
    { name: "/dex", url: `${baseUrl}/dex?address=${WETH_BASE}&chain=base` },
    { name: "/dex/trending", url: `${baseUrl}/dex/trending?chain=all&limit=10` },
    { name: "/dex/liquidity", url: `${baseUrl}/dex/liquidity?token=${WETH_BASE}&chain=base&tradeSizeUsd=1000` },
    { name: "/dex/new-pairs", url: `${baseUrl}/dex/new-pairs?chain=all&minLiquidityUsd=5000&limit=10` },
    { name: "/bundle", url: `${baseUrl}/bundle?address=${WETH_BASE}&chain=base` },
    { name: "/audit", url: `${baseUrl}/audit?token=${WETH_BASE}&chain=base` },
    { name: "/launches", url: `${baseUrl}/launches?chain=all&minLiquidity=10000` },
    { name: "/deep-audit", url: `${baseUrl}/deep-audit?token=${WETH_BASE}&chain=base` },
    { name: "/pre-trade", url: `${baseUrl}/pre-trade?chain=base&address=${WETH_BASE}` },
    { name: "/pre-trade/batch", url: `${baseUrl}/pre-trade/batch?chain=base&addresses=${WETH_BASE},0x833589fcd6edb6e08f4c7c32d4f71b54bda02913` },
    { name: "/watch", url: `${baseUrl}/watch?chain=base&addresses=${WETH_BASE}` },
    { name: "/approval-check", url: `${baseUrl}/approval-check?chain=base&token=${WETH_BASE}&spender=0x2626664c2603336e57b271c5c0b26f421741e481&amount=unlimited` },
    { name: "/tx", url: `${baseUrl}/tx?chain=base&hash=0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d` },
  ];
}

const { baseUrl } = parseArgs(process.argv.slice(2));
const privateKey = process.env.BUYER_PRIVATE_KEY;

if (!privateKey) {
  printUsage("BUYER_PRIVATE_KEY is missing.");
  process.exit(1);
}
if (!KEY_RE.test(privateKey)) {
  printUsage("BUYER_PRIVATE_KEY must be 0x followed by 64 hex characters.");
  process.exit(1);
}

const major = Number(process.versions.node.split(".")[0]);
if (major < 18) {
  console.error(`Node ${process.versions.node} is too old. Install Node 18 or newer.`);
  process.exit(1);
}

let wrapFetchWithPaymentFromConfig;
let decodePaymentResponseHeader;
let ExactEvmScheme;
let privateKeyToAccount;
try {
  ({ wrapFetchWithPaymentFromConfig, decodePaymentResponseHeader } = await import("@x402/fetch"));
  ({ ExactEvmScheme } = await import("@x402/evm/exact/client"));
  ({ privateKeyToAccount } = await import("viem/accounts"));
} catch (err) {
  console.error("Could not load x402 client packages. Run npm install in the repo root, then retry.");
  console.error(String(err && err.message ? err.message : err));
  process.exit(1);
}

const account = privateKeyToAccount(privateKey);
const fetchWithPayment = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(account) }],
});

console.log(`Indexing ${baseUrl} as ${account.address} on Base mainnet (eip155:8453)`);
console.log("Each route is paid once. Do not paste this wallet key into chat, git, or the server.\n");

let failed = 0;
for (const route of paidRoutes(baseUrl)) {
  process.stdout.write(`${route.name} ... `);
  try {
    const res = await fetchWithPayment(route.url, { method: "GET", headers: { accept: "application/json" } });
    const receiptHeader = res.headers.get("PAYMENT-RESPONSE") || res.headers.get("payment-response");
    let receiptNote = "";
    if (receiptHeader) {
      try {
        const receipt = decodePaymentResponseHeader(receiptHeader);
        receiptNote = receipt?.transaction ? ` tx=${receipt.transaction}` : " paid";
      } catch {
        receiptNote = " paid";
      }
    }
    const ok = res.status >= 200 && res.status < 300;
    if (!ok) failed += 1;
    console.log(`HTTP ${res.status} ${ok ? "SUCCESS" : "FAILED"}${receiptNote}`);
    if (!ok) {
      const text = await res.text();
      console.log(`  ${text.slice(0, 300)}`);
    }
  } catch (err) {
    failed += 1;
    console.log(`ERROR ${err && err.message ? err.message : err}`);
  }
}

if (failed) {
  console.error(`\n${failed} route(s) failed. Fix the wallet balance or --base-url, then run again.`);
  process.exit(1);
}

console.log("\nAll 19 paid routes succeeded. PayAI Bazaar indexes discovery metadata from these payments.");
console.log(`Check: https://facilitator.payai.network/discovery/resources?payTo=${PAY_TO}`);
