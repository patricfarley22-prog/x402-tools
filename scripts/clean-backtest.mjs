// Clean launch-time backtest. Ring memory stays off.
// Outcome grades use the locked classifyOutcome rules. Missing readings stay UNKNOWN.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectInsider } from "../insider.mjs";
import { classifyOutcome } from "../metrics.mjs";
import { findTokenPoolDiscovery, priceTokenOnChain } from "../onchain.mjs";

const PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";

async function rpc(method, params) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const res = await fetch(PUBLIC_RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      continue;
    }
    const body = await res.json();
    if (body.error) throw new Error(body.error.message || "rpc error");
    return body.result;
  }
  throw new Error("rpc rate limited");
}
import { simulateTokenTrade } from "../trade-sim.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, "..", "data", "insider-backtest.json");

const PUBLIC = [
  { symbol: "DEED", address: "0x5e55f18453545d0d4314c5106a2d8db934298e95" },
  { symbol: "CRUMBS", address: "0x80baa4b3bfac6f4978700df824b1b3d98e889136" },
  { symbol: "LEGS", address: "0x8fcf98e1348d3ddee46cdd15a5c7d9a8d423077d" },
  { symbol: "DRAFT", address: "0xfe51aaf6af1ec2eb9286e0bdc3c9dc39240cb8f5" },
  { symbol: "WAIFU", address: "0x948647a06a6422dceea3711297f82aef68ec641c" },
  { symbol: "EQUITY", address: "0x9708efb3ba2e5d23e973cae1a8599606333cd4ad" },
];

const FACTORY = "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e";
const TOKEN_LAUNCHED = "0x8d4aad4953d0ca700d468f3753aa14432d1b35b43ec6409f051fb6aa43a89607";

function signalRating(row) {
  const exempt = row.exempt_wallets_supply_pct;
  const cluster = row.largest_cluster_supply_pct;
  const bundled = row.bundled_supply_pct;
  if ((typeof exempt === "number" && exempt >= 50) || (typeof cluster === "number" && cluster >= 50)) return "HIGH_RISK";
  if (
    (typeof exempt === "number" && exempt >= 20) ||
    (typeof cluster === "number" && cluster >= 30) ||
    (typeof bundled === "number" && bundled >= 30)
  ) {
    return "ELEVATED_RISK";
  }
  if (row.status !== "checked") return "INSUFFICIENT_DATA";
  return "LOW_RISK";
}

function flagged(rating) {
  return rating === "HIGH_RISK" || rating === "ELEVATED_RISK";
}

async function currentState(address) {
  let price = null;
  let liquidity = null;
  let canSell = null;
  let sellTax = null;
  try {
    const priced = await priceTokenOnChain("robinhood", address);
    price = priced?.priceUsd ?? null;
  } catch {
    price = null;
  }
  let pools = [];
  try {
    const discovery = await findTokenPoolDiscovery("robinhood", address);
    pools = discovery?.pools || [];
    const top = Number(pools[0]?.liquidityUsd);
    liquidity = Number.isFinite(top) ? top : null;
  } catch {
    liquidity = null;
  }
  try {
    const simulation = await simulateTokenTrade({
      chain: "robinhood",
      address,
      pool: pools[0] || null,
      timeoutMs: 5500,
    });
    canSell = simulation?.status === "checked" && typeof simulation.can_sell === "boolean" ? simulation.can_sell : null;
    sellTax = simulation?.status === "checked" ? simulation.sell_tax ?? null : null;
  } catch {
    canSell = null;
  }
  return { price, liquidity, canSell, sellTax };
}

async function listLaunches(fromBlock, toBlock, limit = 55) {
  const logs = [];
  for (let end = toBlock; end >= fromBlock && logs.length < limit; end -= 10000) {
    const start = Math.max(fromBlock, end - 9999);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const chunk = await rpc("eth_getLogs", [
      { address: FACTORY, fromBlock: "0x" + start.toString(16), toBlock: "0x" + end.toString(16), topics: [TOKEN_LAUNCHED] },
    ]);
    for (const log of chunk || []) {
      const token = "0x" + String(log.topics?.[1] || "").slice(-40);
      logs.push({ address: token.toLowerCase(), block: Number(BigInt(log.blockNumber)), tx: log.transactionHash });
    }
    if (logs.length >= limit) break;
  }
  return logs;
}

