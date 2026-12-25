import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildVerdict } from "../pretrade.mjs";
import { simulateTokenTrade, taxPercent } from "../trade-sim.mjs";

const WETH = "0x4200000000000000000000000000000000000006";
const TOKEN = "0x1111111111111111111111111111111111111111";
const PAIR = "0x2222222222222222222222222222222222222222";
const ROUTER = "0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24";

const POOL = {
  pairAddress: PAIR,
  dexId: "uniswap-v2",
  kind: "v2",
  token0: WETH,
  token1: TOKEN,
};

function pad32(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function encodeUint(value) {
  return "0x" + pad32(value);
}

function encodeAmounts(amountIn, amountOut) {
  return "0x" + pad32(32) + pad32(2) + pad32(amountIn) + pad32(amountOut);
}

function okCall(returnData, gasUsed) {
  return { status: "0x1", returnData, gasUsed, logs: [] };
}

function failCall(gasUsed = "0x5208") {
  return { status: "0x0", returnData: "0x", gasUsed, error: { message: "execution reverted" }, logs: [] };
}

function selectorOf(params) {
  return String(params?.[0]?.data || "").slice(0, 10).toLowerCase();
}

function makeRpc({
  expectedBuy,
  expectedSell,
  bought,
  sold,
  buyOk = true,
  sellOk = true,
  simulateUnsupported = false,
  throttle = false,
}) {
  return async (method, params) => {
    if (throttle) throw new Error("HTTP 429 from public RPC");
    if (method === "eth_simulateV1") {
      if (simulateUnsupported) {
        const err = new Error("Method not found");
        err.code = -32601;
        throw err;
      }
      const calls = params[0].blockStateCalls[0].calls;
      if (calls.length === 2) {
        return [
          {
            calls: [
              buyOk ? okCall("0x", "0x2035e") : failCall("0x2035e"),
              buyOk ? okCall(encodeUint(bought), "0x78f6") : okCall(encodeUint(0), "0x78f6"),
            ],
          },
        ];
      }
      return [
        {
          calls: [
            okCall("0x", "0x2035e"),
            okCall(encodeUint(1), "0xd9e9"),
            sellOk ? okCall("0x", "0x1be3e") : failCall("0x1be3e"),
            sellOk ? okCall(encodeUint(sold), "0x78f6") : okCall(encodeUint(0), "0x78f6"),
          ],
        },
      ];
    }
    if (method === "eth_call") {
      if (simulateUnsupported) {
        const err = new Error("Method not found");
        err.code = -32601;
        throw err;
      }
      const selector = selectorOf(params);
      if (selector === "0xd06ca61f") {
        const amountIn = BigInt("0x" + String(params[0].data).slice(10, 74));
        const out = amountIn === 10n ** 16n ? expectedBuy : expectedSell;
        return encodeAmounts(amountIn, out);
      }
      throw new Error(`unexpected eth_call ${selector} to ${params?.[0]?.to}`);
    }
    throw new Error(`unexpected method ${method}`);
  };
}

const BASE_SECTIONS = {
  chain: "base",
  price: { ok: true, priceUsd: 1, source: "Chainlink AggregatorV3 latestRoundData" },
  liquidity: { ok: true, poolCount: 1, totalLiquidityUsd: 180000 },
  safety: {
    ok: true,
    verdict: "PASS",
    riskLevel: "LOW",
    redFlags: [],
    warnings: [],
    proxy: false,
    ownerRenounced: true,
    bytecodeSize: 3124,
  },
  gas: { ok: true, gasPriceGwei: 0.006 },
};

describe("trade simulation tax math", () => {
  it("measures tax from output deltas and treats matching amounts as 0%", () => {
    assert.equal(taxPercent(10000n, 10000n), 0);
    assert.equal(taxPercent(10000n, 9000n), 10);
    assert.equal(taxPercent(10000n, 7500n), 25);
  });
});

describe("simulateTokenTrade mocked RPC", () => {
  it("reports a normal token as buyable and sellable with ~0% tax and gas estimates", async () => {
    const expectedBuy = 1_000_000n;
    const expectedSell = 9_900_000_000_000_000n;
    const result = await simulateTokenTrade({
      chain: "base",
      address: TOKEN,
      pool: POOL,
      rpcCall: makeRpc({
        expectedBuy,
        expectedSell,
        bought: expectedBuy,
        sold: expectedSell,
      }),
    });
    assert.equal(result.status, "checked");
    assert.equal(result.method, "eth_simulateV1");
    assert.equal(result.can_buy, true);
    assert.equal(result.can_sell, true);
    assert.equal(result.buy_tax, 0);
    assert.equal(result.sell_tax, 0);
    assert.equal(typeof result.buy_gas, "number");
    assert.equal(typeof result.sell_gas, "number");
    assert.ok(result.buy_gas > 0);
    assert.ok(result.sell_gas > 0);
    assert.equal(result.pool, PAIR);
  });

  it("detects a honeypot when buy succeeds and sell reverts, then folds HIGH_RISK", async () => {
    const expectedBuy = 1_000_000n;
    const simulation = await simulateTokenTrade({
      chain: "base",
      address: TOKEN,
      pool: POOL,
      rpcCall: makeRpc({
        expectedBuy,
        expectedSell: 9_900_000_000_000_000n,
        bought: expectedBuy,
        sold: 0n,
        sellOk: false,
      }),
    });
    assert.equal(simulation.status, "checked");
    assert.equal(simulation.can_buy, true);
    assert.equal(simulation.can_sell, false);
    assert.match(simulation.note, /Simulated sell reverted on-chain/);

    const verdict = buildVerdict({ ...BASE_SECTIONS, simulation });
    assert.equal(verdict.rating, "HIGH_RISK");
    assert.equal(verdict.reasons.some((reason) => reason.includes("Simulated sell reverted on-chain")), true);
    assert.equal(verdict.disclaimer.includes("SAFE"), false);
  });

  it("measures 10% buy tax and 25% sell tax from simulated output deltas and folds the verdict", async () => {
    const expectedBuy = 1_000_000n;
    const bought = 900_000n;
    const expectedSell = 1_000_000n;
    const sold = 750_000n;
    const simulation = await simulateTokenTrade({
      chain: "base",
      address: TOKEN,
      pool: POOL,
      rpcCall: makeRpc({ expectedBuy, expectedSell, bought, sold }),
    });
    assert.equal(simulation.status, "checked");
    assert.equal(simulation.can_buy, true);
    assert.equal(simulation.can_sell, true);
    assert.equal(simulation.buy_tax, 10);
    assert.equal(simulation.sell_tax, 25);

    const verdict = buildVerdict({ ...BASE_SECTIONS, simulation });
    assert.equal(verdict.rating, "HIGH_RISK");
    assert.equal(verdict.reasons.some((reason) => reason.includes("10.00%")), true);
    assert.equal(verdict.reasons.some((reason) => reason.includes("25.00%")), true);
  });

  it("returns not_checked without throwing when the RPC is unsupported or throttled", async () => {
    const unsupported = await simulateTokenTrade({
      chain: "base",
      address: TOKEN,
      pool: POOL,
      rpcCall: makeRpc({
        expectedBuy: 1n,
        expectedSell: 1n,
        bought: 1n,
        sold: 1n,
        simulateUnsupported: true,
      }),
    });
    assert.equal(unsupported.status, "not_checked");
    assert.equal(unsupported.method, "none");
    assert.equal(unsupported.can_buy, "not_checked");
    assert.equal(unsupported.can_sell, "not_checked");
    assert.equal(unsupported.buy_tax, "not_checked");
    assert.equal(unsupported.sell_tax, "not_checked");
    assert.equal(unsupported.buy_gas, "not_checked");
    assert.equal(unsupported.sell_gas, "not_checked");

    const throttled = await simulateTokenTrade({
      chain: "base",
      address: TOKEN,
      pool: POOL,
      rpcCall: makeRpc({
        expectedBuy: 1n,
        expectedSell: 1n,
        bought: 1n,
        sold: 1n,
        throttle: true,
      }),
    });
    assert.equal(throttled.status, "not_checked");
    assert.equal(throttled.can_buy, "not_checked");
    assert.equal(throttled.can_sell, "not_checked");

    const solana = await simulateTokenTrade({ chain: "solana", address: "So11111111111111111111111111111111111111112" });
    assert.equal(solana.status, "not_checked");
    assert.equal(solana.method, "none");
  });
});

describe("simulation verdict folding", () => {
  it("does not fabricate a failure when simulation was not checked", () => {
    const verdict = buildVerdict({
      ...BASE_SECTIONS,
      simulation: {
        status: "not_checked",
        method: "none",
        can_buy: "not_checked",
        can_sell: "not_checked",
        buy_tax: "not_checked",
        sell_tax: "not_checked",
      },
    });
    assert.equal(verdict.rating, "LOW_RISK");
    assert.equal(verdict.reasons.some((reason) => /not checked/i.test(reason)), true);
  });

  it("raises ELEVATED_RISK for a moderate 10% buy tax", () => {
    const verdict = buildVerdict({
      ...BASE_SECTIONS,
      simulation: {
        status: "checked",
        method: "eth_simulateV1",
        can_buy: true,
        can_sell: true,
        buy_tax: 10,
        sell_tax: 0,
      },
    });
    assert.equal(verdict.rating, "ELEVATED_RISK");
    assert.equal(verdict.reasons.some((reason) => reason.includes("10.00%")), true);
  });
});
