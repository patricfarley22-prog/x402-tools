import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { generateKeyPairSync } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { parseBatchQuery, runBatchCheck } from "../batch.mjs";
import { createBatchGuard, runAsBatch } from "../batch-budget.mjs";
import { attachReceipt, verifyReceipt } from "../receipts.mjs";
import { encodePaymentHeader } from "../payment-compat.mjs";

const PORT = 14170;
const PAYAI_PORT = 14171;
const CDP_PORT = 14172;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const WETH = "0x4200000000000000000000000000000000000006";
const BRETT = "0x532f27101965dd16442e59d40670faf5ebb142e4";
const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";

let child;
let payaiServer;
let cdpServer;
let cdpMode = "ok";
let payaiMode = "ok";
let nonceCounter = 1;

function nextNonce() {
  nonceCounter += 1;
  return "0x" + nonceCounter.toString(16).padStart(64, "0");
}

function decodePaymentRequired(header) {
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}

function v2Header(accepted, nonce = nextNonce()) {
  return encodePaymentHeader({
    x402Version: 2,
    scheme: "exact",
    network: "eip155:8453",
    payload: {
      signature: "0x" + "11".repeat(65),
      authorization: {
        from: "0x1111111111111111111111111111111111111111",
        to: accepted.payTo,
        value: accepted.amount || accepted.maxAmountRequired,
        validAfter: "0",
        validBefore: "1999999999",
        nonce,
      },
    },
    accepted,
  });
}

function startFacilitator(port, modeRef) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (req.method === "GET" && url.pathname === "/supported") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        kinds: [
          { x402Version: 2, scheme: "exact", network: "eip155:8453" },
          { x402Version: 1, scheme: "exact", network: "base" },
        ],
        extensions: [],
        signers: {},
      }));
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const mode = modeRef();
    if (mode === "down") {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "facilitator unavailable" }));
      return;
    }
    if (url.pathname === "/verify") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ isValid: true, payer: "0x1111111111111111111111111111111111111111" }));
      return;
    }
    if (url.pathname === "/settle") {
      if (mode === "settle-fail") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ success: false, errorReason: "settle_failed" }));
        return;
      }
      if (mode === "settle-timeout") await delay(1500);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        payer: "0x1111111111111111111111111111111111111111",
        transaction: "0x" + "22".repeat(32),
        network: "eip155:8453",
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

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

describe("live batch route", () => {
  before(async () => {
    payaiServer = await startFacilitator(PAYAI_PORT, () => payaiMode);
    cdpServer = await startFacilitator(CDP_PORT, () => cdpMode);
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: {
        ...process.env,
        PORT: String(PORT),
        CDP_API_KEY_ID: "cdp-test-id",
        CDP_API_KEY_SECRET: "cdp-test-secret",
        CDP_FACILITATOR_URL: `http://127.0.0.1:${CDP_PORT}`,
        PAYAI_FACILITATOR_URL: `http://127.0.0.1:${PAYAI_PORT}`,
        X402_SETTLE_TIMEOUT_MS: "400",
        X402_PREWARM: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
    payaiServer?.close();
    cdpServer?.close();
  });

  it("returns 400 for 11 tokens and mixed chains before payment", async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => "0x" + String(i + 1).padStart(40, "a")).join(",");
    const tooMany = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${eleven}`);
    assert.equal(tooMany.status, 400);
    const mixed = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${USDC},So11111111111111111111111111111111111111112`);
    assert.equal(mixed.status, 400);
  });

  it("returns 402 at 20000 atomic USDC and ignores trial=true", async () => {
    const url = `${BASE}/pre-trade/batch?chain=base&addresses=${USDC},${WETH}&trial=true`;
    const res = await fetch(url, { headers: { "x-trial": "true" } });
    assert.equal(res.status, 402);
    const required = decodePaymentRequired(res.headers.get("payment-required"));
    assert.equal(required.accepts[0].amount, "20000");
    const body = await res.json();
    assert.match(body.message, /\$0\.02/);
    assert.equal(body.results, undefined);
  });

  it("returns the same verdicts as single /pre-trade calls for known tokens", async () => {
    const singleUsdc = await (await fetch(`${BASE}/pre-trade?trial=true&chain=base&address=${USDC}`)).json();
    const singleWeth = await (await fetch(`${BASE}/pre-trade?trial=true&chain=base&address=${WETH}`)).json();
    const requiredRes = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${USDC},${WETH}`);
    const required = decodePaymentRequired(requiredRes.headers.get("payment-required"));
    const res = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${USDC},${WETH}`, {
      headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) },
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body).slice(0, 400));
    assert.equal(body.results.length, 2);
    assert.equal(body.results[0].verdict_rating, singleUsdc.verdict_rating);
    assert.equal(body.results[1].verdict_rating, singleWeth.verdict_rating);
    assert.equal(body.note, "Market data and automated on-chain screen only, not financial advice");
    assert.equal(JSON.stringify(body).includes("SAFE"), false);
  });

  it("returns no paid batch data when settlement fails, times out, or is replayed", async () => {
    const requiredRes = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${USDC},${WETH}`);
    const required = decodePaymentRequired(requiredRes.headers.get("payment-required"));

    cdpMode = "settle-fail";
    payaiMode = "settle-fail";
    const failed = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${USDC},${WETH}`, {
      headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) },
    });
    const failedText = await failed.text();
    assert.notEqual(failed.status, 200);
    assert.equal(failedText.includes("verdict_rating"), false);

    cdpMode = "settle-timeout";
    payaiMode = "settle-timeout";
    const timed = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${USDC},${WETH}`, {
      headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) },
    });
    const timedText = await timed.text();
    assert.notEqual(timed.status, 200);
    assert.equal(timedText.includes('"results"'), false);

    cdpMode = "ok";
    payaiMode = "ok";
    const header = v2Header(required.accepts[0]);
    const first = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${USDC},${WETH}`, {
      headers: { "PAYMENT-SIGNATURE": header },
    });
    assert.equal(first.status, 200, await first.clone().text());
    const replay = await fetch(`${BASE}/pre-trade/batch?chain=base&addresses=${USDC},${WETH}`, {
      headers: { "PAYMENT-SIGNATURE": header },
    });
    const replayText = await replay.text();
    assert.equal(replay.status, 402);
    assert.equal(replayText.includes('"results"'), false);
  });
});

describe("batch budget exhaustion before payment", () => {
  const budgetPort = 14173;
  let budgetChild;

  before(async () => {
    budgetChild = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: {
        ...process.env,
        PORT: String(budgetPort),
        CDP_API_KEY_ID: "",
        CDP_API_KEY_SECRET: "",
        X402_BATCH_RPC_DAILY: "0",
        X402_PREWARM: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (let i = 0; i < 50; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${budgetPort}/health`);
        if (res.ok) return;
      } catch {
        // still starting
      }
      await delay(150);
    }
    throw new Error("budget server did not start");
  });

  after(() => {
    if (budgetChild && !budgetChild.killed) budgetChild.kill("SIGTERM");
  });

  it("rejects a batch before payment when the daily budget is exhausted and nothing is cached", async () => {
    const res = await fetch(`http://127.0.0.1:${budgetPort}/pre-trade/batch?chain=base&addresses=${USDC},${BRETT}`);
    assert.equal(res.status, 429);
    const body = await res.json();
    assert.match(body.error, /budget exhausted/i);
  });
});
