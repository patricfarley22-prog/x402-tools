// On-chain DEX expansion routes: recent swap activity, token liquidity depth, and new pools.

import { CACHE_TTLS, cachedCompute } from "./cache.mjs";
import {
  findTokenPools,
  isEvmAddress,
  isSolanaAddress,
  scanNewPools,
  scanTrendingPools,
} from "./onchain.mjs";

export const DEX_EXPAND_CHAINS = ["base", "solana", "ethereum"];
export const DEX_EXPAND_CHAIN_LIST = [...DEX_EXPAND_CHAINS, "all"];

const CHAIN_ALIASES = {
  eth: "ethereum",
  sol: "solana",
};

const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

function round(n, digits = 4) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function parseLimit(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return 10;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(25, Math.floor(n));
}

export function parseMinLiquidityUsd(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return 5000;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export function parseTradeSizeUsd(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return 1000;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

export function normalizeExpandChain(raw, { allowAll = false, fallback = null } = {}) {
  const key = String(raw || fallback || "").trim().toLowerCase();
  if (!key) return fallback;
  if (allowAll && key === "all") return "all";
  const alias = CHAIN_ALIASES[key] || key;
  return DEX_EXPAND_CHAINS.includes(alias) ? alias : null;
}

export function detectLiquidityTarget(query = {}) {
  const token = String(query.token || query.address || "").trim();
  const chainRaw = String(query.chain || "").trim();
  if (!token) return { status: 400, body: { error: "token is required" } };
  if (!chainRaw) {
    if (isEvmAddress(token)) return { chain: "base", token, autoDetected: true };
    if (isSolanaAddress(token)) return { chain: "solana", token, autoDetected: true };
    return { status: 400, body: { error: "token must be a 0x address or Solana mint" } };
  }
  const chain = normalizeExpandChain(chainRaw);
  if (!chain) return { status: 400, body: { error: "Unknown chain", supportedChains: DEX_EXPAND_CHAINS } };
  if (chain === "solana" && !isSolanaAddress(token)) {
    return { status: 400, body: { error: "token must be a Solana mint when chain=solana" } };
  }
  if (chain !== "solana" && !isEvmAddress(token)) {
    return { status: 400, body: { error: "token must be a 0x address on EVM chains" } };
  }
  return { chain, token, autoDetected: false };
}

export function estimatePriceImpactPct(tradeSizeUsd, liquidityUsd) {
  const trade = num(tradeSizeUsd);
  const liq = num(liquidityUsd);
  if (trade <= 0 || liq <= 0) return null;
  const half = liq / 2;
  return round((trade / (half + trade)) * 100, 4);
}

export function newPairRiskFlags(row, minLiquidityUsd = 5000) {
  const flags = [];
  const liquidity = num(row?.liquidityUsd);
  if (liquidity > 0 && liquidity < Math.max(10000, minLiquidityUsd)) flags.push("low_liquidity");
  if (liquidity === 0) flags.push("missing_liquidity");
  if (row?.pairAgeHours != null && row.pairAgeHours < 1) flags.push("pair_under_1h");
  if (row?.blockAge != null && row.blockAge < 300) flags.push("pair_under_1h");
  if (row?.priceUsd == null) flags.push("missing_price");
  return [...new Set(flags)];
}

function unavailable(detail) {
  return {
    status: 502,
    body: {
      error: "DEX data unavailable",
      detail: detail || "Public JSON-RPC pool reads were unavailable.",
    },
  };
}

function wantedChains(chain) {
  if (chain === "all") return ["base", "ethereum"];
  if (chain === "solana") return [];
  return [chain];
}

export async function listTrending(query = {}) {
  const chain = normalizeExpandChain(query.chain, { allowAll: true, fallback: "all" });
  if (!chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: DEX_EXPAND_CHAIN_LIST } };
  }
  const limit = parseLimit(query.limit);
  if (limit === null) {
    return { status: 400, body: { error: "limit must be a positive number", max: 25 } };
  }

  const cacheKey = `dex-expand:trending:${chain}:${limit}`;
  try {
    const body = await cachedCompute(
      cacheKey,
      async () => {
        const rows = [];
        for (const name of wantedChains(chain)) {
          const part = await scanTrendingPools(name, { limit: 25 });
          rows.push(...part);
        }
        const pairs = rows
          .sort((a, b) => (b.recentSwapCount || 0) - (a.recentSwapCount || 0))
          .slice(0, limit)
          .map((row, index) => ({ rank: index + 1, ...row }));
        return {
          tool: "DEX trending pairs",
          chain,
          limit,
          count: pairs.length,
          pairs,
          source: "On-chain Swap logs over a bounded recent block window",
          checkedAt: new Date().toISOString(),
          note: "Ranked by recent on-chain swap activity, not by 24h volume. Market data only, not financial advice.",
        };
      },
      { ttlMs: CACHE_TTLS.trending }
    );
    return { status: 200, body };
  } catch (err) {
    return unavailable(String(err.message || err));
  }
}

