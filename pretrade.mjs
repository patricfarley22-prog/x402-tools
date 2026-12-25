// One-shot pre-trade combo: price, liquidity, safety, and gas from public on-chain reads.

import { CACHE_TTLS, cachedCompute } from "./cache.mjs";
import { judgeBaseAudit, judgeSolanaAudit } from "./audit.mjs";
import {
  PRETRADE_CHAINS,
  WRAPPED_SOL_MINT,
  findTokenPools,
  inspectEvmToken,
  inspectSolanaMint,
  isEvmAddress,
  isSolanaAddress,
  normalizeTradeChain,
  priceTokenOnChain,
  readChainlinkUsd,
  snapshotGasOnChain,
  snapshotSolanaFees,
} from "./onchain.mjs";

export const SCREEN_NOTE = "Market data and automated on-chain screen only, not financial advice";

async function settleSection(label, fn) {
  try {
    const value = await fn();
    return { ok: true, ...value };
  } catch (err) {
    return { ok: false, error: String(err?.message || err || `${label} failed`) };
  }
}

function round(n, digits = 6) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

async function loadPrice(chain, address) {
  if (chain === "solana") {
    if (address !== WRAPPED_SOL_MINT) {
      const err = new Error("Price not found for this token.");
      err.status = 404;
      throw err;
    }
    const feed = await readChainlinkUsd("SOL");
    if (!feed) {
      const err = new Error("Price not found for this token.");
      err.status = 404;
      throw err;
    }
    return {
      priceUsd: feed.priceUsd,
      symbol: "SOL",
      decimals: 9,
      source: feed.source,
    };
  }
  const priced = await priceTokenOnChain(chain, address);
  return {
    priceUsd: priced.priceUsd,
    symbol: priced.symbol || null,
    decimals: priced.decimals ?? null,
    liquidityUsd: priced.liquidityUsd ?? null,
    source: priced.source,
  };
}

async function loadLiquidity(chain, address) {
  if (chain === "solana") {
    const mint = await inspectSolanaMint(address);
    return {
      poolCount: 0,
      totalLiquidityUsd: null,
      topPools: [],
      mint: {
        mint: mint.mint,
        supply: mint.supply,
        decimals: mint.decimals,
        mintAuthority: mint.mintAuthority,
        freezeAuthority: mint.freezeAuthority,
      },
      source: "Solana JSON-RPC getAccountInfo",
      note: "Solana mint snapshot from public RPC. EVM pool reserve reads are used on Base and other EVM chains.",
    };
  }
  const pools = await findTokenPools(chain, address);
  const totalLiquidityUsd = pools.reduce((sum, pool) => sum + (Number(pool.liquidityUsd) || 0), 0);
  return {
    poolCount: pools.length,
    totalLiquidityUsd: pools.length ? round(totalLiquidityUsd, 2) : null,
    topPools: pools.slice(0, 5).map((pool) => ({
      pairAddress: pool.pairAddress,
      dexId: pool.dexId,
      priceUsd: pool.priceUsd,
      liquidityUsd: pool.liquidityUsd,
      baseToken: pool.baseToken,
      quoteToken: pool.quoteToken,
    })),
    source: "On-chain Uniswap/Aerodrome/PancakeSwap factory and pool reads",
  };
}

async function loadSafety(chain, address) {
  if (chain === "solana") {
    const mint = await inspectSolanaMint(address);
    const judged = judgeSolanaAudit(mint);
    return {
      verdict: judged.riskLevel === "LOW" ? "PASS" : judged.riskLevel === "MEDIUM" ? "CAUTION" : "SKIP",
      riskLevel: judged.riskLevel,
      mintAuthority: mint.mintAuthority,
      freezeAuthority: mint.freezeAuthority,
      top10HoldersPct: mint.top10HoldersPct,
      holders: mint.holders,
      redFlags: judged.redFlags,
      warnings: judged.warnings,
      goodSigns: judged.goodSigns,
      source: "Solana JSON-RPC getAccountInfo + getTokenLargestAccounts",
    };
  }
  const inspection = await inspectEvmToken(chain, address);
  const judged = judgeBaseAudit(inspection, inspection.pools?.[0] || null);
  return {
    verdict: judged.riskLevel === "LOW" ? "PASS" : judged.riskLevel === "MEDIUM" ? "CAUTION" : "SKIP",
    riskLevel: judged.riskLevel,
    name: inspection.name,
    symbol: inspection.symbol,
    owner: inspection.owner,
    ownerRenounced: inspection.ownerRenounced,
    proxy: inspection.proxy,
    implementation: inspection.implementation,
    bytecodeSize: inspection.bytecodeSize,
    mintSelector: inspection.mintSelector,
    pauseSelector: inspection.pauseSelector,
    blacklistSelector: inspection.blacklistSelector,
    redFlags: judged.redFlags,
    warnings: judged.warnings,
    goodSigns: judged.goodSigns,
    source: "public JSON-RPC eth_getCode/eth_getStorageAt/eth_call + DEX pool reads",
  };
}

