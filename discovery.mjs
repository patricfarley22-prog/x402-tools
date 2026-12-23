const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

export const PAID_ROUTES = [
  { path: "/report", price: "$0.01", atomic: "10000", summary: "Launchpad fee leaderboard" },
  { path: "/safety", price: "$0.02", atomic: "20000", summary: "Coin safety check" },
  { path: "/price", price: "$0.01", atomic: "10000", summary: "Token price lookup" },
  { path: "/wallet", price: "$0.02", atomic: "20000", summary: "Wallet security screen" },
  { path: "/gas", price: "$0.01", atomic: "10000", summary: "EVM gas snapshot" },
  { path: "/dex", price: "$0.01", atomic: "10000", summary: "DexScreener pool snapshot" },
  { path: "/dex/trending", price: "$0.01", atomic: "10000", summary: "Top surging DEX pairs" },
  { path: "/dex/liquidity", price: "$0.02", atomic: "20000", summary: "Aggregated token liquidity depth" },
  { path: "/dex/new-pairs", price: "$0.02", atomic: "20000", summary: "Freshly created DEX pools" },
  { path: "/bundle", price: "$0.03", atomic: "30000", summary: "Pre-trade pack" },
  { path: "/audit", price: "$0.03", atomic: "30000", summary: "Solana + Base token safety audit" },
  { path: "/launches", price: "$0.02", atomic: "20000", summary: "Fresh Base and Solana launches" },
  { path: "/deep-audit", price: "$0.05", atomic: "50000", summary: "Composite token safety, DEX, price, and launch audit" },
];

function paymentRequiredResponse() {
  return {
    description: "Payment required. Read the payment-required header, pay native USDC on Base with x402 v2 exact scheme, then retry the same GET with the payment header.",
    headers: {
      "payment-required": {
        description: "Base64-encoded x402 v2 PaymentRequired payload with accepts[], resource URL, and extensions.bazaar metadata.",
        schema: { type: "string" },
      },
    },
    content: {
      "application/json": {
        schema: {
          type: "object",
          properties: {
            error: { type: "string" },
          },
        },
      },
    },
  };
}

function paidGet({ summary, description, price, atomic, parameters = [], example }) {
  return {
    get: {
      summary,
      description: `${description} Price: ${price} (${atomic} atomic USDC on Base). Unpaid calls return HTTP 402.`,
      tags: ["paid"],
      parameters,
      "x-payment-info": {
        protocol: "x402",
        version: 2,
        scheme: "exact",
        price,
        amount: atomic,
        network: "eip155:8453",
        asset: USDC_BASE,
      },
      responses: {
        200: {
          description: "Paid JSON payload",
          content: { "application/json": { schema: { type: "object" }, example } },
        },
        402: paymentRequiredResponse(),
      },
    },
  };
}

function q(name, description, extra = {}) {
  return { name, in: "query", required: Boolean(extra.required), description, schema: extra.schema || { type: "string" } };
}

function freeGet({ summary, description, parameters, responses }) {
  const get = {
    summary,
    tags: ["free"],
    security: [],
    responses,
  };
  if (description) get.description = description;
  if (parameters) get.parameters = parameters;
  return { get };
}

