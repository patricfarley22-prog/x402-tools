import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  auditToken,
  detectAuditChain,
  judgeBaseAudit,
  judgeSolanaAudit,
} from "../audit.mjs";

describe("audit handler logic", () => {
  it("auto-detects Base vs Solana when chain is omitted", () => {
    const base = detectAuditChain("0x4200000000000000000000000000000000000006");
    const sol = detectAuditChain("7ACq9bgHPCT33TWC6yaxLX5CfNQBbFachy9xKD7Spump");
    assert.equal(base.chain, "base");
    assert.equal(base.autoDetected, true);
    assert.equal(sol.chain, "solana");
    assert.equal(sol.autoDetected, true);
  });

  it("rejects mismatched chain and token", () => {
    const bad = detectAuditChain("0x4200000000000000000000000000000000000006", "solana");
    assert.equal(bad.status, 400);
  });

  it("flags a Base honeypot as HIGH or CRITICAL", () => {
    const judged = judgeBaseAudit(
      {
        is_honeypot: "1",
        cannot_sell_all: "1",
        buy_tax: "0.2",
        sell_tax: "0.2",
        is_open_source: "1",
        token_name: "Trap",
        token_symbol: "TRAP",
      },
      { chainId: "base", liquidity: { usd: 5000 }, volume: { h24: 100 }, txns: { h24: { buys: 1, sells: 9 } }, pairCreatedAt: Date.now() - 3600000 }
    );
    assert.equal(judged.flags.honeypot, true);
    assert.ok(["HIGH", "CRITICAL"].includes(judged.riskLevel));
    assert.match(judged.summary, /risk/i);
    assert.ok(judged.redFlags.length >= 1);
  });

  it("flags active Solana mint and freeze authorities", () => {
    const judged = judgeSolanaAudit(
      {
        mintAuthority: "Mint1111111111111111111111111111111111111",
        freezeAuthority: "Freeze11111111111111111111111111111111111",
        score_normalised: 80,
        risks: [{ name: "Mint", level: "danger", description: "Mint authority is enabled" }],
        topHolders: [{ owner: "Holder1", pct: 40 }, { owner: "Holder2", pct: 20 }],
        totalHolders: 12,
        tokenMeta: { name: "Demo", symbol: "DEMO", mutable: true },
      },
      { chainId: "solana", liquidity: { usd: 8000 }, priceUsd: "0.01", txns: { h24: { buys: 2, sells: 2 } } }
    );
    assert.equal(judged.flags.mintAuthorityActive, true);
    assert.equal(judged.flags.freezeAuthorityActive, true);
    assert.ok(["HIGH", "CRITICAL"].includes(judged.riskLevel));
    assert.equal(judged.holders.top10HoldersPct, 60);
  });

  it("returns 400 when token is missing", async () => {
    const result = await auditToken({});
    assert.equal(result.status, 400);
  });

  it("audits a live Base token from free public APIs", async () => {
    const result = await auditToken({
      token: "0x4200000000000000000000000000000000000006",
      chain: "base",
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.chain, "base");
    assert.ok(result.body.riskLevel);
    assert.ok(result.body.summary);
    assert.ok(result.body.market);
    assert.ok(Array.isArray(result.body.sources));
  });

  it("audits a live Solana token from free public APIs", async () => {
    const result = await auditToken({
      token: "So11111111111111111111111111111111111111112",
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.chain, "solana");
    assert.equal(result.body.autoDetected, true);
    assert.ok(result.body.riskLevel);
    assert.ok(result.body.flags);
  });
});
