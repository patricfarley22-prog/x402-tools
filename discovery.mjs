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
    chainId: nullable(str("DexScreener chain id")),
    dexId: nullable(str("DEX identifier")),
    pairAddress: nullable(str("Pool / pair address")),
    url: nullable(str("DexScreener pair URL")),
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
    url: nullable(str("DexScreener pair URL when the fallback source is used")),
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
  report: "Crypto launchpad fee leaderboard",
  source: "DefiLlama (fees, USD)",
  generatedAt: "2026-12-21T22:30:00.000Z",
  launchpadsTracked: 15,
  totalLaunchpadFees7d: 12345678,
  top15By7dFees: [
    {
      name: "pump.fun",
      chains: ["Solana"],
      fees24h: 904020,
      fees7d: 7069289,
      fees30d: 32372041,
      change7dPct: -6.9,
      share7dPct: 50.7,
    },
  ],
  biggestGainers7d: [
    {
      name: "Pons V3",
      chains: ["Robinhood Chain"],
      fees24h: 39135,
      fees7d: 451851,
      fees30d: 622397,
      change7dPct: 174,
      share7dPct: 3.2,
    },
  ],
  robinhoodChainLaunchpads: [],
  note: "Data only, not financial advice.",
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
  source: "GoPlus Security + Patric's filter",
  note: "Safety screen only, not financial advice.",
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
  source: "DefiLlama Coins",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Market data only, not financial advice.",
};

const WALLET_EXAMPLE = {
  tool: "Wallet security screen",
  chain: "base",
  address: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
  verdict: "CLEAN",
  plainEnglish: "No known security flags from GoPlus. Still do your own research.",
  flags: [],
  checkedAt: "2026-12-21T22:30:00.000Z",
  source: "GoPlus Address Security",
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
  source: "public JSON-RPC + DefiLlama",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Estimates only, not financial advice.",
};

