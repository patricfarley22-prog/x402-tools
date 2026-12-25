// One-shot Solana + Base token safety/rug audit using free public APIs.

import { CACHE_TTLS, cachedJson } from "./cache.mjs";

export const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
export const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const GOPLUS_URL = "https://api.gopluslabs.io/api/v1/token_security/8453?contract_addresses=";
const RUGCHECK_URL = "https://api.rugcheck.xyz/v1/tokens/";
const DEX_TOKEN_PAIRS = "https://api.dexscreener.com/token-pairs/v1/";
const DEX_TOKENS = "https://api.dexscreener.com/latest/dex/tokens/";

const DEAD = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
]);

const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};
const pct = (v) => Math.round(num(v) * 1000) / 10;
const yes = (v) => String(v) === "1";

export function isEvmAddress(address) {
  return ADDRESS_RE.test(String(address || ""));
}
export function isSolanaAddress(address) {
  return SOLANA_RE.test(String(address || ""));
}

export function detectAuditChain(token, chainRaw) {
  const tokenRaw = String(token || "").trim();
  const chain = String(chainRaw || "").trim().toLowerCase();
  if (!tokenRaw) {
    return { error: "token is required", status: 400 };
  }

  let detected = null;
  if (isEvmAddress(tokenRaw)) detected = "base";
  else if (isSolanaAddress(tokenRaw)) detected = "solana";
  else return { error: "token must be a 0x Base address or a Solana mint", status: 400 };

  if (!chain) return { chain: detected, token: tokenRaw, autoDetected: true };

  const alias = chain === "sol" ? "solana" : chain === "eth" ? "base" : chain;
  if (alias !== "base" && alias !== "solana") {
    return { error: "Unknown chain", supportedChains: ["base", "solana"], status: 400 };
  }
  if (alias === "base" && !isEvmAddress(tokenRaw)) {
    return { error: "token must be a 0x address when chain=base", status: 400 };
  }
  if (alias === "solana" && !isSolanaAddress(tokenRaw)) {
    return { error: "token must be a Solana mint when chain=solana", status: 400 };
  }
  return { chain: alias, token: tokenRaw, autoDetected: false };
}

function pickBestPair(pairs, chain, token) {
  const list = Array.isArray(pairs) ? pairs : [];
  const same = (a, b) => {
    const left = String(a || "");
    const right = String(b || "");
    if (left.startsWith("0x") || right.startsWith("0x")) return left.toLowerCase() === right.toLowerCase();
    return left === right;
  };
  const onChain = list.filter((p) => String(p.chainId || "").toLowerCase() === chain);
  const involved = onChain.filter(
    (p) => same(p.baseToken?.address, token) || same(p.quoteToken?.address, token)
  );
  const pool = (involved.length ? involved : onChain).slice();
  pool.sort((a, b) => num(b.liquidity?.usd) - num(a.liquidity?.usd));
  return pool[0] || null;
}

export function marketFromPair(pair) {
  if (!pair) {
    return {
      pairAddress: null,
      dexId: null,
      url: null,
      priceUsd: null,
      liquidityUsd: null,
      volume24hUsd: null,
      pairAgeHours: null,
      pairCreatedAt: null,
      txns24h: { buys: 0, sells: 0, buySellRatio: null },
      fdv: null,
      marketCap: null,
    };
  }
  const created = typeof pair.pairCreatedAt === "number" ? pair.pairCreatedAt : null;
  const buys = num(pair.txns?.h24?.buys);
  const sells = num(pair.txns?.h24?.sells);
  return {
    pairAddress: pair.pairAddress || null,
    dexId: pair.dexId || null,
    url: pair.url || null,
    priceUsd: pair.priceUsd != null && pair.priceUsd !== "" ? num(pair.priceUsd) : null,
    liquidityUsd: num(pair.liquidity?.usd) || null,
    volume24hUsd: num(pair.volume?.h24) || null,
    pairAgeHours: created ? Math.round(((Date.now() - created) / 3_600_000) * 10) / 10 : null,
    pairCreatedAt: created ? new Date(created).toISOString() : null,
    txns24h: {
      buys,
      sells,
      buySellRatio: sells > 0 ? Math.round((buys / sells) * 10000) / 10000 : null,
    },
    fdv: pair.fdv ?? null,
    marketCap: pair.marketCap ?? null,
    baseToken: pair.baseToken
      ? { address: pair.baseToken.address || null, name: pair.baseToken.name || null, symbol: pair.baseToken.symbol || null }
      : null,
    quoteToken: pair.quoteToken
      ? { address: pair.quoteToken.address || null, name: pair.quoteToken.name || null, symbol: pair.quoteToken.symbol || null }
      : null,
  };
}

