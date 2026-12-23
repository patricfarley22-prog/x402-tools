// Patric's x402 Tools — tiny paid APIs that AI agents pay for (Base mainnet USDC)
//
// FREE pages:
//   GET /          -> HTML storefront for browsers, JSON catalog for machines
//   GET /preview   -> top 3 launchpads (checks the data works)
//   GET /check     -> self-test: confirms all paywalls are working
//   GET /llms.txt  -> machine-readable agent discovery file
//   GET /openapi.json -> OpenAPI 3.1 spec
//   GET /.well-known/x402 -> x402 discovery document
//   GET /.well-known/x402.json -> same discovery document (.json alias)
//   GET /stats     -> in-memory unpaid-vs-paid funnel counters
//   GET /logo.png /favicon.ico -> branding
//   GET /bazaar-status -> PayAI Bazaar listing count for this payTo
//
// PAID pages (USDC on Base mainnet):
//   GET /report                              $0.01  launchpad fee leaderboard
//   GET /safety?chain=base&address=0x...     $0.02  coin safety check (your filter)
//   GET /price?symbol=ETH                    $0.01  token price lookup
//   GET /wallet?chain=base&address=0x...     $0.02  wallet security screen
//   GET /gas?chain=base                      $0.01  EVM gas fee snapshot
//   GET /dex?address=0x...                   $0.01  DexScreener pool snapshot
//   GET /dex/trending                        $0.01  top surging DEX pairs
//   GET /dex/liquidity?token=...             $0.02  aggregated token liquidity depth
//   GET /dex/new-pairs                       $0.02  freshly created DEX pools
//   GET /bundle?address=0x...&chain=base     $0.03  pre-trade pack
//   GET /audit?token=...&chain=base|solana   $0.03  Solana + Base token safety audit
//   GET /launches?chain=all&minLiquidity=    $0.02  fresh Base & Solana launches
//   GET /deep-audit?token=...                $0.05  composite safety, DEX, price, holder, and launch audit
//
// Nothing to edit. Double-click the START file for your computer.
// The first time, it asks for the PUBLIC wallet address that should get paid.
// NEVER type a private key or seed phrase into this or anything else.

import express from "express";
import fs from "node:fs";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { pathToFileURL } from "node:url";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { catalogJson, renderDashboard, wantsJsonCatalog } from "./dashboard.mjs";
import {
  CACHE_TTLS,
  REQUEST_BUDGET_MS,
  UPSTREAM_TIMEOUT_MS,
  cacheHeaderMiddleware,
  cacheStats,
  cachedCompute,
  cachedJson,
  requestBudgetMiddleware,
  withBudget,
} from "./cache.mjs";
import { auditToken } from "./audit.mjs";
import { deepAudit } from "./deep-audit.mjs";
import { listLaunches } from "./launches.mjs";
import { listNewPairs, listTrending, tokenLiquidity } from "./dex-expand.mjs";
import { openApiSpec, wellKnownX402 } from "./discovery.mjs";
import { createFunnelStats, funnelStatsMiddleware, snapshotFunnelStats } from "./stats.mjs";

// ---------------- Settings (Base mainnet USDC) ----------------
const PORT = Number(process.env.PORT) || 4021;
const NETWORK = "eip155:8453"; // Base mainnet
const FACILITATOR_URL = "https://facilitator.payai.network"; // free public mainnet facilitator (no API key required)
const PUBLIC_BASE_URL = "https://x402-tools.onrender.com";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const REPORT_PRICE = "$0.01";
const SAFETY_PRICE = "$0.02";
const PRICE_PRICE = "$0.01";
const WALLET_PRICE = "$0.02";
const GAS_PRICE = "$0.01";
const DEX_PRICE = "$0.01";
const DEX_TRENDING_PRICE = "$0.01";
const DEX_LIQUIDITY_PRICE = "$0.02";
const DEX_NEW_PAIRS_PRICE = "$0.02";
const BUNDLE_PRICE = "$0.03";
const AUDIT_PRICE = "$0.03";
const LAUNCHES_PRICE = "$0.02";
const DEEP_AUDIT_PRICE = "$0.05";
const PUBLIC_DIR = new URL("./public/", import.meta.url);
const ADDRESS_FILE = new URL("./payto.txt", import.meta.url);
const LLAMA_URL =
  "https://api.llama.fi/overview/fees?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true&dataType=dailyFees";
const GOPLUS_URL = "https://api.gopluslabs.io/api/v1/token_security/";

// Chains the safety check understands (name -> chain id)
const CHAINS = {
  ethereum: 1,
  eth: 1,
  bsc: 56,
  bnb: 56,
  base: 8453,
  arbitrum: 42161,
  polygon: 137,
  robinhood: 4663,
  "robinhood-chain": 4663,
};

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

// ---------------- Ask once for the address that gets paid ----------------
async function getPayToAddress() {
  if (fs.existsSync(ADDRESS_FILE)) {
    const saved = fs.readFileSync(ADDRESS_FILE, "utf8").trim();
    if (ADDRESS_RE.test(saved)) return saved;
  }
  const rl = readline.createInterface({ input, output });
  console.log("\nFirst-time setup.");
  console.log("Paste the PUBLIC wallet address that should receive payments.");
  console.log("(Your Coinbase Wallet / Base address. It starts with 0x. Never a private key.)\n");
  let addr = "";
  while (!ADDRESS_RE.test(addr)) {
    addr = (await rl.question("Wallet address: ")).trim();
    if (!ADDRESS_RE.test(addr)) {
      console.log("That doesn't look right. It should be 0x followed by 40 letters/numbers. Try again.");
    }
  }
  rl.close();
  fs.writeFileSync(ADDRESS_FILE, addr + "\n");
  console.log("Saved. You won't be asked again (delete payto.txt to change it).\n");
  return addr;
}

// ---------------- Tool 1: launchpad fee report (DefiLlama) ----------------
const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

async function buildReport() {
  const data = await fetchJson(LLAMA_URL);

  const rows = (data.protocols || [])
    .filter((p) => String(p.category || "").toLowerCase() === "launchpad")
    .map((p) => {
      const change =
        typeof p.change_7dover7d === "number" ? p.change_7dover7d :
        typeof p.change_7d === "number" ? p.change_7d : null;
      return {
        name: p.displayName || p.name,
        chains: Array.isArray(p.chains) ? p.chains : [],
        fees24h: Math.round(num(p.total24h)),
        fees7d: Math.round(num(p.total7d)),
        fees30d: Math.round(num(p.total30d)),
        change7dPct: change === null ? null : Math.round(change * 10) / 10,
      };
    })
    .filter((r) => r.fees7d > 0)
    .sort((a, b) => b.fees7d - a.fees7d);

  const total7d = rows.reduce((s, r) => s + r.fees7d, 0);
  const withShare = rows.map((r) => ({
    ...r,
    share7dPct: total7d ? Math.round((1000 * r.fees7d) / total7d) / 10 : 0,
  }));

  return {
    report: "Crypto launchpad fee leaderboard",
    source: "DefiLlama (fees, USD)",
    generatedAt: new Date().toISOString(),
    launchpadsTracked: withShare.length,
    totalLaunchpadFees7d: total7d,
    top15By7dFees: withShare.slice(0, 15),
    biggestGainers7d: withShare
      .filter((r) => r.change7dPct !== null && r.fees7d >= 1000)
      .sort((a, b) => b.change7dPct - a.change7dPct)
      .slice(0, 5),
    robinhoodChainLaunchpads: withShare.filter((r) => r.chains.some((c) => /robinhood/i.test(c))),
    note: "Data only, not financial advice.",
  };
}

async function getReport() {
  return buildReport();
}

// ---------------- Tool 2: coin safety check (GoPlus + your filter) ----------------
const DEAD = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
]);
const pct = (v) => Math.round(num(v) * 1000) / 10; // 0.123 -> 12.3 (%)
const yes = (v) => String(v) === "1";

