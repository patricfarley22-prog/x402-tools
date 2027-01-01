import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyDeployerToVerdict, buildVerdict, VERDICT_DISCLAIMER } from "../pretrade.mjs";
import {
  attachSchemaV2,
  computeMaxTradeSizeUsd,
  inspectLpLockedOrBurned,
  REASON_CODES,
  REASON_CODE_SET,
  SCHEMA_VERSION,
} from "../schema-v2.mjs";
import { notCheckedSimulation } from "../trade-sim.mjs";
import { insufficientDeployer } from "../deployer.mjs";

const PAIR = "0x2222222222222222222222222222222222222222";

const NORMAL_SECTIONS = {
  chain: "base",
  price: { ok: true, priceUsd: 1, source: "Chainlink AggregatorV3 latestRoundData" },
  liquidity: {
    ok: true,
    poolCount: 1,
    totalLiquidityUsd: 180000,
    topPools: [{ pairAddress: PAIR, liquidityUsd: 180000 }],
  },
  safety: {
    ok: true,
    verdict: "PASS",
    riskLevel: "LOW",
    redFlags: [],
    warnings: [],
    proxy: false,
    owner: null,
    ownerRenounced: true,
    mintSelector: false,
    pauseSelector: false,
    blacklistSelector: false,
    bytecodeSize: 3124,
  },
  gas: { ok: true, gasPriceGwei: 0.006 },
};

function checkedSimulation(overrides = {}) {
  return {
    status: "checked",
    method: "eth_simulateV1",
    pool: PAIR,
    can_buy: true,
    can_sell: true,
    buy_tax: 0,
    sell_tax: 0,
    buy_gas: 120000,
    sell_gas: 110000,
    note: "Read-only V2 buy and sell simulation completed against the discovered pool.",
    ...overrides,
  };
}

function okDeployer(overrides = {}) {
  return {
    status: "ok",
    address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    creation_block: 10,
    creation_tx: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    deployer_tx_count: 1,
    prior_tokens_found: 0,
    prior_rugs_found: 0,
    prior_rug_signals: [],
    note: "Deployer nonce is 1, so this creation transaction is the deployer's only sent transaction.",
    ...overrides,
  };
}

function assemble({ sections = NORMAL_SECTIONS, simulation, deployer, lpLockedOrBurned = true } = {}) {
  const sim = simulation === undefined ? checkedSimulation() : simulation;
  const dep = deployer === undefined ? okDeployer() : deployer;
  const verdict = applyDeployerToVerdict(buildVerdict({ ...sections, simulation: sim }), dep);
  return attachSchemaV2(
    {
      tool: "Pre-trade combo",
      chain: sections.chain,
      address: "0x1111111111111111111111111111111111111111",
      checkedAt: "2026-12-26T00:00:00.000Z",
      price: sections.price,
      liquidity: sections.liquidity,
      safety: sections.safety,
      gas: sections.gas,
      simulation: sim,
      deployer: dep,
      screenSummary: { flags: [], text: "", note: "Market data and automated on-chain screen only, not financial advice" },
      verdict,
      sources: ["public JSON-RPC", "Chainlink", "on-chain DEX pools"],
      note: "Market data and automated on-chain screen only, not financial advice",
    },
    { lpLockedOrBurned }
  );
}

