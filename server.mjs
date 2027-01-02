// Patric's x402 Tools — tiny paid APIs that AI agents pay for (Base mainnet USDC)
//
// FREE pages:
//   GET /          -> HTML storefront for browsers, JSON catalog for machines
//   GET /preview   -> top Chainlink asset prices (checks the data works)
//   GET /health    -> local liveness: uptime, version, paid route count, cache status
//   GET /status    -> HTML uptime, version, 24h latency, and per-chain RPC health
//   GET /status.json -> same status payload as JSON
//   GET /check     -> self-test: confirms all paywalls are working
//   GET /llms.txt  -> machine-readable agent discovery file
//   GET /openapi.json -> OpenAPI 3.1 spec
//   GET /.well-known/x402 -> x402 discovery document
//   GET /.well-known/x402.json -> same discovery document (.json alias)
//   GET /.well-known/agent.json -> Google A2A Agent Card
//   GET /mcp / POST /mcp -> remote Streamable HTTP MCP
//   GET /stats     -> in-memory unpaid-vs-paid funnel counters
//   GET /metrics   -> public /pre-trade accuracy proof page
//   GET /metrics.json -> machine-readable accuracy metrics
//   GET /metrics/verdicts.jsonl -> runtime verdict JSONL snapshot
//   GET /logo.png /favicon.ico -> branding
//   GET /bazaar-status -> Coinbase CDP Bazaar listing count for this payTo
//
// PAID pages (USDC on Base mainnet):
//   GET /report                              $0.01  on-chain Chainlink market snapshot
//   GET /safety?chain=base&address=0x...     $0.02  coin safety check (your filter)
//   GET /price?symbol=ETH                    $0.002 token price lookup
//   GET /wallet?chain=base&address=0x...     $0.02  wallet security screen
//   GET /gas?chain=base                      $0.002 EVM gas fee snapshot
//   GET /dex?address=0x...                   $0.01  on-chain DEX pool snapshot
//   GET /dex/trending                        $0.01  top surging DEX pairs
//   GET /dex/liquidity?token=...             $0.02  aggregated token liquidity depth
//   GET /dex/new-pairs                       $0.02  freshly created DEX pools
//   GET /bundle?address=0x...&chain=base     $0.03  pre-trade pack
//   GET /audit?token=...&chain=base|solana   $0.03  Solana + Base token safety audit
//   GET /launches?chain=all&minLiquidity=    $0.02  fresh Base & Solana launches
//   GET /deep-audit?token=...                $0.05  composite safety, DEX, price, holder, and launch audit
//   GET /pre-trade?chain=base&address=0x...  $0.01  one-shot price, liquidity, safety, gas, and LOW_RISK/ELEVATED_RISK/HIGH_RISK rating
//   GET /pre-trade?trial=true&chain=...      free   3 trial calls per IP per UTC day; default unpaid /pre-trade stays HTTP 402
//   GET /pre-trade/batch?chain=base&addresses=0x...,0x...  $0.02  quick screen for 2 to 10 tokens; full checks stay on /pre-trade
//   GET /watch?chain=base&addresses=0x...    $0.005 stored change history for up to 20 tokens
//   GET /approval-check?chain=base&token=... $0.005 token approval spender screen
//   GET /insider-check?chain=robinhood&address=0x... $0.04 insider and ring screen
//   GET /tx?chain=base&hash=0x...            $0.005 on-chain transaction status and Transfer logs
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
import { auditToken, judgeBaseAudit } from "./audit.mjs";
import { preTradeCheck } from "./pretrade.mjs";
import { appendPreTradeVerdict, loadLiveMetrics, readRuntimeJsonl, renderMetricsHtml } from "./metrics.mjs";
import { startWatchScheduler } from "./watch-scheduler.mjs";
import { clientIp, createTrialLimiter, wantsTrial } from "./trial.mjs";
import { PAID_CHECK_INCLUDES } from "./paid-check.mjs";
import { agentCard } from "./agent-card.mjs";
import { preTradeToolManifest } from "./ai-tool-manifest.mjs";
import { createRemoteMcp } from "./mcp/http.mjs";
import { txCheck } from "./tx.mjs";
import { deepAudit } from "./deep-audit.mjs";
import { listLaunches } from "./launches.mjs";
import { listNewPairs, listTrending, tokenLiquidity } from "./dex-expand.mjs";
import {
  buildOnchainReport,
  findTokenPools,
  inspectEvmToken,
  inspectEvmWallet,
  inspectSolanaMint,
  isEvmAddress as onchainIsEvmAddress,
  isSolanaAddress as onchainIsSolanaAddress,
  normalizeEvmChain,
  priceSymbolOnChain,
  priceTokenOnChain,
  readChainlinkUsd,
  resolveKnownToken,
  snapshotGasOnChain,
} from "./onchain.mjs";
import { bazaarDiscoveryConfig, openApiSpec, paidRouteByPath, wellKnownX402 } from "./discovery.mjs";
import { createFunnelStats, funnelStatsMiddleware, recordTrialUser, snapshotFunnelStats } from "./stats.mjs";
import {
  applyLiveTransfersToStats,
  applySnapshotToStats,
  funnelLiveRefreshEnabled,
  refreshOnchainTransfers,
} from "./funnel-onchain.mjs";
import { buildStatusSnapshot, renderStatusHtml } from "./status.mjs";
import {
  PAYAI_FACILITATOR_URL,
  buildFacilitatorClients,
  facilitatorStatus,
} from "./facilitator.mjs";
import {
  createFallbackFacilitator,
  createV1PaymentMiddleware,
  payment402MessageMiddleware,
  readPaymentSignatureHeader,
  readXPaymentHeader,
} from "./payment-compat.mjs";
import { insufficientPreTradeBody } from "./pretrade.mjs";
import { parseBatchQuery, runBatchCheck } from "./batch.mjs";
import { batchGuard } from "./batch-budget.mjs";
import { maybeRefreshPrewarm, schedulePrewarm } from "./prewarm.mjs";
import { loadBazaarStatus } from "./bazaar.mjs";
import { attachReceipt, publicKeyInfo, verifyReceipt } from "./receipts.mjs";
import { applyWatchFields, runChangeWatch, snapshotWatchEngine, watchRoutesEnabled } from "./change-watch.mjs";
import { buildWatchAnswer, parseWatchQuery } from "./watch.mjs";
import { approvalCheck, parseApprovalQuery } from "./approval-check.mjs";
import { insiderCheck, parseInsiderQuery } from "./insider-check.mjs";
import { insiderGuard } from "./insider-budget.mjs";
import { renderTermsHtml, termsDocument } from "./terms.mjs";
import { agentRegistrationFile } from "./agent-registration.mjs";
import { createTrialLimiter as createVerifyLimiter } from "./trial.mjs";
import { runAsUnpaid, trialAbuseGuard } from "./rpc-budget.mjs";
import {
  createPaymentReplayGuard,
  paymentReplayKeyFromRequest,
  settlementHeaderPresent,
  wrapFacilitatorWithPaymentGuard,
} from "./payment-guard.mjs";
import {
  buildReconciliationSnapshot,
  createAnswerLedger,
  paidAnswerCounterMiddleware,
} from "./payment-reconciliation.mjs";

