// Low-cost DEX expansion routes: trending pairs, token liquidity depth, and new pools.
// Free public upstreams only (GeckoTerminal + DexScreener), routed through the LRU TTL cache.

import { CACHE_TTLS, cachedCompute, cachedJson } from "./cache.mjs";

const GT_BASE = "https://api.geckoterminal.com/api/v2";
const GT_HEADERS = { accept: "application/json;version=20230203" };
const DEX_TOKENS_URL = "https://api.dexscreener.com/latest/dex/tokens/";
const DEX_TOKEN_PAIRS_URL = "https://api.dexscreener.com/token-pairs/v1/";
const DEX_SEARCH_URL = "https://api.dexscreener.com/latest/dex/search?q=";
const DEX_BOOSTS_TOP = "https://api.dexscreener.com/token-boosts/top/v1";
const DEX_BOOSTS_LATEST = "https://api.dexscreener.com/token-boosts/latest/v1";
const DEX_PROFILES_LATEST = "https://api.dexscreener.com/token-profiles/latest/v1";

export const DEX_EXPAND_CHAINS = ["base", "solana", "ethereum"];
export const DEX_EXPAND_CHAIN_LIST = [...DEX_EXPAND_CHAINS, "all"];

const CHAIN_ALIASES = {
  eth: "ethereum",
  sol: "solana",
};

const GT_NETWORK = {
  base: "base",
  solana: "solana",
  ethereum: "eth",
};

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

function round(n, digits = 4) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function isEvmAddress(address) {
  return ADDRESS_RE.test(String(address || ""));
}

function isSolanaAddress(address) {
  return SOLANA_RE.test(String(address || ""));
}

function sameTokenAddress(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (left.startsWith("0x") || right.startsWith("0x")) return left.toLowerCase() === right.toLowerCase();
  return left === right;
}

export function normalizeExpandChain(raw, { allowAll = true, fallback = "all" } = {}) {
  const key = String(raw || fallback).trim().toLowerCase() || fallback;
  if (allowAll && key === "all") return "all";
  if (CHAIN_ALIASES[key]) return CHAIN_ALIASES[key];
  if (DEX_EXPAND_CHAINS.includes(key)) return key;
  return null;
}

export function parseLimit(raw, { fallback = 10, max = 25 } = {}) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(max, Math.floor(n));
}

export function parseMinLiquidityUsd(raw, fallback = 5000) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export function parseTradeSizeUsd(raw, fallback = 1000) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

export function detectLiquidityTarget(query = {}) {
  const token = String(query.token || query.address || "").trim();
  const chainRaw = String(query.chain || "").trim();
  if (!token) {
    return { status: 400, body: { error: "Provide ?token=<address> or ?address=<tokenAddress>" } };
  }
  if (chainRaw) {
    const chain = normalizeExpandChain(chainRaw, { allowAll: false, fallback: "" });
    if (!chain) {
      return { status: 400, body: { error: "Unknown chain", supportedChains: DEX_EXPAND_CHAINS } };
    }
    if (chain === "solana" && !isSolanaAddress(token)) {
      return { status: 400, body: { error: "token must be a Solana mint address" } };
    }
    if (chain !== "solana" && !isEvmAddress(token)) {
      return { status: 400, body: { error: "token must be a 0x token address" } };
    }
    return { token, chain, autoDetected: false };
  }
  if (isEvmAddress(token)) return { token, chain: "base", autoDetected: true };
  if (isSolanaAddress(token)) return { token, chain: "solana", autoDetected: true };
  return { status: 400, body: { error: "token must be a 0x token address or Solana mint" } };
}

export function estimatePriceImpactPct(tradeSizeUsd, liquidityUsd) {
  const trade = num(tradeSizeUsd);
  const liq = num(liquidityUsd);
  if (!(trade > 0) || !(liq > 0)) return null;
  const reserveInUsd = liq / 2;
  return round((100 * trade) / (reserveInUsd + trade), 4);
}

function ratio(buys, sells) {
  return sells > 0 ? round(buys / sells, 4) : null;
}

function geckoNetworkToChain(network) {
  if (network === "eth") return "ethereum";
  return network || null;
}

function chainFromGeckoId(id) {
  return geckoNetworkToChain(String(id || "").split("_")[0]);
}

function addressFromGeckoId(id) {
  const raw = String(id || "");
  const i = raw.indexOf("_");
  return i === -1 ? raw : raw.slice(i + 1);
}

