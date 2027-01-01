import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { PAID_CHECK_INCLUDES } from "../paid-check.mjs";
import { loadSelfTestWallets, isSelfTestWallet } from "../self-test-wallets.mjs";
import {
  LAST_7D_MS,
  LAST_30D_MS,
  createFunnelStats,
  hashTrialUser,
  recordSettledPayer,
  recordTrialUser,
  snapshotConversionFunnel,
  snapshotFunnelStats,
} from "../stats.mjs";

const PORT = 14027;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const WETH = "0x4200000000000000000000000000000000000006";
const OUTSIDE = "0x1111111111111111111111111111111111111111";
const SELF_TEST = "0xe232a31052363e22737a057853cd3a38a1c5373e";
const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";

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

function assertPaidCheckIncludes(value) {
  assert.deepEqual(value, PAID_CHECK_INCLUDES);
  const joined = value.join(" ").toLowerCase();
  assert.match(joined, /sell and honeypot simulation/);
  assert.match(joined, /deployer history/);
  assert.match(joined, /lp lock or burn/);
  assert.match(joined, /robinhood/);
  assert.equal(/\bsafe\b/.test(joined), false);
  assert.equal(joined.includes("guaranteed"), false);
}

describe("self-test wallet config", () => {
  it("loads the committed wallets case-insensitively and merges SELF_TEST_WALLETS", () => {
    const wallets = loadSelfTestWallets({ envValue: "0x2222222222222222222222222222222222222222" });
    assert.equal(isSelfTestWallet("0xE232A31052363e22737A057853CD3A38a1C5373e", wallets), true);
    assert.equal(isSelfTestWallet("0x859356e04f08c0b575996b5826c5f294b6fe454c", wallets), true);
    assert.equal(isSelfTestWallet(PAY_TO, wallets), true);
    assert.equal(isSelfTestWallet("0x2222222222222222222222222222222222222222", wallets), true);
    assert.equal(isSelfTestWallet(OUTSIDE, wallets), false);
  });
});

describe("conversion funnel windows", () => {
  it("splits outside and self-test wallets and counts 2+ calls and 2+ UTC days", () => {
    const stats = createFunnelStats(Date.parse("2026-12-01T00:00:00.000Z"));
    const day1 = Date.parse("2026-12-20T12:00:00.000Z");
    const day2 = Date.parse("2026-12-21T01:00:00.000Z");
    const day10 = Date.parse("2026-12-30T12:00:00.000Z");
    const day40 = Date.parse("2027-01-30T12:00:00.000Z");

    recordTrialUser(stats, "203.0.113.9", day1);
    recordTrialUser(stats, "203.0.113.9", day2);
    recordTrialUser(stats, "198.51.100.7", day10);

    recordSettledPayer(stats, OUTSIDE, day1);
    recordSettledPayer(stats, OUTSIDE, day1 + 60_000);
    recordSettledPayer(stats, OUTSIDE, day2);
    recordSettledPayer(stats, SELF_TEST, day1);
    recordSettledPayer(stats, PAY_TO, day2);
    recordSettledPayer(stats, "0x859356e04f08c0b575996b5826c5f294b6fe454c", day10);

    const mid = snapshotConversionFunnel(stats, day2);
    assert.equal(mid.last_7d.outside.trial_users, 1);
    assert.equal(mid.last_7d.outside.paying_wallets, 1);
    assert.equal(mid.last_7d.outside.repeat_wallets_2plus, 1);
    assert.equal(mid.last_7d.outside.repeat_wallets_2plus_days, 1);
    assert.equal(mid.last_7d.self_test.paying_wallets, 2);
    assert.equal(mid.last_7d.self_test.repeat_wallets_2plus, 0);
    assert.equal(mid.last_30d.outside.paying_wallets, 1);
    assert.equal(mid.last_30d.self_test.paying_wallets, 2);

    const later = snapshotConversionFunnel(stats, day10);
    assert.equal(later.last_7d.outside.trial_users, 1);
    assert.equal(later.last_7d.outside.paying_wallets, 0);
    assert.equal(later.last_30d.outside.trial_users, 2);
    assert.equal(later.all_time.outside.trial_users, 2);
    assert.equal(later.last_30d.outside.paying_wallets, 1);
    assert.equal(later.last_30d.outside.repeat_wallets_2plus, 1);
    assert.equal(later.last_30d.outside.repeat_wallets_2plus_days, 1);
    assert.equal(later.last_30d.self_test.paying_wallets, 3);

    const snap = snapshotFunnelStats(stats, day10);
    const encoded = JSON.stringify(snap);
    assert.equal(encoded.includes("203.0.113.9"), false);
    assert.equal(encoded.includes("198.51.100.7"), false);
    assert.equal(encoded.toLowerCase().includes(OUTSIDE), false);
    assert.equal(encoded.toLowerCase().includes(SELF_TEST), false);
    assert.equal(snap.funnel.last_7d.outside.trial_users, 1);
    assert.match(snap.funnel.persistenceNote, /Base USDC Transfer/);
    assert.match(snap.persistenceNote, /restart/);
    assert.equal(hashTrialUser("203.0.113.9").includes("203.0.113.9"), false);
    assert.match(hashTrialUser("203.0.113.9"), /^[a-f0-9]{64}$/);

    const pruned = snapshotConversionFunnel(stats, day40);
    assert.equal(pruned.last_7d.outside.trial_users, 0);
    assert.equal(pruned.last_30d.outside.paying_wallets, 0);
    assert.equal(pruned.last_30d.self_test.paying_wallets, 0);
    assert.ok(day40 - day1 > LAST_30D_MS);
    assert.ok(day10 - day1 > LAST_7D_MS);
  });
});

