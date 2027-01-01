import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyWatchFields,
  runChangeWatch,
  scanToken,
  selectWatchTokens,
} from "../change-watch.mjs";

describe("change watch engine", () => {
  it("selects recent Base, Robinhood, and Ink tokens and caps the count", () => {
    const now = new Date("2027-01-01T00:00:00.000Z");
    const rows = [];
    for (let i = 0; i < 30; i += 1) {
      rows.push({
        chain: "base",
        address: `0x${String(i + 1).padStart(40, "0")}`,
        verdict: "LOW_RISK",
        timestamp: "2026-12-28T00:00:00.000Z",
        reason_codes: [],
      });
    }
    rows.push({
      chain: "solana",
      address: "So11111111111111111111111111111111111111112",
      verdict: "LOW_RISK",
      timestamp: "2026-12-28T00:00:00.000Z",
      reason_codes: [],
    });
    const picked = selectWatchTokens(rows, { now, cap: 24 });
    assert.equal(picked.length, 24);
    assert.equal(picked.every((row) => row.chain === "base"), true);
  });

  it("records not_checked when a log read fails and does not mark the token hostile", async () => {
    const scanned = await scanToken(
      {
        chain: "base",
        address: "0x1111111111111111111111111111111111111111",
        first_checked_at: "2026-12-20T00:00:00.000Z",
        baseline_liquidity_usd: 10000,
      },
      {},
      {
        now: new Date("2027-01-01T00:00:00.000Z"),
        latestBlock: async () => 100,
        readLogs: async () => {
          throw new Error("rpc down");
        },
        simulate: async () => ({ status: "not_checked" }),
        liquidity: async () => {
          throw new Error("rpc down");
        },
      }
    );
    assert.equal(scanned.last_scan_status, "not_checked");
    assert.equal(Boolean(scanned.turned_hostile), false);
    assert.equal(scanned.events.some((event) => event.status === "not_checked"), true);
  });

  it("marks a later failed sell as hostile and feeds rechecked_at into pre-trade fields", async () => {
    const scanned = await scanToken(
      {
        chain: "base",
        address: "0x1111111111111111111111111111111111111111",
        first_checked_at: "2026-12-20T00:00:00.000Z",
        first_rating: "LOW_RISK",
        baseline_liquidity_usd: 10000,
      },
      {},
      {
        now: new Date("2027-01-01T00:00:00.000Z"),
        latestBlock: async () => 100,
        readLogs: async () => [],
        simulate: async () => ({ status: "checked", can_sell: false, sell_tax: 0 }),
        liquidity: async () => ({ complete: true, pools: [{ liquidityUsd: 9000 }] }),
      }
    );
    assert.equal(scanned.turned_hostile, true);
    const body = applyWatchFields(
      {
        chain: "base",
        address: "0x1111111111111111111111111111111111111111",
        verdict_rating: "LOW_RISK",
        reason_codes: [],
      },
      { tokens: { "base:0x1111111111111111111111111111111111111111": scanned } }
    );
    assert.equal(body.rechecked_at, "2027-01-01T00:00:00.000Z");
    assert.equal(body.reason_codes.includes("changed_after_launch"), true);
    assert.equal(body.verdict_rating, "ELEVATED_RISK");
  });

  it("persists state so a restart can resume", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "x402-watch-"));
    const statePath = path.join(dir, "watch-state.json");
    const eventsPath = path.join(dir, "watch-events.jsonl");
    const result = await runChangeWatch({
      now: new Date("2027-01-01T00:00:00.000Z"),
      records: [
        {
          chain: "ink",
          address: "0x2222222222222222222222222222222222222222",
          verdict: "ELEVATED_RISK",
          timestamp: "2026-12-30T00:00:00.000Z",
          reason_codes: [],
          baseline_liquidity_usd: 5000,
        },
      ],
      statePath,
      eventsPath,
      scan: async (token) => ({
        ...token,
        rechecked_at: "2027-01-01T00:00:00.000Z",
        events: [{ kind: "scan", status: "not_checked", at: "2027-01-01T00:00:00.000Z" }],
        last_scan_status: "not_checked",
      }),
    });
    assert.equal(result.tokens, 1);
    const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
    assert.equal(saved.tokens["ink:0x2222222222222222222222222222222222222222"].last_scan_status, "not_checked");
  });
});
