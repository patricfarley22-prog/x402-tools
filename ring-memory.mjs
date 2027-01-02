// Ring memory: wallets seen in early-buyer clusters of tokens that later resolved RUG,
// plus wallets tied to launches named in public reports. Neutral wording only.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MEMORY_PATH = path.join(ROOT, "data", "ring-memory.json");

const runtimeLaunches = [];

function lower(value) {
  return String(value || "").toLowerCase();
}

function readMemory() {
  try {
    return JSON.parse(fs.readFileSync(MEMORY_PATH, "utf8"));
  } catch {
    return { wallets: [], launches: [], sources: [] };
  }
}

export function loadRingMemory() {
  const stored = readMemory();
  const wallets = new Map();
  for (const row of stored.wallets || []) {
    const address = lower(row.address);
    if (!/^0x[a-f0-9]{40}$/.test(address)) continue;
    wallets.set(address, {
      address,
      source: row.source || null,
      source_label: row.source_label || "public report",
      launches: Array.isArray(row.launches) ? row.launches : [],
    });
  }
  return {
    wallets,
    launches: Array.isArray(stored.launches) ? stored.launches : [],
    sources: Array.isArray(stored.sources) ? stored.sources : [],
  };
}

export function buildCohorts(launches) {
  const parent = new Map();
  const find = (id) => {
    if (!parent.has(id)) parent.set(id, id);
    let cur = id;
    while (parent.get(cur) !== cur) cur = parent.get(cur);
    return cur;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const seen = new Map();
  for (const launch of launches || []) {
    const wallets = [...new Set((launch.wallets || []).map(lower).filter((item) => /^0x[a-f0-9]{40}$/.test(item)))];
    for (const wallet of wallets) {
      find(wallet);
      if (!seen.has(wallet)) seen.set(wallet, []);
      seen.get(wallet).push(launch.token || launch.id || "");
    }
    for (let i = 1; i < wallets.length; i += 1) union(wallets[0], wallets[i]);
  }
  const groups = new Map();
  for (const wallet of parent.keys()) {
    const root = find(wallet);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(wallet);
  }
  return [...groups.values()]
    .filter((wallets) => wallets.length >= 2)
    .map((wallets, index) => ({
      id: `cohort-${index + 1}`,
      wallets: wallets.sort(),
      size: wallets.length,
    }));
}

export function ringLinkForLaunch({ creator, exemptWallets = [], earlyBuyers = [], funders = [] } = {}) {
  const memory = loadRingMemory();
  const cohorts = buildCohorts(memory.launches || []);
  const cohortOf = new Map();
  for (const cohort of cohorts) {
    for (const wallet of cohort.wallets) cohortOf.set(wallet, cohort.id);
  }
  const direct = [creator, ...exemptWallets, ...earlyBuyers].map(lower).filter(Boolean);
  const hop1 = funders.map(lower).filter(Boolean);
  const evidence = [];
  let strong = false;
  let weak = false;
  for (const wallet of direct) {
    const hit = memory.wallets.get(wallet);
    if (hit) {
      strong = true;
      evidence.push({
        wallet,
        hop: 0,
        source: hit.source,
        note: "linked to wallets named in a public report",
      });
    } else if (cohortOf.has(wallet)) {
      const launches = new Set();
      for (const launch of memory.launches) {
        if ((launch.wallets || []).map(lower).includes(wallet)) launches.add(launch.token);
      }
      if (launches.size >= 2) {
        strong = true;
        evidence.push({
          wallet,
          hop: 0,
          source: memory.sources[0] || null,
          note: "This wallet bought early in more than one launch stored in ring memory.",
        });
      }
    }
  }
  if (!strong) {
    for (const wallet of hop1) {
      const hit = memory.wallets.get(wallet);
      if (hit) {
        weak = true;
        evidence.push({
          wallet,
          hop: 1,
          source: hit.source,
          note: "A funding wallet one hop away is linked to wallets named in a public report.",
        });
      }
    }
  }
  return {
    ring_link: strong ? "strong" : weak ? "weak" : "none",
    evidence: evidence.slice(0, 8),
    cohorts: cohorts.length,
    wallets: memory.wallets.size,
  };
}

export function rememberLaunchCluster({ chain, token, outcome, wallets }) {
  const list = [...new Set((wallets || []).map(lower).filter((item) => /^0x[a-f0-9]{40}$/.test(item)))];
  if (!list.length) return;
  runtimeLaunches.push({
    chain,
    token: lower(token),
    outcome: outcome || null,
    wallets: list.slice(0, 40),
  });
  if (runtimeLaunches.length > 200) runtimeLaunches.shift();
}

export function snapshotRingMemory() {
  const memory = loadRingMemory();
  const cohorts = buildCohorts(memory.launches);
  return {
    wallets: memory.wallets.size,
    launches: memory.launches.length,
    cohorts: cohorts.length,
    sources: memory.sources,
  };
}
