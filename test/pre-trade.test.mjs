import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { PAID_ROUTES } from "../discovery.mjs";
import { TOOLS } from "../mcp/catalog.mjs";
import { applyNewTokenCap, buildScreenSummary, buildVerdict, preTradeCheck, scoreConfidence, SCREEN_NOTE, VERDICT_DISCLAIMER } from "../pretrade.mjs";
import { PRETRADE_CHAINS } from "../onchain.mjs";

const PORT = 14025;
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

function decodePaymentRequired(header) {
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}

describe("pre-trade validation and screen summary", () => {
  it("requires chain and address and rejects unknown chains", async () => {
    const missing = await preTradeCheck({});
    assert.equal(missing.status, 400);
    assert.match(missing.body.error, /chain and address/);
    assert.deepEqual(missing.body.supportedChains, PRETRADE_CHAINS);

    const unknown = await preTradeCheck({ chain: "fantom", address: "0x4200000000000000000000000000000000000006" });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error, "Unknown chain");

    const badEvm = await preTradeCheck({ chain: "base", address: "not-an-address" });
    assert.equal(badEvm.status, 400);

    const badSol = await preTradeCheck({ chain: "solana", address: "0x4200000000000000000000000000000000000006" });
    assert.equal(badSol.status, 400);
  });

  it("builds a labeled automated on-chain screen summary", () => {
    const summary = buildScreenSummary({
      chain: "base",
      price: { ok: true, priceUsd: 1488.23, source: "Chainlink AggregatorV3 latestRoundData" },
      liquidity: { ok: true, poolCount: 2, topPools: [{ liquidityUsd: 180000 }] },
      safety: { ok: true, verdict: "PASS", redFlags: [], warnings: [], proxy: false, ownerRenounced: true },
      gas: { ok: true, gasPriceGwei: 0.006 },
    });
    assert.equal(summary.note, SCREEN_NOTE);
    assert.match(summary.note, /Market data and automated on-chain screen only, not financial advice/);
    assert.match(summary.text, /1488\.23/);
    assert.match(summary.text, /PASS/);
    assert.ok(summary.flags.length >= 3);
  });

  it("builds LOW_RISK / ELEVATED_RISK / HIGH_RISK / INSUFFICIENT_DATA ratings from on-chain sections", () => {
    const low = buildVerdict({
      chain: "base",
      price: { ok: true, priceUsd: 1488.23, source: "Chainlink AggregatorV3 latestRoundData" },
      liquidity: { ok: true, poolCount: 2, totalLiquidityUsd: 180000 },
      safety: { ok: true, verdict: "PASS", riskLevel: "LOW", redFlags: [], warnings: [], proxy: false, ownerRenounced: true, bytecodeSize: 3124 },
      gas: { ok: true, gasPriceGwei: 0.006 },
    });
    assert.equal(low.rating, "LOW_RISK");
    assert.equal(low.confidence, "high");
    assert.equal(low.disclaimer, VERDICT_DISCLAIMER);
    assert.equal(low.disclaimer.includes("SAFE"), false);
    assert.ok(low.reasons.length >= 3);
    assert.equal(low.reasons.some((reason) => /SAFE|guarantee of token safety/i.test(reason) && !/not a guarantee/.test(reason)), false);

    const high = buildVerdict({
      chain: "base",
      price: { ok: true, priceUsd: 1 },
      liquidity: { ok: true, poolCount: 0, totalLiquidityUsd: null },
      safety: { ok: true, verdict: "SKIP", riskLevel: "HIGH", redFlags: ["No contract bytecode at this address."], warnings: [], proxy: true },
      gas: { ok: true },
    });
    assert.equal(high.rating, "HIGH_RISK");

    const unknown = buildVerdict({
      chain: "base",
      price: { ok: false, error: "timeout" },
      liquidity: { ok: false, error: "timeout" },
      safety: { ok: false, error: "timeout" },
      gas: { ok: false, error: "timeout" },
    });
    assert.equal(unknown.rating, "INSUFFICIENT_DATA");
    assert.equal(unknown.confidence, "low");
  });

  it("caps tokens younger than 72 hours at ELEVATED_RISK and keeps two-hour tokens at low confidence", () => {
    const capped = applyNewTokenCap(
      { rating: "LOW_RISK", confidence: "high", reasons: ["ok"] },
      { token_age_seconds: 3 * 60 * 60 }
    );
    assert.equal(capped.rating, "ELEVATED_RISK");
    assert.match(capped.reasons.join(" "), /3 hours/);
    assert.equal(
      applyNewTokenCap({ rating: "LOW_RISK", reasons: [] }, { token_age_seconds: 80 * 60 * 60 }).rating,
      "LOW_RISK"
    );
    assert.equal(scoreConfidence({ ageSeconds: 90 * 60, sectionsOk: 4, rating: "ELEVATED_RISK", lpLockedOrBurned: true, holderHistoryKnown: true }), "low");
    assert.equal(scoreConfidence({ ageSeconds: 10 * 24 * 60 * 60, sectionsOk: 4, rating: "LOW_RISK", lpLockedOrBurned: true, holderHistoryKnown: true }), "high");
  });

  it("lists /pre-trade in discovery and MCP catalogs at $0.01", () => {
    const route = PAID_ROUTES.find((row) => row.path === "/pre-trade");
    assert.ok(route);
    assert.equal(route.price, "$0.01");
    assert.equal(route.atomic, "10000");
    assert.match(route.description, /screenSummary/);
    assert.match(route.description, /verdict/);
    const tool = TOOLS.find((row) => row.name === "x402_pre_trade");
    assert.equal(tool.path, "/pre-trade");
    assert.equal(tool.price, "$0.01");
    assert.deepEqual(tool.inputSchema.required, ["chain", "address"]);
  });
});

describe("live unpaid /pre-trade paywall", () => {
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

  it("returns 402 with $0.01 / 10000 atomic USDC and bazaar metadata", async () => {
    const res = await fetch(`${BASE}/pre-trade?chain=base&address=0x4200000000000000000000000000000000000006`);
    assert.equal(res.status, 402);
    const payload = decodePaymentRequired(res.headers.get("payment-required"));
    const amount = String(payload.accepts[0].amount || payload.accepts[0].maxAmountRequired || "");
    assert.ok(amount === "10000" || payload.accepts[0].price === "$0.01" || JSON.stringify(payload).includes("10000"));
    assert.ok(payload.extensions?.bazaar);
    const llms = await (await fetch(`${BASE}/llms.txt`)).text();
    assert.match(llms, /GET \/pre-trade/);
    const html = await (await fetch(`${BASE}/`, { headers: { accept: "text/html" } })).text();
    assert.match(html, /\/pre-trade/);
  });
});