function includedMap(payload) {
  const map = new Map();
  for (const item of Array.isArray(payload?.included) ? payload.included : []) {
    if (item?.id) map.set(item.id, item);
  }
  return map;
}

function geckoToken(rel, included) {
  const id = rel?.data?.id;
  const item = id ? included.get(id) : null;
  const attrs = item?.attributes || {};
  return {
    address: attrs.address || addressFromGeckoId(id) || null,
    symbol: attrs.symbol || null,
    name: attrs.name || null,
  };
}

export function mapGeckoPool(pool, included = new Map()) {
  const attrs = pool?.attributes || {};
  const rel = pool?.relationships || {};
  const chain = chainFromGeckoId(pool?.id) || geckoNetworkToChain(rel.network?.data?.id);
  const base = geckoToken(rel.base_token, included);
  const quote = geckoToken(rel.quote_token, included);
  const created = attrs.pool_created_at ? Date.parse(attrs.pool_created_at) : NaN;
  const buys24h = num(attrs.transactions?.h24?.buys);
  const sells24h = num(attrs.transactions?.h24?.sells);
  const buys1h = num(attrs.transactions?.h1?.buys);
  const sells1h = num(attrs.transactions?.h1?.sells);
  const name = String(attrs.name || "");
  const symbolFromName = name.includes(" / ") ? name.split(" / ")[0].trim() : name || null;
  return {
    pairAddress: attrs.address || addressFromGeckoId(pool?.id) || null,
    chain,
    dex: rel.dex?.data?.id || included.get(rel.dex?.data?.id)?.attributes?.name || null,
    tokenSymbol: base.symbol || symbolFromName,
    tokenAddress: base.address,
    tokenName: base.name,
    quoteSymbol: quote.symbol,
    quoteAddress: quote.address,
    priceUsd: attrs.base_token_price_usd != null && attrs.base_token_price_usd !== "" ? num(attrs.base_token_price_usd) : null,
    volume24hUsd: num(attrs.volume_usd?.h24) || null,
    volume1hUsd: num(attrs.volume_usd?.h1) || null,
    liquidityUsd: num(attrs.reserve_in_usd) || null,
    priceChange24hPct: attrs.price_change_percentage?.h24 != null ? num(attrs.price_change_percentage.h24) : null,
    priceChange1hPct: attrs.price_change_percentage?.h1 != null ? num(attrs.price_change_percentage.h1) : null,
    txns24h: { buys: buys24h, sells: sells24h, buySellRatio: ratio(buys24h, sells24h) },
    txns1h: { buys: buys1h, sells: sells1h, buySellRatio: ratio(buys1h, sells1h) },
    pairCreatedAt: Number.isFinite(created) ? new Date(created).toISOString() : null,
    pairAgeHours: Number.isFinite(created) ? round((Date.now() - created) / 3_600_000, 2) : null,
    source: "GeckoTerminal",
  };
}

export function mapDexScreenerPair(pair) {
  const buys24h = num(pair?.txns?.h24?.buys);
  const sells24h = num(pair?.txns?.h24?.sells);
  const buys1h = num(pair?.txns?.h1?.buys);
  const sells1h = num(pair?.txns?.h1?.sells);
  const created = typeof pair?.pairCreatedAt === "number" ? pair.pairCreatedAt : null;
  return {
    pairAddress: pair?.pairAddress || null,
    chain: pair?.chainId || null,
    dex: pair?.dexId || null,
    tokenSymbol: pair?.baseToken?.symbol || null,
    tokenAddress: pair?.baseToken?.address || null,
    tokenName: pair?.baseToken?.name || null,
    quoteSymbol: pair?.quoteToken?.symbol || null,
    quoteAddress: pair?.quoteToken?.address || null,
    priceUsd: pair?.priceUsd != null && pair.priceUsd !== "" ? num(pair.priceUsd) : null,
    volume24hUsd: num(pair?.volume?.h24) || null,
    volume1hUsd: num(pair?.volume?.h1) || null,
    liquidityUsd: num(pair?.liquidity?.usd) || null,
    priceChange24hPct: typeof pair?.priceChange?.h24 === "number" ? pair.priceChange.h24 : null,
    priceChange1hPct: typeof pair?.priceChange?.h1 === "number" ? pair.priceChange.h1 : null,
    txns24h: { buys: buys24h, sells: sells24h, buySellRatio: ratio(buys24h, sells24h) },
    txns1h: { buys: buys1h, sells: sells1h, buySellRatio: ratio(buys1h, sells1h) },
    pairCreatedAt: created ? new Date(created).toISOString() : null,
    pairAgeHours: created ? round((Date.now() - created) / 3_600_000, 2) : null,
    url: pair?.url || null,
    source: "DexScreener",
  };
}

