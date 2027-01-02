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
      "$0.00 FREE. No wallet or private key required. Returns a live Chainlink preview of the top 3 major asset USD prices, plus the full list of available MCP tools, HTTP routes, and exact USDC prices.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "x402_report",
    paid: true,
    path: "/report",
    price: "$0.01",
    atomic: "10000",
    description:
      "$0.01 USDC. Returns an on-chain market snapshot: Chainlink USD prices for major assets plus a recent Base pool-creation count. No input parameters. Prices come from AggregatorV3 latestRoundData.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "x402_safety",
    paid: true,
    path: "/safety",
    price: "$0.02",
    atomic: "20000",
    description:
      "$0.02 USDC. Returns a PASS, CAUTION, or SKIP token safety screen from on-chain bytecode, proxy slots, owner, ERC-20 metadata, and DEX pool liquidity. Inputs: chain and token contract address. Single-source EVM token contract screen. Wallet address screens are returned by x402_wallet. Safety combined with DEX context is returned by x402_audit and x402_deep_audit.",
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "Chain name",
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon"],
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
    price: "$0.002",
    atomic: "2000",
    description:
      "$0.002 USDC. Returns USD price, 24h change, liquidity, and volume when available. Inputs: ticker symbol, or chain plus token address. Price combined with safety, DEX pools, and gas is returned by x402_bundle.",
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
      "$0.02 USDC. Returns CLEAN or CAUTION from an on-chain wallet snapshot: native balance, nonce, and contract bytecode. Inputs: chain and wallet/EOA address. Token contract safety screens are returned by x402_safety, x402_audit, and x402_deep_audit.",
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
    price: "$0.002",
    atomic: "2000",
    description:
      "$0.002 USDC. Returns an EVM gas snapshot with gwei and estimated USD cost of a transfer and a swap. Optional input: chain, default base. Gas combined with live price, safety, and DEX pools is returned by x402_bundle.",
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
      "$0.01 USDC. Returns an on-chain DEX pool snapshot for one token address or known symbol: top pools sorted by liquidity, with price. Inputs: address or q, optional chain. Aggregated depth and slippage are returned by x402_dex_liquidity. Market-wide movers are returned by x402_dex_trending. Freshly created pools are returned by x402_dex_new_pairs.",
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
      "$0.01 USDC. Returns DEX pairs ranked by recent on-chain swap activity. Optional inputs: chain and limit. Single-token pool listings are returned by x402_dex. Freshly created pools are returned by x402_launches.",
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
      "$0.02 USDC. Returns aggregated DEX liquidity depth for one token, including top pools, concentration, buy/sell ratios, and a slippage heuristic for tradeSizeUsd. Inputs: token or address, optional chain and tradeSizeUsd. A pool snapshot without aggregation is returned by x402_dex.",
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
      "$0.02 USDC. Returns freshly created DEX pools with age, liquidity, volume, buy/sell counts, and basic risk flags. Optional inputs: chain, minLiquidityUsd, and limit. Pre-screened Base and Solana token launches are returned by x402_launches. Currently surging pairs are returned by x402_dex_trending.",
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
      "$0.03 USDC. Returns a combined market snapshot: live price, token safety, DEX pool stats, and chain gas in one JSON object. Inputs: address, optional chain default base. This payload is not a deep security audit. Token safety and liquidity audits are returned by x402_audit and x402_deep_audit.",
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
      "$0.03 USDC. Returns a token safety audit combining contract safety with DEX pool and liquidity context. Inputs: token, optional chain. Base and Solana. Auto-detects 0x vs Solana mint. Broader than the on-chain x402_safety payload; narrower than the composite x402_deep_audit payload.",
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
      "$0.02 USDC. Returns fresh DEX pools from on-chain creation logs on Base, Robinhood Chain, and Ink, with liquidity and safety flags. Optional inputs: chain and minLiquidity. Newly created pools are also returned by x402_dex_new_pairs.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "base, solana, robinhood, ink, or all", enum: ["base", "solana", "robinhood", "ink", "all"] },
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
      "$0.05 USDC. Returns a composite security verdict aggregating multiple sources: verdict, riskScore, riskFlags, and structured safety, DEX, price, holder, and launch sections. Inputs: token or address, optional chain. Includes a weighted risk score and red-flag breakdown. A combined price, safety, DEX, and gas snapshot is returned by x402_bundle.",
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
  {
    name: "x402_pre_trade",
    paid: true,
    path: "/pre-trade",
    price: "$0.01",
    atomic: "10000",
    description:
      "$0.01 USDC. Returns Schema v2 JSON with schema_version 2.0, verdict, verdict_rating, reason_codes, buy_tax, sell_tax, can_sell, max_trade_size_usd, owner_powers, deployer, launchpad, and not_checked. Required inputs: chain and address. Chains: base, ethereum, bsc, arbitrum, polygon, solana, robinhood, ink. Optional trial=true uses 3 free calls per IP per UTC day.",
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "Chain name",
          enum: ["base", "ethereum", "bsc", "arbitrum", "polygon", "solana", "robinhood", "ink"],
        },
        address: { type: "string", description: "Token contract or Solana mint address" },
      },
      required: ["chain", "address"],
      additionalProperties: false,
    },
  },
  {
    name: "x402_pre_trade_batch",
    paid: true,
    path: "/pre-trade/batch",
    price: "$0.02",
    atomic: "20000",
    description:
      "$0.02 USDC. Screens 2 to 10 tokens on one chain for basic red flags only. No sell simulation and no deployer history. Each token returns flagged or worth a full check, plus full_check_route /pre-trade. Required inputs: chain and addresses. No free trial.",
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "One chain name",
          enum: ["base", "ethereum", "bsc", "arbitrum", "polygon", "solana", "robinhood", "ink"],
        },
        addresses: { type: "string", description: "Comma-separated list of 2 to 10 token addresses or Solana mints" },
      },
      required: ["chain", "addresses"],
      additionalProperties: false,
    },
  },
  {
    name: "x402_watch",
    paid: true,
    path: "/watch",
    price: "$0.005",
    atomic: "5000",
    description:
      "$0.005 USDC. Returns stored change history for 1 to 20 tokens on one chain, including risk level, confidence, changes since a given time, and turned_hostile. Required inputs: chain and addresses. Optional input: changes_since.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "One chain name", enum: ["base", "robinhood", "ink"] },
        addresses: { type: "string", description: "Comma-separated list of 1 to 20 token addresses" },
        changes_since: { type: "string", description: "Optional ISO timestamp" },
      },
      required: ["chain", "addresses"],
      additionalProperties: false,
    },
  },
  {
    name: "x402_approval_check",
    paid: true,
    path: "/approval-check",
    price: "$0.005",
    atomic: "5000",
    description:
      "$0.005 USDC. Screens a token approval and returns a risk level plus factual reasons about the spender, amount, and optional permit payload. Required inputs: chain, token, spender, and amount.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "One chain name", enum: ["base", "robinhood", "ink"] },
        token: { type: "string", description: "Token address" },
        spender: { type: "string", description: "Spender address" },
        amount: { type: "string", description: "Integer amount or unlimited" },
        permit: { type: "string", description: "Optional Permit or Permit2 JSON payload" },
      },
      required: ["chain", "token", "spender", "amount"],
      additionalProperties: false,
    },
  },
  {
    name: "x402_insider_check",
    paid: true,
    path: "/insider-check",
    price: "$0.04",
    atomic: "40000",
    description:
      "$0.04 USDC. Returns an insider and ring screen for one token: snipe-tax exemptions, bundled early buys, linked clusters, and ring_link none, weak, or strong. A strong link means the launch is linked to wallets named in a public report. Required inputs: chain and address. Supported chains: base, robinhood, ink. No free trial.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "One chain name", enum: ["base", "robinhood", "ink"] },
        address: { type: "string", description: "Token address" },
      },
      required: ["chain", "address"],
      additionalProperties: false,
    },
  },
  {
    name: "x402_tx",
    paid: true,
    path: "/tx",
    price: "$0.005",
    atomic: "5000",
    description:
      "$0.005 USDC. Returns transaction status confirmed, failed, or pending, plus block or slot, from, to, native value, fee in native units and USD, and decoded ERC-20 Transfer logs when present. Required inputs: chain and hash. Hash is an EVM transaction hash or a Solana signature. Supported chains: base, ethereum, bsc, arbitrum, polygon, solana, robinhood, ink.",
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "Chain name",
          enum: ["base", "ethereum", "bsc", "arbitrum", "polygon", "solana", "robinhood", "ink"],
        },
        hash: { type: "string", description: "EVM transaction hash or Solana signature" },
      },
      required: ["chain", "hash"],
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
