// Read-only token deployer history from public JSON-RPC.
// Binary-searches eth_getCode to find the creation block, then reads the
// creation transaction. Never guesses when a free RPC cannot serve history.

import { CACHE_TTLS, cachedCompute, peekCache, setCache } from "./cache.mjs";
import { EVM_CHAINS, isEvmAddress } from "./onchain.mjs";
import { createChainRpc } from "./trade-sim.mjs";

export const DEFAULT_DEPLOYER_TIMEOUT_MS = 4500;
const MAX_RPC_CALLS = 48;
const MAX_BLOCK_TX_SCAN = 40;
const LOG_WINDOW_BLOCKS = 1200;
const MAX_PRIOR_CANDIDATES = 8;
const DRAINED_MIN_AGE_BLOCKS = 50;

const PAIR_CREATED_TOPIC = "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9";
const POOL_CREATED_TOPIC = "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118";
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ZERO_TOPIC = "0x" + "0".repeat(64);
const GET_RESERVES = "0x0902f1ac";
const LIQUIDITY = "0x1a686502";

const FREE_RPC_HISTORY_NOTE =
  "Free public RPCs restrict full historical address indexing, so prior token deployments by this deployer cannot be enumerated completely.";

export function insufficientDeployer(note) {
  return {
    status: "insufficient_data",
    address: null,
    creation_block: null,
    creation_tx: null,
    created_at: null,
    token_age_seconds: null,
    deployer_tx_count: null,
    prior_tokens_found: "insufficient_data",
    prior_rugs_found: "insufficient_data",
    prior_rug_signals: [],
    note: String(note || "Deployer history could not be read from public JSON-RPC."),
  };
}

function lower(value) {
  return String(value || "").toLowerCase();
}

function hexBlock(n) {
  return "0x" + Math.max(0, Number(n) || 0).toString(16);
}

