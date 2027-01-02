#!/usr/bin/env node
// Refresh the committed Robinhood stock-token snapshot at most once per 24 hours.
// The live server reads config/robinhood-stock-tokens.json and does not call
// api.robinhood.com on each /pre-trade request.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.dirname(fileURLToPath(new URL("..", import.meta.url)));
export const SNAPSHOT_PATH = path.join(ROOT, "config", "robinhood-stock-tokens.json");
export const ASSETS_URL = "https://api.robinhood.com/rhj/assets";
export const DOCS_URL = "https://docs.robinhood.com/chain/stock-token-apis/";
export const MIN_REFRESH_MS = 24 * 60 * 60 * 1000;

function writeAtomic(filePath, text) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, filePath);
}

export function snapshotAgeMs(snapshot, now = Date.now()) {
  const fetched = Date.parse(snapshot?.fetchedAt || "");
  if (!Number.isFinite(fetched)) return Number.POSITIVE_INFINITY;
  return Math.max(0, now - fetched);
}

export function tokensFromAssetsPayload(payload) {
  const assets = Array.isArray(payload?.assets) ? payload.assets : Array.isArray(payload) ? payload : [];
  const tokens = [];
  for (const asset of assets) {
    const deployment = (Array.isArray(asset?.deployments) ? asset.deployments : []).find(
      (row) => Number(row?.chainId) === 4663 && row?.contractAddress
    );
    const address = String(deployment?.contractAddress || "").trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(address)) continue;
    tokens.push({
      symbol: String(asset.tokenSymbol || "").trim(),
      name: String(asset.tokenName || "").trim(),
      address: address.toLowerCase(),
    });
  }
  tokens.sort((a, b) => a.symbol.localeCompare(b.symbol) || a.address.localeCompare(b.address));
  return tokens;
}

export async function updateRobinhoodAssetSnapshot({
  filePath = SNAPSHOT_PATH,
  fetchImpl = fetch,
  now = Date.now(),
  force = false,
} = {}) {
  let previous = null;
  try {
    previous = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    previous = null;
  }
  if (!force && previous && snapshotAgeMs(previous, now) < MIN_REFRESH_MS) {
    return { skipped: true, reason: "snapshot is newer than 24 hours", snapshot: previous };
  }

  const res = await fetchImpl(ASSETS_URL, {
    headers: {
      accept: "application/json",
      "user-agent": "x402-tools/1.15.3",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${ASSETS_URL}`);
  const payload = await res.json();
  const tokens = tokensFromAssetsPayload(payload);
  if (tokens.length < 50) throw new Error("Robinhood assets payload did not contain a usable token list");

  const snapshot = {
    source: ASSETS_URL,
    docs: "https://docs.robinhood.com/chain/contracts/",
    apiDocs: DOCS_URL,
    chainId: 4663,
    fetchedAt: new Date(now).toISOString().slice(0, 10),
    tokens,
  };
  writeAtomic(filePath, `${JSON.stringify(snapshot, null, 2)}\n`);
  return { skipped: false, snapshot };
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const result = await updateRobinhoodAssetSnapshot({ force: process.argv.includes("--force") });
  if (result.skipped) {
    console.log(`Skipped Robinhood asset refresh: ${result.reason}.`);
  } else {
    console.log(`Wrote ${result.snapshot.tokens.length} Robinhood stock tokens to config/robinhood-stock-tokens.json`);
  }
}
