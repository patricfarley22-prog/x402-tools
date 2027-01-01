import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { attachReceipt, canonicalizeJcs, publicKeyInfo, verifyReceipt } from "../receipts.mjs";

function testEnv() {
  const { privateKey } = generateKeyPairSync("ed25519");
  return {
    RECEIPT_SIGNING_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
    RECEIPT_SIGNING_KEY_CREATED: "2027-01-01",
  };
}

describe("receipt signatures", () => {
  it("round-trips a signed result and rejects a tampered result", () => {
    const env = testEnv();
    const signed = attachReceipt(
      { verdict_rating: "LOW_RISK", chain: "base", metrics_url: "/metrics" },
      { env, now: new Date("2027-01-01T00:00:00.000Z"), scanId: "scan-test-1" }
    );
    assert.equal(signed.receipt.signed, true);
    assert.equal(signed.receipt.alg, "Ed25519");
    assert.equal(verifyReceipt({ receipt: signed.receipt, result: signed, env }).valid, true);
    const tampered = { ...signed, verdict_rating: "HIGH_RISK" };
    assert.equal(verifyReceipt({ receipt: signed.receipt, result: tampered, env }).valid, false);
    assert.equal(canonicalizeJcs({ b: 1, a: 2 }), '{"a":2,"b":1}');
  });

  it("leaves the result usable when the signing key is not configured", () => {
    const body = attachReceipt({ verdict_rating: "LOW_RISK" }, { env: {} });
    assert.deepEqual(body.receipt, { signed: false, reason: "signing key not configured" });
    assert.equal(publicKeyInfo({}).configured, false);
  });
});

describe("receipt HTTP endpoints", () => {
  const PORT = 14140;
  const BASE = `http://127.0.0.1:${PORT}`;
  const env = testEnv();
  let child;
  let logs = "";

  before(async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: {
        ...process.env,
        PORT: String(PORT),
        CDP_API_KEY_ID: "",
        CDP_API_KEY_SECRET: "",
        X402_PREWARM: "0",
        X402_FUNNEL_LIVE: "0",
        RECEIPT_SIGNING_KEY: env.RECEIPT_SIGNING_KEY,
        RECEIPT_SIGNING_KEY_CREATED: env.RECEIPT_SIGNING_KEY_CREATED,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => {
      logs += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      logs += chunk.toString("utf8");
    });
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`${BASE}/health`);
        if (res.ok) return;
      } catch {
        // still starting
      }
      await delay(150);
    }
    throw new Error("server did not start");
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
  });

  it("signs trial results, publishes only the public key, and rate-limits /verify", async () => {
    const trial = await fetch(
      `${BASE}/pre-trade?trial=true&chain=base&address=0x4200000000000000000000000000000000000006`,
      { headers: { "x-forwarded-for": "203.0.113.141" } }
    );
    assert.equal(trial.status, 200);
    const body = await trial.json();
    assert.equal(body.receipt.signed, true);
    assert.equal(typeof body.receipt.signature, "string");

    const published = await (await fetch(`${BASE}/.well-known/x402-tools-signing-key`)).json();
    assert.equal(published.configured, true);
    assert.equal(published.alg, "Ed25519");
    assert.equal(JSON.stringify(published).includes("PRIVATE KEY"), false);
    assert.equal(JSON.stringify(body).includes("PRIVATE KEY"), false);
    assert.equal(logs.includes("PRIVATE KEY"), false);
    assert.equal(logs.includes(env.RECEIPT_SIGNING_KEY), false);

    const verified = await fetch(`${BASE}/verify`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.142" },
      body: JSON.stringify({ receipt: body.receipt, result: body }),
    });
    assert.equal(verified.status, 200);
    assert.equal((await verified.json()).valid, true);

    let lastStatus = 200;
    for (let i = 0; i < 31; i += 1) {
      const res = await fetch(`${BASE}/verify`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.143" },
        body: JSON.stringify({ receipt: body.receipt, result: body }),
      });
      lastStatus = res.status;
    }
    assert.equal(lastStatus, 429);
  });
});
