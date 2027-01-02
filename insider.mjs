// Insider and ring checks for launch tokens. Read-only public JSON-RPC.
// Neutral wording only. A failed read is stored as not checked, never as a clean result.

import { evmRpc, TRANSFER_TOPIC, ZERO_ADDRESS } from "./onchain.mjs";
import { chargeInsiderRpc } from "./insider-budget.mjs";
import { PONS } from "./launchpads.mjs";
import { ringLinkForLaunch, rememberLaunchCluster } from "./ring-memory.mjs";

export const INSIDER_CHAINS = ["base", "robinhood", "ink"];
export const EARLY_WINDOW_SECONDS = 120;
export const EXEMPT_SUPPLY_ELEVATED = 20;
export const EXEMPT_SUPPLY_HIGH = 50;
export const CLUSTER_SUPPLY_ELEVATED = 30;
export const CLUSTER_SUPPLY_HIGH = 50;

const GET_LAUNCHED_TOKEN = "0x3cf28b5a";
const LAUNCHED_AT = "0xbf56b371";
const LAUNCH_SUPPLY = "0x3f7ed6b7";
const SNIPE_TAX_EXEMPTED = "0xe4b7e48fbd47c2f602bacadee76ad33b16542ddb4997cfc0de04c311adcfa8c7";
const CURVE_BUY = "0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455";
const TOKEN_LAUNCHED = "0x8d4aad4953d0ca700d468f3753aa14432d1b35b43ec6409f051fb6aa43a89607";
const LOG_SPAN = 2000;
const FUNDING_LOOKBACK_BLOCKS = 8;
const MAX_FUNDING_WALLETS = 4;
const MAX_BLOCK_READS = 6;

const fundingCache = new Map();
const timestampCache = new Map();
const usage = {
  checks: 0,
  rpc_calls: 0,
  cache_hits: 0,
  deep_checks: 0,
  shallow_checks: 0,
  last_calls_per_check: null,
  measured_at: null,
};

function lower(value) {
  return String(value || "").toLowerCase();
}

function topicAddress(topic) {
  const hex = String(topic || "").replace(/^0x/, "");
  if (hex.length < 40) return null;
  return ("0x" + hex.slice(-40)).toLowerCase();
}

function word(data, index) {
  const hex = String(data || "0x").replace(/^0x/, "");
  const slice = hex.slice(index * 64, index * 64 + 64);
  if (slice.length < 64) return 0n;
  try {
    return BigInt("0x" + slice);
  } catch {
    return 0n;
  }
}

function pct(part, whole) {
  if (whole == null || whole === 0n) return null;
  const value = Number((part * 10000n) / whole) / 100;
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 10) / 10;
}

function explorerTx(chain, hash) {
  if (!hash) return null;
  if (chain === "robinhood") return `https://robinhoodchain.blockscout.com/tx/${hash}`;
  if (chain === "ink") return `https://explorer.inkonchain.com/tx/${hash}`;
  if (chain === "base") return `https://basescan.org/tx/${hash}`;
  return null;
}

export function snapshotInsiderUsage() {
  return {
    ...usage,
    funding_cache_entries: fundingCache.size,
    note: "Counts cover this process only. A restart clears them. Deep funding reads run on Robinhood Chain, and on Base or Ink when the caller is a paying check.",
  };
}

export function resetInsiderUsage() {
  usage.checks = 0;
  usage.rpc_calls = 0;
  usage.cache_hits = 0;
  usage.deep_checks = 0;
  usage.shallow_checks = 0;
  usage.last_calls_per_check = null;
  usage.measured_at = null;
  fundingCache.clear();
}

function emptyInsider(note, status = "not_checked") {
  return {
    status,
    snipe_tax_exempt_wallets: null,
    exempt_wallets_supply_pct: null,
    bundled_supply_pct: null,
    linked_cluster_count: null,
    largest_cluster_supply_pct: null,
    fresh_wallet_early_buyers: null,
    ring_link: "none",
    ring_evidence: [],
    exempt_wallets: [],
    launch_tx: null,
    opening_buy_tx: null,
    rpc_calls: 0,
    note,
  };
}

class Budget {
  constructor(chain, rpcCall, deadlineMs) {
    this.chain = chain;
    this.rpcCall = rpcCall;
    this.deadlineMs = deadlineMs;
    this.calls = 0;
  }
  remaining() {
    return this.deadlineMs - Date.now();
  }
  async call(method, params) {
    if (this.remaining() < 150) {
      const err = new Error("insider budget exhausted");
      err.code = "BUDGET";
      throw err;
    }
    this.calls += 1;
    usage.rpc_calls += 1;
    return this.rpcCall(method, params);
  }
}

