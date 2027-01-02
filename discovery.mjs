const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const EVM_ADDRESS_PATTERN = "^0x[a-fA-F0-9]{40}$";

function str(description, extra = {}) {
  return { type: "string", description, ...extra };
}
function num(description, extra = {}) {
  return { type: "number", description, ...extra };
}
function int(description, extra = {}) {
  return { type: "integer", description, ...extra };
}
function bool(description, extra = {}) {
  return { type: "boolean", description, ...extra };
}
function nullable(schema) {
  const type = Array.isArray(schema.type) ? schema.type : [schema.type];
  return { ...schema, type: type.includes("null") ? type : [...type, "null"] };
}
function arr(items, description) {
  return { type: "array", description, items };
}
function obj(properties, extra = {}) {
  return { type: "object", properties, additionalProperties: extra.additionalProperties ?? true, ...extra };
}

const txnsSchema = obj(
  {
    buys: int("Buy transaction count"),
    sells: int("Sell transaction count"),
    buySellRatio: nullable(num("buys / sells, or null when sells is 0")),
  },
  { additionalProperties: false }
);

const tokenRefSchema = obj(
  {
    address: nullable(str("Token address")),
    name: nullable(str("Token name")),
    symbol: nullable(str("Token symbol")),
  },
  { additionalProperties: false }
);

const launchpadRowSchema = obj(
  {
    name: str("Launchpad display name"),
    chains: arr(str("Chain name"), "Chains where the launchpad is listed"),
    fees24h: num("USD fees in the last 24 hours"),
    fees7d: num("USD fees in the last 7 days"),
    fees30d: num("USD fees in the last 30 days"),
    change7dPct: nullable(num("7-day fee change percent")),
    share7dPct: num("Share of tracked 7-day launchpad fees"),
  },
  { additionalProperties: false }
);

const dexPoolSchema = obj(
  {
    chainId: nullable(str("Chain id")),
    dexId: nullable(str("DEX identifier")),
    pairAddress: nullable(str("Pool / pair address")),
    url: nullable(str("Optional pair URL")),
    baseToken: nullable(tokenRefSchema),
    quoteToken: nullable(tokenRefSchema),
    tokenSide: nullable(str("Whether the queried token is base or quote", { enum: ["base", "quote"] })),
    priceUsd: nullable(num("USD price of the pair base token")),
    priceChange24hPct: nullable(num("24h price change percent")),
    liquidityUsd: nullable(num("Pool liquidity in USD")),
    volume24hUsd: nullable(num("24h volume in USD")),
    txns24h: txnsSchema,
    fdv: nullable(num("Fully diluted valuation")),
    marketCap: nullable(num("Market cap")),
  },
  { additionalProperties: false }
);

const expandPairSchema = obj(
  {
    rank: int("1-based rank after activity sort"),
    pairAddress: nullable(str("Pool / pair address")),
    chain: nullable(str("Chain name")),
    dex: nullable(str("DEX identifier")),
    tokenSymbol: nullable(str("Base token symbol")),
    tokenAddress: nullable(str("Base token address")),
    tokenName: nullable(str("Base token name")),
    quoteSymbol: nullable(str("Quote token symbol")),
    quoteAddress: nullable(str("Quote token address")),
    priceUsd: nullable(num("USD price")),
    volume24hUsd: nullable(num("24h volume in USD")),
    volume1hUsd: nullable(num("1h volume in USD")),
    liquidityUsd: nullable(num("Pool liquidity in USD")),
    priceChange24hPct: nullable(num("24h price change percent")),
    priceChange1hPct: nullable(num("1h price change percent")),
    txns24h: txnsSchema,
    txns1h: txnsSchema,
    pairCreatedAt: nullable(str("ISO-8601 pair creation time")),
    pairAgeHours: nullable(num("Pair age in hours")),
    url: nullable(str("Optional pair URL")),
    source: str("Upstream that produced this row"),
  },
  { additionalProperties: true }
);

const gasFeeSchema = obj(
  {
    gas: int("Gas units used in the estimate"),
    native: nullable(num("Native-token cost")),
    usd: nullable(num("USD cost")),
  },
  { additionalProperties: false }
);

const gasSnapshotSchema = obj(
  {
    chain: str("Chain name"),
    nativeSymbol: str("Native gas token symbol"),
    nativePriceUsd: nullable(num("Native token USD price")),
    gasPriceGwei: nullable(num("Current gas price in gwei")),
    maxPriorityFeeGwei: nullable(num("Max priority fee in gwei")),
    transfer: gasFeeSchema,
    swap: gasFeeSchema,
    source: str("Data sources"),
    error: str("Present when a chain snapshot failed"),
  },
  { additionalProperties: true }
);

const marketSchema = obj(
  {
    pairAddress: nullable(str("Best pair address")),
    dexId: nullable(str("DEX identifier")),
    url: nullable(str("Pair URL")),
    priceUsd: nullable(num("USD price")),
    liquidityUsd: nullable(num("Liquidity in USD")),
    volume24hUsd: nullable(num("24h volume in USD")),
    pairAgeHours: nullable(num("Pair age in hours")),
    pairCreatedAt: nullable(str("ISO-8601 pair creation time")),
    txns24h: txnsSchema,
    fdv: nullable(num("Fully diluted valuation")),
    marketCap: nullable(num("Market cap")),
    baseToken: nullable(tokenRefSchema),
    quoteToken: nullable(tokenRefSchema),
  },
  { additionalProperties: true }
);

const REPORT_EXAMPLE = {
  report: "On-chain market snapshot",
  source: "Chainlink AggregatorV3 + public JSON-RPC",
  generatedAt: "2026-12-21T22:30:00.000Z",
  assetsTracked: 3,
  assets: [
    { symbol: "ETH", priceUsd: 1571.94, feed: "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70", chain: "base" },
    { symbol: "BTC", priceUsd: 49405.85, feed: "0x64c911996D3c6aC71f9b455B1E8E7266BcbD848F", chain: "base" },
    { symbol: "SOL", priceUsd: 61.53, feed: "0x4ffC43a60e009B551865A93d232E33Fce9f01507", chain: "ethereum" },
  ],
  baseNewPoolsRecent: 4,
  note: "On-chain oracle and DEX data only, not financial advice.",
};

const SAFETY_EXAMPLE = {
  tool: "Coin safety check",
  chain: "base",
  address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  checkedAt: "2026-12-21T22:30:00.000Z",
  verdict: "PASS",
  plainEnglish: "Passed the safety filter. Still do your own research.",
  redFlags: [],
  warnings: [],
  goodSigns: ["Low tax: buy 0%, sell 0%."],
  stats: {
    name: "USD Coin",
    symbol: "USDC",
    holderCount: 1000000,
    top10HoldersPct: 15.2,
    devPct: 0,
    buyTaxPct: 0,
    sellTaxPct: 0,
  },
  source: "public JSON-RPC eth_getCode/eth_call + DEX pool reads",
  note: "Automated on-chain data screen only, not financial or investment advice.",
};

const PRICE_EXAMPLE = {
  tool: "Token price lookup",
  query: { symbol: "ETH" },
  priceUsd: 1488.23,
  symbol: "ETH",
  decimals: null,
  confidence: 0.999,
  change24hPct: -2.36,
  liquidityUsd: null,
  volume24hUsd: null,
  source: "Chainlink AggregatorV3 latestRoundData",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Market data only, not financial advice.",
};

const WALLET_EXAMPLE = {
  tool: "Wallet account snapshot",
  chain: "base",
  address: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
  verdict: "CLEAN",
  plainEnglish: "No contract bytecode at this address. This is an on-chain account snapshot, not a sanctions screen.",
  flags: [],
  checkedAt: "2026-12-21T22:30:00.000Z",
  source: "public JSON-RPC eth_getBalance/eth_getCode + Chainlink USD feed",
  note: "Security screen only, not financial advice.",
};

const GAS_EXAMPLE = {
  tool: "Gas fee snapshot",
  chain: "base",
  nativeSymbol: "ETH",
  nativePriceUsd: 1488.23,
  gasPriceGwei: 0.006,
  maxPriorityFeeGwei: 0.001,
  transfer: { gas: 21000, native: 0.000000126, usd: 0.000188 },
  swap: { gas: 150000, native: 0.0000009, usd: 0.001339 },
  source: "public JSON-RPC + Chainlink USD feed",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Estimates only, not financial advice.",
};

const DEX_EXAMPLE = {
  tool: "On-chain DEX pool snapshot",
  query: { address: "0x4200000000000000000000000000000000000006", q: null, chain: "base" },
  token: { address: "0x4200000000000000000000000000000000000006", name: "Wrapped Ether", symbol: "WETH" },
  poolCount: 10,
  topPools: [
    {
      chainId: "base",
      dexId: "uniswap",
      pairAddress: "0xd0b53d9277642d899df5c87a3966a349a798f224",
      url: null,
      baseToken: { address: "0x4200000000000000000000000000000000000006", name: "Wrapped Ether", symbol: "WETH" },
      quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", name: "USD Coin", symbol: "USDC" },
      tokenSide: "base",
      priceUsd: 1488.23,
      priceChange24hPct: -2.36,
      liquidityUsd: 250631.78,
      volume24hUsd: 1200345.12,
      txns24h: { buys: 27358, sells: 29591, buySellRatio: 0.9245 },
      fdv: 4595278,
      marketCap: 7412177,
    },
  ],
  source: "On-chain Uniswap/Aerodrome/PancakeSwap factory and pool reads",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Market data only, not financial advice.",
};

