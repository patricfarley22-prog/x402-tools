import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { TOOLS, listMcpTools } from "../mcp/catalog.mjs";
import { isExecutedDirectly } from "../mcp/server.mjs";

const TOOL_NAMES = [
  "x402_preview",
  "x402_report",
  "x402_safety",
  "x402_price",
  "x402_wallet",
  "x402_gas",
  "x402_dex",
  "x402_dex_trending",
  "x402_dex_liquidity",
  "x402_dex_new_pairs",
  "x402_bundle",
  "x402_audit",
  "x402_launches",
  "x402_deep_audit",
  "x402_pre_trade",
  "x402_pre_trade_batch",
  "x402_watch",
  "x402_approval_check",
  "x402_insider_check",
  "x402_tx",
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
        amount: "2000",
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
            { path: "/price", price: "$0.002", description: "Token price lookup" },
            { path: "/wallet", price: "$0.02", description: "Wallet security screen" },
            { path: "/gas", price: "$0.002", description: "EVM gas snapshot" },
            { path: "/dex", price: "$0.01", description: "On-chain DEX pool snapshot" },
            { path: "/dex/trending", price: "$0.01", description: "Top surging DEX pairs" },
            { path: "/dex/liquidity", price: "$0.02", description: "Aggregated token liquidity depth" },
            { path: "/dex/new-pairs", price: "$0.02", description: "Freshly created DEX pools" },
            { path: "/bundle", price: "$0.03", description: "Pre-trade pack" },
            { path: "/audit", price: "$0.03", description: "Solana + Base token safety audit" },
            { path: "/launches", price: "$0.02", description: "Fresh Base and Solana launches" },
            { path: "/deep-audit", price: "$0.05", description: "Composite deep token audit" },
            { path: "/pre-trade", price: "$0.01", description: "One-shot pre-trade combo" },
            { path: "/pre-trade/batch", price: "$0.02", description: "Pre-trade quick screen" },
            { path: "/watch", price: "$0.005", description: "Stored token change history" },
            { path: "/insider-check", price: "$0.04", description: "Insider and ring screen" },
            { path: "/approval-check", price: "$0.005", description: "Token approval spender screen" },
            { path: "/tx", price: "$0.005", description: "On-chain transaction lookup" },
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
  it("lists x402_preview plus all 19 paid tools", () => {
    const tools = listMcpTools();
    assert.deepEqual(
      tools.map((tool) => tool.name),
      TOOL_NAMES
    );
    assert.equal(tools.length, 20);
  });

  it("starts every tool description with the exact USDC price", () => {
    const expected = {
      x402_preview: "$0.00 FREE",
      x402_report: "$0.01 USDC",
      x402_safety: "$0.02 USDC",
      x402_price: "$0.002 USDC",
      x402_wallet: "$0.02 USDC",
      x402_gas: "$0.002 USDC",
      x402_dex: "$0.01 USDC",
      x402_dex_trending: "$0.01 USDC",
      x402_dex_liquidity: "$0.02 USDC",
      x402_dex_new_pairs: "$0.02 USDC",
      x402_bundle: "$0.03 USDC",
      x402_audit: "$0.03 USDC",
      x402_launches: "$0.02 USDC",
      x402_deep_audit: "$0.05 USDC",
      x402_pre_trade: "$0.01 USDC",
      x402_pre_trade_batch: "$0.02 USDC",
      x402_watch: "$0.005 USDC",
      x402_approval_check: "$0.005 USDC",
      x402_insider_check: "$0.04 USDC",
      x402_tx: "$0.005 USDC",
    };
    for (const tool of listMcpTools()) {
      assert.ok(tool.description.startsWith(expected[tool.name]), `${tool.name} description starts with price`);
    }
    const preview = listMcpTools().find((tool) => tool.name === "x402_preview");
    assert.match(preview.description, /no wallet/i);
    assert.match(preview.description, /available MCP tools/i);
    assert.match(preview.description, /USDC prices/i);
  });

  it("disambiguates the overlapping safety and audit tools", () => {
    const byName = Object.fromEntries(listMcpTools().map((tool) => [tool.name, tool.description]));
    assert.match(byName.x402_safety, /Single-source EVM token contract screen/);
    assert.match(byName.x402_safety, /x402_audit and x402_deep_audit/);
    assert.match(byName.x402_audit, /contract safety with DEX pool and liquidity context/);
    assert.match(byName.x402_audit, /narrower than the composite x402_deep_audit payload/);
    assert.match(byName.x402_bundle, /combined market snapshot/);
    assert.match(byName.x402_bundle, /not a deep security audit/);
    assert.match(byName.x402_deep_audit, /composite security verdict/);
    assert.match(byName.x402_deep_audit, /weighted risk score/);
    assert.equal(TOOLS.find((tool) => tool.name === "x402_preview").inputSchema.additionalProperties, false);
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
    assert.equal(init.result.serverInfo.version, "1.15.3");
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

  it("responds to tools/list with all 17 tools", async () => {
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
    assert.equal(payload.price, "$0.00 FREE");
    assert.equal(payload.walletRequired, false);
    assert.equal(payload.result.preview[0].name, "pump.fun");
    assert.equal(payload.availableTools.length, 20);
    assert.equal(payload.availableTools[0].name, "x402_preview");
    assert.equal(payload.availableTools[0].price, "$0.00 FREE");
    assert.equal(payload.availableTools.find((tool) => tool.name === "x402_deep_audit").price, "$0.05 USDC");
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
    assert.equal(payload.price, "$0.002");
    assert.match(payload.endpoint, /\/price\?symbol=ETH$/);
    assert.equal(payload.paymentRequired.x402Version, 2);
    assert.equal(payload.paymentRequired.accepts[0].amount, "2000");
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

  it("prints free preview and discovers 19 paid endpoints", async () => {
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
    assert.match(stdout, /Discovered 19 paid endpoints/);
    assert.match(stdout, /GET \/pre-trade/);
    assert.match(stdout, /GET \/tx/);
    assert.match(stdout, /GET \/launches/);
    assert.match(stdout, /GET \/deep-audit/);
    assert.match(stdout, /GET \/dex\/trending/);
    assert.match(stdout, /GET \/dex\/liquidity/);
    assert.match(stdout, /GET \/dex\/new-pairs/);
    assert.match(stdout, /HTTP 402/);
  });
});

describe("MCP bin symlink invocation", () => {
  it("treats a realpath-resolved npx symlink as a direct execution", () => {
    const serverPath = new URL("../mcp/server.mjs", import.meta.url).pathname;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x402-mcp-"));
    const link = path.join(dir, "x402-tools");
    fs.symlinkSync(serverPath, link);
    try {
      assert.equal(isExecutedDirectly(new URL("../mcp/server.mjs", import.meta.url).href, serverPath), true);
      assert.equal(isExecutedDirectly(new URL("../mcp/server.mjs", import.meta.url).href, link), true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("starts the MCP server when invoked through an npx-style symlink", async () => {
    const repo = new URL("..", import.meta.url).pathname;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x402-mcp-bin-"));
    const binDir = path.join(dir, "node_modules", ".bin");
    fs.mkdirSync(binDir, { recursive: true });
    const link = path.join(binDir, "x402-tools");
    fs.symlinkSync(path.join(repo, "mcp/server.mjs"), link);

    const child = spawn(process.execPath, [link], {
      cwd: repo,
      env: { ...process.env, X402_BUYER_PRIVATE_KEY: "", BUYER_PRIVATE_KEY: "" },
      stdio: ["pipe", "pipe", "pipe"],
    });

    try {
      const response = await new Promise((resolve, reject) => {
        let buffer = "";
        const timer = setTimeout(() => reject(new Error("symlink MCP server did not respond")), 5000);
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk) => {
          buffer += chunk;
          const index = buffer.indexOf("\n");
          if (index === -1) return;
          clearTimeout(timer);
          resolve(JSON.parse(buffer.slice(0, index)));
        });
        child.on("exit", (code) => {
          clearTimeout(timer);
          reject(new Error(`symlink MCP server exited before responding (${code})`));
        });
        child.stdin.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "symlink-test", version: "0" } },
          })}\n`
        );
      });
      assert.equal(response.result.serverInfo.name, "x402-tools");
    } finally {
      if (!child.killed) child.kill("SIGTERM");
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