export function newPairRiskFlags(row, minLiquidityUsd = 5000) {
  const flags = [];
  const liquidity = num(row?.liquidityUsd);
  const buys = num(row?.txns24h?.buys);
  const sells = num(row?.txns24h?.sells);
  const total = buys + sells;
  const buySell = sells > 0 ? buys / sells : buys > 0 ? Number.POSITIVE_INFINITY : null;
  if (liquidity > 0 && liquidity < Math.max(10000, minLiquidityUsd)) flags.push("low_liquidity");
  if (liquidity === 0) flags.push("missing_liquidity");
  if (row?.pairAgeHours != null && row.pairAgeHours < 1) flags.push("pair_under_1h");
  if (total >= 8 && buySell != null && buySell >= 4) flags.push("extreme_buy_skew");
  if (total >= 8 && buySell != null && buySell <= 0.25) flags.push("extreme_sell_skew");
  if (buys > 0 && sells === 0 && buys >= 5) flags.push("no_sells");
  if (row?.priceUsd == null) flags.push("missing_price");
  return flags;
}

function activityScore(row) {
  return num(row.volume24hUsd) + num(row.volume1hUsd) * 4 + (num(row.txns24h?.buys) + num(row.txns24h?.sells)) * 10;
}

function wantedChains(chain) {
  return chain === "all" ? DEX_EXPAND_CHAINS : [chain];
}

function geckoIncludeQuery() {
  return "include=base_token%2Cquote_token%2Cdex";
}

async function loadGecko(path) {
  const url = `${GT_BASE}${path}`;
  const ttlMs = /trending_pools/.test(path)
    ? CACHE_TTLS.trending
    : /new_pools/.test(path)
      ? CACHE_TTLS.newPairs
      : CACHE_TTLS.dex;
  return cachedJson(url, {
    headers: GT_HEADERS,
    timeoutMs: 8000,
    ttlMs,
  });
}

async function loadDex(url) {
  return cachedJson(url, { timeoutMs: 8000, ttlMs: CACHE_TTLS.dex });
}

function geckoPoolsFromPayload(payload) {
  const included = includedMap(payload);
  return (Array.isArray(payload?.data) ? payload.data : []).map((pool) => mapGeckoPool(pool, included));
}

async function geckoTrending(chain) {
  if (chain === "all") {
    try {
      const payload = await loadGecko(`/networks/trending_pools?page=1&${geckoIncludeQuery()}`);
      const rows = geckoPoolsFromPayload(payload).filter((row) => DEX_EXPAND_CHAINS.includes(row.chain));
      if (rows.length) return rows;
    } catch {
      // Fall through to per-network calls.
    }
    const pages = await Promise.all(
      DEX_EXPAND_CHAINS.map(async (name) => {
        try {
          const payload = await loadGecko(`/networks/${GT_NETWORK[name]}/trending_pools?page=1&${geckoIncludeQuery()}`);
          return geckoPoolsFromPayload(payload);
        } catch {
          return [];
        }
      })
    );
    return pages.flat();
  }
  const payload = await loadGecko(`/networks/${GT_NETWORK[chain]}/trending_pools?page=1&${geckoIncludeQuery()}`);
  return geckoPoolsFromPayload(payload);
}

async function geckoNewPools(chain) {
  if (chain === "all") {
    let succeeded = 0;
    const pages = await Promise.all(
      DEX_EXPAND_CHAINS.map(async (name) => {
        try {
          const payload = await loadGecko(`/networks/${GT_NETWORK[name]}/new_pools?page=1&${geckoIncludeQuery()}`);
          succeeded += 1;
          return geckoPoolsFromPayload(payload);
        } catch {
          return [];
        }
      })
    );
    const rows = pages.flat();
    if (rows.length) return rows;
    if (succeeded > 0) return rows;
    const payload = await loadGecko(`/networks/new_pools?page=1&${geckoIncludeQuery()}`);
    return geckoPoolsFromPayload(payload).filter((row) => DEX_EXPAND_CHAINS.includes(row.chain));
  }
  const payload = await loadGecko(`/networks/${GT_NETWORK[chain]}/new_pools?page=1&${geckoIncludeQuery()}`);
  return geckoPoolsFromPayload(payload);
}

