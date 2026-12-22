import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { once } from "node:events";
import { listMcpTools } from "../mcp/catalog.mjs";

const TOOL_NAMES = [
  "x402_preview",
  "x402_report",
  "x402_safety",
  "x402_price",
  "x402_wallet",
  "x402_gas",
  "x402_dex",
  "x402_bundle",
  "x402_audit",
  "x402_launches",
];

function paymentRequiredHeader() {
  const payload = {
    x402Version: 2,
    error: "Payment required",
    resource: { url: "https://x402-tools.onrender.com/price" },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount: "10000",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
      },
    ],
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

function startMockApi() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/preview") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ preview: [{ name: "pump.fun", fees7d: 1 }], fullReport: "/report costs $0.01" }));
      return;
    }
    if (url.pathname === "/.well-known/x402") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          resources: [
            { path: "/report", price: "$0.01", description: "Launchpad fee leaderboard" },
            { path: "/safety", price: "$0.02", description: "Coin safety check" },
            { path: "/price", price: "$0.01", description: "Token price lookup" },
            { path: "/wallet", price: "$0.02", description: "Wallet security screen" },
            { path: "/gas", price: "$0.01", description: "EVM gas snapshot" },
            { path: "/dex", price: "$0.01", description: "DexScreener pool snapshot" },
            { path: "/bundle", price: "$0.03", description: "Pre-trade pack" },
            { path: "/audit", price: "$0.03", description: "Solana + Base token safety audit" },
            { path: "/launches", price: "$0.02", description: "Fresh Base and Solana launches" },
          ],
        })
      );
      return;
    }
    res.writeHead(402, {
      "content-type": "application/json",
      "payment-required": paymentRequiredHeader(),
    });
    res.end(JSON.stringify({ error: "Payment required" }));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function startMcp(baseUrl) {
  const child = spawn(process.execPath, ["mcp/server.mjs"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      X402_BASE_URL: baseUrl,
      X402_BUYER_PRIVATE_KEY: "",
      BUYER_PRIVATE_KEY: "",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let buffer = "";
  const pending = new Map();
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      if (message.id !== undefined && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    }
  });

  let nextId = 1;
  function rpc(method, params) {
    const id = nextId;
    nextId += 1;
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`MCP timeout waiting for ${method}`)), 8000);
      pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
    });
  }

  function notify(method, params) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  return { child, rpc, notify };
}

describe("MCP catalog", () => {
  it("lists x402_preview plus all 9 paid tools", () => {
    const tools = listMcpTools();
    assert.deepEqual(
      tools.map((tool) => tool.name),
      TOOL_NAMES
    );
    assert.equal(tools.length, 10);
  });
});

describe("MCP stdio server", () => {
  let mock;
  let mcp;

  before(async () => {
    mock = await startMockApi();
    mcp = startMcp(mock.baseUrl);
    const init = await mcp.rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "x402-tools-test", version: "0" },
    });
    assert.equal(init.result.serverInfo.name, "x402-tools");
    assert.ok(init.result.capabilities.tools);
    mcp.notify("notifications/initialized");
  });

  after(async () => {
    if (mcp?.child && !mcp.child.killed) mcp.child.kill("SIGTERM");
    if (mock?.server) {
      mock.server.close();
      await once(mock.server, "close").catch(() => {});
    }
  });

  it("responds to tools/list with all 10 tools", async () => {
    const listed = await mcp.rpc("tools/list", {});
    assert.deepEqual(
      listed.result.tools.map((tool) => tool.name),
      TOOL_NAMES
    );
  });

  it("handles free x402_preview with no wallet", async () => {
    const called = await mcp.rpc("tools/call", { name: "x402_preview", arguments: {} });
    assert.equal(called.result.isError, false);
    const payload = JSON.parse(called.result.content[0].text);
    assert.equal(payload.ok, true);
    assert.equal(payload.tool, "x402_preview");
    assert.equal(payload.result.preview[0].name, "pump.fun");
  });

  it("handles unconfigured-key paid calls without crashing", async () => {
    const called = await mcp.rpc("tools/call", {
      name: "x402_price",
      arguments: { symbol: "ETH" },
    });
    assert.equal(called.result.isError, false);
    const payload = JSON.parse(called.result.content[0].text);
    assert.equal(payload.ok, false);
    assert.equal(payload.status, "payment_required");
    assert.equal(payload.price, "$0.01");
    assert.match(payload.endpoint, /\/price\?symbol=ETH$/);
    assert.equal(payload.paymentRequired.x402Version, 2);
    assert.equal(payload.paymentRequired.accepts[0].amount, "10000");
    assert.match(payload.howToPay.note, /X402_BUYER_PRIVATE_KEY/);
  });
});

describe("quickstart demo", () => {
  let mock;

  before(async () => {
    mock = await startMockApi();
  });

  after(async () => {
    if (mock?.server) {
      mock.server.close();
      await once(mock.server, "close").catch(() => {});
    }
  });

  it("prints free preview and discovers 9 paid endpoints", async () => {
    const child = spawn(process.execPath, ["examples/quickstart.mjs"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: {
        ...process.env,
        X402_BASE_URL: mock.baseUrl,
        X402_BUYER_PRIVATE_KEY: "",
        BUYER_PRIVATE_KEY: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const [code] = await once(child, "exit");
    assert.equal(code, 0, stderr || stdout);
    assert.match(stdout, /Free GET \/preview/);
    assert.match(stdout, /pump\.fun/);
    assert.match(stdout, /Discovered 9 paid endpoints/);
    assert.match(stdout, /GET \/launches/);
    assert.match(stdout, /HTTP 402/);
  });
});
