// Paid GET /insider-check. Full insider report for one token.
// Neutral wording only. Not financial advice.

import { isEvmAddress, normalizeTradeChain } from "./onchain.mjs";
import { inspectInsider, INSIDER_CHAINS } from "./insider.mjs";
import { insiderGuard, runAsInsiderCheck } from "./insider-budget.mjs";

export const INSIDER_CHECK_PRICE = "$0.04";
export const INSIDER_CHECK_NOTE =
  "Automated on-chain insider screen only, not financial advice. A ring link means the launch is linked to wallets named in a public report, or to early-buyer wallets from a token that later resolved RUG.";

export function parseInsiderQuery(query = {}) {
  const chain = normalizeTradeChain(query.chain);
  const address = String(query.address || query.token || "").trim();
  if (!query.chain || !address) {
    return {
      ok: false,
      status: 400,
      body: { error: "chain and address are required", supportedChains: INSIDER_CHAINS },
    };
  }
  if (!chain || !INSIDER_CHAINS.includes(chain)) {
    return {
      ok: false,
      status: 400,
      body: { error: "chain must be base, robinhood, or ink", supportedChains: INSIDER_CHAINS },
    };
  }
  if (!isEvmAddress(address)) {
    return { ok: false, status: 400, body: { error: "address must be a 0x token address" } };
  }
  return { ok: true, chain, address: address.toLowerCase() };
}

export async function insiderCheck(parsed, { inspect = inspectInsider, timeoutMs = 10_000 } = {}) {
  if (insiderGuard.dailyExhausted(parsed.chain)) {
    const err = new Error(`Insider-check RPC budget exhausted for ${parsed.chain}`);
    err.code = "INSIDER_RPC_LIMIT";
    throw err;
  }
  const report = await runAsInsiderCheck(parsed.chain, () =>
    inspect({
      chain: parsed.chain,
      address: parsed.address,
      paid: true,
      timeoutMs,
    })
  );
  return {
    tool: "Insider check",
    chain: parsed.chain,
    address: parsed.address,
    status: report.status || "not_checked",
    snipe_tax_exempt_wallets: report.snipe_tax_exempt_wallets ?? null,
    exempt_wallets_supply_pct: report.exempt_wallets_supply_pct ?? null,
    exempt_wallets: Array.isArray(report.exempt_wallets) ? report.exempt_wallets : [],
    bundled_supply_pct: report.bundled_supply_pct ?? null,
    linked_cluster_count: report.linked_cluster_count ?? null,
    largest_cluster_supply_pct: report.largest_cluster_supply_pct ?? null,
    fresh_wallet_early_buyers: report.fresh_wallet_early_buyers ?? null,
    ring_link: report.ring_link || "none",
    ring_evidence: Array.isArray(report.ring_evidence) ? report.ring_evidence : [],
    launch_tx: report.launch_tx || null,
    launch_tx_url: report.launch_tx_url || null,
    opening_buy_tx: report.opening_buy_tx || null,
    opening_buy_tx_url: report.opening_buy_tx_url || null,
    rpc_calls: report.rpc_calls ?? null,
    checkedAt: new Date().toISOString(),
    note: report.note ? `${report.note} ${INSIDER_CHECK_NOTE}` : INSIDER_CHECK_NOTE,
  };
}