// ---------------- Settings (Base mainnet USDC) ----------------
const PORT = Number(process.env.PORT) || 4021;
const NETWORK = "eip155:8453"; // Base mainnet
const FACILITATOR_URL = PAYAI_FACILITATOR_URL; // PayAI fallback; CDP is primary when CDP_API_KEY_ID and CDP_API_KEY_SECRET are set
const PUBLIC_BASE_URL = "https://x402-tools.onrender.com";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const REPORT_PRICE = "$0.01";
const SAFETY_PRICE = "$0.02";
const PRICE_PRICE = "$0.002";
const WALLET_PRICE = "$0.02";
const GAS_PRICE = "$0.002";
const DEX_PRICE = "$0.01";
const DEX_TRENDING_PRICE = "$0.01";
const DEX_LIQUIDITY_PRICE = "$0.02";
const DEX_NEW_PAIRS_PRICE = "$0.02";
const BUNDLE_PRICE = "$0.03";
const AUDIT_PRICE = "$0.03";
const LAUNCHES_PRICE = "$0.02";
const DEEP_AUDIT_PRICE = "$0.05";
const PRE_TRADE_PRICE = "$0.01";
const PRE_TRADE_BATCH_PRICE = "$0.02";
const TX_PRICE = "$0.005";
const WATCH_PRICE = "$0.005";
const APPROVAL_PRICE = "$0.005";
const INSIDER_CHECK_PRICE = "$0.04";
const PUBLIC_DIR = new URL("./public/", import.meta.url);
const ADDRESS_FILE = new URL("./payto.txt", import.meta.url);
const PACKAGE_JSON = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8"));

