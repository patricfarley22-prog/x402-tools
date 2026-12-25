// Pre-screened fresh Base & Solana launches / boosted pairs from free DexScreener APIs.

import { CACHE_TTLS, cachedJson } from "./cache.mjs";

const BOOSTS_LATEST = "https://api.dexscreener.com/token-boosts/latest/v1";
const BOOSTS_TOP = "https://api.dexscreener.com/token-boosts/top/v1";
const PROFILES_LATEST = "https://api.dexscreener.com/token-profiles/latest/v1";
const TAKEOVERS_LATEST = "https://api.dexscreener.com/community-takeovers/latest/v1";
const SEARCH_URL = "https://api.dexscreener.com/latest/dex/search?q=";
const TOKENS_URL = "https://api.dexscreener.com/latest/dex/tokens/";

const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

export function normalizeLaunchChain(raw) {
  const key = String(raw || "all").trim().toLowerCase() || "all";
  if (key === "all") return "all";
  if (key === "base") return "base";
  if (key === "solana" || key === "sol") return "solana";
  return null;
}

export function parseMinLiquidity(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return 10000;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function tokenKey(chain, address) {
  const addr = String(address || "");
  return `${chain}:${addr.startsWith("0x") ? addr.toLowerCase() : addr}`;
}

export function collectCandidates(lists, chain) {
  const wanted = chain === "all" ? new Set(["base", "solana"]) : new Set([chain]);
  const map = new Map();
  for (const item of lists.flat()) {
    const chainId = String(item?.chainId || "").toLowerCase();
    const address = item?.tokenAddress || item?.baseToken?.address;
    if (!wanted.has(chainId) || !address) continue;
    const key = tokenKey(chainId, address);
    const prev = map.get(key) || {
      chain: chainId,
      tokenAddress: address,
      boosted: false,
      boostAmount: 0,
      profile: false,
      sources: [],
    };
    if (item.totalAmount != null || item.amount != null) {
      prev.boosted = true;
      prev.boostAmount = Math.max(prev.boostAmount, num(item.totalAmount || item.amount));
    }
    if (item.icon || item.header || item.description) prev.profile = true;
    const source = item.__source;
    if (source && !prev.sources.includes(source)) prev.sources.push(source);
    map.set(key, prev);
  }
  return [...map.values()];
}

export function launchFlags(pair, candidate = {}) {
  const flags = [];
  const liquidity = num(pair?.liquidity?.usd);
  const volume = num(pair?.volume?.h24);
  const buys = num(pair?.txns?.h24?.buys);
  const sells = num(pair?.txns?.h24?.sells);
  const created = typeof pair?.pairCreatedAt === "number" ? pair.pairCreatedAt : null;
  const ageHours = created ? (Date.now() - created) / 3_600_000 : null;
  const fdv = num(pair?.fdv);
  const ratio = sells > 0 ? buys / sells : null;

  if (ageHours != null && ageHours < 1) flags.push("pair_under_1h");
  else if (ageHours != null && ageHours < 24) flags.push("pair_under_24h");
  if (liquidity > 0 && liquidity < 25000) flags.push("thin_liquidity");
  if (volume === 0) flags.push("no_24h_volume");
  if (ratio != null && ratio < 0.6) flags.push("sell_pressure");
  if (ratio != null && ratio > 3 && buys + sells >= 20) flags.push("buy_imbalance");
  if (fdv > 0 && liquidity > 0 && fdv / liquidity > 50) flags.push("high_fdv_vs_liquidity");
  if (candidate.boosted) flags.push("boosted");
  if (!pair?.priceUsd) flags.push("missing_price");
  return flags;
}

export function mapLaunch(pair, candidate = {}) {
  const buys = num(pair.txns?.h24?.buys);
  const sells = num(pair.txns?.h24?.sells);
  const created = typeof pair.pairCreatedAt === "number" ? pair.pairCreatedAt : null;
  return {
    chain: pair.chainId || candidate.chain || null,
    tokenAddress: candidate.tokenAddress || pair.baseToken?.address || null,
    name: pair.baseToken?.name || null,
    symbol: pair.baseToken?.symbol || null,
    pairAddress: pair.pairAddress || null,
    dexId: pair.dexId || null,
    url: pair.url || null,
    priceUsd: pair.priceUsd != null && pair.priceUsd !== "" ? num(pair.priceUsd) : null,
    liquidityUsd: num(pair.liquidity?.usd) || null,
    volume24hUsd: num(pair.volume?.h24) || null,
    pairCreatedAt: created ? new Date(created).toISOString() : null,
    pairAgeHours: created ? Math.round(((Date.now() - created) / 3_600_000) * 10) / 10 : null,
    txns24h: {
      buys,
      sells,
      buySellRatio: sells > 0 ? Math.round((buys / sells) * 10000) / 10000 : null,
    },
    fdv: pair.fdv ?? null,
    marketCap: pair.marketCap ?? null,
    boosted: Boolean(candidate.boosted),
    boostAmount: candidate.boostAmount || 0,
    safetyFlags: launchFlags(pair, candidate),
  };
}

function bestPairForToken(pairs, chain, address) {
  const same = (a, b) => {
    const left = String(a || "");
    const right = String(b || "");
    if (left.startsWith("0x") || right.startsWith("0x")) return left.toLowerCase() === right.toLowerCase();
    return left === right;
  };
  const pool = (pairs || []).filter(
    (p) =>
      String(p.chainId || "").toLowerCase() === chain &&
      (same(p.baseToken?.address, address) || same(p.quoteToken?.address, address))
  );
  pool.sort((a, b) => num(b.liquidity?.usd) - num(a.liquidity?.usd));
  return pool[0] || null;
}

async function loadList(url, source) {
  try {
    const data = await cachedJson(url, { timeoutMs: 6000, ttlMs: CACHE_TTLS.launches });
    const items = Array.isArray(data) ? data : Array.isArray(data?.pairs) ? data.pairs : [];
    return items.map((item) => ({ ...item, __source: source }));
  } catch {
    return [];
  }
}

async function loadSearchPairs(query, source) {
  try {
    const data = await cachedJson(SEARCH_URL + encodeURIComponent(query), { timeoutMs: 6000, ttlMs: CACHE_TTLS.dex });
    return (Array.isArray(data?.pairs) ? data.pairs : []).map((item) => ({ ...item, __source: source }));
  } catch {
    return [];
  }
}

async function loadTokenPairs(addresses) {
  const unique = [...new Set(addresses.filter(Boolean))];
  const chunks = [];
  for (let i = 0; i < unique.length; i += 30) chunks.push(unique.slice(i, i + 30));
  const pages = await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const data = await cachedJson(TOKENS_URL + chunk.map(encodeURIComponent).join(","), {
          timeoutMs: 6000,
          ttlMs: CACHE_TTLS.dex,
        });
        return Array.isArray(data?.pairs) ? data.pairs : [];
      } catch {
        return [];
      }
    })
  );
  return pages.flat();
}

