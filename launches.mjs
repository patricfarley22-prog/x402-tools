// Fresh Base DEX pools from on-chain PairCreated / PoolCreated logs.

import { CACHE_TTLS, cachedCompute } from "./cache.mjs";
import { scanNewPools } from "./onchain.mjs";

const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

export function normalizeLaunchChain(raw) {
  const key = String(raw || "all").trim().toLowerCase() || "all";
  if (key === "all") return "all";
  if (key === "base") return "base";
  if (key === "solana" || key === "sol") return "solana";
  if (key === "robinhood" || key === "robinhood-chain" || key === "4663") return "robinhood";
  if (key === "ink" || key === "inkonchain" || key === "57073") return "ink";
  return null;
}

export function parseMinLiquidity(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return 10000;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export function collectCandidates(lists, chain) {
  const wanted = chain === "all" ? new Set(["base", "solana"]) : new Set([chain]);
  const map = new Map();
  for (const item of lists.flat()) {
    const chainId = String(item?.chainId || item?.chain || "").toLowerCase();
    const address = item?.tokenAddress || item?.baseToken?.address;
    if (!wanted.has(chainId) || !address) continue;
    map.set(`${chainId}:${address}`, { chain: chainId, tokenAddress: address });
  }
  return [...map.values()];
}

export function launchFlags(pair, candidate = {}) {
  const flags = [];
  const liquidity = num(pair?.liquidityUsd ?? pair?.liquidity?.usd);
  const ageHours = pair?.pairAgeHours;
  if (ageHours != null && ageHours < 1) flags.push("pair_under_1h");
  else if (ageHours != null && ageHours < 24) flags.push("pair_under_24h");
  if (pair?.blockAge != null && pair.blockAge < 300) flags.push("pair_under_1h");
  if (liquidity > 0 && liquidity < 25000) flags.push("thin_liquidity");
  if (!pair?.priceUsd) flags.push("missing_price");
  if (candidate.recent) flags.push("recent_pool");
  return [...new Set(flags)];
}

export function mapLaunch(pair, candidate = {}) {
  return {
    chain: pair.chainId || candidate.chain || "base",
    tokenAddress: candidate.tokenAddress || pair.baseToken?.address || pair.token0 || null,
    name: pair.baseToken?.name || null,
    symbol: pair.baseToken?.symbol || null,
    pairAddress: pair.pairAddress || null,
    dexId: pair.dexId || null,
    url: null,
    priceUsd: pair.priceUsd ?? null,
    liquidityUsd: pair.liquidityUsd ?? null,
    volume24hUsd: null,
    pairCreatedAt: null,
    pairAgeHours: pair.pairAgeHours ?? null,
    blockNumber: pair.blockNumber ?? null,
    txns24h: { buys: 0, sells: 0, buySellRatio: null },
    fdv: null,
    marketCap: null,
    boosted: false,
    boostAmount: 0,
    safetyFlags: launchFlags(pair, candidate),
  };
}

export async function listLaunches(query = {}) {
  const chain = normalizeLaunchChain(query.chain);
  if (!chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: ["base", "solana", "robinhood", "ink", "all"] } };
  }
  const minLiquidity = parseMinLiquidity(query.minLiquidity);
  if (minLiquidity === null) {
    return { status: 400, body: { error: "minLiquidity must be a non-negative number" } };
  }

  try {
    const body = await cachedCompute(
      `launches:${chain}:${minLiquidity}`,
      async () => {
        const launches = [];
        const scanChains =
          chain === "all" ? ["base", "robinhood", "ink"] : chain === "solana" ? [] : [chain];
        for (const scanChain of scanChains) {
          const scanned = await scanNewPools(scanChain, { blocks: scanChain === "base" ? 1500 : 2000 });
          for (const pool of scanned.pools) {
            const mapped = mapLaunch(pool, { chain: scanChain, tokenAddress: pool.token0, recent: true });
            if ((mapped.liquidityUsd || 0) < minLiquidity) continue;
            launches.push(mapped);
          }
        }
        launches.sort((a, b) => (b.blockNumber || 0) - (a.blockNumber || 0));
        return {
          tool: "Fresh token launches",
          chain,
          minLiquidity,
          count: launches.length,
          launches: launches.slice(0, 25),
          source: "On-chain PairCreated/PoolCreated logs + ERC-20 metadata",
          checkedAt: new Date().toISOString(),
          note: "Newly created DEX pools from a bounded recent block window on Base, Robinhood Chain, and Ink. Solana new-pool discovery is not available from public mint RPC alone. Not financial advice.",
        };
      },
      { ttlMs: CACHE_TTLS.launches }
    );
    return { status: 200, body };
  } catch (err) {
    return { status: 502, body: { error: "Could not scan on-chain pool creation logs", detail: String(err.message || err) } };
  }
}
