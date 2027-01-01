import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  aggregateMetrics,
  appendPreTradeVerdict,
  appendVerdictRecord,
  buildVerdictRecord,
  classifyOutcome,
  loadLiveMetrics,
  mergeVerdicts,
  parseJsonl,
  readRuntimeJsonl,
  recordContainsForbiddenFields,
  sanitizeVerdictRecord,
} from "../metrics.mjs";
import { fetchRuntimeVerdicts, runUpdateMetrics } from "../scripts/update-metrics.mjs";

const PORT = 14041;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = new URL("..", import.meta.url);
const WETH = "0x4200000000000000000000000000000000000006";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "x402-metrics-"));
const runtimePath = path.join(tmpDir, "verdicts-runtime.jsonl");
const committedPath = path.join(tmpDir, "verdicts.jsonl");
const metricsPath = path.join(tmpDir, "metrics.json");

process.env.X402_VERDICTS_RUNTIME_PATH = runtimePath;
process.env.X402_VERDICTS_PATH = committedPath;
process.env.X402_METRICS_PATH = metricsPath;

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

function sampleBody(overrides = {}) {
  return {
    chain: "base",
    address: "0x4200000000000000000000000000000000000006",
    verdict_rating: "LOW_RISK",
    verdict: { rating: "LOW_RISK" },
    reason_codes: ["DEPLOYER_INSUFFICIENT_DATA"],
    data_timestamp: "2026-12-20T00:00:00.000Z",
    price: { ok: true, priceUsd: 100 },
    liquidity: { ok: true, totalLiquidityUsd: 180000, topPools: [{ liquidityUsd: 180000 }] },
    can_sell: true,
    ip: "203.0.113.9",
    payer: "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb",
    authorization: "Bearer secret",
    ...overrides,
  };
}