const CHAINS = {
  ethereum: 1,
  eth: 1,
  bsc: 56,
  bnb: 56,
  base: 8453,
  arbitrum: 42161,
  polygon: 137,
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

// ---------------- Tool 1: on-chain market snapshot ----------------
async function buildReport() {
  return buildOnchainReport();
}

async function getReport() {
  return cachedCompute("report:onchain", () => buildReport(), { ttlMs: CACHE_TTLS.report });
}

// ---------------- Tool 2: on-chain coin safety check ----------------
export function judgeToken(inspection) {
  const judged = judgeBaseAudit(inspection, inspection?.pools?.[0] || null);
  const verdict = judged.riskLevel === "LOW" ? "PASS" : judged.riskLevel === "MEDIUM" ? "CAUTION" : "SKIP";
  return {
    verdict,
    plainEnglish:
      verdict === "SKIP" ? "On-chain red flags found. Skip it." :
      verdict === "CAUTION" ? "No deal-breakers, but check the warnings first." :
      "Passed the on-chain safety filter. Still do your own research.",
    redFlags: judged.redFlags,
    warnings: judged.warnings,
    goodSigns: judged.goodSigns,
    stats: {
      name: judged.token?.name || null,
      symbol: judged.token?.symbol || null,
      holderCount: null,
      top10HoldersPct: null,
      bytecodeSize: inspection?.bytecodeSize ?? null,
      owner: inspection?.owner || null,
    },
  };
}

async function safetyCheck(chainName, address) {
  const chain = normalizeEvmChain(chainName);
  if (!chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: ["base", "ethereum", "bsc", "arbitrum", "polygon"] } };
  }
  if (!ADDRESS_RE.test(String(address || ""))) {
    return { status: 400, body: { error: "address must be a 0x contract address" } };
  }
  try {
    const inspection = await cachedCompute(
      `safety:${chain}:${String(address).toLowerCase()}`,
      () => inspectEvmToken(chain, address),
      { ttlMs: CACHE_TTLS.safety }
    );
    return {
      status: 200,
      body: {
        tool: "Coin safety check",
        chain,
        address,
        checkedAt: new Date().toISOString(),
        ...judgeToken(inspection),
        source: "public JSON-RPC eth_getCode/eth_call + DEX pool reads",
        note: "Automated on-chain data screen only, not financial or investment advice.",
      },
    };
  } catch (err) {
    if (err && err.status === 404) {
      return { status: 404, body: { error: err.message, chain, address } };
    }
    throw err;
  }
}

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
const GAS_CHAINS = {
  base: true,
  ethereum: true,
  bsc: true,
  arbitrum: true,
  polygon: true,
};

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
    note: "On-chain market data only, not financial advice.",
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
          if (chain === "solana") {
            if (addressRaw !== "So11111111111111111111111111111111111111112") {
              const err = new Error("Price not found for this token.");
              err.status = 404;
              err.body = { error: "Price not found for this token.", chain, address: addressRaw };
              throw err;
            }
            const feed = await readChainlinkUsd("SOL");
            if (!feed) {
              const err = new Error("Price not found for this token.");
              err.status = 404;
              err.body = { error: "Price not found for this token.", chain, address: addressRaw };
              throw err;
            }
            return priceBody({
              query: { chain, address: addressRaw },
              priceUsd: feed.priceUsd,
              symbol: "SOL",
              decimals: 9,
              source: feed.source,
            });
          }
          const priced = await priceTokenOnChain(chain, addressRaw);
          return priceBody({
            query: { chain, address: addressRaw },
            priceUsd: priced.priceUsd,
            symbol: priced.symbol,
            decimals: priced.decimals,
            liquidityUsd: priced.liquidityUsd,
            source: priced.source,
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

  if (!symbolRaw) {
    return {
      status: 400,
      body: { error: "Provide ?symbol=ETH or ?chain=base&address=0x..." },
    };
  }

  const cacheKey = `price:symbol:${symbolRaw.toUpperCase()}`;
  try {
    const body = await cachedCompute(
      cacheKey,
      async () => {
        const feed = await priceSymbolOnChain(symbolRaw);
        return priceBody({
          query: { symbol: symbolRaw.toUpperCase() },
          priceUsd: feed.priceUsd,
          symbol: feed.symbol,
          source: feed.source,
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

export function judgeWallet(info) {
  const flags = [];
  if (info.isContract) flags.push("Address has contract bytecode");
  if ((info.nonce || 0) === 0 && !info.isContract) flags.push("EOA has never sent a transaction");
  const verdict = info.isContract ? "CAUTION" : "CLEAN";
  return {
    verdict,
    plainEnglish:
      verdict === "CAUTION"
        ? "This address is a contract. Review the bytecode before interacting."
        : "No contract bytecode at this address. This is an on-chain account snapshot, not a sanctions screen.",
    flags,
  };
}

async function walletCheck(chainName, address) {
  const chain = normalizeEvmChain(chainName);
  if (!chain) {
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
        const info = await inspectEvmWallet(chain, address);
        return {
          tool: "Wallet account snapshot",
          chain,
          address,
          ...judgeWallet(info),
          nativeBalance: info.nativeBalance,
          nativeBalanceUsd: info.nativeBalanceUsd,
          nonce: info.nonce,
          isContract: info.isContract,
          bytecodeSize: info.bytecodeSize,
          checkedAt: new Date().toISOString(),
          source: "public JSON-RPC eth_getBalance/eth_getCode + Chainlink USD feed",
          note: "On-chain account snapshot only, not financial advice.",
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

async function snapshotGas(chainName) {
  return snapshotGasOnChain(chainName);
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

export async function dexSnapshot(query) {
  const addressRaw = String(query.address || "").trim();
  const searchRaw = String(query.q || "").trim();
  const chainRaw = String(query.chain || "").trim();
  const chain = chainRaw ? normalizeDexChain(chainRaw) : (isSolanaAddress(addressRaw) ? "solana" : "base");

  if (chainRaw && !chain) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: DEX_CHAIN_LIST } };
  }
  if (!addressRaw && !searchRaw) {
    return { status: 400, body: { error: "Provide ?address=<tokenAddress> or ?q=<query>" } };
  }

  let token = addressRaw;
  if (!token && searchRaw) {
    if (isEvmAddress(searchRaw) || isSolanaAddress(searchRaw)) token = searchRaw;
    else token = resolveKnownToken(chain === "solana" ? "base" : chain, searchRaw);
  }
  if (!token) {
    return { status: 400, body: { error: "q must be a token address or a known symbol such as WETH or USDC" } };
  }

  if (chain === "solana") {
    if (!isSolanaAddress(token)) {
      return { status: 400, body: { error: "address must be a Solana mint address" } };
    }
  } else if (!isEvmAddress(token)) {
    return { status: 400, body: { error: "address must be a 0x token address" } };
  }

  const cacheKey = `dex:addr:${chain}:${chain === "solana" ? token : token.toLowerCase()}`;
  try {
    const body = await cachedCompute(
      cacheKey,
      async () => {
        if (chain === "solana") {
          const mint = await inspectSolanaMint(token);
          return {
            tool: "On-chain DEX pool snapshot",
            query: { address: token, q: searchRaw || null, chain },
            token: { address: token, name: null, symbol: token === "So11111111111111111111111111111111111111112" ? "SOL" : null },
            poolCount: 0,
            topPools: [],
            mint,
            source: "Solana JSON-RPC getAccountInfo",
            checkedAt: new Date().toISOString(),
            note: "Solana mint snapshot from public RPC. EVM pool reads are used on Base and other EVM chains.",
          };
        }
        const pools = await findTokenPools(chain, token);
        if (!pools.length) {
          const err = new Error("No on-chain pools found for this query.");
          err.status = 404;
          err.body = { error: "No on-chain pools found for this query.", address: token, chain };
          throw err;
        }
        return {
          tool: "On-chain DEX pool snapshot",
          query: { address: token, q: searchRaw || null, chain },
          token: pools[0].baseToken?.address?.toLowerCase() === token.toLowerCase() ? pools[0].baseToken : pools[0].quoteToken,
          poolCount: pools.length,
          topPools: pools.slice(0, DEX_TOP_POOLS),
          source: "On-chain Uniswap/Aerodrome/PancakeSwap factory and pool reads",
          checkedAt: new Date().toISOString(),
          note: "Market data only, not financial advice.",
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
    settleSection("safety", () => (chain === "solana" ? auditToken({ token: addressRaw, chain: "solana" }) : safetyCheck(chain, addressRaw))),
    settleSection("dex", () => dexSnapshot({ chain, address: addressRaw })),
    settleSection("gas", () => gasCheck(chain === "solana" ? "base" : chain)),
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
      sources: ["public JSON-RPC", "Chainlink", "on-chain DEX pools"],
      note: "Combined on-chain market and safety data only, not financial advice. Each section reports its own error if a read fails.",
    },
  };
}

function llmsTxt() {
  return `# Patric's x402 Tools

> Paid crypto data APIs for AI agents. Each paid GET returns HTTP 402 until the caller pays native USDC on Base mainnet with x402 v2 PAYMENT-SIGNATURE or x402 v1 X-PAYMENT.

Base URL: ${PUBLIC_BASE_URL}

- Live storefront: ${PUBLIC_BASE_URL}
- Network: ${NETWORK} (Base mainnet)
- Asset: native USDC ${USDC_BASE} (6 decimals)
- Prices: $0.002 = 2000 atomic USDC, $0.005 = 5000 atomic USDC, $0.01 = 10000 atomic USDC, $0.02 = 20000 atomic USDC, $0.03 = 30000 atomic USDC, $0.05 = 50000 atomic USDC
- Scheme: exact
- Facilitator: Coinbase CDP Facilitator on Base mainnet when CDP_API_KEY_ID and CDP_API_KEY_SECRET are set; otherwise ${FACILITATOR_URL}
- Fallback facilitator: ${FACILITATOR_URL}
- Protocol: x402 v2 PAYMENT-SIGNATURE is accepted on every paid route. x402 v1 X-PAYMENT is also accepted when the payload is exact on base or eip155:8453.
- Discovery catalogs: PayAI Bazaar, Coinbase CDP Bazaar, and Agentic.Market after a settled payment that carries extensions.bazaar metadata
- Discovery: unpaid paid-route responses include a payment-required header with an https:// resource URL and extensions.bazaar metadata
- 402 JSON body: error plus a one-line message naming the USDC price on Base, both payment headers, and on /pre-trade the ?trial=true quota. Exhausted trial quota returns a distinct one-line reset and payment message.
- RPC: every supported chain uses a primary free public JSON-RPC plus at least one fallback, with short TTL caching. If every RPC for a chain fails or returns 429/5xx, GET /pre-trade returns HTTP 200 with verdict_rating INSUFFICIENT_DATA.
- Hosting: the live storefront runs on Render free tier. After about 15 minutes of idle time the instance can spin down, and the next request cold-starts the Node process.
- OpenAPI: ${PUBLIC_BASE_URL}/openapi.json
- Well-known: ${PUBLIC_BASE_URL}/.well-known/x402
- Well-known JSON alias: ${PUBLIC_BASE_URL}/.well-known/x402.json
- Health: ${PUBLIC_BASE_URL}/health
- Status: ${PUBLIC_BASE_URL}/status
- Status JSON: ${PUBLIC_BASE_URL}/status.json
- Funnel stats: ${PUBLIC_BASE_URL}/stats
- Accuracy metrics: ${PUBLIC_BASE_URL}/metrics
- Upstreams: public blockchain JSON-RPC, Chainlink price feeds, and on-chain DEX factory/pool reads. No paid API keys.
- Caching: bounded in-memory TTL (max 750 entries, LRU) with per-type TTLs, in-flight dedup, and stale fallback. Live price and gas stay cached for 60 seconds. Token metadata, bytecode, decimals, and symbol stay cached for 15 minutes. Deployer history stays cached for 10 minutes. LP lock status stays cached for 5 minutes. Requests are bounded to 12 seconds; unfinished /pre-trade checks return not_checked instead of hanging. Cache hit/miss counters are on GET /stats. Cached JSON responses include X-Cache: HIT or MISS.

Unpaid GET requests to paid routes return HTTP 402. The payment-required header lists the x402 v2 exact USDC payment on Base. The JSON body includes a one-line message. A retry of the same GET with PAYMENT-SIGNATURE (x402 v2) or X-PAYMENT (x402 v1) returns the JSON payload.

## Paid routes

- [GET /report](${PUBLIC_BASE_URL}/report): $0.01 (10000 atomic USDC). On-chain Chainlink USD snapshot for major assets plus recent Base pool-creation count. No query params.
- [GET /safety](${PUBLIC_BASE_URL}/safety): $0.02 (20000 atomic USDC). On-chain coin safety check. Query: chain=base|ethereum|bsc|arbitrum|polygon and address=0x...
- [GET /price](${PUBLIC_BASE_URL}/price): $0.002 (2000 atomic USDC). Token price lookup from Chainlink or on-chain DEX pools. Query: symbol=ETH or chain=base|ethereum|bsc|arbitrum|polygon|solana plus address.
- [GET /wallet](${PUBLIC_BASE_URL}/wallet): $0.02 (20000 atomic USDC). On-chain wallet snapshot. Query: chain=base|ethereum|bsc|arbitrum|polygon and address=0x...
- [GET /gas](${PUBLIC_BASE_URL}/gas): $0.002 (2000 atomic USDC). EVM gas snapshot. Optional query: chain=base|ethereum|bsc|arbitrum|polygon|all (default base).
- [GET /dex](${PUBLIC_BASE_URL}/dex): $0.01 (10000 atomic USDC). On-chain DEX pool snapshot. Query: address=<tokenAddress> or q=<known symbol or address>, optional chain=base|solana|ethereum|bsc|arbitrum|polygon.
- [GET /dex/trending](${PUBLIC_BASE_URL}/dex/trending): $0.01 (10000 atomic USDC). Pools ranked by recent on-chain swap activity. Optional query: chain=base|solana|ethereum|all (default all) and limit=10 (max 25).
- [GET /dex/liquidity](${PUBLIC_BASE_URL}/dex/liquidity): $0.02 (20000 atomic USDC). Aggregated on-chain token liquidity depth. Query: token=<address> or address=<tokenAddress>, optional chain=base|solana|ethereum, optional tradeSizeUsd=1000.
- [GET /dex/new-pairs](${PUBLIC_BASE_URL}/dex/new-pairs): $0.02 (20000 atomic USDC). Freshly created DEX pools from PairCreated/PoolCreated logs. Optional query: chain=base|solana|ethereum|all, minLiquidityUsd=5000, and limit=10 (max 25).
- [GET /bundle](${PUBLIC_BASE_URL}/bundle): $0.03 (30000 atomic USDC). Pre-trade pack: on-chain price, safety, DEX pools, and EVM gas in one JSON object. Query: address=<tokenAddress> and optional chain=base (default base).
- [GET /audit](${PUBLIC_BASE_URL}/audit): $0.03 (30000 atomic USDC). One-shot Solana + Base token safety audit from RPC and contract reads. Query: token=<address> and optional chain=base|solana (auto-detects 0x vs Solana mint).
- [GET /launches](${PUBLIC_BASE_URL}/launches): $0.02 (20000 atomic USDC). Fresh Base DEX pools from on-chain creation logs. Optional query: chain=base|solana|all and minLiquidity=10000.
- [GET /deep-audit](${PUBLIC_BASE_URL}/deep-audit): $0.05 (50000 atomic USDC). Composite on-chain audit: token safety, DEX pool health, live price, and holder/launch signals. Query: token=<address> (or address=) and optional chain=base|solana|ethereum|bsc|arbitrum|polygon. Auto-detects 0x vs Solana mint.
- [GET /pre-trade](${PUBLIC_BASE_URL}/pre-trade): $0.01 (10000 atomic USDC). One-call pre-trade combo with Schema v2: schema_version 2.0, verdict, verdict_rating, reason_codes, buy_tax, sell_tax, can_sell, max_trade_size_usd, lp_locked_or_burned, owner_powers, deployer, launchpad, data_timestamp, confidence, not_checked, plus nested price, liquidity, safety, gas, simulation, and screenSummary. verdict.rating is LOW_RISK|ELEVATED_RISK|HIGH_RISK|INSUFFICIENT_DATA. Query: chain=base|ethereum|bsc|arbitrum|polygon|solana|robinhood|ink and address=<token or mint>. Robinhood Chain (4663) inspects Pons V1/V2/V3 and Uniswap v3/v4 hooks. Ink (57073) inspects Sentry V5, Hookit, and Uniswap v3/v4 hooks. Default unpaid GET /pre-trade returns HTTP 402.
- Schema v2 reason_codes closed set: CANNOT_BUY, HONEYPOT_SELL_FAILED, HIGH_BUY_TAX, HIGH_SELL_TAX, HIGH_COMBINED_TAX, ELEVATED_TAX, NO_LIQUIDITY, LOW_LIQUIDITY, MINT_AUTHORITY_ACTIVE, FREEZE_AUTHORITY_ACTIVE, OWNER_CAN_MINT, OWNER_CAN_PAUSE, OWNER_CAN_BLACKLIST, OWNER_NOT_RENOUNCED, PROXY_CONTRACT, NO_CONTRACT_BYTECODE, LP_NOT_LOCKED_OR_BURNED, DEPLOYER_PRIOR_RUGS, SIMULATION_NOT_CHECKED, DEPLOYER_INSUFFICIENT_DATA, RPC_PARTIAL_DATA, PRICE_UNAVAILABLE, SAFETY_CHECK_FAILED, LIQUIDITY_CHECK_FAILED, impersonates_official_token, suspicious_text, new_token_unproven. buy_tax, sell_tax, and can_sell are null when simulation is not_checked. max_trade_size_usd uses constant-product impact math on verified pool liquidityUsd. lp_locked_or_burned is true when V2 LP burn is verified or a launchpad LP lock is verified on-chain; otherwise null and listed in not_checked. Known official tokens also return issuer_controls as informational fields. Issuer controls alone do not raise a known token to ELEVATED_RISK or HIGH_RISK. Pool discovery ranks Uniswap v2, every v3 fee tier, Aerodrome stable and volatile pools, and Uniswap v4 by observed liquidity.
- [GET /pre-trade?trial=true](${PUBLIC_BASE_URL}/pre-trade?trial=true): free trial of the same JSON payload, 3 calls per client IP per UTC day. Header X-Trial: true is also accepted. Exhausted quota returns HTTP 402 with trialExhausted: true.
- [GET /watch](${PUBLIC_BASE_URL}/watch): $0.005 (5000 atomic USDC). Stored change history for 1 to 20 tokens on one chain. Query: chain=base|robinhood|ink, addresses, and optional changes_since.
- [GET /approval-check](${PUBLIC_BASE_URL}/approval-check): $0.005 (5000 atomic USDC). Token approval spender screen. Query: chain=base|robinhood|ink, token, spender, amount or unlimited, and optional permit JSON.
- [GET /insider-check](${PUBLIC_BASE_URL}/insider-check): $0.04 (40000 atomic USDC). Insider and ring screen for one token. Query: chain=base|robinhood|ink and address. No free trial. A strong ring link means the launch is linked to wallets named in a public report.
- [GET /tx](${PUBLIC_BASE_URL}/tx): $0.005 (5000 atomic USDC). On-chain transaction lookup: status, block or slot, from/to, native value, fee in native units and USD, and ERC-20 Transfer logs. Query: chain=base|ethereum|bsc|arbitrum|polygon|solana|robinhood|ink and hash=<tx hash or Solana signature>.

## Free routes

- [GET /](${PUBLIC_BASE_URL}/): HTML storefront for browsers; JSON catalog when Accept: application/json or ?format=json
- [GET /preview](${PUBLIC_BASE_URL}/preview): free preview of the top on-chain Chainlink asset prices
- [GET /health](${PUBLIC_BASE_URL}/health): local liveness JSON with uptimeSeconds, version, paidRoutes, and cache status
- [GET /status](${PUBLIC_BASE_URL}/status): free HTML status page with uptime, version, 24h p50/p95 latency, and per-chain RPC health
- [GET /status.json](${PUBLIC_BASE_URL}/status.json): free JSON status payload with the same fields as /status
- [GET /terms](${PUBLIC_BASE_URL}/terms): free plain-English terms page. Checks are information only, not financial advice, and accuracy is not guaranteed.
- [GET /terms.json](${PUBLIC_BASE_URL}/terms.json): the same terms as JSON
- [GET /check](${PUBLIC_BASE_URL}/check): self-test that paid routes return 402
- [GET /llms.txt](${PUBLIC_BASE_URL}/llms.txt): this discovery file
- [GET /openapi.json](${PUBLIC_BASE_URL}/openapi.json): OpenAPI 3.1 spec for every free and paid route
- [GET /.well-known/x402](${PUBLIC_BASE_URL}/.well-known/x402): x402 discovery document for all 19 paid endpoints
- [GET /.well-known/x402.json](${PUBLIC_BASE_URL}/.well-known/x402.json): same discovery document as /.well-known/x402
- [GET /.well-known/agent.json](${PUBLIC_BASE_URL}/.well-known/agent.json): Google A2A Agent Card for x402-tools 1.15.3
- [GET /.well-known/agent-registration.json](${PUBLIC_BASE_URL}/.well-known/agent-registration.json): ERC-8004 registration file. On-chain agentId is added only after registration.
- [POST /mcp](${PUBLIC_BASE_URL}/mcp): remote Streamable HTTP MCP. GET /mcp returns endpoint info. Free tools: list_routes, check_health, pre_trade_trial. x402-tools is an independent unofficial third-party tool compatible with MCP and A2A, not affiliated with Coinbase, Anthropic, or Google.
- [GET /stats](${PUBLIC_BASE_URL}/stats): in-memory unpaid-vs-paid funnel counters, unique and repeat payer counts, paid calls per route, cache hit/miss stats, uptimeSeconds, and rolling latency p50/p95 (no PII). Stats reset when the instance restarts or spins down.
- [GET /metrics](${PUBLIC_BASE_URL}/metrics): free public /pre-trade accuracy page with verdict counts by chain, HIGH_RISK rug rate, LOW_RISK misses, sample size, and methodology. Ratings stay LOW_RISK|ELEVATED_RISK|HIGH_RISK|INSUFFICIENT_DATA.
- [GET /metrics.json](${PUBLIC_BASE_URL}/metrics.json): free JSON accuracy metrics with schema_version 1.0, by_chain, by_verdict, outcomes_24h, outcomes_7d, sample_size, and small_sample_note.
- [GET /metrics/verdicts.jsonl](${PUBLIC_BASE_URL}/metrics/verdicts.jsonl): free runtime verdict JSONL snapshot used by the scheduled GitHub Action. Rows omit IP addresses, payer wallets, auth headers, and secrets.
- [GET /logo.png](${PUBLIC_BASE_URL}/logo.png): 512x512 service logo
- [GET /favicon.ico](${PUBLIC_BASE_URL}/favicon.ico): favicon
- [GET /bazaar-status](${PUBLIC_BASE_URL}/bazaar-status): Coinbase CDP Bazaar listing count for this payTo from the public merchant discovery endpoint

## Example calls

Unpaid GET requests to the paid URLs below return HTTP 402 with x402 payment requirements.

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
    curl -i "${PUBLIC_BASE_URL}/pre-trade?chain=base&address=0x4200000000000000000000000000000000000006"
    curl -s "${PUBLIC_BASE_URL}/pre-trade?trial=true&chain=base&address=0x4200000000000000000000000000000000000006"
    curl -s "${PUBLIC_BASE_URL}/mcp"
    curl -s "${PUBLIC_BASE_URL}/.well-known/agent.json"
    curl -i "${PUBLIC_BASE_URL}/insider-check?chain=robinhood&address=0x5e55f18453545d0d4314c5106a2d8db934298e95"
    curl -i "${PUBLIC_BASE_URL}/tx?chain=base&hash=0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d"
    curl -s "${PUBLIC_BASE_URL}/llms.txt"
    curl -s "${PUBLIC_BASE_URL}/openapi.json"
    curl -s "${PUBLIC_BASE_URL}/.well-known/x402"
    curl -s "${PUBLIC_BASE_URL}/.well-known/x402.json"
    curl -s "${PUBLIC_BASE_URL}/health"
    curl -s "${PUBLIC_BASE_URL}/stats"
    curl -s "${PUBLIC_BASE_URL}/metrics"
    curl -s "${PUBLIC_BASE_URL}/metrics.json"
    curl -s "${PUBLIC_BASE_URL}/metrics/verdicts.jsonl"
    curl -s "${PUBLIC_BASE_URL}/preview"

## 30-second install

Claude Desktop claude_desktop_config.json:

    {
      "mcpServers": {
        "x402-tools": {
          "command": "npx",
          "args": ["-y", "x402-tools"]
        }
      }
    }

Cursor .cursor/mcp.json:

    {
      "mcpServers": {
        "x402-tools": {
          "command": "npx",
          "args": ["-y", "x402-tools"]
        }
      }
    }

Remote MCP (zero install) Cursor:

    { "mcpServers": { "x402-tools": { "url": "${PUBLIC_BASE_URL}/mcp" } } }

Remote MCP (zero install) Claude Desktop:

    { "mcpServers": { "x402-tools": { "type": "http", "url": "${PUBLIC_BASE_URL}/mcp" } } }

Paid Node.js call with @x402/fetch after setting BUYER_PRIVATE_KEY to a Base wallet that holds native USDC. This example uses the public x402 client libraries. It is not a Coinbase product listing.

    import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
    import { ExactEvmScheme } from "@x402/evm/exact/client";
    import { privateKeyToAccount } from "viem/accounts";
    const account = privateKeyToAccount(process.env.BUYER_PRIVATE_KEY);
    const fetchWithPayment = wrapFetchWithPaymentFromConfig(fetch, {
      schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(account) }],
    });
    const res = await fetchWithPayment("${PUBLIC_BASE_URL}/pre-trade?chain=base&address=0x4200000000000000000000000000000000000006");
    console.log(await res.json());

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
const paymentReplayGuard = createPaymentReplayGuard();
const facilitatorClients = (await buildFacilitatorClients()).map((client) =>
  wrapFacilitatorWithPaymentGuard(client, paymentReplayGuard)
);
const settlingFacilitator = createFallbackFacilitator(facilitatorClients);
const answerLedger = createAnswerLedger();
const app = express();
app.set("trust proxy", 1);
const funnelStats = createFunnelStats();
if (funnelLiveRefreshEnabled()) {
  applySnapshotToStats(funnelStats);
}
const trialLimiter = createTrialLimiter();
const verifyLimiter = createVerifyLimiter({ limit: 30 });
const remoteMcp = createRemoteMcp({
  version: PACKAGE_JSON.version,
  localBaseUrl: `http://127.0.0.1:${PORT}`,
  publicBaseUrl: PUBLIC_BASE_URL,
});
app.use(requestBudgetMiddleware(REQUEST_BUDGET_MS));
app.use("/mcp", express.json({ limit: "1mb" }));
app.use("/verify", express.json({ limit: "256kb" }));
app.use(funnelStatsMiddleware(funnelStats));
app.use(cacheHeaderMiddleware());
app.use(payment402MessageMiddleware());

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
  preTrade: PRE_TRADE_PRICE,
  preTradeBatch: PRE_TRADE_BATCH_PRICE,
  watch: WATCH_PRICE,
  approvalCheck: APPROVAL_PRICE,
  insiderCheck: INSIDER_CHECK_PRICE,
  tx: TX_PRICE,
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
  return cachedCompute(`bazaar:${payTo}`, () => loadBazaarStatus(payTo), { ttlMs: CACHE_TTLS.bazaar });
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
    res.status(502).json({ error: "Could not reach Coinbase CDP Bazaar right now", detail: String(e.message || e) });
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

app.get("/.well-known/agent-registration.json", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  res.json(agentRegistrationFile({ publicBaseUrl: PUBLIC_BASE_URL }));
});

app.get("/terms.json", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  res.json(termsDocument({ publicBaseUrl: PUBLIC_BASE_URL }));
});

app.get("/terms", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  const doc = termsDocument({ publicBaseUrl: PUBLIC_BASE_URL });
  const accept = String(req.headers.accept || "").toLowerCase();
  if (String(req.query?.format || "").toLowerCase() === "json" || /(?:^|,)\s*application\/json\s*(?:;|,|$)/.test(accept)) {
    res.json(doc);
    return;
  }
  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(renderTermsHtml(doc));
});

app.get("/.well-known/x402-tools-signing-key", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  const info = publicKeyInfo();
  if (!info.configured) {
    res.json({
      configured: false,
      reason: "signing key not configured",
    });
    return;
  }
  res.json({
    configured: true,
    key_id: info.key_id,
    alg: info.alg,
    public_key: info.public_key,
    fingerprint: info.fingerprint,
    canonicalization: info.canonicalization,
    created: info.created,
  });
});

function readVerifyInput(req) {
  if (req.method === "POST") {
    return { receipt: req.body?.receipt, result: req.body?.result };
  }
  const decode = (value) => {
    if (!value) return null;
    try {
      return JSON.parse(Buffer.from(String(value), "base64url").toString("utf8"));
    } catch {
      try {
        return JSON.parse(String(value));
      } catch {
        return null;
      }
    }
  };
  return { receipt: decode(req.query?.receipt), result: decode(req.query?.result) };
}

function handleVerify(req, res) {
  const quota = verifyLimiter.consume(clientIp(req));
  if (!quota.allowed) {
    res.status(429).json({ valid: false, reason: "verify rate limit reached" });
    return;
  }
  const input = readVerifyInput(req);
  res.set("Cache-Control", "no-store");
  res.json(verifyReceipt(input));
}

app.post("/verify", handleVerify);
app.get("/verify", handleVerify);

app.get("/.well-known/agent.json", (_req, res) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "public, max-age=300");
  res.json(agentCard({ publicBaseUrl: PUBLIC_BASE_URL, version: PACKAGE_JSON.version }));
});

app.get("/.well-known/ai-tool/pre-trade.json", (_req, res) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "public, max-age=300");
  res.json(
    preTradeToolManifest({
      publicBaseUrl: PUBLIC_BASE_URL,
      version: PACKAGE_JSON.version,
      creatorAddress: payTo,
    })
  );
});

app.options("/mcp", (req, res) => remoteMcp.handleOptions(req, res));
app.get("/mcp", (req, res) => remoteMcp.handleGet(req, res));
app.post("/mcp", (req, res) => remoteMcp.handlePost(req, res));

app.get("/health", (_req, res) => {
  maybeRefreshPrewarm();
  const snap = snapshotFunnelStats(funnelStats);
  const cache = cacheStats();
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  res.json({
    ok: true,
    uptimeSeconds: snap.uptimeSeconds,
    version: PACKAGE_JSON.version,
    paidRoutes: 19,
    facilitators: facilitatorStatus(),
    cache: {
      entries: cache.entries,
      maxEntries: cache.maxEntries,
      hits: cache.hits,
      misses: cache.misses,
    },
  });
});

let statsRefresh = null;
let statsRefreshBackoffUntil = 0;

function scheduleStatsRefresh() {
  if (!funnelLiveRefreshEnabled()) return;
  if (statsRefresh) return;
  if (Date.now() < statsRefreshBackoffUntil) return;
  statsRefresh = refreshOnchainTransfers()
    .then((live) => {
      applyLiveTransfersToStats(funnelStats, live);
      statsRefreshBackoffUntil = 0;
    })
    .catch(() => {
      statsRefreshBackoffUntil = Date.now() + 30_000;
    })
    .finally(() => {
      statsRefresh = null;
    });
}

async function sendStats(_req, res) {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  scheduleStatsRefresh();
  if (res.headersSent) return;
  res.json({ ...snapshotFunnelStats(funnelStats), cache: cacheStats() });
}

app.get("/stats", sendStats);
app.get("/stats.json", sendStats);

async function sendStatusJson(_req, res) {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  res.json(
    await buildStatusSnapshot({
      stats: funnelStats,
      version: PACKAGE_JSON.version,
      paymentReconciliation: buildReconciliationSnapshot({ ledger: answerLedger }),
      trialGuard: trialAbuseGuard.snapshot(),
      batchGuard: batchGuard.snapshot(),
    })
  );
}

app.get("/status.json", sendStatusJson);

app.get("/status", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  const snapshot = await buildStatusSnapshot({
    stats: funnelStats,
    version: PACKAGE_JSON.version,
    paymentReconciliation: buildReconciliationSnapshot({ ledger: answerLedger }),
    trialGuard: trialAbuseGuard.snapshot(),
    batchGuard: batchGuard.snapshot(),
  });
  const accept = String(req.headers.accept || "").toLowerCase();
  if (String(req.query?.format || "").toLowerCase() === "json" || /(?:^|,)\s*application\/json\s*(?:;|,|$)/.test(accept)) {
    res.json(snapshot);
    return;
  }
  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(renderStatusHtml(snapshot, { publicBaseUrl: PUBLIC_BASE_URL }));
});

