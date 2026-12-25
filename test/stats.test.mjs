import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createFunnelStats,
  recordFunnelHit,
  recordLatency,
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
    assert.equal(snap.paidRoutes["/safety"].otherErrors, 1);
    assert.equal(snap.totals.discoveryHits, 4);
    assert.equal(snap.totals.unpaid402, 2);
    assert.equal(snap.totals.paid200, 1);
    assert.equal(snap.totals.conversionRatePct, 33.33);
    assert.equal(snap.totals.estimatedRevenueUsd, 0.01);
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
