#!/usr/bin/env node
// Weekly miss review. Lists LOW_RISK and ELEVATED_RISK rows that later graded RUG.
// Checks only public on-chain reads. Proposed checks are not turned on here.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  committedVerdictsPath,
  explorerTokenUrl,
  parseJsonl,
  readTextFile,
  sanitizeVerdictRecord,
} from "../metrics.mjs";
import { inspectDeployerHistory } from "../deployer.mjs";
import { findTokenPoolDiscovery, inspectEvmToken } from "../onchain.mjs";
import { inspectLpLockedOrBurned } from "../schema-v2.mjs";

function missRows(records) {
  return (records || [])
    .map((row) => sanitizeVerdictRecord(row))
    .filter(
      (row) =>
        (row.verdict === "LOW_RISK" || row.verdict === "ELEVATED_RISK") &&
        (row.outcome_24h === "RUG" || row.outcome_7d === "RUG")
    );
}

async function inspectMiss(record) {
  const findings = [];
  let deployer = null;
  try {
    deployer = await inspectDeployerHistory({ chain: record.chain, address: record.address, timeoutMs: 6000 });
  } catch (err) {
    findings.push(`Deployer history was not checked: ${String(err?.message || err)}.`);
  }
  if (!deployer || deployer.status === "insufficient_data") {
    findings.push("Deployer wallet history was not available from public RPC.");
  } else {
    if (deployer.deployer_tx_count === 1) findings.push("Deployer wallet had only the creation transaction.");
    else findings.push(`Deployer transaction count at check time is ${deployer.deployer_tx_count ?? "unknown"}.`);
    if (deployer.prior_tokens_found === "insufficient_data") {
      findings.push("Deployer's past tokens could not be fully listed.");
    } else {
      findings.push(`Deployer past tokens found: ${deployer.prior_tokens_found}.`);
    }
    findings.push("Mixer funding was not checked. Public RPC does not label mixer deposits.");
  }

  let pools = [];
  try {
    const discovery = await findTokenPoolDiscovery(record.chain, record.address);
    pools = discovery?.pools || [];
    const liq = Number(pools[0]?.liquidityUsd);
    if (discovery?.complete === false) findings.push("Pool discovery was incomplete.");
    else if (Number.isFinite(liq) && record.baseline_liquidity_usd > 0 && liq <= record.baseline_liquidity_usd * 0.5) {
      findings.push("Current pool liquidity is at or below half of the check-time baseline.");
    } else {
      findings.push("A later partial liquidity pull was not verified from the current pool read.");
    }
  } catch (err) {
    findings.push(`Pool read failed: ${String(err?.message || err)}.`);
  }

  try {
    const pair = pools[0]?.pairAddress || pools[0]?.pair;
    const locked = pair ? await inspectLpLockedOrBurned({ chain: record.chain, pairAddress: pair }) : null;
    if (locked === true) findings.push("LP lock or burn is verified now.");
    else if (locked === false) findings.push("LP is not locked or burned now. Lock length was not available.");
    else findings.push("LP lock length was not checked.");
  } catch {
    findings.push("LP lock length was not checked.");
  }

  try {
    const safety = await inspectEvmToken(record.chain, record.address, { includePools: false });
    if (safety?.owner && safety.ownerRenounced === false) findings.push("Owner is still set, so owner changes remain possible.");
    else findings.push("Owner renounce status was read or not applicable.");
    findings.push("A sudden tax change was not replayed from historical state.");
    findings.push("Top-holder links were not fully checked.");
  } catch (err) {
    findings.push(`Token inspection failed: ${String(err?.message || err)}.`);
  }

  return {
    record,
    explorer_url: explorerTokenUrl(record.chain, record.address),
    findings,
  };
}

export function renderMissReview(rows, { date = new Date().toISOString().slice(0, 10) } = {}) {
  const lines = [
    `# Miss review ${date}`,
    "",
    "This review lists logged LOW_RISK or ELEVATED_RISK checks that later graded RUG under docs/outcome-definitions.md.",
    "It proposes checks only. No new check goes live until Patric approves it.",
    "",
    `Misses: ${rows.length}.`,
    "",
  ];
  if (!rows.length) {
    lines.push("No LOW_RISK or ELEVATED_RISK RUG misses are in the current log.", "");
  }
  for (const row of rows) {
    const token = row.record.symbol || row.record.name || row.record.address;
    lines.push(`## ${token} on ${row.record.chain}`);
    lines.push("");
    lines.push(`- Verdict: ${row.record.verdict}`);
    lines.push(`- 24h: ${row.record.outcome_24h || "unresolved"}`);
    lines.push(`- 7d: ${row.record.outcome_7d || "unresolved"}`);
    lines.push(`- Checked at: ${row.record.timestamp}`);
    lines.push(`- Proof: ${row.explorer_url || "explorer unavailable"}`);
    for (const finding of row.findings) lines.push(`- ${finding}`);
    lines.push("");
  }
  lines.push("## Proposed new checks");
  lines.push("");
  lines.push("- Flag a token under 72 hours old. This proposal is already in the 72-hour cap.");
  lines.push("- Record whether the deployer wallet had earlier transactions.");
  lines.push("- Record whether the pool LP is still controlled by one wallet.");
  lines.push("- Recheck sell tax and owner after the first hour.");
  lines.push("- Compare top holders for shared funding wallets.");
  lines.push("");
  lines.push("These are proposals only.");
  lines.push("");
  return lines.join("\n");
}

export async function runMissReview({
  verdictsPath = committedVerdictsPath(),
  date = new Date().toISOString().slice(0, 10),
  inspect = inspectMiss,
} = {}) {
  const records = parseJsonl(readTextFile(verdictsPath));
  const misses = missRows(records);
  const rows = [];
  for (const record of misses) rows.push(await inspect(record));
  const dir = path.join(path.dirname(verdictsPath), "..", "docs", "miss-review");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${date}.md`);
  fs.writeFileSync(file, renderMissReview(rows, { date }));
  return { file, count: rows.length };
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runMissReview()
    .then((result) => {
      console.log(`Wrote ${result.file} with ${result.count} misses`);
    })
    .catch((err) => {
      console.error(String(err?.message || err));
      process.exitCode = 1;
    });
}
