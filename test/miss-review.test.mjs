import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderMissReview } from "../scripts/miss-review.mjs";

describe("weekly miss review", () => {
  it("lists misses and keeps proposed checks as proposals", () => {
    const text = renderMissReview(
      [
        {
          record: {
            symbol: "TEST",
            chain: "base",
            address: "0x1111111111111111111111111111111111111111",
            verdict: "LOW_RISK",
            outcome_24h: "RUG",
            outcome_7d: null,
            timestamp: "2026-12-26T00:00:00.000Z",
          },
          explorer_url: "https://basescan.org/token/0x1111111111111111111111111111111111111111",
          findings: ["Deployer wallet had only the creation transaction."],
        },
      ],
      { date: "2027-01-01" }
    );
    assert.match(text, /Misses: 1/);
    assert.match(text, /LOW_RISK/);
    assert.match(text, /Proposed new checks/);
    assert.match(text, /proposals only/);
    assert.equal(text.includes("SAFE"), false);
  });
});
