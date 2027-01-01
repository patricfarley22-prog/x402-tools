import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { agentRegistrationFile, BASE_IDENTITY_REGISTRY } from "../agent-registration.mjs";

const PORT = 14151;
const BASE = `http://127.0.0.1:${PORT}`;
let child;

describe("ERC-8004 registration file", () => {
  it("matches the registration-v1 fields and lists the Base agent registration", () => {
    const file = agentRegistrationFile({ publicBaseUrl: "https://x402-tools.onrender.com" });
    assert.equal(file.type, "https://eips.ethereum.org/EIPS/eip-8004#registration-v1");
    assert.equal(file.x402Support, true);
    assert.equal(file.payment.payTo, "0x4ff7c9227396bb4b26b2343a610d18b18c1e58eb");
    assert.deepEqual(file.registrations, [
      { agentId: 1244996, agentRegistry: "eip155:8453:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432" },
    ]);
    assert.equal(BASE_IDENTITY_REGISTRY, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432");
    assert.equal(file.services.some((row) => row.endpoint.endsWith("/terms")), true);
  });
});

describe("ERC-8004 registration route", () => {
  before(async () => {
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: { ...process.env, PORT: String(PORT), CDP_API_KEY_ID: "", CDP_API_KEY_SECRET: "", X402_PREWARM: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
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
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
  });

  it("serves the registration file", async () => {
    const res = await fetch(`${BASE}/.well-known/agent-registration.json`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.type, "https://eips.ethereum.org/EIPS/eip-8004#registration-v1");
    assert.equal(body.x402Support, true);
    assert.deepEqual(body.registrations, [
      { agentId: 1244996, agentRegistry: "eip155:8453:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432" },
    ]);
  });
});
