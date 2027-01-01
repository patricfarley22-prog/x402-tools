import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createPaymentReplayGuard,
  paymentReplayKeyFromPayload,
  wrapFacilitatorWithPaymentGuard,
} from "../payment-guard.mjs";
import { reconcileDay, countPaymentsForDay } from "../payment-reconciliation.mjs";
import { createTrialAbuseGuard, runAsUnpaid } from "../rpc-budget.mjs";
import { chainRpcUrls, EVM_CHAINS, solanaRpcUrls } from "../onchain.mjs";

describe("payment replay guard", () => {
  it("blocks a settled nonce and an in-flight nonce", () => {
    const guard = createPaymentReplayGuard();
    const payload = { payload: { authorization: { nonce: "0xabc" } } };
    const key = paymentReplayKeyFromPayload(payload);
    assert.equal(guard.begin(key).ok, true);
    assert.equal(guard.begin(key).reason, "in_flight");
    guard.succeed(key);
    assert.equal(guard.begin(key).reason, "replay");
  });

  it("releases the key when settle fails so a later retry can proceed", async () => {
    const guard = createPaymentReplayGuard();
    const facilitator = {
      async getSupported() {
        return { kinds: [] };
      },
      async verify() {
        return { isValid: true };
      },
      async settle() {
        return { success: false, errorReason: "nope" };
      },
    };
    const wrapped = wrapFacilitatorWithPaymentGuard(facilitator, guard, { timeoutMs: 200 });
    const payload = { payload: { authorization: { nonce: "0xdef" } } };
    const first = await wrapped.settle(payload, { network: "eip155:8453" });
    assert.equal(first.success, false);
    facilitator.settle = async () => ({ success: true, transaction: "0x1" });
    const second = await wrapped.settle(payload, { network: "eip155:8453" });
    assert.equal(second.success, true);
  });
});

describe("answers vs payments", () => {
  it("alerts only when answers sent exceed payments received", () => {
    assert.equal(reconcileDay({ day: "2026-12-31", answersSent: 2, paymentsReceived: 3, coverage: { complete: true } }).status, "ok");
    assert.equal(reconcileDay({ day: "2026-12-31", answersSent: 2, paymentsReceived: 3, coverage: { complete: false } }).status, "incomplete");
    assert.equal(reconcileDay({ day: "2026-12-31", answersSent: 4, paymentsReceived: 3, coverage: { complete: true } }).status, "alert");
    assert.equal(
      countPaymentsForDay("2026-12-31", [
        { day: "2026-12-31" },
        { at: "2026-12-30T00:00:00.000Z" },
      ]),
      1
    );
  });
});

describe("trial abuse guard", () => {
  it("caps concurrency and daily trial budget without touching paid RPC context", () => {
    const guard = createTrialAbuseGuard({ globalDailyLimit: 2, concurrencyLimit: 1, rpcDailyPerChain: 1 });
    assert.equal(guard.beginTrial().allowed, true);
    assert.equal(guard.beginTrial().reason, "concurrency");
    guard.endTrial();
    assert.equal(guard.beginTrial().allowed, true);
    guard.endTrial();
    assert.equal(guard.beginTrial().reason, "daily_budget");
    const unpaid = runAsUnpaid(() => guard.consumeUnpaidRpc("base"));
    assert.equal(unpaid.allowed, true);
    const unpaidAgain = runAsUnpaid(() => guard.consumeUnpaidRpc("base"));
    assert.equal(unpaidAgain.allowed, false);
    assert.equal(guard.consumeUnpaidRpc("base").allowed, true);
  });
});

describe("RPC order", () => {
  it("keeps 1rpc last and lists at least two RPCs per chain", () => {
    for (const chain of Object.keys(EVM_CHAINS)) {
      const urls = chainRpcUrls(chain);
      assert.equal(urls.length >= 2, true, chain);
      const lastResort = urls.filter((url) => url.includes("1rpc.io"));
      if (lastResort.length) assert.equal(urls.at(-1).includes("1rpc.io"), true, chain);
    }
    assert.equal(solanaRpcUrls().length >= 2, true);
    assert.equal(JSON.stringify(EVM_CHAINS).includes("cloudflare-eth.com"), false);
  });
});
