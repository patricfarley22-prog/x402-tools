import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  applySnapshotToStats,
  classifyPayer,
  computeOnchainFunnel,
  isRoutePaymentAmount,
  loadFunnelSnapshot,
  loadVerificationWallets,
  mergeTransfers,
} from "../funnel-onchain.mjs";
import { loadSelfTestWallets } from "../self-test-wallets.mjs";
import {
  createFunnelStats,
  recordSettledPayer,
  recordTrialUser,
  snapshotConversionFunnel,
  snapshotFunnelStats,
} from "../stats.mjs";

const ROOT = new URL("..", import.meta.url);
const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";
const OUTSIDE_A = "0xa1d1c0cf717402ff3651aa4873ccf96410b01978";
const OUTSIDE_B = "0xb614a98a5e22a17df765da74f97fd25daf6c1410";
const SELF_TEST = "0xe232a31052363e22737a057853cd3a38a1c5373e";
const VERIFY = "0x2222222222222222222222222222222222222222";
const FUNDING = "0xf70da97812cb96acdf810712aa562db8dfa3dbef";

function transfer({ tx, from, value, at, block }) {
  return {
    txHash: tx,
    from,
    to: PAY_TO,
    value: String(value),
    block,
    at,
    atMs: Date.parse(at),
    day: at.slice(0, 10),
  };
}

describe("on-chain funnel buckets", () => {
  it("counts route-priced USDC transfers into outside, self_test, and verification", () => {
    const now = Date.parse("2026-12-26T19:00:00.000Z");
    const transfers = [
      transfer({ tx: "0xaaa1", from: OUTSIDE_A, value: 10000, at: "2026-12-22T13:18:53.000Z", block: 1 }),
      transfer({ tx: "0xaaa2", from: OUTSIDE_B, value: 2000, at: "2026-12-26T06:31:43.000Z", block: 2 }),
      transfer({ tx: "0xaaa3", from: SELF_TEST, value: 10000, at: "2026-12-22T11:45:23.000Z", block: 3 }),
      transfer({ tx: "0xaaa4", from: SELF_TEST, value: 20000, at: "2026-12-25T16:10:17.000Z", block: 4 }),
      transfer({ tx: "0xaaa5", from: VERIFY, value: 2000, at: "2026-12-26T12:00:00.000Z", block: 5 }),
      transfer({ tx: "0xaaa6", from: FUNDING, value: 2440977, at: "2026-12-22T00:58:31.000Z", block: 6 }),
    ];
    const funnel = computeOnchainFunnel(transfers, {
      now,
      selfTestWallets: loadSelfTestWallets({ envValue: "" }),
      verificationWallets: new Set([VERIFY]),
    });
    assert.equal(funnel.last_7d.outside.paying_wallets, 2);
    assert.equal(funnel.last_30d.outside.paying_wallets, 2);
    assert.equal(funnel.last_7d.self_test.paying_wallets, 1);
    assert.equal(funnel.last_7d.self_test.repeat_wallets_2plus, 1);
    assert.equal(funnel.last_7d.self_test.repeat_wallets_2plus_days, 1);
    assert.equal(funnel.last_7d.verification.paying_wallets, 1);
    assert.equal(isRoutePaymentAmount("2440977"), false);
    assert.equal(classifyPayer(VERIFY, { verificationWallets: new Set([VERIFY]), selfTestWallets: new Set() }), "verification");
  });

  it("loads verification wallets from config and VERIFICATION_WALLETS", () => {
    const wallets = loadVerificationWallets({ envValue: VERIFY });
    assert.equal(wallets.has(VERIFY), true);
  });
});

