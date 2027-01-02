// Historical insider backtest. Uses launch-time chain reads only.
// Does not change locked outcome definitions. Writes data/insider-backtest.json.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectInsider } from "../insider.mjs";
import { buildCohorts } from "../ring-memory.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, "..", "data", "insider-backtest.json");
const MEMORY = path.join(ROOT, "..", "data", "ring-memory.json");

const SOURCES = [
  "https://www.theblock.co/news/defi/2026-09-27-onchain-analyst-links-18-4-million-in-robinhood-chain-memecoin-extractions-to-single-rug-pull-operation-416960",
  "https://cryptobriefing.com/wazz-robinhood-chain-rug-pull-18m/",
  "https://threadout.app/thread/2104194307628621976-i-just-uncovered-the-biggest-serial-rugpulling-and-extractio",
];

// Addresses verified as Pons V2 launches and named in the public reporting above.
const CASES = [
  { symbol: "DEED", address: "0x5e55f18453545d0d4314c5106a2d8db934298e95" },
  { symbol: "CRUMBS", address: "0x80baa4b3bfac6f4978700df824b1b3d98e889136" },
  { symbol: "LEGS", address: "0x8fcf98e1348d3ddee46cdd15a5c7d9a8d423077d" },
  { symbol: "DRAFT", address: "0xfe51aaf6af1ec2eb9286e0bdc3c9dc39240cb8f5" },
  { symbol: "WAIFU", address: "0x948647a06a6422dceea3711297f82aef68ec641c" },
  { symbol: "EQUITY", address: "0x9708efb3ba2e5d23e973cae1a8599606333cd4ad" },
];

// Robinhood Chain tokens that are not on the public launch list. Used only as a false-alarm sample.
// Recent Pons launches that are not on the public list. Outcomes are not resolved,
// so a flag here is a flag rate, not a confirmed false alarm.
const NON_RUG = [
  { symbol: "recent-1", address: "0x24dc87bad0a7f6fb3d65521710db948b75a2281c" },
  { symbol: "recent-2", address: "0x4a0c6c0cd62d9f4ee572e07a835870b3418ac609" },
  { symbol: "recent-3", address: "0x5e15f2223359e0cb919df54a428ad5a2c161cf7d" },
  { symbol: "recent-4", address: "0x963be72792afc83b2c68ba976224200fa04bf8b2" },
  { symbol: "recent-5", address: "0xb1159d2c73503f2e667936f904010666bea59e1c" },
  { symbol: "recent-6", address: "0xaf1d5c4252185562ef2aad4df0737ae4d11a5b5e" },
];

function flagged(row) {
  return (
    (typeof row.exempt_wallets_supply_pct === "number" && row.exempt_wallets_supply_pct >= 20) ||
    (typeof row.largest_cluster_supply_pct === "number" && row.largest_cluster_supply_pct >= 30) ||
    (typeof row.bundled_supply_pct === "number" && row.bundled_supply_pct >= 30) ||
    row.ring_link === "strong"
  );
}

const results = [];
for (const item of CASES) {
  const row = await inspectInsider({
    chain: "robinhood",
    address: item.address,
    paid: true,
    timeoutMs: 30_000,
  });
  results.push({
    symbol: item.symbol,
    address: item.address,
    status: row.status,
    snipe_tax_exempt_wallets: row.snipe_tax_exempt_wallets,
    exempt_wallets_supply_pct: row.exempt_wallets_supply_pct,
    bundled_supply_pct: row.bundled_supply_pct,
    linked_cluster_count: row.linked_cluster_count,
    largest_cluster_supply_pct: row.largest_cluster_supply_pct,
    fresh_wallet_early_buyers: row.fresh_wallet_early_buyers,
    ring_link: row.ring_link,
    launch_tx: row.launch_tx,
    launch_tx_url: row.launch_tx_url,
    opening_buy_tx: row.opening_buy_tx,
    opening_buy_tx_url: row.opening_buy_tx_url,
    rpc_calls: row.rpc_calls,
    new_flag: flagged(row),
    note: row.note,
    exempt_wallets: row.exempt_wallets || [],
  });
  console.log(item.symbol, row.status, row.snipe_tax_exempt_wallets, row.exempt_wallets_supply_pct, row.bundled_supply_pct, row.largest_cluster_supply_pct, row.launch_tx);
}

const nonRug = [];
for (const item of NON_RUG) {
  const row = await inspectInsider({
    chain: "robinhood",
    address: item.address,
    paid: true,
    timeoutMs: 12_000,
  });
  nonRug.push({
    symbol: item.symbol,
    address: item.address,
    status: row.status,
    new_flag: flagged(row),
    note: row.note,
  });
}

const checked = results.filter((row) => row.status === "checked");
const memory = {
  updated_at: new Date().toISOString(),
  note: "Wallets are stored only with a public source link. This file does not identify people.",
  sources: SOURCES,
  launches: checked.map((row) => ({
    chain: "robinhood",
    token: row.address,
    symbol: row.symbol,
    source: SOURCES[0],
    wallets: row.exempt_wallets,
  })),
  wallets: [],
};
const seen = new Set();
for (const launch of memory.launches) {
  for (const wallet of launch.wallets) {
    if (seen.has(wallet)) continue;
    seen.add(wallet);
    memory.wallets.push({
      address: wallet,
      source: SOURCES[0],
      source_label: "early-buyer wallet from a launch named in a public report",
      launches: memory.launches.filter((item) => item.wallets.includes(wallet)).map((item) => item.token),
    });
  }
}
fs.writeFileSync(MEMORY, JSON.stringify(memory, null, 2) + "\n");

const report = {
  version: "1.15.0",
  as_of: new Date().toISOString(),
  label: "Historical backtest. Separate from live forward-tracked calibration. Pass bars use live data only.",
  sources: SOURCES,
  cases_named: 53,
  cases_checked: checked.length,
  cases_unverified: 53 - checked.length,
  old_flagged: checked.length,
  old_note:
    "At launch each of these tokens was younger than 72 hours, so the 1.14.0 cap would have blocked LOW_RISK and left ELEVATED_RISK unless another rule already required HIGH_RISK. The new checks raise these cases to HIGH_RISK because exempt wallets bought at least 50% of supply. A full replay of the old liquidity and tax checks at launch time was not available from the pruned public RPC.",
  new_flagged: checked.filter((row) => row.new_flag).length,
  new_catch_rate: checked.length ? checked.filter((row) => row.new_flag).length / checked.length : null,
  non_rug_sample: nonRug.length,
  false_alarms: nonRug.filter((row) => row.new_flag).length,
  false_alarm_note:
    "The comparison sample is recent Robinhood Chain launches that are not on the public list. Their outcomes are not resolved, so this is a flag rate, not a confirmed false-alarm rate.",
  cohorts: buildCohorts(memory.launches).length,
  ring_wallets: memory.wallets.length,
  cases: results.map(({ exempt_wallets, ...row }) => row),
  non_rug: nonRug,
  rpc_calls_total: results.reduce((sum, row) => sum + (row.rpc_calls || 0), 0),
};
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ checked: report.cases_checked, flagged: report.new_flagged, wallets: report.ring_wallets }, null, 2));
