// Official Robinhood Chain tokenized-stock list.
// Runtime reads the committed snapshot in config/robinhood-stock-tokens.json.
// The snapshot is refreshed at most once per 24 hours from the documented
// GET https://api.robinhood.com/rhj/assets endpoint. A matching ticker or name
// at a different contract address is reported as impersonates_official_token.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.join(ROOT, "config", "robinhood-stock-tokens.json");
export const STOCK_TOKEN_SOURCE = "https://api.robinhood.com/rhj/assets";
export const STOCK_TOKEN_DOCS = "https://docs.robinhood.com/chain/contracts/";
export const IMPERSONATION_REASON =
  "Token name or symbol matches an official Robinhood tokenized stock at a different contract address";

function normalizeAddress(value) {
  const raw = String(value || "").trim().toLowerCase();
  return /^0x[a-f0-9]{40}$/.test(raw) ? raw : null;
}

function normalizeLabel(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function shortName(name) {
  return normalizeLabel(name).replace(/\s*[•·-]\s*robinhood token\s*$/i, "");
}

export function loadStockTokenSnapshot(snapshotPath = SNAPSHOT_PATH) {
  const parsed = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
  const tokens = Array.isArray(parsed?.tokens) ? parsed.tokens : [];
  return tokens
    .map((row) => ({
      symbol: String(row.symbol || "").trim(),
      name: String(row.name || "").trim(),
      address: normalizeAddress(row.address),
    }))
    .filter((row) => row.address && (row.symbol || row.name));
}

export function findOfficialStockMatch({ name, symbol, tokens = loadStockTokenSnapshot() } = {}) {
  const symbolKey = normalizeLabel(symbol);
  const nameKey = normalizeLabel(name);
  const short = shortName(name);
  for (const token of tokens) {
    const officialSymbol = normalizeLabel(token.symbol);
    const officialName = normalizeLabel(token.name);
    const officialShort = shortName(token.name);
    if (symbolKey && officialSymbol && symbolKey === officialSymbol) return token;
    if (nameKey && officialName && nameKey === officialName) return token;
    if (short && officialShort && short === officialShort) return token;
  }
  return null;
}

export function impersonatesOfficialToken({ chain, address, name, symbol, tokens } = {}) {
  if (String(chain || "").toLowerCase() !== "robinhood") return false;
  const match = findOfficialStockMatch({ name, symbol, tokens });
  if (!match) return false;
  const token = normalizeAddress(address);
  return Boolean(token && token !== match.address);
}