export async function listLaunches(query = {}) {
  const chain = normalizeLaunchChain(query.chain);
  if (!chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: ["base", "solana", "all"] } };
  }
  const minLiquidity = parseMinLiquidity(query.minLiquidity);
  if (minLiquidity === null) {
    return { status: 400, body: { error: "minLiquidity must be a non-negative number" } };
  }

  const [boostsLatest, boostsTop, profiles, takeovers] = await Promise.all([
    loadList(BOOSTS_LATEST, "boosts-latest"),
    loadList(BOOSTS_TOP, "boosts-top"),
    loadList(PROFILES_LATEST, "profiles-latest"),
    loadList(TAKEOVERS_LATEST, "community-takeovers"),
  ]);

  let candidates = collectCandidates([boostsLatest, boostsTop, profiles, takeovers], chain);

  const needBase = chain !== "solana" && candidates.filter((c) => c.chain === "base").length < 8;
  const needSol = chain !== "base" && candidates.filter((c) => c.chain === "solana").length < 8;
  const searches = [];
  if (needBase) searches.push(loadSearchPairs("base", "search-base"));
  if (needSol) searches.push(loadSearchPairs("solana", "search-solana"));
  if (searches.length) {
    const extra = await Promise.all(searches);
    const merged = collectCandidates([boostsLatest, boostsTop, profiles, takeovers, ...extra], chain);
    candidates = merged;
  }

  const pairs = await loadTokenPairs(candidates.map((c) => c.tokenAddress));
  const launches = [];
  for (const candidate of candidates) {
    const pair = bestPairForToken(pairs, candidate.chain, candidate.tokenAddress);
    if (!pair) continue;
    const mapped = mapLaunch(pair, candidate);
    if ((mapped.liquidityUsd || 0) < minLiquidity) continue;
    launches.push(mapped);
  }

  launches.sort((a, b) => {
    const ageA = a.pairAgeHours == null ? Number.POSITIVE_INFINITY : a.pairAgeHours;
    const ageB = b.pairAgeHours == null ? Number.POSITIVE_INFINITY : b.pairAgeHours;
    if (ageA !== ageB) return ageA - ageB;
    return (b.volume24hUsd || 0) - (a.volume24hUsd || 0);
  });

  return {
    status: 200,
    body: {
      tool: "Fresh token launches",
      chain,
      minLiquidity,
      count: launches.length,
      launches: launches.slice(0, 25),
      source: "DexScreener boosts, profiles, takeovers, and search",
      checkedAt: new Date().toISOString(),
      note: "Pre-screened market data only, not financial advice. Safety flags are DexScreener heuristics, not a full audit.",
    },
  };
}
