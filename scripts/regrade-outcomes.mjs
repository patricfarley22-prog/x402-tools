#!/usr/bin/env node
// Regrade logged verdicts under docs/outcome-definitions.md.
// Does not change ratings. Missing readings stay UNKNOWN.

import { pathToFileURL } from "node:url";
import {
  classifyOutcome,
  committedMetricsPath,
  committedVerdictsPath,
  explorerTokenUrl,
  aggregateMetrics,
  parseJsonl,
  readTextFile,
  sanitizeVerdictRecord,
  serializeJsonl,
  writeFileAtomic,
} from "../metrics.mjs";
import { readCurrentOnchainState } from "./update-metrics.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

function windowState(record, now) {
  const ts = Date.parse(record.timestamp);
  if (Number.isNaN(ts)) return { ageMs: null, needs24: false, needs7: false };
  const ageMs = now.getTime() - ts;
  return { ageMs, needs24: ageMs >= DAY_MS, needs7: ageMs >= 7 * DAY_MS };
}

export async function regradeRecords(records, { now = new Date(), readState = readCurrentOnchainState } = {}) {
  const cache = new Map();
  const rows = [];
  for (const raw of records) {
    const record = sanitizeVerdictRecord(raw);
    const key = `${record.chain}:${record.address}`;
    if (!cache.has(key)) {
      try {
        cache.set(key, await readState(record));
      } catch {
        cache.set(key, {
          rpcFailed: true,
          current_price_usd: null,
          current_liquidity_usd: null,
          current_can_sell: null,
        });
      }
    }
    const state = cache.get(key);
    const outcome = classifyOutcome({
      baseline_price_usd: record.baseline_price_usd,
      baseline_liquidity_usd: record.baseline_liquidity_usd,
      current_price_usd: state.current_price_usd,
      current_liquidity_usd: state.current_liquidity_usd,
      current_can_sell: state.current_can_sell,
      current_sell_tax: state.current_sell_tax,
      deployer_sold_supply_pct: state.deployer_sold_supply_pct,
      rpcFailed: state.rpcFailed,
    });
    const windows = windowState(record, now);
    const next = { ...record };
    next.outcome_24h = windows.needs24 ? outcome : null;
    next.outcome_7d = windows.needs7 ? outcome : null;
    rows.push({
      record: next,
      state,
      outcome,
      windows,
      explorer_url: explorerTokenUrl(record.chain, record.address),
    });
  }
  return rows;
}

function mdCell(value) {
  return String(value ?? "").replaceAll("|", "\\|");
}

export function renderRegradeMarkdown(rows, { now = new Date() } = {}) {
  const low = rows.filter((row) => row.record.verdict === "LOW_RISK");
  const lines = [
    "# Regrade under locked outcome rules",
    "",
    `Generated: ${now.toISOString()}`,
    "Rules: docs/outcome-definitions.md",
    "Lock commit: 6ffc864edfc6b3cd86d61ee6b85c34133bb4cf2c",
    "",
    "This regrade uses the latest on-chain reading after each window elapsed. A stored 24-hour snapshot was not kept, so the 24-hour bucket is the first reading taken after 24 hours, not a replay of the exact 24-hour minute.",
    "The deployer and linked-wallet 30% supply sale rule was not checked in this pass. That rule did not fire. Missing price, liquidity, or sell readings are UNKNOWN.",
    "Only RUG counts as a miss. DIED is listed separately.",
    "",
    `Logged rows: ${rows.length}. LOW_RISK rows: ${low.length}.`,
    "",
    "## LOW_RISK rows",
    "",
    "| Token | Chain | Verdict | 24h | 7d | Proof |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const row of low) {
    const token = row.record.symbol || row.record.name || row.record.address;
    const h24 = row.windows.needs24 ? row.record.outcome_24h : "not yet 24h";
    const d7 = row.windows.needs7 ? row.record.outcome_7d : "not yet 7d";
    const proof = row.explorer_url || "";
    lines.push(
      `| ${mdCell(token)} | ${mdCell(row.record.chain)} | ${mdCell(row.record.verdict)} | ${mdCell(h24)} | ${mdCell(d7)} | ${proof} |`
    );
  }
  lines.push("", "## All logged rows", "", "| Token | Chain | Verdict | 24h | 7d | Proof |", "| --- | --- | --- | --- | --- | --- |");
  for (const row of rows) {
    const token = row.record.symbol || row.record.name || row.record.address;
    const h24 = row.windows.needs24 ? row.record.outcome_24h : "not yet 24h";
    const d7 = row.windows.needs7 ? row.record.outcome_7d : "not yet 7d";
    lines.push(
      `| ${mdCell(token)} | ${mdCell(row.record.chain)} | ${mdCell(row.record.verdict)} | ${mdCell(h24)} | ${mdCell(d7)} | ${row.explorer_url || ""} |`
    );
  }
  lines.push("");
  return lines.join("\n");
}

export async function runRegrade({
  now = new Date(),
  verdictsPath = committedVerdictsPath(),
  metricsPath = committedMetricsPath(),
  reportPath = new URL("../docs/regrade-2027-01-01.md", import.meta.url),
} = {}) {
  const records = parseJsonl(readTextFile(verdictsPath)).map((row) => sanitizeVerdictRecord(row));
  const rows = await regradeRecords(records, { now });
  const updated = rows.map((row) => row.record);
  writeFileAtomic(verdictsPath, serializeJsonl(updated));
  writeFileAtomic(metricsPath, `${JSON.stringify(aggregateMetrics(updated, { now }), null, 2)}\n`);
  const reportFile = reportPath instanceof URL ? reportPath.pathname : reportPath;
  writeFileAtomic(reportFile, renderRegradeMarkdown(rows, { now }));
  return { rows, updated };
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runRegrade()
    .then((result) => {
      const counts = {};
      for (const row of result.rows) {
        const key = row.windows.needs24 ? row.outcome : "pending";
        counts[key] = (counts[key] || 0) + 1;
      }
      console.log(`Regraded ${result.rows.length} rows`, counts);
    })
    .catch((err) => {
      console.error(String(err?.message || err));
      process.exitCode = 1;
    });
}