const TRENDING_PAIR_EXAMPLE = {
  rank: 1,
  pairAddress: "0xd0b53d9277642d899df5c87a3966a349a798f224",
  chain: "base",
  dex: "uniswap-v3",
  tokenSymbol: "WETH",
  tokenAddress: "0x4200000000000000000000000000000000000006",
  tokenName: "Wrapped Ether",
  quoteSymbol: "USDC",
  quoteAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  priceUsd: 1488.23,
  volume24hUsd: 1200345.12,
  volume1hUsd: 84000.5,
  liquidityUsd: 250631.78,
  priceChange24hPct: -2.36,
  priceChange1hPct: 0.4,
  txns24h: { buys: 27358, sells: 29591, buySellRatio: 0.9245 },
  txns1h: { buys: 120, sells: 98, buySellRatio: 1.2245 },
  pairCreatedAt: "2024-01-15T12:00:00.000Z",
  pairAgeHours: 16800.5,
  source: "On-chain Swap logs over a bounded recent block window",
};

const TRENDING_EXAMPLE = {
  tool: "DEX trending pairs",
  chain: "all",
  limit: 10,
  count: 1,
  pairs: [TRENDING_PAIR_EXAMPLE],
  source: "On-chain Swap logs over a bounded recent block window",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Ranked by recent on-chain swap activity, not by 24h volume. Market data only, not financial advice.",
};

const LIQUIDITY_EXAMPLE = {
  tool: "DEX liquidity depth",
  chain: "base",
  token: "0x4200000000000000000000000000000000000006",
  autoDetected: false,
  tokenSymbol: "WETH",
  tokenName: "Wrapped Ether",
  tradeSizeUsd: 1000,
  poolCount: 8,
  totalLiquidityUsd: 250631.78,
  totalVolume24hUsd: 1200345.12,
  liquidityConcentrationPct: 62.5,
  buySellRatio1h: 1.12,
  buySellRatio24h: 0.98,
  txns1h: { buys: 120, sells: 107 },
  txns24h: { buys: 27358, sells: 27916 },
  topPools: [
    {
      dex: "uniswap",
      pairAddress: "0xd0b53d9277642d899df5c87a3966a349a798f224",
      quoteSymbol: "USDC",
      liquidityUsd: 156644.86,
      volume24hUsd: 800000.12,
      volume1hUsd: 42000.5,
      priceUsd: 1488.23,
      txns24h: { buys: 18000, sells: 17500, buySellRatio: 1.0286 },
      txns1h: { buys: 80, sells: 70, buySellRatio: 1.1429 },
    },
  ],
  slippage: {
    tradeSizeUsd: 1000,
    model: "constant-product",
    deepestPoolLiquidityUsd: 156644.86,
    deepestPoolImpactPct: 1.2604,
    aggregatedLiquidityImpactPct: 0.7916,
    note: "Heuristic only. Assumes a 50/50 constant-product pool and ignores fees, concentrated liquidity, and routing.",
  },
  source: "On-chain Uniswap/Aerodrome/PancakeSwap factory and pool reads",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Market data only, not financial advice.",
};

const NEW_PAIRS_EXAMPLE = {
  tool: "DEX new pairs",
  chain: "all",
  minLiquidityUsd: 5000,
  limit: 10,
  count: 1,
  pairs: [
    {
      ...TRENDING_PAIR_EXAMPLE,
      rank: undefined,
      tokenSymbol: "DEMO",
      pairAgeHours: 0.4,
      liquidityUsd: 12000,
      volume24hUsd: 8000,
      txns24h: { buys: 40, sells: 12, buySellRatio: 3.3333 },
      riskFlags: ["pair_under_1h"],
    },
  ],
  source: "On-chain Swap logs over a bounded recent block window",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Fresh pool market data only, not financial advice. Risk flags are liquidity and flow heuristics, not a full audit.",
};
delete NEW_PAIRS_EXAMPLE.pairs[0].rank;

const BUNDLE_EXAMPLE = {
  tool: "Pre-trade bundle",
  chain: "base",
  address: "0x4200000000000000000000000000000000000006",
  checkedAt: "2026-12-21T22:30:00.000Z",
  price: { ok: true, ...PRICE_EXAMPLE, query: { chain: "base", address: "0x4200000000000000000000000000000000000006" }, symbol: "WETH" },
  safety: { ok: true, ...SAFETY_EXAMPLE, address: "0x4200000000000000000000000000000000000006" },
  dex: { ok: true, ...DEX_EXAMPLE },
  gas: { ok: true, ...GAS_EXAMPLE },
  sources: ["public JSON-RPC", "Chainlink", "on-chain DEX pools"],
  note: "Combined market and safety data only, not financial advice. Each section reports its own error if an upstream call fails.",
};

const AUDIT_EXAMPLE = {
  tool: "Token safety audit",
  chain: "base",
  autoDetected: false,
  checkedAt: "2026-12-21T22:30:00.000Z",
  riskLevel: "LOW",
  summary: "Lower observed risk on Base. This is a screen, not a guarantee. Still do your own research.",
  flags: {
    honeypot: false,
    cannotSellAll: false,
    buyTaxPct: 0,
    sellTaxPct: 0,
    mintable: false,
    hiddenOwner: false,
    proxy: false,
    openSource: true,
  },
  holders: {
    holderCount: 120000,
    top10HoldersPct: 18.4,
    topHolders: [{ address: "0x0000000000000000000000000000000000000001", percent: 4.2, locked: false }],
  },
  redFlags: [],
  warnings: [],
  goodSigns: ["Low tax: buy 0%, sell 0%.", "Liquidity about $250632."],
  market: {
    pairAddress: "0xd0b53d9277642d899df5c87a3966a349a798f224",
    dexId: "uniswap",
    url: null,
    priceUsd: 1488.23,
    liquidityUsd: 250631.78,
    volume24hUsd: 1200345.12,
    pairAgeHours: 8000,
    pairCreatedAt: "2024-01-15T12:00:00.000Z",
    txns24h: { buys: 27358, sells: 29591, buySellRatio: 0.9245 },
    fdv: 4595278,
    marketCap: 7412177,
    baseToken: { address: "0x4200000000000000000000000000000000000006", name: "Wrapped Ether", symbol: "WETH" },
    quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", name: "USD Coin", symbol: "USDC" },
  },
  token: { name: "Wrapped Ether", symbol: "WETH" },
  sources: ["public JSON-RPC", "on-chain bytecode", "Uniswap/Aerodrome pools"],
  note: "Automated on-chain data screen only, not financial or investment advice.",
};

const LAUNCH_EXAMPLE = {
  chain: "solana",
  tokenAddress: "So11111111111111111111111111111111111111112",
  name: "Wrapped SOL",
  symbol: "SOL",
  pairAddress: "DemoPair111111111111111111111111111111111",
  dexId: "raydium",
  url: null,
  priceUsd: 148.23,
  liquidityUsd: 42000,
  volume24hUsd: 180000,
  pairCreatedAt: "2026-12-21T19:18:00.000Z",
  pairAgeHours: 3.2,
  txns24h: { buys: 120, sells: 80, buySellRatio: 1.5 },
  fdv: 1500000,
  marketCap: 1400000,
  boosted: true,
  boostAmount: 50,
  safetyFlags: ["pair_under_24h", "boosted"],
};

const LAUNCHES_EXAMPLE = {
  tool: "Fresh token launches",
  chain: "all",
  minLiquidity: 10000,
  count: 1,
  launches: [LAUNCH_EXAMPLE],
  source: "On-chain PairCreated/PoolCreated logs + ERC-20 metadata",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Newly created Base DEX pools from a bounded recent block window. Not financial advice.",
};

const DEEP_AUDIT_EXAMPLE = {
  tool: "Deep token audit",
  chain: "base",
  token: "0x4200000000000000000000000000000000000006",
  autoDetected: false,
  checkedAt: "2026-12-21T22:30:00.000Z",
  verdict: "PASS",
  riskScore: 12,
  riskFlags: [],
  summary: "Composite screen found lower observed risk on base. Still do your own research.",
  degraded: false,
  safety: { ok: true, ...AUDIT_EXAMPLE },
  dex: {
    ok: true,
    poolCount: 8,
    market: AUDIT_EXAMPLE.market,
    pairHealth: [],
    source: "On-chain Uniswap/Aerodrome/PancakeSwap factory and pool reads",
  },
  price: { ok: true, priceUsd: 1488.23, symbol: "WETH", change24hPct: -2.36, source: "Chainlink AggregatorV3 latestRoundData" },
  holders: { ok: true, ...AUDIT_EXAMPLE.holders, source: ["public JSON-RPC", "on-chain bytecode", "Uniswap/Aerodrome pools"] },
  launches: {
    ok: true,
    pairAgeHours: 8000,
    pairCreatedAt: "2024-01-15T12:00:00.000Z",
    recentLaunch: false,
    flags: [],
    source: "On-chain pool metadata",
  },
  sources: ["public JSON-RPC", "Chainlink", "on-chain DEX pools"],
  note: "Automated on-chain data screen only, not financial or investment advice. Optional read failures are isolated to their section.",
};

