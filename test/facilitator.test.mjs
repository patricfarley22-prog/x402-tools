import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildFacilitatorClients,
  cdpCredentialsConfigured,
  facilitatorStatus,
} from "../facilitator.mjs";

const SECRET_ID = "cdp-test-key-id-do-not-leak";
const SECRET_VALUE = "cdp-test-key-secret-do-not-leak";

function captureConsole() {
  const lines = [];
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
  };
  for (const method of Object.keys(original)) {
    console[method] = (...args) => {
      lines.push(args.map((value) => String(value)).join(" "));
    };
  }
  return {
    lines,
    restore() {
      console.log = original.log;
      console.info = original.info;
      console.warn = original.warn;
      console.error = original.error;
    },
  };
}

function assertNoSecrets(text) {
  assert.equal(text.includes(SECRET_ID), false, "key id leaked");
  assert.equal(text.includes(SECRET_VALUE), false, "key secret leaked");
}

describe("facilitator configuration", () => {
  it("returns CDP then PayAI when both CDP env vars are non-empty", async () => {
    const cdp = { name: "cdp-mock" };
    const payai = { name: "payai-mock" };
    let cdpCalls = 0;
    const clients = await buildFacilitatorClients({
      env: { CDP_API_KEY_ID: SECRET_ID, CDP_API_KEY_SECRET: SECRET_VALUE },
      createCdpFacilitator: async () => {
        cdpCalls += 1;
        return cdp;
      },
      createPayaiFacilitator: async () => payai,
    });
    assert.equal(cdpCalls, 1);
    assert.deepEqual(clients, [cdp, payai]);
    assert.equal(cdpCredentialsConfigured({ CDP_API_KEY_ID: SECRET_ID, CDP_API_KEY_SECRET: SECRET_VALUE }), true);
  });

  it("returns PayAI only when either or both CDP env vars are missing or empty", async () => {
    const payai = { name: "payai-mock" };
    const cases = [
      {},
      { CDP_API_KEY_ID: SECRET_ID },
      { CDP_API_KEY_SECRET: SECRET_VALUE },
      { CDP_API_KEY_ID: "", CDP_API_KEY_SECRET: SECRET_VALUE },
      { CDP_API_KEY_ID: SECRET_ID, CDP_API_KEY_SECRET: "" },
      { CDP_API_KEY_ID: "   ", CDP_API_KEY_SECRET: SECRET_VALUE },
      { CDP_API_KEY_ID: SECRET_ID, CDP_API_KEY_SECRET: "   " },
    ];
    for (const env of cases) {
      let cdpCalls = 0;
      const clients = await buildFacilitatorClients({
        env,
        createCdpFacilitator: async () => {
          cdpCalls += 1;
          return { name: "cdp-mock" };
        },
        createPayaiFacilitator: async () => payai,
      });
      assert.equal(cdpCalls, 0, JSON.stringify(Object.keys(env)));
      assert.deepEqual(clients, [payai]);
      assert.equal(cdpCredentialsConfigured(env), false);
    }
  });

  it("does not leak CDP secret values in logs or status", async () => {
    const capture = captureConsole();
    try {
      const env = { CDP_API_KEY_ID: SECRET_ID, CDP_API_KEY_SECRET: SECRET_VALUE };
      const status = facilitatorStatus(env);
      const clients = await buildFacilitatorClients({
        env,
        createCdpFacilitator: async () => ({ name: "cdp-mock" }),
        createPayaiFacilitator: async () => ({ name: "payai-mock" }),
      });
      const fallbackStatus = facilitatorStatus({});
      console.log("facilitator status", JSON.stringify(status));
      assert.equal(clients.length, 2);
      assert.equal(status.cdpConfigured, true);
      assert.deepEqual(status.facilitators, ["cdp", "payai"]);
      assert.equal(status.primary, "cdp");
      assert.equal(status.fallback, "payai");
      assert.equal(fallbackStatus.cdpConfigured, false);
      assert.deepEqual(fallbackStatus.facilitators, ["payai"]);
      assertNoSecrets(JSON.stringify(status));
      assertNoSecrets(JSON.stringify(fallbackStatus));
      assertNoSecrets(capture.lines.join("\n"));
    } finally {
      capture.restore();
    }
  });
});