async function geckoTokenPools(chain, token) {
  const payload = await loadGecko(
    `/networks/${GT_NETWORK[chain]}/tokens/${encodeURIComponent(token)}/pools?page=1&${geckoIncludeQuery()}`
  );
  return geckoPoolsFromPayload(payload);
}

async function dexPairsForToken(chain, token) {
  if (chain) {
    const data = await loadDex(`${DEX_TOKEN_PAIRS_URL}${encodeURIComponent(chain)}/${encodeURIComponent(token)}`);
    return Array.isArray(data) ? data : Array.isArray(data?.pairs) ? data.pairs : [];
  }
  const data = await loadDex(DEX_TOKENS_URL + encodeURIComponent(token));
  return Array.isArray(data?.pairs) ? data.pairs : [];
}

async function dexSearchPairs(query) {
  const data = await loadDex(DEX_SEARCH_URL + encodeURIComponent(query));
  return Array.isArray(data?.pairs) ? data.pairs : [];
}

async function dexList(url) {
  const data = await loadDex(url);
  return Array.isArray(data) ? data : [];
}

async function dexPairsForAddresses(addresses) {
  const unique = [...new Set(addresses.filter(Boolean))];
  const chunks = [];
  for (let i = 0; i < unique.length; i += 30) chunks.push(unique.slice(i, i + 30));
  const pages = await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const data = await loadDex(DEX_TOKENS_URL + chunk.map(encodeURIComponent).join(","));
        return Array.isArray(data?.pairs) ? data.pairs : [];
      } catch {
        return [];
      }
    })
  );
  return pages.flat();
}

function filterChain(rows, chain) {
  const wanted = new Set(wantedChains(chain));
  return rows.filter((row) => wanted.has(String(row.chain || "").toLowerCase()));
}

function dedupePairs(rows) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = `${row.chain || ""}:${String(row.pairAddress || "").toLowerCase()}`;
    if (!row.pairAddress || seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

async function dexScreenerTrending(chain) {
  let upstreamOk = false;
  const [boostsTop, boostsLatest] = await Promise.all([
    dexList(DEX_BOOSTS_TOP).then((rows) => {
      upstreamOk = true;
      return rows;
    }).catch(() => []),
    dexList(DEX_BOOSTS_LATEST).then((rows) => {
      upstreamOk = true;
      return rows;
    }).catch(() => []),
  ]);
  const wanted = new Set(wantedChains(chain));
  const addresses = [...boostsTop, ...boostsLatest]
    .filter((item) => wanted.has(String(item.chainId || "").toLowerCase()))
    .map((item) => item.tokenAddress)
    .filter(Boolean);
  let pairs = addresses.length ? await dexPairsForAddresses(addresses) : [];
  if (pairs.length) upstreamOk = true;
  if (pairs.length < 8) {
    const searches = await Promise.all(
      wantedChains(chain).map((name) =>
        dexSearchPairs(name)
          .then((rows) => {
            upstreamOk = true;
            return rows;
          })
          .catch(() => [])
      )
    );
    pairs = pairs.concat(searches.flat());
  }
  if (!upstreamOk) throw new Error("DexScreener trending data unavailable");
  return filterChain(pairs.map(mapDexScreenerPair), chain);
}

async function dexScreenerNewPairs(chain) {
  let upstreamOk = false;
  const [profiles, boosts] = await Promise.all([
    dexList(DEX_PROFILES_LATEST).then((rows) => {
      upstreamOk = true;
      return rows;
    }).catch(() => []),
    dexList(DEX_BOOSTS_LATEST).then((rows) => {
      upstreamOk = true;
      return rows;
    }).catch(() => []),
  ]);
  const wanted = new Set(wantedChains(chain));
  const addresses = [...profiles, ...boosts]
    .filter((item) => wanted.has(String(item.chainId || "").toLowerCase()))
    .map((item) => item.tokenAddress)
    .filter(Boolean);
  let pairs = addresses.length ? await dexPairsForAddresses(addresses) : [];
  if (pairs.length) upstreamOk = true;
  if (!pairs.length) {
    const searches = await Promise.all(
      wantedChains(chain).map((name) =>
        dexSearchPairs(name)
          .then((rows) => {
            upstreamOk = true;
            return rows;
          })
          .catch(() => [])
      )
    );
    pairs = searches.flat();
  }
  if (!upstreamOk) throw new Error("DexScreener new pair data unavailable");
  return filterChain(pairs.map(mapDexScreenerPair), chain);
}

function unavailable(detail) {
  return {
    status: 502,
    body: {
      error: "Could not load DEX data right now",
      detail: detail || "GeckoTerminal and DexScreener were unavailable.",
    },
  };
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
        let rows = [];
        let source = "GeckoTerminal";
        let geckoError = null;
        try {
          rows = await geckoTrending(chain);
        } catch (err) {
          geckoError = err;
        }
        if (!rows.length) {
          try {
            rows = await dexScreenerTrending(chain);
            source = "DexScreener";
          } catch (err) {
            if (geckoError) throw geckoError;
            throw err;
          }
        }
        rows = dedupePairs(filterChain(rows, chain))
          .sort((a, b) => activityScore(b) - activityScore(a))
          .slice(0, limit)
          .map((row, index) => ({ rank: index + 1, ...row }));
        if (!rows.length) {
          const err = new Error("No trending DEX pairs available");
          err.status = 502;
          throw err;
        }
        return {
          tool: "DEX trending pairs",
          chain,
          limit,
          count: rows.length,
          pairs: rows,
          source,
          checkedAt: new Date().toISOString(),
          note: "Market data only, not financial advice. Ranked by 24h/1h volume and transaction activity.",
        };
      },
      { ttlMs: CACHE_TTLS.trending }
    );
    return { status: 200, body };
  } catch (err) {
    return unavailable(String(err.message || err));
  }
}