function assertSchemaV2Contract(body) {
  assert.equal(body.schema_version, "2.0");
  assert.equal(body.schema_version, SCHEMA_VERSION);
  assert.equal(typeof body.verdict, "object");
  assert.equal(["LOW_RISK", "ELEVATED_RISK", "HIGH_RISK", "INSUFFICIENT_DATA"].includes(body.verdict.rating), true);
  assert.equal(["high", "medium", "low"].includes(body.verdict.confidence), true);
  assert.equal(Array.isArray(body.verdict.reasons), true);
  assert.equal(typeof body.verdict.disclaimer, "string");
  assert.equal(body.verdict.disclaimer, VERDICT_DISCLAIMER);
  assert.equal(body.verdict.disclaimer.includes("SAFE"), false);
  assert.equal(body.verdict_rating, body.verdict.rating);
  assert.equal(Array.isArray(body.reason_codes), true);
  for (const code of body.reason_codes) {
    assert.equal(typeof code, "string");
    assert.equal(REASON_CODE_SET.has(code), true, `undocumented reason code ${code}`);
    assert.notEqual(code, "SAFE");
    assert.match(code, /^[A-Za-z0-9_]+$/);
  }
  assert.equal(body.reason_codes.includes("SAFE"), false);
  assert.equal(body.buy_tax === null || typeof body.buy_tax === "number", true);
  assert.equal(body.sell_tax === null || typeof body.sell_tax === "number", true);
  assert.equal(body.can_sell === null || typeof body.can_sell === "boolean", true);
  assert.equal(typeof body.max_trade_size_usd, "object");
  assert.equal(body.max_trade_size_usd.impact_2pct === null || typeof body.max_trade_size_usd.impact_2pct === "number", true);
  assert.equal(body.max_trade_size_usd.impact_5pct === null || typeof body.max_trade_size_usd.impact_5pct === "number", true);
  assert.equal(body.lp_locked_or_burned === null || typeof body.lp_locked_or_burned === "boolean", true);
  assert.equal(typeof body.owner_powers, "object");
  for (const key of ["can_mint", "can_pause", "can_blacklist", "owner_renounced"]) {
    const value = body.owner_powers[key];
    assert.equal(value === null || typeof value === "boolean", true, key);
  }
  assert.equal(typeof body.deployer, "object");
  assert.equal(typeof body.deployer.status, "string");
  assert.equal(typeof body.data_timestamp, "string");
  assert.equal(Number.isNaN(Date.parse(body.data_timestamp)), false);
  assert.equal(body.confidence, body.verdict.confidence);
  assert.equal(Array.isArray(body.not_checked), true);
  for (const name of body.not_checked) assert.equal(typeof name, "string");
  assert.equal(body.price != null, true);
  assert.equal(body.liquidity != null, true);
  assert.equal(body.safety != null, true);
  assert.equal(body.gas != null, true);
  assert.equal(body.simulation != null, true);
  assert.equal(body.screenSummary != null, true);
}

