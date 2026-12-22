// Composite token audit: safety, DEX health, price, and holder/launch signals.
// Optional upstreams degrade independently. Core data failure returns 5xx.

import { cachedJson, CACHE_TTLS } from "./cache.mjs";
import {
  auditToken,
  detectAuditChain,
  isEvmAddress,
  isSolanaAddress,
  marketFromPair,
} from "./audit.mjs";
import { launchFlags } from "./launches.mjs";

const GOPLUS_TOKEN_URL = "https://api.gopluslabs.io/api/v1/token_security/";
const DEX_TOKEN_PAIRS = "https://api.dexscreener.com/token-pairs/v1/";
const DEX_TOKENS = "https://api.dexscreener.com/latest/dex/tokens/";
const LLAMA_COINS_URL = "https://coins.llama.fi/prices/current/";

const EVM_CHAIN_IDS = {
  ethereum: 1,
  bsc: 56,
  base: 8453,
  arbitrum: 42161,
  polygon: 137,
};

const CHAIN_ALIASES = {
  eth: "ethereum",
  bnb: "bsc",
  matic: "polygon",
  sol: "solana",
};

const SUPPORTED_CHAINS = ["base", "solana", "ethereum", "bsc", "arbitrum", "polygon"];

const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

function sameTokenAddress(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (left.startsWith("0x") || right.startsWith("0x")) return left.toLowerCase() === right.toLowerCase();
  return left === right;
}

export function detectDeepAuditTarget(query = {}) {
  const token = String(query.token || query.address || "").trim();
  const chainRaw = String(query.chain || "").trim().toLowerCase();
  if (!token) return { error: "token is required", status: 400 };

  if (!chainRaw) {
    const detected = detectAuditChain(token);
    if (detected.error) return detected;
    return { chain: detected.chain, token, autoDetected: true };
  }

  const chain = CHAIN_ALIASES[chainRaw] || chainRaw;
  if (!SUPPORTED_CHAINS.includes(chain)) {
    return { error: "Unknown chain", supportedChains: SUPPORTED_CHAINS, status: 400 };
  }
  if (chain === "solana") {
    if (!isSolanaAddress(token)) {
      return { error: "token must be a Solana mint when chain=solana", status: 400 };
    }
  } else if (!isEvmAddress(token)) {
    return { error: "token must be a 0x address on EVM chains", status: 400 };
  }
  return { chain, token, autoDetected: false };
}

function pickBestPair(pairs, chain, token) {
  const list = Array.isArray(pairs) ? pairs : [];
  const onChain = list.filter((p) => String(p.chainId || "").toLowerCase() === chain);
  const involved = onChain.filter(
    (p) => sameTokenAddress(p.baseToken?.address, token) || sameTokenAddress(p.quoteToken?.address, token)
  );
  const pool = (involved.length ? involved : onChain).slice();
  pool.sort((a, b) => num(b.liquidity?.usd) - num(a.liquidity?.usd));
  return pool[0] || null;
}

async function loadDexPairs(chain, token) {
  try {
    const data = await cachedJson(`${DEX_TOKEN_PAIRS}${encodeURIComponent(chain)}/${encodeURIComponent(token)}`, {
      ttlMs: CACHE_TTLS.dex,
    });
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.pairs)) return data.pairs;
  } catch {
    // fall through to the multi-chain tokens endpoint
  }
  const data = await cachedJson(DEX_TOKENS + encodeURIComponent(token), { ttlMs: CACHE_TTLS.dex });
  return Array.isArray(data?.pairs) ? data.pairs : [];
}

function llamaCoinPath(coinId) {
  const i = String(coinId).indexOf(":");
  if (i === -1) return encodeURIComponent(coinId);
  return `${encodeURIComponent(coinId.slice(0, i))}:${encodeURIComponent(coinId.slice(i + 1))}`;
}

async function loadPrice(chain, token, pair) {
  const llamaId = `${chain}:${chain === "solana" ? token : token.toLowerCase()}`;
  let llama = null;
  try {
    const data = await cachedJson(LLAMA_COINS_URL + llamaCoinPath(llamaId), { ttlMs: CACHE_TTLS.price });
    const coins = data && data.coins ? data.coins : {};
    llama = coins[llamaId] || coins[Object.keys(coins)[0]] || null;
  } catch {
    llama = null;
  }
  const dexPrice = pair && pair.priceUsd != null && pair.priceUsd !== "" ? num(pair.priceUsd) : null;
  if (llama && typeof llama.price === "number") {
    return {
      ok: true,
      priceUsd: llama.price,
      symbol: llama.symbol || pair?.baseToken?.symbol || null,
      change24hPct: pair && typeof pair.priceChange?.h24 === "number" ? pair.priceChange.h24 : null,
      source: pair ? "DefiLlama Coins + DexScreener" : "DefiLlama Coins",
    };
  }
  if (dexPrice != null) {
    return {
      ok: true,
      priceUsd: dexPrice,
      symbol: pair?.baseToken?.symbol || null,
      change24hPct: pair && typeof pair.priceChange?.h24 === "number" ? pair.priceChange.h24 : null,
      source: "DexScreener",
    };
  }
  return { ok: false, error: "Price not found for this token." };
}

