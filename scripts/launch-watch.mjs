#!/usr/bin/env node
// Daily Launch Watch: self-sample recent Base, Robinhood Chain, and Ink tokens.
// Runs /pre-trade checks locally. Never pays, never counts as a sale.

import { pathToFileURL } from "node:url";
import {
  buildVerdictRecord,
  committedVerdictsPath,
  mergeVerdicts,
  parseJsonl,
  readTextFile,
  sanitizeVerdictRecord,
  serializeJsonl,
  writeFileAtomic,
} from "../metrics.mjs";
import { EVM_CHAINS, evmRpc } from "../onchain.mjs";

const PAIR_CREATED_TOPIC = "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9";
const POOL_CREATED_TOPIC = "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118";
const V4_INITIALIZE_TOPIC = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
import { preTradeCheck } from "../pretrade.mjs";
import { runUpdateMetrics } from "./update-metrics.mjs";
import { shouldBackoff, snapshotRpcUsage, writeUsageSnapshot } from "../rpc-usage.mjs";

export const LAUNCH_WATCH_CHAINS = ["base", "robinhood", "ink"];
export const LAUNCH_WATCH_BLOCKS = {
  base: 20000,
  robinhood: 40000,
  ink: 40000,
};
export const MAX_SAMPLES_PER_CHAIN = 100;
export const SAMPLE_TARGET_PER_CHAIN = 100;
export const DAILY_SAMPLE_CAP = {
  robinhood: 50,
  base: 15,
  ink: 10,
};

function quoteAddresses(chain) {
  const cfg = EVM_CHAINS[chain];
  return new Set([cfg?.wrapped, cfg?.usdc].filter(Boolean).map((value) => String(value).toLowerCase()));
}

export function pickLaunchTokens(chain, pools, { limit = MAX_SAMPLES_PER_CHAIN } = {}) {
  const skip = quoteAddresses(chain);
  const seen = new Set();
  const picked = [];
  for (const pool of pools || []) {
    for (const address of [pool.token0, pool.token1, pool.baseToken?.address]) {
      const token = String(address || "").toLowerCase();
      if (!/^0x[a-f0-9]{40}$/.test(token) || token === ZERO_ADDRESS || skip.has(token) || seen.has(token)) continue;
      seen.add(token);
      picked.push({
        chain,
        address: token,
        name: pool.baseToken?.address?.toLowerCase() === token ? pool.baseToken?.name || null : null,
        symbol: pool.baseToken?.address?.toLowerCase() === token ? pool.baseToken?.symbol || null : null,
        dex: pool.dexId || null,
      });
      if (picked.length >= limit) return picked;
    }
  }
  return picked;
}

function alreadySampled(records, chain, address) {
  return (records || []).some(
    (row) =>
      row.source === "self_sampled" &&
      row.chain === chain &&
      row.address === address &&
      row.verdict !== "INSUFFICIENT_DATA"
  );
}

function uniqueSelfSampled(records, chain) {
  return new Set(
    (records || [])
      .filter((row) => row.source === "self_sampled" && row.chain === chain && row.verdict !== "INSUFFICIENT_DATA")
      .map((row) => row.address)
  ).size;
}

function sampledToday(records, chain, now) {
  const day = now.toISOString().slice(0, 10);
  return (records || []).filter(
    (row) =>
      row.source === "self_sampled" &&
      row.cohort !== "established" &&
      row.chain === chain &&
      String(row.timestamp || "").startsWith(day)
  ).length;
}

export function dailyCap(chain, { backoff = false } = {}) {
  const cap = DAILY_SAMPLE_CAP[chain] ?? 10;
  return backoff ? Math.max(1, Math.floor(cap / 2)) : cap;
}

function topicAddress(topic) {
  const hex = String(topic || "").replace(/^0x/, "").toLowerCase();
  if (hex.length < 40) return null;
  return `0x${hex.slice(-40)}`;
}

async function latestBlock(chain) {
  const hex = await evmRpc(chain, "eth_blockNumber", [], { ttlMs: 1, timeoutMs: 8000 });
  return Number(BigInt(hex));
}

async function getLogsChunked(chain, filter, fromBlock, toBlock, chunkSize) {
  const logs = [];
  let lastError = null;
  for (let start = fromBlock; start <= toBlock; start += chunkSize) {
    const end = Math.min(toBlock, start + chunkSize - 1);
    try {
      const part = await evmRpc(
        chain,
        "eth_getLogs",
        [
          {
            ...filter,
            fromBlock: `0x${start.toString(16)}`,
            toBlock: `0x${end.toString(16)}`,
          },
        ],
        { ttlMs: 1, timeoutMs: 8000 }
      );
      if (Array.isArray(part)) logs.push(...part);
    } catch (err) {
      lastError = err;
      if (chunkSize > 99) {
        try {
          const retry = await getLogsChunked(chain, filter, start, end, 99);
          logs.push(...retry);
          lastError = null;
        } catch (retryErr) {
          lastError = retryErr;
        }
      }
    }
  }
  if (!logs.length && lastError) throw lastError;
  return logs;
}

