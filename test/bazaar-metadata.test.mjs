import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { PAID_ROUTES, bazaarDiscoveryConfig, openApiSpec, wellKnownX402 } from "../discovery.mjs";
import { TOOLS } from "../mcp/catalog.mjs";

const PORT = 14023;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const INSTRUCTION_PATTERNS = [
  /call this first/i,
  /use when/i,
  /use right before/i,
  /always call this/i,
  /always call/i,
  /you must/i,
  /supersedes/i,
  /agents should/i,
  /use after/i,
  /use for /i,
  /use to /i,
];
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

function assertFactual(text, label) {
  assert.equal(typeof text, "string", `${label} is a string`);
  assert.ok(text.trim().length > 0, `${label} is non-empty`);
  assert.ok(text.length <= 500, `${label} exceeds 500 characters (${text.length})`);
  for (const pattern of INSTRUCTION_PATTERNS) {
    assert.equal(pattern.test(text), false, `${label} matched ${pattern}: ${text}`);
  }
}

describe("Bazaar discovery metadata and factual descriptions", () => {
  it("declares bazaar metadata and factual descriptions for all 19 paid routes", () => {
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

    assertFactual(spec.info.description, "openapi info");
    assertFactual(wellKnown.description, "well-known description");

    for (const route of PAID_ROUTES) {
      assertFactual(route.description, `${route.path} description`);
      assert.match(route.description, /Cost: \$0\.\d+/);
      const declared = declareDiscoveryExtension(bazaarDiscoveryConfig(route.path));
      assert.ok(declared.bazaar, `${route.path} bazaar declaration`);
      assert.equal(declared.bazaar.info.input.type, "http");
      assert.equal(declared.bazaar.schema.properties.input.properties.queryParams.type, "object");
      assert.ok(declared.bazaar.info.output.example, `${route.path} output example`);
      assert.ok(declared.bazaar.schema.properties.output.properties.example, `${route.path} output schema`);
      const openapi = spec.paths[route.path].get;
      assertFactual(openapi.description, `${route.path} OpenAPI description`);
      const resource = wellKnown.resources.find((row) => row.path === route.path);
      assert.equal(resource.method, "GET");
      assert.equal(resource.path, route.path);
      assert.equal(resource.price, route.price);
      assertFactual(resource.description, `${route.path} well-known description`);
    }
  });

  it("keeps all 16 MCP tool descriptions factual and priced", () => {
    assert.equal(TOOLS.length, 20);
    for (const tool of TOOLS) {
      assertFactual(tool.description, `${tool.name} description`);
      if (tool.paid) assert.match(tool.description, /^\$0\.\d+ USDC\./);
      else assert.match(tool.description, /^\$0\.00 FREE\./);
    }
    const serverSource = fs.readFileSync(new URL("./mcp/server.mjs", ROOT), "utf8");
    const instructions = serverSource.match(/instructions:\s*"([^"]+)"/);
    assert.ok(instructions, "MCP initialize instructions");
    assertFactual(instructions[1], "MCP initialize instructions");
  });

  it("ships empty CDP credential placeholders and ignores .env files", () => {
    const example = fs.readFileSync(new URL("./.env.example", ROOT), "utf8");
    assert.match(example, /^CDP_API_KEY_ID=\s*$/m);
    assert.match(example, /^CDP_API_KEY_SECRET=\s*$/m);
    assert.equal(example.includes("BEGIN"), false);
    const gitignore = fs.readFileSync(new URL("./.gitignore", ROOT), "utf8");
    assert.match(gitignore, /^\.env$/m);
    assert.match(gitignore, /^!\.env\.example$/m);
  });
});

describe("live Bazaar metadata on unpaid 402 responses", () => {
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

  it("advertises method, path inputs, output schema, price, and factual descriptions on all 19 paid routes", async () => {
    const llms = await (await fetch(BASE + "/llms.txt")).text();
    assertFactual(
      llms
        .split("\n")
        .filter((line) => line.startsWith("- [GET /") || line.startsWith("Unpaid GET") || line.startsWith("- Facilitator") || line.startsWith("- Discovery"))
        .join(" ")
        .slice(0, 500) || llms.slice(0, 500),
      "llms.txt excerpt"
    );
    for (const pattern of INSTRUCTION_PATTERNS) {
      assert.equal(pattern.test(llms), false, `llms.txt matched ${pattern}`);
    }

    const spec = await (await fetch(BASE + "/openapi.json")).json();
    const wellKnown = await (await fetch(BASE + "/.well-known/x402")).json();
    assertFactual(spec.info.description, "live OpenAPI info");
    assertFactual(wellKnown.description, "live well-known description");

    for (const route of PAID_ROUTES) {
      const res = await fetch(BASE + PAID_QUERIES[route.path]);
      assert.equal(res.status, 402, route.path);
      const payload = decodePaymentRequired(res.headers.get("payment-required"));
      const bazaar = payload.extensions?.bazaar;
      assert.ok(bazaar, `${route.path} bazaar`);
      assert.equal(bazaar.info?.input?.type, "http", `${route.path} bazaar input type`);
      assert.equal(String(bazaar.info?.input?.method || "").toUpperCase(), "GET", `${route.path} bazaar method`);
      const querySchema = bazaar.schema?.properties?.input?.properties?.queryParams;
      assert.equal(querySchema?.type, "object", `${route.path} query schema`);
      assert.ok(querySchema.properties, `${route.path} query properties`);
      assert.ok(bazaar.info?.output?.example, `${route.path} output example`);
      assert.ok(bazaar.schema?.properties?.output?.properties?.example?.properties, `${route.path} output schema`);
      const description = payload.resource?.description || payload.accepts?.[0]?.description || route.description;
      assertFactual(route.description, `${route.path} route description`);
      if (payload.resource?.description) assertFactual(payload.resource.description, `${route.path} 402 description`);
      const amount = String(payload.accepts?.[0]?.amount || payload.accepts?.[0]?.maxAmountRequired || "");
      assert.ok(
        amount === route.atomic || payload.accepts?.[0]?.price === route.price || JSON.stringify(payload).includes(route.atomic),
        `${route.path} price`
      );
      assert.ok(payload.resource?.url?.endsWith(route.path) || payload.resource?.url?.includes(route.path), `${route.path} resource url`);
      void description;
    }
  });
});
