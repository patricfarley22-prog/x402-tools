import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  blockscoutBackupEnabled,
  funnelCoverage,
  buildRepeatBuyers,
  classifyPayer,
  fetchRpcTransfers,
  formatRouteInference,
  logWindowForRpc,
  mergeTransfers,
  shortenWallet,
} from "../funnel-onchain.mjs";

const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";
const OUTSIDE = "0xeda6e1203f26d0e68a0d57c10317ae03a093d776";

function topic(address) {
  return "0x" + address.replace(/^0x/, "").padStart(64, "0");
}

describe("funnel log paging", () => {
  it("uses each Base RPC window and falls back after a range error", async () => {
    assert.equal(logWindowForRpc("https://base.drpc.org"), 100);
    assert.equal(logWindowForRpc("https://1rpc.io/base"), 50);
    const calls = [];
    const rpcCall = async (urls, method, params) => {
      const url = urls[0];
      calls.push({ url, method, from: params?.[0]?.fromBlock, to: params?.[0]?.toBlock });
      if (method === "eth_blockNumber") return "0x" + (73553679 + 110).toString(16);
      if (method === "eth_getBlockByNumber") return { timestamp: "0x65920080" };
      if (method === "eth_getLogs") {
        if (String(url).includes("mainnet.base.org")) {
          throw new Error("ranges over 100 blocks are not supported");
        }
        const from = Number(BigInt(params[0].fromBlock));
        if (from === 73553679) {
          return [
            {
              transactionHash: "0xabc",
              logIndex: "0x1",
              blockNumber: "0x" + (73553679).toString(16),
              topics: [
                "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
                topic(OUTSIDE),
                topic(PAY_TO),
              ],
              data: "0x7d0",
            },
            {
              transactionHash: "0xabc",
              logIndex: "0x1",
              blockNumber: "0x" + (73553679).toString(16),
              topics: [
                "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
                topic(OUTSIDE),
                topic(PAY_TO),
              ],
              data: "0x7d0",
            },
          ];
        }
        return [];
      }
      throw new Error(`unexpected ${method}`);
    };
    const transfers = await fetchRpcTransfers({
      fromBlock: 73553679,
      toBlock: 73553679 + 10,
      rpcCall,
      windowSize: 200,
      budgetMs: 5_000,
    });
    assert.equal(transfers.length, 1);
    assert.equal(transfers[0].logIndex, 1);
    assert.equal(calls.some((row) => String(row.url).includes("mainnet.base.org") && row.method === "eth_getLogs"), true);
    assert.equal(
      calls.some((row) => (String(row.url).includes("publicnode.com") || String(row.url).includes("drpc.org")) && row.method === "eth_getLogs"),
      true
    );
    assert.equal(calls.some((row) => String(row.url).includes("1rpc.io")), false);
  });

  it("dedupes by tx hash plus log index and keeps legacy tx-only rows until an indexed row arrives", () => {
    const legacy = {
      txHash: "0xabc",
      from: OUTSIDE,
      to: PAY_TO,
      value: "2000",
      block: 1,
      at: "2026-12-27T13:10:56.000Z",
    };
    const indexed = { ...legacy, logIndex: 2 };
    const other = { ...legacy, logIndex: 3, value: "2000" };
    assert.equal(mergeTransfers([legacy], [indexed]).length, 1);
    assert.equal(mergeTransfers([indexed], [other]).length, 2);
  });

  it("marks coverage incomplete when the scan has not reached the latest block", () => {
    const coverage = funnelCoverage({
      scannedThrough: 78051701,
      latestBlock: 78212682,
      scanComplete: false,
    });
    assert.deepEqual(coverage, {
      scanned_to_block: 78051701,
      latest_block: 78212682,
      complete: false,
    });
  });

  it("keeps Blockscout off unless the backup flag is set", () => {
    assert.equal(blockscoutBackupEnabled({}), false);
    assert.equal(blockscoutBackupEnabled({ X402_FUNNEL_BLOCKSCOUT: "1" }), true);
  });
});

describe("repeat buyers and buckets", () => {
  it("shortens outside repeat wallets and infers routes only from the amount", () => {
    assert.equal(shortenWallet(OUTSIDE), "0xeda6…d776");
    assert.equal(formatRouteInference("2000"), "/price or /gas");
    assert.equal(formatRouteInference("10000"), "/report or /dex or /dex/trending or /pre-trade");
    assert.equal(formatRouteInference("50000"), "/deep-audit");
    const buyers = buildRepeatBuyers(
      [
        { txHash: "0x1", logIndex: 0, from: OUTSIDE, to: PAY_TO, value: "2000", block: 1, at: "2026-12-27T13:10:56.000Z" },
        { txHash: "0x2", logIndex: 0, from: OUTSIDE, to: PAY_TO, value: "10000", block: 2, at: "2026-12-28T13:10:56.000Z" },
        { txHash: "0x3", logIndex: 0, from: "0xc9c7b38c0942914fc8ea12063bc92dcd3b581670", to: PAY_TO, value: "2000", block: 3, at: "2026-12-26T18:02:07.000Z" },
      ],
      {
        selfTestWallets: new Set(),
        verificationWallets: new Set(["0xc9c7b38c0942914fc8ea12063bc92dcd3b581670"]),
      }
    );
    assert.equal(buyers.length, 1);
    assert.equal(buyers[0].wallet, "0xeda6…d776");
    assert.equal(buyers[0].payments, 2);
    assert.equal(buyers[0].distinct_utc_days, 2);
    assert.deepEqual(buyers[0].routes, ["/price or /gas", "/report or /dex or /dex/trending or /pre-trade"]);
    assert.equal(
      classifyPayer("0xc9c7b38c0942914fc8ea12063bc92dcd3b581670", {
        verificationWallets: new Set(["0xc9c7b38c0942914fc8ea12063bc92dcd3b581670"]),
        selfTestWallets: new Set(),
      }),
      "verification"
    );
  });

  it("never lists self-test wallets in repeat buyers or monitor labels", () => {
    const selfTest = "0xe232a31052363e22737a057853cd3a38a1c5373e";
    const buyers = buildRepeatBuyers(
      [
        { txHash: "0xa", logIndex: 0, from: selfTest, to: PAY_TO, value: "10000", block: 1, at: "2026-12-22T11:45:23.000Z" },
        { txHash: "0xb", logIndex: 0, from: selfTest, to: PAY_TO, value: "20000", block: 2, at: "2026-12-22T11:45:26.000Z" },
        { txHash: "0xc", logIndex: 0, from: OUTSIDE, to: PAY_TO, value: "2000", block: 3, at: "2026-12-27T13:10:56.000Z" },
        { txHash: "0xd", logIndex: 0, from: OUTSIDE, to: PAY_TO, value: "10000", block: 4, at: "2026-12-28T13:10:56.000Z" },
      ],
      {
        selfTestWallets: new Set([selfTest]),
        verificationWallets: new Set(),
      }
    );
    assert.equal(buyers.some((row) => String(row.wallet).includes("e232") || row.label === "monitor" && String(row.evidence || "").includes("29 payments")), false);
    assert.equal(buyers.length, 1);
    assert.equal(buyers[0].wallet, "0xeda6…d776");
    const labels = JSON.parse(fs.readFileSync(new URL("../config/buyer-labels.json", import.meta.url), "utf8"));
    assert.equal(Object.prototype.hasOwnProperty.call(labels.wallets, selfTest), false);
  });
});
