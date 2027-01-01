import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  ASSETS_URL,
  snapshotAgeMs,
  tokensFromAssetsPayload,
  updateRobinhoodAssetSnapshot,
} from "../scripts/update-robinhood-assets.mjs";
import { EVM_CHAINS } from "../onchain.mjs";

describe("data source inventory", () => {
  it("documents flagged sources and the Robinhood daily snapshot rule", () => {
    const text = fs.readFileSync(new URL("../docs/data-sources.md", import.meta.url), "utf8");
    assert.match(text, /Flagged \/ review needed/);
    assert.match(text, /api\.robinhood\.com\/rhj\/assets/);
    assert.match(text, /at most once per 24 hours/);
    assert.match(text, /eth_getLogs/);
    assert.match(text, /X402_FUNNEL_BLOCKSCOUT/);
    assert.match(text, /polygon-rpc\.com/);
    assert.match(text, /eth\.drpc\.org/);
    assert.match(text, /1rpc\.io/);
    assert.equal(text.includes("SAFE"), false);
  });

  it("parses the documented Robinhood assets payload", () => {
    const tokens = tokensFromAssetsPayload({
      assets: [
        {
          tokenSymbol: "AAPL",
          tokenName: "Apple • Robinhood Token",
          deployments: [{ chainId: 4663, contractAddress: "0xaf3d76f1834a1d425780943c99ea8a608f8a93f9" }],
        },
      ],
    });
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].symbol, "AAPL");
    assert.equal(ASSETS_URL, "https://api.robinhood.com/rhj/assets");
  });

  it("skips a Robinhood refresh when the snapshot is newer than 24 hours", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rhj-"));
    const filePath = path.join(dir, "robinhood-stock-tokens.json");
    fs.writeFileSync(filePath, JSON.stringify({ fetchedAt: "2026-12-26", tokens: [] }));
    let calls = 0;
    const result = await updateRobinhoodAssetSnapshot({
      filePath,
      now: Date.parse("2026-12-26T12:00:00.000Z"),
      fetchImpl: async () => {
        calls += 1;
        throw new Error("should not fetch");
      },
    });
    assert.equal(result.skipped, true);
    assert.equal(calls, 0);
    assert.ok(snapshotAgeMs({ fetchedAt: "2026-12-26" }, Date.parse("2026-12-26T12:00:00.000Z")) < 24 * 60 * 60 * 1000);
  });

  it("defaults Polygon RPC to the documented public dRPC endpoint", () => {
    assert.equal(EVM_CHAINS.polygon.rpc, "https://polygon.drpc.org");
  });
});
