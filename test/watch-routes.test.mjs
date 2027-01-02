import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { buildWatchAnswer, parseWatchQuery } from "../watch.mjs";
import { approvalCheck, parseApprovalQuery } from "../approval-check.mjs";

const ROOT = new URL("..", import.meta.url);
const PORT = 18771;
const BASE = `http://127.0.0.1:${PORT}`;

describe("watch and approval-check logic", () => {
  it("builds a watch answer from stored history", () => {
    const parsed = parseWatchQuery({
      chain: "base",
      addresses: "0x1111111111111111111111111111111111111111",
      changes_since: "2026-12-31T00:00:00.000Z",
    });
    assert.equal(parsed.ok, true);
    const answer = buildWatchAnswer(parsed, {
      tokens: {
        "base:0x1111111111111111111111111111111111111111": {
          first_rating: "LOW_RISK",
          turned_hostile: true,
          last_scan_status: "ok",
          rechecked_at: "2027-01-01T00:00:00.000Z",
          events: [
            {
              kind: "sell_failed",
              at: "2027-01-01T00:00:00.000Z",
              proof: "https://basescan.org/tx/0xabc",
              detail: "Sell simulation failed on re-check.",
              status: "observed",
            },
          ],
        },
      },
    });
    assert.equal(answer.results[0].turned_hostile, true);
    assert.equal(answer.results[0].changes_since[0].what, "sell_failed");
    assert.equal(JSON.stringify(answer).includes("SAFE"), false);
  });

  it("flags an unlimited approval to an unknown spender", async () => {
    const parsed = parseApprovalQuery({
      chain: "base",
      token: "0x1111111111111111111111111111111111111111",
      spender: "0x2222222222222222222222222222222222222222",
      amount: "unlimited",
      permit: JSON.stringify({ value: (2n ** 256n - 1n).toString() }),
    });
    const answer = await approvalCheck(parsed, {
      getCode: async () => "0x6000",
      getNonce: async () => "0x0",
    });
    assert.equal(answer.risk_level, "HIGH_RISK");
    assert.equal(answer.reasons.some((row) => /Unlimited amount/.test(row)), true);
    assert.equal(JSON.stringify(answer).includes("SAFE"), false);
  });
});

describe("enabled watch routes", () => {
  let child;
  it("returns 402 at 5000 atomic USDC and lists both routes", async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: { ...process.env, PORT: String(PORT), X402_PREWARM: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const started = Date.now();
    while (Date.now() - started < 8000) {
      try {
        const health = await fetch(`${BASE}/health`);
        if (health.ok) break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    const watch = await fetch(`${BASE}/watch?chain=base&addresses=0x1111111111111111111111111111111111111111`);
    assert.equal(watch.status, 402);
    const watchPay = JSON.parse(Buffer.from(watch.headers.get("payment-required"), "base64").toString("utf8"));
    assert.equal(watchPay.accepts[0].amount, "5000");
    const approval = await fetch(`${BASE}/approval-check?chain=base&token=0x1111111111111111111111111111111111111111&spender=0x2222222222222222222222222222222222222222&amount=1`);
    assert.equal(approval.status, 402);
    const approvalPay = JSON.parse(Buffer.from(approval.headers.get("payment-required"), "base64").toString("utf8"));
    assert.equal(approvalPay.accepts[0].amount, "5000");
    const wellKnown = await (await fetch(`${BASE}/.well-known/x402`)).json();
    assert.equal(wellKnown.resources.length, 18);
    assert.equal(wellKnown.resources.some((row) => row.path === "/watch"), true);
    assert.equal(wellKnown.resources.some((row) => row.path === "/approval-check"), true);
    child.kill("SIGTERM");
  });
});
