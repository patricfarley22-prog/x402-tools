import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { parseBatchQuery, runBatchCheck } from "../batch.mjs";
import { createBatchGuard, runAsBatch } from "../batch-budget.mjs";
import { attachReceipt, verifyReceipt } from "../receipts.mjs";

const PORT = 14170;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const WETH = "0x4200000000000000000000000000000000000006";

let child;

async function waitForReady() {
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return;
    } catch {
      // still starting
    }
    await delay(150);
  }
  throw new Error("server did not start");
}

describe("batch query validation", () => {
  it("rejects short, long, malformed, mixed, and unknown-chain requests", () => {
    assert.equal(parseBatchQuery({ chain: "base" }).status, 400);
    assert.equal(parseBatchQuery({ chain: "base", addresses: USDC }).status, 400);
    const eleven = Array.from({ length: 11 }, (_, i) => "0x" + String(i + 1).padStart(40, "0")).join(",");
    assert.equal(parseBatchQuery({ chain: "base", addresses: eleven }).status, 400);
    assert.equal(parseBatchQuery({ chain: "base", addresses: `${USDC},not-an-address` }).status, 400);
    assert.equal(parseBatchQuery({ chain: "nope", addresses: `${USDC},${WETH}` }).status, 400);
    assert.equal(parseBatchQuery({ chain: "base,solana", addresses: `${USDC},${WETH}` }).status, 400);
    const mixed = parseBatchQuery({
      chain: "base",
      addresses: `${USDC},So11111111111111111111111111111111111111112`,
    });
    assert.equal(mixed.status, 400);
    assert.match(mixed.body.error, /Mixed chains/);
    const dupes = parseBatchQuery({ chain: "base", addresses: `${USDC},0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` });
    assert.equal(dupes.status, 400);
    assert.match(dupes.body.error, /\/pre-trade/);
    const ok = parseBatchQuery({ chain: "base", addresses: `${USDC},${WETH}` });
    assert.equal(ok.ok, true);
    assert.equal(ok.unique.length, 2);
  });
});

describe("batch runner limits", () => {
  it("returns partial unchecked rows when the deadline expires", async () => {
    const parsed = parseBatchQuery({ chain: "base", addresses: `${USDC},${WETH}` });
    const outcome = await runBatchCheck(parsed, {
      deadlineMs: 40,
      check: async ({ address }) => {
        if (address === WETH) await delay(200);
        return {
          status: 200,
          body: {
            verdict_rating: "LOW_RISK",
            reason_codes: [],
            can_sell: true,
            buy_tax: 0,
            sell_tax: 0,
            known_token: true,
            data_timestamp: "2027-01-01T00:00:00.000Z",
          },
        };
      },
    });
    assert.equal(outcome.body.partial, true);
    const slow = outcome.body.results.find((row) => row.address === WETH);
    assert.equal(slow.status, "not_checked");
    assert.equal(slow.verdict_rating, "INSUFFICIENT_DATA");
    assert.equal(slow.error_code, "BATCH_TIMEOUT");
    assert.equal(outcome.usable, true);
  });

  it("stops charging new RPC calls after the per-call budget is exhausted", () => {
    const guard = createBatchGuard({ dailyPerChain: 10, perCall: 1 });
    runAsBatch("base", () => {
      guard.charge("base");
      assert.throws(() => guard.charge("base"), /budget exhausted/);
    });
  });
});

describe("batch receipt", () => {
  it("verifies the whole batch and fails if one token result changes", () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const env = { RECEIPT_SIGNING_KEY: privateKey.export({ type: "pkcs8", format: "pem" }) };
    const signed = attachReceipt({
      tool: "Pre-trade batch",
      chain: "base",
      results: [{ address: USDC, verdict_rating: "LOW_RISK" }],
    }, { env });
    assert.equal(verifyReceipt({ receipt: signed.receipt, result: signed, env }).valid, true);
    const tampered = {
      ...signed,
      results: [{ address: USDC, verdict_rating: "HIGH_RISK" }],
    };
    assert.equal(verifyReceipt({ receipt: signed.receipt, result: tampered, env }).valid, false);
  });
});

describe("paused batch route", () => {
  before(async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: {
        ...process.env,
        PORT: String(PORT),
        X402_PREWARM: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
  });

  it("returns 503 with a plain note that a quick screen is coming", async () => {
    const res = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${USDC},${WETH}`);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("payment-required"), null);
    const body = await res.json();
    assert.equal(body.error, "Batch check paused");
    assert.match(body.message, /quick screen is coming/i);
    assert.match(body.message, /\/pre-trade/);
    assert.equal(body.results, undefined);
    assert.equal(JSON.stringify(body).includes("SAFE"), false);
  });

  it("does not list the paused batch route in discovery", async () => {
    const wellKnown = await (await fetch(`${BASE}/.well-known/x402`)).json();
    assert.equal(wellKnown.resources.some((row) => row.path === "/pre-trade/batch"), false);
    const llms = await (await fetch(`${BASE}/llms.txt`)).text();
    assert.equal(llms.includes("/pre-trade/batch"), false);
  });
});