function sendPreTradeResult(res, status, body) {
  res.set("Cache-Control", "no-store");
  if (status === 200 && body && typeof body === "object") {
    const withHistory = applyWatchFields(body);
    try {
      appendPreTradeVerdict(withHistory, { source: withHistory.trial ? "trial" : "paid" });
    } catch {
      // Verdict logging must never fail the paid or trial response.
    }
    res.status(status).json(attachReceipt({ ...withHistory, metrics_url: "/metrics" }));
    return;
  }
  res.status(status).json(body);
}

app.get("/metrics.json", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  res.json(loadLiveMetrics());
});

app.get("/metrics/backtest.json", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  res.json(loadLiveMetrics().insider_backtest || { label: "backtest", status: "not_run" });
});

app.get("/metrics/verdicts.jsonl", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Content-Type", "application/x-ndjson; charset=utf-8");
  res.send(readRuntimeJsonl());
});

app.get("/metrics", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(renderMetricsHtml(loadLiveMetrics(), { publicBaseUrl: PUBLIC_BASE_URL }));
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
    res.json({
      preview: (r.assets || []).slice(0, 3),
      fullReport: `/report costs ${REPORT_PRICE}`,
      paid_check_includes: PAID_CHECK_INCLUDES,
    });
  } catch (e) {
    if (res.headersSent) return;
    const timedOut = e && e.code === "BUDGET";
    res.status(timedOut ? 504 : 502).json({
      error: timedOut ? "Preview timed out" : "Could not read on-chain price feeds right now",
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
    preTradePaywall: await test("/pre-trade?chain=base&address=0x4200000000000000000000000000000000000006"),
    txPaywall: await test("/tx?chain=base&hash=0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d"),
    llmsTxt: await (async () => {
      try {
        const r = await fetch(base + "/llms.txt");
        const text = await r.text();
        const type = r.headers.get("content-type") || "";
        if (r.status === 200 && type.includes("text/plain") && text.includes("/dex") && text.includes("/dex/trending") && text.includes("/dex/liquidity") && text.includes("/dex/new-pairs") && text.includes("/bundle") && text.includes("/audit") && text.includes("/launches") && text.includes("/deep-audit") && text.includes("/pre-trade") && text.includes("/tx")) {
          return "WORKING (free discovery file)";
        }
        return `NOT WORKING (got ${r.status} ${type})`;
      } catch (e) {
        return `ERROR: ${e.message}`;
      }
    })(),
    meaning: "If all fifteen paywalls say WORKING and llms.txt is WORKING, your shop is open and charging. Next step: put it online.",
  });
});

