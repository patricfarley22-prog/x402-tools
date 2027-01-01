// /approval-check screens a spender and an optional permit payload.
// The route stays disabled until Patric approves the price.

import fs from "node:fs";
import { evmRpc, isEvmAddress, normalizeTradeChain } from "./onchain.mjs";
import { WATCH_CHAINS } from "./change-watch.mjs";

export const APPROVAL_PRICE = "$0.005";
const UNLIMITED = 2n ** 256n - 1n;

function loadRouters() {
  const raw = JSON.parse(fs.readFileSync(new URL("./config/known-routers.json", import.meta.url), "utf8"));
  return Array.isArray(raw?.routers) ? raw.routers : [];
}

export function lookupKnownRouter(chain, address) {
  const key = String(address || "").toLowerCase();
  return loadRouters().find((row) => row.chain === chain && String(row.address).toLowerCase() === key) || null;
}

export function parseApprovalQuery(query = {}) {
  const chain = normalizeTradeChain(query.chain);
  if (!query.chain || !query.token || !query.spender || query.amount == null || query.amount === "") {
    return { ok: false, status: 400, body: { error: "chain, token, spender, and amount are required", supportedChains: WATCH_CHAINS } };
  }
  if (!chain || !WATCH_CHAINS.includes(chain)) {
    return { ok: false, status: 400, body: { error: "chain must be base, robinhood, or ink", supportedChains: WATCH_CHAINS } };
  }
  if (!isEvmAddress(query.token) || !isEvmAddress(query.spender)) {
    return { ok: false, status: 400, body: { error: "token and spender must be 0x addresses" } };
  }
  const amountRaw = String(query.amount).trim().toLowerCase();
  let amount = null;
  let unlimited = false;
  if (amountRaw === "unlimited") {
    unlimited = true;
    amount = UNLIMITED.toString();
  } else if (/^\d+$/.test(amountRaw)) {
    amount = amountRaw;
    unlimited = BigInt(amountRaw) >= UNLIMITED;
  } else {
    return { ok: false, status: 400, body: { error: "amount must be an integer or unlimited" } };
  }
  return {
    ok: true,
    chain,
    token: String(query.token).toLowerCase(),
    spender: String(query.spender).toLowerCase(),
    amount,
    unlimited,
    permit: query.permit || query.signature || null,
  };
}

function decodePermit(permit) {
  if (!permit) return null;
  try {
    const payload = typeof permit === "string" ? JSON.parse(permit) : permit;
    const value = payload?.value ?? payload?.amount ?? payload?.allowed?.amount ?? null;
    return {
      decoded: true,
      value: value == null ? null : String(value),
      spender: payload?.spender || payload?.spenderAddress || null,
      token: payload?.token || payload?.details?.token || null,
    };
  } catch {
    return { decoded: false, value: null, note: "Permit payload was not decoded." };
  }
}

export async function approvalCheck(parsed, deps = {}) {
  const reasons = [];
  let rating = "LOW_RISK";
  const known = lookupKnownRouter(parsed.chain, parsed.spender);
  if (known) {
    reasons.push(`Spender matches a documented router: ${known.name}. Source: ${known.source}`);
  } else {
    reasons.push("Spender is not on the documented router list.");
    rating = "ELEVATED_RISK";
  }

  let code = null;
  try {
    code = deps.getCode ? await deps.getCode(parsed.chain, parsed.spender) : await evmRpc(parsed.chain, "eth_getCode", [parsed.spender, "latest"], { ttlMs: 30000, timeoutMs: 5000 });
  } catch {
    reasons.push("Spender bytecode was not checked.");
    rating = rating === "LOW_RISK" ? "ELEVATED_RISK" : rating;
  }
  if (code === "0x" || code === "0x0") {
    reasons.push("Spender has no contract bytecode.");
    rating = "ELEVATED_RISK";
  }

  let nonce = null;
  try {
    const hex = deps.getNonce ? await deps.getNonce(parsed.chain, parsed.spender) : await evmRpc(parsed.chain, "eth_getTransactionCount", [parsed.spender, "latest"], { ttlMs: 30000, timeoutMs: 5000 });
    nonce = Number(BigInt(hex));
  } catch {
    reasons.push("Spender transaction count was not checked.");
  }
  if (nonce === 0 && code && code !== "0x" && code !== "0x0") {
    reasons.push("Spender is a contract with no sent transactions yet.");
    rating = "HIGH_RISK";
  }

  if (parsed.unlimited) {
    reasons.push("Unlimited amount requested.");
    if (rating === "LOW_RISK") rating = "ELEVATED_RISK";
  }

  reasons.push("Spender deployer links to past scams were not checked.");

  const permit = decodePermit(parsed.permit);
  if (permit?.decoded && permit.value != null) {
    const granted = permit.value.toLowerCase() === "unlimited" ? UNLIMITED : BigInt(permit.value);
    const stated = BigInt(parsed.amount);
    if (granted > stated) {
      reasons.push("The signature grants more than the stated amount.");
      rating = "HIGH_RISK";
    }
  } else if (parsed.permit && permit && permit.decoded === false) {
    reasons.push("Permit payload was not decoded.");
  }

  return {
    tool: "Approval check",
    chain: parsed.chain,
    token: parsed.token,
    spender: parsed.spender,
    amount: parsed.unlimited ? "unlimited" : parsed.amount,
    risk_level: rating,
    reasons,
    known_router: known
      ? { name: known.name, source: known.source }
      : null,
    permit,
    note: "Automated on-chain approval screen only, not financial advice.",
  };
}
