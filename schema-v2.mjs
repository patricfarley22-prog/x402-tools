// Frozen GET /pre-trade Schema v2 field assembly.
// Derives machine-readable top-level fields from sections already computed by
// pretrade.mjs, trade-sim.mjs, deployer.mjs, and audit.mjs. Does not guess.

import { CACHE_TTLS, cachedCompute } from "./cache.mjs";
import { DEAD_ADDRESSES, EVM_CHAINS, ethCall } from "./onchain.mjs";
import { impersonatesOfficialToken, IMPERSONATION_REASON } from "./stock-tokens.mjs";
import { tokenMetadataLooksSuspicious, SUSPICIOUS_TEXT_REASON } from "./suspicious-text.mjs";

export const SCHEMA_VERSION = "2.0";
export const SCHEMA_V2_RATINGS = ["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"];
export const SCHEMA_V2_CONFIDENCE = ["high", "medium", "low"];

export const REASON_CODES = Object.freeze([
  "CANNOT_BUY",
  "HONEYPOT_SELL_FAILED",
  "HIGH_BUY_TAX",
  "HIGH_SELL_TAX",
  "HIGH_COMBINED_TAX",
  "ELEVATED_TAX",
  "NO_LIQUIDITY",
  "LOW_LIQUIDITY",
  "MINT_AUTHORITY_ACTIVE",
  "FREEZE_AUTHORITY_ACTIVE",
  "OWNER_CAN_MINT",
  "OWNER_CAN_PAUSE",
  "OWNER_CAN_BLACKLIST",
  "OWNER_NOT_RENOUNCED",
  "PROXY_CONTRACT",
  "NO_CONTRACT_BYTECODE",
  "LP_NOT_LOCKED_OR_BURNED",
  "DEPLOYER_PRIOR_RUGS",
  "SIMULATION_NOT_CHECKED",
  "DEPLOYER_INSUFFICIENT_DATA",
  "RPC_PARTIAL_DATA",
  "PRICE_UNAVAILABLE",
  "SAFETY_CHECK_FAILED",
  "LIQUIDITY_CHECK_FAILED",
  "impersonates_official_token",
  "suspicious_text",
  "new_token_unproven",
  "changed_after_launch",
  "creator_controls_liquidity",
  "exempt_wallets_bought_supply",
  "bundled_supply",
  "linked_cluster_concentration",
  "linked_to_prior_rug_wallets",
]);

export const REASON_CODE_SET = new Set(REASON_CODES);

const LOW_LIQUIDITY_USD = 10_000;
const HIGH_TAX_PCT = 25;
const ELEVATED_TAX_PCT = 10;
const HIGH_COMBINED_TAX_PCT = 30;
const LP_BURN_THRESHOLD = 0.9;
const TOTAL_SUPPLY = "0x18160ddd";
const BALANCE_OF = "0x70a08231";
const LP_TIMEOUT_MS = 2500;