function paidRoutePayment(path, price, tags) {
  const route = paidRouteByPath(path);
  return {
    accepts: [{ scheme: "exact", price, network: NETWORK, payTo }],
    description: route.description,
    mimeType: "application/json",
    resource: `https://x402-tools.onrender.com${path}`,
    serviceName: "Patric's x402 Tools",
    tags,
    extensions: {
      ...declareDiscoveryExtension(bazaarDiscoveryConfig(path)),
    },
  };
}

function stampTrialExhausted(res, quota) {
  const trial = { remaining: 0, limit: quota.limit, resetUtc: quota.resetUtc };
  const stamp = (body) => {
    if (body && typeof body === "object" && !Buffer.isBuffer(body)) {
      return { ...body, trialExhausted: true, trial };
    }
    if (typeof body === "string") {
      try {
        return JSON.stringify({ ...JSON.parse(body), trialExhausted: true, trial });
      } catch {
        return body;
      }
    }
    return body;
  };
  const originalSend = res.send.bind(res);
  res.send = (body) => originalSend(stamp(body));
}

function hasPaymentHeader(req) {
  return Boolean(readPaymentSignatureHeader(req) || readXPaymentHeader(req));
}

app.use((req, res, next) => {
  if (req.method !== "GET" || req.path !== "/pre-trade/batch") {
    next();
    return;
  }
  const parsed = parseBatchQuery(req.query);
  if (!parsed.ok) {
    res.status(parsed.status).json(parsed.body);
    return;
  }
  req.batchQuery = parsed;
  next();
});