const PRE_TRADE_EXAMPLE = {
  tool: "Pre-trade combo",
  chain: "base",
  address: "0x4200000000000000000000000000000000000006",
  checkedAt: "2026-12-21T22:30:00.000Z",
  price: {
    ok: true,
    priceUsd: 1488.23,
    symbol: "WETH",
    decimals: 18,
    source: "Chainlink AggregatorV3 latestRoundData",
  },
  liquidity: {
    ok: true,
    poolCount: 2,
    totalLiquidityUsd: 250632.12,
    topPools: [
      {
        pairAddress: "0xd0b53d9277642d899df5c87a3966a349a798f224",
        dexId: "uniswap-v2",
        priceUsd: 1488.23,
        liquidityUsd: 180000.5,
        baseToken: { address: "0x4200000000000000000000000000000000000006", name: "Wrapped Ether", symbol: "WETH" },
        quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", name: "USD Coin", symbol: "USDC" },
      },
    ],
    source: "On-chain DEX factory and pool reads",
  },
  safety: {
    ok: true,
    verdict: "PASS",
    riskLevel: "LOW",
    name: "Wrapped Ether",
    symbol: "WETH",
    owner: null,
    proxy: false,
    bytecodeSize: 3124,
    redFlags: [],
    warnings: [],
    goodSigns: ["No proxy pattern detected."],
    source: "public JSON-RPC + DEX pool reads",
  },
  gas: {
    ok: true,
    chain: "base",
    nativeSymbol: "ETH",
    nativePriceUsd: 1488.23,
    gasPriceGwei: 0.006,
    maxPriorityFeeGwei: 0.001,
    transfer: { gas: 21000, native: 0.000000126, usd: 0.000188 },
    swap: { gas: 150000, native: 0.0000009, usd: 0.001339 },
    source: "public JSON-RPC + Chainlink USD feed",
  },
  screenSummary: {
    flags: ["On-chain USD spot price is 1488.23.", "Automated safety verdict is PASS."],
    text: "On-chain USD spot price is 1488.23. Automated safety verdict is PASS.",
    note: "Market data and automated on-chain screen only, not financial advice",
  },
  verdict: {
    rating: "LOW_RISK",
    confidence: "high",
    reasons: [
      "On-chain USD spot price is 1488.23.",
      "On-chain DEX factory/pool reads returned 2 pool(s).",
    ],
    disclaimer:
      "Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety.",
  },
  simulation: {
    status: "checked",
    method: "eth_simulateV1",
    pool: "0xd0b53d9277642d899df5c87a3966a349a798f224",
    can_buy: true,
    can_sell: true,
    buy_tax: 0,
    sell_tax: 0,
    buy_gas: 131934,
    sell_gas: 114238,
    note: "Read-only V2 buy and sell simulation completed against the discovered pool.",
  },
  deployer: {
    status: "partial",
    address: "0x4200000000000000000000000000000000000006",
    creation_block: 1234567,
    creation_tx: "0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d",
    deployer_tx_count: 12,
    prior_tokens_found: "insufficient_data",
    prior_rugs_found: "insufficient_data",
    prior_rug_signals: [],
    note: "Prior token deployments cannot be enumerated completely from free public RPCs.",
  },
  schema_version: "2.0",
  verdict_rating: "LOW_RISK",
  reason_codes: ["DEPLOYER_INSUFFICIENT_DATA"],
  buy_tax: 0,
  sell_tax: 0,
  can_sell: true,
  max_trade_size_usd: { impact_2pct: 1836.74, impact_5pct: 4736.86 },
  lp_locked_or_burned: null,
  owner_powers: { can_mint: false, can_pause: false, can_blacklist: false, owner_renounced: true },
  data_timestamp: "2026-12-21T22:30:00.000Z",
  confidence: "high",
  not_checked: ["lp_locked_or_burned", "prior_tokens_found", "prior_rugs_found"],
  sources: ["public JSON-RPC", "Chainlink", "on-chain DEX pools"],
  note: "Market data and automated on-chain screen only, not financial advice",
  metrics_url: "/metrics",
};

const TX_EXAMPLE = {
  tool: "Transaction lookup",
  chain: "base",
  hash: "0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d",
  found: true,
  status: "confirmed",
  blockNumber: 12345678,
  slot: null,
  from: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
  to: "0x4200000000000000000000000000000000000006",
  nativeValue: 0.01,
  nativeSymbol: "ETH",
  fee: { gasUsed: 21000, gasPriceWei: "6000000", native: 0.000000126, usd: 0.000188, nativeSymbol: "ETH" },
  transfers: [
    {
      token: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      from: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
      to: "0x4200000000000000000000000000000000000006",
      rawAmount: "1000000",
    },
  ],
  source: "public JSON-RPC eth_getTransactionByHash + eth_getTransactionReceipt + Chainlink USD feed",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "On-chain transaction data only, not financial advice.",
};

