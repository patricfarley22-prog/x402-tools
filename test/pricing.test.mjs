import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { PAID_ROUTES, openApiSpec, wellKnownX402 } from "../discovery.mjs";
import { TOOLS } from "../mcp/catalog.mjs";
import { PAID_ROUTE_PRICES } from "../stats.mjs";

const PORT = 14024;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);

const EXPECTED = {
  "/report": { price: "$0.01", atomic: "10000", usd: 0.01 },
  "/safety": { price: "$0.02", atomic: "20000", usd: 0.02 },
  "/price": { price: "$0.002", atomic: "2000", usd: 0.002 },
  "/wallet": { price: "$0.02", atomic: "20000", usd: 0.02 },
  "/gas": { price: "$0.002", atomic: "2000", usd: 0.002 },
  "/dex": { price: "$0.01", atomic: "10000", usd: 0.01 },
  "/dex/trending": { price: "$0.01", atomic: "10000", usd: 0.01 },
  "/dex/liquidity": { price: "$0.02", atomic: "20000", usd: 0.02 },
  "/dex/new-pairs": { price: "$0.02", atomic: "20000", usd: 0.02 },
  "/bundle": { price: "$0.03", atomic: "30000", usd: 0.03 },
  "/audit": { price: "$0.03", atomic: "30000", usd: 0.03 },
  "/launches": { price: "$0.02", atomic: "20000", usd: 0.02 },
  "/deep-audit": { price: "$0.05", atomic: "50000", usd: 0.05 },
  "/pre-trade": { price: "$0.01", atomic: "10000", usd: 0.01 },
  "/pre-trade/batch": { price: "$0.02", atomic: "20000", usd: 0.02 },
  "/watch": { price: "$0.005", atomic: "5000", usd: 0.005 },
  "/approval-check": { price: "$0.005", atomic: "5000", usd: 0.005 },
  "/insider-check": { price: "$0.04", atomic: "40000", usd: 0.04 },
  "/tx": { price: "$0.005", atomic: "5000", usd: 0.005 },
};

const PAID_QUERIES = {
  "/report": "/report",
  "/safety": "/safety?chain=base&address=0x4200000000000000000000000000000000000006",
  "/price": "/price?symbol=ETH",
  "/wallet": "/wallet?chain=base&address=0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
  "/gas": "/gas?chain=base",
  "/dex": "/dex?address=0x4200000000000000000000000000000000000006&chain=base",
  "/dex/trending": "/dex/trending?chain=all&limit=10",
  "/dex/liquidity": "/dex/liquidity?token=0x4200000000000000000000000000000000000006&chain=base",
  "/dex/new-pairs": "/dex/new-pairs?chain=all&minLiquidityUsd=5000&limit=10",
  "/bundle": "/bundle?address=0x4200000000000000000000000000000000000006&chain=base",
  "/audit": "/audit?token=0x4200000000000000000000000000000000000006&chain=base",
  "/launches": "/launches?chain=all&minLiquidity=10000",
  "/deep-audit": "/deep-audit?token=0x4200000000000000000000000000000000000006&chain=base",
  "/pre-trade": "/pre-trade?chain=base&address=0x4200000000000000000000000000000000000006",
  "/pre-trade/batch": "/pre-trade/batch?chain=base&addresses=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913,0x4200000000000000000000000000000000000006",
  "/watch": "/watch?chain=base&addresses=0x4200000000000000000000000000000000000006",
  "/approval-check": "/approval-check?chain=base&token=0x4200000000000000000000000000000000000006&spender=0x2626664c2603336e57b271c5c0b26f421741e481&amount=unlimited",
  "/insider-check": "/insider-check?chain=robinhood&address=0x5e55f18453545d0d4314c5106a2d8db934298e95",
  "/tx": "/tx?chain=base&hash=0x4c3d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d",
};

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

function decodePaymentRequired(header) {
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}

