// One-shot pre-trade combo: price, liquidity, safety, and gas from public on-chain reads.

import { CACHE_TTLS, PRETRADE_BUDGET_MS, cachedCompute } from "./cache.mjs";
import { judgeBaseAudit, judgeSolanaAudit } from "./audit.mjs";
import {
  PRETRADE_CHAINS,
  WRAPPED_SOL_MINT,
  findTokenPoolDiscovery,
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
import { notCheckedSimulation, simulateTokenTrade } from "./trade-sim.mjs";
import { inspectDeployerHistory, insufficientDeployer } from "./deployer.mjs";
import { attachSchemaV2, inspectCreatorControlsLiquidity, inspectLpLockedOrBurned } from "./schema-v2.mjs";
import { inspectLaunchpad, launchpadPublicFields } from "./launchpads.mjs";
import { applyInsiderRating, inspectInsider, insiderPublicFields } from "./insider.mjs";
import {
  ISSUER_CONTROLS_NOTE,
  issuerControlsForKnownToken,
  lookupKnownToken,
} from "./known-tokens.mjs";

export const SCREEN_NOTE = "Market data and automated on-chain screen only, not financial advice";
export const VERDICT_DISCLAIMER =
  "Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety.";
const LOW_LIQUIDITY_USD = 10_000;

function remainingMs(deadlineMs) {
  return Math.max(0, deadlineMs - Date.now());
}

async function withDeadline(work, timeoutMs, fallback) {
  const budget = Math.max(50, Number(timeoutMs) || 50);
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => (typeof work === "function" ? work() : work)),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), budget);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function settleSection(label, fn, timeoutMs) {
  const fallback = { ok: false, error: `${label} not_checked: timed out`, not_checked: true };
  try {
    const value = timeoutMs
      ? await withDeadline(fn, timeoutMs, fallback)
      : await fn();
    if (value && value.not_checked) return value;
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

async function loadLiquidity(chain, address, extraV4Keys = []) {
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
  const discovery = await findTokenPoolDiscovery(chain, address, { extraV4Keys });
  const pools = Array.isArray(discovery?.pools) ? discovery.pools : [];
  const discoveryComplete = discovery?.complete === true;
  const totalLiquidityUsd = pools.reduce((sum, pool) => sum + (Number(pool.liquidityUsd) || 0), 0);
  const deepestUsd = Number(pools[0]?.liquidityUsd) || 0;
  if (!discoveryComplete && deepestUsd < LOW_LIQUIDITY_USD) {
    return {
      ok: false,
      not_checked: true,
      discoveryComplete: false,
      poolCount: pools.length,
      totalLiquidityUsd: pools.length ? round(totalLiquidityUsd, 2) : null,
      topPools: [],
      error: "DEX pool discovery was partial, so liquidity was not checked.",
      source: "On-chain Uniswap/Aerodrome/PancakeSwap factory and pool reads",
    };
  }
  return {
    ok: true,
    discoveryComplete,
    poolCount: pools.length,
    totalLiquidityUsd: pools.length ? round(totalLiquidityUsd, 2) : null,
    topPools: pools.slice(0, 8).map((pool) => ({
      pairAddress: pool.pairAddress,
      dexId: pool.dexId,
      kind: pool.kind || null,
      fee: pool.fee ?? null,
      priceUsd: pool.priceUsd,
      liquidityUsd: pool.liquidityUsd,
      baseToken: pool.baseToken,
      quoteToken: pool.quoteToken,
    })),
    source: "On-chain Uniswap/Aerodrome/PancakeSwap factory and pool reads",
  };
}

const ISSUER_WARNING_RE =
  /mint selector|pause selector|blacklist selector|proxy pattern|Owner is still set|DELEGATECALL opcode/i;

export function applyKnownTokenSafety(safety, known) {
  if (!safety?.ok || !known) return safety;
  const redFlags = (safety.redFlags || []).filter((flag) => /liquidity|bytecode|sell|buy|tax/i.test(flag));
  const warnings = (safety.warnings || []).filter((flag) => !ISSUER_WARNING_RE.test(flag));
  let riskLevel = "LOW";
  let verdict = "PASS";
  if (redFlags.length) {
    riskLevel = "HIGH";
    verdict = "SKIP";
  } else if (warnings.length) {
    riskLevel = "MEDIUM";
    verdict = "CAUTION";
  }
  return { ...safety, redFlags, warnings, riskLevel, verdict };
}

function pickSimulationPool(liquidity) {
  const pools = Array.isArray(liquidity?.topPools) ? liquidity.topPools : [];
  return pools.find((pool) => pool?.kind === "v2" || pool?.kind === "v3" || /v2|v3/.test(String(pool?.dexId || ""))) || pools[0] || null;
}

export function shouldSkipThinRouterSimulation(liquidity, simulationPool) {
  const deepest = liquidity?.topPools?.[0] || null;
  if (!deepest || !simulationPool) return false;
  if (deepest.kind !== "v4") return false;
  if (simulationPool.kind === "v4") return false;
  const deepLiq = Number(deepest.liquidityUsd) || 0;
  const simLiq = Number(simulationPool.liquidityUsd) || 0;
  return deepLiq >= LOW_LIQUIDITY_USD && simLiq < LOW_LIQUIDITY_USD;
}

function safetyFromInspection(inspection, pool) {
  const judged = judgeBaseAudit(inspection, pool);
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
  const inspection = await inspectEvmToken(chain, address, { includePools: false });
  return {
    ...safetyFromInspection(inspection, null),
    inspection,
  };
}

export function preTradeResultCacheable(body) {
  if (!body || typeof body !== "object") return false;
  if (body.verdict_rating === "INSUFFICIENT_DATA") return false;
  if (body.liquidity && body.liquidity.ok === false) return false;
  if (body.safety && body.safety.ok === false) return false;
  return true;
}

async function loadGas(chain) {
  if (chain === "solana") return snapshotSolanaFees();
  return snapshotGasOnChain(chain);
}

export function applyNewTokenCap(verdict, deployer) {
  const ageRaw = deployer?.token_age_seconds;
  const ageSeconds = ageRaw == null || ageRaw === "" ? null : Number(ageRaw);
  const under72h = ageSeconds != null && Number.isFinite(ageSeconds) && ageSeconds >= 0 && ageSeconds < 72 * 60 * 60;
  if (!under72h) return verdict;
  const hours = Math.max(0, Math.round((ageSeconds / 3600) * 10) / 10);
  const reasons = [...(verdict?.reasons || [])];
  pushReason(reasons, `Token age is ${hours} hours. Tokens younger than 72 hours cannot score better than ELEVATED_RISK.`);
  let rating = verdict?.rating || "INSUFFICIENT_DATA";
  if (rating === "LOW_RISK") rating = "ELEVATED_RISK";
  return { ...verdict, rating, reasons: reasons.slice(0, 16) };
}

export function scoreConfidence({
  ageSeconds = null,
  sectionsOk = 0,
  rating = "INSUFFICIENT_DATA",
  lpLockedOrBurned = null,
  holderHistoryKnown = false,
} = {}) {
  const age = ageSeconds == null || ageSeconds === "" ? null : Number(ageSeconds);
  if (age != null && Number.isFinite(age) && age >= 0 && age < 2 * 60 * 60) return "low";
  if (rating === "INSUFFICIENT_DATA") return "low";
  let score = 0;
  if (age != null && Number.isFinite(age) && age >= 72 * 60 * 60) score += 2;
  else if (age != null && Number.isFinite(age) && age >= 24 * 60 * 60) score += 1;
  if (sectionsOk >= 4) score += 2;
  else if (sectionsOk >= 2) score += 1;
  if (lpLockedOrBurned === true) score += 1;
  if (holderHistoryKnown) score += 1;
  if (score >= 5) return "high";
  if (score >= 3) return "medium";
  return "low";
}

export function applyCreatorLiquidityCap(verdict, creatorLp) {
  if (creatorLp?.controls !== true) return verdict;
  const reasons = [...(verdict?.reasons || [])];
  const share = creatorLp.deployer_lp_share;
  const shareText = share == null ? "at least half" : `${Math.round(Number(share) * 1000) / 10}%`;
  pushReason(
    reasons,
    `The deployer holds ${shareText} of the pool LP tokens. Liquidity that is not locked or burned can be removed by the deployer.`
  );
  let rating = verdict?.rating || "INSUFFICIENT_DATA";
  if (rating === "LOW_RISK") rating = "ELEVATED_RISK";
  return { ...verdict, rating, reasons: reasons.slice(0, 16) };
}

export function applyDeployerToVerdict(verdict, deployer) {
  const reasons = [...(verdict?.reasons || [])];
  let rating = verdict?.rating || "INSUFFICIENT_DATA";
  const rugs = deployer?.prior_rugs_found;
  if (typeof rugs === "number" && rugs > 0) {
    rating = "HIGH_RISK";
    const signals = Array.isArray(deployer.prior_rug_signals) ? deployer.prior_rug_signals.filter(Boolean) : [];
    pushReason(
      reasons,
      `Verified prior rug evidence for deployer ${deployer.address || "unknown"}: prior_rugs_found=${rugs}${
        signals.length ? `. ${signals[0]}` : "."
      }`
    );
  }
  return { ...verdict, rating, reasons: reasons.slice(0, 16) };
}

export function buildScreenSummary({ chain, price, liquidity, safety, gas, simulation, deployer, launchpad }) {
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

  if (simulation?.status === "checked") {
    flags.push(
      `Read-only buy/sell simulation via ${simulation.method}: can_buy=${simulation.can_buy}, can_sell=${simulation.can_sell}, buy_tax=${simulation.buy_tax}, sell_tax=${simulation.sell_tax}.`
    );
  } else if (simulation) {
    flags.push(`Buy/sell simulation was not checked${simulation.note ? `: ${simulation.note}` : "."}`);
  }

  if (launchpad?.status === "checked" && launchpad.detected) {
    flags.push(
      `Launchpad ${launchpad.name || "unknown"} ${launchpad.version || ""} was detected on-chain${
        launchpad.venue ? ` on ${launchpad.venue}` : ""
      }.`
    );
  } else if (launchpad?.status === "insufficient_data") {
    flags.push(`Launchpad inspection is insufficient_data${launchpad.note ? `: ${launchpad.note}` : "."}`);
  }

  if (deployer?.status === "ok" || deployer?.status === "partial") {
    flags.push(
      `Token deployer ${deployer.address || "unknown"} was read from public JSON-RPC at creation block ${deployer.creation_block ?? "unknown"}.`
    );
  } else if (deployer) {
    flags.push(`Deployer history is insufficient_data${deployer.note ? `: ${deployer.note}` : "."}`);
  }

  return {
    flags,
    text: flags.join(" "),
    note: SCREEN_NOTE,
  };
}

function pushReason(reasons, text) {
  const value = String(text || "").trim();
  if (value && !reasons.includes(value)) reasons.push(value);
}

function numericTax(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function applySimulationToVerdict(verdict, simulation) {
  const reasons = [...(verdict?.reasons || [])];
  let rating = verdict?.rating || "INSUFFICIENT_DATA";

  if (!simulation || simulation.status === "not_checked") {
    pushReason(reasons, "Buy/sell simulation was not checked.");
    return { ...verdict, reasons: reasons.slice(0, 16) };
  }

  if (simulation.can_buy === false) {
    rating = "HIGH_RISK";
    pushReason(reasons, "Simulated buy reverted on-chain.");
  }
  if (simulation.can_sell === false) {
    rating = "HIGH_RISK";
    pushReason(reasons, "Simulated sell reverted on-chain.");
  }

  const buyTax = numericTax(simulation.buy_tax);
  const sellTax = numericTax(simulation.sell_tax);
  if (buyTax != null) pushReason(reasons, `Simulated buy tax is ${buyTax.toFixed(2)}%.`);
  if (sellTax != null) pushReason(reasons, `Simulated sell tax is ${sellTax.toFixed(2)}%.`);

  const combined = (buyTax || 0) + (sellTax || 0);
  if ((sellTax != null && sellTax >= 25) || (buyTax != null && buyTax >= 25) || (buyTax != null && sellTax != null && combined >= 30)) {
    rating = "HIGH_RISK";
    pushReason(
      reasons,
      `Measured simulated tax is high (buy_tax=${buyTax ?? "n/a"}%, sell_tax=${sellTax ?? "n/a"}%).`
    );
  } else if ((sellTax != null && sellTax >= 10) || (buyTax != null && buyTax >= 10)) {
    if (rating !== "HIGH_RISK") rating = "ELEVATED_RISK";
    pushReason(
      reasons,
      `Measured simulated tax is moderate (buy_tax=${buyTax ?? "n/a"}%, sell_tax=${sellTax ?? "n/a"}%).`
    );
  } else if (simulation.can_buy === true && simulation.can_sell === true) {
    pushReason(reasons, "Simulated buy and sell both succeeded on-chain.");
  }

  return { ...verdict, rating, reasons: reasons.slice(0, 16) };
}

export function buildVerdict({ chain, price, liquidity, safety, gas, simulation, knownToken = null }) {
  const reasons = [];
  const sectionsOk = [price?.ok, liquidity?.ok, safety?.ok, gas?.ok].filter(Boolean).length;

  if (price?.ok && price.priceUsd != null) {
    pushReason(reasons, `On-chain USD spot price is ${price.priceUsd} from ${price.source || "public RPC"}.`);
  } else {
    pushReason(reasons, `On-chain USD spot price read failed: ${price?.error || "no price returned"}.`);
  }

  if (chain === "solana") {
    if (liquidity?.ok) {
      pushReason(reasons, "Solana liquidity payload is the SPL mint account snapshot from public JSON-RPC.");
      if (liquidity.mint?.supply != null) pushReason(reasons, `SPL mint supply is ${liquidity.mint.supply}.`);
      if (liquidity.mint?.decimals != null) pushReason(reasons, `SPL mint decimals is ${liquidity.mint.decimals}.`);
      pushReason(
        reasons,
        liquidity.mint?.mintAuthority
          ? `SPL mintAuthority is ${liquidity.mint.mintAuthority}.`
          : "SPL mintAuthority is null."
      );
      pushReason(
        reasons,
        liquidity.mint?.freezeAuthority
          ? `SPL freezeAuthority is ${liquidity.mint.freezeAuthority}.`
          : "SPL freezeAuthority is null."
      );
    } else {
      pushReason(reasons, `Solana mint snapshot read failed: ${liquidity?.error || "unknown"}.`);
    }
  } else if (liquidity?.ok) {
    pushReason(reasons, `On-chain DEX factory/pool reads returned ${liquidity.poolCount || 0} pool(s).`);
    if (liquidity.poolCount) {
      pushReason(reasons, `Sum of observed pool liquidityUsd is ${liquidity.totalLiquidityUsd ?? "unknown"}.`);
    }
  } else {
    pushReason(reasons, `DEX pool read failed: ${liquidity?.error || "unknown"}.`);
  }

  if (safety?.ok) {
    if (chain === "solana") {
      pushReason(reasons, safety.mintAuthority ? `SPL mintAuthority is ${safety.mintAuthority}.` : "SPL mintAuthority is null.");
      pushReason(
        reasons,
        safety.freezeAuthority ? `SPL freezeAuthority is ${safety.freezeAuthority}.` : "SPL freezeAuthority is null."
      );
      if (safety.top10HoldersPct != null) pushReason(reasons, `Top 10 token accounts hold ${safety.top10HoldersPct}% of supply.`);
    } else {
      if (safety.bytecodeSize != null) pushReason(reasons, `eth_getCode bytecode size is ${safety.bytecodeSize} bytes.`);
      pushReason(reasons, safety.proxy ? "Proxy bytecode or EIP-1967 implementation slot is non-empty." : "EIP-1967 implementation slot is empty and EIP-1167 prefix is absent.");
      pushReason(reasons, safety.mintSelector ? "Bytecode contains a mint selector." : "Bytecode does not contain a common mint selector.");
      if (safety.pauseSelector) pushReason(reasons, "Bytecode contains a pause selector.");
      if (safety.blacklistSelector) pushReason(reasons, "Bytecode contains a blacklist selector.");
      if (safety.owner) pushReason(reasons, `owner() returned ${safety.owner}.`);
      else pushReason(reasons, "owner() returned empty or the call reverted.");
      if (safety.ownerRenounced === true) pushReason(reasons, "owner() is the zero address or a documented dead address.");
    }
  } else {
    pushReason(reasons, `Contract or mint inspection failed: ${safety?.error || "unknown"}.`);
  }

  let rating = "INSUFFICIENT_DATA";
  const redFlags = safety?.redFlags || [];
  const highRisk =
    safety?.ok &&
    (safety.verdict === "SKIP" || safety.riskLevel === "HIGH" || safety.riskLevel === "CRITICAL" || redFlags.length > 0);
  const discoveryComplete = liquidity?.discoveryComplete !== false;
  const noPools = chain !== "solana" && liquidity?.ok && discoveryComplete && !liquidity.poolCount;
  const lowLiquidity =
    chain !== "solana" &&
    liquidity?.ok &&
    discoveryComplete &&
    liquidity.poolCount > 0 &&
    Number(liquidity.totalLiquidityUsd) > 0 &&
    Number(liquidity.totalLiquidityUsd) < LOW_LIQUIDITY_USD;
  const issuerOnly =
    Boolean(knownToken) &&
    safety?.ok &&
    !(safety.redFlags || []).length &&
    (safety.verdict === "PASS" || safety.riskLevel === "LOW" || safety.riskLevel === "MEDIUM");
  const elevatedSignals =
    safety?.ok &&
    !issuerOnly &&
    (safety.verdict === "CAUTION" ||
      safety.riskLevel === "MEDIUM" ||
      safety.proxy === true ||
      Boolean(safety.mintAuthority) ||
      Boolean(safety.freezeAuthority) ||
      Boolean(safety.mintSelector) ||
      (safety.owner && safety.ownerRenounced === false));

  if ((!safety?.ok && !price?.ok) || (!safety?.ok && !liquidity?.ok && !price?.ok)) {
    rating = "INSUFFICIENT_DATA";
  } else if (highRisk || noPools) {
    rating = "HIGH_RISK";
  } else if (!safety?.ok || (chain !== "solana" && !liquidity?.ok)) {
    rating = "INSUFFICIENT_DATA";
  } else if (elevatedSignals || lowLiquidity) {
    rating = "ELEVATED_RISK";
  } else if (safety.verdict === "PASS" || safety.riskLevel === "LOW" || issuerOnly) {
    rating = chain === "solana" || (liquidity?.ok && liquidity.poolCount > 0) ? "LOW_RISK" : "ELEVATED_RISK";
  } else {
    rating = "ELEVATED_RISK";
  }

  let confidence = "low";
  if (sectionsOk === 4 && rating !== "INSUFFICIENT_DATA") confidence = "high";
  else if (sectionsOk >= 2) confidence = "medium";

  return applySimulationToVerdict(
    {
      rating,
      confidence,
      reasons: reasons.slice(0, 12),
      disclaimer: VERDICT_DISCLAIMER,
    },
    simulation
  );
}

export function insufficientPreTradeBody({ chain, address, error }) {
  const note = `Public JSON-RPC reads failed or were throttled: ${String(error || "RPC unavailable")}.`;
  const price = { ok: false, error: note };
  const liquidity = { ok: false, error: note };
  const safety = { ok: false, error: note };
  const gas = { ok: false, error: note };
  const simulation = notCheckedSimulation(note);
  const deployer = insufficientDeployer(note);
  const launchpad = launchpadPublicFields({
    detected: false,
    name: null,
    version: null,
    venue: null,
    uniswap_v4_hook: null,
    lp_locked_via_launchpad: null,
    status: "insufficient_data",
    note,
  });
  const verdict = {
    rating: "INSUFFICIENT_DATA",
    confidence: "low",
    reasons: [note],
    disclaimer: VERDICT_DISCLAIMER,
  };
  return attachSchemaV2(
    {
      tool: "Pre-trade combo",
      chain,
      address,
      checkedAt: new Date().toISOString(),
      price,
      liquidity,
      safety,
      gas,
      simulation,
      deployer,
      launchpad,
      screenSummary: buildScreenSummary({ chain, price, liquidity, safety, gas, simulation, deployer, launchpad }),
      verdict,
      sources: ["public JSON-RPC", "Chainlink", "on-chain DEX pools"],
      note: SCREEN_NOTE,
    },
    { lpLockedOrBurned: null }
  );
}

export async function preTradeCheck(query, { budgetMs = PRETRADE_BUDGET_MS, paid = false } = {}) {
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
  const knownToken = lookupKnownToken(chain, token);
  const cacheKey = `pretrade:${chain}:${token}`;
  let body;
  try {
    body = await cachedCompute(
    cacheKey,
    async () => {
      const deadlineMs = Date.now() + Math.max(PRETRADE_BUDGET_MS, Number(budgetMs) || PRETRADE_BUDGET_MS);
      const sectionBudget = () => Math.max(200, remainingMs(deadlineMs));
      const deployerPromise = withDeadline(
        inspectDeployerHistory({ chain, address: token, timeoutMs: Math.min(4500, sectionBudget()) }).catch((err) =>
          insufficientDeployer(`Deployer history was not checked: ${String(err?.message || err)}.`)
        ),
        Math.min(1600, sectionBudget()),
        insufficientDeployer("Deployer history was not checked: timed out.")
      );
      const launchpadPromise = withDeadline(
        inspectLaunchpad({ chain, address: token }).catch((err) =>
          launchpadPublicFields({
            detected: false,
            name: null,
            version: null,
            venue: null,
            uniswap_v4_hook: null,
            lp_locked_via_launchpad: null,
            status: "insufficient_data",
            note: `Launchpad inspection was not checked: ${String(err?.message || err)}.`,
          })
        ),
        Math.min(1600, sectionBudget()),
        launchpadPublicFields({
          detected: false,
          name: null,
          version: null,
          venue: null,
          uniswap_v4_hook: null,
          lp_locked_via_launchpad: null,
          status: "insufficient_data",
          note: "Launchpad inspection was not checked: timed out.",
        })
      );
      const liquidityPromise = settleSection("liquidity", () => loadLiquidity(chain, token), sectionBudget());
      const [price, safetyRaw, gas, deployer, launchpadRaw, liquidityRaw] = await Promise.all([
        settleSection("price", () => loadPrice(chain, token), sectionBudget()),
        settleSection("safety", () => loadSafety(chain, token), sectionBudget()),
        settleSection("gas", () => loadGas(chain), sectionBudget()),
        deployerPromise,
        launchpadPromise,
        liquidityPromise,
      ]);
      let launchpad = launchpadRaw;
      if (chain === "robinhood" && !launchpad?.detected && deployer?.address && remainingMs(deadlineMs) > 200) {
        launchpad = await withDeadline(
          inspectLaunchpad({ chain, address: token, deployer: deployer.address }).catch(() => launchpad),
          remainingMs(deadlineMs),
          launchpad
        );
      }
      const extraV4Keys = launchpad?.poolKey ? [launchpad.poolKey] : [];
      let liquidity = liquidityRaw;
      if (extraV4Keys.length && remainingMs(deadlineMs) > 200) {
        const refreshed = await settleSection(
          "liquidity",
          () => loadLiquidity(chain, token, extraV4Keys),
          Math.min(1200, sectionBudget())
        );
        if (refreshed?.ok) liquidity = refreshed;
      }
      let safety = safetyRaw;
      const deepestPool = liquidity?.ok ? liquidity.topPools?.[0] || null : null;
      const simulationPool = liquidity?.ok ? pickSimulationPool(liquidity) : null;
      if (safety?.ok && safety.inspection) {
        safety = { ok: true, ...safetyFromInspection(safety.inspection, deepestPool) };
      } else if (safety?.inspection) {
        const { inspection, ...rest } = safety;
        safety = rest;
      }
      if (safety?.ok) safety = applyKnownTokenSafety(safety, knownToken);
      const pairAddress = deepestPool?.pairAddress || null;
      const lpPromise = withDeadline(
        inspectLpLockedOrBurned({ chain, pairAddress, timeoutMs: Math.min(1200, sectionBudget()) }).catch(() => null),
        Math.min(1200, sectionBudget()),
        null
      );
      let simulation;
      if (shouldSkipThinRouterSimulation(liquidity, simulationPool)) {
        simulation = notCheckedSimulation(
          "Buy/sell simulation was not checked: the deepest pool is Uniswap v4, and the remaining v2/v3 router pools are too thin to measure tax.",
          simulationPool?.pairAddress || null
        );
      } else {
        try {
          simulation = await withDeadline(
            simulateTokenTrade({
              chain,
              address: token,
              pool: simulationPool,
              timeoutMs: Math.min(1600, sectionBudget()),
            }),
            Math.min(1600, Math.max(200, remainingMs(deadlineMs))),
            notCheckedSimulation("Buy/sell simulation was not checked: timed out.")
          );
        } catch (err) {
          simulation = notCheckedSimulation(`Buy/sell simulation was not checked: ${String(err?.message || err)}.`);
        }
      }
      let lpLockedOrBurned = await lpPromise;
      if (launchpad?.lp_locked_via_launchpad === true) lpLockedOrBurned = true;
      const creatorLp = await withDeadline(
        inspectCreatorControlsLiquidity({
          chain,
          pairAddress,
          deployer: deployer?.address,
          lpLockedOrBurned,
          timeoutMs: Math.min(1200, sectionBudget()),
        }).catch(() => ({ controls: null, deployer_lp_share: null, status: "not_checked" })),
        Math.min(1200, sectionBudget()),
        { controls: null, deployer_lp_share: null, status: "not_checked" }
      );
      const checkedAt = new Date().toISOString();
      let insider = {
        status: "not_checked",
        note: "Insider checks were not checked: timed out.",
      };
      if (chain === "base" || chain === "robinhood" || chain === "ink") {
        insider = await withDeadline(
          inspectInsider({
            chain,
            address: token,
            deployer: deployer?.address,
            creationBlock: deployer?.creation_block,
            createdAt: deployer?.created_at,
            paid,
            timeoutMs: Math.min(3500, sectionBudget()),
          }).catch((err) => ({
            status: "not_checked",
            note: `Insider checks were not checked: ${String(err?.message || err)}.`,
          })),
          Math.min(3500, sectionBudget()),
          { status: "not_checked", note: "Insider checks were not checked: timed out." }
        );
      }
      const verdict = applyInsiderRating(
        applyCreatorLiquidityCap(
          applyNewTokenCap(
            applyDeployerToVerdict(
              buildVerdict({ chain, price, liquidity, safety, gas, simulation, knownToken }),
              deployer
            ),
            deployer
          ),
          creatorLp
        ),
        insider
      );
      const insiderFields = insiderPublicFields(insider);
      const sectionsOk = [price?.ok, liquidity?.ok, safety?.ok, gas?.ok].filter(Boolean).length;
      verdict.confidence = scoreConfidence({
        ageSeconds: deployer?.token_age_seconds,
        sectionsOk,
        rating: verdict.rating,
        lpLockedOrBurned,
        holderHistoryKnown:
          safety?.top10HoldersPct != null ||
          (typeof deployer?.prior_tokens_found === "number" && deployer.status !== "insufficient_data"),
      });
      const launchpadOut = launchpadPublicFields(launchpad);
      const issuer_controls = knownToken ? issuerControlsForKnownToken(knownToken, safety) : [];
      const issuerNote =
        knownToken && issuer_controls.length
          ? knownToken.kind === "stablecoin" || knownToken.kind === "bridged_stablecoin"
            ? ISSUER_CONTROLS_NOTE
            : "Issuer or chain controls are listed for information and do not by themselves raise the risk rating."
          : null;
      return attachSchemaV2(
        {
          tool: "Pre-trade combo",
          chain,
          address: token,
          checkedAt,
          price,
          liquidity,
          safety,
          gas,
          simulation,
          deployer,
          launchpad: launchpadOut,
          insider,
          ...insiderFields,
          known_token: Boolean(knownToken),
          issuer_controls,
          issuer_controls_note: issuerNote,
          screenSummary: buildScreenSummary({ chain, price, liquidity, safety, gas, simulation, deployer, launchpad: launchpadOut }),
          verdict,
          sources: ["public JSON-RPC", "Chainlink", "on-chain DEX pools"],
          note: SCREEN_NOTE,
        },
        {
          lpLockedOrBurned,
          creatorControlsLiquidity: creatorLp?.controls === true ? true : creatorLp?.controls === false ? false : null,
          insider,
        }
      );
    },
    { ttlMs: CACHE_TTLS.price, cacheIf: preTradeResultCacheable }
    );
  } catch (err) {
    body = insufficientPreTradeBody({ chain, address: token, error: err?.message || err });
  }
  if (!body || body.verdict_rating == null) {
    body = insufficientPreTradeBody({ chain, address: token, error: "pre-trade payload was incomplete" });
  }
  return { status: 200, body };
}