export function openApiSpec({ publicBaseUrl, payTo, network, facilitatorUrl }) {
  return {
    openapi: "3.1.0",
    info: {
      title: "Patric's x402 Tools",
      version: "1.1.0",
      description:
        "Pay-per-call crypto APIs for AI agents. Paid GET routes return HTTP 402 until the caller pays native USDC on Base mainnet via x402 v2 and the PayAI facilitator. Free public upstream APIs only.",
      contact: {
        name: "Patric's x402 Tools",
        email: "patric-farley22-enf7tt@mail.grokbot.com",
        url: "https://x402-tools.onrender.com",
      },
    },
    servers: [{ url: publicBaseUrl }],
    tags: [
      { name: "free", description: "Unpaid discovery and preview routes" },
      { name: "paid", description: "x402-gated routes. HTTP 402 until paid." },
    ],
    paths: {
      "/": freeGet({
        summary: "Storefront or JSON catalog",
        parameters: [q("format", "Set to json for the machine catalog")],
        responses: {
          200: { description: "HTML dashboard or JSON catalog" },
        },
      }),
      "/preview": freeGet({
        summary: "Free top-3 launchpad preview",
        responses: { 200: { description: "Top 3 launchpads by 7-day fees" } },
      }),
      "/check": freeGet({
        summary: "Paywall self-test",
        responses: { 200: { description: "Reports whether each paid route returns 402" } },
      }),
      "/llms.txt": freeGet({
        summary: "Agent discovery file",
        responses: { 200: { description: "text/plain discovery document" } },
      }),
      "/openapi.json": freeGet({
        summary: "OpenAPI 3.1 specification",
        responses: { 200: { description: "This document" } },
      }),
      "/.well-known/x402": freeGet({
        summary: "x402 well-known discovery document",
        responses: { 200: { description: "JSON discovery document for all paid routes" } },
      }),
      "/.well-known/x402.json": freeGet({
        summary: "x402 well-known discovery document (.json alias)",
        description: "Same JSON payload and headers as GET /.well-known/x402.",
        responses: { 200: { description: "JSON discovery document for all paid routes" } },
      }),
      "/bazaar-status": freeGet({
        summary: "PayAI Bazaar listing count",
        responses: { 200: { description: "Listing status for this payTo" } },
      }),
      "/stats": freeGet({
        summary: "Unpaid-vs-paid funnel counters",
        description:
          "In-memory since-boot counts for free discovery hits, paid-route 402/200 outcomes, and upstream cache hit/miss counters. No PII, IP addresses, or secrets. Does not affect paywall behavior.",
        responses: { 200: { description: "JSON funnel counters with Cache-Control: no-store" } },
      }),
      "/logo.png": freeGet({
        summary: "Service logo",
        responses: { 200: { description: "512x512 PNG logo" } },
      }),
      "/favicon.ico": freeGet({
        summary: "Favicon",
        responses: { 200: { description: "ICO favicon" } },
      }),
      "/report": paidGet({
        summary: "Launchpad fee leaderboard",
        description: "Top 15 launchpads by 7-day fees from DefiLlama.",
        price: "$0.01",
        atomic: "10000",
        example: { report: "Crypto launchpad fee leaderboard", launchpadsTracked: 15 },
      }),
      "/safety": paidGet({
        summary: "Coin safety check",
        description: "PASS/CAUTION/SKIP screen from GoPlus plus holder and liquidity filters.",
        price: "$0.02",
        atomic: "20000",
        parameters: [
          q("chain", "base|ethereum|bsc|arbitrum|polygon|robinhood", { required: true }),
          q("address", "Token contract address (0x...)", { required: true }),
        ],
        example: { tool: "Coin safety check", verdict: "PASS" },
      }),
      "/price": paidGet({
        summary: "Token price lookup",
        description: "USD price by symbol or chain+address from DefiLlama with DexScreener fallback.",
        price: "$0.01",
        atomic: "10000",
        parameters: [
          q("symbol", "Ticker such as ETH, BTC, SOL"),
          q("chain", "base|ethereum|bsc|arbitrum|polygon|solana"),
          q("address", "Token contract or Solana mint"),
        ],
        example: { tool: "Token price lookup", priceUsd: 1488.23, symbol: "ETH" },
      }),
      "/wallet": paidGet({
        summary: "Wallet security screen",
        description: "CLEAN/CAUTION/FLAGGED screen from GoPlus Address Security.",
        price: "$0.02",
        atomic: "20000",
        parameters: [
          q("chain", "base|ethereum|bsc|arbitrum|polygon", { required: true }),
          q("address", "Wallet address (0x...)", { required: true }),
        ],
        example: { tool: "Wallet security screen", verdict: "CLEAN" },
      }),
      "/gas": paidGet({
        summary: "EVM gas snapshot",
        description: "Gas price in gwei and estimated USD cost of a transfer and a swap.",
        price: "$0.01",
        atomic: "10000",
        parameters: [q("chain", "base|ethereum|bsc|arbitrum|polygon|all (default base)")],
        example: { tool: "Gas fee snapshot", chain: "base", gasPriceGwei: 0.006 },
      }),
      "/dex": paidGet({
        summary: "DexScreener pool snapshot",
        description: "Top pools sorted by liquidity with volume, txns, price, FDV, and market cap.",
        price: "$0.01",
        atomic: "10000",
        parameters: [
          q("address", "Token contract or Solana mint"),
          q("q", "Search query"),
          q("chain", "Optional chain filter"),
        ],
        example: { tool: "DexScreener pool snapshot", poolCount: 10 },
      }),
      "/dex/trending": paidGet({
        summary: "Top surging DEX pairs",
        description:
          "Top surging DEX pairs ranked by volume and activity. Optional chain=base|solana|ethereum|all (default all) and limit (default 10, max 25).",
        price: "$0.01",
        atomic: "10000",
        parameters: [
          q("chain", "base|solana|ethereum|all (default all)"),
          q("limit", "Number of pairs to return, default 10, max 25", { schema: { type: "integer" } }),
        ],
        example: { tool: "DEX trending pairs", chain: "all", count: 10 },
      }),
      "/dex/liquidity": paidGet({
        summary: "Aggregated token liquidity depth",
        description:
          "Aggregated DEX liquidity for a token. Query token=<address> (or address=), optional chain, optional tradeSizeUsd (default 1000). Returns total liquidity, top pools, concentration, buy/sell ratios, and a constant-product slippage heuristic.",
        price: "$0.02",
        atomic: "20000",
        parameters: [
          q("token", "Token contract or Solana mint"),
          q("address", "Alias for token"),
          q("chain", "base|solana|ethereum; omitted to auto-detect"),
          q("tradeSizeUsd", "USD trade size for the slippage heuristic, default 1000", { schema: { type: "number" } }),
        ],
        example: { tool: "DEX liquidity depth", chain: "base", totalLiquidityUsd: 250000 },
      }),
      "/dex/new-pairs": paidGet({
        summary: "Freshly created DEX pools",
        description:
          "Recently created DEX pools. Optional chain=base|solana|ethereum|all (default all), minLiquidityUsd (default 5000), and limit (default 10, max 25). Returns age, liquidity, volume, buy/sell counts, and basic risk flags.",
        price: "$0.02",
        atomic: "20000",
        parameters: [
          q("chain", "base|solana|ethereum|all (default all)"),
          q("minLiquidityUsd", "Minimum USD liquidity, default 5000", { schema: { type: "number" } }),
          q("limit", "Number of pairs to return, default 10, max 25", { schema: { type: "integer" } }),
        ],
        example: { tool: "DEX new pairs", chain: "all", count: 10 },
      }),
      "/bundle": paidGet({
        summary: "Pre-trade pack",
        description: "Price, safety, DEX pools, and gas in one JSON object.",
        price: "$0.03",
        atomic: "30000",
        parameters: [
          q("address", "Token contract or Solana mint", { required: true }),
          q("chain", "Chain name, default base"),
        ],
        example: { tool: "Pre-trade bundle", chain: "base" },
      }),
      "/audit": paidGet({
        summary: "Solana + Base token safety audit",
        description:
          "One-shot rug/safety audit. Query token=<address> and optional chain=base|solana. Auto-detects 0x vs Solana mint. Combines DexScreener with GoPlus (Base) or RugCheck (Solana).",
        price: "$0.03",
        atomic: "30000",
        parameters: [
          q("token", "Base 0x address or Solana mint", { required: true }),
          q("chain", "base or solana; omitted to auto-detect"),
        ],
        example: { tool: "Token safety audit", chain: "base", riskLevel: "LOW" },
      }),
      "/launches": paidGet({
        summary: "Fresh Base and Solana launches",
        description:
          "Pre-screened fresh launches and boosted pairs from DexScreener. Optional chain=base|solana|all and minLiquidity (default 10000).",
        price: "$0.02",
        atomic: "20000",
        parameters: [
          q("chain", "base|solana|all (default all)"),
          q("minLiquidity", "Minimum USD liquidity, default 10000", { schema: { type: "number" } }),
        ],
        example: { tool: "Fresh token launches", chain: "all", count: 10 },
      }),
      "/deep-audit": paidGet({
        summary: "Composite deep token audit",
        description:
          "Parallel safety, DEX pair health, live price, and holder/launch signals. Query token=<address> (address= alias) and optional chain=base|solana|ethereum|bsc|arbitrum|polygon. Auto-detects 0x vs Solana mint. Returns verdict, riskScore, riskFlags, summary, and structured sub-sections. Optional upstream failures degrade that section only.",
        price: "$0.05",
        atomic: "50000",
        parameters: [
          q("token", "Token contract or Solana mint"),
          q("address", "Alias for token"),
          q("chain", "base|solana|ethereum|bsc|arbitrum|polygon; omitted to auto-detect"),
        ],
        example: {
          tool: "Deep token audit",
          chain: "base",
          verdict: "PASS",
          riskScore: 12,
          riskFlags: [],
          degraded: false,
        },
      }),
    },
    components: {
      securitySchemes: {
        x402: {
          type: "apiKey",
          in: "header",
          name: "PAYMENT-SIGNATURE",
          description: "x402 v2 payment header. Obtain payment requirements from the 402 payment-required header.",
        },
      },
    },
    "x-x402": {
      network,
      payTo,
      facilitator: facilitatorUrl,
      asset: USDC_BASE,
      discovery: `${publicBaseUrl}/.well-known/x402`,
      llmsTxt: `${publicBaseUrl}/llms.txt`,
    },
  };
}

export function wellKnownX402({ publicBaseUrl, payTo, network, facilitatorUrl }) {
  return {
    x402Version: 2,
    kind: "resource-server",
    name: "Patric's x402 Tools",
    description: "Pay-per-call crypto APIs for AI agents. Native USDC on Base mainnet.",
    facilitator: facilitatorUrl,
    network,
    payTo,
    scheme: "exact",
    asset: {
      symbol: "USDC",
      address: USDC_BASE,
      decimals: 6,
      network,
    },
    openapi: `${publicBaseUrl}/openapi.json`,
    llmsTxt: `${publicBaseUrl}/llms.txt`,
    docs: publicBaseUrl,
    resources: PAID_ROUTES.map((route) => ({
      url: `${publicBaseUrl}${route.path}`,
      method: "GET",
      path: route.path,
      description: route.summary,
      price: route.price,
      amount: route.atomic,
      network,
      payTo,
      mimeType: "application/json",
    })),
    updated: new Date().toISOString(),
  };
}