async function loadSafety(chain, token) {
  if (chain === "base" || chain === "solana") {
    const result = await auditToken({ token, chain });
    if (result.status !== 200) {
      const err = new Error(result.body?.error || "Safety audit failed");
      err.status = result.status;
      err.body = result.body;
      throw err;
    }
    return { ok: true, ...result.body };
  }

  const chainId = EVM_CHAIN_IDS[chain];
  const data = await cachedJson(`${GOPLUS_TOKEN_URL}${chainId}?contract_addresses=${token}`, {
    ttlMs: CACHE_TTLS.safety,
  });
  const result = data && data.result ? data.result : {};
  const t = result[token.toLowerCase()] || result[token] || null;
  if (!t) {
    return { ok: false, error: "No security data for this token on this chain yet.", chain, token };
  }
  return {
    ok: true,
    tool: "Coin safety check",
    chain,
    token,
    raw: {
      honeypot: String(t.is_honeypot) === "1",
      buyTax: t.buy_tax ?? null,
      sellTax: t.sell_tax ?? null,
      mintable: String(t.is_mintable) === "1",
      holderCount: t.holder_count ? Number(t.holder_count) : null,
    },
    holders: {
      holderCount: t.holder_count ? Number(t.holder_count) : null,
      topHolders: Array.isArray(t.holders)
        ? t.holders.slice(0, 5).map((h) => ({
            address: h.address || null,
            percent: Math.round(num(h.percent) * 1000) / 10,
          }))
        : [],
    },
    flags: {
      honeypot: String(t.is_honeypot) === "1",
      mintable: String(t.is_mintable) === "1",
    },
    source: "GoPlus Token Security",
  };
}

function sectionError(reason) {
  return { ok: false, error: String(reason?.message || reason || "upstream failed") };
}

function pairHealth(market) {
  const flags = [];
  if (market.liquidityUsd != null && market.liquidityUsd < 10000) flags.push("thin_liquidity");
  else if (market.liquidityUsd != null && market.liquidityUsd < 25000) flags.push("modest_liquidity");
  if ((market.volume24hUsd || 0) === 0) flags.push("no_24h_volume");
  const ratio = market.txns24h?.buySellRatio;
  if (ratio != null && ratio < 0.6) flags.push("sell_pressure");
  if (market.pairAgeHours != null && market.pairAgeHours < 24) flags.push("pair_under_24h");
  return flags;
}