describe("snapshot load and live delta merge", () => {
  it("merges snapshot transfers with newer live transfers by tx hash", () => {
    const snapshot = [
      transfer({ tx: "0xaaa1", from: OUTSIDE_A, value: 10000, at: "2026-12-22T13:18:53.000Z", block: 1 }),
    ];
    const live = [
      transfer({ tx: "0xaaa1", from: OUTSIDE_A, value: 10000, at: "2026-12-22T13:18:53.000Z", block: 1 }),
      transfer({ tx: "0xaaa2", from: OUTSIDE_B, value: 2000, at: "2026-12-26T06:31:43.000Z", block: 2 }),
    ];
    const merged = mergeTransfers(snapshot, live);
    assert.equal(merged.length, 2);
    const stats = createFunnelStats(Date.parse("2026-12-26T19:00:00.000Z"));
    stats.onchainTransfers = merged;
    recordSettledPayer(stats, OUTSIDE_B, Date.parse("2026-12-26T06:31:43.000Z"));
    const funnel = snapshotConversionFunnel(stats, Date.parse("2026-12-26T19:00:00.000Z"));
    assert.equal(funnel.source, "base-usdc-transfers");
    assert.equal(funnel.last_7d.outside.paying_wallets, 2);
    const encoded = JSON.stringify(snapshotFunnelStats(stats, Date.parse("2026-12-26T19:00:00.000Z")));
    assert.equal(encoded.toLowerCase().includes(OUTSIDE_A), false);
    assert.equal(encoded.toLowerCase().includes(OUTSIDE_B), false);
    assert.equal(Array.isArray(snapshotFunnelStats(stats, Date.parse("2026-12-26T19:00:00.000Z")).repeat_buyers), true);
  });

  it("restores hashed trial users from a snapshot without raw IPs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x402-funnel-"));
    const filePath = path.join(dir, "funnel.json");
    const hash = "a".repeat(64);
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        updatedAt: "2026-12-26T00:00:00.000Z",
        lastBlock: 2,
        lastTimestamp: "2026-12-26T06:31:43.000Z",
        payTo: PAY_TO,
        transfers: [transfer({ tx: "0xaaa1", from: OUTSIDE_A, value: 10000, at: "2026-12-22T13:18:53.000Z", block: 1 })],
        trialUsers: [{ hash, day: "2026-12-26", atMs: Date.parse("2026-12-26T10:00:00.000Z") }],
      })
    );
    const snapshot = loadFunnelSnapshot(filePath);
    const stats = createFunnelStats(Date.parse("2026-12-26T19:00:00.000Z"));
    applySnapshotToStats(stats, snapshot);
    recordTrialUser(stats, "203.0.113.9", Date.parse("2026-12-26T18:00:00.000Z"));
    const funnel = snapshotConversionFunnel(stats, Date.parse("2026-12-26T19:00:00.000Z"));
    assert.equal(funnel.last_7d.outside.paying_wallets, 1);
    assert.equal(funnel.last_7d.outside.trial_users, 2);
    const encoded = JSON.stringify(snapshotFunnelStats(stats, Date.parse("2026-12-26T19:00:00.000Z")));
    assert.equal(encoded.includes("203.0.113.9"), false);
    assert.equal(encoded.includes(hash), false);
  });
});

describe("npm package exclusion", () => {
  it("keeps data/funnel.json out of npm pack --dry-run", async () => {
    const child = spawn("npm", ["pack", "--dry-run", "--json"], {
      cwd: ROOT.pathname,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const code = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(code, 0, stderr);
    const packed = JSON.parse(stdout);
    const files = (packed[0]?.files || packed.files || []).map((row) => row.path || row);
    assert.equal(files.includes("data/funnel.json"), false);
    assert.equal(files.some((file) => String(file).endsWith("funnel.json")), false);
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    assert.equal(pkg.files.includes("data/funnel.json"), false);
    assert.equal(pkg.files.includes("data/metrics.json"), true);
  });
});

describe("restart persistence against committed snapshot", () => {
  const PORT = 14061;
  const BASE = `http://127.0.0.1:${PORT}`;
  let child;

  before(async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: {
        ...process.env,
        PORT: String(PORT),
        CDP_API_KEY_ID: "",
        CDP_API_KEY_SECRET: "",
        X402_FUNNEL_LIVE: "1",
        X402_PREWARM: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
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

  it("shows persisted outside paying wallets after a fresh boot", async () => {
    const snapshot = loadFunnelSnapshot();
    assert.ok(snapshot, "data/funnel.json should exist");
    const stats = await (await fetch(`${BASE}/stats`)).json();
    assert.equal(stats.funnel.source, "base-usdc-transfers");
    assert.ok(stats.funnel.last_7d.outside.paying_wallets >= 2);
    assert.ok(stats.funnel.last_30d.outside.paying_wallets >= 2);
    const encoded = JSON.stringify(stats);
    assert.equal(encoded.toLowerCase().includes(OUTSIDE_A), false);
    assert.equal(encoded.toLowerCase().includes(OUTSIDE_B), false);
    assert.equal(encoded.includes("203.0.113."), false);
    assert.equal(Array.isArray(stats.repeat_buyers), true);
  });
});