describe("verdict logging privacy", () => {
  it("stores only allowed verdict fields and never IP or payer data", () => {
    fs.writeFileSync(runtimePath, "");
    const record = appendPreTradeVerdict(sampleBody());
    assert.equal(record.chain, "base");
    assert.equal(record.address, WETH);
    assert.equal(record.verdict, "LOW_RISK");
    assert.deepEqual(record.reason_codes, ["DEPLOYER_INSUFFICIENT_DATA"]);
    assert.equal(record.baseline_price_usd, 100);
    assert.equal(record.baseline_liquidity_usd, 180000);
    assert.equal(record.baseline_can_sell, true);
    assert.equal(recordContainsForbiddenFields(record), false);
    const dumped = JSON.stringify(record).toLowerCase();
    assert.equal(dumped.includes("203.0.113.9"), false);
    assert.equal(dumped.includes("0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb"), false);
    assert.equal(dumped.includes("bearer"), false);
    assert.equal(dumped.includes("payer"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(record, "ip"), false);
    const lines = parseJsonl(fs.readFileSync(runtimePath, "utf8"));
    assert.equal(lines.length, 1);
    assert.equal(recordContainsForbiddenFields(lines[0]), false);
  });

  it("strips forbidden keys during sanitize", () => {
    const clean = sanitizeVerdictRecord({
      id: "abc",
      chain: "Base",
      address: "0x4200000000000000000000000000000000000006",
      verdict: "HIGH_RISK",
      reason_codes: ["HONEYPOT_SELL_FAILED", "SAFE"],
      timestamp: "2026-12-20T00:00:00.000Z",
      ip: "127.0.0.1",
      payer: "0xabc",
    });
    assert.equal(clean.verdict, "HIGH_RISK");
    assert.equal(clean.reason_codes.includes("SAFE"), false);
    assert.equal(clean.ip, undefined);
    assert.equal(clean.payer, undefined);
  });
});

describe("outcome classifier", () => {
  it("marks RUGGED on a verified LP drop of at least 90 percent", () => {
    assert.equal(
      classifyOutcome({
        baseline_liquidity_usd: 100000,
        current_liquidity_usd: 10000,
        baseline_price_usd: 1,
        current_price_usd: 1,
        current_can_sell: true,
      }),
      "RUGGED"
    );
  });

  it("marks SELL_FAILED when read-only sell simulation fails", () => {
    assert.equal(
      classifyOutcome({
        baseline_liquidity_usd: 100000,
        current_liquidity_usd: 95000,
        baseline_price_usd: 1,
        current_price_usd: 1,
        current_can_sell: false,
      }),
      "SELL_FAILED"
    );
  });

  it("marks PRICE_CRASH on a verified USD price drop of at least 95 percent", () => {
    assert.equal(
      classifyOutcome({
        baseline_liquidity_usd: 100000,
        current_liquidity_usd: 95000,
        baseline_price_usd: 1,
        current_price_usd: 0.05,
        current_can_sell: true,
      }),
      "PRICE_CRASH"
    );
  });

  it("marks missing price or liquidity as UNKNOWN, never RUGGED", () => {
    assert.equal(
      classifyOutcome({
        baseline_liquidity_usd: 100000,
        current_liquidity_usd: null,
        baseline_price_usd: 1,
        current_price_usd: 1,
      }),
      "UNKNOWN"
    );
    assert.equal(
      classifyOutcome({
        baseline_liquidity_usd: 100000,
        current_liquidity_usd: 100000,
        baseline_price_usd: 1,
        current_price_usd: null,
      }),
      "UNKNOWN"
    );
    assert.equal(
      classifyOutcome({
        baseline_liquidity_usd: 100000,
        current_liquidity_usd: null,
        baseline_price_usd: 1,
        current_price_usd: null,
      }),
      "UNKNOWN"
    );
  });

  it("marks OK when on-chain checks succeed and no rug condition triggers", () => {
    assert.equal(
      classifyOutcome({
        baseline_liquidity_usd: 100000,
        current_liquidity_usd: 90000,
        baseline_price_usd: 1,
        current_price_usd: 0.8,
        current_can_sell: true,
      }),
      "OK"
    );
  });

  it("marks UNKNOWN when RPC failed or the baseline is not comparable", () => {
    assert.equal(classifyOutcome({ rpcFailed: true, baseline_price_usd: 1, current_price_usd: 1 }), "UNKNOWN");
    assert.equal(
      classifyOutcome({
        baseline_price_usd: null,
        baseline_liquidity_usd: null,
        current_price_usd: 1,
        current_liquidity_usd: 1000,
        current_can_sell: true,
      }),
      "UNKNOWN"
    );
  });
});

describe("metrics aggregation math", () => {
  it("counts by_chain, HIGH_RISK rug rate, LOW_RISK misses, and small_sample_note", () => {
    const records = [
      {
        id: "1",
        chain: "base",
        address: WETH,
        verdict: "HIGH_RISK",
        reason_codes: ["HONEYPOT_SELL_FAILED"],
        timestamp: "2026-12-01T00:00:00.000Z",
        outcome_24h: "RUGGED",
        outcome_7d: "RUGGED",
      },
      {
        id: "2",
        chain: "base",
        address: WETH,
        verdict: "HIGH_RISK",
        reason_codes: [],
        timestamp: "2026-12-01T00:00:00.000Z",
        outcome_24h: "OK",
        outcome_7d: "OK",
      },
      {
        id: "3",
        chain: "ethereum",
        address: "0x1111111111111111111111111111111111111111",
        verdict: "LOW_RISK",
        reason_codes: [],
        timestamp: "2026-12-01T00:00:00.000Z",
        outcome_24h: "RUGGED",
        outcome_7d: "OK",
      },
      {
        id: "4",
        chain: "solana",
        address: "So11111111111111111111111111111111111111112",
        verdict: "INSUFFICIENT_DATA",
        reason_codes: [],
        timestamp: "2026-12-01T00:00:00.000Z",
        outcome_24h: "UNKNOWN",
        outcome_7d: null,
      },
    ];
    const metrics = aggregateMetrics(records, { now: new Date("2026-12-26T00:00:00.000Z") });
    assert.equal(metrics.schema_version, "1.0");
    assert.equal(metrics.generated_at, "2026-12-26T00:00:00.000Z");
    assert.equal(metrics.total_verdicts, 4);
    assert.equal(metrics.by_chain.base.total, 2);
    assert.equal(metrics.by_chain.base.high_risk, 2);
    assert.equal(metrics.by_chain.ethereum.low_risk, 1);
    assert.equal(metrics.by_verdict.HIGH_RISK, 2);
    assert.equal(metrics.by_verdict.LOW_RISK, 1);
    assert.equal(metrics.outcomes_24h.checked, 4);
    assert.equal(metrics.outcomes_24h.rugged, 2);
    assert.equal(metrics.outcomes_24h.high_risk_checked, 2);
    assert.equal(metrics.outcomes_24h.high_risk_rugged, 1);
    assert.equal(metrics.outcomes_24h.high_risk_rug_rate, 0.5);
    assert.equal(metrics.outcomes_24h.low_risk_checked, 1);
    assert.equal(metrics.outcomes_24h.low_risk_misses, 1);
    assert.equal(metrics.outcomes_24h.low_risk_miss_rate, 1);
    assert.equal(metrics.outcomes_7d.low_risk_misses, 0);
    assert.equal(metrics.sample_size, 4);
    assert.match(metrics.small_sample_note, /below 30/);
    assert.equal(JSON.stringify(metrics).includes("SAFE"), false);
  });

  it("clears small_sample_note once sample_size is at least 30", () => {
    const records = Array.from({ length: 30 }, (_, i) => ({
      id: `r${i}`,
      chain: "base",
      address: WETH,
      verdict: "ELEVATED_RISK",
      reason_codes: [],
      timestamp: "2026-12-01T00:00:00.000Z",
      outcome_24h: "OK",
    }));
    const metrics = aggregateMetrics(records, { now: new Date("2026-12-26T00:00:00.000Z") });
    assert.equal(metrics.sample_size, 30);
    assert.equal(metrics.small_sample_note, null);
  });

  it("deduplicates runtime verdicts by id when merging", () => {
    const committed = [
      sanitizeVerdictRecord({
        id: "same",
        chain: "base",
        address: WETH,
        verdict: "LOW_RISK",
        timestamp: "2026-12-01T00:00:00.000Z",
        outcome_24h: "OK",
      }),
    ];
    const runtime = [
      sanitizeVerdictRecord({
        id: "same",
        chain: "base",
        address: WETH,
        verdict: "LOW_RISK",
        timestamp: "2026-12-01T00:00:00.000Z",
      }),
      sanitizeVerdictRecord({
        id: "new",
        chain: "base",
        address: WETH,
        verdict: "HIGH_RISK",
        timestamp: "2026-12-02T00:00:00.000Z",
      }),
    ];
    const merged = mergeVerdicts(committed, runtime);
    assert.equal(merged.length, 2);
    assert.equal(merged.find((row) => row.id === "same").outcome_24h, "OK");
  });
});

describe("update-metrics snapshot", () => {
  it("handles an unreachable runtime source and writes honest empty metrics", async () => {
    fs.writeFileSync(committedPath, "");
    const result = await runUpdateMetrics({
      now: new Date("2026-12-26T00:00:00.000Z"),
      sourceUrl: "https://example.invalid/metrics/verdicts.jsonl",
      fetchImpl: async () => {
        throw new Error("unreachable");
      },
      verdictsPath: committedPath,
      metricsPath,
      deps: {
        priceFn: async () => 1,
        liquidityFn: async () => 1000,
        sellFn: async () => true,
      },
    });
    assert.equal(result.fetched, 0);
    assert.equal(result.metrics.total_verdicts, 0);
    assert.equal(result.metrics.sample_size, 0);
    assert.match(result.metrics.small_sample_note, /below 30/);
  });

  it("returns an empty list when the runtime source is empty", async () => {
    const rows = await fetchRuntimeVerdicts("https://example.test/metrics/verdicts.jsonl", async () => ({
      ok: true,
      text: async () => "",
    }));
    assert.deepEqual(rows, []);
  });
});

describe("live metrics HTTP routes", () => {
  before(async () => {
    fs.writeFileSync(runtimePath, "");
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT.pathname,
      env: {
        ...process.env,
        PORT: String(PORT),
        CDP_API_KEY_ID: "",
        CDP_API_KEY_SECRET: "",
        X402_VERDICTS_RUNTIME_PATH: runtimePath,
        X402_VERDICTS_PATH: committedPath,
        X402_METRICS_PATH: metricsPath,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
  });

  it("serves free /metrics, /metrics.json, and /metrics/verdicts.jsonl", async () => {
    const htmlRes = await fetch(`${BASE}/metrics`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get("content-type") || "", /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /\/metrics\.json/);
    assert.match(html, /data\/verdicts\.jsonl/);
    assert.match(html, /HIGH_RISK/);
    assert.match(html, /LOW_RISK/);
    assert.match(html, /Example cases/);
    assert.match(html, /By launchpad/);
    assert.match(html, /sample size/i);
    assert.equal(html.includes('"SAFE"'), false);
    assert.match(html, /not a guarantee of token safety/);

    const jsonRes = await fetch(`${BASE}/metrics.json`);
    assert.equal(jsonRes.status, 200);
    const metrics = await jsonRes.json();
    assert.equal(metrics.schema_version, "1.0");
    assert.equal(typeof metrics.generated_at, "string");
    assert.equal(typeof metrics.total_verdicts, "number");
    assert.equal(typeof metrics.by_chain, "object");
    assert.equal(typeof metrics.by_launchpad, "object");
    assert.equal(typeof metrics.dates_covered, "object");
    assert.equal(Array.isArray(metrics.example_cases), true);
    assert.equal(typeof metrics.by_verdict.LOW_RISK, "number");
    assert.equal(typeof metrics.outcomes_24h.checked, "number");
    assert.equal(typeof metrics.outcomes_7d.checked, "number");
    assert.equal(typeof metrics.sample_size, "number");
    assert.equal(metrics.sample_size < 30, metrics.small_sample_note != null);

    const jsonlRes = await fetch(`${BASE}/metrics/verdicts.jsonl`);
    assert.equal(jsonlRes.status, 200);
    assert.match(jsonlRes.headers.get("content-type") || "", /ndjson|json|text/);
  });

  it("links /metrics from the storefront, llms.txt, and openapi.json", async () => {
    const home = await (await fetch(`${BASE}/`, { headers: { accept: "text/html" } })).text();
    assert.match(home, /\/metrics/);
    const catalog = await (await fetch(`${BASE}/?format=json`)).json();
    assert.ok(catalog.free.includes("/metrics"));
    assert.ok(catalog.free.includes("/metrics.json"));
    const llms = await (await fetch(`${BASE}/llms.txt`)).text();
    assert.match(llms, /GET \/metrics/);
    assert.match(llms, /GET \/metrics\.json/);
    const spec = await (await fetch(`${BASE}/openapi.json`)).json();
    assert.ok(spec.paths["/metrics"]);
    assert.ok(spec.paths["/metrics.json"]);
    assert.ok(spec.paths["/metrics/verdicts.jsonl"]);
    assert.deepEqual(spec.paths["/metrics"].get.security, []);
    assert.equal(spec.paths["/pre-trade"].get.responses["200"].content["application/json"].schema.properties.metrics_url.type, "string");
    const paid = await fetch(`${BASE}/pre-trade?chain=base&address=${WETH}`);
    assert.equal(paid.status, 402);
  });

  it("logs a trial verdict without IP or payer fields and exposes metrics_url", async () => {
    const res = await fetch(`${BASE}/pre-trade?trial=true&chain=base&address=${WETH}`, {
      headers: { "x-forwarded-for": "203.0.113.77" },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.metrics_url, "/metrics");
    assert.equal(body.schema_version, "2.0");
    assert.ok(["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"].includes(body.verdict_rating));

    const jsonl = await (await fetch(`${BASE}/metrics/verdicts.jsonl`)).text();
    assert.match(jsonl, /"chain":"base"/);
    assert.equal(jsonl.includes("203.0.113.77"), false);
    assert.equal(jsonl.toLowerCase().includes("payer"), false);
    assert.equal(jsonl.toLowerCase().includes("x-forwarded-for"), false);
    const rows = parseJsonl(jsonl);
    assert.ok(rows.length >= 1);
    for (const row of rows) {
      assert.equal(recordContainsForbiddenFields(row), false);
      assert.equal(row.address, WETH);
    }

    const live = await (await fetch(`${BASE}/metrics.json`)).json();
    assert.ok(live.total_verdicts >= 1);
    const page = await (await fetch(`${BASE}/metrics`)).text();
    assert.match(page, /Total verdicts/);
  });
});

describe("runtime helpers", () => {
  it("builds a verdict record from a Schema v2 body", () => {
    const record = buildVerdictRecord(sampleBody({ address: "0x4200000000000000000000000000000000000006" }), {
      id: "fixed",
    });
    assert.equal(record.id, "fixed");
    assert.equal(record.baseline_can_sell, true);
  });

  it("reads runtime JSONL through the metrics helper", () => {
    appendVerdictRecord(
      buildVerdictRecord(sampleBody(), { id: "helper-1", timestamp: "2026-12-20T00:00:00.000Z" }),
      runtimePath
    );
    const text = readRuntimeJsonl();
    assert.match(text, /helper-1/);
    const live = loadLiveMetrics({ now: new Date("2026-12-26T00:00:00.000Z") });
    assert.ok(live.total_verdicts >= 1);
  });
});