// Pure function so it can be tested without the internet
export function judgeToken(t) {
  const skip = [];
  const caution = [];
  const good = [];

  if (yes(t.is_honeypot)) skip.push("Honeypot: you may not be able to sell.");
  if (yes(t.cannot_sell_all)) skip.push("You can't sell your whole bag.");
  const buyTax = pct(t.buy_tax);
  const sellTax = pct(t.sell_tax);
  if (sellTax > 10 || buyTax > 10) skip.push(`High tax: buy ${buyTax}%, sell ${sellTax}%.`);
  else if (sellTax > 5 || buyTax > 5) caution.push(`Tax: buy ${buyTax}%, sell ${sellTax}%.`);
  else good.push(`Low tax: buy ${buyTax}%, sell ${sellTax}%.`);

  if (yes(t.hidden_owner)) skip.push("Hidden owner.");
  if (yes(t.can_take_back_ownership)) skip.push("Owner can take back control.");
  if (yes(t.slippage_modifiable)) skip.push("Owner can change the tax.");
  if (yes(t.transfer_pausable)) caution.push("Owner can pause trading.");
  if (yes(t.is_blacklisted)) caution.push("Has a blacklist (owner can block wallets).");
  if (yes(t.is_mintable)) caution.push("More tokens can be minted.");
  if (yes(t.is_proxy)) caution.push("Upgradeable contract (code can change).");
  if (t.is_open_source !== undefined && !yes(t.is_open_source)) skip.push("Contract code is not verified/public.");

  // Top-10 holders, ignoring burn addresses and locked/LP contracts
  const holders = Array.isArray(t.holders) ? t.holders : [];
  const realHolders = holders.filter(
    (h) => !DEAD.has(String(h.address || "").toLowerCase()) && !yes(h.is_locked)
  );
  const top10 = Math.round(realHolders.slice(0, 10).reduce((s, h) => s + num(h.percent), 0) * 1000) / 10;
  if (holders.length) {
    if (top10 > 30) skip.push(`Top 10 wallets hold ${top10}% (over 30%).`);
    else if (top10 > 20) caution.push(`Top 10 wallets hold ${top10}%.`);
    else good.push(`Top 10 wallets hold ${top10}%.`);
  }

  const devPct = pct(t.creator_percent);
  if (devPct > 10) skip.push(`Dev wallet holds ${devPct}%.`);
  else if (devPct > 5) caution.push(`Dev wallet holds ${devPct}%.`);

  // Liquidity: how much of the pool is locked or burned
  const lp = Array.isArray(t.lp_holders) ? t.lp_holders : [];
  if (lp.length) {
    const lockedPct = Math.round(
      lp
        .filter((h) => yes(h.is_locked) || DEAD.has(String(h.address || "").toLowerCase()))
        .reduce((s, h) => s + num(h.percent), 0) * 1000
    ) / 10;
    if (lockedPct < 50) skip.push(`Only ${lockedPct}% of liquidity is locked or burned.`);
    else if (lockedPct < 90) caution.push(`${lockedPct}% of liquidity is locked or burned.`);
    else good.push(`${lockedPct}% of liquidity is locked or burned.`);
  } else {
    caution.push("Couldn't see who holds the liquidity.");
  }

  const verdict = skip.length ? "SKIP" : caution.length ? "CAUTION" : "PASS";
  return {
    verdict,
    plainEnglish:
      verdict === "SKIP" ? "Red flags found. Skip it." :
      verdict === "CAUTION" ? "No deal-breakers, but check the warnings first." :
      "Passed the safety filter. Still do your own research.",
    redFlags: skip,
    warnings: caution,
    goodSigns: good,
    stats: {
      name: t.token_name || null,
      symbol: t.token_symbol || null,
      holderCount: t.holder_count ? Number(t.holder_count) : null,
      top10HoldersPct: holders.length ? top10 : null,
      devPct,
      buyTaxPct: buyTax,
      sellTaxPct: sellTax,
    },
  };
}

async function safetyCheck(chainName, address) {
  const chainId = CHAINS[String(chainName || "").toLowerCase()];
  if (!chainId) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: Object.keys(CHAINS) } };
  }
  if (!ADDRESS_RE.test(String(address || ""))) {
    return { status: 400, body: { error: "address must be a 0x contract address" } };
  }
  const data = await fetchJson(`${GOPLUS_URL}${chainId}?contract_addresses=${address}`);
  const result = data && data.result ? data.result : {};
  const t = result[address.toLowerCase()] || result[address];
  if (!t) {
    return {
      status: 404,
      body: { error: "No security data for this token on this chain yet.", chain: chainName, address },
    };
  }
  return {
    status: 200,
    body: {
      tool: "Coin safety check",
      chain: chainName,
      address,
      checkedAt: new Date().toISOString(),
      ...judgeToken(t),
      source: "GoPlus Security + Patric's filter",
      note: "Safety screen only, not financial advice.",
    },
  };
}

// ---------------- Shared helpers for the new tools ----------------
const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const PRICE_CHAINS = {
  ethereum: "ethereum",
  eth: "ethereum",
  bsc: "bsc",
  bnb: "bsc",
  base: "base",
  arbitrum: "arbitrum",
  polygon: "polygon",
  matic: "polygon",
  solana: "solana",
  sol: "solana",
};
const WALLET_CHAINS = {
  ethereum: 1,
  eth: 1,
  bsc: 56,
  bnb: 56,
  base: 8453,
  arbitrum: 42161,
  polygon: 137,
};
const SYMBOL_IDS = {
  BTC: "coingecko:bitcoin",
  BITCOIN: "coingecko:bitcoin",
  ETH: "coingecko:ethereum",
  ETHEREUM: "coingecko:ethereum",
  WETH: "coingecko:weth",
  SOL: "coingecko:solana",
  SOLANA: "coingecko:solana",
  USDC: "coingecko:usd-coin",
  USDT: "coingecko:tether",
  DAI: "coingecko:dai",
  BNB: "coingecko:binancecoin",
  BSC: "coingecko:binancecoin",
  MATIC: "coingecko:polygon-ecosystem-token",
  POL: "coingecko:polygon-ecosystem-token",
};
const GOPLUS_ADDRESS_URL = "https://api.gopluslabs.io/api/v1/address_security/";
const LLAMA_COINS_URL = "https://coins.llama.fi/prices/current/";
const LLAMA_PCT_URL = "https://coins.llama.fi/percentage/";
const DEXSCREENER_URL = "https://api.dexscreener.com/latest/dex/tokens/";
const DEXSCREENER_SEARCH_URL = "https://api.dexscreener.com/latest/dex/search?q=";
const DEXSCREENER_TOKEN_PAIRS_URL = "https://api.dexscreener.com/token-pairs/v1/";
const GAS_CHAINS = {
  base: { rpc: "https://mainnet.base.org", nativeId: "coingecko:ethereum", nativeSymbol: "ETH" },
  ethereum: { rpc: "https://ethereum-rpc.publicnode.com", nativeId: "coingecko:ethereum", nativeSymbol: "ETH" },
  bsc: { rpc: "https://bsc-dataseed.binance.org", nativeId: "coingecko:binancecoin", nativeSymbol: "BNB" },
  arbitrum: { rpc: "https://arb1.arbitrum.io/rpc", nativeId: "coingecko:ethereum", nativeSymbol: "ETH" },
  polygon: { rpc: "https://polygon-bor-rpc.publicnode.com", nativeId: "coingecko:polygon-ecosystem-token", nativeSymbol: "POL" },
};

async function fetchJson(url, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  return cachedJson(url, { timeoutMs });
}

