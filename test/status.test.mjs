import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createFunnelStats, recordLatency, snapshotLatency24h } from "../stats.mjs";
import { formatUptime, renderStatusHtml } from "../status.mjs";
import { rpcCallWithFallback } from "../onchain.mjs";
import { clearCache } from "../cache.mjs";
import { preTradeCheck } from "../pretrade.mjs";

const PORT = 14041;
const BASE = `http://127.0.0.1:${PORT}`;
const WETH = "0x4200000000000000000000000000000000000006";

let child;
const originalFetch = globalThis.fetch;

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

describe("status helpers", () => {
  it("formats uptime in plain language", () => {
    assert.equal(formatUptime(0), "0s");
    assert.equal(formatUptime(65), "1m 5s");
    assert.equal(formatUptime(3661), "1h 1m 1s");
  });

  it("computes rolling 24h p50/p95 and drops older samples", () => {
    const stats = createFunnelStats(1_700_000_000_000);
    const now = 1_700_000_000_000 + 60_000;
    recordLatency(stats, 10, "/gas", now - 1_000);
    recordLatency(stats, 20, "/gas", now - 900);
    recordLatency(stats, 30, "/price", now - 800);
    recordLatency(stats, 999, "/price", now - 25 * 60 * 60 * 1000);
    const snap = snapshotLatency24h(stats, now);
    assert.equal(snap.windowHours, 24);
    assert.equal(snap.samples, 3);
    assert.equal(snap.p50Ms, 20);
    assert.equal(snap.byEndpoint["/gas"].samples, 2);
    assert.equal(snap.byEndpoint["/price"].samples, 1);
  });

  it("renders status HTML without secrets", () => {
    const html = renderStatusHtml({
      version: "1.15.3",
      uptimeSeconds: 12,
      uptimeHuman: "12s",
      generatedAt: "2026-12-26T00:00:00.000Z",
      note: "reset on restart",
      latency24h: { p50Ms: 11, p95Ms: 22, samples: 3, byEndpoint: { "/gas": { samples: 1, p50Ms: 11, p95Ms: 11 } } },
      rpc: { base: { status: "ok", latencyMs: 40, activeRpc: "https://mainnet.base.org", fallbackRpc: "https://base.drpc.org" } },
    });
    assert.match(html, /Service status/);
    assert.match(html, /1\.15\.3/);
    assert.match(html, /mainnet\.base\.org/);
    assert.equal(html.includes("CDP_API_KEY"), false);
  });
});

describe("hedged RPC fallback", () => {
  it("returns a fallback result without waiting for a hung primary", async () => {
    clearCache();
    globalThis.fetch = async (url, options) => {
      if (String(url).includes("rpc.mainnet.chain.robinhood.com")) {
        await delay(1200);
        throw new Error("primary hung");
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0xabc" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      const started = Date.now();
      const result = await rpcCallWithFallback(
        ["https://rpc.mainnet.chain.robinhood.com", "https://robinhood.drpc.org"],
        "eth_blockNumber",
        [],
        { ttlMs: 1, timeoutMs: 1500, hedgeMs: 80 }
      );
      assert.equal(result, "0xabc");
      assert.ok(Date.now() - started < 900, "hedged fallback should beat a hung primary");
    } finally {
      globalThis.fetch = originalFetch;
      clearCache();
    }
  });
});

describe("pre-trade timeout degradation", () => {
  it("returns not_checked instead of hanging when RPC calls stall", async () => {
    clearCache();
    globalThis.fetch = (_url, { signal } = {}) =>
      new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error("stalled")), 8_000);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    try {
      const started = Date.now();
      const { status, body } = await preTradeCheck({ chain: "base", address: WETH });
      assert.equal(status, 200);
      assert.equal(Array.isArray(body.not_checked), true);
      assert.equal(body.not_checked.length > 0, true);
      assert.ok(Date.now() - started < 12_000, "pre-trade should degrade instead of hanging");
    } finally {
      globalThis.fetch = originalFetch;
      clearCache();
    }
  });
});

describe("live /status routes", () => {
  before(async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: { ...process.env, PORT: String(PORT), CDP_API_KEY_ID: "", CDP_API_KEY_SECRET: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
  });

  it("serves free /status HTML and /status.json with uptime, version, latency, and RPC health", async () => {
    const htmlRes = await fetch(`${BASE}/status`, { headers: { accept: "text/html" } });
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get("content-type") || "", /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /Service status/);
    assert.match(html, /\/status\.json/);

    const jsonRes = await fetch(`${BASE}/status.json`);
    assert.equal(jsonRes.status, 200);
    assert.equal(jsonRes.headers.get("cache-control"), "no-store");
    const body = await jsonRes.json();
    assert.equal(body.ok, true);
    assert.equal(body.version, "1.15.3");
    assert.equal(typeof body.uptimeSeconds, "number");
    assert.equal(typeof body.uptimeHuman, "string");
    assert.equal(body.latency24h.windowHours, 24);
    assert.equal(typeof body.latency24h.p50Ms, "number");
    assert.equal(typeof body.latency24h.p95Ms, "number");
    assert.equal(typeof body.rpc.base.status, "string");
    assert.equal(typeof body.rpc.ink.status, "string");
    assert.equal(typeof body.rpc.robinhood.status, "string");
    assert.equal(body.uptime7d.windowDays, 7);
    assert.equal(typeof body.p95ByChain.base === "number" || body.p95ByChain.base == null, true);
    assert.equal(body.dataServerErrorRate == null || typeof body.dataServerErrorRate === "number", true);
    assert.equal(JSON.stringify(body).includes("CDP_API_KEY"), false);

    const unpaid = await fetch(`${BASE}/pre-trade?chain=base&address=${WETH}`);
    assert.equal(unpaid.status, 402);
  });
});
