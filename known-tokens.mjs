// Official known-token registry. Addresses come only from config/known-tokens.json.

import fs from "node:fs";

const CONFIG_URL = new URL("./config/known-tokens.json", import.meta.url);

export const ISSUER_CONTROLS_NOTE = "Issuer controls like these are normal for a regulated stablecoin.";

let cached = null;

function normalizeAddress(chain, address) {
  const value = String(address || "").trim();
  if (!value) return "";
  return chain === "solana" ? value : value.toLowerCase();
}

export function loadKnownTokensConfig() {
  if (cached) return cached;
  cached = JSON.parse(fs.readFileSync(CONFIG_URL, "utf8"));
  return cached;
}

export function listKnownTokens() {
  const raw = loadKnownTokensConfig();
  const tokens = raw?.tokens && typeof raw.tokens === "object" ? raw.tokens : {};
  const rows = [];
  for (const [chain, list] of Object.entries(tokens)) {
    for (const item of Array.isArray(list) ? list : []) {
      if (!item?.address) continue;
      rows.push({
        chain,
        symbol: item.symbol || null,
        name: item.name || null,
        address: String(item.address),
        kind: item.kind || null,
        issuer: item.issuer || null,
        source_url: item.source_url || null,
        issuer_controls: Array.isArray(item.issuer_controls) ? item.issuer_controls : [],
      });
    }
  }
  return rows;
}

export function lookupKnownToken(chain, address) {
  const chainKey = String(chain || "").trim().toLowerCase();
  const needle = normalizeAddress(chainKey, address);
  if (!chainKey || !needle) return null;
  return (
    listKnownTokens().find(
      (row) => row.chain === chainKey && normalizeAddress(chainKey, row.address) === needle
    ) || null
  );
}

export function isKnownToken(chain, address) {
  return Boolean(lookupKnownToken(chain, address));
}

export function knownStableQuotes(chain) {
  return listKnownTokens()
    .filter((row) => row.chain === chain && (row.kind === "stablecoin" || row.kind === "bridged_stablecoin"))
    .map((row) => row.address);
}

export function issuerControlsForKnownToken(known, safety = {}) {
  const documented = Array.isArray(known?.issuer_controls) ? [...known.issuer_controls] : [];
  const observed = [];
  if (safety?.blacklistSelector) observed.push("blacklist");
  if (safety?.pauseSelector) observed.push("pause");
  if (safety?.proxy) observed.push("upgradeable");
  if (safety?.mintSelector) observed.push("mint");
  if (safety?.mintAuthority) observed.push("mint");
  if (safety?.freezeAuthority) observed.push("freeze");
  return [...new Set([...documented, ...observed])];
}