function round(n, digits = 6) {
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

// ---------------- Tool 3: token price lookup (DefiLlama + DexScreener) ----------------
function sameTokenAddress(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (left.startsWith("0x") || right.startsWith("0x")) return left.toLowerCase() === right.toLowerCase();
  return left === right;
}

function pickDexPair(pairs, chain, address) {
  const asBase = (pairs || []).filter((p) => sameTokenAddress(p.baseToken?.address, address));
  const onChain = chain ? asBase.filter((p) => String(p.chainId || "").toLowerCase() === chain) : asBase;
  const pool = onChain.length ? onChain : asBase;
  pool.sort((a, b) => num(b.liquidity?.usd) - num(a.liquidity?.usd));
  return pool[0] || null;
}

function llamaCoinPath(coinId) {
  return String(coinId)
    .split(",")
    .map((id) => {
      const i = id.indexOf(":");
      if (i === -1) return encodeURIComponent(id);
      return `${encodeURIComponent(id.slice(0, i))}:${encodeURIComponent(id.slice(i + 1))}`;
    })
    .join(",");
}

async function llamaPrice(coinId) {
  const data = await fetchJson(LLAMA_COINS_URL + llamaCoinPath(coinId));
  const coins = data && data.coins ? data.coins : {};
  return coins[coinId] || coins[Object.keys(coins)[0]] || null;
}

async function llamaChange24h(coinId) {
  try {
    const data = await fetchJson(`${LLAMA_PCT_URL}${llamaCoinPath(coinId)}?period=24h`);
    const coins = data && data.coins ? data.coins : {};
    const v = coins[coinId] ?? coins[Object.keys(coins)[0]];
    return typeof v === "number" && Number.isFinite(v) ? round(v, 2) : null;
  } catch {
    return null;
  }
}

async function dexScreenerToken(address, chain) {
  try {
    const data = await fetchJson(DEXSCREENER_URL + encodeURIComponent(address));
    return pickDexPair(data.pairs, chain, address);
  } catch {
    return null;
  }
}

function priceBody({ query, priceUsd, symbol, decimals, confidence, change24hPct, liquidityUsd, volume24hUsd, source }) {
  return {
    tool: "Token price lookup",
    query,
    priceUsd,
    symbol: symbol || null,
    decimals: decimals ?? null,
    confidence: confidence ?? null,
    change24hPct: change24hPct ?? null,
    liquidityUsd: liquidityUsd ?? null,
    volume24hUsd: volume24hUsd ?? null,
    source,
    checkedAt: new Date().toISOString(),
    note: "Market data only, not financial advice.",
  };
}

async function lookupPrice(query) {
  const symbolRaw = String(query.symbol || "").trim();
  const chainRaw = String(query.chain || "").trim().toLowerCase();
  const addressRaw = String(query.address || "").trim();

  if (chainRaw || addressRaw) {
    const chain = PRICE_CHAINS[chainRaw];
    if (!chain) {
      return { status: 400, body: { error: "Unknown chain", supportedChains: ["base", "ethereum", "bsc", "arbitrum", "polygon", "solana"] } };
    }
    if (!addressRaw) {
      return { status: 400, body: { error: "address is required when chain is set" } };
    }
    if (chain === "solana") {
      if (!isSolanaAddress(addressRaw)) {
        return { status: 400, body: { error: "address must be a Solana mint address" } };
      }
    } else if (!isEvmAddress(addressRaw)) {
      return { status: 400, body: { error: "address must be a 0x token address" } };
    }

    const cacheKey = `price:token:${chain}:${chain === "solana" ? addressRaw : addressRaw.toLowerCase()}`;
    try {
      const body = await cachedCompute(
        cacheKey,
        async () => {
          const llamaId = `${chain}:${chain === "solana" ? addressRaw : addressRaw.toLowerCase()}`;
          let llama = null;
          try {
            llama = await llamaPrice(llamaId);
          } catch {
            llama = null;
          }
          const dex = await dexScreenerToken(addressRaw, chain);
          const changeFromLlama = llama ? await llamaChange24h(llamaId) : null;
          const changeFromDex = dex && dex.priceChange && typeof dex.priceChange.h24 === "number" ? dex.priceChange.h24 : null;

          if (llama && typeof llama.price === "number") {
            return priceBody({
              query: { chain, address: addressRaw },
              priceUsd: llama.price,
              symbol: llama.symbol || dex?.baseToken?.symbol || null,
              decimals: llama.decimals ?? null,
              confidence: llama.confidence ?? null,
              change24hPct: changeFromLlama ?? changeFromDex,
              liquidityUsd: dex ? num(dex.liquidity?.usd) || null : null,
              volume24hUsd: dex ? num(dex.volume?.h24) || null : null,
              source: dex ? "DefiLlama Coins + DexScreener" : "DefiLlama Coins",
            });
          }

          if (dex && dex.priceUsd) {
            return priceBody({
              query: { chain, address: addressRaw },
              priceUsd: num(dex.priceUsd),
              symbol: dex.baseToken?.symbol || null,
              decimals: null,
              confidence: null,
              change24hPct: changeFromDex,
              liquidityUsd: num(dex.liquidity?.usd) || null,
              volume24hUsd: num(dex.volume?.h24) || null,
              source: "DexScreener",
            });
          }

          const err = new Error("Price not found for this token.");
          err.status = 404;
          err.body = { error: "Price not found for this token.", chain, address: addressRaw };
          throw err;
        },
        { ttlMs: CACHE_TTLS.price }
      );
      return { status: 200, body };
    } catch (err) {
      if (err && err.status === 404) return { status: 404, body: err.body };
      throw err;
    }
  }

  if (!symbolRaw) {
    return {
      status: 400,
      body: { error: "Provide ?symbol=ETH or ?chain=base&address=0x..." },
    };
  }

  const symbol = symbolRaw.toUpperCase();
  const coinId = SYMBOL_IDS[symbol] || `coingecko:${symbolRaw.toLowerCase()}`;
  const cacheKey = `price:symbol:${coinId}`;
  try {
    const body = await cachedCompute(
      cacheKey,
      async () => {
        let llama = null;
        try {
          llama = await llamaPrice(coinId);
        } catch {
          llama = null;
        }
        if (!llama || typeof llama.price !== "number") {
          const err = new Error("Price not found for this symbol.");
          err.status = 404;
          err.body = { error: "Price not found for this symbol.", symbol: symbolRaw };
          throw err;
        }
        return priceBody({
          query: { symbol },
          priceUsd: llama.price,
          symbol: llama.symbol || symbol,
          decimals: llama.decimals ?? null,
          confidence: llama.confidence ?? null,
          change24hPct: await llamaChange24h(coinId),
          liquidityUsd: null,
          volume24hUsd: null,
          source: "DefiLlama Coins",
        });
      },
      { ttlMs: CACHE_TTLS.price }
    );
    return { status: 200, body };
  } catch (err) {
    if (err && err.status === 404) return { status: 404, body: err.body };
    throw err;
  }
}

// ---------------- Tool 4: wallet security screen (GoPlus Address Security) ----------------
const WALLET_FLAGGED = [
  ["phishing_activities", "Phishing activity"],
  ["stealing_attack", "Stealing attack"],
  ["honeypot_related_address", "Related to a honeypot or scam token"],
  ["darkweb_transactions", "Dark web transactions"],
  ["cybercrime", "Cybercrime"],
  ["money_laundering", "Money laundering"],
  ["sanctioned", "Sanctioned address"],
  ["mixer", "Coin mixer"],
  ["fake_kyc", "Fake KYC"],
  ["blackmail_activities", "Blackmail activity"],
  ["financial_crime", "Financial crime"],
];
const WALLET_CAUTION = [
  ["blacklist_doubt", "Suspected malicious / blacklisted"],
  ["malicious_mining_activities", "Malicious mining activity"],
  ["gas_abuse", "Gas abuse"],
  ["fake_token", "Fake token"],
  ["fake_standard_interface", "Fake standard interface"],
  ["reinit", "Contract can be redeployed / reinitialized"],
];

export function judgeWallet(t) {
  const flags = [];
  let flagged = false;
  let caution = false;

  for (const [key, label] of WALLET_FLAGGED) {
    if (yes(t[key])) {
      flags.push(label);
      flagged = true;
    }
  }
  for (const [key, label] of WALLET_CAUTION) {
    if (yes(t[key])) {
      flags.push(label);
      caution = true;
    }
  }
  const maliciousCreated = num(t.number_of_malicious_contracts_created);
  if (maliciousCreated > 0) {
    flags.push(`Created ${maliciousCreated} malicious contract${maliciousCreated === 1 ? "" : "s"}`);
    flagged = true;
  }

  const verdict = flagged ? "FLAGGED" : caution ? "CAUTION" : "CLEAN";
  return {
    verdict,
    plainEnglish:
      verdict === "FLAGGED" ? "This address has serious security flags. Do not interact." :
      verdict === "CAUTION" ? "No severe flags, but this address looks suspicious. Check the warnings first." :
      "No known security flags from GoPlus. Still do your own research.",
    flags,
  };
}

async function walletCheck(chainName, address) {
  const chain = String(chainName || "").toLowerCase();
  const chainId = WALLET_CHAINS[chain];
  if (!chainId) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: ["base", "ethereum", "bsc", "arbitrum", "polygon"] } };
  }
  if (!isEvmAddress(address)) {
    return { status: 400, body: { error: "address must be a 0x wallet address" } };
  }

  const cacheKey = `wallet:${chain}:${String(address).toLowerCase()}`;
  try {
    const body = await cachedCompute(
      cacheKey,
      async () => {
        const data = await fetchJson(`${GOPLUS_ADDRESS_URL}${address}?chain_id=${chainId}`);
        const t = data && data.result ? data.result : null;
        if (!t) {
          const err = new Error("No security data for this address.");
          err.status = 404;
          err.body = { error: "No security data for this address.", chain, address };
          throw err;
        }
        return {
          tool: "Wallet security screen",
          chain,
          address,
          ...judgeWallet(t),
          checkedAt: new Date().toISOString(),
          source: "GoPlus Address Security",
          note: "Security screen only, not financial advice.",
        };
      },
      { ttlMs: CACHE_TTLS.wallet }
    );
    return { status: 200, body };
  } catch (err) {
    if (err && err.status === 404) return { status: 404, body: err.body };
    throw err;
  }
}

// ---------------- Tool 5: EVM gas snapshot (public RPC + DefiLlama) ----------------
function hexToBigInt(hex) {
  if (typeof hex !== "string" || !hex.startsWith("0x")) return null;
  try {
    return BigInt(hex);
  } catch {
    return null;
  }
}

async function rpcCall(url, method, timeoutMs = 4000) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] });
  const data = await cachedJson(url, {
    method: "POST",
    body,
    timeoutMs,
    ttlMs: CACHE_TTLS.gas,
    headers: { "content-type": "application/json" },
    key: `rpc:${url}:${method}`,
  });
  if (data.error) throw new Error(data.error.message || "RPC error");
  return data.result;
}

async function getNativePrices() {
  return cachedCompute(
    "price:native-gas",
    async () => {
      const ids = ["coingecko:ethereum", "coingecko:binancecoin", "coingecko:polygon-ecosystem-token"];
      const data = await fetchJson(LLAMA_COINS_URL + llamaCoinPath(ids.join(",")));
      const coins = data && data.coins ? data.coins : {};
      return {
        "coingecko:ethereum": coins["coingecko:ethereum"]?.price ?? null,
        "coingecko:binancecoin": coins["coingecko:binancecoin"]?.price ?? null,
        "coingecko:polygon-ecosystem-token": coins["coingecko:polygon-ecosystem-token"]?.price ?? null,
      };
    },
    { ttlMs: CACHE_TTLS.price }
  );
}

function feeEstimate(gasPriceWei, gasUnits, nativePriceUsd) {
  if (gasPriceWei === null) return { gas: gasUnits, native: null, usd: null };
  const native = Number(gasPriceWei * BigInt(gasUnits)) / 1e18;
  return {
    gas: gasUnits,
    native: round(native, 12),
    usd: nativePriceUsd == null ? null : round(native * nativePriceUsd, 6),
  };
}

