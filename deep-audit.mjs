// Composite token audit from on-chain safety, DEX, price, and holder signals.

import { auditToken, detectAuditChain, isEvmAddress, isSolanaAddress, marketFromPair } from "./audit.mjs";
import { launchFlags } from "./launches.mjs";
import { findTokenPools, inspectSolanaMint, priceTokenOnChain, readChainlinkUsd } from "./onchain.mjs";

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

async function loadDexPairs(chain, token) {
  if (chain === "solana") return [];
  return findTokenPools(chain, token);
}

async function loadPrice(chain, token) {
  if (chain === "solana") {
    if (token === "So11111111111111111111111111111111111111112") {
      const feed = await readChainlinkUsd("SOL");
      if (feed) return { ok: true, priceUsd: feed.priceUsd, symbol: "SOL", source: feed.source };
    }
    return { ok: false, error: "No on-chain USD price for this Solana mint." };
  }
  try {
    const priced = await priceTokenOnChain(chain, token);
    return { ok: true, priceUsd: priced.priceUsd, symbol: priced.symbol, source: priced.source };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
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
  const result = await auditToken({ token: token, chain: "base" }).catch(() => null);
  void result;
  const { inspectEvmToken } = await import("./onchain.mjs");
  const { judgeBaseAudit } = await import("./audit.mjs");
  const inspection = await inspectEvmToken(chain, token);
  const pair = inspection.pools?.[0] || null;
  return { ok: true, ...judgeBaseAudit(inspection, pair), chain, token };
}

function sectionError(reason) {
  return { ok: false, error: String(reason?.message || reason || "upstream failed") };
}

function pairHealth(market) {
  const flags = [];
  if (market.liquidityUsd != null && market.liquidityUsd < 10000) flags.push("thin_liquidity");
  else if (market.liquidityUsd != null && market.liquidityUsd < 25000) flags.push("modest_liquidity");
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

  const top10 = safety?.holders?.top10HoldersPct;
  if (typeof top10 === "number" && top10 > 50) {
    score += 15;
    riskFlags.push("holder_concentration");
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
  const suffix = degraded ? " One or more optional on-chain reads failed; remaining sections are still usable." : "";
  if (verdict === "SKIP") return `Automated on-chain data screen verdict SKIP for this ${chain} token.${suffix} Not financial or investment advice.`;
  if (verdict === "CAUTION") return `Automated on-chain data screen found warnings on ${chain}.${suffix} Not financial or investment advice.`;
  return `Automated on-chain data screen found lower observed risk on ${chain}.${suffix} Not financial or investment advice.`;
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
  const pair = pairs[0] || null;
  const market = marketFromPair(pair);

  const safety = safetySettled.status === "fulfilled" ? safetySettled.value : sectionError(safetySettled.reason);
  let price = priceSettled.status === "fulfilled" ? priceSettled.value : sectionError(priceSettled.reason);

  const dex = dexLoadError
    ? sectionError(dexLoadError)
    : pair
      ? {
          ok: true,
          poolCount: pairs.length,
          market,
          pairHealth: pairHealth(market),
          source: "On-chain DEX factory and pool reads",
        }
      : { ok: chain === "solana", error: chain === "solana" ? undefined : "No on-chain pools found for this token.", market };

  if (chain === "solana" && dex.ok) {
    dex.ok = true;
    dex.source = "Solana JSON-RPC mint account";
    dex.error = undefined;
  }

  const launches = {
    ok: true,
    pairAgeHours: market.pairAgeHours,
    pairCreatedAt: market.pairCreatedAt,
    recentLaunch: false,
    flags: pair ? launchFlags(pair, {}) : [],
    source: "On-chain pool metadata",
  };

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
        detail: detail || "Safety, DEX, and price on-chain reads were unavailable.",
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
      sources: ["public JSON-RPC", "Chainlink", chain === "solana" ? "SPL mint account" : "on-chain DEX pools"],
      note: "Automated on-chain data screen only, not financial or investment advice. Optional read failures are isolated to their section.",
    },
  };
}

void inspectSolanaMint;
void num;