function riskFromFlags(redFlags, warnings) {
  if (redFlags.length >= 3) return "CRITICAL";
  if (redFlags.length) return "HIGH";
  if (warnings.length) return "MEDIUM";
  return "LOW";
}

function summaryFor(level, chain) {
  if (level === "CRITICAL") return `Critical risk on ${chain}: multiple rug or honeypot signals. Do not trade.`;
  if (level === "HIGH") return `High risk on ${chain}: at least one serious safety flag. Skip unless you fully understand the risk.`;
  if (level === "MEDIUM") return `Medium risk on ${chain}: no deal-breaker, but warnings need a closer look.`;
  return `Lower observed risk on ${chain}. This is a screen, not a guarantee. Still do your own research.`;
}

export function judgeBaseAudit(goplus, pair) {
  const t = goplus || {};
  const redFlags = [];
  const warnings = [];
  const goodSigns = [];

  if (yes(t.is_honeypot)) redFlags.push("Honeypot: selling may be blocked.");
  if (yes(t.cannot_sell_all)) redFlags.push("Holders cannot sell their whole bag.");
  const buyTax = pct(t.buy_tax);
  const sellTax = pct(t.sell_tax);
  if (sellTax > 10 || buyTax > 10) redFlags.push(`High tax: buy ${buyTax}%, sell ${sellTax}%.`);
  else if (sellTax > 5 || buyTax > 5) warnings.push(`Tax: buy ${buyTax}%, sell ${sellTax}%.`);
  else if (t.buy_tax !== undefined || t.sell_tax !== undefined) goodSigns.push(`Low tax: buy ${buyTax}%, sell ${sellTax}%.`);

  if (yes(t.hidden_owner)) redFlags.push("Hidden owner.");
  if (yes(t.can_take_back_ownership)) redFlags.push("Owner can take back control.");
  if (yes(t.slippage_modifiable)) redFlags.push("Owner can change the tax.");
  if (yes(t.transfer_pausable)) warnings.push("Owner can pause trading.");
  if (yes(t.is_blacklisted)) warnings.push("Has a blacklist.");
  if (yes(t.is_mintable)) warnings.push("More tokens can be minted.");
  if (yes(t.is_proxy)) warnings.push("Upgradeable proxy contract.");
  if (t.is_open_source !== undefined && !yes(t.is_open_source)) redFlags.push("Contract code is not verified.");

  const holders = Array.isArray(t.holders) ? t.holders : [];
  const realHolders = holders.filter(
    (h) => !DEAD.has(String(h.address || "").toLowerCase()) && !yes(h.is_locked)
  );
  const top10 = Math.round(realHolders.slice(0, 10).reduce((s, h) => s + num(h.percent), 0) * 1000) / 10;
  if (holders.length) {
    if (top10 > 50) redFlags.push(`Top 10 wallets hold ${top10}%.`);
    else if (top10 > 30) warnings.push(`Top 10 wallets hold ${top10}%.`);
    else goodSigns.push(`Top 10 wallets hold ${top10}%.`);
  }

  const market = marketFromPair(pair);
  if (market.liquidityUsd != null && market.liquidityUsd < 10000) {
    redFlags.push(`Thin liquidity: $${Math.round(market.liquidityUsd)}.`);
  } else if (market.liquidityUsd != null && market.liquidityUsd < 25000) {
    warnings.push(`Modest liquidity: $${Math.round(market.liquidityUsd)}.`);
  } else if (market.liquidityUsd != null) {
    goodSigns.push(`Liquidity about $${Math.round(market.liquidityUsd)}.`);
  }

  const riskLevel = riskFromFlags(redFlags, warnings);
  return {
    riskLevel,
    summary: summaryFor(riskLevel, "Base"),
    flags: {
      honeypot: yes(t.is_honeypot),
      cannotSellAll: yes(t.cannot_sell_all),
      buyTaxPct: t.buy_tax !== undefined ? buyTax : null,
      sellTaxPct: t.sell_tax !== undefined ? sellTax : null,
      mintable: yes(t.is_mintable),
      hiddenOwner: yes(t.hidden_owner),
      proxy: yes(t.is_proxy),
      openSource: t.is_open_source === undefined ? null : yes(t.is_open_source),
    },
    holders: {
      holderCount: t.holder_count ? Number(t.holder_count) : null,
      top10HoldersPct: holders.length ? top10 : null,
      topHolders: realHolders.slice(0, 5).map((h) => ({
        address: h.address || null,
        percent: Math.round(num(h.percent) * 1000) / 10,
        locked: yes(h.is_locked),
      })),
    },
    redFlags,
    warnings,
    goodSigns,
    market,
    token: {
      name: t.token_name || pair?.baseToken?.name || null,
      symbol: t.token_symbol || pair?.baseToken?.symbol || null,
    },
  };
}

