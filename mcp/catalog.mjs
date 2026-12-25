export const DEFAULT_BASE_URL = "https://x402-tools.onrender.com";
export const NETWORK = "eip155:8453";
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

export const TOOLS = [
  {
    name: "x402_preview",
    paid: false,
    path: "/preview",
    price: "free",
    atomic: "0",
    description:
      "$0.00 FREE. No wallet or private key required. Live launchpad fee preview of the top 3 launchpads by 7-day fees, plus the full list of available MCP tools, HTTP routes, and exact USDC prices so callers can discover costs upfront. Call this first before any paid tool.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "x402_report",
    paid: true,
    path: "/report",
    price: "$0.01",
    atomic: "10000",
    description:
      "$0.01 USDC. Full launchpad fee leaderboard: top 15 launchpads by 7-day fees, market share, biggest 7-day gainers, and Robinhood Chain launchpads. Use after x402_preview when you need the complete ranked report. This is launchpad fee data, distinct from token price, safety, or DEX tools.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "x402_safety",
    paid: true,
    path: "/safety",
    price: "$0.02",
    atomic: "20000",
    description:
      "$0.02 USDC. Fast, cheapest single-source token rug/honeypot check ONLY (contract flags, mint/freeze, honeypot). Returns PASS, CAUTION, or SKIP with tax, top-10 holder, dev wallet, and locked-liquidity reasons. Use when you only need a quick EVM token safety flag; use x402_audit or x402_deep_audit for deeper analysis. Requires chain + token contract address. For wallet addresses use x402_wallet.",
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "Chain name",
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "robinhood", "robinhood-chain"],
        },
        address: { type: "string", description: "Token contract address (0x...)" },
      },
      required: ["chain", "address"],
      additionalProperties: false,
    },
  },
  {
    name: "x402_price",
    paid: true,
    path: "/price",
    price: "$0.01",
    atomic: "10000",
    description:
      "$0.01 USDC. Token price lookup by ticker or by chain + token address. Returns USD price, 24h change, liquidity, and volume when available. Use for a price quote only. For price plus safety, DEX pools, and gas in one call, use x402_bundle.",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Ticker such as ETH, BTC, SOL, USDC" },
        chain: {
          type: "string",
          description: "Chain name when looking up by address",
          enum: ["base", "ethereum", "bsc", "arbitrum", "polygon", "solana"],
        },
        address: { type: "string", description: "Token contract or Solana mint address" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "x402_wallet",
    paid: true,
    path: "/wallet",
    price: "$0.02",
    atomic: "20000",
    description:
      "$0.02 USDC. Wallet address security screen. Returns CLEAN, CAUTION, or FLAGGED from GoPlus Address Security. Pass a wallet/EOA address. For token contract rug or honeypot checks use x402_safety, x402_audit, or x402_deep_audit.",
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "Chain name",
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon"],
        },
        address: { type: "string", description: "Wallet address (0x...)" },
      },
      required: ["chain", "address"],
      additionalProperties: false,
    },
  },
  {
    name: "x402_gas",
    paid: true,
    path: "/gas",
    price: "$0.01",
    atomic: "10000",
    description:
      "$0.01 USDC. EVM gas snapshot with gwei and estimated USD cost of a transfer and a swap. Optional chain, default base. Use for gas cost only. For gas plus live price, basic safety, and DEX pools, use x402_bundle.",
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "Chain name, or all. Default base.",
          enum: ["base", "ethereum", "bsc", "arbitrum", "polygon", "all"],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "x402_dex",
    paid: true,
    path: "/dex",
    price: "$0.01",
    atomic: "10000",
    description:
      "$0.01 USDC. Live DexScreener pool snapshot for one token address or search query. Returns top pools sorted by liquidity, with volume, txns, and price. Use for raw pool listings. For aggregated depth and slippage use x402_dex_liquidity; for market-wide movers use x402_dex_trending; for freshly created pools use x402_dex_new_pairs.",
    inputSchema: {
      type: "object",
      properties: {
        address: { type: "string", description: "Token contract or Solana mint address" },
        q: { type: "string", description: "Search query such as a token symbol or name" },
        chain: {
          type: "string",
          description: "Optional chain filter",
          enum: ["base", "solana", "ethereum", "bsc", "arbitrum", "polygon"],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "x402_dex_trending",
    paid: true,
    path: "/dex/trending",
    price: "$0.01",
    atomic: "10000",
    description:
      "$0.01 USDC. Top surging DEX pairs ranked by volume and activity across the market. Optional chain and limit. Use to discover movers. For one token's pools use x402_dex; for pre-screened new tokens use x402_launches.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "base, solana, ethereum, or all", enum: ["base", "solana", "ethereum", "all"] },
        limit: { type: "number", description: "Number of pairs, default 10, max 25" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "x402_dex_liquidity",
    paid: true,
    path: "/dex/liquidity",
    price: "$0.02",
    atomic: "20000",
    description:
      "$0.02 USDC. Aggregated DEX liquidity depth for one token, including top pools, concentration, buy/sell ratios, and a slippage heuristic for tradeSizeUsd. Use when you need trade-size impact. For a simpler pool snapshot use x402_dex.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", description: "Token contract or Solana mint. address is accepted as an alias." },
        address: { type: "string", description: "Alias for token" },
        chain: { type: "string", description: "base, solana, or ethereum; omit to auto-detect", enum: ["base", "solana", "ethereum"] },
        tradeSizeUsd: { type: "number", description: "USD trade size for slippage estimate, default 1000" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "x402_dex_new_pairs",
    paid: true,
    path: "/dex/new-pairs",
    price: "$0.02",
    atomic: "20000",
    description:
      "$0.02 USDC. Freshly created DEX pools with age, liquidity, volume, buy/sell counts, and basic risk flags. Use to scan new pools. For pre-screened Base and Solana token launches use x402_launches; for currently surging pairs use x402_dex_trending.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "base, solana, ethereum, or all", enum: ["base", "solana", "ethereum", "all"] },
        minLiquidityUsd: { type: "number", description: "Minimum USD liquidity, default 5000" },
        limit: { type: "number", description: "Number of pairs, default 10, max 25" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "x402_bundle",
    paid: true,
    path: "/bundle",
    price: "$0.03",
    atomic: "30000",
    description:
      "$0.03 USDC. All-in-one pre-trade market snapshot (live price + basic safety + DEX pool stats + chain gas in one call). Use right before a trade for market + gas + safety together — NOT a deep security audit. For token due diligence use x402_audit or x402_deep_audit. Query address, optional chain default base.",
    inputSchema: {
      type: "object",
      properties: {
        address: { type: "string", description: "Token contract address (0x...) or Solana mint" },
        chain: {
          type: "string",
          description: "Chain name, default base",
          enum: ["base", "solana", "ethereum", "bsc", "arbitrum", "polygon"],
        },
      },
      required: ["address"],
      additionalProperties: false,
    },
  },
  {
    name: "x402_audit",
    paid: true,
    path: "/audit",
    price: "$0.03",
    atomic: "30000",
    description:
      "$0.03 USDC. Mid-tier token due diligence combining contract safety with DEX pool/liquidity context. Use when you want safety + liquidity together without paying for the full composite verdict. Deeper than x402_safety; narrower than x402_deep_audit. Base and Solana only. Query token, optional chain. Auto-detects 0x vs Solana mint.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", description: "Base 0x token address or Solana mint" },
        chain: { type: "string", description: "base or solana; omit to auto-detect", enum: ["base", "solana"] },
      },
      required: ["token"],
      additionalProperties: false,
    },
  },
  {
    name: "x402_launches",
    paid: true,
    path: "/launches",
    price: "$0.02",
    atomic: "20000",
    description:
      "$0.02 USDC. Pre-screened fresh Base and Solana token launches and boosted pairs, with pair age, liquidity, volume, buy/sell ratio, and quick safety flags. Optional chain and minLiquidity. Use for screened new tokens. For raw newly created pools use x402_dex_new_pairs.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "base, solana, or all", enum: ["base", "solana", "all"] },
        minLiquidity: { type: "number", description: "Minimum USD liquidity, default 10000" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "x402_deep_audit",
    paid: true,
    path: "/deep-audit",
    price: "$0.05",
    atomic: "50000",
    description:
      "$0.05 USDC. Most thorough composite security verdict aggregating multiple sources with a weighted risk score and full red-flag breakdown. Use for high-conviction due diligence; supersedes x402_safety and x402_audit. Returns verdict, riskScore, riskFlags, and structured safety, DEX, price, holder, and launch sections. For a pre-trade price + gas snapshot use x402_bundle.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", description: "Token contract or Solana mint. address is accepted as an alias." },
        address: { type: "string", description: "Alias for token" },
        chain: {
          type: "string",
          description: "Optional chain; omit to auto-detect 0x as Base or a mint as Solana",
          enum: ["base", "solana", "ethereum", "bsc", "arbitrum", "polygon"],
        },
      },
      additionalProperties: false,
    },
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));