app.use(async (req, res, next) => {
  // Trial quota applies only to unpaid GET /pre-trade?trial=true.
  // Paying calls skip this limiter entirely, even if trial=true is present.
  if (req.method !== "GET" || req.path !== "/pre-trade" || !wantsTrial(req) || hasPaymentHeader(req)) {
    next();
    return;
  }
  const ip = clientIp(req);
  const quota = trialLimiter.consume(ip);
  if (!quota.allowed) {
    stampTrialExhausted(res, quota);
    next();
    return;
  }
  const abuse = trialAbuseGuard.beginTrial();
  if (!abuse.allowed) {
    res.status(429).json({
      error: "Trial capacity reached",
      message:
        abuse.reason === "concurrency"
          ? "Too many free trial checks are running. Retry shortly, or pay for GET /pre-trade."
          : "The free trial daily budget is exhausted. Pay for GET /pre-trade, or retry after the next UTC midnight.",
      trial: { remaining: quota.remaining, limit: quota.limit, resetUtc: quota.resetUtc },
    });
    return;
  }
  recordTrialUser(funnelStats, ip);
  try {
    const { status, body } = await runAsUnpaid(() => withBudget(() => preTradeCheck(req.query)));
    sendPreTradeResult(res, status, {
      ...body,
      trial: { remaining: quota.remaining, limit: quota.limit, resetUtc: quota.resetUtc },
      paid_check_includes: PAID_CHECK_INCLUDES,
    });
  } catch (e) {
    sendPreTradeResult(res, 200, {
      ...insufficientPreTradeBody({
        chain: String(req.query.chain || ""),
        address: String(req.query.address || ""),
        error: e?.message || e,
      }),
      trial: { remaining: quota.remaining, limit: quota.limit, resetUtc: quota.resetUtc },
      paid_check_includes: PAID_CHECK_INCLUDES,
    });
  } finally {
    trialAbuseGuard.endTrial();
  }
});