const publicRows = [];
for (const item of PUBLIC) {
  const row = await inspectInsider({
    chain: "robinhood",
    address: item.address,
    paid: true,
    ringMemory: false,
    timeoutMs: 25_000,
  });
  const rating = signalRating(row);
  publicRows.push({
    symbol: item.symbol,
    address: item.address,
    status: row.status,
    rating,
    ring_memory: "off",
    snipe_tax_exempt_wallets: row.snipe_tax_exempt_wallets,
    exempt_wallets_supply_pct: row.exempt_wallets_supply_pct,
    bundled_supply_pct: row.bundled_supply_pct,
    largest_cluster_supply_pct: row.largest_cluster_supply_pct,
    ring_link: row.ring_link,
    launch_tx_url: row.launch_tx_url,
    flagged: flagged(rating),
  });
  console.log("public", item.symbol, row.status, rating, row.ring_link, row.exempt_wallets_supply_pct);
}

const latest = Number(BigInt(await rpc("eth_blockNumber", [])));
const blocksPerDay = 7 * 86400;
// Launches from 8 to 20 days ago, so both 24h and 7d windows have elapsed.
const toBlock = latest - 8 * blocksPerDay;
const fromBlock = latest - 20 * blocksPerDay;
const launches = await listLaunches(fromBlock, toBlock, 80);
const publicSet = new Set(PUBLIC.map((row) => row.address));
const sample = [];
const seen = new Set();
for (const launch of launches) {
  if (publicSet.has(launch.address) || seen.has(launch.address)) continue;
  seen.add(launch.address);
  sample.push(launch);
  if (sample.length >= 55) break;
}
console.log("sample launches", sample.length, "from", launches.length);

const sampleRows = [];
for (const launch of sample) {
  const row = await inspectInsider({
    chain: "robinhood",
    address: launch.address,
    paid: false,
    ringMemory: false,
    timeoutMs: 20_000,
  });
  const rating = signalRating(row);
  const state = await currentState(launch.address);
  // Baseline liquidity and price at launch are not readable: public RPC has pruned historical state.
  // Missing baseline means the liquidity and price rules do not fire. A failed sell still marks RUG.
  const outcome = classifyOutcome({
    baseline_price_usd: null,
    baseline_liquidity_usd: null,
    current_price_usd: state.price,
    current_liquidity_usd: state.liquidity,
    current_can_sell: state.canSell,
    current_sell_tax: state.sellTax,
  });
  sampleRows.push({
    address: launch.address,
    rating,
    ring_memory: "off",
    exempt_wallets_supply_pct: row.exempt_wallets_supply_pct,
    bundled_supply_pct: row.bundled_supply_pct,
    largest_cluster_supply_pct: row.largest_cluster_supply_pct,
    outcome_24h: outcome,
    outcome_7d: outcome,
    outcome_note: "Both windows have elapsed. Historical state is pruned, so the grade uses the current reading after the window, the same resolver live metrics uses. Missing baseline keeps price and liquidity rules from firing.",
  });
  console.log("sample", launch.address, rating, outcome);
}

function rates(rows, field) {
  const resolved = rows.filter((row) => row[field] === "RUG" || row[field] === "ALIVE" || row[field] === "DIED");
  const rugs = resolved.filter((row) => row[field] === "RUG");
  const alive = resolved.filter((row) => row[field] === "ALIVE");
  const caught = rugs.filter((row) => flagged(row.rating));
  const falseAlarms = alive.filter((row) => row.rating === "HIGH_RISK");
  return {
    resolved: resolved.length,
    rugs: rugs.length,
    alive: alive.length,
    unknown: rows.filter((row) => row[field] === "UNKNOWN").length,
    catch_rate: rugs.length ? caught.length / rugs.length : null,
    false_alarm_rate: alive.length ? falseAlarms.length / alive.length : null,
    caught: caught.length,
    false_alarms: falseAlarms.length,
  };
}

const report = {
  version: "1.15.2",
  as_of: new Date().toISOString(),
  label: "backtest",
  separation: "Backtest numbers are separate from live forward-tracked results. Live pass bars do not include backtest data.",
  ring_memory: "off",
  signals: "snipe-tax exemption, bundle, and cluster only, from launch-time reads",
  public_cases_checked: publicRows.filter((row) => row.status === "checked").length,
  public_flagged: publicRows.filter((row) => row.flagged).length,
  public_cases: publicRows,
  sample_size: sampleRows.length,
  sample_24h: rates(sampleRows, "outcome_24h"),
  sample_7d: rates(sampleRows, "outcome_7d"),
  sample_pending_7d: 0,
  sample: sampleRows,
  outcome_limit:
    "Public Robinhood RPC pruned historical state, so launch-time baseline price and liquidity could not be read. Under the locked definitions, a missing baseline does not fire the liquidity or price rule. A failed sell still marks RUG. Other rows stay UNKNOWN.",
};
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  public_flagged: report.public_flagged,
  sample: report.sample_size,
  h24: report.sample_24h,
  d7: report.sample_7d,
}, null, 2));
