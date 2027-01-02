import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { encodePaymentHeader } from "../payment-compat.mjs";
import { createInsiderGuard, runAsInsiderCheck } from "../insider-budget.mjs";
import { insiderCheck, parseInsiderQuery } from "../insider-check.mjs";
import { inspectInsider } from "../insider.mjs";

const APP_PORT = 14061;
const FACILITATOR_PORT = 14062;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";
const DEED = "0x5e55f18453545d0d4314c5106a2d8db934298e95";
const QUERY = `/insider-check?chain=robinhood&address=${DEED}`;

let child;
let facilitator;
let mode = "ok";
let nonce = 1;

function decodePaymentRequired(header) {
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}

function nextNonce() {
  nonce += 1;
  return "0x" + nonce.toString(16).padStart(64, "0");
}

function v2Header(accepted) {
  return encodePaymentHeader({
    x402Version: 2,
    accepted,
    payload: {
      signature: "0x" + "11".repeat(65),
      authorization: {
        from: "0x1111111111111111111111111111111111111111",
        to: PAY_TO,
        value: accepted.amount || accepted.maxAmountRequired || "40000",
        validAfter: "0",
        validBefore: "1999999999",
        nonce: nextNonce(),
      },
    },
  });
}

async function waitForReady() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return;
    } catch {
      // starting
    }
    await delay(150);
  }
  throw new Error("server did not start");
}

describe("insider-check budget and query", () => {
  it("rejects a missing address and an unsupported chain", () => {
    assert.equal(parseInsiderQuery({ chain: "robinhood" }).status, 400);
    assert.equal(parseInsiderQuery({ chain: "base", address: "nope" }).status, 400);
    assert.equal(parseInsiderQuery({ chain: "solana", address: DEED }).status, 400);
  });

  it("stops when the per-chain daily budget is exhausted", async () => {
    const guard = createInsiderGuard({ dailyPerChain: 1, perCall: 10 });
    runAsInsiderCheck("robinhood", () => guard.charge("robinhood"));
    assert.throws(() => runAsInsiderCheck("robinhood", () => guard.charge("robinhood")), /budget exhausted/);
    await assert.rejects(
      () =>
        insiderCheck(
          { chain: "robinhood", address: DEED },
          {
            inspect: async () => {
              const err = new Error("Insider-check RPC budget exhausted for robinhood");
              err.code = "INSIDER_RPC_LIMIT";
              throw err;
            },
          }
        ),
      /budget exhausted/
    );
  });

  it("returns the expected flags for a launch named in a public report", async () => {
    const row = await inspectInsider({
      chain: "robinhood",
      address: DEED,
      paid: true,
      timeoutMs: 20_000,
    });
    assert.equal(row.status, "checked");
    assert.equal(row.snipe_tax_exempt_wallets, 26);
    assert.equal(row.exempt_wallets_supply_pct, 71.4);
    assert.ok(row.bundled_supply_pct >= 30);
    assert.ok(row.largest_cluster_supply_pct >= 30);
    assert.equal(row.ring_link, "strong");
    assert.match(row.ring_evidence?.[0]?.source || "", /theblock\.co/);
    assert.equal(/scammer|thief|criminal/i.test(JSON.stringify(row)), false);
  });
});