async function loadGas(chain) {
  if (chain === "solana") return snapshotSolanaFees();
  return snapshotGasOnChain(chain);
}

export function buildScreenSummary({ chain, price, liquidity, safety, gas }) {
  const flags = [];
  if (!price?.ok) flags.push(`Price read failed: ${price?.error || "unavailable"}.`);
  else if (price.priceUsd == null) flags.push("No on-chain USD spot price was returned.");
  else flags.push(`On-chain USD spot price is ${price.priceUsd} from ${price.source || "public RPC"}.`);

  if (!liquidity?.ok) flags.push(`Liquidity read failed: ${liquidity?.error || "unavailable"}.`);
  else if (chain === "solana") flags.push("Solana liquidity section returns the SPL mint snapshot; EVM pool reserves are not available on this chain.");
  else if (!liquidity.poolCount) flags.push("No DEX pool reserves were found for this token.");
  else flags.push(`Found ${liquidity.poolCount} on-chain pool(s); top liquidity USD is ${liquidity.topPools?.[0]?.liquidityUsd ?? "unknown"}.`);

  if (!safety?.ok) flags.push(`Safety screen failed: ${safety?.error || "unavailable"}.`);
  else {
    if (safety.verdict) flags.push(`Automated safety verdict is ${safety.verdict}.`);
    for (const flag of safety.redFlags || []) flags.push(flag);
    for (const warning of (safety.warnings || []).slice(0, 4)) flags.push(warning);
    if (chain === "solana") {
      if (safety.mintAuthority) flags.push("Mint authority is still set.");
      if (safety.freezeAuthority) flags.push("Freeze authority is still set.");
    } else {
      if (safety.proxy) flags.push("Proxy or upgradeable pattern detected.");
      if (safety.owner && safety.ownerRenounced === false) flags.push(`Owner is still set to ${safety.owner}.`);
    }
  }

  if (!gas?.ok) flags.push(`Gas read failed: ${gas?.error || "unavailable"}.`);
  else if (chain === "solana") {
    flags.push(`Solana priority fee sample is ${gas.priorityFeeMicroLamports ?? "unknown"} micro-lamports.`);
  } else if (gas.gasPriceGwei != null) {
    flags.push(`Current gas price is ${gas.gasPriceGwei} gwei.`);
  }

  return {
    flags,
    text: flags.join(" "),
    note: SCREEN_NOTE,
  };
}

export async function preTradeCheck(query) {
  const chainRaw = String(query.chain || "").trim();
  const addressRaw = String(query.address || "").trim();
  const chain = normalizeTradeChain(chainRaw);

  if (!chainRaw || !addressRaw) {
    return { status: 400, body: { error: "chain and address are required", supportedChains: PRETRADE_CHAINS } };
  }
  if (!chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: PRETRADE_CHAINS } };
  }
  if (chain === "solana") {
    if (!isSolanaAddress(addressRaw)) {
      return { status: 400, body: { error: "address must be a Solana mint address" } };
    }
  } else if (!isEvmAddress(addressRaw)) {
    return { status: 400, body: { error: "address must be a 0x token address" } };
  }

  const token = chain === "solana" ? addressRaw : addressRaw.toLowerCase();
  const cacheKey = `pretrade:${chain}:${token}`;
  const body = await cachedCompute(
    cacheKey,
    async () => {
      const [price, liquidity, safety, gas] = await Promise.all([
        settleSection("price", () => loadPrice(chain, token)),
        settleSection("liquidity", () => loadLiquidity(chain, token)),
        settleSection("safety", () => loadSafety(chain, token)),
        settleSection("gas", () => loadGas(chain)),
      ]);
      return {
        tool: "Pre-trade combo",
        chain,
        address: token,
        checkedAt: new Date().toISOString(),
        price,
        liquidity,
        safety,
        gas,
        screenSummary: buildScreenSummary({ chain, price, liquidity, safety, gas }),
        sources: ["public JSON-RPC", "Chainlink", "on-chain DEX pools"],
        note: SCREEN_NOTE,
      };
    },
    { ttlMs: CACHE_TTLS.price }
  );
  return { status: 200, body };
}
