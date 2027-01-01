import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inspectDeployerHistory } from "../deployer.mjs";
import { applyDeployerToVerdict, buildVerdict } from "../pretrade.mjs";
import { EVM_CHAINS } from "../onchain.mjs";

const TOKEN = "0x1111111111111111111111111111111111111111";
const PRIOR_TOKEN = "0x3333333333333333333333333333333333333333";
const DEPLOYER = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const CREATION_TX = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const PRIOR_TX = "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
const PAIR = "0x2222222222222222222222222222222222222222";
const WETH = "0x4200000000000000000000000000000000000006";
const BYTECODE = "0x608060405234801561001057600080fd5b50";
const FACTORY = EVM_CHAINS.base.factories[0].address;
const PAIR_CREATED_TOPIC = "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9";

const BASE_SECTIONS = {
  chain: "base",
  price: { ok: true, priceUsd: 1, source: "Chainlink AggregatorV3 latestRoundData" },
  liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: 180000 },
  safety: {
    ok: true,
    verdict: "PASS",
    riskLevel: "LOW",
    redFlags: [],
    warnings: [],
    proxy: false,
    ownerRenounced: true,
    bytecodeSize: 3124,
  },
  gas: { ok: true, gasPriceGwei: 0.006 },
};

function pad32(value) {
  return String(value).replace(/^0x/, "").toLowerCase().padStart(64, "0");
}

function topicAddr(address) {
  return "0x" + pad32(address);
}

function hexBlock(n) {
  return "0x" + Number(n).toString(16);
}

function parseBlockTag(tag, latest) {
  if (tag === "latest" || tag == null) return latest;
  if (tag === "earliest") return 0;
  return Number(BigInt(tag));
}

function makeRpc({
  latest = 10,
  creationBlock = 6,
  nonce = 3,
  archive = true,
  throttle = false,
  priorRug = false,
} = {}) {
  return async (method, params) => {
    if (throttle) throw new Error("HTTP 429 from public RPC");
    if (method === "eth_blockNumber") return hexBlock(latest);
    if (method === "eth_getCode") {
      const block = parseBlockTag(params[1], latest);
      if (!archive && params[1] !== "latest") {
        throw new Error("missing trie node (historical state is pruned)");
      }
      return block >= creationBlock ? BYTECODE : "0x";
    }
    if (method === "eth_getBlockByNumber") {
      const block = parseBlockTag(params[0], latest);
      if (block !== creationBlock) return { number: params[0], transactions: [] };
      return {
        number: params[0],
        timestamp: "0x65920080",
        transactions: [
          {
            hash: CREATION_TX,
            from: DEPLOYER,
            to: null,
          },
        ],
      };
    }
    if (method === "eth_getTransactionReceipt") {
      if (String(params[0]).toLowerCase() === CREATION_TX) {
        return { contractAddress: TOKEN, status: "0x1", logs: [] };
      }
      return { contractAddress: null, status: "0x1", logs: [] };
    }
    if (method === "eth_getTransactionCount") return hexBlock(nonce);
    if (method === "eth_getTransactionByHash") {
      if (String(params[0]).toLowerCase() === PRIOR_TX) {
        return { hash: PRIOR_TX, from: DEPLOYER, to: FACTORY };
      }
      if (String(params[0]).toLowerCase() === CREATION_TX) {
        return { hash: CREATION_TX, from: DEPLOYER, to: null };
      }
      return null;
    }
    if (method === "eth_getLogs") {
      const filter = params[0] || {};
      if (priorRug && String(filter.address || "").toLowerCase() === FACTORY.toLowerCase()) {
        return [
          {
            address: FACTORY,
            topics: [PAIR_CREATED_TOPIC, topicAddr(PRIOR_TOKEN), topicAddr(WETH)],
            data: "0x" + pad32(PAIR) + pad32(1),
            transactionHash: PRIOR_TX,
            blockNumber: hexBlock(latest - 80),
          },
        ];
      }
      return [];
    }
    if (method === "eth_call") {
      const to = String(params?.[0]?.to || "").toLowerCase();
      const data = String(params?.[0]?.data || "");
      if (priorRug && to === PAIR && data.startsWith("0x0902f1ac")) {
        return "0x" + "0".repeat(192);
      }
      return "0x";
    }
    throw new Error(`unexpected method ${method}`);
  };
}

describe("deployer history mocked RPC", () => {
  it("binary-searches the creation block and resolves a direct contract-creation deployer", async () => {
    const result = await inspectDeployerHistory({
      chain: "base",
      address: TOKEN,
      rpcCall: makeRpc({ latest: 10, creationBlock: 6, nonce: 4 }),
      timeoutMs: 4000,
    });
    assert.equal(result.address, DEPLOYER);
    assert.equal(result.creation_block, 6);
    assert.equal(result.created_at, 0x65920080);
    assert.equal(typeof result.token_age_seconds, "number");
    assert.equal(result.creation_tx, CREATION_TX);
    assert.equal(result.deployer_tx_count, 4);
    assert.equal(["ok", "partial"].includes(result.status), true);
    assert.equal(result.note.toLowerCase().includes("safe"), false);
  });

  it("returns insufficient_data when the public RPC is non-archive, pruned, or throttled", async () => {
    const pruned = await inspectDeployerHistory({
      chain: "base",
      address: TOKEN,
      rpcCall: makeRpc({ archive: false }),
      timeoutMs: 4000,
    });
    assert.equal(pruned.status, "insufficient_data");
    assert.equal(pruned.address, null);
    assert.match(pruned.note, /archive|pruned|historical|RPC/i);

    const throttled = await inspectDeployerHistory({
      chain: "base",
      address: TOKEN,
      rpcCall: makeRpc({ throttle: true }),
      timeoutMs: 4000,
    });
    assert.equal(throttled.status, "insufficient_data");
    assert.equal(throttled.prior_rugs_found, "insufficient_data");
    assert.match(throttled.note, /429|RPC|limit|checked/i);
  });

  it("detects verified prior rug evidence and folds it into a HIGH_RISK verdict", async () => {
    const deployer = await inspectDeployerHistory({
      chain: "base",
      address: TOKEN,
      rpcCall: makeRpc({ latest: 1000, creationBlock: 800, nonce: 9, priorRug: true }),
      timeoutMs: 4000,
    });
    assert.equal(deployer.address, DEPLOYER);
    assert.equal(typeof deployer.prior_rugs_found, "number");
    assert.equal(deployer.prior_rugs_found > 0, true);
    assert.equal(deployer.prior_rug_signals.length > 0, true);

    const verdict = applyDeployerToVerdict(buildVerdict(BASE_SECTIONS), deployer);
    assert.equal(verdict.rating, "HIGH_RISK");
    assert.equal(verdict.reasons.some((reason) => /prior rug/i.test(reason)), true);
    assert.equal(verdict.disclaimer.includes("SAFE"), false);
  });

  it("returns insufficient_data for non-EVM Solana mints", async () => {
    const result = await inspectDeployerHistory({
      chain: "solana",
      address: "So11111111111111111111111111111111111111112",
    });
    assert.equal(result.status, "insufficient_data");
    assert.equal(result.address, null);
    assert.match(result.note, /Solana|EVM/i);
  });

  it("does not inflate risk when deployer history is insufficient_data", () => {
    const verdict = applyDeployerToVerdict(buildVerdict(BASE_SECTIONS), {
      status: "insufficient_data",
      address: null,
      prior_rugs_found: "insufficient_data",
      prior_rug_signals: [],
      note: "Free public RPCs restrict full historical address indexing.",
    });
    assert.equal(verdict.rating, "LOW_RISK");
  });
});
