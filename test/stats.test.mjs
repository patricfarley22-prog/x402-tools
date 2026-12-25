import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LAST_7D_MS,
  createFunnelStats,
  extractSettledPayer,
  recordFunnelHit,
  recordLatency,
  recordPaidLatency,
  recordSettledPayer,
  snapshotFunnelStats,
} from "../stats.mjs";
import { openApiSpec } from "../discovery.mjs";

const FREE_OPENAPI_PATHS = [
  "/",
  "/preview",
  "/health",
  "/check",
  "/llms.txt",
  "/openapi.json",
  "/.well-known/x402",
  "/.well-known/x402.json",
  "/bazaar-status",
  "/stats",
  "/logo.png",
  "/favicon.ico",
];

describe("funnel stats counters", () => {
  it("increments discovery hits and unpaid 402 counts without storing request metadata", () => {
    const stats = createFunnelStats(1_700_000_000_000);
    recordFunnelHit(stats, "/", 200);
    recordFunnelHit(stats, "/llms.txt", 200);
    recordFunnelHit(stats, "/llms.txt", 200);
    recordFunnelHit(stats, "/.well-known/x402.json", 200);
    recordFunnelHit(stats, "/report", 402);
    recordFunnelHit(stats, "/report", 402);
    recordFunnelHit(stats, "/price", 200);
    recordFunnelHit(stats, "/safety", 502);
    recordFunnelHit(stats, "/stats", 200);
    recordFunnelHit(stats, "/unknown", 404);

    const snap = snapshotFunnelStats(stats, 1_700_000_012_000);
    assert.equal(snap.startedAt, "2023-11-14T22:13:20.000Z");
    assert.equal(snap.uptimeSeconds, 12);
    assert.equal(typeof snap.latency.p50Ms, "number");
    assert.equal(typeof snap.latency.p95Ms, "number");
    assert.equal(snap.discovery["/"], 1);
    assert.equal(snap.discovery["/llms.txt"], 2);
    assert.equal(snap.discovery["/.well-known/x402.json"], 1);
    assert.equal(snap.discovery["/preview"], 0);
    assert.equal(snap.paidRoutes["/report"].unpaid402, 2);
    assert.equal(snap.paidRoutes["/report"].paid200, 0);
    assert.equal(snap.paidRoutes["/report"].priceUsd, 0.01);
    assert.equal(snap.paidRoutes["/price"].paid200, 1);
    assert.equal(snap.paidRoutes["/price"].priceUsd, 0.002);
    assert.equal(snap.paidRoutes["/gas"].priceUsd, 0.002);
    assert.equal(snap.paidRoutes["/safety"].otherErrors, 1);
    assert.equal(snap.totals.discoveryHits, 4);
    assert.equal(snap.totals.unpaid402, 2);
    assert.equal(snap.totals.paid200, 1);
    assert.equal(snap.totals.conversionRatePct, 33.33);
    assert.equal(snap.totals.estimatedRevenueUsd, 0.002);
    assert.equal(snap.paidCallsByRoute["/price"], 1);
    assert.equal(snap.uniquePayers.allTime, 0);
    assert.equal(snap.uniquePayers.last7d, 0);
    assert.equal(snap.repeatPayers, 0);
    assert.match(snap.persistenceNote, /Render free tier/);
    assert.match(snap.persistenceNote, /in memory/);
    assert.equal(JSON.stringify(snap).includes("ip"), false);
  });

  it("keeps a bounded rolling latency window and reports p50/p95", () => {
    const stats = createFunnelStats(1_700_000_000_000);
    for (let i = 1; i <= 300; i += 1) recordLatency(stats, i);
    const snap = snapshotFunnelStats(stats, 1_700_000_005_000);
    assert.equal(snap.latency.windowSize, 256);
    assert.equal(snap.latency.samples, 256);
    assert.equal(snap.latency.p50Ms, 172);
    assert.equal(snap.latency.p95Ms, 288);
    assert.equal(snap.uptimeSeconds, 5);
  });

  it("tracks unique payers, last-7d payers, and repeat payers across UTC days", () => {
    const stats = createFunnelStats(Date.parse("2026-12-20T00:00:00.000Z"));
    const walletA = "0x1111111111111111111111111111111111111111";
    const walletB = "0x2222222222222222222222222222222222222222";
    const walletC = "0x3333333333333333333333333333333333333333";
    const day1 = Date.parse("2026-12-20T12:00:00.000Z");
    const day2 = Date.parse("2026-12-21T01:00:00.000Z");
    const day8 = Date.parse("2026-12-29T12:00:00.000Z");

    recordSettledPayer(stats, walletA, day1);
    recordSettledPayer(stats, walletA, day1 + 60_000);
    recordSettledPayer(stats, walletB, day1);
    recordSettledPayer(stats, walletA, day2);
    recordSettledPayer(stats, walletC, day1);

    const mid = snapshotFunnelStats(stats, day2);
    assert.equal(mid.uniquePayers.allTime, 3);
    assert.equal(mid.uniquePayers.last7d, 3);
    assert.equal(mid.repeatPayers, 1);
    assert.equal(JSON.stringify(mid).toLowerCase().includes(walletA), false);

    recordSettledPayer(stats, walletB, day8);
    const later = snapshotFunnelStats(stats, day8);
    assert.equal(later.uniquePayers.allTime, 3);
    assert.equal(later.uniquePayers.last7d, 1);
    assert.equal(later.repeatPayers, 2);
    assert.ok(day8 - day1 > LAST_7D_MS);
  });

  it("counts paid calls per route and paid-call p50/p95 latency", () => {
    const stats = createFunnelStats(1_700_000_000_000);
    recordFunnelHit(stats, "/price", 200);
    recordFunnelHit(stats, "/price", 200);
    recordFunnelHit(stats, "/gas", 200);
    recordFunnelHit(stats, "/report", 402);
    for (let i = 1; i <= 64; i += 1) recordPaidLatency(stats, "/price", i);
    recordPaidLatency(stats, "/gas", 40);
    const snap = snapshotFunnelStats(stats, 1_700_000_005_000);
    assert.equal(snap.paidCallsByRoute["/price"], 2);
    assert.equal(snap.paidCallsByRoute["/gas"], 1);
    assert.equal(snap.paidCallsByRoute["/report"], 0);
    assert.equal(snap.paidLatency.samples, 65);
    assert.equal(snap.paidLatency.p50Ms, 33);
    assert.equal(snap.paidLatency.p95Ms, 61);
    assert.equal(snap.paidLatency.byRoute["/price"].samples, 64);
    assert.equal(snap.paidLatency.byRoute["/price"].p50Ms, 32);
    assert.equal(snap.paidLatency.byRoute["/price"].p95Ms, 61);
    assert.equal(snap.paidLatency.byRoute["/gas"].samples, 1);
    assert.equal(snap.paidLatency.byRoute["/gas"].p50Ms, 40);
    assert.equal(typeof snap.latency.p50Ms, "number");
  });

  it("extracts a settled payer from payment-response or payment-signature headers", () => {
    const payer = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
    const settlement = Buffer.from(JSON.stringify({ success: true, payer, transaction: "0x1" }), "utf8").toString("base64");
    const fromReceipt = extractSettledPayer(
      { headers: {} },
      { getHeader: (name) => (String(name).toLowerCase() === "payment-response" ? settlement : undefined) }
    );
    assert.equal(fromReceipt, payer);

    const signature = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        payload: { authorization: { from: payer.toUpperCase().replace("0X", "0x") } },
      }),
      "utf8"
    ).toString("base64");
    const fromSignature = extractSettledPayer(
      { headers: { "payment-signature": signature } },
      { getHeader: () => undefined }
    );
    assert.equal(fromSignature, payer);
    assert.equal(extractSettledPayer({ headers: {} }, { getHeader: () => undefined }), null);
  });
});

describe("OpenAPI free-route scanner fields", () => {
  it("includes info.contact.email and security: [] on every free route", () => {
    const spec = openApiSpec({
      publicBaseUrl: "https://x402-tools.onrender.com",
      payTo: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
      network: "eip155:8453",
      facilitatorUrl: "https://facilitator.payai.network",
    });
    assert.equal(spec.info.contact.email, "patric-farley22-enf7tt@mail.grokbot.com");
    assert.equal(spec.info.contact.name, "Patric's x402 Tools");
    assert.equal(spec.info.contact.url, "https://x402-tools.onrender.com");
    for (const path of FREE_OPENAPI_PATHS) {
      assert.ok(spec.paths[path], path);
      assert.deepEqual(spec.paths[path].get.security, [], `${path} security`);
    }
    for (const path of ["/report", "/safety", "/price", "/wallet", "/gas", "/dex", "/dex/trending", "/dex/liquidity", "/dex/new-pairs", "/bundle", "/audit", "/launches", "/deep-audit"]) {
      assert.ok(spec.paths[path].get.responses["402"], `${path} still documents 402`);
    }
  });
});
