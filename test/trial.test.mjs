import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { clientIp, createTrialLimiter, hashClientId, nextUtcResetIso, utcDayStamp, wantsTrial } from "../trial.mjs";

const PORT = 14026;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const WETH = "0x4200000000000000000000000000000000000006";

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

describe("trial limiter", () => {
  it("allows 3 UTC-day calls per IP and then exhausts", () => {
    const limiter = createTrialLimiter({ limit: 3, maxKeys: 8 });
    assert.equal(limiter.consume("1.1.1.1").allowed, true);
    assert.equal(limiter.consume("1.1.1.1").remaining, 1);
    assert.equal(limiter.consume("1.1.1.1").remaining, 0);
    const fourth = limiter.consume("1.1.1.1");
    assert.equal(fourth.allowed, false);
    assert.equal(fourth.remaining, 0);
    assert.equal(limiter.consume("2.2.2.2").allowed, true);
  });

  it("stores only salted SHA-256 hashes and never retains raw IPs", () => {
    const limiter = createTrialLimiter({ limit: 3, maxKeys: 8 });
    limiter.consume("203.0.113.9");
    const keys = limiter.keys();
    assert.equal(keys.length, 1);
    assert.equal(keys[0].includes("203.0.113.9"), false);
    assert.match(keys[0], /^[a-f0-9]{64}$/);
    assert.equal(keys[0], hashClientId("203.0.113.9"));
    assert.notEqual(hashClientId("203.0.113.9"), hashClientId("203.0.113.10"));
  });

  it("evicts oldest keys when the map exceeds maxKeys", () => {
    const limiter = createTrialLimiter({ limit: 3, maxKeys: 3 });
    limiter.consume("a");
    limiter.consume("b");
    limiter.consume("c");
    limiter.consume("d");
    assert.equal(limiter.size() <= 3, true);
  });

  it("keys the quota on True-Client-IP or the left-most forwarded address", () => {
    assert.equal(
      clientIp({
        headers: {
          "true-client-ip": "203.0.113.44",
          "x-forwarded-for": "198.51.100.9, 10.0.0.8",
        },
        ip: "10.0.0.8",
        socket: { remoteAddress: "10.0.0.8" },
      }),
      "203.0.113.44"
    );
    assert.equal(
      clientIp({
        headers: { "x-forwarded-for": "203.0.113.45, 10.0.0.8" },
        ip: "10.0.0.8",
        socket: { remoteAddress: "10.0.0.8" },
      }),
      "203.0.113.45"
    );
    assert.equal(clientIp({ headers: { "x-forwarded-for": "::ffff:203.0.113.46, 10.0.0.8" } }), "203.0.113.46");
    assert.equal(clientIp({ headers: {}, ip: "10.0.0.8", socket: { remoteAddress: "10.0.0.8" } }), "unknown");
  });

  it("detects trial query and header without treating a bare request as trial", () => {
    assert.equal(wantsTrial({ query: {}, headers: {} }), false);
    assert.equal(wantsTrial({ query: { trial: "true" }, headers: {} }), true);
    assert.equal(wantsTrial({ query: {}, headers: { "x-trial": "true" } }), true);
    assert.match(utcDayStamp(new Date("2026-12-25T23:00:00.000Z")), /2026-12-25/);
    assert.equal(nextUtcResetIso(new Date("2026-12-25T23:00:00.000Z")), "2026-12-26T00:00:00.000Z");
  });
});

describe("live /pre-trade trial quota", () => {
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

  it("keeps default unpaid GET /pre-trade on HTTP 402", async () => {
    const res = await fetch(`${BASE}/pre-trade?chain=base&address=${WETH}`);
    assert.equal(res.status, 402);
    const payload = decodePaymentRequired(res.headers.get("payment-required"));
    assert.equal(payload.x402Version, 2);
    const body = await res.json();
    assert.equal(body.trialExhausted, undefined);
  });

  it("serves 3 trial calls then returns 402 with trialExhausted", async () => {
    const ip = "203.0.113.50";
    const url = `${BASE}/pre-trade?trial=true&chain=base&address=${WETH}`;
    for (let i = 1; i <= 3; i += 1) {
      const res = await fetch(url, { headers: { "x-forwarded-for": ip } });
      assert.equal(res.status, 200, `trial call ${i} status`);
      const body = await res.json();
      assert.ok(["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"].includes(body.verdict.rating));
      assert.ok(["high", "medium", "low"].includes(body.verdict.confidence));
      assert.equal(Array.isArray(body.verdict.reasons), true);
      assert.equal(
        body.verdict.disclaimer,
        "Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety."
      );
      assert.equal(body.trial.limit, 3);
      assert.equal(body.trial.remaining, 3 - i);
      assert.ok(body.trial.resetUtc);
    }
    const fourth = await fetch(url, { headers: { "x-forwarded-for": ip } });
    assert.equal(fourth.status, 402);
    assert.ok(fourth.headers.get("payment-required"));
    const exhausted = await fourth.json();
    assert.equal(exhausted.trialExhausted, true);
    assert.equal(exhausted.trial.remaining, 0);
    assert.equal(exhausted.trial.limit, 3);

    const unpaid = await fetch(`${BASE}/pre-trade?chain=base&address=${WETH}`, { headers: { "x-forwarded-for": ip } });
    assert.equal(unpaid.status, 402);
  });

  it("accepts X-Trial: true and documents the trial in discovery files", async () => {
    const res = await fetch(`${BASE}/pre-trade?chain=base&address=${WETH}`, {
      headers: { "x-trial": "true", "x-forwarded-for": "203.0.113.51" },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.trial.limit, 3);
    const llms = await (await fetch(`${BASE}/llms.txt`)).text();
    assert.match(llms, /trial=true/);
    assert.match(llms, /\/mcp/);
    const spec = await (await fetch(`${BASE}/openapi.json`)).json();
    assert.equal(spec.info.version, "1.13.0");
    assert.ok(spec.paths["/mcp"]);
    assert.ok(spec.paths["/.well-known/agent.json"]);
    const html = await (await fetch(`${BASE}/`, { headers: { accept: "text/html" } })).text();
    assert.match(html, /trial=true/);
    assert.match(html, /\/mcp/);
  });
});
