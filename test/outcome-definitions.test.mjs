import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

describe("locked outcome definitions", () => {
  it("locks RUG, DIED, ALIVE, and UNKNOWN before any regrade", () => {
    const text = fs.readFileSync(new URL("../docs/outcome-definitions.md", import.meta.url), "utf8");
    assert.match(text, /^# Outcome definitions/m);
    assert.match(text, /Locked: 2027-01-01/);
    assert.match(text, /Commit: 6ffc864edfc6b3cd86d61ee6b85c34133bb4cf2c/);
    assert.match(text, /### RUG/);
    assert.match(text, /80% or more of the check-time liquidity is gone/);
    assert.match(text, /sell tax raised above 50%/);
    assert.match(text, /sell 30% or more of total supply/);
    assert.match(text, /### DIED/);
    assert.match(text, /Price fell 80% or more/);
    assert.match(text, /### ALIVE/);
    assert.match(text, /### UNKNOWN/);
    assert.match(text, /Missing data is never `RUG`/);
    assert.match(text, /Only `RUG` counts as a miss/);
    assert.match(text, /24 hours/);
    assert.match(text, /7 days/);
    assert.equal(text.includes("SAFE"), false);
    assert.equal(/guaranteed/i.test(text), false);
  });
});