describe("live trial preview and paid-path isolation", () => {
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

  it("adds paid_check_includes to /preview and the free trial sample", async () => {
    const preview = await (await fetch(`${BASE}/preview`)).json();
    assert.ok(Array.isArray(preview.preview));
    assertPaidCheckIncludes(preview.paid_check_includes);

    const trial = await fetch(`${BASE}/pre-trade?trial=true&chain=base&address=${WETH}`, {
      headers: { "x-forwarded-for": "203.0.113.80" },
    });
    assert.equal(trial.status, 200);
    const body = await trial.json();
    assert.ok(["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"].includes(body.verdict.rating));
    assert.equal(typeof body.can_sell === "boolean" || body.can_sell === null, true);
    assertPaidCheckIncludes(body.paid_check_includes);
    assert.equal(body.trial.limit, 3);
  });

  it("does not let an exhausted trial quota change unpaid paid-route responses", async () => {
    const ip = "203.0.113.81";
    const trialUrl = `${BASE}/pre-trade?trial=true&chain=base&address=${WETH}`;
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(trialUrl, { headers: { "x-forwarded-for": ip } });
      assert.equal(res.status, 200);
    }
    const exhausted = await fetch(trialUrl, { headers: { "x-forwarded-for": ip } });
    assert.equal(exhausted.status, 402);

    const unpaidPreTrade = await fetch(`${BASE}/pre-trade?chain=base&address=${WETH}`, {
      headers: { "x-forwarded-for": ip },
    });
    assert.equal(unpaidPreTrade.status, 402);
    const unpaidBody = await unpaidPreTrade.json();
    assert.equal(unpaidBody.trialExhausted, undefined);

    const unpaidPrice = await fetch(`${BASE}/price?symbol=ETH`, { headers: { "x-forwarded-for": ip } });
    assert.equal(unpaidPrice.status, 402);

    const payingShape = await fetch(`${BASE}/pre-trade?trial=true&chain=base&address=${WETH}`, {
      headers: { "x-forwarded-for": ip, "payment-signature": "dGVzdA==" },
    });
    assert.equal(payingShape.status, 402);
    const payingBody = await payingShape.json();
    assert.equal(payingBody.trialExhausted, undefined);
  });

  it("records hashed trial users in /stats without raw IPs or wallet addresses", async () => {
    const ip = "203.0.113.82";
    const trial = await fetch(`${BASE}/pre-trade?trial=true&chain=base&address=${WETH}`, {
      headers: { "x-forwarded-for": ip },
    });
    assert.equal(trial.status, 200);
    const stats = await (await fetch(`${BASE}/stats`)).json();
    assert.equal(typeof stats.uniquePayers.allTime, "number");
    assert.equal(typeof stats.funnel.last_7d.outside.trial_users, "number");
    assert.equal(typeof stats.funnel.last_30d.self_test.paying_wallets, "number");
    assert.ok(stats.funnel.last_7d.outside.trial_users >= 1);
    const encoded = JSON.stringify(stats);
    assert.equal(encoded.includes(ip), false);
    assert.equal(encoded.includes("203.0.113.80"), false);
    assert.equal(encoded.includes("127.0.0.1"), false);
    assert.equal(encoded.toLowerCase().includes(PAY_TO), false);
    assert.match(stats.persistenceNote, /Base USDC Transfer/);
  });
});