async function snapshotGas(chainName) {
  const chain = GAS_CHAINS[chainName];
  return cachedCompute(
    `gas:${chainName}`,
    async () => {
      const [gasHex, priorityHex, prices] = await Promise.all([
        rpcCall(chain.rpc, "eth_gasPrice", 4000),
        rpcCall(chain.rpc, "eth_maxPriorityFeePerGas", 4000).catch(() => null),
        getNativePrices(),
      ]);
      const gasPriceWei = hexToBigInt(gasHex);
      const priorityWei = hexToBigInt(priorityHex);
      const nativePriceUsd = prices[chain.nativeId] ?? null;
      return {
        chain: chainName,
        nativeSymbol: chain.nativeSymbol,
        nativePriceUsd,
        gasPriceGwei: gasPriceWei === null ? null : round(Number(gasPriceWei) / 1e9, 6),
        maxPriorityFeeGwei: priorityWei === null ? null : round(Number(priorityWei) / 1e9, 6),
        transfer: feeEstimate(gasPriceWei, 21000, nativePriceUsd),
        swap: feeEstimate(gasPriceWei, 150000, nativePriceUsd),
        source: "public JSON-RPC + DefiLlama",
      };
    },
    { ttlMs: CACHE_TTLS.gas }
  );
}

async function gasCheck(chainName) {
  const raw = String(chainName || "base").trim().toLowerCase() || "base";
  if (raw === "all") {
    const names = Object.keys(GAS_CHAINS);
    const settled = await Promise.allSettled(names.map((name) => snapshotGas(name)));
    const chains = {};
    names.forEach((name, i) => {
      const item = settled[i];
      chains[name] = item.status === "fulfilled" ? item.value : { chain: name, error: String(item.reason?.message || item.reason) };
    });
    return {
      status: 200,
      body: {
        tool: "Gas fee snapshot",
        chain: "all",
        chains,
        checkedAt: new Date().toISOString(),
        note: "Estimates only, not financial advice.",
      },
    };
  }

  const alias = raw === "eth" ? "ethereum" : raw === "bnb" ? "bsc" : raw === "matic" ? "polygon" : raw;
  if (!GAS_CHAINS[alias]) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: ["base", "ethereum", "bsc", "arbitrum", "polygon", "all"] } };
  }
  const snap = await snapshotGas(alias);
  return {
    status: 200,
    body: {
      tool: "Gas fee snapshot",
      ...snap,
      checkedAt: new Date().toISOString(),
      note: "Estimates only, not financial advice.",
    },
  };
}

// ---------------- Tool 6: DexScreener pool snapshot ----------------
const DEX_CHAINS = {
  ethereum: "ethereum",
  eth: "ethereum",
  bsc: "bsc",
  bnb: "bsc",
  base: "base",
  arbitrum: "arbitrum",
  polygon: "polygon",
  matic: "polygon",
  solana: "solana",
  sol: "solana",
};
const DEX_CHAIN_LIST = ["base", "solana", "ethereum", "bsc", "arbitrum", "polygon"];
const DEX_TOP_POOLS = 10;

function normalizeDexChain(raw) {
  const key = String(raw || "").trim().toLowerCase();
  if (!key) return null;
  return DEX_CHAINS[key] || null;
}

function tokenMatchesAddress(token, address) {
  return sameTokenAddress(token?.address, address);
}

function pairInvolvesToken(pair, address) {
  if (!address) return true;
  return tokenMatchesAddress(pair.baseToken, address) || tokenMatchesAddress(pair.quoteToken, address);
}

function mapDexPool(pair, address) {
  const buys = num(pair.txns?.h24?.buys);
  const sells = num(pair.txns?.h24?.sells);
  const tokenIsBase = address ? tokenMatchesAddress(pair.baseToken, address) : true;
  return {
    chainId: pair.chainId || null,
    dexId: pair.dexId || null,
    pairAddress: pair.pairAddress || null,
    url: pair.url || null,
    baseToken: pair.baseToken
      ? { address: pair.baseToken.address || null, name: pair.baseToken.name || null, symbol: pair.baseToken.symbol || null }
      : null,
    quoteToken: pair.quoteToken
      ? { address: pair.quoteToken.address || null, name: pair.quoteToken.name || null, symbol: pair.quoteToken.symbol || null }
      : null,
    tokenSide: address ? (tokenIsBase ? "base" : "quote") : null,
    priceUsd: pair.priceUsd != null && pair.priceUsd !== "" ? num(pair.priceUsd) : null,
    priceChange24hPct: typeof pair.priceChange?.h24 === "number" ? pair.priceChange.h24 : null,
    liquidityUsd: num(pair.liquidity?.usd) || null,
    volume24hUsd: num(pair.volume?.h24) || null,
    txns24h: {
      buys,
      sells,
      buySellRatio: sells > 0 ? round(buys / sells, 4) : null,
    },
    fdv: pair.fdv ?? null,
    marketCap: pair.marketCap ?? null,
  };
}

