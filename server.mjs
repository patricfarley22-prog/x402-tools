// Patric's x402 Tools — tiny paid APIs that AI agents pay for (TEST NETWORK version)
//
// FREE pages:
//   GET /          -> what this service is
//   GET /preview   -> top 3 launchpads (checks the data works)
//   GET /check     -> self-test: confirms both paywalls are working
//
// PAID pages (test USDC on Base Sepolia, fake money):
//   GET /report                              $0.01  launchpad fee leaderboard
//   GET /safety?chain=base&address=0x...     $0.02  coin safety check (your filter)
//
// Nothing to edit. Double-click the START file for your computer.
// The first time, it asks for the PUBLIC wallet address that should get paid.
// NEVER type a private key or seed phrase into this or anything else.

import express from "express";
import fs from "node:fs";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";

// ---------------- Settings (test network = fake money) ----------------
const PORT = 4021;
const NETWORK = "eip155:8453"; // Base mainnet
const FACILITATOR_URL = "https://facilitator.payai.network"; // free public mainnet facilitator (no API key required)
const REPORT_PRICE = "$0.01";
const SAFETY_PRICE = "$0.02";
const CACHE_MINUTES = 10;
const ADDRESS_FILE = new URL("./payto.txt", import.meta.url);
const LLAMA_URL =
  "https://api.llama.fi/overview/fees?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true&dataType=dailyFees";
const GOPLUS_URL = "https://api.gopluslabs.io/api/v1/token_security/";

// Chains the safety check understands (name -> chain id)
const CHAINS = {
  ethereum: 1,
  eth: 1,
  bsc: 56,
  bnb: 56,
  base: 8453,
  arbitrum: 42161,
  polygon: 137,
  robinhood: 4663,
  "robinhood-chain": 4663,
};

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

// ---------------- Ask once for the address that gets paid ----------------
async function getPayToAddress() {
  if (fs.existsSync(ADDRESS_FILE)) {
    const saved = fs.readFileSync(ADDRESS_FILE, "utf8").trim();
    if (ADDRESS_RE.test(saved)) return saved;
  }
  const rl = readline.createInterface({ input, output });
  console.log("\nFirst-time setup.");
  console.log("Paste the PUBLIC wallet address that should receive payments.");
  console.log("(Your Coinbase Wallet / Base address. It starts with 0x. Never a private key.)\n");
  let addr = "";
  while (!ADDRESS_RE.test(addr)) {
    addr = (await rl.question("Wallet address: ")).trim();
    if (!ADDRESS_RE.test(addr)) {
      console.log("That doesn't look right. It should be 0x followed by 40 letters/numbers. Try again.");
    }
  }
  rl.close();
  fs.writeFileSync(ADDRESS_FILE, addr + "\n");
  console.log("Saved. You won't be asked again (delete payto.txt to change it).\n");
  return addr;
}

// ---------------- Tool 1: launchpad fee report (DefiLlama) ----------------
const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

async function buildReport() {
  const res = await fetch(LLAMA_URL, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`DefiLlama returned HTTP ${res.status}`);
  const data = await res.json();

  const rows = (data.protocols || [])
    .filter((p) => String(p.category || "").toLowerCase() === "launchpad")
    .map((p) => {
      const change =
        typeof p.change_7dover7d === "number" ? p.change_7dover7d :
        typeof p.change_7d === "number" ? p.change_7d : null;
      return {
        name: p.displayName || p.name,
        chains: Array.isArray(p.chains) ? p.chains : [],
        fees24h: Math.round(num(p.total24h)),
        fees7d: Math.round(num(p.total7d)),
        fees30d: Math.round(num(p.total30d)),
        change7dPct: change === null ? null : Math.round(change * 10) / 10,
      };
    })
    .filter((r) => r.fees7d > 0)
    .sort((a, b) => b.fees7d - a.fees7d);

  const total7d = rows.reduce((s, r) => s + r.fees7d, 0);
  const withShare = rows.map((r) => ({
    ...r,
    share7dPct: total7d ? Math.round((1000 * r.fees7d) / total7d) / 10 : 0,
  }));

  return {
    report: "Crypto launchpad fee leaderboard",
    source: "DefiLlama (fees, USD)",
    generatedAt: new Date().toISOString(),
    launchpadsTracked: withShare.length,
    totalLaunchpadFees7d: total7d,
    top15By7dFees: withShare.slice(0, 15),
    biggestGainers7d: withShare
      .filter((r) => r.change7dPct !== null && r.fees7d >= 1000)
      .sort((a, b) => b.change7dPct - a.change7dPct)
      .slice(0, 5),
    robinhoodChainLaunchpads: withShare.filter((r) => r.chains.some((c) => /robinhood/i.test(c))),
    note: "Data only, not financial advice.",
  };
}

