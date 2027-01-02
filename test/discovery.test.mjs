import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { PAID_ROUTES, openApiSpec, wellKnownX402 } from "../discovery.mjs";

const PORT = 14022;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const PAID_PATHS = [
  "/report",
  "/safety",
  "/price",
  "/wallet",
  "/gas",
  "/dex",
  "/dex/trending",
  "/dex/liquidity",
  "/dex/new-pairs",
  "/bundle",
  "/audit",
  "/launches",
  "/deep-audit",
  "/pre-trade",
  "/pre-trade/batch",
  "/watch",
  "/approval-check",
  "/insider-check",
  "/tx",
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

function assertObjectSchema(schema, label) {
  assert.equal(schema?.type, "object", `${label} type`);
  assert.ok(schema.properties && typeof schema.properties === "object", `${label} properties`);
  assert.ok(Object.keys(schema.properties).length > 0, `${label} has properties`);
}

function assertInputSchema(schema, example, label) {
  assert.equal(schema?.type, "object", `${label} input type`);
  assert.ok(schema.properties && typeof schema.properties === "object", `${label} input properties`);
  for (const [name, prop] of Object.entries(schema.properties)) {
    assert.ok(prop.type, `${label} ${name} type`);
    assert.ok(prop.description, `${label} ${name} description`);
  }
  if (example && Object.keys(example).length) {
    for (const key of Object.keys(example)) {
      assert.ok(schema.properties[key], `${label} example key ${key} is declared`);
    }
  }
}

describe("MIT license metadata", () => {
  it("ships a non-empty MIT LICENSE and package.json license field", () => {
    const license = fs.readFileSync(new URL("./LICENSE", ROOT), "utf8");
    assert.ok(license.trim().length > 0);
    assert.match(license, /MIT License/);
    assert.match(license, /Copyright \(c\) 2026 Patric Farley \/ x402-tools/);
    assert.match(license, /Permission is hereby granted, free of charge/);
    const pkg = JSON.parse(fs.readFileSync(new URL("./package.json", ROOT), "utf8"));
    assert.equal(pkg.license, "MIT");
    assert.equal(pkg.name, "x402-tools");
    assert.equal(pkg.version, "1.15.2");
  });
});

describe("paid-route discovery schemas", () => {
  it("defines complete input/output schemas and examples for all 19 paid routes", () => {
    assert.equal(PAID_ROUTES.length, 19);
    assert.deepEqual(PAID_ROUTES.map((route) => route.path), PAID_PATHS);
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
    assert.equal(wellKnown.payTo, "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb");
    assert.equal(wellKnown.facilitator, "https://facilitator.payai.network");
    assert.equal(wellKnown.resources.length, 19);

    for (const route of PAID_ROUTES) {
      assert.match(route.description, /Cost: \$0\.\d+/);
      assert.ok(route.supportedChains.length > 0, `${route.path} chains`);
      assertInputSchema(route.inputSchema, route.inputExample, route.path);
      assertObjectSchema(route.outputSchema, `${route.path} output`);
      assert.equal(typeof route.outputExample, "object");
      for (const key of route.outputSchema.required || []) {
        assert.ok(Object.prototype.hasOwnProperty.call(route.outputExample, key), `${route.path} example missing ${key}`);
      }

      const openapi = spec.paths[route.path].get;
      assert.match(openapi.description, /Cost: \$0\.\d+/);
      assertObjectSchema(openapi.responses["200"].content["application/json"].schema, `${route.path} OpenAPI output`);
      assert.equal(typeof openapi.responses["200"].content["application/json"].example, "object");
      for (const parameter of openapi.parameters || []) {
        assert.equal(parameter.in, "query");
        assert.ok(parameter.schema?.type, `${route.path} ${parameter.name} OpenAPI type`);
        if (parameter.schema.enum) assert.ok(parameter.schema.enum.length > 0);
      }

      const resource = wellKnown.resources.find((row) => row.path === route.path);
      assert.ok(resource, route.path);
      assert.equal(resource.price, route.price);
      assert.equal(resource.amount, route.atomic);
      assert.match(resource.description, /Cost: \$0\.\d+/);
      assertInputSchema(resource.inputSchema, resource.inputExample, `${route.path} well-known`);
      assertObjectSchema(resource.outputSchema, `${route.path} well-known output`);
      assert.equal(typeof resource.outputExample, "object");
    }
  });
});

describe("live discovery documents and bazaar metadata", () => {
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

  it("serves complete schemas from OpenAPI, well-known, and unpaid 402 bazaar extensions", async () => {
    const spec = await (await fetch(BASE + "/openapi.json")).json();
    const wellKnown = await (await fetch(BASE + "/.well-known/x402.json")).json();
    assert.equal(wellKnown.resources.length, 19);
    assert.equal(wellKnown.payTo, "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb");
    assert.match(wellKnown.facilitator, /facilitator\.payai\.network/);

    for (const path of PAID_PATHS) {
      const openapi = spec.paths[path].get;
      assertObjectSchema(openapi.responses["200"].content["application/json"].schema, `${path} live OpenAPI`);
      assert.ok(openapi.responses["200"].content["application/json"].example);

      const resource = wellKnown.resources.find((row) => row.path === path);
      assertObjectSchema(resource.outputSchema, `${path} live well-known`);
      assert.equal(resource.inputSchema.type, "object");
      assert.ok(resource.outputExample);

      const res = await fetch(BASE + PAID_QUERIES[path]);
      assert.equal(res.status, 402, path);
      const payload = decodePaymentRequired(res.headers.get("payment-required"));
      const bazaar = payload.extensions?.bazaar;
      assert.ok(bazaar, `${path} bazaar`);
      assert.ok(bazaar.info?.output?.example, `${path} bazaar output example`);
      const querySchema = bazaar.schema?.properties?.input?.properties?.queryParams;
      assert.equal(querySchema?.type, "object", `${path} bazaar query schema`);
      assert.ok(querySchema.properties, `${path} bazaar query properties`);
      const outputSchema = bazaar.schema?.properties?.output?.properties?.example;
      assert.ok(outputSchema?.properties, `${path} bazaar output schema properties`);
      assert.ok(Object.keys(outputSchema.properties).length > 0, `${path} bazaar output keys`);
    }
  });
});
