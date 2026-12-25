import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { PAID_ROUTES } from "../discovery.mjs";
import { TOOLS } from "../mcp/catalog.mjs";
import { txCheck } from "../tx.mjs";
import {
  TRANSFER_TOPIC,
  decodeErc20Transfers,
  evmTxStatus,
  isEvmTxHash,
  isSolanaSignature,
  solanaTxStatus,
} from "../onchain.mjs";

const PORT = 14026;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const SAMPLE_HASH = "0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d";
const SAMPLE_SIG = "5".repeat(88);

let child;

async function waitForReady() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return;
    } catch {
      // server still starting
    }
    await delay(150);
  }
  throw new Error("server did not start");
}

function decodePaymentRequired(header) {
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}

describe("tx decoding and validation", () => {
  it("accepts EVM hashes and Solana signatures", () => {
    assert.equal(isEvmTxHash(SAMPLE_HASH), true);
    assert.equal(isEvmTxHash("0x1234"), false);
    assert.equal(isSolanaSignature(SAMPLE_SIG), true);
    assert.equal(isSolanaSignature("short"), false);
  });

  it("maps EVM and Solana transaction status", () => {
    assert.equal(evmTxStatus(null, null), "pending");
    assert.equal(evmTxStatus({ hash: SAMPLE_HASH }, null), "pending");
    assert.equal(evmTxStatus({ hash: SAMPLE_HASH }, { status: "0x1" }), "confirmed");
    assert.equal(evmTxStatus({ hash: SAMPLE_HASH }, { status: "0x0" }), "failed");
    assert.equal(solanaTxStatus(null), "pending");
    assert.equal(solanaTxStatus({ meta: { err: null } }), "confirmed");
    assert.equal(solanaTxStatus({ meta: { err: { InstructionError: [0, "Custom"] } } }), "failed");
  });

  it("decodes ERC-20 Transfer logs and skips ERC-721 transfers", () => {
    const from = "0x0000000000000000000000004ff7c9227396bb4b26b2343a610d18b18c1e58eb";
    const to = "0x0000000000000000000000004200000000000000000000000000000000000006";
    const rows = decodeErc20Transfers([
      {
        address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        topics: [TRANSFER_TOPIC, from, to],
        data: "0x00000000000000000000000000000000000000000000000000000000000f4240",
      },
      {
        address: "0x0000000000000000000000000000000000000001",
        topics: [TRANSFER_TOPIC, from, to, "0x01"],
        data: "0x",
      },
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].token, "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    assert.equal(rows[0].from, "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb");
    assert.equal(rows[0].to, "0x4200000000000000000000000000000000000006");
    assert.equal(rows[0].rawAmount, "1000000");
  });

  it("rejects missing or malformed tx queries before RPC", async () => {
    const missing = await txCheck({});
    assert.equal(missing.status, 400);
    const badHash = await txCheck({ chain: "base", hash: "nope" });
    assert.equal(badHash.status, 400);
    const badSig = await txCheck({ chain: "solana", hash: SAMPLE_HASH });
    assert.equal(badSig.status, 400);
  });

  it("lists /tx in discovery and MCP catalogs at $0.005", () => {
    const route = PAID_ROUTES.find((row) => row.path === "/tx");
    assert.ok(route);
    assert.equal(route.price, "$0.005");
    assert.equal(route.atomic, "5000");
    const tool = TOOLS.find((row) => row.name === "x402_tx");
    assert.equal(tool.path, "/tx");
    assert.equal(tool.atomic, "5000");
    assert.deepEqual(tool.inputSchema.required, ["chain", "hash"]);
  });
});

describe("live unpaid /tx paywall", () => {
  before(async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: { ...process.env, PORT: String(PORT), CDP_API_KEY_ID: "", CDP_API_KEY_SECRET: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
  });

  it("returns 402 with $0.005 / 5000 atomic USDC and bazaar metadata", async () => {
    const res = await fetch(`${BASE}/tx?chain=base&hash=${SAMPLE_HASH}`);
    assert.equal(res.status, 402);
    const payload = decodePaymentRequired(res.headers.get("payment-required"));
    const amount = String(payload.accepts[0].amount || payload.accepts[0].maxAmountRequired || "");
    assert.ok(amount === "5000" || payload.accepts[0].price === "$0.005" || JSON.stringify(payload).includes("5000"));
    assert.ok(payload.extensions?.bazaar);
    const spec = await (await fetch(`${BASE}/openapi.json`)).json();
    assert.ok(spec.paths["/tx"]);
    assert.match(spec.paths["/tx"].get.description, /\$0\.005/);
  });
});