let reportCache = { at: 0, data: null };
async function getReport() {
  if (reportCache.data && Date.now() - reportCache.at < CACHE_MINUTES * 60_000) return reportCache.data;
  const data = await buildReport();
  reportCache = { at: Date.now(), data };
  return data;
}

// ---------------- Tool 2: coin safety check (GoPlus + your filter) ----------------
const DEAD = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
]);
const pct = (v) => Math.round(num(v) * 1000) / 10; // 0.123 -> 12.3 (%)
const yes = (v) => String(v) === "1";

// Pure function so it can be tested without the internet
export function judgeToken(t) {
  const skip = [];
  const caution = [];
  const good = [];

  if (yes(t.is_honeypot)) skip.push("Honeypot: you may not be able to sell.");
  if (yes(t.cannot_sell_all)) skip.push("You can't sell your whole bag.");
  const buyTax = pct(t.buy_tax);
  const sellTax = pct(t.sell_tax);
  if (sellTax > 10 || buyTax > 10) skip.push(`High tax: buy ${buyTax}%, sell ${sellTax}%.`);
  else if (sellTax > 5 || buyTax > 5) caution.push(`Tax: buy ${buyTax}%, sell ${sellTax}%.`);
  else good.push(`Low tax: buy ${buyTax}%, sell ${sellTax}%.`);

  if (yes(t.hidden_owner)) skip.push("Hidden owner.");
  if (yes(t.can_take_back_ownership)) skip.push("Owner can take back control.");
  if (yes(t.slippage_modifiable)) skip.push("Owner can change the tax.");
  if (yes(t.transfer_pausable)) caution.push("Owner can pause trading.");
  if (yes(t.is_blacklisted)) caution.push("Has a blacklist (owner can block wallets).");
  if (yes(t.is_mintable)) caution.push("More tokens can be minted.");
  if (yes(t.is_proxy)) caution.push("Upgradeable contract (code can change).");
  if (t.is_open_source !== undefined && !yes(t.is_open_source)) skip.push("Contract code is not verified/public.");

  // Top-10 holders, ignoring burn addresses and locked/LP contracts
  const holders = Array.isArray(t.holders) ? t.holders : [];
  const realHolders = holders.filter(
    (h) => !DEAD.has(String(h.address || "").toLowerCase()) && !yes(h.is_locked)
  );
  const top10 = Math.round(realHolders.slice(0, 10).reduce((s, h) => s + num(h.percent), 0) * 1000) / 10;
  if (holders.length) {
    if (top10 > 30) skip.push(`Top 10 wallets hold ${top10}% (over 30%).`);
    else if (top10 > 20) caution.push(`Top 10 wallets hold ${top10}%.`);
    else good.push(`Top 10 wallets hold ${top10}%.`);
  }

  const devPct = pct(t.creator_percent);
  if (devPct > 10) skip.push(`Dev wallet holds ${devPct}%.`);
  else if (devPct > 5) caution.push(`Dev wallet holds ${devPct}%.`);

  // Liquidity: how much of the pool is locked or burned
  const lp = Array.isArray(t.lp_holders) ? t.lp_holders : [];
  if (lp.length) {
    const lockedPct = Math.round(
      lp
        .filter((h) => yes(h.is_locked) || DEAD.has(String(h.address || "").toLowerCase()))
        .reduce((s, h) => s + num(h.percent), 0) * 1000
    ) / 10;
    if (lockedPct < 50) skip.push(`Only ${lockedPct}% of liquidity is locked or burned.`);
    else if (lockedPct < 90) caution.push(`${lockedPct}% of liquidity is locked or burned.`);
    else good.push(`${lockedPct}% of liquidity is locked or burned.`);
  } else {
    caution.push("Couldn't see who holds the liquidity.");
  }

  const verdict = skip.length ? "SKIP" : caution.length ? "CAUTION" : "PASS";
  return {
    verdict,
    plainEnglish:
      verdict === "SKIP" ? "Red flags found. Skip it." :
      verdict === "CAUTION" ? "No deal-breakers, but check the warnings first." :
      "Passed the safety filter. Still do your own research.",
    redFlags: skip,
    warnings: caution,
    goodSigns: good,
    stats: {
      name: t.token_name || null,
      symbol: t.token_symbol || null,
      holderCount: t.holder_count ? Number(t.holder_count) : null,
      top10HoldersPct: holders.length ? top10 : null,
      devPct,
      buyTaxPct: buyTax,
      sellTaxPct: sellTax,
    },
  };
}