async function fetchDexPairs({ address, query, chain }) {
  if (address && chain) {
    const data = await fetchJson(
      `${DEXSCREENER_TOKEN_PAIRS_URL}${encodeURIComponent(chain)}/${encodeURIComponent(address)}`
    );
    return Array.isArray(data) ? data : Array.isArray(data?.pairs) ? data.pairs : [];
  }
  if (address) {
    const data = await fetchJson(DEXSCREENER_URL + encodeURIComponent(address));
    return Array.isArray(data?.pairs) ? data.pairs : [];
  }
  const searches = [query];
  if (chain) searches.push(`${query} ${chain}`);
  const seen = new Set();
  const pairs = [];
  for (const term of searches) {
    const data = await fetchJson(DEXSCREENER_SEARCH_URL + encodeURIComponent(term));
    for (const pair of Array.isArray(data?.pairs) ? data.pairs : []) {
      const key = `${pair.chainId || ""}:${pair.pairAddress || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push(pair);
    }
  }
  return pairs;
}

export async function dexSnapshot(query) {
  const addressRaw = String(query.address || "").trim();
  const searchRaw = String(query.q || "").trim();
  const chainRaw = String(query.chain || "").trim();
  const chain = chainRaw ? normalizeDexChain(chainRaw) : null;

  if (chainRaw && !chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: DEX_CHAIN_LIST } };
  }
  if (!addressRaw && !searchRaw) {
    return { status: 400, body: { error: "Provide ?address=<tokenAddress> or ?q=<query>" } };
  }

  if (addressRaw) {
    if (chain === "solana") {
      if (!isSolanaAddress(addressRaw)) {
        return { status: 400, body: { error: "address must be a Solana mint address" } };
      }
    } else if (chain) {
      if (!isEvmAddress(addressRaw)) {
        return { status: 400, body: { error: "address must be a 0x token address" } };
      }
    } else if (!isEvmAddress(addressRaw) && !isSolanaAddress(addressRaw)) {
      return { status: 400, body: { error: "address must be a 0x token address or Solana mint" } };
    }
  }

  const cacheKey = addressRaw
    ? `dex:addr:${chain || "all"}:${isEvmAddress(addressRaw) ? addressRaw.toLowerCase() : addressRaw}`
    : `dex:q:${chain || "all"}:${searchRaw.toLowerCase()}`;
  try {
    const body = await cachedCompute(
      cacheKey,
      async () => {
        const pairs = await fetchDexPairs({ address: addressRaw, query: searchRaw, chain });
        const filtered = pairs
          .filter((p) => pairInvolvesToken(p, addressRaw))
          .filter((p) => !chain || String(p.chainId || "").toLowerCase() === chain)
          .sort((a, b) => num(b.liquidity?.usd) - num(a.liquidity?.usd));

        if (!filtered.length) {
          const err = new Error("No DexScreener pools found for this query.");
          err.status = 404;
          err.body = {
            error: "No DexScreener pools found for this query.",
            address: addressRaw || null,
            q: searchRaw || null,
            chain: chain || null,
          };
          throw err;
        }

        const top = filtered[0];
        const token = addressRaw
          ? (tokenMatchesAddress(top.baseToken, addressRaw) ? top.baseToken : top.quoteToken)
          : top.baseToken;
        const pools = filtered.slice(0, DEX_TOP_POOLS).map((p) => mapDexPool(p, addressRaw || null));
        return {
          tool: "DexScreener pool snapshot",
          query: {
            address: addressRaw || null,
            q: searchRaw || null,
            chain: chain || null,
          },
          token: token
            ? { address: token.address || null, name: token.name || null, symbol: token.symbol || null }
            : null,
          poolCount: filtered.length,
          topPools: pools,
          source: "DexScreener",
          checkedAt: new Date().toISOString(),
          note: "Market data only, not financial advice. priceUsd, fdv, and marketCap follow DexScreener and describe the pair's base token.",
        };
      },
      { ttlMs: CACHE_TTLS.dex }
    );
    return { status: 200, body };
  } catch (err) {
    if (err && err.status === 404) return { status: 404, body: err.body };
    throw err;
  }
}

// ---------------- Tool 7: pre-trade bundle ----------------
async function settleSection(label, fn) {
  try {
    const result = await fn();
    if (result && typeof result.status === "number") {
      if (result.status >= 200 && result.status < 300) {
        return { ok: true, ...result.body };
      }
      return {
        ok: false,
        status: result.status,
        error: result.body?.error || `${label} failed`,
      };
    }
    return { ok: true, ...result };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

export async function bundleCheck(query) {
  const addressRaw = String(query.address || "").trim();
  const chainRaw = String(query.chain || "base").trim().toLowerCase() || "base";
  const chain = normalizeDexChain(chainRaw);

  if (!chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: DEX_CHAIN_LIST } };
  }
  if (!addressRaw) {
    return { status: 400, body: { error: "address is required" } };
  }
  if (chain === "solana") {
    if (!isSolanaAddress(addressRaw)) {
      return { status: 400, body: { error: "address must be a Solana mint address" } };
    }
  } else if (!isEvmAddress(addressRaw)) {
    return { status: 400, body: { error: "address must be a 0x token address" } };
  }

  const [price, safety, dex, gas] = await Promise.all([
    settleSection("price", () => lookupPrice({ chain, address: addressRaw })),
    settleSection("safety", () => safetyCheck(chain, addressRaw)),
    settleSection("dex", () => dexSnapshot({ chain, address: addressRaw })),
    settleSection("gas", () => gasCheck(chain)),
  ]);

  return {
    status: 200,
    body: {
      tool: "Pre-trade bundle",
      chain,
      address: addressRaw,
      checkedAt: new Date().toISOString(),
      price,
      safety,
      dex,
      gas,
      sources: ["DefiLlama Coins", "GoPlus Security", "DexScreener", "public JSON-RPC"],
      note: "Combined market and safety data only, not financial advice. Each section reports its own error if an upstream call fails.",
    },
  };
}

function llmsTxt() {
  return `# Patric's x402 Tools

> Paid crypto data APIs for AI agents. Each paid GET returns HTTP 402 until the caller pays native USDC on Base mainnet with x402 v2.

Base URL: ${PUBLIC_BASE_URL}

- Live storefront: ${PUBLIC_BASE_URL}
- Network: ${NETWORK} (Base mainnet)
- Asset: native USDC ${USDC_BASE} (6 decimals)
- Prices: $0.01 = 10000 atomic USDC, $0.02 = 20000 atomic USDC, $0.03 = 30000 atomic USDC, $0.05 = 50000 atomic USDC
- Scheme: exact
- Facilitator: ${FACILITATOR_URL}
- Protocol: x402 v2
- Discovery: unpaid paid-route responses include a payment-required header with an https:// resource URL and extensions.bazaar metadata
- OpenAPI: ${PUBLIC_BASE_URL}/openapi.json
- Well-known: ${PUBLIC_BASE_URL}/.well-known/x402
- Well-known JSON alias: ${PUBLIC_BASE_URL}/.well-known/x402.json
- Funnel stats: ${PUBLIC_BASE_URL}/stats
- Upstreams: free public APIs only (DefiLlama, GoPlus, DexScreener, GeckoTerminal, RugCheck, public JSON-RPC). No paid API keys.
- Caching: bounded in-memory TTL (max 750 entries, LRU) with per-type TTLs, in-flight dedup, and stale fallback; requests are bounded to 12 seconds. Cache hit/miss counters are on GET /stats. Cached JSON responses include X-Cache: HIT or MISS.

Pay by reading the 402 payment-required header, signing an exact USDC payment on Base, and retrying the same GET with the x402 payment header.

## Paid routes

- [GET /report](${PUBLIC_BASE_URL}/report): $0.01 (10000 atomic USDC). Launchpad fee leaderboard. No query params.
- [GET /safety](${PUBLIC_BASE_URL}/safety): $0.02 (20000 atomic USDC). Coin safety check. Query: chain=base|ethereum|bsc|arbitrum|polygon|robinhood and address=0x...
- [GET /price](${PUBLIC_BASE_URL}/price): $0.01 (10000 atomic USDC). Token price lookup. Query: symbol=ETH or chain=base|ethereum|bsc|arbitrum|polygon|solana plus address.
- [GET /wallet](${PUBLIC_BASE_URL}/wallet): $0.02 (20000 atomic USDC). Wallet security screen. Query: chain=base|ethereum|bsc|arbitrum|polygon and address=0x...
- [GET /gas](${PUBLIC_BASE_URL}/gas): $0.01 (10000 atomic USDC). EVM gas snapshot. Optional query: chain=base|ethereum|bsc|arbitrum|polygon|all (default base).
- [GET /dex](${PUBLIC_BASE_URL}/dex): $0.01 (10000 atomic USDC). DexScreener pool snapshot. Query: address=<tokenAddress> or q=<query>, optional chain=base|solana|ethereum|bsc|arbitrum|polygon.
- [GET /dex/trending](${PUBLIC_BASE_URL}/dex/trending): $0.01 (10000 atomic USDC). Top surging DEX pairs ranked by volume and activity. Optional query: chain=base|solana|ethereum|all (default all) and limit=10 (max 25).
- [GET /dex/liquidity](${PUBLIC_BASE_URL}/dex/liquidity): $0.02 (20000 atomic USDC). Aggregated token liquidity depth. Query: token=<address> or address=<tokenAddress>, optional chain=base|solana|ethereum, optional tradeSizeUsd=1000.
- [GET /dex/new-pairs](${PUBLIC_BASE_URL}/dex/new-pairs): $0.02 (20000 atomic USDC). Freshly created DEX pools. Optional query: chain=base|solana|ethereum|all, minLiquidityUsd=5000, and limit=10 (max 25).
- [GET /bundle](${PUBLIC_BASE_URL}/bundle): $0.03 (30000 atomic USDC). Pre-trade pack: price, GoPlus safety, DexScreener pools, and EVM gas in one JSON object. Query: address=<tokenAddress> and optional chain=base (default base).
- [GET /audit](${PUBLIC_BASE_URL}/audit): $0.03 (30000 atomic USDC). One-shot Solana + Base token safety audit. Query: token=<address> and optional chain=base|solana (auto-detects 0x vs Solana mint).
- [GET /launches](${PUBLIC_BASE_URL}/launches): $0.02 (20000 atomic USDC). Pre-screened fresh Base & Solana launches / boosted pairs. Optional query: chain=base|solana|all and minLiquidity=10000.
- [GET /deep-audit](${PUBLIC_BASE_URL}/deep-audit): $0.05 (50000 atomic USDC). Composite audit: token safety, DEX liquidity/volume/pair health, live price, and holder/launch signals. Query: token=<address> (or address=) and optional chain=base|solana|ethereum|bsc|arbitrum|polygon. Auto-detects 0x vs Solana mint.

## Free routes

- [GET /](${PUBLIC_BASE_URL}/): HTML storefront for browsers; JSON catalog when Accept: application/json or ?format=json
- [GET /preview](${PUBLIC_BASE_URL}/preview): free top-3 launchpad preview
- [GET /check](${PUBLIC_BASE_URL}/check): self-test that paid routes return 402
- [GET /llms.txt](${PUBLIC_BASE_URL}/llms.txt): this discovery file
- [GET /openapi.json](${PUBLIC_BASE_URL}/openapi.json): OpenAPI 3.1 spec for every free and paid route
- [GET /.well-known/x402](${PUBLIC_BASE_URL}/.well-known/x402): x402 discovery document for all 13 paid endpoints
- [GET /.well-known/x402.json](${PUBLIC_BASE_URL}/.well-known/x402.json): same discovery document as /.well-known/x402
- [GET /stats](${PUBLIC_BASE_URL}/stats): in-memory unpaid-vs-paid funnel counters and cache hit/miss stats (no PII)
- [GET /logo.png](${PUBLIC_BASE_URL}/logo.png): 512x512 service logo
- [GET /favicon.ico](${PUBLIC_BASE_URL}/favicon.ico): favicon
- [GET /bazaar-status](${PUBLIC_BASE_URL}/bazaar-status): PayAI Bazaar listing count for this payTo

## Example calls

Agents should GET the paid URL, handle HTTP 402, then retry with payment.

    curl -i "${PUBLIC_BASE_URL}/report"
    curl -i "${PUBLIC_BASE_URL}/safety?chain=base&address=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
    curl -i "${PUBLIC_BASE_URL}/price?symbol=ETH"
    curl -i "${PUBLIC_BASE_URL}/wallet?chain=base&address=0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb"
    curl -i "${PUBLIC_BASE_URL}/gas?chain=base"
    curl -i "${PUBLIC_BASE_URL}/dex?address=0x4200000000000000000000000000000000000006&chain=base"
    curl -i "${PUBLIC_BASE_URL}/dex/trending?chain=all&limit=10"
    curl -i "${PUBLIC_BASE_URL}/dex/liquidity?token=0x4200000000000000000000000000000000000006&chain=base&tradeSizeUsd=1000"
    curl -i "${PUBLIC_BASE_URL}/dex/new-pairs?chain=all&minLiquidityUsd=5000&limit=10"
    curl -i "${PUBLIC_BASE_URL}/bundle?address=0x4200000000000000000000000000000000000006&chain=base"
    curl -i "${PUBLIC_BASE_URL}/audit?token=0x4200000000000000000000000000000000000006&chain=base"
    curl -i "${PUBLIC_BASE_URL}/launches?chain=all&minLiquidity=10000"
    curl -i "${PUBLIC_BASE_URL}/deep-audit?token=0x4200000000000000000000000000000000000006&chain=base"
    curl -s "${PUBLIC_BASE_URL}/llms.txt"
    curl -s "${PUBLIC_BASE_URL}/openapi.json"
    curl -s "${PUBLIC_BASE_URL}/.well-known/x402"
    curl -s "${PUBLIC_BASE_URL}/.well-known/x402.json"
    curl -s "${PUBLIC_BASE_URL}/stats"
    curl -s "${PUBLIC_BASE_URL}/preview"

Market and safety data only. Not financial advice.
`;
}

// ---------------- Start the server ----------------
const major = Number(process.versions.node.split(".")[0]);
if (major < 18) {
  console.error(`You have Node ${process.versions.node}. Please install Node 18 or newer from nodejs.org, then run again.`);
  process.exit(1);
}

const payTo = await getPayToAddress();
const app = express();
const funnelStats = createFunnelStats();
app.use(requestBudgetMiddleware(REQUEST_BUDGET_MS));
app.use(funnelStatsMiddleware(funnelStats));
app.use(cacheHeaderMiddleware());

const catalogPrices = {
  report: REPORT_PRICE,
  safety: SAFETY_PRICE,
  price: PRICE_PRICE,
  wallet: WALLET_PRICE,
  gas: GAS_PRICE,
  dex: DEX_PRICE,
  dexTrending: DEX_TRENDING_PRICE,
  dexLiquidity: DEX_LIQUIDITY_PRICE,
  dexNewPairs: DEX_NEW_PAIRS_PRICE,
  bundle: BUNDLE_PRICE,
  audit: AUDIT_PRICE,
  launches: LAUNCHES_PRICE,
  deepAudit: DEEP_AUDIT_PRICE,
};

function discoveryContext() {
  return { publicBaseUrl: PUBLIC_BASE_URL, payTo, network: NETWORK, facilitatorUrl: FACILITATOR_URL };
}

function sendPublicFile(res, filename, type) {
  res.set("Content-Type", type);
  res.set("Cache-Control", "public, max-age=86400");
  res.sendFile(filename, { root: PUBLIC_DIR.pathname });
}

async function getBazaarStatus() {
  return cachedCompute(
    `bazaar:${payTo}`,
    async () => {
      const url = `${FACILITATOR_URL}/discovery/resources?payTo=${encodeURIComponent(payTo)}&limit=20`;
      const data = await fetchJson(url, 8000);
      const items = Array.isArray(data.items) ? data.items : [];
      return {
        facilitator: FACILITATOR_URL,
        payTo,
        listed: Number(data.pagination?.total ?? items.length) || 0,
        resources: items.map((item) => item.resource).filter(Boolean),
      };
    },
    { ttlMs: CACHE_TTLS.bazaar }
  );
}

app.get("/", (req, res) => {
  res.set("Vary", "Accept");
  if (wantsJsonCatalog(req)) {
    res.json(catalogJson({ payTo, network: NETWORK, prices: catalogPrices }));
    return;
  }
  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(
    renderDashboard({
      payTo,
      publicBaseUrl: PUBLIC_BASE_URL,
      network: NETWORK,
      facilitatorUrl: FACILITATOR_URL,
      prices: catalogPrices,
    })
  );
});

app.get("/bazaar-status", async (_req, res) => {
  try {
    res.json(await getBazaarStatus());
  } catch (e) {
    res.status(502).json({ error: "Could not reach PayAI Bazaar right now", detail: String(e.message || e) });
  }
});

app.get("/llms.txt", (_req, res) => {
  res.set("Content-Type", "text/plain; charset=utf-8");
  res.set("Access-Control-Allow-Origin", "*");
  res.send(llmsTxt());
});

app.get("/openapi.json", (_req, res) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "public, max-age=300");
  res.json(openApiSpec(discoveryContext()));
});

function sendWellKnownX402(_req, res) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "public, max-age=300");
  res.json(wellKnownX402(discoveryContext()));
}

app.get("/.well-known/x402", sendWellKnownX402);
app.get("/.well-known/x402.json", sendWellKnownX402);

app.get("/stats", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  res.json({ ...snapshotFunnelStats(funnelStats), cache: cacheStats() });
});

app.get("/logo.png", (_req, res) => {
  sendPublicFile(res, "logo.png", "image/png");
});

app.get("/favicon.ico", (_req, res) => {
  sendPublicFile(res, "favicon.ico", "image/x-icon");
});

app.get("/preview", async (_req, res) => {
  try {
    const r = await withBudget(() => getReport());
    res.json({ preview: r.top15By7dFees.slice(0, 3), fullReport: `/report costs ${REPORT_PRICE}` });
  } catch (e) {
    const timedOut = e && e.code === "BUDGET";
    res.status(timedOut ? 504 : 502).json({
      error: timedOut ? "Preview timed out" : "Could not reach DefiLlama right now",
      detail: String(e.message || e),
    });
  }
});

// Self-test: calls its own paid pages without paying. 402 = paywall working.
app.get("/check", async (_req, res) => {
  const base = `http://localhost:${PORT}`;
  const test = async (path) => {
    try {
      const r = await fetch(base + path);
      return r.status === 402 ? "WORKING (asks for payment)" : `NOT WORKING (got ${r.status} instead of 402)`;
    } catch (e) {
      return `ERROR: ${e.message}`;
    }
  };
  res.json({
    reportPaywall: await test("/report"),
    safetyPaywall: await test("/safety?chain=base&address=0x0000000000000000000000000000000000000001"),
    pricePaywall: await test("/price?symbol=ETH"),
    walletPaywall: await test("/wallet?chain=base&address=0x0000000000000000000000000000000000000001"),
    gasPaywall: await test("/gas?chain=base"),
    dexPaywall: await test("/dex?address=0x4200000000000000000000000000000000000006&chain=base"),
    dexTrendingPaywall: await test("/dex/trending?chain=all&limit=10"),
    dexLiquidityPaywall: await test("/dex/liquidity?token=0x4200000000000000000000000000000000000006&chain=base"),
    dexNewPairsPaywall: await test("/dex/new-pairs?chain=all&minLiquidityUsd=5000"),
    bundlePaywall: await test("/bundle?address=0x4200000000000000000000000000000000000006&chain=base"),
    auditPaywall: await test("/audit?token=0x4200000000000000000000000000000000000006&chain=base"),
    launchesPaywall: await test("/launches?chain=all&minLiquidity=10000"),
    deepAuditPaywall: await test("/deep-audit?token=0x4200000000000000000000000000000000000006&chain=base"),
    llmsTxt: await (async () => {
      try {
        const r = await fetch(base + "/llms.txt");
        const text = await r.text();
        const type = r.headers.get("content-type") || "";
        if (r.status === 200 && type.includes("text/plain") && text.includes("/dex") && text.includes("/dex/trending") && text.includes("/dex/liquidity") && text.includes("/dex/new-pairs") && text.includes("/bundle") && text.includes("/audit") && text.includes("/launches") && text.includes("/deep-audit")) {
          return "WORKING (free discovery file)";
        }
        return `NOT WORKING (got ${r.status} ${type})`;
      } catch (e) {
        return `ERROR: ${e.message}`;
      }
    })(),
    meaning: "If all thirteen paywalls say WORKING and llms.txt is WORKING, your shop is open and charging. Next step: put it online.",
  });
});

app.use(
  paymentMiddleware(
    {
      "GET /report": {
        accepts: [{ scheme: "exact", price: REPORT_PRICE, network: NETWORK, payTo }],
        description:
          "Crypto launchpad fee leaderboard from DefiLlama: top 15 launchpads by 7-day fees, market share, biggest 7-day gainers, and Robinhood Chain launchpads.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/report",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "launchpad", "defillama", "fees", "memecoin"],
        extensions: {
          ...declareDiscoveryExtension({
            output: {
              example: {
                report: "Crypto launchpad fee leaderboard",
                source: "DefiLlama (fees, USD)",
                generatedAt: "2026-12-21T22:30:00.000Z",
                launchpadsTracked: 15,
                totalLaunchpadFees7d: 12345678,
                top15By7dFees: [{ name: "pump.fun", chains: ["Solana"], fees24h: 904020, fees7d: 7069289, fees30d: 32372041, change7dPct: -6.9, share7dPct: 50.7 }],
                biggestGainers7d: [{ name: "Pons V3", chains: ["Robinhood Chain"], fees24h: 39135, fees7d: 451851, fees30d: 622397, change7dPct: 174, share7dPct: 3.2 }],
                robinhoodChainLaunchpads: [],
                note: "Data only, not financial advice.",
              },
            },
          }),
        },
      },
      "GET /safety": {
        accepts: [{ scheme: "exact", price: SAFETY_PRICE, network: NETWORK, payTo }],
        description:
          "Coin safety check before you buy. Query: ?chain=base|ethereum|bsc|arbitrum|polygon|robinhood&address=0x... Returns PASS/CAUTION/SKIP with reasons: honeypot, buy/sell tax, top-10 holder %, dev wallet %, locked liquidity, owner powers.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/safety",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "token safety", "honeypot", "rug check", "goplus"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { chain: "base", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
            inputSchema: {
              properties: {
                chain: { type: "string", description: "Chain name", enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "robinhood", "robinhood-chain"] },
                address: { type: "string", description: "Token contract address (0x...)", pattern: "^0x[a-fA-F0-9]{40}$" },
              },
              required: ["chain", "address"],
            },
            output: {
              example: {
                tool: "Coin safety check",
                chain: "base",
                address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
                checkedAt: "2026-12-21T22:30:00.000Z",
                verdict: "PASS",
                plainEnglish: "Passed the safety filter. Still do your own research.",
                redFlags: [],
                warnings: [],
                goodSigns: ["Low tax: buy 0%, sell 0%."],
                stats: { name: "USD Coin", symbol: "USDC", holderCount: 1000000, top10HoldersPct: 15.2, devPct: 0, buyTaxPct: 0, sellTaxPct: 0 },
                source: "GoPlus Security + Patric's filter",
                note: "Safety screen only, not financial advice.",
              },
            },
          }),
        },
      },
      "GET /price": {
        accepts: [{ scheme: "exact", price: PRICE_PRICE, network: NETWORK, payTo }],
        description:
          "Token price lookup. Query: ?symbol=ETH|BTC|SOL|USDC|... or ?chain=base|ethereum|bsc|arbitrum|polygon|solana&address=0x... (Solana mint). Returns USD price, 24h change, liquidity, and volume from DefiLlama with DexScreener fallback.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/price",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "price", "token", "defillama", "dexscreener"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { symbol: "ETH" },
            inputSchema: {
              properties: {
                symbol: { type: "string", description: "Ticker such as ETH, BTC, SOL, USDC" },
                chain: { type: "string", description: "Chain name", enum: ["base", "ethereum", "bsc", "arbitrum", "polygon", "solana"] },
                address: { type: "string", description: "Token contract or Solana mint address" },
              },
            },
            output: {
              example: {
                tool: "Token price lookup",
                query: { symbol: "ETH" },
                priceUsd: 1488.23,
                symbol: "ETH",
                decimals: null,
                confidence: 0.999,
                change24hPct: -2.36,
                liquidityUsd: null,
                volume24hUsd: null,
                source: "DefiLlama Coins",
                checkedAt: "2026-12-21T22:30:00.000Z",
                note: "Market data only, not financial advice.",
              },
            },
          }),
        },
      },
      "GET /wallet": {
        accepts: [{ scheme: "exact", price: WALLET_PRICE, network: NETWORK, payTo }],
        description:
          "Wallet security screen. Query: ?chain=base|ethereum|bsc|arbitrum|polygon&address=0x... Returns CLEAN/CAUTION/FLAGGED from GoPlus Address Security: phishing, stealing, blacklist, honeypot links, darkweb, cybercrime, money laundering, sanctions, mixer, fake KYC.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/wallet",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "wallet", "security", "screening", "goplus"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { chain: "base", address: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb" },
            inputSchema: {
              properties: {
                chain: { type: "string", description: "Chain name", enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon"] },
                address: { type: "string", description: "Wallet address (0x...)", pattern: "^0x[a-fA-F0-9]{40}$" },
              },
              required: ["chain", "address"],
            },
            output: {
              example: {
                tool: "Wallet security screen",
                chain: "base",
                address: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
                verdict: "CLEAN",
                plainEnglish: "No known security flags from GoPlus. Still do your own research.",
                flags: [],
                checkedAt: "2026-12-21T22:30:00.000Z",
                source: "GoPlus Address Security",
                note: "Security screen only, not financial advice.",
              },
            },
          }),
        },
      },
      "GET /gas": {
        accepts: [{ scheme: "exact", price: GAS_PRICE, network: NETWORK, payTo }],
        description:
          "EVM gas fee snapshot. Optional query: ?chain=base|ethereum|bsc|arbitrum|polygon|all (default base). Returns gas price in gwei and estimated USD cost of a 21,000-gas transfer and a 150,000-gas swap.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/gas",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "gas", "fees", "rpc", "evm"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { chain: "base" },
            inputSchema: {
              properties: {
                chain: { type: "string", description: "Chain name, or all", enum: ["base", "ethereum", "bsc", "arbitrum", "polygon", "all"] },
              },
            },
            output: {
              example: {
                tool: "Gas fee snapshot",
                chain: "base",
                nativeSymbol: "ETH",
                nativePriceUsd: 1488.23,
                gasPriceGwei: 0.006,
                maxPriorityFeeGwei: 0.001,
                transfer: { gas: 21000, native: 0.000000126, usd: 0.000188 },
                swap: { gas: 150000, native: 0.0000009, usd: 0.001339 },
                source: "public JSON-RPC + DefiLlama",
                checkedAt: "2026-12-21T22:30:00.000Z",
                note: "Estimates only, not financial advice.",
              },
            },
          }),
        },
      },
      "GET /dex": {
        accepts: [{ scheme: "exact", price: DEX_PRICE, network: NETWORK, payTo }],
        description:
          "Live DexScreener pool snapshot. Query: ?address=<tokenAddress> or ?q=<query>, optional ?chain=base|solana|ethereum|bsc|arbitrum|polygon. Returns top pools sorted by liquidity with liquidityUsd, volume24hUsd, txns24h (buys, sells, buySellRatio), priceUsd, priceChange24hPct, fdv, marketCap, dexId, pairAddress, and url.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/dex",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "dex", "liquidity", "volume", "dexscreener"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { address: "0x4200000000000000000000000000000000000006", chain: "base" },
            inputSchema: {
              properties: {
                address: { type: "string", description: "Token contract or Solana mint address" },
                q: { type: "string", description: "Search query such as a token symbol or name" },
                chain: { type: "string", description: "Optional chain filter", enum: ["base", "solana", "ethereum", "bsc", "arbitrum", "polygon"] },
              },
            },
            output: {
              example: {
                tool: "DexScreener pool snapshot",
                query: { address: "0x4200000000000000000000000000000000000006", q: null, chain: "base" },
                token: { address: "0x4200000000000000000000000000000000000006", name: "Wrapped Ether", symbol: "WETH" },
                poolCount: 10,
                topPools: [{
                  chainId: "base",
                  dexId: "uniswap",
                  pairAddress: "0x0000000000000000000000000000000000000001",
                  url: "https://dexscreener.com/base/0x0000000000000000000000000000000000000001",
                  priceUsd: 1488.23,
                  priceChange24hPct: -2.36,
                  liquidityUsd: 250631.78,
                  volume24hUsd: 1200345.12,
                  txns24h: { buys: 27358, sells: 29591, buySellRatio: 0.9245 },
                  fdv: 4595278,
                  marketCap: 7412177,
                }],
                source: "DexScreener",
                checkedAt: "2026-12-21T22:30:00.000Z",
                note: "Market data only, not financial advice.",
              },
            },
          }),
        },
      },
      "GET /dex/trending": {
        accepts: [{ scheme: "exact", price: DEX_TRENDING_PRICE, network: NETWORK, payTo }],
        description:
          "Top surging DEX pairs ranked by volume and activity. Optional query: ?chain=base|solana|ethereum|all&limit=10. Returns pair address, token symbol/address, chain, DEX, price USD, 24h/1h volume, liquidity, price change, and buy/sell tx counts.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/dex/trending",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "dex", "trending", "volume", "geckoterminal", "dexscreener"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { chain: "all", limit: 10 },
            inputSchema: {
              properties: {
                chain: { type: "string", description: "base, solana, ethereum, or all", enum: ["base", "solana", "ethereum", "all"] },
                limit: { type: "number", description: "Number of pairs, default 10, max 25" },
              },
            },
            output: {
              example: {
                tool: "DEX trending pairs",
                chain: "all",
                limit: 10,
                count: 1,
                pairs: [{
                  rank: 1,
                  pairAddress: "0x0000000000000000000000000000000000000001",
                  chain: "base",
                  dex: "uniswap",
                  tokenSymbol: "WETH",
                  tokenAddress: "0x4200000000000000000000000000000000000006",
                  priceUsd: 1488.23,
                  volume24hUsd: 1200345.12,
                  volume1hUsd: 84000.5,
                  liquidityUsd: 250631.78,
                  priceChange24hPct: -2.36,
                  txns24h: { buys: 27358, sells: 29591, buySellRatio: 0.9245 },
                }],
              },
            },
          }),
        },
      },
      "GET /dex/liquidity": {
        accepts: [{ scheme: "exact", price: DEX_LIQUIDITY_PRICE, network: NETWORK, payTo }],
        description:
          "Aggregated DEX liquidity depth for a token. Query: ?token=<address> or ?address=<tokenAddress>, optional chain=base|solana|ethereum, optional tradeSizeUsd=1000. Returns total liquidity, top pools, concentration, buy/sell ratios, and a constant-product slippage heuristic.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/dex/liquidity",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "dex", "liquidity", "slippage", "dexscreener"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { token: "0x4200000000000000000000000000000000000006", chain: "base", tradeSizeUsd: 1000 },
            inputSchema: {
              properties: {
                token: { type: "string", description: "Token contract or Solana mint. address= is accepted as an alias." },
                address: { type: "string", description: "Alias for token" },
                chain: { type: "string", description: "base, solana, or ethereum; omit to auto-detect", enum: ["base", "solana", "ethereum"] },
                tradeSizeUsd: { type: "number", description: "USD trade size for the slippage heuristic, default 1000" },
              },
            },
            output: {
              example: {
                tool: "DEX liquidity depth",
                chain: "base",
                token: "0x4200000000000000000000000000000000000006",
                totalLiquidityUsd: 250631.78,
                liquidityConcentrationPct: 62.5,
                buySellRatio1h: 1.12,
                buySellRatio24h: 0.98,
                slippage: { tradeSizeUsd: 1000, deepestPoolImpactPct: 0.79 },
              },
            },
          }),
        },
      },
      "GET /dex/new-pairs": {
        accepts: [{ scheme: "exact", price: DEX_NEW_PAIRS_PRICE, network: NETWORK, payTo }],
        description:
          "Freshly created DEX pools. Optional query: ?chain=base|solana|ethereum|all&minLiquidityUsd=5000&limit=10. Returns age, liquidity, initial volume, buy/sell counts, and basic risk flags.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/dex/new-pairs",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "dex", "new pairs", "launches", "geckoterminal"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { chain: "all", minLiquidityUsd: 5000, limit: 10 },
            inputSchema: {
              properties: {
                chain: { type: "string", description: "base, solana, ethereum, or all", enum: ["base", "solana", "ethereum", "all"] },
                minLiquidityUsd: { type: "number", description: "Minimum USD liquidity, default 5000" },
                limit: { type: "number", description: "Number of pairs, default 10, max 25" },
              },
            },
            output: {
              example: {
                tool: "DEX new pairs",
                chain: "all",
                minLiquidityUsd: 5000,
                count: 1,
                pairs: [{
                  pairAddress: "0x0000000000000000000000000000000000000001",
                  chain: "base",
                  tokenSymbol: "DEMO",
                  pairAgeHours: 0.4,
                  liquidityUsd: 12000,
                  volume24hUsd: 8000,
                  txns24h: { buys: 40, sells: 12, buySellRatio: 3.3333 },
                  riskFlags: ["pair_under_1h"],
                }],
              },
            },
          }),
        },
      },
      "GET /bundle": {
        accepts: [{ scheme: "exact", price: BUNDLE_PRICE, network: NETWORK, payTo }],
        description:
          "One-call pre-trade pack for trading agents. Query: ?address=<tokenAddress>&chain=base (default chain base). Runs price lookup, GoPlus token safety, DexScreener pool liquidity/volume, and EVM gas estimate in parallel. Each section reports its own error if an upstream call fails.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/bundle",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "bundle", "pretrade", "safety", "liquidity", "gas"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { address: "0x4200000000000000000000000000000000000006", chain: "base" },
            inputSchema: {
              properties: {
                address: { type: "string", description: "Token contract address (0x...) or Solana mint" },
                chain: { type: "string", description: "Chain name, default base", enum: ["base", "solana", "ethereum", "bsc", "arbitrum", "polygon"] },
              },
              required: ["address"],
            },
            output: {
              example: {
                tool: "Pre-trade bundle",
                chain: "base",
                address: "0x4200000000000000000000000000000000000006",
                checkedAt: "2026-12-21T22:30:00.000Z",
                price: { ok: true, tool: "Token price lookup", priceUsd: 1488.23, symbol: "WETH" },
                safety: { ok: true, tool: "Coin safety check", verdict: "PASS" },
                dex: { ok: true, tool: "DexScreener pool snapshot", poolCount: 10 },
                gas: { ok: true, tool: "Gas fee snapshot", chain: "base", gasPriceGwei: 0.006 },
                note: "Combined market and safety data only, not financial advice.",
              },
            },
          }),
        },
      },
      "GET /audit": {
        accepts: [{ scheme: "exact", price: AUDIT_PRICE, network: NETWORK, payTo }],
        description:
          "One-shot Solana + Base token safety/rug audit. Query: ?token=<address>&chain=base|solana. If chain is omitted, 0x addresses are treated as Base and base58 mints as Solana. Combines DexScreener liquidity/volume/price/age with GoPlus Token Security on Base or RugCheck on Solana. Returns a plain-language risk summary, mint/freeze or honeypot/tax flags, liquidity, top-holder concentration, and overall risk level.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/audit",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "audit", "rug check", "solana", "base", "safety"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { token: "0x4200000000000000000000000000000000000006", chain: "base" },
            inputSchema: {
              properties: {
                token: { type: "string", description: "Base 0x token address or Solana mint" },
                chain: { type: "string", description: "base or solana; omit to auto-detect", enum: ["base", "solana"] },
              },
              required: ["token"],
            },
            output: {
              example: {
                tool: "Token safety audit",
                chain: "base",
                token: "0x4200000000000000000000000000000000000006",
                riskLevel: "LOW",
                summary: "Lower observed risk on Base. This is a screen, not a guarantee. Still do your own research.",
                flags: { honeypot: false, buyTaxPct: 0, sellTaxPct: 0 },
                market: { liquidityUsd: 250631.78, volume24hUsd: 1200345.12, pairAgeHours: 8000 },
              },
            },
          }),
        },
      },
      "GET /launches": {
        accepts: [{ scheme: "exact", price: LAUNCHES_PRICE, network: NETWORK, payTo }],
        description:
          "Pre-screened fresh Base and Solana token launches and active boosted pairs from DexScreener. Optional query: ?chain=base|solana|all&minLiquidity=10000. Returns pair age, liquidity, 24h volume, buy/sell ratio, and quick safety flags.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/launches",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "launches", "memecoin", "dexscreener", "base", "solana"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { chain: "all", minLiquidity: 10000 },
            inputSchema: {
              properties: {
                chain: { type: "string", description: "base, solana, or all", enum: ["base", "solana", "all"] },
                minLiquidity: { type: "number", description: "Minimum USD liquidity, default 10000" },
              },
            },
            output: {
              example: {
                tool: "Fresh token launches",
                chain: "all",
                minLiquidity: 10000,
                count: 1,
                launches: [{
                  chain: "solana",
                  symbol: "DEMO",
                  liquidityUsd: 42000,
                  volume24hUsd: 180000,
                  pairAgeHours: 3.2,
                  txns24h: { buys: 120, sells: 80, buySellRatio: 1.5 },
                  safetyFlags: ["pair_under_24h", "boosted"],
                }],
              },
            },
          }),
        },
      },
      "GET /deep-audit": {
        accepts: [{ scheme: "exact", price: DEEP_AUDIT_PRICE, network: NETWORK, payTo }],
        description:
          "Composite token audit for agents. Query: ?token=<address> (or address=) and optional chain=base|solana|ethereum|bsc|arbitrum|polygon. Auto-detects 0x vs Solana mint. Combines token safety, DEX liquidity/volume/pair health, live price, and holder/launch signals in parallel. Returns verdict, riskScore, riskFlags, summary, and structured sub-sections. Optional upstream failures degrade that section only.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/deep-audit",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "audit", "composite", "safety", "dex", "price"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { token: "0x4200000000000000000000000000000000000006", chain: "base" },
            inputSchema: {
              properties: {
                token: { type: "string", description: "Token contract or Solana mint. address= is accepted as an alias." },
                address: { type: "string", description: "Alias for token" },
                chain: {
                  type: "string",
                  description: "Optional chain; omitted to auto-detect 0x as Base or a mint as Solana",
                  enum: ["base", "solana", "ethereum", "bsc", "arbitrum", "polygon"],
                },
              },
            },
            output: {
              example: {
                tool: "Deep token audit",
                chain: "base",
                token: "0x4200000000000000000000000000000000000006",
                verdict: "PASS",
                riskScore: 12,
                riskFlags: [],
                summary: "Composite screen found lower observed risk on base. Still do your own research.",
                degraded: false,
              },
            },
          }),
        },
      },
    },
    new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR_URL })).register(
      NETWORK,
      new ExactEvmScheme()
    )
  )
);