describe("route pricing: /price and /gas at $0.002, other routes unchanged", () => {
  it("keeps discovery, stats, and MCP catalogs aligned with the expected prices", () => {
    assert.equal(PAID_ROUTES.length, 19);
    const spec = openApiSpec({
      publicBaseUrl: "https://x402-tools.onrender.com",
      payTo: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
      network: "eip155:8453",
      facilitatorUrl: "https://facilitator.payai.network",
    });
    const wellKnown = wellKnownX402({
      publicBaseUrl: "https://x402-tools.onrender.com",
      payTo: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
      network: "eip155:8453",
      facilitatorUrl: "https://facilitator.payai.network",
    });

    for (const [path, expected] of Object.entries(EXPECTED)) {
      const route = PAID_ROUTES.find((row) => row.path === path);
      assert.ok(route, path);
      assert.equal(route.price, expected.price, `${path} discovery price`);
      assert.equal(route.atomic, expected.atomic, `${path} discovery atomic`);
      assert.match(route.description, new RegExp(`Cost: \\${expected.price} \\(${expected.atomic} atomic USDC on Base\\)`));
      assert.equal(PAID_ROUTE_PRICES[path], expected.usd, `${path} stats price`);
      const resource = wellKnown.resources.find((row) => row.path === path);
      assert.equal(resource.price, expected.price, `${path} well-known price`);
      assert.equal(resource.amount, expected.atomic, `${path} well-known amount`);
      assert.match(spec.paths[path].get.description, new RegExp(`Cost: \\${expected.price}`));
    }

    const mcpPrice = TOOLS.find((tool) => tool.name === "x402_price");
    const mcpGas = TOOLS.find((tool) => tool.name === "x402_gas");
    assert.equal(mcpPrice.price, "$0.002");
    assert.equal(mcpPrice.atomic, "2000");
    assert.match(mcpPrice.description, /^\$0\.002 USDC\./);
    assert.equal(mcpGas.price, "$0.002");
    assert.equal(mcpGas.atomic, "2000");
    assert.match(mcpGas.description, /^\$0\.002 USDC\./);
    assert.equal(TOOLS.find((tool) => tool.name === "x402_report").price, "$0.01");
    assert.equal(TOOLS.find((tool) => tool.name === "x402_deep_audit").price, "$0.05");
    assert.equal(TOOLS.find((tool) => tool.name === "x402_pre_trade").price, "$0.01");
    assert.equal(TOOLS.find((tool) => tool.name === "x402_pre_trade").atomic, "10000");
    assert.equal(TOOLS.find((tool) => tool.name === "x402_tx").price, "$0.005");
    assert.equal(TOOLS.find((tool) => tool.name === "x402_tx").atomic, "5000");
  });
});

describe("live unpaid paywalls and discovery documents", () => {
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

  it("advertises $0.002 / 2000 atomic USDC on /price and /gas everywhere public", async () => {
    const llms = await (await fetch(BASE + "/llms.txt")).text();
    assert.match(llms, /GET \/price\]\([^)]+\): \$0\.002 \(2000 atomic USDC\)/);
    assert.match(llms, /GET \/gas\]\([^)]+\): \$0\.002 \(2000 atomic USDC\)/);
    assert.match(llms, /\$0\.002 = 2000 atomic USDC/);
    assert.match(llms, /GET \/report\]\([^)]+\): \$0\.01 \(10000 atomic USDC\)/);
    assert.match(llms, /GET \/deep-audit\]\([^)]+\): \$0\.05 \(50000 atomic USDC\)/);
    assert.match(llms, /GET \/pre-trade\]\([^)]+\): \$0\.01 \(10000 atomic USDC\)/);
    assert.match(llms, /GET \/tx\]\([^)]+\): \$0\.005 \(5000 atomic USDC\)/);
    assert.match(llms, /\$0\.005 = 5000 atomic USDC/);

    const html = await (await fetch(BASE + "/", { headers: { accept: "text/html" } })).text();
    assert.match(html, /\$0\.002/);
    const catalog = await (await fetch(BASE + "/?format=json")).json();
    assert.match(catalog.tools["/price?symbol=ETH"], /^\$0\.002 /);
    assert.match(catalog.tools["/gas?chain=base"], /^\$0\.002 /);
    assert.match(catalog.tools["/report"], /^\$0\.01 /);

    const wellKnown = await (await fetch(BASE + "/.well-known/x402")).json();
    const openapi = await (await fetch(BASE + "/openapi.json")).json();
    assert.equal(wellKnown.resources.find((row) => row.path === "/price").amount, "2000");
    assert.equal(wellKnown.resources.find((row) => row.path === "/gas").price, "$0.002");
    assert.match(openapi.paths["/price"].get.description, /\$0\.002/);
    assert.match(openapi.paths["/gas"].get.description, /\$0\.002/);

    for (const [path, expected] of Object.entries(EXPECTED)) {
      const res = await fetch(BASE + PAID_QUERIES[path]);
      assert.equal(res.status, 402, path);
      const payload = decodePaymentRequired(res.headers.get("payment-required"));
      const amount = String(payload.accepts[0].amount || payload.accepts[0].maxAmountRequired || "");
      assert.ok(
        amount === expected.atomic || payload.accepts[0].price === expected.price || JSON.stringify(payload).includes(expected.atomic),
        `${path} expected ${expected.atomic}`
      );
    }
  });
});