app.use(
  createV1PaymentMiddleware({
    getClients: () => facilitatorClients,
    payTo,
    publicBaseUrl: PUBLIC_BASE_URL,
  })
);

const x402Paywall = paymentMiddleware(
    {
      "GET /report": paidRoutePayment("/report", REPORT_PRICE, ["crypto", "chainlink", "price", "onchain"]),
      "GET /safety": paidRoutePayment("/safety", SAFETY_PRICE, ["crypto", "token safety", "bytecode", "rpc", "onchain"]),
      "GET /price": paidRoutePayment("/price", PRICE_PRICE, ["crypto", "price", "token", "chainlink", "dex"]),
      "GET /wallet": paidRoutePayment("/wallet", WALLET_PRICE, ["crypto", "wallet", "rpc", "onchain"]),
      "GET /gas": paidRoutePayment("/gas", GAS_PRICE, ["crypto", "gas", "fees", "rpc", "evm"]),
      "GET /dex": paidRoutePayment("/dex", DEX_PRICE, ["crypto", "dex", "liquidity", "onchain", "uniswap"]),
      "GET /dex/trending": paidRoutePayment("/dex/trending", DEX_TRENDING_PRICE, ["crypto", "dex", "trending", "swaps", "onchain"]),
      "GET /dex/liquidity": paidRoutePayment("/dex/liquidity", DEX_LIQUIDITY_PRICE, ["crypto", "dex", "liquidity", "slippage", "onchain"]),
      "GET /dex/new-pairs": paidRoutePayment("/dex/new-pairs", DEX_NEW_PAIRS_PRICE, ["crypto", "dex", "new pairs", "launches", "onchain"]),
      "GET /bundle": paidRoutePayment("/bundle", BUNDLE_PRICE, ["crypto", "bundle", "pretrade", "safety", "liquidity", "gas"]),
      "GET /audit": paidRoutePayment("/audit", AUDIT_PRICE, ["crypto", "audit", "solana", "base", "safety", "onchain"]),
      "GET /launches": paidRoutePayment("/launches", LAUNCHES_PRICE, ["crypto", "launches", "onchain", "base"]),
      "GET /deep-audit": paidRoutePayment("/deep-audit", DEEP_AUDIT_PRICE, ["crypto", "audit", "composite", "safety", "dex", "price"]),
      "GET /pre-trade": paidRoutePayment("/pre-trade", PRE_TRADE_PRICE, ["crypto", "pretrade", "price", "liquidity", "safety", "gas"]),
      "GET /pre-trade/batch": paidRoutePayment("/pre-trade/batch", PRE_TRADE_BATCH_PRICE, ["crypto", "pretrade", "screen", "batch"]),
      "GET /watch": paidRoutePayment("/watch", WATCH_PRICE, ["crypto", "watch", "pretrade", "onchain"]),
      "GET /approval-check": paidRoutePayment("/approval-check", APPROVAL_PRICE, ["crypto", "approval", "spender", "onchain"]),
      "GET /insider-check": paidRoutePayment("/insider-check", INSIDER_CHECK_PRICE, ["crypto", "insider", "launch", "onchain"]),
      "GET /tx": paidRoutePayment("/tx", TX_PRICE, ["crypto", "transaction", "receipt", "rpc", "onchain"]),
    },
    new x402ResourceServer([settlingFacilitator]).register(
      NETWORK,
      new ExactEvmScheme()
    )
  );

