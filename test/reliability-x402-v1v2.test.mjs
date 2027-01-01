import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import {
  createFallbackFacilitator,
  decodePaymentHeader,
  encodePaymentHeader,
  paymentExplanation,
  validateV1PaymentPayload,
  verifyAndSettleWithFallback,
} from "../payment-compat.mjs";
import { chainRpcUrls, EVM_CHAINS, PRETRADE_CHAINS, solanaRpcUrls } from "../onchain.mjs";

const ROOT = new URL("..", import.meta.url);
const APP_PORT = 14051;
const PAYAI_PORT = 14052;
const CDP_PORT = 14053;
const RPC_PORT = 14054;
const RPC_APP_PORT = 14055;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const RPC_BASE = `http://127.0.0.1:${RPC_APP_PORT}`;
const WETH = "0x4200000000000000000000000000000000000006";
const SOL_MINT = "So11111111111111111111111111111111111111112";
const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";

let appChild;
let rpcAppChild;
let payaiServer;
let cdpServer;
let rpcServer;
const facilitatorHits = { cdp: [], payai: [] };
let cdpMode = "ok";
let payaiMode = "ok";

function decodePaymentRequired(header) {
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function startFacilitator({ port, name, modeRef }) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (req.method === "GET" && url.pathname === "/supported") {
      json(res, 200, {
        kinds: [
          { x402Version: 2, scheme: "exact", network: "eip155:8453" },
          { x402Version: 1, scheme: "exact", network: "base" },
        ],
        extensions: [],
        signers: {},
      });
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    facilitatorHits[name].push({ path: url.pathname, version: body.x402Version || body.paymentPayload?.x402Version });
    const mode = typeof modeRef === "function" ? modeRef() : "ok";
    if (mode === "down") {
      json(res, 503, { error: "facilitator unavailable" });
      return;
    }
    if (mode === "reject-v1" && Number(body.x402Version || body.paymentPayload?.x402Version) === 1) {
      json(res, 400, { isValid: false, invalidReason: "v1_unsupported" });
      return;
    }
    if (url.pathname === "/verify") {
      json(res, 200, { isValid: true, payer: "0x1111111111111111111111111111111111111111" });
      return;
    }
    if (url.pathname === "/settle") {
      if (mode === "settle-fail") {
        json(res, 200, { success: false, errorReason: "settle_failed" });
        return;
      }
      if (mode === "settle-timeout") {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      json(res, 200, {
        success: true,
        payer: "0x1111111111111111111111111111111111111111",
        transaction: "0x" + "ab".repeat(32),
        network: Number(body.x402Version) === 1 ? "base" : "eip155:8453",
      });
      return;
    }
    json(res, 404, { error: "not found" });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

function startRpcThrottle(port) {
  const server = http.createServer((_req, res) => {
    res.writeHead(429, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "rate limited" }));
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function waitForReady(base) {
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return;
    } catch {
      // still starting
    }
    await delay(150);
  }
  throw new Error(`server did not start at ${base}`);
}

let nonceCounter = 1;
function nextNonce() {
  nonceCounter += 1;
  return "0x" + nonceCounter.toString(16).padStart(64, "0");
}

function v1Header(nonce = nextNonce()) {
  return encodePaymentHeader({
    x402Version: 1,
    scheme: "exact",
    network: "base",
    payload: {
      signature: "0x" + "11".repeat(65),
      authorization: {
        from: "0x1111111111111111111111111111111111111111",
        to: PAY_TO,
        value: "2000",
        validAfter: "0",
        validBefore: "1999999999",
        nonce,
      },
    },
  });
}

function v2Header(accepted, nonce = nextNonce()) {
  return encodePaymentHeader({
    x402Version: 2,
    accepted,
    payload: {
      signature: "0x" + "11".repeat(65),
      authorization: {
        from: "0x1111111111111111111111111111111111111111",
        to: PAY_TO,
        value: accepted.amount || accepted.maxAmountRequired || "2000",
        validAfter: "0",
        validBefore: "1999999999",
        nonce,
      },
    },
  });
}

async function unpaidGas() {
  const res = await fetch(`${BASE}/gas?chain=base`);
  assert.equal(res.status, 402);
  return decodePaymentRequired(res.headers.get("payment-required"));
}

describe("x402 v1/v2 helpers", () => {
  it("validates v1 payloads and writes a factual 402 explanation", () => {
    assert.equal(validateV1PaymentPayload({ x402Version: 1, scheme: "exact", network: "base", payload: {} }).ok, true);
    assert.equal(validateV1PaymentPayload({ x402Version: 1, scheme: "exact", network: "eip155:8453", payload: {} }).ok, true);
    assert.equal(validateV1PaymentPayload({ x402Version: 2, scheme: "exact", network: "base", payload: {} }).ok, false);
    const unpaid = paymentExplanation({ path: "/pre-trade" });
    assert.match(unpaid, /PAYMENT-SIGNATURE/);
    assert.match(unpaid, /X-PAYMENT/);
    assert.match(unpaid, /eip155:8453/);
    assert.match(unpaid, /trial=true/);
    assert.equal(unpaid.includes('"SAFE"') || /\bSAFE\b/.test(unpaid), false);
    const exhausted = paymentExplanation({
      path: "/pre-trade",
      trialExhausted: true,
      resetUtc: "2026-12-27T00:00:00.000Z",
    });
    assert.match(exhausted, /exhausted/);
    assert.match(exhausted, /2026-12-27T00:00:00.000Z/);
  });

  it("falls back to the second facilitator on primary 503", async () => {
    const primary = {
      async verify() {
        const err = new Error("Facilitator verify failed (503)");
        err.status = 503;
        throw err;
      },
      async settle() {
        const err = new Error("Facilitator settle failed (503)");
        err.status = 503;
        throw err;
      },
    };
    const fallback = {
      async verify() {
        return { isValid: true, payer: "0xabc" };
      },
      async settle() {
        return { success: true, transaction: "0xdef", network: "eip155:8453" };
      },
    };
    const wrapped = createFallbackFacilitator([primary, fallback]);
    const verified = await wrapped.verify({ x402Version: 2 }, { scheme: "exact" });
    assert.equal(verified.isValid, true);
    const settled = await wrapped.settle({ x402Version: 2 }, { scheme: "exact" });
    assert.equal(settled.success, true);
    const v1 = await verifyAndSettleWithFallback({
      clients: [
        {
          async verify() {
            const err = new Error("v1 unsupported");
            err.status = 400;
            throw err;
          },
          async settle() {
            throw new Error("no");
          },
        },
        fallback,
      ],
      payload: { x402Version: 1 },
      requirements: { scheme: "exact", network: "base" },
      allowV1RejectFallback: true,
    });
    assert.equal(v1.ok, true);
    assert.equal(v1.facilitatorIndex, 1);
  });

  it("lists at least two free public RPC URLs for every supported chain", () => {
    for (const chain of PRETRADE_CHAINS) {
      const urls = chain === "solana" ? solanaRpcUrls() : chainRpcUrls(chain);
      assert.equal(urls.length >= 2, true, `${chain} needs primary + fallback RPC`);
      assert.equal(urls.every((url) => /^https?:\/\//.test(url)), true);
    }
    assert.equal(Boolean(EVM_CHAINS.base.rpc), true);
  });
});

describe("HTTP x402 v1/v2 settlement and 402 messages", () => {
  before(async () => {
    payaiServer = await startFacilitator({ port: PAYAI_PORT, name: "payai", modeRef: () => payaiMode });
    cdpServer = await startFacilitator({ port: CDP_PORT, name: "cdp", modeRef: () => cdpMode });
    appChild = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: {
        ...process.env,
        PORT: String(APP_PORT),
        CDP_API_KEY_ID: "cdp-test-id",
        CDP_API_KEY_SECRET: "cdp-test-secret",
        CDP_FACILITATOR_URL: `http://127.0.0.1:${CDP_PORT}`,
        PAYAI_FACILITATOR_URL: `http://127.0.0.1:${PAYAI_PORT}`,
        X402_SETTLE_TIMEOUT_MS: "400",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady(BASE);
  });

  after(() => {
    if (appChild && !appChild.killed) appChild.kill("SIGTERM");
    payaiServer?.close();
    cdpServer?.close();
  });

  it("returns a one-line 402 message and keeps the payment-required header", async () => {
    const res = await fetch(`${BASE}/gas?chain=base`);
    assert.equal(res.status, 402);
    assert.ok(res.headers.get("payment-required"));
    const body = await res.json();
    assert.equal(body.error, "Payment required");
    assert.match(body.message, /\$0\.002/);
    assert.match(body.message, /PAYMENT-SIGNATURE/);
    assert.match(body.message, /X-PAYMENT/);
    assert.match(body.message, /eip155:8453/);
    const pre = await fetch(`${BASE}/pre-trade?chain=base&address=${WETH}`);
    const preBody = await pre.json();
    assert.match(preBody.message, /trial=true/);
  });

  it("returns a distinct 402 message after the 3/day trial quota is exhausted", async () => {
    const ip = "203.0.113.90";
    const url = `${BASE}/pre-trade?trial=true&chain=base&address=${WETH}`;
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(url, { headers: { "x-forwarded-for": ip } });
      assert.equal(res.status, 200);
    }
    const fourth = await fetch(url, { headers: { "x-forwarded-for": ip } });
    assert.equal(fourth.status, 402);
    assert.ok(fourth.headers.get("payment-required"));
    const body = await fourth.json();
    assert.equal(body.trialExhausted, true);
    assert.match(body.message, /exhausted/);
    assert.match(body.message, /PAYMENT-SIGNATURE/);
    assert.match(body.message, /X-PAYMENT/);
  });

  it("settles v2 PAYMENT-SIGNATURE through CDP primary", async () => {
    cdpMode = "ok";
    facilitatorHits.cdp = [];
    facilitatorHits.payai = [];
    const required = await unpaidGas();
    const res = await fetch(`${BASE}/gas?chain=base`, {
      headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) },
    });
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(facilitatorHits.cdp.some((hit) => hit.path === "/verify" || hit.path === "/settle"), true);
    assert.equal(facilitatorHits.payai.some((hit) => hit.path === "/verify" || hit.path === "/settle"), false);
  });

  it("falls back from CDP to PayAI for v2 when CDP returns 503", async () => {
    cdpMode = "down";
    facilitatorHits.cdp = [];
    facilitatorHits.payai = [];
    const required = await unpaidGas();
    const res = await fetch(`${BASE}/gas?chain=base`, {
      headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) },
    });
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(facilitatorHits.cdp.length > 0, true);
    assert.equal(facilitatorHits.payai.some((hit) => hit.path === "/verify" || hit.path === "/settle"), true);
    cdpMode = "ok";
  });

  it("settles v1 X-PAYMENT and returns X-PAYMENT-RESPONSE", async () => {
    cdpMode = "ok";
    facilitatorHits.cdp = [];
    facilitatorHits.payai = [];
    const res = await fetch(`${BASE}/gas?chain=base`, {
      headers: { "X-PAYMENT": v1Header() },
    });
    assert.equal(res.status, 200, await res.clone().text());
    assert.ok(res.headers.get("x-payment-response"));
    const decoded = decodePaymentHeader(res.headers.get("x-payment-response"));
    assert.equal(decoded.success, true);
  });

  it("falls back to PayAI v1 when CDP rejects v1", async () => {
    cdpMode = "reject-v1";
    facilitatorHits.cdp = [];
    facilitatorHits.payai = [];
    const res = await fetch(`${BASE}/gas?chain=base`, {
      headers: { "X-PAYMENT": v1Header() },
    });
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(facilitatorHits.cdp.length > 0, true);
    assert.equal(facilitatorHits.payai.some((hit) => hit.path === "/verify" || hit.path === "/settle"), true);
    cdpMode = "ok";
  });

  it("forwards X-PAYMENT through remote MCP tools/call", async () => {
    cdpMode = "ok";
    const res = await fetch(`${BASE}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "X-PAYMENT": v1Header(),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "x402_gas", arguments: { chain: "base" } },
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const payload = JSON.parse(body.result.content[0].text);
    assert.equal(payload.ok, true);
    assert.equal(payload.paid, true);
  });

  it("returns no paid data when settle fails", async () => {
    cdpMode = "settle-fail";
    payaiMode = "settle-fail";
    const required = await unpaidGas();
    const res = await fetch(`${BASE}/gas?chain=base`, {
      headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) },
    });
    const text = await res.text();
    assert.notEqual(res.status, 200);
    assert.equal(text.includes("gasPriceGwei") || text.includes("gasPriceWei"), false);
    cdpMode = "ok";
    payaiMode = "ok";
  });

  it("returns no paid data when settle times out", async () => {
    cdpMode = "settle-timeout";
    payaiMode = "settle-timeout";
    const required = await unpaidGas();
    const res = await fetch(`${BASE}/gas?chain=base`, {
      headers: { "PAYMENT-SIGNATURE": v2Header(required.accepts[0]) },
    });
    const text = await res.text();
    assert.notEqual(res.status, 200);
    assert.equal(text.includes("gasPriceGwei") || text.includes("gasPriceWei"), false);
    cdpMode = "ok";
    payaiMode = "ok";
  });

  it("rejects a replayed payment without returning paid data", async () => {
    cdpMode = "ok";
    const required = await unpaidGas();
    const header = v2Header(required.accepts[0]);
    const first = await fetch(`${BASE}/gas?chain=base`, {
      headers: { "PAYMENT-SIGNATURE": header },
    });
    assert.equal(first.status, 200, await first.clone().text());
    const replay = await fetch(`${BASE}/gas?chain=base`, {
      headers: { "PAYMENT-SIGNATURE": header },
    });
    const text = await replay.text();
    assert.equal(replay.status, 402);
    assert.equal(text.includes("gasPriceGwei") || text.includes("gasPriceWei"), false);
    assert.match(text, /already used|still settling|Payment required/i);
  });
});

describe("all-chain RPC throttle degrades /pre-trade", () => {
  before(async () => {
    rpcServer = await startRpcThrottle(RPC_PORT);
    const rpcUrl = `http://127.0.0.1:${RPC_PORT}`;
    rpcAppChild = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: {
        ...process.env,
        PORT: String(RPC_APP_PORT),
        CDP_API_KEY_ID: "",
        CDP_API_KEY_SECRET: "",
        PAYAI_FACILITATOR_URL: `http://127.0.0.1:${PAYAI_PORT}`,
        BASE_RPC_URL: rpcUrl,
        BASE_RPC_FALLBACKS: rpcUrl,
        ETH_RPC_URL: rpcUrl,
        ETH_RPC_FALLBACKS: rpcUrl,
        BSC_RPC_URL: rpcUrl,
        BSC_RPC_FALLBACKS: rpcUrl,
        ARBITRUM_RPC_URL: rpcUrl,
        ARBITRUM_RPC_FALLBACKS: rpcUrl,
        POLYGON_RPC_URL: rpcUrl,
        POLYGON_RPC_FALLBACKS: rpcUrl,
        ROBINHOOD_RPC_URL: rpcUrl,
        ROBINHOOD_RPC_FALLBACKS: rpcUrl,
        INK_RPC_URL: rpcUrl,
        INK_RPC_FALLBACKS: rpcUrl,
        SOLANA_RPC_URL: rpcUrl,
        SOLANA_RPC_FALLBACKS: rpcUrl,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady(RPC_BASE);
  });

  after(() => {
    if (rpcAppChild && !rpcAppChild.killed) rpcAppChild.kill("SIGTERM");
    rpcServer?.close();
  });

  it("returns HTTP 200 INSUFFICIENT_DATA when every chain RPC returns 429", async () => {
    const cases = [
      ["base", WETH],
      ["ethereum", "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"],
      ["bsc", "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c"],
      ["arbitrum", "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1"],
      ["polygon", "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270"],
      ["solana", SOL_MINT],
      ["robinhood", "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73"],
      ["ink", "0x4200000000000000000000000000000000000006"],
    ];
    for (const [index, [chain, address]] of cases.entries()) {
      const res = await fetch(
        `${RPC_BASE}/pre-trade?trial=true&chain=${chain}&address=${address}`,
        { headers: { "x-forwarded-for": `203.0.113.${100 + index}` } }
      );
      const text = await res.text();
      assert.equal(res.status, 200, `${chain} -> ${res.status} ${text.slice(0, 240)}`);
      const body = JSON.parse(text);
      assert.equal(body.verdict_rating, "INSUFFICIENT_DATA", chain);
      assert.equal(body.verdict.rating, "INSUFFICIENT_DATA", chain);
      assert.equal(Array.isArray(body.not_checked) && body.not_checked.length > 0, true, chain);
      assert.equal(["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"].includes(body.verdict_rating), true);
      assert.equal(body.verdict_rating === "SAFE" || body.verdict?.rating === "SAFE", false);
    }
  });
});