export function listMcpTools() {
  return TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

export function resolveBaseUrl(env = process.env) {
  const raw = String(env.X402_BASE_URL || DEFAULT_BASE_URL).trim() || DEFAULT_BASE_URL;
  return raw.replace(/\/$/, "");
}

export function buyerPrivateKey(env = process.env) {
  return String(env.X402_BUYER_PRIVATE_KEY || env.BUYER_PRIVATE_KEY || "").trim();
}

function queryValue(value) {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

export function buildToolUrl(tool, args = {}, baseUrl = DEFAULT_BASE_URL) {
  const url = new URL(tool.path, `${baseUrl.replace(/\/$/, "")}/`);
  const schemaProps = tool.inputSchema?.properties || {};
  for (const key of Object.keys(schemaProps)) {
    const value = queryValue(args[key]);
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

export function validateToolArgs(tool, args = {}) {
  const required = tool.inputSchema?.required || [];
  for (const key of required) {
    if (!queryValue(args[key])) {
      return `${tool.name} requires "${key}"`;
    }
  }
  if (tool.name === "x402_price") {
    const symbol = queryValue(args.symbol);
    const chain = queryValue(args.chain);
    const address = queryValue(args.address);
    if (!symbol && !(chain && address)) {
      return 'x402_price requires "symbol" or both "chain" and "address"';
    }
  }
  if (tool.name === "x402_dex") {
    if (!queryValue(args.address) && !queryValue(args.q)) {
      return 'x402_dex requires "address" or "q"';
    }
  }
  if (tool.name === "x402_deep_audit") {
    if (!queryValue(args.token) && !queryValue(args.address)) {
      return 'x402_deep_audit requires "token" or "address"';
    }
  }
  if (tool.name === "x402_dex_liquidity") {
    if (!queryValue(args.token) && !queryValue(args.address)) {
      return 'x402_dex_liquidity requires "token" or "address"';
    }
  }
  return null;
}
