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
  loadFunnelSnapshot,
  mergeTransfers,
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
  const live = await fetchPayToTransfers({ fetchImpl });
  const transfers = mergeTransfers(previous?.transfers || [], live.transfers).filter(
    (row) => row.to === PAY_TO.toLowerCase()
  );
  const last = transfers[transfers.length - 1] || null;
  const snapshot = {
    updatedAt: new Date(now).toISOString(),
    lastBlock: last?.block || previous?.lastBlock || null,
    lastTimestamp: last?.at || previous?.lastTimestamp || null,
    payTo: PAY_TO,
    usdc: BASE_USDC,
    source: live.source,
    transfers: transfers.map((row) => ({
      txHash: row.txHash,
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
  const snapshot = await updateFunnelSnapshot();
  const outside7 = snapshot.funnel.last_7d.outside.paying_wallets;
  const outside30 = snapshot.funnel.last_30d.outside.paying_wallets;
  console.log(
    `Wrote ${path.relative(ROOT, FUNNEL_SNAPSHOT_PATH)} transfers=${snapshot.transfers.length} last_7d.outside.paying_wallets=${outside7} last_30d.outside.paying_wallets=${outside30}`
  );
}