async function safetyCheck(chainName, address) {
  const chainId = CHAINS[String(chainName || "").toLowerCase()];
  if (!chainId) {
    return { status: 400, body: { error: "Unknown chain", supportedChains: Object.keys(CHAINS) } };
  }
  if (!ADDRESS_RE.test(String(address || ""))) {
    return { status: 400, body: { error: "address must be a 0x contract address" } };
  }
  const res = await fetch(`${GOPLUS_URL}${chainId}?contract_addresses=${address}`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`GoPlus returned HTTP ${res.status}`);
  const data = await res.json();
  const result = data && data.result ? data.result : {};
  const t = result[address.toLowerCase()] || result[address];
  if (!t) {
    return {
      status: 404,
      body: { error: "No security data for this token on this chain yet.", chain: chainName, address },
    };
  }
  return {
    status: 200,
    body: {
      tool: "Coin safety check",
      chain: chainName,
      address,
      checkedAt: new Date().toISOString(),
      ...judgeToken(t),
      source: "GoPlus Security + Patric's filter",
      note: "Safety screen only, not financial advice.",
    },
  };
}

// ---------------- Start the server ----------------
const major = Number(process.versions.node.split(".")[0]);
if (major < 18) {
  console.error(`You have Node ${process.versions.node}. Please install Node 18 or newer from nodejs.org, then run again.`);
  process.exit(1);
}

const payTo = await getPayToAddress();
const app = express();

app.get("/", (_req, res) => {
  res.json({
    service: "Patric's x402 Tools",
    tools: {
      "/report": `${REPORT_PRICE} - Crypto launchpad fee leaderboard (DefiLlama data)`,
      "/safety?chain=base&address=0x...": `${SAFETY_PRICE} - Coin safety check: honeypot, taxes, top-10 holders, dev wallet, locked liquidity`,
    },
    free: ["/", "/preview", "/check"],
    network: NETWORK + " (Base mainnet)",
    payTo,
  });
});

app.get("/preview", async (_req, res) => {
  try {
    const r = await getReport();
    res.json({ preview: r.top15By7dFees.slice(0, 3), fullReport: `/report costs ${REPORT_PRICE}` });
  } catch (e) {
    res.status(502).json({ error: "Could not reach DefiLlama right now", detail: String(e.message || e) });
  }
});

// Self-test: calls its own paid pages without paying. 402 = paywall working.
app.get("/check", async (_req, res) => {
  const base = `http://localhost:${PORT}`;
  const test = async (path) => {
    try {
      const r = await fetch(base + path);
      return r.status === 402 ? "WORKING (asks for payment)" : `NOT WORKING (got ${r.status} instead of 402)`;
    } catch (e) {
      return `ERROR: ${e.message}`;
    }
  };
  res.json({
    reportPaywall: await test("/report"),
    safetyPaywall: await test("/safety?chain=base&address=0x0000000000000000000000000000000000000001"),
    meaning: "If both say WORKING, your shop is open and charging. Next step: put it online.",
  });
});

