import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { termsDocument } from "../terms.mjs";

const PORT = 14150;
const BASE = `http://127.0.0.1:${PORT}`;
let child;

async function waitForReady() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return;
    } catch {
      // still starting
    }
    await delay(150);
  }
  throw new Error("server did not start");
}

describe("terms document", () => {
  it("states information-only limits and data handling in plain language", () => {
    const doc = termsDocument({ publicBaseUrl: "https://x402-tools.onrender.com" });
    const text = JSON.stringify(doc);
    assert.match(text, /information only/);
    assert.match(text, /not financial advice/);
    assert.match(text, /no guarantee of accuracy/i);
    assert.match(text, /responsible for their own trades/);
    assert.match(text, /salted SHA-256 hashes/);
    assert.match(text, /docs\/data-sources\.md/);
    assert.match(text, /github\.com\/patricfarley22-prog\/x402-tools/);
    assert.equal(/\bSAFE\b/.test(text), false);
    assert.equal(text.toLowerCase().includes("guaranteed"), false);
  });
});

describe("terms routes and links", () => {
  before(async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: { ...process.env, PORT: String(PORT), CDP_API_KEY_ID: "", CDP_API_KEY_SECRET: "", X402_PREWARM: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForReady();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
  });

  it("serves free /terms HTML and /terms.json and links them from discovery surfaces", async () => {
    const html = await fetch(`${BASE}/terms`, { headers: { accept: "text/html" } });
    assert.equal(html.status, 200);
    assert.match(html.headers.get("content-type") || "", /text\/html/);
    const page = await html.text();
    assert.match(page, /Information only/);
    assert.match(page, /not financial advice/);

    const json = await fetch(`${BASE}/terms.json`);
    assert.equal(json.status, 200);
    const body = await json.json();
    assert.equal(body.sections.length >= 5, true);

    const status = await (await fetch(`${BASE}/status`, { headers: { accept: "text/html" } })).text();
    const metrics = await (await fetch(`${BASE}/metrics`)).text();
    const llms = await (await fetch(`${BASE}/llms.txt`)).text();
    const openapi = await (await fetch(`${BASE}/openapi.json`)).json();
    const manifest = await (await fetch(`${BASE}/.well-known/ai-tool/pre-trade.json`)).json();
    assert.match(status, /\/terms/);
    assert.match(metrics, /\/terms/);
    assert.match(llms, /\/terms/);
    assert.ok(openapi.paths["/terms"]);
    assert.ok(openapi.paths["/terms.json"]);
    assert.match(String(manifest.termsOfService || ""), /\/terms$/);

    const readme = fs.readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const serverJson = fs.readFileSync(new URL("../server.json", import.meta.url), "utf8");
    assert.match(readme, /\/terms/);
    assert.match(serverJson, /\/terms/);
  });
});