export async function tokenLiquidity(query = {}) {
  const target = detectLiquidityTarget(query);
  if (target.status) return target;
  const tradeSizeUsd = parseTradeSizeUsd(query.tradeSizeUsd);
  if (tradeSizeUsd === null) {
    return { status: 400, body: { error: "tradeSizeUsd must be a positive number" } };
  }
  if (target.chain === "solana") {
    return {
      status: 404,
      body: { error: "On-chain Solana pool discovery is not available from public mint RPC alone.", chain: "solana", token: target.token },
    };
  }

  const cacheKey = `dex-expand:liquidity:${target.chain}:${target.token.toLowerCase()}:${tradeSizeUsd}`;
  try {
    const body = await cachedCompute(
      cacheKey,
      async () => {
        const pools = await findTokenPools(target.chain, target.token);
        if (!pools.length) {
          const err = new Error("No on-chain pools found for this token.");
          err.status = 404;
          err.body = { error: "No on-chain pools found for this token.", chain: target.chain, token: target.token };
          throw err;
        }
        const totalLiquidityUsd = pools.reduce((s, row) => s + num(row.liquidityUsd), 0);
        const top = pools[0];
        return {
          tool: "DEX liquidity depth",
          chain: target.chain,
          token: target.token,
          poolCount: pools.length,
          totalLiquidityUsd: round(totalLiquidityUsd, 2),
          liquidityConcentrationPct: totalLiquidityUsd > 0 ? round((100 * num(top.liquidityUsd)) / totalLiquidityUsd, 2) : null,
          buySellRatio1h: null,
          buySellRatio24h: null,
          topPools: pools.slice(0, 8).map((row) => ({
            pairAddress: row.pairAddress,
            dex: row.dexId,
            liquidityUsd: row.liquidityUsd,
            volume24hUsd: row.volume24hUsd,
            volume1hUsd: null,
            priceUsd: row.priceUsd,
            txns24h: row.txns24h,
            txns1h: null,
          })),
          slippage: {
            tradeSizeUsd,
            model: "constant-product",
            deepestPoolLiquidityUsd: top.liquidityUsd,
            deepestPoolImpactPct: estimatePriceImpactPct(tradeSizeUsd, top.liquidityUsd),
            aggregatedLiquidityImpactPct: estimatePriceImpactPct(tradeSizeUsd, totalLiquidityUsd),
            note: "Heuristic only. Assumes a 50/50 constant-product pool and ignores fees, concentrated liquidity, and routing.",
          },
          source: "On-chain Uniswap/Aerodrome/PancakeSwap factory and pool reads",
          checkedAt: new Date().toISOString(),
          note: "Market data only, not financial advice.",
        };
      },
      { ttlMs: CACHE_TTLS.liquidity }
    );
    return { status: 200, body };
  } catch (err) {
    if (err && err.status === 404) return { status: 404, body: err.body };
    return unavailable(String(err.message || err));
  }
}

export async function listNewPairs(query = {}) {
  const chain = normalizeExpandChain(query.chain, { allowAll: true, fallback: "all" });
  if (!chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: DEX_EXPAND_CHAIN_LIST } };
  }
  const minLiquidityUsd = parseMinLiquidityUsd(query.minLiquidityUsd);
  if (minLiquidityUsd === null) {
    return { status: 400, body: { error: "minLiquidityUsd must be a non-negative number" } };
  }
  const limit = parseLimit(query.limit);
  if (limit === null) {
    return { status: 400, body: { error: "limit must be a positive number", max: 25 } };
  }

  const cacheKey = `dex-expand:new-pairs:${chain}:${minLiquidityUsd}:${limit}`;
  try {
    const body = await cachedCompute(
      cacheKey,
      async () => {
        const rows = [];
        for (const name of wantedChains(chain)) {
          let scanned = null;
          let lastError = null;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
              scanned = await scanNewPools(name, { blocks: 800 });
              lastError = null;
              break;
            } catch (err) {
              lastError = err;
            }
          }
          if (!scanned) throw lastError || new Error("Could not scan new pools");
          rows.push(...scanned.pools);
        }
        const pairs = rows
          .filter((row) => num(row.liquidityUsd) >= minLiquidityUsd)
          .sort((a, b) => (b.blockNumber || 0) - (a.blockNumber || 0))
          .slice(0, limit)
          .map((row) => ({
            pairAddress: row.pairAddress,
            chain: row.chainId,
            dex: row.dexId,
            tokenSymbol: row.baseToken?.symbol || null,
            tokenAddress: row.baseToken?.address || row.token0 || null,
            quoteSymbol: row.quoteToken?.symbol || null,
            quoteAddress: row.quoteToken?.address || row.token1 || null,
            priceUsd: row.priceUsd ?? null,
            liquidityUsd: row.liquidityUsd ?? null,
            volume24hUsd: null,
            pairAgeHours: row.pairAgeHours ?? null,
            blockNumber: row.blockNumber ?? null,
            txns24h: { buys: 0, sells: 0, buySellRatio: null },
            riskFlags: newPairRiskFlags(row, minLiquidityUsd),
          }));
        return {
          tool: "DEX new pairs",
          chain,
          minLiquidityUsd,
          limit,
          count: pairs.length,
          pairs,
          source: "On-chain PairCreated/PoolCreated logs",
          checkedAt: new Date().toISOString(),
          note: "Fresh pool data from a bounded recent block window. Risk flags are liquidity heuristics, not a full audit.",
        };
      },
      { ttlMs: CACHE_TTLS.newPairs }
    );
    return { status: 200, body };
  } catch (err) {
    return unavailable(String(err.message || err));
  }
}
