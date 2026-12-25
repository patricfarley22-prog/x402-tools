import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import {
  CDP_BAZAAR_MERCHANT_URL,
  cdpMerchantDiscoveryUrl,
  loadBazaarStatus,
  summarizeCdpMerchant,
} from "../bazaar.mjs";

const PORT = 14028;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const PAY_TO = "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb";

let child;
let cdpServer;
let payaiServer;
let cdpBase;
let payaiBase;

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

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

describe("bazaar status helpers", () => {
  it("builds the public CDP merchant discovery URL with payTo", () => {
    const url = cdpMerchantDiscoveryUrl(PAY_TO);
    assert.equal(url.startsWith(CDP_BAZAAR_MERCHANT_URL), true);
    assert.match(url, /payTo=0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb/);
    assert.match(url, /limit=100/);
  });

  it("summarizes a CDP merchant payload", () => {
    const summary = summarizeCdpMerchant(
      {
        pagination: { total: 2 },
        resources: [{ resource: "https://x402-tools.onrender.com/price" }, { resource: "https://x402-tools.onrender.com/gas" }],
      },
      PAY_TO,
      CDP_BAZAAR_MERCHANT_URL
    );
    assert.equal(summary.listed, 2);
    assert.deepEqual(summary.resources, [
      "https://x402-tools.onrender.com/price",
      "https://x402-tools.onrender.com/gas",
    ]);
  });

  it("loads CDP merchant discovery with native fetch and keeps PayAI optional", async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(String(url));
      if (String(url).includes("/discovery/merchant")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            pagination: { total: 1 },
            resources: [{ resource: "https://x402-tools.onrender.com/price" }],
          }),
        };
      }
      throw new Error("PayAI unavailable");
    };
    const body = await loadBazaarStatus(PAY_TO, { fetchImpl });
    assert.equal(body.listed, 1);
    assert.equal(body.resources[0], "https://x402-tools.onrender.com/price");
    assert.equal(body.catalog, "Coinbase CDP Bazaar");
    assert.match(body.discovery, /api\.cdp\.coinbase\.com\/platform\/v2\/x402\/discovery\/merchant/);
    assert.equal(body.catalogs.payai.error, "PayAI unavailable");
    assert.equal(calls.some((url) => url.includes("/discovery/merchant")), true);
    assert.equal(JSON.stringify(body).includes("fetchJson"), false);
  });

  it("keeps server.mjs free of the removed fetchJson helper", () => {
    const source = fs.readFileSync(new URL("./server.mjs", ROOT), "utf8");
    assert.equal(source.includes("fetchJson"), false);
    assert.match(source, /loadBazaarStatus/);
    assert.match(source, /\/bazaar-status/);
  });
});

describe("live GET /bazaar-status", () => {
  before(async () => {
    cdpServer = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/discovery/merchant" && url.searchParams.get("payTo") === PAY_TO) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            payTo: PAY_TO,
            pagination: { limit: 100, offset: 0, total: 2 },
            resources: [
              { resource: "https://x402-tools.onrender.com/price" },
              { resource: "https://x402-tools.onrender.com/pre-trade" },
            ],
          })
        );
        return;
      }
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "bad merchant query" }));
    });
    payaiServer = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ pagination: { total: 1 }, items: [{ resource: "https://x402-tools.onrender.com/price" }] }));
    });
    const cdpPort = await listen(cdpServer);
    const payaiPort = await listen(payaiServer);
    cdpBase = `http://127.0.0.1:${cdpPort}/discovery/merchant`;
    payaiBase = `http://127.0.0.1:${payaiPort}/discovery/resources`;

    child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: {
        ...process.env,
        PORT: String(PORT),
        CDP_API_KEY_ID: "",
        CDP_API_KEY_SECRET: "",
        CDP_BAZAAR_MERCHANT_URL: cdpBase,
        PAYAI_DISCOVERY_URL: payaiBase,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady();
  });

  after(async () => {
    if (child && !child.killed) child.kill("SIGTERM");
    if (cdpServer) {
      cdpServer.close();
      await once(cdpServer, "close").catch(() => {});
    }
    if (payaiServer) {
      payaiServer.close();
      await once(payaiServer, "close").catch(() => {});
    }
  });

  it("returns 200 JSON from native fetch and never reports fetchJson is not defined", async () => {
    const res = await fetch(`${BASE}/bazaar-status`);
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(JSON.stringify(body).includes("fetchJson is not defined"), false);
    assert.equal(body.payTo, PAY_TO);
    assert.equal(body.listed, 2);
    assert.equal(body.catalog, "Coinbase CDP Bazaar");
    assert.equal(body.discovery, cdpBase);
    assert.deepEqual(body.resources, [
      "https://x402-tools.onrender.com/price",
      "https://x402-tools.onrender.com/pre-trade",
    ]);
    assert.equal(body.catalogs.cdp.listed, 2);
    assert.equal(body.catalogs.payai.listed, 1);
  });
});
