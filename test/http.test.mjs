import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const PORT = 14021;
const BASE = `http://127.0.0.1:${PORT}`;
const PAID = [
  "/report",
  "/safety?chain=base&address=0x4200000000000000000000000000000000000006",
  "/price?symbol=ETH",
  "/wallet?chain=base&address=0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
  "/gas?chain=base",
  "/dex?address=0x4200000000000000000000000000000000000006&chain=base",
  "/bundle?address=0x4200000000000000000000000000000000000006&chain=base",
  "/audit?token=0x4200000000000000000000000000000000000006&chain=base",
  "/launches?chain=all&minLiquidity=10000",
];

let child;

async function waitForReady() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${BASE}/llms.txt`);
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

describe("HTTP discovery, paywalls, and free routes", () => {
  before(async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: { ...process.env, PORT: String(PORT) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
  });

  it("serves free discovery and branding routes", async () => {
    const checks = [
      ["/", "text/html"],
      ["/?format=json", "application/json"],
      ["/preview", "application/json"],
      ["/llms.txt", "text/plain"],
      ["/openapi.json", "application/json"],
      ["/.well-known/x402", "application/json"],
      ["/.well-known/x402.json", "application/json"],
      ["/stats", "application/json"],
      ["/logo.png", "image/png"],
      ["/favicon.ico", "image/"],
    ];
    for (const [path, type] of checks) {
      const started = Date.now();
      const res = await fetch(BASE + path, { headers: path === "/" ? { accept: "text/html" } : { accept: "*/*" } });
      if (res.status !== 200) {
        const detail = await res.text();
        assert.equal(res.status, 200, `${path} -> ${res.status} ${detail.slice(0, 200)}`);
      }
      assert.match(res.headers.get("content-type") || "", new RegExp(type.replace("/", "\\/")));
      assert.ok(Date.now() - started < 12000, `${path} exceeded 12s`);
    }
  });

  it("homepage keeps the tagline and lists nine paid endpoints", async () => {
    const html = await (await fetch(BASE + "/", { headers: { accept: "text/html" } })).text();
    assert.match(html, /Running a vending machine that only works for robots/);
    assert.match(html, /MCP \/ One-Command Setup/);
    assert.match(html, /npx -y github:patricfarley22-prog\/x402-tools/);
    assert.match(html, /\/audit/);
    assert.match(html, /\/launches/);
    assert.match(html, /favicon\.ico/);
    assert.match(html, /og:image/);
    const catalog = await (await fetch(BASE + "/?format=json")).json();
    const keys = Object.keys(catalog.tools).join(" ");
    for (const route of ["/report", "/safety", "/price", "/wallet", "/gas", "/dex", "/bundle", "/audit", "/launches"]) {
      assert.match(keys, new RegExp(route));
    }
    assert.ok(catalog.free.includes("/openapi.json"));
    assert.ok(catalog.free.includes("/.well-known/x402"));
    assert.ok(catalog.free.includes("/.well-known/x402.json"));
    assert.ok(catalog.free.includes("/stats"));
  });

  it("OpenAPI and well-known documents cover all 9 paid routes", async () => {
    const spec = await (await fetch(BASE + "/openapi.json")).json();
    assert.equal(spec.openapi, "3.1.0");
    for (const route of ["/report", "/safety", "/price", "/wallet", "/gas", "/dex", "/bundle", "/audit", "/launches"]) {
      assert.ok(spec.paths[route], route);
      assert.ok(spec.paths[route].get.responses["402"], `${route} documents 402`);
    }
    const wellKnown = await (await fetch(BASE + "/.well-known/x402")).json();
    assert.equal(wellKnown.network, "eip155:8453");
    assert.equal(wellKnown.payTo, "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb");
    assert.match(wellKnown.facilitator, /facilitator\.payai\.network/);
    assert.match(wellKnown.openapi, /openapi\.json/);
    assert.match(wellKnown.llmsTxt, /llms\.txt/);
    assert.equal(wellKnown.resources.length, 9);
  });

  it("returns 402 with x402 payment requirements on all 9 paid endpoints", async () => {
    for (const path of PAID) {
      const res = await fetch(BASE + path);
      assert.equal(res.status, 402, path);
      const header = res.headers.get("payment-required");
      assert.ok(header, `${path} missing payment-required`);
      const payload = decodePaymentRequired(header);
      assert.equal(payload.x402Version, 2);
      assert.equal(payload.accepts[0].network, "eip155:8453");
      assert.equal(payload.accepts[0].payTo.toLowerCase(), "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb");
      assert.ok(payload.resource.url.startsWith("https://x402-tools.onrender.com/"));
      assert.ok(payload.extensions?.bazaar, `${path} missing bazaar metadata`);
    }
  });

  it("serves /.well-known/x402.json with the same payload and headers as /.well-known/x402", async () => {
    const canonical = await fetch(BASE + "/.well-known/x402");
    const alias = await fetch(BASE + "/.well-known/x402.json");
    assert.equal(canonical.status, 200);
    assert.equal(alias.status, 200);
    assert.equal(alias.headers.get("content-type"), canonical.headers.get("content-type"));
    assert.equal(alias.headers.get("cache-control"), canonical.headers.get("cache-control"));
    assert.equal(alias.headers.get("access-control-allow-origin"), canonical.headers.get("access-control-allow-origin"));
    const canonicalBody = await canonical.json();
    const aliasBody = await alias.json();
    delete canonicalBody.updated;
    delete aliasBody.updated;
    assert.deepEqual(aliasBody, canonicalBody);
    assert.equal(aliasBody.resources.length, 9);
  });

  it("exposes free GET /stats and counts discovery hits plus unpaid 402s", async () => {
    const beforeRes = await fetch(BASE + "/stats");
    assert.equal(beforeRes.status, 200);
    assert.equal(beforeRes.headers.get("cache-control"), "no-store");
    const before = await beforeRes.json();
    assert.ok(before.startedAt);
    assert.equal(typeof before.uptimeSeconds, "number");
    assert.ok(before.discovery);
    assert.ok(before.paidRoutes);
    assert.ok(before.totals);

    const discoveryBefore = before.discovery["/llms.txt"] || 0;
    const unpaidBefore = before.paidRoutes["/report"].unpaid402 || 0;
    const statsHitsNote = JSON.stringify(before);

    await fetch(BASE + "/llms.txt");
    const unpaid = await fetch(BASE + "/report");
    assert.equal(unpaid.status, 402);

    const afterRes = await fetch(BASE + "/stats");
    assert.equal(afterRes.status, 200);
    assert.equal(afterRes.headers.get("cache-control"), "no-store");
    const after = await afterRes.json();
    assert.equal(after.discovery["/llms.txt"], discoveryBefore + 1);
    assert.equal(after.paidRoutes["/report"].unpaid402, unpaidBefore + 1);
    assert.equal(after.paidRoutes["/report"].priceUsd, 0.01);
    assert.ok(after.totals.discoveryHits >= before.totals.discoveryHits + 1);
    assert.ok(after.totals.unpaid402 >= before.totals.unpaid402 + 1);
    assert.equal(typeof after.totals.conversionRatePct, "number");
    assert.equal(typeof after.totals.estimatedRevenueUsd, "number");
    assert.equal(statsHitsNote.includes("127.0.0.1"), false);
    assert.equal(JSON.stringify(after).toLowerCase().includes("payment-signature"), false);

    const paidStillGated = await fetch(BASE + "/report");
    assert.equal(paidStillGated.status, 402);
  });

  it("lists /stats as a free OpenAPI route with contact email and empty security", async () => {
    const spec = await (await fetch(BASE + "/openapi.json")).json();
    assert.equal(spec.info.contact.email, "patric-farley22-enf7tt@mail.grokbot.com");
    for (const path of ["/", "/preview", "/check", "/llms.txt", "/openapi.json", "/.well-known/x402", "/.well-known/x402.json", "/bazaar-status", "/stats", "/logo.png", "/favicon.ico"]) {
      assert.ok(spec.paths[path], path);
      assert.deepEqual(spec.paths[path].get.security, [], `${path} security`);
    }
  });

  it("preview stays within the 12 second budget", async () => {
    const started = Date.now();
    const res = await fetch(BASE + "/preview");
    assert.equal(res.status, 200);
    assert.ok(Date.now() - started < 12000);
    const body = await res.json();
    assert.ok(Array.isArray(body.preview));
  });
});