describe("paid insider-check route", () => {
  before(async () => {
    facilitator = http.createServer(async (req, res) => {
      const url = new URL(req.url, `http://127.0.0.1:${FACILITATOR_PORT}`);
      if (req.method === "GET" && url.pathname === "/supported") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }], extensions: [], signers: {} }));
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      res.writeHead(200, { "content-type": "application/json" });
      if (url.pathname === "/verify") {
        res.end(JSON.stringify({ isValid: true, payer: "0x1111111111111111111111111111111111111111" }));
        return;
      }
      if (url.pathname === "/settle" && mode === "settle-fail") {
        res.end(JSON.stringify({ success: false, errorReason: "settle_failed" }));
        return;
      }
      if (url.pathname === "/settle" && mode === "settle-timeout") {
        await delay(1500);
      }
      res.end(JSON.stringify({ success: true, transaction: "0x" + "ab".repeat(32), network: "eip155:8453", payer: "0x1111111111111111111111111111111111111111" }));
    });
    await new Promise((resolve) => facilitator.listen(FACILITATOR_PORT, "127.0.0.1", resolve));
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: new URL("..", import.meta.url),
      env: {
        ...process.env,
        PORT: String(APP_PORT),
        CDP_API_KEY_ID: "",
        CDP_API_KEY_SECRET: "",
        PAYAI_FACILITATOR_URL: `http://127.0.0.1:${FACILITATOR_PORT}`,
        X402_SETTLE_TIMEOUT_MS: "400",
        X402_SKIP_PREWARM: "1",
      },
      stdio: "ignore",
    });
    await waitForReady();
  });

  after(async () => {
    child?.kill("SIGTERM");
    facilitator?.close();
  });

  it("returns 402 at 0.04 USDC and ignores trial=true", async () => {
    const res = await fetch(`${BASE}${QUERY}`);
    assert.equal(res.status, 402);
    const payload = decodePaymentRequired(res.headers.get("payment-required"));
    assert.equal(payload.accepts[0].amount || payload.accepts[0].maxAmountRequired, "40000");
    const trial = await fetch(`${BASE}${QUERY}&trial=true`);
    assert.equal(trial.status, 402);
    const text = await trial.text();
    assert.equal(text.includes("snipe_tax_exempt_wallets"), false);
  });

  it("returns the signed insider report after settlement", async () => {
    mode = "ok";
    const unpaid = await fetch(`${BASE}${QUERY}`);
    const required = decodePaymentRequired(unpaid.headers.get("payment-required"));
    let res = await fetch(`${BASE}${QUERY}`, { headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) } });
    let body = await res.json();
    if (body.snipe_tax_exempt_wallets == null) {
      const retryUnpaid = await fetch(`${BASE}${QUERY}`);
      const retryRequired = decodePaymentRequired(retryUnpaid.headers.get("payment-required"));
      res = await fetch(`${BASE}${QUERY}`, { headers: { "PAYMENT-SIGNATURE": v2Header(retryRequired.accepts[0]) } });
      body = await res.json();
    }
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.snipe_tax_exempt_wallets, 26);
    assert.equal(body.exempt_wallets_supply_pct, 71.4);
    assert.equal(body.ring_link, "strong");
    assert.equal(typeof body.receipt, "object");
  });

  it("returns no insider report when settle fails, times out, or is replayed", async () => {
    mode = "settle-fail";
    let unpaid = await fetch(`${BASE}${QUERY}`);
    let required = decodePaymentRequired(unpaid.headers.get("payment-required"));
    let res = await fetch(`${BASE}${QUERY}`, { headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) } });
    let text = await res.text();
    assert.notEqual(res.status, 200);
    assert.equal(text.includes("snipe_tax_exempt_wallets"), false);

    mode = "ok";
    unpaid = await fetch(`${BASE}${QUERY}`);
    required = decodePaymentRequired(unpaid.headers.get("payment-required"));
    const header = v2Header(required.accepts[0]);
    const first = await fetch(`${BASE}${QUERY}`, { headers: { "PAYMENT-SIGNATURE": header } });
    assert.equal(first.status, 200, await first.clone().text());
    const replay = await fetch(`${BASE}${QUERY}`, { headers: { "PAYMENT-SIGNATURE": header } });
    const replayText = await replay.text();
    assert.equal(replay.status, 402);
    assert.equal(replayText.includes("snipe_tax_exempt_wallets"), false);

    mode = "settle-timeout";
    unpaid = await fetch(`${BASE}${QUERY}`);
    required = decodePaymentRequired(unpaid.headers.get("payment-required"));
    res = await fetch(`${BASE}${QUERY}`, { headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) } });
    text = await res.text();
    assert.notEqual(res.status, 200);
    assert.equal(text.includes("snipe_tax_exempt_wallets"), false);
    mode = "ok";
  });
});

describe("insider-check budget exhaustion on the paid route", () => {
  let budgetChild;
  let budgetFacilitator;
  const budgetPort = 14063;
  const budgetFacilitatorPort = 14064;
  const budgetBase = `http://127.0.0.1:${budgetPort}`;

  before(async () => {
    budgetFacilitator = http.createServer(async (req, res) => {
      const url = new URL(req.url, `http://127.0.0.1:${budgetFacilitatorPort}`);
      res.writeHead(200, { "content-type": "application/json" });
      if (url.pathname === "/supported") {
        res.end(JSON.stringify({ kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }], extensions: [], signers: {} }));
        return;
      }
      if (url.pathname === "/verify") {
        res.end(JSON.stringify({ isValid: true, payer: "0x1111111111111111111111111111111111111111" }));
        return;
      }
      res.end(JSON.stringify({ success: true, transaction: "0x" + "cd".repeat(32), network: "eip155:8453", payer: "0x1111111111111111111111111111111111111111" }));
    });
    await new Promise((resolve) => budgetFacilitator.listen(budgetFacilitatorPort, "127.0.0.1", resolve));
    budgetChild = spawn(process.execPath, ["server.mjs"], {
      cwd: new URL("..", import.meta.url),
      env: {
        ...process.env,
        PORT: String(budgetPort),
        CDP_API_KEY_ID: "",
        CDP_API_KEY_SECRET: "",
        PAYAI_FACILITATOR_URL: `http://127.0.0.1:${budgetFacilitatorPort}`,
        X402_INSIDER_RPC_DAILY: "0",
        X402_SKIP_PREWARM: "1",
      },
      stdio: "ignore",
    });
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`${budgetBase}/health`);
        if (res.ok) break;
      } catch {
        // starting
      }
      await delay(150);
    }
  });

  after(() => {
    budgetChild?.kill("SIGTERM");
    budgetFacilitator?.close();
  });

  it("returns 429 and no insider report when the daily budget is exhausted", async () => {
    const unpaid = await fetch(`${budgetBase}${QUERY}`);
    assert.equal(unpaid.status, 402);
    const required = decodePaymentRequired(unpaid.headers.get("payment-required"));
    const res = await fetch(`${budgetBase}${QUERY}`, { headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) } });
    const text = await res.text();
    assert.equal(res.status, 429);
    assert.equal(text.includes("snipe_tax_exempt_wallets"), false);
  });
});