async function defaultRpc(chain, method, params) {
  chargeInsiderRpc(chain);
  return evmRpc(chain, method, params, { ttlMs: 30_000, timeoutMs: 3500 });
}

async function blockTimestamp(budget, blockNumber) {
  const key = `${budget.chain}:${blockNumber}`;
  if (timestampCache.has(key)) {
    usage.cache_hits += 1;
    return timestampCache.get(key);
  }
  const block = await budget.call("eth_getBlockByNumber", ["0x" + Number(blockNumber).toString(16), false]);
  if (!block?.timestamp) return null;
  const ts = Number(BigInt(block.timestamp));
  timestampCache.set(key, ts);
  return ts;
}

export async function findBlockByTimestamp(budget, targetTs, latest) {
  let lo = 1;
  let hi = latest;
  while (lo < hi) {
    if (budget.remaining() < 200) return null;
    const mid = Math.floor((lo + hi) / 2);
    const ts = await blockTimestamp(budget, mid);
    if (ts == null) return null;
    if (ts < targetTs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

async function readLogs(budget, filter) {
  const from = Number(filter.fromBlock);
  const to = Number(filter.toBlock);
  const logs = [];
  for (let start = from; start <= to; start += LOG_SPAN) {
    const end = Math.min(to, start + LOG_SPAN - 1);
    const chunk = await budget.call("eth_getLogs", [
      {
        ...filter,
        fromBlock: "0x" + start.toString(16),
        toBlock: "0x" + end.toString(16),
      },
    ]);
    if (Array.isArray(chunk)) logs.push(...chunk);
  }
  return logs;
}

function decodeLaunchedToken(raw) {
  const hex = String(raw || "").replace(/^0x/, "");
  if (hex.length < 15 * 64) return null;
  const addr = (index) => ("0x" + hex.slice(index * 64 + 24, index * 64 + 64)).toLowerCase();
  const exists = word(raw, 14) === 1n;
  if (!exists) return null;
  return {
    token: addr(0),
    curve: addr(1),
    deployer: addr(2),
    creatorFeeRecipient: addr(3),
  };
}

async function readPonsLaunch(budget, token) {
  const factories = [PONS.v2Factory, ...(PONS.v2LegacyFactories || [])];
  for (const factory of factories) {
    let raw;
    try {
      raw = await budget.call("eth_call", [
        { to: factory, data: GET_LAUNCHED_TOKEN + token.slice(2).padStart(64, "0") },
        "latest",
      ]);
    } catch {
      continue;
    }
    const launched = decodeLaunchedToken(raw);
    if (!launched || launched.curve === ZERO_ADDRESS) continue;
    let launchedAt = null;
    let supply = null;
    try {
      const atRaw = await budget.call("eth_call", [{ to: launched.curve, data: LAUNCHED_AT }, "latest"]);
      launchedAt = Number(word(atRaw, 0));
    } catch {
      launchedAt = null;
    }
    try {
      const supplyRaw = await budget.call("eth_call", [{ to: launched.curve, data: LAUNCH_SUPPLY }, "latest"]);
      supply = word(supplyRaw, 0);
    } catch {
      supply = null;
    }
    return { ...launched, factory, launchedAt, supply };
  }
  return null;
}

function unionFind(ids) {
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (id) => {
    let cur = id;
    while (parent.get(cur) !== cur) cur = parent.get(cur);
    return cur;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  return { find, union };
}

export function clusterEarlyBuys(buys, { supply = null, deployer = null } = {}) {
  const recipients = [...new Set(buys.map((buy) => buy.recipient).filter(Boolean))];
  const uf = unionFind(recipients);
  const byTx = new Map();
  const byBlock = new Map();
  for (const buy of buys) {
    if (!byTx.has(buy.tx)) byTx.set(buy.tx, new Set());
    byTx.get(buy.tx).add(buy.recipient);
    if (!byBlock.has(buy.block)) byBlock.set(buy.block, new Set());
    byBlock.get(buy.block).add(buy.recipient);
  }
  let bundled = 0n;
  const bundledRecipients = new Set();
  for (const buy of buys) {
    const sameTx = (byTx.get(buy.tx)?.size || 0) > 1;
    const sameBlock = (byBlock.get(buy.block)?.size || 0) > 1;
    if (sameTx || sameBlock) {
      bundled += buy.tokens;
      bundledRecipients.add(buy.recipient);
    }
  }
  for (const group of [...byTx.values(), ...byBlock.values()]) {
    const list = [...group];
    for (let i = 1; i < list.length; i += 1) uf.union(list[0], list[i]);
  }
  const funderOf = new Map();
  for (const buy of buys) {
    if (buy.funder) funderOf.set(buy.recipient, buy.funder);
  }
  const byFunder = new Map();
  for (const [wallet, funder] of funderOf) {
    if (!byFunder.has(funder)) byFunder.set(funder, []);
    byFunder.get(funder).push(wallet);
  }
  for (const group of byFunder.values()) {
    for (let i = 1; i < group.length; i += 1) uf.union(group[0], group[i]);
  }
  if (deployer) {
    for (const buy of buys) {
      if (buy.funder && buy.funder === deployer) uf.union(buy.recipient, buy.recipient);
    }
  }
  const clusters = new Map();
  const bought = new Map();
  for (const buy of buys) {
    bought.set(buy.recipient, (bought.get(buy.recipient) || 0n) + buy.tokens);
  }
  for (const wallet of recipients) {
    const root = uf.find(wallet);
    if (!clusters.has(root)) clusters.set(root, { wallets: [], tokens: 0n });
    const row = clusters.get(root);
    row.wallets.push(wallet);
    row.tokens += bought.get(wallet) || 0n;
  }
  const linked = [...clusters.values()].filter((row) => row.wallets.length > 1);
  linked.sort((a, b) => (a.tokens < b.tokens ? 1 : -1));
  const largest = linked[0] || null;
  return {
    bundled_supply_pct: pct(bundled, supply),
    linked_cluster_count: linked.length,
    largest_cluster_supply_pct: largest ? pct(largest.tokens, supply) : linked.length === 0 ? 0 : null,
    largest_cluster_wallets: largest ? largest.wallets : [],
    early_buyers: recipients,
    bundled_wallets: [...bundledRecipients],
  };
}

async function fundingForWallet(budget, chain, wallet, launchBlock) {
  const key = `${chain}:${wallet}:${launchBlock}`;
  if (fundingCache.has(key)) {
    usage.cache_hits += 1;
    return fundingCache.get(key);
  }
  const from = Math.max(1, launchBlock - FUNDING_LOOKBACK_BLOCKS);
  let reads = 0;
  let funder = null;
  let fundTx = null;
  for (let block = launchBlock - 1; block >= from && reads < MAX_BLOCK_READS; block -= 1) {
    if (budget.remaining() < 250) break;
    let full;
    try {
      full = await budget.call("eth_getBlockByNumber", ["0x" + block.toString(16), true]);
    } catch {
      break;
    }
    reads += 1;
    for (const tx of full?.transactions || []) {
      if (lower(tx.to) === wallet && BigInt(tx.value || "0x0") > 0n) {
        funder = lower(tx.from);
        fundTx = lower(tx.hash);
      }
    }
    if (funder) break;
  }
  const row = { funder, fundTx };
  fundingCache.set(key, row);
  return row;
}

async function historicalNonce(budget, wallet, blockNumber) {
  try {
    const raw = await budget.call("eth_getTransactionCount", [wallet, "0x" + Number(blockNumber).toString(16)]);
    return Number(BigInt(raw));
  } catch {
    return null;
  }
}

export function applyInsiderRating(verdict, insider) {
  const next = {
    rating: verdict?.rating || "INSUFFICIENT_DATA",
    confidence: verdict?.confidence || "low",
    reasons: Array.isArray(verdict?.reasons) ? [...verdict.reasons] : [],
    disclaimer: verdict?.disclaimer || "",
  };
  if (!insider || insider.status === "not_checked") return next;
  const push = (text) => {
    if (text && !next.reasons.includes(text)) next.reasons.push(text);
  };
  const exemptPct = insider.exempt_wallets_supply_pct;
  if (typeof exemptPct === "number" && exemptPct >= EXEMPT_SUPPLY_ELEVATED) {
    push(
      `Wallets exempted from the Pons V2 snipe tax bought ${exemptPct}% of supply in the first minutes.`
    );
    if (next.rating === "LOW_RISK") next.rating = "ELEVATED_RISK";
    if (exemptPct >= EXEMPT_SUPPLY_HIGH) next.rating = "HIGH_RISK";
  }
  const clusterPct = insider.largest_cluster_supply_pct;
  if (typeof clusterPct === "number" && clusterPct >= CLUSTER_SUPPLY_ELEVATED) {
    push(`The largest linked early-buyer cluster holds ${clusterPct}% of supply.`);
    if (next.rating === "LOW_RISK") next.rating = "ELEVATED_RISK";
    if (clusterPct >= CLUSTER_SUPPLY_HIGH) next.rating = "HIGH_RISK";
  }
  const bundledPct = insider.bundled_supply_pct;
  if (typeof bundledPct === "number" && bundledPct >= CLUSTER_SUPPLY_ELEVATED) {
    push(`Same-transaction or same-block buys account for ${bundledPct}% of supply.`);
    if (next.rating === "LOW_RISK") next.rating = "ELEVATED_RISK";
  }
  if (insider.ring_link === "strong") {
    const link = insider.ring_evidence?.[0];
    push(
      link?.source
        ? `This launch is linked to wallets named in a public report: ${link.source}`
        : "This launch is linked to early-buyer wallets from a token that later resolved RUG."
    );
    if (next.rating === "LOW_RISK") next.rating = "ELEVATED_RISK";
    const other =
      (typeof exemptPct === "number" && exemptPct >= EXEMPT_SUPPLY_ELEVATED) ||
      (typeof clusterPct === "number" && clusterPct >= CLUSTER_SUPPLY_ELEVATED) ||
      (typeof bundledPct === "number" && bundledPct >= CLUSTER_SUPPLY_ELEVATED);
    if (other) next.rating = "HIGH_RISK";
  }
  next.reasons = next.reasons.slice(0, 16);
  return next;
}

export function insiderReasonCodes(insider) {
  const codes = [];
  if (!insider || insider.status === "not_checked") return codes;
  if (typeof insider.exempt_wallets_supply_pct === "number" && insider.exempt_wallets_supply_pct >= EXEMPT_SUPPLY_ELEVATED) {
    codes.push("exempt_wallets_bought_supply");
  }
  if (typeof insider.bundled_supply_pct === "number" && insider.bundled_supply_pct >= CLUSTER_SUPPLY_ELEVATED) {
    codes.push("bundled_supply");
  }
  if (
    typeof insider.largest_cluster_supply_pct === "number" &&
    insider.largest_cluster_supply_pct >= CLUSTER_SUPPLY_ELEVATED
  ) {
    codes.push("linked_cluster_concentration");
  }
  if (insider.ring_link === "strong") codes.push("linked_to_prior_rug_wallets");
  return codes;
}

export function insiderPublicFields(insider) {
  const row = insider || emptyInsider("Insider checks were not run.");
  return {
    snipe_tax_exempt_wallets: row.snipe_tax_exempt_wallets,
    exempt_wallets_supply_pct: row.exempt_wallets_supply_pct,
    bundled_supply_pct: row.bundled_supply_pct,
    linked_cluster_count: row.linked_cluster_count,
    largest_cluster_supply_pct: row.largest_cluster_supply_pct,
    fresh_wallet_early_buyers: row.fresh_wallet_early_buyers,
    ring_link: row.ring_link || "none",
    ring_evidence: Array.isArray(row.ring_evidence) ? row.ring_evidence : [],
    insider_status: row.status || "not_checked",
    insider_note: row.note || null,
  };
}

async function inspectPonsInsider(budget, chain, token, { deep, ringMemory = true }) {
  const launch = await readPonsLaunch(budget, token);
  if (!launch) return null;
  const latest = Number(BigInt(await budget.call("eth_blockNumber", [])));
  let launchBlock = null;
  if (launch.launchedAt) launchBlock = await findBlockByTimestamp(budget, launch.launchedAt, latest);
  if (launchBlock == null) {
    return emptyInsider("Pons V2 launch time was read, but the launch block could not be located.");
  }
  const tokenTopic = "0x" + token.slice(2).padStart(64, "0");
  let launchTx = null;
  try {
    const logs = await budget.call("eth_getLogs", [
      {
        address: launch.factory,
        fromBlock: "0x" + Math.max(1, launchBlock - 8).toString(16),
        toBlock: "0x" + (launchBlock + 8).toString(16),
        topics: [TOKEN_LAUNCHED, tokenTopic],
      },
    ]);
    launchTx = logs?.[0]?.transactionHash ? lower(logs[0].transactionHash) : null;
    if (logs?.[0]?.blockNumber) launchBlock = Number(BigInt(logs[0].blockNumber));
  } catch {
    launchTx = null;
  }
  const exemptLogs = await readLogs(budget, {
    address: launch.curve,
    fromBlock: launchBlock,
    toBlock: launchBlock + 2,
    topics: [SNIPE_TAX_EXEMPTED],
  });
  const exempt = [...new Set(exemptLogs.map((log) => topicAddress(log.topics?.[1])).filter(Boolean))];
  const endTs = (launch.launchedAt || 0) + EARLY_WINDOW_SECONDS;
  let endBlock = launchBlock + 40;
  try {
    const found = await findBlockByTimestamp(budget, endTs, latest);
    if (found != null) endBlock = Math.max(launchBlock, found);
  } catch {
    endBlock = launchBlock + 40;
  }
  endBlock = Math.min(endBlock, launchBlock + 1200);
  const buyLogs = await readLogs(budget, {
    address: launch.curve,
    fromBlock: launchBlock,
    toBlock: endBlock,
    topics: [CURVE_BUY],
  });
  const buys = buyLogs.map((log) => ({
    recipient: topicAddress(log.topics?.[2]),
    buyer: topicAddress(log.topics?.[1]),
    tokens: word(log.data, 1),
    block: Number(BigInt(log.blockNumber)),
    tx: lower(log.transactionHash),
    funder: null,
  }));
  const supply = launch.supply && launch.supply > 0n ? launch.supply : null;
  let exemptBought = 0n;
  const exemptSet = new Set(exempt);
  for (const buy of buys) {
    if (exemptSet.has(buy.recipient)) exemptBought += buy.tokens;
  }
  if (deep) {
    const wallets = [...new Set(buys.map((buy) => buy.recipient))].slice(0, MAX_FUNDING_WALLETS);
    for (const wallet of wallets) {
      const funded = await fundingForWallet(budget, chain, wallet, launchBlock);
      for (const buy of buys) {
        if (buy.recipient === wallet) buy.funder = funded.funder;
      }
    }
  }
  const clustered = clusterEarlyBuys(buys, { supply, deployer: launch.deployer });
  let fresh = null;
  let freshChecked = 0;
  for (const wallet of clustered.early_buyers.slice(0, 6)) {
    const nonce = await historicalNonce(budget, wallet, launchBlock);
    if (nonce == null) continue;
    freshChecked += 1;
    if (nonce <= 2) fresh = (fresh || 0) + 1;
  }
  if (freshChecked === 0) fresh = null;
  const opening = buys.find((buy) => buy.block > launchBlock) || buys[0] || null;
  const ring = ringMemory
    ? ringLinkForLaunch({
        chain,
        creator: launch.deployer,
        exemptWallets: exempt,
        earlyBuyers: clustered.early_buyers,
        funders: buys.map((buy) => buy.funder).filter(Boolean),
      })
    : { ring_link: "none", evidence: [] };
  return {
    status: "checked",
    snipe_tax_exempt_wallets: exempt.length,
    exempt_wallets_supply_pct: pct(exemptBought, supply),
    bundled_supply_pct: clustered.bundled_supply_pct,
    linked_cluster_count: clustered.linked_cluster_count,
    largest_cluster_supply_pct: clustered.largest_cluster_supply_pct,
    fresh_wallet_early_buyers: fresh,
    ring_link: ring.ring_link,
    ring_evidence: ring.evidence,
    exempt_wallets: exempt,
    launch_tx: launchTx,
    launch_tx_url: explorerTx(chain, launchTx),
    opening_buy_tx: opening?.tx || null,
    opening_buy_tx_url: explorerTx(chain, opening?.tx),
    curve: launch.curve,
    deployer: launch.deployer,
    launch_block: launchBlock,
    rpc_calls: budget.calls,
    note:
      fresh == null
        ? "Snipe-tax exemptions and early curve buys were read from the verified Pons V2 curve. Fresh-wallet nonce at launch was not available from the public RPC."
        : "Snipe-tax exemptions and early curve buys were read from the verified Pons V2 curve.",
  };
}

async function inspectTransferInsider(budget, chain, token, { creationBlock, createdAt, deployer, deep, ringMemory = true }) {
  if (!creationBlock && !createdAt) {
    return emptyInsider("Launch block was not available, so early buys were not checked.");
  }
  const latest = Number(BigInt(await budget.call("eth_blockNumber", [])));
  let launchBlock = creationBlock;
  if (!launchBlock && createdAt) launchBlock = await findBlockByTimestamp(budget, createdAt, latest);
  if (!launchBlock) return emptyInsider("Launch block was not available, so early buys were not checked.");
  const span = chain === "base" ? 60 : 900;
  const logs = await readLogs(budget, {
    address: token,
    fromBlock: launchBlock,
    toBlock: Math.min(latest, launchBlock + span),
    topics: [TRANSFER_TOPIC],
  });
  let supply = null;
  try {
    const raw = await budget.call("eth_call", [{ to: token, data: "0x18160ddd" }, "latest"]);
    supply = word(raw, 0);
  } catch {
    supply = null;
  }
  const buys = [];
  for (const log of logs) {
    const from = topicAddress(log.topics?.[1]);
    const to = topicAddress(log.topics?.[2]);
    if (!to || to === ZERO_ADDRESS) continue;
    if (from === token) continue;
    buys.push({
      recipient: to,
      buyer: from,
      tokens: word(log.data, 0),
      block: Number(BigInt(log.blockNumber)),
      tx: lower(log.transactionHash),
      funder: from === lower(deployer) ? lower(deployer) : null,
    });
  }
  if (deep) {
    const wallets = [...new Set(buys.map((buy) => buy.recipient))].slice(0, MAX_FUNDING_WALLETS);
    for (const wallet of wallets) {
      const funded = await fundingForWallet(budget, chain, wallet, launchBlock);
      for (const buy of buys) {
        if (buy.recipient === wallet && funded.funder) buy.funder = funded.funder;
      }
    }
  }
  const clustered = clusterEarlyBuys(buys, { supply, deployer: lower(deployer) });
  const ring = ringMemory
    ? ringLinkForLaunch({
        chain,
        creator: lower(deployer),
        exemptWallets: [],
        earlyBuyers: clustered.early_buyers,
        funders: buys.map((buy) => buy.funder).filter(Boolean),
      })
    : { ring_link: "none", evidence: [] };
  return {
    status: buys.length ? "checked" : "partial",
    snipe_tax_exempt_wallets: null,
    exempt_wallets_supply_pct: null,
    bundled_supply_pct: clustered.bundled_supply_pct,
    linked_cluster_count: clustered.linked_cluster_count,
    largest_cluster_supply_pct: clustered.largest_cluster_supply_pct,
    fresh_wallet_early_buyers: null,
    ring_link: ring.ring_link,
    ring_evidence: ring.evidence,
    exempt_wallets: [],
    launch_tx: null,
    opening_buy_tx: buys[0]?.tx || null,
    opening_buy_tx_url: explorerTx(chain, buys[0]?.tx),
    rpc_calls: budget.calls,
    note: buys.length
      ? "Early token transfers were read for the first blocks after launch. Pons snipe-tax exemptions apply only to Pons V2 launches."
      : "No early token transfers were found in the launch window.",
  };
}

export async function inspectInsider({
  chain,
  address,
  deployer = null,
  creationBlock = null,
  createdAt = null,
  paid = false,
  ringMemory = true,
  rpcCall,
  timeoutMs = 4500,
} = {}) {
  const chainKey = String(chain || "").toLowerCase();
  const token = lower(address);
  if (!INSIDER_CHAINS.includes(chainKey) || !/^0x[a-f0-9]{40}$/.test(token)) {
    return emptyInsider("Insider checks run on Base, Robinhood Chain, and Ink.");
  }
  const deep = chainKey === "robinhood" || paid === true;
  usage.checks += 1;
  if (deep) usage.deep_checks += 1;
  else usage.shallow_checks += 1;
  const budget = new Budget(chainKey, rpcCall || ((method, params) => defaultRpc(chainKey, method, params)), Date.now() + timeoutMs);
  try {
    let result = null;
    if (chainKey === "robinhood") {
      result = await inspectPonsInsider(budget, chainKey, token, { deep, ringMemory });
    }
    if (!result) {
      result = await inspectTransferInsider(budget, chainKey, token, {
        creationBlock,
        createdAt,
        deployer,
        deep,
        ringMemory,
      });
    }
    result.rpc_calls = budget.calls;
    usage.last_calls_per_check = budget.calls;
    usage.measured_at = new Date().toISOString();
    return result;
  } catch (err) {
    if (err?.code === "INSIDER_RPC_LIMIT") throw err;
    usage.last_calls_per_check = budget.calls;
    usage.measured_at = new Date().toISOString();
    return {
      ...emptyInsider(`Insider checks were not checked: ${String(err?.message || err)}.`),
      rpc_calls: budget.calls,
    };
  }
}