export function judgeSolanaAudit(report, pair) {
  const r = report || {};
  const redFlags = [];
  const warnings = [];
  const goodSigns = [];

  const mintAuthority = r.mintAuthority ?? r.token?.mintAuthority ?? null;
  const freezeAuthority = r.freezeAuthority ?? r.token?.freezeAuthority ?? null;
  if (mintAuthority) redFlags.push("Mint authority is still set; supply can increase.");
  else goodSigns.push("Mint authority is revoked.");
  if (freezeAuthority) redFlags.push("Freeze authority is still set; accounts can be frozen.");
  else goodSigns.push("Freeze authority is revoked.");

  const score = typeof r.score_normalised === "number" ? r.score_normalised : null;
  if (score != null) {
    if (score >= 70) redFlags.push(`RugCheck normalised score is ${score} (high risk).`);
    else if (score >= 40) warnings.push(`RugCheck normalised score is ${score}.`);
    else goodSigns.push(`RugCheck normalised score is ${score}.`);
  }

  const risks = Array.isArray(r.risks) ? r.risks : [];
  for (const risk of risks) {
    const label = risk.description || risk.name || "RugCheck risk";
    if (String(risk.level || "").toLowerCase() === "danger") redFlags.push(label);
    else warnings.push(label);
  }

  const holders = Array.isArray(r.topHolders) ? r.topHolders : [];
  const top10 = Math.round(holders.slice(0, 10).reduce((s, h) => s + num(h.pct), 0) * 10) / 10;
  if (holders.length) {
    if (top10 > 50) redFlags.push(`Top 10 holders own ${top10}%.`);
    else if (top10 > 30) warnings.push(`Top 10 holders own ${top10}%.`);
    else goodSigns.push(`Top 10 holders own ${top10}%.`);
  }

  const market = marketFromPair(pair);
  const liquidityUsd = market.liquidityUsd ?? (typeof r.totalMarketLiquidity === "number" ? r.totalMarketLiquidity : null);
  if (liquidityUsd != null && liquidityUsd < 10000) redFlags.push(`Thin liquidity: $${Math.round(liquidityUsd)}.`);
  else if (liquidityUsd != null && liquidityUsd < 25000) warnings.push(`Modest liquidity: $${Math.round(liquidityUsd)}.`);
  else if (liquidityUsd != null) goodSigns.push(`Liquidity about $${Math.round(liquidityUsd)}.`);

  if (market.liquidityUsd == null && liquidityUsd != null) market.liquidityUsd = liquidityUsd;
  if (market.priceUsd == null && typeof r.price === "number") market.priceUsd = r.price;

  const riskLevel = riskFromFlags(redFlags, warnings);
  return {
    riskLevel,
    summary: summaryFor(riskLevel, "Solana"),
    flags: {
      mintAuthority,
      freezeAuthority,
      mintAuthorityActive: Boolean(mintAuthority),
      freezeAuthorityActive: Boolean(freezeAuthority),
      rugcheckScore: typeof r.score === "number" ? r.score : null,
      rugcheckScoreNormalised: score,
      mutableMetadata: r.tokenMeta?.mutable ?? null,
    },
    holders: {
      holderCount: typeof r.totalHolders === "number" ? r.totalHolders : null,
      top10HoldersPct: holders.length ? top10 : null,
      topHolders: holders.slice(0, 5).map((h) => ({
        address: h.owner || h.address || null,
        percent: Math.round(num(h.pct) * 10) / 10,
        insider: Boolean(h.insider),
      })),
    },
    redFlags,
    warnings,
    goodSigns,
    market,
    token: {
      name: r.tokenMeta?.name || pair?.baseToken?.name || null,
      symbol: r.tokenMeta?.symbol || pair?.baseToken?.symbol || null,
    },
  };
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
  try {
    const data = await cachedJson(DEX_TOKENS + encodeURIComponent(token), { ttlMs: CACHE_TTLS.dex });
    return Array.isArray(data?.pairs) ? data.pairs : [];
  } catch {
    return [];
  }
}