const DEX_EXAMPLE = {
  tool: "DexScreener pool snapshot",
  query: { address: "0x4200000000000000000000000000000000000006", q: null, chain: "base" },
  token: { address: "0x4200000000000000000000000000000000000006", name: "Wrapped Ether", symbol: "WETH" },
  poolCount: 10,
  topPools: [
    {
      chainId: "base",
      dexId: "uniswap",
      pairAddress: "0xd0b53d9277642d899df5c87a3966a349a798f224",
      url: "https://dexscreener.com/base/0xd0b53d9277642d899df5c87a3966a349a798f224",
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
  source: "DexScreener",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Market data only, not financial advice. priceUsd, fdv, and marketCap follow DexScreener and describe the pair's base token.",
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
  source: "GeckoTerminal",
};

const TRENDING_EXAMPLE = {
  tool: "DEX trending pairs",
  chain: "all",
  limit: 10,
  count: 1,
  pairs: [TRENDING_PAIR_EXAMPLE],
  source: "GeckoTerminal",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Market data only, not financial advice. Ranked by 24h/1h volume and transaction activity.",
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
  source: "DexScreener",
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
  source: "GeckoTerminal",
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
  sources: ["DefiLlama Coins", "GoPlus Security", "DexScreener", "public JSON-RPC"],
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
    url: "https://dexscreener.com/base/0xd0b53d9277642d899df5c87a3966a349a798f224",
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
  sources: ["DexScreener", "GoPlus Token Security"],
  note: "Safety screen only, not financial advice.",
};

const LAUNCH_EXAMPLE = {
  chain: "solana",
  tokenAddress: "So11111111111111111111111111111111111111112",
  name: "Wrapped SOL",
  symbol: "SOL",
  pairAddress: "DemoPair111111111111111111111111111111111",
  dexId: "raydium",
  url: "https://dexscreener.com/solana/DemoPair111111111111111111111111111111111",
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
  source: "DexScreener boosts, profiles, takeovers, and search",
  checkedAt: "2026-12-21T22:30:00.000Z",
  note: "Pre-screened market data only, not financial advice. Safety flags are DexScreener heuristics, not a full audit.",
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
    source: "DexScreener",
  },
  price: { ok: true, priceUsd: 1488.23, symbol: "WETH", change24hPct: -2.36, source: "DefiLlama Coins + DexScreener" },
  holders: { ok: true, ...AUDIT_EXAMPLE.holders, source: ["DexScreener", "GoPlus Token Security"] },
  launches: {
    ok: true,
    pairAgeHours: 8000,
    pairCreatedAt: "2024-01-15T12:00:00.000Z",
    recentLaunch: false,
    flags: [],
    source: "DexScreener pair age and flow heuristics",
  },
  sources: ["DexScreener", "DefiLlama Coins", "GoPlus Token Security"],
  note: "Composite market and safety screen only, not financial advice. Optional upstream failures are isolated to their section.",
};

export const PAID_ROUTES = [
  {
    path: "/report",
    price: "$0.01",
    atomic: "10000",
    summary: "Launchpad fee leaderboard",
    description:
      "Returns a DefiLlama crypto launchpad fee leaderboard: launchpadsTracked, totalLaunchpadFees7d, top15By7dFees, biggestGainers7d, and robinhoodChainLaunchpads. Each row includes name, chains, fees24h, fees7d, fees30d, change7dPct, and share7dPct. Covers launchpads listed by DefiLlama across chains such as Solana, Base, Ethereum, and Robinhood Chain. No query parameters. Cost: $0.01 (10000 atomic USDC on Base).",
    supportedChains: ["all DefiLlama launchpad chains, including Solana and Robinhood Chain"],
    inputExample: {},
    inputSchema: obj({}, { additionalProperties: false, description: "No query parameters." }),
    outputExample: REPORT_EXAMPLE,
    outputSchema: obj(
      {
        report: str("Report title"),
        source: str("Data source"),
        generatedAt: str("ISO-8601 generation timestamp"),
        launchpadsTracked: int("Number of launchpads with 7-day fees"),
        totalLaunchpadFees7d: num("Sum of 7-day USD fees"),
        top15By7dFees: arr(launchpadRowSchema, "Top 15 launchpads by 7-day fees"),
        biggestGainers7d: arr(launchpadRowSchema, "Up to 5 launchpads with the largest 7-day fee increase"),
        robinhoodChainLaunchpads: arr(launchpadRowSchema, "Launchpads listed on Robinhood Chain"),
        note: str("Disclaimer"),
      },
      {
        additionalProperties: false,
        required: [
          "report",
          "source",
          "generatedAt",
          "launchpadsTracked",
          "totalLaunchpadFees7d",
          "top15By7dFees",
          "biggestGainers7d",
          "robinhoodChainLaunchpads",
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
      "Returns a PASS/CAUTION/SKIP coin safety screen from GoPlus plus holder and liquidity filters: verdict, plainEnglish, redFlags, warnings, goodSigns, and stats (name, symbol, holderCount, top10HoldersPct, devPct, buyTaxPct, sellTaxPct). Supported chains: ethereum, eth, bsc, bnb, base, arbitrum, polygon, robinhood, robinhood-chain. Required query: chain and address=0x token contract. Cost: $0.02 (20000 atomic USDC on Base).",
    supportedChains: ["ethereum", "eth", "bsc", "bnb", "base", "arbitrum", "polygon", "robinhood", "robinhood-chain"],
    inputExample: { chain: "base", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
    inputSchema: obj(
      {
        chain: str("Chain name", {
          enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "robinhood", "robinhood-chain"],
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
      "Returns USD price, 24h change, liquidity, volume, symbol, decimals, and confidence from DefiLlama Coins with DexScreener fallback. Query either symbol=ETH|BTC|SOL|USDC|... or chain plus address. Supported chains: base, ethereum, eth, bsc, bnb, arbitrum, polygon, matic, solana, sol. Cost: $0.002 (2000 atomic USDC on Base).",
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
        confidence: nullable(num("DefiLlama confidence score")),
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
      "Returns a CLEAN/CAUTION/FLAGGED wallet security screen from GoPlus Address Security: verdict, plainEnglish, and flags covering phishing, stealing, honeypot links, darkweb, cybercrime, money laundering, sanctions, mixer, fake KYC, and related signals. Supported chains: ethereum, eth, bsc, bnb, base, arbitrum, polygon. Required query: chain and address=0x wallet. Cost: $0.02 (20000 atomic USDC on Base).",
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
        flags: arr(str("Security flag"), "Matched GoPlus risk labels"),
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
    summary: "DexScreener pool snapshot",
    description:
      "Returns a DexScreener pool snapshot: token, poolCount, and topPools sorted by liquidity. Each pool includes chainId, dexId, pairAddress, url, baseToken, quoteToken, tokenSide, priceUsd, priceChange24hPct, liquidityUsd, volume24hUsd, txns24h, fdv, and marketCap. Query address=<tokenAddress> or q=<search>, optional chain. Supported chains: base, solana, sol, ethereum, eth, bsc, bnb, arbitrum, polygon, matic. Cost: $0.01 (10000 atomic USDC on Base).",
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
      "Returns top surging DEX pairs ranked by 24h/1h volume and transaction activity. Each pair includes rank, pairAddress, chain, dex, tokenSymbol, tokenAddress, priceUsd, volume24hUsd, volume1hUsd, liquidityUsd, priceChange24hPct, and txns24h/txns1h. Optional query: chain defaults to all; limit defaults to 10 and is capped at 25. Supported chains: base, solana, sol, ethereum, eth, or all. Sources: GeckoTerminal with DexScreener fallback. Cost: $0.01 (10000 atomic USDC on Base).",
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
        source: str("GeckoTerminal or DexScreener"),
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
        source: str("DexScreener or GeckoTerminal"),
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
      "Returns freshly created DEX pools with pairAgeHours, liquidityUsd, volume24hUsd, buy/sell counts, and riskFlags such as pair_under_1h, low_liquidity, and extreme buy/sell skew. Optional query: chain defaults to all; minLiquidityUsd defaults to 5000; limit defaults to 10 and is capped at 25. Supported chains: base, solana, sol, ethereum, eth, or all. Sources: GeckoTerminal with DexScreener fallback. Cost: $0.02 (20000 atomic USDC on Base).",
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
        source: str("GeckoTerminal or DexScreener"),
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
      "Returns a one-shot token safety/rug audit: riskLevel, summary, flags, holders, redFlags, warnings, goodSigns, and market liquidity/volume/price/age. Base uses GoPlus Token Security; Solana uses RugCheck. Both combine DexScreener pair data. Required query token=<address>. Optional chain=base|solana; omitted chain auto-detects 0x as Base and a base58 mint as Solana. The token field in the JSON body is { name, symbol }. Cost: $0.03 (30000 atomic USDC on Base).",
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
      "Returns pre-screened fresh Base and Solana launches and boosted pairs from DexScreener: count and launches with chain, tokenAddress, name, symbol, pairAddress, dexId, url, priceUsd, liquidityUsd, volume24hUsd, pairAgeHours, txns24h, fdv, marketCap, boosted, boostAmount, and safetyFlags. Optional query: chain defaults to all; minLiquidity defaults to 10000. Supported chains: base, solana, sol, or all. Cost: $0.02 (20000 atomic USDC on Base).",
    supportedChains: ["base", "solana", "sol", "all"],
    inputExample: { chain: "all", minLiquidity: 10000 },
    inputSchema: obj(
      {
        chain: str("base, solana, or all. Defaults to all.", {
          enum: ["base", "solana", "sol", "all"],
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
              url: nullable(str("DexScreener URL")),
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
              safetyFlags: arr(str("Safety flag"), "DexScreener heuristic flags"),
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
      "Returns a composite token audit: verdict, riskScore, riskFlags, summary, degraded, and structured safety, dex, price, holders, and launches sections. Query token=<address> or address=<tokenAddress>. Optional chain auto-detects 0x as Base and a Solana mint as Solana. Supported chains: base, solana, sol, ethereum, eth, bsc, bnb, arbitrum, polygon, matic. Optional upstream failures degrade that section only. Cost: $0.05 (50000 atomic USDC on Base).",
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
    description: "HTTP 402. The payment-required header contains x402 v2 exact-scheme payment requirements for native USDC on Base mainnet. A retry of the same GET with the x402 payment header returns the JSON payload.",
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
      version: "1.1.4",
      description:
        "Pay-per-call crypto data APIs. Paid GET routes return HTTP 402 and settle native USDC on Base mainnet via x402 v2. Settlement uses the Coinbase CDP Facilitator when CDP API credentials are configured, with PayAI as the fallback facilitator. Free public upstream APIs only.",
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
        summary: "Free top-3 launchpad preview",
        responses: { 200: { description: "Top 3 launchpads by 7-day fees" } },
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
                example: { ok: true, uptimeSeconds: 12, version: "1.1.4", paidRoutes: 13 },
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
      "/bazaar-status": freeGet({
        summary: "PayAI Bazaar listing count",
        responses: { 200: { description: "Listing status for this payTo" } },
      }),
      "/stats": freeGet({
        summary: "Unpaid-vs-paid funnel counters",
        description:
          "In-memory since-boot counts for free discovery hits, paid-route 402/200 outcomes, unique and repeat payer wallets, paid calls per route, cache hit/miss counters, uptimeSeconds, and rolling request plus paid-call latency p50/p95. No payer addresses, PII, IP addresses, or secrets. On Render free tier these stats reset when the instance restarts or spins down. Does not affect paywall behavior.",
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
      ...paidPaths,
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
    description: "Pay-per-call crypto data APIs. Native USDC on Base mainnet. Paid routes advertise extensions.bazaar discovery metadata for PayAI Bazaar, Coinbase CDP Bazaar, and Agentic.Market.",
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