function round2(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

function numericTax(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function boolOrNull(value) {
  return typeof value === "boolean" ? value : null;
}

function pad32(hex) {
  return String(hex || "")
    .replace(/^0x/, "")
    .toLowerCase()
    .padStart(64, "0");
}

function decodeUint(data) {
  const hex = String(data || "0x").replace(/^0x/, "");
  if (!hex) return 0n;
  try {
    return BigInt("0x" + hex.slice(0, 64));
  } catch {
    return null;
  }
}

function encodeBalanceOf(holder) {
  return BALANCE_OF + pad32(holder);
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function computeMaxTradeSizeUsd(liquidityUsd) {
  const liq = typeof liquidityUsd === "number" ? liquidityUsd : Number(liquidityUsd);
  if (!Number.isFinite(liq) || liq <= 0) {
    return { impact_2pct: null, impact_5pct: null };
  }
  const quoteReserveUsd = liq / 2;
  const sizeFor = (impact) => round2((quoteReserveUsd * impact) / (1 - impact));
  return {
    impact_2pct: sizeFor(0.02),
    impact_5pct: sizeFor(0.05),
  };
}

export function deepestPoolLiquidityUsd(liquidity) {
  if (!liquidity?.ok) return null;
  const top = Number(liquidity.topPools?.[0]?.liquidityUsd);
  if (Number.isFinite(top) && top > 0) return top;
  const total = Number(liquidity.totalLiquidityUsd);
  if (Number.isFinite(total) && total > 0) return total;
  return null;
}

export function deriveOwnerPowers({ chain, safety }) {
  if (!safety?.ok) {
    return { can_mint: null, can_pause: null, can_blacklist: null, owner_renounced: null };
  }
  if (chain === "solana") {
    const mintActive = safety.mintAuthority != null && safety.mintAuthority !== "";
    const freezeActive = safety.freezeAuthority != null && safety.freezeAuthority !== "";
    return {
      can_mint: mintActive,
      can_pause: null,
      can_blacklist: null,
      owner_renounced: !mintActive && !freezeActive,
    };
  }
  const mintSelector = Boolean(safety.mintSelector);
  const pauseSelector = Boolean(safety.pauseSelector);
  const blacklistSelector = Boolean(safety.blacklistSelector);
  const ownerRenounced = typeof safety.ownerRenounced === "boolean" ? safety.ownerRenounced : null;
  const ownerCan = (selectorPresent) => {
    if (!selectorPresent) return false;
    if (ownerRenounced === true) return false;
    if (ownerRenounced === false) return true;
    return true;
  };
  return {
    can_mint: ownerCan(mintSelector),
    can_pause: ownerCan(pauseSelector),
    can_blacklist: ownerCan(blacklistSelector),
    owner_renounced: ownerRenounced,
  };
}

export function simulationTaxAndSell(simulation) {
  if (!simulation || simulation.status !== "checked") {
    return { buy_tax: null, sell_tax: null, can_sell: null };
  }
  return {
    buy_tax: numericTax(simulation.buy_tax),
    sell_tax: numericTax(simulation.sell_tax),
    can_sell: boolOrNull(simulation.can_sell),
  };
}

async function defaultPairCall(chain, pair, data) {
  return ethCall(chain, pair, data);
}

const CREATOR_LP_SHARE = 0.5;

export async function inspectCreatorControlsLiquidity({
  chain,
  pairAddress,
  deployer,
  lpLockedOrBurned = null,
  rpcCall,
  timeoutMs = LP_TIMEOUT_MS,
} = {}) {
  if (lpLockedOrBurned === true) {
    return { controls: false, deployer_lp_share: null, status: "locked_or_burned" };
  }
  const chainKey = String(chain || "").toLowerCase();
  const pair = String(pairAddress || "").toLowerCase();
  const creator = String(deployer || "").toLowerCase();
  if (chainKey === "solana" || !EVM_CHAINS[chainKey] || !/^0x[a-f0-9]{40}$/.test(pair) || !/^0x[a-f0-9]{40}$/.test(creator)) {
    return { controls: null, deployer_lp_share: null, status: "not_checked" };
  }

  const call =
    typeof rpcCall === "function"
      ? async (data) => rpcCall("eth_call", [{ to: pair, data }, "latest"])
      : async (data) => defaultPairCall(chainKey, pair, data);

  try {
    return await withTimeout(
      (async () => {
        const supply = decodeUint(await call(TOTAL_SUPPLY));
        const held = decodeUint(await call(encodeBalanceOf(creator)));
        if (supply == null || supply <= 0n || held == null) {
          return { controls: null, deployer_lp_share: null, status: "not_checked" };
        }
        const share = Number(held) / Number(supply);
        if (!Number.isFinite(share)) return { controls: null, deployer_lp_share: null, status: "not_checked" };
        const rounded = Math.round(share * 1000) / 1000;
        if (share >= CREATOR_LP_SHARE) {
          return { controls: true, deployer_lp_share: rounded, status: "checked" };
        }
        return { controls: false, deployer_lp_share: rounded, status: "checked" };
      })(),
      Math.max(400, Number(timeoutMs) || LP_TIMEOUT_MS),
      "creator LP check"
    );
  } catch {
    return { controls: null, deployer_lp_share: null, status: "not_checked" };
  }
}

export async function inspectLpLockedOrBurned({
  chain,
  pairAddress,
  rpcCall,
  timeoutMs = LP_TIMEOUT_MS,
} = {}) {
  const chainKey = String(chain || "").toLowerCase();
  const pair = String(pairAddress || "").toLowerCase();
  if (chainKey === "solana" || !EVM_CHAINS[chainKey] || !/^0x[a-f0-9]{40}$/.test(pair)) {
    return null;
  }
  const wrapped = String(EVM_CHAINS[chainKey].wrapped || "").toLowerCase();
  if (pair === wrapped) return null;

  const call =
    typeof rpcCall === "function"
      ? async (data) => rpcCall("eth_call", [{ to: pair, data }, "latest"])
      : async (data) => defaultPairCall(chainKey, pair, data);

  const run = async () => {
    try {
      return await withTimeout(
        (async () => {
          const supply = decodeUint(await call(TOTAL_SUPPLY));
          if (supply == null || supply <= 0n) return null;
          const balances = await Promise.all(
            [...DEAD_ADDRESSES].map(async (holder) => decodeUint(await call(encodeBalanceOf(holder))))
          );
          if (balances.some((bal) => bal == null)) return null;
          const burned = balances.reduce((sum, bal) => sum + bal, 0n);
          const ratio = Number(burned) / Number(supply);
          if (!Number.isFinite(ratio)) return null;
          if (ratio >= LP_BURN_THRESHOLD) return true;
          return null;
        })(),
        Math.max(400, Number(timeoutMs) || LP_TIMEOUT_MS),
        "LP lock/burn check"
      );
    } catch {
      return null;
    }
  };
  if (typeof rpcCall === "function") return run();
  return cachedCompute(`lplock:${chainKey}:${pair}`, run, {
    ttlMs: CACHE_TTLS.lpLock,
    staleTtlMs: CACHE_TTLS.lpLock * 2,
  });
}

function pushCode(codes, code) {
  if (REASON_CODE_SET.has(code) && !codes.includes(code)) codes.push(code);
}

export function buildReasonCodes({
  chain,
  address,
  price,
  liquidity,
  safety,
  simulation,
  deployer,
  ownerPowers,
  lpLockedOrBurned,
  creatorControlsLiquidity = null,
  insider = null,
}) {
  const codes = [];

  if (!price?.ok || price.priceUsd == null) pushCode(codes, "PRICE_UNAVAILABLE");
  if (!safety?.ok) pushCode(codes, "SAFETY_CHECK_FAILED");
  if (chain !== "solana" && !liquidity?.ok) pushCode(codes, "LIQUIDITY_CHECK_FAILED");
  if (!price?.ok || !liquidity?.ok || !safety?.ok || liquidity?.discoveryComplete === false) {
    pushCode(codes, "RPC_PARTIAL_DATA");
  }

  if (chain !== "solana" && liquidity?.ok && liquidity.discoveryComplete !== false) {
    if (!liquidity.poolCount) pushCode(codes, "NO_LIQUIDITY");
    else if (Number(liquidity.totalLiquidityUsd) > 0 && Number(liquidity.totalLiquidityUsd) < LOW_LIQUIDITY_USD) {
      pushCode(codes, "LOW_LIQUIDITY");
    }
  }

  if (safety?.ok) {
    if (chain === "solana") {
      if (safety.mintAuthority) pushCode(codes, "MINT_AUTHORITY_ACTIVE");
      if (safety.freezeAuthority) pushCode(codes, "FREEZE_AUTHORITY_ACTIVE");
    } else {
      if (!safety.bytecodeSize) pushCode(codes, "NO_CONTRACT_BYTECODE");
      if (safety.proxy) pushCode(codes, "PROXY_CONTRACT");
      if (ownerPowers?.can_mint === true) pushCode(codes, "OWNER_CAN_MINT");
      if (ownerPowers?.can_pause === true) pushCode(codes, "OWNER_CAN_PAUSE");
      if (ownerPowers?.can_blacklist === true) pushCode(codes, "OWNER_CAN_BLACKLIST");
      if (safety.owner && safety.ownerRenounced === false) pushCode(codes, "OWNER_NOT_RENOUNCED");
    }
  }

  if (!simulation || simulation.status !== "checked") {
    pushCode(codes, "SIMULATION_NOT_CHECKED");
  } else {
    if (simulation.can_buy === false) pushCode(codes, "CANNOT_BUY");
    if (simulation.can_sell === false) pushCode(codes, "HONEYPOT_SELL_FAILED");
    const buyTax = numericTax(simulation.buy_tax);
    const sellTax = numericTax(simulation.sell_tax);
    if (buyTax != null && buyTax >= HIGH_TAX_PCT) pushCode(codes, "HIGH_BUY_TAX");
    if (sellTax != null && sellTax >= HIGH_TAX_PCT) pushCode(codes, "HIGH_SELL_TAX");
    if (buyTax != null && sellTax != null && buyTax + sellTax >= HIGH_COMBINED_TAX_PCT) {
      pushCode(codes, "HIGH_COMBINED_TAX");
    }
    const elevatedBuy = buyTax != null && buyTax >= ELEVATED_TAX_PCT && buyTax < HIGH_TAX_PCT;
    const elevatedSell = sellTax != null && sellTax >= ELEVATED_TAX_PCT && sellTax < HIGH_TAX_PCT;
    if (elevatedBuy || elevatedSell) pushCode(codes, "ELEVATED_TAX");
  }

  if (lpLockedOrBurned === false) pushCode(codes, "LP_NOT_LOCKED_OR_BURNED");
  if (creatorControlsLiquidity === true) pushCode(codes, "creator_controls_liquidity");
  if (insider && insider.status !== "not_checked") {
    if (typeof insider.exempt_wallets_supply_pct === "number" && insider.exempt_wallets_supply_pct >= 20) {
      pushCode(codes, "exempt_wallets_bought_supply");
    }
    if (typeof insider.bundled_supply_pct === "number" && insider.bundled_supply_pct >= 30) {
      pushCode(codes, "bundled_supply");
    }
    if (typeof insider.largest_cluster_supply_pct === "number" && insider.largest_cluster_supply_pct >= 30) {
      pushCode(codes, "linked_cluster_concentration");
    }
    if (insider.ring_link === "strong") pushCode(codes, "linked_to_prior_rug_wallets");
  }

  const rugs = deployer?.prior_rugs_found;
  if (typeof rugs === "number" && rugs > 0) pushCode(codes, "DEPLOYER_PRIOR_RUGS");
  if (
    !deployer ||
    deployer.status === "insufficient_data" ||
    deployer.prior_rugs_found === "insufficient_data" ||
    deployer.prior_tokens_found === "insufficient_data"
  ) {
    pushCode(codes, "DEPLOYER_INSUFFICIENT_DATA");
  }

  if (
    impersonatesOfficialToken({
      chain,
      address,
      name: safety?.name,
      symbol: safety?.symbol,
    })
  ) {
    pushCode(codes, "impersonates_official_token");
  }
  if (tokenMetadataLooksSuspicious({ name: safety?.name, symbol: safety?.symbol })) {
    pushCode(codes, "suspicious_text");
  }

  const ageRaw = deployer?.token_age_seconds;
  const ageSeconds = ageRaw == null || ageRaw === "" ? null : Number(ageRaw);
  if (ageSeconds != null && Number.isFinite(ageSeconds) && ageSeconds >= 0 && ageSeconds < 72 * 60 * 60) {
    pushCode(codes, "new_token_unproven");
  }

  return codes.filter((code) => code !== "SAFE" && REASON_CODE_SET.has(code));
}

export function applyMetadataReasonCodes(verdict, reasonCodes) {
  const next = {
    rating: verdict?.rating || "INSUFFICIENT_DATA",
    confidence: verdict?.confidence || "low",
    reasons: Array.isArray(verdict?.reasons) ? [...verdict.reasons] : [],
    disclaimer: verdict?.disclaimer || "",
  };
  if (reasonCodes.includes("impersonates_official_token")) {
    if (!next.reasons.includes(IMPERSONATION_REASON)) next.reasons.push(IMPERSONATION_REASON);
    if (next.rating !== "INSUFFICIENT_DATA") next.rating = "HIGH_RISK";
  }
  if (reasonCodes.includes("suspicious_text")) {
    if (!next.reasons.includes(SUSPICIOUS_TEXT_REASON)) next.reasons.push(SUSPICIOUS_TEXT_REASON);
    if (next.rating === "LOW_RISK") next.rating = "ELEVATED_RISK";
  }
  if (reasonCodes.includes("new_token_unproven") && next.rating === "LOW_RISK") {
    next.rating = "ELEVATED_RISK";
  }
  if (reasonCodes.includes("creator_controls_liquidity") && next.rating === "LOW_RISK") {
    next.rating = "ELEVATED_RISK";
    const reason = "The deployer still holds at least half of the pool LP tokens, so that liquidity can be removed.";
    if (!next.reasons.includes(reason)) next.reasons.push(reason);
  }
  if (reasonCodes.includes("exempt_wallets_bought_supply") && next.rating === "LOW_RISK") {
    next.rating = "ELEVATED_RISK";
  }
  if (reasonCodes.includes("bundled_supply") && next.rating === "LOW_RISK") {
    next.rating = "ELEVATED_RISK";
  }
  if (reasonCodes.includes("linked_cluster_concentration") && next.rating === "LOW_RISK") {
    next.rating = "ELEVATED_RISK";
  }
  if (reasonCodes.includes("linked_to_prior_rug_wallets") && next.rating === "LOW_RISK") {
    next.rating = "ELEVATED_RISK";
  }
  return next;
}

export function buildNotChecked({
  chain,
  price,
  liquidity,
  safety,
  gas,
  simulation,
  deployer,
  ownerPowers,
  maxTradeSizeUsd,
  lpLockedOrBurned,
  buyTax,
  sellTax,
  canSell,
}) {
  const skipped = [];
  const add = (name) => {
    if (name && !skipped.includes(name)) skipped.push(name);
  };

  if (!price?.ok) add("price");
  if (!liquidity?.ok) add("liquidity");
  if (!safety?.ok) add("safety");
  if (!gas?.ok) add("gas");

  if (!simulation || simulation.status !== "checked") add("simulation");
  if (buyTax == null) add("buy_tax");
  if (sellTax == null) add("sell_tax");
  if (canSell == null) add("can_sell");

  if (maxTradeSizeUsd?.impact_2pct == null && maxTradeSizeUsd?.impact_5pct == null) add("max_trade_size_usd");
  if (lpLockedOrBurned == null) add("lp_locked_or_burned");

  if (!deployer || deployer.status === "insufficient_data") add("deployer");
  if (deployer?.prior_tokens_found === "insufficient_data") add("prior_tokens_found");
  if (deployer?.prior_rugs_found === "insufficient_data") add("prior_rugs_found");

  if (ownerPowers?.can_mint == null) add("owner_powers.can_mint");
  if (ownerPowers?.can_pause == null) add("owner_powers.can_pause");
  if (ownerPowers?.can_blacklist == null) add("owner_powers.can_blacklist");
  if (ownerPowers?.owner_renounced == null) add("owner_powers.owner_renounced");

  if (chain === "solana") {
    add("simulation");
    add("buy_tax");
    add("sell_tax");
    add("can_sell");
    add("max_trade_size_usd");
    add("lp_locked_or_burned");
    add("deployer");
  }

  return skipped;
}

export function attachSchemaV2(body, { lpLockedOrBurned = null, creatorControlsLiquidity = null, insider = null } = {}) {
  const chain = body?.chain;
  const price = body?.price;
  const liquidity = body?.liquidity;
  const safety = body?.safety;
  const gas = body?.gas;
  const simulation = body?.simulation;
  const deployer = body?.deployer;
  const verdict = body?.verdict || {
    rating: "INSUFFICIENT_DATA",
    confidence: "low",
    reasons: [],
    disclaimer: "",
  };

  const { buy_tax, sell_tax, can_sell } = simulationTaxAndSell(simulation);
  const owner_powers = deriveOwnerPowers({ chain, safety });
  const poolLiquidityUsd = chain === "solana" ? null : deepestPoolLiquidityUsd(liquidity);
  const computedSize = computeMaxTradeSizeUsd(poolLiquidityUsd);
  const max_trade_size_usd =
    computedSize.impact_2pct == null && computedSize.impact_5pct == null
      ? { impact_2pct: null, impact_5pct: null }
      : computedSize;
  const lp_locked_or_burned = typeof lpLockedOrBurned === "boolean" ? lpLockedOrBurned : null;
  const data_timestamp = body?.checkedAt || new Date().toISOString();

  const reason_codes = buildReasonCodes({
    chain,
    address: body?.address,
    price,
    liquidity,
    safety,
    simulation,
    deployer,
    ownerPowers: owner_powers,
    lpLockedOrBurned: lp_locked_or_burned,
    creatorControlsLiquidity,
    insider: insider || body?.insider || null,
  });
  const rated = applyMetadataReasonCodes(verdict, reason_codes);
  const insiderRated = applyInsiderHighRisk(rated, insider || body?.insider || null);
  verdict.rating = rated.rating;
  verdict.reasons = rated.reasons;
  verdict.confidence = rated.confidence;
  verdict.disclaimer = rated.disclaimer;
  verdict.rating = insiderRated.rating;
  verdict.reasons = insiderRated.reasons;
  const rating = SCHEMA_V2_RATINGS.includes(verdict.rating) ? verdict.rating : "INSUFFICIENT_DATA";
  const confidence = SCHEMA_V2_CONFIDENCE.includes(verdict.confidence) ? verdict.confidence : "low";
  const not_checked = buildNotChecked({
    chain,
    price,
    liquidity,
    safety,
    gas,
    simulation,
    deployer,
    ownerPowers: owner_powers,
    maxTradeSizeUsd: max_trade_size_usd,
    lpLockedOrBurned: lp_locked_or_burned,
    buyTax: buy_tax,
    sellTax: sell_tax,
    canSell: can_sell,
  });

  return {
    ...body,
    schema_version: SCHEMA_VERSION,
    verdict: {
      rating,
      confidence,
      reasons: Array.isArray(verdict.reasons) ? verdict.reasons : [],
      disclaimer: verdict.disclaimer,
    },
    verdict_rating: rating,
    reason_codes,
    buy_tax,
    sell_tax,
    can_sell,
    max_trade_size_usd,
    lp_locked_or_burned,
    owner_powers,
    deployer,
    data_timestamp,
    confidence,
    not_checked,
    known_token: Boolean(body?.known_token),
    issuer_controls: Array.isArray(body?.issuer_controls) ? body.issuer_controls : [],
    issuer_controls_note: body?.issuer_controls_note || null,
    snipe_tax_exempt_wallets: body?.snipe_tax_exempt_wallets ?? null,
    exempt_wallets_supply_pct: body?.exempt_wallets_supply_pct ?? null,
    bundled_supply_pct: body?.bundled_supply_pct ?? null,
    linked_cluster_count: body?.linked_cluster_count ?? null,
    largest_cluster_supply_pct: body?.largest_cluster_supply_pct ?? null,
    fresh_wallet_early_buyers: body?.fresh_wallet_early_buyers ?? null,
    ring_link: body?.ring_link || "none",
    ring_evidence: Array.isArray(body?.ring_evidence) ? body.ring_evidence : [],
  };
}

function applyInsiderHighRisk(verdict, insider) {
  const next = {
    rating: verdict?.rating || "INSUFFICIENT_DATA",
    reasons: Array.isArray(verdict?.reasons) ? [...verdict.reasons] : [],
  };
  if (!insider || insider.status === "not_checked") return next;
  const exemptPct = insider.exempt_wallets_supply_pct;
  const clusterPct = insider.largest_cluster_supply_pct;
  if (typeof exemptPct === "number" && exemptPct >= 20) {
    const reason = `Wallets exempted from the Pons V2 snipe tax bought ${exemptPct}% of supply in the first minutes.`;
    if (!next.reasons.includes(reason)) next.reasons.push(reason);
    if (exemptPct >= 50) next.rating = "HIGH_RISK";
  }
  if (typeof clusterPct === "number" && clusterPct >= 30) {
    const reason = `The largest linked early-buyer cluster holds ${clusterPct}% of supply.`;
    if (!next.reasons.includes(reason)) next.reasons.push(reason);
    if (clusterPct >= 50) next.rating = "HIGH_RISK";
  }
  if (insider.ring_link === "strong") {
    const source = insider.ring_evidence?.[0]?.source;
    const reason = source
      ? `This launch is linked to wallets named in a public report: ${source}`
      : "This launch is linked to early-buyer wallets from a token that later resolved RUG.";
    if (!next.reasons.includes(reason)) next.reasons.push(reason);
    const other =
      (typeof exemptPct === "number" && exemptPct >= 20) ||
      (typeof clusterPct === "number" && clusterPct >= 30) ||
      (typeof insider.bundled_supply_pct === "number" && insider.bundled_supply_pct >= 30);
    if (other) next.rating = "HIGH_RISK";
  }
  next.reasons = next.reasons.slice(0, 16);
  return next;
}
