#!/usr/bin/env node
// Self-sample established tokens aged 3 to 30 days on Base, Robinhood Chain, and Ink.
// Uses public JSON-RPC only. Never pays, never counts as a sale.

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
import { EVM_CHAINS, evmRpc, findTokenPoolDiscovery } from "../onchain.mjs";
import { inspectDeployerHistory } from "../deployer.mjs";
import { preTradeCheck } from "../pretrade.mjs";
import { pickLaunchTokens, scanLaunchPools } from "./launch-watch.mjs";
import { runUpdateMetrics } from "./update-metrics.mjs";

export const ESTABLISHED_CHAINS = ["base", "robinhood", "ink"];
export const ESTABLISHED_MIN_AGE_SECONDS = 3 * 24 * 60 * 60;
export const ESTABLISHED_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const ESTABLISHED_TARGET_AGE_DAYS = [7, 14, 21];
export const MAX_ESTABLISHED_PER_CHAIN = 8;
export const MIN_LIQUIDITY_USD = 1000;

async function blockTimestampMs(chain, blockNumber) {
  const block = await evmRpc(chain, "eth_getBlockByNumber", [`0x${blockNumber.toString(16)}`, false], {
    ttlMs: 1,
    timeoutMs: 8000,
  });
  const ts = Number(BigInt(block?.timestamp || "0x0"));
  return ts > 0 ? ts * 1000 : null;
}

export async function estimateBlockAt(chain, targetMs, { latestFn, timestampFn } = {}) {
  const latest = latestFn ? await latestFn(chain) : Number(BigInt(await evmRpc(chain, "eth_blockNumber", [], { ttlMs: 1, timeoutMs: 8000 })));
  const readTs = timestampFn || ((block) => blockTimestampMs(chain, block));
  const latestTs = await readTs(latest);
  const earlier = Math.max(0, latest - 2000);
  const earlierTs = await readTs(earlier);
  if (!latestTs || !earlierTs || latest === earlier || latestTs <= earlierTs) return null;
  const msPerBlock = (latestTs - earlierTs) / (latest - earlier);
  if (!(msPerBlock > 0)) return null;
  const block = Math.round(latest - (latestTs - targetMs) / msPerBlock);
  return Math.max(0, Math.min(latest, block));
}

async function scanAroundBlock(chain, centerBlock, span) {
  const fromBlock = Math.max(0, centerBlock - span);
  const toBlock = centerBlock + span;
  const scanned = await scanLaunchPools(chain, { blocks: 1 });
  // scanLaunchPools always scans back from the tip. Reuse its log reader by scanning a tip window
  // only when the target is recent; otherwise read the historical window directly.
  if (scanned?.latestBlock && toBlock >= scanned.latestBlock - 2) {
    return scanLaunchPools(chain, { blocks: Math.max(1, scanned.latestBlock - fromBlock) });
  }
  const cfg = EVM_CHAINS[chain];
  const pools = [];
  const chunk = chain === "base" ? 99 : 400;
  for (const factory of cfg.factories || []) {
    const topic =
      factory.kind === "v3"
        ? "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118"
        : "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9";
    for (let start = fromBlock; start <= toBlock; start += chunk) {
      const end = Math.min(toBlock, start + chunk - 1);
      try {
        const logs = await evmRpc(
          chain,
          "eth_getLogs",
          [{ address: factory.address, topics: [topic], fromBlock: `0x${start.toString(16)}`, toBlock: `0x${end.toString(16)}` }],
          { ttlMs: 1, timeoutMs: 8000 }
        );
        for (const log of logs || []) {
          const topicAddr = (value) => {
            const hex = String(value || "").replace(/^0x/, "").toLowerCase();
            return hex.length >= 40 ? `0x${hex.slice(-40)}` : null;
          };
          pools.push({
            token0: topicAddr(log.topics?.[1]),
            token1: topicAddr(log.topics?.[2]),
            blockNumber: Number(BigInt(log.blockNumber || "0x0")),
          });
        }
      } catch {
        // A failed historical read skips that window. It does not invent tokens.
      }
    }
  }
  return { pools };
}

function alreadyEstablished(records, chain, address) {
  return (records || []).some(
    (row) => row.cohort === "established" && row.chain === chain && row.address === address && row.verdict !== "INSUFFICIENT_DATA"
  );
}

export async function runEstablishedWatch({
  now = new Date(),
  chains = ESTABLISHED_CHAINS,
  verdictsPath = committedVerdictsPath(),
  checkFn = preTradeCheck,
  ageFn = inspectDeployerHistory,
  liquidityFn = findTokenPoolDiscovery,
  updateMetrics = runUpdateMetrics,
} = {}) {
  const existing = parseJsonl(readTextFile(verdictsPath)).map((row) => sanitizeVerdictRecord(row));
  const sampled = [];

  for (const chain of chains) {
    let taken = existing.filter((row) => row.cohort === "established" && row.chain === chain).length;
    for (const days of ESTABLISHED_TARGET_AGE_DAYS) {
      if (taken >= MAX_ESTABLISHED_PER_CHAIN) break;
      const targetMs = now.getTime() - days * 24 * 60 * 60 * 1000;
      let center;
      try {
        center = await estimateBlockAt(chain, targetMs);
      } catch {
        continue;
      }
      if (center == null) continue;
      let pools = [];
      try {
        const scanned = await scanAroundBlock(chain, center, chain === "base" ? 2000 : 4000);
        pools = scanned.pools || [];
      } catch {
        continue;
      }
      const candidates = pickLaunchTokens(chain, pools, { limit: 20 });
      for (const token of candidates) {
        if (taken >= MAX_ESTABLISHED_PER_CHAIN) break;
        if (alreadyEstablished([...existing, ...sampled], chain, token.address)) continue;
        let ageSeconds = null;
        try {
          const history = await ageFn({ chain, address: token.address, timeoutMs: 4500 });
          ageSeconds = history?.token_age_seconds ?? null;
        } catch {
          ageSeconds = null;
        }
        if (ageSeconds == null || ageSeconds < ESTABLISHED_MIN_AGE_SECONDS || ageSeconds > ESTABLISHED_MAX_AGE_SECONDS) continue;
        let liquidityUsd = null;
        try {
          const discovery = await liquidityFn(chain, token.address);
          const pools = Array.isArray(discovery?.pools) ? discovery.pools : [];
          liquidityUsd = pools.reduce((sum, pool) => sum + (Number(pool.liquidityUsd) || 0), 0);
        } catch {
          liquidityUsd = null;
        }
        if (!Number.isFinite(liquidityUsd) || liquidityUsd < MIN_LIQUIDITY_USD) continue;
        const result = await checkFn({ chain, address: token.address }, { budgetMs: 12_000 });
        const body = result?.body || {};
        const record = buildVerdictRecord(
          {
            ...body,
            chain,
            address: token.address,
            name: body?.safety?.name || token.name,
            symbol: body?.safety?.symbol || token.symbol,
          },
          { source: "self_sampled", cohort: "established", timestamp: now.toISOString() }
        );
        sampled.push(record);
        taken += 1;
      }
    }
  }

  const merged = mergeVerdicts(existing, sampled);
  writeFileAtomic(verdictsPath, serializeJsonl(merged));
  const metricsResult = await updateMetrics({ now, verdictsPath });
  return { sampled: sampled.length, metrics: metricsResult?.metrics || null };
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runEstablishedWatch()
    .then((result) => {
      console.log(`Established watch sampled ${result.sampled} tokens.`);
    })
    .catch((err) => {
      console.error(String(err?.message || err));
      process.exitCode = 1;
    });
}
