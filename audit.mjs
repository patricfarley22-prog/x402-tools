// One-shot Solana + Base token safety audit from public JSON-RPC and on-chain reads.

import { CACHE_TTLS, cachedCompute } from "./cache.mjs";
import {
  DEAD_ADDRESSES,
  findTokenPools,
  inspectEvmToken,
  inspectSolanaMint,
  isEvmAddress,
  isSolanaAddress,
} from "./onchain.mjs";

export { isEvmAddress, isSolanaAddress };
export const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
export const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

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

function riskFromFlags(redFlags, warnings) {
  if (redFlags.length >= 3) return "CRITICAL";
  if (redFlags.length) return "HIGH";
  if (warnings.length) return "MEDIUM";
  return "LOW";
}

function summaryFor(level, chain) {
  if (level === "CRITICAL") return `Automated on-chain data screen for ${chain}: multiple risk signals. Not financial or investment advice.`;
  if (level === "HIGH") return `Automated on-chain data screen for ${chain}: at least one serious safety flag. Not financial or investment advice.`;
  if (level === "MEDIUM") return `Automated on-chain data screen for ${chain}: warnings need a closer look. Not financial or investment advice.`;
  return `Automated on-chain data screen for ${chain}: lower observed risk. Not financial or investment advice.`;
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
  return {
    pairAddress: pair.pairAddress || null,
    dexId: pair.dexId || null,
    url: pair.url || null,
    priceUsd: pair.priceUsd ?? null,
    liquidityUsd: pair.liquidityUsd ?? null,
    volume24hUsd: pair.volume24hUsd ?? null,
    pairAgeHours: pair.pairAgeHours ?? null,
    pairCreatedAt: pair.pairCreatedAt ?? null,
    txns24h: pair.txns24h || { buys: 0, sells: 0, buySellRatio: null },
    fdv: pair.fdv ?? null,
    marketCap: pair.marketCap ?? null,
    baseToken: pair.baseToken || null,
    quoteToken: pair.quoteToken || null,
  };
}

export function judgeBaseAudit(inspection, pair) {
  const t = inspection || {};
  const redFlags = [];
  const warnings = [];
  const goodSigns = [];

  if (!t.bytecodeSize) redFlags.push("No contract bytecode at this address.");
  else goodSigns.push(`Contract bytecode size is ${t.bytecodeSize} bytes.`);

  if (t.mintSelector) warnings.push("Bytecode contains a mint selector.");
  else goodSigns.push("No common mint selector found in bytecode.");
  if (t.pauseSelector) warnings.push("Bytecode contains a pause selector.");
  if (t.blacklistSelector) warnings.push("Bytecode contains a blacklist selector.");
  if (t.setFeeSelector) warnings.push("Bytecode contains a fee or tax setter selector.");
  if (t.selfdestruct) warnings.push("Bytecode contains a SELFDESTRUCT opcode.");
  if (t.delegatecall) warnings.push("Bytecode contains a DELEGATECALL opcode.");
  if (t.proxy) warnings.push("Upgradeable or minimal proxy pattern detected.");
  else goodSigns.push("No EIP-1967 or EIP-1167 proxy pattern detected.");

  if (t.ownerRenounced) goodSigns.push("Owner is renounced or set to a dead address.");
  else if (t.owner) warnings.push(`Owner is still set to ${t.owner}.`);

  const market = marketFromPair(pair);
  if (market.liquidityUsd != null && market.liquidityUsd < 10000) {
    redFlags.push(`Thin on-chain liquidity: $${Math.round(market.liquidityUsd)}.`);
  } else if (market.liquidityUsd != null && market.liquidityUsd < 25000) {
    warnings.push(`Modest on-chain liquidity: $${Math.round(market.liquidityUsd)}.`);
  } else if (market.liquidityUsd != null) {
    goodSigns.push(`On-chain liquidity about $${Math.round(market.liquidityUsd)}.`);
  } else {
    warnings.push("No Uniswap/Aerodrome pool liquidity was found for this token.");
  }

  const riskLevel = riskFromFlags(redFlags, warnings);
  return {
    riskLevel,
    summary: summaryFor(riskLevel, "Base"),
    flags: {
      mintable: Boolean(t.mintSelector),
      pausable: Boolean(t.pauseSelector),
      blacklist: Boolean(t.blacklistSelector),
      feeSetter: Boolean(t.setFeeSelector),
      selfdestruct: Boolean(t.selfdestruct),
      delegatecall: Boolean(t.delegatecall),
      proxy: Boolean(t.proxy),
      ownerRenounced: t.ownerRenounced,
      bytecodeSize: t.bytecodeSize ?? null,
    },
    holders: {
      holderCount: null,
      top10HoldersPct: null,
      topHolders: [],
    },
    redFlags,
    warnings,
    goodSigns,
    market,
    token: {
      name: t.name || pair?.baseToken?.name || null,
      symbol: t.symbol || pair?.baseToken?.symbol || null,
    },
  };
}