export const PAID_ROUTES = [
  {
    path: "/report",
    price: "$0.01",
    atomic: "10000",
    summary: "On-chain market snapshot",
    description:
      "Returns an on-chain market snapshot: assetsTracked, assets with symbol, priceUsd, Chainlink feed, and chain, plus baseNewPoolsRecent from PairCreated/PoolCreated logs. Prices come from AggregatorV3 latestRoundData on Base or Ethereum. No query parameters. Cost: $0.01 (10000 atomic USDC on Base).",
    supportedChains: ["base", "ethereum"],
    inputExample: {},
    inputSchema: obj({}, { additionalProperties: false, description: "No query parameters." }),
    outputExample: REPORT_EXAMPLE,
    outputSchema: obj(
      {
        report: str("Report title"),
        source: str("Data source"),
        generatedAt: str("ISO-8601 generation timestamp"),
        assetsTracked: int("Number of Chainlink assets returned"),
        assets: arr(obj({
          symbol: str("Asset symbol"),
          priceUsd: num("USD price from the Chainlink feed"),
          feed: str("Chainlink aggregator address"),
          chain: str("Chain used for the eth_call"),
        }, { additionalProperties: false }), "Major asset USD prices"),
        baseNewPoolsRecent: int("Base pools created in the recent scanned block window"),
        note: str("Disclaimer"),
      },
      {
        additionalProperties: false,
        required: [
          "report",
          "source",
          "generatedAt",
          "assetsTracked",
          "assets",
          "baseNewPoolsRecent",
          "note",
        ],
      }
    ),
  },
  {
    path: "/safety",
    price: "$0.02",
    atomic: "20000",
    summary: "Coin safety check",
    description:
      "Returns a PASS/CAUTION/SKIP on-chain coin safety screen: verdict, plainEnglish, redFlags, warnings, goodSigns, and stats from bytecode, proxy slots, owner, ERC-20 metadata, and DEX pool liquidity. Supported chains: ethereum, eth, bsc, bnb, base, arbitrum, polygon. Required query: chain and address=0x token contract. Cost: $0.02 (20000 atomic USDC on Base).",
    supportedChains: ["ethereum", "eth", "bsc", "bnb", "base", "arbitrum", "polygon"],
    inputExample: { chain: "base", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
    inputSchema: obj(
      {
        chain: str("Chain name", {
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon"],
          example: "base",
        }),
        address: str("Token contract address", { pattern: EVM_ADDRESS_PATTERN, example: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }),
      },
      { additionalProperties: false, required: ["chain", "address"] }
    ),
    outputExample: SAFETY_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Requested chain"),
        address: str("Requested token address"),
        checkedAt: str("ISO-8601 check timestamp"),
        verdict: str("PASS, CAUTION, or SKIP", { enum: ["PASS", "CAUTION", "SKIP"] }),
        plainEnglish: str("Short verdict explanation"),
        redFlags: arr(str("Red flag"), "Deal-breaker findings"),
        warnings: arr(str("Warning"), "Caution findings"),
        goodSigns: arr(str("Good sign"), "Positive findings"),
        stats: obj(
          {
            name: nullable(str("Token name")),
            symbol: nullable(str("Token symbol")),
            holderCount: nullable(int("Holder count")),
            top10HoldersPct: nullable(num("Top 10 holder percent excluding burn/locked")),
            devPct: num("Creator wallet percent"),
            buyTaxPct: num("Buy tax percent"),
            sellTaxPct: num("Sell tax percent"),
          },
          { additionalProperties: false }
        ),
        source: str("Data source"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "chain", "address", "verdict", "plainEnglish", "redFlags", "warnings", "goodSigns", "stats"] }
    ),
  },
  {
    path: "/price",
    price: "$0.002",
    atomic: "2000",
    summary: "Token price lookup",
    description:
      "Returns USD price, symbol, decimals, and pool liquidity when available from Chainlink AggregatorV3 feeds or on-chain DEX pool reserves. Query either symbol=ETH|BTC|SOL|USDC|... or chain plus address. Supported chains: base, ethereum, eth, bsc, bnb, arbitrum, polygon, matic, solana, sol. Cost: $0.002 (2000 atomic USDC on Base).",
    supportedChains: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "solana", "sol"],
    inputExample: { symbol: "ETH" },
    inputSchema: obj(
      {
        symbol: str("Ticker such as ETH, BTC, SOL, or USDC. Required when chain and address are omitted.", { example: "ETH" }),
        chain: str("Chain name. Required with address when symbol is omitted.", {
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "solana", "sol"],
          example: "base",
        }),
        address: str("Token contract or Solana mint. Required when chain is set.", {
          example: "0x4200000000000000000000000000000000000006",
        }),
      },
      { additionalProperties: false }
    ),
    outputExample: PRICE_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        query: obj(
          {
            symbol: str("Normalized ticker when looking up by symbol"),
            chain: str("Normalized chain when looking up by token"),
            address: str("Token address when looking up by token"),
          },
          { additionalProperties: false }
        ),
        priceUsd: num("USD price"),
        symbol: nullable(str("Token symbol")),
        decimals: nullable(int("Token decimals")),
        confidence: nullable(num("Optional confidence score")),
        change24hPct: nullable(num("24h price change percent")),
        liquidityUsd: nullable(num("DEX liquidity in USD when available")),
        volume24hUsd: nullable(num("24h DEX volume in USD when available")),
        source: str("Data source"),
        checkedAt: str("ISO-8601 check timestamp"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "query", "priceUsd", "source", "checkedAt"] }
    ),
  },
  {
    path: "/wallet",
    price: "$0.02",
    atomic: "20000",
    summary: "Wallet security screen",
    description:
      "Returns a CLEAN/CAUTION on-chain wallet snapshot: native balance, USD value from Chainlink, nonce, contract bytecode flag, verdict, plainEnglish, and flags. Supported chains: ethereum, eth, bsc, bnb, base, arbitrum, polygon. Required query: chain and address=0x wallet. Cost: $0.02 (20000 atomic USDC on Base).",
    supportedChains: ["ethereum", "eth", "bsc", "bnb", "base", "arbitrum", "polygon"],
    inputExample: { chain: "base", address: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb" },
    inputSchema: obj(
      {
        chain: str("Chain name", {
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon"],
          example: "base",
        }),
        address: str("Wallet address", { pattern: EVM_ADDRESS_PATTERN, example: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb" }),
      },
      { additionalProperties: false, required: ["chain", "address"] }
    ),
    outputExample: WALLET_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Requested chain"),
        address: str("Requested wallet address"),
        verdict: str("CLEAN, CAUTION, or FLAGGED", { enum: ["CLEAN", "CAUTION", "FLAGGED"] }),
        plainEnglish: str("Short verdict explanation"),
        flags: arr(str("On-chain account flag"), "On-chain account flags"),
        checkedAt: str("ISO-8601 check timestamp"),
        source: str("Data source"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "chain", "address", "verdict", "plainEnglish", "flags"] }
    ),
  },
  {
    path: "/gas",
    price: "$0.002",
    atomic: "2000",
    summary: "EVM gas snapshot",
    description:
      "Returns an EVM gas snapshot: gasPriceGwei, maxPriorityFeeGwei, nativeSymbol, nativePriceUsd, and estimated native/USD cost of a 21000-gas transfer and a 150000-gas swap. Optional query chain defaults to base. Supported chains: base, ethereum, eth, bsc, bnb, arbitrum, polygon, matic, or all. When chain=all, the payload includes a chains object keyed by chain name. Cost: $0.002 (2000 atomic USDC on Base).",
    supportedChains: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "all"],
    inputExample: { chain: "base" },
    inputSchema: obj(
      {
        chain: str("Chain name, or all. Defaults to base.", {
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "all"],
          default: "base",
          example: "base",
        }),
      },
      { additionalProperties: false }
    ),
    outputExample: GAS_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Requested chain, or all"),
        nativeSymbol: str("Native gas token symbol for a single-chain snapshot"),
        nativePriceUsd: nullable(num("Native token USD price")),
        gasPriceGwei: nullable(num("Gas price in gwei")),
        maxPriorityFeeGwei: nullable(num("Max priority fee in gwei")),
        transfer: gasFeeSchema,
        swap: gasFeeSchema,
        chains: obj({}, { additionalProperties: gasSnapshotSchema, description: "Per-chain snapshots when chain=all" }),
        source: str("Data source"),
        checkedAt: str("ISO-8601 check timestamp"),
        note: str("Disclaimer"),
      },
      { additionalProperties: true, required: ["tool", "chain", "checkedAt"] }
    ),
  },
  {
    path: "/dex",
    price: "$0.01",
    atomic: "10000",
    summary: "On-chain DEX pool snapshot",
    description:
      "Returns an on-chain DEX pool snapshot: token, poolCount, and topPools sorted by liquidity. Each pool includes chainId, dexId, pairAddress, baseToken, quoteToken, tokenSide, priceUsd, and liquidityUsd from factory getPair/getPool plus getReserves or slot0. Query address=<tokenAddress> or q=<known symbol or address>, optional chain. Supported chains: base, solana, sol, ethereum, eth, bsc, bnb, arbitrum, polygon, matic. Cost: $0.01 (10000 atomic USDC on Base).",
    supportedChains: ["base", "solana", "sol", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic"],
    inputExample: { address: "0x4200000000000000000000000000000000000006", chain: "base" },
    inputSchema: obj(
      {
        address: str("Token contract or Solana mint. Provide address or q.", {
          example: "0x4200000000000000000000000000000000000006",
        }),
        q: str("Search query such as a token symbol or name. Provide address or q.", { example: "WETH" }),
        chain: str("Optional chain filter", {
          enum: ["base", "solana", "sol", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic"],
          example: "base",
        }),
      },
      { additionalProperties: false }
    ),
    outputExample: DEX_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        query: obj(
          {
            address: nullable(str("Queried token address")),
            q: nullable(str("Queried search string")),
            chain: nullable(str("Normalized chain filter")),
          },
          { additionalProperties: false }
        ),
        token: nullable(tokenRefSchema),
        poolCount: int("Number of matching pools before the top-10 cap"),
        topPools: arr(dexPoolSchema, "Up to 10 pools sorted by liquidity"),
        source: str("Data source"),
        checkedAt: str("ISO-8601 check timestamp"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "query", "poolCount", "topPools", "source"] }
    ),
  },
  {
    path: "/dex/trending",
    price: "$0.01",
    atomic: "10000",
    summary: "Top surging DEX pairs",
    description:
      "Returns DEX pairs ranked by recent on-chain swap activity. Each pair includes rank, pairAddress, chain, dex, tokenSymbol, tokenAddress, priceUsd, liquidityUsd, and recentSwapCount. Optional query: chain defaults to all; limit defaults to 10 and is capped at 25. Supported chains: base, solana, sol, ethereum, eth, or all. Source: public JSON-RPC Swap logs over a bounded recent block window. Cost: $0.01 (10000 atomic USDC on Base).",
    supportedChains: ["base", "solana", "sol", "ethereum", "eth", "all"],
    inputExample: { chain: "all", limit: 10 },
    inputSchema: obj(
      {
        chain: str("base, solana, ethereum, or all. Defaults to all.", {
          enum: ["base", "solana", "sol", "ethereum", "eth", "all"],
          default: "all",
          example: "all",
        }),
        limit: int("Number of pairs to return. Defaults to 10, max 25.", { default: 10, minimum: 1, maximum: 25, example: 10 }),
      },
      { additionalProperties: false }
    ),
    outputExample: TRENDING_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Normalized chain filter"),
        limit: int("Applied result limit"),
        count: int("Number of pairs returned"),
        pairs: arr(expandPairSchema, "Ranked trending pairs"),
        source: str("On-chain data source"),
        checkedAt: str("ISO-8601 check timestamp"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "chain", "limit", "count", "pairs", "source"] }
    ),
  },
  {
    path: "/dex/liquidity",
    price: "$0.02",
    atomic: "20000",
    summary: "Aggregated token liquidity depth",
    description:
      "Returns aggregated DEX liquidity for one token: totalLiquidityUsd, totalVolume24hUsd, poolCount, liquidityConcentrationPct, buy/sell ratios, topPools, and a constant-product slippage heuristic for tradeSizeUsd. Query token=<address> or address=<tokenAddress>. Optional chain auto-detects 0x as Base and a Solana mint as Solana. Optional tradeSizeUsd defaults to 1000. Supported chains: base, solana, sol, ethereum, eth. Cost: $0.02 (20000 atomic USDC on Base).",
    supportedChains: ["base", "solana", "sol", "ethereum", "eth"],
    inputExample: { token: "0x4200000000000000000000000000000000000006", chain: "base", tradeSizeUsd: 1000 },
    inputSchema: obj(
      {
        token: str("Token contract or Solana mint. address= is accepted as an alias.", {
          example: "0x4200000000000000000000000000000000000006",
        }),
        address: str("Alias for token", { example: "0x4200000000000000000000000000000000000006" }),
        chain: str("base, solana, or ethereum. Omit to auto-detect 0x as Base or a mint as Solana.", {
          enum: ["base", "solana", "sol", "ethereum", "eth"],
          example: "base",
        }),
        tradeSizeUsd: num("USD trade size for the slippage heuristic. Defaults to 1000.", {
          default: 1000,
          exclusiveMinimum: 0,
          example: 1000,
        }),
      },
      { additionalProperties: false }
    ),
    outputExample: LIQUIDITY_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        token: str("Resolved token address"),
        autoDetected: bool("True when chain was inferred from the token format"),
        tokenSymbol: nullable(str("Token symbol")),
        tokenName: nullable(str("Token name")),
        tradeSizeUsd: num("USD trade size used for slippage"),
        poolCount: int("Number of pools included"),
        totalLiquidityUsd: num("Sum of pool liquidity in USD"),
        totalVolume24hUsd: num("Sum of 24h volume in USD"),
        liquidityConcentrationPct: nullable(num("Share of liquidity in the deepest pool")),
        buySellRatio1h: nullable(num("Aggregate 1h buy/sell ratio")),
        buySellRatio24h: nullable(num("Aggregate 24h buy/sell ratio")),
        txns1h: obj({ buys: int("1h buys"), sells: int("1h sells") }, { additionalProperties: false }),
        txns24h: obj({ buys: int("24h buys"), sells: int("24h sells") }, { additionalProperties: false }),
        topPools: arr(
          obj(
            {
              dex: nullable(str("DEX identifier")),
              pairAddress: nullable(str("Pool address")),
              quoteSymbol: nullable(str("Quote token symbol")),
              liquidityUsd: nullable(num("Pool liquidity in USD")),
              volume24hUsd: nullable(num("24h volume in USD")),
              volume1hUsd: nullable(num("1h volume in USD")),
              priceUsd: nullable(num("USD price")),
              txns24h: txnsSchema,
              txns1h: txnsSchema,
            },
            { additionalProperties: false }
          ),
          "Up to 10 deepest pools"
        ),
        slippage: obj(
          {
            tradeSizeUsd: num("USD trade size"),
            model: str("Slippage model name"),
            deepestPoolLiquidityUsd: nullable(num("Deepest pool liquidity")),
            deepestPoolImpactPct: nullable(num("Estimated impact on the deepest pool")),
            aggregatedLiquidityImpactPct: nullable(num("Estimated impact using total liquidity")),
            note: str("Heuristic disclaimer"),
          },
          { additionalProperties: false }
        ),
        source: str("On-chain data source"),
        checkedAt: str("ISO-8601 check timestamp"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "chain", "token", "totalLiquidityUsd", "topPools", "slippage"] }
    ),
  },
  {
    path: "/dex/new-pairs",
    price: "$0.02",
    atomic: "20000",
    summary: "Freshly created DEX pools",
    description:
      "Returns freshly created DEX pools from PairCreated/PoolCreated logs with pairAddress, token addresses, blockNumber, liquidityUsd, and riskFlags such as pair_under_1h and low_liquidity. Optional query: chain defaults to all; minLiquidityUsd defaults to 5000; limit defaults to 10 and is capped at 25. Supported chains: base, solana, sol, ethereum, eth, or all. Source: public JSON-RPC log scans over a bounded recent block window. Cost: $0.02 (20000 atomic USDC on Base).",
    supportedChains: ["base", "solana", "sol", "ethereum", "eth", "all"],
    inputExample: { chain: "all", minLiquidityUsd: 5000, limit: 10 },
    inputSchema: obj(
      {
        chain: str("base, solana, ethereum, or all. Defaults to all.", {
          enum: ["base", "solana", "sol", "ethereum", "eth", "all"],
          default: "all",
          example: "all",
        }),
        minLiquidityUsd: num("Minimum USD liquidity. Defaults to 5000.", { default: 5000, minimum: 0, example: 5000 }),
        limit: int("Number of pairs to return. Defaults to 10, max 25.", { default: 10, minimum: 1, maximum: 25, example: 10 }),
      },
      { additionalProperties: false }
    ),
    outputExample: NEW_PAIRS_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Normalized chain filter"),
        minLiquidityUsd: num("Applied minimum liquidity"),
        limit: int("Applied result limit"),
        count: int("Number of pairs returned"),
        pairs: arr(
          obj(
            {
              ...expandPairSchema.properties,
              riskFlags: arr(str("Risk flag"), "Liquidity and flow heuristic flags"),
            },
            { additionalProperties: true }
          ),
          "Newest qualifying pools"
        ),
        source: str("On-chain data source"),
        checkedAt: str("ISO-8601 check timestamp"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "chain", "minLiquidityUsd", "limit", "count", "pairs"] }
    ),
  },
  {
    path: "/bundle",
    price: "$0.03",
    atomic: "30000",
    summary: "Pre-trade pack",
    description:
      "Returns a pre-trade pack with price, safety, dex, and gas sections in one JSON object. Each section includes ok plus that tool's payload, or ok=false and error if that upstream fails. Required query address=<tokenAddress>. Optional chain defaults to base. Supported chains: base, solana, sol, ethereum, eth, bsc, bnb, arbitrum, polygon, matic. Cost: $0.03 (30000 atomic USDC on Base).",
    supportedChains: ["base", "solana", "sol", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic"],
    inputExample: { address: "0x4200000000000000000000000000000000000006", chain: "base" },
    inputSchema: obj(
      {
        address: str("Token contract address or Solana mint", { example: "0x4200000000000000000000000000000000000006" }),
        chain: str("Chain name. Defaults to base.", {
          enum: ["base", "solana", "sol", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic"],
          default: "base",
          example: "base",
        }),
      },
      { additionalProperties: false, required: ["address"] }
    ),
    outputExample: BUNDLE_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        address: str("Requested token address"),
        checkedAt: str("ISO-8601 check timestamp"),
        price: obj({ ok: bool("Whether the price section succeeded"), error: str("Section error") }, { additionalProperties: true }),
        safety: obj({ ok: bool("Whether the safety section succeeded"), error: str("Section error") }, { additionalProperties: true }),
        dex: obj({ ok: bool("Whether the DEX section succeeded"), error: str("Section error") }, { additionalProperties: true }),
        gas: obj({ ok: bool("Whether the gas section succeeded"), error: str("Section error") }, { additionalProperties: true }),
        sources: arr(str("Source name"), "Upstreams used by the pack"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "chain", "address", "price", "safety", "dex", "gas"] }
    ),
  },
  {
    path: "/audit",
    price: "$0.03",
    atomic: "30000",
    summary: "Solana + Base token safety audit",
    description:
      "Returns a one-shot token safety audit: riskLevel, summary, flags, holders, redFlags, warnings, goodSigns, and market liquidity/price. Base uses eth_getCode, proxy slots, bytecode selectors, owner, ERC-20 metadata, and DEX pool liquidity. Solana uses getAccountInfo on the SPL mint plus getTokenLargestAccounts. Required query token=<address>. Optional chain=base|solana; omitted chain auto-detects 0x as Base and a base58 mint as Solana. Cost: $0.03 (30000 atomic USDC on Base).",
    supportedChains: ["base", "solana", "sol"],
    inputExample: { token: "0x4200000000000000000000000000000000000006", chain: "base" },
    inputSchema: obj(
      {
        token: str("Base 0x token address or Solana mint", { example: "0x4200000000000000000000000000000000000006" }),
        address: str("Alias for token", { example: "0x4200000000000000000000000000000000000006" }),
        chain: str("base or solana. Omit to auto-detect.", { enum: ["base", "solana", "sol"], example: "base" }),
      },
      { additionalProperties: false, required: ["token"] }
    ),
    outputExample: AUDIT_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        autoDetected: bool("True when chain was inferred from the token format"),
        checkedAt: str("ISO-8601 check timestamp"),
        riskLevel: str("LOW, MEDIUM, HIGH, or CRITICAL", { enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"] }),
        summary: str("Plain-language risk summary"),
        flags: obj({}, { additionalProperties: true, description: "Chain-specific safety flags" }),
        holders: obj(
          {
            holderCount: nullable(int("Holder count")),
            top10HoldersPct: nullable(num("Top 10 holder percent")),
            topHolders: arr(obj({}, { additionalProperties: true }), "Top holders"),
          },
          { additionalProperties: true }
        ),
        redFlags: arr(str("Red flag"), "High-severity findings"),
        warnings: arr(str("Warning"), "Medium-severity findings"),
        goodSigns: arr(str("Good sign"), "Positive findings"),
        market: marketSchema,
        token: obj({ name: nullable(str("Token name")), symbol: nullable(str("Token symbol")) }, { additionalProperties: false }),
        sources: arr(str("Source name"), "Upstreams that contributed data"),
        upstreamErrors: obj({}, { additionalProperties: true, description: "Present when one upstream failed but the audit still returned" }),
        note: str("Disclaimer"),
      },
      { additionalProperties: true, required: ["tool", "chain", "riskLevel", "summary", "flags", "market", "token"] }
    ),
  },
  {
    path: "/launches",
    price: "$0.02",
    atomic: "20000",
    summary: "Fresh Base and Solana launches",
    description:
      "Returns fresh DEX pools from PairCreated/PoolCreated logs on Base, Robinhood Chain, and Ink: count and launches with chain, tokenAddress, name, symbol, pairAddress, dexId, priceUsd, liquidityUsd, blockNumber, and safetyFlags. Optional query: chain defaults to all; minLiquidity defaults to 10000. Supported chains: base, solana, sol, robinhood, ink, or all. Solana new-pool listing is not available from public mint RPC alone. Cost: $0.02 (20000 atomic USDC on Base).",
    supportedChains: ["base", "solana", "sol", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073", "all"],
    inputExample: { chain: "all", minLiquidity: 10000 },
    inputSchema: obj(
      {
        chain: str("base, solana, robinhood, ink, or all. Defaults to all.", {
          enum: ["base", "solana", "sol", "robinhood", "ink", "all"],
          default: "all",
          example: "all",
        }),
        minLiquidity: num("Minimum USD liquidity. Defaults to 10000.", { default: 10000, minimum: 0, example: 10000 }),
      },
      { additionalProperties: false }
    ),
    outputExample: LAUNCHES_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Normalized chain filter"),
        minLiquidity: num("Applied minimum liquidity"),
        count: int("Number of launches returned"),
        launches: arr(
          obj(
            {
              chain: nullable(str("Chain name")),
              tokenAddress: nullable(str("Token address")),
              name: nullable(str("Token name")),
              symbol: nullable(str("Token symbol")),
              pairAddress: nullable(str("Pair address")),
              dexId: nullable(str("DEX identifier")),
              url: nullable(str("Optional pair URL")),
              priceUsd: nullable(num("USD price")),
              liquidityUsd: nullable(num("Liquidity in USD")),
              volume24hUsd: nullable(num("24h volume in USD")),
              pairCreatedAt: nullable(str("ISO-8601 pair creation time")),
              pairAgeHours: nullable(num("Pair age in hours")),
              txns24h: txnsSchema,
              fdv: nullable(num("Fully diluted valuation")),
              marketCap: nullable(num("Market cap")),
              boosted: bool("Whether the token is boosted"),
              boostAmount: num("Boost amount"),
              safetyFlags: arr(str("Safety flag"), "On-chain heuristic flags"),
            },
            { additionalProperties: false }
          ),
          "Up to 25 launches sorted by pair age then volume"
        ),
        source: str("Data source"),
        checkedAt: str("ISO-8601 check timestamp"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "chain", "minLiquidity", "count", "launches"] }
    ),
  },
  {
    path: "/deep-audit",
    price: "$0.05",
    atomic: "50000",
    summary: "Composite token safety, DEX, price, and launch audit",
    description:
      "Returns an automated on-chain data screen: verdict, riskScore, riskFlags, summary, degraded, and structured safety, dex, price, holders, and launches sections. Query token=<address> or address=<tokenAddress>. Optional chain auto-detects 0x as Base and a Solana mint as Solana. Supported chains: base, solana, sol, ethereum, eth, bsc, bnb, arbitrum, polygon, matic. Not financial or investment advice. Cost: $0.05 (50000 atomic USDC on Base).",
    supportedChains: ["base", "solana", "sol", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic"],
    inputExample: { token: "0x4200000000000000000000000000000000000006", chain: "base" },
    inputSchema: obj(
      {
        token: str("Token contract or Solana mint. address= is accepted as an alias.", {
          example: "0x4200000000000000000000000000000000000006",
        }),
        address: str("Alias for token", { example: "0x4200000000000000000000000000000000000006" }),
        chain: str("Optional chain. Omit to auto-detect 0x as Base or a mint as Solana.", {
          enum: ["base", "solana", "sol", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic"],
          example: "base",
        }),
      },
      { additionalProperties: false }
    ),
    outputExample: DEEP_AUDIT_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        token: str("Resolved token address"),
        autoDetected: bool("True when chain was inferred from the token format"),
        checkedAt: str("ISO-8601 check timestamp"),
        verdict: str("PASS, CAUTION, or SKIP", { enum: ["PASS", "CAUTION", "SKIP"] }),
        riskScore: int("0-100 composite risk score"),
        riskFlags: arr(str("Risk flag"), "Composite risk flags"),
        summary: str("Plain-language summary"),
        degraded: bool("True when an optional upstream failed"),
        safety: obj({ ok: bool("Whether safety data loaded") }, { additionalProperties: true }),
        dex: obj({ ok: bool("Whether DEX data loaded") }, { additionalProperties: true }),
        price: obj({ ok: bool("Whether price data loaded") }, { additionalProperties: true }),
        holders: obj({ ok: bool("Whether holder data loaded") }, { additionalProperties: true }),
        launches: obj({ ok: bool("Whether launch signals loaded") }, { additionalProperties: true }),
        sources: arr(str("Source name"), "Upstreams used by the composite audit"),
        note: str("Disclaimer"),
      },
      { additionalProperties: false, required: ["tool", "chain", "token", "verdict", "riskScore", "riskFlags", "summary", "degraded"] }
    ),
  },
  {
    path: "/pre-trade",
    price: "$0.01",
    atomic: "10000",
    summary: "One-shot pre-trade combo",
    description:
      "Returns Schema v2 /pre-trade JSON: schema_version 2.0, verdict, verdict_rating, reason_codes, buy_tax, sell_tax, can_sell, max_trade_size_usd, lp_locked_or_burned, owner_powers, deployer, launchpad, data_timestamp, confidence, not_checked, metrics_url, plus price, liquidity, safety, gas, simulation, and screenSummary. Chains include robinhood 4663 and ink 57073 with Pons, Sentry, Hookit, and Uniswap v3/v4 hooks. Cost: $0.01 (10000 atomic USDC on Base).",
    supportedChains: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "solana", "sol", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"],
    inputExample: { chain: "base", address: "0x4200000000000000000000000000000000000006" },
    inputSchema: obj(
      {
        chain: str("Chain name", {
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "solana", "sol", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"],
          example: "base",
        }),
        address: str("Token contract or Solana mint", { example: "0x4200000000000000000000000000000000000006" }),
      },
      { additionalProperties: false, required: ["chain", "address"] }
    ),
    outputExample: PRE_TRADE_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        address: str("Requested token address or mint"),
        checkedAt: str("ISO-8601 check timestamp"),
        price: obj({ ok: bool("Whether the price section succeeded"), error: str("Section error") }, { additionalProperties: true }),
        liquidity: obj({ ok: bool("Whether the liquidity section succeeded"), error: str("Section error") }, { additionalProperties: true }),
        safety: obj({ ok: bool("Whether the safety section succeeded"), error: str("Section error") }, { additionalProperties: true }),
        gas: obj({ ok: bool("Whether the gas section succeeded"), error: str("Section error") }, { additionalProperties: true }),
        simulation: obj(
          {
            status: str("checked or not_checked"),
            method: str("eth_simulateV1, eth_call, or none"),
            pool: nullable(str("Pool or wrapped-native address used for the simulation")),
            can_buy: str("true, false, or not_checked"),
            can_sell: str("true, false, or not_checked"),
            buy_tax: str("Measured buy tax percent, or not_checked"),
            sell_tax: str("Measured sell tax percent, or not_checked"),
            buy_gas: str("Simulated buy gas, or not_checked"),
            sell_gas: str("Simulated sell gas, or not_checked"),
            note: str("Factual simulation note"),
          },
          { additionalProperties: true }
        ),
        deployer: obj(
          {
            status: str("ok, partial, or insufficient_data"),
            address: nullable(str("Deployer address from the creation transaction")),
            creation_block: nullable(int("Block number of the contract creation")),
            creation_tx: nullable(str("Contract creation transaction hash")),
            deployer_tx_count: nullable(int("Deployer nonce from eth_getTransactionCount")),
            prior_tokens_found: str("Verified prior token count, or insufficient_data"),
            prior_rugs_found: str("Verified prior rug count, or insufficient_data"),
            prior_rug_signals: arr(str("Verified prior rug signal"), "On-chain prior rug signals"),
            note: str("Factual deployer-history note"),
          },
          { additionalProperties: true }
        ),
        screenSummary: obj(
          {
            flags: arr(str("Automated on-chain data flag"), "Plain-language flags"),
            text: str("Joined flag text"),
            note: str("Disclaimer"),
          },
          { additionalProperties: false }
        ),
        verdict: obj(
          {
            rating: str("LOW_RISK, ELEVATED_RISK, HIGH_RISK, or INSUFFICIENT_DATA", {
              enum: ["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"],
            }),
            confidence: str("high, medium, or low", { enum: ["high", "medium", "low"] }),
            reasons: arr(str("Verifiable on-chain technical fact"), "On-chain technical reasons"),
            disclaimer: str(
              "Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety."
            ),
          },
          { additionalProperties: false, required: ["rating", "confidence", "reasons", "disclaimer"] }
        ),
        schema_version: str("Schema v2 id", { enum: ["2.0"] }),
        verdict_rating: str("Same as verdict.rating", {
          enum: ["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"],
        }),
        reason_codes: arr(str("Closed-set reason code"), "Machine-readable reason codes"),
        buy_tax: nullable(num("Buy tax percent, or null")),
        sell_tax: nullable(num("Sell tax percent, or null")),
        can_sell: nullable(bool("Simulated sell result, or null")),
        max_trade_size_usd: obj(
          {
            impact_2pct: nullable(num("USD size at 2 percent impact")),
            impact_5pct: nullable(num("USD size at 5 percent impact")),
          },
          { additionalProperties: false, required: ["impact_2pct", "impact_5pct"] }
        ),
        lp_locked_or_burned: nullable(bool("Verified LP burn, or null")),
        owner_powers: obj(
          {
            can_mint: nullable(bool("Mint power, or null")),
            can_pause: nullable(bool("Pause power, or null")),
            can_blacklist: nullable(bool("Blacklist power, or null")),
            owner_renounced: nullable(bool("Owner renounced, or null")),
          },
          { additionalProperties: false, required: ["can_mint", "can_pause", "can_blacklist", "owner_renounced"] }
        ),
        known_token: bool("True when the address is on the official known-tokens list"),
        issuer_controls: arr(str("Issuer control name"), "Informational issuer powers such as blacklist, pause, or upgradeable"),
        issuer_controls_note: nullable(str("Plain note that issuer controls are normal for a regulated stablecoin")),
        data_timestamp: str("ISO-8601 UTC timestamp"),
        confidence: str("Same as verdict.confidence", { enum: ["high", "medium", "low"] }),
        not_checked: arr(str("Unchecked field name"), "Skipped or unverified checks"),
        sources: arr(str("Source name"), "On-chain sources used by the combo"),
        note: str("Disclaimer"),
        metrics_url: str("Free public /pre-trade accuracy page", { example: "/metrics" }),
      },
      {
        additionalProperties: false,
        required: [
          "tool",
          "chain",
          "address",
          "price",
          "liquidity",
          "safety",
          "gas",
          "screenSummary",
          "verdict",
          "schema_version",
          "verdict_rating",
          "reason_codes",
          "buy_tax",
          "sell_tax",
          "can_sell",
          "max_trade_size_usd",
          "lp_locked_or_burned",
          "owner_powers",
          "deployer",
          "data_timestamp",
          "confidence",
          "not_checked",
        ],
      }
    ),
  },
  {
    path: "/pre-trade/batch",
    price: "$0.02",
    atomic: "20000",
    summary: "Pre-trade quick screen",
    description:
      "Screens 2 to 10 tokens on one chain for basic red flags only. No sell simulation and no deployer history. Each token returns flagged or worth a full check, plus full_check_route /pre-trade. Query: chain and comma-separated addresses. No free trial. Cost: $0.02 (20000 atomic USDC on Base).",
    supportedChains: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "solana", "sol", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"],
    inputExample: {
      chain: "base",
      addresses: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913,0x4200000000000000000000000000000000000006",
    },
    inputSchema: obj(
      {
        chain: str("One chain name", {
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "solana", "sol", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"],
          example: "base",
        }),
        addresses: str("Comma-separated list of 2 to 10 token addresses or Solana mints", {
          example: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913,0x4200000000000000000000000000000000000006",
        }),
      },
      { additionalProperties: false, required: ["chain", "addresses"] }
    ),
    outputExample: {
      tool: "Pre-trade quick screen",
      chain: "base",
      submitted: 2,
      unique: 2,
      results: [
        {
          address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          result: "worth a full check",
          flags: [],
          full_check_route: "/pre-trade",
        },
      ],
      full_check_route: "/pre-trade",
      rpc_calls: 4,
      note: "Market data and automated on-chain screen only, not financial advice",
    },
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        submitted: int("Submitted address count before duplicate removal"),
        unique: int("Unique address count"),
        results: arr(
          obj(
            {
              address: str("Token address or mint"),
              result: str("flagged or worth a full check", { enum: ["flagged", "worth a full check"] }),
              flags: arr(str("Basic red flag"), "Basic red flags found by the screen"),
              full_check_route: str("Full check route", { example: "/pre-trade" }),
            },
            { additionalProperties: false }
          ),
          "One screen row per unique token"
        ),
        full_check_route: str("Full check route"),
        rpc_calls: int("Public RPC calls used by the screen"),
        note: str("Disclaimer"),
      },
      { additionalProperties: true, required: ["tool", "chain", "submitted", "unique", "results", "full_check_route", "note"] }
    ),
  },
  {
    path: "/watch",
    price: "$0.005",
    atomic: "5000",
    summary: "Stored token change history",
    description:
      "Returns stored change history for 1 to 20 tokens on one chain. Each token includes current risk level, confidence, changes since a given time, proof links when stored, and turned_hostile true or false. Answers come from the background change record. Query: chain, addresses, and optional changes_since. Supported chains: base, robinhood, ink. Cost: $0.005 (5000 atomic USDC on Base).",
    supportedChains: ["base", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"],
    inputExample: {
      chain: "base",
      addresses: "0x6657697fa3c0ff5b2d1b9de07257eb2216f0d80c",
      changes_since: "2026-12-26T00:00:00.000Z",
    },
    inputSchema: obj(
      {
        chain: str("One chain name", { enum: ["base", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"], example: "base" }),
        addresses: str("Comma-separated list of 1 to 20 token addresses", {
          example: "0x6657697fa3c0ff5b2d1b9de07257eb2216f0d80c",
        }),
        changes_since: str("Optional ISO timestamp. Only later stored changes are returned.", {
          example: "2026-12-26T00:00:00.000Z",
        }),
      },
      { additionalProperties: false, required: ["chain", "addresses"] }
    ),
    outputExample: {
      tool: "Watch",
      chain: "base",
      changes_since: "2026-12-26T00:00:00.000Z",
      results: [
        {
          address: "0x6657697fa3c0ff5b2d1b9de07257eb2216f0d80c",
          risk_level: "HIGH_RISK",
          confidence: "medium",
          changes_since: [],
          turned_hostile: true,
          status: "ok",
        },
      ],
      note: "Automated on-chain change history only, not financial advice.",
    },
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        changes_since: str("Requested start time, or null"),
        results: arr(obj({ address: str("Token address") }, { additionalProperties: true }), "One row per token"),
        note: str("Disclaimer"),
      },
      { additionalProperties: true, required: ["tool", "chain", "results", "note"] }
    ),
  },
  {
    path: "/approval-check",
    price: "$0.005",
    atomic: "5000",
    summary: "Token approval spender screen",
    description:
      "Screens a token approval. Returns a risk level and factual reasons, including whether the spender matches a documented router, whether the amount is unlimited, and whether a decoded permit grants more than the stated amount. Query: chain, token, spender, amount or unlimited, and optional permit JSON. Supported chains: base, robinhood, ink. Cost: $0.005 (5000 atomic USDC on Base).",
    supportedChains: ["base", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"],
    inputExample: {
      chain: "base",
      token: "0x4200000000000000000000000000000000000006",
      spender: "0x2626664c2603336e57b271c5c0b26f421741e481",
      amount: "unlimited",
    },
    inputSchema: obj(
      {
        chain: str("One chain name", { enum: ["base", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"], example: "base" }),
        token: str("Token address", { example: "0x4200000000000000000000000000000000000006" }),
        spender: str("Spender address", { example: "0x2626664c2603336e57b271c5c0b26f421741e481" }),
        amount: str("Integer amount or unlimited", { example: "unlimited" }),
        permit: str("Optional Permit or Permit2 JSON payload"),
      },
      { additionalProperties: false, required: ["chain", "token", "spender", "amount"] }
    ),
    outputExample: {
      tool: "Approval check",
      chain: "base",
      token: "0x4200000000000000000000000000000000000006",
      spender: "0x2626664c2603336e57b271c5c0b26f421741e481",
      amount: "unlimited",
      risk_level: "ELEVATED_RISK",
      reasons: ["Unlimited amount requested."],
      note: "Automated on-chain approval screen only, not financial advice.",
    },
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        token: str("Token address"),
        spender: str("Spender address"),
        amount: str("Amount or unlimited"),
        risk_level: str("Risk level"),
        reasons: arr(str("Reason"), "Factual reasons"),
        note: str("Disclaimer"),
      },
      { additionalProperties: true, required: ["tool", "chain", "token", "spender", "amount", "risk_level", "reasons", "note"] }
    ),
  },
  {
    path: "/insider-check",
    price: "$0.04",
    atomic: "40000",
    summary: "Insider and ring screen",
    description:
      "Returns an insider report for one token: snipe-tax exemptions, bundled early buys, linked clusters, and ring_link none, weak, or strong. A strong link means the launch is linked to wallets named in a public report. Query: chain and address. Chains: base, robinhood, ink. No free trial. Cost: $0.04 (40000 atomic USDC on Base).",
    supportedChains: ["base", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"],
    inputExample: {
      chain: "robinhood",
      address: "0x5e55f18453545d0d4314c5106a2d8db934298e95",
    },
    inputSchema: obj(
      {
        chain: str("One chain name", { enum: ["base", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"], example: "robinhood" }),
        address: str("Token address", { example: "0x5e55f18453545d0d4314c5106a2d8db934298e95" }),
      },
      { additionalProperties: false, required: ["chain", "address"] }
    ),
    outputExample: {
      tool: "Insider check",
      chain: "robinhood",
      address: "0x5e55f18453545d0d4314c5106a2d8db934298e95",
      status: "checked",
      snipe_tax_exempt_wallets: 26,
      exempt_wallets_supply_pct: 71.4,
      bundled_supply_pct: 68.4,
      linked_cluster_count: 1,
      largest_cluster_supply_pct: 68.4,
      fresh_wallet_early_buyers: null,
      ring_link: "strong",
      note: "Automated on-chain insider screen only, not financial advice.",
    },
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        address: str("Token address"),
        status: str("checked, partial, or not_checked"),
        snipe_tax_exempt_wallets: nullable(int("Exempt wallet count")),
        exempt_wallets_supply_pct: nullable(num("Supply share bought by exempt wallets")),
        bundled_supply_pct: nullable(num("Supply share from same-transaction or same-block buys")),
        linked_cluster_count: nullable(int("Linked early-buyer cluster count")),
        largest_cluster_supply_pct: nullable(num("Largest linked cluster supply share")),
        fresh_wallet_early_buyers: nullable(int("Fresh-wallet early buyers")),
        ring_link: str("none, weak, or strong", { enum: ["none", "weak", "strong"] }),
        note: str("Disclaimer"),
      },
      { additionalProperties: true, required: ["tool", "chain", "address", "status", "ring_link", "note"] }
    ),
  },
  {
    path: "/tx",
    price: "$0.005",
    atomic: "5000",
    summary: "On-chain transaction lookup",
    description:
      "Returns status confirmed, failed, or pending, plus block or slot, from, to, native value, fee in native units and USD from Chainlink, and decoded ERC-20 Transfer logs with from, to, token, and raw amount when present. Required query: chain and hash. Hash is an EVM transaction hash or a Solana signature. Supported chains: base, ethereum, eth, bsc, bnb, arbitrum, polygon, matic, solana, sol, robinhood, robinhood-chain, 4663, ink, inkonchain, 57073. Cost: $0.005 (5000 atomic USDC on Base).",
    supportedChains: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "solana", "sol", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"],
    inputExample: { chain: "base", hash: "0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d" },
    inputSchema: obj(
      {
        chain: str("Chain name", {
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "matic", "solana", "sol", "robinhood", "robinhood-chain", "4663", "ink", "inkonchain", "57073"],
          example: "base",
        }),
        hash: str("EVM transaction hash or Solana signature", {
          example: "0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d",
        }),
      },
      { additionalProperties: false, required: ["chain", "hash"] }
    ),
    outputExample: TX_EXAMPLE,
    outputSchema: obj(
      {
        tool: str("Tool name"),
        chain: str("Resolved chain"),
        hash: str("Transaction hash or Solana signature"),
        found: bool("True when the node returned a transaction object"),
        status: str("confirmed, failed, or pending", { enum: ["confirmed", "failed", "pending"] }),
        blockNumber: nullable(int("EVM block number")),
        slot: nullable(int("Solana slot")),
        from: nullable(str("Sender or fee payer")),
        to: nullable(str("Recipient or second account")),
        nativeValue: nullable(num("Native token value transferred")),
        nativeSymbol: str("Native token symbol"),
        fee: obj(
          {
            native: nullable(num("Fee paid in native units")),
            usd: nullable(num("Fee paid in USD")),
            nativeSymbol: str("Native token symbol"),
          },
          { additionalProperties: true }
        ),
        transfers: arr(
          obj(
            {
              token: nullable(str("Token contract or mint")),
              from: nullable(str("Transfer sender")),
              to: nullable(str("Transfer recipient")),
              rawAmount: str("Raw token amount"),
            },
            { additionalProperties: false }
          ),
          "Decoded token transfers"
        ),
        source: str("Data source"),
        checkedAt: str("ISO-8601 check timestamp"),
        note: str("Disclaimer"),
      },
      { additionalProperties: true, required: ["tool", "chain", "hash", "status", "fee", "transfers"] }
    ),
  },
];

export const PAID_ROUTE_PATHS = PAID_ROUTES.map((route) => route.path);

export function paidRouteByPath(path) {
  return PAID_ROUTES.find((route) => route.path === path) || null;
}

export function bazaarDiscoveryConfig(path) {
  const route = paidRouteByPath(path);
  if (!route) throw new Error(`Unknown paid route: ${path}`);
  const config = {
    inputSchema: route.inputSchema,
    output: {
      example: route.outputExample,
      schema: route.outputSchema,
    },
  };
  if (route.inputExample && Object.keys(route.inputExample).length) {
    config.input = route.inputExample;
  }
  return config;
}

function paymentRequiredResponse() {
  return {
    description: "HTTP 402. The payment-required header contains x402 v2 exact-scheme payment requirements for native USDC on Base mainnet. The JSON body includes error and a one-line message naming the USDC price, PAYMENT-SIGNATURE (x402 v2), and X-PAYMENT (x402 v1). A retry of the same GET with either payment header returns the JSON payload.",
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
            message: { type: "string", description: "One-line factual payment explanation, including trial exhaustion guidance on GET /pre-trade?trial=true." },
          },
        },
      },
    },
  };
}