app.use((req, res, next) => {
  if (req.method === "GET" && !req.x402V1Settled) {
    const key = paymentReplayKeyFromRequest(req);
    if (key && (paymentReplayGuard.isSettled(key) || paymentReplayGuard.isInflight(key))) {
      res.status(402).json({
        error: "Payment required",
        message: "This payment payload was already used or is still settling. No paid data was returned.",
      });
      return;
    }
  }
  if (req.x402V1Settled || req.x402V1Verified) {
    next();
    return;
  }
  return x402Paywall(req, res, next);
});

app.use(paidAnswerCounterMiddleware(answerLedger));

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
    sendHandlerError(res, e, "Could not read on-chain market data right now");
  }
});

app.get("/safety", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => safetyCheck(req.query.chain, req.query.address));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not read on-chain token data right now");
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
    sendHandlerError(res, e, "Could not read on-chain token data right now");
  }
});

app.get("/gas", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => gasCheck(req.query.chain));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not reach public RPC or Chainlink feeds right now");
  }
});

app.get("/dex", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => dexSnapshot(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not read on-chain DEX pools right now");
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

app.get("/pre-trade/batch", async (req, res) => {
  const parsed = req.batchQuery || parseBatchQuery(req.query);
  if (!parsed.ok) {
    res.status(parsed.status).json(parsed.body);
    return;
  }
  try {
    const outcome = await runBatchCheck(parsed);
    res.set("Cache-Control", "no-store");
    res.status(200).json(attachReceipt(outcome.body));
  } catch (err) {
    res.status(503).json({
      error: "Quick screen failed",
      message: "The quick screen did not return a result.",
      detail: String(err?.message || err),
    });
  }
});

app.get("/insider-check", async (req, res) => {
  const parsed = parseInsiderQuery(req.query);
  if (!parsed.ok) {
    res.status(parsed.status).json(parsed.body);
    return;
  }
  try {
    const body = await withBudget(() => insiderCheck(parsed), 11_000);
    res.set("Cache-Control", "no-store");
    res.status(200).json(attachReceipt(body));
  } catch (err) {
    if (err?.code === "INSIDER_RPC_LIMIT") {
      res.status(429).json({
        error: "Insider-check capacity reached",
        message: "The daily insider-check data budget for this chain is exhausted. Retry after the next UTC midnight.",
      });
      return;
    }
    res.status(503).json({
      error: "Insider check failed",
      message: "The insider check did not return a result.",
    });
  }
});

app.get("/pre-trade", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => preTradeCheck(req.query, { paid: true }));
    sendPreTradeResult(res, status, body);
  } catch (e) {
    sendPreTradeResult(
      res,
      200,
      insufficientPreTradeBody({
        chain: String(req.query.chain || ""),
        address: String(req.query.address || ""),
        error: e?.message || e,
      })
    );
  }
});

app.use((req, res, next) => {
  if (req.method !== "GET" || (req.path !== "/watch" && req.path !== "/approval-check")) {
    next();
    return;
  }
  if (!watchRoutesEnabled()) {
    res.set("Cache-Control", "no-store");
    res.status(503).json({
      error: "Coming soon",
      message: "This route is coming soon. It is not on sale yet.",
    });
    return;
  }
  const parsed = req.path === "/watch" ? parseWatchQuery(req.query) : parseApprovalQuery(req.query);
  if (!parsed.ok) {
    res.status(parsed.status).json(parsed.body);
    return;
  }
  next();
});

app.get("/watch", async (req, res) => {
  const parsed = parseWatchQuery(req.query);
  if (!parsed.ok) {
    res.status(parsed.status).json(parsed.body);
    return;
  }
  res.status(200).json(attachReceipt(buildWatchAnswer(parsed)));
});

app.get("/approval-check", async (req, res) => {
  const parsed = parseApprovalQuery(req.query);
  if (!parsed.ok) {
    res.status(parsed.status).json(parsed.body);
    return;
  }
  try {
    res.status(200).json(attachReceipt(await approvalCheck(parsed)));
  } catch (err) {
    res.status(503).json({ error: "Approval check failed", message: String(err?.message || err) });
  }
});

app.get("/tx", async (req, res) => {
  try {
    const { status, body } = await withBudget(() => txCheck(req.query));
    res.status(status).json(body);
  } catch (e) {
    sendHandlerError(res, e, "Could not read the transaction right now");
  }
});

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log("\nYour x402 tools are running!");
    console.log(`  1) Self-test (open this first): http://localhost:${PORT}/check`);
    console.log(`  2) What it is:                  http://localhost:${PORT}/`);
    console.log(`  3) Free data preview:           http://localhost:${PORT}/preview`);
    const facilitators = facilitatorStatus();
    console.log(`  Payments go to: ${payTo} (Base mainnet USDC)`);
    console.log(`  Facilitators: ${facilitators.facilitators.join(" + ")}`);
    console.log("Leave this window open. Press Ctrl+C to stop.\n");
    schedulePrewarm();
    if (!process.env.NODE_TEST_CONTEXT && process.env.npm_lifecycle_event !== "test") {
      setTimeout(() => {
        runChangeWatch().catch(() => {});
      }, 12_000);
      startWatchScheduler();
    }
  });
}
