import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXAMPLES = path.join(ROOT, "examples");
const REQUIRED = [
  "agentkit.mjs",
  "javascript.mjs",
  "python.py",
  "mcp-claude-desktop.json",
  "mcp-cursor.json",
  "mcp-remote.json",
  "ai-sdk.mjs",
  "watch.mjs",
  "approval-check.mjs",
];
const FORBIDDEN = [
  "llama.fi",
  "defillama",
  "gopluslabs",
  "dexscreener",
  "geckoterminal",
  "coingecko",
  "rugcheck",
  "publicnode.com",
];
const BANNED_WORDS = [/\bSAFE\b/, /\bguaranteed\b/i, /\balways use\b/i, /\byou must\b/i];
const SECRET_RE = /0x[0-9a-fA-F]{64}/;

function readExample(name) {
  return fs.readFileSync(path.join(EXAMPLES, name), "utf8");
}

function lineCount(text) {
  return text.replace(/\n$/, "").split("\n").length;
}

describe("copy-paste examples", () => {
  it("ships the Part 3 example files", () => {
    for (const name of REQUIRED) {
      assert.equal(fs.existsSync(path.join(EXAMPLES, name)), true, name);
    }
  });

  it("keeps each example at or under 25 lines", () => {
    for (const name of REQUIRED) {
      const lines = lineCount(readExample(name));
      assert.ok(lines <= 25, `${name} has ${lines} lines`);
    }
  });

  it("parses JavaScript, Python, and JSON examples", () => {
    for (const name of ["agentkit.mjs", "javascript.mjs", "ai-sdk.mjs", "watch.mjs", "approval-check.mjs"]) {
      const result = spawnSync(process.execPath, ["--check", path.join(EXAMPLES, name)], {
        encoding: "utf8",
      });
      assert.equal(result.status, 0, `${name}: ${result.stderr}`);
    }
    const py = spawnSync("python3", ["-m", "py_compile", path.join(EXAMPLES, "python.py")], {
      encoding: "utf8",
    });
    assert.equal(py.status, 0, py.stderr);
    for (const name of ["mcp-claude-desktop.json", "mcp-cursor.json", "mcp-remote.json"]) {
      const parsed = JSON.parse(readExample(name));
      assert.equal(typeof parsed.mcpServers["x402-tools"], "object");
    }
  });

  it("calls /pre-trade and skips HIGH_RISK or unsellable tokens", () => {
    for (const name of ["agentkit.mjs", "javascript.mjs", "python.py", "ai-sdk.mjs"]) {
      const text = readExample(name);
      assert.match(text, /pre-trade|pre_trade_verdict/);
      assert.match(text, /HIGH_RISK/);
      assert.match(text, /can_sell/);
    }
    const claude = JSON.parse(readExample("mcp-claude-desktop.json"));
    const cursor = JSON.parse(readExample("mcp-cursor.json"));
    assert.deepEqual(claude.mcpServers["x402-tools"].args, ["-y", "x402-tools"]);
    assert.deepEqual(cursor.mcpServers["x402-tools"].args, ["-y", "x402-tools"]);
    assert.equal(
      JSON.parse(readExample("mcp-remote.json")).mcpServers["x402-tools"].url,
      "https://x402-tools.onrender.com/mcp"
    );
  });

  it("contains no secrets, banned sources, or banned wording", () => {
    for (const name of [...REQUIRED, "README.md"]) {
      const text = readExample(name);
      assert.equal(SECRET_RE.test(text), false, `${name} looks like it contains a private key`);
      for (const needle of FORBIDDEN) {
        assert.equal(text.toLowerCase().includes(needle), false, `${name} mentions ${needle}`);
      }
      for (const pattern of BANNED_WORDS) {
        assert.equal(pattern.test(text), false, `${name} matched ${pattern}`);
      }
    }
  });
});