function pairInvolvesToken(pair, token) {
  return sameTokenAddress(pair.baseToken?.address, token) || sameTokenAddress(pair.quoteToken?.address, token);
}

function orientDexPair(pair, token) {
  const mapped = mapDexScreenerPair(pair);
  if (sameTokenAddress(pair.quoteToken?.address, token) && !sameTokenAddress(pair.baseToken?.address, token)) {
    mapped.tokenSymbol = pair.quoteToken?.symbol || mapped.tokenSymbol;
    mapped.tokenAddress = pair.quoteToken?.address || mapped.tokenAddress;
    mapped.tokenName = pair.quoteToken?.name || mapped.tokenName;
    mapped.quoteSymbol = pair.baseToken?.symbol || mapped.quoteSymbol;
    mapped.quoteAddress = pair.baseToken?.address || mapped.quoteAddress;
  }
  return mapped;
}

export async function tokenLiquidity(query = {}) {
  const target = detectLiquidityTarget(query);
  if (target.status) return target;
  const tradeSizeUsd = parseTradeSizeUsd(query.tradeSizeUsd);
  if (tradeSizeUsd === null) {
    return { status: 400, body: { error: "tradeSizeUsd must be a positive number" } };
  }

  const cacheKey = `dex-expand:liquidity:${target.chain}:${isEvmAddress(target.token) ? target.token.toLowerCase() : target.token}:${tradeSizeUsd}`;
  try {
    const body = await cachedCompute(
      cacheKey,
      async () => {
        let rows = [];
        let source = "DexScreener";
        let dexError = null;
        try {
          const pairs = await dexPairsForToken(target.chain, target.token);
          rows = pairs
            .filter((pair) => String(pair.chainId || "").toLowerCase() === target.chain)
            .filter((pair) => pairInvolvesToken(pair, target.token))
            .map((pair) => orientDexPair(pair, target.token));
        } catch (err) {
          dexError = err;
        }
        if (!rows.length) {
          try {
            rows = (await geckoTokenPools(target.chain, target.token)).map((row) => {
              if (sameTokenAddress(row.quoteAddress, target.token) && !sameTokenAddress(row.tokenAddress, target.token)) {
                return {
                  ...row,
                  tokenSymbol: row.quoteSymbol,
                  tokenAddress: row.quoteAddress,
                  quoteSymbol: row.tokenSymbol,
                  quoteAddress: row.tokenAddress,
                };
              }
              return row;
            });
            source = "GeckoTerminal";
          } catch (err) {
            if (dexError) throw dexError;
            throw err;
          }
        }
        rows = dedupePairs(rows).sort((a, b) => num(b.liquidityUsd) - num(a.liquidityUsd));
        if (!rows.length) {
          const err = new Error("No DEX pools found for this token.");
          err.status = 404;
          err.body = { error: "No DEX pools found for this token.", token: target.token, chain: target.chain };
          throw err;
        }

        const totalLiquidityUsd = rows.reduce((sum, row) => sum + num(row.liquidityUsd), 0);
        const top = rows[0];
        const buys1h = rows.reduce((sum, row) => sum + num(row.txns1h?.buys), 0);
        const sells1h = rows.reduce((sum, row) => sum + num(row.txns1h?.sells), 0);
        const buys24h = rows.reduce((sum, row) => sum + num(row.txns24h?.buys), 0);
        const sells24h = rows.reduce((sum, row) => sum + num(row.txns24h?.sells), 0);
        const tokenSymbol = top.tokenSymbol;
        const tokenName = top.tokenName;

        return {
          tool: "DEX liquidity depth",
          chain: target.chain,
          token: target.token,
          autoDetected: target.autoDetected,
          tokenSymbol,
          tokenName,
          tradeSizeUsd,
          poolCount: rows.length,
          totalLiquidityUsd: round(totalLiquidityUsd, 2),
          totalVolume24hUsd: round(rows.reduce((sum, row) => sum + num(row.volume24hUsd), 0), 2),
          liquidityConcentrationPct: totalLiquidityUsd > 0 ? round((100 * num(top.liquidityUsd)) / totalLiquidityUsd, 2) : null,
          buySellRatio1h: ratio(buys1h, sells1h),
          buySellRatio24h: ratio(buys24h, sells24h),
          txns1h: { buys: buys1h, sells: sells1h },
          txns24h: { buys: buys24h, sells: sells24h },
          topPools: rows.slice(0, 10).map((row) => ({
            dex: row.dex,
            pairAddress: row.pairAddress,
            quoteSymbol: row.quoteSymbol,
            liquidityUsd: row.liquidityUsd,
            volume24hUsd: row.volume24hUsd,
            volume1hUsd: row.volume1hUsd,
            priceUsd: row.priceUsd,
            txns24h: row.txns24h,
            txns1h: row.txns1h,
          })),
          slippage: {
            tradeSizeUsd,
            model: "constant-product",
            deepestPoolLiquidityUsd: top.liquidityUsd,
            deepestPoolImpactPct: estimatePriceImpactPct(tradeSizeUsd, top.liquidityUsd),
            aggregatedLiquidityImpactPct: estimatePriceImpactPct(tradeSizeUsd, totalLiquidityUsd),
            note: "Heuristic only. Assumes a 50/50 constant-product pool and ignores fees, concentrated liquidity, and routing.",
          },
          source,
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
        let rows = [];
        let source = "GeckoTerminal";
        let geckoError = null;
        let loaded = false;
        try {
          rows = await geckoNewPools(chain);
          loaded = true;
        } catch (err) {
          geckoError = err;
        }
        if (!loaded) {
          try {
            rows = await dexScreenerNewPairs(chain);
            source = "DexScreener";
            loaded = true;
          } catch (err) {
            if (geckoError) throw geckoError;
            throw err;
          }
        }
        const pairs = dedupePairs(filterChain(rows, chain))
          .filter((row) => num(row.liquidityUsd) >= minLiquidityUsd)
          .sort((a, b) => {
            const ageA = a.pairAgeHours == null ? Number.POSITIVE_INFINITY : a.pairAgeHours;
            const ageB = b.pairAgeHours == null ? Number.POSITIVE_INFINITY : b.pairAgeHours;
            if (ageA !== ageB) return ageA - ageB;
            return num(b.volume24hUsd) - num(a.volume24hUsd);
          })
          .slice(0, limit)
          .map((row) => ({
            ...row,
            riskFlags: newPairRiskFlags(row, minLiquidityUsd),
          }));
        return {
          tool: "DEX new pairs",
          chain,
          minLiquidityUsd,
          limit,
          count: pairs.length,
          pairs,
          source,
          checkedAt: new Date().toISOString(),
          note: "Fresh pool market data only, not financial advice. Risk flags are liquidity and flow heuristics, not a full audit.",
        };
      },
      { ttlMs: CACHE_TTLS.newPairs }
    );
    return { status: 200, body };
  } catch (err) {
    return unavailable(String(err.message || err));
  }
}
