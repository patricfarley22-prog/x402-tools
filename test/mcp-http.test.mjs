import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const PORT = 14027;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);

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

async function rpc(method, params, id = 1) {
  const res = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  return { res, body: await res.json() };
}

describe("remote Streamable HTTP MCP and Agent Card", () => {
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

  it("serves GET /mcp info and GET /.well-known/agent.json", async () => {
    const info = await fetch(`${BASE}/mcp`);
    assert.equal(info.status, 200);
    const mcp = await info.json();
    assert.equal(mcp.version, "1.14.0");
    assert.equal(mcp.transport, "streamable-http");
    assert.ok(mcp.freeTools.includes("list_routes"));
    assert.ok(mcp.freeTools.includes("check_health"));
    assert.ok(mcp.freeTools.includes("pre_trade_trial"));
    assert.match(mcp.affiliation, /independent, unofficial third-party tools/);
    assert.match(mcp.affiliation, /not affiliated with, sponsored by, or endorsed by Coinbase, Anthropic, or Google/);

    const cardRes = await fetch(`${BASE}/.well-known/agent.json`);
    assert.equal(cardRes.status, 200);
    const card = await cardRes.json();
    assert.equal(card.name, "x402-tools");
    assert.equal(card.version, "1.14.0");
    assert.ok(card.url.includes("/mcp"));
    assert.equal(card.x402.paidRoutes.length, 18);
    assert.match(card.x402.discovery, /\/.well-known\/x402$/);
    assert.match(card.x402.trial, /trial=true/);
    assert.ok(card.skills.length >= 16);
    assert.match(card.affiliation, /independent, unofficial third-party tools/);
    assert.match(card.description, /not affiliated with, sponsored by, or endorsed by Coinbase, Anthropic, or Google/);
  });

  it("handles initialize, tools/list, and free tools/call", async () => {
    const init = await rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "remote-test", version: "0" },
    });
    assert.equal(init.res.status, 200);
    assert.equal(init.body.result.serverInfo.name, "x402-tools");
    assert.equal(init.body.result.serverInfo.version, "1.14.0");
    assert.ok(init.res.headers.get("mcp-session-id"));

    const note = await fetch(`${BASE}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    assert.equal(note.status, 202);

    const listed = await rpc("tools/list", {}, 2);
    const names = listed.body.result.tools.map((tool) => tool.name);
    assert.ok(names.includes("list_routes"));
    assert.ok(names.includes("check_health"));
    assert.ok(names.includes("pre_trade_trial"));
    assert.ok(names.includes("x402_pre_trade"));

    const health = await rpc("tools/call", { name: "check_health", arguments: {} }, 3);
    const healthPayload = JSON.parse(health.body.result.content[0].text);
    assert.equal(healthPayload.health.ok, true);
    assert.equal(healthPayload.health.version, "1.14.0");

    const routes = await rpc("tools/call", { name: "list_routes", arguments: {} }, 4);
    const routePayload = JSON.parse(routes.body.result.content[0].text);
    assert.equal(routePayload.paidRoutes.length, 18);
    assert.equal(routePayload.paidRoutes[0].price.startsWith("$"), true);

    const paid = await rpc("tools/call", { name: "x402_price", arguments: { symbol: "ETH" } }, 5);
    const paidPayload = JSON.parse(paid.body.result.content[0].text);
    assert.equal(paidPayload.status, "payment_required");
    assert.equal(paidPayload.price, "$0.002");
    assert.match(paidPayload.endpoint, /\/price/);
    assert.ok(paidPayload.paymentRequired);
  });
});