export async function auditToken(query) {
  const detected = detectAuditChain(query.token || query.address, query.chain);
  if (detected.error) return { status: detected.status, body: { error: detected.error, supportedChains: detected.supportedChains } };

  const { chain, token, autoDetected } = detected;
  const pairsPromise = loadDexPairs(chain, token);

  if (chain === "base") {
    const [pairs, goplus] = await Promise.all([
      pairsPromise,
      cachedJson(GOPLUS_URL + encodeURIComponent(token), { ttlMs: CACHE_TTLS.audit }).catch((err) => ({
        __error: String(err.message || err),
      })),
    ]);
    const pair = pickBestPair(pairs, "base", token);
    if (goplus && goplus.__error && !pair) {
      return { status: 502, body: { error: "Could not reach GoPlus or DexScreener right now", detail: goplus.__error } };
    }
    const result = goplus && goplus.result ? goplus.result : {};
    const t = result[token.toLowerCase()] || result[token] || null;
    if (!t && !pair) {
      return { status: 404, body: { error: "No audit data for this Base token yet.", chain, token } };
    }
    const judged = judgeBaseAudit(t || {}, pair);
    return {
      status: 200,
      body: {
        tool: "Token safety audit",
        chain,
        token,
        autoDetected,
        checkedAt: new Date().toISOString(),
        ...judged,
        sources: ["DexScreener", t ? "GoPlus Token Security" : null].filter(Boolean),
        upstreamErrors: goplus && goplus.__error ? { goplus: goplus.__error } : undefined,
        note: "Safety screen only, not financial advice.",
      },
    };
  }

  const [pairs, report] = await Promise.all([
    pairsPromise,
    cachedJson(`${RUGCHECK_URL}${encodeURIComponent(token)}/report`, { ttlMs: CACHE_TTLS.audit }).catch((err) => ({
      __error: String(err.message || err),
    })),
  ]);
  const pair = pickBestPair(pairs, "solana", token);
  if (report && report.__error && !pair) {
    return { status: 502, body: { error: "Could not reach RugCheck or DexScreener right now", detail: report.__error } };
  }
  if ((!report || report.__error) && !pair) {
    return { status: 404, body: { error: "No audit data for this Solana token yet.", chain, token } };
  }
  const judged = judgeSolanaAudit(report && !report.__error ? report : {}, pair);
  return {
    status: 200,
    body: {
      tool: "Token safety audit",
      chain,
      token,
      autoDetected,
      checkedAt: new Date().toISOString(),
      ...judged,
      sources: ["DexScreener", report && !report.__error ? "RugCheck" : null].filter(Boolean),
      upstreamErrors: report && report.__error ? { rugcheck: report.__error } : undefined,
      note: "Safety screen only, not financial advice.",
    },
  };
}