export function judgeSolanaAudit(mintInfo) {
  const r = mintInfo || {};
  const redFlags = [];
  const warnings = [];
  const goodSigns = [];

  if (r.mintAuthority) redFlags.push("Mint authority is still set; supply can increase.");
  else goodSigns.push("Mint authority is revoked.");
  if (r.freezeAuthority) redFlags.push("Freeze authority is still set; accounts can be frozen.");
  else goodSigns.push("Freeze authority is revoked.");
  if (r.isInitialized === false) redFlags.push("Mint account is not initialized.");

  const top10 = r.top10HoldersPct;
  if (typeof top10 === "number") {
    if (top10 > 50) redFlags.push(`Top 10 holders own ${top10}%.`);
    else if (top10 > 30) warnings.push(`Top 10 holders own ${top10}%.`);
    else goodSigns.push(`Top 10 holders own ${top10}%.`);
  }

  const riskLevel = riskFromFlags(redFlags, warnings);
  return {
    riskLevel,
    summary: summaryFor(riskLevel, "Solana"),
    flags: {
      mintAuthority: r.mintAuthority ?? null,
      freezeAuthority: r.freezeAuthority ?? null,
      mintAuthorityActive: Boolean(r.mintAuthority),
      freezeAuthorityActive: Boolean(r.freezeAuthority),
      decimals: r.decimals ?? null,
      supply: r.supply ?? null,
      isInitialized: r.isInitialized ?? null,
    },
    holders: {
      holderCount: null,
      top10HoldersPct: typeof top10 === "number" ? top10 : null,
      topHolders: Array.isArray(r.holders) ? r.holders.slice(0, 5) : [],
    },
    redFlags,
    warnings,
    goodSigns,
    market: marketFromPair(null),
    token: { name: null, symbol: null },
  };
}

export async function auditToken(query) {
  const detected = detectAuditChain(query.token || query.address, query.chain);
  if (detected.error) return { status: detected.status, body: { error: detected.error, supportedChains: detected.supportedChains } };

  const { chain, token, autoDetected } = detected;
  try {
    const body = await cachedCompute(
      `audit:${chain}:${chain === "solana" ? token : token.toLowerCase()}`,
      async () => {
        if (chain === "base") {
          const inspection = await inspectEvmToken("base", token);
          const pair = inspection.pools?.[0] || (await findTokenPools("base", token.toLowerCase()))[0] || null;
          const judged = judgeBaseAudit(inspection, pair);
          return {
            tool: "Token safety audit",
            chain,
            token,
            autoDetected,
            checkedAt: new Date().toISOString(),
            ...judged,
            sources: ["public JSON-RPC", "on-chain bytecode", "Uniswap/Aerodrome pools"],
            note: "Automated on-chain data screen only, not financial or investment advice.",
          };
        }
        const mintInfo = await inspectSolanaMint(token);
        const judged = judgeSolanaAudit(mintInfo);
        return {
          tool: "Token safety audit",
          chain,
          token,
          autoDetected,
          checkedAt: new Date().toISOString(),
          ...judged,
          sources: ["Solana JSON-RPC getAccountInfo", "Solana JSON-RPC getTokenLargestAccounts"],
          note: "Automated on-chain data screen only, not financial or investment advice.",
        };
      },
      { ttlMs: CACHE_TTLS.audit }
    );
    return { status: 200, body };
  } catch (err) {
    if (err && err.status === 404) {
      return { status: 404, body: { error: err.message, chain, token } };
    }
    return { status: 502, body: { error: "Could not read on-chain token data right now", detail: String(err.message || err) } };
  }
}

void DEAD_ADDRESSES;
void num;