export async function scanLaunchPools(chain, { blocks } = {}) {
  const cfg = EVM_CHAINS[chain];
  if (!cfg) return { pools: [] };
  const window = blocks ?? LAUNCH_WATCH_BLOCKS[chain] ?? 1800;
  const latest = await latestBlock(chain);
  const fromBlock = Math.max(0, latest - window);
  const chunk = chain === "base" ? 99 : 2000;
  const pools = [];

  for (const factory of cfg.factories || []) {
    const topic = factory.kind === "v3" ? POOL_CREATED_TOPIC : PAIR_CREATED_TOPIC;
    try {
      const logs = await getLogsChunked(chain, { address: factory.address, topics: [topic] }, fromBlock, latest, chunk);
      for (const log of logs) {
        pools.push({
          chainId: chain,
          dexId: factory.dex,
          token0: topicAddress(log.topics?.[1]),
          token1: topicAddress(log.topics?.[2]),
          blockNumber: Number(BigInt(log.blockNumber || "0x0")),
        });
      }
    } catch {
      // keep scanning other venues
    }
  }

  if (cfg.v4?.poolManager) {
    try {
      const logs = await getLogsChunked(
        chain,
        { address: cfg.v4.poolManager, topics: [V4_INITIALIZE_TOPIC] },
        fromBlock,
        latest,
        chunk
      );
      for (const log of logs) {
        pools.push({
          chainId: chain,
          dexId: "uniswap-v4",
          token0: topicAddress(log.topics?.[2]),
          token1: topicAddress(log.topics?.[3]),
          blockNumber: Number(BigInt(log.blockNumber || "0x0")),
        });
      }
    } catch {
      // v4 logs are optional if the public RPC rejects the query
    }
  }

  pools.sort((a, b) => b.blockNumber - a.blockNumber);
  return { latestBlock: latest, fromBlock, pools };
}

export async function sampleChain(chain, { scanFn = scanLaunchPools, checkFn = preTradeCheck, blocks } = {}) {
  const window = blocks ?? LAUNCH_WATCH_BLOCKS[chain] ?? 1800;
  const scanned = await scanFn(chain, { blocks: window });
  return {
    chain,
    pools: scanned?.pools || [],
    tokens: pickLaunchTokens(chain, scanned?.pools || []),
  };
}

export async function runLaunchWatch({
  now = new Date(),
  chains = LAUNCH_WATCH_CHAINS,
  verdictsPath = committedVerdictsPath(),
  scanFn = scanLaunchPools,
  checkFn = preTradeCheck,
  resolveOutcomes = true,
  updateMetrics = runUpdateMetrics,
} = {}) {
  const existing = parseJsonl(readTextFile(verdictsPath)).map((row) => sanitizeVerdictRecord(row));
  const sampled = [];
  const scans = [];
  const backoff = shouldBackoff();

  for (const chain of chains) {
    let scan;
    try {
      scan = await sampleChain(chain, { scanFn, checkFn });
    } catch (err) {
      scans.push({ chain, error: String(err?.message || err), tokens: [] });
      continue;
    }
    scans.push({ chain, poolCount: scan.pools.length, tokens: scan.tokens.map((row) => row.address) });
    for (const token of scan.tokens) {
      if (sampledToday([...existing, ...sampled], chain, now) >= dailyCap(chain, { backoff })) break;
      if (alreadySampled([...existing, ...sampled], chain, token.address)) continue;
      const result = await checkFn({ chain, address: token.address }, { budgetMs: 12_000 });
      const body = result?.body || {};
      const record = buildVerdictRecord(
        {
          ...body,
          chain,
          address: token.address,
          name: body?.safety?.name || token.name,
          symbol: body?.safety?.symbol || token.symbol,
          source: "self_sampled",
        },
        { source: "self_sampled", cohort: "launch", timestamp: now.toISOString() }
      );
      sampled.push(record);
    }
  }

  const merged = mergeVerdicts(existing, sampled);
  writeFileAtomic(verdictsPath, serializeJsonl(merged));

  let metricsResult = null;
  if (resolveOutcomes) {
    metricsResult = await updateMetrics({
      now,
      verdictsPath,
    });
  }

  const usage = snapshotRpcUsage();
  writeUsageSnapshot({
    calls: usage.process_calls_today,
    cu: usage.process_cu_today,
    estimated_cu_month: usage.estimated_cu_month,
    backoff: usage.backoff,
    daily_caps: DAILY_SAMPLE_CAP,
  });

  return {
    sampled: sampled.length,
    backoff,
    records: metricsResult?.records || merged,
    metrics: metricsResult?.metrics || null,
    scans,
    checks: metricsResult?.checks || 0,
  };
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runLaunchWatch()
    .then((result) => {
      console.log(
        JSON.stringify(
          {
            sampled: result.sampled,
            outcome_checks: result.checks,
            total_verdicts: result.metrics?.total_verdicts ?? result.records.length,
            scans: result.scans,
          },
          null,
          2
        )
      );
    })
    .catch((err) => {
      console.error(String(err?.message || err));
      process.exitCode = 1;
    });
}