function hexToNumber(value) {
  try {
    if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
    const text = String(value ?? "0x0");
    if (!text || text === "0x") return 0;
    const n = Number(BigInt(text));
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function hasBytecode(code) {
  const text = String(code || "").toLowerCase();
  return text.startsWith("0x") && text !== "0x" && text !== "0x0" && text.length > 4;
}

function decodeAddress(data, index = 0) {
  const hex = String(data || "0x").replace(/^0x/, "");
  const slice = hex.slice(index * 64, index * 64 + 64);
  if (slice.length < 64) return null;
  return ("0x" + slice.slice(24, 64)).toLowerCase();
}

function topicAddress(topic) {
  return decodeAddress(topic || "0x", 0);
}

function errorText(err) {
  return String(err?.message || err || "").toLowerCase();
}

export function isFreeRpcLimitError(err) {
  const text = errorText(err);
  return (
    text.includes("missing trie") ||
    text.includes("historical") ||
    text.includes("pruned") ||
    text.includes("archive") ||
    text.includes("not available") ||
    text.includes("header not found") ||
    text.includes("old data") ||
    text.includes("state is not available") ||
    text.includes("429") ||
    text.includes("rate limit") ||
    text.includes("too many requests") ||
    text.includes("throttl") ||
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("limit exceeded") ||
    text.includes("query returned more than") ||
    text.includes("block range") ||
    text.includes("cannot query") ||
    text.includes("exceeded") ||
    text.includes("budget")
  );
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function createBudget(rpcCall, { timeoutMs, maxCalls = MAX_RPC_CALLS } = {}) {
  const deadline = Date.now() + Math.max(250, Number(timeoutMs) || DEFAULT_DEPLOYER_TIMEOUT_MS);
  let calls = 0;
  return {
    remainingMs() {
      return Math.max(0, deadline - Date.now());
    },
    async call(method, params) {
      if (calls >= maxCalls) {
        const err = new Error("Deployer RPC call budget exceeded");
        err.code = "BUDGET";
        throw err;
      }
      if (Date.now() >= deadline) {
        const err = new Error("Deployer history timed out");
        err.code = "BUDGET";
        throw err;
      }
      calls += 1;
      return rpcCall(method, params);
    },
  };
}

async function readCode(budget, address, blockTag) {
  return budget.call("eth_getCode", [address, blockTag]);
}

async function findCreationBlock(budget, address, latest) {
  let latestCode;
  try {
    latestCode = await readCode(budget, address, "latest");
  } catch (err) {
    throw Object.assign(new Error(`eth_getCode at latest failed: ${errorText(err)}`), { cause: err, limit: true });
  }
  if (!hasBytecode(latestCode)) {
    const err = new Error("No contract bytecode at this address on the latest block.");
    err.code = "NO_CODE";
    throw err;
  }

  try {
    await readCode(budget, address, "0x0");
  } catch (err) {
    const wrapped = new Error(
      "Public RPC rejected historical eth_getCode, which free non-archive endpoints often prune."
    );
    wrapped.cause = err;
    wrapped.limit = true;
    throw wrapped;
  }

  if (hasBytecode(await readCode(budget, address, "0x0"))) return 0;

  let lo = 0;
  let hi = latest;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    let code;
    try {
      code = await readCode(budget, address, hexBlock(mid));
    } catch (err) {
      const wrapped = new Error(
        "Public RPC rejected historical eth_getCode during creation-block search, which free non-archive endpoints often prune."
      );
      wrapped.cause = err;
      wrapped.limit = true;
      throw wrapped;
    }
    if (hasBytecode(code)) hi = mid;
    else lo = mid;
  }

  const createdCode = await readCode(budget, address, hexBlock(hi));
  const previousCode = hi > 0 ? await readCode(budget, address, hexBlock(hi - 1)) : "0x";
  if (!hasBytecode(createdCode) || hasBytecode(previousCode)) {
    const err = new Error("Creation block could not be verified with historical eth_getCode.");
    err.limit = true;
    throw err;
  }
  return hi;
}

function receiptMatchesToken(receipt, address) {
  return lower(receipt?.contractAddress) === lower(address);
}

async function findCreationTx(budget, address, creationBlock) {
  let block;
  try {
    block = await budget.call("eth_getBlockByNumber", [hexBlock(creationBlock), true]);
  } catch (err) {
    const wrapped = new Error("Public RPC could not return the creation block.");
    wrapped.cause = err;
    wrapped.limit = true;
    throw wrapped;
  }
  if (!block || !Array.isArray(block.transactions)) {
    const err = new Error("Creation block payload was empty.");
    err.limit = true;
    throw err;
  }

  const txs = block.transactions.filter((tx) => tx && typeof tx === "object");
  const directCreates = txs.filter((tx) => tx.to == null || tx.to === "" || tx.to === "0x");
  for (const tx of directCreates.slice(0, MAX_BLOCK_TX_SCAN)) {
    try {
      const receipt = await budget.call("eth_getTransactionReceipt", [tx.hash]);
      if (receiptMatchesToken(receipt, address) && tx.from) {
        return {
          deployer: lower(tx.from),
          creation_tx: lower(tx.hash),
          via: "create",
          created_at: block.timestamp == null ? null : hexToNumber(block.timestamp),
        };
      }
    } catch {
      // continue scanning remaining creation candidates
    }
  }

  for (const tx of txs.slice(0, MAX_BLOCK_TX_SCAN)) {
    if (!tx.hash) continue;
    try {
      const receipt = await budget.call("eth_getTransactionReceipt", [tx.hash]);
      if (receiptMatchesToken(receipt, address) && tx.from) {
        return {
          deployer: lower(tx.from),
          creation_tx: lower(tx.hash),
          via: "receipt",
          created_at: block.timestamp == null ? null : hexToNumber(block.timestamp),
        };
      }
    } catch {
      // factory receipts may omit contractAddress
    }
  }

  try {
    const logs = await budget.call("eth_getLogs", [
      {
        address,
        fromBlock: hexBlock(creationBlock),
        toBlock: hexBlock(creationBlock),
      },
    ]);
    const first = Array.isArray(logs) ? logs.find((log) => log?.transactionHash) : null;
    if (first?.transactionHash) {
      const tx = await budget.call("eth_getTransactionByHash", [first.transactionHash]);
      if (tx?.from) {
        return {
          deployer: lower(tx.from),
          creation_tx: lower(tx.hash || first.transactionHash),
          via: "factory",
          created_at: block.timestamp == null ? null : hexToNumber(block.timestamp),
        };
      }
    }
  } catch {
    // fall through to Transfer mint logs
  }

  try {
    const mintLogs = await budget.call("eth_getLogs", [
      {
        address,
        fromBlock: hexBlock(creationBlock),
        toBlock: hexBlock(creationBlock),
        topics: [TRANSFER_TOPIC, ZERO_TOPIC],
      },
    ]);
    const first = Array.isArray(mintLogs) ? mintLogs.find((log) => log?.transactionHash) : null;
    if (first?.transactionHash) {
      const tx = await budget.call("eth_getTransactionByHash", [first.transactionHash]);
      if (tx?.from) {
        return {
          deployer: lower(tx.from),
          creation_tx: lower(tx.hash || first.transactionHash),
          via: "factory",
          created_at: block.timestamp == null ? null : hexToNumber(block.timestamp),
        };
      }
    }
  } catch {
    // no mint log available
  }

  const err = new Error("Creation transaction was not found in the creation block.");
  err.limit = true;
  throw err;
}

function decodePairFromLog(log, kind) {
  const token0 = topicAddress(log?.topics?.[1]);
  const token1 = topicAddress(log?.topics?.[2]);
  const pairAddress = kind === "v3" ? decodeAddress(log?.data, 1) : decodeAddress(log?.data, 0);
  return { token0, token1, pairAddress, blockNumber: hexToNumber(log?.blockNumber) };
}

async function readDrainedSignal(budget, pairAddress, kind, pairBlock, latest) {
  if (!pairAddress) return null;
  if (pairBlock != null && latest - pairBlock < DRAINED_MIN_AGE_BLOCKS) return null;
  try {
    if (kind === "v3") {
      const raw = await budget.call("eth_call", [{ to: pairAddress, data: LIQUIDITY }, "latest"]);
      const liq = BigInt(raw && raw !== "0x" ? raw : "0x0");
      if (liq === 0n) return `Prior pair ${pairAddress} has zero in-range liquidity on the latest block.`;
      return null;
    }
    const raw = await budget.call("eth_call", [{ to: pairAddress, data: GET_RESERVES }, "latest"]);
    const hex = String(raw || "0x").replace(/^0x/, "");
    if (hex.length < 128) return null;
    const reserve0 = BigInt("0x" + hex.slice(0, 64));
    const reserve1 = BigInt("0x" + hex.slice(64, 128));
    if (reserve0 === 0n && reserve1 === 0n) {
      return `Prior pair ${pairAddress} has zero token reserves on the latest block.`;
    }
    return null;
  } catch {
    return null;
  }
}

async function scanPriorDeployments(budget, { chain, token, deployer, latest, creationBlock }) {
  const cfg = EVM_CHAINS[chain];
  const found = [];
  const signals = [];
  let logsReadable = false;
  const fromBlock = Math.max(0, latest - LOG_WINDOW_BLOCKS);

  for (const factory of cfg?.factories || []) {
    const topic = factory.kind === "v3" ? POOL_CREATED_TOPIC : PAIR_CREATED_TOPIC;
    let logs;
    try {
      logs = await budget.call("eth_getLogs", [
        {
          address: factory.address,
          fromBlock: hexBlock(fromBlock),
          toBlock: hexBlock(latest),
          topics: [topic],
        },
      ]);
      logsReadable = true;
    } catch {
      continue;
    }
    for (const log of Array.isArray(logs) ? logs : []) {
      if (found.length >= MAX_PRIOR_CANDIDATES) break;
      const decoded = decodePairFromLog(log, factory.kind);
      if (decoded.token0 === token || decoded.token1 === token) continue;
      if (!log.transactionHash) continue;
      let tx;
      try {
        tx = await budget.call("eth_getTransactionByHash", [log.transactionHash]);
      } catch {
        continue;
      }
      if (lower(tx?.from) !== deployer) continue;
      const priorToken = [decoded.token0, decoded.token1].find(
        (addr) => addr && addr !== lower(cfg.wrapped) && addr !== lower(cfg.usdc) && addr !== token
      );
      if (!priorToken) continue;
      if (found.some((row) => row.token === priorToken)) continue;
      found.push({
        token: priorToken,
        pairAddress: decoded.pairAddress,
        kind: factory.kind,
        blockNumber: decoded.blockNumber,
      });
    }
  }

  for (const row of found) {
    const signal = await readDrainedSignal(budget, row.pairAddress, row.kind, row.blockNumber, latest);
    if (signal) signals.push(`${signal} Token ${row.token} was created by the same deployer ${deployer}.`);
  }

  return { found, signals, logsReadable };
}

async function inspectDeployerHistoryInner({ chain, address, rpcCall, timeoutMs }) {
  const chainKey = String(chain || "").trim().toLowerCase();
  if (chainKey === "solana" || chainKey === "sol") {
    return insufficientDeployer(
      "Deployer history is implemented for EVM contract-creation transactions only. Solana mint history is not available from this free JSON-RPC path."
    );
  }
  if (!EVM_CHAINS[chainKey]) {
    return insufficientDeployer(`Unknown chain ${chainKey || "(empty)"}.`);
  }
  const token = lower(address);
  if (!isEvmAddress(token)) {
    return insufficientDeployer("address must be a 0x token address.");
  }

  const rpc = typeof rpcCall === "function" ? rpcCall : createChainRpc(chainKey, { timeoutMs: Math.min(3500, timeoutMs) });
  const budget = createBudget(rpc, { timeoutMs });

  let latest;
  try {
    latest = hexToNumber(await budget.call("eth_blockNumber", []));
  } catch (err) {
    return insufficientDeployer(
      `Public RPC could not read the latest block (${String(err?.message || err)}). Free RPC limits prevent deployer lookup.`
    );
  }
  if (latest == null) {
    return insufficientDeployer("Public RPC returned an unreadable latest block number.");
  }

  let creationBlock;
  try {
    creationBlock = await findCreationBlock(budget, token, latest);
  } catch (err) {
    if (err?.code === "NO_CODE") {
      return insufficientDeployer(err.message);
    }
    return insufficientDeployer(
      `${String(err?.message || err)} Deployer lookup stopped instead of guessing a creator.`
    );
  }

  let created;
  try {
    created = await findCreationTx(budget, token, creationBlock);
  } catch (err) {
    return insufficientDeployer(
      `${String(err?.message || err)} Free public RPCs may omit traces or prune the creation block.`
    );
  }

  let deployerTxCount = null;
  try {
    deployerTxCount = hexToNumber(await budget.call("eth_getTransactionCount", [created.deployer, "latest"]));
  } catch {
    deployerTxCount = null;
  }

  if (deployerTxCount === 1) {
    return {
      status: "ok",
      address: created.deployer,
      creation_block: creationBlock,
      creation_tx: created.creation_tx,
      created_at: created.created_at ?? null,
      deployer_tx_count: 1,
      prior_tokens_found: 0,
      prior_rugs_found: 0,
      prior_rug_signals: [],
      note: "Deployer nonce is 1, so this creation transaction is the deployer's only sent transaction.",
    };
  }

  let prior;
  try {
    prior = await scanPriorDeployments(budget, {
      chain: chainKey,
      token,
      deployer: created.deployer,
      latest,
      creationBlock,
    });
  } catch (err) {
    return {
      status: "partial",
      address: created.deployer,
      creation_block: creationBlock,
      creation_tx: created.creation_tx,
      created_at: created.created_at ?? null,
      deployer_tx_count: deployerTxCount,
      prior_tokens_found: "insufficient_data",
      prior_rugs_found: "insufficient_data",
      prior_rug_signals: [],
      note: `${FREE_RPC_HISTORY_NOTE} Prior-token scan stopped: ${String(err?.message || err)}.`,
    };
  }

  if (prior.found.length > 0) {
    return {
      status: "partial",
      address: created.deployer,
      creation_block: creationBlock,
      creation_tx: created.creation_tx,
      created_at: created.created_at ?? null,
      deployer_tx_count: deployerTxCount,
      prior_tokens_found: prior.found.length,
      prior_rugs_found: prior.signals.length,
      prior_rug_signals: prior.signals,
      note: `Found ${prior.found.length} other token(s) by the same deployer in a bounded public-RPC log window of ${LOG_WINDOW_BLOCKS} blocks. ${FREE_RPC_HISTORY_NOTE}`,
    };
  }

  return {
    status: "partial",
    address: created.deployer,
    creation_block: creationBlock,
    creation_tx: created.creation_tx,
    created_at: created.created_at ?? null,
    deployer_tx_count: deployerTxCount,
    prior_tokens_found: "insufficient_data",
    prior_rugs_found: "insufficient_data",
    prior_rug_signals: [],
    note: prior.logsReadable
      ? `No other deployer tokens were verified in the recent ${LOG_WINDOW_BLOCKS}-block public-RPC window. ${FREE_RPC_HISTORY_NOTE}`
      : `Factory logs could not be read in the recent public-RPC window. ${FREE_RPC_HISTORY_NOTE}`,
  };
}

function withTokenAge(result) {
  const createdAt = Number.isFinite(result?.created_at) && result.created_at > 0 ? result.created_at : null;
  return {
    ...result,
    created_at: createdAt,
    token_age_seconds: createdAt == null ? null : Math.max(0, Math.floor(Date.now() / 1000) - createdAt),
  };
}

export async function inspectDeployerHistory({
  chain,
  address,
  rpcCall,
  timeoutMs = DEFAULT_DEPLOYER_TIMEOUT_MS,
} = {}) {
  const budget = Math.max(400, Number(timeoutMs) || DEFAULT_DEPLOYER_TIMEOUT_MS);
  const run = async () => {
    try {
      return withTokenAge(
        await withTimeout(
          inspectDeployerHistoryInner({ chain, address, rpcCall, timeoutMs: budget }),
          budget,
          "deployer history"
        )
      );
    } catch (err) {
      return withTokenAge(
        insufficientDeployer(
          `Deployer history was not checked: ${String(err?.message || err || "unavailable")}. Free public RPC limits can prevent historical eth_getCode and log queries.`
        )
      );
    }
  };
  if (typeof rpcCall === "function") return run();
  const chainKey = String(chain || "").toLowerCase();
  const token = String(address || "").toLowerCase();
  const key = `deployer:${chainKey}:${token}`;
  const cached = peekCache(key);
  if (cached && Date.now() - cached.at < CACHE_TTLS.deployer) return cached.data;
  const result = await run();
  if (result?.status !== "insufficient_data") setCache(key, result);
  return result;
}
