#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { runChangeWatch } from "../change-watch.mjs";
import { classifyOutcome, committedVerdictsPath, loadCommittedVerdicts, serializeJsonl, writeFileAtomic } from "../metrics.mjs";

function feedOutcomes(state) {
  const records = loadCommittedVerdicts();
  let changed = 0;
  const next = records.map((row) => {
    const history = state.tokens?.[`${row.chain}:${row.address}`];
    if (!history) return row;
    const first = Date.parse(row.timestamp || "");
    const now = Date.now();
    const sim = history.simulations?.["24h"];
    if (row.outcome_24h || !Number.isFinite(first) || now < first + 24 * 60 * 60 * 1000) return row;
    if (!sim || sim.status !== "checked") {
      if (history.last_scan_status === "not_checked") return { ...row, outcome_24h: row.outcome_24h };
      return row;
    }
    const outcome = classifyOutcome({
      baseline_price_usd: row.baseline_price_usd,
      baseline_liquidity_usd: row.baseline_liquidity_usd,
      current_price_usd: null,
      current_liquidity_usd: history.current_liquidity_usd,
      current_can_sell: sim.can_sell,
      current_sell_tax: sim.sell_tax,
      rpcFailed: false,
    });
    if (outcome === "UNKNOWN") return row;
    changed += 1;
    return { ...row, outcome_24h: outcome };
  });
  if (changed) writeFileAtomic(committedVerdictsPath(), serializeJsonl(next));
  return changed;
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runChangeWatch()
    .then((result) => {
      const outcomes = feedOutcomes(result.state);
      console.log(JSON.stringify({ tokens: result.tokens, events: result.events, outcomes, engine: result.engine }, null, 2));
    })
    .catch((err) => {
      console.error(String(err?.message || err));
      process.exitCode = 1;
    });
}
