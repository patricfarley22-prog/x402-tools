import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { x402ToolsActionProvider } from "../src/index.js";

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    },
  };
}

describe("x402ToolsActionProvider", () => {
  it("exposes the five AgentKit actions", () => {
    const provider = x402ToolsActionProvider();
    assert.equal(provider.name, "x402-tools-agentkit");
    assert.match(provider.affiliation, /not affiliated with, sponsored by, or endorsed by Coinbase, Anthropic, or Google/);
    assert.equal(JSON.stringify(provider).includes("privateKey"), false);
    assert.equal(provider.supportsNetwork(), true);
    assert.deepEqual(
      provider.getActions().map((action) => action.name),
      ["pre_trade_verdict", "token_price", "gas_snapshot", "tx_lookup", "list_x402_tools"]
    );
  });

  it("calls /pre-trade?trial=true by default and returns the verdict payload", async () => {
    const calls = [];
    const provider = x402ToolsActionProvider({
      baseUrl: "https://example.test",
      fetch: async (url) => {
        calls.push(url);
        return jsonResponse(200, {
          verdict: {
            rating: "LOW_RISK",
            confidence: "high",
            reasons: ["On-chain DEX factory/pool reads returned 2 pool(s)."],
            disclaimer:
              "Automated on-chain technical signals only. Not financial, investment, or legal advice, and not a guarantee of token safety.",
          },
          trial: { remaining: 2, limit: 3, resetUtc: "2026-12-26T00:00:00.000Z" },
        });
      },
    });
    const action = provider.getActions().find((row) => row.name === "pre_trade_verdict");
    const text = await action.invoke({ chain: "base", address: "0x4200000000000000000000000000000000000006" });
    const payload = JSON.parse(text);
    assert.equal(calls[0], "https://example.test/pre-trade?trial=true&chain=base&address=0x4200000000000000000000000000000000000006");
    assert.equal(payload.result.verdict.rating, "LOW_RISK");
    assert.match(payload.affiliation, /independent, unofficial third-party tools/);
    assert.equal(payload.result.trial.limit, 3);
  });

  it("uses paymentFetch for paid routes when paid mode is enabled", async () => {
    const calls = [];
    const provider = x402ToolsActionProvider({
      baseUrl: "https://example.test",
      paymentFetch: async (url) => {
        calls.push(url);
        return jsonResponse(200, { priceUsd: 1488.23 });
      },
      fetch: async () => jsonResponse(402, { error: "Payment required" }),
    });
    const action = provider.getActions().find((row) => row.name === "token_price");
    const payload = JSON.parse(await action.invoke({ symbol: "ETH" }));
    assert.equal(calls[0], "https://example.test/price?symbol=ETH");
    assert.equal(payload.paid, true);
    assert.equal(payload.result.priceUsd, 1488.23);
  });

  it("lists tools from the free discovery document", async () => {
    const provider = x402ToolsActionProvider({
      baseUrl: "https://example.test",
      fetch: async (url) => {
        assert.equal(url, "https://example.test/.well-known/x402");
        return jsonResponse(200, { resources: [{ path: "/price" }] });
      },
    });
    const action = provider.getActions().find((row) => row.name === "list_x402_tools");
    const payload = JSON.parse(await action.invoke({}));
    assert.equal(payload.result.resources[0].path, "/price");
  });
});