function scoreFromSignals({ safety, dex, price, launches }) {
  const riskFlags = [];
  let score = 8;

  if (safety?.ok) {
    if (safety.riskLevel === "CRITICAL") {
      score += 45;
      riskFlags.push("safety_critical");
    } else if (safety.riskLevel === "HIGH") {
      score += 30;
      riskFlags.push("safety_high");
    } else if (safety.riskLevel === "MEDIUM") {
      score += 15;
      riskFlags.push("safety_medium");
    }
    if (safety.flags?.honeypot) {
      score += 25;
      riskFlags.push("honeypot");
    }
    if (safety.flags?.mintAuthorityActive) {
      score += 20;
      riskFlags.push("mint_authority");
    }
    if (safety.flags?.freezeAuthorityActive) {
      score += 20;
      riskFlags.push("freeze_authority");
    }
    for (const flag of safety.redFlags || []) {
      if (!riskFlags.includes(flag)) riskFlags.push(flag);
    }
  } else {
    score += 12;
    riskFlags.push("safety_unavailable");
  }

  const liquidity = dex?.market?.liquidityUsd ?? safety?.market?.liquidityUsd ?? null;
  if (liquidity != null && liquidity < 10000) {
    score += 18;
    riskFlags.push("thin_liquidity");
  } else if (liquidity != null && liquidity < 25000) {
    score += 8;
    riskFlags.push("modest_liquidity");
  }

  if (launches?.recentLaunch) {
    score += 10;
    riskFlags.push("recent_launch");
  }
  if (Array.isArray(launches?.flags)) {
    for (const flag of launches.flags) {
      if (!riskFlags.includes(flag)) riskFlags.push(flag);
    }
  }

  const top10 = safety?.holders?.top10HoldersPct;
  if (typeof top10 === "number" && top10 > 50) {
    score += 15;
    riskFlags.push("holder_concentration");
  } else if (typeof top10 === "number" && top10 > 30) {
    score += 8;
    riskFlags.push("elevated_holder_concentration");
  }

  if (price && price.ok === false) {
    score += 5;
    riskFlags.push("price_unavailable");
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const verdict = score >= 70 ? "SKIP" : score >= 35 ? "CAUTION" : "PASS";
  return { riskScore: score, riskFlags, verdict };
}

function summaryFor(verdict, chain, degraded) {
  const suffix = degraded ? " One or more optional upstreams failed; remaining sections are still usable." : "";
  if (verdict === "SKIP") return `Composite screen says skip this ${chain} token.${suffix} Not financial advice.`;
  if (verdict === "CAUTION") return `Composite screen found warnings on ${chain}. Review the flags before trading.${suffix} Not financial advice.`;
  return `Composite screen found lower observed risk on ${chain}.${suffix} Still do your own research.`;
}

export async function deepAudit(query = {}, deps = {}) {
  const detected = detectDeepAuditTarget(query);
  if (detected.error) {
    return { status: detected.status, body: { error: detected.error, supportedChains: detected.supportedChains } };
  }

  const { chain, token, autoDetected } = detected;
  const loadPairs = deps.loadDexPairs || loadDexPairs;
  const safetyLoader = deps.loadSafety || loadSafety;
  const priceLoader = deps.loadPrice || loadPrice;

  const [pairsSettled, safetySettled, priceSettled] = await Promise.allSettled([
    loadPairs(chain, token),
    safetyLoader(chain, token),
    priceLoader(chain, token, null),
  ]);

  let pairs = [];
  let dexLoadError = null;
  if (pairsSettled.status === "fulfilled") pairs = pairsSettled.value || [];
  else dexLoadError = pairsSettled.reason;
  const pair = pickBestPair(pairs, chain, token);
  const market = marketFromPair(pair);

  const safety = safetySettled.status === "fulfilled" ? safetySettled.value : sectionError(safetySettled.reason);
  let price = priceSettled.status === "fulfilled" ? priceSettled.value : sectionError(priceSettled.reason);
  if ((!price || price.ok === false) && pair && pair.priceUsd) {
    price = {
      ok: true,
      priceUsd: num(pair.priceUsd),
      symbol: pair.baseToken?.symbol || null,
      change24hPct: typeof pair.priceChange?.h24 === "number" ? pair.priceChange.h24 : null,
      source: "DexScreener",
    };
  }

  const dex = dexLoadError
    ? sectionError(dexLoadError)
    : pair
      ? {
          ok: true,
          poolCount: pairs.filter((p) => String(p.chainId || "").toLowerCase() === chain).length,
          market,
          pairHealth: pairHealth(market),
          source: "DexScreener",
        }
      : { ok: false, error: "No DexScreener pools found for this token." };

  const launches = pair
    ? {
        ok: true,
        pairAgeHours: market.pairAgeHours,
        pairCreatedAt: market.pairCreatedAt,
        recentLaunch: market.pairAgeHours != null && market.pairAgeHours < 24,
        flags: launchFlags(pair, {}),
        source: "DexScreener pair age and flow heuristics",
      }
    : { ok: false, error: "No pair data available for launch signals." };

  const holders = safety?.ok
    ? { ok: true, ...(safety.holders || {}), source: safety.sources || safety.source || null }
    : { ok: false, error: safety?.error || "Holder data unavailable." };

  const safetyOk = Boolean(safety?.ok);
  const marketOk = Boolean(dex?.ok || price?.ok);
  if (!safetyOk && !marketOk) {
    const detail = [safety?.error, dex?.error, price?.error].filter(Boolean).join("; ");
    return {
      status: 502,
      body: {
        error: "Could not load core audit data right now",
        detail: detail || "Safety, DEX, and price upstreams were unavailable.",
        chain,
        token,
      },
    };
  }

  const degraded = !safetyOk || !dex?.ok || !price?.ok;
  const { riskScore, riskFlags, verdict } = scoreFromSignals({ safety, dex, price, launches });

  return {
    status: 200,
    body: {
      tool: "Deep token audit",
      chain,
      token,
      autoDetected,
      checkedAt: new Date().toISOString(),
      verdict,
      riskScore,
      riskFlags,
      summary: summaryFor(verdict, chain, degraded),
      degraded,
      safety,
      dex,
      price,
      holders,
      launches,
      sources: ["DexScreener", "DefiLlama Coins", chain === "solana" ? "RugCheck" : "GoPlus Token Security"],
      note: "Composite market and safety screen only, not financial advice. Optional upstream failures are isolated to their section.",
    },
  };
}