describe("Schema v2 contract", () => {
  it("exposes every Schema v2 top-level field with the documented types", () => {
    const body = assemble();
    assertSchemaV2Contract(body);
    assert.equal(body.schema_version, "2.0");
    assert.equal(body.verdict_rating, "LOW_RISK");
    assert.equal(body.verdict.rating, "LOW_RISK");
    assert.equal(body.buy_tax, 0);
    assert.equal(body.sell_tax, 0);
    assert.equal(body.can_sell, true);
    assert.equal(body.owner_powers.can_mint, false);
    assert.equal(body.owner_powers.owner_renounced, true);
    assert.equal(body.deployer.address, "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    assert.equal(body.not_checked.includes("simulation"), false);
    assert.deepEqual(body.reason_codes.filter((code) => !REASON_CODE_SET.has(code)), []);
  });

  it("keeps verdict backward compatible and mirrors verdict_rating", () => {
    const body = assemble();
    assert.deepEqual(Object.keys(body.verdict).sort(), ["confidence", "disclaimer", "rating", "reasons"]);
    assert.equal(body.verdict_rating, body.verdict.rating);
    assert.equal(body.confidence, body.verdict.confidence);
  });
});

describe("Schema v2 token scenarios", () => {
  it("reports a normal token with numeric taxes, can_sell true, and no honeypot code", () => {
    const body = assemble();
    assertSchemaV2Contract(body);
    assert.equal(body.can_sell, true);
    assert.equal(body.buy_tax, 0);
    assert.equal(body.sell_tax, 0);
    assert.equal(body.reason_codes.includes("HONEYPOT_SELL_FAILED"), false);
    assert.equal(body.reason_codes.includes("CANNOT_BUY"), false);
    assert.equal(body.verdict_rating, "LOW_RISK");
  });

  it("marks a honeypot with can_sell false and HONEYPOT_SELL_FAILED", () => {
    const body = assemble({
      simulation: checkedSimulation({
        can_buy: true,
        can_sell: false,
        sell_tax: "not_checked",
        note: "Simulated sell reverted on-chain.",
      }),
    });
    assertSchemaV2Contract(body);
    assert.equal(body.can_sell, false);
    assert.equal(body.reason_codes.includes("HONEYPOT_SELL_FAILED"), true);
    assert.equal(body.verdict_rating, "HIGH_RISK");
    assert.equal(body.verdict.rating, "HIGH_RISK");
  });

  it("reports high-tax tokens with numeric buy_tax/sell_tax and HIGH_SELL_TAX", () => {
    const body = assemble({
      simulation: checkedSimulation({ buy_tax: 10, sell_tax: 25 }),
    });
    assertSchemaV2Contract(body);
    assert.equal(body.buy_tax, 10);
    assert.equal(body.sell_tax, 25);
    assert.equal(typeof body.buy_tax, "number");
    assert.equal(typeof body.sell_tax, "number");
    assert.equal(body.reason_codes.includes("HIGH_SELL_TAX"), true);
    assert.equal(body.reason_codes.includes("ELEVATED_TAX"), true);
    assert.equal(body.verdict_rating, "HIGH_RISK");
  });

  it("returns INSUFFICIENT_DATA, populated not_checked, and null simulation fields on partial RPC fallback", () => {
    const body = assemble({
      sections: {
        chain: "base",
        price: { ok: false, error: "timeout" },
        liquidity: { ok: false, error: "timeout" },
        safety: { ok: false, error: "timeout" },
        gas: { ok: false, error: "timeout" },
      },
      simulation: notCheckedSimulation("Buy/sell simulation was not checked: public RPC pruned historical state."),
      deployer: insufficientDeployer("Public RPC rejected historical eth_getCode, which free non-archive endpoints often prune."),
      lpLockedOrBurned: null,
    });
    assertSchemaV2Contract(body);
    assert.equal(body.verdict_rating, "INSUFFICIENT_DATA");
    assert.equal(body.buy_tax, null);
    assert.equal(body.sell_tax, null);
    assert.equal(body.can_sell, null);
    assert.equal(body.max_trade_size_usd.impact_2pct, null);
    assert.equal(body.max_trade_size_usd.impact_5pct, null);
    assert.equal(body.lp_locked_or_burned, null);
    assert.equal(body.owner_powers.can_mint, null);
    assert.equal(body.not_checked.length > 0, true);
    assert.equal(body.not_checked.includes("simulation"), true);
    assert.equal(body.not_checked.includes("buy_tax"), true);
    assert.equal(body.not_checked.includes("sell_tax"), true);
    assert.equal(body.not_checked.includes("can_sell"), true);
    assert.equal(body.not_checked.includes("max_trade_size_usd"), true);
    assert.equal(body.not_checked.includes("lp_locked_or_burned"), true);
    assert.equal(body.not_checked.includes("deployer"), true);
    assert.equal(body.reason_codes.includes("SIMULATION_NOT_CHECKED"), true);
    assert.equal(body.reason_codes.includes("DEPLOYER_INSUFFICIENT_DATA"), true);
    assert.equal(body.reason_codes.includes("RPC_PARTIAL_DATA"), true);
  });
});

describe("max_trade_size_usd constant-product math", () => {
  it("computes 2 percent and 5 percent impact sizes from verified pool liquidity", () => {
    const size = computeMaxTradeSizeUsd(100000);
    assert.equal(size.impact_2pct, 1020.41);
    assert.equal(size.impact_5pct, 2631.58);

    const body = assemble();
    assert.equal(body.max_trade_size_usd.impact_2pct, 1836.73);
    assert.equal(body.max_trade_size_usd.impact_5pct, 4736.84);
    assert.equal(body.not_checked.includes("max_trade_size_usd"), false);
  });

  it("returns null sizes when pool liquidity is unverified", () => {
    const size = computeMaxTradeSizeUsd(null);
    assert.deepEqual(size, { impact_2pct: null, impact_5pct: null });
  });
});

describe("reason_codes closed set", () => {
  it("emits only documented codes and never includes SAFE", () => {
    const samples = [
      assemble(),
      assemble({
        simulation: checkedSimulation({ can_sell: false, sell_tax: "not_checked" }),
      }),
      assemble({ simulation: checkedSimulation({ buy_tax: 12, sell_tax: 26 }) }),
      assemble({
        sections: {
          chain: "base",
          price: { ok: false, error: "timeout" },
          liquidity: { ok: false, error: "timeout" },
          safety: { ok: false, error: "timeout" },
          gas: { ok: false, error: "timeout" },
        },
        simulation: notCheckedSimulation("not checked"),
        deployer: insufficientDeployer("pruned"),
        lpLockedOrBurned: null,
      }),
    ];
    for (const body of samples) {
      assertSchemaV2Contract(body);
      for (const code of body.reason_codes) {
        assert.equal(REASON_CODES.includes(code), true);
        assert.notEqual(code, "SAFE");
      }
      assert.equal(JSON.stringify(body).includes('"SAFE"'), false);
    }
  });
});

describe("LP burn inspection", () => {
  it("returns true when dead-address LP balances cover at least 90 percent of totalSupply", async () => {
    const rpcCall = async (method, params) => {
      assert.equal(method, "eth_call");
      const data = String(params[0].data);
      if (data.startsWith("0x18160ddd")) return "0x" + (1000n).toString(16).padStart(64, "0");
      return "0x" + (950n).toString(16).padStart(64, "0");
    };
    const locked = await inspectLpLockedOrBurned({ chain: "base", pairAddress: PAIR, rpcCall, timeoutMs: 1000 });
    assert.equal(locked, true);
  });

  it("returns null when burn cannot be verified", async () => {
    const rpcCall = async () => {
      throw new Error("missing trie node (historical state is pruned)");
    };
    const locked = await inspectLpLockedOrBurned({ chain: "base", pairAddress: PAIR, rpcCall, timeoutMs: 1000 });
    assert.equal(locked, null);
  });
});