app.use(
  paymentMiddleware(
    {
      "GET /report": {
        accepts: [{ scheme: "exact", price: REPORT_PRICE, network: NETWORK, payTo }],
        description:
          "Crypto launchpad fee leaderboard from DefiLlama: top 15 launchpads by 7-day fees, market share, biggest 7-day gainers, and Robinhood Chain launchpads.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/report",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "launchpad", "defillama", "fees", "memecoin"],
        extensions: {
          ...declareDiscoveryExtension({
            output: {
              example: {
                report: "Crypto launchpad fee leaderboard",
                source: "DefiLlama (fees, USD)",
                generatedAt: "2026-12-21T22:30:00.000Z",
                launchpadsTracked: 15,
                totalLaunchpadFees7d: 12345678,
                top15By7dFees: [{ name: "pump.fun", chains: ["Solana"], fees24h: 904020, fees7d: 7069289, fees30d: 32372041, change7dPct: -6.9, share7dPct: 50.7 }],
                biggestGainers7d: [{ name: "Pons V3", chains: ["Robinhood Chain"], fees24h: 39135, fees7d: 451851, fees30d: 622397, change7dPct: 174, share7dPct: 3.2 }],
                robinhoodChainLaunchpads: [],
                note: "Data only, not financial advice.",
              },
            },
          }),
        },
      },
      "GET /safety": {
        accepts: [{ scheme: "exact", price: SAFETY_PRICE, network: NETWORK, payTo }],
        description:
          "Coin safety check before you buy. Query: ?chain=base|ethereum|bsc|arbitrum|polygon|robinhood&address=0x... Returns PASS/CAUTION/SKIP with reasons: honeypot, buy/sell tax, top-10 holder %, dev wallet %, locked liquidity, owner powers.",
        mimeType: "application/json",
        resource: "https://x402-tools.onrender.com/safety",
        serviceName: "Patric's x402 Tools",
        tags: ["crypto", "token safety", "honeypot", "rug check", "goplus"],
        extensions: {
          ...declareDiscoveryExtension({
            input: { chain: "base", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
            inputSchema: {
              properties: {
                chain: { type: "string", description: "Chain name", enum: ["base", "ethereum", "eth", "bsc", "bnb", "arbitrum", "polygon", "robinhood", "robinhood-chain"] },
                address: { type: "string", description: "Token contract address (0x...)", pattern: "^0x[a-fA-F0-9]{40}$" },
              },
              required: ["chain", "address"],
            },
            output: {
              example: {
                tool: "Coin safety check",
                chain: "base",
                address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
                checkedAt: "2026-12-21T22:30:00.000Z",
                verdict: "PASS",
                plainEnglish: "Passed the safety filter. Still do your own research.",
                redFlags: [],
                warnings: [],
                goodSigns: ["Low tax: buy 0%, sell 0%."],
                stats: { name: "USD Coin", symbol: "USDC", holderCount: 1000000, top10HoldersPct: 15.2, devPct: 0, buyTaxPct: 0, sellTaxPct: 0 },
                source: "GoPlus Security + Patric's filter",
                note: "Safety screen only, not financial advice.",
              },
            },
          }),
        },
      },
    },
    new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR_URL })).register(
      NETWORK,
      new ExactEvmScheme()
    )
  )
);

app.get("/report", async (_req, res) => {
  try {
    res.json(await getReport());
  } catch (e) {
    res.status(502).json({ error: "Could not reach DefiLlama right now", detail: String(e.message || e) });
  }
});

app.get("/safety", async (req, res) => {
  try {
    const { status, body } = await safetyCheck(req.query.chain, req.query.address);
    res.status(status).json(body);
  } catch (e) {
    res.status(502).json({ error: "Could not reach GoPlus right now", detail: String(e.message || e) });
  }
});

app.listen(PORT, () => {
  console.log("\nYour x402 tools are running!");
  console.log(`  1) Self-test (open this first): http://localhost:${PORT}/check`);
  console.log(`  2) What it is:                  http://localhost:${PORT}/`);
  console.log(`  3) Free data preview:           http://localhost:${PORT}/preview`);
  console.log(`  Payments go to: ${payTo} (test network, fake money)`);
  console.log("Leave this window open. Press Ctrl+C to stop.\n");
});
