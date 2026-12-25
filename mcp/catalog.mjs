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
      "Free launchpad fee preview. Returns the top 3 launchpads by 7-day fees from DefiLlama. No wallet or private key required.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "x402_report",
    paid: true,
    path: "/report",
    price: "$0.01",
    atomic: "10000",
    description:
      "Paid $0.01 USDC on Base. Launchpad fee leaderboard: top 15 launchpads by 7-day fees, market share, biggest 7-day gainers, and Robinhood Chain launchpads.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "x402_safety",
    paid: true,
    path: "/safety",
    price: "$0.02",
    atomic: "20000",
    description:
      "Paid $0.02 USDC on Base. Coin safety check. Returns PASS, CAUTION, or SKIP with honeypot, tax, top-10 holder, dev wallet, and locked-liquidity reasons.",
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
      "Paid $0.01 USDC on Base. Token price lookup by ticker or by chain + token address. Returns USD price, 24h change, liquidity, and volume when available.",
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
      "Paid $0.02 USDC on Base. Wallet security screen. Returns CLEAN, CAUTION, or FLAGGED from GoPlus Address Security.",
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
      "Paid $0.01 USDC on Base. EVM gas snapshot with gwei and estimated USD cost of a transfer and a swap. Optional chain, default base.",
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
      "Paid $0.01 USDC on Base. Live DexScreener pool snapshot. Provide address or q, optional chain. Returns top pools sorted by liquidity.",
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
      "Paid $0.01 USDC on Base. Top surging DEX pairs ranked by volume and activity. Optional chain and limit.",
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
      "Paid $0.02 USDC on Base. Aggregated DEX liquidity depth for a token, including top pools, concentration, buy/sell ratios, and a slippage heuristic.",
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
      "Paid $0.02 USDC on Base. Freshly created DEX pools with age, liquidity, volume, buy/sell counts, and basic risk flags.",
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
      "Paid $0.03 USDC on Base. One-call pre-trade pack: price, GoPlus safety, DexScreener pools, and EVM gas. Query address, optional chain default base.",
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
      "Paid $0.03 USDC on Base. One-shot Solana + Base token safety/rug audit. Query token, optional chain. Auto-detects 0x vs Solana mint.",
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
      "Paid $0.02 USDC on Base. Pre-screened fresh Base and Solana token launches and boosted pairs. Optional chain and minLiquidity.",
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
      "Paid $0.05 USDC on Base. Composite deep audit: token safety, DEX liquidity/volume/pair health, live price, and holder/launch signals. Returns verdict, riskScore, riskFlags, and structured sub-sections.",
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
