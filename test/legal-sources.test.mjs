import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const FORBIDDEN = [
  "llama.fi",
  "defillama",
  "gopluslabs",
  "dexscreener",
  "geckoterminal",
  "coingecko",
  "rugcheck",
];

const RUNTIME_FILES = [
  "server.mjs",
  "audit.mjs",
  "bazaar.mjs",
  "cache.mjs",
  "dashboard.mjs",
  "deep-audit.mjs",
  "dex-expand.mjs",
  "discovery.mjs",
  "facilitator.mjs",
  "payment-compat.mjs",
  "launches.mjs",
  "onchain.mjs",
  "pretrade.mjs",
  "batch.mjs",
  "batch-budget.mjs",
  "prewarm.mjs",
  "trade-sim.mjs",
  "deployer.mjs",
  "launchpads.mjs",
  "insider.mjs",
  "insider-check.mjs",
  "insider-budget.mjs",
  "ring-memory.mjs",
  "scripts/insider-backtest.mjs",
  "schema-v2.mjs",
  "metrics.mjs",
  "scripts/update-metrics.mjs",
  "scripts/launch-watch.mjs",
  "scripts/established-watch.mjs",
  "change-watch.mjs",
  "watch.mjs",
  "approval-check.mjs",
  "scripts/change-watch.mjs",
  "stats.mjs",
  "funnel-onchain.mjs",
  "scripts/update-funnel.mjs",
  "scripts/update-robinhood-assets.mjs",
  "status.mjs",
  "trial.mjs",
  "paid-check.mjs",
  "self-test-wallets.mjs",
  "suspicious-text.mjs",
  "stock-tokens.mjs",
  "known-tokens.mjs",
  "payment-guard.mjs",
  "payment-reconciliation.mjs",
  "rpc-budget.mjs",
  "rpc-usage.mjs",
  "archive-state.mjs",
  "watch-scheduler.mjs",
  "scripts/archive-backtest.mjs",
  "receipts.mjs",
  "terms.mjs",
  "agent-registration.mjs",
  "scripts/generate-signing-key.mjs",
  "ai-tool-manifest.mjs",
  "affiliation.mjs",
  "agent-card.mjs",
  "tx.mjs",
  "mcp/catalog.mjs",
  "mcp/client.mjs",
  "mcp/server.mjs",
  "mcp/http.mjs",
  "bin/x402-tools-mcp.mjs",
];

describe("restricted third-party data sources", () => {
  it("keeps runtime source files free of forbidden API and RPC domains", () => {
    for (const relative of RUNTIME_FILES) {
      const text = fs.readFileSync(path.join(ROOT, relative), "utf8").toLowerCase();
      for (const domain of FORBIDDEN) {
        assert.equal(text.includes(domain), false, `${relative} references ${domain}`);
      }
    }
  });

  it("uses official or env-overridable public RPC endpoints", async () => {
    const { EVM_CHAINS, SOLANA_RPC } = await import("../onchain.mjs");
    assert.match(EVM_CHAINS.base.rpc, /mainnet\.base\.org|https?:\/\//);
    assert.equal(EVM_CHAINS.bsc.rpcFallbacks.includes("https://bsc-dataseed.bnbchain.org"), true);
    assert.equal(EVM_CHAINS.arbitrum.rpcFallbacks.includes("https://arb1.arbitrum.io/rpc"), true);
    assert.match(EVM_CHAINS.polygon.rpc, /polygon\.drpc\.org|https?:\/\//);
    assert.equal(EVM_CHAINS.polygon.rpcFallbacks.includes("https://polygon.drpc.org"), true);
    assert.equal(JSON.stringify(EVM_CHAINS.polygon).includes("polygon-rpc.com"), false);
    assert.match(EVM_CHAINS.robinhood.rpc, /rpc\.mainnet\.chain\.robinhood\.com|https?:\/\//);
    assert.equal(EVM_CHAINS.robinhood.rpcFallbacks.includes("https://robinhood.drpc.org"), true);
    assert.match(EVM_CHAINS.ink.rpc, /rpc-gel\.inkonchain\.com|https?:\/\//);
    assert.equal(EVM_CHAINS.ink.rpcFallbacks.includes("https://rpc-ten.inkonchain.com"), true);
    assert.equal(EVM_CHAINS.ink.rpcFallbacks.includes("https://ink.drpc.org"), true);
    assert.match(SOLANA_RPC, /mainnet-beta\.solana\.com|https?:\/\//);
    const joined = JSON.stringify({ EVM_CHAINS, SOLANA_RPC }).toLowerCase();
    assert.equal(EVM_CHAINS.base.rpcFallbacks.includes("https://base-rpc.publicnode.com"), true);
    assert.equal(EVM_CHAINS.base.rpcFallbacks.includes("https://base.publicnode.com"), true);
    assert.equal(joined.includes("bsc-dataseed.binance.org"), false);
    assert.equal(joined.includes("cloudflare-eth.com"), false);
    assert.equal(EVM_CHAINS.ethereum.rpc, "https://eth.drpc.org");
    assert.equal(EVM_CHAINS.polygon.rpcFallbacks.includes("https://tenderly.rpc.polygon.community"), true);
    assert.equal(EVM_CHAINS.ink.rpcFallbacks.includes("https://rpc-ten.inkonchain.com"), true);
  });
});
