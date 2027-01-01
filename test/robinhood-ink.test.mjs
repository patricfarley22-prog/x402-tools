import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  EVM_CHAINS,
  PRETRADE_CHAINS,
  chainRpcUrls,
  evmRpc,
  normalizeEvmChain,
  normalizeTradeChain,
} from "../onchain.mjs";
import { inspectLaunchpad, SENTRY_V5, HOOKIT, PONS } from "../launchpads.mjs";
import { preTradeCheck } from "../pretrade.mjs";
import { aggregateMetrics, sanitizeVerdictRecord } from "../metrics.mjs";
import { resolveRecordOutcomes } from "../scripts/update-metrics.mjs";
import { SCHEMA_VERSION } from "../schema-v2.mjs";

const PORT = 14051;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const TOKEN = "0x1111111111111111111111111111111111111111";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "x402-rh-ink-"));
process.env.X402_VERDICTS_RUNTIME_PATH = path.join(tmpDir, "verdicts-runtime.jsonl");
process.env.X402_VERDICTS_PATH = path.join(tmpDir, "verdicts.jsonl");
process.env.X402_METRICS_PATH = path.join(tmpDir, "metrics.json");

let child;
const originalFetch = globalThis.fetch;

function pad32(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function encodeAddress(address) {
  return String(address).replace(/^0x/, "").toLowerCase().padStart(64, "0");
}

function encodeString(text) {
  const bytes = Buffer.from(text, "utf8");
  return "0x" + pad32(32) + pad32(bytes.length) + bytes.toString("hex").padEnd(Math.ceil(bytes.length / 32) * 64, "0");
}

function jsonRpcResult(result) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function jsonRpcHttp(status) {
  return new Response("nope", { status, headers: { "content-type": "text/plain" } });
}

function selectorOf(data) {
  return String(data || "").slice(0, 10).toLowerCase();
}

function mockChainRpc({
  chain,
  sentry = false,
  hookit = false,
  pons = false,
  locked = false,
  failPrimary = false,
} = {}) {
  const cfg = EVM_CHAINS[chain];
  const primary = cfg.rpc;
  return async (url, options = {}) => {
    const href = String(url);
    if (failPrimary && href.startsWith(primary) && (options.method || "GET") === "POST") {
      return jsonRpcHttp(429);
    }
    if ((options.method || "GET") !== "POST") {
      return originalFetch(url, options);
    }
    let payload = {};
    try {
      payload = JSON.parse(options.body || "{}");
    } catch {
      payload = {};
    }
    const method = payload.method;
    const params = payload.params || [];
    if (method === "eth_blockNumber") return jsonRpcResult("0x10");
    if (method === "eth_gasPrice") return jsonRpcResult("0x3b9aca00");
    if (method === "eth_maxPriorityFeePerGas") return jsonRpcResult("0x1");
    if (method === "eth_getBalance") return jsonRpcResult("0x0");
    if (method === "eth_getTransactionCount") return jsonRpcResult("0x1");
    if (method === "eth_getStorageAt") return jsonRpcResult("0x" + "0".repeat(64));
    if (method === "eth_getLogs") return jsonRpcResult([]);
    if (method === "eth_getCode") {
      const address = String(params[0] || "").toLowerCase();
      if (address === TOKEN) return jsonRpcResult("0x6080604052");
      if (sentry && [SENTRY_V5.factory, SENTRY_V5.hook, SENTRY_V5.vault, SENTRY_V5.stateView, SENTRY_V5.poolManager].includes(address)) {
        return jsonRpcResult("0x6080604052");
      }
      if (hookit && (HOOKIT.factories.includes(address) || HOOKIT.hooks.includes(address))) {
        return jsonRpcResult("0x6080604052");
      }
      if (pons && [PONS.v3Factory, PONS.v3Hook, PONS.v2Factory, PONS.v2Hook, ...PONS.v1Factories].includes(address)) {
        return jsonRpcResult("0x6080604052");
      }
      if ([cfg.wrapped.toLowerCase(), cfg.usdc.toLowerCase(), ...(cfg.factories || []).map((f) => f.address.toLowerCase()), cfg.v4?.stateView?.toLowerCase()].includes(address)) {
        return jsonRpcResult("0x6080604052");
      }
      return jsonRpcResult("0x");
    }
    if (method === "eth_call") {
      const to = String(params[0]?.to || "").toLowerCase();
      const data = String(params[0]?.data || "");
      const sel = selectorOf(data);
      if (sel === "0x06fdde03") return jsonRpcResult(encodeString(chain === "ink" ? "InkToken" : "HoodToken"));
      if (sel === "0x95d89b41") return jsonRpcResult(encodeString(chain === "ink" ? "INK" : "HOOD"));
      if (sel === "0x313ce567") return jsonRpcResult("0x" + pad32(18));
      if (sel === "0x18160ddd") return jsonRpcResult("0x" + pad32(10n ** 24n));
      if (sel === "0x8da5cb5b" || sel === "0x893d20e8") return jsonRpcResult("0x" + encodeAddress("0x0000000000000000000000000000000000000000"));
      if (sel === "0xfeaf968c") {
        return jsonRpcResult("0x" + pad32(1) + pad32(3000n * 10n ** 8n) + pad32(1) + pad32(1) + pad32(1));
      }
      if (sel === "0x1698ee82") return jsonRpcResult("0x" + encodeAddress("0x0000000000000000000000000000000000000000"));
      if (sel === "0xe6a43905") return jsonRpcResult("0x" + encodeAddress("0x0000000000000000000000000000000000000000"));
      if (sentry && to === SENTRY_V5.factory && sel === "0x8652edf9") {
        return jsonRpcResult(
          "0x" +
            encodeAddress("0x0000000000000000000000000000000000000000") +
            encodeAddress(TOKEN) +
            pad32(0) +
            pad32(60) +
            encodeAddress(SENTRY_V5.hook)
        );
      }
      if (sentry && to === SENTRY_V5.hook && sel === "0xbae667bc") {
        return jsonRpcResult("0x" + encodeAddress(TOKEN));
      }
      if (sentry && to === SENTRY_V5.vault && sel === "0xf3288fe3") {
        return jsonRpcResult("0x" + pad32(locked ? 1000 : 0));
      }
      if (hookit && HOOKIT.factories.includes(to) && sel === "0x2300f67b") {
        return jsonRpcResult("0x" + pad32(to === HOOKIT.factories[0] ? 7 : 0));
      }
      if (hookit && HOOKIT.factories.includes(to) && sel === "0x32ee3919") {
        return jsonRpcResult(
          "0x" +
            encodeAddress("0x0000000000000000000000000000000000000000") +
            encodeAddress(TOKEN) +
            pad32(0) +
            pad32(60) +
            encodeAddress(HOOKIT.hooks[0])
        );
      }
      if (pons && to === PONS.v3Factory && sel === "0xc8d5d871") {
        return jsonRpcResult("0x" + encodeAddress(PONS.v3Hook));
      }
      if (sel === "0xc815641c") {
        return jsonRpcResult("0x" + pad32(2n ** 96n) + pad32(0) + pad32(0) + pad32(0));
      }
      if (sel === "0xfa6793d5") return jsonRpcResult("0x" + pad32(1000));
      return jsonRpcResult("0x");
    }
    if (method === "eth_simulateV1") {
      const err = { jsonrpc: "2.0", id: 1, error: { code: -32601, message: "Method not found" } };
      return new Response(JSON.stringify(err), { status: 200, headers: { "content-type": "application/json" } });
    }
    return jsonRpcResult("0x");
  };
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

describe("robinhood and ink chain normalization", () => {
  it("normalizes robinhood aliases and chain id 4663", () => {
    assert.equal(normalizeTradeChain("robinhood"), "robinhood");
    assert.equal(normalizeTradeChain("robinhood-chain"), "robinhood");
    assert.equal(normalizeTradeChain("4663"), "robinhood");
    assert.equal(normalizeEvmChain("ROBINHOOD-CHAIN"), "robinhood");
    assert.equal(EVM_CHAINS.robinhood.id, 4663);
    assert.equal(EVM_CHAINS.robinhood.nativeSymbol, "ETH");
    assert.equal(EVM_CHAINS.robinhood.explorer, "https://robinhoodchain.blockscout.com");
    assert.equal(PRETRADE_CHAINS.includes("robinhood"), true);
  });

  it("normalizes ink aliases and chain id 57073", () => {
    assert.equal(normalizeTradeChain("ink"), "ink");
    assert.equal(normalizeTradeChain("inkonchain"), "ink");
    assert.equal(normalizeTradeChain("57073"), "ink");
    assert.equal(normalizeEvmChain("INKONCHAIN"), "ink");
    assert.equal(EVM_CHAINS.ink.id, 57073);
    assert.equal(EVM_CHAINS.ink.nativeSymbol, "ETH");
    assert.equal(EVM_CHAINS.ink.explorer, "https://explorer.inkonchain.com");
    assert.equal(PRETRADE_CHAINS.includes("ink"), true);
  });
});

describe("RPC fallback", () => {
  it("tries the next public RPC after the primary returns HTTP 429", async () => {
    const urls = chainRpcUrls("robinhood");
    assert.equal(urls[0], EVM_CHAINS.robinhood.rpc);
    assert.equal(urls.includes("https://robinhood.drpc.org"), true);
    const seen = [];
    globalThis.fetch = async (url, options) => {
      seen.push(String(url));
      if (String(url) === EVM_CHAINS.robinhood.rpc) return jsonRpcHttp(429);
      return jsonRpcResult("0xabc");
    };
    try {
      const result = await evmRpc("robinhood", "eth_blockNumber", [], { ttlMs: 1, timeoutMs: 1000 });
      assert.equal(result, "0xabc");
      assert.equal(seen[0], EVM_CHAINS.robinhood.rpc);
      assert.equal(seen.length > 1, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("falls back on Ink when the primary RPC returns HTTP 503", async () => {
    const seen = [];
    globalThis.fetch = async (url) => {
      seen.push(String(url));
      if (String(url) === EVM_CHAINS.ink.rpc) return jsonRpcHttp(503);
      return jsonRpcResult("0xdef");
    };
    try {
      const result = await evmRpc("ink", "eth_blockNumber", [], { ttlMs: 1, timeoutMs: 1000 });
      assert.equal(result, "0xdef");
      assert.equal(seen.includes("https://rpc-ten.inkonchain.com") || seen.includes("https://ink.drpc.org"), true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("launchpad detection", () => {
  it("detects Sentry V5 and a locked LP vault", async () => {
    const rpcCall = async (method, params) => {
      const res = await mockChainRpc({ chain: "ink", sentry: true, locked: true })("https://rpc-gel.inkonchain.com", {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const data = await res.json();
      return data.result;
    };
    const launchpad = await inspectLaunchpad({ chain: "ink", address: TOKEN, rpcCall });
    assert.equal(launchpad.detected, true);
    assert.equal(launchpad.name, "sentry");
    assert.equal(launchpad.version, "v5");
    assert.equal(launchpad.uniswap_v4_hook, true);
    assert.equal(launchpad.lp_locked_via_launchpad, true);
    assert.equal(launchpad.status, "checked");
  });

  it("detects Hookit Factory v3 from tokenLaunchId and poolKeyOfMarket", async () => {
    const rpcCall = async (method, params) => {
      const res = await mockChainRpc({ chain: "ink", hookit: true })("https://rpc-gel.inkonchain.com", {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const data = await res.json();
      return data.result;
    };
    const launchpad = await inspectLaunchpad({ chain: "ink", address: TOKEN, rpcCall });
    assert.equal(launchpad.detected, true);
    assert.equal(launchpad.name, "hookit");
    assert.equal(launchpad.uniswap_v4_hook, true);
    assert.equal(launchpad.status, "checked");
  });

  it("detects Pons V3 from factory hookOf", async () => {
    const rpcCall = async (method, params) => {
      const res = await mockChainRpc({ chain: "robinhood", pons: true })("https://rpc.mainnet.chain.robinhood.com", {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const data = await res.json();
      return data.result;
    };
    const launchpad = await inspectLaunchpad({ chain: "robinhood", address: TOKEN, rpcCall });
    assert.equal(launchpad.detected, true);
    assert.equal(launchpad.name, "pons");
    assert.equal(launchpad.version, "v3");
    assert.equal(launchpad.uniswap_v4_hook, true);
  });

  it("returns insufficient_data when public RPC cannot read launchpad contracts", async () => {
    const rpcCall = async () => {
      throw new Error("HTTP 429 from public RPC");
    };
    const launchpad = await inspectLaunchpad({ chain: "ink", address: TOKEN, rpcCall });
    assert.equal(launchpad.status, "insufficient_data");
    assert.equal(launchpad.detected, false);
    assert.equal(launchpad.lp_locked_via_launchpad, null);
  });
});

describe("pre-trade Schema v2 on robinhood and ink", () => {
  after(() => {
    globalThis.fetch = originalFetch;
  });

  it("returns Schema v2 for chain=4663 with launchpad field", async () => {
    globalThis.fetch = mockChainRpc({ chain: "robinhood", pons: true });
    const result = await preTradeCheck({ chain: "4663", address: TOKEN });
    assert.equal(result.status, 200);
    assert.equal(result.body.chain, "robinhood");
    assert.equal(result.body.schema_version, SCHEMA_VERSION);
    assert.equal(["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"].includes(result.body.verdict_rating), true);
    assert.equal(result.body.verdict.disclaimer.includes("SAFE"), false);
    assert.equal(typeof result.body.launchpad, "object");
    assert.equal(result.body.launchpad.name, "pons");
    assert.equal(JSON.stringify(result.body).includes('"SAFE"'), false);
  });

  it("returns Schema v2 for chain=57073 and reflects Sentry LP lock", async () => {
    globalThis.fetch = mockChainRpc({ chain: "ink", sentry: true, locked: true });
    const result = await preTradeCheck({ chain: "57073", address: TOKEN });
    assert.equal(result.status, 200);
    assert.equal(result.body.chain, "ink");
    assert.equal(result.body.schema_version, "2.0");
    assert.equal(result.body.launchpad.name, "sentry");
    assert.equal(result.body.launchpad.lp_locked_via_launchpad, true);
    assert.equal(result.body.lp_locked_or_burned, true);
    assert.equal(result.body.simulation.status === "checked" || result.body.simulation.status === "not_checked", true);
  });
});

describe("metrics by_chain tracking", () => {
  it("aggregates robinhood and ink verdicts and resolves outcomes", async () => {
    const records = [
      sanitizeVerdictRecord({
        id: "rh1",
        chain: "4663",
        address: TOKEN,
        verdict: "ELEVATED_RISK",
        reason_codes: [],
        timestamp: "2026-12-01T00:00:00.000Z",
        baseline_price_usd: 1,
        baseline_liquidity_usd: 20000,
      }),
      sanitizeVerdictRecord({
        id: "ink1",
        chain: "inkonchain",
        address: TOKEN,
        verdict: "HIGH_RISK",
        reason_codes: ["NO_LIQUIDITY"],
        timestamp: "2026-12-01T00:00:00.000Z",
        baseline_price_usd: 1,
        baseline_liquidity_usd: 5000,
      }),
    ];
    assert.equal(records[0].chain, "robinhood");
    assert.equal(records[1].chain, "ink");
    const metrics = aggregateMetrics(records, { now: new Date("2026-12-26T00:00:00.000Z") });
    assert.equal(metrics.by_chain.robinhood.total, 1);
    assert.equal(metrics.by_chain.ink.total, 1);
    assert.equal(metrics.by_chain.ink.high_risk, 1);

    const resolved = await resolveRecordOutcomes(records[0], {
      now: new Date("2026-12-26T00:00:00.000Z"),
      deps: {
        priceFn: async () => 1,
        liquidityFn: async () => 20000,
        sellFn: async () => true,
      },
    });
    assert.equal(resolved.outcome_24h, "ALIVE");
    assert.equal(resolved.outcome_7d, "ALIVE");
  });
});

describe("HTTP discovery for new chains", () => {
  before(async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: {
        ...process.env,
        PORT: String(PORT),
        CDP_API_KEY_ID: "",
        CDP_API_KEY_SECRET: "",
        X402_VERDICTS_RUNTIME_PATH: process.env.X402_VERDICTS_RUNTIME_PATH,
        X402_VERDICTS_PATH: process.env.X402_VERDICTS_PATH,
        X402_METRICS_PATH: process.env.X402_METRICS_PATH,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
  });

  it("lists robinhood and ink on unpaid /pre-trade, /llms.txt, and /metrics.json", async () => {
    const unpaid = await fetch(`${BASE}/pre-trade?chain=robinhood&address=${TOKEN}`);
    assert.equal(unpaid.status, 402);
    const ink = await fetch(`${BASE}/pre-trade?chain=ink&address=${TOKEN}`);
    assert.equal(ink.status, 402);
    const llms = await (await fetch(`${BASE}/llms.txt`)).text();
    assert.match(llms, /robinhood/);
    assert.match(llms, /ink/);
    assert.match(llms, /Pons/);
    assert.match(llms, /Sentry/);
    assert.match(llms, /Hookit/);
    const metrics = await (await fetch(`${BASE}/metrics.json`)).json();
    assert.equal(metrics.schema_version, "1.0");
    assert.equal(typeof metrics.by_chain, "object");
    const html = await (await fetch(`${BASE}/metrics`)).text();
    assert.match(html, /Robinhood Chain and Ink/);
  });
});