function sendHandlerError(res, e, fallback) {
  const timedOut = e && (e.code === "BUDGET" || e.name === "TimeoutError" || e.name === "AbortError");
  res.status(timedOut ? 504 : 502).json({
    error: timedOut ? "Request timed out" : fallback,
    detail: String(e.message || e),
  });
}

app.get("/report", async (_req, res) => {
  try {
    res.json(await withBudget(() => getReport()));
  } catch (e) {
    sendHandlerError(res, e, "Could not reach DefiLlama right now");
  }
});

app.get("/safety", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => safetyCheck(req.query.chain, req.query.address));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not reach GoPlus right now");
  }
});

app.get("/price", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => lookupPrice(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not reach price APIs right now");
  }
});

app.get("/wallet", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => walletCheck(req.query.chain, req.query.address));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not reach GoPlus right now");
  }
});

app.get("/gas", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => gasCheck(req.query.chain));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not reach public RPC or DefiLlama right now");
  }
});

app.get("/dex", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => dexSnapshot(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not reach DexScreener right now");
  }
});

app.get("/dex/trending", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => listTrending(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not load DEX trending pairs right now");
  }
});

app.get("/dex/liquidity", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => tokenLiquidity(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not load DEX liquidity right now");
  }
});

app.get("/dex/new-pairs", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => listNewPairs(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not load DEX new pairs right now");
  }
});

app.get("/bundle", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => bundleCheck(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not build the pre-trade bundle right now");
  }
});

app.get("/audit", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => auditToken(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not complete the token audit right now");
  }
});

app.get("/launches", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => listLaunches(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not load token launches right now");
  }
});

app.get("/deep-audit", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => deepAudit(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not complete the deep audit right now");
  }
});

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log("\nYour x402 tools are running!");
    console.log(`  1) Self-test (open this first): http://localhost:${PORT}/check`);
    console.log(`  2) What it is:                  http://localhost:${PORT}/`);
    console.log(`  3) Free data preview:           http://localhost:${PORT}/preview`);
    console.log(`  Payments go to: ${payTo} (Base mainnet USDC)`);
    console.log("Leave this window open. Press Ctrl+C to stop.\n");
  });
}
