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

  it("flags risky Base bytecode and thin liquidity as HIGH or CRITICAL", () => {
    const judged = judgeBaseAudit(
      {
        bytecodeSize: 1200,
        mintSelector: true,
        pauseSelector: true,
        blacklistSelector: true,
        setFeeSelector: true,
        proxy: true,
        owner: "0x1111111111111111111111111111111111111111",
        ownerRenounced: false,
        name: "Trap",
        symbol: "TRAP",
      },
      { chainId: "base", liquidityUsd: 5000, pairAddress: "0xpair" }
    );
    assert.equal(judged.flags.mintable, true);
    assert.ok(["HIGH", "CRITICAL"].includes(judged.riskLevel));
    assert.match(judged.summary, /on-chain data screen/i);
    assert.match(judged.summary, /not financial or investment advice/i);
    assert.ok(judged.redFlags.length >= 1);
  });

  it("flags active Solana mint and freeze authorities", () => {
    const judged = judgeSolanaAudit({
      mintAuthority: "Mint1111111111111111111111111111111111111",
      freezeAuthority: "Freeze11111111111111111111111111111111111",
      isInitialized: true,
      top10HoldersPct: 60,
      holders: [{ address: "Holder1", percent: 40 }, { address: "Holder2", percent: 20 }],
    });
    assert.equal(judged.flags.mintAuthorityActive, true);
    assert.equal(judged.flags.freezeAuthorityActive, true);
    assert.ok(["HIGH", "CRITICAL"].includes(judged.riskLevel));
    assert.equal(judged.holders.top10HoldersPct, 60);
    assert.match(judged.summary, /not financial or investment advice/i);
  });

  it("returns 400 when token is missing", async () => {
    const result = await auditToken({});
    assert.equal(result.status, 400);
  });

  it("audits a live Base token from public JSON-RPC", async () => {
    const result = await auditToken({
      token: "0x4200000000000000000000000000000000000006",
      chain: "base",
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.chain, "base");
    assert.ok(result.body.riskLevel);
    assert.ok(result.body.summary);
    assert.match(result.body.note, /not financial or investment advice/i);
    assert.ok(result.body.market);
    assert.ok(Array.isArray(result.body.sources));
  });

  it("audits a live Solana token from public JSON-RPC", async () => {
    const result = await auditToken({
      token: "So11111111111111111111111111111111111111112",
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.chain, "solana");
    assert.equal(result.body.autoDetected, true);
    assert.ok(result.body.riskLevel);
    assert.ok(result.body.flags);
    assert.match(result.body.note, /not financial or investment advice/i);
  });
});
