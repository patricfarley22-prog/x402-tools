#!/usr/bin/env node
// Snapshot Base USDC transfers into payTo and hashed trial users.
// Writes data/funnel.json. Does not store raw IPs or secrets.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BASE_USDC,
  FUNNEL_SNAPSHOT_PATH,
  PAY_TO,
  computeOnchainFunnel,
  fetchPayToTransfers,
  FUNNEL_SNAPSHOT_SCAN_BUDGET_MS,
  loadFunnelSnapshot,
  mergeTransfers,
  PAYTO_FIRST_BLOCK,
} from "../funnel-onchain.mjs";

const ROOT = path.dirname(fileURLToPath(new URL("..", import.meta.url)));

function writeAtomic(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, filePath);
}

export async function updateFunnelSnapshot({
  filePath = FUNNEL_SNAPSHOT_PATH,
  fetchImpl = fetch,
  now = Date.now(),
} = {}) {
  const previous = loadFunnelSnapshot(filePath);
  const resumeFrom = previous?.scannedThrough || previous?.lastBlock;
  const fromBlock = resumeFrom
    ? Math.max(PAYTO_FIRST_BLOCK, resumeFrom - 20)
    : PAYTO_FIRST_BLOCK;
  let lastLog = 0;
  let lastCheckpoint = fromBlock;
  const live = await fetchPayToTransfers({
    fetchImpl,
    fromBlock,
    budgetMs: FUNNEL_SNAPSHOT_SCAN_BUDGET_MS,
    onProgress: ({ from, end, transfers, rows }) => {
      if (from - lastLog >= 5000 || from >= end) {
        lastLog = from;
        console.error(`funnel scan block ${from}/${end} transfers=${transfers}`);
      }
      if (from - lastCheckpoint < 2000 && from < end) return;
      lastCheckpoint = from;
      const merged = mergeTransfers(previous?.transfers || [], rows || []).filter(
        (row) => row.to === PAY_TO.toLowerCase()
      );
      const last = merged[merged.length - 1] || null;
      writeAtomic(
        filePath,
        `${JSON.stringify(
          {
            updatedAt: new Date().toISOString(),
            lastBlock: from - 1,
            lastTimestamp: last?.at || previous?.lastTimestamp || null,
            scannedThrough: from - 1,
            latestBlock: end,
            scanComplete: false,
            coverage: { scanned_to_block: from - 1, latest_block: end, complete: false },
            payTo: PAY_TO,
            usdc: BASE_USDC,
            source: "base-eth-getLogs",
            transfers: merged.map((row) => ({
              txHash: row.txHash,
              logIndex: row.logIndex,
              from: row.from,
              to: row.to,
              value: row.value,
              block: row.block,
              at: row.at,
            })),
            trialUsers: previous?.trialUsers || [],
            funnel: computeOnchainFunnel(merged, { now }),
          },
          null,
          2
        )}\n`
      );
    },
  });
  const transfers = mergeTransfers(previous?.transfers || [], live.transfers).filter(
    (row) => row.to === PAY_TO.toLowerCase()
  );
  const last = transfers[transfers.length - 1] || null;
  const snapshot = {
    updatedAt: new Date(now).toISOString(),
    lastBlock: live.scannedThrough || last?.block || previous?.lastBlock || null,
    lastTimestamp: last?.at || previous?.lastTimestamp || null,
    scannedThrough: live.scannedThrough || previous?.lastBlock || null,
    latestBlock: live.latestBlock || previous?.latestBlock || null,
    scanComplete: live.scanComplete === true,
    coverage: {
      scanned_to_block: live.scannedThrough || previous?.scannedThrough || null,
      latest_block: live.latestBlock || previous?.latestBlock || null,
      complete: live.scanComplete === true,
    },
    payTo: PAY_TO,
    usdc: BASE_USDC,
    source: live.source,
    transfers: transfers.map((row) => ({
      txHash: row.txHash,
      logIndex: row.logIndex,
      from: row.from,
      to: row.to,
      value: row.value,
      block: row.block,
      at: row.at,
    })),
    trialUsers: previous?.trialUsers || [],
    funnel: computeOnchainFunnel(transfers, { now }),
  };
  writeAtomic(filePath, `${JSON.stringify(snapshot, null, 2)}\n`);
  return snapshot;
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  console.error("Refreshing funnel snapshot from Base eth_getLogs...");
  const snapshot = await updateFunnelSnapshot();
  const outside7 = snapshot.funnel.last_7d.outside.paying_wallets;
  const outside30 = snapshot.funnel.last_30d.outside.paying_wallets;
  console.log(
    `Wrote ${path.relative(ROOT, FUNNEL_SNAPSHOT_PATH)} transfers=${snapshot.transfers.length} last_7d.outside.paying_wallets=${outside7} last_30d.outside.paying_wallets=${outside30}`
  );
}