function parametersFromRoute(route) {
  const required = new Set(route.inputSchema.required || []);
  return Object.entries(route.inputSchema.properties || {}).map(([name, schema]) => {
    const { description, example, ...rest } = schema;
    const parameter = {
      name,
      in: "query",
      required: required.has(name),
      description: description || name,
      schema: { ...rest },
    };
    if (example !== undefined) parameter.example = example;
    else if (route.inputExample && route.inputExample[name] !== undefined) parameter.example = route.inputExample[name];
    else if (schema.default !== undefined) parameter.example = schema.default;
    return parameter;
  });
}

function paidGet(route) {
  return {
    get: {
      summary: route.summary,
      description: route.description,
      tags: ["paid"],
      parameters: parametersFromRoute(route),
      "x-payment-info": {
        protocol: "x402",
        version: 2,
        scheme: "exact",
        price: route.price,
        amount: route.atomic,
        network: "eip155:8453",
        asset: USDC_BASE,
      },
      "x-supported-chains": route.supportedChains,
      responses: {
        200: {
          description: "Paid JSON payload",
          content: {
            "application/json": {
              schema: route.outputSchema,
              example: route.outputExample,
            },
          },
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
  const paidPaths = {};
  for (const route of PAID_ROUTES) paidPaths[route.path] = paidGet(route);

  return {
    openapi: "3.1.0",
    info: {
      title: "Patric's x402 Tools",
      version: "1.15.3",
      description:
        "Pay-per-call crypto data APIs. Paid GET routes return HTTP 402 and settle native USDC on Base mainnet via x402 v2 PAYMENT-SIGNATURE or x402 v1 X-PAYMENT. Settlement uses the Coinbase CDP Facilitator when CDP API credentials are configured, with PayAI as the fallback facilitator. Free public upstream APIs only.",
      contact: {
        name: "Patric's x402 Tools",
        email: "patric-farley22-enf7tt@mail.grokbot.com",
        url: "https://x402-tools.onrender.com",
      },
      license: {
        name: "MIT",
        url: "https://opensource.org/licenses/MIT",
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
        summary: "Free top-3 Chainlink asset preview",
        responses: { 200: { description: "Top 3 Chainlink USD asset prices plus paid_check_includes for GET /pre-trade" } },
      }),
      "/status": freeGet({
        summary: "HTML service status",
        description:
          "Free HTML status page with uptime, version, rolling 24h p50/p95 latency, and per-chain RPC health. Cached RPC probes keep this page fast.",
        responses: { 200: { description: "HTML status page" } },
      }),
      "/terms": freeGet({
        summary: "Plain-English terms",
        description:
          "Free HTML terms. Checks are information only, not financial advice. Accuracy is not guaranteed. Buyers are responsible for their own trades and decisions.",
        responses: { 200: { description: "HTML terms page" } },
      }),
      "/terms.json": freeGet({
        summary: "JSON terms",
        description: "Free JSON terms with the same sections as GET /terms.",
        responses: { 200: { description: "JSON terms document" } },
      }),
      "/status.json": freeGet({
        summary: "JSON service status",
        description:
          "Free JSON status with uptimeSeconds, uptimeHuman, version, latency24h p50/p95 overall and by endpoint, and per-chain RPC health.",
        responses: { 200: { description: "JSON status payload with Cache-Control: no-store" } },
      }),
      "/health": freeGet({
        summary: "Liveness and process health",
        description:
          "Free local health check. Returns ok, uptimeSeconds, version, paidRoutes, facilitator names, and in-memory cache status. Does not call upstream APIs. Does not include secrets.",
        responses: {
          200: {
            description: "Service is up",
            content: {
              "application/json": {
                schema: obj(
                  {
                    ok: bool("Always true when the process is serving"),
                    uptimeSeconds: int("Seconds since process start"),
                    version: str("package.json version"),
                    paidRoutes: int("Number of paid routes"),
                    cache: obj(
                      {
                        entries: int("Current cache entries"),
                        maxEntries: int("Cache capacity"),
                        hits: int("Cache hits since boot"),
                        misses: int("Cache misses since boot"),
                      },
                      { additionalProperties: true }
                    ),
                  },
                  { additionalProperties: true, required: ["ok", "uptimeSeconds", "version", "paidRoutes"] }
                ),
                example: { ok: true, uptimeSeconds: 12, version: "1.15.3", paidRoutes: 19 },
              },
            },
          },
        },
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
      "/.well-known/agent-registration.json": freeGet({
        summary: "ERC-8004 agent registration file",
        description:
          "Free ERC-8004 registration-v1 file for x402-tools. registrations lists Base agentId 1244996.",
        responses: { 200: { description: "ERC-8004 registration JSON" } },
      }),
      "/.well-known/agent.json": freeGet({
        summary: "Google A2A Agent Card",
        description:
          "Agent Card for x402-tools 1.15.3. Lists 19 paid x402 routes, the /mcp remote endpoint, GET /pre-trade?trial=true, and /.well-known/x402.",
        responses: { 200: { description: "A2A Agent Card JSON" } },
      }),
      "/mcp": {
        get: {
          summary: "Remote MCP endpoint info",
          tags: ["free"],
          security: [],
          responses: { 200: { description: "JSON info, or SSE when Accept includes text/event-stream" } },
        },
        post: {
          summary: "Remote Streamable HTTP MCP JSON-RPC 2.0",
          tags: ["free"],
          security: [],
          description:
            "MCP JSON-RPC 2.0 over Streamable HTTP. Methods: initialize, notifications/initialized, tools/list, tools/call. Free tools: list_routes, check_health, pre_trade_trial.",
          responses: { 200: { description: "JSON-RPC result" }, 202: { description: "Notification accepted" } },
        },
      },
      "/bazaar-status": freeGet({
        summary: "Coinbase CDP Bazaar listing count",
        description:
          "Free public lookup of this payTo on the Coinbase CDP Bazaar merchant discovery endpoint. Returns listed count and resource URLs. Also includes PayAI Bazaar listing data when that public catalog responds.",
        responses: { 200: { description: "Listing status for this payTo" } },
      }),
      "/stats": freeGet({
        summary: "Unpaid-vs-paid funnel counters",
        description:
          "Since-boot counts for free discovery hits, paid-route 402/200 outcomes, paid calls per route, cache hit/miss counters, uptimeSeconds, and rolling latency p50/p95, plus unique and repeat payer wallets and a funnel with last_7d and last_30d outside, self_test, and verification counts. Paying-wallet counts come from Base USDC Transfer events into payTo. Trial users are counted from salted SHA-256 hashes. No payer addresses, PII, IP addresses, or secrets. Does not affect paywall behavior.",
        responses: { 200: { description: "JSON funnel counters with Cache-Control: no-store" } },
      }),
      "/metrics": freeGet({
        summary: "Public /pre-trade accuracy page",
        description:
          "Free HTML accuracy proof page. Shows logged example cases with explorer links, per-chain and per-launchpad HIGH_RISK flags, rugged or unsellable counts, LOW_RISK misses, dates covered, sample size, and methodology. Ratings stay LOW_RISK, ELEVATED_RISK, HIGH_RISK, or INSUFFICIENT_DATA.",
        responses: { 200: { description: "HTML accuracy metrics page" } },
      }),
      "/metrics.json": freeGet({
        summary: "Machine-readable /pre-trade accuracy metrics",
        description:
          "Free JSON metrics with schema_version 1.0, generated_at, total_verdicts, by_chain, by_launchpad, dates_covered, example_cases, misses, by_verdict, outcomes_24h, outcomes_7d, sample_size, and small_sample_note. Merges committed data/verdicts.jsonl with newer runtime verdicts.",
        responses: { 200: { description: "JSON accuracy metrics with Cache-Control: no-store" } },
      }),
      "/metrics/verdicts.jsonl": freeGet({
        summary: "Runtime verdict JSONL snapshot",
        description:
          "Free append-only runtime verdict log. Each row stores chain, token address, rating, reason_codes, UTC timestamp, and on-chain baselines. Omits IP addresses, payer wallets, auth headers, and secrets.",
        responses: { 200: { description: "JSONL verdict records with Cache-Control: no-store" } },
      }),
      "/logo.png": freeGet({
        summary: "Service logo",
        responses: { 200: { description: "512x512 PNG logo" } },
      }),
      "/favicon.ico": freeGet({
        summary: "Favicon",
        responses: { 200: { description: "ICO favicon" } },
      }),
      ...paidPaths,
    },
    components: {
      securitySchemes: {
        x402: {
          type: "apiKey",
          in: "header",
          name: "PAYMENT-SIGNATURE",
          description: "x402 v2 payment header. x402 v1 clients may send X-PAYMENT instead. Obtain payment requirements from the 402 payment-required header.",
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
    description: "Pay-per-call crypto data APIs. Native USDC on Base mainnet. Paid routes advertise extensions.bazaar discovery metadata for PayAI Bazaar, Coinbase CDP Bazaar, and Agentic.Market. Terms: /terms.",
    facilitator: facilitatorUrl,
    facilitators: {
      primary: "Coinbase CDP Facilitator when CDP_API_KEY_ID and CDP_API_KEY_SECRET are set",
      fallback: facilitatorUrl,
    },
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
    health: `${publicBaseUrl}/health`,
    docs: publicBaseUrl,
    resources: PAID_ROUTES.map((route) => ({
      url: `${publicBaseUrl}${route.path}`,
      method: "GET",
      path: route.path,
      summary: route.summary,
      description: route.description,
      price: route.price,
      amount: route.atomic,
      network,
      payTo,
      mimeType: "application/json",
      supportedChains: route.supportedChains,
      inputSchema: route.inputSchema,
      outputSchema: route.outputSchema,
      inputExample: route.inputExample,
      outputExample: route.outputExample,
    })),
    updated: new Date().toISOString(),
  };
}
